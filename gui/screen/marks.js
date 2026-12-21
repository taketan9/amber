'use strict';
// 書式のボタンと記号・絵文字・画像の追加・表示の切り替えと文字の大きさ。

// 書式のボタンの列

/// **ボタンを押下すると、利用者が自分で入力するはずの記号が入る。** ファイルは Markdown のままで、
/// ボタンで入れた記号と手で入力した記号は区別できない。
///
/// 何を入れるかは `amber-core` の `markdown::marks` が決める。デスクトップ版が自分で
/// `#` を数えると、iPhone 版と動作が異なってしまうため。
///
/// 並び順は iPhone 版と同じとする。上の一列はノートでよく使う記号で、
/// 残りはたまにしか使わない記号である。**十四個のボタンを一列に並べると、毎回使う五個のボタンが探しにくくなる。**
const MARKS = [
    [
        ['見出し', '⌘1', () => onRead() ? readHeading() : applyMark('heading')],
        ['箇条書き', '⌘⇧8', () => onRead() ? readBlockAs('ul') : applyMark('line', '- ')],
        // **表のセルでは何もしない。** 適用すると、表のすべての行に `- [ ] ` が付くため。
        ['チェックリスト', '⌘⇧9', () => onRead() ? readCheck() : applyMark('line', '- [ ] ')],
        ['番号リスト', '⌘⇧7', () => onRead() ? readBlockAs('ol') : applyMark('line', '1. ')],
        ['太字', '⌘B', () => onRead() ? readDress('bold') : applyMark('wrap', '**')],
        ['画像', '', pickPicture],
        // **「フロー」は「画像」の隣に置く。** 図は使う人と使わない人に分かれる機能で、折りたたんだ
        // 二列目に置くと、使う人にも機能があることに気づかれないため。
        ['フロー', '', cmdDiagram],
        // **「絵文字」は一列目に置く。** 毎日の返事に使うもので、折りたたんだ二列目に置くと
        // 機能があることに気づかれないため（依頼 418）。
        ['絵文字', '', openEmoji, '😀'],
    ],
    [
        ['斜体', '⌘I', () => onRead() ? readDress('italic') : applyMark('wrap', '*')],
        ['取り消し線', '⌘⇧X', () => onRead() ? readDress('strikeThrough') : applyMark('wrap', '~~')],
        ['|'],
        ['リンク', '⌘K', () => onRead() ? readPut('[リンクの文字](https://)') : put('[](https://)', 1)],
        // **セルを空で出さない。** 空の表では利用者が「これで合っているのか」を
        // 判断できず、入力の前に手が止まるため。サンプルの文字が入っていれば、
        // 上から順に置き換えるだけで済む。
        ['表', '⌘⇧T', () => onRead()
            ? readPut('| 見出し | 見出し |\n| --- | --- |\n| 項目 | 項目 |')
            : putAfterBlock('| 見出し | 見出し |\n| --- | --- |\n| 項目 | 項目 |', 2)],
        ['水平線', '', () => onRead() ? readPut('---') : putAfterBlock('---')],
        ['|'],
        ['引用', "⌘'", () => onRead() ? readBlockAs('blockquote') : applyMark('line', '> ')],
        ['注記', '', cmdAlert],
        // **ボタンの名前は「コードブロック」とする**（依頼 618・本人の決定）。
        //
        // 書式のボタンの列のすぐ上に「コード」という画面の切り替えのラベルがあるため、**「コード」という名前の
        // ボタンは置かない**。同じ名前が二つあると、押下する前にどちらの機能か分からないため。
        // 「コードブロック」なら、画面のラベルとは別のものだと名前から分かる。**書式のボタンの列でいちばん
        // 長い名前**だが、二列目は横にスクロールするため、ほかのボタンを画面の外へ押し出さない
        // （狭い画面でも収まる）。
        //
        // **中身は空で挿入する。** サンプルの文字を入れると（表はそうしている）、
        // コードブロックでは**まずサンプルを削除することになる**ため。コードブロックに入れたいのは
        // 利用者自身の文字で、書き換えるためのサンプルではない。
        ['コードブロック', '', () => (onRead() ? readFence() : putFence())],
        // **折りたたみ**（依頼 619・本人「コードがめちゃくちゃ長くて見にくい」）。
        // 記法は `<details>` とする。GitHub がそのまま折りたたんで表示する形で、メモ帳で開いた
        // 人にも「折りたたんであるもの」と読めるため。ambər だけの記号は作らない。
        ['折りたたみ', '', () => (onRead() ? readPut(FOLD.trimEnd()) : putFold())],
    ],
];

/// いま打っているのは表示画面か。
///
/// **表示している画面ではなく、フォーカスの位置で判定する。** 二つの画面を並べて表示しているときは両方が見えて
/// いるため、どちらの画面の操作かは、利用者が入力している場所で決める。
function onRead() {
    if (view === 'read') return true;
    if (view === 'write') return false;
    const at = getSelection()?.anchorNode;
    return !!at && el('read').contains(at.nodeType === 3 ? at.parentNode : at);
}
/// 書式のボタンの列の二列目は初期状態では折りたたんである。開いたままにしたかどうかは保存しておく。
let moreMarks = false;

function drawMarks() {
    const box = el('marks');
    box.innerHTML = '';
    MARKS.forEach((row, n) => {
        if (n > 0 && !moreMarks) return;
        const r = document.createElement('div');
        r.className = 'r';
        // **「ほかの記号」のボタンはスクロールさせない。** 書式のボタンの列は狭い画面で横にスクロールするため、
        // ボタンが増えると「ほかの記号」が右へ押し出されて**画面の外**へ出てしまう。
        // 折りたたみと展開のボタンが見えないと、二列目があること自体が
        // 分からないため、スクロールするのは記号のボタンだけにして、このボタンは端に残す。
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
            // **ボタンには名前だけを表示し、アイコンは置かない。**
            //
            // アイコンだけのボタンは、初めて使う人には何のボタンか分からないため（本人の判断）。
            //
            // **分かりやすさを、翻訳の都合で犠牲にしない。** 他の言語に対応する際は、名前を
            // その国の言葉に置き換えればよい（アイコンにしても、`⌗` が「注記」だと
            // 分かる人はどの国にもいない）。名前にアイコンを添えることもしない。名前で意味が
            // 分かるところにアイコンを添えても、二度読むことになるだけのため。
            b.textContent = name;
            // **例外は「絵文字」のボタンだけとする**（依頼 419・本人の決定）。
            // 「絵文字」と書くより 😀 のほうが速く分かり、しかも
            // **翻訳が要らない**。押下すると表示されるもののサンプルがアイコンそのものであり、
            // このボタンだけはアイコンが名前より多くを伝えるため。
            if (icon) b.textContent = icon;
            b.title = key ? `${name}（${keyText(key)}）` : name;
            // 押下した時点でフォーカスを移さない。移すと、どこに挿入するかを
            // 決める手がかり（選択した範囲）が先に消えるため。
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
            // **記号のボタンのすぐ右に置く**（本人の指摘）。端に寄せると、押下するボタンから
            // いちばん遠くなるため。記号の列の続きに見えるほうが、「ほかにもある」ことも伝わる。
            //
            // **vim のボタンは置かない。** 使う人は少なく、毎日表示する
            // 書式のボタンの列に置く必要は無いため。vim モードは ⚙ の中にある。
            const sep = document.createElement('div');
            sep.className = 'sep';
            const more = document.createElement('button');
            // **ボタンは文字で表示する。** 「…」では押下するまで何が表示されるか分からないため。
            // 「ほかの記号」なら、押下する前に分かる。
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

/// 選択した範囲を core に渡し、返ってきた文字で置き換える。
///
/// 関数の名前を `mark` にしないのは、**葉のロゴを描く `mark(size)` が既にある**ためである。
/// 同じ名前にすると `mark(size)` を上書きし、デスクトップ版の左上に `[object Promise]` が表示される。
///
/// **位置は渡さない。** JS は UTF-16 の単位で数え、Rust は文字の単位で数えるため、
/// 絵文字が一つ含まれるだけで範囲の境目がずれる。そのため、選択した文字そのものを渡す。
async function applyMark(kind, withWhat) {
    if (!editor || view === 'read') return;
    const model = editor.getModel();
    let sel = editor.getSelection();
    // 行頭の記号と見出しは、範囲を選択していなくても caret のある行を対象とする。
    if (kind !== 'wrap') {
        // **注記の本文をすべて選択している場合は、注記のラベルの行も一緒に渡す**（依頼 771）。
        // 引用とチェックリストのボタンは注記を外す決まりで、本文の行だけを渡すと
        // 中身の無いラベル（`> [!NOTE]`）が残るため。ラベルを外すかどうかは core が決める。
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
    // 範囲を選択せずに記号で挟んだ場合は、**caret を記号のあいだに置く**。利用者はそこに入力するため。
    const inside = kind === 'wrap' && before === '';
    const end = inside
        ? new monaco.Selection(start.lineNumber, start.column + (withWhat || '').length,
                               start.lineNumber, start.column + (withWhat || '').length)
        : new monaco.Selection(start.lineNumber, start.column, endLine, endCol);
    editor.executeEdits('marks', [{ range: sel, text: after }], [end]);
    editor.focus();
}

/// `from` 行目から `to` 行目（1 から数える）が注記の本文のすべてなら、注記のラベルの行の番号を返す（依頼 771）。
///
/// 本文の一部だけを選択している場合は `0` を返す。ラベルを渡すと、選択していない本文の行まで
/// 注記から外れるため。
function alertTop(model, from, to) {
    const quoted = (n) => n >= 1 && n <= model.getLineCount() && /^\s*>/.test(model.getLineContent(n));
    const label = (n) => /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.test(model.getLineContent(n));
    for (let n = from; n <= to; n += 1) if (!quoted(n) || label(n)) return 0;
    if (quoted(to + 1)) return 0;
    let n = from - 1;
    while (quoted(n) && !label(n)) n -= 1;
    return quoted(n) && label(n) && n === from - 1 ? n : 0;
}

/// 表と水平線を、caret のあるブロックの**後ろ**に入れる（依頼 772・本人が決めた）。
///
/// caret の位置に入れると、表は行の先頭から始まらないため表にならず、元の行も2つに分かれて、
/// 見出し・項目・表が壊れるため。表示画面の表と水平線も「そのブロックの次」に入るので、2つの画面の結果をそろえる。
/// **前後には空行を入れる。** 段落のすぐ下の `---` は、ほかのアプリでは前の行を見出しにするため。
/// どのブロックの後ろかは core が決める（`blockEnd`）。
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
        // caret が空行にある場合は、その空行に入れる。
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

/// ひな形の文字を挿入して、入力を始める位置に caret を置く。
///
/// `caret` は**挿入した文字の先頭から数えた文字数**で、その位置から入力できるように
/// する。省いた場合は、挿入した文字の末尾に caret を置く。**縦棒の数の管理は amber が行う**ため、
/// 配置の行（`:---`）の書き方を利用者が覚えている必要は無い。
// 絵文字

/// 絵文字の一覧は core が持っている（依頼 418）。**一度だけ取得する。**
let faces = null;
/// 最近使った絵文字。**記録するのは文字だけとする。** 名前は一覧から取得できるため。
let usedFaces = [];
/// いま表示しているグループ（`0` は「最近つかったもの」）。
let faceTab = 0;

/// 絵文字のパネルを表示する。
///
/// **押下して挿入するだけにする。** `:tada:` のような記法には対応しない
/// （本人：「僕でも :tada とか打たない」）。覚える記法が
/// 増えるだけで、ノートに残るのは同じ一文字のため。
///
/// **ノートに残すのは絵文字そのものとする。** `:tada:` と書いて表示のときだけ
/// 絵文字にする方法は採らない。amber の外では意味の分からない文字が残り、
/// 「表示画面のまま編集できる」こととも相性が悪いため（絵文字から名前は一意に決まらない）。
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
    // **パネルは、書式のボタンの列の「絵文字」ボタンの真上に表示する。** 真上に置かないと、
    // 押下したボタンと表示されたパネルの関係が分からないため。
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
/// パネルの外を押下したら閉じる。**パネルの中と、書式のボタンの列の絵文字のボタンは「外」として扱わない。**
/// 絵文字のボタンの押下でここが閉じると、開閉が 1 回分ずれるため。
function closeEmojiOnce(e) {
    if (el('emoji').contains(e.target)) return;
    if (e.target.closest && e.target.closest('#marks button')?.title.startsWith('絵文字')) return;
    closeEmoji();
}

el('emojifind').oninput = () => drawFaces();
el('emojifind').onkeydown = (e) => {
    e.stopPropagation();
    if (e.code === 'Escape') { e.preventDefault(); closeEmoji(); return; }
    // **検索して Enter を押下すると、いちばん上の絵文字を挿入する。** 検索した人に、さらに
    // 目で探して押下する操作をさせないため。
    if (isEnter(e) && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        const first = shownFaces()[0];
        if (first) putFace(first.ch);
    }
};

function drawFaceTabs() {
    const tabs = el('emojitabs');
    // 先頭のタブは「最近つかったもの」とする。二度目からは、このタブだけで済む人が多いため。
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

/// いま表示する絵文字の一覧を返す。**検索しているときはグループを無視する。** 検索した人が
/// 探しているのは絵文字であって、どのグループに属するかではないため。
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

/// 選択された絵文字を、いま入力している位置へ挿入する。
///
/// **パネルは閉じない。** 絵文字は続けて入れることが多く（「👍✨」）、一つ挿入する
/// たびにパネルを開き直させないため。パネルを閉じるのは Esc を押下したときか、パネルの外を押下したときとする。
function putFace(ch) {
    // **二つの画面を並べて表示している場合は、記録した caret の位置で挿入先を決める。** パネルを押下した時点でフォーカスは
    // パネルの検索欄に移っているため、`onRead()`（現在の選択範囲）は表示画面を指さない。
    // そのままでは、表示画面に入力していた絵文字がコード画面へ入るため。
    const spotInRead = caretSpot && el('read').contains(
        caretSpot.startContainer.nodeType === 3 ? caretSpot.startContainer.parentNode : caretSpot.startContainer);
    if (onRead() || (view === 'split' && spotInRead)) {
        // **記録した位置へ caret を戻してから挿入する。** `focus()` だけでは caret が
        // 先頭へ移り、絵文字がノートの先頭に入るため（依頼 461）。
        if (!caretBack(el('read'))) el('read').focus();
        // 範囲を選択していた場合は、先に選択した範囲を削除する（依頼 770・Backspace と同じ削除のしかた）。
        cutSpan(el('read'));
        typeIn(ch);
    } else {
        put(ch);
    }
    // 「最近つかったもの」に追加する。**既にある絵文字は先頭へ移す**（同じ絵文字を二つにしない）。
    usedFaces = [ch, ...usedFaces.filter((x) => x !== ch)].slice(0, 24);
    window.amber.remember({ faces: usedFaces });
    if (faceTab === 0 && !el('emojifind').value.trim()) drawFaces();
}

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

/// ブロックを挿入して、caret をその中に置く（依頼 618・619）。
///
/// **行の途中に挿入すると、ブロックにならない。** `` ``` `` も `<details>` も行の
/// 先頭に無いとただの文字として扱われる。`もとの一行。```` の形でつながって入ると、**コードブロックが
/// 始まらないまま次の行を取り込み**、「表示」画面に空のコードブロックが表示されるため。
/// 入力している行に文字がある場合は、先に改行する。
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
///
/// **サンプルの文字を入れる**（表と同じ・依頼 619）。空で挿入すると、利用者は「ここに何を
/// 書くのか」を思い出すところから始めることになるため。上から順に置き換えるだけで済むようにする。
const FOLD = '<details>\n<summary>見出し</summary>\n\n中身\n\n</details>\n';
function putFold() {
    putBlock(FOLD, '<details>\n<summary>'.length);
}

/// 画像をノートと同じフォルダに保存して、リンクを挿入する。
///
/// **画像はノートと同じフォルダに保存する。** 同期しているフォルダを別の端末で開いたとき、
/// 画像だけが同期されないノートでは「削除されたのか、元から無いのか」が分からないため。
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
        // **どちらの画面でもリンクを挿入する。** `put` は「表示」画面では何もせずに戻るため、
        // 画面を確認せずに `put` を呼ぶと、**画像はフォルダに保存されたのに
        // リンクがどこにも入らない**。その結果、どのノートからも参照されない画像が
        // `attachments/` にたまる（ほかの記号は、書式のボタンの列の処理で画面を確認している）。
        if (onRead()) await readPut(`![](${r.link})`);
        else put(`![](${r.link})\n`);
        zonesSoon();
    } catch (e) {
        say('画像を置けません: ' + why(e));
    }
}

// 表示画面

/// いま右側に表示している画面。`write` / `read` / `split` のいずれか。
///
/// **二つの画面は重ねずに横へ並べる。** 同じ場所に重ねて片方を `display:none` にすると、
/// Monaco の `automaticLayout` が幅ゼロのまま測り、表示を戻したときに折り返しが
/// 直るまで一瞬レイアウトが崩れるため。非表示にするのは片方だけで、並び順は変えない。
/// **初期設定は「表示」とする。** ノートを開いて最初に見たいのは整形された内容で、記号の並びではないため。
/// 書きたくなったら、表示画面のままその場で入力できる。
let view = 'read';
/// ノートだけを大きく表示する状態（Inkdrop の distraction free と同じ機能）。
let zen = false;
/// 再描画の世代番号。遅れて返ってきた古い HTML で、新しい画面を上書きしないために使う。
let readSeq = 0;
/// 再描画を遅らせるタイマー。**書き戻しの `readTimer` とは別のもの**である。
/// こちらは「入力したので再描画する」、`readTimer` は「入力したので書き戻す」ためのタイマー。
let drawTimer = null;

/// front matter を戻した、ファイルにあるとおりの内容を返す。
///
/// **チェックボックスの行番号は、この内容で数えた行番号である。** 本文だけを渡すと、
/// front matter の行数の分だけずれた行のチェックボックスに印が付くため。
function whole() {
    return state.head + (editor ? editor.getValue() : '');
}

function applyView() {
    // **カレンダーを表示しているあいだは、ノートの画面を非表示にする**（依頼 478）。
    // 同じ場所を使うため、両方は表示できない。
    el('cal').hidden = !calOn;
    const open = !!state.open && !calOn;
    // **上部のバーは常に表示する。** 設定（⚙）はノートを開いていなくても必要なため。
    // 「保存場所を変える」は、ノートが一つも無いときにこそ使う操作である。
    el('top').hidden = false;
    for (const id of ['title', 'views', 'fontbtns', 'count2', 'state', 'dots', 'tocbtn']) el(id).hidden = !open;
    el('blank').hidden = open || calOn;
    el('work').hidden = !open;
    if (calOn) el('stripwrap').hidden = true;
    el('ed').hidden = !open || view === 'read';
    el('read').hidden = !open || view === 'write';
    el('toc').hidden = !open || !tocOn;
    // **表示画面でも書式のボタンの列を表示する。** 書式のボタンの列は記号を覚えていない人のためのもので、
    // 記号が見えない表示画面でこそ必要なため。
    document.body.classList.toggle('reading', false);
    document.body.classList.toggle('split', view === 'split');
    document.body.classList.toggle('zen', zen);
    for (const b of document.querySelectorAll('#views button[data-view]')) {
        b.classList.toggle('on', b.dataset.view === view);
    }
    // 幅が変わったため、エディタのレイアウトを計算し直す。**非表示の反映が終わった後で行う**（現在のフレームでは
    // まだ古い幅しか取得できないため）。
    if (editor && view !== 'read') setTimeout(() => editor.layout(), 0);
    // **再描画の完了を待つ Promise を返す。** 画面を切り替えたあとに「直前の位置」へ
    // caret を置くには、表示画面の再描画が終わってから置く必要があるため。
    // 終わる前に置くと、選択範囲が古い DOM のものになり、caret を置けない。
    const drawn = open && view !== 'write' ? drawRead() : Promise.resolve();
    if (open && tocOn) drawToc();
    return drawn;
}

/// いま参照している（入力している）のがファイルの何行目かを返す（`headLines` は下にある）。
///
/// 同じノートなら、画面を切り替えても同じ位置を表示する。切り替えた
/// 先で毎回先頭へ移ると、**切り替えるたびに位置を探し直す**ことになるため。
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
///
/// **図の中には caret を置かない。** 図は caret を置けないブロックで、caret を置くと
/// 押下するものが入力するものに見えるため。**図の一つ上**に置く（本人の言葉で
/// 「マーメイドのちょっと上にカーソルがあればいい」）。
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
    // caret を置けないブロック（図・コードブロック・画像）の場合は、その一つ上の入力できるブロックに置く。
    let land = hit;
    while (land && richBlock(land)) land = land.previousElementSibling;
    // **フォーカスを移してから caret を置く。** 置くだけでは、画面にフォーカスが無いあいだの
    // 選択範囲はどの要素にも属さず、そのまま入力しても文字が入らないため
    // （`setView` は「表示」に切り替えるときにフォーカスを外すため、そのあとにこの処理が必要になる）。
    if (land && rd.isContentEditable) {
        rd.focus();
        landAt(land, null);
    }
}

async function setView(v) {
    // **Markdown 以外のファイルは、表示画面に切り替えない**（依頼 668）。`⌘E` も上部のバーの
    // ボタンもこの関数を呼ぶため、ここ一か所で断る。表示画面で開いて保存すると
    // `# ` が見出しに変換され、**動かないコードができるため。**
    if (v !== 'write' && state.guest && state.open && !isMd(state.open.path)) {
        say('表示できるのは Markdown だけです（このファイルはそのまま直せます）');
        return;
    }
    // **失われる文字が無い場合は、待たずにその場で切り替える。** 呼び出した側は、この関数を
    // 待たずに次の行で `view` やエディタを使うため（`toSource`・`toggleRead`）。確認するときだけ待つ。
    if (v !== view && leaveLoses() && !(await mayLeaveRead())) return;
    // **画面を切り替える前に、表示していた位置を記録する。** 画面を切り替えたあとでは、
    // 前の画面の caret もスクロール位置も残っていないため。
    const at = whereAmI();
    view = v;
    const drawn = applyView();
    window.amber.remember({ view: v });
    if (v === 'read') document.activeElement?.blur();
    else if (editor) editor.focus();
    await drawn;
    goToLine(at);
}

/// 上部のバーにある画面の切り替えボタン 3 つ。**ボタンもキーも、同じ関数（`setView`）を呼ぶ。**
for (const b of document.querySelectorAll('#views button[data-view]')) {
    b.onclick = () => setView(b.dataset.view);
}

el('gear').onclick = (e) => {
    if (el('more').hidden) openMenu(e.currentTarget.getBoundingClientRect(), 'app');
    else closeMenu();
};
// 目次を開閉するボタン。メニューの「目次」と同じ関数（`toggleToc`）を呼ぶ。
// メニューだけにすると、利用者が目次の機能を見つけられないため、上部のバーにもボタンを置く
// （`#meta` の幅を固定したため、ボタンを置く幅は空いている。依頼 297）。
el('tocbtn').onclick = () => toggleToc();

el('dots').onclick = (e) => {
    if (el('more').hidden) openMenu(e.currentTarget.getBoundingClientRect());
    else closeMenu();
};

/// 「コード」の画面に行番号を表示するか。**初期設定では表示しない。** ノートは
/// 行番号で場所を示す文書ではないため、通常は行番号の列が不要である。
let lineNo = false;

function setLineNo(on) {
    lineNo = !!on;
    window.amber.remember({ lineNo });
    if (editor) editor.updateOptions({ lineNumbers: lineNo ? 'on' : 'off' });
}

/// 文字の大きさ。**編集画面と表示画面の大きさを同時に変える。** 片方だけを変えると、
/// 二つの画面を並べたときに同じノートが二つの大きさで表示されるため。
let fontStep = 0;
const FONT_BASE = 15;
const FONT_MIN = -4;
const FONT_MAX = 8;

function setFont(step, quiet) {
    fontStep = Math.max(FONT_MIN, Math.min(FONT_MAX, step));
    // 上限または下限に達したら、その方向のボタンを無効にする。押下しても変わらないのに
    // 押下できる見た目のままだと、ボタンが動作していないように見えるため。
    el('fontdown').disabled = fontStep <= FONT_MIN;
    el('fontup').disabled = fontStep >= FONT_MAX;
    // **保存した値を戻すだけの場合（`quiet`）は、設定を保存しない。** 保存すると、起動しただけで設定が書き換わるため。
    if (!quiet) window.amber.remember({ fontStep });
    const px = FONT_BASE + fontStep;
    if (editor) editor.updateOptions({ fontSize: px });
    el('read').style.fontSize = (px - 0.5) + 'px';
    // 起動時に保存した値を戻す場合は、メッセージを表示しない。起動した時点で表示する理由が無いため。
    if (!quiet && fontStep !== 0) say('文字の大きさ ' + px + 'px（' + keyText('⌘0') + ' で戻る）');
}

/// **Ctrl＋ホイールで文字の大きさを変える**（依頼 634・本人「無意識に実施したんだけど
/// 有効じゃなかったので、ちょっと違和感があったんだ」）。
///
/// ほとんどのデスクトップアプリがこの操作で文字の大きさを変えるため、利用者は無意識にこの操作をする。
/// `preventDefault` は必要である。呼ばないと Electron がウィンドウ全体を拡大し、ノートだけでなく上部のバーも列も大きくなるため。
///
/// **ホイールの移動量をためてから一段だけ変える。** トラックパッドのピンチ操作も同じ形（`ctrlKey` 付きの
/// ホイール）のイベントで届くが、一回のピンチで数十回のイベントが届くため、そのまま一段ずつ
/// 数えると最小から最大まで一瞬で変わってしまうため。
let zoomRoll = 0;
const ZOOM_NOTCH = 40;
window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomRoll += e.deltaY;
    if (Math.abs(zoomRoll) < ZOOM_NOTCH) return;
    // **一回の処理で一段だけ変える。** マウスホイールの一目盛りで移動量が 120 ほど届くため、割り算で数えると
    // 一目盛りで二段も三段も変わってしまう。ためた移動量はここで 0 に戻す。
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

/// カレンダーの文字の大きさ（依頼 623）。**ノートの文字の大きさとは別に設定する。** セルの中の文字の大きさは
/// すべて `em` で指定しているため、表の基準の大きさを一つ変えれば全体が同じ比率で変わる。カレンダーの上部の
/// ボタンは大きくしない。大きくするたびにボタンの行が折り返し、押下したボタンの位置が変わるため。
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

/// いまの文字数と行数を表示する。
///
/// **数えるのは本文だけとする。** front matter（タイトル・タグ・作成日）はノートを
/// 説明する情報で、利用者が書いた量ではないため。語数ではなく文字数にしたのは、日本語には
/// 語の区切りが無いためである。空白で区切って数えると、一段落が「1 語」になる。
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
    // **変換中は再描画しない。** 再描画すると未確定の文字が消えるため。再描画の要求は
    // 記録しておき、確定してから実行する（同期先の変更の取り込み・テーマの変更・
    // チェックボックスの押下）。同期先の変更の取り込みは待っても問題ない（ファイルは既に同期先の内容で、
    // こちらが書き戻すときに統合される）。
    if (composing) { drawAfter = true; return; }
    const seq = ++readSeq;
    // 描画を始めたときのノートを記録する。結果が返ってきたときに別のノートが開いていたら
    // 結果を捨てる。「コード」の画面へ切り替えてから別のノートを開くと再描画が
    // 実行されない。そのため、遅れて届いた前のノートの内容が、今のノートとして表示されてしまう。
    const of = state.open.path;
    let html;
    try {
        html = (await ask('html', { text: whole() })).html || '';
    } catch (e) {
        say('組めません: ' + why(e));
        return;
    }
    // 新しい要求に追い越された結果は捨てる。速く入力すると、古い結果が後から届くため。
    if (seq !== readSeq) return;
    if (!state.open || state.open.path !== of) return;
    // 空のノートでも入力を始められるように、空の段落を一つ置く。
    // `contenteditable` は中身が無いと caret を置く場所が無いため。
    el('read').innerHTML = html.trim() ? html : '<p data-line="' + headLines() + '" data-span="1"><br></p>';
    readDrawn(of);
    // **末尾には、常に caret を置ける空の行を置く。**
    //
    // 表や水平線でノートが終わっていると、その下に caret を置く方法が
    // 無いため（表の外側は表の一部ではないので、矢印キーでも出られない）。
    // 空のままなら文字に戻すときに除かれるため、ファイルの内容は変わらない。
    tailStop();
    // 先頭が図やコードブロックの場合は、その上にも caret を置ける空の行を置く（`tailStop` と対になる処理）。
    headStop(el('read'));
    // 空の注記と引用に、入力できる行を一つ置く。
    fillAlerts(el('read'));
    // **各ブロックに元の文字（`data-md`）を持たせる処理（`armRead`）を先に行う。** 画像や図はこのあと
    // タグを置き換える（`<pre>` → `<div class="mermaid">`、`<img>` → `<figure>`）。置き換える前に
    // 元の文字を持たせておかないと、引き継ぐ情報が無くなり、図を入れたノートで
    // 保存が何も通知せずに止まるため。
    armRead();
    findPictures();
    // 描いた直後の文字を控える。`syncRead` が、画面が変わっていないノートを保存しないため。
    readBase = { of, md: readToMd() };
    // **コードブロックの色付けを先に行い、図の描画はそのあとに行う。** 図の読み込みは `define` を一時的に
    // 隠す処理を含み、Monaco はそのあいだに言語の定義を読み込むことがある
    // （`rust.js` は `define` を呼ぶ）。処理が重なると、コードブロックと図の両方があるノートで
    // どちらかが失敗するため。並行して実行しても速くならないため、順に実行する。
    paintCode().then(drawDiagrams);
}

/// 末尾に空の段落を一つ置く（既に空の段落で終わっている場合は置かない）。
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
