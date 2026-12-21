'use strict';
// 目次・テーマ・左の列の操作・ゲストのノート・タグ・絞り込みの欄。

// 目次

let tocOn = false;
let tocTimer = null;

function toggleToc() {
    tocOn = !tocOn;
    window.amber.remember({ tocOn });
    applyView();
    if (tocOn) drawToc();
}

/// 目次に見出しを並べる。
///
/// **どの行が見出しかは core が判定する**（`note::blocks`）。
/// デスクトップ版が `#` を数えて判定すると、`#仕事` というタグの行が目次に表示されるため
/// （見出しかタグかは `#` のあとの空白の有無で決まる）。
/// 行番号も core が返すので、移動先の行をデスクトップ版で数え直す必要はない。
async function drawToc() {
    if (!tocOn || !state.open || !editor) return;
    let heads;
    try {
        heads = ((await ask('blocks', { text: whole() })).blocks || [])
            .filter((b) => b.kind === 'heading');
    } catch {
        return;
    }
    const box = el('toc');
    if (!heads.length) {
        box.innerHTML = '<div class="none">見出しがありません</div>';
        return;
    }
    box.innerHTML = heads.map((h, n) =>
        '<button class="h" data-l="' + h.level + '" data-n="' + n + '">'
        + escapeHtml(h.text) + '</button>').join('');
    for (const b of box.querySelectorAll('.h')) {
        b.onclick = () => gotoHead(heads[Number(b.dataset.n)]);
        b.oncontextmenu = (e) => {
            e.preventDefault();
            const h = heads[Number(b.dataset.n)];
            popMenu([
                { name: 'ここへ飛ぶ', run: () => gotoHead(h) },
                { name: '見出しをコピー', run: () => copyText(h.text, '見出し') },
            ], { x: e.clientX, y: e.clientY });
        };
    }
}

/// 見出しへ移動する。コード画面ならその行へ、表示画面ならその見出しへ移動する。
function gotoHead(h) {
    if (view !== 'read' && editor) {
        // core の行番号は front matter を含むファイルの行番号である。エディタは本文だけを
        // 保持しているので、front matter の行数を引く。
        const cut = state.head ? state.head.split('\n').length - 1 : 0;
        const line = Math.max(h.line - cut, 0) + 1;
        editor.revealLineNearTop(line);
        editor.setPosition({ lineNumber: line, column: 1 });
        editor.focus();
    }
    if (view !== 'write') {
        const want = h.text.trim();
        for (const el2 of el('read').querySelectorAll('h1,h2,h3,h4,h5,h6')) {
            if (el2.textContent.trim() === want) {
                el2.scrollIntoView({ behavior: 'smooth', block: 'start' });
                break;
            }
        }
    }
}

// 色

/// 選択できるテーマの一覧。3つ目の値は「暗い配色か」で、`null` は OS の設定に従う。
///
/// **利用者が名前で選択したテーマは、選択したとおりに表示する。** 「ayu-dark にしたのに昼は
/// 明るい」では、選択した意味が無いため。初期設定（空）だけが OS の設定に従う。
/// **cian と同じ配色を、同じ順で並べる**（依頼 495・本人「全テーマを全く同一に」）。
/// 琥珀の3つは amber 独自の配色なので先頭に置く。そのあとに cian のデスクトップ版の
/// 3つの配色（白磁・陰翳・端末譲り）と、cian-tui の18の配色を並べる。配色の表は
/// `palettes.js` にある（cian からのコピーで、内容が古くなると `themes-test` が失敗する）。
const THEMES = [
    ['', '琥珀（OS に合わせる）', null],
    ['amber-light', '琥珀（明るい）', false],
    ['amber-dark', '琥珀（暗い）', true],
    ['hakuji', '白磁', false],
    ['inei', '陰翳', true],
    ['terminal', '端末譲り', true],
    ...CIAN_PALETTES.map((p) => [p.name, p.name, !lightColor(p.bg)]),
];
let theme = '';

/// amber のデスクトップ版が使う15の CSS 変数。cian の色からの変換は `palettes.js` の
/// `amberVarsOf` が行う（iPhone 版も同じ計算で `Palettes.swift` を生成する）。
const THEME_VARS = ['--amber', '--amber-soft', '--amber-deep', '--bg', '--rail', '--list', '--paper',
    '--line', '--line-2', '--ink', '--ink-2', '--ink-3', '--sel', '--hover', '--brand-s'];
const themeVars = (name) => amberVarsOf(name);

/// 現在の配色が暗いかどうかを返す。**Monaco と mermaid にも同じ結果を渡す。**
/// 別々に判定すると、テーマを変更したときにエディタだけが前の明暗のまま残るため。
function isDark() {
    const t = THEMES.find(([k]) => k === theme);
    return t && t[2] !== null ? t[2] : matchMedia('(prefers-color-scheme: dark)').matches;
}

function setTheme(name) {
    theme = name || '';
    const root = document.documentElement;
    for (const k of THEME_VARS) root.style.removeProperty(k);
    root.style.removeProperty('color-scheme');
    const got = theme ? themeVars(theme) : null;
    if (got) {
        // cian の配色は、CSS 変数を直接設定する（琥珀の3つは `index.html` の `data-theme` で切り替える）。
        root.dataset.theme = 'cian';
        for (const [k, v] of Object.entries(got.vars)) root.style.setProperty(k, v);
        root.style.setProperty('color-scheme', got.light ? 'light' : 'dark');
    } else if (theme) {
        root.dataset.theme = theme;
    } else {
        delete root.dataset.theme;
    }
    window.amber.remember({ theme });
    if (window.monaco && editor) monaco.editor.setTheme(isDark() ? 'vs-dark' : 'vs');
    if (Mermaid) {
        Mermaid.initialize(mermaidOpts());
        // 図は初期化し直しただけでは色が変わらないため、描き直す。
        if (view !== 'write') drawRead();
    }
}

/// 現在のテーマの名前を返す。メニューに表示するため。
function themeName() {
    const t = THEMES.find(([k]) => k === theme);
    return t ? t[1] : '琥珀';
}
/// 保存した設定に表に無いテーマ名が残っている場合（削除した配色）は、琥珀に戻す。
function knownTheme(name) {
    return THEMES.some(([k]) => k === name) ? name : '';
}

async function cmdTheme() {
    const at = await askPick('テーマ', THEMES.map(([k, n]) => ({
        name: n, sub: k === theme ? '● いま' : '', value: k,
    })), '琥珀は amber 独自の配色です');
    if (at === null) return;
    setTheme(at);
}

// 左の列の作成と削除

/// 左の列の区分の見出しに「＋」を添える。
///
/// フォルダもブックマークも階層を作れ、タグもノートに付ければ増える。
/// ただし、そのことを示す場所が画面に無いと、利用者にとっては機能が無いのと同じであるため。
/// 区分の見出しには **`data-head` を付ける。** 見出しの文字で探すと、見出しの文字を
/// 変更したときに、それを参照していた処理（はじめの案内の吹き出しなど・依頼 656）が
/// 通知せずに見出しを見つけられなくなるため。
function head(name, plus) {
    return '<div class="head" data-head="' + escapeAttr(name) + '">' + escapeHtml(name)
        // **「＋」も文字で書かない。** 全角の記号は行の高さと幅が文字の大きさに合わせて決まり、
        // 区分の見出しの隣で一つだけ大きく下にずれるため。記号は SVG の線で描く（「新しい
        // ノート」の丸と同じ太さ・同じ形）。
        + (plus ? '<button class="plus" data-plus="' + plus + '" title="増やす">'
            + '<svg viewBox="0 0 16 16" aria-hidden="true">'
            + '<path d="M8 3.6v8.8M3.6 8h8.8" stroke="currentColor" stroke-width="1.9"'
            + ' stroke-linecap="round"/></svg></button>' : '')
        + '</div>';
}

async function railPlus(kind) {
    if (kind === 'book') { await cmdMkBook(); return; }
    // 「/」は全角に置き換え、階層を作らない（依頼 211・797）。newShelf がその処理を行う。
    if (kind === 'star') { await newShelf(); return; }
    if (kind === 'tag') {
        // **タグはノートに付けたときに作成される。** 空のタグを作成できるようにすると、
        // どのノートにも付いていないタグが左の列に並ぶため。
        if (!state.open) { say('タグを付けるノートを、先に開いてください'); return; }
        await cmdTags();
    }
}

/// 左の列の項目を右クリックしたときのメニュー。**フォルダ・タグ・ブックマークの名前の変更と削除を行う。**
function railMenu(kind, what, at) {
    if (!what) return;
    if (kind === 'place') {
        // 保存ディレクトリの右クリックのメニューは、⚙ のダイアログと同じ4つの操作に、フォルダの作成を加えたもの（依頼 511）。
        const p = state.places.find((x) => x.dir === what);
        if (!p) return;
        popMenu([
            { name: 'この中にフォルダを作る', run: () => cmdMkBook(what) },
            { name: '過去バージョン', sub: 'この中のノートすべて', run: () => cmdHistory(what, true) },
            { name: '同期先', sub: SYNC_WORDS[p.sync], sep: true, run: () => placeSyncSheet(p) },
            { name: '名前を変える', run: () => placeRename(p) },
            { name: '場所を変更する', sub: shortPath(p.dir), run: () => placeMove(p) },
            { name: '外す', sub: 'ノートはそのまま残ります', run: () => placeDrop(p) },
        ], at);
        return;
    }
    const items = [];
    // **下の階層は、このメニューから作成する。** 名前に「/」を入力させる方法は、
    // その書き方を知っている人しか使えないため。
    if (kind === 'book') {
        items.push({ name: 'この中にフォルダを作る', run: () => cmdMkBook(what) });
        items.push({ name: 'フォルダに色をつける', run: () => cmdColor(what) });
        // フォルダのロック（依頼 629）は、**中のノートとサブフォルダのすべて**に適用する。
        // **ロックの印はロックしたフォルダだけに付く。** 上のフォルダのロックは、上のフォルダで解除する。
        const shut = state.locks.includes(what);
        const above = state.locks.find((l) => l !== what && what.startsWith(l + '/'));
        items.push({
            name: shut ? 'このフォルダのロックをやめる' : 'このフォルダをロックする',
            sub: above ? '「' + leafOf(above) + '」のロックが適用されています'
                : (shut ? '' : '中のノートとサブフォルダも、まとめて'),
            dim: !!above && !shut,
            run: () => cmdLock(!shut, what),
        });
        const isShare = state.shares.some((sh) => sh.at === what);
        // **ほかの人から受け取った共有フォルダには、招待と「共有をやめる」を表示しない**（RQ-F-SYN-23）。
        // 招待できるのはフォルダを作った人だけで、印を外すと相手のノートを自分の Drive へアップロードするためである。
        const gotIt = state.shares.some((sh) => sh.at === what && sh.received);
        // **会社向けのビルドでは、共有の項目を一つも表示しない**（依頼 602）。共有は、
        // クラウドのサービスでほかの人とフォルダを共有する機能のため。
        if (isShare && !gotIt && !OFFICE) {
            const drive = driveRelOf(what);
            items.push({
                name: 'グループへ招待',
                // Drive と同期している場合は、amber の中で招待する（利用者の決定）。そうでない場合は、
                // クラウドのサービスのフォルダを開く（招待はそのサービスの画面で行う）。
                sub: drive !== null ? 'メールアドレスを入力します' : 'クラウドの画面が開きます',
                run: () => (drive !== null ? cmdInvite(what, drive) : revealAt(what)),
            });
        }
        if (!OFFICE && !gotIt) {
            items.push({
                name: isShare ? 'グループとの共有をやめる' : 'グループと共有するフォルダにする',
                run: () => cmdShare(what, isShare),
            });
        }
        // フォルダの過去バージョンは、**中のノートの過去の版をまとめて時系列で表示する。**
        // 利用者は、壊した時期は覚えていても、どのノートかは覚えていないことが多いため。
        items.push({ name: '過去バージョン', sub: 'この中のノートすべて',
                     run: () => cmdHistory(what, true) });
    }
    if (kind === 'star') {
        items.push({ name: 'この中にブックマークグループを作る', run: () => newShelf(what) });
    }
    items.push({ name: '名前を変える', sep: items.length > 0, run: () => railRename(kind, what) });
    items.push({
        name: kind === 'book' ? 'このフォルダを削除'
            : (kind === 'tag' ? 'このタグを全部のノートから外す' : 'このブックマークグループを消す'),
        run: () => railDrop(kind, what),
    });
    popMenu(items, at);
}

/// 指定したフォルダ・タグ・ブックマークに含まれるノートを返す。
function underRail(kind, what) {
    if (kind === 'book') {
        return state.notes.filter((n) => n.book === what || (n.book || '').startsWith(what + '/'));
    }
    if (kind === 'tag') return state.notes.filter((n) => (n.tags || []).includes(what));
    return state.notes.filter((n) => n.star === what || (n.star || '').startsWith(what + '/'));
}

async function railRename(kind, what) {
    // フォルダとブックマークグループは、最下層の名前だけを変更する。入力した「/」は全角に置き換え、
    // 階層を移動しない（依頼 211・797）。フォルダは絶対パスで渡されるため、保存ディレクトリからの相対パスにする。
    // タグには階層が無いため、入力したとおりの名前にする。
    const full = kind === 'book' ? relOf(what) : what;
    const cut = kind === 'tag' ? -1 : full.lastIndexOf('/');
    const parent = cut < 0 ? '' : full.slice(0, cut + 1);
    const shown = full.slice(cut + 1);
    const to = await askText('新しい名前', shown, '');
    if (to === null || !to.trim() || to.trim() === shown) return;
    const name = parent + (kind === 'tag' ? to.trim() : (await ask('leafname', { name: to })).name);
    if (name === full) return;
    const hit = underRail(kind, what);
    const root = kind === 'book' ? rootOf(what) : state.root;
    try {
        if (kind === 'book') {
            // **中のノートを1件ずつ移動する。** フォルダはただのディレクトリで、
            // 名前の変更は中身の移動と同じである。途中で止まっても、移動した
            // ノートは新しい名前のフォルダの下に残る。
            await ask('mkbook', { dir: root + '/' + name });
            for (const n of hit) {
                const sub = (n.book || '').slice(what.length).replace(/^\//, '');
                const dir = root + '/' + name + (sub ? '/' + sub : '');
                await ask('mkbook', { dir });
                await ask('move', { path: n.path, dir, root });
            }
            await toBin(what);
        } else {
            for (const n of hit) await retagOne(n, kind, what, name);
            // ブックマークグループは、空でも core が記録している。中のノートだけを変更しても、
            // 前の名前のグループが一覧に残る（**ノートの無い空のグループは、ノートの変更だけでは名前が変わらない**）。
            if (kind === 'star') {
                // 下の階層ごと名前を変更する。`drop` は下の階層も一緒に削除するので、
                // 先に新しい名前で作成しておかないと、下の下の階層のグループが消えるため。
                // グループの記録は保存ディレクトリごとにある。作成は1つ目の保存ディレクトリに行い、
                // 削除はすべての保存ディレクトリから行う（どこに記録があっても消えるようにするため）。
                for (const sh of state.stars) {
                    if (sh !== what && !sh.startsWith(what + '/')) continue;
                    await ask('shelf', { path: state.root, name: name + sh.slice(what.length) });
                }
                await dropShelf(what);
            }
        }
        state.dest = { kind, what: kind === 'book' ? root + '/' + name : name };
        await reload({ quiet: true });
        say('「' + name + '」に変えました（' + hit.length + ' 件）');
    } catch (e) {
        say('変えられません: ' + why(e));
    }
}

/// ブックマークのグループを削除する。**すべての保存ディレクトリの記録から削除する。**
/// どこか一つに記録が残っていると、削除したはずのグループが一覧に再び表示されるため。
async function dropShelf(name) {
    for (const p of state.places) {
        if (state.placeTrouble[p.dir]) continue;
        try { await ask('shelf', { path: p.dir, name, drop: true }); } catch { /* 記録が無い保存ディレクトリもある */ }
    }
}

async function railDrop(kind, what) {
    const hit = underRail(kind, what);
    const what2 = kind === 'book' ? 'フォルダ' : (kind === 'tag' ? 'タグ' : 'ブックマーク');
    const ask2 = kind === 'book'
        ? '「' + bookLabel(what) + '」を、中の ' + hit.length + ' 件ごと' + BIN + 'へ入れますか'
        : kind === 'star'
            ? 'ブックマークグループ「' + what + '」を消しますか'
                + (hit.length ? '（中の ' + hit.length + ' 件はブックマークの直下へ）' : '')
            : '「' + what + '」の' + what2 + 'を ' + hit.length + ' 件から外しますか（ノートは残ります）';
    if (!await askYes(ask2)) return;
    let erased = false;
    try {
        if (kind === 'book') {
            const gone = await toBin(what);
            if (gone !== true) {
                // **ゴミ箱へ入れられなかった場合も、操作を終わらせない**（依頼 714）。
                // ノートの削除には別の手段がある（`cmdDelete` と `manyDelete`）ので、フォルダにも用意する。
                // 「入れられません」で終わると、利用者には押下できるのに動かないボタンに見えるため。
                // ネットワークやクラウドの保存場所にはゴミ箱が無いので、
                // そこでは削除するしか方法が無い。
                const rel = relOf(what);
                if (!rel) {
                    // **保存ディレクトリそのものは、ここから削除しない。**
                    // core の `drop` は `remove_dir_all` なので、ノートがすべて消えるため。
                    say(BIN + 'へ入れられません' + (gone && gone.why ? ': ' + gone.why : ''));
                    return;
                }
                markNoBin(true);
                const go = await askYes(BIN + 'へ入れられませんでした'
                    + (gone && gone.why ? '（' + gone.why + '）' : '')
                    + '。「' + bookLabel(what) + '」を、中の ' + hit.length
                    + ' 件ごとこのまま消しますか。もう戻せません');
                if (!go) return;
                await ask('book', { path: rootOf(what), book: rel, drop: true });
                erased = true;
            } else if (noBin()) {
                // ゴミ箱へ入れられたので、この場所にはゴミ箱がある。以前に失敗した記録があっても、記録を直す。
                markNoBin(false);
            }
        } else if (kind === 'star') {
            // **削除するのはブックマークグループで、ブックマークではない。** 中にあったノートは
            // ブックマークの直下へ移す。グループを整理したつもりで、
            // ブックマークまで一緒に消えると、元に戻せないため。
            for (const n of hit) await shelveOne(n, '');
            // **グループの記録そのものも削除する。** グループは空でも残るように core が
            // 記録している（`notebook::add_star`）。ノートからブックマークを外すだけでは、
            // 中身の無いグループが一覧に残り、**削除できないもの**になるため。
            await dropShelf(what);
        } else {
            for (const n of hit) await retagOne(n, kind, what, null);
        }
        state.dest = { kind: 'all', what: '' };
        state.open = null;
        applyView();
        await reload({ quiet: true });
        say(kind === 'book'
            ? (erased ? '消しました（' + hit.length + ' 件）' : BIN + 'へ入れました')
            : kind === 'star' ? '「' + what + '」を消しました'
                : '外しました（' + hit.length + ' 件）');
    } catch (e) {
        say('外せません: ' + why(e));
    }
}

/// 1件のノートのタグ（またはブックマーク）を付け替える。`to` が `null` なら外す。
///
/// **開いているノートは、開いたまま変更する。** 直接ファイルに書き込むと、デスクトップ版が
/// 保持している文字と食い違い、次の保存でどちらかの変更が消えるため。
/// `shelveOne` は、ノートを指定したブックマークグループへ移す（`''` はブックマークの直下）。
async function shelveOne(n, to) {
    const same = state.open && state.open.path === n.path;
    const text = same ? whole() : (await ask('read', { path: n.path })).text;
    const out = (await ask('star', { text, shelf: to })).text;
    if (same) { await putWhole(out); return; }
    const r = await ask('write', { path: n.path, text: out });
    if (r && r.conflict) throw new Error(n.path + ' は別のところで更新されています');
}

async function retagOne(n, kind, from, to) {
    const same = state.open && state.open.path === n.path;
    const text = same ? whole() : (await ask('read', { path: n.path })).text;
    let out;
    if (kind === 'tag') {
        const tags = (n.tags || []).filter((t) => t !== from);
        if (to) tags.push(to);
        out = (await ask('settags', { text, tags })).text;
    } else {
        const sub = (n.star || '').slice(from.length);
        out = (await ask('star', to === null ? { text } : { text, shelf: to + sub })).text;
    }
    if (same) {
        await putWhole(out);
    } else {
        const r = await ask('write', { path: n.path, text: out });
        if (r && r.conflict) throw new Error(n.path + ' は別のところで更新されています');
    }
}

// 保存場所の外にあるファイル

/// amber の保存場所の外にある `.md` を、**単発で**開く。
///
/// 保存場所は切り替えない。1件開くたびに一覧がすべて変わると、
/// 利用者には「さっきまでのノートが消えた」ように見えるため。一覧にも加えない。
/// 「フォルダがそのまま索引」という前提の外にあるファイルを索引に混ぜると、
/// 索引として使えなくなるため。
///
/// **通常と異なる開き方であることを、画面に表示する。** 左の2列を表示せず、上に単発用のバー（`#guestbar`）を表示する。
/// 表示しないと、利用者は通常のノートと区別できないまま別のフォルダのファイルに書き込むため。
/// 閉じると、さっきまで見ていた一覧とノートに戻る。
let guestBack = null;

/// パスを、一行に収まる長さに縮める。**途中を省略する。**
/// 先頭（どのユーザーのフォルダか）と末尾（どのファイルか）の両方が、場所の判断に必要なため。
///
/// **Windows のパスも縮める**（依頼 603・本人「保存ディレクトリの見た目が
/// 横に長くなりすぎない？」）。`/` だけで区切ると、
/// `C:\\Users\\t502960\\Documents\\OneNote` が**まったく縮まずにそのまま**表示されるため。
/// `leafOf` も同じ理由で両方の区切りを使う（依頼 596）。Windows のパスを
/// 扱う処理は、`/` と `\\` の両方で区切る。
///
/// ホームフォルダの下なら、先頭を `~` に置き換える（mac は `/Users/ユーザー名`、Windows は
/// `C:\\Users\\ユーザー名`）。それでも深いパスは、先頭の2つと末尾の2つを残して途中を `…` にする。
function shortPath(at) {
    const sep = /[\\/]/;
    const home = (state.root || '').match(/^(\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/i);
    let t = home && at.startsWith(home[1]) ? '~' + at.slice(home[1].length) : at;
    const part = t.split(sep);
    // 区切り文字は、そのパスが使っているほうに合わせて戻す（混ぜると別のパスに見えるため）。
    const mark = t.includes('\\') ? '\\' : '/';
    if (part.length > 5) {
        t = part.slice(0, 2).join(mark) + mark + '…' + mark + part.slice(-2).join(mark);
    }
    return t;
}

async function openGuest(path) {
    // **拡張子では開くことを拒否しない**（依頼 668・本人「基本はマークダウンエディタだけど、
    // マークダウン以外も編集できるようにしたい」）。読めるかどうかは core が
    // 判定する。core は、フォルダ・32MB を超えるもの・バイナリ（先頭 8000 バイトに NUL を含む）・
    // UTF-8 でも Shift_JIS でもないものを拒否する。
    if (!path) return;
    let note;
    try {
        note = await ask('note', { path });
    } catch (e) {
        say('開けません: ' + why(e));
        return;
    }
    // 書きかけの内容を保存してから開く。戻ったときに内容が消えていることを防ぐため。
    if (state.dirty) await save();
    // 戻り先を保持する。**開く前に保持する。** 途中で失敗しても戻り先のパスが残るようにするため。
    if (!state.guest) {
        guestBack = { open: state.open, dest: state.dest, view, autoSave };
        // **保存場所の外のファイルは、自動で保存しない**（依頼 658・本人の指定）。
        // 自動保存の初期設定は「入」で、入力の 0.9 秒後に書き込む。誤って
        // 入力すると、利用者が気づかないうちに元のファイルが変更されるため。
        autoSave = false;
    }
    // はじめの案内の途中で開いた場合は、案内を終了する（依頼 658）。
    if (tourOn && tourStop) tourStop();
    state.guest = true;
    document.body.classList.add('guest');
    el('guestbar').hidden = false;
    el('guestwhere').textContent = shortPath(path);
    // **`.txt` はコード画面で開く**（本人の指定）。表示画面で開くと
    // `# ` が見出しに、`* ` が箇条書きに変換され、保存すると amber の書き方に変わるため
    // （表の空のセルが全角空白で埋まる、などの変換も起きる）。`.md` の変換前後の一致は
    // `round-test.js` が確認しているが、`.txt` を変換する理由は無い。
    // **Markdown 以外のファイルもコード画面で開く**（依頼 668。`.txt` は依頼 658）。
    // 表示画面で開くと、amber の書き方に変換されるため。
    if (!isMd(path)) view = 'write';
    // 取り込めるのは Markdown だけとする（依頼 668・本人「テキストの編集はするが、
    // アンバーに取り込みはしたくない」）。一覧は front matter とタイトルで
    // 作られているので、`.py` を並べるとタイトルの無い行が混ざるため。
    el('guestadopt').hidden = !isMd(path);
    await openNote(path, { guest: note });
}

async function closeGuest() {
    if (!state.guest) return;
    // **書きかけの内容を、確認せずに捨てない**（依頼 658）。単発で開いたファイルは自動保存を切っている
    // ので、確認せずに閉じると入力した内容が消えるため。
    if (state.dirty) {
        const name = leafOf(state.open && state.open.path) || 'このファイル';
        if (await askYes('「' + name + '」の書きかけを保存しますか')) await save();
    }
    state.guest = false;
    state.dirty = false;
    document.body.classList.remove('guest');
    el('guestbar').hidden = true;
    const back = guestBack;
    guestBack = null;
    // 自動保存の設定を元に戻す。自動保存を切ったのは、保存場所の外のファイルを開いている間だけのため。
    if (back && typeof back.autoSave === 'boolean') autoSave = back.autoSave;
    state.dest = back?.dest || { kind: 'all', what: '' };
    if (back?.view) view = back.view;
    state.open = null;
    applyView();
    reload({ quiet: true }).then(() => {
        if (back && back.open) openNote(back.open.path);
        else drawList();
    });
}

/// `.md` をデスクトップ版の画面にドロップした場合も、同じ開き方をする。
///
/// **Electron 32 以降には `File.path` が無い。** `webUtils.getPathForFile` で
/// パスを取得する（preload 側で実行する）。画面を描画する側（renderer）が任意のファイルのパスを取得できる入口は
/// 作らないため。
document.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    document.body.classList.add('dropping');
});
document.addEventListener('dragleave', (e) => {
    if (e.relatedTarget) return;
    document.body.classList.remove('dropping');
});
document.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    document.body.classList.remove('dropping');
    const at = window.amber.pathOf(e.dataTransfer.files[0]);
    if (!at) { say('このファイルの場所が分かりません'); return; }
    // 保存場所の中のファイルは、通常のノートとして開く。同じファイルが
    // 一覧と単発の画面の両方で開かれていると、どちらに書き込んだのか分からなくなるため。
    if (placeOf(at)) {
        if (state.guest) closeGuest();
        await reload({ quiet: true });
        const known = state.notes.find((n) => n.path === at);
        if (known) { await openNote(at); return; }
    }
    await openGuest(at);
});

/// フォルダの中身が外部で変更された場合は、一覧を読み直す。
///
/// **同じフォルダを二つの端末で編集することが、このアプリの前提である。**
/// 読み直さないと、iPhone で書いた内容がデスクトップ版を開き直すまで表示されず、
/// 同期はできているのに「同期していない」ように見えるため。
///
/// 開いているノートは、**入力の途中なら変更しない。** いま書いている内容を、
/// 相手の端末の版で利用者に知らせずに置き換えることを防ぐため。入力していなければ
/// 利用者に知らせずに読み直す（保存の際の衝突の検査は、そのまま残っている）。
let churn = null;
window.amber.onChanged((names) => {
    clearTimeout(churn);
    // **デスクトップ版自身の書き込みでは、フォルダを読み直さない。**
    //
    // 保存するとファイルが変更されるので、フォルダの監視がデスクトップ版自身の書き込みにも反応する。
    // 読み直すと、保存のたびに全ノート（1002 件で約 370ms）を読み直すことになるため。
    // 変更されたのが**いま自分で書いた1件だけ**なら、一覧はすでに新しい。
    // 名前は `NFC` にそろえて比較する。mac は濁点を分けて保持することがあり
    // （`が` = `か` + `゛`）、同じ名前でも文字列が一致しなくなるため。一致しなくても
    // 読み直すだけで害は無いが、**日本語の名前のノートだけ保存が遅くなる。**
    const nfc = (s) => String(s).normalize('NFC');
    // **仮の名前（`.amber-part`）のファイルの変更は数えない**（依頼 677）。保存は仮の名前のファイルに
    // 書いてから置き換えるので、監視には仮の名前の変更も通知される。これを数えると、
    // 自分の書き込みによる通知だと判定できず、打ち消しの記録が残り続ける。
    // その結果、そのあとの他の端末での変更まで無視するため。
    const part = (n) => String(n).endsWith('.amber-part');
    if (names && names.length && names.every(part)) return;
    names = (names || []).filter((n) => !part(n));
    // **無視するのは、自分の書き込みによる通知の1回だけとする。**
    //
    // 記録を消さずに残すと、そのノートが外部で何度変更されても無視し続けるため。
    // 自分の書き込みの通知が来ないこともある（別の変更と一つにまとめられる）ので、
    // 時間でも区切る。数秒より後に来た通知は、自分の書き込みによるものではない。
    if (names && names.length && lastWrote
        && Date.now() - lastWroteAt < 4000
        && names.every((n) => nfc(n) === nfc(lastWrote))) {
        lastWrote = null;
        return;
    }
    churn = setTimeout(async () => {
        if (state.guest) return;                 // 単発で開いているファイルは索引の対象外
        // **見比べる相手を、先に控える**（依頼 479）。つまり、比較する前の値を先に保持する。
        //
        // `reload` は、開いているノートの行を新しい値に置き換える。そのあとで
        // 「変わったか」を確認すると、新しい値どうしを比較することになり、
        // **常に「変わっていない」と判定するため。** その場合、二台で同じフォルダを
        // 編集すると、開いているノートの文字だけが古いまま残る。
        const was = state.open ? state.open.updated : null;
        const at = state.open ? state.open.path : null;
        await reload({});
        if (state.open && !state.dirty) {
            const now = state.notes.find((n) => n.path === state.open.path);
            // ノートが削除されていたら、開いたままにしない。存在しないノートを表示し続けると、
            // 次の保存でノートを作り直すため。
            if (!now) { state.open = null; applyView(); return; }
            if (now.path === at && now.updated !== was) {
                await openNote(now.path, { quiet: true });
            }
        }
    }, 250);
});

/// 外部から渡されたファイルを受け取る。**起動の途中でも渡される**ので、
/// 起動が終わってから開く。
window.amber.onGuest((at) => {
    if (booted) openGuest(at);
    else pendingGuest = at;
});
let booted = false;
let pendingGuest = null;

async function cmdOpenOutside() {
    const at = await window.amber.pickFile(
        [{ name: 'ノート', extensions: ['md', 'markdown', 'txt'] }]);
    if (!at) return;
    await openGuest(at);
}

// 命令

/// ノートの文字を書き換える処理。ノートの書き換えは、すべてこの関数を通す。
///
/// **front matter を戻し、本文と分け直し、通常の保存を実行する。** ブックマークもタグも通知も
/// front matter の1行なので、同じ処理を通れば衝突の検査も一度で済むため。
/// ボタンで付けたブックマークと、入力して書いたブックマークを、別に扱う理由は無い。
async function editNote(change) {
    if (!state.open || !editor) return false;
    let text;
    try {
        text = await change(whole());
    } catch (e) {
        say('編集できません: ' + why(e));
        return false;
    }
    if (text == null) return false;
    const cut = await ask('split', { text });
    loading = true;
    editor.setValue(cut.body || '');
    loading = false;
    state.head = cut.head || '';
    state.dirty = true;
    await save();
    await drawRead();
    return true;
}

/// いま開いているノートの、拡張子を除いたファイル名を返す。
function stem() {
    const f = baseOf(state.open?.path || 'note');
    return f.replace(/\.[^.]*$/, '');
}

/// ブックマークに登録する。
///
/// **登録先のブックマークグループを、その場で選択する。** 「登録する／外す」と「登録先を
/// 選ぶ」を別の命令にすると、登録したあとにもう一度命令を探して選択することになるため。
/// 「フォルダへ移動」と同じく、一回の操作で済ませる。登録先が無ければ、その場で作成する。
async function cmdStar() {
    if (starred(state.open)) {
        const now = state.open.star;
        const off = await askPick('このノートはブックマークに入っています',
            [{ name: 'ブックマークから外す', value: 'off' },
             { name: 'ブックマークグループを変える', value: 'move' }],
            now && now !== 'true' ? 'いま: ' + now : 'いま: ブックマークの直下');
        if (off === null) return;
        if (off === 'off') {
            if (await editNote((t) => ask('star', { text: t }).then((r) => r.text))) {
                say('ブックマークから外しました');
            }
            return;
        }
    }
    const where = [{ name: '（ブックマークの直下）', value: '' },
        ...state.stars.map((x) => ({ name: x, value: x })),
        { name: '＋ 新しいブックマークグループを作る', value: ' new' }];
    let to = await askPick('どこに登録しますか', where);
    if (to === null) return;
    if (to === ' new') {
        const made = await newShelf();
        if (made === null) return;
        to = made;
    }
    if (await editNote((t) => ask('star', { text: t, shelf: to }).then((r) => r.text))) {
        say(to ? '「' + to + '」に登録しました' : 'ブックマークに登録しました');
    }
}

/// ブックマークグループを一つ作成する。`under` があれば、その下に作成する。
///
/// **「/」を入力させない。** 階層は親のグループを右クリックして作成する。一行にすべて書かせる
/// 方法は、その書き方を知っている人しか使えないため。
async function newShelf(under) {
    const name = await askText(under ? '「' + under + '」の下に作る名前' : '新しいブックマークグループの名前',
        '', under ? '' : '下の階層は、ブックマークグループを右クリックして作れます');
    if (name === null || !name.trim()) return null;
    const leaf = (await ask('leafname', { name })).name;
    const full = under ? under + '/' + leaf : leaf;
    try {
        await ask('shelf', { path: state.root, name: full });
        await reload({ quiet: true });
        say('「' + full + '」を作りました');
        return full;
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
}

async function cmdTags() {
    let now = [...(state.open.tags || [])];
    for (;;) {
        const all = [...new Set([...tagsOf(state.notes).map(([t]) => t), ...now])]
            .sort((a, b) => a.localeCompare(b, 'ja'));
        const items = [
            ...all.map((t) => ({
                name: (now.includes(t) ? '☑  ' : '☐  ') + t,
                sub: now.includes(t) ? '' : (tagsOf(state.notes).find(([x]) => x === t)?.[1] || 0) + ' 件',
                value: t,
            })),
            { name: '＋ 新しいタグを作る', value: ' new' },
            { name: '✓ これで決定', key: 'Enter', value: ' done' },
        ];
        const pick = await askPick('タグ（押すと付け外し）',
            items, 'いま: ' + (now.length ? '#' + now.join(' #') : 'なし'));
        // **取り消した場合は、何も変更しない。** 途中まで操作していても書き戻さない。
        if (pick === null) return;
        if (pick === ' done') break;
        if (pick === ' new') {
            const v = await askText('新しいタグの名前', '', '空白は使えません（`買い物` のように）');
            if (v && v.trim()) {
                const t = v.trim().replace(/^#/, '').replace(/\s+/g, '');
                if (t && !now.includes(t)) now.push(t);
            }
            continue;
        }
        now = now.includes(pick) ? now.filter((t) => t !== pick) : [...now, pick];
    }
    const tags = now;
    if (await editNote((t) => ask('settags', { text: t, tags }).then((r) => r.text))) {
        say(tags.length ? '#' + tags.join(' #') : 'タグを外しました');
    }
}

// クラウドが作るファイル

/// **ノートが足りない一覧を、説明なしに表示しない。**
///
/// クラウドは二種類のファイルをノートの隣に作る。どちらも amber の側では
/// 直せないが、**説明しないと、利用者には「ノートが消えた」ように見えるため。**
///
/// * まだダウンロードされていないノート。iCloud は中身を消して `.買い物リスト.md.icloud`
///   という代わりのファイルを置く。名前が異なるので一覧に表示されない。待てば元に戻る。
/// * 同時に書き込んだときのコピー。クラウドが `買い物リスト (…競合コピー…).md` を作る。
///   これは**ノートとして一覧に表示する**（表示しないと、中身を取り出す手段が無くなるため）。
///   そのうえで、競合コピーであることを示すラベルを付ける。
function drawCloud() {
    const box = el('cloudsay');
    const waiting = state.waiting || [];
    const clash = state.notes.filter((n) => n.clash);
    if (!waiting.length && !clash.length) { box.hidden = true; box.innerHTML = ''; return; }

    const rows = [];
    if (waiting.length) {
        rows.push('<div class="c wait"><b>' + waiting.length
            + ' 件、まだダウンロードされていません</b>'
            + '<span>' + escapeHtml(waiting.slice(0, 3).map((w) => w.of).join('・'))
            + (waiting.length > 3 ? ' ほか' : '')
            + '：クラウドから中身がまだダウンロードされていないだけで、削除されてはいません</span></div>');
    }
    if (clash.length) {
        rows.push('<div class="c clash"><b>' + clash.length
            + ' 件、同時に更新されたコピーがあります</b>'
            + '<span>'
            + escapeHtml(clash.slice(0, 3).map((n) =>
                n.clash.of + (n.clash.by ? '（' + n.clash.by + '）' : '')).join('・'))
            + (clash.length > 3 ? ' ほか' : '')
            + '：クラウドが作成したコピーです。中身を見比べて、どちらを残すか決めてください</span></div>');
    }
    box.innerHTML = rows.join('');
    box.hidden = false;
}

// 絞り込みのボタンの列（タグ・フォルダ・期間）

/// **絞れることが、絞る前から見えている。** つまり、絞り込みのボタンを常に表示する。
///
/// 「フィルタ」という一つのボタンからダイアログを開き、タグ・フォルダ・期間の**どれか一つ**を
/// 選択する作りにすると、条件を重ねられないため。また、選択した結果を `tag:仕事` という
/// 文字にして検索欄に入れると、押下しただけで内部の書き方が表示され、
/// 解除するには文字を消す必要があるため。
///
/// タグ・フォルダ・期間の3つの絞り込みのボタンを常に並べ、条件はいくつでも重ねられる。
let drawer = null;

const DRAWERS = [
    ['tag', 'タグ'],
    ['book', 'フォルダ'],
    ['when', '期間'],
];

/// 何らかの絞り込みをしているかどうかを返す。
function filtering() {
    return !!(state.picks.tag.length || state.picks.book.length
        || state.when || state.filter.trim());
}

/// 絞り込みのボタンの列を描画する。**いくつ選択しているかを、絞り込みを開かずに表示する。**
function drawDrawers() {
    const box = el('drawers');
    box.innerHTML = '';
    for (const [kind, name] of DRAWERS) {
        const b = document.createElement('button');
        // **選択した条件を、絞り込みのボタンを開かずに読めるようにする。** 「タグ 1」では何で絞って
        // いるか分からないため。1つなら名前を、2つ以上なら数を表示する。
        const on = kind === 'when' ? state.when : state.picks[kind];
        b.textContent = drawerName(kind, name) + (drawer === kind ? ' ▴' : ' ▾');
        b.className = (on && (kind === 'when' || on.length) ? 'on' : '')
            + (drawer === kind ? ' open' : '');
        b.onclick = () => { drawer = drawer === kind ? null : kind; drawDrawers(); drawDrawer(); };
        box.append(b);
    }
    if (filtering()) {
        const c = document.createElement('button');
        c.className = 'clear';
        c.textContent = 'すべて外す';
        c.onclick = () => clearFilter();
        box.append(c);
    }
}

/// 絞り込みのボタンを一つ開く（命令の表から呼ぶ）。
function openDrawer(kind) {
    drawer = kind;
    drawDrawers();
    drawDrawer();
}

/// 絞り込みのボタンの一つに表示する文字を返す。
function drawerName(kind, name) {
    if (kind === 'when') {
        const w = state.when;
        if (!w) return name;
        // **「直した日」は表示しない。** 初期設定の値で、開いた絞り込みの中にも表示しているため。
        // 毎回同じ4文字を読ませると、日付を表示する幅が狭くなるため。
        const head = w.which === 'created' ? '作った日 ' : '';
        if (w.from && w.to) return head + dayName(w.from) + '〜' + dayName(w.to);
        return head + (w.from ? dayName(w.from) + ' から' : dayName(w.to) + ' まで');
    }
    const on = state.picks[kind];
    if (!on.length) return name;
    if (on.length === 1) return name + ' ' + on[0].split('/').pop();
    return name + ' ' + on.length;
}

function clearFilter() {
    state.picks = { tag: [], book: [] };
    state.when = null;
    closeFind();
    drawer = null;
    drawDrawers();
    drawDrawer();
    drawList();
}

/// 開いている絞り込みの中身を描画する。
function drawDrawer() {
    const box = el('drawer');
    if (!drawer) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = '';
    if (drawer === 'when') { drawWhen(box); return; }

    const rows = drawer === 'tag'
        ? tagsOf(state.notes).map(([t, n]) => [t, t, n])
        : state.books.map((b) => [b, bookLabel(b), state.notes.filter(
            (n) => n.book === b || (n.book || '').startsWith(b + '/')).length]);
    if (!rows.length) {
        box.innerHTML = '<div class="none">'
            + (drawer === 'tag' ? 'タグがまだありません（ノートにタグを付けると表示されます）'
                : 'フォルダがまだありません（左の「フォルダ ＋」から作れます）')
            + '</div>';
        return;
    }
    const head = document.createElement('div');
    head.className = 'sec';
    // **条件をどう組み合わせるかを表示する。** タグは「すべて付いたもの」、フォルダは「どれかに入っているもの」で異なる。
    // 表示しないと、選択した数と表示される件数が合わない理由が利用者に分からないため。
    head.textContent = drawer === 'tag' ? '押して付け外し（全部付いたものだけ）'
        : '押して付け外し（どれかに入っているもの）';
    box.append(head);
    for (const [value, name, n] of rows) {
        const on = state.picks[drawer].includes(value);
        const b = document.createElement('button');
        b.className = 'it' + (on ? ' on' : '');
        b.innerHTML = '<span class="bx' + (on ? ' on' : '') + '"></span>'
            + '<span>' + escapeHtml(name) + '</span><span class="n">' + n + ' 件</span>';
        b.onclick = () => {
            const at = state.picks[drawer].indexOf(value);
            if (at < 0) state.picks[drawer].push(value);
            else state.picks[drawer].splice(at, 1);
            drawDrawers();
            drawDrawer();
            drawList();
        };
        box.append(b);
    }
}

// 期間を選ぶための月の表

/// いま表示している月。**開くたびに今月へ戻さない。** 去年の秋のノートを探している
/// 人は、絞り込みを閉じて開くたびに今月へ戻されると探せないため。
let calAt = null;
/// 次に押下した日を、開始と終了のどちらに入れるか。
let calEdge = 'from';

const monthDays = (y, m) => new Date(y, m + 1, 0).getDate();
const ymd = (y, m, d) => y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
/// 日付の表示名を返す。**今年なら年を表示しない。** 絞り込みのボタンの列は幅が狭く、たいていは今年の日付のため。
/// 年が異なるときだけ年を表示する（`12/31` だけでは、去年か今年かを判断できないため）。
function dayName(s) {
    if (!s) return '';
    const md = s.slice(5).replace('-', '/');
    return s.slice(0, 4) === String(new Date().getFullYear()) ? md : s.slice(0, 4) + '/' + md;
}

/// 期間を選択する月の表を描画する。カレンダーで、**いつからいつまでを、押して決める。**
///
/// 「7日以内」のような固定の範囲では、**去年の秋**のノートを探せないため。押下した日が範囲の
/// 開始か終了になり、片方だけでもよい（「この日から先すべて」を指定できないと、範囲の
/// 指定として役に立たないため）。
function drawWhen(box) {
    const now = new Date();
    if (!calAt) calAt = { y: now.getFullYear(), m: now.getMonth() };

    // 更新日と作成日のどちらで絞るかを選択するボタン。
    const which = document.createElement('div');
    which.className = 'pills';
    for (const [key, name] of [['updated', '直した日'], ['created', '作った日']]) {
        const b = document.createElement('button');
        b.textContent = name;
        if ((state.when?.which || whichWhen) === key) b.className = 'on';
        b.onclick = () => {
            whichWhen = key;
            if (state.when) { state.when = { ...state.when, which: key }; drawList(); }
            drawDrawers();
            drawDrawer();
        };
        which.append(b);
    }
    box.append(which);

    // 開始と終了のボタン。**次に押下した日がどちらに入るかを、先に表示する。**
    const span = document.createElement('div');
    span.className = 'span';
    for (const [key, name] of [['from', 'いつから'], ['to', 'いつまで']]) {
        const b = document.createElement('button');
        const at = state.when?.[key];
        b.textContent = at ? dayName(at) : name;
        if (calEdge === key) b.className = 'on';
        b.title = '次に押した日が、ここに入ります';
        b.onclick = () => { calEdge = key; drawDrawer(); };
        span.append(b);
        if (at) {
            const x = document.createElement('button');
            x.className = 'x';
            x.innerHTML = X_ICON;
            x.title = name + 'を外す';
            x.onclick = () => setWhen(key, null);
            span.append(x);
        }
        if (key === 'from') {
            span.append(Object.assign(document.createElement('span'), { textContent: '〜' }));
        }
    }
    box.append(span);

    // 月の見出し。
    const head = document.createElement('div');
    head.className = 'calhead';
    const back = document.createElement('button');
    back.className = 'mv'; back.innerHTML = CHEV_ICON(false); back.title = '前の月';
    back.onclick = () => { calAt = stepMonth(calAt, -1); drawDrawer(); };
    const fwd = document.createElement('button');
    fwd.className = 'mv'; fwd.innerHTML = CHEV_ICON(true); fwd.title = '次の月';
    fwd.onclick = () => { calAt = stepMonth(calAt, 1); drawDrawer(); };
    const ttl = document.createElement('span');
    ttl.textContent = calAt.y + '年 ' + (calAt.m + 1) + '月';
    const here = document.createElement('button');
    here.className = 'now'; here.textContent = '今月';
    here.onclick = () => { calAt = { y: now.getFullYear(), m: now.getMonth() }; drawDrawer(); };
    head.append(back, ttl, fwd, here);
    box.append(head);

    // 日のボタン。**前の月と次の月の日も押下できる。** 月末をまたぐ範囲はよく使うので、
    // 押下できないと、月を切り替えてから押し直す必要があるため。
    const cal = document.createElement('div');
    cal.className = 'cal';
    for (const w of ['日', '月', '火', '水', '木', '金', '土']) {
        cal.append(Object.assign(document.createElement('div'), { className: 'wd', textContent: w }));
    }
    const first = new Date(calAt.y, calAt.m, 1).getDay();
    const days = monthDays(calAt.y, calAt.m);
    const prev = stepMonth(calAt, -1);
    const next = stepMonth(calAt, 1);
    const cells = [];
    for (let i = first; i > 0; i--) cells.push([prev, monthDays(prev.y, prev.m) - i + 1, true]);
    for (let d = 1; d <= days; d++) cells.push([calAt, d, false]);
    for (let d = 1; cells.length % 7; d++) cells.push([next, d, true]);

    const today = dayOf(Date.now() / 1000);
    const from = state.when?.from;
    const to = state.when?.to;
    for (const [at, d, out] of cells) {
        const key = ymd(at.y, at.m, d);
        const b = document.createElement('button');
        b.textContent = String(d);
        const edge = key === from || key === to;
        const inside = from && to && key > from && key < to;
        b.className = (out ? 'out ' : '') + (edge ? 'edge ' : (inside ? 'in ' : ''))
            + (key === today ? 'today' : '');
        b.onclick = () => setWhen(calEdge, key);
        cal.append(b);
    }
    box.append(cal);
}
