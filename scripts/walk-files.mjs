/* 総ざらいのうち、保存ディレクトリを2つにする項目と、外のファイルを開いて直す項目。
 * walk.mjs が順番の位置で読み込む。ウィンドウへ送る文字列の決まりは walk.mjs の先頭と同じ。 */
import { step, bad, tally, path, answering } from './walk-harness.mjs';

// 二十の四。保存ディレクトリを2つにして、追加・表示・作成・移動・同期・削除を確認する（依頼 511・乙）。
// 2つ目は walk.sh が作成した `NOTES2` を使う。`savePlaces` を差し替え、設定ファイルには書き込まない。
const NOTES2 = process.env.NOTES2 || '';
const DRIVE2 = process.env.DRIVE || '';
const drive2 = async (p, body) => {
    const r = await fetch(DRIVE2 + p, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
    return r.json();
};
if (NOTES2) {
    const P2 = JSON.stringify(NOTES2);
    await step('保存ディレクトリ：一つのときは、列に親の行が無い', `
        if (state.places.length !== 1) return '保存ディレクトリが ' + state.places.length + ' 個あります';
        if (document.querySelector('#rail .dest[data-kind="place"]')) return '親の行が表示されています';
        if (!CMDS.some((c) => c.id === 'places' && c.name === '保存ディレクトリの追加・変更・削除')) return '⚙ の名前が異なります';
        return true;`, true);
    await step('保存ディレクトリ：二つ目を追加すると、フォルダの段にそれぞれの親が並ぶ', `
        window.__savePlaces = savePlaces;
        savePlaces = () => { state.root = state.places[0].dir; };
        state.places.push({ name: '二つ目', dir: ${P2}, sync: 'none', at: '二つ目' });
        await rewatch();
        await reload({ quiet: true });
        const rows = [...document.querySelectorAll('#rail .dest[data-kind="place"]')].map((d) => d.querySelector('.nm').textContent);
        if (rows.join('/') !== state.places.map((p) => p.name).join('/')) return '親の行: ' + rows.join('/');
        if (!state.notes.some((n) => n.place === '二つ目' && n.title === '別口')) return '2つ目のノートが一覧に表示されていません';
        const b = state.books.find((x) => x === ${P2} + '/持ち帰り');
        if (!b) return '2つ目のフォルダがありません: ' + state.books.join(' / ');
        const d = [...document.querySelectorAll('#rail .dest[data-kind="book"]')].find((x) => x.dataset.what === b);
        if (!d || d.dataset.depth !== '1') return '2つ目のフォルダが一段下がっていません（' + (d && d.dataset.depth) + '）';
        // 1つ目の親の行には Drive のラベルがあり、2つ目には無いことを確認する。
        const badges = [...document.querySelectorAll('#rail .dest[data-kind="place"]')].map((x) => !!x.querySelector('.sy'));
        if (badges.join() !== 'true,false') return 'Drive のラベル: ' + badges.join();
        return true;`, true);
    await step('保存ディレクトリ：親の行を押すと、その中のノートだけが並ぶ', `
        const d = [...document.querySelectorAll('#rail .dest[data-kind="place"]')].find((x) => x.dataset.what === ${P2});
        d.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
        await new Promise((g) => setTimeout(g, 250));
        if (state.dest.kind !== 'place') return '行き先が ' + state.dest.kind;
        const shown = document.querySelectorAll('#rows .row').length;
        const want = state.notes.filter((n) => n.root === ${P2}).length;
        if (shown !== want) return shown + ' 本です（期待する値は ' + want + ' 本）';
        if (el('where').textContent !== '二つ目') return '見出しが ' + el('where').textContent;
        return true;`, true);
    await step('保存ディレクトリ：二つ目を見ながら作ると、二つ目に出来る', `
        const at = await newNote('二つ目の新しいノート');
        if (!at || !at.startsWith(${P2} + '/')) return '作成されたパス: ' + at;
        return true;`, true);
    await step('保存ディレクトリ：移す先の一覧は、保存ディレクトリの名前を頭に', `
        const names = bookChoices().map((c) => c.name);
        if (!names.includes('二つ目（トップページ）')) return names.join(' / ');
        if (!names.includes('二つ目 › 持ち帰り')) return names.join(' / ');
        if (!names.some((n) => n.endsWith(' › 仕事'))) return names.join(' / ');
        return true;`, true);
    await step('保存ディレクトリ：二つ目のノートを一つ目のフォルダへ移せる', `
        const to = state.root + '/仕事';
        const r = await moveOp(state.open.path, to);
        await reload({ quiet: true });
        if (!r.path.startsWith(to + '/')) return '移動先: ' + r.path;
        await openNote(r.path);
        if (state.open.place !== state.places[0].name) return '一覧の上では ' + state.open.place;
        return true;`, true);
    await step('保存ディレクトリ：親の行の右クリックに、同期先・名前・場所・外す', `
        const d = [...document.querySelectorAll('#rail .dest[data-kind="place"]')].find((x) => x.dataset.what === ${P2});
        d.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 200 }));
        await new Promise((g) => setTimeout(g, 250));
        const t = el('more').textContent;
        el('more').hidden = true;
        for (const w of ['同期先', '名前を変える', '場所を変更する', '外す', 'この中にフォルダを作る']) if (!t.includes(w)) return 'メニューに「' + w + '」がありません: ' + t;
        return true;`, true);
    if (DRIVE2) {
        await step('同期：二つ目を Drive にすると、運んだ列に保存ディレクトリの名前が付く', `
            state.places[1].sync = 'drive';
            drawSyncState();
            const r = await syncNow('手');
            if (!r) return '同期が実行されませんでした';
            if (r.trouble.length) return '同期の問題: ' + r.trouble[0];
            if (!r.places['二つ目'] || !r.places['二つ目'].up) return '2つ目の分がアップロードされていません: ' + JSON.stringify(r.places);
            const box = el('syncsay');
            if (box.hidden || !box.textContent.includes('二つ目:')) return '同期の状態の行: ' + box.textContent;
            return true;`, true);
        tally.ran += 1;
        {
            const there = await drive2('/_list');
            const rels = there.map((f) => String((f.appProperties || {}).rel || ''));
            if (!rels.includes('二つ目/別口.md') || !rels.includes('二つ目/持ち帰り/宿題.md')) {
                bad.push({ name: '同期：二つ目は向こうの ambər/二つ目/ の下', why: ['Drive 側の一覧: ' + rels.filter((r) => r.includes('二つ目') || r.includes('別口')).join(' / ')] });
            }
            if (rels.some((r) => r.startsWith('二つ目/仕事/'))) {
                bad.push({ name: '同期：一つ目のフォルダが二つ目に紛れない', why: ['二つ目/仕事/ が Drive 側にあります'] });
            }
        }
        // Drive の同期で競合した場合の処理（`syncPlace` の `clash`）を確認する（依頼 675・676・682）。
        // 外部からファイルが書き換わる項目（「同じ行」）は Drive を通らず、`clash` の処理を実行しない。
        await step('同期：Drive で同じ行を両方の端末が直すと、両方の行が残り、選択画面が表示される', `
            const LF = String.fromCharCode(10);
            const at = state.root + '/ぶつかり.md';
            await ask('write', { path: at, text: ['---', 'title: ぶつかり', '---', '',
                'ひとつめの行。', '合わせる行。', ''].join(LF), force: true });
            await reload({ quiet: true });
            const r = await syncNow('手');
            if (!r) return '同期が実行されませんでした';
            if (r.trouble.length) return '同期の問題: ' + r.trouble[0];
            return true;`, true);
        tally.ran += 1;
        {
            // 相手の端末が、Drive にあるノートの同じ行を修正する。
            const got = await drive2('/_get?rel=' + encodeURIComponent('ぶつかり.md'));
            const far = String(got.text || '').replace('合わせる行。', '向こうが直した行。');
            await drive2('/_put', { rel: 'ぶつかり.md', text: far, by: '太郎の Mac' });
        }
        await step('同期：Drive の競合では、両方の行を残して選択画面を表示する', `
            const LF = String.fromCharCode(10);
            const at = state.root + '/ぶつかり.md';
            // 自分の端末でも、同じ行を修正する。
            const was = (await ask('read', { path: at })).text;
            await ask('write', { path: at,
                text: was.replace('合わせる行。', 'こちらが直した行。') + LF + 'こちらで足した行。' + LF,
                force: true });
            await reload({ quiet: true });
            const r = await syncNow('手');
            if (!r) return '同期が実行されませんでした';
            if (r.trouble.length) return '同期の問題: ' + r.trouble[0];
            if (r.clash !== 1) return '競合が ' + r.clash + ' 件です（期待する値は 1）';
            const out = (await ask('read', { path: at })).text;
            if (!out.includes('こちらが直した行。')) return 'こちらの行が消えました';
            if (!out.includes('向こうが直した行。')) return '向こうの行が消えました（両方残るべきです）';
            if (!out.includes('こちらで足した行。')) return 'こちらが足した行が消えました';
            // 競合の情報は incomings から読む。incoming に入るのは、現在開いているノートの分だけである。
            const got = incomings[at];
            if (!got || !got.spots || got.spots.length !== 1) {
                return '競合した箇所が ' + (got && got.spots ? got.spots.length : 'なし') + ' か所です（期待する値は 1）';
            }
            if (got.who !== '太郎の Mac') return '相手の名前が ' + got.who + ' です';
            delete incomings[at];
            await ask('delete', { path: at });
            await reload({ quiet: true });
            return true;`, true);
        await step('同期：ふだんの一行には、保存ディレクトリの名前が出ない', `
            syncFresh = null; drawSyncState();
            const t = el('syncmark').textContent;
            if (t.includes('二つ目')) return t;
            if (!t.includes('同期しています')) return t;
            return true;`, true);
        await step('同期：二つ目を「同期しない」に戻すと、一つ目だけを運ぶ', `
            state.places[1].sync = 'none';
            const r = await syncNow('手');
            if (!r) return '同期が実行されませんでした';
            if (Object.keys(r.places).join() !== state.places[0].name) return Object.keys(r.places).join();
            return true;`, true);
    }
    await step('同期の様子：どの保存ディレクトリも「同期しない」なら、灰色の一行と「同期先を選ぶ」', `
        const was = state.places.map((p) => p.sync);
        for (const p of state.places) p.sync = 'none';
        drawSyncState();
        const m = el('syncmark');
        const out = !m.hidden && m.textContent.includes('同期していません') && m.textContent.includes('同期先を選ぶ') && el('syncsay').hidden;
        state.places.forEach((p, i) => { p.sync = was[i]; });
        drawSyncState();
        return out ? true : (m.hidden ? '1行の表示が出ていません' : m.textContent);`, true);
    await step('保存ディレクトリ：外すと、一覧からも列からも消える（ファイルは残る）', answering(
        `placeDrop(state.places[1]);`,
        `savePlaces = window.__savePlaces;
        if (state.places.length !== 1) return '保存ディレクトリが ' + state.places.length + ' 個あります';
        if (document.querySelector('#rail .dest[data-kind="place"]')) return '親の行が残っています';
        if (state.notes.some((n) => n.root === ${P2})) return '2つ目のノートが一覧に残っています';
        return true;`), true);
}

// 十九の三。amber のフォルダの外にあるファイルを1本だけ開く（依頼 658）。ノートの一覧とタブには追加しない。
await step('外から開く：お知らせ欄に「元のファイルを直しています」とパスが表示される', `
    const out = state.root.split('/').slice(0, -1).join('/') + '/外の試し.md';
    await ask('write', { path: out, text: ['# 外の試し', '', 'これは amber のフォルダの外にあります。'].join(String.fromCharCode(10)), force: true });
    await openGuest(out);
    const bar = el('guestbar');
    const what = bar.querySelector('.what').textContent;
    const where = el('guestwhere').textContent;
    const shut = el('guestclose').hidden;
    if (bar.hidden) return 'お知らせ欄が表示されていません';
    if (what !== '元のファイルを直しています') return 'お知らせ欄: ' + what;
    if (!where.includes('外の試し.md')) return 'パス: ' + where;
    if (shut) return '「閉じる」がありません';
    // ノートの一覧には追加されていないことを確認する。
    if (state.notes.some((n) => n.path === out)) return 'ノートの一覧に表示されています';
    await closeGuest();
    return true;`, true);
await step('外から開く：開いている間は自動保存を止める（他人のファイルを確認なしで書き換えない）', `
    const out = state.root.split('/').slice(0, -1).join('/') + '/外の試し.md';
    const was = autoSave;
    autoSave = true;
    await openGuest(out);
    const inside = autoSave;
    await closeGuest();
    const after = autoSave;
    autoSave = was;
    if (inside !== false) return '外部のファイルを開いているあいだ、自動保存が有効のままです';
    if (after !== true) return '閉じたあと、自動保存が元に戻っていません';
    return true;`, true);
await step('外から開く：.txt は「コード」の画面で開く', `
    const out = state.root.split('/').slice(0, -1).join('/') + '/外の試し.txt';
    await ask('write', { path: out, text: ['# これは見出しではない', '* これも箇条ではない'].join(String.fromCharCode(10)), force: true });
    const wasView = view;
    await openGuest(out);
    const now = view;
    await closeGuest();
    view = wasView;
    applyView();
    if (now !== 'write') return '画面: ' + now;
    return true;`, true);
await step('外から開く：取り込むと、元のファイルは削除され、.md のノートとして追加される', `
    const out = state.root.split('/').slice(0, -1).join('/') + '/取り込む試し.md';
    await ask('write', { path: out, text: ['たまご', 'ぎゅうにゅう'].join(String.fromCharCode(10)), force: true });
    await openGuest(out);
    if (el('guestadopt').hidden) return 'Markdown なのに「取り込む」が表示されていません';
    const got = await ask('adopt', { path: out, to: state.places[0].dir });
    await closeGuest();
    await reload({ quiet: true });
    if (!got.path.endsWith('取り込む試し.md')) return '取り込み先: ' + got.path;
    // 元のファイルが削除されていることを確認する。
    let gone = false;
    try { await ask('read', { path: out }); } catch { gone = true; }
    if (!gone) return '元のファイルが残っています';
    // 取り込んだノートは、ノートの一覧に表示される。
    if (!state.notes.some((n) => n.path === got.path)) return 'ノートの一覧に表示されていません';
    await ask('delete', { path: got.path });
    await reload({ quiet: true });
    return true;`, true);

// 十九の四。Markdown 以外のテキスト（`.py`・`.log` など）も開いて修正できることを確認する（依頼 668）。
// 表示画面では開かない。保存すると書式が変換され、動かないコードになるためである（依頼 666）。
await step('ほかの形：.py はコード画面で開き、Python として色が付く', `
    const out = state.root.split('/').slice(0, -1).join('/') + '/つくえ.py';
    const src = ['#!/usr/bin/env python3', '', 'def main():', '    # これは見出しではない',
        '    # * これも箇条ではない', '    return 1', ''].join(String.fromCharCode(10));
    await ask('write', { path: out, text: src, force: true });
    const wasView = view;
    await openGuest(out);
    await new Promise((g) => setTimeout(g, 400));
    const now = view;
    const lang = editor.getModel().getLanguageId();
    const adopt = el('guestadopt').hidden;
    await closeGuest();
    view = wasView; applyView();
    if (now !== 'write') return '画面: ' + now;
    if (lang !== 'python') return '言語: ' + lang;
    if (!adopt) return '「取り込む」が表示されています';
    return true;`, true);
await step('ほかの形：.py は表示画面に行かせない', `
    const out = state.root.split('/').slice(0, -1).join('/') + '/つくえ.py';
    const wasView = view;
    await openGuest(out);
    await new Promise((g) => setTimeout(g, 400));
    await setView('read');
    await new Promise((g) => setTimeout(g, 400));
    const afterRead = view;
    await setView('split');
    await new Promise((g) => setTimeout(g, 400));
    const afterSplit = view;
    await closeGuest();
    view = wasView; applyView();
    if (afterRead !== 'write') return '表示画面へ切り替えられてしまいました: ' + afterRead;
    if (afterSplit !== 'write') return '並べて表示へ切り替えられてしまいました: ' + afterSplit;
    return true;`, true);
await step('ほかの形：.py は開いて保存しても、一字も変わらない', `
    const out = state.root.split('/').slice(0, -1).join('/') + '/つくえ.py';
    const before = (await ask('read', { path: out })).text;
    await openGuest(out);
    await new Promise((g) => setTimeout(g, 400));
    // 保存が実行されたことを、ファイルの記録（更新日時を含む）の変化と、未保存の印が消えたことで確認する。
    const stampOf = async () => JSON.stringify((await ask('read', { path: out })).stamp);
    const was = await stampOf();
    state.dirty = true;
    await save();
    const saved = !state.dirty && await stampOf() !== was;
    await new Promise((g) => setTimeout(g, 600));
    await closeGuest();
    const after = (await ask('read', { path: out })).text;
    if (!saved) return '保存が実行されていません';
    if (after !== before) return '変わりました: ' + JSON.stringify(after.slice(0, 120));
    return true;`, true);
await step('ほかの形：フォルダは開かない', `
    const dir = state.places[0].dir;
    const was = state.open && state.open.path;
    await openGuest(dir);
    await new Promise((g) => setTimeout(g, 500));
    const now = state.open && state.open.path;
    if (state.guest) { await closeGuest(); }
    if (now === dir) return 'フォルダを開いてしまいました';
    return true;`, true);

// 十九の五。コピーと貼り付けの往復で、文字が変わらないことを確認する（依頼 669）。
// Monaco が色を付けたコードブロックは、空白が U+00A0、タブが空白4つになり、そのままコピーすると動かないコードになる。
await step('コピー：コードブロックを選択してコピーすると、空白もタブも元のまま', `
    const LF = String.fromCharCode(10);
    const TAB = String.fromCharCode(9);
    const NB = String.fromCharCode(160);
    const F = String.fromCharCode(96, 96, 96);
    const at = state.root + '/転記の試し.md';
    const src = ['---', 'title: 転記の試し', '---', '', '# 転記', '', F + 'python',
        'def f(x):', '    if x > 0:', '        return x * 2', TAB + 'return 0', F, ''].join(LF);
    await ask('write', { path: at, text: src, force: true });
    await reload({ quiet: true });
    await openNote(at);
    await setView('read');
    await new Promise((g) => setTimeout(g, 1200));
    const box = el('read');
    const rg = document.createRange(); rg.selectNodeContents(box);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg); box.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', sel.toString());
    const bag = document.createElement('div'); bag.append(rg.cloneContents());
    dt.setData('text/html', bag.innerHTML);
    box.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
    const got = dt.getData('text/plain');
    sel.removeAllRanges();
    await ask('delete', { path: at });
    await reload({ quiet: true });
    if (got.includes(NB)) return '改行されない空白（U+00A0）が ' + (got.split(NB).length - 1) + ' 個あります';
    if (!got.includes(TAB + 'return 0')) return 'タブが空白になっています';
    if (!got.includes('def f(x):' + LF + '    if x > 0:')) return 'コードブロックの改行が削除されています';
    if (got.includes('コピー')) return 'コードブロックのラベルが混ざっています';
    return true;`, true);

// 貼り付けた `&nbsp;` が、通常の空白で入ることを確認する。Word などは、インデントと空の段落を `&nbsp;` で作る。
// 残すと、画面では空白と区別できず、コピーしたコードが動かない。
await step('貼る：よそから来た切れない空白は、ふつうの空白で入る', `
    const LF = String.fromCharCode(10);
    const NB = String.fromCharCode(160);
    const at = state.root + '/貼りの試し.md';
    await ask('write', { path: at, text: ['---', 'title: 貼りの試し', '---', '', '先頭の行', ''].join(LF), force: true });
    await reload({ quiet: true });
    await openNote(at);
    await setView('read');
    await new Promise((g) => setTimeout(g, 700));
    const box = el('read');
    const p = [...box.children].find((n) => n.tagName === 'P') || box.lastElementChild;
    const rg = document.createRange(); rg.selectNodeContents(p); rg.collapse(false);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg); box.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', '');
    dt.setData('text/html', '<div><div>' + NB + NB + 'def f(x):</div>'
        + '<div>' + NB + NB + NB + NB + 'return x</div></div>');
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    await new Promise((g) => setTimeout(g, 500));
    state.dirty = true;
    await save();
    await new Promise((g) => setTimeout(g, 600));
    const back = (await ask('read', { path: at })).text;
    await ask('delete', { path: at });
    await reload({ quiet: true });
    if (back.includes(NB)) return '改行されない空白（U+00A0）が ' + (back.split(NB).length - 1) + ' 個残りました';
    if (!back.includes('def f(x):')) return '貼り付けた内容が消えました';
    return true;`, true);

// 貼り付けた行の先頭の空白とタブを削除することを確認する（依頼 673）。残すと、Chromium が U+00A0 に置き換える。
// コードブロックの中へ貼り付ける場合は、行頭の空白が意味を持つため、削除しない。
await step('貼る：行頭のタブや空白は落ちる。ただし枠の中は残る', `
    const LF = String.fromCharCode(10);
    const TAB = String.fromCharCode(9);
    const NB = String.fromCharCode(160);
    const F = String.fromCharCode(96, 96, 96);
    const at = state.root + '/行頭の試し.md';
    await ask('write', { path: at, text: ['---', 'title: 行頭の試し', '---', '',
        '先頭の行', '', F + 'python', 'def f(x):', F, ''].join(LF), force: true });
    await reload({ quiet: true });
    await openNote(at);
    await setView('read');
    await new Promise((g) => setTimeout(g, 900));
    const box = el('read');
    const paste = (node, text, toEnd) => {
        const rg = document.createRange();
        rg.selectNodeContents(node);
        rg.collapse(!toEnd);
        const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg); box.focus();
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    };
    const p = [...box.children].find((n) => n.tagName === 'P');
    if (!p) return '段落が見つかりません';
    paste(p, '一行目' + LF + TAB + 'タブ始まり' + LF + '  空白始まり', true);
    await new Promise((g) => setTimeout(g, 400));
    const pre = box.querySelector('pre > code');
    if (!pre) return 'コードブロックが見つかりません';
    paste(pre, LF + '    return x', true);
    await new Promise((g) => setTimeout(g, 400));
    state.dirty = true;
    await save();
    await new Promise((g) => setTimeout(g, 700));
    const back = (await ask('read', { path: at })).text;
    await ask('delete', { path: at });
    await reload({ quiet: true });
    if (back.includes(NB)) return '改行されない空白（U+00A0）が ' + (back.split(NB).length - 1) + ' 個残りました';
    for (const w of ['タブ始まり', '空白始まり']) {
        const row = back.split(LF).find((x) => x.includes(w));
        if (row === undefined) return '貼り付けた内容が消えました: ' + w;
        // 行頭に残る空白は、半角空白・タブ・全角空白（U+3000）のどれも失敗とする。
        if ([' ', TAB, String.fromCharCode(0x3000)].includes(row[0])) return '文章の行頭の空白が削除されていません: ' + JSON.stringify(row);
    }
    if (!back.includes('    return x')) return 'コードブロックの中のインデントまで削除されました';
    return true;`, true);
