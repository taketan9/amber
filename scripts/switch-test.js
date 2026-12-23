#!/usr/bin/env node
/* ノートを切り替えても、本文が混ざらないかを確認する試験。
 * 実行: node scripts/switch-test.js（防ぐ不具合と試験の仕組みの説明: docs/source-notes.ja.md） */
'use strict';
const { screenSource } = require('./gui-source');

// 画面の代わりに、軽い DOM（jsdom）を使う。
const JSDOM = require('./page-engine').needDom();

const src = screenSource();

/// トップレベルの関数を1つ切り出す（`function 名(` から、行頭の `}` まで）。
function cut(sig) {
    const from = src.indexOf(sig);
    const to = from < 0 ? -1 : src.indexOf('\n}\n', from);
    if (from < 0 || to < 0) {
        console.error('gui/screen/ から切り出せません: ' + sig);
        process.exit(2);
    }
    return src.slice(from, to + 3);
}
/// 1行で書いてある関数を切り出す。
function line(sig) {
    const from = src.indexOf(sig);
    const to = from < 0 ? -1 : src.indexOf('\n', from);
    if (from < 0 || to < 0) {
        console.error('gui/screen/ から切り出せません: ' + sig);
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
// IME で変換中は組み直さない（依頼 404）。試験では変換しないため、false のままにする。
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
// HTML を組み立てる処理の代わり。`htmlDelay` を設定すると、遅れて結果を返す。
// 実際の処理も core との通信に時間がかかり、待つあいだにノートが切り替わる場合があるためである。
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
    // `drawRead` は、先頭が編集できないブロックなら、`headStop` で caret を置ける行を追加する（依頼 402）。
    // 試験の側にコピーを作ると古くなるため、`richBlock` と `headStop` は実際の関数を使う。
    + cut('function richBlock(') + cut('function headStop(') + cut('function fillAlerts(')
    + cut('async function syncRead(') + cut('async function drawRead(')
    + 'var early = null;\n' + cut('function holdTyping(') + cut('function takeEarly(')
    + cut('async function earlyReady(') + cut('async function caretToNew('));
global.canEdit = () => true;
global.getSelection = () => dom.window.getSelection();

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

const A = { path: '/notes/障害/A.md', head: '---\ntitle: A\n---\n', body: '\n# A\n\nこれは A の本文です。\n' };
const B = { path: '/notes/設計/B.md', head: '---\ntitle: B\n---\n', body: '\n# B\n\nこれは B の本文です。\n' };
const C = { path: '/notes/カーマイン/C.md', head: '---\ntitle: C\n---\n', body: '\n# C\n\nこれは C の本文です。\n' };

/// `openNote` のうち、画面に関わる部分だけを再現する。「表示」画面は変更しないため、
/// 前のノートの文字が残ったまま次のノートが開く（実際の `openNote` は画面を空にもするが、試験では頼らない）。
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
        // 入力すると、Monaco の変更で `readStale()` が呼ばれる
        // （gui/screen/ の `onDidChangeModelContent`。呼ぶことは依頼 360 の検査が確認する）。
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
        await caretToNew(C.path);
        const at = getSelection().anchorNode;
        ok(!!at && el('read').contains(at), '入力位置は表示画面の中', at && at.nodeName);
        ok(coded === 0, '隠れているコード画面のエディタには置かない', coded);
        view = 'write';
        await caretToNew(C.path);
        ok(coded === 1, 'コード画面では、エディタに置く', coded);
        await caretToNew(A.path);
        ok(coded === 1, '作成したノートが開いていない場合は、入力位置を動かさない', coded);
        view = 'read';
        holdTyping();
        early.value = '作成中の文字';
        await caretToNew(A.path);
        ok(takeEarly() === '作成中の文字' && early === null, '　入力した文字は、別のノートに入れずに残す');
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
