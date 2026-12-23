'use strict';
// 書式のボタンと記号・絵文字・画像の追加・表示の切り替えと文字の大きさ。
// 詳しい説明: docs/source-notes.ja.md

// 書式のボタンの列

/// 書式のボタンの一覧。押下すると Markdown の記号が入る。並び順は iPhone 版と同じで、1列目はよく使う記号である。
/// 入れる記号は、iPhone 版と動作をそろえるために core の `markdown::marks` が決める。
const MARKS = [
    [
        ['見出し', '⌘1', () => onRead() ? readHeading() : applyMark('heading')],
        ['箇条書き', '⌘⇧8', () => onRead() ? readBlockAs('ul') : applyMark('line', '- ')],
        // 表示画面で表のセルに caret がある場合は、何もしない。
        ['チェックリスト', '⌘⇧9', () => onRead() ? readCheck() : applyMark('line', '- [ ] ')],
        ['番号リスト', '⌘⇧7', () => onRead() ? readBlockAs('ol') : applyMark('line', '1. ')],
        ['太字', '⌘B', () => onRead() ? readDress('bold') : applyMark('wrap', '**')],
        ['画像', '', pickPicture],
        // 図のボタンは、画像の隣に置く。2列目は折りたたまれているため、
        // 2列目に置くと、図を追加できることに利用者が気付きにくいためである。
        ['フロー', '', cmdDiagram],
        // 絵文字は毎日使う人が多いため、折りたたまれる2列目ではなく1列目に置く（依頼 418）。
        ['絵文字', '', openEmoji, '😀'],
    ],
    [
        ['斜体', '⌘I', () => onRead() ? readDress('italic') : applyMark('wrap', '*')],
        ['取り消し線', '⌘⇧X', () => onRead() ? readDress('strikeThrough') : applyMark('wrap', '~~')],
        ['|'],
        ['リンク', '⌘K', () => onRead() ? readPut('[リンクの文字](https://)') : put('[](https://)', 1)],
        // セルを空で出さない（依頼 282）。サンプルの文字が入っていれば、
        // 利用者は上から順に置き換えるだけで表を作成できるためである。
        ['表', '⌘⇧T', () => onRead()
            ? readPut('| 見出し | 見出し |\n| --- | --- |\n| 項目 | 項目 |')
            : putAfterBlock('| 見出し | 見出し |\n| --- | --- |\n| 項目 | 項目 |', 2)],
        ['水平線', '', () => onRead() ? readPut('---') : putAfterBlock('---')],
        ['|'],
        ['引用', "⌘'", () => onRead() ? readBlockAs('blockquote') : applyMark('line', '> ')],
        ['注記', '', cmdAlert],
        // ボタンの名前は「コードブロック」とする（依頼 618）。「コード」にすると、画面の切り替えのラベルと同じ名前になる。
        // 中身は空で挿入する。サンプルの文字を入れると、利用者が先に削除することになるためである。
        ['コードブロック', '', () => (onRead() ? readFence() : putFence())],
        // 折りたたみ（依頼 619）は `<details>` で書く。GitHub でも折りたたんで表示され、
        // テキストエディタで開いた人にも意味が分かる記法のためである。
        ['折りたたみ', '', () => (onRead() ? readPut(FOLD.trimEnd()) : putFold())],
    ],
];

/// いま打っているのは表示画面か。真偽値で返す。
/// 2つの画面を並べて表示している場合は、フォーカスのある画面で判定する。
function onRead() {
    if (view === 'read') return true;
    if (view === 'write') return false;
    const at = getSelection()?.anchorNode;
    return !!at && el('read').contains(at.nodeType === 3 ? at.parentNode : at);
}
/// 書式のボタンの2列目を開いているか。初期状態では折りたたむ。開いたかどうかは設定に保存する。
let moreMarks = false;

function drawMarks() {
    const box = el('marks');
    box.innerHTML = '';
    MARKS.forEach((row, n) => {
        if (n > 0 && !moreMarks) return;
        const r = document.createElement('div');
        r.className = 'r';
        // 「ほかの記号」のボタンは端に固定し、記号のボタンだけを横にスクロールさせる。
        // 一緒にスクロールさせると、狭い画面では「ほかの記号」が画面の外へ出るためである。
        const scroll = document.createElement('div');
        scroll.className = 'rs';
        r.append(scroll);
        for (const [name, key, , icon] of row) {
            if (name === '|') {
                const sep = document.createElement('div');
                sep.className = 'sep';
                scroll.append(sep);
                continue;
            }
            const b = document.createElement('button');
            // ボタンには名前だけを表示する。アイコンだけでは、初めて使う人に機能が伝わらないためである。
            // ほかの言語で表示する場合は、名前を翻訳する。
            b.textContent = name;
            // 「絵文字」のボタンだけは、名前の代わりに 😀 を表示する（依頼 419）。
            // 挿入するものとアイコンが同じで、名前より早く意味が伝わるためである。
            if (icon) b.textContent = icon;
            b.title = key ? `${name}（${keyText(key)}）` : name;
            // マウスボタンを押し下げた時点でフォーカスを移さない。
            // 移すと、挿入する位置を示す選択範囲が、挿入の前に消えるためである。
            b.onmousedown = (e) => e.preventDefault();
            b.onclick = () => {
                // 鍵の付いたノートには挿入しない（依頼 629）。表示画面は入力できない状態にして
                // あるが、書式のボタンの列のボタンは表示画面を通らずに文字を挿入するため。
                if (!canEdit()) { say('このノートはロックされています（「今だけ編集する」を押下すると編集できます）'); return; }
                const found = MARKS.flat().find((m) => m[0] === name);
                if (found) found[2]();
            };
            scroll.append(b);
        }
        if (n === 0) {
            // 「ほかの記号」のボタンは、記号のボタンのすぐ右に置く。
            // 端に寄せると、よく押下するボタンから遠くなり、記号の続きだと分かりにくいためである。
            const sep = document.createElement('div');
            sep.className = 'sep';
            const more = document.createElement('button');
            // ボタンは文字で表示する。「…」では、押下すると何が表示されるかが分からないためである。
            more.textContent = moreMarks ? 'たたむ' : 'ほかの記号';
            more.title = more.textContent;
            more.setAttribute('aria-expanded', String(moreMarks));
            more.classList.toggle('on', moreMarks);
            more.onclick = () => {
                moreMarks = !moreMarks;
                drawMarks();
                window.amber.remember({ moreMarks });
                if (editor) editor.layout();
            };
            scroll.append(sep, more);
        }
        box.append(r);
    });
}

/// 選択した範囲の文字を core に渡し、返ってきた文字で置き換える。葉のロゴを描く `mark(size)` とは別の関数である。
/// JS と Rust は文字の数え方が異なり、絵文字があると位置がずれるため、位置ではなく文字を渡す。
async function applyMark(kind, withWhat) {
    if (!editor || view === 'read') return;
    const model = editor.getModel();
    let sel = editor.getSelection();
    // 行頭の記号と見出しは、範囲を選択していなくても caret のある行を対象とする。
    if (kind !== 'wrap') {
        // 注記の本文をすべて選択している場合は、注記のラベルの行も core に渡す（依頼 771）。
        // 本文だけを渡すと、注記を外したときに `> [!NOTE]` の行が残るためである。
        const top = alertTop(model, sel.startLineNumber, sel.endLineNumber);
        sel = new monaco.Selection(
            top || sel.startLineNumber, 1,
            sel.endLineNumber, model.getLineMaxColumn(sel.endLineNumber));
    }
    const before = model.getValueInRange(sel);
    let after;
    try {
        after = (await ask('mark', { kind, with: withWhat || '', text: before })).text;
    } catch (e) {
        say('置けません: ' + why(e));
        return;
    }
    const start = sel.getStartPosition();
    const rows = after.split('\n');
    const endLine = start.lineNumber + rows.length - 1;
    const endCol = (rows.length === 1 ? start.column : 1) + rows[rows.length - 1].length;
    // 範囲を選択せずに記号で挟んだ場合は、続けて入力できるように、caret を記号の間に置く。
    const inside = kind === 'wrap' && before === '';
    const end = inside
        ? new monaco.Selection(start.lineNumber, start.column + (withWhat || '').length,
                               start.lineNumber, start.column + (withWhat || '').length)
        : new monaco.Selection(start.lineNumber, start.column, endLine, endCol);
    editor.executeEdits('marks', [{ range: sel, text: after }], [end]);
    editor.focus();
}

/// `from` 行目から `to` 行目が注記の本文のすべてなら、ラベルの行の番号（1 から数える）を返す（依頼 771）。
/// 本文の一部だけの場合は 0 を返す。ラベルを渡すと、選択していない行も注記から外れるためである。
function alertTop(model, from, to) {
    const quoted = (n) => n >= 1 && n <= model.getLineCount() && /^\s*>/.test(model.getLineContent(n));
    const label = (n) => /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.test(model.getLineContent(n));
    for (let n = from; n <= to; n += 1) if (!quoted(n) || label(n)) return 0;
    if (quoted(to + 1)) return 0;
    let n = from - 1;
    while (quoted(n) && !label(n)) n -= 1;
    return quoted(n) && label(n) && n === from - 1 ? n : 0;
}

/// 表と水平線を、caret のあるブロックの後ろに入れる（依頼 772）。ブロックの終わりは core の `blockEnd` が返す。
/// 行の途中では表にならず、段落のすぐ下の `---` は見出しになるため、前後に空行を入れる。
async function putAfterBlock(text, caret) {
    if (!editor || view === 'read') return;
    const model = editor.getModel();
    const pos = editor.getSelection().getStartPosition();
    let end;
    try {
        end = (await ask('blockEnd', { text: model.getValue(), line: pos.lineNumber - 1 })).line + 1;
    } catch (e) {
        say('置けません: ' + why(e));
        return;
    }
    const blank = (n) => n >= 1 && n <= model.getLineCount() && model.getLineContent(n).trim() === '';
    const there = (n) => n >= 1 && n <= model.getLineCount() && !blank(n);
    let head;
    let at;
    if (blank(end)) {
        // caret が空行にある場合は、caret のある空行に入れる。
        head = there(end - 1) ? '\n' : '';
        at = new monaco.Range(end, 1, end, 1);
    } else {
        head = '\n\n';
        at = new monaco.Range(end, model.getLineMaxColumn(end), end, model.getLineMaxColumn(end));
    }
    const tail = there(end + 1) ? '\n' : '';
    const put = head + text + tail;
    const rows = (head + text.slice(0, caret === undefined ? text.length : caret)).split('\n');
    const line = at.startLineNumber + rows.length - 1;
    const col = (rows.length === 1 ? at.startColumn : 1) + rows[rows.length - 1].length;
    editor.executeEdits('marks', [{ range: at, text: put }], [new monaco.Selection(line, col, line, col)]);
    editor.focus();
}

// 絵文字

/// 絵文字の一覧（依頼 418）。core から1回だけ取得する。
let faces = null;
/// 最近使った絵文字。名前は一覧から取得できるため、文字だけを記録する。
let usedFaces = [];
/// いま表示しているグループ（`0` は「最近つかったもの」）。
let faceTab = 0;

/// 絵文字のパネルを表示する。選択した絵文字は、`:tada:` のような記法ではなく、文字のままノートに入れる。
/// 記法で書くと、amber 以外のアプリでは絵文字として表示されない場合があるためである。
async function openEmoji() {
    if (!faces) {
        try {
            faces = await ask('emoji', {});
        } catch (e) {
            say('絵文字を表示できません: ' + why(e));
            return;
        }
        if (!usedFaces.length) usedFaces = [...faces.first];
    }
    const box = el('emoji');
    const find = el('emojifind');
    find.value = '';
    faceTab = 0;
    drawFaceTabs();
    drawFaces();
    box.hidden = false;
    // 押下したボタンとパネルの関係が分かるように、「絵文字」のボタンの真上にパネルを表示する。
    const from = [...el('marks').querySelectorAll('button')]
        .find((b) => b.title.startsWith('絵文字'));
    const r = (from || el('marks')).getBoundingClientRect();
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    box.style.left = Math.max(8, Math.min(r.left - w / 2 + r.width / 2, innerWidth - w - 8)) + 'px';
    box.style.top = Math.max(8, r.top - h - 8) + 'px';
    find.focus();
    setTimeout(() => document.addEventListener('mousedown', closeEmojiOnce), 0);
}

function closeEmoji() {
    el('emoji').hidden = true;
    document.removeEventListener('mousedown', closeEmojiOnce);
}
/// パネルの外を押下したら閉じる。書式のボタンの列にある「絵文字」のボタンは、外として扱わない。
/// 「絵文字」のボタンを押下したときの表示は、`openEmoji` が処理するためである。
function closeEmojiOnce(e) {
    if (el('emoji').contains(e.target)) return;
    if (e.target.closest && e.target.closest('#marks button')?.title.startsWith('絵文字')) return;
    closeEmoji();
}

el('emojifind').oninput = () => drawFaces();
el('emojifind').onkeydown = (e) => {
    e.stopPropagation();
    if (e.code === 'Escape') { e.preventDefault(); closeEmoji(); return; }
    // 検索して Enter キーを押下すると、先頭の絵文字を挿入する。
    if (isEnter(e) && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        const first = shownFaces()[0];
        if (first) putFace(first.ch);
    }
};

function drawFaceTabs() {
    const tabs = el('emojitabs');
    // 先頭のタブは「最近つかったもの」とする。同じ絵文字を繰り返し使う人が多いためである。
    const all = [{ icon: '🕘', name: '最近つかったもの' },
        ...faces.groups.map((g) => ({ icon: g.icon, name: g.name }))];
    tabs.innerHTML = all.map((g, n) =>
        '<button data-n="' + n + '"' + (n === faceTab ? ' class="on"' : '')
        + ' title="' + escapeAttr(g.name) + '">' + g.icon + '</button>').join('');
    for (const b of tabs.querySelectorAll('button')) {
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => {
            faceTab = Number(b.dataset.n);
            el('emojifind').value = '';
            drawFaceTabs();
            drawFaces();
        };
    }
}

/// 表示する絵文字の一覧を返す。検索中は、グループに関係なく、すべての絵文字から探す。
function shownFaces() {
    const q = el('emojifind').value.trim().toLowerCase();
    const all = faces.groups.flatMap((g) => g.faces);
    if (q) return all.filter((x) => x.ch === q || x.words.toLowerCase().includes(q));
    if (faceTab === 0) {
        return usedFaces.map((ch) => all.find((x) => x.ch === ch) || { ch, words: '' });
    }
    return faces.groups[faceTab - 1].faces;
}

function drawFaces() {
    const grid = el('emojigrid');
    const rows = shownFaces();
    if (!rows.length) {
        grid.innerHTML = '<div class="none">見つかりません</div>';
        el('emojiname').textContent = '';
        return;
    }
    grid.innerHTML = rows.map((x, n) =>
        '<button data-n="' + n + '" title="' + escapeAttr(firstWord(x.words)) + '">'
        + escapeHtml(x.ch) + '</button>').join('');
    el('emojiname').textContent = firstWord(rows[0].words);
    for (const b of grid.querySelectorAll('button')) {
        const x = rows[Number(b.dataset.n)];
        // マウスボタンを押し下げた時点でフォーカスを移さない。移すと、挿入する位置（caret）が消えるため。
        b.onmousedown = (e) => e.preventDefault();
        b.onmouseenter = () => { el('emojiname').textContent = firstWord(x.words); };
        b.onclick = () => putFace(x.ch);
    }
}

/// 絵文字の名前の一覧（`words`）の最初の一語を返す。パネルの下に表示する名前として使う。
const firstWord = (words) => String(words || '').split(' ')[0] || '';

/// 選択された絵文字を、入力していた位置へ挿入する。
/// 続けて挿入できるように、パネルは閉じない。
function putFace(ch) {
    // 2つの画面を並べている場合は、記録した caret の位置で挿入先の画面を決める。
    // パネルを押下した時点でフォーカスが検索欄に移り、`onRead()` では判定できないためである。
    const spotInRead = caretSpot && el('read').contains(
        caretSpot.startContainer.nodeType === 3 ? caretSpot.startContainer.parentNode : caretSpot.startContainer);
    if (onRead() || (view === 'split' && spotInRead)) {
        // 記録した位置へ caret を戻してから挿入する。
        // `focus()` だけでは caret が先頭へ移り、絵文字がノートの先頭に入るためである（依頼 461）。
        if (!caretBack(el('read'))) el('read').focus();
        // 範囲を選択していた場合は、先に選択した範囲を削除する（依頼 770・Backspace と同じ削除のしかた）。
        cutSpan(el('read'));
        typeIn(ch);
    } else {
        put(ch);
    }
    // 「最近つかったもの」の先頭に追加する。同じ絵文字が一覧に2つ並ばないように、既にあるものは除く。
    usedFaces = [ch, ...usedFaces.filter((x) => x !== ch)].slice(0, 24);
    window.amber.remember({ faces: usedFaces });
    if (faceTab === 0 && !el('emojifind').value.trim()) drawFaces();
}

/// 文字を挿入し、入力を始める位置に caret を置く。
/// `caret` は挿入した文字の先頭から数えた文字数で、省いた場合は末尾に置く。
function put(text, caret) {
    if (!editor || view === 'read') return;
    const sel = editor.getSelection();
    const start = sel.getStartPosition();
    const at = (n) => {
        const head = text.slice(0, n);
        const rows = head.split('\n');
        const line = start.lineNumber + rows.length - 1;
        const col = (rows.length === 1 ? start.column : 1) + rows[rows.length - 1].length;
        return new monaco.Selection(line, col, line, col);
    };
    editor.executeEdits('marks', [{ range: sel, text }],
                        [at(caret === undefined ? text.length : caret)]);
    editor.focus();
}

/// ブロックを挿入して、caret をブロックの中に置く（依頼 618・619）。入力中の行に文字がある場合は、先に改行する。
/// `` ``` `` と `<details>` は、行の先頭に無いと文字として扱われるためである。
function putBlock(text, caret) {
    if (!editor) return;
    const pos = editor.getSelection().getStartPosition();
    const before = editor.getModel().getLineContent(pos.lineNumber).slice(0, pos.column - 1);
    const head = before.trim() ? '\n' : '';
    put(head + text, head.length + caret);
}

/// コードブロック（`` ``` ``）を挿入し、caret を囲みの中に置く。
function putFence() {
    putBlock('```\n\n```\n', 4);
}

/// 折りたたみ（`<details>`）を挿入し、caret を見出しの文字の先頭に置く。
/// 表と同じように、利用者が置き換えて使うサンプルの文字を入れる（依頼 619）。
const FOLD = '<details>\n<summary>見出し</summary>\n\n中身\n\n</details>\n';
function putFold() {
    putBlock(FOLD, '<details>\n<summary>'.length);
}

/// 画像を選択させ、ノートのフォルダの `attachments/` に保存して、リンクを挿入する。
/// ノートと一緒に同期され、別の端末でも画像を表示できるようにするためである。
async function pickPicture() {
    if (!state.open) return;
    const file = await window.amber.pickFile(
        [{ name: '画像', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'] }]);
    if (!file) return;
    const got = await window.amber.fileBytes(file);
    if (!got) { say('その画像は読めません'); return; }
    await attach(got.b64, got.ext);
}

async function attach(b64, ext) {
    try {
        const r = await ask('image', { note: state.open.path, b64, ext });
        // 表示画面とコード画面のどちらでもリンクを挿入する。`put` は表示画面では何もしないため、
        // 画面を確認しないと、画像だけが `attachments/` に保存され、リンクが入らない。
        if (onRead()) await readPut(`![](${r.link})`);
        else put(`![](${r.link})\n`);
        zonesSoon();
    } catch (e) {
        say('画像を置けません: ' + why(e));
    }
}

// 表示画面

/// 表示している画面（`write` / `read` / `split`）。初期設定は、整形した内容を表示する `read` である。
/// 2つの画面は横に並べる。重ねると、Monaco が幅を 0 と測り、切り替えた直後に表示が崩れるためである。
let view = 'read';
/// ノートだけを大きく表示する状態（Inkdrop の distraction free と同じ機能）。
let zen = false;
/// 再描画の世代番号。遅れて返ってきた古い HTML で、新しい画面を上書きしないために使う。
let readSeq = 0;
/// 入力のあとの再描画を遅らせるタイマー。表示画面の内容を書き戻す `readTimer` とは別である。
let drawTimer = null;

/// front matter を戻した、ファイルと同じ内容を返す。
/// チェックボックスの行番号は、front matter の行も含めて数えるためである。
function whole() {
    return state.head + (editor ? editor.getValue() : '');
}

function applyView() {
    // カレンダーを表示している間は、同じ場所を使うノートの画面を非表示にする（依頼 478）。
    el('cal').hidden = !calOn;
    const open = !!state.open && !calOn;
    // 上部のバーは常に表示する。設定（⚙）は、ノートを開いていない場合にも使うためである。
    el('top').hidden = false;
    for (const id of ['title', 'views', 'fontbtns', 'count2', 'state', 'dots', 'tocbtn']) el(id).hidden = !open;
    el('blank').hidden = open || calOn;
    el('work').hidden = !open;
    if (calOn) el('stripwrap').hidden = true;
    el('ed').hidden = !open || view === 'read';
    el('read').hidden = !open || view === 'write';
    el('toc').hidden = !open || !tocOn;
    // 書式のボタンの列は、表示画面でも表示する。
    // Markdown の記号を知らない利用者も、表示画面で書式を付けられるようにするためである。
    document.body.classList.toggle('reading', false);
    document.body.classList.toggle('split', view === 'split');
    document.body.classList.toggle('zen', zen);
    for (const b of document.querySelectorAll('#views button[data-view]')) {
        b.classList.toggle('on', b.dataset.view === view);
    }
    // 画面の幅が変わるため、エディタの大きさを計算し直す。
    // 非表示の反映が終わるまでは古い幅が返るため、`setTimeout` で後に回す。
    if (editor && view !== 'read') setTimeout(() => editor.layout(), 0);
    // 再描画の完了を待つ Promise を返す。画面を切り替えたあとの caret は、再描画が終わってから置く。
    // 再描画の前に置くと、選択範囲が古い DOM を指し、caret が消えるためである。
    const drawn = open && view !== 'write' ? drawRead() : Promise.resolve();
    if (open && tocOn) drawToc();
    return drawn;
}

/// 参照している位置が、ファイルの何行目かを返す（分からない場合は -1）。
/// 画面を切り替えたときに、同じ位置を表示するために使う。
function whereAmI() {
    if (view === 'write' && editor) {
        return editor.getPosition().lineNumber - 1 + headLines();
    }
    // 表示画面の場合は caret のあるブロックとする。caret が無ければ、画面の上端に表示されているブロックとする。
    const rd = el('read');
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    let at = n && rd.contains(n) ? n.closest('#read > *') : null;
    if (!at) {
        const top = rd.getBoundingClientRect().top;
        for (const b of rd.children) {
            if (b.getBoundingClientRect().bottom > top + 4) { at = b; break; }
        }
    }
    const line = at && Number(at.dataset.line);
    return Number.isNaN(line) || line === null || at === null ? -1 : line;
}

/// 切り替えた先の画面で、指定した行の位置に caret を置く。
/// 図のように caret を置けないブロックの場合は、1つ上のブロックに置く。
function goToLine(line) {
    if (line < 0) return;
    if (view !== 'read' && editor) {
        const at = Math.max(line - headLines(), 0) + 1;
        const last = editor.getModel().getLineCount();
        const n = Math.min(at, last);
        editor.revealLineNearTop(n);
        editor.setPosition({ lineNumber: n, column: 1 });
        return;
    }
    const rd = el('read');
    let hit = null;
    for (const b of rd.children) {
        const from = Number(b.dataset.line);
        if (Number.isNaN(from)) continue;
        const span = Number(b.dataset.span) || 1;
        if (from <= line && line < from + span) { hit = b; break; }
        if (from > line) break;
        hit = b;
    }
    if (!hit) return;
    hit.scrollIntoView({ block: 'center' });
    // caret を置けないブロック（図・コードブロック・画像）の場合は、上にある入力できるブロックまでさかのぼる。
    let land = hit;
    while (land && richBlock(land)) land = land.previousElementSibling;
    // フォーカスを移してから caret を置く。`setView` が表示画面に切り替えるときにフォーカスを外しており、
    // フォーカスが無いと、利用者が入力しても文字が入らないためである。
    if (land && rd.isContentEditable) {
        rd.focus();
        landAt(land, null);
    }
}

async function setView(v) {
    // Markdown 以外のファイルは、表示画面に切り替えない（依頼 668）。
    // 表示画面で保存すると、`# ` が見出しに変換され、コードの内容が変わるためである。
    if (v !== 'write' && state.guest && state.open && !isMd(state.open.path)) {
        say('表示できるのは Markdown だけです（このファイルはそのまま直せます）');
        return;
    }
    // 失われる文字が無い場合は、`await` せずに切り替える。
    // 呼び出し側の `toSource` と `toggleRead` が、次の行で `view` やエディタを使うためである。
    if (v !== view && leaveLoses() && !(await mayLeaveRead())) return;
    // 画面を切り替える前に、表示していた位置を記録する（依頼 346）。
    // 切り替えたあとでは、前の画面の caret とスクロール位置を取得できないためである。
    const at = whereAmI();
    view = v;
    const drawn = applyView();
    window.amber.remember({ view: v });
    if (v === 'read') document.activeElement?.blur();
    else if (editor) editor.focus();
    await drawn;
    goToLine(at);
}

/// 上部のバーにある画面の切り替えボタン3つ。ショートカットキーと同じ `setView` を呼ぶ。
for (const b of document.querySelectorAll('#views button[data-view]')) {
    b.onclick = () => setView(b.dataset.view);
}

el('gear').onclick = (e) => {
    if (el('more').hidden) openMenu(e.currentTarget.getBoundingClientRect(), 'app');
    else closeMenu();
};
// 目次を開閉するボタン（依頼 297）。メニューの「目次」と同じ `toggleToc` を呼ぶ。
// メニューだけでは利用者が目次の機能を見つけにくいため、上部のバーにも置く。
el('tocbtn').onclick = () => toggleToc();

el('dots').onclick = (e) => {
    if (el('more').hidden) openMenu(e.currentTarget.getBoundingClientRect());
    else closeMenu();
};

/// コード画面に行番号を表示するか。ノートは行番号で場所を示す文書ではないため、初期設定では表示しない。
let lineNo = false;

function setLineNo(on) {
    lineNo = !!on;
    window.amber.remember({ lineNo });
    if (editor) editor.updateOptions({ lineNumbers: lineNo ? 'on' : 'off' });
}

/// 文字の大きさの段階。2つの画面を並べたときに大きさがそろうように、コード画面と表示画面を同時に変える。
let fontStep = 0;
const FONT_BASE = 15;
const FONT_MIN = -4;
const FONT_MAX = 8;

function setFont(step, quiet) {
    fontStep = Math.max(FONT_MIN, Math.min(FONT_MAX, step));
    // 上限または下限に達した方向のボタンは無効にする。
    // 押下しても大きさが変わらないことを、ボタンの表示で伝えるためである。
    el('fontdown').disabled = fontStep <= FONT_MIN;
    el('fontup').disabled = fontStep >= FONT_MAX;
    // 保存した値を戻すだけの場合（`quiet`）は、設定を保存しない。起動しただけで設定を書き換えないためである。
    if (!quiet) window.amber.remember({ fontStep });
    const px = FONT_BASE + fontStep;
    if (editor) editor.updateOptions({ fontSize: px });
    el('read').style.fontSize = (px - 0.5) + 'px';
    // 起動時に保存した値を戻す場合は、メッセージを表示しない。起動した時点で表示する理由が無いため。
    if (!quiet && fontStep !== 0) say('文字の大きさ ' + px + 'px（' + keyText('⌘0') + ' で戻る）');
}

/// Ctrl＋ホイールで文字の大きさを変える（依頼 634）。Electron によるウィンドウ全体の拡大は `preventDefault` で止める。
/// トラックパッドのピンチは1回で数十回のイベントを送るため、移動量を合計してから1段だけ変える。
let zoomRoll = 0;
const ZOOM_NOTCH = 40;
window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomRoll += e.deltaY;
    if (Math.abs(zoomRoll) < ZOOM_NOTCH) return;
    // 1回の処理で1段だけ変え、合計した移動量を 0 に戻す。
    // マウスホイールは1目盛りで約 120 を送るため、割り算で数えると2段以上変わる。
    const way = zoomRoll > 0 ? -1 : 1;   // ホイールを手前に回すと小さくする
    zoomRoll = 0;
    if (el('cal').hidden) setFont(fontStep + way);
    else setCalFont(calFontStep + way);
}, { passive: false });

// 上部のバーの「A−」「A＋」のボタン（依頼 623）。キーと同じ関数（`setFont`）を呼ぶ。
el('fontdown').onclick = () => setFont(fontStep - 1);
el('fontup').onclick = () => setFont(fontStep + 1);
el('fontdown').title = '文字を小さく（' + keyText('⌘−') + '）';
el('fontup').title = '文字を大きく（' + keyText('⌘+') + '）';

/// カレンダーの文字の大きさの段階（依頼 623）。ノートとは別に設定し、`em` で指定した表の文字が同じ比率で変わる。
/// カレンダーの上部のボタンは、折り返して位置が動くため、大きさを変えない。
let calFontStep = 0;
const CAL_FONT_BASE = 14;
const CAL_FONT_MIN = -3;
const CAL_FONT_MAX = 6;
function setCalFont(step, quiet) {
    calFontStep = Math.max(CAL_FONT_MIN, Math.min(CAL_FONT_MAX, step));
    const box = el('calbox');
    const px = CAL_FONT_BASE + calFontStep;
    for (const part of box.querySelectorAll('.body, .calnone')) part.style.fontSize = px + 'px';
    box.querySelector('.fdown').disabled = calFontStep <= CAL_FONT_MIN;
    box.querySelector('.fup').disabled = calFontStep >= CAL_FONT_MAX;
    if (quiet) return;
    window.amber.remember({ calFontStep });
    say('カレンダーの文字 ' + px + 'px');
}

function toggleRead() { setView(view === 'read' ? 'write' : 'read'); }
function toggleSplit() { setView(view === 'split' ? 'write' : 'split'); }

function setZen(on) {
    zen = on;
    if (el('zenbtn')) { el('zenbtn').innerHTML = ZEN_ICON(on); el('zenbtn').title = on ? '元の大きさに戻す（F12 か Esc）' : 'ノートだけを大きく（F12）'; }
    applyView();
    // 元の大きさに戻すときは、メッセージを表示しない。`say('')` を呼ぶと空のメッセージが表示されるため。
    if (on) say('ノートだけを大きく（F12 か Esc で戻る）');
}

/// 文字数と行数を表示する。front matter は、利用者が書いた本文ではないため数えない。
/// 日本語は語の区切りが無く、空白で数えると1段落が1語になるため、語数ではなく文字数を数える。
function drawCount() {
    if (!editor || !state.open) { el('count2').textContent = ''; return; }
    const t = editor.getValue();
    const chars = [...t.replace(/\s/g, '')].length;
    const lines = t ? t.split('\n').length : 0;
    el('count2').textContent = chars.toLocaleString() + ' 文字 ・ ' + lines + ' 行';
}

/// 入力の途中の再描画は、入力が止まってから行う。
function readSoon() {
    if (view === 'write') return;
    clearTimeout(drawTimer);
    drawTimer = setTimeout(drawRead, 260);
}

async function drawRead() {
    if (view === 'write' || !state.open) return;
    // 変換中は、未確定の文字が消えるため再描画しない。`drawAfter` に記録し、変換が確定してから再描画する。
    if (composing) { drawAfter = true; return; }
    const seq = ++readSeq;
    // 描画を始めたときのノートを記録する。
    // 結果が返る前に利用者が別のノートを開いた場合に、前のノートの内容を表示しないためである。
    const of = state.open.path;
    let html;
    try {
        html = (await ask('html', { text: whole() })).html || '';
    } catch (e) {
        say('ノートを表示できませんでした: ' + why(e));
        return;
    }
    // 新しい再描画の要求がある場合は、古い結果を使わない。速く入力すると、古い結果が後から返ることがある。
    if (seq !== readSeq) return;
    if (!state.open || state.open.path !== of) return;
    // 空のノートでも入力を始められるように、空の段落を1つ置く。
    // `contenteditable` は中身が無いと caret を置く場所が無いため。
    el('read').innerHTML = html.trim() ? html : '<p data-line="' + headLines() + '" data-span="1"><br></p>';
    readDrawn(of);
    // 末尾に、caret を置ける空の行を置く。ノートが表や水平線で終わると、下に入力する場所が無いためである。
    // 空のままなら、文字に戻すときに除かれ、ファイルの内容は変わらない。
    tailStop();
    // 先頭が図やコードブロックの場合は、上にも caret を置ける空の行を置く。
    headStop(el('read'));
    // 空の注記と引用に、入力できる行を1つ置く。
    fillAlerts(el('read'));
    // `armRead` は、画像と図を描画する前に実行し、各ブロックに元の文字（`data-md`）を持たせる。
    // 描画でタグを置き換えたあとでは元の文字が分からず、ノートを保存できなくなるためである。
    armRead();
    findPictures();
    // 描いた直後の文字を控える。`syncRead` が、画面が変わっていないノートを保存しないため。
    readBase = { of, md: readToMd() };
    // コードブロックの色付けが終わってから、図を描画する。図の読み込みは `define` を一時的に隠すため、
    // 同時に実行すると、`define` を使う Monaco の言語の読み込みが失敗するためである。
    paintCode().then(drawDiagrams);
}

/// 末尾に空の段落を1つ置く（既に空の段落で終わっている場合は置かない）。
function tailStop() {
    const box = el('read');
    const last = box.lastElementChild;
    if (last && last.tagName === 'P' && !last.textContent.trim()) return;
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    box.append(p);
}

/// front matter の行数を返す。空のノートに置く段落の行番号に必要なため。
function headLines() {
    return state.head ? state.head.split('\n').length - 1 : 0;
}
