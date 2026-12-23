'use strict';
// 表示画面のクリックと右クリック：チェックボックス・リンク・画像の拡大と大きさと説明文。

/// 表示画面の中で押下できるもの（チェックボックス・図・リンクなど）の処理。
el('read').addEventListener('click', async (e) => {
    const box = e.target.closest('.box');
    if (box) {
        // 押下した時点で、保存の結果を待たずに、チェックの表示を切り替える（`PAPER.ja.md` 六章の己）。
        const line = Number(box.dataset.line);
        const done = box.textContent.trim() === '☐';
        box.textContent = done ? '☑' : '☐';
        box.setAttribute('aria-pressed', String(done));
        // チェックの文字への反映は core（`check`）が行い、保存は通常の `save()` で行う。
        try {
            const r = await ask('check', { text: whole(), line, done });
            const cut = await ask('split', { text: r.text });
            loading = true;
            editor.setValue(cut.body || '');
            loading = false;
            state.head = cut.head || '';
            state.dirty = true;
            await save();
            // 表示は既に切り替わっているため、表示画面を再描画しない（`PAPER.ja.md` 六章の己）。
            // 再描画すると caret が移動するため、編集の準備（`armRead`）だけをやり直す。
            armRead();
            drawCount();
            if (tocOn) drawToc();
        } catch (err) {
            // 保存に失敗した場合は、チェックの表示を元に戻す。
            box.textContent = done ? '☐' : '☑';
            box.setAttribute('aria-pressed', String(!done));
            say('更新できません: ' + err.message);
        }
        return;
    }
    // 図を押下した場合は、編集と削除のメニューを表示する（`PAPER.ja.md` 六章の甲）。
    // 「コード」の画面へ移らずに、図を削除できるようにするためである。
    const art = diagramAt(e.target);
    if (art) {
        e.preventDefault();
        popMenu([
            { name: '図を直す', sub: 'ツールが開きます', run: () => studioOpen(art) },
            { name: '消す', sep: true, run: () => dropBlock(art) },
        ], { x: e.clientX, y: e.clientY });
        return;
    }
    const a = e.target.closest('a');
    if (!a) {
        // 表示画面で直接編集できないブロック（`richBlock`）には、「コードで直す」と「消す」のメニューを表示する。
        // 直接編集できるコードブロックは対象にせず、押下で caret を置く（依頼 644）。
        let rich = e.target.closest('pre, figure, .mermaid');
        if (rich && !richBlock(rich)) rich = null;
        if (rich && el('read').contains(rich)) {
            // 画像を押下した場合は、原寸のウィンドウで開く（依頼 637）。本文の幅に縮めた画像では、中の文字を読みにくいためである。
            if (rich.tagName === 'FIGURE') { openLens(rich); return; }
            popMenu([
                { name: 'コードで直す', sub: '「コード」のその行へ', run: () => toSource(rich) },
                { name: '消す', sep: true, run: () => dropBlock(rich) },
            ], { x: e.clientX, y: e.clientY });
        }
        return;
    }
    // リンク先を、デスクトップ版のウィンドウの中では開かない。元の画面へ戻る手段が無いためである。
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    // ノートの中の見出しへのリンクは、メニューを表示せずに、見出しへ移動する。
    // 外部のページを開かないため、利用者に確認する必要が無い。
    if (href.startsWith('#')) {
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* そのまま使う */ }
        el('read').querySelector(`[id="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
    }
    // リンクを押下した場合は、すぐに開かずにメニューを表示する。リンクの文字も編集できるようにするためである。
    popMenu([
        { name: '開く', sub: href, run: () => openLink(href) },
        { name: '文字を直す', sub: 'ここに caret を置きます', run: () => landAt(a, null) },
        { name: 'リンク先をコピー', sep: true, run: () => copyText(href, 'リンク先') },
    ], { x: e.clientX, y: e.clientY });
});

/// 外部のリンク先を開く。
async function openLink(href) {
    if (!(await window.amber.openLink(href))) say('この行き先は開けません: ' + href);
}

/// 画像の大きさの選択肢。記法（`w:200px`）を知らなくても選べるように、言葉で表示する。
/// 縦横比が変わらないように、幅だけを指定する。
const SIZES = [
    { name: '幅いっぱい', sub: '指示なし（もとの出かた）', px: null },
    { name: '大きめ', sub: '横 640px', px: '640px' },
    { name: '中くらい', sub: '横 400px', px: '400px' },
    { name: '小さめ', sub: '横 200px', px: '200px' },
];

/// 画像を原寸で表示するウィンドウを開く（依頼 637）。はみ出した部分は、スクロールして表示する。
/// 「画面に合わせる」を押下すると、ウィンドウに収まる大きさに縮める。
let lensOf = null;
function openLens(fig) {
    const img = fig.querySelector('img');
    if (!img) return;
    lensOf = fig;
    const lens = el('lens');
    const shown = lens.querySelector('img');
    shown.src = img.currentSrc || img.src;
    shown.alt = img.getAttribute('alt') || '';
    lens.classList.remove('fit');
    lens.hidden = false;
    // 画像の大きさは、読み込みを終えてから取得する。読み込み前は 0 が返るためである。
    const tell = () => {
        const w = shown.naturalWidth;
        const h = shown.naturalHeight;
        lens.querySelector('.sz').textContent = w
            ? (img.getAttribute('alt') ? img.getAttribute('alt') + ' ・ ' : '') + w + ' × ' + h + ' px'
            : '';
    };
    if (shown.complete) tell(); else shown.onload = tell;
}

function closeLens() {
    el('lens').hidden = true;
    lensOf = null;
}

el('lens').onclick = (e) => {
    const what = e.target.closest('button')?.dataset.do;
    // 画像の外側を押下した場合だけ閉じる。スクロール中に画像を押下しても、閉じないようにするためである。
    if (!what) { if (!e.target.closest('#lensbox img')) closeLens(); return; }
    const fig = lensOf;
    if (what === 'fit') { el('lens').classList.toggle('fit'); return; }
    closeLens();
    if (!fig) return;
    if (what === 'size') askSize(fig);
    else if (what === 'alt') askAlt(fig);
    else if (what === 'drop') dropBlock(fig);
};

/// 利用者に画像の大きさを選択させ、`![猫 w:200px](…)` の形でノートの本文に書く。
async function askSize(fig) {
    const now = fig.querySelector('img')?.style.width || '';
    const px = await askPick('画像の大きさ',
        SIZES.map((s) => ({ name: s.name, sub: s.sub, value: s.px === null ? '' : s.px })),
        SIZES.find((s) => s.px === now)
            ? 'いま ' + SIZES.find((s) => s.px === now).name
            : (now ? 'いま 横 ' + now : 'いま はばいっぱい'));
    if (px === null) return;
    await readSourceEdit(async (md) => {
        const r = await ask('imgsize', { line: md, width: px || null });
        return r.line;
    }, fig);
}

/// 画像の説明文（代替テキスト）を入力させ、ノートの本文に書く（PAPER.ja.md 六章の甲・依頼 806）。
/// 説明文は、画像を表示できないときと読み上げのときに使われる。大きさの指定（`w:200px`）は残す。
async function askAlt(fig) {
    const now = (await ask('imgalt', { line: fig.dataset.md || '' })).alt || '';
    const text = await askText('画像の説明文', now, '画像を表示できないときと、読み上げのときに使われます');
    if (text === null) return;
    await readSourceEdit(async (md) => (await ask('imgalt', { line: md, alt: text })).line, fig);
}

/// 「並べて表示」に切り替え、コードの画面で、ブロックが書かれている行へ移動する。
function toSource(rich) {
    const at = Number(rich.dataset.line);
    setView('split');
    if (!Number.isNaN(at) && editor) {
        const line = Math.max(at - headLines(), 0) + 1;
        editor.revealLineNearTop(line);
        editor.setPosition({ lineNumber: line, column: 1 });
        editor.focus();
    }
}

/// 表示画面で直接編集できないブロックを削除する。取り消しで戻せるため、確認は表示しない（`PAPER.ja.md` 六章）。
function dropBlock(rich) {
    if (!rich || !el('read').contains(rich)) return;
    rich.remove();
    // 何も残らない場合は、入力できる空の行を1つ置く。空の画面には caret を置けないためである。
    if (!el('read').children.length) tailStop();
    readChanged();
}

// 図を右クリックした場合は、図の編集画面を開く。
// 図の中のノードを右クリックした場合は、ノードの色のメニューを表示する（`paintNode`）。
el('read').addEventListener('contextmenu', (e) => {
    const art = diagramAt(e.target);
    if (art) {
        e.preventDefault();
        if (paintNode(art, e)) return;
        studioOpen(art);
        return;
    }
    readMenu(e);
});

// 右クリック

/// 文字をクリップボードにコピーし、成功した場合も失敗した場合も、結果を通知に表示する。
async function copyText(text, what) {
    try {
        await navigator.clipboard.writeText(text);
        say(what + 'をコピーしました');
    } catch (e) {
        say('コピーできません: ' + why(e));
    }
}

/// 「表示」画面の右クリックのメニューを表示する。表・リンク・チェックボックスなど、対象に応じた操作を表示する。
/// 文字の書式の項目は、書式のボタンの列と同じ `MARKS` から作る。
function readMenu(e) {
    if (view === 'write') return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    const t = e.target;
    const sel = String(getSelection() || '');

    // チェックボックスの上では、チェックの切り替えと、下に1つ追加する操作を表示する。
    const box = t.closest('.box');
    if (box) { popMenu([
        { name: 'チェックを入れ替える', run: () => box.click() },
        { name: 'この下に1つ追加', run: () => { landOnBox(box); readMark('line', '- [ ] ', true); } },
    ], at); return; }

    // リンクの上では、リンクを開く・リンク先をコピーする・リンクを外す操作を表示する。
    const a = t.closest('a[href]');
    if (a) { popMenu([
        { name: '開く', sub: a.getAttribute('href'), run: () => window.amber.openLink(a.href) },
        { name: 'リンク先をコピー', run: () => copyText(a.getAttribute('href') || '', 'リンク先') },
        { name: '文字だけ残す', run: () => { landAt(a); readDress('unlink'); } },
    ], at); return; }

    // 表の中では、表のツールバー（`tableDo`）と同じ操作を表示する。
    const cell = t.closest('td, th');
    if (cell && el('read').contains(cell)) {
        landAt(cell);
        popMenu([
            { name: '行を追加', run: () => tableDo('row+') },
            { name: '行を削除', run: () => tableDo('row-') },
            { name: '列を追加', sep: true, run: () => tableDo('col+') },
            { name: '列を削除', run: () => tableDo('col-') },
            { name: '左に寄せる', sep: true, run: () => tableDo('align:left') },
            { name: '真ん中に寄せる', run: () => tableDo('align:center') },
            { name: '右に寄せる', run: () => tableDo('align:right') },
        ], at);
        return;
    }

    // コードブロックの中では、「コードで直す」と「消す」を表示する（依頼 644）。
    // 押下は caret を置く操作に使うため、右クリックのメニューに置く。
    const fence = t.closest('pre');
    if (fence && el('read').contains(fence) && !richBlock(fence)) {
        popMenu([
            { name: '枠の中身をコピー', run: () => copyText(codeOf(fence), 'コード') },
            { name: 'コードで直す', sep: true, sub: '「コード」のその行へ', run: () => toSource(fence) },
            { name: 'この枠を消す', run: () => dropBlock(fence) },
        ], at);
        return;
    }

    // それ以外の文字の上では、切り取り・コピー・貼り付けと書式を表示する。
    popMenu([
        { name: '切り取り', key: '⌘X', dim: !sel, run: () => document.execCommand('cut') },
        { name: 'コピー', key: '⌘C', dim: !sel, run: () => document.execCommand('copy') },
        { name: '貼り付け', key: '⌘V', run: () => document.execCommand('paste') },
        ...MARKS.flat().filter(([n]) => n !== '|' && n !== '画像' && n !== 'フロー')
            .map(([name, key, run], i) => ({ name, key, sep: i === 0, run })),
    ], at);
}

/// チェックボックスのある行へ caret を置く（依頼 424）。
/// 関数名は `landAfter` などと分ける。同じ名前で宣言すると、後の関数が前の関数を上書きするためである。
function landOnBox(box) {
    const li = box.closest('li') || box.parentElement;
    if (li) landAt(li);
}

/// 図のノードを右クリックした場合に、色のメニューを表示する。表示した場合は true、ノード以外では false を返す。
/// ノードの ID は、mermaid が付ける `<図の番号>-flowchart-<ノードの ID>-<番号>` の形の `id` から取り出す。
function paintNode(art, e) {
    if (!art.classList.contains('mermaid')) return false;
    const g = e.target.closest('g.node');
    const id = g && /flowchart-(\w+)-\d+$/.exec(g.id || '');
    if (!id) return false;
    const src = fenceBody(art.dataset.md);
    const data = src === null ? null : mmdParse(src);
    if (!data || data.kind !== 'flow') return false;
    const row = data.rows.find((r) => r.id === id[1]);
    if (!row) return false;
    paintMenu({ x: e.clientX, y: e.clientY }, row.color, (hex) => {
        row.color = hex || undefined;
        readSourceEdit(() => '```mermaid\n' + mmdBuild(data).trim() + '\n```', art);
    });
    return true;
}

/// 色のメニューを表示する。名前だけでは色が分からないため、色のサンプルも並べる。
function paintMenu(at, now, set) {
    popMenu([['', '色なし'], ...PALETTE].map(([hex, name]) => ({
        html: '<span class="dot" style="background:'
            + (hex ? escapeAttr(soften(hex, 0.3)) : 'transparent')
            + ';border-color:' + (hex ? escapeAttr(hex) : 'var(--line)') + '"></span>'
            + escapeHtml(name),
        key: hex === (now || '') ? 'いま' : '',
        run: () => set(hex),
    })), at);
}

/// 押下された場所の図を返す。描画できた図（`.mermaid`）と、描画できなかったコードブロックのどちらも対象とする。
function diagramAt(target) {
    const box = el('read');
    const done = target.closest('.mermaid');
    if (done && box.contains(done)) return done;
    const pre = target.closest('pre');
    if (pre && box.contains(pre) && pre.querySelector('code.language-mermaid')) return pre;
    return null;
}

