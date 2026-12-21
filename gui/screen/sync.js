'use strict';
// 同期（Google Drive）・ノートの名前の付け直し・初回の案内・保存場所の設定。

// 同期（Google Drive）

/// 同期の状態（メニューの横に表示する）。**利用者が押下する前に、いまの状態を表示する。**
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
// 起動の直後に一度、同期の状態を読み込む。メニューの横の状態を、押下する前から正しく表示するため。
// **会社向けのビルドでは、状態を問い合わせない**（依頼 602）。サインインの有無を
// 問い合わせること自体が、外部の認証情報の保存先にアクセスすることになるため。
officeReady.then(() => { if (!OFFICE) loadSync(); });

/* ファイル名はタイトルに合わせる（依頼 492）
 *
 * **どの名前にするかは core（`settle`）が決め、いつ改名するかはここで決める。**
 * タイトルの欄から出たとき（`titleDone`）は、その場で改名する。見出しや一行目でタイトルが決まる
 * ノートは、**そのノートから離れたとき**（別のノートを開く・ウィンドウから出る・
 * 入力が十秒止まったとき）に改名する。入力のたびに改名すると、「牛乳」を「牛乳と
 * パン」に直すあいだにファイルの名前が三度変わるため。
 */
/// 自動で改名するか。**総ざらいは、この設定を切ってから実行する。** 総ざらいは
/// 固定のファイル名で操作するため、名前が変わると次の項目がファイルを見つけられないため。
let nameAuto = true;
let nameTimer = null;

/// 改名したあと、パスで保持しているもの（タブ・戻る履歴・開いている
/// ノート・マージの記録）を新しいパスに更新する。フォルダの中のもの（履歴・保存した状態）は core が移す。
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
    // ファイルの監視（`onChanged`）が、この変更を自分の書き込みとして読み飛ばせるようにするため。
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

/// 入力が十秒止まったら、開いているノートの名前をタイトルに揃える。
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

/* 同期の実行
 *
 * **判断は core（`syncplan`）が行い、ファイルの送受信はここで行う。** 同期先の一覧を取得し、
 * core から手順を受け取って一つずつ実行し、完了したぶんを core に記録させる（`synced`）。
 * 途中で切れても、完了したぶんは記録に残るため、次回は続きから実行する。
 *
 * 同期する時機: 保存して三秒後・三十秒ごと・デスクトップ版に戻ったとき・サインインした
 * とき。**入力中のノートは書き換えない。** ダウンロードしたものは、ファイルが変わった
 * ときの処理（ファイルの監視 → 読み直す・入力中なら保存の際にマージする）で画面に反映される。
 */
let syncBusy = false;
/// 自動で同期するか。**総ざらいは、この設定を切ってから操作する**（保存のたびに裏で
/// 同期すると、総ざらいが確認している件数が変わるため）。手で呼ぶ `syncNow('手')` は、切っていても実行する。
let syncAuto = true;
let syncTimer = null;
let syncTick = null;
let syncLast = null;
let syncTrouble = '';
let syncLastReport = null;
/// 利用者が「あとで」を押下したか。デスクトップ版を開いているあいだだけ有効とし、
/// 次に開いた際は、また列を表示する（本人が決めた案い）。
let syncLater = false;
/// 同期に失敗しはじめた時刻（列に「hh:mm から」と表示する）。
let syncTroubleSince = null;
/// 同期した直後の件数（数秒だけ色つきの列に表示する）。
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

/// 同期先の一覧のうち、この保存ディレクトリのぶんを返す（パスは保存ディレクトリからの相対にする）。
///
/// **一つ目の保存ディレクトリは `ambər` の直下、二つ目からは `ambər/<at>/` に置く。**
/// いままでのノートを一つも動かさずに、二つ目の保存ディレクトリを追加できるようにするため。
/// `at` が '' のもの（一つ目）は、ほかの保存ディレクトリの接頭辞を持たないファイルすべてを受け持つ。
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

/// 一度同期する。同期した件数を返す（試験が確認する）。
/// 保存ディレクトリごとに順に同期し、件数を合計する。`places` には保存ディレクトリごとの件数も残す。
/// 同期した直後の列に「仕事: アップロード1本」のように表示するため。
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
        // `key` は保存ディレクトリごとの件数の名前、`head` は問題の文の先頭に付ける名前である。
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
        // **ほかの人から受け取った共有フォルダを同期する**（RQ-F-SYN-23）。利用者には選択させない。
        if (snap.inbox) {
            const one = await syncInbox(snap.inbox, targets);
            if (one) add('共有フォルダ', '共有フォルダ › ', one);
        }
        if (touched) await reload({ quiet: true });
        // 開いているノートをダウンロードした場合。入力中でなければ、ダウンロードした内容で開き直す
        // （お知らせ欄と選択画面もここで表示される）。入力中なら、保存の際のマージに任せる。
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

// ファイルと同じ内容の本文を返す（依頼 676）。`read().text` は末尾の改行を持たないため、
// ディスクから読んだマージの基準の内容とマージすると、最後の行が `パンパン` のようにつながるため。
// アップロードする内容も、ファイルと同じ内容にそろえる。
const asFiled = (r) => (r.text || '') + (r.trailing_eol ? '\n' : '');

/// 一つの保存ディレクトリを同期する。`remote` はその保存ディレクトリのぶんの一覧（相対パス）。
///
/// core（`syncplan`・`synced`）は保存ディレクトリ一つの中だけを扱う。同期の記録
/// （`.amber/sync.json`）も保存ディレクトリの中にある。Drive 上のパスにだけ、`pre` を先頭に付ける。
/// 受け取った共有フォルダを同期する場合は、`place` に `{ dir, pre, parent }` を渡す。`pre` は Drive 上の
/// 共有フォルダのパス、`parent` はそのフォルダの ID である。アップロードと改名は、そのフォルダの中で行う。
async function syncPlace(place, remote) {
    const root = place.dir;
    const pre = place.pre !== undefined ? place.pre : place.at ? place.at + '/' : '';
    const parent = place.parent || undefined;
    const one = { up: 0, down: 0, gone: 0, clash: 0, moved: 0, eyes: 0, trouble: [], touched: false, openTouched: false };
    const plan = await ask('syncplan', { path: root, who: 'drive', remote });
    const done = [];
    const gone = [];
    const moved = [];
    // **開いているノートを書き換えたかを記録する。** ファイルの監視（`onChanged`）は、保存した
    // 直後の数秒間、そのノートの変更を自分の書き込みとして読み飛ばす。そのため、同期で
    // ダウンロードした内容が読み飛ばされ、画面が古いまま残ることがある。
    // 同期の処理が自分で開き直すのはこのためである（入力中なら開き直さず、保存の際にマージする）。
    for (const s of plan.steps || []) {
        const at = root + '/' + s.rel;
        const isOpen = !!(state.open && state.open.path === at);
        try {
            if (s.do === 'up') {
                const print = (await ask('syncprint', { path: at })).print;
                // 画像はバイト列のまま送る（画面の側を通さない・依頼 497）。
                const r = s.bin
                    ? await window.amber.driveUploadFile({ rel: pre + s.rel, file: at, print, id: s.id || undefined, parent })
                    : await window.amber.driveUpload({ rel: pre + s.rel, text: asFiled(await ask('read', { path: at })), print, id: s.id || undefined, parent });
                // **アップロードした内容のハッシュを渡す**（依頼 675）。渡さないと、同期の途中で入力した文字まで
                // アップロード済みとして記録される。その文字はアップロードされないまま、同期先の変更で上書きされるため。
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
                // **画像はマージできない。** この端末の画像を残し、同期先の画像は `名前.2.png` として
                // 同じフォルダに置く。どちらも失わないようにするため。`名前.2.png` は、次の同期でアップロードされる。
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
                // 同期先で削除され、この端末では変更していない場合。**ゴミ箱へ移す**（完全には削除しない）。
                await toBin(at);
                gone.push(s.rel);
                one.gone += 1;
                one.touched = true;
            } else if (s.do === 'dropthere') {
                await window.amber.driveTrash(s.id);
                gone.push(s.rel);
                one.gone += 1;
            } else if (s.do === 'movethere') {
                // この端末で改名した場合は、同期先も改名する（ID は変えない・依頼 492）。
                await window.amber.driveRename({ id: s.id, rel: pre + s.rel, parent });
                const there = remote.find((x) => x.id === s.id);
                done.push({ rel: s.rel, id: s.id, tag: there ? there.tag : '' });
                moved.push(s.rel);
                one.moved += 1;
            } else if (s.do === 'movehere') {
                // 同期先で改名された場合は、この端末でも改名する。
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
                // **両方で変更された場合は、マージする。** マージの基準（分かれる前の内容）は、
                // `synced` が保存しておいたものを使う。基準が無い場合は空とする。その場合は全体が
                // 競合した箇所になり、両方の内容を残して利用者が選ぶ。どちらの内容も失わないようにするため。
                const theirs = await window.amber.driveDownload(s.id);
                const ours = asFiled(await ask('read', { path: at }));
                const base = s.base ? (await ask('baseread', { path: root, hash: s.base })).text : null;
                const got = await ask('merge', { was: base || '', ours, theirs });
                // マージする前のこの端末の内容を履歴に保存する（Git の ORIG_HEAD と同じ考え方）。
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
        } catch (e) {
            one.trouble.push(s.rel + ': ' + why(e));
        }
    }
    if (done.length || gone.length) await ask('synced', { path: root, who: 'drive', done, gone, moved });
    return one;
}

/// ほかの人から受け取った共有フォルダを同期する（RQ-F-SYN-23）。
///
/// 受け取るフォルダは、1 つ目の保存ディレクトリの直下に置く。フォルダの名前は core（`receive`）が決める。
/// 自分の保存ディレクトリの同期は、このフォルダを含めない（core の `syncplan` が除く）。
/// 中のノートは相手の Drive のフォルダへアップロードするため、相手とこちらの両方から見える。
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

/// 同期先とマージした記録（同期先から来た行・競合した箇所）を、そのノートについて保存する。
/// ノートを開いている場合は、お知らせ欄（`drawBand`）と選択画面を表示する。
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

/// **同期の状態を、一覧の先頭に表示する**（依頼 491・本人が決めた案甲）。
///
/// 色つきの列（`#syncsay`）を表示するのは、次の3 つの場合だけである。まだ同期を始めていない・
/// 同期に失敗している・同期した直後（数秒）。それ以外は一行（`#syncmark`）で表示する。
/// 画面の文字には「アップロード」「ダウンロード」「同期」を使う。
function drawSyncState() {
    const box = el('syncsay');
    const mark = el('syncmark');
    // 会社向けのビルドでは、この二つの要素を表示しない（依頼 602）。
    if (OFFICE) {
        for (const x of [box, mark]) { if (x) { x.hidden = true; x.innerHTML = ''; } }
        return;
    }
    const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
    const hide = (x) => { x.hidden = true; x.innerHTML = ''; };
    if (state.guest || !state.places.length) { hide(box); hide(mark); return; }
    const who = syncAccount.who || {};

    // **どの保存ディレクトリも「同期しない」の場合は、灰色の一行を表示する**（依頼 511）。
    // この場合はサインインを勧めない。利用者が同期したい場合は、保存ディレクトリの同期先から設定する。
    if (!state.places.some((p) => p.sync === 'drive')) {
        hide(box);
        el('syncmark').innerHTML = '';
        mark.innerHTML = '<span class="dot off"></span><span class="t">同期していません ・ どの保存ディレクトリも「同期しない」</span>'
            + '<button type="button">同期先を選ぶ</button>';
        mark.querySelector('button').onclick = () => cmdPlaces();
        mark.hidden = false;
        return;
    }

    // 一行で表示する場合。
    const line = (dot, text, act) => {
        mark.innerHTML = '<span class="dot ' + dot + '"></span><span class="t">' + escapeHtml(text) + '</span>'
            + (act ? '<button type="button">' + escapeHtml(act.name) + '</button>' : '');
        if (act) mark.querySelector('button').onclick = act.run;
        mark.hidden = false;
    };
    // 色つきの列で表示する場合。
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
        // 保存ディレクトリが二つ以上ある場合は、**同期した保存ディレクトリの名前を先頭に付ける**（依頼 511）。
        // 通常の一行には名前を表示しない。名前が必要なのは、ファイルが同期されたときだけであるため。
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

/// サインインに失敗したときのエラーを、**利用者が次に何をすればよいか**が分かる文に変換する。
function signInTrouble(err) {
    const e = String(err || '');
    if (/client_secret/i.test(e)) {
        return 'Google が「クライアント シークレット」を求めています。'
            + '手元のシークレットを ~/Library/Application Support/amber/google.json に'
            + ' {"secret": "…"} の形で置いて、もう一度試してください';
    }
    if (/access_denied/i.test(e)) {
        return 'Google がアクセスを拒否しました（アクセスをブロック）。Google Cloud のテストユーザーに、今回使用したアカウントを追加してください';
    }
    if (/時間切れ/.test(e)) return 'ブラウザで「許可」を押す前に、三分が過ぎました。もう一度試してください';
    if (/安全に置けません/.test(e)) return e;
    return 'サインインできませんでした: ' + e;
}

/// **保存ディレクトリの外から開いたファイルを、ambər に取り込む**（依頼 658・本人が決めた）。
///
/// **コピーではなく、移動する。** 元のファイルは削除されるため、押下する前に、そう表示した
/// 画面で一度確認する。利用者が知らずに元のファイルを削除する操作を作らないため。
///
/// 移動は core（`adopt`）が行う。手順は、コピー → 画像もコピー → 内容が同じか確認 →
/// **最後に元のファイルを削除**、である。一つでもコピーできなければ、何も削除しない。
async function guestAdopt() {
    if (!state.guest || !state.open) return;
    const at = state.open.path;
    // 取り込み先。**保存ディレクトリが二つ以上ある場合は、利用者に選択させる。** 自動で一つ目へ入れないため。
    let place = state.places[0];
    if (state.places.length > 1) {
        const pick = await askPick('どこに取り込みますか', state.places.map((p) => ({
            name: p.name, sub: shortPath(p.dir), value: p.dir,
        })), null, true);
        if (!pick) return;
        place = state.places.find((p) => p.dir === pick);
    }
    if (!place) { say('取り込む先がありません'); return; }
    // **「元のファイルは消えます」を、押下する前に表示する。**
    // 利用者が知らずに元のファイルを削除する操作を作らないため（本人が「本当に消す」を選んだ）。
    const txt = /\.txt$/i.test(at);
    const why2 = '元のファイルは消えます。'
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

/// この保存ディレクトリのノートを、**最上位のフォルダごと**に数える。
///
/// **入れ子のフォルダのノートは、最上位のフォルダに数える。** たとえば `仕事/2026/見積.md` は
/// `仕事` の一件とする。深い階層まで並べると、選択肢が一画面に収まらないため。
///
/// **保存ディレクトリの直下のノートも数える。** 直下には `パスワード.md` のようなノートが
/// あることがあり、フォルダだけを並べると、直下のノートが利用者に知らされずにアップロードされるため。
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

/// 同期先の一覧を取得する関数。**試験で差し替えるための変数**（`ringNow` と同じ形）である。
/// preload が `window.amber` を凍結するため、`window.amber` の関数は試験で差し替えられないため。
let driveListNow = () => window.amber.driveList();

/// サインインした直後に一度だけ表示する。同期を始めたかどうかを返す。
///
/// **初期設定ではすべてをアップロードし、利用者があとで対象から外せる**（本人が決めた）。
/// 外す単位は最上位のフォルダである。**外しても同期先のファイルは削除しない。** これから
/// 同期しないだけとする。削除すると、家族の端末からもノートが消えるため。
///
/// **同期先にすでにノートがある場合は、文言を変える**（本人が書いた文）。
/// 「Drive に ambər のノートがあります。この端末に反映させます。」
/// 機種変更・二台目・入れ直しの場合は、この文言になる。
///
/// **保存ディレクトリが二つ以上ある場合は表示しない。** この画面は初回のためのもので、
/// 保存ディレクトリを二つ以上作った利用者は、同期の対象をすでに自分で決めているため。
async function firstSyncSheet() {
    const place = state.places[0];
    if (!place || state.places.length > 1 || OFFICE) return false;
    let remote = [];
    try {
        remote = remoteOf(await driveListNow(), place);
    } catch (e) {
        // **Drive に接続できない場合は、この画面を表示しない。** 表示しても押下した先で失敗し、
        // 「同期する」を押下したのに何も起きない状態になるため。エラーは画面の下に表示する一言（`say`）で知らせる。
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

    // **文言は、同期の向きによって変える**（本人が書いた文）。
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
                // **「あとで」を押下した場合は、同期しない。** サインインしたまま初期設定が
                // 「同期する」だと、利用者が押下した覚えのないノートがアップロードされるため。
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

/// 五つの吹き出し。**文は本人が書いた。**
///
/// 指す先は**左の列を上から**（カレンダー → 新しいノート → フォルダ）並べる。この
/// 並びは iPhone 版の一覧と同じ順に揃えてあるため（依頼 505・247）、両方の
/// amber で同じ案内を使える。最後の一つだけ、ノートを開いて書式のボタンの列（`#marks`）を指す。
///
/// **三つ目に指す先が無いのは、意図したものである。** 共有の項目は `state.shares` がある
/// 場合だけ表示されるため、初めて使う利用者の列には無い。そのため、吹き出しを画面の中央に
/// 置いて読ませる。文も、場所ではなく「何に使えるか」を説明している。
///
/// `office: false` は、会社向けのビルドで除く項目である（依頼 602 で共有を無効にしている）。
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

/// 指している要素を枠線で囲み、吹き出しを隣に置く。
///
/// **周りを暗くするには、枠線の影を広げる**（`box-shadow` を画面より大きくする）。
/// 四枚の板で囲う方法では、角の丸みと 1px のずれが出るため。
///
/// 吹き出しは右へ置き、入らなければ下へ、それも入らなければ上へ置く。**最後に必ず
/// 画面の中へ収める。** 狭いウィンドウで吹き出しが画面の外に出ると「次へ」を押下できず、
/// 案内を先へ進められなくなるため。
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
    // **枠線の影を、そのまま暗い幕として使う。** 幕と影を重ねると濃さが足し算になり、
    // 後ろの画面がほとんど見えなくなるため。案内は「どこにあるか」を見せるものなので、
    // 後ろの画面が見えないと意味が無い。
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

/// 最後の項目のために、サンプルのノートを一つ開く。
///
/// **表示画面で開く。** 編集画面で開くと Monaco の `setValue` が変更イベントを起こし、
/// 利用者が触っていないサンプルの更新時刻が変わるため。案内はアップロードの直後に実行されるため、
/// 同期先には「この端末で編集した」と見える。表示画面なら Monaco を通らない。
async function tourOpenSample() {
    if (state.open) return true;
    const want = state.notes.find((n) => (n.title || '').includes('ようこそ')) || state.notes[0];
    if (!want) return false;
    if (view !== 'read') await setView('read');
    await openNote(want.path);
    return !!state.open;
}

/// 案内を表示する。`forced` の場合は、一度見ていても表示する（設定から呼ぶとき）。
///
/// **指す先が画面に無い項目は、通知せずに飛ばす。** `#marks` は `#work` の中に
/// あってノートを開くまで表示されず、共有の項目は共有を持っていない利用者の列には無い。
/// 無い要素を指して止まると、案内を先へ進められなくなるため。
/// **項目が一つも残らない場合は、何も表示しない。**
async function startTour(forced) {
    if (tourOn) return;
    // **保存ディレクトリの外から開いたファイルを表示しているときは、案内しない**（依頼 658）。
    // その利用者は開きたいファイルがあって起動したため、ファイルの上に案内を重ねない。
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
            // **吹き出しの大きさは、文を書いたあとに測る。** 文の長さで吹き出しの高さが変わるため。
            tourPlace(r.at ? document.querySelector(r.at) : null);
        };
        next.onclick = () => { n += 1; if (n >= plan.length) shut(); else draw(); };
        stop.onclick = shut;
        tourStop = shut;
        draw();
    });
}

/// 初めて使う利用者に、続けて案内を表示する。**ようこそ画面を閉じたあとに呼ぶ。**
async function tourIfFirst(saved) {
    if (saved.toured) return;
    await startTour(false);
}

// ようこそ画面（依頼 654）

/// 初めて起動した利用者に表示する三行（**本人が決めた文**）。
///
/// **Markdown という語は、最後に一度だけ使う。** 対象の利用者は記法を知らない人なので、
/// 先に「きれい・簡単」を見せて、Markdown の説明を後ろに置くため。
///
/// **会社向けのビルドには表示しない**（本人が決めた）。三行のうち二行が共有の説明で、
/// 依頼 602 で共有を無効にしてある会社向けのビルドでは、事実と異なる説明になるため。
/// また、会社で使う利用者は**何のアプリかをすでに知っており**、必要なのは保存場所の設定だけであるため。
const HELLO_SELL = [
    ['家族やグループと、同じカレンダーを。', '予定表を共有できます。'],
    ['家族やグループと、同じノートを。', '買い物リストや旅行表など共有できます。'],
    ['プロの使うマークダウンで、美しく。', 'ボタンを押すだけで簡単にマークダウンを記載できます。'],
];

/// ようこそ画面を表示しているか。
let helloOn = false;

/// ようこそ画面を組み立てて表示し、利用者が選んだ操作に応じて閉じる。返す値は `'in'`（サインインした）・
/// `'skip'`（いまはしない）・`'place'`（会社向けのビルドで保存場所を選んだ）のいずれかである。
///
/// **押下できるものは二つだけにする。** 大きなボタン一つと、小さな文字のリンク一つである。
/// 三つ目を追加すると「どれでもよい」ように見え、初回の目的（同期まで進めること）が
/// 伝わらなくなるため。Esc キーは小さいリンクと同じ扱いにする（Esc キーを無効にすると、画面を閉じられなくなるため）。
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
    // **押下したあとに何が起きるかを、ボタンに書く**（本人が決めた）。「始める」だけだと、
    // 押下した先で Google の同意画面が表示され、利用者が驚くため。もう一つのリンクも同じ言葉で揃える。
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
            // **表示済みの記録は、画面を閉じたときに保存する。** 開いたときに保存すると、途中で
            // アプリが終了した場合に二度と表示されず、初めての利用者がこの画面を一度も見られないため。
            window.amber.remember({ greeted: true });
            done(road);
        };
        go.onclick = async () => {
            // **ここでは画面を閉じない。** ブラウザが開いているあいだ画面を残して
            // おかないと、戻ってきた利用者には「押下したのに何も起きなかった」ように
            // 見えるため（サインインには十数秒かかる）。
            const ok = await signInNow();
            shut(ok ? 'in' : 'skip');
        };
        skip.onclick = () => shut('skip');
        helloShut = shut;
    });
}

/// Esc キーでようこそ画面を閉じるための関数（`keydown` の処理から呼ぶ）。
let helloShut = null;

/// 会社向けのビルドの初回に、保存場所を確認する（依頼 654）。
///
/// **利用者が答えられる形で確認する。** 選択肢は「このまま使う」と「別のフォルダにする」の二つである。
/// 「保存ディレクトリ」の画面（追加・名前の変更・削除）には「このままでよい」の選択肢が無いため。
/// crmaine の同梱版が作った `~/Documents/amber` を `firstRoot()` が見つけ、すでに使える状態に
/// なっていることが多い。
///
/// 別のフォルダは、**保存ディレクトリを付け替える**（`placeMove`）。追加すると、空の
/// 保存ディレクトリが一覧に残り、二つ並ぶため。
async function officeFirstPlace() {
    const p = state.places[0];
    if (!p) return;
    const go = await askPick('ノートの保存場所', [
        { name: 'このまま使う', sub: shortPath(p.dir), value: 'keep' },
        { name: '別のフォルダにする', sub: '会社で置き場所が決まっているとき', value: 'move' },
    ], 'ここに置いた .md が、そのままノートになります', true);
    if (go === 'move') await placeMove(p);
}

/// 初回の起動かどうかを判定する。**「ノートが空か」では判定しない。** ノートを消して閉じた利用者に
/// 毎回表示されることを防ぐため（`seedWelcome` と同じ考え方）。
async function helloIfFirst(saved) {
    if (saved.greeted) return null;
    // **会社向けのビルドには、ようこそ画面を表示しない**（本人が決めた）。
    // 必要なのは保存場所の確認だけである。会社ではノートの保存場所が決まっている
    // （共有フォルダや、ロックの指定）ことが多いため。
    if (OFFICE) {
        window.amber.remember({ greeted: true });
        await officeFirstPlace();
        return 'place';
    }
    return showHello();
}

/// **Google のサインインは、この関数だけで行う**（依頼 654）。ようこそ画面（`#hello`）と
/// 「同期」のコマンドの両方から呼ぶ。二か所に書くと、片方だけ直したときに、
/// 「デスクトップ版のどこから操作したかで動作が異なる」不具合になるため。
///
/// サインインできたかどうかを返す。**失敗しても、もう一度は勧めない**（本人が決めた）。
/// 二度目の勧誘は利用者に嫌われるため。
async function signInNow() {
    say('ブラウザで Google にサインインしてください');
    let got;
    try { got = await window.amber.driveSignIn(); } catch (e) { got = { error: why(e) }; }
    if (!got || got.error) {
        // **消えない形で表示する。** 画面の下に表示する一言（`say`）は数秒で消え、見逃すと「押下したのに
        // 何も起きない」としか見えないため。
        await askPick('サインインできませんでした', [{ name: '閉じる', value: 0 }],
            signInTrouble(got ? got.error : '応答がありません'), true);
        return false;
    }
    await loadSync();
    const who = got.who || {};
    say('Google にサインインしました' + (who.email ? '（' + who.email + '）' : ''));
    return true;
}

/// 「同期」。**利用者が押下するのは3 つ、入力するのは Google のパスワードだけにする**（本人が決めた案 甲）。
/// 手順は、amber の中で「Google でサインイン」を押下 → ブラウザで「許可」→ デスクトップ版に戻る、である。
/// URL は入力させない。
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

/// ⚙「保存ディレクトリの追加・変更・削除」（依頼 511・本人が決めた三階層の画面）。
/// **一つの入口ですべての操作を行う。** 手順は、一覧 → 一つを選ぶ → 同期先／名前／場所／外す、である。
/// 同期の有効・無効もここで設定する（保存ディレクトリごとに同期先を持つ作りのため）。
async function cmdPlaces() {
    for (;;) {
        // **パスは一行に収める**（依頼 603）。深い階層に置いた保存ディレクトリのパスは 80 文字を
        // 超えることがあり、3 つや 4 つ並ぶと、名前よりパスのほうが目立つため。
        // 同期先は、**「同期しない」以外の場合だけ**表示する。
        // 同期していない利用者の一覧に、同じ文字が何行も並ぶことを防ぐため。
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

/// 一つの保存ディレクトリのダイアログ（二階層目）。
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

/// 同期先（三階層目）。**同期しない／Google Drive** から選ぶ（iCloud・OneDrive はまだ作っていない）。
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

/// 保存場所を選択させる（追加するときも、変更するときも同じダイアログを使う）。
///
/// **クラウドのフォルダは、サービスの名前で選択させる。** どのサービスもデスクトップ版から見れば
/// ただのフォルダなので、amber は同期の仕組みを知らなくてよい。ただし、
/// `~/Library/Mobile Documents/com~apple~CloudDocs` のようなパスを覚えている利用者はいないため。
/// この端末に入っているサービスだけを並べる。クラウドのフォルダの直下には置かない。
/// 同期フォルダのルートにノートを置くと、ほかのファイルと混ざって分けられなくなるため。
async function pickPlaceDir(current) {
    // **会社向けのビルドでは、クラウドのフォルダを並べず、フォルダを選択する画面を直接開く**（依頼 602）。
    // クラウドのフォルダは同期のための選択肢で、残る選択肢が「別の場所を選ぶ」の一つだけになるため。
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

/// ほかの保存ディレクトリと重なるか（同じ・中・外）を判定する。**保存ディレクトリは入れ子にしない。**
/// 同じノートが二つの保存ディレクトリから見えると、二度数えられ、二度同期されるため。
function overlaps(dir, except) {
    return state.places.some((x) => x !== except && (within(dir, x.dir) || within(x.dir, dir)));
}

async function addPlace() {
    const dir = await pickPlaceDir('');
    if (!dir) return;
    const name = await putPlace(dir);
    if (name) say('「' + name + '」を追加しました。同期する場合は「' + name + '」→「同期先」から設定してください');
}

/// 保存ディレクトリを一つ追加する（名前を返す。追加できなければ null を返す）。
/// **追加の処理はこの関数だけにする。** ⚙ から追加する場合も、OneNote の書き出し先を追加する場合も
/// この関数を通る（依頼 621）。処理を二つに分けると、Drive 上の保存先の名前の重複を
/// 避ける処理を、片方だけ忘れるため。
async function putPlace(dir) {
    if (state.places.some((x) => x.dir === dir)) { say('「' + bookName(dir) + '」はもう入っています'); return null; }
    if (overlaps(dir)) { say('そこは、ほかの保存ディレクトリと重なります（入れ子にはできません）'); return null; }
    const leaf = leafOf(dir) || 'ambər';
    let name = leaf;
    for (let n = 2; state.places.some((x) => x.name === name); n += 1) name = leaf + ' ' + n;
    // Drive 上の保存先（`ambər/<at>/`）。一つ目の保存ディレクトリのフォルダと名前が
    // 重なると、同期先の一覧で区別できないため、使われていない名前にする。
    const taken = new Set([
        ...state.places.map((x) => x.at),
        ...state.books.filter((b) => rootOf(b) === state.root).map((b) => relOf(b).split('/')[0]),
    ]);
    let at = name;
    for (let n = 2; taken.has(at); n += 1) at = name + ' ' + n;
    // **追加した直後は同期しない**（本人が決めた）。会社の共有フォルダを
    // 追加した利用者のノートを、利用者に知らせずに Drive へアップロードしないため。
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
    // **保存ディレクトリを変更しても、いままでのノートは自動では移動しない。**
    // 新しいフォルダが空の場合、利用者が知らずに場所を変更すると、書いたノートが
    // すべて表示されなくなるため、移すかどうかを確認する（iPhone 版も同じく確認する）。
    const had = state.notes.filter((n) => n.root === p.dir).length;
    if (had > 0 && await askYes('いままでの ' + had + ' 件を、新しい場所へ移しますか')) {
        try {
            // **表示する件数は、ノートの件数にする。** `migrate` が返すのは移動した
            // ファイルの数（画像・履歴・`.amber` も含む）で、6 件のノートでも
            // 「14 件を移しました」と表示され、利用者には何の件数か分からないため。
            await ask('migrate', { from: p.dir, to: dir });
            say('ノート ' + had + ' 件を、画像と履歴ごと移しました');
        } catch (e) {
            // **移動に失敗した場合は、保存場所を変更しない。** 一部だけ移動した状態で
            // 新しい場所を表示すると、残りのノートが消えたように見えるため。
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

/// 保存ディレクトリを一覧から外す。**ファイルは削除しない**（外すのは ambər の設定だけ）。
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

/// 実行中の amber の版と保存場所を表示する。
///
/// **不具合の報告は、他の人を経由して届くことが多いため、この画面が必要である。** amber の画面は
/// crmaine の中でも動いており、crmaine は社内の Windows 端末に配布される。届く報告は
/// たいてい「amber が変です」だけで、どの版のどのエンジンかは書かれていない。
/// 3 つ（版・エンジン・保存場所）を押下すれば読める場所に表示しておくと、
/// 報告する側も確認する側も一度のやり取りで済むため。
///
/// **画面とエンジンの版を別々に表示する。** 同梱する際は実行ファイルだけを差し替え
/// られるため、二つの版が異なることがある。版の違いが原因のときに、
/// 版を一つしか表示していないと原因を特定できないため。
async function cmdAbout() {
    let engine = '（応答がありません）';
    try {
        const r = await ask('version', {});
        engine = 'amber-server ' + (r.amber || '?');
    } catch (e) {
        engine = '応答がありません: ' + why(e);
    }
    // **ダイアログのタイトルは空にし、各行の名前をタイトルの代わりにする。** 上に「ambər について」と書き、その下に
    // もう一度 ambər と表示すると、同じことを二度表示するだけになるため。
    await askPick('', [
        { name: '画面', sub: 'ambər ' + (await window.amber.appVersion() || '?'), value: null },
        { name: 'エンジン', sub: engine, value: null },
        // **保存ディレクトリは一つずつ、一行ずつ表示する**（依頼 603）。パスを `・` で
        // つないで一行にすると、保存ディレクトリが増えるほど横に伸び、
        // ダイアログからはみ出して読めなくなるため。
        ...(state.places.length
            ? state.places.map((p, i) => ({
                name: i === 0 ? '保存ディレクトリ' : '', sub: shortPath(p.dir), value: null }))
            : [{ name: '保存ディレクトリ', sub: '（まだ決めていません）', value: null }]),
    // **`bare` には真を渡す。** 渡さないと `bare ?? few`（3 つ以下なら隠す）が適用され、
    // 行が四つを超えたときに**絞り込みの欄が表示される。** この画面は参照のみで、絞り込む対象が無いため。
    // `false` は渡せない（`??` が置き換えるのは null と undefined だけなので、
    // 偽を渡しても通過し、同じく欄が表示されるため）。
    ], '不具合を伝えるときは、この3 つを添えてください', true,
       'Advanced Markdown Browser & Editor for Readability');
}

// 過去のバージョン

/// **読み直す**（F5・⌘R・依頼 604）。
///
/// ファイルの監視（`fs.watch`）は、**監視しているフォルダそのものが削除されると停止する。**
/// そのとき監視は `eyes` から外れるだけで、監視を再び開始しない。amber の外で
/// まとめて削除した・別の端末の同期がダウンロードした・ネットワーク上のフォルダが
/// 一度切断された、のどれでも「画面だけが古いまま」になる。
///
/// **実行すると必ず読み直す。** 監視を再び開始してから数え直し、開いている
/// ノートが削除されていれば閉じる（無いノートを表示し続けると、次の保存で
/// ファイルを作り直してしまうため）。
///
/// **入力中のノートは閉じない。** 入力している最中に実行しても、そのノートは開いたまま残す。
/// 読み直しで、まだ保存していない文字を失わないようにするため。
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

/// サンプルのノートを、いまの保存場所に置く。
///
/// **初回にサンプルが置かれなかった利用者のための操作である。** 自動で置くのは、ノートが
/// 一つも無いときの一度だけである。すでにノートがあるフォルダに三つのファイルを置くと、
/// 利用者のフォルダが散らかるため。それでも利用者がサンプルを求めた場合に入れられる場所が
/// 必要である（iPhone 版の設定にも同じものがある）。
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

/// ⌘S。**保存ではなく、いまのバージョンを残す操作とする。**
///
/// amber はキー入力の 0.9 秒後に保存するため、保存という操作が無い。それでも
/// 利用者は習慣で ⌘S を押す。何も起きないと「保存されたのか」と不安になり、
/// 「自動保存です」と表示しても役に立たないため。
///
/// ⌘S を押すと、いまのバージョンに**削除されない印**が付く。五十世代・三十日の上限から
/// 外れるため、利用者は「ここまでは正しく動く状態」を自分で記録できる。これは自動保存では
/// 作れない、利用者にしか分からない区切りである。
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
