'use strict';
// 図（mermaid）の描画と、図を追加する操作。

// 図（mermaid）

/// mermaid が大きさを測るために作成した一時的な要素を削除する。
///
/// `render(id, …)` は `#<id>` と `#d<id>` を `document.body` に作成して
/// 大きさを測る。成功した場合は mermaid が削除するが、**失敗した場合は残したままにする**。
/// 残った要素がたまると画面の上に並び、幅を持つためノートの表示が狭くなる。**そのため、呼び出した側が削除する。**
function sweepMermaid(id) {
    for (const at of [id, 'd' + id]) {
        const n = document.getElementById(at);
        // **`document.body` の直下にある要素だけを削除する。** mermaid は返す SVG にも
        // 渡した id をそのまま付けるため、id だけで削除すると**画面に挿入した
        // 図そのもの**が消え、図が 1 つも表示されなくなるため。
        // 削除の対象は、大きさを測るために作成された一時的な要素だけとする。
        if (n && n.parentElement === document.body) n.remove();
    }
    // 以前の描画で残った要素も、あわせて削除する。
    for (const x of document.body.querySelectorAll(':scope > [id^="dmmd"], :scope > [id^="dstudio"]')) {
        x.remove();
    }
}

/// **mermaid は、図のあるノートを開くまで読み込まない。** mermaid は 3.4MB あり、ほとんどの
/// ノートには図が無いため、起動のたびに読み込む必要は無い。
let Mermaid = null;
let mermaidSeq = 0;

/// 図に使う色。**円グラフも年表もマインドマップも、この十一色を使う**。図ごとに
/// 別の色の並びを持つと、同じノートの中で色の意味が変わるため。
///
/// フォルダの色（`PALETTE`）は使わない。フォルダの色は明るさも鮮やかさも同じくらいで、
/// 広い面積を塗ると古い印象の図になるため。7px の点と、円の三割を占める
/// 面積では、同じ色ではうまく見えない。
///
/// 明るさを上げ、鮮やかさを落とした**淡い色**にする。濃い色を並べると、
/// 円の面積の大半が暗い色になり、図全体が暗く見えるため。ノートの背景は白く、その上に
/// 置く図が背景より重く見える理由は無い。
///
/// 淡い色のため、**文字は白ではなく濃い茶色**にする（`pieSectionTextColor`）。
/// 明るい背景の上の白い文字は読めないため。
const FAMILY = [
    '#F7BD5C', '#8FC8E8', '#A8D9A8', '#C9AEE0', '#F7A99C', '#8ED9CE',
    '#EFDA8A', '#AEBBEE', '#F4B4CE', '#C6DE8E', '#D3D3D9',
];

/// 淡い色の上に置く文字の色。
const FAMILY_INK = '#3a2408';

/// 図の配色（mermaid の themeVariables）を、適用中のテーマの色から作る。
function mermaidVars(v, dark) {
    return {
        background: v('--paper', '#fffdf8'),
        primaryColor: v('--rail', '#f3ecdf'),
        primaryTextColor: v('--ink', '#2a2011'),
        primaryBorderColor: v('--amber', '#f0a52b'),
        secondaryColor: v('--list', '#f8f3e8'),
        tertiaryColor: v('--paper', '#fffdf8'),
        lineColor: v('--ink-3', '#9a8a6f'),
        textColor: v('--ink', '#2a2011'),
        mainBkg: v('--rail', '#f3ecdf'),
        nodeBorder: v('--amber', '#f0a52b'),
        clusterBkg: v('--list', '#f8f3e8'),
        clusterBorder: v('--line', '#e4d9c4'),
        edgeLabelBackground: v('--paper', '#fffdf8'),
        // 円グラフの色。**mermaid の既定の鮮やかな12色は、琥珀色と並べると調和しない。**
        // そのため、図に使う11色（`FAMILY`）を渡して、図の色を統一する。
        ...Object.fromEntries(FAMILY.map((c, n) => ['pie' + (n + 1), c])),
        // 年表は `cScale` を参照する。渡さないと**灰色の帯が並ぶだけ**に
        // なり、「いつ何があったか」がすべて同じ重さに見えるため。
        // 文字は塗りの上に表示されるため、濃い色の上は白、明るい色の上は濃い茶色にする。
        ...Object.fromEntries(FAMILY.flatMap((c, n) => [
            ['cScale' + n, c],
            ['cScaleLabel' + n, light(c) ? '#2a2011' : '#ffffff'],
            ['cScaleInv' + n, c],
        ])),
        pieStrokeColor: v('--paper', '#fffdf8'),
        pieOuterStrokeColor: v('--line', '#e4d9c4'),
        pieTitleTextColor: v('--ink', '#2a2011'),
        pieSectionTextColor: FAMILY_INK,
        pieLegendTextColor: v('--ink-2', '#6b5a41'),
        pieOpacity: '1',
        fontSize: '14px',
        // ノードの文字の色。
        nodeTextColor: v('--ink', '#2a2011'),
        darkMode: dark,
    };
}

/// 円グラフ・年表・マインドマップの色と文字の大きさを、CSS の文字列で返す。
function mermaidCss(v) {
    return '.pieTitleText{font-size:15px;font-weight:700}'
        + '.slice{font-size:13px;font-weight:600}'
        + '.pieCircle{stroke:' + v('--paper', '#fffdf8') + ';stroke-width:2px}'
        + '.pieOuterCircle{stroke:' + v('--line', '#e4d9c4') + '}'
        + '.legend text{font-size:13px}'
        // 年表のラベルの文字。**縮小される分を見込んで大きめにする。** 出来事が
        // 増えるほど図は横に長くなり、長くなった分だけ全体が縮小されて文字も小さくなるため。
        + '.timeline text,.timeline tspan{font-size:15px}'
        + '.timeline .sectionTitle,.timeline .sectionTitle tspan{font-weight:700}'
        // マインドマップだけは `themeVariables` を参照しない。そのままでは灰色と藤色で
        // 描かれ、琥珀色のノートの上で**図だけが別のアプリ**のように見えるため、CSS で色を指定する。
        // 枝は円グラフと同じ十一色にして、中心は琥珀色にする。
        // **中心は、ただの丸い橙色にしない。** 濃い琥珀色で塗り、
        // 一段明るい琥珀色の枠線を付け、影を 1 つ付ける。枝より手前にある
        // ように見えないと、形から中心だと分からないため。
        + '.mindmap-node.section--1 circle.basic{fill:#C97F16;stroke:'
            + v('--amber', '#f0a52b') + ';stroke-width:3px;'
            + 'filter:drop-shadow(0 2px 5px rgba(0,0,0,.28))}'
        + '.mindmap-node.section--1 .nodeLabel{color:#fff;font-weight:700;font-size:15px}'
        + FAMILY.map((c, n) =>
            // 色が淡いため、枝の背景を 14% の濃さにすると背景と区別できない。
            // 塗りを濃くし、枠線は一段暗くして形がはっきり見えるようにする。
            '.mindmap-node.section-' + n + ' .node-bkg{fill:color-mix(in srgb,' + c
                + ' 46%,' + v('--paper', '#fffdf8') + ');stroke:color-mix(in srgb,'
                + c + ' 78%,#6b5a41)}'
            // **枝の文字の色は amber が指定する。** 指定しないと mermaid が
            // 塗りの色から文字の色を決め、明るい琥珀色の枝では薄い文字が薄い背景の上に
            // 表示されて読めないため。背景はどの枝も淡い色のため、文字はノートの文字の色でよい。
            + '.mindmap-node.section-' + n + ' .nodeLabel{color:'
                + v('--ink', '#2a2011') + ';font-weight:600}'
            + '.mindmap-node.section-' + n + ' line{stroke:color-mix(in srgb,'
                + c + ' 78%,#6b5a41);stroke-width:2px}'
            // 線は淡い色のままだと背景と区別できないため、一段暗くした色で描く。
            + '.edge.section-edge-' + n + '{stroke:color-mix(in srgb,'
                + c + ' 72%,#6b5a41);stroke-width:2.5px}').join('');
}

/// 図の設定を返す。**背景の明暗に合わせる。** 図だけが白いと、暗いテーマの画面でまぶしいため。
function mermaidOpts() {
    // mermaid の既定の図は**紫と水色**で、ノートの背景とも琥珀色とも合わず、図だけが
    // 別のアプリから貼り付けたように見える。そのため `base` に色を渡して、いま適用して
    // いるテーマの色で描画する（テーマを変えると図の色も変わる）。
    const css = getComputedStyle(document.documentElement);
    const v = (name, or_) => (css.getPropertyValue(name) || '').trim() || or_;
    const dark = isDark();
    return {
        startOnLoad: false,
        // **書き損じの絵を、mermaid に描かせない。**
        //
        // 既定では、図の文字に誤りがあると mermaid は**エラーの赤い図を描いて
        // 残す**。その場所は `document.body` で、amber の `catch` ではその図を削除できない。
        // 入力するたびに描き直すため、一文字ごとに 1 つずつ増え、画面の上に
        // 「Syntax error in text」が並ぶ。残った図は幅を持つため、**ノートの表示が左へ狭くなる**。
        // 元に戻す（⌘Z）は文字を戻すだけで、残った図は削除されないため、
        // ノートを閉じて開き直すまで直らない。そのため、エラーの図を描かせない。
        suppressErrorRendering: true,
        theme: 'base',
        themeVariables: mermaidVars(v, dark),
        // 円グラフの文字の大きさと線の色、年表とマインドマップの色を CSS で指定する。
        themeCSS: mermaidCss(v),
        flowchart: { curve: 'basis', padding: 14, nodeSpacing: 44, rankSpacing: 46, htmlLabels: true },
        pie: { textPosition: 0.62, useMaxWidth: true },
        sequence: { actorMargin: 44, mirrorActors: false },
        // 年表は、既定ではラベルが小さく、中の文字が読めない。「いつ何があった
        // か」を見る図のため、ラベルを広げて文字に余白を持たせる。
        timeline: {
            useMaxWidth: true, width: 168, height: 66,
            padding: 10, boxMargin: 12, boxTextMargin: 8,
            diagramMarginX: 22, diagramMarginY: 18, leftMargin: 70,
        },
        // 予定表は、既定では狭い幅に目盛りが詰まり、日付が重なって読めない。
        // 横幅いっぱいまで広げ、棒と余白を広げて、目盛りの文字の間隔を空ける。
        gantt: {
            // **広い幅で描いてから、表示できる幅まで縮小する。** 既定の幅では目盛りが
            // 重なって日付が読めない（`09/1009/12…` になる）ため。広い幅で描けば
            // 文字の間隔が空き、`useMaxWidth` が表示の幅に合わせて全体を縮小する。
            useWidth: 980, useMaxWidth: true,
            barHeight: 22, barGap: 7,
            topPadding: 48, leftPadding: 88, gridLineStartPadding: 32,
            fontSize: 12, sectionFontSize: 12, numberSectionStyles: 4,
        },
        // ノートは人が書いたもののため、図のラベルに書いた HTML は実行しない。
        securityLevel: 'strict',
        fontFamily: '-apple-system, "Hiragino Sans", "Yu Gothic UI", sans-serif',
    };
}

// 読点でも矢印でも区切れるようにする。利用者は入力しながら決めるため、
// どちらで区切ったかを覚えていないため。
const diagramParts = (v) => v.split(/\s*(?:→|->|、|,)\s*/).filter(Boolean);
const diagramName = (n) => String.fromCharCode(65 + n);

/// 図の種類ごとに、言葉を尋ねて mermaid の文字列を作る。取り消された場合は null を返す。
const DIAGRAM_MAKERS = {
    flow: async (ask3) => {
        const v = await ask3('順に並べる言葉', '「→」か読点で区切ってください', '書く → 見直す → 出す');
        if (v === null) return null;
        const step = diagramParts(v);
        return '```mermaid\nflowchart LR\n'
            + step.map((t, n) => '  ' + diagramName(n) + '[' + t + ']').join('\n') + '\n'
            + step.slice(1).map((_, n) => '  ' + diagramName(n) + ' --> ' + diagramName(n + 1)).join('\n')
            + '\n```';
    },
    branch: async (ask3) => {
        const q = await ask3('分かれ道の問い', '', '左利きですか？');
        if (q === null) return null;
        const yes = await ask3('「はい」のとき', '', '左利きのハサミを使う');
        if (yes === null) return null;
        const no = await ask3('「いいえ」のとき', '', '右利きのハサミを使う');
        if (no === null) return null;
        return '```mermaid\nflowchart LR\n  A{' + q + '}\n  B[' + yes + ']\n  C[' + no + ']\n'
            + '  A -->|はい| B\n  A -->|いいえ| C\n```';
    },
    mind: async (ask3) => {
        const root = await ask3('まん中に置く言葉', '', '来年やること');
        if (root === null) return null;
        const v = await ask3('そこから広げる言葉', '読点で区切ってください', '仕事、家、体、学び');
        if (v === null) return null;
        return '```mermaid\nmindmap\n  root((' + root + '))\n'
            + diagramParts(v).map((t) => '    ' + t).join('\n') + '\n```';
    },
    time: async (ask3) => {
        const title = await ask3('年表のタイトル', '', '今年');
        if (title === null) return null;
        const v = await ask3('できごと', '「いつ: なに」を読点で区切ってください',
            '4月: 引っ越し、7月: 新しい仕事、11月: 旅行');
        if (v === null) return null;
        const rows = diagramParts(v).map((x) => {
            const m = /^(.*?)\s*[:：]\s*(.*)$/.exec(x.trim());
            return m ? '  ' + m[1] + ' : ' + m[2] : '  ' + x.trim() + ' : ';
        });
        return '```mermaid\ntimeline\n  title ' + title + '\n' + rows.join('\n') + '\n```';
    },
    gantt: async (ask3) => {
        const title = await ask3('予定表のタイトル', '', '段取り');
        if (title === null) return null;
        const v = await ask3('やること', '「なに: 始まり, 何日」を読点で区切ってください',
            '下ごしらえ: 2026-09-10, 3d、本番: 2026-09-13, 5d');
        if (v === null) return null;
        const rows = v.split(/\s*[、]\s*/).filter(Boolean).map((x, n) => {
            const m = /^(.*?)\s*[:：]\s*(.*)$/.exec(x.trim());
            return m ? '  ' + m[1] + ' :t' + n + ', ' + m[2] : '  ' + x.trim() + ' :t' + n + ', 1d';
        });
        return '```mermaid\ngantt\n  title ' + title + '\n  dateFormat YYYY-MM-DD\n'
            + '  axisFormat %m/%d\n  section やること\n' + rows.join('\n') + '\n```';
    },
    quad: async (ask3) => {
        const v = await ask3('置くもの', '「なに: 影響, 期限の近さ」を 0〜1 で。読点で区切ってください',
            '週報: 0.8, 0.9、片付け: 0.3, 0.2、勉強: 0.9, 0.2');
        if (v === null) return null;
        const rows = v.split(/\s*[、]\s*/).filter(Boolean).map((x) => {
            const m = /^(.*?)\s*[:：]\s*([\d.]+)\s*,\s*([\d.]+)/.exec(x.trim());
            return m ? '  "' + m[1] + '": [' + m[3] + ', ' + m[2] + ']' : null;
        }).filter(Boolean);
        return '```mermaid\nquadrantChart\n  title やることの優先順\n'
            + '  x-axis 期限遠 --> 期限近\n  y-axis 影響小 --> 影響大\n'
            + '  quadrant-1 すぐやる\n  quadrant-2 段取りする\n'
            + '  quadrant-3 あとで\n  quadrant-4 誰かに頼む\n' + rows.join('\n') + '\n```';
    },
    seq: async (ask3) => {
        const a2 = await ask3('だれが', '', '私');
        if (a2 === null) return null;
        const b2 = await ask3('だれに', '', '相手');
        if (b2 === null) return null;
        const what = await ask3('なにを', '', 'お願いする');
        if (what === null) return null;
        return '```mermaid\nsequenceDiagram\n  participant ' + a2 + '\n  participant ' + b2 + '\n'
            + '  ' + a2 + '->>' + b2 + ': ' + what + '\n  ' + b2 + '-->>' + a2 + ': わかった\n```';
    },
    pie: async (ask3) => {
        const v = await ask3('割合', '「名前 数」を読点で区切ってください', '仕事 5、家 3、ほか 2');
        if (v === null) return null;
        const rows = v.split(/\s*[、,]\s*/).filter(Boolean).map((x) => {
            const m = /^(.*?)\s+([\d.]+)$/.exec(x.trim());
            return m ? '  "' + m[1] + '" : ' + m[2] : '  "' + x.trim() + '" : 1';
        });
        return '```mermaid\npie showData\n' + rows.join('\n') + '\n```';
    },
};

/// 図の種類を選択させて、図を作成する。
///
/// **利用者は mermaid の書き方を覚えなくてよい。** よく使う種類だけを表示し、項目の名前を
/// 入力させてひな形を挿入する。複雑な図は書き方を覚えた人が書けばよく、
/// それを画面に載せると「難しいもの」に見えて誰も使わなくなるため。
async function cmdDiagram() {
    const kind = await askPick('どんな図', [
        { name: '流れ図', sub: 'A → B → C。手順や段取りに', value: 'flow' },
        { name: '分かれ道', sub: '「はい / いいえ」で分かれる', value: 'branch' },
        { name: 'マインドマップ', sub: '一つの言葉から枝を広げる', value: 'mind' },
        { name: '年表', sub: 'いつ何があったか。日記や記録に', value: 'time' },
        { name: '予定表', sub: '棒で見る段取り（ガント）', value: 'gantt' },
        { name: '四象限', sub: '影響と期限で、やることの順を決める', value: 'quad' },
        { name: 'やりとり', sub: '誰が誰に何を、の順番', value: 'seq' },
        { name: '円グラフ', sub: '割合を見せる', value: 'pie' },
    ], '選ぶと骨組みが入ります。中の言葉は、あとから書き換えられます');
    if (kind === null) return;

    const ask3 = async (title, foot, or_) => {
        const v = await askText(title, or_ || '', foot);
        return v === null ? null : (v.trim() || or_ || '');
    };
    const md = await DIAGRAM_MAKERS[kind](ask3);
    if (md === null) return;
    if (onRead()) await readPut(md);
    else put(md + '\n');
}

function loadMermaid() {
    if (Mermaid) return Promise.resolve(Mermaid);
    return new Promise((resolve, reject) => {
        // **Monaco のローダでは読み込まない。**
        //
        // mermaid のバンドルの中には、`define.amd` を検出して AMD モジュールとして登録する
        // 小さなパーサーが含まれている。ローダはその登録を mermaid として
        // 受け取るため、返ってくるのは `initialize` を持たない別のモジュールになる
        // （エラー「mermaid を読み込めません」の原因）。
        //
        // そのため、**`define` を一時的に隠してから、通常の `<script>` で読み込む。** バンドルは
        // 最後に `globalThis.mermaid` へ自身を登録する。
        //
        // **フラグ（`define.amd`）を消すだけでは足りない。** 中のパーサーは
        // `typeof define === 'function'` しか確認しておらず、フラグが無くても
        // 登録を行い、「無名の define は一つまで」のエラーで失敗するため。
        //
        // `define` を隠しているあいだに Monaco が言語の定義を読み込むと、今度は Monaco が
        // `define is not a function` で失敗する（図とコードブロックの両方があるノートで発生する）。
        // **そのため、コードブロックの色付けを先に終わらせてからこの関数を呼ぶ**
        // （`drawRead` を参照）。`define` を隠すのは初回の一度だけである。
        const keep = window.define;
        window.define = undefined;
        const back = () => { window.define = keep; };
        const tag = document.createElement('script');
        tag.src = 'vendor/mermaid/mermaid.min.js';
        tag.onload = () => {
            back();
            const lib = globalThis.mermaid;
            if (!lib || typeof lib.initialize !== 'function') {
                reject(new Error('mermaid を読み込めません（initialize がありません）'));
                return;
            }
            lib.initialize(mermaidOpts());
            Mermaid = lib;
            resolve(lib);
        };
        tag.onerror = () => {
            back();
            reject(new Error('vendor/mermaid が置かれていません（node gui/vendor.js）'));
        };
        document.head.append(tag);
    });
}

async function drawDiagrams() {
    const blocks = [...el('read').querySelectorAll('pre > code.language-mermaid')];
    if (!blocks.length) return;
    const seq = readSeq;
    let lib;
    try {
        lib = await loadMermaid();
    } catch (e) {
        say('図を読めません: ' + (e && why(e) ? why(e) : e));
        return;
    }
    if (seq !== readSeq) return;
    for (const code of blocks) {
        const src = code.textContent;
        const id = 'mmd' + (++mermaidSeq);
        try {
            const { svg } = await lib.render(id, src);
            if (seq !== readSeq) return;
            const box = document.createElement('div');
            box.className = 'mermaid';
            box.innerHTML = svg;
            // **元の文字と行番号を引き継ぐ。** 引き継がないと、文字に戻すとき
            // この図の中身がどこにも無く、**保存のたびに図が消える**ため。
            // 再描画でタグを置き換える処理では、置き換えた要素に必ず元の情報を引き継ぐ。
            keepMark(code.parentElement, box);
            code.parentElement.replaceWith(box);
        } catch (e) {
            // **描画できない図は、書いた文字のまま残す。** 削除すると、利用者が直す方法が無くなるため。
            if (seq !== readSeq) return;
            code.parentElement.classList.add('bad');
            code.parentElement.title = '図にできません: ' + (e && why(e) ? why(e) : e);
        } finally {
            sweepMermaid(id);
        }
    }
    // 置き換えたあとの要素にも、caret を置けないことを示す印と元の文字を付ける。
    if (seq === readSeq) armRead();
}

// 図の編集画面（図を見ながら、表で直す）

/// **書き方を覚えなくても、作成した図を直せるようにする。**
///
/// 図の作成（`cmdDiagram`）は選択するだけで済む。図の修正も、文字を書き換えるだけの方法にしない。
/// `flowchart LR` も `A -->|はい| B` も覚えていない人にとって、文字でしか直せない図は
/// 「作り直すしか方法が無いもの」で、それでは図を作成できるとは言えないため。
///
/// 図を押下すると、図の編集画面が開く。左に表、右に図を表示する。表を直すとその場で図が描き直される
/// ため、**意図どおりかを、保存する前に目で確認できる**。
///
/// **表に読み戻せない図でも、編集画面は開く。** 手で書いた複雑な図は表にならない
/// が、その場合は文字の入力欄を表示し、利用者は文字で直しながら右側で図を確認できる。
/// 編集画面を開けない図は無い。
