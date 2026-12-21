#!/usr/bin/env node
/* ボタンのアイコンが、記号の文字で書かれていないかを確認する試験。
 *
 *     node scripts/icon-test.js
 *
 * **記号の文字は、表示がフォントによって変わる。** `⚙` も `☰` も `‹` も、太さ・大きさ・向きが
 * 環境のフォントで変わる。隣に並ぶ SVG のアイコン（ベルのアイコン・矢印）と見た目がそろわないため、
 * `gui/screen/note.js` の `STEP_ICON` の説明に「矢印は文字ではなく線で描く」と書いてある。
 * この試験は、設定・目次・ページ送り・閉じるのボタンのように、その決まりから漏れたものを検出する。
 *
 * **確認するのは「アイコンとして置かれた記号」だけ。** 文字の隣の `▾`（`ノート ▾`）や、
 * キーの表記（`⌘N`）や、一覧の行頭の記号（`● `）は文字のままでよい。これらはアイコンではなく、
 * 読む文字の一部のため。
 */
'use strict';
const { screenFiles } = require('./gui-source');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/// アイコンの代わりに使われやすい記号。**仮名・漢字・英数字は入れない。**
const MARKS = /^[ -⯿〈-】︐-﹯！-｠\u{1F300}-\u{1FAFF}\s]+$/u;

/// 直さないと決めたもの。**1つずつ理由を書く。** 理由を書けない例外は、
/// 例外ではなく直し忘れのため。
const KEEP = [
    {
        what: "box.textContent = done ? '☑' : '☐';",
        why: 'core（`markdown.rs`）が HTML に入れる文字で、画面が置いたものではない。'
            + ' iPhone 版は同じ文字を隠して CSS で描いている（`Paper.swift`）ため、'
            + '**直す場合は core と両方を直す。** 本人に相談中。',
    },
    {
        what: "box.textContent = done ? '☐' : '☑';",
        why: '上と同じ組（押下した瞬間に表示を切り替えるほう）。',
    },
    {
        what: "pad.textContent = '└';",
        why: 'ボタンではない。取り込みの一覧で、階層の深さを表示する記号。',
    },
];

function rows(file, text) {
    const out = [];
    const lines = text.split('\n');
    if (file.endsWith('.html')) {
        // `<button …>ここ</button>` の「ここ」が記号だけなら、アイコンとして置いたものと判定する。
        const re = /<button\b[^>]*>([^<]*)<\/button>/g;
        lines.forEach((line, i) => {
            for (let m = re.exec(line); m; m = re.exec(line)) {
                const inner = m[1].trim();
                if (inner && MARKS.test(inner)) out.push([i + 1, inner, m[0].slice(0, 90)]);
            }
        });
        return out;
    }
    // `textContent = '✕'` / `textContent = 済 ? '☑' : '☐'` のように、**右辺全体が
    // 記号の場合だけ**を検出する。`名前 + ' ▾'` のように文字に足しているものは、アイコンではなく
    // 読む文字の一部のため確認しない（確認すると、ほぼすべての行を検出してしまう）。
    const re = /(?:textContent|innerHTML)\s*=\s*([^;]+);/g;
    const only = (v) => {
        const t = v.trim();
        const m = /^'([^']*)'$/.exec(t);
        return !!m && !!m[1].trim() && MARKS.test(m[1].trim());
    };
    lines.forEach((line, i) => {
        for (let m = re.exec(line); m; m = re.exec(line)) {
            const rhs = m[1].trim();
            const tern = /^[^?]+\?([^:]+):(.+)$/.exec(rhs);
            const marks = tern ? [tern[1], tern[2]] : [rhs];
            if (!marks.every(only)) continue;
            const got = marks.map((x) => x.trim().slice(1, -1).trim()).join(' / ');
            out.push([i + 1, got, line.trim().slice(0, 90)]);
        }
    });
    return out;
}

function main() {
    const files = ['gui/index.html', ...screenFiles().map((f) => 'gui/' + f)];
    const bad = [];
    for (const f of files) {
        const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
        for (const [n, mark, line] of rows(f, text)) {
            if (KEEP.some((k) => line.includes(k.what))) continue;
            bad.push({ f, n, mark, line });
        }
    }
    if (bad.length) {
        console.error(`ボタンに記号の文字が ${bad.length} か所あります`
            + '（`GEAR_ICON` などの隣に、線で描いたアイコンを追加してください）:\n');
        for (const b of bad) {
            console.error(`  ${b.f}:${b.n}  「${b.mark}」`);
            console.error(`      ${b.line}`);
        }
        process.exit(1);
    }
    console.log(`ボタンのアイコンは、すべて線で描いてあります`
        + `（${files.length} ファイル・直さないと決めたもの ${KEEP.length} 件）`);
}

main();
