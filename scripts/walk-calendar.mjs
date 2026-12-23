/* 総ざらいのうち、カレンダーの画面の項目。Mac のカレンダーへ書き込む項目は walk-cal.mjs にある。
 * walk.mjs が順番の位置で読み込む。ウィンドウへ送る文字列の決まりは walk.mjs の先頭と同じ。 */
import { writeFileSync } from 'node:fs';
import { step, NOTES, path } from './walk-harness.mjs';

/* 十六の四。カレンダー（依頼 453） */

await step('カレンダー：左の列から開ける', `
    const row = el('rail').querySelector('.dest[data-kind="cal"]');
    if (!row) return '左の列にありません（パレットを知っている人しか開けません）';
    if (row.textContent.trim() !== 'カレンダー') return '名前が ' + row.textContent.trim() + ' です';
    row.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
    await new Promise((g) => setTimeout(g, 800));
    const open = !el('cal').hidden;
    // カレンダーを開いても、ノートの一覧が空にならないことを確認する。
    // カレンダーは行き先（state.dest）ではないためである。
    const kept = state.dest.kind !== 'cal';
    // カレンダーを開いているあいだは、左の列でカレンダーだけが選択された表示になる（依頼 477）。
    // 行き先（すべてのノート）の選択の表示は消える（依頼 510）。
    const lit = el('rail').querySelector('.dest[data-kind="cal"]').classList.contains('on');
    const other = [...el('rail').querySelectorAll('.dest.on')].filter((d) => d.dataset.kind !== 'cal').length;
    // カレンダーはダイアログではなく、ノートと同じ場所に表示される（依頼 478）。
    // そのため、カレンダーを開いているあいだはノートの画面が隠れる。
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
    // 表示の種類を月に設定してから確認する。前回の種類（日・週）が設定に残っていると、
    // 日のセルの数が合わないためである。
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
    // 面談のノートは remind: を持つため、予定として表示される。
    // 同じ日に書いたノートとしても数えられるが、上と下に2回並べないように、終日の段には表示しない。
    const ad = [...el('cal').querySelectorAll('.ad')].map((x) => x.textContent);
    const twice = ad.filter((t) => t.includes('面談')).length;
    // 時間の表には1回だけ表示する。確認しないと、描画に失敗して何も表示されない場合も合格するためである。
    const timed = [...el('cal').querySelectorAll('.lane[data-day="2026-09-09"] .blk')].filter((x) => x.textContent.includes('面談')).length;
    calView = 'month';
    await drawCal();
    if (timed !== 1) return '時間の表に ' + timed + ' 回出ています';
    return twice === 0 ? true : '終日の段に ' + twice + ' 回出ています';
`, true);

await step('カレンダー：予定に出ているノートを、セル目でもう一度出さない', `
    // 面談のノートは remind: を持つため、予定として表示される。
    // 同じ日に書いたノートとしても数えられるが、2件あるように見えないように、日のセルには1回だけ並べる。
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
    // 予定のラベル（.ev.once）が消えていることを確認する。
    // 面談は「その日に書いたノート」としても並び、文字列では予定が消えたかを判定できないためである。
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

/* 端末のカレンダーの予定に、メモ欄の最後の行に書いた色（`#色:カーマイン`）が付くことを確認する（依頼 703・甲）。
 * メモ欄から色を取り出すのは core のため、実際の core に問い合わせて確認する。 */
await step('カレンダー：端末の予定表の予定も、メモ欄に書いた色で塗られる', `
    // drawCal は予定を作り直すため、試験用に追加した予定は描画の前に消える。
    // そのため、読み取る関数（readCalTags）と色を付ける関数（evPaint）を直接呼び出す。
    const memo = '駅前で待ち合わせ。' + String.fromCharCode(10) + String.fromCharCode(10) + '#色:カーマイン #全員に通知:10分前';
    const 一本 = [{ day: '2026-09-11', at: '15:00', title: '歯医者', path: 'ev-1', kind: 'here', notes: memo, tags: [], color: '' }];
    await readCalTags(一本);
    if (一本[0].color !== 'カーマイン') return 'メモ欄の色を読めていません: ' + JSON.stringify(一本[0].color);
    // 利用者が書いた文章が、タグの行として読み取られていないことを確認する。
    const 読み = await window.amber.call('caltag', { notes: memo });
    if (読み.body !== '駅前で待ち合わせ。') return '利用者の文章が変わっています: ' + JSON.stringify(読み.body);
    if (読み.alarmMin !== 10) return '何分前かを読めていません: ' + JSON.stringify(読み.alarmMin);
    if ((読み.tags || []).length) return '色を人の名前として読んでいます: ' + JSON.stringify(読み.tags);
    // メモ欄の色が、ラベルの色になることを確認する。色を書いていない場合に、何も追加しないことも確認する。
    const 塗り = evPaint(一本[0]);
    if (!塗り.includes('c0392b')) return 'ラベルの色になっていません: ' + JSON.stringify(塗り);
    return evPaint({ color: '' }) === '' ? true : '色を書いていないのに色が付いています';`, true);

await step('カレンダー：予定表の一覧は、取得元を括弧に入れて表示する', `
    // 試験の環境では、amber-cal が Mac のカレンダーの参照を断る（許可が無いため）。
    // OS が返す形の値を calShelves に直接渡し、core を通して同じ文字列で表示されるかを確認する。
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
    // キーの形が変わっていないことを確認する。変わると、非表示の設定と一致しなくなり、
    // 非表示にした予定表が再び表示されるためである。
    if (行[0].key !== 'here:ファミリー') return 'キーの形が変わっています: ' + JSON.stringify(行[0].key);
    // グループの予定表に選択されている予定表には、選択中であることを表示する。
    const もと = groupCal;
    groupCal = { id: '', name: 'ファミリー' };
    const 入り = await calShelves(来た);
    groupCal = もと;
    if (入り[0].name !== 'ファミリー（iCloud・グループの予定表）') return '「グループの予定表」と表示されていません: ' + JSON.stringify(入り[0].name);
    // 古い amber-cal は shelves を返さない。その場合は出どころが分からないため、
    // 名前だけを表示し、出どころの括弧を付けない。
    const 古い = await calShelves({ ok: true, calendars: ['自宅'] });
    return 古い[0].name === '自宅' ? true : '出どころが分からないのに括弧を表示しています: ' + JSON.stringify(古い[0].name);`, true);

// 予定表ごとに色が分かれることを確認する（依頼 711）。
// 複数の予定表の予定がすべて同じ色だと、どの予定表の予定かを区別できないためである。
await step('カレンダー：予定表ごとに色が分かれる', `
    const もと = JSON.stringify(calShelfColors);
    try {
        // 試験の環境には Mac のカレンダーを参照する許可が無いため、利用者が選んだ色の設定だけを使う。
        // 確認するのは、予定表ごとに違う色になるかである。
        calShelfColors = { 自宅: '#1fa3a3', 妻: '#c0392b' };
        if (shelfHex('自宅') !== '#1fa3a3') return '選んだ色が反映されていません: ' + shelfHex('自宅');
        if (shelfHex('妻') === shelfHex('自宅')) return '別の予定表でも同じ色です';
        if (shelfHex('知らない予定表') !== '') return '知らない予定表に色を付けています';
        // 色を決める順序は core（caltint）が持つ。予定を読み込むときに色を決め、予定に記録する。
        const 予定 = [
            { kind: 'here', from: '自宅', color: '' },
            { kind: 'here', from: '妻', color: '' },
            { kind: 'here', from: '自宅', color: 'カーマイン' },
            // ノートに書いた予定は once か repeat である。note は日付の無い通常のノートで、琥珀色にしない。
            // （送る文字列の中のため、逆引用符は書けない。書くとテンプレートが閉じる）
            { kind: 'once', from: '', color: '' },
            { kind: 'note', from: '', color: '' },
        ];
        await paintAll(予定);
        if (予定[0].paintHex !== '#1fa3a3') return '予定表の色が付いていません: ' + 予定[0].paintHex;
        if (予定[1].paintHex !== '#c0392b') return '2件目が同じ色です: ' + 予定[1].paintHex;
        // 予定に書いてある色を、予定表の色より優先する。
        if (予定[2].paintHex !== '#c0392b' || 予定[2].paint !== 'event') {
            return '予定の色が優先されていません: ' + 予定[2].paint + ' ' + 予定[2].paintHex;
        }
        // ノートの予定には色を返さない。琥珀色の濃さは CSS が決めるためである。
        if (予定[3].paint !== 'plan' || 予定[3].paintHex !== '') return 'ノートの予定に色を決めています: ' + 予定[3].paint + ' ' + 予定[3].paintHex;
        // 日付の無いノートは、琥珀色にもしない。
        if (予定[4].paint !== 'other') return '通常のノートに予定の色を付けています: ' + 予定[4].paint;
        // ラベルに付ける style も、決まった色だけとする。
        if (!evPaint(予定[0]).includes('#1fa3a3')) return 'ラベルに色が付いていません: ' + evPaint(予定[0]);
        if (evPaint(予定[3]) !== '') return 'ノートの予定に style を足しています: ' + evPaint(予定[3]);
        return true;
    } finally {
        calShelfColors = JSON.parse(もと);
    }`, true);

// カレンダーを開いているあいだは、左の列でカレンダーだけが選択された表示になる（RQ-F-CAL-03・依頼 510・554）。
// ほかの行き先を押下すると、カレンダーは閉じる。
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

// 期日の来た繰り返しのノートを、デスクトップ版でも複製する（依頼 747）。
// 複製すると `last:` が進むため、2回目は複製しない。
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

// 招待された側のグループカレンダーは、起動し直しても外れない（依頼 731）。
// 招待された側は id を持たないため、id の無いものを除外してはならない。
await step('カレンダー：招待された側のグループカレンダー（id なし）も、起動し直して読める', `
    const 招待 = groupOf({ group: { id: '', name: 'みんなの予定' }, groupAsked: true });
    if (!招待 || 招待.name !== 'みんなの予定') return '招待された側のグループカレンダーが外れます: ' + JSON.stringify(招待);
    const 持ち主 = groupOf({ group: { id: 'g1', name: 'みんなの予定' } });
    if (!持ち主 || 持ち主.id !== 'g1') return '持ち主の id が残りません';
    if (groupOf({ group: {} }) !== null || groupOf({}) !== null) return '名前の無いものを読んでいます';
    return true;`, true);

// グループカレンダーがあるときの絞り込み（RQ-F-CAL-22・依頼 529）。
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

// 予定を登録するときの行き先（RQ-F-CAL-24・依頼 544）。どちらも選択されていない状態で開き、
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

// 人のタグは、グループの予定のメモ欄の、最後の1行だけから読み取る（RQ-F-CAL-12・依頼 523）。
// 利用者が書いた文章は、タグとして読み取らない。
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

// Mac のカレンダーの予定は、core の `calspread` が日ごとに分ける（RQ-F-CAL-09・12・13・依頼 718）。
// 利用者のカレンダーに書き込まずに試験するため、amber-cal が返す形の行を作成して渡す。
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
    // 日をまたぐ予定の始まりの日は、24:00 まで描く（依頼 807・本人の決定）。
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
    // 色の値ではなく、並んだ順に LANE_COLORS の色を使う決まりを確認する。
    // 色の値を試験に書くと、色の一覧を変えたときに試験が失敗するためである。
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

// 登録の画面で「日をまたぐ」と「アラーム」を選択できる（依頼 753）。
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

// 予定を修正する画面は、登録と同じ画面に現在の内容を入れて開く（依頼 754）。
// 日付は選択できるが、行き先・アラーム・色は表示しない。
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

// 繰り返しの予定では、押下した回を修正・削除する（依頼 754）。
// どの回も同じ識別子を持つため、識別子だけで探すと、表示中の月の最初の回が選ばれる。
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
    // 画面の作り直しはノートの数が多いほど遅くなるため、予定が表示されるまで最大15秒待つ。
    // 表示されなかった場合は、原因を調べられるように、表示されていた内容を報告する。
    let made = [];
    const t0 = performance.now();
    for (let i = 0; i < 60; i += 1) {
        await new Promise((g) => setTimeout(g, 250));
        // 予定として表示された1件（kind が once）だけを数える。作成した日が今日の場合は「書いたノート」としても並び、
        // 両方を数えると、実行する日付によって結果が変わるためである。
        made = calSlots.filter((s) => s.day === '2026-09-11' && s.title === '走査の予定' && s.kind === 'once');
        if (made.length) break;
    }
    const took = Math.round(performance.now() - t0);
    if (state.notes.length !== was + 1) return 'ノートが増えていません（' + el('say').textContent + '）';
    // 表示に3秒を超えたら失敗とする。3秒は、利用者が待てる時間の上限である。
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

/* 十六の四の一。カレンダーを使えない端末（Windows・許可しなかった Mac）で、終日の予定を登録する。
 * 予定はノートの `remind:` に日付だけで保存され、core が時刻の無い `remind:` を予定として読み取る。 */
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
    // 送る文字列の中には逆引用符と円記号を書けないため、改行は fromCharCode で作る。
    return t.includes('remind: 2026-09-23' + String.fromCharCode(10)) ? true : t.slice(0, 160);`, true);
await step('その日の予定に入る（「予定はありません」にならない）', `
    calMonth = { y: 2026, m: 9 };
    calDay = '2026-09-23';
    await drawCal();
    await new Promise((g) => setTimeout(g, 600));
    // core が返した予定（calSlots）に、終日の予定が入っているかを確認する。
    // calShown は前の項目が選択した絞り込みを引き継ぎ、別の理由で失敗する場合がある。
    const plans = calSlots.filter((s) => s.title === '終日の試し' && s.kind !== 'note' && s.day === '2026-09-23');
    calShut();
    return plans.length === 1 ? true : '予定に入っていません: ' + JSON.stringify(calSlots.filter((s) => s.title === '終日の試し').map((s) => [s.day, s.kind]));`, true);

/* 十六の四の一の二。終日の予定は、予定の日に開いた時点で通知する（本人の決定）。
 * 通知する関数（ringNow）を差し替えて回数を数える。window.amber は変更できず、差し替えられないためである。 */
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

/* 十六の四の二。みんなの予定を、人ごとに表示する（依頼 471） */

if (process.env.TEAMCSV) {
    await step('チームの予定表：読んでいなければ、その文字ごと出ない', `
        // チームの CSV を読み込んでいない場合は、「更新」も時点も表示しない（依頼 473・475）。
        // 初めて amber を開いた人の画面に、会社向けの機能を表示しないためである。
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
        // 予定の無い人も段を持つ（佐藤は「空き時間」しかない）。
        // CSV を読み込んでいるあいだは「自分のノート」の段を表示しない（依頼 734・本人の決定）。
        if (names.includes('自分のノート')) return 'CSV を読んでいるのに、自分のノートの段があります';
        return true;
    `, true);

    // CSV を読み込んでいるあいだは、ローカルの予定を表示しない（依頼 734・本人の決定）。
    // 月・週・日の表示も並べて表示も、同じ処理で予定を集める。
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
        // 件名を取得できない予定を「空」と表示しない。
        // 「空き時間」と同じように、予定が入っていないと読めるためである。
        if (team.some((s) => s.title === '空')) return '「空」と表示されています';
        return true;
    `, true);

    // 中身の見えない予定の縞模様（依頼 471）が表示されるかを、計算後のスタイルで確認する（依頼 561）。
    // 段の色を `background:` の一括指定で書くと、縞模様の `background-image` も消えるためである。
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

    // 人の表示と非表示・並び順・「自分はこの人」・時間帯の設定が、次に開いたときも残るかを確認する（依頼 562）。
    // 画面のボタンとメニューを操作し、保存した設定を起動時の処理（`bootCalendar`）で読み直して確認する。
    await step('カレンダー：人の出し入れ・並び・自分・時間帯を憶える', `
        const pause = (ms) => new Promise((g) => setTimeout(g, ms));
        const was = { calHide, calOrder, calMe, calFrom, calTill };
        const put = (v) => {
            calHide = v.calHide; calOrder = v.calOrder; calMe = v.calMe; calFrom = v.calFrom; calTill = v.calTill;
        };
        const now = () => JSON.stringify([calHide, calOrder, calMe, calFrom, calTill]);
        const lane = (key) => [...el('cal').querySelectorAll('.crowd .rows .who')].find((x) => x.dataset.key === key);
        const menu = async (key, name) => {
            lane(key).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }));
            [...el('more').querySelectorAll('button')].find((b) => b.textContent.startsWith(name)).click();
            await pause(300);
        };
        const pick = async (name) => {
            [...document.querySelectorAll('#veil .it')].find((x) => x.textContent.includes(name)).click();
            await pause(300);
        };
        put({ calHide: [], calOrder: [], calMe: '', calFrom: 8, calTill: 19 });
        await drawCal();
        const keys = crowdLanes(weekOf(calDay), true).map((l) => l.key);
        if (keys.length < 3) return '段が ' + keys.length + ' 本です';
        try {
            await menu(keys[1], '上へ');
            await menu(keys[2], '自分はこの人');
            lane(keys[0]).click();
            await pause(300);
            const p = cmdCalSettings();
            await pause(300);
            await pick('表示する時間帯');
            await pick('9時');
            await pick('18時');
            closeSheet(null);
            await p;
            const want = JSON.stringify([[keys[0]], [keys[1], keys[0], ...keys.slice(2)], keys[2], 9, 18]);
            if (now() !== want) return '操作の結果が ' + now() + ' です（期待する値は ' + want + '）';
            put({ calHide: [], calOrder: [], calMe: '', calFrom: 8, calTill: 19 });
            bootCalendar(await window.amber.recall());
            return now() === want ? true : '読み直した設定が ' + now() + ' です（期待する値は ' + want + '）';
        } finally {
            put(was);
            window.amber.remember(was);
            calView = 'week'; calGroup = true;
            await drawCal();
        }
    `, true);

    // 「自分はこの人」を決めると、日・週・月には選んだ人の予定だけを表示する（依頼 562・本人の決定）。
    // 並べて表示は全員の予定を見る画面のため、絞り込まない。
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
        // 初期設定ではチームの予定を1件も表示しない（依頼 574）ため、件数が増えたことを確認する。
        if (!自分.length) return '自分を決めたのに1件も表示されません';
        if (よそ) return 'ほかの人の予定が ' + よそ + ' 件残っています';
        if (段 < 2) return '並べて表示まで絞り込まれました（段 ' + 段 + ' 本）';
        return true;
    `, true);

    // 段の呼び名を変更できる（依頼 563）。呼び名を空にすると、元の名前に戻る。
    // 段のキーはメールアドレスのため、名前を変更しても予定との対応は変わらない。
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

    // 「上へ」「下へ」は、表示されている段の数で動かす（依頼 574）。
    // 非表示の段も数えると、非表示の人数分だけ繰り返し押下する必要があるためである。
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
        window.amber.remember({ calOrder, calHide });
        await drawCal();
        return now[0] === seen[1] ? true : '1回で上へ移動しません: ' + JSON.stringify(now.slice(0, 2));
    `, true);

    // 自分を決めていない場合は、日・週・月にチームの予定を表示しない（依頼 574）。
    // ほかの人の予定が、自分の予定のように見えるためである。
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

    // 時刻の重なる予定は、文字が読めるように横に分けて表示する（依頼 574）。
    await step('カレンダー：週で重なる予定は、横に分かれる', `
        const 元 = { me: calMe, view: calView, group: calGroup, day: calDay };
        calMe = 'team:yamada@example.co.jp'; calGroup = false; calView = 'week'; calDay = '2026-09-09';
        await drawCal();
        await new Promise((g) => setTimeout(g, 250));
        // 山田の 10:00〜11:00・10:30〜11:30（重なる2件）と、14:00〜15:30（重ならない1件）の位置を調べる。
        const at = (title) => {
            const b = [...el('cal').querySelectorAll('.lane[data-day="2026-09-09"] .blk')].find((x) => x.textContent.includes(title));
            return b && b.getBoundingClientRect();
        };
        const a = at('週次定例'), b = at('重なる打合せ'), alone = at('設計、および見積');
        calMe = 元.me; calView = 元.view; calGroup = 元.group; calDay = 元.day; await drawCal();
        if (!a || !b || !alone) return '予定が表示されていません';
        if (a.bottom <= b.top) return '縦の範囲が重なっていません（試験になりません）';
        if (!(a.width > 0 && b.width > 0)) return '予定の幅がありません';
        if (a.right > b.left && b.right > a.left) return '重なる予定の横の範囲が重なっています: ' + [a.left, a.right, b.left, b.right].join(' ');
        return alone.width > a.width * 1.5 ? true : '重ならない予定まで細くなっています: ' + alone.width + ' / ' + a.width;
    `, true);

    // 予定を押下すると、予定の内容をすべて読める（依頼 574）。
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
        // メニューを閉じる前に確認する。先に閉じると、表示されていたかを確認できないためである。
        const 出 = !more.hidden;
        const 文字 = more.textContent;
        closeMenu();
        if (!出) return 'ダイアログが表示されません';
        // ラベルでは途中で切れていた件名が、ダイアログでは最後まで表示されていることを確認する。
        const s2 = evOf(bar);
        return 文字.includes(s2.title) ? true : '件名が表示されていません: ' + 文字.slice(0, 40);
    `, true);

    // 段を上下に動かせる（依頼 562）。
    await step('カレンダー：段を上へ動かすと、次からその順で出る', `
        const 元 = calOrder.slice();
        const was = crowdLanes(weekOf(calDay), true).map((l) => l.key);
        if (was.length < 3) return '段が ' + was.length + ' 本です';
        await moveLane(was[2], -1);
        const now = crowdLanes(weekOf(calDay), true).map((l) => l.key);
        // 並び順が設定に記録されたかまで確認する。画面の上で動くだけの場合、閉じた時点で元に戻るためである。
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
        // 日を変更すると、読み込み済みのチームの予定から選び直して表示する（依頼 476）。
        // CSV のファイルは開き直さない。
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
        // 山田の終日の予定（10月1日〜4日）が、週の表の10月の4列にだけ表示されることを確認する。
        const 元 = { me: calMe, group: calGroup };
        calMe = 'team:yamada@example.co.jp'; calGroup = false;
        await drawCal();
        const days = [...el('cal').querySelectorAll('.allday > div[data-day]')]
            .filter((d) => [...d.querySelectorAll('.ad')].some((x) => x.textContent.includes('棚卸し'))).map((d) => d.dataset.day);
        calMe = 元.me; calGroup = 元.group;
        await drawCal();
        const want = '2026-10-01 2026-10-02 2026-10-03 2026-10-04';
        return days.join(' ') === want ? true : '10月の予定が表示された日: ' + days.join(' ');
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
        // 段の欄の左端と目盛りの左端を比較する。名前が長い段だけ欄が広がると、目盛りとずれるためである。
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
        // CSV を読み込んでいない人のカレンダーには、会社向けの表示を1つも表示しない。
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

/* 十六の五。外部の予定表（依頼 456） */

if (process.env.SITE) {
    await step('よその予定表：読むようにする', `
        // 購読の一覧（away）を空にしてから、1件だけ購読する。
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

/* 十六の六。ノートの途中に書き込む（依頼 461）。行の端だけでなく、行の途中でも確認する。
 * ボタンを押下した瞬間に caret が先頭へ移る不具合は、caret が端にあると画面に現れないためである。 */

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
    // 利用者の操作と同じ手順で、絵文字の一覧を開いてから入力する。一覧を開くとフォーカスが検索欄へ移り、
    // caret の位置を記録していない場合は、絵文字がノートの先頭に入るためである。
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
    // 途中の3文字を選択してから太字にする。書式のボタンはフォーカスを移さない（依頼 204）ため、
    // 選択したまま書式が付くのが正しい動作である。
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

/* 十六の七。実行している端末のカレンダー（依頼 462） */

await step('この環境の予定表：口が繋がっている', `
    const got = await window.amber.cal(['month', 2026, 9]);
    if (!got) return '応答がありません';
    // 許可が無い場合だけ、エラーを正しい動作とする。補助プログラム（amber-cal）が無い場合などは失敗とする。
    if (got.error) return got.error === 'この Mac の予定表を読む許可がありません' ? true : '予定表を読めません: ' + got.error;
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
