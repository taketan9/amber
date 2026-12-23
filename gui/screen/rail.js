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

/// 目次に見出しを並べる。見出しの行と行番号は、core（`note::blocks`）の判定を使う。
/// 画面の側で `#` を数えると、`#仕事` のようなタグの行を見出しと誤って判定するためである。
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

/// 見出しへ移動する。コードの画面では見出しの行へ、表示画面では見出しの位置へスクロールする。
function gotoHead(h) {
    if (view !== 'read' && editor) {
        // core の行番号は、front matter を含むファイルの行番号である。
        // エディタには本文だけがあるため、front matter の行数を引く。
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
/// 琥珀の3つは amber 独自で、残りは cian と同じ配色を同じ順で並べる（依頼 495）。配色の表は `palettes.js` にある。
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

/// デスクトップ版が使う15の CSS 変数。cian の色から `palettes.js` の `amberVarsOf` が変換する。
const THEME_VARS = ['--amber', '--amber-soft', '--amber-deep', '--bg', '--rail', '--list', '--paper',
    '--line', '--line-2', '--ink', '--ink-2', '--ink-3', '--sel', '--hover', '--brand-s'];
const themeVars = (name) => amberVarsOf(name);

/// 現在の配色が暗いかどうかを返す。明暗が食い違わないように、画面・Monaco・mermaid で共通に使う。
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

/// 左の列の区分の見出しを作る。`plus` を渡すと、項目を追加する「＋」のボタンを添える。
/// はじめの案内（依頼 656）などが見出しを探せるように、`data-head` に区分の名前を入れる。
function head(name, plus) {
    return '<div class="head" data-head="' + escapeAttr(name) + '">' + escapeHtml(name)
        // 「＋」は文字ではなく SVG の線で描く。
        // 全角の記号は書体で大きさと位置が変わり、見出しの文字と揃わないためである。
        + (plus ? '<button class="plus" data-plus="' + plus + '" title="増やす">'
            + '<svg viewBox="0 0 16 16" aria-hidden="true">'
            + '<path d="M8 3.6v8.8M3.6 8h8.8" stroke="currentColor" stroke-width="1.9"'
            + ' stroke-linecap="round"/></svg></button>' : '')
        + '</div>';
}

async function railPlus(kind) {
    if (kind === 'book') { await cmdMkBook(); return; }
    // `newShelf` でグループを作成する。入力した「/」は全角に置き換え、階層を作らない（依頼 211・797）。
    if (kind === 'star') { await newShelf(); return; }
    if (kind === 'tag') {
        // タグは、開いているノートに付けて作成する。
        // 空のタグを作成できると、どのノートにも付いていないタグが左の列に並ぶためである。
        if (!state.open) { say('タグを付けるノートを、先に開いてください'); return; }
        await cmdTags();
    }
}

/// 左の列の項目を右クリックしたときのメニューを表示する。名前の変更・削除・色の設定などを行う。
function railMenu(kind, what, at) {
    if (!what) return;
    if (kind === 'place') {
        // 保存ディレクトリの右クリックのメニュー。⚙ のダイアログと同じ4つの操作（依頼 511）に、
        // フォルダの作成と過去バージョンを加える。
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
    // 下の階層のフォルダは、親のフォルダのメニューから作成する。「/」で区切る書き方を知らなくても作れるようにするためである。
    if (kind === 'book') {
        items.push({ name: 'この中にフォルダを作る', run: () => cmdMkBook(what) });
        items.push({ name: 'フォルダに色をつける', run: () => cmdColor(what) });
        // フォルダのロックは、中のノートとサブフォルダのすべてに適用する（依頼 629）。
        // 「ロックをやめる」は、ロックを設定したフォルダのメニューだけに表示する。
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
        // ほかの人から受け取った共有フォルダには、招待と「共有をやめる」を表示しない（RQ-F-SYN-23）。
        // 招待できるのは作成者だけで、共有の印を外すと、相手のノートが自分の Drive へアップロードされるためである。
        const gotIt = state.shares.some((sh) => sh.at === what && sh.received);
        // 会社向けのビルドでは、共有の項目を表示しない（依頼 602）。
        if (isShare && !gotIt && !OFFICE) {
            const drive = driveRelOf(what);
            items.push({
                name: 'グループへ招待',
                // Drive と同期している場合は、amber の中で招待する。
                // 同期していない場合は、クラウドのサービスのフォルダを開き、サービスの画面で招待する。
                sub: drive !== null ? 'メールアドレスを入力します' : 'クラウドの画面が開きます',
                run: () => (drive !== null ? cmdInviteShare(what, drive) : revealAt(what)),
            });
        }
        if (!OFFICE && !gotIt) {
            items.push({
                name: isShare ? 'グループとの共有をやめる' : 'グループと共有するフォルダにする',
                run: () => cmdShare(what, isShare),
            });
        }
        // フォルダの過去バージョンでは、中のノートの過去の版をまとめて時系列で表示する。
        // どのノートを壊したか分からない場合も、時期から探せるようにするためである。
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
    // フォルダとブックマークグループは、最下層の名前だけを変更する。「/」は全角に置き換える（依頼 211・797）。
    // フォルダの絶対パスは相対パスにする。タグには階層が無いため、入力したとおりの名前にする。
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
            // 中のノートを1件ずつ、新しい名前のフォルダへ移動する。
            // 途中で失敗しても、移動したノートは新しい名前のフォルダに残る。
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
            // ブックマークグループは core が別に記録しているため、グループの記録の名前も変更する。
            // ノートだけを変更すると、前の名前の空のグループが一覧に残るためである。
            if (kind === 'star') {
                // 下の階層も含めて新しい名前で作成してから、前の名前を削除する。`drop` は下の階層も削除するためである。
                // 作成は1つ目の保存ディレクトリに行い、削除はすべての保存ディレクトリから行う。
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

/// ブックマークグループを、すべての保存ディレクトリの記録から削除する。
/// 記録が1つでも残っていると、削除したグループが一覧に再び表示されるためである。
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
                // ごみ箱へ入れられなかった場合は、完全に削除するかを確認する（依頼 714）。
                // ネットワークやクラウドの保存場所にはごみ箱が無く、ほかに削除する手段が無いためである。
                const rel = relOf(what);
                if (!rel) {
                    // 保存ディレクトリそのものは削除しない。core の `drop` は、中のノートもすべて削除するためである。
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
                // ごみ箱へ入れられた場合は、「ごみ箱が無い場所」という以前の記録を取り消す。
                markNoBin(false);
            }
        } else if (kind === 'star') {
            // ブックマークグループを削除する際は、中のノートをブックマークの直下へ移す。
            // グループと一緒にノートのブックマークまで外れるのを防ぐためである。
            for (const n of hit) await shelveOne(n, '');
            // ブックマークグループの記録も削除する。core は空のグループも記録する（`notebook::add_star`）。
            // ノートを移すだけでは、空のグループが一覧に残るためである。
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

/// 1件のノートを、指定したブックマークグループへ移す（`''` はブックマークの直下）。
/// 開いているノートはエディタの内容を変更する。ファイルだけを変更すると、次の保存で変更が失われるためである。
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

/// 保存場所の外のファイルを単発で開くときの、戻り先（一覧・ノート・表示・自動保存の設定）。
/// ファイルを閉じると、戻り先の一覧とノートを再び表示する。
let guestBack = null;

/// パスを一行に収まる長さに縮める。ホームフォルダは `~` に置き換え、深いパスは途中を `…` にする（依頼 603）。
/// Windows のパスも縮めるために、`/` と `\` の両方で分割する（依頼 596）。
function shortPath(at) {
    const sep = /[\\/]/;
    const home = (state.root || '').match(/^(\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/i);
    let t = home && at.startsWith(home[1]) ? '~' + at.slice(home[1].length) : at;
    const part = t.split(sep);
    // パスの区切り文字は、元のパスで使われているほうに戻す。
    const mark = t.includes('\\') ? '\\' : '/';
    if (part.length > 5) {
        t = part.slice(0, 2).join(mark) + mark + '…' + mark + part.slice(-2).join(mark);
    }
    return t;
}

async function openGuest(path) {
    // 拡張子では開くことを拒否しない（依頼 668）。読めるかどうかは core が判定する。
    // core は、フォルダ・32MB を超えるもの・バイナリ・文字コードを判別できないものを拒否する。
    if (!path) return;
    let note;
    try {
        note = await ask('note', { path });
    } catch (e) {
        say('開けません: ' + why(e));
        return;
    }
    // 書きかけの内容を保存してから開く。元のノートへ戻ったときに、入力した内容が残っているようにするためである。
    if (state.dirty) await save();
    // 戻り先は、ファイルを開く前に記録する。開く途中で失敗しても、元のノートへ戻れるようにするためである。
    if (!state.guest) {
        guestBack = { open: state.open, dest: state.dest, view, autoSave };
        // 保存場所の外のファイルは、自動で保存しない（依頼 658）。
        // 誤って入力した文字が、利用者の知らないうちに元のファイルへ書き込まれるのを防ぐためである。
        autoSave = false;
    }
    // はじめの案内の途中で開いた場合は、案内を終了する（依頼 658）。
    if (tourOn && tourStop) tourStop();
    state.guest = true;
    document.body.classList.add('guest');
    el('guestbar').hidden = false;
    el('guestwhere').textContent = shortPath(path);
    // Markdown 以外のファイルは、`.txt` も含めてコードの画面で開く（依頼 658・668）。
    // 表示画面で開いて保存すると、`# ` が見出しに変わるなど、amber の書き方に変換されるためである。
    if (!isMd(path)) view = 'write';
    // 取り込めるのは Markdown だけとする（依頼 668）。
    // 一覧は front matter とタイトルで作るため、ほかの形式を並べるとタイトルの無い行が混ざる。
    el('guestadopt').hidden = !isMd(path);
    await openNote(path, { guest: note });
}

async function closeGuest() {
    if (!state.guest) return;
    // 閉じる前に、未保存の内容を保存するか確認する（依頼 658）。単発で開いたファイルは自動保存しないためである。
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
    // 自動保存の設定を元に戻す。自動保存を切るのは、保存場所の外のファイルを開いている間だけのためである。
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

/// ファイルを画面にドロップした場合も、単発で開く。
/// Electron 32 以降には `File.path` が無いため、パスは preload の `webUtils` で取得する。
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
    // 保存場所の中のファイルは、通常のノートとして開く。一覧と単発の画面の両方で同じファイルを開くと、
    // どちらに書き込んだのか分からなくなるためである。
    if (placeOf(at)) {
        if (state.guest) closeGuest();
        await reload({ quiet: true });
        const known = state.notes.find((n) => n.path === at);
        if (known) { await openNote(at); return; }
    }
    await openGuest(at);
});

/// フォルダの中身が外部で変更された場合は、一覧を読み直す。ほかの端末の変更を表示するためである。
/// 開いているノートは、入力中でない場合だけ読み直す。入力中の変更との衝突は、保存の際に確認する。
let churn = null;
window.amber.onChanged((names) => {
    clearTimeout(churn);
    // デスクトップ版が書き込んだ1件だけの変更では、一覧を読み直さない。保存のたびに全ノートを読むのを避けるため。
    // mac は濁点を分けた名前を返すことがあるため、名前を `NFC` に揃えて比較する。
    const nfc = (s) => String(s).normalize('NFC');
    // 仮の名前（`.amber-part`）のファイルの変更は数えない（依頼 677）。保存の途中で作られるファイルである。
    // 数えると自分の書き込みと判定できず、後から届くほかの端末の変更を誤って無視するためである。
    const part = (n) => String(n).endsWith('.amber-part');
    if (names && names.length && names.every(part)) return;
    names = (names || []).filter((n) => !part(n));
    // 自分の書き込みとして無視する通知は、書き込みから4秒以内の1回だけとする。
    // 制限しないと、同じノートへの外部の変更も無視し続けるためである。
    if (names && names.length && lastWrote
        && Date.now() - lastWroteAt < 4000
        && names.every((n) => nfc(n) === nfc(lastWrote))) {
        lastWrote = null;
        return;
    }
    churn = setTimeout(async () => {
        if (state.guest) return;                 // 単発で開いているファイルは索引の対象外
        // `reload` の前に、開いているノートの更新日時を記録する（依頼 479）。
        // `reload` が行を新しい値に置き換えるため、後から比較しても変更を検出できない。
        const was = state.open ? state.open.updated : null;
        const at = state.open ? state.open.path : null;
        await reload({});
        if (state.open && !state.dirty) {
            const now = state.notes.find((n) => n.path === state.open.path);
            // ノートが削除されていた場合は、画面を閉じる。表示し続けると、
            // 次の保存で、削除されたノートが再び作成されるためである。
            if (!now) { state.open = null; applyView(); return; }
            if (now.path === at && now.updated !== was) {
                await openNote(now.path, { quiet: true });
            }
        }
    }, 250);
});

/// 外部から渡されたファイルを受け取る。起動の途中で渡された場合は、起動が終わってから開く。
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

/// ノートの文字を書き換えて保存する。ブックマーク・タグ・通知の変更は、front matter の書き換えとして行う。
/// 通常の保存を通すため、ほかの端末の変更との衝突も確認される。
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

/// 開いているノートをブックマークに登録し、登録先のグループを選択させる。
/// 登録済みの場合は、ブックマークの解除か、グループの変更を選択させる。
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

/// ブックマークグループを作成する。`under` を渡すと、`under` の下に作成する。
/// 下の階層は親のグループの右クリックで作成する。「/」で区切る書き方を知らなくても作れるようにするため。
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
        // 取り消した場合は、途中の操作も含めて何も変更しない。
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

/// 一覧に表示できないノートと、クラウドが作った競合コピーがあることを表示する。
/// 説明が無いと、ノートが消えたように見えるためである。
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

/// 絞り込みのボタン（タグ・フォルダ・期間）の一覧。3つを常に表示し、条件はいくつでも重ねられる。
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

/// 絞り込みのボタンの列を描画する。選択中の条件も、ボタンに表示する。
function drawDrawers() {
    const box = el('drawers');
    box.innerHTML = '';
    for (const [kind, name] of DRAWERS) {
        const b = document.createElement('button');
        // 条件が1つの場合は名前を、2つ以上の場合は数をボタンに表示する。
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

/// 絞り込みのボタンを1つ開く。コマンドの一覧（`CMDS`）から呼び出す。
function openDrawer(kind) {
    drawer = kind;
    drawDrawers();
    drawDrawer();
}

/// 絞り込みのボタンに表示する文字を返す。
function drawerName(kind, name) {
    if (kind === 'when') {
        const w = state.when;
        if (!w) return name;
        // 「直した日」は初期設定なので、表示しない。日付を表示する幅を確保するためである。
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
    // 条件の組み合わせ方を表示する。タグは「すべて付いたもの」、フォルダは「どれかに入っているもの」である。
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

/// 期間の絞り込みで表示している月。過去の月を続けて探せるように、開き直しても今月へ戻さない。
let calAt = null;
/// 次に押下した日を、開始と終了のどちらに入れるか。
let calEdge = 'from';

const monthDays = (y, m) => new Date(y, m + 1, 0).getDate();
const ymd = (y, m, d) => y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
/// 日付の表示名を返す。ボタンの幅が狭いため、今年の日付では年を省く。
function dayName(s) {
    if (!s) return '';
    const md = s.slice(5).replace('-', '/');
    return s.slice(0, 4) === String(new Date().getFullYear()) ? md : s.slice(0, 4) + '/' + md;
}

/// 期間を選択する月の表を描画する。押下した日が、範囲の開始か終了になる。
/// 開始か終了の片方だけでも指定できる。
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

    // 開始と終了のボタン。次に押下した日がどちらに入るかを、選択中の色で表示する。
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

    // 日のボタン。月末をまたぐ範囲を続けて選択できるように、前後の月の日も押下できる。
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
