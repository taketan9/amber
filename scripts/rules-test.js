#!/usr/bin/env node
/* 設計の約束（`docs/design-rules.ja.md`）に書いた試験が実在するかを確認する。
 *
 *     node scripts/rules-test.js
 *
 * 約束の表は「どの試験がその約束を確認しているか」が要点である。試験のファイル名・
 * 総ざらいの項目名・Rust の試験関数名を変更すると、表は通知なく誤った内容になるため、
 * 表の「確認する試験」の列に書いた名前を1つずつ探す。
 *
 * 列の書き方は3種類で、どれも逆引用符で囲む。
 *   - ファイル（`scripts/paper-test.js` など）: そのファイルが追跡されていること
 *   - 総ざらいの項目名（`walk: 項目名`）: `scripts/walk*.mjs` に `step('項目名'` があること
 *   - それ以外（Rust の試験関数名）: `crates/` の .rs に `fn 名前(` があること
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const DOC = 'docs/design-rules.ja.md';

const tracked = new Set(execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' })
    .split('\0').filter(Boolean));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const walks = [...tracked].filter((f) => /^scripts\/walk[^/]*\.mjs$/.test(f)).map(read).join('\n');
const rust = [...tracked].filter((f) => f.startsWith('crates/') && !f.includes('/vendor/') && f.endsWith('.rs'))
    .map(read).join('\n');

/// 表の行から「確認する試験」の列（3列目）を取り出す。見出しと区切りの行は除く。
function testCells(text) {
    const out = [];
    text.split('\n').forEach((line, i) => {
        if (!line.startsWith('|') || /^\|\s*-/.test(line) || /^\|\s*約束\s*\|/.test(line)) return;
        const cells = line.split('|').slice(1, -1);
        if (cells.length !== 3) return;
        out.push({ n: i + 1, cell: cells[2].trim() });
    });
    return out;
}

/// 1つの名前が実在するか。見つからない理由を返す（見つかれば null）。
function missing(name) {
    if (/\.(js|mjs|py|sh|rs|swift)$/.test(name)) {
        return tracked.has(name) ? null : 'ファイルがありません';
    }
    const step = name.match(/^walk:\s*(.+)$/);
    if (step) {
        return walks.includes(`step('${step[1]}'`) ? null : '総ざらいにこの項目がありません';
    }
    return rust.includes(`fn ${name}(`) ? null : 'この名前の Rust の試験関数がありません';
}

function main() {
    const rows = testCells(read(DOC));
    const bad = [];
    let names = 0;
    for (const { n, cell } of rows) {
        const found = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
        if (!found.length && !/（試験なし）/.test(cell)) {
            bad.push(`${DOC}:${n}  確認する試験の列が空です。名前を書くか「（試験なし）」と書いてください`);
        }
        for (const name of found) {
            names += 1;
            const why = missing(name);
            if (why) bad.push(`${DOC}:${n}  「${name}」: ${why}`);
        }
    }
    // 表を読めていない状態（列の数が変わった場合など）を、合格と区別するため。
    if (rows.length < 15) bad.push(`${DOC} の約束が ${rows.length} 行しか読めません。表の形が変わっていないか確認してください`);
    if (bad.length) {
        console.error(`設計の約束に、実在しない試験が書かれています（${bad.length} 件）:\n`);
        for (const b of bad) console.error('  ' + b);
        process.exit(1);
    }
    console.log(`設計の約束の試験は、すべて実在します（約束 ${rows.length} 行・名前 ${names} 件）`);
}

main();
