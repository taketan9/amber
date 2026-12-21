'use strict';
// 表示画面の操作：保存までの流れ・表のセルの移動と表のボタン・書式の適用・コードブロック。

/// このデスクトップ版の「表示」画面を、上の切り出しに繋ぐ薄い包み。
///
/// **切り出しの範囲の外に置く。** iPhone 版が使うのは上の切り出しの範囲だけで、この関数は
/// `el('read')` と `state` を参照する。範囲の中に置くと、iPhone 版のバンドルに
/// 「呼び出すと例外が発生する関数」が入るため。
function armRead() {
    // ロックしたノートでは、画面を入力欄にしない（依頼 629）。見た目で入力を止めるのでは
    // なく、入力できる状態そのものにしない。
    armPaper(el('read'), whole(), !!state.open && view !== 'write' && canEdit());
    // ほかの人が変更した行の背景色は、再描画するたびに付け直す。背景色のクラスは再描画で消えるため。
    paintIncoming();
}

function readToMd() {
    return paperToMd(el('read'), state.head);
}

/// 表示画面の文字を Markdown に戻せない状態かどうか（PAPER.ja.md 六章の戊）。
let readStuck = false;

/// 表示画面を描いた直後（または最後に保存した時点）の文字。`of` はそのノートのパス。
let readBase = null;

/// 画面・ノート・タブを切り替えてよいかを返す（PAPER.ja.md 六章の戊）。
///
/// 表示画面の文字を Markdown に戻せない場合は、切り替える前に確認する。切り替えると
/// 表示画面を作り直すため、画面にだけある文字が失われる。通知せずに失わないためである。
async function mayLeaveRead() {
    if (!leaveLoses()) return true;
    return askYes('切り替えると、入力した文字が失われます。文字をコピーしましたか。');
}

/// 今切り替えると、表示画面にだけある文字が失われるかを返す。
function leaveLoses() {
    return !(view === 'write' || !readCurrent() || readToMd() !== null);
}

/// 二つの文字が同じノートとみなせるかを返す。**末尾の空行の数だけは比較しない。**
/// 末尾の空行の数は表示画面が自動で決めている（`tailStop`）ため、その差は
/// 利用者が書き換えた結果ではない。
function sameNote(a, b) {
    return String(a).replace(/\n+$/, '') === String(b).replace(/\n+$/, '');
}

/// 利用者が入力したら、入力が止まってからファイルへ書き戻す。
function readChanged() {
    if (syncing || view === 'write' || !state.open) return;
    state.dirty = true;
    el('state').textContent = '書きかけ';
    drawSaveNow();
    drawStrip();
    clearTimeout(readTimer);
    // **待ち時間が切れた時点で変換中なら、さらに待つ。** タイマーを掛け直すだけで、書き戻しはしない。
    // 未確定の文字を保存しないため（`composing` のコメントを参照）。
    readTimer = setTimeout(function again() {
        if (composing) { readTimer = setTimeout(again, 700); return; }
        syncRead();
    }, 700);
}

/// チェックボックスの行で押下した Enter を、`checkEnter` に渡す。**判断は切り出しの範囲の関数で行う。**
/// iPhone 版も同じ関数を呼ぶため、端末によって動作が異なることがない。
el('read').addEventListener('keydown', (e) => {
    if (!isEnter(e) || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey) return;
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !el('read').contains(n)) return;
    // **コードブロックの中では、最初にこの処理を行う**（依頼 644）。`⇧` が付いていても
    // 同じ処理とする。コードブロックの中に `<br>` を入れる意味は無いため。
    if (checkFenceReturn(el('read'))) { e.preventDefault(); readChanged(); return; }
    // **範囲を選択している場合は、先に選択した範囲を削除する**（依頼 770・本人が決めた）。そのあと、
    // 削除した位置で Enter を押下した場合と同じ処理をする。ブラウザの既定の動作に任せると、
    // 複数のブロックにまたがる選択では新しい行ができず、見出しから選択すると文字が削除されないため。
    // 表の複数のセルを選択している場合は、何も起きない（PAPER.ja.md 六章の B-6）。セルに改行は書けないため。
    if (cellSpan(el('read'))) { e.preventDefault(); return; }
    if (cutSpan(el('read'))) {
        e.preventDefault();
        let at = getSelection()?.anchorNode;
        if (at && at.nodeType === 3) at = at.parentElement;
        const line = lineAt(el('read'));
        const li = line && line.tagName === 'LI' ? line : null;
        if (!(li ? checkEnter(li) : false) && !quitEnter(at) && !checkReturn(el('read'))
            && !quoteEnter(el('read')) && !padEnter(el('read'))) {
            document.execCommand('insertParagraph');
        }
        readChanged();
        return;
    }
    // **`⇧Enter` は段落の中の改行とし、Enter は新しい段落とする**（本人の決定）。
    // Word・Google ドキュメント・Notion と同じ操作で使えるため。
    if (e.shiftKey) {
        if (checkSoftReturn(el('read'))) {
            e.preventDefault();
            readChanged();
            return;
        }
        // **見出しと箇条書きの項目の中では、Enter と同じ動作にする**（`PAPER.ja.md` 六章の乙）。
        // 既定の動作に任せると `<br>` が見出しの中に入り、`# 見⏎出し` の形で
        // ファイルに残るため。下の Enter と同じ処理を呼び、どの処理も
        // 対象としない場合は、段落を分ける既定の動作を明示して呼ぶ。
        const line = lineAt(el('read'));
        if (!line || !(line.tagName === 'LI' || /^H[1-6]$/.test(line.tagName))) return;
        const li = line.tagName === 'LI' ? line : null;
        e.preventDefault();
        if (!(li ? checkEnter(li) : false) && !quitEnter(n) && !checkReturn(el('read'))) {
            document.execCommand('insertParagraph');
        }
        readChanged();
        return;
    }
    const li = n.closest('li');
    if (!(li ? checkEnter(li) : false) && !quitEnter(n) && !checkReturn(el('read')) && !quoteEnter(el('read'))
        && !padEnter(el('read'))) return;
    e.preventDefault();
    readChanged();
});

/// 入力した文字を、書式の外へ出す。**文字を入力する直前に caret を書式の外へ出す。**
/// 書式を付けた直後に選択範囲を動かすと、続けて ⌘I を押下して書式を重ねられなくなるため。
/// IME の場合は変換の開始時に出す。変換の途中で選択範囲を動かすと、変換そのものが壊れるため。
el('read').addEventListener('beforeinput', (e) => {
    if (e.isComposing || e.inputType !== 'insertText' || e.data == null) return;
    // **範囲を選択して入力した場合は、先に選択した範囲を削除する**（依頼 770）。Backspace と同じ削除のしかたにするため。
    if (cutSpan(el('read'))) {
        e.preventDefault();
        typeIn(e.data);
        readChanged();
        return;
    }
    if (shapeNow(el('read'), e.data)) {
        e.preventDefault();
        readChanged();
        return;
    }
    if (!outOfDress()) return;
    e.preventDefault();
    document.execCommand('insertText', false, e.data);
    readChanged();
});
/// **日本語入力で、範囲を選択して変換を始める場合も、先に選択した範囲を削除する**（依頼 770）。
/// 変換の開始（`compositionstart`）では既に変換が始まっていて、DOM を変えると変換が中断される
/// おそれがある。そのため、変換が始まる前のキー入力（`keyCode` が 229 で、まだ変換中でないもの）で削除する。
el('read').addEventListener('keydown', (e) => {
    if (e.keyCode !== 229 || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (cutSpan(el('read'))) readChanged();
});
// 日本語入力（変換中）

el('read').addEventListener('compositionstart', () => {
    composing = true;
    outOfDress();
});
el('read').addEventListener('compositionend', () => {
    composing = false;
    // **確定した時点では再描画しない。** 再描画すると caret の位置が変わるため。
    // 「入力している間は再描画しない」という決まりに含まれる。通常の待ち時間で書き戻すだけとする。
    readChanged();
    if (drawAfter) { drawAfter = false; readSoon(); }
});

/// Backspace と Delete を処理する。行頭の Backspace は、記号を一つ外す（`checkBack`）。
/// 範囲を選択している場合は `checkCut`、行末の Delete は `checkDel` が処理する。
/// **変換中は何もせず、キーを IME に渡す**（`PAPER.ja.md` 六章の丁）。
el('read').addEventListener('keydown', (e) => {
    if (!['Backspace', 'Delete'].includes(e.code) || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // 範囲を選択して削除する場合は、表を壊さず、どの操作でも同じ削除のしかたにする処理を先に適用する（`cutSpan`）。
    if (cutSpan(el('read'))) { e.preventDefault(); readChanged(); return; }
    if (e.code === 'Delete') {
        // **コードブロックのすぐ上の行末では、何もしない**（`checkDel`）。既定の動作では
        // コードブロックを丸ごと削除して下の段落とつなげてしまうため。
        if (checkDel(el('read'))) e.preventDefault();
        return;
    }
    if (!checkBack(el('read'))) return;
    e.preventDefault();
    readChanged();
});

/// 矢印キーでは、caret を置けないブロックを飛び越える（`checkArrow`）。
///
/// **変換中はキーを IME に渡す。** 変換中は、このキーで文節の区切りが動くため。
el('read').addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.code];
    if (!dir || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;   // 範囲の選択と単語・行単位の移動は既定の動作のまま
    if ((dir === 'down' || dir === 'up') && checkCellArrow(dir)) { e.preventDefault(); return; }
    if (!checkArrow(el('read'), dir)) return;
    e.preventDefault();
});

/// **表の中の上下の矢印キーは、見た目どおり真下・真上のセルへ caret を移す**（依頼 559・本人）。
///
/// 既定の動作は「次の文字へ」のため、2×2 の表の左上で下を押すと**右上**のセルへ移る。
/// 表は格子の形に表示されているのに、caret の移動だけが一列に並んだ文字の順になるため、
/// Tab が「次のセルへ」移るのと同じ理由で、表示されている形に合わせる。
///
/// **セルの中で行が折り返している場合は、まずセルの中で移動する。** 一行に
/// 見えて実際は二行のことがあるため、caret がセルの最後の行にある
/// 場合だけ下の行のセルへ移す（上の場合は最初の行にあるときだけ）。
///
/// この関数は caret を表の外へは出さない。最後の行より下と最初の行より上は既定の動作に任せる
/// （`checkArrow` が表そのものを飛び越える）。
function checkCellArrow(dir) {
    let n = getSelection()?.anchorNode;
    if (!n) return false;
    if (n.nodeType === 3) n = n.parentElement;
    const cell = n?.closest?.('td, th');
    if (!cell || !el('read').contains(cell)) return false;
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(cell).lineHeight) || r.height || 16;
    // **一行だけのセルでは、常に隣の行のセルへ移す**（ほとんどのセルが該当する）。折り返して
    // いるセルだけ、まずセルの中で移動する。折り返しはセルの高さで判定する
    // （余白の大きさに依存しないため）。
    const many = box.height > line * 1.8;
    if (many && dir === 'down' && r.bottom && r.bottom < box.bottom - line) return false;
    if (many && dir === 'up' && r.top && r.top > box.top + line) return false;
    const table = cell.closest('table');
    const rows = [...table.rows];
    const at = rows.indexOf(cell.parentElement);
    const to = rows[at + (dir === 'down' ? 1 : -1)]?.cells[cell.cellIndex];
    if (!to) return false;
    landInCell(to);
    return true;
}

/// Tab / Shift+Tab は、箇条書きの中では階層を変え、箇条書きの外ではインデントする（`checkTab`）。
/// 表の中の Tab は、次のセルへ移る。表の中では、この表の処理を先に適用する。
/// **表の入力は「セルからセルへ」と進めるもので、行ごとに入力するものではない。** 既定の Tab は
/// フォーカスを画面の外へ移すため、入力の途中で表から外れてしまう。
/// 最後のセルで押下した場合は**行を一つ追加する**。行の追加方法を利用者に探させないため。
/// **変換中はキーを IME に渡す。** 変換中は、このキーで文節の区切りが動くため（`PAPER.ja.md` 六章の丁）。
el('read').addEventListener('keydown', (e) => {
    if (e.code !== 'Tab' || imeBusy(e)) return;
    // caret の位置は、テキストノードの場合とセルそのものの場合がある。
    // 片方だけを調べると、caret をセルの末尾に置いたときだけ動作しないため。
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    const cell = e.target.closest?.('td, th') || n?.closest?.('td, th');
    if (!cell || !el('read').contains(cell)) {
        // **表の外の場合。** フォーカスを画面の外へ移さない。`checkTab` が処理した場合は既定の動作を止める。
        if (!checkTab(el('read'), e.shiftKey)) return;
        e.preventDefault();
        readChanged();
        return;
    }
    e.preventDefault();
    const table = cell.closest('table');
    const cells = [...table.querySelectorAll('th, td')];
    const at = cells.indexOf(cell);
    const to = cells[at + (e.shiftKey ? -1 : 1)];
    if (to) { landInCell(to); return; }
    if (e.shiftKey) return;
    // 最後のセルの場合は、行を追加して、その行の先頭のセルへ移る。
    const body = table.tBodies[0] || table;
    const wide = (table.tHead?.rows[0] || body.rows[0])?.cells.length || 1;
    const row = body.insertRow();
    for (let n = 0; n < wide; n++) {
        // 空のセルは、表示する側によっては消えるため、全角空白で埋める（表の
        // ツールバー（`tableDo`）と同じ埋め方）。
        row.insertCell().textContent = '　';
    }
    landInCell(row.cells[0]);
    readChanged();
});

function landInCell(cell) {
    const r = document.createRange();
    r.selectNodeContents(cell);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 表示画面の DOM を文字に戻して、通常の保存の処理で保存する。
///
/// **再描画しない。** 入力の途中で再描画すると、caret の位置が変わるため。
/// 画面は既に入力したとおりの表示になっているので、再描画する必要も無い。
async function syncRead(leaving) {
    if (syncing || !state.open || !editor) return;
    // **変換の途中なら、書き戻さない。** 未確定の文字は、まだ利用者が確定した文字ではないため。
    // 確定してから改めて書き戻す（`composing` のコメントを参照）。
    //
    // **ただし、ノートを去るときは別とする**（依頼 558）。変換の途中で一覧の別のノートを
    // 押下したときに、ここで何もせずに戻ると、**入力した文字がどこにも保存されずに
    // 消える**ため。日本語を入力する人は「一区切り入力して、まとめて変換する」ため、
    // 一度に消える量が大きい。一覧のノートは `mousedown` で開く（依頼 477）ため、
    // **変換の確定は押下のあとに来る**。確定を待つと間に合わないため、画面に表示されている文字をそのまま取得する。
    // 未確定の文字は読みの仮名のまま保存されるが、**消えるよりはるかによい。**
    if (composing && !leaving) return;
    // **画面の文字が、いま開いているノートのものでない場合は書き戻さない。**
    // 書き戻すと、前のノートの文字を今のノートへ書くことになるため（`readDrawn`）。
    //
    // 同じ確認で、**空の画面**からも書き戻さない。コード画面だけを使って
    // いる利用者の表示画面は一度も描画されず、空の画面を文字に戻すと `"\n"` になる。
    // その結果、「一文字のノートに書き換えられた」として保存されるため。
    // 描画していない画面にはラベル（`data-of`）も無いので、ここで止まる。
    // **確認は一か所だけで行う。** 二か所に置くと、片方だけを直したときに必ず結果が異なるため。
    if (!readCurrent()) return;
    const body = readToMd();
    if (body === null) {
        // **何も通知せずに止めない。** 入力した文字が消えたように見えるのが、いちばん悪いため。
        // 表示は1回だけにする（PAPER.ja.md 六章の戊）。書き戻しは 700ms ごとに試すため、毎回表示すると
        // 入力の邪魔になる。状態の表示欄は、次に保存できるまで「保存できません」のままにする。
        if (!readStuck) {
            readStuck = true;
            say('保存できません。入力した文字は画面にだけ表示されています。'
                + '文字を選択してコピーしてから、「コード」画面で直してください。');
        }
        el('state').textContent = '保存できません';
        drawSaveNow();
        return;
    }
    readStuck = false;
    // 描いた直後から画面が変わっていない場合は保存しない。開いただけのノートを書き換えないため。
    if (readBase && readBase.of === state.open.path && readBase.md === body) return;
    // **末尾の空行の数だけが異なる場合は、変更とみなさない。**
    //
    // 表示画面は末尾に常に空の段落を一つ置く（`tailStop`）。表や罫線で
    // 終わるノートにも caret を置く場所が必要なため。そのため文字に戻すと、末尾の
    // 改行が元の文字より一つ多くなる。比較しないと、**参照しただけのノートが毎回「変更された」
    // ことになる**。その場合、ノートAを参照してBを開くとAが保存され、履歴が
    // 1 つ追加され、フォルダ全体の件数が数え直される。
    //
    // 末尾の空行の数は、表示画面では利用者が決められない（削除しても `tailStop` が
    // 追加し直す）。**利用者が決められないものの差では、保存を実行しない。**
    if (sameNote(state.head + body, whole())) return;
    syncing = true;
    try {
        loading = true;
        editor.setValue(body);
        loading = false;
        state.dirty = true;
        await save();
        readBase = { of: state.open.path, md: body };
        // 元の文字（`data-md`）をまだ持たないブロックに持たせる（`armPaper`）。再描画はしない。
        armRead();
        drawCount();
        if (tocOn) drawToc();
    } finally {
        syncing = false;
    }
}

/// 注記を挿入する。**種類は利用者に選択させる。** `> [!WARNING]` の書き方を覚えている人は
/// 少なく、覚えていなければ機能が無いのと同じため。
async function cmdAlert() {
    const kind = await askPick('どの注記', [
        { name: '備忘', sub: '覚えておくこと', value: 'NOTE' },
        { name: 'ヒント', sub: '知っていると楽なこと', value: 'TIP' },
        { name: '重要', sub: '見落とすと困ること', value: 'IMPORTANT' },
        { name: '注意', sub: '気をつけること', value: 'WARNING' },
        { name: '警告', sub: '取り返しがつかないこと', value: 'CAUTION' },
    // **絞り込みの欄は表示しない**（依頼 615・本人「絞り込みの入力欄は不要」）。
    // 五つの項目を絞り込む人はいないため、押下して選択するだけの一覧にする。
    ], 'GitHub でも同じ形で表示されます', true);
    if (kind === null) return;
    if (onRead()) {
        // **注記の見出しの行だけを挿入し、その中の入力できる行に caret を置く**（本人の決定）。
        // `> ` の行も書くと、次の保存で `>` に変わり、同期先に不要な差分が一度送られるため。
        await readSourceEdit((md) => (md.trim() ? md + '\n\n' : '') + '> [!' + kind + ']', null, 'inside');
        return;
    }
    put('> [!' + kind + ']\n> ');
}

// 表

/// caret が表の中にあるとき、表のすぐ上に表のツールバーを表示する。
///
/// **利用者に縦棒を数えさせない。** 文字で入力する表は縦棒を数え続ける必要があり、配置の行
/// （`:---` `---:`）の書き方はほとんどの人が覚えていないため。iPhone 版の表と同じ考え方で、
/// 縦棒の数の管理は amber が行う。
function tableBar() {
    const bar = el('tablebar');
    const cell = caretCell();
    if (!cell) { bar.hidden = true; return; }
    const table = cell.closest('table');
    const box = table.getBoundingClientRect();
    bar.hidden = false;
    bar.style.left = box.left + 'px';
    bar.style.top = Math.max(box.top - 34, 8) + 'px';
}

function caretCell() {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return null;
    let n = sel.getRangeAt(0).startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    const cell = n && n.closest ? n.closest('th, td') : null;
    return cell && el('read').contains(cell) ? cell : null;
}

/// 表のツールバーの処理。DOM を直接組み替え、そのあと `readToMd` が文字に戻す。
function tableDo(what) {
    const cell = caretCell();
    if (!cell) return;
    const table = cell.closest('table');
    const row = cell.parentElement;
    const at = [...row.children].indexOf(cell);
    const body = table.querySelector('tbody') || table;
    const rows = [...table.querySelectorAll('tr')];

    const blank = (tag) => {
        const c = document.createElement(tag);
        // **空のセルは全角空白で埋める。** 中身が空のセルは表示する側によっては
        // 消えてしまい、セルが消えた表は「作成に失敗した」ように見えるため。
        c.textContent = '　';
        return c;
    };

    if (what === 'row+') {
        const tr = document.createElement('tr');
        for (let i = 0; i < row.children.length; i++) tr.append(blank('td'));
        if (row.parentElement === body) row.after(tr);
        else body.prepend(tr);
    } else if (what === 'row-') {
        // 見出しの行は削除しない。削除すると表として成り立たなくなるため。
        if (row.parentElement !== body || rows.length <= 2) { say('この行は消せません'); return; }
        row.remove();
    } else if (what === 'col+') {
        for (const tr of rows) {
            const isHead = tr.children[0] && tr.children[0].tagName === 'TH';
            tr.children[at].after(blank(isHead ? 'th' : 'td'));
        }
    } else if (what === 'col-') {
        if (rows[0].children.length <= 1) { say('最後の列は消せません'); return; }
        for (const tr of rows) tr.children[at]?.remove();
    } else if (what.startsWith('align')) {
        const how = what.slice(6);
        for (const tr of rows) {
            const c = tr.children[at];
            if (!c) continue;
            if (how === 'left') c.removeAttribute('style');
            else c.setAttribute('style', 'text-align:' + how);
        }
    }
    readChanged();
    setTimeout(tableBar, 0);
}

// 表示画面の書式のボタンの処理

/// caret が最後にあった、最上位のブロック。
///
/// **ボタンを押下した時点では、caret の位置はもう取得できない。** 書式のボタンの列のボタンを押下すると
/// フォーカスはボタンへ移り、選択も解除される。そのとき `getSelection()` を呼んでも
/// 位置は返らず、挿入する内容はノートの末尾に入ってしまう（図がノートのいちばん下に入る原因）。
/// そのため、**caret が動いたときに位置を記録しておく**。
let caretAt = null;

document.addEventListener('selectionchange', () => {
    const box = el('read');
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return;
    let n = sel.getRangeAt(0).startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    if (!n || !box.contains(n)) return;
    // 文字と文字のあいだの位置（切り出しの範囲の `caretSpot`・依頼 461）と、ブロック（依頼 204）を記録する。
    // **二つは別のものを記録している。** 絵文字は前者の位置に挿入され、記号は後者のブロックに適用される。
    markCaret(box);
    while (n && n.parentElement !== box) n = n.parentElement;
    if (n) caretAt = n;
});

function caretBlock() {
    const box = el('read');
    const sel = getSelection();
    if (sel && sel.rangeCount) {
        let n = sel.getRangeAt(0).startContainer;
        if (n.nodeType === 3) n = n.parentNode;
        if (n && box.contains(n)) {
            while (n && n.parentElement !== box) n = n.parentElement;
            if (n) return n;
        }
    }
    // フォーカスが外れたあとは、最後に caret があったブロックを返す。そのブロックがまだ画面にある場合だけ。
    if (caretAt && box.contains(caretAt)) return caretAt;
    return box.lastElementChild;
}

/// 選択した文字の書式をその場で変える処理。
///
/// `execCommand` は古い API だが、**`contenteditable` で選択した範囲に
/// 書式を付ける方法は、現在も実質これしかない**。付くのは `<b>` や `<i>` で、
/// 文字に戻すときに `**` や `*` になる（`inlineToMd`）。
function readDress(cmd) {
    const box = el('read');
    box.focus();
    const sel = getSelection();
    const had = sel && !sel.isCollapsed;
    // **見出しは対象から除く。** 見出しは既に太字で表示される。見た目が変わらないのに
    // `## **見出し**` と記号だけが増えると、次の再描画で「何も変わって
    // いない」ように見えて、同期先では差分になるため。
    //
    // 選択した範囲が見出しだけなら、何もしない。見出しが含まれる場合は、見出しを
    // 除いた範囲に適用し直す。
    if (had && cmd === 'bold') {
        // 見出しを除いた範囲は、切り出しの範囲の関数（`dressRange`）が決める（依頼 777）。
        const r = dressRange(box);
        if (!r) return;                             // 見出しだけの場合は何もしない
        sel.removeAllRanges();
        sel.addRange(r);
    }
    document.execCommand(cmd);
    // **書式を付けたあと、caret を書式の外へ移動する。**
    //
    // 選択した範囲に `<strong>` を付けると、caret はその中に残る。
    // そのままでは、続けて入力した文字まで太字になる（「あああ だけ太字にしたいのに、
    // その後もずっと太字」）。範囲を選択していた場合だけ、付けたタグの**すぐ後ろ**へ
    // caret を移動する。選択していない場合は「ここから太字」の意味のため、そのままにする。
    if (!had) { readChanged(); return; }
    const now = getSelection();
    if (now && now.rangeCount) {
        let n = now.getRangeAt(0).endContainer;
        if (n.nodeType === 3) n = n.parentNode;
        const dress = n.closest ? n.closest('strong, b, em, i, del, s, strike, code') : null;
        if (dress && el('read').contains(dress)) {
            const r = document.createRange();
            r.setStartAfter(dress);
            r.collapse(true);
            now.removeAllRanges();
            now.addRange(r);
        }
    }
    readChanged();
}

/// ブロックの種類を変える処理（見出し・箇条書き・引用）。
///
/// **判断は切り出しの範囲の関数（`blockAs`）で行う。** 判断の内容は、同じボタンをもう一度押下すると外す、
/// 一行は見出しか箇条書きの項目のどちらか一つ、表のセルでは箇条書きにしない、の三つである。
/// iPhone 版も同じ関数を呼ぶため、端末によって動作が異なることがない。
function readBlockAs(what) {
    const box = el('read');
    box.focus();
    if (!blockAs(box, what)) { say('表の中では使えません'); return; }
    readChanged();
}

/// caret のある行にチェックボックスを付ける（`checkLine`・デスクトップ版と iPhone 版で共通の関数）。
function readCheck() {
    const box = el('read');
    box.focus();
    if (!checkLine(box)) { if (inCell()) say('表の中では使えません'); return; }
    readChanged();
}

/// caret が表のセルの中にあるかを返す（表示画面）。
function inCell() {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    const cell = n && n.closest ? n.closest('td, th') : null;
    return !!cell && el('read').contains(cell);
}

/// Markdown の文字そのものを書き換える処理（チェックボックス・リンク・表など）。
///
/// **いったん全体を文字に戻してから書き換え、再描画する。** 画面の DOM の上で書き換えようと
/// すると、チェックボックスや表のような「タグの構造が決まっているもの」を DOM の上で組み立て
/// 直すことになり、その部分だけ別の作り方が必要になるため。
async function readSourceEdit(change, node, stay, upto) {
    const box = el('read');
    // 書き換える対象は、通常は caret のあるブロックである。**図の編集画面を開く場合だけは
    // 別とする。** 右クリックは caret を動かさないため、右クリックされた要素を引数で渡す。
    const at = [...box.children].indexOf(node || caretBlock());
    if (at < 0) return;
    // **選択した範囲が二つ以上のブロックにまたがることがある**（依頼 644 の
    // コードブロック）。`upto` を渡すと、そこまでをまとめて `change` に渡し、
    // 返ってきた文字で置き換える。渡さない場合は、従来どおり 1 つのブロックだけを対象とする。
    const end = upto ? Math.max(at, [...box.children].indexOf(upto)) : at;
    const blocks = [...box.children].map((n) =>
        richBlock(n) ? n.dataset.md : (blockToMd(n) ?? ''));
    if (blocks.some((b) => b === undefined)) {
        say('この画面からは書き戻せません（図の元の文字が取れません）');
        return;
    }
    try {
        blocks.splice(at, end - at + 1, await change(blocks.slice(at, end + 1).join('\n\n')));
    } catch (e) {
        say('置けません: ' + why(e));
        return;
    }
    const body = blocks.filter((s) => s !== '').join('\n\n') + '\n';
    loading = true;
    // front matter の後ろの空行一つを、ここでも戻す。`readToMd` も同じ処理をしており、
    // ここだけ空行を詰めると、書式のボタンで一か所を直しただけのノートが**同期先で差分**になるため。
    editor.setValue(state.head ? '\n' + body : body);
    loading = false;
    state.dirty = true;
    await save();
    await drawRead();
    // **挿入したブロックの次に caret を置く。** 再描画で caret は消えるため、
    // 置き直さないと次に入力した文字がどこへ入るか分からない。
    //
    // `stay` の場合は、**その行の末尾に caret を残す**。チェックリストや引用は
    // 「この行をその形にする」ためのボタンで、押下した人はその行に入力を続けるため。
    // 次の行へ移すと、改行されたように見える（箇条書きは DOM を直接変更するので
    // そうならず、二つのボタンの動作が異なっていた）。
    landAfter(at, stay);
}

/// `n` 番目のブロックの次のブロックに caret を置く。
function landAfter(n, stay) {
    const box = el('read');
    const kids = [...box.children];
    let to = stay ? kids[n] : (kids[n + 1] || kids[kids.length - 1]);
    if (!to) return;
    // **ブロックの中に caret を置く。** 注記を挿入したら、その中の入力できる行に caret を置く。
    if (stay === 'inside') {
        to = kids[n + 1] || to;
        const inner = to.querySelector(':scope > p:not(.alert-h)');
        if (inner) to = inner;
        stay = false;
    }
    box.focus();
    const r = document.createRange();
    r.selectNodeContents(to);
    // その行に残る場合は行の末尾へ、次のブロックへ移る場合は先頭へ置く。
    r.collapse(!stay);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    caretAt = to;
    to.scrollIntoView({ block: 'nearest' });
}

const readMark = (kind, withWhat, stay) => readSourceEdit((md) =>
    ask('mark', { kind, with: withWhat || '', text: md }).then((r) => r.text), null, stay);

const readPut = (text) => readSourceEdit((md) => (md.trim() ? md + '\n\n' : '') + text);

/// 表示画面の「コードブロック」ボタンの処理。
///
/// **選択している文字があれば、それをコードブロックにする**（依頼 644・本人
/// 「文字を範囲選択した状態で『コードブロック』を押下すると、選択した文字じゃ
/// なく、その文字の下側にコードブロックがでてくる」）。
///
/// 太字も引用も選択した範囲に適用されるため、コードブロックも同じく選択した範囲に適用する。
///
/// **ブロック単位で囲む。** 段落の途中だけを選択しても、その段落全体がコードブロックに
/// なる。引用や箇条書き（`readBlockAs`）と同じ考え方で、ブロックの種類を
/// 変えるボタンはブロック単位で適用するため。二つ以上のブロックにまたがって選択した場合は、まとめて 1 つのコードブロックにする。
///
/// 何も選択していない場合は、空のコードブロックを下に挿入する（依頼 618）。中身は空のまま
/// 挿入する。サンプルの文字を入れると、利用者はまずその文字を削除することになるため。
function readFence() {
    const box = el('read');
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return readPut('```\n\n```');
    const r = sel.getRangeAt(0);
    const blockOf = (n) => {
        if (n && n.nodeType === 3) n = n.parentNode;
        if (!n || !box.contains(n)) return null;
        while (n && n.parentElement !== box) n = n.parentElement;
        return n;
    };
    const from = blockOf(r.startContainer);
    const to = blockOf(r.endContainer) || from;
    if (!from) return readPut('```\n\n```');
    return readSourceEdit((md) => {
        // **囲む記号は、中身にある記号より長くする。** 中に `` ``` `` があると、そこでコードブロックが
        // 終わり、続きが本文として表示されるため（Markdown の決まり）。
        const longest = Math.max(0, ...md.split('\n')
            .map((l) => /^(`{3,})/.exec(l)?.[1].length || 0));
        const wall = '`'.repeat(Math.max(3, longest + 1));
        return wall + '\n' + md + '\n' + wall;
    }, from, false, to);
}

/// vim モードのオンとオフを切り替える。**設定（歯車のアイコン）の中だけに置く。**
/// 書式のボタンの列には置かない。使う人は少なく、毎日表示する書式のボタンの列に置く必要は無いため。
/// 選択した値は保存する。
async function cmdVim() {
    const to = await askPick('vimモード', [
        { name: 'vim で入力する', sub: 'ノーマル / 挿入 / ビジュアル、`:w` も', value: true },
        { name: '通常の入力にする', sub: 'vim を使わない入力', value: false },
    ], vimOn ? 'いま オン（vim で入力）' : 'いま オフ（通常の入力）');
    if (to === null || to === vimOn) return;
    setVim(to);
}

/// 行番号の表示のオンとオフを切り替える。**「コード」の画面だけに関わる設定である。**
async function cmdLineNo() {
    const to = await askPick('行番号', [
        { name: '出す', sub: '「コード」の左に', value: true },
        { name: '出さない', value: false },
    ], lineNo ? 'いま オン' : 'いま オフ');
    if (to === null || to === lineNo) return;
    setLineNo(to);
}

/// マークダウンの書き方の一覧を表示する。**選択できる形で表示し、選択した書き方をその場に挿入する。**
/// 参照するだけの一覧にすると、利用者は読んだあとに自分で入力し直すことになるため。
async function cmdSyntax() {
    const rows = [
        ['見出し', '# 大きい見出し', '# から始める。## で一段小さく'],
        ['箇条書き', '- もの', '行の頭に - と空白'],
        ['番号つき', '1. ひとつめ', '1. 2. 3. と書く'],
        ['チェック', '- [ ] やること', '押してチェックできるようになります'],
        ['太字', '**ここが太字**', '前後を ** で挟む'],
        ['斜体', '*ここが斜体*', '前後を * で挟む'],
        ['取り消し線', '~~消す文字~~', '前後を ~~ で挟む'],
        ['コード', '`コード`', '前後を ` で挟む'],
        ['コードブロック', '```\nここに何行でも\n```', '``` の行で挟む（書式のボタンの列の「コードブロック」でも入ります）'],
        ['折りたたみ', '<details>\n<summary>見出し</summary>\n\n中身\n\n</details>',
         '押すと開いたり閉じたり。GitHub でも同じ形で畳めます'],
        ['リンク', '[リンクの文字](https://)', '角括弧が文字、丸括弧が行き先'],
        ['画像', '![説明](画像の場所)', '頭に ! を付けるとリンクではなく画像'],
        ['引用', '> 引用する文章', '行の頭に > と空白'],
        ['注記', '> [!NOTE]\n> 覚えておくこと', 'NOTE / TIP / IMPORTANT / WARNING / CAUTION'],
        ['区切り線', '---', 'ハイフン3 つだけの行'],
        ['表', '| a | b |\n|---|---|\n| 1 | 2 |', '縦棒で区切る'],
        ['図', '```mermaid\nflowchart LR\n  A --> B\n```', 'mermaid の書き方で図になる'],
    ];
    const pick = await askPick('マークダウンの書き方', rows.map(([name, ex, how]) => ({
        name, sub: how, key: ex.split('\n')[0], value: ex,
    })), '選ぶと、いま書いているところに入ります');
    if (pick === null) return;
    if (onRead()) readPut(pick);
    else if (editor) put(pick + '\n');
}
