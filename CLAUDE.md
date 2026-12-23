# CLAUDE.md

このファイルは、このリポジトリで作業する Claude Code（claude.ai/code）への案内です。

## このプロジェクトについて

amb**ə**r は **Advanced Markdown Browser & Editor for Readability** の略です。
ノートは普通の Markdown ファイルで、**独自の形式や隠れたデータベースは持ちません。**
タイトルとタグは front matter に書き、フォルダの構成がそのまま索引になります。
対象の利用者は、iPhone を好むような一般の利用者です。重視するのは**書きやすさ・使いやすさ・美しさ**です。

| 場所 | 役割 |
| --- | --- |
| `crates/amber-core` | すべての判断を行う部分（Rust）。`api.rs` の `call` が操作の名前の対応表で、処理は `api/` の領域ごとのモジュールにある |
| `crates/amber-ffi` | iPhone 版から core を呼び出す入口（`amber_call` / `amber_free`） |
| `crates/amber-server` | デスクトップ版から core を呼び出す入口（標準入出力で JSON を1行ずつやり取りする） |
| `gui/` | デスクトップ版（Electron）。フォルダ・ノート一覧・本文の三列の画面。画面の処理は `gui/screen/` の領域ごとのファイルで、`index.html` が順に読み込む（関数の名前は、ファイルをまたいで重複させない）。`paper.js`・`diagram.js` は iPhone 版と共用する |
| `ios/` | iPhone 版（SwiftUI）。プロジェクトは `ios/Cian.xcodeproj`（名前は互換性のためそのまま） |

**入口は2つですが、判断は core の1か所で行います。** デスクトップ版と iPhone 版は、どちらも
`amber_core::api::call` を呼び出して結果を受け取ります。画面の側に判断を書くと、同じ操作の結果が
Mac と iPhone で異なる不具合が、1回の編集で生じるためです。

---

## ⛔ 開発のルール

**検査で確認しているルールと、手順として守るだけのルールがあります。** 検査のあるルールは、破ると検査が失敗します。
「（手順）」と書いたルールは検査が無いため、作業する人が守ります。**検査を外す場合は、理由をコミットに書きます。**

| ルール | 検査 |
| --- | --- |
| **頼まれたことは `REQUESTS.ja.md` に1行書く。** 行を消すと検査が失敗する | `python3 scripts/requests.py`（698 件） |
| **検査を追加したら、必ず変異テストを行う。** 壊した版で検査が失敗することを確認してから戻す | `scripts/mutate.sh FILE FROM TO` |
| **文章は [docs/writing-style.ja.md](docs/writing-style.ja.md) の書き方で書く。** 作った言い回し・たとえ・英語の地の文を使わない | `node scripts/plain-test.js` |
| **判断は core に1回だけ書く。** 画面の側にコピーしない | `node scripts/round-test.js` ほか、往復の試験 |
| **表示画面の編集は、位置 × 操作の総当たりを通す** | `./scripts/walk.sh grid`（2755 件・約 50 分） |
| **画面の動きは、実際のアプリを操作して確認する** | `./scripts/walk.sh`（383 件）・`./scripts/walk-phone.sh`（1001 件） |
| **amber を同梱する crmaine との取り決めを壊さない** | `node scripts/contract.js` |
| **アイコンの葉の形は、2か所で一致させる** | `python3 packaging/amber.py`（**終了コード 1 が合格**） |
| **core のソースを変更したら、iOS のエンジンをビルドし直す** | Xcode のビルド段（「エンジンがソースより古いです」と表示される） |
| **ディスクの空きが 1.5GB 未満のときは、総ざらいと総当たりを実行しない** | `scripts/walk.sh`・`scripts/walk-phone.sh`（空きを確認し、実行を断る。項目が5分進まない場合も失敗として終わる） |
| **Electron の試験を2つ同時に実行しない** | `scripts/walk.sh` が実行中の試験を検出し、終わるまで待つ |
| **本人の amber が起動しているときは、試験を実行しない** | `scripts/walk.sh` が検出し、実行を断る |
| **Windows でも core の試験を通す** | CI（`cargo test --workspace` を Windows でも実行する） |
| **識別子（変数・関数・型）は英語、コメントと画面の文言は日本語で書く。** Rust の試験名だけは日本語 | `node scripts/idents-test.js`（今ある日本語の識別子は記録ファイルに控え、増えたら失敗する） |
| **失敗を何も残さずに捨てない**（空の `catch`・`let _ =`・`_ = try?` など）。捨てる場合は、同じ行か直前の行に「記録しない: 理由」と書く | `node scripts/silent-test.js`（今ある箇所は記録ファイルに控え、増えたら失敗する） |
| **1つのコメントは1〜2行にし、太字を使わない。** 3行以上のコメントの塊を増やさない。長い説明は [docs/source-notes.ja.md](docs/source-notes.ja.md) に、経緯は CHANGELOG と引き継ぎに書く | `node scripts/comments-test.js`（記録ファイルの件数より増えたら失敗する）・`.git/hooks/pre-commit`（足したコメントが2行を超える場合と、太字を使った場合は、コミットを止める） |
| **コメントの指摘の件数を増やさない。** 直して減らしたら上限を下げる | `python3 scripts/comment-ceiling.py`（判定は `/comment-review` と同じ。ファイルごと・項目ごとの上限は `scripts/comment-ceiling.json`） |
| **ファイルは業務の領域と層で分け、本体を3,000行まで・関数を100行までにする。10行以上同じ処理は共通の関数にまとめる**（[docs/code-standards.ja.md](docs/code-standards.ja.md)） | `node scripts/size-test.js`・`long-test.js`・`dup-test.js`（今あるものは記録ファイルに控え、増えたら失敗する） |
| **機能を追加したら [docs/feature-map.ja.md](docs/feature-map.ja.md) に1行書く** | `node scripts/feature-test.js`（書いた関数とファイルの実在） |
| **報告された不具合は、自分で再現してから直す。** 人の報告も、自分の推測も同じ | （手順） |
| **版番号とタグは本人が決める。** `Cargo.toml` の version は自分から変更しない | （手順） |
| **`git add -A` を使わない。** 同じ作業ツリーで2つのセッションが作業していることがあるため | `~/.claude/hooks/guard.py`（`git add -A`・`git add .`・`git add --all` と、Electron を広く終了させる `pkill`・`killall` を、実行する前に止める） |
| **コミットする前に、足したコメントを点検する。** 長さ・AI 的な言い回し・経緯・日付・文末を確認する | `.git/hooks/pre-commit`（疑いがあればコミットを止める。意図して残す場合は、理由をコミットのメッセージに書いて `--no-verify` で通す）・skill の `/comment-review` |
| **作業を報告する前に、skill の `/finish` で点検する。** テスト・検査・総ざらい・コメント・文書・引き継ぎを確認し、結果を表で報告する | `~/.claude/hooks/stop_check.py`（コードを変更した後に `cargo test` と `node scripts/plain-test.js` を実行していない場合と、返事が英語の場合は、返事を終えさせない） |
| **修正する前に [docs/design-rules.ja.md](docs/design-rules.ja.md)（設計の約束）を読む。** 不具合を直した際に、同じ種類の約束が無い場合は、表に1行追加し、その約束を破ると失敗する試験も追加する | `node scripts/rules-test.js`（書いた試験の実在） |
| **利用者に見える変更は、同じコミットで [CHANGELOG.ja.md](CHANGELOG.ja.md) の「Unreleased」の節に書く** | （手順） |
| **作業を終えるときは、[docs/handoff.ja.md](docs/handoff.ja.md) の一番上に節を追加する**（何をしました・何が残っています・どこで止まっています） | （手順） |

### 利用者の Mac に入っている共通の hook と skill

次の仕組みは、このリポジトリの外（`~/.claude/`）にあり、`~/.claude/hooks/projects.json` の amber の行を読んで動きます。
作業が止められた場合は、この表で理由を確認します。

| 仕組み | 動く時点 | 動き |
| --- | --- | --- |
| `hooks/guard.py` | Bash を実行する前 | `git add -A`・`git add .`・`git add --all` と、Electron を広く終了させる `pkill`・`killall` を止める |
| `hooks/session_start.py` | セッションの開始時 | 作業ツリー・未 push のコミット・未コミットの変更・引き継ぎの先頭の節を表示する |
| `hooks/test_marker.py`・`hooks/stop_check.py` | Bash の後・返事を終える前 | コードを変更した後に `cargo test` と `node scripts/plain-test.js` を実行していなければ、作業を続けさせる。返事が英語の場合は書き直させる |
| `hooks/wording_hook.py` | Edit・Write の後 | `node scripts/plain-test.js`（約1秒）を実行し、失敗したら直させる |
| `skills/comment-review/hook.py` | Edit・Write の後 | 足したコメントを点検する。使わない語は `scripts/plain-test.js` の `PLAIN` の表から読む |
| `.git/hooks/pre-commit` | コミットの前 | 足したコメントを点検し、疑いがあればコミットを止める |
| skill の `/finish` | 作業を報告する前 | 点検を行い、結果を表で報告する |
| skill の `/upload` | 「push して」「資材を上げて」と言われたとき | push と資材の確認を行う。版番号は本人が決める |

---

## 🔒 変更してはいけないもの

次のものを変更すると、**本人の端末からノートと設定が失われます。**

| 対象 | 理由 |
| --- | --- |
| バンドル ID `com.taketan.cian` | 変更すると iOS は別のアプリとして扱い、iPhone のノートと設定がすべて失われる |
| Xcode のターゲット名と `ios/Cian` | 同じ理由。**表示名は既に `amber`** のため、利用者に見える名前は変わらない |
| `cian.look` / `cian.autosave` / `cian.notes.root` などの UserDefaults のキー | 変更すると設定が失われる。**新しいキーは `amber.` で始める** |
| `~/Documents/cian` | 本人のノートが保存されている。デスクトップ版の初期設定はこのフォルダを参照する |

---

## 💀 繰り返し発生した不具合の型

繰り返し発生した不具合の種類と、それを防ぐ約束は [docs/design-rules.ja.md](docs/design-rules.ja.md) にまとめています。
**修正する前に読みます。** 最も危険な型は「画面に表示されているのに、保存されない」で、気付くのは何回か保存したあとになります。

---

## 🧭 迷ったときの判断の基準

- **「まだ作っていない」と「作らないと決めた」は、画面の上でもコードの上でも区別できません。**
  どちらなのかを `PLANS.ja.md` に書きます。
- **押下できるのに何も起きないボタンを作らない。** 選択させてから断るのが、最も悪い作りです。
- **caret の無い要素が1回のキー入力で消えるのは事故です。** 消す手段は、押下したときに表示する吹き出しに置きます。
- **通知が届かない場面がある機能は、そのことを画面に表示します。** 通知が届くように見せかけないこと。
- **観測したことと、推測しただけのことを分けて書きます。**
- **決まりの無いところを、自分の好みで決めない。** 本人が指定したことを、あとの作業で消さないこと。
  消す前に本人に確認します。

---

## 🔧 毎回実行する検査

```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
python3 scripts/requests.py          # 依頼の記録ファイル
node scripts/plain-test.js           # 普通の日本語
./scripts/walk.sh                    # 総ざらい（383 件・約 6 分）
```

**版を上げる際は、次の検査も実行します**（`*test*.js` の一括実行には含まれていないため）:

```bash
node scripts/contract.js             # crmaine との取り決め
python3 packaging/amber.py           # アイコンの葉の形（終了コード 1 が合格）
```

**版番号は5か所に書きます**（`Cargo.toml` / `gui/package.json` / `gui/package-lock.json` /
`MARKETING_VERSION` 2か所）。作業の順番は
`検査 → 版番号を5か所 → cargo build → ios-build.sh → commit → tag → push` です。
**`ios-build.sh` を先に実行しないと、`phone-install.sh` が途中で止まります。**

---

## 📱 iPhone

```bash
./scripts/ios-build.sh               # エンジンをビルドする（3 ターゲット）
./scripts/phone-install.sh           # 実機にインストールする
./scripts/walk-phone.sh              # 総ざらい（1001 件）
```

- **無料の署名は7日で期限が切れます。** 延長するには、プロビジョニングプロファイルを削除してからインストールし直します
  （`rm ~/Library/Developer/Xcode/UserData/Provisioning\ Profiles/*.mobileprovision`）。
  **この作業は `launchd` で自動実行しています**（依頼 709・`scripts/resign.sh`）。1日に1回期限を確認し、
  残りが4日を切った日だけインストールし直します。記録は `~/Library/Logs/amber-resign.log` に残ります。
- **初めてその端末にインストールした際は、本人の操作が1回だけ必要です。**
  設定 → 一般 → VPN とデバイス管理 → デベロッパ APP → 信頼
- **インストールしたあとは、端末から版番号を読み取って確認します**
  （`xcrun devicectl device info apps --device <UDID>`）。インストールの道具が表示する「インストールしました」だけを信用しないこと。
- **`navigationDestination(isPresented:)` を同じ画面に2つ置くと、あとの1つしか使われません。**
  遷移先は `NavigationStack(path:)` のパスで管理します。

---

## 🖥 この Mac の注意点

- **rustup は keg-only のため、PATH に含まれていません**（`/usr/local/opt/rustup/bin`）。
  ツールチェーン側の cargo を使わないと、「can't find crate for `core`」が発生します。
- **`[profile.ios]` が必要です。** release のプロファイルは `strip` で `_amber_call` の記号を削除してしまうためです。
- **swap が 6GB しかありません。** Electron の試験を2つ同時に実行すると、描画のプロセスがページングで止まり、
  **失敗する項目が毎回変わります。** この状態はコードの不具合と区別できません。
  試験の前に `uptime` と `sysctl vm.swapusage` を確認します。
- **総ざらいが止まったように見えた場合は、まず Mac の負荷を確認します。** CPU 使用率 0.1% は、
  止まっている証拠になりません（1件ごとに `await` で待つため）。

---

## 📚 ほかの文書

| 文書 | 内容 |
| --- | --- |
| [docs/handoff.ja.md](docs/handoff.ja.md) | 引き継ぎ（**作業を始める前に一番上の節を読む**） |
| [REQUESTS.ja.md](REQUESTS.ja.md) | 頼まれたことの記録（検査が内容を確認する） |
| [CHANGELOG.ja.md](CHANGELOG.ja.md) | 版ごとの変更の一覧（利用者向け） |
| [docs/design-rules.ja.md](docs/design-rules.ja.md) | 設計の約束（繰り返し発生した不具合の種類と、確認する試験） |
| [docs/code-standards.ja.md](docs/code-standards.ja.md) | コードの分け方とまとめ方の基準（DDD の領域と層・行数・関数の長さ・重複） |
| [docs/cleanup-plan.ja.md](docs/cleanup-plan.ja.md) | ソースの整理と品質の底上げの計画と進み具合 |
| [docs/feature-map.ja.md](docs/feature-map.ja.md) | 機能の所在の一覧（デスクトップ版・iPhone 版・core のどこにあるか） |
| [docs/source-notes.ja.md](docs/source-notes.ja.md) | ソースの詳しい説明（コメントに入りきらない設計の理由・仕様・使い方を、ファイルごとにまとめたもの） |
| [docs/wording-proposals.ja.md](docs/wording-proposals.ja.md) | 画面の文言の提案のうち、まだ直していないもの（直す前に本人に確認する） |
| [docs/verification-checklist.ja.md](docs/verification-checklist.ja.md) | 実機での確認項目（自動の試験では確認できず、本人が実機で確認するもの） |
| [PLANS.ja.md](PLANS.ja.md) | これから行うこと、行わないと決めたこと |
| [PAPER.ja.md](PAPER.ja.md) | 表示画面の設計（最も壊れやすい部分） |
| [docs/writing-style.ja.md](docs/writing-style.ja.md) | 文章の書き方 |
| [docs/on-device.ja.md](docs/on-device.ja.md) | 実機へのインストール |
| [docs/open-with.ja.md](docs/open-with.ja.md) | 他の形式のファイルを開く |
