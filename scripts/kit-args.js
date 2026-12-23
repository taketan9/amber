'use strict';
// 会社へ持ち込む一式を作成するスクリプト（dev-kit.js・src-zip.js）が共用する、引数の読み取りと中止の処理。

/// `--name 値` の値を返す。値が無い場合は true、引数が無い場合は fallback を返す。
function arg(name, fallback = null) {
    const i = process.argv.indexOf('--' + name);
    if (i < 0) return fallback;
    const v = process.argv[i + 1];
    return !v || v.startsWith('--') ? true : v;
}

/// 理由を表示して、失敗として終了する。
function die(why) {
    console.error(why);
    process.exit(1);
}

module.exports = { arg, die };
