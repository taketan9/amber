#!/usr/bin/env node
/* 試験用のホームフォルダ（`AMBER_TEST_HOME`）を指定したとき、利用者の実際のフォルダを
 * 1つも返さないかを確認する（依頼 717）。
 *
 *     node scripts/home-test.js
 *
 * macOS の Electron は、`$HOME` を変更しても `appData` と `documents` の場所を
 * 変更しない。そのため、この指定が無いと、試験と画面の撮影が**利用者の実際の
 * `amber.json` を読み書きする**。たとえば crmaine の撮影では、撮影した画面に
 * 利用者のノート一覧が表示され、カレンダーの表示の設定が書き換わる。
 *
 * この試験は Electron を起動せずに確認する。実際のアプリで同じことを確認するのは、
 * 総ざらいの最初の項目（`walk.mjs` で、試験用のホームフォルダが実際のフォルダを
 * 返さないことを確認する項目）と、`walk.sh` の最後に実際の設定が変わっていないことを
 * 確認する処理である。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const main = read('gui/main.js');

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

// 試験用のホームフォルダを決める処理を切り出す
//
// `TEST_HOME` を決める処理と `testDirs` を、`main.js` からそのまま取得する。
// コピーを試験すると、コピーと `main.js` の内容がずれても検出できないため。`process` は
// 試験用の値に差し替えて渡す。実際の環境変数を読ませないためと、
// `process.exit` の呼び出しを受け止めるため。
const from = main.indexOf('const TEST_HOME = (() => {');
const to = main.indexOf('// **名前を先に決める。**');
if (from < 0 || to < 0 || to < from) {
    console.error('gui/main.js から、試験用のホームフォルダを決める処理を切り出せません。'
        + '`const TEST_HOME` から「名前を先に決める」までの並びが変わった可能性があります。');
    process.exit(2);
}
const body = main.slice(from, to);
const load = (env) => {
    const fake = {
        env,
        exit: (code) => { throw new Error('起動しない（' + code + '）'); },
    };
    const quiet = { error: () => {} };
    // eslint-disable-next-line no-new-func
    return new Function('process', 'path', 'console',
        body + '\nreturn { TEST_HOME, testDirs };')(fake, path, quiet);
};

console.log('試験用のホームフォルダを渡したとき、実際のフォルダを1つも返さないか');
{
    const home = '/tmp/試験の家';
    const { TEST_HOME, testDirs } = load({ AMBER_TEST_HOME: home });
    ok(TEST_HOME === home, '渡したホームフォルダをそのまま使う', TEST_HOME);
    const dirs = testDirs(TEST_HOME);
    ok(['appData', 'documents', 'downloads', 'desktop'].every((k) => k in dirs),
        '設定の保存先・ドキュメント・ダウンロード・デスクトップの4つを返す', Object.keys(dirs));
    const outside = Object.values(dirs).filter((d) => !d.startsWith(home + path.sep));
    ok(outside.length === 0, 'すべて試験用のホームフォルダの下にある', outside);
    // **実際のフォルダを1つも返さないことを確認する。** 対象は利用者のホームフォルダの下の決まったフォルダ。
    const real = require('os').homedir();
    const places = ['Library/Application Support', 'Documents', 'Downloads', 'Desktop']
        .map((d) => path.join(real, d));
    const leaked = Object.values(dirs).filter((d) => places.some((p) => d === p || d.startsWith(p + path.sep)));
    ok(leaked.length === 0, '実際のフォルダを1つも返さない', leaked);
    // **フォルダの構成は crmaine（`CRMAINE_RECORD_HOME`）と同じにする。** 同じ
    // ホームフォルダを渡すと、crmaine の中の amber と単体の amber が同じ試験用の
    // amber.json を参照するため。
    ok(dirs.appData === path.join(home, 'appData') && dirs.documents === path.join(home, 'Documents')
        && dirs.downloads === path.join(home, 'Downloads') && dirs.desktop === path.join(home, 'Desktop'),
        '構成は crmaine と同じ（appData・Documents・Downloads・Desktop）', dirs);

    // 前後の空白は除く。末尾の区切りもまとめる。パスに `//` が混ざると、パスを
    // 文字列で比較する処理で、同じパスだと判定できなくなるため（`walk.sh` のコメント）。
    const t = load({ AMBER_TEST_HOME: '  /tmp/試験の家/  ' }).TEST_HOME;
    ok(t === '/tmp/試験の家/' || t === '/tmp/試験の家', '前後の空白を除く', t);
}

console.log('渡さないときは、これまでと同じ動作になるか');
{
    ok(load({}).TEST_HOME === '', '何も渡さなければ空（OS に問い合わせる）');
    ok(load({ AMBER_TEST_HOME: '   ' }).TEST_HOME === '', '空白だけの場合も空');
}

console.log('指定を誤ったとき、実際のホームフォルダで実行しないか');
{
    // **相対パスが指定された場合は起動しない。** 通知せずに実際のホームフォルダで
    // 実行すると、利用者の設定を書き換えるため。
    let stopped = '';
    try { load({ AMBER_TEST_HOME: 'tmp/試験の家' }); } catch (e) { stopped = e.message; }
    ok(stopped.startsWith('起動しない'), '相対パスなら起動しない', stopped);
}

console.log('4か所とも、試験用のホームフォルダを参照しているか');
{
    ok(/app\.setPath\('userData', path\.join\(TEST_HOME \? testDirs\(TEST_HOME\)\.appData : app\.getPath\('appData'\), 'amber'\)\)/.test(main),
        '設定の保存先（userData）');
    const kd = main.slice(main.indexOf("ipcMain.handle('amber:knownDirs'"));
    const kdBody = kd.slice(0, kd.indexOf('});'));
    ok(/const get = TEST_HOME\s*\?\s*\(k\) => testDirs\(TEST_HOME\)\[k\]/.test(kdBody),
        'ドキュメント・ダウンロード・デスクトップ（knownDirs）', kdBody.slice(0, 200));
    const fr = main.slice(main.indexOf('function firstRoot()'));
    ok(/const docs = TEST_HOME \? testDirs\(TEST_HOME\)\.documents : /.test(fr.slice(0, fr.indexOf('\n}'))),
        '初めて開いたときの保存ディレクトリ（firstRoot）。これが無いと実際の ~/Documents/cian が開く');
    const cl = main.slice(main.indexOf('function clouds()'));
    const clBody = cl.slice(0, cl.indexOf('\n}'));
    ok(/const home = TEST_HOME \|\| os\.homedir\(\);/.test(clBody), 'クラウドのフォルダ（clouds）');
    // Windows でホームフォルダの外を指す3つ（環境変数・ドライブ名）は、試験用のホームフォルダでは参照しない。
    const guarded = clBody.slice(clBody.indexOf('if (!TEST_HOME) {'));
    ok(/if \(!TEST_HOME\) \{[\s\S]*process\.env\.OneDrive[\s\S]*OneDriveCommercial[\s\S]*G:/.test(guarded),
        'Windows の OneDrive・ドライブ名は、試験用のホームフォルダでは参照しない');
}

console.log('試験のスクリプトが、実際の amber.json をコピーしたり削除したりしないか');
for (const f of ['scripts/walk.sh', 'scripts/first-run.sh']) {
    const src = read(f);
    // **Electron を起動する行の上で確認する。** コメントにも同じ名前が書いてあるため、
    // ファイル全体で探すと、起動する行から外してもコメントに一致して成功してしまう。
    ok(/HOME="\$home" AMBER_TEST_HOME="\$home"/.test(src), f + ' は試験用のホームフォルダを渡す');
    // **試験用のホームフォルダで起動する Electron には、起動オプション
    // `--use-mock-keychain` を付ける。** 空のホームフォルダで起動した Electron は
    // キーチェーンへ問い合わせ、利用者の画面に「キーチェーンが見つかりません」と
    // 表示して止まるため。
    // 起動する Electron は選択できる（`walk.sh` の `${=AMBER_ELECTRON:-npx electron}`・依頼 760）。
    // どちらで起動する場合も、同じ行にこの起動オプションが付いていることを確認する。
    ok(/(npx electron|\$\{=AMBER_ELECTRON:-npx electron\}) [^\n]*--use-mock-keychain/.test(src), f + ' はキーチェーンの代わりを使う（--use-mock-keychain）');
    // 実際の amber.json をコピーし、終了後に書き戻す方法は使わない（first-run.sh は削除もしていた）。
    ok(!/amber\.json\.mine/.test(src), f + ' は実際の amber.json をコピーしない');
    ok(!/rm -f "\$mine"/.test(src), f + ' は実際の amber.json を削除しない');
    ok(!/cp [^\n]*"\$mine"\s*$/m.test(src), f + ' は実際の amber.json に書き戻さない');
    // 終了時の処理（quit）の中で、実際の設定を比較する関数を呼び出しているかを確認する。
    ok(/source "\$here\/own-settings\.sh"/.test(src) && /\nquit\(\) \{[^}]*\n  check_mine\n\}/.test(src)
        && /\ntrap quit EXIT/.test(src) && /\nbefore="\$\(print_mine\)"/.test(src),
        f + ' は終了時に実際の設定を比較する');
}

// 比較する関数を、一時的なホームフォルダで実行して確認する。Windows では sh が無い場合があるため省略する。
if (process.platform !== 'win32') {
    const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'amber-own-'));
    const mine = path.join(home, 'Library', 'Application Support', 'amber', 'amber.json');
    fs.mkdirSync(path.dirname(mine), { recursive: true });
    fs.writeFileSync(mine, '{}');
    const run = (between) => require('child_process').spawnSync('bash', ['-c',
        `. scripts/own-settings.sh; before="$(print_mine)"; ${between}; check_mine`],
        { cwd: root, env: { ...process.env, HOME: home }, encoding: 'utf8' }).status;
    ok(run(':') === 0, '設定が変わっていなければ、比較の関数は成功する');
    ok(run('echo "{ }" > "$mine"') === 3, '設定が変わっていれば、比較の関数は終了コード 3 で終わる');
    fs.rmSync(home, { recursive: true });
}

console.log(bad ? '\n' + bad + ' 件が失敗しました' : '\nすべて成功しました');
process.exit(bad ? 1 : 0);
