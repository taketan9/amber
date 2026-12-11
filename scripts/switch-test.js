#!/usr/bin/env node
/* ノートを切り替えても、本文が混ざらないかを確認する試験。
 *
 * 「表示」画面の書き戻し（`syncRead`）が、画面に表示されている文字を、常に
 * 「いま開いているノートの文字」として扱うと、次の不具合が起きる。「コード」の
 * 画面ではノートを切り替えても「表示」画面を組み直さないため、「表示」画面は前のノートの文字のまま残る。
 * その状態で別のノートへ切り替えると、前のノートの文字が今のノートへ書き込まれ、
 * front matter だけがそのノートのまま、本文が別のノートの本文になる。同じ理由で、
 * 「コード」で入力した行が、ノートを切り替えたときに**組み立てた時点の文字へ戻される。**
 *
 * この試験は `gui/renderer.js` から `syncRead` と `drawRead`、「表示」画面がどのノートを表示しているかを記録・判定する関数
 * （`readDrawn` / `readStale` / `readCurrent`）を切り出し、周りの関数を試験用の代わりの関数で
 * 置き換えて実行する。**組み直さずにノートを切り替える**（「コード」の画面の動作）ことが
 * 確認の要点で、その場合でも前の文字が書き戻されなければ合格とする。
 *
 *     node scripts/switch-test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

// 画面の代わりに、軽い DOM（jsdom）を使う。**jsdom が無い場合は試験を飛ばす**（paper-test と同じ）。
let JSDOM;
try {
    ({ JSDOM } = require(path.join(__dirname, '..', 'gui', 'node_modules', 'jsdom')));
} catch {
    console.log('jsdom がありません。この試験を飛ばします（gui で npm install を実行すると、試験が実行されます）');
    process.exit(0);
}

const src = fs.readFileSync(path.join(__dirname, '..', 'gui', 'renderer.js'), 'utf8');

/// トップレベルの関数を1つ切り出す（`function 名(` から、行頭の `}` まで）。
function cut(sig) {
    const from = src.indexOf(sig);
    const to = from < 0 ? -1 : src.indexOf('\n}\n', from);
    if (from < 0 || to < 0) {
        console.error('gui/renderer.js から切り出せません: ' + sig);
        process.exit(2);
    }
    return src.slice(from, to + 3);
}
/// 1行で書いてある関数を切り出す。
function line(sig) {
    const from = src.indexOf(sig);
    const to = from < 0 ? -1 : src.indexOf('\n', from);
    if (from < 0 || to < 0) {
        console.error('gui/renderer.js から切り出せません: ' + sig);
        process.exit(2);
    }
    return src.slice(from, to + 1);
}

const dom = new JSDOM('<!doctype html><body><div id="read"></div></body>');
global.window = dom.window;
global.document = dom.window.document;

/* 周りの関数を、試験用の代わりの関数で置き換える。 */
global.el = (id) => document.getElementById(id);
global.state = { open: null, head: '', dirty: false };
global.editor = {
    text: '',
    getValue() { return this.text; },
    setValue(v) { this.text = v; },
};
global.view = 'read';
global.loading = false;
global.syncing = false;
global.tocOn = false;
global.readSeq = 0;
// IME で変換中は組み直さない（依頼 404）。この試験では変換していないため false のまま。
global.composing = false;
global.drawAfter = false;
global.readBase = null;
global.writes = [];
global.told = [];
global.say = (s) => told.push(s);
global.why = (e) => String(e && e.message || e);
global.whole = () => state.head + editor.getValue();
// 画面の文字を Markdown に変換する。実際の関数（`paperToMd`）は paper-test が確認している。
global.readToMd = () => el('read').textContent;
global.save = async () => { writes.push({ path: state.open.path, text: whole() }); };
global.armRead = () => {};
global.drawCount = () => {};
global.drawToc = () => {};
global.headLines = () => 0;
global.tailStop = () => {};
global.findPictures = () => {};
global.paintCode = () => Promise.resolve();
global.drawDiagrams = () => {};
// HTML を組み立てる処理。**少し遅れて結果を返す。** 実際の処理も core との通信で時間がかかり、
// その間にノートが切り替わることがあるため。
global.htmlDelay = 0;
global.ask = async (method, params) => {
    if (method !== 'html') throw new Error('試験が想定していない呼び出しです: ' + method);
    if (htmlDelay) await new Promise((r) => setTimeout(r, htmlDelay));
    const body = params.text.startsWith(state.head) ? params.text.slice(state.head.length) : params.text;
    return { html: '<p>' + body + '</p>' };
};

// eslint-disable-next-line no-eval
(0, eval)(line('function readDrawn(') + line('function readStale(') + line('function readCurrent(')
    + cut('function sameNote(')
    // `drawRead` は組み立てたあと、先頭が編集できないブロック（`richBlock`）なら、caret を置ける行を1行追加する
    // （`headStop`・依頼 402）。この関数は実際の関数を渡す。試験の側にコピーすると、直したときにコピーだけが古くなるため。
    + cut('function richBlock(') + cut('function headStop(') + cut('function fillAlerts(')
    + cut('async function syncRead(') + cut('async function drawRead(') + cut('async function caretToNew('));
global.getSelection = () => dom.window.getSelection();

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

const A = { path: '/notes/障害/A.md', head: '---\ntitle: A\n---\n', body: '\n# A\n\nこれは A の本文です。\n' };
const B = { path: '/notes/設計/B.md', head: '---\ntitle: B\n---\n', body: '\n# B\n\nこれは B の本文です。\n' };
const C = { path: '/notes/カーマイン/C.md', head: '---\ntitle: C\n---\n', body: '\n# C\n\nこれは C の本文です。\n' };

/// `openNote` のうち、画面に関わる部分だけを再現する。**「表示」画面は変更しない。** 「コード」の
/// 画面では組み直さないため、前のノートの文字が残ったまま次のノートが開く。
/// （実際の `openNote` は切り替えるときに画面を空にもするが、この試験はその処理に頼らない。）
function open(n) {
    state.open = { path: n.path };
    state.head = n.head;
    loading = true;
    editor.setValue(n.body);
    loading = false;
    state.dirty = false;
}
function fresh() {
    el('read').replaceChildren();
    delete el('read').dataset.of;
    writes = [];
    told = [];
    view = 'read';
    htmlDelay = 0;
}

(async () => {
    console.log('ノートを切り替えたあと、前のノートの画面を書き戻さないか');
    {
        fresh();
        open(A);
        await drawRead();
        ok(el('read').textContent.includes('A の本文'), '画面には A が表示されている');
        // 「コード」へ切り替えて、B・C の順に開く（組み直しは実行されない）。
        view = 'write';
        open(B);
        await syncRead();
        open(C);
        await syncRead();
        ok(writes.length === 0, '何も書かない', writes);
        ok(editor.getValue() === C.body, 'エディタは C のまま', editor.getValue());
    }

    console.log('「コード」で入力したあと、組み立てた時点の文字へ戻さないか');
    {
        fresh();
        open(A);
        await drawRead();
        view = 'write';
        // 入力すると、Monaco の変更で `readStale()` が呼ばれる（renderer.js の
        // `onDidChangeModelContent`。依頼の記録ファイルの 360 がそこを確認している）。
        editor.setValue(A.body + '足した一行\n');
        readStale();
        await syncRead();
        ok(writes.length === 0, '古い画面を書き戻さない', writes);
        ok(editor.getValue().includes('足した一行'), '追加した行が残る', editor.getValue());
    }

    console.log('画面で入力したものは、通常どおり書き戻されるか（防止の処理が強すぎないか）');
    {
        fresh();
        open(B);
        await drawRead();
        el('read').querySelector('p').textContent = 'B を画面で直した';
        await syncRead();
        ok(writes.length === 1 && writes[0].path === B.path, 'B に1回書き込む', writes);
        ok(writes.length === 1 && writes[0].text === B.head + 'B を画面で直した', '書き込むのは直した文字', writes[0]);
        ok(editor.getValue() === 'B を画面で直した', 'エディタも直した文字', editor.getValue());
    }

    console.log('開いただけのノートを、表示画面の書き戻しで書き換えないか');
    {
        fresh();
        // 表示画面から戻した文字は、元の文字と細部が異なることがある（表の区切りの行など）。
        const real = global.readToMd;
        global.readToMd = () => el('read').textContent.replace('|---|', '| --- |');
        const T = { path: '/notes/表.md', head: '', body: '| a |\n|---|\n| 1 |\n' };
        open(T);
        await drawRead();
        await syncRead(true);
        ok(writes.length === 0, '画面を変えていなければ、何も書かない', writes);
        el('read').querySelector('p').textContent = T.body + '足した行';
        await syncRead(true);
        ok(writes.length === 1, '画面で入力したら、書き戻す', writes);
        global.readToMd = real;
    }

    console.log('新しいノートを作成したあと、表示画面の本文に入力位置を置くか');
    {
        fresh();
        let coded = 0;
        editor.focus = () => { coded++; };
        open(C);
        el('read').contentEditable = 'true';
        await caretToNew();
        const at = getSelection().anchorNode;
        ok(!!at && el('read').contains(at), '入力位置は表示画面の中', at && at.nodeName);
        ok(coded === 0, '隠れているコード画面のエディタには置かない', coded);
        view = 'write';
        await caretToNew();
        ok(coded === 1, 'コード画面では、エディタに置く', coded);
    }

    console.log('遅れて返ってきた前のノートの文字を、今のノートの文字として扱わないか');
    {
        fresh();
        open(A);
        htmlDelay = 20;
        const late = drawRead();   // A の組み立てを始める
        view = 'write';
        open(B);                   // 結果が返る前に B へ切り替える
        await late;
        ok(!readCurrent(), '画面は B のものではない', el('read').dataset.of);
        ok(!el('read').textContent.includes('A の本文'), '遅れた A の文字を画面に出さない', el('read').textContent);
        await syncRead();
        ok(writes.length === 0, '何も書かない', writes);
    }

    console.log(bad ? '\n' + bad + ' 件ちがいます' : '\nぜんぶ通りました');
    process.exit(bad ? 1 : 0);
})();
