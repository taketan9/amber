/* 総ざらいのうち、往復・ほかの形・大きいノート・2か所からの書き換えで、ノートが壊れないかの項目。
 * walk.mjs が順番の位置で読み込み、大きいノートの所要時間（times）を受け取る。 */
import { readFileSync, writeFileSync } from 'node:fs';
import { step, bad, tally, sleep, NOTES, path } from './walk-harness.mjs';

/* 十七。**操作したあと、ノートが壊れていないか**
 *
 * この総ざらいで最も重要な確認である。**画面を切り替えただけで文字列が変わる**不具合
 * （段落の改行が空白に、`*` の箇条書きが `-` に、`1. 1.` が `1. 2.` に変わる など）が起きると、
 * 同期しているフォルダでは、その変更がすべて差分として同期先へ送られるため。
 *
 * 確認するのは1つである。**何もしない往復では、文字が一文字も変わらない。**
 */

/// 画面を切り替えて、文字列が変わっていないかを確認する。
const trip = (name, prepare) => step('往復：' + name, `
    await openNote(${path('往復.md')});
    // **毎回、元の文字列から始める。** 前の往復が変えてしまったノートで次の往復を実行すると、
    // 変わったもの同士を比較して「変わっていません」と判定するため。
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
    for (let i = 0; i < 3; i += 1) {
        setView('write');
        await new Promise((g) => setTimeout(g, 250));
        setView('read');
        await new Promise((g) => setTimeout(g, 400));
        // **書き戻しを、必ず1回実行する。**
        //
        // 画面を切り替えるだけでは書き戻しが実行されないため、切り替えるだけの往復では何も確認できない
        // （前後の空白を削除する不具合を入れても、試験が失敗しない）。そのため、利用者が1文字入力したときと
        // 同じイベントを送り、表示画面の文字列をノートへ書き戻させる。
        el('read').dispatchEvent(new Event('input'));
        await new Promise((g) => setTimeout(g, 1100));
    }
    const now = whole();
    if (now === was) return true;
    // どこが変わったかを報告する。「変わりました」だけでは原因を調べられないため。
    //
    // **改行は文字コードで書く。** ここはウィンドウへ送る文字列（テンプレート）の中のため、
    // 円記号で書くと総ざらいの側で実際の改行になり、送る文字列が途中で切れるため。
    // 逆引用符も同じ理由で書けない（そこでテンプレートが閉じるため）。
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
await trip('セルを押してから', `
    const tick = el('read').querySelector('.box');
    if (tick) tick.click();
    await new Promise((g) => setTimeout(g, 1200));`);
await trip('絵文字を入れてから', `
    await openEmoji();
    el('emojifind').value = 'おめでとう'; drawFaces();
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el('read').focus();
    document.querySelector('#emojigrid button').click();
    closeEmoji();
    await new Promise((g) => setTimeout(g, 1200));`);
await trip('絵の大きさを変えてから', `
    const f = el('read').querySelector('figure');
    if (f) await readSourceEdit(async (md) =>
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
await trip('記号を付けてから', `
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el('read').focus();
    MARKS.flat().find((m) => m[0] === '引用')[2]();
    await new Promise((g) => setTimeout(g, 1200));`);

// **ノートを切り替えても内容が混ざらない**（`switch-test` を実際のアプリで確認する版）。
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

/* 十八。**ほかの環境で作成された形のノートを、そのままの形で書き戻すか**（依頼 429）
 *
 * Windows で作成されたノート（CRLF）、BOM 付き、古い文字コードの日本語（Shift_JIS）を使う。
 * core は読み込んだときの形のまま書き戻す。**デスクトップ版を通した場合も同じになるか**を確認するため、
 * ノートを開き、入力したときと同じイベントを送って保存させてから、**ファイルのバイトを確認する**
 * （画面では確認できないため）。
 */
const SHAPES = [
    ['改行CRLF.md', (b) => b.includes('\r\n'), 'CRLF が LF になりました'],
    ['BOM付き.md', (b) => b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf, 'BOM が削除されました'],
    // Shift_JIS で確認する。「本」は Shift_JIS では 0x96 0x7b で、UTF-8 には出ない並びのため。
    ['日本語SJIS.md', (b) => b.includes(Buffer.from([0x96, 0x7b])), 'Shift_JIS が UTF-8 になりました'],
];
for (const [name, ok, why] of SHAPES) {
    // **内容を実際に変える。** イベントを送るだけでは保存が実行されない（同じ文字列なら書き込まない）ため、
    // 不具合を入れても試験が失敗しない。そのため、1文字入力する。
    await step('形を保つ：' + name, `
        await openNote(state.root + '/' + ${JSON.stringify(name)});
        // **ノートを開けたことを、先に確認する。** 開けなかった場合は前のノートが開いたままで、
        // そのノートに入力して「通った」と判定し、一覧から消えたノートを見落とすため。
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

/* 十九。**大きいノートでも動作するか**（依頼 431）
 *
 * 一万二千行のノートを使う。開く・画面を切り替える・入力する・保存する、それぞれに**時間の上限**を設ける。
 * 時間の上限が無いと、処理が遅くなったことに気づけないため。
 * 上限は「利用者が待てるか」で決める（開くのに3秒かかる場合は、実用にならないと判断する）。
 */
/// 測った時間。**試験が通った場合も表示する。** 処理が遅くなっていく傾向を、失敗になる前に
/// 確認できるようにするため。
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
await step('大きいノート：打って保存する', `
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    el('read').focus();
    const t0 = performance.now();
    document.execCommand('insertText', false, 'あ');
    await new Promise((g) => setTimeout(g, 2500));
    const ms = Math.round(performance.now() - t0);
    if (!whole().includes('あ')) return '入力した文字が残っていません';
    return ms < 2600 ? true : ms + ' ミリ秒かかりました';`, true);
await step('大きいノート：目次も出る', `
    if (!tocOn) toggleToc();
    await new Promise((g) => setTimeout(g, 1500));
    const n = el('toc').querySelectorAll('.h').length;
    if (tocOn) toggleToc();
    return n > 100;`, true);

/* 二十。**同じノートを2か所から書き換える**（依頼 433）
 *
 * クラウドで同じフォルダを複数の端末から編集すると起きる状況である。amber は**どちらの変更も削除しない。**
 * 分かれる前・こちら・相手の3つの内容を core に渡して統合する。統合の処理は core の試験が確認しているが、
 * ここでは**デスクトップ版を通した実際の動作**を確認する。
 *
 * 総ざらいが「相手の端末」の役を担い、デスクトップ版が開いたままのノートを、ファイルとして直接書き換える。
 */
await step('混ぜる：開く', `
    await openNote(${path('混ぜる.md')});
    if (!state.open || !state.open.path.endsWith('混ぜる.md')) return 'ノートを開けません';
    setView('write');
    await new Promise((g) => setTimeout(g, 400));
    return whole().includes('はじめの行');`, true);

if (NOTES) {
    // **相手の端末が、末尾に1行追加した。**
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
    // こちらは先頭のほうに追加する。同じ行を両方で変更しない形にするため。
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

/* 二十の一の二。**同じ行を両方で修正した場合**（依頼 487・総当たりの決まり）
 *
 * 別々の箇所を修正した場合は、確認なしで統合する（上の項目）。同じ行を修正した場合は、**両方を残して、
 * お知らせ欄と競合の選択ボタンを表示し、利用者が選択する**。選択すると片方が消え、お知らせ欄も消える。
 */
// **先にこちらを入力途中の状態にしてから、相手の端末が書き込む。** 入力途中でない場合、
// デスクトップ版は外部での変更を確認なしで読み込み直す（依頼 480）ため、競合が起きないため。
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
    // **競合の選択ボタンの文字は、Markdown への書き戻しに混ざらないことを確認する。**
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

/* 二十の二。**2台の端末で同じフォルダを編集する**（依頼 479） */

if (NOTES) {
    // **相手の端末の役は、このスクリプト（node）が担う。** 各項目のスクリプトはデスクトップ版の中で
    // 実行されるため、ファイルを直接書き込めるのは node の側だけである。iPhone がフォルダに書き込むのと
    // 同じ操作を、ここで行う。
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
        // **通知なく古い内容のまま残る**のが最も悪い状態である。画面を見ている人が気づく手段が無いため。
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
        // **自分の保存を記録したままにしない。** 「最後に自分で書き込んだパス」（lastWrote）を消さないと、
        // そのノートが外部で何度変更されても、自分の保存として無視し続けるため。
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
        // **入力しているあいだは、外部の変更で画面を書き換えない。** 相手の文字はファイルに残したまま待つ。
        // 画面の文字が、入力した覚えのないものに変わるのが最も危険なため。
        return whole().includes('いま打ちかけの文字')
            ? true : '入力していた文字が消えました';
    `, true);

    await step('二台目：保存したときに、両方とも残る', `
        // 両方の内容を統合するのは保存のときである。そこで**どちらの内容も失わない**ことを確認する。
        state.dirty = true;
        await save();
        await new Promise((g) => setTimeout(g, 2000));
        const now = whole();
        if (!now.includes('いま打ちかけの文字')) return '入力していた文字が消えました';
        if (!now.includes('外から横取り')) return '向こうの文字が消えました';
        return true;
    `, true);
}
