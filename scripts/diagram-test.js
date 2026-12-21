#!/usr/bin/env node
/* 図の編集画面が、図を失わないかを確認する試験。
 *
 * **図を表で編集できるためには、表をテキストに戻せる必要がある。** 読み込んで組み立て直した文字が
 * 元の文字と1文字でも違うと、その差は保存したときにノートへ書き込まれる。つまり、利用者が編集していない
 * ところが書き換わる。そのため `cmdDiagram` が作る8種類すべてについて、
 * 「読み込み、組み立て直し、元と同じになる」ことを確認する。
 *
 * もう1つは逆の確認で、**読み込めない形を、読み込めたことにしない。** 枝の下の枝や、区切りが
 * 2つある予定表を平らに読み込むと、書き戻したときに利用者に通知せずに形が変わるため。
 * そのような図は `null` を返し、文字で編集する画面を表示するのが正しい。
 *
 *     node scripts/diagram-test.js
 */
'use strict';

// 図を読み書きする gui/screen/diagram.js だけを読み込んで実行する。このファイルは DOM を使わない。
// 間接の eval を使う。直接の eval では、関数がこのファイルのスコープに閉じ、下の試験から呼び出せないため。
(0, eval)(require('./gui-source').screenFile('diagram'));

let bad = 0;
const ok = (yes, what) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) bad++;
};

// `cmdDiagram` が作る8種類の図。ここを直した場合は、`cmdDiagram` も直っているか確認すること。
const MADE = {
    '流れ図': 'flowchart LR\n  A[書く]\n  B[見直す]\n  C[出す]\n  A --> B\n  B --> C',
    '分かれ道': 'flowchart LR\n  A{足りている？}\n  B[出す]\n  C[足す]\n'
        + '  A -->|はい| B\n  A -->|いいえ| C',
    'マインドマップ': 'mindmap\n  root((来年やること))\n    仕事\n      資格をとる\n    家\n    体\n    学び',
    '年表': 'timeline\n  title 今年\n  4月 : 引っ越し\n  7月 : 新しい仕事\n  11月 : 旅行',
    '予定表': 'gantt\n  title 段取り\n  dateFormat YYYY-MM-DD\n  axisFormat %m/%d\n'
        + '  section やること\n  下ごしらえ :t0, 2026-09-10, 3d\n  本番 :t1, 2026-09-13, 5d',
    '四象限': 'quadrantChart\n  title やることの置きどころ\n'
        + '  x-axis いつでも --> いま\n  y-axis 小さい --> 大きい\n'
        + '  quadrant-1 すぐやる\n  quadrant-2 段取りする\n'
        + '  quadrant-3 あとで\n  quadrant-4 誰かに頼む\n'
        + '  "週報": [0.9, 0.8]\n  "片付け": [0.2, 0.3]',
    'やりとり': 'sequenceDiagram\n  participant 私\n  participant 相手\n'
        + '  私->>相手: お願いする\n  相手-->>私: わかった',
    '円グラフ': 'pie showData\n  "仕事" : 5\n  "家" : 3\n  "ほか" : 2',
};

console.log('作った図が、そのまま戻るか');
for (const [name, want] of Object.entries(MADE)) {
    const d = mmdParse(want);
    if (!d) { ok(false, name + '（読み込めない）'); continue; }
    const got = mmdBuild(d);
    ok(got === want, name);
    if (got !== want) console.log('--- 元 ---\n' + want + '\n--- 戻 ---\n' + got);
    // 2回目も同じかを確認する。図の編集画面は開いて閉じてまた開かれるため、
    // **1回目だけ一致しても、一致しているとは言えない。**
    if (d) ok(mmdBuild(mmdParse(got) || d) === got, name + '（2回目）');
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

    // 親の無い孫の枝は、段を詰めて親のある形にする。そのまま持つと、書き戻した
    // ときに mermaid がその枝を表示しないため。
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
    // **読み込んで書き戻すと、同じテキストに戻る。** ずれると、開いて閉じただけの
    // ノートが同期先で変更として扱われるため。
    ok(mmdBuild(d).trim() === painted.trim(), '往復しても同じ文字', mmdBuild(d));

    // 色を外したら、style の行ごと消す。色の無い style が残ると、
    // mermaid はそれを「透明に塗る」指定として扱うため。
    d.rows[0].color = undefined;
    ok(!/style/.test(mmdBuild(d)), '色を外すと、行ごと消える', mmdBuild(d));

    // ノードを削除したら、そのノードの色も書かない（線と同じ扱い）。
    const e = mmdParse(painted);
    e.rows.splice(0, 1);
    ok(!/style A/.test(mmdBuild(e)), '削除したノードの色は残さない', mmdBuild(e));

    // **amber が書いた形の style だけを読み込む。** 利用者が手で書いた複雑な `style` を、色だけの
    // 表に入れると、書き戻したときに色以外の指定が消えるため。
    ok(mmdParse('flowchart LR\n  A[一]\n  style A fill:red,stroke-width:4px') === null,
       '知らない形の style は、表にしない');

    // 色を淡くする計算を確認する。
    ok(soften('#C4564E', 0.22) === '#F2DAD8', '白と混ぜて淡くする', soften('#C4564E', 0.22));
    ok(soften('#000000', 0) === '#FFFFFF', '白の割合が最大なら白');
}

console.log(bad ? '\n' + bad + ' 件ちがいます' : '\nぜんぶ通りました');
process.exit(bad ? 1 : 0);
