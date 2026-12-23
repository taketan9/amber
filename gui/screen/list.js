'use strict';
// フォルダの列とノートの一覧：行き先・並び順・まとめて選択・列の開閉・開いた順の履歴。

// マーク

/// アプリの中に表示するマークを返す。アイコンの変更が反映されるように、アプリのアイコンの画像を縮小して使う。
/// 画像の大きさは 128px で、最大の表示（54px の2倍と、iPhone の 38pt の3倍）に足りる。
function mark(size) {
    return '<img src="../packaging/amber-mark.png" width="' + size + '"'
        + ' height="' + size + '" alt="" aria-hidden="true">';
}

let sayTimer = null;
function say(text) {
    const box = el('say');
    box.textContent = text;
    box.classList.add('on');
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => box.classList.remove('on'), 2200);
}

// 行き先（左）

/// フォーカスがノートの中（表示画面かコードの画面）にあるかを返す。真の場合は、一覧を押下してもフォーカスを移さない。
/// フォーカスが外れると、保存で一覧が作り直され、押下した行の `click` が発生しないためである。
function inNote(at) {
    return !!at && (el('read').contains(at) || el('ed').contains(at));
}


function tagsOf(notes) {
    const seen = new Map();
    for (const n of notes) for (const t of n.tags || []) seen.set(t, (seen.get(t) || 0) + 1);
    return [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const starred = (n) => n.star !== null && n.star !== undefined;

function drawRail() {
    // カレンダーの表示中は、左の列でカレンダーの行だけを選択中の色にし、行き先の選択中の色を消す。
    const on = (kind, what) => !calOn && state.dest.kind === kind && state.dest.what === what;
    const rows = [];
    // 名前は固定の文字列なので、`BRAND` をそのまま置く（利用者が入力した文字は入らない）。
    rows.push('<div id="railtop"><span class="wm">' + BRAND + '</span></div>');
    // カレンダーの行を、左の列のいちばん上に表示する（依頼 454・467）。
    // カレンダーの表示中は、行を選択中の色にする。行き先の選択と一覧は変えない（依頼 477）。
    rows.push('<div class="dest' + (calOn ? ' on' : '')
        + '" data-kind="cal" data-what="" data-depth="0">'
        + '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true">'
        + '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"'
        + ' stroke-linejoin="round">' + RAIL_MARKS.cal + '</g></svg>'
        + '<span class="nm">カレンダー</span></div>');
    rows.push('<div class="sp"></div>');
    rows.push('<button id="new"><span class="ring">'
        + '<svg viewBox="0 0 16 16" aria-hidden="true">'
        + '<path d="M8 3.4v9.2M3.4 8h9.2" stroke="currentColor" stroke-width="2.2"'
        + ' stroke-linecap="round"/></svg></span>'
        + '<span>新しいノート</span></button>');

    // 「すべてのノート」の行には、見出しを付けない。「ノート」という見出しを付けても、意味が重なるためである。
    rows.push(dest('all', '', 'すべてのノート', state.notes.length, on('all', '')));

    const stars = state.notes.filter(starred);
    {
        // ブックマークが無い場合も、見出しは表示する。
        // 見出しの「＋」から、最初のブックマークグループを作成できるようにするためである。
        rows.push(head('ブックマーク', 'star'));
        rows.push(dest('star', '', 'すべて', stars.length, on('star', '')));
        for (const sh of state.stars) {
            const n = stars.filter((x) => x.star === sh || (x.star || '').startsWith(sh + '/')).length;
            rows.push(dest('star', sh, sh.split('/').pop(), n, on('star', sh), sh.split('/').length - 1));
        }
    }

    railFolders(rows, on);

    // 共有しているフォルダを、「共有」の見出しの下に並べる。共有が無い場合は、見出しも表示しない。
    // 共有の処理はクラウドのサービスが行い、amber は共有しているフォルダのパスだけを保存する。
    if (state.shares.length) {
        rows.push(head('共有'));
        for (const sh of state.shares) {
            const n = state.notes.filter((x) => inShare(sh.at, x)).length;
            const top = sh.at === rootOf(sh.at);
            rows.push(dest('share', sh.at, top ? (manyPlaces() ? bookName(sh.at) : 'すべて') : sh.at.split('/').pop(), n,
                           on('share', sh.at)));
        }
    }

    const tags = tagsOf(state.notes);
    {
        rows.push(head('タグ', 'tag'));
        // タグは30件までを表示する。件数が増えても、フォルダとブックマークが画面の外へ出ないようにするためである。
        for (const [t, n] of tags.slice(0, 30)) rows.push(dest('tag', t, t, n, on('tag', t)));
    }
    el('rail').innerHTML = rows.join('');
    railWire();
}

/// 左の列の「フォルダ」の見出しと、保存ディレクトリごとのフォルダの行を rows に足す。
function railFolders(rows, on) {
    rows.push(head('フォルダ', 'book'));
    // 保存ディレクトリが2つ以上の場合は、保存ディレクトリの行を置き、フォルダを一段下げて並べる（依頼 511）。
    // 1つだけの場合は、フォルダだけを並べる。
    const base = manyPlaces() ? 1 : 0;
    for (const p of state.places) {
        if (manyPlaces()) rows.push(placeRow(p, on('place', p.dir)));
        for (const b of state.books) {
            if (rootOf(b) !== p.dir) continue;
            // 共有しているフォルダは「共有」の見出しの下に並べるため、フォルダの一覧には表示しない。
            if (state.shares.some((sh) => sh.at !== rootOf(sh.at) && (b === sh.at || b.startsWith(sh.at + '/')))) continue;
            const n = state.notes.filter((x) => x.book === b || x.book.startsWith(b + '/')).length;
            // ロックしたフォルダと、中のフォルダには 🔒 を付ける（依頼 629）。
            // 右クリックのメニューを開かなくても、ロックの状態が分かるようにするためである。
            const shut = state.locks.some((l) => b === l || b.startsWith(l + '/'));
            rows.push(dest('book', b, leafOf(b) + (shut ? ' 🔒' : ''), n, on('book', b),
                           relOf(b).split('/').length - 1 + base, state.colors[b]));
        }
    }
}

/// 左の列のボタンと行き先の行に、押下と右クリックの処理を付ける。
function railWire() {
    el('new').onclick = () => cmdNewNote();
    if (el('savenow')) el('savenow').onclick = () => save();
    if (el('zenbtn')) el('zenbtn').onclick = () => setZen(!zen);
    for (const b of el('rail').querySelectorAll('.plus')) {
        b.onclick = (e) => { e.stopPropagation(); railPlus(b.dataset.plus); };
    }
    for (const d of el('rail').querySelectorAll('.dest')) {
        // 行は、ボタンを押した時点（`mousedown`）で処理する。`click` を待つと、フォーカスが外れて保存が実行され、
        // 左の列が作り直されて、1回目の押下が反映されない場合があるためである。
        d.onmousedown = (e) => {
            if (e.button !== 0) return;
            if (inNote(document.activeElement)) e.preventDefault();
            // カレンダーの行を押下した場合は、一覧を絞り込まずに、カレンダーを開く（依頼 467）。
            if (d.dataset.kind === 'cal') { cmdCalendar(); return; }
            // 行き先を選択した場合は、絞り込んだ一覧が見えるように、カレンダーを閉じる（依頼 478・554）。
            if (calOn) calShut();
            state.dest = { kind: d.dataset.kind, what: d.dataset.what };
            drawRail();
            drawList();
        };
        d.oncontextmenu = (e) => {
            e.preventDefault();
            railMenu(d.dataset.kind, d.dataset.what, { x: e.clientX, y: e.clientY });
        };
    }
}

/// 行き先の左に表示するマーク（SVG のパス）。フォルダ・ブックマーク・タグなどを、形で区別する。
/// 色だけで区別すると、色を見分けにくい利用者が種類を判別できないためである。
const RAIL_MARKS = {
    all: '<path d="M1.5 9.5h3.2l1 1.8h4.6l1-1.8h3.2M1.5 9.5 3.4 3.6h9.2l1.9 5.9'
        + 'v3.4a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1z"/>',
    star: '<path d="M8 1.9 10 6l4.5.6-3.3 3.1.8 4.4L8 12l-4 2.1.8-4.4L1.5 6.6 6 6z"/>',
    // カレンダーのマーク。四角の中に横線を1本引き、上に綴じ具を2つ描く。
    cal: '<path d="M2.2 4.4h11.6a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1H2.2a1 1 0 0 1-1-1'
        + 'V5.4a1 1 0 0 1 1-1zM1.2 7.4h13.6M5 2.2v2.6M11 2.2v2.6"/>',
    book: '<path d="M1.6 12.6V4.2a1 1 0 0 1 1-1h3.3l1.5 1.8h6a1 1 0 0 1 1 1v6.6'
        + 'a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/>',
    // 共有のマークは、二人の人の形にする。タグのマークは、16px では「＃」の線がつぶれるため、ラベルの形にする。
    share: '<circle cx="5.6" cy="5.4" r="2.5"/><circle cx="11.2" cy="6.6" r="1.9"/>'
        + '<path d="M1.6 13.4c0-2.2 1.8-3.6 4-3.6s4 1.4 4 3.6"/>'
        + '<path d="M11 9.9c1.9.1 3.4 1.4 3.4 3.5"/>',
    tag: '<path d="M9.1 1.9h3.9a1.1 1.1 0 0 1 1.1 1.1v3.9a1.1 1.1 0 0 1-.32.78'
        + 'l-6.1 6.1a1.1 1.1 0 0 1-1.56 0L1.9 9.58a1.1 1.1 0 0 1 0-1.56l6.1-6.1'
        + 'a1.1 1.1 0 0 1 .78-.32z"/><path d="M11.2 4.8h.01"/>',
    // 保存ディレクトリのマークは、フォルダと区別できるように、取っ手の付いた収納の形にする。
    place: '<path d="M1.8 6.2h12.4v6.3a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z'
        + 'M3.2 6.2 4.6 2.9h6.8l1.4 3.3M6.4 9.8h3.2"/>',
};

/// 保存ディレクトリの行を1つ作る（依頼 511）。右に同期先のラベル（Drive の場合のみ）とノートの数を表示する。
/// 読めなかった場合も、削除されたように見えないように行を残し、薄く表示して「見つかりません」と書く。
function placeRow(p, isOn) {
    const n = state.notes.filter((x) => x.root === p.dir).length;
    const lost = state.placeTrouble[p.dir];
    const badge = (p.sync === 'drive' && !OFFICE) ? '<span class="sy">Drive</span>' : '';
    return '<div class="dest' + (isOn ? ' on' : '') + (lost ? ' lost' : '') + '" data-kind="place"'
        + ' data-what="' + escapeAttr(p.dir) + '" data-depth="0"'
        + (lost ? ' title="' + escapeAttr(lost) + '"' : '') + '>'
        + '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true">'
        + '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"'
        + ' stroke-linejoin="round">' + RAIL_MARKS.place + '</g></svg>'
        + '<span class="nm">' + escapeHtml(p.name) + '</span>' + badge
        + '<span class="n">' + (lost ? '見つかりません' : n) + '</span></div>';
}

function dest(kind, what, name, n, isOn, depth, color) {
    const d = RAIL_MARKS[kind] || RAIL_MARKS.book;
    // 色を付けたフォルダは、線だけでなく中も塗る（iPhone 版と同じ）。15px の線だけでは、色を見分けにくいためである。
    const tint = color ? ' style="color:' + escapeAttr(color) + '"' : '';
    const fill = color ? escapeAttr(color) : 'none';
    const mark = '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true"' + tint + '>'
        + '<g fill="' + fill + '" stroke="currentColor" stroke-width="1.35"'
        + ' stroke-linecap="round" stroke-linejoin="round">' + d + '</g></svg>';
    return '<div class="dest' + (isOn ? ' on' : '') + '" data-kind="' + escapeAttr(kind) + '"'
        + ' data-what="' + escapeAttr(what) + '" data-depth="' + (depth || 0) + '">'
        + mark + '<span class="nm">' + escapeHtml(name) + '</span><span class="n">' + n + '</span></div>';
}

// 一覧（中）

/// ノート `n` が、共有しているフォルダ `at`（絶対パス）の中にあるかを返す。
/// `at` が空の場合は、すべてのノートを対象にする。
const inShare = (at, n) => !at || n.book === at || (n.book || '').startsWith(at + '/');

function inDest(n) {
    const kind = state.dest.kind;
    const what = state.dest.what;
    if (kind === 'share') return inShare(what, n);
    if (kind === 'place') return n.root === what;
    if (kind === 'book') return n.book === what || n.book.startsWith(what + '/');
    if (kind === 'tag') return (n.tags || []).includes(what);
    if (kind === 'star') {
        if (!starred(n)) return false;
        return what === '' || n.star === what || (n.star || '').startsWith(what + '/');
    }
    return true;
}

/// 行き先・タグ・フォルダ・期間・検索の文字列で、一覧を絞り込む。
/// 検索の文字列は core（`note::terms`）が組に分け、どれか1組の語がすべて含まれるノートを残す。
function narrowed() {
    let here = state.notes.filter(inDest);
    // 押下して選択した条件は、検索欄に `tag:仕事` のような文字を入れず、選択した状態として `state.picks` に持つ。
    // 検索の書き方を知らなくても、条件の追加と解除ができるようにするためである。
    for (const t of state.picks.tag) here = here.filter((n) => (n.tags || []).includes(t));
    if (state.picks.book.length) {
        here = here.filter((n) => state.picks.book.some(
            (b) => n.book === b || (n.book || '').startsWith(b + '/')));
    }
    // 期間は、検索の書き方（`updated:` など）を増やさず、日付の範囲で絞り込む。
    if (state.when) here = here.filter(inWhen);
    if (!state.filter.trim() || !state.groups.length) return here;
    return here.filter((n) => state.groups.some((g) => g.every((t) => hitTerm(n, t))));
}

/// ノートの日付が、選択した期間の中にあるかを返す。`YYYY-MM-DD` の文字列で比べ、終わりの日も含める。
/// 秒で比べると、終わりの日の0時より後に書いたノートが除外されるためである。
function inWhen(n) {
    const at = n[state.when.which];
    if (!at) return false;
    const day = dayOf(at);
    if (state.when.from && day < state.when.from) return false;
    if (state.when.to && day > state.when.to) return false;
    return true;
}

/// 秒を、端末のタイムゾーンの `YYYY-MM-DD` に変換する。
function dayOf(sec) {
    const d = new Date(sec * 1000);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
        + '-' + String(d.getDate()).padStart(2, '0');
}

/// 終日の予定を通知した記録（ノートのパス → 日付）。同じ日に開き直しても、1件につき1回だけ通知する。
/// 通知しただけでノートの内容が変わり、同期の差分になることを防ぐため、端末の設定に保存する。
let rangAllday = {};
let alldayOn = '';
/// 通知を表示する関数。試験では、実際の通知を表示しない関数に差し替える。
/// `window.amber` は preload が変更不可にして渡し、直接は差し替えられないためである。
let ringNow = (title, body) => window.amber.ring(title, body);
/// 期日の来た繰り返しのノートを複製する（依頼 747）。複製するかどうかは core（`catchup`）が判断する。
/// 起動時と、日付が変わってからウィンドウが前面に出たときに呼ぶ。
async function catchUp() {
    let made = 0;
    for (const p of state.places) {
        if (state.placeTrouble[p.dir]) continue;
        try { made += ((await window.amber.call('catchup', { path: p.dir })).made || []).length; }
        catch { /* 失敗した保存ディレクトリは省いて次へ進む */ }
    }
    if (made) {
        await reload({ quiet: true });
        say('繰り返しのノートを ' + made + ' 件作りました');
    }
    return made;
}

async function ringAllday() {
    const rang = { ...rangAllday };
    let day = '';
    for (const p of state.places) {
        let got;
        try { got = await window.amber.call('allday', { path: p.dir }); } catch { continue; }
        day = got.day;
        for (const n of got.notes || []) {
            if (rang[n.path] === got.day) continue;
            rang[n.path] = got.day;
            let shown = false;
            try { shown = await ringNow(n.title, '今日の予定（終日）'); } catch { /* 下の say で知らせる */ }
            if (!shown) say('今日の予定（終日）: ' + n.title);
        }
    }
    if (!day) return;
    alldayOn = day;
    // 今日の分だけ残す。保存する記録が増え続けるのを防ぐためである。
    for (const k of Object.keys(rang)) if (rang[k] !== day) delete rang[k];
    rangAllday = rang;
    window.amber.remember({ rangAllday: rang });
}

/// 検索の1語がノートに一致するかを返す。語の項目の指定（`tag:`・`book:`・`title:`）と否定は、core が分けて渡す。
/// 一覧が持つ本文は先頭の120文字までのため、`body:` の指定は無い。本文の全体を検索する操作は、core の `find` にある。
function hitTerm(n, t) {
    let hay;
    switch (t.field) {
        case 'title': hay = n.title || ''; break;
        case 'tag': hay = (n.tags || []).join(' '); break;
        case 'book': hay = n.book || ''; break;
        default: hay = n.search || ((n.title || '') + ' ' + (n.excerpt || ''));
    }
    return hay.toLowerCase().includes(t.word) !== t.not;
}

/// 一覧の並び順（3種類 × 2方向・依頼 643）。1つのボタンを押下するたびに、次の並び順へ切り替える。
/// 矢印は上に並ぶ側を表し、`↓` は大きいほう（新しい順・ん→あ）、`↑` は小さいほうを上にする。
const ORDERS = [
    // 名前は iPhone 版と同じ三語とする。
    ['updated', false, '更新順 ↓', '新しい順'],
    ['updated', true, '更新順 ↑', '古い順'],
    ['created', false, '作成順 ↓', '新しい順'],
    ['created', true, '作成順 ↑', '古い順'],
    ['title', true, 'タイトル順 ↑', 'あ→ん'],
    ['title', false, 'タイトル順 ↓', 'ん→あ'],
];
let order = 'updated';
/// 昇順か。初期設定の更新順は降順（新しい順）である。
let asc = false;

/// 現在の並び順の、`ORDERS` の中の番号を返す。保存してある値に方向が無い場合は、同じ種類の最初の方向にする。
function orderAt() {
    const i = ORDERS.findIndex(([k, a]) => k === order && a === asc);
    return i >= 0 ? i : Math.max(0, ORDERS.findIndex(([k]) => k === order));
}

/// タイトル順に並べる比較の関数。準備に時間がかかるため、1回だけ作成して使い回す。
/// 呼ぶたびに準備する `localeCompare` では、1,000件の並べ替えに 100ms 以上かかる。
const BY_NAME = new Intl.Collator('ja', { numeric: true });

function sortNotes(list) {
    const out = [...list];
    if (order === 'title') {
        out.sort((a, b) => BY_NAME.compare(a.title || '', b.title || ''));
    } else if (order === 'created') {
        out.sort((a, b) => (b.created || 0) - (a.created || 0));
    } else {
        out.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    }
    // 逆順は、並べ終えてから反転する（依頼 643）。
    // 並べ替えの初期の方向は、タイトル順だけが昇順のため、反転する条件も逆にする。
    const flip = order === 'title' ? !asc : asc;
    return flip ? out.reverse() : out;
}

function drawOrder() {
    const [, , label, which] = ORDERS[orderAt()];
    const next = ORDERS[(orderAt() + 1) % ORDERS.length];
    el('order').textContent = label;
    // 次に切り替わる並び順を、ボタンのツールチップに表示する。
    el('order').title = `${label}（${which}）。押下すると「${next[2]}」になります`;
}

el('findbtn').innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round">'
    + '<circle cx="7.2" cy="7.2" r="4.6"/><path d="m10.6 10.6 3 3"/></svg>'
    + '<span>ノートを探す</span>';
el('findbtn').onclick = () => (el('findbox').hidden ? openFind() : closeFind());
el('findoff').onclick = () => { closeFind(); el('find').blur(); };
el('guestclose').onclick = () => closeGuest();
// 単発で開いたファイルのバー（`#guestbar`）の操作（依頼 658）。取り込みは、小さい文字のリンクで表示する。
// 取り込まない場合は、保存すると元のファイルが更新される。
el('guestsave').onclick = () => save();
el('guestadopt').onclick = () => guestAdopt();
for (const b of el('tablebar').querySelectorAll('button')) {
    // 押下した時点で caret を失わないように、`mousedown` の既定の動作を止める。
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => tableDo(b.dataset.do);
}

el('order').onclick = nextOrder;

/// 次の並び順へ切り替え、選択した並び順を保存する（依頼 643）。
function nextOrder() {
    const [k, a] = ORDERS[(orderAt() + 1) % ORDERS.length];
    order = k;
    asc = a;
    window.amber.remember({ order, orderAsc: asc });
    drawOrder();
    drawList();
}

function drawList() {
    const rows = sortNotes(narrowed());
    const what = state.dest.what;
    const name = {
        all: 'すべてのノート',
        book: bookName(what),
        place: bookName(what),
        share: '共有：' + (what === rootOf(what) ? (manyPlaces() ? bookName(what) : 'すべて') : what.split('/').pop()),
        tag: '#' + what,
        star: what ? '★ ' + what.split('/').pop() : '★ ブックマーク',
    }[state.dest.kind] || 'すべてのノート';
    el('where').textContent = name;
    const all = state.notes.filter(inDest).length;
    el('count').textContent = rows.length + ' 件' + (rows.length !== all ? '（' + all + ' 件中）' : '');
    if (!rows.length) {
        el('rows').innerHTML = '<div id="empty">'
            // 絞り込みの結果が空の場合と、ノートが1件も無い場合で、文言を分ける。
            + (filtering() ? '絞り込みに当たるノートがありません'
                : 'ここにはまだノートがありません')
            + '</div>';
        return;
    }
    // ブックマークしたノートは、一覧の上に別の見出しで並べる（iPhone 版と同じ）。
    const stuck = state.dest.kind === 'star' ? [] : rows.filter(starred);
    const rest = state.dest.kind === 'star' ? rows : rows.filter((n) => !starred(n));
    let html = '';
    if (stuck.length) {
        html += '<div class="sect">ブックマーク</div>' + stuck.map(row).join('');
        if (rest.length) html += '<div class="sect">ノート</div>';
    }
    html += rest.map(row).join('');
    el('rows').innerHTML = html;
    for (const r of el('rows').querySelectorAll('.row')) {
        // 行は、ボタンを押した時点（`mousedown`）で開く。`click` を待つと、フォーカスが外れて保存が実行され、
        // 一覧が作り直されて、1回目の押下では開かない場合があるためである。
        r.onmousedown = (e) => {
            if (e.button !== 0) return;
            if (inNote(document.activeElement)) e.preventDefault();
            const at = r.dataset.path;
            // `Ctrl` か `⌘` を押しながら押下した場合は、ノートを開かずに、選択への追加と解除を切り替える。
            if (e.metaKey || e.ctrlKey) { pickToggle(at); return; }
            // `Shift` を押しながら押下した場合は、起点から押下した行までを、一覧の表示順で選択する。
            if (e.shiftKey && state.anchor) { pickTo(at); return; }
            // `⌥` を押しながら押下した場合は、新しいタブで開く。`⌘` は複数の選択に使っているためである。
            // 同梱先の crmaine が使うキー（`⌘W`・`⌘＋数字`・`⌃Tab`）は、amber では使わない。
            if (e.altKey) { if (state.picked.size) unpickAll(); openNote(at, { tab: true }); return; }
            // 通常の押下では、複数の選択を解除してからノートを開く。
            // 選択を残すと、次に行う削除などの操作が、選択中のノート全件に適用されるためである。
            if (state.picked.size) unpickAll();
            state.anchor = at;
            openNote(at);
        };
        // 行の右クリックでも、「ノート ▾」と同じメニューを表示する。
        // 操作の対象が画面で分かるように、メニューは、行のノートを開いてから表示する。
        r.oncontextmenu = async (e) => {
            e.preventDefault();
            const at = r.dataset.path;
            // 選択している行を右クリックした場合は、ノートを開かずに、選択したノート全件のメニューを表示する。
            if (state.picked.has(at)) { pickedMenu({ x: e.clientX, y: e.clientY }); return; }
            if (state.picked.size) unpickAll();
            // 開いていないノートでは、先に「開く」と「新しいタブで開く」を表示する。
            // ノートを開く前に、開き方を選択できるようにするためである。
            if (!state.open || state.open.path !== at) {
                popMenu([
                    { name: '開く', run: () => openNote(at) },
                    { name: '新しいタブで開く', key: '⌥ 押し', run: () => openNote(at, { tab: true }) },
                    { html: 'そのほか<span class="arw">' + CHEV_ICON(true) + '</span>',
                      sep: true, run: async () => {
                        await openNote(at);
                        openMenu({ right: e.clientX + 190, bottom: e.clientY });
                    } },
                ], { x: e.clientX, y: e.clientY });
                return;
            }
            openMenu({ right: e.clientX + 190, bottom: e.clientY });
        };
    }
    drawPicked();
}

/// 一覧の行の無い場所を右クリックしたときに、一覧に対する操作のメニューを表示する。
el('list').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.row')) return;          // 行の上は、行のメニューが処理する
    if (e.target.closest('input, textarea')) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    popMenu([
        { name: '新しいノート', key: '⌘N', run: newNote },
        { name: 'ここに貼り付けて新しいノート', run: cmdPasteNote },
        { name: '並び順：' + ORDERS[orderAt()][2], sep: true, run: nextOrder },
        { name: 'すべて選ぶ', key: '⌘A', sep: true, run: pickAll },
        { name: '一覧を折りたたむ', key: '⌘⌥/', run: toggleList },
    ], at);
});

/// 左の列の、行の無い場所を右クリックしたときに、左の列に対する操作のメニューを表示する。
el('rail').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.dest, .plus')) return;  // 行き先の上は `railMenu` が処理する
    e.preventDefault();
    popMenu([
        { name: '新しいフォルダ', run: () => cmdMkBook() },
        { name: '新しいブックマークグループ', run: () => newShelf('') },
        { name: '左の列を折りたたむ', key: '⌘/', sep: true, run: toggleRail },
    ], { x: e.clientX, y: e.clientY });
});

/// 上部のバーのタイトルを右クリックしたときに、一覧の行と同じノートのメニューを表示する（依頼 612）。
el('title').addEventListener('contextmenu', (e) => {
    if (!state.open) return;
    e.preventDefault();
    openMenu({ x: e.clientX, y: e.clientY });
});

/// Web ページの本文を取り込み、新しいノートを1つ作成する（依頼 421）。
/// 本文は `article` 要素を使い、無い場合は最も文字の多い要素を使う。
async function cmdClip() {
    // クリップボードに URL がある場合は、入力欄の初期値にする。
    // 利用者は、ブラウザで URL をコピーしてから取り込むことが多いためである。
    let seed = '';
    try {
        const t = (await navigator.clipboard.readText()).trim();
        if (/^https?:\/\//i.test(t)) seed = t;
    } catch { /* 読めなくても、利用者が入力すればよい */ }
    const url = await askText('Web からインポート', seed, 'ページの URL を貼ってください');
    if (url === null || !url.trim()) return;
    // `https://` を省略した URL も受け付ける。補う処理は、iPhone 版と同じ core（`weburl`）が行う。
    const page = (await ask('weburl', { url })).url;
    say('取得しています');
    const got = await window.amber.fetchPage(page);
    if (!got || got.error) { say('インポートできません: ' + (got?.error || '応答がありません')); return; }
    let md = '';
    let title = '';
    try {
        title = clipTitle(got.html);
        md = webToMd(bestPart(got.html), got.url);
    } catch (e) {
        say('読めません: ' + why(e));
        return;
    }
    if (!md.trim()) { say('本文が見つかりませんでした'); return; }
    // 出典は、本文の最後の行に書く。front matter に項目を増やさず、ほかのアプリでも読めるようにするためである。
    const from = (() => {
        try { return new URL(got.url).host + new URL(got.url).pathname; } catch { return got.url; }
    })();
    // 取り込んだ日付は、端末のタイムゾーンの日付にする。
    // `toISOString()` は協定世界時のため、日本の朝には前日の日付になる。
    const day = new Date();
    const today = day.getFullYear() + '-'
        + String(day.getMonth() + 1).padStart(2, '0') + '-'
        + String(day.getDate()).padStart(2, '0');
    const body = md + '\n\n---\n\n出典: [' + from + '](' + got.url + ')（'
        + today + ' に取り込み）\n';
    try {
        const made = await newNote(title);
        if (!made || !editor) return;
        loading = true;
        // front matter の後ろに1行空け、新しいノートと同じ形にする。
        // 空けないと、次に保存したときに、内容を変えていないノートが同期の差分になるためである。
        editor.setValue(state.head ? '\n' + body : body);
        loading = false;
        state.dirty = true;
        await save();
        await drawRead();
    } catch (e) {
        say('作れません: ' + why(e));
    }
}

/// テンプレートを置くフォルダの名前。サンプルのノートで場所を案内できるように、設定では変更できない固定の名前にする。
/// 中のノートは、ほかのフォルダのノートと同じように一覧に表示され、編集できる。
const TEMPLATES = 'テンプレート';

/// フォルダ `dir` が、「テンプレート」フォルダか、「テンプレート」の下のフォルダかを返す（依頼 417）。
const inTemplates = (dir) => relOf(dir) === TEMPLATES || relOf(dir).startsWith(TEMPLATES + '/');

async function cmdTemplate() {
    const rows = state.notes.filter((n) => inTemplates(n.book));
    if (!rows.length) {
        // テンプレートが無い場合は、作成する方法を選択画面に表示する（依頼 506）。
        const items = [{ name: 'サンプルのテンプレートを入れる', sub: '週報・議事録・買い物リスト の三枚を「' + TEMPLATES + '」フォルダに', value: 'seed' }];
        if (state.open && !state.guest) items.push({ name: '今開いているノートをテンプレートにする', sub: '「' + (state.open.title || 'このノート') + '」を「' + TEMPLATES + '」フォルダへコピーします', value: 'this' });
        const pick = await askPick('テンプレートがまだありません', items,
            '「' + TEMPLATES + '」フォルダの中のノートが、テンプレートになります', true);
        if (pick === null) return;
        try {
            if (pick === 'seed') {
                const r = await window.amber.templates(state.root);
                say(r.put ? r.put + ' 件入れました' : 'もう入っています');
            } else {
                await cmdToTemplate();
            }
            await reload({ quiet: true });
        } catch (e) { say('入れられません: ' + why(e)); return; }
        return cmdTemplate();
    }
    const path = await askPick('どの型から',
        sortNotes(rows).map((n) => ({
            name: n.title || '（タイトルなし）',
            sub: (manyPlaces() ? n.place + (relOf(n.book) === TEMPLATES ? '' : ' › ') : '')
                + (relOf(n.book) === TEMPLATES ? '' : relOf(n.book).slice(TEMPLATES.length + 1)),
            value: n.path,
        })), '選ぶと、その中身で新しいノートを作ります');
    if (path === null) return;
    // テンプレートからノートを作成する（依頼 417）。作成先は、表示しているフォルダにする。
    // 「テンプレート」フォルダを表示している場合は、テンプレートが増えないように、保存ディレクトリの直下にする。
    const here = inTemplates(hereDir()) ? rootOf(hereDir()) : hereDir();
    try {
        const r = await ask('copy', { path, dir: here });
        await reload({ quiet: true });
        await openNote(r.path);
        if (editor) editor.focus();
    } catch (e) {
        say('作れません: ' + why(e));
    }
}

/// 開いているノートを「テンプレート」フォルダへコピーする（依頼 506）。元のノートは変更しない。
async function cmdToTemplate() {
    if (!state.open || state.guest) return;
    if (state.dirty) await save();
    try {
        // コピー先は、開いているノートと同じ保存ディレクトリの「テンプレート」フォルダにする。
        const r = await ask('copy', { path: state.open.path, dir: rootOf(state.open.path) + '/' + TEMPLATES });
        await reload({ quiet: true });
        say('「' + (state.open.title || 'このノート') + '」を「' + TEMPLATES + '」にコピーしました。次から「テンプレートから新しいノート」に表示されます');
        return r.path;
    } catch (e) {
        say('コピーできません: ' + why(e));
        return null;
    }
}

/// 開いているノートを複製し、複製したノートを開く（依頼 412）。
/// 画面の内容と同じノートを複製するため、コピーの前に保存する。
async function cmdDup() {
    if (!state.open) return;
    try {
        await save();
        const r = await ask('copy', { path: state.open.path });
        await reload({ quiet: true });
        await openNote(r.path);
        say('複製しました');
    } catch (e) {
        say('複製できません: ' + why(e));
    }
}

async function cmdPasteNote() {
    let text = '';
    try {
        text = await navigator.clipboard.readText();
    } catch (e) {
        say('貼り付けられません: ' + why(e));
        return;
    }
    if (!text.trim()) { say('貼り付けるものがありません'); return; }
    const made = await newNote();
    if (!made || !editor || !state.open || state.open.path !== made) return;
    loading = true;
    editor.setValue(text);
    loading = false;
    state.dirty = true;
    await save();
}

// まとめて選択

/// 一覧に表示されている順にノートを返す。並べ方は、ブックマークを上に置く点も含めて `drawList` と同じにする。
function shownNotes() {
    const rows = sortNotes(narrowed());
    if (state.dest.kind === 'star') return rows;
    return [...rows.filter(starred), ...rows.filter((n) => !starred(n))];
}

function pickToggle(at) {
    if (state.picked.has(at)) state.picked.delete(at);
    else { state.picked.add(at); state.anchor = at; }
    drawList();
}

/// 起点から指定した行までを、選択に追加する。既に選択しているノートは解除しない。
function pickTo(at) {
    const rows = shownNotes().map((n) => n.path);
    const a = rows.indexOf(state.anchor);
    const b = rows.indexOf(at);
    if (a < 0 || b < 0) { pickToggle(at); return; }
    for (const p of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) state.picked.add(p);
    drawList();
}

function pickAll() {
    // 一覧に表示されているノートだけを選択する。
    // 絞り込みで表示されていないノートまで、削除などの操作の対象にしないためである。
    for (const n of shownNotes()) state.picked.add(n.path);
    drawList();
}

function unpickAll() {
    if (!state.picked.size) return;
    state.picked.clear();
    state.anchor = null;
    drawList();
}

/// 選択している間だけ、一覧の上に選択中の件数と操作のボタンを並べたバー（`#picked`）を表示する。
function drawPicked() {
    const bar = el('picked');
    const n = state.picked.size;
    bar.hidden = !n;
    if (!n) return;
    bar.innerHTML = '<span class="n">' + n + ' 件を選んでいます</span><span class="sp"></span>'
        + '<button id="pickdo">まとめて ▾</button><button id="pickoff">やめる</button>';
    el('pickdo').onclick = (e) =>
        pickedMenu(e.currentTarget.getBoundingClientRect());
    el('pickoff').onclick = unpickAll;
}

/// 選択したノートの行を返す。amber の外で削除され、一覧に無くなったノートは除く。
function pickedNotes() {
    return state.notes.filter((n) => state.picked.has(n.path));
}

/// 選択したノートに対する操作のメニューを表示する。「まとめて ▾」と、選択した行の右クリックで使う。
function pickedMenu(at) {
    const n = state.picked.size;
    popMenu([
        { name: n + ' 件にタグを付ける', run: () => manyTagOn() },
        { name: n + ' 件からタグを外す', run: () => manyTagOff() },
        { name: n + ' 件をフォルダへ移動', run: () => manyMove() },
        { name: n + ' 件をブックマークに登録する', run: () => manyStar(true) },
        { name: n + ' 件のブックマークを外す', run: () => manyStar(false) },
        { name: '選ぶのをやめる', key: 'Esc', sep: true, run: unpickAll },
        { name: n + ' 件を' + BIN + 'へ入れる', sep: true, run: () => manyDelete() },
    ], at);
}

/// 選択したノートを1件ずつ `change(note, text)` の結果に書き換える。失敗したノートがあっても、残りの処理は続ける。
/// 内容が変わらないノートは、更新時刻が変わって同期の対象になることを防ぐため、書き込まない。
async function eachPicked(change) {
    const done = [];
    const skipped = [];
    const failed = [];
    for (const note of pickedNotes()) {
        try {
            const got = await ask('read', { path: note.path });
            const was = typeof got.text === 'string' ? got.text : null;
            if (was === null) { failed.push(note); continue; }
            const now = await change(note, was);
            if (now === null || now === was) { skipped.push(note); continue; }
            await ask('write', { path: note.path, text: now, force: true });
            done.push(note);
        } catch {
            failed.push(note);
        }
    }
    await reload({ quiet: true });
    // 開いていたノートも書き換わっている可能性があるため、読み直す。
    if (state.open && state.picked.has(state.open.path)) await openNote(state.open.path, { quiet: true });
    return { done, skipped, failed };
}

/// 処理した件数を、変更した件数・変更が不要だった件数・失敗した件数に分けて表示する。
function sayMany(verb, r, why2) {
    let m = r.done.length + ' 件' + verb;
    if (r.skipped.length) m += '（' + r.skipped.length + ' 件は' + why2 + '）';
    if (r.failed.length) m += '／' + r.failed.length + ' 件は書けませんでした';
    say(m);
}

async function manyTagOn() {
    const notes = pickedNotes();
    const all = tagsOf(state.notes).map(([t, c]) => ({ name: t, sub: c + ' 件', value: t }));
    const pick = await askPick(notes.length + ' 件に付けるタグ',
        [...all, { name: '＋ 新しいタグを作る', value: ' new' }]);
    if (pick === null) return;
    let tag = pick;
    if (pick === ' new') {
        const v = await askText('新しいタグの名前', '', '空白は使えません（`買い物` のように）');
        if (!v || !v.trim()) return;
        tag = v.trim().replace(/^#/, '').replace(/\s+/g, '');
        if (!tag) return;
    }
    const r = await eachPicked(async (note, text) => {
        const now = note.tags || [];
        // タグが既に付いているノートは、書き換えの対象から除く。
        if (now.includes(tag)) return null;
        const got = await ask('settags', { text, tags: [...now, tag] });
        return typeof got.text === 'string' ? got.text : null;
    });
    sayMany('に #' + tag + ' を付けました', r, 'もとから付いています');
}

async function manyTagOff() {
    const notes = pickedNotes();
    // 選択したノートに付いているタグだけを、付いている件数と一緒に選択肢にする。
    const here = tagsOf(notes);
    if (!here.length) { say('選んだノートにタグは付いていません'); return; }
    const tag = await askPick(notes.length + ' 件から外すタグ',
        here.map(([t, c]) => ({ name: t, sub: notes.length + ' 件中 ' + c + ' 件', value: t })));
    if (tag === null) return;
    const r = await eachPicked(async (note, text) => {
        const now = note.tags || [];
        if (!now.includes(tag)) return null;
        const got = await ask('settags', { text, tags: now.filter((t) => t !== tag) });
        return typeof got.text === 'string' ? got.text : null;
    });
    sayMany('から #' + tag + ' を外しました', r, 'もとから付いていません');
}

async function manyStar(on) {
    const r = await eachPicked(async (note, text) => {
        if (starred(note) === on) return null;
        const got = await ask('star', { text, shelf: on ? '' : null });
        return typeof got.text === 'string' ? got.text : null;
    });
    sayMany(on ? 'をブックマークに入れました' : 'のブックマークを外しました',
        r, on ? 'もとから入っています' : 'もとから入っていません');
}

async function manyMove() {
    const notes = pickedNotes();
    const here = [...bookChoices(), { name: '＋ 新しいフォルダを作る', value: ' new' }];
    let to = await askPick(notes.length + ' 件をどのフォルダへ', here);
    if (to === null) return;
    if (to === ' new') {
        const made = await cmdMkBook();
        if (!made) return;
        to = made;
    }
    const dir = to;
    if (state.dirty) await save();
    let moved = 0;
    let failed = 0;
    const now = new Set();
    for (const note of notes) {
        // 既に移動先にあるノートは移動しない。
        if (note.book === dir) { now.add(note.path); continue; }
        try {
            const r = await moveOp(note.path, dir);
            moved++;
            if (r && r.path) now.add(r.path);
        } catch { failed++; now.add(note.path); }
    }
    // 選択はノートのパスで記録しているため、移動した後の新しいパスに置き換える。
    state.picked = now;
    await reload({ quiet: true });
    if (state.open) await openNote(state.open.path, { quiet: true });
    drawList();
    say(moved + ' 件を' + dirWords(dir) + '移しました'
        + (failed ? '／' + failed + ' 件は移せませんでした' : ''));
}

/// 選択したノートを、まとめてゴミ箱へ入れる。確認は1件ごとではなく、最初に1回だけ行う。
async function manyDelete() {
    const notes = pickedNotes();
    if (!notes.length) return;
    const knew = noBin();
    const head = notes.length + ' 件を';
    if (!await askYes(knew
        ? head + '完全に削除しますか。この保存場所には' + BIN + 'が無いため、削除すると元に戻せません'
        : head + BIN + 'へ入れますか')) return;
    let binned = 0;
    let erased = 0;
    let failed = 0;
    let asked = knew;
    for (const note of notes) {
        const got = await toBin(note.path);
        if (got === true) { binned++; if (noBin()) markNoBin(false); continue; }
        // ゴミ箱へ入れられなかった場合は、残りを完全に削除してよいかを、最初の失敗のときだけ確認する。
        markNoBin(true);
        if (!asked) {
            asked = true;
            const go = await askYes(BIN + 'へ入れられませんでした'
                + (got && got.why ? '（' + got.why + '）' : '')
                + '。代わりに、残りの ' + (notes.length - binned - erased - failed) + ' 件を完全に削除しますか。削除すると元に戻せません');
            if (!go) break;
        }
        try { await ask('delete', { path: note.path }); erased++; } catch { failed++; }
    }
    // 削除したノートを開いたままにしない。
    if (state.open && state.picked.has(state.open.path)) { state.open = null; state.dirty = false; applyView(); }
    unpickAll();
    await reload({ quiet: true });
    say((binned ? binned + ' 件を' + BIN + 'へ入れました' : '')
        + (binned && erased ? '／' : '') + (erased ? erased + ' 件を消しました' : '')
        + (failed ? '／' + failed + ' 件は消せませんでした' : '')
        || '何も消しませんでした');
}

function row(n) {
    const open = state.open && state.open.path === n.path;
    // クラウドの競合で作られたコピーも一覧に表示し、「競合」のラベルを付ける。利用者が内容を取り出せるようにするためである。
    const clash = n.clash
        ? '<span class="clashmark" title="クラウドが作ったコピーです">競合</span>'
        : '';
    // 共有しているフォルダのノートに「共有」のラベルを付ける。グループが読むノートだと、開く前に分かるようにするためである。
    const shared = n.shared && state.dest.kind !== 'share'
        ? '<span class="sharemark" title="グループと共有しているフォルダの中にあります">共有</span>'
        : '';
    const tags = (n.tags || []).slice(0, 3)
        .map((t) => '<span class="tag">' + escapeHtml(t) + '</span>').join('');
    // チェックボックスのあるノートに、完了した数と全体の数を表示する。数えるのは、一覧が持つ本文の先頭の部分だけである。
    const done = (n.excerpt || '').match(/\[x\]/gi)?.length || 0;
    const todo = (n.excerpt || '').match(/\[ \]/g)?.length || 0;
    const bar = done + todo ? '<span class="done">' + done + '/' + (done + todo) + '</span>' : '';
    return '<div class="row' + (open ? ' on' : '') + (state.picked.has(n.path) ? ' pick' : '')
        + '" data-path="' + escapeAttr(n.path) + '">'
        + '<div class="t">' + (starred(n) ? '<span class="star">★</span> ' : '')
        + escapeHtml(n.title || '（タイトルなし）') + shared + clash + '</div>'
        + '<div class="x">' + escapeHtml(n.excerpt || '') + '</div>'
        + '<div class="m"><span class="d">' + when(n.updated) + '</span>' + bar
        + '<span class="tags">' + tags + '</span></div></div>';
}

/// 更新日時を、一覧に表示する文字に変換する。今日と昨日は、日付ではなく時刻や「昨日」で表示する。
function when(secs) {
    if (!secs) return '';
    const d = new Date(secs * 1000);
    const now = new Date();
    const same = (a, b) => a.toDateString() === b.toDateString();
    if (same(d, now)) return d.toTimeString().slice(0, 5);
    if (same(d, new Date(now.getTime() - 86400000))) return '昨日';
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '/' + d.getDate();
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
}

/// 左の列を折りたたんでいるかどうか。
let railOff = false;
function toggleRail() {
    railOff = !railOff;
    document.body.classList.toggle('norail', railOff);
    window.amber.remember({ railOff });
    if (editor) setTimeout(() => editor.layout(), 0);
}

/// ノートの一覧（二列目）を折りたたんでいるかどうか。本文だけを表示する専用の操作は作らない。
/// 左の列と一覧を両方折りたたむ操作と、`F12` で同じ表示にできるためである。
let listOff = false;
function toggleList() {
    listOff = !listOff;
    document.body.classList.toggle('nolist', listOff);
    window.amber.remember({ listOff });
    if (editor) setTimeout(() => editor.layout(), 0);
}

/// 表示したノートの履歴。一覧の並び順ではなく、開いた順に記録する。
const trail = [];
let trailAt = -1;
function trailPush(path) {
    if (trail[trailAt] === path) return;
    trail.splice(trailAt + 1);
    trail.push(path);
    trailAt = trail.length - 1;
}
// 「前へ／次へ」の操作（`walk`）は作らない（本人「要らない」）。
// `openNote` の `walking` は、改名や同期の後に開き直したノートを、履歴（`trail`）に追加しないための指定である。
