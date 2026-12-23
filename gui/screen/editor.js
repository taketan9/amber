'use strict';
// エディタとタブ：Monaco のエディタ・タブ・タイトル・vim・表示画面の入力とコピーと貼り付け。
// 詳しい説明: docs/source-notes.ja.md

// 中身（右）

let editor = null;
let saveTimer = null;
/// ノートの読み込み中かどうか。真の間は、エディタの変更を、利用者の入力として扱わない。
let loading = false;

/// IME の変換中かどうか。変換が確定するまでは、書き戻しと表示画面の作り直しを行わない。
/// 未確定の文字が保存されることと、要素の属性の変更で変換が中断されることを防ぐためである。
let composing = false;
/// 変換中に要求された表示画面の作り直しを、確定するまで保留する。
let drawAfter = false;

function makeEditor() {
    return new Promise((resolve) => {
        // Monaco のファイルの場所は絶対パスで渡す。相対パスでは worker の読み込みに失敗する。
        // 失敗しても画面には表示されないが、処理がメインスレッドで動き、長いノートで画面が止まる。
        const here = new URL('vendor/', location.href).href;
        require.config({
            paths: {
                vs: here + 'monaco/vs',
                'monaco-vim': here + 'monaco-vim/monaco-vim.umd',
            },
        });
        window.MonacoEnvironment = {
            getWorkerUrl: () => here + 'monaco/vs/base/worker/workerMain.js',
        };
        require(['vs/editor/editor.main'], () => {
            const dark = isDark();
            editor = monaco.editor.create(el('ed'), {
                value: '',
                language: 'markdown',
                theme: dark ? 'vs-dark' : 'vs',
                automaticLayout: true,
                wordWrap: 'on',
                lineNumbers: lineNo ? 'on' : 'off',
                minimap: { enabled: false },
                renderLineHighlight: 'none',
                scrollBeyondLastLine: false,
                fontSize: 15,
                lineHeight: 1.85,
                padding: { top: 18, bottom: 48 },
                folding: false,
                occurrencesHighlight: 'off',
                fontFamily: '"Hiragino Sans", "Yu Gothic UI", ui-monospace, monospace',
            });
            // Monaco の中でも同じショートカットを登録する。
            // エディタが先に受け取り、`document` に渡さないキーの組み合わせがあるためである。
            const KM = monaco.KeyMod;
            const KC = monaco.KeyCode;
            editor.addCommand(KM.CtrlCmd | KC.KeyE, () => toggleRead());
            editor.addCommand(KM.CtrlCmd | KC.KeyP, () => toggleSplit());
            editor.addCommand(KC.F12, () => setZen(!zen));

            // コードの画面に貼り付けるときも、HTML を Markdown に変換する（依頼 421）。Monaco の `onDidPaste` は
            // 貼り付けた後に発生し、変換が間に合わないため、ブラウザの `paste` を先に受け取る。
            el('ed').addEventListener('paste', (e) => {
                if (!e.clipboardData) return;
                const md = clipText(e.clipboardData);
                if (md === e.clipboardData.getData('text/plain')) return;   // 変換するものが無い
                e.preventDefault();
                e.stopPropagation();
                put(md);
            }, true);
            // 変換中かどうかを、Monaco のイベントで判定する。
            editor.onDidCompositionStart?.(() => { composing = true; });
            editor.onDidCompositionEnd?.(() => { composing = false; });

            editor.onDidChangeModelContent(onEditorChange);
            // 保存した文字の大きさと vim モードを、エディタを作成した直後に反映する。
            // 後から反映すると、最初に開いたノートに適用されないためである。
            if (fontStep) setFont(fontStep, true);
            if (vimOn) setVim(true);
            resolve();
        });
    });
}

/// コードの画面の内容が変わったときに、保存の予約と画面の更新を行う。
function onEditorChange() {
    // 読み込みの `setValue` による変更は対象にしない。
    // 対象にすると、ノートを開いただけで自動保存が実行され、更新時刻が変わるためである。
    if (loading || !state.open) return;
    // コードの画面の内容が変わったため、表示画面を、作り直すまでは古い内容として扱う。
    readStale();
    state.dirty = true;
    el('state').textContent = '書きかけ';
    drawSaveNow();
    drawStrip();
    clearTimeout(saveTimer);
    // 待ち時間が変換中に終わった場合は、変換が確定するまで待つ。
    // Monaco は変換の途中でも変更を通知するため、待たないと未確定の文字がファイルに保存される。
    saveTimer = setTimeout(function again() {
        if (composing) { saveTimer = setTimeout(again, 900); return; }
        // 自動保存を無効にしているときは、「保存」を押下するまで書き込まない（依頼 512）。
        if (autoSave) save();
    }, 900);
    readSoon();
    drawCount();
    zonesSoon();
    if (tocOn) clearTimeout(tocTimer), tocTimer = setTimeout(drawToc, 400);
}

// タブ

/// 開いているノートのタブの一覧。エディタは1つだけで、切り替えるときに本文・caret・スクロール位置を入れ替える。
/// 単発で開いたファイル（`state.guest`）は、amber のフォルダの外にあるため、タブに入れない。
let tabs = [];
let showing = null;

/// 表示中のタブの状態を `keep` に保存する。
/// 画面の種類（表示／コード）はウィンドウ全体の設定のため、含めない。
function stashTab() {
    const t = tabs.find((x) => x.path === showing);
    if (!t || !state.open) return;
    t.keep = {
        open: state.open,
        stamp: state.stamp,
        head: state.head,
        base: state.base,
        was: state.was,
        dirty: state.dirty,
        backs: backs.slice(),
        forwards: forwards.slice(),
        lastSaved,
        incoming,
        body: editor ? editor.getValue() : '',
        at: editor ? editor.getPosition() : null,
        top: editor ? editor.getScrollTop() : 0,
    };
}

/// 保存しておいたタブの状態を復元し、復元できたかを返す。
/// ファイルから読み直すと入力途中の文字が消えるため、読み直さない。
function restoreTab(t) {
    const k = t.keep;
    if (!k) return false;
    // ノートの情報は、一覧に同じパスのノートがあれば、一覧のものを使う。
    // 保存した後に、共有やフォルダの移動で `rel` と `book` が変わっている場合があるためである。
    state.open = state.notes.find((n) => n.path === k.open.path) || k.open;
    state.stamp = k.stamp;
    state.head = k.head;
    state.base = k.base;
    state.was = k.was;
    state.dirty = k.dirty;
    backs = k.backs.slice();
    forwards = k.forwards.slice();
    lastSaved = k.lastSaved;
    incoming = k.incoming;
    if (editor) {
        loading = true;
        editor.setValue(k.body);
        loading = false;
        if (k.at) editor.setPosition(k.at);
        editor.setScrollTop(k.top || 0);
    }
    return true;
}

/// 最後に描いたタブのバーの状態。状態が同じなら描き直さない。
/// 入力のたびに描き直すと、バーのスクロール位置が先頭へ戻るためである。
let stripWas = null;

function drawStrip() {
    const box = el('strip');
    const wrap = el('stripwrap');
    const was = wrap.hidden;
    wrap.hidden = state.guest || tabs.length < 2;
    // タブのバーの表示が切り替わると、下の画面の高さが変わるため、Monaco に大きさを測り直させる。
    if (was !== wrap.hidden && editor) setTimeout(() => editor.layout(), 0);
    if (wrap.hidden) { box.innerHTML = ''; stripWas = null; return; }
    // 表示中のタブは、`keep` ではなく現在の状態から描く。`keep` はタブから離れるときに保存した内容で、
    // 未保存を示す点と、編集したタイトルが反映されないためである。
    const shape = tabs.map((t) => {
        const here = t.path === showing;
        return { path: t.path, here, name: tabName(t),
                 dirty: here ? state.dirty : !!(t.keep && t.keep.dirty) };
    });
    el('stripall').textContent = tabs.length + ' 件 ▾';
    const key = JSON.stringify(shape);
    if (key === stripWas) return;
    stripWas = key;
    box.innerHTML = shape.map((t, n) =>
        '<div class="tab' + (t.here ? ' on' : '') + '" data-n="' + n + '"'
        + ' title="' + escapeAttr(t.path) + '">'
        + (t.dirty ? '<span class="d"></span>' : '')
        + '<span class="t">' + escapeHtml(t.name) + '</span>'
        + '<button class="x" title="このノートを閉じる">' + X_ICON + '</button></div>').join('');
    for (const d of box.querySelectorAll('.tab')) {
        const t = tabs[Number(d.dataset.n)];
        d.onmousedown = (e) => {
            // 中ボタンの押下で閉じる（デスクトップのアプリで一般的な動作）。
            if (e.button === 1) { e.preventDefault(); closeTab(t.path); return; }
            if (e.button !== 0) return;
            if (e.target.closest('.x')) return;      // ✕ は下の `onclick` が処理する
            if (inNote(document.activeElement)) e.preventDefault();
        };
        // タブは、ボタンを離したときに開く（依頼 625）。押した時点で開くと、バーをドラッグしただけでタブが開く。
        // ドラッグの終わりに発生する click は、`mouseup` の処理が取り消す。
        d.onclick = (e) => {
            if (e.target.closest('.x')) return;
            openNote(t.path, { keep: true });
        };
        d.querySelector('.x').onclick = (e) => { e.stopPropagation(); closeTab(t.path); };
        d.oncontextmenu = (e) => {
            e.preventDefault();
            const at = tabs.indexOf(t);
            popMenu([
                // 項目の名前は利用者が決めたものである。
                { name: 'このノートを閉じる', run: () => closeTab(t.path) },
                { name: 'このノートより右のものを閉じる', dim: at >= tabs.length - 1,
                  run: () => { for (const o of tabs.slice(at + 1)) closeTab(o.path); } },
                { name: 'このノート以外をすべて閉じる', dim: tabs.length < 2,
                  run: () => { for (const o of tabs.slice()) if (o.path !== t.path) closeTab(o.path); } },
                { name: '一覧でこのノートを選ぶ', sep: true, run: () => openNote(t.path, { keep: true }) },
                { name: MAC ? 'Finder で表示' : 'エクスプローラーで表示',
                  run: () => revealAt(t.path) },
            ], { x: e.clientX, y: e.clientY });
        };
    }
    const on = box.querySelector('.tab.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    stripEnds();
}

/// タブの表示名を返す。利用者が同じノートだと分かるように、一覧と同じタイトルを使う。
function tabName(t) {
    const here = t.path === showing;
    const row = state.notes.find((x) => x.path === t.path);
    const name = (here && state.open && state.open.title)
        || (t.keep && t.keep.open && t.keep.open.title)
        || (row && row.title) || baseOf(t.path);
    return name || '（タイトルなし）';
}

/// 開いているノートの一覧を表示し、選択したノートのタブへ移る（依頼 627）。
/// 選択肢が5件以上の場合は、ダイアログの入力欄で絞り込める。
async function cmdTabList() {
    if (tabs.length < 2) { say('開いているノートは 1 件だけです'); return; }
    const items = tabs.map((t) => ({
        name: (t.path === showing ? '● ' : '　') + tabName(t),
        sub: t.path === showing ? 'いま開いているノート' : shortPath(t.path),
        value: t.path,
    }));
    const go = await askPick('開いているノート（' + tabs.length + ' 件）', items,
        '選ぶと、そのノートを開きます');
    if (go) await openNote(go, { keep: true });
}

/// タブのバーの両端の ‹ › を、タブがバーの幅に収まらないときだけ表示する。スクロールできない方向のボタンは薄くする。
function stripEnds() {
    const box = el('strip');
    const over = box.scrollWidth > box.clientWidth + 1;
    el('stripleft').hidden = !over;
    el('stripright').hidden = !over;
    el('stripleft').disabled = box.scrollLeft <= 0;
    el('stripright').disabled = box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
}

{
    const box = el('strip');
    // マウスのホイールの縦の回転を、横のスクロールに変換する。
    // トラックパッドの横の操作（`deltaX`）は、変換しなくても横にスクロールする。
    box.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        if (box.scrollWidth <= box.clientWidth) return;
        e.preventDefault();
        box.scrollLeft += e.deltaY;
    }, { passive: false });
    box.addEventListener('scroll', stripEnds);
    window.addEventListener('resize', stripEnds);
    // 両端の ‹ › は、表示されている幅の8割ずつスクロールする。
    const page = (dir) => box.scrollBy({ left: dir * box.clientWidth * 0.8, behavior: 'smooth' });
    el('stripleft').onclick = () => page(-1);
    el('stripall').onclick = () => cmdTabList();
    el('stripright').onclick = () => page(1);
    // タブのバーは、ドラッグでもスクロールできる。5px 以上動いた場合だけドラッグとして扱い、
    // ドラッグの終わりにボタンを離しても、タブを開かない。
    let drag = null;
    box.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.x')) return;
        drag = { x: e.clientX, left: box.scrollLeft, moved: false };
    }, true);
    window.addEventListener('mousemove', (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x;
        if (!drag.moved && Math.abs(dx) < 5) return;
        drag.moved = true;
        box.classList.add('grab');
        box.scrollLeft = drag.left - dx;
    });
    window.addEventListener('mouseup', () => {
        if (!drag) return;
        if (drag.moved) {
            box.classList.remove('grab');
            // ドラッグの終わりに発生する click を、タブに渡さない。
            const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
            box.addEventListener('click', eat, { capture: true, once: true });
            setTimeout(() => box.removeEventListener('click', eat, { capture: true }), 0);
        }
        drag = null;
    });
}

/// タブの数には、開きすぎを防ぐための上限がある（依頼 556・799）。
/// 上限の値と閉じるタブの決め方は、iPhone 版も呼び出す core の `tabtrim` が持つ。

/// タブを最後に表示した順の番号。新しいタブは表示中のタブの右に入るため、並び順では古さが分からない。
let tabTick = 0;
function markSeen() {
    const t = tabs.find((x) => x.path === showing);
    if (t) t.seen = ++tabTick;
}

/// 上限を超えた分のタブを、古いものから閉じる。閉じるタブは core の `tabtrim` が決める。
/// 表示中のタブと、未保存の内容があるタブは、上限を超えていても閉じない。
async function trimTabs() {
    markSeen();
    const r = await ask('tabtrim', {
        showing,
        tabs: tabs.map((t) => ({ path: t.path, seen: t.seen || 0, dirty: !!(t.keep && t.keep.dirty) })),
    });
    let gone = 0;
    for (const path of r.close || []) {
        await closeTab(path);
        gone += 1;
    }
    // 閉じた数を表示する。利用者が操作していないのにタブが減った理由を伝えるためである。
    if (gone) say('タブが ' + r.max + ' 枚を超えたので、古いものを ' + gone + ' 枚閉じました');
}

/// タブを閉じる。未保存の内容は、利用者に確認せず、保存してから閉じる。
async function closeTab(path) {
    const at = tabs.findIndex((t) => t.path === path);
    if (at < 0) return;
    if (path === showing && !(await mayLeaveRead())) return;
    if (path === showing) {
        clearTimeout(readTimer);
        await syncRead(true);
        if (state.dirty) await leaveSave();
        stashTab();
    } else {
        const t = tabs[at];
        // 表示していないタブの未保存の内容も、保存してから閉じる。
        if (t.keep && t.keep.dirty) await saveTab(t);
    }
    tabs.splice(at, 1);
    rememberTabs();
    if (path !== showing) { drawStrip(); return; }
    if (!tabs.length) {
        showing = null;
        state.open = null;
        state.dirty = false;
        applyView();
        drawStrip();
        drawList();
        return;
    }
    // 左隣のタブへ移る。左隣には、閉じたタブより前から開いていたノートがあることが多いためである。
    const next = tabs[Math.min(Math.max(0, at - 1), tabs.length - 1)];
    await openNote(next.path, { keep: true });
}

/// 表示していないタブの未保存の内容を、画面を作り直さずにファイルへ保存する。
async function saveTab(t) {
    const k = t.keep;
    if (!k) return;
    try {
        await ask('write', { path: t.path, text: k.head + k.body, stamp: k.stamp });
    } catch { /* 保存できなくても、閉じる処理は止めない（ファイルには前の内容が残っている） */ }
}

/// 一覧から無くなったノートのタブを除く（依頼 612）。`closeTab` は内容を保存し、削除したノートを再び作成する
/// ため使わない。読めなかった保存ディレクトリのタブは、削除とは限らないため残す。
function dropGoneTabs() {
    if (state.guest || !tabs.length) return;
    const here = new Set(state.notes.map((n) => n.path));
    const troubled = Object.keys(state.placeTrouble || {});
    const gone = tabs.filter((t) => !here.has(t.path)
        && !troubled.some((d) => t.path.startsWith(d + "/")));
    if (!gone.length) return;
    const lost = new Set(gone.map((t) => t.path));
    const at = tabs.findIndex((t) => t.path === showing);
    tabs = tabs.filter((t) => !lost.has(t.path));
    // 表示の履歴 `trail` からも除き、除いた分だけ `trailAt` を前へずらす。
    for (let i = trail.length - 1; i >= 0; i -= 1) {
        if (!lost.has(trail[i])) continue;
        trail.splice(i, 1);
        if (i <= trailAt) trailAt -= 1;
    }
    for (const p of lost) delete incomings[p];
    rememberTabs();
    if (!lost.has(showing)) { drawStrip(); return; }
    // 表示していたタブを除いた場合は、左隣のタブへ移る。
    showing = null;
    if (!tabs.length) {
        state.open = null;
        state.dirty = false;
        applyView();
        drawStrip();
        return;
    }
    const next = tabs[Math.min(Math.max(0, at - 1), tabs.length - 1)];
    openNote(next.path, { keep: true });
}

/// 左の列と一覧の幅を、ドラッグで変更するときの下限と上限（依頼 596）。`key` は幅を保存する設定の名前である。
/// 狭すぎるとタイトルを読めず、広すぎるとノートの表示幅が狭くなるためである。
const GRAB = {
    rail: { el: 'rail', least: 120, most: 420, key: 'railWidth' },
    list: { el: 'list', least: 160, most: 640, key: 'listWidth' },
};

function setPaneWidth(which, px) {
    const g = GRAB[which];
    if (!g) return;
    // ウィンドウの幅の 45% を上限にする。ウィンドウを細くしたときに、左の列と一覧で画面が埋まり、
    // ノートが見えなくなることを防ぐためである。
    const cap = Math.min(g.most, Math.round(window.innerWidth * 0.45));
    const w = Math.max(g.least, Math.min(cap, Math.round(px)));
    const node = el(g.el);
    if (node) node.style.width = w + 'px';
    return w;
}

function grabsUp() {
    for (const [which, g] of Object.entries(GRAB)) {
        const bar = document.querySelector('.grab[data-for="' + which + '"]');
        const node = el(g.el);
        if (!bar || !node) continue;
        bar.onmousedown = (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const from = e.clientX;
            const was = node.getBoundingClientRect().width;
            bar.classList.add('on');
            document.body.classList.add('grabbing');
            const move = (ev) => setPaneWidth(which, was + (ev.clientX - from));
            const up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                bar.classList.remove('on');
                document.body.classList.remove('grabbing');
                if (!state.guest) {
                    window.amber.remember({
                        [g.key]: Math.round(node.getBoundingClientRect().width) });
                }
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        };
        // ダブルクリックで、幅を初期設定に戻す。
        bar.ondblclick = () => {
            node.style.width = '';
            if (!state.guest) window.amber.remember({ [g.key]: null });
        };
    }
}

/// 開いているタブを設定に保存する。次に起動したときに、同じタブを復元するためである。
function rememberTabs() {
    if (state.guest) return;
    window.amber.remember({ tabs: tabs.map((t) => t.path) });
}

/// 開くノートのタブを決める。タブに戻っただけで開き終えた場合は true を返す。
async function openTab(path, opts) {
    const at = tabs.findIndex((t) => t.path === path);
    if (at >= 0) {
        // 既にタブがある場合は、開くノートのタブへ移る。
        if (showing !== path) {
            clearTimeout(readTimer);
            await syncRead(true);
            if (state.dirty) await leaveSave();
            // 離れるノートのファイル名を、タイトルに揃えてから移る（依頼 492・決めごと 2）。
            if (state.open && state.open.path !== path) await settleName(state.open.path);
            stashTab();
            showing = path;
            // 番号 `at` ではなく、パスでタブを取得し直す。`await` の間に `dropGoneTabs` がタブの一覧を作り直すと、
            // 番号が別のタブを指すためである。保存した状態があれば、ファイルを読まずに復元する。
            const back = tabs.find((t) => t.path === path);
            if (back && restoreTab(back)) {
                if (!opts || !opts.walking) trailPush(path);
                afterTab();
                return true;
            }
            // タブの一覧から無くなっていたら、タブを追加し直してからファイルを読む。
            // `showing` が一覧に無いパスを指していると、次のタブの操作に失敗するためである。
            if (!back) tabs.push({ path, keep: null });
        } else if (opts && opts.keep && tabs[at].keep) {
            // 表示中のタブを押下しただけなので、何もしない。
            return true;
        }
    } else if (opts && opts.tab && showing) {
        // 新しいタブは、表示した順に並ぶように、表示中のタブのすぐ右へ追加する。
        clearTimeout(readTimer);
        await syncRead(true);
        if (state.dirty) await leaveSave();
        stashTab();
        tabs.splice(tabs.findIndex((t) => t.path === showing) + 1, 0, { path, keep: null });
        showing = path;
    } else if (showing) {
        // ノートを押下するたびに、タブを1つ追加する（依頼 555・522）。次のノートを開くと入れ替わる仮のタブは作らない。
        // 追加する位置は、`⌥` を押しながらの押下と同じ、表示中のタブのすぐ右である。
        clearTimeout(readTimer);
        await syncRead(true);
        if (state.dirty) await leaveSave();
        if (state.open && state.open.path !== path) await settleName(state.open.path);
        stashTab();
        const now = tabs.findIndex((t) => t.path === showing);
        tabs.splice(now + 1, 0, { path, keep: null });
        showing = path;
    } else {
        tabs = [{ path, keep: null }];
        showing = path;
    }
    rememberTabs();
    await trimTabs();
    return false;
}

/// ノートを読み、front matter（head）と本文（body）に分けて返す。読めない場合は null。
async function readNoteText(path) {
    let r;
    try {
        r = await ask('read', { path });
    } catch (e) {
        say('開けません: ' + why(e));
        return null;
    }
    // タイトル・タグ・作成日は上部のバーに表示するため、front matter はエディタに表示しない。
    // 分ける位置は core の `note::front` が決め、保存するときに `state.head` を前に付ける。
    let head = '';
    let body = r.text || '';
    try {
        const cut = await ask('split', { text: body });
        head = cut.head || '';
        body = cut.body || '';
    } catch {
        // 分けられない場合は、front matter も含めてエディタに表示する。隠すと、保存で失われるためである。
        head = '';
    }
    return { r, head, body };
}

async function openNote(path, opts) {
    // 表示画面の文字を保存できない状態なら、ほかのノートへ移る前に確認する（PAPER.ja.md 六章の戊）。
    if (state.open && state.open.path !== path && !(await mayLeaveRead())) return;
    // カレンダーを閉じる（依頼 478）。ノートと同じ場所を使い、開いたノートが見えなくなるためである。
    calOn = false;
    // 一覧に無いファイル（amber の外から開いたもの）は、`opts.guest` で渡される。
    const note = (opts && opts.guest) || state.notes.find((n) => n.path === path);
    if (!note) return;
    // ファイルを読む前に、ノートを表示するタブを決める。
    if ((!opts || !opts.guest) && await openTab(path, opts)) return;
    // 改名や同期の後に、同じノートを開き直す場合（`walking`）は、履歴に追加しない。
    // 利用者がノートを切り替えた操作ではないためである。
    if (!opts || !opts.walking) trailPush(path);
    // 開く前に、表示画面で入力した内容をエディタへ書き戻し、未保存の内容を保存する。
    // 書き戻さないと、`syncRead` を待っている間の入力が失われるためである。
    clearTimeout(readTimer);
    await syncRead(true);
    if (state.dirty) await leaveSave();
    // 離れるノートのファイル名を、タイトルに揃えてから開く（依頼 492・決めごと 2）。
    if (state.open && state.open.path !== path && !(opts && opts.guest)) await settleName(state.open.path);
    if (!editor) await makeEditor();
    const got = await readNoteText(path);
    if (!got) return;
    const { r, head, body } = got;
    // 別のノートを開いたら、元に戻す履歴を消す。
    // 前のノートの内容を、開いたノートへ戻せないようにするためである。
    if (!state.open || state.open.path !== path) {
        forgetSteps();
        // 前のノートの内容を、表示画面から消す。コードの画面では表示画面を作り直さないため、
        // 残しておくと、次の書き戻しで開いたノートに保存される。
        el('read').replaceChildren();
    }
    // 同じノートを開き直す場合も、エディタの内容が変わるため、表示画面を古い内容として扱う。
    readStale();
    state.open = note;
    state.stamp = r.stamp || null;
    state.head = head;
    state.dirty = false;
    loading = true;
    editor.setValue(body);
    // コードの画面の色を、拡張子に合わせる（依頼 668）。一覧に無い拡張子には色を付けない。
    try {
        monaco.editor.setModelLanguage(editor.getModel(), langOf(note.path));
    } catch { /* 色が付かなくても編集はできる */ }
    loading = false;
    lastSaved = body;
    // `state.was` は、次に保存するときに過去バージョンとして残す内容である。最初は、開いた時点の内容とする。
    state.was = head + body;
    // マージの基準にする内容（同期先と分かれる前の内容）は、`state.was` とは別に持つ（依頼 355）。
    // `state.was` は保存のたびに変わり、基準に使うと、追加した行が同期先の内容で上書きされるためである。
    state.base = head + body;
    loadIncoming();
    el('state').textContent = when(note.updated)
        + ((note.tags || []).length ? '  ' + note.tags.map((t) => '#' + t).join(' ') : '');
    afterTab();
}

/// ノートを表示したあとに、画面の各部分を更新する。
/// ファイルから開いた場合と、タブに戻った場合の両方で呼び出す。
function afterTab() {
    // 表示中のノート以外の、「今だけ編集する」の状態を解除する（依頼 629）。
    for (const at of [...unlockedNow]) {
        if (!state.open || at !== state.open.path) unlockedNow.delete(at);
    }
    loadLock();
    markSeen();
    drawBand();
    drawTitle();
    drawCount();
    drawSteps();
    applyView();
    drawZones();
    drawStrip();
    if (!state.guest) drawList();
    if (state.open) window.amber.remember({ open: state.open.path });
}

/// 上部のバーにノートのタイトルを表示する。開いたときだけでなく、保存のたびに書き直す（依頼 297）。
/// core が1行目などからタイトルを決め、保存した内容によって変わる場合があるためである。
function drawTitle() {
    // 利用者がタイトルを編集している最中は書き換えない。入力中の文字が消えるため。
    if (document.activeElement === el('title')) return;
    el('title').textContent = (state.open && state.open.title) || '（タイトルなし）';
}

// 上部のバーのタイトルを編集する

/// 上部のバーのタイトルを編集できる状態にする。変更するのは front matter の `title:` だけで、本文は変更しない。
/// 空にした場合は `title:` を削除し、core が見出しや本文の1行目からタイトルを決める。
async function renameTitle() {
    const box = el('title');
    box.contentEditable = 'plaintext-only';
    box.spellcheck = false;
    box.focus();
    // 全体を選択しておく。タイトルを直す利用者は、たいてい全体を書き換えるため。
    const r = document.createRange();
    r.selectNodeContents(box);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 編集したタイトルを保存する。空白だけの場合は `title:` を削除する。`keep` が偽なら、編集を取り消す。
async function titleDone(keep) {
    const box = el('title');
    box.contentEditable = 'false';
    if (!state.open) return;
    const want = keep ? box.textContent.trim().replace(/\s+/g, ' ') : null;
    drawTitle();
    if (!keep) return;
    // 「（タイトルなし）」は amber が表示している文言で、利用者が書いたタイトルではないため、空として扱う。
    const to = want === '（タイトルなし）' ? '' : want;
    if (to === (state.open.title || '')) return;
    try {
        // front matter の組み立ては、形を決める処理を1か所にするため、core の `setfield` が行う。
        const got = await ask('setfield', {
            text: state.head + editor.getValue(),
            key: 'title',
            value: to || null,
        });
        if (typeof got.text !== 'string') return;
        const cut = await ask('split', { text: got.text });
        state.head = cut.head || '';
        loading = true;
        editor.setValue(cut.body || '');
        loading = false;
        state.dirty = true;
        await save();
        say(to ? 'タイトルを「' + to + '」にしました' : 'タイトルを外しました（見出しから決まります）');
        // タイトルを保存したあとに、ファイル名もタイトルに合わせる（依頼 492・決めごと 1）。
        if (state.open) await settleName(state.open.path);
    } catch (e) {
        say('タイトルを変更できません: ' + why(e));
        drawTitle();
    }
}

el('title').onclick = () => { if (state.open && el('title').contentEditable !== 'plaintext-only') renameTitle(); };
el('title').onkeydown = (e) => {
    if (isEnter(e)) { e.preventDefault(); el('title').blur(); return; }
    // Esc キーを押した場合は、入力途中の文字を破棄して、元のタイトルに戻す。
    if (e.code === 'Escape') { e.preventDefault(); titleDone(false); el('title').blur(); }
};
el('title').onblur = () => {
    if (el('title').contentEditable === 'plaintext-only') titleDone(true);
};

// vim

/// vim モードかどうか。vim を知らない利用者は文字を入力できないため、初期設定ではオフにする。
/// 実装には、CodeMirror の vim を移植した `monaco-vim` を使う。
let vimOn = false;
let vimMode = null;
let VimLib = null;

/// `monaco-vim` を読み込む。`monaco-vim` は内部で `monaco-editor/esm/…/editor.api` を要求する。
/// 読み込み済みの `monaco` を返すモジュールを、同じ名前で先に定義しておく。
function loadVim() {
    if (VimLib) return Promise.resolve(VimLib);
    return new Promise((resolve, reject) => {
        try {
            define('monaco-editor/esm/vs/editor/editor.api', [], () => monaco);
        } catch {
            // 2回目の呼び出しでは、モジュールが定義済みのため例外が発生する。`monaco-vim` の読み込みは続けられる。
        }
        require(['monaco-vim'], (lib) => { VimLib = lib; resolve(lib); }, reject);
    });
}

async function setVim(on) {
    vimOn = on;
    document.body.classList.toggle('vim', on);
    window.amber.remember({ vim: on });
    drawMarks();
    if (!editor) return;
    if (!on) {
        if (vimMode) { vimMode.dispose(); vimMode = null; }
        el('vim').textContent = '';
        editor.focus();
        return;
    }
    try {
        const lib = await loadVim();
        vimMode = lib.initVimMode(editor, el('vim'));
        editor.focus();
    } catch (e) {
        // 読み込めない場合は vim モードをオフに戻し、通常のエディタとしてノートを編集できるようにする。
        vimOn = false;
        document.body.classList.remove('vim');
        drawMarks();
        say('vim を読めません: ' + why(e));
    }
}

// コードの画面の画像

/// コードの画面の `![](attachments/…)` の行の下に表示している、画像の領域（Monaco の view zone）の一覧。
/// パスを編集できるように、行の文字は画像に置き換えずに残す。
let zones = [];
let zoneTimer = null;

function drawZones() {
    if (!editor || !state.open) return;
    const model = editor.getModel();
    if (!model) return;
    const dir = dirOf(state.open.path);
    const want = [];
    for (let n = 1; n <= model.getLineCount(); n++) {
        const t = model.getLineContent(n).trim();
        // 行全体が画像の場合だけ表示する。文の途中にある画像は文の一部のため対象外とする。
        const m = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(t);
        if (!m) continue;
        const src = m[2];
        if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^file:/i.test(src)) continue;
        want.push({ line: n, alt: m[1], src });
    }

    editor.changeViewZones((acc) => {
        for (const z of zones) acc.removeZone(z);
        zones = [];
        for (const w of want) {
            const box = document.createElement('div');
            box.className = 'zoneimg';
            const img = document.createElement('img');
            img.alt = w.alt;
            // 読み込めない画像は、貼り間違いが分かるようにパスを表示する。表示画面と同じ `showPicture` を使い、
            // 表示画面で表示できる画像を、コードの画面でも表示する。
            if (/^file:/i.test(w.src)) img.src = w.src;
            else showPicture(img, absPath(w.src, dir), () => {
                box.classList.add('bad');
                box.textContent = 'この画像は読めません: ' + w.src;
            });
            box.append(img);
            zones.push(acc.addZone({
                afterLineNumber: w.line,
                heightInPx: 128,
                domNode: box,
            }));
        }
    });
}

/// 入力中は画像の行を数え直さず、入力が止まってから数え直す。1文字ごとに全行を確認すると処理が重いため。
function zonesSoon() {
    clearTimeout(zoneTimer);
    zoneTimer = setTimeout(drawZones, 350);
}

// 表示画面での入力

/// 表示画面の入力を Markdown に書き戻すタイマー。表示画面は `contenteditable` で、直接入力できる。
/// Markdown に戻せないブロックは、入力が失われないように編集できない状態にする。
let readTimer = null;
/// 書き戻している間は、表示画面を描き直さない。保存に伴う描き直しで、入力中の内容が消えるのを防ぐためである。
let syncing = false;

/// 表示画面の内容がどのノートのものかを、`data-of` に記録する。ほかの理由で文字が変わったら、記録を消す。
/// 書き戻しの前に確認し、前のノートの内容を、開いているノートへ保存しないようにする。
function readDrawn(path) { el('read').dataset.of = path; }
function readStale() { delete el('read').dataset.of; }
function readCurrent() { return !!state.open && el('read').dataset.of === state.open.path; }

/// 利用者の入力を受け取る。表示画面の全体が1つの入力欄のため、`input` のイベントは1か所で受け取る。
el('read').addEventListener('input', () => { readChanged(); tableBar(); });
document.addEventListener('selectionchange', () => {
    if (view !== 'write' && state.open) tableBar();
});
el('read').addEventListener('blur', () => { clearTimeout(readTimer); syncRead(true); }, true);

/// 表示画面からコピーするときに、コードブロックの中を元の文字に戻す（依頼 669）。
/// Monaco の色付けで、空白が U+00A0 に、タブが空白4つに変わっており、コードが動かないためである。
el('read').addEventListener('copy', (e) => {
    if (!e.clipboardData) return;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const base = sel.getRangeAt(0).cloneRange();
    if (!el('read').contains(base.commonAncestorContainer)) return;
    const pres = [...el('read').querySelectorAll('pre')].filter((p) => base.intersectsNode(p));
    if (!pres.length) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', copySel(sel, base, pres));
    e.clipboardData.setData('text/html', copySelHtml(base));
});

/// 選択範囲の文字を、画面の表示と同じ改行を付けて返す。
/// `Range.toString()` は `<br>` を改行にせず、コードブロックが1行になるため使わない。
function selText(sel, range) {
    sel.removeAllRanges();
    sel.addRange(range);
    return sel.toString();
}

/// コピーする文字を返す。コードブロックの部分は、画面の文字ではなく元の文字に差し替える。
function copySel(sel, base, pres) {
    let text = sel.toString();
    let at = 0;
    for (const pre of pres) {
        const all = document.createRange();
        all.selectNodeContents(pre);
        const part = base.cloneRange();
        if (part.compareBoundaryPoints(Range.START_TO_START, all) < 0) {
            part.setStart(all.startContainer, all.startOffset);
        }
        if (part.compareBoundaryPoints(Range.END_TO_END, all) > 0) {
            part.setEnd(all.endContainer, all.endOffset);
        }
        // コードブロック全体を選択した場合だけ、元の文字に戻す。一部だけの場合は、
        // 画面の文字と元の文字の位置を対応付けられないため、U+00A0 だけを空白に戻す。
        const whole = part.compareBoundaryPoints(Range.START_TO_START, all) === 0
            && part.compareBoundaryPoints(Range.END_TO_END, all) === 0;
        const screen = selText(sel, part);
        if (!screen) continue;
        const hit = text.indexOf(screen, at);
        if (hit < 0) continue;
        const real = whole ? codeOf(pre) : screen.replace(/\u00a0/g, ' ');
        text = text.slice(0, hit) + real + text.slice(hit + screen.length);
        at = hit + real.length;
    }
    // 選択範囲を、コピーする前の状態に戻す。
    sel.removeAllRanges();
    sel.addRange(base);
    return text;
}

/// コピーする HTML を返す。貼り付け先でも読みやすいように、コードの色は残す。
/// 画面用の「コピー」ボタン（`.cp`）は、文字として貼り付けられるため取り除く。
function copySelHtml(range) {
    const box = document.createElement('div');
    box.append(range.cloneContents());
    for (const b of box.querySelectorAll('.cp')) b.remove();
    return box.innerHTML;
}

/// ほかのアプリの HTML を、amber が扱えるタグに整えてから貼り付ける（依頼 421）。
/// 整えずに入れると、`inlineToMd` が知らないタグの内容が、保存したときに失われるためである。
el('read').addEventListener('paste', (e) => {
    if (!e.clipboardData) return;
    // クリップボードの中身が画像だけの場合に限り、画像として貼り付ける（依頼 616）。
    // Excel は表と一緒に画像も入れるため、画像を優先すると表が画像になる。
    if ([...e.clipboardData.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'))
        && justAPicture(e.clipboardData)) return;
    e.preventDefault();
    // 範囲を選択して貼り付ける場合は、先に選択した範囲を削除する（依頼 770・Backspace と同じ削除のしかた）。
    cutSpan(el('read'));
    // コードブロックの中へ貼るときは、行頭をそのままにする（依頼 673）。
    // Python のように、インデントで意味が決まる言語があるためである。
    const intoCode = inCode();
    const html = e.clipboardData.getData('text/html');
    const clean = html && html.trim() ? noNbsp(webClean(html, clipBase(html))) : null;
    // セルが1つだけの表は、文字だけを入れる（依頼 616）。
    // Excel はセルを1つコピーしても `<table>` で渡し、文の途中に表が入るためである。
    const one = oneCell(clean);
    if (one !== null) {
        document.execCommand('insertText', false, one);
        readChanged();
        return;
    }
    // 表のセルでは、改行を空白にして文字だけを入れる。箇条書きの項目では、改行ごとに項目を増やす。
    // ブロックのまま入れると、セルでは箇条書きが消え、項目では箇条書きが入れ子になるためである。
    {
        const plain = noHead(intoCode, (e.clipboardData.getData('text/plain')
            || (clean ? [...clean.children].map((n) => n.textContent).join('\n') : '')));
        const line = lineAt(el('read'));
        if (line && line.closest('td, th')) {
            document.execCommand('insertText', false, plain.replace(/\s*\n\s*/g, ' ').trim());
            return;
        }
        if (line && line.tagName === 'LI') {
            pasteLines(el('read'), plain.split('\n'));
            readChanged();
            return;
        }
    }
    // 表示画面には、`##` などの記号が文字として表示されないように、Markdown ではなく HTML の形で入れる。
    if (clean && edges(clean.textContent)) {
        // 見出しの途中に貼り付ける場合は、後ろの文字を段落に分けてから入れる（依頼 780）。
        headTail(el('read'));
        document.execCommand('insertHTML', false, clean.innerHTML);
        // 貼り付けたコードブロックに、元の文字（`data-md`）を持たせる。
        // 無い場合は `paperToMd` が何も書き戻さず、ノートが保存されなくなるためである。
        for (const n of el('read').querySelectorAll('pre')) {
            if (n.dataset.md === undefined) n.dataset.md = blockToMd(n);
        }
        armRead();
        readChanged();
        return;
    }
    document.execCommand('insertText', false,
        noHead(intoCode, e.clipboardData.getData('text/plain')));
});

/// caret がコードブロックの中にあるかを返す（依頼 673）。
/// `lineAt` は `pre` と `code` を行として数えないため、判定に使えない。
function inCode() {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    return !!(n && el('read').contains(n) && n.closest('pre'));
}

/// 貼り付ける文字の U+00A0 を空白に変え、コードブロックの外では行頭の空白も削除する（依頼 673）。
/// 行頭の空白を残すと、Chromium が U+00A0 に置き換え、ファイルに残るためである。
function noHead(intoCode, text) {
    const flat = text.replace(/\u00a0/g, ' ');
    return intoCode ? flat : flat.replace(/^[ \t]+/gm, '');
}

/// ほかのアプリの HTML にある改行しない空白（U+00A0）を、通常の空白に変換する（依頼 669）。
/// 画面では区別できないが、残すと、コピーしたコードが動かず、検索でも一致しないためである。
function noNbsp(box) {
    if (!box) return box;
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
        if (n.data.includes('\u00a0')) n.data = n.data.replace(/\u00a0/g, ' ');
    }
    return box;
}

/// セルが1つだけの表なら、セルの文字を返す。違う場合は `null` を返す（依頼 616）。
function oneCell(clean) {
    if (!clean) return null;
    const kids = [...clean.children];
    if (kids.length !== 1 || kids[0].tagName !== 'TABLE') return null;
    const cells = kids[0].querySelectorAll('td, th');
    if (cells.length !== 1) return null;
    return cells[0].textContent.replace(/\s*\n\s*/g, ' ').trim();
}

/// 貼り付けられた内容を、コードの画面に入れる Markdown の文字に変換する。
/// 書式だけの空の HTML を渡すブラウザがあるため、変換した結果が短すぎる場合は `text/plain` を使う。
function clipText(data) {
    const plain = data.getData('text/plain');
    const html = data.getData('text/html');
    if (!html || !html.trim()) return plain;
    // セルが1つだけの表は、Markdown の表にせず、文字だけを入れる（依頼 616）。
    const one = oneCell(webClean(html, clipBase(html)));
    if (one !== null) return one;
    let md = '';
    try {
        md = webToMd(html, clipBase(html));
    } catch { /* 変換できない HTML の場合は、`text/plain` の文字を貼り付ける */ }
    return md && md.length >= plain.trim().length / 2 ? md : plain;
}

/// コピー元のページの URL を返す。Chrome と Safari が `text/html` の先頭に書き込んだ URL を読み取る。
/// URL が無い場合は空の文字を返し、リンクは相対パスのままにする。
function clipBase(html) {
    return /<html[^>]*\ssourceurl=["']([^"']+)["']/i.exec(html)?.[1]
        || /<!--\s*sourceURL:\s*(\S+?)\s*-->/i.exec(html)?.[1]
        || '';
}

/// Enter キーで `<p>` を作り、太字などの書式を `style` 属性ではなくタグで付けるように設定する。
/// `style` 属性の書式は、Markdown に戻すときに失われるためである。
try {
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, false);
} catch { /* 古い API のため、実行を拒否されても入力はできる */ }
