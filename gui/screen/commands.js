'use strict';
// コマンドの一覧（コマンドパレットと ⋯ のメニュー）と、メニューの表示。

// デスクトップ版ができること、ひとつの表

/// **コマンドパレットも ⋯ のメニューも、この表を参照する。**
///
/// 二か所に書くと、片方にだけ追加された命令ができ、一方のメニューに命令が無い状態になるため。
/// `need` は命令の実行に必要なもので、`note` は開いているノート、`root` は
/// 保存場所（常にある）を表す。`menu` が真なら、⋯ のメニューにも表示する。
/// **合言葉。** 利用者がこの語を入力するまで、チームの予定表の2行はどこにも表示しない
/// （依頼 473）。日本語の語にしないのは、変換の途中で偶然表示されないようにするためである。
/// つまり、この命令は入力しようと決めた人だけが使う。
const TEAM_WORD = 'csv';

const CMDS = [
    { id: 'new', name: '新しいノート', key: '⌘N', run: () => cmdNewNote() },
    { id: 'tmpl', name: 'テンプレートから新しいノート', sub: '「' + TEMPLATES + '」フォルダの中身',
      run: cmdTemplate },
    // 外部の Web のページを取得するため、会社向けのビルドでは表示しない（`net`）。
    { id: 'clip', name: 'Web からインポート', sub: 'URL を渡すと、一件のノートに', net: true, run: cmdClip },
    { id: 'outside', name: 'ほかの場所のノートを開く', key: '⌘O', app: true,
      run: cmdOpenOutside },
    // **`⌘S` は「現状バージョン保存」に割り当てている**（処理する関数はキーの捕捉の段階にある）。
    // ここにも同じキーを書くと、一覧に二つ並び、どちらが実行されるのかを
    // 画面で示せないため。通常は入力すると自動で保存される。
    { id: 'save', name: '保存', sub: '入力すると自動でも保存されます', need: 'note', run: () => save() },
    { id: 'read', name: '表示 / コードを入れ替え', key: '⌘E', need: 'note', run: () => toggleRead() },
    { id: 'split', name: '並べて表示', key: '⌘P', need: 'note', run: () => toggleSplit() },
    // **⚙ のメニューにも表示する。** キー（`⌘/`）を覚えていない人が、
    // 左の列を畳む手段をほかに持たないため。Inkdrop もメニューに並べている。
    { id: 'rail', name: '左の列を折りたたむ', key: '⌘/', app: true, run: () => toggleRail() },
    { id: 'list', name: '一覧を折りたたむ', key: '⌘⌥/', app: true, run: () => toggleList() },
    { id: 'find', name: 'ノートを探す', key: '⌘F', run: () => openFind() },
    // **絞り込みは、命令ではなくなった。** タグ・フォルダ・期間の3つは、
    // 一覧の上部に絞り込みのボタンとして常に表示している。
    // 命令の表から呼ぶものが別にあると、同じ操作の入口が二つになるため。
    // カレンダーは **⚙ のメニューには表示しない**（本人の指定）。左の列にカレンダーがあるため。表には残す。
    { id: 'cal', name: 'カレンダー', sub: '予定と、その日のノートを 1 つで', run: cmdCalendar },
    { id: 'sub', name: 'カレンダー設定追加', sub: 'iCal の URL を読みます（Google カレンダーなど）',
      app: true, net: true, run: cmdSubscribe },
    { id: 'unsub', name: 'カレンダー設定解除', app: true, net: true, run: cmdUnsubscribe },
    { id: 'calset', name: 'カレンダー表示設定', sub: 'どの予定表を出すか・土日を出すか', app: true, run: cmdCalSettings },
    // **合言葉を入力するまで、どこにも表示しない**（依頼 473）。
    //
    // 会社の Outlook は外部から読める形式を提供しないので、別のアプリが
    // 書き出した CSV を読む（依頼 471）。amber は CSV を読むだけで、取得も書き戻しもしない。
    // ただし、初めて amber を使う人にこの2行が表示されると、何の機能か分からず戸惑うため。
    //
    // 表示する方法: 「何をしますか」（⌘⇧P）で `csv` と入力する。合言葉は
    // `TEAM_WORD` の1行で定義しているので、変更する場合はそこを変える。
    { id: 'team', name: 'チームの予定表を読む（CSV）', word: TEAM_WORD,
      sub: 'ほかのアプリが書き出した予定表を、人ごとに並べます', run: cmdTeam },
    { id: 'teamoff', name: 'チームの予定表を読むのをやめる', word: TEAM_WORD,
      run: cmdTeamOff },
    { id: 'when', name: '期間で絞る', run: () => openDrawer('when') },

    // このノートに対する操作（⋯ のメニューと、ノートの右クリック）
    { id: 'star', name: 'ブックマークに登録する', key: '⌘D', need: 'note', menu: true, run: cmdStar },
    { id: 'tags', name: 'タグ設定', need: 'note', menu: true, run: cmdTags },
    // **ほかの人から受け取った共有フォルダのノートには、「移動」と「共有をやめる」を表示しない**（RQ-F-SYN-23）。
    // 移動した時点で相手から見えなくなるためである。core の `move` も断る。
    { id: 'move', name: 'フォルダへ移動', need: 'mine', menu: true, run: cmdMove },
    { id: 'toshare', name: 'グループと共有する', need: 'mine', menu: true, net: true, run: cmdToShare },
    // **「通知設定」はメニューに表示しない。** 上部のバーのベルのアイコンを押下すると、同じダイアログが表示される。
    // 同じ操作の入口が二つあると、片方を修正したときにもう片方が
    // 古いまま残るため。表には残す（⌘⇧P から名前で検索できる）。
    { id: 'remind', name: '通知設定', need: 'note', run: cmdRemind },
    { id: 'dup', name: '複製', sub: '同じ中身のノートをもう一つ', need: 'note', menu: true,
      run: cmdDup },
    { id: 'totmpl', name: 'このノートをテンプレートにする', sub: '「' + TEMPLATES + '」フォルダへコピーします',
      need: 'note', menu: true, run: cmdToTemplate },
    { id: 'export', name: 'エクスポート', need: 'note', menu: true, run: cmdExport },
    // **タイトルの右クリックにしか無かった4つの命令を、ここに置く**（依頼 612・本人「どちらも同じ
    // ポップアップにできる？」）。命令の表に置くと、
    // 一覧の右クリックからも ⋯ からも ⌘⇧P からも同じ命令が表示されるため。
    { id: 'rename', name: 'タイトルを直す', need: 'note', menu: true, run: renameTitle },
    { id: 'copyname', name: 'ファイル名をコピー', need: 'note', menu: true,
      run: () => copyText(baseOf(state.open.path), 'ファイル名') },
    { id: 'copypath', name: '場所をコピー', need: 'note', menu: true,
      run: () => copyText(state.open.path, '保存場所') },
    { id: 'reveal', name: MAC ? 'Finder で表示' : 'エクスプローラーで表示',
      need: 'note', menu: true, run: () => revealAt(state.open.path) },
    // **目次と拡大は、ノートのメニューに名前で表示する。** ☰ と ⤢ の記号だけでは、
    // どちらが目次でどちらが拡大かを、押下するまで判断できないため。
    { id: 'toc', name: '目次', key: '⌘⇧O', need: 'note', menu: true, run: () => toggleToc() },
    { id: 'closetab', name: 'このタブを閉じる', need: 'note', menu: true,
      run: () => closeTab(showing) },
    { id: 'zen', name: 'ノートだけを大きく', key: 'F12', need: 'note', menu: true, run: () => setZen(!zen) },
    { id: 'delete', name: BIN + 'へ入れる', need: 'note', menu: true, sep: true, run: cmdDelete },

    // amber 全体に対する操作（⚙ のメニュー）
    // **`⌘⇧/` は「ショートカット一覧」に割り当てる。** メニューに表示したキーには、
    // 必ずそれを処理する関数が必要である。処理する関数が無いと、
    // メニューに書いたキーと実際の動作が一致しないため。
    { id: 'keys', name: 'ショートカット一覧', key: '⌘⇧/', app: true, run: cmdKeys },
    { id: 'syntax', name: 'マークダウンの書き方', app: true, run: cmdSyntax },
    { id: 'theme', name: 'テーマ', app: true, run: cmdTheme },
    { id: 'autosave', name: '自動保存', app: true, run: cmdAutoSave },
    { id: 'vim', name: 'vimモード', app: true, run: cmdVim },
    { id: 'lineno', name: '行番号', app: true, run: cmdLineNo },
    // ノートの取り込みと書き出し
    // **入れる三つを、並べて置く。** 同じ操作（ノートを取り込む）は同じ場所に並べる。
    // 「サンプルのノートを入れる」だけを列の下に離して置くと、
    // 利用者は「amber について」の下まで探さないため。
    // 「インポート」はエクスポートと対になる語として本人が決めた。
    { id: 'bring', name: 'インポート', sub: 'ほかの .md をノートに', app: true, sep: true, run: cmdBring },
    // **OneNote の取り込みは「インポート」の隣に置く**（依頼 621・本人が配置を確認した）。
    // 会社向けのビルドにも表示する。ネットワークに接続せず、手元の `.onepkg` を読むだけのため。
    { id: 'onenote', name: 'OneNote を取り込む', sub: 'OneNote が書き出した .onepkg / .one から取り込みます', app: true, run: cmdOneNote },
    { id: 'welcome', name: 'サンプルのノートを入れる', app: true, run: cmdWelcome },
    { id: 'spare', name: '使われていない画像', app: true,
      sub: 'どのノートも使っていない画像を、選んで' + BIN + 'へ', run: cmdSpare },
    { id: 'backup', name: 'バックアップ', app: true, run: cmdBackup },
    { id: 'restore', name: 'バックアップから戻す', app: true, run: cmdRestore },
    // **保存ディレクトリの追加・変更・削除と同期先の設定を、一つの入口で行う**（依頼 511・本人「保存
    // ディレクトリを追加・変更・削除っていう表現で全部できるようにしない？」）。
    { id: 'places', name: '保存ディレクトリの追加・変更・削除', app: true, run: cmdPlaces },
    // **はじめの案内を、もう一度表示する入口**（依頼 656）。
    // はじめの案内は初回に一度だけ表示し、「次へ」を押下すると先へ進む作りである。
    // 読まずに進めた人が、あとで読み直せるようにするため。
    { id: 'tour', name: 'はじめの案内', sub: 'amber の使いかたを、もう一度見る',
      app: true, run: () => startTour(true) },
    // **作成する操作があるなら、削除する操作も用意する**（依頼 535）。置き場所は ⚙ のメニューとする。
    // めったに使わず、元に戻せない操作なので、毎日使うボタンの隣には置かないため。
    { id: 'groupdrop', name: 'グループカレンダーを削除する', app: true, need: 'group', net: true, run: cmdDropGroup },
    { id: 'sync', name: '同期', app: true, net: true, sub: '同期していません', run: cmdSync },
    { id: 'refresh', name: '読み直す', key: 'F5', app: true, sub: 'フォルダをもう一度読みます', run: cmdRefresh },
    { id: 'all', name: 'コマンド一覧', key: '⌘⇧P', app: true, sep: true, run: () => palette() },
    { id: 'about', name: 'ambər について', app: true, run: cmdAbout },
    // ノートのロック（依頼 629）。**置き場所はノートのメニューとする。**
    // 開いているノートに対する操作なので、⚙（amber 全体の設定）には置かないため。
    { id: 'lock', name: 'このノートをロックする', sub: 'うっかり書き換えないように',
      need: 'note', menu: true, run: () => cmdLock(true) },
    { id: 'unlock', name: 'このノートのロックをやめる', need: 'note', menu: true, run: () => cmdLock(false) },
    { id: 'history', name: '過去バージョン', need: 'note', menu: true, run: () => cmdHistory() },
    { id: 'keepnow', name: 'いまのバージョンを保護', key: '⌘S', need: 'note', menu: true, run: cmdKeepNow },
    // **`back` / `fwd` は上の「前に見たノート」で使っている。** 同じ id を
    // 二つ置くと、コマンドパレットで選択したときに、先に見つかったほうが実行されるため。
    { id: 'undo', name: '一つ戻す', key: '⌘Z', need: 'note', run: () => stepBack(false) },
    { id: 'redo', name: 'やり直す', key: '⌘⇧Z', need: 'note', run: () => stepBack(true) },

    // 表には必要だが、メニューには表示しないもの
    { id: 'mkbook', name: '新しいフォルダを作る', run: () => cmdMkBook() },
    { id: 'color', name: 'フォルダに色をつける', sub: 'フォルダを右クリックでも', run: () => cmdColor() },
    { id: 'tablist', name: '開いているノートの一覧', sub: 'タブが多いときに、名前で選ぶ', run: () => cmdTabList() },
    { id: 'bigger', name: '文字を大きく', key: '⌘+', run: () => setFont(fontStep + 1) },
    { id: 'smaller', name: '文字を小さく', key: '⌘−', run: () => setFont(fontStep - 1) },
    { id: 'font0', name: '文字の大きさを戻す', key: '⌘0', run: () => setFont(0) },
];

/// 命令の表にも、書式のボタンの列にも表示しないキー操作。**この一覧にしか書いていないキー。**
///
/// 一覧を上下する ↑↓ や、表の中の Tab は、利用者が押下してみるまで分からない。
/// 覚えなくても使えるようにするには、まず**どこかに書いてある**必要があるため。
const LOOSE_KEYS = [
    ['一覧を上下する', '↑ ↓ / J K', '一覧を見ているとき'],
    ['そのノートを開いて入力する', 'Enter', '一覧を見ているとき'],
    [BIN + 'へ入れる', 'Delete', '選んでいるノートを（確認してから）'],
    ['ノートを探す', '/', '一覧を見ているとき'],
    ['閉じる・やめる', 'Esc', 'ポップアップ・ツール・大きい画面から'],
    ['次のマスへ', 'Tab', '表の中で（' + keyText('⇧Tab') + ' で前へ、最後で押すと行が増える）'],
];

/// ショートカットの一覧（⌘⇧/）を表示する。**一覧で検索できれば、キーを覚える必要はない。**
///
/// キーは書式のボタンの列の吹き出しと ⋯ のメニューに分かれて書いてあり、
/// **すべてを一度に確認できる場所が無いため**、この一覧に集める。
/// 一覧で選択した命令はその場で実行する。参照のみの一覧にすると、
/// 利用者が一覧を見ながらキーを入力し直すことになるため。
async function cmdKeys() {
    const rows = [];
    const put = (name, key, sub, run) => rows.push({ name, key, sub, run });

    rows.push({ name: '書く道具（記号）', sub: '「表示」と「コード」の両方で使えます', head: true });
    for (const [name, key, run] of MARKS.flat()) {
        if (name === '|' || !run) continue;
        // 見出しだけは、キーとボタンで動作が異なる。キーは1回の入力でその深さの見出しにし、
        // ボタンは押下するたびに深くする。そのため、一覧には両方の動作を書く。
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
    // **会社向けのビルドでは、外部へデータを送る命令を一つも表示しない。**
    // 表（⌘⇧P）からも除く。名前で検索できると、機能を閉じたことにならないため。
    && !(OFFICE && c.net);

/// コマンドパレット（⌘⇧P）を表示する。**名前で検索できれば、覚える必要はない。**
///
/// **命令だけを表示するのではない**（依頼 414）。コマンドパレットを開く人は、
/// 命令よりも移動先（ノート・フォルダ・タグ・いま開いているノートの見出し）を
/// 探していることが多い。名前を入力するとすべてがここに表示される形が、
/// 利用者が覚えることがいちばん少ないため（Inkdrop も VS Code も同じ形である）。
///
/// **すべての種類を一つの一覧に混ぜる。** 種類ごとに別の画面を割り当てると、
/// 利用者は入力する前に「どの画面で探すか」を判断する必要があるため。
/// 入力した文字がどの項目に一致するかは、amber が判定すればよい。
///
/// **並びは、いま見ているものに近い順とする。** 命令 → いま開いているノートの見出し →
/// ノート → フォルダ → タグの順に並べる。見出しを上に置くのは、いま見ているノートの中の
/// 項目であるため。近い項目が画面の下にあると、利用者の目に入らないため。
async function palette() {
    const rows = [];
    const head = (name, sub) => rows.push({ name, sub, head: true });

    head('コマンド');
    // カレンダーは左の列のいちばん上にあるため、ここには表示しない（本人の指定）。
    for (const c of CMDS.filter((c) => canRun(c) && c.id !== 'cal')) {
        rows.push({
            name: c.name, key: keyText(c.key), run: () => c.run(),
            // 合言葉のある項目は、利用者が合言葉を入力するまで表示しない（依頼 473）。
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

/// ⋯ のメニューを表示する。**コマンドパレットと同じ表のうち、ノートに関わる命令だけを表示する。**
/// `which` が `app` なら設定のメニュー、初期設定ではノートのメニューを表示する。
///
/// **「見た目」をノートの右クリックのメニューに表示しない。** ノートを右クリックした人が
/// 求めているのは「このノートに対する操作」で、アプリの色ではないため。
function openMenu(at, which) {
    const key = which === 'app' ? 'app' : 'menu';
    const items = CMDS.filter((c) => c[key] && canRun(c)).map((c) => {
        // **現在の設定値を、押下する前に表示する。**
        // **「いま:」とは書かない。** メニューに表示する値は、これから選択する値ではなく
        // **現在の値**だけである。一行ごとに同じ文字を読ませる必要が無いため。
        // 有効・無効は「オン / オフ」でそろえる。片方だけ「出している」のような
        // 言い方をすると、同じ形の設定に二通りの言い方ができるため。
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
                // **押下する前に、ノートをどこへ戻すかを表示する。** 「いちばん上へ」と
                // 表示しておいて別のフォルダへ移すと、利用者に知らせずに移動したことになるため。
                const home = homeOf(state.open);
                return { ...c, name: 'グループとの共有をやめる',
                    sub: home ? '「' + home.split('/').pop() + '」へ戻します' : 'いちばん上へ戻します' };
            }
            const to = state.shares[0];
            return { ...c, sub: to
                // **共有のフォルダが無ければ作成する。** 「共有する」を押下した人に、
                // その前に「フォルダを作る」を押下させないため。
                ? '「' + (to.at.split('/').pop() || 'すべて') + '」へ移します'
                : '「グループ」というフォルダを作って、そこへ移します' };
        }
        return c;
    });
    // 区切り線は**`sep` の付いた命令の手前**に置く。「最後の一つの前」に置くと、
    // 命令を追加したときに区切り線の位置が意図せず変わるため。
    popMenu(items, at);
}

/// メニューを表示する。**メニューの描画と配置は、この関数だけで行う。**
///
/// ⋯ のメニュー・左の列の右クリック・色のメニューが、それぞれ同じ処理を持つと、
/// 画面の外へはみ出さないための修正を一か所に入れても、残りが古いままになるため。
/// 右クリックのメニューは十か所あるので、処理を一つにまとめる。
///
/// `items` は `{ name, sub, key, sep, dim, html, run }` の並び。`at` は
/// 押下した位置（`{x, y}`）か、ボタンの四角（`{right, bottom}`。右端にそろえる）。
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
    // メニューは、ボタンの右端にそろえるか、押下した位置に置く。どちらの場合も**画面の外へは
    // 出さない。** 下に収まらない場合は、押下した位置の上に表示する。
    const x = at.right !== undefined ? at.right - w : at.x;
    const y = at.bottom !== undefined ? at.bottom + 6 : at.y + 4;
    box.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
    box.style.top = (y + h > innerHeight - 8 ? Math.max(8, y - h - 10) : y) + 'px';
    setTimeout(() => document.addEventListener('mousedown', closeMenuOnce, { once: true }), 0);
}

function closeMenu() { el('more').hidden = true; }
function closeMenuOnce(e) { if (!el('more').contains(e.target)) closeMenu(); }
