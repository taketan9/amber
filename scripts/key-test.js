#!/usr/bin/env node
/* 「表示」画面でキーを押下したとき、Markdown のテキストがどう変わるかを確認する。
 *
 * `round-test.js` は**操作せずに**変換を往復させる。この試験は**キーを押下してから**
 * 往復させ、押下した操作がテキストに反映されるかと、
 * 操作していない行が変わっていないかを確認する。
 *
 *     もとの .md → 画面 → キーを押下する → paperToMd → テキスト
 *
 * 決まりは `PAPER.ja.md` 6章の乙（キー操作）に書いてある。基本方針は次の3つである。
 *
 *   1. 画面での1回のキー入力は、テキストの1つの記号の変更に対応する
 *      （行頭の Backspace で記号が1つ外れ、Tab でインデントが1段深くなる。
 *        「何も起きない」「フォーカスが移る」という動作は無い。それはブラウザの
 *        既定の動作による不具合として扱う）
 *   2. 選択してからの操作は利用者の意図として扱い、1回のキー入力は誤操作として扱う
 *      （選択せずに押下した1回のキー入力では、図やコードブロックを削除しない）
 *   3. 編集できない要素には caret を置かない・文字を入力させない
 *
 *     node scripts/key-test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const root = path.join(__dirname, '..');

let JSDOM;
try {
    ({ JSDOM } = require(path.join(root, 'gui', 'node_modules', 'jsdom')));
} catch {
    console.log('jsdom がありません。gui で npm install を実行すると、この試験を実行できます。今回は省略します。');
    process.exit(0);
}
// **Windows ではエンジンのファイル名が `.exe` で終わるため、両方の名前を探す。**
// `.exe` を探さないと、Windows の runner では「エンジンがありません」と表示して
// **通知せずに試験を省略し**、何も確認していないのに成功したように見えるため（依頼 434）。
const engine = [
    path.join(root, 'target', 'release', 'amber-server.exe'),
    path.join(root, 'target', 'release', 'amber-server'),
    path.join(root, 'gui', 'amber-server.exe'),
    path.join(root, 'gui', 'amber-server'),
].find((at) => fs.existsSync(at));
if (!engine) {
    console.log('エンジンがありません。cargo build --release -p amber-server を実行してください。今回は省略します。');
    process.exit(0);
}

const src = fs.readFileSync(path.join(root, 'gui', 'renderer.js'), 'utf8');
const from = src.indexOf('function richBlock(');
const to = src.indexOf('/// このデスクトップ版の「表示」画面を、上の切り出しに繋ぐ薄い包み。');
if (from < 0 || to < 0 || to < from) {
    console.error('gui/renderer.js から「表示」画面を切り出せません');
    process.exit(2);
}
const dom = new JSDOM('<!doctype html><body><div id="paper"></div></body>');
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.getSelection = () => dom.window.getSelection();
// eslint-disable-next-line no-eval
(0, eval)(src.slice(from, to));
const box = document.getElementById('paper');

const child = spawn(engine, [], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '';
const waiting = [];
child.stdout.on('data', (b) => {
    buf += b.toString();
    let n;
    while ((n = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, n);
        buf = buf.slice(n + 1);
        const go = waiting.shift();
        if (go) go(JSON.parse(line));
    }
});
let id = 0;
const ask = (m, p2) => new Promise((go) => {
    waiting.push(go);
    child.stdin.write(JSON.stringify({ id: ++id, method: m, params: p2 }) + '\n');
});

/// 画面をビルドする。
async function draw(md) {
    const r = await ask('html', { text: md });
    box.innerHTML = r.ok.html || '';
    armPaper(box, md, true);
}

/// 指定したノード（画面に表示されている順の、いちばん外側のブロック）の中の
/// `n` 文字目に caret を置く。
function caretAt(node, n) {
    const walk = document.createTreeWalker(node, 4);
    let seen = 0;
    let t;
    while ((t = walk.nextNode())) {
        if (seen + t.data.length >= n) {
            const r = document.createRange();
            r.setStart(t, n - seen);
            r.collapse(true);
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            return true;
        }
        seen += t.data.length;
    }
    // 文字の無いノード（空の段落）の場合は、ノードそのものの中に置く。
    const r = document.createRange();
    r.selectNodeContents(node);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
}

/// 中の文字でノードを探す。**いちばん内側のノードを返す。** 入れ子の一覧では、
/// 外側の項目も中の文字を含む（`textContent` は子の文字まで取得する）ため。
const find = (text) => [...box.querySelectorAll('li, p, h1, h2, h3, td, th, blockquote > p, .alert > p')]
    .filter((n) => n.textContent.includes(text))
    .pop();

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};
const say = (s) => console.log(s);

/// キーを押下して、テキストに戻す。
///
/// caret は **`where` の直前から数えて `at` 文字目**に置く。段落の中の
/// 改行は `<br>` のため、2行の引用は1つのノードになり、ノードの先頭から
/// 数えると2行目に caret を置けないため。
async function press(md, where, at, hit) {
    await draw(md);
    const node = find(where);
    if (!node) return { なし: where };
    caretAt(node, Math.max(0, node.textContent.indexOf(where)) + at);
    const took = hit();
    return { took, md: paperToMd(box, '') };
}

(async () => {
    say('Tab：一覧の中では項目の階層、一覧の外ではインデント');
    {
        let r = await press('- あ\n- い', 'い', 0, () => checkTab(box, false));
        ok(r.md === '- あ\n  - い\n', '2つ目の項目を Tab で1段深くする', r.md);

        r = await press('- あ\n- い', 'あ', 0, () => checkTab(box, false));
        ok(r.md === '- あ\n- い\n', '最初の項目は深くしない（親が無い）', r.md);

        r = await press('- あ\n  - こ', 'こ', 0, () => checkTab(box, true));
        ok(r.md === '- あ\n- こ\n', 'Shift+Tab で1段浅くする', r.md);

        r = await press('- あ', 'あ', 0, () => checkTab(box, true));
        ok(r.md === '- あ\n', 'いちばん浅い階層では何もしない', r.md);

        r = await press('- [ ] やること\n- [ ] もう一つ', 'もう一つ', 0, () => checkTab(box, false));
        ok(r.md === '- [ ] やること\n  - [ ] もう一つ\n', 'チェックボックスの項目は、チェックボックスのまま深くなる', r.md);
    }

    say('Tab：段落はインデント（全角空白）');
    {
        let r = await press('ふつうの段落。', 'ふつう', 0, () => checkTab(box, false));
        ok(r.md === '　ふつうの段落。\n', '段落の先頭に全角空白が1つ付く', r.md);

        r = await press('　インデントた段落。', 'インデントた', 0, () => checkTab(box, true));
        ok(r.md === 'インデントた段落。\n', 'Shift+Tab でインデントが外れる', r.md);

        r = await press('ふつうの段落。', 'ふつう', 3, () => checkTab(box, false));
        ok(r.md === '　ふつうの段落。\n', '行のどこで押下しても、先頭に付く', r.md);

        r = await press('# 見出し', '見出し', 0, () => checkTab(box, false));
        ok(r.md === '# 見出し\n', '見出しでは何も起きない', r.md);
        ok(r.took === true, '見出しでもキーを処理する（フォーカスを移さない）', r.took);
    }

    say('行頭の Backspace：記号を1つ外す');
    {
        let r = await press('- あ\n- い\n- う', 'い', 0, () => checkBack(box));
        ok(r.md === '- あ\n\nい\n\n- う\n', '途中の項目は、記号が外れて段落になる（下の項目は残る）', r.md);

        r = await press('- [x] やった', 'やった', 0, () => checkBack(box));
        ok(r.md === 'やった\n', 'チェックボックスも一緒に外れる', r.md);

        r = await press('- あ\n  - こ', 'こ', 0, () => checkBack(box));
        ok(r.md === '- あ\n- こ\n', '入れ子の項目は、1段浅くなる', r.md);

        r = await press('## 見出し', '見出し', 0, () => checkBack(box));
        ok(r.md === '見出し\n', '見出しは段落になる', r.md);

        // インデントの `　` は**ただの文字**のため、Backspace はブラウザの既定の動作で
        // 1文字を削除すればよい（`PAPER.ja.md` 6章の基本方針 1 がそのまま当てはまる）。
        r = await press('　インデントた段落。', 'インデントた', 0, () => checkBack(box));
        ok(r.took === false, 'インデントは、ただの文字として1回のキー入力で削除される（既定の動作）', r.took);

        r = await press('> 一行目\n> 二行目', '一行目', 0, () => checkBack(box));
        ok(r.md === '一行目\n\n> 二行目\n', '引用は、最初の行の行頭でだけ引用の外に出る', r.md);

        r = await press('> 一行目\n> 二行目', '二行目', 0, () => checkBack(box));
        ok(r.took === false, '引用の途中の行は、前の行とつながる（既定の動作に任せる）', r.took);

        r = await press('ふつうの段落。', 'ふつう', 3, () => checkBack(box));
        ok(r.took === false, '行頭でなければ、文字を削除するキーとして動作する', r.took);

        r = await press('ふつうの段落。', 'ふつう', 0, () => checkBack(box));
        ok(r.took === false, '外す記号が無ければ、既定の動作に任せる', r.took);
    }

    say('Enter：見出しの次は段落、表は下のセルへ');
    {
        let r = await press('## 見出し', '見出し', 3, () => checkReturn(box));
        ok(r.md === '## 見出し\n', '末尾で押下したら、見出しはそのまま', r.md);

        r = await press('## 見出しの途中', '見出し', 3, () => checkReturn(box));
        ok(r.md === '## 見出し\n\nの途中\n', '途中で押下したら、後ろは段落になる', r.md);

        r = await press('## 見出し', '見出し', 0, () => checkReturn(box));
        // **既定の動作に任せない。** Chromium の既定の動作では空の見出しが上に作成され、
        // `# ` だけの1行がファイルに残るため（総当たりで検出した不具合）。
        ok(r.took === true, '先頭ではキーを処理する（上に空の段落を置く）', r.took);
        ok(r.md === '## 見出し\n', '空の段落はテキストに書かれない（見出しは見出しのまま）', r.md);
        ok(box.firstElementChild.tagName === 'P' && box.children[1].tagName === 'H2',
           '上に置かれたのは段落で、見出しではない', box.innerHTML);

        r = await press('ふつうの段落。', 'ふつう', 3, () => checkReturn(box));
        ok(r.took === false, '段落では既定の動作に任せる', r.took);

        const two = '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |';
        r = await press(two, '1', 0, () => checkReturn(box));
        ok(r.took === true, '表のセルではキーを処理する（下のセルへ移る）', r.took);
        ok(r.md === two + '\n', '下に行があるなら、行は増えない', r.md);

        const one = '| a | b |\n| --- | --- |\n| 1 | 2 |';
        r = await press(one, '1', 0, () => checkReturn(box));
        ok(r.md === one + '\n| 　 | 　 |\n', '最後の行なら、行を1つ追加する', r.md);
    }

    say('Shift+Enter：段落の中の改行');
    {
        let r = await press('一行目。', '一行目。', 4, () => checkSoftReturn(box));
        ok(r.md === '一行目。\n', '段落の中に改行が入る（テキストは変わらない）', r.md);

        r = await press('一行目。つづき', '一行目。', 4, () => checkSoftReturn(box));
        ok(r.md === '一行目。\nつづき\n', '途中で押下したら、後ろが次の行へ移る', r.md);

        r = await press('# 見出し', '見出し', 2, () => checkSoftReturn(box));
        ok(r.took === false, '見出しでは、通常の Enter の処理に任せる', r.took);

        r = await press('- あ', 'あ', 1, () => checkSoftReturn(box));
        ok(r.took === false, '項目でも、通常の Enter の処理に任せる', r.took);

        const t = '| a | b |\n| --- | --- |\n| 1 | 2 |';
        r = await press(t, '1', 1, () => checkSoftReturn(box));
        ok(r.took === true, '表のセルでは、キーを処理して止める（表のセルに改行は書けないため）', r.took);
        ok(r.md === t + '\n', '表は一文字も変わらない', r.md);
    }

    say('編集できないブロックは、1回のキー入力では削除されない');
    {
        // **試験の入力には図を使う。** コードブロックは編集できるブロックになった
        // （依頼 644）ため、保護が必要なのは図と画像だけである。入力をコードブロックの
        // ままにすると、この確認は何も検査していないのに成功し続けるため。
        const md = '```mermaid\nflowchart LR\n  A --> B\n```\n\nそのあと。';
        let r = await press(md, 'そのあと', 0, () => checkBack(box));
        ok(r.took === true, '図のすぐ下の行頭では、何も起きない（キーを処理して止める）', r.took);
        ok(r.md === md + '\n', '文字は一文字も動いていない', r.md);

        // Delete も確認する。既定の動作では図を削除して下の行とつなぐため
        // （総当たりで検出した不具合）。
        const up = 'そのまえ。\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\nそのあと。';
        r = await press(up, 'そのまえ。', 5, () => checkDel(box));
        ok(r.took === true, '図のすぐ上の行末の Delete は、何も起きない（キーを処理して止める）', r.took);
        ok(r.md === up + '\n', '文字は一文字も動いていない', r.md);
        r = await press(up, 'そのまえ。', 2, () => checkDel(box));
        ok(r.took === false, '行の途中の Delete は、文字を削除するキーとして動作する', r.took);
        r = await press(up, 'そのあと。', 5, () => checkDel(box));
        ok(r.took === false, '隣が図でなければ、既定の動作のまま', r.took);
    }

    say('書式を設定する：1行は見出しか項目の、どちらか1つ');
    {
        // 見出しの行を箇条書きにすると、見出しは段落に戻る（押下した時点で画面に反映される）。
        await draw('## 見出し\n\n段落。');
        const h = box.querySelector('h2');
        caretAt(h, 0);
        flattenHeads(box);
        ok(!box.querySelector('h2'), '見出しが段落に戻る');
        ok(paperToMd(box, '') === '見出し\n\n段落。\n',
           '文字はそのまま残る（`#` だけが外れる）', paperToMd(box, ''));

        // 対象の見出しが無ければ、何もしない。
        await draw('段落だけ。');
        caretAt(box.firstElementChild, 0);
        flattenHeads(box);
        ok(paperToMd(box, '') === '段落だけ。\n', '見出しでなければ、変更しない', paperToMd(box, ''));
    }

    say('書式を設定する：書式の中で押下したら外れる');
    {
        await draw('> 一行目\n> 二行目');
        const q = box.querySelector('blockquote p');
        caretAt(q, 0);
        ok(inside(box, 'blockquote') === true, 'caret が引用の中にあることを判定できる');
        unwrapBlock(box, 'blockquote');
        ok(paperToMd(box, '') === '一行目\n二行目\n', '引用がまとめて外れる', paperToMd(box, ''));

        await draw('- あ\n- い');
        const li = box.querySelector('li');
        caretAt(li, 0);
        ok(inside(box, 'UL') === true, 'caret が一覧の中にあることを判定できる');
        unwrapList(box);
        ok(paperToMd(box, '') === 'あ\n\n- い\n', '押下した項目だけ外れる', paperToMd(box, ''));

        await draw('段落。');
        caretAt(box.firstElementChild, 0);
        ok(inside(box, 'blockquote') === false, 'caret が外にあるなら、書式を付ける動作になる');
    }

    say('選択して削除する：表のセルの数を変えない');
    {
        const t = '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |';
        // セルをまたいで選択する（1 → 4）。
        await draw(t);
        const cells = [...box.querySelectorAll('td')];
        let r = document.createRange();
        r.setStart(cells[0].firstChild || cells[0], 0);
        r.setEnd(cells[3].firstChild || cells[3], (cells[3].textContent || '').length);
        let sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        ok(checkCut(box) === true, 'セルをまたいだ選択は、キーを処理して止める');
        const md = paperToMd(box, '');
        ok(md === '| a | b |\n| --- | --- |\n| 　 | 　 |\n| 　 | 　 |\n',
           '中身は空になるが、セルの数は変わらない', md);

        // 1つのセルの中だけの選択は、既定の動作に任せる。
        await draw(t);
        const one = box.querySelector('td');
        r = document.createRange();
        r.selectNodeContents(one);
        sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        ok(checkCut(box) === false, '1つのセルの中は、通常どおり削除される');

        // 表の外から中へまたぐ選択では、表の外は削除し、表の中は選択したセルを空にする（依頼 770・本人が決めた）。
        const mix = '段落。\n\n| a | b |\n| --- | --- |\n| 1 | 2 |';
        await draw(mix);
        const para = [...box.children].find((n) => n.tagName === 'P');
        const cell = box.querySelector('td');
        r = document.createRange();
        r.setStart(para.firstChild, 0);
        r.setEnd(cell.firstChild || cell, 1);
        sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
        ok(checkCut(box) === true, '表の外から中へまたぐ選択は、キーを処理する');
        ok(paperToMd(box, '') === '| 　 | 　 |\n| --- | --- |\n| 　 | 2 |\n',
           '表の外は削除し、選択したセルは空にする。表の形は変わらない', paperToMd(box, ''));
    }

    say('矢印キー：編集できないブロックを飛び越える');
    {
        const md = '上の段落。\n\n```mermaid\nflowchart LR\n  A --> B\n```\n\n下の段落。';
        let r = await press(md, '上の段落', 5, () => checkArrow(box, 'down'));
        ok(r.took === true, '図の上の行の末尾で ↓ を押下すると、図を飛び越える', r.took);
        ok(r.md === md + '\n', '文字は一文字も動かない', r.md);

        r = await press(md, '下の段落', 0, () => checkArrow(box, 'up'));
        ok(r.took === true, '図の下の行の先頭で ↑ を押下すると、図を飛び越える', r.took);

        r = await press(md, '上の段落', 2, () => checkArrow(box, 'down'));
        ok(r.took === false, '行の途中では、通常どおり移動する（既定の動作に任せる）', r.took);

        // **コードブロックは飛び越えない**（依頼 644）。コードブロックは編集できる
        // ブロックのため、↓ で中に入れる。飛び越えると、中に caret を置く方法が無くなるため。
        const fence = '上の段落。\n\n```\nコード\n```\n\n下の段落。';
        r = await press(fence, '上の段落', 5, () => checkArrow(box, 'down'));
        ok(r.took === false, 'コードブロックは飛び越えない（中へ入れる）', r.took);

        // 図で始まるノートでは、図の上に caret を置ける1行を追加する必要がある。
        const top = '```mermaid\nflowchart LR\n  A --> B\n```\n\n下の段落。';
        await draw(top);
        headStop(box);
        const first = box.firstElementChild;
        ok(first && first.tagName === 'P' && !first.textContent.trim(),
           '図で始まるノートの先頭に、caret を置ける1行が追加される', first && first.tagName);
        ok(paperToMd(box, '') === top + '\n',
           'その1行は、テキストに戻すときに除かれる（ファイルの内容は増えない）', paperToMd(box, ''));

        // **コードブロックで始まるノートには、この1行を追加しない**（依頼 644）。
        // コードブロックの中に caret を置けるため、上に空の1行を追加する理由が無い。
        await draw('```\nコード\n```\n\n下の段落。');
        headStop(box);
        ok(box.firstElementChild.tagName === 'PRE',
           'コードブロックで始まるノートには、1行を追加しない', box.firstElementChild.tagName);

        await draw('ふつうの段落。');
        headStop(box);
        ok(box.firstElementChild.textContent.includes('ふつう'),
           '先頭が編集できるブロックなら、何も追加しない', box.firstElementChild.textContent);
    }

    say('記号を外しても、入れ子の項目は失わない（総当たりで検出した不具合）');
    {
        const md = '- ひとつ\n- ふたつ\n  - 入れ子\n- みっつ';
        let r = await press(md, 'ふたつ', 0, () => checkBack(box));
        ok(r.md === '- ひとつ\n\nふたつ\n\n- 入れ子\n- みっつ\n',
           '行頭の Backspace で、入れ子の項目は下の一覧の先頭に残る', r.md);

        await draw(md);
        caretAt(find('ふたつ'), 0);
        unwrapList(box);
        ok(paperToMd(box, '') === '- ひとつ\n\nふたつ\n\n- 入れ子\n- みっつ\n',
           '「箇条書き」で外しても同じ結果になる', paperToMd(box, ''));
    }

    say('段落の中に入った一覧を、失わない（Chromium の insertOrderedList が作る形）');
    {
        // jsdom には `execCommand` が無いため、Chromium が作る形を DOM の操作で作成する。
        // **`innerHTML` では作成できない。** HTML の文字列としては `<p><ol>` は不正な形で、
        // 解析する側が `<p></p><ol>…</ol><p></p>` に変換してしまうため。
        const nest = (outer, innerTag, text, lead) => {
            box.innerHTML = '';
            const wrap = document.createElement(outer);
            wrap.dataset.line = '0';
            wrap.dataset.span = '1';
            if (lead) wrap.append(document.createTextNode(lead));
            const list = document.createElement(innerTag);
            const li = document.createElement('li');
            li.textContent = text;
            list.append(li);
            wrap.append(list);
            box.append(wrap);
        };
        await draw('段落。');
        nest('p', 'ol', '最後の段落。');
        ok(paperToMd(box, '') === '1. 最後の段落。\n', 'テキストに戻すとき、一覧として書く', paperToMd(box, ''));
        tidyLists(box);
        ok(box.firstElementChild.tagName === 'OL', '外側の段落を除くと、一覧が独立したブロックになる', box.innerHTML);
        ok(box.firstElementChild.dataset.line === '0', '元の行番号の属性は一覧へ移る', box.firstElementChild.dataset.line);

        nest('p', 'ul', '項目', '文字。');
        ok(paperToMd(box, '') === '文字。\n\n- 項目\n', '文字と一覧が混ざっていても、両方残る', paperToMd(box, ''));
        tidyLists(box);
        ok([...box.children].map((n) => n.tagName).join(',') === 'P,UL', '文字は段落に残り、一覧は後ろへ', box.innerHTML);
    }

    say('項目を見出しにすると、箇条書きの記号が外れる（丙）');
    {
        await draw('- ひとつ\n- ふたつ\n- みっつ');
        caretAt(find('ふたつ'), 0);
        // jsdom には `formatBlock` が無いため、その前の「箇条書きの記号を外す」処理だけを確認する。
        blockAs(box, 'h2');
        ok(paperToMd(box, '') === '- ひとつ\n\nふたつ\n\n- みっつ\n',
           '見出しにする前に、箇条書きの記号が外れて段落になる', paperToMd(box, ''));
        ok(!box.querySelector('li:empty'), '空の項目を残さない', box.innerHTML);
    }

    say('インデントした段落を見出しにすると、インデントは外れる（総当たりの決まり 9 による）');
    {
        await draw('　インデントた段落。');
        caretAt(find('インデントた'), 0);
        blockAs(box, 'h2');
        ok(!box.textContent.startsWith('　'), '画面でもインデントが消えている', box.textContent);
    }

    say('表のセルでは、一覧にしない');
    {
        const t = '| a | b |\n| --- | --- |\n| 1 | 2 |';
        await draw(t);
        caretAt(box.querySelector('td'), 0);
        ok(blockAs(box, 'ul') === false, 'キーを処理せず、何もしない');
        ok(paperToMd(box, '') === t + '\n', '表は一文字も変わらない', paperToMd(box, ''));
        ok(blockAs(box, 'h1') === false, '見出しも同じく何もしない');
    }

    say('チェックボックスは、caret のある1行にだけ付ける（本人が決めた動作）');
    {
        const md = '- ひとつ\n- ふたつ\n  - 入れ子\n- みっつ';
        await draw(md);
        caretAt(find('ふたつ'), 0);
        ok(checkLine(box) === true, '項目でキーを処理する');
        ok(paperToMd(box, '') === '- ひとつ\n- [ ] ふたつ\n  - 入れ子\n- みっつ\n', 'その1行だけチェックボックスの項目になる', paperToMd(box, ''));
        caretAt(find('ふたつ'), 0);
        checkLine(box);
        ok(paperToMd(box, '') === md + '\n', 'もう一度押下すると外れる（箇条書きの記号は残る）', paperToMd(box, ''));

        await draw('## 見出し');
        caretAt(find('見出し'), 0);
        checkLine(box);
        ok(paperToMd(box, '') === '- [ ] 見出し\n', '見出しは # が外れてチェックボックスの項目になる', paperToMd(box, ''));

        await draw('> 一行目\n\n> 二行目');
        caretAt(find('一行目'), 0);
        checkLine(box);
        ok(paperToMd(box, '') === '- [ ] 一行目\n\n> 二行目\n', '引用の行は、引用から出てチェックボックスの項目になる', paperToMd(box, ''));

        await draw('　インデントた段落。');
        caretAt(find('インデントた'), 0);
        checkLine(box);
        ok(paperToMd(box, '') === '- [ ] インデントた段落。\n', 'インデントは外れる', paperToMd(box, ''));
        // テキストでは `trim()` が `　` を除くため、**画面の側**でも外れていることを確認する。
        // 画面で外さないと、次に画面を作り直すまで `　` が表示されたまま残るため。
        ok(!box.querySelector('li').textContent.startsWith('　'), '画面でもインデントが消えている', box.querySelector('li').textContent);

        const t = '| a | b |\n| --- | --- |\n| 1 | 2 |';
        await draw(t);
        caretAt(box.querySelector('td'), 0);
        ok(checkLine(box) === false, '表のセルでは何もしない');
        ok(paperToMd(box, '') === t + '\n', '表は変わらない', paperToMd(box, ''));
    }

    say('項目の種類を変更する：その1行だけ（本人が決めた動作）');
    {
        await draw('- ひとつ\n- ふたつ\n  - 入れ子\n- みっつ');
        caretAt(find('ふたつ'), 0);
        blockAs(box, 'ol');
        ok(paperToMd(box, '') === '- ひとつ\n\n1. ふたつ\n  - 入れ子\n\n- みっつ\n', '箇条書きの項目が番号付きになり、一覧はそこで分かれる', paperToMd(box, ''));

        await draw('- [ ] やること\n- [x] やった');
        caretAt(find('やること'), 0);
        blockAs(box, 'ol');
        ok(paperToMd(box, '') === '1. [ ] やること\n\n- [x] やった\n', 'チェックボックスも一緒に移る', paperToMd(box, ''));

        await draw('1. 一番\n2. 二番');
        caretAt(find('二番'), 0);
        blockAs(box, 'ul');
        ok(paperToMd(box, '') === '1. 一番\n\n- 二番\n', '番号付きの項目が箇条書きになる', paperToMd(box, ''));
    }

    say('項目で「引用」を押下すると、段落にしてから引用にする（本人が決めた動作）');
    {
        await draw('- ひとつ\n- ふたつ\n  - 入れ子\n- みっつ');
        caretAt(find('入れ子'), 0);
        blockAs(box, 'blockquote');
        // jsdom には `formatBlock` が無いため、段落になるところまでを確認する。
        ok(paperToMd(box, '') === '- ひとつ\n- ふたつ\n\n入れ子\n\n- みっつ\n', '入れ子の項目でも文字は消えず、一覧の外へ出る', paperToMd(box, ''));
    }

    say('空の注記に、入力できる1行を置く（本人が決めた動作）');
    {
        await draw('> [!NOTE]\n\n次。');
        ok(!box.querySelector('.alert > p:not(.alert-h)'), '描画した直後は中身の行が無い');
        fillAlerts(box);
        ok(!!box.querySelector('.alert > p:not(.alert-h)'), '入力できる1行が置かれる');
        ok(paperToMd(box, '') === '> [!NOTE]\n\n次。\n', '空のままならテキストに書かれない（注記のラベルだけ）', paperToMd(box, ''));
    }

    say('項目に貼り付けると、改行ごとに項目が増える（本人が決めた動作）');
    {
        await draw('- [ ] やること\n- [x] やった');
        caretAt(find('やること'), 4);
        pasteLines(box, ['一つめ', '二つめ', '3 つめ']);
        // 1行目に使う `insertText` は jsdom に無いため、増えた項目だけを確認する。
        ok(paperToMd(box, '') === '- [ ] やること\n- [ ] 二つめ\n- [ ] 3 つめ\n- [x] やった\n', 'チェックボックスの項目には、チェックボックス付きの項目が増える', paperToMd(box, ''));
    }

    say('行末の Delete：次が記号付きの行なら、何も起きない（本人が決めた動作）');
    {
        let r = await press('- [ ] やること\n- [x] やった', 'やること', 4, () => checkDel(box));
        ok(r.took === true, '項目の終わりではキーを処理して止める', r.took);
        ok(r.md === '- [ ] やること\n- [x] やった\n', '次のチェックボックスは消えない', r.md);

        r = await press('段落。\n\n- ひとつ', '段落。', 3, () => checkDel(box));
        ok(r.took === true, '次が一覧なら、段落の終わりでも止める', r.took);

        r = await press('段落。\n\n## 見出し', '段落。', 3, () => checkDel(box));
        ok(r.took === true, '次が見出しでも止める', r.took);

        r = await press('一つめ。\n\n二つめ。', '一つめ。', 4, () => checkDel(box));
        ok(r.took === false, '段落と段落は、既定の動作のままつながる', r.took);

        r = await press('一つめ。\n\n二つめ。', '一つめ。', 1, () => checkDel(box));
        ok(r.took === false, '行の途中では、文字を削除するキーとして動作する', r.took);

        const t = '| a | b |\n| --- | --- |\n| 1 | 2 |\n\n下。';
        r = await press(t, '2', 1, () => checkDel(box));
        ok(r.took === true, '表のセルの終わりでは、下の段落を取り込まない', r.took);

        r = await press('> 一行目\n>\n> 二行目', '一行目', 3, () => checkDel(box));
        ok(r.took === false, '引用の中の段落同士はつながる（既定の動作）', r.took);
    }

    say('記号だけの空の行は、文字を入力するまでテキストに書かない（本人が決めた動作）');
    {
        box.innerHTML = '<h1><br></h1><p>文字。</p>';
        ok(paperToMd(box, '') === '文字。\n', '空の見出しは書かれない', paperToMd(box, ''));
        box.innerHTML = '<ul><li>ひとつ</li><li><br></li></ul>';
        ok(paperToMd(box, '') === '- ひとつ\n', '空の項目は書かれない', paperToMd(box, ''));
        box.innerHTML = '<ul><li><br></li></ul>';
        ok(paperToMd(box, '') === '\n', '項目が1つも無ければ一覧ごと消える', paperToMd(box, ''));
        box.innerHTML = '<ul><li><ul><li>入れ子</li></ul></li></ul>';
        ok(paperToMd(box, '') === '- \n  - 入れ子\n', '文字が無くても入れ子があれば残る（親の行が必要なため）', paperToMd(box, ''));
    }

    say('引用・注記の途中の Enter は、改行にする（本人が決めた動作）');
    {
        let r = await press('> [!NOTE]\n> 注記の本文', '注記の本文', 2, () => quoteEnter(box));
        ok(r.took === true, '注記の途中でキーを処理する', r.took);
        ok(r.md === '> [!NOTE]\n> 注記\n> の本文\n', '段落に分かれず、改行になる', r.md);

        r = await press('> 引用の一行目', '引用の一行目', 3, () => quoteEnter(box));
        ok(r.md === '> 引用の\n> 一行目\n', '引用でも同じ結果になる', r.md);

        r = await press('ふつうの段落。', 'ふつう', 2, () => quoteEnter(box));
        ok(r.took === false, '引用・注記の外ではキーを処理しない', r.took);
    }

    say('入れ子を持つ項目の行末の Delete・チェック済みの項目の行頭の Enter（総当たりで検出した不具合）');
    {
        let r = await press('- ふたつ\n  - 入れ子', 'ふたつ', 3, () => checkDel(box));
        ok(r.took === true, '入れ子を持つ項目の文字の終わりで、キーを処理して止める', r.took);
        ok(r.md === '- ふたつ\n  - 入れ子\n', '入れ子の項目は取り込まれない', r.md);

        r = await press('- [x] やった', 'やった', 0, () => checkEnter(find('やった')));
        ok(r.took === true, 'チェック済みの項目の行頭でキーを処理する', r.took);
        ok(r.md === '- [x] やった\n', 'チェックは文字と一緒に残る（空のチェックボックスの項目は書かれない）', r.md);
        ok(box.querySelectorAll('li').length === 2 && box.querySelector('li .box').getAttribute('aria-pressed') === 'false',
           '上に空のチェックボックスの項目が置かれる', box.innerHTML);
    }

    say('画面の操作部品（選択画面）は、テキストに戻さない');
    {
        await draw('ひとつ。\n\nふたつ。');
        const g = document.createElement('div');
        g.className = 'gadget';
        g.innerHTML = '<b>同じ行を両方の端末で編集していました</b><button>この端末の変更を反映する</button>';
        box.firstElementChild.before(g);
        ok(paperToMd(box, '') === 'ひとつ。\n\nふたつ。\n', '選択画面の文字が本文に混ざらない', paperToMd(box, ''));
    }

    say('注記のラベルは、行として数えない');
    {
        const r = await press('> [!NOTE]\n> 覚えておくこと。', '覚えて', 0, () => checkBack(box));
        ok(r.md === '覚えておくこと。\n', '注記の最初の行も注記の外へ出られる（ラベルごと消える）', r.md);
    }

    // ここから下は、総当たりの報告（2026-11-29）で見つけた不具合と、本人が決めたことの試験である（依頼 770〜781）。

    /// `a` の先頭から `b` の末尾までを選択する（総当たりの `__g.select` と同じ選び方）。
    const pick = (a, b) => {
        const at = (text) => {
            const w = document.createTreeWalker(box, 4);
            let t;
            while ((t = w.nextNode())) {
                const i = t.data.indexOf(text);
                if (i >= 0) return { node: t, at: i };
            }
            return null;
        };
        const from = at(a);
        const to = at(b || a);
        const r = document.createRange();
        r.setStart(from.node, from.at);
        r.setEnd(to.node, to.at + (b || a).length);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    };
    /// すべてを選択する（⌘A と同じく、表示画面の中身をすべて選択する）。
    const pickAll = () => {
        const r = document.createRange();
        r.selectNodeContents(box);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
    };
    /// caret の位置に文字を入れる（jsdom には `insertText` が無いため、テキストノードを入れる）。
    const typeIn = (text) => {
        const r = getSelection().getRangeAt(0);
        r.insertNode(document.createTextNode(text));
    };
    const md = () => paperToMd(box, '');

    say('範囲を選択して入力・削除する：どの操作でも同じ削除のしかた（依頼 770）');
    {
        await draw('- ひとつ\n- ふたつ\n  - 入れ子\n- みっつ');
        pick('ひとつ', 'ふたつ');
        ok(cutSpan(box) === true, '項目をまたぐ選択では、キーを処理する');
        typeIn('あ');
        ok(md() === '- あ\n  - 入れ子\n- みっつ\n', '項目を2つ選択して入力しても、空の項目が残らない', md());

        await draw('| 朝 | 夕 |\n| --- | --- |\n| 掃除 | 片づけ |\n| 洗濯 | 買い出し |');
        pick('掃除', '買い出し');
        ok(cutSpan(box) === true, 'セルをまたぐ選択では、キーを処理する');
        typeIn('あ');
        ok(md() === '| 朝 | 夕 |\n| --- | --- |\n| あ | 　 |\n| 　 | 　 |\n', 'セルを選択して入力しても、表の行は消えない', md());

        await draw('> [!NOTE]\n> 注記の本文\n\n| 朝 | 夕 |\n| --- | --- |\n| 掃除 | 片づけ |');
        pick('注記の本文', '掃除');
        ok(cutSpan(box) === true, '表の外から中への選択では、キーを処理する');
        typeIn('あ');
        ok(md() === '> [!NOTE]\n> あ\n\n| 　 | 　 |\n| --- | --- |\n| 　 | 片づけ |\n',
           '表の外は入力した文字に置き換わり、選択したセルは空になる', md());

        await draw('# 見出し\n\n書式のない長い段落。');
        pick('見出し', '書式のない');
        cutSpan(box);
        ok(md() === '# 長い段落。\n', '見出しから選択して削除すると、見出しの種類が残る', md());
        ok(checkReturn(box) === true && md() === '# 長い段落。\n', '削除したあとの Enter は、削除した位置で処理する', md());

        await draw('上の段落。\n\n```\nfn main() {}\n```\n\n下の段落。');
        pick('上の段落', '下の段落');
        cutSpan(box);
        ok(md() === '。\n', 'コードブロックを含む選択では、コードブロックも削除する', md());

        await draw('段落の文字。\n\n```\nコードの行\n```');
        pick('文字', 'コード');
        cutSpan(box);
        ok(md() === '段落の\n\n```\nの行\n```\n', 'コードブロックの残りの文字は、コードブロックの中に残る（段落につなげない）', md());

        await draw('書式のない段落。\n\n- ひとつ\n- ふたつ');
        pick('書式のない', 'ひとつ');
        cutSpan(box);
        ok(md() === '- ふたつ\n', '段落から項目までを削除すると、選択した項目も消える', md());

        await draw('# 見出し\n\n段落。\n\n- ひとつ');
        pickAll();
        cutSpan(box);
        ok(md() === '\n', 'すべてを選択して削除すると、何も残らない', md());
        typeIn('あ');
        ok(md() === '# あ\n', 'すべてを選択して入力すると、最初の見出しの形になる', md());

        await draw('段落の一部です。\n\n- ひとつ\n- ふたつ');
        pick('一部', 'ひとつ');
        cutSpan(box);
        typeIn('あ');
        ok(md() === '段落のあ\n\n- ふたつ\n', '入力した文字は、削除した位置に入る', md());

        await draw('ふつうの段落です。');
        pick('ふつう');
        ok(cutSpan(box) === false, '1つの行の中の選択は、ブラウザの既定の動作に任せる');
    }

    say('複数の行を選択して、ブロックの種類のボタンを押下する（依頼 775）');
    {
        await draw('- ひとつ\n- ふたつ\n  - 入れ子');
        pick('ひとつ', 'ふたつ');
        blockAs(box, 'h1');
        ok(md() === '# ひとつ\n\n# ふたつ\n\n- 入れ子\n', '項目を2つ選択して見出しにすると、両方が見出しになる', md());

        await draw('- ひとつ\n- ふたつ\n  - 入れ子');
        pick('ひとつ', 'ふたつ');
        blockAs(box, 'blockquote');
        ok(md() === '> ひとつ\n>\n> ふたつ\n\n- 入れ子\n', '項目を2つ選択して引用にすると、両方が引用になる', md());

        await draw('段落。\n\n- ひとつ\n- ふたつ');
        pick('段落', 'ひとつ');
        blockAs(box, 'ul');
        ok(md() === '- 段落。\n- ひとつ\n- ふたつ\n', '段落と項目を選択して箇条書きにすると、段落も項目になる', md());

        await draw('# 見出し\n\n段落。');
        pick('見出し', '段落');
        blockAs(box, 'h2');
        ok(md() === '## 見出し\n\n## 段落。\n', '見出しと段落を選択して見出しにすると、両方が同じ深さになる', md());

        await draw('# 見出し\n\n段落。');
        pick('見出し', '段落');
        blockAs(box, 'blockquote');
        ok(md() === '> 見出し\n>\n> 段落。\n', '見出しと段落を選択して引用にすると、段落ごとに引用になる', md());

        await draw('- ふたつ\n  - 入れ子');
        pickAll();
        blockAs(box, 'h1');
        ok(md() === '# ふたつ\n\n# 入れ子\n', 'すべてを選択すると、入れ子を持つ項目も見出しになる', md());

        await draw('> [!NOTE]\n> - 注記の中の項目\n\n段落。');
        caretAt(find('段落'), 0);
        tidyLists(box);
        ok(md() === '> [!NOTE]\n> - 注記の中の項目\n\n段落。\n', '注記の中の一覧は、注記の外へ出さない', md());

        await draw('段落。\n\n> 一行目\n> 二行目');
        pickAll();
        blockAs(box, 'blockquote');
        ok(md() === '> 段落。\n\n> 一行目\n> 二行目\n', '引用の中の行はそのまま残る（2行は分かれない）', md());

        await draw('1. 一番\n2. 二番');
        pick('一番', '二番');
        blockAs(box, 'ul');
        ok(md() === '- 一番\n- 二番\n', '番号リストを2項目選択して箇条書きにすると、1つの一覧になる', md());

        const tbl = '| 朝 | 夕 |\n| --- | --- |\n| 掃除 | 片づけ |';
        await draw('> [!NOTE]\n> 注記の本文\n\n' + tbl);
        pick('注記の本文', '掃除');
        blockAs(box, 'ul');
        ok(md().endsWith('\n\n' + tbl + '\n') && md().split('掃除').length === 2,
           '表の外から中へ選択して箇条書きを押下しても、表は変わらない', md());

        await draw('# 見出し\n\n段落。\n\n- ひとつ\n\n' + tbl);
        pickAll();
        ok(checkLine(box) === true, 'すべてを選択してチェックリストを押下すると、キーを処理する');
        ok(md() === '- [ ] 見出し\n- [ ] 段落。\n- [ ] ひとつ\n\n' + tbl + '\n',
           '選択したすべての行がチェック項目になる（表は対象にしない）', md());
        pickAll();
        checkLine(box);
        ok(md() === '- 見出し\n- 段落。\n- ひとつ\n\n' + tbl + '\n', 'もう一度押下すると、すべてのチェックボックスが外れる', md());
    }

    say('引用の中の1行だけを、見出し・一覧・チェック項目にする（依頼 776）');
    {
        const q = '> 引用の一行目\n> 引用の二行目';
        const caretIn2 = () => {
            const t = [...box.querySelector('blockquote p').childNodes].filter((n) => n.nodeType === 3)[1];
            const r = document.createRange();
            r.setStart(t, 1);
            r.collapse(true);
            getSelection().removeAllRanges();
            getSelection().addRange(r);
        };
        await draw(q);
        caretAt(find('引用の一行目'), 1);
        blockAs(box, 'h1');
        ok(md() === '> # 引用の一行目\n> 引用の二行目\n', '1行目で見出しを押下すると、1行目だけが見出しになる（2行はつながらない）', md());

        await draw(q);
        caretIn2();
        blockAs(box, 'h1');
        ok(md() === '> 引用の一行目\n> # 引用の二行目\n', '2行目で見出しを押下すると、2行目が見出しになる', md());
        ok(headNow(box) === 1, '引用の中の見出しの深さを、caret のある行で数える', headNow(box));

        await draw(q);
        caretAt(find('引用の一行目'), 1);
        blockAs(box, 'ol');
        ok(md() === '> 1. 引用の一行目\n>\n> 引用の二行目\n', '1行目で番号リストを押下しても、行の順番は変わらない', md());

        await draw(q);
        caretAt(find('引用の一行目'), 1);
        blockAs(box, 'ul');
        ok(md() === '> - 引用の一行目\n>\n> 引用の二行目\n', '1行目で箇条書きを押下すると、引用の中の項目になる', md());

        await draw(q);
        caretIn2();
        checkLine(box);
        ok(md() === '> 引用の一行目\n\n- [ ] 引用の二行目\n', '2行目でチェックリストを押下すると、2行目だけが外へ出る', md());

        await draw('> 一行目\n> 二行目\n> 三行目');
        {
            const t = [...box.querySelector('blockquote p').childNodes].filter((n) => n.nodeType === 3)[2];
            const r = document.createRange();
            r.setStart(t, 1);
            r.collapse(true);
            getSelection().removeAllRanges();
            getSelection().addRange(r);
        }
        blockAs(box, 'h1');
        ok(md() === '> 一行目\n> 二行目\n> # 三行目\n', '押下していない行は、1つの段落のまま残る', md());

        await draw(q);
        pick('引用の一行目', '引用の二行目');
        blockAs(box, 'h2');
        ok(md() === '> ## 引用の一行目\n> ## 引用の二行目\n', '2行を選択して見出しにすると、1行ずつ見出しになる', md());

        await draw('| a | b |\n| --- | --- |\n| 1 | 2 |');
        pick('1', '2');
        ok(cellSpan(box) === true, '表の2つのセルにまたがる選択を判定できる（Enter では何も起きない・B-6）');
    }

    say('注記の中で引用を押下すると、注記を外す（依頼 771）');
    {
        await draw('> [!NOTE]\n> 注記の本文\n\n次の段落。');
        caretAt(find('注記の本文'), 1);
        blockAs(box, 'blockquote');
        ok(md() === '注記の本文\n\n次の段落。\n', '注記のラベルも消え、普通の段落になる', md());
    }

    say('引用の中のブロックのあいだに、空の行を入れる（依頼 778）');
    {
        await draw('> - 項目\n> 段落');
        ok(paperToMd(box, '') === '> - 項目\n> 段落\n', '触っていない引用は、元の文字のまま返す', paperToMd(box, ''));
        find('段落').textContent = '段落を直した';
        ok(paperToMd(box, '') === '> - 項目\n>\n> 段落を直した\n', '直した引用では、一覧のすぐ下の段落の前に、空の行を入れる', paperToMd(box, ''));
        await draw('> 一つ目の段落\n>\n> 二つ目の段落');
        ok(paperToMd(box, '') === '> 一つ目の段落\n>\n> 二つ目の段落\n', '2つの段落は、1つにつながらない', paperToMd(box, ''));
        await draw('> 一行目\n> 二行目');
        ok(paperToMd(box, '') === '> 一行目\n> 二行目\n', '段落の中の改行には、空の行を入れない', paperToMd(box, ''));
    }

    say('見出しから段落まで選択して太字にすると、選択した文字だけが太字になる（依頼 777）');
    {
        await draw('# 見出し\n\n書式のない長い段落。');
        pick('見出し', '書式のない');
        const r = dressRange(box);
        ok(r && r.toString() === '書式のない', '見出しを外した範囲は、選択した文字の端のまま', r && r.toString());
        pick('見出し');
        ok(dressRange(box) === null, '見出しだけを選択している場合は、何もしない');
    }

    say('インデントした段落の途中・末尾の Enter・見出しの途中への貼り付け（依頼 779・780・786）');
    {
        let r = await press('　インデントた段落。', 'インデントた', 4, () => padEnter(box));
        ok(r.took === true && r.md === '　インデン\n\n　トた段落。\n', '後ろの段落にも同じインデントが付く', r.md);

        // 段落の末尾では、次の段落にも同じインデントを付ける（依頼 786）。全角空白だけの行が保存される。
        r = await press('　インデントた段落。', 'インデントた段落。', 9, () => padEnter(box));
        ok(r.took === true && r.md === '　インデントた段落。\n\n　\n', '段落の末尾では、次の段落にも同じインデントが付く', r.md);
        const s = getSelection();
        ok(s.anchorNode && s.anchorNode.parentElement === box.lastElementChild && s.anchorOffset === 1,
            'caret は次の段落のインデントの後ろに置かれる', s.anchorNode && s.anchorNode.textContent);
        // 続けて Enter を押下すると、インデントが外れて普通の行になる（乙の「インデントだけで文字の無い段落」）。
        const again = padEnter(box);
        ok(again === true && paperToMd(box, '') === '　インデントた段落。\n', 'インデントだけの段落ではインデントが外れる', paperToMd(box, ''));
        // 末尾がリンクや太字でも、次の段落へ空の要素を移さない（移すと `　[](https://a.b/)` が保存される）。
        r = await press('　前の[リンク](https://a.b/)', '前のリンク', 5, () => padEnter(box));
        ok(r.took === true && r.md === '　前の[リンク](https://a.b/)\n\n　\n', '末尾がリンクでも、次の段落はインデントだけになる', r.md);
        r = await press('　前の**太字**', '前の太字', 4, () => padEnter(box));
        ok(r.took === true && r.md === '　前の**太字**\n\n　\n', '末尾が太字でも、次の段落はインデントだけになる', r.md);
        r = await press('　インデントた段落。', 'インデントた段落。', 0, () => padEnter(box));
        ok(r.took === false, '段落の先頭（インデントの位置）では、従来どおりの動作にする', r.took);

        r = await press('# 見出し', '見出し', 1, () => headTail(box));
        ok(r.took === true && r.md === '# 見\n\n出し\n', '貼り付ける前に、caret より後ろの文字を段落に分ける', r.md);
        r = await press('# 見出し', '見出し', 3, () => headTail(box));
        ok(r.took === false, '見出しの末尾では分けない', r.took);
    }

    child.stdin.end();
    console.log(bad ? '\n' + bad + ' 件が失敗しました' : '\nすべて成功しました');
    process.exit(bad ? 1 : 0);
})();
