#!/usr/bin/env node
/* テキスト → 画面 → テキスト の変換で、元のテキストに戻るかを確認する。**多くの形を総当たりで試す。**
 *
 *     もとの .md → to_html（core）→ 画面 → paperToMd（js）→ 戻った .md
 *
 *     「戻った .md」が、もとの .md と同じかを確認する。
 *
 * `paper-test.js` は、画面 → テキストの一方向を**手で書いた HTML**で確認する。
 * この試験は**実際の往復**を確認する。HTML を作成する側は core（Rust）で、テキストに
 * 戻す側はデスクトップ版と iPhone 版が共有している切り出し（js）である。2つの言語を
 * またぐため、エンジンの実行ファイルが必要である。
 *
 * **この試験が必要な理由。** 一方向の試験だけでは、「表示」画面で1文字を入力しただけで、
 * 入力していない行が書き換わる不具合を検出できない。たとえば、段落の改行が空白に、
 * 箇条書きの `*` が `-` に、`1. 1.` が `1. 2.` に、引用の2行が1行に変わり、行頭の
 * 全角空白が消える。同期しているフォルダでは、その変更がすべて相手側への差分として
 * 送信される。**1つずつの形は `paper-test.js` で成功していても、往復と組み合わせで
 * 失敗することがある**ため。
 *
 * 判定は次の3つである（`PAPER.ja.md` 2章）。
 *   強い一致：テキストがそのまま戻る。これを目標とする
 *   弱い一致：末尾の空行の数だけが異なる。成功として扱う（`sameNote` と同じ考え方）
 *   落第    ：それ以外。「おそらく同じ意味」という理由で成功にしない
 *
 * `null`（テキストに戻せない）は落第にしない。戻せない場合は書き込まない動作が
 * 正しいため。ただし、**どの形で発生したかは数えて表示する**。
 *
 * **決まりとして変換している形は、変換後の文字で期待値を書く。** 表の空のセルは全角
 * 空白で埋めて戻す（依頼 94・190）。ここに元の文字を書くと、決まりどおりの動作が
 * 落第として表示され続け、やがて誰も結果を確認しなくなるため。
 *
 *     node scripts/round-test.js          # 落第だけを表示する
 *     node scripts/round-test.js --all    # すべてを表示する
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

// HTML を作成する側は core である。**エンジンの実行ファイルが無ければ、この試験を省略する。**
// この試験のためだけに `cargo build` を必須にしないため（`paper-test.js` が jsdom を
// 必須にしないのと同じ考え方）。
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

/* 画面の処理（切り出したコードをそのまま実行する） */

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
// **画像の置き換えも、アプリと同じ処理を通す。** `drawRead` は HTML を作成したあとに
// `findPictures` を呼び、`<img>` を `<figure>` で囲んで、行番号と元の文字の属性
// （`data-line`・`data-span`・`data-md`）を移す（`keepMark`）。この処理を通さずに実行すると、「画像がすべて消える」という
// 誤った落第が表示されるため。
// `findPictures` は切り出しの範囲の外にあるため、関数名で探して取り出し、同じ環境を用意する。
const grab = (head) => {
    const at = src.indexOf(head);
    if (at < 0) { console.error(head + ' が見つかりません'); process.exit(2); }
    const end = src.indexOf('\n}\n', at);
    return src.slice(at, end + 3);
};
// eslint-disable-next-line no-eval
(0, eval)(src.slice(from, to)
    + grab('function findPictures(')
    // デスクトップ版にだけある関数のうち、画像のパスを作成するのに必要なものだけを用意する。
    // この試験は**画像の中身を確認しない**ため、パスの組み立ては実際の処理でなくてよい
    // （`fileURL` は win-test が確認する）。
    + 'function fileURL(at) { return "file://" + at; }\n'
    + 'const dirOf = (at) => String(at || "").replace(/[^/\\\\]*$/, "");\n'
    + 'const escapeHtml = (s) => String(s);\n');
const box = document.getElementById('paper');
// `findPictures` は `el('read')` と `state.open` を参照する。**同じ要素を渡す。**
global.el = () => box;
global.state = { open: { path: '/notes/試し.md' } };
global.window.amber = { fileBytes: async () => null };

/* エンジンに HTML を作成させる */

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
const ask = (method, params) => new Promise((go) => {
    waiting.push(go);
    child.stdin.write(JSON.stringify({ id: ++id, method, params }) + '\n');
});
const toHtml = async (text) => {
    const r = await ask('html', { text });
    if (r.error) throw new Error(r.error);
    return r.ok.html || '';
};

/* 往復 */

/// 1回往復させる。画面を作成して、テキストに戻す。
async function trip(md) {
    box.innerHTML = await toHtml(md);
    // **アプリと同じ順で呼ぶ。** `drawRead` は `innerHTML` → `armRead`（＝`armPaper`）
    // → `findPictures` の順である。順を変えると、元の文字の属性（`data-md`）を付ける前に画像を置き換えてしまうため。
    armPaper(box, md, true);
    findPictures();
    return paperToMd(box, '');
}

/// 末尾の空行の数だけ違うか。`sameNote`（`gui/renderer.js`）と同じ考え。
const nearly = (a, b) => String(a).replace(/\n+$/, '') === String(b).replace(/\n+$/, '');

/// 食い違った位置を、行番号で返す。
function firstOff(a, b) {
    const A = String(a).split('\n');
    const B = String(b).split('\n');
    for (let i = 0; i < Math.max(A.length, B.length); i++) {
        if (A[i] !== B[i]) return { 行: i + 1, もと: A[i], 戻り: B[i] };
    }
    return null;
}

/* 試験する形 */

// 1つずつの形。**`PAPER.ja.md` 2章の表と同じ順に並べている。**
const ONE = {
    '見出し 一段': '# あ',
    '見出し 六段': '###### あ',
    '見出し ぜんぶ': '# 一\n\n## 二\n\n### 三\n\n#### 四\n\n##### 五\n\n###### 六',
    '段落': 'ふつうの段落です。',
    '段落 二行': '一行目です。\n二行目です。',
    '段落 三行': '一行目。\n二行目。\n三行目。',
    '段落 行末の空白二つ': '一行目。  \n二行目。',
    '段落 行末の逆斜線': '一行目。\\\n二行目。',
    '段落 二つ': 'ひとつめ。\n\nふたつめ。',
    '箇条書き ハイフン': '- あ\n- い',
    '箇条書き 星': '* あ\n* い',
    '箇条書き プラス': '+ あ\n+ い',
    '箇条書き 入れ子': '- あ\n  - こ\n- い',
    '番号 ふつう': '1. あ\n2. い',
    '番号 ぜんぶ 1': '1. あ\n1. い\n1. う',
    '番号 丸括弧': '1) あ\n2) い',
    '番号 途中から': '3. あ\n4. い',
    'チェックボックス 空': '- [ ] やること',
    'チェックボックス 済み': '- [x] やったこと',
    'チェックボックス 大文字': '- [X] やったこと',
    'チェックボックス 混ぜ': '- [ ] あ\n- [x] い',
    'チェックボックス 入れ子': '- [ ] あ\n  - [ ] こ',
    '引用 一行': '> ひとこと',
    '引用 二行': '> 一行目\n> 二行目',
    '引用 二重': '> 外\n> > 中',
    '引用の中の箇条書き': '> - あ\n> - い',
    '引用の中のチェックボックス': '> - [ ] あ',
    '引用の中の見出し': '> ## 見出し',
    '注記 NOTE': '> [!NOTE]\n> 覚えておくこと。',
    '注記 五種': '> [!TIP]\n> こつ。',
    '注記の中の箇条書き': '> [!WARNING]\n> - あ\n> - い',
    '表 ふつう': '| 名前 | 値 |\n| --- | --- |\n| あ | 1 |',
    '表 揃え 左': '| 名前 | 値 |\n| :--- | --- |\n| あ | 1 |',
    '表 揃え 右': '| 名前 | 値 |\n| ---: | --- |\n| あ | 1 |',
    '表 揃え 中': '| 名前 | 値 |\n| :---: | --- |\n| あ | 1 |',
    // **空のセルは、全角空白で埋めて戻す。** 依頼 94・190 で決めた動作である。
    // 中身が空のセルは描画する側によっては消え、セルの消えた表は作成に失敗したように
    // 見えるため。**決まりとしての変換**のため、期待値は変換後の文字で書く。
    '表 空のセル': '| 名前 | 値 |\n| --- | --- |\n| あ | 　 |',
    // 触っていない表と箇条書きは、元の文字のまま戻す。開いただけのノートを書き換えないため。
    '表 詰めた区切り': '| a | b |\n|---|---|\n| 1 | 2 |',
    '表 空の見出し': '| | a |\n|---|---|\n| 1 | 2 |',
    '箇条書き 続きの行': '- あ\n  続きの行\n- い',
    '表 三行': '| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |',
    'コードブロック 言語なし': '```\nそのままの文字\n```',
    'コードブロック 言語あり': '```rust\nfn main() {}\n```',
    'コードブロック 波線': '~~~\nそのままの文字\n~~~',
    'コードブロック 中に記号': '```\n- これは点ではない\n# これは見出しではない\n```',
    '図': '```mermaid\nflowchart LR\n  A --> B\n```',
    '水平線 ハイフン': 'あ\n\n---\n\nい',
    '水平線 星': 'あ\n\n***\n\nい',
    '水平線 下線': 'あ\n\n___\n\nい',
    '強調 太字': 'これは **太い** 文字。',
    '強調 斜体': 'これは *斜め* の文字。',
    '強調 取り消し': 'これは ~~消した~~ 文字。',
    '強調 コード': 'これは `code` です。',
    '強調 日本語の直後': 'あ**い**う',
    '強調 入れ子': '**太くて *斜め* な文字**',
    'リンク': '[見せる文字](https://example.com/)',
    'リンク 文字が空': '[](https://example.com/)',
    // **リンクの記法で囲まれていない URL は、押下できるリンクとして表示しても、テキストが変わらない**（依頼 606）。
    // 戻り値が `[https://x](https://x)` になった場合は、入力していない記号が
    // ファイルに増えたことを意味する。同期していれば、その変更がすべて相手側へ送信される。
    // **折りたたみ**（依頼 619）は、閉じた中身を書き戻しで失わないことを確認する。
    // 閉じたまま保存しただけで中身が書き換わると、利用者が気づけないため。
    //
    // **「段落のすぐ下」の形は試験に入れていない。** 空行を挟まずに置いたブロックは
    // 保存で空行が1つ増えるが、**表・コードブロック・引用も同じ動作**である。
    // 折りたたみに固有の問題ではなく、この画面が元から行っている整形のため。
    '折りたたみ': '<details>\n<summary>見出し</summary>\n\n中身\n\n</details>',
    '折りたたみ 中にコードブロック': '<details>\n<summary>ながいコード</summary>\n\n```js\nconst a = 1;\n```\n\n</details>',
    '折りたたみ 中に表': '<details>\n<summary>表</summary>\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n</details>',
    '折りたたみ 見出しに書式': '<details>\n<summary>ながい **コード**</summary>\n\n中身\n\n</details>',
    '折りたたみ 見出し無し': '<details>\n\n中身\n\n</details>',
    '折りたたみ はじめから開く': '<details open>\n<summary>見出し</summary>\n\n中身\n\n</details>',
    '折りたたみ 入れ子': '<details>\n<summary>そと</summary>\n\n<details>\n<summary>なか</summary>\n\nおく\n\n</details>\n\n</details>',
    '折りたたみ 前後に段': 'まえ。\n\n<details>\n<summary>見出し</summary>\n\n中身\n\n</details>\n\nあと。',
    'URL だけ': '見て https://example.com/a',
    'URL だけ 文の途中': '見て https://example.com/a 。つぎ',
    'URL だけ 句点': 'ここ https://example.com/a。',
    'URL だけ 括弧の中': '（https://example.com/a）',
    'URL だけ 二つ': 'https://example.com/a と https://example.com/b',
    'URL だけ と名前つき': 'https://x/a と [名前](https://x/b)',
    // **初めて開いた利用者に表示するロゴ**（依頼 437）。半分の高さの記号で
    // 描いてあるため、1文字でも欠けるとロゴが崩れる。
    '初めての絵': '```amber\n██████╗  ██████████╗ █████╗\n╚═══██║  ██╔═██╔═██╗ ██╔═██╗\n╚█████╔╝ ╚═╝ ╚═╝ ╚═╝ ╚████╔╝\n```',
    '画像': '![説明](attachments/あ.png)',
    '画像 説明文が空': '![](attachments/あ.png)',
    // **画像の大きさの指定は、代替テキストの中に書く**（Marp と同じ・依頼 413）。
    // HTML を作成する側は指定を `style` に移して代替テキストから外すが、**テキストに戻すときは
    // 書いた行のまま**にする。外した指定が戻らないと、保存のたびに画像が元の大きさへ戻るため。
    '画像 大きさ': '![width:200px](attachments/あ.png)',
    '画像 大きさと説明文': '![猫 w:200 h:80%](attachments/あ.png)',
    // **生の HTML は、書いたとおりの文字として戻ることを確認する。** 折りたたみにならない生の HTML
    // （例 `<dl>`）は、core がタグをエスケープして文字にする（`esc`）ため、画面に未知のタグは現れない。
    // `<details>` の行は折りたたみとして表示する（依頼 619）。どちらの場合も、利用者が書いた HTML が
    // 保存のたびに削られないことを、ここで確認する。
    '生の HTML': '<details>\n<summary>ひらく</summary>\n中身\n</details>',
    '行の中の HTML タグ': 'これは <sup>上付き</sup> です。',
    'script も文字': '<script>alert(1)</script>',
    '記号をエスケープした文字': 'a &lt; b &amp; c',
    'インデント 全角空白': '　インデントた段落です。',
    'インデント 二つ': '　　二段さがり。',
};

// 組み合わせ。**1つずつでは成功しても、組み合わせると失敗することがあるため。**
const MIX = {
    '見出しと段落と箇条書き': '# 題\n\n段落。\n\n- あ\n- い',
    '箇条書きのあとに表': '- あ\n- い\n\n| a | b |\n| --- | --- |\n| 1 | 2 |',
    '引用のあとにコードブロック': '> ひとこと\n\n```\nコード\n```',
    '注記のあとに図': '> [!NOTE]\n> みて。\n\n```mermaid\nflowchart LR\n  A --> B\n```',
    'チェックボックスと段落を混ぜる': '- [ ] あ\n\n段落。\n\n- [x] い',
    'コードブロックのあとに段落': '```\nコード\n```\n\nそのあと。',
    '図で始まる': '```mermaid\nflowchart LR\n  A --> B\n```\n\nそのあと。',
    '表で終わる': '段落。\n\n| a |\n| --- |\n| 1 |',
    'コードブロックで終わる': '段落。\n\n```\nコード\n```',
    '書式の入った箇条書き': '- **太い** と *斜め*\n- `code` と [リンク](https://x/)',
    '書式の入った表': '| **太い** | `code` |\n| --- | --- |\n| [リンク](https://x/) | あ |',
    '書式の入った見出し': '## **太い** 見出し',
    '引用の中のコードブロック': '> ```\n> コード\n> ```',
    '全部入り': '# 題\n\n段落の一行目。\n段落の二行目。\n\n- [ ] やること\n- [x] やったこと\n\n> [!TIP]\n> こつ。\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n```rust\nfn main() {}\n```\n\nおわり。',
};

// 末尾の改行の数だけを変えた形。
const TAIL = {
    '末尾に改行なし': 'あ',
    '末尾に改行ひとつ': 'あ\n',
    '末尾に空行ひとつ': 'あ\n\n',
    '末尾に空行ふたつ': 'あ\n\n\n',
};

/* 実行 */

const all = process.argv.includes('--all');
const 落第 = [];
const 弱い = [];
const 戻せない = [];
let 強い = 0;

async function run(name, md) {
    let one;
    try {
        one = await trip(md);
    } catch (e) {
        落第.push({ name, なぜ: 'HTML を作成できません: ' + e.message });
        return;
    }
    if (one === null) { 戻せない.push(name); return; }

    // 1回目の往復。
    if (one === md) 強い++;
    else if (nearly(one, md)) 弱い.push({ name, 戻り: one });
    else 落第.push({ name, もと: md, 戻り: one, どこ: firstOff(md, one) });

    // 二周目（2回目の往復）では、**形が変わり続けないこと**を確認する。変わり続けると、
    // 保存のたびにノートが書き換わり、同期先で毎回差分になるため。
    let two;
    try {
        two = await trip(one);
    } catch (e) {
        落第.push({ name: name + '（二周目）', なぜ: 'HTML を作成できません: ' + e.message });
        return;
    }
    if (two !== null && !nearly(two, one)) {
        落第.push({ name: name + '（二周目）', もと: one, 戻り: two, どこ: firstOff(one, two) });
    }
}

/// 初回起動で入るサンプルのノート（`packaging/welcome`）を、front matter を除いて返す。
function samples() {
    const dir = path.join(root, 'packaging', 'welcome');
    const out = {};
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.md'))) {
        let t = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n');
        if (t.startsWith('---\n')) t = t.slice(t.indexOf('\n---\n', 4) + 5).replace(/^\n+/, '');
        out['サンプル ' + f] = t;
    }
    return out;
}

(async () => {
    const SAMPLE = samples();
    const sets = [['一つずつ', ONE], ['組み合わせ', MIX], ['末尾', TAIL], ['サンプル', SAMPLE]];
    for (const [, table] of sets) {
        for (const [name, md] of Object.entries(table)) await run(name, md);
    }
    child.stdin.end();

    const 全部 = sets.reduce((n, [, t]) => n + Object.keys(t).length, 0);
    console.log('テキスト → 画面 → テキスト（' + 全部 + ' 通り）');
    console.log('  強い一致  ' + 強い);
    console.log('  弱い一致  ' + 弱い.length + '（末尾の空行の数だけが異なる。成功として扱う）');
    console.log('  戻せない  ' + 戻せない.length + (戻せない.length ? '：' + 戻せない.join('・') : ''));
    console.log('  落第      ' + 落第.length);

    if (all && 弱い.length) {
        console.log('\n弱い一致:');
        for (const w of 弱い) console.log('  ・' + w.name);
    }
    if (落第.length) {
        console.log('\n落第:');
        for (const b of 落第) {
            console.log('  ✗ ' + b.name + (b.なぜ ? '：' + b.なぜ : ''));
            if (b.どこ) {
                console.log('      ' + b.どこ.行 + ' 行目');
                console.log('      もと ' + JSON.stringify(b.どこ.もと));
                console.log('      戻り ' + JSON.stringify(b.どこ.戻り));
            }
        }
    }
    console.log(落第.length ? '\n' + 落第.length + ' 通りが元に戻りません' : '\nすべて元に戻りました');
    process.exit(落第.length ? 1 : 0);
})();
