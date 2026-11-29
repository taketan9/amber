#!/usr/bin/env node
/*
 * **ビルドした zip を、正しく展開できるかを確認する試験**（依頼 550）。
 *
 *     node scripts/zip-test.js
 *
 * `scripts/zip.js` は配布物の zip を作る唯一のスクリプトで、**zip が壊れていても、ビルドした側では
 * エラーにならない。** 壊れていることに気づくのは、受け取った人が展開したときになる。
 * 受け取るのはインターネットに接続できない会社の端末のため、そこで気づくと作り直しに時間がかかる。
 *
 * 確認するのは次の4つ:
 *
 *   1. 展開できる（中央ディレクトリと位置が合っている）
 *   2. **日本語の名前が、日本語のまま展開される**（UTF-8 のフラグ・汎用ビット 11）
 *   3. 中身が1文字も変わっていない（CRC と、読み直した中身そのもの）
 *   4. いちばん上のフォルダごと入っている（展開した人のデスクトップにファイルが散らばらない）
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { zipDir } = require('./zip');

/**
 * CRC-32 を、`zip.js` とは**別の書き方でもう一度計算する。**
 *
 * `zip.js` の関数をそのまま使うと、その関数が壊れたときに試験も同じ誤った値を出し、
 * 誤りを検出しないため。こちらは表を作らず1ビットずつ
 * 計算する。遅いが、試験で扱うのは数 KB のため問題ない。
 */
function crcSlow(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
        c ^= buf[i];
        for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return (c ^ 0xffffffff) >>> 0;
}

let bad = 0;
const ok = (yes, what) => {
    console.log((yes ? '  ok   ' : '  NG   ') + what);
    if (!yes) bad += 1;
};

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'amber-zip-'));
const src = path.join(work, 'amber-win-x64');
fs.mkdirSync(path.join(src, 'resources', 'app'), { recursive: true });

// 日本語の名前・よく圧縮できる文字・圧縮できない乱数・空のファイルの4つを用意する。4つとも zip.js の中で通る処理が違うため。
const letter = 'ambər 2.13.0（Windows x64）\r\namber.exe をダブルクリック\r\n';
fs.writeFileSync(path.join(src, 'はじめにお読みください.txt'), letter);
fs.writeFileSync(path.join(src, 'resources', 'app', 'squash.txt'), 'あ'.repeat(5000));
// **本当の乱数を使う。** `i * 2654435761 & 0xff` のような規則のあるデータは圧縮できてしまい、
// 「圧縮せずにそのまま入れる」処理を通らないため。
const noise = crypto.randomBytes(4096);
fs.writeFileSync(path.join(src, 'noise.bin'), noise);
fs.writeFileSync(path.join(src, 'empty.txt'), '');
// シンボリックリンクは **zip に入れない**（Windows では作成できないため）。シンボリックリンクを
// 作れない環境（権限が必要な Windows）では、この1つだけ確認しない。
let linked = false;
try {
    fs.symlinkSync('empty.txt', path.join(src, 'link.txt'));
    linked = true;
} catch { /* 作れないなら試さない */ }

const zip = path.join(work, 'out.zip');
const n = zipDir(src, zip);
ok(n === 4, '4つのファイルがすべて入った（シンボリックリンクは数えない・' + n + '）');

// zip をこの試験で読み直す。外部のコマンドは使わない（会社の端末に unzip は無いため）。
const buf = fs.readFileSync(zip);
const end = (() => {
    for (let i = buf.length - 22; i >= 0; i -= 1) if (buf.readUInt32LE(i) === 0x06054b50) return i;
    return -1;
})();
ok(end >= 0, '終端のレコード（EOCD）がある');

const found = new Map();
if (end >= 0) {
    let at = buf.readUInt32LE(end + 16);
    const count = buf.readUInt16LE(end + 10);
    for (let i = 0; i < count; i += 1) {
        if (buf.readUInt32LE(at) !== 0x02014b50) { ok(false, '中央ディレクトリを読み取れない'); break; }
        const flags = buf.readUInt16LE(at + 8);
        const how = buf.readUInt16LE(at + 10);
        const sum = buf.readUInt32LE(at + 16);
        const csize = buf.readUInt32LE(at + 20);
        const usize = buf.readUInt32LE(at + 24);
        const nlen = buf.readUInt16LE(at + 28);
        const elen = buf.readUInt16LE(at + 30);
        const clen = buf.readUInt16LE(at + 32);
        const head = buf.readUInt32LE(at + 42);
        const name = buf.subarray(at + 46, at + 46 + nlen).toString('utf8');
        // ローカルヘッダも読む。位置が1つでもずれていれば、ここでシグネチャが一致しないため。
        const hnlen = buf.readUInt16LE(head + 26);
        const helen = buf.readUInt16LE(head + 28);
        const from = head + 30 + hnlen + helen;
        const body = buf.subarray(from, from + csize);
        found.set(name, {
            utf8: !!(flags & 0x800),
            // **ローカルヘッダの UTF-8 のフラグも確認する。** 展開するソフトによっては、名前をローカルヘッダから読む。
            // 中央ディレクトリにだけフラグを立てると、そのソフトでは名前が文字化けするため。
            utf8Local: !!(buf.readUInt16LE(head + 6) & 0x800),
            localName: buf.subarray(head + 30, head + 30 + hnlen).toString('utf8'),
            local: buf.readUInt32LE(head) === 0x04034b50,
            // **ローカルヘッダのサイズと CRC も確認する。** 先頭から順に展開するソフトはローカルヘッダを
            // 読むため、中央ディレクトリとだけ一致していても足りない。
            localSame: buf.readUInt32LE(head + 14) === sum
                && buf.readUInt32LE(head + 18) === csize
                && buf.readUInt32LE(head + 22) === usize,
            // **展開できなかった場合は null を記録する。** 圧縮方式だけが「deflate」で中身が圧縮されていない、
            // という壊れ方を検出するため。例外で止まると、試験は「NG」ではなく異常終了になり、件数に入らない。
            text: (() => {
                try { return how === 8 ? zlib.inflateRawSync(body) : body; }
                catch { return null; }
            })(),
            sum, usize, csize,
        });
        at += 46 + nlen + elen + clen;
    }
}

const letterName = 'amber-win-x64/はじめにお読みください.txt';
const got = found.get(letterName);
ok(!!got, '日本語の名前が、日本語のまま読める');
ok(!!got && got.utf8, 'UTF-8 のフラグ（汎用ビット 11）が立っている');
ok(!!got && got.utf8Local, 'ローカルヘッダにも UTF-8 のフラグが立っている');
ok(!!got && got.localName === 'amber-win-x64/はじめにお読みください.txt',
   'ローカルヘッダの名前も日本語のまま');
ok(!!got && got.text && got.text.toString('utf8') === letter, '中身が1文字も変わっていない');
ok(!!got && got.local, 'ローカルヘッダの位置が合っている');
ok([...found.values()].every((f) => f.localSame),
   'ローカルヘッダのサイズと CRC が、中央ディレクトリと一致している');

const squash = found.get('amber-win-x64/resources/app/squash.txt');
ok([...found.values()].every((f) => f.text !== null), '中身がすべて展開できる（圧縮方式と中身が食い違っていない）');
// **CRC を照合する。** 展開するソフトは必ず CRC を確認し、一致しない場合は
// 「壊れています」とだけ表示するため。
ok([...found.values()].every((f) => f.text !== null && crcSlow(f.text) === f.sum),
   'CRC が中身と合っている');
ok(!!squash && squash.csize < squash.usize, 'よく圧縮できる文字は圧縮されている');
ok(!!squash && squash.text && squash.text.toString('utf8') === 'あ'.repeat(5000), '圧縮したものが元に戻る');

// **圧縮できないものを大きくしない。** 既に圧縮されているもの（png・exe のリソース）を
// deflate で圧縮するとサイズが増えることがあるため、zip.js には圧縮せずにそのまま入れる処理がある。
const bin = found.get('amber-win-x64/noise.bin');
ok(!!bin && bin.csize === bin.usize, '圧縮できないものは、そのまま入っている（大きくしない）');
ok(!!bin && bin.text && Buffer.compare(bin.text, noise) === 0, '乱数の中身がそのまま戻る');

const empty = found.get('amber-win-x64/empty.txt');
ok(!!empty && empty.usize === 0, '空のファイルも入る');

ok([...found.keys()].every((k) => k.startsWith('amber-win-x64/')),
   'いちばん上のフォルダごと入っている');
if (linked) ok(!found.has('amber-win-x64/link.txt'), 'シンボリックリンクは入っていない');

fs.rmSync(work, { recursive: true, force: true });
if (bad) { console.error('zip: ' + bad + ' 件が失敗しました'); process.exit(1); }
console.log('zip は、作成して読み直すと、元に戻ります');
