'use strict';
// 図のソースの読み込みと書き出し。iPhone 版のビルドも diagram.js をそのままコピーして使う。

/// 図の種類を判定する。
function mmdKind(src) {
    const head = src.split('\n').map((l) => l.trim())
        .find((l) => l && !l.startsWith('%%')) || '';
    if (/^(flowchart|graph)\b/.test(head)) return 'flow';
    if (/^pie\b/.test(head)) return 'pie';
    if (/^mindmap\b/.test(head)) return 'mind';
    if (/^timeline\b/.test(head)) return 'time';
    if (/^gantt\b/.test(head)) return 'gantt';
    if (/^quadrantChart\b/.test(head)) return 'quad';
    if (/^sequenceDiagram\b/.test(head)) return 'seq';
    return null;
}

/// 図の文字を、表に読み戻す。読み取れない場合は `null` を返す（その場合は文字で直す画面になる）。
///
/// **読み取れなかった行を、通知せずに除外しない。** 一部だけ読み取れた表を表示すると、直して
/// 保存した時点で読み取れなかった行が消え、消えたことに利用者が気づくのは何日も後に
/// なるため。そのため、一行でも読み取れなければ、表にすること自体をやめる。
///
/// 表にしない行（`dateFormat`、`x-axis`、注釈など）は **`head` にそのまま
/// 保持しておき、書き戻すときに戻す**。読み取れた行だけを組み立て直し、それ以外は元の文字のままとする。
function mmdParse(src) {
    const kind = mmdKind(src);
    if (!kind) return null;
    const live = src.split('\n').filter((l) => l.trim() !== '');
    if (!live.length) return null;

    // マインドマップだけは、**インデントが意味を持つ**（枝の深さを表す）ため、別の方法で読み取る。
    if (kind === 'mind') {
        const lines = live.slice(1).filter((l) => !l.trim().startsWith('%%'));
        const rootAt = lines.findIndex((l) => /^\s*root\(\(/.test(l));
        if (rootAt < 0) return null;
        const kids = lines.filter((_, i) => i !== rootAt);
        // 形を指定した枝（`枝[四角]`）は表にできない。表にすると形の指定が失われるため。
        if (kids.some((l) => /[[({]/.test(l.trim()))) return null;
        const deep = (l) => /^\s*/.exec(l)[0].length;
        // **インデントの幅を、深さの番号に変換する。** 空白が二つでも四つでも
        // 「一段下」は一段下のため、現れたインデントの幅を浅い順に並べて
        // 何番目かを深さとする。人が書いた図の空白の数に依存しないため。
        const steps = [...new Set(kids.map(deep))].sort((x, y) => x - y);
        const rows = kids.map((l) => ({ a: l.trim(), at: steps.indexOf(deep(l)) }));
        // 深さが二段以上増える行（親の無い孫）は、そのまま保持すると書き戻したときに
        // 形が変わるため、深さを詰めて親のある形にしておく。
        let top = 0;
        for (const r of rows) {
            r.at = Math.min(r.at, top);
            top = r.at + 1;
        }
        return {
            kind, first: 'mindmap', head: [], edges: [],
            title: (/root\(\((.*)\)\)/.exec(lines[rootAt]) || ['', ''])[1],
            rows,
        };
    }

    const first = live[0].trim();
    const head = [];
    const rows = [];
    const edges = [];
    /// ノードごとの色（流れ図だけ）。`{ ノードの ID: '#RRGGBB' }`
    const paint = {};
    let title = '';
    // タイトルを表に表示する種類の図だけ、タイトルの行を取り出す。表示しない種類の図では
    // `head` に残す。利用者が編集していない行を書き換えないため。
    const wantsTitle = !!(DIAGRAM_FORM[kind] || {}).title;

    for (const line of live.slice(1)) {
        const l = line.trim();
        if (l.startsWith('%%')) { head.push('  ' + l); continue; }
        if (wantsTitle && /^title\b/.test(l)) { title = l.replace(/^title\s*/, ''); continue; }

        if (kind === 'pie') {
            const m = /^"(.*)"\s*:\s*([\d.]+)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[2] }); continue; }
        } else if (kind === 'quad') {
            const m = /^"(.*)"\s*:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[3], c: m[2] }); continue; }
            if (/^(x-axis|y-axis|quadrant-)/.test(l)) { head.push('  ' + l); continue; }
        } else if (kind === 'time') {
            const m = /^(.*?)\s*:\s*(.*)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[2] }); continue; }
        } else if (kind === 'gantt') {
            if (/^(dateFormat|axisFormat|excludes|todayMarker|tickInterval|weekday)\b/.test(l)) {
                head.push('  ' + l);
                continue;
            }
            // **section は一つまで読む。** section が二つある予定表を一つの表として読むと、
            // 書き戻したときに全部の行が一つの section へ移り、表には表示されない変更が起きるため。
            if (/^section\b/.test(l)) {
                if (head.some((h) => /^\s*section\b/.test(h))) return null;
                head.push('  ' + l);
                continue;
            }
            const m = /^(.*?)\s*:\s*(?:[^,]*,\s*)?(\d{4}-\d{2}-\d{2})\s*,\s*(.+)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[2], c: m[3] }); continue; }
        } else if (kind === 'seq') {
            // 登場する人は行から作り直すので、`participant` の行は保持しない。
            // 保持すると、名前を変更したときに古い名前の列がもう一つ表示されるため。
            if (/^participant\b/.test(l)) continue;
            const m = /^(\S+?)\s*(-->>|->>|-->|->)\s*(\S+?)\s*:\s*(.*)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[3], c: m[4], dashed: m[2].startsWith('--') }); continue; }
        } else {
            const n = /^([A-Za-z_]\w*)\s*([[({])(.*?)[\])}]$/.exec(l);
            if (n) {
                rows.push({ id: n[1], a: n[3], shape: { '{': 'diamond', '(': 'round' }[n[2]] || 'box' });
                continue;
            }
            const e = /^([A-Za-z_]\w*)\s*-->\s*(?:\|(.*?)\|\s*)?([A-Za-z_]\w*)$/.exec(l);
            if (e) { edges.push({ from: e[1], b: e[2] || '', to: e[3] }); continue; }
            // ノードの色。**amber が書く形の `style` だけを読む。** 利用者が手で書いた
            // `style`（線の太さや破線）を色だけの表に入れると、書き戻したときに色以外の指定が
            // 消えるため。読めない形の場合は表にせず、図の編集画面の文字の入力欄で直させる。
            const c = NODE_STYLE.exec(l);
            if (c) { paint[c[1]] = c[3]; continue; }
        }
        return null;    // 読めない行が一つでもあれば、表にしない
    }
    if (!rows.length) return null;
    // 色はノードの行に持たせる。表の行と色の行を別々に持つと、ノードを削除したときに
    // 色の行だけが残り、削除したはずのノードが図に再び現れるため。
    for (const r of rows) if (paint[r.id]) r.color = paint[r.id];
    const dir = (/^(?:flowchart|graph)\s+(\w+)/.exec(first) || [])[1] || 'LR';
    return { kind, first, head, title, rows, edges, dir };
}

/// 表を、図の文字に書き戻す。
function mmdBuild(d) {
    const q = (t) => String(t ?? '').trim().replace(/"/g, '”');
    // ノードの名前に括弧や縦棒が含まれると、mermaid はそこで形の指定が終わったと解釈し、
    // 図が壊れる。利用者が入力できる欄なので、書き戻す際にこれらの文字を取り除く。
    const plain = (t) => String(t ?? '').trim().replace(/[[\]{}()|]/g, '');
    const live = d.rows.filter((r) => Object.values(r).some((v) => String(v ?? '').trim()));
    const head = d.head.join('\n');
    const body = (first, rows) =>
        [first, d.title ? '  title ' + d.title : '', head, rows.join('\n')]
            .filter((s) => s !== '').join('\n');

    if (d.kind === 'mind') {
        // 深さ一段につき空白を二つ付ける。中心が空白二つなので、一段目の枝は空白四つにする。
        return 'mindmap\n  root((' + (plain(d.title) || 'まん中') + '))\n'
            + live.map((r) => ' '.repeat(4 + (r.at || 0) * 2) + plain(r.a)).join('\n');
    }
    if (d.kind === 'pie') {
        return body(d.first, live.map((r) => '  "' + q(r.a) + '" : ' + (Number(r.b) || 0)));
    }
    if (d.kind === 'quad') {
        return body(d.first, live.map((r) =>
            '  "' + q(r.a) + '": [' + num(r.c) + ', ' + num(r.b) + ']'));
    }
    if (d.kind === 'time') {
        return body(d.first, live.map((r) => '  ' + (q(r.a) || '　') + ' : ' + q(r.b)));
    }
    if (d.kind === 'gantt') {
        return body(d.first, live.map((r, n) =>
            '  ' + q(r.a) + ' :t' + n + ', ' + (q(r.b) || '2026-01-01') + ', ' + (q(r.c) || '1d')));
    }
    if (d.kind === 'seq') {
        const who = [...new Set(live.flatMap((r) => [r.a, r.b]).map(plain).filter(Boolean))];
        return body(d.first, [
            ...who.map((w) => '  participant ' + w),
            ...live.filter((r) => r.a && r.b).map((r) =>
                '  ' + plain(r.a) + (r.dashed ? '-->>' : '->>') + plain(r.b) + ': ' + q(r.c)),
        ]);
    }
    const wrap = { box: ['[', ']'], round: ['(', ')'], diamond: ['{', '}'] };
    const seen = new Set(live.map((r) => r.id));
    return body('flowchart ' + (d.dir || 'LR'), [
        ...live.map((r) => {
            const [o, c] = wrap[r.shape] || wrap.box;
            return '  ' + r.id + o + (plain(r.a) || r.id) + c;
        }),
        // 削除したノードを指している線は書き戻さない。書き戻すと、mermaid が
        // 名前だけのノードを自動で作り、削除したはずのノードが図に再び現れるため。
        ...d.edges.filter((e) => seen.has(e.from) && seen.has(e.to)).map((e) =>
            '  ' + e.from + ' -->' + (e.b.trim() ? '|' + plain(e.b) + '|' : '') + ' ' + e.to),
        // 色の行は最後にまとめて書く。ノードと線の行が先にあるほうが、コードのままでも
        // 図の形を先に読み取れるため。
        ...live.filter((r) => r.color).map((r) => nodeStyle(r.id, r.color)),
    ]);
}

// ノードの色

/// 図のノードの色。**色の名前は amber のどこでも同じ十一色**（フォルダの色と同じ）とする。
/// 利用者が覚える色の名前を、画面ごとに増やさないため。
///
/// 表示画面では**色を淡くして塗り、元の濃い色で枠線を引く**。濃い色のまま塗ると
/// ノードの中の文字が読みにくくなり、色によって白い文字に替える必要が生じるため。
/// 淡い背景であれば、文字の色はいつも同じ濃い色でよい。
const NODE_INK = '#3a2408';

/// amber が書く `style` の形。**`mmdParse` はこの形だけを読み戻す。**
const NODE_STYLE =
    /^style\s+([A-Za-z_]\w*)\s+fill:(#[0-9A-Fa-f]{6}),stroke:(#[0-9A-Fa-f]{6}),color:(#[0-9A-Fa-f]{6})$/;

/// 白と混ぜて淡くする。`keep` はもとの色の割合。
function soften(hex, keep) {
    const n = parseInt(String(hex).slice(1), 16);
    if (!Number.isFinite(n)) return hex;
    const mix = (v) => Math.round(v * keep + 255 * (1 - keep));
    return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255]
        .map((v) => mix(v).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/// 一つのノードの `style` の行を作る。
function nodeStyle(id, hex) {
    return '  style ' + id + ' fill:' + soften(hex, 0.22)
        + ',stroke:' + String(hex).toUpperCase() + ',color:' + NODE_INK;
}

/// 値を 0〜1 に収める。**入力を誤っても図が壊れないようにするため。**
/// 四象限の図は、枠の外の点を表示しないので、点が消えたように見える。
function num(v) {
    const n = Number(String(v ?? '').trim());
    return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : 0.5;
}

/// この色の上に濃い色の文字を置けるかを返す。**塗りの明るさで判断する。**
/// 白い文字は明るい黄色の上では読めず、濃い文字は深い青の上では読めないため。
/// 人の目が感じる明るさは色ごとに重みが異なるので、赤・緑・青に重みを掛けて計算する。
function light(hex) {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return (r * 0.299 + g * 0.587 + b * 0.114) > 150;
}

/// 図の種類ごとの表の形。**列の名前をそのまま説明にする。** 列の名前が「なに」「いつ」
/// であれば、何を入力すればよいかを別に書かなくて済むため。
const DIAGRAM_FORM = {
    // 流れ図だけは表が二つ（ノードと線）なので、デスクトップ版は `studioFlow` が別に描画する。
    // **それでも `cols` は書いておく。** iPhone 版はここを読んで欄を作るので、
    // `cols` が無いと「形は選択できるのに名前を入力する欄が無い」画面になるため。
    flow: {
        name: '流れ図', add: '図形を追加',
        cols: [{ k: 'a', label: '図形の中の文字', w: 3, ph: '書く' }],
    },
    pie: {
        name: '円グラフ', title: 'タイトル', add: '割合を追加',
        cols: [{ k: 'a', label: '名前', w: 3, ph: '仕事' },
               { k: 'b', label: '数', w: 1, ph: '5' }],
    },
    quad: {
        name: '四象限', title: 'タイトル', add: 'やることを追加',
        cols: [{ k: 'a', label: 'やること', w: 3, ph: '週報' },
               { k: 'b', label: '影響', w: 1, ph: '0.8', slide: true },
               { k: 'c', label: '期限の近さ', w: 1, ph: '0.9', slide: true }],
    },
    time: {
        name: '年表', title: 'タイトル', add: 'できごとを追加',
        cols: [{ k: 'a', label: 'いつ', w: 1, ph: '4月' },
               { k: 'b', label: 'なに', w: 3, ph: '引っ越し' }],
    },
    gantt: {
        name: '予定表', title: 'タイトル', add: 'やることを追加',
        cols: [{ k: 'a', label: 'やること', w: 3, ph: '下ごしらえ' },
               { k: 'b', label: '始まり', w: 1, ph: '2026-09-10', date: true },
               { k: 'c', label: '長さ', w: 1, ph: '3d' }],
    },
    mind: {
        name: 'マインドマップ', title: 'まん中', add: '枝を追加', deep: true,
        cols: [{ k: 'a', label: '枝', w: 1, ph: '仕事' }],
    },
    seq: {
        name: 'やりとり', title: 'タイトル', add: 'やりとりを追加',
        cols: [{ k: 'a', label: 'だれが', w: 2, ph: '私' },
               { k: 'b', label: 'だれに', w: 2, ph: '相手' },
               { k: 'c', label: 'なにを', w: 3, ph: 'お願いする' },
               { k: 'dashed', label: '応答', w: 0, check: true }],
    },
};
