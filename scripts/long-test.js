#!/usr/bin/env node
'use strict';
// 100行を超える関数が、記録ファイル（long-ledger.json）より増えた場合と、載っている関数が伸びた場合に失敗する。
// 使い方は docs/code-standards.ja.md の「検査」にある。関数を段に分けて短くした後は --update で記録ファイルを更新する。
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, LANGS, listCode, functionSpans, pythonSpans, numberedKeys } = require('./code-files.js');

const LEDGER = path.join(__dirname, 'long-ledger.json');
const LIMIT = 100;

const files = listCode();

function collect() {
    const py = pythonSpans(files.filter((f) => LANGS[path.extname(f)] === 'py'));
    const out = [];
    for (const file of files) {
        const spans = LANGS[path.extname(file)] === 'py' ? (py[file] || []) : functionSpans(file);
        // 番号は長い関数の中だけで付ける。短い無名の関数を足しても、記録ファイルのキーがずれないためである。
        out.push(...numberedKeys(file, spans.filter((s) => s.lines > LIMIT)));
    }
    return out;
}

function main() {
    const update = process.argv.includes('--update');
    const now = collect();
    let old = {};
    try {
        old = JSON.parse(fs.readFileSync(LEDGER, 'utf8'))['関数'] || {};
    } catch (e) {
        if (e.code !== 'ENOENT' || !update) { console.error(`NG: ${path.relative(ROOT, LEDGER)} が読めません（${e.message}）`); process.exit(1); }
    }
    const bad = now.filter((s) => !(s.key in old) || s.lines > old[s.key]);
    if (update) {
        if (bad.length && Object.keys(old).length && !process.argv.includes('--allow-new')) {
            for (const s of bad) console.error(`  + ${s.file}:${s.line} ${s.name} ${s.lines}行（記録 ${old[s.key] || 'なし'}）`);
            console.error('NG: 記録ファイルは減る方向にだけ更新します。増やす場合は --allow-new を付け、理由をコミットに書いてください');
            process.exit(1);
        }
        const body = { 'メモ': `${LIMIT}行を超える関数の記録ファイル。増えた場合と伸びた場合に node scripts/long-test.js が失敗する`,
            '上限': LIMIT, '関数': Object.fromEntries(now.map((s) => [s.key, s.lines])) };
        fs.writeFileSync(LEDGER, JSON.stringify(body, null, 1) + '\n');
        console.log(`${path.relative(ROOT, LEDGER)} を更新しました（${now.length} 個）`);
        return;
    }
    if (bad.length) {
        console.error(`NG: ${LIMIT}行を超える関数が増えたか、伸びました（記録ファイル: scripts/long-ledger.json）`);
        for (const s of bad) console.error(`  ${s.file}:${s.line} ${s.name} ${s.lines}行（記録 ${old[s.key] || 'なし'}）`);
        console.error(`  関数は${LIMIT}行までにし、超える場合は段ごとの関数に分けてください（docs/code-standards.ja.md）`);
        process.exit(1);
    }
    const gone = Object.keys(old).length - now.length;
    console.log(`OK: ${LIMIT}行を超える関数 ${now.length} 個（調べたファイル ${files.length} 個・増えていません${gone > 0 ? `。${gone} 個減りました。--update で記録ファイルを更新できます` : ''}）`);
}

main();
