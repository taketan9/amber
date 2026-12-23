#!/usr/bin/env node
/* 会社の Windows で、ネットワークに接続せずに、会社向けの版をビルドする（依頼 586・602・639）。
 * 実行: node scripts\build-win.js --electron <フォルダ>（説明: docs/source-notes.ja.md） */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { zipFiles } = require('./zip');

const ROOT = path.join(__dirname, '..');

function arg(name, fallback = null) {
    const i = process.argv.indexOf('--' + name);
    if (i < 0) return fallback;
    const v = process.argv[i + 1];
    return !v || v.startsWith('--') ? true : v;
}
const has = (name) => process.argv.includes('--' + name);

function die(why) {
    console.error(why);
    process.exit(1);
}

/// 版の番号を `gui/package.json` から読む。ファイル名に埋め込む版は、すべて version() の値を使う。
function version() {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'gui', 'package.json'), 'utf8')).version;
}

/// 持ち込んだエンジンのパスを返す。`--engine` の指定が無い場合は、一式の中の決まった場所を探す。
function engine() {
    const given = arg('engine') || arg('server');
    const tries = given && given !== true
        ? [given]
        : [
            path.join(ROOT, 'amber-server-win-x64.exe'),
            path.join(ROOT, 'engine', 'amber-server-win-x64.exe'),
        ];
    const at = tries.find((p) => fs.existsSync(p));
    if (!at) {
        die('エンジンがありません: ' + tries.join(' / ')
            + '\n（持ち込んだ一式の中の amber-server-win-x64.exe を --engine で指定してください）');
    }
    return at;
}

/// 同梱する側へ渡す `amber-gui.zip`（画面・アイコン・サンプルのノートとテンプレート）を作成する。
/// 会社の端末には python が無いことが多いため、`packaging/gui_zip.py` を使わずに Node だけで作成する。
function guiZip(out) {
    const rows = [];
    const walk = (dir, into) => {
        for (const name of fs.readdirSync(dir).sort()) {
            // `node_modules` は入れない。中に Electron 本体が入っているが、
            // 同梱する側は自分の Electron で画面を動かすためである。
            if (name === 'node_modules') continue;
            const at = path.join(dir, name);
            const rel = into + '/' + name;
            if (fs.statSync(at).isDirectory()) walk(at, rel);
            else rows.push({ at, rel });
        }
    };
    walk(path.join(ROOT, 'gui'), 'gui');
    rows.push({
        at: path.join(ROOT, 'packaging', 'amber-mark.png'),
        rel: 'packaging/amber-mark.png',
    });
    for (const sub of ['welcome', 'templates']) walk(path.join(ROOT, 'packaging', sub), 'packaging/' + sub);
    // `LICENSE` も入れる（`packaging/gui_zip.py` と同じ）。
    // 同梱する側の配布物に、amber のライセンスを含めるためである。
    const lic = path.join(ROOT, 'LICENSE');
    if (fs.existsSync(lic)) rows.push({ at: lic, rel: 'LICENSE' });
    for (const r of rows) {
        if (!fs.existsSync(r.at)) die('ファイルがありません: ' + r.at);
    }
    // フォルダの項目も入れる（`packaging/gui_zip.py` と同じ）。入れないと、Unix で展開したときに、
    // 権限が無くて中に入れないフォルダが作成される場合があるためである。
    const dirs = new Set();
    for (const r of rows) {
        const parts = r.rel.split('/');
        for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
    }
    const all = [...[...dirs].sort().map((d) => ({ rel: d, dir: true })), ...rows];
    zipFiles(all, out);
    return rows.length;
}

/// 出力先のフォルダを返す。絶対パス（`C:\amber\dist` など）はそのまま使い、相対パスは cwd から数える。
function outDirOf(given, cwd, p = path) {
    return p.resolve(cwd, String(given));
}

function main() {
    const outDir = outDirOf(arg('out', 'dist'), process.cwd());
    const electron = arg('electron');
    if (!electron || electron === true) {
        die('Windows の Electron の一式を --electron で指定してください'
            + '\n（cian と同じもので構いません: 例 C:\\electron-v33.4.11-win32-x64）');
    }
    if (!fs.existsSync(path.join(String(electron), 'electron.exe'))) {
        die('electron.exe がありません: ' + electron);
    }
    fs.mkdirSync(outDir, { recursive: true });
    const eng = engine();
    const v = version();

    // 1. 画面の一式を作成する。
    const gui = path.join(outDir, 'amber-gui.zip');
    const n = guiZip(gui);
    console.log('作成しました: ' + gui + '（' + n + ' ファイル）');

    // 2. エンジンを zip にする。中身はエンジン 1 つで、ファイル名はリリースのファイルと同じにする。
    // 展開した人が、名前を変えずに置けるようにするためである。
    const engZip = path.join(outDir, 'amber-server-win-x64.exe.zip');
    zipFiles([{ at: eng, rel: 'amber-server-win-x64.exe' }], engZip);
    console.log('作成しました: ' + engZip);

    // 3. 本体は `pack.js` でビルドする。
    // 会社でもリリースでも同じスクリプトを使い、配布物と手元のビルドの違いを無くすためである。
    const pack = (edition, into) => {
        const args = [
            path.join(__dirname, 'pack.js'), '--out', into, '--platform', 'win32',
            '--electron', String(electron), '--engine', eng, '--zip',
        ];
        if (edition === 'office') args.push('--edition', 'office');
        const rcedit = arg('rcedit');
        if (rcedit && rcedit !== true) args.push('--rcedit', String(rcedit));
        execFileSync(process.execPath, args, { stdio: 'inherit', cwd: process.cwd() });
    };
    pack('office', outDir);
    if (has('full')) pack('full', outDir);

    // 最後に、3 つのファイルがそろったかを確認する（中身は `pack.js` が確認する）。
    // 作成できていない配布物を配布しないためである。
    const want = [
        'amber-gui.zip',
        'amber-server-win-x64.exe.zip',
        `amber-win-x64-office-${v}.zip`,
        ...(has('full') ? [`amber-win-x64-${v}.zip`] : []),
    ];
    const missing = want.filter((f) => !fs.existsSync(path.join(outDir, f)));
    if (missing.length) die('作成できていないファイルがあります: ' + missing.join(' / '));
    console.log('');
    console.log('作成しました（' + outDir + '）:');
    for (const f of want) {
        console.log('  ' + f + '  ' + Math.round(fs.statSync(path.join(outDir, f)).size / 1024) + ' KB');
    }
}

if (require.main === module) main();
module.exports = { outDirOf, guiZip };
