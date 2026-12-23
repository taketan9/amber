#!/usr/bin/env node
'use strict';
// 空行・コメント・括弧だけの行を除いて10行以上同じ処理が続く組が、記録ファイル（dup-ledger.json）より増えた場合に失敗する。
// 言語が違う組は共通の関数にできないため数えない。--list で組の一覧を表示し、まとめて減らした後は --update で更新する。
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, LANGS, listCode, bodyText, withoutComments } = require('./code-files.js');

const files = listCode();
const LEDGER = path.join(__dirname, 'dup-ledger.json');
const WINDOW = 10;
const FAMILY = { js: 'js', rs: 'rs', swift: 'swift', py: 'py', sh: 'sh' };

/// ファイルの処理の行を [元の行番号, 前後の空白を除いた行] の一覧で返す。
function codeLines(file) {
    const lines = withoutComments(file, bodyText(file)).split('\n');
    const out = [];
    lines.forEach((l, i) => {
        const s = l.trim();
        if (s && !/^[\])};,]+$/.test(s)) out.push([i + 1, s]);
    });
    return out;
}

/// 10行以上同じ処理が続く組を [{ a, aFrom, aTo, b, bFrom, bTo, lines }] で返す。
function groups() {
    const code = new Map(files.map((f) => [f, codeLines(f)]));
    const seen = new Map();
    for (const [file, lines] of code) {
        for (let i = 0; i + WINDOW <= lines.length; i++) {
            const key = FAMILY[LANGS[path.extname(file)]] + '\0' + lines.slice(i, i + WINDOW).map((x) => x[1]).join('\n');
            const at = seen.get(key);
            if (at) at.push([file, i]); else seen.set(key, [[file, i]]);
        }
    }
    const pairs = new Set();
    for (const locs of seen.values()) {
        for (let x = 0; x < locs.length; x++) {
            for (let y = x + 1; y < locs.length; y++) {
                const [fa, ia] = locs[x], [fb, ib] = locs[y];
                if (fa === fb && Math.abs(ia - ib) < WINDOW) continue;
                pairs.add(`${fa}\t${ia}\t${fb}\t${ib}`);
            }
        }
    }
    const out = [];
    for (const p of pairs) {
        const [fa, ia, fb, ib] = p.split('\t');
        const a = +ia, b = +ib;
        if (pairs.has(`${fa}\t${a - 1}\t${fb}\t${b - 1}`)) continue;
        let n = 0;
        while (pairs.has(`${fa}\t${a + n}\t${fb}\t${b + n}`)) n++;
        const la = code.get(fa), lb = code.get(fb);
        out.push({ a: fa, aFrom: la[a][0], aTo: la[a + n + WINDOW - 2][0], b: fb, bFrom: lb[b][0], bTo: lb[b + n + WINDOW - 2][0], lines: n + WINDOW - 1 });
    }
    return out.sort((x, y) => y.lines - x.lines);
}

function main() {
    const argv = process.argv.slice(2);
    const now = groups();
    if (argv.includes('--list')) {
        for (const g of now) console.log(`${g.lines}行\t${g.a}:${g.aFrom}-${g.aTo}\t${g.b}:${g.bFrom}-${g.bTo}`);
    }
    const count = (list) => list.reduce((m, g) => m.set(`${g.a}\t${g.b}`, (m.get(`${g.a}\t${g.b}`) || 0) + 1), new Map());
    const cur = count(now);
    let old = {};
    try {
        old = JSON.parse(fs.readFileSync(LEDGER, 'utf8'))['組'] || {};
    } catch (e) {
        if (e.code !== 'ENOENT' || !argv.includes('--update')) { console.error(`NG: scripts/dup-ledger.json が読めません（${e.message}）`); process.exit(1); }
    }
    const bad = [...cur].filter(([k, n]) => n > (old[k] || 0));
    if (argv.includes('--update')) {
        if (bad.length && Object.keys(old).length && !argv.includes('--allow-new')) {
            for (const [k, n] of bad) console.error(`  + ${k.replace('\t', ' と ')} ${n}組（記録 ${old[k] || 0}組）`);
            console.error('NG: 記録ファイルは減る方向にだけ更新します。増やす場合は --allow-new を付け、理由をコミットに書いてください');
            process.exit(1);
        }
        const body = { 'メモ': `${WINDOW}行以上同じ処理が続く組の記録ファイル。ファイルの組ごとの件数が増えた場合に node scripts/dup-test.js が失敗する`,
            '行数': WINDOW, '組': Object.fromEntries([...cur].sort()) };
        fs.writeFileSync(LEDGER, JSON.stringify(body, null, 1) + '\n');
        console.log(`scripts/dup-ledger.json を更新しました（${now.length} 組）`);
        return;
    }
    if (bad.length) {
        console.error(`NG: ${WINDOW}行以上同じ処理が続く組が増えました（記録ファイル: scripts/dup-ledger.json）`);
        for (const [k, n] of bad) console.error(`  ${k.replace('\t', ' と ')} ${n}組（記録 ${old[k] || 0}組）`);
        console.error('  node scripts/dup-test.js --list で場所を表示できます。共通の関数にまとめてください（docs/code-standards.ja.md）');
        process.exit(1);
    }
    const total = Object.values(old).reduce((a, b) => a + b, 0);
    console.log(`OK: ${WINDOW}行以上同じ処理が続く組 ${now.length} 組（調べたファイル ${files.length} 個・増えていません${total > now.length ? `。${total - now.length} 組減りました。--update で記録ファイルを更新できます` : ''}）`);
}

main();
