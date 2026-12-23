'use strict';
// 過去バージョン・シートと確認の画面・起動の処理（boot）。

/// ノートまたはフォルダの履歴を表示し、選んだ過去のバージョンの表示・復元・保護を行う。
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
    // 戻す前に、いまの内容を1世代残す。戻したあとでも、戻す前の内容に復元できるようにするためである。
    await ask('keep', { root, path: note, gap: 0, force: true });
    await ask('write', { path: note, text: old, force: true });
    await reload({});
    if (state.open && state.open.path === note) await openNote(note);
    say(pick.when + ' のバージョンに戻しました（いまのバージョンも残してあります）');
}

/// 過去のバージョンを、いまのノートを書き換えずに、参照のみのノートとして開く。
/// 利用者が内容を確認してから、戻すかどうかを決められるようにするためである。
async function openGuestText(title, text) {
    const at = await window.amber.scratch(title + '.md', text);
    if (!at) return;
    await openGuest(at);
}

// ダイアログ

/// 開いているダイアログの結果を受け取る関数。コマンドの選択・文字の入力・項目の選択は、`sheet` の
/// 1つのダイアログで行う。別々に作ると、Esc で閉じる処理などの動作に違いが生じるためである。
let sheetDone = null;

/// アプリの名前を、ロゴの表記で表示するための HTML（依頼 331）。ダイアログで HTML を使うのは名前の欄だけである。
/// タイトル（`.hd`）と補足（`.foot`）は、利用者が書いた文字が入るため `textContent` で表示する。
const BRAND = 'amb<span class="s">ə</span>r';

/// 一度に描画する行数の上限。絞り込みの対象の件数には、上限が無い。
const SHEET_ROWS = 200;

/// 一覧のダイアログの見出し・説明・入力欄を、渡された内容で表示する。
function sheetFrame(veil, input, { title, value, placeholder, items, foot, bare, brand }) {
    // 選択肢が4つ以下の場合は、入力欄を表示しない。絞り込む必要が無いためである。
    // 要素は残す。上下キーと Enter キーを入力欄が受け取っており、削除するとキーボードで選べないためである。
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
        // 描画しなかった件数を表示する。件数が無いと、利用者には項目が存在しないように見えるためである。
        + (total > shown.length
            ? '<div class="more">ほか ' + (total - shown.length)
              + ' 件。入力すると絞り込めます</div>'
            : '');
}

/// 一覧の項目のうち、入力した文字を名前か補足のどこかに含むものを返す。描画とキー操作で、同じ結果を使う。
/// 利用者が入力する語は、名前の先頭ではなく途中の語である場合が多いため、途中の一致も含める。
function sheetHits(items, typed) {
    const q = typed.trim().toLowerCase();
    return items.filter((i) => {
        // `word` のある項目は、利用者が `word` の語を入力するまで表示しない（依頼 473）。
        // 会社向けの項目を、初めて amber を使う利用者の一覧に表示しないためである。
        if (i.word) return q.includes(i.word);
        return !q || (i.name + ' ' + (i.sub || '')).toLowerCase().includes(q);
    });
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
        const hit = sheetHits(items, input.value);
        // 全件から絞り込み、描画は先頭の `SHEET_ROWS` 行だけにする。コマンドパレット（依頼 414）など、
        // 項目の多い一覧を全件描画すると、1回のキー入力ごとに千行以上を組み立てる場合があるためである。
        const shown = hit.slice(0, SHEET_ROWS);
        // 見出しの行は選択の対象にしない。
        // 見出しを選択していると、利用者が Enter キーを押下しても何も実行されないためである。
        const pickable = shown.filter((i) => !i.head);
        at = Math.min(at, Math.max(pickable.length - 1, 0));
        list.innerHTML = sheetHtml(shown, hit.length, at);
        for (const row of list.querySelectorAll('.it')) {
            row.onclick = () => closeSheet(pickable[Number(row.dataset.n)].value);
            // マウスを乗せた行を選択する（依頼 613）。押下する行と、強調して表示する行を一致させるためである。
            // 一覧は描き直さず、強調の `.on` だけを移す。マウスを動かすたびに全部の行を描画しないためである。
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
        // 変換中の Enter キーは変換の確定として扱い、ダイアログを決定しない。変換中は `isComposing` が真になる。
        // `isComposing` を使えない環境では、`keyCode` が 229 かどうかで変換中かを判定する。
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Escape') { e.preventDefault(); closeSheet(null); return; }
        if (!items) {
            if (isEnter(e)) { e.preventDefault(); closeSheet(input.value); }
            return;
        }
        // 矢印キーと Enter キーの対象は、描画した行だけにする（上限は `SHEET_ROWS`）。
        // 描画していない行へ移動すると、選択中の行が画面に表示されないためである。
        const hit = sheetHits(items, input.value).slice(0, SHEET_ROWS).filter((i) => !i.head);
        if (e.code === 'ArrowDown') { e.preventDefault(); at = Math.min(at + 1, hit.length - 1); draw(); }
        else if (e.code === 'ArrowUp') { e.preventDefault(); at = Math.max(at - 1, 0); draw(); }
        else if (isEnter(e)) {
            e.preventDefault();
            if (hit[at]) closeSheet(hit[at].value);
        }
    };
    // ダイアログの外側の幕を押下したら取り消す。ダイアログの中を押下しても閉じない。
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
/// 1つ選ぶダイアログ。`items` は `{ name, sub, key, value }`。
/// `bare` が真の場合は、文字を入力する欄を表示しない（押下して選ぶだけの一覧になる）。
const askPick = (title, items, foot, bare, brand) =>
    sheet({ title, items, placeholder: '絞り込む', foot, bare, brand });

/// 確認のダイアログを表示し、実行するボタンを押下した場合に真を返す。元に戻せない操作の確認だけに使う。
/// `yes` と `no` はボタンの名前である。質問とボタンが対応しない場合に、名前を渡す。
function askYes(title, yes = 'はい', no = 'やめる') {
    return sheet({ title, bare: true, items: [
        { name: yes, value: true },
        { name: no, value: false },
    ] }).then((v) => v === true);
}

/// 未保存の変更を保存するかを確認し、保存する場合に真を返す。
/// ボタンを押下せずに閉じた場合は、変更を失わないように、もう一度確認する。
async function askSave(name) {
    for (;;) {
        const v = await sheet({
            title: '「' + name + '」の変更を保存しますか。保存しない場合、変更は失われます。',
            bare: true, items: [{ name: '保存する', value: true }, { name: '保存しない', value: false }],
        });
        if (v !== null) return v;
    }
}

// HTML のエスケープ

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
const escapeAttr = escapeHtml;

/// 設定から保存ディレクトリの一覧を読み、state.places と state.root に入れる。
function bootPlaces(saved) {
    // 保存ディレクトリ（依頼 511）。設定に `places` が無い場合は、`root` を1つ目の保存ディレクトリにする。
    // 起動しただけで設定が変わらないように、読み取った結果は設定に書き戻さない。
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
    // 表示する時間帯（依頼 562）。終わりが始まりより前の組み合わせは読み込まない。
    // 表示する時間が1つも無い表になるためである。
    if (Number.isInteger(saved.calFrom) && Number.isInteger(saved.calTill)
        && saved.calFrom >= 0 && saved.calTill <= 24 && saved.calTill > saved.calFrom) {
        calFrom = saved.calFrom;
        calTill = saved.calTill;
    }
    if (typeof saved.calHereColor === 'string' && /^#[0-9a-f]{6}$/i.test(saved.calHereColor)) calHereColor = saved.calHereColor;
    if (saved.calColors && typeof saved.calColors === 'object') calColors = saved.calColors;
    // 予定表ごとに選んだ色（依頼 711）。`#rrggbb` の形の値だけを読み込む。
    // 利用者が設定ファイルに手で書いた文字が、そのまま style に入らないようにするためである。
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
    // 上部のバーのアイコンを、ノートを開く前に表示する。初めて起動したときはノートを開かず、
    // ⚙ が表示されていないと、利用者が保存場所を設定できないためである。
    drawIcons();
    applyView();
    // 列の幅をドラッグで変える縦棒（依頼 596）を有効にし、保存した幅を反映する。
    grabsUp();
    if (typeof saved.railWidth === 'number') setPaneWidth('rail', saved.railWidth);
    if (typeof saved.listWidth === 'number') setPaneWidth('list', saved.listWidth);
    if (saved.railOff) { railOff = true; document.body.classList.add('norail'); }
    if (saved.listOff) { listOff = true; document.body.classList.add('nolist'); }
    // vim モードの設定だけを読み込む。エディタは後で作成するため、`makeEditor` の末尾が反映する。
    if (saved.vim) vimOn = true;
    if (saved.autoSave === false) autoSave = false;
    if (Array.isArray(saved.faces)) usedFaces = saved.faces.slice(0, 24);
    if (typeof saved.fontStep === 'number') fontStep = saved.fontStep;
    // ボタンの状態は起動の時点で合わせる（エディタを作成する前から、上部のバーの文字の大きさのボタンは表示されるため）。
    setFont(fontStep, true);
    setCalFont(typeof saved.calFontStep === 'number' ? saved.calFontStep : 0, true);
    if (saved.order) order = saved.order;
    // 設定に並び順の向きが無い場合は、並び順ごとの初期設定の向きを使う。
    if (typeof saved.orderAsc === 'boolean') asc = saved.orderAsc;
    else asc = order === 'title';
    if (saved.tocOn) tocOn = true;
    if (saved.theme) setTheme(knownTheme(saved.theme));
    if (saved.lineNo) lineNo = true;
    drawOrder();
}

/// 前回開いていたタブと、表示していたノートを開き直す。
async function restoreTabs(saved) {
    // 前回開いていたタブのうち、ノートがフォルダに残っているものを復元する。
    // ノートの内容は、利用者がタブを押下したときに読み込む。
    const back = (saved.tabs || []).filter((at) => state.notes.some((n) => n.path === at));
    if (back.length) tabs = back.map((at) => ({ path: at, keep: null }));
    const first = (saved.open && back.includes(saved.open)) ? saved.open : back[0];
    if (first) { showing = first; await openNote(first, { keep: true }); }
    else if (saved.open && state.notes.some((n) => n.path === saved.open)) await openNote(saved.open);
}

// 起動

(async function boot() {
    if (MAC) document.body.classList.add('mac');
    // ツールチップに書いてあるキーを、Windows の表記に書き換える。`index.html` には
    // `title="言葉で探す（⌘F）"` のように書いてあり、Windows のキーボードには `⌘` が無いためである。
    if (!MAC) {
        for (const n of document.querySelectorAll('[title]')) {
            const t = n.getAttribute('title');
            if (!/[⌘⌃⇧⌥]/.test(t)) continue;
            n.setAttribute('title', t.replace(/[⌘⌃⇧⌥][^\s（）()]*/g, (m) => keyText(m)));
        }
    }
    el('blankmark').innerHTML = mark(54);
    // 会社向けのビルドかどうかを、画面を描画する前に確定する（依頼 602）。
    // 後で確定すると、会社向けのビルドでも、起動の直後に Drive のラベルが表示されるためである。
    await officeReady;
    const saved = await window.amber.recall();
    bootPlaces(saved);
    bootCalendar(saved);
    if (typeof saved.teamFile === 'string') { teamFile = saved.teamFile; teamClock(); }
    noBins = Array.isArray(saved.noBins) ? saved.noBins : [];
    incomings = (saved.incomings && typeof saved.incomings === 'object') ? saved.incomings : {};
    // フォルダの監視を開始し、amber の外でファイルが変更されたら通知を受ける。
    // 同じフォルダを2つの端末で使うことが前提のため、開き直さなくても変更を表示する必要がある。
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
            // 検索語の解釈は core が行う。問い合わせは、キー入力のたびではなく、入力が止まってから1回だけ行う。
            state.groups = q ? ((await ask('terms', { q })).groups || []) : [];
            drawDrawers();
            drawList();
        }, 150);
    };

    await reload();
    await restoreTabs(saved);

    // 初めて使う利用者には、一覧を読み終えてから、ようこそ画面を表示する（依頼 654）。
    // 続けて表示する案内と同期の確認が、`reload` で読み込んだ `state.notes` を参照するためである。
    officeReady.then(async () => {
        // 案内は、今回の起動でようこそ画面を表示した利用者にだけ表示する。
        // 以前から使っている利用者は、⌘⇧P の「はじめの案内」から表示できる。
        const road = await helloIfFirst(saved);
        if (!road) return;
        // サインインまで完了した利用者には、案内の前に、何を同期するかを表示する（依頼 655）。
        // 同期の確認は、アップロード先が決まった後でないと表示できないためである。
        if (road === 'in') await firstSyncSheet();
        await tourIfFirst(saved);
    });

    // 終日の予定は、予定の日に amber を開いた時点で通知する（`ringAllday`）。
    rangAllday = saved.rangAllday || {};
    await ringAllday();
    await catchUp();
    // ウィンドウに戻ったときに、前回通知した日から日付が変わっていれば、終日の予定をもう一度確認する。
    // amber を開いたまま日付が変わると、起動時の通知が行われないためである。
    window.addEventListener('focus', () => {
        if (dayOf(Date.now() / 1000) !== alldayOn) { ringAllday(); catchUp(); }
    });

    // 未保存の変更がある場合は、閉じる前に保存する。
    window.addEventListener('beforeunload', (e) => {
        if (state.dirty) save();
        // 表示画面の文字を保存できない場合は、閉じる前に main.js が確認する（PAPER.ja.md 6章の戊）。
        if (view !== 'write' && readCurrent() && readToMd() === null) e.returnValue = false;
    });
})();
