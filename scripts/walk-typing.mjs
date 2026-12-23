#!/usr/bin/env node
/* 総ざらいのうち、新しいノートを作成している間に入力した文字が、本文に残るかの項目。
 * 実行: scripts/walk.sh walk-typing（`walk.mjs` からも呼び出す） */
import { pathToFileURL } from 'node:url';
import { step, run, ready, needEnv, report, strike, compose, commit, sleep, tally, bad } from './walk-harness.mjs';

const NL = String.fromCharCode(10);
/// ショートカットに使う文字（n・j・k）・日本語・改行を混ぜた本文。欠けた文字が分かるように、番号を付ける。
const BODY = 'n1j2k3あいう4no5さしす6' + NL + 'jk7なにぬ8n9はひふ0' + NL + 'まみむend';

/// 本文の行を返す。段落の間の空行の数は、入力した文字ではないため比べない。
const rows = (text) => String(text).split(NL).map((l) => l.trim()).filter(Boolean).join('|');

/// ダイアログを開き、タイトルを Enter で決めた直後から、`every` ミリ秒の間隔で本文を入力する。
async function typeInto(name, view, every, setup, ime) {
    const title = '直後の入力 ' + name;
    await step('新しいノートの直後の入力：' + name + 'の準備', `
        if (view !== ${JSON.stringify(view)}) setView(${JSON.stringify(view)});
        window.__had = new Set(state.notes.map((n) => n.path));
        window.__made = cmdNewNote();
        await new Promise((g) => setTimeout(g, 200));
        el('nntitle').value = ${JSON.stringify(title)};
        ${setup || ''}
        el('nntitle').focus();
        return document.activeElement === el('nntitle');`, true);
    await strike(NL + (ime ? '前' : BODY), every);
    if (ime) { await compose('にほん'); await sleep(900); await commit('日本'); await strike('の後', 20); }
    const typed = ime ? '前日本の後' : BODY;
    await sleep(1500);
    const got = await run(`
        const at = await window.__made;
        await syncRead();
        if (state.dirty) await save();
        const made = state.notes.filter((n) => !window.__had.has(n.path));
        const text = (await ask('read', { path: at })).text;
        return { body: (await ask('split', { text })).body, made: made.length, open: state.open && state.open.path === at };`);
    tally.ran += 1;
    const why = [];
    const v = got.value || {};
    if (got.bad) why.push(got.bad);
    if (rows(v.body) !== rows(typed)) why.push('保存された本文: ' + rows(v.body) + '（入力した文字: ' + rows(typed) + '）');
    if (v.made !== 1) why.push('作成されたノートが ' + v.made + ' 件です');
    if (!v.open) why.push('作成したノートが開いていません');
    if (why.length) bad.push({ name: '新しいノートの直後の入力：' + name, why });
}

export async function typingWalk() {
    await typeInto('表示・間隔なし', 'read', 0);
    await typeInto('表示・5ミリ秒', 'read', 5);
    await typeInto('表示・20ミリ秒', 'read', 20);
    await typeInto('コード・間隔なし', 'write', 0);
    await typeInto('コード・5ミリ秒', 'write', 5);
    await typeInto('表示・タグあり', 'read', 5, "el('nntag').value = '直後のタグ';");
    await typeInto('表示・変換の途中', 'read', 0, '', true);
    await typeInto('コード・変換の途中', 'write', 0, '', true);
    await step('新しいノートの直後の入力：本文に入れられない場合は、文字をダイアログに表示する', `
        holdTyping();
        early.value = '残った文字';
        const p = leftEarly();
        await new Promise((g) => setTimeout(g, 100));
        const shown = el('veil').querySelector('input').value;
        closeSheet(null);
        await p;
        return shown === '残った文字' && !document.getElementById('early') ? true : JSON.stringify(shown);`, true);
    await step('新しいノートの直後の入力：片づける', `
        for (const n of state.notes.filter((x) => (x.title || '').startsWith('直後の入力'))) await ask('delete', { path: n.path });
        setView('read');
        await reload({ quiet: true });
        return true;`, true);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await ready();
    needEnv(['NOTES']);
    await typingWalk();
    report();
}
