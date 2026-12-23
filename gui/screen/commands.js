'use strict';
// コマンドの一覧（コマンドパレットと ⋯ のメニュー）と、メニューの表示。

// デスクトップ版のコマンドの一覧

/// チームの予定表のコマンドを、コマンドパレットに表示するための語（依頼 473）。
/// 日本語の変換の途中で偶然に一致しないように、英字にする。
const TEAM_WORD = 'csv';

/// コマンドの一覧。コマンドパレットと、⋯・⚙ のメニューが参照する。`menu` は ⋯、`app` は ⚙ のメニューに表示するコマンドである。
/// `need` は実行の条件（`note` は開いているノートなど）、`word` は表示するために入力する語を表す。
const CMDS = [
    { id: 'new', name: '新しいノート', key: '⌘N', run: () => cmdNewNote() },
    { id: 'tmpl', name: 'テンプレートから新しいノート', sub: '「' + TEMPLATES + '」フォルダの中身',
      run: cmdTemplate },
    // 外部の Web のページを取得するため、会社向けのビルドでは表示しない（`net`）。
    { id: 'clip', name: 'Web からインポート', sub: 'URL を渡すと、一件のノートに', net: true, run: cmdClip },
    { id: 'outside', name: 'ほかの場所のノートを開く', key: '⌘O', app: true,
      run: cmdOpenOutside },
    // `⌘S` は「現状バージョン保存」に割り当てているため、「保存」にはキーを表示しない。
    { id: 'save', name: '保存', sub: '入力すると自動でも保存されます', need: 'note', run: () => save() },
    { id: 'read', name: '表示 / コードを入れ替え', key: '⌘E', need: 'note', run: () => toggleRead() },
    { id: 'split', name: '並べて表示', key: '⌘P', need: 'note', run: () => toggleSplit() },
    // 左の列と一覧の折りたたみは、キーを知らない利用者のために、⚙ のメニューにも表示する。
    { id: 'rail', name: '左の列を折りたたむ', key: '⌘/', app: true, run: () => toggleRail() },
    { id: 'list', name: '一覧を折りたたむ', key: '⌘⌥/', app: true, run: () => toggleList() },
    { id: 'find', name: 'ノートを探す', key: '⌘F', run: () => openFind() },
    // カレンダーは、左の列にあるため、⚙ のメニューには表示しない。
    { id: 'cal', name: 'カレンダー', sub: '予定と、その日のノートを 1 つで', run: cmdCalendar },
    { id: 'sub', name: 'カレンダー設定追加', sub: 'iCal の URL を読みます（Google カレンダーなど）',
      app: true, net: true, run: cmdSubscribe },
    { id: 'unsub', name: 'カレンダー設定解除', app: true, net: true, run: cmdUnsubscribe },
    { id: 'calset', name: 'カレンダー表示設定', sub: 'どの予定表を出すか・土日を出すか', app: true, run: cmdCalSettings },
    // チームの予定表のコマンドは、コマンドパレットで `TEAM_WORD` を入力するまで表示しない（依頼 473）。
    // ほかのアプリが書き出した CSV が必要で、使わない利用者には何の機能か分からないためである（依頼 471）。
    { id: 'team', name: 'チームの予定表を読む（CSV）', word: TEAM_WORD,
      sub: 'ほかのアプリが書き出した予定表を、人ごとに並べます', run: cmdTeam },
    { id: 'teamoff', name: 'チームの予定表を読むのをやめる', word: TEAM_WORD,
      run: cmdTeamOff },
    { id: 'when', name: '期間で絞る', run: () => openDrawer('when') },

    // ノートに対する操作（⋯ のメニューと、ノートの右クリックに表示する）。
    { id: 'star', name: 'ブックマークに登録する', key: '⌘D', need: 'note', menu: true, run: cmdStar },
    { id: 'tags', name: 'タグ設定', need: 'note', menu: true, run: cmdTags },
    // ほかの人から受け取った共有フォルダのノートには、「移動」と「共有をやめる」を表示しない（RQ-F-SYN-23）。
    // 移動すると、相手の画面からノートが消えるためである。core の `move` も拒否する。
    { id: 'move', name: 'フォルダへ移動', need: 'mine', menu: true, run: cmdMove },
    { id: 'toshare', name: 'グループと共有する', need: 'mine', menu: true, net: true, run: cmdToShare },
    // 通知設定は、上部のバーのベルのアイコンから開けるため、メニューには表示しない。
    { id: 'remind', name: '通知設定', need: 'note', run: cmdRemind },
    { id: 'dup', name: '複製', sub: '同じ中身のノートをもう一つ', need: 'note', menu: true,
      run: cmdDup },
    { id: 'totmpl', name: 'このノートをテンプレートにする', sub: '「' + TEMPLATES + '」フォルダへコピーします',
      need: 'note', menu: true, run: cmdToTemplate },
    { id: 'export', name: 'エクスポート', need: 'note', menu: true, run: cmdExport },
    // タイトル・一覧の右クリックと ⋯ のメニューに、同じコマンドを表示する（依頼 612）。
    { id: 'rename', name: 'タイトルを直す', need: 'note', menu: true, run: renameTitle },
    { id: 'copyname', name: 'ファイル名をコピー', need: 'note', menu: true,
      run: () => copyText(baseOf(state.open.path), 'ファイル名') },
    { id: 'copypath', name: '場所をコピー', need: 'note', menu: true,
      run: () => copyText(state.open.path, '保存場所') },
    { id: 'reveal', name: MAC ? 'Finder で表示' : 'エクスプローラーで表示',
      need: 'note', menu: true, run: () => revealAt(state.open.path) },
    // 目次と拡大は、☰ と ⤢ の記号だけでは区別しにくいため、メニューに名前でも表示する。
    { id: 'toc', name: '目次', key: '⌘⇧O', need: 'note', menu: true, run: () => toggleToc() },
    { id: 'closetab', name: 'このタブを閉じる', need: 'note', menu: true,
      run: () => closeTab(showing) },
    { id: 'zen', name: 'ノートだけを大きく', key: 'F12', need: 'note', menu: true, run: () => setZen(!zen) },
    { id: 'delete', name: BIN + 'へ入れる', need: 'note', menu: true, sep: true, run: cmdDelete },

    // amber 全体に対する操作（⚙ のメニューに表示する）。
    { id: 'keys', name: 'ショートカット一覧', key: '⌘⇧/', app: true, run: cmdKeys },
    { id: 'syntax', name: 'マークダウンの書き方', app: true, run: cmdSyntax },
    { id: 'theme', name: 'テーマ', app: true, run: cmdTheme },
    { id: 'autosave', name: '自動保存', app: true, run: cmdAutoSave },
    { id: 'vim', name: 'vimモード', app: true, run: cmdVim },
    { id: 'lineno', name: '行番号', app: true, run: cmdLineNo },
    // ノートの取り込みと書き出し。サンプルのノートも、ノートを取り込む操作のため、インポートと並べる。
    { id: 'bring', name: 'インポート', sub: 'ほかの .md をノートに', app: true, sep: true, run: cmdBring },
    // OneNote の取り込みは、「インポート」の隣に置く（依頼 621）。
    // 端末のファイルを読むだけで外部のネットワークに接続しないため、会社向けのビルドにも表示する。
    { id: 'onenote', name: 'OneNote を取り込む', sub: 'OneNote が書き出した .onepkg / .one から取り込みます', app: true, run: cmdOneNote },
    { id: 'welcome', name: 'サンプルのノートを入れる', app: true, run: cmdWelcome },
    { id: 'spare', name: '使われていない画像', app: true,
      sub: 'どのノートも使っていない画像を、選んで' + BIN + 'へ', run: cmdSpare },
    { id: 'backup', name: 'バックアップ', app: true, run: cmdBackup },
    { id: 'restore', name: 'バックアップから戻す', app: true, run: cmdRestore },
    // 保存ディレクトリの追加・変更・削除と、同期先の設定は、1つの画面で行う（依頼 511）。
    { id: 'places', name: '保存ディレクトリの追加・変更・削除', app: true, run: cmdPlaces },
    // 初回に1度だけ表示する「はじめの案内」を、後から読み直すための入口（依頼 656）。
    { id: 'tour', name: 'はじめの案内', sub: 'amber の使いかたを、もう一度見る',
      app: true, run: () => startTour(true) },
    // グループカレンダーの削除は、元に戻せないため、毎日使うボタンの隣ではなく ⚙ のメニューに置く（依頼 535）。
    { id: 'groupdrop', name: 'グループカレンダーを削除する', app: true, need: 'group', net: true, run: cmdDropGroup },
    { id: 'sync', name: '同期', app: true, net: true, sub: '同期していません', run: cmdSync },
    { id: 'refresh', name: '読み直す', key: 'F5', app: true, sub: 'フォルダをもう一度読みます', run: cmdRefresh },
    { id: 'all', name: 'コマンド一覧', key: '⌘⇧P', app: true, sep: true, run: () => palette() },
    { id: 'about', name: 'ambər について', app: true, run: cmdAbout },
    // ノートのロック（依頼 629）。開いているノートに対する操作のため、⚙ ではなくノートのメニューに置く。
    { id: 'lock', name: 'このノートをロックする', sub: 'うっかり書き換えないように',
      need: 'note', menu: true, run: () => cmdLock(true) },
    { id: 'unlock', name: 'このノートのロックをやめる', need: 'note', menu: true, run: () => cmdLock(false) },
    { id: 'history', name: '過去バージョン', need: 'note', menu: true, run: () => cmdHistory() },
    { id: 'keepnow', name: 'いまのバージョンを保護', key: '⌘S', need: 'note', menu: true, run: cmdKeepNow },
    // `id` は重複させない。メニューの補足の文言（`openMenu`）と試験が、`id` でコマンドを見分けるためである。
    { id: 'undo', name: '一つ戻す', key: '⌘Z', need: 'note', run: () => stepBack(false) },
    { id: 'redo', name: 'やり直す', key: '⌘⇧Z', need: 'note', run: () => stepBack(true) },

    // コマンドパレットには表示するが、メニューには表示しないもの
    { id: 'mkbook', name: '新しいフォルダを作る', run: () => cmdMkBook() },
    { id: 'color', name: 'フォルダに色をつける', sub: 'フォルダを右クリックでも', run: () => cmdColor() },
    { id: 'tablist', name: '開いているノートの一覧', sub: 'タブが多いときに、名前で選ぶ', run: () => cmdTabList() },
    { id: 'bigger', name: '文字を大きく', key: '⌘+', run: () => setFont(fontStep + 1) },
    { id: 'smaller', name: '文字を小さく', key: '⌘−', run: () => setFont(fontStep - 1) },
    { id: 'font0', name: '文字の大きさを戻す', key: '⌘0', run: () => setFont(0) },
];

/// コマンドの表にも書式のボタンの列にも無いキー操作。ショートカットの一覧（`cmdKeys`）に表示する。
const LOOSE_KEYS = [
    ['一覧を上下する', '↑ ↓ / J K', '一覧を見ているとき'],
    ['そのノートを開いて入力する', 'Enter', '一覧を見ているとき'],
    [BIN + 'へ入れる', 'Delete', '選んでいるノートを（確認してから）'],
    ['ノートを探す', '/', '一覧を見ているとき'],
    ['閉じる・やめる', 'Esc', 'ポップアップ・ツール・大きい画面から'],
    ['次のマスへ', 'Tab', '表の中で（' + keyText('⇧Tab') + ' で前へ、最後で押すと行が増える）'],
];

/// ショートカットの一覧（⌘⇧/）を表示し、選択したコマンドを実行する。
/// 書式のボタンの列とメニューに分かれているキーを、1か所で確認できるようにするためである。
async function cmdKeys() {
    const rows = [];
    const put = (name, key, sub, run) => rows.push({ name, key, sub, run });

    rows.push({ name: '書く道具（記号）', sub: '「表示」と「コード」の両方で使えます', head: true });
    for (const [name, key, run] of MARKS.flat()) {
        if (name === '|' || !run) continue;
        // 見出しは、キーとボタンで動作が異なるため、両方の動作を書く。
        // キーは指定した深さの見出しにし、ボタンは押下するたびに深くする。
        if (name === '見出し') { put(name, '⌘1 ⌘2 ⌘3 ⌘4', '一回でその深さに（下のボタンは押すたび深く）', run); continue; }
        put(name, key || '', key ? '' : '下のボタンから', run);
    }
    put('マークダウンの書き方', '', '記号そのものを見る', cmdSyntax);

    rows.push({ name: 'デスクトップ版の操作', sub: 'どこで入力していても使えます', head: true });
    for (const c of CMDS) {
        if (!c.key || !canRun(c)) continue;
        put(c.name, keyText(c.key), '', () => c.run());
    }

    rows.push({ name: 'その他', head: true });
    for (const [name, key, sub] of LOOSE_KEYS) put(name, key, sub);

    const pick = await askPick('ショートカット一覧',
        rows.map((r, n) => ({ name: r.name, sub: r.sub || '', key: keyText(r.key), head: r.head, value: n })),
        '選ぶと、その場で動きます');
    if (pick === null) return;
    const hit = rows[pick];
    if (hit && hit.run) await hit.run();
}

const canRun = (c) => (c.need !== 'note' || !!state.open)
    && (c.need !== 'mine' || !!(state.open && !state.open.received))
    // グループを持っていない人には「削除」を表示しない（依頼 535）。
    // 「削除」はグループの作成者だけが実行できる。招待された人は削除できない。
    && (c.need !== 'group' || !!(groupCal && groupCal.id))
    // 会社向けのビルドでは、外部のネットワークに接続するコマンド（`net`）を、コマンドパレットにも表示しない。
    && !(OFFICE && c.net);

/// コマンドパレット（⌘⇧P）を表示する。コマンド・フォルダ・タグを、1つの一覧から名前で検索できる（依頼 414）。
async function palette() {
    const rows = [];
    const head = (name, sub) => rows.push({ name, sub, head: true });

    head('コマンド');
    // カレンダーは、左の列のいちばん上にあるため表示しない。
    for (const c of CMDS.filter((c) => canRun(c) && c.id !== 'cal')) {
        rows.push({
            name: c.name, key: keyText(c.key), run: () => c.run(),
            // `word` のある項目は、利用者が `word` の語を入力するまで表示しない（依頼 473）。
            word: c.word,
        });
    }

    // 「このノートの見出し」と「ノートを開く」の区分は表示しない（本人の指定）。
    // 見出しは目次（⌘⇧O）で、ノートは一覧の検索欄で探せるため。

    const go = (kind, what) => () => {
        state.dest = { kind, what };
        drawRail();
        drawList();
    };
    if (state.books.length) {
        head('フォルダを開く');
        for (const b of state.books) {
            rows.push({
                name: b,
                sub: state.notes.filter((x) => x.book === b || x.book.startsWith(b + '/')).length + ' 件',
                run: go('book', b),
            });
        }
    }
    const tags = tagsOf(state.notes);
    if (tags.length) {
        head('タグで絞り込む');
        for (const [t, c] of tags) rows.push({ name: t, sub: c + ' 件', run: go('tag', t) });
    }

    const pick = await askPick('何をしますか',
        rows.map((r, n) => ({
            name: r.name, sub: r.sub || '', key: r.key || '', head: r.head,
            word: r.word, value: n,
        })),
        '↑↓ で選び、Enter で決定');
    if (pick === null) return;
    const hit = rows[pick];
    if (hit && hit.run) await hit.run();
}

/// ⋯ のメニューを表示する。コマンドパレットと同じ `CMDS` から、ノートに関わるコマンドだけを表示する。
/// `which` が `app` の場合は、amber 全体の設定のメニューを表示する。
function openMenu(at, which) {
    const key = which === 'app' ? 'app' : 'menu';
    const items = CMDS.filter((c) => c[key] && canRun(c)).map((c) => {
        // 現在の設定値を、コマンドの名前の下に表示する。有効と無効は「オン」と「オフ」で表示する。
        if (c.id === 'theme') return { ...c, sub: themeName() };
        if (c.id === 'vim') return { ...c, sub: vimOn ? 'オン' : 'オフ' };
        if (c.id === 'lineno') return { ...c, sub: lineNo ? 'オン' : 'オフ' };
        if (c.id === 'rail') return { ...c, name: railOff ? '左の列を表示する' : '左の列を折りたたむ' };
        if (c.id === 'list') return { ...c, name: listOff ? '一覧を表示する' : '一覧を折りたたむ' };
        if (c.id === 'autosave') return { ...c, sub: autoSave ? 'オン：入力すると保存されます' : 'オフ：「保存」を押下したときに保存されます' };
        if (c.id === 'places') {
            return { ...c, sub: manyPlaces() ? state.places.map((p) => p.name).join('・') : shortPath(state.root) };
        }
        if (c.id === 'sync') return { ...c, sub: syncLabel() };
        if (c.id === 'toshare') {
            if (state.open && state.open.shared) {
                // 共有をやめたときにノートを戻すフォルダを、押下する前に表示する。
                const home = homeOf(state.open);
                return { ...c, name: 'グループとの共有をやめる',
                    sub: home ? '「' + home.split('/').pop() + '」へ戻します' : 'いちばん上へ戻します' };
            }
            const to = state.shares[0];
            return { ...c, sub: to
                // 共有しているフォルダが無い場合は、「グループ」フォルダを作成して移すことを表示する。
                ? '「' + (to.at.split('/').pop() || 'すべて') + '」へ移します'
                : '「グループ」というフォルダを作って、そこへ移します' };
        }
        return c;
    });
    // `sep` の付いたコマンドの手前に、区切り線を表示する。
    popMenu(items, at);
}

/// メニューを表示する。右クリックなどのメニューは、画面の端での配置をそろえるため、すべて `popMenu` で表示する。
/// `at` は、押下した位置（`{x, y}`）か、右端をそろえるボタンの位置（`{right, bottom}`）である。
function popMenu(items, at) {
    const box = el('more');
    const rows = items.filter(Boolean);
    if (!rows.length) return;
    box.innerHTML = rows.map((c, n) =>
        (c.sep ? '<div class="sep"></div>' : '')
        + '<button data-n="' + n + '"' + (c.dim ? ' disabled' : '') + '>'
        + (c.html || escapeHtml(c.name))
        + (c.sub ? '<span class="sub">' + escapeHtml(c.sub) + '</span>' : '')
        + (c.key ? '<span class="k">' + escapeHtml(keyText(c.key)) + '</span>' : '')
        + '</button>').join('');
    for (const b of box.querySelectorAll('button')) {
        b.onclick = async () => {
            closeMenu();
            const c = rows[Number(b.dataset.n)];
            if (c && c.run) await c.run();
        };
    }
    box.hidden = false;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    // メニューは、ボタンの右端か、押下した位置にそろえる。
    // 画面の下に収まらない場合は上に表示し、画面の外へは出さない。
    const x = at.right !== undefined ? at.right - w : at.x;
    const y = at.bottom !== undefined ? at.bottom + 6 : at.y + 4;
    box.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
    box.style.top = (y + h > innerHeight - 8 ? Math.max(8, y - h - 10) : y) + 'px';
    setTimeout(() => document.addEventListener('mousedown', closeMenuOnce, { once: true }), 0);
}

function closeMenu() { el('more').hidden = true; }
function closeMenuOnce(e) { if (!el('more').contains(e.target)) closeMenu(); }
