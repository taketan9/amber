#!/usr/bin/env node
// 色を選択する8色の表が、core・iPhone 版・デスクトップ版の3か所で同じかを確認する試験（依頼 711）。
// 実行方法は `node scripts/colors-test.js` である。詳しい説明: docs/source-notes.ja.md
'use strict';

const { screenSource } = require('./gui-source');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let bad = 0;
function no(why) {
    console.error('✗ ' + why);
    bad += 1;
}

/// core の表（`crates/amber-core/src/caltint.rs` の `COLORS`）。
function fromCore() {
    const src = read('crates/amber-core/src/caltint.rs');
    const block = src.match(/pub const COLORS: \[\(&str, &str\); (\d+)\] = \[([\s\S]*?)\n\];/);
    if (!block) { no('core の8色の表が見つかりません（caltint.rs の COLORS）'); return null; }
    const said = Number(block[1]);
    const out = [...block[2].matchAll(/\("(#[0-9a-f]{6})",\s*"([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
    // 宣言した色の数と、並んでいる色の数が一致しているかを確認する。
    if (out.length !== said) no(`core は ${said} 色と言っているのに、${out.length} 色しか並んでいません`);
    return out;
}

/// iPhone の表（`ios/Cian/CalPrefs.swift` の `colors`）。
function fromPhone() {
    const src = read('ios/Cian/CalPrefs.swift');
    const block = src.match(/static let colors: \[\(hex: String, name: String\)\] = \[([\s\S]*?)\n    \]/);
    if (!block) { no('iPhone の8色の表が見つかりません（CalPrefs.swift の colors）'); return null; }
    return [...block[1].matchAll(/\("(#[0-9a-f]{6})",\s*"([^"]+)"\)/g)].map((m) => [m[1], m[2]]);
}

/// デスクトップ版の表（`gui/screen/calendar.js` の `CAL_COLORS`）。
function fromWindow() {
    const src = screenSource();
    const block = src.match(/const CAL_COLORS = \[([\s\S]*?)\n\];/);
    if (!block) { no('デスクトップ版の8色の表が見つかりません（gui/screen/calendar.js の CAL_COLORS）'); return null; }
    return [...block[1].matchAll(/\['(#[0-9a-f]{6})',\s*'([^']+)'\]/g)].map((m) => [m[1], m[2]]);
}

const core = fromCore();
const phone = fromPhone();
const win = fromWindow();

if (core && core.length === 0) no('core の表が空です');

// 色の並び順も確認する。色を選択するメニューと丸のボタンは、表の順に色を並べる。
// 順が違うと、同じ位置の色が端末によって異なる。
for (const [who, got] of [['iPhone', phone], ['デスクトップ版', win]]) {
    if (!core || !got) continue;
    if (got.length !== core.length) {
        no(`${who} は ${got.length} 色、core は ${core.length} 色で、数が違います`);
        continue;
    }
    for (let i = 0; i < core.length; i += 1) {
        if (got[i][0] !== core[i][0] || got[i][1] !== core[i][1]) {
            no(`${who} の ${i + 1} 番目が違います: ${got[i][0]} ${got[i][1]}`
               + `（core は ${core[i][0]} ${core[i][1]}）`);
        }
    }
}

// タグに自動で割り当てる5色（`LANE_COLORS`・`laneColors`）も、両方で同じ順かを確認する（依頼 748・T-004）。
// 順が違うと、同じタグが端末によって違う色になる。5色が8色の表にあることも確認する。
const lane = (src, re) => { const m = src.match(re); return m ? [...m[1].matchAll(/'(#[0-9a-f]{6})'|"(#[0-9a-f]{6})"/g)].map((x) => x[1] || x[2]) : null; };
const laneWin = lane(screenSource(), /const LANE_COLORS = \[([^\]]*)\]/);
const lanePhone = lane(read('ios/Cian/CalPrefs.swift'), /static let laneColors = \[([^\]]*)\]/);
if (!laneWin) no('デスクトップ版のタグの色の表が見つかりません（gui/screen/calendar.js の LANE_COLORS）');
if (!lanePhone) no('iPhone のタグの色の表が見つかりません（CalPrefs.swift の laneColors）');
if (laneWin && lanePhone && laneWin.join() !== lanePhone.join()) {
    no(`タグに割り当てる色の順が違います: デスクトップ版 ${laneWin.join(' ')} ／ iPhone ${lanePhone.join(' ')}`);
}
for (const h of laneWin || []) if (core && !core.some(([c]) => c === h)) no(`タグの色 ${h} が8色の表にありません`);

if (bad) {
    console.error('');
    console.error('8色の表が食い違っています。**core に合わせてください**'
                  + '（色を決めるのは core の役割です）。');
    process.exit(1);
}

console.log(`8色の表は3か所でそろっています（${core.length} 色・core / iPhone / デスクトップ版）`);
