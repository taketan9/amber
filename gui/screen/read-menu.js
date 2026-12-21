'use strict';
// 表示画面のクリックと右クリック：チェックボックス・リンク・画像の拡大と大きさと説明文。

/// 表示画面の中で押下できるもの（チェックボックス・図・リンクなど）の処理。
el('read').addEventListener('click', async (e) => {
    const box = e.target.closest('.box');
    if (box) {
        // **押下した瞬間にチェックの表示を切り替える。** 保存の結果を待たない。
        // 100ms 後に変わると、利用者は操作が反映されたか分からなくなるため（`PAPER.ja.md` 六章の己）。
        // チェックの状態は DOM が既に持っている（`aria-pressed`）ので、そちらを先に切り替える。
        const line = Number(box.dataset.line);
        const done = box.textContent.trim() === '☐';
        box.textContent = done ? '☑' : '☐';
        box.setAttribute('aria-pressed', String(done));
        // **チェックの判断は core が行う。** `check` は文字を返すだけで、保存はいつもの
        // `save()` が行う。そのため、衝突の検査も通常の保存と同じものが働く。
        try {
            const r = await ask('check', { text: whole(), line, done });
            const cut = await ask('split', { text: r.text });
            loading = true;
            editor.setValue(cut.body || '');
            loading = false;
            state.head = cut.head || '';
            state.dirty = true;
            await save();
            // **表示画面を組み直さない**（`PAPER.ja.md` 六章の己）。表示は既に
            // 切り替わっており、組み直す理由が無いため。組み直すと caret が移動し、
            // 長いノートでは一瞬止まる。行番号は変わっていない（チェックボックスの一文字が
            // 変わっただけ）ので、`armRead` で編集の準備をし直すだけでよい。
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
    // **表示画面で直接編集できないものは、押下するとポップアップを表示する。** 図・コードブロック・
    // 画像で同じ動きに揃える（`PAPER.ja.md` 六章の甲・本人が決めた）。利用者が覚える操作を
    // 一つにするため。
    //
    // **「消す」を置くのは、図やコードブロックを消すために「コード」の画面へ移らずに済むようにするため**
    // （表示画面のまま消せるようにする）。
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
        // **表示画面で直接編集できないブロックは、編集画面のその行へ移す手段を出す。**
        // 入力できるのに保存されない状態を作らないため。
        // **対象は `richBlock()` と同じ種類にする。** ここだけ古い一覧のままだと、
        // 直接編集できるようにした表を押下した瞬間に編集画面へ移ってしまうため。
        // **コードブロックはここで扱わない**（依頼 644）。コードブロックは直接編集できるように
        // なったので、押下は「中に caret を置く」操作になる。図のコードブロックだけは
        // `richBlock()` が直接編集できないものとしているので、ここで扱う。
        let rich = e.target.closest('pre, figure, .mermaid');
        if (rich && !richBlock(rich)) rich = null;
        if (rich && el('read').contains(rich)) {
            // **画像は、押下したら原寸のウィンドウで開く**（依頼 637）。表示画面では画像を
            // 本文の幅に合わせて縮めるので、文字の入ったスクリーンショットは読めないため。
            // 大きさの指定と削除は、原寸のウィンドウの中に置く。押下して最初にしたい操作は
            // 「大きく見る」であるため。
            if (rich.tagName === 'FIGURE') { openLens(rich); return; }
            popMenu([
                { name: 'コードで直す', sub: '「コード」のその行へ', run: () => toSource(rich) },
                { name: '消す', sep: true, run: () => dropBlock(rich) },
            ], { x: e.clientX, y: e.clientY });
        }
        return;
    }
    // **リンク先をデスクトップ版のウィンドウの中では開かない。** リンク先がウィンドウごと
    // 表示されると、タイトルバーをデスクトップ版の中に描いているため、元の画面へ戻る手段が無い。
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    // ノートの中の見出しへ移動するリンクは、そのまま移動する。ノートの外へ出ないので、
    // 「開く／直す」を確認する意味が無いため。
    if (href.startsWith('#')) {
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* そのまま使う */ }
        el('read').querySelector(`[id="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
    }
    // **リンクを押下するとポップアップを表示する。** 入力できる画面で押下した瞬間に外部へ
    // 移ると、リンクの文字を編集したい利用者に手段が無いため（右クリックを知らない人が多い）。
    // Notion・Google Docs と同じ動きであり、直接編集できないブロックの動きとも揃える。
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

/// **画像の大きさの選択肢。**
///
/// 数値は入力させない。「200px」と入力できる利用者は記法（`![w:200px]`）で書けるため。
/// このメニューを使うのは記法を知らない利用者なので、**言葉で選択させる**。
/// 幅だけを指定する。縦と横の両方を入力させると、縦横比を利用者が自分で保つ必要があるため。
const SIZES = [
    { name: '幅いっぱい', sub: '指示なし（もとの出かた）', px: null },
    { name: '大きめ', sub: '横 640px', px: '640px' },
    { name: '中くらい', sub: '横 400px', px: '400px' },
    { name: '小さめ', sub: '横 200px', px: '200px' },
];

/// 画像を原寸で表示するウィンドウ（依頼 637）。**画像を縮めない。** 縮めるなら開く意味が無いため。
/// ウィンドウからはみ出した部分はスクロールして表示する。「画面に合わせる」を押下すると縮めて表示できる。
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
    // **大きさは画像の読み込み後に取得する。** 読み込み前は大きさが 0 であるため。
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
    // **画像の外側を押下したら閉じる。** 画像そのものを押下しても閉じない。スクロールして
    // 見ている途中に一度押下しただけで閉じると、探していた場所を見失うため。
    if (!what) { if (!e.target.closest('#lensbox img')) closeLens(); return; }
    const fig = lensOf;
    if (what === 'fit') { el('lens').classList.toggle('fit'); return; }
    closeLens();
    if (!fig) return;
    if (what === 'size') askSize(fig);
    else if (what === 'alt') askAlt(fig);
    else if (what === 'drop') dropBlock(fig);
};

/// 利用者に画像の大きさを選択させ、**結果をノートの本文に書く**。
///
/// 選択した結果は `![猫 w:200px](…)` という**入力できる文字**として残る。
/// そのため、あとから記法で編集でき、amber 以外のアプリでも読める（基本方針の 1）。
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

/// 画像の説明文（代替テキスト）を入力させ、**結果をノートの本文に書く**（PAPER.ja.md 六章の甲・依頼 806）。
///
/// 説明文は、画像を表示できないときと読み上げのときに使われる。大きさの指定（`w:200px`）は残す。
async function askAlt(fig) {
    const now = (await ask('imgalt', { line: fig.dataset.md || '' })).alt || '';
    const text = await askText('画像の説明文', now, '画像を表示できないときと、読み上げのときに使われます');
    if (text === null) return;
    await readSourceEdit(async (md) => (await ask('imgalt', { line: md, alt: text })).line, fig);
}

/// 表示画面で直接編集できないブロックについて、編集画面のその行へ移動する。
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

/// 表示画面で直接編集できないブロックを削除する。**確認は表示しない。** 取り消しで戻せるうえ、
/// 利用者が自分で「消す」を選択しているため（選択は利用者の意思・`PAPER.ja.md` 六章の基本方針の 2）。
function dropBlock(rich) {
    if (!rich || !el('read').contains(rich)) return;
    rich.remove();
    // 何も残らない場合は、入力できる空の行を一つ置く。空の画面には caret を置けないため。
    if (!el('read').children.length) tailStop();
    readChanged();
}

// 右クリックでも同じ画面を開く。**押下でも右クリックでも図の編集画面を開く。**
// どちらの操作だったかを覚えている利用者はいないので、両方に割り当てるため。
//
// ただし**ノードそのものを右クリックしたときは、色のメニューを表示する**（`paintNode`）。
// 図の余白を右クリックした場合は、図の編集画面を開く。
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

/// 文字をクリップボードにコピーする。**失敗した場合も必ずメッセージを表示する。**
/// コピーできたと思った利用者が、貼り付けられずに困るのを防ぐため。
async function copyText(text, what) {
    try {
        await navigator.clipboard.writeText(text);
        say(what + 'をコピーしました');
    } catch (e) {
        say('コピーできません: ' + why(e));
    }
}

/// 「表示」画面の右クリックのメニュー。**右クリックした対象に対する操作だけを表示する。**
///
/// 表の上なら表の操作、リンクの上ならリンクの操作、チェックボックスの上ならチェックボックスの操作を表示する。
/// それ以外の文字の上なら、切り取り・コピー・貼り付けと書式を表示する。書式の一覧は書式のボタンの列
/// （`MARKS`）から取得する。**書式の一覧を二か所に書かない。** 二か所に書くと、記号を一つ追加
/// したときに書式のボタンの列にだけ追加され、右クリックのメニューには表示されないため。
function readMenu(e) {
    if (view === 'write') return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    const t = e.target;
    const sel = String(getSelection() || '');

    // チェックボックスの上では、チェックの切り替えと、下に一つ追加する操作を表示する。
    const box = t.closest('.box');
    if (box) { popMenu([
        { name: 'チェックを入れ替える', run: () => box.click() },
        { name: 'この下に1つ追加', run: () => { landOnBox(box); readMark('line', '- [ ] ', true); } },
    ], at); return; }

    // リンクの上。
    const a = t.closest('a[href]');
    if (a) { popMenu([
        { name: '開く', sub: a.getAttribute('href'), run: () => window.amber.openLink(a.href) },
        { name: 'リンク先をコピー', run: () => copyText(a.getAttribute('href') || '', 'リンク先') },
        { name: '文字だけ残す', run: () => { landAt(a); readDress('unlink'); } },
    ], at); return; }

    // 表の中では、表のツールバー（`tableDo`）と同じ操作を表示する。**同じ処理を二度書かない。**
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

    // コードブロックの中（依頼 644）。**コードブロックの押下は文字を入力するための操作**なので、
    // 「コードで直す」と「消す」は右クリックのメニューに置く。押下でこの二つを表示すると、
    // コードブロックの中に caret を置けず、本人の求める「表示モードで操作が完結する」状態に
    // ならないため。図（mermaid）は、押下で図の編集画面を開く。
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

/// チェックボックスのある行へ caret を置く。`landAt` は切り出した側にある関数を使う。
/// 同じ処理をする関数を二つ持たないため。
///
/// **関数名を `readSourceEdit` の末尾の関数と分けてある**（依頼 424）。
/// JavaScript では後から宣言した同じ名前の関数が前の関数を上書きするので、名前が同じだと
/// 記号（チェックリスト・リンク・表・水平線）や画像の大きさを表示画面から変更するたびに、
/// この関数に行番号が渡って例外が発生するため。例外は書き終えたあとに起きるので文字は入るが、
/// caret が別の場所へ移り、`console` にだけエラーが残る。
function landOnBox(box) {
    const li = box.closest('li') || box.parentElement;
    if (li) landAt(li);
}

/// 描画された図の図形そのものを右クリックして、色を変更する。処理した場合は `true` を返す。
///
/// **図の編集画面を開かずに、色を一つだけ変更できる手段。** 色を一つ変えるためだけに
/// 編集画面を開き、表から対象を探し、閉じるのは手間が多いため。フォルダの色を右クリックで
/// 変える操作と揃える（デスクトップ版では「色を変える」操作を右クリックに統一する）。
///
/// mermaid はノードに `id="<図の番号>-flowchart-<ノードの ID>-<番号>"` を付けるので、
/// そこからノードの ID を取り出す（**先頭に図ごとの番号が付くため、`^` で照合すると
/// 一つも一致しない**）。取り出せなければ `false` を返す。ノード以外の場所を右クリックした
/// 場合は、図の編集画面を開く。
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

/// 色のメニュー。**色の名前と、その色のサンプルを並べて表示する。** たとえば「ベルガモット」が
/// どの色かを覚えている利用者はいないため。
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

/// 保存。**他の端末が先に書き込んでいた場合は上書きしない。**
///
/// 同じフォルダを二つの端末で編集することが amber の前提なので、「開いたときと
/// 同じファイルか」を毎回確認する。異なる場合は利用者に選択させる。通知せずに
/// どちらかを捨てるのがいちばん悪いため。
// 取り消しと、やり直し
