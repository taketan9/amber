'use strict';
// エディタとタブ：Monaco のエディタ・タブ・タイトル・vim・表示画面の入力とコピーと貼り付け。

// 中身（右）

let editor = null;
let saveTimer = null;
/// 読み込み中は、変更を変更として扱わない。
let loading = false;

/// いま IME の変換の途中か。**確定するまで、画面を変更しない。**
///
/// `input` は変換の一字ごとに発生するので、`readChanged` の 700ms の待ち時間が**変換の
/// 途中で終わることがある**。そこで書き戻すと、未確定の文字が保存されるため。同期先に
/// 「あいう」が送られ、次に「愛」が送られる。履歴に確定前の内容が残り、マージする側
/// には「相手が二度書いた」ように見える。
///
/// 表示画面の作り直しも同じである。`syncRead` は表示画面の要素そのものに `contentEditable` を設定し直す
/// （`armPaper`）。変換中にその要素の属性を変更すると、変換が中断されるおそれがある。
let composing = false;
/// 変換中に要求された表示画面の作り直しを、確定するまで保留する。
let drawAfter = false;

function makeEditor() {
    return new Promise((resolve) => {
        // **絶対パスで渡す。**
        //
        // 相対パスのままだと、Monaco が worker のために組み立てるパスが
        // `file:///vendor/monaco/…`（ファイルシステムのルートから）になり、
        // 読み込みに失敗するため。失敗してもメインスレッドで代わりに動くので
        // 画面では気づけないが、長いノートでデスクトップ版が固まる。この失敗は `console-message` を
        // 端末へ出力しないと確認できない。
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
            // **Monaco の中でも同じショートカットを登録する。** エディタが先に受け取って
            // `document` まで渡らないキーの組み合わせがあり、登録しないと
            // エディタの中でだけショートカットが動作しないため。
            const KM = monaco.KeyMod;
            const KC = monaco.KeyCode;
            editor.addCommand(KM.CtrlCmd | KC.KeyE, () => toggleRead());
            editor.addCommand(KM.CtrlCmd | KC.KeyP, () => toggleSplit());
            editor.addCommand(KC.F12, () => setZen(!zen));

            // **変換の途中かどうかを、エディタからも受け取る。** 表示画面では
            // `compositionstart` を受け取れるが、Monaco は内部で
            // 変換を扱うので、Monaco のイベントを使わないと分からないため。
            // **コード画面に貼るときも、HTML は Markdown に**（依頼 421）。
            //
            // 画面によって貼り付けの結果が異なる状態を作らない。ブラウザで
            // コピーした人は、どちらの画面に貼り付けても同じ内容が入ると考えるため。
            // Monaco の `onDidPaste` は貼り付けたあとに発生するので間に合わない。
            // そのため、ブラウザの `paste` を先に受け取って、amber が入力する。
            el('ed').addEventListener('paste', (e) => {
                if (!e.clipboardData) return;
                const md = clipText(e.clipboardData);
                if (md === e.clipboardData.getData('text/plain')) return;   // 変換するものが無い
                e.preventDefault();
                e.stopPropagation();
                put(md);
            }, true);
            editor.onDidCompositionStart?.(() => { composing = true; });
            editor.onDidCompositionEnd?.(() => { composing = false; });

            editor.onDidChangeModelContent(() => {
                // **読み込みの `setValue` も変更として通知される。** 除外しないと、
                // 開いただけで自動保存が実行され、編集していないノートの更新時刻が
                // 変わるため。同期しているフォルダでは、何もしていないのに
                // 相手側に「相手が編集した」と見える。
                if (loading || !state.open) return;
                // 入力したので、表示画面は最新の内容ではない（作り直すまで）。
                readStale();
                state.dirty = true;
                el('state').textContent = '書きかけ';
                drawSaveNow();
                drawStrip();
                clearTimeout(saveTimer);
                // **待ち時間が変換中に終わった場合は、さらに待つ。** Monaco も変換の一字ごとに
                // この処理を呼ぶので、待ち時間が変換の途中で終わることがある。そこで
                // 保存すると、未確定の文字がファイルに保存されるため（表示画面と同じ理由）。
                saveTimer = setTimeout(function again() {
                    if (composing) { saveTimer = setTimeout(again, 900); return; }
                    // 自動保存を無効にしているときは、「保存」を押下するまで書き込まない（依頼 512）。
                    if (autoSave) save();
                }, 900);
                readSoon();
                drawCount();
                zonesSoon();
                if (tocOn) clearTimeout(tocTimer), tocTimer = setTimeout(drawToc, 400);
            });
            // 設定で vim モードが有効なら、vim モードで始める。**エディタを作成した直後に設定する。** 後から
            // 設定すると、最初のノートだけ vim モードにならないため。
            if (fontStep) setFont(fontStep, true);
            if (vimOn) setVim(true);
            resolve();
        });
    });
}

// タブ

/// 開いているノートのタブの一覧。**iPhone 版と同じ形**（`Desk.Tab`）で、一つのノートの
/// 状態をまとめて保存しておく入れ物である。
///
/// **エディタは一つのままにする。** iPhone 版は画面をタブごとに持てるが、Monaco を
/// ノートの数だけ作成すると負荷が大きいため。タブを切り替えるときに本文と caret とスクロール位置を
/// 保存・復元すれば、同じ動作になる。
///
/// **単発で開いたファイル（`state.guest`）はタブに入れない。** そのファイルは amber のフォルダの
/// 外にあり、閉じれば元のタブへ戻るものである。タブに並べると、閉じたあとに
/// フォルダの外のノートがタブに残るため。
let tabs = [];
let showing = null;

/// タブ一つ分の状態を保存する。**ここに挙げたものは、タブごとに別々に持つ。**
/// 画面（表示／コード）はウィンドウ全体の設定なので、含めない。タブごとに
/// 変わると、切り替えるたびに画面の種類が変わるため。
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

/// 保存しておいたタブの状態を復元する。**ファイルから読み直さない。** タブに戻ったときに
/// ファイルから読み直すと、入力途中の文字が消えるため（タブがある意味が無くなる）。
function restoreTab(t) {
    const k = t.keep;
    if (!k) return false;
    // **保存しておいたノートの情報は、保存した時点のものである。** そのあいだに場所が変わって
    // いることがある（共有に入れる・外す・フォルダへ移す）ので、いまの一覧に
    // 同じパスのノートがあれば、そちらを使う。パスは `afterRename` が
    // 付け替えるが、`rel` や `book` はここでしか更新されないため。
    // 一覧に無いノート（amber の外から開いたファイル）は、保存しておいた情報をそのまま使う。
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

/// タブのバー（`#strip`）を描く。**タブが一つのときは表示しない。** 通常の画面を、タブのために
/// 一段分狭くしないため（iPhone 版も同じ）。
/// 次の変数は、最後に描いたタブのバーの状態である。**同じなら描き直さない。** 入力するたびにバーを作り
/// 直すと、スクロール位置が毎回先頭へ戻るため。
let stripWas = null;

function drawStrip() {
    const box = el('strip');
    const wrap = el('stripwrap');
    const was = wrap.hidden;
    wrap.hidden = state.guest || tabs.length < 2;
    // タブのバーの表示と非表示が切り替わると、下の画面の高さが変わる。Monaco はそれを検知
    // しないので、大きさを測り直させる（列を畳むキーと同じ扱い）。
    if (was !== wrap.hidden && editor) setTimeout(() => editor.layout(), 0);
    if (wrap.hidden) { box.innerHTML = ''; stripWas = null; return; }
    // **いま表示しているタブは、保存しておいた状態を使わない。** `keep` に書き込まれる
    // のはタブから離れるときなので、表示している間は古い。そのため、未保存を示す点が
    // 表示されず、タイトルを修正してもタブの名前が変わらない。現在の状態のほうを使う。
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
        // **タブを開くのはボタンを離したとき**とする（依頼 625）。押した時点で開くと、タブのバーをドラッグして
        // スクロールしようとしただけでそのタブが開くため。ドラッグしたあとの click は `stripEnds` の処理が取り消す。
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

/// タブの表示名を返す。**タブと一覧で同じ名前にする。** タブで「議事録」と表示されているものが、
/// 一覧で別の名前になっていると、どれがどれか分からないため。
function tabName(t) {
    const here = t.path === showing;
    const row = state.notes.find((x) => x.path === t.path);
    const name = (here && state.open && state.open.title)
        || (t.keep && t.keep.open && t.keep.open.title)
        || (row && row.title) || baseOf(t.path);
    return name || '（タイトルなし）';
}

/// 開いているノートの一覧を表示する（依頼 627）。選択するとそのタブへ移る。**入力すれば絞り込める**
/// （5 件を超えるとダイアログが入力欄を表示する）。何十枚の中から探すには、名前を入力するほうが早いため。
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
    // **ホイールで横にスクロールする。** 通常のマウスのホイールは縦にしか回らないため。トラックパッドの
    // 横方向の操作（`deltaX`）はそのまま横にスクロールするので、縦方向の回転だけを横方向のスクロールに変換する。
    box.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        if (box.scrollWidth <= box.clientWidth) return;
        e.preventDefault();
        box.scrollLeft += e.deltaY;
    }, { passive: false });
    box.addEventListener('scroll', stripEnds);
    window.addEventListener('resize', stripEnds);
    // 両端の ‹ › は、**表示されている幅の八割ずつ**スクロールする。1 枚ずつだと 50 枚の端まで遠いため。
    const page = (dir) => box.scrollBy({ left: dir * box.clientWidth * 0.8, behavior: 'smooth' });
    el('stripleft').onclick = () => page(-1);
    el('stripall').onclick = () => cmdTabList();
    el('stripright').onclick = () => page(1);
    // **ドラッグでスクロールする**（スマートフォンのフリックと同じ操作）。押下しただけならタブを開く。
    // 5px 動いてからドラッグとして扱う。ドラッグしたあとのボタンの離しではタブを開かない。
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

/// **タブの数の上限**（依頼 556・799）。上限の値と、閉じるタブの決め方は core の `tabtrim` が持つ。
/// iPhone 版も同じ `tabtrim` を呼ぶため、上限の値をこのファイルに書かない。
///
/// **この値はタブの数の上限であり、タブを整理する機能ではない。** 通常の整理は「このノート以外を
/// すべて閉じる」で行う。上限が働くのは、整理を忘れて何百件も見て回った場合だけである。

/// 最後に表示した順を記録するための番号。**タブの並び順は「古さ」ではない。**
/// 新しいタブはいまのタブのすぐ右に入るので、左にあるものが古いとは限らないため。
let tabTick = 0;
function markSeen() {
    const t = tabs.find((x) => x.path === showing);
    if (t) t.seen = ++tabTick;
}

/// 上限を超えた分だけ、**古いものから**閉じる。どのタブを閉じるかは core の `tabtrim` が決める。
///
/// いま表示しているタブと、未保存の内容があるタブは閉じない。入力途中のタブを
/// 利用者に知らせずに閉じるよりは、上限を超えたままのほうがよいため。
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
    // **閉じたことを必ず表示する。** 押下していないのにタブが減ると、利用者には
    // 「勝手に閉じた」としか見えないため。
    if (gone) say('タブが ' + r.max + ' 枚を超えたので、古いものを ' + gone + ' 枚閉じました');
}

/// タブを閉じる。**未保存の内容を破棄しない。**
///
/// このデスクトップ版は入力すると自動で保存されるので、閉じる前に一度保存してから閉じる。
/// 確認は表示しない（確認を表示するのは、このデスクトップ版の作りに合っていないため）。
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
    // **左隣のタブへ移る。** 利用者はそのタブから来たため。端まで移ると、利用者が元の場所を見失う。
    const next = tabs[Math.min(Math.max(0, at - 1), tabs.length - 1)];
    await openNote(next.path, { keep: true });
}

/// 表示していないタブの未保存の内容を、ファイルへ保存する。**タブを開き直さずに保存する。**
/// 閉じるためだけに画面を作り直すと処理が重く、caret の位置も変わるため。
async function saveTab(t) {
    const k = t.keep;
    if (!k) return;
    try {
        await ask('write', { path: t.path, text: k.head + k.body, stamp: k.stamp });
    } catch { /* 保存できなくても、閉じる処理は止めない（ファイルには前の内容が残っている） */ }
}

/// **削除されたノートのタブを除く**（依頼 612）。
///
/// **ノートを削除する方法は四つある。** ⋯ の「ゴミ箱へ入れる」、まとめて選択して削除、
/// フォルダごと削除、同期で相手側の削除が反映されたとき、である。削除のたびにタブを処理すると
/// **四か所に同じ一行を追加する形**になり、どこかで追加を忘れやすいため、
/// 一覧を読み直したあとの `reload` で一度だけ確認する。
///
/// **保存せずに除く。** `closeTab` は未保存の内容をファイルへ書き込むので、
/// **削除したはずのノートが書き戻されて再び作成される**ため。
///
/// **一覧に無いことは、削除されたことを意味しない。** 外付けのディスクを外した場合や、ネットワークの
/// 保存ディレクトリが一時的に切断された場合も一覧からは消える。そのタブを閉じると、
/// 再接続したときにタブが空になっている。**読めなかった保存ディレクトリの下のタブは
/// 除かない。** 単発で開いているファイル（`guest`）も、一覧の対象外なので除かない。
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
    // **表示の履歴からも除く。** `trail` は作り直さずに要素を除き、除いた分だけ `trailAt` を
    // 前へずらす（`trail` を作り直すと、同じ配列を参照している `trailAt` がずれるため）。
    for (let i = trail.length - 1; i >= 0; i -= 1) {
        if (!lost.has(trail[i])) continue;
        trail.splice(i, 1);
        if (i <= trailAt) trailAt -= 1;
    }
    for (const p of lost) delete incomings[p];
    rememberTabs();
    if (!lost.has(showing)) { drawStrip(); return; }
    // 表示していたタブが除かれた場合は、**左隣のタブへ移る。** 利用者はそのタブから来たため。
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

/// 左の列と一覧の幅をドラッグで変更するための設定（依頼 596）。
///
/// **幅はウィンドウの大きさと同じ方法で保存する**（`remember`）。次に起動したとき、
/// 前と同じ幅で表示するため。**狭すぎる幅と広すぎる幅には制限をかける。** 一覧が 140px を下回ると
/// タイトルが一文字も読めず、画面の半分を超えるとノートの表示幅が狭くなるため。
const GRAB = {
    rail: { el: 'rail', least: 120, most: 420, key: 'railWidth' },
    list: { el: 'list', least: 160, most: 640, key: 'listWidth' },
};

function setPaneWidth(which, px) {
    const g = GRAB[which];
    if (!g) return;
    // **画面の半分は超えさせない。** デスクトップ版のウィンドウを細くしたときに、左の列と一覧で埋まって
    // ノートが見えなくなり、ドラッグで元に戻せなくなるため。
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
        // **ダブルクリックで元の幅に戻す。** 幅を変えすぎた人が、ドラッグし直さずに戻せるようにするため。
        bar.ondblclick = () => {
            node.style.width = '';
            if (!state.guest) window.amber.remember({ [g.key]: null });
        };
    }
}

/// 開いていたタブを記録する。**次に起動したとき、同じタブの状態に戻す**（iPhone 版と同じ）。
function rememberTabs() {
    if (state.guest) return;
    window.amber.remember({ tabs: tabs.map((t) => t.path) });
}

async function openNote(path, opts) {
    // 表示画面の文字を保存できない状態なら、ほかのノートへ移る前に確認する（PAPER.ja.md 六章の戊）。
    if (state.open && state.open.path !== path && !(await mayLeaveRead())) return;
    // **ノートを開いた場合は、カレンダーを閉じる**（依頼 478）。カレンダーとノートは同じ場所を
    // 使うので、開いたノートがカレンダーの裏に隠れるため。
    calOn = false;
    // 一覧に無いファイル（amber の外から開いたもの）は、`opts.guest` で渡される。
    const note = (opts && opts.guest) || state.notes.find((n) => n.path === path);
    if (!note) return;
    // **先にタブを整える。** どのタブに表示するかを決めてからファイルを読む。
    if (!opts || !opts.guest) {
        const at = tabs.findIndex((t) => t.path === path);
        if (at >= 0) {
            // 既にタブがある場合は、そのタブへ移る。
            if (showing !== path) {
                clearTimeout(readTimer);
                await syncRead(true);
                if (state.dirty) await leaveSave();
                // 離れるノートのファイル名を、タイトルに揃えてから移る（依頼 492・決めごと 2）。
                if (state.open && state.open.path !== path) await settleName(state.open.path);
                stashTab();
                showing = path;
                // **待っているあいだに、タブの一覧が変わっていることがある。**
                // 上の `await`（書き戻し・保存・名前の変更）の最中に `reload` が
                // 実行されると、`dropGoneTabs` がタブの一覧を作り直す。そのため、**先に求めた
                // 番号は、別のタブを指している**（タブが減っていれば何も指さない）。
                // 番号ではなく、パスで取得し直すのはそのためである。
                //
                // 取得し直さないと `tabs[at]` が `undefined` になり、
                // `restoreTab` が「`keep` を読めません」で失敗して、**ノートが
                // 開かないまま処理が進む**（共有をやめた直後と、保存ディレクトリを
                // 移した直後に起きる。どちらもノートのパスが変わる操作である）。
                // 失敗するのは開く処理なので、**そのあとの操作はすべて前のノートに
                // 適用される**。
                //
                // **保存しておいた状態があるなら、ファイルから読み直さない。** タブは入力途中の文字を
                // 失わないためのものなので、戻るだけで内容を破棄しては意味が無いため。
                const back = tabs.find((t) => t.path === path);
                if (back && restoreTab(back)) {
                    if (!opts || !opts.walking) trailPush(path);
                    afterTab();
                    return;
                }
                // タブの一覧から消えていたら、タブを追加し直してからファイルを読む。
                // `showing` だけがタブの一覧に無いパスを指していると、次にタブを
                // 操作したときに同じ失敗が起きるため。
                if (!back) tabs.push({ path, keep: null });
            } else if (opts && opts.keep && tabs[at].keep) {
                // 表示中のタブを押下しただけなので、何もしない。
                return;
            }
        } else if (opts && opts.tab && showing) {
            // **新しいタブは、いまのタブのすぐ右へ追加する。** 端に追加すると、表示してきた
            // 順とタブの並びが合わなくなるため。
            clearTimeout(readTimer);
            await syncRead(true);
            if (state.dirty) await leaveSave();
            stashTab();
            tabs.splice(tabs.findIndex((t) => t.path === showing) + 1, 0, { path, keep: null });
            showing = path;
        } else if (showing) {
            // **押したぶんだけ、タブが増える**（依頼 555 で依頼 522 を撤回した）。
            // VS Code のプレビュータブ（一覧から押下しただけのノートは仮のタブで開き、
            // 次を押下すると入れ替わる）は分かりにくいため採らない。表示したノートのタブは残す。
            // 追加する位置は `⌥` を押しながらの押下と同じ「いまのタブのすぐ右」とする。表示してきた順とタブの並びが合うため。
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
    }
    // 履歴を戻る・進む操作の最中は、履歴に追加しない。追加すると、さらに前へ戻れなくなるため。
    if (!opts || !opts.walking) trailPush(path);
    // 開く前に、未保存の内容を保存する。**表示画面で入力した内容は、まだ Markdown になっていない。**
    // DOM に入力した内容が `syncRead` を通るまで、エディタは前の内容のままである。
    // 先に書き戻さないと、最後の数百ミリ秒分の入力が通知なく消えるため。
    clearTimeout(readTimer);
    await syncRead(true);
    if (state.dirty) await leaveSave();
    // 離れるノートのファイル名を、タイトルに揃えてから開く（依頼 492・決めごと 2）。
    if (state.open && state.open.path !== path && !(opts && opts.guest)) await settleName(state.open.path);
    if (!editor) await makeEditor();
    let r;
    try {
        r = await ask('read', { path });
    } catch (e) {
        say('開けません: ' + why(e));
        return;
    }
    // **front matter はエディタに表示しない。** タイトルもタグも作成日も、上部のバーに
    // 表示されているため。同じ情報を二度表示するうえ、`---` で始まる四行は書き始めの
    // 妨げになる。**どこで分けるかは core が決める**（`note::front`）。
    // 保存では必ず front matter を書き戻す。書き戻さないと、タイトルもタグも消えるため。
    let head = '';
    let body = r.text || '';
    try {
        const cut = await ask('split', { text: body });
        head = cut.head || '';
        body = cut.body || '';
    } catch {
        // 分けられない場合は、そのまま全部表示する。**隠して失うより、表示して残すため。**
        head = '';
    }
    // 別のノートを開いたら、元に戻す履歴は破棄する。別のノートの内容をこのノートへ
    // 戻せると、一度の操作の誤りで二つのノートが同時に壊れるため。
    if (!state.open || state.open.path !== path) {
        forgetSteps();
        // 前のノートの内容を画面に残さない。「コード」の画面では表示画面を作り直さない
        // ので、残すと次の書き戻しがその内容を今のノートへ書き込むため（`readDrawn`）。
        el('read').replaceChildren();
    }
    // 同じノートを開き直すときも、表示画面は最新の内容ではない（エディタは
    // このあとファイルの内容に置き換わる。作り直せばラベルは付け直される）。
    readStale();
    state.open = note;
    state.stamp = r.stamp || null;
    state.head = head;
    state.dirty = false;
    loading = true;
    editor.setValue(body);
    // **コード画面の色を、拡張子に合わせる**（依頼 668）。`.py` は Python、
    // `.json` は JSON として色が付く。表に無い拡張子は色を付けない。
    // Markdown のノートはこれまでどおり `markdown` とする。
    try {
        monaco.editor.setModelLanguage(editor.getModel(), langOf(note.path));
    } catch { /* 色が付かなくても編集はできる */ }
    loading = false;
    lastSaved = body;
    // 履歴に渡すのは「保存する前の内容」で、開いた時点の内容である。
    state.was = head + body;
    // **マージの基準にする内容（同期先と分かれる前の内容）は、`state.was` とは別に持つ。**
    // `state.was` は履歴のための「保存する前の内容」で、保存のたびに
    // 変わる。それを基準に使うと、自動保存が一度でも実行されたあとは
    // 「こちらは何も変更していない」ことになり、**相手側の内容で全体が上書き**
    // されて、追加した行が消えるため。
    // この値を更新するのは、**ファイルの内容と一致したことを確認した時点**だけとする。
    state.base = head + body;
    loadIncoming();
    el('state').textContent = when(note.updated)
        + ((note.tags || []).length ? '  ' + note.tags.map((t) => '#' + t).join(' ') : '');
    afterTab();
}

/// ノートを1つ表示したあとに、画面の各部分を更新する。**ノートを読み込んだときも、
/// タブに戻ったときも、同じ処理の組**を通す。
/// 二か所に同じ処理を並べると、片方にだけ描き直しの処理が追加されるおそれがあるため。
function afterTab() {
    // **ロックの状態はここで確認する**（依頼 629）。
    // 一覧からノートを開く処理と、タブへ戻る処理の両方がここを通るため。
    // タブへ戻る処理は途中で戻るので、開く処理の側に書くと、
    // 「今だけ編集する」の状態が別のノートへ持ち越されるため。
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

/// 上部のバーにノートのタイトルを表示する。**開いたときだけでなく、保存のたびに書き直す。**
///
/// core はタイトルを1行目から決める（`note::title`）ので、新しいノートは1行目を
/// 入力した時点でタイトルを持つ。一覧の2列目と上部のバーで、同じノートの名前が
/// 食い違って表示されないようにするため。
function drawTitle() {
    // 利用者がタイトルを編集している最中は書き換えない。入力中の文字が消えるため。
    if (document.activeElement === el('title')) return;
    el('title').textContent = (state.open && state.open.title) || '（タイトルなし）';
}

// 上部のバーのタイトルを編集する

/// 利用者は上部のバーのタイトルを押下して編集できる。**書き換えるのは front matter の `title:` だけ。**
///
/// タイトルの決め方は core が決めている（`title:` → 最初の見出し → 本文の
/// 1行目 → ファイル名）。そのうち**書き換えるのは `title:` の欄だけ**に
/// する。見出しからタイトルが決まっていたノートでは、見出しはそのまま残り、`title:` が追加される。
///
/// **本文は変更しない。** 「タイトルを直す」を押下した利用者が期待しているのはタイトルが
/// 変わることで、1行目の見出しが書き換わることではないため。その結果、
/// タイトルと見出しが食い違うことがあるので、**一覧も上部のバーも同じ core の結果**を表示する
/// （どちらかが独自に「1行目がタイトル」と決めない。`freshenRow` と同じ理由）。
///
/// 空にした場合は `title:` を**削除する**。core は元の決め方（見出し・本文の1行目）に戻る。
/// 「タイトルを消す」ではなく「`title:` を付けるのをやめる」という扱いである。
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

/// 編集したタイトルを保存する。**空白だけの場合は `title:` を付けない。**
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
        // **front matter の組み立ては core が行う。** ここで `---` を書き足すと、
        // front matter の形を決める処理が二か所になるため。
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
        // **タイトルの欄からフォーカスが外れた時点で、ファイル名もタイトルに合わせる**（依頼 492・決めごと 1）。
        if (state.open) await settleName(state.open.path);
    } catch (e) {
        say('タイトルを変更できません: ' + why(e));
        drawTitle();
    }
}

el('title').onclick = () => { if (state.open && el('title').contentEditable !== 'plaintext-only') renameTitle(); };
el('title').onkeydown = (e) => {
    if (isEnter(e)) { e.preventDefault(); el('title').blur(); return; }
    // **編集を取り消した場合は、何も変更しない。** 入力途中の文字を破棄して元のタイトルに戻す。
    if (e.code === 'Escape') { e.preventDefault(); titleDone(false); el('title').blur(); }
};
el('title').onblur = () => {
    if (el('title').contentEditable === 'plaintext-only') titleDone(true);
};

// vim

/// **初期設定では vim モードはオフで、普通のテキストエディタとして動く。** 使いたい利用者だけがオンにする。
/// vim モードを知らない利用者には、`i` を押すまで1文字も入力できない画面が
/// 壊れているように見えるため。
///
/// 実装には `monaco-vim`（CodeMirror の vim を移植したもの）を使う。独自に
/// 書くと、`ci"` や `.` のような、vim では動く操作が動かない不足が必ず出るため。
let vimOn = false;
let vimMode = null;
let VimLib = null;

/// `monaco-vim` を読み込む。UMD の AMD 用の分岐が `monaco-editor/esm/…/editor.api`
/// を要求するので、**読み込み済みの `monaco` を返す代わりのモジュール**を先に定義しておく。
function loadVim() {
    if (VimLib) return Promise.resolve(VimLib);
    return new Promise((resolve, reject) => {
        try {
            define('monaco-editor/esm/vs/editor/editor.api', [], () => monaco);
        } catch {
            // 2回目の呼び出しでは既に定義済みのため例外になる。**これは失敗ではない。**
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
        // 読み込めない場合は、vim モードをオフのままにする。**vim モードを使えなくても、ノートの編集はできるようにするため。**
        vimOn = false;
        document.body.classList.remove('vim');
        drawMarks();
        say('vim を読めません: ' + why(e));
    }
}

// 編集画面の画像

/// `![](attachments/…)` の行の下に、その画像を小さく表示する。
///
/// **行の文字は消さない。** ファイルは Markdown のままで、行もそのまま残す。
/// 文字を消して画像に置き換えると、パスを1文字変えたいときに直す方法が無くなるため。
/// Monaco の `view zone` は行と行のあいだに空きを作る機能で、そこへ画像を置く。
///
/// 利用者が画像を貼り付けた直後に、意図した画像が入ったかを確認できるようにするため。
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
            // **読み込めない画像は、何も表示せずに空欄にしない。** 利用者が貼り間違いに気づけるように、
            // 読み込めなかった画像のパスを表示する。ただし、**読み込む手段をすべて試してから**表示する。
            // 表示画面と同じ `showPicture`（`fileBytes` による読み込みを含む）を使うのは、
            // 表示画面では表示できる画像を、コード画面でも表示するため。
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

// 表示画面で書く

/// **表示画面は、参照するだけの画面ではない。**
///
/// 利用者が入力欄を開く操作を挟まずに、テキストエディタと同じく caret を置いて
/// 入力できる。Markdown の記号は表示しないまま、下の書式のボタンの列（太字・斜体など）が使える。
///
/// 仕組みは次の3つである:
///
///   * 表示画面全体を `contenteditable` にする。入力した内容は DOM に反映される
///   * 入力が止まったら **DOM を Markdown に戻して**、通常の保存処理を通す
///   * **Markdown に戻せないブロックは、編集できないようにする**。図と画像は（`richBlock`）
///     `contenteditable="false"` にして、押下したら編集画面へ切り替える。
///     入力できるのに保存されない状態が**いちばん悪い**ため
///
/// Markdown に戻せるのは `to_html` が出力するタグだけである。タグの種類は amber が決めているので、
/// 逆変換も数十行で済む。**外部の HTML はそのまま入らない**（貼り付けは
/// Markdown の文字に変換してから入れる）。
let readTimer = null;
/// 書き戻している間は、描き直しを止める。自分の保存処理で、編集中の内容を消さないため。
let syncing = false;

/// **表示画面に組み立てた内容が、どのノートの文字か**を記録する。
///
/// `drawRead` が描いたときにラベル（`data-of`）を付け、**それ以外の理由で文字が変わったら
/// 外す**。たとえば、別のノートを開いたとき、「コード」の画面で入力したときである。
/// 書き戻し（`syncRead`）は、ラベルがいま開いているノートを指しているときだけ
/// 実行する。
///
/// このラベルが無いと、表示画面は「表示中の文字は、いま開いているノートの文字」と
/// みなしたまま書き戻す。「コード」の画面ではノートを切り替えても表示画面を組み直さない
/// ので、表示画面は**前のノートの文字のまま**になる。次に別のノートへ切り替えた時点で、
/// その文字が今のノートへ書き込まれ、front matter だけが元のまま**本文が別のノート**になる。
/// 同じ理由で、「コード」の画面で入力した行が、ノートを切り替えた時点で
/// **表示画面を描いたときの文字へ戻される**。
function readDrawn(path) { el('read').dataset.of = path; }
function readStale() { delete el('read').dataset.of; }
function readCurrent() { return !!state.open && el('read').dataset.of === state.open.path; }

/// 入力された内容を取得する。**表示画面全体が入力欄なので、`input` イベント1つで足りる。**
el('read').addEventListener('input', () => { readChanged(); tableBar(); });
document.addEventListener('selectionchange', () => {
    if (view !== 'write' && state.open) tableBar();
});
el('read').addEventListener('blur', () => { clearTimeout(readTimer); syncRead(true); }, true);

/// 表示画面からコピーするとき、**コードブロックの中を元の文字に戻す**（依頼 669）。
///
/// 表示画面のコードブロックは Monaco が色を付けたあとの状態で、**空白が U+00A0、タブは
/// 空白4つ**になっている（`codeOf` のコメントと同じ理由）。選択して ⌘C すると
/// その状態のままクリップボードに入るので、貼り付けた先では**コピー元と同じように動かないコード**
/// になる。Python のようにインデントで意味が決まる言語では、タブが空白に
/// 変わるだけで実行できなくなるため。コードブロックの「コピー」ボタンと同じく、
/// 選択してコピーする場合も元の文字を返す。
///
/// **選択範囲がコードブロックに重なっていない場合は、何もしない。** 文章の中の U+00A0 は
/// 書いた人が入れたもので、amber が消してよいものではないため。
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

/// 選択範囲が、**画面の上でどういう文字として読めるか**を返す。
///
/// `Range.toString()` は使わない。`Range.toString()` はテキストノードをつなぐだけで、`<br>` を
/// 改行にしないため。コードブロックの中は Monaco が `<br>` で行を分けているので、
/// **コードブロック全体が1行につながってしまう**。
/// クリップボードに入るのは `Selection.toString()` の結果なので、範囲を選択し直して読み取る。
function selText(sel, range) {
    sel.removeAllRanges();
    sel.addRange(range);
    return sel.toString();
}

/// コピーする文字を作る。**コードブロックの部分だけ、画面の文字ではなく元の文字に差し替える。**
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
        // **コードブロック全体を選択したときだけ、元の文字に戻す。** 途中から途中までを
        // 選択したときは、画面の文字と元の文字の対応が決められないため、
        // U+00A0 だけを空白に戻し、タブは戻さない。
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
    // **選択し直した範囲を元に戻す。** 戻さないと、コピーしたあとの選択範囲が
    // 最後のコードブロックだけになり、続けて入力するとその部分が消えるため。
    sel.removeAllRanges();
    sel.addRange(base);
    return text;
}

/// コピーする HTML を作る。**色はそのまま残す。** 貼り付け先が書式を読み取る場合、
/// 色が付いているほうが読みやすいため。取り除くのは画面用のボタンだけである
/// （`.cp`。残すと「コピー」という文字として貼り付け先に表示されるため）。
function copySelHtml(range) {
    const box = document.createElement('div');
    box.append(range.cloneContents());
    for (const b of box.querySelectorAll('.cp')) b.remove();
    return box.innerHTML;
}

/// 貼り付けでは**文字だけ**を入れる。ただし、ほかのアプリから来た HTML は
/// **Markdown の文字に変換してから**入れる（依頼 421）。
///
/// HTML をそのまま画面に入れると、`inlineToMd` が知らないタグが混ざり、
/// Markdown に戻したときに消える。貼り付けたはずの内容が保存されないのがいちばん悪いため。
/// 一方で文字だけにすると、**見出しも箇条書きもリンクも失われる**。ブラウザで
/// 選択してコピーした利用者が必要としているのは、まさにその書式であるため。
///
/// そのため、途中に1つ処理を挟む。`webToMd` が HTML を整え、`blockToMd` が Markdown にする。
/// 画像の貼り付けは別の処理で扱う。
el('read').addEventListener('paste', (e) => {
    if (!e.clipboardData) return;
    // **クリップボードの中身が画像だけのときだけ、画像を処理する関数に渡す**（依頼 616）。
    // Excel は表と一緒に画像も入れるので、「画像があれば画像」として扱うと表が画像になるため。
    if ([...e.clipboardData.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'))
        && justAPicture(e.clipboardData)) return;
    e.preventDefault();
    // 範囲を選択して貼り付ける場合は、先に選択した範囲を削除する（依頼 770・Backspace と同じ削除のしかた）。
    cutSpan(el('read'));
    // **コードブロックの中へ貼るときは、行頭をそのままにする**（依頼 673）。行頭の空白を削除しない。
    // Python のインデントには意味があり、削除すると動かないコードになるため。
    const intoCode = inCode();
    const html = e.clipboardData.getData('text/html');
    const clean = html && html.trim() ? noNbsp(webClean(html, clipBase(html))) : null;
    // **セルが1つだけの表は、表として扱わない**（依頼 616・本人「不思議なところで改行する」）。
    // Excel はセルを1つコピーしても `<table>` として渡すので、そのまま入れると
    // 文の途中に表が入り、**そこで行が切れる**ため。文字だけを入れる。
    const one = oneCell(clean);
    if (one !== null) {
        document.execCommand('insertText', false, one);
        readChanged();
        return;
    }
    // **表のセルには文字だけを入れる（改行は空白にする）。箇条書きの項目にも文字だけを入れる（改行ごとに
    // 項目を増やす）。** ブロックのまま入れると、セルでは見出しの文字だけが
    // 混ざって箇条書きが消え、項目では箇条書きが入れ子になるため（本人が決めた）。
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
    // **表示画面には、HTML に変換した形のまま入れる。** Markdown の文字（`## 段取り`）を入れると
    // `##` という文字がそのまま表示されるため。整えたあとのタグは
    // amber が知っているものだけなので、そのまま入れられる。
    if (clean && edges(clean.textContent)) {
        // 見出しの途中に貼り付ける場合は、後ろの文字を段落に分けてから入れる（依頼 780）。
        headTail(el('read'));
        document.execCommand('insertHTML', false, clean.innerHTML);
        // **貼り付けたコードブロックに、元の文字を持たせる。** コードブロックは編集できないブロックで、
        // `paperToMd` は元の文字（`data-md`）が無いと**何も書き戻さない**。
        // 元の文字が無いと、貼り付けた時点から保存が何も通知せずに止まるため。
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
///
/// **`lineAt` では判定できない。** `lineAt` が行として数えるのは
/// `li, p, div, h1〜h6, td, th` だけで、`pre` も `code` も含まないため。
/// コードブロックの中では `null` が返るので「コードブロックの外」と判定され、
/// **コードブロックへ貼り付けたコードのインデントが削除される**ため。
function inCode() {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    return !!(n && el('read').contains(n) && n.closest('pre'));
}

/// **貼り付ける文字から、改行しない空白（U+00A0）と行頭の空白を削除する**（依頼 673）。
///
/// 改行しない空白（U+00A0）は、ほかのアプリが入れたものである（`noNbsp` のコメントを参照）。
///
/// **行頭の空白とタブも削除する**（本人「行頭にタブや空白があっても消していい」）。
/// 削除しないと、Chromium が**行頭の空白を表示するために** U+00A0 に
/// 置き換え、ファイルに U+00A0 が残るため（タブを1つ貼り付けただけでも
/// 1個入る）。Markdown の文章では、行頭の空白は表示するときに詰められる
/// ので、削除しても見た目は変わらない。
///
/// **コードブロックの中へ貼り付けるときは削除しない。** コードブロックの中では行頭の空白が意味を持つため。
function noHead(intoCode, text) {
    const flat = text.replace(/\u00a0/g, ' ');
    return intoCode ? flat : flat.replace(/^[ \t]+/gm, '');
}

/// **ほかのアプリから来た改行しない空白（U+00A0）を、通常の空白に変換する**（依頼 669）。
///
/// Word は空の段落に `&nbsp;` を入れ、色付きのエディタはインデントを
/// `&nbsp;` で作る。そのまま取り込むと**ファイルに U+00A0 が残る**。画面では
/// 空白と区別できないのに、そこからコピーしたコードは動かず、検索でも一致しないため
/// （本人「変な文字に化けていないか」）。
///
/// **変換するのは貼り付けのときだけである。** 既にノートに入っている U+00A0 は
/// 書いた人が入れたものかもしれないので、amber からは変更しない。
function noNbsp(box) {
    if (!box) return box;
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
        if (n.data.includes('\u00a0')) n.data = n.data.replace(/\u00a0/g, ' ');
    }
    return box;
}

/// セルが1つだけの表なら、そのセルの文字を返す。そうでなければ `null` を返す（依頼 616）。
///
/// **Excel はセルを1つコピーしても表として渡す。** 文の途中に貼り付けると表が入って
/// 行が切れ、利用者には「不思議なところで改行した」ように見えるため。
/// 末尾の改行も削除する。Excel は `text/plain` にも改行を1つ追加するため。
function oneCell(clean) {
    if (!clean) return null;
    const kids = [...clean.children];
    if (kids.length !== 1 || kids[0].tagName !== 'TABLE') return null;
    const cells = kids[0].querySelectorAll('td, th');
    if (cells.length !== 1) return null;
    return cells[0].textContent.replace(/\s*\n\s*/g, ' ').trim();
}

/// 貼り付けられた内容を、**編集画面に入れる文字**に変換する。
///
/// **`text/plain` のほうが十分に長ければ、`text/plain` を使う。** ブラウザによっては `text/html` に
/// 書式だけの空の要素を入れることがあり、整えると内容がほとんど残らない。
/// その場合に HTML を使うと、貼り付けた内容が消えたように見えるため。
function clipText(data) {
    const plain = data.getData('text/plain');
    const html = data.getData('text/html');
    if (!html || !html.trim()) return plain;
    // **セルが1つだけの表は、表として扱わない**（依頼 616）。`| 売上 |` の3行の表に
    // なるより、`売上` の文字だけが入るほうが、コピーした利用者の意図に合うため。
    const one = oneCell(webClean(html, clipBase(html)));
    if (one !== null) return one;
    let md = '';
    try {
        md = webToMd(html, clipBase(html));
    } catch { /* 変換できない HTML の場合は、`text/plain` の文字を貼り付ける */ }
    return md && md.length >= plain.trim().length / 2 ? md : plain;
}

/// コピー元のページの URL を返す。**ブラウザが URL を書き込む場合がある**ため。
/// Chrome と Safari は `text/html` の先頭に `<!--StartFragment-->` と一緒に元の URL を
/// 書き込む。URL が無い場合は、相対パスのままにする。
function clipBase(html) {
    return /<html[^>]*\ssourceurl=["']([^"']+)["']/i.exec(html)?.[1]
        || /<!--\s*sourceURL:\s*(\S+?)\s*-->/i.exec(html)?.[1]
        || '';
}

/// Enter キーで `<div>` ではなく `<p>` を作るように設定する。
///
/// **書式を `style` 属性で付けさせない**（`styleWithCSS` は false のままにする）。true にすると
/// 太字が `<b>` ではなく `<span style="font-weight:bold">` になり、Markdown に
/// 戻すときに書式が失われ、**太字にしたのに保存されない**ため。
/// 色だけは `<font color>` で付くので、`inlineToMd` がそちらを読み取る。
try {
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, false);
} catch { /* 古い API のため、実行を拒否されても入力はできる */ }
