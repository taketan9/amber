'use strict';
// 図の編集画面（左に表、右に図）と、コードブロックの色付けと画像の説明文。

const FLOW_SHAPE = [['box', '四角'], ['round', '丸み'], ['diamond', 'ひし形']];
const FLOW_DIR = [['LR', '左から右'], ['TD', '上から下'], ['RL', '右から左'], ['BT', '下から上']];

let studio = null;
let studioTimer = 0;

/// 図の編集画面を開く。`node` は表示画面の図（`.mermaid`）か、描画できなかったコードブロック。
async function studioOpen(node) {
    const md = node && node.dataset ? node.dataset.md : undefined;
    if (md === undefined) { say('この図の元の文字が取れません'); return; }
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
    // 表として読み戻せなかった図は、表に切り替えられない。押下できるように見えて
    // 何も起きないボタンより、押下できないと分かるボタンのほうがよいため、ボタンを無効にする。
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

/// タイトルのような、一つだけの入力欄を作る。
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
///
/// **並べ替えをドラッグで行わない。** ドラッグは掴む場所を探す必要があり、
/// 離したときにどこへ移ったかが分かりにくいため。↑↓ のボタンであれば、
/// 一行ずつ見ながら移動できる。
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

    // **親の無い枝を作らせない。** 一段目の次にいきなり三段目を置くと、
    // mermaid はその枝を捨てる。画面では追加したのに図に表示されないという、
    // いちばん分かりにくい壊れ方になるため。深くできるのは「一つ上の行より
    // 一段だけ」までとする。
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
        // **追加した枝は、直前の枝と同じ深さにする。** 一段目に戻すと、枝の下に
        // 続きを書いている途中で、追加するたびに深さが一段目に戻るため。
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

/// 一つの欄を作る。数は 0〜1 のスライダー、日付は日付の欄、それ以外は文字の欄にする。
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
        // **色の欄は形の欄の隣に置く。** ノードごとに色を決められないと、流れ図は
        // 「どれが主な流れでどれが行き止まりか」を形だけで表すことになるため。色の名前は
        // フォルダと同じ十一色とし、利用者が覚える色の名前を画面ごとに増やさない。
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

/// 流れ図の編集欄を作る。**ノードの表と線の表**の二つを並べる。
///
/// 線の始点と終点は、ノードの名前から選択させる。`A`、`B` のような ID を利用者に
/// 入力させると、削除したノードを指したままの線が残るため。
function studioFlow() {
    const d = studio.data;
    const wrap = document.createDocumentFragment();
    const g1 = studioFlowNodes(d);
    const g2 = studioFlowEdges(d);
    wrap.append(g1, g2);
    return wrap;
}

/// 色を選択するプルダウンを、選択した色で塗る。**色の名前だけでは色が分からないため。**
/// たとえば「ベルガモット」がどの色かを覚えている利用者はいない。
function studioPaint(pick, hex) {
    const s = pick.querySelector('select');
    if (!s) return;
    s.style.color = hex || '';
    s.style.fontWeight = hex ? '700' : '';
    pick.style.background = hex ? soften(hex, 0.18) : '';
    pick.style.borderRadius = hex ? '7px' : '';
}

/// ノードの名前を変更したら、線の「ここから／ここへ」に表示する名前も変更する。
///
/// **編集欄の全体を描き直さない。** 描き直すと、入力中の欄から caret が外れ、
/// 一文字ごとに欄を選択し直すことになるため。変わるのは選択肢の表示名だけなので、
/// 表示名だけを書き換える。
function studioRelabel() {
    for (const pick of el('studio').querySelectorAll('.nodepick select')) {
        for (const o of pick.options) {
            const r = studio.data.rows.find((x) => x.id === o.value);
            if (r) o.textContent = (r.a || '').trim() || r.id;
        }
    }
}

/// まだ使われていないノードの ID を一つ返す。`A`…`Z` を使い切ったら `N1`、`N2`…とする。
function freshId(used) {
    for (let n = 0; n < 26; n++) {
        const id = String.fromCharCode(65 + n);
        if (!used.includes(id)) return id;
    }
    for (let n = 1; ; n++) if (!used.includes('N' + n)) return 'N' + n;
}

/// コードで編集する欄を作る。**表にできない図を編集する手段**であり、mermaid の書き方を
/// 覚えた利用者には早く編集できる手段でもある。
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

/// 入力のたびに図を描き直す。**利用者を待たせない程度に間隔を置く。** 一文字ごとに
/// 描くと、入力途中の不完全なコードに対して「図にできません」が点滅するため。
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
    // **図の編集画面は、mermaid の描画の残りがいちばん溜まる場所である。** 入力のたびに
    // 描き直すので、図にならないコードを入力しているあいだは一文字ごとに描画が失敗する。
    // 失敗した描画の残りを片付けないと、その数だけ溜まるため、`sweepMermaid` で取り除く。
    const id = 'studio' + (++mermaidSeq);
    try {
        const { svg } = await lib.render(id, src);
        if (!studio) return;
        view.innerHTML = svg;
        studio.good = svg;
        err.hidden = true;
    } catch (e) {
        if (!studio) return;
        // **直前に描画できた図を残したまま、エラーを表示する。** 図を消すと、入力を誤った
        // 一文字のあいだ図が消え、利用者が何を編集していたのか分からなくなるため。
        if (studio.good) view.innerHTML = studio.good;
        err.hidden = false;
        err.textContent = 'いまの書き方では図になりません: ' + (e && why(e) ? why(e) : e);
    } finally {
        sweepMermaid(id);
    }
}

// 図の編集画面のイベント処理

el('studio').addEventListener('keydown', (e) => {
    // 図の編集画面の中で入力したキーを、外側のショートカット（`b` で太字、`e` で画面の
    // 切り替えなど）に渡さない。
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

/// コードブロックに色を付ける。
///
/// **Monaco の色付けをそのまま使う。** 別のハイライタは使わない。
/// Monaco は既にデスクトップ版の中で `rust` も `js` も色分けしており、同じ言語に
/// 二つの色分けを持つと、編集画面と表示画面で色が異なるノートになるため。
/// 対応する言語は `vendor/monaco/vs/basic-languages` にあるものがそのまま使われる。
async function paintCode() {
    const seq = readSeq;
    for (const code of el('read').querySelectorAll('pre > code[class^="language-"]')) {
        const lang = code.className.replace('language-', '').trim();
        // mermaid は図として描画するので、文字に色を付けない。
        //
        // `amber` も Monaco に渡さない（依頼 437）。`amber` のブロックは絵であり、言語ではないため。
        // Monaco は知らない言語でも文字を span で囲んで返し、その色が
        // **amber のブロックの琥珀色を上書きして、文字が黒く表示される。**
        if (!lang || lang === 'mermaid' || lang === 'amber') continue;
        try {
            const painted = await monaco.editor.colorize(code.textContent, lang, { tabSize: 4 });
            // 待っているあいだに表示画面が組み直された場合は、利用者は既に別のノートを表示している。
            if (seq !== readSeq) return;
            code.innerHTML = painted;
        } catch {
            // Monaco が知らない言語の場合は、色を付けずにそのまま表示する。
            // **色が付かなくても、コードは読めるため。**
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
        // **`alt` は書いた人の説明文なので、画像の下に表示する。** 表示しなければ、
        // 読み上げ機能でしか伝わらない文字になるため。`alt` が空の場合は何も追加しない。
        // 空の説明欄を表示すると、説明が無いことを示しているように見えるため。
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
