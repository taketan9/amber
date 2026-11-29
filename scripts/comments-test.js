#!/usr/bin/env node
/* 8 行以上続くコメントの塊を、ファイルごとに数える。記録ファイル（scripts/comments-ledger.json）より増えた場合だけ失敗する。
 *     node scripts/comments-test.js                            記録ファイルと比べる
 *     node scripts/comments-test.js --update                   減った塊を記録ファイルから消す
 *     node scripts/comments-test.js --update --allow-new 理由  増えた塊も記録ファイルに入れる
 *
 * コメントには、今のコードがそう書かれている理由だけを書く。経緯は git と依頼の記録ファイル（REQUESTS.ja.md）で確認できるためである。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, LANG, listFiles, scan, ledgerMain } = require('./silent-test.js');

const LEDGER = path.join(__dirname, 'comments-ledger.json');
const MIN = 8;

/// 行ごとに、コメントだけの行かどうかを返す。空行はコメントの行に数えないため、塊の区切りになる。
/// Python とシェルは `#` で始まる行を数える。1行目の `#!` は実行するプログラムの指定のため、数えない。
function commentLines(text, lang) {
    const lines = text.split('\n');
    if (lang === 'py' || lang === 'sh') {
        return lines.map((l, i) => {
            const t = l.trim();
            return t.startsWith('#') && !(i === 0 && t.startsWith('#!'));
        });
    }
    const kind = scan(text, lang);
    const out = [];
    let at = 0;
    for (const l of lines) {
        let comment = false;
        let other = false;
        for (let j = 0; j < l.length; j++) {
            if (/\s/.test(l[j])) continue;
            if (kind[at + j] === 2) comment = true; else other = true;
        }
        out.push(comment && !other);
        at += l.length + 1;
    }
    return out;
}

/// MIN 行以上続くコメントの塊の数を返す。
function count(text, lang) {
    let run = 0;
    let n = 0;
    for (const c of commentLines(text, lang).concat([false])) {
        if (c) { run++; continue; }
        if (run >= MIN) n++;
        run = 0;
    }
    return n;
}

function main() {
    const now = [];
    for (const file of listFiles(['js', 'rs', 'swift', 'py', 'sh'])) {
        const lang = LANG[path.extname(file)];
        const n = count(fs.readFileSync(path.join(ROOT, file), 'utf8'), lang);
        for (let k = 1; k <= n; k++) now.push({ key: `${file}\t${k}`, file, show: `${file}（${n} 個のうちの1個）` });
    }
    const perFile = (list) => Object.fromEntries([...list.reduce((m, h) => m.set(h.file, (m.get(h.file) || 0) + 1), new Map())]);
    ledgerMain({
        file: LEDGER,
        what: `${MIN} 行以上のコメントの塊`,
        now,
        keys: (obj) => Object.entries(obj['ファイル'] || {}).flatMap(([f, n]) => Array.from({ length: n }, (_, k) => `${f}\t${k + 1}`)),
        write: (list) => ({
            'メモ': `${MIN} 行以上のコメントの塊の記録ファイル。増えた場合だけ node scripts/comments-test.js が失敗する。`
                + '短くして減らした後は --update で更新する',
            '下限': MIN,
            '件数': Object.fromEntries(Object.entries(list.reduce((a, h) => {
                const l = LANG[path.extname(h.file)];
                a[l] = (a[l] || 0) + 1;
                return a;
            }, {})).sort()),
            'ファイル': perFile(list),
        }),
        hint: '  コメントは今の理由だけにして、経緯は git と REQUESTS.ja.md に任せてください。'
            + '書式の例などで長いコメントが必要な場合は、--update --allow-new 理由 で受け入れてください',
    });
}

main();
