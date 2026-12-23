#!/usr/bin/env node
/* `scripts/zip.js` が作成した zip を、正しく展開できるかを確認する試験（依頼 550）。
 * 実行方法は `node scripts/zip-test.js` である。詳しい説明: docs/source-notes.ja.md */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const { zipDir } = require('./zip');

/** CRC-32 を、`zip.js` とは別の方法（表を作らず1ビットずつ）で計算する。
 * `zip.js` の関数を使うと、関数が誤っていても同じ値になり、検出できないためである。 */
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
// 圧縮できないデータとして乱数を使う。規則のあるデータは圧縮でき、「圧縮せずに入れる」処理を通らない。
const noise = crypto.randomBytes(4096);
fs.writeFileSync(path.join(src, 'noise.bin'), noise);
fs.writeFileSync(path.join(src, 'empty.txt'), '');
// シンボリックリンクは zip に入れない。Windows では作成できないためである。
// 権限が無くシンボリックリンクを作れない環境では、確認を省く。
let linked = false;
try {
    fs.symlinkSync('empty.txt', path.join(src, 'link.txt'));
    linked = true;
} catch { /* 作れないなら試さない */ }

const zip = path.join(work, 'out.zip');
const n = zipDir(src, zip);
ok(n === 4, '4つのファイルがすべて入った（シンボリックリンクは数えない・' + n + '）');

// zip の中身を自前の処理で読む。会社の端末には unzip が無いためである。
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
        // ローカルヘッダを読む。中央ディレクトリの位置が1つでもずれていれば、シグネチャが一致しない。
        const hnlen = buf.readUInt16LE(head + 26);
        const helen = buf.readUInt16LE(head + 28);
        const from = head + 30 + hnlen + helen;
        const body = buf.subarray(from, from + csize);
        found.set(name, {
            utf8: !!(flags & 0x800),
            // ローカルヘッダの UTF-8 のフラグも確認する。
            // 名前をローカルヘッダから読むソフトでは、中央ディレクトリだけにフラグがあっても、日本語の名前が正しく表示されない。
            utf8Local: !!(buf.readUInt16LE(head + 6) & 0x800),
            localName: buf.subarray(head + 30, head + 30 + hnlen).toString('utf8'),
            local: buf.readUInt32LE(head) === 0x04034b50,
            // ローカルヘッダのサイズと CRC も確認する。先頭から順に展開するソフトは、ローカルヘッダの値を使う。
            localSame: buf.readUInt32LE(head + 14) === sum
                && buf.readUInt32LE(head + 18) === csize
                && buf.readUInt32LE(head + 22) === usize,
            // 展開できない場合は null を記録し、試験を「NG」にする。
            // 例外のままにすると、試験が異常終了し、残りの項目を確認できないためである。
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
// CRC を照合する。展開するソフトは、CRC が一致しない zip を「壊れています」と表示して展開しない。
ok([...found.values()].every((f) => f.text !== null && crcSlow(f.text) === f.sum),
   'CRC が中身と合っている');
ok(!!squash && squash.csize < squash.usize, 'よく圧縮できる文字は圧縮されている');
ok(!!squash && squash.text && squash.text.toString('utf8') === 'あ'.repeat(5000), '圧縮したものが元に戻る');

// 圧縮できないデータが、圧縮せずに入っていることを確認する。
// 圧縮済みのデータ（png・exe のリソース）を deflate で圧縮すると、サイズが増える場合がある。
const bin = found.get('amber-win-x64/noise.bin');
ok(!!bin && bin.csize === bin.usize, '圧縮できないものは、そのまま入っている（大きくしない）');
ok(!!bin && bin.text && Buffer.compare(bin.text, noise) === 0, '乱数の中身がそのまま戻る');

const empty = found.get('amber-win-x64/empty.txt');
ok(!!empty && empty.usize === 0, '空のファイルも入る');

ok([...found.keys()].every((k) => k.startsWith('amber-win-x64/')),
   'いちばん上のフォルダごと入っている');
if (linked) ok(!found.has('amber-win-x64/link.txt'), 'シンボリックリンクは入っていない');

// build-win.js が作る `amber-gui.zip` に、サンプルのノートとテンプレートが入っているかを確認する。
// 入っていないと、会社でビルドした環境でだけ、サンプルを使用できないためである。
{
    const { guiZip } = require('./build-win.js');
    const made = path.join(work, 'amber-gui.zip');
    guiZip(made);
    const whole = fs.readFileSync(made).toString('latin1');
    const inside = (rel) => whole.includes(Buffer.from(rel, 'utf8').toString('latin1'));
    const root = path.join(__dirname, '..');
    for (const sub of ['packaging/welcome', 'packaging/templates']) {
        const names = fs.readdirSync(path.join(root, sub), { recursive: true, withFileTypes: true })
            .filter((d) => d.isFile())
            .map((d) => path.relative(root, path.join(d.parentPath || d.path, d.name)).split(path.sep).join('/'));
        const missing = names.filter((rel) => !inside(rel));
        ok(names.length > 0 && missing.length === 0, `build-win.js の zip に ${sub} が入っている（${names.length} 個・不足 ${missing.length} 個）`);
    }
}

fs.rmSync(work, { recursive: true, force: true });
if (bad) { console.error('zip: ' + bad + ' 件が失敗しました'); process.exit(1); }
console.log('zip は、作成して読み直すと、元に戻ります');
