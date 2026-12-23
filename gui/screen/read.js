'use strict';
// 表示画面の操作：保存までの流れ・表のセルの移動と表のボタン・書式の適用・コードブロック。

/// 表示画面を入力できる状態にする。デスクトップ版だけが使う `el('read')` と `state` を参照する。
/// iPhone 版でも読み込む `paper.js` の切り出しの範囲には置かない。iPhone 版では例外が発生するためである。
function armRead() {
    // ロックしたノートでは、画面を入力欄にしない（依頼 629）。
    // 見た目を変えるだけでは、入力を防げないためである。
    armPaper(el('read'), whole(), !!state.open && view !== 'write' && canEdit());
    // ほかの人が変更した行の背景色は、再描画するたびに付け直す。背景色のクラスは再描画で消えるため。
    paintIncoming();
}

function readToMd() {
    return paperToMd(el('read'), state.head);
}

/// 表示画面の文字を Markdown に戻せない状態かどうか（PAPER.ja.md 六章の戊）。
let readStuck = false;

/// 表示画面を描いた直後か、最後に保存した時点の文字（`md`）と、ノートのパス（`of`）。
let readBase = null;

/// 画面・ノート・タブを切り替えてよいかを返す（PAPER.ja.md 六章の戊）。
/// 表示画面の文字を Markdown に戻せない場合は、切り替えると文字が失われるため、利用者に確認する。
async function mayLeaveRead() {
    if (!leaveLoses()) return true;
    return askYes('入力した文字を保存できていません。画面を切り替えると、文字は失われます。切り替えますか。',
        '切り替える', '切り替えない');
}

/// 切り替えると、表示画面にだけある文字が失われるかを返す。
function leaveLoses() {
    return !(view === 'write' || !readCurrent() || readToMd() !== null);
}

/// 2つの文字を同じノートとみなせるかを返す。末尾の空行の数は比較しない。
/// 末尾の空行は、利用者ではなく表示画面（`tailStop`）が追加するためである。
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
    // 待ち時間が切れた時点で日本語の変換中の場合は、未確定の文字を保存しないように、さらに待つ。
    readTimer = setTimeout(function again() {
        if (composing) { readTimer = setTimeout(again, 700); return; }
        syncRead();
    }, 700);
}

/// Enter を処理する。判断は、iPhone 版と共用する `paper.js` の関数（`checkEnter` など）が行う。
el('read').addEventListener('keydown', (e) => {
    if (!isEnter(e) || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey) return;
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !el('read').contains(n)) return;
    // コードブロックの中では、`⇧` の有無にかかわらず、コードの改行を入れる（依頼 644）。
    if (checkFenceReturn(el('read'))) { e.preventDefault(); readChanged(); return; }
    // 範囲を選択している場合は、選択した範囲を削除してから、Enter の処理をする（依頼 770）。
    // 表の複数のセルを選択している場合は、セルに改行を書けないため、何もしない（PAPER.ja.md 六章の B-6）。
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
    // `⇧Enter` は段落の中の改行、Enter は新しい段落にする。Word や Google ドキュメントと同じ操作にするためである。
    if (e.shiftKey) {
        if (checkSoftReturn(el('read'))) {
            e.preventDefault();
            readChanged();
            return;
        }
        // 見出しと箇条書きの項目では、`⇧Enter` も Enter と同じ動作にする（`PAPER.ja.md` 六章の乙）。
        // 既定の動作では `<br>` が見出しの中に入り、改行を含む見出しがファイルに書かれるためである。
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

/// 文字を入力する直前に、caret を書式の外へ出す。書式を付けた直後に出すと、続けて別の書式を重ねられないためである。
/// 日本語入力では、変換の途中で選択範囲を動かさないように、変換の開始時に出す。
el('read').addEventListener('beforeinput', (e) => {
    if (e.isComposing || e.inputType !== 'insertText' || e.data == null) return;
    // 範囲を選択して入力した場合は、選択した範囲を Backspace と同じ方法で削除してから、文字を入れる（依頼 770）。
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
/// 日本語入力で範囲を選択している場合は、変換が始まる前のキー入力（`keyCode` が 229）で、範囲を削除する（依頼 770）。
/// 変換の開始後（`compositionstart`）に DOM を変えると、変換が中断される場合があるためである。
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
    // 変換を確定した時点では、caret の位置が変わらないように再描画せず、待ち時間の後に書き戻す。
    readChanged();
    if (drawAfter) { drawAfter = false; readSoon(); }
});

/// Backspace と Delete を処理する。行頭では `checkBack`、範囲の選択中は `cutSpan`、行末では `checkDel` を使う。
/// 変換中は処理せず、キーを IME に渡す（`PAPER.ja.md` 六章の丁）。
el('read').addEventListener('keydown', (e) => {
    if (!['Backspace', 'Delete'].includes(e.code) || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // 範囲を選択している場合は、先に `cutSpan` で削除する。表を壊さず、どの操作でも同じ結果にするためである。
    if (cutSpan(el('read'))) { e.preventDefault(); readChanged(); return; }
    if (e.code === 'Delete') {
        // コードブロックのすぐ上の行末では、何もしない（`checkDel`）。
        // 既定の動作では、コードブロックが削除され、下の段落とつながるためである。
        if (checkDel(el('read'))) e.preventDefault();
        return;
    }
    if (!checkBack(el('read'))) return;
    e.preventDefault();
    readChanged();
});

/// 矢印キーで、caret を置けないブロックを飛び越える（`checkArrow`）。
/// 変換中は、文節の区切りを動かす操作のため、キーを IME に渡す。
el('read').addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.code];
    if (!dir || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;   // 範囲の選択と単語・行単位の移動は既定の動作のまま
    if ((dir === 'down' || dir === 'up') && checkCellArrow(dir)) { e.preventDefault(); return; }
    if (!checkArrow(el('read'), dir)) return;
    e.preventDefault();
});

/// 表の中の上下の矢印キーで、真上か真下のセルへ caret を移し、移した場合は true を返す（依頼 559）。
/// 既定の動作では、下を押すと右隣のセルへ移るためである。表の端では、既定の動作に任せる。
function checkCellArrow(dir) {
    let n = getSelection()?.anchorNode;
    if (!n) return false;
    if (n.nodeType === 3) n = n.parentElement;
    const cell = n?.closest?.('td, th');
    if (!cell || !el('read').contains(cell)) return false;
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(cell).lineHeight) || r.height || 16;
    // 行が折り返しているセルでは、最初の行か最後の行に達するまで、セルの中で移動する。
    // 折り返しているかは、セルの高さで判定する。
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

/// Tab で、箇条書きの階層かインデントを変える（`checkTab`）。表の中では次のセルへ移り、最後のセルでは行を追加する。
/// 変換中は、文節の区切りを動かす操作のため、キーを IME に渡す（`PAPER.ja.md` 六章の丁）。
el('read').addEventListener('keydown', (e) => {
    if (e.code !== 'Tab' || imeBusy(e)) return;
    // caret の位置は、テキストノードの場合とセルそのものの場合がある。
    // 片方だけを調べると、caret をセルの末尾に置いたときだけ動作しないため。
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    const cell = e.target.closest?.('td, th') || n?.closest?.('td, th');
    if (!cell || !el('read').contains(cell)) {
        // 表の外では `checkTab` に任せ、処理された場合だけ、フォーカスを画面の外へ移す既定の動作を止める。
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
    // 最後のセルの場合は、行を追加し、追加した行の先頭のセルへ移る。
    const body = table.tBodies[0] || table;
    const wide = (table.tHead?.rows[0] || body.rows[0])?.cells.length || 1;
    const row = body.insertRow();
    for (let n = 0; n < wide; n++) {
        // 空のセルは、表示するアプリによっては消えるため、全角空白で埋める（`tableDo` と同じ埋め方）。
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

/// 表示画面の DOM を Markdown に戻して保存する。caret の位置が変わらないように、再描画はしない。
/// `leaving` は、ノートやタブを切り替えるときと、表示画面からフォーカスが外れたときに、真にする。
async function syncRead(leaving) {
    if (syncing || !state.open || !editor) return;
    // 変換の途中では書き戻さない。ただし、`leaving` が真の場合は、未確定の文字も書き戻す（依頼 558）。
    // 変換の確定が切り替えの後になり、待つと入力した文字が失われるためである（`mousedown` で開く・依頼 477）。
    if (composing && !leaving) return;
    // 表示画面が、開いているノートのものでない場合と、まだ描画していない場合は、書き戻さない（`readCurrent`）。
    // 別のノートの文字や空の内容で、ノートを上書きすることを防ぐためである。
    if (!readCurrent()) return;
    const body = readToMd();
    if (body === null) {
        // 保存できないことを、最初の1回だけ通知する（PAPER.ja.md 六章の戊）。書き戻しは入力のたびに試すためである。
        // 状態の表示欄は、次に保存できるまで「保存できません」のままにする。
        if (!readStuck) {
            readStuck = true;
            say('保存できません。「表示」画面で入力した内容を Markdown に変換できないため、まだ保存されていません。'
                + '入力した文字を選択してコピーし、「コード」画面に切り替えて貼り付けてください。');
        }
        el('state').textContent = '保存できません';
        drawSaveNow();
        return;
    }
    readStuck = false;
    // 描いた直後から画面が変わっていない場合は保存しない。開いただけのノートを書き換えないため。
    if (readBase && readBase.of === state.open.path && readBase.md === body) return;
    // 末尾の空行の数だけが異なる場合は、保存しない。空行は表示画面（`tailStop`）が追加するため、
    // 保存すると、参照しただけのノートに履歴が追加される。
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

/// 利用者に種類を選択させ、注記（`> [!WARNING]` など）を挿入する。
async function cmdAlert() {
    const kind = await askPick('どの注記', [
        { name: '備忘', sub: '覚えておくこと', value: 'NOTE' },
        { name: 'ヒント', sub: '知っていると楽なこと', value: 'TIP' },
        { name: '重要', sub: '見落とすと困ること', value: 'IMPORTANT' },
        { name: '注意', sub: '気をつけること', value: 'WARNING' },
        { name: '警告', sub: '取り返しがつかないこと', value: 'CAUTION' },
    // 項目が5つだけのため、絞り込みの欄は表示しない（依頼 615）。
    ], 'GitHub でも同じ形で表示されます', true);
    if (kind === null) return;
    if (onRead()) {
        // 注記の見出しの行だけを挿入し、注記の中の入力できる行に caret を置く。
        // 空の `> ` の行も書くと、次の保存で `>` に変わり、同期の差分になるためである。
        await readSourceEdit((md) => (md.trim() ? md + '\n\n' : '') + '> [!' + kind + ']', null, 'inside');
        return;
    }
    put('> [!' + kind + ']\n> ');
}

// 表

/// caret が表の中にある場合に、表のすぐ上に表のツールバーを表示する。
/// 縦棒や配置の行（`:---`）を入力しなくても、行と列を編集できるようにするためである。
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

/// 表のツールバーの処理。DOM を直接変更し、変更した後の表を `readToMd` が Markdown に戻す。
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
        // 空のセルには全角空白を入れる。中身の無いセルは、表示するアプリによっては表示されないためである。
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

/// caret が最後にあった、最上位のブロック。caret が動くたびに記録する。
/// 書式のボタンを押下すると、フォーカスがボタンへ移り、`getSelection()` では位置を取得できないためである。
let caretAt = null;

document.addEventListener('selectionchange', () => {
    const box = el('read');
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return;
    let n = sel.getRangeAt(0).startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    if (!n || !box.contains(n)) return;
    // 絵文字を挿入する位置（`markCaret`・依頼 461）と、記号を適用するブロック（`caretAt`・依頼 204）を記録する。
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
    // フォーカスが外れている場合は、最後に caret があったブロックを返す。画面に無い場合は、最後のブロックを返す。
    if (caretAt && box.contains(caretAt)) return caretAt;
    return box.lastElementChild;
}

/// 選択した文字に書式を付ける。保存するときに、`inlineToMd` が `<b>` や `<i>` を `**` や `*` に戻す。
/// `contenteditable` の範囲に書式を付ける標準の方法がほかに無いため、`execCommand` を使う。
function readDress(cmd) {
    const box = el('read');
    box.focus();
    const sel = getSelection();
    const had = sel && !sel.isCollapsed;
    // 太字は、選択した範囲から見出しを除いて付ける。見出しは既に太字で表示され、見た目が変わらないためである。
    // 見出しに付けると、太字の記号だけが増えて、同期の差分になる。
    if (had && cmd === 'bold') {
        // 見出しを除いた範囲は、`paper.js` の `dressRange` が決める（依頼 777）。
        const r = dressRange(box);
        if (!r) return;                             // 見出しだけの場合は何もしない
        sel.removeAllRanges();
        sel.addRange(r);
    }
    document.execCommand(cmd);
    // 範囲に書式を付けた後は、caret を書式の外へ移す。続けて入力した文字に、同じ書式を付けないためである。
    // 範囲を選択していない場合は、これから入力する文字に書式を付ける操作のため、移さない。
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

/// 見出し・箇条書き・引用のように、ブロックの種類を変える。
/// 種類の判断は、iPhone 版と共用する `blockAs` が行う。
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

/// Markdown の文字を書き換え、保存して再描画する（リンク・表・コードブロックなど）。
/// `change` は、対象のブロックの Markdown を受け取り、新しい文字を返す関数である。
async function readSourceEdit(change, node, stay, upto) {
    const box = el('read');
    // 対象は、`node` を渡した場合は渡した要素、渡さない場合は caret のあるブロックである。
    // 図の編集では、右クリックで caret が動かないため、右クリックした要素を渡す。
    const at = [...box.children].indexOf(node || caretBlock());
    if (at < 0) return;
    // `upto` を渡した場合は、`upto` のブロックまでをまとめて `change` に渡し、返された文字で置き換える（依頼 644）。
    const end = upto ? Math.max(at, [...box.children].indexOf(upto)) : at;
    const blocks = [...box.children].map((n) =>
        richBlock(n) ? n.dataset.md : (blockToMd(n) ?? ''));
    if (blocks.some((b) => b === undefined)) {
        say('この図の元のコードを取得できないため、変更できません。「コード」の画面で編集してください');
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
    // front matter の後ろに空行を1つ入れる（`readToMd` と同じ）。
    // 入れないと、書式を変えただけで空行が消え、同期の差分になるためである。
    editor.setValue(state.head ? '\n' + body : body);
    loading = false;
    state.dirty = true;
    await save();
    await drawRead();
    // 再描画で caret が消えるため、挿入したブロックの次に置き直す。
    // `stay` が真の場合は、同じ行に入力を続けられるように、変更した行の末尾に置く。
    landAfter(at, stay);
}

/// `n` 番目のブロックの次のブロックに caret を置く。
function landAfter(n, stay) {
    const box = el('read');
    const kids = [...box.children];
    let to = stay ? kids[n] : (kids[n + 1] || kids[kids.length - 1]);
    if (!to) return;
    // 注記を挿入した場合は、注記の中の入力できる行に caret を置く。
    if (stay === 'inside') {
        to = kids[n + 1] || to;
        const inner = to.querySelector(':scope > p:not(.alert-h)');
        if (inner) to = inner;
        stay = false;
    }
    box.focus();
    const r = document.createRange();
    r.selectNodeContents(to);
    // 同じブロックに残る場合は末尾に、次のブロックへ移る場合は先頭に caret を置く。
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

/// 選択した文字を含むブロックの全体を、1つのコードブロックにする（依頼 644）。
/// 何も選択していない場合は、中身が空のコードブロックを下に挿入する（依頼 618）。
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
        // 囲む記号は、中身にある `` ``` `` より長くする。同じ長さでは、中身の記号でコードブロックが終わるためである。
        const longest = Math.max(0, ...md.split('\n')
            .map((l) => /^(`{3,})/.exec(l)?.[1].length || 0));
        const wall = '`'.repeat(Math.max(3, longest + 1));
        return wall + '\n' + md + '\n' + wall;
    }, from, false, to);
}

/// vim モードのオンとオフを選択させ、保存する。使う利用者が少ないため、書式のボタンの列には置かない。
async function cmdVim() {
    const to = await askPick('vimモード', [
        { name: 'vim で入力する', sub: 'ノーマル / 挿入 / ビジュアル、`:w` も', value: true },
        { name: '通常の入力にする', sub: 'vim を使わない入力', value: false },
    ], vimOn ? 'いま オン（vim で入力）' : 'いま オフ（通常の入力）');
    if (to === null || to === vimOn) return;
    setVim(to);
}

/// 「コード」の画面の行番号について、表示のオンとオフを選択させる。
async function cmdLineNo() {
    const to = await askPick('行番号', [
        { name: '出す', sub: '「コード」の左に', value: true },
        { name: '出さない', value: false },
    ], lineNo ? 'いま オン' : 'いま オフ');
    if (to === null || to === lineNo) return;
    setLineNo(to);
}

/// マークダウンの書き方の一覧を表示し、選択した書き方を caret の位置に挿入する。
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
