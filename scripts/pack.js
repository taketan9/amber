#!/usr/bin/env node
/*
 * **配布物をビルドする**（依頼 519）。Mac 向けは `ambər.app`、Windows 向けは `amber.exe` の入った
 * フォルダを作成する。作り方は cian の `packaging/macos/bundle-gui.sh` と crmaine の `gui/pack.js` と
 * 同じで、**Electron の一式をコピーし、名前とアイコンと中身だけを差し替える。**
 *
 *     node scripts/pack.js --mac --out dist [--zip]
 *     node scripts/pack.js --win --out dist --electron ~/workspace/electron-v33.4.11-win32-x64 \
 *                          --server dist/amber-server-win-x64.exe [--zip]
 *
 * **cian と同じオプション名でも実行できる**（依頼 550・利用者が会社の Windows で入力する形）。
 * `--platform win32|darwin` は `--win`／`--mac` と同じ、`--engine` は
 * `--server` と同じ意味になる。利用者が慣れているオプション名で実行できるようにするため。
 *
 *     node scripts\pack.js --out dist --platform win32 --electron C:\electron-v33.4.11-win32-x64 ^
 *                          --engine C:\Downloads\amber-server-win-x64.exe --rcedit C:\tools\rcedit-x64.exe --zip
 *
 * **ビルドのあいだ、ネットワークに接続しない。** electron-builder のようにファイルを
 * ダウンロードするツールは使わない。ダウンロードが途中で失敗すると、不完全な生成物が
 * 残り、それが正常なものと区別できないため。コピーだけで作成し、**最後に必ず中身を確認して**、
 * 欠けているファイルがあれば失敗させる。
 *
 * 作成されるもの（Mac）:
 *   dist/ambər.app/Contents/Resources/app/
 *     package.json          ← main: gui/main.js
 *     gui/                  ← 画面（node_modules は入れない。vendor/ に実行時の一式がある）
 *       amber-server        ← エンジン（engine.js は同じフォルダを最初に探す）
 *       amber-cal           ← この Mac の予定表を読み書きする道具
 *     packaging/            ← マーク・サンプル・テンプレート（main.js は `../packaging` を参照する）
 *
 * 作成されるもの（Windows）:
 *   dist/amber-win-x64/
 *     amber.exe             ← electron.exe を改名したもの
 *     resources/app/        ← 上と同じ形（gui/amber-server.exe）
 *
 * Windows の exe のアイコンと名前は、Windows 上で `rcedit` を実行すると変更できる
 * （`--rcedit <rcedit-x64.exe>`）。Mac 上では変更できないので、Electron のアイコンのままになる。
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { zipDir } = require('./zip');
const { screenFiles } = require('./gui-source');

const ROOT = path.join(__dirname, '..');

function arg(name, fallback = null) {
    const i = process.argv.indexOf('--' + name);
    if (i < 0) return fallback;
    const v = process.argv[i + 1];
    return !v || v.startsWith('--') ? true : v;
}
const has = (name) => process.argv.includes('--' + name);
/** エンジンのパスを返す。**`--server` でも `--engine` でも同じ意味**（依頼 550）。 */
const engineArg = () => arg('server') || arg('engine');

/// **どの版をビルドするかを決める**（依頼 602・本人「会社でビルドする際には、同期に関する
/// 機能や表示はすべてクローズにしたい」）。
///
/// `--edition office` を指定すると、配布物の中に `gui/edition.json` を置く。
/// 画面は edition.json を読み、外部のネットワークに接続する機能（Google Drive の同期・iCal の
/// 購読・グループ共有）を**表示せず、実行もしない。**
/// 指定しない場合は edition.json を置かず、通常の版になる。
const edition = (() => {
    const want = String(arg('edition', '') || '').trim();
    if (!want || want === 'full') return 'full';
    if (want !== 'office') {
        console.error('指定された版を認識できません: ' + want + '（full か office を指定してください）');
        process.exit(1);
    }
    return want;
})();

/// 版の番号を返す。**正本は `Cargo.toml`** だが、持ち込み用の一式には含まれない（依頼 639 の
/// `amber-src.zip` は画面とスクリプトだけ）ので、無い場合は `gui/package.json` を読む。
/// 版の番号は複数のファイルで同じ数字なので、どちらを読んでも同じ結果になる。
const version = (() => {
    const cargo = path.join(ROOT, 'Cargo.toml');
    if (fs.existsSync(cargo)) {
        const m = fs.readFileSync(cargo, 'utf8').match(/^version = "(.+?)"/m);
        if (m) return m[1];
    }
    const pkg = path.join(ROOT, 'gui', 'package.json');
    if (fs.existsSync(pkg)) {
        const v = JSON.parse(fs.readFileSync(pkg, 'utf8')).version;
        if (v) return v;
    }
    return '0.0.0';
})();

/** ファイルをコピーする（フォルダは中身ごとコピーし、`skip` に一致する名前は除外する）。 */
function copy(from, to, skip = () => false) {
    const st = fs.statSync(from);
    if (st.isDirectory()) {
        fs.mkdirSync(to, { recursive: true });
        for (const name of fs.readdirSync(from)) {
            if (skip(name, path.join(from, name))) continue;
            copy(path.join(from, name), path.join(to, name), skip);
        }
    } else {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        fs.chmodSync(to, st.mode);
    }
}

/**
 * **足りないものを、ビルドの前に表示する**（依頼 550）。
 *
 * `gui/vendor/`（Monaco と mermaid・16MB）は **git の管理外である。**
 * `npm install` が node_modules に置いたファイルを `gui/vendor.js` がコピーする仕組みなので、
 * **ネットワークに接続できない環境では作成できない。** 最後の `verify` でも検出できるが、
 * それでは Electron の約 200MB をコピーしたあとで失敗する。このため**コピーの前に確認する。**
 */
function preflight() {
    const vendor = path.join(ROOT, 'gui', 'vendor');
    if (fs.existsSync(path.join(vendor, 'monaco', 'vs', 'loader.js'))
        && fs.existsSync(path.join(vendor, 'mermaid'))) return;
    console.error('NG: gui/vendor/ がありません（エディタと図のライブラリ）。');
    console.error('');
    console.error('  ネットワークに接続できる環境では:  cd gui && npm install && node vendor.js を実行してください');
    console.error('  接続できない環境では:              作成済みの gui/vendor/ をフォルダごと持ち込み、同じ場所に置いてください');
    console.error('');
    console.error('  （持ち込む一式は  node scripts/offline-kit.js  で作成できます）');
    process.exit(1);
}

/** `resources/app/` の中身を作成する。Mac も Windows も同じ構成である。 */
function fillApp(appDir, serverExe, exeName, calBin) {
    fs.mkdirSync(appDir, { recursive: true });
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
        name: 'amber', version, private: true, main: 'gui/main.js',
    }, null, 2));
    // 画面のファイルをコピーする。node_modules は入れない（node_modules には Electron 本体が入っており、
    // 実行時に必要な一式は vendor/ にあるため）。
    // 試験が残したノート（`*.md`）も入れない。
    copy(path.join(ROOT, 'gui'), path.join(appDir, 'gui'), (name) =>
        name === 'node_modules' || name === 'package-lock.json' || name.endsWith('.md')
        || name === 'run.sh' || name === 'run.bat' || name === 'vendor.js');
    // main.js が `../packaging` で参照するファイル。
    for (const name of ['amber.png', 'amber-dock.png', 'amber-mark.png', 'amber.icns', 'amber.ico']) {
        const at = path.join(ROOT, 'packaging', name);
        if (fs.existsSync(at)) copy(at, path.join(appDir, 'packaging', name));
    }
    copy(path.join(ROOT, 'packaging', 'welcome'), path.join(appDir, 'packaging', 'welcome'));
    copy(path.join(ROOT, 'packaging', 'templates'), path.join(appDir, 'packaging', 'templates'));
    // **会社向けのビルドの場合のみ、版を示すファイル（edition.json）を置く**（依頼 602）。無い場合は通常の版になる。
    if (edition !== 'full') {
        fs.writeFileSync(path.join(appDir, 'gui', 'edition.json'),
            JSON.stringify({ edition }, null, 2));
    }
    // エンジンを置く。engine.js は gui/ のフォルダ（`__dirname`）を最初に探すため。
    copy(serverExe, path.join(appDir, 'gui', exeName));
    if (calBin && fs.existsSync(calBin)) copy(calBin, path.join(appDir, 'gui', 'amber-cal'));
}

/** 最後に中身を確認し、欠けているファイルがあれば止める。中身が欠けた配布物を配布しないため。 */
function verify(appDir, exe) {
    const must = [
        'package.json', 'gui/main.js', 'gui/index.html', 'gui/preload.js',
        ...screenFiles().map((f) => 'gui/' + f),
        'gui/palettes.js', 'gui/drive.js', 'gui/engine.js', 'gui/vendor/monaco/vs/loader.js',
        'gui/vendor/mermaid', 'packaging/amber.png', 'packaging/welcome', 'packaging/templates',
        'gui/' + exe,
    ];
    const lost = must.filter((rel) => !fs.existsSync(path.join(appDir, rel)));
    if (lost.length) {
        console.error('NG: 配布物に欠けているファイルがあります:');
        for (const l of lost) console.error('  - ' + l);
        process.exit(1);
    }
}

function sizeOf(dir) {
    let n = 0;
    const walk = (at) => {
        const st = fs.lstatSync(at);
        if (st.isSymbolicLink()) return;
        if (st.isDirectory()) { for (const c of fs.readdirSync(at)) walk(path.join(at, c)); } else n += st.size;
    };
    walk(dir);
    return (n / 1024 / 1024).toFixed(1) + ' MB';
}

// Mac
function mac(out) {
    preflight();
    const electron = arg('electron') || path.join(ROOT, 'gui', 'node_modules', 'electron', 'dist', 'Electron.app');
    if (!fs.existsSync(electron)) { console.error('Electron.app がありません: ' + electron + '（cd gui && npm install を実行してください）'); process.exit(1); }
    const server = engineArg() || path.join(ROOT, 'target', 'release', 'amber-server');
    if (!fs.existsSync(server)) { console.error('amber-server がありません: ' + server + '（cargo build --release -p amber-server を実行してください）'); process.exit(1); }
    const cal = path.join(ROOT, 'target', 'mac', 'amber-cal');
    if (!fs.existsSync(cal)) console.error('注意: amber-cal がありません（scripts/mac-build.sh でビルドできます）。このままでは、Mac の予定表を読み取れない配布物になります');
    const app = path.join(out, 'ambər.app');
    fs.rmSync(app, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    // `cp -R` でコピーする。フレームワークの中のシンボリックリンクを、リンクのままコピーするため。
    execFileSync('cp', ['-R', electron, app]);
    fs.rmSync(path.join(app, 'Contents', '_CodeSignature'), { recursive: true, force: true });
    const res = path.join(app, 'Contents', 'Resources');
    fs.rmSync(path.join(res, 'default_app.asar'), { force: true });
    fs.rmSync(path.join(res, 'electron.icns'), { force: true });
    copy(path.join(ROOT, 'packaging', 'amber.icns'), path.join(res, 'amber.icns'));
    // 名前とアイコンを設定する。Electron の plist をもとに、amber の値だけを書き換える。
    const plist = path.join(app, 'Contents', 'Info.plist');
    const set = (k, v) => {
        try { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${k} ${v}`, plist], { stdio: 'ignore' }); }
        catch { execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${k} string ${v}`, plist], { stdio: 'ignore' }); }
    };
    set('CFBundleName', 'ambər');
    set('CFBundleDisplayName', 'ambər');
    set('CFBundleIdentifier', 'com.taketan.amber');
    set('CFBundleIconFile', 'amber.icns');
    set('CFBundleShortVersionString', version);
    // 予定表を使う理由の文を設定する（amber-cal が必要とする）。無い場合、macOS は確認の画面も表示せずに断るため。
    set('NSCalendarsFullAccessUsageDescription', 'カレンダーに予定を並べ、登録するため');
    set('NSCalendarsUsageDescription', 'カレンダーに予定を並べ、登録するため');
    // **`.md` を開けるアプリとして Info.plist に登録する**（依頼 658）。
    //
    // `main.js` は `open-file`（Finder の「このアプリケーションで開く」）を受け取り、
    // `openGuest` が保存ディレクトリの外のファイルを単独で開く。
    // ただし Info.plist に登録しないと、Finder の一覧に amber が表示されず、
    // 既定のアプリにも選択できないため、`open-file` が一度も呼ばれない。
    docTypes(plist);
    fillApp(path.join(res, 'app'), server, 'amber-server', cal);
    verify(path.join(res, 'app'), 'amber-server');
    // アドホック署名をする。配布用の署名や公証には Apple の証明書が必要である。
    // **署名は中身をすべて置いたあとに行う。** 署名してから中身を差し替えると、macOS が破損と判定するため。
    try { execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' }); }
    catch { console.error('注意: 署名できませんでした（初回の起動時に警告が表示されることがあります）'); }
    console.log('できました: ' + app + '  (ambər ' + version + '・' + sizeOf(app) + ')');
    if (has('zip')) {
        const zip = path.join(out, `amber-mac-${version}.zip`);
        fs.rmSync(zip, { force: true });
        execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, zip]);
        console.log('zip: ' + zip + '  (' + sizeOf(zip) + ')');
    }
}

/// `.md` / `.markdown` / `.txt` などを開けることを Info.plist に書く。
///
/// **`PlistBuddy` では配列を一段ずつ追加する。** `Add :Key array` のあとに
/// `Add :Key:0 dict`、その中に `Add :Key:0:CFBundleTypeName string ...` を追加する。
/// 一度にまとめて書く方法は無いため。
///
/// **役割（CFBundleTypeRole）は `Editor` にする。** `Viewer` にすると「このアプリケーションで開く」には
/// 表示されるが既定のアプリには選択できず、`open-file` は利用者が毎回選択したときしか呼ばれないため。
///
/// `LSItemContentTypes` には UTI を書く。Markdown は `net.daringfireball.markdown`
/// （Apple が用意しているもの）、テキストは `public.plain-text` である。
function docTypes(plist) {
    const run = (...a) => {
        try { execFileSync('/usr/libexec/PlistBuddy', [...a, plist], { stdio: 'ignore' }); }
        catch { /* 既にある場合は、そのままにする */ }
    };
    run('-c', 'Delete :CFBundleDocumentTypes');
    run('-c', 'Add :CFBundleDocumentTypes array');
    // **ソースコードと、形式の決まったテキストも開けるようにする**（依頼 668・本人
    // 「基本はマークダウンエディタだけど、マークダウン以外も編集できる
    // ようにしたい」）。`public.source-code` と `public.script` は
    // `.py` `.rb` `.swift` などの親の UTI である。`public.json` `public.xml` は
    // `public.text` には含まれるが `public.plain-text` には含まれないので、別に書く。
    //
    // **どれも `Alternate` にする。** ほかのアプリの既定の設定を変えないため（本人が決めた・案 A）。
    const kinds = [
        ['Markdown のノート', ['net.daringfireball.markdown']],
        ['テキスト', ['public.plain-text', 'public.text', 'public.utf8-plain-text']],
        ['ソースコード', ['public.source-code', 'public.script', 'public.shell-script']],
        ['形の決まったテキスト', ['public.json', 'public.xml', 'public.yaml', 'public.comma-separated-values-text']],
    ];
    kinds.forEach(([name, utis], i) => {
        run('-c', `Add :CFBundleDocumentTypes:${i} dict`);
        run('-c', `Add :CFBundleDocumentTypes:${i}:CFBundleTypeName string ${name}`);
        run('-c', `Add :CFBundleDocumentTypes:${i}:CFBundleTypeRole string Editor`);
        run('-c', `Add :CFBundleDocumentTypes:${i}:LSHandlerRank string Alternate`);
        run('-c', `Add :CFBundleDocumentTypes:${i}:LSItemContentTypes array`);
        utis.forEach((u, k) => {
            run('-c', `Add :CFBundleDocumentTypes:${i}:LSItemContentTypes:${k} string ${u}`);
        });
    });
}

// Windows
function win(out) {
    preflight();
    // Electron の win32 の一式（GitHub の Release の zip を展開したもの）を探す。
    // 引数 → リポジトリと同じ階層の `electron-v*-win32-x64` の順に探す。
    let electron = arg('electron');
    if (!electron) {
        const beside = fs.readdirSync(path.join(ROOT, '..')).filter((n) => /^electron-v.*win32-x64$/.test(n)).sort().pop();
        if (beside) electron = path.join(ROOT, '..', beside);
    }
    if (!electron || !fs.existsSync(path.join(electron, 'electron.exe'))) {
        console.error('Windows の Electron がありません。https://github.com/electron/electron/releases/download/v33.4.11/electron-v33.4.11-win32-x64.zip をダウンロードして展開し、--electron で指定してください');
        process.exit(1);
    }
    const server = engineArg();
    if (!server || !fs.existsSync(server)) {
        console.error('Windows のエンジンがありません。Release の amber-server-win-x64.exe を --engine（--server でも可）で指定してください（gh release download --pattern amber-server-win-x64.exe）');
        process.exit(1);
    }
    // **会社向けの版を、フォルダと zip の名前で区別できるようにする**（依頼 602）。リリースの
    // ファイル（GitHub の Release に置くファイル）は同じ場所に並ぶので、同じ名前だと一方が他方を上書きするため。
    const dir = path.join(out, 'amber-win-x64' + (edition === 'full' ? '' : '-' + edition));
    fs.rmSync(dir, { recursive: true, force: true });
    copy(electron, dir);
    fs.renameSync(path.join(dir, 'electron.exe'), path.join(dir, 'amber.exe'));
    fs.rmSync(path.join(dir, 'resources', 'default_app.asar'), { force: true });
    fillApp(path.join(dir, 'resources', 'app'), server, 'amber-server.exe', null);
    verify(path.join(dir, 'resources', 'app'), 'amber-server.exe');
    const rcedit = arg('rcedit');
    if (rcedit && process.platform === 'win32') {
        execFileSync(rcedit, [path.join(dir, 'amber.exe'),
            '--set-icon', path.join(ROOT, 'packaging', 'amber.ico'),
            '--set-version-string', 'ProductName', 'ambər',
            '--set-version-string', 'FileDescription', 'ambər',
            '--set-file-version', version, '--set-product-version', version]);
    }
    fs.writeFileSync(path.join(dir, 'はじめにお読みください.txt'), [
        'ambər ' + version + '（Windows x64）',
        '',
        '1. この zip を右クリック →「プロパティ」→「セキュリティ: 許可する」をチェック →「OK」を押下（展開の前にブロックを解除すると、展開したファイルにブロックが残りません）',
        '2. 右クリック →「すべて展開」',
        '3. amber.exe をダブルクリックして起動',
        '',
        'ノートは「ドキュメント\\amber」に保存されます。保存先は ⚙ →「保存ディレクトリの追加・変更・削除」で変更できます。',
        '',
    ].join('\r\n'));
    console.log('できました: ' + dir + '  (ambər ' + version + '・' + sizeOf(dir) + ')');
    if (has('zip')) {
        const zip = path.join(out, path.basename(dir) + '-' + version + '.zip');
        fs.rmSync(zip, { force: true });
        // **zip は自前の処理で作成する**（`scripts/zip.js`・依頼 550）。
        // **ビルドする場所には会社の Windows も含まれる**ため。会社の Windows には
        // python3 が無く、PowerShell の `Compress-Archive` は日本語の
        // ファイル名に UTF-8 のフラグを設定しない（`はじめにお読みください.txt` が文字化けする）。
        zipDir(dir, zip);
        console.log('zip: ' + zip + '  (' + sizeOf(zip) + ')');
    }
}

const out = path.resolve(arg('out') || path.join(ROOT, 'dist'));
// **cian と同じオプション名でも実行できるようにする**（依頼 550）。利用者が会社の Windows で入力するのは
// `--platform win32` のほうである。同じ指定を二通りで書けるのは通常は避けるが、
// ここは**利用者が慣れているオプション名**を受け付ける（入力し直させないため）。
const plat = arg('platform');
const wantMac = has('mac') || plat === 'darwin' || plat === 'mac' || plat === 'macos';
const wantWin = has('win') || plat === 'win32' || plat === 'win' || plat === 'windows';
if (wantMac && wantWin) {
    console.error('--mac と --win の両方が指定されています。どちらか一つを指定してください');
    process.exit(2);
}
if (wantMac) mac(out);
else if (wantWin) win(out);
else {
    console.error('ビルドする対象を --mac か --win で指定してください（--platform darwin｜win32 でも同じ）');
    console.error('例: node scripts/pack.js --mac --out dist --zip');
    process.exit(2);
}
