#!/usr/bin/env node
/* Markdown → 画面 → Markdown の往復で、元の文字に戻るかを多くの形で確認する。詳しい説明: docs/source-notes.ja.md
 * 実行方法は `node scripts/round-test.js` である。`--all` を付けると、すべての結果を表示する。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, startPaper } = require('./page-engine');

/* 画面の処理（切り出したコードをそのまま実行する） */

const { screenFile, screenFunction } = require('./gui-source');
const paperSrc = screenFile('paper');
const { box, ask, close } = startPaper();
// 画像の置き換え（`findPictures`）も読み込む。省くと行番号と元の文字の属性が移らず、画像が消えたと判定される。
// eslint-disable-next-line no-eval
(0, eval)(paperSrc
    + screenFunction('function findPictures(')
    // 画像のパスの組み立てに使う、デスクトップ版の関数の代わりを用意する。
    // 画像の中身は確認しないため、実際の処理と同じでなくてよい（`fileURL` は win-test が確認する）。
    + 'function fileURL(at) { return "file://" + at; }\n'
    + 'const dirOf = (at) => String(at || "").replace(/[^/\\\\]*$/, "");\n'
    + 'const escapeHtml = (s) => String(s);\n');
// `findPictures` が参照する `el('read')` と `state.open` に、試験用の画面とノートを渡す。
global.el = () => box;
global.state = { open: { path: '/notes/試し.md' } };
global.window.amber = { fileBytes: async () => null };

/* エンジンに HTML を作成させる */

const toHtml = async (text) => {
    const r = await ask('html', { text });
    if (r.error) throw new Error(r.error);
    return r.ok.html || '';
};

/* 往復 */

/// Markdown を画面に描画し、画面からテキストに戻した結果を返す。
async function trip(md) {
    box.innerHTML = await toHtml(md);
    // アプリの `drawRead` と同じく、`armPaper` → `findPictures` の順で呼び出す。
    // 逆にすると、元の文字の属性（`data-md`）を付ける前に画像が置き換わる。
    armPaper(box, md, true);
    findPictures();
    return paperToMd(box, '');
}

/// 末尾の改行の数だけが違う場合は、同じとみなす。`sameNote`（`gui/screen/read.js`）と同じ判定である。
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

// 1つずつの形。`PAPER.ja.md` 2章の表と同じ順に並べている。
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
    // 空のセルは、全角空白で埋めて戻す（依頼 94・190）。期待値は、変換後の文字で書く。
    // 中身が空のセルは、表示するソフトによっては消えるためである。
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
    // 折りたたみ（依頼 619）は、閉じたまま保存しても中身が変わらないことを確認する。
    // 段落のすぐ下に置く形は入れない。表や引用と同じく、保存すると空行が1つ増える決まりのためである。
    '折りたたみ': '<details>\n<summary>見出し</summary>\n\n中身\n\n</details>',
    '折りたたみ 中にコードブロック': '<details>\n<summary>ながいコード</summary>\n\n```js\nconst a = 1;\n```\n\n</details>',
    '折りたたみ 中に表': '<details>\n<summary>表</summary>\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n</details>',
    '折りたたみ 見出しに書式': '<details>\n<summary>ながい **コード**</summary>\n\n中身\n\n</details>',
    '折りたたみ 見出し無し': '<details>\n\n中身\n\n</details>',
    '折りたたみ はじめから開く': '<details open>\n<summary>見出し</summary>\n\n中身\n\n</details>',
    '折りたたみ 入れ子': '<details>\n<summary>そと</summary>\n\n<details>\n<summary>なか</summary>\n\nおく\n\n</details>\n\n</details>',
    '折りたたみ 前後に段': 'まえ。\n\n<details>\n<summary>見出し</summary>\n\n中身\n\n</details>\n\nあと。',
    // リンクの記法で囲まれていない URL は、押下できるリンクとして表示しても、書いた文字のまま戻る（依頼 606）。
    // `[https://x](https://x)` に変わると、入力していない記号がファイルに増える。
    'URL だけ': '見て https://example.com/a',
    'URL だけ 文の途中': '見て https://example.com/a 。つぎ',
    'URL だけ 句点': 'ここ https://example.com/a。',
    'URL だけ 括弧の中': '（https://example.com/a）',
    'URL だけ 二つ': 'https://example.com/a と https://example.com/b',
    'URL だけ と名前つき': 'https://x/a と [名前](https://x/b)',
    // 初めて開いた利用者に表示するロゴ（依頼 437）。半分の高さの記号で描いてあり、1文字でも欠けると形が崩れる。
    '初めての絵': '```amber\n██████╗  ██████████╗ █████╗\n╚═══██║  ██╔═██╔═██╗ ██╔═██╗\n╚█████╔╝ ╚═╝ ╚═╝ ╚═╝ ╚████╔╝\n```',
    '画像': '![説明](attachments/あ.png)',
    '画像 説明文が空': '![](attachments/あ.png)',
    // 画像の大きさの指定は、代替テキストの中に書く（Marp と同じ・依頼 413）。書いた行のまま戻ることを確認する。
    // 戻らないと、保存のたびに画像が元の大きさで表示される。
    '画像 大きさ': '![width:200px](attachments/あ.png)',
    '画像 大きさと説明文': '![猫 w:200 h:80%](attachments/あ.png)',
    // 生の HTML は、書いたとおりの文字として戻ることを確認する。
    // core は、`<details>` を折りたたみとして表示し（依頼 619）、ほかのタグはエスケープして文字にする（`esc`）。
    '生の HTML': '<details>\n<summary>ひらく</summary>\n中身\n</details>',
    '行の中の HTML タグ': 'これは <sup>上付き</sup> です。',
    'script も文字': '<script>alert(1)</script>',
    '記号をエスケープした文字': 'a &lt; b &amp; c',
    'インデント 全角空白': '　インデントた段落です。',
    'インデント 二つ': '　　二段さがり。',
};

// 組み合わせ。1つずつでは成功しても、組み合わせると失敗する形があるためである。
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
    // null は、保存のときに画面の内容を使えない状態のため、失敗にする。
    if (one === null) {
        戻せない.push(name);
        落第.push({ name, なぜ: 'Markdown に戻せません（paperToMd が null を返しました）' });
        return;
    }

    // 1回目の往復。
    if (one === md) 強い++;
    else if (nearly(one, md)) 弱い.push({ name, 戻り: one });
    else 落第.push({ name, もと: md, 戻り: one, どこ: firstOff(md, one) });

    // 2回目の往復で、文字が変わり続けないことを確認する。
    // 変わり続けると、保存のたびにノートが書き換わり、同期先で毎回差分になる。
    let two;
    try {
        two = await trip(one);
    } catch (e) {
        落第.push({ name: name + '（二周目）', なぜ: 'HTML を作成できません: ' + e.message });
        return;
    }
    if (two === null) {
        落第.push({ name: name + '（二周目）', なぜ: 'Markdown に戻せません（paperToMd が null を返しました）' });
    } else if (!nearly(two, one)) {
        落第.push({ name: name + '（二周目）', もと: one, 戻り: two, どこ: firstOff(one, two) });
    }
}

/// 初回起動で入るサンプルのノート（`packaging/welcome`）を、front matter を除いて返す。
function samples() {
    const dir = path.join(ROOT, 'packaging', 'welcome');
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
    close();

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
