#!/usr/bin/env node
/* 会社向けのビルドに、外部のネットワークへ接続する機能が表示されないかを確認する試験（依頼 602）。
 * 実行方法は `node scripts/office-test.js` である。詳しい説明: docs/source-notes.ja.md */
'use strict';
const { screenSource } = require('./gui-source');
const fs = require('fs');
const path = require('path');

/** ソースを読み込み、改行を LF にそろえる。Windows の CI は、作業ツリーを CRLF で取り出す。
 * CRLF のままだと、`'\n    }\n'` のような文字で切り出す処理が失敗する。 */
function readSource(...parts) {
    return fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8').replace(/\r\n/g, '\n');
}

const src = screenSource().replace(/\r\n/g, '\n');

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

/** どの名前を参照しても `undefined` を返すオブジェクト。
 * `run: cmdSync` のような、試験で呼び出さない関数の参照でエラーにしないためである。 */
const anything = new Proxy({}, { has: () => true, get: () => undefined });

function cutOut(head, tail) {
    const from = src.indexOf(head);
    const to = src.indexOf(tail, from);
    if (from < 0 || to < 0) {
        console.error('gui/screen/ から切り出せません: ' + head);
        process.exit(2);
    }
    return src.slice(from, to + tail.length);
}

const cmdsSrc = cutOut('const CMDS = [', '\n];');
const canRunSrc = cutOut('const canRun = (c) =>', ';');

/** `OFFICE` を差し替えて、会社向けか通常のビルドで実行できる命令の一覧を取得する。 */
function commands(office) {
    // eslint-disable-next-line no-eval
    return (0, eval)('(function (box) { with (box) {\n'
        + 'const OFFICE = ' + (office ? 'true' : 'false') + ';\n'
        // ノートを開き、グループに入っている状態にして、通常のビルドですべての命令が表示されるようにする。
        // ほかの条件で表示されない命令を、「会社向けで外した」と数えないためである。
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
    // 外部へ送信する命令は、Google Drive の同期・iCal の購読（カレンダーの同期）・グループでの共有の3種類である。
    for (const id of ['sync', 'sub', 'unsub', 'toshare', 'groupdrop']) {
        ok(full.includes(id), '通常のビルドには「' + id + '」がある', full);
        ok(!office.includes(id), '会社向けのビルドに「' + id + '」は無い', office);
    }
    // 会社向けのビルドに残す命令は、カレンダーの画面・チームの CSV・通常の操作の命令である。
    // チームの CSV は、会社の Outlook が書き出したファイルを読むだけで、外部へは送信しない。
    for (const id of ['cal', 'calset', 'team', 'teamoff', 'places', 'new', 'refresh']) {
        ok(office.includes(id), '会社向けのビルドにも「' + id + '」は残る', office);
    }
    // 外すのは、外すと決めた命令だけ。上の5つに、外部のページを取得する「Web からインポート」
    // （`clip`）を加えた6つである。
    const gone = full.filter((id) => !office.includes(id));
    ok(gone.length === 6 && gone.includes('clip'), '外した命令は6つだけ', gone);
}

console.log('会社向けのビルドでは、Web からインポートを表示しない');
{
    // 「Web からインポート」は、利用者が入力した URL のページを外部から取得する。
    // ノートは送信しないが、外部のネットワークに接続するため、会社向けのビルドでは表示しない。
    ok(commands(false).includes('clip'), '通常のビルドには「Web からインポート」がある');
    ok(!commands(true).includes('clip'), '会社向けのビルドに「Web からインポート」は無い');
}

console.log('会社向けのビルドでは、カレンダーの画面に「グループを作る」を表示しない');
{
    // drawCal の処理を切り出して実行し、共有のボタンの表示を確認する。
    // ソースの文字だけを確認すると、条件の順番が変わって動作が変わっても検出できない。
    const gbSrc = cutOut("const gb = box.querySelector('.groupbtn');", '\n    }\n');
    const run = (office, groupCal, calSide) => {
        const gb = { hidden: false, innerHTML: '', title: '' };
        const box = { querySelector: () => gb };
        (0, eval)('(function (box, OFFICE, groupCal, calSide, RAIL_MARKS) {\n' + gbSrc + '\n})')(
            box, office, groupCal, calSide, { share: '' });
        return gb;
    };
    const fullNone = run(false, null, 'me');
    ok(!fullNone.hidden && /グループを作る/.test(fullNone.innerHTML),
        '通常のビルドでは、グループが無い場合に「グループを作る」を表示する', fullNone);
    ok(run(true, null, 'me').hidden, '会社向けのビルドでは「グループを作る」を表示しない');
    ok(run(true, { id: 'g', name: '家族' }, 'group').hidden, '会社向けのビルドでは「招待」も表示しない');
}

console.log('会社向けのビルドでは、フォルダの右クリックのメニューに共有の項目を表示しない');
{
    const menuSrc = cutOut('function railMenu(kind, what, at) {', '\n}');
    const names = (office, shared) => {
        let got = [];
        const state = {
            places: [], locks: [],
            shares: shared ? [{ at: '/n/仕事' }] : [],
        };
        (0, eval)('(function (box) { with (box) {\n' + menuSrc + '\nrailMenu("book", "/n/仕事", {});\n} })')(
            new Proxy({
                OFFICE: office, state,
                popMenu: (items) => { got = items.map((i) => i.name); },
                leafOf: (p) => p, SYNC_WORDS: {},
            }, { has: () => true, get: (t, k) => (k in t ? t[k] : (k === Symbol.unscopables ? undefined : () => {})) }));
        return got;
    };
    const share = ['グループと共有するフォルダにする', 'グループへ招待', 'グループとの共有をやめる'];
    ok(names(false, false).includes('グループと共有するフォルダにする'),
        '通常のビルドには「グループと共有するフォルダにする」がある', names(false, false));
    ok(names(false, true).includes('グループへ招待'),
        '通常のビルドの共有のフォルダには「グループへ招待」がある', names(false, true));
    for (const shared of [false, true]) {
        const got = names(true, shared);
        ok(!got.some((n) => share.includes(n)),
            '会社向けのビルドには共有の項目が無い（' + (shared ? '共有のフォルダ' : '通常のフォルダ') + '）', got);
        // 共有の項目のほかは、通常のビルドと同じに残す。
        ok(got.includes('この中にフォルダを作る') && got.includes('名前を変える'),
            '会社向けのビルドにも、フォルダの通常の操作は残る', got);
    }
}

// 保存ディレクトリの選択の画面は await を含むため、最後にまとめて実行する（`pickTest`）。
async function pickTest() {
    console.log('会社向けのビルドでは、保存ディレクトリの選択の画面にクラウドのフォルダを表示しない');
    const pickSrc = cutOut('async function pickPlaceDir(current) {', '\n}');
    const run = async (office) => {
        const seen = { clouds: 0, picks: [], folder: 0 };
        const amber = {
            clouds: async () => { seen.clouds++; return [{ name: 'iCloud Drive', dir: '/c/iCloud' }]; },
            pickFolder: async () => { seen.folder++; return '/x/選んだ'; },
        };
        const fn = (0, eval)('(function (window, OFFICE, askPick, ask, shortPath, say, why) {\n'
            + pickSrc + '\nreturn pickPlaceDir;\n})')(
            { amber }, office,
            async (title, items, hint) => { seen.picks.push({ title, items: items.map((i) => i.name), hint }); return ' pick'; },
            async () => ({}), (p) => p, () => {}, (e) => String(e));
        seen.got = await fn('');
        return seen;
    };
    const full = await run(false);
    const office = await run(true);
    ok(full.picks.length === 1 && full.picks[0].items.includes('iCloud Drive'),
        '通常のビルドでは、クラウドのフォルダを並べる', full.picks);
    ok(office.clouds === 0, '会社向けのビルドでは、クラウドのフォルダを探さない', office);
    ok(!office.picks.some((p) => p.items.includes('iCloud Drive') || /クラウド/.test(p.hint || '')),
        '会社向けのビルドでは、クラウドのフォルダと「クラウド」の案内を表示しない', office.picks);
    ok(office.got === '/x/選んだ', '会社向けのビルドでも、フォルダを選択できる', office.got);
}

{
    // 会社向けのビルドでは、ようこそ画面を表示しない分岐があることを確認する。
    // コメントの中の OFFICE に一致しないよう、分岐の処理まで含む正規表現で探す。
    const m = /if \(OFFICE\) \{\s*\n\s*window\.amber\.remember\(\{ greeted: true \}\);\s*\n\s*await officeFirstPlace\(\);\s*\n\s*return 'place';/.exec(src);
    ok(!!m, '会社向けのビルドでは、ようこそ画面を表示せずに保存場所を確認する');
    // 保存場所を確認する画面に、今の保存場所のまま進む「このまま使う」があることを確認する。
    const ask = cutOut('async function officeFirstPlace()', '\n}');
    ok(/このまま使う/.test(ask), '「このまま使う」がある');
    ok(/placeMove\(p\)/.test(ask), '別のフォルダを選択した場合は、追加ではなく置き換える');
    ok(!/cmdPlaces/.test(ask), '保存ディレクトリを追加する画面は表示しない');
    // ようこそ画面の関数（showHello）に、会社向けの分岐を書いていないことを確認する。
    // 判定が2か所にあると、片方だけを直したときに動作が食い違うためである。
    const cut = cutOut('function showHello()', '\n}');
    ok(!/OFFICE/.test(cut), 'ようこそ画面の関数は、版を確認しない');
}

console.log('会社向けのビルドの、はじめの案内（依頼 656）');
{
    // はじめの案内を絞り込む処理を、gui/screen/ から切り出して実行する。
    // 判定を試験の側にも書くと、画面の側が変わっても検出できないためである。
    const tourSrc = cutOut('const TOUR = [', '\n];');
    const m = /TOUR\.filter\(\(r\) => [^)]*\)\)/.exec(src);
    if (!m) { console.error('gui/screen/ から案内を絞り込む処理を切り出せません'); process.exit(2); }
    const run = (office) => (0, eval)('(function () {\n'
        + 'const OFFICE = ' + (office ? 'true' : 'false') + ';\n'
        + tourSrc + '\nreturn ' + m[0] + ';\n})')();

    const full = run(false).map((r) => r.say);
    const office = run(true).map((r) => r.say);
    ok(full.length === 5, '通常のビルドは案内が5つ', full.length);
    ok(office.length === 4, '会社向けのビルドは案内が4つ', office.length);
    // 会社向けのビルドでは共有の案内だけを外し、予定表の案内は残すことを確認する。
    ok(full.some((t) => t.includes('共有に便利です')), '通常のビルドは共有を案内する', full);
    ok(!office.some((t) => t.includes('共有に便利です')), '会社向けのビルドは共有を案内しない', office);
    ok(office.some((t) => t.includes('予定表はここから')), '会社向けのビルドにも予定表は残る', office);
    ok(office.some((t) => t.includes('ここから押すだけ')), '会社向けのビルドにも書く機能の案内は残る', office);
}

console.log('会社向けのビルドの、初回の同期の確認画面（依頼 655）');
{
    // 初回の同期の確認画面（firstSyncSheet）を表示するかの判定を、gui/screen/ から切り出して実行する。
    // OFFICE の文字があるかだけを確認すると、コメントに一致して、判定が無くても成功する。
    const m = /if \(!place[^\n]*OFFICE\) return false;/.exec(src);
    if (!m) { console.error('gui/screen/ から初回の同期の確認画面（firstSyncSheet）の判定を切り出せません'); process.exit(2); }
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
    const main = readSource('gui', 'main.js');
    const at = main.indexOf("if (edition() === 'office') app.disableHardwareAcceleration();");
    ok(at >= 0, '会社向けのときだけ、GPU を使わない設定をする');
    // 呼び出す位置を確認する。`whenReady` のあとで呼び出すと設定が適用されないため。
    // 文字があることだけを確認する検査では、呼び出す位置を動かしたときに、設定が適用されなくなったことを検出できない。
    const ready = main.indexOf('app.whenReady().then(() => {');
    ok(at >= 0 && ready >= 0 && at < ready, 'GPU を使わない設定は、起動の完了より前に行う');
}

console.log('版のラベルの読み方');
{
    // `main.js` は、同じフォルダの `edition.json` からビルドの種類を読む。環境変数がある場合は、環境変数を優先する。
    const main = readSource('gui', 'main.js');
    // `main.js` の `edition()` を切り出して実行する。`AMBER_EDITION` の文字があるかだけを確認すると、
    // コメントに一致して、処理が無くても成功するためである。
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
    // 環境変数を edition.json より優先することを確認する。開発の端末で、会社向けの表示を確認するために使う。
    ok(editionWith({ AMBER_EDITION: 'full' }, '{"edition":"office"}') === 'full',
        'edition.json より環境変数を優先する');
    ok(editionWith({}, 'こわれている') === 'full', 'edition.json が壊れていても例外にならない');
    ok(/ipcMain\.handle\('amber:edition'/.test(main), '画面の側（renderer）から版を問い合わせられる');
    const pre = readSource('gui', 'preload.js');
    ok(/amber:edition/.test(pre), 'preload.js からも問い合わせられる');
    // ビルドするスクリプトが edition.json を書くことを確認する。edition.json が無い配布物は、通常の版になるためである。
    // 書き出す処理（fillApp）を切り出し、ファイルを書かない模擬の fs を渡して実行する。
    const pack = readSource('scripts', 'pack.js');
    const fill = pack.indexOf('function fillApp(');
    if (fill < 0) { console.error('scripts/pack.js から fillApp を切り出せません'); process.exit(2); }
    const labelOf = (edition) => {
        const wrote = {};
        const fake = { mkdirSync: () => {}, existsSync: () => false, writeFileSync: (at, text) => { wrote[at] = text; } };
        (0, eval)('(function (fs, path, ROOT, version, copy, edition) {\n'
            + pack.slice(fill, pack.indexOf('\n}\n', fill) + 2) + '\nreturn fillApp;\n})')(
            fake, path.posix, '/r', '1.0.0', () => {}, edition)('/app', '/server', 'amber-server', null);
        return wrote['/app/gui/edition.json'] || null;
    };
    ok(editionWith({}, labelOf('office')) === 'office', '会社向けのビルドは、main.js が読める edition.json を gui/ に置く', labelOf('office'));
    ok(labelOf('full') === null, '通常のビルドは edition.json を置かない', labelOf('full'));
    ok(/'amber-win-x64' \+ \(edition === 'full' \? '' : '-' \+ edition\)/.test(pack),
        '会社向けのビルドは、名前で見分けられる');
}

pickTest().then(() => {
    console.log(bad ? '\n' + bad + ' 件ちがいます' : '\nぜんぶ通りました');
    process.exit(bad ? 1 : 0);
}, (e) => { console.error(e); process.exit(2); });
