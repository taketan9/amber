#!/usr/bin/env node
/*
 * **会社で修正・ビルド・試験をするための一式（`amber-dev.zip`）を作成する**（依頼 640）。
 *
 *     node scripts/dev-kit.js --rust-version 1.98.0 \
 *                             --vendor vendor --engine dist/amber-server-win-x64.exe \
 *                             --out out/amber-dev.zip
 *
 * 配布物は次の二つに分けてある（本人が決めた）:
 *
 *   * `amber-src.zip`（10MB・依頼 639）: **ビルドだけができる。** 通常持ち込むのはこちら
 *   * `amber-dev.zip`（約 40MB・このスクリプトが作成する）: **修正もできる。** core（Rust）のソースまで含む
 *
 * 中身:
 *
 *   amber-dev/
 *     はじめに読んでください.txt   ← Rust のダウンロード先と、実行するコマンド
 *     amber/                       ← ソース一式（画面も core も・試験も含む）
 *       .cargo/config.toml         ← 依存クレートを下の vendor から読む設定（ネットワークに接続しない）
 *       vendor/                    ← 依存クレートのソース（`cargo vendor`）
 *       amber-server-win-x64.exe   ← ビルド済みのエンジン（ビルドする前でも画面を動かせる）
 *
 * **Rust 本体（375MB）は入れない**（依頼 641・本人が決めた）。
 * Rust 本体は amber の版が変わっても 1 バイトも変わらないので、版ごとに入れると
 * 同じ 375MB がリリースの数だけ増えるため。代わりに `はじめに読んでください.txt` に
 * **版の番号を埋め込んだ URL** を書く。ネットワークに接続できないのは会社の端末だけで、
 * **ダウンロードする人の端末は接続できるため。** ダウンロードは一度だけで、次からは USB の
 * ファイルを使い回せる。
 *
 * **Linux でしか使わない依存クレートは除外する**（`linux-raw-sys` ほか・18MB）。
 * Windows の環境では一度も使われないため。
 */
'use strict';
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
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

/// **Rust 本体のダウンロード先の URL を返す。** URL には版の番号を埋め込む。
/// Rust が 1.99 になっても、1.98.0 のファイルはそのまま残る（rust-lang.org は古い版を削除しない）。
/// CI がビルドに使った版をそのまま渡すので、**会社でインストールする Rust と、CI で
/// ビルドに成功した Rust が同じものになる。**
const rustMsi = (v) =>
    `https://static.rust-lang.org/dist/rust-${v}-x86_64-pc-windows-gnu.msi`;

/// Windows の環境では使われない依存クレート。**Windows でのビルドに不要なもの**だけを挙げる。
/// 判断に迷うものは残す。除外して足りなくなるほうが、サイズが大きいことよりも対処に手間がかかるため。
const NOT_ON_WINDOWS = [
    'linux-raw-sys',   // Linux の system call の型（18MB）
];

/// ソース一式には **git が管理しているファイルだけ**を入れる（依頼 640）。
///
/// 除外する名前を列挙する方法で選ぶと、**ビルドした場所にあった関係の無いファイルまで入る**ため。
/// たとえば CI ではリポジトリのルートに `vendor/`（依存クレート 100MB）と `rustdist/`
/// （Rust 本体 358MB）が置かれる。git の管理下のファイルだけを選べば、そうしたファイルは入らない。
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
    // **Rust の版は推測せず、引数で受け取る。** 版の番号は URL に埋め込むので、
    // 誤った URL を配布すると、会社でダウンロードしたときに初めてファイルが無いと分かるため。
    if (!/^\d+\.\d+\.\d+$/.test(rustVersion)) {
        die('Rust の版がありません（--rust-version 1.98.0 のように渡してください）: '
            + (rustVersion || '(指定されていません)'));
    }
    for (const [what, at] of [['依存（cargo vendor）', vendor], ['エンジン', engine]]) {
        if (!at || !fs.existsSync(at)) die(what + 'がありません: ' + (at || '(指定されていません)'));
    }

    const rows = [];
    // 1. ソース一式（画面も core も、試験も依頼の記録ファイルも）。**git が管理している
    // ファイルだけ**を入れる。ビルドした場所にある関係の無いファイルを含めないため。
    for (const rel of tracked()) {
        const at = path.join(ROOT, rel);
        if (fs.existsSync(at) && fs.statSync(at).isFile()) {
            rows.push({ at, rel: 'amber-dev/amber/' + rel });
        }
    }
    // 画面のライブラリ（gui/vendor）だけは git の管理外なので、別に追加する（`npm` が置いたファイルのコピー）。
    walk(path.join(ROOT, 'gui', 'vendor'), 'amber-dev/amber/gui/vendor', rows);
    // 2. 依存クレートのソース。**Linux 専用のものは除外する。**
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

    // 4. 依存クレートの場所を Cargo に指定する設定ファイル。**ネットワークに接続させない**ための設定でもある。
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

    // **必要なファイルがそろっているかを確認する。** 入れ忘れは、持ち込んでから気づくことになるため。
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
