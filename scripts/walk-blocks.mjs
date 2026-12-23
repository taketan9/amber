#!/usr/bin/env node
/* 総ざらいのうち、段落の種類（引用・見出し・一覧）を変えても、文字と書式が失われないかの項目。
 * 実行: scripts/walk.sh walk-blocks（`walk.mjs` からも呼び出す） */
import { pathToFileURL } from 'node:url';
import { step, ready, needEnv, report } from './walk-harness.mjs';

/// 試験に使う本文。`keep` は、どの操作の後も、保存されたファイルに1回ずつ残るはずの文字列である。
const TEXTS = {
    '書式の混在': {
        md: '前の文。**太字**と*斜体*と~~取消~~と`コード`と[リンク](https://example.com/a)の後ろ。',
        keep: ['前の文。', '**太字**', '*斜体*', '~~取消~~', '`コード`', '[リンク](https://example.com/a)', 'の後ろ。'],
    },
    '書式で始まる': { md: '**太字**で始まる文。', keep: ['**太字**', 'で始まる文。'] },
    '書式で終わる': { md: '終わりが[リンク](https://example.com/a)', keep: ['終わりが', '[リンク](https://example.com/a)'] },
    '改行と書式': {
        md: '一行目の**太字**の後。\n二行目の[リンク](https://example.com/b)の後。\n三行目の文。',
        keep: ['一行目の', '**太字**', '二行目の', '[リンク](https://example.com/b)', '三行目の文。'],
    },
    '改行だけ': { md: '一行目の文。\n二行目の文。', keep: ['一行目の文。', '二行目の文。'] },
    '色': { md: '前の<span style="color:#c4564e">赤い</span>後ろの文。', keep: ['前の', '<span style="color:#c4564e">赤い</span>', '後ろの文。'] },
    '項目': { md: '- 項目の**太字**と後ろの文', keep: ['項目の', '**太字**', 'と後ろの文'] },
    '見出し': { md: '## 見出しの**太字**と後ろの文', keep: ['見出しの', '**太字**', 'と後ろの文'] },
};
/// 画像だけの行を含む引用・注記。`edit` は文字を足す段落の文字列、`pics` は残るはずの画像の行である。
const P1 = '![印](attachments/amber.png)';
const P2 = '![二つ目 w:200](attachments/amber.png)';
const P3 = '![](attachments/amber.png)';
const PICTURES = {
    '引用の中': { md: '> 前の文\n>\n> ' + P1 + '\n>\n> 後の文', edit: ['前の文', '後の文'], pics: [P1] },
    '引用の先頭': { md: '> ' + P1 + '\n> 後の文', edit: ['後の文'], pics: [P1] },
    '画像が複数': { md: '> 前の文\n>\n> ' + P1 + '\n> ' + P2 + '\n>\n> 後の文', edit: ['前の文', '後の文'], pics: [P1, P2] },
    '説明の無い画像': { md: '> 前の文\n>\n> ' + P3, edit: ['前の文'], pics: [P3] },
    '注記の中': { md: '> [!NOTE]\n> 前の文\n>\n> ' + P1 + '\n> ' + P2 + '\n>\n> 後の文', edit: ['前の文', '後の文'], pics: [P1, P2] },
    '文字と同じ行': { md: '> 前の文 ' + P1 + ' 後の文', edit: ['前の文'], pics: [P1] },
    '同じ行と画像だけの行': { md: '> 前の文 ' + P2 + ' 続き\n>\n> ' + P1 + '\n>\n> 後の文', edit: ['前の文', '後の文'], pics: [P1, P2] },
    '一覧の後': { md: '> - 項目の文\n> ' + P1 + '\n>\n> 後の文', edit: ['項目の文', '後の文'], pics: [P1] },
    '入れ子の引用': { md: '> > 前の文\n> >\n> > ' + P1, edit: ['前の文'], pics: [P1] },
};
const KINDS = ['引用', '見出し', '箇条書き', '番号リスト', 'チェックリスト'];

/// アプリの中で使う関数。本文を置く・caret か選択範囲を置く・ボタンを押下して保存し、ファイルを読む。
const PAGE = `
    window.__put = async (md) => {
        setView('write');
        await new Promise((g) => setTimeout(g, 60));
        loading = true;
        editor.setValue(md + String.fromCharCode(10));
        loading = false;
        state.dirty = true;
        await save();
        setView('read');
        await new Promise((g) => setTimeout(g, 120));
    };
    window.__file = async () => {
        await syncRead();
        if (state.dirty) await save();
        const text = (await ask('read', { path: state.open.path })).text;
        const end = text.indexOf('---', 3);
        return (text.startsWith('---') ? text.slice(end + 3) : text).trim();
    };
    window.__spot = (where) => {
        const line = [...el('read').querySelectorAll('li, p, h2')][0];
        const n = line.textContent.length;
        el('read').focus();
        if (where !== '選択') { landBackIn(line, where === '先頭' ? 0 : where === '途中' ? 5 : n); return; }
        landBackIn(line, 2);
        const from = getSelection().getRangeAt(0).cloneRange();
        landBackIn(line, Math.min(n, 7));
        const to = getSelection().getRangeAt(0);
        from.setEnd(to.startContainer, to.startOffset);
        getSelection().removeAllRanges();
        getSelection().addRange(from);
    };
    window.__at = (text, n) => {
        const walk = document.createTreeWalker(el('read'), 4);
        let t;
        while ((t = walk.nextNode())) {
            const i = t.data.indexOf(text);
            if (i < 0 || t.parentElement.closest('figcaption, a')) continue;
            el('read').focus();
            getSelection().collapse(t, i + n);
            return;
        }
        throw new Error(text + ' が画面にありません');
    };
    window.__press = async (name) => { await MARKS.flat().find((m) => m[0] === name)[2](); };`;

/// 引用・注記の中の画像が、同じ引用の文字を直した後も残ることを確認する。
async function picturesWalk() {
    for (const [label, { md, edit, pics }] of Object.entries(PICTURES)) {
        await step('引用の画像：' + label + '。文字を足す・元に戻す・やり直す', `
            const bad = [];
            const pics = ${JSON.stringify(pics)};
            const check = (got, what) => {
                const lost = pics.filter((k) => got.split(k).length !== 2);
                if (lost.length) bad.push(what + ' で失われた画像: ' + lost.join(' / ') + ' → ' + JSON.stringify(got));
            };
            for (const text of ${JSON.stringify(edit)}) {
                await window.__put(${JSON.stringify(md)});
                const was = await window.__file();
                const shown = el('read').querySelectorAll('figure').length;
                window.__at(text, text.length);
                document.execCommand('insertText', false, 'を直した');
                const got = await window.__file();
                check(got, text + ' を直す');
                if (!got.includes(text + 'を直した')) bad.push(text + ' に足した文字がありません → ' + JSON.stringify(got));
                await drawRead();
                const again = el('read').querySelectorAll('figure').length;
                if (again !== shown) bad.push(text + ' を直した後に、画像の数が ' + shown + ' から ' + again + ' に変わりました');
                await stepBack(false);
                await new Promise((g) => setTimeout(g, 200));
                const undone = await window.__file();
                if (undone !== was) bad.push('元に戻りません: ' + JSON.stringify(undone));
                await stepBack(true);
                await new Promise((g) => setTimeout(g, 200));
                const redone = await window.__file();
                if (redone !== got) bad.push('やり直しの結果が違います: ' + JSON.stringify(redone));
            }
            return bad.length ? bad.join(String.fromCharCode(10)) : true;`, true);
        await step('引用の画像：' + label + '。行の種類を変える・行頭と行末で消す', `
            const bad = [];
            const pics = ${JSON.stringify(pics)};
            for (const text of ${JSON.stringify(edit)}) {
                for (const op of ['引用', '見出し', '箇条書き', '番号リスト', 'チェックリスト', 'Backspace', 'Delete']) {
                    await window.__put(${JSON.stringify(md)});
                    window.__at(text, op === 'Backspace' ? 0 : text.length);
                    if (op === 'Backspace') checkBack(el('read')) || document.execCommand('delete');
                    else if (op === 'Delete') checkDel(el('read')) || document.execCommand('forwardDelete');
                    else await window.__press(op);
                    readChanged();
                    const got = await window.__file();
                    const lost = [text, ...pics].filter((k) => got.split(k).length !== 2);
                    if (lost.length) bad.push(text + ' で ' + op + ' を実行して失われたもの: ' + lost.join(' / ') + ' → ' + JSON.stringify(got));
                }
            }
            return bad.length ? bad.join(String.fromCharCode(10)) : true;`, true);
    }
}

export async function blocksWalk() {
    await step('段落の種類：試験用のノートを用意する', `${PAGE}
        const made = await window.amber.call('new', { dir: state.root, title: '種類の試し', tags: [], text: '' });
        await reload({ quiet: true });
        await openNote(made.path);
        return state.open.path === made.path;`, true);
    for (const [label, { md, keep }] of Object.entries(TEXTS)) {
        for (const kind of KINDS) {
            await step('段落の種類：' + label + ' → ' + kind, `
                const keep = ${JSON.stringify(keep)};
                const bad = [];
                for (const where of ['先頭', '途中', '末尾', '選択']) {
                    await window.__put(${JSON.stringify(md)});
                    window.__spot(where);
                    await window.__press(${JSON.stringify(kind)});
                    const got = await window.__file();
                    const lost = keep.filter((k) => got.split(k).length !== 2);
                    if (lost.length) bad.push(where + ' で失われた文字: ' + lost.join(' / ') + ' → ' + JSON.stringify(got));
                    if (state.dirty) bad.push(where + ' で保存されていません');
                    if (${JSON.stringify(kind)} === '引用'
                        && !got.split(String.fromCharCode(10)).every((l) => l.startsWith('>'))) bad.push(where + ' で引用になりません → ' + JSON.stringify(got));
                }
                return bad.length ? bad.join(String.fromCharCode(10)) : true;`, true);
        }
        await step('段落の種類：' + label + ' の引用を外す・元に戻す', `
            const keep = ${JSON.stringify(keep)};
            await window.__put(${JSON.stringify(md)});
            const was = await window.__file();
            window.__spot('途中');
            await window.__press('引用');
            const quoted = await window.__file();
            await stepBack(false);
            await new Promise((g) => setTimeout(g, 200));
            const undone = await window.__file();
            if (undone !== was) return '元に戻りません: ' + JSON.stringify(undone);
            await stepBack(true);
            await new Promise((g) => setTimeout(g, 200));
            const redone = await window.__file();
            if (redone !== quoted) return 'やり直しで引用に戻りません: ' + JSON.stringify(redone);
            window.__spot('途中');
            await window.__press('引用');
            const off = await window.__file();
            const lost = keep.filter((k) => off.split(k).length !== 2);
            if (lost.length || off.includes('>  ') || off.startsWith('>')) return '引用を外した結果: ' + JSON.stringify(off);
            return true;`, true);
    }
    await picturesWalk();
    await step('段落の種類：空のノートに書き始めて、途中に書式を付ける', `
        await window.__put('');
        el('read').focus();
        document.execCommand('insertText', false, '前の文');
        await MARKS.flat().find((m) => m[0] === '太字')[2]();
        document.execCommand('insertText', false, '太い');
        const got = await window.__file();
        return got === '前の文**太い**' || got === '前の文太い' ? true : JSON.stringify(got) + ' / ' + el('read').innerHTML;`, true);
    await step('段落の種類：片づける', `
        await ask('delete', { path: state.open.path });
        await reload({ quiet: true });
        return true;`, true);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await ready();
    needEnv(['NOTES']);
    await blocksWalk();
    report();
}
