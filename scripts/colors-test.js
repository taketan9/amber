#!/usr/bin/env node
// **8色の表が、3か所でそろっているかを確認する試験**（依頼 711）。
//
//     node scripts/colors-test.js
//
// 色を決めるのは core（`caltint`）で、`#色:カーマイン` の「カーマイン」を
// `#c0392b` に変換するのは core の役割。ただし **iPhone 版とデスクトップ版も同じ表を
// 持っている。** 色を選択する丸のボタンを並べるために必要なためで、それは画面の役割。
//
// **3つの表が食い違うと、利用者に知らせずに誤った色になる。** 画面に「カーマイン」と表示して選択させ、
// core が別の色を返すと、選択した色と表示される色が違う。しかも**一方の端末だけ**
// ずれるため、気づくのは「iPhone と Mac で色が違う」と言われたときになる。
//
// これは `packaging/amber.py`（アイコンの葉の形を2か所で一致させる）と同じ形の検査。
// 同じ表を複数の場所に持たせないのが基本方針だが、8色の表は画面が丸のボタンを描くのに必要なため、
// **持たせたうえで、ずれたら試験を失敗させる。**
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
    // **宣言した数と、並んでいる数が一致しているかを確認する。** 一致を確認しないと、
    // 書いたつもりの色が1つ抜けていても気づけないため。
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

// **並び順まで確認する。** 色を選択するメニューと丸のボタンは、この表の順に色を並べる。
// 順が違うと、同じ位置の色が端末によって変わるため。
// 自動で割り当てる5色（`LANE_COLORS`）は別の表で、下で確認する。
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

// **タグに自動で割り当てる5色も、2か所でそろっているかを確認する**（依頼 748・試験の不備 T-004）。
// デスクトップ版の `LANE_COLORS` と iPhone 版の `laneColors` の順が違うと、同じタグが
// 端末によって違う色になるため。どれも8色の中の色であることも確認する。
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
