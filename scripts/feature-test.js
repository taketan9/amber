#!/usr/bin/env node
/* 機能の所在の一覧（`docs/feature-map.ja.md`）に書いたファイルと関数が実在するかを確認する。
 *
 *     node scripts/feature-test.js
 *
 * 一覧は人が書く文書のため、関数の名前を変更・削除すると、通知なく誤った内容になる。
 * 表の「デスクトップ版」「iPhone 版」「core」の列に逆引用符で書いた名前を1つずつ探す。
 *
 * 1つのセルの中の名前は、次の決まりで確認する。
 *   - ファイル（`gui/main.js` など、拡張子の付いたパス）: `git ls-files` にあること。
 *     それより後の名前は、そのファイルの中で定義されていることを確認する
 *   - 関数の名前: 直前に書いたファイルの中に定義があること。ファイルを書いていない場合は、
 *     デスクトップ版は `gui/screen/` のいずれかのファイル、core は `crates/amber-core/src/api.rs` で確認する。
 *     iPhone 版はファイルを必ず書く（iPhone 版の画面はファイルが多く、既定のファイルを決められないため）
 *   - 名前の無いセルには「（なし）」か「（置かない）」と書く
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { screenSource } = require('./gui-source');

const ROOT = path.join(__dirname, '..');
const DOC = 'docs/feature-map.ja.md';

/// 表の列の並び。見出しの行がこのとおりでない表は、読み方が分からないため失敗にする。
const HEAD = ['機能', 'デスクトップ版', 'iPhone 版', 'core'];

/// 列ごとの既定のファイル。null の列は、ファイルを書かずに関数を書くと失敗にする。
/// デスクトップ版の既定は gui/screen/ の全ファイルで、関数がどのファイルにあってもよい。
const SCREEN = 'gui/screen/';
const DEFAULT_FILE = [null, SCREEN, null, 'crates/amber-core/src/api.rs'];

/// 表の行の数がこれより少ない場合は、表を読めていないとみなす。
/// 表の形が変わって1行も読めなくなった状態を、合格と区別するため。
const MIN_ROWS = 60;

/// 名前の数がこれより少ない場合も、同じ理由で失敗にする。
const MIN_NAMES = 250;

const tracked = new Set(execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' })
    .split('\0').filter(Boolean));
const cache = new Map();
const read = (f) => {
    if (!cache.has(f)) cache.set(f, fs.readFileSync(path.join(ROOT, f), 'utf8'));
    return cache.get(f);
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/// ファイルの名前として扱う書き方か。拡張子の付いたパスをファイルとする。
const isFile = (name) => /^[\w.-]+(\/[\w.-]+)+\.(js|mjs|swift|rs|json|plist|html|py|sh)$/.test(name);

/// その言語で、名前が定義されている書き方の一覧。
function definitions(file, name) {
    const n = esc(name);
    const ext = path.extname(file);
    if (ext === '.js' || ext === '.mjs' || ext === '.html') {
        return [
            new RegExp(`\\bfunction\\*?\\s+${n}\\s*\\(`),
            new RegExp(`\\b(const|let|var)\\s+${n}\\s*=`),
            new RegExp(`\\bclass\\s+${n}\\b`),
            // オブジェクトのメソッド（`call(method) {` と `call: (method) =>`）。
            new RegExp(`^\\s*(async\\s+)?${n}\\s*\\([^)]*\\)\\s*\\{`, 'm'),
            new RegExp(`^\\s*${n}\\s*:\\s*(async\\s*)?(function\\b|\\(|[A-Za-z_$][\\w$]*\\s*=>)`, 'm'),
            new RegExp(`\\bcase\\s+'${n}'\\s*:`),
        ];
    }
    if (ext === '.rs') {
        return [
            new RegExp(`\\bfn\\s+${n}\\s*[(<]`),
            // core の操作の名前（`call` の match の腕）。
            new RegExp(`^\\s*(\\|\\s*)?"${n}"\\s*(=>|\\|)`, 'm'),
            new RegExp(`\\|\\s*"${n}"`),
        ];
    }
    if (ext === '.swift') {
        return [
            new RegExp(`\\bfunc\\s+${n}\\s*[(<]`),
            new RegExp(`\\b(struct|class|enum|protocol)\\s+${n}\\b`),
            new RegExp(`\\bcase\\s+"${n}"`),
        ];
    }
    return [];
}

/// 1つの名前が、そのファイルに定義されているか。見つからない理由を返す（見つかれば null）。
function missing(file, name) {
    if (file !== SCREEN && !tracked.has(file)) return `ファイル「${file}」がありません`;
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) return '関数の名前として読めません';
    const text = file === SCREEN ? screenSource() : read(file);
    return definitions(file === SCREEN ? 'screen.js' : file, name).some((re) => re.test(text))
        ? null : `「${file}」にこの名前の定義がありません`;
}

/// 表の行を取り出す。見出しの行と区切りの行は除き、見出しの形を確認する。
function rows(text, bad) {
    const out = [];
    text.split('\n').forEach((line, i) => {
        if (!line.startsWith('|') || /^\|\s*-/.test(line)) return;
        const cells = line.split('|').slice(1, -1).map((c) => c.trim());
        if (cells[0] === HEAD[0]) {
            if (cells.join('|') !== HEAD.join('|')) {
                bad.push(`${DOC}:${i + 1}  表の見出しが「${HEAD.join(' | ')}」ではありません`);
            }
            return;
        }
        if (cells.length !== HEAD.length) {
            bad.push(`${DOC}:${i + 1}  列の数が ${cells.length} です（${HEAD.length} 列で書いてください）`);
            return;
        }
        out.push({ n: i + 1, cells });
    });
    return out;
}

function main() {
    const bad = [];
    const table = rows(read(DOC), bad);
    let names = 0;
    for (const { n, cells } of table) {
        for (let col = 1; col < HEAD.length; col += 1) {
            const cell = cells[col];
            const found = [...cell.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
            if (!found.length) {
                if (!/（なし）|（置かない）/.test(cell)) {
                    bad.push(`${DOC}:${n}  「${cells[0]}」の${HEAD[col]}の列が空です。名前を書くか「（なし）」と書いてください`);
                }
                continue;
            }
            let file = DEFAULT_FILE[col];
            for (const name of found) {
                names += 1;
                if (isFile(name)) {
                    if (!tracked.has(name)) bad.push(`${DOC}:${n}  「${name}」: ファイルがありません`);
                    file = name;
                    continue;
                }
                if (!file) {
                    bad.push(`${DOC}:${n}  「${name}」: ${HEAD[col]}の列では、関数の前にファイルを書いてください`);
                    continue;
                }
                const why = missing(file, name);
                if (why) bad.push(`${DOC}:${n}  「${name}」: ${why}`);
            }
        }
    }
    if (table.length < MIN_ROWS) {
        bad.push(`${DOC} の機能が ${table.length} 行しか読めません。表の形が変わっていないか確認してください`);
    }
    if (names < MIN_NAMES) {
        bad.push(`${DOC} から名前を ${names} 件しか読めません。逆引用符の書き方が変わっていないか確認してください`);
    }
    if (bad.length) {
        console.error(`機能の所在の一覧の確認に失敗しました（${bad.length} 件）:\n`);
        for (const b of bad) console.error('  ' + b);
        process.exit(1);
    }
    console.log(`機能の所在の一覧のファイルと関数は、すべて実在します（機能 ${table.length} 行・名前 ${names} 件）`);
}

main();
