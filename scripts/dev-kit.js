#!/usr/bin/env node
/* 会社の端末で修正・ビルド・試験をするための `amber-dev.zip` を作成する（依頼 640・641）。
 * 使い方: `node scripts/dev-kit.js --rust-version 版 --vendor フォルダ --engine 実行ファイル` */
'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { zipFiles } = require('./zip');
const { arg, die } = require('./kit-args');

const ROOT = path.join(__dirname, '..');

/// Rust のインストーラーの URL を、版の番号から作成して返す。
/// CI がビルドに使った版を渡すと、会社でも同じ版をインストールできる。rust-lang.org は古い版も公開し続ける。
const rustMsi = (v) =>
    `https://static.rust-lang.org/dist/rust-${v}-x86_64-pc-windows-gnu.msi`;

/// Windows のビルドに使わない依存クレート。不要か判断できないものは残す。
/// 足りないとビルドが失敗し、会社の端末では追加で取得できないためである。
const NOT_ON_WINDOWS = [
    'linux-raw-sys',   // Linux の system call の型（18MB）
];

/// git が管理しているファイルのパスの一覧を返す（依頼 640）。
/// CI のルートに置かれる `vendor/` や `rustdist/` など、管理していないファイルを一式に入れないためである。
function tracked() {
    const out = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'buffer' });
    return out.toString('utf8').split('\0').filter(Boolean);
}

function walk(dir, into, out, skip = () => false) {
    for (const name of fs.readdirSync(dir).sort()) {
        if (skip(name)) continue;
        const at = path.join(dir, name);
        const st = fs.lstatSync(at);
        if (st.isSymbolicLink()) continue;
        const rel = into + '/' + name;
        if (st.isDirectory()) walk(at, rel, out, skip);
        else out.push({ at, rel });
    }
}

/// 一式に入れる「はじめに読んでください.txt」の文を返す。改行は Windows のメモ帳で読めるように CRLF にする。
function readmeText(version, rustVersion) {
    return [
        `ambər ${version}：会社で修正・ビルド・試験をするための一式`,
        '',
        '（ビルドだけを行う場合は、サイズの小さい amber-src.zip で足ります）',
        '',
        '■ 初回のみ: Rust をインストールする（この一式には入っていません）',
        '',
        '    Rust 本体は 375MB あり、ambər の版が変わっても中身は同じです。',
        '    毎回持ち込む必要がないため、この一式には入れていません（依頼 641）。',
        '',
        '    ネットワークに接続できる端末で下のファイルをダウンロードし、この一式と一緒に USB へ入れて',
        '    ください。ダウンロードは一度だけで、次からは同じファイルを使い回せます。',
        '',
        `        ${rustMsi(rustVersion)}`,
        '',
        `    ダウンロードした rust-${rustVersion}-x86_64-pc-windows-gnu.msi をダブルクリックし、`,
        '    初期設定のままインストールを進めてください。',
        '',
        '    Visual Studio は不要です（このインストーラに、ビルドに必要なものがすべて入っています）。',
        '    インストールできたかの確認:  cargo --version',
        '',
        '■ 修正してビルドする',
        '',
        '    cd amber',
        '    cargo build --release -p amber-server --target x86_64-pc-windows-gnu',
        '',
        '    作成されるファイル: target\\x86_64-pc-windows-gnu\\release\\amber-server.exe',
        '    このファイルを gui\\amber-server.exe として置くと、画面がこのエンジンを使います。',
        '',
        '■ 試験する',
        '',
        '    cargo test --workspace                 core の試験すべて（約 242 件）',
        '    python scripts\\requests.py             依頼の記録ファイル（依頼が守られているか）',
        '    node scripts\\win-test.js               デスクトップ版の Windows 向けの処理',
        '',
        '    ※ jsdom を使う試験（paper-test など）は npm が必要なため、会社では実行できません。',
        '',
        '■ 配布物をビルドする',
        '',
        '    node scripts\\build-win.js --electron C:\\electron-v33.4.11-win32-x64',
        '',
        '■ ネットワークには接続しません',
        '',
        '    依存クレートは amber\\vendor\\ から読みます（amber\\.cargo\\config.toml で指定しています）。',
        '    cargo がネットワークに接続することはありません。',
        '',
        '■ ライセンス',
        '',
        '    Rust は MIT / Apache-2.0、依存クレートはそれぞれの crate のライセンスに従います',
        '    （ライセンスのファイルは vendor\\<名前>\\ の中に入っています）。',
        '',
    ].join('\r\n');
}

function main() {
    const rustVersion = String(arg('rust-version') || '');
    const vendor = String(arg('vendor') || '');
    const engine = String(arg('engine') || arg('server') || '');
    const out = path.resolve(String(arg('out', 'out/amber-dev.zip')));
    // Rust の版は、引数で受け取り、形式を確認する。版の番号は URL に埋め込むため、誤るとダウンロードできない。
    if (!/^\d+\.\d+\.\d+$/.test(rustVersion)) {
        die('Rust の版がありません（--rust-version 1.98.0 のように渡してください）: '
            + (rustVersion || '(指定されていません)'));
    }
    for (const [what, at] of [['依存（cargo vendor）', vendor], ['エンジン', engine]]) {
        if (!at || !fs.existsSync(at)) die(what + 'がありません: ' + (at || '(指定されていません)'));
    }

    const rows = [];
    // 1. ソース一式。git が管理しているファイルだけを入れる。
    for (const rel of tracked()) {
        const at = path.join(ROOT, rel);
        if (fs.existsSync(at) && fs.statSync(at).isFile()) {
            rows.push({ at, rel: 'amber-dev/amber/' + rel });
        }
    }
    // 画面のライブラリ（gui/vendor）だけは git の管理外なので、別に追加する（`npm` が置いたファイルのコピー）。
    walk(path.join(ROOT, 'gui', 'vendor'), 'amber-dev/amber/gui/vendor', rows);
    // 2. 依存クレートのソース。Linux 専用のものは除外する。
    const dropped = [];
    walk(vendor, 'amber-dev/amber/vendor', rows, (n) => {
        if (NOT_ON_WINDOWS.some((x) => n === x || n.startsWith(x + '-'))) {
            dropped.push(n);
            return true;
        }
        return false;
    });
    // 3. ビルド済みのエンジン（Rust 本体は入れない。理由はファイルの先頭のコメントを参照）。
    rows.push({ at: engine, rel: 'amber-dev/amber/amber-server-win-x64.exe' });

    // 4. 依存クレートを vendor から読ませる、Cargo の設定ファイル。ネットワークへの接続も止める。
    const conf = [
        '# 依存クレートは、同じ階層の vendor から読む（依頼 640）。',
        '# **ネットワークには接続しない。** 会社の端末は社内ネットワークの外に接続できないため。',
        '[source.crates-io]',
        'replace-with = "vendored-sources"',
        '',
        '[source.vendored-sources]',
        'directory = "vendor"',
        '',
    ].join('\n');
    const tmpDir = path.join(path.dirname(out), '.kit-tmp');
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    const confAt = path.join(tmpDir, 'config.toml');
    fs.writeFileSync(confAt, conf);
    rows.push({ at: confAt, rel: 'amber-dev/amber/.cargo/config.toml' });

    const version = JSON.parse(
        fs.readFileSync(path.join(ROOT, 'gui', 'package.json'), 'utf8')
    ).version;
    const readAt = path.join(tmpDir, 'はじめに読んでください.txt');
    fs.writeFileSync(readAt, readmeText(version, rustVersion));
    rows.push({ at: readAt, rel: 'amber-dev/はじめに読んでください.txt' });

    // 必要なファイルがそろっているかを確認する。会社の端末では、足りないファイルを後から取得できない。
    const have = new Set(rows.map((r) => r.rel));
    const must = [
        'amber-dev/amber/Cargo.toml',
        'amber-dev/amber/crates/amber-core/src/api.rs',
        'amber-dev/amber/crates/vendor/onenote_parser/Cargo.toml',
        'amber-dev/amber/gui/vendor/monaco/vs/loader.js',
        'amber-dev/amber/scripts/build-win.js',
        'amber-dev/amber/REQUESTS.ja.md',
        'amber-dev/amber/.cargo/config.toml',
        'amber-dev/amber/amber-server-win-x64.exe',
    ];
    const missing = must.filter((m) => !have.has(m));
    if (missing.length) die('一式に足りないものがあります:\n  ' + missing.join('\n  '));

    zipFiles(rows, out);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    const mb = (n) => Math.round(n / 1024 / 1024);
    console.log('作成しました: ' + out);
    console.log('  ' + rows.length + ' ファイル ・ ' + mb(fs.statSync(out).size) + ' MB');
    if (dropped.length) console.log('  除外した依存クレート（Windows では使われない）: ' + dropped.join(' / '));
}

main();
