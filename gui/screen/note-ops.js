'use strict';
// ノートの操作：使われていない画像・期間の絞り込み・検索・共有・移動・削除・書き出し・バックアップ・OneNote。

// ノートから使われていない画像（依頼 449）

/// 表示している画像の一覧と、選択されている画像。
let spareRows = [];
let sparePicked = new Set();

/// 使われていない画像を core に数えさせ、一覧の画面に表示する（依頼 449）。
/// 読めなかったノートがある場合は、使っている画像が一覧に混ざるため、ノートの名前を画面に表示する。
async function cmdSpare() {
    if (!state.root) { say('保存場所がありません'); return; }
    // すべての保存ディレクトリについて数え、1つの表にまとめる（依頼 511）。
    const got = { pictures: [], unsure: [] };
    for (const p of state.places) {
        if (state.placeTrouble[p.dir]) continue;
        try {
            const one = await window.amber.call('spare', { path: p.dir });
            got.pictures.push(...(one.pictures || []));
            got.unsure.push(...(one.unsure || []));
        } catch (e) {
            say('数えられません: ' + why(e));
            return;
        }
    }
    spareRows = got.pictures || [];
    sparePicked = new Set();
    const box = el('spare');
    const warn = box.querySelector('.warn');
    const unsure = got.unsure || [];
    warn.hidden = !unsure.length;
    warn.textContent = unsure.length
        ? '読み込めなかったノートが ' + unsure.length + ' 件あります（' + unsure.slice(0, 3).join('・')
          + (unsure.length > 3 ? ' ほか' : '') + '）。これらのノートで使っている画像も、'
          + 'この一覧に表示されている場合があります。削除する前に確認してください'
        : '';
    box.hidden = false;
    drawSpare();
}

function drawSpare() {
    const box = el('spare');
    box.querySelector('.go').textContent = BIN + 'へ入れる';
    const grid = box.querySelector('.grid');
    const sum = box.querySelector('.sum');
    if (!spareRows.length) {
        grid.innerHTML = '<div class="none">使われていない画像はありません。</div>';
        sum.textContent = '';
        box.querySelector('.go').disabled = true;
        box.querySelector('.all').disabled = true;
        return;
    }
    const bytes = spareRows.reduce((n, r) => n + (r.bytes || 0), 0);
    sum.textContent = spareRows.length + ' 枚・' + spareSize(bytes)
        + (sparePicked.size ? '（' + sparePicked.size + ' 枚を選んでいます）' : '');
    box.querySelector('.go').disabled = !sparePicked.size;
    box.querySelector('.all').disabled = false;
    box.querySelector('.all').textContent =
        sparePicked.size === spareRows.length ? 'すべてやめる' : 'すべて選ぶ';
    grid.innerHTML = spareRows.map((r) => {
        const on = sparePicked.has(r.path) ? ' on' : '';
        // 元のノートの名前は推測にすぎないので、断定する表現にしない。
        const from = r.note ? escapeHtml(r.note) + ' のもの' : '元のノートは不明です';
        return '<div class="cell' + on + '" data-at="' + escapeHtml(r.path) + '">'
            + '<div class="shot"><img loading="lazy" src="' + fileURL(r.path) + '" alt=""></div>'
            + '<div class="cap"><b>' + (sparePicked.has(r.path) ? '選んでいます' : from) + '</b><br>'
            + spareSize(r.bytes || 0) + '・' + (when(r.when) || '日付なし') + '</div></div>';
    }).join('');
}

/// バイト数を、利用者が読める表記に変換する。
/// 関数名を `size` のような一般的な名前にすると、同じ名前の関数に上書きされるおそれがある（依頼 424）。
function spareSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
}

el('spare').addEventListener('click', async (e) => {
    const box = el('spare');
    if (e.target === box || e.target.closest('.x')) { box.hidden = true; return; }
    const cell = e.target.closest('.cell');
    if (cell) {
        const at = cell.dataset.at;
        if (sparePicked.has(at)) sparePicked.delete(at); else sparePicked.add(at);
        drawSpare();
        return;
    }
    if (e.target.closest('.all')) {
        if (sparePicked.size === spareRows.length) sparePicked = new Set();
        else sparePicked = new Set(spareRows.map((r) => r.path));
        drawSpare();
        return;
    }
    if (e.target.closest('.go')) {
        const n = sparePicked.size;
        if (!n) return;
        // 完全な削除ではなくゴミ箱へ移す操作だが、移す前に一度確認する。
        if (!await askYes(n + ' 枚を' + BIN + 'へ入れますか')) return;
        let done = 0;
        const left = [];
        for (const at of sparePicked) {
            const ok = await toBin(at);
            if (ok === true) done += 1; else left.push(at);
        }
        box.hidden = true;
        say(done + ' 枚を' + BIN + 'へ入れました'
            + (left.length ? '（' + left.length + ' 枚は入れられませんでした）' : ''));
    }
});


function stepMonth({ y, m }, step) {
    const d = new Date(y, m + step, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
}

/// 日付を1つも選択していない間の「どちらの日付で絞るか」の値。
let whichWhen = 'updated';

/// 期間の絞り込みの、開始日か終了日を設定する。
/// 開始日が終了日より後になった場合は、0件の一覧を表示しないように、2つの日付を入れ替える。
function setWhen(edge, day) {
    const w = { which: state.when?.which || whichWhen,
                from: state.when?.from || null, to: state.when?.to || null };
    w[edge] = day;
    if (w.from && w.to && w.from > w.to) { const t = w.from; w.from = w.to; w.to = t; }
    state.when = (w.from || w.to) ? w : null;
    // 次に押下した日は、もう片方に入れる。2回押下すると範囲が決まる。
    if (day) calEdge = edge === 'from' ? 'to' : 'from';
    drawDrawers();
    drawDrawer();
    drawList();
}

// 語句で検索する

/// 語句の検索欄を表示し、入力できる状態にする。語句の検索欄は、初期状態では非表示にする（依頼 295）。
/// 絞り込みのボタンの列と並べて常に表示すると、一覧の上部に2行分の高さが必要になるためである。
function openFind() {
    el('findbox').hidden = false;
    el('findbtn').classList.add('on');
    el('find').focus();
    el('find').select();
}

/// 検索欄を閉じ、入力した語句を空にする。語句が残ると、一覧の件数が減っている理由が
/// 画面に表示されないためである。
function closeFind() {
    el('findbox').hidden = true;
    el('findbtn').classList.remove('on');
    if (!el('find').value) return;
    el('find').value = '';
    state.filter = '';
    state.groups = [];
    drawDrawers();
    drawList();
}

/// フォルダの、Drive 上のパスを返す（保存ディレクトリの接頭辞を含む）。Drive と同期していない場合や、
/// サインインしていない場合は null を返す。
function driveRelOf(dir) {
    const place = placeOf(dir);
    if (!place || place.sync !== 'drive' || !syncAccount.signedIn) return null;
    const rel = dir === place.dir ? '' : dir.slice(place.dir.length + 1);
    return (place.at ? place.at + (rel ? '/' : '') : '') + rel;
}

/// 共有フォルダに人を招待する（RQ-F-SYN-23）。権限は、利用者の決定により常に「編集できる」にする。
/// 招待された人の amber は、次の同期で共有フォルダを見つけ、左の列に表示する。
async function cmdInviteShare(dir, rel) {
    const mail = await askText('招待する人のメールアドレス（Google のアカウント）', '',
        '招待された人は、このフォルダのノートを読み書きできます');
    if (mail === null || !mail.trim()) return;
    // 招待する前に同期する。フォルダがまだ Drive に無いと、空のフォルダに招待することになるため。
    await syncNow('手');
    const got = await window.amber.driveInvite({ rel, email: mail.trim() });
    if (got && got.error) { say('招待できません: ' + got.error); return; }
    say('「' + leafOf(dir) + '」に ' + mail.trim() + ' を招待しました');
}

/// フォルダに共有の印となるファイルを1つ置き、共有のフォルダにする（`off` が真なら、共有をやめる）。
/// 印はフォルダと一緒に共有されるため、受け取った人は設定が要らない。人との共有はクラウドの機能で行う。
async function cmdShare(folder, off) {
    // `folder` は絶対パスである。core には、保存ディレクトリからの相対パスで渡す。
    const root = rootOf(folder);
    const shown = bookLabel(folder);
    if (!off) {
        const ok = await askYes('「' + shown + '」を、グループと共有するフォルダにしますか');
        if (!ok) return;
    }
    const by = off ? '' : await myName();
    if (by === null) return;
    try {
        await ask('share', {
            path: root, folder: relOf(folder), off: !!off, by, today: today(),
        });
        // 共有の印の一覧は、`reload` が保存ディレクトリごとに読み直す。
        await reload({ quiet: true });
        if (off) { say('共有をやめました（ノートはそのままです）'); return; }
        // クラウドのサービスで、フォルダを他の人と共有する操作が残っていることを、利用者に表示する。
        // amber が共有の印を置いただけでは、誰とも共有されないためである。
        await askYes('「' + shown + '」を共有のフォルダにしました。\n\n'
            + '続けて、クラウドのサービスで、このフォルダをグループの人と共有してください。'
            + '（いま開きますか）')
            ? revealAt(folder)
            : say('フォルダを右クリック→「グループへ招待」から後でも設定できます');
    } catch (e) {
        say('フォルダの共有を変更できませんでした: ' + why(e));
    }
}

/// 利用者の名前を返す。名前が無い場合は一度だけ確認し、履歴に「誰が直したか」を記録するために保存する。
/// 名前の入力欄は設定画面に置かない（依頼 320）。一度しか使わない入力欄のためである。
async function myName() {
    if (state.me) return state.me;
    const saved = (await window.amber.recall()).me;
    if (saved) { state.me = saved; return saved; }
    const got = await askText('あなたの名前',
        await window.amber.userName() || '',
        '共有したノートに「誰が直したか」を出すために使います（ノートには書きません）');
    if (got === null) return null;
    state.me = got.trim();
    window.amber.remember({ me: state.me });
    return state.me;
}

const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
        + '-' + String(d.getDate()).padStart(2, '0');
};

/// 開いているノートを、共有のフォルダへ移す。共有のフォルダにある場合は、元のフォルダへ戻す。
/// 共有のフォルダが無い場合は、利用者に確認してから「グループ」という名前で作成する。
async function cmdToShare() {
    if (!state.open) return;
    const back = state.open.shared;
    if (back) {
        // 元のフォルダへ戻す。元のフォルダの記録が無い場合は、保存ディレクトリの最上位へ戻す。
        const root = rootOf(state.open.path);
        const home = homeOf(state.open);
        const rel = state.open.rel;
        const top = !home || home === root;
        const ok = await askYes('「' + (state.open.title || stem()) + '」を共有から外しますか（'
            + (top ? 'いちばん上へ戻します' : '「' + home.split('/').pop() + '」へ戻します') + '）');
        if (!ok) return;
        await moveNote(home || root, { home: top ? '' : home, forget: rel });
        return;
    }
    // ノートと同じ保存ディレクトリにある共有のフォルダを優先する。
    // 別の保存ディレクトリへ移すと、画像と履歴が一緒に移らないためである。
    const root = rootOf(state.open.path);
    const near = state.shares.find((sh) => rootOf(sh.at) === root) || state.shares[0];
    let to = near ? near.at : undefined;
    if (to === undefined) {
        const ok = await askYes('「グループ」というフォルダを作って、そこへ移しますか');
        if (!ok) return;
        const by = await myName();
        if (by === null) return;
        try {
            await ask('share', { path: root, folder: 'グループ', by, today: today() });
            to = root + '/グループ';
        } catch (e) { say('共有のフォルダを作成できませんでした: ' + why(e)); return; }
    } else {
        const ok = await askYes('「' + (state.open.title || stem()) + '」を「'
            + (to === rootOf(to) ? 'すべて' : to.split('/').pop()) + '」へ移して共有しますか');
        if (!ok) return;
    }
    await moveNote(to, { from: state.open.book || root });
}

/// 共有へ移る前にノートがあったフォルダの絶対パスを返す。記録が無い場合は空を返す。
/// 記録したフォルダが削除や改名で無くなっている場合も空を返し、呼び出し側が最上位へ戻す。
function homeOf(note) {
    if (!note || !note.path) return '';
    const home = (state.came || {})[note.path];
    if (!home) return '';
    return home === rootOf(note.path) || state.books.includes(home) ? home : '';
}

/// ノートを `to` のフォルダへ移す。`opts.from` は、共有から外すときに戻すフォルダとして記録する。
/// `opts.home` は戻した先のフォルダで、完了の文言に表示する。`opts.forget` は記録を消すノートである。
async function moveNote(to, opts) {
    try {
        // `to` は絶対パスである。保存ディレクトリのパスを渡した場合は、保存ディレクトリの最上位へ移す。
        const was = state.open.path;
        const root = rootOf(was);
        const r = await moveOp(was, to);
        // 元のフォルダは、移動に成功してから記録する。失敗した移動の記録が残ると、誤ったフォルダへ戻すためである。
        // 別の保存ディレクトリへ移した場合は、移動先の記録に移動元のパスを書けないため、記録しない。
        try {
            if (opts && opts.from !== undefined && r && r.path && rootOf(r.path) === root
                && rootOf(opts.from) === root) {
                const got = await ask('came', { path: root, rel: relOf(r.path), from: relOf(opts.from) });
                if (got && got.came) await reload({ quiet: true });
            } else if (opts && opts.forget) {
                await ask('came', { path: root, rel: opts.forget, forget: true });
            }
        } catch { /* 記録に失敗しても、共有は止めない */ }
        await reload({ quiet: true });
        if (r && r.path) await openNote(r.path);
        // 共有から外したかどうかは、`opts.forget` で判定する。
        // 共有から外すときも、`to` には元のフォルダが入っているためである。
        if (!opts || !opts.forget) { say('共有しました'); return; }
        const home = opts.home;
        say(home ? '共有から外して「' + home.split('/').pop() + '」へ戻しました' : '共有から外しました');
    } catch (e) {
        say('移せません: ' + why(e));
    }
}

async function cmdMove() {
    const here = [...bookChoices(), { name: '＋ 新しいフォルダを作る', value: ' new' }];
    let to = await askPick('どのフォルダへ', here);
    if (to === null) return;
    if (to === ' new') {
        const made = await cmdMkBook();
        if (!made) return;
        to = made;
    }
    const dir = to;
    try {
        // 書きかけの内容を先に保存する。保存しないと、移動先のファイルに古い内容が残るため。
        if (state.dirty) await save();
        const r = await moveOp(state.open.path, dir);
        await reload({ quiet: true });
        await openNote(r.path);
        say(dirWords(dir) + '移しました');
    } catch (e) {
        say('移せません: ' + why(e));
    }
}

/// フォルダを1つ作成し、絶対パスを返す。`under`（絶対パス）が無い場合は、表示中の保存ディレクトリに作成する。
/// 下の階層は、「/」を入力する方法ではなく、親のフォルダの右クリックで作成する。
async function cmdMkBook(under) {
    const base = under || rootOf(hereDir());
    const top = !under || under === rootOf(under);
    const where = top && manyPlaces() ? '「' + bookName(base) + '」に作る名前'
        : top ? '新しいフォルダの名前' : '「' + bookName(under) + '」の下に作る名前';
    const name = await askText(where, '', top ? '下の階層は、フォルダを右クリックして作れます' : '');
    if (name === null || !name.trim()) return null;
    const leaf = (await ask('leafname', { name })).name;
    const full = base + '/' + leaf;
    try {
        await ask('mkbook', { dir: full });
        await reload({ quiet: true });
        say('「' + bookLabel(full) + '」を作りました');
        return full;
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
}

/// フォルダの変更を監視できなかった場合は、利用者に表示する。ネットワークのフォルダなどで発生する。
/// 表示しないと、ほかの端末での変更が画面に反映されていないことが、利用者に分からないためである。
function sayIfBlind(got) {
    if (got === true || got === undefined) return;
    const why2 = got && got.why;
    say('このフォルダの変更を検知できません' + (why2 ? '（' + why2 + '）' : '')
        + '。ほかの端末やアプリで変更した内容は、開き直すと表示されます');
}

/// ゴミ箱の無い保存場所の一覧。ゴミ箱へ入れられなかった保存場所を記録する。
/// 次に削除するときは最初から「戻せません」と確認し、削除のたびに確認が2回続かないようにする。
let noBins = [];
const noBin = () => noBins.includes(openRoot());

function markNoBin(yes) {
    const root = openRoot();
    const was = noBins.filter((r) => r !== root);
    noBins = yes ? [...was, root] : was;
    window.amber.remember({ noBins });
}

async function cmdDelete() {
    const name = state.open.title || stem();
    // ゴミ箱が無いと分かっている場合は、最初の確認で、削除すると戻せないことを表示する（依頼 351）。
    const first = noBin()
        ? '「' + name + '」を完全に削除しますか。この保存場所には' + BIN + 'が無いため、削除すると元に戻せません'
        : '「' + name + '」を' + BIN + 'へ入れますか';
    // 確認する前の時点で、ゴミ箱が無いと分かっていたかを保持する。
    // 分かっていた場合は、「戻せません」への同意を得ているため、失敗したあとに確認し直さない。
    const knew = noBin();
    if (!await askYes(first)) return;
    // core の `delete` を使わず、ゴミ箱へ入れる。`delete` はファイルを削除し、元に戻せないためである。
    const path = state.open.path;
    // 戻り値は、成功なら真、失敗なら `false` か `{ ok: false, why }` である。
    // amber を同梱するアプリによって形が異なるため、どちらの形も受け取る。
    const done = await toBin(path);
    if (done !== true) {
        // ゴミ箱へ入れられなかった場合は、元に戻せないことを確認してから削除する（依頼 343）。
        // OneDrive やネットワークの保存場所にはゴミ箱が無く、ほかに削除する手段が無いためである。
        const why2 = done && done.why;
        markNoBin(true);
        if (!knew) {
            // 初めて失敗したときだけ確認する。
            // 2回目からは、最初の確認で「戻せません」と表示し、利用者の同意を得ているためである。
            const go = await askYes(BIN + 'へ入れられませんでした'
                + (why2 ? '（' + why2 + '）' : '')
                + '。代わりに完全に削除しますか。削除すると元に戻せません');
            if (!go) return;
        }
        try {
            await ask('delete', { path });
        } catch (e) {
            say('消せません: ' + why(e));
            return;
        }
    } else {
        // ゴミ箱へ入れられたため、ゴミ箱が無いという記録があれば削除する。
        if (noBin()) markNoBin(false);
    }
    state.open = null;
    state.dirty = false;
    applyView();
    await reload({ quiet: true });
    say(BIN + 'へ入れました');
}

/// ノートの通知を設定する。設定はノートに書くため、同じフォルダを参照する iPhone 版も通知を出す。
/// デスクトップ版が通知を出すのは、時刻の無い終日の予定だけである（依頼 649・`ringAllday`）。
async function cmdRemind() {
    const kind = await askPick('いつ知らせるか', [
        { name: '一度だけ知らせる', value: 'once' },
        { name: '毎日', sub: '例: 09:00', value: 'daily' },
        { name: '毎週', sub: '例: 月 09:00', value: 'weekly' },
        { name: '毎月', sub: '例: 1 09:00', value: 'monthly' },
        { name: '通知を解除する', value: 'off' },
    ], '日時を指定した通知は iPhone に届きます。'
        + 'このパソコンでは、終日の予定だけを、当日に ambər を開いたときに通知します');
    if (kind === null) return;
    if (kind === 'off') {
        if (await editNote(async (t) => {
            const a = (await ask('setfield', { text: t, key: 'remind' })).text;
            return (await ask('setfield', { text: a, key: 'repeat' })).text;
        })) say('通知をやめました');
        return;
    }
    if (kind === 'once') {
        const v = await askText('いつ', ymdNow(), '2026-09-10 09:00 の形で');
        if (v === null || !v.trim()) return;
        if (await editNote((t) => ask('setfield', { text: t, key: 'remind', value: v.trim() })
            .then((r) => r.text))) say('通知を設定しました: ' + v.trim());
        return;
    }
    const hint = { daily: '09:00', weekly: '月 09:00', monthly: '1 09:00' }[kind];
    // 入力欄の見出しは日本語で表示する（`daily` のような内部の値を表示しないため）。
    const v = await askText('繰り返し（' + ({ daily: '毎日', weekly: '毎週', monthly: '毎月' }[kind] || kind) + '）', hint,
        '毎日は 09:00、毎週は 月 09:00、毎月は 1 09:00');
    if (v === null || !v.trim()) return;
    if (await editNote((t) => ask('setfield', { text: t, key: 'repeat', value: kind + ' ' + v.trim() })
        .then((r) => r.text))) say('繰り返しを設定しました');
}

function ymdNow() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' 09:00';
}

async function cmdExport() {
    const how = await askPick('どの形で書き出すか', [
        { name: 'Markdown', sub: 'ノートそのまま（前書きも含む）', value: 'md' },
        { name: 'HTML', sub: '読める形、1 つで完結', value: 'html' },
        { name: 'PDF', sub: '読める形を刷る', value: 'pdf' },
    ]);
    if (how === null) return;
    const name = stem();
    try {
        if (how === 'md') {
            // ファイルと同じ文字にする（依頼 436）。画面が保持している文字には最後の改行が無いため、
            // core が保存するときと同じように、改行を1文字足す。
            const text = whole();
            const at = await window.amber.saveText(
                name + '.md', text.endsWith('\n') ? text : text + '\n');
            if (at) say('書き出しました: ' + at);
            return;
        }
        const body = (await ask('html', { text: whole() })).html || '';
        const page = onePage(state.open.title || name, await inlinePictures(body));
        const at = how === 'html'
            ? await window.amber.saveText(name + '.html', page)
            : await window.amber.savePDF(name + '.pdf', page);
        if (at) say('書き出しました: ' + at);
    } catch (e) {
        say('書き出せません: ' + why(e));
    }
}

/// 画像を、書き出す HTML の中へ埋め込む（依頼 435）。HTML だけを人に送っても、画像を表示するためである。
/// 読み込めない画像はパスのまま残し、どの画像が表示されないのかを HTML から調べられるようにする。
async function inlinePictures(html) {
    const dir = state.open ? dirOf(state.open.path) : '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const img of doc.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) continue;
        try {
            const got = await window.amber.fileBytes(absPath(src, dir));
            if (got && got.b64) img.src = 'data:image/' + (got.ext || 'png') + ';base64,' + got.b64;
        } catch { /* 読み込めない画像は、パスのまま残す */ }
    }
    return doc.body.innerHTML;
}

/// 外部のファイルを参照せず、1つのファイルで完結する HTML を作成する。
/// 字体は、HTML を開く端末にあるものだけを指定する。画像は `inlinePictures` が埋め込む。
function onePage(title, body) {
    return '<!doctype html><html lang="ja"><head><meta charset="utf-8">'
        + '<title>' + escapeHtml(title) + '</title><style>'
        + 'body{max-width:44rem;margin:3rem auto;padding:0 1.4rem;'
        + 'font:16px/1.9 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Yu Gothic UI",sans-serif;'
        + 'color:#2a2011;background:#fffdf8}'
        + 'h1,h2,h3,h4{line-height:1.4;margin:1.6em 0 .5em}'
        + 'h2{padding-bottom:.2em;border-bottom:1px solid #efe6d4}'
        + 'pre>code.language-amber{color:#b5760f;display:block;line-height:1}'
        + 'code{font:.88em/1.6 ui-monospace,Menlo,monospace;background:#f3ecdf;'
        + 'border:1px solid #efe6d4;border-radius:5px;padding:.1em .35em}'
        + 'pre{padding:11px 14px;overflow-x:auto;background:#f3ecdf;'
        + 'border:1px solid #efe6d4;border-radius:9px}'
        + 'pre code{background:none;border:0;padding:0}'
        + 'blockquote{margin:.85em 0;padding:.1em 0 .1em 1em;border-left:3px solid #e4d9c4;color:#6b5a41}'
        + 'table{border-collapse:collapse}th,td{border:1px solid #e4d9c4;padding:5px 11px}'
        + 'th{background:#f3ecdf}img{max-width:100%;height:auto;border-radius:8px}'
        + 'hr{border:0;border-top:1px solid #e4d9c4;margin:1.6em 0}'
        + 'a{color:#b5760f}li.task{list-style:none;margin-left:-1.35em}'
        + '.box{display:inline-block;width:1.35em;background:none;border:0;'
        + 'color:#b5760f;font-size:1.05em}'
        + '</style></head><body>' + body + '</body></html>';
}

/// フォルダに付けられる11色。色の表は core の1か所に置き、デスクトップ版と iPhone 版の両方が取得する。
/// 同じ色の名前が、端末によって別の色で表示されることを防ぐためである。
let PALETTE = [];

async function loadPalette() {
    try {
        const r = await ask('palette', {});
        PALETTE = (r.colors || []).map((c) => [c.hex, c.name]);
    } catch {
        // 色の表を取得できない場合は、フォルダに色を付けられないだけとし、デスクトップ版の起動は続ける。
        PALETTE = [];
    }
}

/// フォルダに色を付ける。対象は、右クリックしたフォルダか、左の列で選択しているフォルダである。
async function cmdColor(folder) {
    const what = folder || (state.dest.kind === 'book' ? state.dest.what : '');
    if (!what) {
        say('色を付けるフォルダを右クリックしてください');
        return;
    }
    const hex = await askPick('「' + bookLabel(what) + '」の色', [
        { name: '（色を外す）', value: '' },
        ...PALETTE.map(([h, n]) => ({ name: n, sub: h, value: h })),
    ]);
    if (hex === null) return;
    try {
        await ask('color', { path: rootOf(what), folder: relOf(what), color: hex || null });
        // 色の一覧は保存ディレクトリごとに保存されるため、一覧を読み直して表示に反映する。
        await reload({ quiet: true });
    } catch (e) {
        say('色を付けられません: ' + why(e));
    }
}

/// バックアップの範囲を利用者に選択させ、1つの zip に保存する。
/// 範囲は、すべて・フォルダ1つ・タグの付いたノート・開いているノートの4種類で、iPhone 版と同じである。
async function cmdBackup() {
    const here = state.dest.kind === 'book' ? state.dest.what : '';
    // 1つの zip には、保存ディレクトリ1つ分が入る。
    // 保存ディレクトリが2つ以上ある場合は、「すべて」の項目も保存ディレクトリごとに表示する。
    const items = state.places.map((p) => ({
        name: 'すべて' + (manyPlaces() ? '（' + p.name + '）' : ''),
        sub: 'ノートも画像も、まるごと一つに', value: ['all', p.dir, p.dir],
    }));
    for (const b of state.books || []) {
        items.push({ name: 'フォルダ: ' + bookLabel(b), sub: b === here ? 'いま見ているところ' : '', value: ['book', relOf(b), rootOf(b)] });
    }
    // タグは、表示中の保存ディレクトリから集め、使われている件数の多い順に並べる。
    const tagRoot = rootOf(hereDir());
    for (const [t, n] of tagsOf(state.notes.filter((x) => x.root === tagRoot)).slice(0, 20)) {
        items.push({ name: 'タグ: #' + t, sub: n + ' 件・フォルダをまたいで集めます'
            + (manyPlaces() ? '（' + bookName(tagRoot) + '）' : ''), value: ['tag', t, tagRoot] });
    }
    if (state.open) {
        items.push({ name: 'このノート 1 つ', sub: shortPath(state.open.path), value: ['note', state.open.path, rootOf(state.open.path)] });
    }
    const pick = await askPick('どこまで取っておきますか', items,
        '一つの zip にまとめます。いまあるノートは動きません');
    if (pick === null) return;
    const [scope, what, root] = pick;
    const into = await window.amber.pickFolder();
    if (!into) return;
    try {
        const r = await ask('backup', { path: root, scope, what, into });
        say(r.files + ' 件を保存しました: ' + shortPath(r.path || into));
    } catch (e) {
        say('保存できません: ' + why(e));
    }
}

/// 保存ディレクトリの外にある .md を、ノートとしてコピーして取り込む。元のファイルは動かさない。
/// 同じ名前のノートがある場合は、core の `notebook::bring` が `週報-2.md` のような別の名前にする。
async function cmdBring() {
    const files = await window.amber.pickFiles([{ name: 'ノート', extensions: ['md', 'markdown', 'txt'] }]);
    if (!files || !files.length) return;
    try {
        // 取り込む先は、いま表示している保存ディレクトリの最上位のフォルダとする。
        const r = await ask('bring', { files, to: rootOf(hereDir()) });
        await reload({});
        // 名前を変えた件数と、取り込めなかった件数も表示する。
        // 件数が無いと、利用者には選択したファイルがすべて取り込まれたように見えるためである。
        const re = r.renamed ? '（' + r.renamed + ' 件は名前を変えました）' : '';
        const no = r.failed ? '。' + r.failed + ' 件は入れられませんでした' : '';
        say(r.put + ' 件をインポートしました' + re + no);
    } catch (e) {
        say('インポートできません: ' + why(e));
    }
}

// OneNote を取り込む（依頼 621）

/// 実行中の取り込み。大きいノートブックは数分かかるため、ダイアログを閉じても取り込みを続ける。
/// 利用者がもう一度 ⚙ から開くと、進み具合のダイアログを再び表示する。
let oneRun = null;
/// 進み具合のダイアログを表示しているか（表示している場合は、ページを1つ書くたびに描き直す）。
let oneOpen = false;
let oneShown = 0;

/// OneNote を取り込む。取り込むファイルと書き出し先を利用者に選択させ、進み具合を表示する。
/// 読み込みと書き出しは core（`amber_core::onenote`）が行う。
async function cmdOneNote() {
    if (oneRun && !oneRun.over) { oneShow(); return; }
    const known = await window.amber.knownDirs();
    const from = await pickOneNote(known);
    if (!from) return;
    const to = await oneNoteOut(known);
    if (!to) return;
    await runOneNote(from, to);
}

/// 取り込むファイルを選択させる。ドキュメント・ダウンロード・デスクトップの直下にある `.onepkg` を先に並べる。
/// OneNote から書き出したファイルは、3つのフォルダのどれかに保存されていることが多いためである。
async function pickOneNote(known) {
    const dirs = [known.documents, known.downloads, known.desktop].filter(Boolean);
    let found = [];
    try { found = (await window.amber.onenote('onenote_find', { dirs })).found || []; } catch { /* 探せない場合も、利用者は自分でファイルを選択できる */ }
    const where = (at) => (at.startsWith(known.documents) ? 'ドキュメント'
        : at.startsWith(known.downloads) ? 'ダウンロード'
        : at.startsWith(known.desktop) ? 'デスクトップ' : shortPath(at));
    const day = (t) => { const d = new Date(t * 1000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const items = found.map((f) => ({ name: f.name + '.onepkg', sub: [where(f.path), day(f.modified), sizeWords(f.bytes)].join(' · '), value: f.path }));
    items.push({ name: 'ファイルを選ぶ', sub: '.onepkg / .one', value: ' file' });
    items.push({ name: 'フォルダを選ぶ', sub: '.one が入ったフォルダ', value: ' dir' });
    const go = await askPick('OneNote を取り込む', items,
        '書き出し方: OneNote の ファイル → エクスポート → ノートブック → .onepkg', true);
    if (go === null) return null;
    if (go === ' file') return window.amber.pickFile([{ name: 'OneNote', extensions: ['onepkg', 'one', 'onetoc2'] }]);
    if (go === ' dir') return window.amber.pickFolder();
    return go;
}

/// 書き出し先を選択させ、`onenoteOut` に保存する。保存した書き出し先が、どの保存ディレクトリの中にも無い場合は、
/// もう一度選択させる。保存ディレクトリの外に書き出したノートは、左の列に表示されないためである。
async function oneNoteOut(known) {
    // 区切りは `/` と `\` の両方で判定する。`/` だけで判定すると、Windows のパスは保存ディレクトリの外と判定され、
    // 毎回書き出し先を確認したうえに、入れ子の保存ディレクトリを作成するためである。
    const inside = (dir) => state.places.some((p) => dir === p.dir
        || dir.startsWith(p.dir + '/') || dir.startsWith(p.dir + '\\'));
    const saved = (await window.amber.recall()).onenoteOut;
    if (typeof saved === 'string' && saved && inside(saved)) return saved;
    const sep = known.sep || '/';
    const docs = known.documents ? known.documents + sep + 'OneNote' : '';
    const here = state.places.length ? rootOf(hereDir()) : '';
    const items = [];
    if (docs) items.push({ name: 'ドキュメント／OneNote', sub: '新しい保存ディレクトリとして追加します（おすすめ）', value: 'new' });
    if (here) items.push({ name: '「' + bookName(here) + '」の中の「OneNote」フォルダ', sub: 'いまの保存ディレクトリの下に作ります', value: 'in' });
    items.push({ name: 'フォルダを選ぶ', sub: '選択したフォルダを保存ディレクトリとして追加します', value: 'pick' });
    const go = await askPick('どこへ書き出しますか', items,
        '選択した場所は記憶されます。⚙ →「保存ディレクトリの追加・変更・削除」で削除した場合は、次回また確認します', true);
    if (go === null) return null;
    let dir = go === 'new' ? docs : go === 'in' ? here + sep + 'OneNote' : await window.amber.pickFolder();
    if (!dir) return null;
    try {
        await ask('place', { dir });
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
    // 書き出し先が保存ディレクトリの外にある場合は、保存ディレクトリとして追加する（中にある場合は、すでに左の列に表示される）。
    if (!inside(dir) && !(await putPlace(dir))) return null;
    window.amber.remember({ onenoteOut: dir });
    return dir;
}

async function runOneNote(from, to) {
    oneRun = { name: leafOf(from), rows: [], skipped: [], over: false, pages: 0, pictures: 0, failed: 0, to };
    const run = oneRun;
    run.title = '「' + run.name + '」を読んでいます';
    oneShow();
    let got;
    try {
        got = await window.amber.onenote('onenote_open', { path: from });
    } catch (e) {
        run.over = true;
        window.amber.onenote('onenote_close', {}).catch(() => {});
        // 読み込めなかったことは、ダイアログに表示する。ダイアログを閉じていた場合も、もう一度開く。
        // 画面の下のラベルは2秒で消え、利用者が読めない場合があるためである。
        run.title = '「' + run.name + '」を取り込めませんでした';
        run.trouble = oneTrouble(why(e));
        oneShow();
        return;
    }
    run.rows = (got.units || []).map((u) => ({
        name: [...(u.groups || []), u.name].join('／'), pages: u.pages, state: 'wait',
    }));
    // 読み込めなかった `.one` は、`rows` と別に保持する（依頼 715）。`rows` の番号は core の `units` と一致させて
    // `onenote_write` に渡すため、混ぜると書き出すセクションがずれる。
    run.skipped = got.skipped || [];
    run.failed += run.skipped.length;
    if (!run.rows.length) {
        run.over = true;
        window.amber.onenote('onenote_close', { key: got.key }).catch(() => {});
        if (run.skipped.length) {
            // 1つも読み込めなかった場合。ファイルごとの理由は、`oneShow` がダイアログの行に表示する。
            run.title = '「' + run.name + '」の ' + run.skipped.length + ' 本とも読めませんでした';
            run.trouble = { what: 'どれも読める形ではありませんでした',
                hint: '下の行の「元の文言」をそのまま伝えてもらえると、原因が分かります', raw: '' };
        } else {
            run.title = '「' + run.name + '」には、セクションがありませんでした';
            run.trouble = { what: '取り込むページが見つかりませんでした', hint: 'OneNote で ファイル → エクスポート → ノートブック → .onepkg を書き出して、それを選んでください', raw: '' };
        }
        oneShow();
        return;
    }
    run.title = 'OneNote を取り込んでいます';
    for (let i = 0; i < run.rows.length; i += 1) {
        const row = run.rows[i];
        row.state = 'now';
        if (oneOpen) oneShow();
        try {
            const w = await window.amber.onenote('onenote_write', { key: got.key, i, to });
            row.state = 'done';
            run.pages += w.pages;
            run.pictures += w.pictures;
            run.dir = run.dir || w.dir;
        } catch (e) {
            // 書き出せなかったセクションは行に表示し、残りのセクションの書き出しを続ける。
            row.state = 'fail';
            row.why = why(e);
            run.failed += 1;
        }
    }
    await window.amber.onenote('onenote_close', { key: got.key }).catch(() => {});
    run.over = true;
    await reload({});
    const pics = run.pictures ? '・画像 ' + run.pictures + ' 枚' : '';
    const bad = run.failed ? '。' + run.failed + ' セクションは書けませんでした' : '';
    run.title = '取り込みました: ' + run.pages + ' ページ' + pics + bad;
    say(run.title + '。左の列の「' + bookName(rootOf(to)) + '」に入っています');
    if (oneOpen) oneShow();
}

/// OneNote を読み込めなかった理由を、利用者が読める文に変換する。先頭の
/// `C:\Users\…\x.one を開けません:` は、ダイアログの幅で理由の部分が切れるため除く。
function oneTrouble(text) {
    const raw = String(text || '').replace(/^.*を開けません:\s*/, '');
    const low = raw.toLowerCase();
    // Windows の「別のプロセスが使用中」（os error 32）。OneNote が開いている `.one` で発生する。
    if (/os error 32|os error 33|being used by another process|別のプロセス/.test(low)) {
        return { what: 'OneNote がこのファイルを使っているので、読めません',
            hint: 'OneNote で ファイル → エクスポート → ノートブック → .onepkg を書き出して、それを選んでください', raw };
    }
    if (/unexpected end of file|unknown file format|malformed|not a (toc|section)/.test(low)) {
        return { what: 'OneNote のファイルとして読めませんでした',
            hint: '空か途中で切れているか、OneDrive 上にだけあってこのパソコンに落ちていないかもしれません。OneNote から .onepkg を書き出して選ぶのが確実です', raw };
    }
    if (/os error 5\b|permission denied|access is denied|アクセスが拒否/.test(low)) {
        return { what: 'このファイルを読む権限がありません',
            hint: 'ドキュメントなど自分のフォルダにコピーしてから選んでください', raw };
    }
    return { what: '読めませんでした',
        hint: 'OneNote で ファイル → エクスポート → ノートブック → .onepkg を書き出して、それを選ぶのが確実です', raw };
}

/// 進み具合のダイアログを表示する。ダイアログを閉じても、取り込みは続く。
function oneShow() {
    const run = oneRun;
    if (!run) return;
    const mark = { done: '✓ ', now: '▸ ', fail: '✗ ', wait: '　' };
    const items = run.rows.map((r) => ({
        name: mark[r.state] + r.name,
        sub: r.state === 'fail' ? '書けませんでした: ' + r.why : r.pages + ' ページ',
        value: ' row',
    }));
    // 読み込めなかった `.one` も、理由とファイルの大きさを付けて並べる（依頼 715）。
    // 大きさは、読み込みに失敗した原因を調べる手がかりになる。
    for (const sk of run.skipped || []) {
        items.push({
            name: '✗ ' + sk.name,
            sub: '読めませんでした（' + sizeWords(sk.bytes) + '）: ' + sk.why,
            value: ' row',
        });
    }
    // 読み込んでいる間も、行を1つ表示する。タイトルだけのダイアログでは、
    // 処理が動いているのか止まっているのかを、利用者が区別できないためである。
    if (!run.over && !run.rows.length) {
        items.push({ name: '▸ 読んでいます', sub: '大きいノートブックは数分かかります', value: ' row' });
    }
    // 理由と元の文言は、別々の行に表示する。行の補足の欄は、1行に入らない文字が切れるためである。
    // 対処の説明は、文字が切れない下の補足（`foot`）に表示する。
    if (run.trouble) {
        items.push({ name: '✗ ' + run.trouble.what, value: ' row' });
        // 元の文言も表示する。利用者が問い合わせで伝えると、原因を特定できるためである。
        if (run.trouble.raw) items.push({ name: '元の文言: ' + run.trouble.raw, value: ' row' });
    }
    if (run.over && run.dir) items.push({ name: 'フォルダを開く', sub: shortPath(run.to), value: ' reveal' });
    const my = ++oneShown;
    oneOpen = true;
    const foot = run.trouble ? run.trouble.hint : (run.over ? '' : '閉じても、裏で続きます');
    sheet({ title: run.title, items, foot, bare: true }).then((v) => {
        if (my !== oneShown) return;
        oneOpen = false;
        if (v === ' reveal') revealAt(run.dir);
    });
}

/// バックアップからノートを復元する。同じ名前のノートがある場合は、いまのノートを残し、残した件数を表示する。
/// 復元の目的は消えたノートを取り戻すことで、いまのノートを置き換えることではないためである。
async function cmdRestore() {
    const zip = await window.amber.pickFile([{ name: 'バックアップ', extensions: ['zip'] }]);
    if (!zip) return;
    const go = await askYes('「' + shortPath(zip) + '」から戻しますか');
    if (!go) return;
    try {
        const r = await ask('restore', { zip, to: rootOf(hereDir()) });
        await reload({});
        const kept = r.kept ? '（' + r.kept + ' 件は、いまのを残しました）' : '';
        say(r.put + ' 件を戻しました' + kept);
    } catch (e) {
        say('戻せません: ' + why(e));
    }
}
