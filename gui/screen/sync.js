'use strict';
// 同期（Google Drive）・ノートの名前の付け直し・初回の案内・保存場所の設定。

// 同期（Google Drive）

/// 同期の状態。メニューの「同期」の横に表示する。
let syncAccount = { signedIn: false };
function syncLabel() {
    if (!syncAccount.signedIn) return '同期していません';
    const who = syncAccount.who || {};
    const at = syncLast ? '・最終 ' + new Date(syncLast).toTimeString().slice(0, 5) : '';
    return 'Google Drive' + (who.email ? '（' + who.email + '）' : '') + at;
}
async function loadSync() {
    try { syncAccount = await window.amber.driveAccount(); } catch { syncAccount = { signedIn: false }; }
    // サインインしている場合は、定期の同期を開始し、一度同期する。
    // 起動の直後は少し待ってから同期する。一覧と画面を組み立てる前に裏で同期しないため。
    if (syncAccount.signedIn) { syncClock(); syncSoon(6000); } else { clearInterval(syncTick); syncTick = null; }
    drawSyncState();
}
// 起動の直後に、メニューに表示する同期の状態を読み込む。
// 会社向けのビルドでは、外部の認証情報の保存先を参照しないように、読み込まない（依頼 602）。
officeReady.then(() => { if (!OFFICE) loadSync(); });

/// ファイル名をタイトルに合わせて、自動で改名するか（依頼 492）。名前は core（`settle`）が決める。
/// 改名は入力のたびではなく、タイトルの欄やノートから離れたとき、または入力が10秒止まったときに行う。
let nameAuto = true;
let nameTimer = null;

/// 改名した後に、パスで保持しているもの（タブ・戻る履歴・開いているノート・マージの記録）を新しいパスに更新する。
/// フォルダの中のもの（履歴・保存した状態）は core が移す。
function afterRename(from, to) {
    for (const t of tabs) {
        if (t.path !== from) continue;
        t.path = to;
        if (t.keep && t.keep.open) t.keep.open = { ...t.keep.open, path: to };
    }
    if (showing === from) showing = to;
    for (let i = 0; i < trail.length; i += 1) if (trail[i] === from) trail[i] = to;
    if (incomings[from]) {
        incomings[to] = { ...incomings[from], path: to };
        delete incomings[from];
        window.amber.remember({ incomings });
    }
    if (incoming && incoming.path === from) incoming.path = to;
    if (state.open && state.open.path === from) {
        state.open = { ...state.open, path: to };
        window.amber.remember({ open: to });
    }
    rememberTabs();
    // ファイルの監視（`onChanged`）が、改名を自分の書き込みと判定できるように記録する。
    lastWrote = to;
    lastWroteAt = Date.now();
}

/// タイトルに合わせて改名する。改名した場合は新しいパス、改名しなかった場合は null を返す。
async function settleName(path) {
    if (!nameAuto || !path || state.guest || !placeOf(path)) return null;
    let r;
    try {
        r = await ask('settle', { path: rootOf(path), note: path });
    } catch (e) {
        say('名前を変えられません: ' + why(e));
        return null;
    }
    if (!r || !r.renamed) return null;
    afterRename(path, r.path);
    await reload({ quiet: true });
    // core が本文の画像のリンクも書き直した場合は、開いているノートを読み直す。
    if (r.rewrote && state.open && state.open.path === r.path && !state.dirty) {
        await openNote(r.path, { walking: true });
    }
    return r.path;
}

/// 入力が10秒止まったら、開いているノートの名前をタイトルに揃える。
function nameSoon() {
    if (!nameAuto) return;
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => {
        if (state.open && !state.dirty && !state.guest) settleName(state.open.path);
    }, 10_000);
}
window.addEventListener('blur', () => {
    if (state.open && !state.dirty && !state.guest) settleName(state.open.path);
});

/* 同期の実行。手順は core（`syncplan`）が決め、画面の側はファイルを送受信して、完了した分を `synced` で記録する。
 * 保存の3秒後・30秒ごと・デスクトップ版に戻ったとき・サインインしたときに同期する。 */
let syncBusy = false;
/// 自動で同期するか。総ざらいでは、確認する件数が裏の同期で変わらないように無効にする。
/// 無効の場合も、`syncNow('手')` は同期を実行する。
let syncAuto = true;
let syncTimer = null;
let syncTick = null;
let syncLast = null;
let syncTrouble = '';
let syncLastReport = null;
/// 利用者が「あとで」を押下したか。値は保存しないため、デスクトップ版を次に開いた際は、
/// 同期を始めていないことを示す色つきの欄を、再び表示する（本人が決めた）。
let syncLater = false;
/// 同期に失敗しはじめた時刻（色つきの欄に「hh:mm から」と表示する）。
let syncTroubleSince = null;
/// 同期した直後の件数（6秒だけ色つきの欄に表示する）。
let syncFresh = null;
let syncFreshTimer = null;

function syncSoon(ms = 3000) {
    if (!syncAccount.signedIn) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow('保存'), ms);
}
function syncClock() {
    clearInterval(syncTick);
    syncTick = setInterval(() => syncNow('時計'), 30_000);
}
window.addEventListener('focus', () => { if (syncAccount.signedIn) syncNow('戻った'); });

/// 同期の対象。同期先を Drive にしてある保存ディレクトリのうち、読み込めているものだけを対象にする（依頼 511）。
const syncTargets = () => state.places.filter((p) => p.sync === 'drive' && !state.placeTrouble[p.dir]);

/// 同期先の一覧から `place` のファイルを選び、保存ディレクトリからの相対パスにして返す。
/// 1つ目は `ambər` の直下、2つ目からは `ambər/<at>/` に置く。直下は、ほかの `at` に入らないファイルとする。
function remoteOf(all, place) {
    const others = state.places.map((p) => p.at).filter((a) => a && a !== place.at);
    const pre = place.at ? place.at + '/' : '';
    const out = [];
    for (const x of all) {
        if (pre) {
            if (!x.rel.startsWith(pre)) continue;
            out.push({ ...x, rel: x.rel.slice(pre.length) });
        } else {
            if (others.some((o) => x.rel.startsWith(o + '/'))) continue;
            out.push(x);
        }
    }
    return out;
}

/// すべての保存ディレクトリを順に1回同期し、件数の報告を返す。
/// `places` には、画面に「仕事: アップロード1本」のように表示するための、保存ディレクトリごとの件数を入れる。
async function syncNow(reason) {
    const targets = syncTargets();
    if (!syncAccount.signedIn || syncBusy || !targets.length || state.guest) return null;
    if (!syncAuto && reason !== '手') return null;
    syncBusy = true;
    drawSyncState();
    const report = { reason, up: 0, down: 0, gone: 0, clash: 0, moved: 0, eyes: 0, trouble: [], places: {} };
    try {
        const snap = await window.amber.driveSnapshot();
        const all = snap.mine || [];
        let touched = false;
        let openTouched = false;
        // `key` は保存ディレクトリごとの件数の名前、`head` はエラーの文の先頭に付ける名前である。
        const add = (key, head, one) => {
            for (const k of ['up', 'down', 'gone', 'clash', 'moved', 'eyes']) report[k] += one[k];
            for (const t of one.trouble) report.trouble.push(head + t);
            report.places[key] = one;
            touched = touched || one.touched;
            openTouched = openTouched || one.openTouched;
        };
        for (const place of targets) {
            const one = await syncPlace(place, remoteOf(all, place));
            add(place.name, manyPlaces() ? place.name + ' › ' : '', one);
        }
        // ほかの人から受け取った共有フォルダを同期する（RQ-F-SYN-23）。利用者の設定は不要である。
        if (snap.inbox) {
            const one = await syncInbox(snap.inbox, targets);
            if (one) add('共有フォルダ', '共有フォルダ › ', one);
        }
        if (touched) await reload({ quiet: true });
        // 開いているノートをダウンロードした場合は、入力中でなければ開き直して、お知らせ欄と選択のボタンも表示する。
        // 入力中の場合は開き直さず、保存の際にマージする。
        if (openTouched && state.open && !state.dirty && !calOn) {
            clearTimeout(readTimer);
            await syncRead(true);
            if (!state.dirty) await openNote(state.open.path, { walking: true });
        }
        syncLast = Date.now();
        syncTrouble = report.trouble.length ? report.trouble[0] : '';
        if (report.up + report.down + report.gone + report.clash + report.moved > 0) {
            syncFresh = { at: syncLast, ...report };
            clearTimeout(syncFreshTimer);
            syncFreshTimer = setTimeout(() => { syncFresh = null; drawSyncState(); }, 6000);
        }
    } catch (e) {
        syncTrouble = why(e);
        report.trouble.push(why(e));
    } finally {
        syncBusy = false;
        syncLastReport = report;
        if (syncTrouble) syncTroubleSince = syncTroubleSince || Date.now();
        else syncTroubleSince = null;
        drawSyncState();
    }
    return report;
}

// ファイルと同じ内容の本文を返す（依頼 676）。`read().text` は末尾の改行を持たないため、付け直す。
// 改行が無いままマージすると、最後の行が次の行とつながるためである。
const asFiled = (r) => (r.text || '') + (r.trailing_eol ? '\n' : '');

/// 同期の手順を 1 つ実行する。結果の件数は c.one に足す。
async function syncStep(s, c) {
    const { root, pre, parent, remote, one, done, gone, moved } = c;
    const at = root + '/' + s.rel;
    const isOpen = !!(state.open && state.open.path === at);
    if (s.do === 'up') {
        const print = (await ask('syncprint', { path: at })).print;
        // 画像はバイト列のまま送る（画面の側を通さない・依頼 497）。
        const r = s.bin
            ? await window.amber.driveUploadFile({ rel: pre + s.rel, file: at, print, id: s.id || undefined, parent })
            : await window.amber.driveUpload({ rel: pre + s.rel, text: asFiled(await ask('read', { path: at })), print, id: s.id || undefined, parent });
        // アップロードした内容のハッシュを渡す（依頼 675）。
        // 渡さないと、同期の途中で入力した文字もアップロード済みと記録され、同期先の変更で上書きされるためである。
        done.push({ rel: s.rel, id: r.id, tag: r.tag, hash: print });
        one.up += 1;
    } else if (s.do === 'down') {
        let downPrint = '';
        if (s.bin) {
            await window.amber.driveDownloadFile({ id: s.id, to: at });
        } else {
            const text = await window.amber.driveDownload(s.id);
            downPrint = (await ask('syncdown', { path: at, text })).print || '';
        }
        const there = remote.find((x) => x.id === s.id);
        done.push({ rel: s.rel, id: s.id, tag: there ? there.tag : '', hash: downPrint });
        one.down += 1;
        one.touched = true;
        if (isOpen) one.openTouched = true;
    } else if (s.do === 'clash' && s.bin) {
        // 画像はマージできないため、同期先の画像を `名前.2.png` として同じフォルダに保存し、両方を残す。
        // `名前.2.png` は、次の同期でアップロードされる。
        const dot = at.lastIndexOf('.');
        let beside = at.slice(0, dot) + '.2' + at.slice(dot);
        for (let n = 3; n < 100; n += 1) {
            try { await ask('syncprint', { path: beside }); } catch { break; }
            beside = at.slice(0, dot) + '.' + n + at.slice(dot);
        }
        await window.amber.driveDownloadFile({ id: s.id, to: beside });
        const print = (await ask('syncprint', { path: at })).print;
        const r = await window.amber.driveUploadFile({ rel: pre + s.rel, file: at, print, id: s.id });
        done.push({ rel: s.rel, id: r.id, tag: r.tag, hash: print });
        one.up += 1;
        one.down += 1;
        one.touched = true;
    } else if (s.do === 'drophere') {
        // 同期先で削除され、端末の側では変更していないファイルは、完全に削除せずにゴミ箱へ移す。
        await toBin(at);
        gone.push(s.rel);
        one.gone += 1;
        one.touched = true;
    } else if (s.do === 'dropthere') {
        await window.amber.driveTrash(s.id);
        gone.push(s.rel);
        one.gone += 1;
    } else if (s.do === 'movethere') {
        // 端末の側で改名した場合は、同期先のファイルも改名する。ID は変えない（依頼 492）。
        await window.amber.driveRename({ id: s.id, rel: pre + s.rel, parent });
        const there = remote.find((x) => x.id === s.id);
        done.push({ rel: s.rel, id: s.id, tag: there ? there.tag : '' });
        moved.push(s.rel);
        one.moved += 1;
    } else if (s.do === 'movehere') {
        // 同期先で改名された場合は、端末のファイルも改名する。
        const from = root + '/' + s.from;
        const wasOpen = !!(state.open && state.open.path === from);
        const r = await ask('syncmove', { path: root, from: s.from, to: s.rel });
        const there = remote.find((x) => x.id === s.id);
        done.push({ rel: r.rel, id: s.id, tag: there ? there.tag : '' });
        afterRename(from, r.path);
        one.moved += 1;
        one.touched = true;
        if (wasOpen) one.openTouched = true;
    } else if (s.do === 'clash') {
        // 両方で変更された場合は、`synced` が保存した基準の内容（分かれる前の内容）を使ってマージする。
        // 基準が無い場合は、全体を競合した箇所として両方の内容を残し、利用者が選択する。
        const theirs = await window.amber.driveDownload(s.id);
        const ours = asFiled(await ask('read', { path: at }));
        const base = s.base ? (await ask('baseread', { path: root, hash: s.base })).text : null;
        const got = await ask('merge', { was: base || '', ours, theirs });
        // マージする前の、端末の側の内容を履歴に残す。利用者がマージの前へ戻せるようにするためである。
        try { await ask('keep', { root, path: at, text: ours, gap: 0, force: true }); } catch { /* 履歴を保存できなくてもマージする */ }
        const print = (await ask('syncdown', { path: at, text: got.text })).print;
        const r = await window.amber.driveUpload({ rel: pre + s.rel, text: got.text, print, id: s.id });
        done.push({ rel: s.rel, id: r.id, tag: r.tag, hash: print });
        const there = remote.find((x) => x.id === s.id);
        noteIncoming(at, got, there && there.by ? there.by : 'ほかの端末');
        one.clash += 1;
        if (got.eyes) one.eyes += 1;
        one.touched = true;
        if (isOpen) one.openTouched = true;
    }
}

/// 1つの保存ディレクトリを同期する。`remote` は、保存ディレクトリのファイルの一覧（相対パス）である。
/// 受け取った共有フォルダでは、`place.pre` に Drive 上のパス、`place.parent` にフォルダの ID を渡す。
async function syncPlace(place, remote) {
    const root = place.dir;
    const pre = place.pre !== undefined ? place.pre : place.at ? place.at + '/' : '';
    const parent = place.parent || undefined;
    const one = { up: 0, down: 0, gone: 0, clash: 0, moved: 0, eyes: 0, trouble: [], touched: false, openTouched: false };
    const plan = await ask('syncplan', { path: root, who: 'drive', remote });
    const done = [];
    const gone = [];
    const moved = [];
    // 開いているノートを書き換えたかを `openTouched` に記録し、同期の後に開き直す。
    // ファイルの監視は、保存の直後の変更を自分の書き込みとして無視する場合があるためである。
    for (const s of plan.steps || []) {
        try {
            await syncStep(s, { root, pre, parent, remote, one, done, gone, moved });
        } catch (e) {
            one.trouble.push(s.rel + ': ' + why(e));
        }
    }
    if (done.length || gone.length) await ask('synced', { path: root, who: 'drive', done, gone, moved });
    return one;
}

/// ほかの人から受け取った共有フォルダを、1つ目の保存ディレクトリの直下に置いて同期する（RQ-F-SYN-23）。
/// 中のノートは相手の Drive のフォルダへアップロードする。自分の Drive への同期には含めない。
async function syncInbox(inbox, targets) {
    const place = targets.find((p) => !p.at) || targets[0];
    if (!place) return null;
    let got;
    try {
        got = await ask('receive', { path: place.dir, id: inbox.id, name: inbox.name, by: inbox.by || '', today: today() });
    } catch (e) {
        return { up: 0, down: 0, gone: 0, clash: 0, moved: 0, eyes: 0, trouble: [why(e)], touched: false, openTouched: false };
    }
    const fresh = !state.shares.some((sh) => sh.at === got.path);
    const one = await syncPlace({ dir: got.path, pre: inbox.rel + '/', parent: inbox.id }, inbox.files || []);
    // 初めて受け取った場合は、左の列に共有フォルダを表示するため、一覧を読み直す。
    if (fresh) one.touched = true;
    return one;
}

/// マージの結果（同期先から来た行・競合した箇所）を、`path` のノートの記録として保存する。
/// ノートを開いている場合は、お知らせ欄（`drawBand`）と選択のボタンを表示する。
function noteIncoming(path, got, who) {
    const rows = rowsOf(got.text);
    const entry = {
        path,
        came: got.came || [],
        both: got.both || [],
        eyes: !!got.eyes,
        who,
        spots: (got.spots || []).map((sp) => ({
            ours: rows.slice(sp.ours[0], sp.ours[0] + sp.ours[1]),
            theirs: rows.slice(sp.theirs[0], sp.theirs[0] + sp.theirs[1]),
        })),
        fields: got.fields || [],
    };
    incomings[path] = entry;
    window.amber.remember({ incomings });
    if (state.open && state.open.path === path) {
        incoming = entry;
        drawBand();
        paintIncoming();
    }
}

/// 同期のエラーを、利用者が読める文と、次に押下するボタンに変換する。
function syncTroubleFace(t) {
    const e = String(t || '');
    if (!navigator.onLine || /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EAI_AGAIN|socket hang up|network/i.test(e)) {
        return { text: 'インターネットに繋がっていないようです。次回接続時に同期します。', button: '接続確認する', go: 'retry' };
    }
    if (/サインインが切れ|invalid_grant|unauthorized|401/i.test(e)) {
        return { text: 'Google のサインインが切れています。もう一度サインインしてください。', button: 'Google でサインイン', go: 'signin' };
    }
    if (/insufficient|storage|quota|507/i.test(e)) {
        return { text: 'Google Drive の空きが足りないようです。空けてから、もう一度試してください。', button: 'もう一度試す', go: 'retry' };
    }
    return { text: e, button: 'もう一度試す', go: 'retry' };
}

/// 同期の状態を、一覧の先頭に表示する（依頼 491）。通常は1行（`#syncmark`）で表示する。
/// 同期を始めていない・失敗している・同期した直後の場合だけ、色つきの欄（`#syncsay`）で表示する。
function drawSyncState() {
    const box = el('syncsay');
    const mark = el('syncmark');
    // 会社向けのビルドでは、同期の状態を表示しない（依頼 602）。
    if (OFFICE) {
        for (const x of [box, mark]) { if (x) { x.hidden = true; x.innerHTML = ''; } }
        return;
    }
    const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
    const hide = (x) => { x.hidden = true; x.innerHTML = ''; };
    if (state.guest || !state.places.length) { hide(box); hide(mark); return; }
    const who = syncAccount.who || {};

    // どの保存ディレクトリも「同期しない」の場合は、灰色の1行を表示し、サインインを勧めない（依頼 511）。
    if (!state.places.some((p) => p.sync === 'drive')) {
        hide(box);
        el('syncmark').innerHTML = '';
        mark.innerHTML = '<span class="dot off"></span><span class="t">同期していません ・ どの保存ディレクトリも「同期しない」</span>'
            + '<button type="button">同期先を選ぶ</button>';
        mark.querySelector('button').onclick = () => cmdPlaces();
        mark.hidden = false;
        return;
    }

    // 1行で表示する場合。
    const line = (dot, text, act) => {
        mark.innerHTML = '<span class="dot ' + dot + '"></span><span class="t">' + escapeHtml(text) + '</span>'
            + (act ? '<button type="button">' + escapeHtml(act.name) + '</button>' : '');
        if (act) mark.querySelector('button').onclick = act.run;
        mark.hidden = false;
    };
    // 色つきの欄で表示する場合。
    const column = (cls, head, text, acts) => {
        box.className = cls;
        box.innerHTML = '<b>' + escapeHtml(head) + '</b>' + (text ? '<span>' + escapeHtml(text) + '</span>' : '')
            + (acts && acts.length ? '<div class="act">' + acts.map((a, i) =>
                '<button type="button" data-n="' + i + '"' + (a.quiet ? ' class="quiet"' : '') + '>' + escapeHtml(a.name) + '</button>').join('') + '</div>' : '');
        for (const b of box.querySelectorAll('button')) b.onclick = acts[Number(b.dataset.n)].run;
        box.hidden = false;
    };

    if (!syncAccount.signedIn) {
        if (!syncLater) {
            hide(mark);
            column('before', 'まだ同期していません',
                'ノートはこのパソコンだけにあります。ほかの端末やグループの人と同じノートを使うには、Google でサインインします。',
                [{ name: '同期をはじめる', run: () => cmdSync() },
                 { name: 'あとで', quiet: true, run: () => { syncLater = true; drawSyncState(); } }]);
        } else {
            hide(box);
            line('off', '同期していません ・ ', { name: '同期をはじめる', run: () => cmdSync() });
        }
        return;
    }
    if (syncBusy) {
        hide(box);
        line('busy', '同期しています');
        return;
    }
    if (syncTrouble) {
        hide(mark);
        const f = syncTroubleFace(syncTrouble);
        column('bad', '同期できません（' + hhmm(syncTroubleSince || Date.now()) + ' から）', f.text,
            [{ name: f.button, run: async () => {
                if (f.go === 'signin') {
                    try { await window.amber.driveSignOut(); } catch { /* 認証情報はすでに無効になっている */ }
                    syncTrouble = ''; syncTroubleSince = null;
                    await cmdSync();
                    return;
                }
                syncNow('手');
            } }]);
        return;
    }
    if (syncFresh) {
        hide(mark);
        const partsOf = (r) => {
            const parts = [];
            if (r.up) parts.push('アップロード' + r.up + '件');
            if (r.down) parts.push('ダウンロード' + r.down + '件');
            if (r.gone) parts.push(BIN + 'へ' + r.gone + '件');
            if (r.clash) parts.push('同じ行を両方で直したノート' + r.clash + '件');
            if (r.moved) parts.push('名前の変更' + r.moved + '件');
            return parts;
        };
        // 保存ディレクトリが2つ以上ある場合は、同期した保存ディレクトリの名前を件数の前に付ける（依頼 511）。
        const each = Object.entries(syncFresh.places || {}).filter(([, r]) => partsOf(r).length);
        const text = manyPlaces() && each.length
            ? each.map(([name, r]) => name + ': ' + partsOf(r).join('・')).join('　')
            : partsOf(syncFresh).join('・');
        column('good', '同期しました（' + hhmm(syncFresh.at) + '）', text, []);
        return;
    }
    hide(box);
    line('', '同期しています' + (syncLast ? ' ・ 最終 ' + hhmm(syncLast) : '') + (who.email ? ' ・ ' + who.email : ''));
}

/// サインインに失敗したときのエラーを、利用者が次に行う操作の分かる文に変換する。
function signInTrouble(err) {
    const e = String(err || '');
    if (/client_secret/i.test(e)) {
        // 設定ファイルの場所は OS ごとに違うため、`gui/drive.js` がエラーの文に入れた場所を表示する。
        const at = /設定ファイル: ([^）]+)/.exec(e);
        return 'ambər の設定に不足があるため、Google にサインインできませんでした。ambər の提供元に連絡してください'
            + '（クライアント シークレットが必要です' + (at ? '。設定ファイル: ' + at[1] : '') + '）';
    }
    if (/access_denied/i.test(e)) {
        return 'Google の画面で許可されなかったため、サインインできませんでした。もう一度サインインし、「許可」を押下してください。'
            + '「アクセスをブロック」と表示された場合は、使用したアカウントがまだ登録されていません。ambər の提供元に連絡してください';
    }
    if (/時間切れ/.test(e)) return 'ブラウザで「許可」を押す前に、三分が過ぎました。もう一度試してください';
    if (/安全に置けません/.test(e)) return e;
    return 'サインインできませんでした: ' + e;
}

/// 保存ディレクトリの外から開いたファイルを、ambər に取り込む（依頼 658）。元のファイルは残さない。
/// core（`adopt`）が、画像も含めてコピーし、内容が同じことを確認してから元のファイルを削除する。
async function guestAdopt() {
    if (!state.guest || !state.open) return;
    const at = state.open.path;
    // 取り込み先。保存ディレクトリが2つ以上ある場合は、利用者に選択させる。
    let place = state.places[0];
    if (state.places.length > 1) {
        const pick = await askPick('どこに取り込みますか', state.places.map((p) => ({
            name: p.name, sub: shortPath(p.dir), value: p.dir,
        })), null, true);
        if (!pick) return;
        place = state.places.find((p) => p.dir === pick);
    }
    if (!place) { say('取り込む先がありません'); return; }
    // 取り込む前に、元のファイルが削除されることを表示して確認する。
    const txt = /\.txt$/i.test(at);
    const why2 = '画像も含めて ambər にコピーし、元のファイルは削除します。'
        + (txt ? ' 一覧に出るように、名前を .md にします。' : '');
    const go = await askPick('「' + leafOf(at) + '」を ' + place.name + ' に取り込みますか',
        [{ name: '取り込む', sub: why2, value: 'go' }], why2, true);
    if (go !== 'go') return;
    // 未保存の変更がある場合は、先に保存する。コピーしたあとに保存すると、変更がコピーに含まれないため。
    if (state.dirty) await save();
    let got;
    try {
        got = await ask('adopt', { path: at, to: place.dir });
    } catch (e) {
        say('取り込めませんでした: ' + why(e));
        return;
    }
    state.dirty = false;
    await closeGuest();
    await reload({ quiet: true });
    await openNote(got.path);
    say('取り込みました' + (got.renamed ? '（同じ名前のノートがあったため、名前を変更しました）' : '')
        + (got.images ? ' ・ 画像 ' + got.images + ' 枚も一緒に' : ''));
}

// 同期の確認（依頼 655）

/// 「どのフォルダにも入っていないノート」を表す値（core の `notebook::LOOSE`）。
const LOOSE = '';

/// 保存ディレクトリのノートの件数を、最上位のフォルダごとに数える（`仕事/2026/見積.md` は `仕事` に数える）。
/// 直下のノートも、利用者が知らないままアップロードされないように、項目として数える。
function countTops(place) {
    const out = new Map();
    for (const n of state.notes) {
        if (n.root !== place.dir) continue;
        const rel = relOf(n.book || place.dir);
        const top = rel ? rel.split('/')[0] : LOOSE;
        out.set(top, (out.get(top) || 0) + 1);
    }
    return [...out.entries()].sort((a, b) => (a[0] === LOOSE) - (b[0] === LOOSE)
        || b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
}

/// 同期先の一覧を取得する関数。preload が `window.amber` を凍結するため、試験で差し替えられるよう変数にする。
let driveListNow = () => window.amber.driveList();

/// 初回の同期の前に、対象のフォルダを確認する画面を表示し、同期を始めたかどうかを返す。
/// 保存ディレクトリが2つ以上ある場合は、利用者が同期先を設定済みとみなし、表示しない。
async function firstSyncSheet() {
    const place = state.places[0];
    if (!place || state.places.length > 1 || OFFICE) return false;
    let remote = [];
    try {
        remote = remoteOf(await driveListNow(), place);
    } catch (e) {
        // Drive に接続できない場合は、確認の画面を表示せずに、画面の下にエラーを表示する。
        say('Drive に繋がりませんでした: ' + why(e));
        return false;
    }
    const there = remote.filter((x) => /\.(md|markdown)$/i.test(x.rel)).length;
    const tops = countTops(place);
    const here = tops.reduce((a, [, n]) => a + n, 0);
    const box = el('syncfirst');
    const rows = box.querySelector('.rows');
    const skip = new Set();

    const name = (top) => (top === LOOSE ? 'フォルダに入っていないノート' : top);
    const draw = () => {
        rows.innerHTML = '';
        for (const [top, n] of tops) {
            const r = document.createElement('div');
            r.className = 'r' + (skip.has(top) ? ' off' : '');
            const nm = document.createElement('span');
            nm.className = 'nm';
            nm.textContent = name(top);
            const cnt = document.createElement('span');
            cnt.className = 'n';
            cnt.textContent = n + ' 本';
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = skip.has(top) ? 'アップロードする' : 'アップロードしない';
            b.onclick = () => { if (skip.has(top)) skip.delete(top); else skip.add(top); draw(); };
            r.append(nm, cnt, b);
            rows.append(r);
        }
        rows.hidden = !tops.length;
    };

    // 見出しの文は、同期先と端末のどちらにノートがあるかによって変える。
    const head = [];
    if (there) head.push('Drive に ' + BRAND + ' のノートがあります。この端末に反映させます。');
    if (here) head.push(there ? 'この端末のノートも、Drive にアップロードします。'
        : 'この端末のノートを、Drive にアップロードします。');
    if (!head.length) head.push('この端末と Drive を、これから同じにします。');
    box.querySelector('.hd').innerHTML = head.join('<br>');
    box.querySelector('.sub').textContent = there
        ? '同期先にあるノート ' + there + ' 本。この端末のノート ' + here + ' 本。'
        : 'この端末のノート ' + here + ' 本。';
    draw();
    box.hidden = false;
    return new Promise((done) => {
        const shut = async (go) => {
            box.hidden = true;
            if (!go) {
                // 「あとで」を押下した場合は、保存ディレクトリを「同期しない」に設定する。
                // 設定しないと、利用者が同意していないノートがアップロードされるためである。
                place.sync = 'none';
                savePlaces();
                drawSyncState();
                done(false);
                return;
            }
            place.sync = 'drive';
            savePlaces();
            if (skip.size) {
                await ask('skipset', { path: place.dir, skip: [...skip] });
            }
            drawSyncState();
            await syncNow('手');
            done(true);
        };
        box.querySelector('.go').onclick = () => shut(true);
        box.querySelector('.later').onclick = () => shut(false);
    });
}

// はじめの案内（依頼 656）

/// はじめの案内の5つの吹き出し。`at` は指す要素で、左の列の上から並べる。iPhone 版と同じ順である（依頼 505・247）。
/// `at` が null の項目は画面の中央に表示し、`office: false` の項目は会社向けのビルドで除く（依頼 602）。
const TOUR = [
    { at: '#rail .dest[data-kind="cal"]', say: '予定表はここから。' },
    { at: '#new', say: 'ノートはここから。' },
    { at: null, office: false,
      say: '家族との買い物リストや、メモの共有に便利です。\nMarkdownの記法を知らなくても、ボタンでかんたんに書けます。' },
    { at: '#rail .head[data-head="フォルダ"]', say: 'フォルダとタグで整理できます。' },
    { at: '#marks', open: true, say: '見出し、表、チェックなど、ここから押すだけ。' },
];

/// 案内を表示しているか（Esc キーの処理から参照する）。
let tourOn = false;
let tourStop = null;

/// 指す要素を枠線で囲み、枠線の影（`box-shadow`）で周りを暗くする。吹き出しは、右・下・上の順に入る場所へ置く。
/// 最後に吹き出しの位置を画面の中に収める。画面の外に出ると、「次へ」を押下できないためである。
function tourPlace(mark) {
    const ring = document.querySelector('#tour .ring');
    const bub = document.querySelector('#tour .bub');
    const veil = document.querySelector('#tour .veil');
    const pad = 4;
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (!mark) {
        ring.hidden = true;
        // 指す先の無い項目だけ、画面全体を暗い幕で覆う。
        veil.hidden = false;
        bub.style.left = Math.round((W - bub.offsetWidth) / 2) + 'px';
        bub.style.top = Math.round((H - bub.offsetHeight) / 2) + 'px';
        return;
    }
    const r = mark.getBoundingClientRect();
    ring.hidden = false;
    // 枠線の影が周りを暗くするため、暗い幕（`.veil`）は表示しない。重ねると、後ろの画面が見えなくなる。
    veil.hidden = true;
    ring.style.left = (r.left - pad) + 'px';
    ring.style.top = (r.top - pad) + 'px';
    ring.style.width = (r.width + pad * 2) + 'px';
    ring.style.height = (r.height + pad * 2) + 'px';
    const bw = bub.offsetWidth;
    const bh = bub.offsetHeight;
    let x = r.right + 14;
    let y = r.top - 6;
    if (x + bw > W - 12) {
        x = r.left;
        y = r.bottom + 14;
        if (y + bh > H - 12) y = r.top - bh - 14;
    }
    bub.style.left = Math.max(12, Math.min(x, W - bw - 12)) + 'px';
    bub.style.top = Math.max(12, Math.min(y, H - bh - 12)) + 'px';
}

/// 書式のボタンの列を指す項目のために、サンプルのノートを表示画面で開く。
/// コード画面で開くと、Monaco の `setValue` の変更イベントで、サンプルの更新時刻が変わるためである。
async function tourOpenSample() {
    if (state.open) return true;
    const want = state.notes.find((n) => (n.title || '').includes('ようこそ')) || state.notes[0];
    if (!want) return false;
    if (view !== 'read') await setView('read');
    await openNote(want.path);
    return !!state.open;
}

/// はじめの案内を表示する。`forced` が真の場合は、表示済みでも表示する（設定から呼ぶ場合）。
/// 指す要素が画面に無い項目は除き、項目が残らない場合は表示しない。
async function startTour(forced) {
    if (tourOn) return;
    // 保存ディレクトリの外のファイルを開いているときは、案内を表示しない（依頼 658）。
    if (state.guest) { if (forced) say('外のファイルを閉じてから、もう一度どうぞ'); return; }
    const rows = TOUR.filter((r) => !(OFFICE && r.office === false));
    const box = el('tour');
    const bub = box.querySelector('.bub');
    const text = bub.querySelector('.t');
    const count = bub.querySelector('.n');
    const next = bub.querySelector('.next');
    const stop = bub.querySelector('.stop');
    // 表示する項目を先に選ぶ。項目の数を「1 / 4」のように表示するため。
    const plan = [];
    for (const r of rows) {
        if (r.open && !(await tourOpenSample())) continue;
        if (r.at && !document.querySelector(r.at)) continue;
        plan.push(r);
    }
    if (!plan.length) {
        if (forced) say('いまは案内するところがありません');
        window.amber.remember({ toured: true });
        return;
    }
    tourOn = true;
    box.hidden = false;
    let n = 0;
    return new Promise((done) => {
        const shut = () => {
            if (!tourOn) return;
            tourOn = false;
            tourStop = null;
            box.hidden = true;
            window.amber.remember({ toured: true });
            done();
        };
        const draw = () => {
            const r = plan[n];
            text.textContent = r.say;
            count.textContent = (n + 1) + ' / ' + plan.length;
            next.textContent = n === plan.length - 1 ? 'はじめる' : '次へ';
            // 吹き出しの位置は、文を入れた後に決める。文の長さで吹き出しの大きさが変わるためである。
            tourPlace(r.at ? document.querySelector(r.at) : null);
        };
        next.onclick = () => { n += 1; if (n >= plan.length) shut(); else draw(); };
        stop.onclick = shut;
        tourStop = shut;
        draw();
    });
}

/// 案内を表示したことが無い利用者に、案内を表示する。ようこそ画面を閉じた後に呼ぶ。
async function tourIfFirst(saved) {
    if (saved.toured) return;
    await startTour(false);
}

// ようこそ画面（依頼 654）

/// ようこそ画面に表示する3行。Markdown を知らない利用者に向けて、Markdown の説明は最後に置く。
/// 共有の説明を含むため、共有が無効な会社向けのビルドには表示しない（依頼 602）。
const HELLO_SELL = [
    ['家族やグループと、同じカレンダーを。', '予定表を共有できます。'],
    ['家族やグループと、同じノートを。', '買い物リストや旅行表など共有できます。'],
    ['プロの使うマークダウンで、美しく。', 'ボタンを押すだけで簡単にマークダウンを記載できます。'],
];

/// ようこそ画面を表示しているか。
let helloOn = false;

/// ようこそ画面を表示し、選択の結果を返す。`'in'` はサインインした場合、`'skip'` はしなかった場合である。
/// 押下できるものは、サインインのボタンと「連携しない」のリンクの2つにする。Esc はリンクと同じ動作にする。
function showHello() {
    const box = el('hello');
    if (!box) return Promise.resolve('skip');
    const sell = box.querySelector('.sell');
    const go = box.querySelector('.go');
    const skip = box.querySelector('.skip');
    box.querySelector('.brand').innerHTML = BRAND + ' へようこそ';
    sell.innerHTML = '';
    for (const [head, rest] of HELLO_SELL) {
        const li = document.createElement('li');
        const b = document.createElement('b');
        b.textContent = head;
        const tail = document.createElement('span');
        tail.className = 'rest';
        tail.textContent = rest;
        li.append(b, tail);
        sell.append(li);
    }
    // ボタンには、押下した後に起きることを書く。「始める」だけでは、Google の同意画面が開くことが分からないため。
    go.textContent = 'Google アカウント連携して始める';
    skip.textContent = 'いまはアカウント連携しない';
    helloOn = true;
    box.hidden = false;
    document.body.classList.add('hello');
    return new Promise((done) => {
        const shut = (road) => {
            if (!helloOn) return;
            helloOn = false;
            box.hidden = true;
            document.body.classList.remove('hello');
            // 表示済みの記録は、画面を閉じたときに保存する。
            // 開いたときに保存すると、途中でアプリが終了した場合に、ようこそ画面が二度と表示されないためである。
            window.amber.remember({ greeted: true });
            done(road);
        };
        go.onclick = async () => {
            // サインインが終わるまで、画面を閉じない。ブラウザでの操作を待つあいだに閉じると、結果が分からないためである。
            const ok = await signInNow();
            shut(ok ? 'in' : 'skip');
        };
        skip.onclick = () => shut('skip');
        helloShut = shut;
    });
}

/// Esc キーでようこそ画面を閉じるための関数（`keydown` の処理から呼ぶ）。
let helloShut = null;

/// 会社向けのビルドの初回に、保存場所をそのまま使うか、別のフォルダにするかを確認する（依頼 654）。
/// 別のフォルダは追加ではなく変更（`placeMove`）とし、空の保存ディレクトリを一覧に残さない。
async function officeFirstPlace() {
    const p = state.places[0];
    if (!p) return;
    const go = await askPick('ノートの保存場所', [
        { name: 'このまま使う', sub: shortPath(p.dir), value: 'keep' },
        { name: '別のフォルダにする', sub: '会社で置き場所が決まっているとき', value: 'move' },
    ], 'ここに置いた .md が、そのままノートになります', true);
    if (go === 'move') await placeMove(p);
}

/// 初回の起動の場合に、ようこそ画面を表示する。初回かどうかは、表示済みの記録（`greeted`）で判定する。
/// ノートの有無で判定すると、ノートをすべて削除した利用者に毎回表示されるためである。
async function helloIfFirst(saved) {
    if (saved.greeted) return null;
    // 会社向けのビルドでは、ようこそ画面の代わりに、保存場所の確認だけを表示する。
    if (OFFICE) {
        window.amber.remember({ greeted: true });
        await officeFirstPlace();
        return 'place';
    }
    return showHello();
}

/// Google にサインインし、サインインできたかどうかを返す（依頼 654）。ようこそ画面と「同期」のコマンドが使う。
/// 失敗した場合は理由を表示し、再度のサインインは勧めない。
async function signInNow() {
    say('ブラウザで Google にサインインしてください');
    let got;
    try { got = await window.amber.driveSignIn(); } catch (e) { got = { error: why(e) }; }
    if (!got || got.error) {
        // 失敗の理由は、数秒で消える画面の下の一言（`say`）ではなく、ダイアログで表示する。
        await askPick('サインインできませんでした', [{ name: '閉じる', value: 0 }],
            signInTrouble(got ? got.error : '応答がありません'), true);
        return false;
    }
    await loadSync();
    const who = got.who || {};
    say('Google にサインインしました' + (who.email ? '（' + who.email + '）' : ''));
    return true;
}

/// 「同期」のコマンド。サインインしていない場合は、ブラウザで Google のサインインを開始する。
async function cmdSync() {
    await loadSync();
    if (!syncAccount.signedIn) {
        const go = await askPick('同期', [
            { name: 'Google でサインイン', sub: 'ブラウザが開きます。「許可」を押したら ambər に戻ってください', value: 'in' },
        ], 'Mac と iPhone で同じノートを使えるようにします。amber が操作するのは、amber が作成したファイルのみです', true);
        if (go !== 'in') return;
        await signInNow();
        return;
    }
    const go = await askPick('同期', [
        // iPhone 版と同じく、すぐに同期する項目を置く。
        { name: 'いま同期する', sub: '三十秒待たずに、いま合わせます', value: 'now' },
        { name: '同期をやめる', sub: 'Google のサインインを外します。ノートは消えません', value: 'out' },
    ], 'いま: ' + syncLabel(), true);
    if (go === 'now') { syncNow('手'); return; }
    if (go !== 'out') return;
    try { await window.amber.driveSignOut(); } catch (e) { say('やめられません: ' + why(e)); return; }
    await loadSync();
    say('同期をやめました');
}

const SYNC_WORDS = { none: '同期しない', drive: 'Google Drive' };

/// ⚙「保存ディレクトリの追加・変更・削除」の画面（依頼 511）。
/// 一覧から1つを選択し、同期先・名前・場所の変更と、一覧から外す操作を行う。
async function cmdPlaces() {
    for (;;) {
        // パスは1行に収まる長さに縮める（依頼 603）。名前よりパスが目立つのを防ぐためである。
        // 同期先は、「同期しない」以外の場合だけ表示する。
        const items = state.places.map((p, i) => ({
            name: p.name,
            sub: [shortPath(p.dir),
                  (!OFFICE && p.sync !== 'none') ? SYNC_WORDS[p.sync] : '',
                  state.placeTrouble[p.dir] ? '見つかりません' : '']
                .filter(Boolean).join(' ・ '),
            value: i,
        }));
        items.push({ name: '＋ 保存ディレクトリを追加', sub: 'フォルダを一つ選びます。中の .md がノートになります', value: ' add' });
        const go = await askPick('保存ディレクトリ', items,
            'ノートを置くフォルダ。いくつでも。同期先はフォルダごとに選べます', true);
        if (go === null) return;
        if (go === ' add') { await addPlace(); continue; }
        const p = state.places[go];
        if (!p) return;
        await placeSheet(p);
    }
}

/// 1つの保存ディレクトリのダイアログ（2階層目）。
async function placeSheet(p) {
    const go = await askPick(p.name, [
        // 会社向けのビルドには、同期先の項目そのものを表示しない（依頼 602）。
        ...(OFFICE ? [] : [{ name: '同期先', sub: SYNC_WORDS[p.sync]
            + (p.sync === 'drive' && !syncAccount.signedIn ? '（まだサインインしていません）' : ''), value: 'sync' }]),
        { name: '名前を変える', sub: '一覧での呼び名だけ。フォルダの名前は変わりません', value: 'name' },
        { name: '場所を変更する', sub: 'いままでのノートも一緒に移せます', value: 'dir' },
        { name: '外す', sub: 'ambər の一覧から外します。フォルダとノートはそのまま', value: 'drop' },
    ], shortPath(p.dir), true);
    if (go === 'sync') await placeSyncSheet(p);
    else if (go === 'name') await placeRename(p);
    else if (go === 'dir') await placeMove(p);
    else if (go === 'drop') await placeDrop(p);
}

/// 同期先を「同期しない」と「Google Drive」から選択させる。iCloud と OneDrive はまだ作っていない。
async function placeSyncSheet(p) {
    const who = syncAccount.who || {};
    const now = (k) => (p.sync === k ? 'いまはこれ' : '');
    const go = await askPick('「' + p.name + '」の同期先', [
        { name: '同期しない', sub: now('none') || 'このパソコンだけに置きます', value: 'none' },
        { name: 'Google Drive', sub: now('drive') || (syncAccount.signedIn ? who.email || '' : 'Google でサインインします'), value: 'drive' },
    ], 'iCloud と OneDrive には今後対応します', true);
    if (go === null || go === p.sync) return;
    if (go === 'drive' && !syncAccount.signedIn) {
        await cmdSync();
        if (!syncAccount.signedIn) return;
    }
    p.sync = go;
    savePlaces();
    drawRail();
    drawSyncState();
    if (go === 'drive') {
        syncSoon(1000);
        say('「' + p.name + '」を Google Drive と同期します');
    } else {
        say('「' + p.name + '」は同期しません（Drive にあるものはそのままです）');
    }
}

async function placeRename(p) {
    const to = await askText('「' + p.name + '」の新しい呼び名', p.name, 'フォルダの名前は変わりません');
    if (to === null || !to.trim() || to.trim() === p.name) return;
    const name = to.trim();
    if (state.places.some((x) => x !== p && x.name === name)) { say('「' + name + '」はもうあります'); return; }
    p.name = name;
    savePlaces();
    await reload({ quiet: true });
    say('「' + name + '」に変えました');
}

/// 保存場所を選択させる。保存ディレクトリの追加と変更の両方で使う。端末にあるクラウドのフォルダを名前で並べる。
/// クラウドを選択した場合は、ほかのファイルと混ざらないように、直下ではなく中のフォルダに置く。
async function pickPlaceDir(current) {
    // 会社向けのビルドでは、クラウドのフォルダを並べず、フォルダを選択する画面を直接開く（依頼 602）。
    if (OFFICE) return (await window.amber.pickFolder()) || null;
    let found = [];
    try { found = await window.amber.clouds(); } catch { /* クラウドのフォルダが一つも無い環境 */ }
    const here = current ? found.find((c) => current.startsWith(c.dir)) : null;
    const items = [
        ...found.map((c) => ({
            name: c.name,
            sub: c.dir === (here || {}).dir ? 'いまここ' : 'この中の「amber」に置く',
            value: c.dir,
        })),
        { name: '別の場所を選ぶ', sub: 'フォルダを一つ選びます', value: ' pick' },
    ];
    const go = await askPick(current ? 'どこへ' : '保存ディレクトリを追加', items,
        current ? 'いま: ' + shortPath(current) + (here ? '（' + here.name + '）' : '')
            : 'クラウドのフォルダを選ぶと、その仕組みで同期されます');
    if (go === null) return null;
    if (go === ' pick') return (await window.amber.pickFolder()) || null;
    const dir = go + '/amber';
    try {
        await ask('place', { dir });
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
    return dir;
}

/// `dir` が、ほかの保存ディレクトリと同じか、入れ子になるかを返す。
/// 入れ子にすると、同じノートが二重に表示され、二重に同期されるためである。
function overlaps(dir, except) {
    return state.places.some((x) => x !== except && (within(dir, x.dir) || within(x.dir, dir)));
}

async function addPlace() {
    const dir = await pickPlaceDir('');
    if (!dir) return;
    const name = await putPlace(dir);
    if (name) say('「' + name + '」を追加しました。同期する場合は「' + name + '」→「同期先」から設定してください');
}

/// 保存ディレクトリを1つ追加し、名前を返す（追加できない場合は null）。
/// ⚙ からの追加と OneNote の書き出し先の追加の両方で使い、Drive 上の保存先の名前の重複を避ける（依頼 621）。
async function putPlace(dir) {
    if (state.places.some((x) => x.dir === dir)) { say('「' + bookName(dir) + '」はもう入っています'); return null; }
    if (overlaps(dir)) { say('そこは、ほかの保存ディレクトリと重なります（入れ子にはできません）'); return null; }
    const leaf = leafOf(dir) || 'ambər';
    let name = leaf;
    for (let n = 2; state.places.some((x) => x.name === name); n += 1) name = leaf + ' ' + n;
    // Drive 上の保存先（`ambər/<at>/`）。1つ目の保存ディレクトリのフォルダと名前が
    // 重なると、同期先の一覧で区別できないため、使われていない名前にする。
    const taken = new Set([
        ...state.places.map((x) => x.at),
        ...state.books.filter((b) => rootOf(b) === state.root).map((b) => relOf(b).split('/')[0]),
    ]);
    let at = name;
    for (let n = 2; taken.has(at); n += 1) at = name + ' ' + n;
    // 追加した直後は「同期しない」とする。会社の共有フォルダなどが、知らないうちに Drive へ送られるのを防ぐため。
    state.places.push({ name, dir, sync: 'none', at });
    savePlaces();
    await rewatch();
    await reload({ quiet: true });
    return name;
}

/// 保存ディレクトリの場所を変更する（以前の「保存場所」と同じ手順）。
async function placeMove(p) {
    const dir = await pickPlaceDir(p.dir);
    if (!dir || dir === p.dir) return;
    if (overlaps(dir, p) || within(dir, p.dir)) {
        say('そこは、ほかの保存ディレクトリと重なります（入れ子にはできません）');
        return;
    }
    // 保存ディレクトリを変更する場合は、いままでのノートも新しい場所へ移すかを確認する。
    // 移さずに変更すると、ノートが一覧に表示されなくなるためである。
    const had = state.notes.filter((n) => n.root === p.dir).length;
    if (had > 0 && await askYes('いままでの ' + had + ' 件を、新しい場所へ移しますか')) {
        try {
            // 移した件数には、ノートの件数を表示する。`migrate` は、画像や履歴も含むファイルの数を返すためである。
            await ask('migrate', { from: p.dir, to: dir });
            say('ノート ' + had + ' 件を、画像と履歴ごと移しました');
        } catch (e) {
            // 移動に失敗した場合は、保存場所を変更しない。変更すると、移っていないノートが一覧から消えるためである。
            say('移せません: ' + why(e));
            return;
        }
    }
    p.dir = dir;
    savePlaces();
    await rewatch();
    state.open = null;
    applyView();
    await reload({});
    say('保存場所を変えました: ' + shortPath(dir));
}

/// 保存ディレクトリを一覧から外す。ファイルは削除せず、ambər の設定だけを変更する。
async function placeDrop(p) {
    if (state.places.length < 2) {
        say('保存ディレクトリは、少なくとも一つ必要です。別のディレクトリにするなら「場所を変更する」を選択');
        return false;
    }
    const n = state.notes.filter((x) => x.root === p.dir).length;
    const ok = await askYes('「' + p.name + '」を ambər から外しますか（' + shortPath(p.dir)
        + ' と、中の ' + n + ' 件のノートはそのまま残ります）');
    if (!ok) return false;
    // 区切りは `/` と `\\` の両方で判定する（`within`）。Windows でも、外した保存ディレクトリの
    // ノートのタブを閉じるため。
    const inside = (at) => within(at, p.dir);
    state.places = state.places.filter((x) => x !== p);
    tabs = tabs.filter((t) => !inside(t.path));
    rememberTabs();
    if (state.open && inside(state.open.path)) { state.open = null; applyView(); }
    if (['book', 'place', 'share'].includes(state.dest.kind) && inside(state.dest.what)) {
        state.dest = { kind: 'all', what: '' };
    }
    savePlaces();
    await rewatch();
    await reload({});
    say('「' + p.name + '」を外しました（フォルダはそのままです）');
    return true;
}

/// 実行中の amber の版（画面とエンジン）と保存場所を表示する。不具合の報告に添えてもらうためである。
/// 同梱するアプリでは実行ファイルだけを差し替える場合があるため、画面とエンジンの版を別々に表示する。
async function cmdAbout() {
    let engine = '（応答がありません）';
    try {
        const r = await ask('version', {});
        engine = 'amber-server ' + (r.amber || '?');
    } catch (e) {
        engine = '応答がありません: ' + why(e);
    }
    // ダイアログのタイトルは空にする。各行に名前があり、ambər の名前を二重に表示しないためである。
    await askPick('', [
        { name: '画面', sub: 'ambər ' + (await window.amber.appVersion() || '?'), value: null },
        { name: 'エンジン', sub: engine, value: null },
        // 保存ディレクトリは1行に1つずつ表示する（依頼 603）。つなげると、ダイアログからはみ出すためである。
        ...(state.places.length
            ? state.places.map((p, i) => ({
                name: i === 0 ? '保存ディレクトリ' : '', sub: shortPath(p.dir), value: null }))
            : [{ name: '保存ディレクトリ', sub: '（まだ決めていません）', value: null }]),
    // `bare` には真を渡し、絞り込みの欄を表示しない。
    // 省略すると、行が4つ以上の場合に欄が表示されるためである。
    ], '不具合を伝えるときは、この3 つを添えてください', true,
       'Advanced Markdown Browser & Editor for Readability');
}

// 過去のバージョン

/// 保存ディレクトリの監視を設定し直し、一覧を読み直す（F5・⌘R・依頼 604）。
/// 監視（`fs.watch`）は、フォルダが削除されると停止するためである。入力中のノートは閉じない。
async function cmdRefresh() {
    say('読み直しています');
    await rewatch();
    const at = state.open ? state.open.path : null;
    await reload({});
    if (at && !state.dirty && !state.notes.some((n) => n.path === at)) {
        state.open = null;
        applyView();
    }
    say('読み直しました ・ ノート ' + state.notes.length + ' 本');
}

/// サンプルのノートを、使用中の保存場所に入れる。
/// amber が自動で入れるのは、ノートが1つも無い初回だけのため、後から入れる操作を用意する。
async function cmdWelcome() {
    const go = await askYes('サンプルのノートを、いまの保存場所に入れますか');
    if (!go) return;
    try {
        const r = await window.amber.welcome(state.root);
        await reload({});
        say(r.put ? r.put + ' 件置きました' : 'もう入っています（同じ名前は飛ばしました）');
    } catch (e) {
        say('置けません: ' + why(e));
    }
}

/// ⌘S で、現在の内容を過去バージョンとして残す。自動保存があるため、⌘S は保存以外の動作に割り当てる。
/// 残したバージョンは、世代の数と日数の上限で削除されない。
async function cmdKeepNow() {
    if (!state.open) return;
    if (state.dirty) await save();
    try {
        const r = await ask('keep', {
            root: rootOf(state.open.path), path: state.open.path, gap: 0, force: true, kept: true,
        });
        say(r.stamp ? 'いまのバージョンを残しました（これは消えません）' : 'このバージョンはもう残してあります');
    } catch (e) {
        say('残せません: ' + why(e));
    }
}
