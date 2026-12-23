#!/usr/bin/env node
/* ウェブページの HTML が、ノートの Markdown に変換されるかを確認する試験（依頼 421）。
 * 実行方法は `node scripts/web-test.js` である。詳しい説明: docs/source-notes.ja.md */
'use strict';

const JSDOM = require('./page-engine').needDom();

const { screenSource, screenFile } = require('./gui-source');
const src = screenSource();
const paperSrc = screenFile('paper');
const dom = new JSDOM('<!doctype html><body></body>');
global.window = dom.window;
global.document = dom.window.document;
global.Node = dom.window.Node;
global.DOMParser = dom.window.DOMParser;
global.URL = dom.window.URL;
// eslint-disable-next-line no-eval
(0, eval)(paperSrc);

const BASE = 'https://example.com/記事/段取り';

/// [名前, 入力する HTML, 期待する .md]
const CASES = [
    ['段落の無い文の途中の書式', '前の文<b>太字</b>後ろの文', '前の文**太字**後ろの文'],
    ['引用の直下の文と書式', '<blockquote>前の文<b>太字</b>と<a href="https://example.com/a">リンク</a>の後</blockquote>',
        '> 前の文**太字**と[リンク](https://example.com/a)の後'],
    ['見出しと段落',
        '<h2>段取り</h2><p>本文です。</p>',
        '## 段取り\n\n本文です。'],

    ['太字と斜体とリンク',
        '<p><b>朝</b>に<i>必ず</i><a href="/次">次</a>を見る</p>',
        '**朝**に*必ず*[次](https://example.com/次)を見る'],

    ['コンテナを外す（div の中の構造が残る）',
        '<div><div><h3>朝</h3><ul><li>一つめ</li><li>二つめ</li></ul></div></div>',
        '### 朝\n\n- 一つめ\n- 二つめ'],

    ['不要な要素は落ちる',
        '<nav>案内</nav><p>本文</p><script>alert(1)</script><style>p{}</style><footer>ここは footer</footer>',
        '本文'],

    ['隠してある要素は、読む人に見えていないため落ちる',
        '<p>見える</p><p hidden>隠し</p><p aria-hidden="true">読み上げ用</p>',
        '見える'],

    ['相対のリンク先が、絶対の URL になる',
        '<p><a href="../ほか">ほか</a></p>',
        '[ほか](https://example.com/ほか)'],

    ['リンク先の無いリンクは、文字だけ残る',
        '<p><a>ただの文字</a>と<a href="#中">中へ</a></p>',
        'ただの文字と中へ'],

    ['画像はリンクのまま残る',
        '<p><img src="/絵/a.png" alt="図"></p>',
        '![図](https://example.com/絵/a.png)'],

    ['アクセス解析用の 1px の画像と data: は落ちる',
        '<p>本文<img src="/t.gif" width="1" height="1"><img src="data:image/gif;base64,R0lGOD"></p>',
        '本文'],

    ['コードブロックは ``` で囲まれる',
        '<pre><code class="language-rust">fn main() {}\n</code></pre>',
        '```rust\nfn main() {}\n```'],

    ['コードブロックの中に ``` があっても、途中で閉じない',
        '<pre><code>これは ``` です</code></pre>',
        '````\nこれは ``` です\n````'],

    ['引用と表',
        '<blockquote><p>言われたこと</p></blockquote>'
        + '<table><thead><tr><th>朝</th><th>夕</th></tr></thead>'
        + '<tbody><tr><td>掃除</td><td>片づけ</td></tr></tbody></table>',
        '> 言われたこと\n\n| 朝 | 夕 |\n| --- | --- |\n| 掃除 | 片づけ |'],

    ['番号つきの一覧',
        '<ol><li>まず</li><li>つぎ</li></ol>',
        '1. まず\n2. つぎ'],

    ['空のコンテナが多くても、空行が増えない',
        '<div></div><p>本文</p><div><span></span></div><p>つづき</p><div></div>',
        '本文\n\nつづき'],

    ['何も無ければ、何も返さない',
        '<div><script>x</script></div>',
        ''],
];

/// [名前, 入力する HTML 全体, 期待するタイトル]
const TITLES = [
    ['末尾のサイト名を落とす',
        '<title>段取りの決め方 | example</title>', '段取りの決め方'],
    ['全角の縦棒でも落とす',
        '<title>段取りの決め方 ｜ example</title>', '段取りの決め方'],
    ['ダッシュでも落とす',
        '<title>段取りの決め方 — example</title>', '段取りの決め方'],
    ['末尾のサイト名が無ければ、そのまま',
        '<title>段取りの決め方</title>', '段取りの決め方'],
    ['文字参照を元の文字に戻す',
        '<title>朝 &amp; 夜</title>', '朝 & 夜'],
    ['タイトルが無ければ、何も返さない', '<p>本文</p>', ''],
];

/// [名前, 入力する HTML 全体, 本文として期待する .md]
const PARTS = [
    ['article 要素があれば、それを本文とする',
        '<nav>案内</nav><header><h1>ここは書式</h1></header>'
        + '<article><h1>本題</h1><p>' + 'あ'.repeat(300) + '</p></article>'
        + '<footer>足</footer>',
        '# 本題\n\n' + 'あ'.repeat(300)],
    ['article 要素が無ければ、いちばん文字の多いブロック',
        '<div><p>案内</p></div><div><h2>本題</h2><p>' + 'い'.repeat(200)
        + '</p><p>' + 'ろ'.repeat(200) + '</p></div>',
        '## 本題\n\n' + 'い'.repeat(200) + '\n\n' + 'ろ'.repeat(200)],
    ['長いスクリプトは、文字の量が多くても本文として扱わない',
        '<script type="application/ld+json">' + 'x'.repeat(2000)
        + '</script><div><h2>本題</h2><p>' + 'は'.repeat(200)
        + '</p><p>' + 'に'.repeat(200) + '</p></div>',
        '## 本題\n\n' + 'は'.repeat(200) + '\n\n' + 'に'.repeat(200)],
    ['短い article でも、見出しと短い段落を残す',
        '<nav>案内</nav><article><h1>お知らせ</h1><p>短い段落。</p><p>' + 'ほ'.repeat(60) + '</p></article><footer>足</footer>',
        '# お知らせ\n\n短い段落。\n\n' + 'ほ'.repeat(60)],
    ['article の無い短いページでも、見出しと短い段落を残す',
        '<h1>お知らせ</h1><p>短い段落。</p><p>' + 'ほ'.repeat(60) + '</p>',
        '# お知らせ\n\n短い段落。\n\n' + 'ほ'.repeat(60)],
    ['長い段落が1つあるページでも、前後の段落を残す',
        '<div><h1>本題</h1><p>前の段落。</p><p>' + 'へ'.repeat(400) + '</p><ul><li>項目</li></ul></div>',
        '# 本題\n\n前の段落。\n\n' + 'へ'.repeat(400) + '\n\n- 項目'],
    ['関連記事のような小さい article ではなく、本文のブロックを選ぶ',
        '<article><p>関連記事</p></article><div><h2>本題</h2><p>' + 'と'.repeat(200) + '</p><p>' + 'ち'.repeat(200) + '</p></div>',
        '## 本題\n\n' + 'と'.repeat(200) + '\n\n' + 'ち'.repeat(200)],
];

// caret の位置を記録する関数と戻す関数が、iPhone 版と共用する paper.js にあることを確認する（依頼 461）。
// paper.js から外すと、iPhone 版だけ、絵文字の入力の後に caret を戻せない。
let bad = 0;
for (const name of ['markCaret', 'caretBack']) {
    if (typeof globalThis[name] !== 'function') {
        bad += 1;
        console.log('✗ 切り出しに ' + name + ' がありません（iPhone が caret を戻せません）');
    }
}
for (const [name, html, want] of CASES) {
    const got = webToMd(html, BASE);
    if (got === want) continue;
    bad += 1;
    console.log('✗ ' + name);
    console.log('  期待: ' + JSON.stringify(want));
    console.log('  結果: ' + JSON.stringify(got));
}
for (const [name, html, want] of TITLES) {
    const got = clipTitle(html);
    if (got === want) continue;
    bad += 1;
    console.log('✗ タイトル：' + name);
    console.log('  期待: ' + JSON.stringify(want));
    console.log('  結果: ' + JSON.stringify(got));
}
for (const [name, html, want] of PARTS) {
    const got = webToMd(bestPart(html), BASE);
    if (got === want) continue;
    bad += 1;
    console.log('✗ 本文：' + name);
    console.log('  期待: ' + JSON.stringify(want));
    console.log('  結果: ' + JSON.stringify(got));
}

// 「Web からインポート」の `cmdClip` が、入力した URL を core に渡し、core が返した URL を取得することを確認する。
// `https://` を補う処理は core（`weburl`）にあり、Rust の試験（`ページの_url_も_https_を補う`）が確認する。
async function clipTest() {
    const at = src.indexOf('async function cmdClip() {');
    if (at < 0) { console.log('✗ gui/screen/ から cmdClip を切り出せません'); return 1; }
    const clipSrc = src.slice(at, src.indexOf('\n}', at) + 2);
    const seen = { asked: [], fetched: [] };
    const box = {
        navigator: { clipboard: { readText: async () => '' } },
        askText: async () => '  example.com/a  ',
        // core の代わりに、受け取った URL に印を付けて返す。cmdClip が core の返した URL を使ったかを確認するためである。
        ask: async (method, params) => { seen.asked.push([method, params]); return { url: 'core:' + params.url }; },
        window: { amber: { fetchPage: async (url) => { seen.fetched.push(url); return { error: '試験' }; } } },
        say: () => {},
    };
    // eslint-disable-next-line no-eval
    const fn = (0, eval)('(function (box) { with (box) {\n' + clipSrc + '\nreturn cmdClip;\n} })')(box);
    await fn();
    const asked = seen.asked.find(([m]) => m === 'weburl');
    let fail = 0;
    if (!asked || asked[1].url.trim() !== 'example.com/a') {
        fail += 1;
        console.log('✗ Web からインポート：入力した URL を core（weburl）に渡していません ' + JSON.stringify(seen.asked));
    }
    if (seen.fetched.length !== 1 || !seen.fetched[0].startsWith('core:')) {
        fail += 1;
        console.log('✗ Web からインポート：core が返した URL を取得に使っていません ' + JSON.stringify(seen.fetched));
    }
    return fail;
}

clipTest().then((fail) => {
    bad += fail;
    console.log('');
    if (bad) {
        console.log((CASES.length + TITLES.length + PARTS.length + 1)
            + ' 件中 ' + bad + ' 件が期待と違います');
        process.exit(1);
    }
    console.log('ぜんぶ通りました');
}, (e) => { console.error(e); process.exit(2); });
