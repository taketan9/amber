#!/usr/bin/env node
/* 「表示」画面で入力・編集しても、文字が失われないかを確認する試験。
 *
 * **「表示」画面は、デスクトップ版と iPhone 版の両方で動く。** デスクトップ版は
 * `<div contenteditable>` を、iPhone 版は `WKWebView` の中の同じ `<div contenteditable>` を使う。
 * 両方とも、HTML の組み立てと Markdown への書き戻しに同じ関数（`richBlock` … `inlineToMd`）を使う。
 * 書き戻しを Swift で別に書くと、**同じノートが端末によって別の文字で保存される**ため。
 * 失われやすいのは表・チェックボックス・図で、利用者が気づくのは何回か保存したあとになる。
 *
 * この試験は HTML → Markdown の方向だけを確認する。Markdown → HTML の方向は
 * core の `markdown::to_html` が行い、`cargo test` が確認する。
 *
 *     node scripts/paper-test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

// 画面の代わりに、軽い DOM（jsdom）を使う。**jsdom が無い場合は試験を飛ばす。**
// 図の試験も依頼の記録ファイルの検査も jsdom を使わないため、この試験のためだけに依存を増やさない。
let JSDOM;
try {
    ({ JSDOM } = require(path.join(__dirname, '..', 'gui', 'node_modules', 'jsdom')));
} catch {
    console.log('jsdom がありません。この試験を飛ばします（gui で npm install を実行すると、試験が実行されます）');
    process.exit(0);
}

const { screenSource, screenFile } = require('./gui-source');
const src = screenSource();
// 表示画面の処理（paper.js）に、貼り付けた内容を整える `oneCell` から `clipBase` までを足して読み込む。
// Excel のセルをどう扱うかも、表示画面の判断に含まれるため。
const clipFrom = src.indexOf('function oneCell(');
const clipTo = src.indexOf('\n}\n', src.indexOf('function clipBase(')) + 3;
if (clipFrom < 0 || clipTo < clipFrom) {
    console.error('gui/screen/ から oneCell・clipText・clipBase を切り出せません');
    process.exit(2);
}

const dom = new JSDOM('<!doctype html><body><div id="paper"></div></body>');
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
// ほかのアプリから貼り付けた HTML を整える関数（`webClean`）も確認するため、DOMParser を渡す。
global.DOMParser = dom.window.DOMParser;
// caret の位置を取得する関数も渡す。チェックボックスの行で改行したときの動作は、caret の位置で決まるため。
global.getSelection = () => dom.window.getSelection();
// eslint-disable-next-line no-eval
(0, eval)(screenFile('paper') + src.slice(clipFrom, clipTo));
// **貼り付けた内容が画像だけか**を判定する関数は、切り出しの範囲の外（貼り付けを処理する関数の隣）にあるため、別に読み込む。
// eslint-disable-next-line no-eval
(0, eval)(src.slice(src.indexOf('function justAPicture(data)'),
                    src.indexOf("document.addEventListener('paste'",
                                src.indexOf('function justAPicture(data)'))));

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

const box = document.getElementById('paper');
const round = (html, head = '') => {
    box.innerHTML = html;
    return paperToMd(box, head);
};

console.log('打った文字が、そのまま戻るか');
ok(round('<p>ふつうの一行</p>') === 'ふつうの一行\n', '段落');
ok(round('<h2>見出し</h2>') === '## 見出し\n', '見出し');
ok(round('<p><strong>太字</strong>と<em>斜め</em></p>') === '**太字**と*斜め*\n', '書式');
ok(round('<ul><li>ひとつ</li><li>ふたつ</li></ul>') === '- ひとつ\n- ふたつ\n', '箇条書き');
ok(round('<blockquote><p>引いた言葉</p></blockquote>') === '> 引いた言葉\n', '引用');

console.log('セルは、押せる形のまま戻るか');
{
    // **チェックした項目が消えないか**を確認する。`blockToMd` が画面の要素を壊すと、チェックボックスが消えるため。
    const html = '<ul><li><button type="button" class="box" data-line="3"'
        + ' aria-pressed="true"></button>すんだこと</li>'
        + '<li><button type="button" class="box" data-line="4"'
        + ' aria-pressed="false"></button>まだのこと</li></ul>';
    const md = round(html);
    ok(md === '- [x] すんだこと\n- [ ] まだのこと\n', 'チェックリスト', md);
    // Markdown に変換したあとも、チェックボックスは画面に残っていること。
    ok(box.querySelectorAll('.box').length === 2, '読んでもセルを壊さない');
}

console.log('戻せないものは、元の文字をそのまま返すか');
{
    const md = round('<div class="mermaid" data-md="```mermaid\nflowchart LR\n  A --> B\n```">'
        + '<svg></svg></div>');
    ok(md === '```mermaid\nflowchart LR\n  A --> B\n```\n', '図は元の文字', md);
    // **元の文字を持っていない場合は書き戻さない。** 空を返すと、そのブロックが
    // 利用者に通知されずに消えるため。
    ok(round('<div class="mermaid"><svg></svg></div>') === null, '元の文字が無ければ諦める');
}

console.log('注記と表');
{
    const md = round('<div class="alert warning"><p class="alert-h">注意</p>'
        + '<p>気をつけて</p></div>');
    ok(md === '> [!WARNING]\n> 気をつけて\n', '注記', md);
    const t = round('<table><thead><tr><th>画面</th><th>いつ</th></tr></thead>'
        + '<tbody><tr><td>表示</td><td>ふだん</td></tr></tbody></table>');
    ok(t.includes('| 画面 | いつ |') && t.includes('| 表示 | ふだん |'), '表', t);
}

console.log('前書きのあるノート');
{
    // front matter の後ろに空行を一行入れる。詰めると、開いただけのノートが
    // 同期先で変更として扱われるため。
    ok(round('<p>本文</p>', 'title: あ\n') === '\n本文\n', '一行空ける');
}

console.log('セルの行で改行すると');
{
    // **箇条書き・番号付きの一覧と同じ動作にする**（次の行も同じ種類にし、空の行なら一覧から抜ける）。
    // ブラウザの既定の動作に任せると、チェックボックスの無い `<li>` が作られ、
    // 利用者はチェックボックスを追加したつもりで箇条書きの点が表示されるため。
    const task = (t, on) => '<li class="task"><button type="button" class="box"'
        + ' aria-pressed="' + (on ? 'true' : 'false') + '"></button>' + t + '</li>';
    const caret = (node, at) => {
        const r = document.createRange();
        r.setStart(node, at);
        r.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    };

    box.innerHTML = '<ul>' + task('ひとつめ') + '</ul>';
    let li = box.querySelector('li');
    caret(li.lastChild, li.lastChild.length);
    ok(checkEnter(li) === true, '文字のあるチェックボックスの行で Enter を押すと、amber が処理する');
    ok(box.querySelectorAll('li > .box').length === 2, '次の行にもチェックボックスが付く');
    // **空のチェックボックスの行は、文字を入力するまでファイルに書かない**（本人が決めた・総当たりの決めごと 11）。
    // 画面には2行表示されるが、ファイルには1行だけ書かれる。
    ok(paperToMd(box, '') === '- [ ] ひとつめ\n', 'Markdown にすると、空のチェックボックスの行はまだ書かれない',
       paperToMd(box, ''));
    {
        const second = box.querySelectorAll('li')[1];
        const typed = document.createTextNode('ふたつめ');
        second.append(typed);
        ok(paperToMd(box, '') === '- [ ] ひとつめ\n- [ ] ふたつめ\n', '文字を入力すると、2行目が書かれる',
           paperToMd(box, ''));
        typed.remove();     // 次の確認（空の行で一覧から抜ける）のため、2行目を空に戻す
    }

    // 何も入力せずにもう一度 Enter を押すと、一覧から抜ける。
    li = box.querySelectorAll('li')[1];
    caret(li, li.childNodes.length);
    ok(checkEnter(li) === true, '空のチェックボックスの行で Enter を押すと、amber が処理する');
    ok(box.querySelectorAll('li').length === 1, '空の行は消える');
    ok(box.lastElementChild.tagName === 'P', '一覧から抜けて段落になる',
       box.lastElementChild.tagName);

    // 文字の途中で Enter を押すと、caret より後ろの文字は次の行へ移り、下の行は残る。
    box.innerHTML = '<ul>' + task('あいうえお') + task('のこり') + '</ul>';
    li = box.querySelector('li');
    caret(li.lastChild, 2);
    checkEnter(li);
    ok(paperToMd(box, '') === '- [ ] あい\n- [ ] うえお\n- [ ] のこり\n',
       '後ろの文字は次の行へ移る', paperToMd(box, ''));

    // 一覧の途中の空の行で抜けても、下の行は失われないこと。
    box.innerHTML = '<ul>' + task('あたま') + task('') + task('おしり') + '</ul>';
    li = box.querySelectorAll('li')[1];
    caret(li, li.childNodes.length);
    checkEnter(li);
    ok(paperToMd(box, '') === '- [ ] あたま\n\n- [ ] おしり\n',
       '途中で抜けても下の行は残る', paperToMd(box, ''));

    // 箇条書きと番号付きの一覧は、ブラウザの既定の動作に任せる（amber は処理しない）。
    box.innerHTML = '<ul><li>ただの点</li></ul>';
    li = box.querySelector('li');
    caret(li.firstChild, 3);
    ok(checkEnter(li) === false, 'チェックボックスの無い行は、既定の動作に任せる');
}

console.log('引用と注記から、空の行で抜ける');
{
    const caret = (node, at) => {
        const r = document.createRange();
        r.setStart(node, at);
        r.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    };

    box.innerHTML = '<blockquote><p>引いてきた文字</p><p><br></p></blockquote>';
    let line = box.querySelectorAll('blockquote > p')[1];
    caret(line, 0);
    ok(quitEnter(line) === true, '空の行で Enter を押すと、amber が処理する');
    ok(box.querySelector('blockquote > p').textContent === '引いてきた文字', '引用は残る');
    ok(box.lastElementChild.tagName === 'P' && !box.lastElementChild.closest('blockquote'),
       '引用の外に抜ける', box.lastElementChild.outerHTML);

    // 文字のある行では、既定の動作のまま引用が続く。
    box.innerHTML = '<blockquote><p>引いてきた文字</p></blockquote>';
    line = box.querySelector('blockquote > p');
    caret(line.firstChild, 3);
    ok(quitEnter(line) === false, '文字のある行は、既定の動作に任せる');

    // 引用の途中で抜けても、後ろの行は失われないこと。
    box.innerHTML = '<blockquote><p>あたま</p><p><br></p><p>おしり</p></blockquote>';
    line = box.querySelectorAll('blockquote > p')[1];
    caret(line, 0);
    quitEnter(line);
    ok(box.querySelectorAll('blockquote').length === 2, '引用が二つに割れる');
    ok(paperToMd(box, '') === '> あたま\n\n> おしり\n', '後ろの行は残る', paperToMd(box, ''));

    // 注記も同じ動作にする。分割した後ろの注記にも、種類のラベルを付ける。
    box.innerHTML = '<div class="alert warning"><p class="alert-h">注意</p>'
        + '<p>気をつけて</p><p><br></p><p>あとの行</p></div>';
    line = box.querySelectorAll('.alert > p')[2];
    caret(line, 0);
    quitEnter(line);
    ok(paperToMd(box, '') === '> [!WARNING]\n> 気をつけて\n\n> [!WARNING]\n> あとの行\n',
       '注記も分割され、後ろにもラベルが付く', paperToMd(box, ''));

    // 種類のラベルの行では、amber は処理しない。
    box.innerHTML = '<div class="alert note"><p class="alert-h">ノート</p><p>中身</p></div>';
    const label = box.querySelector('.alert-h');
    caret(label, 0);
    ok(quitEnter(label) === false, '種類のラベルでは処理しない');
}

console.log('書式の終わりから、外へ出る');
{
    const caretIn = (node, at) => {
        const r = document.createRange();
        r.setStart(node, at);
        r.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    };
    // **書式を付けたのは選択した文字で、これから入力する文字ではない。** そのため、書式の終わりで caret を書式の外へ出す。
    box.innerHTML = '<p><b>ふとい</b>ふつう</p>';
    let b = box.querySelector('b');
    caretIn(b.firstChild, 3);
    ok(outOfDress() === true, '書式の終わりなら、caret を外へ出す');
    ok(window.getSelection().anchorNode === box.querySelector('p'), '移動先は段落の中',
       window.getSelection().anchorNode.nodeName);

    // 書式の途中なら caret を出さない。そこは書式の中の文字のため。
    caretIn(b.firstChild, 1);
    ok(outOfDress() === false, '書式の途中では、caret を出さない');

    // 書式の外では何もしない。
    caretIn(box.querySelector('p').lastChild, 2);
    ok(outOfDress() === false, '書式の外では、何もしない');

    // 書式が二重の場合は、いちばん外側の書式の外まで出す。
    box.innerHTML = '<p><b><i>ふとくて斜め</i></b>あと</p>';
    caretIn(box.querySelector('i').firstChild, 6);
    outOfDress();
    ok(window.getSelection().anchorNode === box.querySelector('p'),
       '二重でも、いちばん外まで出る', window.getSelection().anchorNode.nodeName);
}

console.log('図の「元の文字」は、行番号がずれても作り直さない');
{
    // **図の「元の文字」は、最初に持たせた文字を変えない。**
    //
    // `syncRead` は caret の位置を保つため、画面を組み直さずに保存する。そのため、上に一行
    // 追加すると、画面の行番号は組み直すまで古いままになる。古い行番号で本文を切り直すと、
    // 「元の文字」が別の場所の文字になり、次の保存でその文字が図の場所へ書き戻される。
    // 利用者は図を消していないのに図が消え、原因が画面に表示されないため、この試験で確認する。
    const was = '一行目。\n\n```mermaid\nflowchart LR\n  A --> B\n```\n';
    box.innerHTML = '<pre class="mermaid" data-line="2" data-span="4">A --&gt; B</pre>';
    armPaper(box, was, true);
    const first = box.firstElementChild.dataset.md;
    ok(first === '```mermaid\nflowchart LR\n  A --> B\n```',
       '初めは、行番号のところの文字を持つ', first);

    // 上に一行追加する。行番号は、画面を組み直すまで古いまま。
    const now = '一行目。\n足した行。\n\n```mermaid\nflowchart LR\n  A --> B\n```\n';
    armPaper(box, now, true);
    ok(box.firstElementChild.dataset.md === first,
       '行番号がずれても、元の文字は変わらない', box.firstElementChild.dataset.md);
}

/* **ほかのアプリから貼り付けた書式は、取り込まない**（依頼 616・本人「やや白いハイライト
 * というかマーカーがついた文字で入力される」）。
 *
 * Excel はセルに `style="background:white;color:black"` を付けてコピーする。
 * amber の琥珀色の背景の上では、その白い背景がマーカーを引いたように見えるため。
 */
{
    const one = '<html xmlns:x="urn:schemas-microsoft-com:office:excel"><body><table>'
        + '<tr><td style="background:white;color:black" x:str>売上</td></tr></table></body></html>';
    const many = '<html><body><table>'
        + '<tr><td style="background:white">名前</td><td style="background:white">値</td></tr>'
        + '<tr><td style="background:white">ＣＰＵ</td><td style="background:white">8</td></tr>'
        + '</table></body></html>';
    const cleanOne = webClean(one, '');
    const cleanMany = webClean(many, '');
    ok(!/style=/.test(cleanMany.innerHTML), 'Excel の書式を落とす', cleanMany.innerHTML.slice(0, 120));
    ok(!/background/i.test(cleanMany.innerHTML), '白い背景を取り込まない');
    ok(/<td>名前<\/td>/.test(cleanMany.innerHTML), 'セルの文字は残る', cleanMany.innerHTML.slice(0, 120));
    // **文字の色だけは残す。** 色は ambər の記法（`note::first_color` が読む形）のため。
    const colored = webClean('<p><span style="color:#D9822B;background:white">橙</span></p>', '');
    ok(/style="color:#D9822B"/i.test(colored.innerHTML), '色は残す', colored.innerHTML);
    ok(!/background/i.test(colored.innerHTML), '色以外は落とす', colored.innerHTML);
    // **黒は色として扱わない。** 既定の文字の色として付いてくるため、残すとノート全体が span になる。
    const black = webClean('<p><span style="color:black">ふつう</span></p>', '');
    ok(!/style=/.test(black.innerHTML), '黒は色として残さない', black.innerHTML);
    const black6 = webClean('<p><span style="color:#000000">ふつう</span></p>', '');
    ok(!/style=/.test(black6.innerHTML), '#000000 も残さない', black6.innerHTML);
    // **リンク先と画像は残す。** 落とすと、リンクがただの文字になるため。
    const link = webClean('<p><a href="https://x/a" target="_blank" class="u">文字</a></p>', '');
    ok(/href="https:\/\/x\/a"/.test(link.innerHTML), 'リンク先は残す', link.innerHTML);
    ok(!/target=|class=/.test(link.innerHTML), 'それ以外は落とす', link.innerHTML);
    // **コードブロックの言語は書式として扱わない。** 落とすと、貼り付けたコードブロックから言語の指定が消えるため。
    const code = webClean('<pre><code class="hljs language-rust">fn main() {}</code></pre>', '');
    ok(/class="language-rust"/.test(code.innerHTML), 'コードブロックの言語は残す', code.innerHTML);
    ok(!/hljs/.test(code.innerHTML), 'ほかの class は落とす', code.innerHTML);

    // **Excel のセルを1つだけ貼り付けた場合は、表として扱わない**（本人「不思議なところで改行する」）。
    ok(oneCell(cleanOne) === '売上', 'セルひとつは文字だけにする', oneCell(cleanOne));
    ok(oneCell(cleanMany) === null, 'セルが二つ以上なら、表のまま', oneCell(cleanMany));
    ok(oneCell(webClean('<p>ただの段</p>', '')) === null, '表でなければ、触らない');

    // **Excel はクリップボードに画像も一緒に入れる**（本人「絵の扱いになっている」）。
    // 画像として扱うかは、文字の有無で判定する。画面のスクリーンショットだけが、文字を1つも含まないため。
    const clip = (html, plain) => ({ getData: (t) => (t === 'text/html' ? html : (t === 'text/plain' ? plain : '')) });
    ok(justAPicture(clip('', '')) === true, 'スクリーンショットは画像として扱う');
    ok(justAPicture(clip('<img src="https://x/a.png">', '')) === true,
       'ウェブの画像も画像として扱う（文字が無い）');
    ok(justAPicture(clip(many, '名前\t値\nＣＰＵ\t8\n')) === false,
       'Excel の範囲は画像として扱わない（文字を含む）');
    ok(justAPicture(clip(one, '売上\n')) === false, 'セル1つも画像として扱わない');
    ok(justAPicture(clip('<p>文字のある HTML</p>', '')) === false,
       '文字のある HTML は画像として扱わない（テキスト形式を別に入れないアプリもある）');
    // **テキスト形式だけを入れるアプリもある**（HTML を作らない表計算・ターミナルからコピーした文字）。
    // テキスト形式を確認しないと、画像と一緒にコピーした文字がすべてスクリーンショットとして扱われるため。
    ok(justAPicture(clip('', 'ただの文字')) === false, '文字だけでも画像として扱わない');

    // **コードブロックの中の文字は、元の文字から取得する**（依頼 614）。画面のコードブロックは
    // 色を付けたあとの HTML で、改行が `<br>`、空白が `&nbsp;` になっているため。
    const pre = document.createElement('pre');
    pre.dataset.md = '```python\ndef 短い():\n    return 1\n```';
    pre.innerHTML = '<code>def&nbsp;短い():<br>&nbsp;&nbsp;&nbsp;&nbsp;return 1</code>';
    ok(codeOf(pre) === 'def 短い():\n    return 1', '``` の行を外して、改行のまま返す', codeOf(pre));
    const pasted = document.createElement('pre');
    pasted.innerHTML = '<code>a\u00a0b\n</code>';
    ok(codeOf(pasted) === 'a b', '元の文字が無ければ、画面の文字を取得して &nbsp; を空白に戻す', codeOf(pasted));
}

console.log('表示画面で直したコードブロックが、ファイルの形で戻るか');
{
    // **色を付けたあとのコードブロックは、改行が `<br>`、空白が `&nbsp;` になる**（`codeOf` と同じ理由）。
    // `textContent` でそのまま取得すると、編集したコードブロックが一行になり、
    // 空白がすべて U+00A0 で保存されるため（依頼 644）。
    const pre = document.createElement('pre');
    pre.innerHTML = '<code class="language-rust">fn&nbsp;main()&nbsp;{<br>'
        + '&nbsp;&nbsp;&nbsp;&nbsp;let&nbsp;x&nbsp;=&nbsp;1;<br>}</code>';
    ok(fenceText(pre.querySelector('code')) === 'fn main() {\n    let x = 1;\n}',
       '改行は改行のまま、空白はふつうの空白で返る', fenceText(pre.querySelector('code')));

    // 編集したコードブロック（元の文字と異なる）は、画面の文字から組み立てて返す。
    pre.dataset.md = '```rust\nfn main() {\n    let x = 1;\n}\n```';
    pre.innerHTML = '<code class="language-rust">fn&nbsp;main()&nbsp;{<br>'
        + '&nbsp;&nbsp;&nbsp;&nbsp;let&nbsp;xy&nbsp;=&nbsp;1;<br>}</code>';
    ok(round(pre.outerHTML) === '```rust\nfn main() {\n    let xy = 1;\n}\n```\n',
       '入力したところだけ変わり、行も空白もそのまま', round(pre.outerHTML));

    // **編集していないコードブロックは、読み込んだときの文字のまま返す。**
    // `~~~` で書いたコードブロックが ``` で書き戻されると、編集していないノートが同期先で変更として扱われるため。
    const same = document.createElement('pre');
    same.dataset.md = '~~~rust\nfn main() {}\n~~~';
    same.innerHTML = '<code class="language-rust">fn&nbsp;main()&nbsp;{}</code>';
    ok(round(same.outerHTML) === '~~~rust\nfn main() {}\n~~~\n',
       '編集していないコードブロックは、``` か ~~~ かまで元のまま', round(same.outerHTML));
}

console.log('コードブロックの中の Enter は、コードブロックを分割せずに改行するか');
{
    // **ブラウザの既定の動作では、Enter でコードブロックが2つに分割される。**
    // 利用者は2行目を入力したつもりで、コードブロックが2つになるため、amber が処理する（依頼 644）。
    box.innerHTML = '<pre><code class="language-js">const a = 1;</code></pre>';
    const code = box.querySelector('code');
    const r = document.createRange();
    r.setStart(code.firstChild, code.firstChild.data.length);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    ok(checkFenceReturn(box) === true, 'コードブロックの中では amber が処理する');
    ok(box.querySelectorAll('pre').length === 1, 'コードブロックは1つのまま',
       box.querySelectorAll('pre').length);
    ok(fenceText(code) === 'const a = 1;', '末尾に足した改行はファイルに書かない', fenceText(code));
    // **行末で Enter を押したときは、改行を2つ入れる。** `<pre>` の末尾の改行は表示されないため、
    // 1つだけでは caret の移動先が無く、利用者には何も起きていないように見えるため。
    ok(code.textContent.endsWith('\n\n'), '行末で Enter を押したら、caret を置く行を1つ用意する',
       JSON.stringify(code.textContent));

    // コードブロックの外では amber は処理しない。段落の Enter は、ブラウザの既定の動作のまま。
    box.innerHTML = '<p>ふつうの段落</p>';
    const p = box.querySelector('p');
    const r2 = document.createRange();
    r2.setStart(p.firstChild, 3);
    r2.collapse(true);
    sel.removeAllRanges();
    sel.addRange(r2);
    ok(checkFenceReturn(box) === false, 'コードブロックの外では処理しない');
}

console.log('ブロックの外にある、何にも囲まれていない文字を落とさないか');
{
    // **新しいノートに入力した1文字目は `<p>` で囲まれない。** WebKit は、その文字を
    // 編集領域の直下のテキストノードとして入れる。`children` だけを見ると、
    // **入力した文字が保存されない**。画面には表示されるため、利用者は保存されていないことに気づけない。
    box.innerHTML = '';
    box.appendChild(document.createTextNode('打った文字'));
    ok(paperToMd(box, '') === '打った文字\n', '何にも囲まれていない文字も保存する', paperToMd(box, ''));

    box.innerHTML = '<pre><code>1</code></pre>';
    box.insertBefore(document.createTextNode('打った文字'), box.firstChild);
    ok(paperToMd(box, '') === '打った文字\n\n```\n1\n```\n',
       'ブロックと並んでいても落とさない', paperToMd(box, ''));

    // **ブロックとブロックのあいだの改行や空白は、本文として扱わずに落とす。**
    // 取得すると、開いただけのノートに空行が増えるため。
    box.innerHTML = '<p>あ</p>\n  \n<p>い</p>';
    ok(paperToMd(box, '') === 'あ\n\nい\n', 'あいだの空白は落とす', paperToMd(box, ''));
}

console.log('iPhone の「コードブロック」が、選択したところをコードブロックにするか');
{
    // jsdom には `scrollIntoView` が無い。画面をスクロールするだけの関数のため、
    // 何もしない関数を代わりに置く。
    dom.window.Element.prototype.scrollIntoView = function noop() {};
    const pick = (a, b) => {
        const r = document.createRange();
        r.setStart(a.firstChild, 0);
        r.setEnd((b || a).firstChild, (b || a).firstChild.data.length);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    };
    const caret = (a) => {
        const r = document.createRange();
        r.selectNodeContents(a);
        r.collapse(false);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    };

    box.innerHTML = '<p>前の段落</p><p>後ろの段落</p>';
    pick(box.querySelector('p'));
    ok(fenceAs(box) === true, '選択した段落をコードブロックにする');
    ok(paperToMd(box, '') === '```\n前の段落\n```\n\n後ろの段落\n',
       'コードブロックになるのはその段落だけ', paperToMd(box, ''));

    // **2つ以上の段落にまたがって選択した場合は、まとめて1つのコードブロックにする。**
    box.innerHTML = '<p>ひとつ</p><p>ふたつ</p><p>みっつ</p>';
    const ps = box.querySelectorAll('p');
    pick(ps[0], ps[1]);
    fenceAs(box);
    ok(paperToMd(box, '') === '```\nひとつ\n\nふたつ\n```\n\nみっつ\n',
       'またがって選択すると、まとめて1つ', paperToMd(box, ''));

    // **何も選択していない場合は、下に空のコードブロックを追加する**（依頼 618。中身は空にする）。
    box.innerHTML = '<p>ここに打つ</p>';
    caret(box.querySelector('p'));
    fenceAs(box);
    ok(paperToMd(box, '') === 'ここに打つ\n\n```\n\n```\n',
       '選択していなければ、下に空のコードブロック', paperToMd(box, ''));
    ok(box.querySelector('pre') === box.children[1], 'コードブロックは、その段落の次に入る');

    // **元の文字に戻せない図が選択範囲に含まれる場合は、何もしない。** コードブロックにした際に図が消えるため。
    box.innerHTML = '<p>文字</p><div class="mermaid">図</div>';
    pick(box.querySelector('p'), null);
    {
        const r = document.createRange();
        r.setStart(box.children[0].firstChild, 0);
        r.setEnd(box.children[1], box.children[1].childNodes.length);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    }
    ok(fenceAs(box) === false, '元の文字を持たない図が含まれる場合は、コードブロックにしない');
    ok(box.querySelectorAll('pre').length === 0, '実行しなかったときは、画面を変更しない');
}

console.log(bad ? '\n' + bad + ' 件ちがいます' : '\nぜんぶ通りました');
process.exit(bad ? 1 : 0);
