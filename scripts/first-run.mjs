#!/usr/bin/env node
/* 初めて開いた人が見るものを、デスクトップ版を操作して確認する（`first-run.sh` が実行する）。
 * 送る文字列はテンプレート文字列のため、コメントを含めて逆引用符と円記号を書けない。 */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const PORT = process.env.PORT || 9334;
const HOME_DIR = process.env.HOME_DIR || '';

const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = tabs.find((x) => x.type === 'page');
if (!page) { console.error('デスクトップ版が見つかりません'); process.exit(2); }
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((go, no) => { ws.onopen = go; ws.onerror = no; });

let id = 0;
const waits = new Map();
let noise = [];
ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        noise.push('console: ' + m.params.args.map((a) => a.value ?? '?').join(' ').slice(0, 200));
    }
    if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        noise.push('例外: ' + String(d.exception?.description || d.text).split('\n')[0].slice(0, 200));
    }
};
const send = (method, params) => new Promise((go) => {
    const n = ++id;
    waits.set(n, go);
    ws.send(JSON.stringify({ id: n, method, params }));
});
await send('Runtime.enable');
const sleep = (ms) => new Promise((go) => setTimeout(go, ms));
const run = async (src) => {
    const r = await send('Runtime.evaluate', {
        expression: `(async () => { ${src} })()`,
        awaitPromise: true, returnByValue: true, userGesture: true,
    });
    const bad = r.result?.exceptionDetails;
    if (bad) return { bad: String(bad.exception?.description || bad.text).split('\n')[0] };
    return { value: r.result?.result?.value };
};

const bad = [];
const ok = async (name, src, want) => {
    noise = [];
    const r = await run(src);
    await sleep(300);
    const why = [];
    if (r.bad) why.push(r.bad);
    if (noise.length) why.push(...noise);
    if (want !== undefined && r.value !== want) {
        why.push(`返り値が ${JSON.stringify(r.value)} です（期待する値は ${JSON.stringify(want)}）`);
    }
    if (why.length) bad.push({ name, why });
};

// デスクトップ版が最初の画面を表示し終えるまで待つ。
await sleep(2500);

// 一。保存ディレクトリが決まる。
await ok('保存ディレクトリが決まる',
    `return state.root.endsWith('/Documents/amber');`, true);

// 二。サンプルのノートが入る。ノートが1つも無い画面を、初めて開いた人に見せないためである。
await ok('サンプルのノートが入っている',
    `return state.notes.length > 0;`, true);
await ok('「ようこそ」がある',
    `return state.notes.some((n) => /ようこそ/.test(n.title || ''));`, true);

// 三。サンプルが読める形で表示される。表示に失敗し、画面が白いままになる不具合を検出するためである。
await ok('サンプルが読める形で表示される', `
    const one = state.notes.find((n) => /ようこそ/.test(n.title || ''));
    if (!one) return 'ようこそがありません';
    await openNote(one.path);
    await new Promise((g) => setTimeout(g, 800));
    const box = el('read');
    if (box.children.length < 5) return 'ブロックが ' + box.children.length + ' 個しかありません';
    if (!box.querySelector('h1, h2')) return '見出しが表示されていません';
    if (!box.querySelector('table')) return '表が表示されていません';
    return true;`, true);
await ok('サンプルを Markdown に戻せる', `
    return paperToMd(el('read'), state.head) === null ? '戻せません' : true;`, true);

// 四。画像も一緒に入る（サンプルのノートは画像を1つ使っている）。
if (!HOME_DIR) {
    bad.push({ name: 'サンプルの画像', why: ['環境変数 HOME_DIR がありません（画像がコピーされたかを確認できません）'] });
} else {
    const notes = join(HOME_DIR, 'Documents', 'amber');
    const shot = join(notes, 'attachments');
    if (!existsSync(shot) || !readdirSync(shot).length) {
        bad.push({ name: 'サンプルの画像', why: ['attachments が空です（画像がコピーされていません）'] });
    }
}

// 五。2回目に開いてもサンプルが増えない。同じ名前のファイルは作成しないため。
await ok('2回入れてもサンプルが増えない', `
    const was = state.notes.length;
    const r = await window.amber.welcome(state.root);
    if (!r || r.error || r.put !== 0) return '2回目の結果が異なります: ' + JSON.stringify(r);
    await reload({ quiet: true });
    return state.notes.length === was ? true : '増えました（' + was + ' → ' + state.notes.length + '）';`, true);

console.log('');
if (!bad.length) {
    console.log('初めて開いた人向けの処理は、すべて通りました。');
    ws.close();
    process.exit(0);
}
console.log(`${bad.length} 件が失敗しました。`);
for (const b of bad) {
    console.log('✗ ' + b.name);
    for (const w of b.why) console.log('   ' + w);
}
ws.close();
process.exit(1);
