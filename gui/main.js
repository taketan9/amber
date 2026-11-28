'use strict';
// amber のウィンドウ。
//
// **持っているのは3 つだけ**: ウィンドウ、エンジンの子、憶えごとの 1 つ。
// ファイラの土台（ペイン・シェル・アーカイブ）は持ってこない ── amber は
// 2画面ファイラではないので、要らないものを継ぐと、そこから太る。

const { app, BrowserWindow, ipcMain, dialog, clipboard, nativeTheme,
        nativeImage, shell, Notification, safeStorage, powerSaveBlocker } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

const { execFile } = require('node:child_process');
const { Engine } = require('./engine');
const { createDrive, SCOPE, CAL_SCOPE } = require('./drive');
const { createCal, shareUrl } = require('./gcal');

/// OS の仕組み（ごみ箱・エクスプローラ）へ渡す前に、パスの区切りを揃える。
///
/// **Windows のごみ箱は、区切りが混ざったパスを受け付けない。** 画面の側は
/// 保存ディレクトリと中のパスを `/` で繋いでいるので、Windows では
/// `C:\Users\tP41927\Documents\OneNote/次期情報` という形になる。ファイルを
/// 読み書きするぶんにはこれで通る（Node も Rust も受ける）ので、**取り込みも
/// 表示も保存も動いていた**。通らないのはここだけ ── 現場で、中の 186 件ごと
/// フォルダをごみ箱へ入れようとして「はい」を押しても何も起きなかった
/// （2026-11-12・依頼 714）。
///
/// 区切りは**そのパスが使っているほう**に合わせる（環境では決めない）。
/// crmaine の中では Windows のパスを別の環境の画面で扱うこともある。
///
/// **空のパスは空で返す。** `path.normalize('')` は `.` になり、いまの場所を
/// 指してしまう ── ごみ箱へ渡せば、作業中のディレクトリが消える。
function osPath(at) {
    const s = String(at == null ? '' : at);
    if (!s.trim()) return '';
    return /^[a-z]:[\\/]|^\\\\/i.test(s) ? s.replace(/\//g, '\\') : s;
}

/// 試験と撮影のための家（`AMBER_TEST_HOME`）。**設定されているときだけ**、
/// 憶えごと（`userData`）・ドキュメント・ダウンロード・デスクトップ・
/// 初めて開いたときの置き場所・クラウドのフォルダを、この下に向ける。
///
/// macOS の Electron は `$HOME` を作り替えても `appData` と `documents` を
/// 移さないので、試験と撮影が**本人の本物の `amber.json` を読み書きしていた**
/// （crmaine の撮影で、撮った画面に本物のノート一覧が写り、カレンダーの
/// 見方が書き換わった・2026-11-20・依頼 717）。こちらの試験の道具は、本物を
/// 写しておいて終わったら書き戻していたが、途中で落ちると戻らず、走っている
/// あいだは本物そのものが書き換わっていた。
///
/// 並びは crmaine（`CRMAINE_RECORD_HOME`）と同じにしてある ──
/// 同じ家を渡せば、crmaine の中の amber と単体の amber が同じ試験用の
/// `amber.json` を見る（本物と同じ関係になる）:
///
/// ```text
/// <家>/appData/amber/amber.json
/// <家>/Documents ・ <家>/Downloads ・ <家>/Desktop
/// ```
///
/// **設定されていないときは、今までどおり OS に訊く** ── 会社の Windows では
/// ドキュメントが OneDrive の下に移されていることがある。
///
/// **絶対パスでなければ起動しない。** 書き間違えたまま黙って本物の家で
/// 走るのが、いちばん起きてほしくないこと。
const TEST_HOME = (() => {
    const raw = String(process.env.AMBER_TEST_HOME || '').trim();
    if (!raw) return '';
    if (!path.isAbsolute(raw)) {
        console.error('AMBER_TEST_HOME は絶対パスで渡してください: ' + raw);
        process.exit(2);
    }
    return path.normalize(raw);
})();

/// 試験用の家の中の並び。
function testDirs(home) {
    return {
        appData: path.join(home, 'appData'),
        documents: path.join(home, 'Documents'),
        downloads: path.join(home, 'Downloads'),
        desktop: path.join(home, 'Desktop'),
    };
}

// **名前を先に決める。** これが `userData` の置き場所を決めるので、
// 決めないと憶えごとが `.../Electron/` に入り、Electron を使う他のものと
// 同じ引き出しを共有することになる。
//
// **見える名前は `ambər`、引き出しの名前は `amber` のまま。**
//
// 名前を替えると `userData` も一緒に動く ── `.../amber/amber.json` に
// 入れてある憶えごと（置き場所・見た目・デスクトップ版の大きさ・サンプルを置いたか）が
// 丸ごと置き去りになり、開けた人の目には**初めて開いた日の画面**が出る。
// 置き場所を忘れているので一覧は空、サンプルを置いたことも忘れているので
// サンプルが生える ── 綴りを変えただけで、そう見える。
//
// なので引き出しを先に釘で留めてから、名前を替える。中の名前は変えない
// （依頼 148 で決めたこと ── 設定キーとバンドル ID は動かさない）。
//
// **試験と撮影のときは、引き出しを試験用の家に置く**（`AMBER_TEST_HOME`・上の註）。
app.setPath('userData', path.join(TEST_HOME ? testDirs(TEST_HOME).appData : app.getPath('appData'), 'amber'));
app.setName('ambər');
// **走査のあいだは、macOS に眠らされない。** テスト用のアプリは本人のアプリの後ろに隠れるので、
// App Nap で描く側が止められ、段の途中で返事が来なくなる（固まったように見えた・
// 2026-09-11・四度）。人のパスには出ない ── 走査（`walk.sh`）だけが旗を立てる。
if (process.env.AMBER_AWAKE) {
    app.whenReady().then(() => powerSaveBlocker.start('prevent-app-suspension'));
}

/// **会社向けのビルドは、絵を GPU に任せない**（本人が決めた・2026-10-01）。
///
/// 会社の Windows で、一時間ほど放置して戻ったら**画面が真っ黒**になった。
/// 仮想の端末（AVD のような）では、絵を描くところが途中で使えなくなることが
/// あり、そうなると amber は生きているのに絵だけが来ない ── 報告の多い型で、
/// 回避策はどれも「GPU に任せない」。
///
/// **会社の端末はたいてい仮想**なので、既定で安全側に倒す。図の多い画面は
/// 少し遅くなるが、黒くなるのとは比べものにならない。
///
/// **呼ぶのは `whenReady` より前。** あとからでは効かない。
/// ふつうの版は今までどおり ── 手元で試すなら `amber.exe --disable-gpu`。
if (edition() === 'office') app.disableHardwareAcceleration();

/// 渡された `.md` は、開いたら**単発で**出す。
///
/// 二つの道から来る:
///
///   * `amber note.md`（`npm start -- note.md` も）── `process.argv`
///   * Finder の「このアプリケーションで開く」── `open-file`（mac だけで、
///     **`whenReady` より先に鳴ることがある**ので、来た順に溜めておく）
///
/// 置き場所は動かさない ── 一本開くたびに一覧が入れ替わると、
/// 「さっきまでのノートが消えた」に見える。
const guests = [];
/// **拡張子で断らない**（依頼 668）── 読めるかどうかは core が決める。
/// 旗（`--disable-gpu` など）と、`.` で始まる隠しファイルは拾わない。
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

/// アプリの印。`packaging/amber_icon.py` が焼いたもの。
///
/// **macOS ではデスクトップ版の `icon` は効かない** ── Dock の絵はまとめたときの
/// `.icns` から来る。走らせて確かめている間は Electron の絵が出たままなので、
/// `dock.setIcon` で上書きする。Windows と Linux はデスクトップ版の `icon` が効く。
///
/// Dock にだけ別の絵を渡すのは**余白のため**。Apple のセル目では 1024 のうち
/// 絵は 824 で、まわりの 100 は空けておく決まりになっている。余白の無い
/// `amber.png` を Dock に置くと、隣のアイコンより一回り大きく見える。
///
/// `.icns` ではなく PNG なのは、**Electron が `.icns` を読めない**から ──
/// `createFromPath` は空の画像を黙って返し、`setIcon` は何も言わずに何も
/// しない。空かどうかは下で確かめる。
const ICON = path.join(__dirname, '..', 'packaging', 'amber.png');
const DOCK_ICON = path.join(__dirname, '..', 'packaging', 'amber-dock.png');

let win = null;
let engine = null;
/// OneNote を取り込む間だけ居る、二本目のエンジン（依頼 621）。
let oneEngine = null;

/// この環境の予定表に話しかける道具。**配ったものはデスクトップ版の隣に居る。**
/// ソースから走らせるときは `target/mac/` の下。
function calPath() {
    const beside = path.join(__dirname, 'amber-cal');
    if (fs.existsSync(beside)) return beside;
    const built = path.join(__dirname, '..', 'target', 'mac', 'amber-cal');
    return fs.existsSync(built) ? built : null;
}

/// 憶えごとの置き場所。**ノートの中には書かない** ── ノートはただの Markdown
/// で、同期先で別の端末と出会っても、デスクトップ版の都合が混ざらない。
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
        // **仮の名に書いてから置き換える**（依頼 681）。じかに書くと、書いている途中に
        // 読んだ側が `{}` を受け取り、次の書き込みで保存場所・見た目が全部消えます
        // （crmaine の amber モードと同時に開くと、その幅が広がります）
        const tmp = `${STATE}.${process.pid}.part`;
        fs.writeFileSync(tmp, JSON.stringify(now, null, 2));
        fs.renameSync(tmp, STATE);
    } catch (e) {
        // 憶えられないのは不便だが、書けないことでデスクトップ版が閉じる理由はない。
        console.error('憶えられませんでした:', e.message);
    }
    return now;
}

/// 机の上にある、クラウドのフォルダ。**あるものだけ返す。**
///
/// 入っていないサービスを並べると、押した人は「入れれば使える」のか
/// 「amber が壊れている」のか見分けられない ── 見えるのは、いまこの環境に
/// 実際に置かれているフォルダだけ。
///
/// macOS 12 以降、外のサービスは**ぜんぶ `~/Library/CloudStorage` に並ぶ**
/// （Dropbox も Google Drive も OneDrive も）。昔ながらの `~/Dropbox` も
/// 残っている環境があるので、両方見て同じ場所は一度だけ出す。
function clouds() {
    // 試験と撮影のときは、試験用の家の下だけを見る ── 本物のクラウドの
    // フォルダ名（会社名・メールアドレスが入る）を画面に出さない。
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
        } catch { /* 一つも入っていない環境 */ }
    } else if (process.platform === 'win32') {
        add('iCloud Drive', path.join(home, 'iCloudDrive'));
        // ここから下の三つは家の外を指す（環境変数とドライブ名）── 試験用の
        // 家では見ない。見ると本物の OneDrive が試験の画面に出る。
        if (!TEST_HOME) {
            add('OneDrive', process.env.OneDrive || process.env.OneDriveConsumer);
            add('OneDrive（会社・学校）', process.env.OneDriveCommercial);
            add('Google Drive', 'G:\\My Drive');
        }
    }
    // どの土台でも見る、昔ながらの置き場所。
    add('Dropbox', path.join(home, 'Dropbox'));
    add('Google Drive', path.join(home, 'Google Drive'));
    add('OneDrive', path.join(home, 'OneDrive'));
    return out;
}

/// `GoogleDrive-taketan@example.com` のような環境の名前を、人の言葉に。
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
    // `OneDrive-Personal` の「Personal」は、名前ではなく種類 ── 出さない。
    if (!who || who === 'Personal') return known;
    return known + '（' + who + '）';
}

/// 初めて開いたときの置き場所。
///
/// **`~/Documents/cian` が既にあるならそれを使う。** 分ける前からノートは
/// そこにあり、名前が変わったからといって彼のノートを置き去りにする理由は
/// 無い。無ければ `~/Documents/amber` を作る。
function firstRoot() {
    // 試験と撮影のときは、試験用の家のドキュメント。**ここを見落とすと、
    // 試験用の家を渡しても本物の `~/Documents/cian` が開く**（撮った画面に
    // 本物のノート一覧が写ったのは、この形でも起きる）。
    const docs = TEST_HOME ? testDirs(TEST_HOME).documents : path.join(os.homedir(), 'Documents');
    const old = path.join(docs, 'cian');
    if (fs.existsSync(old) && fs.statSync(old).isDirectory()) return old;
    const fresh = path.join(docs, 'amber');
    fs.mkdirSync(fresh, { recursive: true });
    return fresh;
}

/// 初めて開いた人に、**空のデスクトップ版を見せない。**
///
/// 何も無い一覧を前にすると、Markdown を知らない人は「何ができるのか」を
/// どこからも知れない ── 説明を読ませるより、**読めて・押せて・書き換えられる
/// ノートが最初から入っている**ほうが早い（Inkdrop がそうしている）。
///
/// 置くのは一度きり。**消したら二度と戻さない** ── 邪魔だから消したものが
/// 起動のたびに生えるのは、いちばん嫌われる作りかた。だから「空かどうか」
/// ではなく「**置いたことがあるか**」で決める（置いた直後に全部消して閉じた
/// 人にも、次の起動で生えない）。
function seedWelcome() {
    if (recall().seeded) return;
    const from = path.join(__dirname, '..', 'packaging', 'welcome');
    // サンプルそのものが無い置かれ方（同梱の仕方によってはありうる）。
    // **憶えないまま帰る** ── 憶えてしまうと、あとで同梱された日に置けない。
    if (!fs.existsSync(from)) return;
    const root = recall().root || firstRoot();
    try {
        // **既にノートがあるなら置かない。** `~/Documents/cian` を引き継いだ
        // 人や、置き場所を自分のフォルダに向けている人の一覧に、サンプルが
        // 混ざるのはただの散らかし。それでも「置いた」ことにする ──
        // あとで空にした日に生えてこないように。
        if (!hasNotes(root)) {
            for (const at of walk(from)) {
                const to = path.join(root, path.relative(from, at));
                // **上書きはしない。** 同じ名前の自分のノートを消すパスは作らない。
                if (fs.existsSync(to)) continue;
                fs.mkdirSync(path.dirname(to), { recursive: true });
                fs.copyFileSync(at, to);
            }
            console.log('サンプルのノートを置きました:', root);
        }
        // 憶えるのは**置き終えてから** ── 途中で転んだ回は、次の起動で
        // もう一度試せる（既にあるものは飛ばすので、二重にはならない）。
        remember({ seeded: true });
    } catch (e) {
        // サンプルが置けないことで、デスクトップ版が開かない理由はない。
        console.error('サンプルを置けませんでした:', e.message);
    }
}

/// 下まで見て、`.md` が 1 つでもあるか。
function hasNotes(dir) {
    for (const at of walk(dir)) if (at.toLowerCase().endsWith('.md')) return true;
    return false;
}

/// フォルダの中のファイルを、下まで一つずつ。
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
        // 題文字はデスクトップ版の中に描く。OS の帯を残すと、三列の上にもう一段増える。
        titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            spellcheck: false,
        },
    });
    // **描く側の例外を、端末にも出す。**
    //
    // これが無いと、読み込みの途中で落ちたときにデスクトップ版が真っ白になるだけで、
    // 端末には何も出ない ── 開発者ツールを開くまで、何が起きたのか
    // 分からない（実際に一度、白いデスクトップ版を前に十分ほど探した）。
    win.webContents.on('console-message', (_e, level, message, line, at) => {
        if (level < 2) return;                 // 0=log 1=info 2=warning 3=error
        console.error(`[ウィンドウ] ${message}` + (at ? `  (${at}:${line})` : ''));
    });
    // **描く側が死んだら、なぜ死んだかを端末に出す。** 総当たりを回している最中に
    // デスクトップ版が黙って消えた（2026-09-11・二十分走ったあと）── 落ちたのか、
    // 記憶を使い切ったのかが、これが無いとどこにも残らない。
    win.webContents.on('render-process-gone', (_e, why) => {
        console.error(`[ウィンドウ] 描く側が消えました: ${why.reason} (exit ${why.exitCode})`);
    });
    // **絵を描くところが死んだら、跡を残す**（本人・2026-10-01）。
    //
    // 画面が真っ黒になったとき、**どこにも何も残らなかった** ── 描く側が
    // 死んだのか、絵だけが来ていないのかが、あとから見分けられない。
    // 会社の Windows では落ちた理由を訊く相手がいないので、ここに出す。
    app.on('child-process-gone', (_e, why) => {
        console.error(`[ウィンドウ] ${why.type} が消えました: ${why.reason}`
            + (why.exitCode === undefined ? '' : ` (exit ${why.exitCode})`)
            + (why.serviceName ? ` / ${why.serviceName}` : ''));
    });
    // **戻ってきたら、描き直させる**（本人・2026-10-01「ほかのアプリを使って
    // から amber に戻したら、画面が真っ黒になった」── 会社の Windows、一時間ほど
    // 放置したあと）。
    //
    // **描く側は生きていて、絵だけが来ていない。** 隠れているあいだに描く面を
    // 失い、戻しても描き直さないことがある ── Electron と Chromium の古くから
    // ある型で、macOS でも Windows でも報告がある（electron#27765・#39572・
    // #42378 ほか）。回避策はどれも「大きさを変える」＝描き直させること。
    // `invalidate` はそれを明示的に頼むもの。
    //
    // **ふだんは何も起きない。** 既に描けている画面を描き直しても、見た目は
    // 変わらない（アプリを切り替えたときに一度だけ）。
    //
    // **これで足りないかもしれない。** 仮想の端末（AVD のような）では、
    // 絵を描くところそのものが使えなくなることがある ── そのときは
    // `amber.exe --disable-gpu` で、絵を CPU に描かせる（下の `child-process-gone`
    // が、そうなったかどうかを言う）。
    win.on('focus', () => { try { win.webContents.invalidate(); } catch { /* 閉じかけ */ } });
    // 隠れていたものが出てきたときも。
    win.on('show', () => { try { win.webContents.invalidate(); } catch { /* 閉じかけ */ } });
    win.loadFile(path.join(__dirname, 'index.html'));
    // 描く側が立ち上がってから渡す ── 先に送っても受け取る耳がない。
    win.webContents.once('did-finish-load', () => {
        for (const at of guests.splice(0)) win.webContents.send('amber:openGuest', at);
    });
    // 大きさは閉じるときではなく、変わったときに憶える ── 落ちた回の大きさが
    // 失われるのが惜しいのではなく、閉じ際の書き込みが死んだパイプに当たる
    // 事故を一つ減らせる。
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

    // 撮って終わる。**`AMBER_SHOT` が無いと何も起きない** ── 見て確かめる
    // ための口で、人が使うパスには出ない。cian の drive.js の代わりに、まずは
    // これだけ（1 つ撮れれば「開いたか」「どう見えるか」は分かる）。
    if (process.env.AMBER_SHOT) {
        win.webContents.once('did-finish-load', () => {
            setTimeout(async () => {
                try {
                    // **撮る前に、一手だけ打てる**（`AMBER_DO`）。開いた姿は
                    // 1 つで分かるが、押して出るもの（工房やダイアログ）は押さないと
                    // 写らない ── 押すパスが無いせいで、目で確かめないまま
                    // 出すことになるのがいちばん惜しい。
                    if (process.env.AMBER_DO) {
                        await win.webContents.executeJavaScript(process.env.AMBER_DO, true);
                        await new Promise((go) =>
                            setTimeout(go, Number(process.env.AMBER_DO_WAIT || 900)));
                    }
                    const img = await win.webContents.capturePage();
                    fs.writeFileSync(process.env.AMBER_SHOT, img.toPNG());
                    console.log('撮りました:', process.env.AMBER_SHOT);
                } catch (e) {
                    console.error('撮れません:', e.message);
                }
                app.quit();
            }, Number(process.env.AMBER_SHOT_WAIT || 2500));
        });
    }
}

/// ノートのフォルダを見張る。
///
/// **同じフォルダを二つの端末で触るのがこのアプリの前提**なのに、外から
/// 書き換えたものはデスクトップ版を開き直すまで出てこなかった ── iPhone で書いた一行が
/// Mac に現れず、「同期していない」ように見える（同期はしていて、見ていな
/// かっただけ）。
///
/// 細かく数えない。**「何か動いた」だけを伝えて、数え直すのは描く側**の
/// 仕事にする ── どのファイルがどう変わったかを OS ごとに読み解くのは、
/// 出来事の抜けと重複を両方引き受けることになる。
///
/// まとめて一度だけ送る。保存の一回は数十の出来事になる（書いて、名前を
/// 変えて、属性を触って）ので、そのたびに数え直すと打っている最中に一覧が
/// 何度も跳ねる。
/// 見張り（保存ディレクトリ → 見張り）。**いくつでも**（依頼 511）。
const eyes = new Map();

/// 見張る。**張れたかどうかを返す。**
///
/// 張れないフォルダはある（ネットワーク越し、権限）── そのとき amber は
/// 「外で変わったら教えてもらう」をしないまま黙って動く。黙ると、二台で
/// 同じフォルダを触っているのに片方が古いまま、が起きても誰も気づけない。
/// 同梱する側が自前の帯で言うしかなかったのは、ここに返り値が無かったから。
///
/// `roots` は一つでも並びでもよい。**並びに無くなったものは閉じる**（外した
/// 保存ディレクトリを、いつまでも見張らない）。返すのは、張れなかった最初の理由。
/// **どの版か**（依頼 602・本人「会社でビルドする際には、同期に関する
/// 機能や表示はすべてクローズにしたい」）。
///
/// `'office'` なら、外のネットワークに触るもの（Google Drive の同期・Google
/// カレンダー・グループ共有）を**画面ごと出さない。** 会社の端末はネットワークに
/// 出られず、出られたとしても会社のノートを外へ上げる話は別の決裁が要る
/// ── 押せない道具が並んでいるより、無いほうがいい。
///
/// 決まるところは二つ。**焼き込み**（隣の `edition.json` ──
/// `scripts/pack.js` が `--edition office` のときだけ書く）と、**環境変数**
/// （`AMBER_EDITION`。手元で見比べるため）。環境変数が勝つ。
///
/// `package.json` に混ぜないのは、**main.js から見た `./package.json` が
/// 配布物の中では `gui/package.json`**（手元の開発用の写し）になるから
/// ── そこに書いても読まれない。専用のファイルなら、在るか無いかで決まる。
function edition() {
    const want = String(process.env.AMBER_EDITION || '').trim();
    if (want) return want;
    try {
        const got = JSON.parse(fs.readFileSync(path.join(__dirname, 'edition.json'), 'utf8'));
        return String(got.edition || 'full');
    } catch {
        return 'full';                        // 置いていない ＝ 通常のビルド
    }
}

function watch(roots) {
    const want = (Array.isArray(roots) ? roots : [roots]).filter(Boolean);
    for (const [dir, w] of eyes) {
        if (want.includes(dir)) continue;
        try { w.close(); } catch { /* もう閉じている */ }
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
    // **何が動いたかを憶えておく。** 名前を落として「何かが変わった」とだけ
    // 言うと、受け取った側はフォルダを丸ごと数え直すしかない ── 自分がいま保存した
    // 一本の報せでも、1002 本を数え直していた。
    let moved = new Set();
    try {
        // `recursive` は mac と Windows にはあり、Linux には無い ──
        // 無いところでは根の一段だけになる（それでも無いよりよい）。
        const w = fs.watch(root, { recursive: true, persistent: false }, (_kind, name) => {
            // 自分の一時ファイルで起こさない。
            if (name && /(^|[\\/])\.|\.tmp$|~$/.test(name)) return;
            // 名前を教えてもらえない回もある（OS による）。そのときは
            // 空のまま送る ── 受け取った側は丸ごと数え直す。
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
        // 見張れないフォルダ（ネットワーク越しなど）はある。**開かない
        // 理由にはならない** ── 開き直せば読める、という前の姿に戻るだけ。
        console.error('見張れません:', e.message);
        return { ok: false, why: e.message };
    }
}

app.whenReady().then(() => {
    // 一覧を訊かれる前に置く ── あとから置くと、最初の一覧が空のまま出る。
    seedWelcome();
    engine = new Engine();
    ipcMain.handle('amber:call', async (_e, method, params) => engine.call(method, params));
    ipcMain.handle('amber:recall', () => ({ root: firstRoot(), ...recall() }));
    ipcMain.handle('amber:appVersion', () => app.getVersion());
    ipcMain.handle('amber:edition', () => edition());
    // 描く側が置き場所を決めたら、そこを見張る（一つでも並びでも）。
    ipcMain.handle('amber:watch', (_e, roots) => watch(roots));
    /// サンプルのノートを、言われた場所へ。**上書きはしない。**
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
    /// サンプルのテンプレートを、置き場所の「テンプレート」フォルダへ（依頼 506）。上書きはしない。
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

    // ── Google Drive との繋ぎ（`drive.js`）── サインインだけ。運ぶのは次。
    //
    // キーは `safeStorage` で暗号化して `userData` に置く（mac はキーチェーン）。
    // 暗号化が使えない環境（Linux の一部）では、キーを置かない ── 平文で置く
    // くらいなら、毎回サインインしてもらうほうがよい。
    // **試験のときは、偽の Drive を指す**（`scripts/fake-drive.js`・`walk.sh`）。
    // `AMBER_DRIVE_URL` があれば Google の代わりにそこへ、`AMBER_DRIVE_TOKEN` が
    // あればサインイン無しでそのキーを使う。人が使うパスには出ない。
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
                if (!safeStorage.isEncryptionAvailable()) throw new Error('この環境ではキーを安全に置けません');
                return safeStorage.encryptString(text);
            },
            decrypt: (buf) => safeStorage.decryptString(Buffer.from(buf)),
        },
    });
    // ── グループカレンダー（依頼 525）── キーは Drive と同じ一本。
    const gcal = createCal({
        token: () => drive.token(),
        ...(fakeAt ? { apiUrl: fakeAt + '/cal' } : {}),
    });

    /// **作るのは、押す一回。** サインインも許可の足し方も、ここで面倒を見る
    /// ── 使う人に段取りを踏ませない（`PLANS.ja.md`「設定を開いてください、
    /// と言わない」）。人に見せる言い分は `{ error }` で返す。
    ipcMain.handle('amber:calMake', async (_e, name) => {
        try {
            if (!drive.grants(CAL_SCOPE)) {
                // まだ Google に繋いでいないなら、二つまとめて訊く ──
                // 「サインイン」と「カレンダーの許可」で二度ブラウザを
                // 開かせない。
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
    /// **招待は、いまは Google の画面で**（本人が決めた・2026-09-13）。
    /// 人を招待する口には審査の要る許可が要るので、一般公開のときに通す。
    ipcMain.handle('amber:calShare', (_e, id) => shell.openExternal(shareUrl(id)));

    ipcMain.handle('amber:driveSignIn', (_e, want) => drive.signIn(want || {}));
    ipcMain.handle('amber:driveSignOut', () => drive.signOut());
    ipcMain.handle('amber:driveAccount', () => drive.account());
    ipcMain.handle('amber:driveList', () => drive.list());
    ipcMain.handle('amber:driveUpload', (_e, args) => drive.upload(args));
    ipcMain.handle('amber:driveDownload', (_e, id) => drive.download(id));
    // 画像（依頼 497）── bytes は描く側を通さず、ここで読んで上げ、下ろして置く。
    ipcMain.handle('amber:driveUploadFile', async (_e, { rel, file, print, id }) => {
        const bytes = await fs.promises.readFile(String(file));
        return drive.upload({ rel, bytes, print, id });
    });
    ipcMain.handle('amber:driveDownloadFile', async (_e, { id, to }) => {
        const bytes = await drive.downloadBytes(id);
        const at = String(to);
        await fs.promises.mkdir(path.dirname(at), { recursive: true });
        // 仮の名で書いてから改名 ── 途中で切れても半端な画像を残さない。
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
    // どのサービスも机の上では「ただのフォルダ」なので、amber は同期の
    // 仕組みを一つも知らなくていい ── 知る必要があるのは**そのフォルダが
    // どこにあるか**だけ。`~/Library/Mobile Documents/com~apple~CloudDocs`
    // を覚えている人はいない。
    ipcMain.handle('amber:clouds', () => clouds());

    // **OneNote の取り込みは、別のエンジンに訊く**（依頼 621）。エンジンは
    // 一本の糸で順に答えるので、大きい `.onepkg` を読んでいる間、同じ
    // エンジンに訊いたノートの一覧も保存も、読み終わるまで返らない。
    // 取り込みの間だけ一本増やし、手放したら（`onenote_close`）止める。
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
    /// この人の「ドキュメント」「ダウンロード」「デスクトップ」。**名前は OS に
    /// 訊く** ── 会社の Windows では、ドキュメントが OneDrive の下に
    /// 移されていることがある（`C:\Users\…\OneDrive - 会社\ドキュメント`）。
    ipcMain.handle('amber:knownDirs', () => {
        // 試験と撮影のときは、試験用の家の下（`AMBER_TEST_HOME`）。
        const get = TEST_HOME
            ? (k) => testDirs(TEST_HOME)[k]
            : (k) => { try { return app.getPath(k); } catch { return ''; } };
        return { documents: get('documents'), downloads: get('downloads'), desktop: get('desktop'), sep: path.sep };
    });

    // **「あとはクラウドで分けてください」を、押せる形にする。**
    // フォルダを人に分けるのはクラウドの画面の仕事だが、そこまで人に
    // 探させない ── その場所を開いて、選ばれた状態で見せる。
    ipcMain.handle('amber:reveal', (_e, at) => {
        // **ここも区切りを揃える。** `showItemInFolder` は受け付けないパスでも
        // 例外を出さず、何も起きない ── 押した人には「効かないボタン」に見える。
        const target = osPath(at);
        if (!target) return false;
        try { shell.showItemInFolder(target); return true; } catch { return false; }
    });

    // 名乗りの下書き。**この環境が既に知っていることを、もう一度打たせない。**
    ipcMain.handle('amber:userName', () => {
        try { return os.userInfo().username || ''; } catch { return ''; }
    });

    ipcMain.handle('amber:pickFolder', async () => {
        const r = await dialog.showOpenDialog(win, {
            title: 'ノートの置き場所を選ぶ',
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
    /// 何本でも選べる箱。**取り込みは一本ずつではない** ── よそから
    /// 持ってくるのはたいていフォルダ一つぶんで、一本ずつ選ばせると
    /// 同じ手を何十回も繰り返させることになる。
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
    /// 読める形の中のリンクを、既定のブラウザで開く。
    ///
    /// **デスクトップ版の中で開かせない。** `<a href>` をそのまま踏ませると、デスクトップ版が
    /// ノートから離れて別のページになり、戻るパスが無い（題文字はデスクトップ版の中に描いて
    /// いるので、ブラウザの戻るボタンも無い）。開くのは `http`/`https`
    /// だけ ── ノートは人が書いたもので、`file:` や独自の scheme を
    /// 押しただけで何かが起きるのは、ノートに許して良い力ではない。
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
    /// **一本の Web ページを取りに行く**（依頼 421・乙）。
    ///
    /// 描く側（renderer）ではなく、ここで取る ── あちらから外へ出ると、
    /// ノートの中の文字が外へ出ていくパスを一つ増やすことになる。ここなら
    /// **人が打った URL のときしか動かない**（呼ぶパスが一つしかない）。
    ///
    /// `http`/`https` だけ。`file:` を許すと、ノートの中に書いたパスで
    /// 環境の中のファイルを読み出せることになる。
    ///
    /// **大きすぎるものは途中でやめる。** 取り込むのは読む文字で、
    /// 何十 MB もあるページはたいてい読む文字ではない。
    ipcMain.handle('amber:fetchPage', async (_e, url, want) => {
        let u;
        try {
            u = new URL(String(url));
        } catch {
            return { error: 'URL の形になっていません' };
        }
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            return { error: 'http か https の道だけ取り込めます' };
        }
        const stop = AbortSignal.timeout(15000);
        try {
            const r = await fetch(u.href, {
                signal: stop,
                redirect: 'follow',
                headers: {
                    // **名乗る。** 名乗らないものを断る先がある。
                    'User-Agent': 'amber/' + app.getVersion() + ' (+markdown clipper)',
                    Accept: want === 'calendar'
                        ? 'text/calendar,text/plain'
                        : 'text/html,application/xhtml+xml',
                },
            });
            if (!r.ok) return { error: r.status + ' ' + (r.statusText || '') };
            const kind = r.headers.get('content-type') || '';
            // **何を待っているかで、断る相手が変わる。** 予定表（iCal）は
            // `text/calendar` で来るが、ただの `text/plain` で寄越す先も
            // ある ── 形が違うかどうかは、中身を読む側（core）が言う。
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
            // 文字の種類はページが名乗るものを優先する ── 日本語の古い
            // ページは Shift_JIS のことがあり、UTF-8 で読むと全部化ける。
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
            return { error: e.name === 'TimeoutError' ? '待っても返事がありません' : e.message };
        }
    });
    /// 選んでもらったファイルの中身。**開く側が選んだものだけ** ──
    /// 描く側から好きなパスを読ませない（ノートは人が書いたもので、その中身が
    /// ファイルを読む力を持つ理由は無い）。
    ipcMain.handle('amber:fileBytes', async (_e, file) => {
        try {
            const b = await fs.promises.readFile(String(file));
            return { b64: b.toString('base64'), ext: path.extname(String(file)).slice(1) };
        } catch (e) {
            return null;
        }
    });
    /// ゴミ箱へ入れる。
    ///
    /// **`core` の `delete` は消してしまう**（`remove_file`）。机のある
    /// ところでは、消したものが戻せないのは強すぎる ── iPhone には
    /// ゴミ箱が無いので core は消すが、デスクトップ版はここを通す。ディレクトリも
    /// そのまま入る。
    /// **なぜ駄目なのかを返す。**
    ///
    /// `false` だけ返していた頃、押した人が見るのは「ゴミ箱へ入れられません」
    /// の一行で、手の打ちようが無かった ── `trashItem` が落ちるのは
    /// ネットワークやクラウドの置き場所（ゴミ箱が無い）・開いたままの
    /// ファイル・権限で、**どれも人にできることがある**。
    ///
    /// 返す形は増やすだけにする（`true` / `false` はそのまま）── 同梱して
    /// いる側は真偽で受けているので、そこを壊さない。
    /// **この環境の予定表**（依頼 462・mac だけ）。
    ///
    /// 小さな道具（`amber-cal`）に一言だけ言って、一行の答えを受ける。
    /// **Electron から EventKit は呼べない**ので、口を分けてある ──
    /// 中身はiPhone とまったく同じ枠組みなので、同じ予定表をデスクトップ版と iPhone から
    /// 見ても、同じ予定が同じ日に並ぶ。
    ///
    /// mac 以外では「この環境には予定表が無い」と答える ── Windows の
    /// 予定表は、まだパスが決まっていない。
    ipcMain.handle('amber:cal', async (_e, args) => {
        if (process.platform !== 'darwin') return { error: 'この環境には予定表がありません' };
        const exe = calPath();
        if (!exe) return { error: '予定表の道具が見つかりません' };
        // **試験のときは「amber 試験」の予定表しか読み書きさせない**（依頼 754）──
        // 総ざらいには予定を登録する段がある。Mac の予定表への許可がある Mac で
        // 走らせると、本人の予定表に試験の予定が入る。決めるのは道具の側（`AMBER_CAL_ONLY`）。
        const env = TEST_HOME ? { ...process.env, AMBER_CAL_ONLY: 'amber 試験' } : process.env;
        return new Promise((done) => {
            execFile(exe, (args || []).map(String), { timeout: 60000, env }, (bad, out) => {
                if (bad && !out) { done({ error: bad.message }); return; }
                try {
                    done(JSON.parse(String(out).trim().split('\n').pop()));
                } catch {
                    done({ error: '答えを読めません' });
                }
            });
        });
    });

    ipcMain.handle('amber:trash', async (_e, at) => {
        const target = osPath(at);
        if (!target) return { ok: false, why: 'どこを消すのか分かりません' };
        try {
            await shell.trashItem(target);
            return true;
        } catch (e) {
            console.error('ゴミ箱へ入れられません:', e.message);
            return { ok: false, why: e.message };
        }
    });

    /// 文字をファイルに書き出す。**行き先は人が選ぶ** ── 描く側がパスを
    /// 決められると、ノートの中身が好きなところへ書ける口になる。
    /// 読むだけの一本を、その場に置く。
    ///
    /// **前の姿を「見てから決める」ために要る。** 保存のダイアログを出すのは
    /// 違う ── 見たいだけなのに、どこに置くかを訊かれる。ノートの外の
    /// 一時置き場なので、索引にも見張りにも入らない。
    ipcMain.handle('amber:scratch', async (_e, name, text) => {
        const dir = path.join(os.tmpdir(), 'amber-peek-' + process.pid);
        await fs.promises.mkdir(dir, { recursive: true });
        const at = path.join(dir, String(name).replace(/[/\\:]/g, '-'));
        await fs.promises.writeFile(at, String(text), 'utf8');
        return at;
    });

    ipcMain.handle('amber:saveText', async (_e, name, text) => {
        const r = await dialog.showSaveDialog(win, { defaultPath: String(name) });
        if (r.canceled || !r.filePath) return null;
        await fs.promises.writeFile(r.filePath, String(text), 'utf8');
        return r.filePath;
    });

    /// 読める形を PDF にする。
    ///
    /// **ウィンドウそのものを刷らない。** `win.webContents.printToPDF` は三列ごと
    /// 刷ってしまう（左の一覧まで PDF に入る）。見えないデスクトップ版をもう一つ建てて、
    /// 読める形だけを入れて刷る。
    ///
    /// data: の URL ではなく一時ファイルを読ませる ── Chromium は data: を
    /// 最上位の遷移として渡すと黙って空のページにすることがある。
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

    /// 期日の来た通知を、走っている間だけ鳴らす。
    ///
    /// **仕掛けるのはデスクトップ版でもできるが、鳴らすのはiPhone の仕事。** デスクトップ版は閉じて
    /// いる時間のほうが長く、閉じている間の時刻は誰も見ていない ── ここで
    /// 鳴るのは「開いているうちに来た分」だけだと、はっきり言っておく。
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
            if (img.isEmpty()) throw new Error(`読めません: ${DOCK_ICON}`);
            app.dock.setIcon(img);
        } catch (e) {
            // マークが出ないのは不便だが、そのためにデスクトップ版が開かない理由はない。
            console.error('マークを置けませんでした:', e.message);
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
