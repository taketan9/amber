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

そのため、依頼の記録ファイル（`REQUESTS.ja.md`）には「やらないと決めた」項目が並んでいます。
[PLANS.ja.md](PLANS.ja.md) の「やらないと決めたこと」も同じ考え方です。
**作らない理由を記録しておかないと、同じ機能を何度も作りかけるためです。**

## 起動する

```
./gui/run.sh        # Mac / Linux
gui\run.bat         # Windows
```

どちらのスクリプトも同じ処理を行います。エンジン（`amber-server`）をビルドし、`gui/node_modules` が無い場合は `npm install` を、
`gui/vendor/monaco` が無い場合は `node vendor.js` を実行してから、アプリを起動します。必要なものは **rustup と Node.js** の2つだけです。

**`gui/vendor/` は git に登録していません。** このフォルダには Monaco・vim・図の描画に使うライブラリを置きます。
数 MB あり、内容が変わらないファイルを、リポジトリを複製するたびに配布する理由が無いためです。
そのため、`run.sh` と `run.bat` は、初回の起動時のように `gui/vendor/monaco` が無い場合のみ `node vendor.js` を実行します。

## 今ある機能

- **デスクトップ版**（Electron）: フォルダ・ノート一覧・本文の3列の画面、表示画面のままでの直接の編集、
  Markdown の編集機能、vim、目次、図（mermaid）、テーマ、書き出し
- **iPhone 版**（SwiftUI）: 一覧・編集・タグ・お気に入り・フォルダの色・画像の貼り付け・
  通知つきの繰り返し・バックアップと復元
- **`amber-core`**（Rust）: すべての判断を行う部分です。**入出力と画面に依存しません。**
  タイトルの決め方、チェックの切り替え方、AND/OR の検索条件の解釈などを行います。
- **`amber-ffi`**: iPhone 版から core を呼び出す入口です。入口は1つで、JSON を渡すと JSON が返ります
  （`amber_call` / `amber_free`）。

## 今、重点的に作り込んでいるところ

**「表示」画面のまま書けることが、ambər の基本方針です。**
Inkdrop は編集画面とプレビュー画面が別で、利用者は記号の側でしか書けません。
そのため、この画面は違和感なく・不具合なく・美しく動く必要があります。
同時に、**この画面は最も壊れやすいところです。** 作業の内容は [PAPER.ja.md](PAPER.ja.md) に書いています。

## まだ無い機能

現在、同期先は Google Drive のみです。iCloud と OneDrive への同期には、まだ対応していません
（画面にも「iCloud と OneDrive には今後対応します」と表示しています）。
これから作る機能と、その決まったことは [PLANS.ja.md](PLANS.ja.md) にまとめています。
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
`ios-build.sh` は、この点を確認してから処理を行います。

## cian からの分離

2026-09-05 まで、amber は2画面ファイラ [cian](https://github.com/taketan9/cian) の中の1つのモードでした。
分離した理由は、規模を数えた結果です。**iPhone 版は 18,128 行の cian-core をすべて組み込んでいました。**
cian-core には、git・svn・SharePoint・差分・アーカイバなど、ノートを書くのに必要の無い機能がすべて含まれていました。

履歴はそのまま引き継いでいます。`git log --follow crates/amber-core/src/note.rs` を実行すると、
amber がファイラの一部だったころまで履歴をさかのぼれます。
