#!/usr/bin/env node
/* 会社の Windows で amber をビルドするための一式を、ネットワークに接続できる環境で作成する（依頼 550）。
 * 使い方: `node scripts/offline-kit.js --out dist [--zip]`。詳しい説明: docs/source-notes.ja.md */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { zipDir } = require('./zip');

const ROOT = path.join(__dirname, '..');
const arg = (name, fallback = null) => {
    const i = process.argv.indexOf('--' + name);
    if (i < 0) return fallback;
    const v = process.argv[i + 1];
    return !v || v.startsWith('--') ? true : v;
};
const has = (name) => process.argv.includes('--' + name);

const version = (fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8')
    .match(/^version = "(.+?)"/m) || [, '0.0.0'])[1];

function copy(from, to) {
    const st = fs.lstatSync(from);
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        for (const n of fs.readdirSync(from)) copy(path.join(from, n), path.join(to, n));
    } else {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        fs.chmodSync(to, st.mode);
    }
}

function stop(what, how) {
    console.error('NG: ' + what);
    console.error('  ' + how);
    process.exit(1);
}

const out = path.resolve(arg('out') || path.join(ROOT, 'dist'));
const kit = path.join(out, 'amber-kit-' + version);
fs.rmSync(kit, { recursive: true, force: true });
fs.mkdirSync(kit, { recursive: true });

// 1. amber のソース。`git archive` で取り出す。
// `target/` や `node_modules/` など、git が管理していないファイルを入れないためである。
const src = path.join(kit, 'amber');
fs.mkdirSync(src, { recursive: true });
execFileSync('sh', ['-c',
    `git -C '${ROOT}' archive --format=tar HEAD | tar -x -C '${src}'`]);
const dirty = execFileSync('git', ['-C', ROOT, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
if (dirty) {
    // コミットしていない変更がある場合は、警告を表示する。
    // `git archive` が取り出すのは HEAD で、コミットしていない変更は一式に入らないためである。
    console.log('注意: コミットしていない変更があります。一式に入るのは HEAD の中身です:');
    for (const l of dirty.split('\n').slice(0, 8)) console.log('  ' + l);
}

// 2. gui/vendor（git の管理外）
const vendor = path.join(ROOT, 'gui', 'vendor');
if (!fs.existsSync(path.join(vendor, 'monaco', 'vs', 'loader.js'))) {
    stop('gui/vendor/ がありません（エディタと図のライブラリ）。',
         'cd gui && npm install && node vendor.js を実行してください');
}
copy(vendor, path.join(src, 'gui', 'vendor'));

// 3. Electron の win32 一式
let electron = arg('electron');
if (!electron) {
    const beside = fs.readdirSync(path.join(ROOT, '..'))
        .filter((n) => /^electron-v.*win32-x64$/.test(n)).sort().pop();
    if (beside) electron = path.join(ROOT, '..', beside);
}
if (!electron || !fs.existsSync(path.join(electron, 'electron.exe'))) {
    stop('Windows の Electron がありません。',
         'https://github.com/electron/electron/releases から electron-v33.4.11-win32-x64.zip をダウンロードして展開し、--electron で指定してください');
}
const electronName = path.basename(electron);
copy(electron, path.join(kit, electronName));

// 4. エンジン。CRT も静的にリンクした実行ファイルのため、置くだけで動く。
let engine = arg('engine') || arg('server');
if (!engine) {
    const at = path.join(out, 'amber-server-win-x64.exe');
    if (fs.existsSync(at)) engine = at;
}
if (!engine || !fs.existsSync(engine)) {
    stop('Windows のエンジン（amber-server-win-x64.exe）がありません。',
         'gh release download --pattern amber-server-win-x64.exe --dir ' + out + '  （または --engine で指定してください）');
}
copy(engine, path.join(kit, 'amber-server-win-x64.exe'));

// 5. rcedit（任意）
const rcedit = arg('rcedit');
let rceditName = null;
if (rcedit && rcedit !== true && fs.existsSync(rcedit)) {
    rceditName = path.basename(rcedit);
    copy(rcedit, path.join(kit, rceditName));
}

// 6. 組み方.txt（ビルドの手順書）。コマンドは、貼り付けてそのまま実行できる形で書く。
// 説明はコマンドと別の行に書く。
const line = ['node scripts\\pack.js --out dist --platform win32',
    '  --electron ..\\' + electronName,
    '  --engine ..\\amber-server-win-x64.exe',
    ...(rceditName ? ['  --rcedit ..\\' + rceditName] : []),
    '  --zip'].join(' ^\r\n');
fs.writeFileSync(path.join(kit, '組み方.txt'), [
    'ambər ' + version + ' を、ネットワークに接続できない Windows でビルドする手順',
    '',
    '必要なもの: この一式と、Node.js（node --version を実行して版が表示されること）だけです。',
    'ビルドの途中でネットワークには接続しません。',
    '',
    '1. この一式をフォルダごと、ビルドする環境の任意の場所に置きます（例: C:\\amber-kit）。',
    '2. コマンドプロンプトで amber のフォルダに移動します。',
    '',
    '   cd C:\\amber-kit\\amber',
    '',
    '3. 次のコマンドを入力してビルドします。',
    '',
    line,
    '',
    '   dist\\amber-win-x64\\amber.exe が作成されます。',
    '   --zip を付けると dist\\amber-win-x64-' + version + '.zip も作成されます。',
    '',
    ...(rceditName ? [] : [
        '（exe のアイコンと名前は Electron のままです。変更する場合は rcedit-x64.exe を',
        '  この一式に入れて、--rcedit ..\\rcedit-x64.exe を追加してください）',
        '',
    ]),
    '困ったとき:',
    '  「gui/vendor/ がありません」と表示される場合 … この一式の amber\\gui\\vendor が',
    '                                 欠けています。一式を持ち込み直してください。',
    '  「Windows のエンジンがありません」と表示される場合 … --engine に指定したパスが誤っています。',
    '',
].join('\r\n'));

const mb = (dir) => {
    let n = 0;
    const walk = (at) => {
        const st = fs.lstatSync(at);
        if (st.isSymbolicLink()) return;
        if (st.isDirectory()) for (const c of fs.readdirSync(at)) walk(path.join(at, c));
        else n += st.size;
    };
    walk(dir);
    return (n / 1024 / 1024).toFixed(1) + ' MB';
};
console.log('できました: ' + kit + '  (' + mb(kit) + ')');
console.log('  amber/                    今の HEAD ＋ gui/vendor');
console.log('  ' + electronName);
console.log('  amber-server-win-x64.exe');
if (rceditName) console.log('  ' + rceditName);
console.log('  組み方.txt');
if (has('zip')) {
    const zip = kit + '.zip';
    fs.rmSync(zip, { force: true });
    const n = zipDir(kit, zip);
    console.log('zip: ' + zip + '  (' + mb(path.dirname(zip)) + ' のうち ' + n + ' 件)');
}
