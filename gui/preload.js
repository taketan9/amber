'use strict';
// 描画プロセス（renderer）とメインプロセスの間で、呼び出せる関数を限定して公開する。
//
// **`contextIsolation` は有効のままにする。** 描画プロセスには Node の機能を渡さない。
// 描画プロセスが開くのは人が書いたノートであり、その中身から Node の機能を使える経路を作らないため。

const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('amber', {
    /// エンジンを呼び出す。結果の値を返すか、例外を投げる。
    call: (method, params) => ipcRenderer.invoke('amber:call', method, params),
    /// デスクトップ版の設定（開いていた場所・大きさ・見た目）の読み込みと保存。
    /// 設定はノートの中には書かない。ノートをただの Markdown のままにするため。
    recall: () => ipcRenderer.invoke('amber:recall'),
    remember: (patch) => ipcRenderer.invoke('amber:remember', patch),
    /// Web ページを1件取得する（依頼 421・乙）。
    fetchPage: (url, want) => ipcRenderer.invoke('amber:fetchPage', url, want),
    /// OS のダイアログを開く。描画プロセスからは直接開けないため、メインプロセスに依頼する。
    pickFolder: () => ipcRenderer.invoke('amber:pickFolder'),
    clouds: () => ipcRenderer.invoke('amber:clouds'),
    // OneNote の取り込み（依頼 621）。取り込み専用のエンジンを呼び出す。
    onenote: (method, params) => ipcRenderer.invoke('amber:onenote', method, params),
    knownDirs: () => ipcRenderer.invoke('amber:knownDirs'),
    reveal: (at) => ipcRenderer.invoke('amber:reveal', at),
    userName: () => ipcRenderer.invoke('amber:userName'),
    pickFile: (filters) => ipcRenderer.invoke('amber:pickFile', filters),
    pickFiles: (filters) => ipcRenderer.invoke('amber:pickFiles', filters),
    saveAs: (name) => ipcRenderer.invoke('amber:saveAs', name),
    /// 表示画面の中のリンクを、既定のブラウザで開く。`http`/`https` だけを受け付ける。
    openLink: (url) => ipcRenderer.invoke('amber:openLink', url),
    /// 利用者が選択したファイルの中身（base64）と拡張子を返す。
    fileBytes: (file) => ipcRenderer.invoke('amber:fileBytes', file),
    /// 外から渡された `.md`（コマンドラインまたは「このアプリケーションで開く」）を受け取る。
    onGuest: (fn) => ipcRenderer.on('amber:openGuest', (_e, at) => fn(at)),
    /// デスクトップ版にドロップされたファイルのパスを返す。
    ///
    /// **Electron 32 以降は `File.path` が無い。** 描画プロセスに任意のファイルのパスを
    /// 調べる入口は作らず、**ドロップされた `File` を渡してパスを問い合わせる**だけにする。
    pathOf: (file) => {
        try {
            return webUtils.getPathForFile(file) || null;
        } catch {
            return null;
        }
    },
    /// ゴミ箱へ移す（完全には削除しない）。
    trash: (at) => ipcRenderer.invoke('amber:trash', at),
    cal: (args) => ipcRenderer.invoke('amber:cal', args),
    /// ファイルに書き出す。保存先は利用者が選択する。
    saveText: (name, text) => ipcRenderer.invoke('amber:saveText', name, text),
    /// 内容を確認するためのファイルを一時フォルダに作成し、パスを返す（以前の版の内容を確認するために使う）。
    scratch: (name, text) => ipcRenderer.invoke('amber:scratch', name, text),
    savePDF: (name, html) => ipcRenderer.invoke('amber:savePDF', name, html),
    /// 期日になった通知を表示する（デスクトップ版の起動中だけ）。
    ring: (title, body) => ipcRenderer.invoke('amber:ring', title, body),
    /// クリップボードの画像のデータ（base64）を返す。
    clipboardImage: () => ipcRenderer.invoke('amber:clipboardImage'),
    // グループカレンダー（依頼 525）。1回の押下で作成する。サインインと
    // 権限の追加も、メインプロセスが行う。
    calMake: (name) => ipcRenderer.invoke('amber:calMake', name),
    calGet: (id) => ipcRenderer.invoke('amber:calGet', id),
    calDrop: (id) => ipcRenderer.invoke('amber:calDrop', id),
    calShare: (id) => ipcRenderer.invoke('amber:calShare', id),

    /// Google Drive との接続。サインイン・サインアウト・接続の状態の確認を行う。
    /// キーそのものは描画プロセスに渡さない（メインプロセスが保持する）。
    driveSignIn: (want) => ipcRenderer.invoke('amber:driveSignIn', want),
    driveSignOut: () => ipcRenderer.invoke('amber:driveSignOut'),
    driveAccount: () => ipcRenderer.invoke('amber:driveAccount'),
    /// 同期の転送。一覧の取得・アップロード・ダウンロード・Drive 上の削除を行う。何を転送するかは core（`syncplan`）が決める。
    driveList: () => ipcRenderer.invoke('amber:driveList'),
    /// 自分のノートと、ほかの人から受け取った共有フォルダのノートを、分けて返す（RQ-F-SYN-23）。
    driveSnapshot: () => ipcRenderer.invoke('amber:driveSnapshot'),
    /// 共有フォルダに人を招待する（常に「編集できる」権限）。
    driveInvite: (args) => ipcRenderer.invoke('amber:driveInvite', args),
    driveUpload: (args) => ipcRenderer.invoke('amber:driveUpload', args),
    driveDownload: (id) => ipcRenderer.invoke('amber:driveDownload', id),
    driveUploadFile: (args) => ipcRenderer.invoke('amber:driveUploadFile', args),
    driveDownloadFile: (args) => ipcRenderer.invoke('amber:driveDownloadFile', args),
    driveTrash: (id) => ipcRenderer.invoke('amber:driveTrash', id),
    driveRename: (args) => ipcRenderer.invoke('amber:driveRename', args),
    deviceName: () => ipcRenderer.invoke('amber:deviceName'),

    /// デスクトップ版の画面の版番号を返す。**エンジンの版番号とは別に必要である。**
    /// 同梱する際は実行ファイルだけを差し替えられるため、この2つは一致しないことがある。
    ///
    /// 版番号はメインプロセスに問い合わせる。**ここで `require('./package.json')` は使えない。**
    /// サンドボックスの preload が読み込めるのは Electron の一部の機能だけで、
    /// ファイルを読もうとすると preload 全体が失敗し、`window.amber` がすべて使えなくなるため。
    appVersion: () => ipcRenderer.invoke('amber:appVersion'),

    /// どの版か（`'full'` / `'office'`）を返す。会社向けのビルドでは、外のネットワークに
    /// 接続する機能（同期・カレンダー）を画面に表示しない。
    edition: () => ipcRenderer.invoke('amber:edition'),

    /// ノートのフォルダの監視を依頼する。変更があった場合は `onChanged` で通知を受け取る。
    watch: (root) => ipcRenderer.invoke('amber:watch', root),
    /// サンプルのノート・テンプレートを、指定した場所に作成する。
    welcome: (root) => ipcRenderer.invoke('amber:welcome', root),
    templates: (root) => ipcRenderer.invoke('amber:templates', root),
    // 変更されたファイルの名前も渡す。自分が保存した分で、フォルダ全体を読み直さないため。
    onChanged: (fn) => ipcRenderer.on('amber:changed', (_e, names) => fn(names || [])),
});
