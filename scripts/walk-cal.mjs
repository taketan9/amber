#!/usr/bin/env node
/* 総ざらいの**この Mac の予定表に本当に書く段**（依頼 753・754）。
 *
 *     scripts/walk.sh walk-cal
 *
 * 走らせるときは、環境変数を二つ付ける: `AMBER_ELECTRON`（試験用の Electron の写し・
 * `scripts/cal-electron.sh`）と `PATIENCE=70000`（許可の画面を待つ）。
 *
 * 書くのは「このMac内」の「amber 試験」の予定表だけ。試験用の家で起動した
 * デスクトップ版は、Mac の道具に `AMBER_CAL_ONLY=amber 試験` を渡すので、
 * ほかの予定表は読みも書きもしない（`gui/main.js`・`mac/amber-cal.swift`）。
 * 終わりに予定表ごと消す。
 *
 * **初めて走らせるときは、Mac が「予定表へのアクセス」を訊く。** 許可を出せるのは
 * 本人だけ。許可が無ければ、最初の段で止まる（ほかの段は走らせない）。
 *
 * `walk.mjs` からは呼ばない ── 総ざらいは許可の無い Mac でも回るようにしておく。
 */
import { step, bad, tally, ready, report } from './walk-harness.mjs';

await ready();

await step('予定表：Mac の予定表を使う許可がある', `
    const got = await window.amber.cal(['ask']);
    if (!got || !got.ok) return '許可がありません: ' + JSON.stringify(got);
    hereOn = true;
    return true;`, true);
if (bad.length) report();

await step('予定表：試験の予定表を「このMac内」に作る', `
    const got = await window.amber.cal(['shelf', 'make']);
    return got && got.ok ? true : JSON.stringify(got);`, true);
if (bad.length) report();

await step('予定表：試験のあいだは、試験の予定表しか見えない', `
    const got = await window.amber.cal(['calendars']);
    const names = (got.calendars || []).join('、');
    return names === 'amber 試験' ? true : '見えている予定表: ' + names;`, true);

await step('予定表：試験のあいだは、ほかの予定表へ登録できない', `
    const got = await window.amber.cal(['add', '試し', '2026-12-01', '09:00', '10:00', '', 'ホーム']);
    return got && got.error && got.error.includes('amber 試験') ? true : JSON.stringify(got);`, true);

/// 登録の画面を開いて埋め、「登録する」を押す（`calAdd` のふつうの道）。
const fill = (f) => `
    const p = calAdd('${f.day}', ${f.at ? `'${f.at}'` : 'undefined'});
    for (let i = 0; i < 40 && el('evform').hidden; i += 1) await new Promise((g) => setTimeout(g, 100));
    if (el('evform').hidden) return '登録の画面が開きません';
    el('evtitle').value = '${f.title}';
    el('evall').checked = ${!!f.all};
    el('evall').dispatchEvent(new Event('change'));
    ${f.end ? `el('evend').value = '${f.end}';` : ''}
    el('evmany').checked = ${!!f.until};
    el('evmany').dispatchEvent(new Event('change'));
    ${f.until ? `el('evuntil').value = '${f.until}';` : ''}
    el('evalarm').value = '${f.alarm || ''}';
    el('evalarm').dispatchEvent(new Event('change'));
    el('evok').click();
    await new Promise((g) => setTimeout(g, 600));
    const err = el('everr').hidden ? '' : el('everr').textContent;
    if (err) { el('evcancel').click(); await p; return '断られました: ' + err; }
    await p;
    const m = await window.amber.cal(['month', ${f.y || 2026}, ${f.m || 12}]);
    const rows = (m.days || []).filter((r) => r.title === '${f.title}');
    if (rows.length !== 1) return '予定表に ' + rows.length + ' 件あります';
    const r = rows[0];
    return [r.day, r.at, r.end, r.to, r.allDay, r.alarms.join(',')].join(' ');`;

await step('予定表：夜をまたぐ予定（22:00〜翌 02:00）とアラームが、そのまま入る',
    fill({ day: '2026-12-01', at: '22:00', title: '夜勤', end: '02:00', until: '2026-12-02', alarm: '10分前' }),
    '2026-12-01 22:00 2026-12-02 02:00 false 10');

await step('予定表：終日の何日間が、そのまま入る',
    fill({ day: '2026-12-05', title: '旅行', all: true, until: '2026-12-07' }),
    '2026-12-05  2026-12-07  true ');

await step('予定表：日をまたがない 22:00〜02:00 は断る', `
    const p = calAdd('2026-12-03', '22:00');
    for (let i = 0; i < 40 && el('evform').hidden; i += 1) await new Promise((g) => setTimeout(g, 100));
    el('evtitle').value = '逆さ';
    el('evend').value = '02:00';
    el('evok').click();
    await new Promise((g) => setTimeout(g, 500));
    const err = el('everr').hidden ? '' : el('everr').textContent;
    el('evcancel').click();
    await p;
    return err;`, '終了は開始より後にしてください');

/// 予定を押して「予定を修正する」を選び、画面に `f` を入れて「修正する」を押す。
const edit = (title, day, f) => `
    calMonth = { y: 2026, m: 12 };
    await drawCal();
    const one = calSlots.find((s) => s.kind === 'here' && s.title === '${title}' && s.day === '${day}');
    if (!one) return '押す予定がありません';
    const p = hereEdit(one.path, '${day}');
    await new Promise((g) => setTimeout(g, 300));
    closeSheet('rename');
    for (let i = 0; i < 40 && el('evform').hidden; i += 1) await new Promise((g) => setTimeout(g, 100));
    if (el('evform').hidden) return '修正の画面が開きません';
    const shown = [el('evtitle').value, el('evday').value, el('evstart').value, el('evend').value,
        el('evmany').checked, el('evuntil').value].join(' ');
    ${f.title ? `el('evtitle').value = '${f.title}';` : ''}
    ${f.day ? `el('evday').value = '${f.day}';` : ''}
    ${f.start ? `el('evstart').value = '${f.start}';` : ''}
    ${f.end ? `el('evend').value = '${f.end}';` : ''}
    ${f.until ? `el('evuntil').value = '${f.until}';` : ''}
    el('evok').click();
    await new Promise((g) => setTimeout(g, 800));
    await p;
    const m = await window.amber.cal(['month', 2026, 12]);
    const got = (m.days || []).filter((r) => r.title === '${f.title || title}')
        .map((r) => [r.day, r.at, r.end, r.to].join(' ')).join('、');
    return shown + ' → ' + got;`;

await step('予定表：修正の画面は、いまの日時を入れて開き、日時を直せる',
    edit('夜勤', '2026-12-01', { title: '夜勤（直した）', day: '2026-12-08', start: '21:00', end: '03:00', until: '2026-12-09' }),
    '夜勤 2026-12-01 22:00 02:00 true 2026-12-02 → 2026-12-08 21:00 2026-12-09 03:00');

await step('予定表：日をまたぐ予定の二日目を押しても、始まりの日で開く',
    edit('旅行', '2026-12-06', { day: '2026-12-12', until: '2026-12-13' }),
    '旅行 2026-12-05   true 2026-12-07 → 2026-12-12  2026-12-13 ');

/* ── 繰り返しの予定のどの回か（依頼 754） ──
 *
 * 繰り返しの予定は、どの回も同じ名札を持っている。名札だけで消すと、
 * OS は最初の回を返す ── 三回目を押して消したつもりで、一回目が消える。
 */
const weekly = (title) => `
    const made = await window.amber.cal(['shelf', 'weekly', '${title}', '2026-12-02', '07:00']);
    if (!made.ok) return JSON.stringify(made);
    const m = await window.amber.cal(['month', 2026, 12]);
    return (m.days || []).filter((r) => r.title === '${title}').map((r) => r.day).join(' ');`;
const left = (title) => `
    const m = await window.amber.cal(['month', 2026, 12]);
    return (m.days || []).filter((r) => r.title === '${title}').map((r) => r.day).join(' ');`;

await step('予定表：（前の呼び方）名札だけで消すと、どの回が消えるか', weekly('朝会A'),
    '2026-12-02 2026-12-09 2026-12-16 2026-12-23 2026-12-30');
await step('予定表：（前の呼び方）三回目のつもりで名札だけで消す', `
    const m = await window.amber.cal(['month', 2026, 12]);
    const third = (m.days || []).find((r) => r.title === '朝会A' && r.day === '2026-12-16');
    const got = await window.amber.cal(['drop', third.id]);
    return got.ok ? true : JSON.stringify(got);`, true);
// 観測するための段 ── 一回目が消えていれば、前の不具合がこの Mac で起きている。
await step('予定表：（前の呼び方）消えたのは三回目ではない', left('朝会A'),
    '2026-12-09 2026-12-16 2026-12-23 2026-12-30');

await step('予定表：繰り返しの予定を置く', weekly('朝会B'),
    '2026-12-02 2026-12-09 2026-12-16 2026-12-23 2026-12-30');
await step('予定表：三回目を押して削除すると、三回目だけが消える', `
    calMonth = { y: 2026, m: 12 };
    await drawCal();
    const one = calSlots.find((s) => s.kind === 'here' && s.title === '朝会B' && s.day === '2026-12-16');
    if (!one) return '三回目がありません';
    const was = window.askYes;
    window.askYes = async () => true;
    try {
        const p = hereEdit(one.path, '2026-12-16');
        await new Promise((g) => setTimeout(g, 300));
        closeSheet('drop');
        await p;
    } finally { window.askYes = was; }
    ${left('朝会B')}`, '2026-12-02 2026-12-09 2026-12-23 2026-12-30');
await step('予定表：四回目の時刻を直すと、四回目だけが動く',
    edit('朝会B', '2026-12-23', { start: '08:00', end: '09:00' }),
    '朝会B 2026-12-23 07:00 08:00 false 2026-12-23 → 2026-12-02 07:00 2026-12-02 08:00、2026-12-09 07:00 2026-12-09 08:00、2026-12-23 08:00 2026-12-23 09:00、2026-12-30 07:00 2026-12-30 08:00');

await step('予定表：試験の予定表を消す', `
    const got = await window.amber.cal(['shelf', 'drop']);
    if (!got.ok) return JSON.stringify(got);
    const left = await window.amber.cal(['calendars']);
    return (left.calendars || []).length === 0 ? true : '残っています: ' + left.calendars.join('、');`, true);

report();
