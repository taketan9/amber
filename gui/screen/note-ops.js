'use strict';
// ノートの操作：使われていない画像・期間の絞り込み・検索・共有・移動・削除・書き出し・バックアップ・OneNote。

// ノートから使われていない画像（依頼 449）

/// 表示している画像の一覧と、選択されている画像。
let spareRows = [];
let sparePicked = new Set();

/// **使われていない画像を数えるのは core、削除は OS のゴミ箱へ移して行う。**
///
/// 「使われていない」と判断できるのは、すべてのノートを読み終えた場合だけである。
/// そのため、読めなかったノートがある場合は、削除する前にそのことを表示する。
/// 通知せずに少なく数えると、使われている画像を削除するおそれがあり、いちばん危ないため。
async function cmdSpare() {
    if (!state.root) { say('保存場所がありません'); return; }
    // すべての保存ディレクトリについて数え、一つの表にまとめる（依頼 511）。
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
        ? '読めなかったノートが ' + unsure.length + ' 件あります（' + unsure.slice(0, 3).join('・')
          + (unsure.length > 3 ? ' ほか' : '') + '）。そのノートが使っている画像も、'
          + 'ここに混じります'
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

/// バイト数を、利用者が読める表記に変換する。**関数名を一般的な名前にしない**（依頼 424）。
/// `size` のような名前は、あとから同じ名前の関数が書かれて上書きされるおそれがあるため。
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
        // **ゴミ箱へ移す。** 完全な削除ではないので戻せるが、それでも一度は確認する。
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

/// 日付を一つも選択していない間の「どちらの日付で絞るか」の値。
let whichWhen = 'updated';

/// 範囲の開始か終了を設定する。
///
/// **開始と終了の前後が逆になったら、確認せずに入れ替える。** 「9月10日から」を決めた
/// あとに「9月1日まで」を押下するのは、たいてい開始日を指定し直しているため。
/// 0 件の一覧を返して利用者に考えさせる必要は無い。
function setWhen(edge, day) {
    const w = { which: state.when?.which || whichWhen,
                from: state.when?.from || null, to: state.when?.to || null };
    w[edge] = day;
    if (w.from && w.to && w.from > w.to) { const t = w.from; w.from = w.to; w.to = t; }
    state.when = (w.from || w.to) ? w : null;
    // 次に押下した日は、もう片方に入れる。二回押下すると範囲が決まる。
    if (day) calEdge = edge === 'from' ? 'to' : 'from';
    drawDrawers();
    drawDrawer();
    drawList();
}

// 語句で検索する

/// **語句の検索欄は、初期状態では非表示にする。** 絞り込みのボタンの列と並べて常に表示すると、
/// 一覧の上部に毎回2行分の高さが必要になるため。語句での検索は、絞り込みより使う回数が少ない。
function openFind() {
    el('findbox').hidden = false;
    el('findbtn').classList.add('on');
    el('find').focus();
    el('find').select();
}

/// 検索欄を閉じるときは**必ず空にする。** 見えない絞り込みが残ると、
/// 一覧の件数が減っている理由が、画面のどこにも表示されないため。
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

/// 共有フォルダに人を招待する（RQ-F-SYN-23）。**招待は amber の中で完結させ、権限は常に「編集できる」にする**
/// （利用者の決定）。招待された人の amber は、次の同期で共有フォルダを見つけ、左の列に表示する。
async function cmdInvite(dir, rel) {
    const mail = await askText('招待する人のメールアドレス（Google のアカウント）', '',
        '招待された人は、このフォルダのノートを読み書きできます');
    if (mail === null || !mail.trim()) return;
    // 招待する前に同期する。フォルダがまだ Drive に無いと、空のフォルダに招待することになるため。
    await syncNow('手');
    const got = await window.amber.driveInvite({ rel, email: mail.trim() });
    if (got && got.error) { say('招待できません: ' + got.error); return; }
    say('「' + leafOf(dir) + '」に ' + mail.trim() + ' を招待しました');
}

/// フォルダを共有のフォルダにする（`off` が真なら、共有をやめる）。
///
/// **他の人とフォルダを共有する処理は、amber では行わない。** クラウドのフォルダ共有の機能を使う。
/// amber が行うのは、そのフォルダに**共有の印となるファイルを1つ置くこと**だけである。
/// 印のファイルはフォルダと一緒に共有されるので、**受け取った人は何も設定する必要が無い。**
/// 共有のフォルダを設定に保存する方法では、相手が自分の amber に共有のフォルダを設定し直す必要があり、
/// 機種を変更するたびにもう一度設定する必要があるため。
async function cmdShare(folder, off) {
    // `folder` は絶対パスである。core には、その保存ディレクトリからの相対パスで渡す。
    const root = rootOf(folder);
    const shown = bookLabel(folder);
    if (!off) {
        const ok = await askYes('「' + shown + '」を、グループと分けるフォルダにしますか');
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
        // **共有には2つの段階があることを表示する。** amber が印を置いただけでは、誰とも共有されないため。
        // クラウド側で他の人とフォルダを共有する操作は、利用者が行う。
        await askYes('「' + shown + '」を共有のフォルダにしました。\n\n'
            + '続けて、クラウドのサービスで、このフォルダをグループの人と共有してください。'
            + '（いま開きますか）')
            ? revealAt(folder)
            : say('フォルダを右クリック→「グループへ招待」から後でも設定できます');
    } catch (e) {
        say('できません: ' + why(e));
    }
}

/// 利用者の名前を取得する。**名前の入力欄は設定画面に置かない。** 一度しか使わない入力欄を、毎日見る画面に
/// 置く必要は無いため。**必要になったときに一度だけ**確認して、保存しておく。
///
/// 名前は**履歴に記録する**（ノートには書かない）ので、相手の amber が
/// 「Taketan が足しました」と表示できる。名前は入力しなくてもよい。その場合は
/// 「だれか」と表示するだけで、共有そのものは動作する。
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

/// 開いているノートを、共有のフォルダへ移す、または共有のフォルダから戻す。
///
/// **共有のフォルダが無ければ作成する。** 「共有する」を押下した人に、その前に「フォルダを
/// 作る」と「フォルダにする」を押下させない。利用者の目的は共有することであって、
/// フォルダを作ることではないため。
async function cmdToShare() {
    if (!state.open) return;
    const back = state.open.shared;
    if (back) {
        // **元のフォルダへ戻す。** 元のフォルダの記録が無ければ、
        // いちばん上へ戻す。記録する仕組みを入れる前に共有へ移したノートもあるため。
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
    // 共有のフォルダは、**そのノートと同じ保存ディレクトリにあるもの**を優先する。別の保存
    // ディレクトリの共有のフォルダへ移すと、画像と履歴が一緒に移らないため。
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
        } catch (e) { say('できません: ' + why(e)); return; }
    } else {
        const ok = await askYes('「' + (state.open.title || stem()) + '」を「'
            + (to === rootOf(to) ? 'すべて' : to.split('/').pop()) + '」へ移して共有しますか');
        if (!ok) return;
    }
    await moveNote(to, { from: state.open.book || root });
}

/// このノートが共有へ移る前にあったフォルダ（絶対パス）を返す。**記録が無ければ空を返す**（いちばん
/// 上へ戻す、という従来の動作になる）。
///
/// 記録したフォルダが、すでに無いことがある（削除した・名前を変えた）。
/// **存在しないフォルダへは戻さない。** 移動に失敗して止まるより、いちばん上へ戻すほうがよいため。
function homeOf(note) {
    if (!note || !note.path) return '';
    const home = (state.came || {})[note.path];
    if (!home) return '';
    return home === rootOf(note.path) || state.books.includes(home) ? home : '';
}

/// ノートを共有のフォルダへ移す（`to`）、または共有から外して戻す（`to` が空ならいちばん上）。
///
/// `opts.from` があれば、**移す前にあったフォルダを記録する。** 共有から外すときに
/// そこへ戻せるようにするため。`opts.home` は戻した先のフォルダで、完了の文言に表示するために保持する。
async function moveNote(to, opts) {
    try {
        // `to` は絶対パスである（保存ディレクトリそのものなら、そのいちばん上を表す）。
        const was = state.open.path;
        const root = rootOf(was);
        const r = await moveOp(was, to);
        // **元のフォルダは、移動に成功してから記録する。** 移動に失敗したときの記録が残ると、次に
        // 共有から外した人のノートが、意図しないフォルダへ移されるため。
        // 記録は保存ディレクトリごとにある。別の保存ディレクトリへ移したときは
        // 記録しない（移動先の保存ディレクトリの記録には、移動元のパスを書けないため）。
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
        // **移動先の有無では、共有したか外したかを判定できない。** 共有から外すときの `to` も、
        // 元のフォルダが入るので空ではないため。`opts.forget` で判定しないと、
        // 共有から外したのに「共有しました」と表示する。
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

/// フォルダを一つ作成する。`under`（絶対パス）があれば、その下に作成する。無ければ
/// **いま表示している保存ディレクトリ**のいちばん上に作成する。作成したフォルダの絶対パスを返す。
///
/// **「/」を入力させない。** 「仕事/2026」と書けば階層になる、という方法は書き方を
/// 知っている人しか使えないため。下の階層は、親のフォルダを右クリックして作成する。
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

/// フォルダの変更を監視できなかった場合は、そのことを表示する。
///
/// **表示しないと、誰も気づけないため。** 監視できないフォルダはある（ネットワーク
/// 越しのフォルダ・権限が無いフォルダ）。その場合 amber は外部での変更の通知を
/// 受け取らずに動作するので、二台で同じフォルダを編集していて片方が古い
/// ままになっても、利用者には分からない。フォルダを開かない理由にはならないので、**表示して
/// そのまま続ける。** 監視の結果を知っているのはこの関数なので、表示もこの関数が行う
/// （同梱する側が独自に表示する必要が無いようにするため）。
function sayIfBlind(got) {
    if (got === true || got === undefined) return;
    const why2 = got && got.why;
    say('このフォルダの変更を検知できません' + (why2 ? '（' + why2 + '）' : '')
        + '。ほかの端末やアプリで変更した内容は、開き直すと表示されます');
}

/// ゴミ箱の無い保存場所の一覧（記録したもの）。
///
/// **一度ゴミ箱へ入れられなかった場所では、次からは最初の確認でそのことを伝える。**
/// `Documents` が OneDrive へ移されている環境では、ゴミ箱へ入れる処理が毎回失敗する。
/// そこで確認を2回続けると、削除するたびに利用者が2回答えることになるため。
/// 分かっているなら、最初の1回で正しく確認すればよい。
///
/// 保存場所ごとに記録する。別の保存場所にはゴミ箱があることがあるため。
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
    // **ゴミ箱が無いと分かっているなら、初めからそう訊く。**
    // 「ゴミ箱へ入れますか」→「入れられません」→「では消しますか」と確認すると、
    // 最初の確認の内容が誤っていたことになるため。
    const first = noBin()
        ? '「' + name + '」を消しますか（ここには' + BIN + 'が無いので、戻せません）'
        : '「' + name + '」を' + BIN + 'へ入れますか';
    // 確認する**前に**ゴミ箱が無いと分かっていたかを保持する。失敗したあとで確認し直すかどうかを、
    // この値で決めるため（すでに同意を得ているなら、二度は確認しない）。
    const knew = noBin();
    if (!await askYes(first)) return;
    // **削除せずに、ゴミ箱へ入れる。** core の `delete` はファイルを削除する（iPhone には
    // ゴミ箱が無いため）。デスクトップ版では、元に戻せない削除は避けるため。
    const path = state.open.path;
    // **戻り値は、真偽値でも理由つきのオブジェクトでも受け取る。** 同梱する側には `false` を返す
    // ものと、`{ ok:false, why }` を返すものがあるため。どちらの場合も
    // 利用者には理由を表示する。理由が無いときだけ、理由を省いた文言を表示する。
    const done = await toBin(path);
    if (done !== true) {
        // **断られたら、行き止まりにしない。** つまり、ゴミ箱へ入れられなかった場合も、削除の手段を用意する。
        //
        // Windows の会社の端末では `Documents` が OneDrive へ移されている
        // ことがあり（Known Folder Move）、そこにはゴミ箱が無い。
        // その場合は `Failed to perform delete operation` で失敗する。ネットワークの
        // 保存場所も同じである。ここで何もしないと、**そのノートは削除できなくなるため。**
        //
        // **削除は、確認してから行う。** 元に戻せることはゴミ箱が保証していたので、
        // ゴミ箱が無い場合は、元に戻せないことを確認の文言に表示してから削除する。
        // **ダイアログは Markdown の記号を解釈しない。** ここは `textContent` なので、
        // `**戻せません**` と書くと `*` が4つそのまま表示される。
        // 強調したいことは、文言で強調する。
        const why2 = done && done.why;
        markNoBin(true);
        if (!knew) {
            // 初めて失敗したときだけ、ここで確認する。二回目からは、最初の確認で
            // 「戻せません」と表示したうえで「はい」を得ているため。
            const go = await askYes(BIN + 'へ入れられませんでした'
                + (why2 ? '（' + why2 + '）' : '')
                + '。このまま消しますか。もう戻せません');
            if (!go) return;
        }
        try {
            await ask('delete', { path });
        } catch (e) {
            say('消せません: ' + why(e));
            return;
        }
    } else {
        // ゴミ箱へ入れられたので、この場所にはゴミ箱がある。以前に失敗した記録があっても、記録を直す。
        if (noBin()) markNoBin(false);
    }
    state.open = null;
    state.dirty = false;
    applyView();
    await reload({ quiet: true });
    say(BIN + 'へ入れました');
}

/// 通知の設定。**通知の設定はデスクトップ版でもできる。通知を出すのは主に iPhone 版である。**
///
/// デスクトップ版は閉じている時間のほうが長く、閉じている間の通知は表示できないため。
/// デスクトップ版が通知を出すのは「開いている間に来た時刻の分」だけである。同じフォルダを参照している
/// iPhone 版は、アプリを閉じていても通知を出す。
async function cmdRemind() {
    const kind = await askPick('いつ知らせるか', [
        { name: '一度だけ知らせる', value: 'once' },
        { name: '毎日', sub: '例: 09:00', value: 'daily' },
        { name: '毎週', sub: '例: 月 09:00', value: 'weekly' },
        { name: '毎月', sub: '例: 1 09:00', value: 'monthly' },
        { name: '（やめる）', value: 'off' },
    ], '通知は iPhone に届きます（このアプリを開いているあいだは、ここでも通知します）');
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
            // **ファイルと同じ文字にする。** 画面が保持している文字は最後の改行が
            // 無いので、そのまま書き出すと**元のノートと1バイト異なるため。**
            // 選択肢に「ノートそのまま」と表示している以上、内容を一致させる。core も保存の際に同じ改行を1文字足している。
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

/// **画像を、書き出す 1 つの HTML の中へ埋め込む**（依頼 435）。
///
/// メニューは「1 つで完結」と表示しているため、画像を `attachments/…` のような
/// **隣のファイルを指すパス**のままにしない。パスのままの HTML を人に送ると、
/// 受け取った側では画像が表示されないため。
///
/// 読み込めない画像は、パスのまま残す。消すと「あったはずのものが無い」状態に
/// なり、そのほうが原因を特定しにくいため。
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

/// 1 つのファイルで完結する HTML を作成する。
///
/// **外部のファイルを参照しない。** 字体は、開く環境にあるものだけを指定する。
/// 別の環境で開いても文字の形が崩れないようにするため。画像は `inlinePictures` が
/// HTML の中へ埋め込んである。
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

/// フォルダに付けられる十一色。**色の表は core から取得する。**
///
/// デスクトップ版と iPhone 版（`Colouring.palette`）がそれぞれ表のコピーを持つと、
/// 片方だけ直したときに色がずれる。iPhone 版で付けた色が Mac で別の色に
/// 表示されないように、表は core の一か所だけに置くため。
let PALETTE = [];

async function loadPalette() {
    try {
        const r = await ask('palette', {});
        PALETTE = (r.colors || []).map((c) => [c.hex, c.name]);
    } catch {
        // 色の表を取得できない場合は、色を付けられないだけにする。デスクトップ版の起動は止めないため。
        PALETTE = [];
    }
}

/// フォルダに色を付ける。**利用者がフォルダを右クリックしたときだけ呼ぶ。**
///
/// ⚙ のメニューから呼ぶと、どのフォルダが対象なのかが画面に表示されない。
/// 対象のフォルダを利用者が自分で指定できるように、右クリックのメニューに置くため。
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

/// バックアップ。**利用者にバックアップの範囲を選択させる。**
///
/// 範囲は四つ（すべて／フォルダ一つ／タグの付いたもの／このノート 1 つ）で、
/// iPhone 版と同じ選択肢を出す。同じ操作が端末によって異なることを防ぐため。
///
/// zip の名前には、中に何が入っているかを書く（`仕事-2026-09-06.zip`）。
/// 名前がすべて `backup.zip` だと、利用者がどれがどれかを区別できないため。
async function cmdBackup() {
    const here = state.dest.kind === 'book' ? state.dest.what : '';
    // zip には保存ディレクトリ一つぶんが入る。保存ディレクトリが二つ以上ある場合は、「すべて」も保存ディレクトリごとに出す。
    const items = state.places.map((p) => ({
        name: 'すべて' + (manyPlaces() ? '（' + p.name + '）' : ''),
        sub: 'ノートも画像も、まるごと一つに', value: ['all', p.dir, p.dir],
    }));
    for (const b of state.books || []) {
        items.push({ name: 'フォルダ: ' + bookLabel(b), sub: b === here ? 'いま見ているところ' : '', value: ['book', relOf(b), rootOf(b)] });
    }
    // タグは使われている件数の多い順（`tagsOf`）に並べる。残したいまとまりが
    // 一覧の上のほうに表示されることが多いため。
    // タグは**いま表示している保存ディレクトリ**の中から集める。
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

/// 保存ディレクトリの外にある .md を、ノートとして取り込む。
///
/// iPhone 版と同じ機能をデスクトップ版にも置く。この機能が無いと、ほかのアプリから
/// 書き出した .md を、利用者が Finder で保存ディレクトリへ自分でコピーするしかないため。
///
/// **上書きせず、元のファイルも動かさない。** 同じ名前のノートがある場合は
/// `週報-2.md` にして両方残す。判断は core の `notebook::bring` が行う。
/// デスクトップ版と iPhone 版で別々に書くと、同じノートが端末によって別の名前で入るため。
/// 名前を変えた件数は数えて表示する。表示しないと、利用者は開いたノートが
/// 取り込んだものか、前からあったものかを区別できないため。
async function cmdBring() {
    const files = await window.amber.pickFiles([{ name: 'ノート', extensions: ['md', 'markdown', 'txt'] }]);
    if (!files || !files.length) return;
    try {
        // 取り込む先は、いま表示している保存ディレクトリの最上位のフォルダとする。
        const r = await ask('bring', { files, to: rootOf(hereDir()) });
        await reload({});
        // **取り込めなかった件数も表示する。** 十件選んで八件だけ取り込めた場合に
        // 何も表示しないと、利用者は二件が取り込まれていないことに気づけないため。
        const re = r.renamed ? '（' + r.renamed + ' 件は名前を変えました）' : '';
        const no = r.failed ? '。' + r.failed + ' 件は入れられませんでした' : '';
        say(r.put + ' 件をインポートしました' + re + no);
    } catch (e) {
        say('インポートできません: ' + why(e));
    }
}

// OneNote を取り込む（依頼 621）

/// 実行中の取り込み。**ダイアログを閉じても取り込みは続ける。**
/// 大きいノートブックは数分かかり、そのあいだ利用者にダイアログを表示させ続けないため。
/// 利用者がもう一度 ⚙ から開くと、進み具合のダイアログを再び表示する。
let oneRun = null;
/// 進み具合のダイアログを表示しているか（表示している場合は、ページを一つ書くたびに描き直す）。
let oneOpen = false;
let oneShown = 0;

/// OneNote を取り込む。**読み込みと書き出しはエンジン**（`amber_core::onenote`）が行う。
/// この関数は、利用者に取り込むものを選択させ、進み具合を表示するだけである。
async function cmdOneNote() {
    if (oneRun && !oneRun.over) { oneShow(); return; }
    const known = await window.amber.knownDirs();
    const from = await pickOneNote(known);
    if (!from) return;
    const to = await oneNoteOut(known);
    if (!to) return;
    await runOneNote(from, to);
}

/// 取り込むファイルを選択させる。ドキュメント・ダウンロード・デスクトップの直下にある
/// `.onepkg` を先に並べる。OneNote から書き出したファイルは、これらの場所にあることが多いため。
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

/// 書き出し先を選択させる。**一度選択された書き出し先は保存する**（`onenoteOut`）。
///
/// 保存した書き出し先が**どの保存ディレクトリの中にも無くなっていた場合は、もう一度選択させる。**
/// 利用者が ⚙「保存ディレクトリ」から外したフォルダには、書き出さないため。
/// また、保存ディレクトリの外に書き出したノートは左の列に表示されないため。
async function oneNoteOut(known) {
    // **区切りは `/` と `\\` の両方で判定する。** `placeOf` は `/` だけで判定するため、
    // Windows のパスはどの保存ディレクトリの中にも無いと判定される。その結果、毎回
    // 書き出し先を訊いたうえに、入れ子の保存ディレクトリを作ってしまうため。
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
        // **読み込めなかったことは、ダイアログに表示する。** 下のラベルは 2 秒で消えるため、
        // ラベルだけで知らせると、利用者には何も起きなかったのと区別できないため。
        // **ダイアログを閉じていた場合も、もう一度開いて結果を表示する。**
        run.title = '「' + run.name + '」を取り込めませんでした';
        run.trouble = oneTrouble(why(e));
        oneShow();
        return;
    }
    run.rows = (got.units || []).map((u) => ({
        name: [...(u.groups || []), u.name].join('／'), pages: u.pages, state: 'wait',
    }));
    // **読み込めなかった `.one` は、行とは別に保持する**（依頼 715）。
    // 行の番号は core の `units` と一対一で対応し、`onenote_write` にそのまま渡す。
    // 行に混ぜると、書き出すセクションが一つずれるため。
    run.skipped = got.skipped || [];
    run.failed += run.skipped.length;
    if (!run.rows.length) {
        run.over = true;
        window.amber.onenote('onenote_close', { key: got.key }).catch(() => {});
        if (run.skipped.length) {
            // 一つも読み込めなかった場合。**どのファイルがなぜ読み込めなかったかは、下の行に表示される。**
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
            // **一つのセクションを書き出せなくても、残りは書き出す。** 書き出せなかったセクションは行に表示する。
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

/// 読み込めなかった理由を、利用者が読める文に変換する。**先頭のパスは除く。**
/// エラーの先頭には `C:\\Users\\…\\x.one を開けません:` が付いており、そのままでは
/// ダイアログの幅で理由の部分が切れて表示されないため。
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

/// 進み具合のダイアログ。**ダイアログを閉じても取り込みは止まらない**（ダイアログにもそう表示する）。
function oneShow() {
    const run = oneRun;
    if (!run) return;
    const mark = { done: '✓ ', now: '▸ ', fail: '✗ ', wait: '　' };
    const items = run.rows.map((r) => ({
        name: mark[r.state] + r.name,
        sub: r.state === 'fail' ? '書けませんでした: ' + r.why : r.pages + ' ページ',
        value: ' row',
    }));
    // **読み込めなかった `.one` も並べる**（依頼 715）。フォルダの中の一つが読み込めなくても、
    // 残りは取り込み、読み込めなかったファイルをここに表示する。
    // ファイルの大きさも表示する。大きさと失敗の関係を、利用者と開発者が確認できるようにするため。
    for (const sk of run.skipped || []) {
        items.push({
            name: '✗ ' + sk.name,
            sub: '読めませんでした（' + sizeWords(sk.bytes) + '）: ' + sk.why,
            value: ' row',
        });
    }
    // **読み込んでいるあいだも、行を一つ表示する。** タイトルだけのダイアログでは、
    // 処理が止まっているのか動いているのかを利用者が区別できないため。
    if (!run.over && !run.rows.length) {
        items.push({ name: '▸ 読んでいます', sub: '大きいノートブックは数分かかります', value: ' row' });
    }
    // **理由と元の文言は、横に並べずに一行ずつ表示する。** 行の補足欄は一行で切れるため。
    // 対処の説明は、切れずに表示される下の補足欄（`foot`）に表示する。
    if (run.trouble) {
        items.push({ name: '✗ ' + run.trouble.what, value: ' row' });
        // 元の文言も表示する。問い合わせの際に利用者がこの文言を伝えると、原因を特定できるため。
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

/// バックアップから復元する。
///
/// **いまあるノートは消さない。** 復元の目的は消えたノートを取り戻すことで、
/// いま書いているノートを捨てることではないため。同じ名前のノートがある場合は
/// **いまのノートを残し**、残した件数を表示する。表示しないと、利用者は復元した
/// つもりのノートが戻っていないことに気づけないため。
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
