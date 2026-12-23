#!/usr/bin/env node
/* 総当たり：**位置×操作の総当たり**。利用者が操作しうるものを、操作しうる場所のすべてで実行する。
 *
 *     scripts/walk.sh grid         # 試験のフォルダを作成し、デスクトップ版を起動し、このスクリプトを実行して、後片付けをする
 *     node scripts/grid.mjs        # ポート 9333 で起動済みのデスクトップ版に対して実行する
 *
 *     QUICK=1 …                    # 通常のノートの主な行だけを実行する（約10分の1）
 *     ONLY='Backspace|絵文字' …     # 項目の名前で絞り込む（正規表現）
 *     GRID_OUT=…                   # 報告を書き出すフォルダ（初期設定は $TMPDIR/amber-grid-out）
 *     STALL=300                    # 項目が進まない場合に、失敗として終わるまでの秒数（初期設定は 300 秒）
 *
 * **必要な理由。** 「行の端で正しく入力できるなら、行の途中でも正しく入力できる」とは限らない
 * （依頼 461 では、絵文字がノートの先頭に入った）。`walk.sh` は1つの操作を1つの場所で実行する。
 * このスクリプトは、**同じ操作を、行頭・行中・行末 × 文書の先頭・途中・末尾 × ブロックの種類のすべて**で実行する。
 *
 * 確認するのは、決まりが無くても失敗と分かるものと、決まりのあるもの（`PAPER.ja.md` 6章）の2種類である。
 *
 *   一。例外が発生しない・`console.error` が出力されない
 *   二。操作したあとも、表示画面の内容を Markdown に戻せる（`paperToMd` が null でない）
 *   三。**2回目の書き戻しで文字列が変わらない**（一度保存した形は安定している）
 *   四。**フォーカスが表示画面から外れない**（PAPER.ja.md 六章の基本方針 1。フォーカスが外れるのは不具合とする）
 *   五。**入力したものは caret の位置に入る**（文字・絵文字・貼り付けた文字）
 *   六。**行のどこで押下しても同じ結果になる**（行ごとの書式・Tab・チェックボックス）
 *   七。決まりのあるキー（Tab・Backspace・Enter・矢印…）は、決まりのとおりに動く
 *
 * 決まりの**無い**ところは失敗にしない。「見たまま」として報告に集め、本人に見せて確認する
 * （**正しい挙動が分からない場合は、自分で決めない**）。
 *
 * **ウィンドウへ送る文字列の中に、逆引用符と円記号を書かないこと**（`walk.mjs` の先頭の説明と同じ理由）。
 * アプリの中で動く部分は `grid-page.js` に分けてあり、そちらは通常の JS のファイルのため、この決まりは
 * 当てはまらない。このスクリプトから渡す文字列は `JSON.stringify` で囲んで `${}` に埋め込む。
 * 埋め込んだ文字列はそのまま渡るため、エスケープした改行も正しく渡る。
 */
import { readFileSync, writeFileSync, mkdirSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 9333;
const OUT = process.env.GRID_OUT || join(process.env.TMPDIR || '/tmp', 'amber-grid-out');
const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const QUICK = !!process.env.QUICK;
/// 入力したあと、書き戻しが終わるまで待つ時間（`readChanged` の 700ms + 保存）。
const WAIT = Number(process.env.WAIT || 950);
const q = JSON.stringify;

/* デスクトップ版との接続 */

const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = tabs.find((x) => x.type === 'page');
if (!page) {
    console.error(`デスクトップ版が見つかりません。ポート ${PORT} で起動しているか確認してください。`);
    process.exit(2);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((go, no) => { ws.onopen = go; ws.onerror = no; });

let id = 0;
const waits = new Map();
let noise = [];
ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); return; }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(m.params.type)) {
        noise.push('console: ' + m.params.args
            .map((a) => a.value ?? a.description ?? '?').join(' ').slice(0, 200));
    }
    if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        noise.push('例外: ' + String(d.exception?.description || d.text).split('\n')[0].slice(0, 200));
    }
};
/// デスクトップ版との接続が切れた場合は、応答を待っている問い合わせをすべて「デスクトップ版が終了しました」で返す。
/// 返さないと、node は応答を待ったまま何も報告せずに終了し（exit 13）、報告が書き出されないため。
let gone = false;
ws.onclose = async (ev) => {
    gone = true;
    // **どちらが接続を切ったかを記録する。** ウィンドウ（Electron）が終了したのか、接続だけが切れたのかを区別する。
    // Electron が動いていれば `/json` が応答する。
    let alive = 'デスクトップ版は終了しています（/json が応答しません）';
    try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
        alive = 'デスクトップ版は動いています: ' + list.map((t) => t.type + ':' + (t.url || '').slice(0, 60)).join(' / ');
    } catch { /* 終了している */ }
    console.log(`  ！ ${new Date().toISOString()} 接続が切れました（code ${ev && ev.code}）。${alive}`);
    for (const [, go] of waits) go({ error: { message: 'デスクトップ版が終了しました（Electron が異常終了したか、閉じられました）' } });
    waits.clear();
};
/// 1件の項目を始めるたびに呼び出し、進まない時間の計測を 0 に戻す。
let idle = 0;
let doing = '（開始前）';
function tick(name) { idle = 0; doing = name; }

/// 項目が STALL 秒進まない場合は、待っている問い合わせを失敗にし、報告を書き出して終わる。
/// 本体が OS の警告ダイアログを開くと、`Input` の応答が返らないためである。
const STALL = Number(process.env.STALL || 300);
let stalled = null;
// Mac のスリープを進まない時間に含めないため、時刻の差ではなくタイマーの回数で数える。
const guard = setInterval(() => {
    idle += 1;
    if (stalled || idle < STALL) return;
    const disk = statfsSync(here);
    const free = Math.round(disk.bavail * disk.bsize / 1e6);
    stalled = `${STALL} 秒進まないため中止しました（止まった項目: ${doing}・ディスクの空き ${free}MB）`;
    console.log('  ✗ ' + stalled);
    gone = true;
    for (const [, go] of waits) go({ error: { message: stalled } });
    waits.clear();
    // 失敗にしても報告まで進まない場合に備え、60秒後に終了する。
    setTimeout(() => process.exit(1), 60000).unref();
}, 1000);

const send = (method, params) => new Promise((go) => {
    if (gone) { go({ error: { message: stalled || 'デスクトップ版が終了しました' } }); return; }
    const n = ++id;
    waits.set(n, go);
    try { ws.send(JSON.stringify({ id: n, method, params })); } catch (e) { waits.delete(n); go({ error: { message: e.message } }); }
});
await send('Runtime.enable');
const sleep = (ms) => new Promise((go) => setTimeout(go, ms));

const QUIET = ['Autofill.enable', 'Request Autofill.setAddresses', 'net::ERR_FILE_NOT_FOUND'];

/// デスクトップ版の中でスクリプトを1つ実行する（`walk.mjs` と同じ形）。
async function run(src) {
    const r = await Promise.race([
        send('Runtime.evaluate', {
            expression: `(async () => { ${src} })()`,
            awaitPromise: true, returnByValue: true, userGesture: true,
        }),
        sleep(Number(process.env.PATIENCE || 8000)).then(() => 'まった'),
    ]);
    if (r === 'まった') return { bad: '応答が返ってきません（ダイアログが開いたままの可能性があります）' };
    if (r.error) return { bad: 'CDP: ' + r.error.message };
    const bad = r.result?.exceptionDetails;
    if (bad) return { bad: String(bad.exception?.description || bad.text).split('\n')[0].slice(0, 300) };
    return { value: r.result?.result?.value };
}
/// `return` を付けて実行し、値だけを取得する。失敗した場合は `{ bad }` を返す。
async function call(src) {
    const r = await run('return ' + src);
    if (r.bad) return { bad: r.bad };
    return r.value === undefined ? {} : r.value;
}

// 画面のファイルの読み込みが終わるまで待つ。読み込みの前に始めると、`reload` が見つからずに失敗するためである。
for (let i = 0; i < 120; i += 1) {
    const r = await send('Runtime.evaluate', {
        expression: "document.readyState === 'complete' && typeof reload === 'function'", returnByValue: true });
    if (r.result?.result?.value === true) break;
    await sleep(250);
}

// アプリの中で動く部分（grid-page.js）を読み込ませる。
{
    const src = readFileSync(join(here, 'grid-page.js'), 'utf8');
    const r = await send('Runtime.evaluate', { expression: src, returnByValue: true });
    if (r.result?.exceptionDetails) {
        console.error('grid-page.js を読み込ませることができません: ' + r.result.exceptionDetails.text);
        process.exit(2);
    }
}

/* キーボード（実際のキー入力として送る）
 *
 * `KeyboardEvent` を作成して送る方法では、**ブラウザの標準の動作**（段落の Enter・
 * 文字を消す Backspace・矢印）が発生しない。そのため、デスクトップ版のハンドラが処理しなかった場合は
 * 何も起きず、「ハンドラが処理しなかった」と「標準の動作が壊した」を区別できない。
 * CDP の `Input` から送れば、Chromium が実際のキー入力として扱うため、この方法で送る。
 */
const KEYS = {
    Enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
    Backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
    Delete: { key: 'Delete', code: 'Delete', vk: 46 },
    Tab: { key: 'Tab', code: 'Tab', vk: 9, text: '\t' },
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
    KeyZ: { key: 'z', code: 'KeyZ', vk: 90 },
    KeyA: { key: 'a', code: 'KeyA', vk: 65 },
};
async function press(name, mods = {}) {
    const k = KEYS[name];
    const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.meta ? 4 : 0) | (mods.shift ? 8 : 0);
    const base = { key: k.key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk, modifiers };
    const down = { ...base, type: 'rawKeyDown' };
    if (k.text && !mods.meta) { down.type = 'keyDown'; down.text = k.text; down.unmodifiedText = k.text; }
    let r = await send('Input.dispatchKeyEvent', down);
    if (r.error) throw new Error('キーを送信できません: ' + r.error.message);
    r = await send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
    if (r.error) throw new Error('キーを送信できません: ' + r.error.message);
}
/// 文字を入力する（IME で確定したときと同じ処理を通る）。
async function type(text) {
    const r = await send('Input.insertText', { text });
    if (r.error) throw new Error('文字を入力できません: ' + r.error.message);
}

/* 試験に使うノート
 *
 * ブロックの種類のすべてを、1本のノートに入れる。**対象の文字列は、1つのノードに1回だけ**出るようにする
 * （`seek` は最初に見つかったものを使うため）。`kind` は、`expect` が決まりを選ぶためのキーである。
 */
const NORMAL = [
    '# 見出し',
    '',
    '書式のない長い段落です。まん中に置けるくらいには長い。',
    '',
    '- ひとつ',
    '- ふたつ',
    '  - 入れ子',
    '- みっつ',
    '',
    '1. 一番',
    '2. 二番',
    '',
    '- [ ] やること',
    '- [x] やった',
    '',
    '> 引用の一行目',
    '> 引用の二行目',
    '',
    '> [!NOTE]',
    '> 注記の本文',
    '',
    '| 朝 | 夕 |',
    '| --- | --- |',
    '| 掃除 | 片づけ |',
    '| 洗濯 | 買い出し |',
    '',
    '上の段落。',
    '',
    '```rust',
    'fn main() {}',
    '```',
    '',
    '下の段落。',
    '',
    '　インデントた段落。',
    '',
    '最後の段落。',
].join('\n');

/// [名前, 対象の文字列, 種類]。
const NORMAL_TARGETS = [
    ['見出し（頭）', '見出し', 'h'],
    ['段落', '書式のない長い段落です。まん中に置けるくらいには長い。', 'p'],
    ['一覧の一つめ', 'ひとつ', 'li1'],
    ['一覧の途中', 'ふたつ', 'li'],
    ['入れ子', '入れ子', 'nest'],
    ['一覧の最後', 'みっつ', 'liN'],
    ['番号', '二番', 'ol'],
    ['セル', 'やること', 'task'],
    ['済んだセル', 'やった', 'done'],
    ['引用の一行目', '引用の一行目', 'q1'],
    ['引用の二行目', '引用の二行目', 'q2'],
    ['注記', '注記の本文', 'alert'],
    ['表のセル', '掃除', 'cell'],
    ['表の最後のセル', '買い出し', 'cellN'],
    ['枠の上の段落', '上の段落。', 'before'],
    ['枠の下の段落', '下の段落。', 'after'],
    ['インデント', '　インデントた段落。', 'pad'],
    ['末尾の段落', '最後の段落。', 'last'],
];
const QUICK_TARGETS = ['段落', '一覧の途中', 'セル', '表のセル', '枠の下の段落', '末尾の段落'];

const FIXTURES = [
    { name: 'ふつう', note: '総当たり.md', md: NORMAL,
      targets: QUICK ? NORMAL_TARGETS.filter((t) => QUICK_TARGETS.includes(t[0])) : NORMAL_TARGETS },
    { name: '一行だけ', note: '総当たり.md', md: 'たった一行のノート。',
      targets: [['その一行', 'たった一行のノート。', 'one']] },
    { name: '見出しだけ', note: '総当たり.md', md: '# タイトルだけ',
      targets: [['その見出し', 'タイトルだけ', 'h1only']] },
    { name: '枠にはさまれた', note: '総当たり.md',
      md: '```\nコード\n```\n\n真ん中の段落。\n\n```\nコード\n```',
      targets: [['真ん中の段落', '真ん中の段落。', 'between']] },
    { name: '空', note: '総当たり.md', md: '',
      targets: [['空の画面', '', 'empty']] },
    { name: '前書きなし', note: '前書きなし.md', md: '一行目の段落。\n\n二行目の段落。',
      targets: [['頭の段落', '一行目の段落。', 'p'], ['末尾の段落', '二行目の段落。', 'last']] },
];
if (QUICK) FIXTURES.splice(1);

const WHERES = ['head', 'mid', 'tail'];
const WHERE_JA = { head: '行頭', mid: '行中', tail: '行末' };

/* 操作 */

const mark = (name) => () => run('const r = __g.mark(' + q(name) + '); if (r && r.then) await r; return true;');
/// `focus: false` は、フォーカスが表示画面に残らなくても失敗にしない操作である。
const OPS = [
    ['Enter', () => press('Enter')],
    ['⇧Enter', () => press('Enter', { shift: true })],
    ['Backspace', () => press('Backspace')],
    ['Delete', () => press('Delete')],
    ['Tab', () => press('Tab')],
    ['⇧Tab', () => press('Tab', { shift: true })],
    ['↑', () => press('ArrowUp')],
    ['↓', () => press('ArrowDown')],
    ['←', () => press('ArrowLeft')],
    ['→', () => press('ArrowRight')],
    ['あ', () => type('あ')],
    ['あ→⌘Z', async () => { await type('あ'); await sleep(WAIT); await press('KeyZ', { meta: true }); }, { focus: false }],
    ['太字→あ', async () => { await mark('太字')(); await sleep(80); await type('あ'); }],
    ['斜体→あ', async () => { await mark('斜体')(); await sleep(80); await type('あ'); }],
    ['見出し', mark('見出し')],
    ['箇条書き', mark('箇条書き')],
    ['チェックリスト', mark('チェックリスト')],
    ['番号リスト', mark('番号リスト')],
    ['太字', mark('太字')],
    ['斜体', mark('斜体')],
    ['取り消し線', mark('取り消し線')],
    ['リンク', mark('リンク')],
    ['表', mark('表')],
    ['水平線', mark('水平線')],
    ['引用', mark('引用')],
    ['注記', () => run('await __g.markAnswering(' + q('注記') + '); return true;')],
    ['絵文字', () => run('await __g.face(' + q('😀') + '); return true;')],
    ['文字を貼る', () => run('__g.paste(' + q('貼った文字') + '); return true;')],
    ['HTMLを貼る', () => run('__g.paste(' + q('貼った見出し') + ', '
        + q('<h3>貼った見出し</h3><ul><li>貼った項目</li></ul>') + '); return true;')],
    ['セルを押す', () => run('const r = __g.tick(); if (r && r.bad) throw new Error(r.bad); return true;'),
        { kinds: ['task', 'done'], focus: false }],
];
/// **行のどこで押下しても同じ結果**になるべき操作。
const SAME_ANYWHERE = new Set(['見出し', '箇条書き', 'チェックリスト', '番号リスト', '引用',
    'リンク', '表', '水平線', '注記', 'Tab', '⇧Tab', 'セルを押す', '太字', '斜体', '取り消し線']);

/* 選択してから操作する */

const SELS = [
    ['段落の一部', '長い段落', null],
    ['行をまたぐ', 'ひとつ', 'ふたつ'],
    ['かたまりをまたぐ', '書式のない', 'ひとつ'],
    ['見出しを含む', '見出し', '書式のない'],
    ['セルをまたぐ', '掃除', '買い出し'],
    ['表の外から中へ', '注記の本文', '掃除'],
    ['枠を含む', '上の段落', '下の段落'],
    ['ぜんぶ', '*', null],
];
const SEL_OPS = ['太字', '斜体', '取り消し線', '見出し', '箇条書き', 'チェックリスト', '引用',
    'Backspace', 'Delete', 'あ', 'Enter', '文字を貼る', '絵文字'];

/* コード画面 */

const CODE_OPS = ['見出し', '箇条書き', 'チェックリスト', '番号リスト', '太字', '斜体', '取り消し線',
    'リンク', '表', '水平線', '引用'];
const CODE_WRAP = new Set(['太字', '斜体', '取り消し線']);
const CODE_PUT = { 'リンク': '[](https://)', '表': '| 見出し | 見出し |', '水平線': '---' };

/* 判断 */

const same = (a, b) => String(a).replace(/\n+$/, '') === String(b).replace(/\n+$/, '');
const show = (s) => (s === null || s === undefined ? String(s) : JSON.stringify(String(s)).replace(/\\n/g, '⏎'));
const mdLine = (md, text) => String(md).split('\n').find((l) => l.includes(text)) ?? null;
const indentOf = (l) => (l === null ? -1 : l.length - l.trimStart().length);
const tableShape = (md) => String(md).split('\n').filter((l) => l.trim().startsWith('|'))
    .map((l) => l.split('|').length - 2).join('/');

/// 2つの文字列の、変わった部分だけを返す（前後の同じ行は除く）。
function diff(a, b) {
    // 末尾の改行の数は比較しない（`sameNote` と同じ考え方）。比較すると、差分が末尾まで広がるため。
    const x = String(a).replace(/\n+$/, '').split('\n');
    const y = String(b).replace(/\n+$/, '').split('\n');
    let i = 0;
    while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
    let j = 0;
    while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j += 1;
    const from = x.slice(i, x.length - j);
    const to = y.slice(i, y.length - j);
    return { at: i, from, to, text: `${i + 1} 行目: ${show(from.join('\n'))} → ${show(to.join('\n'))}` };
}

/// 決まりのとおりかを判断する。`true` は合格、文字列は失敗の理由、`undefined` は決まりが無い（見たまま）ことを表す。
function expect(c) {
    const x = expectContext(c);
    for (const judge of [expectTyping, expectDelete, expectEnter, expectButtons, expectInsert]) {
        const r = judge(x);
        if (r !== undefined) return r;
    }
    return undefined;
}

/// expect の判断に使う値と、判断を組み立てる関数をまとめて返す。
function expectContext(c) {
    const { op, kind, where, before, st } = c;
    const md = st.md;
    const unchanged = same(md, before.md);
    const bt = before.lineText ?? '';
    const lt = st.lineText;
    const pos = before.pos;
    const text = c.text;
    const PARA = ['p', 'before', 'after', 'pad', 'last', 'one', 'between', 'q1', 'q2', 'alert'];
    const LIST = ['li1', 'li', 'nest', 'liN', 'ol', 'task', 'done'];
    const CELL = ['cell', 'cellN'];
    const ins = (s) => {
        if (lt === null) return `入力したあと、対象の行が画面から消えました（${show(bt)}）`;
        const want = bt.slice(0, pos) + s + bt.slice(pos);
        if (lt === want) return true;
        const at = lt.indexOf(s);
        if (at < 0) return `「${s}」が入っていません: ${show(bt)} → ${show(lt)}`;
        return `「${s}」が caret のところに入っていません（${pos} 文字目のはずが ${at} 文字目）: ${show(lt)}`;
    };
    const stay = (why) => (unchanged ? true : `${why}のに文字が変わりました: ${diff(before.md, md).text}`);
    const line = (want) => {
        // インデントの行は、`　` を外した文字列で探す（項目になるとインデントが消えるため）。
        const got = mdLine(md, text.replace(/^\u3000+/, ''));
        return got === want ? true : `その行は ${show(want)} になるべきですが、${show(got)} です`;
    };
    /// リストの行を操作したとき、**ほかの項目の文字列が1つも消えていない**ことを確認する。
    const keepList = (r) => {
        if (r !== true) return r;
        for (const t of ['ひとつ', 'ふたつ', '入れ子', 'みっつ', '一番', '二番', 'やること', 'やった']) {
            if (before.md.includes(t) && !md.includes(t)) return `「${t}」が消えました: ${diff(before.md, md).text}`;
        }
        return true;
    };
    const dent = (delta) => {
        const was = indentOf(mdLine(before.md, text));
        const now = indentOf(mdLine(md, text));
        if (now === -1) return 'その行が Markdown から消えました';
        return now === was + delta ? true : `インデントが ${was} → ${now} です（期待する値は ${was + delta}）`;
    };
    /// 文字列 `want` が保存された文字に含まれるかを確認する。
    const has = (want, why) => (md.includes(want) ? true : `${why}べきですが: ${diff(before.md, md).text}`);
    /// 一覧の項目の途中で Enter・⇧Enter を押下したときの決まり（PAPER.ja.md 六章の庚の B-6・B-7・C-1）。
    const listEnter = () => {
        // 入れ子を持つ項目の末尾では、空の項目ができ、入れ子は空の項目の下へ移る（本人が決めた・C-1）。
        if (kind === 'li' && where === 'tail') return has('- ふたつ\n- \n  - 入れ子', '入れ子は新しい空の項目の下へ移る');
        if (where !== 'mid') return stay('項目の端で Enter を押下した');
        // caret の位置で項目を2つに分ける。チェック済みの項目を分けた場合、後ろはチェックの無い項目になる。
        const k = pos - bt.indexOf(text);
        const head = { li1: '- ', li: '- ', liN: '- ', nest: '  - ', ol: '2. ', task: '- [ ] ', done: '- [x] ' }[kind];
        const tail = kind === 'done' ? '- [ ] ' : head;
        return has(head + text.slice(0, k) + '\n' + tail + text.slice(k), '項目が caret の位置で2つに分かれる');
    };
    /// 引用・注記の中で Enter・⇧Enter を押下したときの決まり（乙・丙・B-7）。
    const quoteEnterRule = () => {
        // 引用・注記の途中では改行する（本人が決めた決まり）。対象の文字列の中で行を分ける。
        const k = pos - bt.indexOf(text);
        if (where === 'mid') {
            return md.includes('> ' + text.slice(0, k) + '\n> ' + text.slice(k)) ? true
                : `改行になるべきですが: ${diff(before.md, md).text}`;
        }
        // 行の端の場合。行と行のあいだなら空の `>` の行が1つ入る。引用の最初と最後なら変わらない。
        if ((kind === 'q1' && where === 'tail') || (kind === 'q2' && where === 'head')) {
            return md.includes('> 引用の一行目\n>\n> 引用の二行目') ? true
                : `行のあいだに空の行が入るべきですが: ${diff(before.md, md).text}`;
        }
        return stay('引用の最初か最後で Enter を押下した');
    };
    return { op, kind, where, before, st, md, unchanged, bt, lt, pos, text, PARA, LIST, CELL, ins, stay, line, keepList, dent, has, listEnter, quoteEnterRule };
}

/// 文字の入力・書式のあとの入力・取り消し・矢印・Tab の決まり。
function expectTyping(x) {
    const { op, kind, where, before, st, md, unchanged, bt, lt, pos, text, PARA, LIST, CELL, ins, stay, line, keepList, dent, has, listEnter, quoteEnterRule } = x;
    switch (op) {
        case 'あ': return ins('あ');
        case '絵文字': return ins('😀');
        case '文字を貼る': return ins('貼った文字');
        case '太字→あ': case '斜体→あ': {
            const r = ins('あ');
            if (r !== true) return r;
            if (kind === 'h' || kind === 'h1only') return true;   // 見出しには書式を付けない（PAPER.ja.md の丙）
            const m = op.startsWith('太') ? '**あ**' : '*あ*';
            return md.includes(m) ? true : `文字は入りましたが書式が付いていません（${m} がありません）`;
        }
        case 'あ→⌘Z': return unchanged ? true : '一つ戻しても元の文字に戻りません: ' + diff(before.md, md).text;
        case '↑': case '↓': case '←': case '→': {
            if (!unchanged) return '矢印で文字が変わりました: ' + diff(before.md, md).text;
            const back = op === '↑' || op === '←';
            if (kind === 'after' && back && where === 'head') {
                return st.block < before.block ? true : 'コードブロックの下の行頭で押下しても、コードブロックを越えません';
            }
            if (kind === 'before' && !back && where === 'tail') {
                return st.block > before.block ? true : 'コードブロックの上の行末で押下しても、コードブロックを越えません';
            }
            if (kind === 'between' && back && where === 'head') {
                return st.block < before.block ? true : 'コードブロックで始まるノートで、上へ移動できません';
            }
            if (kind === 'between' && !back && where === 'tail') {
                return st.block > before.block ? true : 'コードブロックで終わるノートで、下へ移動できません';
            }
            return true;
        }
        case 'Tab': {
            if (kind === 'h' || kind === 'h1only') return stay('見出しで Tab を押した');
            if (kind === 'cell') return stay('セルで Tab を押した（次のセルへ）');
            if (kind === 'cellN') return md.includes('| 　 | 　 |') ? true : '最後のセルで Tab を押しても、行が増えません';
            if (kind === 'li1' || kind === 'nest' || kind === 'task') return stay('上に項目が無い');
            if (LIST.includes(kind)) return dent(2);
            if (kind === 'empty') return lt === '　' ? true : `空の画面で Tab を押したら ${show(lt)}`;
            if (lt === null) return '対象の行が画面から消えました';
            return lt === '　' + bt ? true : `インデントが付いていません: ${show(bt)} → ${show(lt)}`;
        }
        case '⇧Tab': {
            if (kind === 'nest') return dent(-2);
            if (kind === 'pad') return lt === bt.slice(1) ? true : `インデントが外れていません: ${show(lt)}`;
            return stay('外すインデントが無い');
        }
        default: return undefined;
    }
}

/// Backspace と Delete の決まり。
function expectDelete(x) {
    const { op, kind, where, before, st, md, unchanged, bt, lt, pos, text, PARA, LIST, CELL, ins, stay, line, keepList, dent, has, listEnter, quoteEnterRule } = x;
    switch (op) {
        case 'Backspace': {
            if (where !== 'head') {
                if (pos === 0) return stay('消す文字が無い');
                const want = bt.slice(0, pos - 1) + bt.slice(pos);
                return lt === want ? true : `1文字消えるべきですが: ${show(bt)} → ${show(lt)}`;
            }
            switch (kind) {
                case 'h': case 'h1only': return line(text);
                case 'nest': return dent(-2);
                case 'li1': case 'li': case 'liN': case 'ol': case 'task': case 'done': {
                    const r = line(text);
                    if (r !== true) return r;
                    for (const t of ['ひとつ', 'ふたつ', '入れ子', 'みっつ', '一番', '二番', 'やること', 'やった']) {
                        if (before.md.includes(t) && !md.includes(t)) return `記号を外したら「${t}」が消えました`;
                    }
                    return true;
                }
                case 'q1': return md.includes('引用の一行目\n\n> 引用の二行目') ? true
                    : `1行目だけが引用から外れるべきですが: ${show(mdLine(md, '引用') )}`;
                case 'q2': return md.includes('引用の一行目引用の二行目') ? true
                    : `途中の行は前の行とつながるべきですが: ${diff(before.md, md).text}`;
                case 'alert': return line(text) === true && !md.includes('[!NOTE]') ? true
                    : `注記から外れるべきですが: ${diff(before.md, md).text}`;
                case 'after': return stay('コードブロックのすぐ下の行頭で Backspace を押下した');
                // 表のすぐ下の行頭では、文字列を変えずに caret を表の最後のセルへ移す（依頼 746）。
                case 'before': return stay('表のすぐ下の行頭で Backspace を押下した');
                case 'one': case 'empty': case 'h': return stay('消すものが無い');
                // セルの行頭と、コードブロックに挟まれた段落の行頭では、何も起きない（B-12）。
                case 'cell': case 'cellN': return stay('セルの行頭で Backspace を押下した');
                case 'between': return stay('コードブロックのすぐ下の行頭で Backspace を押下した');
                case 'p': case 'last': case 'pad': {
                    // 前のブロックの末尾の行とつながる（標準の動作）。前のブロックが無い場合は何も起きない。
                    const prev = before.blocks.slice(0, before.block).filter((b) => b).pop();
                    if (prev === undefined) return stay('前の行が無い');
                    const tail = String(prev).split('\n').pop();
                    return md.includes(tail + bt) ? true : `前の行とつながるべきですが: ${diff(before.md, md).text}`;
                }
                default: return undefined;
            }
        }
        case 'Delete': {
            if (where === 'tail') {
                // 次の行が記号付きの行の場合は、何も起きない（本人が決めた決まり）。
                if (['before', 'last', 'one', 'empty', 'between', 'h1only'].includes(kind)) return stay('行末で Delete を押下した');
                if (LIST.includes(kind) || CELL.includes(kind)) return stay('項目・セルの終わりで Delete を押下した');
                if (['p', 'q2', 'alert', 'after', 'pad'].includes(kind)) {
                    // 次のブロックが書式の無い段落の場合はつながる。それ以外の場合は何も起きない。
                    const nextBlock = before.blocks.slice(before.block + 1).find((b) => b !== null && b !== '');
                    const plain = nextBlock !== undefined && !/^(#|-|\d+\.|>|\||`|!\[|\s{2,})/.test(nextBlock);
                    if (!plain) return stay('次が記号付きの行なので、何も起きない');
                    return md.includes(bt + nextBlock.split('\n')[0]) ? true : `次の段落とつながるべきですが: ${diff(before.md, md).text}`;
                }
                if (kind === 'h') return md.includes('# 見出し書式のない') ? true : `次の段落とつながるべきですが: ${diff(before.md, md).text}`;
                if (kind === 'q1') return md.includes('引用の一行目引用の二行目') ? true : `同じ引用の次の行とつながるべきですが: ${diff(before.md, md).text}`;
                return undefined;
            }
            const want = bt.slice(0, pos) + bt.slice(pos + 1);
            return lt === want ? true : `1文字消えるべきですが: ${show(bt)} → ${show(lt)}`;
        }
        default: return undefined;
    }
}

/// Enter と ⇧Enter の決まり。
function expectEnter(x) {
    const { op, kind, where, before, st, md, unchanged, bt, lt, pos, text, PARA, LIST, CELL, ins, stay, line, keepList, dent, has, listEnter, quoteEnterRule } = x;
    switch (op) {
        case 'Enter': {
            if (kind === 'h' || kind === 'h1only') {
                if (where !== 'mid') return stay('見出しの端で Enter を押下した');
                const a = bt.slice(0, pos);
                const b = bt.slice(pos);
                return md.includes('# ' + a + '\n\n' + b) ? true
                    : `前は見出し・後ろは段落になるべきですが: ${diff(before.md, md).text}`;
            }
            if (kind === 'cell') return stay('セルで Enter を押下した（下のセルへ移る）');
            if (kind === 'cellN') return md.includes('| 　 | 　 |') ? true : '最後の行のセルで Enter を押下しても、行が増えません';
            if (['p', 'last', 'one', 'between', 'before', 'after'].includes(kind)) {
                if (where !== 'mid') return stay('段落の端で Enter を押下した');
                return md.includes(bt.slice(0, pos) + '\n\n' + bt.slice(pos)) ? true
                    : `段落が2つに分かれるべきですが: ${diff(before.md, md).text}`;
            }
            // 行の端では空の項目が画面に表示されるだけで、文字列は変わらない（本人が決めた決まり）。
            if (LIST.includes(kind)) return listEnter();
            if (kind === 'q1' || kind === 'q2' || kind === 'alert') return quoteEnterRule();
            if (kind === 'pad') {
                // インデントした段落の途中と末尾では、次の段落にも同じインデントを付ける（依頼 779・786・C-2）。
                // 末尾では、全角空白だけの段落が1行として保存される（本人が了承した）。
                // 先頭では、文字を入力するまでファイルは変わらない（B-6）。
                if (where === 'head') return stay('インデントした段落の先頭で Enter を押下した');
                if (where === 'tail') return has(bt + '\n\n　\n', '次の段落にも同じインデントが付く');
                return has(bt.slice(0, pos) + '\n\n　' + bt.slice(pos), '後ろの段落にも同じインデントが付く');
            }
            if (kind === 'empty') return stay('空の画面で Enter を押下した');
            return undefined;
        }
        case '⇧Enter': {
            if (CELL.includes(kind)) return stay('セルで ⇧Enter を押下した');
            if (kind === 'h' || kind === 'h1only') {
                if (where !== 'mid') return stay('見出しの端で ⇧Enter を押下した');
                return md.includes('# ' + bt.slice(0, pos) + '\n\n' + bt.slice(pos)) ? true
                    : `見出しでは Enter と同じ結果になるべきですが: ${diff(before.md, md).text}`;
            }
            if (['p', 'last', 'one', 'between', 'before', 'after', 'pad'].includes(kind)) {
                if (where !== 'mid') return stay('段落の端で ⇧Enter を押下した');
                return md.includes(bt.slice(0, pos) + '\n' + bt.slice(pos)) ? true
                    : `段落の中の改行になるべきですが: ${diff(before.md, md).text}`;
            }
            // 一覧と引用・注記では、Enter と同じ結果になる（B-7）。
            if (LIST.includes(kind)) return listEnter();
            if (kind === 'q1' || kind === 'q2' || kind === 'alert') return quoteEnterRule();
            if (kind === 'empty') return stay('空の画面で ⇧Enter を押下した');
            return undefined;
        }
        default: return undefined;
    }
}

/// 見出し・リスト・引用のボタンの決まり。
function expectButtons(x) {
    const { op, kind, where, before, st, md, unchanged, bt, lt, pos, text, PARA, LIST, CELL, ins, stay, line, keepList, dent, has, listEnter, quoteEnterRule } = x;
    switch (op) {
        case '見出し': {
            if (kind === 'empty') return stay('空の画面では、文字を打つまで書かない');
            if (kind === 'pad') return line('# ' + bt.slice(1));
            if (['p', 'before', 'after', 'last', 'one', 'between'].includes(kind)) return line('# ' + bt);
            if (kind === 'h' || kind === 'h1only') return line('## ' + text);
            // 項目は記号を外して見出しになり、一覧はそこで分かれる。チェックの状態は残らない（B-8）。
            if (kind === 'li') return keepList(has('# ふたつ\n\n- 入れ子', '入れ子は下の項目の先頭に並ぶ'));
            if (LIST.includes(kind)) return keepList(line('# ' + text));
            // 引用・注記の中の行は、その1行だけが引用の中で見出しになる（依頼 776・A-5・A-18）。
            if (kind === 'q1') return has('> # 引用の一行目\n> 引用の二行目', '1行目だけが見出しになる');
            if (kind === 'q2') return has('> 引用の一行目\n> # 引用の二行目', '2行目だけが見出しになる');
            if (kind === 'alert') return line('> # ' + text);
            if (CELL.includes(kind)) return stay('表のセルでは何もしない');
            return undefined;
        }
        case '箇条書き': {
            if (kind === 'empty') return stay('空の画面では、文字を打つまで書かない');
            if (kind === 'pad') return line('- ' + bt.slice(1));
            if (['p', 'before', 'after', 'last', 'one', 'between'].includes(kind)) return line('- ' + bt);
            if (kind === 'h') return line('- ' + text);
            if (['li1', 'li', 'liN', 'task', 'done'].includes(kind)) return keepList(line(text));
            if (kind === 'nest') return keepList(line(text));
            if (kind === 'ol') return keepList(line('- ' + text));       // 種類を替える（本人が決めた）
            if (CELL.includes(kind)) return stay('表のセルでは何もしない');
            if (kind === 'h1only') return line('- ' + text);
            // 引用・注記の中の行は、その1行だけが引用の中の項目になる（依頼 776・C-7・B-9）。
            // 項目のすぐ下の段落の前には、空の `>` の行を入れる（依頼 778・C-9）。
            if (kind === 'q1') return has('> - 引用の一行目\n>\n> 引用の二行目', '1行目が引用の中の項目になる');
            if (kind === 'q2') return has('> 引用の一行目\n> - 引用の二行目', '2行目が引用の中の項目になる');
            if (kind === 'alert') return line('> - ' + text);
            return undefined;
        }
        case '番号リスト': {
            if (kind === 'empty') return stay('空の画面では、文字を打つまで書かない');
            if (kind === 'pad') return line('1. ' + bt.slice(1));
            if (['p', 'before', 'after', 'last', 'one', 'between'].includes(kind)) return line('1. ' + bt);
            if (kind === 'h') return line('1. ' + text);
            if (kind === 'ol') return keepList(line(text));
            if (['li1', 'li', 'liN'].includes(kind)) return keepList(line('1. ' + text));   // 種類を替える
            if (kind === 'nest') return keepList(line('  1. ' + text));
            if (kind === 'task') return keepList(line('1. [ ] ' + text));
            if (kind === 'done') return keepList(line('1. [x] ' + text));
            if (CELL.includes(kind)) return stay('表のセルでは何もしない');
            if (kind === 'h1only') return line('1. ' + text);
            // 引用・注記の中の行は、その1行だけが番号の項目になる。行の順番は変わらない（依頼 776・A-6・B-10）。
            if (kind === 'q1') return has('> 1. 引用の一行目\n>\n> 引用の二行目', '1行目が引用の中の番号の項目になる');
            if (kind === 'q2') return has('> 引用の一行目\n> 1. 引用の二行目', '2行目が引用の中の番号の項目になる');
            if (kind === 'alert') return line('> 1. ' + text);
            return undefined;
        }
        case 'チェックリスト': {
            // **caret のある1行だけを変える**（本人が決めた決まり）。
            if (kind === 'empty') return stay('空の画面では、文字を打つまで書かない');
            if (['p', 'before', 'after', 'last', 'one', 'between'].includes(kind)) return line('- [ ] ' + bt);
            if (kind === 'pad') return line('- [ ] ' + bt.slice(1));
            if (kind === 'h' || kind === 'h1only') return line('- [ ] ' + text);
            if (kind === 'li1' || kind === 'li' || kind === 'liN') return line('- [ ] ' + text);
            if (kind === 'nest') return line('  - [ ] ' + text);
            if (kind === 'ol') return line('2. [ ] ' + text);
            if (kind === 'task' || kind === 'done') return line('- ' + text);
            if (kind === 'q1') return has('- [ ] 引用の一行目\n\n> 引用の二行目', '1行目だけが引用から外れてチェック項目になる');
            // 2行目で押下した場合は、2行目だけが引用の外へ出る（依頼 776・A-7）。
            if (kind === 'q2') return has('> 引用の一行目\n\n- [ ] 引用の二行目', '2行目だけが引用から外れてチェック項目になる');
            if (kind === 'alert') return line('- [ ] ' + text) === true && !md.includes('[!NOTE]') ? true : `注記から外れてチェックリストになるべきですが: ${diff(before.md, md).text}`;
            if (CELL.includes(kind)) return stay('表のセルでは何もしない');
            return undefined;
        }
        case '引用': {
            if (['p', 'before', 'after', 'last', 'one', 'between', 'pad'].includes(kind)) return line('> ' + bt);
            if (LIST.includes(kind)) return keepList(line('> ' + text));   // 段落にしてから引用にする（本人が決めた決まり）
            if (kind === 'q1' || kind === 'q2') {
                return mdLine(md, '引用の一行目') === '引用の一行目' ? true
                    : `引用の中で押下したら引用が外れるべきですが: ${diff(before.md, md).text}`;
            }
            // 見出しは解除されて、引用の段落になる（B-4）。
            if (kind === 'h' || kind === 'h1only') return line('> ' + text);
            // 注記の中で押下すると、注記を外して普通の段落にする（依頼 771・本人が決めた・C-6）。
            if (kind === 'alert') return line(text) === true && !md.includes('[!NOTE]') ? true
                : `注記が外れて普通の段落になるべきですが: ${diff(before.md, md).text}`;
            if (CELL.includes(kind)) return stay('表のセルでは何もしない');
            if (kind === 'empty') return stay('空の画面では、文字を打つまで書かない');
            return undefined;
        }
        default: return undefined;
    }
}

/// 書式・リンク・表・HTML の貼り付け・セルの押下の決まり。
function expectInsert(x) {
    const { op, kind, where, before, st, md, unchanged, bt, lt, pos, text, PARA, LIST, CELL, ins, stay, line, keepList, dent, has, listEnter, quoteEnterRule } = x;
    switch (op) {
        case '太字': case '斜体': case '取り消し線': return stay('選択せずに書式を押下した');
        case 'リンク': case '表': case '水平線': case '注記': {
            const put = { 'リンク': '[リンクの文字](https://)', '表': '| 見出し | 見出し |', '水平線': '---', '注記': '> [!NOTE]' }[op];
            if (kind === 'empty') return md.includes(put) ? true : `${op}が入っていません`;
            const block = before.blocks[before.block];
            if (block === undefined || block === null) return undefined;
            return md.includes(block + '\n\n' + put) ? true
                : `そのブロックの次に ${show(put)} が入るべきですが: ${diff(before.md, md).text}`;
        }
        case 'HTMLを貼る': {
            // セルには文字だけを入れ、項目にも文字だけを入れる（改行ごとに項目にする）。本人が決めた決まり。
            if (CELL.includes(kind)) {
                if (!md.includes('貼った見出し') || md.includes('### ') || !md.includes('貼った見出し')) return `セルには文字だけが入るべきですが: ${diff(before.md, md).text}`;
                return tableShape(md) === tableShape(before.md) ? true : `表の形が変わりました（${tableShape(before.md)} → ${tableShape(md)}）`;
            }
            if (LIST.includes(kind)) {
                return md.includes('貼った見出し') && !md.includes('### ') && !md.includes('貼った項目') ? true
                    : `項目には文字だけが入るべきですが: ${diff(before.md, md).text}`;
            }
            if (!md.includes('### 貼った見出し') || !md.includes('- 貼った項目')) return `貼り付けた内容が入っていません: ${diff(before.md, md).text}`;
            // caret の位置でブロックを分け、貼り付けたブロックをその間に入れる。行頭なら前に、行末なら後ろに入る（B-5）。
            const P = '### 貼った見出し\n\n- 貼った項目';
            if (['p', 'before', 'after', 'last', 'one', 'between', 'pad'].includes(kind)) {
                if (where === 'head') return has(P + '\n\n' + bt, '貼り付けた内容は段落の前に入る');
                if (where === 'tail') return has(bt + '\n\n' + P, '貼り付けた内容は段落の後ろに入る');
                return has(bt.slice(0, pos) + '\n\n' + P + '\n\n' + bt.slice(pos), '段落を caret の位置で分けて、その間に入る');
            }
            if (kind === 'h' || kind === 'h1only') {
                if (where === 'head') return has(P + '\n\n# ' + text, '貼り付けた内容は見出しの前に入る');
                if (where === 'tail') return has('# ' + text + '\n\n' + P, '貼り付けた内容は見出しの後ろに入る');
                // 見出しの途中に貼り付けると、後ろの文字は段落になる（依頼 780・本人が決めた・C-8）。
                const k = pos - bt.indexOf(text);
                return has('# ' + text.slice(0, k) + '\n\n' + P + '\n\n' + text.slice(k), '見出しの後ろの文字は段落になる');
            }
            if (kind === 'q1' || kind === 'q2' || kind === 'alert') {
                // 引用・注記の中では、引用・注記の中に入る。項目のすぐ下の段落の前には空の `>` の行を入れる（依頼 778・C-9）。
                const next = md.slice(md.indexOf('- 貼った項目')).split('\n')[1];
                if (!md.includes('> ### 貼った見出し')) return `引用・注記の中に入るべきですが: ${diff(before.md, md).text}`;
                return next === undefined || next === '>' || next === '' || !next.startsWith('>') ? true
                    : `項目のすぐ下の行の前に、空の > の行が入るべきですが: ${diff(before.md, md).text}`;
            }
            if (kind === 'empty') return true;
            return undefined;
        }
        case 'セルを押す': {
            if (kind === 'task') return line('- [x] やること');
            if (kind === 'done') return line('- [ ] やった');
            return undefined;
        }
        default: return undefined;
    }
}


/// 範囲を選択してから操作したときの決まりのとおりかを判断する（`expect` と同じ戻り値）。
///
/// 決まりは PAPER.ja.md 六章の丙と庚（B-9〜B-14・C-3〜C-6・依頼 770・771・775・777）である。
/// 保存された文字の全体ではなく、決まりで決まる部分の文字列を確認する。
function expectSel(label, op, before, md) {
    const x = expectSelContext(label, op, before, md);
    for (const judge of [selDress, selBlocks, selTyped]) {
        const r = judge(x);
        if (r !== undefined) return r;
    }
    return undefined;
}

/// expectSel の判断に使う値と関数をまとめて返す。
function expectSelContext(label, op, before, md) {
    const body = md.slice(bodyStart(md));
    const want = (parts, why) => {
        for (const p of parts) if (!md.includes(p)) return `${why}べきですが（${show(p)} がありません）: ${diff(before.md, md).text}`;
        return true;
    };
    const none = (parts, why) => {
        for (const p of parts) if (md.includes(p)) return `${why}べきですが（${show(p)} が残っています）: ${diff(before.md, md).text}`;
        return true;
    };
    const both = (a, b) => (a !== true ? a : b);
    const stay = (why) => (same(md, before.md) ? true : `${why}のに文字が変わりました: ${diff(before.md, md).text}`);
    const TABLE = '| 朝 | 夕 |\n| --- | --- |\n| 掃除 | 片づけ |\n| 洗濯 | 買い出し |';
    const FENCE = '```rust\nfn main() {}\n```';
    const LONG = '書式のない長い段落です。まん中に置けるくらいには長い。';
    const DRESS = { '太字': '**', '斜体': '*', '取り消し線': '~~' };
    // 選択した範囲を削除して、入力した文字（なければ空）を入れたときに残る文字列（B-12・B-13・C-5）。
    const typed = { 'あ': 'あ', '文字を貼る': '貼った文字', '絵文字': '😀', 'Backspace': '', 'Delete': '', 'Enter': '' }[op];
    return { label, op, before, md, body, want, none, both, stay, TABLE, FENCE, LONG, DRESS, typed };
}

/// 範囲を選択して太字・斜体・取り消し線を押下したときの決まり。
function selDress(x) {
    const { label, op, before, md, body, want, none, both, stay, TABLE, FENCE, LONG, DRESS, typed } = x;
    if (DRESS[op]) {
        const m = DRESS[op];
        // ブロックごと・項目ごと・セルごとに記号を閉じる。太字だけは、見出しと表の見出しの行を対象から外す（B-14）。
        switch (label) {
            case '段落の一部': case 'セルをまたぐ': case '行をまたぐ': return true;   // 選択の処理のあとの確認で見ている
            case 'かたまりをまたぐ': return want([m + LONG + m + '\n\n- ' + m + 'ひとつ' + m], 'ブロックごとに記号を閉じる');
            case '見出しを含む':
                // 選択した文字だけに付ける（依頼 777・A-9）。
                if (op === '太字') return want(['# 見出し\n\n**書式のない**長い段落です。'], '見出しを外し、選択した文字だけを太字にする');
                return want(['# ' + m + '見出し' + m + '\n\n' + m + '書式のない' + m + '長い段落です。'], '見出しと段落の選択した文字に付ける');
            case '表の外から中へ':
                return want(['> ' + m + '注記の本文' + m,
                    op === '太字' ? '| 朝 | 夕 |' : '| ' + m + '朝' + m + ' | ' + m + '夕' + m + ' |',
                    '| ' + m + '掃除' + m + ' | 片づけ |'], 'ブロックとセルごとに記号を閉じる');
            case '枠を含む': return want([m + '上の段落。' + m, m + '下の段落' + m + '。', FENCE], 'コードブロックの前後の段落に付ける');
            case 'ぜんぶ':
                return want([op === '太字' ? '# 見出し\n' : '# ' + m + '見出し' + m, m + LONG + m, '- ' + m + 'ひとつ' + m, FENCE],
                    'ブロックごとに記号を閉じる');
            default: return undefined;
        }
    }
    return undefined;
}

/// 範囲を選択して見出し・箇条書き・チェックリスト・引用を押下したときの決まり。
function selBlocks(x) {
    const { label, op, before, md, body, want, none, both, stay, TABLE, FENCE, LONG, DRESS, typed } = x;
    if (op === '見出し') {
        switch (label) {
            case '段落の一部': return want(['# ' + LONG], '段落が見出しになる');
            // 複数の行を選択した場合は、選択したすべての行が同じ深さの見出しになる（依頼 775・A-11）。
            case '行をまたぐ': return want(['# ひとつ\n\n# ふたつ\n\n- 入れ子\n- みっつ'], '両方の項目が見出しになる');
            case 'かたまりをまたぐ': return want(['# ' + LONG + '\n\n# ひとつ\n\n- ふたつ'], '段落と項目が見出しになる');
            case '見出しを含む': return want(['## 見出し\n\n## ' + LONG], '見出しと段落が同じ深さの見出しになる');
            case 'セルをまたぐ': return stay('表のセルでは何もしない');
            // 表の外から中への選択では、表は変えず、表の外の行だけに適用する（依頼 775・A-1）。
            case '表の外から中へ': return both(want(['> # 注記の本文', TABLE], '注記の行だけが見出しになり、表は変わらない'),
                none(['朝夕', '> 朝'], '表のセルの文字は段落に出ない'));
            case '枠を含む': return want(['# 上の段落。', FENCE, '# 下の段落。'], 'コードブロックの前後の段落が見出しになる');
            case 'ぜんぶ': return both(want(['## 見出し', '## ' + LONG, '## ふたつ', '## 一番', '## やった',
                '> ## 引用の一行目\n> ## 引用の二行目', '> ## 注記の本文', TABLE, '## 上の段落。', FENCE, '## 最後の段落。'],
            'すべての行が同じ深さの見出しになる（A-4）'), none(['- ひとつ', '- ふたつ'], 'すべての項目が見出しになる'));
            default: return undefined;
        }
    }
    if (op === '箇条書き') {
        switch (label) {
            // 段落を選択した場合、下に一覧があれば、その一覧の続きになる（B-9）。
            case '段落の一部': return want(['- ' + LONG + '\n- ひとつ'], '段落が下の一覧の続きの項目になる');
            // 一覧の2項目を選択した場合は、両方の記号が外れる（B-9）。
            case '行をまたぐ': return want(['ひとつ\n\nふたつ\n\n- 入れ子\n- みっつ'], '両方の記号が外れる');
            case 'かたまりをまたぐ': return want(['- ' + LONG + '\n- ひとつ\n- ふたつ'], '段落も項目になり、1つの一覧になる');
            case '見出しを含む': return want(['- 見出し\n- ' + LONG], '見出しと段落が項目になる');
            case 'セルをまたぐ': return stay('表のセルでは何もしない');
            case '表の外から中へ': return both(want(['> - 注記の本文', TABLE], '注記の行だけが項目になり、表は変わらない'),
                none(['朝夕', '洗濯買い出し'], '表のセルの文字は段落に出ない'));
            case '枠を含む': return want(['- 上の段落。', FENCE, '- 下の段落。'], 'コードブロックの前後の段落が項目になる');
            case 'ぜんぶ': return want(['- 見出し\n- ' + LONG + '\n- ひとつ\n- ふたつ\n  - 入れ子\n- みっつ\n- 一番\n- 二番\n- [ ] やること\n- [x] やった',
                '> - 引用の一行目\n> - 引用の二行目', '> - 注記の本文', TABLE, '- 上の段落。', FENCE,
                '- 下の段落。\n- インデントた段落。\n- 最後の段落。'], 'すべての行が1つの種類の一覧になる（A-4）');
            default: return undefined;
        }
    }
    if (op === 'チェックリスト') {
        // 選択したすべての行をチェック項目にする。表のセルとコードブロックは対象から外す（依頼 775・C-4）。
        switch (label) {
            case '段落の一部': return want(['- [ ] ' + LONG], '段落がチェック項目になる');
            case '行をまたぐ': return want(['- [ ] ひとつ\n- [ ] ふたつ\n  - 入れ子'], '両方の項目がチェック項目になる');
            case 'かたまりをまたぐ': return want(['- [ ] ' + LONG + '\n- [ ] ひとつ\n- ふたつ'], '段落と項目がチェック項目になる');
            case '見出しを含む': return want(['- [ ] 見出し\n- [ ] ' + LONG], '見出しと段落がチェック項目になる');
            case 'セルをまたぐ': return stay('表のセルでは何もしない');
            case '表の外から中へ': return both(want(['- [ ] 注記の本文', TABLE], '注記の行が外へ出てチェック項目になる'),
                none(['[!NOTE]'], '中身の無くなった注記は残らない'));
            case '枠を含む': return want(['- [ ] 上の段落。', FENCE, '- [ ] 下の段落。'], 'コードブロックの前後の段落がチェック項目になる');
            case 'ぜんぶ': return both(want(['- [ ] 見出し', '- [ ] ' + LONG, '- [ ] ふたつ\n  - [ ] 入れ子', '1. [ ] 一番', '- [x] やった',
                '- [ ] 引用の一行目\n- [ ] 引用の二行目\n- [ ] 注記の本文', TABLE, '- [ ] 上の段落。', FENCE, '- [ ] 最後の段落。'],
            'すべての行がチェック項目になる'), none(['[!NOTE]', '> 引用'], '引用・注記の行は外へ出る'));
            default: return undefined;
        }
    }
    if (op === '引用') {
        switch (label) {
            case '段落の一部': return want(['> ' + LONG], '段落が引用になる');
            // 段落ごとに引用の記号が付く。隣り合う段落は1つの引用になる（依頼 775・A-11）。
            case '行をまたぐ': return want(['> ひとつ\n>\n> ふたつ\n\n- 入れ子\n- みっつ'], '両方の項目が引用になる');
            case 'かたまりをまたぐ': return want(['> ' + LONG + '\n>\n> ひとつ\n\n- ふたつ'], '段落と項目が引用になる');
            case '見出しを含む': return want(['> 見出し\n>\n> ' + LONG], '見出しと段落が引用になる');
            case 'セルをまたぐ': return stay('表のセルでは何もしない');
            // 注記の中で押下すると、注記を外して普通の段落にする（依頼 771・C-6）。
            case '表の外から中へ': return both(want(['\n注記の本文\n', TABLE], '注記が外れて普通の段落になり、表は変わらない'),
                none(['[!NOTE]', '> > '], '注記は残らない'));
            case '枠を含む': return want(['> 上の段落。', FENCE, '> 下の段落。'], 'コードブロックの前後の段落が引用になる');
            case 'ぜんぶ': return want(['> 見出し\n>\n> ' + LONG + '\n>\n> ひとつ', '> やること\n>\n> やった',
                '> 引用の一行目\n> 引用の二行目', '> [!NOTE]\n> 注記の本文', TABLE, '> 上の段落。', FENCE,
                '> 下の段落。\n>\n> 　インデントた段落。\n>\n> 最後の段落。'], '引用でない行がすべて引用になる（A-4）');
            default: return undefined;
        }
    }
    return undefined;
}

/// 範囲を選択して文字の入力・削除・Enter をしたときの決まり。
function selTyped(x) {
    const { label, op, before, md, body, want, none, both, stay, TABLE, FENCE, LONG, DRESS, typed } = x;
    if (typed !== undefined) {
        // 選択した範囲を削除し、最初のブロックの種類を残す。Backspace・Delete・文字の入力・Enter で、
        // 削除のしかたは同じにする（依頼 770・B-12・B-13・C-3・C-5）。
        const t = typed;
        switch (label) {
            case '段落の一部':
                if (op === 'Enter') return want(['書式のない\n\nです。まん中に'], '選択した文字を削除してから段落を分ける');
                return want(['書式のない' + t + 'です。まん中に'], '選択した文字が入力した文字に置き換わる');
            case '行をまたぐ':
                // Enter は削除したあと、空の項目で Enter を押下した場合と同じになる。形は決めていない。
                if (op === 'Enter') return none(['ひとつ', 'ふたつ'], '選択した項目の文字は削除される');
                return want(['\n- ' + t + '\n  - 入れ子\n- みっつ'], '項目は1つになり、入れ子は残る（空の項目は残らない）');
            case 'かたまりをまたぐ':
                if (!t) return both(want(['# 見出し\n\n- ふたつ'], '選択した段落と項目が削除される'), none([LONG, 'ひとつ'], '選択した文字は削除される'));
                return both(want(['# 見出し\n\n' + t + '\n\n- ふたつ'], '入力した文字が段落に入る'), none(['ひとつ'], '選択した項目は削除される'));
            case '見出しを含む': return want(['# ' + t + '長い段落です。'], '最初のブロック（見出し）の種類が残る');
            case 'セルをまたぐ':
                // 表の複数のセルを選択して Enter を押下した場合は、何も起きない（B-6）。
                if (op === 'Enter') return stay('表の複数のセルを選択して Enter を押下した');
                return want(['| 朝 | 夕 |\n| --- | --- |\n| ' + (t || '　') + ' | 　 |\n| 　 | 　 |'], '選択したセルが空になり、入力した文字は最初のセルに入る');
            case '表の外から中へ':
                // 表の外は削除し、表の中は選択したセルを空にする。表の形は変えない（依頼 770・C-5）。
                return want([(t ? '> [!NOTE]\n> ' + t : '> [!NOTE]') + '\n\n| 　 | 　 |\n| --- | --- |\n| 　 | 片づけ |\n| 洗濯 | 買い出し |'],
                    '表の外は削除し、選択したセルは空になる');
            case '枠を含む': return both(want(['\n' + t + '。\n'], 'コードブロックも削除し、残りの文字がつながる'), none(['fn main'], 'コードブロックも削除する'));
            case 'ぜんぶ':
                if (!t) return body.trim() === '' ? true : 'すべて選択して削除しても、文字列が残っています: ' + show(body.slice(0, 80));
                return body.trim() === '# ' + t ? true : `最初の見出しの形で、入力した文字だけが残るべきですが: ${show(body.slice(0, 80))}`;
            default: return undefined;
        }
    }
    return undefined;
}


/// 「コード」画面の書式のボタンの決まりのとおりかを判断する（PAPER.ja.md 六章の庚の B-1〜B-3・A-12〜A-17・C-6・C-10〜C-13）。
///
/// `spot` は caret を置いた行、`base` は押下する前の文字、`now` は押下したあとの文字である。
function expectCode(kind, op, text, spot, base, now) {
    const rows = base.split('\n');
    const at = spot.line - 1;
    const L = rows[at];
    const plain = text.replace(/^　+/, '');
    const one = (want) => {
        const got = now.split('\n');
        const exp = [...rows.slice(0, at), ...(want === null ? [] : [want]), ...rows.slice(at + 1)];
        return got.join('\n') === exp.join('\n') ? true
            : `その行は ${show(want)} になるべきですが: ${diff(base, now).text}`;
    };
    // 注記の本文の行で引用・チェックリストを押下すると、注記のラベルの行も消える（依頼 771・C-6・C-11）。
    const alertTo = (want) => {
        const got = now.split('\n');
        const exp = [...rows.slice(0, at - 1), want, ...rows.slice(at + 1)];
        return got.join('\n') === exp.join('\n') ? true
            : `注記が外れて ${show(want)} になるべきですが: ${diff(base, now).text}`;
    };
    const P = ['p', 'before', 'after', 'last'];
    const ITEM = ['li1', 'li', 'liN'];
    if (['cell', 'cellN'].includes(kind) && ['見出し', '箇条書き', 'チェックリスト', '番号リスト', '引用'].includes(op)) {
        // 表の行には、行頭の記号を付けない（依頼 773・A-13）。
        return now === base ? true : `表の行は変わらないべきですが: ${diff(base, now).text}`;
    }
    switch (op) {
        case '見出し': {
            if (kind === 'h') return one('## ' + text);
            if (P.includes(kind) || kind === 'pad') return one('# ' + plain);
            // 項目の記号・チェックボックス・入れ子のインデントは外す。引用の記号は残す（依頼 774・A-14・A-15）。
            if ([...ITEM, 'nest', 'ol', 'task', 'done'].includes(kind)) return one('# ' + text);
            if (['q1', 'q2', 'alert'].includes(kind)) return one('> # ' + text);
            return undefined;
        }
        case '箇条書き': case '番号リスト': {
            const m = op === '箇条書き' ? '- ' : '1. ';
            if (kind === 'h') return one(m + text);                     // 見出しは解除される（A-16）
            if (P.includes(kind) || kind === 'pad') return one(m + plain);
            if (ITEM.includes(kind)) return one(op === '箇条書き' ? text : '1. ' + text);
            if (kind === 'nest') return one(op === '箇条書き' ? '  ' + text : '  1. ' + text);
            if (kind === 'ol') return one(op === '箇条書き' ? '- ' + text : text);
            // チェックの状態は残す（依頼 774・A-17）。箇条書きで外す場合はチェックボックスも外す（表示画面と同じ）。
            if (kind === 'task') return one(op === '箇条書き' ? text : '1. [ ] ' + text);
            if (kind === 'done') return one(op === '箇条書き' ? text : '1. [x] ' + text);
            // 引用・注記の中の行は、引用の中で一覧になる（依頼 774・C-11）。
            if (['q1', 'q2', 'alert'].includes(kind)) return one('> ' + m + text);
            return undefined;
        }
        case 'チェックリスト': {
            if (kind === 'h') return one('- [ ] ' + text);
            if (P.includes(kind) || kind === 'pad') return one('- [ ] ' + plain);
            if (ITEM.includes(kind)) return one('- [ ] ' + text);
            if (kind === 'nest') return one('  - [ ] ' + text);
            // 項目はチェックボックスだけを付け外しする（依頼 774・C-12）。
            if (kind === 'ol') return one('2. [ ] ' + text);
            if (kind === 'task' || kind === 'done') return one('- ' + text);
            if (kind === 'q1' || kind === 'q2') return one('- [ ] ' + text);
            if (kind === 'alert') return alertTo('- [ ] ' + text);
            return undefined;
        }
        case '引用': {
            if (kind === 'h') return one('> # ' + text);                 // 「コード」画面では見出しの記号を残す（B-3）
            // 全角空白のインデントは記号の後ろに残す（依頼 774・A-15）。
            if (P.includes(kind) || kind === 'pad') return one('> ' + L);
            // 入れ子の項目は、いちばん外側へ出してから引用にする（依頼 774・C-13）。
            if ([...ITEM, 'nest', 'ol', 'task', 'done'].includes(kind)) return one('> ' + text);
            if (kind === 'q1' || kind === 'q2') return one(text);
            if (kind === 'alert') return alertTo(text);
            return undefined;
        }
        case '表': case '水平線': {
            // caret のあるブロックの後ろに、空行で挟んで入れる（依頼 772・本人が決めた・A-12・C-10）。
            let end = at;
            const head = /^#{1,6}\s/.test(L);
            while (!head && end + 1 < rows.length && rows[end + 1].trim() !== '' && !/^#{1,6}\s/.test(rows[end + 1])) end += 1;
            const put = op === '表' ? ['| 見出し | 見出し |', '| --- | --- |', '| 項目 | 項目 |'] : ['---'];
            const nextFull = end + 1 < rows.length && rows[end + 1].trim() !== '';
            const exp = [...rows.slice(0, end + 1), '', ...put, ...(nextFull ? [''] : []), ...rows.slice(end + 1)];
            return now === exp.join('\n') ? true
                : `${op}は、そのブロックの後ろに空行で挟んで入るべきですが: ${diff(base, now).text}`;
        }
        default: return undefined;
    }
}

/* 実行 */

const cases = [];
let ran = 0;
const note = (name) => `state.root + '/${name}'`;
let canon = {};      // ノートごとの、正規化した文字列
let canonBlocks = {};

async function setBody(fx) {
    // ノートを置く処理は、長く待ってよい（入力したあとの確認とは別である）。
    // 1回目は30秒待ち、失敗した場合はもう一度だけ試す。
    const was = process.env.PATIENCE;
    process.env.PATIENCE = '30000';
    let r = await call('await __g.body(' + q(fx.md) + ', ' + note(fx.note) + ')');
    if (r && r.bad) r = await call('await __g.body(' + q(fx.md) + ', ' + note(fx.note) + ')');
    if (was === undefined) delete process.env.PATIENCE; else process.env.PATIENCE = was;
    if (r && r.bad) {
        // **応答が返らない場合は、await しない問い合わせで状態を確認する。**
        // 何が開いたままなのかは、Promise を待たない問い合わせであれば取得できるため。
        const peek = await send('Runtime.evaluate', { returnByValue: true, expression:
            '({ veil: !el("veil").hidden, more: !el("more").hidden, studio: !el("studio").hidden,'
            + ' emoji: !el("emoji").hidden, syncing, loading, composing, view,'
            + ' open: state.open && state.open.path, active: document.activeElement && document.activeElement.id,'
            + ' say: el("say").textContent, state: el("state").textContent })' });
        throw new Error('ノートを置けません: ' + r.bad + ' ' + JSON.stringify(peek.result?.result?.value || peek));
    }
    return r;
}

/// ノートを1本置き、一度書き戻して正規化し、その文字列を記録する。
async function prime(fx) {
    await setBody(fx);
    const first = await call('__g.state()');
    const settled = await call('await __g.settle()');
    const st = await call('__g.state()');
    canon[fx.name] = st.md;
    canonBlocks[fx.name] = await call('__g.blocks()');
    // **ノートを置いただけで文字列が変わる場合は、それ自体を失敗とする**（往復の試験と同じ）。
    if (!same(first.md, settled)) {
        record({ fx: fx.name, target: '（置いただけ）', where: '-', op: '往復', why:
            ['一度書き戻しただけで文字列が変わります: ' + diff(first.md, settled).text] });
    }
}

function record(c) {
    ran += 1;
    cases.push(c);
}

async function oneCase(fx, target, where, op, opt) {
    const [label, text, kind] = target;
    const name = `[${fx.name}] ${label} / ${WHERE_JA[where]} / ${op}`;
    if (ONLY && !ONLY.test(name)) return;
    tick(name);
    await setBody({ ...fx, md: canon[fx.name].slice(bodyStart(canon[fx.name])) });
    const spot = await call('__g.spot(' + q(text) + ', ' + q(where) + ')');
    if (spot.bad) { record({ fx: fx.name, target: label, where, op, why: [spot.bad] }); return; }
    const before = { md: canon[fx.name], blocks: canonBlocks[fx.name], lineText: spot.text, pos: spot.pos, block: spot.block };
    noise = [];
    let broke = null;
    try {
        const r = await opt.do();
        if (r && r.bad) broke = r.bad;
    } catch (e) {
        broke = e.message;
    }
    await sleep(WAIT);
    const st = await call('__g.state()');
    await call('__g.tidy()');
    const said = noise.filter((s) => !QUIET.some((x) => s.includes(x)));
    const why = [];
    if (broke) why.push(broke);
    if (said.length) why.push(...said);
    // **状態を取得できない場合は、その1件を失敗にして次へ進む。**
    // ここで止まると、それまでの結果がすべて失われるため。
    if (st.bad || typeof st.md !== 'string') {
        why.push('デスクトップ版の状態を取得できません: ' + (st.bad || JSON.stringify(st).slice(0, 200)));
        record({ fx: fx.name, target: label, where, op, why, name });
        console.log('  ✗ ' + name + '：' + why[0]);
        return;
    }
    if (st.again === null) why.push('表示画面の内容を Markdown に戻せなくなりました（paperToMd が null）');
    else if (typeof st.again === 'string' && st.again.startsWith('throw:')) why.push('Markdown に戻す際に例外が発生します: ' + st.again);
    else if (!same(st.md, st.again)) why.push('2回目の書き戻しで文字列が変わります: ' + diff(st.md, st.again).text);
    if (opt.focus !== false && !st.caretRead) {
        why.push('フォーカスが表示画面から外れました' + (st.veil ? '（ダイアログが開いたままです）' : st.emoji ? '（絵文字の一覧が開いたままです）' : ''));
    }
    const c = { fx: fx.name, target: label, text, kind, where, op, before, st, why, name };
    const want = expect(c);
    if (typeof want === 'string') why.push(want);
    c.want = want;
    c.change = same(before.md, st.md) ? null : diff(before.md, st.md);
    record(c);
    if (why.length) console.log('  ✗ ' + name + '：' + why[0]);
}

const bodyStart = (md) => {
    // front matter の後ろの位置を返す（`__g.body` は front matter を残して本文だけを置き換えるため）。
    if (!md.startsWith('---\n')) return 0;
    const end = md.indexOf('\n---\n', 4);
    if (end < 0) return 0;
    // front matter の後ろの空行は `body` が追加するため、ここでは読み飛ばす。
    let at = end + 5;
    if (md[at] === '\n') at += 1;
    return at;
};

const t0 = Date.now();

// **エンジンが起動するのを待つ**（`walk.mjs` と同じ。1回目はエンジンの子プロセスがまだ起動していない場合がある）。
// そのあと、ノートを1本開いて、エディタを作成させる。
{
    const r = await call(`(async () => {
        for (let i = 0; i < 40; i += 1) {
            await reload({ quiet: true });
            if (state.notes.length > 0) break;
            await new Promise((g) => setTimeout(g, 250));
        }
        if (!state.notes.length) return { bad: 'ノートを1本も読み込めません' };
        // 総当たりは固定の名前でノートを開き直すため、タイトルに合わせた自動の改名を止める（依頼 492）。
        nameAuto = false;
        await openNote(${note('総当たり.md')});
        for (let i = 0; i < 40 && !editor; i += 1) await new Promise((g) => setTimeout(g, 100));
        return editor ? { ok: true } : { bad: 'エディタが作成されません' };
    })()`);
    if (r.bad) { console.error(r.bad); process.exit(2); }
}

// 一。表示画面で、位置 × 操作
console.log('一。表示画面：位置 × 操作');
for (const fx of FIXTURES) {
    if (ONLY && !fx.targets.some((t) => WHERES.some((w) => OPS.some(([op]) =>
        ONLY.test(`[${fx.name}] ${t[0]} / ${WHERE_JA[w]} / ${op}`))))) continue;
    try {
        await prime(fx);
    } catch (e) {
        record({ fx: fx.name, target: '（置く）', where: '-', op: '置く', why: ['ノートを置けません: ' + e.message], name: `[${fx.name}] 置く` });
        console.log(`  ✗ [${fx.name}] 置く：${e.message}`);
        continue;
    }
    let stuck = 0;
    walkFixture:
    for (const target of fx.targets) {
        for (const [op, doIt, opt = {}] of OPS) {
            if (opt.kinds && !opt.kinds.includes(target[2])) continue;
            for (const where of WHERES) {
                // 空の画面には「行中・行末」が無いため、行頭だけを実行する。
                if (target[2] === 'empty' && where !== 'head') continue;
                try {
                    await oneCase(fx, target, where, op, { ...opt, do: doIt });
                    stuck = 0;
                } catch (e) {
                    const name = `[${fx.name}] ${target[0]} / ${WHERE_JA[where]} / ${op}`;
                    record({ fx: fx.name, target: target[0], where, op, why: ['スクリプトが失敗しました: ' + e.message], name });
                    console.log('  ✗ ' + name + '：スクリプトが失敗しました: ' + e.message);
                    // **デスクトップ版が応答しなくなった場合は、このノートの残りの項目を実行しない。**
                    // 同じ失敗を何百件も記録しても、原因の調査に役立たないため。
                    if (gone) { console.log('  ！ デスクトップ版が応答しないため、ここで中止します'); break walkFixture; }
                    if (/返ってきません/.test(e.message) && ++stuck >= 2) {
                        console.log(`  ！ [${fx.name}] デスクトップ版から応答が返ってこないため、残りの項目を実行しません`);
                        break walkFixture;
                    }
                }
            }
        }
    }
}

// **行のどこで押下しても同じ結果か**（六）。3つの位置の結果を比較する。
{
    const groups = new Map();
    for (const c of cases) {
        if (!c.st || !SAME_ANYWHERE.has(c.op)) continue;
        const k = `[${c.fx}] ${c.target} / ${c.op}`;
        if (!groups.has(k)) groups.set(k, {});
        groups.get(k)[c.where] = c.st.md;
    }
    for (const [k, g] of groups) {
        const seen = Object.entries(g);
        if (seen.length < 2) continue;
        const [w0, m0] = seen[0];
        for (const [w, m] of seen.slice(1)) {
            if (same(m0, m)) continue;
            const why = `行のどこで押下したかで結果が異なります（${WHERE_JA[w0]} と ${WHERE_JA[w]}）: ${diff(m0, m).text}`;
            record({ fx: k.slice(1, k.indexOf(']')), target: k.slice(k.indexOf(']') + 2), where: '-', op: '位置ちがい', why: [why], name: k });
            console.log('  ✗ ' + k + '：' + why);
            break;
        }
    }
}

/// 二。選択してから操作する。
async function selWalk() {
    console.log('二。表示画面：選択してから操作');
    const fx = FIXTURES[0];
    const ALL = ['見出し', '書式のない長い段落', 'ひとつ', 'ふたつ', '入れ子', 'みっつ', '一番', '二番',
        'やること', 'やった', '引用の一行目', '引用の二行目', '注記の本文', '掃除', '片づけ', '洗濯', '買い出し',
        '上の段落', 'fn main', '下の段落', 'インデントた段落', '最後の段落'];
    for (const [label, a, b] of SELS) {
        for (const op of SEL_OPS) {
            const name = `[選ぶ] ${label} / ${op}`;
            if (ONLY && !ONLY.test(name)) continue;
            tick(name);
            if (!canon[fx.name]) await prime(fx);
            await setBody({ ...fx, md: canon[fx.name].slice(bodyStart(canon[fx.name])) });
            const sel = a === '*' ? await call('__g.selectAll()')
                : await call('__g.select(' + q(a) + ', ' + q(b) + ')');
            if (sel.bad) { record({ fx: '選ぶ', target: label, where: '-', op, why: [sel.bad], name }); continue; }
            const picked = a === '*' ? ALL : ALL.filter((t) => String(sel.picked || '').includes(t));
            const before = { md: canon[fx.name], blocks: canonBlocks[fx.name] };
            noise = [];
            let broke = null;
            try {
                const doIt = OPS.find(([o]) => o === op)[1];
                const r = await doIt();
                if (r && r.bad) broke = r.bad;
            } catch (e) { broke = e.message; }
            await sleep(WAIT);
            const st = await call('__g.state()');
            await call('__g.tidy()');
            const said = noise.filter((s) => !QUIET.some((x) => s.includes(x)));
            const why = [];
            if (broke) why.push(broke);
            if (said.length) why.push(...said);
            if (st.bad || typeof st.md !== 'string') {
                why.push('デスクトップ版の状態を取得できません: ' + (st.bad || JSON.stringify(st).slice(0, 200)));
                record({ fx: '選ぶ', target: label, where: '-', op, why, name });
                console.log('  ✗ ' + name + '：' + why[0]);
                continue;
            }
            if (st.again === null) why.push('表示画面の内容を Markdown に戻せなくなりました（paperToMd が null）');
            else if (!same(st.md, st.again)) why.push('2回目の書き戻しで文字列が変わります: ' + diff(st.md, st.again).text);
            if (!st.caretRead) why.push('フォーカスが表示画面から外れました');
            // **選択していない文字は、1文字も消えないことを確認する**（すべてを選択した場合を除く）。
            if (a !== '*') {
                for (const t of ALL) {
                    // 選択した文字列と重なるもの（選択した文字列を含む行）は、形が変わってよいため除く。
                    if (t.includes(a) || (b && t.includes(b))) continue;
                    // コードブロックを含む選択では、コードブロックも選択の範囲に含まれる（PAPER.ja.md 六章の基本方針 2）。この点は下の別の確認で見る。
                    if (label === '枠を含む' && t === 'fn main') continue;
                    if (!picked.includes(t) && !st.md.includes(t)) why.push(`選択していない「${t}」が消えました`);
                }
            }
            // 選択の範囲に含まれるコードブロックは、選択して削除する場合以外は中身が変わらない（PAPER.ja.md の丙）。
            const fence = '```rust\nfn main() {}\n```';
            const cut = ['Backspace', 'Delete', 'あ', 'Enter', '文字を貼る', '絵文字'].includes(op);
            if (label === '枠を含む' || label === 'ぜんぶ') {
                if (cut && st.md.includes('fn main')) why.push('選択して削除したのに、コードブロックが残っています');
                if (!cut && !st.md.includes(fence)) why.push('選択して書式を付けたら、コードブロックの中身が変わりました');
            }
            // 表の形を確認する（PAPER.ja.md の丙。セルの数は変えない）。表の外から中への選択でも、
            // どの操作でも表の形を変えない（依頼 770・C-5）。
            if (['セルをまたぐ', '表の外から中へ'].includes(label) && cut) {
                if (tableShape(st.md) !== tableShape(before.md)) why.push(`表の形が変わりました（${tableShape(before.md)} → ${tableShape(st.md)}）`);
                if (label === 'セルをまたぐ' && ['Backspace', 'Delete'].includes(op) && !st.md.includes('| 　 | 　 |\n| 　 | 　 |')) why.push('セルの中身が空になっていません: ' + show(mdLine(st.md, '|')));
            }
            if (label === '見出しを含む' && op === '太字' && mdLine(st.md, '見出し') !== '# 見出し') {
                why.push('見出しまで太字になりました: ' + show(mdLine(st.md, '見出し')));
            }
            if (label === 'セルをまたぐ' && ['太字', '斜体', '取り消し線'].includes(op)) {
                const m = { '太字': '**', '斜体': '*', '取り消し線': '~~' }[op];
                if (!st.md.includes(`| ${m}掃除${m} | ${m}片づけ${m} |`) || !st.md.includes(`| ${m}洗濯${m} | ${m}買い出し${m} |`)) why.push(`書式はセルごとに閉じるべきですが: ${show(mdLine(st.md, '掃除'))} / ${show(mdLine(st.md, '洗濯'))}`);
            }
            if (label === '段落の一部' && ['太字', '斜体', '取り消し線'].includes(op)) {
                const m = { '太字': '**', '斜体': '*', '取り消し線': '~~' }[op];
                if (!st.md.includes(`${m}長い段落${m}`)) why.push(`選択した文字列だけに書式を付けるべきですが: ${show(mdLine(st.md, '長い段落'))}`);
            }
            if (label === '行をまたぐ' && op === '太字' && !st.md.includes('- **ひとつ**\n- **ふたつ**')) {
                why.push(`書式は項目ごとに閉じるべきですが: ${diff(before.md, st.md).text}`);
            }
            if (label === 'ぜんぶ' && ['Backspace', 'Delete'].includes(op) && !same(st.md, st.md.slice(0, bodyStart(st.md)))) {
                why.push('すべて選択して削除しても、文字列が残っています: ' + show(st.md.slice(bodyStart(st.md), bodyStart(st.md) + 80)));
            }
            const want = expectSel(label, op, before, st.md);
            if (typeof want === 'string') why.push(want);
            const c = { fx: '選ぶ', target: label, where: '-', op, before, st, why, name, want,
                change: same(before.md, st.md) ? null : diff(before.md, st.md) };
            record(c);
            if (why.length) console.log('  ✗ ' + name + '：' + why[0]);
        }
    }
}

/// 三。並べて表示で、表示画面の側に入力する。
async function splitWalk() {
    console.log('三。並べて表示：表示画面の側');
    const fx = FIXTURES[0];
    const SPLIT_OPS = ['見出し', '太字→あ', '絵文字', 'Enter', 'Tab', 'Backspace', 'チェックリスト'];
    for (const op of SPLIT_OPS) {
        for (const where of WHERES) {
            const target = NORMAL_TARGETS.find((t) => t[0] === '段落');
            const name = `[並べて] ${target[0]} / ${WHERE_JA[where]} / ${op}`;
            if (ONLY && !ONLY.test(name)) continue;
            tick(name);
            if (!canon[fx.name]) await prime(fx);
            await setBody({ ...fx, md: canon[fx.name].slice(bodyStart(canon[fx.name])) });
            await call('await setView(' + q('split') + ')');
            await sleep(300);
            const spot = await call('__g.spot(' + q(target[1]) + ', ' + q(where) + ')');
            if (spot.bad) { record({ fx: '並べて', target: target[0], where, op, why: [spot.bad], name }); continue; }
            const before = { md: canon[fx.name], blocks: canonBlocks[fx.name], lineText: spot.text, pos: spot.pos, block: spot.block };
            if (process.env.PROBE) {
                await sleep(300);
                const pr = await call('({ at: caretIn(__g.line), active: document.activeElement && (document.activeElement.id || document.activeElement.tagName), '
                    + 'anchorInRead: !!getSelection().anchorNode && el("read").contains(getSelection().anchorNode), sel: getSelection().toString().length, '
                    + 'lineConnected: __g.line.isConnected, anchorConnected: getSelection().anchorNode.isConnected, anchorOffset: getSelection().anchorOffset, '
                    + 'anchorLen: getSelection().anchorNode.data && getSelection().anchorNode.data.length, kids: __g.line.childNodes.length, '
                    + 'html: __g.line.innerHTML.slice(0, 200) })');
                console.log('  probe ' + name + ' ' + JSON.stringify(pr) + ' spot=' + JSON.stringify(spot));
            }
            noise = [];
            let broke = null;
            try {
                const [, doIt] = OPS.find(([o]) => o === op);
                const r = await doIt();
                if (r && r.bad) broke = r.bad;
            } catch (e) { broke = e.message; }
            await sleep(WAIT);
            const st = await call('__g.state()');
            await call('__g.tidy()');
            await call('await setView(' + q('read') + ')');
            const said = noise.filter((s) => !QUIET.some((x) => s.includes(x)));
            const why = [];
            if (broke) why.push(broke);
            if (said.length) why.push(...said);
            if (st.bad || typeof st.md !== 'string') {
                why.push('デスクトップ版の状態を取得できません: ' + (st.bad || JSON.stringify(st).slice(0, 200)));
                record({ fx: '並べて', target: target[0], where, op, why, name });
                console.log('  ✗ ' + name + '：' + why[0]);
                continue;
            }
            if (st.view !== 'split') why.push('並べて表示のままであるべきですが、画面が ' + st.view + ' に変わりました');
            if (st.again === null) why.push('表示画面の内容を Markdown に戻せなくなりました（paperToMd が null）');
            else if (!same(st.md, st.again)) why.push('2回目の書き戻しで文字列が変わります: ' + diff(st.md, st.again).text);
            if (!st.caretRead) why.push('フォーカスが表示画面から外れました');
            const c = { fx: '並べて', target: target[0], text: target[1], kind: 'p', where, op, before, st, why, name };
            const want = expect(c);
            if (typeof want === 'string') why.push(want);
            c.want = want;
            c.change = same(before.md, st.md) ? null : diff(before.md, st.md);
            record(c);
            if (why.length) console.log('  ✗ ' + name + '：' + why[0]);
        }
    }
}

/// 四。コード画面で、位置 × 書式のボタン。
async function codeWalk() {
    console.log('四。コード画面：位置 × 書式のボタン');
    const fx = FIXTURES[0];
    if (!canon[fx.name]) await prime(fx);
    const body = canon[fx.name].slice(bodyStart(canon[fx.name]));
    await setBody({ ...fx, md: body });
    await call('await setView(' + q('write') + ')');
    await sleep(300);
    const base = await call('__g.codeText()');
    const groups = new Map();
    for (const target of NORMAL_TARGETS) {
        for (const op of CODE_OPS) {
            for (const where of WHERES) {
                const name = `[コード] ${target[0]} / ${WHERE_JA[where]} / ${op}`;
                if (ONLY && !ONLY.test(name)) continue;
                tick(name);
                // エディタの内容を元に戻す。確認するのはエディタの文字列だけのため、保存はしない。
                await call('(loading = true, editor.setValue(' + q(base) + '), loading = false, true)');
                const spot = await call('__g.codeSpot(' + q(target[1]) + ', ' + q(where) + ')');
                if (spot.bad) { record({ fx: 'コード', target: target[0], where, op, why: [spot.bad], name }); continue; }
                noise = [];
                const r = await mark(op)();
                await sleep(120);
                const now = await call('__g.codeText()');
                const said = noise.filter((s) => !QUIET.some((x) => s.includes(x)));
                const why = [];
                if (r && r.bad) why.push(r.bad);
                if (said.length) why.push(...said);
                const d = diff(base, now);
                const want = expectCode(target[2], op, target[1], spot, base, now);
                if (same(base, now) && want !== true) why.push('押下しても何も変わりません');
                else if (CODE_WRAP.has(op)) {
                    // 選択せずに押下した場合は、書式の記号だけが caret の位置に入る。
                    const m = { '太字': '****', '斜体': '**', '取り消し線': '~~~~' }[op];
                    const line = now.split('\n')[spot.line - 1] || '';
                    const want = spot.text.slice(0, spot.col - 1) + m + spot.text.slice(spot.col - 1);
                    if (line !== want) why.push(`マークが caret のところに入っていません: ${show(spot.text)} → ${show(line)}`);
                } else if (op === 'リンク') {
                    // caret の位置に `[](https://)` が入る（B-2）。
                    const line = now.split('\n')[spot.line - 1] || '';
                    if (!line.startsWith(spot.text.slice(0, spot.col - 1) + CODE_PUT[op].slice(0, 3))) {
                        why.push(`${op}が caret のところに入っていません: ${show(spot.text)} → ${show(line)}`);
                    }
                } else if (typeof want === 'string') {
                    why.push(want);
                } else if (want === undefined && (d.from.length !== 1 || d.to.length !== 1)) {
                    why.push(`その1行だけが変わるべきですが、${d.from.length} 行 → ${d.to.length} 行: ${d.text}`);
                }
                // 太字・斜体・取り消し線・リンクは、上の確認が決まり（B-1・B-2）なので、通れば合格とする。
                const decided = CODE_WRAP.has(op) || op === 'リンク' ? (why.length ? undefined : true) : want;
                const c = { fx: 'コード', target: target[0], where, op, why, name, change: d, st: { md: now }, want: decided };
                record(c);
                if (why.length) console.log('  ✗ ' + name + '：' + why[0]);
                if (!CODE_WRAP.has(op) && !CODE_PUT[op]) {
                    const k = `[コード] ${target[0]} / ${op}`;
                    if (!groups.has(k)) groups.set(k, {});
                    groups.get(k)[where] = now;
                }
            }
        }
    }
    for (const [k, g] of groups) {
        const seen = Object.entries(g);
        for (const [w, m] of seen.slice(1)) {
            if (same(seen[0][1], m)) continue;
            const why = `行のどこで押下したかで結果が異なります（${WHERE_JA[seen[0][0]]} と ${WHERE_JA[w]}）: ${diff(seen[0][1], m).text}`;
            record({ fx: 'コード', target: k, where: '-', op: '位置ちがい', why: [why], name: k });
            console.log('  ✗ ' + k + '：' + why);
            break;
        }
    }
    await call('await setView(' + q('read') + ')');
}

/// 二〜四の章（選択してから操作・並べて表示・コード画面）を順に実行する。QUICK の場合は実行しない。
async function rest() {
    if (gone || QUICK) return;
    await selWalk();
    await splitWalk();
    await codeWalk();
}
try {
    await rest();
} catch (e) {
    record({ fx: 'スクリプト', target: '-', where: '-', op: '-', why: ['スクリプトが途中で失敗しました: ' + e.message], name: '[スクリプト] 途中で失敗した' });
    console.log('  ✗ スクリプトが途中で失敗しました: ' + e.message);
}
// 後片付けとして、総当たりのノートを元の文字列に戻す（デスクトップ版が応答しない場合は戻さない）。
try { await setBody({ ...FIXTURES[0], md: 'ここは総当たりが使うノートです。' }); } catch { /* 戻せなくても報告は書き出す */ }

clearInterval(guard);
if (stalled) record({ fx: 'スクリプト', target: '-', where: '-', op: '-', why: [stalled], name: '[スクリプト] 進まないため中止した' });

/* 報告 */

mkdirSync(OUT, { recursive: true });
const bad = cases.filter((c) => c.why && c.why.length);
const seen = cases.filter((c) => !(c.why && c.why.length) && c.want === undefined && c.st);
const lines = [];
lines.push(`# 総当たりの報告（${new Date().toISOString().slice(0, 16).replace('T', ' ')}）`, '');
lines.push(`${ran} 件を実行し、落第 ${bad.length} 件・見たまま ${seen.length} 件・${Math.round((Date.now() - t0) / 1000)} 秒`, '');
lines.push('## 落第', '');
for (const c of bad) {
    lines.push(`- **${c.name || `[${c.fx}] ${c.target} / ${c.where} / ${c.op}`}**`);
    for (const w of c.why) lines.push(`  - ${w}`);
    if (c.change) lines.push(`  - 変わったところ: ${c.change.text}`);
}
lines.push('', '## 見たまま（決まりが無いところ。本人に確認します）', '');
// 操作 → ブロックの種類 → 位置ごとの結果、の順に並べる（同じ結果はまとめる）。
const byOp = new Map();
for (const c of seen) {
    if (!byOp.has(c.op)) byOp.set(c.op, new Map());
    const m = byOp.get(c.op);
    const k = `[${c.fx}] ${c.target}`;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(`${WHERE_JA[c.where] || c.where}: ${c.change ? c.change.text : '変わらず'}`);
}
for (const [op, m] of byOp) {
    lines.push(`### ${op}`, '');
    for (const [k, rows] of m) {
        const uniq = [...new Set(rows.map((r) => r.replace(/^[^:]+: /, '')))];
        if (uniq.length === 1) lines.push(`- ${k}：${uniq[0]}`);
        else { lines.push(`- ${k}`); for (const r of rows) lines.push(`  - ${r}`); }
    }
    lines.push('');
}
writeFileSync(join(OUT, 'report.md'), lines.join('\n'));
writeFileSync(join(OUT, 'cases.jsonl'), cases.map((c) => JSON.stringify({
    name: c.name, fx: c.fx, target: c.target, where: c.where, op: c.op, why: c.why,
    want: c.want === undefined ? null : c.want, change: c.change ? c.change.text : null,
    after: c.st ? c.st.md : null,
    html: c.st && c.why && c.why.length ? c.st.html : undefined,
})).join('\n'));

console.log('');
console.log(`${ran} 件を実行し、落第 ${bad.length} 件・見たまま ${seen.length} 件（${Math.round((Date.now() - t0) / 1000)} 秒）`);
console.log(`報告: ${join(OUT, 'report.md')}`);
ws.close();
process.exit(bad.length ? 1 : 0);
