/* 総当たり（位置×操作の総当たり）のうち、**アプリの中で動く部分**。
 *
 *     scripts/grid.mjs が CDP でデスクトップ版に読み込ませ、`__g.…` として呼び出す。
 *
 * このファイルが持つのは「caret をどこに置くか」「どう操作するか」「現在何が表示されているか」だけである。
 * **何が正しいかは判断しない。** 判断は `grid.mjs` が行う。
 *
 * **切り出した表示画面のコードと同じ決まりで書く。** 画面の要素を直接操作せず、`el('read')` と
 * デスクトップ版の関数（`openNote`・`setView`・`save`・`MARKS`・`putFace`…）だけを呼び出す。
 * iPhone 版の `WKWebView` で使う場合に、そのまま読み込めるようにするためである。
 *
 * **このファイルは通常の JS のファイルである。** `walk.mjs` の先頭の注意（逆引用符と
 * 円記号をテンプレートの中に書けない）は、このファイルには当てはまらない。
 * `grid.mjs` がこのファイルを読み込み、そのまま `Runtime.evaluate` に渡すためである。
 */
window.__g = {
    /// 現在操作の対象にしている1行の要素と、その中の caret の位置。
    line: null,
    pos: 0,

    pause(ms) { return new Promise((g) => setTimeout(g, ms)); },

    /// 本文をすべて置き換えて、表示画面を作り直す。**front matter は残す。**
    ///
    /// `readSourceEdit` と同じ書き方（front matter の後ろに1行空ける）にする。
    /// 空けないと、本文を置いただけで往復の試験に差分が出るため。
    async body(md, note) {
        if (!state.open || state.open.path !== note) {
            await openNote(note);
            await this.pause(150);
        }
        if (view !== 'write') { await setView('write'); await this.pause(120); }
        loading = true;
        editor.setValue(state.head ? '\n' + md : md);
        loading = false;
        state.dirty = true;
        await save();
        await setView('read');
        await this.pause(150);
        this.line = null;
        this.pos = 0;
        return whole();
    },

    /// 利用者が入力したときと同じイベントを送り、表示画面の内容を一度 Markdown に書き戻させる（正規化）。
    async settle() {
        el('read').dispatchEvent(new Event('input'));
        await this.pause(950);
        return whole();
    },

    /// 表示画面の中で、`text` を含む最初のテキストノードを探す。
    seek(text) {
        const box = el('read');
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walk.nextNode())) {
            const at = node.data.indexOf(text);
            if (at >= 0) return { node, at };
        }
        return null;
    },

    /// 1行として扱う要素（項目・段落・見出し・セル）を返す。
    lineOf(node) {
        const n = node.nodeType === 3 ? node.parentElement : node;
        return n ? n.closest('li, p, h1, h2, h3, h4, h5, h6, td, th') : null;
    },

    /// 表示画面の直下で、そのノードを含むブロックの番号を返す。
    blockIndex(node) {
        const box = el('read');
        let n = node && node.nodeType === 3 ? node.parentElement : node;
        while (n && n.parentElement !== box) n = n.parentElement;
        return n ? [...box.children].indexOf(n) : -1;
    },

    /// `text` の**先頭・中央・末尾**に caret を置く。
    ///
    /// **利用者が押下したときと同じ手順にする。** 画面にフォーカスを渡し、選択範囲を置き、
    /// `selectionchange` を発生させる。デスクトップ版はこのイベントで caret の位置を記録するため（依頼 461）。
    /// 戻り値は、caret を置いたノードとブロックの番号、およびノードの文字列の中で何文字目か。
    spot(text, where) {
        const box = el('read');
        let node;
        let off;
        if (text === '') {
            // 空のノートの場合は、最初の段落の先頭に置く。
            const first = box.firstElementChild;
            if (!first) return { bad: '画面に何もありません' };
            const r = document.createRange();
            r.selectNodeContents(first);
            r.collapse(true);
            box.focus();
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            document.dispatchEvent(new Event('selectionchange'));
            this.line = first;
            this.pos = 0;
            return { block: this.blockIndex(first), tag: first.tagName, pos: 0, text: first.textContent };
        }
        const hit = this.seek(text);
        if (!hit) return { bad: '画面に「' + text + '」がありません' };
        node = hit.node;
        const n = text.length;
        off = hit.at + (where === 'head' ? 0 : where === 'mid' ? Math.floor(n / 2) : n);
        const r = document.createRange();
        r.setStart(node, off);
        r.collapse(true);
        box.focus();
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
        const line = this.lineOf(node);
        this.line = line;
        this.pos = line ? caretIn(line) : off;
        return {
            block: this.blockIndex(node),
            tag: line ? line.tagName : node.parentElement.tagName,
            pos: this.pos,
            text: line ? line.textContent : node.data,
        };
    },

    /// `a` の先頭から `b` の末尾までを選択する（`b` が無い場合は `a` だけを選択する）。
    select(a, b) {
        const box = el('read');
        const from = this.seek(a);
        if (!from) return { bad: '画面に「' + a + '」がありません' };
        const to = b ? this.seek(b) : from;
        if (!to) return { bad: '画面に「' + b + '」がありません' };
        const r = document.createRange();
        r.setStart(from.node, from.at);
        r.setEnd(to.node, to.at + (b || a).length);
        box.focus();
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
        this.line = this.lineOf(from.node);
        this.pos = this.line ? caretIn(this.line) : from.at;
        return { block: this.blockIndex(from.node), to: this.blockIndex(to.node), picked: sel.toString() };
    },

    /// 表示画面の文字列をすべて選択する。⌘A の標準の動作と同じく、編集できる要素の中だけを選択する。
    selectAll() {
        const box = el('read');
        box.focus();
        const r = document.createRange();
        r.selectNodeContents(box);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
        this.line = null;
        this.pos = 0;
        return { picked: sel.toString().length };
    },

    /// 表示画面のブロックを、それぞれ Markdown に変換した一覧を返す（`paperToMd` と同じ分け方）。
    blocks() {
        const box = el('read');
        return [...box.children].map((n) => (richBlock(n)
            ? (n.dataset.md === undefined ? null : n.dataset.md)
            : blockToMd(n)));
    },

    /// 現在の状態を返す。**判断はせず**、表示されているものを返すだけとする。
    state() {
        const box = el('read');
        const sel = getSelection();
        let n = sel && sel.rangeCount ? sel.anchorNode : null;
        const holder = n && n.nodeType === 3 ? n.parentElement : n;
        const caretRead = !!holder && box.contains(holder);
        let again = null;
        try { again = paperToMd(box, state.head); } catch (e) { again = 'throw: ' + e.message; }
        return {
            md: whole(),
            // **front matter を付けて返す。** `whole()` と同じ形で比較できるようにするため。
            again: typeof again === 'string' && !again.startsWith('throw:') ? state.head + again : again,
            caretRead,
            focusRead: document.activeElement === box || box.contains(document.activeElement),
            block: caretRead ? this.blockIndex(holder) : -1,
            lineText: this.line && box.contains(this.line) ? this.line.textContent : null,
            veil: !el('veil').hidden,
            emoji: !el('emoji').hidden,
            more: !el('more').hidden,
            said: el('say').classList.contains('on') ? el('say').textContent : '',
            state: el('state').textContent,
            view,
            // 失敗の原因を調べるための DOM（結果の表示には、失敗した項目の分だけを残す）。
            html: box.innerHTML,
        };
    },

    /// 書式のボタンの列のボタンを、名前で指定して押下する。
    mark(name) {
        const found = MARKS.flat().find((m) => m[0] === name);
        if (!found || !found[2]) return { bad: '書式のボタンの列に「' + name + '」がありません' };
        const r = found[2]();
        return r && typeof r.then === 'function' ? r : undefined;
    },

    /// 入力を求めるボタン（注記など）を押下する。表示されたダイアログに候補がある場合は1つ目を選択し、
    /// 入力欄だけの場合は、入力済みの値（空なら「試し」）で閉じる。
    async markAnswering(name) {
        this.mark(name);
        for (let i = 0; i < 6; i += 1) {
            await this.pause(300);
            if (el('veil').hidden) break;
            const first = document.querySelector('#veil #sheet .items .it');
            if (first) { first.click(); continue; }
            const box = document.querySelector('#veil input');
            closeSheet(box && box.value ? box.value : '試し');
        }
        return true;
    },

    /// 絵文字を、**絵文字の一覧を開いてから**入力する。
    /// 一覧を開くとフォーカスが一覧へ移り、それが依頼 461 の不具合の原因だったため、開かずに入力すると試験にならない。
    async face(ch) {
        await openEmoji();
        await this.pause(200);
        putFace(ch);
        await this.pause(120);
        closeEmoji();
        return true;
    },

    /// 表示画面の貼り付けのハンドラへ、利用者が貼り付けたときと同じ形でイベントを送る。
    paste(plain, html) {
        const box = el('read');
        const dt = new DataTransfer();
        dt.setData('text/plain', plain || '');
        if (html) dt.setData('text/html', html);
        box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        return true;
    },

    /// 現在操作の対象にしている行のチェックボックスを押下する。
    tick() {
        const li = this.line && this.line.closest ? this.line.closest('li') : null;
        const b = li ? li.querySelector(':scope > .box') : null;
        if (!b) return { bad: 'その行にチェックボックスがありません' };
        b.click();
        return true;
    },

    /// 表の操作を実行する。
    table(what) { tableDo(what); return true; },

    /// 画面に表示されているダイアログ・絵文字の一覧・メニューを、すべて閉じる。
    tidy() {
        if (!el('emoji').hidden) closeEmoji();
        if (!el('more').hidden) closeMenu();
        if (!el('veil').hidden) closeSheet(null);
        if (!el('studio').hidden) el('studio').hidden = true;
        el('say').classList.remove('on');
        return true;
    },

    /* コード画面 */

    /// コード画面で、`text` を含む最初の行の先頭・中央・末尾に caret を置く。
    codeSpot(text, where) {
        const model = editor.getModel();
        for (let ln = 1; ln <= model.getLineCount(); ln += 1) {
            const s = model.getLineContent(ln);
            const at = s.indexOf(text);
            if (at < 0) continue;
            const col = 1 + at + (where === 'head' ? 0 : where === 'mid' ? Math.floor(text.length / 2) : text.length);
            editor.setPosition({ lineNumber: ln, column: col });
            editor.focus();
            return { line: ln, col, text: s };
        }
        return { bad: 'コード画面に「' + text + '」がありません' };
    },

    /// コード画面で、`a` の先頭から `b` の末尾までを選択する。
    codeSelect(a, b) {
        const model = editor.getModel();
        let from = null;
        let to = null;
        for (let ln = 1; ln <= model.getLineCount(); ln += 1) {
            const s = model.getLineContent(ln);
            if (!from && s.includes(a)) from = { ln, col: 1 + s.indexOf(a) };
            if (from && s.includes(b || a)) {
                to = { ln, col: 1 + s.indexOf(b || a) + (b || a).length };
                if (b === undefined || s.includes(b)) break;
            }
        }
        if (!from || !to) return { bad: 'コード画面に対象の文字列が見つかりません' };
        editor.setSelection(new monaco.Selection(from.ln, from.col, to.ln, to.col));
        editor.focus();
        return { from, to };
    },

    codeText() { return editor.getValue(); },
};
true;
