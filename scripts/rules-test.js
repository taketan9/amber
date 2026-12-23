#!/usr/bin/env node
/* 設計の決まり（`docs/design-rules.ja.md`）の表に書いた試験が、実在するかを確認する。
 * 実行方法は `node scripts/rules-test.js` である。詳しい説明: docs/source-notes.ja.md */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scan, mask, rustTests } = require('./silent-test.js');

const ROOT = path.join(__dirname, '..');
const DOC = 'docs/design-rules.ja.md';

const tracked = new Set(execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' })
    .split('\0').filter(Boolean));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const walks = [...tracked].filter((f) => /^scripts\/walk[^/]*\.mjs$/.test(f)).map(read).join('\n');
/// `#[test]` を付けた Rust の関数の名前。試験でない関数と、コメントの中の文字は含めない。
const rust = new Set([...tracked].filter((f) => f.startsWith('crates/') && !f.includes('/vendor/') && f.endsWith('.rs'))
    .map(read).flatMap((text) => rustTests(mask(text, scan(text, 'rs'))).map((t) => t.name)));

/// 表の行から「確認する試験」の列（3列目）を取り出す。見出しと区切りの行は除き、列の数が違う行は bad に加える。
function testCells(text, bad) {
    const out = [];
    text.split('\n').forEach((line, i) => {
        if (!line.startsWith('|') || /^\|\s*-/.test(line) || /^\|\s*約束\s*\|/.test(line)) return;
        const cells = line.split('|').slice(1, -1);
        if (cells.length !== 3) {
            bad.push(`${DOC}:${i + 1}  列の数が ${cells.length} です（3 列で書いてください）`);
            return;
        }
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
    return rust.has(name) ? null : 'この名前の Rust の試験関数がありません';
}

function main() {
    const bad = [];
    const rows = testCells(read(DOC), bad);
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
