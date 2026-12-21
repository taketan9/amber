#!/usr/bin/env node
/*
 * **会社へ持ち込む一式（`amber-src.zip`）を作成する**（依頼 639）。
 *
 *     node scripts/src-zip.js --engine dist/amber-server-win-x64.exe --out out/amber-src.zip
 *
 * 会社の端末は社内ネットワークの外に接続できず（依頼 586）、Rust も npm も無い。このため**ビルドに
 * 必要なものを、すべて 1 つの zip に入れて持ち込む**:
 *
 *   * `gui/`        画面。`vendor/`（Monaco・mermaid）も入れるので、`npm` は不要
 *   * `packaging/`  マーク・サンプルのノート・テンプレート
 *   * `scripts/`    ビルドのスクリプト（`build-win.js` / `pack.js` / `zip.js`）
 *   * `amber-server-win-x64.exe` エンジン。これがあるので Rust は不要
 *   * `はじめに読んでください.txt` 実行するコマンドを書いた手順書
 *
 * **Electron は入れない。** 約 100MB あり、会社には cian 用の Electron が既にあるため
 * （ビルドするときに `--electron` で指定する）。
 *
 * zip の名前は `cian-src` / `crmaine-src` とそろえ、中のフォルダは `amber-src` にする。
 * 利用者が慣れている名前にそろえるため（依頼 550 と同じ）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { zipFiles } = require('./zip');

const ROOT = path.join(__dirname, '..');

function arg(name, fallback = null) {
    const i = process.argv.indexOf('--' + name);
    if (i < 0) return fallback;
    const v = process.argv[i + 1];
    return !v || v.startsWith('--') ? true : v;
}

function die(why) {
    console.error(why);
    process.exit(1);
}

/// zip に入れるスクリプト。**ビルドに必要なものだけを入れる。** 試験や取り込みのスクリプトまで入れると、
/// 会社の利用者がどのスクリプトを実行するのかを探すことになるため。
const TOOLS = ['build-win.js', 'pack.js', 'zip.js', 'gui-source.js'];

function rows(engine, version) {
    const out = [];
    const walk = (dir, into, skip = () => false) => {
        for (const name of fs.readdirSync(dir).sort()) {
            if (skip(name)) continue;
            const at = path.join(dir, name);
            const rel = into + '/' + name;
            if (fs.statSync(at).isDirectory()) walk(at, rel, skip);
            else out.push({ at, rel });
        }
    };
    // **`node_modules` は入れない。** 約 500MB あり、ビルドには不要なため
    // （実行時に必要なものは `gui/vendor/` に入っている）。
    walk(path.join(ROOT, 'gui'), 'amber-src/gui', (n) => n === 'node_modules');
    walk(path.join(ROOT, 'packaging'), 'amber-src/packaging');
    for (const t of TOOLS) {
        out.push({ at: path.join(ROOT, 'scripts', t), rel: 'amber-src/scripts/' + t });
    }
    out.push({ at: engine, rel: 'amber-src/amber-server-win-x64.exe' });
    // **ライセンスのファイルも入れる**（`amber-gui.zip` の中にも入る）。入れないと、同梱する側の
    // 配布物に amber のライセンスが含まれなくなるため。
    const lic = path.join(ROOT, 'LICENSE');
    if (fs.existsSync(lic)) out.push({ at: lic, rel: 'amber-src/LICENSE' });
    return out;
}

/// 実行するコマンドを書いた手順書を作成する。**利用者はこの手順書しか読まない**ので、
/// この手順書だけでビルドできるように書く。
function readme(version) {
    return [
        `ambər ${version}：会社でビルドするための一式`,
        '',
        '必要なもの: Node（cian と同じもので構いません）と、Windows の Electron の一式です。',
        'Rust も npm も不要です（エンジンと画面のパーサーは、この一式に入っています）。',
        '',
        'ビルドするコマンド:',
        '',
        '    node scripts\\build-win.js --electron C:\\electron-v33.4.11-win32-x64',
        '',
        '名前とアイコンを exe に埋め込む場合のコマンド（埋め込まなくてもビルドできます）:',
        '',
        '    node scripts\\build-win.js --electron C:\\electron-v33.4.11-win32-x64 --rcedit C:\\tools\\rcedit-x64.exe',
        '',
        '作成されるファイル（dist の下）:',
        '',
        '    amber-gui.zip                  同梱する側へ渡す画面一式',
        '    amber-server-win-x64.exe.zip   エンジン',
        `    amber-win-x64-office-${version}.zip   会社向けの ambər 本体`,
        '',
        '通常の版（同期やカレンダーの同期が入ったもの）も必要な場合は、--full を追加します。',
        '',
        'ビルドのあいだ、ネットワークには接続しません。ダウンロードするものはありません。',
        '',
    ].join('\r\n');
}

function main() {
    const engine = String(arg('engine') || arg('server') || '');
    if (!engine || !fs.existsSync(engine)) {
        die('エンジンがありません: ' + (engine || '(--engine が指定されていません)')
            + '\n（リリースの amber-server-win-x64.exe を --engine で指定してください）');
    }
    const version = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'gui', 'package.json'), 'utf8')
    ).version;
    const out = path.resolve(String(arg('out', 'out/amber-src.zip')));
    fs.mkdirSync(path.dirname(out), { recursive: true });

    const list = rows(engine, version);
    // **必要なファイルがそろっているかを確認する。** 入れ忘れは、配布してから気づくことになるため。
    // 画面のライブラリ（Monaco・mermaid）は `npm ci && node vendor.js` を実行した環境でしかそろわない。
    const must = [
        'amber-src/gui/vendor/monaco/vs/loader.js',
        'amber-src/gui/vendor/mermaid/mermaid.min.js',
        'amber-src/gui/vendor/monaco-vim/monaco-vim.umd.js',
        'amber-src/gui/main.js',
        'amber-src/gui/screen/app.js',
        'amber-src/scripts/gui-source.js',
        'amber-src/packaging/amber-mark.png',
        'amber-src/scripts/build-win.js',
        'amber-src/amber-server-win-x64.exe',
        'amber-src/LICENSE',
    ];
    const have = new Set(list.map((r) => r.rel));
    const missing = must.filter((m) => !have.has(m));
    if (missing.length) {
        die('一式に足りないものがあります:\n  ' + missing.join('\n  ')
            + '\n（gui で `npm ci && node vendor.js` を実行してからビルドしてください）');
    }
    const notes = list.filter((r) => r.rel.startsWith('amber-src/packaging/welcome/')
        && r.rel.endsWith('.md')).length;
    if (notes < 1) die('サンプルのノートが 1 つもありません（packaging/welcome）');

    // 手順書はこの場で作成して zip に入れる（リポジトリにはファイルを置かない）。
    const tmp = path.join(path.dirname(out), 'はじめに読んでください.txt');
    fs.writeFileSync(tmp, readme(version));
    list.push({ at: tmp, rel: 'amber-src/はじめに読んでください.txt' });

    zipFiles(list, out);
    fs.rmSync(tmp, { force: true });
    console.log('作成しました: ' + out);
    console.log('  ' + list.length + ' ファイル ・ '
        + Math.round(fs.statSync(out).size / 1024 / 1024) + ' MB ・ サンプル ' + notes + ' ファイル');
}

main();
