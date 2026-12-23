#!/usr/bin/env node
/* 試験用のホームフォルダ（`AMBER_TEST_HOME`）を指定したとき、利用者のフォルダを1つも返さないかを確認する（依頼 717）。
 * 実行方法は `node scripts/home-test.js` である。詳しい説明: docs/source-notes.ja.md */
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

// `TEST_HOME` を決める処理と `testDirs` を、`main.js` から切り出す。
// `process` は試験用の値に差し替え、実際の環境変数の参照と、試験の終了（`process.exit`）を防ぐ。
const from = main.indexOf('const TEST_HOME = (() => {');
const to = main.indexOf("app.setPath('userData'");
if (from < 0 || to < 0 || to < from) {
    console.error('gui/main.js から、試験用のホームフォルダを決める処理を切り出せません。'
        + '`const TEST_HOME` から `app.setPath` までの並びが変わった可能性があります。');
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
    // 利用者のホームフォルダの下にある、決まったフォルダを1つも返さないことを確認する。
    const real = require('os').homedir();
    const places = ['Library/Application Support', 'Documents', 'Downloads', 'Desktop']
        .map((d) => path.join(real, d));
    const leaked = Object.values(dirs).filter((d) => places.some((p) => d === p || d.startsWith(p + path.sep)));
    ok(leaked.length === 0, '実際のフォルダを1つも返さない', leaked);
    // フォルダの構成が、crmaine（`CRMAINE_RECORD_HOME`）と同じことを確認する。
    // 同じホームフォルダを渡したとき、crmaine の中の amber と単体の amber が、同じ amber.json を参照するためである。
    ok(dirs.appData === path.join(home, 'appData') && dirs.documents === path.join(home, 'Documents')
        && dirs.downloads === path.join(home, 'Downloads') && dirs.desktop === path.join(home, 'Desktop'),
        '構成は crmaine と同じ（appData・Documents・Downloads・Desktop）', dirs);

    // 前後の空白は除き、連続する区切りは1つにまとめる。パスに `//` が混ざると、
    // 文字列で比較する処理で、同じパスだと判定できないためである（`walk.sh` のコメント）。
    const t = load({ AMBER_TEST_HOME: '  /tmp/試験の家/  ' }).TEST_HOME;
    ok(t === '/tmp/試験の家/' || t === '/tmp/試験の家', '前後の空白を除く', t);
    const twice = load({ AMBER_TEST_HOME: '/tmp//試験の家' }).TEST_HOME;
    ok(twice === '/tmp/試験の家', '連続する区切りは1つにまとめる', twice);
}

console.log('渡さないときは、これまでと同じ動作になるか');
{
    ok(load({}).TEST_HOME === '', '何も渡さなければ空（OS に問い合わせる）');
    ok(load({ AMBER_TEST_HOME: '   ' }).TEST_HOME === '', '空白だけの場合も空');
}

console.log('指定を誤ったとき、実際のホームフォルダで実行しないか');
{
    // 相対パスが指定された場合は起動しない。
    // 利用者のホームフォルダで起動すると、利用者の設定を書き換えるためである。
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
}

/// `clouds` と `cloudName` を main.js から切り出し、すべてのフォルダがある模擬の環境で実行して、返す場所を並べる。
function cloudDirs(testHome, platform) {
    const cut = (head) => {
        const at = main.indexOf(head);
        if (at < 0) { console.error('gui/main.js から切り出せません: ' + head); process.exit(2); }
        return main.slice(at, main.indexOf('\n}\n', at) + 3);
    };
    const env = { OneDrive: 'C:\\実際\\OneDrive', OneDriveConsumer: 'C:\\実際\\OneDrive', OneDriveCommercial: 'C:\\実際\\会社' };
    const fakeFs = {
        statSync: () => ({ isDirectory: () => true }),
        realpathSync: (d) => d,
        readdirSync: () => ['GoogleDrive-a@example.com'],
    };
    // eslint-disable-next-line no-new-func
    return new Function('process', 'fs', 'os', 'path', 'TEST_HOME',
        cut('function clouds()') + cut('function cloudName(raw)') + '\nreturn clouds;')(
        { env, platform }, fakeFs, { homedir: () => '/実際の家' }, path.posix, testHome)().map((c) => c.dir);
}

console.log('クラウドのフォルダを、試験用のホームフォルダの下だけで探すか');
for (const platform of ['darwin', 'win32']) {
    const home = '/tmp/試験の家';
    const dirs = cloudDirs(home, platform);
    ok(dirs.length > 0 && dirs.every((d) => d.startsWith(home + '/')), platform + ': 試験用のホームフォルダの外を返さない', dirs);
    // 試験用のホームフォルダを指定しない場合は、実際の場所を返す。模擬の環境が動作していることの確認も兼ねる。
    const real = cloudDirs('', platform);
    ok(real.includes('/実際の家/Dropbox'), platform + ': 指定が無ければ、実際のホームフォルダの下を返す', real);
    if (platform !== 'win32') continue;
    ok(['C:\\実際\\OneDrive', 'C:\\実際\\会社', 'G:\\My Drive'].every((d) => real.includes(d)),
        platform + ': 指定が無ければ、環境変数とドライブ名の場所も返す', real);
}

console.log('試験のスクリプトが、実際の amber.json をコピーしたり削除したりしないか');
for (const f of ['scripts/walk.sh', 'scripts/first-run.sh']) {
    const src = read(f);
    // Electron を起動する行に、試験用のホームフォルダの指定があることを確認する。
    // 名前だけを探すと、コメントに一致して、起動する行に指定が無くても成功する。
    ok(/HOME="\$home" AMBER_TEST_HOME="\$home"/.test(src), f + ' は試験用のホームフォルダを渡す');
    // Electron を起動する行に、`--use-mock-keychain` があることを確認する（依頼 760）。
    // 指定が無いと、空のホームフォルダでキーチェーンを探し、利用者の画面に確認を表示して止まるためである。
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
