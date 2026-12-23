// 起動に必要なライブラリを、`npm install` が node_modules に置いたファイルから gui/vendor/ にコピーする。
// 使い方は `node gui/vendor.js`。gui/vendor/ は git に入れない。詳しい説明: docs/source-notes.ja.md

const fs = require('node:fs');
const path = require('node:path');

const HERE = __dirname;
const MODULES = path.join(HERE, 'node_modules');
const OUT = path.join(HERE, 'vendor');

const WANTED = [
    ['monaco-editor/min/vs/loader.js', 'monaco/vs/loader.js'],
    ['monaco-editor/min/vs/base', 'monaco/vs/base'],
    ['monaco-editor/min/vs/editor', 'monaco/vs/editor'],
    ['monaco-editor/min/vs/basic-languages', 'monaco/vs/basic-languages'],
    ['monaco-editor/min/vs/language', 'monaco/vs/language'],
    // 画面の文言は日本語だけをコピーする。英語は editor.main.js の中にあるため。
    ['monaco-editor/min/vs/nls.messages.ja.js', 'monaco/vs/nls.messages.ja.js'],
    ['monaco-editor/LICENSE', 'monaco-editor.LICENSE'],
    // vim モード（monaco-vim）。UMD 形式のファイル1つだけをコピーする。
    // UMD 形式は AMD でも読み込めるため、`gui/screen/editor.js` の `require.config` に登録して使う。
    ['monaco-vim/dist/monaco-vim.umd.js', 'monaco-vim/monaco-vim.umd.js'],
    ['monaco-vim/LICENSE', 'monaco-vim.LICENSE'],
    // 図（mermaid）。chunks を必要とせず、1ファイルで完結している `min` の版をコピーする。
    // 3.4MB あるため、`gui/screen/mermaid.js` の `loadMermaid` が、図を初めて表示するときに読み込む。
    ['mermaid/dist/mermaid.min.js', 'mermaid/mermaid.min.js'],
    ['mermaid/LICENSE', 'mermaid.LICENSE'],
];

let made = 0;
for (const [from, to] of WANTED) {
    const src = path.join(MODULES, from);
    const dst = path.join(OUT, to);
    if (!fs.existsSync(src)) {
        console.error(`ファイルがありません: ${from}。先に gui フォルダで npm install を実行してください`);
        process.exit(1);
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true });
    made++;
}
console.log(`${made} 件を gui/vendor へコピーしました`);
