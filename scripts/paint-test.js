#!/usr/bin/env node
/* `var(--…)` で参照している色の変数が、すべて定義されているかを確認する試験（依頼 474）。
 * 実行: node scripts/paint-test.js（綴りを間違えた変数はエラーにならず、背景なら透明になる） */
'use strict';
const fs = require('fs');
const path = require('path');

const files = ['gui/index.html'];
let bad = 0;

for (const rel of files) {
    const src = fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
    // 定義されている名前（`--なにか:` の形で書いてあるもの）。
    const known = new Set();
    for (const m of src.matchAll(/(--[a-zA-Z0-9-]+)\s*:/g)) known.add(m[1]);
    // 参照している名前。
    const used = new Map();
    for (const m of src.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)) {
        used.set(m[1], (used.get(m[1]) || 0) + 1);
    }
    for (const [name, times] of used) {
        if (known.has(name)) continue;
        // 代わりの値が書いてある場合（`var(--x, #fff)`）は、定義が無くても失敗にしない。
        const withFallback = new RegExp(
            'var\\(\\s*' + name.replace(/-/g, '\\-') + '\\s*,').test(src);
        if (withFallback) continue;
        bad += 1;
        console.log(`✗ ${rel}: ${name} を ${times} か所で参照していますが、`
            + 'どこにも定義がありません');
    }
    console.log(`${rel}: 色の名前 ${known.size} 個、参照 ${used.size} 種`);
}

/* 同じ予定は、どの表示でも同じ色にする（依頼 478）。カレンダーの5種類の表示の色は別々に書いてあり、
 * 予定の種類を追加したときに書き忘れやすいため、5か所すべてを確認する。 */
{
    const src = fs.readFileSync(path.join(__dirname, '..', 'gui', 'index.html'), 'utf8');
    // 色を付けている種類（自分のノートは初期設定の琥珀色のため数えない）。
    const kinds = ['away', 'here', 'team'];
    const places = [
        ['月のセル目', '#calbox .d .ev.'],
        ['週と日の帯', '#calbox .blk.'],
        ['終日の段', '#calbox .allday .ad.'],
        ['グループの帯', '#calbox .crowd .bar.'],
        ['グループのセル目', '#calbox .crowd .chip.'],
    ];
    for (const kind of kinds) {
        for (const [where, prefix] of places) {
            // `.team` は `.teamX` にも一致するため、名前の区切りまで確認する。
            const at = new RegExp(
                (prefix + kind).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\w-])');
            if (at.test(src)) continue;
            bad += 1;
            console.log(`✗ ${where}に「${kind}」の色がありません。`
                + `同じ予定が、表示によって別の色になります`);
        }
    }
    console.log(`予定の色: ${kinds.length} 種 × ${places.length} の表示`);
}

/* 押下できる要素は、マウスを乗せたときに表示が変わる（依頼 613）。カーソルの形だけでは気づきにくいためである。
 * `#sheet .it` は `:hover` ではなく `onmouseenter` で処理するため、`win-test.js` が確認する。 */
{
    const src = fs.readFileSync(path.join(__dirname, '..', 'gui', 'index.html'), 'utf8');
    const css = src.slice(src.indexOf('<style>'), src.indexOf('</style>'));
    // カーソルの形を変えている要素（`#sheet .it` は上のとおり別に扱う）。
    const want = ['#band .k', '#read .gadget button', '#sparebox .cell',
                  '#calbox .blk', '#calbox .crowd .chip', '#calbox .crowd .bar',
                  '#calbox .allday .ad', '#calbox .crowd .span',
                  '.row', '.dest', '.tab', '#picked button', '#more button'];
    for (const sel of want) {
        // 名前の区切りまで確認する。確認しないと、`#sparebox .cell:hover` を消しても、
        // `#sparebox .cell.on:hover` に一致して成功するためである。
        const at = new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':hover');
        if (at.test(css)) continue;
        bad += 1;
        console.log(`✗ ${sel} は押下できるのに、マウスを乗せても表示が変わりません`);
    }
    console.log(`マウスを乗せると表示が変わる要素: ${want.length} 種`);
}

console.log(bad ? `\n${bad} 件、色が揃っていません` : '\n参照している色は、すべて定義されていて、表示ごとにそろっています');
process.exit(bad ? 1 : 0);
