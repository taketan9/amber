'use strict';
// ノートの保存：編集の履歴・相手の変更の取り込み・ロック・新しいノート・キーの割り当て。

/// **ノートの本文そのものを履歴に積む。** Monaco の取り消し機能には任せられない。
/// 表の挿入・図の挿入・チェックボックスの押下は、どれも `editor.setValue()` で本文を
/// 置き換えており、`setValue` は Monaco の取り消し履歴を**すべて破棄する**ため。
/// 押下した直後に ⌘Z を押しても、Monaco の履歴には何も残っていない。
///
/// 履歴に積むのは**保存のたび**（キー入力の 0.9 秒後）とする。続けて入力しているあいだは
/// 一つにまとまり、入力が止まるごとに一段になる。そのため、「さっきの状態」の単位が
/// 利用者の感覚と揃う。一文字ずつ積むと、削除した一段落を戻すのに何十回も押下する
/// ことになるため。
///
/// **ノートを切り替えたら履歴を破棄する。** 別のノートの状態をここへ戻す手段があると、
/// 一度の押し間違いで二つのノートがまとめて壊れるため。
let backs = [];
let forwards = [];
let lastSaved = '';
let steppingBack = false;
const BACKS = 120;

/// 過去のバージョン（`keep`）の一世代の区切り（秒）。**最後のキー入力から五分空いたら、その前の状態を一つ残す。**
/// 保存のたびに残すと、十分書けば数十世代になり、五十世代が一回の執筆で
/// 埋まるため。そうなると、「昨日の夕方の状態」を探したときには既に残っていない。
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

/// 二つの文字列で、**初めて異なる行**（0 起点）を返す。同じなら `-1` を返す。
///
/// 取り消しのあとに、変わった場所へ移動するために使う。どこが変わったのかを利用者に
/// 伝えるには、変わった場所を表示するのがいちばん確実であるため。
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
    // **戻したら、戻った場所へ連れていく。**
    //
    // `editor.setValue` は Monaco の caret を 1 行目へ戻し、画面も先頭へ
    // スクロールする。そのため、十行目を編集して戻すと、**関係のない先頭へ表示が移る**。
    // 取り消しが実行されたことは分かっても、利用者はどこを表示しているのか分からなくなる。
    //
    // 移動先は**変わった行**とする。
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

/// 取り消しのあとの移動先へ移る。編集画面ならその行、表示画面ならその行を含むブロックへ移る。
///
/// 変わった行が無い（`-1`）ときは移動しない。移動する理由が無いのに表示が移ると、
/// 利用者がどこを表示していたのか分からなくなるため。
function landBack(at) {
    if (at < 0) return;
    // 編集画面が表示されているときは、Monaco の caret を移動する（`gotoHead` と同じ条件）。
    // 条件を `!== 'write'` と書くと、編集画面だけのときに移動しないため。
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

/// ベルのアイコン。**通知は画面の上部から設定できるようにする。** 通知は「このノート」に
/// 対して設定するもので、メニューの奥にあると、設定したことも設定済みであることも見えないため。
const BELL_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M8 1.6a3.9 3.9 0 0 0-3.9 3.9c0 3.4-1.3 4.4-1.3 4.4h10.4'
    + 's-1.3-1-1.3-4.4A3.9 3.9 0 0 0 8 1.6zM6.6 12.4a1.6 1.6 0 0 0 2.8 0"'
    + ' fill="none" stroke="currentColor" stroke-width="1.35"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 歯車のアイコン。**文字の `⚙` は書体によって形も太さも変わる**ので、ベルや矢印と同じく
/// 線で描く（crmaine と同じ方法）。
const GEAR_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + 'M6.27 1.53 L9.73 1.53 L10.5 3.67 L12.74 3.26 L14.47 6.27 L13.0 8.0 L14.47 9.73 L12.74 12.74 L10.5 12.33 L9.73 14.47 L6.27 14.47 L5.5 12.33 L3.26 12.74 L1.53 9.73 L3.0 8.0 L1.53 6.27 L3.26 3.26 L5.5 3.67Z'
    + 'M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4"'
    + ' fill="none" stroke="currentColor" stroke-width="1.35"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 送り（`‹` `›`）・閉じる（`✕`）・最大化（`⤢`）・表の寄せのアイコン。
/// **どれも文字ではなく線で描く**（本人の依頼）。記号の文字は書体によって太さも大きさも
/// 向きも変わり、隣にある線で描いたアイコンと見た目が揃わないため。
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

/// 表の寄せのアイコン。**矢印ではなく、寄せた行の形**で表す。`⇤` は向きを読み取る
/// 必要があるが、短い行がどちらに寄っているかは見た瞬間に分かるため。
const ALIGN_ICON = (how) => '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + 'M3 4h10M3 12h10'
    + (how === 'left' ? 'M3 8h6' : how === 'right' ? 'M7 8h6' : 'M5 8h6')
    + '" fill="none" stroke="currentColor" stroke-width="1.5"'
    + ' stroke-linecap="round"/></svg>';

/// 目次の三本線のアイコン。`☰` も書体によって形が変わるので、同じく線で描く。
const TOC_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M2.6 4h10.8M2.6 8h10.8M2.6 12h10.8" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

/// ボタンのアイコン（SVG）を設定する。**一度だけ実行する**（押下したときの処理は別の場所で設定する）。
///
/// 目次と設定のボタンは、ノートを開いていなくても表示されている。`drawSteps` は取り消し・
/// やり直しと一緒に呼ばれるので、そこに入れると**ノートを開くまでアイコンが表示されない**ため。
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
///
/// **確認済みかどうかは、この環境の保存領域（`amber.json`）に保存する。** 「自分が確認したか」は
/// 利用者ごと・環境ごとの情報であり、フォルダに保存するとグループの誰かが確認した時点で
/// 全員の表示が消えるため。ノートにも書かない（ノートはただの Markdown のまま保つ）。
let incoming = null;
let incomings = {};

function keepIncoming() {
    if (incoming) incomings[incoming.path] = incoming;
    else if (state.open) delete incomings[state.open.path];
    window.amber.remember({ incomings });
}

/// このノートに、まだ確認していない変更があるかを読み込む。**ノートを開き直しても表示する。**
/// 「確認した」を押下するまで残す（消え方①）。閉じただけで消えると、見逃した場合に
/// 気づく手段が無くなるため。
function loadIncoming() {
    incoming = (state.open && incomings[state.open.path]) || null;
}

/// お知らせ欄（`#band`）。ほかの端末から反映された変更の**行数**と、衝突した場所を表示する。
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
        // **衝突した場所がある場合**は、件数と、その場所へ移動するボタンと、まとめて選択する
        // ボタンを表示する（本人が決めた表示）。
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

/// 衝突した場所を、現在の本文の中から**行の中身で**探す。こちらの行の
/// 直後に相手の行が並んでいる。見つからなければ -1 を返す（利用者が既に解決した場合）。
function spotAt(rows, spot) {
    const o = spot.ours;
    const t = spot.theirs;
    const n = o.length + t.length;
    if (!n) return -1;
    // **末尾の改行は比較しない。** 保持している行はファイルの文字（最後の行にも改行が
    // ある）で、現在の本文はエディタの文字（front matter を切り分けるときに末尾の改行が
    // 消える）である。そのため、最後の行が衝突した場所の場合に、そこだけ一致しなくなるため。
    const same = (a, b) => a !== undefined && a.replace(/\n$/, '') === b.replace(/\n$/, '');
    for (let i = 0; i + n <= rows.length; i += 1) {
        let ok = true;
        for (let k = 0; k < o.length && ok; k += 1) if (!same(rows[i + k], o[k])) ok = false;
        for (let k = 0; k < t.length && ok; k += 1) if (!same(rows[i + o.length + k], t[k])) ok = false;
        if (ok) return i;
    }
    return -1;
}

/// 表示画面で、その行を含むいちばん外側のブロックを返す。
///
/// **内側の要素の行番号も確認する。** 箇条書きの外側の要素は、最初の項目の一行分の
/// 行番号しか持たない（項目ごとに行番号があるため）。外側だけを確認すると、二つ目以降の項目が
/// どのブロックにも属さなくなり、衝突を解決するボタンを置けないため。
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

/// 衝突した場所に、**その場で選択するボタン**を表示画面に置く。
///
/// 選択肢は三つ（こちらを反映／相手を反映／両方を反映）とし、一方が削除した場合も同じ形にする
/// （本人が決めた）。ボタンはノートの文字ではないので、書き戻さない
/// （`paperToMd` が `.gadget` を読み飛ばす）。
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

/// 衝突した場所の一つについて、反映する側を決める。`which` は ours / theirs / both。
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

/// すべての競合について、この端末（または相手の端末）の変更を反映する。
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

/// ほかの端末から反映された行に、背景色を付ける。
///
/// **できるだけ細かい単位で。** 箇条書きは `<ul>` 一つで一つのブロックなので、
/// 外側の要素だけを見て色を付けると、**一行変わっただけで全部の行に色が付く**。
/// 買い物リストはこの形であり、それでは何が変わったのか分からないため。
/// 行番号の属性（`data-line`）は `<li>` も持っているので、`<li>` まで探す。
///
/// **最初の `<li>` は行番号を持たない**（親の `<ul>` が同じ行を指している）ので、
/// 親の行番号を引き継ぐ。`<li>` のような要素が無い形（段落の途中の一行など）は、そのブロック
/// 全体に色を付ける。色を付けすぎるほうが、付け忘れるより変更に気づきやすいため。
function paintIncoming() {
    const rd = el('read');
    for (const b of rd.querySelectorAll('.came, .both')) b.classList.remove('came', 'both');
    for (const g of rd.querySelectorAll('.gadget')) g.remove();
    if (!incoming) return;

    // 行番号から、その行を持ついちばん内側の要素を引く表。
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
            // 対応する要素が無い行は、その行を範囲に含むブロック全体に色を付ける。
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

/// 同期先のノートと統合して、書き戻す。統合した本文を返す（失敗したら `null`）。
///
/// **判断は core が行い、この関数はデータを受け渡すだけにする**（`sync` と同じ分け方）。
/// どの行が同期先から来たかも core が返すので、画面はそれを受け取って色を付ける。
///
/// **色付けの情報はノートに書かない。** この環境の保存領域（`amber.json`）に保存する。
/// 「自分が確認したか」は**利用者ごと・環境ごと**の情報であり、フォルダに
/// 保存するとグループの誰かが確認した時点で全員の表示が消えるため。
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
    // **空が返ってきたら、統合しない。** 読めなかったのか本当に空なのかを
    // 区別できないまま統合すると、**統合した結果も空**になり、それを
    // そのまま書き戻してノートの内容が消えるため。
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
    // **空の本文を書き戻さない。** 統合した結果が空になるのは、どちらかが空だった
    // ときだけである。両方に文字があったのに空になった場合は、統合に失敗しているため。
    if (!got.text.trim() && (was.trim() || ours.trim())) {
        say('統合した結果が空になりました。ノートには保存していません');
        return null;
    }
    // **統合する前のこちらの状態を、必ず履歴に残す**（Git の ORIG_HEAD と同じ考え方）。
    // 選択を誤っても、「統合する前に戻す」を一回の操作で実行できるようにするため。
    try { await ask('keep', { root: rootOf(path), path, text: ours, gap: 0, force: true }); } catch { /* 履歴を保存できなくても統合を続ける */ }
    try {
        const w = await ask('write', { path, text: got.text, force: true });
        if (w && w.stamp) state.stamp = w.stamp;
    } catch (e) {
        say('保存できません: ' + why(e));
        return null;
    }
    // 画面に、何行・どこが変わったかを表示する。
    // **誰が書いたかは表示できない。** ノートはただの Markdown で、書いた人の名前は
    // どこにも書いていないため（書かないと決めた。依頼 320）。分からないことを
    // 分かったように表示しないため、`who` は「ほかの端末」とする。
    // 衝突した場所は**行の中身で**保持する（行番号は入力のたびに変わるため）。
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
    // 統合した本文を画面に表示する。**caret を移動させない**ため、表示画面の組み直しはこのあとに行う。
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

/// 自動保存（依頼 512・本人「基本は自動保存。自発的に切れるようにしたい」）。
/// 自動保存をオフにしているあいだは、入力しても保存しない。「保存」を押下したときと、ノートから
/// 離れるときに一度だけ確認してから保存する（iPhone 版と同じ決まり）。
let autoSave = true;

/// 「保存」のボタン。**自動保存がオフで、未保存の変更があるときだけ表示する。**
/// 自動保存がオンのときに表示すると、押下しないと保存されないように見えるため。
function drawSaveNow() {
    const b = el('savenow');
    if (!b) return;
    // **単発エディタで開いたファイルには、上部のバーに専用の「保存」がある**（依頼 658）。
    // そのため、こちらのボタンは表示しない。
    b.hidden = autoSave || !state.open || !state.dirty || state.guest;
    const g = el('guestsave');
    if (g) g.hidden = !state.guest || !state.dirty;
}

/// ノートから離れるときの保存。自動保存がオンなら確認せずに保存する。オフなら一度だけ確認する。
async function leaveSave() {
    if (!state.dirty) return;
    if (autoSave) return save();
    const name = (state.open && state.open.title) || stem();
    if (await askYes('「' + name + '」の書きかけを保存しますか')) return save();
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
/// **「今だけ編集する」**を押下したノート。**ノートから離れたら一覧から外す。**
/// 本人が「そのときだけ外す。閉じると自動でロックに戻る」と決めたため。
const unlockedNow = new Set();

/// 現在入力できるかを返す。ロックされていないか、「今だけ編集する」を押下した場合に入力できる。
function canEdit() {
    if (!state.open) return false;
    return !lockNow.locked || unlockedNow.has(state.open.path);
}

/// 書き込むときに添える引数。**「今だけ編集する」を押下したノートのときだけ `unlock` を付ける。**
/// 押下していないのに `unlock` を送ると、core のロックの検査を通ってしまうため。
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
        el('lockoff').textContent = lockNow.why === 'folder' ? 'フォルダのロックをやめる' : 'ロックをやめる';
    }
    // **入力自体をできなくする。** 見た目だけを読み取り専用にしても、入力すると自動保存が実行されるため。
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

/// ロックする／ロックをやめる。**ノートでもフォルダでも同じ関数を使う**（どちらかは core が判断する）。
async function cmdLock(on, what) {
    const path = what || (state.open && state.open.path);
    if (!path) { say('ロックするノートを、先に開いてください'); return; }
    const isDir = !!what && !path.endsWith('.md');
    const name = isDir ? '「' + leafOf(path) + '」' : 'このノート';
    if (!on) {
        // **ロックをやめる操作は元に戻せる**が、一度は確認する。ロックは押し間違いを
        // 防ぐためのもので、そのロック自体が一回の押下で外れては意味が薄いため。
        const ok = await askYes(name + 'のロックをやめますか');
        if (!ok) return;
    }
    try {
        await ask('lock', { path, on: !!on });
    } catch (e) {
        say('できません: ' + why(e));
        return;
    }
    if (!on) unlockedNow.delete(path);
    if (state.open) await loadLock();
    await reload({ quiet: true });
    say(on ? name + 'をロックしました' : name + 'のロックをやめました');
}

/// 保存。**他の端末が先に書き込んでいた場合は上書きしない。**
///
/// 同じフォルダを二つの端末で編集することが amber の前提なので、「開いたときと
/// 同じファイルか」を毎回確認する。異なる場合は利用者に選択させる。通知せずに
/// どちらかを捨てるのがいちばん悪いため。
async function save() {
    if (!state.open || !editor) return;
    // **ロックされたノートには書き込まない。** 画面は読み取り専用にしてあるが、貼り付けや
    // ほかの処理（同期の書き戻しなど）からこの関数が呼ばれることがあるため。
    if (!canEdit()) { state.dirty = false; return; }
    const path = state.open.path;
    // front matter を本文の先頭に戻してから書き込む。**戻さないと、保存のたびに front matter が
    // 消える**ため（タイトルもタグも作成日も）。
    // 統合したときに差し替えるので `let` にする。
    let text = state.head + editor.getValue();
    // 書き込む直前の状態を履歴に積む。書き込んだあとに積むと、戻る先が「現在の状態」になるため。
    keepStep(editor.getValue());
    // **過去バージョンの一世代にするかは core が決める。** 同じフォルダを二つの端末で
    // 編集するので、端末ごとに決まりが異なると、片方が削除した世代をもう片方は残っていると
    // 判断してしまうため。デスクトップ版は「保存する前の状態はこれです」と渡すだけにする。
    if (!state.guest) {
        try {
            await ask('keep', { root: rootOf(path), path, text: state.was ?? text, gap: KEEP_GAP });
        } catch { /* 履歴を保存できなくても、ノートの保存は続ける */ }
    }
    // **分岐する前の状態**（開いた時点、または前回保存できた時点の中身）。
    // `state.was` はこのあと上書きされるので、先に保持しておく。
    const ancestor = state.base ?? state.was ?? text;
    state.was = text;
    try {
        const r = await ask('write', { path, text, stamp: state.stamp, ...lockArg() });
        if (r && r.conflict) {
            // **どちらの変更も捨てず、統合する。**
            //
            // 「こちらで上書きする／相手の内容を読み直す」の二択にすると、どちらを選択しても
            // **片方が書いた内容が消える**ため。amber はグループで同じフォルダを編集することが
            // 前提なので、統合する。
            //
            // 統合の方法は core（`merge`）が決める。分岐する前（開いた時点の中身）と、
            // こちらと、同期先の 3 つを渡す。同じ場所を二人が書いていた場合は
            // 両方を残す（判断できない場合は残す）。
            const merged = await mergeIn(path, text, ancestor);
            if (merged === null) {
                // 統合できなかった場合（同期先を読めないなど）は、ノートを開き直してファイルの内容を表示する。
                state.dirty = false;
                await openNote(path);
                return;
            }
            text = merged;
        }
        if (r && r.stamp) state.stamp = r.stamp;
        // 書き込めた時点で画面とファイルが一致したので、統合の基準（`state.base`）を更新する。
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

/// 作成したノートの本文に入力位置を置く。表示画面では描き終えてから本文の末尾に置き、コード画面ではエディタに置く。
/// 表示画面のまま隠れたエディタに置くと、入力した文字が失われ、`n` が別のノートを作るため。
async function caretToNew() {
    if (view === 'write' || !state.open) { if (editor) editor.focus(); return; }
    await drawRead();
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
}

/// 新しいノートを作る。`title` を渡すと、そのタイトルで作る（Web から取り込むときに使う。
/// **ページのタイトルがそのままファイル名になる**ほうが、あとで探しやすいため）。
async function newNote(title) {
    // フォルダを表示している場合は、そのフォルダに作る。「どこに作成されたか分からない」
    // 状態が利用者にとっていちばん困るため。
    const dir = hereDir();
    try {
        const r = await ask('new', { dir, title: title || '' });
        await reload({ quiet: true });
        await openNote(r.path);
        await caretToNew();
        // **作成したノートのパスを返す。** 貼り付けてノートを作る処理（`cmdPasteNote`）が、
        // 作成できたかどうかを判断するのに使うため。
        return r.path;
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
}

/// **新しいノートのダイアログ**（依頼 513・iPhone 版の `Making` と同じ形にすると本人が決めた）。
/// タイトル・タグ・テンプレートを先に選択できる。**何も選択しなくても
/// 作成できる**（空のままなら本文の一行目がタイトルになる）。初めて使う利用者が、何も
/// 分からなくても「作成」を押下するだけで先へ進めるようにするため。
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
        try {
            const here = inTemplates(hereDir()) ? rootOf(hereDir()) : hereDir();
            const r = await ask('copy', { path: got.template, dir: here });
            await reload({ quiet: true });
            await openNote(r.path);
            if (editor) editor.focus();
            return r.path;
        } catch (e) { say('作れません: ' + why(e)); return null; }
    }
    const at = await newNote(got.title);
    if (at && got.tags.length) {
        await editNote((t) => ask('settags', { text: t, tags: got.tags }).then((r) => r.text));
    }
    return at;
}

// 読み直し

/// 保存したノート一つについて、一覧の行だけを更新する。
///
/// **保存したあとにフォルダ全体を読み直さない。** ノートが 1002 件ある場合、読み直しに毎回
/// 370ms かかる（core が 220ms、一覧の組み直しが 150ms）。しかも入力を終えて
/// 0.7 秒後に実行されるので、**入力を終えるたびに画面が固まる**ため。保存したノートの
/// 内容はデスクトップ版が把握しており、外部で何かが変わった場合はファイルの監視（`onChanged`）が
/// 別に通知する。
///
/// **上書きする項目は、名前を指定して選ぶ。** 返ってきた値をすべて上書きしてはいけない。
/// `note` は「amber の外にあるファイル」も読める関数なので、`rel` はファイル名
/// だけ、`book` は空で返る。すべて上書きすると、**保存するたびにノートが
/// いちばん上のフォルダへ移ったように見える**（共有のマークも消える）ため。
/// 本文を編集して変わるのは、下に並べた項目だけである。
///
/// 問い合わせに失敗した場合は、フォルダ全体を読み直す。一覧が古いまま残るよりよいため。
const FRESH = ['title', 'excerpt', 'tags', 'updated', 'created', 'bytes', 'search'];

/// デスクトップ版が最後に書き込んだノート。ファイルの監視が、デスクトップ版自身の書き込みで
/// 反応したのかを判断するために使う。
///
/// **一度だけ・数秒間だけ使う**（依頼 479）。書き込んだパスを保持し続けると、
/// **そのノートへの外部からの変更を、そのあとずっと無視する**ため。たとえば、
/// デスクトップ版で保存したあと iPhone 版で編集しても、デスクトップ版に反映されなくなる
/// （二台で同じフォルダを編集する場合に起きる）。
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
        // **保存ディレクトリごとに読み込んで、一つの一覧にまとめる**（依頼 511）。core は
        // 一度に一つの保存ディレクトリしか扱わない。二つを一つに見せるのは画面の都合なので、
        // core ではなく画面の側で行う。相対パスで返ってくるパスは、ここで絶対パスにする。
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
                // **読めない保存ディレクトリを、無かったことにしない。** 外付けのドライブを
                // 外した・フォルダを削除した場合は、一覧からはノートが消えるが、左の列には薄く残してエラーを表示する。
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
            // 共有へ移したノートが、元にあったフォルダ。**メニューに「どこへ戻すか」
            // を表示するのに使う。** メニューを開くたびに問い合わせると、押下する前に時間がかかるため。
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
        // **削除されたノートのタブは、残さない**（依頼 612）。
        dropGoneTabs();
        // **削除されたタグやフォルダで絞り込んだままにしない。** 外部で削除された
        // ものを選択したままだと、一覧がずっと空になり、理由が絞り込みのボタンの列にしか表示されないため。
        const tags = new Set(tagsOf(state.notes).map(([t]) => t));
        state.picks.tag = state.picks.tag.filter((t) => tags.has(t));
        state.picks.book = state.picks.book.filter((b) => state.books.includes(b));
        drawRail();
        drawDrawers();
        drawDrawer();
        drawCloud();
        drawList();
        // 起動した直後は `state.root` がまだ無く同期の状態を描画できていないので、ここで描画する。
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

// **キーは `e.code` で判定する。`e.key` ではない。** JIS 配列では `key` が
// `Zenkaku`・`Process`・`Unidentified` のどれにもなり、IME がキー入力を受け取っている
// 間は `?` も `Process` になるため。
/// 取り消し・やり直し。**キャプチャの段階でイベントを受け取る。**
///
/// Monaco にも表示画面にも独自の取り消し機能があるが、どちらも
/// `editor.setValue()` で本文を置き換えたところ（表・図・チェックボックス）で履歴がすべて消える。
/// そのため、押下した直後に ⌘Z を押しても何も起きない。ノートの本文を履歴に積んでいる
/// デスクトップ版の取り消しに一本化する。
///
/// **バブリングの段階ではイベントが渡らないことがある。** Monaco は自分の textarea で ⌘Z を
/// 受け取り、そこで止めることがあるため。キャプチャの段階であれば、どこで入力していても先に
/// 受け取れる。ダイアログと図の編集画面の中だけは、それぞれのイベント処理に任せる。
/// ⌘S は「保存」ではなく「過去バージョンを残す」とする。⌘S を押す習慣に、意味のある動作で応えるため。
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
    // 画面の切り替えは、どこで入力していても動作させる。書いている最中に読みたく
    // なるので、エディタの中で動作しないと意味がないため。そのため、
    // 「入力する場所では修飾キーの無いキーは文字として扱う」処理より手前に置く。
    if (e.code === 'F12') { e.preventDefault(); setZen(!zen); return true; }
    // F5 は、どこで入力していても動作させる。外部でフォルダごと削除されたときに
    // 押下するキーなので、エディタの中にいるときに動作しないと意味がないため。
    if (e.code === 'F5' || ((e.metaKey || e.ctrlKey) && e.code === 'KeyR' && !e.shiftKey)) {
        e.preventDefault(); cmdRefresh(); return true;
    }
    if (e.code === 'Escape') {
        // **手前に表示されているものから閉じる。** ダイアログが開いているのに大きい画面の表示が
        // 戻ると、閉じたつもりのダイアログが残るため。
        // **はじめの案内（依頼 656）はいちばん手前にある。** Esc は「やめる」と同じ処理を行う。
        // 「次へ」を押下するまで進めない作りなので、Esc を無効にすると、案内が指す場所を見失った
        // 利用者にできることが無くなるため。
        if (tourOn && tourStop) { e.preventDefault(); tourStop(); return true; }
        // ようこそ画面（依頼 654）は、いちばん手前にある。Esc は小さい文字のリンクと同じ処理を行う。
        // Esc を無効にしない。Esc で閉じられないようこそ画面は、押下する場所を見つけられなかった
        // 利用者にとって、先へ進めない画面になるため。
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
    // **修飾キー付きのキーは、修飾キーの無いキーより先に判定する。**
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
    // 文字の大きさ。**`e.code` はキーの位置を表す。** 刻印ではなく、US 配列での位置を返す。
    //
    // **JIS 配列の「＋」は `Semicolon` の位置にある**（`; ＋ れ` のキー）。`Equal` は JIS 配列では
    // 「＾ へ」のキーなので、`Equal` だけを判定すると、Ctrl＋「＋」を刻印どおりに
    // 押しても大きくならないため。ブラウザも JIS 配列では Ctrl＋; で拡大する。
    // `Equal` も残す（US 配列の `=` `+`、JIS 配列で＾を押す利用者のため）。
    // **カレンダーを表示しているときは、カレンダーの文字を変える**（依頼 623）。表示されていない
    // ノートの文字が変わっても、押した利用者には何も起きていないのと同じであるため。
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
    // 書式のショートカット。**書式のボタンの列のボタンと同じ処理を通す。** ボタンを押下した場合と
    // キーで入力した場合で結果が異なると、どちらかが誤った結果になるため。
    if (e.metaKey || e.ctrlKey) {
        const hit = markKey(e);
        if (hit) { e.preventDefault(); hit(); return true; }
    }
    // ショートカットの一覧（⌘?）。mac で「ショートカットを見る」はこのキーである。
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'Slash') {
        e.preventDefault(); cmdKeys(); return true;
    }
    // 左の列を畳む（Inkdrop の ⌘/ と同じ）。狭い画面では二列分の幅を本文に使えるため。
    if ((e.metaKey || e.ctrlKey) && e.code === 'Slash') {
        e.preventDefault();
        // `⌥` を加えると二列目（ノートの一覧）を畳む。**同じキーの組み合わせに揃える。**
        // 畳む操作は一つの動きで、畳む対象が異なるだけであるため。
        //
        // **`⇧` ではない。** `⌘⇧/` は mac では `⌘?` であり、どのアプリでも
        // 「ショートカット一覧」を表すので、一つ上の条件が先に処理するため。`⌘⇧/` を割り当てると、
        // 一覧を畳む操作をキーボードから実行できない（依頼 447）。
        if (e.altKey) toggleList(); else toggleRail();
        return true;
    }
    // **ノートをまとめて選択する。** 入力中は処理しない。エディタと検索欄の
    // `⌘A` は「文字をすべて選択する」であり、そちらを優先するため。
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
    // **表示画面も入力する場所として扱う。** 扱わないと、Enter がショートカットとして
    // 処理されてフォーカスが編集画面へ移り、表示画面で改行できなくなるため。
    const inRead = el('read').contains(e.target);

    if (anywhereKey(e)) return;

    if (modifierKey(e, inField, inEditor)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === 'Escape') {
        // 検索欄の Esc は**検索欄を閉じて空にする。** 見えない絞り込みを残さないため。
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
    // **消すのは、必ず訊いてから。** 入力する場所では上の行で処理を終えているので、
    // ここに来るのはノートの一覧を操作しているときだけである。
    else if ((e.code === 'Backspace' || e.code === 'Delete') && state.open) {
        e.preventDefault(); cmdDelete();
    }
    else if (e.code === 'Slash') { e.preventDefault(); openFind(); }
});

/// 修飾キー付きのキー入力を、書式のボタンの列のボタンと同じ処理に対応させる。
///
/// **表は一つ（`MARKS`）。** 編集画面用のコピーを別に持つと、キーボードから入力したときだけ
/// 表示画面で動作しない、という差が生じるため（⌘B が書式のボタンの列からは動作し、キーからは
/// 動作しない）。利用者には原因を区別できない。`MARKS` に書いたキーをそのまま使う。
///
/// **`e.code` で判定する。** JIS 配列では `e.key` が `Process` になり、数字の
/// 列は配列によって別の文字になるため。`Digit8` は「8 の位置のキー」なので、配列によらず動く。
function keyName(e) {
    const c = e.code;
    let base = '';
    if (/^Key[A-Z]$/.test(c)) base = c.slice(3);
    else if (/^Digit[0-9]$/.test(c)) base = c.slice(5);
    else if (c === 'Quote') base = "'";
    else return '';
    return '⌘' + (e.shiftKey ? '⇧' : '') + base;
}

/// 見出しの深さは、キーボードからは 1 回のキー入力で指定できるようにする。**書式のボタンの列のボタンは、
/// 押下するたびに深くなる**動きのままとする。「一つの機能に複数の名前を付けない」はボタンの決まりで、
/// キーボードには当てはまらないため（Inkdrop も `toggle-heading-1` … `-4` を別々に持っている）。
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

/// 貼り付けたものが画像の場合は、画像をノートと同じフォルダに保存してリンクを挿入する。
///
/// **処理するのは画像のときだけ。** 文字の貼り付けはエディタが処理する。
/// ここで文字の貼り付けを処理すると、Monaco の取り消しの履歴が途切れるため。
/// 貼り付けたものが**画像そのものかどうか**を判断する（依頼 616・本人「Excel で複数セルを
/// 範囲指定してコピーしてアンバーに貼り付けすると、絵の扱いになっている」）。
///
/// **Excel は、一回のコピーで 3 種類のデータをクリップボードに入れる。** 選択した範囲の画像
/// （PNG）、表（`text/html`）、タブ区切りの文字（`text/plain`）である。
/// 「画像があれば画像として扱う」と判断すると、**表を貼り付けたつもりがスクリーンショット**に
/// なるため。Word も Excel も、ブラウザの表も同じ形である。
///
/// **文字の有無で判断する。** スクリーンショットを撮って貼り付ける場合（⌘⇧4）は、
/// 文字が一つも含まれない。この場合だけが本当に「画像そのもの」である。
///
/// **ウェブの画像を右クリックでコピーした場合も、文字は含まれない**（`text/html` は
/// `<img>` だけで、`text/plain` は空）ので、画像として挿入する。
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
    // **「表示」画面での貼り付けも処理する。** スクリーンショットを撮って貼り付ける操作は、
    // 「表示」画面でいちばん行いたい操作であるため。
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
