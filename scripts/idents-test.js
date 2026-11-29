#!/usr/bin/env node
/* 識別子（変数・関数・型・引数の名前）に日本語が入っていないかを確認する。今ある名前は記録ファイル（scripts/idents-ledger.json）に入れ、増えた場合だけ失敗する。
 *     node scripts/idents-test.js                            記録ファイルと比べる
 *     node scripts/idents-test.js --update                   減った名前を記録ファイルから消す
 *     node scripts/idents-test.js --update --allow-new 理由  増えた名前も記録ファイルに入れる
 *
 * 文字列とコメントは確認しない。Rust の試験関数の名前（`#[test]` の直後の `fn`）だけは、日本語の名前を許す（CLAUDE.md の決まり）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, JP, LANG, listFiles, scan, mask, lineIndex, python, ledgerMain } = require('./silent-test.js');

const LEDGER = path.join(__dirname, 'idents-ledger.json');
const WORD = /[\p{L}\p{N}\p{M}_$]+/gu;

/// Rust の試験関数の名前の位置を返す。`#[test]` と `fn` の間にある別の属性（`#[ignore]` など）は読み飛ばす。
function rustTests(masked) {
    const at = new Set();
    const re = /#\[test\](?:\s*#\[[^\]]*\])*\s*(?:pub\s+)?(?:async\s+)?fn\s+([\p{L}\p{N}_]+)/gu;
    for (const m of masked.matchAll(re)) at.add(m.index + m[0].length - m[1].length);
    return at;
}

/// Python の識別子を tokenize で取得する。文字列とコメントは NAME の字句にならないため、名前だけが残る。
const PY = `
import io, json, sys, tokenize
out = []
for f in sys.argv[1:]:
    try:
        src = open(f, encoding='utf-8').read()
        for t in tokenize.generate_tokens(io.StringIO(src).readline):
            if t.type == tokenize.NAME and any(ord(c) > 0x2fff for c in t.string):
                out.append({'file': f, 'line': t.start[0], 'name': t.string})
    except (OSError, SyntaxError, UnicodeDecodeError, tokenize.TokenError) as e:
        out.append({'file': f, 'error': str(e)})
print(json.dumps(out))
`;

/// シェルの名前（代入・`$名前`・`${名前}`・関数の定義・`for 名前 in`）を取得する。
/// シェルは引用符の無い文字列も書けるため、名前の形をしている場所だけを確認する。
function shellNames(text) {
    const out = [];
    const forms = [
        /(?:^|[\s;&|(])(?:(?:local|export|readonly|declare(?:\s+-\w+)?)\s+)?([\p{L}_][\p{L}\p{N}_]*)\+?=/gu,
        /\$\{?([\p{L}_][\p{L}\p{N}_]*)/gu,
        /^\s*(?:function\s+)?([\p{L}_][\p{L}\p{N}_-]*)\s*\(\)/gu,
        /\bfor\s+([\p{L}_][\p{L}\p{N}_]*)\s+in\b/gu,
    ];
    text.split('\n').forEach((raw, i) => {
        const line = raw.replace(/'[^'\n]*'/g, "''").replace(/(^|\s)#.*$/, '');
        for (const re of forms) {
            for (const m of line.matchAll(re)) if (JP.test(m[1])) out.push({ line: i + 1, name: m[1] });
        }
    });
    return out;
}

function collect() {
    const found = [];
    const files = listFiles(['js', 'rs', 'swift', 'py', 'sh']);
    for (const file of files) {
        const lang = LANG[path.extname(file)];
        if (lang === 'py') continue;
        const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
        if (lang === 'sh') {
            for (const h of shellNames(text)) found.push({ file, ...h });
            continue;
        }
        const masked = mask(text, scan(text, lang));
        const allowed = lang === 'rs' ? rustTests(masked) : new Set();
        const lineOf = lineIndex(text);
        for (const m of masked.matchAll(WORD)) {
            if (JP.test(m[0]) && !allowed.has(m.index)) found.push({ file, line: lineOf(m.index), name: m[0] });
        }
    }
    const py = files.filter((f) => LANG[path.extname(f)] === 'py');
    for (const r of python(PY, py)) found.push({ file: r.file, line: r.line, name: r.name });

    // 同じ名前は、ファイルごとに1件として数える。今ある名前を別の場所で使っただけでは、失敗させないためである。
    const seen = new Map();
    for (const h of found) {
        const key = `${h.file}\t${h.name}`;
        if (!seen.has(key)) seen.set(key, { ...h, key, show: `${h.file}:${h.line}  ${h.name}` });
    }
    return [...seen.values()];
}

function main() {
    const now = collect();
    ledgerMain({
        file: LEDGER,
        what: '日本語の識別子',
        now,
        keys: (obj) => Object.entries(obj['ファイル'] || {}).flatMap(([f, names]) => names.map((n) => `${f}\t${n}`)),
        write: (list) => {
            const files = {};
            for (const h of [...list].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))) {
                (files[h.file] = files[h.file] || []).push(h.name);
            }
            const per = {};
            for (const h of list) per[LANG[path.extname(h.file)]] = (per[LANG[path.extname(h.file)]] || 0) + 1;
            return {
                'メモ': '日本語の識別子の記録ファイル。増えた場合だけ node scripts/idents-test.js が失敗する。'
                    + '英語の名前に変えて減らした後は --update で更新する。Rust の試験関数の名前は数えない',
                '件数': Object.fromEntries(Object.entries(per).sort()),
                'ファイル': files,
            };
        },
        hint: '  識別子は英語で書いてください（CLAUDE.md の決まり）。日本語はコメントと文字列にだけ書きます',
    });
}

main();
