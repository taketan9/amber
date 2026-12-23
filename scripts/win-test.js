#!/usr/bin/env node
/* Windows で発生した不具合を、Mac の上で再現して確認する。
 * 実行: node scripts/win-test.js（詳しい説明: docs/source-notes.ja.md） */
'use strict';
const { screenSource, screenFunction } = require('./gui-source');
const fs = require('fs');
const path = require('path');

const src = screenSource();

// キーの表記の変換は、Windows の `navigator` を渡して切り出し、Mac で実行しても Windows の結果を確認する。
// Node.js の `navigator` は書き換えられないため、切り出したコードの中だけで同じ名前の引数に置き換える。
const keySrc = src.slice(src.indexOf('const MAC ='), src.indexOf('const ask ='));
// eslint-disable-next-line no-eval
const { keyText } = (0, eval)(
    '(function (navigator) {\n' + keySrc + '\nreturn { keyText };\n})'
)({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });

const from = src.indexOf('const isEnter =');
const to = src.indexOf('const ask =');
if (from < 0 || to < 0 || to < from) {
    console.error('gui/screen/ から、パスとキーを扱う関数を切り出せません。'
        + '`isEnter` から `fileURL` までの並びが変わった可能性があります。');
    process.exit(2);
}
// eslint-disable-next-line no-eval
const { isEnter, baseOf, dirOf, fileURL } = (0, eval)(
    src.slice(from, to) + '\n({ isEnter, baseOf, dirOf, fileURL })'
);

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

console.log('Windows のパスを、切り分けられるか');
{
    const win = 'C:\\Users\\t502960\\Documents\\amber\\買い物.md';
    ok(baseOf(win) === '買い物.md', '名前だけを取る', baseOf(win));
    ok(dirOf(win) === 'C:\\Users\\t502960\\Documents\\amber\\', 'フォルダの部分を取る', dirOf(win));
    // フォルダの部分が空にならないことを確認する。空になると、画像が1つも表示されないためである。
    ok(dirOf(win) !== '', 'フォルダの部分が空にならない', dirOf(win));

    const nix = '/Users/x/Documents/amber/買い物.md';
    ok(baseOf(nix) === '買い物.md', 'Mac のパスでも同じ結果になる', baseOf(nix));
    ok(dirOf(nix) === '/Users/x/Documents/amber/', 'Mac のパスのフォルダの部分', dirOf(nix));

    // 空白と全角文字を含むパスを確認する。会社の端末ではよく使われるため。
    const sp = 'C:\\Users\\山田 太郎\\Documents\\amber\\週報 2026.md';
    ok(baseOf(sp) === '週報 2026.md', '空白と全角文字が混ざっても名前を取れる', baseOf(sp));

    // 名前だけ・空文字・null を渡しても、例外が発生しないことを確認する。
    ok(baseOf('ノート.md') === 'ノート.md', 'フォルダの部分が無くても名前を返す');
    ok(baseOf('') === '' && dirOf('') === '', '空文字でも例外が発生しない');
    ok(baseOf(null) === '' && dirOf(null) === '', 'null でも例外が発生しない');
}

console.log('キーボードの右の Enter も、Enter として扱うか');
{
    ok(isEnter({ code: 'Enter' }) === true, 'ふつうの Enter');
    // テンキーの Enter も扱う。会社のキーボードには、テンキーの付いたものが多いためである。
    ok(isEnter({ code: 'NumpadEnter' }) === true, 'テンキーの Enter');
    ok(isEnter({ code: 'Space' }) === false, 'ほかのキーは Enter として扱わない');
    ok(isEnter({ code: 'NumpadAdd' }) === false, 'テンキーのほかのキーも Enter として扱わない');

    // キーの組み合わせの表記。ショートカットの表は Mac の記号で書き、表示する際に OS に合わせて変換する。
    // Windows のキーボードには `⌘` のキーが無いため、Windows では `⌘` を表示しない。
    console.log('キーの組み合わせを、その OS の表記で表示するか');
    ok(keyText('⌘N') === 'Ctrl+N', '⌘ は Ctrl', keyText('⌘N'));
    ok(keyText('⌘⇧O') === 'Ctrl+Shift+O', '組み合わせたキーは + でつなぐ', keyText('⌘⇧O'));
    ok(keyText('⌥') === 'Alt', '⌥ は Alt', keyText('⌥'));
    ok(keyText('⌃') === 'Ctrl', '⌃ も Ctrl', keyText('⌃'));
    ok(keyText('F12') === 'F12', '記号の無いキーは、そのまま表示する', keyText('F12'));
    ok(keyText('Esc') === 'Esc', 'Esc もそのまま表示する', keyText('Esc'));
    ok(keyText('⌘←') === 'Ctrl+←', '矢印は、どちらの OS でも矢印のまま表示する', keyText('⌘←'));
    ok(keyText('⌥ 押し') === 'Alt 押し',
        '記号のあとの説明の語は、+ でつながない（キーではないため）', keyText('⌥ 押し'));
    ok(keyText('') === '' && keyText(undefined) === '', 'キーが無くても例外が発生しない');
    ok(!/[⌘⌃⇧⌥]/.test(
        ['⌘N', '⌘⇧O', '⌘/', '⌘⇧/', '⌘←', '⌘→', '⌘⇧P', '⌘E', '⌘D', '⌘S']
            .map(keyText).join(' ')),
        'Mac の記号が1つも残らない');

    // 画像のパスから URL への変換。`'file://' + パス` の形で作ると、Windows のパスで画像を読めない。
    // `C:\…` の `C:` がホスト名として解釈され、「この画像は読めません」と表示されるためである。
    console.log('画像のパスを、画像に渡せる URL にするか');
    ok(fileURL('/Users/t/Documents/amber/attachments/01.png')
        === 'file:///Users/t/Documents/amber/attachments/01.png',
        'Mac のパスは、斜線3本の URL になる');
    ok(fileURL('C:\\Users\\t502960\\Documents\\amber\\attachments\\01_rag_start.png')
        === 'file:///C:/Users/t502960/Documents/amber/attachments/01_rag_start.png',
        'Windows のパスは、円記号を斜線に変換し、先頭に斜線を1本足す',
        fileURL('C:\\Users\\t502960\\Documents\\amber\\attachments\\01_rag_start.png'));
    ok(!fileURL('C:\\Users\\t\\画像.png').includes('%5C'),
        '円記号は %5C のまま残さない',
        fileURL('C:\\Users\\t\\画像.png'));
    ok(fileURL('\\\\server\\share\\画像.png').startsWith('file://server/share/'),
        'ネットワークのパスは、斜線2本のまま（ホスト名が入るため）',
        fileURL('\\\\server\\share\\画像.png'));
    ok(fileURL('/Users/t/あ い/画像.png') === 'file:///Users/t/%E3%81%82%20%E3%81%84/%E7%94%BB%E5%83%8F.png',
        '空白と日本語は、エスケープする',
        fileURL('/Users/t/あ い/画像.png'));
    ok(fileURL('') === 'file:///', 'パスが無くても例外が発生しない');

    // パスをつないだ結果が、正しい URL になるかを確認する（アプリと同じ順で呼ぶ）。
    console.log('ノートと同じフォルダの画像を、パスからたどれるか');
    const dir = dirOf('C:\\Users\\t502960\\Documents\\amber\\手順.md');
    ok(dir === 'C:\\Users\\t502960\\Documents\\amber\\', 'パスのフォルダの部分を取れる', dir);
    ok(fileURL(dir + 'attachments/01_rag_start.png')
        === 'file:///C:/Users/t502960/Documents/amber/attachments/01_rag_start.png',
        'ノートと同じフォルダの attachments へつながる',
        fileURL(dir + 'attachments/01_rag_start.png'));
}

// パスを短く表示する関数も、Windows のパスを区切れることを確認する（依頼 596・603）。
// `/` だけで分割する関数は、Windows のパスを分割せずに返し、画面には横に長い1行が表示される。
console.log('パスを、1行に収まる形にできるか');
{
    const cut = src.indexOf('function shortPath(at)');
    const end = src.indexOf('\n}', cut) + 2;
    if (cut < 0 || end < 2) {
        console.error('gui/screen/ から shortPath を切り出せません');
        process.exit(2);
    }
    const make = (root) => (0, eval)(
        '(function (state) {\n' + src.slice(cut, end) + '\nreturn shortPath;\n})'
    )({ root });

    const winHome = make('C:\\Users\\t502960\\Documents\\amber');
    ok(winHome('C:\\Users\\t502960\\Documents\\OneNote') === '~\\Documents\\OneNote',
        'Windows のホームフォルダの下は ~ に置き換えて表示する', winHome('C:\\Users\\t502960\\Documents\\OneNote'));
    const deep = winHome('C:\\Users\\t502960\\Documents\\a\\b\\c\\d\\OneNote');
    ok(deep.includes('…') && deep.endsWith('d\\OneNote'),
        '深い Windows のパスは、途中を … にする', deep);
    ok(!deep.includes('/'), '区切りは、そのパスが使っている文字のまま', deep);

    const macHome = make('/Users/taketan/Documents/amber');
    ok(macHome('/Users/taketan/Documents/OneNote') === '~/Documents/OneNote',
        'Mac のホームフォルダの下も ~ に短縮する', macHome('/Users/taketan/Documents/OneNote'));
    const deepMac = macHome('/Users/taketan/a/b/c/d/e/f');
    ok(deepMac.includes('…') && !deepMac.includes('\\'),
        '深い Mac のパスも … にする（円記号は混ぜない）', deepMac);
    // ホームフォルダの外のパスは、そのまま表示する。
    // `~` を付けると、ホームフォルダの中の場所に見えるためである。
    ok(winHome('D:\\share\\notes') === 'D:\\share\\notes',
        'ホームフォルダの外は、そのまま表示する', winHome('D:\\share\\notes'));
}

// F5 で画面を読み直す（依頼 604）。どこに入力していても動作することを確認する。
// `fs.watch` は監視中のフォルダが削除されると停止し、画面が古いまま残るため、手動で読み直す操作を用意している。
console.log('F5 で読み直せるか');
{
    // どこで入力していても動作させるキーは anywhereKey が処理する。関数の先頭から Esc の処理の手前までを切り出す。
    const mark = 'function anywhereKey(e) {';
    const head = src.indexOf(mark) + mark.length;
    const stop = src.indexOf("if (e.code === 'Escape')", head);
    if (head < mark.length || stop < 0) {
        console.error('gui/screen/ から anywhereKey の処理の先頭を切り出せません');
        process.exit(2);
    }
    const body = src.slice(head, stop);
    let asked = 0;
    let zenned = 0;
    const box = {
        el: () => ({ contains: () => false }),
        cmdRefresh: () => { asked++; },
        setZen: () => { zenned++; },
        zen: false,
    };
    // eslint-disable-next-line no-eval
    const press = (0, eval)('(function (box) { with (box) { return function (e) {\n'
        + body + '\n}; } })')(box);
    const ev = (code, more) => {
        let stopped = 0;
        press({ code, target: {}, preventDefault: () => { stopped++; },
                metaKey: false, ctrlKey: false, shiftKey: false, ...(more || {}) });
        return stopped;
    };

    asked = 0;
    ok(ev('F5') === 1 && asked === 1, 'F5 で読み直す', asked);
    asked = 0;
    ok(ev('KeyR', { ctrlKey: true }) === 1 && asked === 1, 'Ctrl+R でも読み直す', asked);
    asked = 0;
    ok(ev('KeyR', { metaKey: true }) === 1 && asked === 1, '⌘R でも読み直す', asked);
    // ⇧ を加えた組み合わせは処理しない。別のショートカットに割り当てているためである。
    asked = 0;
    ok(ev('KeyR', { ctrlKey: true, shiftKey: true }) === 0 && asked === 0,
        'Ctrl+⇧+R は処理しない', asked);
    asked = 0;
    ok(ev('KeyR') === 0 && asked === 0, '修飾キーの無い R は文字として入力する', asked);
    // ほかのキーの処理が変わっていないかを確認する。
    asked = 0; zenned = 0;
    ok(ev('F12') === 1 && zenned === 1 && asked === 0, 'F12 は今までどおり', [zenned, asked]);
}

// 消えたノートのタブは、一覧を読み直したあとの `reload` で一度だけ確認して閉じる（依頼 612）。
// ノートを削除する操作は4つあり、4か所に同じ処理を書くと書き忘れが起きるためである。
console.log('消えたノートのタブを残さないか');
{
    const load = screenFunction('async function reload(');
    const took = load.indexOf('\n        state.notes = notes;');
    ok(took > 0 && load.indexOf('\n        dropGoneTabs();') > took, '一覧を読み直したあとに確認する');

    // `dropGoneTabs` を模擬のタブで実行する。`did` には、呼び出された関数の名前が順に入る。
    const run = (paths, showing, notes, more) => {
        const did = [];
        const note = (name) => (...a) => { did.push([name, ...a]); };
        const box = {
            state: { notes: notes.map((path) => ({ path })), open: { path: showing }, dirty: true, placeTrouble: {}, ...more },
            tabs: paths.map((path) => ({ path })), showing,
            trail: paths.slice(), trailAt: paths.length - 1,
            incomings: Object.fromEntries(paths.map((path) => [path, {}])),
            rememberTabs: () => {}, drawStrip: () => {}, applyView: () => {},
            openNote: note('openNote'), closeTab: note('closeTab'), saveTab: note('saveTab'), save: note('save'),
        };
        // eslint-disable-next-line no-eval
        (0, eval)('(function (box) { with (box) {\n' + screenFunction('function slashed(') + screenFunction('function within(')
            + screenFunction('function dropGoneTabs()') + '\ndropGoneTabs();\n} })')(box);
        return { ...box, did, left: box.tabs.map((t) => t.path).join('|') };
    };

    let r = run(['/n/a.md', '/n/b.md', '/n/c.md'], '/n/c.md', ['/n/a.md', '/n/c.md']);
    ok(r.left === '/n/a.md|/n/c.md', '一覧に無いノートのタブだけを閉じる', r.left);
    ok(r.trail.join('|') === '/n/a.md|/n/c.md' && r.trailAt === 1, '表示の履歴からも除き、履歴の位置をずらす', [r.trail, r.trailAt]);
    ok(!('/n/b.md' in r.incomings) && r.did.length === 0, '表示中のノートは開き直さず、保存もしない', r.did);

    // タブは保存せずに閉じる。編集中の内容をファイルへ保存すると、削除したノートが再び作成されるためである。
    r = run(['/n/a.md', '/n/b.md'], '/n/b.md', ['/n/a.md']);
    ok(JSON.stringify(r.did) === '[["openNote","/n/a.md",{"keep":true}]]',
        '表示中のノートが消えた場合は、保存せずに左隣のタブを開く', r.did);
    r = run(['/n/a.md'], '/n/a.md', []);
    ok(r.left === '' && r.state.open === null && r.state.dirty === false && r.did.length === 0,
        'すべて消えた場合は、保存せずに何も開いていない状態にする', [r.left, r.state, r.did]);

    // 外付けのディスクを外した場合など、保存ディレクトリを読み取れないだけのときは、タブを閉じない。
    r = run(['/n/a.md', '/外/b.md', '/外2/c.md'], '/n/a.md', ['/n/a.md'], { placeTrouble: { '/外': '読めません' } });
    ok(r.left === '/n/a.md|/外/b.md', '読み取りに問題がある保存ディレクトリの下のタブは閉じない', r.left);
    // Windows のパスは `\\` で区切られ、保存ディレクトリからのつなぎ目だけが `/` になる場合もある。
    for (const at of ['D:\\外\\b.md', 'D:\\外/b.md', 'D:\\外\\下\\b.md']) {
        r = run(['C:\\n\\a.md', at, 'D:\\外2\\c.md'], 'C:\\n\\a.md', ['C:\\n\\a.md'], { placeTrouble: { 'D:\\外': '読めません' } });
        ok(r.left === 'C:\\n\\a.md|' + at, 'Windows のパスでも、読み取れない保存ディレクトリの下のタブは閉じない（' + at + '）', r.left);
    }
    r = run(['/別/a.md'], '/別/a.md', [], { guest: { path: '/別/a.md' } });
    ok(r.left === '/別/a.md', '単発で開いているノートのタブは閉じない', r.left);
}

// コンテキストメニューは、タイトル・一覧の行・⋯ のどこから開いても同じにする（依頼 612）。
// 同じノートに対する操作のためである。
console.log('コンテキストメニューが、右クリックした場所によらず同じか');
{
    const four = ['タイトルを直す', 'ファイル名をコピー', '場所をコピー'];
    for (const name of four) {
        ok(new RegExp("name: '" + name + "'[^}]*menu: true").test(src)
           || new RegExp("name: '" + name + "',[\\s\\S]{0,120}menu: true").test(src),
           '「' + name + '」はコマンドの表にある（＝どのコンテキストメニューにも表示される）');
    }
    // タイトルのコンテキストメニューは、独自のメニューを作らない。作ると、
    // メニューが2種類になるため。
    const at = src.indexOf("el('title').addEventListener('contextmenu'");
    ok(at > 0, 'タイトルにコンテキストメニューの処理がある');
    const body = src.slice(at, src.indexOf('});', at));
    ok(body.includes('openMenu('), 'タイトルの右クリックは、同じメニューを呼ぶ', body.slice(0, 200));
    ok(!body.includes('popMenu('), 'タイトルの右クリックは、独自のメニューを作らない', body.slice(0, 200));
}

// マウスカーソルを乗せた行を選択中にする（依頼 613）。
// 「はい」にカーソルを乗せても「いいえ」が強調されたままだと、削除の確認で利用者が誤った判断をするためである。
console.log('ダイアログは、マウスカーソルを乗せると選択中の行が移るか');
{
    // 行に処理を付ける部分を切り出し、模擬の3行で実行する。`at` は、キーボードと共用する選択中の行の番号である。
    const sheet = src.indexOf('row.onclick = () => closeSheet(');
    const from = src.lastIndexOf("for (const row of list.querySelectorAll('.it')) {", sheet);
    const to = src.indexOf('\n        }\n', sheet);
    if (sheet < 0 || from < 0 || to < 0) { console.error('gui/screen/ から、ダイアログの行の処理を切り出せません'); process.exit(2); }
    const rows = [0, 1, 2].map((n) => {
        const on = new Set(n === 0 ? ['on'] : []);
        return { dataset: { n: String(n) }, on, classList: { add: (c) => on.add(c), remove: (c) => on.delete(c) } };
    });
    // `innerHTML` は用意しない。書き込むと、描画し直したことを `drawn` に記録する。
    let drawn = 0;
    const list = {
        querySelectorAll: () => rows, querySelector: () => rows.find((r) => r.on.has('on')) || null,
        set innerHTML(v) { drawn += 1; },
    };
    let picked = null;
    // eslint-disable-next-line no-eval
    const now = (0, eval)('(function (list, pickable, closeSheet) {\nlet at = 0;\n'
        + src.slice(from, to + 11) + '\nreturn () => at;\n})')(
        list, [{ value: 'いいえ' }, { value: 'はい' }, { value: 'やめる' }], (v) => { picked = v; });
    const lit = () => rows.map((r) => (r.on.has('on') ? 1 : 0)).join('');
    rows[1].onmouseenter();
    ok(now() === 1, 'カーソルを乗せた行を選択中にする（キーボードと同じ変数を更新する）', now());
    ok(lit() === '010', '強調の表示を、カーソルを乗せた行に移す', lit());
    rows[1].onmouseenter();
    ok(now() === 1 && lit() === '010' && drawn === 0, '同じ行に乗せ直しても変わらず、一覧を描画し直さない', [now(), lit(), drawn]);
    rows[2].onclick();
    ok(picked === 'やめる', '押下した行の値でダイアログを閉じる', picked);
}

// コードブロックは本文の幅に合わせず、押下するだけでコピーできる（依頼 614）。
console.log('コードブロック');
{
    const css = fs.readFileSync(path.join(__dirname, '..', 'gui', 'index.html'), 'utf8');
    ok(/#read pre \{[^}]*max-width: 100%/s.test(css), 'コードブロックは画面の幅いっぱいまで使う', '');
    ok(/#read table \{[^}]*max-width: 100%/s.test(css), '表も画面の幅いっぱいまで使う', '');
    ok(/#read pre \.cp \{/.test(css), 'コピーのラベルの表示位置が定義されている');
    ok(/#read pre:hover \.cp/.test(css), 'カーソルを乗せたときだけ表示する');

    const at = src.indexOf('function codeOf(pre)');
    ok(at > 0, 'コードブロックの中の文字を返す関数がある');
    const body = src.slice(at, src.indexOf('\n}', at));
    // コピーする文字は、画面の表示から取得しない。表示画面のコードブロックは色付け後の HTML で、
    // 改行が `<br>`、空白が `&nbsp;` になっているためである。
    ok(body.includes('dataset.md'), '元の文字（data-md）から返す', body.slice(0, 200));
    ok(/`\{3,\}/.test(body), '前後の ``` は除く');
    ok(body.includes('\\u00a0'), '色付けの &nbsp; を空白に戻す（元の文字が無いとき）');
}

// コードブロック（``` ）を挿入するボタン（依頼 618）。
// すぐ上に「コード」という画面のラベルがあり、区別できるように、ボタンの名前は「コードブロック」とする。
console.log('コードブロックを挿入するボタン');
{
    ok(/\['コードブロック', '',/.test(src), '書式のボタンの列に「コードブロック」がある');
    ok(/\['折りたたみ', '',/.test(src), '書式のボタンの列に「折りたたみ」がある');
    // 位置は「注記」の右とする（本人が決めた位置）。
    const from = src.indexOf('const MARKS = [');
    const to = src.indexOf('\n];\n', from);
    if (from < 0 || to < 0) { console.error('gui/screen/ から MARKS を切り出せません'); process.exit(2); }
    const band = src.slice(from, to);
    const note = band.indexOf("['注記'");
    const fence = band.indexOf("['コードブロック'");
    ok(note >= 0 && fence >= 0 && note < fence, '「注記」の右に並ぶ', [note, fence]);
    // 「コード」という名前のボタンは置かない。画面のラベルと同じ名前になるためである。
    ok(!/\['コード', '',/.test(band), '書式のボタンの列に「コード」という名前のボタンは置かない（画面のラベルと重なる）', '');

    // コードブロックも折りたたみも、1つの関数（`putBlock`）で挿入する。
    // 関数が2つに分かれると、片方だけを修正したときにもう片方が壊れるためである。
    const at = src.indexOf('function putBlock(text, caret)');
    ok(at > 0, '挿入する関数がある');
    const body = src.slice(at, src.indexOf('\n}', at));
    // 行の途中に挿入する場合は、先に改行する。``` も <details> も、行頭に無いと
    // ただの文字として扱われ、ブロックにならないためである。
    ok(/getLineContent/.test(body), '入力中の行に文字があるかを確認する', body.slice(0, 200));
    ok(/before\.trim\(\) \? '\\n' : ''/.test(body), '文字があるときだけ、先に改行する', body.slice(0, 200));
    ok(/head\.length \+ caret/.test(body), 'caret はブロックの中に置く', body.slice(0, 250));
    ok(/putBlock\('```/.test(src), 'コードブロックは、その関数を通る');
    ok(/putBlock\(FOLD/.test(src), '折りたたみも、その関数を通る');
}

// OS の機能へ渡すパスは、区切りの文字をそろえる（依頼 714）。`C:\…\OneNote/次期情報` のように区切りの
// 混ざったパスは、ファイルの読み書きには使えるが、エクスプローラと削除の機能が受け付けない。
console.log('OS の機能へ渡すパスの、区切りをそろえるか');
{
    const mainSrc = fs.readFileSync(path.join(__dirname, '..', 'gui', 'main.js'), 'utf8');
    const cut = mainSrc.indexOf('function osPath(at)');
    const end = mainSrc.indexOf('\n}', cut) + 2;
    if (cut < 0 || end < 2) {
        console.error('gui/main.js から osPath を切り出せません');
        process.exit(2);
    }
    // eslint-disable-next-line no-eval
    const osPath = (0, eval)(mainSrc.slice(cut, end) + '\nosPath');

    // 画面側（gui/screen/）と `main.js` には同じ `osPath` があり、2つが同じ結果を返すかを確認する。
    // 同梱する側（crmaine）は `amber:trash` を独自に実装しており、`main.js` の処理を通らないためである。
    const rcut = src.indexOf('function osPath(at)');
    const rend = src.indexOf('\n}', rcut) + 2;
    if (rcut < 0 || rend < 2) {
        console.error('gui/screen/ から osPath を切り出せません');
        process.exit(2);
    }
    // eslint-disable-next-line no-eval
    const osPath2 = (0, eval)(src.slice(rcut, rend) + '\nosPath');

    const mixed = 'C:\\Users\\tP41927\\Documents\\OneNote/次期情報';
    ok(osPath(mixed) === 'C:\\Users\\tP41927\\Documents\\OneNote\\次期情報',
        '混ざった区切りを、円記号にそろえる', osPath(mixed));
    ok(!osPath(mixed).includes('/'), '斜線が1つも残らない', osPath(mixed));
    ok(osPath('C:/Users/t/a/b') === 'C:\\Users\\t\\a\\b',
        '斜線だけの Windows のパスもそろえる', osPath('C:/Users/t/a/b'));
    // 会社で毎日使うネットワークのパス（`\\\\server\\share`）も確認する。
    ok(osPath('\\\\server\\share/資料') === '\\\\server\\share\\資料',
        'ネットワークのパスもそろえる（先頭の円記号2つは残す）',
        osPath('\\\\server\\share/資料'));
    // Mac のパスは変換しない。円記号は Mac ではファイル名に使える文字であり、
    // 区切りに変換すると別のノートを指すためである。
    ok(osPath('/Users/taketan/Documents/cian/仕事') === '/Users/taketan/Documents/cian/仕事',
        'Mac のパスは、そのまま', osPath('/Users/taketan/Documents/cian/仕事'));
    ok(osPath('/Users/t/a\\b.md') === '/Users/t/a\\b.md',
        'Mac のファイル名の円記号は、区切りに変換しない', osPath('/Users/t/a\\b.md'));
    // 空のパスには空文字を返す。`path.normalize('')` は `.`（現在のディレクトリ）を返し、
    // 削除の機能に `.` を渡すと、作業中のディレクトリが削除されるためである。
    ok(osPath('') === '' && osPath(null) === '' && osPath(undefined) === '' && osPath('  ') === '',
        '空のパスは、空のまま（現在のディレクトリを指さない）');

    // 画面側と `main.js` の2つの関数が、同じ結果を返すかを確認する。
    const same = ['C:\\a/b', 'C:/a/b', '\\\\s\\h/x', '/Users/t/a', '/Users/t/a\\b', '', '  ', null]
        .every((v) => osPath(v) === osPath2(v));
    ok(same, '画面側と main.js の osPath が、同じ結果を返す', '');

    // 呼び出す側が、変換前のパスを渡していないかを確認する。
    ok(/shell\.trashItem\(target\)/.test(mainSrc), 'ごみ箱には、そろえたパスを渡す');
    ok(/shell\.showItemInFolder\(target\)/.test(mainSrc),
        'エクスプローラでの表示にも、そろえたパスを渡す');
    ok(!/shell\.trashItem\(String\(at\)\)/.test(mainSrc), '変換前のパスを渡す処理が残っていない');

    // 画面からは、1つの関数を通して呼び出す。11か所がそれぞれ `window.amber.trash` を
    // 直接呼び出すと、新しく追加した箇所でパスの変換を忘れるためである。
    ok(/const toBin = \(at\) => window\.amber\.trash\(osPath\(at\)\);/.test(src),
        'ごみ箱へ入れる関数は1つ（toBin）', '');
    ok(/const revealAt = \(at\) => window\.amber\.reveal\(osPath\(at\)\);/.test(src),
        'エクスプローラで表示する関数も1つ（revealAt）', '');
    const raw = (src.match(/window\.amber\.trash\(/g) || []).length
        + (src.match(/window\.amber\.reveal\(/g) || []).length;
    ok(raw === 2, '画面に、直接の window.amber.trash / reveal の呼び出しが残っていない（関数の定義だけ）', raw);
}

// OS の削除の機能が受け付けなかったフォルダは、利用者に確認してから完全に削除する（依頼 714）。
// ノートの削除（`cmdDelete` と `manyDelete`）と同じ「完全に削除しますか」の確認を使う。
async function railDropTest() {
    console.log('ごみ箱へ入れられなかったフォルダを、削除する方法があるか');
    // `railDrop` を模擬の環境で実行する。`did` には、確認の文と core への依頼が順に入る。
    const run = async (what, trashed, answers) => {
        const did = [];
        const box = {
            state: { places: [{ name: '会社', dir: 'C:\\n' }], dest: {}, open: {} }, BIN: 'ごみ箱',
            underRail: () => [{}, {}], bookLabel: (w) => w, rootOf: () => 'C:\\n',
            askYes: async (text) => { did.push(['確認', text]); return answers.shift(); },
            toBin: async () => trashed, noBin: () => true, markNoBin: (v) => did.push(['記録', v]),
            ask: async (method, params) => { did.push([method, params]); return {}; },
            say: () => {}, applyView: () => {}, reload: async () => {}, why: (e) => String(e),
        };
        // eslint-disable-next-line no-eval
        await (0, eval)('(function (box) { with (box) {\n' + screenFunction('function slashed(')
            + screenFunction('function within(') + screenFunction('function relOf(')
            + screenFunction('async function railDrop(') + '\nreturn railDrop;\n} })')(box)('book', what);
        return did;
    };
    const kinds = (did) => did.map((d) => d[0]).join('→');

    let did = await run('C:\\n/仕事', true, [true, true]);
    ok(kinds(did) === '確認→記録' && did[1][1] === false, 'ごみ箱へ入れられたときは、削除せず、ごみ箱が無いという記録を戻す', did);
    did = await run('C:\\n/仕事', { why: '使えません' }, [true, true]);
    ok(kinds(did) === '確認→記録→確認→book', '入れられなかったときは、もう一度確認してから core に削除させる', did);
    ok(did[1][1] === true, 'ごみ箱が無いことを記録する', did[1]);
    ok(/完全に削除しますか/.test(did[2][1]) && /削除すると元に戻せません/.test(did[2][1]), '完全に削除することと、元に戻せないことを表示する', did[2]);
    ok(JSON.stringify(did[3][1]) === JSON.stringify({ path: 'C:\\n', book: '仕事', drop: true }),
        '保存ディレクトリからの相対パスで、選択したフォルダだけを削除する', did[3]);
    did = await run('C:\\n/仕事', { why: '使えません' }, [true, false]);
    ok(kinds(did) === '確認→記録→確認', '確認で断った場合は、削除しない', did);
    did = await run('C:\\n/仕事', true, [false]);
    ok(kinds(did) === '確認', '最初の確認で断った場合は、ごみ箱へも入れない', did);
    // 保存ディレクトリそのものは削除しない。core の `drop` は、中のノートもすべて削除するためである。
    did = await run('C:\\n', { why: '使えません' }, [true, true]);
    ok(!did.some((d) => d[0] === 'book'), '保存ディレクトリそのものは、ごみ箱へ入れられなくても削除しない', did);
}

// 左の列のフォルダの名前は、パスの最後の要素で表示する（依頼 596）。
console.log('左の列のフォルダ名が、パス全体にならないか');
{
    ok(!/b\.split\('\/'\)\.pop\(\)/.test(src),
        "フォルダ名を split('/') で取る処理が残っていない", '');
    const cut = src.indexOf('function leafOf(path)');
    const end = src.indexOf('\n}', cut) + 2;
    if (cut < 0 || end < 2) {
        console.error('gui/screen/ から leafOf を切り出せません');
        process.exit(2);
    }
    // eslint-disable-next-line no-eval
    const leafOf = (0, eval)(src.slice(cut, end) + '\nleafOf');
    const win = 'C:\\Users\\tP41927\\Documents\\OneNote\\次期情報';
    ok(leafOf(win) === '次期情報', 'Windows のパスでも最後の要素だけを表示する', leafOf(win));
    const mixed = 'C:\\Users\\tP41927\\Documents\\OneNote/次期情報/サブ';
    ok(leafOf(mixed) === 'サブ', '区切りが混ざっていても最後の要素だけを表示する', leafOf(mixed));
}

// 保存ディレクトリを外したときは、外した保存ディレクトリの下のノートのタブを閉じる。
// `p.dir + '/'` だけで判定すると、Windows のパスはどれも「外の場所」になり、タブが残る。
async function dropTest() {
    console.log('保存ディレクトリを外すと、その下のタブを閉じるか');
    const cut = (head) => {
        const at = src.indexOf(head);
        if (at < 0) { console.error('gui/screen/ から切り出せません: ' + head); process.exit(2); }
        return src.slice(at, src.indexOf('\n}', at) + 2);
    };
    const dropSrc = cut('async function placeDrop(p) {');
    const helpers = src.indexOf('function within(') < 0 ? '' : cut('function slashed(') + '\n' + cut('function within(');
    const run = async (places, paths, open, dest) => {
        const box = {
            state: { places: places.slice(), notes: [], open: open ? { path: open } : null, dest },
            tabs: paths.map((path) => ({ path })),
            askYes: async () => true, say: () => {}, shortPath: (x) => x,
            rememberTabs: () => {}, applyView: () => {}, savePlaces: () => {},
            rewatch: async () => {}, reload: async () => {},
        };
        const env = new Proxy(box, {
            has: (t, k) => k in t,
            get: (t, k) => t[k],
            set: (t, k, v) => { t[k] = v; return true; },
        });
        // eslint-disable-next-line no-eval
        const fn = (0, eval)('(function (box) { with (box) {\n' + helpers + '\n' + dropSrc
            + '\nreturn placeDrop;\n} })')(env);
        await fn(places[0]);
        return box;
    };

    const work = 'C:\\Users\\t502960\\Documents\\amber';
    const home = 'C:\\Users\\t502960\\Documents\\家';
    const got = await run(
        [{ name: '会社', dir: work }, { name: '家', dir: home }],
        [work + '\\仕事\\週報.md', work + '/混在.md', home + '\\買い物.md', work + '2\\別.md'],
        work + '\\仕事\\週報.md',
        { kind: 'book', what: work + '\\仕事' });
    const left = got.tabs.map((t) => t.path);
    ok(!left.includes(work + '\\仕事\\週報.md'), 'Windows のパスのタブを閉じる', left);
    ok(!left.includes(work + '/混在.md'), '区切りが混ざったパスのタブも閉じる', left);
    ok(left.includes(home + '\\買い物.md'), 'ほかの保存ディレクトリのタブは残す', left);
    // 名前の先頭が同じだけの別のフォルダ（`amber2`）は、中ではない。
    ok(left.includes(work + '2\\別.md'), '名前の先頭が同じだけのフォルダのタブは残す', left);
    ok(got.state.open === null, '開いていたノートを閉じる', got.state.open);
    ok(got.state.dest.kind === 'all', '表示していたフォルダから、すべてのノートに戻る', got.state.dest);

    const mac = await run(
        [{ name: 'a', dir: '/Users/x/amber' }, { name: 'b', dir: '/Users/x/家' }],
        ['/Users/x/amber/仕事/a.md', '/Users/x/家/b.md', '/Users/x/amber2/c.md'], null,
        { kind: 'all', what: '' });
    const macLeft = mac.tabs.map((t) => t.path);
    ok(macLeft.join('|') === '/Users/x/家/b.md|/Users/x/amber2/c.md', 'Mac のパスでも同じ結果になる', macLeft);

    // 保存ディレクトリを入れ子にしない判定（`overlaps`）も、Windows の区切りを扱えるかを確認する。
    // `/` だけで判定すると、保存ディレクトリの中のフォルダを、別の保存ディレクトリとして追加できてしまう。
    console.log('Windows のパスで、保存ディレクトリの入れ子を断るか');
    // eslint-disable-next-line no-eval
    const overlaps = (0, eval)('(function (state) {\n' + helpers + '\n' + cut('function overlaps(')
        + '\nreturn overlaps;\n})')({ places: [{ dir: work }] });
    ok(overlaps(work + '\\仕事'), '保存ディレクトリの中のフォルダは重なる');
    ok(overlaps('C:\\Users\\t502960\\Documents'), '保存ディレクトリの外側のフォルダも重なる');
    ok(overlaps(work), '同じフォルダは重なる');
    ok(!overlaps(work + '2'), '名前の先頭が同じだけのフォルダは重ならない');
    ok(!overlaps(home), '別のフォルダは重ならない');
}

console.log('Windows で、ノートがどの保存ディレクトリにあるかを区別できるか');
{
    const src = screenSource();
    const at = src.indexOf('function placeOf(');
    const rest = src.indexOf('const manyPlaces', at);
    const more = ['slashed', 'within'].map((n) => (src.includes('function ' + n + '(') ? screenFunction('function ' + n + '(') : '')).join('\n');
    // 移動（`moveOp`）が core に渡す引数も確認する。`root` が空の場合、過去バージョンが移動先に引き継がれないためである。
    const asked = [];
    // eslint-disable-next-line no-eval
    const make = (0, eval)('(function (state, ask, afterRename) {\n' + more + '\n' + src.slice(at, rest) + screenFunction('async function moveOp(')
        + '\nreturn { placeOf, rootOf, relOf, moveOp };\n})');
    const env = (dirs) => {
        const places = dirs.map((dir) => ({ dir }));
        return make({ places, root: dirs[0] }, async (op, args) => { asked.push(args.root); return {}; }, () => {});
    };
    const one = 'C:\\Users\\x\\Documents\\amber';
    const two = 'D:\\外';
    const { rootOf, relOf, placeOf, moveOp } = env([one, two]);
    ok(rootOf(two + '\\b.md') === two, '2つ目の保存ディレクトリのノートは、2つ目に入る', rootOf(two + '\\b.md'));
    ok(rootOf(two + '\\仕事\\c.md') === two, 'フォルダの中のノートも同じ', rootOf(two + '\\仕事\\c.md'));
    ok(rootOf(two + '/仕事') === two, 'つなぎ目だけが `/` のフォルダも同じ', rootOf(two + '/仕事'));
    ok(rootOf(one + '\\a.md') === one && placeOf(one + '\\a.md') !== null, '1つ目のノートは1つ目に入る', placeOf(one + '\\a.md'));
    ok(placeOf('D:\\外2\\c.md') === null, '名前の先頭が同じだけのフォルダは含めない', placeOf('D:\\外2\\c.md'));
    ok(relOf(two + '\\仕事\\c.md') === '仕事/c.md', '相対パスは `/` で区切る', relOf(two + '\\仕事\\c.md'));
    ok(relOf(two + '/仕事') === '仕事' && relOf(two) === '', 'フォルダと、保存ディレクトリそのものの相対パス', [relOf(two + '/仕事'), relOf(two)]);
    const inner = env([two, two + '\\仕事']);
    ok(inner.rootOf(two + '/仕事/下') === two + '\\仕事', '入れ子の場合は、内側の保存ディレクトリを返す', inner.rootOf(two + '/仕事/下'));
    const drive = env([one, 'E:\\']);
    ok(drive.rootOf('E:\\d.md') === 'E:\\' && drive.relOf('E:\\下\\d.md') === '下/d.md',
        'ドライブの直下を保存ディレクトリにした場合も区別する', [drive.rootOf('E:\\d.md'), drive.relOf('E:\\下\\d.md')]);
    const share = env([one, '\\\\サーバー\\共用']);
    ok(share.rootOf('\\\\サーバー\\共用\\e.md') === '\\\\サーバー\\共用', 'ネットワークのフォルダも区別する', share.rootOf('\\\\サーバー\\共用\\e.md'));
    const mac = env(['/n', '/外']);
    ok(mac.rootOf('/外/b.md') === '/外' && mac.relOf('/外/下/b.md') === '下/b.md' && mac.relOf('/外/a\\b.md') === 'a\\b.md',
        'Mac のパスの結果は変わらない', [mac.rootOf('/外/b.md'), mac.relOf('/外/a\\b.md')]);
    moveOp(two + '\\b.md', two + '/仕事');
    moveOp(two + '\\b.md', one);
    ok(asked[0] === two && asked[1] === '', '2つ目の中の移動は2つ目の記録を使い、別の保存ディレクトリへの移動では記録を渡さない', asked);
}

console.log('build-win.js の --out に絶対パスを渡したとき、そのフォルダに書き出すか');
{
    const { outDirOf } = require('./build-win.js');
    const got = outDirOf('C:\\amber\\dist', 'C:\\amber\\src', path.win32);
    ok(got === 'C:\\amber\\dist', '絶対パスは、実行したフォルダの下につながない', got);
    const rel = outDirOf('dist', 'C:\\amber\\src', path.win32);
    ok(rel === 'C:\\amber\\src\\dist', '相対パスは、実行したフォルダから数える', rel);
}

dropTest().then(railDropTest).then(() => {
    console.log(bad ? '\n' + bad + ' 件が失敗しました' : '\nすべて成功しました');
    process.exit(bad ? 1 : 0);
}, (e) => { console.error(e); process.exit(2); });
