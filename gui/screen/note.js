'use strict';
// ノートの保存：編集の履歴・相手の変更の取り込み・ロック・新しいノート・キーの割り当て。

/// 取り消しとやり直しに使う、ノートの本文の履歴。保存のたびに積み、ノートを切り替えたら破棄する。
/// Monaco の履歴は、表や図の挿入で本文を置き換える `editor.setValue()` で消えるため、使わない。
let backs = [];
let forwards = [];
let lastSaved = '';
let steppingBack = false;
const BACKS = 120;

/// 過去のバージョン（`keep`）を1つの世代にまとめる時間（秒）。
/// 保存のたびに1世代を残すと、50世代の上限がすぐに埋まり、前日の状態が残らないためである。
const KEEP_GAP = 300;

/// 現在の状態を履歴に積む。`save()` の中から、書き込む直前に呼ばれる。
function keepStep(now) {
    if (steppingBack || now === lastSaved) return;
    if (lastSaved !== '') {
        backs.push(lastSaved);
        if (backs.length > BACKS) backs.shift();
        // 新しく入力したら、やり直しの履歴を破棄する。分岐した履歴を保持すると、
        // 「やり直し」がどの状態を指すのか分からなくなるため。
        forwards = [];
    }
    lastSaved = now;
    drawSteps();
}

function forgetSteps() {
    backs = [];
    forwards = [];
    lastSaved = '';
    drawSteps();
}

/// 2つの文字列で、初めて異なる行（0 起点）を返す。同じ場合は `-1` を返す。
/// 取り消しの後に、変わった場所へ移動するために使う。
function firstDiff(a, b) {
    const x = String(a).split('\n');
    const y = String(b).split('\n');
    const n = Math.min(x.length, y.length);
    for (let i = 0; i < n; i++) if (x[i] !== y[i]) return i;
    return x.length === y.length ? -1 : n;
}

/// 一段戻す（取り消し）／一段進める（やり直し）。
async function stepBack(forward) {
    const from = forward ? forwards : backs;
    const to = forward ? backs : forwards;
    if (!from.length || !editor) return;
    to.push(lastSaved);
    const text = from.pop();
    // 取り消した後は、変わった行へ移動する。`editor.setValue` は、caret と表示を先頭へ戻すためである。
    const at = firstDiff(lastSaved, text);
    steppingBack = true;
    loading = true;
    editor.setValue(text);
    loading = false;
    lastSaved = text;
    state.dirty = true;
    await save();
    steppingBack = false;
    await drawRead();
    drawCount();
    drawSteps();
    landBack(at);
    say(forward ? 'やり直しました' : '一つ戻しました');
}

/// 取り消しの後に、変わった行へ移動する。表示画面では、変わった行を含むブロックへ移動する。
/// 変わった行が無い場合（`-1`）は、移動しない。
function landBack(at) {
    if (at < 0) return;
    // コード画面が表示されているときは、Monaco の caret を移動する（`gotoHead` と同じ条件）。
    // 条件を `!== 'write'` と書くと、コード画面だけのときに移動しないため。
    if (view !== 'read' && editor) {
        const line = at + 1;
        editor.revealLineNearTop(line);
        editor.setPosition({ lineNumber: line, column: 1 });
    }
    if (view !== 'write') {
        // 表示画面のブロックは、元の文字の何行目から始まるかを `data-line` に持っている。
        // 変わった行を範囲に含むブロックが、移動先のブロックである。
        const cut = state.head ? state.head.split('\n').length - 1 : 0;
        const want = at + cut;
        let hit = null;
        for (const b of el('read').children) {
            const from2 = Number(b.dataset.line);
            if (Number.isNaN(from2)) continue;
            const span = Number(b.dataset.span) || 1;
            if (from2 <= want && want < from2 + span) { hit = b; break; }
            if (from2 > want) break;
            hit = b;
        }
        if (hit) hit.scrollIntoView({ block: 'center' });
    }
}

/// 矢印は文字ではなく線（SVG）で描く。「↩」は書体によって太さも向きも変わるため。
const STEP_ICON = (back) => '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="' + (back
        ? 'M6 3.6 2.4 7.2 6 10.8M2.4 7.2h6.9a3.4 3.4 0 0 1 0 6.8H7.4'
        : 'M10 3.6 13.6 7.2 10 10.8M13.6 7.2H6.7a3.4 3.4 0 0 0 0 6.8h1.9')
    + '" fill="none" stroke="currentColor" stroke-width="1.6"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// ベルのアイコン。通知の設定と、設定済みかどうかの確認を、画面の上部からできるようにする。
const BELL_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M8 1.6a3.9 3.9 0 0 0-3.9 3.9c0 3.4-1.3 4.4-1.3 4.4h10.4'
    + 's-1.3-1-1.3-4.4A3.9 3.9 0 0 0 8 1.6zM6.6 12.4a1.6 1.6 0 0 0 2.8 0"'
    + ' fill="none" stroke="currentColor" stroke-width="1.35"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 歯車のアイコン。文字の `⚙` は書体によって形と太さが変わるため、線で描く。
const GEAR_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + 'M6.27 1.53 L9.73 1.53 L10.5 3.67 L12.74 3.26 L14.47 6.27 L13.0 8.0 L14.47 9.73 L12.74 12.74 L10.5 12.33 L9.73 14.47 L6.27 14.47 L5.5 12.33 L3.26 12.74 L1.53 9.73 L3.0 8.0 L1.53 6.27 L3.26 3.26 L5.5 3.67Z'
    + 'M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4"'
    + ' fill="none" stroke="currentColor" stroke-width="1.35"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 送り（`‹` `›`）・閉じる（`✕`）・最大化（`⤢`）・表の寄せのアイコン。
/// 文字の記号は書体によって大きさと向きが変わるため、ほかのアイコンと同じく線で描く。
const CHEV_ICON = (right) => '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + (right ? 'M6.2 3.4 10.8 8 6.2 12.6' : 'M9.8 3.4 5.2 8 9.8 12.6')
    + '" fill="none" stroke="currentColor" stroke-width="1.6"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

const X_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M4.3 4.3 11.7 11.7M11.7 4.3 4.3 11.7" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

/// ノートだけを大きく表示するアイコン（`on` なら「元の大きさに戻す」）。四隅へ向かう矢印と、内側へ戻る矢印で描く。
const ZEN_ICON = (on) => '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + (on
        ? 'M12.8 3.2 9.6 6.4M9.6 6.4h3M9.6 6.4v-3M3.2 12.8 6.4 9.6M6.4 9.6h-3M6.4 9.6v3'
        : 'M13.2 2.8 10 6M13.2 2.8h-3M13.2 2.8v3M2.8 13.2 6 10M2.8 13.2h3M2.8 13.2v-3')
    + '" fill="none" stroke="currentColor" stroke-width="1.5"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 表の寄せのアイコン。向きを読み取る矢印（`⇤`）の代わりに、短い行を寄せた形で表す。
const ALIGN_ICON = (how) => '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + 'M3 4h10M3 12h10'
    + (how === 'left' ? 'M3 8h6' : how === 'right' ? 'M7 8h6' : 'M5 8h6')
    + '" fill="none" stroke="currentColor" stroke-width="1.5"'
    + ' stroke-linecap="round"/></svg>';

/// 目次の三本線のアイコン。`☰` も書体によって形が変わるので、同じく線で描く。
const TOC_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M2.6 4h10.8M2.6 8h10.8M2.6 12h10.8" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

/// ボタンのアイコン（SVG）を設定する。押下したときの処理は、別の場所で設定する。
/// 目次や設定のボタンはノートを開く前から表示されるため、`drawSteps` とは別に起動時に実行する。
function drawIcons() {
    const put = (node, svg) => { if (node && !node.innerHTML) node.innerHTML = svg; };
    put(el('tocbtn'), TOC_ICON);
    put(el('gear'), GEAR_ICON);
    put(el('findoff'), X_ICON);
    put(el('zenbtn'), ZEN_ICON(false));
    put(el('stripleft'), CHEV_ICON(false));
    put(el('stripright'), CHEV_ICON(true));
    put(document.querySelector('#calbox .hd .prev'), CHEV_ICON(false));
    put(document.querySelector('#calbox .hd .next'), CHEV_ICON(true));
    for (const b of document.querySelectorAll('#tablebar [data-do^="align:"]')) {
        put(b, ALIGN_ICON(b.dataset.do.slice('align:'.length)));
    }
}

function drawSteps() {
    const b = el('back');
    const f = el('fwd');
    if (!b || !f) return;
    if (!b.innerHTML) {
        b.innerHTML = STEP_ICON(true);
        f.innerHTML = STEP_ICON(false);
        b.onclick = () => stepBack(false);
        f.onclick = () => stepBack(true);
        const bell = el('bell');
        bell.innerHTML = BELL_ICON;
        bell.onclick = () => cmdRemind();
    }
    const bell = el('bell');
    bell.hidden = !state.open;
    // 通知が設定済みかどうかは、開いているノートの front matter の `remind:` で判断する。
    bell.classList.toggle('on', !!state.open && /(^|\n)remind:/.test(state.head || ''));
    const on = !!state.open;
    b.disabled = !on || !backs.length;
    f.disabled = !on || !forwards.length;
    b.hidden = !on;
    f.hidden = !on;
}

// ほかの端末からの変更

/// 開いているノートに、ほかの端末から反映された変更（`null` なら何も無い）。
/// 確認済みかどうかは利用者ごとの情報なので、ノートや共有のフォルダではなく `amber.json` に保存する。
let incoming = null;
let incomings = {};

function keepIncoming() {
    if (incoming) incomings[incoming.path] = incoming;
    else if (state.open) delete incomings[state.open.path];
    window.amber.remember({ incomings });
}

/// 開いているノートの、まだ確認していない変更を読み込む。
/// 見逃しを防ぐため、「確認した」を押下するまでは、ノートを開き直しても表示する。
function loadIncoming() {
    incoming = (state.open && incomings[state.open.path]) || null;
}

/// お知らせ欄（`#band`）に、ほかの端末から反映された変更の行数と、衝突した場所を表示する。
function drawBand() {
    const b = el('band');
    const spots = (incoming && incoming.spots) || [];
    const fields = (incoming && incoming.fields) || [];
    if (!incoming || (!incoming.came.length && !spots.length && !fields.length)) {
        b.hidden = true;
        b.innerHTML = '';
        return;
    }
    const who = (incoming.who || 'ほかの端末');
    b.hidden = false;
    if (spots.length || fields.length) {
        // 衝突した場所がある場合は、件数と、衝突した場所へ移動するボタンと、まとめて選択するボタンを表示する。
        const n = spots.length + fields.length;
        b.className = 'eyes';
        b.innerHTML = '<span class="dot"></span><span>' + escapeHtml(who) + 'と同じ箇所を編集していました（'
            + n + ' か所）。選択するまで、両方の内容を残しています</span>'
            + '<span class="nav">'
            + '<button class="k" data-go="-1">← 前</button><button class="k" data-go="1">次 →</button>'
            + '<button class="k" data-all="ours">すべてこの端末の変更を反映する</button>'
            + '<button class="k" data-all="theirs">すべて' + escapeHtml(who) + 'の変更を反映する</button></span>'
            + fields.map((f, i) => '<span class="fld">'
                + '<b>' + escapeHtml(fieldName(f.key)) + '</b>を両方の端末で変更していました：この端末「' + escapeHtml(f.ours) + '」／'
                + escapeHtml(who) + '「' + escapeHtml(f.theirs) + '」'
                + '<button class="k go" data-f="' + i + '" data-w="ours">この端末の変更を反映する</button>'
                + '<button class="k" data-f="' + i + '" data-w="theirs">' + escapeHtml(who) + 'の変更を反映する</button>'
                + (f.key === 'tags' ? '<button class="k" data-f="' + i + '" data-w="both">両方を反映する</button>' : '')
                + '</span>').join('');
        for (const x of b.querySelectorAll('[data-go]')) x.onclick = () => stepGadget(Number(x.dataset.go));
        for (const x of b.querySelectorAll('[data-all]')) x.onclick = () => chooseAll(x.dataset.all);
        for (const x of b.querySelectorAll('[data-f]')) x.onclick = () => chooseField(Number(x.dataset.f), x.dataset.w);
        return;
    }
    const n = incoming.came.length;
    b.className = '';
    b.innerHTML = '<span class="dot"></span><span>ほかの人が ' + n + ' 行更新しました</span>'
        + '<button class="act">確認した</button>';
    b.querySelector('.act').onclick = () => {
        incoming = null;
        keepIncoming();
        drawBand();
        paintIncoming();
    };
}

/// front matter のキーを、画面に表示する名前に変換する。
function fieldName(key) {
    return { title: 'タイトル', tags: 'タグ', created: '作った日', remind: '通知' }[key] || key;
}

/// 改行を行に含めたまま、文字列を行に分ける（core の `records` と同じ分け方）。
function rowsOf(text) {
    return text ? text.split(/(?<=\n)/) : [];
}

/// 衝突した場所を、行番号ではなく行の内容で本文から探す。自分の行の直後に、相手の行が並んでいる。
/// 利用者が解決済みで見つからない場合は、-1 を返す。
function spotAt(rows, spot) {
    const o = spot.ours;
    const t = spot.theirs;
    const n = o.length + t.length;
    if (!n) return -1;
    // 末尾の改行は比較しない。front matter を切り分ける際に、エディタの本文の末尾の改行が消えるためである。
    const same = (a, b) => a !== undefined && a.replace(/\n$/, '') === b.replace(/\n$/, '');
    for (let i = 0; i + n <= rows.length; i += 1) {
        let ok = true;
        for (let k = 0; k < o.length && ok; k += 1) if (!same(rows[i + k], o[k])) ok = false;
        for (let k = 0; k < t.length && ok; k += 1) if (!same(rows[i + o.length + k], t[k])) ok = false;
        if (ok) return i;
    }
    return -1;
}

/// 表示画面で、指定した行を含むいちばん外側のブロックを返す。内側の要素の行番号も確認する。
/// 箇条書きの外側の要素は、最初の項目の行番号しか持たないためである。
function blockOfLine(rd, line) {
    for (const b of rd.children) {
        const from = Number(b.dataset.line);
        if (Number.isNaN(from)) continue;
        let end = from + (Number(b.dataset.span) || 1);
        for (const c of b.querySelectorAll('[data-line]')) {
            const at = Number(c.dataset.line);
            if (!Number.isNaN(at)) end = Math.max(end, at + (Number(c.dataset.span) || 1));
        }
        if (from <= line && line < end) return b;
    }
    return null;
}

/// 衝突した場所の前に、反映する側（自分・相手・両方）を選択するボタンを置く。
/// ボタンはノートの文字ではないため、`paperToMd` は `.gadget` を書き戻さない。
function placeGadgets() {
    const rd = el('read');
    for (const g of rd.querySelectorAll('.gadget')) g.remove();
    if (!incoming || !incoming.spots || !incoming.spots.length) return;
    const rows = rowsOf(whole());
    const who = incoming.who || 'ほかの端末';
    incoming.spots.forEach((spot, n) => {
        const at = spotAt(rows, spot);
        if (at < 0) return;
        const top = blockOfLine(rd, at);
        if (!top) return;
        const g = document.createElement('div');
        g.className = 'gadget';
        g.contentEditable = 'false';
        const what = !spot.ours.length ? 'この端末では削除し、' + who + 'では編集していました'
            : !spot.theirs.length ? 'この端末では編集し、' + who + 'では削除していました'
            : '同じ行を両方の端末で編集していました';
        const hint = !spot.ours.length ? '（「この端末の変更を反映する」を押下すると、' + who + 'の行が削除されます）'
            : !spot.theirs.length ? '（「' + who + 'の変更を反映する」を押下すると、この行が削除されます）' : '';
        g.innerHTML = '<b>' + escapeHtml(what) + '</b>'
            + '<button class="go" data-w="ours">この端末の変更を反映する</button>'
            + '<button data-w="theirs">' + escapeHtml(who) + 'の変更を反映する</button>'
            + '<button data-w="both">両方を反映する</button>'
            + (hint ? '<span class="hint">' + escapeHtml(hint) + '</span>' : '');
        for (const x of g.querySelectorAll('button')) {
            x.onmousedown = (e) => e.preventDefault();
            x.onclick = () => chooseSpot(n, x.dataset.w);
        }
        top.before(g);
    });
}

/// 前または次の、衝突を選択するボタンへ移動する。
function stepGadget(dir) {
    const gs = [...el('read').querySelectorAll('.gadget')];
    if (!gs.length) return;
    const box = el('read').getBoundingClientRect();
    const mid = box.top + box.height / 2;
    // 表示している範囲の中央より下にある最初のもの（次）／上にある最後のもの（前）へ移動する。
    const to = dir > 0
        ? (gs.find((g) => g.getBoundingClientRect().top > mid + 8) || gs[0])
        : ([...gs].reverse().find((g) => g.getBoundingClientRect().top < mid - 8) || gs[gs.length - 1]);
    to.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/// 本文を丸ごと差し替えて保存する（front matter も含む）。
async function putWhole(text) {
    const cut = await ask('split', { text });
    state.head = cut.head || '';
    loading = true;
    editor.setValue(cut.body || '');
    loading = false;
    state.dirty = true;
    await save();
}

/// 衝突した場所の1つについて、反映する側を決める。`which` は ours / theirs / both。
async function chooseSpot(n, which) {
    if (!incoming || !incoming.spots || !incoming.spots[n]) return;
    const spot = incoming.spots[n];
    const rows = rowsOf(whole());
    const at = spotAt(rows, spot);
    if (at >= 0 && which !== 'both') {
        const drop = which === 'ours'
            ? [...Array(spot.theirs.length).keys()].map((k) => at + spot.ours.length + k)
            : [...Array(spot.ours.length).keys()].map((k) => at + k);
        if (drop.length) {
            const kept = rows.filter((_, i) => !drop.includes(i));
            const shift = (k) => (drop.includes(k) ? -1 : k - drop.filter((d) => d < k).length);
            incoming.came = incoming.came.map(shift).filter((k) => k >= 0);
            incoming.both = incoming.both.map(shift).filter((k) => k >= 0);
            await putWhole(kept.join(''));
        }
    } else if (at >= 0) {
        // 両方を残す。利用者が既に決めたので、相手の行に付けた「両方を残した」の色付けは外す。
        const from = at + spot.ours.length;
        incoming.both = incoming.both.filter((k) => k < from || k >= from + spot.theirs.length);
    }
    incoming.spots.splice(n, 1);
    if (!incoming.spots.length && !(incoming.fields || []).length && !incoming.came.length) incoming = null;
    keepIncoming();
    drawBand();
    await drawRead();
}

/// すべての競合について、`which` で指定した側（自分か相手の端末）の変更を反映する。
async function chooseAll(which) {
    while (incoming && incoming.spots && incoming.spots.length) {
        await chooseSpot(0, which);
    }
    while (incoming && incoming.fields && incoming.fields.length) {
        await chooseField(0, which);
    }
}

/// front matter のキーについて、反映する側を決める。タグで「両方」を選択した場合は和集合にする。
async function chooseField(n, which) {
    if (!incoming || !incoming.fields || !incoming.fields[n]) return;
    const f = incoming.fields[n];
    let value = which === 'theirs' ? f.theirs : f.ours;
    if (which === 'both' && f.key === 'tags') {
        const list = (v) => String(v).replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
        value = '[' + [...new Set([...list(f.ours), ...list(f.theirs)])].join(', ') + ']';
    }
    try {
        const got = await ask('setfield', { text: whole(), key: f.key, value: value || null });
        if (typeof got.text === 'string') await putWhole(got.text);
    } catch (e) {
        say('反映できません: ' + why(e));
        return;
    }
    incoming.fields.splice(n, 1);
    if (!incoming.spots.length && !incoming.fields.length && !incoming.came.length) incoming = null;
    keepIncoming();
    drawBand();
    await drawRead();
}

/// ほかの端末から反映された行に、背景色を付ける。箇条書きでは、変わった項目（`<li>`）だけに付ける。
/// 行を示す要素が無い段落の途中の行などは、行を含むブロックの全体に付ける。
function paintIncoming() {
    const rd = el('read');
    for (const b of rd.querySelectorAll('.came, .both')) b.classList.remove('came', 'both');
    for (const g of rd.querySelectorAll('.gadget')) g.remove();
    if (!incoming) return;

    // 行番号から、行を示すいちばん内側の要素を引く表。
    const owner = new Map();
    const walk = (node, inherited) => {
        for (const b of node.children) {
            let line = Number(b.dataset.line);
            // 箇条書きの最初の項目は、親と同じ行を指している。
            if (Number.isNaN(line) && inherited !== null && b === node.children[0]) line = inherited;
            if (!Number.isNaN(line)) owner.set(line, b);
            walk(b, Number.isNaN(line) ? inherited : line);
        }
    };
    walk(rd, null);

    const paint = (rows, cls) => {
        for (const n of rows) {
            const at = owner.get(n);
            if (at) { at.classList.add(cls); continue; }
            // 行番号を持つ要素が無い場合は、行を範囲に含むブロックの全体に色を付ける。
            for (const b of rd.children) {
                const from = Number(b.dataset.line);
                if (Number.isNaN(from)) continue;
                const span = Number(b.dataset.span) || 1;
                if (from <= n && n < from + span) { b.classList.add(cls); break; }
            }
        }
    };
    paint(incoming.came, 'came');
    paint(incoming.both, 'both');
    placeGadgets();
}

/// 同期先のノートとマージして書き戻し、マージした本文を返す（失敗した場合は `null`）。
/// マージの判断は core が行う。色を付ける行の情報は、ノートではなく `amber.json` に保存する。
async function mergeIn(path, ours, was) {
    // 同期先の現在の中身を読む（ノートを開くときと同じ `read` を使う）。
    let theirs;
    try {
        const got2 = await ask('read', { path });
        theirs = got2 && typeof got2.text === 'string' ? got2.text : null;
    } catch (e) {
        say('同期先のノートを読めません: ' + why(e));
        return null;
    }
    // 同期先の内容を読めなかった場合は、マージしない。
    // 空の内容とみなしてマージすると、ノートの内容が消えるためである。
    if (theirs === null) {
        say('同期先のノートを読めません');
        return null;
    }
    let got;
    try {
        got = await ask('merge', { was, ours, theirs });
    } catch (e) {
        say('統合できません: ' + why(e));
        return null;
    }
    // マージの前に文字があったのに結果が空になった場合は、マージの失敗とみなして書き戻さない。
    if (!got.text.trim() && (was.trim() || ours.trim())) {
        say('統合した結果が空になりました。ノートには保存していません');
        return null;
    }
    // マージする前の内容を履歴に残す。選択を誤った場合に、マージの前へ戻せるようにするためである。
    try { await ask('keep', { root: rootOf(path), path, text: ours, gap: 0, force: true }); } catch { /* 履歴を保存できなくても統合を続ける */ }
    try {
        const w = await ask('write', { path, text: got.text, force: true });
        if (w && w.stamp) state.stamp = w.stamp;
    } catch (e) {
        say('保存できません: ' + why(e));
        return null;
    }
    // 画面に表示する、変更の行と衝突した場所の情報。衝突した場所は、入力でずれる行番号ではなく行の内容で持つ。
    // ノートには書いた人の名前を記録しないため（依頼 320）、`who` は「ほかの端末」とする。
    const rows = rowsOf(got.text);
    incoming = {
        path,
        came: got.came || [],
        both: got.both || [],
        eyes: !!got.eyes,
        who: 'ほかの端末',
        spots: (got.spots || []).map((sp) => ({
            ours: rows.slice(sp.ours[0], sp.ours[0] + sp.ours[1]),
            theirs: rows.slice(sp.theirs[0], sp.theirs[0] + sp.theirs[1]),
        })),
        fields: got.fields || [],
    };
    keepIncoming();
    // マージした本文をエディタに反映する。表示画面は、後で呼び出し元の処理が描き直す。
    loading = true;
    const body = got.text.startsWith(state.head) ? got.text.slice(state.head.length) : got.text;
    editor.setValue(body);
    loading = false;
    lastSaved = body;
    state.was = got.text;
    state.base = got.text;
    drawBand();
    return got.text;
}

/// 自動保存が有効かを表す（依頼 512）。無効の場合は、「保存」を押下したときに保存する。
/// ノートから離れるときは、保存するかを1回確認する。
let autoSave = true;

/// 「保存」のボタンを、自動保存が無効で、未保存の変更があるときだけ表示する。
/// 自動保存が有効なときに表示すると、押下しないと保存されないように見えるためである。
function drawSaveNow() {
    const b = el('savenow');
    if (!b) return;
    // 単発で開いたファイルでは、上部のバーにある専用の「保存」（`#guestsave`）を使う（依頼 658）。
    b.hidden = autoSave || !state.open || !state.dirty || state.guest;
    const g = el('guestsave');
    if (g) g.hidden = !state.guest || !state.dirty;
}

/// ノートから離れるときの保存。自動保存がオンなら確認せずに保存する。オフなら一度だけ確認する。
async function leaveSave() {
    if (!state.dirty) return;
    if (autoSave) return save();
    const name = (state.open && state.open.title) || stem();
    if (await askSave(name)) return save();
    // 保存しない場合は、未保存の印だけを外す。次の保存で古い本文が書き込まれないようにするため。
    state.dirty = false;
    drawSaveNow();
}

async function cmdAutoSave() {
    autoSave = !autoSave;
    window.amber.remember({ autoSave });
    drawSaveNow();
    say(autoSave ? '自動保存をオンにしました（入力すると保存されます）' : '自動保存をオフにしました（「保存」を押下したときに保存します）');
}

// ロック（依頼 629）

/// 開いているノートのロックの状態（`{ locked, why, dir }`）。core が返す。
let lockNow = { locked: false };
/// 「今だけ編集する」を押下したノート。ノートから離れると一覧から外し、ロックされた状態に戻す。
const unlockedNow = new Set();

/// 現在入力できるかを返す。ロックされていないか、「今だけ編集する」を押下した場合に入力できる。
function canEdit() {
    if (!state.open) return false;
    return !lockNow.locked || unlockedNow.has(state.open.path);
}

/// 書き込むときに添える引数を返す。「今だけ編集する」を押下したノートだけに `unlock` を付ける。
/// `unlock` を付けると、core がロックの検査を行わずに書き込むためである。
function lockArg() {
    return state.open && unlockedNow.has(state.open.path) ? { unlock: true } : {};
}

/// core にロックの状態を問い合わせて、ロックのバー（`#lockbar`）と画面の状態を合わせる。
async function loadLock() {
    lockNow = { locked: false };
    if (!state.open) { drawLock(); return; }
    try {
        lockNow = await ask('locked', { path: state.open.path });
    } catch { /* 問い合わせに失敗したときはロックなしとして扱う（編集できないより、編集できるほうが利用者が困らないため） */ }
    drawLock();
}

/// ロックのバー（`#lockbar`）を表示し、入力できるかどうかを設定する。
function drawLock() {
    const bar = el('lockbar');
    const on = !!(state.open && lockNow.locked);
    bar.hidden = !on;
    if (on) {
        const free = unlockedNow.has(state.open.path);
        const where = lockNow.why === 'folder'
            ? '「' + leafOf(lockNow.dir || '') + '」はロックされたフォルダです'
            : 'このノートはロックされています';
        bar.querySelector('.t').textContent = free
            ? where + '。このノートを閉じるまで、一時的に編集できます'
            : where;
        el('lockedit').hidden = free;
        el('lockoff').textContent = lockNow.why === 'folder' ? 'フォルダのロックを解除' : 'ロックを解除';
    }
    // ロック中は、入力自体をできなくする。入力できると、自動保存が実行されるためである。
    if (editor) editor.updateOptions({ readOnly: on && !unlockedNow.has(state.open?.path) });
    el('read').contentEditable = String(canEdit());
    document.body.classList.toggle('locked', on && !canEdit());
}

el('lockedit').onclick = () => {
    if (!state.open) return;
    unlockedNow.add(state.open.path);
    drawLock();
    if (editor && view !== 'read') editor.focus();
    say('いまだけ編集できます（閉じると、またロックに戻ります）');
};
el('lockoff').onclick = () => cmdLock(false);

/// ノートかフォルダをロックする、またはロックを解除する。ノートかフォルダかは、core が判断する。
async function cmdLock(on, what) {
    const path = what || (state.open && state.open.path);
    if (!path) { say('ロックするノートを、先に開いてください'); return; }
    const isDir = !!what && !path.endsWith('.md');
    const name = isDir ? '「' + leafOf(path) + '」' : 'このノート';
    if (!on) {
        // ロックを解除する前に確認する。1回の押し間違いでロックが外れるのを防ぐためである。
        const ok = await askYes(name + 'のロックを解除しますか');
        if (!ok) return;
    }
    try {
        await ask('lock', { path, on: !!on });
    } catch (e) {
        say('ロックを変更できませんでした: ' + why(e));
        return;
    }
    if (!on) unlockedNow.delete(path);
    if (state.open) await loadLock();
    await reload({ quiet: true });
    say(on ? name + 'をロックしました' : name + 'のロックを解除しました');
}

/// 開いているノートを保存する。開いた後にほかの端末がファイルを変更していた場合は、上書きせずにマージする。
async function save() {
    if (!state.open || !editor) return;
    // ロックされたノートには書き込まない。
    // 画面を読み取り専用にしても、貼り付けや同期の処理から呼ばれる場合があるためである。
    if (!canEdit()) { state.dirty = false; return; }
    const path = state.open.path;
    // front matter を本文の先頭に戻してから書き込む。戻さないと、タイトルやタグが保存のたびに消えるためである。
    let text = state.head + editor.getValue();
    // 書き込む直前の状態を履歴に積む。書き込んだあとに積むと、戻る先が「現在の状態」になるため。
    keepStep(editor.getValue());
    // 保存する前の内容を core に渡す。過去バージョンの1世代として残すかは、core が決める。
    // 端末ごとに判断すると、同じフォルダを使う端末の間で世代の数が食い違うためである。
    if (!state.guest) {
        try {
            await ask('keep', { root: rootOf(path), path, text: state.was ?? text, gap: KEEP_GAP });
        } catch { /* 履歴を保存できなくても、ノートの保存は続ける */ }
    }
    // マージの基準にする内容。開いた時点か、前回保存した時点の内容である。
    // `state.was` を上書きする前に取得する。
    const ancestor = state.base ?? state.was ?? text;
    state.was = text;
    try {
        const r = await ask('write', { path, text, stamp: state.stamp, ...lockArg() });
        if (r && r.conflict) {
            // 同期先の変更とマージする。同じ場所を両方で編集していた場合は、core が両方の行を残す。
            // どちらか一方を選択させると、もう一方の端末で書いた内容が失われるためである。
            const merged = await mergeIn(path, text, ancestor);
            if (merged === null) {
                // マージできなかった場合（同期先を読めないなど）は、ノートを開き直してファイルの内容を表示する。
                state.dirty = false;
                await openNote(path);
                return;
            }
            text = merged;
        }
        if (r && r.stamp) state.stamp = r.stamp;
        // 書き込めた時点で画面とファイルが一致するため、マージの基準（`state.base`）を更新する。
        state.base = text;
        state.dirty = false;
        el('state').textContent = '保存しました';
        drawSaveNow();
        syncSoon();
        nameSoon();
        await freshenRow(path);
        drawStrip();
        setTimeout(() => {
            if (!state.dirty && state.open && state.open.path === path) {
                el('state').textContent = when(state.open.updated);
                drawSaveNow();
            }
        }, 1400);
    } catch (e) {
        el('state').textContent = '保存できません';
        drawSaveNow();
        say('保存できません: ' + why(e));
    }
}

/// 新しいノートを作成している間の入力を受け取る欄（`#early`）。作成していない間は null である。
/// 欄が無いと、本文を表示するまでの文字が失われ、`n` などのキーがショートカットとして実行されるためである。
let early = null;
function holdTyping() {
    if (!early) {
        early = document.createElement('textarea');
        early.id = 'early';
        early.spellcheck = false;
        early.setAttribute('aria-label', '本文');
        const at = el(view === 'write' ? 'ed' : 'read').getBoundingClientRect();
        Object.assign(early.style, { left: at.left + 'px', top: at.top + 'px', width: at.width + 'px', height: at.height + 'px' });
        // 変換のイベントには `on…` のプロパティが無いため、`addEventListener` で受け取る。
        early.addEventListener('compositionstart', (e) => { e.target.dataset.ime = '1'; e.target.classList.add('on'); });
        early.addEventListener('compositionend', (e) => { delete e.target.dataset.ime; });
        early.oninput = (e) => e.target.classList.add('on');
        // 画面のショートカットを実行させない。Tab は、フォーカスが欄の外へ移るのを防ぐため、何もしない。
        early.onkeydown = (e) => {
            e.stopPropagation();
            if (e.code === 'Tab' && !e.isComposing) e.preventDefault();
        };
        document.body.append(early);
    }
    early.focus();
}

/// `#early` を取り除き、入力されていた文字を返す。
function takeEarly() {
    const text = early ? early.value : '';
    if (early) early.remove();
    early = null;
    return text;
}

/// 本文に移せなかった文字が残っている場合は、利用者がコピーできるように、ダイアログに表示する。
async function leftEarly() {
    const text = takeEarly();
    if (text.trim()) await askText('入力した文字をノートに入れられませんでした。必要な場合は、コピーしてください', text.replace(/\n+/g, ' '));
}

/// 日本語の変換中は、変換が確定するまで待つ。途中で入力位置を移すと、未確定の文字が失われるためである。
async function earlyReady() {
    do {
        while (early && early.dataset.ime) await new Promise((g) => setTimeout(g, 30));
        if (view !== 'write') await drawRead();
    } while (early && early.dataset.ime);
}

/// 作成したノート（`path`）の本文に入力位置を置き、作成中に入力された文字を入れる。
/// 文字を取り出してから入れ終わるまでは `await` しない。間に入力された文字が失われるためである。
async function caretToNew(path) {
    await earlyReady();
    if (!state.open || state.open.path !== path || !canEdit()) return;
    if (view === 'write') {
        if (!editor) return;
        editor.focus();
        const text = takeEarly();
        if (text) editor.executeEdits('amber', [{ range: editor.getSelection(), text, forceMoveMarkers: true }]);
        return;
    }
    const box = el('read');
    if (!readCurrent() || box.contentEditable !== 'true') return;
    const last = box.lastElementChild || box;
    box.focus();
    const r = document.createRange();
    r.selectNodeContents(last);
    r.collapse(!last.textContent.trim());
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    takeEarly().split('\n').forEach((line, k) => {
        if (k) document.execCommand('insertParagraph');
        if (line) document.execCommand('insertText', false, line);
    });
}

/// 新しいノートを作成し、作成したノートのパスを返す。
/// `title` を渡した場合はタイトルとファイル名に使う（Web のページを取り込む場合など）。`tags` は付けるタグである。
async function newNote(title, tags = []) {
    holdTyping();
    // フォルダを表示している場合は、作成したノートを見つけやすいように、表示中のフォルダに作成する。
    const dir = hereDir();
    try {
        const r = await ask('new', { dir, title: title || '' });
        await reload({ quiet: true });
        await openNote(r.path);
        // タグは、本文に入力位置を置く前に付ける。後に付けると、本文を描き直し、入力した文字が失われるためである。
        if (tags.length && state.open && state.open.path === r.path) {
            await editNote((t) => ask('settags', { text: t, tags }).then((got) => got.text));
        }
        await caretToNew(r.path);
        // `cmdPasteNote` が作成の成否を判断できるように、作成したノートのパスを返す。
        return r.path;
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    } finally {
        await leftEarly();
    }
}

/// 新しいノートのダイアログを表示する（依頼 513）。タイトル・タグ・テンプレートを選択できる。
/// 何も入力しなくても作成できる。タイトルが空の場合は、本文の1行目をタイトルにする。
let nnDone = null;
function askNewNote() {
    const box = el('newform');
    const title = el('nntitle');
    const tagIn = el('nntag');
    const chips = el('nntags');
    const known = el('nnknown');
    const tmpl = el('nntmpl');
    const tags = [];
    title.value = '';
    tagIn.value = '';
    const drawChips = () => {
        chips.innerHTML = tags.map((t, i) => '<button type="button" class="on" data-i="' + i + '">#' + escapeHtml(t) + ' ✕</button>').join('');
        for (const b of chips.querySelectorAll('button')) b.onclick = () => { tags.splice(Number(b.dataset.i), 1); drawChips(); };
        const mine = tagsOf(state.notes).map(([t]) => t).filter((t) => !tags.includes(t)).slice(0, 12);
        known.innerHTML = mine.map((t) => '<button type="button">#' + escapeHtml(t) + '</button>').join('');
        known.querySelectorAll('button').forEach((b, i) => { b.onclick = () => { tags.push(mine[i]); drawChips(); }; });
        known.hidden = !mine.length;
    };
    const addTag = () => {
        const t = tagIn.value.trim().replace(/^#+/, '').trim();
        tagIn.value = '';
        if (t && !tags.includes(t)) tags.push(t);
        drawChips();
    };
    const drawTmpl = () => {
        const rows = sortNotes(state.notes.filter((n) => inTemplates(n.book)));
        if (!rows.length) {
            tmpl.innerHTML = '<button type="button" data-seed="1">サンプルのテンプレートを入れる（週報・議事録・買い物リスト）</button>'
                + '<span class="hint">「' + TEMPLATES + '」フォルダに置いたノートが、ここに並びます</span>';
            tmpl.querySelector('[data-seed]').onclick = async () => {
                try { await window.amber.templates(state.root); await reload({ quiet: true }); } catch (e) { say('入れられません: ' + why(e)); }
                drawTmpl();
            };
            return;
        }
        tmpl.innerHTML = rows.map((n, i) => '<button type="button" data-i="' + i + '">' + escapeHtml(n.title || '（タイトルなし）') + '</button>').join('');
        tmpl.querySelectorAll('button').forEach((b, i) => { b.onclick = () => shut({ template: rows[i].path }); });
    };
    const shut = (v) => {
        box.hidden = true;
        if (nnDone) { const f = nnDone; nnDone = null; f(v); }
    };
    const go = () => { addTag(); shut({ title: title.value.trim(), tags: tags.slice() }); };
    drawChips();
    drawTmpl();
    tagIn.onkeydown = (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (isEnter(e)) { e.preventDefault(); addTag(); }
        else if (e.code === 'Escape') { e.preventDefault(); shut(null); }
    };
    el('nnok').onclick = go;
    el('nncancel').onclick = () => shut(null);
    box.onmousedown = (e) => { if (e.target === box) shut(null); };
    box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Escape') { e.preventDefault(); shut(null); }
        else if (isEnter(e) && e.target === title) { e.preventDefault(); go(); }
    };
    box.hidden = false;
    title.focus();
    return new Promise((resolve) => { nnDone = resolve; });
}

/// 「新しいノート」。ダイアログで確認してから作成する。作成する場所は `newNote` と同じ（表示しているフォルダ）。
async function cmdNewNote() {
    if (state.guest) closeGuest();
    const got = await askNewNote();
    if (!got) return null;
    if (got.template) {
        holdTyping();
        try {
            const here = inTemplates(hereDir()) ? rootOf(hereDir()) : hereDir();
            const r = await ask('copy', { path: got.template, dir: here });
            await reload({ quiet: true });
            await openNote(r.path);
            await caretToNew(r.path);
            return r.path;
        } catch (e) { say('作れません: ' + why(e)); return null; } finally { await leftEarly(); }
    }
    return newNote(got.title, got.tags);
}

// 読み直し

/// 保存したノートの一覧の行で、更新する項目。全項目を更新すると、フォルダの位置（`book`）や共有の印が失われる。
/// core の `note` は保存場所の外のファイルも読む関数で、`book` を空で返すためである。
const FRESH = ['title', 'excerpt', 'tags', 'updated', 'created', 'bytes', 'search'];

/// デスクトップ版が最後に書き込んだノートと時刻。ファイルの監視が、自分の書き込みを判定するために使う。
/// 判定は、書き込みの直後の1回だけに使う。使い続けると、外部からの変更まで無視するためである（依頼 479）。
let lastWrote = null;
let lastWroteAt = 0;

async function freshenRow(path) {
    lastWrote = path;
    lastWroteAt = Date.now();
    const at = state.notes.findIndex((n) => n.path === path);
    if (at < 0) return reload({ quiet: true });
    let one;
    try {
        one = await ask('note', { path });
    } catch {
        return reload({ quiet: true });
    }
    const row = { ...state.notes[at] };
    for (const k of FRESH) if (k in one) row[k] = one[k];
    state.notes[at] = row;
    if (state.open && state.open.path === path) state.open = row;
    drawTitle();
    drawList();
}

async function reload(opts) {
    try {
        // 保存ディレクトリごとに core から読み込み、1つの一覧にまとめる（依頼 511）。
        // core が返す相対パスは、絶対パスに変換する。
        const notes = [];
        const books = [];
        const locks = [];
        const stars = new Set();
        const colors = {};
        const came = {};
        const waiting = [];
        const shares = [];
        const trouble = {};
        let firstErr = null;
        const places = state.places.length ? state.places : (state.root ? [{ name: bookName(state.root), dir: state.root }] : []);
        for (const p of places) {
            let r;
            try {
                r = await ask('notes', { path: p.dir });
            } catch (e) {
                // 読めない保存ディレクトリは、左の列に薄く表示し、エラーの内容も表示する。
                // 外付けのドライブを外した場合などに、ノートが一覧から消えた理由を示すためである。
                trouble[p.dir] = why(e);
                firstErr = firstErr || e;
                continue;
            }
            const abs = (rel) => (rel ? p.dir + '/' + rel : p.dir);
            for (const n of r.notes || []) notes.push({ ...n, root: p.dir, place: p.name, book: abs(n.book) });
            for (const b of r.books || []) books.push(abs(b));
            for (const l of r.locks || []) locks.push(abs(l));
            for (const s of r.stars || []) stars.add(s);
            for (const [k, v] of Object.entries(r.colors || {})) colors[abs(k)] = v;
            // 共有へ移したノートの、元のフォルダ。メニューに「どこへ戻すか」を表示するために使う。
            for (const [k, v] of Object.entries(r.came || {})) came[abs(k)] = abs(v);
            for (const w of r.waiting || []) waiting.push(w);
            for (const s of r.shares || []) shares.push({ at: abs(s.at), by: s.by, received: !!s.received });
        }
        state.placeTrouble = trouble;
        if (places.length && Object.keys(trouble).length === places.length) throw firstErr;
        state.notes = notes;
        state.books = books;
        state.locks = locks;
        state.stars = [...stars].sort();
        state.colors = colors;
        state.came = came;
        state.waiting = waiting;
        state.shares = shares;
        // 開いているノートの情報を、読み直した新しい行に置き換える（更新時刻が変わるため）。
        if (state.open) {
            state.open = state.notes.find((n) => n.path === state.open.path) || state.open;
            drawTitle();
        }
        // 削除されたノートのタブを閉じる（依頼 612）。
        dropGoneTabs();
        // 削除されたタグやフォルダを、絞り込みの条件から外す。残すと、一覧が空になるためである。
        const tags = new Set(tagsOf(state.notes).map(([t]) => t));
        state.picks.tag = state.picks.tag.filter((t) => tags.has(t));
        state.picks.book = state.picks.book.filter((b) => state.books.includes(b));
        drawRail();
        drawDrawers();
        drawDrawer();
        drawCloud();
        drawList();
        // 起動の直後は `state.root` が無く、同期の状態を描画できていないため、読み込みの後に描画する。
        drawSyncState();
    } catch (e) {
        if (!opts || !opts.quiet) say('読めません: ' + why(e));
    }
}

// キー

function moveCursor(delta) {
    const rows = [...el('rows').querySelectorAll('.row')];
    if (!rows.length) return;
    const at = rows.findIndex((r) => r.classList.contains('on'));
    const next = rows[Math.min(rows.length - 1, Math.max(0, (at < 0 ? -1 : at) + delta))];
    if (next) {
        openNote(next.dataset.path);
        next.scrollIntoView({ block: 'nearest' });
    }
}

// ⌘S で、現在の内容を過去バージョンとして残す。自動保存があるため、⌘S は保存以外の動作に割り当てる。
document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.code !== 'KeyS' || e.shiftKey) return;
    if (!el('veil').hidden || !el('studio').hidden || !state.open) return;
    e.preventDefault();
    e.stopPropagation();
    cmdKeepNow();
}, true);

document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.code !== 'KeyZ') return;
    if (!el('veil').hidden || !el('studio').hidden) return;
    if (!state.open) return;
    e.preventDefault();
    e.stopPropagation();
    stepBack(e.shiftKey);
}, true);

/// どこで入力していても動作させるキー（F12・F5・Esc で手前のものを閉じる）。処理した場合は true を返す。
function anywhereKey(e) {
    // F12 の画面の切り替えは、エディタで入力しているときも動作させる。
    if (e.code === 'F12') { e.preventDefault(); setZen(!zen); return true; }
    // F5 は、どこで入力していても動作させる。外部でフォルダごと削除されたときに押下するキーのため、
    // エディタに入力位置がある場合も、読み直せるようにする。
    if (e.code === 'F5' || ((e.metaKey || e.ctrlKey) && e.code === 'KeyR' && !e.shiftKey)) {
        e.preventDefault(); cmdRefresh(); return true;
    }
    if (e.code === 'Escape') {
        // Esc は、手前に表示しているものから順に閉じる。はじめの案内（依頼 656）の表示中は、案内を終了する。
        if (tourOn && tourStop) { e.preventDefault(); tourStop(); return true; }
        // ようこそ画面（依頼 654）では、Esc を「いまはアカウント連携しない」のリンクと同じ動作にする。
        if (helloOn && helloShut) { e.preventDefault(); helloShut('skip'); return true; }
        if (!el('lens').hidden) { e.preventDefault(); closeLens(); return true; }
        if (!el('emoji').hidden) { e.preventDefault(); closeEmoji(); return true; }
        if (!el('more').hidden) { e.preventDefault(); closeMenu(); return true; }
        if (!el('veil').hidden) { e.preventDefault(); closeSheet(null); return true; }
        if (zen) { e.preventDefault(); setZen(false); return true; }
        // 表示画面で入力している途中の Esc は、本文に書き戻してからフォーカスを外す。
        if (el('read').contains(e.target)) { syncRead(); document.activeElement?.blur(); return true; }
    }
    return false;
}

/// 修飾キー（⌘・Ctrl）付きのショートカット。処理した場合は true を返す。
function modifierKey(e, inField, inEditor) {
    // 修飾キー付きのキーは、修飾キーの無いキーより先に判定する。
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyP') {
        e.preventDefault(); palette(); return true;
    }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyO') {
        e.preventDefault(); toggleToc(); return true;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyD' && state.open) {
        e.preventDefault(); cmdStar(); return true;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyE') { e.preventDefault(); toggleRead(); return true; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyP') { e.preventDefault(); toggleSplit(); return true; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyO') { e.preventDefault(); cmdOpenOutside(); return true; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyS') { e.preventDefault(); save(); return true; }
    // 文字の大きさを変更する。JIS 配列の「＋」のキーは、`e.code` では `Semicolon` になる。
    // カレンダーを表示しているときは、カレンダーの文字の大きさを変更する（依頼 623）。
    const calUp = !el('cal').hidden;
    if ((e.metaKey || e.ctrlKey) && (e.code === 'Equal' || e.code === 'Semicolon' || e.code === 'NumpadAdd')) {
        e.preventDefault(); if (calUp) setCalFont(calFontStep + 1); else setFont(fontStep + 1); return true;
    }
    if ((e.metaKey || e.ctrlKey) && (e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        e.preventDefault(); if (calUp) setCalFont(calFontStep - 1); else setFont(fontStep - 1); return true;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'Digit0') {
        e.preventDefault(); if (calUp) setCalFont(0); else setFont(0); return true;
    }
    // 書式のショートカット。書式のボタンの列のボタンと同じ処理を実行する。
    if (e.metaKey || e.ctrlKey) {
        const hit = markKey(e);
        if (hit) { e.preventDefault(); hit(); return true; }
    }
    // ショートカットの一覧（⌘?）を表示する。mac で一般的なキーの割り当てである。
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'Slash') {
        e.preventDefault(); cmdKeys(); return true;
    }
    // 左の列を畳む（Inkdrop の ⌘/ と同じ）。狭い画面では2列分の幅を本文に使えるため。
    if ((e.metaKey || e.ctrlKey) && e.code === 'Slash') {
        e.preventDefault();
        // `⌥` を加えた場合は、ノートの一覧の列を畳む（依頼 447）。
        // `⌘⇧/` は、ショートカットの一覧を表示するキー（⌘?）と同じなので使えない。
        if (e.altKey) toggleList(); else toggleRail();
        return true;
    }
    // ノートをまとめて選択する。文字の入力中は、⌘A を文字の全選択として使うため処理しない。
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyA' && !inField && !inEditor && !inNote(document.activeElement)) {
        e.preventDefault();
        pickAll();
        return true;
    }
    // 新しいノートと、ノートの検索。
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyN') { e.preventDefault(); cmdNewNote(); return true; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyF') { e.preventDefault(); openFind(); return true; }
    return false;
}

document.addEventListener('keydown', (e) => {
    const inField = e.target === el('find');
    const inEditor = el('ed').contains(e.target);
    // 表示画面も入力する場所として扱う。
    // 扱わないと、Enter がショートカットとして処理され、表示画面で改行できないためである。
    const inRead = el('read').contains(e.target);

    if (anywhereKey(e)) return;

    if (modifierKey(e, inField, inEditor)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === 'Escape') {
        // 検索欄での Esc は、欄を閉じて空にする。欄が見えないまま絞り込みが残るのを防ぐためである。
        if (inField) { el('find').blur(); closeFind(); return; }
        // ノートを選択している場合は、まず選択を解除する。いちばん手前のものから閉じるため。
        if (state.picked.size) { unpickAll(); return; }
        if (inEditor) { document.activeElement.blur(); return; }
    }
    // 文字を入力する場所では、修飾キーの無いキーは文字として扱い、ショートカットとして扱わない。
    if (inField || inEditor || inRead) return;

    if (e.code === 'ArrowDown' || e.code === 'KeyJ') { e.preventDefault(); moveCursor(1); }
    else if (e.code === 'ArrowUp' || e.code === 'KeyK') { e.preventDefault(); moveCursor(-1); }
    else if (isEnter(e)) { e.preventDefault(); if (editor) editor.focus(); }
    else if (e.code === 'KeyN') { e.preventDefault(); cmdNewNote(); }
    // ノートを削除する。文字の入力中は前の行で処理を終えるため、一覧を操作しているときだけ実行される。
    else if ((e.code === 'Backspace' || e.code === 'Delete') && state.open) {
        e.preventDefault(); cmdDelete();
    }
    else if (e.code === 'Slash') { e.preventDefault(); openFind(); }
});

/// 修飾キー付きのキー入力を、書式の表（`MARKS`）で使う名前（`⌘⇧8` など）に変換する。
/// `e.key` は JIS 配列や IME の状態で変わるため、キーの位置を表す `e.code` で判定する。
function keyName(e) {
    const c = e.code;
    let base = '';
    if (/^Key[A-Z]$/.test(c)) base = c.slice(3);
    else if (/^Digit[0-9]$/.test(c)) base = c.slice(5);
    else if (c === 'Quote') base = "'";
    else return '';
    return '⌘' + (e.shiftKey ? '⇧' : '') + base;
}

/// 見出しの深さを指定するキー。書式のボタンは押下するたびに深くなるが、キーでは深さを直接指定できる。
const HEAD_KEYS = { '⌘1': 1, '⌘2': 2, '⌘3': 3, '⌘4': 4 };

function markKey(e) {
    const name = keyName(e);
    if (!name) return null;
    const n = HEAD_KEYS[name];
    if (n !== undefined) {
        return () => (onRead()
            ? readBlockAs('h' + n)
            : applyMark('head', String(n)));
    }
    const found = MARKS.flat().find((m) => m[1] === name && m[2]);
    return found ? found[2] : null;
}

/// 貼り付けたものが画像だけかを返す（依頼 616）。Excel は、選択したセルの画像と文字を同時に渡す。
/// 文字がある場合に画像として扱うと、表が画像として挿入されるため、文字の有無で判定する。
function justAPicture(data) {
    if (!data) return true;
    if ((data.getData('text/plain') || '').trim()) return false;
    const html = data.getData('text/html') || '';
    if (!html.trim()) return true;
    // 文字が無く `<img>` だけを含む HTML は、画像そのものとして扱う。
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    return !body || !body.textContent.trim();
}

document.addEventListener('paste', async (e) => {
    // 画像を貼り付けた場合は、画像をノートと同じフォルダに保存してリンクを挿入する。
    if (!state.open || !editor) return;
    const items = [...(e.clipboardData?.items || [])];
    const pic = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (!pic || !justAPicture(e.clipboardData)) return;
    e.preventDefault();
    e.stopPropagation();
    const got = await window.amber.clipboardImage();
    if (!got) { say('その画像は読めません'); return; }
    await attach(got.b64, got.ext);
}, true);
