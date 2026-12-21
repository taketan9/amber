'use strict';
// フォルダの列とノートの一覧：行き先・並び順・まとめて選択・列の開閉・開いた順の履歴。

// マーク

/// アプリの中に表示するマーク。**アプリのアイコンの画像そのもの**を小さくして表示する。
///
/// SVG で同じ形を別に描くと、アイコンを変更したときに画面の中のマークだけが
/// 古い形のまま残る。複数のコピーが互いに一致するかは検査できても、
/// 「アイコンと同じか」は検査できないため。同じ画像を使えば、食い違いは起きない。
///
/// 画像は 128px のもので足りる。最も大きい表示（54）の2倍と、iPhone の
/// 38pt の3倍（114）の両方を満たすため。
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

/// フォーカスがいまノートの中（表示画面か編集画面）にあるか。
///
/// **フォーカスがノートから外れると保存が実行される。** 保存は一覧を作り直すので、マウスの
/// ボタンを押してから離すまでのあいだに保存が実行されると `click` が発生しない。そのため、一覧や左の列を
/// 押下したときだけ、フォーカスを移さない。ほかの場所からは既定の動作のままとする（検索欄から押下した
/// ときにフォーカスが検索欄に残ると、↑↓ で一覧を移動できなくなるため）。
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
    // **カレンダーを表示しているあいだは、左の列でカレンダーだけを選択中の色で表示する。**
    // 行き先（すべてのノート など）の選択中の色は消す。カレンダーを閉じると元に戻る。
    const on = (kind, what) => !calOn && state.dest.kind === kind && state.dest.what === what;
    const rows = [];
    // 名前は固定の文字列なので、`BRAND` をそのまま置く（利用者が入力した文字は入らない）。
    rows.push('<div id="railtop"><span class="wm">' + BRAND + '</span></div>');
    // 「＋」を全角の空白で離すと、文字と記号のあいだが不揃いになる。
    // そのため、マークは琥珀色の円の中に描く（同じ太さ・同じ大きさで、文字と揃う）。
    // **カレンダーは、いちばん上に一つ**置く（ノートと切り離して最上段に置く）。
    // ここに置かないと、コマンドパレットを知っている人しかカレンダーを開けないため（依頼 454・467）。
    // **カレンダーを開いているあいだは、この行を選択中の表示にする。** 行き先は変えない（一覧はそのまま）が、
    // いま何を表示しているかは画面で示すため（依頼 477）。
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

    // 「ノート」という見出しは置かない。すぐ下が「すべてのノート」なので、見出しの意味が無いため。
    // 「すべてのノート」は見出しの無い一行として置く。
    rows.push(dest('all', '', 'すべてのノート', state.notes.length, on('all', '')));

    const stars = state.notes.filter(starred);
    {
        // **ブックマークが一つも無くても見出しは表示する。** 無いときに見出しごと消えると、
        // 最初の一つを作る入口が無くなり、利用者には「実装されていないのか、
        // 表示されていないだけなのか」が区別できないため。
        rows.push(head('ブックマーク', 'star'));
        rows.push(dest('star', '', 'すべて', stars.length, on('star', '')));
        for (const sh of state.stars) {
            const n = stars.filter((x) => x.star === sh || (x.star || '').startsWith(sh + '/')).length;
            rows.push(dest('star', sh, sh.split('/').pop(), n, on('star', sh), sh.split('/').length - 1));
        }
    }

    railFolders(rows, on);

    // **共有は、行き先の一つ。** 共有の実際の処理はクラウドが行い、amber が持つ
    // のは「どのフォルダを共有しているか」だけである。そのため、ここは新しい仕組みではなく、
    // フォルダの一つを別の見出しで表示しているだけになる。
    //
    // **共有を設定していない場合は表示しない。** 空の「共有」が並んでいると、共有が
    // 壊れているのか、まだ何も共有していないのかを区別できないため。共有を設定する入口は
    // フォルダの右クリックのメニューにある。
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
        // 30 件までにする。**タグは増え続ける**ので、すべて並べると行き先の列が
        // 「タグの一覧」になり、フォルダもブックマークも画面の外へ押し出されるため。
        for (const [t, n] of tags.slice(0, 30)) rows.push(dest('tag', t, t, n, on('tag', t)));
    }
    el('rail').innerHTML = rows.join('');
    railWire();
}

/// 左の列の「フォルダ」の見出しと、保存ディレクトリごとのフォルダの行を rows に足す。
function railFolders(rows, on) {
    rows.push(head('フォルダ', 'book'));
    // **保存ディレクトリが二つ以上なら、それぞれが親の一行**になる（依頼 511・案ア）。
    // その下にフォルダを一段下げて並べる。一つだけの場合は、これまでどおり
    // フォルダだけを並べる（親が一つだけの階層は、不要な段になるため）。
    const base = manyPlaces() ? 1 : 0;
    for (const p of state.places) {
        if (manyPlaces()) rows.push(placeRow(p, on('place', p.dir)));
        for (const b of state.books) {
            if (rootOf(b) !== p.dir) continue;
            // **共有のフォルダは、ここには表示しない。** 下の「共有」の見出しの下に
            // 同じものが並ぶため。二つの場所に同じものが表示されると、利用者は
            // 二度削除しようとする（ブックマークを別の見出しにしたのと同じ理由）。
            if (state.shares.some((sh) => sh.at !== rootOf(sh.at) && (b === sh.at || b.startsWith(sh.at + '/')))) continue;
            const n = state.notes.filter((x) => x.book === b || x.book.startsWith(b + '/')).length;
            // ロックしたフォルダには 🔒 を付ける（依頼 629）。右クリックの
            // メニューを開くまで分からないと、ロックしたことを利用者が忘れるため。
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
        // 一覧の行と同じ理由で、ボタンを押した時点で処理する（`.row` のコメントを参照）。
        d.onmousedown = (e) => {
            if (e.button !== 0) return;
            if (inNote(document.activeElement)) e.preventDefault();
            // **カレンダーは行き先ではない。** 一覧を絞るのではなく、
            // 月の表を開く。押下したあとに一覧が空になると、利用者は
            // 何が起きたか分からないため（依頼 467）。
            if (d.dataset.kind === 'cal') { cmdCalendar(); return; }
            // **行き先を選択した場合は、カレンダーを閉じる**（依頼 554）。
            //
            // ノートを開いたときも同じ決まりである（依頼 478）。カレンダーを閉じないと、
            // 「すべてのノート」を押下して一覧を絞っても、月の表が表示されたままで、
            // 絞った結果が見えないため。
            // 閉じる処理は `calShut` にまとめてあるので、ここで書き直さない。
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

/// 行き先の左に表示するマーク。**フォルダと、ブックマークと、タグを、形で区別する。**
///
/// 名前だけでは、色を付けていないフォルダとブックマークのフォルダが文字でしか区別できない。
/// 列は上から下へ読むものなので、見出しを覚えていないと**いま何の
/// 一覧を見ているのか分からない**ため。
///
/// 色は形に加えて付ける（色だけで区別しない）。色を見分けにくい人にも、
/// フォルダがフォルダの形で表示されるようにするため。
const RAIL_MARKS = {
    all: '<path d="M1.5 9.5h3.2l1 1.8h4.6l1-1.8h3.2M1.5 9.5 3.4 3.6h9.2l1.9 5.9'
        + 'v3.4a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1z"/>',
    star: '<path d="M8 1.9 10 6l4.5.6-3.3 3.1.8 4.4L8 12l-4 2.1.8-4.4L1.5 6.6 6 6z"/>',
    // 月の表。**四角に横線一本と、上の綴じ具二つ**を描く。どの国の人も
    // カレンダーだと分かる形にするため（絵は世界のどこでも同じ意味のものを選ぶ）。
    cal: '<path d="M2.2 4.4h11.6a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1H2.2a1 1 0 0 1-1-1'
        + 'V5.4a1 1 0 0 1 1-1zM1.2 7.4h13.6M5 2.2v2.6M11 2.2v2.6"/>',
    book: '<path d="M1.6 12.6V4.2a1 1 0 0 1 1-1h3.3l1.5 1.8h6a1 1 0 0 1 1 1v6.6'
        + 'a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/>',
    // **ラベルの形。** 「＃」を線で描くと、16px の枠に
    // 四本線が詰まって、文字の「＃」が太って見えるだけになるため、タグはラベルの形にする。
    // 共有は**二人の人の形**にする。フォルダでも星でもない形にして、「ここに置いたものは
    // 自分だけのものではない」ことが、名前を読まなくても分かるようにするため。
    share: '<circle cx="5.6" cy="5.4" r="2.5"/><circle cx="11.2" cy="6.6" r="1.9"/>'
        + '<path d="M1.6 13.4c0-2.2 1.8-3.6 4-3.6s4 1.4 4 3.6"/>'
        + '<path d="M11 9.9c1.9.1 3.4 1.4 3.4 3.5"/>',
    tag: '<path d="M9.1 1.9h3.9a1.1 1.1 0 0 1 1.1 1.1v3.9a1.1 1.1 0 0 1-.32.78'
        + 'l-6.1 6.1a1.1 1.1 0 0 1-1.56 0L1.9 9.58a1.1 1.1 0 0 1 0-1.56l6.1-6.1'
        + 'a1.1 1.1 0 0 1 .78-.32z"/><path d="M11.2 4.8h.01"/>',
    // 保存ディレクトリは**取っ手の付いた横長の収納の形**にして、フォルダの形と
    // 区別する。中にフォルダが並ぶ「フォルダを入れるもの」なので、同じ形だと
    // インデントの深さでしか区別できないため。
    place: '<path d="M1.8 6.2h12.4v6.3a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z'
        + 'M3.2 6.2 4.6 2.9h6.8l1.4 3.3M6.4 9.8h3.2"/>',
};

/// 保存ディレクトリの一行を作る（依頼 511）。右に同期先のラベル（Drive の場合のみ）とノートの数を表示する。
/// 読めなかった場合は薄く表示して「見つかりません」と表示する。行ごと消して、消えたように見せないため。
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
    // **色を付けたフォルダは、塗る。** 線にだけ色を付けると、
    // 15px の輪郭の色を見分けることになり、「色を付けた」ことに気づけないため
    // （iPhone 版も塗っている）。塗ると、離れて見ても色で見分けられる。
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

/// このノートは、その共有のフォルダの中にあるか（`at` は絶対パス。保存ディレクトリそのもの
/// なら、その中のすべてが該当する）。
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

/// 一覧を絞り込む。**検索の文字列の意味は core が決める**（`note::terms` = OR of ANDs）。
/// キー入力ごとではなく、文字が変わったときに一度だけ問い合わせる（iPhone 版と同じ方式）。
/// この関数が行うのは照合だけで、どれか一組の語がすべて含まれていれば一致とする。
function narrowed() {
    let here = state.notes.filter(inDest);
    // **押して選んだものは、文字にしない。** `tag:仕事` のような文字を検索欄に
    // 入れると、押下しただけなのに記法が表示され、解除するには文字を削除する
    // ことになるため。選択したものは選択した状態として持つ。
    for (const t of state.picks.tag) here = here.filter((n) => (n.tags || []).includes(t));
    if (state.picks.book.length) {
        here = here.filter((n) => state.picks.book.some(
            (b) => n.book === b || (n.book || '').startsWith(b + '/')));
    }
    // **期間は記法ではなく、日付そのもので絞る。** `updated:` のような
    // 書き方を追加すると、利用者が覚える記法が一つ増えるため。
    if (state.when) here = here.filter(inWhen);
    if (!state.filter.trim() || !state.groups.length) return here;
    return here.filter((n) => state.groups.some((g) => g.every((t) => hitTerm(n, t))));
}

/// その日付が、選択した範囲の中にあるか。
///
/// **日付で比べる。** 秒で比べると「9月6日まで」が 9月6日の 0時0分までに
/// なり、その日に書いたノートがすべて除外されるため。利用者の言う「まで」はその日を
/// 含む。`YYYY-MM-DD` の文字列で比べれば、この取り違えは起きない。
function inWhen(n) {
    const at = n[state.when.which];
    if (!at) return false;
    const day = dayOf(at);
    if (state.when.from && day < state.when.from) return false;
    if (state.when.to && day > state.when.to) return false;
    return true;
}

/// 秒を `YYYY-MM-DD` に変換する（**端末のタイムゾーンの日付で**）。
function dayOf(sec) {
    const d = new Date(sec * 1000);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
        + '-' + String(d.getDate()).padStart(2, '0');
}

/// **終日の予定は、その日に amber を開いた時点で通知する。**
///
/// 時刻の無い予定（`remind: 2026-09-23`）には通知する時刻が無いので、
/// 「その日に開いた時点」で通知する決まりとする。「今日か」は core が判定する（`allday`）。
/// iPhone 版と同じ結果にするため。
///
/// **同じ日に何度開いても通知は一度だけとする。** 開き直すたびに通知すると、利用者が
/// 通知そのものを無効にするため。通知したことはこの端末の設定に記録し、ノートには
/// 書かない（通知しただけでノートが変わると、同期先で差分になるため）。
///
/// 通知を表示できない環境では、画面下の通知の一行で知らせる。何も表示せずに省くと、
/// 登録した予定が一度も知らされないまま過ぎるため。
let rangAllday = {};
let alldayOn = '';
/// 通知を表示する関数。**試験から差し替えられるように、間に一つ関数を挟む。** `window.amber` は
/// preload が変更不可にして渡すので、直接書き換えても何も報告されずに無視される。
/// その場合、試験中に実際の通知が Mac に表示されるため。
let ringNow = (title, body) => window.amber.ring(title, body);
/// **期日の来た繰り返しのノートを複製する**（依頼 747）。
/// iPhone 版だけが複製すると、デスクトップ版だけを使う人には繰り返しのノートが作成されないため。
/// 判断するのは core（`catchup`）で、保存ディレクトリごとに問い合わせる。
/// 起動時と、日付が変わってからウィンドウが前面に出たときに呼ぶ（`ringAllday` と同じ）。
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
    // 今日の分だけ残す。記録が際限なく増えないようにするため。
    for (const k of Object.keys(rang)) if (rang[k] !== day) delete rang[k];
    rangAllday = rang;
    window.amber.remember({ rangAllday: rang });
}

/// 検索の一語がノートに一致するか。**項目の指定ごとに検索する場所が異なる。**
///
/// 指定は `tag:定型` `book:仕事` `title:週報`（`タグ:` `フォルダ:` `タイトル:` も同じ）と、
/// `-` による否定である。どれが項目の指定でどれが検索の文字かを決めるのは `note::terms` で、
/// ここでは決めない。デスクトップ版が独自に `:` を解釈すると、iPhone 版と異なる結果を
/// 返す検索が二つできるため。
///
/// **`body:` は無い。** 一覧が持っているのは本文の先頭 100 文字だけなので、
/// 受け付けると「本文を検索したのに見つからない」状態を作るため。本文の奥の文は `find` で検索する。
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

/// 一覧の並び順。**iPhone 版と同じ 3 種類**とする（`NotesStore.sorted`）。
///
/// 名前順は `localeCompare(..., {numeric: true})` で比べる。そのままの `<` は「あ」と「い」も
/// `note-2` と `note-10` も正しく並べられないため。iPhone 版は Foundation の
/// `localizedStandardCompare` で、**同じ規則をそれぞれの環境の機能で実装して
/// いる**。core に移さないのはそのためで、Rust にはロケールに対応した自然順の比較が
/// 標準に無く、移すと iPhone 版の並びのほうが悪くなる。
///
/// **昇順と降順は、同じボタンを押下し続けて切り替える**（依頼 643）。
/// amber にあるのはボタン 1 つで、列の見出しは無い。そのため 3 種類 × 2 方向 = 6 つを順番に切り替える。
/// 押下し続ければ必ず最初の並び順へ戻り、**それ以上進めない状態が無い**。
///
/// 矢印は「上に来るのはどちらか」を表す。`↓` は大きいほうが上（新しい順・
/// ん→あ）、`↑` は小さいほうが上（古い順・あ→ん）。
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
/// 昇順か。**初期設定は降順**（更新順と作成順は新しい順。タイトル順だけは昇順が初期設定）。
let asc = false;

/// いま何番目の並び順かを返す。保存してある値が古い形式（方向を持たない）でも読めるように、
/// 見つからなければその並び順の**最初の方向**とする。
function orderAt() {
    const i = ORDERS.findIndex(([k, a]) => k === order && a === asc);
    return i >= 0 ? i : Math.max(0, ORDERS.findIndex(([k]) => k === order));
}

/// 名前順に並べる比較の関数。**一度だけ作成して、使い回す。**
///
/// `localeCompare(b, 'ja', {…})` は呼ぶたびに比較の準備をやり直す。1002 件を
/// 並べると一万回準備することになり、それだけで 119ms かかる（`Intl.Collator` を
/// 使い回すと 7ms）。並べ替えは一覧を作るたびに実行され、
/// 一覧は保存のたびに作り直されるため。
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
    // **逆順は、並べ終えてから反転する**（依頼 643）。比較の向きを
    // 二通り書くと、同じ値のときの並びが方向によって変わるため（`sort` は安定
    // なので、反転すれば同じ値の中の順序もそのまま逆になる）。
    //
    // タイトル順だけ初期設定が昇順なので、タイトル順で反転するのは `asc` が偽のときである。
    const flip = order === 'title' ? !asc : asc;
    return flip ? out.reverse() : out;
}

function drawOrder() {
    const [, , label, which] = ORDERS[orderAt()];
    const next = ORDERS[(orderAt() + 1) % ORDERS.length];
    el('order').textContent = label;
    // **次に何になるかを、ボタンのツールチップに書く。** 6 つを順番に切り替えると「あと何回押下すれば
    // 目的の並び順になるか」が分からないため。次の一つが表示されていれば、押下しながら探せる。
    el('order').title = `${label}（${which}）。押下すると「${next[2]}」になります`;
}

el('findbtn').innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round">'
    + '<circle cx="7.2" cy="7.2" r="4.6"/><path d="m10.6 10.6 3 3"/></svg>'
    + '<span>ノートを探す</span>';
el('findbtn').onclick = () => (el('findbox').hidden ? openFind() : closeFind());
el('findoff').onclick = () => { closeFind(); el('find').blur(); };
el('guestclose').onclick = () => closeGuest();
// 単発で開いたファイルの上のバー（`#guestbar`）にある三つの操作（依頼 658）。**ボタンは「保存」だけを大きく**し、取り込みは
// 小さい文字のリンクにする。何もしなければ、元のファイルがそのまま更新される。
el('guestsave').onclick = () => save();
el('guestadopt').onclick = () => guestAdopt();
for (const b of el('tablebar').querySelectorAll('button')) {
    // 押下した時点で caret を失わないように、`mousedown` の既定の動作を止める。
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => tableDo(b.dataset.do);
}

el('order').onclick = nextOrder;

/// 次の並び順へ切り替える。**3 種類 × 2 方向を順番に切り替える**（依頼 643）。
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
            // **絞り込んだ結果が空なのか、もともと空なのかを分けて表示する。**
            // 同じ「ありません」だと、絞り込みを解除すれば表示されることに利用者が気づけないため。
            + (filtering() ? '絞り込みに当たるノートがありません'
                : 'ここにはまだノートがありません')
            + '</div>';
        return;
    }
    // ブックマークは**上に別の見出しで**表示する（iPhone 版と同じ形）。並び順に混ぜて上へ
    // 寄せるのではなく、別の見出しの下に並べる。
    // 「上に固定する」機能を別に作らないのは、ブックマークがあるためである。
    // 「これは大事」と示す方法を二つ持たない。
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
        // **マウスのボタンを押した時点（`mousedown`）で開く。** `click` は、ボタンを押した位置と
        // 離した位置が同じノードのときに初めて発生する。入力していたノートから一覧を押下すると、フォーカスが外れた
        // ことで保存が実行されて一覧が作り直され、ボタンを離す頃には押下した行が
        // 別のノードになっている。その結果、**一度目は開かず、二度目で開く**ため。
        // 押した時点で選択するのは、デスクトップのアプリの一覧で一般的な動作でもある。
        r.onmousedown = (e) => {
            if (e.button !== 0) return;
            if (inNote(document.activeElement)) e.preventDefault();
            const at = r.dataset.path;
            // **`Ctrl`／`⌘` を押しながらの押下は、選択に追加または選択から除外する。** ノートは開かない。
            // 二十件目を選択するたびに二十件目が開くと、選択している意味が無いため。
            if (e.metaKey || e.ctrlKey) { pickToggle(at); return; }
            // `Shift` を押しながらの押下は、起点からここまでを選択する。**一覧に表示されている順**で
            // 数える（並び替えたら、表示されているとおりに選択される）。
            if (e.shiftKey && state.anchor) { pickTo(at); return; }
            // **`⌥` を押しながらの押下で、新しいタブで開く。** `⌘` は
            // 「まとめて選択」に使っているため使わない。同梱先（crmaine）が
            // 使うキー（`⌘W`・`⌘＋数字`・`⌃Tab`）は、amber では使わない。
            if (e.altKey) { if (state.picked.size) unpickAll(); openNote(at, { tab: true }); return; }
            // 通常の押下は、これまでどおり開く。**選択は解除する。**
            // 選択したままにすると、次に押下した「ゴミ箱へ」が選択中の二十件に適用されるため。
            if (state.picked.size) unpickAll();
            state.anchor = at;
            openNote(at);
        };
        // 右クリックでも、⋯ と同じメニューを表示する。**ノートを開いてから表示する。** 開いていない
        // ノートに「削除」を表示すると、どのノートが削除されるのか画面に表示されないため。
        r.oncontextmenu = async (e) => {
            e.preventDefault();
            const at = r.dataset.path;
            // **選択している行を右クリックしたら、選択したノートのメニューを表示する。** ノートは開かない。
            // 開くと選択が解除されて、表示したかったメニューが表示できなくなるため。
            if (state.picked.has(at)) { pickedMenu({ x: e.clientX, y: e.clientY }); return; }
            if (state.picked.size) unpickAll();
            // **「新しいタブで開く」は、ノートを開く前に表示する。** 開いてしまうと、
            // いまのタブが差し替わったあとで「新しいタブ」を押下することになるため。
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

/// 一覧の行の無い場所を右クリックしたときのメニュー。**行の上ではない**ので、ノートではなく
/// 「この一覧」に対する操作を表示する。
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

/// 左の列の行の無い場所を右クリックしたときのメニュー。行き先の上ではないので、「この列」に対する操作を表示する。
el('rail').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.dest, .plus')) return;  // 行き先の上は `railMenu` が処理する
    e.preventDefault();
    popMenu([
        { name: '新しいフォルダ', run: () => cmdMkBook() },
        { name: '新しいブックマークグループ', run: () => newShelf('') },
        { name: '左の列を折りたたむ', key: '⌘/', sep: true, run: toggleRail },
    ], { x: e.clientX, y: e.clientY });
});

/// 上部のバーのタイトルを右クリックしたときのメニュー。**一覧の行を右クリックしたときと同じメニュー**を表示する（依頼 612）。
///
/// 同じノートを右クリックしているのに、クリックした場所によって表示されるメニューが変わらないようにするため。
/// メニューの項目はコマンドの表にあるので、ここは `openMenu` を呼ぶだけでよい。
el('title').addEventListener('contextmenu', (e) => {
    if (!state.open) return;
    e.preventDefault();
    openMenu({ x: e.clientX, y: e.clientY });
});

/// Web ページから、新しいノートを一つ作成する。
/// **一つの Web ページを、一つのノートにする**（依頼 421・乙）。
///
/// 甲（ブラウザで選択してコピーし、貼り付ける）が「必要な部分だけ」を取り込むのに対して、
/// この機能はページ全体を取り込む。あとで読むためにページ全体を保存しておきたい場合に使う。
///
/// **本文と思われる部分だけを取り込む。** ページにはメニューも広告もフッターもあるので、
/// `article` があればそれを、無ければ**最も文字の多い要素**を取り込む。
/// 完全ではないが、すべて貼り付けるよりは読みやすい（不要な行は削除すればよい）。
async function cmdClip() {
    // クリップボードに URL があれば、最初から入力欄に入れておく。URL は入力するものではなく、
    // たいていコピー済みであるため。
    let seed = '';
    try {
        const t = (await navigator.clipboard.readText()).trim();
        if (/^https?:\/\//i.test(t)) seed = t;
    } catch { /* 読めなくても、利用者が入力すればよい */ }
    const url = await askText('Web からインポート', seed, 'ページの URL を貼ってください');
    if (url === null || !url.trim()) return;
    // **`https://` を省略した URL も受け付ける。** 補う処理は core が行う（`weburl`）。
    // iPhone 版と予定表の URL（`icsurl`）と同じ決まりにするため、画面の側では判断しない。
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
    // **出典は本文の最後に、文字として書く。** front matter に `source:` を追加する方法は
    // 採らない。amber の都合をノートに書かないため。この一行なら、
    // メモ帳で開いた人にもそのまま読める。
    const from = (() => {
        try { return new URL(got.url).host + new URL(got.url).pathname; } catch { return got.url; }
    })();
    // **端末のタイムゾーンでの今日の日付を使う。** `toISOString()` は協定世界時なので、日本の
    // 朝に取り込むと前日の日付が入り、front matter の `created`（core が
    // 端末の日付で入れる）と一日ずれるため。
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
        // front matter の後ろに一行空ける。新しいノートはその形で作成されるので、
        // ここで詰めると、取り込んだだけのノートが**同期先で差分**になるため
        // （`readSourceEdit` と同じ理由）。
        editor.setValue(state.head ? '\n' + body : body);
        loading = false;
        state.dirty = true;
        await save();
        await drawRead();
    } catch (e) {
        say('作れません: ' + why(e));
    }
}

/// **テンプレートを置くフォルダの名前。**
///
/// 固定の名前とし、設定にしない。設定にすると「どこに置けばテンプレートになるか」
/// が人によって異なり、サンプルのノートにも書けないため（読んだ人の amber では異なる
/// 名前かもしれない）。**通常のフォルダ**なので、中のノートは一覧にも
/// 通常どおり表示され、開いて修正できる。テンプレートのための新しい仕組みは作らない。
const TEMPLATES = 'テンプレート';

/// テンプレートから新しいノートを作成する（依頼 417）。
///
/// **コピーする仕組みは「複製」と同じ**（core の `duplicate`）で、コピー先だけが
/// 異なる。別の処理にすると、`created` を今日にする処理を片方だけ修正したときに、
/// 二つの作成方法が食い違うため。
///
/// 作成したノートは**いま表示しているフォルダ**へ置く（「新しいノート」と同じ）。
/// どこに作成されたか分からない状態が、利用者にとって最も困るため。
/// 次の関数は、そのフォルダが「テンプレート」の中にあるかを返す（どの保存ディレクトリのものでも）。
const inTemplates = (dir) => relOf(dir) === TEMPLATES || relOf(dir).startsWith(TEMPLATES + '/');

async function cmdTemplate() {
    const rows = state.notes.filter((n) => inTemplates(n.book));
    if (!rows.length) {
        // **テンプレートが無い場合は、その場で作成できるようにする**（依頼 506）。
        // 画面下の通知に一言表示するだけでは、見逃すと「押下しても何も起きない」ように見えるため。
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
    // **テンプレートのフォルダを表示しているときは、保存ディレクトリの直下に作成する。** そこに作成すると
    // テンプレートが増えていくだけで、書いたノートが通常のフォルダに表示されないため。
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

/// **このノートをテンプレートにする**（依頼 506）。「テンプレート」フォルダへコピーする。
/// 元のノートはそのまま残す（コピーしたものがテンプレートになる）。
async function cmdToTemplate() {
    if (!state.open || state.guest) return;
    if (state.dirty) await save();
    try {
        // コピー先は、**そのノートの保存ディレクトリ**の「テンプレート」フォルダとする。
        const r = await ask('copy', { path: state.open.path, dir: rootOf(state.open.path) + '/' + TEMPLATES });
        await reload({ quiet: true });
        say('「' + (state.open.title || 'このノート') + '」を「' + TEMPLATES + '」にコピーしました。次から「テンプレートから新しいノート」に表示されます');
        return r.path;
    } catch (e) {
        say('コピーできません: ' + why(e));
        return null;
    }
}

/// 同じ内容のノートをもう一つ作成する（依頼 412）。
///
/// **先に保存する。** 入力した文字がまだファイルに無いうちにコピーすると、コピーは
/// 画面に表示されている内容と異なるものになるため。「複製したのに古い」状態は、
/// 原因が画面のどこにも表示されない。
///
/// コピーしたほうを開く。押下した人がこれから編集するのはコピーしたほうで、元の
/// ノートが表示されたままだと「複製できたのか」が分からないため（一覧の同じタイトルが二つに
/// 増えただけに見える）。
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

/// いま一覧に表示されている順にノートを返す。**選択の範囲は、表示されているとおりにする。**
/// `drawList` と同じ並べ方を使う（ブックマークを上の別の見出しに表示するところまで同じ）。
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

/// 起点からここまでを、まとめて選択する。**選択に追加するだけで、解除はしない。** 続けて
/// 二回 Shift を押しながら押下した人が、一回目に選択した分を失わないようにするため。
function pickTo(at) {
    const rows = shownNotes().map((n) => n.path);
    const a = rows.indexOf(state.anchor);
    const b = rows.indexOf(at);
    if (a < 0 || b < 0) { pickToggle(at); return; }
    for (const p of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) state.picked.add(p);
    drawList();
}

function pickAll() {
    // **絞り込んでいる場合は、絞り込んだ分だけを選択する。** 表示されていないノートまで
    // 選択すると、次に押下した「ゴミ箱へ」が表示されていないノートにも適用されるため。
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

/// 選択したノートの行を返す（一覧に無いものは除く。amber の外で削除されていることがあるため）。
function pickedNotes() {
    return state.notes.filter((n) => state.picked.has(n.path));
}

/// 選択したノートに対する操作のメニュー。**「まとめて ▾」と、選択した行の右クリックで同じメニューを表示する。**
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

/// 選択したノートを一件ずつ書き換える。**一件が失敗しても、残りの処理は続ける。**
/// 二十件のうち三件目で止まると、どこまで処理が済んだのかが分からないため。
///
/// `change(note, text)` が新しい本文を返す。**同じ本文を返した場合は書き込まない。**
/// 同期しているフォルダで、内容の変わらないファイルの更新時刻だけが変わると、
/// 同期先からは「相手が書き換えた」ように見えるため。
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

/// 結果を件数で表示する。**「済みました」だけにしない。** 何件に適用され、何件は
/// もともとその状態だったのかは、押下した人が知りたい情報そのものであるため。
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
        // **既にタグが付いているノートは変更しない。** 書き換えないので、更新時刻も変わらない。
        if (now.includes(tag)) return null;
        const got = await ask('settags', { text, tags: [...now, tag] });
        return typeof got.text === 'string' ? got.text : null;
    });
    sayMany('に #' + tag + ' を付けました', r, 'もとから付いています');
}

async function manyTagOff() {
    const notes = pickedNotes();
    // **選択したノートに実際に付いているタグだけを、件数付きで表示する。**
    //
    // タグを入力させると、選択した二十件のうち十二件にしか無いタグを外したとき
    // 「残りの八件で何が起きたのか」が分からないため。一覧から選択させれば、
    // 付いていないタグは選択できない。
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
    // **選択はパスで記録している。** 移動するとパスが変わるので、新しいパスに付け替える。
    // 付け替えないと、移動した直後に選択が空になるため。
    state.picked = now;
    await reload({ quiet: true });
    if (state.open) await openNote(state.open.path, { quiet: true });
    drawList();
    say(moved + ' 件を' + dirWords(dir) + '移しました'
        + (failed ? '／' + failed + ' 件は移せませんでした' : ''));
}

/// まとめてゴミ箱へ入れる。**確認は一度だけとする。**
///
/// 一件ずつの `cmdDelete` を二十回実行すると、確認が二十回表示されるため。ゴミ箱の
/// 無い保存場所（会社の OneDrive）では、ゴミ箱へ入れられなかったあとにもう一度確認するので、四十回に
/// なる。件数を表示して一度だけ確認し、そのあとは確認せずに進める。
async function manyDelete() {
    const notes = pickedNotes();
    if (!notes.length) return;
    const knew = noBin();
    const head = notes.length + ' 件を';
    if (!await askYes(knew
        ? head + '消しますか（ここには' + BIN + 'が無いので、戻せません）'
        : head + BIN + 'へ入れますか')) return;
    let binned = 0;
    let erased = 0;
    let failed = 0;
    let asked = knew;
    for (const note of notes) {
        const got = await toBin(note.path);
        if (got === true) { binned++; if (noBin()) markNoBin(false); continue; }
        // ゴミ箱へ入れられなかった。**ゴミ箱が無いことがここで初めて分かったときだけ、もう一度確認する。**
        markNoBin(true);
        if (!asked) {
            asked = true;
            const go = await askYes(BIN + 'へ入れられませんでした'
                + (got && got.why ? '（' + got.why + '）' : '')
                + '。残りをこのまま消しますか。もう戻せません');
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
    // **競合で作られたコピーは、一覧から除かずにラベルを付ける。** 一覧から除くと、内容を取り出す方法が
    // 無くなるため。一覧に並べたうえで、競合のコピーであることを表示する。
    const clash = n.clash
        ? '<span class="clashmark" title="クラウドが作ったコピーです">競合</span>'
        : '';
    // **共有中のノートは、書く前に分かるようにする。** グループが読むノートに、
    // 利用者が知らずに書かないようにするため。マークはタイトルの隣に表示する（開いてからでは遅いため）。
    const shared = n.shared && state.dest.kind !== 'share'
        ? '<span class="sharemark" title="グループと分けているフォルダの中です">共有</span>'
        : '';
    const tags = (n.tags || []).slice(0, 3)
        .map((t) => '<span class="tag">' + escapeHtml(t) + '</span>').join('');
    // チェックボックスのあるノートは、いくつ完了したかを表示する。**数えるだけで、
    // 新しい項目は作らない。** 進み具合は既にノートの中に書いてあるため。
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

/// 更新日時を読みやすい表記にする。**今日と昨日は日付にしない。** 利用者が見て分かるのは
/// 「さっき書いた」であって「09-05」ではないため。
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

/// 左の列を畳む。
let railOff = false;
function toggleRail() {
    railOff = !railOff;
    document.body.classList.toggle('norail', railOff);
    window.amber.remember({ railOff });
    if (editor) setTimeout(() => editor.layout(), 0);
}

/// ノートの一覧（二列目）を畳む。
///
/// **三列目だけを表示する「ノートだけ」の操作は作らない。** 二列とも畳めば同じ表示になり、
/// `F12`（ノートだけを大きく表示する）も既にあるため。同じ表示になる操作を三つ
/// 持つと、どの操作で畳んだのかによって戻し方が異なる画面になる。
let listOff = false;
function toggleList() {
    listOff = !listOff;
    document.body.classList.toggle('nolist', listOff);
    window.amber.remember({ listOff });
    if (editor) setTimeout(() => editor.layout(), 0);
}

/// 表示したノートの履歴。
///
/// **開いた順に積む。** 一覧の並び順ではない。「さっき表示していたノート」は、
/// 一覧の並び順の隣ではなく、開いた順の隣にあるため。
const trail = [];
let trailAt = -1;
function trailPush(path) {
    if (trail[trailAt] === path) return;
    trail.splice(trailAt + 1);
    trail.push(path);
    trailAt = trail.length - 1;
}
// 「前へ／次へ」の操作（`walk`）は作らない（本人「要らない」）。履歴（`trail`）は、
// 開き直しの `walking` の目印のために残している。
