/*
 * **zip ファイルを自前の処理で作成する**（依頼 550）。
 *
 *     const { zipDir } = require('./zip');
 *     zipDir('/path/to/amber-win-x64', '/path/to/out.zip');
 *
 * 外部のツールを呼び出さず、Node に含まれる `zlib` だけで作成する。
 *
 * **自前で作る理由。** 配布する zip を作成する場所には、社内ネットワークの外に接続できない
 * Windows も含まれる（依頼 550）。その環境に何がインストールされているかは当てにできないため。
 *
 * - `python3` は**ほぼ無い**（Windows の Python のコマンド名は `python` で、
 *   インストールされていないことのほうが多い）
 * - PowerShell の `Compress-Archive` はあるが、**日本語のファイル名が文字化けする。**
 *   Windows PowerShell 5.1 の `Compress-Archive` は UTF-8 のフラグ（汎用ビット 11）を
 *   設定しないので、`はじめにお読みください.txt` が別の文字で表示される端末がある
 *
 * このため**UTF-8 のフラグを必ず設定する。** zip を作成するのはこのファイルだけで、Mac も
 * Windows もこの処理を使う。ただし Mac の `.app` だけは `ditto` で作成する。`ditto` は
 * シンボリックリンクとリソースフォークを保持するので、この処理に置き換えると壊れるため。
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

/** CRC-32（zip が必要とする形式）を計算する。計算用の表は初回に一度だけ作成する。 */
let TABLE = null;
function crc32(buf) {
    if (!TABLE) {
        TABLE = new Int32Array(256);
        for (let n = 0; n < 256; n += 1) {
            let c = n;
            for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            TABLE[n] = c;
        }
    }
    let c = -1;
    for (let i = 0; i < buf.length; i += 1) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ -1) >>> 0;
}

/** 日時を MS-DOS の形式（zip の形式）に変換する。1980 年より前は 1980-01-01 にする。 */
function dosTime(when) {
    const y = when.getFullYear();
    if (y < 1980) return { time: 0, date: 33 };
    return {
        time: (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1),
        date: ((y - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate(),
    };
}

/** フォルダの中のファイルを順に列挙する。シンボリックリンクは Windows で扱えないため、除外する。 */
function walk(dir, base, out) {
    for (const name of fs.readdirSync(dir).sort()) {
        const at = path.join(dir, name);
        const st = fs.lstatSync(at);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) walk(at, base, out);
        else out.push({ at, rel: path.relative(base, at).split(path.sep).join('/'), st });
    }
    return out;
}

/**
 * フォルダを 1 つの zip にする。**いちばん上のフォルダも含めて**入れる
 * （`ditto --keepParent` と同じ）。展開するとフォルダが 1 つ作成される。
 * フォルダを含めないと、展開した利用者のデスクトップに約 200 個のファイルが散らばるため。
 */
function zipDir(dir, out) {
    const base = path.dirname(dir);
    return zipFiles(walk(dir, base, []), out);
}

/**
 * 指定したファイルだけを 1 つの zip にする（依頼 639）。`rows` の各要素は `{ at, rel }` で、
 * `at` は実際のファイルのパス、`rel` は zip の中でのパスである。
 *
 * **フォルダをまとめて入れられない zip のための関数。** 同梱する側へ渡す
 * `amber-gui.zip` には `gui/**` と `packaging` の一部だけを入れ、それ以外は
 * 入れない。入れるファイルは呼び出す側が選び、この関数は zip にまとめるだけである。
 */
function zipFiles(rows, out) {
    // **フォルダの項目も書き込める**（`{ rel, dir: true }`）。ファイルの項目だけだと、
    // Unix で展開したときに中に入れない（権限の無い）フォルダが作成されることがあるため
    // （`packaging/gui_zip.py` のコメントを参照。同梱する側の CI がこれで止まった）。
    const files = rows.map((r) => (r.dir
        ? { rel: r.rel.endsWith('/') ? r.rel : r.rel + '/', dir: true, st: { mtime: new Date(), mode: 0o40755 } }
        : { at: r.at, rel: r.rel, st: fs.statSync(r.at) }));
    const parts = [];
    const central = [];
    let at = 0;

    for (const f of files) {
        const name = Buffer.from(f.rel, 'utf8');
        const raw = f.dir ? Buffer.alloc(0) : fs.readFileSync(f.at);
        const sum = crc32(raw);
        const packed = zlib.deflateRawSync(raw, { level: 9 });
        // **圧縮しても小さくならないファイルは、圧縮せずに入れる。** 既に圧縮されているもの
        // （png・exe の中のリソース）は、deflate で圧縮するとサイズが増えることがあるため。
        const shrank = packed.length < raw.length;
        const body = shrank ? packed : raw;
        const how = shrank ? 8 : 0;
        const { time, date } = dosTime(f.st.mtime);

        const head = Buffer.alloc(30);
        head.writeUInt32LE(0x04034b50, 0);
        head.writeUInt16LE(20, 4);          // 展開に必要な版
        head.writeUInt16LE(0x0800, 6);      // **名前は UTF-8**（ビット 11）
        head.writeUInt16LE(how, 8);
        head.writeUInt16LE(time, 10);
        head.writeUInt16LE(date, 12);
        head.writeUInt32LE(sum, 14);
        head.writeUInt32LE(body.length, 18);
        head.writeUInt32LE(raw.length, 22);
        head.writeUInt16LE(name.length, 26);
        head.writeUInt16LE(0, 28);
        parts.push(head, name, body);

        const dir1 = Buffer.alloc(46);
        dir1.writeUInt32LE(0x02014b50, 0);
        dir1.writeUInt16LE(0x031e, 4);      // 作成した環境（Unix・版 3.0）
        dir1.writeUInt16LE(20, 6);
        dir1.writeUInt16LE(0x0800, 8);
        dir1.writeUInt16LE(how, 10);
        dir1.writeUInt16LE(time, 12);
        dir1.writeUInt16LE(date, 14);
        dir1.writeUInt32LE(sum, 16);
        dir1.writeUInt32LE(body.length, 20);
        dir1.writeUInt32LE(raw.length, 24);
        dir1.writeUInt16LE(name.length, 28);
        dir1.writeUInt32LE(0, 30);          // extra + comment
        dir1.writeUInt16LE(0, 34);          // ディスク番号
        dir1.writeUInt16LE(0, 36);          // 内部ファイル属性
        // **実行権限を残す。** Windows では意味を持たないが、Mac や Linux で
        // 展開したときに `amber-server` を実行できないと、起動が止まるため。
        // フォルダには MS-DOS のディレクトリ属性も設定する（Windows のツールが参照するため）。
        dir1.writeUInt32LE(f.dir
            ? ((0o40755 << 16) | 0x10) >>> 0
            : ((f.st.mode & 0o7777) || 0o644) << 16, 38);
        dir1.writeUInt32LE(at, 42);
        central.push(dir1, name);

        at += head.length + name.length + body.length;
    }

    const end = Buffer.alloc(22);
    const size = central.reduce((n, b) => n + b.length, 0);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(size, 12);
    end.writeUInt32LE(at, 16);
    end.writeUInt16LE(0, 20);

    fs.writeFileSync(out, Buffer.concat([...parts, ...central, end]));
    return files.length;
}

module.exports = { zipDir, zipFiles, crc32 };
