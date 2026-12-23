#!/usr/bin/env node
/* amber のテーマの色が、cian のテーマと同じかを確認する試験（依頼 495）。隣のフォルダに cian が無い場合は飛ばす。
 * `node scripts/themes-test.js --write` で cian から作り直す。詳しい説明: docs/source-notes.ja.md */
'use strict';
const { screenSource } = require('./gui-source');
const fs = require('node:fs');
const path = require('node:path');

const here = path.dirname(__dirname);
const cian = path.join(path.dirname(here), 'cian');
const OUT = path.join(here, 'gui', 'palettes.js');
/// iPhone 版の配色のコピー（Swift）。`palettes.js` の `amberVarsOf` で、デスクトップ版の変数に変換した後の色を持つ。
const OUT_SWIFT = path.join(here, 'ios', 'Cian', 'Palettes.swift');
const LABELS = { hakuji: '白磁', inei: '陰翳', terminal: '端末譲り' };

const FIELDS = ['bg', 'fg', 'dim', 'border', 'accent', 'sel', 'visual', 'mark', 'popup', 'status',
    'blue', 'yellow', 'cyan', 'magenta', 'red', 'green', 'doc'];
const LOOK_VARS = ['bg', 'pane', 'pane-off', 'line', 'text', 'dim', 'dir', 'accent', 'accent-dim',
    'on-accent', 'sel-strong', 'row-hover', 'mark'];

/// cian-core の `theme.rs` から、18 の配色を並び順のまま読み込む。
function readPalettes() {
    const src = fs.readFileSync(path.join(cian, 'crates/cian-core/src/theme.rs'), 'utf8');
    const consts = new Map();
    for (const m of src.matchAll(/pub const ([A-Z_]+): Spec = Spec \{([^}]*)\}/g)) {
        const spec = {};
        for (const f of m[2].matchAll(/(\w+):\s*0x([0-9a-fA-F]{6})/g)) spec[f[1]] = '#' + f[2].toLowerCase();
        consts.set(m[1], spec);
    }
    const order = src.slice(src.indexOf('pub const PRESETS'));
    const out = [];
    for (const m of order.matchAll(/\("([a-z0-9-]+)",\s*([A-Z_]+)\)/g)) {
        const spec = consts.get(m[2]);
        if (!spec) throw new Error('見つかりません: ' + m[2]);
        out.push({ name: m[1], ...Object.fromEntries(FIELDS.map((k) => [k, spec[k]])) });
    }
    return out;
}

/// cian のデスクトップ版の3つの装い（`index.html` の `:root` と `[data-look=…]`）を読み込む。
function readLooks() {
    const src = fs.readFileSync(path.join(cian, 'gui/index.html'), 'utf8');
    const block = (start) => {
        const at = src.indexOf(start);
        if (at < 0) throw new Error('見つかりません: ' + start);
        const end = src.indexOf('\n}', at);
        const vars = {};
        for (const m of src.slice(at, end).matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
            if (!(m[1] in vars)) vars[m[1]] = m[2].toLowerCase();
        }
        return Object.fromEntries(LOOK_VARS.map((k) => [k, vars[k]]));
    };
    return { hakuji: block(':root {'), inei: block(':root[data-look="inei"]'), terminal: block(':root[data-look="terminal"]') };
}

/// 色の計算の部分を、今の `gui/palettes.js` から取り出す。計算を書く場所を1か所にするためである。
function colorMath() {
    const src = fs.readFileSync(OUT, 'utf8');
    const at = src.indexOf('/* cian の色を、amber の 15 の変数に変換する。');
    if (at < 0) throw new Error('gui/palettes.js に色の計算の部分がありません');
    return src.slice(at);
}

function render(palettes, looks) {
    const row = (p) => '    { name: ' + JSON.stringify(p.name) + ', '
        + FIELDS.map((k) => k + ': ' + JSON.stringify(p[k])).join(', ') + ' },';
    const look = (k) => '    ' + k + ': { ' + LOOK_VARS.map((v) => JSON.stringify(v) + ': ' + JSON.stringify(looks[k][v])).join(', ') + ' },';
    return `// cian の配色のコピー（依頼 495）。配色の表は手で編集せず、\`node scripts/themes-test.js --write\` で作り直す。
// amber は cian のコードを参照しないため、表をコピーして持つ。詳しい説明: docs/source-notes.ja.md
'use strict';

/// 18 の配色。並び順は cian の \`:theme\` と同じ。
const CIAN_PALETTES = [
${palettes.map(row).join('\n')}
];

/// デスクトップ版の 3 つの外観（白磁・陰翳・端末譲り）。値は cian の \`index.html\` の変数と同じ。
const CIAN_LOOKS = {
${['hakuji', 'inei', 'terminal'].map(look).join('\n')}
};

${colorMath()}`;
}

/// iPhone 版の配色のコピーを作る。名前・画面に表示する名前・明るい配色か・15 の変数（変換済み）を持つ。
function renderSwift(js) {
    const names = ['hakuji', 'inei', 'terminal', ...js.CIAN_PALETTES.map((p) => p.name)];
    const rows = names.map((n) => {
        const got = js.amberVarsOf(n);
        const vars = Object.entries(got.vars).map(([k, v]) => '"' + k + '": "' + v + '"').join(', ');
        return '        Palette(name: "' + n + '", label: "' + (LABELS[n] || n) + '", light: ' + got.light + ', vars: [' + vars + ']),';
    });
    return `// cian の配色のコピー（依頼 499）。手で編集せず、\`node scripts/themes-test.js --write\` で作り直す。
// 色は、デスクトップ版の 15 の変数に変換した後の値で、並び順は cian と同じである。

/// 1つの配色。\`vars\` は画面（WKWebView）の CSS 変数にそのまま設定する。
struct Palette {
    let name: String
    let label: String
    let light: Bool
    let vars: [String: String]
}

enum Palettes {
    static let all: [Palette] = [
${rows.join('\n')}
    ]
    static func named(_ name: String) -> Palette? { all.first { $0.name == name } }
}
`;
}

let bad = 0;
const ok = (cond, what, extra) => {
    if (cond) { console.log('  ✓ ' + what); return; }
    bad += 1;
    console.log('  ✗ ' + what + (extra !== undefined ? '\n     ' + JSON.stringify(extra).slice(0, 300) : ''));
};

(function main() {
    if (!fs.existsSync(path.join(cian, 'crates/cian-core/src/theme.rs'))) {
        console.log('隣のフォルダに cian がありません。比較せずに終了します');
        process.exit(0);
    }
    const palettes = readPalettes();
    const looks = readLooks();
    if (process.argv.includes('--write')) {
        fs.writeFileSync(OUT, render(palettes, looks));
        delete require.cache[require.resolve(OUT)];
        fs.writeFileSync(OUT_SWIFT, renderSwift(require(OUT)));
        console.log('書きました: gui/palettes.js と ios/Cian/Palettes.swift（' + palettes.length + ' 配色・3 装い）');
        return;
    }
    console.log('cian と同じか（18 の配色と3つの装い）');
    ok(palettes.length === 18, 'cian の配色は 18', palettes.length);
    const mine = fs.readFileSync(OUT, 'utf8');
    ok(mine === render(palettes, looks), 'gui/palettes.js は cian のコピーのまま（違う場合は --write で作り直す）');
    const swift = fs.readFileSync(OUT_SWIFT, 'utf8');
    ok(swift === renderSwift(require(OUT)), 'ios/Cian/Palettes.swift は同じ元から作られたまま');
    // デスクトップ版がすべての配色を表示しているか。
    const renderer = screenSource();
    for (const p of palettes) ok(renderer.includes("'" + p.name + "'") || renderer.includes('CIAN_PALETTES'), 'デスクトップ版に ' + p.name + ' がある');
    for (const k of ['hakuji', 'inei', 'terminal']) ok(renderer.includes("'" + k + "'"), 'デスクトップ版に装い ' + k + ' がある');
    console.log(bad ? '\n' + bad + ' 件ちがいます' : '\ncian と同じです（18 配色・3 装い）');
    process.exit(bad ? 1 : 0);
})();
