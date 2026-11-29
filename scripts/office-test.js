#!/usr/bin/env node
/* 会社向けのビルドから、外部のネットワークに接続する機能が消えているかを確認する試験（依頼 602）。
 *
 *     node scripts/office-test.js
 *
 * 本人の言葉:「会社でビルドする際には、『同期』に関する
 * 機能や表示はすべてクローズにしたい」「Google カレンダーなども同様
 * 会社の環境では見えなくて良い」「Asset にアップしてもらう資材には
 * 見えないまたは機能を削ぎ落としたものにしてほしい」。
 *
 * **メニューから消えたことの確認だけでは足りない。** amber には ⌘⇧P のコマンドパレットがあり、
 * 利用者は命令を名前で検索できる。メニューだけから外すと、コマンドパレットで入力すれば表示されるため、
 * 命令を外す判定は1か所（`canRun`）にまとめ、**メニューとコマンドパレットの両方がその判定を通る**ことを確認する。
 *
 * **残す機能も確認する。** カレンダーの画面とチームの CSV は、会社で使うための機能のため。
 * チームの CSV は会社の Outlook が書き出したファイルを読むだけで、外部へは何も送信しない。
 * 一緒に消すと、会社でいちばん必要な機能が消えるため。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.join(__dirname, '..', 'gui', 'renderer.js'), 'utf8');

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

/** どの名前を参照しても `undefined` を返すオブジェクト。`run: cmdSync` のような、
 *  この試験では呼び出さない参照でエラーにしないため。 */
const anything = new Proxy({}, { has: () => true, get: () => undefined });

function cutOut(head, tail) {
    const from = src.indexOf(head);
    const to = src.indexOf(tail, from);
    if (from < 0 || to < 0) {
        console.error('gui/renderer.js から切り出せません: ' + head);
        process.exit(2);
    }
    return src.slice(from, to + tail.length);
}

const cmdsSrc = cutOut('const CMDS = [', '\n];');
const canRunSrc = cutOut('const canRun = (c) =>', ';');

/** `OFFICE` を差し替えて、その版で実行できる命令の一覧を取得する。 */
function commands(office) {
    // eslint-disable-next-line no-eval
    return (0, eval)('(function (box) { with (box) {\n'
        + 'const OFFICE = ' + (office ? 'true' : 'false') + ';\n'
        // **すべての命令が表示される状態から始める。** ノートを開いていない・グループに
        // 入っていない状態では、会社向けでなくても表示されない命令がある。
        // その命令を「会社向けで外した」と数えると、検査が誤りを検出しないため。
        + 'const state = { open: { path: \'x\' } };\n'
        + 'const groupCal = { id: \'g\' };\n'
        + cmdsSrc + '\n' + canRunSrc + '\n'
        + 'return CMDS.filter(canRun).map((c) => c.id);\n'
        + '} })')(anything);
}

console.log('会社向けのビルドでは、外部へ送信する命令が表示されない');
{
    const full = commands(false);
    const office = commands(true);
    // **外部へ送信する命令**は、Google Drive の同期・iCal の購読（つまりカレンダーの
    // 同期）・グループでの共有の3種類。
    for (const id of ['sync', 'sub', 'unsub', 'toshare', 'groupdrop']) {
        ok(full.includes(id), '通常のビルドには「' + id + '」がある', full);
        ok(!office.includes(id), '会社向けのビルドに「' + id + '」は無い', office);
    }
    // **残す命令**は、カレンダーの画面・チームの CSV（会社の Outlook のための機能で、
    // ファイルを読むだけで外部へは何も送信しない）・通常の操作の命令。
    for (const id of ['cal', 'calset', 'team', 'teamoff', 'places', 'new', 'refresh']) {
        ok(office.includes(id), '会社向けのビルドにも「' + id + '」は残る', office);
    }
    // 外すのは、外すと決めた命令だけ。
    const gone = full.filter((id) => !office.includes(id));
    ok(gone.length === 5, '外した命令は5つだけ', gone);
}

console.log('会社向けのビルドの、ようこそ画面（依頼 654）');
{
    // **renderer.js の実際の分岐を確認する。** 「OFFICE と書いてある」ことだけを確認する検査は、
    // コメントの中の文字に一致して、分岐が無くても成功するため。
    //
    // 会社向けのビルドでは、**ようこそ画面を表示しない**（本人が決めた）。
    // ようこそ画面の3つの特長のうち2つが共有の説明で、依頼 602 で共有を外した会社向けのビルドでは事実と異なるため。
    const m = /if \(OFFICE\) \{\s*\n\s*window\.amber\.remember\(\{ greeted: true \}\);\s*\n\s*await officeFirstPlace\(\);\s*\n\s*return 'place';/.exec(src);
    ok(!!m, '会社向けのビルドでは、ようこそ画面を表示せずに保存場所を確認する');
    // **保存場所を確認する画面には、「このまま使う」を用意する。**
    // 「保存ディレクトリ」の画面（追加・名前の変更・削除の画面）には、
    // 今の保存場所のまま進む「これでよい」に当たるボタンが無いため。
    const ask = cutOut('async function officeFirstPlace()', '\n}');
    ok(/このまま使う/.test(ask), '「このまま使う」がある');
    ok(/placeMove\(p\)/.test(ask), '別のフォルダを選択した場合は、追加ではなく置き換える');
    ok(!/cmdPlaces/.test(ask), '保存ディレクトリを追加する画面は表示しない');
    // **ようこそ画面の関数には、会社向けの分岐を書かない。** 2か所で判定すると、
    // 片方だけを直したときに動作が食い違うため。
    const cut = cutOut('function showHello()', '\n}');
    ok(!/OFFICE/.test(cut), 'ようこそ画面の関数は、版を確認しない');
}

console.log('会社向けのビルドの、はじめの案内（依頼 656）');
{
    // ここも **renderer.js の実際の分岐を実行する。** 「3つ目が外れる」という判定を検査の側にも書くと、
    // 画面の側だけを直したときに、検査が誤りを検出しないため。
    const tourSrc = cutOut('const TOUR = [', '\n];');
    const m = /TOUR\.filter\(\(r\) => [^)]*\)\)/.exec(src);
    if (!m) { console.error('gui/renderer.js から案内を絞り込む処理を切り出せません'); process.exit(2); }
    const run = (office) => (0, eval)('(function () {\n'
        + 'const OFFICE = ' + (office ? 'true' : 'false') + ';\n'
        + tourSrc + '\nreturn ' + m[0] + ';\n})')();

    const full = run(false).map((r) => r.say);
    const office = run(true).map((r) => r.say);
    ok(full.length === 5, '通常のビルドは案内が5つ', full.length);
    ok(office.length === 4, '会社向けのビルドは案内が4つ', office.length);
    // **共有の案内だけを外す。** 予定表は会社で使う機能のため残す
    // （上の「残す命令」と同じ考え方）。
    ok(full.some((t) => t.includes('共有に便利です')), '通常のビルドは共有を案内する', full);
    ok(!office.some((t) => t.includes('共有に便利です')), '会社向けのビルドは共有を案内しない', office);
    ok(office.some((t) => t.includes('予定表はここから')), '会社向けのビルドにも予定表は残る', office);
    ok(office.some((t) => t.includes('ここから押すだけ')), '会社向けのビルドにも書く機能の案内は残る', office);
}

console.log('会社向けのビルドの、初回の同期の確認画面（依頼 655）');
{
    // **renderer.js の実際の判定を実行する。** 「OFFICE と書いてある」ことだけを確認する検査は、
    // コメントの中の文字に一致して、判定が無くても成功するため。
    const m = /if \(!place[^\n]*OFFICE\) return false;/.exec(src);
    if (!m) { console.error('gui/renderer.js から初回の同期の確認画面（firstSyncSheet）の判定を切り出せません'); process.exit(2); }
    const run = (office, places) => (0, eval)(
        '(function (place, state, OFFICE) {\n' + m[0] + '\nreturn "出す";\n})'
    )(places[0], { places }, office);
    const one = [{ dir: '/x' }];
    ok(run(false, one) === '出す', '通常のビルドでは、保存ディレクトリが1つなら表示する');
    // 会社向けのビルドには Drive も共有も無いため、サインインする先が無い。
    ok(run(true, one) === false, '会社向けのビルドでは表示しない');
    // 初回のための画面のため、2つ目の保存ディレクトリを追加した利用者には表示しない。
    ok(run(false, [{ dir: '/x' }, { dir: '/y' }]) === false, '保存ディレクトリが2つ以上なら表示しない');
    ok(run(false, []) === false, '保存ディレクトリが無ければ表示しない');
}

console.log('会社向けのビルドは、描画に GPU を使わない');
{
    const main = fs.readFileSync(path.join(__dirname, '..', 'gui', 'main.js'), 'utf8');
    const at = main.indexOf("if (edition() === 'office') app.disableHardwareAcceleration();");
    ok(at >= 0, '会社向けのときだけ、GPU を使わない設定をする');
    // **呼び出す位置を確認する。** `whenReady` のあとで呼び出すと効かないため。
    // 文字があることだけを確認する検査では、呼び出す位置を動かしたときに、効かなくなったことを検出できない。
    const ready = main.indexOf('app.whenReady().then(() => {');
    ok(at >= 0 && ready >= 0 && at < ready, 'GPU を使わない設定は、起動の完了より前に行う');
}

console.log('版のラベルの読み方');
{
    // `main.js` は、同じフォルダの `edition.json` を読む。**環境変数を優先する**
    // （開発の端末で両方の版を見比べるため）。
    const main = fs.readFileSync(path.join(__dirname, '..', 'gui', 'main.js'), 'utf8');
    // **`main.js` の実際の `edition()` を実行する。** 文字があることだけを確認する検査は、
    // コメントの中の `AMBER_EDITION` に一致して、処理が無くても成功するため。
    const cut = main.indexOf('function edition()');
    const end = main.indexOf('\n}', cut) + 2;
    if (cut < 0 || end < 2) { console.error('gui/main.js から edition を切り出せません'); process.exit(2); }
    const editionWith = (env,札) => (0, eval)(
        '(function (process, fs, path, __dirname) {\n' + main.slice(cut, end) + '\nreturn edition;\n})'
    )({ env }, { readFileSync: () => { if (札 === null) throw new Error('ありません'); return 札; } },
      { join: (...a) => a.join('/') }, '/どこか')();

    ok(editionWith({}, null) === 'full', 'edition.json が無ければ、通常のビルド');
    ok(editionWith({}, '{"edition":"office"}') === 'office', '隣の edition.json を読む');
    ok(editionWith({ AMBER_EDITION: 'office' }, null) === 'office', '環境変数で上書きできる');
    // **環境変数を edition.json より優先する。** 開発の端末で、会社向けの表示を確認するため。
    ok(editionWith({ AMBER_EDITION: 'full' }, '{"edition":"office"}') === 'full',
        'edition.json より環境変数を優先する');
    ok(editionWith({}, 'こわれている') === 'full', 'edition.json が壊れていても例外にならない');
    ok(/ipcMain\.handle\('amber:edition'/.test(main), '画面の側（renderer）から版を問い合わせられる');
    const pre = fs.readFileSync(path.join(__dirname, '..', 'gui', 'preload.js'), 'utf8');
    ok(/amber:edition/.test(pre), 'preload.js からも問い合わせられる');
    // **ビルドするスクリプトが edition.json を書く。** 書かない場合、配布物は通常の版になるため。
    const pack = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'pack.js'), 'utf8');
    ok(/edition\.json/.test(pack), 'ビルドするスクリプトが edition.json を置く');
    ok(/'amber-win-x64' \+ \(edition === 'full' \? '' : '-' \+ edition\)/.test(pack),
        '会社向けのビルドは、名前で見分けられる');
}

console.log(bad ? '\n' + bad + ' 件ちがいます' : '\nぜんぶ通りました');
process.exit(bad ? 1 : 0);
