'use strict';
// カレンダー：予定・月と週と日の表・チーム・グループ・不在・通知。

// カレンダー（依頼 453）

/// 表示している月と、選択している日。カレンダーを閉じても値を残し、今月へ戻さない。
/// 先の月の予定を確認している利用者が、開き直すたびに同じ月を探さずに済むようにするため。
let calMonth = null;
let calDay = null;
/// 表示の種類（`month` / `week` / `day`）。値は保存するが、カレンダーを開いたときは月の表示にする（依頼 468・744）。
let calView = 'month';
/// 並べて表示の設定（依頼 471・527）。値は保存し、日と週の表示のときだけ適用する。
/// 月の表を人ごとに分けると、一人分のセルが文字より小さくなるためである。
let calGroup = false;
/// グループカレンダー（依頼 525）。`{ id, name }` か null。`amber.json` の `group` に保存する。
/// `calendar.app.created` の権限では予定表の一覧を読めず、名前から id を探し直せないためである。
let groupCal = null;
/// 表示している予定（依頼 529）。`'me'`（自分だけ）／`'group'`／`'both'`。初期設定は両方である。
/// グループカレンダーが無い場合は、絞り込む対象が無いため、絞り込みのボタンも表示しない。
let calSide = 'both';
/// 見つけたグループカレンダーを使うかどうかを、一度確認したか（依頼 538）。
/// 断った利用者に、カレンダーを開くたびに確認しないために保存する。
let groupAsked = false;
/// グループカレンダーを作成するときの名前。Google カレンダー・端末のカレンダー・グループ全員の画面に表示される。
const GROUP_NAME = 'ambər グループ';
/// 並べて表示で非表示にした段のキー（依頼 473）。値は保存する。
/// 人数が多いと、見たい人の段を探しにくいためである。
let calHide = [];
/// 土日を表示するか。設定で変更でき、初期設定では表示する（本人が決めた）。
let calWeekend = true;
/// Mac の予定表の予定に付ける色（依頼 498）。空の場合は、CSS で決めた淡い緑を使う。
let calHereColor = '';
/// 段ごとの色（段のキー → 色）。決めていない段には、並んだ順に `LANE_COLORS` の色を割り当てる。
let calColors = {};

/// 利用者が選択できる8色と、画面に表示する名前（依頼 540）。明るい背景でも暗い背景でも読める濃さにする。
/// 青は、amber で編集できないほかの予定表（`away`）の予定だけに使うため、一覧に入れない。
const CAL_COLORS = [
    ['#e0669c', 'ローズ'], ['#d9a400', 'アンバー'], ['#2f8a52', 'リーフ'],
    ['#8e5cb3', 'バイオレット'], ['#1fa3a3', 'シアン'], ['#c0392b', 'カーマイン'],
    ['#7a5c3a', 'セピア'], ['#5a6b7f', 'スレート'],
];
const colorName = (hex) => (CAL_COLORS.find(([h]) => h === hex) || [])[1] || hex;
/// 色の名前から、色のコードを返す（依頼 702）。一覧に無い名前の場合は空を返す。
/// 意図しない色ではなく、通常の色で表示するためである。
const colorHex = (name) => (CAL_COLORS.find(([, n]) => n === name) || [])[0] || '';
/// 利用者が選んだ、予定表ごとの色（依頼 711）。`予定表の名前 → #rrggbb`。
/// 一覧に無い予定表には、Mac の予定表に設定されている色を使う。
let calShelfColors = {};
/// Mac の予定表に設定されている色（`予定表の名前 → #rrggbb`）。補助プログラム `amber-cal` から読む。
let osShelfColors = {};

/// Mac の予定表の色を読み込む（依頼 711）。読み込み済みの場合は、`force` を渡したときだけ読み直す。
/// 月を移動するたびに読むと、`amber-cal` の呼び出しが予定と色の2回に増えるためである。
async function refreshShelfColors(force) {
    if (!hereOn) { osShelfColors = {}; return; }
    if (!force && Object.keys(osShelfColors).length) return;
    try {
        const got = await window.amber.cal(['calendars']);
        const out = {};
        for (const r of (got && got.shelves) || []) {
            if (r && r.title && r.color) out[r.title] = r.color;
        }
        osShelfColors = out;
    } catch { /* 色を読めなくても、予定そのものは表示する */ }
}

/// 予定表の表示色を返す（`#rrggbb`。決まらない場合は空）。
/// 利用者が選んだ色を、Mac の予定表の色より優先する。
function shelfHex(title) {
    if (!title) return '';
    return calShelfColors[title] || osShelfColors[title] || '';
}

/// 予定の表示色を core（`caltint`）に問い合わせ、予定の `paint` と `paintHex` に入れる（依頼 711）。
/// 通信の回数を減らすため、色・予定表の色・種類が同じ予定には、1回目の結果を使う。
async function paintAll(slots) {
    await refreshShelfColors();
    const seen = new Map();
    for (const s of slots) {
        const shelf = s.kind === 'here' ? shelfHex(s.from || '') : '';
        const key = [s.color || '', shelf, s.kind].join('\u0001');
        if (seen.has(key)) { Object.assign(s, seen.get(key)); continue; }
        try {
            const got = await window.amber.call('caltint', {
                color: s.color || '', shelf,
                away: s.kind === 'away', here: s.kind === 'here', plan: s.kind !== 'note',
            });
            const paint = { paint: (got && got.from) || '', paintHex: (got && got.hex) || '' };
            seen.set(key, paint);
            Object.assign(s, paint);
        } catch { /* 色が決まらなくても、予定そのものは表示する */ }
    }
}

/// `paint` に従って、予定の色の style を返す（依頼 702・711）。青と自分の色は、CSS が配色ごとに決めるため空を返す。
/// `paint` が空の場合（core に問い合わせられなかった場合）は、予定に書いてある色を使う。
function evPaint(s) {
    if (s.paint === 'event' || s.paint === 'shelf') {
        return s.paintHex ? ' style="color:' + escapeAttr(s.paintHex) + '"' : '';
    }
    if (s.paint) return '';
    const hex = colorHex(s.color || '');
    return hex ? ' style="color:' + escapeAttr(hex) + '"' : '';
}
/// 段やタグに自動で割り当てる5色（依頼 540）。並んだ順に割り当て、6人目からは先頭の色に戻る。
const LANE_COLORS = ['#e0669c', '#d9a400', '#2f8a52', '#8e5cb3', '#1fa3a3'];
/// 段の色を返す。利用者が決めた色が無い場合は、並んだ順（`n`）で5色を割り当てる。
function laneColor(key, n) {
    if (calColors[key]) return calColors[key];
    return LANE_COLORS[(Number(n) || 0) % LANE_COLORS.length];
}
function paintHereColor() {
    if (calHereColor) document.documentElement.style.setProperty('--cal-here', calHereColor);
    else document.documentElement.style.removeProperty('--cal-here');
}

/// 誰の用事かを示すタグ（依頼 539）と予定の色を、予定のメモ欄（`notes`）からまとめて読む。
/// 読み方は core（`caltag`）が決める。通信の回数を減らすため、全件を1回で問い合わせる。
async function readCalTags(slots) {
    // 対象は、グループの予定と Mac の予定表の予定である（依頼 702）。色は自分だけの予定にも付くためである。
    // ほかの予定表（`away`）のメモ欄は読まない。
    const want = slots.filter((s) => s.notes && (inGroup(s) || s.kind === 'here'));
    if (!want.length) return;
    try {
        const got = await window.amber.call('caltag', { notes: want.map((s) => s.notes) });
        const each = (got && got.each) || [];
        want.forEach((s, i) => {
            if (inGroup(s)) s.tags = (each[i] && each[i].tags) || [];
            s.color = (each[i] && each[i].color) || '';
        });
    } catch { /* タグを読めなくても、予定そのものは表示する */ }
}

/// 予定のラベルに付ける CSS のクラスを返す（依頼 561・471）。仮の予定（`tentative`）は点線の枠で表示し、
/// 内容が公開されていない予定（`shut`）は縞模様で表示する。
const evMark = (s) => (s.shut ? ' shut' : '') + (s.show === 'tentative' ? ' soft' : '');

/// 画面に表示した予定の一覧。ラベルの `data-ev` に一覧の番号を書き、押下されたラベルから予定を取得する（依頼 574）。
/// 参照のみの予定にはノートのパスが無く、`data-at` では予定を特定できないためである。
let calMarks = [];
const evId = (s) => ' data-ev="' + (calMarks.push(s) - 1) + '"';
const evOf = (el) => (el && el.dataset.ev ? calMarks[Number(el.dataset.ev)] : null);

/// タグの色を返す（依頼 539）。利用者が決めた色は `calColors` に保存し、同期はしない。
/// 色を決めていないタグには、設定を開かなくても色分けされるように、5色を順に割り当てる。
const tagKey = (t) => 'tag:' + t;
let tagOrder = [];
function tagColor(t) {
    const key = tagKey(t);
    if (calColors[key]) return calColors[key];
    if (!tagOrder.includes(t)) tagOrder.push(t);
    return LANE_COLORS[tagOrder.indexOf(t) % LANE_COLORS.length];
}

/// 段の並び順（依頼 562）。段のキーの一覧で、一覧に無い段は `crowdLanes` の初期の並びで後ろに続く。
let calOrder = [];

/// 段に利用者が付けた表示名（依頼 563）。キーは、名前が変わっても同じ人を指すメールアドレスを使う。
/// チームの CSV が、本人の予定表の名前を「予定表」と書き出す場合があるためである。
let calNames = {};
const laneName = (key, was) => calNames[key] || was;

/// 「自分」として指定した段のキー（依頼 562）。日・週・月の表示には、チームの予定のうち指定した人の分だけを表示する。
/// 空の場合は、チームの予定を日・週・月に表示しない。「並べて表示」は常に全員を表示する。
let calMe = '';

/// 使ったことのあるタグの一覧（依頼 544）。予定から読み取ったタグと、利用者が追加したタグの両方を持つ。
/// 予定を登録するたびに名前を入力させず、一覧から選択できるようにするためである。
let tagsKnown = [];
const tagsSeen = () => {
    const out = tagsKnown.slice();
    for (const s of calSlots) for (const t of s.tags || []) if (!out.includes(t)) out.push(t);
    return out;
};
function rememberTag(t) {
    if (!tagsKnown.includes(t)) tagsKnown.push(t);
    window.amber.remember({ tagsKnown });
}

/// タグの色を、予定の1行に付ける style を返す（依頼 539）。タグが無い場合は、取得元ごとの色のままにする。
/// 二人以上の用事は、一人の用事に見えないように、左端の色を人数分に分ける。
function tagPaint(s) {
    const tags = (s.tags || []).filter(Boolean);
    if (!tags.length) return '';
    const colors = tags.map(tagColor);
    if (colors.length === 1) return ' style="--c:' + escapeAttr(colors[0]) + '"';
    const step = 100 / colors.length;
    const bands = colors
        .map((c, i) => escapeAttr(c) + ' ' + (i * step) + '% ' + ((i + 1) * step) + '%')
        .join(',');
    return ' style="--c:' + escapeAttr(colors[0])
        + ';--bands:linear-gradient(' + bands + ')"';
}

/// 予定がグループカレンダーのものかを、予定表の名前で判定する（依頼 529）。
/// EventKit が返すのは端末側の予定表の名前で、Google のカレンダーの id ではないためである。
function inGroup(s) {
    return !!groupCal && s.kind === 'here' && s.from === groupCal.name;
}

/// 日・週・月に表示する予定を返す。非表示にした人の予定を除き、「自分だけ」と「グループ」の絞り込みを適用する。
/// ノートの予定は「自分だけ」の予定として扱う。
function calShown() {
    return calSlots.filter((s) => {
        if (s.kind !== 'note' && calHide.includes(whoOf(s).key)) return false;
        // チームの予定は、「自分」に指定した人の分だけを表示する（依頼 562・566）。指定が無い場合は表示しない。
        // 他人の予定を、自分の予定と読み間違えることを防ぐためである。
        if (s.kind === 'team' && whoOf(s).key !== calMe) return false;
        if (!groupCal || calSide === 'both') return true;
        return calSide === 'group' ? inGroup(s) : !inGroup(s);
    });
}
/// 表示する日だけを返す（土日を隠す設定なら平日だけ）。
function calDaysOf(days) {
    return calWeekend ? days : days.filter((d) => (new Date(d + 'T00:00:00').getDay() + 6) % 7 < 5);
}
/// 表示している期間に含まれる月の予定（core の `month` が返した値に、予定表とチームの予定を足したもの）。
let calSlots = [];
/// カレンダーを表示しているか（依頼 478）。カレンダーは、ダイアログではなくノートと同じ場所に表示する。
/// ノートと同じ幅で表示でき、全画面（F12）も使えるためである。
let calOn = false;

/// カレンダーを開く。ノートの領域の上に重ねて表示し、ノートの表示の設定（表示／コード）は変更しない。
async function cmdCalendar() {
    if (!state.root) { say('保存場所がありません'); return; }
    calOn = true;
    // 開いたときは、前回の表示の種類にかかわらず月の表示にする（依頼 697・744）。
    // 開く目的の多くは、今月の予定の確認のためである。
    calView = 'month';
    if (!calMonth) {
        const now = new Date();
        calMonth = { y: now.getFullYear(), m: now.getMonth() + 1 };
        calDay = ymd(now.getFullYear(), now.getMonth(), now.getDate());
    }
    applyView();
    // 左の列の選択を、表示している画面に合わせる（依頼 477）。
    drawRail();
    await hereAsk();
    // 招待された側のために、グループカレンダーを一度だけ探す（依頼 538）。
    // 予定表の許可を確認する前に探すと、起動後に初めて開いたときに見つからないためである。
    findGroupCal().catch(() => { /* 見つからなくても、カレンダーを開く処理は止めない */ });
    // チームの予定表のファイルを、最初に開いたときだけ読む（依頼 476）。
    // 読み直すのは、「更新」を押下したときと、毎時10分である。
    if (teamFile && !teamPlans) { await teamLoad(); teamClock(); }
    await drawCal();
}

/// 表示している範囲に含まれる月の一覧を返す。
/// 月をまたぐ週では、両方の月の予定を読まないと、片方の月の日が空白で表示されるためである。
function calMonths() {
    if (calView === 'month') return [{ y: calMonth.y, m: calMonth.m }];
    const want = new Map();
    const add = (day) => {
        const y = Number(day.slice(0, 4));
        const m = Number(day.slice(5, 7));
        want.set(y * 100 + m, { y, m });
    };
    if (calView === 'day') add(calDay);
    else for (const d of weekOf(calDay)) add(d);
    return [...want.values()];
}

/// カレンダーを閉じて、ノートに戻る。カレンダーを閉じる処理は `calShut` だけで行う。
function calShut() {
    calOn = false;
    applyView();
    drawRail();
    // タブのバーを再表示する（依頼 554）。`applyView` が、カレンダーの表示中にタブのバーを隠すためである。
    drawStrip();
}

async function drawCal() {
    const box = el('cal');
    await calCollect();
    calButtons(box);
    const grouped = calGroup && calView !== 'month';
    calLabels(box, grouped);
    box.querySelector('.month').hidden = calView !== 'month';
    box.querySelector('.hours').hidden = calView === 'month' || grouped;
    box.querySelector('.crowd').hidden = !grouped;
    if (grouped) { drawCrowd(); return; }
    if (calView !== 'month') { drawHours(); return; }
    drawMonth(box);
}

/// 表示する月の予定を集めて calSlots に入れ、タグと表示色を読み、日と時刻の順に並べる。
async function calCollect() {
    calMarks = [];
    calSlots = [];
    awaySlots = [];
    let bad = '';
    // チームの CSV を読んでいる場合は、CSV の予定だけを表示する（依頼 734）。
    // ノート・Mac の予定表・ほかの予定表の予定は、どの表示形式でも集めない。
    const csvOnly = !!teamFile;
    for (const { y, m } of calMonths()) {
        if (csvOnly) { calSlots = calSlots.concat(teamFor(y, m)); continue; }
        // 保存ディレクトリごとに core へ問い合わせて足す（依頼 511）。どの保存ディレクトリに
        // 置いたノートも、同じ表に表示するため。
        for (const p of state.places) {
            if (state.placeTrouble[p.dir]) continue;
            try {
                const got = await window.amber.call('month', { path: p.dir, year: y, month: m });
                calSlots = calSlots.concat(got.days || []);
            } catch (e) {
                bad = why(e);
            }
        }
        // Mac の予定表と、ほかの予定表の予定を足す。読めない予定表があっても、残りの予定は表示する。
        calSlots = calSlots.concat(await hereFor(y, m));
        const far = await awayFor(y, m);
        awaySlots = awaySlots.concat(far);
        calSlots = calSlots.concat(far, teamFor(y, m));
    }
    if (bad) say('カレンダーを読めません: ' + bad);
    // 誰の用事かのタグを、まとめて読む（依頼 539）。
    await readCalTags(calSlots);
    // 予定の表示色を決める（依頼 711）。表示するたびに core へ問い合わせないよう、読み込むときに1回だけ行う。
    // 予定に書いてある色（`s.color`）を使うため、`readCalTags` の後に実行する。
    await paintAll(calSlots);
    calSlots = calSlots.sort((a, b) =>
        a.day.localeCompare(b.day)
        || (a.at ? 0 : 1) - (b.at ? 0 : 1)
        || String(a.at).localeCompare(String(b.at))
        || a.title.localeCompare(b.title));
}

/// カレンダーの上部のボタン（表示形式・絞り込み・グループ）の強調と文字を、今の状態に合わせる。
function calButtons(box) {
    // 絞り込みのボタン（自分だけ／グループ／両方・依頼 528・529）は、グループカレンダーがある場合だけ表示する。
    const side = box.querySelector('.seg.side');
    if (side) {
        side.hidden = !groupCal;
        for (const b of side.querySelectorAll('button')) {
            b.classList.toggle('on', b.dataset.side === calSide);
        }
    }
    const showing = calGroup && calView !== 'month' ? 'crowd' : calView;
    // 表示中の形式のボタンだけを強調する（依頼 528）。`.side`（絞り込みのボタン）は対象から除く。
    // `data-view` が無いボタンを含めると、直前に付けた絞り込みの強調が外れるためである。
    for (const b of box.querySelectorAll('.seg:not(.side) button')) {
        b.classList.toggle('on', b.dataset.view === showing);
    }
    // グループカレンダーのボタン。グループが無い場合は「グループを作る」、ある場合は「招待」を表示する。
    const gb = box.querySelector('.groupbtn');
    if (gb) {
        // 「招待」は、グループの予定を表示していて、amber が Google 側の id を持つ場合だけ表示する。
        // 会社向けのビルドでは、外部のサービスで予定を共有しないため、常に表示しない（依頼 602）。
        gb.hidden = OFFICE || (!!groupCal && (calSide !== 'group' || !groupCal.id));
        // アイコンは、左の列の「共有」と同じ二人の形にする（依頼 288）。同じ機能に同じ形を使うためである。
        gb.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">'
            + '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"'
            + ' stroke-linejoin="round">' + RAIL_MARKS.share + '</g></svg>'
            + '<span>' + (groupCal ? '招待' : 'グループを作る') + '</span>';
        gb.title = groupCal
            ? '「' + groupCal.name + '」に人を招待します'
            : '一緒に使う人と予定を共有するためのカレンダーを作ります';
    }
}

/// 「人を選ぶ」・月の名前・予定が無いときの文・チームの予定表の時点を、今の状態に合わせる。
function calLabels(box, grouped) {
    // 「人を選ぶ」は、並べて表示しているときだけ表示する。
    const pick = box.querySelector('.whobtn');
    pick.hidden = !grouped;
    if (grouped) {
        const all = crowdLanes(calView === 'day' ? [calDay] : weekOf(calDay), true).length;
        const on = Math.max(0, all - calHide.length);
        pick.textContent = calHide.length ? '人を選ぶ（' + on + '/' + all + '）' : '人を選ぶ';
    }

    box.querySelector('.mo').textContent = calTitle();
    // 予定が無い場合だけ、表の中央に文言を表示する（依頼 528）。
    // 予定が無いのか、予定を読めていないのかを、利用者が区別できるようにするためである。
    const plans = calShown().filter((s) => s.kind !== 'note').length;
    const none = box.querySelector('.calnone');
    if (none) {
        none.hidden = plans > 0 || grouped;
        // チームの予定表を読めていて「自分」の指定が無い場合は、設定の方法を表示する（依頼 574）。
        // 指定が無いと、日・週・月にチームの予定が1件も表示されないためである。
        none.textContent = !calMe && teamPeople.length
            ? '自分を設定すると、ここに自分の予定が表示されます（「並べて」で名前を右クリック →「自分はこの人」を選択）'
            : '予定はありません';
    }
    // チームの予定表がいつ時点のものかを表示する。CSV は定期的に置き換わり、内容が最新とは限らないためである。
    // 押下すると、別のファイルの選択と、読み込みの中止を選べる（`cmdTeamHere`）。
    const at = box.querySelector('.teamat');
    at.hidden = !teamFile;
    at.textContent = teamBad ? 'チームは読めません'
        : teamAt ? 'チームは ' + teamAt + ' 時点' : 'チームの予定表';
    at.classList.toggle('bad', !!teamBad);
    at.title = teamBad
        ? teamBad + '（' + shortPath(teamFile) + '）'
        : shortPath(teamFile) + '（押下すると、別のファイルへの変更か、読み込みの停止を選択できます）';
    box.querySelector('.teamnow').hidden = !teamFile;
}

/// 月の表を描く。
function drawMonth(box) {
    // 週は月曜始まりにする。`lead` は、月の1日より前に置く空のセルの数である。
    const first = new Date(calMonth.y, calMonth.m - 1, 1);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(calMonth.y, calMonth.m, 0).getDate();
    const today = ymd(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    const cells = [];
    for (let i = 0; i < lead; i += 1) cells.push(null);
    for (let d = 1; d <= days; d += 1) cells.push(ymd(calMonth.y, calMonth.m - 1, d));
    while (cells.length % 7) cells.push(null);
    // 土日を隠す設定なら、7日のうち5日（月〜金）だけを並べる。
    const wide = calWeekend ? 7 : 5;
    const shownCells = calWeekend ? cells : cells.filter((_, i) => i % 7 < 5);
    box.querySelector('.dow').style.gridTemplateColumns = 'repeat(' + wide + ',1fr)';
    box.querySelector('.days').style.gridTemplateColumns = 'repeat(' + wide + ',1fr)';
    for (const i of box.querySelectorAll('.dow .sat, .dow .sun')) i.hidden = !calWeekend;
    const visible = calShown();

    box.querySelector('.days').innerHTML = shownCells.map((day) => {
        if (!day) return '<div class="d dim"></div>';
        const mine = visible.filter((s) => s.day === day);
        const plans = mine.filter((s) => s.kind !== 'note');
        const shown = new Set(plans.map((s) => s.path));
        // 予定を先に、ノートを後に並べる。1日に表示できるのは3件までで、予定を優先して残すためである。
        // 予定として表示しているノートは、重ねて表示しない。
        const sorted = plans.concat(
            mine.filter((s) => s.kind === 'note' && !shown.has(s.path)));
        const chips = sorted.slice(0, 3).map((s) =>
            // グループの予定（`sh`）は背景を塗って表示する（依頼 529）。
            // 文字の色は、誰の用事か（タグ）を示すために使っているためである。
            '<span class="ev ' + s.kind + (inGroup(s) ? ' sh' : ' lo')
            + evMark(s) + '"' + evId(s) + tagPaint(s) + evPaint(s)
            + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '') + '>'
            + (s.at ? escapeHtml(s.at) + ' ' : '') + escapeHtml(s.title) + '</span>').join('');
        const rest = sorted.length > 3 ? '<span class="more">ほか ' + (sorted.length - 3) + '</span>' : '';
        const marks = (day === today ? ' today' : '') + (day === calDay ? ' on' : '');
        return '<div class="d' + marks + '" data-day="' + day + '">'
            + '<div class="n">' + Number(day.slice(8)) + '</div>' + chips + rest + '</div>';
    }).join('');
}

/// カレンダーの上部に表示する見出し。表示形式（月・週・日）によって変わる。
function calTitle() {
    if (calView === 'month') return calMonth.y + '年 ' + calMonth.m + '月';
    if (calView === 'day') return dayName(calDay) + '（' + weekName(calDay) + '）';
    const days = weekOf(calDay);
    return dayName(days[0]) + ' 〜 ' + dayName(days[6]);
}

const weekName = (d) => ['月', '火', '水', '木', '金', '土', '日'][
    (new Date(d + 'T00:00:00').getDay() + 6) % 7];

/// 指定した日を含む週の7日を返す（月曜始まり）。
function weekOf(day) {
    const d = new Date(day + 'T00:00:00');
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const out = [];
    for (let i = 0; i < 7; i += 1) {
        out.push(ymd(d.getFullYear(), d.getMonth(), d.getDate()));
        d.setDate(d.getDate() + 1);
    }
    return out;
}

/// 時刻を分に変換する。読めなければ null を返す。
const mins = (t) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/// 週と日の表で、1時間分の高さ（px）。
const HOUR_PX = 56;   // index.html の 3.5rem と合わせる
/// 週と日の表に表示する時間帯（依頼 562）。初期設定は8時から19時までで、設定で変更できる。
/// 24時間分を表示すると1時間の高さが半分以下になり、30分の予定の件名を読めないためである。
let calFrom = 8;
let calTill = 19;
/// 表示する時間帯に含まれる時間の一覧を返す（目盛りと列の高さに使う）。
const calHours = () => Array.from({ length: Math.max(1, calTill - calFrom) }, (_, i) => calFrom + i);
/// 上端からの位置を返す（分 → px）。時間帯の開始時刻を 0 とする。
const calTop = (m) => ((m - calFrom * 60) / 60) * HOUR_PX;

// 時間が重なる予定を、横に分けて並べる位置を決める（依頼 574）。終了時刻の無い予定は30分として扱う。
// 幅は、重なる予定のグループごとに割る。重ならない時間帯の予定まで細くしないためである。
function hourLayout(timed) {
    const put = timed.map((s) => {
        const from = mins(s.at);
        const till = mins(s.to);
        const to = till !== null && till > from ? till : (from === null ? null : from + 30);
        return { s, from, to };
    }).filter((x) => x.from !== null).sort((a, b) => a.from - b.from || a.to - b.to);
    let group = [];
    let edge = -1;
    const lay = (rows) => {
        const cols = [];
        for (const r of rows) {
            let c = cols.findIndex((end) => end <= r.from);
            if (c < 0) { c = cols.length; cols.push(0); }
            cols[c] = r.to;
            r.col = c;
        }
        for (const r of rows) { r.wide = cols.length; }
    };
    for (const r of put) {
        if (group.length && r.from >= edge) { lay(group); group = []; }
        group.push(r);
        edge = Math.max(edge, r.to);
    }
    if (group.length) lay(group);
    return put;
}

function drawHours() {
    const box = el('cal');
    const days = calView === 'day' ? [calDay] : calDaysOf(weekOf(calDay));
    const today = ymd(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    const calSlotsShown = calShown();

    // 終日の予定の行（曜日の見出しも兼ねる）。
    const ad = box.querySelector('.allday');
    ad.style.gridTemplateColumns = '3rem repeat(' + days.length + ', 1fr)';
    ad.innerHTML = '<div></div>' + days.map((d) => {
        const w = (new Date(d + 'T00:00:00').getDay() + 6) % 7;
        const mark = (w === 5 ? ' sat' : w === 6 ? ' sun' : '') + (d === today ? ' today' : '');
        // 終日の行には予定だけを表示し、日付のあるノートは表示しない。
        const whole = calSlotsShown.filter((s) => s.day === d && !s.at && s.kind !== 'note');
        // 列に日付（`data-day`）を付ける（依頼 754）。終日の予定を登録する `calSpotAt` と、
        // 繰り返しの予定のどの回かを調べる `dayOfEl` が、日付を参照するためである。
        return '<div data-day="' + d + '"><div class="hd' + mark + '">' + weekName(d) + ' '
            + Number(d.slice(8)) + '</div>'
            + whole.map((s) => '<div class="ad ' + s.kind + evMark(s) + '"' + evId(s)
                + evPaint(s)
                + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
                + '>' + escapeHtml(s.title) + '</div>').join('') + '</div>';
    }).join('');

    // 時刻の目盛りと、日ごとの列。
    const cols = box.querySelector('.cols');
    cols.style.gridTemplateColumns = '3rem repeat(' + days.length + ', 1fr)';
    const hours = calHours();
    cols.innerHTML = '<div class="clock">'
        + hours.map((h) => '<div>' + h + '</div>').join('') + '</div>'
        + days.map((d) => {
            const timed = calSlotsShown.filter((s) => s.day === d && s.at);
            const put = hourLayout(timed);
            const blocks = put.map(({ s, from, col, wide }) => {
                const till = mins(s.to);
                const high = Math.max(18, ((till !== null && till > from ? till - from : 30)
                    / 60) * HOUR_PX);
                // 時間帯の外の予定は、上下の端に寄せて表示する。
                // 表示しないと、予定の無い日に見えるためである。
                const top = Math.min(Math.max(calTop(from), 0), (hours.length * HOUR_PX) - high);
                const out = from < calFrom * 60 || from >= calTill * 60 ? ' out' : '';
                // 横の位置と幅（重なっている予定の数だけ細くなる）。
                const w = 100 / wide;
                const side = 'left:calc(' + (col * w) + '% + 2px);width:calc(' + w + '% - 4px);';
                // 高さが足りないラベルは、時刻を省いて件名だけを表示する（依頼 562）。時刻はラベルの位置で分かるためである。
                const tall = high >= 34;
                return '<div class="blk ' + s.kind + evMark(s) + out + (tall ? ' two' : '') + '"' + evId(s)
                    + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
                    + ' title="' + escapeAttr(s.at + ' ' + s.title) + '"'
                    + ' style="' + side + 'top:' + top + 'px;height:' + high + 'px">'
                    + (tall ? '<i>' + escapeHtml(s.at) + '</i>' : '')
                    + '<b>' + escapeHtml(s.title) + '</b></div>';
            }).join('');
            return '<div class="lane" data-day="' + d + '">'
                + hours.map(() => '<div class="hr"></div>').join('') + blocks + '</div>';
        }).join('');

    // いちばん早い予定か、時間帯の開始時刻が見える位置まで、表をスクロールする。
    const early = calSlotsShown
        .filter((s) => days.includes(s.day) && s.at)
        .map((s) => mins(s.at)).filter((n) => n !== null);
    const from = early.length ? Math.min(...early) : calFrom * 60;
    cols.scrollTop = Math.max(0, calTop(from) - HOUR_PX * 0.5);
}

// みんなの予定を、人ごとに並べる（依頼 471）

/// 予定の持ち主を返す（段をまとめるキーと、段に表示する名前）。
/// チームの予定のキーは、同姓や改姓の影響を受けないメールアドレスを使う（`docs/team-csv.ja.md`）。
function whoOf(s) {
    if (s.kind === 'team') {
        const key = 'team:' + (s.mail || s.who);
        return { key, name: laneName(key, s.who || '（名前なし）') };
    }
    if (s.kind === 'away') return { key: 'away:' + (s.from || ''), name: s.from || '外部の予定表' };
    if (s.kind === 'here') return { key: 'here:' + (s.from || ''), name: s.from || 'この端末' };
    return { key: 'me', name: '自分のノート' };
}

/// 並べて表示の段の一覧を返す。`whole` が真の場合は、非表示にした段も含める。
/// 予定の無い人の段も残す。段が無いと、CSV の書き出しの失敗と区別できないためである。
function crowdLanes(days, whole) {
    const lanes = new Map();
    const put = (key, name, kind) => {
        if (!lanes.has(key)) lanes.set(key, { key, name, kind, slots: [] });
        return lanes.get(key);
    };
    // 自分のノートの段を加える。予定が無い場合は、並べ替えの前に削除する。
    put('me', '自分のノート', 'note');
    // 「自分だけ」と「グループ」の絞り込みを適用する（依頼 549）。`calShown` を通らず `calSlots` を直接読むためである。
    // 非表示にした段（`calHide`）は残す。「人を選ぶ」の一覧に表示し、再表示できるようにするためである。
    const mine = calSlots.filter((s) => {
        if (!groupCal || calSide === 'both') return true;
        return calSide === 'group' ? inGroup(s) : !inGroup(s);
    });
    for (const s of mine) {
        if (!days.includes(s.day)) continue;
        if (s.kind === 'note') continue;
        // タグの付いた予定は、予定表の段ではなく、タグの人の段に入れる（依頼 548）。
        // タグが二人以上の場合は、全員の段に入れる。
        const tags = (s.tags || []).filter(Boolean);
        if (tags.length) {
            for (const t of tags) put('tag:' + t, t, 'tag').slots.push(s);
            continue;
        }
        const who = whoOf(s);
        put(who.key, who.name, s.kind).slots.push(s);
    }
    for (const w of teamPeople) {
        const key = 'team:' + (w.mail || w.name);
        put(key, laneName(key, w.name), 'team');
    }
    // 利用者が保存した並び順を優先し、一覧に無い段は `rank` と名前の順で後ろに続ける。
    const fixed = (l) => { const i = calOrder.indexOf(l.key); return i < 0 ? 9999 : i; };
    const rank = (l) => (l.key === 'me' ? 0 : l.kind === 'tag' ? 1
        : l.kind === 'here' ? 2 : l.kind === 'away' ? 3 : 4);
    // 自分のノートの段は、予定が無い場合は表示しない（依頼 549）。
    // チームの段は空でも残すため、`me` だけを指定して削除する（依頼 471）。
    if (!lanes.get('me').slots.length) lanes.delete('me');
    const out = [...lanes.values()].sort((a, b) => fixed(a) - fixed(b)
        || rank(a) - rank(b)
        || a.name.localeCompare(b.name, 'ja'));
    // 非表示にした段を除く。`whole` が真の場合は、人を選ぶ一覧に使うため、全員を返す。
    return whole ? out : out.filter((l) => !calHide.includes(l.key));
}

/// 日の表示での1時間分の横幅。文字を読める幅を確保し、画面に収まらない場合は横にスクロールさせる。
/// 一日を画面の幅に収めると、30分の会議が細くなり、件名を読めないためである。
const CROWD_HOUR = 168;

/// 縦に人、横に時間（週の表示では日付）を並べた表を表示する。
function drawCrowd() {
    const box = el('cal');
    const days = calView === 'day' ? [calDay] : calDaysOf(weekOf(calDay));
    const lanes = crowdLanes(days);
    // 日の表示は1時間の幅を固定して横にスクロールさせ、週の表示は7日を画面の幅に収める。
    // 一日を画面の幅に収めると、30分の予定が細くなり、件名を読めないためである。
    const wide = calView === 'day' ? ' style="width:' + calHours().length * CROWD_HOUR + 'px"' : '';
    const cell = calView === 'day' ? ' style="width:' + CROWD_HOUR + 'px"' : '';
    const today = ymd(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());

    // 上部の目盛り。日の表示なら時刻、週の表示なら日付を表示する。
    const ticks = calView === 'day'
        ? calHours().map((h) =>
            '<div class="tk"' + cell + '>' + h + '</div>').join('')
        : days.map((d) => {
            const w = (new Date(d + 'T00:00:00').getDay() + 6) % 7;
            const mark = (w === 5 ? ' sat' : w === 6 ? ' sun' : '') + (d === today ? ' today' : '');
            return '<div class="tk' + mark + '">'
                + weekName(d) + ' ' + Number(d.slice(8)) + '</div>';
        }).join('');

    const rows = lanes.map((lane, n) => {
        const got = calView === 'day' ? crowdDay(lane, days[0]) : { html: crowdWeek(lane, days), deep: 1 };
        const track = got.html;
        const tall = got.deep > 1 ? ';min-height:' + (got.deep * CROWD_ROW + 6) + 'px' : '';
        // 人の段の色は、予定の1行と同じキー（`tag:<名前>`）で決める（依頼 548）。段の色を変えると、予定の色も変わる。
        const tint = lane.kind === 'tag' ? tagColor(lane.name) : laneColor(lane.key, n);
        return '<div class="ln" style="--lane:' + tint + tall + '"><div class="who ' + lane.kind + '"'
            + ' data-key="' + escapeAttr(lane.key) + '" title="押下すると非表示にします。右クリックで色を変えます">'
            + '<span>' + escapeHtml(lane.name) + '</span></div>'
            + '<div class="track"' + wide + '>' + track + '</div></div>';
    }).join('');

    const crowd = box.querySelector('.crowd');
    crowd.classList.toggle('wk', calView !== 'day');
    crowd.innerHTML = '<div class="scroll">'
        + '<div class="axis"><div class="who"></div>'
        + '<div class="ticks"' + wide + '>' + ticks + '</div></div>'
        + '<div class="rows">' + rows + '</div></div>';

    // いちばん早い予定か、時間帯の開始時刻が見える位置まで、表を横にスクロールする。
    if (calView === 'day') {
        const early = calSlots.filter((s) => s.day === days[0] && s.at)
            .map((s) => mins(s.at)).filter((n) => n !== null);
        const from = early.length ? Math.min(...early) : calFrom * 60;
        crowd.querySelector('.scroll').scrollLeft =
            Math.max(0, ((from - calFrom * 60) / 60 - 0.5) * CROWD_HOUR);
    }
}

/// 一人分・一日分の行を作る（横軸が時間）。
function crowdDay(lane, day) {
    const mine = lane.slots.filter((s) => s.day === day);
    // 終日の予定は、一日分の幅のバーに「終日」と表示する。
    // 時刻を持たない予定に、`00:00` という誤った時刻を表示しないためである。
    const whole = mine.filter((s) => !s.at).map((s) =>
        '<div class="span ' + s.kind + evMark(s) + '"' + evId(s)
        + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
        + ' title="' + escapeAttr('終日 ' + s.title) + '">'
        // 文字は、バーの左端ではなく、画面に見えている範囲に固定する。
        // 横にスクロールしたときに、件名が画面の外へ出ることを防ぐためである。
        + '<b><i>終日</i> ' + escapeHtml(s.title) + '</b></div>').join('');
    // 時間が重なる予定を、縦に分けて並べる位置を決める（依頼 574）。横軸が時間のためである。
    // 重なりは、重なる予定のグループごとに数える。
    const put = mine.filter((s) => s.at).map((s) => {
        const from = mins(s.at);
        const till = mins(s.to);
        const to = till !== null && till > from ? till : (from === null ? null : from + 30);
        return { s, from, to };
    }).filter((x) => x.from !== null).sort((a, b) => a.from - b.from || a.to - b.to);
    let group = [];
    let edge = -1;
    let deep = 1;
    const lay = (rows) => {
        const cols = [];
        for (const r of rows) {
            let c = cols.findIndex((end) => end <= r.from);
            if (c < 0) { c = cols.length; cols.push(0); }
            cols[c] = r.to;
            r.row = c;
        }
        deep = Math.max(deep, cols.length);
    };
    for (const r of put) {
        if (group.length && r.from >= edge) { lay(group); group = []; }
        group.push(r);
        edge = Math.max(edge, r.to);
    }
    if (group.length) lay(group);
    const high = deep > 1 ? CROWD_ROW : 0;
    const bars = put.map(({ s, from, row }) => {
        const till = mins(s.to);
        const wide = Math.max(24, ((till !== null && till > from ? till - from : 30) / 60) * CROWD_HOUR);
        const span = calHours().length * CROWD_HOUR;
        const left = Math.min(Math.max(((from - calFrom * 60) / 60) * CROWD_HOUR, 0), span - wide);
        // 幅が足りないラベルは、時刻を省いて件名だけを表示する（依頼 562）。時刻はラベルの位置で分かるためである。
        const room = wide >= CROWD_HOUR * 0.75;
        // 予定が重なる段だけ、ラベルの高さと縦の位置を決める。重ならない段では、ラベルを段の高さいっぱいに表示する。
        const stack = high ? 'top:' + (3 + row * high) + 'px;height:' + (high - 3) + 'px;bottom:auto;' : '';
        return '<div class="bar ' + s.kind + evMark(s) + '"' + evId(s)
            + ' style="' + stack + 'left:' + left + 'px;width:' + wide + 'px"'
            + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
            + ' title="' + escapeAttr(s.at + (s.to ? '〜' + s.to : '') + ' ' + s.title
                + (s.place ? '（' + s.place + '）' : '')) + '">'
            + (room ? '<i>' + escapeHtml(s.at) + '</i> ' : '')
            + escapeHtml(s.title) + '</div>';
    }).join('');
    const hours = calHours().map((h, i) =>
        '<div class="vr' + (h % 3 === 0 ? ' thick' : '') + '" style="left:'
        + (i * CROWD_HOUR) + 'px"></div>').join('');
    return { html: hours + whole + bars, deep };
}

/// 予定を縦に重ねて並べるときの1行の高さ（依頼 574）。
const CROWD_ROW = 22;

/// 一人分・一週分の行を作る（横軸が日付）。
function crowdWeek(lane, days) {
    return days.map((d) => {
        const mine = lane.slots.filter((s) => s.day === d);
        // 終日の予定を先に並べる。一日を通した不在などを、時刻つきの予定より先に確認できるようにするためである。
        const mine2 = mine.filter((s) => !s.at).concat(mine.filter((s) => s.at));
        // 時刻を上、件名を下の2行に分けて表示する（依頼 562）。横に並べると、件名が3文字ほどで切れるためである。
        const chips = mine2.slice(0, 4).map((s) =>
            '<div class="chip two ' + s.kind + (s.at ? '' : ' all')
            + evMark(s) + '"' + evId(s)
            + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
            + ' title="' + escapeAttr((s.at ? s.at + ' ' : '終日 ') + s.title
                + (s.place ? '（' + s.place + '）' : '')) + '">'
            + '<i>' + escapeHtml(s.at || '終日') + '</i>'
            + '<b>' + escapeHtml(s.title) + '</b></div>').join('');
        const rest = mine2.length > 4
            ? '<div class="more">ほか ' + (mine2.length - 4) + '</div>' : '';
        return '<div class="cell" data-day="' + d + '">' + chips + rest + '</div>';
    }).join('');
}


/// 段を上下に動かし、移動した後の並びをすべて保存する（依頼 562）。
/// 移動の操作だけを保存すると、段が増えたときに位置が変わるためである。
async function moveLane(key, step) {
    const days = calView === 'day' ? [calDay] : weekOf(calDay);
    // 移動先は、画面に表示している段だけを数えて決める（依頼 574）。
    // 非表示の段も数えると、1回の操作で画面の並びが変わらない場合があるためである。
    const seen = crowdLanes(days).map((l) => l.key);
    const now = crowdLanes(days, true).map((l) => l.key);
    const at = seen.indexOf(key);
    const to = at + step;
    if (at < 0 || to < 0 || to >= seen.length) return;
    // 非表示にした段は、いまの位置のまま残す。再表示したときに、
    // 以前の位置へ戻すため。
    const from = now.indexOf(key);
    const mark = now.indexOf(seen[to]);
    now.splice(from, 1);
    now.splice(step < 0 ? mark : mark - (mark > from ? 1 : 0), 0, key);
    calOrder = now;
    window.amber.remember({ calOrder });
    await drawCal();
}

/// 押下した予定の内容（時刻・件名・場所・誰の予定か・取得元）を、メニューに表示する（依頼 574）。
/// 幅の狭いラベルでは、件名が途中で切れるためである。
function popEvent(s, at) {
    const rows = [];
    const when = s.at ? s.at + (s.to ? '〜' + s.to : '') : '終日';
    rows.push({ html: '<b class="evh">' + escapeHtml(s.title || '（タイトルなし）') + '</b>', dim: true });
    rows.push({ name: when, dim: true });
    if (s.place) rows.push({ name: s.place, dim: true });
    const who = s.kind === 'team' ? whoOf(s) : null;
    if (who) rows.push({ name: who.name, dim: true });
    if (s.show && s.show !== 'busy') {
        rows.push({ name: { tentative: '仮の予定', oof: '休み・外出', workingelsewhere: '別の場所で仕事',
            free: '空き' }[s.show] || s.show, dim: true });
    }
    if (s.shut) rows.push({ name: '中身は見えていません', dim: true });
    // ノートの予定には、ノートを開く項目も表示する。参照のみの予定には表示しない。
    if (s.path && !s.noNote && s.kind === 'note') {
        rows.push({ name: 'このノートを開く', sep: true, run: () => { calShut(); openNote(s.path); } });
    }
    popMenu(rows, at);
}

/// グループカレンダーを新しく作成する（依頼 525・527）。サインインと権限の許可は、メインプロセスが処理する。
/// 既存の予定は変更しない。仕事の予定まで見えるため、自分のカレンダー全体を共有する方法は使わない。
async function cmdMakeGroup() {
    // 見出しは1行にし、説明は下の欄に表示する。見出しに改行（`\n\n`）を書いても、空白として表示されるためである。
    const go = await askPick('グループカレンダーを作りますか', [
        { name: 'はい', value: true },
        { name: 'やめる', value: false },
    ], '「' + GROUP_NAME + '」という新しいカレンダーを作ります。'
        + 'このカレンダーに入れた予定だけが、招待した人に見えます。'
        + '今ある予定はそのままで、共有されません。', true);
    if (go !== true) return;
    say('カレンダーを作成しています');
    const got = await window.amber.calMake(GROUP_NAME);
    if (!got || got.error) {
        say('作成できませんでした: ' + ((got && got.error) || 'Google から応答がありません'));
        return;
    }
    groupCal = { id: got.id, name: got.name };
    // 作成した直後は、グループの予定を表示する（依頼 737）。
    calSide = 'group';
    window.amber.remember({ group: groupCal, calSide });
    await drawCal();
    // 作成の直後に、続けて招待するかを確認する。カレンダーを作成しただけでは、誰にも共有されないためである。
    // 招待は Google の画面で行う。人を招待する API には、Google の審査が必要な権限が要るためである。
    if (await askYes('「' + got.name + '」を作成しました。\n\n'
        + '続けて、一緒に使う人を招待しますか。\n'
        + 'Google カレンダーの共有設定が開きます。'
        + '相手のメールアドレスを入力すると、招待が届きます。')) {
        await window.amber.calShare(got.id);
    } else {
        say('招待は、カレンダーの「招待」からいつでもできます');
    }
}

/// グループカレンダーを、Google カレンダーから削除する（依頼 535）。グループ全員の画面からも消え、元に戻せない。
/// 確認は1回だけ行い、名前の入力は求めない（依頼 738）。
async function cmdDropGroup() {
    if (!groupCal) return;
    const name = groupCal.name;
    if (!await askYes('「' + name + '」を削除しますか。\n\n'
        + '招待した人のカレンダーからも消えます。'
        + '中に入っている予定もすべて削除され、元に戻すことはできません。')) return;
    const got = await window.amber.calDrop(groupCal.id);
    if (got && got.error) { say('削除できませんでした: ' + got.error); return; }
    groupCal = null;
    calSide = 'both';
    window.amber.remember({ group: null, calSide });
    await drawCal();
    // Google 側ですでに削除されていた場合は、amber が削除した場合と文言を分ける（依頼 536）。
    say(got && got.gone
        ? '「' + name + '」は Google カレンダー側ですでに削除されていました（amber の設定からも解除しました）'
        : '「' + name + '」を削除しました');
}

/// グループに人を招待する。招待の操作は、Google カレンダーの共有設定の画面で行う。
async function cmdInviteGroup() {
    if (!groupCal) return;
    await window.amber.calShare(groupCal.id);
    say('相手のメールアドレスを入力してください（Google カレンダーの共有設定を開きました）');
}

/// 並べて表示に表示する人を選ぶ。一人選ぶたびに表示と非表示を切り替え、選択画面を開き直す。
/// 選択画面は一度に1つしか選べず、現在の状態を印で確認できるようにするためである。
async function cmdWhoPick() {
    for (;;) {
        const lanes = crowdLanes(calView === 'day' ? [calDay] : weekOf(calDay), true);
        const rows = lanes.map((l) => ({
            name: (calHide.includes(l.key) ? '　　' : '✓　') + l.name,
            sub: calHide.includes(l.key) ? '表示していません' : '',
            value: l.key,
        }));
        rows.unshift({ name: '全員を表示する', value: '*' });
        const pick = await askPick('並べて表示に表示する人', rows,
            '選択すると表示・非表示を切り替えます。閉じるまで続けて選択できます', true);
        if (pick === null) return;
        if (pick === '*') calHide = [];
        else if (calHide.includes(pick)) calHide = calHide.filter((k) => k !== pick);
        else calHide = calHide.concat(pick);
        window.amber.remember({ calHide });
        await drawCal();
    }
}


// チームの予定表（CSV）

/// 読み込む CSV のパス。端末の設定（`amber.json`）だけに保存し、ノートと `.amber/` には書かない。
/// ノートと一緒に同期され、会社のファイルの場所が家の端末へ伝わることを防ぐためである。
let teamFile = '';
/// 最後に読み込めた CSV の内容（依頼 476）。CSV は月で分かれていないため、月を切り替えても読み直さない。
/// 途中でファイルが置き換わったときに、月によって時点の違う予定が並ぶことを防ぐ。
let teamPlans = null;
let teamPeople = [];
/// 読み込んだ CSV が、いつ時点のものか。
let teamAt = '';
/// 読み込めなかったときのエラーの文言。
let teamBad = '';
/// 次に読み込む時刻のタイマー。
let teamTick = null;

/// 読み込む CSV を選ぶ。
async function cmdTeam() {
    const pick = await window.amber.pickFile([
        { name: 'CSV', extensions: ['csv', 'txt'] },
    ]);
    if (!pick) return;
    teamFile = pick;
    teamPlans = null;
    window.amber.remember({ teamFile });
    await teamLoad();
    teamClock();
    say(teamBad ? '読めません: ' + teamBad
        : 'チームの予定表を読み込みました' + (teamAt ? '（' + teamAt + ' 時点）' : ''));
    if (!el('cal').hidden) await drawCal();
}

/// 読み込み済みの利用者が、別のファイルの選択か読み込みの中止を選ぶ画面を開く。
/// 会社向けの機能を一覧に出すためのパスワード（依頼 473）は、読み込み済みの利用者には求めない。
async function cmdTeamHere() {
    const pick = await askPick('チームの予定表', [
        { name: '別のファイルにする', sub: shortPath(teamFile) },
        { name: '読むのをやめる' },
    ].map((r, n) => ({ ...r, value: n })), '', true);
    if (pick === null) return;
    if (pick === 0) { await cmdTeam(); return; }
    await cmdTeamOff();
}

/// チームの予定表を読むのをやめる。
async function cmdTeamOff() {
    if (!teamFile) { say('チームの予定表は読んでいません'); return; }
    teamFile = '';
    teamPlans = null;
    teamPeople = [];
    teamAt = '';
    teamBad = '';
    teamClock();
    window.amber.remember({ teamFile });
    say('チームの予定表を読むのをやめました');
    if (!el('cal').hidden) await drawCal();
}

/// チームの予定表を読み直す。「更新」を押下したときに呼ぶ。
/// 表示中の内容が操作と関係なく入れ替わらないように、日を切り替えたときには読まない（依頼 476）。
async function cmdTeamNow() {
    if (!teamFile) return;
    say('読みにいっています');
    await teamLoad();
    if (!el('cal').hidden) await drawCal();
    say(teamBad ? '読めません: ' + teamBad
        : '読み直しました' + (teamAt ? '（' + teamAt + ' 時点）' : ''));
}

/// CSV 全体を読み込む。読み込めない場合は、前に読み込めた内容を残し、エラーの文言だけを更新する。
/// 会社のネットワークの外ではファイルを開けず、残さないと「予定が無い」場合と区別できないためである。
async function teamLoad() {
    if (!teamFile) { teamPlans = null; teamPeople = []; teamAt = ''; teamBad = ''; return; }
    try {
        const got = await window.amber.call('team', { path: teamFile });
        teamPlans = got.days || [];
        teamPeople = got.people || [];
        teamAt = teamStamp(got.fetched);
        teamBad = '';
    } catch (e) {
        teamBad = why(e);
    }
}

/// ISO 8601 形式の日時を、「月/日 時:分」の形（例: 9/10 08:15）に変換する。
function teamStamp(text) {
    const w = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(String(text || ''));
    return w ? Number(w[2]) + '/' + Number(w[3]) + ' ' + w[4] : '';
}

/// 一か月分のチームの予定を返す。読み込み済みの内容から選び、ファイルは開かない。
function teamFor(y, m) {
    if (!teamPlans) return [];
    const want = String(y) + '-' + String(m).padStart(2, '0');
    return teamPlans.filter((p) => p.day.startsWith(want));
}

/// 次の「毎時10分」の時刻を返す（依頼 476）。CSV は毎時0分に置き換わる。
/// 0分に読むと、書き込みの途中で列のそろっていないファイルを読む場合があるためである。
function nextTenPast(now) {
    const at = new Date(now);
    at.setMinutes(10, 0, 0);
    if (at <= now) at.setHours(at.getHours() + 1);
    return at;
}

/// 次に読み込むタイマーを設定し直す。CSV を読んでいない場合は、タイマーを解除するだけである。
function teamClock() {
    if (teamTick) { clearTimeout(teamTick); teamTick = null; }
    if (!teamFile) return;
    const now = new Date();
    teamTick = setTimeout(async () => {
        teamTick = null;
        await teamLoad();
        if (!el('cal').hidden) await drawCal();
        // 次のタイマーは、読み込みが終わってから設定する。
        // 先に設定すると、スリープから復帰したときに、読み込みが続けて何度も実行されるためである。
        teamClock();
    }, nextTenPast(now) - now);
}



/// 予定を登録するダイアログを開き、入力された値を返す（依頼 493・699・701・753）。取り消した場合は null を返す。
/// `edit` に予定の値を渡すと、予定を修正する画面になる（依頼 754）。`day` は登録する日である。
let evDone = null;
let alarmWords = null;
async function askEvent(head, at0, day, edit) {
    const f = evFields();
    evTimeOptions(f.start, f.end);
    f.box.querySelector('.hd').textContent = head;
    const pick = evWhereSetup(f, edit);
    await evChoices(f.color, f.alarm);
    el('evdayf').hidden = !edit;
    el('evalarmf').hidden = !!edit;
    el('evcolorf').hidden = !!edit;
    el('evok').textContent = edit ? '修正する' : '登録する';
    f.dayBox.value = edit ? edit.day : '';
    // 修正するときは、選択されている日付を開始日とする。
    const dayNow = () => (edit ? f.dayBox.value : '') || day || calDay || '';
    evFill(f, at0, dayNow(), edit);
    f.err.hidden = true;
    evWire(f);
    pick.paint();
    const shut = (v) => {
        f.box.hidden = true;
        if (evDone) { const g = evDone; evDone = null; g(v); }
        if (editor && !f.box.contains(document.activeElement)) editor.focus();
    };
    const go = async () => {
        const v = await evRead(f, dayNow());
        if (v) shut({ ...v, toGroup: !!pick.toGroup, tags: pick.picked.slice() });
    };
    el('evok').onclick = go;
    el('evcancel').onclick = () => shut(null);
    f.box.onmousedown = (e) => { if (e.target === f.box) shut(null); };
    f.box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Escape') { e.preventDefault(); shut(null); }
        else if (isEnter(e) && e.target === f.title) { e.preventDefault(); go(); }
    };
    f.box.hidden = false;
    f.title.focus();
    return new Promise((resolve) => { evDone = resolve; });
}

/// 予定の入力欄（evform の中の要素）を、名前を付けてまとめて返す。
function evFields() {
    const ids = { box: 'evform', title: 'evtitle', all: 'evall', start: 'evstart', end: 'evend',
        err: 'everr', where: 'evwhere', who: 'evwho', color: 'evcolor', alarm: 'evalarm',
        many: 'evmany', until: 'evuntil', allWho: 'evallwho', dayBox: 'evday' };
    return Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, el(id)]));
}

/// 時刻 t（HH:MM）の min 分後を、23:45 を上限として HH:MM で返す。
function evPlus(t, min) {
    const [h, m] = t.split(':').map(Number);
    const n = Math.min(h * 60 + m + min, 23 * 60 + 45);
    return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
}

/// 開始と終了の時刻の選択肢（15分刻み）を、初めて開いたときだけ作る。
function evTimeOptions(start, end) {
    if (start.options.length) return;
    const opts = ['<option value="">--:--</option>'];
    for (let h = 0; h < 24; h += 1) {
        for (const m of ['00', '15', '30', '45']) {
            const t = String(h).padStart(2, '0') + ':' + m;
            opts.push('<option value="' + t + '">' + t + '</option>');
        }
    }
    start.innerHTML = opts.join('');
    end.innerHTML = opts.join('');
}

/// 登録先（自分・グループ）と「だれの」の欄を用意する。選んだ結果は返す値の toGroup と picked に入る。
function evWhereSetup(f, edit) {
    const { where, who } = f;
    const pick = { toGroup: null, picked: [], paint: null };
    // 登録先の選択（依頼 544）。グループカレンダーがある場合だけ、どちらも選択していない状態で表示する。
    where.hidden = !groupCal || !!edit;
    who.hidden = true;
    if (edit) {
        pick.toGroup = !!edit.group;
        pick.picked = (edit.tags || []).slice();
    }
    pick.paint = () => {
        for (const b of where.querySelectorAll('button')) {
            b.classList.toggle('on', pick.toGroup !== null && b.dataset.to === (pick.toGroup ? 'group' : 'me'));
        }
        // 誰の用事かは、グループに登録するときだけ選択させる。自分だけの予定では、ほかの人に示す必要が無いためである。
        who.hidden = !pick.toGroup;
        if (pick.toGroup) drawEvTags();
        // 登録先を選択するまで登録できないようにする（依頼 544）。修正するときは、登録先はすでに決まっている。
        el('evok').disabled = !edit && !!groupCal && pick.toGroup === null;
    };
    function drawEvTags() {
        const known = tagsSeen();
        el('evtags').innerHTML = known
            .map((t) => '<button class="chip' + (pick.picked.includes(t) ? ' on' : '') + '"'
                + ' data-tag="' + escapeAttr(t) + '" style="--c:' + escapeAttr(tagColor(t)) + '">'
                + '<i class="dot"></i>' + escapeHtml(t) + '</button>').join('')
            + '<button class="chip add" data-tag=" new">＋ 名前を追加</button>';
    }
    el('evtags').onclick = async (e) => {
        const b = e.target.closest('.chip');
        if (!b) return;
        const t = b.dataset.tag;
        if (t === ' new') {
            const got = await askText('だれの用事ですか', '', '名前を入力してください（例: 太郎）');
            const name = (got || '').trim();
            if (!name || name.includes(' ')) return;
            if (!pick.picked.includes(name)) pick.picked.push(name);
            rememberTag(name);
        } else {
            pick.picked = pick.picked.includes(t) ? pick.picked.filter((x) => x !== t) : pick.picked.concat(t);
        }
        drawEvTags();
    };
    where.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        pick.toGroup = b.dataset.to === 'group';
        pick.paint();
    };
    return pick;
}

/// 色とアラームの選択肢を、初めて開いたときだけ作る。
async function evChoices(color, alarm) {
    // 色の選択肢は、`CAL_COLORS` の8色から作る（依頼 711・713）。先頭の「自分の色」が初期値である。
    if (color && !color.options.length) {
        color.innerHTML = ['<option value="">自分の色</option>']
            .concat(CAL_COLORS.map(([, n]) =>
                '<option value="' + escapeAttr(n) + '">' + escapeHtml(n) + '</option>')).join('');
    }
    // アラームの選択肢は、core から取得する（依頼 753）。
    // 一覧を画面ごとに持つと、デスクトップ版と iPhone 版で選択肢が異なる場合があるためである。
    if (alarm && !alarm.options.length) {
        if (!alarmWords) {
            try { alarmWords = (await window.amber.call('alarmwords', {})).words || []; } catch { alarmWords = []; }
        }
        alarm.innerHTML = ['<option value="">なし</option>']
            .concat(alarmWords.map((w) => '<option value="' + escapeAttr(w) + '">' + escapeHtml(w) + '</option>')).join('');
    }
}

/// 欄を初期値に戻す。修正するとき（edit がある）は、予定の値を入れる。
function evFill(f, at0, day0, edit) {
    const { title, all, start, end, many, until, alarm, allWho, color } = f;
    title.value = '';
    all.checked = false;
    // 「日をまたぐ」とアラームを、開くたびに初期値へ戻す（依頼 713）。前の予定の値が、次の予定に付くことを防ぐためである。
    many.checked = false;
    until.value = day0;
    alarm.value = '';
    allWho.checked = false;
    // 色を、開くたびに「自分の色」へ戻す（依頼 713）。前の予定の色が、次の予定に付くことを防ぐためである。
    if (color) color.value = '';
    start.value = at0 || '';
    end.value = at0 ? evPlus(at0, 60) : '';
    if (!edit) return;
    title.value = edit.title || '';
    all.checked = !!edit.allDay;
    // 15分刻みに無い時刻（10:10 など）は、選択肢に追加してから設定する。
    // 選択肢に無い値を設定すると、欄が空になるためである。
    for (const [box, v] of [[start, edit.start || ''], [end, edit.end || '']]) {
        if (v && ![...box.options].some((o) => o.value === v)) {
            box.add(new Option(v, v));
        }
    }
    start.value = edit.allDay ? '' : (edit.start || '');
    end.value = edit.allDay ? '' : (edit.end || (edit.start ? evPlus(edit.start, 60) : ''));
    many.checked = !!edit.until && edit.until > edit.day;
    until.value = many.checked ? edit.until : edit.day;
}

/// 入力に合わせて欄の表示を切り替える処理を、各欄の変更に結び付ける。
function evWire(f) {
    const { title, all, start, end, many, until, alarm, allWho, dayBox, err } = f;
    const gate = () => {
        start.disabled = all.checked; end.disabled = all.checked;
        el('evuntilf').hidden = !many.checked;
        el('evallf').hidden = !alarm.value;
        // 誰に通知されるかと、通知されない場合を表示する（依頼 701・753）。端末の予定表を使えない場合は、
        // 予定をノートに保存する。デスクトップ版は、ノートの時刻つきの予定を通知しない（依頼 649）。
        const hint = el('evalarmhint');
        const words = [];
        if (alarm.value && allWho.checked) words.push('同期相手に通知されます');
        if (alarm.value && !hereOn) words.push('この端末の予定表が使えないため、デスクトップ版では通知されません');
        hint.textContent = words.join('。');
        hint.hidden = !words.length;
    };
    gate();
    // 入力を変更したら、変更前の入力に対するエラーの文言を消す（依頼 728）。
    for (const x of [title, end, many, until, alarm, allWho, dayBox]) {
        x.oninput = () => { gate(); err.hidden = true; };
        x.onchange = x.oninput;
    }
    all.onchange = () => { gate(); err.hidden = true; };
    start.onchange = () => { if (start.value) end.value = evPlus(start.value, 60); err.hidden = true; };
}

/// 入力された予定を core に確認させ、登録できる場合は予定の値を返す。できない場合は理由を表示して null を返す。
async function evRead(f, first) {
    const { title, all, start, end, many, until, alarm, allWho, color, err, dayBox } = f;
    const t = title.value.trim().replace(/\s+/g, ' ');
    if (!first) { err.textContent = '日付を選んでください'; err.hidden = false; dayBox.focus(); return null; }
    const last = many.checked ? (until.value || first) : first;
    // 登録してよいかは、iPhone 版と同じく core（`evcheck`）が判断する（依頼 753）。
    // 夜をまたぐ予定（22:00〜翌 02:00）も登録できる。
    let why = null;
    try {
        why = (await window.amber.call('evcheck', {
            title: t, allDay: all.checked, start: start.value, till: end.value,
            day: first, lastDay: last,
        })).why;
    } catch (e) { why = '確かめられませんでした: ' + e.message; }
    if (why) {
        err.textContent = why; err.hidden = false;
        // 「終了は開始より後に」は「終了」と「開始」の両方を含むので、「終了」を先に確認する。
        (why.includes('タイトル') ? title : why.includes('いつまで') ? until
            : why.includes('終了') ? end : start).focus();
        return null;
    }
    // 日をまたがない予定では、`until` を空にする（依頼 700）。
    const lastDay = many.checked && last > first ? last : '';
    return { title: t, day: first, allDay: all.checked, start: all.checked ? '' : start.value,
        end: all.checked ? '' : end.value, color: color ? color.value : '', until: lastDay,
        alarm: alarm.value, alarmWho: alarm.value && allWho.checked ? '全員' : '' };
}

/// 指定の日に予定を登録する。端末の予定表を使えない場合は、日付を front matter に書いたノートを作成する。
/// ノートの日付は、予定として表示される（依頼 73）。
async function calAdd(day, at0) {
    // ダイアログの見出しは、押下したボタンと同じ文言にする（依頼 546）。
    // 端末の予定表を使える場合は、ノートではなく予定表に登録する（依頼 462）。
    const ev = await askEvent('予定を登録する（' + dayName(day) + '）', at0, day);
    if (!ev) return;
    const title = ev.title;
    if (hereOn) {
        // グループに登録する予定では、誰の用事かをメモ欄の最後の行に書く（依頼 544・`caltagset`）。
        // 色も同じ行に書く（依頼 702）。メモ欄は予定と一緒に同期され、相手の amber でも同じ色になるためである。
        let notes = '';
        try {
            const made = await window.amber.call('caltagset', {
                notes: '', tags: ev.toGroup ? ev.tags : [],
                // 利用者が色を選択していない場合は、「自分の色」を書く（依頼 713）。
                color: ev.color || colorName(calHereColor),
                // 「全員に通知する」のアラームも、メモ欄の最後の行に書く（依頼 701・753）。予定表のアラームは
                // 登録した端末だけに設定されるため、受け取った端末の amber がメモ欄を読んで設定する。
                ...(ev.alarmWho === '全員' && ev.alarm ? { alarm: ev.alarm } : {}),
            });
            notes = (made && made.notes) || '';
        } catch { /* タグを書けなくても、予定そのものは登録する */ }
        const into = ev.toGroup && groupCal ? groupCal.name : '';
        // アラームの文言を、core（`alarmmin`）で分に変換する（依頼 739・753）。
        // Mac の予定表を操作する補助プログラムには、分の値だけを渡す。
        let before = '';
        if (ev.alarm) {
            try {
                const m = (await window.amber.call('alarmmin', { word: ev.alarm })).min;
                if (Number.isInteger(m)) before = String(m);
            } catch { /* 変換できなければアラームを付けない。誤った時刻に通知するよりよいため */ }
        }
        const got = await window.amber.cal(['add', title, day, ev.start, ev.end, notes, into,
            ev.until || '', before]);
        if (!got || got.error) {
            say('登録できませんでした: ' + ((got && got.error) || 'カレンダーから応答がありません'));
            return;
        }
        await drawCal();
        say('「' + title + '」を ' + dayName(day) + ' に登録しました'
            + (ev.toGroup ? '（グループと共有します）' : ''));
        return;
    }
    // ノートに書ける時刻は開始時刻だけ（`remind:`）なので、終了時刻はノートに書かない。
    const when = ev.start ? day + ' ' + ev.start : day;
    try {
        const made = await window.amber.call('new', {
            dir: state.root, title: title.trim(),
        });
        const got = await window.amber.call('read', { path: made.path });
        let out = await window.amber.call('setfield', {
            text: got.text, key: 'remind', value: when,
        });
        // 予定の色。選択していない場合は「自分の色」にし、iPhone 版と同じく front matter に書く（依頼 702・713）。
        const mine = ev.color || colorName(calHereColor);
        // front matter には、値のある項目だけを、iPhone 版と同じキーで書く（依頼 700・701・753）。
        // 空のキーを残すと、終了日やアラームがある予定として読まれるためである。
        for (const [key, value] of [['until', ev.until], ['alarm', ev.alarm],
            ['alarm-who', ev.alarmWho], ['color', mine]]) {
            if (!value) continue;
            out = await window.amber.call('setfield', { text: out.text, key, value });
        }
        await window.amber.call('write', {
            path: made.path, text: out.text, stamp: got.stamp,
        });
        await reload({ quiet: true });
        await drawCal();
        // 端末の予定表を使えず、amber のノートに保存したことを表示する。
        // 予定表に登録した場合と同じ文言では、利用者が Google や Apple のカレンダーを探すためである。
        say('「' + title.trim() + '」を ' + dayName(day) + ' に登録しました'
            + '。この端末の予定表を使用できないため、ノートとして保存しました');
    } catch (e) {
        say('登録できません: ' + why(e));
    }
}

/// 端末の予定表の予定を、修正・削除・色の変更などから選ばせて実行する。`day` は、押下した予定が並んでいた日である。
/// 繰り返しの予定はどの回も同じ `id` を持ち、日付が無いと最初の回を選んでしまうためである（依頼 754）。
async function hereEdit(id, day) {
    const one = calSlots.find((s) => s.kind === 'here' && s.path === id && s.day === day)
        || calSlots.find((s) => s.kind === 'here' && s.path === id);
    const pick = await askPick('この予定をどうしますか',
        [{ name: '予定を修正する', value: 'rename' },
         // 予定ごとに色を選ぶ項目（依頼 702・712）。
         { name: '色を変える', value: 'color',
           sub: one && one.color ? 'いまは「' + one.color + '」' : '予定表の色で塗っています' },
         // 登録先を、自分だけとグループの間で変更する項目（依頼 808）。グループの予定表が無い場合は表示しない。
         ...(groupCal && one ? [inGroup(one)
             ? { name: '自分だけにする', value: 'mine', sub: 'グループの画面から、この予定が消えます' }
             : { name: 'グループと共有する', value: 'share', sub: '「' + groupCal.name + '」へ移します' }] : []),
         { name: '予定を削除する', value: 'drop' }],
        one ? one.title : '', true);
    if (pick === null) return;
    // 繰り返しの予定のどの回かを示す日付（依頼 754）。`id` だけを渡すと、OS は最初の回を返すためである。
    const occ = one ? one.first || one.day : '';
    if (pick === 'rename') {
        if (!one) { say('その予定は、もうありません'); return; }
        // タイトル・日時・タグを修正できるようにする（依頼 754）。
        const group = !!groupCal && one.from === groupCal.name;
        const ev = await askEvent('予定を修正する', '', one.first, {
            title: one.title, day: one.first, allDay: one.allDay,
            start: one.firstAt, end: one.lastAt,
            until: one.last, tags: one.tags || [], group,
        });
        if (!ev) return;
        const args = ['update', id, occ, ev.title, ev.day, ev.start, ev.end, ev.until || ''];
        // タグは、変更されたときだけ書く。変更の無い値を書くと、同期先で予定が更新された扱いになるためである。
        // 渡していない色と「全員に通知する」は、`caltagset` が現在の値を残す。
        if (group && ev.tags.join(' ') !== (one.tags || []).join(' ')) {
            const made = await window.amber.call('caltagset', { notes: one.notes || '', tags: ev.tags });
            args.push((made && made.notes) || '');
        }
        const got = await window.amber.cal(args);
        if (!got || got.error) { say('修正できません: ' + (got?.error || '応答がありません')); return; }
        say('「' + ev.title + '」を修正しました');
    } else if (pick === 'color') {
        if (!one) { say('その予定は、もうありません'); return; }
        const c = await askPick('この予定の色', CAL_COLORS.map(([h, n]) => ({
            name: (n === one.color ? '● ' : '　 ') + n, value: n,
        // 予定表の色に戻す選択肢を加える。空の値を書くと、予定の色の指定が無くなる。
        })).concat([{ name: '　 この予定だけの色をやめる', value: '' }]),
        '選択した色は予定そのものに設定されるため、同期している相手の amber でも同じ色で表示されます', true);
        if (c === null) return;
        // メモ欄の書き換えは core（`caltagset`）が行い、利用者が書いた文章は変更しない。
        // 現在のタグも渡す。渡さないとタグを外したと判断され、誰の用事かの情報が全員の画面から消えるためである。
        const made = await window.amber.call('caltagset', {
            notes: one.notes || '', tags: one.tags || [], color: c,
        });
        const text = (made && made.notes) || '';
        const wrote = await window.amber.cal(['notes', id, text, occ]);
        if (!wrote || wrote.error) { say('色を書けません: ' + (wrote?.error || '応答がありません')); return; }
    } else if (pick === 'mine' || pick === 'share') {
        if (!one || !groupCal) { say('その予定は、もうありません'); return; }
        // 自分だけの予定にする前に確認する。グループ全員の画面から予定が消えるためである。
        if (pick === 'mine' && !await askYes('自分だけにすると、グループの画面からこの予定が消えます。よろしいですか')) return;
        const got = await window.amber.cal(['move', id, occ, pick === 'share' ? groupCal.name : '']);
        if (!got || got.error) { say('移せません: ' + (got?.error || '応答がありません')); return; }
        say('「' + one.title + '」を' + (pick === 'share' ? 'グループと共有しました' : '自分だけの予定にしました'));
    } else {
        if (!await askYes('この予定を削除しますか')) return;
        const got = await window.amber.cal(['drop', id, occ]);
        if (!got || got.error) { say('削除できません: ' + (got?.error || '応答がありません')); return; }
    }
    await drawCal();
}

el('cal').addEventListener('click', async (e) => {
    if (await calTopClick(e)) return;
    await calBodyClick(e);
});

// 表示している期間を、表示形式に合わせて前後に移動する（月・週・日）。
function calStep(n) {
    if (calView === 'month') {
        let m = calMonth.m + n;
        let y = calMonth.y;
        if (m < 1) { m = 12; y -= 1; }
        if (m > 12) { m = 1; y += 1; }
        calMonth = { y, m };
        return;
    }
    const d = new Date(calDay + 'T00:00:00');
    d.setDate(d.getDate() + n * (calView === 'week' ? 7 : 1));
    calDay = ymd(d.getFullYear(), d.getMonth(), d.getDate());
    calMonth = { y: d.getFullYear(), m: d.getMonth() + 1 };
}

/// カレンダーの上部のボタンの押下を処理する。処理した場合は true を返す。
async function calTopClick(e) {
    // 背景を押下しても、カレンダーは閉じない（依頼 478）。
    // ダイアログではなく、ノートと同じ場所に表示する画面のためである。
    if (e.target.closest('.x')) { calShut(); return true; }
    // 文字の大きさのボタン（依頼 623）。`.seg button` の判定より先に置く。
    // 同じ `.seg` の枠にあり、後に置くと、日・週・月の切り替えとして処理されるためである。
    if (e.target.closest('.fdown')) { setCalFont(calFontStep - 1); return true; }
    if (e.target.closest('.fup')) { setCalFont(calFontStep + 1); return true; }
    if (e.target.closest('.prev')) { calStep(-1); await drawCal(); return true; }
    if (e.target.closest('.next')) { calStep(1); await drawCal(); return true; }
    const sideBtn = e.target.closest('.seg.side button');
    if (sideBtn) {
        calSide = sideBtn.dataset.side;
        window.amber.remember({ calSide });
        await drawCal();
        return true;
    }
    const seg = e.target.closest('.seg button');
    if (seg) {
        if (seg.dataset.view === 'crowd') {
            // 月の表示で「並べて」を押下した場合は、週の表示に切り替える。
            // 月の表を人ごとに分けると、一人分のセルが文字より小さくなるためである。
            calGroup = true;
            if (calView === 'month') calView = 'week';
        } else {
            calView = seg.dataset.view;
            calGroup = false;
        }
        window.amber.remember({ calView, calGroup });
        await drawCal();
        return true;
    }
    if (e.target.closest('.groupbtn')) {
        await (groupCal ? cmdInviteGroup() : cmdMakeGroup());
        return true;
    }
    if (e.target.closest('.whobtn')) { await cmdWhoPick(); return true; }
    if (e.target.closest('.teamnow')) { await cmdTeamNow(); return true; }
    if (e.target.closest('.teamat')) { await cmdTeamHere(); return true; }
    return false;
}

/// 表の中（人の名前・予定・日のセル）と「今日」「予定を登録」の押下を処理する。
async function calBodyClick(e) {
    // 名前を押下したら、名前の人の段を非表示にし、再表示の方法を通知に表示する。
    const who = e.target.closest('.crowd .rows .who');
    if (who) {
        const key = who.dataset.key;
        if (!key) return;
        calHide = calHide.includes(key)
            ? calHide.filter((k) => k !== key) : calHide.concat(key);
        window.amber.remember({ calHide });
        say(who.textContent.trim() + ' を非表示にしました。再表示するには「人を選ぶ」を押下してください');
        await drawCal();
        return;
    }
    // 並べて表示の予定を押下したときの処理。
    const bar = e.target.closest('.crowd .bar, .crowd .chip');
    if (bar) {
        if (bar.dataset.at) {
            if (bar.classList.contains('here')) { await hereEdit(bar.dataset.at, dayOfEl(bar)); return; }
            calShut();
            await openNote(bar.dataset.at);
            return;
        }
        // 参照のみの予定は、時刻や件名などの内容を表示する（依頼 574）。
        const got = evOf(bar);
        if (got) { popEvent(got, { x: e.clientX, y: e.clientY }); return; }
        say(bar.classList.contains('team')
            ? 'チームの予定表は参照のみです'
            : '外部の予定表の予定のため、amber では編集できません');
        return;
    }
    // 週の「並べて表示」で、空いているセルを押下したらその日を選択する。
    const box3 = e.target.closest('.crowd .cell');
    if (box3) { calDay = box3.dataset.day; await drawCal(); return; }
    // 週と日の表で何もないところを押下した場合は、日を選択するだけにする。
    // 予定の登録は、ダブルクリックか右クリックで行う。日を選ぶ操作でダイアログが開くことを防ぐためである。
    const lane = e.target.closest('.lane');
    if (lane && !e.target.closest('.blk')) {
        if (calDay !== lane.dataset.day) { calDay = lane.dataset.day; await drawCal(); }
        return;
    }
    const ad = e.target.closest('.ad');
    if (ad) {
        // Mac の予定表の予定は、修正や削除を選ぶ画面を開く（依頼 754）。
        // `data-at` の値が予定の識別子で、ノートのパスとしては開けないためである。
        if (ad.classList.contains('here') && ad.dataset.at) { await hereEdit(ad.dataset.at, dayOfEl(ad)); return; }
        if (ad.dataset.at) { calShut(); await openNote(ad.dataset.at); }
        else say('外部の予定表の予定のため、amber では編集できません');
        return;
    }
    const blk = e.target.closest('.blk');
    if (blk) {
        if (blk.classList.contains('here')) { await hereEdit(blk.dataset.at, dayOfEl(blk)); return; }
        if (!blk.dataset.at) { say('外部の予定表の予定のため、amber では編集できません'); return; }
        calShut();
        await openNote(blk.dataset.at);
        return;
    }
    if (e.target.closest('.today')) {
        const now = new Date();
        calMonth = { y: now.getFullYear(), m: now.getMonth() + 1 };
        calDay = ymd(now.getFullYear(), now.getMonth(), now.getDate());
        await drawCal();
        return;
    }
    if (e.target.closest('.add')) { await calAdd(calDay); return; }
    const cell = e.target.closest('.d[data-day]');
    if (cell) { calDay = cell.dataset.day; await drawCal(); }
}


/* ダブルクリックと右クリックの処理（依頼 494）。どの表示形式でも、何もない場所では予定を登録し、予定の上では予定を修正する。
 * ダブルクリックはすぐに実行し、右クリックはメニューを表示してから実行する。 */

/// 押下した場所が示す日と時刻を返す（`{ day, at }`。at は無いこともある）。
function calSpotAt(e) {
    const lane = e.target.closest('.lane');
    if (lane) {
        const r = lane.getBoundingClientRect();
        const m = Math.max(0, Math.min(23 * 60 + 45, Math.floor((e.clientY - r.top) / HOUR_PX * 4) * 15));
        return { day: lane.dataset.day, at: String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') };
    }
    const track = e.target.closest('.crowd .track');
    if (track) {
        if (calView === 'day') {
            const r = track.getBoundingClientRect();
            const m = Math.max(0, Math.min(23 * 60 + 45, Math.floor((e.clientX - r.left) / CROWD_HOUR * 4) * 15));
            return { day: calDay, at: String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') };
        }
        const cell = e.target.closest('.crowd .cell');
        return { day: cell ? cell.dataset.day : calDay, at: '' };
    }
    const cell = e.target.closest('.d[data-day]');
    if (cell) return { day: cell.dataset.day, at: '' };
    const col = e.target.closest('.allday > div[data-day]');
    if (col) return { day: col.dataset.day, at: '' };
    return null;
}

/// 要素が並んでいる日を返す（月のセル・週と日の列・並べて表示のセル）。
/// 見つからない場合は空を返し、呼び出し側は識別子だけで予定を探す。
function dayOfEl(node) {
    const d = node && node.closest('[data-day]');
    return d ? d.dataset.day : (node && node.dataset.day) || '';
}

function calItemAt(e) {
    const it = e.target.closest('.ev, .blk, .ad, .crowd .bar, .crowd .chip, .crowd .span');
    if (!it) return null;
    const kind = ['here', 'away', 'team', 'note', 'once', 'repeat'].find((k) => it.classList.contains(k)) || '';
    return { el: it, kind, at: it.dataset.at || '' };
}

/// Mac の予定表の予定は修正の画面を開き、ノートの予定はノートを開き、参照のみの予定は内容を表示する。
async function calEditItem(item, at) {
    if (item.kind === 'here' && item.at) { await hereEdit(item.at, dayOfEl(item.el)); return; }
    if (item.at) { calShut(); await openNote(item.at); return; }
    const got = evOf(item.el);
    if (got) { popEvent(got, at || { x: 300, y: 300 }); return; }
    say(item.kind === 'team' ? 'チームの予定表は参照のみです' : '外部の予定表の予定のため、amber では編集できません');
}

el('cal').addEventListener('dblclick', async (e) => {
    const item = calItemAt(e);
    if (item) { e.preventDefault(); await calEditItem(item, { x: e.clientX, y: e.clientY }); return; }
    const spot = calSpotAt(e);
    if (!spot) return;
    e.preventDefault();
    calDay = spot.day;
    await calAdd(spot.day, spot.at || undefined);
});

el('cal').addEventListener('contextmenu', async (e) => {
    const at = { x: e.clientX, y: e.clientY };
    // 段の名前を右クリックしたときは、段の色や呼び名を変えるメニューを表示する（依頼 498）。
    const who = e.target.closest('.crowd .rows .who');
    if (who && who.dataset.key) {
        e.preventDefault();
        const key = who.dataset.key;
        const now = who.closest('.ln').style.getPropertyValue('--lane').trim();
        const 名 = who.textContent.trim();
        const rows = [
            { name: '上へ', run: () => moveLane(key, -1) },
            { name: '下へ', sep: true, run: () => moveLane(key, 1) },
        ];
        // 段の呼び名を変える項目（依頼 563）。空にすると、CSV に書き出された名前に戻る。
        rows.push({
            name: '呼び名を変える',
            sub: calNames[key] ? 'いまは「' + calNames[key] + '」' : '空にすると元に戻ります',
            sep: !key.startsWith('team:'),
            run: async () => {
                const got = await askText('この段の呼び名', calNames[key] || 名,
                    '空にすると、書き出された名前に戻ります');
                if (got === null) return;
                const to = got.trim();
                calNames = { ...calNames };
                if (to && to !== 名) calNames[key] = to; else delete calNames[key];
                window.amber.remember({ calNames });
                await drawCal();
            },
        });
        // 「自分はこの人」は、チームの段だけに表示する（依頼 562）。
        // ほかの段の予定は、指定しなくても日・週・月に表示されるためである。
        if (key.startsWith('team:')) {
            rows.push({
                name: calMe === key ? '自分の指定をやめる' : '自分はこの人',
                // 指定をやめると、日・週・月にチームの予定を表示しなくなる（依頼 562・732・`calShown`）。
                sub: calMe === key ? '日・週・月にチームの予定を出さなくなります（並べて表示では全員を見られます）'
                    : '日・週・月は、この人の予定だけになります',
                sep: true,
                run: async () => {
                    calMe = calMe === key ? '' : key;
                    window.amber.remember({ calMe });
                    say(calMe ? 名 + ' を自分にしました（日・週・月はこの人の予定だけ）'
                        : '自分の指定をやめました');
                    await drawCal();
                },
            });
        }
        // 段の色の選択肢は、予定と同じ8色にする（依頼 748）。
        popMenu(rows.concat(CAL_COLORS.map(([h, n]) => ({
            name: (h === now ? '● ' : '　 ') + n + '（' + 名 + '）',
            run: async () => { calColors = { ...calColors, [key]: h }; window.amber.remember({ calColors }); await drawCal(); },
        }))), at);
        return;
    }
    const item = calItemAt(e);
    const spot = calSpotAt(e);
    if (!item && !spot) return;
    e.preventDefault();
    const rows = [];
    if (item) {
        if (item.kind === 'here' && item.at) {
            rows.push({ name: '予定を修正する', run: () => hereEdit(item.at, dayOfEl(item.el)) });
            rows.push({ name: '予定を削除する', run: async () => {
                if (!await askYes('この予定を削除しますか')) return;
                // どの回かを日付で指定する（`hereEdit` のコメントを参照・依頼 754）。
                const d = dayOfEl(item.el);
                const one = calSlots.find((s) => s.kind === 'here' && s.path === item.at && s.day === d);
                const got = await window.amber.cal(['drop', item.at, one ? one.first : '']);
                if (!got || got.error) { say('削除できません: ' + (got?.error || '応答がありません')); return; }
                await drawCal();
            } });
        } else if (item.at) {
            rows.push({ name: 'ノートを開く', run: () => calEditItem(item) });
        } else {
            rows.push({ name: item.kind === 'team' ? 'チームの予定（参照のみ）' : '外部の予定（参照のみ）', dim: true });
        }
    }
    const day = spot ? spot.day : calDay;
    const when = spot && spot.at ? dayName(day) + ' ' + spot.at : dayName(day);
    rows.push({ name: when + ' に予定を追加', sep: rows.length > 0, run: () => { calDay = day; return calAdd(day, spot && spot.at ? spot.at : undefined); } });
    popMenu(rows, at);
});

// 表示の設定（依頼 494）。どの予定表を表示するか・土日を表示するか

/// 保存しておいたグループカレンダーを読む（依頼 538・731）。名前があれば、id が空でも使う。
/// 招待された側は Google 側の id を持たず、id を条件にすると、起動のたびにグループの設定が外れるためである。
function groupOf(saved) {
    const g = saved && saved.group;
    if (!g || typeof g.name !== 'string' || !g.name) return null;
    return { id: typeof g.id === 'string' ? g.id : '', name: g.name };
}

async function findGroupCal() {
    // 会社向けのビルドには、グループの機能そのものが無い（依頼 602）。
    if (OFFICE) return;
    if (groupCal || groupAsked || !hereOn) return;
    let names = [];
    try {
        const got = await window.amber.cal(['calendars']);
        names = (got && got.calendars) || [];
    } catch { return; }
    if (!names.includes(GROUP_NAME)) return;
    groupAsked = true;
    window.amber.remember({ groupAsked: true });
    if (!await askYes('「' + GROUP_NAME + '」というカレンダーが見つかりました。\n\n'
        + 'グループカレンダーとして使いますか。\n'
        + 'このカレンダーの予定が、グループの予定として色分けされます。')) return;
    // id は空にする。招待された側は、Google 側の id を取得できないためである。
    // 招待と削除は、カレンダーを作成した人の端末で行う。
    groupCal = { id: '', name: GROUP_NAME };
    // 使うと決めた直後も「グループ」の予定を表示する（依頼 737）。
    calSide = 'group';
    window.amber.remember({ group: groupCal, calSide });
    await drawCal();
    say('「' + GROUP_NAME + '」をグループカレンダーとして使います');
}

/// Mac の予定表の一覧を、画面に表示する1行の文言（core の `callist` が作成する）にして返す（依頼 705）。
/// `shelves` を返さない古い `amber-cal` の場合は、取得元を付けずに名前だけで作る。
async function calShelves(got) {
    const shelves = (got && got.shelves)
        || ((got && got.calendars) || []).map((c) => ({ title: c, source: '', writable: true }));
    if (!shelves.length) return [];
    const out = await window.amber.call('callist', { rows: shelves, group: groupCal ? groupCal.name : '' });
    return (out && out.rows) || [];
}

/// 予定表の一覧を返す。自分のノート・Mac の予定表・ほかの予定表・チームの予定表を含む。
async function calSources() {
    const out = [{ key: 'me', name: '自分のノート（日付を書いたノート）' }];
    if (hereOn) {
        // Mac の予定表には、iCloud や Gmail などの取得元も表示する（依頼 705）。
        // 同じ名前の予定表を、利用者が区別できるようにするためである。
        const got = await window.amber.cal(['calendars']);
        for (const r of await calShelves(got)) out.push({ key: r.key, name: r.name });
    }
    for (const a of away) out.push({ key: 'away:' + a.name, name: a.name + '（「カレンダー設定追加」で追加したもの）' }); // iPhone 版と同じ文言（依頼 740）
    for (const w of teamPeople) {
        const key = 'team:' + (w.mail || w.name);
        out.push({ key, name: laneName(key, w.name) + '（チーム）' });
    }
    // 非表示にしているが一覧に無いもの（すでに無い予定表）も表示する。表示しないと、非表示を解除できなくなるため。
    for (const k of calHide) if (!out.some((x) => x.key === k)) out.push({ key: k, name: k.replace(/^[a-z]+:/, '') });
    return out;
}

/// 端末の予定表を1件も取得できない場合の文言。最も多い原因は、許可が無いことである。
const NO_SHELF = 'この Mac の予定表を読み込めませんでした。'
    + '「システム設定」→「プライバシーとセキュリティ」→「カレンダー」で、ambər を許可してください';

/// グループとして扱う予定表を、Mac の予定表から選ばせる（依頼 750）。amber が作成した予定表以外は、id を空で保存する。
/// 前のグループの絞り込みで予定が隠れないよう、選び直したら絞り込みを「両方」に戻す（依頼 707）。
async function pickGroupShelf() {
    const got = await window.amber.cal(['calendars']);
    const shelves = await calShelves(got);
    if (!shelves.length) { say(NO_SHELF); return; }
    const now = groupCal ? groupCal.name : '';
    const pick = await askPick('グループの予定表', [{ name: (now ? '　 ' : '● ') + 'なし', value: '*none' }]
        .concat(shelves.map((r) => ({ name: (r.title === now ? '● ' : '　 ') + r.name, value: r.title }))),
        '選んだ予定表の予定を、グループの予定として色分けします', true);
    if (pick === null) return;
    groupCal = pick === '*none' ? null
        : { id: groupCal && groupCal.name === pick ? groupCal.id : '', name: pick };
    calSide = 'both';
    window.amber.remember({ group: groupCal, calSide });
    say(groupCal ? '「' + pick + '」をグループの予定表にしました' : 'グループの予定表をなしにしました');
}

async function cmdCalSettings() {
    for (;;) {
        const rows = (await calSources()).map((c) => ({
            name: (calHide.includes(c.key) ? '　　' : '✓　') + c.name,
            sub: calHide.includes(c.key) ? '表示していません' : '',
            value: c.key,
        }));
        rows.push({ name: (calWeekend ? '✓　' : '　　') + '土日表示', value: '*weekend', sub: calWeekend ? '' : '月〜金のみ表示しています' });
        rows.push({ name: 'カラー設定：' + (calHereColor ? colorName(calHereColor) : 'リーフ（既定）'), value: '*color', sub: '押下すると選択できます' });
        // 予定表ごとの色を選ぶ項目（依頼 711）。初期設定では、Mac の予定表に設定されている色を使う。
        if (hereOn) {
            rows.push({ name: '予定表の色', value: '*shelfcolor',
                sub: 'はじめはこの Mac が持っている色で塗ります。予定そのものに色を指しているものは、そちらが優先されます' });
        }
        // グループにする予定表を選ぶ項目（依頼 750）。会社向けのビルドには表示しない（依頼 602）。
        if (hereOn && !OFFICE) {
            rows.push({ name: 'グループの予定表：' + (groupCal ? groupCal.name : 'なし'), value: '*group',
                sub: '選んだ予定表の予定を、グループの予定として扱います' });
        }
        rows.push({ name: '表示する時間帯：' + calFrom + '時 〜 ' + calTill + '時', value: '*hours',
            sub: '「日」「週」「並べて」に表示する時間の幅です。狭くするほど、予定が1件ずつ読みやすくなります' });
        const pick = await askPick('カレンダー表示設定', rows, '押下すると表示・非表示を切り替えます。閉じるまで続けて選択できます', true);
        if (pick === null) break;
        if (pick === '*weekend') { calWeekend = !calWeekend; window.amber.remember({ calWeekend }); continue; }
        if (pick === '*group') { await pickGroupShelf(); continue; }
        if (pick === '*hours') {
            // 開始時刻を選ばせてから、終了時刻を選ばせる。終了時刻の選択肢には、開始時刻より後の時刻だけを表示する。
            const hh = (n) => ({ name: n + '時', value: String(n) });
            const a = await askPick('表示する時間帯（開始）', Array.from({ length: 13 }, (_, i) => hh(i))
                .map((r) => (Number(r.value) === calFrom ? { ...r, name: '● ' + r.name } : { ...r, name: '　 ' + r.name })), '', true);
            if (a === null) continue;
            const from = Number(a);
            const b = await askPick('表示する時間帯（終了）',
                Array.from({ length: 24 - from }, (_, i) => hh(from + i + 1))
                    .map((r) => (Number(r.value) === calTill ? { ...r, name: '● ' + r.name } : { ...r, name: '　 ' + r.name })), '', true);
            if (b === null) continue;
            calFrom = from;
            calTill = Number(b);
            window.amber.remember({ calFrom, calTill });
            continue;
        }
        if (pick === '*color') {
            const c = await askPick('カラー設定（個人カレンダーの色）', CAL_COLORS.map(([h, n]) => ({
                name: (h === (calHereColor || '#2f8a52') ? '● ' : '　 ') + n, value: h,
            })), '', true);
            if (c !== null) { calHereColor = c; window.amber.remember({ calHereColor }); paintHereColor(); }
            continue;
        }
        if (pick === '*shelfcolor') {
            // 予定表を選ばせてから、色を選ばせる。
            await refreshShelfColors(true);
            const got = await window.amber.cal(['calendars']);
            const shelves = await calShelves(got);
            if (!shelves.length) { say(NO_SHELF); continue; }
            const which = await askPick('予定表の色（予定表を選択）',
                shelves.map((r) => ({
                    name: r.name, value: r.title,
                    sub: calShelfColors[r.title] ? '選んだ色: ' + colorName(calShelfColors[r.title]) : '',
                })), '押下すると色を選択できます', true);
            if (which === null) continue;
            const now = shelfHex(which);
            const c = await askPick('「' + which + '」の色', CAL_COLORS.map(([h, n]) => ({
                name: (h === now ? '● ' : '　 ') + n, value: h,
            // Mac の予定表の色に戻す選択肢を加える。
            })).concat([{ name: '　 この Mac の色にもどす', value: '*reset' }]), '', true);
            if (c === null) continue;
            if (c === '*reset') delete calShelfColors[which];
            else calShelfColors[which] = c;
            window.amber.remember({ calShelfColors });
            if (calOn) await drawCal();
            continue;
        }
        calHide = calHide.includes(pick) ? calHide.filter((k) => k !== pick) : calHide.concat(pick);
        window.amber.remember({ calHide });
    }
    if (calOn) await drawCal();
}

// ほかの予定表（依頼 456）

/// 購読している予定表（`[{ url, name }]`）。端末の設定（`amber.json`）だけに保存し、ノートと `.amber/` には書かない。
/// URL を知っている人は予定をすべて読めるため、同期で伝わることを防ぐ。
let away = [];
/// ほかの予定表から取得した予定。表示を更新するたびに空にし、月ごとに取得し直す。
let awaySlots = [];

/// 購読する予定表を1つ追加する。
async function cmdSubscribe() {
    const typed = await askText('カレンダー設定追加', '',
        'Google カレンダーなら「設定 → カレンダーの統合 → 非公開 URL（iCal 形式）」');
    if (typed === null || !typed.trim()) return;
    // `webcal://` の URL も受け付ける（依頼 725）。iCloud の公開カレンダーの共有リンクで使われる形式のためである。
    // URL の変換は、iPhone 版と同じく core（`icsurl`）が行う。
    const url = (await window.amber.call('icsurl', { url: typed })).url;
    say('取得しています');
    const got = await window.amber.fetchPage(url.trim(), 'calendar');
    if (!got || got.error) { say('インポートできません: ' + (got?.error || '応答がありません')); return; }
    let name = '';
    try {
        const out = await window.amber.call('ics', {
            text: got.html, year: 2026, month: 1,
        });
        name = out.name || '';
    } catch (e) {
        say('予定表ではないようです: ' + why(e));
        return;
    }
    away = away.filter((a) => a.url !== url.trim());
    away.push({ url: url.trim(), name: name || readableUrl(url.trim()).slice(0, 40) });
    window.amber.remember({ away });
    say('「' + (name || '外部の予定表') + '」を追加しました');
    if (!el('cal').hidden) await drawCal();
}

/// 購読している予定表の一覧を表示し、選んだ予定表の購読をやめる。
async function cmdUnsubscribe() {
    if (!away.length) { say('読んでいる予定表はありません'); return; }
    const pick = await askPick('カレンダー設定解除',
        away.map((a) => ({ name: a.name, sub: readableUrl(a.url).slice(0, 60), value: a.url })),
        '選ぶと、カレンダーの同期が止まります（同期先の予定表は何も変わりません）', true);
    if (pick === null) return;
    away = away.filter((a) => a.url !== pick);
    window.amber.remember({ away });
    say('読むのをやめました');
    if (!el('cal').hidden) await drawCal();
}

/// 指定した月の予定を、購読している予定表から取得する。
/// 取得できない予定表があっても、残りの予定表の予定は返す。
async function awayFor(y, m) {
    const out = [];
    for (const a of away) {
        try {
            const got = await window.amber.fetchPage(a.url, 'calendar');
            if (!got || got.error) continue;
            const rows = await window.amber.call('ics', { text: got.html, year: y, month: m });
            for (const r of rows.days || []) out.push({ ...r, from: a.name });
        } catch { /* 取得できなかった予定表は飛ばす */ }
    }
    return out;
}


/// Mac の予定表を使えるか。null は、許可をまだ確認していない状態である。
let hereOn = null;

/// Mac の予定表の許可を確認する。許可の理由が伝わるように、起動時ではなくカレンダーを開いたときに行う。
/// 拒否された場合は、次に開いたときに再び確認する。システム設定で許可すると、再起動せずに使えるためである（依頼 733）。
async function hereAsk() {
    if (hereOn === true) return true;
    const got = await window.amber.cal(['ask']);
    hereOn = !!(got && got.ok);
    return hereOn;
}

/// Mac の予定表から、一か月分の予定を取得する。読み込めない場合は空を返し、ほかの予定の表示は続ける。
async function hereFor(y, m) {
    if (!hereOn) return [];
    const got = await window.amber.cal(['month', y, m]);
    if (!got || got.error) return [];
    return hereSlots(got.days || [], y, m);
}

/// 補助プログラムが返した予定（1件1行）を、core（`calspread`）で日ごとの予定に変換する（依頼 718）。
/// メモ欄（`notes`）は色とタグの読み取りに使い、終了時刻（`to`）は週と日の表で長さの表示に使う。
async function hereSlots(rows, y, m) {
    const pad = (n) => String(n).padStart(2, '0');
    const from = y + '-' + pad(m) + '-01';
    const to = y + '-' + pad(m) + '-' + pad(new Date(y, m, 0).getDate());
    const events = rows.map((r) => ({
        start: r.day, at: r.at || '', end: r.end || r.day, endAt: r.to || '', allDay: !!r.allDay,
    }));
    let got;
    try { got = await ask('calspread', { from, to, events }); } catch { return []; }
    return (got.slots || []).map((s) => {
        const r = rows[s.i];
        // 終了時刻は core が決める（`month::slot_end`・依頼 807）。日をまたぐ予定の初日は、`24:00` までにする。
        return {
            day: s.day, at: s.at || null, to: s.to || null, title: r.title,
            // ノートのパスの代わりに、OS が付けた予定の識別子を入れる。予定の修正に使う。
            path: r.id, kind: 'here', place: r.place, from: r.from, notes: r.notes || '',
            // 予定そのものの開始と終了（依頼 754）。修正の画面の初期値と、繰り返しの予定の回の指定（`first`）に使う。
            // `day` は表示する日で、日をまたぐ予定では二日目以降の日付にもなる。
            first: r.day, firstAt: r.at || '', last: r.end || r.day, lastAt: r.to || '',
            allDay: !!r.allDay,
        };
    });
}
