#!/usr/bin/env node
/* Windows で発生した不具合を、Mac の上で再現して確認する。
 *
 *     node scripts/win-test.js
 *
 * 上の1行目は、依頼の記録ファイルの検査が照合する見出しのため、そのまま残す。
 * この試験は、Windows でだけ起きる不具合を Mac の上で再現して確認する。
 * 次の2つは、Mac では起きない種類の不具合である。
 *
 *   * パスの区切りを `/` だけとして扱うと、Windows のパス（`C:\Users\…`）は
 *     `split('/')` で分割されず、パス全体が返る。その結果、書き出したファイルの
 *     名前がパスになり、画像のフォルダが空になって**画像が1つも表示されない**。
 *   * フルサイズのキーボードは、右の Enter を `NumpadEnter` として送る。
 *     `Enter` だけを見ていると、箇条書きの記号と番号は画面が次の行に続けるのに、
 *     **チェックボックスだけが次の行に作成されない**。
 *
 * どちらも**判断の部分は純粋な関数**のため、パスとキーの値を渡せばこの試験で
 * 検出できる。実機の確認の代わりにはならない（会社の OneDrive にゴミ箱が無い
 * 状態は再現できない）が、不具合の一部はここで防げる。
 *
 * 関数は `gui/renderer.js` から切り出して試す。コピーを試すと、コピーの側だけが
 * 直って本物が直らないため。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'gui', 'renderer.js'), 'utf8');

// **キーの表記の変換は、Windows の `navigator` を渡して試す。** `MAC` は
// `navigator` の値で決まるため、Windows の値を渡してから切り出すと、Mac で
// 実行しても Windows の結果を確認できる。
// 新しい Node.js では `navigator` が読み取り専用で書き換えられないため、
// 切り出したコードの中だけで同じ名前の引数に置き換える。
const keySrc = src.slice(src.indexOf('const MAC ='), src.indexOf('const ask ='));
// eslint-disable-next-line no-eval
const { keyText } = (0, eval)(
    '(function (navigator) {\n' + keySrc + '\nreturn { keyText };\n})'
)({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' });

const from = src.indexOf('const isEnter =');
const to = src.indexOf('const ask =');
if (from < 0 || to < 0 || to < from) {
    console.error('gui/renderer.js から、パスとキーを扱う関数を切り出せません。'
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
    // **フォルダの部分が空になると、画像が1つも表示されないため確認する。**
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
    // **テンキーの Enter も扱う。** 会社のキーボードはフルサイズのことが多いため。
    ok(isEnter({ code: 'NumpadEnter' }) === true, 'テンキーの Enter');
    ok(isEnter({ code: 'Space' }) === false, 'ほかのキーは Enter として扱わない');
    ok(isEnter({ code: 'NumpadAdd' }) === false, 'テンキーのほかのキーも Enter として扱わない');

    // キーの組み合わせの表記
    //
    // **Windows では `⌘` を表示しない。** Windows のキーボードには `⌘` のキーが
    // 無く、表示すると操作できない案内になるため。ショートカットの表は Mac の
    // 記号で書き、表示する際に OS に合わせた表記に変換する。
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

    // 画像のパスから URL への変換
    //
    // **`'file://' + パス` で URL を作らない。** Mac のパス（`/` で始まる）では
    // 偶然に斜線が3本になって正しく読めるが、Windows のパス（`C:\…`）では
    // `C:` がホスト名として解釈され、円記号が `%5C` に変換される。その結果、
    // Windows でだけ「この画像は読めません」と表示されるため。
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

// **パスを短く表示する関数も、Windows のパスを区切れるかを確認する**（依頼 603）。
// `leafOf` でも同じ不具合があった（依頼 596）。`/` だけで分割する関数は、
// Windows のパスを**分割せずにそのまま**返す。画面には横に長い1行として
// 表示されるため、見ただけではパスの不具合だと分からない。
console.log('パスを、1行に収まる形にできるか');
{
    const cut = src.indexOf('function shortPath(at)');
    const end = src.indexOf('\n}', cut) + 2;
    if (cut < 0 || end < 2) {
        console.error('gui/renderer.js から shortPath を切り出せません');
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
    // **ホームフォルダの外のパスは、そのまま表示する。** `~` を付けると、
    // 別の場所に見えるため。
    ok(winHome('D:\\share\\notes') === 'D:\\share\\notes',
        'ホームフォルダの外は、そのまま表示する', winHome('D:\\share\\notes'));
}

// **F5 で画面を読み直す**（依頼 604・本人「保存ディレクトリの
// 中身をごっそり削除したときなど、表示がなかなかアンバー側に伝わらない。
// F5 で更新するとかの機能はほしいね」）。F5 は、Windows の利用者がよく使うキーである。
//
// フォルダの監視（`fs.watch`）は、監視しているフォルダそのものが削除されると
// 停止し、画面だけが古いまま残る。そのため、押下すれば必ず読み直す操作が必要である。
//
// **どこに入力していても有効であること**を確認する。エディタの中にいるときに
// 押下されることが多いキーで、そこで処理されないと「動作しない」と見えるため。
console.log('F5 で読み直せるか');
{
    // **`keydown` を処理する関数は3つある。** 最初に見つかるのは ⌘S を処理する
    // 関数のため、先頭から探すと別の関数を切り出してしまう。そのため目印の行から探す。
    const head = src.indexOf("const inField = e.target === el('find');");
    const stop = src.indexOf("if (e.code === 'Escape')", head);
    if (head < 0 || stop < 0) {
        console.error('gui/renderer.js から keydown の処理の先頭を切り出せません');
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
    // **⇧ を加えた組み合わせは別のショートカットである。** ここで処理すると、
    // そちらのショートカットが動作しなくなるため。
    asked = 0;
    ok(ev('KeyR', { ctrlKey: true, shiftKey: true }) === 0 && asked === 0,
        'Ctrl+⇧+R は処理しない', asked);
    asked = 0;
    ok(ev('KeyR') === 0 && asked === 0, '修飾キーの無い R は文字として入力する', asked);
    // ほかのキーの処理が変わっていないかを確認する。
    asked = 0; zenned = 0;
    ok(ev('F12') === 1 && zenned === 1 && asked === 0, 'F12 は今までどおり', [zenned, asked]);
}

// **消えたノートのタブは残さない**（依頼 612・本人「ゴミ箱にすてたはずの
// ノートがタブの表示に残り続けてしまう」）。
//
// ノートを削除する操作は4つある（⋯ から1件・選択してまとめて・フォルダごと・
// 同期で相手側の削除を反映したとき）。4か所に同じ処理を書くと書き忘れが起きるため、
// 一覧を読み直したあとの `reload` で一度だけ確認する。
console.log('消えたノートのタブを残さないか');
{
    ok(/dropGoneTabs\(\);/.test(src), '一覧を読み直したあとに、一度だけ確認する');
    const at = src.indexOf('function dropGoneTabs()');
    ok(at > 0, 'その関数がある');
    const body = src.slice(at, src.indexOf('\n}', at));
    // **保存せずにタブを閉じる。** `closeTab` は編集中の内容をファイルへ保存するため、
    // 削除したノートが再び作成されてしまう。
    ok(!body.includes('closeTab('), '保存せずに閉じる（削除したノートを再び作成しない）', body.slice(0, 200));
    ok(!body.includes('saveTab('), '編集中の内容をファイルへ保存しない');
    // **一覧に無いことは、削除されたことを意味しない。** 外付けのディスクを
    // 外したときは、タブを閉じない。
    // 関数名が書かれていることだけでなく、読み取った結果を使って除外しているかを
    // 確認する。名前だけを確認すると、結果を使っていない状態を検出できないため。
    ok(/troubled\.some\(/.test(body) && /placeTrouble/.test(body),
       '読み取りに問題がある保存ディレクトリの下のタブは閉じない', body.slice(0, 300));
    ok(body.includes('state.guest'), '単発で開いているノートのタブは閉じない');
    ok(body.includes('trail'), '表示の履歴からも除く');
}

// **コンテキストメニューは、右クリックした場所によらず同じにする**（依頼 612・本人「どちらも同じ
// ポップアップにできる？」）。
//
// 同じノートに対する操作のため、タイトル・一覧の行・⋯ のどこから開いても
// 同じメニューを表示する。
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

// **マウスカーソルを乗せた行を選択中にする**（依頼 613・本人「マウスがオンボード
// されても選択のハイライトが変わらない」）。
//
// 「はい」にカーソルを乗せて押下しているのに「いいえ」が強調されたままだと、
// ゴミ箱へ入れる確認で利用者が誤った判断をするため。
console.log('ダイアログは、マウスカーソルを乗せると選択中の行が移るか');
{
    const at = src.indexOf("row.onclick = () => closeSheet(");
    ok(at > 0, 'ダイアログの行に押下の処理がある');
    const body = src.slice(at, at + 900);
    ok(body.includes('row.onmouseenter'), 'カーソルを乗せたときも処理する', body.slice(0, 120));
    ok(/at = k/.test(body), 'カーソルを乗せた行を選択中にする（キーボードと同じ変数を更新する）');
    ok(/classList\.remove\('on'\)/.test(body) && /classList\.add\('on'\)/.test(body),
       '強調の表示だけを移す（1行ごとに描画し直さない）');
}

// **コードブロックは本文の幅に合わせず、押下するだけでコピーできる**（依頼 614）。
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
    // **画面の表示から文字を取得しない。** 表示画面のコードブロックは色付け後の
    // HTML で、改行が `<br>`、空白が `&nbsp;` になっているため。
    ok(body.includes('dataset.md'), '元の文字（data-md）から返す', body.slice(0, 200));
    ok(/`\{3,\}/.test(body), '前後の ``` は除く');
    ok(body.includes('\\u00a0'), '色付けの &nbsp; を空白に戻す（元の文字が無いとき）');
}

// **コードブロック（``` ）を挿入するボタン**（依頼 618）。
//
// ボタンの名前は「コードブロック」とし、「コード」とはしない。書式のボタンの列の
// すぐ上に「コード」という画面のラベルがあり、同じ名前が2つあると押下する前に
// どちらの機能か分からないため。
console.log('コードブロックを挿入するボタン');
{
    ok(/\['コードブロック', '',/.test(src), '書式のボタンの列に「コードブロック」がある');
    ok(/\['折りたたみ', '',/.test(src), '書式のボタンの列に「折りたたみ」がある');
    // 位置は「注記」の右とする（本人が決めた位置）。
    const band = src.slice(src.indexOf('const MARKS = ['), src.indexOf('/// いま打っているのは表示画面か'));
    ok(band.indexOf("['注記'") < band.indexOf("['コードブロック'"), '「注記」の右に並ぶ', '');
    // **「コード」という名前のボタンは置かない。** 画面のラベルと同じ名前になるため。
    ok(!/\['コード', '',/.test(band), '書式のボタンの列に「コード」という名前のボタンは置かない（画面のラベルと重なる）', '');

    // **ブロックを挿入する処理は1つの関数（`putBlock`）にまとめる。** コードブロックも
    // 折りたたみも同じ確認を通る。関数が2つに分かれると、片方だけを修正したときに
    // もう片方が壊れるため。
    const at = src.indexOf('function putBlock(text, caret)');
    ok(at > 0, '挿入する関数がある');
    const body = src.slice(at, src.indexOf('\n}', at));
    // **行の途中に挿入すると、ブロックにならない。** ``` も <details> も行頭に
    // 無いとただの文字として扱われ、ブロックが始まらずに次の行まで取り込まれるため。
    ok(/getLineContent/.test(body), '入力中の行に文字があるかを確認する', body.slice(0, 200));
    ok(/before\.trim\(\) \? '\\n' : ''/.test(body), '文字があるときだけ、先に改行する', body.slice(0, 200));
    ok(/head\.length \+ caret/.test(body), 'caret はブロックの中に置く', body.slice(0, 250));
    ok(/putBlock\('```/.test(src), 'コードブロックは、その関数を通る');
    ok(/putBlock\(FOLD/.test(src), '折りたたみも、その関数を通る');
}

// **OS の機能へ渡すパスは、区切りの文字をそろえる**（依頼 714）。
//
// 画面の側は保存ディレクトリと中のパスを `/` でつなぐため、Windows では
// `C:\Users\…\OneNote/次期情報` のように**区切りの混ざったパス**になる。
// ファイルの読み書きはこのパスでも成功するが、ごみ箱とエクスプローラは
// 受け付けない。そのため、フォルダをごみ箱へ入れる確認で「はい」を押下しても
// 何も起きない。Mac では起きない不具合である。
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

    // **画面側（renderer.js）にも同じ関数がある。** 同梱する側（crmaine）は
    // `amber:trash` を独自に実装しているため、`main.js` だけを直しても crmaine の
    // 中の amber には反映されない。2つの関数は**食い違う可能性がある**ため、
    // 同じ結果を返すかをここで確認する。
    const rcut = src.indexOf('function osPath(at)');
    const rend = src.indexOf('\n}', rcut) + 2;
    if (rcut < 0 || rend < 2) {
        console.error('gui/renderer.js から osPath を切り出せません');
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
    // **会社で毎日使うネットワークのパス**（`\\\\server\\share`）も確認する。
    ok(osPath('\\\\server\\share/資料') === '\\\\server\\share\\資料',
        'ネットワークのパスもそろえる（先頭の円記号2つは残す）',
        osPath('\\\\server\\share/資料'));
    // Mac のパスは変換しない。円記号は Mac では**ファイル名に使える文字**であり、
    // 区切りに変換すると別のノートを指すため。
    ok(osPath('/Users/taketan/Documents/cian/仕事') === '/Users/taketan/Documents/cian/仕事',
        'Mac のパスは、そのまま', osPath('/Users/taketan/Documents/cian/仕事'));
    ok(osPath('/Users/t/a\\b.md') === '/Users/t/a\\b.md',
        'Mac のファイル名の円記号は、区切りに変換しない', osPath('/Users/t/a\\b.md'));
    // **空のパスには空文字を返す。** `path.normalize('')` は `.`（現在のディレクトリ）
    // を返し、それをごみ箱へ渡すと作業中のディレクトリが削除されるため。
    ok(osPath('') === '' && osPath(null) === '' && osPath(undefined) === '' && osPath('  ') === '',
        '空のパスは、空のまま（現在のディレクトリを指さない）');

    // **2つの関数が、同じ結果を返すかを確認する。**
    const same = ['C:\\a/b', 'C:/a/b', '\\\\s\\h/x', '/Users/t/a', '/Users/t/a\\b', '', '  ', null]
        .every((v) => osPath(v) === osPath2(v));
    ok(same, '画面側と main.js の osPath が、同じ結果を返す', '');

    // 呼び出す側が、変換前のパスを渡していないかを確認する。
    ok(/shell\.trashItem\(target\)/.test(mainSrc), 'ごみ箱には、そろえたパスを渡す');
    ok(/shell\.showItemInFolder\(target\)/.test(mainSrc),
        'エクスプローラでの表示にも、そろえたパスを渡す');
    ok(!/shell\.trashItem\(String\(at\)\)/.test(mainSrc), '変換前のパスを渡す処理が残っていない');

    // **画面からは、1つの関数を通して呼ぶ。** 11か所がそれぞれ `window.amber.trash`
    // を直接呼ぶと、新しく追加した箇所で変換を忘れるため。
    ok(/const toBin = \(at\) => window\.amber\.trash\(osPath\(at\)\);/.test(src),
        'ごみ箱へ入れる関数は1つ（toBin）', '');
    ok(/const revealAt = \(at\) => window\.amber\.reveal\(osPath\(at\)\);/.test(src),
        'エクスプローラで表示する関数も1つ（revealAt）', '');
    const raw = (src.match(/window\.amber\.trash\(/g) || []).length
        + (src.match(/window\.amber\.reveal\(/g) || []).length;
    ok(raw === 2, '画面に、直接の window.amber.trash / reveal の呼び出しが残っていない（関数の定義だけ）', raw);
}

// **ごみ箱へ入れられなかったフォルダを、削除する方法を用意する**（依頼 714）。
//
// ノートには同じ方法がある（`cmdDelete` と `manyDelete` の「このまま
// 消しますか」）。フォルダにも用意する。用意しないと「入れられません」で
// 終わり、押下できるのに何も起きないボタンになるため。
console.log('ごみ箱へ入れられなかったフォルダを、削除する方法があるか');
{
    const cut = src.indexOf('async function railDrop(kind, what)');
    const end = src.indexOf('\n}', src.indexOf('say(kind === ', cut)) + 2;
    ok(cut > 0 && end > cut, 'railDrop を切り出せる');
    const body = src.slice(cut, end);
    ok(/このまま消しますか/.test(body), '入れられなかったときは、削除するかを確認する', '');
    ok(/もう戻せません/.test(body), '元に戻せないことを表示する', '');
    ok(/drop: true/.test(body), '確認したうえで、core に削除させる', '');
    // **保存ディレクトリそのものは削除しない。** core の `drop` は
    // `remove_dir_all` のため、ノートがすべて削除される。
    //
    // **確実な防止は core 側にある**（`api.rs` の `if from == root`・試験は
    // `フォルダは改名も削除もできるが_ノートの中に限る`）。ここでは画面側の防止を
    // 確認する。ソースの文字列で確認する方法は弱く、`relOf(what) || '.'` と
    // 書き換えた変異を以前の正規表現では検出できなかった。そのため、
    // **その1行をそのままの形で**確認する。
    ok(/\n\s*const rel = relOf\(what\);\n/.test(body),
        '削除の対象は、相対パスをそのまま取る（既定値を足さない）', '');
    ok(/\n\s*if \(!rel\) \{/.test(body), '相対パスが空なら、この方法を使わない', '');
    ok(body.indexOf('if (!rel)') < body.indexOf('drop: true'),
        '防止の確認は、削除の前に置く', '');
    ok(/markNoBin\(true\)/.test(body), 'ごみ箱が無いことを記録する', '');
    ok(/markNoBin\(false\)/.test(body), 'ごみ箱へ入れられたときは、記録を戻す', '');
}

// **フォルダの名前は、パスの最後の要素で表示する**（依頼 596 と同じ不具合を防ぐ）。
console.log('左の列のフォルダ名が、パス全体にならないか');
{
    ok(!/b\.split\('\/'\)\.pop\(\)/.test(src),
        "フォルダ名を split('/') で取る処理が残っていない", '');
    const cut = src.indexOf('function leafOf(path)');
    const end = src.indexOf('\n}', cut) + 2;
    if (cut < 0 || end < 2) {
        console.error('gui/renderer.js から leafOf を切り出せません');
        process.exit(2);
    }
    // eslint-disable-next-line no-eval
    const leafOf = (0, eval)(src.slice(cut, end) + '\nleafOf');
    const win = 'C:\\Users\\tP41927\\Documents\\OneNote\\次期情報';
    ok(leafOf(win) === '次期情報', 'Windows のパスでも最後の要素だけを表示する', leafOf(win));
    const mixed = 'C:\\Users\\tP41927\\Documents\\OneNote/次期情報/サブ';
    ok(leafOf(mixed) === 'サブ', '区切りが混ざっていても最後の要素だけを表示する', leafOf(mixed));
}

// **保存ディレクトリを外したときは、その下のノートのタブを閉じる。** Windows では、core が返す
// ノートのパスが `C:\\Users\\…\\amber\\仕事\\a.md` の形になる。`p.dir + '/'` だけで判定すると、
// どのタブも「外の場所」と判定され、外した保存ディレクトリのノートのタブが残るため。
// `placeDrop` は await を含むので、最後にまとめて実行する。
async function dropTest() {
    console.log('保存ディレクトリを外すと、その下のタブを閉じるか');
    const cut = (head) => {
        const at = src.indexOf(head);
        if (at < 0) { console.error('gui/renderer.js から切り出せません: ' + head); process.exit(2); }
        return src.slice(at, src.indexOf('\n}', at) + 2);
    };
    const dropSrc = cut('async function placeDrop(p) {');
    const helpers = src.indexOf('function within(') < 0 ? '' : cut('function within(');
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

    // **保存ディレクトリを入れ子にしない判定**（`overlaps`）も、同じ区切りで判定する。
    // `/` だけで判定すると、Windows では保存ディレクトリの中のフォルダを、別の保存ディレクトリとして追加できるため。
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

console.log('build-win.js の --out に絶対パスを渡したとき、そのフォルダに書き出すか');
{
    const { outDirOf } = require('./build-win.js');
    const got = outDirOf('C:\\amber\\dist', 'C:\\amber\\src', path.win32);
    ok(got === 'C:\\amber\\dist', '絶対パスは、実行したフォルダの下につながない', got);
    const rel = outDirOf('dist', 'C:\\amber\\src', path.win32);
    ok(rel === 'C:\\amber\\src\\dist', '相対パスは、実行したフォルダから数える', rel);
}

dropTest().then(() => {
    console.log(bad ? '\n' + bad + ' 件が失敗しました' : '\nすべて成功しました');
    process.exit(bad ? 1 : 0);
}, (e) => { console.error(e); process.exit(2); });
