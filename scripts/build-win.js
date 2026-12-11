#!/usr/bin/env node
/*
 * **会社の Windows で実行するビルドのスクリプト**（依頼 639・本人「資材をもちこむだけにして、社内では
 * ビルドするだけにしたい。持ち込む資材は amber-src.zip だけ」）。
 *
 *     node scripts\build-win.js --electron C:\electron-v33.4.11-win32-x64
 *
 * 作成されるファイルは次の 3 つ（出力先は `--out`、初期設定は `dist`）:
 *
 *   * `amber-gui.zip`                    同梱する側（crmaine）へ渡す画面の一式
 *   * `amber-server-win-x64.exe.zip`     エンジン（持ち込んだ実行ファイルを zip にしたもの）
 *   * `amber-win-x64-office-<版>.zip`    会社向けの ambər 本体
 *
 * **ビルドするだけで、ダウンロードはしない。** 会社の端末は社内ネットワークの外に接続できない（依頼 586）ので、
 * 必要なものは**すべて持ち込んだ一式の中にある**:
 *
 *   * 画面（`gui/`。`vendor/` に Monaco と mermaid が入っているので、`npm` は不要）
 *   * マークとサンプル（`packaging/`）
 *   * エンジン（`amber-server-win-x64.exe`。Rust も不要）
 *
 * **Electron だけは一式の外から指定する。** 約 100MB あるものを毎回配布するより、会社に既に
 * ある一式（cian と同じもの）を `--electron` で指定するほうが速いため。
 * 名前とアイコンを exe に埋め込む場合は `--rcedit C:\tools\rcedit-x64.exe` を指定する（指定しなくても
 * ビルドできる。その場合は Electron の名前とアイコンのままになる）。
 *
 * **通常の版も必要な場合は** `--full` を指定すると、`amber-win-x64-<版>.zip` も作成される。
 * 初期設定では会社向け（office）だけを作成する。同じフォルダに二つの版が並ぶと、どちらを配布したのか
 * 分からなくなるため（依頼 602 と同じ理由）。
 */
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

/// 版の番号を `gui/package.json` から読む。ファイル名に版を埋め込むのはこの関数だけである。
function version() {
    return JSON.parse(fs.readFileSync(path.join(ROOT, 'gui', 'package.json'), 'utf8')).version;
}

/// 持ち込んだエンジンのパスを返す。**一式の中の決まった場所を最初に探す。**
/// エンジンは一式の中に置いてあるので、通常は `--engine` を指定しなくてよいため。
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

/// 同梱する側へ渡す `amber-gui.zip` を作成する。**中身は `packaging/gui_zip.py`
/// と同じ**で、画面とマークとサンプルのノートである。会社の端末には python が
/// 無いことが多いので、この関数は Node だけで作成する（`scripts/zip.js`）。
function guiZip(out) {
    const rows = [];
    const walk = (dir, into) => {
        for (const name of fs.readdirSync(dir).sort()) {
            // **`node_modules` は入れない。** node_modules には Electron 本体が入っているが、
            // 同梱する側は自分の Electron で画面を動かすため。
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
    walk(path.join(ROOT, 'packaging', 'welcome'), 'packaging/welcome');
    // **`LICENSE` も入れる**（`packaging/gui_zip.py` と同じ）。入れないと、同梱する
    // 側の配布物に amber のライセンスが含まれなくなるため。
    const lic = path.join(ROOT, 'LICENSE');
    if (fs.existsSync(lic)) rows.push({ at: lic, rel: 'LICENSE' });
    for (const r of rows) {
        if (!fs.existsSync(r.at)) die('ファイルがありません: ' + r.at);
    }
    // **フォルダの項目も入れる**（Python 版と同じ）。入れないと、Unix で
    // 展開したときに中に入れない（権限の無い）フォルダが作成されることがあるため。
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

    // 2. エンジンを zip にする。**中身はエンジン 1 つで、ファイル名は変えない。**
    // 展開した人が名前を変えずにそのまま置けるようにするため（リリースのファイルと同じ形）。
    const engZip = path.join(outDir, 'amber-server-win-x64.exe.zip');
    zipFiles([{ at: eng, rel: 'amber-server-win-x64.exe' }], engZip);
    console.log('作成しました: ' + engZip);

    // 3. 本体をビルドする。**ビルドは `pack.js` で行う。** 会社でもリリースでも同じスクリプトで
    // ビルドするため（処理を二か所に書くと、配布物と手元のビルドが異なるものになりうる）。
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

    // **最後に作成したファイルを確認する。** 作成できていない配布物を配布しないため（`pack.js` も
    // 中身を確認するが、ここでは 3 つのファイルがそろったかを確認する）。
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
module.exports = { outDirOf };
