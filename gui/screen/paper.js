'use strict';
// 表示画面の作成と Markdown への書き戻し。iPhone 版のビルドも paper.js をそのままコピーして使う。
// 詳しい説明: docs/source-notes.ja.md

/// 編集させてはいけないブロックかを返す。
function richBlock(node) {
    if (!node || node.nodeType !== 1) return false;
    // 表・注記・コードブロック（依頼 644）は、Markdown に戻せるため編集できる。
    // 画像（`FIGURE`）と図（`mermaid`）は、Markdown に戻せないため編集できない。
    if (node.tagName === 'FIGURE') return true;
    if (node.classList.contains('mermaid')) return true;
    // 図のコードブロックは、押下すると図の編集画面が開く。内容の編集は、図の編集画面で行う。
    if (node.tagName === 'PRE' && node.querySelector('code.language-mermaid')) return true;
    // 折りたたみは編集できないブロックとし、保存するときに元の文字をそのまま返す（依頼 619）。
    // 閉じて見えていない中身が、保存で書き換わることを防ぐためである。
    if (node.tagName === 'DETAILS') return true;
    // コードブロックや図を中に含むブロックも、編集できないようにする。引用の中のコードブロックなどは、
    // Markdown に戻すと形が変わり、保存のたびに内容が書き換わるためである。
    return !!node.querySelector('pre, .mermaid');
}

/// 要素を別のタグに置き換えるときに、元の行番号と元の文字を、新しい要素へ引き継ぐ。
/// 引き継がないと、`paperToMd` が元の文字を返せず、ノートを保存できなくなる場合がある。
function keepMark(from, to) {
    for (const k of ['line', 'span', 'md']) {
        if (from.dataset[k] !== undefined) to.dataset[k] = from.dataset[k];
    }
}

/// 画像を `<figure>` で囲み、`alt` の説明文を画像の下に表示する。`alt` が空の場合は、説明の欄を置かない。
function framePicture(img, box) {
    const alt = (img.getAttribute('alt') || '').trim();
    const fig = document.createElement('figure');
    keepMark(img, fig);
    img.replaceWith(fig);
    fig.append(img);
    if (alt) {
        const cap = document.createElement('figcaption');
        cap.textContent = alt;
        fig.append(cap);
    }
    // 引用・注記の中の画像は、説明文を編集できないようにする。画像の行は元の文字で保存し、編集した文字が残らないためである。
    if (fig.parentElement !== box) fig.contentEditable = 'false';
}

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

/// 表示画面を編集できる状態にし、Markdown に戻すときに使う元の文字を、ブロックごとに `data-md` へ持たせる。
/// iPhone 版も同じ関数を使うため、画面の要素を直接参照せず、引数の要素と文字だけを扱う。
function armPaper(box, text, open) {
    box.contentEditable = open ? 'true' : 'false';
    box.spellcheck = false;
    if (!open) return;
    const src = text.split('\n');
    for (const node of [...box.children]) {
        const at = Number(node.dataset.line);
        const span = Number(node.dataset.span) || 1;
        // 一度設定した `data-md` は、作り直さない（依頼 324）。保存では画面を組み直さず、行が増えると行番号がずれる。
        // ずれた番号で文字を切り出すと、図の元の文字が別の行の文字になり、保存で図が消えるためである。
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
            // 折りたたみを押下すると、画面は切り替わらず、中身を開閉する（依頼 619）。
            node.title = node.tagName === 'DETAILS'
                ? '押すと、開いたり閉じたりします'
                : (node.classList.contains('mermaid') || node.querySelector('code.language-mermaid')
                    ? '押すと、図を見ながら直せます'
                    : '押すと、「コード」のその行へ');
        }
    }
    // 図を除くコードブロックに、「コピー」ボタンを付ける（依頼 614）。`blockToMd` が読むのは `<code>` の中だけで、
    // ボタンは `<code>` の外にあるため、ボタンの文字は Markdown に混ざらない。
    for (const pre of box.querySelectorAll('pre')) {
        if (pre.querySelector(':scope > .cp')) continue;
        if (pre.classList.contains('mermaid') || pre.querySelector('code.language-mermaid')) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cp';
        b.textContent = 'コピー';
        b.contentEditable = 'false';
        b.title = 'このコードブロックの内容をコピーします';
        // 押下のイベントをコードブロックに渡さない。渡すと、コピーするだけの操作でコード画面へ切り替わるためである。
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
    // チェックボックス（`.box`）は文字ではなく操作の対象のため、編集できないようにする。
    // 中に caret が入ると、文字を入力する欄に見えるためである。
    for (const b of box.querySelectorAll('.box')) b.contentEditable = 'false';
    // 注記の種類の見出しは、内容ではなく `> [!NOTE]` を言い換えた表示のため、編集できないようにする。
    // 編集できると「注意」を「ちゅうい」に書き換えられてしまい、記法が壊れるため。
    for (const h of box.querySelectorAll('.alert-h')) h.contentEditable = 'false';
}

/// コードブロックの中の文字を、`data-md` の元の文字から囲みの行を除いて返す（依頼 614）。
/// 画面の文字は、Monaco の色付けで改行が `<br>` に、空白が U+00A0 に変わっているためである。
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
        // ブロックの外にあるテキストノードも、本文として読み取る。空のノートに入力した1文字目を、
        // WebKit が `<p>` で囲まずに入れるためである。ブロックの間の改行と空白は除く。
        if (node.nodeType !== 1) {
            if (node.nodeType === 3) {
                const t = edges(node.data);
                if (t) out.push(t);
            }
            continue;
        }
        // 画面の部品（選択画面など）は本文ではないため、Markdown に含めない。
        if (node.classList && node.classList.contains('gadget')) continue;
        if (richBlock(node)) {
            // 編集できないブロックは、元の文字をそのまま返す。元の文字が無いブロックがある場合は null を返し、
            // 保存を中止させる。空の文字を返すと、ブロックがファイルから消えるためである。
            if (node.dataset.md === undefined) {
                // 文字に戻せなかったブロックの種類と行番号を、コンソールに出力する（PAPER.ja.md 6章の戊）。
                // Markdown に戻せない形が増えても、ほかに気付く方法が無いためである。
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
    // front matter の後ろに空行を1行入れる。
    // 新しいノートと同じ形にし、開いただけのノートに同期先との差分が生じないようにする。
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
/// Monaco の色付けで `<br>` と U+00A0 に変わった改行と空白を、元の文字に戻す。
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
    if (node.classList.contains('alert')) return alertToMd(node);
    switch (node.tagName) {
        case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': {
            // 文字の無い見出しは、空の `# ` が同期先へ送られないように、ファイルに書き出さない。
            // 前後の改行と空白も除く。項目を見出しに変えると、HTML のインデントが混ざるためである（依頼 775）。
            const t = edges(inlineToMd(node));
            if (!t) return null;
            return '#'.repeat(Number(node.tagName[1])) + ' ' + t;
        }
        case 'UL': case 'OL':
            return listToMd(node, depth, pad);
        case 'TABLE':
            return tableToMd(node);
        case 'PRE':
            return preToMd(node);
        case 'BLOCKQUOTE':
            return blockLines(node).map((l) => (l ? '> ' + l : '>')).join('\n');
        case 'FIGURE':
            // 引用・注記の中の画像は、core が渡した元の行を返す。説明文を返すと、画像がファイルから消えるためである。
            return node.dataset.md ?? edges(inlineToMd(node));
        case 'HR':
            // 書いた形（`---` `***` `___`）をそのまま返す。
            return (node.dataset && node.dataset.mark) || '---';
        case 'BR':
            return null;
        default: {
            const t = edges(inlineToMd(node));
            // 段落の中に入った箇条書きを、別のブロックとして段落の後ろに書く。`insertOrderedList` が `<p>` の中に作る
            // `<ol>` を、`inlineToMd` は読まない。書かないと、箇条書きの内容がファイルから消える。
            const lists = [...node.children].filter((c) => ['UL', 'OL'].includes(c.tagName))
                .map((c) => blockToMd(c, depth)).filter((x) => x !== null);
            if (!lists.length) return t === '' ? null : pad + t;
            return [...(t === '' ? [] : [pad + t]), ...lists].join('\n\n');
        }
    }
}

/// 注記を `> [!NOTE]` の形に戻す。種類は class から取得し、種類の見出し（`.alert-h`）は書き出さない。
function alertToMd(node) {
    const kind = [...node.classList].find((c) => c !== 'alert') || 'note';
    const body = innerBlocks(node).map((b) => b.md).join('\n\n');
    // 内容が空なら、種類の行だけを書く。`>` の行を追加すると、注記を入れただけのノートで、
    // 次の保存のときに同期先との差分が生じるためである。
    if (!body.trim()) return '> [!' + kind.toUpperCase() + ']';
    return ['> [!' + kind.toUpperCase() + ']',
            ...body.split('\n').map((l) => (l ? '> ' + l : '>'))].join('\n');
}

/// 箇条書き（ul・ol）を Markdown の行に戻す。
function listToMd(node, depth, pad) {
    // DOM を変更せずに読み取り、画面には一切触らない（依頼 198）。
    // チェックボックスを外して読み取る方法では、付け直せなかった場合に、チェックがファイルから消える。
    const rows = [];
    // 開始番号は、利用者が書いた番号を使う（core が `<ol start>` で渡す）。
    let n = (Number(node.getAttribute('start')) || 1) - 1;
    for (const li of node.children) {
        if (li.tagName !== 'LI') continue;
        // 入れ子も文字も無い項目は、書き出さない。
        // Enter を押下した直後の `- ` や `- [ ] ` を、文字を入力する前にファイルへ書かないためである。
        if (!edges(inlineToMd(li)) && !li.querySelector(':scope > ul, :scope > ol')) continue;
        n += 1;
        const mark = li.querySelector(':scope > .box');
        // 利用者が書いた記号（`* `・`1) ` など）を、そのまま返す。統一すると、編集していない行に差分が生じる。
        // 記号の記録が無い行（表示画面で作った行など）は、`- ` か番号を付ける。
        const was = li.dataset ? li.dataset.mark : '';
        const bullet = was || (node.tagName === 'OL' ? n + '. ' : '- ');
        const done = mark && mark.getAttribute('aria-pressed') === 'true';
        const head = mark
            ? bullet + '[' + (done ? (li.dataset.box === 'X' ? 'X' : 'x') : ' ') + '] '
            : bullet;
        rows.push(pad + head + inlineToMd(li).trim());
        // 入れ子の箇条書きは、親の項目の下の行に、1段深くして書く。
        for (const x of li.children) {
            if (['UL', 'OL'].includes(x.tagName)) {
                const inner = blockToMd(x, depth + 1);
                if (inner !== null) rows.push(inner);
            }
        }
    }
    return rows.length ? rows.join('\n') : null;
}

/// 表を Markdown の行に戻す。
function tableToMd(node) {
    const rows = [...node.querySelectorAll('tr')];
    if (!rows.length) return null;
    const cells = (tr) => [...tr.children]
        .map((c) => inlineToMd(c).trim().replace(/\|/g, '\\|') || '　');
    // 区切りの文字は、利用者が書いたもの（`data-sep`）を返す。`:---` と `---` は表示が同じだが、
    // 統一すると、編集していない行が書き換わる。記録が無い場合は、文字の配置から作る。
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

/// コードブロックを Markdown に戻す。
function preToMd(node) {
    // コードブロックの文字は `<code>` から取得する。
    // `<pre>` から取得すると、「コピー」ボタン（依頼 614）の文字が混ざるためである。
    const code = node.querySelector(':scope > code');
    const body = fenceText(code || node);
    // 編集していないコードブロックは、読み込んだときの文字をそのまま返す（依頼 644）。
    // 組み直すと、`~~~` の囲みが `` ``` `` に変わり、編集していない行に差分が生じるためである。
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

/// 行の中に書く要素。引用・注記の直下にある場合は、前後の文字とつなげて1つの段落として読む。
const INLINE_TAGS = /^(?:A|B|BR|CODE|DEL|EM|FONT|I|IMG|KBD|MARK|S|SMALL|SPAN|STRIKE|STRONG|SUB|SUP|U)$/;

/// 引用・注記の中身を、ブロックごとの `{ tag, md }` の一覧で返す。
/// 要素だけを読むと、書式の付いていない文字が保存されずに消えるため、直下の文字も段落として返す。
function innerBlocks(node) {
    const out = [];
    let loose = [];
    const flush = () => {
        const md = edges(inlineToMd({ childNodes: loose }));
        if (md) out.push({ tag: 'P', md });
        loose = [];
    };
    for (const c of node.childNodes) {
        if (c.nodeType === 1 && (c.classList.contains('gadget') || c.classList.contains('alert-h'))) continue;
        if (c.nodeType === 3 || INLINE_TAGS.test(c.tagName)) { loose.push(c); continue; }
        flush();
        const md = blockToMd(c);
        if (md !== null) out.push({ tag: c.tagName, md });
    }
    flush();
    return out;
}

/// 引用の中身を、行の一覧で返す。引用の記号は付けない。
function blockLines(node) {
    const out = [];
    let prev = null;
    for (const { tag, md } of innerBlocks(node)) {
        // 段落・一覧・画像の間に、空の行（`>`）を入れる（依頼 778）。空の行が無いと、段落が1つにつながり、
        // 一覧の下の段落は項目の続きとして、段落の下の画像はリンクとして表示されるためである。
        const para = ['P', 'DIV', 'FIGURE'];
        if (para.includes(tag) && [...para, 'UL', 'OL'].includes(prev)) out.push('');
        out.push(...md.split('\n'));
        prev = tag;
    }
    return out;
}

/// 前後の半角空白・タブ・改行を削除する。全角空白は、利用者が入力したインデントのため残す。
/// `trim()` は全角空白も削除するため使わない。core の `mark_break` と同じ扱いである。
const edges = (s) => String(s).replace(/^[ \t\n]+/, '').replace(/[ \t\n]+$/, '');

/// 1つのブロックの中を、Markdown の文字に戻す。
/// `to_html` が出力しないタグは、貼り付けで入ったものとして、中の文字だけを取得する。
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
                // 囲みの記号が無かった URL（`data-bare`）は、URL だけを返す（依頼 606）。
                // `[https://x](https://x)` に書き換えて、利用者が入力していない記号を増やさないためである。
                out += (c.dataset && c.dataset.bare)
                    ? inner
                    : '[' + inner + '](' + (c.getAttribute('href') || '') + ')';
                break;
            // 行末の改行の記号（空白2つか `\`）は、`data-hard` に記録した元の記号を返す。
            case 'BR': out += (c.dataset && c.dataset.hard ? c.dataset.hard : '') + '\n'; break;
            case 'IMG': out += ''; break;
            case 'FONT': case 'SPAN': {
                // 色だけを `<span style>` の記法に戻す。`foreColor` が作る `<font color>` と `<span style>` の両方を読み取る。
                // 太字・斜体・取り消し線を `style` で指定したタグは、Markdown の記号に変換する。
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

/// チェックボックスの行で Enter を押下すると、次の行にもチェックボックスを付ける（依頼 280・285）。
/// 初期動作ではチェックボックスの無い項目が作られる。文字の無い行で押下した場合は、一覧から抜けて段落にする。
function checkEnter(li) {
    if (!li) return false;
    if (!li.querySelector(':scope > .box')) return false;
    const list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;

    // 文字の無いチェックボックスの行では、一覧から抜けて段落にする。
    // 抜けた位置で一覧を2つに分け、後ろの行を残す。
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

    // 行頭で Enter を押下したら、上に空のチェックボックスの行を追加し、文字は元のチェックボックスと同じ行に残す。
    // 文字を次の行へ移すと、`- [x] やった` が `- [ ] やった` に変わるためである。
    if (atHead(li)) {
        const above = document.createElement('li');
        above.className = 'task';
        putBox(above);
        above.append(document.createElement('br'));
        li.before(above);
        landBackIn(li, 0);
        return true;
    }
    // 行の途中で Enter を押下したら、caret より後ろの文字を次のチェックボックスの行へ移す（箇条書きや番号付きリストと同じ）。
    const cut = sel.getRangeAt(0).cloneRange();
    cut.setEndAfter(li.lastChild);
    const tail = cut.extractContents();

    const next = document.createElement('li');
    next.className = 'task';
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'box';
    box.setAttribute('aria-pressed', 'false');
    // チェックボックスは押下する要素のため、`armPaper` と同じように、caret が入らないようにする。
    box.contentEditable = 'false';
    next.append(box, tail);
    li.after(next);
    landAt(next, box);
    return true;
}

/// 空の行で Enter を押下した場合は、引用・注記の外に新しい行を作成し、caret を移動する（依頼 300）。
/// 初期動作では引用が続き、箇条書きのように Enter キーで抜けられないためである。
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
    // 後ろに行がある場合は、ブロックを2つに分けて、後ろの行を残す。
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

/// caret がある1行の要素を返す。引用の中では、引用ではなく、引用の中の段落を返す。
function lineAt(box) {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !box.contains(n)) return null;
    // 1行として扱うのは、項目・段落・見出し・表のセルである。`box` は行ではないため返さない。
    // `box` を返すと、行の無い場所での Enter が、段落の Enter として処理されるためである。
    const line = n.closest('li, p, div, h1, h2, h3, h4, h5, h6, td, th');
    return line && line !== box ? line : null;
}

/// caret がノードの行頭にあるかを返す。先頭の子がチェックボックスの場合があるため、
/// `anchorOffset` ではなく、caret より前に文字が無いことを確認する。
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
    // チェックボックスの `☑` は、利用者が入力した文字ではないため数えない。
    // コピーを作り、チェックボックスを除いてから文字数を数える。
    const bit = r.cloneContents();
    for (const b of bit.querySelectorAll('.box')) b.remove();
    return bit.textContent.length === 0;
}

/// Tab でインデントを深くし、Shift+Tab で浅くする。処理した場合は `true` を返す。項目は子リストにする。
/// 段落には全角空白を1つ置く。半角の空白とタブは、4つ並ぶとコードブロックとして扱われるためである。
function checkTab(box, back) {
    const line = lineAt(box);
    if (!line) return false;
    if (/^H[1-6]$/.test(line.tagName)) return true;      // キー入力は処理済みとするが、何もしない
    if (line.closest('td, th')) return false;            // 表では、表の操作の処理に任せる
    if (line.tagName === 'LI') return back ? outdent(line) : indent(line);
    return back ? unpad(line) : pad(line);
}

/// 項目を1段深くする。上に項目が無い場合は、何もしない。
/// Markdown では、親の無い入れ子を書けないためである。
function indent(li) {
    const above = li.previousElementSibling;
    if (!above || above.tagName !== 'LI') return true;
    const list = li.parentElement;
    // 上の項目に子リストがある場合は、子リストの末尾へ入れる。同じ段に一覧が2つ並ばないようにするためである。
    const there = [...above.children].find((x) => ['UL', 'OL'].includes(x.tagName));
    const into = there || document.createElement(list.tagName);
    if (!there) above.append(into);
    const at = caretIn(li);
    into.append(li);
    landBackIn(li, at);
    return true;
}

/// 項目を1段浅くする。最も浅い段の場合は、何もしない。
function outdent(li) {
    const list = li.parentElement;
    const up = list && list.parentElement;
    if (!up || up.tagName !== 'LI') return true;
    const at = caretIn(li);
    // 下にある兄弟の項目は、順番が入れ替わらないように、移す項目の子リストにして一緒に移す。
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

/// 段落のインデント（先頭の全角空白）を1つ外す。インデントが無い場合は何もしない。
function unpad(line) {
    const first = line.firstChild;
    if (!first || first.nodeType !== 3 || !first.data.startsWith('　')) return true;
    const at = caretIn(line);
    first.data = first.data.slice(1);
    landBackIn(line, Math.max(0, at - 1));
    return true;
}

/// caret が、ノードの先頭から何文字目にあるかを返す。
function caretIn(node) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return 0;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(node);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    return r.toString().length;
}

/// ノードの先頭から `at` 文字目に caret を置く。
/// 要素を別の親へ移すと選択範囲が外れるため、`caretIn` で数えた位置へ戻すときに使う。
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

/// 矢印キーで、図などの編集できないブロックを飛び越える。処理した場合は `true` を返す。
/// 飛び越えた先に行が無い場合は、図で始まるノートの上にも入力できるように、空の行を作る。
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
        // 飛び越えた先に行が無いため、進む方向の端に、caret を置ける空の行を追加する。
        to = document.createElement('p');
        to.append(document.createElement('br'));
        if (back) box.prepend(to); else box.append(to);
    }
    landBackIn(to, back ? String(to.textContent).length : 0);
    return true;
}

/// caret がノードの末尾にあるかを返す（`atHead` の逆）。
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

/// caret が、項目の文字の末尾にあるかを返す。入れ子の一覧の文字は数えない。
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

/// 先頭のブロックが編集できない場合に、caret を置ける空の行を上に追加する（末尾は `tailStop`・依頼 203）。
/// 空のままなら Markdown に戻すときに除かれ、ファイルの内容は変わらない。
function headStop(box) {
    const first = box.firstElementChild;
    if (!first || !richBlock(first)) return;
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    box.prepend(p);
}

// Enter

/// 見出しと表のセルでの Enter を処理する。処理した場合は `true` を返す。
/// 見出しでは、caret より後ろの文字を段落にする。表のセルには改行を書けないため、下のセルへ移動する。
function checkReturn(box) {
    const line = lineAt(box);
    if (!line) return false;

    const cell = line.closest ? line.closest('td, th') : null;
    if (cell && box.contains(cell)) return nextCell(cell);

    if (!/^H[1-6]$/.test(line.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    // 見出しの先頭で Enter を押下したら、上に空の段落を追加する（`PAPER.ja.md` 6章の乙）。
    // 初期動作では空の見出しが作られるためである。
    if (atHead(line)) {
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        line.before(p);
        return true;
    }

    // caret より後ろの文字を、新しい段落へ移す（末尾で押下した場合は空の段落になる）。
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

/// 表の同じ列の、下のセルへ caret を移す。最後の行の場合は、行を1つ追加する。
function nextCell(cell) {
    const row = cell.parentElement;
    const table = cell.closest('table');
    if (!row || !table) return false;
    const at = [...row.children].indexOf(cell);
    const rows = [...table.querySelectorAll('tr')];
    const n = rows.indexOf(row);
    let below = rows[n + 1];
    if (!below) {
        // 最後の行の下に、行を1つ追加する。行ごとにセルの数が違うと GFM の表が崩れるため、上の行と同じ数にする。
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

/// 引用・注記の中の Enter は、改行（`<br>`）を入れる。処理した場合は `true` を返す。
/// 初期動作では段落が分かれ、引用と注記で書き出す形が異なるためである。空の行は `quitEnter` が先に処理する。
function quoteEnter(box) {
    const line = lineAt(box);
    if (!line) return false;
    const wrap = line.closest('blockquote, .alert');
    if (!wrap || !box.contains(wrap)) return false;
    if (line.tagName === 'LI' || /^H[1-6]$/.test(line.tagName)) return false;
    if (!line.textContent.trim()) return false;
    return checkSoftReturn(box);
}

/// Shift+Enter で、段落の中に改行（`<br>`）を入れる。見出しと項目では通常の Enter と同じ動作にし、
/// 改行を書けない表のセルでは何もしない。段落の中の改行は、Markdown でも改行として残る（依頼 384）。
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
    // 行末に改行を入れた場合は、caret の移動先を作るため、`<br>` をもう1つ追加する。
    // Markdown に戻すときに `edges` が末尾の改行を除くため、ファイルには書き出されない。
    if (!br.nextSibling) br.after(document.createElement('br'));
    const to = document.createRange();
    to.setStartAfter(br);
    to.collapse(true);
    sel.removeAllRanges();
    sel.addRange(to);
    return true;
}

/// コードブロックの中の Enter で、改行の文字を入れる（依頼 644）。初期動作ではコードブロックが2つに分かれる。
/// 行末では caret の移動先が必要なため、改行を2つ入れる。末尾の余分な改行は、`fenceText` が除く。
function checkFenceReturn(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    let n = sel.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !box.contains(n)) return false;
    const pre = n.closest ? n.closest('pre') : null;
    // 図のコードブロックは編集できないため、処理しない。
    if (!pre || !box.contains(pre) || richBlock(pre)) return false;
    const code = pre.querySelector(':scope > code') || pre;
    const r = sel.getRangeAt(0);
    if (!code.contains(r.startContainer)) return false;
    r.deleteContents();
    const tail = document.createRange();
    tail.setStart(r.endContainer, r.endOffset);
    tail.setEnd(code, code.childNodes.length);
    const after = tail.toString();

    // コードブロックの末尾の空の行で Enter を押下したら、コードブロックから抜ける。
    // コードブロックがノートの最後にある場合に、下へ続けて書く方法が無いためである。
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

/// 選択したブロックを、1つのコードブロックにする（依頼 644）。選択していない場合は、空のコードブロックを置く（依頼 618）。
/// iPhone 版が使う。Markdown に戻せない図を含む場合は、図が消えないように何もしない。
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
        // 入れ子の場合は、最も内側の行だけを返す。外側の項目も選択範囲に重なるためである。
        // 外側の項目は、項目自身の文字が選択範囲に重なる場合だけ返す（依頼 775）。
        const own = (n) => !r.collapsed && n.tagName === 'LI' && [...n.childNodes]
            .some((c) => !['UL', 'OL'].includes(c.nodeName) && r.intersectsNode(c) && c.textContent.trim());
        return all.filter((n) => own(n) || !all.some((m) => m !== n && n.contains(m)));
    }
    const one = lineAt(box);
    return one ? [one] : [];
}

/// 選択範囲に重なる `box` の直下のブロックを、コードブロックと表の位置で区切って返す（依頼 674）。
/// コードブロックにも表にも重なっていない場合は、`null` を返す。
function aroundFences(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const hit = [...box.children].filter((n) => r.intersectsNode(n));
    // 表も区切りにする（依頼 775）。表の外から中までを選択して `execCommand` を使うと、
    // 表のセルの文字が段落へ出て、表が2つに分かれるためである。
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

/// コードブロックか表かを返す。図のコードブロックも同じ扱いにする。
/// どれも、書式を適用する対象ではないためである。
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

/// 引用・注記から、選択したすべての行を外に出す。`tag` に `.alert` を渡すと、注記から外す（依頼 771）。
/// 途中の行を出す場合は、行の順番が変わらないように、`outOf` がブロックを2つに分ける。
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

/// 引用・注記の直下の要素 `top` を、ブロックのすぐ後ろへ出す。`top` より下の要素は、同じ種類の
/// 新しいブロックに入れる。中身が無くなったブロックは、`> [!NOTE]` だけの行が残らないように削除する。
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

/// 一覧から、選択した項目を出して段落にする。一覧は、項目を出した位置で2つに分かれる。
function unwrapList(box) {
    const lines = pickedLines(box).filter((n) => n.tagName === 'LI');
    let last = null;
    for (const li of lines) {
        if (unlist(li)) last = li;
    }
    // `unlist` が caret を置くため、`unwrapList` では caret を置かない。
    return !!last || true;
}

/// 選択した行が項目の場合は、記号を外して段落にする。見出しや引用にする前に呼び出す（`PAPER.ja.md` 6章の丙）。
/// 項目に `formatBlock` を適用すると、Chromium が文字を削除するためである。
function lineToPara(box) {
    for (const line of pickedLines(box)) {
        if (line.tagName === 'LI') unlist(line);
    }
}

/// `execCommand` が段落の中に作った一覧を、段落の外へ出して独立したブロックにする。
/// 段落の中の一覧は、Markdown に戻すときに読み取られず、内容が消えるためである。
function tidyLists(box) {
    for (const wrap of [...box.querySelectorAll(':scope > p, :scope > div, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')]) {
        // 注記の中の一覧は正しい形のため、外へ出さない（依頼 775）。
        if (wrap.classList.contains('alert')) continue;
        const lists = [...wrap.children].filter((c) => ['UL', 'OL'].includes(c.tagName));
        if (!lists.length) continue;
        // 一覧のほかに文字が無い場合は、外側の段落だけを外す。
        // 文字がある場合は、文字を段落に残し、一覧を段落の後ろに出す。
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

/// ボタンの対象にする行の一覧を返す（依頼 775・776）。選択していない場合は、caret のある1行だけを返す。
/// `<br>` で区切った行は、段落を分けて別の行にする。書式を付けられない表とコードブロックの行は除く。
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
/// 重ならない行は、段落が増えないように、`<br>` でつないだまま残す。分けた後に caret を置き直す。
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

/// 先頭の全角空白（インデント）を外す。見出しと項目にはインデントを付けないため（`PAPER.ja.md` 6章の丙）。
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

/// 隣り合う同じ種類の一覧を、両方に `items` の項目がある場合だけ、1つにまとめる。
/// 1項目ずつ組み替えると、一覧が項目ごとに分かれるためである。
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

/// 複数の行を、まとめて同じ種類にする（依頼 775）。`execCommand` を使わず、DOM を直接組み替える。
/// `execCommand` は、複数のブロックを選択すると、一部にしか適用されないことがあるためである。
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

/// 1行だけを引用にし、caret を元の文字の位置に戻す。項目の行は、段落にしてから引用にする。
/// `formatBlock` は、段落の中身を `<blockquote>` の直下に置くか、段落の中に `<blockquote>` を作るため使わない。
function quoteLine(box, line) {
    const at = getSelection().isCollapsed ? caretIn(line) : -1;
    linesAs(box, 'blockquote', [line]);
    // `linesAs` は、引用にした段落の全体を選択する。選択範囲が無かった場合は、caret に戻す。
    const p = getSelection().anchorNode;
    if (at >= 0 && p) landBackIn(p, at);
    return true;
}

/// ブロックの種類を変える（見出し・箇条書き・番号付きリスト・引用）。同じボタンで、付ける操作と外す操作をする。
/// 決まりは `PAPER.ja.md` 6章の丙にある。一覧を書けない表のセルでは、何もせずに `false` を返す。
function blockAs(box, what) {
    // コードブロックと表は変えずに、前後のブロックへ書式を適用する（依頼 674・775）。
    // またいで `execCommand` を使うと、コードブロックが行内コードに変わるためである。
    const runs = aroundFences(box);
    if (runs) {
        let did = false;
        for (const run of runs) {
            pickBlocks(run);
            if (blockAs(box, what)) did = true;
        }
        // コードブロックか表だけを選択している場合は、書式を適用する対象が無いため、何もせずに `true` を返す。
        // `false` は、操作を拒否したことを表すためである。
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
    // 外す場合は、行を分けない。引用の中の段落で「引用」を押下すると、段落の全体が引用から外れる。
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
    // 複数の行と、`<br>` で分けた行は、DOM を直接組み替える（依頼 775・776）。
    // 1行だけの場合は、隣の一覧の続きになる動作を使うため、`execCommand` で処理する。
    if (lines.length > 1 || lines.split || raw.length > 1) return linesAs(box, what, lines);
    if (what === 'blockquote') return quoteLine(box, lines[0]);
    // 選択範囲を、対象の1行の中だけにする。
    // 注記のラベルまで選択していると、`execCommand` がラベルの段落まで変えるためである。
    if (sel && sel.rangeCount && !sel.isCollapsed) {
        const r = document.createRange();
        r.selectNodeContents(lines[0]);
        sel.removeAllRanges();
        sel.addRange(r);
    }
    if (what === 'ul' || what === 'ol') {
        // 別の種類の一覧の項目なら、選択した行だけ種類を変える。
        const items = pickedLines(box).filter((l) => l.tagName === 'LI');
        if (items.length) {
            for (const li of items) switchItem(li, what.toUpperCase());
            return true;
        }
        flattenHeads(box);
        cmd(what === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
        tidyLists(box);
        // インデントを外す。項目にはインデントを付けないためである（本人が決めた・`PAPER.ja.md` 6章の丙）。
        for (const li of pickedLines(box).filter((l) => l.tagName === 'LI')) dropPad(li);
        return true;
    }
    if (/^h[1-6]$/.test(what) || what === 'p') {
        lineToPara(box);
        // 見出しにはインデントを付けないため、項目と同じく外す（`PAPER.ja.md` 6章の丙）。
        if (what !== 'p') {
            for (const l of pickedLines(box)) dropPad(l);
        }
        cmd('formatBlock', what);
        return true;
    }
    cmd('formatBlock', what);
    return true;
}

/// caret のある行の見出しの深さを返す（見出しでなければ `0`）。
/// ブロックで判定すると、引用の中の見出しの深さを取得できないためである（依頼 776）。
function headNow(box) {
    const line = pickedLines(box).find((l) => !l.closest('td, th, pre'));
    return line && /^H[1-6]$/.test(line.tagName) ? Number(line.tagName[1]) : 0;
}

/// 「見出し」を押下するたびに、見出しのレベルを1つ深くする（`#` → `##` → `###` → 無し）。
/// コード画面と同じ動作である。
function readHeading() {
    const now = headNow(el('read'));
    readBlockAs(now >= 3 ? 'p' : 'h' + (now + 1));
}

// 選択して削除する

/// 選択範囲が表に関わる場合に、行と列の数を変えずに削除する。処理した場合は `true` を返す。
/// セルは空にして残し、表の外は削除する（依頼 770）。初期動作では行ごとのセルの数が変わり、表が崩れる。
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

/// 表の内外にまたがる選択範囲を削除する（依頼 770）。表の外は削除し、表の中は選択したセルを空にする。
/// caret は、選択範囲の始まりに置く。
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

/// 段落の先頭で `#`〜`######` か `- [ ]` のあとに空白を入力したら、見出しかチェック項目にする（依頼 805）。
/// 変換した場合は `true` を返す。`2*3` のような入力を変えないように、ほかの記号は変換しない。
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

/// caret の位置に文字を入れる。入れ子の一覧だけを持つ空の項目では、`insertText` を使わずに入れる。
/// `insertText` では、ブラウザが caret を入れ子の項目へ移し、文字が入れ子の項目に入るためである。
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

/// 複数の行にまたがる選択範囲を削除し、`true` を返す（依頼 770）。文字の入力や貼り付けなどの前に呼び出し、
/// どの操作でも同じ結果にする。1行の中の選択範囲は、ブラウザの初期動作に任せて `false` を返す。
function cutSpan(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    if (checkCut(box)) return true;
    const r = sel.getRangeAt(0).cloneRange();
    const a = lineFor(box, r.startContainer, r.startOffset, false);
    const b = lineFor(box, r.endContainer, r.endOffset, true);
    // 両端が同じ行にある場合（行の無い場所、たとえば1つのセルの中も含む）は、ブラウザの初期動作に任せる。
    if (a === b) return false;
    if (a && r.startContainer === box) r.setStart(a, 0);
    if (b && r.endContainer === box) r.setEnd(b, b.childNodes.length);
    cutLines(box, r);
    return true;
}

/// 範囲の端がある行（項目・段落・見出し・コードブロック）を返す。
/// 端が `box` にある場合（すべてを選択した場合など）は、端に最も近い行を返す。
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

/// 範囲 `r` を削除し、最後の行の残りを最初の行につなげる。行の種類は、最初の行のものを残す。
/// 最後の行の入れ子の一覧も残す。範囲に含まれるブロックは、編集できないものも削除する。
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
    // コードブロックの行は、つなげない。つなげた文字が `<code>` の外に入り、
    // `blockToMd` は `<code>` の中だけを読むため、画面に表示された文字が保存されない。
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
        // 中身が無くなった一覧・引用・注記を削除する。
        while (up && up !== box && up.isConnected
            && ![...up.children].some((c) => !c.classList.contains('alert-h'))) {
            const next = up.parentElement;
            up.remove();
            up = next;
        }
    }
    if (a && a.isConnected && !a.textContent && !a.querySelector('br')) a.append(document.createElement('br'));
    // 最初の行が入れ子の一覧だけを持つ空の項目になった場合は、入れ子の前に caret を置く。
    // `landBackIn` では入れ子の項目の先頭に置かれ、続けて入力した文字が入れ子に入るためである。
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

/// ノードが入っている表のセルを返す。`box` の外にあるセルは返さない。
function cellOf(node, box) {
    let n = node && node.nodeType === 3 ? node.parentElement : node;
    const cell = n && n.closest ? n.closest('td, th') : null;
    return cell && box.contains(cell) ? cell : null;
}

// 行頭の Backspace

/// 行頭の Backspace で、行の記号を1つ外す。処理した場合は `true` を返し、外す記号が無い場合は `false` を返す。
/// 初期動作では前の項目とつながり、チェックボックスが消えるためである（`PAPER.ja.md` 6章の基本方針 1）。
function checkBack(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;   // 範囲を選択している場合は、選択範囲の削除として別に処理する
    const line = lineAt(box);
    if (!line || !atHead(line)) return false;

    // 編集できないブロックとコードブロックの隣では、何もしない（依頼 674）。
    // 初期動作では段落が `<code>` の外に取り込まれ、画面に表示された文字が保存されないためである。
    const before = line.previousElementSibling;
    // 表のすぐ下の行頭では、caret を表の最後のセルの末尾へ移す（依頼 746）。
    // 初期動作では、段落が最後のセルに取り込まれるためである。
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

    // インデントの全角空白は、行頭では外さない。行頭で外すと、caret の後ろにある文字が Backspace で消えるためである。
    // 全角空白のすぐ後ろで Backspace を押下した場合は、初期動作で削除される。

    // 見出しは段落にする。前の段落にはつなげない。
    if (/^H[1-6]$/.test(line.tagName)) return asPara(line);

    if (line.tagName === 'LI') {
        // 入れ子の項目なら、1段浅くする（Tab と対の動作にする）。
        if (line.parentElement?.parentElement?.tagName === 'LI') return outdent(line);
        return unlist(line);
    }

    // 引用・注記では、最初の行の行頭だけ、行をブロックから出す。
    // 途中の行は、行ごとの記号を画面に表示していないため、初期動作のまま前の行につなげる。
    const quote = line.closest('blockquote, .alert');
    if (quote && box.contains(quote)) {
        const head = [...quote.children].find((x) => !x.classList.contains('alert-h'));
        if (head === line) return unquote(quote, line);
    }
    return false;
}

/// 行末の Delete は、次の行が通常の段落のときだけ、次の行をつなげる。ほかの場合は `true` を返し、何もしない。
/// 初期動作では、次の行のチェックボックスが消え、表のセルが下の段落を取り込むためである。
function checkDel(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const line = lineAt(box);
    if (!line) return false;
    // 項目の末尾は、入れ子の手前とする。`atTail` は入れ子の文字も数えるため末尾と判定せず、
    // 初期動作の Delete が、入れ子の1つ目の項目を親に取り込む。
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

/// 見出しを段落に置き換えて、作った段落を返す。
function toPara(line) {
    const p = document.createElement('p');
    p.append(...line.childNodes);
    keepMark(line, p);
    line.replaceWith(p);
    return p;
}

/// 項目の記号を外して段落にし、作った段落を返す。一覧は項目の位置で分かれ、下の項目は残る。
function unlist(li) {
    let list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName)) return false;
    // 入れ子の項目は、最も外側の段まで出してから段落にする。
    // 親の項目の中に段落を置くと、Markdown に戻すときに親の文字につながるためである。
    for (let n = 0; n < 8 && list.parentElement && list.parentElement.tagName === 'LI'; n += 1) {
        outdent(li);
        list = li.parentElement;
    }
    const p = document.createElement('p');
    // 入れ子の一覧は、段落へ移さず、下に残る項目の先頭に並べる。
    // 段落の中の一覧は、Markdown に戻すときに読み取られず、内容が消えるためである。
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
    // 呼び出し側（`linesAs`）が続けて見出しや引用に変えるため、作った段落を返す。
    return p;
}

/// 引用・注記の最初の行を、ブロックから出す。
/// ブロックに何も残らない場合は、注記の種類の見出しも含めて、ブロックを削除する。
function unquote(quote, line) {
    const p = document.createElement('p');
    // 最初の `<br>` までの1行だけを出す。段落の全体を出すと、1回のキー入力で
    // 複数の行の `>` が外れるためである（基本方針 1）。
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
    if (!left.length || !(quote.textContent.trim() || quote.querySelector('figure'))) quote.remove();
    landBackIn(p, 0);
    return true;
}

/// caret が書式の終わりにある場合は、caret を書式の外へ移動する（依頼 299）。
/// 選択した文字に書式を付けたあと、続けて入力した文字にも同じ書式が付くことを防ぐためである。
const DRESS = 'b, strong, i, em, s, strike, del, code';

function outOfDress() {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const node = sel.anchorNode;
    const from = node && node.nodeType === 3 ? node.parentElement : node;
    if (!from || !from.closest) return false;
    let dress = from.closest(DRESS);
    if (!dress) return false;
    // 太字の中に斜体がある場合などは、書式の要素が二重になるため、最も外側の書式まで親をたどる。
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
    // ブラウザが次に入力する文字のために保持している書式（typing style）も解除する。
    // caret を外へ移すだけでは、続けて入力した文字が、隣の書式の中に入るためである。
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

/// 空の注記・引用に、入力できる空の行を置く。core は空の注記を種類の見出しだけで組み立て、
/// caret を置く場所が無いためである。空のままなら、Markdown に戻すときに除かれる。
function fillAlerts(box) {
    for (const wrap of box.querySelectorAll(':scope > .alert, :scope > blockquote')) {
        if (wrap.querySelector(':scope > p:not(.alert-h), :scope > ul, :scope > ol, :scope > table, :scope > pre, :scope > blockquote, :scope > h1, :scope > h2, :scope > h3')) continue;
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        wrap.append(p);
    }
}

/// 選択したすべての行にチェックボックスを付け、すべてに付いている場合は外す（依頼 775・776）。
/// 表とコードブロックの行は対象にしない。対象の行が無い場合は `false` を返す。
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
        // 見出しは段落にする。引用・注記の中の行は、ブロックの外へ出す。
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

/// 項目 `li` だけの種類を変える（箇条書き ⇄ 番号付きリスト）。一覧は、項目の位置で分かれる。
/// 初期動作では空の項目が増え、チェックボックスの行ではチェックボックスだけが一覧の外に出る。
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

/// 貼り付けられた文字を、改行ごとに項目を増やして一覧に入れる。
/// 見出しや一覧の形のまま貼り付けると、見出しの文字が混ざり、一覧が入れ子になるためである。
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

/// 太字にする範囲を返す（依頼 777）。見出しだけを選択している場合は `null` を返す。
/// 見出しは対象から外し、選択していない文字が太字にならないように、選択範囲の端は変えない。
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

/// 見出しの途中に貼り付ける前に、caret より後ろの文字を段落に分ける（依頼 780）。
/// 分けた場合は `true` を返す。分けないと、後ろの文字が2つ目の見出しになるためである。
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

/// インデントした段落で Enter を押下した場合は、次の段落にも同じインデントを付ける（依頼 779・786）。
/// 処理した場合は `true` を返す。インデントだけの段落で押下した場合は、インデントを外す。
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

/// ノードの先頭に caret を置く。`after` を指定した場合は、`after` のすぐ後ろに置く。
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

/// 画像を表示する。読めなかったら、開いているアプリに読んでもらう（依頼 340）。crmaine の `<webview>` では
/// `file://` の画像を読み込めないため、`fileBytes` で取得する。処理が軽い `file:` を先に試す。
function showPicture(img, at, onFail) {
    img.src = fileURL(at);
    img.addEventListener('error', async () => {
        // `fileBytes` で取得した画像も表示できない場合は、`onFail` を呼び出す。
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

/// 貼り付けた HTML から、中身ごと削除するタグ。文章の内容ではない要素である。
const WEB_DROP = 'script,style,noscript,template,svg,canvas,iframe,object,embed,'
    + 'form,input,button,select,textarea,label,nav,header,footer,aside,'
    + 'video,audio,source,track,map,area,dialog,menu';

/// 貼り付けた HTML から、中身を残して外すタグ。残しておくと `blockToMd` が中の文字だけを取得し、
/// 段落や見出しが1行につながるためである。
const WEB_PEEL = 'div,section,article,main,header,footer,figure,figcaption,'
    + 'details,summary,center,font,small,mark,ins,abbr,time,cite,q,dfn,'
    + 'picture,tbody,thead,tfoot,colgroup,col,noscript';

/// caret が最後にあった位置。パネルやボタンを押下するとフォーカスが移るため、文字を挿入する前に戻す。
/// `focus()` だけでは caret の位置が戻らず、文字がノートの先頭に入るためである（依頼 461）。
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

/// 記録した位置へ caret を戻し、戻せたかどうかを返す。
/// 再描画でブロックが無くなった場合は戻せないため、呼び出し側が文字を入れる位置を決める。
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

/// ページのタイトルを返す。`段取りの決め方 | example` のような、末尾のサイト名は除く。
function clipTitle(html) {
    const raw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '';
    const t = new DOMParser().parseFromString('<p>' + raw + '</p>', 'text/html')
        .body.textContent.trim();
    return edges(t.split(/\s+[|｜–—-]\s+/)[0] || t).slice(0, 120);
}

/// 貼り付けた HTML から、不要なタグと、隠してある要素を削除する。
function webDrop(body) {
    for (const n of body.querySelectorAll(WEB_DROP)) n.remove();
    // 隠してある要素は、読む人に見えていないため貼り付けない。
    for (const n of body.querySelectorAll('[hidden],[aria-hidden="true"]')) n.remove();
    return body;
}

/// ページの本文と思われる部分を返す。`article` などが無い場合は、文字の量で選ぶ。
/// 整形すると `article` と `main` のタグが無くなるため、整形する前の HTML を渡す（依頼 440）。
function bestPart(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const body = doc.body;
    if (!body) return '';
    // 不要なタグを先に削除する。スクリプトなどの文字の量が、本文より多い場合があるためである。
    webDrop(body);
    const size = (n) => n.textContent.trim().length;
    const whole = size(body);
    // 名前の付いた本文は、十分に長いか、ページの文字の6割以上を占める場合に選ぶ。
    // 長さだけで判定すると、短いページで選ばれず、見出しと短い段落が失われるためである。
    const named = body.querySelector('article, [role="main"], main');
    if (named && (size(named) > 200 || size(named) > whole * 0.6)) return named.outerHTML;
    let best = body;
    let most = whole;
    for (const n of body.querySelectorAll('*')) {
        const len = size(n);
        // 複数のブロックをまとめている要素だけを候補にし、文字の量が6割以下になる要素は選ばない。
        // 長い段落を1つだけ選び、前後の見出しと段落が失われることを防ぐためである。
        if (len > most * 0.6 && len < most && holdsBlocks(n)) { best = n; most = len; }
    }
    return best === body ? body.innerHTML : best.outerHTML;
}

/// 複数のブロックをまとめている要素か（ページの本文を囲む `<div>` など）を返す。
/// `<br>` で行を区切ったページもあるため、改行が2つ以上ある `<div>` も含める。
function holdsBlocks(n) {
    if (!/^(?:DIV|SECTION|ARTICLE|MAIN|TD)$/.test(n.tagName)) return false;
    const blocks = [...n.children].filter((c) => !INLINE_TAGS.test(c.tagName));
    return blocks.length >= 2 || n.querySelectorAll(':scope > br').length >= 2;
}

/// 貼り付けた HTML を `webClean` で整形し、Markdown の文字に変換する（依頼 421）。`base` はコピー元の URL である。
/// 変換には、ファイルへの書き戻しと同じ `blockToMd` を使い、貼り付けと保存の結果をそろえる。
function webToMd(html, base) {
    const body = webClean(html, base);
    if (!body) return '';
    // 整形したあとの、最上位の要素の並びを文字にする。段落の無い文は、途中の書式とつなげて1つの段落にする。
    const out = innerBlocks(body).map((b) => b.md);
    // 連続する空行を1つにする。ほかのページには空の要素が多く、そのままでは、
    // 貼り付けたノートの大半が空行になる場合があるためである。
    return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/// 貼り付けた HTML を、amber が扱えるタグだけの形に整形する。
/// 表示画面には整形した HTML をそのまま挿入し、コード画面には `webToMd` で文字にして挿入する。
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

    // 画像を `![](…)` の文字に変換する。`inlineToMd` が `<img>` を書き出さないためである。
    // フォルダの容量が増えないように、画像はダウンロードせず、リンクのまま残す。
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

    // 囲むだけのタグを、内側から外す。外側から外すと、残った要素を調べ直すことになるためである。
    for (const n of [...body.querySelectorAll(WEB_PEEL)].reverse()) peel(n);
    stripAttrs(body);
    return body;
}

/// 貼り付けた HTML に残す属性。ほかのアプリの背景色などの書式は、表示画面に残さない（依頼 616）。
/// 保存すると消える書式を、貼り付けた直後だけ表示することを防ぐためである。
const KEEP_ATTR = new Set(['href', 'src', 'alt', 'colspan', 'rowspan', 'start', 'align']);
function stripAttrs(body) {
    for (const n of body.querySelectorAll('*')) {
        for (const name of [...n.getAttributeNames()]) {
            if (KEEP_ATTR.has(name)) continue;
            // コードブロックの言語（`class="language-rust"` など）は、書式ではなく内容の情報のため残す。
            if (name === 'class' && n.tagName === 'CODE') {
                const lang = /(?:^|\s)(language-[\w+-]+)/.exec(n.getAttribute('class') || '');
                if (lang) { n.setAttribute('class', lang[1]); continue; }
            }
            if (name === 'style') {
                // 文字の色だけは ambər の記法のため残す（`note::first_color`）。
                const color = /(?:^|;)\s*color\s*:\s*(#[0-9a-f]{6})\b/i
                    .exec(n.getAttribute('style') || '');
                // 黒は色として扱わない。Excel や Word は既定の文字にも `color:black` を付けるため、
                // 残すと、ノートの全体に色の記法が付く場合がある。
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

/// URL の `%E6%AC%A1` のような部分を、人が読める文字に戻す。
/// Markdown の `[文字](URL)` を壊す空白や丸括弧などを含む場合は、変換せずに返す。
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
