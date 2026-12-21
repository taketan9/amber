'use strict';
// 表示画面の作成と Markdown への書き戻し。iPhone 版のビルドも paper.js をそのままコピーして使う。

/// 編集させてはいけないブロックかを返す。
function richBlock(node) {
    if (!node || node.nodeType !== 1) return false;
    // **表と注記とコードブロックは編集できる。** Markdown に戻せる形をしているので、
    // 編集を禁止する理由が無いため。編集できないままだと「表示画面だけで操作が完結する」
    // という方針が成り立たない。図と画像だけは、Markdown に戻せないので編集画面へ切り替える。
    //
    // **コードブロックも編集できる**（依頼 644・本人
    // 「IT素人にむけ、表示モードで操作が完結する思想なんだから、これは
    // 修正してほしい」）。言語を書いたコードブロックの内容は Monaco が色を付けた HTML だが、
    // `blockToMd` の `PRE` が `fenceText` で元の文字に戻し、
    // `` ``` `` で囲み直せば Markdown に戻せる。コピーボタン（`.cp`）は `<pre>` の直下に
    // あり `<code>` の中ではないので、文字には混ざらない。
    if (node.tagName === 'FIGURE') return true;
    if (node.classList.contains('mermaid')) return true;
    // **図のコードブロックだけは、編集できないままにする。** 図のコードブロックは押下すると図の編集画面が開く場所で、
    // 内容は mermaid の記法であり、直すのは図の編集画面の役割であるため。
    if (node.tagName === 'PRE' && node.querySelector('code.language-mermaid')) return true;
    // **折りたたみは、全体を元の文字のまま返す**（依頼 619）。
    //
    // 折りたたみの中は閉じているので、そこを Markdown に戻すことは「表示されていない内容を
    // 組み直す」ことになる。閉じたまま保存しただけで中身が書き換わる事故を防ぐため。
    // 押下して開閉するのは**表示**の切り替えで、文字は変更しない。
    if (node.tagName === 'DETAILS') return true;
    // **中にコードブロックや図を含むブロックも、編集できないようにする。**
    //
    // `> ``` ` のような引用は、外側が引用で、中がコードブロックである。外側を編集できるままにすると、
    // 中を Markdown に戻すのは `blockToMd` の役割になるが、`blockToMd` はコードブロックを扱わない
    // （知らないタグは中身の文字だけを取る）。そのため `` ` `` が行の途中のコードとして
    // 読み直され、**保存のたびに形が変わり続ける**（1回目で `> ` + 中身、
    // 2回目でさらに `` ` `` が増える）。同期していれば毎回差分になるため。
    //
    // 元の文字は外側のブロックが持っている（`data-md`）ので、外側ごと返せば
    // 1文字も失わない。中を直したい利用者は「コード」の画面を使う。編集できない
    // ブロックが1つ増えるが、**内容が壊れるより、編集できる範囲が狭いほうがよい**ため。
    return !!node.querySelector('pre, .mermaid');
}

/// 要素を別のタグに置き換えるときに、**元の行番号と元の文字を、新しいノードへ引き継ぐ。**
///
/// 置き換えるのは二か所である。画像を `<figure>` で囲むとき（`findPictures`）と、
/// 行の記号を外して段落にするとき（`asPara`）。引き継がないと、次の書き戻しで
/// **その1行が元の文字を失う**ため（編集できないブロックなら `null` になり、保存が
/// 止まる）。
///
/// **iPhone 版に切り出す範囲の中に置く。** iPhone 版も同じ置き換えをするので、
/// 範囲の外に置くと iPhone 版のバンドルに `keepMark` が含まれないため。
function keepMark(from, to) {
    for (const k of ['line', 'span', 'md']) {
        if (from.dataset[k] !== undefined) to.dataset[k] = from.dataset[k];
    }
}

/// 表示画面を描いたあとに、編集のための準備をする。
///
/// **元の文字を、ブロックごとに持たせておく**（`data-md`）。Markdown に戻せない
/// ブロックは、この文字をそのまま返す。行番号は `to_html` が付けている。
/// **要素と文字を引数で受け取る形にする。** ここから下（`armPaper`・`paperToMd`・
/// `blockToMd`・`inlineToMd`・`richBlock`・`checkEnter`）は、画面のどこにも
/// アクセスせず、渡された要素と文字だけを扱う。
///
/// そうする理由は、**iPhone 版が同じコードを使うため**である。iPhone 版の「表示」も
/// `WKWebView` の `contenteditable` で、同じ組み立て方・同じ書き戻し方をする。
/// 書き戻しを Swift でもう1つ書くと、**同じノートが端末によって別の文字で
/// 保存される**ため。失われるのはたいてい表とセルと図で、気づくのは何回か保存
/// したあとになる。`scripts/paper-test.js` が往復の試験をしているので、iPhone 版が使うのは
/// 試験に合格したコードそのものになる。
/// 次のブロックの行番号を返す。次のブロックが無い場合は、文書の行数を返す。
function blockEnd(node, src) {
    for (let x = node.nextElementSibling; x; x = x.nextElementSibling) {
        const n = Number(x.dataset.line);
        if (x.dataset.line !== undefined && !Number.isNaN(n)) return n;
    }
    return src.length;
}

/// ブロックの元の文字を返す。範囲は自分の行から次のブロックの行の手前までで、末尾の空行は除く。
/// 箇条書きの `data-span` は1つめの項目の行数しか持たないため、次のブロックの行番号で区切る。
function blockSource(node, src, at) {
    const lines = src.slice(at, Math.max(at, blockEnd(node, src)));
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.join('\n');
}

function armPaper(box, text, open) {
    box.contentEditable = open ? 'true' : 'false';
    box.spellcheck = false;
    if (!open) return;
    const src = text.split('\n');
    for (const node of [...box.children]) {
        const at = Number(node.dataset.line);
        const span = Number(node.dataset.span) || 1;
        // **一度持たせたら、二度と作り直さない。**
        //
        // 行番号は組み直した時点のもので、そのあと上の行が増えると**ずれる**。
        // `syncRead` は組み直さずに保存するので（caret の位置を変えないため）、
        // ずれた番号で文字を切り出すと、図の「元の文字」が**別の場所の文字**に
        // なる。次の保存でそれが図の場所へ書き戻され、**図が全体ごと消える**ため。
        // キーボードで削除していないのに消えるので、利用者には原因が分からない。
        //
        // 編集できないブロックの元の文字は、**組み直したときにしか変わらない**
        // （図の編集画面は `readSourceEdit` を通り、`readSourceEdit` は必ず組み直す）
        // ので、既に持っている場合はその文字が正しい。
        if (node.dataset.md === undefined && !Number.isNaN(at)) {
            node.dataset.md = src.slice(at, at + span).join('\n');
            // 描いた直後の形と元の文字を控える。`paperToMd` が、触っていないブロックを元の文字のまま返すため。
            if (!richBlock(node)) {
                node.dataset.drawn = blockToMd(node) ?? '';
                node.dataset.src = blockSource(node, src, at);
                node.dataset.end = String(blockEnd(node, src));
            }
        }
        if (richBlock(node)) {
            node.contentEditable = 'false';
            // **折りたたみは、押下しても画面を切り替えない**（依頼 619）。押下するのは
            // 開閉するためである。中を直したい利用者は、開いてから中のブロックを押下する。
            node.title = node.tagName === 'DETAILS'
                ? '押すと、開いたり閉じたりします'
                : (node.classList.contains('mermaid') || node.querySelector('code.language-mermaid')
                    ? '押すと、図を見ながら直せます'
                    : '押すと、「コード」のその行へ');
        }
    }
    // **コードブロックには、押下するだけでコピーできる「コピー」ボタンを付ける**（依頼 614・本人「押下するだけで
    // コピーできるコピーボタンがあるといい」）。
    //
    // **ボタンは `<pre>` の中に置いてよい。** Markdown に戻すときに読むのは `<code>` の中だけなので
    // （`blockToMd` の `PRE`）、ボタンの「コピー」の文字は混ざらないため。
    // **コードブロックを編集できるようにしたあとも同じである**（依頼 644）。入力した文字は
    // `<code>` の中に入り、このボタンはその外にあるため。
    // **図のコードブロックには付けない。** 図のコードブロックは押下すると図の編集画面が開く場所で、
    // 利用者がコピーしたいのは図であって文字ではないため。
    for (const pre of box.querySelectorAll('pre')) {
        if (pre.querySelector(':scope > .cp')) continue;
        if (pre.classList.contains('mermaid') || pre.querySelector('code.language-mermaid')) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cp';
        b.textContent = 'コピー';
        b.contentEditable = 'false';
        b.title = 'このコードブロックの内容をコピーします';
        // **押下のイベントをコードブロックに渡さない。** コードブロックを押下すると「コード」の画面へ切り替わるので、
        // コピーしたいだけの利用者が別の画面に移動してしまうため。
        b.onmousedown = (e) => e.stopPropagation();
        b.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const text = codeOf(pre);
            try {
                await navigator.clipboard.writeText(text);
                b.textContent = 'コピーしました';
                b.classList.add('done');
                setTimeout(() => { b.textContent = 'コピー'; b.classList.remove('done'); }, 1400);
            } catch (err) {
                say('コピーできません: ' + why(err));
            }
        };
        pre.appendChild(b);
    }
    // チェックボックス（`.box`）は文字ではなく操作の対象のため、編集できないようにする。中に caret が入ると、押下するものが入力するものに見えるため。
    for (const b of box.querySelectorAll('.box')) b.contentEditable = 'false';
    // 注記の種類の見出しは、内容ではなく `> [!NOTE]` を言い換えた表示のため、編集できないようにする。
    // 編集できると「注意」を「ちゅうい」に書き換えられてしまい、記法が壊れるため。
    for (const h of box.querySelectorAll('.alert-h')) h.contentEditable = 'false';
}

/// コードブロックの中の文字を返す（依頼 614）。**画面の表示から読み取らない。**
///
/// 表示画面のコードブロックは Monaco が色を付けたあとの状態で、**改行は `<br>`、空白は
/// `&nbsp;`** になっている。`textContent` で読み取ると、コピーした文字が
/// 1行につながり、空白も別の文字になるため。
/// 元の文字はコードブロックが `data-md` に持っているので、囲みの行だけ外して返す。
function codeOf(pre) {
    const md = pre.dataset ? pre.dataset.md : '';
    if (md) {
        const lines = md.split('\n');
        if (/^\s*(`{3,}|~{3,})/.test(lines[0])) {
            lines.shift();
            if (lines.length && /^\s*(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1])) lines.pop();
        }
        return lines.join('\n');
    }
    // 元の文字を持たないコードブロック（ほかのアプリから貼り付けたもの）は、表示されている文字から読み取る。
    const code = pre.querySelector('code');
    return (code || pre).textContent.replace(/\u00a0/g, ' ').replace(/\n+$/, '');
}

/// DOM を Markdown に戻す。
function paperToMd(box, head) {
    const out = [];
    // 元の文字のまま返したブロックの行の範囲（`out` と同じ添字）。隣どうしなら、元の空行の数でつなぐ。
    const kept = [];
    for (const node of box.childNodes) {
        // **ブロックの外に、何にも囲まれていない文字がある場合がある。**
        //
        // 空のノートに入力した1文字目は `<p>` で囲まれず、コンテナの直下の
        // テキストノードとして入る（WebKit の動作）。ブロック（`children`）
        // だけを見ると、**入力した文字が保存されない**ため、テキストノードも読み取る。
        // 入力したのに保存されない状態が、いちばん悪いため。
        //
        // ブロックとブロックのあいだの改行や空白は、本文の文字ではないので削除する。
        if (node.nodeType !== 1) {
            if (node.nodeType === 3) {
                const t = edges(node.data);
                if (t) out.push(t);
            }
            continue;
        }
        // **画面の部品（選択画面など）は本文の文字ではない。** 書き戻さない。
        if (node.classList && node.classList.contains('gadget')) continue;
        if (richBlock(node)) {
            // **元の文字をそのまま返す。** 図やコードブロックを解析して
            // 組み直すより、編集させないほうが内容を失わないため。
            //
            // 元の文字を持っていないブロックが1つでもあれば、**書き戻さない**。
            // 空を返すと、そのブロックが何も通知されずに消えるため。消えたことに
            // 気づけるのは、たいてい何回か保存したあとになる。
            if (node.dataset.md === undefined) {
                // どのブロックかを記録する（PAPER.ja.md 六章の戊）。文字に戻せない形が増えたことに
                // 気付く方法は、数えることしか無いため。
                console.warn('文字に戻せないブロック', node.tagName, node.className, node.dataset.line);
                return null;
            }
            out.push(node.dataset.md);
            continue;
        }
        const md = blockToMd(node);
        // 描いた直後と同じ形のブロックは、元の文字を返す。表の区切りの行や箇条書きの続きの行を書き換えないため。
        if (md !== null && md === node.dataset.drawn && node.dataset.src !== undefined) {
            out.push(node.dataset.src);
            kept[out.length - 1] = {
                at: Number(node.dataset.line),
                end: Number(node.dataset.end),
                lines: node.dataset.src.split('\n').length,
            };
            continue;
        }
        if (md !== null) out.push(md);
    }
    // front matter の後ろに空行を1行入れる。新しいノートがその形で作成されるので、
    // ここで詰めると、開いただけのノートが**同期先で差分**になるため。
    let body = '';
    let prev = -1;
    for (let k = 0; k < out.length; k++) {
        if (out[k] === '') continue;
        if (prev >= 0) body += joint(kept[prev], kept[k]);
        body += out[k];
        prev = k;
    }
    body += '\n';
    return head ? '\n' + body : body;
}

/// 2つのブロックのあいだの改行を返す。どちらも元の文字のままで、元の文書でも隣どうしなら、元の空行の数を保つ。
/// 箇条書きの続きの行（`- あ` の次の `  続き`）のように、空行なしで並んでいた行を離さないため。
function joint(a, b) {
    if (!a || !b || b.at !== a.end) return '\n\n';
    return '\n'.repeat(Math.max(1, a.end - a.at - a.lines + 1));
}

/// コードブロックの中の文字を、画面の表示から読み取る（依頼 644）。
///
/// **`textContent` だけでは足りない。** 色を付けたあとのコードブロックは Monaco が組み立てた
/// 状態で、**改行は `<br>`、空白は `&nbsp;`** になっている（`codeOf` のコメントと
/// 同じ理由）。そのまま読み取ると、編集したコードブロックが**1行につながり**、空白がすべて
/// 別の文字（U+00A0）で保存されるため。
///
/// 色を付けていないコードブロック（言語を書いていないもの）はそのままの文字なので、
/// どちらの形でもこの関数を通せば同じ結果になる。
function fenceText(box) {
    let out = '';
    const walk = (n) => {
        for (const kid of n.childNodes) {
            if (kid.nodeType === 3) out += kid.data;
            else if (kid.tagName === 'BR') out += '\n';
            else if (kid.nodeType === 1) walk(kid);
        }
    };
    walk(box);
    return out.replace(/\u00a0/g, ' ').replace(/\n+$/, '');
}

function blockToMd(node, depth = 0) {
    if (node.nodeType === 3) return node.data.trim() ? node.data : null;
    if (node.nodeType !== 1) return null;
    if (node.classList.contains('gadget')) return null;      // 画面の部品は本文の文字ではないため、書き出さない
    const pad = '  '.repeat(depth);
    // 注記は `> [!NOTE]` に戻す。**種類の見出しは内容ではない**ので、
    // 見出しの1行（`.alert-h`）は書き出さず、種類は class から取得し直す。
    if (node.classList.contains('alert')) {
        const kind = [...node.classList].find((c) => c !== 'alert') || 'note';
        const body = [...node.children]
            .filter((c) => !c.classList.contains('alert-h'))
            .map((c) => blockToMd(c))
            .filter((x) => x !== null).join('\n\n');
        // **内容が空なら、種類の行だけを書く。** `>` の行を追加すると、表示画面で入れた直後の
        // 注記（`> [!NOTE]`）が次の保存で `> [!NOTE]⏎>` に変わり、同期先に
        // 差分が1回送られるため。
        if (!body.trim()) return '> [!' + kind.toUpperCase() + ']';
        return ['> [!' + kind.toUpperCase() + ']',
                ...body.split('\n').map((l) => (l ? '> ' + l : '>'))].join('\n');
    }
    switch (node.tagName) {
        case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': {
            // **文字の無い見出しは書き出さない。** 画面には入力できる形で表示しているが、
            // 文字を入力するまでファイルには書かない（本人が決めた・
            // 総当たりの決めごと 7）。空の `# ` が同期先へ送られないようにするため。
            // 前後の改行と空白は書き出さない。項目を見出しにすると、項目の文字の後ろにある改行
            // （組み立てた HTML のインデント）が見出しの中に入り、空の行が1行増えるため（依頼 775）。
            const t = edges(inlineToMd(node));
            if (!t) return null;
            return '#'.repeat(Number(node.tagName[1])) + ' ' + t;
        }
        case 'UL': case 'OL': {
            // **文字に戻すあいだ、画面には一切触らない。**
            //
            // チェックボックス（`.box`）や入れ子の箇条書きを `remove()` してから読み取り、
            // あとで付け直す方式にすると、付け直し漏れがあった場合に画面からチェックボックスが消え、
            // 次の書き戻しでただの `- やること` になって、チェックが
            // ファイルから消えるため。
            //
            // 参照するだけで済むので、DOM を変更せずに読み取る。
            const rows = [];
            // **開始番号は、書いた人が決めたものを使う。** `3. 4.` と書いた番号付きリストを
            // `1. 2.` に振り直さない（core は `<ol start>` で開始番号を保持している）。
            let n = (Number(node.getAttribute('start')) || 1) - 1;
            for (const li of node.children) {
                if (li.tagName !== 'LI') continue;
                // **文字の無い項目は書き出さない**（入れ子も無い場合）。項目の末尾で
                // Enter を押した直後の `- ` や `- [ ] ` を、文字を入力するまでファイルに
                // 書かないため（本人が決めた・総当たりの決めごと 11）。
                if (!edges(inlineToMd(li)) && !li.querySelector(':scope > ul, :scope > ol')) continue;
                n += 1;
                const mark = li.querySelector(':scope > .box');
                // **書いた記号を、そのまま返す。** `* ` を `- ` に、`1) ` を
                // `1. ` に、`1. 1. 1.` を `1. 2. 3.` に統一しない。どれも
                // 見た目は同じだが、統一すると利用者が書いた行を書き換えることになるため
                // （同期していれば、開くたびに同期先へ差分が送られる）。
                // 記号を保持していない行（前の版で描いた画面・画面の上で作った行）は、
                // 従来どおりの形で書く。
                const was = li.dataset ? li.dataset.mark : '';
                const bullet = was || (node.tagName === 'OL' ? n + '. ' : '- ');
                const done = mark && mark.getAttribute('aria-pressed') === 'true';
                const head = mark
                    ? bullet + '[' + (done ? (li.dataset.box === 'X' ? 'X' : 'x') : ' ') + '] '
                    : bullet;
                rows.push(pad + head + inlineToMd(li).trim());
                // 入れ子の箇条書きは DOM では項目の中にあり、Markdown ではその項目の下の行に書く。
                for (const x of li.children) {
                    if (['UL', 'OL'].includes(x.tagName)) {
                        const inner = blockToMd(x, depth + 1);
                        if (inner !== null) rows.push(inner);
                    }
                }
            }
            return rows.length ? rows.join('\n') : null;
        }
        case 'TABLE': {
            const rows = [...node.querySelectorAll('tr')];
            if (!rows.length) return null;
            const cells = (tr) => [...tr.children]
                .map((c) => inlineToMd(c).trim().replace(/\|/g, '\\|') || '　');
            // **元の区切りの文字があるなら、それを返す。** `:---` と `---` は
            // core の `Align` では同じ値になる（見た目は同じでよい）が、
            // 文字に戻すときに統一すると**利用者が書いた行が書き換わる**ため。
            // 元の文字を保持していない場合（前の版で描いた画面）は、見た目から作る。
            const aligns = [...rows[0].children].map((c) => {
                if (c.dataset && c.dataset.sep) return c.dataset.sep;
                const a = c.getAttribute('style') || '';
                return a.includes('center') ? ':---:' : (a.includes('right') ? '---:' : '---');
            });
            const out = ['| ' + cells(rows[0]).join(' | ') + ' |',
                         '| ' + aligns.join(' | ') + ' |'];
            for (const tr of rows.slice(1)) out.push('| ' + cells(tr).join(' | ') + ' |');
            return out.join('\n');
        }
        case 'PRE': {
            // ここを通るのは2つの場合である。ほかのアプリから貼り付けた HTML（依頼 421）と、
            // **表示画面で編集したコードブロック**（依頼 644）。
            //
            // **内容は `<code>` から取得する。** `node.textContent` だと、コードブロックの中に
            // 置いてある「コピー」ボタン（依頼 614）の文字まで混ざるため。
            const code = node.querySelector(':scope > code');
            const body = fenceText(code || node);
            // **編集していないコードブロックは、読み込んだときの文字をそのまま返す**（依頼 644）。
            //
            // 囲みの記号は `` ``` `` とは限らず `~~~` の場合もあり、組み直すと
            // **編集していないコードブロックが同期先で差分になる**ため
            // （`~~~` で書いたコードブロックが `` ``` `` に変わる）。
            const was = node.dataset.md;
            if (was !== undefined) {
                const lines = was.split('\n');
                const closed = lines.length > 1
                    && /^\s*(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1]);
                if (lines.slice(1, closed ? -1 : undefined).join('\n') === body) return was;
            }
            // 内容に ``` がある場合は、囲みの記号を長くする。短いと途中でコードブロックが閉じるため。
            const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) || []).map((x) => x.length + 1)));
            const lang = (code?.className || '').match(/language-([\w+-]+)/)?.[1] || '';
            return fence + lang + '\n' + body + '\n' + fence;
        }
        case 'BLOCKQUOTE':
            return blockLines(node).map((l) => (l ? '> ' + l : '>')).join('\n');
        case 'HR':
            // 書いた形（`---` `***` `___`）をそのまま返す。
            return (node.dataset && node.dataset.mark) || '---';
        case 'BR':
            return null;
        default: {
            const t = edges(inlineToMd(node));
            // **段落の中に入った箇条書きを、失わない。** Chromium の
            // `insertOrderedList` は `<p>` の中に `<ol>` を作ることがあり
            // （`<p><ol><li>…</li></ol></p>`）、`inlineToMd` は箇条書きを読み飛ばす
            // ので、**その行が全体ごと消える**ため（段落で「番号リスト」を押下すると段落が消える）。
            // 中の箇条書きは、別のブロックとして続けて書く。内容を失うよりは、形が少し違うほうがよいため。
            const lists = [...node.children].filter((c) => ['UL', 'OL'].includes(c.tagName))
                .map((c) => blockToMd(c, depth)).filter((x) => x !== null);
            if (!lists.length) return t === '' ? null : pad + t;
            return [...(t === '' ? [] : [pad + t]), ...lists].join('\n\n');
        }
    }
}

function blockLines(node) {
    const out = [];
    let prev = null;
    for (const c of node.children) {
        const md = blockToMd(c);
        if (md === null) continue;
        // **ブロックとブロックのあいだに、必要な場合は空の行（`>`）を入れる**（依頼 778・本人が決めた）。
        // 段落が2つ続く場合は、空の行が無いと1つの段落につながる。一覧のすぐ下の段落は、
        // ほかのアプリ（GitHub・Obsidian）では一覧の項目の続きとして表示される。
        // amber の外で開いても同じ構造に見えるようにするため。
        const list = (n) => ['UL', 'OL'].includes(n.tagName);
        const para = (n) => ['P', 'DIV'].includes(n.tagName);
        if (prev && para(c) && (para(prev) || list(prev))) out.push('');
        out.push(...md.split('\n'));
        prev = c;
    }
    if (!out.length) {
        const t = edges(inlineToMd(node));
        if (t) out.push(t);
    }
    return out;
}

/// 前後の空白を削除する。**全角空白（`　`）は削除しない。** 全角空白はインデントで、利用者が
/// 入力した文字であるため。JavaScript の `trim()` は `　` も削除するので、削除するものを半角の
/// 空白と tab と改行だけに限定する（core の `mark_break` と同じ扱い）。
const edges = (s) => String(s).replace(/^[ \t\n]+/, '').replace(/[ \t\n]+$/, '');

/// 1つのブロックの中を、Markdown の文字に戻す。
///
/// **タグの種類は amber が決めている**（`to_html` が出力するもの）ので、
/// 知らないタグは中身の文字だけを取る。貼り付けで紛れ込んだタグを、記号として
/// 書き出さないため。
function inlineToMd(node) {
    let out = '';
    for (const c of node.childNodes) {
        if (c.nodeType === 3) { out += c.data; continue; }
        if (c.nodeType !== 1) continue;
        // チェックボックスは文字ではなく操作の対象で、行頭の `- [ ] ` として既に書いてあるため読み飛ばす。
        if (c.classList && c.classList.contains('box')) continue;
        // 入れ子の箇条書きは、別のブロックとして書く。
        if (['UL', 'OL'].includes(c.tagName)) continue;
        const inner = inlineToMd(c);
        switch (c.tagName) {
            case 'STRONG': case 'B': out += inner.trim() ? '**' + inner + '**' : ''; break;
            case 'EM': case 'I': out += inner.trim() ? '*' + inner + '*' : ''; break;
            case 'DEL': case 'S': case 'STRIKE': out += inner.trim() ? '~~' + inner + '~~' : ''; break;
            case 'CODE': out += '`' + c.textContent + '`'; break;
            case 'A':
                // **元から何にも囲まれていなかった URL は、そのまま戻す**（依頼 606）。
                // `[https://x](https://x)` に書き換えると、入力していない
                // 記号がファイルに増え、ほかのアプリで開いた利用者には別の文字に
                // 見えるため。リンクとして押下できるようにしただけで、文字は変えない決まりである。
                out += (c.dataset && c.dataset.bare)
                    ? inner
                    : '[' + inner + '](' + (c.getAttribute('href') || '') + ')';
                break;
            // **行末の改行の記号は、そのまま戻す。** 空白2つと `\` はどちらも
            // 「ここで改行」の記号で、amber は改行をそのまま表示するので**見た目は
            // 同じ**だが、利用者が入力した文字なので削除しない（`markdown.rs` の
            // `mark_break` が `data-hard` に記号を保持させている）。
            case 'BR': out += (c.dataset && c.dataset.hard ? c.dataset.hard : '') + '\n'; break;
            case 'IMG': out += ''; break;
            case 'FONT': case 'SPAN': {
                // 色だけは記法に戻し、ほかの書式は文字だけを取る。
                //
                // `execCommand('foreColor')` は `<font color="#rrggbb">` を
                // 置く。`styleWithCSS` を true にすれば `<span style>` になるが、
                // そうすると太字まで `<span>` になって失われるので、この関数で
                // 両方の形を読み取る。
                const raw = (c.getAttribute('color') || '') + ' ' + (c.getAttribute('style') || '');
                const hex = /#[0-9a-f]{6}/i.exec(raw);
                // 太字・斜体を `style` で指定しているタグも、読み取れる範囲で読み取る。
                let t = inner;
                if (/font-weight:\s*(bold|[6-9]00)/i.test(raw) && t.trim()) t = '**' + t + '**';
                if (/font-style:\s*italic/i.test(raw) && t.trim()) t = '*' + t + '*';
                if (/line-through/i.test(raw) && t.trim()) t = '~~' + t + '~~';
                out += hex ? '<span style="color:' + hex[0].toLowerCase() + '">' + t + '</span>' : t;
                break;
            }
            default: out += inner;
        }
    }
    return out;
}

/// セルの行で改行したら、次もセル。**空のセルで押したら、一覧から抜けて通常の段落にする。**
///
/// ここでの「セル」はチェックボックス（`.box`）を指す。
/// 箇条書きと番号付きリストでは、`contenteditable` の初期動作で次の動きになる。Enter を押すと次の行が
/// 同じ形で作られ、何も書かずにもう一度押すと通常の段落に移る。**チェックボックスだけは
/// 初期動作が異なる。** 初期動作はチェックボックスを持たない `<li>` を作るので、利用者はチェックボックスを
/// 追加したつもりでも、作られるのは箇条書きの点になる。
/// 次の行を通常の段落にすると**やることを続けて3つ書けず**、1つ書く
/// たびに書式のボタンの列の「チェックリスト」を押下し直すことになる。そのため、この関数で次の行にもチェックボックスを付ける。
///
/// 揃えるのは形ではなく**操作の感覚**である。3つとも「次の行も同じ形、空なら抜ける」とする。
function checkEnter(li) {
    if (!li) return false;
    if (!li.querySelector(':scope > .box')) return false;
    const list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;

    // チェックボックスだけで文字が無い行では、一覧から抜けて通常の段落にする。**後ろの行は残す**
    // （抜けた位置で一覧を2つに分ける）。削除すると、一覧の途中で Enter を押した利用者が
    // 下の行まで失うため。
    if (!li.textContent.trim()) {
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        const rest = [];
        for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
        list.after(p);
        if (rest.length) {
            const more = document.createElement(list.tagName);
            more.append(...rest);
            p.after(more);
        }
        li.remove();
        if (!list.children.length) list.remove();
        landAt(p, null);
        return true;
    }

    // **行頭で Enter を押したら、上に空のチェックボックスの行を追加する。** 後ろの文字を次の行へ移すと、チェック済みの
    // チェックボックス（`[x]`）が文字の無い行に残り、文字のほうが新しい空のチェックボックスに付く。
    // その結果、保存すると `- [x] やった` が `- [ ] やった` に変わるため。
    // 文字は、元のチェックボックスと同じ行に残す。
    if (atHead(li)) {
        const above = document.createElement('li');
        above.className = 'task';
        putBox(above);
        above.append(document.createElement('br'));
        li.before(above);
        landBackIn(li, 0);
        return true;
    }
    // 行の途中で Enter を押したら、caret より後ろの文字を次のチェックボックスの行へ移す（箇条書きや番号付きリストと同じ）。
    const cut = sel.getRangeAt(0).cloneRange();
    cut.setEndAfter(li.lastChild);
    const tail = cut.extractContents();

    const next = document.createElement('li');
    next.className = 'task';
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'box';
    box.setAttribute('aria-pressed', 'false');
    // **チェックボックスは文字ではなく操作の対象である。** 中に caret が入ると、押下するものが入力する
    // ものに見えるため、編集できないようにする（`armPaper` が描き直しのたびに設定しているのと同じ）。
    box.contentEditable = 'false';
    next.append(box, tail);
    li.after(next);
    landAt(next, box);
    return true;
}

/// 引用と注記の中の空の行で Enter を押下した場合は、**引用・注記の外に新しい行を作成し、caret を移動する**。
///
/// 引用の中で改行すると引用が続くのは初期動作のとおりで、それは正しい。ただし
/// 初期動作には**引用から抜ける方法が無い**（Esc を押しても、下矢印を押しても抜けられない）。
/// 箇条書きも番号付きリストもチェックボックスも「空の行でもう一度押したら抜ける」
/// ので、引用と注記でも同じ操作で抜けられるようにするため。
function quitEnter(node) {
    const box = node?.closest?.('blockquote, .alert');
    if (!box) return false;
    // 引用・注記のブロックの直下の1行を探す。入れ子（引用の中の箇条書き）は初期動作に任せる。
    let line = node.nodeType === 3 ? node.parentElement : node;
    while (line && line.parentElement !== box) line = line.parentElement;
    if (!line || line.classList.contains('alert-h')) return false;
    if (!['P', 'DIV'].includes(line.tagName)) return false;
    // 行に文字がある場合は、引用を続ける（初期動作のまま）。
    if (line.textContent.trim()) return false;

    const p = document.createElement('p');
    p.append(document.createElement('br'));
    // **後ろの行は残す。** 途中で Enter を押した利用者が下の行まで失わないように、
    // その位置でブロックを2つに分ける。
    const rest = [];
    for (let x = line.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    box.after(p);
    if (rest.length) {
        const more = box.cloneNode(false);
        more.removeAttribute('data-line');
        more.removeAttribute('data-md');
        more.removeAttribute('data-drawn');
        more.removeAttribute('data-src');
        more.removeAttribute('data-end');
        // 注記は種類の見出しから始まるので、分けた後ろのブロックにも同じ見出しを付ける。
        const label = box.querySelector(':scope > .alert-h');
        if (label) more.append(label.cloneNode(true));
        more.append(...rest);
        p.after(more);
    }
    line.remove();
    if (!box.querySelector(':scope > p, :scope > div, :scope > ul, :scope > ol')) box.remove();
    landAt(p, null);
    return true;
}

// インデントを深くする・浅くする（Tab / Shift+Tab）

/// いま caret がある「1行」の要素を返す。**ブロックの中の1行まで探す。** 引用の中の
/// 段落では、引用ではなく段落を1行として扱うため。
function lineAt(box) {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !box.contains(n)) return null;
    // 1行として扱うのは、項目・段落・見出し・表のセルである。
    //
    // **引数のコンテナ自身は返さない。** `div` を対象に含めているので、行が見つからない
    // 場所（表のセルの中など）では `#read` が返り、「行が
    // 見つかった」と判定される。その結果、セルの中の Enter が段落の Enter として
    // 処理され、表の中に `<br>` が入るため。
    const line = n.closest('li, p, div, h1, h2, h3, h4, h5, h6, td, th');
    return line && line !== box ? line : null;
}

/// caret が、そのノードの**行頭**にあるかを返す。
///
/// **caret より前に文字が1文字も無いことを確認する。** ノードの先頭の子がチェックボックス（`.box`）の
/// 場合があるので、`anchorOffset === 0` だけでは足りないため。
function atHead(node) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(node);
    try {
        r.setEnd(sel.anchorNode, sel.anchorOffset);
    } catch {
        return false;                    // caret がノードの外にある
    }
    // **チェックボックスの記号は、文字として数えない。** `☑` は操作の見た目で、利用者が入力した文字では
    // ないため。数えると、チェックボックスのある行の行頭が常に「行頭ではない」と判定され、
    // 記号を外すキー入力が動作しない。コピーを作り、チェックボックスを除いてから文字数を数える。
    const bit = r.cloneContents();
    for (const b of bit.querySelectorAll('.box')) b.remove();
    return bit.textContent.length === 0;
}

/// インデントを深くする・浅くする。キー入力を処理した場合は `true` を返す。
///
/// **一覧の中では子リストにし、一覧の外ではインデントにする。** Inkdrop も一覧の中の Tab は
/// 子リストで、外は行のインデントであり、動作の方針は同じである（Inkdrop は記号を表示する画面なので
/// 半角で書ける）。表示画面は記号を表示しないので、インデントには**全角空白**
/// （`　`）を1つ置く。半角の空白と tab は、4つ並ぶと Markdown が
/// コードブロックとして扱うので使えないため。`　` は**通常の文字**で、何段重ねてもコードブロックに
/// ならず、GitHub でも Obsidian でも同じ幅の空白として表示される。
///
/// **見出しでは何も起きない。フォーカスも移動しない。** 見出しにインデントは
/// 無く、フォーカスが表示画面から外れるのは事故であるため（`PAPER.ja.md` 6章の基本方針 1）。
function checkTab(box, back) {
    const line = lineAt(box);
    if (!line) return false;
    if (/^H[1-6]$/.test(line.tagName)) return true;      // キー入力は処理済みとするが、何もしない
    if (line.closest('td, th')) return false;            // 表では、表の操作の処理に任せる
    if (line.tagName === 'LI') return back ? outdent(line) : indent(line);
    return back ? unpad(line) : pad(line);
}

/// 項目を1段深くする。**上に項目が無い場合は、深くしない。**
///
/// Markdown では親の無い入れ子は書けない（`  - あ` だけの一覧は段落になる）
/// ので、一覧の最初の項目は深くできない。何も起きない動作が正しい。
function indent(li) {
    const above = li.previousElementSibling;
    if (!above || above.tagName !== 'LI') return true;
    const list = li.parentElement;
    // 上の項目が既に子リストを持っている場合は、その子リストへ入れる。新しい一覧を
    // 作ると、同じ段に一覧が2つ並ぶため。
    const there = [...above.children].find((x) => ['UL', 'OL'].includes(x.tagName));
    const into = there || document.createElement(list.tagName);
    if (!there) above.append(into);
    const at = caretIn(li);
    into.append(li);
    landBackIn(li, at);
    return true;
}

/// 項目を1段浅くする。**いちばん浅い段の場合は、何もしない。**
function outdent(li) {
    const list = li.parentElement;
    const up = list && list.parentElement;
    if (!up || up.tagName !== 'LI') return true;
    const at = caretIn(li);
    // 下にある兄弟の項目は、この項目の子リストとして一緒に移す。元の位置に残すと
    // 順番が入れ替わるため。
    const rest = [];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    up.after(li);
    if (rest.length) {
        const more = document.createElement(list.tagName);
        more.append(...rest);
        li.append(more);
    }
    if (!list.children.length) list.remove();
    landBackIn(li, at);
    return true;
}

/// 段落のインデントを1つ深くする（全角空白を1つ、先頭に置く）。
function pad(line) {
    const at = caretIn(line);
    line.insertBefore(document.createTextNode('　'), line.firstChild);
    line.normalize();
    landBackIn(line, at + 1);
    return true;
}

/// インデントを1つ外す。**インデントが無い場合は何もしない。**
function unpad(line) {
    const first = line.firstChild;
    if (!first || first.nodeType !== 3 || !first.data.startsWith('　')) return true;
    const at = caretIn(line);
    first.data = first.data.slice(1);
    landBackIn(line, Math.max(0, at - 1));
    return true;
}

/// そのノードの中で、caret が何文字目にあるかを返す。
function caretIn(node) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return 0;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(node);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    return r.toString().length;
}

/// そのノードの中の、指定した文字数の位置へ caret を戻す。
///
/// **インデントを変えるとノードが別の親へ移る**ので、選択範囲は外れている。そのため文字数で
/// 数えて caret を置き直す（`landAt` は先頭に置くだけで、元の位置には戻らないため）。
function landBackIn(node, at) {
    const walk = document.createTreeWalker(node, 4 /* NodeFilter.SHOW_TEXT */);
    let seen = 0;
    let t;
    while ((t = walk.nextNode())) {
        if (seen + t.data.length >= at) {
            const r = document.createRange();
            r.setStart(t, Math.max(0, at - seen));
            r.collapse(true);
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            return;
        }
        seen += t.data.length;
    }
    landAt(node, null);
}

// 矢印

/// 矢印キーで、編集できないブロックを飛び越える。キー入力を処理した場合は `true` を返す。
///
/// **図やコードブロックの中に caret を置かない**（`PAPER.ja.md` 6章の基本方針 3）。中に
/// 入ると「押下するものが入力するものに見える」ため。2つ続いている場合は、2つとも飛び越える。
///
/// **飛び越えた先に行が無い場合は、caret を置く行を作る。** 図で始まるノートの上に1行
/// 追加する方法を用意するため（末尾には `tailStop` がある）。
function checkArrow(box, dir) {
    const line = lineAt(box);
    if (!line) return false;
    // コンテナの直下のブロックまで親をたどる。飛び越える単位は「行」ではなく「ブロック」のため。
    let here = line;
    while (here && here.parentElement !== box) here = here.parentElement;
    if (!here) return false;

    const back = dir === 'up' || dir === 'left';
    // caret がブロックの端にあるときだけ飛び越える。途中にあるときは、通常どおり1文字ずつ移動する。
    if (back ? !atHead(here) : !atTail(here)) return false;

    let to = back ? here.previousElementSibling : here.nextElementSibling;
    if (!to || !richBlock(to)) return false;        // 隣が編集できないブロックでなければ、初期動作のまま
    while (to && richBlock(to)) to = back ? to.previousElementSibling : to.nextElementSibling;
    if (!to) {
        // 飛び越えた先に行が無いので、その側の端に caret を置ける1行を追加する。
        to = document.createElement('p');
        to.append(document.createElement('br'));
        if (back) box.prepend(to); else box.append(to);
    }
    landBackIn(to, back ? String(to.textContent).length : 0);
    return true;
}

/// caret が、そのノードの**末尾**にあるかを返す（`atHead` の逆）。
function atTail(node) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(node);
    try {
        r.setStart(sel.anchorNode, sel.anchorOffset);
    } catch {
        return false;
    }
    const bit = r.cloneContents();
    for (const b of bit.querySelectorAll('.box')) b.remove();
    return bit.textContent.length === 0;
}

/// 項目の**その項目自身の文字**の末尾に caret があるかを返す（入れ子の一覧は数えない）。
function atOwnTail(li) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(li);
    try {
        r.setStart(sel.anchorNode, sel.anchorOffset);
    } catch {
        return false;
    }
    const bit = r.cloneContents();
    for (const b of bit.querySelectorAll('.box, ul, ol')) b.remove();
    // 入れ子の手前の改行（組み立てた HTML のインデント）は、文字として数えない。
    return bit.textContent.trim().length === 0;
}

/// ノートの**先頭**が編集できないブロックなら、その上に caret を置ける1行を追加する。
///
/// `tailStop` と対になる関数である。末尾には `tailStop` がある（表や罫線で終わるノートに caret を
/// 置く行が必要なため・依頼 203）。先頭にも同じ行を置き、**図で始まるノートの上に
/// 1行追加できるようにする**ため。
///
/// **常に置く。** 「caret が近づいたときだけ置く」方法もあるが、増えたり
/// 消えたりする要素は往復の試験で数が合わなくなるため。空のままなら文字に
/// 戻すときに削除されるので、ファイルの内容は変わらない。
function headStop(box) {
    const first = box.firstElementChild;
    if (!first || !richBlock(first)) return;
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    box.prepend(p);
}

// Enter

/// 見出しと表での Enter を処理する。処理した場合は `true` を返す。
///
/// **見出しの次の行は段落にする。** 見出しは1行のもので、見出しが2つ続くことは
/// ほとんど無いため（Word も Docs も Notion も同じ動作）。**見出しの途中で Enter を押しても、
/// 後ろは段落にする**（本人が決めた「大きいままじゃない」）。
/// 初期動作は見出しを2つに分けるが、「見出しの途中で Enter」はたいてい
/// 「見出しを入力し終えて本文に移りたい」のに caret が末尾に無かっただけであり、
/// 見出しが2つになるより、後ろが本文になるほうが直す手間が少ないため。
///
/// **表のセルでの Enter は、下のセルへ移動する。** セルの中に改行は書けない
/// （Markdown の表は1行に1行分を書く）ため。初期動作に任せると、表を壊すか、改行を何も通知せずに
/// 削除するかのどちらかになる。最後の行の場合は、行を1つ追加する。
function checkReturn(box) {
    const line = lineAt(box);
    if (!line) return false;

    const cell = line.closest ? line.closest('td, th') : null;
    if (cell && box.contains(cell)) return nextCell(cell);

    if (!/^H[1-6]$/.test(line.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    // 見出しの先頭で Enter を押したら、上に空の**段落**を追加する。見出しは見出しのまま残す。
    //
    // **初期動作に任せない。** Chromium の初期動作では、見出しの先頭の Enter で
    // **空の見出し**を上に作り（`<h1><br></h1>`）、文字に戻すと `# ` の1行が
    // ファイルに残るため。`PAPER.ja.md` 6章の乙の決まりは
    // 「上に空の段落が1つ入る」なので、この関数で段落を追加する。
    if (atHead(line)) {
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        line.before(p);
        return true;
    }

    // caret より後ろの文字を、新しい段落へ移す（末尾で押した場合は空の段落になる）。
    const cut = sel.getRangeAt(0).cloneRange();
    cut.setEndAfter(line.lastChild || line);
    const tail = cut.extractContents();
    const p = document.createElement('p');
    p.append(tail);
    if (!p.textContent) p.append(document.createElement('br'));
    line.after(p);
    landBackIn(p, 0);
    return true;
}

/// 表の次のセルへ caret を移す。移動先は**下**（同じ列）のセルである。最後の行の場合は行を1つ追加する。
///
/// 表計算アプリはどれも Enter で下のセルへ移動するため。横へ移動するのは Tab（`tableDo` の処理）である。
function nextCell(cell) {
    const row = cell.parentElement;
    const table = cell.closest('table');
    if (!row || !table) return false;
    const at = [...row.children].indexOf(cell);
    const rows = [...table.querySelectorAll('tr')];
    const n = rows.indexOf(row);
    let below = rows[n + 1];
    if (!below) {
        // 最後の行なので、行を1つ追加する。**セルの数は上の行に合わせる**（セルの数が
        // 行ごとに違う表は、GFM では崩れるため）。
        const body = table.querySelector('tbody') || table;
        below = document.createElement('tr');
        for (let i = 0; i < row.children.length; i++) {
            below.append(document.createElement('td'));
        }
        body.append(below);
    }
    const to = below.children[at] || below.children[below.children.length - 1];
    if (to) landBackIn(to, 0);
    return true;
}

/// 引用・注記の中の Enter は、**改行**（`<br>`）を入れる。
///
/// 初期動作は段落を分ける。その場合、引用では文字に戻すときに2つの段落が連続した行にまとめられる
/// のに、注記では `>` の空行が挟まり、同じ種類のブロックなのに動作が異なるため
/// （本人が決めた「引用と同じ（改行）」）。
/// 空の行での Enter は、`quitEnter`（ブロックから抜ける）が先に処理する。
/// 処理した場合は `true` を返す。
function quoteEnter(box) {
    const line = lineAt(box);
    if (!line) return false;
    const wrap = line.closest('blockquote, .alert');
    if (!wrap || !box.contains(wrap)) return false;
    if (line.tagName === 'LI' || /^H[1-6]$/.test(line.tagName)) return false;
    if (!line.textContent.trim()) return false;
    return checkSoftReturn(box);
}

/// 段落の中の改行（`Shift+Enter`）を処理する。
///
/// **Enter は新しい段落、`Shift+Enter` は段落の中の改行とする**（本人が決めた
/// 「圧倒的に案 A」）。Word・Docs・Notion に慣れた利用者が、同じ操作で入力できるため。
/// core は段落の中の1つの改行を改行として表示するので（依頼 384）、
/// ここで入れる `<br>` は Markdown の文字でも改行として残る。
///
/// **見出し・項目の中では、通常の Enter と同じ動作にする。** 見出しと項目は
/// 1行のものであるため。表のセルには改行が書けないので、何も起きない。
function checkSoftReturn(box) {
    const line = lineAt(box);
    if (!line) return false;
    if (line.closest && line.closest('td, th')) return true;   // 処理済みとして、初期動作を止める
    if (line.tagName === 'LI' || /^H[1-6]$/.test(line.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const br = document.createElement('br');
    r.insertNode(br);
    // **行末に改行を入れた場合は、`<br>` をもう1つ追加する。** `<br>` がノードの最後だと caret の
    // 移動先が無く、caret が前の行の末尾にあるように見えるため（`contenteditable` の
    // よくある問題）。文字に戻すときは**末尾の改行として削除される**ので
    // （`edges`）、ファイルには書き出されない。
    if (!br.nextSibling) br.after(document.createElement('br'));
    const to = document.createRange();
    to.setStartAfter(br);
    to.collapse(true);
    sel.removeAllRanges();
    sel.addRange(to);
    return true;
}

/// コードブロックの中の Enter を処理する（依頼 644）。
///
/// **初期動作はコードブロックを2つに分ける。** `contenteditable` の中で Enter を押すと、
/// ブラウザは現在のブロックを複製して2つにする。段落ではそれが正しいが、
/// コードブロックでは「2行目を書いた」つもりが**コードブロックが2つ**になって表示されるため。
///
/// コードブロックの中では、改行は**通常の改行**として扱い、改行の文字を1つ入れるだけにする。
///
/// **行末で押したときは、改行を2つ入れる。** 1つだけだと `<pre>` の
/// いちばん後ろの改行に caret の移動先が無く、押したのに何も起きていない
/// ように見えるため。ファイルに書き出すときは末尾の改行が削除される（`blockToMd` の
/// `PRE`）ので、余分な空行は残らない。
function checkFenceReturn(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    let n = sel.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !box.contains(n)) return false;
    const pre = n.closest ? n.closest('pre') : null;
    // 編集できないブロック（図）には、そもそも caret が入らない。仮に caret が入る形に
    // 変わっても、ここでは書き換えない。
    if (!pre || !box.contains(pre) || richBlock(pre)) return false;
    const code = pre.querySelector(':scope > code') || pre;
    const r = sel.getRangeAt(0);
    if (!code.contains(r.startContainer)) return false;
    r.deleteContents();
    const tail = document.createRange();
    tail.setStart(r.endContainer, r.endOffset);
    tail.setEnd(code, code.childNodes.length);
    const after = tail.toString();

    // **空の行で、もう一度 Enter を押したらコードブロックから抜ける**（本人
    // 「改行を2回したら外にでるっていうルールがコードには適用されてなさそう」）。
    //
    // 改行を入れ続けるだけだと、**コードブロックの下へ抜ける方法が無い**ため。
    // コードブロックが最後のブロックだと、その先に何も書けなくなる。箇条書きや引用と同じ操作にする。
    const head = document.createRange();
    head.setStart(code, 0);
    head.setEnd(r.endContainer, r.endOffset);
    if (head.toString().endsWith('\n') && after.replace(/\n+$/, '') === '') {
        // 後ろの空行を削除する。残すと、抜けたあとのコードブロックの末尾に空の1行が残るため。
        tail.deleteContents();
        const n2 = r.endContainer;
        if (n2.nodeType === 3 && r.endOffset > 0 && n2.data[r.endOffset - 1] === '\n') {
            n2.deleteData(r.endOffset - 1, 1);
        }
        const out = document.createElement('p');
        out.append(document.createElement('br'));
        pre.after(out);
        landBackIn(out, 0);
        return true;
    }

    const nl = document.createTextNode(after === '' ? '\n\n' : '\n');
    r.insertNode(nl);
    const to = document.createRange();
    to.setStart(nl, 1);
    to.collapse(true);
    sel.removeAllRanges();
    sel.addRange(to);
    return true;
}

/// 選択したブロックを、コードブロックにする（依頼 644・iPhone 版の書式のボタンの列）。
///
/// **デスクトップ版と同じ結果を出すが、処理の経路が異なる。** デスクトップ版は Markdown の文字
/// （`readSourceEdit`）を組み直して Monaco に戻すが、iPhone 版には Monaco が
/// 無いため、引用や箇条書き（`blockAs`）と同じように、画面のブロックを
/// 直接入れ替える。文字に戻すのは `blockToMd` の `PRE` なので、**書き出される
/// Markdown は同じになる**。
///
/// **ブロック全体を囲む。** 段落の途中だけを選択しても、その段落全体がコードブロックに
/// なる。ブロックの種類を変える操作は、ブロック単位で適用するため。2つ以上の
/// ブロックにまたがって選択した場合は、まとめて1つのコードブロックにする。
///
/// 選択していない場合は、caret のあるブロックの下に空のコードブロックを置く（依頼 618。
/// 内容は空で作る。サンプルの文字を入れると、利用者はそれを削除するところから始めることになるため）。
///
/// Markdown に戻せないブロック（元の文字を持たない図）が含まれていたら、**何もしない**。
/// 囲んだ結果として図が消えるほうが、囲めないより悪いため。
function fenceAs(box) {
    const sel = getSelection();
    const kids = [...box.children];
    const blockOf = (n) => {
        if (n && n.nodeType === 3) n = n.parentNode;
        if (!n || !box.contains(n)) return null;
        while (n && n.parentElement !== box) n = n.parentElement;
        return n;
    };
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    pre.appendChild(code);
    const picked = sel && sel.rangeCount && !sel.isCollapsed && String(sel).trim();
    if (picked) {
        const r = sel.getRangeAt(0);
        const from = blockOf(r.startContainer);
        const to = blockOf(r.endContainer) || from;
        const a = from ? kids.indexOf(from) : -1;
        if (a >= 0) {
            const b = Math.max(a, kids.indexOf(to));
            const parts = kids.slice(a, b + 1)
                .map((n) => (richBlock(n) ? n.dataset.md : blockToMd(n)));
            if (parts.some((t) => t === undefined)) return false;
            code.textContent = parts.filter((t) => t !== null).join('\n\n');
            from.replaceWith(pre);
            for (const n of kids.slice(a + 1, b + 1)) n.remove();
            landInFence(pre);
            return true;
        }
    }
    const at = sel && sel.rangeCount ? blockOf(sel.getRangeAt(0).startContainer) : null;
    // 入力できる行を1つ入れておく。空の `<pre>` には caret を置けないため。
    code.textContent = '\n';
    if (at) at.after(pre);
    else box.appendChild(pre);
    landInFence(pre);
    return true;
}

/// コードブロックの中の先頭に caret を置く。
function landInFence(pre) {
    const code = pre.querySelector('code') || pre;
    const r = document.createRange();
    r.selectNodeContents(code);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    pre.scrollIntoView({ block: 'nearest' });
}

/// 選択範囲（選択していなければ caret の行）が、指定したタグの中にあるかを返す。
function inside(box, tag) {
    for (const line of pickedLines(box)) {
        const n = line.closest ? line.closest(tag) : null;
        if (!n || !box.contains(n)) return false;
    }
    return true;
}

/// 選択範囲に重なっている「行」の一覧を返す。選択していなければ caret の1行だけを返す。
function pickedLines(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return [];
    const r = sel.getRangeAt(0);
    // 注記のラベル（`.alert-h`）は行として数えない。ラベルは中身ではなく、`> [!NOTE]` を言い換えた表示のため。
    const all = [...box.querySelectorAll('li, p, h1, h2, h3, h4, h5, h6')]
        .filter((n) => !n.classList.contains('alert-h') && r.intersectsNode(n));
    if (all.length) {
        // 入れ子の場合は、いちばん内側の行だけを返す。外側の項目も範囲に重なるため。
        // **ただし、入れ子の一覧を持つ項目は、それ自身も1行として返す**（依頼 775）。入れ子の
        // 項目は別の行で、外側の項目の文字は外側の項目にしか無いため。除くと、すべてを選択して
        // 見出しを押下したときに、入れ子を持つ項目（「ふたつ」）だけが一覧に残る。
        // 外側の項目を返すのは、選択範囲がその項目自身の文字（入れ子の一覧の外）に重なる場合だけとする。
        const own = (n) => !r.collapsed && n.tagName === 'LI' && [...n.childNodes]
            .some((c) => !['UL', 'OL'].includes(c.nodeName) && r.intersectsNode(c) && c.textContent.trim());
        return all.filter((n) => own(n) || !all.some((m) => m !== n && n.contains(m)));
    }
    const one = lineAt(box);
    return one ? [one] : [];
}

/// 選択範囲に重なる、コンテナの直下のブロックを**コードブロックの位置で区切って**返す（依頼 674）。
///
/// 選択範囲がコードブロックに重なっていない場合は `null` を返す。その場合は通常どおり、1回で書式を適用する。
function aroundFences(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const hit = [...box.children].filter((n) => r.intersectsNode(n));
    // **表も、コードブロックと同じく区切りにする**（依頼 775）。表の外から中へ選択してボタンを押下すると、
    // `execCommand` が表のセルの文字を段落へ出し、表が2つに分かれて文字が重複するため。
    // 表のセルには見出しも一覧も書けないので、表は変えずに、前後のブロックだけに適用する。
    if (!hit.some(isFence)) return null;
    const runs = [];
    let run = [];
    for (const n of hit) {
        if (isFence(n)) {
            if (run.length) runs.push(run);
            run = [];
        } else {
            run.push(n);
        }
    }
    if (run.length) runs.push(run);
    return runs;
}

/// コードブロックか表かを返す（図のコードブロックも同じ扱いにする。どれも書式を適用する対象ではないため）。
function isFence(n) {
    if (!n || n.nodeType !== 1) return false;
    if (n.tagName === 'PRE' || n.tagName === 'TABLE') return true;
    return n.children.length === 1 && n.firstElementChild.tagName === 'TABLE';
}

/// 指定した一連のブロックだけを選択し直す。
function pickBlocks(list) {
    const r = document.createRange();
    r.setStartBefore(list[0]);
    r.setEndAfter(list[list.length - 1]);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 選択した行の見出しを、段落に戻す（箇条書きの記号を付ける前に実行する）。
function flattenHeads(box) {
    for (const line of pickedLines(box)) {
        if (!/^H[1-6]$/.test(line.tagName)) continue;
        const p = document.createElement('p');
        p.append(...line.childNodes);
        keepMark(line, p);
        line.replaceWith(p);
    }
}

/// 引用・注記のブロックから、選択した行を外に出す。**範囲を選択している場合は、選択したすべての行を出す。**
///
/// **行の順番を変えない。** 途中の行を外に出す場合は、そこでブロックを2つに分ける（`outOf`）。
/// ブロックの前へ移すと、外した行が上の行より前に表示されるため。
/// `tag` に `.alert` を渡すと、注記から外す（依頼 771・本人が決めた「注記の中で引用を押下すると、注記を外す」）。
function unwrapBlock(box, tag) {
    const lines = pickedLines(box);
    for (const line of lines) {
        const wrap = line.closest(tag);
        if (!wrap || !box.contains(wrap)) continue;
        let top = line;
        while (top.parentElement && top.parentElement !== wrap) top = top.parentElement;
        outOf(wrap, top);
    }
    if (lines[0]) landBackIn(lines[0], 0);
    return true;
}

/// 引用・注記のブロックの直下の要素 `top` を、ブロックの外（すぐ後ろ）へ出す。
///
/// `top` より下の要素は、同じ種類の新しいブロックに入れて `top` の後ろに置く（注記ならラベルも付ける）。
/// 中身が無くなったブロック（ラベルだけの注記を含む）は削除する。ラベルだけの注記が残ると、
/// `> [!NOTE]` だけの行がファイルに残るため。
function outOf(wrap, top) {
    const rest = [];
    for (let x = top.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    wrap.after(top);
    if (rest.length) {
        const more = wrap.cloneNode(false);
        more.removeAttribute('data-line');
        more.removeAttribute('data-md');
        more.removeAttribute('data-drawn');
        more.removeAttribute('data-src');
        more.removeAttribute('data-end');
        const label = wrap.querySelector(':scope > .alert-h');
        if (label) more.append(label.cloneNode(true));
        more.append(...rest);
        top.after(more);
    }
    if (![...wrap.children].some((c) => !c.classList.contains('alert-h'))) wrap.remove();
}

/// 一覧から、選択した項目を出して段落にする。**行頭の Backspace と同じ分け方**
/// （`unlist`）をする。一覧はその位置で2つに分かれ、下の項目も入れ子も残る。
function unwrapList(box) {
    const lines = pickedLines(box).filter((n) => n.tagName === 'LI');
    let last = null;
    for (const li of lines) {
        if (unlist(li)) last = li;
    }
    // `unlist` が caret を置くので、ここでは caret を置かない。
    return !!last || true;
}

/// 1行を、通常の段落にする（項目なら記号を外し、見出しなら `#` を外す）。
///
/// **1行は、見出しか項目のどちらか一つとする。** 項目の行を見出しにするときは、
/// 先に箇条書きの記号を外す（`PAPER.ja.md` 6章の丙・本人が決めた「点付きが見出しに
/// なっても驚かない」）。`formatBlock` を項目にそのまま適用すると、Chromium は
/// 一覧を分けて**空の見出しと空の項目を作り、文字を削除する**ため
/// （一覧の行で「見出し」を押下すると文字が消える）。
function lineToPara(box) {
    for (const line of pickedLines(box)) {
        if (line.tagName === 'LI') unlist(line);
    }
}

/// `execCommand` が段落の中に作ってしまった一覧を、外へ出す。
///
/// Chromium の `insertOrderedList` は、隣に一覧が無い段落では
/// `<p><ol><li>…</li></ol></p>` を作る（`<ul>` も同じ）。段落の中の一覧は
/// 文字に戻す処理が扱わないので、**その行が全体ごと消える**ため。外側の段落を外して、一覧を
/// 独立したブロックにする。元の行の属性（行番号など）は一覧へ引き継ぐ。
function tidyLists(box) {
    for (const wrap of [...box.querySelectorAll(':scope > p, :scope > div, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')]) {
        // **注記は対象にしない。** 注記（`<div class="alert">`）の中の一覧は正しい形で、外へ出すと
        // 注記の中の項目が注記の外へ移るため（依頼 775）。
        if (wrap.classList.contains('alert')) continue;
        const lists = [...wrap.children].filter((c) => ['UL', 'OL'].includes(c.tagName));
        if (!lists.length) continue;
        // 一覧のほかに文字が無い場合は、外側の段落だけを外す。文字がある場合は、文字を段落に
        // 残して一覧を後ろに出す。
        for (const list of lists) keepMark(wrap, list);
        const rest = [...wrap.childNodes].filter((c) => !lists.includes(c));
        const text = rest.map((c) => c.textContent).join('').trim();
        if (text) {
            wrap.after(...lists);
        } else {
            wrap.replaceWith(...lists);
        }
    }
}

/// ボタンの対象にする行の一覧を返す（依頼 775・776）。選択していない場合は caret のある1行だけを返す。
///
/// **段落の中の改行（`<br>`）で区切った行は、それぞれ別の行として扱う。** 引用の2行は1つの段落で、
/// 2行目は `<br>` の後ろにある。段落ごと変えると、1行目で見出しを押下したときに2行が
/// 1行につながり、2行目で押下したときには何も起きないため（総当たりで見つかった）。
/// 対象の行だけを別の段落に分けてから返す。表のセルとコードブロックの中の行は返さない
/// （表のセルには見出しも一覧も書けず、コードブロックは書式を付ける対象ではないため）。
function targets(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return [];
    const r = sel.getRangeAt(0).cloneRange();
    const lines = pickedLines(box).filter((l) => !l.closest('td, th, pre'));
    const out = [];
    for (const line of lines) {
        if (!['P', 'DIV'].includes(line.tagName) || !line.querySelector(':scope > br')) { out.push(line); continue; }
        const parts = splitBr(line, r);
        if (parts.length !== 1 || parts[0] !== line || !line.querySelector(':scope > br')) out.split = true;
        out.push(...parts);
    }
    return out;
}

/// 段落を `<br>` の位置で分け、範囲 `r` に重なる行の要素を返す。重なる行が無ければ分けない。
///
/// **重ならない行は分けない。** 隣り合う重ならない行は、`<br>` でつないだ1つの段落のまま残す。
/// 分けると、押下していない行のあいだに空の行（`>`）が入り、段落が増えるため。
/// caret を置き直す。要素を移すと、選択範囲の端が移した要素の外へずれるため。
function splitBr(line, r) {
    const groups = [[]];
    for (const k of [...line.childNodes]) {
        if (k.nodeName === 'BR') groups.push([]);
        else groups[groups.length - 1].push(k);
    }
    // 末尾の `<br>`（caret を置くために入れたもの）の後ろは、行ではない。
    while (groups.length > 1 && !groups[groups.length - 1].some((n) => n.textContent.trim())) groups.pop();
    if (groups.length < 2) return [line];
    const span = (g) => {
        const s = document.createRange();
        s.setStartBefore(g[0]);
        s.setEndAfter(g[g.length - 1]);
        return s;
    };
    // 選択範囲が無い場合は、caret のある行だけを対象にする。
    const hit = groups.map((g) => g.length > 0 && (r.collapsed
        ? span(g).isPointInRange(r.startContainer, r.startOffset)
        : g.some((n) => r.intersectsNode(n))));
    if (!hit.some(Boolean)) return [line];
    if (r.collapsed) hit.forEach((h, i) => { if (h && hit.indexOf(true) !== i) hit[i] = false; });
    // caret の位置を、行の中の文字数で控える。
    let at = -1;
    let which = -1;
    groups.forEach((g, i) => {
        if (which >= 0 || !g.length || !span(g).isPointInRange(r.startContainer, r.startOffset)) return;
        const head = document.createRange();
        head.setStartBefore(g[0]);
        head.setEnd(r.startContainer, r.startOffset);
        which = i;
        at = head.toString().length;
    });
    // 分ける単位を作る。対象の行は1行ずつ、対象でない行は続いているものをまとめる。
    const parts = [];
    groups.forEach((g, i) => {
        const last = parts[parts.length - 1];
        if (!hit[i] && last && !last.hit) last.groups.push(g);
        else parts.push({ hit: hit[i], groups: [g], from: i });
    });
    if (parts.length < 2) return [line];
    for (const n of [...line.childNodes]) n.remove();
    const nodes = parts.map((part, i) => {
        const p = i === 0 ? line : document.createElement(line.tagName);
        part.groups.forEach((g, k) => {
            if (k > 0) p.append(document.createElement('br'));
            p.append(...g);
        });
        if (!p.childNodes.length) p.append(document.createElement('br'));
        return p;
    });
    let prev = line;
    for (const p of nodes.slice(1)) { prev.after(p); prev = p; }
    if (which >= 0) {
        const k = parts.findIndex((part) => part.from <= which && which < part.from + part.groups.length);
        const before = parts[k].groups.slice(0, which - parts[k].from).reduce((n, g) => n + g.reduce((m, x) => m + x.textContent.length, 0), 0);
        landBackIn(nodes[k], before + at);
    }
    return nodes.filter((_, i) => parts[i].hit);
}

/// 先頭の全角空白（インデント）を外す。見出しと項目にはインデントを付けないため（総当たりの決まり 9）。
function dropPad(n) {
    let first = n.firstChild;
    if (first && first.classList && first.classList.contains('box')) first = first.nextSibling;
    if (first && first.nodeType === 3) first.data = first.data.replace(/^　+/, '');
}

/// 段落・見出しを、一覧の1項目にする（DOM を直接組み替える）。作った項目を返す。
function toItem(line, tag) {
    const p = /^H[1-6]$/.test(line.tagName) ? toPara(line) : line;
    dropPad(p);
    const list = document.createElement(tag);
    keepMark(p, list);
    const li = document.createElement('li');
    li.append(...p.childNodes);
    if (!li.childNodes.length) li.append(document.createElement('br'));
    list.append(li);
    p.replaceWith(list);
    return li;
}

/// 隣り合う同じ種類の一覧を、1つにまとめる。**まとめるのは、どちらにも `items` の項目がある場合だけ**とする。
///
/// 1項目ずつ組み替えると、番号リストの2項目が `1. 一番⏎⏎- 二番` のように空行で離れた
/// 2つの一覧になるため（総当たりで見つかった）。利用者が空行で分けていた一覧は、まとめない。
function joinLists(items) {
    const lists = [...new Set(items.map((li) => li.parentElement).filter(Boolean))];
    for (const list of lists) {
        if (!list.isConnected) continue;
        let next = list.nextElementSibling;
        while (next && next.tagName === list.tagName && [...next.children].some((li) => items.includes(li))) {
            list.append(...next.children);
            next.remove();
            next = list.nextElementSibling;
        }
    }
}

/// `a` の先頭から `b` の末尾までを選択する。続けて同じボタンを押下したときに、同じ行が対象になるようにするため。
function pickRange(a, b) {
    if (!a || !b || !a.isConnected || !b.isConnected) return;
    const r = document.createRange();
    r.selectNodeContents(a);
    r.setEnd(b, b.childNodes.length);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 複数の行を、まとめて同じ種類にする（依頼 775）。**`execCommand` を使わず、DOM を直接組み替える。**
///
/// `execCommand` を複数のブロックにまたがる選択範囲に使うと、ブロックの組み合わせによって一部の
/// ブロックにしか適用されず、段落が2つから1つにつながるため（総当たりで見つかった。すべてを選択して見出しを
/// 押下すると「- ふたつ」だけが一覧に残り、2つの段落が1つになっていた）。1行ずつ同じ処理を適用する。
function linesAs(box, what, lines) {
    if (what === 'ul' || what === 'ol') {
        const tag = what.toUpperCase();
        if (lines.every((l) => l.tagName === 'LI' && l.parentElement.tagName === tag)) {
            const ps = lines.map((li) => unlist(li));
            pickRange(ps[0], ps[ps.length - 1]);
            return true;
        }
        const items = lines.map((l) => {
            if (l.tagName !== 'LI') return toItem(l, tag);
            if (l.parentElement.tagName !== tag) switchItem(l, tag);
            return l;
        });
        joinLists(items);
        pickRange(items[0], items[items.length - 1]);
        return true;
    }
    if (what === 'blockquote') {
        // 引用・注記の中の行はそのままにし、それ以外の行を段落にしてから引用にする。
        // 隣り合うブロックは1つの引用にまとめる（段落ごとに引用の記号が付く）。
        const blocks = [];
        for (const l of lines) {
            const q = l.closest('blockquote, .alert');
            if (q && box.contains(q)) continue;
            blocks.push(l.tagName === 'LI' ? unlist(l) : (/^H[1-6]$/.test(l.tagName) ? toPara(l) : l));
        }
        let group = [];
        const flush = () => {
            if (!group.length) return;
            const q = document.createElement('blockquote');
            group[0].before(q);
            q.append(...group);
            group = [];
        };
        for (const b of blocks) {
            if (group.length && group[group.length - 1].nextElementSibling !== b) flush();
            group.push(b);
        }
        flush();
        if (blocks.length) pickRange(blocks[0], blocks[blocks.length - 1]);
        return true;
    }
    const out = lines.map((l) => {
        const p = l.tagName === 'LI' ? unlist(l) : l;
        if (what === 'p') return /^H[1-6]$/.test(p.tagName) ? toPara(p) : p;
        dropPad(p);
        const h = document.createElement(what);
        h.append(...p.childNodes);
        if (!h.childNodes.length) h.append(document.createElement('br'));
        keepMark(p, h);
        p.replaceWith(h);
        return h;
    });
    pickRange(out[0], out[out.length - 1]);
    return true;
}

/// ブロックの種類を変える（見出し・箇条書き・番号付きリスト・引用）。**デスクトップ版と iPhone 版で同じ関数を使う。**
///
/// 決まり（`PAPER.ja.md` 6章の丙）はすべてここに実装する:
///   - 同じボタンで、付ける操作と外す操作をする（中で押したら外れる）
///   - 1行は、見出しか項目のどちらか一つ（箇条書きの記号を付ける前に見出しを段落に戻し、
///     見出しにする前に箇条書きの記号を外す）
///   - **表のセルの中では、一覧にしない。** Markdown の表のセルに一覧は
///     書けず、`insertOrderedList` はセルの文字を消すため。
///     その場合は何もせずに `false` を返す
///   - 注記の中で「引用」を押下すると、注記を外して普通の段落にする（依頼 771）
///   - 複数の行を選択した場合は、選択したすべての行に同じ処理を適用する（依頼 775）
function blockAs(box, what) {
    // **コードブロックと表はそのままにし、段落だけに書式を適用する**（依頼 674・775・本人が決めた）。
    //
    // `execCommand` は選択範囲全体を組み替えるので、コードブロックをまたいで選択すると
    // **中のコードが行内コードに変わり、空のコードブロックが残る**ため。引用では、
    // コードブロックの前後の段落が消える（総当たりの決めごと 丙。範囲を選択して削除する
    // 場合を除き、編集できないブロックは変わらないという決まり）。太字や斜体と同じく、コードブロックを変更せずに処理する。
    //
    // コードブロックと表の位置で区切って、前後のブロックに**それぞれ適用する**。
    const runs = aroundFences(box);
    if (runs) {
        let did = false;
        for (const run of runs) {
            pickBlocks(run);
            if (blockAs(box, what)) did = true;
        }
        // コードブロックだけを選択している場合は、何も起きない動作が正しい（操作を拒否したわけではない）。
        return runs.length ? did : true;
    }
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    const cell = n && n.closest ? n.closest('td, th') : null;
    if (cell && box.contains(cell)) return false;
    const cmd = (name, arg) => {
        try { document.execCommand(name, false, arg); } catch { /* 試験用の簡易な DOM には execCommand が無いため */ }
    };
    // **外す場合は、行を分けない。** 引用の中の段落で「引用」を押下すると、その段落が全体ごと外れる（丙）。
    if (what === 'ul' || what === 'ol') {
        if (inside(box, what.toUpperCase())) { unwrapList(box); return true; }
    }
    if (what === 'blockquote') {
        if (inside(box, 'blockquote')) { unwrapBlock(box, 'blockquote'); return true; }
        if (inside(box, '.alert')) { unwrapBlock(box, '.alert'); return true; }
    }
    const raw = pickedLines(box).filter((l) => !l.closest('td, th, pre'));
    // 引用にする場合は、行を分けない。引用の中の行はそのまま残すので、分ける必要が無いため。
    const lines = what === 'blockquote' ? raw : targets(box);
    if (!lines.length) return true;
    // **複数の行と、`<br>` で分けた行は、DOM を直接組み替える**（依頼 775・776）。1行だけの場合は従来どおり
    // `execCommand` を使う。隣の一覧に続ける動作（段落の下に一覧があれば、その一覧の続きになる）は、
    // `execCommand` の動作で、総当たりで確認済みのため。
    if (lines.length > 1 || lines.split || raw.length > 1) return linesAs(box, what, lines);
    // 1行だけの選択範囲は、その行の中だけにする。注記のラベルまで選択していると、`execCommand` がラベルの段落まで変えるため。
    if (sel && sel.rangeCount && !sel.isCollapsed) {
        const r = document.createRange();
        r.selectNodeContents(lines[0]);
        sel.removeAllRanges();
        sel.addRange(r);
    }
    if (what === 'ul' || what === 'ol') {
        // 別の種類の一覧の項目なら、**その1行だけ種類を変える**（本人が決めた）。
        const items = pickedLines(box).filter((l) => l.tagName === 'LI');
        if (items.length) {
            for (const li of items) switchItem(li, what.toUpperCase());
            return true;
        }
        flattenHeads(box);
        cmd(what === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
        tidyLists(box);
        // インデントを外す。項目にはインデントを付けないため（本人が決めた・総当たりの決めごと 9）。
        for (const li of pickedLines(box).filter((l) => l.tagName === 'LI')) dropPad(li);
        return true;
    }
    if (what === 'blockquote') {
        // 項目の行は、段落にしてから引用にする（一覧はその位置で分かれる・本人が決めた）。
        lineToPara(box);
        cmd('formatBlock', 'blockquote');
        return true;
    }
    if (/^h[1-6]$/.test(what) || what === 'p') {
        lineToPara(box);
        // 見出しにはインデントを付けないため、項目と同じく外す（総当たりの決めごと 9 と同じ理由）。
        if (what !== 'p') {
            for (const l of pickedLines(box)) dropPad(l);
        }
        cmd('formatBlock', what);
        return true;
    }
    cmd('formatBlock', what);
    return true;
}

/// いま見出しにしている深さを返す（見出しでなければ `0`）。**caret のある行で判定する。**
///
/// ブロックで判定すると、引用の中の見出し（`> # 見出し`）では引用のブロックを見るので、何回押下しても
/// `#` から深くならないため（依頼 776）。
function headNow(box) {
    const line = pickedLines(box).find((l) => !l.closest('td, th, pre'));
    return line && /^H[1-6]$/.test(line.tagName) ? Number(line.tagName[1]) : 0;
}

/// 「見出し」を押下するたびに見出しのレベルを1つ深くする。編集画面と同じ動作である（`#` → `##` → `###` → 無し）。
function readHeading() {
    const now = headNow(el('read'));
    readBlockAs(now >= 3 ? 'p' : 'h' + (now + 1));
}

// 選択して削除する

/// 選択範囲を削除するとき、表を壊さないように処理する。処理した場合は `true` を返す。
///
/// **セルの数を変える操作は、表の編集機能だけで行う。** `blockToMd` は行ごとにセルを
/// 数えて書くので、**列の数が行ごとに違う表は GFM で崩れる**ため。`contenteditable`
/// の初期動作は、セルをまたぐ選択範囲を削除するときに、セルや行そのものを削除したりつなげたり
/// する。そのため表計算アプリの Delete と同じく、**セルの内容を空にして、セルは残す。**
///
/// **表の外から中へまたがる選択範囲では、表の外は削除し、表の中は選択したセルを空にする**
/// （依頼 770・本人が決めた）。Backspace・Delete・文字の入力・Enter のどれで削除しても、
/// 同じ結果にするため。表の形（行と列の数）は変えない。
function checkCut(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    const r = sel.getRangeAt(0);
    const from = cellOf(r.startContainer, box);
    const to = cellOf(r.endContainer, box);
    if (!from && !to) return false;                 // 表に関係しない選択範囲
    if (!from || !to || from.closest('table') !== to.closest('table')) return cutAcross(box, r, from, to);
    if (from === to) return false;                  // 1つのセルの中は、初期動作のまま
    // セルをまたいでいるので、セルの内容だけを空にする。
    const cells = [...from.closest('table').querySelectorAll('th, td')];
    const a = cells.indexOf(from);
    const b = cells.indexOf(to);
    for (const c of cells.slice(Math.min(a, b), Math.max(a, b) + 1)) c.textContent = '';
    landBackIn(from, 0);
    return true;
}

/// 選択範囲が、1つの表の2つ以上のセルにまたがっているかを返す。
function cellSpan(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    const r = sel.getRangeAt(0);
    const from = cellOf(r.startContainer, box);
    const to = cellOf(r.endContainer, box);
    return !!from && !!to && from !== to && from.closest('table') === to.closest('table');
}

/// 表の内外にまたがる選択範囲を削除する（依頼 770）。**表の外の部分は削除し、表の中の部分はセルを空にする。**
///
/// 始まりが表の中なら、そのセルから表の最後のセルまでを空にする。終わりが表の中なら、表の最初のセルから
/// そのセルまでを空にする。表そのものは残すので、表の形は変わらない。caret は選択範囲の始まりに置く。
function cutAcross(box, r, from, to) {
    const tableOf = (cell) => {
        let t = cell.closest('table');
        while (t.parentElement && t.parentElement !== box && t.parentElement.children.length === 1) t = t.parentElement;
        return t;
    };
    const out = document.createRange();
    out.setStart(r.startContainer, r.startOffset);
    out.setEnd(r.endContainer, r.endOffset);
    if (from) {
        const cells = [...from.closest('table').querySelectorAll('th, td')];
        for (const c of cells.slice(cells.indexOf(from))) c.textContent = '';
        out.setStartAfter(tableOf(from));
    }
    if (to) {
        const cells = [...to.closest('table').querySelectorAll('th, td')];
        for (const c of cells.slice(0, cells.indexOf(to) + 1)) c.textContent = '';
        out.setEndBefore(tableOf(to));
    }
    // caret は、始まりが表の中ならそのセルに置き、表の外なら削除した位置に置く（`cutLines` が置く）。
    if (!out.collapsed) cutLines(box, out);
    if (from) landBackIn(from, 0);
    return true;
}

/// 段落の先頭で `#`〜`######` か `- [ ]` のあとに空白を入力したら、その場で見出しとチェック項目の形にする
/// （PAPER.ja.md 六章の己・依頼 805）。形にした場合は `true` を返す。
///
/// 対象はこの2つだけとする。`- ` や `**` も形にすると、`2*3` のように記号を文字として書く人の入力が変わるため。
/// 見出しとチェック項目は、書式のボタンと同じ関数（`blockAs`・`checkLine`）で作る。
function shapeNow(box, ch) {
    if (ch !== ' ') return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const n = sel.anchorNode;
    const at = n && n.nodeType === 3 ? n.parentElement : n;
    const p = at && at.closest ? at.closest('p') : null;
    if (!p || p.parentElement !== box) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.setStart(p, 0);
    const mark = r.toString();
    const head = /^#{1,6}$/.test(mark) ? mark.length : 0;
    if (!head && mark !== '- [ ]') return false;
    r.deleteContents();
    if (!p.textContent.length && !p.querySelector('br')) p.append(document.createElement('br'));
    const c = document.createRange();
    c.setStart(p, 0);
    c.collapse(true);
    sel.removeAllRanges();
    sel.addRange(c);
    if (head) blockAs(box, 'h' + head); else checkLine(box);
    return true;
}

/// caret の位置に文字を入れる。**入れ子の一覧だけを持つ空の項目では、文字を自分で項目に入れる。**
///
/// その位置で `execCommand('insertText')` を実行すると、ブラウザが caret を入れ子の項目の先頭へ移し、
/// 文字が入れ子の項目に入るため。選択した範囲を削除して項目が空になった場合に、この位置になる（`cutLines`）。
function typeIn(text) {
    const sel = getSelection();
    const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    const node = r && r.collapsed ? r.startContainer : null;
    const li = node ? (node.nodeType === 3 ? node.parentElement : node).closest('li') : null;
    const subs = li ? [...li.children].filter((n) => ['UL', 'OL'].includes(n.tagName)) : [];
    const own = li ? [...li.childNodes].filter((n) => !subs.includes(n)) : [];
    // HTML の整形で入った改行だけの文字ノードは、文字として数えない。
    if (subs.length && !own.some((n) => n.textContent.replace(/\n/g, '').length) && !subs.some((l) => l.contains(node))) {
        // 空の文字ノードと `<br>` を外し、入れ子の一覧の前に文字を入れる。
        for (const n of own) if (n.nodeType === 3 || n.nodeName === 'BR') n.remove();
        const t = document.createTextNode(text);
        li.insertBefore(t, subs[0]);
        const at = document.createRange();
        at.setStart(t, t.data.length);
        at.collapse(true);
        sel.removeAllRanges();
        sel.addRange(at);
        // `execCommand` と同じく input のイベントを出す。出さないと、絵文字のパネルから入れた場合に
        // 変更が保存の処理に伝わらないため。
        const box = li.closest('[contenteditable="true"]');
        if (box) box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        return;
    }
    document.execCommand('insertText', false, text);
}

/// 範囲を選択した状態で、Backspace・Delete・文字の入力・貼り付け・絵文字・Enter を実行する前に、
/// **選択した範囲を削除する**（依頼 770）。削除した場合は `true` を返し、caret は削除した位置に置く。
///
/// **どの操作でも、同じ削除のしかたにする。** ブラウザの既定の動作に任せると、項目を2つ選択して
/// 文字を入力した場合だけ空の項目が1つ残り、Enter では選択した文字が削除されずに見出しの記号だけが外れ、
/// 表のセルを選択して入力すると表の行が1行消えた（総当たりで見つかった）。
/// 1つの行の中の選択範囲は、ブラウザの既定の動作に任せる（`false` を返す）。
function cutSpan(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    if (checkCut(box)) return true;
    const r = sel.getRangeAt(0).cloneRange();
    const a = lineFor(box, r.startContainer, r.startOffset, false);
    const b = lineFor(box, r.endContainer, r.endOffset, true);
    // 両端が同じ行にある場合（行の無い場所、たとえば1つのセルの中も含む）は、ブラウザの既定の動作に任せる。
    if (a === b) return false;
    if (a && r.startContainer === box) r.setStart(a, 0);
    if (b && r.endContainer === box) r.setEnd(b, b.childNodes.length);
    cutLines(box, r);
    return true;
}

/// 範囲の端がある行（項目・段落・見出し・コードブロック）を返す。端がコンテナそのものにある場合
/// （すべてを選択した場合）は、その位置の最初か最後の行を返す。
function lineFor(box, node, offset, end) {
    const pick = 'li, p:not(.alert-h), h1, h2, h3, h4, h5, h6, pre';
    if (node === box) {
        // ブロックとブロックのあいだの改行の文字と、行を持たないブロック（図など）は飛ばす。
        const kids = [...box.childNodes];
        const order = end ? kids.slice(0, offset).reverse() : kids.slice(offset);
        for (const kid of order) {
            if (kid.nodeType !== 1) continue;
            const all = kid.matches(pick) ? [kid] : [...kid.querySelectorAll(pick)];
            if (all.length) return end ? all[all.length - 1] : all[0];
        }
        return null;
    }
    let n = node.nodeType === 3 ? node.parentElement : node;
    const line = n && n.closest ? n.closest(pick) : null;
    return line && box.contains(line) && line !== box ? line : null;
}

/// 範囲 `r` を削除し、**最後の行の残りを最初の行につなげる**。最初の行の種類を残す（見出しから
/// 選択すれば見出しになる）。最後の行が入れ子の一覧を持つ場合は、入れ子を残す（最初の行が項目なら
/// その項目の入れ子にし、そうでなければ同じ一覧に並べる）。範囲に含まれるブロックは、編集できない
/// ブロックも削除する（基本方針 2）。
function cutLines(box, r) {
    const a = lineFor(box, r.startContainer, r.startOffset, false);
    const b = lineFor(box, r.endContainer, r.endOffset, true);
    // caret を戻す位置として、最初の行の中で残る文字の数を控える。削除したあとの範囲は、
    // 最初の行の外（ブロックとブロックのあいだ）に移ることがあるため。
    let keep = -1;
    if (a && a.contains(r.startContainer)) {
        const head = document.createRange();
        head.selectNodeContents(a);
        head.setEnd(r.startContainer, r.startOffset);
        keep = head.toString().length;
    }
    r.deleteContents();
    // **コードブロックの行は、つなげない。** コードブロックに入れた文字は `<code>` の外に入り、
    // `blockToMd` は `<code>` の中しか読まないため、画面には表示されているのに保存されない。
    const pre = (n) => n && n.tagName === 'PRE';
    if (a && b && a !== b && !pre(a) && !pre(b) && a.isConnected && b.isConnected && !a.contains(b) && !b.contains(a)) {
        const sub = (n) => n.nodeType === 1 && ['UL', 'OL'].includes(n.tagName);
        const own = [...b.childNodes].filter((n) => !sub(n) && !(n.classList && n.classList.contains('box')));
        const nested = [...b.childNodes].filter(sub);
        const before = a.tagName === 'LI' ? [...a.children].find(sub) || null : null;
        // 空の行に置いた `<br>` は、文字をつなげる前に外す。残すと、つなげた文字の前で改行されるため。
        if (own.some((n) => n.textContent.length)) {
            for (const x of [...a.childNodes]) if (x.nodeName === 'BR' && !x.nextSibling) x.remove();
        }
        for (const n of own) {
            if (n.nodeName === 'BR' && !n.nextSibling && a.textContent.length) continue;
            a.insertBefore(n, before);
        }
        let up = b.parentElement;
        if (nested.length && a.tagName === 'LI') {
            for (const l of nested) a.append(l);
            b.remove();
        } else if (nested.length && b.tagName === 'LI') {
            b.replaceWith(...nested.flatMap((l) => [...l.children]));
        } else {
            b.remove();
        }
        // 中身が無くなった入れ物（一覧・引用・注記）を削除する。
        while (up && up !== box && up.isConnected
            && ![...up.children].some((c) => !c.classList.contains('alert-h'))) {
            const next = up.parentElement;
            up.remove();
            up = next;
        }
    }
    if (a && a.isConnected && !a.textContent && !a.querySelector('br')) a.append(document.createElement('br'));
    // **最初の行が入れ子の一覧だけを持つ空の項目になった場合は、入れ子の前に caret を置く。**
    // `landBackIn` は入れ子の文字まで数えるため、入れ子の項目の先頭に caret が置かれ、
    // 続けて入力した文字が入れ子の項目に入るため。
    const subs = a && a.isConnected && a.tagName === 'LI'
        ? [...a.children].filter((n) => ['UL', 'OL'].includes(n.tagName)) : [];
    if (subs.length && ![...a.childNodes].some((n) => !subs.includes(n) && n.textContent.replace(/\n/g, '').length)) {
        let br = [...a.childNodes].find((n) => n.nodeName === 'BR');
        if (!br) {
            br = document.createElement('br');
            a.insertBefore(br, subs[0]);
        }
        const at = document.createRange();
        at.setStartBefore(br);
        at.collapse(true);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(at);
        return;
    }
    if (a && a.isConnected && keep >= 0) {
        landBackIn(a, keep);
        return;
    }
    const sel = getSelection();
    const at = document.createRange();
    at.setStart(r.startContainer, r.startOffset);
    at.collapse(true);
    sel.removeAllRanges();
    sel.addRange(at);
}

/// そのノードが入っている表のセルを返す（コンテナの中にあるセルだけ）。
function cellOf(node, box) {
    let n = node && node.nodeType === 3 ? node.parentElement : node;
    const cell = n && n.closest ? n.closest('td, th') : null;
    return cell && box.contains(cell) ? cell : null;
}

// 行頭の Backspace

/// **行頭の Backspace は、その行の記号を1つ外す。**
///
/// `PAPER.ja.md` 6章の基本方針 1 のとおり、画面の上の1回のキー入力は、文字の上の1つの記号に
/// 対応させる。初期動作に任せると、途中の項目は**前の項目とつながる**ため（チェックボックスが1つ
/// 何も通知されずに消え、2つの「やること」が1行になる）。どの位置の項目でも
/// 同じ結果にならないと、利用者はキーを押すたびに結果を確認することになる。
///
/// 外す記号が無くなったら、Backspace は文字を削除するキーに戻る（`false` を返す）。
/// 処理した場合は `true` を返す。
function checkBack(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;   // 範囲を選択している場合は、選択範囲の削除として別に処理する
    const line = lineAt(box);
    if (!line || !atHead(line)) return false;

    // **編集できないブロックの隣では、何も起きない。** caret を置けない要素が
    // 1回のキー入力で消えるのは事故であるため（基本方針 2）。削除する方法は、押下したときに表示される吹き出しである。
    //
    // **コードブロックの隣でも、何も起きない**（依頼 674）。依頼 644 でコードブロックを
    // 編集できるようにしたため、`richBlock` はコードブロックに false を返す。
    // `richBlock` だけで判定すると、**コードブロックの下の段落の行頭で押したときに、初期動作の
    // Backspace が段落をコードブロックの中へ取り込む。** 取り込まれる先は `</code>` の
    // 外で、`blockToMd` の `PRE` は `<code>` の中しか読まないため、
    // **画面には表示されているのに、保存すると消える**。
    // 行末の `Delete`（`checkDel`）も「次が通常の段落でなければ何もしない」で
    // コードブロックを避けており、同じ扱いにする。
    const before = line.previousElementSibling;
    // **表のすぐ下の行頭では、caret を表の最後のセルの末尾へ移す**（依頼 746・
    // 本人が決めた）。初期動作に任せると、段落が最後のセルに取り込まれるため
    // （文字は消えないが、段落が表の一部になる）。段落は移動しない。
    const table = before && (before.tagName === 'TABLE' ? before
        : before.children.length === 1 && before.firstElementChild.tagName === 'TABLE' ? before.firstElementChild : null);
    if (table) {
        const cells = table.querySelectorAll('td, th');
        const last = cells[cells.length - 1];
        if (last) {
            const r = document.createRange();
            r.selectNodeContents(last);
            r.collapse(false);
            sel.removeAllRanges();
            sel.addRange(r);
        }
        return true;
    }
    if (before && (richBlock(before) || before.tagName === 'PRE')) return true;

    // **インデントには、何もしない。** `　` は通常の文字なので、caret がその
    // 後ろにあれば初期動作の Backspace が1つ削除する（基本方針 1 のとおりに動く）。
    // ここでインデントを外すと、`　` の**前**で Backspace を押した利用者のキー入力で、
    // インデントだけが消えるため。押した位置と結果が一致しなくなる。

    // 見出しは段落になる。**前の段落にはつなげない。** 見出しを前の段落の
    // 文字につなげたい利用者は、ほとんどいないため。
    if (/^H[1-6]$/.test(line.tagName)) return asPara(line);

    if (line.tagName === 'LI') {
        // 入れ子の項目なら、1段浅くする（Tab と対の動作にする）。
        if (line.parentElement?.parentElement?.tagName === 'LI') return outdent(line);
        return unlist(line);
    }

    // 引用・注記では、**最初の行の行頭だけ**ブロックから出る。途中の行は前の行とつながる
    // （初期動作のまま）。引用の中の行は行ごとの記号を持っていない（`>` はブロックの
    // 記号で、行の記号ではない）ので、2行目には外す記号が表示されていないため。
    const quote = line.closest('blockquote, .alert');
    if (quote && box.contains(quote)) {
        const head = [...quote.children].find((x) => !x.classList.contains('alert-h'));
        if (head === line) return unquote(quote, line);
    }
    return false;
}

/// **行末の Delete は、次の行が通常の段落のときだけ、次の行をつなげる。**
///
/// 行頭の Backspace は「この行の記号を1つ外す」（チェックボックスが何も通知されずに消えないようにするため）。
/// それと対になるように、行末の Delete は**次の行の記号を消さない。** 初期動作に任せると
/// `- [ ] やること⏎- [x] やった` が `- [ ] やることやった` になり（チェックボックスが
/// 1つ消える）、表の最後のセルは下の段落を取り込み、コードブロックは全体ごと消えて下の
/// 段落とつながるため（本人が決めた「次が記号付きの
/// 行なら、何も起きない」）。段落と段落は、従来どおりつながる。
/// 処理した場合は `true` を返す（何もしない）。
function checkDel(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const line = lineAt(box);
    if (!line) return false;
    // **項目の「終わり」は、入れ子の手前とする。** 入れ子を持つ項目は `textContent`
    // に子の文字まで含むので、`atTail` では終わりと判定されず、初期動作の Delete が
    // 入れ子の1つ目を親に取り込むため（`- ふたつ入れ子`）。
    if (!(line.tagName === 'LI' ? atOwnTail(line) : atTail(line))) return false;
    // セルの終わりでは、表の外の段落を取り込まない。
    const cell = line.closest('td, th');
    if (cell && box.contains(cell)) return true;
    // 項目の終わりでは、次の項目（入れ子も含む）の記号を消さない。
    if (line.tagName === 'LI') return true;
    // 引用・注記の中の段落は、同じブロックの中の次の段落とはつながる。ブロックの終わりでは止める。
    let here = line;
    while (here.parentElement && here.parentElement !== box) here = here.parentElement;
    if (here !== line) {
        const next = line.nextElementSibling;
        return !(next && next.tagName === 'P');
    }
    const next = here.nextElementSibling;
    if (!next) return false;                            // ノートの末尾では初期動作に任せる（何も起きない）
    return next.tagName !== 'P';                        // 次が通常の段落でなければ、何もしない
}

/// 見出しを段落にする（文字はそのまま）。
function asPara(line) {
    landBackIn(toPara(line), 0);
    return true;
}

/// 見出しを段落に置き換えて、その段落を返す。
function toPara(line) {
    const p = document.createElement('p');
    p.append(...line.childNodes);
    keepMark(line, p);
    line.replaceWith(p);
    return p;
}

/// 項目の記号を外して、段落にする。**一覧はその位置で分かれ、下の項目は残る。**
function unlist(li) {
    let list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName)) return false;
    // **入れ子の項目は、いちばん外側まで出してから段落にする。** 親の項目の
    // 中に段落は置けないため。置くと、文字に戻すときに親の文字につながる
    // （`- ふたつ入れ子`）。
    for (let n = 0; n < 8 && list.parentElement && list.parentElement.tagName === 'LI'; n += 1) {
        outdent(li);
        list = li.parentElement;
    }
    const p = document.createElement('p');
    // **入れ子の一覧は段落へ移さず、一覧に残す。** 段落の中に一覧を入れると、文字に
    // 戻す処理が読み飛ばし、**入れ子が全体ごと消える**ため
    // （一覧の途中の行頭で Backspace を押すと、その下の入れ子が消える）。
    // 入れ子の項目は、下に残る項目の先頭に並べる。
    const nested = [];
    // チェックボックスも一緒に外す。記号を外す操作には、チェックボックスを外すことも含まれるため。
    for (const x of [...li.childNodes]) {
        if (x.nodeType === 1 && x.classList?.contains('box')) continue;
        if (x.nodeType === 1 && ['UL', 'OL'].includes(x.tagName)) { nested.push(...x.children); continue; }
        p.append(x);
    }
    if (!p.childNodes.length) p.append(document.createElement('br'));
    const rest = [...nested];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    list.after(p);
    if (rest.length) {
        const more = document.createElement(list.tagName);
        more.append(...rest);
        p.after(more);
    }
    li.remove();
    if (!list.children.length) list.remove();
    landBackIn(p, 0);
    // 作った段落を返す。呼び出した側が、続けてその段落を見出しや引用にするため（`linesAs`）。
    return p;
}

/// 引用・注記の最初の行を、ブロックから出す。**ブロックに何も残らなければ、ブロックごと削除する**
/// （注記なら種類の見出しも削除する）。
function unquote(quote, line) {
    const p = document.createElement('p');
    // **ブロックから出すのは1行だけとする。** 段落の中の改行は `<br>` なので、2行の引用は
    // 1つの段落になっている。段落全体を出すと、1回のキー入力で2行分の `>` が
    // 外れるため（基本方針 1 は「1回のキー入力は1つの記号」）。最初の `<br>` で分ける。
    const at = [...line.childNodes].findIndex((x) => x.nodeName === 'BR');
    if (at >= 0) {
        p.append(...[...line.childNodes].slice(0, at));
        line.childNodes[0].remove();            // 分けた位置の `<br>` を削除する
    } else {
        p.append(...line.childNodes);
        line.remove();
    }
    if (!p.childNodes.length) p.append(document.createElement('br'));
    quote.before(p);
    const left = [...quote.children].filter((x) => !x.classList.contains('alert-h'));
    if (!left.length || !quote.textContent.trim()) quote.remove();
    landBackIn(p, 0);
    return true;
}

/// caret が書式の終わりにある場合は、caret を書式の外へ移動する。
///
/// **選択した文字に書式を付けたあと、続けて入力した文字まで太字にならないようにする。**
/// `execCommand` は caret を `<b>` の中に残すので、そこから入力すると `<b>` の中に入るため。
/// 書式を付けたのは**選択した文字**であって、これから入力する文字ではない。caret が書式の
/// 終わりにあるときだけ外へ出す（途中にある場合は、その位置は書式の中の文字であるため）。
const DRESS = 'b, strong, i, em, s, strike, del, code';

function outOfDress() {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const node = sel.anchorNode;
    const from = node && node.nodeType === 3 ? node.parentElement : node;
    if (!from || !from.closest) return false;
    let dress = from.closest(DRESS);
    if (!dress) return false;
    // いちばん外側の書式まで親をたどる（`**_こう_**` は書式が二重になるため）。
    for (let up = dress.parentElement; up && up.matches && up.matches(DRESS); up = up.parentElement) {
        dress = up;
    }
    // caret から書式の終わりまでに文字が残っている場合は、caret は書式の途中にある。
    const tail = document.createRange();
    tail.selectNodeContents(dress);
    tail.setStart(node, sel.anchorOffset);
    if (tail.toString().length) return false;

    const out = document.createRange();
    out.setStartAfter(dress);
    out.collapse(true);
    sel.removeAllRanges();
    sel.addRange(out);
    // **caret を移動するだけでは足りない。** ブラウザは「次に入力する文字の書式」
    // を別に保持していて（typing style）、書式の隣で入力した文字をその書式の中へ
    // 入れるため。caret を外に出しても、文字は書式の中に入る。そのため、保持している書式も解除する。
    // **古い API なので、使えない環境もある**（試験用の簡易な DOM など）。
    // 保持している書式を解除できなくても、caret は既に書式の外にある。
    try {
        for (const k of ['bold', 'italic', 'strikeThrough']) {
            if (document.queryCommandState(k)) document.execCommand(k, false, null);
        }
    } catch { /* 解除できなくても、caret が書式の外にあることは変わらない */ }
    return true;
}

/// チェックボックス（押下できるボタン）を、項目の先頭に置く。`checkEnter` で作るものと同じ形にする。
function putBox(li) {
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'box';
    box.setAttribute('aria-pressed', 'false');
    box.contentEditable = 'false';
    li.classList.add('task');
    li.prepend(box);
    return box;
}

/// 空の注記・引用に、**入力できる1行**を置く。
///
/// core は内容の無い注記を種類の見出しだけで組み立てる（`<div class="alert"><p class="alert-h">`）。
/// そのままでは caret を置く場所が無く、表示画面から追加した注記に**何も入力できない**ため
/// （本人が決めた「打てる空の行を中に置く」）。
/// 空のままなら文字に戻すときに削除される（`blockToMd` は内容が空なら種類の行だけを書く）。
function fillAlerts(box) {
    for (const wrap of box.querySelectorAll(':scope > .alert, :scope > blockquote')) {
        if (wrap.querySelector(':scope > p:not(.alert-h), :scope > ul, :scope > ol, :scope > table, :scope > pre, :scope > blockquote, :scope > h1, :scope > h2, :scope > h3')) continue;
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        wrap.append(p);
    }
}

/// **チェックボックスは、caret のある1行だけに付ける。** 既に付いていれば外す。
///
/// core の `mark` にブロック全体を渡すと、4つの項目が
/// 一度にチェックボックスになり、引用は引用ごと外れ、見出しは `- [ ] # 見出し` になるため
/// （本人が決めた「caret の一行だけ。点・番号・
/// 引用・見出し・インデントは外してセルに」）。表のセルでは何もしない（`false` を返す）。
///
/// **範囲を選択している場合は、選択したすべての行を対象にする**（依頼 775・本人が決めた）。
/// 箇条書き・番号リストのボタンと同じ結果にするため。表のセルとコードブロックの中の行は対象にしない。
/// すべての行にチェックボックスが付いていれば、すべて外す。
/// **引用の中の2行目で押下した場合は、2行目だけを外へ出す**（依頼 776）。段落ごと出すと、
/// 押下していない1行目がチェック項目になるため（`targets`）。
function checkLine(box) {
    const raw = pickedLines(box).filter((l) => !l.closest('td, th, pre'));
    if (!raw.length) return false;
    if (raw.every((l) => l.tagName === 'LI' && l.querySelector(':scope > .box'))) {
        for (const li of raw) {
            li.querySelector(':scope > .box').remove();
            li.classList.remove('task');
        }
        return true;
    }
    const sel = getSelection();
    const one = raw.length === 1 && raw[0].tagName === 'LI' && sel && sel.isCollapsed;
    const at = one ? caretIn(raw[0]) : 0;
    const items = targets(box).map((line) => {
        if (line.tagName === 'LI') {
            if (!line.querySelector(':scope > .box')) putBox(line);
            return line;
        }
        // 見出しは段落にする。引用・注記の中なら、その1行をブロックの外へ出す。
        const p = /^H[1-6]$/.test(line.tagName) ? toPara(line) : line;
        const wrap = p.closest('blockquote, .alert');
        if (wrap && box.contains(wrap)) {
            let top = p;
            while (top.parentElement && top.parentElement !== wrap) top = top.parentElement;
            outOf(wrap, top);
        }
        // インデントを外す（項目にはインデントを付けないため）。
        dropPad(p);
        const li = document.createElement('li');
        li.append(...p.childNodes);
        if (!li.childNodes.length) li.append(document.createElement('br'));
        const ul = document.createElement('ul');
        keepMark(p, ul);
        ul.append(li);
        p.replaceWith(ul);
        putBox(li);
        return li;
    });
    if (!items.length) return false;
    joinLists(items);
    if (one) landBackIn(raw[0], at);
    else if (items.length === 1) landBackIn(items[0], items[0].textContent.length);
    else pickRange(items[0], items[items.length - 1]);
    return true;
}

/// 項目の種類を変える（箇条書き ⇄ 番号付きリスト）。**変えるのはその1行だけで、一覧はその位置で分かれる。**
///
/// 初期動作の `insertOrderedList` を箇条書きの項目に適用すると、空の項目が増え、
/// 押下した位置で結果が変わり、チェックボックスの行ではチェックボックスだけが外に出るため
/// （本人が決めた「その一行だけ種類を替える」）。チェックボックスは一緒に移す
/// （`1. [ ] やること` は Markdown で書ける形であるため）。
function switchItem(li, tag) {
    const list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName) || list.tagName === tag) return false;
    const at = caretIn(li);
    const rest = [];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    const mine = document.createElement(tag);
    list.after(mine);
    mine.append(li);
    // 保持している記号（`- `・`2. `）は元の種類のものなので削除する。保持したままだと、元の記号のまま書き出されるため。
    if (li.dataset) delete li.dataset.mark;
    if (rest.length) {
        const more = document.createElement(list.tagName);
        more.append(...rest);
        mine.after(more);
    }
    if (!list.children.length) list.remove();
    landBackIn(li, at);
    return true;
}

/// 貼り付けられた文字を、項目の中へ入れる。**改行ごとに項目を増やす。**
///
/// 項目の中に見出しや一覧をそのまま貼り付けると、見出しの文字が項目の文字に混ざり、一覧は
/// 入れ子になるため（本人が決めた「項目には文字だけ、
/// 改行ごとに項目を増やす」）。
function pasteLines(box, lines) {
    const line = lineAt(box);
    if (!line || line.tagName !== 'LI') return false;
    const rows = lines.filter((t, i) => i === 0 || t.trim());
    // 記録しない: 試験用の簡易な DOM には execCommand が無く、その場合は文字を入れずに続けるため。
    try { typeIn(rows[0] || ''); } catch { /* 上の行のとおり */ }
    let at = line;
    const task = !!line.querySelector(':scope > .box');
    for (const t of rows.slice(1)) {
        const li = document.createElement('li');
        if (task) putBox(li);
        li.append(document.createTextNode(t));
        at.after(li);
        at = li;
    }
    if (at !== line) landBackIn(at, at.textContent.length);
    return true;
}

/// 太字にする範囲を返す（依頼 777）。**見出しを対象から外し、選択した文字の端は変えない。**
///
/// 見出しから段落まで選択した場合は、見出しを外した範囲に選択し直す。そのとき段落の端まで広げると、
/// 選択していない文字まで太字になるため（斜体と取り消し線は、選択した文字だけに付く）。
/// 見出しだけを選択している場合は `null` を返す（何もしない）。
function dressRange(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return null;
    const r0 = sel.getRangeAt(0);
    const lines = pickedLines(box);
    const heads = lines.filter((n) => /^H[1-6]$/.test(n.tagName));
    if (!heads.length) return r0.cloneRange();
    const rest = lines.filter((n) => !heads.includes(n));
    if (!rest.length) return null;
    const first = rest[0];
    const last = rest[rest.length - 1];
    const r = document.createRange();
    if (first.contains(r0.startContainer)) r.setStart(r0.startContainer, r0.startOffset);
    else r.setStart(first, 0);
    if (last.contains(r0.endContainer)) r.setEnd(r0.endContainer, r0.endOffset);
    else r.setEnd(last, last.childNodes.length);
    return r;
}

/// 見出しの途中に、見出しや一覧を含む内容を貼り付ける前に、**caret より後ろの文字を段落に分ける**（依頼 780・本人が決めた）。
///
/// 分けないと、貼り付けた内容の後ろの文字も見出しのまま残る（`# 見` と `# 出し` の2つの見出しになる）。
/// 見出しの途中で Enter を押下した場合（後半は本文になる・乙）と同じ結果にするため。
/// 分けた場合は `true` を返し、caret を見出しの末尾に置く。
function headTail(box) {
    const line = lineAt(box);
    if (!line || !/^H[1-6]$/.test(line.tagName) || atHead(line) || atTail(line)) return false;
    const sel = getSelection();
    const cut = sel.getRangeAt(0).cloneRange();
    cut.setEndAfter(line.lastChild);
    const p = document.createElement('p');
    p.append(cut.extractContents());
    line.after(p);
    const r = document.createRange();
    r.selectNodeContents(line);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
}

/// インデントした段落の途中か末尾で Enter を押下した場合は、**次の段落にも同じインデントを付ける**（依頼 779・786・本人が決めた）。
///
/// 作文は段落ごとにインデントするためである（Word と同じ）。処理した場合は `true` を返す。
/// 末尾で押下した場合は、全角空白だけの段落を作る。文字を入力する前でも、その行は保存される（本人が了承した）。
/// インデントだけの段落で押下した場合は、インデントを外す（乙）。Enter でインデントを終えられるようにするため。
/// 段落の先頭（インデントの位置）では処理しない（`false` を返し、従来どおりの動作にする）。
function padEnter(box) {
    const line = lineAt(box);
    if (!line || line.tagName !== 'P' || line.closest('blockquote, .alert, li, td, th')) return false;
    const pad = /^\u3000+/.exec(line.textContent);
    const sel = getSelection();
    if (!pad || !sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const tail = atTail(line);
    if (tail && pad[0].length === line.textContent.length) {
        line.replaceChildren(document.createElement('br'));
        landAt(line);
        return true;
    }
    if (caretIn(line) <= pad[0].length) return false;
    // 末尾で押下した場合は、何も移さず、インデントだけの段落を作る。caret より後ろを移すと、
    // 末尾のリンクの空の要素が次の段落へ移り、`　[](https://…)` のような文字が保存されるため。
    const cut = sel.getRangeAt(0).cloneRange();
    if (!tail) cut.setEndAfter(line.lastChild);
    const p = document.createElement('p');
    p.append(document.createTextNode(pad[0]), cut.extractContents());
    p.normalize();
    line.after(p);
    landBackIn(p, pad[0].length);
    return true;
}

/// caret を置く。`after` を指定した場合は、そのノードの**すぐ後ろ**へ置く。
function landAt(node, after) {
    const r = document.createRange();
    if (after) r.setStartAfter(after);
    else { r.selectNodeContents(node); }
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// ノートからの相対パスで書かれた画像の、絶対パスを返す。
function absPath(src, dir) {
    return src.startsWith('/') || /^[a-z]:[/\\]/i.test(src) ? src : dir + src;
}

/// 画像を出す。**読めなかったら、開いているアプリに読んでもらう。**
///
/// この画面は crmaine の `<webview>` の中でも動く。crmaine の中では `file://` の
/// 画像を読み込めず、**サンプルのノートの画像だけが表示されない**ため（amber
/// のデスクトップ版では表示されるので、amber だけで確認しても気づけない）。
///
/// `fileBytes` は同梱する側（crmaine）も用意している関数で、読み込んだ内容をそのまま返す。
/// `data:` の URL なら、どの環境でも表示される。**先に `file:` を試すのは、そちらの
/// 処理が軽いため**（表示できるなら、大きな画像を毎回 base64 に変換する理由は無い）。
///
/// **表示画面とコード画面で、この1つの関数を使う。** 別々に書くと、`fileBytes` による読み込みや
/// パスの変換を片方だけに追加してしまい、片方の画面でだけ「この画像は読めません」と表示されるため。
function showPicture(img, at, onFail) {
    img.src = fileURL(at);
    img.addEventListener('error', async () => {
        // `fileBytes` で読み込んだ画像も表示できなかった場合は、ほかに手段が無いので、そのときに onFail で知らせる。
        if (onFail) img.addEventListener('error', onFail, { once: true });
        try {
            const got = await window.amber.fileBytes(at);
            if (got && got.b64) {
                img.src = 'data:image/' + (got.ext || 'png') + ';base64,' + got.b64;
                return;
            }
        } catch { /* 読み込めない場合は、下で onFail を呼ぶ */ }
        if (onFail) onFail();
    }, { once: true });
}

// ほかのアプリやページから貼り付けた HTML を、ノートの文字にする

/// **中身ごと削除するタグ。** 読むための内容ではない要素は、中身も含めて削除する。
const WEB_DROP = 'script,style,noscript,template,svg,canvas,iframe,object,embed,'
    + 'form,input,button,select,textarea,label,nav,header,footer,aside,'
    + 'video,audio,source,track,map,area,dialog,menu';

/// **タグだけを外すタグ。** 内容を囲むだけの要素は、中身を残してタグだけを外す。
///
/// タグを外さない場合、`blockToMd` は既定の処理を使い、`<div>` 1 つの中の段落・見出し・
/// 箇条書きが**すべて一行の文字**になる。既定の処理は中の文字だけを取得するため。
const WEB_PEEL = 'div,section,article,main,header,footer,figure,figcaption,'
    + 'details,summary,center,font,small,mark,ins,abbr,time,cite,q,dfn,'
    + 'picture,tbody,thead,tfoot,colgroup,col,noscript';

/// caret が最後にあった**正確な位置**（ブロックではなく、文字と文字のあいだ）を保持する。
///
/// **`focus()` は caret を連れてこない。** 利用者がパネルやボタンを押下した時点で
/// フォーカスはそちらへ移り、表示画面の選択は解除される。そこで `focus()` だけを
/// 呼んで文字を挿入すると、**文字がノートの先頭に入る**（依頼 461）。そのため、
/// caret が動いたときに位置を記録し、挿入する直前に戻す。
///
/// **デスクトップ版と iPhone 版で共通の処理とする。** 別々に書くと同じ誤りを二か所で直すことになるため、ここに置く。
let caretSpot = null;

/// caret が動いたときに呼ぶ。caret が `box` の中にある場合だけ位置を記録する。
function markCaret(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !box) return;
    let n = sel.getRangeAt(0).startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    if (!n || !box.contains(n)) return;
    caretSpot = sel.getRangeAt(0).cloneRange();
}

/// 記録した位置へ caret を戻す。**戻せたかどうかを返す。**
///
/// 戻せないのは、そのブロックが再描画されて無くなった場合である。その場合の扱い
/// （先頭に入れるか、何もしないか）は、呼び出した側が決める。
function caretBack(box) {
    if (!caretSpot || !box) return false;
    const n = caretSpot.startContainer;
    const holder = n.nodeType === 3 ? n.parentNode : n;
    if (!holder || !box.contains(holder)) return false;
    box.focus();
    const sel = getSelection();
    if (!sel) return false;
    sel.removeAllRanges();
    sel.addRange(caretSpot);
    return true;
}

/// ページのタイトルを返す。**`<title>` から、末尾のサイト名を削除する。**
/// 「段取りの決め方 | example」の `| example` は、ノートのタイトルには不要なため。
function clipTitle(html) {
    const raw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '';
    const t = new DOMParser().parseFromString('<p>' + raw + '</p>', 'text/html')
        .body.textContent.trim();
    return edges(t.split(/\s+[|｜–—-]\s+/)[0] || t).slice(0, 120);
}

/// **不要なタグを削除するだけの関数。** 整形する前と、本文を選ぶ前の両方で使う。
function webDrop(body) {
    for (const n of body.querySelectorAll(WEB_DROP)) n.remove();
    // 隠してある要素は、読む人に見えていないため貼り付けない。
    for (const n of body.querySelectorAll('[hidden],[aria-hidden="true"]')) n.remove();
    return body;
}

/// ページの本文と思われる部分を返す。**`article` タグがあれば、それを本文とする。**
///
/// `article` が無い場合は、文字がいちばん多い要素を本文とする。ナビゲーションも
/// フッターも、文字の量では本文より少ないため。この方法で当たらない場合は、利用者が不要な部分を削除する。
///
/// **この関数には、整形する前の HTML を渡す。** 整形すると `article` も `main` もタグが外れて
/// 無くなるため、整形したあとに探しても見つからない。
/// いちばん確かな手がかりを失わないように、整形の前に本文を選ぶ。
function bestPart(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const body = doc.body;
    if (!body) return '';
    // **本文を選ぶ前に、不要なタグを削除しておく。** 削除しないと、ページの中の長いスクリプトや
    // 隠した要素が、文字の量で本文より多くなるため。
    webDrop(body);
    const named = body.querySelector('article, [role="main"], main');
    if (named && named.textContent.trim().length > 200) return named.outerHTML;
    let best = body;
    let most = body.textContent.trim().length;
    for (const n of body.querySelectorAll('*')) {
        const len = n.textContent.trim().length;
        // **文字の量が 6 割を下回る要素までは下りない。** 下りすぎると、
        // 長い段落を一つだけ採用して前後を捨てることになるため。
        if (len > most * 0.6 && len < most) { best = n; most = len; }
    }
    return best === body ? body.innerHTML : best.outerHTML;
}

/// 貼り付けた HTML を、**amber が扱える形に整形してから**文字にする。
///
/// **文字への変換は `blockToMd` だけで行う**（依頼 421）。画面の内容をファイルへ書き戻す処理と同じ関数を
/// 使う。この関数が行うのは整形だけである。つまり、不要なタグを削除し、囲むだけのタグを
/// 外し、画像とリンクの参照先を**絶対 URL**にする。変換の関数を二つ目として
/// 書かないため、片方だけを直して貼り付けと書き戻しの結果が異なることが起きない。
///
/// `base` はコピー元のページの URL（分かる場合）である。相対 URL のままでは、
/// 貼り付けたノートからは**どこも指していない文字**になるため。
function webToMd(html, base) {
    const body = webClean(html, base);
    if (!body) return '';
    // 整形したあとの、最上位の要素の並びを文字にする。
    const out = [];
    for (const n of [...body.childNodes]) {
        const md = n.nodeType === 3
            ? (edges(n.data) || null)
            : (n.nodeType === 1 ? blockToMd(n) : null);
        if (md !== null && md !== '') out.push(md);
    }
    // 連続する空行を一つにする。ほかのページには空の要素が多く、そのままでは
    // 貼り付けたノートが空行だらけになるため。
    return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/// 貼り付けた HTML を、**amber が扱えるタグだけの形に整形する。**
///
/// 整形した結果は「表示」画面がそのまま表示できる形のため、**表示画面に貼り付ける場合は
/// これをそのまま挿入する**。文字にしてから挿入すると、`##` が文字のまま表示されるため。
/// 編集画面に貼り付ける場合だけ、`webToMd` で文字にする。
function webClean(html, base) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const body = doc.body;
    if (!body) return null;
    webDrop(body);

    const abs = (u) => {
        const t = String(u || '').trim();
        if (!t || t.startsWith('#') || /^javascript:/i.test(t)) return '';
        try { return readableUrl(base ? new URL(t, base).href : t); } catch { return t; }
    };

    // **画像は、文字にしてから整形する。** `inlineToMd` は `<img>` を捨てる。
    // 表示画面では囲みの要素（`<figure>`）が元の文字を持っているため、それで問題ない。
    // 貼り付けた画像にはその囲みが無いため、ここで `![](…)` に変換する。
    //
    // **画像はダウンロードせず、リンクのまま残す**（本人の決定）。
    // `attachments/` へダウンロードすると、取り込むたびにフォルダの容量が増え、
    // 削除する手段も無いため。必要な画像だけを、利用者があとで貼り直せる。
    for (const img of [...body.querySelectorAll('img')]) {
        const src = abs(img.getAttribute('src'));
        // 一辺が 1px の画像は、たいてい閲覧数を数えるためのもので、読む内容ではないため除く。
        const tiny = Number(img.getAttribute('width')) === 1
            || Number(img.getAttribute('height')) === 1;
        const alt = (img.getAttribute('alt') || '').trim();
        img.replaceWith(doc.createTextNode(
            !src || tiny || src.startsWith('data:') ? '' : `![${alt}](${src})`));
    }
    for (const a of [...body.querySelectorAll('a')]) {
        const href = abs(a.getAttribute('href'));
        if (href) a.setAttribute('href', href);
        // 参照先の無いリンクはリンクとして扱わず、タグを外して文字だけを残す。
        else peel(a);
    }

    // 囲むだけのタグを外す。**内側から外す**。外側から外すと、外したあとの
    // 要素をもう一度調べることになるため。
    for (const n of [...body.querySelectorAll(WEB_PEEL)].reverse()) peel(n);
    stripAttrs(body);
    return body;
}

/// **ほかのアプリから貼り付けた書式は、取り込まない**（依頼 616・本人「やや白いハイライト
/// というかマーカーがついた文字で入力される」）。
///
/// Excel は、セルに `style="background:white;color:black;mso-pattern:…"` を
/// 付けて渡す。琥珀色の背景（`#fffdf8`）の上では、その白い背景が**マーカーを
/// 引いたように見える**ため。
///
/// **ambər が扱える書式は一つだけ**（`<span style="color:#rrggbb">`）
/// のため、それ以外は削除する。残すのは意味のある属性だけで、リンクの参照先
/// （`href`）、画像（`src` `alt`）、セルの結合（`colspan` `rowspan`）、
/// 番号付きの箇条書きの開始番号（`start`）、セルの配置（`align`）である。
///
/// **削除しない場合も、書式は保存の際に消える。** 書式は `paperToMd` で文字に変換されない
/// ため、貼り付けた直後だけ表示され、次の保存で消える。利用者が入力していないのに
/// 見た目が変わるのは、原因がいちばん分かりにくい。
const KEEP_ATTR = new Set(['href', 'src', 'alt', 'colspan', 'rowspan', 'start', 'align']);
function stripAttrs(body) {
    for (const n of body.querySelectorAll('*')) {
        for (const name of [...n.getAttributeNames()]) {
            if (KEEP_ATTR.has(name)) continue;
            // **コードブロックの言語は書式ではない。** `class="language-rust"` は
            // 「これは Rust のコードである」という内容の情報で、削除すると貼り付けた
            // コードブロックから言語が消えるため。ほかの `class` は削除する。
            if (name === 'class' && n.tagName === 'CODE') {
                const lang = /(?:^|\s)(language-[\w+-]+)/.exec(n.getAttribute('class') || '');
                if (lang) { n.setAttribute('class', lang[1]); continue; }
            }
            if (name === 'style') {
                // 文字の色だけは ambər の記法のため残す（`note::first_color`）。
                const color = /(?:^|;)\s*color\s*:\s*(#[0-9a-f]{6})\b/i
                    .exec(n.getAttribute('style') || '');
                // **黒は色として扱わない。** Excel も Word も既定の文字に
                // `color:black` を付けて渡すため、そのまま残すと
                // ノート全体が `<span style="color:#000000">` で埋まる。
                if (color && color[1].toLowerCase() !== '#000000') {
                    n.setAttribute('style', 'color:' + color[1]);
                    continue;
                }
            }
            n.removeAttribute(name);
        }
    }
    return body;
}

/// **URL を人が読める形にする。**
///
/// `new URL()` は日本語を `%E6%AC%A1` の形に変換する。URL としては正しいが、
/// ノートに残る文字としては読めない。ノートはただの Markdown ファイルのため、
/// メモ帳で開いた人もこの行を読む。
///
/// **元に戻すと問題になる文字を含む場合は、元に戻さない。** 空白と丸括弧は、Markdown の
/// `[文字](URL)` を途中で終わらせてしまうため。一つでも含む場合は、変換した
/// ままの形を返す（読みにくいが、リンクが壊れるよりよい）。
function readableUrl(url) {
    let plain;
    try { plain = decodeURI(url); } catch { return url; }
    return /[\s()<>"'\\]/.test(plain) ? url : plain;
}

/// タグを外して、中身をその場所に残す。
function peel(node) {
    const at = node.parentNode;
    if (!at) return;
    while (node.firstChild) at.insertBefore(node.firstChild, node);
    at.removeChild(node);
}
