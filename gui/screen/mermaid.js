'use strict';
// 図（mermaid）の描画と、図を追加する操作。

// 図（mermaid）

/// mermaid が大きさを測るために `document.body` に作成した要素（`#<id>` と `#d<id>`）を削除する。
/// 描画に失敗すると mermaid は要素を残し、残った要素の幅でノートの表示が狭くなるためである。
function sweepMermaid(id) {
    for (const at of [id, 'd' + id]) {
        const n = document.getElementById(at);
        // `document.body` の直下にある要素だけを削除する。
        // mermaid は返す SVG にも同じ id を付けるため、id だけで削除すると、表示中の図まで消える。
        if (n && n.parentElement === document.body) n.remove();
    }
    // 以前の描画で残った要素も、あわせて削除する。
    for (const x of document.body.querySelectorAll(':scope > [id^="dmmd"], :scope > [id^="dstudio"]')) {
        x.remove();
    }
}

/// mermaid は、図のあるノートを開いたときに初めて読み込む。3.4MB あり、多くのノートでは使わないため。
let Mermaid = null;
let mermaidSeq = 0;

/// 円グラフ・年表・マインドマップに共通で使う11色。図ごとに色の並びを変えると、色の意味が変わるため。
/// フォルダの色（`PALETTE`）より淡くする。広い面積を濃い色で塗ると、図の全体が暗く見えるためである。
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
        // 円グラフには、mermaid の初期設定の12色の代わりに、図に使う11色（`FAMILY`）を渡す。
        ...Object.fromEntries(FAMILY.map((c, n) => ['pie' + (n + 1), c])),
        // 年表の色と文字の色。`cScale` を渡さないと、すべての時期が灰色で描画されて区別できない。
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
        // 年表のラベルの文字は大きめにする。出来事が増えると図が横に長くなり、全体が縮小されるためである。
        + '.timeline text,.timeline tspan{font-size:15px}'
        + '.timeline .sectionTitle,.timeline .sectionTitle tspan{font-weight:700}'
        // マインドマップは `themeVariables` を参照しないため、CSS で色を指定する。枝は円グラフと同じ11色にする。
        // 中心は濃い琥珀色で塗り、明るい枠線と影を付ける。形だけでは、枝と区別しにくいためである。
        + '.mindmap-node.section--1 circle.basic{fill:#C97F16;stroke:'
            + v('--amber', '#f0a52b') + ';stroke-width:3px;'
            + 'filter:drop-shadow(0 2px 5px rgba(0,0,0,.28))}'
        + '.mindmap-node.section--1 .nodeLabel{color:#fff;font-weight:700;font-size:15px}'
        + FAMILY.map((c, n) =>
            // 枝の色は淡く、14% の濃さで塗ると背景と区別できないため、46% の濃さで塗る。
            // 枠線は1段暗くし、枝の形がはっきり見えるようにする。
            '.mindmap-node.section-' + n + ' .node-bkg{fill:color-mix(in srgb,' + c
                + ' 46%,' + v('--paper', '#fffdf8') + ');stroke:color-mix(in srgb,'
                + c + ' 78%,#6b5a41)}'
            // 枝の文字の色は、ノートの文字の色にする。
            // 指定しないと mermaid が塗りの色から薄い文字の色を決め、淡い背景の上で読めないためである。
            + '.mindmap-node.section-' + n + ' .nodeLabel{color:'
                + v('--ink', '#2a2011') + ';font-weight:600}'
            + '.mindmap-node.section-' + n + ' line{stroke:color-mix(in srgb,'
                + c + ' 78%,#6b5a41);stroke-width:2px}'
            // 線は淡い色のままだと背景と区別できないため、一段暗くした色で描く。
            + '.edge.section-edge-' + n + '{stroke:color-mix(in srgb,'
                + c + ' 72%,#6b5a41);stroke-width:2.5px}').join('');
}

/// 図の設定を返す。色は、画面のテーマの明暗に合わせる。
function mermaidOpts() {
    // mermaid の `base` テーマに、適用中のテーマの色を渡す。
    // 初期設定の紫と水色は、ノートの背景や琥珀色と合わないためである。
    const css = getComputedStyle(document.documentElement);
    const v = (name, or_) => (css.getPropertyValue(name) || '').trim() || or_;
    const dark = isDark();
    return {
        startOnLoad: false,
        // 失敗した図を、mermaid に描かせない。初期設定の mermaid は、エラーの図を `document.body` に残す。
        // 入力のたびに「Syntax error in text」の図が増え、ノートの表示が狭くなるためである。
        suppressErrorRendering: true,
        theme: 'base',
        themeVariables: mermaidVars(v, dark),
        // 円グラフの文字の大きさと線の色、年表とマインドマップの色を CSS で指定する。
        themeCSS: mermaidCss(v),
        flowchart: { curve: 'basis', padding: 14, nodeSpacing: 44, rankSpacing: 46, htmlLabels: true },
        pie: { textPosition: 0.62, useMaxWidth: true },
        sequence: { actorMargin: 44, mirrorActors: false },
        // 年表は、初期設定ではラベルが小さく、中の文字を読めない。
        // いつ何があったかを読み取れるように、ラベルを広げて余白を付ける。
        timeline: {
            useMaxWidth: true, width: 168, height: 66,
            padding: 10, boxMargin: 12, boxTextMargin: 8,
            diagramMarginX: 22, diagramMarginY: 18, leftMargin: 70,
        },
        // 予定表は、初期設定の幅では目盛りが詰まり、日付が重なって読めない。
        // 横幅いっぱいに広げ、棒と余白も広げて、目盛りの文字の間隔を空ける。
        gantt: {
            // 広い幅で描画し、`useMaxWidth` で表示の幅まで縮小する。
            // 初期設定の幅では、目盛りの日付が重なって読めないためである（`09/1009/12…` と表示される）。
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

// 入力された項目を、矢印・読点・コンマのどれでも区切る。区切りの文字を、利用者が迷わずに入力できるようにするため。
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

/// 図の種類を選択させて、図を作成する。mermaid の書き方を知らない利用者も使えるように、項目の名前だけを尋ねる。
/// 種類はよく使うものに絞る。複雑な図は、書き方を知っている利用者がコードで書く。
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
        // mermaid を通常の `<script>` で読み込む。読み込むあいだは、`define` を一時的に外す。
        // Monaco のローダに登録されるのを防ぐためである。コードブロックの色付けを終えてから呼ぶ（`drawRead`）。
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
        say('図を表示できませんでした。図の表示に使うファイル（mermaid）を読み込めません。ambər をインストールし直してください');
        // 利用者が実行できない対処（コマンド）は、画面ではなくコンソールに出力する。
        console.warn('図を表示できません: ' + (e && why(e) ? why(e) : e));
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
            // 図に置き換えた要素に、元の文字と行番号を引き継ぐ。
            // 引き継がないと、Markdown に書き戻す際に図の中身が無く、保存でノートから図が消えるためである。
            keepMark(code.parentElement, box);
            code.parentElement.replaceWith(box);
        } catch (e) {
            // 描画できない図は、書いた文字のまま残す。利用者が文字を見て直せるようにするためである。
            if (seq !== readSeq) return;
            code.parentElement.classList.add('bad');
            code.parentElement.title = '図にできません: ' + (e && why(e) ? why(e) : e);
        } finally {
            sweepMermaid(id);
        }
    }
    // 置き換えたあとの要素も編集できないようにし、元の文字を持たせる。
    if (seq === readSeq) armRead();
}

// 図の編集画面（図を見ながら、表で直す）

/// 図を押下したときに、図の編集画面を開く。左の表で直すと、右の図がその場で描き直される。
