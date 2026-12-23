# ambər

**Advanced Markdown Browser & Editor for Readability**
（読みやすさのための Markdown の閲覧・編集アプリ）

名前の `ə` はシュワー（曖昧母音）と呼ばれる記号で、弱く発音する e の音を表します。

amber のノートは普通の Markdown ファイルです。フォルダの構成がそのまま索引になり、タイトルとタグは front matter に書きます。
**amber は独自の形式や隠れたデータベースを持ちません。**
そのため、別のアプリで開いても、10 年後に開いても、ノートは普通のテキストファイルとして読めます。

## 作るものと作らないものの決め方

**初めて使う人が気軽に使い始めて、思ったより多くのことができるアプリを目指します。**
スマートフォンで言えば、iPhone の位置です（本人が 2026-09-08 に決めた方針です）。

- **一生に一度使うかどうかの機能は作りません。** メニューに1行増えるたびに、毎日使う項目が1行ずつ下がるためです。
  「あると便利」な機能の多くは、「無くても困らない」機能です。
- その代わりに、**見た目と操作の感触に時間を使います。** 押下したときの反応・caret（文字の入力位置）の移動先・
  記号の表示のしかた・画面の文言が対象です。
- **言葉が無くても分かるところは、言葉を使わずに操作とアイコンで示します。**
  将来、端末の言語に合わせて配布する際の作業を減らすためです。また、アイコンのほうが速く読み取れるためです。
- **できることを増やすより、できることを快適にします。**

作らないと決めた機能は、依頼の記録ファイル（`REQUESTS.ja.md`）と、[PLANS.ja.md](PLANS.ja.md) の「やらないと決めたこと」に理由とともに記録します。
**理由の記録が無いと、作らないと決めた機能を、後からもう一度作り始めてしまうためです。**

## 起動する

```
./gui/run.sh        # Mac / Linux
gui\run.bat         # Windows
```

どちらのスクリプトも同じ処理を行います。エンジン（`amber-server`）をビルドし、`gui/node_modules` が無い場合は `npm install` を、
`gui/vendor/monaco` が無い場合は `node vendor.js` を実行してから、アプリを起動します。必要なものは **rustup と Node.js** の2つだけです。

**`gui/vendor/` は git に登録していません。** このフォルダには Monaco・vim・図の描画に使うライブラリを置きます。
合計で 16MB 程度あり、内容も変わらないため、リポジトリを複製するたびに配布する必要がありません。
そのため、`run.sh` と `run.bat` は、初回の起動時のように `gui/vendor/monaco` が無い場合のみ `node vendor.js` を実行します。

## 今ある機能

- **デスクトップ版**（Electron）: フォルダ・ノート一覧・本文の3列の画面、表示画面での直接の編集、
  Markdown の編集機能、vim、目次、図（mermaid）、テーマ、書き出し、過去バージョン、ロック、OneNote の取り込み
- **iPhone 版**（SwiftUI）: 一覧・編集・タグ・ブックマーク・フォルダの色・画像の貼り付け・
  通知つきの繰り返し・バックアップと復元・過去バージョン・ロック
- **カレンダー**（両方の版）: 月・週・日の表示、端末の予定表の予定の追加と修正、グループカレンダー、ほかの予定表（iCal の URL）の表示
- **同期と共有**（両方の版）: Google Drive との同期、同じノートを2台で編集した場合のマージ、共有フォルダへの招待
- **`amber-core`**（Rust）: すべての判断を行う部分です。**入出力と画面に依存しません。**
  タイトルの決め方、チェックの切り替え方、AND/OR の検索条件の解釈などを行います。
- **`amber-ffi`**: iPhone 版から core を呼び出す入口です。入口は1つで、JSON を渡すと JSON が返ります
  （`amber_call` / `amber_free`）。

## 今、重点的に作り込んでいるところ

**「表示」画面のまま書けることが、ambər の基本方針です。**
Inkdrop は編集画面とプレビュー画面が別で、利用者は Markdown の記号が並ぶ編集画面でしか書けません。
ambər では「表示」画面が書く場所になるため、操作の違和感と不具合を無くし、見た目も美しく整えます。
一方で、**「表示」画面は最も壊れやすい部分です。** 設計は [PAPER.ja.md](PAPER.ja.md) に書いています。

## まだ無い機能

現在、同期先は Google Drive のみです。iCloud と OneDrive への同期には、まだ対応していません
（画面にも「iCloud と OneDrive には今後対応します」と表示しています）。
これから作る機能の内容は [PLANS.ja.md](PLANS.ja.md) にまとめています。
PLANS.ja.md には、**決まったこと・まだ決まっていないこと・やらないと決めたこと**を分けて書きます。
「まだ作っていない」機能と「作らないことにした」機能は、画面の上では区別できないためです。

## ビルドと試験

```
cargo test --workspace          # core の判断の試験
node scripts/diagram-test.js    # 図を編集しても、図の元の文字が失われないか
node scripts/paper-test.js      # 「表示」画面で入力しても、文字が失われないか
node scripts/round-test.js      # テキスト → 画面 → テキスト の順に変換して、元に戻るか（総当たり）
node scripts/key-test.js        # 「表示」画面でキーを押下したときに、テキストがどう変わるか
node scripts/win-test.js        # Windows のパスとキーボード（Mac では発生しない不具合）
node scripts/screen-test.js     # デスクトップ版の画面の関数（名前の重複・コマンドの一覧・カレンダーの招待）
node scripts/plain-test.js      # コメントと文書が普通の日本語で書かれているか（依頼 642）
node scripts/contract.js        # amber を同梱する crmaine との取り決めが守られているか
node gui/vendor.js              # Monaco・vim・mermaid をダウンロードする（git に登録していない）
./scripts/ios-build.sh          # iPhone 版のエンジン（3つのターゲットをビルドし、関数の名前まで確認する）
python3 packaging/amber_icon.py # アイコンを生成する
python3 scripts/requests.py     # 依頼されたことが守られているか
python3 scripts/shipped.py      # デスクトップ版に配布していない変更が溜まっていないか
```

**iPhone 版のビルドも `gui/vendor/` を参照します。** iPhone 版でも図は mermaid が描画するためです。
`node gui/vendor.js` を実行していない作業ツリーからビルドすると、**図が表示されないアプリ**ができます。
この場合、アプリは異常終了せず、図の部分はテキストのまま表示されます。
Xcode の「図の道具」のビルド段階が、この状態を警告として表示します。

**rustup は keg-only のため、PATH に含まれていません**（`/usr/local/opt/rustup/bin`）。
ツールチェーン側の cargo を使わないと、Homebrew の rustc が使われ、「can't find crate for `core`」で止まります。
`ios-build.sh` は、rustup のツールチェーンを探し、その中の cargo でビルドします。

## cian からの分離

2026-09-05 まで、amber は2画面ファイラ [cian](https://github.com/taketan9/cian) の中の1つのモードでした。
分離したのは、ノートに必要の無いコードが iPhone 版に大量に含まれていたためです。**iPhone 版は 18,128 行の cian-core をすべて組み込んでいました。**
cian-core には、git・svn・SharePoint・差分・アーカイバなど、ファイラのための機能も入っていました。

履歴はそのまま引き継いでいます。`git log --follow crates/amber-core/src/note.rs` を実行すると、
amber がファイラの一部だったころまで履歴をさかのぼれます。
