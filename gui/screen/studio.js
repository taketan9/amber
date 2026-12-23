'use strict';
// 図の編集画面（左に表、右に図）と、コードブロックの色付けと画像の説明文。

const FLOW_SHAPE = [['box', '四角'], ['round', '丸み'], ['diamond', 'ひし形']];
const FLOW_DIR = [['LR', '左から右'], ['TD', '上から下'], ['RL', '右から左'], ['BT', '下から上']];

let studio = null;
let studioTimer = 0;

/// 図の編集画面を開く。`node` は表示画面の図（`.mermaid`）か、描画できなかったコードブロック。
async function studioOpen(node) {
    const md = node && node.dataset ? node.dataset.md : undefined;
    if (md === undefined) { say('この図の元のコードを取得できないため、変更できません。「コード」の画面で編集してください'); return; }
    const src = fenceBody(md);
    if (src === null) { say('図ではありません'); return; }
    const data = mmdParse(src);
    studio = { node, data, text: src, raw: !data, good: '' };
    el('studio').hidden = false;
    studioDraw();
    studioShow();
}

/// ` ```mermaid ` の中身を取り出す。図でなければ `null`。
function fenceBody(md) {
    const m = /^`{3,}\s*mermaid\s*\n([\s\S]*?)\n?`{3,}\s*$/.exec(String(md).trim());
    return m ? m[1] : null;
}

/// 現在の表（またはコード）から、図のコードを作る。
function studioText() {
    return studio.raw ? studio.text : mmdBuild(studio.data);
}

function studioClose() {
    el('studio').hidden = true;
    clearTimeout(studioTimer);
    studio = null;
    el('read').focus();
}

/// 編集した図を、ノートへ書き戻す。
async function studioOk() {
    const md = '```mermaid\n' + studioText().trim() + '\n```';
    const node = studio.node;
    studioClose();
    await readSourceEdit(() => md, node);
}

// 表を描く

function studioDraw() {
    const box = el('studio');
    const spec = studio.data ? DIAGRAM_FORM[studio.data.kind] : null;
    box.querySelector('.kind').textContent = spec ? spec.name : '図';
    const swap = box.querySelector('#studioswap');
    // 図の編集画面は、表で直すことを主とし、コードで直すことは補助とする（本人が決めた）。
    // ボタンには、いま表示していない側の名前を表示する。
    swap.textContent = studio.raw ? '図で直す' : 'コードで直す';
    // 表に読み戻せなかった図では、表に切り替えるボタンを無効にする。
    // 押下しても何も起きないボタンを、押下できるように見せないためである。
    swap.disabled = studio.raw && !studio.data;
    swap.title = swap.disabled
        ? 'この図は表にできません（手で書いた形）。コードで直してください'
        : '';

    const form = box.querySelector('.form');
    form.textContent = '';
    if (studio.raw) { form.append(studioRaw()); return; }
    const d = studio.data;

    if (spec.title !== undefined) {
        form.append(studioField(spec.title, d.title, (v) => { d.title = v; studioShow(); }));
    }
    if (d.kind === 'flow') {
        form.append(studioPick('向き', FLOW_DIR, d.dir, (v) => { d.dir = v; studioShow(); }));
        form.append(studioFlow());
        return;
    }
    form.append(studioRows(spec.cols, d.rows, spec.add, () =>
        Object.fromEntries(spec.cols.map((c) => [c.k, c.check ? false : ''])), spec.deep));
    if (spec.deep) {
        form.append(tag('div', 'note',
            '「→」で一段深く、「←」で一段浅く。枝の下に枝を、'
            + 'そのまた下にも書けます（mermaid の枝と枝のあいだには文字を置けないので、'
            + '間に入れたい言葉は、一段下の枝として追加してください）。'));
    }
}

/// タイトルのような、1つだけの入力欄を作る。
function studioField(label, value, set) {
    const wrap = tag('div', 'grp');
    wrap.append(tag('label', '', label));
    const i = document.createElement('input');
    i.type = 'text';
    i.value = value || '';
    i.oninput = () => set(i.value);
    wrap.append(i);
    return wrap;
}

/// 選択する欄（向き・形）を作る。
function studioPick(label, opts, value, set) {
    const wrap = tag('div', 'grp');
    if (label) wrap.append(tag('label', '', label));
    const s = document.createElement('select');
    for (const [v, name] of opts) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = name;
        o.selected = v === value;
        s.append(o);
    }
    s.onchange = () => set(s.value);
    wrap.append(s);
    return wrap;
}

/// 行の並んだ表を作る。利用者は行を上下に移動・削除・追加できる。
/// 移動は ↑↓ のボタンで行う。ドラッグでは、離したときの移動先が分かりにくいためである。
function studioRows(cols, rows, addName, blank, deep) {
    const box = tag('div', 'rows');
    const head = tag('div', 'row hd');
    for (const c of cols) {
        const h = tag('span', '', c.label);
        h.style.flex = c.w ? c.w + ' 1 0' : '0 0 auto';
        head.append(h);
    }
    head.append(tag('span', 'sp' + (deep ? ' wide' : '')));
    box.append(head);

    // 枝の深さは、1つ上の行より1段深いところまでに制限する。
    // 親の無い枝を mermaid は描画せず、追加した行が図に表示されないためである。
    const roof = (n) => (n === 0 ? 0 : (rows[n - 1].at || 0) + 1);

    rows.forEach((r, n) => {
        const line = tag('div', 'row');
        if (deep) {
            // 深さはインデントで表示する。数字で「2」と書くより、
            // インデントされている形のほうが枝として読み取りやすいため。
            const pad = tag('span', 'deep');
            pad.style.flex = '0 0 ' + ((r.at || 0) * 17) + 'px';
            if (r.at) pad.textContent = '└';
            line.append(pad);
        }
        for (const c of cols) {
            const cell = studioCell(c, r);
            cell.style.flex = c.w ? c.w + ' 1 0' : '0 0 auto';
            line.append(cell);
        }
        const move = (to) => {
            if (to < 0 || to >= rows.length) return;
            rows.splice(to, 0, rows.splice(n, 1)[0]);
            if (deep) settle(rows);
            studioDraw();
            studioShow();
        };
        if (deep) {
            const shift = (by) => {
                r.at = Math.min(Math.max((r.at || 0) + by, 0), roof(n));
                settle(rows);
                studioDraw();
                studioShow();
            };
            const out = studioBtn('←', '一段浅く（親の隣へ）', () => shift(-1));
            const into = studioBtn('→', '一段深く（上の枝の下へ）', () => shift(1));
            out.disabled = (r.at || 0) === 0;
            into.disabled = (r.at || 0) >= roof(n);
            line.append(out, into);
        }
        line.append(studioBtn('↑', '一つ上へ', () => move(n - 1)));
        line.append(studioBtn('↓', '一つ下へ', () => move(n + 1)));
        line.append(studioBtn('✕', 'この行を消す', () => {
            rows.splice(n, 1);
            if (deep) settle(rows);
            studioDraw();
            studioShow();
        }));
        box.append(line);
    });

    const add = tag('button', 'add', '＋ ' + addName);
    add.onclick = () => {
        const fresh = blank();
        // 追加した枝は、直前の枝と同じ深さにする。枝の下に続けて追加する場合に、深さを指定し直さずに済む。
        if (deep && rows.length) fresh.at = rows[rows.length - 1].at || 0;
        rows.push(fresh);
        studioDraw();
        studioShow();
        // 追加した行の最初の欄に入力位置を移す。追加したあとに利用者が欄を選択し直さずに済むため。
        [...el('studio').querySelectorAll('.rows .row:not(.hd)')].pop()
            ?.querySelector('input')?.focus();
    };
    const wrap = tag('div', 'grp rowsgrp');
    wrap.append(box, add);
    return wrap;
}

/// 深さの飛びを詰める。行を移動・削除したあとに、親の無い枝が残ることがあるため。
function settle(rows) {
    let roof = 0;
    for (const r of rows) {
        r.at = Math.min(Math.max(r.at || 0, 0), roof);
        roof = r.at + 1;
    }
}

/// 1つの欄を作る。数は 0〜1 のスライダー、日付は日付の欄、それ以外は文字の欄にする。
function studioCell(c, r) {
    if (c.check) {
        const w = tag('label', 'chk');
        const i = document.createElement('input');
        i.type = 'checkbox';
        i.checked = !!r[c.k];
        i.onchange = () => { r[c.k] = i.checked; studioShow(); };
        w.append(i, tag('span', '', '点線'));
        w.title = '応答を表す点線の矢印にする';
        return w;
    }
    if (c.slide) {
        const w = tag('div', 'slide');
        const i = document.createElement('input');
        i.type = 'range';
        i.min = '0'; i.max = '1'; i.step = '0.05';
        i.value = String(num(r[c.k]));
        const n = tag('span', 'n', i.value);
        i.oninput = () => { r[c.k] = i.value; n.textContent = i.value; studioShow(); };
        w.append(i, n);
        return w;
    }
    const i = document.createElement('input');
    i.type = c.date ? 'date' : 'text';
    i.value = r[c.k] || '';
    i.placeholder = c.ph || '';
    i.oninput = () => { r[c.k] = i.value; studioShow(); };
    return i;
}

/// 流れ図のノードの表（文字・形・色・並べ替え・削除）と「図形を追加」を作る。
function studioFlowNodes(d) {
    const box = tag('div', 'rows');
    const head = tag('div', 'row hd');
    head.append(tag('span', '', '図形の中の文字'));
    head.querySelector('span').style.flex = '3 1 0';
    const sh = tag('span', '', '形');
    sh.style.flex = '0 0 92px';
    const ch = tag('span', '', '色');
    ch.style.flex = '0 0 104px';
    head.append(sh, ch, tag('span', 'sp'));
    box.append(head);

    d.rows.forEach((r, n) => {
        const line = tag('div', 'row');
        const i = document.createElement('input');
        i.type = 'text';
        i.value = r.a || '';
        i.placeholder = '書く';
        i.style.flex = '3 1 0';
        i.oninput = () => { r.a = i.value; studioRelabel(); studioShow(); };
        line.append(i);
        const pick = studioPick('', FLOW_SHAPE, r.shape, (v) => { r.shape = v; studioShow(); });
        pick.classList.add('bare');
        pick.style.flex = '0 0 92px';
        line.append(pick);
        // 色の欄は、形の欄の隣に置く。主な流れと行き止まりを、形だけでなく色でも区別できるようにするため。
        // 色はフォルダと同じ11色とし、画面ごとに色の名前を増やさない。
        const paint = studioPick('', [['', '色なし'], ...PALETTE.map(([h, name]) => [h, name])],
                                 r.color || '', (v) => {
                                     r.color = v || undefined;
                                     studioPaint(paint, v);
                                     studioShow();
                                 });
        paint.classList.add('bare', 'paint');
        paint.style.flex = '0 0 104px';
        studioPaint(paint, r.color || '');
        line.append(paint);
        const move = (to) => {
            if (to < 0 || to >= d.rows.length) return;
            d.rows.splice(to, 0, d.rows.splice(n, 1)[0]);
            studioDraw(); studioShow();
        };
        line.append(studioBtn('↑', '一つ上へ', () => move(n - 1)));
        line.append(studioBtn('↓', '一つ下へ', () => move(n + 1)));
        line.append(studioBtn('✕', 'この図形を削除', () => {
            const gone = d.rows.splice(n, 1)[0];
            d.edges = d.edges.filter((e) => e.from !== gone.id && e.to !== gone.id);
            studioDraw(); studioShow();
        }));
        box.append(line);
    });
    const addNode = tag('button', 'add', '＋ 図形を追加');
    addNode.onclick = () => {
        const id = freshId(d.rows.map((r) => r.id));
        d.rows.push({ id, a: '', shape: 'box' });
        // 追加したノードを、それまで最後だったノードと線でつなぐ。つながっていないノードは
        // 図の隅に離れて表示されるので、追加とつなぐ操作はたいてい一緒に行うため。
        const prev = d.rows[d.rows.length - 2];
        if (prev) d.edges.push({ from: prev.id, b: '', to: id });
        studioDraw(); studioShow();
        // 追加したノードの欄に入力位置を移す。追加したあとに利用者が欄を選択し直さずに済むため。
        [...el('studio').querySelectorAll('.rowsgrp')][0]
            ?.querySelector('.row:last-of-type input')?.focus();
    };
    const g1 = tag('div', 'grp rowsgrp');
    g1.append(tag('label', '', '図形'), box, addNode);
    return g1;
}

/// 流れ図の線の表（始点・言葉・終点・削除）と「線を追加」を作る。
function studioFlowEdges(d) {
    const ebox = tag('div', 'rows');
    const ehead = tag('div', 'row hd');
    for (const [t, w] of [['ここから', '2 1 0'], ['線の言葉', '2 1 0'], ['ここへ', '2 1 0']]) {
        const s = tag('span', '', t);
        s.style.flex = w;
        ehead.append(s);
    }
    ehead.append(tag('span', 'sp'));
    ebox.append(ehead);

    const pickable = () => d.rows.map((r) => [r.id, (r.a || '').trim() || r.id]);
    d.edges.forEach((e, n) => {
        const line = tag('div', 'row');
        const from = studioPick('', pickable(), e.from, (v) => { e.from = v; studioShow(); });
        from.classList.add('bare', 'nodepick'); from.style.flex = '2 1 0';
        const label = document.createElement('input');
        label.type = 'text';
        label.value = e.b || '';
        label.placeholder = '（なし）';
        label.style.flex = '2 1 0';
        label.oninput = () => { e.b = label.value; studioShow(); };
        const to = studioPick('', pickable(), e.to, (v) => { e.to = v; studioShow(); });
        to.classList.add('bare', 'nodepick'); to.style.flex = '2 1 0';
        line.append(from, label, to);
        line.append(studioBtn('✕', 'この線を消す', () => {
            d.edges.splice(n, 1);
            studioDraw(); studioShow();
        }));
        ebox.append(line);
    });
    const addEdge = tag('button', 'add', '＋ 線を追加');
    addEdge.onclick = () => {
        if (d.rows.length < 2) { say('線を引くには、図形が2つ必要です'); return; }
        d.edges.push({ from: d.rows[0].id, b: '', to: d.rows[1].id });
        studioDraw(); studioShow();
    };
    const g2 = tag('div', 'grp rowsgrp');
    g2.append(tag('label', '', '線'), ebox, addEdge);
    return g2;
}

/// 流れ図の編集欄を作る。ノードの表と線の表の2つを並べる。
/// 線の始点と終点はノードの名前から選択させる。ID を入力させると、削除したノードを指す線が残るため。
function studioFlow() {
    const d = studio.data;
    const wrap = document.createDocumentFragment();
    const g1 = studioFlowNodes(d);
    const g2 = studioFlowEdges(d);
    wrap.append(g1, g2);
    return wrap;
}

/// 色を選択するプルダウンを、選択した色で塗る。色の名前だけでは、どの色か分からないためである。
function studioPaint(pick, hex) {
    const s = pick.querySelector('select');
    if (!s) return;
    s.style.color = hex || '';
    s.style.fontWeight = hex ? '700' : '';
    pick.style.background = hex ? soften(hex, 0.18) : '';
    pick.style.borderRadius = hex ? '7px' : '';
}

/// ノードの名前を変更したら、線の「ここから／ここへ」の選択肢の表示名だけを書き換える。
/// 編集欄の全体を描き直すと、入力中の欄から caret が外れるためである。
function studioRelabel() {
    for (const pick of el('studio').querySelectorAll('.nodepick select')) {
        for (const o of pick.options) {
            const r = studio.data.rows.find((x) => x.id === o.value);
            if (r) o.textContent = (r.a || '').trim() || r.id;
        }
    }
}

/// まだ使われていないノードの ID を1つ返す。`A`…`Z` を使い切ったら `N1`、`N2`…とする。
function freshId(used) {
    for (let n = 0; n < 26; n++) {
        const id = String.fromCharCode(65 + n);
        if (!used.includes(id)) return id;
    }
    for (let n = 1; ; n++) if (!used.includes('N' + n)) return 'N' + n;
}

/// mermaid のコードで編集する欄を作る。表にできない図を編集する場合に使う。
function studioRaw() {
    const wrap = tag('div', 'grp rawgrp');
    wrap.append(tag('label', '', 'mermaid のコード'));
    const t = document.createElement('textarea');
    t.value = studio.text;
    t.spellcheck = false;
    t.oninput = () => { studio.text = t.value; studioShow(); };
    wrap.append(t);
    if (!studio.data) {
        wrap.append(tag('div', 'note',
            'この図は表にできない形（手で書いたか、ambər の知らない書き方）です。'
            + '右の図を見ながら、ここで直してください。'));
    }
    return wrap;
}

function studioBtn(text, title, go) {
    const b = tag('button', 'mini', text);
    b.title = title;
    b.onclick = go;
    return b;
}

function tag(name, cls, text) {
    const n = document.createElement(name);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
}

// 図を描く

/// 入力が 170 ミリ秒止まってから、図を描き直す。
/// 1文字ごとに描くと、入力途中のコードに対して「図にできません」が点滅するためである。
function studioShow() {
    clearTimeout(studioTimer);
    studioTimer = setTimeout(studioRender, 170);
}

async function studioRender() {
    if (!studio) return;
    const src = studioText().trim();
    const view = el('studio').querySelector('.view');
    const err = el('studio').querySelector('.err');
    let lib;
    try {
        lib = await loadMermaid();
    } catch (e) {
        err.hidden = false;
        err.textContent = '図を読めません: ' + (e && why(e) ? why(e) : e);
        return;
    }
    if (!studio) return;
    // 描画に失敗すると、mermaid が大きさを測るための要素が画面に残る。
    // 入力のたびに描き直して残る数が増えるため、`sweepMermaid` で削除する。
    const id = 'studio' + (++mermaidSeq);
    try {
        const { svg } = await lib.render(id, src);
        if (!studio) return;
        view.innerHTML = svg;
        studio.good = svg;
        err.hidden = true;
    } catch (e) {
        if (!studio) return;
        // 直前に描画できた図を残したまま、エラーを表示する。図を消すと、編集している対象が見えなくなるため。
        if (studio.good) view.innerHTML = studio.good;
        err.hidden = false;
        err.textContent = 'いまの書き方では図になりません: ' + (e && why(e) ? why(e) : e);
    } finally {
        sweepMermaid(id);
    }
}

// 図の編集画面のイベント処理

el('studio').addEventListener('keydown', (e) => {
    // 図の編集画面の中で入力したキーを、外側のショートカットに渡さない。
    // 渡すと、`⌘B` で太字、`⌘E` で画面の切り替えなどが実行されるためである。
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.code === 'Escape') { e.preventDefault(); studioClose(); return; }
    if (isEnter(e) && (e.metaKey || e.ctrlKey)) { e.preventDefault(); studioOk(); }
});
el('studio').addEventListener('mousedown', (e) => {
    if (e.target.id === 'studio') studioClose();
});
el('studioswap').onclick = () => {
    if (studio.raw) {
        // コードから表に切り替える。読めない場合は表にせず、メッセージを表示する。
        // 読めないコードを無理に表へ入れると、読めなかった部分が消えるため。
        const back = mmdParse(studio.text);
        if (!back) { say('いまの文字は表にできません（コード画面で直してください）'); return; }
        studio.data = back;
        studio.raw = false;
    } else {
        studio.text = studioText();
        studio.raw = true;
    }
    studioDraw();
    studioShow();
};
el('studiocancel').onclick = () => studioClose();
el('studiook').onclick = () => studioOk();

/// コードブロックに、コード画面と同じ Monaco の色を付ける。
/// 別のハイライタを使うと、コード画面と表示画面で同じコードの色が異なるためである。
async function paintCode() {
    const seq = readSeq;
    for (const code of el('read').querySelectorAll('pre > code[class^="language-"]')) {
        const lang = code.className.replace('language-', '').trim();
        // 図として描画する `mermaid` と `amber` には、色を付けない（依頼 437）。
        // Monaco は知らない言語も span で囲み、`amber` のブロックの琥珀色を黒で上書きするためである。
        if (!lang || lang === 'mermaid' || lang === 'amber') continue;
        try {
            const painted = await monaco.editor.colorize(code.textContent, lang, { tabSize: 4 });
            // 色付けを待つ間に表示画面が再描画された場合は、古い要素に色を付けず、処理を終える。
            if (seq !== readSeq) return;
            code.innerHTML = painted;
        } catch {
            // 色付けに失敗した場合は、色を付けずに表示する。
        }
    }
}


function findPictures() {
    const dir = state.open ? dirOf(state.open.path) : '';
    for (const img of el('read').querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (src && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('//')) {
            showPicture(img, absPath(src, dir));
        }
        // 画像の `alt` は書いた人の説明文のため、画像の下に表示する。
        // `alt` が空の場合は、空の説明欄が表示されないように何も追加しない。
        const alt = (img.getAttribute('alt') || '').trim();
        const box = document.createElement('figure');
        keepMark(img, box);
        img.replaceWith(box);
        box.append(img);
        if (alt) {
            const cap = document.createElement('figcaption');
            cap.textContent = alt;
            box.append(cap);
        }
    }
}
