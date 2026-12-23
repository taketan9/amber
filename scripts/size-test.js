#!/usr/bin/env node
'use strict';
// 本体が3,000行を超えるファイルが、記録ファイル（size-ledger.json）より増えた場合と、載っているファイルが伸びた場合に失敗する。
// 3,000行を超えるファイルは、複数の業務の領域か層が混ざっているためである（docs/code-standards.ja.md）。Rust の試験は数えない。
const fs = require('node:fs');
const path = require('node:path');
const { listCode, bodyLines } = require('./code-files.js');

const LEDGER = path.join(__dirname, 'size-ledger.json');
const LIMIT = 3000;

function main() {
    const update = process.argv.includes('--update');
    const files = listCode();
    const now = files.map((file) => ({ file, lines: bodyLines(file) })).filter((f) => f.lines > LIMIT);
    let old = {};
    try {
        old = JSON.parse(fs.readFileSync(LEDGER, 'utf8'))['ファイル'] || {};
    } catch (e) {
        if (e.code !== 'ENOENT' || !update) { console.error(`NG: scripts/size-ledger.json が読めません（${e.message}）`); process.exit(1); }
    }
    const bad = now.filter((f) => !(f.file in old) || f.lines > old[f.file]);
    if (update) {
        if (bad.length && Object.keys(old).length && !process.argv.includes('--allow-new')) {
            for (const f of bad) console.error(`  + ${f.file} ${f.lines}行（記録 ${old[f.file] || 'なし'}）`);
            console.error('NG: 記録ファイルは減る方向にだけ更新します。増やす場合は --allow-new を付け、理由をコミットに書いてください');
            process.exit(1);
        }
        const body = { 'メモ': `本体が${LIMIT}行を超えるファイルの記録ファイル。増えた場合と伸びた場合に node scripts/size-test.js が失敗する`,
            '上限': LIMIT, 'ファイル': Object.fromEntries(now.map((f) => [f.file, f.lines])) };
        fs.writeFileSync(LEDGER, JSON.stringify(body, null, 1) + '\n');
        console.log(`scripts/size-ledger.json を更新しました（${now.length} ファイル）`);
        return;
    }
    if (bad.length) {
        console.error(`NG: 本体が${LIMIT}行を超えるファイルが増えたか、伸びました（記録ファイル: scripts/size-ledger.json）`);
        for (const f of bad) console.error(`  ${f.file} ${f.lines}行（記録 ${old[f.file] || 'なし'}）`);
        console.error('  業務の領域か層でファイルを分けてください（docs/code-standards.ja.md）');
        process.exit(1);
    }
    console.log(`OK: 本体が${LIMIT}行を超えるファイル ${now.length} 個（調べたファイル ${files.length} 個・増えていません）`);
}

main();
