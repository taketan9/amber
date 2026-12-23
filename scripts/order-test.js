#!/usr/bin/env node
/* 一覧の並び順が、ボタンを押下するたびに順に切り替わるかを確認する試験（依頼 643）。
 * 実行: node scripts/order-test.js（詳しい説明: docs/source-notes.ja.md） */
'use strict';
const { screenSource } = require('./gui-source');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
let bad = 0;
const ok = (cond, what) => {
    if (cond) return;
    bad++;
    console.error('  ✗ ' + what);
};

/// デスクトップ版の `ORDERS` を、画面のソースから切り出して返す。
function ordersFromRenderer() {
    const src = screenSource();
    const a = src.indexOf('const ORDERS = [');
    const b = src.indexOf('];', a);
    if (a < 0 || b < 0) throw new Error('gui/screen/ から ORDERS を切り出せません');
    // eslint-disable-next-line no-new-func
    return new Function(src.slice(a, b + 2) + '\nreturn ORDERS;')();
}

const ORDERS = ordersFromRenderer();

console.log('並び順が、押下するたびに順に切り替わるか');

// 1. 6つある。3つの基準 × 2つの向き。
ok(ORDERS.length === 6, `6 とおりのはずが ${ORDERS.length} とおり`);
for (const key of ['updated', 'created', 'title']) {
    const mine = ORDERS.filter(([k]) => k === key);
    ok(mine.length === 2, `${key} が 2 とおりではない（${mine.length}）`);
    ok(mine.some(([, a]) => a === true) && mine.some(([, a]) => a === false),
        `${key} に昇順と降順が揃っていない`);
}

// 2. 同じ並び順が2回出てこない。2回出てくると、押下しても表示されない並び順ができるためである。
const seen = new Set(ORDERS.map(([k, a]) => k + ':' + a));
ok(seen.size === ORDERS.length, '同じ並び順が2回出てきます');

// 3. 押下し続ければ元に戻る。6回で一周し、途中では戻らない。
{
    let at = 0;
    const path0 = [];
    for (let i = 0; i < ORDERS.length; i++) {
        path0.push(ORDERS[at][2]);
        at = (at + 1) % ORDERS.length;
    }
    ok(at === 0, '6回押下しても元に戻りません');
    ok(new Set(path0).size === ORDERS.length, '一周のあいだに同じラベルが2回表示されます');
}

// 4. ラベルに向きを表示する。矢印の無いラベルでは、押下した人に向きが伝わらないためである。
for (const [key, asc, label] of ORDERS) {
    ok(/[↑↓]/.test(label), `「${label}」に向きの矢印がありません`);
    // 上に来るのが小さいほうなら ↑、大きいほうなら ↓。初期設定の向きは、タイトル順だけがほかと逆になる。
    // タイトルはあいうえお順（昇順）が、日付は新しい順（降順）が一般的なためである。
    ok(label.includes(asc ? '↑' : '↓'), `「${label}」の矢印が向きと合っていません`);
}

// 5. 初期設定は更新順の新しい順とする（いちばん上に、最後に編集したノートを表示する）。
ok(ORDERS[0][0] === 'updated' && ORDERS[0][1] === false,
    `最初の並びが「更新順 ↓」ではありません（${ORDERS[0][2]}）`);

// 6. iPhone 版にも同じ6つが、同じ順で並んでいる。
{
    const swift = fs.readFileSync(path.join(root, 'ios', 'Cian', 'NotesStore.swift'), 'utf8');
    const m = /enum Order: String, CaseIterable, Identifiable \{\s*\n\s*case ([^\n]+)/.exec(swift);
    ok(!!m, 'NotesStore.swift から Order の並びを読めません');
    if (m) {
        const cases = m[1].split(',').map((s) => s.trim());
        ok(cases.length === ORDERS.length,
            `iPhone は ${cases.length} とおり、デスクトップ版は ${ORDERS.length} とおり`);
        // 名前の付け方は言語ごとに違ってよいが、基準の並ぶ順は同じにする。
        // 違うと、同じ回数だけ押下したときの並び順が、端末によって変わるためである。
        const mine = ORDERS.map(([k, a]) => (k === 'title' ? (a ? 'titleAsc' : 'titleDesc')
            : (a ? k + 'Asc' : k)));
        ok(JSON.stringify(cases) === JSON.stringify(mine),
            `iPhone の並ぶ順が違います\n      iPhone: ${cases.join(' → ')}\n      デスクトップ版: ${mine.join(' → ')}`);
    }
}

if (bad) {
    console.error(`\n${bad} 件ちがいます`);
    process.exit(1);
}
console.log(`ぜんぶ通りました（${ORDERS.length} とおり・押下し続ければ元に戻ります）`);
