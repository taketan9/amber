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
import { step, run, bad, tally, sleep, ready, report, NOTES, path, answering } from './walk-harness.mjs';
import { syncWalk } from './walk-sync.mjs';

/* 総ざらいの項目 */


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

// 十六の四〜十六の七。カレンダーの画面（`walk-calendar.mjs`）。
await import('./walk-calendar.mjs');

// 十七〜二十の二。ノートが壊れていないか（`walk-roundtrip.mjs`）。大きいノートの所要時間を最後に報告する。
const { times } = await import('./walk-roundtrip.mjs');

// 二十の三。同期：偽の Drive とのアップロード・ダウンロード（`walk-sync.mjs`）。
await syncWalk();

// 二十の四と十九の三〜十九の五。保存ディレクトリを2つにする・外のファイルを開いて直す（`walk-files.mjs`）。
await import('./walk-files.mjs');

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
