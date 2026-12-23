# 機能の所在の一覧

この文書は、ある機能を修正する際に、どのファイルのどの関数から読めばよいかを調べるための一覧です。
機能ごとに、デスクトップ版・iPhone 版・core のそれぞれで、その機能を実装している関数を記載します。
修正する前に守ることは [design-rules.ja.md](design-rules.ja.md)、表示画面の仕組みは [PAPER.ja.md](../PAPER.ja.md) を参照してください。

- 表に逆引用符で囲んで書いたファイルと関数は、`scripts/feature-test.js` が実在を確認します。
  関数の名前を変更・削除した場合は、この文書も修正してください。修正しないと試験が失敗します。
- 行番号は記載しません。コードを変更するとすぐに変わるためです。エディタで名前を検索してください。
- 1つのセルの中では、ファイルの名前を書くと、それより後の関数はそのファイルの中の関数として確認されます。
  ファイルを書かない場合は、デスクトップ版は `gui/screen/` のいずれかのファイル、core は `crates/amber-core/src/api.rs` の関数として確認されます。
  iPhone 版のセルには、必ずファイルを書きます。
- core の列の名前は、ファイルを書いていない場合、`crates/amber-core/src/api.rs` の `call` が受け付ける操作の名前です。
  デスクトップ版は `window.amber.call`、iPhone 版は `Cian.call` で、この名前を指定して core を呼び出します。
- 実装が無いセルは「（なし）」と書きます。iPhone 版に置かないと決めた機能は「（置かない）」と書きます。
  置かない理由は [source-notes.ja.md](source-notes.ja.md) に記載しています。

## 全体に共通する処理の流れ

デスクトップ版の画面（`gui/screen/`）は、`gui/preload.js` を経由して `gui/main.js` に依頼します。
`gui/main.js` は、`gui/engine.js` の `Engine` を使って `amber-server` を起動し、標準入出力で JSON を1行ずつ送受信します。
iPhone 版は `ios/Cian/Bridge.swift` の `call` から、`amber-ffi` の `amber_call` を呼び出します。
どちらの入口も、最後は `crates/amber-core/src/api.rs` の `call` が判断を行う仕組みです。

## ノート

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| ノートの一覧を読み込む | `reload`, `freshenRow` | `ios/Cian/NotesStore.swift` の `reload`, `notesAt`, `freshen` | `notes`, `note` |
| 新しいノートを作成する | `cmdNewNote`, `newNote` | `ios/Cian/NotesStore.swift` の `make`, `ios/Cian/Making.swift` の `Making` | `new`, `settags` |
| ノートを開く | `openNote` | `ios/Cian/NotesStore.swift` の `open`, `ios/Cian/Desk.swift` の `open` | `read`, `split` |
| ノートを保存する（自動保存） | `save`, `saveTab`, `cmdAutoSave` | `ios/Cian/NotesStore.swift` の `save`, `ios/Cian/Desk.swift` の `save` | `write` |
| タイトルを変更する | `renameTitle`, `titleDone`, `settleName` | `ios/Cian/NotesStore.swift` の `settle`, `tidyNames`, `field` | `setfield`, `settle`, `tidynames` |
| ノートを複製する | `cmdDup` | `ios/Cian/NotesStore.swift` の `duplicate` | `copy` |
| テンプレートから作成する・テンプレートにする | `cmdTemplate`, `cmdToTemplate` | `ios/Cian/NotesStore.swift` の `fromStencil`, `toStencil`, `addStencils` | `copy` |
| ゴミ箱へ入れる | `cmdDelete`, `manyDelete` | `ios/Cian/NotesStore.swift` の `remove` | `delete` |
| ノートをロックする | `cmdLock`, `loadLock` | `ios/Cian/NotesStore.swift` の `setLock`, `lock`, `isLocked` | `lock`, `locked` |
| 過去バージョンを表示する・保護する | `cmdHistory`, `cmdKeepNow` | `ios/Cian/Past.swift` の `load`, `open`, `revert`, `ios/Cian/NotesStore.swift` の `keepNow` | `history`, `oldtext`, `keep`, `keepmark` |
| タブを開く・閉じる | `closeTab`, `cmdTabList`, `trimTabs` | `ios/Cian/Desk.swift` の `close`, `closeOthers`, `closeRight`, `trim` | `tabtrim` |
| ほかの場所のノートを開く | `cmdOpenOutside`, `openGuest`, `guestAdopt` | `ios/Cian/NotesStore.swift` の `openOutside`, `ios/Cian/Guest.swift` の `take`, `adopt` | `note`, `adopt` |
| 入力を1つ戻す・やり直す | `stepBack` | `ios/Cian/Desk.swift` の `stepBack`, `ios/Cian/Editor.swift` の `undo`, `redo` | （なし） |
| 複数のノートをまとめて操作する | `eachPicked`, `manyTagOn`, `manyTagOff`, `manyStar`, `manyDelete` | （なし） | `settags`, `star`, `delete` |
| エクスポート（HTML・PDF） | `cmdExport` | `ios/Cian/Exporting.swift` の `pdf`, `standalone`, `ios/Cian/Desk.swift` の `export` | `html` |

## 表示画面と書式

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| 表示画面を組み立てる | `drawRead`, `toggleRead` | `ios/Cian/Paper.swift` の `Paper`, `show` | `html`, `blocks` |
| 表示画面の編集をテキストに戻す | `blockToMd` | `ios/Cian/Paper.swift` の `PaperHand` | （なし） |
| コードの画面で編集する | `editNote` | `ios/Cian/Editor.swift` の `Editor` | `split` |
| 表示とコードを並べて表示する | `toggleSplit` | （置かない） | （なし） |
| 書式のボタン（太字・見出し・箇条書きなど） | `applyMark`, `landAfter` | `ios/Cian/Writing.swift` の `mark`, `ios/Cian/Editor.swift` の `Marks` | `mark` |
| チェックボックスを付ける・切り替える | `readCheck`, `checkLine` | `ios/Cian/NotesStore.swift` の `checked` | `check` |
| 表を編集する | `tableDo`, `tableBar`, `nextCell` | `ios/Cian/Tabling.swift` の `Tabling` | （なし） |
| 図（mermaid）を編集する | `cmdDiagram` | `ios/Cian/Studio.swift` の `Studio`, `ios/Cian/Drawing.swift` の `Drawing` | （なし） |
| 注記（備忘・ヒント・注意など）を入れる | `cmdAlert` | （なし） | （なし） |
| 画像を貼り付ける・大きさを変える | `attach`, `askSize` | `ios/Cian/NotesStore.swift` の `attach`, `sized` | `image`, `imgsize` |
| 画像の説明文を直す | `askAlt` | `ios/Cian/NotesStore.swift` の `pictureAlt`, `setPictureAlt` | `imgalt` |
| 表示画面で `# ` と `- [ ] ` をその場で形にする | `shapeNow` | `ios/Cian/Paper.swift`（共有する範囲の関数を呼ぶ） | （なし） |
| 表示画面の文字を保存できないときの確認 | `mayLeaveRead` | `ios/Cian/Desk.swift` の `leave` | （なし） |
| 絵文字を入れる | `openEmoji` | `ios/Cian/Faces.swift` の `Faces`, `load` | `emoji` |
| 目次を表示する | `toggleToc`, `drawToc` | `ios/Cian/Touring.swift` の `Touring` | `blocks` |
| テーマを変更する | `cmdTheme`, `setTheme`, `loadPalette`, `gui/palettes.js` の `amberVarsOf` | `ios/Cian/Palettes.swift` の `Palettes`, `ios/Cian/CianApp.swift` の `Look` | `palette` |
| 文字の大きさを変える | `setFont` | `ios/Cian/CianApp.swift` の `Size` | （なし） |
| ノートだけを大きく表示する | `setZen` | （置かない） | （なし） |
| vim モード | `cmdVim`, `setVim`, `loadVim` | （置かない） | （なし） |
| 行番号を表示する | `cmdLineNo` | （置かない） | （なし） |
| マークダウンの書き方を表示する | `cmdSyntax` | `ios/Cian/Syntax.swift` の `Syntax` | （なし） |
| ショートカット一覧を表示する | `cmdKeys` | （置かない） | （なし） |
| コマンド一覧（⌘⇧P） | `palette` | （置かない） | （なし） |

## フォルダ・タグ・ブックマーク

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| 左の列（フォルダ・ブックマーク）を表示する | `drawRail`, `toggleRail` | `ios/Cian/Nest.swift` の `Nest` | `shelf` |
| 新しいフォルダを作る | `cmdMkBook` | `ios/Cian/NotesStore.swift` の `makeBook`, `ios/Cian/Booking.swift` の `Booking` | `mkbook` |
| フォルダの名前を変更する | `railRename` | `ios/Cian/NotesStore.swift` の `rename` | `book`, `move`, `mkbook`, `leafname` |
| フォルダを削除する | `railDrop` | `ios/Cian/NotesStore.swift` の `drop` | `book` |
| フォルダに色をつける | `cmdColor`, `refreshShelfColors` | `ios/Cian/NotesStore.swift` の `color` | `color`, `paint` |
| フォルダへ移動する | `cmdMove`, `moveOp` | `ios/Cian/NotesStore.swift` の `move` | `move` |
| タグを設定する | `cmdTags`, `retagOne` | `ios/Cian/NotesStore.swift` の `tagged`, `ios/Cian/Tagging.swift` の `Tagging` | `settags` |
| ブックマークに登録する | `cmdStar`, `newShelf`, `dropShelf` | `ios/Cian/NotesStore.swift` の `star`, `shelf`, `ios/Cian/Stars.swift` の `Stars` | `star`, `shelf` |

## 検索と絞り込み

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| ノートを探す | `openFind`, `closeFind`, `narrowed` | `ios/Cian/NotesStore.swift` の `find`, `matching` | `terms`, `find`, `crates/amber-core/src/note.rs` の `terms`, `find` |
| タグ・フォルダ・期間で絞り込む | `openDrawer`, `drawDrawers`, `filtering`, `clearFilter` | `ios/Cian/Sifting.swift` の `Sifting` | （なし） |
| 一覧を並べ替える | `sortNotes` | `ios/Cian/NotesStore.swift` の `sorted` | （なし） |
| フォルダを読み直す | `cmdRefresh`, `reload` | `ios/Cian/NotesStore.swift` の `reload` | `notes` |

## 同期と共有

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| Google Drive と同期する | `cmdSync`, `syncPlace`, `gui/drive.js` の `createDrive` | `ios/Cian/Syncing.swift` の `carry`, `ios/Cian/Drive.swift` の `signIn`, `upload`, `download` | `syncplan`, `syncmove`, `syncprint`, `syncdown`, `synced`, `baseread`, `crates/amber-core/src/sync.rs` の `plan_with_moves` |
| 同期の競合を選択する | `mergeIn`, `chooseField`, `putWhole` | `ios/Cian/Choosing.swift` の `Choosing`, `ios/Cian/Desk.swift` の `chooseField`, `putWhole` | `merge`, `syncplan`, `crates/amber-core/src/merge.rs` の `merge` |
| 初めての同期で、同期しないフォルダを選択する | `firstSyncSheet` | （なし） | `skip`, `skipset` |
| グループとノートを共有する | `cmdToShare`, `cmdShare`, `moveNote` | `ios/Cian/NotesStore.swift` の `setShare`, `share`, `unshare` | `share`, `came` |
| ほかの人が共有したノートを受け取る・共有フォルダに招待する | `syncInbox`, `cmdInviteShare`, `gui/drive.js` の `snapshot`, `invite` | `ios/Cian/Syncing.swift` の `carryAt`, `ios/Cian/Drive.swift` の `snapshot`, `invite` | `receive`, `crates/amber-core/src/notebook.rs` の `received` |
| グループカレンダーを作成・削除する | `cmdMakeGroup`, `cmdDropGroup`, `cmdInviteGroup`, `gui/gcal.js` の `createCal` | `ios/Cian/Drive.swift` の `makeGroupCalendar`, `dropGroupCalendar`, `ios/Cian/Calendaring.swift` の `makeGroup` | （なし） |

## カレンダー

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| カレンダーを表示する | `cmdCalendar`, `drawCal` | `ios/Cian/Calendaring.swift` の `Calendaring`, `gather` | `month`, `calspread` |
| 予定を登録する | `calAdd`, `askEvent` | `ios/Cian/Calendaring.swift` の `add`, `ios/Cian/Phone.swift` の `add` | `evcheck`, `alarmwords`, `alarmmin`, `caltagset`, `setfield` |
| 予定を修正する | `hereEdit` | `ios/Cian/EventEdit.swift` の `EventEdit`, `ios/Cian/Calendaring.swift` の `revise`, `ios/Cian/Phone.swift` の `update` | `caltagset` |
| 予定の登録先を変える（自分だけ・グループ） | `hereEdit`, `mac/amber-cal.swift` の `move` | `ios/Cian/Calendaring.swift` の `moveTo`, `ios/Cian/Phone.swift` の `move` | （なし） |
| この端末の予定表（Mac・iPhone）を参照する | `hereSlots`, `gui/main.js` の `calPath`, `mac/amber-cal.swift` の `shelves`, `ask` | `ios/Cian/Phone.swift` の `month`, `ask` | `calspread` |
| ほかの予定表（iCal の URL）を購読する | `cmdSubscribe`, `cmdUnsubscribe`, `awayFor` | `ios/Cian/Away.swift` の `add`, `check`, `month` | `ics`, `icsurl` |
| カレンダー表示設定 | `cmdCalSettings`, `calShelves` | `ios/Cian/CalPrefs.swift` の `CalSettings`, `shelfRows` | `callist` |
| 予定のタグと色 | `readCalTags`, `paintAll`, `tagColor` | `ios/Cian/Calendaring.swift` の `readTags`, `paintAll`, `ios/Cian/CalPrefs.swift` の `tagColor` | `caltag`, `caltint` |
| チームの予定表（CSV）を読む | `cmdTeam`, `cmdTeamOff`, `teamLoad` | （置かない） | `team` |
| ノートの通知を設定する | `cmdRemind` | `ios/Cian/Bell.swift` の `set`, `ios/Cian/Ringing.swift` の `Ringing`, `ios/Cian/NotesStore.swift` の `reminder` | `remind`, `setfield` |
| 起動したときに通知と繰り返しを処理する | `catchUp`, `ringAllday` | `ios/Cian/NotesStore.swift` の `catchUp`, `ringAllday`, `ringShared` | `catchup`, `allday`, `alarms` |

## 取り込み（OneNote・Web・ほかの形式）

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| Web からインポートする | `cmdClip`, `clipTitle`, `bestPart`, `webToMd` | `ios/Cian/Clipping.swift` の `clip`, `ios/Cian/Where.swift` の `clip` | `new`, `write` |
| ほかの .md をインポートする | `cmdBring` | `ios/Cian/NotesStore.swift` の `bring` | `bring` |
| OneNote を取り込む | `cmdOneNote`, `oneNoteOut` | （なし） | `onenote_find`, `onenote_open`, `onenote_write`, `onenote_close`, `crates/amber-core/src/onenote.rs` の `find`, `open`, `write`, `close` |
| サンプルのノートを入れる | `cmdWelcome` | `ios/Cian/NotesStore.swift` の `addWelcome`, `seedWelcome` | （なし） |
| 使われていない画像をゴミ箱へ入れる | `cmdSpare` | `ios/Cian/Sparing.swift` の `count`, `drop` | `spare`, `delete` |

## 設定

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| 保存ディレクトリの追加・変更・削除 | `cmdPlaces`, `pickPlaceDir`, `placeMove`, `placeDrop` | `ios/Cian/Where.swift` の `pick`, `ios/Cian/NotesStore.swift` の `add`, `relocate`, `migrate`, `persist` | `place`, `migrate` |
| はじめの案内・ようこそ画面 | `startTour` | `ios/Cian/Tour.swift` の `start`, `ios/Cian/Hello.swift` の `Hello` | （なし） |
| amber について（版の表示） | `cmdAbout` | `ios/Cian/Syntax.swift` の `About` | `version` |

## バックアップ

| 機能 | デスクトップ版 | iPhone 版 | core |
| --- | --- | --- | --- |
| バックアップを作成する | `cmdBackup` | `ios/Cian/NotesStore.swift` の `backup` | `backup`, `crates/amber-core/src/zipbox.rs` の `create_labelled` |
| バックアップから戻す | `cmdRestore` | `ios/Cian/NotesStore.swift` の `restore` | `restore`, `crates/amber-core/src/notebook.rs` の `restore` |
