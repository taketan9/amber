# ソースの整理と品質の底上げの計画

開発者向けの文書です。作者以外の開発者でも保守できるように、大きいファイルと長い関数を分け、使っていないコードと重複を無くし、コメントと文書を書き方の決まりに合わせる作業の計画を書きます。
手順は skill の `/quality-uplift`（`~/.claude/skills/quality-uplift/SKILL.md`）で、crmaine の整理（crmaine の `docs/cleanup-plan.md`）と同じ水準を目指します。
作業を始める前に `docs/handoff.ja.md` の一番上の節で、どの段階まで進んだかを確認します。

## 1. 目的

- 1つのファイルと1つの関数を、AI と人が全体を読める大きさにします。AI は1回に2,000行までしか読めず、離れた場所にある同じ処理を見落とすためです。
- 同じファイルを複数の担当で並行して直せるようにします。1つのファイルを2つの担当が直すと、後から適用した方が先の直しを上書きするためです。
- ファイルの名前と置き場所で、業務の領域（ノート・表示画面・図・カレンダー・同期など）が分かるようにします。
- 古いコメントと文書を、`docs/writing-style.ja.md` の決まりに合わせます。

## 2. 進め方の決まり

- 段階ごとに1つのコミットにします。ファイルを名前で指定してコミットし、`git add -A` は使いません。
- 決まりを1つ足すたびに、破ると失敗する検査を付けます。検査を入れたら、`scripts/mutate.sh` などでわざと壊し、失敗することを確かめます。
- サブエージェントの報告は、自分で再現してから直します。報告には直す必要の無いものが混ざるためです。
- 各段階の終わりに、skill の `check-all` の1章（いつもの検査）を通します。画面のコードを移した段階では、総ざらい（`./scripts/walk.sh`）と総当たり（`./scripts/walk.sh grid`）も通します。
- push と版とタグは本人が決めます。全件の試験の結果を確かめてから push します。

## 3. 始めた時点の件数

2026-12-22 の `dd915ab`（3.5.6）で測りました。対象は git で管理しているソース149ファイル（73,956行）です。
`crates/vendor/`（OneNote の読み取りのクレートのコピー）と `target/`・`node_modules/` は数えていません。
測定に使ったスクリプトは使い捨てで、段階2で検査として作り直します。

### 3.1 3,000行を超えるファイル

| ファイル | 行数 | 本体の行数 | 中身 |
| --- | --- | --- | --- |
| `gui/renderer.js` | 16,037 | 16,037 | デスクトップ版の画面のすべて（515個の関数） |
| `scripts/walk.mjs` | 3,350 | （試験） | デスクトップ版の総ざらい |
| `crates/amber-core/src/api.rs` | 3,326 | 1,951 | core の呼び出しの振り分け。1,952行目からは試験 |
| `crates/amber-core/src/note.rs` | 3,071 | 1,612 | ノートの読み書き。1,613行目からは試験 |

Rust のファイルは、同じファイルの後半に試験（`#[cfg(test)]`）を持ちます。本体の行数は試験を除いた行数です。
2,000行を超えるファイルは、ほかに `gui/index.html`（2,351行。大半が CSS）と `crates/amber-core/src/markdown.rs`（2,173行）があります。

### 3.2 100行を超える関数

49個です。本体が36個、試験が12個、ツール（`packaging/amber_icon.py`）が1個です。
本体の36個の内訳は、`gui/renderer.js` が16個、iPhone 版の Swift が10個、core が7個、`gui/main.js` と `gui/drive.js` が3個です。

| ファイル | 関数 | 行数 |
| --- | --- | --- |
| `crates/amber-core/src/api.rs` | `call`（呼び出しの名前ごとの振り分け、81種類） | 1,853 |
| `ios/Cian/Walk.swift` | `run`（iPhone 版の総ざらい） | 938 |
| `ios/Cian/ContentView.swift` | `list` | 456 |
| `gui/main.js` | `app.whenReady().then` の中の処理 | 438 |
| `gui/drive.js` | `createDrive` | 437 |
| `crates/amber-core/src/markdown.rs` | `render` | 402 |
| `ios/Cian/ContentView.swift`・`Where.swift`・`CalPrefs.swift`・`Writing.swift`・`Calendaring.swift` | SwiftUI の `body`（5個） | 143〜318 |
| `gui/renderer.js` | `askEvent`・`boot`・`drawCal`・`openNote`・`blockToMd` など16個 | 101〜206 |

### 3.3 10行以上同じ処理が続く組

空行・コメント・括弧だけの行を除いて数えました。16組です。

| 区分 | 組 |
| --- | --- |
| 本体どうし | `api.rs` の中の3か所（1,311行・1,379行・1,777行。3組として数える）、`Calendaring.swift` と `EventEdit.swift`（14行） |
| 別のターゲットどうし | `ios/Cian/Phone.swift` と `mac/amber-cal.swift`（10行。iPhone 版と Mac のカレンダーのツール） |
| 本体と試験 | `gui/palettes.js` と `scripts/themes-test.js`（36行） |
| 言語が違う組 | `ios/Cian/Mesh.swift` と `scripts/grid.mjs`（18行）。共通の関数にできないため、段階2の検査では数えません |
| ツールどうし | `packaging/amber.py` と `amber_icon.py`（12行）、`scripts/dev-kit.js` と `src-zip.js`（11行） |
| 試験どうし | `key-test.js` と `round-test.js`（2組）、`agree-test.js` と `key-test.js`・`round-test.js`（2組）、`paper-test.js` と `switch-test.js`、`first-run.sh` と `walk.sh`、`grid.mjs` と `walk-harness.mjs` |

試験どうしの組の多くは、`gui/renderer.js` から表示画面を切り出して jsdom で動かす準備の処理です。

### 3.4 コメントの指摘

`/comment-review` と同じ判定（`~/.claude/skills/comment-review/comment_diff.py`）で、ソースの全文のコメントを数えました。
コメントの塊は5,959個で、指摘のある塊は3,577個です。1つの塊に複数の指摘がある場合は、項目ごとに数えています。

| 項目 | 件数 |
| --- | --- |
| 太字 | 2,878 |
| 3行以上の塊 | 1,845 |
| 指示語（この・その・ここ・それ） | 1,565 |
| 1文が80字を超える | 405 |
| AI 的な言い回し | 211 |
| 作った言い回し | 124 |
| 日付 | 41 |
| 経緯の疑い | 32 |
| macOS の事情 | 20 |
| 1行が90字を超える | 6 |
| ダッシュ | 3 |
| 文末の不ぞろい | 0 |

指摘の多いファイルは、`gui/renderer.js`（2,134件）・`api.rs`（287件）・`note.rs`（286件）・`gui/index.html`（267件）・`scripts/walk.mjs`（266件）です。
「macOS の事情」は、配布先が Windows の crmaine のための項目です。amber は Mac と iPhone が主な配布先のため、段階1で数えるかを決めます。

### 3.5 使っていない関数と、試験からだけ呼ばれる関数

関数の名前が定義の外で参照されているかを数えた目安です。Swift のデリゲートのメソッドや Rust のトレイトの実装のように、名前で呼ばれないものは除きました。
画面の CSS・ホストとの間のメッセージ・オブジェクトのメソッドは、まだ数えていません。段階3で数えます。

| 区分 | ファイル | 名前 |
| --- | --- | --- |
| 使っていない | `gui/renderer.js` | `sizeNow` |
| 使っていない | `ios/Cian/Calendaring.swift` | `myColorName` |
| 使っていない | `ios/Cian/Drive.swift` | `groupCalendar` |
| core の試験からだけ | `crates/amber-core/src/api.rs` | 呼び出しの名前 `carryout`（画面は `catchup` を使う。DD-CAL-07 にも「呼ぶのは core の試験のみ」とある） |
| core の試験からだけ | `crates/amber-core/src/caltint.rs` | `name_of` |
| core の試験からだけ | `crates/amber-core/src/survey.rs` | `age_days`・`brief_size` |
| iPhone 版の総ざらいからだけ | `ios/Cian/NotesStore.swift`・`Phone.swift` | `useOwn`・`addWeekly`・`dropAll`（`Walk.swift` が使う） |

## 4. 既にある検査と、段階の対応

amber には、crmaine の整理の前から次の検査があります。段階ごとに、既にある検査を使うか、足りない検査を作るかを書きます。

| 段階 | 必要な検査 | amber に既にあるもの | 足りないもの |
| --- | --- | --- | --- |
| 1 | コメントの指摘の件数の上限（ファイルごと・項目ごと） | `scripts/comments-test.js`（3行以上の塊だけ。記録ファイル `comments-ledger.json` に1,736個）、`.git/hooks/pre-commit` と編集の後の hook（足したコメントだけを点検する）、`scripts/plain-test.js`（作った言い回しを全文で数える） | 太字・指示語・1文の長さ・AI 的な言い回し・日付・経緯を、全文でファイルごとに数える検査 |
| 2 | 3,000行の上限 | なし | 行数の検査 |
| 2 | 関数の長さ（100行） | なし（`silent-test.js` が関数の範囲を求める処理を持つ） | 長い関数の検査と記録ファイル |
| 2 | 10行以上の重複 | なし | 重複の検査と記録ファイル |
| 2 | 層の依存 | 判断を core に1回だけ書くことは、`round-test.js`・`agree-test.js`・`words-test.js`・`colors-test.js` が確かめる | crmaine の `check-direct-imports.py` は Python の `server_core` 専用のため、amber には作りません |
| 2 | 識別子は英語 | `scripts/idents-test.js` | なし |
| 2 | 失敗を何も残さずに捨てない | `scripts/silent-test.js` | なし |
| 3 | 使っていないもの | Rust の `cargo clippy -D warnings`（crate の中で使われない関数） | `pub` の関数・JS・Swift・CSS・メッセージを数える方法（段階3では一覧を作って確認し、検査は作らない） |
| 4 | 分けたあとに動くこと | `check-all`（いつもの検査・総ざらい300件・iPhone 版の総ざらい938件・総当たり2,755件） | なし |
| 6 | コメントの全件 | 段階1の検査 | なし |
| 7 | 文の通読 | `scripts/plain-test.js`（語の一覧で数える） | 文の自然さは検査で数えられないため、人が読む方法で行う |
| 8 | 試験の見直し | `scripts/mutate.sh`（依頼の記録ファイルの検査を壊して確かめる） | 本体のコードを壊して試験が失敗するかを確かめる手順（段階8で行う） |
| 10 | 文書とコードの名前の一致 | `scripts/feature-test.js`（機能の所在の一覧）・`scripts/rules-test.js`（設計の約束）・`python3 scripts/requests.py`（依頼の記録ファイル） | 分けたファイルの一覧（フォルダの地図）。作る場合は実在の検査も付ける |

## 5. 段階

| 段階 | 作業 | 終わりの基準 |
| --- | --- | --- |
| 0 | 件数を測り、この計画書を書く | 3章と4章がある（済み） |
| 1 | コメントの指摘の件数の上限の検査を作る。`/comment-review` と同じ判定で全文を数え、ファイルごと・項目ごとの上限を記録ファイルに置く | 検査が `check-all` に入り、わざと増やして失敗した（済み。`scripts/comment-ceiling.py`。判定が `~/.claude` にあるため CI では省略する） |
| 2 | 行数（3,000行）・関数の長さ（100行）・重複（10行）の検査を作る。分け方の基準の文書（`docs/code-standards.ja.md`）を書く | 各検査が増加で失敗することを確かめた（済み。`scripts/size-test.js`・`long-test.js`・`dup-test.js`） |
| 3 | 使っていないものを削除する。CSS・メッセージ・オブジェクトのメソッドも数え直す | 削除の一覧を本人に見せ、削除した（済み） |
| 4 | 大きいファイルを業務の領域と層で分ける（6章）。移したコードのコメントは同じコミットで直す | 3,000行を超えるファイルが無いか、理由が基準の文書にある（済み。6.4 節と 6.5 節。100行を超える関数は `amber_icon.py` の `lift` の1個だけ） |
| 5 | 同じ処理をまとめる | 重複の組の件数が、始めた時点より減った（済み。6.6 節。12組 → 1組） |
| 6 | 残りのコメントを全件直す（`scripts/` の検証用のスクリプトを含む） | コメントの指摘が全項目0件か、残す理由が記録にある（済み。6.7 節。約7,040件 → 23件） |
| 7 | 文の通読（7章の5段） | 各段の報告と直しがコミットにある（6.8 節。画面の文言とエラーの文は、本人の確認待ち） |
| 8 | 確かめるべきことを確かめていない試験を探して直す | 直した試験ごとに本番のコードを壊し、試験が失敗した |
| 9 | 全体を通した確認。`check-all` の全段・配布物からの起動・実際のキーでの操作 | 通しの結果を引き継ぎに書いた |
| 10 | 文書を今の構成に合わせる（機能の所在の一覧・設計書・CLAUDE.md・CHANGELOG・引き継ぎ） | `feature-test.js`・`rules-test.js` が通る |

順番は、使っていないものの削除 → 分割 → 重複 → コメントです。分割で移すコードのコメントは、移すコミットで直します。コードを移す際に全行を読むため、別に読み直すより手間が少ないためです。
`renderer.js` と `api.rs` は、行を1文字も変えずに移し、コメントは段階6で直すことにしました。移しただけのコミットにしておくと、中身が変わっていないことを差分で確かめられるためです。

## コメントの件数の上限の検査

`scripts/comment-ceiling.py` は、skill の `/comment-review`（`~/.claude/skills/comment-review/comment_diff.py`）と同じ判定でソースの全文のコメントを数えます。判定を2か所に書くと片方が古くなるため、判定のモジュールを読み込みます。
ファイルごと・項目ごとの上限は `scripts/comment-ceiling.json` にあります。判定のモジュールが無い CI では、確かめずに終了します。

| コマンド | 動作 |
| --- | --- |
| `python3 scripts/comment-ceiling.py` | 上限と比べます。増えた場合だけ失敗します |
| `python3 scripts/comment-ceiling.py --list` | 指摘のあるコメントを1行ずつ表示します |
| `python3 scripts/comment-ceiling.py --update` | 直して減らした後に、上限を下げます。増えた項目がある場合は更新しません |

## 段階3の結果（使っていないものの削除）

| 削除したもの | 場所 |
| --- | --- |
| 呼ばれない関数 | `gui/renderer.js` の `sizeNow`・`ios/Cian/Calendaring.swift` の `myColorName`・`ios/Cian/Drive.swift` の `groupCalendar` |
| core の試験からだけ呼ばれる処理 | `api::call` の `carryout`（画面は `catchup` を使う）・`caltint::name_of`・`survey::age_days`・`survey::brief_size` と、それぞれの試験 |
| 画面が使わないメッセージ | `amber:deviceName`（`gui/main.js` と `gui/preload.js`） |
| 使われない CSS | `#calbox .crowdbtn` の2つ |

`carryout` の試験が確かめていた「繰り返しを1回のみ実行し、実行した日を記録する」は、`note` の `期日の来た繰り返しは_一度だけ複製される` が `catch_up_all` で確かめています。設計書 DD-CAL-07 の参照も直しました。
画面の CSS とメッセージは、`gui/index.html` の `<style>` のクラスと ID、`gui/main.js` の `ipcMain` の名前を、画面のコードで探して数えました。オブジェクトのメソッドは数えていません。

## 6. 分け方の案（段階4）

### 6.1 業務の領域と層

| 層 | amber での場所 |
| --- | --- |
| 入口 | `crates/amber-server`（デスクトップ版）・`crates/amber-ffi`（iPhone 版） |
| ドメイン（判断） | `crates/amber-core`。判断は core に1回だけ書く |
| 画面 | `gui/`（デスクトップ版）・`ios/Cian/`（iPhone 版） |
| インフラ | ファイルの読み書き（core）・Google Drive の接続（`gui/drive.js`・`ios/Cian/Drive.swift`）・カレンダーの接続（`gui/gcal.js`・`ios/Cian/Calendaring.swift`・`mac/amber-cal.swift`） |

業務の領域は、ノートの一覧とフォルダ・タブとエディタ・表示画面・図・カレンダー・同期・取り込みと書き出し・共通の基盤です。

### 6.2 `gui/renderer.js`（16,037行）

業務の領域ごとのファイルに分け、`gui/index.html` が順に読み込みます。行の位置は今の目安です。

| 分けた先（案） | 中身 | 今の行の目安 |
| --- | --- | --- |
| `gui/app.js` | 起動・保存場所・メニュー・シート・テーマ・コマンドの一覧 | 1〜400・12,000〜12,500・15,600〜 |
| `gui/list.js` | フォルダの列・ノートの一覧・並び順・まとめて選択・絞り込み・検索 | 400〜1,480・12,400〜13,400 |
| `gui/tabs.js` | タブ・Monaco のエディタ・vim・タイトル | 1,480〜2,400 |
| `gui/paper.js` | 表示画面の作成と Markdown への書き戻し（iPhone 版と共用） | 2,400〜3,200 の中の `richBlock` から |
| `gui/paper-keys.js` | 表示画面のキー操作（Enter・Tab・Backspace・矢印・貼り付け） | 3,200〜6,000 |
| `gui/marks.js` | 記号・絵文字・書式のボタン・画像・リンク | 6,000〜6,800・8,000〜8,400 |
| `gui/diagram.js` | 図の読み書き（iPhone 版と共用）・Mermaid・図の編集（Studio） | 6,800〜8,000 |
| `gui/note.js` | 編集の履歴・競合の選択・保存・ロック・ノートの作成・キーの割り当て | 8,400〜9,600 |
| `gui/calendar.js` | 予定・月の表・チーム・グループ・不在・通知 | 9,600〜12,000 |
| `gui/note-ops.js` | 移動・削除・書き出し・バックアップ・OneNote の取り込み | 13,400〜14,300 |
| `gui/sync.js` | 同期・保存場所の設定・初回の案内 | 14,300〜15,600 |

分ける際に気を付けること:

- iPhone 版のビルド（`ios/Cian.xcodeproj` のビルド段）は、`renderer.js` から目印の文字（`function richBlock(`・`function mmdKind(` など）で表示画面と図の処理を切り出しています。`paper.js` と `diagram.js` を本物のファイルにすると、切り出しが不要になり、ビルド段はファイルをコピーするだけになります。
- 試験（`paper-test.js`・`agree-test.js`・`diagram-test.js`・`round-test.js`・`key-test.js`・`colors-test.js`・`contract.js`）も `renderer.js` を目印で切り出しています。分けたファイルを直接読む形に直します。
- 機能の所在の一覧（`docs/feature-map.ja.md`）は、ファイルを書かないセルを `gui/renderer.js` の関数として確かめます。`feature-test.js` が分けたファイルも探すように直します。
- `renderer.js` は1つのスクリプトとして上から実行されます。読み込みの時点で実行する文が、後ろのファイルで宣言する `const`・`let` を読むと失敗するため、移すたびに起動と総ざらいで確かめます。

### 6.3 そのほかのファイル

| ファイル | 案 |
| --- | --- |
| `crates/amber-core/src/api.rs` の `call`（1,853行） | 呼び出しの名前を、業務の領域ごとのモジュール（`api/notes.rs`・`api/calendar.rs`・`api/sync.rs` など）に分ける。`call` は各領域に順に問い合わせるだけにする（レジストリ）。呼び出しの名前は変えないため、デスクトップ版と iPhone 版は変更しない |
| `api.rs`・`note.rs` の試験 | 試験を `tests.rs` のような別のファイルに移すか、同じファイルのまま残すかを決める（8章の②） |
| `scripts/walk.mjs`（3,350行） | 総ざらいの項目を機能ごとのファイルに分ける。`walk-sync.mjs` と同じ形にする |
| SwiftUI の長い `body` | 画面の部品ごとのビューに分ける |
| `gui/main.js`・`gui/drive.js`・`ios/Cian/Walk.swift` の長い関数 | 段ごとの関数に分ける |

### 6.4 段階4の結果（`renderer.js` と `api.rs` を分けた）

`gui/renderer.js` は、`gui/screen/` の17ファイルに分けました。行は移しただけで、書き換えたのは次の2か所です。

- 各ファイルの先頭に、`'use strict';` と中身を表す1行のコメントを置きました。
- `el('guestclose').onclick = closeGuest;` は、関数を後ろのファイルで宣言するため、`() => closeGuest()` にしました。

| ファイル | 中身 | 行数 |
| --- | --- | --- |
| `base.js` | 画面の状態・保存場所とパス・会社向けの版の判定 | 416 |
| `list.js` | フォルダの列・ノートの一覧・並び順・まとめて選択・列の開閉 | 1,107 |
| `editor.js` | Monaco のエディタ・タブ・タイトル・vim・コピーと貼り付け | 1,202 |
| `paper.js` | 表示画面の作成と Markdown への書き戻し（iPhone 版と共用） | 2,588 |
| `read.js` | 表示画面の保存までの流れ・表のボタン・書式の適用 | 728 |
| `mermaid.js` | 図の描画と図の追加 | 377 |
| `marks.js` | 書式のボタン・絵文字・画像の追加・文字の大きさ | 820 |
| `diagram.js` | 図のソースの読み書き（iPhone 版と共用） | 274 |
| `studio.js` | 図の編集画面・コードの色付け | 553 |
| `read-menu.js` | 表示画面のクリックと右クリック | 378 |
| `note.js` | 編集の履歴・相手の変更の取り込み・ロック・新しいノート | 1,275 |
| `calendar.js` | 予定・月と週と日の表・チーム・グループ・通知 | 2,231 |
| `rail.js` | 目次・テーマ・左の列の操作・タグ・絞り込みの欄 | 1,048 |
| `note-ops.js` | 使われていない画像・検索・共有・移動・削除・書き出し・OneNote | 949 |
| `sync.js` | 同期・名前の付け直し・初回の案内・保存場所の設定 | 1,320 |
| `commands.js` | コマンドの一覧とメニュー | 358 |
| `app.js` | 過去バージョン・シートと確認の画面・起動の処理 | 441 |

- 読み込む順の正本は、`gui/index.html` の `script` 要素だけです。試験は `scripts/gui-source.js` の `screenSource()` で、同じ順につないだ文字列から関数を切り出します。
- 読み込みの時点で実行する文が、後ろのファイルの関数を呼ばない順に並べました。並べ替えたのは、会社向けの版の判定を `base.js` へ、使われていない画像の処理を `note-ops.js` へ移した2か所です。
- iPhone 版のビルド段は、`gui/screen/paper.js` と `gui/screen/diagram.js` をそのままコピーします。目印の文字での切り出しはやめました。
- `REQUESTS.ja.md` と要件の文書の検査のうち、`gui/renderer.js` を指していた行は、その正規表現が一致するファイルに向け直しました。どのファイルにも無いことを確かめる行（`!~`）と、複数のファイルにまたがる行は `gui/screen/*.js` にしました。`scripts/requests.py` は、パスの `*` と ` + ` を読めるようにしました。

`crates/amber-core/src/api.rs` の `call` は、操作の名前と処理の関数の対応表（100行）にしました。分岐の中身は次の6つのモジュールの関数に移しました。

| モジュール | 中身 | 操作の数 |
| --- | --- | --- |
| `api/notes.rs` | ノートの読み書き・書式・検索・画像・ロック | 29 |
| `api/shelf.rs` | フォルダと保存場所・コピー・移動・削除・取り込み | 12 |
| `api/sync.rs` | 同期と共有 | 13 |
| `api/history.rs` | 過去の版とバックアップ | 6 |
| `api/calendar.rs` | 予定・通知・チームの予定表 | 16 |
| `api/onenote.rs` | OneNote の取り込み（デスクトップ版のビルドだけ） | 4 |

- 呼び出しの名前は変えていません。デスクトップ版と iPhone 版の側は変更していません。
- 3か所で同じだったフォルダの読み込みは、`api.rs` の `survey_all` にまとめました（重複 15組 → 12組）。
- 移したあとに100行を超えた `notes` と `syncplan` は、1行の作成（`note_row`・`step_json`）とお気に入りのフォルダの集計（`star_shelves`）を関数に分けました。
- 依頼 701 の検査は、分岐の書き方（`"alarms" => {`）を探していたため、`fn alarms(` を探すように書き換えました。確かめている内容は変わりません。

### 6.5 段階4の結果（100行を超える関数）

100行を超える関数は、49個から1個になりました。分け方は、関数の中の段（入力の確認・組み立て・表示）ごとに関数を作り、元の関数はそれを順に呼び出す形です。

| 場所 | 分け方 |
| --- | --- |
| core（7個） | `markdown.rs` の `render` と `inline`、`note.rs` の `blocks` は、ブロックの種類ごとの関数の表にしました。`ics.rs`・`merge.rs`・`month.rs`・`sync.rs` は段ごとの関数に分けました |
| デスクトップ版の画面（16個） | 予定の入力・カレンダーの表・シート・起動・キー入力・タブ・図の追加などを、段ごとの関数に分けました |
| `gui/main.js`・`gui/drive.js` | 起動後の受信処理を、領域ごとの `register…` 関数に分けました。`createDrive` の中の関数は、`Drive` クラスのメソッドにしました |
| iPhone 版（11個） | SwiftUI の `body` は、区画ごとの部品（`@ViewBuilder` の計算型プロパティ）と、修飾の段ごとのプロパティに分けました。同期と総当たりは段ごとの関数に分けました |
| 試験とツール（8個） | `grid.mjs` の判断は操作の種類ごとの関数に、総ざらいは章ごとの関数に分けました。`silent-test.js` の字句の読み取りは `Scanner` クラスにしました |

- 残した1個は `packaging/amber_icon.py` の `lift` です。元絵の画像がリポジトリに無く、分けたあとの出力を元と比べられないためです。
- SwiftUI の修飾を途中で切ってプロパティに分けても、画面の階層は変わりません。`.alert` と `.fileImporter` を同じ階層に2つ置かない約束（コメントにある）は、分けたあとも守られています。
- `silent-test.js` の `scan` は、分ける前と後で、すべてのソースに対する出力が一致することを確かめました。
- 依頼 646・720・813 の検査は、関数の形を探していたため、分けたあとの形に書き換えました。確かめている内容は変わりません。

### 6.6 段階5の結果（同じ処理をまとめた）

10行以上同じ処理が続く組は、15組から1組になりました（段階4で3組、段階5で11組）。

| まとめた処理 | まとめた先 |
| --- | --- |
| 表示画面の試験の準備（jsdom・エンジンの起動と応答の待ち方） | `scripts/page-engine.js` |
| 画面の処理からの関数の切り出し | `scripts/gui-source.js` の `screenFunction` |
| デスクトップ版への接続とエラーの読み取り（総ざらい・総当たり） | `scripts/cdp.mjs` |
| 利用者の設定が変わっていないかの確認（`walk.sh`・`first-run.sh`） | `scripts/own-settings.sh` |
| 持ち込み用の zip を作成するスクリプトの引数の読み取り | `scripts/kit-args.js` |
| 予定が誰の用事かを選ぶ区画（iPhone 版） | `ios/Cian/WhoSection.swift` |
| 配色の計算 | `gui/palettes.js`（`themes-test.js` は、書き直さずに読み取る） |
| `.ico` の作成 | `packaging/amber.py` の `ico` |

残した1組は、予定を識別子と日付で探す処理です（`ios/Cian/Phone.swift` と `mac/amber-cal.swift`）。`amber-cal` をビルドし直すと署名が変わり、本人の Mac で予定表への許可が失われるため、まとめませんでした。

まとめる途中で見つけた、試験の問題も直しました。

- `key-test.js`・`round-test.js`・`agree-test.js` は、古い release のエンジンがあると、変更した core を確かめずに合格していました。エンジンがソースより古い場合は失敗します。
- `walk.sh` は、別の総ざらいの実行中に起動すると、実行を断る前に作業用のフォルダを削除していました。断る確認を先に行います。
- `walk-phone.sh` は、項目が5分進まない場合に失敗として終わります（`STALL`）。アプリが起動しない場合も、30分で打ち切ります（`LIMIT`）。

### 6.7 段階6の結果（コメントを直した）

| 項目 | 直す前 | 直した後 |
| --- | --- | --- |
| 長さ | 2,236件 | 3件 |
| 太字 | 2,861件 | 0件 |
| 指示語 | 1,558件 | 0件 |
| AI的な言い回し | 208件 | 0件 |
| 作った言い回し | 125件 | 20件 |
| ダッシュ・日付・経緯 | 76件 | 0件 |
| 3行以上のコメントの塊 | 1,728個 | 13個 |

- コメントを除いたコードが変わっていないことを、直した全ファイルで照合しました。
- 2行に入らない設計の理由・仕様・使い方は、[source-notes.ja.md](source-notes.ja.md) にファイルごとにまとめました。
- コードと合わないコメントが約30か所ありました。コードに合わせて書き直しました。

残した23件は、次の理由で直しません。

| 残したもの | 件数 | 理由 |
| --- | --- | --- |
| 「ゴミ箱」「ごみ箱」と、試験用のノートの「宿題」 | 20 | 画面と OS の正式な名前と、ノートの本文です。名前の一部を誤って検知しています |
| `amber-ffi` の `# Safety` の説明 | 2 | `unsafe` の公開関数に必要な見出しです。消すと clippy が失敗します |
| `unstar.py` の先頭 | 1 | 使い方として画面に表示する文字列です |

依頼の記録ファイルの検査のうち 181件は、コメントの文だけを照合していました。コードを壊しても失敗しないため、依頼を実現しているコードを照合する形に直しました。依頼の内容の欄は変えていません。

### 6.8 段階7の結果（文を通読した）

書いた担当とは別の担当が、文を1文ずつ読んで直しました。検査のスクリプトに通っている文も対象にしています。

| 段 | 対象 | 結果 |
| --- | --- | --- |
| 1 | README と利用者が読む文書 | 18ファイルで 63か所 |
| 2・3 | 画面の文言・ログ・エラー | 直さずに提案だけを作成（デスクトップ版 116件・iPhone 版 75件）。利用者に見える文が変わるため、本人が確認してから直す |
| 4 | ソースのコメント | 約5,500個を読み、約580か所 |
| 5 | 設計書・`PAPER.ja.md`・`source-notes.ja.md` | 約5,700行を読み、約580か所 |

文書とコードの食い違いも、約60か所直しました。コードの側に見つけた不具合の疑いは、段階9の前に本人に確認します。

## 7. 文の通読の5段（段階7）

| 段 | 対象 |
| --- | --- |
| 1 | README と利用者が読む文書（`README.ja.md`・`docs/on-device.ja.md`・`docs/open-with.ja.md` など） |
| 2 | 画面の文言（`gui/` と `ios/Cian/` の文字列・`gui/index.html`） |
| 3 | ログとエラー（core の `anyhow` のメッセージ・`gui/main.js` のログ） |
| 4 | コメント（`scripts/` の試験と検証用のスクリプトを含む） |
| 5 | 設計書（`docs/design/`）と開発者向けの文書 |

`REQUESTS.ja.md` の「頼まれたこと」の列・`packaging/welcome/` のサンプルのノート・試験データは直しません（`docs/writing-style.ja.md` の6章）。
経緯の記録（`PLANS.ja.md`・`docs/handoff.ja.md`・`docs/sweep-log.ja.md`・`CHANGELOG.ja.md`）は、日付を残します。

## 8. 本人が決めたこと

段階0の後に、本人が次の3つを決めました（依頼 821）。

| 論点 | 決めたこと |
| --- | --- |
| 削除の範囲 | 使っていない `sizeNow`・`myColorName`・`groupCalendar` と、core の試験からだけ呼ばれる `carryout`・`name_of`・`age_days`・`brief_size` を削除します。iPhone 版の総ざらい（`Walk.swift`）が使う `useOwn`・`addWeekly`・`dropAll` は、試験の仕組みとして残します |
| 分ける範囲 | `gui/renderer.js` を業務の領域ごとのファイルに分けます。`api.rs` の `call` は領域ごとのモジュールに分け、呼び出しの名前は変えません。`scripts/walk.mjs` も機能ごとのファイルに分けます。Rust の試験は同じファイルの中に残し、3,000行の上限は試験を除いた本体の行数で数えます |
| 書き方の基準 | crmaine と同じく、コメントに指示語を使わないことと、1文を80字までにすることを `docs/writing-style.ja.md` に足します。「macOS の事情」は amber では数えません |
