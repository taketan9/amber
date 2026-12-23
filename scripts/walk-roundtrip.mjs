/* 総ざらいのうち、往復・ほかの形・大きいノート・2か所からの書き換えで、ノートが壊れないかの項目。
 * walk.mjs が順番の位置で読み込み、大きいノートの所要時間（times）を受け取る。 */
import { readFileSync, writeFileSync } from 'node:fs';
import { step, bad, tally, sleep, NOTES, path } from './walk-harness.mjs';

/* 十七。操作したあと、ノートが壊れていないか。何もしない往復では、文字が1文字も変わらないことを確認する。
 * 画面を切り替えただけで文字列が変わると、同期しているフォルダでは変更として同期先へ送られるためである。 */

/// 往復の前の操作の結果として、本文に入る文字列。操作が実行されないと「何もしない往復」と同じ試験になるため、
/// 本文に無い場合は失敗とする。
const PROOF = {
    '一文字打ってから': 'つづき。あ',
    'セルを押してから': '- [x] 押す項目',
    '絵文字を入れてから': 'つづき。🎉',
    '絵の大きさを変えてから': '![amber の印 w:400px](attachments/amber.png)',
    'ブラウザから貼ってから': '### 貼った見出し',
};
/// 画面を切り替えて、文字列が変わっていないかを確認する。
const trip = (name, prepare) => step('往復：' + name, `
    await openNote(${path('往復.md')});
    // 毎回、元の文字列に戻してから始める。前の往復で変わったノートを使うと、
    // 変わったもの同士を比較して「変わっていません」と判定するためである。
    if (window.__pristine === undefined) {
        window.__pristine = whole();
    } else if (whole() !== window.__pristine) {
        setView('write');
        await new Promise((g) => setTimeout(g, 250));
        loading = true;
        editor.setValue(state.head ? window.__pristine.slice(state.head.length) : window.__pristine);
        loading = false;
        state.dirty = true;
        await save();
    }
    setView('read');
    await new Promise((g) => setTimeout(g, 600));
    ${prepare || ''}
    const was = whole();
    const proof = ${JSON.stringify(PROOF[name] || '')};
    if (proof && window.__pristine.includes(proof)) return '操作の前から本文にあります: ' + proof;
    if (!was.includes(proof)) return '操作の結果が本文に入っていません: ' + proof;
    for (let i = 0; i < 3; i += 1) {
        setView('write');
        await new Promise((g) => setTimeout(g, 250));
        setView('read');
        await new Promise((g) => setTimeout(g, 400));
        // 入力したときと同じイベントを送り、表示画面の文字列をノートへ書き戻させる。
        // 画面を切り替えるだけでは書き戻しが実行されず、往復の結果を確認できないためである。
        el('read').dispatchEvent(new Event('input'));
        await new Promise((g) => setTimeout(g, 1100));
    }
    const now = whole();
    if (now === was) return true;
    // 原因を調べられるように、変わった行を報告する。送る文字列の中には円記号を書けないため、
    // 改行は文字コードで作る（円記号で書くと、送る文字列が途中で改行される）。
    const nl = String.fromCharCode(10);
    const a = was.split(nl);
    const b = now.split(nl);
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        if (a[i] !== b[i]) return (i + 1) + ' 行目: ' + JSON.stringify(a[i]) + ' → ' + JSON.stringify(b[i]);
    }
    return '行数が異なります（' + a.length + ' → ' + b.length + '）';`, true);

await trip('何もしないで三往復');
await trip('並べて表示をはさむ', `
    setView('split');
    await new Promise((g) => setTimeout(g, 400));
    setView('read');
    await new Promise((g) => setTimeout(g, 400));`);
await trip('一文字打ってから', `
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el('read').focus();
    document.execCommand('insertText', false, 'あ');
    await new Promise((g) => setTimeout(g, 1200));`);
// 往復.md にはチェックボックスが無いため、押下する項目を末尾に加えてから始める。
await trip('セルを押してから', `
    const lf = String.fromCharCode(10);
    editor.setValue(editor.getValue() + lf + '- [ ] 押す項目' + lf);
    state.dirty = true;
    await save();
    readStale();
    await drawRead();
    const tick = el('read').querySelector('.box');
    if (!tick) return 'チェックボックスがありません';
    tick.click();
    await new Promise((g) => setTimeout(g, 1200));`);
await trip('絵文字を入れてから', `
    // caret を置いてから一覧を開く。利用者の操作と同じ順番にし、記録した caret の位置に入ることを確認するためである。
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el('read').focus();
    document.dispatchEvent(new Event('selectionchange'));
    await openEmoji();
    el('emojifind').value = 'おめでとう'; drawFaces();
    document.querySelector('#emojigrid button').click();
    closeEmoji();
    await new Promise((g) => setTimeout(g, 1200));`);
await trip('絵の大きさを変えてから', `
    const f = el('read').querySelector('figure');
    if (!f) return '画像がありません';
    await readSourceEdit(async (md) =>
        (await ask('imgsize', { line: md, width: '400px' })).line, f);
    await new Promise((g) => setTimeout(g, 800));`);
await trip('ブラウザから貼ってから', `
    const r0 = el('read');
    const p = [...r0.children].find((n) => n.tagName === 'P');
    const rg = document.createRange(); rg.selectNodeContents(p); rg.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(rg);
    r0.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', '見出し');
    dt.setData('text/html', '<h3>貼った見出し</h3><ul><li>一つ</li></ul>');
    r0.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    await new Promise((g) => setTimeout(g, 1200));`);
// 改行のある段落を引用にしても Markdown は変わらないため、「記号を付けてから」は `PROOF` に書いていない。
await trip('記号を付けてから', `
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el('read').focus();
    MARKS.flat().find((m) => m[0] === '引用')[2]();
    await new Promise((g) => setTimeout(g, 1200));`);

// ノートを切り替えても内容が混ざらないことを、実際のアプリで確認する（関数だけの試験は `switch-test`）。
await step('往復：ノートを替えても混ざらない', `
    await openNote(${path('よくばり.md')});
    setView('write');
    await new Promise((g) => setTimeout(g, 300));
    const a = whole();
    await openNote(${path('買い物.md')});
    await new Promise((g) => setTimeout(g, 400));
    const b = whole();
    await openNote(${path('よくばり.md')});
    await new Promise((g) => setTimeout(g, 400));
    if (whole() !== a) return 'よくばりの文字が変わりました';
    await openNote(${path('買い物.md')});
    await new Promise((g) => setTimeout(g, 400));
    if (whole() !== b) return '買い物の文字が変わりました';
    setView('read');
    return true;`, true);

/* 十八。CRLF・BOM・Shift_JIS のノートを、読み込んだときの形のまま書き戻すか（依頼 429）。
 * core の試験とは別に、デスクトップ版で入力・保存したあとのファイルのバイトを確認する。 */
const SHAPES = [
    ['改行CRLF.md', (b) => b.includes('\r\n'), 'CRLF が LF になりました'],
    ['BOM付き.md', (b) => b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf, 'BOM が削除されました'],
    // Shift_JIS で確認する。「本」は Shift_JIS では 0x96 0x7b で、UTF-8 には出ない並びのため。
    ['日本語SJIS.md', (b) => b.includes(Buffer.from([0x96, 0x7b])), 'Shift_JIS が UTF-8 になりました'],
];
for (const [name, ok, why] of SHAPES) {
    // イベントを送るだけでなく、実際に1文字入力する。
    // 文字列が同じ場合は保存が実行されず、不具合があっても試験が失敗しないためである。
    await step('形を保つ：' + name, `
        await openNote(state.root + '/' + ${JSON.stringify(name)});
        // ノートを開けたことを先に確認する。開けなかった場合は前のノートが開いたままになり、
        // 前のノートに入力して「通った」と判定するためである。
        if (!state.open || !state.open.path.endsWith(${JSON.stringify(name)})) {
            return '一覧にありません（開けませんでした）';
        }
        setView('read');
        await new Promise((g) => setTimeout(g, 500));
        const p = [...el('read').children].find((n) => n.tagName === 'P');
        const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        el('read').focus();
        document.execCommand('insertText', false, 'あ');
        await new Promise((g) => setTimeout(g, 1500));
        return whole().includes('本文です。あ');`, true);
    if (!NOTES) continue;
    tally.ran += 1;
    try {
        const bytes = readFileSync(NOTES + '/' + name);
        if (!ok(bytes)) bad.push({ name: 'バイト：' + name, why: [why] });
    } catch (e) {
        bad.push({ name: 'バイト：' + name, why: ['読み込めません: ' + e.message] });
    }
}

/* 十九。一万二千行のノートで、開く・画面を切り替える・入力する・保存する処理が、時間の上限に収まるか（依頼 431）。
 * 上限は、利用者が待てる時間で決める（開くのに3秒かかる場合は失敗とする）。 */

/// 測った時間。処理が遅くなっていく傾向を確認できるように、試験が通った場合も表示する。
export const times = [];
const timed = (name, limit, src) => step('大きいノート：' + name, `
    const t0 = performance.now();
    ${src}
    return Math.round(performance.now() - t0);`, (ms) => {
    if (typeof ms !== 'number') return String(ms);
    times.push(`${name}: ${ms} ミリ秒（上限は ${limit}）`);
    return ms < limit ? true : `${ms} ミリ秒かかりました（上限は ${limit}）`;
});

await timed('開く', 3000, `
    await openNote(${path('大きいノート.md')});
    if (!state.open || !state.open.path.endsWith('大きいノート.md')) return 'ノートを開けません';
    setView('read');
    await new Promise((g) => setTimeout(g, 100));`);
await timed('コード画面へ', 2000, `setView('write'); await new Promise((g) => setTimeout(g, 100));`);
await timed('表示の画面へ', 3000, `setView('read'); await new Promise((g) => setTimeout(g, 100));`);
// 入力してから、自動保存がファイルに書き込み終わるまでの時間を計測する。
await timed('打って保存する', 3000, `
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el('read').focus();
    document.execCommand('insertText', false, '打鍵の試し');
    let there = false;
    while (!there && performance.now() - t0 < 6000) {
        await new Promise((g) => setTimeout(g, 100));
        there = (await ask('read', { path: state.open.path })).text.includes('打鍵の試し');
    }
    if (!there) return '入力した文字がファイルにありません（' + el('state').textContent + '）';`);
await step('大きいノート：目次も出る', `
    if (!tocOn) toggleToc();
    await new Promise((g) => setTimeout(g, 1500));
    const n = el('toc').querySelectorAll('.h').length;
    if (tocOn) toggleToc();
    return n > 100;`, true);

/* 二十。同じノートを2か所から書き換える（依頼 433）。どちらの変更も削除されないことを確認する。
 * 総ざらいが相手の端末の役を担い、デスクトップ版で開いたままのノートのファイルを直接書き換える。 */
await step('混ぜる：開く', `
    await openNote(${path('混ぜる.md')});
    if (!state.open || !state.open.path.endsWith('混ぜる.md')) return 'ノートを開けません';
    setView('write');
    await new Promise((g) => setTimeout(g, 400));
    return whole().includes('はじめの行');`, true);

if (NOTES) {
    // 相手の端末が、末尾に1行追加した。
    tally.ran += 1;
    try {
        const at = NOTES + '/混ぜる.md';
        const was = readFileSync(at, 'utf8');
        writeFileSync(at, was.replace('おわりの行。', 'おわりの行。\n\n向こうが足した行。'));
    } catch (e) {
        bad.push({ name: '混ぜる：横から書き換える', why: [e.message] });
    }
    await sleep(900);
}

await step('混ぜる：こちらでも打って、両方残る', `
    // デスクトップ版では先頭の行に追加する。相手の端末と同じ行を変更しないようにするためである。
    const was = whole();
    const now = was.replace('はじめの行。', 'はじめの行。こちらが足した文字。');
    loading = true;
    editor.setValue(state.head ? now.slice(state.head.length) : now);
    loading = false;
    state.dirty = true;
    await save();
    await new Promise((g) => setTimeout(g, 1200));
    const out = whole();
    if (!out.includes('こちらが足した文字')) return 'こちらの文字が消えました';
    if (!out.includes('向こうが足した行')) return '向こうの行が消えました';
    return true;`, true);

if (NOTES) {
    tally.ran += 1;
    try {
        const got = readFileSync(NOTES + '/混ぜる.md', 'utf8');
        if (!got.includes('こちらが足した文字') || !got.includes('向こうが足した行')) {
            bad.push({ name: '混ぜる：ファイルにも両方ある',
                why: ['ファイルには片方しかありません: ' + JSON.stringify(got.slice(0, 200))] });
        }
    } catch (e) {
        bad.push({ name: '混ぜる：ファイルにも両方ある', why: [e.message] });
    }
}

/* 二十の一の二。同じ行を両方で修正した場合は、両方を残し、競合の選択ボタンで利用者が選択する（依頼 487）。
 * 選択すると片方が消え、お知らせ欄も消える。別々の箇所を修正した場合は、確認なしで統合する。 */

// デスクトップ版を入力途中の状態にしてから、相手の端末が書き込む。入力途中でない場合、
// デスクトップ版は外部での変更を確認なしで読み込み直し（依頼 480）、競合が起きない。
await step('同じ行：こちらで同じ行を入力途中にする', `
    const was = whole();
    if (!was.includes('おわりの行。')) return '「おわりの行。」が見当たりません';
    const now = was.replace('おわりの行。', 'おわりの行。こちらが直した。');
    loading = true;
    editor.setValue(state.head ? now.slice(state.head.length) : now);
    loading = false;
    state.dirty = true;
    return true;`, true);
if (NOTES) {
    tally.ran += 1;
    try {
        const at = NOTES + '/混ぜる.md';
        const was = readFileSync(at, 'utf8');
        writeFileSync(at, was.replace('おわりの行。', 'おわりの行。向こうが直した。'));
    } catch (e) {
        bad.push({ name: '同じ行：横から書き換える', why: [e.message] });
    }
    await sleep(2800);
}
await step('同じ行：保存すると両方残り、お知らせ欄と選択ボタンが出る', `
    state.dirty = true;
    await save();
    await new Promise((g) => setTimeout(g, 1500));
    const out = whole();
    if (!out.includes('おわりの行。こちらが直した。')) return 'こちらの行が消えました';
    if (!out.includes('おわりの行。向こうが直した。')) return '向こうの行が消えました（両方残るべきです）';
    if (!incoming || !incoming.spots || incoming.spots.length !== 1) {
        return '競合した箇所が ' + (incoming && incoming.spots ? incoming.spots.length : 'なし') + ' か所です（期待する値は 1）';
    }
    if (el('band').hidden) return 'お知らせ欄が表示されていません';
    if (!el('band').textContent.includes('か所')) return 'お知らせ欄に箇所の数が表示されていません: ' + el('band').textContent;
    setView('read');
    await new Promise((g) => setTimeout(g, 700));
    const g = el('read').querySelector('.gadget');
    if (!g) return '表示画面に競合の選択ボタンが表示されていません';
    if (!g.querySelector('button')) return '競合の選択ボタンの領域にボタンがありません';
    // 競合の選択ボタンの文字が、Markdown への書き戻しに混ざらないことを確認する。
    const back = paperToMd(el('read'), state.head);
    if (back === null) return '競合の選択ボタンを置いたら Markdown に戻せなくなりました';
    if (back.includes('の変更を反映する')) return '競合の選択ボタンの文字が本文に混ざります';
    return true;`, true);
await step('同じ行：「この端末の変更を反映する」を押下すると、同期先の行が消えてお知らせ欄も消える', `
    const g = el('read').querySelector('.gadget');
    if (!g) return '競合の選択ボタンがありません';
    g.querySelector('button[data-w="ours"]').click();
    await new Promise((g) => setTimeout(g, 1500));
    const out = whole();
    if (out.includes('おわりの行。向こうが直した。')) return '向こうの行が残っています';
    if (!out.includes('おわりの行。こちらが直した。')) return 'こちらの行まで消えました';
    if (el('read').querySelector('.gadget')) return '競合の選択ボタンが残っています';
    if (!el('band').hidden && el('band').textContent.includes('か所')) return 'お知らせ欄が「か所」のまま残っています';
    return true;`, true);
if (NOTES) {
    tally.ran += 1;
    try {
        const got = readFileSync(NOTES + '/混ぜる.md', 'utf8');
        if (got.includes('向こうが直した') || !got.includes('こちらが直した')) {
            bad.push({ name: '同じ行：ファイルにも選んだほうだけ', why: ['ファイル: ' + JSON.stringify(got.slice(0, 200))] });
        }
    } catch (e) {
        bad.push({ name: '同じ行：ファイルにも選んだほうだけ', why: [e.message] });
    }
}

/* 二十の二。2台の端末で同じフォルダを編集する（依頼 479） */

if (NOTES) {
    // 相手の端末の役は node のスクリプトが担い、iPhone と同じようにファイルへ直接書き込む。
    // 各項目のスクリプトはデスクトップ版の中で実行され、ファイルを直接書き込めないためである。
    const other = NOTES + '/二台目.md';
    const wrote = (line) => writeFileSync(other,
        '---\ncreated: 2026-09-05\n---\n# 二台目\n\n' + line + '\n');

    wrote('はじめの文字。');
    await sleep(1800);

    await step('二台目：向こうが置いたノートが、こちらに出る', `
        const n = state.notes.find((x) => x.title === '二台目');
        if (!n) return '置いたノートが一覧に表示されません';
        await openNote(n.path);
        await new Promise((g) => setTimeout(g, 1200));
        return whole().includes('はじめの文字') ? true : 'ノートを開けていません';
    `, true);

    wrote('向こうが直した文字。');
    await sleep(2500);

    await step('二台目：開いているノートが外で変わったら、読み込み直す', `
        // 古い内容のまま残っていないことを確認する。通知が無いため、利用者が古い内容だと知る手段は無い。
        const now = whole();
        return now.includes('向こうが直した文字')
            ? true : '古い内容のまま残っています: ' + JSON.stringify(now.slice(0, 120));
    `, true);

    await step('二台目：こちらで保存する', `
        loading = true;
        editor.setValue('# 二台目\\n\\nこちらで保存した文字。\\n');
        loading = false;
        state.dirty = true;
        await save();
        await new Promise((g) => setTimeout(g, 2000));
        // 「最後に自分で書き込んだパス」（lastWrote）が消えていることを確認する。
        // 残っていると、同じノートの外部での変更を、自分の保存として無視し続けるためである。
        return lastWrote ? '自分の保存による変更の検出を、まだ待っています' : true;
    `, true);

    wrote('保存のあとに向こうが直した。');
    await sleep(2500);

    await step('二台目：自分が保存したあとでも、向こうの直しは反映される', `
        return whole().includes('保存のあとに向こうが直した')
            ? true : '保存したノートは、そのあとずっと無視されます';
    `, true);

    await step('二台目：入力途中の文字を置く', `
        loading = true;
        editor.setValue('# 二台目\\n\\nいま打ちかけの文字。\\n');
        loading = false;
        state.dirty = true;
        return true;
    `, true);

    wrote('外から横取り。');
    await sleep(2800);

    await step('二台目：入力途中の文字を、外から消させない', `
        // 入力しているあいだは、外部の変更で画面を書き換えず、相手の文字はファイルに残したまま待つ。
        // 入力中の文字が、利用者の操作なしに別の文字へ変わるのを防ぐためである。
        return whole().includes('いま打ちかけの文字')
            ? true : '入力していた文字が消えました';
    `, true);

    await step('二台目：保存したときに、両方とも残る', `
        // 両方の内容は保存のときに統合する。どちらの内容も失われないことを確認する。
        state.dirty = true;
        await save();
        await new Promise((g) => setTimeout(g, 2000));
        const now = whole();
        if (!now.includes('いま打ちかけの文字')) return '入力していた文字が消えました';
        if (!now.includes('外から横取り')) return '向こうの文字が消えました';
        return true;
    `, true);
}
