'use strict';
// amber のデスクトップ版のメインプロセス。
//
// **このファイルが管理するのは3 つだけである**: ウィンドウ、エンジンの子プロセス、設定ファイル（`amber.json`）。
// ファイラの機能（ペイン・シェル・アーカイブ）は取り込まない。
// amber は 2画面ファイラではなく、不要な機能を取り込むとコードが増えて保守しにくくなるため。

const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeTheme,
        nativeImage, shell, Notification, safeStorage, powerSaveBlocker } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { execFile } = require('node:child_process');
const { Engine } = require('./engine');
const { createDrive, SCOPE, CAL_SCOPE } = require('./drive');
const { createCal, shareUrl } = require('./gcal');

/// OS の機能（ごみ箱・エクスプローラ）へ渡す前に、パスの区切り文字を揃える（依頼 714）。
///
/// **Windows のごみ箱は、区切り文字が混ざったパスを受け付けない。** 画面の側は
/// 保存ディレクトリと中のパスを `/` で連結するため、Windows では
/// `C:\Users\tP41927\Documents\OneNote/次期情報` という形になる。
/// ファイルの読み書きはこの形でも成功する（Node も Rust も受け付ける）。
/// ごみ箱へ移す操作だけが、エラーを出さずに何もしないため。
///
/// 区切り文字は、環境ではなく**そのパスが使っている形式**に合わせる。
/// crmaine では、Windows のパスを別の OS の画面で扱うことがあるため。
///
/// **空のパスは空のまま返す。** `path.normalize('')` は `.`（現在のディレクトリ）になり、
/// ごみ箱へ渡すと作業中のディレクトリが削除されるため。
function osPath(at) {
    const s = String(at == null ? '' : at);
    if (!s.trim()) return '';
    return /^[a-z]:[\\/]|^\\\\/i.test(s) ? s.replace(/\//g, '\\') : s;
}

/// 試験と画面の撮影に使うホームフォルダ（`AMBER_TEST_HOME`・依頼 717）。
/// **この環境変数が設定されている場合のみ**、設定ファイル（`userData`）・ドキュメント・
/// ダウンロード・デスクトップ・初回起動時の保存場所・クラウドのフォルダを、このフォルダの下に向ける。
///
/// macOS の Electron は、`$HOME` を変更しても `appData` と `documents` の場所を変えない。
/// そのため、この設定が無いと、試験と撮影が利用者の本物の `amber.json` を読み書きするため。
/// 本物を退避して試験後に戻す方法では、試験が途中で異常終了すると元に戻らない。
///
/// フォルダの構成は crmaine（`CRMAINE_RECORD_HOME`）と同じにしてある。
/// 同じホームフォルダを渡すと、crmaine に同梱された amber と単体の amber が、
/// 同じ試験用の `amber.json` を参照するため（本番と同じ関係になる）:
///
/// ```text
/// <ホームフォルダ>/appData/amber/amber.json
/// <ホームフォルダ>/Documents ・ <ホームフォルダ>/Downloads ・ <ホームフォルダ>/Desktop
/// ```
///
/// **設定されていない場合は、従来どおり OS に問い合わせる。**
/// 会社の Windows では、ドキュメントが OneDrive の下に移されていることがあるため。
///
/// **絶対パスでない場合は起動しない。** 値を書き間違えたまま、通知せずに
/// 本物のホームフォルダで試験が実行されることを防ぐため。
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

// **名前を先に決める。** アプリの名前が `userData` の場所を決めるため、
// 決めないと設定が `.../Electron/` に保存され、Electron を使う他のアプリと
// 同じ保存領域を共有することになるため。
//
// **画面に表示する名前は `ambər` とし、保存領域（`userData`）のフォルダ名は `amber` のままにする。**
//
// アプリの名前を変えると `userData` の場所も変わる。すると `.../amber/amber.json` に
// 保存した設定（保存場所・見た目・ウィンドウの大きさ・サンプルを作成したか）が読まれなくなり、
// 利用者には**初回起動時の画面**が表示される。一覧は空になり、サンプルが再び作成される。
//
// そのため、`userData` の場所を先に固定してから、名前を変更する。内部の名前は変えない
// （依頼 148 の決定。設定キーとバンドル ID は変更しない）。
//
// **試験と撮影の際は、保存領域を試験用のホームフォルダに置く**（`AMBER_TEST_HOME`・上の註）。
app.setPath('userData', path.join(TEST_HOME ? testDirs(TEST_HOME).appData : app.getPath('appData'), 'amber'));
app.setName('ambər');
// **総ざらいの実行中は、macOS の App Nap でアプリを停止させない。**
// 試験用のアプリは利用者のアプリの後ろに隠れるため、App Nap で描画プロセスが停止し、
// 試験の項目の途中で応答が返らなくなるため。
// 利用者の操作では有効にならない。総ざらい（`walk.sh`）だけが環境変数 `AMBER_AWAKE` を設定する。
if (process.env.AMBER_AWAKE) {
    app.whenReady().then(() => powerSaveBlocker.start('prevent-app-suspension'));
}

/// **会社向けのビルドでは、GPU による描画を無効にする**（本人の決定）。
///
/// 仮想の端末（AVD など）では、GPU の描画機能が途中で使えなくなることがある。
/// その場合、amber は動作しているのに画面が真っ黒になる。
/// よく報告されている不具合で、報告されている回避策はどれも GPU による描画を無効にすることである。
///
/// **会社の端末はたいてい仮想の端末である**ため、初期設定で無効にする。
/// 図の多い画面は少し遅くなるが、画面が真っ黒になるより影響が小さいため。
///
/// **`whenReady` より前に呼び出す。** 後から呼び出しても反映されないため。
/// 通常の版は従来どおりとする。通常の版で試す場合は `amber.exe --disable-gpu` で起動する。
if (edition() === 'office') app.disableHardwareAcceleration();

/// 起動時に渡された `.md` は、**単発のエディタで**開く。
///
/// ファイルは次の二つの経路で渡される:
///
///   * `amber note.md`（`npm start -- note.md` も含む）。`process.argv` で受け取る
///   * Finder の「このアプリケーションで開く」。`open-file` で受け取る（mac のみ。
///     **`whenReady` より先に発生することがある**ため、受け取った順に保持しておく）
///
/// 保存場所は変更しない。ファイルを1つ開くたびに一覧が入れ替わると、
/// 利用者には「さっきまでのノートが消えた」ように見えるため。
const guests = [];
/// **拡張子で拒否しない**（依頼 668）。読めるかどうかは core が判断するため。
/// 起動オプション（`--disable-gpu` など）と、`.` で始まる隠しファイルは対象にしない。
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

/// アプリのアイコン。`packaging/amber_icon.py` が生成したもの。
///
/// **macOS では、ウィンドウの `icon` は反映されない。** Dock のアイコンは、パッケージを
/// 作成したときの `.icns` が使われる。ソースから起動している間は Electron のアイコンが
/// 表示されたままになるため、`dock.setIcon` で上書きする。Windows と Linux ではウィンドウの `icon` が反映される。
///
/// Dock にだけ別の画像を渡すのは**余白のため**である。Apple の規定では、1024 画素のうち
/// 絵は 824 画素で、周囲の 100 画素は空けておく。余白の無い `amber.png` を Dock に置くと、
/// 隣のアイコンより一回り大きく見えるため。
///
/// `.icns` ではなく PNG を使うのは、**Electron が `.icns` を読めない**ためである。
/// `createFromPath` は通知せずに空の画像を返し、`setIcon` はエラーを出さずに何もしない。
/// そのため、空かどうかを下の処理で確認する。
const ICON = path.join(__dirname, '..', 'packaging', 'amber.png');
const DOCK_ICON = path.join(__dirname, '..', 'packaging', 'amber-dock.png');

let win = null;
let engine = null;
/// OneNote を取り込む間だけ起動する、2つ目のエンジン（依頼 621）。
let oneEngine = null;

/// この Mac の予定表を読み書きする道具（`amber-cal`）のパスを返す。
/// **配布物では、`main.js` と同じフォルダにある。** ソースから起動する場合は `target/mac/` の下にある。
function calPath() {
    const beside = path.join(__dirname, 'amber-cal');
    if (fs.existsSync(beside)) return beside;
    const built = path.join(__dirname, '..', 'target', 'mac', 'amber-cal');
    return fs.existsSync(built) ? built : null;
}

/// 設定ファイルの場所。**設定はノートの中には書かない。**
/// ノートはただの Markdown なので、同期先の別の端末で開いた際に、デスクトップ版の設定が混ざらないようにするため。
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
        // **一時ファイルに書いてから置き換える**（依頼 681）。直接書くと、書いている途中に
        // 読み込んだ側が `{}` を受け取り、次の書き込みで保存場所・見た目の設定がすべて消えるため。
        // crmaine の amber モードと同時に開いている場合は、この競合が起きやすくなる。
        const tmp = `${STATE}.${process.pid}.part`;
        fs.writeFileSync(tmp, JSON.stringify(now, null, 2));
        fs.renameSync(tmp, STATE);
    } catch (e) {
        // 設定を保存できなくても、デスクトップ版を終了させない。保存できないのは不便だが、使い続けることはできるため。
        console.error('設定を保存できませんでした:', e.message);
    }
    return now;
}

/// この端末にあるクラウドのフォルダの一覧を返す。**実際に存在するフォルダだけを返す。**
///
/// 導入していないサービスを表示すると、押下した利用者は「導入すれば使える」のか
/// 「amber が壊れている」のかを区別できないため。
///
/// macOS 12 以降では、クラウドのサービスは**すべて `~/Library/CloudStorage` の下にある**
/// （Dropbox・Google Drive・OneDrive）。従来の `~/Dropbox` が残っている環境もあるため、
/// 両方を確認し、同じ場所は一度だけ返す。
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

/// 初回起動時の保存場所を返す。
///
/// **`~/Documents/cian` が既にある場合は、そのフォルダを使う。** amber が cian から
/// 分かれる前から、利用者のノートはそこにあるため。無い場合は `~/Documents/amber` を作成する。
function firstRoot() {
    // 試験と撮影の際は、試験用のホームフォルダのドキュメントを使う。**ここで切り替えないと、
    // 試験用のホームフォルダを渡しても本物の `~/Documents/cian` が開き**、撮影した画面に
    // 本物のノート一覧が表示されるため。
    const docs = TEST_HOME ? testDirs(TEST_HOME).documents : path.join(os.homedir(), 'Documents');
    const old = path.join(docs, 'cian');
    if (fs.existsSync(old) && fs.statSync(old).isDirectory()) return old;
    const fresh = path.join(docs, 'amber');
    fs.mkdirSync(fresh, { recursive: true });
    return fresh;
}

/// 初回起動時に、サンプルのノートを保存場所に作成する。**空の一覧を表示しないためである。**
///
/// 一覧が空だと、Markdown を知らない利用者は「何ができるのか」を知る手がかりが無い。
/// 説明を読ませるより、**読めて・押下できて・書き換えられるノートが最初から入っている**
/// ほうが早く理解できるため（Inkdrop も同じ方式である）。
///
/// 作成は一度だけとする。**利用者が削除したサンプルは再び作成しない。**
/// 削除したものが起動のたびに再び現れると、利用者の操作を無視することになるため。
/// そのため「一覧が空かどうか」ではなく「**作成したことがあるか**」（設定の `seeded`）で判断する。
/// 作成した直後にすべて削除して終了した場合も、次の起動では作成しない。
function seedWelcome() {
    if (recall().seeded) return;
    const from = path.join(__dirname, '..', 'packaging', 'welcome');
    // サンプルが同梱されていない配布物もある（同梱の方法による）。
    // その場合は **`seeded` を記録せずに戻る。** 記録すると、後でサンプルを同梱した版で作成できなくなるため。
    if (!fs.existsSync(from)) return;
    const root = recall().root || firstRoot();
    try {
        // **既にノートがある場合は作成しない。** `~/Documents/cian` を引き継いだ利用者や、
        // 保存場所を自分のフォルダに設定した利用者の一覧に、サンプルが混ざるのは不要なため。
        // その場合も「作成した」と記録する。後で一覧を空にした際に、サンプルが再び現れないようにするため。
        if (!hasNotes(root)) {
            for (const at of walk(from)) {
                const to = path.join(root, path.relative(from, at));
                // **上書きはしない。** 同じ名前の利用者のノートを消す処理を作らないため。
                if (fs.existsSync(to)) continue;
                fs.mkdirSync(path.dirname(to), { recursive: true });
                fs.copyFileSync(at, to);
            }
            console.log('サンプルのノートを作成しました:', root);
        }
        // `seeded` は**作成を終えてから**記録する。途中で失敗した場合に、次の起動でもう一度
        // 試せるようにするため（既にあるファイルは飛ばすので、二重には作成されない）。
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
    // **表示画面の文字を保存できない状態で閉じる場合は、確認する**（PAPER.ja.md 六章の戊）。
    // 描画プロセスが `beforeunload` で閉じるのを止めたときに呼ばれる。閉じると画面にだけある文字が失われるため。
    win.webContents.on('will-prevent-unload', (e) => {
        const r = dialog.showMessageBoxSync(win, {
            type: 'warning',
            buttons: ['閉じる', 'やめる'],
            defaultId: 1,
            cancelId: 1,
            message: '閉じると、入力した文字が失われます。文字をコピーしましたか。',
        });
        if (r === 0) e.preventDefault();
    });
    // **描画プロセスの警告と例外を、ターミナルにも出力する。**
    //
    // この処理が無いと、読み込みの途中で例外が発生した場合にウィンドウが真っ白になるだけで、
    // ターミナルには何も表示されない。開発者ツールを開くまで原因が分からないため。
    win.webContents.on('console-message', (_e, level, message, line, at) => {
        if (level < 2) return;                 // 0=log 1=info 2=warning 3=error
        console.error(`[ウィンドウ] ${message}` + (at ? `  (${at}:${line})` : ''));
    });
    // **描画プロセスが終了した場合は、その理由をターミナルに出力する。**
    // この処理が無いと、異常終了したのか、メモリを使い切ったのかがどこにも記録されないため。
    // 総当たりのような長い試験の途中で、ウィンドウが通知せずに消えることがある。
    win.webContents.on('render-process-gone', (_e, why) => {
        console.error(`[ウィンドウ] 描く側が消えました: ${why.reason} (exit ${why.exitCode})`);
    });
    // **GPU のプロセスなどの子プロセスが終了した場合は、その記録を出力する**（本人の依頼）。
    //
    // 記録が無いと、画面が真っ黒になった際に、描画プロセスが終了したのか、
    // 画面の更新だけが止まったのかを後から区別できないため。
    // 会社の Windows では原因を調べる手段が少ないため、ここで出力する。
    app.on('child-process-gone', (_e, why) => {
        console.error(`[ウィンドウ] ${why.type} が消えました: ${why.reason}`
            + (why.exitCode === undefined ? '' : ` (exit ${why.exitCode})`)
            + (why.serviceName ? ` / ${why.serviceName}` : ''));
    });
    // **ウィンドウが前面に戻った際に、画面を描き直させる**（本人の報告「ほかのアプリを使って
    // から amber に戻したら、画面が真っ黒になった」）。
    //
    // **この症状では、描画プロセスは動作していて、画面の更新だけが止まっている。**
    // ウィンドウが隠れている間に描画先を失い、戻しても描き直さないことがある。
    // Electron と Chromium の既知の不具合で、macOS と Windows の両方で報告がある
    // （electron#27765・#39572・#42378 ほか）。回避策はどれも、ウィンドウの大きさを変えて
    // 描き直させることである。`invalidate` は描き直しを明示的に要求する関数である。
    //
    // **通常は見た目に影響しない。** 既に描画済みの画面を描き直しても、表示は変わらないため
    // （実行するのはアプリを切り替えたときの1回だけ）。
    //
    // **これだけでは直らない場合がある。** 仮想の端末（AVD など）では、GPU の描画機能
    // そのものが使えなくなることがある。その場合は `amber.exe --disable-gpu` で起動し、
    // CPU で描画させる（下の `child-process-gone` の出力で、そうなったかどうかを確認できる）。
    win.on('focus', () => { try { win.webContents.invalidate(); } catch { /* 閉じかけ */ } });
    // 隠れていたウィンドウが表示された場合も、同様に描き直させる。
    win.on('show', () => { try { win.webContents.invalidate(); } catch { /* 閉じかけ */ } });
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

    // 画面を撮影して終了する。**環境変数 `AMBER_SHOT` が無い場合は何もしない。**
    // 開発者が画面を目で確認するための入口で、利用者の操作では使われない。
    // 1枚撮影できれば「起動したか」「どう見えるか」を確認できる。
    if (process.env.AMBER_SHOT) {
        win.webContents.once('did-finish-load', () => {
            setTimeout(async () => {
                try {
                    // **撮影の前に、スクリプトを1つ実行できる**（`AMBER_DO`）。
                    // 押下して表示されるもの（ダイアログなど）は、押下しないと撮影できないため。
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

/// ノートのフォルダの変更を監視する。
///
/// **このアプリは、同じフォルダを複数の端末で編集することを前提にしている。**
/// 監視しないと、外から書き換えたファイルはデスクトップ版を開き直すまで表示されない。
/// たとえば iPhone で書いた一行が Mac に表示されず、同期していないように見えるため。
///
/// 変更の内容は細かく解析しない。**変更があったことと変わったファイル名だけを伝え、
/// 一覧の再読み込みは描画プロセスが行う。** どのファイルがどう変わったかを OS ごとに
/// 解析すると、イベントの抜けと重複の両方に対応する必要があるため。
///
/// 通知はまとめて一度だけ送る。1回の保存は数十のイベント（書き込み・名前の変更・
/// 属性の変更）になるため、そのたびに再読み込みすると入力中に一覧が何度も動くため。
/// 監視の一覧（保存ディレクトリ → 監視）。**保存ディレクトリはいくつでもよい**（依頼 511）。
const eyes = new Map();

/// **どの版か**を返す（依頼 602・本人「会社でビルドする際には、同期に関する
/// 機能や表示はすべてクローズにしたい」）。
///
/// `'office'` の場合は、外のネットワークに接続する機能（Google Drive の同期・
/// Google カレンダー・グループ共有）を**画面に表示しない。** 会社の端末は外のネットワークに
/// 接続できず、接続できたとしても会社のノートを外へ送るには別の承認が必要なため。
/// 使えない機能のボタンを表示するより、表示しないほうがよいため。
///
/// 版は二か所で決まる。**配布物に埋め込んだファイル**（`main.js` と同じフォルダの `edition.json`。
/// `scripts/pack.js` が `--edition office` の場合のみ書く）と、**環境変数**
/// （`AMBER_EDITION`。開発者が手元で見比べるため）である。両方ある場合は環境変数を優先する。
///
/// `package.json` に書かないのは、**配布物の中では main.js から見た `./package.json` が
/// `gui/package.json`**（開発用のコピー）になり、そこに書いても読まれないためである。
/// 専用のファイルであれば、ファイルの有無だけで判断できる。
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

/// フォルダの監視を開始する。**監視を開始できたかどうかを返す。** すべて監視を開始できた場合は `true`、
/// 監視できないフォルダがあった場合は `{ ok: false, why }` を返す。
///
/// 監視できないフォルダがある（ネットワーク越しのフォルダ・権限の不足）。
/// その場合 amber は、外での変更を受け取らないまま動作する。結果を返さないと、
/// 2台で同じフォルダを編集しているのに片方が古いままでも、利用者が気づけないため。
/// 同梱する側（crmaine）が独自の表示で知らせなくても、この返り値で監視を開始できたかどうかを判断できる（依頼 353）。
///
/// `roots` は1つでも配列でもよい。**配列に含まれなくなったフォルダの監視は終了する**
/// （外した保存ディレクトリを監視し続けないため）。返すのは、監視できなかった最初の理由である。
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
    // **変更されたファイルの名前を記録しておく。** 名前を渡さずに「変更があった」とだけ
    // 伝えると、受け取った側はフォルダ全体を再読み込みするしかないため。
    // 名前が無いと、自分が保存した1件の通知でも、1002 件のノートを読み直すことになる。
    let moved = new Set();
    try {
        // `recursive` は mac と Windows では使えるが、Linux では使えない。
        // Linux ではルートの直下だけを監視する（それでも監視しないよりよいため）。
        const w = fs.watch(root, { recursive: true, persistent: false }, (_kind, name) => {
            // amber 自身の一時ファイルの変更では通知しない。
            if (name && /(^|[\\/])\.|\.tmp$|~$/.test(name)) return;
            // OS によっては、ファイル名が渡されないことがある。その場合は
            // 名前を記録せずに送る。受け取った側はフォルダ全体を再読み込みする。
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
        // 監視できないフォルダ（ネットワーク越しなど）がある。**その場合もフォルダは開く。**
        // 外での変更は、開き直せば読み込めるため。
        console.error('フォルダを監視できません:', e.message);
        return { ok: false, why: e.message };
    }
}

app.whenReady().then(() => {
    // サンプルは、一覧を問い合わせられる前に作成する。後から作成すると、最初の一覧が空のまま表示されるため。
    seedWelcome();
    engine = new Engine();
    ipcMain.handle('amber:call', async (_e, method, params) => engine.call(method, params));
    ipcMain.handle('amber:recall', () => ({ root: firstRoot(), ...recall() }));
    ipcMain.handle('amber:appVersion', () => app.getVersion());
    ipcMain.handle('amber:edition', () => edition());
    // 描画プロセスが保存場所を決めたら、そのフォルダを監視する（1つでも配列でもよい）。
    ipcMain.handle('amber:watch', (_e, roots) => watch(roots));
    /// サンプルのノートを、指定された場所に作成する。**上書きはしない。**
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

    // Google Drive との接続（`drive.js`）。
    //
    // キーは `safeStorage` で暗号化して `userData` に保存する（mac ではキーチェーンを使う）。
    // 暗号化が使えない環境（Linux の一部）では、キーを保存しない。
    // 平文で保存するより、毎回サインインしてもらうほうが安全なため。
    // **試験の際は、試験用の Drive に接続する**（`scripts/fake-drive.js`・`walk.sh`）。
    // `AMBER_DRIVE_URL` がある場合は Google の代わりにその URL へ接続し、`AMBER_DRIVE_TOKEN` が
    // ある場合はサインインせずにそのキーを使う。利用者の操作では使われない。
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

    /// **グループカレンダーは、1回の押下で作成する。** サインインと権限の追加も、この処理が行う。
    /// 利用者に手順を踏ませないため（`PLANS.ja.md`「設定を開いてください、と言わない」）。
    /// 利用者に表示するエラーの文言は `{ error }` で返す。
    ipcMain.handle('amber:calMake', async (_e, name) => {
        try {
            if (!drive.grants(CAL_SCOPE)) {
                // まだ Google に接続していない場合は、2つの権限をまとめて要求する。
                // 「サインイン」と「カレンダーの許可」で、ブラウザを二度開かせないため。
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
    /// **招待は、現在は Google の画面で行う**（本人の決定）。
    /// amber から招待するには Google の審査が必要な権限が要るため、一般公開の際に申請する。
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
    ipcMain.handle('amber:deviceName', () => drive.by);
    // **どのクラウドに置くかを、選べるようにする。**
    //
    // どのクラウドのサービスも、デスクトップ版から見ると普通のフォルダである。
    // そのため amber は同期の仕組みを知る必要がなく、**そのフォルダの場所**だけを知ればよい。
    // `~/Library/Mobile Documents/com~apple~CloudDocs` のようなパスを、利用者は覚えていないため、一覧で選ばせる。
    ipcMain.handle('amber:clouds', () => clouds());

    // **OneNote の取り込みは、別のエンジンで実行する**（依頼 621）。エンジンは
    // 1つのスレッドで順に処理するため、大きい `.onepkg` を読んでいる間は、同じ
    // エンジンに要求したノートの一覧の取得と保存が、読み終わるまで返らないため。
    // 取り込みの間だけエンジンを1つ追加し、`onenote_close` を受け取ったら停止する。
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
    /// 利用者の「ドキュメント」「ダウンロード」「デスクトップ」のパスを返す。**パスは OS に
    /// 問い合わせる。** 会社の Windows では、ドキュメントが OneDrive の下に
    /// 移されていることがあるため（`C:\Users\…\OneDrive - 会社\ドキュメント`）。
    ipcMain.handle('amber:knownDirs', () => {
        // 試験と撮影の際は、試験用のホームフォルダ（`AMBER_TEST_HOME`）の下を返す。
        const get = TEST_HOME
            ? (k) => testDirs(TEST_HOME)[k]
            : (k) => { try { return app.getPath(k); } catch { return ''; } };
        return { documents: get('documents'), downloads: get('downloads'), desktop: get('desktop'), sep: path.sep };
    });

    // **「あとはクラウドで共有してください」と案内する場面で、そのフォルダを開くボタンを用意する。**
    // フォルダの共有はクラウドのサービスの画面で行うが、利用者にフォルダを探させないため、
    // その場所を開いて、選択した状態で表示する。
    ipcMain.handle('amber:reveal', (_e, at) => {
        // **ここでもパスの区切り文字を揃える。** `showItemInFolder` は受け付けないパスでも
        // 例外を出さずに何もしないため、押下した利用者には反応しないボタンに見えるため。
        const target = osPath(at);
        if (!target) return false;
        try { shell.showItemInFolder(target); return true; } catch { return false; }
    });

    // 利用者名の初期値を返す。**OS が既に知っている名前を、利用者にもう一度入力させないため。**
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
    /// 複数のファイルを選択できるダイアログ。**取り込みは1件ずつではない。**
    /// 他のアプリから取り込むのはたいていフォルダ1つ分で、1件ずつ選択させると
    /// 同じ操作を何十回も繰り返させることになるため。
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
    /// 表示画面の中のリンクを、既定のブラウザで開く。
    ///
    /// **デスクトップ版のウィンドウの中では開かない。** `<a href>` をそのまま開くと、ウィンドウが
    /// ノートから別のページに移り、戻る手段が無いため（タイトルバーをウィンドウの中に描画して
    /// いるので、ブラウザの戻るボタンも無い）。開くのは `http`/`https` だけとする。
    /// ノートは人が書いたものであり、`file:` や独自の scheme のリンクを押下しただけで
    /// 端末の上で何かが実行されるのは、ノートに与えてよい権限ではないため。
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
    /// **Web ページを1件取得する**（依頼 421・乙）。
    ///
    /// 描画プロセス（renderer）ではなく、メインプロセスで取得する。描画プロセスから
    /// 外へ接続できると、ノートの中の文字が外へ送られる経路が1つ増えるため。
    /// この処理は**利用者が入力した URL の場合のみ実行される**（呼び出し元が1つしかない）。
    ///
    /// `http`/`https` だけを受け付ける。`file:` を許すと、ノートの中に書いたパスで
    /// 端末の中のファイルを読み出せてしまうため。
    ///
    /// **大きすぎるページは取得を中止する（8MB まで）。** 取り込む対象は読むための文章で、
    /// 何十 MB もあるページはたいてい文章ではないため。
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
                    // **User-Agent を送信する。** User-Agent の無い要求を拒否するサイトがあるため。
                    'User-Agent': 'amber/' + app.getVersion() + ' (+markdown clipper)',
                    Accept: want === 'calendar'
                        ? 'text/calendar,text/plain'
                        : 'text/html,application/xhtml+xml',
                },
            });
            if (!r.ok) return { error: r.status + ' ' + (r.statusText || '') };
            const kind = r.headers.get('content-type') || '';
            // **取得する対象によって、受け付ける Content-Type を変える。** 予定表（iCal）は
            // 通常 `text/calendar` で返るが、`text/plain` で返すサイトもあるため。
            // 中身の形式が正しいかどうかは、中身を読む側（core）が判断する。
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
            // 文字コードは、ページが指定しているものを優先する。日本語の古い
            // ページは Shift_JIS のことがあり、UTF-8 で読むとすべて文字化けするため。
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
    /// 利用者が選択したファイルの中身を返す。**ダイアログで選択されたファイルだけを読む。**
    /// 描画プロセスから任意のパスを読ませないため（ノートは人が書いたもので、
    /// その中身がファイルを読む権限を持つ理由は無い）。
    ipcMain.handle('amber:fileBytes', async (_e, file) => {
        try {
            const b = await fs.promises.readFile(String(file));
            return { b64: b.toString('base64'), ext: path.extname(String(file)).slice(1) };
        } catch (e) {
            return null;
        }
    });
    /// **この Mac の予定表**を読み書きする（依頼 462・mac のみ）。
    ///
    /// 小さな道具（`amber-cal`）にコマンドを1つ渡し、1行の JSON の応答を受け取る。
    /// **Electron からは EventKit を呼び出せない**ため、別の実行ファイルに分けてある。
    /// `amber-cal` は iPhone 版とまったく同じ EventKit を使うため、同じ予定表をデスクトップ版と
    /// iPhone 版から参照しても、同じ予定が同じ日に表示される。
    ///
    /// mac 以外では「この環境には予定表がありません」を返す。Windows の予定表の扱いは、まだ決まっていないため。
    ipcMain.handle('amber:cal', async (_e, args) => {
        if (process.platform !== 'darwin') return { error: 'この環境には予定表がありません' };
        const exe = calPath();
        if (!exe) return { error: '予定表の道具が見つかりません' };
        // **試験の際は「amber 試験」の予定表だけを読み書きさせる**（依頼 757）。
        // 総ざらいには予定を登録する項目があり、予定表へのアクセスを許可した Mac で
        // 実行すると、利用者の予定表に試験の予定が登録されるため。
        // 制限は `amber-cal` の側が環境変数 `AMBER_CAL_ONLY` を見て行う。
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

    /// ゴミ箱へ移す。
    ///
    /// **`core` の `delete` はファイルを完全に削除する**（`remove_file`）。デスクトップ版では、
    /// 削除したものを戻せないのは影響が大きすぎるため、この処理でゴミ箱へ移す。
    /// iPhone にはゴミ箱が無いため、iPhone 版は core の `delete` を使う。ディレクトリもそのまま移せる。
    ///
    /// **失敗した場合は、失敗した理由を返す。** 返す値は `{ ok: false, why }` である。
    /// `trashItem` が失敗する原因は、ネットワークやクラウドの保存場所（ゴミ箱が無い）・
    /// 開いたままのファイル・権限であり、**どれも利用者が対処できる**ため。
    /// `false` だけを返すと、利用者には「ゴミ箱へ入れられません」としか表示されず、対処できない。
    ///
    /// 返す値の形は増やすだけにする（`true` は従来どおり）。同梱している側（crmaine）は
    /// 真偽値で受け取っているため、互換性を保つ。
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

    /// 内容を確認するためのファイルを1件、一時フォルダに作成する。
    ///
    /// **以前の版の内容を、確認してから判断するために使う。** 保存のダイアログは表示しない。
    /// 内容を確認したいだけなのに、保存場所を訊かれることになるため。ノートの外の
    /// 一時フォルダなので、索引にもフォルダの監視にも含まれない。
    ipcMain.handle('amber:scratch', async (_e, name, text) => {
        const dir = path.join(os.tmpdir(), 'amber-peek-' + process.pid);
        await fs.promises.mkdir(dir, { recursive: true });
        const at = path.join(dir, String(name).replace(/[/\\:]/g, '-'));
        await fs.promises.writeFile(at, String(text), 'utf8');
        return at;
    });

    /// 文字をファイルに書き出す。**保存先は利用者が選択する。** 描画プロセスがパスを
    /// 決められると、ノートの中身を任意の場所に書き込める入口になるため。
    ipcMain.handle('amber:saveText', async (_e, name, text) => {
        const r = await dialog.showSaveDialog(win, { defaultPath: String(name) });
        if (r.canceled || !r.filePath) return null;
        await fs.promises.writeFile(r.filePath, String(text), 'utf8');
        return r.filePath;
    });

    /// 表示画面の内容を PDF に出力する。
    ///
    /// **ウィンドウそのものは印刷しない。** `win.webContents.printToPDF` は三列すべてを
    /// 印刷してしまう（左の一覧まで PDF に入る）ため。表示しないウィンドウをもう1つ作成し、
    /// 表示画面の内容だけを読み込んで印刷する。
    ///
    /// data: の URL ではなく一時ファイルを読み込ませる。Chromium は data: の URL を
    /// 最上位のページとして開くと、通知せずに空のページにすることがあるため。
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

    /// 期日になった通知を、デスクトップ版の起動中だけ表示する。
    ///
    /// **通知の設定はデスクトップ版でもできるが、時刻どおりに通知するのは iPhone 版の役割である。**
    /// デスクトップ版は閉じている時間のほうが長く、閉じている間は時刻を確認する処理が無いため。
    /// この処理が通知するのは「デスクトップ版を開いている間に期日になった分」だけである。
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
