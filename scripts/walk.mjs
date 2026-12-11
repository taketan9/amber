#!/usr/bin/env node
/* デスクトップ版の**総ざらい**。利用者が操作する箇所を、順に実際に操作する。
 *
 *     scripts/walk.sh          # 試験のフォルダを作成し、デスクトップ版を起動し、このスクリプトを実行して、後片付けをする
 *     node scripts/walk.mjs    # ポート 9333 で起動済みのデスクトップ版に対して実行する
 *
 * **必要な理由。** 個別の試験（`round-test` など）が通っていても、実際のアプリでは失敗する場合がある。
 * 失敗するのは多くの場合「利用者が操作したときにだけ通る処理」で、その処理は単体の試験では実行されない。
 *
 * 確認するのは次の3つである。
 *   一。例外が発生しないこと（`Runtime.exceptionThrown`）
 *   二。`console.error` / `warning` が出力されないこと
 *   三。**操作したあとも、そのノートの表示画面の内容を Markdown に戻せること**（`paperToMd`）。
 *       戻せないノートは、以降の保存が通知なく止まるため
 *
 * 失敗した項目だけを表示する。すべて通った場合は1行だけ表示する。
 *
 * **ウィンドウへ送る文字列の中に、逆引用符と円記号を書かないこと。**
 * 送る文字列はテンプレート文字列の中にあるため、逆引用符を書くとそこでテンプレートが閉じ、
 * 円記号を書くと改行などのエスケープとして解釈されるため。送る文字列の中のコメントにも書けない。
 * 改行が必要な場合は String.fromCharCode(10) を使う。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { step, run, bad, tally, sleep, ready, report, NOTES } from './walk-harness.mjs';
import { syncWalk } from './walk-sync.mjs';

/* 総ざらいの項目 */

const path = (n) => `state.root + '/${n}'`;

// 一。ノートを開いて、表示を切り替える
await ready();

// **試験用のホームフォルダが反映されているかを確認する**（依頼 717）。利用者のフォルダを1つも返さないこと。
//
// デスクトップ版には `AMBER_TEST_HOME` を渡してある。反映されていない場合は、
// ドキュメントやクラウドのフォルダが利用者のホームフォルダの下を指し、開いている保存ディレクトリも
// 利用者の設定から読み込まれる（利用者のノートの一覧が表示される）。**この確認を最初に行う。**
// 反映されていない場合、以降の項目はすべて利用者のデータを操作することになるため。
// このスクリプトは利用者の `$HOME` のまま実行されるため、環境変数 `HOME` が利用者のホームフォルダを指す。
if (process.env.TEST_HOME) {
    const testHome = process.env.TEST_HOME;
    const realHome = process.env.HOME || '';
    const realPlaces = ['Library/Application Support', 'Documents', 'Downloads', 'Desktop', 'Library/CloudStorage']
        .map((d) => realHome + '/' + d);
    await step('試験用のホームフォルダ：本物の場所を1つも返さない', `
        const k = await window.amber.knownDirs();
        const c = await window.amber.clouds();
        const all = [k.documents, k.downloads, k.desktop, state.root].concat(c.map((x) => x.dir));
        const home = ${JSON.stringify(testHome)};
        const real = ${JSON.stringify(realPlaces)};
        // 試験用のホームフォルダの外にあるもの、または利用者のフォルダの下にあるものを取り出す。
        const out = all.filter((p) => !String(p).startsWith(home + '/')
            || real.some((r) => String(p) === r || String(p).startsWith(r + '/')));
        return out.join('、');
    `, '');
}
await step('ノートを開く（よくばり）', `await openNote(${path('よくばり.md')}); return !!state.open;`, true);
await step('表示 → コード', `setView('write'); return view;`, 'write');
await step('コード → 並べて表示', `setView('split'); return view;`, 'split');
await step('並べて表示 → 表示', `setView('read'); return view;`, 'read');
// **表示の切り替えは「値が変わったか」で確認する。** 記録されている設定がどちらの状態から始まるかは
// 分からないため、値そのもので確認すると、前回の設定によって失敗するため。
await step('目次を入れ替える', `const was = tocOn; toggleToc(); return tocOn !== was;`, true);
await step('目次を戻す', `const was = tocOn; toggleToc(); return tocOn !== was;`, true);
await step('ノートだけ大きく', `setZen(true); return zen;`, true);
await step('もとに戻す', `setZen(false); return zen;`, false);
await step('文字を大きく', `setFont(fontStep + 1); return true;`, true);
await step('文字を小さく', `setFont(fontStep - 1); return true;`, true);
await step('文字の大きさを戻す', `setFont(0); return fontStep;`, 0);
await step('左の列を折りたたむ', `const was = railOff; toggleRail(); return railOff !== was;`, true);
await step('左の列を出す', `const was = railOff; toggleRail(); return railOff !== was;`, true);
await step('一覧を折りたたむ', `const was = listOff; toggleList(); return listOff !== was;`, true);
await step('一覧を出す', `const was = listOff; toggleList(); return listOff !== was;`, true);

// 二。左の列の行き先と絞り込み
await step('フォルダへ', `state.dest = { kind: 'book', what: '仕事' }; drawRail(); drawList(); return true;`, true);
await step('タグへ', `state.dest = { kind: 'tag', what: '仕事' }; drawRail(); drawList(); return true;`, true);
await step('ブックマークへ', `state.dest = { kind: 'star', what: '' }; drawRail(); drawList(); return true;`, true);
await step('すべてのノートへ', `state.dest = { kind: 'all', what: '' }; drawRail(); drawList(); return true;`, true);
// **同じボタンを押下し続けると、6 とおりの並び順を順に切り替えて元へ戻る**（依頼 643・
// 本人「同じボタンを押下したら昇順・降順を変更できないかな？」）。
// ノートの一覧も毎回作り直されるため、どの並び順でも失敗しないことをここで確認する。
await step('並び順を回す', `
    const was = [order, asc].join();
    const seen = new Set();
    for (let i = 0; i < ORDERS.length; i += 1) {
        nextOrder();
        seen.add([order, asc].join());
        if (shownNotes().length === 0) return '並べたら一覧が空になりました: ' + order + ' ' + asc;
    }
    if (seen.size !== ORDERS.length) return '同じ並びを二度通りました: ' + [...seen].join(' / ');
    return [order, asc].join() === was ? true : '元の並びに戻りません: ' + order + ' ' + asc;`, true);
// **本文の中の、1本のノートにしか無い言葉で検索する。** 件数で確認するためである。
// 「買い物」で検索するとタイトルが「買い物」と「買い物リスト」の2本に一致する（部分一致としては正しい）。
// 「牛乳」は競合コピーのファイルにも入っているため、件数で確認できない。
await step('言葉で探す', `
    el('find').value = 'パン';
    el('find').dispatchEvent(new Event('input'));
    await new Promise((g) => setTimeout(g, 500));
    const n = shownNotes().length;
    el('find').value = '';
    el('find').dispatchEvent(new Event('input'));
    await new Promise((g) => setTimeout(g, 400));
    return n;`, 1);

// 三。タブ
await step('新しいタブで開く', `await openNote(${path('買い物.md')}, { tab: true }); return tabs.length >= 2;`, true);
await step('タブを行き来する', `
    const to = tabs[0];
    stashTab();
    showing = to.path;
    restoreTab(to);
    afterTab();
    return showing === to.path;`, true);
await step('タブを閉じる', `
    const n = tabs.length;
    await closeTab(tabs[tabs.length - 1].path);
    return tabs.length === n - 1;`, true);

// 三の二。**押下した回数だけ、タブが増える**（依頼 555・本人が依頼 522 の仮のタブを撤回した）。
await step('タブ：押したぶんだけ増える（入れ替わらない）', `
    for (const t of tabs.slice()) if (t.path !== showing) await closeTab(t.path);
    // 現在開いているノートとは別の2本で試験する。
    const two = state.notes.filter((n) => n.path !== showing).slice(0, 2).map((n) => n.path);
    if (two.length < 2) return 'ノートが足りません';
    window.__two = two;
    const n0 = tabs.length;
    await openNote(two[0]);
    if (tabs.length !== n0 + 1) return '1本目でタブが増えていません（' + tabs.length + '）';
    await openNote(two[1]);
    if (tabs.length !== n0 + 2) return '2本目でタブが入れ替わりました（' + tabs.length + '）';
    if (showing !== two[1]) return 'ノートが開いていません';
    return el('strip').querySelectorAll('.tab').length === n0 + 2 ? true : 'タブの数が合いません';`, true);
await step('タブ：同じノートをもう一度押しても増えない', `
    const two = window.__two;
    const n0 = tabs.length;
    await openNote(two[0]);
    if (tabs.length !== n0) return '同じノートでタブが増えました（' + tabs.length + '）';
    return showing === two[0] ? true : 'そのタブに移っていません';`, true);
// 三の二の一の二。**待っているあいだに、タブの一覧が変わる場合がある。**
// `openNote` はタブの番号を先に数えてから、書き戻し・保存・改名を `await` する。
// その最中に `reload` が実行されると `dropGoneTabs` がタブを作り直すため、番号は別のタブを指す。
// その場合は「`keep` を読めません」で失敗する。**失敗するのはノートを開く処理のため、
// それ以降の操作はすべて前のノートに対して実行される。** 共有をやめた直後と、保存ディレクトリを
// 移した直後に起きるため、この項目で確認する。
await step('タブ：待っているあいだにタブの一覧が変わっても、ノートは開く', `
    const a = ${path('買い物.md')};
    const b = ${path('よくばり.md')};
    await openNote(a);
    await openNote(b, { tab: true });
    if (showing !== b) return '2本目のノートが表示されていません';
    // a へ戻る。その途中で、a のタブをタブの一覧から外す（reload が行うのと同じ処理）。
    const was = window.syncRead;
    // **タブを外すのは1回だけにする。** openNote は書き戻しを2回呼ぶため、毎回外すと
    // タブを一覧に戻した直後に再び外すことになり、実際のアプリでは起きない状況を試験することになるため。
    let once = true;
    window.syncRead = async (...x) => {
        const out = await was(...x);
        if (once) { once = false; tabs = tabs.filter((t) => t.path !== a); }
        return out;
    };
    try { await openNote(a); } finally { window.syncRead = was; }
    if (!state.open || state.open.path !== a) return 'ノートが開きません: ' + (state.open && state.open.path);
    if (showing !== a) return 'showing が ' + showing;
    if (!tabs.some((t) => t.path === a)) return 'タブの一覧に戻っていません: ' + tabs.map((t) => t.path.split('/').pop()).join(' / ');
    await closeTab(b);
    return true;`, true);

// 三の二の二。**変換の途中で別のノートへ移っても、入力した文字が消えない**（依頼 558）。
// 日本語を入力する人は、ひと区切り入力してからまとめて変換する。そのため、ここで文字が消えると、
// 一度に消える量が大きい。
await step('変換の途中で移っても、打った文字が残る', `
    // **この項目専用のノートを作成して使う。** 既存の試験用のノートを書き換えると、
    // **タイトルが1行目から決まる**ためファイル名が変わり、後続の項目に影響するため。
    const made = await window.amber.call('new', { dir: state.root, title: '変換の試し', tags: [], text: '' });
    const at = made.path || (made.note && made.note.path);
    await reload({ quiet: true });
    await openNote(at);
    await new Promise((g) => setTimeout(g, 500));
    const two = state.notes.filter((n) => n.path !== showing).slice(0, 1).map((n) => n.path);
    if (!two.length) return 'ノートが足りません';
    setView('read');
    await new Promise((g) => setTimeout(g, 400));
    // 確定した文字列を1つ入力してから、**変換中のまま**もう1つ入力する。
    const p = el('read').querySelector('p, div, h1, h2') || el('read');
    const sel = window.getSelection(); const r = document.createRange();
    r.selectNodeContents(p); r.collapse(false); sel.removeAllRanges(); sel.addRange(r);
    el('read').focus();
    document.execCommand('insertText', false, 'かくてい');
    await new Promise((g) => setTimeout(g, 900));
    el('read').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    document.execCommand('insertText', false, 'みかくていのじ');
    await new Promise((g) => setTimeout(g, 150));
    const here = showing;
    // **確定より先に**別のノートへ移る（Windows ではキーの押下のあとに確定のイベントが来るため）。
    await openNote(two[0]);
    el('read').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await new Promise((g) => setTimeout(g, 600));
    await openNote(here);
    await new Promise((g) => setTimeout(g, 900));
    const now = el('read').textContent;
    // **後片付けをしてから結果を返す。** 失敗した場合も後片付けをする。
    // 後片付けをせずに次の項目へ進むと、次の失敗の原因がこの項目の残したノートなのか、アプリの不具合なのかを区別できないため。
    await closeTab(at);
    await ask('delete', { path: at });
    await reload({ quiet: true });
    if (!now.includes('かくてい')) return '確定した文字列まで消えました';
    return now.includes('みかくていのじ') ? true : '変換中だった文字列が消えました';`, true);

// 三の二の三。**表の中で上下の矢印を押下すると、見た目どおりの位置へ移る**（依頼 559・本人）。
await step('表：下矢印は右ではなく、真下のセルへ', `
    await openNote(${path('よくばり.md')});
    setView('read');
    await new Promise((g) => setTimeout(g, 700));
    const cells = [...el('read').querySelectorAll('table th, table td')];
    if (cells.length < 4) return '表のセルが ' + cells.length + ' 個しかありません';
    landInCell(cells[0]);
    el('read').focus();
    el('read').dispatchEvent(new KeyboardEvent('keydown',
        { code: 'ArrowDown', key: 'ArrowDown', bubbles: true, cancelable: true }));
    await new Promise((g) => setTimeout(g, 200));
    let n = getSelection().anchorNode; if (n && n.nodeType === 3) n = n.parentElement;
    const now = n?.closest('td, th');
    if (!now) return 'セルの外に出ました';
    return now === cells[2] ? true : '行った先は「' + now.textContent.trim() + '」です';`, true);
await step('表：上矢印は、真上のセルへ', `
    const cells = [...el('read').querySelectorAll('table th, table td')];
    landInCell(cells[3]);
    el('read').focus();
    el('read').dispatchEvent(new KeyboardEvent('keydown',
        { code: 'ArrowUp', key: 'ArrowUp', bubbles: true, cancelable: true }));
    await new Promise((g) => setTimeout(g, 200));
    let n = getSelection().anchorNode; if (n && n.nodeType === 3) n = n.parentElement;
    const now = n?.closest('td, th');
    if (!now) return 'セルの外に出ました';
    return now === cells[1] ? true : '行った先は「' + now.textContent.trim() + '」です';`, true);

// 三の二の四。**IME が有効なだけで `keyCode 229` になる場合も、⇧Enter の処理を飛ばさない**（依頼 560）。
// 飛ばすと、Windows で「⇧Enter を2回押下しないと改行されない」状態になるため。
await step('⇧Enter：IME の付いた 229 でも、一回で改行する', `
    await openNote(${path('途中.md')});
    setView('read');
    await new Promise((g) => setTimeout(g, 700));
    const p = [...el('read').querySelectorAll('p')].find((x) => x.textContent.length > 10);
    if (!p) return '段落がありません';
    const 元 = editor.getValue();
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s2 = getSelection(); s2.removeAllRanges(); s2.addRange(r);
    el('read').focus();
    const was = p.querySelectorAll('br').length;
    // **変換中ではない**のに keyCode が 229 で届く、Windows の場合の形。
    el('read').dispatchEvent(new KeyboardEvent('keydown',
        { code: 'Enter', key: 'Enter', shiftKey: true, keyCode: 229, bubbles: true, cancelable: true }));
    await new Promise((g) => setTimeout(g, 300));
    const now = p.querySelectorAll('br').length;
    loading = true; editor.setValue(元); loading = false;
    await save();
    await new Promise((g) => setTimeout(g, 300));
    return now > was ? true : '一回では改行しませんでした（br ' + was + ' → ' + now + '）';`, true);
await step('⇧Enter：本当に変換中なら、IME に渡す', `
    const p = [...el('read').querySelectorAll('p')].find((x) => x.textContent.length > 10);
    const 元 = editor.getValue();
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s2 = getSelection(); s2.removeAllRanges(); s2.addRange(r);
    el('read').focus();
    el('read').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const was = p.querySelectorAll('br').length;
    el('read').dispatchEvent(new KeyboardEvent('keydown',
        { code: 'Enter', key: 'Enter', shiftKey: true, keyCode: 229, bubbles: true, cancelable: true }));
    await new Promise((g) => setTimeout(g, 250));
    const now = p.querySelectorAll('br').length;
    el('read').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    loading = true; editor.setValue(元); loading = false;
    await save();
    await new Promise((g) => setTimeout(g, 300));
    return now === was ? true : '変換中なのに改行しました（br ' + was + ' → ' + now + '）';`, true);

// 三の三。**タブの上限**（依頼 556）。上限は通常の利用では達しないため、この項目で確認する。
await step('タブ：50 枚を超えたら、古いものから閉じる', `
    const real = tabs.slice();
    const here = showing;
    // 偽のタブを 60 枚作成する。**未保存の印は、最も古いタブに付ける。**
    // 新しいタブに付けると、そのタブは閉じる順番にならないため、「未保存のタブは閉じない」処理を
    // 一度も通らず、その処理を削除しても試験が失敗しないため。
    tabs = [{ path: here, keep: null, seen: 999 }];
    for (let i = 0; i < 60; i += 1) {
        tabs.push({ path: '/偽/' + i + '.md', keep: i === 59 ? { dirty: true } : null, seen: 60 - i });
    }
    window.__dirty = '/偽/59.md';
    await trimTabs();
    const left = tabs.length;
    const kept = tabs.some((t) => t.path === window.__dirty);
    const still = tabs.some((t) => t.path === here);
    // 最も古い（seen が小さい）タブから閉じているかを確認する。未保存の1枚は閉じないため、
    // その次に古い2枚が代わりに閉じられていること。
    const next2 = ['/偽/58.md', '/偽/57.md'].some((p) => tabs.some((t) => t.path === p));
    const young = tabs.some((t) => t.path === '/偽/0.md');
    tabs = real; showing = here;
    drawStrip();
    if (left !== 50) return '50 枚に戻っていません（' + left + '）';
    if (!kept) return '未保存のタブを閉じました（最も古い1枚）';
    if (!still) return '現在表示しているタブを閉じました';
    if (next2) return '古いタブが残っています';
    if (!young) return '新しいタブを閉じています';
    return true;`, true);
await step('タブ：50 枚までは、何も閉じない', `
    const real = tabs.slice();
    const here = showing;
    tabs = [{ path: here, keep: null, seen: 1 }];
    for (let i = 0; i < 49; i += 1) tabs.push({ path: '/偽/' + i + '.md', keep: null, seen: i + 2 });
    await trimTabs();
    const left = tabs.length;
    tabs = real; showing = here;
    drawStrip();
    return left === 50 ? true : '閉じてはいけないのに閉じました（' + left + '）';`, true);

await step('タブ：右クリックのメニューは決めた言い方', `
    const d = el('strip').querySelector('.tab');
    d.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
    await new Promise((g) => setTimeout(g, 250));
    const t = el('more').textContent;
    closeMenu();
    for (const w of ['このノートを閉じる', 'このノートより右のものを閉じる', 'このノート以外をすべて閉じる']) if (!t.includes(w)) return 'メニューにありません: ' + w;
    return t.includes('このタブを残す') ? '「このタブを残す」が残っています（依頼 555 で削除したもの）' : true;`, true);

// 四。ノートをまとめて選択する
await step('すべて選ぶ', `pickAll(); return state.picked.size > 0;`, true);
await step('選びを解く', `unpickAll(); return state.picked.size;`, 0);

// 五。表示画面で書く（書式のボタンの列のボタンをすべて押下する）
await step('よくばりを開き直す', `await openNote(${path('よくばり.md')}); setView('read'); return view;`, 'read');
// **表示画面の文字を文字に戻せない場合は、1回だけ知らせ、切り替える前に確認する**（PAPER.ja.md 六章の戊・依頼 804）。
// 通常の操作では起きないため、図かコードブロックの元の文字（`data-md`）を外して起こす。
// **段落の先頭の `# ` と `- [ ] ` は、入力した時点で形になる**（PAPER.ja.md 六章の己・依頼 805）。
// ノートを書き換えないよう、末尾に足した段落で確かめ、書き戻しを取り消して画面を描き直す。
// **時刻つきで日をまたぐ予定の始まりの日は、その日の終わりまで描く**（依頼 807・C-024）。描く長さは core が決める。
await step('カレンダー：日をまたぐ予定の始まりの日は、その日の終わりまで描く', `
    const rows = [
        { day: '2026-11-28', at: '09:00', end: '2026-11-30', to: '10:00', title: '研修', id: 'a', allDay: false },
        { day: '2026-11-05', at: '09:00', end: '2026-11-05', to: '10:30', title: '会議', id: 'b', allDay: false },
    ];
    const got = await hereSlots(rows, 2026, 11);
    const show = got.map((s) => s.title + ' ' + s.day + ' ' + (s.to || '-')).join(' / ');
    const want = '研修 2026-11-28 24:00 / 研修 2026-11-29 - / 研修 2026-11-30 - / 会議 2026-11-05 10:30';
    return show === want ? true : show;`, true);
await step('表示画面：段落の先頭の「# 」と「- [ ] 」は、入力した時点で形になる', `
    const box = el('read');
    const dirty = state.dirty;
    const label = el('state').textContent;
    const got = [];
    for (const mark of ['#', '###', '- [ ]', '-']) {
        const p = document.createElement('p');
        p.textContent = mark;
        box.append(p);
        box.focus();
        const r = document.createRange();
        r.setStart(p.firstChild, mark.length);
        r.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        const e = new InputEvent('beforeinput', { inputType: 'insertText', data: ' ', bubbles: true, cancelable: true });
        box.dispatchEvent(e);
        clearTimeout(readTimer);
        const last = box.lastElementChild;
        got.push(e.defaultPrevented ? last.tagName + (last.querySelector('.box') ? '+box' : '') : 'そのまま');
        // 画面をノートの文字から描き直す。足した段落が前の一覧につながった場合も、元の画面に戻すため。
        armRead();
    }
    clearTimeout(readTimer);
    state.dirty = dirty;
    el('state').textContent = label;
    const want = ['H1', 'H3', 'UL+box', 'そのまま'];
    return got.join(',') === want.join(',') ? true : got.join(',');`, true);
// **画像の説明文は、画像のメニューから直せる**（PAPER.ja.md 六章の甲・依頼 806）。大きさの指定は残る。
await step('表示画面：画像の説明文を直しても、大きさの指定は残る', `
    const r = await ask('imgalt', { line: '![猫 w:200px](a.png)', alt: '黒い猫' });
    const now = await ask('imgalt', { line: r.line });
    if (r.line !== '![黒い猫 w:200px](a.png)') return r.line;
    if (now.alt !== '黒い猫') return '説明文: ' + now.alt;
    if (!document.querySelector('#lensbar [data-do="alt"]')) return '原寸のウィンドウに「説明を直す」がありません';
    return true;`, true);
await step('表示画面：文字に戻せないときは知らせ、切り替える前に確認する', `
    await new Promise((g) => setTimeout(g, 300));
    const rich = [...el('read').children].find((n) => richBlock(n) && n.dataset.md !== undefined);
    if (!rich) return '図かコードブロックがありません';
    const md = rich.dataset.md;
    delete rich.dataset.md;
    const said = [];
    const was = say;
    say = (m) => { said.push(m); };
    await syncRead();
    await syncRead();
    say = was;
    const label = el('state').textContent;
    const p = setView('write');
    await new Promise((g) => setTimeout(g, 300));
    const head = document.querySelector('#veil #sheet .hd');
    const title = head ? head.textContent : '';
    const stop = [...document.querySelectorAll('#veil #sheet .items .it')].find((x) => x.textContent.includes('やめる'));
    if (stop) stop.click(); else closeSheet(null);
    await p;
    const after = view;
    rich.dataset.md = md;
    await syncRead();
    if (label !== '保存できません') return '状態の表示欄: ' + label;
    if (said.length !== 1) return '知らせた回数: ' + said.length;
    if (!said[0].includes('画面にだけ表示されています')) return '文言: ' + said[0];
    if (!title.includes('入力した文字が失われます')) return '確認のタイトル: ' + title;
    if (after !== 'read') return '「やめる」でも切り替わりました: ' + after;
    if (readStuck) return '戻せるようになっても、保存できない状態のままです';
    return true;`, true);
for (const [name] of JSON.parse(process.env.MARKS || '[]')) {
    // 書式のボタンの列のボタンは、下でまとめて押下する（ボタンの名前はウィンドウから取得する）
    void name;
}
const marks = await run(`return MARKS.flat().filter((m) => m[0] !== '|' && m[2]).map((m) => m[0]);`);
for (const name of marks.value || []) {
    // 画像・図・注記・絵文字は、別の画面（ファイルの選択・図の編集画面・入力のダイアログ・絵文字の一覧）を開くため、別の項目で確認する
    if (['画像', 'フロー', '注記', '絵文字'].includes(name)) continue;
    await step('表示の画面：' + name, `
        const p = [...el('read').children].find((n) => n.tagName === 'P');
        if (p) { const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
                 const s = getSelection(); s.removeAllRanges(); s.addRange(r); el('read').focus(); }
        MARKS.flat().find((m) => m[0] === ${JSON.stringify(name)})[2]();
        return true;`, true);
}
await step('セルを押す', `
    const b = el('read').querySelector('.box');
    if (!b) return 'なし';
    b.click();
    return true;`, true);

// 五の乙。コードブロック（依頼 644）
//
// **jsdom では再現しない形を、ここで確認する。** 表示画面のコードブロックは Monaco が色を付けたあとの形で、
// 改行が br・空白が nbsp になっている。そのまま textContent で取得すると、修正したコードブロックが
// 1行にまとまり、空白がすべて U+00A0 で保存される。paper-test は同じ形を手で作成して確認しているが、
// **Monaco が実際にその形を作成するか**を確認できるのはこの項目だけである。
await step('枠のノートを開く', `
    await openNote(${path('枠.md')});
    setView('read');
    await new Promise((g) => setTimeout(g, 400));
    return view;`, 'read');
await step('選んだ段落が、コードブロックになる', `
    const box = el('read');
    const p = [...box.children].find((n) => n.tagName === 'P' && n.textContent.includes('前の段落'));
    if (!p) return 'その段落がありません';
    const r = document.createRange();
    r.selectNodeContents(p);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    await readFence();
    await new Promise((g) => setTimeout(g, 500));
    const q = String.fromCharCode(96).repeat(3);
    const n = String.fromCharCode(10);
    const md = editor.getValue();
    // 段落の下に空のコードブロックが増えていないことを確認する。
    if ((md.match(/前の段落。/g) || []).length !== 1) return '段落が増えました';
    return md.includes(q + n + '前の段落。' + n + q) ? 'ok' : md.slice(0, 200);`, 'ok');
await step('二つの段落にまたがって選んでも、枠は一つ', `
    const box = el('read');
    const kids = [...box.children];
    const a = kids.find((n) => n.tagName === 'P' && n.textContent.includes('後ろの段落'));
    const b = kids.find((n) => n.tagName === 'P' && n.textContent.includes('もう一つ'));
    if (!a || !b) return '段落がありません';
    const r = document.createRange();
    r.setStart(a.firstChild, 0);
    r.setEnd(b.firstChild, b.firstChild.data.length);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    await readFence();
    await new Promise((g) => setTimeout(g, 500));
    const q = String.fromCharCode(96).repeat(3);
    const n = String.fromCharCode(10);
    const want = q + n + '後ろの段落。' + n + n + 'もう一つの段落。' + n + q;
    return editor.getValue().includes(want) ? 'ok' : editor.getValue().slice(-200);`, 'ok');
await step('枠の中の Enter は、枠を割らずに改行する', `
    const box = el('read');
    const pre = [...box.children].find((n) => n.tagName === 'PRE'
        && /language-js/.test((n.querySelector(':scope > code') || {}).className || ''));
    if (!pre) return 'js の枠がありません';
    const code = pre.querySelector(':scope > code');
    const w = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    let last = null;
    for (let t = w.nextNode(); t; t = w.nextNode()) last = t;
    if (!last) return '枠の中に文字がありません';
    const r = document.createRange();
    r.setStart(last, last.data.length);
    r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    box.focus();
    box.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true,
    }));
    document.execCommand('insertText', false, 'const b = 2;');
    await new Promise((g) => setTimeout(g, 1200));
    await syncRead(true);
    await new Promise((g) => setTimeout(g, 1000));
    const q = String.fromCharCode(96).repeat(3);
    const n = String.fromCharCode(10);
    const want = q + 'js' + n + 'const a = 1;' + n + 'const b = 2;' + n + q;
    return editor.getValue().includes(want) ? 'ok' : editor.getValue().slice(0, 300);`, 'ok');
await step('何行もある枠の途中に打っても、行も空白も潰れない', `
    const box = el('read');
    const pre = [...box.children].find((n) => n.tagName === 'PRE'
        && /language-rust/.test((n.querySelector(':scope > code') || {}).className || ''));
    if (!pre) return 'rust の枠がありません';
    const code = pre.querySelector(':scope > code');
    // 色付けで let と x は別の span に分かれるため、コードブロック全体の文字数を数えて位置を求める。
    const w = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let all = '';
    for (let t = w.nextNode(); t; t = w.nextNode()) { nodes.push([t, all.length]); all += t.data; }
    const idx = all.replace(/\u00a0/g, ' ').indexOf('let x');
    if (idx < 0) return '途中の行がありません: ' + JSON.stringify(all);
    const at = idx + 'let x'.length;
    const hit = nodes.filter(([t, a]) => a <= at && at <= a + t.data.length).pop();
    if (!hit) return '入力する位置を求められません';
    const r = document.createRange();
    r.setStart(hit[0], at - hit[1]);
    r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    box.focus();
    document.execCommand('insertText', false, 'y');
    await new Promise((g) => setTimeout(g, 1200));
    await syncRead(true);
    await new Promise((g) => setTimeout(g, 1000));
    const n = String.fromCharCode(10);
    const want = 'fn main() {' + n + '    let xy = 1;' + n + '}';
    return editor.getValue().includes(want) ? 'ok' : editor.getValue().slice(-220);`, 'ok');
// **コードブロックの左クリックは入力のための操作になった**（依頼 644）ため、「コードで直す」と
// 「消す」は右クリックのメニューへ移した。移した先のメニューに表示されるかを確認する。
await step('枠の右クリックに、コードで直すと消すが出る', `
    const pre = [...el('read').children].find((n) => n.tagName === 'PRE' && !richBlock(n));
    if (!pre) return '枠がありません';
    pre.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 300, clientY: 300,
    }));
    await new Promise((g) => setTimeout(g, 300));
    const names = [...el('more').querySelectorAll('button')].map((b) => b.textContent);
    closeMenu();
    const want = ['枠の中身をコピー', 'コードで直す', 'この枠を消す'];
    return want.every((w) => names.some((n) => n.includes(w))) ? 'ok' : names.join(' / ');`, 'ok');
await step('枠の左押しでは、メニューを出さない', `
    const pre = [...el('read').children].find((n) => n.tagName === 'PRE' && !richBlock(n));
    if (!pre) return '枠がありません';
    pre.click();
    await new Promise((g) => setTimeout(g, 300));
    const out = el('more').hidden;
    closeMenu();
    return out;`, true);
await step('よくばりへ戻る', `await openNote(${path('よくばり.md')}); return !!state.open;`, true);

// 六。コード画面で書く
await step('コード画面へ', `setView('write'); return view;`, 'write');
for (const name of marks.value || []) {
    if (['画像', 'フロー', '注記', '絵文字'].includes(name)) continue;
    await step('コード画面：' + name, `
        editor.setPosition({ lineNumber: 3, column: 1 });
        MARKS.flat().find((m) => m[0] === ${JSON.stringify(name)})[2]();
        return true;`, true);
}
await step('一つ戻す', `editor.trigger('walk', 'undo'); return true;`, true);
await step('やり直す', `editor.trigger('walk', 'redo'); return true;`, true);
await step('表示の画面へ戻す', `setView('read'); return view;`, 'read');

// 七。絵文字と画像の大きさ
await step('絵文字の板を出す', `await openEmoji(); return !el('emoji').hidden;`, true);
await step('絵文字を探す', `el('emojifind').value = 'おめでとう'; drawFaces();
    return document.querySelectorAll('#emojigrid button').length;`, 1);
await step('絵文字を入れる', `
    const p = [...el('read').children].find((n) => n.tagName === 'P');
    const r = document.createRange(); r.selectNodeContents(p); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r); el('read').focus();
    document.querySelector('#emojigrid button').click();
    return el('read').textContent.includes('🎉');`, true);
await step('絵文字の板を閉じる', `closeEmoji(); return el('emoji').hidden;`, true);
await step('絵の大きさを変える', `
    const f = el('read').querySelector('figure');
    if (!f) return 'なし';
    await readSourceEdit(async (md) => (await ask('imgsize', { line: md, width: '200px' })).line, f);
    return whole().includes('w:200px');`, true);
await step('絵の大きさを戻す', `
    const f = el('read').querySelector('figure');
    if (!f) return 'なし';
    await readSourceEdit(async (md) => (await ask('imgsize', { line: md, width: null })).line, f);
    return !whole().includes('w:200px');`, true);

// 八。貼り付け（ほかのアプリからコピーした HTML）
await step('ブラウザから貼る', `
    const r = el('read');
    const p = [...r.children].find((n) => n.tagName === 'P');
    const rg = document.createRange(); rg.selectNodeContents(p); rg.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(rg); r.focus();
    const dt = new DataTransfer();
    dt.setData('text/plain', '見出し\\n一つめ');
    dt.setData('text/html', '<h2>貼った見出し</h2><ul><li>一つめ</li></ul><pre><code>x</code></pre>');
    r.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    await new Promise((go) => setTimeout(go, 900));
    return [...r.querySelectorAll('pre')].every((n) => n.dataset.md !== undefined);`, true);

// 九。ノートの操作
await step('新しいノート', `const at = await newNote(); return !!at;`, true);
// 新しいノートのダイアログ（依頼 513・iPhone 版と同じ形）。タイトルとタグを入力して作成する場合と、何も入力せずに作成する場合を確認する。
await step('新しいノートのダイアログ：タイトルとタグを入れて作成', `
    const p = cmdNewNote();
    await new Promise((g) => setTimeout(g, 300));
    if (el('newform').hidden) return 'ダイアログが出ていません';
    el('nntitle').value = 'ダイアログから作ったノート';
    el('nntag').value = 'ダイアログ';
    el('nnok').click();
    const at = await p;
    if (!at) return 'ノートを作成できませんでした';
    await new Promise((g) => setTimeout(g, 500));
    const n = state.notes.find((x) => x.path === at);
    if (!n || n.title !== 'ダイアログから作ったノート') return 'タイトルが ' + (n && n.title);
    if (!(n.tags || []).includes('ダイアログ')) return 'タグが付いていません: ' + JSON.stringify(n && n.tags);
    return true;`, true);
await step('最大化・最小化の印：押すとノートだけになり、もう一度で戻る', `
    await openNote(${path('買い物.md')});
    // ボタンの印は画像になった（依頼 652）ため、文字ではなく**印が入れ替わったか**で確認する。
    const was = el('zenbtn').innerHTML;
    el('zenbtn').click();
    const big = zen && el('zenbtn').innerHTML !== was;
    el('zenbtn').click();
    if (!big) return '大きくなりません（印も入れ替わっていません）';
    if (el('zenbtn').innerHTML !== was) return '戻したのに印が戻りません';
    return zen ? 'もう一度押しても戻りません' : true;`, true);
await step('新しいノートのダイアログ：何も入れずに作成でも作れる', `
    const p = cmdNewNote();
    await new Promise((g) => setTimeout(g, 300));
    el('nnok').click();
    const at = await p;
    return at ? true : 'ノートを作成できませんでした';`, true);
// 自動保存の切り替え（依頼 512）。自動保存を切ると、入力してもファイルに書き込まれず、「保存」が表示される。
await step('自動保存：切ると打っても書かれず、「保存」を押すと書かれる', `
    await openNote(${path('買い物.md')});
    const was = autoSave;
    autoSave = false;
    editor.setValue(editor.getValue() + '\\n自動保存を切って書いた行');
    await new Promise((g) => setTimeout(g, 1600));
    const onDisk = (await ask('read', { path: state.open.path })).text;
    const shown = !el('savenow').hidden;
    const notWritten = !onDisk.includes('自動保存を切って書いた行');
    await save();
    const wrote = (await ask('read', { path: state.open.path })).text.includes('自動保存を切って書いた行');
    autoSave = was; drawSaveNow();
    if (!shown) return '「保存」が表示されていません';
    if (!notWritten) return '自動保存を切っているのにファイルに書き込まれました';
    if (!wrote) return '「保存」を押下してもファイルに書き込まれません';
    if (!el('savenow').hidden) return '自動保存を戻したのに「保存」が残っています';
    return true;`, true);
await step('複製', `await cmdDup(); return state.notes.length > 0;`, true);
await step('タイトルを直す', `
    await openNote(${path('買い物.md')});
    el('title').textContent = '買い物（直した）';
    await titleDone(true);
    return whole().includes('title: 買い物（直した）');`, true);
await step('タイトルを戻す', `
    el('title').textContent = '買い物';
    await titleDone(true);
    return whole().includes('title: 買い物');`, true);
// 九の二。**ファイル名をタイトルに合わせる**（依頼 492）。タイトルの欄から出た瞬間・ノートから離れたとき・同じタイトルの場合を確認する。
await step('名前：タイトルの欄から出た瞬間に、ファイル名がタイトルになる', `
    nameAuto = true;
    try {
        await openNote(${path('買い物.md')});
        el('title').textContent = '買いもの';
        await titleDone(true);
        if (!state.open.path.endsWith('/買いもの.md')) return 'パスが ' + state.open.path;
        if (state.notes.some((n) => n.path.endsWith('/買い物.md'))) return '古い名前が一覧に残っています';
        el('title').textContent = '買い物';
        await titleDone(true);
        return state.open.path.endsWith('/買い物.md') ? true : '戻したパスが ' + state.open.path;
    } finally { nameAuto = false; }`, true);
if (NOTES) {
    tally.ran += 1;
    try { readFileSync(NOTES + '/買い物.md', 'utf8'); } catch (e) { bad.push({ name: '名前：ファイルも戻っている', why: [e.message] }); }
}
await step('名前：一行目でタイトルが決まるノートは、離れたときに名前が揃う', `
    nameAuto = true;
    try {
        await openNote(${path('改名.md')});
        await openNote(${path('よくばり.md')});
        const n = state.notes.find((x) => x.path.endsWith('/名前は一行目から.md'));
        if (!n) return 'ファイル名がタイトルと一致していません: ' + state.notes.filter((x) => /改名|一行目/.test(x.path)).map((x) => x.path.split('/').pop()).join(' / ');
        return state.notes.some((x) => x.path.endsWith('/改名.md')) ? '古い名前が残っています' : true;
    } finally { nameAuto = false; }`, true);
await step('名前：同じタイトルは .2 になる', `
    nameAuto = true;
    try {
        await openNote(${path('二本目.md')});
        await openNote(${path('よくばり.md')});
        const n = state.notes.find((x) => x.path.endsWith('/買い物.2.md'));
        return n ? true : 'ありません: ' + state.notes.filter((x) => /買い物|二本目/.test(x.path)).map((x) => x.path.split('/').pop()).join(' / ');
    } finally { nameAuto = false; }`, true);

// **ダイアログを開く命令は `await` しない。** ★ はブックマークの登録先を確認するダイアログを開くため。
await step('ブックマークに登録', `
    cmdStar();
    await new Promise((g) => setTimeout(g, 500));
    const asked = !el('veil').hidden;
    closeSheet(null);
    return asked || starred(state.open);`, true);
await step('このノートをテンプレートにする', `
    await openNote(${path('買い物.md')});
    const before = state.notes.filter((n) => relOf(n.book) === TEMPLATES).length;
    const made = await cmdToTemplate();
    if (!made) return 'テンプレートにコピーできません: ' + el('say').textContent;
    const after = state.notes.filter((n) => relOf(n.book) === TEMPLATES).length;
    return after === before + 1 ? true : '「テンプレート」が ' + before + ' → ' + after;`, true);
await step('サンプルのテンプレートを入れる（三枚・二度目は増えない）', `
    const a = await window.amber.templates(state.root);
    const b = await window.amber.templates(state.root);
    await reload({ quiet: true });
    const names = state.notes.filter((n) => relOf(n.book) === TEMPLATES).map((n) => n.title);
    if (a.put !== 3 || b.put !== 0) return JSON.stringify([a.put, b.put]);
    return ['週報', '議事録', '買い物リスト'].every((t) => names.includes(t)) ? true : names.join(' / ');`, true);
await step('テンプレートから作る', `
    const rows = state.notes.filter((n) => relOf(n.book) === TEMPLATES);
    if (!rows.length) return 'テンプレートがありません';
    const r = await ask('copy', { path: rows[0].path, dir: state.root });
    await reload({ quiet: true });
    await openNote(r.path);
    return !!state.open;`, true);

// 十。フォルダとタグ
await step('新しいフォルダ', `
    await ask('mkbook', { dir: state.root + '/歩き試し' });
    await reload({ quiet: true });
    // フォルダは絶対パスで持つ（依頼 511）。
    return state.books.includes(state.root + '/歩き試し');`, true);
await step('フォルダへ移す', `
    await openNote(${path('からっぽ.md')});
    await ask('move', { path: state.open.path, dir: state.root + '/歩き試し' });
    await reload({ quiet: true });
    return state.notes.some((n) => n.book === state.root + '/歩き試し');`, true);
await step('フォルダに色を付ける', `
    await ask('paint', { path: state.root, name: '歩き試し', color: '#D07A2E' });
    await reload({ quiet: true });
    return true;`, true);

// 十一。履歴と、表示するだけの画面
// **ダイアログを開く命令は `await` しない。** ダイアログを閉じる人がいないため、応答が返らない。
await step('過去バージョンを開く', `
    cmdHistory();
    await new Promise((g) => setTimeout(g, 500));
    const out = !el('veil').hidden;
    closeSheet(null);
    return out;`, true);
await step('マークダウンの書き方', `cmdSyntax(); await new Promise((g) => setTimeout(g, 200)); closeSheet(null); return true;`, true);
await step('ショートカット一覧', `cmdKeys(); await new Promise((g) => setTimeout(g, 200)); closeSheet(null); return true;`, true);
await step('何をしますか（パレット）', `
    palette();
    await new Promise((g) => setTimeout(g, 400));
    const n = document.querySelectorAll('#sheet .it').length;
    closeSheet(null);
    return n > 10;`, true);
await step('メニュー（⋯）を出す', `
    await openNote(${path('買い物.md')});
    openMenu({ x: 300, y: 300 });
    const n = document.querySelectorAll('#more button').length;
    closeMenu();
    return n > 3;`, true);
await step('設定のメニューを出す', `
    openMenu({ x: 300, y: 300 }, 'app');
    const n = document.querySelectorAll('#more button').length;
    closeMenu();
    return n > 3;`, true);

// 十二。**右クリックのメニューをすべて確認する。** どれも「右クリックした瞬間にだけ通る処理」で、
// 単体の試験では1つも実行されないため。
const RIGHT = [
    ['左の列の行き先', `el('rail').querySelector('.dest')`],
    ['一覧の行', `el('list').querySelector('.row')`],
    ['一覧の空きどころ', `el('list')`],
    ['左の列の空きどころ', `el('rail')`],
    ['上部のバーのタイトル', `el('title')`],
    ['表示画面の文字の上', `[...el('read').children].find((n) => n.tagName === 'P')`],
    ['表示画面の表の上', `el('read').querySelector('td')`],
    ['表示画面のセルの上', `el('read').querySelector('.box')`],
    ['表示画面のリンクの上', `el('read').querySelector('a')`],
];
await step('よくばりを開く（右クリックのため）', `await openNote(${path('よくばり.md')}); setView('read'); return view;`, 'read');
for (const [name, pick] of RIGHT) {
    await step('右クリック：' + name, `
        closeMenu();
        const n = ${pick};
        if (!n) return 'なし';
        n.dispatchEvent(new MouseEvent('contextmenu',
            { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
        await new Promise((g) => setTimeout(g, 250));
        const out = document.querySelectorAll('#more button').length;
        closeMenu();
        return out > 0;`, true);
}
await step('右クリック：タブ', `
    closeMenu();
    await openNote(${path('買い物.md')}, { tab: true });
    const d = el('strip').querySelector('.tab');
    if (!d) return 'なし';
    d.dispatchEvent(new MouseEvent('contextmenu',
        { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
    await new Promise((g) => setTimeout(g, 250));
    const out = document.querySelectorAll('#more button').length;
    closeMenu();
    return out > 0;`, true);
await step('右クリック：目次の見出し', `
    closeMenu();
    await openNote(${path('よくばり.md')});
    if (!tocOn) toggleToc();
    await new Promise((g) => setTimeout(g, 600));
    const h = el('toc').querySelector('.h');
    if (!h) return 'なし';
    h.dispatchEvent(new MouseEvent('contextmenu',
        { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
    await new Promise((g) => setTimeout(g, 250));
    const out = document.querySelectorAll('#more button').length;
    closeMenu();
    if (tocOn) toggleToc();
    return out > 0;`, true);

// 十三。まとめて選択したときのメニュー（一括タグ・移す・消す）
await step('選んでメニューを出す', `
    pickAll();
    pickedMenu({ x: 300, y: 300 });
    await new Promise((g) => setTimeout(g, 250));
    const out = document.querySelectorAll('#more button').length;
    closeMenu();
    unpickAll();
    return out > 2;`, true);

// 十三の二。**すべてのテーマ**（依頼 495）。amber 独自の3つと、cian と同じ21個。
// どのテーマに切り替えても文字の色と背景の色が異なり、切り替えで例外が発生しないことを確認する。
await step('テーマ：二十四の配色ぜんぶ着せられる', `
    const was = theme;
    const out = [];
    for (const [k, n] of THEMES) {
        setTheme(k);
        await new Promise((g) => setTimeout(g, 30));
        const css = getComputedStyle(document.documentElement);
        const ink = css.getPropertyValue('--ink').trim();
        const paper = css.getPropertyValue('--paper').trim();
        if (!ink || !paper || ink === paper) out.push(n + ': ' + ink + '/' + paper);
    }
    setTheme(was);
    if (THEMES.length !== 24) return '配色が ' + THEMES.length + ' 種類です（期待する値は 24）';
    return out.length ? out.join(' / ') : true;`, true);

// 十四。**残りの命令。** ダイアログを開く命令は `await` しない。
const LATER = [
    ['タグ設定', `cmdTags();`],
    ['フォルダへ移動', `cmdMove();`],
    ['通知設定', `cmdRemind();`],
    ['テーマ', `cmdTheme();`],
    ['vim の入切', `cmdVim();`],
    ['行番号', `cmdLineNo();`],
    ['ambər について', `cmdAbout();`],
    ['ノートを探す', `openFind();`],
    ['期間で絞る', `openDrawer('when');`],
    // 同期。サインインしていない場合は「Google でサインイン」のダイアログが表示され、この項目で閉じる。
    ['同期', `cmdSync();`],
];
for (const [name, call] of LATER) {
    await step('命令：' + name, `
        await openNote(${path('よくばり.md')});
        ${call}
        await new Promise((g) => setTimeout(g, 400));
        closeSheet(null);
        closeMenu();
        if (typeof closeDrawer === "function") closeDrawer();
        return true;`, true);
}
await step('命令：現状バージョン保存', `await cmdKeepNow(); return true;`, true);

/// **入力を求める命令には、このスクリプトが応答する。** `await` すると、ダイアログが閉じられるのを
/// 待つため応答が返らない。そのため、命令を呼び出したあとは待たずに、表示されたダイアログに応答する。
/// 応答しないと、その先の処理を一度も実行できないため。
///
/// **応答は1回では足りない場合がある。** 「家族と共有する」はフォルダを作成するかを確認したあと、
/// もう一度**名前**の入力を求める。そのため、最大5回まで応答する。
/// 選択するダイアログの場合は1つ目の候補を押下し、入力するダイアログの場合は文字を入力する。
const answering = (call, then) => `
    ${call}
    for (let i = 0; i < 5; i += 1) {
        await new Promise((g) => setTimeout(g, 450));
        if (el('veil').hidden) break;
        const first = document.querySelector('#veil #sheet .items .it');
        if (first) { first.click(); continue; }
        const box = document.querySelector('#veil input');
        closeSheet(box && box.value ? box.value : '試し');
    }
    await new Promise((g) => setTimeout(g, 900));
    ${then}`;

await step('命令：家族と共有する', answering(
    `await openNote(${path('買い物.md')}); cmdToShare();`,
    `return state.notes.some((n) => n.shared);`), true);
// **確認するのは、そのノート1本だけとする。** フォルダを作成した時点で、そのフォルダに元からあった
// ノート（`家族/買い物リスト.md`）も共有になる。そのため、「共有されたノートが1本も無いこと」で
// 確認すると、結果が真にならないため。
await step('命令：共有をやめる', answering(
    `const was = state.open.title; cmdToShare();`,
    `return !state.notes.some((n) => n.title === was && n.shared);`), true);
// **フォルダとブックマークグループの名前の「/」は全角になり、階層を作らない**（依頼 211・797）。
// 作成・名前の変更・左の列の「＋」のどれから入力しても同じ結果になることを確認する。
// 下の階層は親を右クリックして作成する決まりで、「/」で階層ができる操作が1つでも残ると、決まりが崩れるため。
await step('フォルダ：名前の「/」は全角になり、階層を作らない（作成・名前の変更・グループ）', `
    const pause = () => new Promise((g) => setTimeout(g, 450));
    const root = state.root;
    const made = cmdMkBook(root);
    await pause(); closeSheet('区切り/作成');
    const full = await made;
    if (full !== root + '/区切り／作成') return 'フォルダの作成: ' + full;
    const ren = railRename('book', full);
    await pause(); closeSheet('区切り/変更');
    await ren;
    const now = root + '/区切り／変更';
    if (state.dest.what !== now) return 'フォルダの名前の変更: ' + state.dest.what;
    let there = false;
    try { await ask('mkbook', { dir: now }); } catch { there = true; }
    await toBin(now);
    if (!there) return '名前を変えたフォルダがありません';
    const shelf = railPlus('star');
    await pause(); closeSheet('区切り/週次');
    await shelf;
    await reload({ quiet: true });
    const ok = state.stars.includes('区切り／週次') && !state.stars.includes('区切り');
    await dropShelf('区切り／週次');
    await reload({ quiet: true });
    return ok ? true : 'ブックマークグループ: ' + state.stars.join(' / ');`, true);
// **ノートを移したあと、そのタブから保存できるかを確認する。**
// 共有に入れる・外す・フォルダへ移す の操作は、ノートのパスを変える。タブが保存しているノートだけが
// 古いパスのまま残ると、そのタブへ戻ったときに保存が「No such file」で失敗する。
// 画面には変化が無く、同期が「変わっていません」と表示するまで気づけない。
// そのため、**入力した文字がファイルに書き込まれるか**で確認する。
await step('移したあとでも、そのタブから保存できる', `
    await openNote(${path('よくばり.md')});
    await openNote(${path('買い物.md')});
    setView('write');
    await new Promise((g) => setTimeout(g, 300));
    const nl = String.fromCharCode(10);
    const v = editor.getValue();
    loading = true;
    editor.setValue(v + (v.endsWith(nl) ? '' : nl) + '- 移したあとの一行' + nl);
    loading = false;
    readStale();
    state.dirty = true;
    await save();
    await new Promise((g) => setTimeout(g, 400));
    const disk = (await ask('read', { path: state.root + '/買い物.md' })).text;
    return disk.includes('- 移したあとの一行') ? true
        : 'ファイルに書き込まれません（開いているのは ' + state.open.path.replace(state.root, '') + '）';`, true);
await step('命令：サンプルのノートを入れる', answering(
    `cmdWelcome();`,
    `return state.notes.length > 0;`), true);

// 十五。**処理に失敗する場合。** 失敗した場合の表示と処理を、ここで確認する。
await step('無いノートを開く', `
    try { await openNote(state.root + '/ありません.md'); } catch { /* 例外になってよい */ }
    return true;`, true);
await step('無いパスを core に訊く', `
    try { await ask('read', { path: state.root + '/ありません.md' }); return '通った'; }
    catch { return true; }`, true);
await step('外へ出られないとき', `
    const r = await window.amber.fetchPage('http://127.0.0.1:1/');
    return typeof r.error === 'string';`, true);
await step('ページではない URL', `
    const r = await window.amber.fetchPage('file:///etc/hosts');
    return typeof r.error === 'string';`, true);
await step('パスの形になっていないもの', `
    const r = await window.amber.fetchPage('とりこんで');
    return typeof r.error === 'string';`, true);
await step('壊れた HTML を貼る', `
    const md = webToMd('<div><p>本文<span>途切れ', 'https://example.com/');
    return md.includes('本文');`, true);
await step('空を貼る', `return webToMd('', '') === '';`, true);
await step('競合の控えがあるノート', `
    const clash = state.notes.find((n) => /競合コピー/.test(n.path));
    if (!clash) return 'なし';
    await openNote(clash.path);
    return !!state.open;`, true);

// 十六。Web から取り込む（walk.sh が手元にページを用意した場合のみ）
if (process.env.SITE) {
    await step('Web から取り込む', `
        const got = await window.amber.fetchPage(${JSON.stringify(process.env.SITE)});
        if (got.error) return got.error;
        // **デスクトップ版の cmdClip と同じ呼び出し方にする。** 別の呼び出し方で確認すると、
        // cmdClip の呼び出し方が変わった場合に、この項目だけが古い呼び出し方のまま通ってしまうため
        // （この中には逆引用符を書けない。先頭の注意のとおり）。
        const md = webToMd(bestPart(got.html), got.url);
        return md.includes('#') && md.length > 20;`, true);
}

/* 十六の二。**キーボードだけで一通り操作できるか**（依頼 447）
 *
 * ショートカットキーは2か所に書いてある。**表示する側**（CMDS の key）と、**処理する側**
 * （keydown の if の並び）である。別々に書いてあるため、片方だけを修正すると、メニューにも
 * パレットにも表示されているのに、押下しても何も起きないキーができる。
 *
 * 確認するのは2つである。**同じキーを、二つの命令が名乗っていないこと**（先に書いた命令が優先され、
 * あとの命令はそのキーで実行できないため）と、**一覧に載っているキーを押下すると
 * デスクトップ版の状態が変わること**。
 */

await step('鍵：同じキーを、二つの命令が名乗っていない', `
    const seen = new Map();
    const dup = [];
    for (const c of CMDS) {
        if (!c.key) continue;
        if (seen.has(c.key)) dup.push(c.key + ' は ' + seen.get(c.key) + ' と ' + c.id);
        else seen.set(c.key, c.id);
    }
    return dup.length ? dup.join(' / ') : true;
`, true);

// **この項目だけ待ち時間を長くする。** 約40個のキーを1つずつ、押下する前に状態を元に戻してから
// 押下するため、初期設定の待ち時間では足りず、時間切れで失敗するため。
const patience = process.env.PATIENCE;
process.env.PATIENCE = '60000';
await step('鍵：表に載っているキーが、すべて動作する', `
    // 開いたノートの履歴を作っておく。履歴が無いと、前へ戻るキーは正しい動作として何もしないため。
    for (const n of state.notes.slice(0, 2)) {
        await openNote(n.path);
        await new Promise((g) => setTimeout(g, 120));
    }
    const CODE = { '/': 'Slash', '←': 'ArrowLeft', '→': 'ArrowRight',
                   '+': 'Equal', '−': 'Minus', '0': 'Digit0', 'Esc': 'Escape' };
    const spec = (label) => {
        const meta = label.includes('⌘');
        const shift = label.includes('⇧');
        const alt = label.includes('⌥');
        const rest = label.replace(/[⌘⇧⌥ ]/g, '');
        const fkey = rest.charCodeAt(0) === 70 && rest.length > 1
            && !isNaN(Number(rest.slice(1)));
        if (fkey) return { code: rest, key: rest, meta, shift, alt };
        return { code: CODE[rest] || ('Key' + rest.toUpperCase()),
                 key: rest.toLowerCase(), meta, shift, alt };
    };
    const press = (label) => {
        const s = spec(label);
        document.dispatchEvent(new KeyboardEvent('keydown', {
            code: s.code, key: s.key, metaKey: s.meta, ctrlKey: false,
            shiftKey: s.shift, altKey: s.alt, bubbles: true, cancelable: true,
        }));
    };
    // **デスクトップ版の状態を記録する。** 何が起きたかまでは確認しない。確認しようとすると
    // 命令ごとの確認を約40個書くことになり、保守できなくなるため。
    const snap = () => JSON.stringify({
        view, zen, fontStep, railOff, listOff, tocOn,
        veil: !el('veil').hidden, more: !el('more').hidden,
        emoji: !el('emoji').hidden, newform: !el('newform').hidden, open: state.open,
        tabs: (state.tabs || []).length, notes: state.notes.length,
        find: document.activeElement === el('find'),
        said: el('say').classList.contains('on') ? el('say').textContent : '',
        len: (state.open && editor) ? editor.getValue().length : 0,
    });
    const reset = () => {
        if (!el('emoji').hidden) closeEmoji();
        if (!el('more').hidden) closeMenu();
        if (!el('veil').hidden) closeSheet(null);
        if (!el('newform').hidden) el('nncancel').click();
        if (zen) setZen(false);
        setFont(0, true);
        if (railOff) toggleRail();
        if (listOff) toggleList();
        if (tocOn) toggleToc();
        setView('read');
        if (document.activeElement === el('find')) el('find').blur();
        el('say').classList.remove('on');
    };
    // 押下する前に、キーが動作する状態にしておく。押下しても状態が変わらないのは、
    // 「キーが動作していない」場合と「既にその状態になっている」場合の2通りがある。
    // 後者を失敗として報告すると、この検査の結果を信頼できなくなるため。
    const pause = (ms) => new Promise((g) => setTimeout(g, ms));
    const NOTE = ${path('よくばり.md')};
    await openNote(NOTE);
    await pause(150);
    const first = editor ? editor.getValue() : '';
    // 元に戻す操作の履歴を作る。**ノートを開き直すと履歴が消える**ため、そのキーを押下する直前に作る
    // （前へ戻るキーが先に実行され、ノートを開き直しているため）。
    // **保存は2回必要である。** 1回目は現在の状態を記録するだけで、履歴が積まれるのは
    // 2回目からのため（keepStep）。**コード画面で**保存しないと、保存は表示画面の側の文字列を
    // 使うため、エディタに入れた文字列が書き込まれない。
    const seed = async () => {
        await openNote(NOTE);
        await pause(150);
        setView('write');
        await pause(150);
        for (const tail of ['x', 'xy']) {
            editor.setValue(first + tail);
            state.dirty = true;
            await save();
            await pause(200);
        }
    };
    const ready = {
        // 文字の大きさは reset で 0 に戻るため、0 に戻すキーだけは事前に大きさを変えておく。
        font0: async () => { setFont(2, true); },
        undo: seed,
        redo: async () => { await seed(); press('⌘Z'); await pause(240); },
    };
    const dead = [];
    for (const c of CMDS) {
        if (!c.key) continue;
        // **OS のダイアログを開くキーは押下しない。** ダイアログを閉じる人がいないため、
        // ここで総ざらいが止まる（ダイアログを開く命令を await しないのと同じ理由）。
        if (c.id === 'outside') continue;
        reset();
        if (ready[c.id]) await ready[c.id]();
        await new Promise((g) => setTimeout(g, 90));
        const before = snap();
        press(c.key);
        await new Promise((g) => setTimeout(g, 220));
        if (snap() === before) dead.push(c.id + ' ' + c.key);
    }
    reset();
    // 変更した文字列を元に戻す。このあとの往復の試験を、変更されたノートで始めないため。
    await openNote(NOTE);
    await pause(150);
    setView('write');
    await pause(120);
    if (editor && editor.getValue() !== first) {
        editor.setValue(first);
        state.dirty = true;
        await save();
        await pause(200);
    }
    return dead.length ? dead.join(' / ') : true;
`, true);
if (patience === undefined) delete process.env.PATIENCE; else process.env.PATIENCE = patience;

/* 十六の三。**ノートから使われていない画像**（依頼 449） */

await step('使われていない画像：指されている 1 つは巻き込まない', `
    const got = await window.amber.call('spare', { path: state.root });
    const names = (got.pictures || []).map((p) => p.rel);
    if (names.some((n) => n.includes('1788000001'))) return '使っている画像が一覧に表示されています';
    if (!names.some((n) => n.includes('1788000002'))) return '使っていない画像が一覧に表示されていません';
    if ((got.unsure || []).length) return '読めないノートがあります: ' + got.unsure.join('・');
    return true;
`, true);

await step('使われていない画像：小さく並ぶ', `
    await cmdSpare();
    await new Promise((g) => setTimeout(g, 300));
    const cells = el('spare').querySelectorAll('.cell').length;
    const shots = el('spare').querySelectorAll('.cell img').length;
    el('spare').hidden = true;
    return cells > 0 && cells === shots;
`, true);

/* 十六の三の二。**ウィンドウをドラッグする領域の中に、押下できる要素を置かない**（依頼 477） */

await step('上部のバー：押下できる要素が、ウィンドウをドラッグする領域の中に入っていない', `
    // **none は「ドラッグしない」ではなく「ドラッグの領域から除外しない」という意味である。**
    // 親要素がドラッグの領域（drag）の場合、何も指定していない子要素はその領域に含まれたままになり、
    // OS が先にクリックを受け取る。その結果、onclick が一度も呼び出されない。
    //
    // **スクリプトから送ったクリックでは、この不具合を検出できない。** el.click() は OS を通らないため、
    // タイトルを入力できない状態でも試験が通る。そのため、クリックの処理ではなく**ドラッグの領域の指定**を確認する。
    const region = (x) => getComputedStyle(x).webkitAppRegion;
    const stuck = [];
    for (const x of document.querySelectorAll(
        'button, input, textarea, select, a[href], [contenteditable], .dest, .row, .it, .slot')) {
        if (x.closest('[hidden]')) continue;
        let at = x;
        while (at) {
            const r = region(at);
            if (r === 'no-drag') break;
            if (r === 'drag') {
                stuck.push('#' + (x.id || '') + '.' + (x.className || x.tagName));
                break;
            }
            at = at.parentElement;
        }
    }
    return stuck.length ? 'ウィンドウをドラッグする領域の中に ' + stuck.length + ' 個あります: ' + stuck.slice(0, 5).join(' / ')
        : true;
`, true);

/* 十六の四。**カレンダー**（依頼 453） */

await step('カレンダー：左の列から開ける', `
    const row = el('rail').querySelector('.dest[data-kind="cal"]');
    if (!row) return '左の列にありません（パレットを知っている人しか開けません）';
    if (row.textContent.trim() !== 'カレンダー') return '名前が ' + row.textContent.trim() + ' です';
    row.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    await new Promise((g) => setTimeout(g, 800));
    const open = !el('cal').hidden;
    // **ノートの一覧は変わらない。** カレンダーは行き先ではないため、押下しても
    // ノートの一覧が空にならないことを確認する。
    const kept = state.dest.kind !== 'cal';
    // **開いているあいだは、左の列のカレンダーが選択された表示になる**（依頼 477）。
    // そして、行き先（すべてのノート）の選択の表示は消える（依頼 510）。
    const lit = el('rail').querySelector('.dest[data-kind="cal"]').classList.contains('on');
    const other = [...el('rail').querySelectorAll('.dest.on')].filter((d) => d.dataset.kind !== 'cal').length;
    // **ノートと同じ場所に表示される**（依頼 478）。ダイアログではないため、
    // ノートの画面は隠れている。
    const wide = el('cal').closest('#pane') && el('work').hidden;
    calShut();
    if (!open) return '開きませんでした';
    if (!lit) return '左の列のカレンダーが選択された表示になりません';
    if (other) return 'カレンダーを開いているのに、ほかの行き先も ' + other + ' 個が選択された表示です';
    if (!wide) return 'ノートと同じ場所に表示されていません';
    if (el('rail').querySelector('.dest[data-kind="cal"]').classList.contains('on')) {
        return '閉じても選択された表示のままです';
    }
    return kept ? true : '一覧の行き先まで変わりました';
`, true);

await step('カレンダー：ひと月ぶんが出る', `
    // **月の表示から始める。** 表示の種類は設定に記録されているため、前回を日や週で閉じていれば
    // 日や週で開き、日のセルの数が合わなくなるため。
    calView = 'month';
    calGroup = false;
    calMonth = { y: 2026, m: 9 };
    calDay = '2026-09-09';
    await cmdCalendar();
    await new Promise((g) => setTimeout(g, 400));
    if (el('cal').hidden) return '開きません';
    const cells = el('cal').querySelectorAll('.d[data-day]').length;
    if (cells !== 30) return '九月なのに ' + cells + ' 日あります';
    const one = calSlots.filter((s) => s.kind === 'once' && s.title === '面談');
    const rep = calSlots.filter((s) => s.kind === 'repeat' && s.title === '週報');
    if (one.length !== 1) return '一度きりが ' + one.length + ' 件です';
    if (rep.length !== 5) return '毎週水曜が ' + rep.length + ' 回です';
    return true;
`, true);

await step('カレンダー：日・週・月を切り替えられる', `
    calGroup = false;   // 設定に記録された「みんなの表」が有効だと、時間の表が表示されないため
    calMonth = { y: 2026, m: 9 };
    calDay = '2026-09-09';
    for (const v of ['week', 'day', 'month']) {
        const b = el('cal').querySelector('.seg button[data-view=' + JSON.stringify(v) + ']');
        if (!b) return v + ' の切り替えがありません';
        b.click();
        await new Promise((g) => setTimeout(g, 700));
        if (calView !== v) return v + ' に変わりません';
        const hours = !el('cal').querySelector('.hours').hidden;
        if (v === 'month' && hours) return '月なのに時間の表が出ています';
        if (v !== 'month' && !hours) return v + ' なのに時間の表が出ていません';
    }
    return true;
`, true);

await step('カレンダー：終日の段に、ノートは出さない', `
    calView = 'week';
    calDay = '2026-09-09';
    await drawCal();
    await new Promise((g) => setTimeout(g, 700));
    // 面談は remind: を持つため、予定として表示される。その日に書いたノートとしても数えられるが、
    // 終日の段には表示しない（上と下に2回並べないため）。
    const ad = [...el('cal').querySelectorAll('.ad')].map((x) => x.textContent);
    const twice = ad.filter((t) => t.includes('面談')).length;
    calView = 'month';
    await drawCal();
    return twice === 0 ? true : '終日の段に ' + twice + ' 回出ています';
`, true);

await step('カレンダー：予定に出ているノートを、セル目でもう一度出さない', `
    // 面談は remind: を持つため、予定として表示される。その日に書いたノートとしても数えられるが、
    // 同じ日のセルに2回並べない（2件あるように見えるため）。
    calView = 'month';
    calDay = '2026-09-09';
    await drawCal();
    await new Promise((g) => setTimeout(g, 700));
    const cell = el('cal').querySelector('.d[data-day="2026-09-09"]');
    if (!cell) return '九日のセル目がありません';
    const hits = cell.textContent.split('面談').length - 1;
    return hits === 1 ? true : '面談が ' + hits + ' 回出ています';
`, true);

await step('カレンダー：セル目を二度押しすると、その日に予定を足すダイアログが出る', `
    calView = 'month'; calGroup = false; calMonth = { y: 2026, m: 9 }; calDay = '2026-09-09';
    await drawCal();
    const cell = el('cal').querySelector('.d[data-day="2026-09-17"]');
    cell.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 10, clientY: 10 }));
    await new Promise((g) => setTimeout(g, 300));
    const open = !el('evform').hidden;
    const head = el('evform').querySelector('.hd').textContent;
    el('evcancel').click();
    if (!open) return 'ダイアログが出ません';
    return head.includes('9/17') || head.includes('17日') || head.includes('09-17') ? true : '日が違います: ' + head;`, true);
await step('カレンダー：右クリックすると「予定を追加」のメニューが出る', `
    const cell = el('cal').querySelector('.d[data-day="2026-09-17"]');
    cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 }));
    await new Promise((g) => setTimeout(g, 250));
    const rows = [...el('more').querySelectorAll('button')].map((b) => b.textContent);
    closeMenu();
    return rows.some((r) => r.includes('予定を追加')) ? true : JSON.stringify(rows);`, true);
await step('カレンダー：予定の上で右クリックすると、直すパスが出る', `
    const chip = el('cal').querySelector('.d[data-day="2026-09-09"] .ev[data-at]');
    if (!chip) return '面談のラベルがありません';
    chip.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 }));
    await new Promise((g) => setTimeout(g, 250));
    const rows = [...el('more').querySelectorAll('button')].map((b) => b.textContent);
    closeMenu();
    return rows.some((r) => r.includes('ノートを開く')) && rows.some((r) => r.includes('予定を追加')) ? true : JSON.stringify(rows);`, true);
await step('カレンダー：土日を隠すと、月は五列・週は五本になる', `
    calWeekend = false;
    calView = 'month';
    await drawCal();
    const cells = el('cal').querySelectorAll('.d[data-day]').length;
    calView = 'week';
    await drawCal();
    const lanes = el('cal').querySelectorAll('.lane').length;
    calWeekend = true;
    calView = 'month';
    await drawCal();
    const back = el('cal').querySelectorAll('.d[data-day]').length;
    if (cells !== 22) return '九月の平日が ' + cells + ' 日あります（22 のはず）';
    if (lanes !== 5) return '週が ' + lanes + ' 本です';
    return back === 30 ? true : '戻すと ' + back + ' 日です';`, true);
await step('カレンダー：出さない予定表のものは、どの見方にも出ない', `
    calHide = ['me'];
    calView = 'month';
    await drawCal();
    // 予定のラベル（.ev.once）が消えていることを確認する。面談は「その日に書いたノート」としても
    // 並ぶため、文字列で確認すると残っているように見えるため。
    const month = !!el('cal').querySelector('.ev.once, .ev.repeat');
    calView = 'week'; calDay = '2026-09-09';
    await drawCal();
    const week = !!el('cal').querySelector('.blk, .ad');
    calHide = [];
    calView = 'month';
    await drawCal();
    const back = !!el('cal').querySelector('.ev.once');
    if (month) return '隠したのに月に出ています';
    if (week) return '隠したのに週に出ています';
    return back ? true : '戻しても出ません';`, true);

/* **端末のカレンダーに入った予定の色**（依頼 703・甲）
 *
 * ノートの予定は front matter の `color:` で色を付けられる。しかし、画面から登録した予定は
 * **端末のカレンダーに入り、ノートを持たない**ため、色はメモ欄の最後の行に書いてある（`#色:カーマイン`）。
 *
 * ここで確認するのは、**デスクトップ版がメモ欄の色を読み取って予定に色を付けるか**である。
 * メモ欄から色を取り出すのは core のため、実際の core に問い合わせる。読み取り方がデスクトップ版と core で
 * 異なっていれば、この項目が失敗する。
 */
await step('カレンダー：端末の予定表の予定も、メモ欄に書いた色で塗られる', `
    // **drawCal は予定を作り直す**ため、試験用に追加した予定を残したまま描画させることはできない。
    // そのため、読み取る関数（readCalTags）と色を付ける関数（evPaint）を、それぞれ直接呼び出す。
    const memo = '駅前で待ち合わせ。' + String.fromCharCode(10) + String.fromCharCode(10) + '#色:カーマイン #全員に通知:10分前';
    const 一本 = [{ day: '2026-09-11', at: '15:00', title: '歯医者', path: 'ev-1', kind: 'here', notes: memo, tags: [], color: '' }];
    await readCalTags(一本);
    if (一本[0].color !== 'カーマイン') return 'メモ欄の色を読めていません: ' + JSON.stringify(一本[0].color);
    // 利用者が書いた文章が、タグの行として読み取られていないことを確認する。
    const 読み = await window.amber.call('caltag', { notes: memo });
    if (読み.body !== '駅前で待ち合わせ。') return '利用者の文章が変わっています: ' + JSON.stringify(読み.body);
    if (読み.alarmMin !== 10) return '何分前かを読めていません: ' + JSON.stringify(読み.alarmMin);
    if ((読み.tags || []).length) return '色を人の名前として読んでいます: ' + JSON.stringify(読み.tags);
    // 色がそのままラベルの色になることを確認する。色を書いていない場合は、何も追加しないこと。
    const 塗り = evPaint(一本[0]);
    if (!塗り.includes('c0392b')) return 'ラベルの色になっていません: ' + JSON.stringify(塗り);
    return evPaint({ color: '' }) === '' ? true : '色を書いていないのに色が付いています';`, true);

await step('カレンダー：予定表の一覧は、取得元を括弧に入れて表示する', `
    // **試験の環境には、この Mac のカレンダーを参照する許可が無い**（amber-cal が断る）。
    // 確認したいのは「OS が返したものを core に渡して、同じ文字列で表示する」処理のため、
    // OS から返ってきたものとして calShelves を直接呼び出す。
    const 来た = { ok: true, shelves: [
        { title: 'ファミリー', source: 'iCloud', writable: true },
        { title: '日本の祝日', source: 'その他', writable: false },
        { title: '誕生日', source: 'iCloud', writable: false },
        { title: '誕生日', source: 'Gmail', writable: false },
    ] };
    const 行 = await calShelves(来た);
    if (行.length !== 3) return '行が ' + 行.length + ' 本です（同じ名前はまとめるべきです）';
    if (行[0].name !== 'ファミリー（iCloud）') return '出どころが表示されていません: ' + JSON.stringify(行[0].name);
    if (行[1].name !== '日本の祝日（その他・参照のみ）') return '「参照のみ」と表示されていません: ' + JSON.stringify(行[1].name);
    if (行[2].name !== '誕生日（iCloud・Gmail・参照のみ）') return '同じ名前をまとめていません: ' + JSON.stringify(行[2].name);
    // **キーの形は変えない。** 変えると、非表示にした予定表の設定と一致しなくなり、
    // 非表示にした予定表が通知なく再び表示されるため。
    if (行[0].key !== 'here:ファミリー') return 'キーの形が変わっています: ' + JSON.stringify(行[0].key);
    // グループの予定表に選択されているものは、そのことを表示する。
    const もと = groupCal;
    groupCal = { id: '', name: 'ファミリー' };
    const 入り = await calShelves(来た);
    groupCal = もと;
    if (入り[0].name !== 'ファミリー（iCloud・グループの予定表）') return '「グループの予定表」と表示されていません: ' + JSON.stringify(入り[0].name);
    // **古い amber-cal は shelves を返さない。** その場合は名前だけを表示し、出どころの括弧を付けない。
    // 出どころが分からないため。
    const 古い = await calShelves({ ok: true, calendars: ['自宅'] });
    return 古い[0].name === '自宅' ? true : '出どころが分からないのに括弧を表示しています: ' + JSON.stringify(古い[0].name);`, true);

// **予定表ごとに色が分かれる**（依頼 711）。複数の予定表を同期した場合に、すべての予定が
// 同じ色に見えると、どの予定表の予定かを区別できないため。
await step('カレンダー：予定表ごとに色が分かれる', `
    const もと = JSON.stringify(calShelfColors);
    try {
        // **試験の環境では、この Mac のカレンダーを参照できない**（許可が無い）ため、
        // 利用者が選んだ色の設定だけを使う。確認したいのは「予定表ごとに違う色になるか」である。
        calShelfColors = { 自宅: '#1fa3a3', 妻: '#c0392b' };
        if (shelfHex('自宅') !== '#1fa3a3') return '選んだ色が反映されていません: ' + shelfHex('自宅');
        if (shelfHex('妻') === shelfHex('自宅')) return '別の予定表でも同じ色です';
        if (shelfHex('知らない予定表') !== '') return '知らない予定表に色を付けています';
        // 色を決める順序は core（caltint）が持つ。予定を読み込むときに色を決め、予定に記録する。
        const 予定 = [
            { kind: 'here', from: '自宅', color: '' },
            { kind: 'here', from: '妻', color: '' },
            { kind: 'here', from: '自宅', color: 'カーマイン' },
            // **ノートに書いた予定は once か repeat である。** note は日付の無い通常のノートで、
            // 琥珀色にしない。
            // （この中にはバッククォートを書けない。テンプレートが閉じるため）
            { kind: 'once', from: '', color: '' },
            { kind: 'note', from: '', color: '' },
        ];
        await paintAll(予定);
        if (予定[0].paintHex !== '#1fa3a3') return '予定表の色が付いていません: ' + 予定[0].paintHex;
        if (予定[1].paintHex !== '#c0392b') return '2件目が同じ色です: ' + 予定[1].paintHex;
        // **予定に書いてある色を、予定表の色より優先する。**
        if (予定[2].paintHex !== '#c0392b' || 予定[2].paint !== 'event') {
            return '予定の色が優先されていません: ' + 予定[2].paint + ' ' + 予定[2].paintHex;
        }
        // **ノートの予定には色を返さない。** 琥珀色の濃さは CSS が決めるため。
        if (予定[3].paint !== 'plan' || 予定[3].paintHex !== '') return 'ノートの予定に色を決めています: ' + 予定[3].paint + ' ' + 予定[3].paintHex;
        // **日付の無いノートは、琥珀色にもしない。**
        if (予定[4].paint !== 'other') return '通常のノートに予定の色を付けています: ' + 予定[4].paint;
        // ラベルに付ける style も、決まった色だけとする。
        if (!evPaint(予定[0]).includes('#1fa3a3')) return 'ラベルに色が付いていません: ' + evPaint(予定[0]);
        if (evPaint(予定[3]) !== '') return 'ノートの予定に style を足しています: ' + evPaint(予定[3]);
        return true;
    } finally {
        calShelfColors = JSON.parse(もと);
    }`, true);

// **左の列：カレンダーを開いているあいだは、カレンダーだけが選択された表示になる**
// （RQ-F-CAL-03・依頼 510・554）。ほかの行き先を押下したら、カレンダーは閉じる。
await step('カレンダー：開いているあいだは左の列でカレンダーだけが選ばれ、ほかの行き先を押すと閉じる', `
    await cmdCalendar();
    await new Promise((g) => setTimeout(g, 500));
    const on = () => [...el('rail').querySelectorAll('.dest.on')].map((d) => d.dataset.kind);
    if (el('cal').hidden) return 'カレンダーが開いていません';
    const opened = on();
    if (opened.length !== 1 || opened[0] !== 'cal') return '開いているのに、ほかの行き先も選ばれています: ' + opened.join('、');
    const all = el('rail').querySelector('.dest[data-kind="all"]');
    if (!all) return '「すべてのノート」の行がありません';
    // 左の列の行は、マウスのボタンを押し下げたときに動く（drawRail の onmousedown）。click() は
    // mousedown を発生させないため、利用者が押下したときと同じイベントを送る。
    all.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    all.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }));
    all.click();
    await new Promise((g) => setTimeout(g, 400));
    if (!el('cal').hidden) return '「すべてのノート」を押しても、カレンダーが閉じません';
    const after = on();
    if (after.includes('cal')) return '閉じたのに、カレンダーが選ばれたままです';
    if (!after.includes('all')) return '「すべてのノート」が選ばれていません: ' + after.join('、');
    return true;`, true);

// **期日の来た繰り返しのノートを、デスクトップ版でも複製する**（依頼 747）。
// 2回目は複製しない（`last:` が進むため）。
await step('繰り返し：期日の来たノートを、デスクトップ版でも一度だけ複製する', `
    const ymd = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const today = ymd(new Date()), yesterday = ymd(new Date(Date.now() - 86400000));
    const at = state.root + '/毎日の試し.md';
    await ask('write', { path: at, text: '---\\ntitle: 毎日の試し\\nrepeat: daily 09:00\\nlast: ' + yesterday + '\\n---\\n# 毎日の試し\\n' });
    await new Promise((g) => setTimeout(g, 2100));   // core が記録した時刻より後になるまで待つ
    try {
        const one = await catchUp();
        if (one !== 1) return '1本作成するべきですが、' + one + ' 本作成しました';
        await reload({ quiet: true });
        if (!state.notes.some((n) => n.title === '毎日の試し ' + today)) return '今日の複製が一覧にありません';
        await new Promise((g) => setTimeout(g, 2100));
        const two = await catchUp();
        return two === 0 ? true : '2回目に ' + two + ' 本作成しました';
    } finally {
        for (const n of state.notes.filter((n) => /^毎日の試し/.test(n.title || ''))) {
            try { await ask('delete', { path: n.path }); } catch { /* 既に削除されている */ }
        }
        await reload({ quiet: true });
    }`, true);

// **招待された側のグループカレンダーは、起動し直しても外れない**（依頼 731）。
// 招待された側は id を持たないため、id の無いものを除外すると、起動時の読み込みで外れるため。
await step('カレンダー：招待された側のグループカレンダー（id なし）も、起動し直して読める', `
    const 招待 = groupOf({ group: { id: '', name: 'みんなの予定' }, groupAsked: true });
    if (!招待 || 招待.name !== 'みんなの予定') return '招待された側のグループカレンダーが外れます: ' + JSON.stringify(招待);
    const 持ち主 = groupOf({ group: { id: 'g1', name: 'みんなの予定' } });
    if (!持ち主 || 持ち主.id !== 'g1') return '持ち主の id が残りません';
    if (groupOf({ group: {} }) !== null || groupOf({}) !== null) return '名前の無いものを読んでいます';
    return true;`, true);

// **グループカレンダーがあるときの絞り込み**（RQ-F-CAL-22・依頼 529）。
// 実際の Google には接続できないため、グループカレンダーには模擬の値を入れる。
await step('カレンダー：グループカレンダーがあるとき、両方・自分だけ・グループで絞り込める', `
    const もとG = groupCal, もとS = calSide, もとSlots = calSlots, もとHide = calHide;
    try {
        groupCal = { name: '走査のグループ', id: 'g-walk' };
        calHide = [];
        calSlots = [
            { kind: 'here', from: '走査のグループ', title: 'グループの予定', day: '2026-09-09' },
            { kind: 'here', from: '自分の予定表', title: '自分の予定', day: '2026-09-09' },
            { kind: 'once', from: '', title: 'ノートの予定', day: '2026-09-09' },
        ];
        const 見える = (side) => { calSide = side; return calShown().map((x) => x.title).sort().join('、'); };
        const both = 見える('both'), me = 見える('me'), group = 見える('group');
        if (both !== 'グループの予定、ノートの予定、自分の予定') return '両方で全部が出ていません: ' + both;
        if (me !== 'ノートの予定、自分の予定') return '自分だけにグループの予定が混ざっています: ' + me;
        if (group !== 'グループの予定') return 'グループにほかの予定が混ざっています: ' + group;
        return true;
    } finally { groupCal = もとG; calSide = もとS; calSlots = もとSlots; calHide = もとHide; }`, true);

// **予定を登録するときの行き先**（RQ-F-CAL-24・依頼 544）。どちらも選択されていない状態で開き、
// 選択するまで「登録する」を押下できない。グループを選択した場合は「だれの」が表示される。
await step('カレンダー：グループカレンダーがあるとき、行き先を選ぶまで登録できない', `
    const もとG = groupCal;
    groupCal = { name: '走査のグループ', id: 'g-walk' };
    try {
        const p = askEvent('予定を登録する（走査）', '');
        await new Promise((g) => setTimeout(g, 300));
        if (el('evform').hidden) return '登録の画面が開きません';
        if (el('evwhere').hidden) return '「どこに入れる」が出ていません';
        if (!el('evok').disabled) return '行き先を選ぶ前に「登録する」が押せます';
        const grp = el('evwhere').querySelector('[data-to="group"]');
        const me = el('evwhere').querySelector('[data-to="me"]');
        if (!grp || !me) return '「自分だけ」と「グループと共有」の選択肢がそろっていません';
        grp.click();
        await new Promise((g) => setTimeout(g, 200));
        if (el('evwho').hidden) return 'グループを選んでも「だれの」が出ません';
        if (el('evok').disabled) return 'グループを選んでも「登録する」が押せません';
        me.click();
        await new Promise((g) => setTimeout(g, 200));
        if (!el('evwho').hidden) return '自分だけにしても「だれの」が残っています';
        el('evcancel').click();
        await p;
        return true;
    } finally { groupCal = もとG; }`, true);

// **人のタグは、メモ欄の最後の1行から読み取る**（RQ-F-CAL-12・依頼 523）。
// タグを読み取るのはグループの予定だけとする。利用者が書いた文章は、タグとして読み取らない。
await step('カレンダー：グループの予定は、メモ欄の最後の一行から人のタグを読む', `
    const もとG = groupCal;
    groupCal = { name: '走査のグループ', id: 'g-walk' };
    try {
        const 予定 = [
            { kind: 'here', from: '走査のグループ', notes: '駅前で待ち合わせ。#持ち物 は傘\\n#太郎 #花子' },
            { kind: 'here', from: '自分の予定表', notes: '#太郎' },
        ];
        await readCalTags(予定);
        const tags = (予定[0].tags || []).join('、');
        if (tags !== '太郎、花子') return 'メモ欄の最後の一行のタグを読めていません: ' + tags;
        if (予定[1].tags && 予定[1].tags.length) return 'グループでない予定からタグを読んでいます: ' + 予定[1].tags.join('、');
        return true;
    } finally { groupCal = もとG; }`, true);

// **Mac のカレンダーの予定を、日ごとの予定に分ける**（RQ-F-CAL-09・12・13・依頼 718）。
// 分けるのは core（`calspread`）である。メモ欄と終わりの時刻を削除しない。削除すると、
// メモ欄の色とタグが反映されず、週と日の表で予定の長さが表示されないため。
// 実際の Mac のカレンダーには書き込まない（利用者のカレンダーに入るため）。そのため、
// Mac のカレンダーを操作する道具（amber-cal）が返す形の行を、ここで作成して渡す。
await step('カレンダー：Mac の予定表の、日をまたぐ予定は終わりの日まで並び、メモ欄と終わりの時刻を落とさない', `
    const rows = [
        { day: '2026-11-28', at: '09:00', to: '10:00', end: '2026-11-30', allDay: false,
          title: '旅行', id: 'e1', place: '', from: '自宅', notes: '' },
        { day: '2026-11-10', at: '14:00', to: '15:30', end: '2026-11-10', allDay: false,
          title: '面談', id: 'e2', place: '', from: '自宅', notes: '準備する\\n#色:カーマイン' },
        { day: '2026-11-02', at: null, to: null, end: '2026-11-04', allDay: true,
          title: '出張', id: 'e3', place: '', from: '自宅', notes: '' },
    ];
    const got = await hereSlots(rows, 2026, 11);
    const 並び = (t) => got.filter((x) => x.title === t).map((x) => x.day + ' ' + (x.at || '-')).join('、');
    if (並び('旅行') !== '2026-11-28 09:00、2026-11-29 -、2026-11-30 10:00') return '日をまたぐ予定の並びが違います: ' + 並び('旅行');
    if (並び('出張') !== '2026-11-02 -、2026-11-03 -、2026-11-04 -') return '終日の予定の並びが違います: ' + 並び('出張');
    const 面談 = got.find((x) => x.title === '面談');
    if (!面談) return '一日の予定が出ていません';
    if (面談.to !== '15:30') return '終わりの時刻を落としています: ' + 面談.to;
    if (!面談.notes.includes('#色:カーマイン')) return 'メモ欄を落としています';
    // 日をまたぐ予定の始まりの日は、その日の終わり（24:00）まで描く（依頼 807・本人の決定）。
    const 初日 = got.find((x) => x.title === '旅行' && x.day === '2026-11-28').to;
    if (初日 !== '24:00') return '日をまたぐ予定の始まりの日が、その日の終わりまで伸びていません: ' + 初日;
    return true;`, true);

await step('カレンダー：みんなの表は人ごとに色が違い、右クリックで色を選べる', `
    calView = 'week'; calGroup = true; calDay = '2026-09-09';
    const was = teamPeople;
    teamPeople = [{ name: '花木', mail: 'hanaki@example.com' }, { name: '山田', mail: 'yamada@example.com' }, { name: '佐藤', mail: 'sato@example.com' }];
    await drawCal();
    const rows = [...el('cal').querySelectorAll('.crowd .ln')];
    const colors = rows.map((r) => r.style.getPropertyValue('--lane').trim());
    const who = el('cal').querySelector('.crowd .rows .who[data-key="team:hanaki@example.com"]');
    let menu = [];
    if (who) {
        who.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 300, clientY: 300 }));
        await new Promise((g) => setTimeout(g, 200));
        menu = [...el('more').querySelectorAll('button')].map((b) => b.textContent);
        closeMenu();
    }
    calColors = { 'team:hanaki@example.com': '#3b78c9' };
    await drawCal();
    const blue = el('cal').querySelector('.crowd .ln .who[data-key="team:hanaki@example.com"]');
    const got = blue && blue.closest('.ln').style.getPropertyValue('--lane').trim();
    teamPeople = was; calColors = {}; calGroup = false; calView = 'month';
    await drawCal();
    if (rows.length < 4) return '段が ' + rows.length + ' 本です';
    if (colors.some((c) => !c)) return '色の無い段があります: ' + JSON.stringify(colors);
    // **色の値そのものを試験に書かない。** 決まりは「並んだ順に \`LANE_COLORS\` の色を順に使う」であり、
    // どの色を使うかは別の決まりである。色の値を書くと、色の一覧を変えたときに試験が失敗し続けるため、
    // 値ではなく決まりを確認する。
    if (new Set(colors.slice(0, 4)).size !== 4) return '色が偏っています: ' + JSON.stringify(colors);
    if (colors[0] !== LANE_COLORS[0] || colors[1] !== LANE_COLORS[1]) return '並び順の色が違います: ' + JSON.stringify(colors);
    const 名 = (CAL_COLORS.find(([h]) => h === LANE_COLORS[0]) || [])[1];
    if (!名 || !menu.some((m) => m.includes(名))) return '色のメニューが出ません: ' + JSON.stringify(menu);
    return got === '#3b78c9' ? true : '選んだ色になりません: ' + got;`, true);
await step('カレンダー：個人カレンダーの色を選ぶと、ラベルの色が変わる', `
    calHereColor = '#e8702a'; paintHereColor();
    const v = getComputedStyle(document.documentElement).getPropertyValue('--cal-here').trim();
    calHereColor = ''; paintHereColor();
    const back = getComputedStyle(document.documentElement).getPropertyValue('--cal-here').trim();
    return v === '#e8702a' && back === '' ? true : JSON.stringify([v, back]);`, true);

await step('カレンダー：予定を足すダイアログは、空のまま登録できず・終日なら時刻を選べない', `
    setTimeout(() => {
        el('evtitle').value = '';
        el('evok').click();
    }, 200);
    const p = askEvent('試し', '');
    await new Promise((g) => setTimeout(g, 400));
    const e1 = el('everr').hidden ? '' : el('everr').textContent;
    el('evtitle').value = '空の時刻';
    el('evstart').value = '';
    el('evok').click();
    await new Promise((g) => setTimeout(g, 100));
    const e2 = el('everr').hidden ? '' : el('everr').textContent;
    el('evall').checked = true;
    el('evall').dispatchEvent(new Event('change'));
    const off = el('evstart').disabled && el('evend').disabled;
    el('evok').click();
    const got = await p;
    if (!e1.includes('タイトル')) return 'タイトル無しで通っています: ' + JSON.stringify(e1);
    if (!e2.includes('開始')) return '時刻無しで通っています: ' + JSON.stringify(e2);
    if (!off) return '終日なのに時刻を選べます';
    return got && got.allDay && got.title === '空の時刻' && got.start === '' ? true : JSON.stringify(got);
`, true);

// **「日をまたぐ」と「アラーム」**（依頼 753・本人「両方足す」）。
// 画面の文言と決まりは iPhone 版と同じで、決まりは core（evcheck）に1か所だけ書く。
await step('カレンダー：登録の画面で、日をまたぐ予定とアラームを選べる', `
    const hadHere = hereOn;
    hereOn = false;
    try {
        const p = askEvent('試し', '22:00', '2026-12-01');
        await new Promise((g) => setTimeout(g, 400));
        if (!el('evuntilf').hidden) return '「いつまで」が、日をまたぐ前から出ています';
        const words = [...el('evalarm').options].map((o) => o.textContent).join(' ');
        if (words !== 'なし 5分前 10分前 30分前 1時間前 前日') return 'アラームの選択肢が違います: ' + words;
        if (!el('evallf').hidden) return 'アラームを選ぶ前から「全員に通知する」が出ています';
        el('evtitle').value = '夜勤';
        el('evend').value = '02:00';
        el('evok').click();
        await new Promise((g) => setTimeout(g, 300));
        const e1 = el('everr').hidden ? '' : el('everr').textContent;
        el('evmany').checked = true;
        el('evmany').dispatchEvent(new Event('change'));
        if (el('evuntilf').hidden) return '日をまたぐにしても「いつまで」が出ません';
        if (!el('everr').hidden) return '修正したのに、エラーの文言が残っています';
        el('evuntil').value = '2026-11-30';
        el('evok').click();
        await new Promise((g) => setTimeout(g, 300));
        const e2 = el('everr').hidden ? '' : el('everr').textContent;
        el('evuntil').value = '2026-12-02';
        el('evalarm').value = '10分前';
        el('evalarm').dispatchEvent(new Event('change'));
        if (el('evallf').hidden) return 'アラームを選んでも「全員に通知する」が出ません';
        const hint = el('evalarmhint').hidden ? '' : el('evalarmhint').textContent;
        el('evallwho').checked = true;
        el('evallwho').dispatchEvent(new Event('change'));
        const hint2 = el('evalarmhint').textContent;
        el('evok').click();
        const got = await p;
        if (e1 !== '終了は開始より後にしてください') return '日をまたがない 22:00〜02:00 を通しました: ' + JSON.stringify(e1);
        if (e2 !== '「いつまで」は開始の日より後にしてください') return '逆さの「いつまで」を通しました: ' + JSON.stringify(e2);
        if (!hint.includes('デスクトップ版では通知されません')) return '通知されない場面を言っていません: ' + JSON.stringify(hint);
        if (!hint2.includes('同期相手に通知されます')) return '全員に届くことを言っていません: ' + JSON.stringify(hint2);
        const want = '夜勤 2026-12-01 22:00 02:00 2026-12-02 10分前 全員';
        const seen = got && [got.title, got.day, got.start, got.end, got.until, got.alarm, got.alarmWho].join(' ');
        return seen === want ? true : seen;
    } finally { hereOn = hadHere; }`, true);

await step('カレンダー：開き直すと、日をまたぐとアラームは空に戻る', `
    const p = askEvent('試し', '', '2026-12-01');
    await new Promise((g) => setTimeout(g, 300));
    const seen = [el('evmany').checked, el('evalarm').value, el('evallwho').checked, el('evuntil').value].join(' ');
    el('evcancel').click();
    await p;
    return seen;`, 'false  false 2026-12-01');

// カレンダーを使えない端末では、iPhone 版と同じキーで front matter に書く（依頼 700・701・753）。
await step('カレンダー：予定表の使えない端末では、いつまでとアラームを前書きに書く', `
    const hadHere = hereOn;
    hereOn = false;
    const was = window.askEvent;
    window.askEvent = async () => ({ title: '前書きの夜勤', day: '2026-09-24', start: '22:00', end: '02:00',
        tags: [], toGroup: false, until: '2026-09-25', alarm: '10分前', alarmWho: '全員', color: '' });
    try { await calAdd('2026-09-24', '22:00'); } finally { window.askEvent = was; hereOn = hadHere; }
    await new Promise((g) => setTimeout(g, 800));
    const n = state.notes.find((x) => x.title === '前書きの夜勤');
    if (!n) return 'ノートがありません';
    const t = (await ask('read', { path: n.path })).text;
    const nl = String.fromCharCode(10);
    for (const line of ['remind: 2026-09-24 22:00', 'until: 2026-09-25', 'alarm: 10分前', 'alarm-who: 全員']) {
        if (!t.includes(nl + line + nl)) return line + ' がありません: ' + t.slice(0, 200);
    }
    return true;`, true);

// **予定を修正する画面**（依頼 754・本人「日時も直せるように」「両方作る」）。
// 登録と同じ画面に、現在の内容を入れて開く。日付は選択できるが、行き先・アラーム・色は表示しない。
await step('カレンダー：修正の画面は、いまの中身を入れて開き、直した日を返す', `
    const もとG = groupCal;
    groupCal = { name: '走査のグループ', id: 'g-walk' };
    try {
        const p = askEvent('予定を修正する', '', '2026-12-05', { title: '会議', day: '2026-12-05',
            allDay: false, start: '10:10', end: '11:00', until: '2026-12-05', tags: ['太郎'], group: true });
        await new Promise((g) => setTimeout(g, 400));
        const shown = [el('evtitle').value, el('evday').value, el('evstart').value, el('evend').value,
            el('evmany').checked].join(' ');
        if (shown !== '会議 2026-12-05 10:10 11:00 false') return '中身が入っていません: ' + shown;
        if (el('evdayf').hidden) return '日付が選べません';
        if (!el('evwhere').hidden) return '修正なのに「どこに入れる」が表示されています';
        if (!el('evalarmf').hidden || !el('evcolorf').hidden) return '修正なのにアラームか色が表示されています';
        if (el('evwho').hidden) return 'グループの予定なのに「だれの」が出ません';
        if (el('evok').textContent !== '修正する') return 'ボタンが ' + el('evok').textContent + ' です';
        if (el('evok').disabled) return '「修正する」が押せません';
        el('evday').value = '2026-12-07';
        el('evday').dispatchEvent(new Event('change'));
        el('evok').click();
        const got = await p;
        const seen = got && [got.title, got.day, got.start, got.end, got.until, got.tags.join(',')].join(' ');
        if (seen !== '会議 2026-12-07 10:10 11:00  太郎') return seen;
        const again = askEvent('予定を登録する', '', '2026-12-05');
        await new Promise((g) => setTimeout(g, 300));
        const back = [el('evdayf').hidden, el('evalarmf').hidden, el('evok').textContent].join(' ');
        el('evcancel').click();
        await again;
        return back === 'true false 登録する' ? true : '登録の画面に戻りません: ' + back;
    } finally { groupCal = もとG; }`, true);

// **繰り返しの予定は、押下した回を修正・削除する**（依頼 754）。どの回も同じ識別子を持っているため、
// 識別子だけで探すと、その月の最初の回が選ばれるため。
await step('カレンダー：繰り返しの予定を押すと、押した日の回を選ぶ', `
    const was = calSlots;
    const one = (day) => ({ day, at: '07:00', to: '08:00', title: '朝会 ' + day, path: 'ev-weekly', kind: 'here',
        place: '', from: '自宅', notes: '', first: day, firstAt: '07:00', last: day, lastAt: '08:00', allDay: false });
    calSlots = [one('2026-12-02'), one('2026-12-09'), one('2026-12-16')];
    try {
        const p = hereEdit('ev-weekly', '2026-12-16');
        await new Promise((g) => setTimeout(g, 300));
        const foot = el('veil').querySelector('.foot').textContent;
        closeSheet(null);
        await p;
        return foot;
    } finally { calSlots = was; }`, '朝会 2026-12-16');

await step('カレンダー：週の表の終日の段は、列ごとに日を持ち、Mac の予定を押すと直す画面を開く', `
    calView = 'week'; calGroup = false; calDay = '2026-09-09';
    await drawCal();
    const cols = [...el('cal').querySelectorAll('.allday > div[data-day]')].map((d) => d.dataset.day);
    if (cols.length !== 7) return '日を持った列が ' + cols.length + ' 本しかありません';
    const ad = document.createElement('div');
    ad.className = 'ad here';
    ad.dataset.at = 'ev-allday';
    el('cal').querySelector('.allday > div[data-day="2026-09-10"]').appendChild(ad);
    const was = window.hereEdit;
    const opened = window.openNote;
    let got = null;
    window.hereEdit = async (id, day) => { got = id + ' ' + day; };
    window.openNote = async (p) => { got = 'ノートとして開いた: ' + p; };
    try {
        ad.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await new Promise((g) => setTimeout(g, 200));
    } finally { window.hereEdit = was; window.openNote = opened; ad.remove(); }
    calView = 'month';
    await drawCal();
    return got;`, 'ev-allday 2026-09-10');

await step('カレンダー：予定を足すと、ノートが一本できる', `
    const was = state.notes.length;
    calDay = '2026-09-11';
    // ダイアログは1つ（依頼 493）。タイトルを入力し、開始を選択し、「登録」を押下する。
    setTimeout(() => {
        el('evtitle').value = '走査の予定';
        el('evstart').value = '11:00';
        el('evstart').dispatchEvent(new Event('change'));
        if (el('evend').value !== '12:00') { closeSheet(null); el('evcancel').click(); return; }
        el('evok').click();
    }, 300);
    calAdd(calDay);
    // **予定が表示されるまで待つ**（最大15秒）。画面の作り直しは、ノートの数が多いほど遅くなるため。
    // 表示されなかった場合は、何が表示されていたかを報告する（「表示されていません」だけでは原因を調べられないため）。
    let made = [];
    const t0 = performance.now();
    for (let i = 0; i < 60; i += 1) {
        await new Promise((g) => setTimeout(g, 250));
        // **予定として表示された1件を数える。** 作成した日が今日の場合、同じ日に「書いたノート」としても
        // 並ぶが、そちらは数えない。数えると、実行する日付によって結果が変わる検査になるため。
        made = calSlots.filter((s) => s.day === '2026-09-11' && s.title === '走査の予定' && s.kind === 'once');
        if (made.length) break;
    }
    const took = Math.round(performance.now() - t0);
    if (state.notes.length !== was + 1) return 'ノートが増えていません（' + el('say').textContent + '）';
    // **3秒を超えたら遅いと判断する**（利用者が待てる上限。大きいノートの検査と同じ考え方）。
    if (made.length === 1 && took > 3000) return '表示されるまで ' + took + ' ミリ秒かかりました（上限は 3000）';
    if (made.length !== 1) {
        return '追加した日に表示されていません: ' + made.length + ' 件 hereOn=' + hereOn + ' 表示された文言=' + JSON.stringify(el('say').textContent)
            + ' その日=' + JSON.stringify(calSlots.filter((s) => s.day === '2026-09-11' && s.kind !== 'note')
                .map((s) => [s.kind, s.title, [...String(s.title)].map((c) => c.charCodeAt(0).toString(16)).join(' '), s.at, s.day]));
    }
    if (made[0].at !== '11:00') return '時刻が ' + made[0].at + ' です';
    calShut();
    return true;
`, true);

/* 十六の四の一。**カレンダーを使えない端末で、終日の予定を登録する**
 *
 * カレンダーを使えない端末（Windows・アクセスを許可しなかった Mac）では、予定はノートの
 * `remind:` として保存される。終日を選択すると `remind:` には**日付だけ**が書かれる。
 * core が `remind:` の時刻を必須にすると、この予定を読み取れず、**登録した日に表示されない**。
 * その場合、作成した日に「ノート」として表示されるだけで、その日の予定には「予定はありません」と表示される。
 */
await step('終日を登録すると、ファイルには日付だけの remind が入る', `
    const hadHere = hereOn;
    hereOn = false;
    const was = window.askEvent;
    window.askEvent = async () => ({ title: '終日の試し', start: '', end: '', tags: [], toGroup: false });
    try { await calAdd('2026-09-23', ''); } finally { window.askEvent = was; hereOn = hadHere; }
    await new Promise((g) => setTimeout(g, 800));
    const n = state.notes.find((x) => x.title === '終日の試し');
    if (!n) return 'ノートがありません';
    const t = (await ask('read', { path: n.path })).text;
    // 逆引用符と円記号はここに書けない（walk-harness.mjs の先頭の説明）。改行は fromCharCode で作る。
    return t.includes('remind: 2026-09-23' + String.fromCharCode(10)) ? true : t.slice(0, 160);`, true);
await step('その日の予定に入る（「予定はありません」にならない）', `
    calMonth = { y: 2026, m: 9 };
    calDay = '2026-09-23';
    await drawCal();
    await new Promise((g) => setTimeout(g, 600));
    // 確認するのは core が返した予定そのもの（calSlots）である。calShown は
    // 前の項目が選択した絞り込み（自分だけ／グループ）を引き継ぐため、ここで確認したいこと
    // （その日に予定として返るか）とは別の理由で失敗するため。
    const plans = calSlots.filter((s) => s.title === '終日の試し' && s.kind !== 'note' && s.day === '2026-09-23');
    calShut();
    return plans.length === 1 ? true : '予定に入っていません: ' + JSON.stringify(calSlots.filter((s) => s.title === '終日の試し').map((s) => [s.day, s.kind]));`, true);

/* 十六の四の一の二。**終日の予定は、その日に開いた瞬間に通知する**（本人の決定）
 *
 * 通知する関数（ringNow）を差し替えて、通知の回数を数える。window.amber は preload が
 * 変更できない状態（freeze）で渡すため、window.amber を書き換えても反映されず、実際の通知が Mac に表示されるため。
 */
{
    const d = new Date();
    const today = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    writeFileSync(NOTES + '/今日の終日.md', '---\ntitle: 今日の終日\nremind: ' + today + '\n---\n\n今日の予定。\n');
}
await step('終日の予定：その日に起動したら1回だけ通知し、2回目は通知しない', `
    const rang = [];
    const was = ringNow;
    ringNow = async (t) => { rang.push(t); return true; };
    try {
        rangAllday = {};
        await ringAllday();
        const n1 = rang.filter((t) => t === '今日の終日').length;
        await ringAllday();
        const n2 = rang.filter((t) => t === '今日の終日').length;
        if (n1 !== 1) return '1回目に ' + n1 + ' 回通知しました';
        if (n2 !== 1) return '2回目にも通知しました';
        const kept = await window.amber.recall();
        return kept.rangAllday && Object.values(kept.rangAllday).includes(alldayOn) ? true : '通知したことを記録していません';
    } finally { ringNow = was; }`, true);
await step('終日の予定：通知が出せないときは、画面の下で言う', `
    const was = ringNow;
    ringNow = async () => false;
    try {
        rangAllday = {};
        await ringAllday();
        await new Promise((g) => setTimeout(g, 200));
        const line = (document.getElementById('say') || {}).textContent || '';
        return line.includes('今日の終日') ? true : '画面の下に表示されていません: ' + line;
    } finally { ringNow = was; }`, true);

/* 十六の四の二。**みんなの予定を、人ごとに表示する**（依頼 471） */

if (process.env.TEAMCSV) {
    await step('チームの予定表：読んでいなければ、その文字ごと出ない', `
        // **初めて amber を開いた人の画面に、会社向けの機能を表示しない**
        // （依頼 473・475）。CSV を読み込んでいない場合は「更新」も時点も表示しない。
        teamFile = '';
        teamPlans = null;
        window.amber.remember({ teamFile });
        calMonth = { y: 2026, m: 9 };
        calDay = '2026-09-09';
        calView = 'day';
        calGroup = true;
        calHide = [];
        await cmdCalendar();
        await new Promise((g) => setTimeout(g, 1500));
        if (!el('cal').querySelector('.teamat').hidden) return '時点が表示されています';
        if (!el('cal').querySelector('.teamnow').hidden) return '「更新」が表示されています';
        if (teamTick) return 'CSV を読み込むタイマーが設定されています';
        return true;
    `, true);

    await step('グループカレンダー：CSV を読むと、人ごとの段ができる', `
        teamFile = ${JSON.stringify(process.env.TEAMCSV)};
        teamPlans = null;
        window.amber.remember({ teamFile });
        calMonth = { y: 2026, m: 9 };
        calDay = '2026-09-09';
        calHide = [];
        await cmdCalendar();
        // カレンダーは開くと常に月の表になる（依頼 744）。そのため、開いてから日の表に切り替える。
        calView = 'day';
        calGroup = true;
        await drawCal();
        await new Promise((g) => setTimeout(g, 1500));
        if (el('cal').querySelector('.crowd').hidden) return 'グループカレンダーが表示されていません';
        const names = [...el('cal').querySelectorAll('.crowd .rows .who')]
            .map((x) => x.textContent.trim());
        for (const w of ['山田 武', '鈴木 一郎', '佐藤 花']) {
            if (!names.includes(w)) return w + ' の段がありません';
        }
        // **予定の無い人も段を持つ**（佐藤は「空き時間」しかない）。
        // **CSV を読み込んでいるあいだは「自分のノート」の段を表示しない**（依頼 734・
        // 本人が「消す（記録どおり）」を選んだ）。
        if (names.includes('自分のノート')) return 'CSV を読んでいるのに、自分のノートの段があります';
        return true;
    `, true);

    // **CSV を読み込んでいるあいだは、ローカルの予定を表示しない**（依頼 734・本人が
    // 「消す（記録どおり）」を選んだ）。月・週・日の表示も並べて表示も、同じ処理で予定を集める。
    await step('チームの予定表：CSV を読んでいるあいだは、ノートや予定表の予定を出さない', `
        await drawCal();
        if (!calSlots.some((s) => s.kind === 'team')) return 'チームの予定が表示されていません';
        const 他 = calSlots.filter((s) => s.kind !== 'team');
        return 他.length ? 'ローカルの予定が混ざっています: ' + [...new Set(他.map((s) => s.kind))].join('、') : true;`, true);

    await step('チームの予定表：取り決めのややこしいところが、そのまま出る', `
        const team = calSlots.filter((s) => s.kind === 'team');
        // 件名の中の読点で、列がずれないこと。
        if (!team.some((s) => s.title === '設計、および見積')) return '読点で列がずれています';
        // 取り消された予定は表示しないこと。
        if (team.some((s) => s.title === '消えた会議')) return '取り消した予定が表示されています';
        // 「空き時間」は予定として扱わないこと。
        if (team.some((s) => s.title === 'あき')) return '空き時間が表示されています';
        // 件名の見えない予定は、件名が見えないと分かる形で表示すること。
        const shut = team.filter((s) => s.shut);
        if (shut.length !== 1) return '非公開が ' + shut.length + ' 件です';
        if (shut[0].title !== '非公開') return '非公開の予定の表示が ' + shut[0].title + ' です';
        // **件名を取得できない予定を「空」と表示しない。** 直前で「空き時間」を除外しているため、
        // 「空」と表示すると「空いている」と読めてしまうため。
        if (team.some((s) => s.title === '空')) return '「空」と表示されています';
        return true;
    `, true);

    // **決めた見た目が、実際に画面に表示されているか**（依頼 561）。
    //
    // 縞模様（中身の見えない予定）は依頼 471 で決めた表示である。段の色を付ける CSS の規則を
    // `background:` の一括指定で書くと、`background-image` も一緒に消える。ラベルが付いているかだけを
    // 確認すると、この不具合を検出できない。そのため、**計算後の見た目を確認する。**
    await step('チームの予定表：中身の見えない予定は、本当に縞になっている', `
        calView = 'week'; calGroup = true; calDay = '2026-09-09';
        await drawCal();
        await new Promise((g) => setTimeout(g, 300));
        const chips = [...el('cal').querySelectorAll('.crowd .chip, .crowd .bar')];
        const shut = chips.find((c) => /非公開/.test(c.textContent));
        if (!shut) return '非公開のラベルが画面にありません';
        const bg = getComputedStyle(shut).backgroundImage;
        const plain = chips.find((c) => !/非公開/.test(c.textContent));
        const ok = bg && bg !== 'none' && /gradient/.test(bg);
        if (!ok) return '縞模様になっていません: ' + bg;
        if (plain && getComputedStyle(plain).backgroundImage === bg) return '通常の予定まで縞模様です';
        return true;
    `, true);

    // **設定したことが、次に開いても残っているか**（依頼 562・本人「人を選ぶは
    // 毎回初期化せず、セットしたことをおぼえてほしい」）。デスクトップ版を起動し直さずに確認するため、
    // **設定を保存する処理**（`remember` に渡っているか）を確認する。
    await step('カレンダー：人の出し入れ・並び・自分・時間帯を憶える', `
        const 元 = { calHide: calHide.slice(), calOrder: calOrder.slice(),
                     calMe, calFrom, calTill };
        const lanes = crowdLanes(weekOf(calDay), true).map((l) => l.key);
        if (lanes.length < 2) return '段が ' + lanes.length + ' 本です';
        calHide = [lanes[1]]; calOrder = lanes.slice().reverse();
        calMe = lanes.find((k) => k.startsWith('team:')) || '';
        calFrom = 9; calTill = 18;
        window.amber.remember({ calHide, calOrder, calMe, calFrom, calTill });
        await new Promise((g) => setTimeout(g, 200));
        const got = await window.amber.recall();
        Object.assign(window, {});
        calHide = 元.calHide; calOrder = 元.calOrder; calMe = 元.calMe;
        calFrom = 元.calFrom; calTill = 元.calTill;
        window.amber.remember(元);
        await drawCal();
        if (!got) return '保存した設定を読み込めません';
        if (!Array.isArray(got.calHide) || got.calHide.length !== 1) return '人の出し入れが残りません';
        if (!Array.isArray(got.calOrder) || got.calOrder.length !== lanes.length) return '並びが残りません';
        if (got.calFrom !== 9 || got.calTill !== 18) return '時間帯が残りません';
        return typeof got.calMe === 'string' ? true : '自分の指定が残りません';
    `, true);

    // **「自分はこの人」を決めたら、日・週・月はその人の予定だけを表示する**（依頼 562・
    // 本人が選んだ）。チームの CSV は人ごとの表のため、全員分を重ねると自分の予定が他人の予定に
    // 埋もれるため。**並べて表示は例外とする**（全員の予定を見る画面のため）。
    await step('カレンダー：自分を決めると、週はその人の予定だけになる', `
        const 元 = calMe;
        const 見方 = calView; const 並 = calGroup;
        calGroup = false; calView = 'week';
        const 誰 = calSlots.find((s) => s.kind === 'team');
        if (!誰) return 'チームの予定がありません';
        calMe = whoOf(誰).key;
        const 自分 = calShown().filter((s) => s.kind === 'team');
        const よそ = 自分.filter((s) => whoOf(s).key !== calMe).length;
        // 並べて表示は、自分を決めても全員の予定のままとする。
        calGroup = true; calView = 'week';
        const 段 = crowdLanes(weekOf(calDay), true).filter((l) => l.kind === 'team').length;
        calMe = 元; calView = 見方; calGroup = 並; await drawCal();
        // **初期設定は「1件も表示しない」**（依頼 574 で変えた）ため、件数が増えたことを確認する。
        if (!自分.length) return '自分を決めたのに1件も表示されません';
        if (よそ) return 'ほかの人の予定が ' + よそ + ' 件残っています';
        if (段 < 2) return '並べて表示まで絞り込まれました（段 ' + 段 + ' 本）';
        return true;
    `, true);

    // **段の呼び名を変えられる**（依頼 563・本人「僕の予定は『予定表』という
    // 名称で出力されていそう」）。キーはメールアドレスのため、名前を変えても予定との
    // 対応は変わらない。呼び名を空にすると元の名前に戻る。
    await step('カレンダー：段の呼び名を変えても、予定はその段のまま', `
        const 元 = { ...calNames };
        const team = crowdLanes(weekOf(calDay), true).filter((l) => l.kind === 'team');
        if (!team.length) return 'チームの段がありません';
        const key = team[0].key;
        const was = team[0].name;
        const 数 = calSlots.filter((s) => whoOf(s).key === key).length;
        calNames = { ...calNames, [key]: '自分' };
        window.amber.remember({ calNames });
        await drawCal();
        const now = crowdLanes(weekOf(calDay), true).find((l) => l.key === key);
        const 数2 = calSlots.filter((s) => whoOf(s).key === key).length;
        // 呼び名を空にしたら元の名前に戻ることを確認する。
        calNames = { ...calNames }; delete calNames[key];
        window.amber.remember({ calNames });
        await drawCal();
        const 戻 = crowdLanes(weekOf(calDay), true).find((l) => l.key === key);
        calNames = 元; window.amber.remember({ calNames }); await drawCal();
        if (!now || now.name !== '自分') return '呼び名が変わりません: ' + (now && now.name);
        if (数2 !== 数) return '予定が別の段へ移りました（' + 数 + ' → ' + 数2 + '）';
        if (!戻 || 戻.name !== was) return '空にしても戻りません: ' + (戻 && 戻.name);
        return true;
    `, true);

    // **上へ・下へ は、表示されている段で数える**（依頼 574・本人「非表示の
    // メンバー分なんども上、下としないといけないのが手間だった」）。
    await step('カレンダー：引っ込めた段を跨いで、一回で上へ', `
        const 元 = { order: calOrder.slice(), hide: calHide.slice() };
        const all = crowdLanes(weekOf(calDay), true).map((l) => l.key);
        if (all.length < 3) return '段が ' + all.length + ' 本です';
        // 2つ目の段を非表示にして、3つ目の段を1つ上へ動かす。表示されている並びでは2つ目の段にあたる。
        calHide = [all[1]];
        await drawCal();
        const seen = crowdLanes(weekOf(calDay)).map((l) => l.key);
        if (seen.length < 2) return '表示されている段が ' + seen.length + ' 本しかありません';
        await moveLane(seen[1], -1);
        const now = crowdLanes(weekOf(calDay)).map((l) => l.key);
        calOrder = 元.order; calHide = 元.hide;
        window.amber.remember(元.order === calOrder ? {} : { calOrder, calHide });
        await drawCal();
        return now[0] === seen[1] ? true : '1回で上へ移動しません: ' + JSON.stringify(now.slice(0, 2));
    `, true);

    // **自分を決めていない場合は、日・週・月にチームの予定を混ぜない**（依頼 574・
    // 本人「僕じゃない誰かの予定が表示されている。これはダメだな」）。
    await step('カレンダー：自分を決めるまで、週に人の予定を出さない', `
        const 元 = { me: calMe, view: calView, group: calGroup };
        calMe = ''; calGroup = false; calView = 'week';
        const 混 = calShown().filter((s) => s.kind === 'team').length;
        // 並べて表示は、自分を決めていなくても全員の予定のままとする。
        calGroup = true;
        const 段 = crowdLanes(weekOf(calDay), true).filter((l) => l.kind === 'team').length;
        calMe = 元.me; calView = 元.view; calGroup = 元.group; await drawCal();
        if (混) return '自分を決めていないのに ' + 混 + ' 件表示されています';
        return 段 >= 1 ? true : '並べて表示からも消えました';
    `, true);

    // **時刻の重なる予定が、重ならずに表示される**（依頼 574・本人「2行、3行あるものは
    // 文字が重なって見えない」）。
    await step('カレンダー：週で重なる予定は、横に分かれる', `
        const 元 = { me: calMe, view: calView, group: calGroup, day: calDay };
        const one = calSlots.find((s) => s.kind === 'team' && s.at);
        if (!one) return 'チームの時刻つきの予定がありません';
        calMe = whoOf(one).key; calGroup = false; calView = 'day'; calDay = one.day;
        await drawCal();
        await new Promise((g) => setTimeout(g, 250));
        const blk = [...el('cal').querySelectorAll('.blk')];
        calMe = 元.me; calView = 元.view; calGroup = 元.group; calDay = 元.day; await drawCal();
        if (blk.length < 2) return '予定の帯が ' + blk.length + ' 本しかありません';
        // 同じ時刻に始まる予定が、同じ位置に置かれていないことを確認する。
        const seen = new Map();
        for (const b of blk) {
            const k = b.style.top + '/' + b.style.left;
            if (seen.has(k)) return '同じ場所に重なっています: ' + k;
            seen.set(k, 1);
        }
        return true;
    `, true);

    // **押下すると、予定の内容をすべて読める**（依頼 574・本人）。
    await step('カレンダー：読むだけの予定も、押せば中身が出る', `
        calGroup = true; calView = 'day';
        const one = calSlots.find((s) => s.kind === 'team' && s.at);
        if (!one) return 'チームの予定がありません';
        calDay = one.day;
        await drawCal();
        await new Promise((g) => setTimeout(g, 250));
        const bar = el('cal').querySelector('.crowd .bar.team');
        if (!bar) return '予定の帯がありません';
        const r = bar.getBoundingClientRect();
        bar.dispatchEvent(new MouseEvent('click', { bubbles: true,
            clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.top + r.height / 2) }));
        await new Promise((g) => setTimeout(g, 250));
        const more = el('more');
        // **閉じる前に確認する。** 先に閉じると、表示されていたかを確認できないため。
        const 出 = !more.hidden;
        const 文字 = more.textContent;
        closeMenu();
        if (!出) return 'ダイアログが表示されません';
        // ラベルでは途中で切れていた件名が、ダイアログでは最後まで表示されていることを確認する。
        const s2 = evOf(bar);
        return 文字.includes(s2.title) ? true : '件名が表示されていません: ' + 文字.slice(0, 40);
    `, true);

    // **段を上下に動かせる**（依頼 562・本人）。
    await step('カレンダー：段を上へ動かすと、次からその順で出る', `
        const 元 = calOrder.slice();
        const was = crowdLanes(weekOf(calDay), true).map((l) => l.key);
        if (was.length < 3) return '段が ' + was.length + ' 本です';
        await moveLane(was[2], -1);
        const now = crowdLanes(weekOf(calDay), true).map((l) => l.key);
        // **設定に記録されたかまで確認する。** 画面の上で動くだけの場合、閉じた時点で元に戻るため。
        const kept = await window.amber.recall();
        calOrder = 元; window.amber.remember({ calOrder }); await drawCal();
        if (now[1] !== was[2]) return '上へ動きませんでした: ' + JSON.stringify(now.slice(0, 3));
        if (now[2] !== was[1]) return '入れ替わった段が異なります';
        if (!kept || !Array.isArray(kept.calOrder) || kept.calOrder[1] !== was[2]) {
            return '動かしたのに設定に記録されていません';
        }
        return true;
    `, true);

    await step('チームの予定表：いつ時点の紙かが、そのまま入口になる', `
        const at = el('cal').querySelector('.teamat');
        if (at.hidden) return 'いつ時点のデータかが表示されていません';
        if (!at.textContent.includes('9/9 08:15')) return '「' + at.textContent + '」としか表示されていません';
        if (el('cal').querySelector('.teamnow').hidden) return '「更新」が表示されていません';
        return true;
    `, true);

    await step('チームの予定表：日を替えても読み直さない', `
        // **前の月へ戻ったら表示するデータが入れ替わっている**のは、画面の上で最も気づきにくい不具合である
        // （依頼 476）。日を替えても、読み込み済みのデータから選び直すだけとし、ファイルは開かない。
        const sheet = teamPlans;
        const was = teamAt;
        calDay = '2026-09-16';
        calMonth = { y: 2026, m: 10 };
        await drawCal();
        await new Promise((g) => setTimeout(g, 1200));
        calMonth = { y: 2026, m: 9 };
        calDay = '2026-09-09';
        await drawCal();
        await new Promise((g) => setTimeout(g, 1200));
        if (teamPlans !== sheet) return '日を替えただけで読み直しました';
        return teamAt === was ? true : '時点が ' + teamAt + ' に変わりました';
    `, true);

    await step('チームの予定表：「更新」を押すと、読みにいく', `
        const sheet = teamPlans;
        el('cal').querySelector('.teamnow').click();
        await new Promise((g) => setTimeout(g, 2500));
        if (teamPlans === sheet) return '押下しても CSV を読み込みません';
        if (teamAt !== '9/9 08:15') return '時点が ' + teamAt + ' になりました';
        return teamPlans.length === sheet.length ? true : '内容が変わりました';
    `, true);

    await step('チームの予定表：次に読みにいくのは、毎時十分', `
        // 元の CSV は毎時0分に置き換わる。0分ちょうどに読み込むと、書き込み途中の CSV を読む場合があるため。
        const nine = nextTenPast(new Date('2026-09-10T09:00:00'));
        if (nine.getHours() !== 9 || nine.getMinutes() !== 10) return '九時零分の次が ' + nine;
        const past = nextTenPast(new Date('2026-09-10T09:10:00'));
        if (past.getHours() !== 10) return '九時十分ちょうどの次が ' + past;
        const late = nextTenPast(new Date('2026-09-10T23:40:00'));
        if (late.getHours() !== 0 || late.getDate() !== 11) return '日をまたげません: ' + late;
        return teamTick ? true : '次に読み込むタイマーが設定されていません';
    `, true);

    await step('チームの予定表：何日もある終日は、日ごとに出る', `
        calView = 'week';
        await drawCal();
        await new Promise((g) => setTimeout(g, 1200));
        const trip = calSlots.filter((s) => s.kind === 'team' && s.title === '出張');
        if (trip.length !== 2) return '出張が ' + trip.length + ' 日です';
        if (trip[0].day !== '2026-09-10') return '初日が ' + trip[0].day + ' です';
        if (trip.some((s) => s.day === '2026-09-12')) return '終わりの日まで表示されています';
        return true;
    `, true);

    await step('チームの予定表：週は月をまたいでも白紙にならない', `
        // 9月28日からの週は10月に入る。9月分だけを読み込むと、
        // 10月の4日間が「予定が無い」ように見えるため。
        calView = 'week';
        calDay = '2026-09-30';
        await drawCal();
        await new Promise((g) => setTimeout(g, 1500));
        const oct = calMonths().filter((x) => x.m === 10);
        if (!oct.length) return '十月を読んでいません';
        return true;
    `, true);


    await step('グループカレンダー：人を絞れる', `
        calView = 'day'; calDay = '2026-09-09'; calHide = [];
        await drawCal(); await new Promise((g) => setTimeout(g, 900));
        const all = [...el('cal').querySelectorAll('.crowd .rows .who')];
        const one = all.find((x) => x.textContent.trim() === '山田 武');
        if (!one) return '山田 武 の段がありません';
        one.click();
        await new Promise((g) => setTimeout(g, 900));
        const now = [...el('cal').querySelectorAll('.crowd .rows .who')]
            .map((x) => x.textContent.trim());
        if (now.includes('山田 武')) return '押下しても非表示になりません';
        if (!now.includes('鈴木 一郎')) return 'ほかの人まで消えました';
        const btn = el('cal').querySelector('.whobtn');
        if (btn.hidden) return '「人を選ぶ」が表示されていません';
        if (!btn.textContent.includes('/')) return '何人中何人かが表示されていません';
        // 元に戻す。
        calHide = [];
        await drawCal();
        await new Promise((g) => setTimeout(g, 900));
        return [...el('cal').querySelectorAll('.crowd .rows .who')]
            .map((x) => x.textContent.trim()).includes('山田 武')
            ? true : '元に戻せません';
    `, true);

    await step('グループカレンダー：目盛りと段の区切りが、同じところにある', `
        const c = el('cal').querySelector('.crowd');
        const ticks = c.querySelector('.ticks').getBoundingClientRect().x;
        const track = c.querySelector('.rows .track').getBoundingClientRect().x;
        // **名前の長さで段の欄が広がると、その段だけ目盛りがずれるため、位置を比較する。**
        return Math.abs(ticks - track) < 1
            ? true : '目盛りと段が ' + Math.round(track - ticks) + ' ずれています';
    `, true);

    await step('グループカレンダー：終日は「終日」と出る', `
        calDay = '2026-09-10';
        await drawCal(); await new Promise((g) => setTimeout(g, 900));
        const band = [...el('cal').querySelectorAll('.crowd .span')];
        if (!band.length) return '終日の帯がありません';
        if (!band.some((x) => x.textContent.includes('終日'))) return '「終日」と書いていません';
        if (band.some((x) => x.textContent.includes('00:00'))) return '00:00 と表示されています';
        return true;
    `, true);

    await step('チームの予定表：合言葉を打つまで、一覧に出てこない', `
        // 「何をしますか」に並ぶ行を、画面と同じ方法で作成して確認する。
        const rows = CMDS.filter(canRun).map((c) => ({ name: c.name, word: c.word }));
        const secret = rows.filter((r) => r.word);
        if (secret.length !== 2) return '合言葉つきが ' + secret.length + ' 件です';
        const shown = (q) => rows.filter((i) => (i.word ? q.includes(i.word)
            : !q || i.name.toLowerCase().includes(q)));
        if (shown('').some((r) => r.word)) return '何も入力していないのに表示されています';
        if (shown('よてい').some((r) => r.word)) return '「よてい」で表示されてしまいます';
        if (shown(TEAM_WORD).filter((r) => r.word).length !== 2) return '合言葉を入力しても表示されません';
        return true;
    `, true);

    await step('チームの予定表：読むのをやめられる', `
        await cmdTeamOff();
        await new Promise((g) => setTimeout(g, 1200));
        if (teamFile) return 'まだ CSV を読み込んでいます';
        // **CSV を読み込んでいない人のカレンダーには、会社向けの表示を1つも出さない。**
        if (!el('cal').querySelector('.teamat').hidden) return '時点の表示が残っています';
        if (!el('cal').querySelector('.teamnow').hidden) return '「更新」が表示されたままです';
        if (teamTick) return 'CSV を読み込むタイマーが残っています';
        if (calSlots.some((s) => s.kind === 'team')) return 'まだ予定が残っています';
        calGroup = false;
        calView = 'month';
        calShut();
        return true;
    `, true);
}

/* 十六の五。**外部の予定表**（依頼 456） */

if (process.env.SITE) {
    await step('よその予定表：読むようにする', `
        // **購読が1件も無い状態から始める。** 購読の一覧（away）を空にしてから、1件だけ購読する。
        away = [];
        window.amber.remember({ away });
        setTimeout(() => closeSheet(${JSON.stringify(process.env.SITE + 'away.ics')}), 250);
        await cmdSubscribe();
        await new Promise((g) => setTimeout(g, 1200));
        if (away.length !== 1) return '購読が ' + away.length + ' 件です';
        return away[0].name === '家の予定' ? true : '名前が ' + away[0].name + ' です';
    `, true);

    await step('よその予定表：一度きり・またぐもの・毎週が並ぶ', `
        calMonth = { y: 2026, m: 9 };
        calDay = '2026-09-21';
        await cmdCalendar();
        await new Promise((g) => setTimeout(g, 1500));
        const out = calSlots.filter((s) => s.kind === 'away');
        const trip = out.filter((s) => s.title === '旅行').map((s) => s.day);
        const bin = out.filter((s) => s.title === 'ごみ出し');
        if (trip.length !== 3) return '終日でまたぐものが ' + trip.length + ' 日です';
        if (trip[0] !== '2026-09-21') return 'またぐ初日が ' + trip[0] + ' です';
        if (bin.length !== 4) return '毎週月曜が ' + bin.length + ' 回です';
        const one = out.find((s) => s.title === '歯医者');
        if (!one || one.at !== '18:30') return '時刻を読み取れていません';
        return true;
    `, true);

    await step('よその予定表：押しても、直せるふりをしない', `
        calView = 'week';
        calGroup = false;
        calDay = '2026-09-21';
        await drawCal();
        await new Promise((g) => setTimeout(g, 900));
        const ad = el('cal').querySelector('.ad.away');
        if (!ad) return '外部の予定が表示されていません';
        if (ad.dataset.at) return 'ノートが無いのに、開く先を持っています';
        ad.click();
        await new Promise((g) => setTimeout(g, 300));
        calView = 'month';
        await drawCal();
        return el('say').textContent.includes('編集できません') ? true : '何も表示されません';
    `, true);

    await step('よその予定表：読むのをやめる', `
        setTimeout(() => closeSheet(away[0].url), 250);
        await cmdUnsubscribe();
        await new Promise((g) => setTimeout(g, 600));
        calShut();
        return away.length === 0 ? true : 'まだ ' + away.length + ' 件あります';
    `, true);
}

/* 十六の六。**ノートの途中に書き込む**（依頼 461）
 *
 * **入力するものを、行の途中の位置でも確認する。** 行の端で正しく入力できても、行の途中で正しく入力できるとは
 * 限らない。押下した瞬間にフォーカスがボタンへ移り、caret が先頭へ移るためである。caret が端にある場合は、
 * この不具合は画面に現れない（ノートの途中で絵文字を入力すると、ノートの先頭に入る不具合があった）。
 */

/// 表示画面の、長い段落の「途中」に caret を置く。
const midway = `
    setView('read');
    await new Promise((g) => setTimeout(g, 350));
    const box = el('read');
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let node = null;
    while (walk.nextNode()) {
        if (walk.currentNode.data.trim().length > 12) { node = walk.currentNode; break; }
    }
    if (!node) return 'ノートに、途中に caret を置ける行がありません';
    const line = node.parentElement;
    const half = 6;
    const was = line.textContent;
    const spot = document.createRange();
    spot.setStart(node, half);
    spot.collapse(true);
    box.focus();
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(spot);
    document.dispatchEvent(new Event('selectionchange'));
`;

await step('途中に書く：絵文字が、caret のところに入る', `
    await openNote(${path('途中.md')});
    ${midway}
    // **利用者が押下したときと同じ手順にする。** 絵文字の一覧を開くとフォーカスは一覧の検索欄へ移り、
    // 表示画面の選択は消える。ここで caret の位置を記録していないと、絵文字がノートの先頭に入るため。
    await openEmoji();
    await new Promise((g) => setTimeout(g, 300));
    if (document.activeElement === box) return '絵文字の一覧を開いてもフォーカスが移っていません（試験になりません）';
    putFace('😀');
    await new Promise((g) => setTimeout(g, 250));
    closeEmoji();
    const now = line.textContent;
    if (now === was) {
        const at = el('read').textContent.indexOf('😀');
        return at < 0 ? '入力されませんでした'
            : '異なる位置に入りました（ノートの ' + at + ' 文字目）';
    }
    if (now.startsWith('😀')) return 'その行の先頭に入りました';
    if (el('read').textContent.indexOf('😀') < 6) return 'ノートの先頭に入りました';
    if (now !== was.slice(0, half) + '😀' + was.slice(half)) {
        return 'caret の位置に入っていません: ' + now.slice(0, 24);
    }
    return true;
`, true);

await step('途中に書く：記号も、caret のところに付く', `
    await openNote(${path('途中.md')});
    ${midway}
    // 途中の3文字を選択してから太字にする。**書式のボタンの列のボタンはフォーカスを奪わない**
    // （依頼 204）ため、選択したまま書式が付くのが正しい動作である。
    const pick = document.createRange();
    pick.setStart(node, half);
    pick.setEnd(node, Math.min(node.data.length, half + 3));
    sel.removeAllRanges();
    sel.addRange(pick);
    document.execCommand('bold');
    const bold = line.querySelector('b, strong');
    if (!bold) return '太字になりませんでした';
    if (line.textContent.startsWith(bold.textContent)) return '行の先頭が太字になりました';
    if (!was.includes(bold.textContent)) return '選択していない文字が太字になりました';
    return true;
`, true);

/* 十六の七。**この環境のカレンダー**（依頼 462） */

await step('この環境の予定表：口が繋がっている', `
    const got = await window.amber.cal(['month', 2026, 9]);
    if (!got) return '応答がありません';
    // 許可が無い場合はエラーを返すのが正しい動作である。例外にならないことを確認する。
    if (got.error) return typeof got.error === 'string' ? true : '応答の形が異なります';
    return Array.isArray(got.days) ? true : '日の一覧がありません';
`, true);

await step('この環境の予定表：許可が無くても、カレンダーは開く', `
    hereOn = false;
    calMonth = { y: 2026, m: 9 };
    await cmdCalendar();
    await new Promise((g) => setTimeout(g, 700));
    const open = !el('cal').hidden;
    const mine = calSlots.filter((s) => s.kind !== 'here').length;
    calShut();
    if (!open) return '開きませんでした';
    return mine > 0 ? true : '自分の予定まで消えました';
`, true);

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
const times = [];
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

// 二十の三。同期：偽の Drive とのアップロード・ダウンロード（`walk-sync.mjs`）。
await syncWalk();

// 二十の四。**保存ディレクトリを2つにする**（依頼 511・乙）。追加・表示・作成・移動・同期・削除を確認する。
// 2つ目は `NOTES2`（walk.sh が作成する）。設定ファイルには書き込まない
// （`savePlaces` を何もしない関数に差し替えて、状態だけを変える。試験の設定を変更しないため）。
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
        // **Drive 同期での競合**（依頼 682）。外部からファイルが書き換わる場合の項目（「同じ行」）は
        // Drive を通らないため、`syncPlace` の `clash` の処理を一度も実行しない。そのため、Drive を通した
        // 競合をここで確認する。この項目が無いと、依頼 675・676 で直した不具合が再発しても、
        // デスクトップ版では検出できないため。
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
            // **相手の端末がその行を修正する。** ここから先が「分かれたあと」の状態である。
            const got = await drive2('/_get?rel=' + encodeURIComponent('ぶつかり.md'));
            const far = String(got.text || '').replace('合わせる行。', '向こうが直した行。');
            await drive2('/_put', { rel: 'ぶつかり.md', text: far, by: '太郎の Mac' });
        }
        await step('同期：Drive の競合では、両方の行を残して選択画面を表示する', `
            const LF = String.fromCharCode(10);
            const at = state.root + '/ぶつかり.md';
            // **こちらも同じ行を修正する**（分かれたあとに、両方が変更する）。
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
            // **競合の情報は incomings に入る。** incoming は「現在開いているノートの分」だけのため、
            // 開いていないノートでは空のままになる（noteIncoming の最後）。
            // ここには逆引用符を書けない（step のテンプレートが途中で切れるため）。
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

// 十九の三。外から開く（依頼 658）。amber のフォルダの外にあるファイルを1本だけ開く。
// **ノートの一覧にもタブにも追加しない。**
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
    // **元のファイルは実際に削除される**（本人が決めた決まり）。
    let gone = false;
    try { await ask('read', { path: out }); } catch { gone = true; }
    if (!gone) return '元のファイルが残っています';
    // 取り込んだノートは、ノートの一覧に表示される。
    if (!state.notes.some((n) => n.path === got.path)) return 'ノートの一覧に表示されていません';
    await ask('delete', { path: got.path });
    await reload({ quiet: true });
    return true;`, true);

// 十九の四。**Markdown 以外のテキストも修正できる**（依頼 668）。amber は Markdown のエディタだが、
// `.py` も `.log` も開いて修正できる。
// **表示画面で開けるのは Markdown だけとする。** `.py` を表示画面で開いて保存すると、
// 書式が amber の書き方に変換され、動かないコードになるため（依頼 666 と同じ種類の不具合）。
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
    state.dirty = true;
    await save();
    await new Promise((g) => setTimeout(g, 600));
    await closeGuest();
    const after = (await ask('read', { path: out })).text;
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

// 十九の五。**コピーと貼り付けの往復**（依頼 669・本人「大量の文書を amber から
// 他環境、他環境から amber にコピペしたときの挙動がすごく怪しい。一部
// ロストしていたり、変な文字に化けていないか」）。
//
// 表示画面のコードブロックは Monaco が色を付けたあとの形で、**空白が U+00A0、タブが
// 空白4つ**になっている。選択してコピーするとその形のままクリップボードに入るため、貼り付けた先で
// **コピー元のとおりに動かないコード**になるおそれがある。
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

// 貼り付ける側。**ほかのアプリ（Word や色付きのエディタなど）は、インデントと空の段落を `&nbsp;` で作る。**
// そのまま取り込むとファイルに U+00A0 が残り、画面では空白と区別できないのに、
// コピーしたコードが動かないため。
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

// 行頭の空白とタブ（依頼 673・本人「行頭にタブや空白があっても消していいよ」）。
// **削除しないと、Chromium が行頭の空白を U+00A0 に置き換える。** 画面では空白と区別できないのに、
// ファイルには改行されない空白が残るため。
// **コードブロックの中へ貼り付ける場合は削除しない。** コードブロックの中では行頭の空白が意味を持つため。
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
    if (!back.includes('タブ始まり')) return '貼り付けた内容が消えました';
    if (/^[ ]+タブ始まり/m.test(back)) return '文章の行頭の空白が削除されていません';
    if (!back.includes('    return x')) return 'コードブロックの中のインデントまで削除されました';
    return true;`, true);

// 二十。ようこそ画面（依頼 654）。総ざらいは**ようこそ画面を表示しない状態で始める**
// （`walk.sh` が `greeted` を設定に記録する）ため、ここでは直接呼び出して確認する。
await step('ようこそ画面：三行と、大きな一つと、小さな文字リンク', `
    const p = showHello();
    const box = el('hello');
    if (box.hidden) return 'ようこそ画面が表示されていません';
    const lis = [...box.querySelectorAll('.sell li')].map((x) => x.textContent);
    if (lis.length !== 3) return '特長の行が ' + lis.length + ' 行です';
    if (!lis[0].includes('同じカレンダーを')) return lis[0];
    if (!lis[1].includes('同じノートを')) return lis[1];
    if (!lis[2].includes('マークダウン')) return lis[2];
    const go = box.querySelector('.go').textContent;
    const skip = box.querySelector('.skip').textContent;
    if (go !== 'Google アカウント連携して始める') return 'ボタン: ' + go;
    if (skip !== 'いまはアカウント連携しない') return 'リンク: ' + skip;
    box.querySelector('.skip').click();
    if (await p !== 'skip') return '戻り値が異なります';
    if (!el('hello').hidden) return 'ようこそ画面が閉じていません';
    return true;`, true);
await step('ようこそ画面：Esc でも片づく（塞がない）', `
    const p = showHello();
    if (el('hello').hidden) return 'ようこそ画面が表示されていません';
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', bubbles: true }));
    if (await p !== 'skip') return '戻り値が異なります';
    if (!el('hello').hidden) return 'Esc を押下しても閉じません';
    return true;`, true);
await step('会社向け：保存場所の問いに、答えがある', `
    const was = OFFICE;
    OFFICE = true;
    const p = officeFirstPlace();
    await new Promise((g) => setTimeout(g, 500));
    const names = [...document.querySelectorAll('#veil #sheet .items .it')]
        .map((x) => x.textContent);
    const head = document.querySelector('#veil #sheet .hd');
    const title = head ? head.textContent : '';
    // **「このまま使う」で閉じられること**が重要である。閉じられないと、利用者が同じフォルダを選び直しても
    // 「もう入っています」と表示されるだけで、先へ進めないため。
    const keep = [...document.querySelectorAll('#veil #sheet .items .it')]
        .find((x) => x.textContent.includes('このまま使う'));
    if (!keep) { closeSheet(null); await p; OFFICE = was; return '選択肢: ' + names.join(' / '); }
    keep.click();
    await p;
    OFFICE = was;
    if (!title.includes('ノートの保存場所')) return '見出し: ' + title;
    if (names.length !== 2) return '選択肢が ' + names.length + ' 個あります';
    if (!names.some((t) => t.includes('別のフォルダにする'))) return names.join(' / ');
    if (!el('veil').hidden) { closeSheet(null); return 'ダイアログが閉じていません'; }
    // 現在の保存ディレクトリは、そのままであることを確認する。
    if (state.places.length !== 1) return '保存ディレクトリが ' + state.places.length + ' 個あります';
    return true;`, true);
await step('ようこそ画面：会社向けのビルドには、出さない', `
    const was = OFFICE;
    OFFICE = true;
    // **ようこそ画面そのものを表示しない**（本人が決めた決まり）。3つの特長のうち2つが共有の機能で、
    // 依頼 602 で共有を無効にした会社向けのビルドでは、事実と異なる説明になるため。
    const p = helloIfFirst({ greeted: false });
    await new Promise((g) => setTimeout(g, 500));
    const shown = !el('hello').hidden;
    // **保存場所を確認するダイアログが表示される。** 閉じないと応答が返らないため、ここで閉じる
    // （answering と同じ考え方。**スクリプトにバックティックは書かない**）。
    if (!el('veil').hidden) closeSheet(null);
    const road = await p;
    OFFICE = was;
    if (shown) { el('hello').hidden = true; return 'ようこそ画面が表示されました'; }
    if (road !== 'place') return '戻り値が異なります: ' + road;
    return true;`, true);

// 二十一。後片付けとして、総ざらいが作成したノートを削除する（`ask('delete')` で削除し、ゴミ箱へは入れない）
await step('片づける', `
    for (const n of state.notes.filter((x) => relOf(x.book) === '歩き試し'
            || /複製|新しいノート|週報|二台目|名前は一行目から|ダイアログから作ったノート|終日の試し|今日の終日/.test(x.title || '')
            || /買い物\.2\.md$/.test(x.path))) {
        try { await ask('delete', { path: n.path }); } catch { /* 既に削除されている */ }
    }
    await reload({ quiet: true });
    return true;`, true);

/* 結果の報告 */
report(times);
