'use strict';
// 過去バージョン・シートと確認の画面・起動の処理（boot）。

/// 履歴を表示する。対象はノートでもフォルダでもよい。
///
/// **過去のバージョンに戻しても、いまのバージョンは失わない。** 戻す前にいまの内容を一世代
/// 残すため、戻したあとでも元に戻せる。これが無いと「戻す」は取り返しの
/// つかない操作になり、利用者が押下をためらうため。
async function cmdHistory(at, isBook) {
    const path = at || (state.open && state.open.path);
    if (!path) { say('ノートかフォルダを選んでください'); return; }
    const root = rootOf(path);
    let r;
    try {
        r = await ask('history', { root, path });
    } catch (e) {
        say('履歴を読めません: ' + why(e));
        return;
    }
    const rows = r.versions || [];
    if (!rows.length) {
        await askPick('過去バージョン', [{ name: 'まだありません', value: null }],
            '書いて手を止めるたびに、一つずつ残ります（' + r.gens + ' 世代・'
            + r.days + ' 日ぶん）');
        return;
    }
    const items = rows.map((v) => ({
        name: v.when + (v.kept ? '  ★' : ''),
        // フォルダの履歴を表示するときは、どのノートの履歴かを表示する。表示しないと、
        // 複数のノートをまとめた一覧を利用者が読み分けられないため。
        sub: (isBook ? v.note + '  ' : '') + Math.round(v.bytes / 10) / 100 + ' KB',
        value: v,
    }));
    const pick = await askPick('過去バージョン', items,
        '選ぶと中身を見られます（' + r.gens + ' 世代・' + r.days + ' 日ぶん残ります）');
    if (!pick) return;
    const note = isBook ? root + '/' + pick.note : path;
    let old;
    try {
        old = (await ask('oldtext', { root, path: note, stamp: pick.stamp })).text;
    } catch (e) {
        say('読めません: ' + why(e));
        return;
    }
    const go = await askPick(pick.when + ' のバージョン', [
        { name: 'このバージョンを見る', sub: '参照のみです。いまのノートは変更されません', value: 'peek' },
        { name: 'このバージョンに戻す', sub: 'いまのバージョンも一つ残ります', value: 'back' },
        { name: pick.kept ? '保護をやめる' : 'このバージョンを保護する',
          sub: '保護したものは、古くなっても消えません', value: 'mark' },
    ], shortPath(note) + '  ·  ' + old.length + ' 文字');
    if (go === null) return;
    if (go === 'mark') {
        await ask('keepmark', { root, path: note, stamp: pick.stamp, kept: !pick.kept });
        say(pick.kept ? '保護をやめました' : '保護しました（古くなっても消えません）');
        return;
    }
    if (go === 'peek') {
        await openGuestText(pick.when + ' のバージョン', old);
        return;
    }
    // **戻す前に、いまの内容を一世代残す。** 戻したあとでも元に戻せるようにするため。
    await ask('keep', { root, path: note, gap: 0, force: true });
    await ask('write', { path: note, text: old, force: true });
    await reload({});
    if (state.open && state.open.path === note) await openNote(note);
    say(pick.when + ' のバージョンに戻しました（いまのバージョンも残してあります）');
}

/// 過去のバージョンを、参照のみのノートとして開く。
///
/// **いまのノートは書き換えない。** 利用者が内容を確認してから戻すかを決められないと、
/// 名前と日付だけで決めることになるため。
async function openGuestText(title, text) {
    const at = await window.amber.scratch(title + '.md', text);
    if (!at) return;
    await openGuest(at);
}

// ダイアログ

/// コマンドを選ぶ・文字を入力する・一つ選ぶ、の三つを 1 つのダイアログで行う。
///
/// **ダイアログを3 つに分けない。** 別々に書くと、少しずつ異なる「Esc で閉じる」処理が3 つでき、
/// そのうち一つだけ閉じなくなる不具合が起きやすいため。ダイアログを閉じる処理はここだけにする。
///
/// `items` があれば選ぶダイアログ、無ければ文字を入力するダイアログになる。返すのは選んだ値
/// （または入力した文字）で、利用者が取り消したときは `null`。
let sheetDone = null;

/// アプリの名前を、ロゴの表記で表示するための HTML。
///
/// **ここだけ HTML を通す。** タイトル（`.hd`）と補足（`.foot`）は
/// `textContent` のままにする。タイトルと補足にはノートの名前が入る（「ゴミ箱へ
/// 入れる」など）ため、HTML として扱うと、利用者が書いた文字がタグとして解釈されるため。
/// アプリの名前は amber が書いた固定の文字列なので、ここだけ HTML を通してよい。
const BRAND = 'amb<span class="s">ə</span>r';

/// 一度に描画する行の上限。**絞り込みの対象の数ではなく、描画する数である。**
const SHEET_ROWS = 200;

/// 一覧のダイアログの見出し・説明・入力欄を、渡された内容で表示する。
function sheetFrame(veil, input, { title, value, placeholder, items, foot, bare, brand }) {
    // **選択肢が4つ以下の場合は、入力欄を表示しない。**
    //
    // 選択肢が少なく、絞り込む必要が無いため。また、「はい／やめる」の二択に
    // 入力欄が表示されていると「何か入力するものがある」ように見え、
    // 利用者の操作が止まるため（ゴミ箱へ入れるときも同じ）。
    //
    // 入力欄の要素は削除しない。上下キーと Enter キーを受けているのはこの欄なので、
    // 削除するとキーボードで選べなくなるため。表示しないだけにする。
    const few = items ? items.length <= 4 : false;
    veil.querySelector('#sheet').classList.toggle('bare', bare ?? few);
    const plate = veil.querySelector('.brand');
    plate.hidden = !brand;
    plate.innerHTML = brand
        ? '<div class="nm">' + BRAND + '</div><div class="ex">' + escapeHtml(brand) + '</div>'
        : '';
    veil.querySelector('.hd').textContent = title || '';
    veil.querySelector('.foot').textContent = foot || '';
    veil.querySelector('.foot').hidden = !foot;
    input.value = value || '';
    input.placeholder = placeholder || '';
    veil.hidden = false;
    input.focus();
    input.select();
}

/// 一覧のダイアログの行の HTML を返す。at 番目の選べる行を強調する。
function sheetHtml(shown, total, at) {
    let n = 0;
    return shown.map((i) => {
        if (i.head) {
            return '<div class="gp"><span>' + escapeHtml(i.name) + '</span>'
                + (i.sub ? '<span class="sub">' + escapeHtml(i.sub) + '</span>' : '')
                + '</div>';
        }
        const k = n++;
        return '<div class="it' + (k === at ? ' on' : '') + '" data-n="' + k + '">'
            + '<span>' + escapeHtml(i.name) + '</span>'
            + (i.sub ? '<span class="sub">' + escapeHtml(i.sub) + '</span>' : '')
            + (i.key ? '<span class="k">' + escapeHtml(keyText(i.key)) + '</span>' : '')
            + '</div>';
    }).join('')
        // **表示しなかった件数を表示する。** 通知せずに省略すると、利用者には項目が「無い」ように見えるため。
        + (total > shown.length
            ? '<div class="more">ほか ' + (total - shown.length)
              + ' 件。入力すると絞り込めます</div>'
            : '');
}

function sheet({ title, value, placeholder, items, foot, bare, brand }) {
    closeSheet(null);
    const veil = el('veil');
    const input = veil.querySelector('input');
    sheetFrame(veil, input, { title, value, placeholder, items, foot, bare, brand });
    const list = veil.querySelector('.items');

    let at = 0;
    const draw = () => {
        if (!items) { list.innerHTML = ''; return; }
        const q = input.value.trim().toLowerCase();
        // 入力した文字を、名前のどこかに含むものを残す。**部分一致で判定する。** 利用者が
        // 覚えているのはたいてい名前の途中の一語で、先頭ではないため。
        const hit = items.filter((i) => {
            // **合言葉のある項目は、利用者が合言葉を入力するまで表示しない**（依頼 473）。
            // 合言葉は、項目の `word` に入っている。初めて amber を使う
            // 利用者の一覧に、会社向けの項目が混ざらないようにするため。
            if (i.word) return q.includes(i.word);
            return !q || (i.name + ' ' + (i.sub || '')).toLowerCase().includes(q);
        });
        // **絞り込みは全件から行い、描画は先頭の行だけにする。**
        //
        // 「何をしますか」はノートも行き先も一覧に含む（依頼 414）ため、
        // 項目の数は利用者のノートの数になる。千件のノートがある場合、
        // 1回のキー入力ごとに千行を組み立て直すことになるため。
        // **検索の範囲は狭めない**（入力すれば、下にあった項目も上に表示される）。
        const shown = hit.slice(0, SHEET_ROWS);
        // **見出しの行は選択の対象にしない。** 押しても何も起きない行が
        // 選択されていると、開いた直後に押した Enter キーが何も実行しないため
        // （「何をしますか」の一行目が見出しである）。
        const pickable = shown.filter((i) => !i.head);
        at = Math.min(at, Math.max(pickable.length - 1, 0));
        list.innerHTML = sheetHtml(shown, hit.length, at);
        for (const row of list.querySelectorAll('.it')) {
            row.onclick = () => closeSheet(pickable[Number(row.dataset.n)].value);
            // **マウスを乗せた行を選択する**（依頼 613）。
            //
            // キーボードだけが `.on` を動かすと、「はい」にマウスを乗せて押下しているのに、
            // 強調表示は「いいえ」のままになる。押下する直前の画面の表示と、押下して起きることが
            // 一致しないため。特にゴミ箱の「はい／いいえ」で問題になる。
            //
            // **一覧を描き直さずに、強調表示だけを移す。** 一行ごとに組み立て直すと、
            // 千行の一覧でマウスを動かすたびに全体を描画することになるため。
            row.onmouseenter = () => {
                const k = Number(row.dataset.n);
                if (k === at) return;
                at = k;
                list.querySelector('.it.on')?.classList.remove('on');
                row.classList.add('on');
            };
        }
        list.querySelector('.it.on')?.scrollIntoView({ block: 'nearest' });
        return hit;
    };
    draw();

    input.oninput = () => { at = 0; draw(); };
    input.onkeydown = (e) => {
        e.stopPropagation();
        // **変換中の Enter キーは、変換の確定として扱い、ダイアログの決定にはしない。**
        //
        // 決定として扱うと、「さかな」→「魚」を Enter キーで確定した瞬間にダイアログが閉じ、
        // 「魚の目」と入力するつもりが「魚」というフォルダが作成されるため。
        // `isComposing` は変換中に真になる。`isComposing` に対応しない環境では、
        // `keyCode 229` で同じ状態を判定する（古い実装が残っているため）。
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Escape') { e.preventDefault(); closeSheet(null); return; }
        if (!items) {
            if (isEnter(e)) { e.preventDefault(); closeSheet(input.value); }
            return;
        }
        // **矢印キーと Enter キーで移動するのは、描画してある行だけにする。** 描画していない行へ
        // 移動すると、選択が画面の外へ消えたように見えるため（描画する数には
        // 上限 `SHEET_ROWS` がある）。
        const hit = items.filter((i) => {
            const q = input.value.trim().toLowerCase();
            return !q || (i.name + ' ' + (i.sub || '')).toLowerCase().includes(q);
        }).slice(0, SHEET_ROWS).filter((i) => !i.head);
        if (e.code === 'ArrowDown') { e.preventDefault(); at = Math.min(at + 1, hit.length - 1); draw(); }
        else if (e.code === 'ArrowUp') { e.preventDefault(); at = Math.max(at - 1, 0); draw(); }
        else if (isEnter(e)) {
            e.preventDefault();
            if (hit[at]) closeSheet(hit[at].value);
        }
    };
    // ダイアログの外側の幕を押下したら取り消す。**ダイアログの中を押下しても閉じない。**
    veil.onmousedown = (e) => { if (e.target === veil) closeSheet(null); };
    return new Promise((resolve) => { sheetDone = resolve; });
}

function closeSheet(v) {
    const veil = el('veil');
    if (!veil.hidden) {
        veil.hidden = true;
        if (editor && !veil.contains(document.activeElement)) editor.focus();
    }
    if (sheetDone) { const f = sheetDone; sheetDone = null; f(v); }
}

/// 文字を入力するダイアログ。
const askText = (title, value, foot) => sheet({ title, value, foot });
/// 一つ選ぶダイアログ。`items` は `{ name, sub, key, value }`。
/// `bare` が真の場合は、文字を入力する欄を表示しない（押下して選ぶだけの一覧になる）。
const askPick = (title, items, foot, bare, brand) =>
    sheet({ title, items, placeholder: '絞り込む', foot, bare, brand });

/// はい／いいえを確認するダイアログ。**取り返しのつかない操作の確認だけに使う。**
function askYes(title) {
    return sheet({ title, bare: true, items: [
        { name: 'はい', value: true },
        { name: 'やめる', value: false },
    ] }).then((v) => v === true);
}

// HTML のエスケープ

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
const escapeAttr = escapeHtml;

/// 設定から保存ディレクトリの一覧を読み、state.places と state.root に入れる。
function bootPlaces(saved) {
    // 保存ディレクトリ（依頼 511）。**以前の設定 `root` から引き継ぐ。** 設定に
    // `places` が無い場合は、いままでの `root` を一つ目の保存ディレクトリにする（同期は
    // いままで通り Drive）。ここでは設定を書き戻さない（起動しただけで設定を書き換えないため）。
    const places = (Array.isArray(saved.places) ? saved.places : [])
        .filter((p) => p && typeof p.dir === 'string' && p.dir)
        .map((p) => ({
            name: (typeof p.name === 'string' && p.name.trim()) || p.dir.split('/').pop() || 'ambər',
            dir: p.dir,
            sync: p.sync === 'drive' ? 'drive' : 'none',
            at: typeof p.at === 'string' ? p.at : '',
        }));
    if (!places.length && saved.root) {
        places.push({ name: saved.root.split('/').pop() || 'ambər', dir: saved.root, sync: 'drive', at: '' });
    }
    state.places = places;
    state.root = places.length ? places[0].dir : saved.root;
}

/// 設定からカレンダーの表示（形式・人・時間帯・色）を読む。
function bootCalendar(saved) {
    away = Array.isArray(saved.away) ? saved.away : [];
    if (['month', 'week', 'day'].includes(saved.calView)) calView = saved.calView;
    calGroup = !!saved.calGroup;
    groupCal = groupOf(saved);
    if (['me', 'group', 'both'].includes(saved.calSide)) calSide = saved.calSide;
    groupAsked = !!saved.groupAsked;
    if (Array.isArray(saved.tagsKnown)) tagsKnown = saved.tagsKnown.filter((t) => typeof t === 'string');
    if (Array.isArray(saved.calHide)) calHide = saved.calHide.filter((k) => typeof k === 'string');
    if (saved.calWeekend === false) calWeekend = false;
    // カレンダーの人ごとの行の並び順と「自分はこの人」の設定（依頼 562）。
    if (Array.isArray(saved.calOrder)) calOrder = saved.calOrder.filter((k) => typeof k === 'string');
    if (typeof saved.calMe === 'string') calMe = saved.calMe;
    if (saved.calNames && typeof saved.calNames === 'object') calNames = { ...saved.calNames };
    // 表示する時間帯（依頼 562）。**矛盾する組み合わせは読み込まない。**
    // 終わりが始まりより前だと、時間が一つも無い表になるため。
    if (Number.isInteger(saved.calFrom) && Number.isInteger(saved.calTill)
        && saved.calFrom >= 0 && saved.calTill <= 24 && saved.calTill > saved.calFrom) {
        calFrom = saved.calFrom;
        calTill = saved.calTill;
    }
    if (typeof saved.calHereColor === 'string' && /^#[0-9a-f]{6}$/i.test(saved.calHereColor)) calHereColor = saved.calHereColor;
    if (saved.calColors && typeof saved.calColors === 'object') calColors = saved.calColors;
    // 予定表ごとに選んだ色（依頼 711）。**`#rrggbb` の形の値だけを読み込む。**
    // 利用者が設定ファイルを手で書き換えた文字が、そのまま style に入らないようにするため。
    if (saved.calShelfColors && typeof saved.calShelfColors === 'object') {
        calShelfColors = {};
        for (const [k, v] of Object.entries(saved.calShelfColors)) {
            if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) calShelfColors[k] = v;
        }
    }
    paintHereColor();
}

/// 設定から画面の表示（表示形式・列の幅・文字の大きさ・並び順・テーマ）を読んで反映する。
function bootScreen(saved) {
    if (saved.view === 'read' || saved.view === 'split' || saved.view === 'write') {
        view = saved.view;
    }
    moreMarks = !!saved.moreMarks;
    drawMarks();
    // **上部のバーのアイコンを先に表示する。** ノートを一つも開かないまま終わる起動もある
    // （初めて起動したときなど）。そのとき設定の ⚙ が表示されていないと、
    // 保存場所を設定する手段がどこにも無いため。
    drawIcons();
    applyView();
    // ドラッグして列の幅を変える縦棒（依頼 596）。**保存した幅を先に戻してから**有効にする。
    grabsUp();
    if (typeof saved.railWidth === 'number') setPaneWidth('rail', saved.railWidth);
    if (typeof saved.listWidth === 'number') setPaneWidth('list', saved.listWidth);
    if (saved.railOff) { railOff = true; document.body.classList.add('norail'); }
    if (saved.listOff) { listOff = true; document.body.classList.add('nolist'); }
    // この時点ではエディタはまだ無い。vim モードはエディタを作成したときに反映する（`makeEditor` の末尾）。
    if (saved.vim) vimOn = true;
    if (saved.autoSave === false) autoSave = false;
    if (Array.isArray(saved.faces)) usedFaces = saved.faces.slice(0, 24);
    if (typeof saved.fontStep === 'number') fontStep = saved.fontStep;
    // ボタンの状態は起動の時点で合わせる（エディタを作成する前から、上部のバーの文字の大きさのボタンは表示されるため）。
    setFont(fontStep, true);
    setCalFont(typeof saved.calFontStep === 'number' ? saved.calFontStep : 0, true);
    if (saved.order) order = saved.order;
    // **並び順の向きを保存していない古い設定でも読み込む。** 向きが無い場合は、その並び順の初期設定を使う。
    if (typeof saved.orderAsc === 'boolean') asc = saved.orderAsc;
    else asc = order === 'title';
    if (saved.tocOn) tocOn = true;
    if (saved.theme) setTheme(knownTheme(saved.theme));
    if (saved.lineNo) lineNo = true;
    drawOrder();
}

/// 前回開いていたタブと、表示していたノートを開き直す。
async function restoreTabs(saved) {
    // **前回開いていたタブを復元する。** iPhone 版が前回の状態を保存しているのと同じ考え方である。
    // 閉じて開くたびにタブが一つに戻ると、作業画面として使えないため。
    //
    // 保存したパスのうち**いまフォルダにあるものだけ**を並べる（削除・移動したノートを
    // 並べると、押下できないタブが残るため）。内容はまだ読まない。押下されたタブ
    // だけ読めば足りるため（`restoreTab` が空を返せば、そこで読む）。
    const back = (saved.tabs || []).filter((at) => state.notes.some((n) => n.path === at));
    if (back.length) tabs = back.map((at) => ({ path: at, keep: null }));
    const first = (saved.open && back.includes(saved.open)) ? saved.open : back[0];
    if (first) { showing = first; await openNote(first, { keep: true }); }
    else if (saved.open && state.notes.some((n) => n.path === saved.open)) await openNote(saved.open);
}

// 起動

(async function boot() {
    if (MAC) document.body.classList.add('mac');
    // **ボタンのツールチップに書いてあるキーも、実行中の OS の表記にする。**
    //
    // `index.html` には `title="言葉で探す（⌘F）"` のように直接書いてあるものが
    // ある。Windows には `⌘` というキーが無いため、そのままでは**押せないキーの案内**が
    // 表示される。起動時に一度だけすべての要素を走査して言い換える（`keyText` と同じ処理を使う）。
    if (!MAC) {
        for (const n of document.querySelectorAll('[title]')) {
            const t = n.getAttribute('title');
            if (!/[⌘⌃⇧⌥]/.test(t)) continue;
            n.setAttribute('title', t.replace(/[⌘⌃⇧⌥][^\s（）()]*/g, (m) => keyText(m)));
        }
    }
    el('blankmark').innerHTML = mark(54);
    // **どのビルドかを、画面を描画する前に確定する**（依頼 602）。あとで確定すると、
    // 会社向けのビルドでも最初の一瞬だけ Drive のラベルが表示されるため。
    await officeReady;
    const saved = await window.amber.recall();
    bootPlaces(saved);
    bootCalendar(saved);
    if (typeof saved.teamFile === 'string') { teamFile = saved.teamFile; teamClock(); }
    noBins = Array.isArray(saved.noBins) ? saved.noBins : [];
    incomings = (saved.incomings && typeof saved.incomings === 'object') ? saved.incomings : {};
    // フォルダの監視を開始し、amber の外でファイルが変更されたら通知を受ける。
    // 同じフォルダを二つの端末で使うことが前提のため、開き直さなくても変更を表示する必要がある。
    await rewatch();
    // 時刻のファイル名のまま残っているノートを、起動時に一度だけタイトルの名前に改名する（依頼 492・決めごと 7）。
    for (const p of state.places) {
        try {
            const got = await ask('tidynames', { path: p.dir });
            for (const r of got.renamed || []) afterRename(r.from, r.to);
        } catch { /* 改名できなくても起動は続ける */ }
    }
    await loadPalette();
    bootScreen(saved);
    booted = true;
    if (pendingGuest) { const at = pendingGuest; pendingGuest = null; openGuest(at); }
    let t = null;
    el('find').oninput = () => {
        state.filter = el('find').value;
        clearTimeout(t);
        t = setTimeout(async () => {
            const q = state.filter.trim();
            // 検索語の解釈は core が行う。**キー入力のたびではなく、入力が止まってから一度だけ問い合わせる。**
            state.groups = q ? ((await ask('terms', { q })).groups || []) : [];
            drawDrawers();
            drawList();
        }, 150);
    };

    await reload();
    await restoreTabs(saved);

    // **初めて使う利用者には、ようこそ画面を表示する**（依頼 654）。表示は**一覧を読み終えてから**行う。
    // 一覧も左の列もできていない画面に重ねると、閉じた瞬間に空の画面が表示されるため。
    //
    // また、会社向けの「保存場所はこれでよいか」の確認、案内（サンプルを開く）、
    // 同期の確認（件数を数える）は、いずれも `state.notes` を参照する。
    // `await reload()` の前に実行すると、ノートがあるのに `state.notes` が空のまま判定してしまうため。
    //
    // 会社向けのビルドかどうかは、`officeReady` が確定してから判定する。
    officeReady.then(async () => {
        // **案内を表示するのは、この起動でようこそ画面を表示した利用者だけにする。**
        // 以前から使っている利用者（`greeted` が保存されている利用者）の画面に、
        // 突然案内を重ねないため。もう一度見たい利用者は ⌘⇧P の「はじめの案内」から表示できる。
        const road = await helloIfFirst(saved);
        if (!road) return;
        // サインインまで完了した利用者には、**何を同期するかを先に表示する**（依頼 655）。
        // アップロード先が決まる前には同期の確認を表示できないため、この位置に置く。
        if (road === 'in') await firstSyncSheet();
        await tourIfFirst(saved);
    });

    // **終日の予定は、その日に amber を開いた時点で通知する**（`ringAllday`）。
    rangAllday = saved.rangAllday || {};
    await ringAllday();
    await catchUp();
    // amber を開いたまま日付が変わると、「開いた時点」が来ないまま当日が過ぎるため、
    // ウィンドウに戻った際、前回通知したときから**日付が変わっていれば**もう一度確認する。
    window.addEventListener('focus', () => {
        if (dayOf(Date.now() / 1000) !== alldayOn) { ringAllday(); catchUp(); }
    });

    // **未保存の変更がある場合は、閉じる前に保存する。**
    window.addEventListener('beforeunload', (e) => {
        if (state.dirty) save();
        // 表示画面の文字を保存できない場合は、閉じる前に main.js が確認する（PAPER.ja.md 六章の戊）。
        if (view !== 'write' && readCurrent() && readToMd() === null) e.returnValue = false;
    });
})();
