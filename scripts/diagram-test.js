#!/usr/bin/env node
/* 図の編集画面が、図を読み込んで文字に戻したとき、元と同じになるかを確認する試験。
 * 実行方法は `node scripts/diagram-test.js` である。詳しい説明: docs/source-notes.ja.md */
'use strict';

const { screenFile, screenSource, screenFunction } = require('./gui-source');

// 図を読み書きする gui/screen/diagram.js だけを読み込む。diagram.js は DOM を使わない。
// 直接の eval では関数が eval の中に閉じ、下の試験から呼び出せないため、間接の eval を使う。
(0, eval)(screenFile('diagram'));

let bad = 0;
const ok = (yes, what) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) bad++;
};

/// 図を作る関数の表（DIAGRAM_MAKERS）と、選択画面に並ぶ図の種類を、画面のソースから切り出して返す。
function makersFromScreen() {
    const src = screenSource();
    const from = src.indexOf('const diagramParts =');
    const to = src.indexOf('\n};\n', src.indexOf('const DIAGRAM_MAKERS = {', from));
    if (from < 0 || to < from) throw new Error('gui/screen/ から DIAGRAM_MAKERS を切り出せません');
    const kinds = [...screenFunction('async function cmdDiagram()')
        .matchAll(/\{ name: '([^']+)',[^}]*value: '(\w+)' \}/g)].map((m) => [m[1], m[2]]);
    // eslint-disable-next-line no-new-func
    return { kinds, makers: new Function(src.slice(from, to + 4) + 'return DIAGRAM_MAKERS;')() };
}

/// 選択画面のすべての図を、入力欄の初期値のまま作り、読み込んで書き戻す。
async function madeTest() {
    console.log('作った図が、そのまま戻るか');
    const { kinds, makers } = makersFromScreen();
    ok(kinds.length === 8, '選択画面の図は8種類（' + kinds.length + ' 種類）');
    ok(Object.keys(makers).sort().join() === kinds.map(([, k]) => k).sort().join(),
        '選択画面の図と、作る関数が1対1で対応する');
    for (const [name, kind] of kinds) {
        const md = await makers[kind](async (title, foot, first) => first);
        const m = /^```mermaid\n([^]+)\n```$/.exec(md);
        if (!m) { ok(false, name + '（mermaid のコードブロックになっていない）'); continue; }
        const want = m[1];
        const d = mmdParse(want);
        if (!d) { ok(false, name + '（読み込めない）'); continue; }
        const got = mmdBuild(d);
        ok(got === want, name);
        if (got !== want) console.log('--- 元 ---\n' + want + '\n--- 戻 ---\n' + got);
        // もう一度読み込んで書き戻しても、同じ文字になることを確認する。
        const again = mmdParse(got);
        ok(!!again && mmdBuild(again) === got, name + '（2回目）');
    }
}

console.log('読み込めない形を、読み込めたことにしないか');
for (const [why, s] of [
    ['形の付いた枝', 'mindmap\n  root((A))\n    B[四角]'],
    ['区切りが二つある予定表', 'gantt\n  section 一\n  a :t0, 2026-01-01, 1d\n'
        + '  section 二\n  b :t1, 2026-01-02, 1d'],
    ['囲みのある流れ図', 'flowchart LR\n  subgraph S\n  A[x]\n  end'],
    ['点線の流れ図', 'flowchart LR\n  A[x]\n  B[y]\n  A -.-> B'],
    ['amber の知らない図', 'classDiagram\n  A <|-- B'],
    ['図ですらないもの', 'これはただの文字'],
]) ok(mmdParse(s) === null, why);

console.log('枝の下の枝を、深さのまま読み込むか');
{
    const want = 'mindmap\n  root((来年))\n    仕事\n      資格\n      引き継ぎ\n    家\n      片付け';
    const d = mmdParse(want);
    ok(!!d, '枝の下の枝を読み込める');
    ok(d && d.rows.map((r) => r.at).join(',') === '0,1,1,0,1', '深さを取り違えない');
    ok(mmdBuild(d) === want, '同じ文字に戻る');

    // インデントの空白が4つでも2つでも、1段下は1段下として扱う。
    const wide = mmdParse('mindmap\n  root((A))\n        B\n                C');
    ok(wide && wide.rows.map((r) => r.at).join(',') === '0,1', 'インデントの幅に頼らない');

    // 親の無い孫の枝は、段を詰めて親のある形にする。段が飛んだまま書き戻すと、mermaid が孫の枝を表示しない。
    const jump = mmdParse('mindmap\n  root((A))\n          B\n    C');
    ok(jump && jump.rows.map((r) => r.at).join(',') === '0,0', '1段飛ばしを詰める');
}

console.log('削除したノードを指す線を、残さないか');
{
    const d = mmdParse('flowchart LR\n  A[一]\n  B[二]\n  A --> B');
    d.rows.splice(1, 1);                       // 「二」を削除する（線はそのまま）
    ok(!/-->/.test(mmdBuild(d)), 'ノードを削除したら、その線も書かない');
}

console.log('入力の誤りで図を壊さないか');
{
    const d = mmdParse('quadrantChart\n  x-axis a --> b\n  "x": [0.5, 0.5]');
    d.rows[0].b = '9';                          // 0〜1 の外
    d.rows[0].c = 'あ';                         // 数でもない
    const got = mmdBuild(d);
    ok(/\[0\.5, 1\]/.test(got), '0〜1 に収める（' + got.split('\n').pop().trim() + '）');
    const f = mmdParse('flowchart LR\n  A[一]\n  B[二]\n  A --> B');
    f.rows[0].a = '一[二]|三';                  // 形を壊す文字
    ok(/A\[一二三\]/.test(mmdBuild(f)), '括弧と縦棒を落とす');
}

console.log('ノードごとの色');
{
    const painted = 'flowchart LR\n  A[一]\n  B[二]\n  A --> B\n'
        + '  style A fill:#F2DAD8,stroke:#C4564E,color:#3a2408';
    const d = mmdParse(painted);
    ok(!!d, '色の付いた図も、表になる');
    ok(d.rows[0].color === '#C4564E', '色はノードに付いて読み込まれる', d.rows[0].color);
    ok(d.rows[1].color === undefined, '色の無いノードには付かない');
    // 読み込んで書き戻すと、同じ文字に戻ることを確認する。
    // 変わると、開いて閉じただけのノートが、同期先で変更として扱われる。
    ok(mmdBuild(d).trim() === painted.trim(), '往復しても同じ文字', mmdBuild(d));

    // 色を外したノードは、style の行ごと消す。
    // 色の無い style が残ると、mermaid が透明に塗る指定として扱うためである。
    d.rows[0].color = undefined;
    ok(!/style/.test(mmdBuild(d)), '色を外すと、行ごと消える', mmdBuild(d));

    // 削除したノードの色が、書き戻した文字に残らないことを確認する。
    const e = mmdParse(painted);
    e.rows.splice(0, 1);
    ok(!/style A/.test(mmdBuild(e)), '削除したノードの色は残さない', mmdBuild(e));

    // amber が書く形の style だけを読み込む。
    // 手で書いた複雑な `style` を色だけの表に入れると、書き戻したときに色以外の指定が消えるためである。
    ok(mmdParse('flowchart LR\n  A[一]\n  style A fill:red,stroke-width:4px') === null,
       '知らない形の style は、表にしない');

    // 色を淡くする計算を確認する。
    ok(soften('#C4564E', 0.22) === '#F2DAD8', '白と混ぜて淡くする', soften('#C4564E', 0.22));
    ok(soften('#000000', 0) === '#FFFFFF', '白の割合が最大なら白');
}

madeTest().then(() => {
    console.log(bad ? '\n' + bad + ' 件ちがいます' : '\nぜんぶ通りました');
    process.exit(bad ? 1 : 0);
}, (e) => { console.error(e); process.exit(2); });
