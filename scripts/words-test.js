#!/usr/bin/env node
/* 注記の見出しや案内の文が、core・デスクトップ版・iPhone 版で同じ文字かを確認する試験（依頼 463）。
 * 実行方法は `node scripts/words-test.js` である。詳しい説明: docs/source-notes.ja.md */
'use strict';
const { screenSource } = require('./gui-source');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const KINDS = ['note', 'tip', 'important', 'warning', 'caution'];

/// core（Rust）から、`"note" => "備忘",` の並びを読み取る。
function fromCore() {
    const s = read('crates/amber-core/src/markdown.rs');
    const out = {};
    for (const k of KINDS.slice(0, 4)) {
        const m = new RegExp('"' + k + '"\\s*=>\\s*"([^"]+)"').exec(s);
        if (m) out[k] = m[1];
    }
    // `caution` は `_ =>`（残りすべて）の行で処理している。
    const rest = /_\s*=>\s*"([^"]+)",\n\s*\};\n\s*out\.push_str\(&format!\(\n\s*"<div class=\\"alert/.exec(s)
        || /"warning" => "[^"]+",\n\s*_ => "([^"]+)"/.exec(s);
    if (rest) out.caution = rest[1];
    return out;
}

/// デスクトップ版（JS）から、注記の種類を選択する一覧を読み取る。
function fromWindow() {
    const s = screenSource();
    const out = {};
    for (const k of KINDS) {
        const m = new RegExp("\\{ name: '([^']+)',[^}]*value: '" + k.toUpperCase() + "' \\}").exec(s);
        if (m) out[k] = m[1];
    }
    return out;
}

/// iPhone 版のソースに、注記の名前の表が無いことを確認する。
/// iPhone 版は core の `to_html` が作った HTML を表示する。別に表を持つと、名前が食い違う場合がある。
function phoneHasItsOwn(names) {
    const dir = path.join(root, 'ios', 'Cian');
    const found = [];
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.swift'))) {
        const s = fs.readFileSync(path.join(dir, name), 'utf8');
        // 表の書き方（辞書・`case`）によらず検出するため、名前だけの文字列（`"備忘"`）があるかで判定する。
        // 3つ以上の種類がそろった場合だけ「表」として扱う。1語だけなら、ただの文字のため。
        const hit = KINDS.filter((k) => names[k] && s.includes('"' + names[k] + '"'));
        if (hit.length >= 3) found.push(name + '（' + hit.join('・') + '）');
    }
    return found;
}

const three = { core: fromCore(), デスクトップ版: fromWindow() };
let bad = 0;
for (const k of KINDS) {
    const said = Object.entries(three).map(([who, table]) => [who, table[k]]);
    const missing = said.filter(([, v]) => !v).map(([who]) => who);
    if (missing.length) {
        bad += 1;
        console.log('✗ ' + k + ' の名前を読み取れません: ' + missing.join('・'));
        continue;
    }
    const uniq = [...new Set(said.map(([, v]) => v))];
    if (uniq.length > 1) {
        bad += 1;
        console.log('✗ ' + k + ' の名前がずれています: '
            + said.map(([who, v]) => who + '「' + v + '」').join(' / '));
    }
}

const own = phoneHasItsOwn(three.core);
if (own.length) {
    bad += 1;
    console.log('✗ iPhone が自分の見出しの表を持っています: ' + own.join(' / '));
    console.log('  「表示」画面は core の to_html が作った HTML を表示します。名前を Swift にもう一度書くと、');
    console.log('  同じノートの注記が、端末によって違う名前で表示されます。');
}

/* はじめの案内とようこそ画面の文が、デスクトップ版と iPhone 版で同じかを確認する（依頼 654・656・657）。
 * 両方を使う家族に、同じボタンを同じ文で説明するためである。 */
const MIN_TOUR = 5;   // 案内の文の数
const MIN_HELLO = 6;  // 見出しと説明の3組
const lines = (text, from, to) => {
    const a = text.indexOf(from);
    if (a < 0) return null;
    const b = text.indexOf(to, a);
    if (b < 0) return null;
    return text.slice(a, b);
};
/// 利用者に表示する文（`say:` の値）だけを、書いてある順に返す。
/// 引用符の中をすべて取得すると、案内が指す要素のセレクタも含まれ、違う文として報告される。
const quoted = (chunk) => [...chunk.matchAll(/say:\s*(?:'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)")/g)]
    .map((m) => (m[1] === undefined ? m[2] : m[1]));

{
    const win = screenSource();
    const phone = read('ios/Cian/Tour.swift');
    const a = lines(win, 'const TOUR = [', '\n];');
    const b = lines(phone, 'static let steps: [Step] = [', '\n    ]');
    if (!a || !b) {
        bad += 1;
        console.log('✗ はじめの案内の文を切り出せません（' + (a ? 'iPhone' : 'デスクトップ版') + '）');
    } else {
        const x = quoted(a);
        const y = quoted(b);
        // 文を1つも読み取れない場合も両方が同じになるため、読み取れた件数を先に確認する。
        if (x.length < MIN_TOUR || y.length < MIN_TOUR) {
            bad += 1;
            console.log(`✗ はじめの案内の文を ${MIN_TOUR} 件以上読み取れません（デスクトップ版 ${x.length} 件・iPhone ${y.length} 件）`);
        }
        if (x.join('\u0000') !== y.join('\u0000')) {
            bad += 1;
            console.log('✗ はじめの案内の文が、デスクトップ版と iPhone で違います');
            for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
                if (x[i] !== y[i]) console.log('  ' + (i + 1) + ': デスクトップ版「' + (x[i] || '') + '」/ iPhone「' + (y[i] || '') + '」');
            }
        } else {
            console.log('✓ はじめの案内の文は、両方で同じ（' + x.length + ' 件）');
        }
    }
}

/// ようこそ画面の文（`['見出し', '説明']` の並び）を、引用符の中から順に取得する。
const phrases = (chunk) => [...chunk.matchAll(/'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)"/g)]
    .map((m) => (m[1] === undefined ? m[2] : m[1]));

{
    const win = screenSource();
    const phone = read('ios/Cian/Hello.swift');
    const a = lines(win, 'const HELLO_SELL = [', '\n];');
    const b = lines(phone, 'private static let sell: [(String, String)] = [', '\n    ]');
    if (!a || !b) {
        bad += 1;
        console.log('✗ ようこそ画面の文を切り出せません（' + (a ? 'iPhone' : 'デスクトップ版') + '）');
    } else {
        const x = phrases(a);
        const y = phrases(b);
        if (x.length < MIN_HELLO || y.length < MIN_HELLO) {
            bad += 1;
            console.log(`✗ ようこそ画面の文を ${MIN_HELLO} 件以上読み取れません（デスクトップ版 ${x.length} 件・iPhone ${y.length} 件）`);
        }
        if (x.join('\u0000') !== y.join('\u0000')) {
            bad += 1;
            console.log('✗ ようこそ画面の文が、デスクトップ版と iPhone で違います');
            for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
                if (x[i] !== y[i]) console.log('  ' + (i + 1) + ': デスクトップ版「' + (x[i] || '') + '」/ iPhone「' + (y[i] || '') + '」');
            }
        } else {
            console.log('✓ ようこそ画面の文は、両方で同じ（' + x.length + ' 件）');
        }
    }
}

console.log('');
if (bad) {
    console.log(KINDS.length + ' 件中 ' + bad + ' 件ずれています');
    process.exit(1);
}
console.log('同じものを、同じ名前で呼んでいます（' + KINDS.length + ' 件）');
