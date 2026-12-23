'use strict';
// amber のデスクトップ版のメインプロセス。ウィンドウ・エンジンの子プロセス・設定ファイル（`amber.json`）を管理する。

const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeTheme,
        nativeImage, shell, Notification, safeStorage, powerSaveBlocker } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { execFile } = require('node:child_process');
const { Engine } = require('./engine');
const { createDrive, SCOPE, CAL_SCOPE } = require('./drive');
const { createCal, shareUrl } = require('./gcal');

/// OS の機能に渡すパスの区切り文字を、パスの形式に合わせてそろえる（依頼 714）。空のパスには空を返す。
/// Windows の削除の機能は、`\` と `/` が混ざったパスを渡しても、エラーを出さずに何もしないためである。
function osPath(at) {
    const s = String(at == null ? '' : at);
    if (!s.trim()) return '';
    return /^[a-z]:[\\/]|^\\\\/i.test(s) ? s.replace(/\//g, '\\') : s;
}

/// 試験と画面の撮影に使うホームフォルダ（`AMBER_TEST_HOME`・依頼 717）。未設定の場合は空で、OS のフォルダを使う。
/// 利用者の `amber.json` を試験で書き換えないためのもので、絶対パスでない値の場合は起動しない。
const TEST_HOME = (() => {
    const raw = String(process.env.AMBER_TEST_HOME || '').trim();
    if (!raw) return '';
    if (!path.isAbsolute(raw)) {
        console.error('AMBER_TEST_HOME は絶対パスで渡してください: ' + raw);
        process.exit(2);
    }
    return path.normalize(raw);
})();

/// 試験用のホームフォルダの中の構成。
function testDirs(home) {
    return {
        appData: path.join(home, 'appData'),
        documents: path.join(home, 'Documents'),
        downloads: path.join(home, 'Downloads'),
        desktop: path.join(home, 'Desktop'),
    };
}

// 保存領域（`userData`）のフォルダ名は `amber` に固定し、画面に表示する名前だけを `ambər` にする（依頼 148）。
// 名前から保存領域の場所が決まるため、先に固定しないと、保存済みの設定が読み込まれない。
app.setPath('userData', path.join(TEST_HOME ? testDirs(TEST_HOME).appData : app.getPath('appData'), 'amber'));
app.setName('ambər');
// 総ざらい（`walk.sh`）の実行中は、macOS の App Nap による停止を防ぐ。環境変数 `AMBER_AWAKE` がある場合だけ実行する。
// 試験用のウィンドウがほかのウィンドウに隠れると、描画プロセスが停止し、試験に応答しなくなるためである。
if (process.env.AMBER_AWAKE) {
    app.whenReady().then(() => powerSaveBlocker.start('prevent-app-suspension'));
}

/// 会社向けのビルドでは、GPU による描画を無効にする。設定が反映されるのは、`whenReady` より前に呼び出した場合だけである。
/// 会社で使う仮想の端末（AVD など）では、GPU の描画機能が途中で使えなくなり、画面が真っ黒になる場合がある。
if (edition() === 'office') app.disableHardwareAcceleration();

/// 起動時に渡されたファイルの一覧。保存場所は変更せず、単発のエディタで開く。
/// コマンドの引数と、macOS の `open-file`（`whenReady` より先に発生する場合がある）で受け取る。
const guests = [];
/// コマンドの引数から、開くファイルを1つ返す。拡張子の種類は限定せず、読めるかどうかは core が判断する（依頼 668）。
/// 起動オプション（`--disable-gpu` など）は対象にしない。
function noteArg(list) {
    return list.find((a) => typeof a === 'string' && !a.startsWith('-')
        && /[^\\/]\.[0-9A-Za-z]+$/.test(a));
}
const fromArgv = noteArg(process.argv.slice(1));
if (fromArgv) guests.push(path.resolve(fromArgv));
app.on('open-file', (e, at) => {
    e.preventDefault();
    guests.push(at);
    if (win) win.webContents.send('amber:openGuest', at);
});

/// アプリのアイコン（`packaging/amber_icon.py` が生成する）。Dock には、周囲に余白のある PNG を使う。
/// Electron は `.icns` を読めず、エラーを出さずに空の画像を返すためである。
const ICON = path.join(__dirname, '..', 'packaging', 'amber.png');
const DOCK_ICON = path.join(__dirname, '..', 'packaging', 'amber-dock.png');

let win = null;
let engine = null;
/// OneNote を取り込む間だけ起動する、2つ目のエンジン（依頼 621）。
let oneEngine = null;

/// Mac の予定表を読み書きする補助プログラム（`amber-cal`）のパスを返す。見つからない場合は null を返す。
/// 配布物では `main.js` と同じフォルダ、ソースから起動した場合は `target/mac/` にある。
function calPath() {
    const beside = path.join(__dirname, 'amber-cal');
    if (fs.existsSync(beside)) return beside;
    const built = path.join(__dirname, '..', 'target', 'mac', 'amber-cal');
    return fs.existsSync(built) ? built : null;
}

/// 設定ファイルの場所。ノートと一緒に別の端末へ同期されないように、保存ディレクトリの外に置く。
const STATE = path.join(app.getPath('userData'), 'amber.json');

function recall() {
    try {
        return JSON.parse(fs.readFileSync(STATE, 'utf8'));
    } catch {
        return {};
    }
}

function remember(patch) {
    const now = { ...recall(), ...patch };
    try {
        fs.mkdirSync(path.dirname(STATE), { recursive: true });
        // 一時ファイルに書いてから置き換える（依頼 681）。書き込みの途中のファイルを別のプロセスが読むと、
        // 設定が空と判断され、次の保存で設定がすべて失われるためである。
        const tmp = `${STATE}.${process.pid}.part`;
        fs.writeFileSync(tmp, JSON.stringify(now, null, 2));
        fs.renameSync(tmp, STATE);
    } catch (e) {
        // 設定を保存できなくても、デスクトップ版を終了させない。ノートの編集は続けられるためである。
        console.error('設定を保存できませんでした:', e.message);
    }
    return now;
}

/// 端末にあるクラウドのフォルダの一覧を返す。存在しないフォルダと、同じ場所を指す2つ目のフォルダは除く。
/// macOS では `~/Library/CloudStorage` のほか、`~/Dropbox` などの以前の場所も確認する。
function clouds() {
    // 試験と撮影の際は、試験用のホームフォルダの下だけを確認する。
    // 本物のクラウドのフォルダ名（会社名・メールアドレスを含む）を画面に表示しないため。
    const home = TEST_HOME || os.homedir();
    const out = [];
    const seen = new Set();
    const add = (name, dir) => {
        if (!dir) return;
        let real;
        try {
            if (!fs.statSync(dir).isDirectory()) return;
            real = fs.realpathSync(dir);
        } catch {
            return;
        }
        if (seen.has(real)) return;
        seen.add(real);
        out.push({ name, dir });
    };

    if (process.platform === 'darwin') {
        add('iCloud Drive', path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'));
        const box = path.join(home, 'Library', 'CloudStorage');
        try {
            for (const name of fs.readdirSync(box).sort()) {
                if (name.startsWith('.')) continue;
                add(cloudName(name), path.join(box, name));
            }
        } catch { /* クラウドのサービスを1つも導入していない環境 */ }
    } else if (process.platform === 'win32') {
        add('iCloud Drive', path.join(home, 'iCloudDrive'));
        // 下の3つはホームフォルダの外を指す（環境変数とドライブ名）。
        // 試験用のホームフォルダでは確認しない。確認すると本物の OneDrive が試験の画面に表示されるため。
        if (!TEST_HOME) {
            add('OneDrive', process.env.OneDrive || process.env.OneDriveConsumer);
            add('OneDrive（会社・学校）', process.env.OneDriveCommercial);
            add('Google Drive', 'G:\\My Drive');
        }
    }
    // どの OS でも確認する、従来の場所。
    add('Dropbox', path.join(home, 'Dropbox'));
    add('Google Drive', path.join(home, 'Google Drive'));
    add('OneDrive', path.join(home, 'OneDrive'));
    return out;
}

/// `GoogleDrive-taketan@example.com` のようなフォルダ名を、画面に表示するサービス名に変換する。
function cloudName(raw) {
    const [head, ...rest] = raw.split('-');
    const who = rest.join('-');
    const known = {
        GoogleDrive: 'Google Drive',
        OneDrive: 'OneDrive',
        Dropbox: 'Dropbox',
        Box: 'Box',
        pCloud: 'pCloud',
    }[head] || head;
    // `OneDrive-Personal` の「Personal」はアカウント名ではなく種類のため、表示しない。
    if (!who || who === 'Personal') return known;
    return known + '（' + who + '）';
}

/// 初回起動時の保存場所を返す。`~/Documents/cian` がある場合は、既存のノートを表示するため、同じフォルダを使う。
/// 無い場合は `~/Documents/amber` を使う。
function firstRoot() {
    // 試験と撮影では、試験用のホームフォルダのドキュメントを使う。利用者のノートを画面に表示しないためである。
    const docs = TEST_HOME ? testDirs(TEST_HOME).documents : path.join(os.homedir(), 'Documents');
    const old = path.join(docs, 'cian');
    if (fs.existsSync(old) && fs.statSync(old).isDirectory()) return old;
    const fresh = path.join(docs, 'amber');
    fs.mkdirSync(fresh, { recursive: true });
    return fresh;
}

/// 初回起動時に、サンプルのノートを保存場所に作成する。使い方を、実際に操作できるノートで示すためである。
/// 作成したことを設定の `seeded` に記録し、利用者がサンプルを削除した後の起動では作成しない。
function seedWelcome() {
    if (recall().seeded) return;
    const from = path.join(__dirname, '..', 'packaging', 'welcome');
    // サンプルを同梱していない配布物では、`seeded` を記録せずに戻る。
    // 記録すると、サンプルを同梱した版に更新しても作成されないためである。
    if (!fs.existsSync(from)) return;
    const root = recall().root || firstRoot();
    try {
        // 既にノートがある場合は、サンプルを作成しない。
        // `seeded` は記録し、後でノートが空になった場合もサンプルを作成しない。
        if (!hasNotes(root)) {
            for (const at of walk(from)) {
                const to = path.join(root, path.relative(from, at));
                // 同じ名前のファイルがある場合は、上書きしない。
                if (fs.existsSync(to)) continue;
                fs.mkdirSync(path.dirname(to), { recursive: true });
                fs.copyFileSync(at, to);
            }
            console.log('サンプルのノートを作成しました:', root);
        }
        // 作成を終えてから `seeded` を記録する。途中で失敗した場合に、次の起動で残りを作成するためである。
        remember({ seeded: true });
    } catch (e) {
        // サンプルを作成できなくても、デスクトップ版の起動は続ける。
        console.error('サンプルを作成できませんでした:', e.message);
    }
}

/// フォルダの下の階層まで確認し、`.md` が1つでもあるかを返す。
function hasNotes(dir) {
    for (const at of walk(dir)) if (at.toLowerCase().endsWith('.md')) return true;
    return false;
}

/// フォルダの中のファイルを、下の階層（6段まで）も含めて1つずつ返す。
function* walk(dir, depth = 0) {
    if (depth > 6) return;
    let kids;
    try {
        kids = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const k of kids) {
        if (k.name.startsWith('.')) continue;
        const at = path.join(dir, k.name);
        if (k.isDirectory()) yield* walk(at, depth + 1);
        else if (k.isFile()) yield at;
    }
}

/// ウィンドウの警告・例外・終了をターミナルに出力し、前面に戻ったときに描き直させる。
function watchWindow(win) {
    // 表示画面の文字を保存できない状態でウィンドウを閉じる場合は、閉じてよいかを確認する（PAPER.ja.md 六章の戊）。
    // 描画プロセスが `beforeunload` で閉じる操作を止めたときに呼ばれる。
    win.webContents.on('will-prevent-unload', (e) => {
        const r = dialog.showMessageBoxSync(win, {
            type: 'warning',
            buttons: ['閉じる', '閉じずに戻る'],
            defaultId: 1,
            cancelId: 1,
            message: '入力した文字を保存できていません。閉じると、文字は失われます。'
                + '必要な文字は、閉じる前にコピーしてください。',
        });
        if (r === 0) e.preventDefault();
    });
    // 描画プロセスの警告と例外を、ターミナルに出力する。
    // 読み込みの途中で例外が発生すると、ウィンドウが真っ白になるだけで、原因が表示されないためである。
    win.webContents.on('console-message', (_e, level, message, line, at) => {
        if (level < 2) return;                 // 0=log 1=info 2=warning 3=error
        console.error(`[ウィンドウ] ${message}` + (at ? `  (${at}:${line})` : ''));
    });
    // 描画プロセスが終了した場合に、終了した理由をターミナルに出力する。
    win.webContents.on('render-process-gone', (_e, why) => {
        console.error(`[ウィンドウ] 描く側が消えました: ${why.reason} (exit ${why.exitCode})`);
    });
    // GPU のプロセスなどの子プロセスが終了した場合に、種類と理由をターミナルに出力する。
    // 画面が真っ黒になったときに、プロセスの終了と、描画の更新の停止を区別するためである。
    app.on('child-process-gone', (_e, why) => {
        console.error(`[ウィンドウ] ${why.type} が消えました: ${why.reason}`
            + (why.exitCode === undefined ? '' : ` (exit ${why.exitCode})`)
            + (why.serviceName ? ` / ${why.serviceName}` : ''));
    });
    // ウィンドウが前面に戻ったときに、画面を描き直させる。隠れている間に更新が止まり、
    // 真っ黒なままになる Electron の不具合（electron#27765・#39572・#42378）を回避するためである。
    win.on('focus', () => { try { win.webContents.invalidate(); } catch { /* 閉じかけ */ } });
    // 隠れていたウィンドウが表示された場合も、同様に描き直させる。
    win.on('show', () => { try { win.webContents.invalidate(); } catch { /* 閉じかけ */ } });
}

/// 環境変数 AMBER_SHOT がある場合に、画面を撮影して終了する。
function shotWindow(win) {
    // 読み込みを終えてから待ち時間を置き、画面を撮影して終了する。開発者が表示を確認するために使う。
    if (process.env.AMBER_SHOT) {
        win.webContents.once('did-finish-load', () => {
            setTimeout(async () => {
                try {
                    // 撮影の前に、環境変数 `AMBER_DO` のスクリプトを実行する。ダイアログなど、操作後の画面を撮影するためである。
                    if (process.env.AMBER_DO) {
                        await win.webContents.executeJavaScript(process.env.AMBER_DO, true);
                        await new Promise((go) =>
                            setTimeout(go, Number(process.env.AMBER_DO_WAIT || 900)));
                    }
                    const img = await win.webContents.capturePage();
                    fs.writeFileSync(process.env.AMBER_SHOT, img.toPNG());
                    console.log('画面を保存しました:', process.env.AMBER_SHOT);
                } catch (e) {
                    console.error('画面を保存できません:', e.message);
                }
                app.quit();
            }, Number(process.env.AMBER_SHOT_WAIT || 2500));
        });
    }
}

function makeWindow() {
    const saved = recall();
    win = new BrowserWindow({
        width: saved.width || 1180,
        height: saved.height || 760,
        minWidth: 720,
        minHeight: 440,
        title: 'ambər',
        icon: ICON,
        backgroundColor: nativeTheme.shouldUseDarkColors ? '#17140f' : '#fbf7ef',
        // タイトルはウィンドウの中に描画する。OS のタイトルバーを残すと、三列の上にもう1行増えるため。
        titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            spellcheck: false,
        },
    });
    watchWindow(win);
    win.loadFile(path.join(__dirname, 'index.html'));
    // 描画プロセスの読み込みが終わってから渡す。先に送ると、受け取る処理がまだ登録されていないため。
    win.webContents.once('did-finish-load', () => {
        for (const at of guests.splice(0)) win.webContents.send('amber:openGuest', at);
    });
    // ウィンドウの大きさは、閉じるときではなく変わったときに保存する。
    // 閉じる際の書き込みが、既に閉じたパイプに当たって失敗することを防ぐため。
    let t = null;
    const size = () => {
        clearTimeout(t);
        t = setTimeout(() => {
            if (!win || win.isDestroyed()) return;
            const [width, height] = win.getSize();
            remember({ width, height });
        }, 400);
    };
    win.on('resize', size);
    win.on('closed', () => { win = null; });

    shotWindow(win);
}

/// 監視しているフォルダの一覧（保存ディレクトリ → 監視）。保存ディレクトリはいくつでもよい（依頼 511）。
/// 別の端末やほかのアプリで変更されたノートを、開き直さずに画面へ反映するために使う。
const eyes = new Map();

/// ビルドの種類を返す（依頼 602）。`'office'`（会社向け）では、外部のネットワークに接続する同期と共有の機能を表示しない。
/// 環境変数 `AMBER_EDITION` を優先し、無い場合は `scripts/pack.js` が配布物に書いた `edition.json` を読む。
function edition() {
    const want = String(process.env.AMBER_EDITION || '').trim();
    if (want) return want;
    try {
        const got = JSON.parse(fs.readFileSync(path.join(__dirname, 'edition.json'), 'utf8'));
        return String(got.edition || 'full');
    } catch {
        return 'full';                        // edition.json が無い場合は通常のビルド
    }
}

/// `roots`（1つか配列）のフォルダを監視し、含まれないフォルダの監視は終了する。
/// 監視できないフォルダがある場合は、同梱先の crmaine も判断できるように `{ ok: false, why }` を返す（依頼 353）。
function watch(roots) {
    const want = (Array.isArray(roots) ? roots : [roots]).filter(Boolean);
    for (const [dir, w] of eyes) {
        if (want.includes(dir)) continue;
        try { w.close(); } catch { /* 既に閉じている */ }
        eyes.delete(dir);
    }
    let bad = null;
    for (const dir of want) {
        if (eyes.has(dir)) continue;
        const got = watchOne(dir);
        if (got !== true && !bad) bad = got;
    }
    return bad || true;
}

function watchOne(root) {
    if (!root || !fs.existsSync(root)) return { ok: false, why: 'そのフォルダがありません' };
    let hold = null;
    // 変更されたファイルのパス。描画プロセスに渡し、変更されたノートだけを読み直せるようにする。
    let moved = new Set();
    try {
        // 下の階層の変更も検出するために、`recursive` を指定する。
        // 監視できない環境では例外が発生し、`catch` の処理が理由を返す。
        const w = fs.watch(root, { recursive: true, persistent: false }, (_kind, name) => {
            // amber 自身の一時ファイルの変更では通知しない。
            if (name && /(^|[\\/])\.|\.tmp$|~$/.test(name)) return;
            // OS によっては、ファイル名が渡されないことがある。名前が1つも無い場合は空の一覧を送り、
            // 描画プロセスにフォルダ全体を読み直させる。
            if (name) moved.add(path.join(root, name));
            clearTimeout(hold);
            hold = setTimeout(() => {
                const names = [...moved];
                moved = new Set();
                if (win && !win.isDestroyed()) win.webContents.send('amber:changed', names);
            }, 400);
        });
        w.on('error', () => { eyes.delete(root); });
        eyes.set(root, w);
        return true;
    } catch (e) {
        // ネットワーク越しなどの監視できないフォルダでも、フォルダは開く。外部での変更は、開き直すと反映される。
        console.error('フォルダを監視できません:', e.message);
        return { ok: false, why: e.message };
    }
}

/// ノートの読み書き（core）・設定・サンプルのノートとテンプレートの受信処理を登録する。
function registerCore() {
ipcMain.handle('amber:call', async (_e, method, params) => engine.call(method, params));
ipcMain.handle('amber:recall', () => ({ root: firstRoot(), ...recall() }));
ipcMain.handle('amber:appVersion', () => app.getVersion());
ipcMain.handle('amber:edition', () => edition());
// 描画プロセスが指定した保存ディレクトリを監視する（1つでも配列でもよい）。
ipcMain.handle('amber:watch', (_e, roots) => watch(roots));
/// サンプルのノートを、指定された場所に作成する。同じ名前のファイルは上書きしない。
ipcMain.handle('amber:welcome', (_e, root) => {
    const from = path.join(__dirname, '..', 'packaging', 'welcome');
    if (!fs.existsSync(from)) throw new Error('サンプルが入っていません');
    let put = 0;
    for (const at of walk(from)) {
        const to = path.join(root, path.relative(from, at));
        if (fs.existsSync(to)) continue;
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(at, to);
        put++;
    }
    return { put };
});
/// サンプルのテンプレートを、保存場所の「テンプレート」フォルダに作成する（依頼 506）。上書きはしない。
ipcMain.handle('amber:templates', (_e, root) => {
    const from = path.join(__dirname, '..', 'packaging', 'templates');
    if (!fs.existsSync(from)) throw new Error('サンプルのテンプレートが入っていません');
    const dir = path.join(root, 'テンプレート');
    fs.mkdirSync(dir, { recursive: true });
    let put = 0;
    for (const name of fs.readdirSync(from).filter((n) => n.endsWith('.md')).sort()) {
        const to = path.join(dir, name);
        if (fs.existsSync(to)) continue;
        fs.copyFileSync(path.join(from, name), to);
        put++;
    }
    return { put, dir };
});
ipcMain.handle('amber:remember', (_e, patch) => remember(patch));
}

/// Google Drive とグループカレンダーの受信処理を登録する。
function registerDrive() {
// Google Drive との接続（`drive.js`）。キーは `safeStorage` で暗号化し、暗号化できない環境では保存しない。
// 試験では、環境変数 `AMBER_DRIVE_URL` の URL に接続し、`AMBER_DRIVE_TOKEN` のキーを使う。
const fakeAt = process.env.AMBER_DRIVE_URL || '';
const drive = createDrive({
    open: (url) => shell.openExternal(url),
    by: os.hostname().replace(/\.local$/, '') || 'Mac',
    ...(fakeAt ? { tokenUrl: fakeAt + '/token', authUrl: fakeAt + '/auth', revokeUrl: fakeAt + '/revoke',
                   aboutUrl: fakeAt + '/about', apiUrl: fakeAt } : {}),
    ...(process.env.AMBER_DRIVE_TOKEN ? { fakeToken: process.env.AMBER_DRIVE_TOKEN } : {}),
    vault: {
        dir: app.getPath('userData'),
        encrypt: (text) => {
            if (!safeStorage.isEncryptionAvailable()) throw new Error('この環境ではキーを暗号化して保存できません');
            return safeStorage.encryptString(text);
        },
        decrypt: (buf) => safeStorage.decryptString(Buffer.from(buf)),
    },
});
// グループカレンダー（依頼 525）。キーは Drive と同じものを使う。
const gcal = createCal({
    token: () => drive.token(),
    ...(fakeAt ? { apiUrl: fakeAt + '/cal' } : {}),
});

/// グループカレンダーを作成する。必要な場合は、サインインと権限の追加も続けて行う。
/// 失敗した場合は、画面に表示する文言を `{ error }` で返す。
ipcMain.handle('amber:calMake', async (_e, name) => {
    try {
        if (!drive.grants(CAL_SCOPE)) {
            // まだ Google に接続していない場合は、2つの権限をまとめて要求する。
            // サインインとカレンダーの許可で、ブラウザを2回開かずに済むようにするためである。
            const want = drive.account().signedIn ? CAL_SCOPE : SCOPE + ' ' + CAL_SCOPE;
            const got = await drive.signIn({ scope: want });
            if (got.error) return got;
            if (!drive.grants(CAL_SCOPE)) {
                return { error: 'カレンダーへのアクセスが許可されませんでした' };
            }
        }
        return await gcal.make(name);
    } catch (e) {
        return { error: e.message };
    }
});
ipcMain.handle('amber:calGet', async (_e, id) => {
    try { return await gcal.get(id); } catch (e) { return { error: e.message }; }
});
ipcMain.handle('amber:calDrop', async (_e, id) => {
    try { return await gcal.drop(id); } catch (e) { return { error: e.message }; }
});
/// 招待のために、Google カレンダーの共有設定の画面を開く。
/// amber から直接招待するには、Google の審査が必要な権限を使うことになるためである。
ipcMain.handle('amber:calShare', (_e, id) => shell.openExternal(shareUrl(id)));

ipcMain.handle('amber:driveSignIn', (_e, want) => drive.signIn(want || {}));
ipcMain.handle('amber:driveSignOut', () => drive.signOut());
ipcMain.handle('amber:driveAccount', () => drive.account());
ipcMain.handle('amber:driveList', () => drive.list());
ipcMain.handle('amber:driveSnapshot', () => drive.snapshot());
ipcMain.handle('amber:driveInvite', async (_e, args) => {
    try { return await drive.invite(args || {}); } catch (e) { return { error: e.message }; }
});
ipcMain.handle('amber:driveUpload', (_e, args) => drive.upload(args));
ipcMain.handle('amber:driveDownload', (_e, id) => drive.download(id));
// 画像（依頼 497）。画像のデータは描画プロセスを通さず、メインプロセスで読み込んでアップロード・ダウンロードする。
ipcMain.handle('amber:driveUploadFile', async (_e, { rel, file, print, id }) => {
    const bytes = await fs.promises.readFile(String(file));
    return drive.upload({ rel, bytes, print, id });
});
ipcMain.handle('amber:driveDownloadFile', async (_e, { id, to }) => {
    const bytes = await drive.downloadBytes(id);
    const at = String(to);
    await fs.promises.mkdir(path.dirname(at), { recursive: true });
    // 一時ファイルに書いてから名前を変更する。途中で中断しても、不完全な画像を残さないため。
    const tmp = at + '.amber-part';
    await fs.promises.writeFile(tmp, bytes);
    await fs.promises.rename(tmp, at);
    return { ok: true, bytes: bytes.length };
});
ipcMain.handle('amber:driveTrash', (_e, id) => drive.trash(id));
ipcMain.handle('amber:driveRename', (_e, args) => drive.rename(args));
}

/// クラウドのフォルダの一覧と、OneNote の取り込みの受信処理を登録する。
function registerClouds() {
// クラウドのフォルダの一覧を返す。利用者が、長いパスを入力せずに保存場所を選べるようにするためである。
ipcMain.handle('amber:clouds', () => clouds());

// OneNote の取り込みは、別のエンジンで実行する（依頼 621）。エンジンは要求を1件ずつ処理するため、
// 同じエンジンで `.onepkg` を読むと、ノートの取得と保存が待たされる。`onenote_close` の後に停止する。
ipcMain.handle('amber:onenote', async (_e, method, params) => {
    if (!oneEngine || oneEngine.gone) oneEngine = new Engine();
    const mine = oneEngine;
    try {
        return await mine.call(method, params);
    } finally {
        if (method === 'onenote_close') {
            mine.stop();
            if (oneEngine === mine) oneEngine = null;
        }
    }
});
}

/// フォルダとファイルの選択・表示・利用者名の受信処理を登録する。
function registerPickers() {
/// 利用者のドキュメント・ダウンロード・デスクトップのパスを返す。
/// 会社の Windows ではドキュメントが OneDrive の下にある場合があるため、OS に問い合わせる。
ipcMain.handle('amber:knownDirs', () => {
    // 試験と撮影の際は、試験用のホームフォルダ（`AMBER_TEST_HOME`）の下を返す。
    const get = TEST_HOME
        ? (k) => testDirs(TEST_HOME)[k]
        : (k) => { try { return app.getPath(k); } catch { return ''; } };
    return { documents: get('documents'), downloads: get('downloads'), desktop: get('desktop'), sep: path.sep };
});

// 指定された場所を、Finder かエクスプローラーで、選択した状態で表示する。
ipcMain.handle('amber:reveal', (_e, at) => {
    // 区切り文字をそろえる。`showItemInFolder` は、受け付けないパスでも例外を出さずに何もしないためである。
    const target = osPath(at);
    if (!target) return false;
    try { shell.showItemInFolder(target); return true; } catch { return false; }
});

// 利用者名の初期値として、OS の利用者名を返す。
ipcMain.handle('amber:userName', () => {
    try { return os.userInfo().username || ''; } catch { return ''; }
});

ipcMain.handle('amber:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win, {
        title: 'ノートの保存場所を選択',
        properties: ['openDirectory', 'createDirectory'],
    });
    return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('amber:pickFile', async (_e, filters) => {
    const r = await dialog.showOpenDialog(win, {
        properties: ['openFile'],
        filters: filters || [],
    });
    return r.canceled ? null : r.filePaths[0];
});
/// 複数のファイルを選択できるダイアログを開く。ほかのアプリからまとめて取り込むときに使う。
ipcMain.handle('amber:pickFiles', async (_e, filters) => {
    const r = await dialog.showOpenDialog(win, {
        properties: ['openFile', 'multiSelections'],
        filters: filters || [],
    });
    return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('amber:saveAs', async (_e, name) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: name });
    return r.canceled ? null : r.filePath;
});
}

/// リンクを開く・Web のページを読む・ファイルを読む受信処理を登録する。
function registerWeb() {
/// 表示画面の中のリンクを、既定のブラウザで開く。ウィンドウがノートから別のページへ移ることを防ぐためである。
/// 端末のファイルやプログラムをリンクから開かせないため、`http` と `https` だけを受け付ける。
ipcMain.handle('amber:openLink', (_e, url) => {
    try {
        const u = new URL(String(url));
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        shell.openExternal(u.href);
        return true;
    } catch {
        return false;
    }
});
/// 利用者が入力した URL のページを1件取得する（依頼 421）。`http` と `https` だけを受け付け、8MB を超える場合は返さない。
/// 描画プロセスから外部へ接続させないため、メインプロセスで取得する。
ipcMain.handle('amber:fetchPage', async (_e, url, want) => {
    let u;
    try {
        u = new URL(String(url));
    } catch {
        return { error: 'URL の形になっていません' };
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return { error: 'http または https の URL のみ取り込めます' };
    }
    const stop = AbortSignal.timeout(15000);
    try {
        const r = await fetch(u.href, {
            signal: stop,
            redirect: 'follow',
            headers: {
                // User-Agent の無い要求を拒否するサイトがあるため、アプリの名前とバージョンを送る。
                'User-Agent': 'amber/' + app.getVersion() + ' (+markdown clipper)',
                Accept: want === 'calendar'
                    ? 'text/calendar,text/plain'
                    : 'text/html,application/xhtml+xml',
            },
        });
        if (!r.ok) return { error: r.status + ' ' + (r.statusText || '') };
        const kind = r.headers.get('content-type') || '';
        // 取得する対象によって、受け付ける Content-Type を変える。予定表を `text/plain` で返すサイトもあるためである。
        // 内容の形式が正しいかどうかは、core が判断する。
        const ok = want === 'calendar'
            ? /calendar|text\/plain|octet-stream/i.test(kind) || !kind
            : /html|xml/i.test(kind);
        if (!ok) {
            return { error: (want === 'calendar' ? '予定表ではありません（' : 'ページではありません（')
                + kind + '）' };
        }
        const buf = await r.arrayBuffer();
        const CAP = 8 * 1024 * 1024;
        if (buf.byteLength > CAP) return { error: '大きすぎます（8MB まで）' };
        // 文字コードは、ページの指定を優先する。日本語のページには Shift_JIS のものがあるためである。
        const said = /charset=["']?([\w-]+)/i.exec(kind)?.[1];
        const head = new TextDecoder('utf-8').decode(buf.slice(0, 4096));
        const meta = /charset=["']?([\w-]+)/i.exec(head)?.[1];
        let html;
        try {
            html = new TextDecoder(said || meta || 'utf-8').decode(buf);
        } catch {
            html = new TextDecoder('utf-8').decode(buf);
        }
        return { html, url: r.url || u.href };
    } catch (e) {
        return { error: e.name === 'TimeoutError' ? '待っても応答がありません' : e.message };
    }
});
/// 指定されたファイルの内容を base64 で返す。読めない場合は null を返す。
/// 取り込むファイルのほか、ノートに書かれた画像の読み込みにも使う。
ipcMain.handle('amber:fileBytes', async (_e, file) => {
    try {
        const b = await fs.promises.readFile(String(file));
        return { b64: b.toString('base64'), ext: path.extname(String(file)).slice(1) };
    } catch (e) {
        return null;
    }
});
}

/// Mac の予定表（amber-cal）の受信処理を登録する。
function registerCal() {
/// 補助プログラム（`amber-cal`）で Mac の予定表を読み書きし、JSON の応答を返す（依頼 462）。
/// Electron から EventKit を呼び出せないためである。Mac 以外では、エラーの文言を返す。
ipcMain.handle('amber:cal', async (_e, args) => {
    if (process.platform !== 'darwin') return { error: 'この環境には予定表がありません' };
    const exe = calPath();
    if (!exe) return { error: 'Mac の予定表を読み書きするプログラム（amber-cal）が見つかりません。ambər をインストールし直してください' };
    // 試験では「amber 試験」の予定表だけを読み書きさせる（依頼 757）。利用者の予定表に、試験の予定を登録しないためである。
    // 制限は、`amber-cal` が環境変数 `AMBER_CAL_ONLY` を参照して行う。
    const env = TEST_HOME ? { ...process.env, AMBER_CAL_ONLY: 'amber 試験' } : process.env;
    return new Promise((done) => {
        execFile(exe, (args || []).map(String), { timeout: 60000, env }, (bad, out) => {
            if (bad && !out) { done({ error: bad.message }); return; }
            try {
                done(JSON.parse(String(out).trim().split('\n').pop()));
            } catch {
                done({ error: '応答を読み取れません' });
            }
        });
    });
});

}

/// ゴミ箱・書き出し・通知・クリップボードの受信処理を登録する。
function registerSystem() {
/// ファイルかフォルダをゴミ箱へ移す。完全に削除する core の `delete` は、ゴミ箱へ移せない場合だけ使う。
/// 成功した場合は `true`、失敗した場合は、利用者が対処できるように理由を `{ ok: false, why }` で返す。
ipcMain.handle('amber:trash', async (_e, at) => {
    const target = osPath(at);
    if (!target) return { ok: false, why: '削除する対象のパスが指定されていません' };
    try {
        await shell.trashItem(target);
        return true;
    } catch (e) {
        console.error('ゴミ箱へ入れられません:', e.message);
        return { ok: false, why: e.message };
    }
});

/// 以前の版の内容などを確認するためのファイルを、一時フォルダに作成し、パスを返す。
ipcMain.handle('amber:scratch', async (_e, name, text) => {
    const dir = path.join(os.tmpdir(), 'amber-peek-' + process.pid);
    await fs.promises.mkdir(dir, { recursive: true });
    const at = path.join(dir, String(name).replace(/[/\\:]/g, '-'));
    await fs.promises.writeFile(at, String(text), 'utf8');
    return at;
});

/// 文字をファイルに書き出す。描画プロセスが任意の場所に書き込めないように、保存先は利用者がダイアログで選択する。
ipcMain.handle('amber:saveText', async (_e, name, text) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: String(name) });
    if (r.canceled || !r.filePath) return null;
    await fs.promises.writeFile(r.filePath, String(text), 'utf8');
    return r.filePath;
});

/// 表示画面の内容を PDF に出力する。左の列と一覧を含めないように、表示しない別のウィンドウに読み込んで印刷する。
/// data: の URL は Chromium が空のページにする場合があるため、一時ファイルを読み込ませる。
ipcMain.handle('amber:savePDF', async (_e, name, html) => {
    const r = await dialog.showSaveDialog(win, { defaultPath: String(name) });
    if (r.canceled || !r.filePath) return null;
    const tmp = path.join(app.getPath('temp'), `amber-${Date.now()}.html`);
    await fs.promises.writeFile(tmp, String(html), 'utf8');
    const sheet = new BrowserWindow({
        show: false,
        webPreferences: { offscreen: true, javascript: false },
    });
    try {
        await sheet.loadFile(tmp);
        const pdf = await sheet.webContents.printToPDF({
            printBackground: true,
            margins: { marginType: 'custom', top: 0.6, bottom: 0.6, left: 0.6, right: 0.6 },
        });
        await fs.promises.writeFile(r.filePath, pdf);
    } finally {
        sheet.destroy();
        fs.promises.unlink(tmp).catch(() => {});
    }
    return r.filePath;
});

/// 通知を表示する。通知できるのは、デスクトップ版の起動中だけである。
ipcMain.handle('amber:ring', (_e, title, body) => {
    if (!Notification.isSupported()) return false;
    new Notification({ title: String(title), body: String(body) }).show();
    return true;
});

ipcMain.handle('amber:clipboardImage', () => {
    const img = clipboard.readImage();
    if (img.isEmpty()) return null;
    return { b64: img.toPNG().toString('base64'), ext: 'png' };
});
}

app.whenReady().then(() => {
    // サンプルは、一覧を問い合わせられる前に作成する。後から作成すると、最初の一覧が空のまま表示されるため。
    seedWelcome();
    engine = new Engine();
    registerCore();
    registerDrive();
    registerClouds();
    registerPickers();
    registerWeb();
    registerCal();
    registerSystem();
    if (process.platform === 'darwin' && app.dock) {
        try {
            const img = nativeImage.createFromPath(DOCK_ICON);
            if (img.isEmpty()) throw new Error(`画像を読み込めません: ${DOCK_ICON}`);
            app.dock.setIcon(img);
        } catch (e) {
            // Dock のアイコンを設定できなくても、デスクトップ版の起動は続ける。
            console.error('Dock のアイコンを設定できませんでした:', e.message);
        }
    }
    makeWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) makeWindow();
    });
});

app.on('window-all-closed', () => {
    if (engine) engine.stop();
    if (oneEngine) oneEngine.stop();
    if (process.platform !== 'darwin') app.quit();
});
