#!/usr/bin/env node
/* ボタンのアイコンに、記号の文字（`⚙` や `☰`）を使っていないかを確認する試験。実行: node scripts/icon-test.js
 * 記号は太さや大きさがフォントで変わり、SVG のアイコンとそろわない。詳しい説明: docs/source-notes.ja.md */
'use strict';
const { screenFiles } = require('./gui-source');
const { needDom } = require('./page-engine');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/// アイコンの代わりに使われやすい記号。仮名・漢字・英数字は入れない。
const MARKS = /^[ -⯿〈-】︐-﹯！-｠\u{1F300}-\u{1FAFF}\s]+$/u;

/// 直さないと決めたもの。1つずつ理由を書く。理由を書けない場合は、例外にせずに直す。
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

/// 表示される文字が記号だけのボタンを返す。中の要素や改行によらず検出するため、HTML を解析して文字だけを調べる。
function htmlRows(text) {
    const JSDOM = needDom();
    const dom = new JSDOM(text, { includeNodeLocations: true });
    const buttons = [...dom.window.document.querySelectorAll('button')];
    if (!buttons.length) throw new Error('gui/index.html からボタンを1つも読み取れません');
    return buttons.filter((b) => b.textContent.trim() && MARKS.test(b.textContent.trim()))
        .map((b) => [dom.nodeLocation(b).startLine, b.textContent.trim(), b.outerHTML.replace(/\s+/g, ' ').slice(0, 90)]);
}

function rows(file, text) {
    const out = [];
    const lines = text.split('\n');
    if (file.endsWith('.html')) return htmlRows(text);
    // 要素に文字を直接入れる処理（`append('✕')` など）と、文字列で組み立てたボタンの中身も調べる。
    const put = /\.(?:append|prepend|replaceChildren)\(\s*'([^']*)'\s*\)|<button\b[^>]*>([^<']*)<\/button>/g;
    lines.forEach((line, i) => {
        for (const m of line.matchAll(put)) {
            const inner = (m[1] || m[2] || '').trim();
            if (inner && MARKS.test(inner)) out.push([i + 1, inner, line.trim().slice(0, 90)]);
        }
    });
    // `textContent = '✕'` のように、右辺全体が記号の場合だけを検出する。
    // `名前 + ' ▾'` のように文字に足した記号は、読む文字の一部のため対象にしない。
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
    const kept = new Set();
    for (const f of files) {
        const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
        for (const [n, mark, line] of rows(f, text)) {
            const keep = KEEP.find((k) => line.includes(k.what));
            if (keep) { kept.add(keep); continue; }
            bad.push({ f, n, mark, line });
        }
    }
    // ソースに無い例外を残すと、同じ文字の新しいボタンを検出できない。
    const stale = KEEP.filter((k) => !kept.has(k));
    if (stale.length) {
        console.error('例外の一覧（KEEP）に、今のソースに無いものがあります。一覧から削除してください:');
        for (const k of stale) console.error('  ' + k.what);
        process.exit(1);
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
