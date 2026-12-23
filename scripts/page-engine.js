'use strict';
// 表示画面の試験（key-test・round-test・agree-test）が共用する準備の処理。
// jsdom とエンジン（amber-server）を用意する。無い場合は試験を省略し、CI では失敗にする。

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');

/// 試験に必要なものが無いことを表示して終了する。
/// CI では失敗にする。インストールの失敗を、試験の合格と区別するためである。
function giveUp(what) {
    console.log(what + (process.env.CI ? 'CI では省略せず、失敗にします。' : '今回は省略します。'));
    return process.exit(process.env.CI ? 1 : 0);
}

/// jsdom の JSDOM を返す。jsdom が無い場合は、理由を表示して終了する。
function needDom() {
    try {
        return require(path.join(ROOT, 'gui', 'node_modules', 'jsdom')).JSDOM;
    } catch {
        return giveUp('jsdom がありません。gui で npm install を実行すると、試験を実行できます。');
    }
}

/// ファイルの更新日時を返す。フォルダの場合は、中にある最も新しいファイルの更新日時を返す。
function newest(at) {
    const st = fs.statSync(at);
    if (!st.isDirectory()) return st.mtimeMs;
    return Math.max(0, ...fs.readdirSync(at).map((n) => newest(path.join(at, n))));
}

/// 最も新しいエンジンの実行ファイルのパスを返す。無い場合は、理由を表示して終了する。
/// Windows ではファイル名が `.exe` で終わるため、両方の名前を探す（依頼 434）。
function needEngine() {
    const places = ['target/release', 'target/debug', 'gui'];
    const [found] = places.flatMap((p) => ['amber-server.exe', 'amber-server'].map((n) => path.join(ROOT, p, n)))
        .filter((at) => fs.existsSync(at)).sort((a, b) => newest(b) - newest(a));
    // 古いエンジンで試験をすると、変更した core を確かめないまま合格するため、失敗にする。
    // CI では、ソースの取り出しの日時が新しくなるため比べない。
    if (found && !process.env.CI && newest(found) < newest(path.join(ROOT, 'crates'))) {
        console.error('エンジンがソース（crates/）より古いです。cargo build --release -p amber-server を実行してください。');
        process.exit(1);
    }
    if (found) return found;
    return giveUp('エンジンがありません。cargo build --release -p amber-server を実行してください。');
}

/// 試験用の画面を作成し、表示画面の処理が参照する名前を global に設定する。`#paper` の要素を返す。
function openPage() {
    const JSDOM = needDom();
    const dom = new JSDOM('<!doctype html><body><div id="paper"></div></body>');
    global.window = dom.window;
    global.document = dom.window.document;
    global.Node = dom.window.Node;
    global.DOMParser = dom.window.DOMParser;
    global.getSelection = () => dom.window.getSelection();
    return dom.window.document.getElementById('paper');
}

/// 試験用の画面とエンジンを用意する。画面の `box` と、操作を1つ送って応答を待つ `ask`、終了する `close` を返す。
function startPaper() {
    const box = openPage();
    const child = spawn(needEngine(), [], { stdio: ['pipe', 'pipe', 'inherit'] });
    const waits = new Map();
    let buf = '';
    let id = 0;
    child.stdout.on('data', (b) => {
        buf += b.toString();
        for (let n = buf.indexOf('\n'); n >= 0; n = buf.indexOf('\n')) {
            const line = buf.slice(0, n);
            buf = buf.slice(n + 1);
            if (!line.trim()) continue;
            const m = JSON.parse(line);
            waits.get(m.id)?.(m);
            waits.delete(m.id);
        }
    });
    const ask = (method, params) => new Promise((go) => {
        waits.set(++id, go);
        child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
    return { box, ask, close: () => child.stdin.end() };
}

module.exports = { ROOT, needDom, startPaper };
