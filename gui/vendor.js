// エディタなどのライブラリを gui/vendor/ にコピーする。コピーするのは、起動に必要なファイルだけである。
//
//     node gui/vendor.js
//
// gui/vendor/ は git に入れない。このスクリプトはダウンロードもしない。`npm install` が既に
// node_modules に置いたファイルをコピーするだけである。**数 MB あり、変更されないファイルを、
// リポジトリを複製するたびに配布する理由は無いため。**
//
// **language services もコピーする。** 7MB ある（TypeScript のコンパイラを含む）が、外せない。
// 色付けは `basic-languages` が行うが、Monaco は `.js` を開くと `vs/language/typescript/tsMode`
// を要求し、無いと開くたびに例外が発生するため。**表示も色付けも動作するため、この例外は
// 気づきにくく、本当の不具合の例外を見落とす原因になる。**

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
    // vim。**UMD 形式のファイル1つだけをコピーする。** UMD 形式は AMD でも読み込めるため、
    // Monaco のローダに `monaco-vim` という名前で登録すれば、そのまま読み込める（`gui/screen/editor.js` の
    // `require.config`）。monaco-vim は内部で `monaco-editor/esm/…/editor.api` を要求するが、
    // `gui/screen/editor.js` が、読み込み済みの `monaco` を返す代わりのモジュールを先に定義して渡す。
    ['monaco-vim/dist/monaco-vim.umd.js', 'monaco-vim/monaco-vim.umd.js'],
    ['monaco-vim/LICENSE', 'monaco-vim.LICENSE'],
    // 図（mermaid）。**1ファイルで完結している版**をコピーする（`min` は chunks を必要としない）。
    // 3.4MB あるため、読み込むのは図のあるノートを開いたときだけとする。
    // `gui/screen/mermaid.js` の `loadMermaid` が、初めて必要になったときに読み込む。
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
