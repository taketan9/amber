'use strict';
// カレンダー：予定・月と週と日の表・チーム・グループ・不在・通知。

// カレンダー（依頼 453）

/// 表示している月と、選択している日。**カレンダーを開くたびに今月へ戻さない。**
/// 先の予定を確認しに来た利用者を、閉じて開くたびに今日の表示へ戻さないため。
let calMonth = null;
let calDay = null;
/// 表示の種類（`month` / `week` / `day`）。**選択した種類を保存する。** 週の表示を使う利用者を、
/// 開くたびに月の表示へ戻さないため（依頼 468）。
let calView = 'month';
/// **並べて表示**（依頼 471・名前は依頼 527 で変更）。日と週の表示のときだけ
/// 適用される。月の表を人ごとに分けると、一人分のセルが文字より小さくなるため。
/// この設定も保存する。**「グループカレンダー」とは呼ばない。** その名前は、
/// グループと共有している予定表のほうに使っているため。
let calGroup = false;
/// グループカレンダー（依頼 525）。`{ id, name }` か null。**この環境に保存する**
/// （`amber.json` の `group`）。`calendar.app.created` には予定表の一覧を読む権限が無く、
/// 名前から探し直せないため、保存していなければ「まだ無い」と同じ扱いになる。
let groupCal = null;
/// 表示している予定（依頼 529）。`'me'`（自分だけ）／`'group'`／`'both'`。
/// **初期設定は両方**（本人が決めた）。グループカレンダーが無ければ、絞り込む対象が無いので
/// 絞り込みのボタン（自分だけ／グループ／両方）も表示しない。選択できないものを表示しないため。
let calSide = 'both';
/// 見つけたグループカレンダーについて、一度確認したか（依頼 538）。
/// **断った利用者に毎回確認しないため。**
let groupAsked = false;
/// グループカレンダーを作成するときの名前（本人が決めた）。**Google カレンダーにも、
/// 端末のカレンダーにも、グループ全員の画面にもこの名前で表示される。**
const GROUP_NAME = 'ambər グループ';
/// 表示しない人（人ごとの列のキー）。**全員を並べると読めないため。** 十五人の列から
/// 三人を探すのは、目で行う作業としては負担が大きい（依頼 473）。この設定も保存する。
let calHide = [];
/// 土日を表示するか（本人が決めた・設定で選択する）。初期設定では表示する。
let calWeekend = true;
/// この Mac の予定の色（依頼 498・本人「オレンジっぽい色が好き」）。初期設定は淡い緑。
let calHereColor = '';
/// 人ごとの色（全員の表・人ごとの列のキー → 色）。決めていない人には名前から一つ選ぶ。
let calColors = {};

/// 選択できる色。**名前で呼べる八色**（依頼 540・本人が名前を決めた）。明るい背景
/// でも暗い背景でも読める濃さにする。
///
/// **十色から二色を除いた**（本人が決めた）。青は水色と、オレンジは赤と似ていて、
/// 小さな一行になると区別できないため。選択できる数が多いほど利用者が迷うので、
/// 数は少ないほうがよい。
///
/// **青を除いたので、青は、ほかの予定表（`away`）の予定だけの色になる。** 利用者のタグに青が
/// 無いので、青い予定は「自分では編集できない予定」だと分かる。
const CAL_COLORS = [
    ['#e0669c', 'ローズ'], ['#d9a400', 'アンバー'], ['#2f8a52', 'リーフ'],
    ['#8e5cb3', 'バイオレット'], ['#1fa3a3', 'シアン'], ['#c0392b', 'カーマイン'],
    ['#7a5c3a', 'セピア'], ['#5a6b7f', 'スレート'],
];
const colorName = (hex) => (CAL_COLORS.find(([h]) => h === hex) || [])[1] || hex;
/// 色の名前から色そのものへ（依頼 702）。知らない名前の場合は空を返す。
/// 意図しない色で塗るより、通常の色のままのほうがよいため。
const colorHex = (name) => (CAL_COLORS.find(([, n]) => n === name) || [])[0] || '';
/// 予定表ごとの色の**上書き**（依頼 711）。`予定表の名前 → #rrggbb`。
/// ここに無い予定表は、この Mac が持っている色をそのまま使う。
let calShelfColors = {};
/// この Mac が予定表ごとに持っている色（`amber-cal` から読む）。
let osShelfColors = {};

/// 予定表の色を読み直す（依頼 711）。
///
/// **一度読んだ色は保持する。** 月を移動するたびに読み直すと、`amber-cal` を
/// 予定の取得と色の取得で二回呼ぶことになるため。予定表の色はめったに
/// 変わらないので、設定で選び直したときだけ `force` で読み直す。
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

/// その予定表を表示する色を返す（`#rrggbb`。決まらなければ空）。
/// **利用者が選んだ色を、この Mac の予定表の色より優先する。**
function shelfHex(title) {
    if (!title) return '';
    return calShelfColors[title] || osShelfColors[title] || '';
}

/// **予定の表示色を、読み込むときに決めておく**（依頼 711）。
///
/// 色を決めるのは core（`caltint`）である。この関数は、**同じ答えになる組み合わせを
/// 二度問い合わせない**ことだけを行う。予定の数だけ別のプロセスと通信しないため。
/// iPhone 版の `paintAll` と同じ処理である。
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

/// ノートに書いてある色を、予定のラベルと行に付ける（依頼 702・711）。
///
/// **色の優先順位を決めるのは core**（`caltint`）である。読み込むときに決めて
/// `paint` に入れてある。この関数は、色が決まっている予定に style を足すだけである。
///
/// 青と自分の色には style を足さない。これらの色は CSS が持っていて、明るい配色と
/// 暗い配色で濃さが変わる（`--cal-here`）ため。ここで `#rrggbb` に固定すると、
/// 配色を切り替えても濃さが変わらなくなる。
///
/// `paint` が空になるのは、core に問い合わせられなかったときである。その場合は
/// 依頼 702 の決まりでここで色を決める。色が付かないより、依頼 702 の決まりで決めた色を付けるほうがよいため。
function evPaint(s) {
    if (s.paint === 'event' || s.paint === 'shelf') {
        return s.paintHex ? ' style="color:' + escapeAttr(s.paintHex) + '"' : '';
    }
    if (s.paint) return '';
    const hex = colorHex(s.color || '');
    return hex ? ' style="color:' + escapeAttr(hex) + '"' : '';
}
/// 人やタグに自動で割り当てる五色。並んだ順にローズ・アンバー・リーフ・
/// バイオレット・シアンを割り当て、六人目は再びローズにする。
/// 利用者が「見栄えのよい五色に絞り、五人を超えたら繰り返す」と決めたため。
///
/// **五色に青を入れない**（依頼 540）。青そのものを自動の色から外したため。
const LANE_COLORS = ['#e0669c', '#d9a400', '#2f8a52', '#8e5cb3', '#1fa3a3'];
/// その段（人ごとの行）の色を返す。決めてあればその色、無ければ**並んだ順**で五色を割り当てる。
function laneColor(key, n) {
    if (calColors[key]) return calColors[key];
    return LANE_COLORS[(Number(n) || 0) % LANE_COLORS.length];
}
function paintHereColor() {
    if (calHereColor) document.documentElement.style.setProperty('--cal-here', calHereColor);
    else document.documentElement.style.removeProperty('--cal-here');
}

/// 表示する予定だけを残す（隠した予定表の予定を除く）。**どの表示形式でも同じ関数**を
/// 通す。月の表示だけ予定表を隠せていない、という不整合を防ぐため。ノートの予定は除かない。
/// **誰の用事かを示すタグ**（依頼 539）を、予定の `notes` からまとめて読む。
///
/// タグはメモ欄のいちばん最後の行に置く。**メモ欄のどこを読むかは core**
/// （`caltag`）が決める。ここで切り出すと、デスクトップ版と iPhone 版で読み方が二つになるため。
///
/// **core には一度で問い合わせる。** 月の表には予定が何十件も並ぶので、一件ずつ
/// 問い合わせると、その数だけ通信が発生するため。
async function readCalTags(slots) {
    // **色も、同じ一度の問い合わせで読む**（依頼 702・甲）。誰の用事かのタグは
    // グループの予定にしか入らないが、色は自分だけの予定にも入るため。
    // **ほかの予定表（`away`）のメモは読まない。** amber が読む理由が無いため。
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

/// **その予定の確定の度合いを、ラベルの見た目で示す**（依頼 561）。
///
/// チームの予定表は「いつなら空いているか」を読むためのものである。**仮の予定が
/// 確定の予定と同じ見た目で並ぶと、空き時間を読み取れない**（取り決めの `show_as`）。
/// 見た目の種類を増やしすぎないよう、足すのは一つだけにする。**仮（`tentative`）は
/// 点線の枠**で表示する。休み（`oof`）や在宅（`workingElsewhere`）はタイトルに書かれて
/// いるので、色や形は変えない。**空き（`free`）はそもそも表示しない**
/// （依頼 471・core が除外する）。
///
/// 中身の見えない予定（`shut`）は縞模様で表示する（依頼 471）。これは確定の度合いとは
/// 別の意味で、「中身を公開されていない」ことを示し、「決まっていない」ことではない。
const evMark = (s) => (s.shut ? ' shut' : '') + (s.show === 'tentative' ? ' soft' : '');

/// **表示した予定のラベルから、元の予定を取得できるようにする**（依頼 574）。
///
/// パス（`data-at`）だけでは足りない。**参照のみの予定にはパスが無い**ため、
/// パスだけでは、押下されたときに表示する予定を特定できない。表示するたびに番号を振り直す
/// （古い番号が残っても、次に表示した時点で消える）。
let calMarks = [];
const evId = (s) => ' data-ev="' + (calMarks.push(s) - 1) + '"';
const evOf = (el) => (el && el.dataset.ev ? calMarks[Number(el.dataset.ev)] : null);

/// そのタグの色（依頼 539）。
///
/// **利用者が色を決めていなければ、自動の色を順に割り当てる。** 設定を開かなくても
/// 色分けされた表を参照できるようにし、使う前に色を決めさせないため。決めた色は
/// `calColors` に保存し、この端末だけが保持する（`みんなの表` の人ごとの色と同じ仕組み）。
const tagKey = (t) => 'tag:' + t;
let tagOrder = [];
function tagColor(t) {
    const key = tagKey(t);
    if (calColors[key]) return calColors[key];
    if (!tagOrder.includes(t)) tagOrder.push(t);
    return LANE_COLORS[tagOrder.indexOf(t) % LANE_COLORS.length];
}

/// **段（人ごとの行）の並び順**（依頼 562・本人「上下を並べ替えられるようにしたい」）。
///
/// キーを並べた一覧である。一覧にある段が**この順で先に**並び、一覧に無い段は
/// 従来の決まり（自分 → 人のタグ → この端末 → ほかの予定表 → チーム、同じ
/// 種類なら名前順）で後ろに続く。**知らない人が増えても、利用者が決めた並びは
/// 崩れない**ようにするため（CSV は毎日書き換わるので、名前で固定すると、いなくなった人の位置が空く）。
let calOrder = [];

/// **段に利用者が付けた表示名**（依頼 563・本人「僕の予定は『予定表』という名称で
/// 出力されていそう」）。
///
/// Outlook は**自分の予定表**の表示名を「予定表」と返す。本来は書き出す側（crmaine）で
/// 直すものだが、**amber の側でも表示名を付けられるようにしておく**。同姓の人が二人いる
/// 場合にも使えるうえ、書き出す側が何を返すかは amber の側では決められないため。
///
/// **キーはメールアドレスである。** 名前が変わっても、予定との対応が変わらないようにするため
/// （`docs/team-csv.ja.md` の取り決めで、名前は変わりうるとしている）。
let calNames = {};
const laneName = (key, was) => calNames[key] || was;

/// **どれが自分か**（依頼 562・本人「日・週・月は僕じゃない人の予定に
/// なってそうだ」）。
///
/// チームの予定表は**人ごとの表**なので、日・週・月の表示に全員分を重ねると、
/// 自分の予定が他人の予定に埋もれる。そのため、日・週・月には自分の予定だけを表示すると
/// 本人が決めた。**「並べて表示」は対象外**である（全員を参照するための画面のため）。
/// 空の場合は、従来どおり全員を表示する。
let calMe = '';

/// この端末で表示したことのあるタグ（依頼 544）。**タグを選択肢として出すために保持する。**
/// 毎回名前を入力させないため。予定から読み取ったタグと、利用者が追加したタグの両方を持つ。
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

/// タグの色を、予定の一行に付ける（依頼 539）。
///
/// **タグが一人分ならその人の色にし、二人以上なら左端の色の帯を人数分に分ける。**
/// 二人の用事をどちらか片方の色にすると、誤った情報を表示することになるため。
/// タグが無ければ色を付けず、従来の取得元ごとの色のままにする。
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

/// その予定は、グループカレンダーのものか（依頼 529）。
///
/// **予定表の名前で判定する。** EventKit が返すのは端末側のカレンダーの名前で、
/// Google のカレンダー id ではないため。利用者が Google の画面で名前を変えた場合は、
/// amber が保存している名前を更新するまで判定できない（`calGet` で名前を取得し直せる）。
/// **判定する処理は、この一か所だけ**にする。
function inGroup(s) {
    return !!groupCal && s.kind === 'here' && s.from === groupCal.name;
}

/// 表示する予定を返す。非表示にした人の予定を除き、**自分だけ／グループの絞り込み**を適用する。
///
/// ノートに書いた予定は「自分だけ」の予定として扱う。共有フォルダのノートでも、
/// カレンダーとしてはこの端末の予定なので、グループ側には表示しない。
function calShown() {
    return calSlots.filter((s) => {
        if (s.kind !== 'note' && calHide.includes(whoOf(s).key)) return false;
        // **日・週・月の表示に、他人の予定を混ぜない**（依頼 562・566）。
        //
        // チームの予定表は**人ごとの表**なので、全員分を重ねると自分の予定が
        // 埋もれるうえ、**自分ではない人の予定が自分の欄に表示される**ため。
        //
        // **自分を決めてあれば、その人の予定だけを表示する。決めていなければ一件も
        // 表示しない**（「並べて表示」で参照する）。「全員分」を初期設定にすると、
        // 自分を決めるまで、他人の予定を自分の予定として読むことになるため。
        // この処理は日・週・月の表示だけが通り、「並べて表示」は通らない（「並べて表示」は
        // `calSlots` を直接読む）。そのため、全員を参照する画面は全員分のまま表示される。
        if (s.kind === 'team' && whoOf(s).key !== calMe) return false;
        if (!groupCal || calSide === 'both') return true;
        return calSide === 'group' ? inGroup(s) : !inGroup(s);
    });
}
/// 表示する日だけを返す（土日を隠す設定なら平日だけ）。
function calDaysOf(days) {
    return calWeekend ? days : days.filter((d) => (new Date(d + 'T00:00:00').getDay() + 6) % 7 < 5);
}
/// その月の予定（core の `month` が返した値のまま）。
let calSlots = [];
/// **カレンダーは、ノートと並ぶ画面の一つとして表示する**（依頼 478）。
///
/// ダイアログとして上に重ねると**左右の幅が狭くなる**ため。ノートと同じ場所に
/// 表示すれば、全画面（F12）もそのまま使える。予定は短時間だけ開くものではなく、
/// しばらく参照し続けるものなので、ノートと同じ広さで表示する。
let calOn = false;

/// カレンダーを開く。
///
/// **ノートを表示する領域は変更しない。** 画面（表示／コード）はノートのための設定で、
/// カレンダーはノートではないため。カレンダーは上に重ねて表示し、ノートを開くときに閉じる。
async function cmdCalendar() {
    if (!state.root) { say('保存場所がありません'); return; }
    // 招待された側のために、グループカレンダーを一度だけ探す（依頼 538）。
    findGroupCal().catch(() => { /* 見つからなくても、カレンダーを開く処理は止めない */ });
    calOn = true;
    // **開いたときは、常に月の表示にする**（依頼 744・本人が iPhone 版の依頼 697 に
    // そろえると決めた）。カレンダーを開く理由はたいてい「今月の予定の確認」で、前回の
    // 続きではないため。開いているあいだの日・週・月の切り替えは、そのまま使える。
    calView = 'month';
    if (!calMonth) {
        const now = new Date();
        calMonth = { y: now.getFullYear(), m: now.getMonth() + 1 };
        calDay = ymd(now.getFullYear(), now.getMonth(), now.getDate());
    }
    applyView();
    // **左の列の選択も、いま表示している画面に合わせる**（依頼 477）。
    drawRail();
    await hereAsk();
    // **開いたときに、チームの予定表のファイルを読む**（依頼 476）。開いたあとは
    // 日を切り替えても読み直さない。読み直すのは「更新」を押下したときと、毎時十分である。
    if (teamFile && !teamPlans) { await teamLoad(); teamClock(); }
    await drawCal();
}

/// 表示している範囲が含む月の一覧を返す。
///
/// **週は月をまたぐ。** 九月三十日から十月四日までの週で九月の予定だけを
/// 読むと、十月の四日間が空白で表示される。予定が無いのか、読んでいない
/// のかを、画面から区別できなくなるため。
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

/// カレンダーを閉じて、ノートに戻る。**カレンダーを閉じる処理は、この関数だけである。**
function calShut() {
    calOn = false;
    applyView();
    drawRail();
    // **タブのバーを再表示する**（依頼 554）。`applyView` はカレンダーを表示している
    // あいだタブのバーを隠すため、ここで戻さないと、タブが二つあってもカレンダーから
    // 戻ったときにタブのバーが消えたままになる（「閉じる」でも同じ）。
    // 表示するかどうかを決めるのは `drawStrip` だけなので、`drawStrip` を呼ぶ。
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
    // **チームの CSV を読んでいるあいだは、ローカルの予定を集めない**（依頼 734・
    // 本人が「消す（記録どおり）」を選んだ）。CSV に載っている予定がすべてで、
    // CSV に私用の予定は入っていないため。ノートの予定も、Mac の予定表も、
    // ほかの予定表も表示しない。月・週・日の表示も「並べて表示」も、ここで同じ結果になる。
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
        // この Mac の予定表と、ほかの予定表と、チームの予定表を足す。どれかを
        // 読めなくても、自分の予定は表示する。
        calSlots = calSlots.concat(await hereFor(y, m));
        const far = await awayFor(y, m);
        awaySlots = awaySlots.concat(far);
        calSlots = calSlots.concat(far, teamFor(y, m));
    }
    if (bad) say('カレンダーを読めません: ' + bad);
    // 誰の用事かのタグを、まとめて読む（依頼 539）。
    await readCalTags(calSlots);
    // **表示色も、ここで決めておく**（依頼 711）。表示するときに決めると、
    // 予定の数だけ core へ問い合わせることになるため。タグを読んだあとに置くのは、予定に
    // 書いてある色（`s.color`）を確認してから決めるため。
    await paintAll(calSlots);
    calSlots = calSlots.sort((a, b) =>
        a.day.localeCompare(b.day)
        || (a.at ? 0 : 1) - (b.at ? 0 : 1)
        || String(a.at).localeCompare(String(b.at))
        || a.title.localeCompare(b.title));
}

/// カレンダーの上部のボタン（表示形式・絞り込み・グループ）の強調と文字を、今の状態に合わせる。
function calButtons(box) {
    // **いま表示している形式のボタンだけを強調する**（依頼 528・案ア）。並べて表示している
    // 場合は「並べて」を強調する。「並べて」を日・週・月と同じ並びに入れたので、強調するのは一つで済む。
    // 表示する予定の絞り込み（依頼 529）のボタンは、グループカレンダーが無ければ表示しない。
    const side = box.querySelector('.seg.side');
    if (side) {
        side.hidden = !groupCal;
        for (const b of side.querySelectorAll('button')) {
            b.classList.toggle('on', b.dataset.side === calSide);
        }
    }
    const showing = calGroup && calView !== 'month' ? 'crowd' : calView;
    // **対象を `.seg:not(.side)` に限定する。** `.seg button` にすると、直前に付けた
    // 絞り込みのボタンの強調を、このループがすべて外してしまうため
    // （絞り込みのボタンには `data-view` が無いので、必ず強調を外す側になる）。
    for (const b of box.querySelectorAll('.seg:not(.side) button')) {
        b.classList.toggle('on', b.dataset.view === showing);
    }
    // グループカレンダーのボタン。まだ無ければ「グループを作る」、あれば「招待」を表示する。
    // **見出しを表示する処理の中で設定する。** 「みんなの表」を表示する関数の中で設定すると、
    // 押下するまで文字が入らず、**空のボタンが表示される**ため。
    const gb = box.querySelector('.groupbtn');
    if (gb) {
        // **作成したら、カレンダーの上部のボタンの行からボタンを外す。** 作成は一度だけで、そのあとも
        // 表示し続けるとボタンの行がボタン一つ分狭くなり、折り返してしまうため。
        // 「招待」は**グループを表示しているときだけ**表示する。招待が必要になるのは、
        // グループを表示しているときのため。
        // **招待できるのは作成した人だけである。** 招待された側は Google 側の id を持たないので、
        // 共有設定の画面を開けないため（作成した人の端末から招待してもらう）。
        // **会社向けのビルドでは、作成も招待も表示しない**（依頼 602）。外部のサービスで予定を共有する機能のため。
        gb.hidden = OFFICE || (!!groupCal && (calSide !== 'group' || !groupCal.id));
        // **アイコンを添える。** 「＋ 予定を登録する」と同じく、アイコンで機能を示し、
        // 文字で確認できるようにする（依頼 288）。アイコンは左の列の共有と同じ二人の形にする。
        // 同じ機能には同じ形を使うため。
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
    // **件数はカレンダーの上部に表示しない**（依頼 528・案ア）。件数は表を見れば分かるため。
    // 予定が無いときだけ、表の中央にそう表示する。予定が無いのか、読めていないのかを
    // 利用者が区別できないことを防ぐため。
    const plans = calShown().filter((s) => s.kind !== 'note').length;
    const none = box.querySelector('.calnone');
    if (none) {
        none.hidden = plans > 0 || grouped;
        // **予定が表示されない理由を表示する**（依頼 574）。チームの予定表を読めていても、
        // 「自分」を決めていないと、日・週・月には一件も表示されない。理由を表示しないと、
        // 「読めていない」場合と区別できないため。
        none.textContent = !calMe && teamPeople.length
            ? '自分を設定すると、ここに自分の予定が表示されます（「並べて」で名前を右クリック →「自分はこの人」を選択）'
            : '予定はありません';
    }
    // **チームの予定表が、いつ時点のものかを表示する。** チームの予定は、定期的に
    // 置き換わるファイルを読んでいるだけなので、表示しないと古い予定を今の予定として読むため。
    //
    // **この表示が、読み込んだあとの操作の入口になる。** 合言葉は、まだ読み込んでいない人に
    // 機能を見せないためのものなので、**読み込み済みの人には毎回入力させない**。
    // 読み直す・別のファイルにする・読むのをやめる操作は、この表示から行う。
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
    // **週は月曜はじまりにする。** 一覧の並びも週の表示も、月曜から並べる。
    const first = new Date(calMonth.y, calMonth.m - 1, 1);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(calMonth.y, calMonth.m, 0).getDate();
    const today = ymd(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    const cells = [];
    for (let i = 0; i < lead; i += 1) cells.push(null);
    for (let d = 1; d <= days; d += 1) cells.push(ymd(calMonth.y, calMonth.m - 1, d));
    while (cells.length % 7) cells.push(null);
    // 土日を隠す設定なら、七日のうち五日（月〜金）だけを並べる。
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
        // **予定を先に、ノートを後に並べる。** 件数が多くて表示しきれないときに、予定を残すため。
        // 予定として表示しているノートは、重ねて表示しない。
        const sorted = plans.concat(
            mine.filter((s) => s.kind === 'note' && !shown.has(s.path)));
        const chips = sorted.slice(0, 3).map((s) =>
            // **背景を塗った予定が、グループに公開されている予定である**（依頼 529）。
            // 文字の色はタグ（誰の用事か）にだけ使うので、公開されているかどうかは
            // 背景の塗りで示す。10px のマークでは、月の表の一行には小さすぎるため。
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

/// その日を含む週の七日を返す（月曜はじまり）。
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

/// 週と日の表。**時刻を縦に並べる。**
///
/// 高さの基準は一時間 = `HOUR_PX` である。終わりの時刻が無い予定（amber 自身の
/// 予定は開始時刻しか持たない）は、三十分の高さにする。高さが小さすぎて
/// 読めなくなるより、少し大きいほうがよいため。
const HOUR_PX = 56;   // index.html の 3.5rem と合わせる
/// **表示する時間帯**（依頼 562・本人が「設定で決める・初期設定は 8〜19」を選んだ）。
///
/// 会社の予定は朝から夕方に集中していて、深夜の時間帯は使わない。
/// 24 時間分を表示すると、**一時間あたりの高さが半分以下**になり、三十分の会議の件名を
/// 読めなくなるため。8〜19 なら同じ画面の高さで一時間あたりが約二倍になる。
/// **家庭での使い方もあるので、設定で変更できる。**
let calFrom = 8;
let calTill = 19;
/// その時間帯に含まれる時間の一覧（目盛りと列の高さの基準）。
const calHours = () => Array.from({ length: Math.max(1, calTill - calFrom) }, (_, i) => calFrom + i);
/// 上端からの位置（分 → px）。**時間帯の開始時刻を 0 とする。**
const calTop = (m) => ((m - calFrom * 60) / 60) * HOUR_PX;

// **時間が重なる予定は、横に分けて並べる**（依頼 574・本人「2行、3行あるものは
// 文字が重なって見えない」）。
//
// 同じ時間の予定を同じ位置に重ねて表示すると、**下の予定を読めない**ため。
// 時間が重なる予定を一つのグループにまとめ、その中で空いている列へ順に置き、
// グループの中でいちばん多い列数で幅を割る。
// **幅はグループごとに割る**（一日分の最大の列数では割らない）。一日分で割ると、
// 朝に三つ重なった日は、夕方の一件まで三分の一の幅になるため。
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
        // **終日の行には「予定」だけを表示する。** その日に書いたノートは、この行ではなく
        // 下のその日の欄に表示する。この行に混ぜると、時刻つきの予定が上と下に
        // 二度並ぶため。
        const whole = calSlotsShown.filter((s) => s.day === d && !s.at && s.kind !== 'note');
        // **列に日付（`data-day`）を持たせる**（依頼 754）。ダブルクリックで終日の予定を
        // 登録する関数（`calSpotAt`）と、繰り返しの予定のどの回かを調べる関数（`dayOfEl`）が、
        // この日付を参照するため。日付が無いと、どちらも何もしない。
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
                // **時間帯の外の予定は、上下の端に寄せて表示する。** 表示しないと
                // 「その日は空いている」と読めてしまうため。位置は正確ではないが、
                // 予定があることは正しく示せる。
                const top = Math.min(Math.max(calTop(from), 0), (hours.length * HOUR_PX) - high);
                const out = from < calFrom * 60 || from >= calTill * 60 ? ' out' : '';
                // 横の位置と幅（重なっている予定の数だけ細くなる）。
                const w = 100 / wide;
                const side = 'left:calc(' + (col * w) + '% + 2px);width:calc(' + w + '% - 4px);';
                // **狭いラベルは、時刻を省いて件名だけを表示する**（依頼 562・本人）。
                // 時刻はラベルの位置で分かるため。時刻と件名を 2 行に分けて表示するので、
                // 高さが足りるラベルだけ時刻を表示する。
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

    // **朝が見えているところから始める。** 開いたときに深夜の時間帯が表示されていると、
    // 利用者が毎回スクロールすることになるため。いちばん早い予定か、時間帯の開始時刻を表示する。
    const early = calSlotsShown
        .filter((s) => days.includes(s.day) && s.at)
        .map((s) => mins(s.at)).filter((n) => n !== null);
    const from = early.length ? Math.min(...early) : calFrom * 60;
    cols.scrollTop = Math.max(0, calTop(from) - HOUR_PX * 0.5);
}

// みんなの予定を、人ごとに並べる（依頼 471）

/// その予定が**誰のものか**を返す。段をまとめるキーと、段に表示する名前。
///
/// **キーは名前ではない。** 表示名は同姓・改姓・全角半角で変わりうるので、
/// チームの予定表はメールアドレスでまとめる（`docs/team-csv.ja.md` の取り決め）。
function whoOf(s) {
    if (s.kind === 'team') {
        const key = 'team:' + (s.mail || s.who);
        return { key, name: laneName(key, s.who || '（名前なし）') };
    }
    if (s.kind === 'away') return { key: 'away:' + (s.from || ''), name: s.from || '外部の予定表' };
    if (s.kind === 'here') return { key: 'here:' + (s.from || ''), name: s.from || 'この端末' };
    return { key: 'me', name: '自分のノート' };
}

/// 段の並びを返す。
///
/// **予定の無い人にも段を表示する。** 出張の週に段ごと消えると、書き出しに失敗
/// しているのか、本当に予定が無いのかを、画面から区別できないため。
/// 利用者がいちばん知りたいのは「空いているかどうか」である。
function crowdLanes(days, whole) {
    const lanes = new Map();
    const put = (key, name, kind) => {
        if (!lanes.has(key)) lanes.set(key, { key, name, kind, slots: [] });
        return lanes.get(key);
    };
    // 自分の段を先に、次にこの端末とほかの予定表、そのあとにチームを並べる。
    // 表示している利用者自身の段をいちばん上に置くため。
    put('me', '自分のノート', 'note');
    // **自分だけ／グループ／両方 の絞り込みを、ここでも適用する**（依頼 549）。
    // この関数は `calSlots` を直接読むので、ここで絞り込まないと、並べて表示では
    // 絞り込みのボタンを押下しても一覧が変わらないため（「グループ」が強調されているのに、会社の
    // 予定がそのまま並ぶ）。
    //
    // **非表示にした段（`calHide`）は、ここでは除かない。** ここで除くと、
    // その段が「人を選ぶ」の一覧からも消えて、**再表示する方法が無くなる**ため
    // （非表示の段を除くのは、この関数の最後の一行である）。
    const mine = calSlots.filter((s) => {
        if (!groupCal || calSide === 'both') return true;
        return calSide === 'group' ? inGroup(s) : !inGroup(s);
    });
    for (const s of mine) {
        if (!days.includes(s.day)) continue;
        if (s.kind === 'note') continue;
        // **名前が付いた予定は、予定表の段から抜けて、その人の段へ**移す（依頼 548・
        // 本人が決めた）。カレンダーを接続した直後はどの予定にも名前が付いて
        // いないので、**しばらくは従来どおり予定表ごとの段**だけが表示される。
        // 使い始める前に段を増やして表示しても、利用者には意味が分からないため。
        // **名前が二人以上なら、両方の段に表示する**（本人が決めた）。たとえば家族旅行は
        // 太郎の用事でもあり次郎の用事でもあるので、その日その人が何を
        // しているかを段で読み取れるようにするため。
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
    // 人の段は、予定表の段より上に並べる。グループを表示しているときに知りたいのは
    // 「誰の用事か」で、どの予定表の予定かではないため。
    // **保存した並び順を優先する。** 並び順に無い段は、従来の決まりで後ろに続く。
    const fixed = (l) => { const i = calOrder.indexOf(l.key); return i < 0 ? 9999 : i; };
    const rank = (l) => (l.key === 'me' ? 0 : l.kind === 'tag' ? 1
        : l.kind === 'here' ? 2 : l.kind === 'away' ? 3 : 4);
    // **自分のノートの段は、予定が無ければ表示しない**（依頼 549・本人が決めた）。
    // ノートに日付を書かない人には、空の段が常に一つ並ぶだけになるため。
    // **チームの段は空でも残す**（依頼 471）。チームの段が消えると、
    // 「書き出しに失敗している」と「本当に予定が無い」を区別できなくなるため。
    // 二つは逆の決まりなので、削除する段は `me` だけと名前で指定する。
    if (!lanes.get('me').slots.length) lanes.delete('me');
    const out = [...lanes.values()].sort((a, b) => fixed(a) - fixed(b)
        || rank(a) - rank(b)
        || a.name.localeCompare(b.name, 'ja'));
    // **選んだ人だけを並べる。** `whole` が真なら、人を選ぶための一覧なので全員を返す。
    return whole ? out : out.filter((l) => !calHide.includes(l.key));
}

/// 日の表示での一時間分の横幅。文字を読める幅を確保し、画面に収まらなければ
/// 横にスクロールさせる。一日を画面幅に収めると、三十分の会議が線のように細くなるため。
const CROWD_HOUR = 168;

/// **横軸に時間（または日付）、縦軸に人を並べて表示する。**
function drawCrowd() {
    const box = el('cal');
    const days = calView === 'day' ? [calDay] : calDaysOf(weekOf(calDay));
    const lanes = crowdLanes(days);
    // **日の表示は横にスクロールさせ、週の表示はスクロールさせない。** 一日を画面幅に
    // 収めると三十分の会議が線のように細くなるので幅を固定するが、週の七日は画面に
    // 収まるほうがよいため。七日のうち五日しか見えない表は、週の表として使えない。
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
        // 人の段は、その人の色で表示する（依頼 548）。予定の一行に付ける色と
        // 同じキー（`tag:<名前>`）を使うので、段の色を変えると予定の色も変わる。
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

    // **朝が見えているところから始める**（縦の表と同じ）。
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
    // **終日の予定は、一日分の幅のバーにする。** 時間帯の幅いっぱいに表示して「終日」と
    // 書く。`00:00〜23:59` に読み替えると、時刻つきの予定に混ざって
    // 並び、画面に `00:00` という誤った時刻が表示されるため。
    const whole = mine.filter((s) => !s.at).map((s) =>
        '<div class="span ' + s.kind + evMark(s) + '"' + evId(s)
        + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
        + ' title="' + escapeAttr('終日 ' + s.title) + '">'
        // **文字は、画面に見えている範囲に固定する。** バーは一日分の幅が
        // あるので、文字を左端に置くと、横にスクロールしたときに文字が画面の外へ出る。
        // その場合、バーだけが残って、何の予定かを読めなくなるため。
        + '<b><i>終日</i> ' + escapeHtml(s.title) + '</b></div>').join('');
    // **重なるものは、縦に積む**（依頼 574・本人「重ならないようにして欲しい」）。
    //
    // この表は横軸が時間なので、縦の表とは逆に**下へずらす**。重なりはグループごとに
    // 数える。朝に三つ重なった日に、夕方の一件まで三分の一の高さにしないため。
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
        // **狭いラベルは、時刻を省いて件名だけを表示する**（依頼 562）。時刻はラベルの
        // 位置で分かるため。三十分の会議で「13:00」に幅を取られると、
        // 件名を一文字も読めない。
        const room = wide >= CROWD_HOUR * 0.75;
        // 重ねて並べるときだけ高さと位置を決める。予定が一行だけの段は、従来
        // どおり段の高さいっぱいに表示する（そのぶん件名を二行で表示できる）。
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

/// 予定を縦に重ねて並べるときの一行の高さ（依頼 574）。
const CROWD_ROW = 22;

/// 一人分・一週分の行を作る（横軸が日付）。
function crowdWeek(lane, days) {
    return days.map((d) => {
        const mine = lane.slots.filter((s) => s.day === d);
        // **終日の予定を先に並べる。** その日いっぱいの用事は、時刻つきの予定より先に
        // 目に入るほうがよいため（その人が在席しているかどうかに関わるため）。
        const mine2 = mine.filter((s) => !s.at).concat(mine.filter((s) => s.at));
        // **2 行に分けて表示する**（依頼 562・本人）。時刻を上、件名を下に置く。横に
        // 並べると「13:00」に幅を取られて、件名が三文字で切れるため。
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


/// **段を上下に動かす**（依頼 562）。
///
/// 保存するのは**いま画面に表示している並び**そのものである。「この段を一つ上へ」
/// という操作だけを保存すると、人が増えたときに意味が変わるため。移動したあとの並びを
/// すべて保存するので、**次に開いても同じ順で表示される**。
async function moveLane(key, step) {
    const days = calView === 'day' ? [calDay] : weekOf(calDay);
    // **数えるのは、表示している段だけである**（依頼 574・本人）。非表示にした段まで
    // 数えると、その段の数だけ何度も操作することになるため。画面で一つ上に見えている
    // 位置へ、一回の操作で移動する。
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

/// **予定の中身を、そのまま表示するメニュー**（依頼 574・本人「マウスを重ねたり
/// クリックするとポップアップして全部読めるようにしてほしい」）。
///
/// 重なった予定は細くなり、三十分の会議は幅そのものが足りない。
/// **どう工夫しても文字が切れるラベルは残る**ので、押下すれば全文を読める方法を用意する。
/// 表示するのは**その予定が持っている情報だけ**（時刻・件名・場所・誰の予定か・
/// 取得元）で、ここで説明の言葉を足さない。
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
    // 開けるノートがあるなら、そのノートを開く項目も置く。参照のみの予定には表示しない。
    if (s.path && !s.noNote && s.kind === 'note') {
        rows.push({ name: 'このノートを開く', sep: true, run: () => { calShut(); openNote(s.path); } });
    }
    popMenu(rows, at);
}

/// **グループカレンダーを 1 つ作成する**（依頼 525・527）。
///
/// 利用者が押下するのは一回である。サインインも、カレンダーの権限の許可も、メインプロセス（Node）が
/// 処理する。利用者に手順を踏ませないため。
///
/// **既存の予定は一つも変更しない。** 新しいカレンダーが 1 つ増えるだけで、
/// 自分のカレンダー全体を共有する形は採らない（仕事の予定まで見えるため）。
/// 押下する前にそのことを表示する。「共有」を押下したときに何が起きるか分からないことを、
/// 利用者がいちばん不安に感じるため。
async function cmdMakeGroup() {
    // **見出しは一行にし、説明は下の欄に表示する。** 見出しは一行で表示されるので、
    // 見出しの中に `\n\n` を書いても改行にならず、空白になるため。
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
    // **作成した直後は「グループ」の予定を表示する**（依頼 737・本人が iPhone 版にそろえると決めた）。
    calSide = 'group';
    window.amber.remember({ group: groupCal, calSide });
    await drawCal();
    // **作成と招待の二つの手順があることを、作成の直後に表示する。** amber がカレンダーを
    // 作成しただけでは、誰にも共有されないため。人を招待する API には Google の審査が必要な
    // 権限が要るので、招待は Google の画面で行ってもらう（本人が決めた）。
    if (await askYes('「' + got.name + '」を作成しました。\n\n'
        + '続けて、一緒に使う人を招待しますか。\n'
        + 'Google カレンダーの共有設定が開きます。'
        + '相手のメールアドレスを入力すると、招待が届きます。')) {
        await window.amber.calShare(got.id);
    } else {
        say('招待は、カレンダーの「招待」からいつでもできます');
    }
}

/// **グループカレンダーを削除する**（依頼 535）。
///
/// **カレンダーそのものが削除される。** 作成した人が削除すると、グループの人の画面からも消える。
/// 「amber から外す」操作ではない。そのため、押下する前にそのことを表示する（元に戻す方法が
/// 無く、Google のゴミ箱にも残らないため）。**確認は一度だけ行う**（依頼 738・本人が
/// iPhone 版にそろえると決めた）。名前の入力は求めない。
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
    // **すでに削除されていた場合は、そのことを表示する**（依頼 536）。区別せずに
    // 「削除しました」と表示すると、amber が削除したように読めるため。
    say(got && got.gone
        ? '「' + name + '」は Google カレンダー側ですでに削除されていました（amber の設定からも解除しました）'
        : '「' + name + '」を削除しました');
}

/// グループに人を招待する。**招待は Google の画面で行う。**
async function cmdInvite() {
    if (!groupCal) return;
    await window.amber.calShare(groupCal.id);
    say('相手のメールアドレスを入力してください（Google カレンダーの共有設定を開きました）');
}

/// 並べて表示に出す人を選ぶ。
///
/// **一人ずつ切り替えて、そのつど選択画面を開き直す。** 複数を一度に選ぶ画面が無い
/// ので、選んだら閉じずにもう一度表示する。三人を非表示にするのに三回開き直すのは
/// 手間だが、選択の途中の状態が画面に残るので、選び間違いに気づきやすいため。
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

/// 読み込む CSV のパス。**この端末の設定（`amber.json`）だけに保存する**（ノートにも
/// `.amber/` にも書かない。ノートと `.amber/` はフォルダと一緒に同期・コピーされるので、
/// 会社のファイルの場所が、家の端末にまで伝わることになるため）。
let teamFile = '';
/// 最後に読み込めた内容。**月ごとには読み直さない**（依頼 476）。この CSV は
/// 「今日から何日分」のファイルで、月では分かれていないため。月を切り替えるたびに
/// 読み直すと、途中でファイルが置き換わったときに**月によって時点の違う予定が
/// 並ぶ**ことになる。読み込むのは、開いたとき・「更新」を押下したとき・毎時十分である。
let teamPlans = null;
let teamPeople = [];
/// その CSV が「いつ時点」のものか。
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

/// すでに読み込んでいる人のための入口。**この入口では、合言葉の入力を求めない。**
///
/// 合言葉（依頼 473）は「まだ読み込んでいない人のコマンドの一覧に、会社向けの機能を混ぜない」
/// ためのもので、**読み込み済みの人に毎回入力させるためのものではない**ため。
/// 読み込んでいるあいだは、いつ時点かを示す表示を押下すると、この入口が開く。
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

/// **いま読み込む。**「更新」を押下したときに呼ぶ。
///
/// **日を替えたときには読まない**（依頼 476）。前の月に戻ったときに、表示中の
/// 予定表の内容が入れ替わると、利用者にとっていちばん分かりにくいため。
/// 読み込むのは、利用者が「更新」を押下したときか、決めた時刻だけである。
async function cmdTeamNow() {
    if (!teamFile) return;
    say('読みにいっています');
    await teamLoad();
    if (!el('cal').hidden) await drawCal();
    say(teamBad ? '読めません: ' + teamBad
        : '読み直しました' + (teamAt ? '（' + teamAt + ' 時点）' : ''));
}

/// CSV を 1 つ丸ごと読み込む。
///
/// **読み込めなくても、前に読み込めた内容は破棄しない。** 会社のネットワークの中にしか無い
/// ファイルなので、家では必ず読み込めないため。そのたびに段がすべて消えると、
/// 「読めていない」のか「予定が無い」のかを画面から区別できなくなる。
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

/// 「2026-09-10T08:15:00+09:00」を「9/10 08:15」の形に変換する。
function teamStamp(text) {
    const w = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(String(text || ''));
    return w ? Number(w[2]) + '/' + Number(w[3]) + ' ' + w[4] : '';
}

/// 一か月分の予定を返す。**読み込み済みのデータから選ぶだけで、ここではファイルを開かない。**
function teamFor(y, m) {
    if (!teamPlans) return [];
    const want = String(y) + '-' + String(m).padStart(2, '0');
    return teamPlans.filter((p) => p.day.startsWith(want));
}

/// **次の「毎時十分」**（依頼 476）。
///
/// 元の CSV は毎時零分に置き換わる。**零分ちょうどには読まない。**
/// 書き込みの途中のファイルを読むと、列の揃っていない途中までの表になるため。
/// 十分待てば書き込みは終わっている。
function nextTenPast(now) {
    const at = new Date(now);
    at.setMinutes(10, 0, 0);
    if (at <= now) at.setHours(at.getHours() + 1);
    return at;
}

/// 次に読み込むタイマーを設定し直す。**CSV を読んでいないときは設定しない。**
function teamClock() {
    if (teamTick) { clearTimeout(teamTick); teamTick = null; }
    if (!teamFile) return;
    const now = new Date();
    teamTick = setTimeout(async () => {
        teamTick = null;
        await teamLoad();
        if (!el('cal').hidden) await drawCal();
        // **次のタイマーは、今回の読み込みが終わってから設定する。** 先に設定すると、
        // スリープから復帰したときに、たまったタイマーがまとめて何度も実行されるため。
        teamClock();
    }, nextTenPast(now) - now);
}



/// 予定を登録するダイアログ（依頼 493）。**タイトル・終日・開始・終了**を 1 つの画面で入力する。
/// 時刻は入力させず、十五分刻みから選択させる。開始を選択すると、終了を一時間後に
/// 設定する。終日なら時刻は選択できない。返す値は `{ title, allDay, start, end }` で、
/// 取り消したら null を返す。
///
/// **「日をまたぐ」と「アラーム」も選択できる**（依頼 753・本人「両方足す」）。
/// デスクトップ版からも複数日の予定とアラームを登録できるようにするため。
/// 画面の文言は iPhone 版と同じにする（依頼 699・701）。
/// `day` は登録する日で、「いつまで」の初期値と、日付の前後の判定に使う。
///
/// **`edit` を渡すと、予定を修正する画面になる**（依頼 754・本人「日時も直せる
/// ように」「両方作る」）。`edit` の中身は `{ title, day, allDay, start, end, until, tags,
/// group }` で、その値を入力した状態で開く。日付を選択できるようにし、登録先・アラーム・
/// 色は表示しない（色は「色を変える」で変更する）。グループの予定なら「だれの」を
/// 表示して、タグも変更できる。返す値には変更後の `day` が入る。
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
    // **登録先の選択**（依頼 544）。グループカレンダーが無ければ表示しない
    // （選択肢が無いため）。あるときは、どちらも選ばれていない状態で開く。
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
        // **誰の用事かは、グループに登録するときだけ選択させる。** ほかの人に見えない
        // 予定に、誰の用事かを書く意味が無いため。
        who.hidden = !pick.toGroup;
        if (pick.toGroup) drawEvTags();
        // 登録先を選択するまで登録できない（丙）。修正するときは、登録先はすでに決まっている。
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
    // **色の欄**（依頼 713）。選択肢は core の八色から作る（色を決めるのは core・
    // 依頼 711）。先頭は「自分の色」で、選択しなければ従来と同じ色で登録される。
    if (color && !color.options.length) {
        color.innerHTML = ['<option value="">自分の色</option>']
            .concat(CAL_COLORS.map(([, n]) =>
                '<option value="' + escapeAttr(n) + '">' + escapeHtml(n) + '</option>')).join('');
    }
    // **アラームの選択肢は core から取得して作る**（依頼 753）。選択肢の一覧を
    // デスクトップ版と iPhone 版が別々に持つと、追加した選択肢が片方でしか選べなくなるため。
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
    // **開くたびに初期値に戻す**（色と同じ考え方・依頼 713）。前の予定で選んだ
    // 「日をまたぐ」やアラームが、利用者の気づかないうちに次の予定にも付くことを防ぐため。
    many.checked = false;
    until.value = day0;
    alarm.value = '';
    allWho.checked = false;
    // **開くたびに「自分の色」へ戻す**（依頼 713）。前に選んだ色が、利用者の気づかない
    // うちに次の予定にも付くと、色の使い分けが崩れるため。
    if (color) color.value = '';
    start.value = at0 || '';
    end.value = at0 ? evPlus(at0, 60) : '';
    if (!edit) return;
    title.value = edit.title || '';
    all.checked = !!edit.allDay;
    // 十五分刻みに無い時刻（予定表アプリで 10:10 と入力したものなど）も、そのまま表示する。
    // **値を設定する前に選択肢を追加する。** 選択肢に無い値を設定すると、欄が空になるため。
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
        // **誰に通知されるかと、通知されない場合を表示する**（依頼 701・753）。
        // この端末の予定表が使えないときは予定をノートとして保存するので、
        // デスクトップ版はその時刻に通知しないため（通知するのは終日の予定だけ・依頼 649）。
        const hint = el('evalarmhint');
        const words = [];
        if (alarm.value && allWho.checked) words.push('同期相手に通知されます');
        if (alarm.value && !hereOn) words.push('この端末の予定表が使えないため、デスクトップ版では通知されません');
        hint.textContent = words.join('。');
        hint.hidden = !words.length;
    };
    gate();
    // **入力を変更したら、エラーの文言を消す**（依頼 728）。残ったままだと、変更後の入力に
    // ついて誤った内容を表示することになるため。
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
    // **登録してよいかは core が判断する**（依頼 753・`evcheck`）。iPhone 版と
    // 同じ関数に問い合わせるため。夜をまたぐ予定（22:00〜翌 02:00）も、ここで登録が許可される。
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
    // **日をまたがない予定には、`until` のキーそのものを渡さない**（依頼 700）。空の
    // `until:` が残ると、読む側が「終了日がある」と判断して毎回日数を数えるため。
    const lastDay = many.checked && last > first ? last : '';
    return { title: t, day: first, allDay: all.checked, start: all.checked ? '' : start.value,
        end: all.checked ? '' : end.value, color: color ? color.value : '', until: lastDay,
        alarm: alarm.value, alarmWho: alarm.value && allWho.checked ? '全員' : '' };
}

/// **その日に予定を追加する。** この端末の予定表が使えない場合は、新しいノートを作成し、
/// 日付を front matter に書く。「ノートに日付を書くと予定になる」機能（依頼 73）が
/// すでにあるので、カレンダーのためだけの保存場所を作らないため。
async function calAdd(day, at0) {
    // **この端末の予定表が使えるなら、その予定表に登録する**（依頼 462）。普通の
    // カレンダーとして期待される動作のため。使えないときだけノートを作成する。
    // **ダイアログの見出しはボタンと同じ文言にする**（依頼 546）。ボタンが「予定を登録する」
    // なのに、開いたダイアログが「予定を足す」だと、別の操作をするように見えるため。
    const ev = await askEvent('予定を登録する（' + dayName(day) + '）', at0, day);
    if (!ev) return;
    const title = ev.title;
    if (hereOn) {
        // **選択された登録先に登録する**（依頼 544）。グループなら、グループのカレンダーへ
        // 書き、誰の用事かをメモ欄の最後の行に書く（`caltagset` が文字列を作る）。
        // **色もメモ欄のいちばん最後の行に書く**（依頼 702・甲・本人が決めた）。
        // 端末の予定表に登録する予定はノートを持たないので、front matter に書く場所が無いため。
        // メモ欄に書けば予定そのものと一緒に同期されるので、
        // 同期した相手の amber でも同じ色で表示される。
        let notes = '';
        try {
            const made = await window.amber.call('caltagset', {
                notes: '', tags: ev.toGroup ? ev.tags : [],
                // **色が選択されていればその色、選択されていなければ「自分の色」**を書く
                // （依頼 713）。
                color: ev.color || colorName(calHereColor),
                // **「全員に通知する」もメモ欄の最後の行に書く**（依頼 701・753）。
                // 予定表のアラームは登録した端末にしか設定されないので、予定を受け取った端末が
                // メモ欄を読んで、自分でアラームを設定するため（iPhone 版と同じ場所に書く）。
                ...(ev.alarmWho === '全員' && ev.alarm ? { alarm: ev.alarm } : {}),
            });
            notes = (made && made.notes) || '';
        } catch { /* タグを書けなくても、予定そのものは登録する */ }
        const into = ev.toGroup && groupCal ? groupCal.name : '';
        // **アラームは分に変換してから渡す**（依頼 753）。アラームの文言を分に変換する処理は
        // core だけが持つ（`alarmmin`・依頼 739）。Mac の予定表を操作するプログラムは判断を持たないため。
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
        // **色も front matter に書く**（依頼 713）。iPhone 版も書いているので（依頼 702）、
        // 書かないと同じ操作でも端末によって色が異なるため。空なら書かない（空のキーを残すと、
        // 読む側が毎回「色がある」と判断するため）。
        const mine = ev.color || colorName(calHereColor);
        // **front matter に書くのは、値を入力した項目だけである**（依頼 700・701・753）。キーは iPhone 版と
        // 同じ（`until`・`alarm`・`alarm-who`）。空のキーを残すと、読む側が
        // 毎回「終了日がある」「アラームがある」と判断するため。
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
        // **どこに保存したかを表示する**（crmaine からの依頼）。この処理に来るのは
        // この端末の予定表が使えないとき（Windows・権限を拒否した Mac）で、
        // 保存したのは amber のノートであり、Google や Apple のカレンダーには表示されない。
        // 予定表に登録したときと同じ文言だと、利用者が予定表の側を探してしまうため。
        say('「' + title.trim() + '」を ' + dayName(day) + ' に登録しました'
            + '。この端末の予定表を使用できないため、ノートとして保存しました');
    } catch (e) {
        say('登録できません: ' + why(e));
    }
}

/// この端末の予定表の予定を、修正するか削除するかを選ばせる。
///
/// **`day` は押下した予定が並んでいた日**（依頼 754）。繰り返しの予定は、どの回も
/// 同じ識別子（`id`）を持っているので、識別子だけで探すとその月の最初の回を
/// 選んでしまうため。たとえば三回目を押下して「削除」を選ぶと、一回目が削除される。
async function hereEdit(id, day) {
    const one = calSlots.find((s) => s.kind === 'here' && s.path === id && s.day === day)
        || calSlots.find((s) => s.kind === 'here' && s.path === id);
    const pick = await askPick('この予定をどうしますか',
        [{ name: '予定を修正する', value: 'rename' },
         // **この予定だけ、別の色にする**（依頼 712・本人「タスクや予定に
         // 対して、デフォルトと違う色を指定することができるようにして
         // ほしい」）。色を読む処理（依頼 702）だけでは、**利用者が予定ごとに
         // 色を選ぶ方法が無い**ため。
         { name: '色を変える', value: 'color',
           sub: one && one.color ? 'いまは「' + one.color + '」' : '予定表の色で塗っています' },
         // **登録先をあとから変える**（依頼 808・PLANS.ja.md の「予定を登録するとき」）。
         // グループの予定表が無い場合は表示しない。選択させてから断らないため。
         ...(groupCal && one ? [inGroup(one)
             ? { name: '自分だけにする', value: 'mine', sub: 'グループの画面から、この予定が消えます' }
             : { name: 'グループと共有する', value: 'share', sub: '「' + groupCal.name + '」へ移します' }] : []),
         { name: '予定を削除する', value: 'drop' }],
        one ? one.title : '', true);
    if (pick === null) return;
    // **繰り返しの予定は、どの回かを日付で指定する**（依頼 754）。識別子だけだと、
    // OS は最初の回を返すため。
    const occ = one ? one.first || one.day : '';
    if (pick === 'rename') {
        if (!one) { say('その予定は、もうありません'); return; }
        // **タイトルだけでなく、日時とタグも修正できるようにする**（依頼 754・本人「日時も直せるように」
        // 「両方作る」）。タイトルだけを修正できる画面では、時刻を間違えた予定を
        // 削除して登録し直すしかないため。
        const group = !!groupCal && one.from === groupCal.name;
        const ev = await askEvent('予定を修正する', '', one.first, {
            title: one.title, day: one.first, allDay: one.allDay,
            start: one.firstAt, end: one.lastAt,
            until: one.last, tags: one.tags || [], group,
        });
        if (!ev) return;
        const args = ['update', id, occ, ev.title, ev.day, ev.start, ev.end, ev.until || ''];
        // **タグは、変更されたときだけ書く。** 変更の無い値を書くと、
        // 同期先からは「相手が修正した」ように見えるため。色と「全員に通知」は渡さない
        // ので、現在の値のまま残る（`caltagset` の仕様）。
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
        // **元の色に戻す選択肢を残す。** 空を書くと、予定表の色に戻る。
        })).concat([{ name: '　 この予定だけの色をやめる', value: '' }]),
        '選択した色は予定そのものに設定されるため、同期している相手の amber でも同じ色で表示されます', true);
        if (c === null) return;
        // **メモ欄のどこを書き換えるかを決めるのは core**（`caltagset`）である。利用者が
        // 書いた文章は変更せず、最後の一行だけを差し替える。
        // **現在のタグも渡す。** 渡さないと「タグを外した」と判断され、
        // 色を変えただけで、誰の用事かのタグが全員の画面から消えるため。
        const made = await window.amber.call('caltagset', {
            notes: one.notes || '', tags: one.tags || [], color: c,
        });
        const text = (made && made.notes) || '';
        const wrote = await window.amber.cal(['notes', id, text, occ]);
        if (!wrote || wrote.error) { say('色を書けません: ' + (wrote?.error || '応答がありません')); return; }
    } else if (pick === 'mine' || pick === 'share') {
        if (!one || !groupCal) { say('その予定は、もうありません'); return; }
        // **自分だけにする前に確認する。** グループの全員の画面から予定が消えるため。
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

// **移動する幅は、表示形式に合わせる。** 週を表示しているときの「次」は次の週である。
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
    // **背景を押下しても閉じない**（依頼 478）。カレンダーはダイアログではなく画面の一つなので、
    // 何もないところを押下しても「閉じる」の意味にはならないため。
    if (e.target.closest('.x')) { calShut(); return true; }
    // 文字の大きさ（依頼 623）。**`.seg button` より先に判定する。** 同じ形の枠に入れて
    // あるので、後に置くと「日・週・月」を処理する関数（ハンドラ）が先に受け取り、何も起きないため。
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
            // **並べて表示するのは、時間が横に並ぶ表示のときだけである。** 月の表示で押下されたら
            // 週の表示に切り替える。月の表を人ごとに分けると、一人分のセルが文字より小さくなるため。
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
        await (groupCal ? cmdInvite() : cmdMakeGroup());
        return true;
    }
    if (e.target.closest('.whobtn')) { await cmdWhoPick(); return true; }
    if (e.target.closest('.teamnow')) { await cmdTeamNow(); return true; }
    if (e.target.closest('.teamat')) { await cmdTeamHere(); return true; }
    return false;
}

/// 表の中（人の名前・予定・日のセル）と「今日」「予定を登録」の押下を処理する。
async function calBodyClick(e) {
    // 名前を押下したら、その人の段を非表示にする。**再表示の方法をその場で表示する。**
    // 押下して消えた段の戻し方が画面のどこにも無いと、利用者が戻せなくなるため。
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
    // みんなの表の予定を押下したとき。**参照のみの予定は、その中身を表示する。**
    const bar = e.target.closest('.crowd .bar, .crowd .chip');
    if (bar) {
        if (bar.dataset.at) {
            if (bar.classList.contains('here')) { await hereEdit(bar.dataset.at, dayOfEl(bar)); return; }
            calShut();
            await openNote(bar.dataset.at);
            return;
        }
        // **参照のみの予定は、中身を表示する**（依頼 574）。押下した利用者が知りたいのは、
        // **そのラベルに何が書いてあるか**であって、修正できるかどうかではないため。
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
    // 週と日の表で、何もないところを押下したら**その日を選択する**。予定を追加するのは
    // ダブルクリックか右クリックのときである（本人が決めた）。一回の押下でダイアログが開くと、
    // 日を選ぶだけのつもりの操作でもダイアログが開いてしまうため。
    const lane = e.target.closest('.lane');
    if (lane && !e.target.closest('.blk')) {
        if (calDay !== lane.dataset.day) { calDay = lane.dataset.day; await drawCal(); }
        return;
    }
    const ad = e.target.closest('.ad');
    if (ad) {
        // **この Mac の予定は、修正するか削除するかを選ばせる**（依頼 754）。ノートと
        // 同じ処理で開くと、予定の識別子をファイルのパスとして読んでしまうため。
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


/* ダブルクリックと右クリック（依頼 494）
 *
 * **押下した場所に予定を追加し、押下した予定を修正する。** 月・週・日・みんなの表の
 * どれでも、同じ二つの動作にする。何も無いところなら「その日・その時刻に予定を追加する」、
 * 予定の上なら「その予定を修正する」（この Mac の予定は修正と削除、ノートの予定は
 * そのノートを開く、ほかの予定表とチームの予定表は参照のみ）。ダブルクリックはすぐに実行し、
 * 右クリックはメニューを表示してから実行する。
 */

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

/// `calItemAt` は押下した予定（`.ev` `.blk` `.ad` `.bar` `.chip` `.span`）を返す。無ければ null。
/// `dayOfEl` は予定が並んでいる日（月のセル・週と日の列・みんなの表のセル）を返す。
/// 見つからなければ空を返し、呼び出し側は識別子だけで予定を探す。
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

/// 押下した予定を修正する（この Mac の予定）か、開く（ノート）か、中身を表示する（参照のみの予定）。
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
    // 人の名前の上で右クリックしたときは、その人の色を選ばせる（依頼 498）。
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
        // **呼び名を変える**（依頼 563）。書き出す側が名前を「予定表」としか
        // 返さないことがあるため。**空にすれば元の名前に戻る。**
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
        // **「自分はこの人」はチームの段だけに表示する**（依頼 562）。ほかの段は
        // もともと自分の予定なので、選ばせても意味が無いため。
        if (key.startsWith('team:')) {
            rows.push({
                name: calMe === key ? '自分の指定をやめる' : '自分はこの人',
                // 自分を決めていないあいだは、日・週・月にチームの予定を表示しない（依頼 562・
                // `calShown`）。説明の文言は、この動作に合わせる（依頼 732）。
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
        // **選択できるのは予定と同じ八色である**（依頼 748・本人が「8色にそろえる」を選んだ）。
        // 自動で割り当てる五色（`LANE_COLORS`）は変えない。変えると、いま使っている
        // タグの色が、更新したときにまとめて変わるため。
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

/// **招待された側の amber が、グループカレンダーを見つける**（依頼 538・`findGroupCal`）。
///
/// 作成した端末は名前を保存しているが、**招待された人の amber はグループカレンダーを知らない**。
/// カレンダーは端末の予定表に同期されるが、amber からは「ほかの予定表」と
/// 区別できず、絞り込みも色分けも表示されないため。
///
/// 名前は `ambər グループ` と決まっているので、**端末の予定表にその名前が
/// あれば見つけられる**。ノートの共有で決めた「受け取る側は自動で見つける」
/// と同じ考え方で、利用者に選ばせない。
///
/// **確認は一度だけ行う。** 断った人に毎回確認しないため。
/// `groupOf` は、保存しておいたグループカレンダーを読む（依頼 731）。
///
/// **招待された側は id を持たない**（作成した人ではないので、Google 側の id を
/// 知らない。`findGroupCal` を参照）。id の無いものを捨てると、招待された側は
/// **起動し直すたびにグループカレンダーが外れ**、「確認済み」（`groupAsked`）が
/// 残るので二度と見つけ直さないため。名前があれば使う。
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
    // **id は持たない。** 招待された側は作成した人ではないので、Google 側の id を
    // 知らないため。そのため招待も削除もできない（作成した人の端末から行ってもらう）。
    groupCal = { id: '', name: GROUP_NAME };
    // 使うと決めた直後も「グループ」の予定を表示する（依頼 737）。
    calSide = 'group';
    window.amber.remember({ group: groupCal, calSide });
    await drawCal();
    say('「' + GROUP_NAME + '」をグループカレンダーとして使います');
}

/// この Mac の予定表の一覧を、画面に表示する一行の文言まで作って返す（依頼 705）。
///
/// **文言を作るのは core**（`callist`）である。iPhone 版と同じ文言にするため。古い `amber-cal`
/// は `shelves` を返さないので、その場合は名前だけで作る（取得元の括弧は
/// 表示しない）。**取得できていない情報を表示しないため。**
async function calShelves(got) {
    const shelves = (got && got.shelves)
        || ((got && got.calendars) || []).map((c) => ({ title: c, source: '', writable: true }));
    if (!shelves.length) return [];
    const out = await window.amber.call('callist', { rows: shelves, group: groupCal ? groupCal.name : '' });
    return (out && out.rows) || [];
}

/// 予定表の一覧を返す。この Mac の予定表（無ければ空）・ほかの予定表・チーム・自分のノート。
async function calSources() {
    const out = [{ key: 'me', name: '自分のノート（日付を書いたノート）' }];
    if (hereOn) {
        // **取得元を読んで表示する**（依頼 705）。取得元を表示しないと、iCloud の予定表も
        // Gmail の予定表もこの Mac の中だけの予定表も同じ文言になり、
        // **どれがどのカレンダーか区別できない**ため。
        // 一行の文言を作るのは core（`callist`）で、iPhone 版と同じ文言にする。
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

/// **グループにする予定表を、この Mac の予定表から選ぶ**（依頼 750）。
///
/// 選んだ予定表は `{ id: '', name }` で保存する。招待された側と同じ形で、id が
/// 無いので招待と削除は表示しない（作成した人の端末か Google の画面で行う）。amber が
/// 作成した予定表を選び直したときは、id を残す。**選び直したら、絞り込みを「両方」に
/// 戻す**（iPhone 版と同じ・依頼 707）。前のグループの絞り込みのままだと、新しい
/// グループの予定が隠れるため。
async function pickGroupShelf() {
    const got = await window.amber.cal(['calendars']);
    const shelves = await calShelves(got);
    if (!shelves.length) { say('この Mac の予定表を読めません'); return; }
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
        // **予定表ごとの色**（依頼 711）。初期設定ではこの Mac の予定表の色で
        // 分かれているので、この項目は、利用者が色を変えたいときだけ使う。
        if (hereOn) {
            rows.push({ name: '予定表の色', value: '*shelfcolor',
                sub: 'はじめはこの Mac が持っている色で塗ります。予定そのものに色を指しているものは、そちらが優先されます' });
        }
        // **グループにする予定表を選ぶ**（依頼 750・本人が iPhone 版にそろえると決めた）。
        // amber が作成した「みんなの予定」以外の予定表も、グループにできるようにするため。
        // 会社向けのビルドにはグループの機能が無い（依頼 602）。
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
            // **開始時刻を選ばせてから、終了時刻を選ばせる。** 両方を一度に選ばせるダイアログは
            // 作らない。選ぶ項目が二つあるダイアログは、押下する前に何が起きるかが
            // 分かりにくいため。終了時刻の選択肢には、開始時刻より後の時刻だけを表示する。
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
            // **予定表を選ばせてから、色を選ばせる。** 両方を一度に選ばせない
            // （表示する時間帯と同じ考え方）。
            await refreshShelfColors(true);
            const got = await window.amber.cal(['calendars']);
            const shelves = await calShelves(got);
            if (!shelves.length) { say('この Mac の予定表を読めません'); continue; }
            const which = await askPick('予定表の色（予定表を選択）',
                shelves.map((r) => ({
                    name: r.name, value: r.title,
                    sub: calShelfColors[r.title] ? '選んだ色: ' + colorName(calShelfColors[r.title]) : '',
                })), '押下すると色を選択できます', true);
            if (which === null) continue;
            const now = shelfHex(which);
            const c = await askPick('「' + which + '」の色', CAL_COLORS.map(([h, n]) => ({
                name: (h === now ? '● ' : '　 ') + n, value: h,
            // **この Mac の色に戻す選択肢を残す。** 色を選んだあとに元の色へ
            // 戻せないと、利用者が元の色を復元できなくなるため。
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

/// 購読している予定表（`[{ url, name }]`）。**この端末の設定（`amber.json`）だけに保存する。**
///
/// アドレスを知っている人は予定をすべて読めるので、API キーと同じに扱うため。
/// ノートにも `.amber/` にも書かない（ノートと `.amber/` はフォルダと一緒に同期・コピーされるため）。
let away = [];
/// 取得した予定（月ごとに保持する。閉じれば破棄する）。
let awaySlots = [];

/// 購読する予定表を一つ追加する。
async function cmdSubscribe() {
    const typed = await askText('カレンダー設定追加', '',
        'Google カレンダーなら「設定 → カレンダーの統合 → 非公開 URL（iCal 形式）」');
    if (typed === null || !typed.trim()) return;
    // **`webcal://` も受け付ける**（依頼 725）。iCloud の公開カレンダーの共有リンクは
    // この形式のため。URL の変換は core だけが行う（iPhone 版も同じ関数に問い合わせる）。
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

/// その月の予定を、購読している予定表から取得する。
///
/// **一つを取得できなくても、ほかの予定表の予定は表示する。** 一つの取得先の障害で
/// すべての予定が表示されなくなると、カレンダーとして使えないため。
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


/// この環境の予定表（`here`）を使えるかどうかを保持する。**許可を確認したかどうか**も保持する。
/// 拒否されたあとに毎回確認し直すと、利用者の操作を毎回妨げるため。
let hereOn = null;

/// 予定表の許可を確認する。**カレンダーを開いたときに一度だけ**確認する。
/// 起動した直後に確認すると、利用者は何のための許可か分からないまま拒否するため。
///
/// **保持するのは「許可された」場合だけ**（依頼 733）。
/// 拒否された結果まで保持すると、あとで「システム設定」で許可しても、
/// 再起動するまで Mac の予定表を読み込まないため。
/// 一度拒否された権限は OS が確認画面を出さずにすぐ答えるので、確認し直しても操作の妨げにならない。
async function hereAsk() {
    if (hereOn === true) return true;
    const got = await window.amber.cal(['ask']);
    hereOn = !!(got && got.ok);
    return hereOn;
}

/// Mac の予定表から、ひと月分の予定を取得する。
/// **読み込めない場合も、ほかの予定は表示する**（外部の予定表と同じ扱い）。
async function hereFor(y, m) {
    if (!hereOn) return [];
    const got = await window.amber.cal(['month', y, m]);
    if (!got || got.error) return [];
    return hereSlots(got.days || [], y, m);
}

/// Mac の予定表を読み込む補助プログラムが返した予定（1件1行）を、日ごとの予定に変換する（依頼 718）。
///
/// **日ごとに並べる処理は core が行う**（`calspread`）。
/// ノートの予定と同じ決まりで並べ、二日目以降は時刻を付けないためである。
/// これにより、時刻つきで日をまたぐ予定も、すべての日に表示される。
///
/// **メモ欄（`notes`）と終了時刻（`to`）を捨てない。**
/// `readCalTags` はメモ欄の無い予定を読み飛ばすので、メモ欄を捨てると、
/// メモ欄に書いた色とタグが Mac の予定表の予定に反映されないため。
/// 終了時刻を捨てると、週と日の表で予定の長さを表示できないため。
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
        // 週と日の表で描く終わりの時刻は core が決める（`month::slot_end`・依頼 807）。
        // 日をまたぐ予定の始まりの日は、その日の終わり（`24:00`）まで描く。
        return {
            day: s.day, at: s.at || null, to: s.to || null, title: r.title,
            // **パスの代わりに、OS が付けた予定の識別子を保持する。** 予定を修正する際に必要なため。
            path: r.id, kind: 'here', place: r.place, from: r.from, notes: r.notes || '',
            // **予定そのものの開始と終了を保持する**（依頼 754）。
            // 修正の画面に入力する値であり、繰り返しの予定のどの回かを補助プログラムに伝える日（`first`）でもあるため。
            // 表示する日（`day`）は、日をまたぐ予定では二日目・三日目の日付になる。
            first: r.day, firstAt: r.at || '', last: r.end || r.day, lastAt: r.to || '',
            allDay: !!r.allDay,
        };
    });
}
