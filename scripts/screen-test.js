#!/usr/bin/env node
'use strict';
// デスクトップ版の画面の関数を切り出し、模擬の環境で実行して確認する。Electron は起動しない。
// 使い方: node scripts/screen-test.js

const { screenFiles, screenSource, screenFunction } = require('./gui-source');
const { needDom } = require('./page-engine');

// 応答が返らずに途中で終わった場合も、失敗として扱う。最後まで進んだ場合だけ、終了コードを決め直す。
process.exitCode = 1;

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad += 1; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

/// 切り出した関数を、`box` の中の名前だけが見える状態で評価し、`name` の関数を返す。
// eslint-disable-next-line no-eval
const load = (code, name, box) => (0, eval)(`(function (box) { with (box) {\n${code}\nreturn ${name};\n} })`)(box);

/// 画面のスクリプトをすべて読み込んだ後に使われる定義、つまり、最後に宣言された関数を返す。
function lastFunction(name) {
    const src = screenSource();
    const heads = [...src.matchAll(new RegExp('^(?:async )?function ' + name + '\\(', 'gm'))];
    if (!heads.length) throw new Error(name + ' が gui/screen/ にありません');
    const at = heads[heads.length - 1].index;
    return src.slice(at, src.indexOf('\n}\n', at) + 3);
}

console.log('画面の関数の名前が、重複していないか');
{
    // スクリプトは同じ場所に読み込まれるため、同じ名前の関数は、後から読み込んだもので上書きされる。
    const seen = new Map();
    for (const m of screenSource().matchAll(/^(?:async )?function (\w+)\(/gm)) seen.set(m[1], (seen.get(m[1]) || 0) + 1);
    const twice = [...seen].filter(([, n]) => n > 1).map(([name]) => name);
    ok(screenFiles().length > 10 && seen.size > 500, '関数を読み取れている', [screenFiles().length, seen.size]);
    ok(twice.length === 0, '同じ名前の関数は無い', twice);
}

async function inviteTest() {
    console.log('カレンダーの「招待」が、グループの招待を開くか');
    const called = /\(groupCal \? (\w+)\(\) : cmdMakeGroup\(\)\)/.exec(screenSource());
    ok(!!called, '「招待」のボタンの処理がある');
    if (!called) return;
    const log = [];
    const box = {
        groupCal: { id: 'g-1', name: 'グループ' },
        window: { amber: { calShare: async (id) => { log.push('共有設定 ' + id); } } },
        askText: async (title) => { log.push('入力 ' + title); return null; },
        say: () => {},
    };
    await load(lastFunction(called[1]), called[1], box)();
    ok(log.join() === '共有設定 g-1', 'Google カレンダーの共有設定を開く', log);
}

async function groupTest() {
    console.log('起動後に初めてカレンダーを開いたときに、グループカレンダーを見つけるか');
    const asked = [];
    const code = 'let groupCal = null, groupAsked = false, hereOn = null, calOn = false, calView = "", calMonth = null;\n'
        + 'let calDay = "", calSide = "", teamFile = "", teamPlans = null;\n'
        + ['async function hereAsk(', 'async function findGroupCal(', 'async function cmdCalendar('].map(screenFunction).join('\n');
    const box = {
        OFFICE: false, GROUP_NAME: 'ambər グループ', state: { root: '/notes' }, say: () => {},
        window: { amber: {
            cal: async ([what]) => (what === 'ask' ? { ok: true } : { calendars: ['ambər グループ'] }), remember: () => {},
        } },
        ymd: () => '2026-01-01', applyView: () => {}, drawRail: () => {}, drawCal: async () => {},
        teamLoad: async () => {}, teamClock: () => {},
        askYes: async (title) => { asked.push(title); return true; },
    };
    await load(code, 'cmdCalendar', box)();
    await new Promise((go) => setTimeout(go, 20));
    ok(asked.length === 1, '予定表の許可を確認した後に探し、使うかどうかを確認する', asked);
}

/// 模擬のダイアログを開き、キーを順に押下して、選ばれた値を返す。
async function pickByKeys(items, typed, keys) {
    const JSDOM = needDom();
    const dom = new JSDOM('<div id="veil" hidden><div id="sheet"><div class="brand"></div><div class="hd"></div>'
        + '<input><div class="items"></div><div class="foot"></div></div></div>');
    const doc = dom.window.document;
    dom.window.Element.prototype.scrollIntoView = () => {};
    const box = {
        el: (id) => doc.getElementById(id), document: doc, editor: null, sheetDone: null, BRAND: '', SHEET_ROWS: 200,
        escapeHtml: String, keyText: String, isEnter: (e) => e.code === 'Enter',
    };
    const heads = ['function sheetHits(', 'function sheetFrame(', 'function sheetHtml(', 'function sheet(', 'function closeSheet('];
    const got = load(heads.map(screenFunction).join('\n'), 'sheet', box)({ title: '試験', items });
    const input = doc.querySelector('input');
    const press = (code) => input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { code, bubbles: true }));
    if (typed) { input.value = typed; input.dispatchEvent(new dom.window.Event('input')); }
    for (const k of keys) press(k);
    const shown = doc.querySelector('.it.on span')?.textContent;
    press('Enter');
    return { value: await got, shown };
}

async function sheetTest() {
    console.log('コマンドの一覧で、強調された行と、Enter で実行する行が同じか');
    // `word` のある項目は、語を入力するまで一覧に表示しない。
    const items = [
        { name: '最初', value: '最初' },
        { name: 'チームの予定表', word: 'csv', value: 'チームの予定表' },
        { name: '次', value: '次' },
        { name: '最後', value: '最後' },
    ];
    for (const [typed, keys, want] of [['', ['ArrowDown'], '次'], ['', ['ArrowDown', 'ArrowDown'], '最後'], ['csv', ['ArrowUp'], 'チームの予定表']]) {
        const got = await pickByKeys(items, typed, keys);
        ok(got.shown === want && got.value === want, `「${typed}」と入力し、${keys.join('・')} の後に Enter を押下すると「${want}」`, got);
    }
}

async function saveTest() {
    console.log('未保存の変更を保存するかの確認が、選択せずに閉じても変更を失わないか');
    const seen = [];
    const answers = [null, false];
    const box = { sheet: async (o) => { seen.push(o); return answers.shift(); } };
    const got = await load(screenFunction('async function askSave('), 'askSave', box)('メモ');
    ok(got === false && seen.length === 2, 'ボタンを押下せずに閉じた場合は、もう一度確認する', [got, seen.length]);
    ok(seen[0].items.map((i) => i.name).join() === '保存する,保存しない', 'ボタンの名前は「保存する」と「保存しない」', seen[0].items);
}

(async () => {
    await inviteTest();
    await groupTest();
    await sheetTest();
    await saveTest();
    console.log(bad ? `\n${bad} 件が失敗しました` : '\nすべて成功しました');
    process.exit(bad ? 1 : 0);
})();
