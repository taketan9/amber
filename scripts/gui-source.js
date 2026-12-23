'use strict';
// デスクトップ版の画面の処理（gui/screen/*.js）を、index.html の script 要素の順につないで返す。
// 試験は、返した文字列から関数を切り出して使う。

const fs = require('fs');
const path = require('path');

const GUI = path.join(__dirname, '..', 'gui');

/// gui/ のファイルを読み込み、改行を LF にそろえる。Windows の CI は、作業ツリーを CRLF で取り出すためである。
const readGui = (f) => fs.readFileSync(path.join(GUI, f), 'utf8').replace(/\r\n/g, '\n');

/** index.html が読み込む gui/screen/ のファイルを、読み込む順に返す（gui/ からの相対パス）。 */
function screenFiles() {
    const html = readGui('index.html');
    const files = [...html.matchAll(/<script src="(screen\/[\w-]+\.js)"><\/script>/g)].map((m) => m[1]);
    if (!files.length) throw new Error('gui/index.html に screen/ のスクリプトがありません');
    return files;
}

/** 画面の処理のすべてを、読み込む順につないで返す。 */
function screenSource() {
    return screenFiles().map(readGui).join('\n');
}

/// 画面の処理から、`head` で始まる最上位の関数を1つ切り出して返す。
function screenFunction(head) {
    const src = screenSource();
    const at = src.indexOf(head);
    if (at < 0) throw new Error(head + ' が gui/screen/ に見つかりません');
    return src.slice(at, src.indexOf('\n}\n', at) + 3);
}

// gui/screen/NAME.js の中身を、先頭の 'use strict'; を除いて返す。
// strict のコードを間接の eval で読み込むと、関数が eval の中だけの宣言になり、試験から呼び出せないため。
function screenFile(name) {
    const text = readGui('screen/' + name + '.js');
    if (!text.startsWith("'use strict';\n")) throw new Error('gui/screen/' + name + '.js の先頭が \'use strict\'; ではありません');
    return text.slice("'use strict';\n".length);
}

module.exports = { GUI, screenFiles, screenSource, screenFile, screenFunction };

if (require.main === module) {
    for (const f of screenFiles()) console.log('gui/' + f);
}
