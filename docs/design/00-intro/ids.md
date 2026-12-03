# ID の付け方と領域の区分

## 1. 領域の区分

amber の機能は、次の領域に分けて記載します。略号は、ID とファイル名に使用します。
領域は機能で分け、デスクトップ版と iPhone 版の違いは要件の表の「対象」の列で書き分けます（[writing-rules.md](writing-rules.md) 3章）。

| 略号 | 領域 | 主な内容 | 要件定義 | 基本設計 |
| --- | --- | --- | --- | --- |
| WRT | 書く | コードの画面、表示画面、図（mermaid）、vim、入力の補助、貼り付け | RQ-02-WRT | BD-03-WRT |
| NTE | ノート | 作成・保存・名前・移動・削除、前書き、タグ、ブックマーク、ロック、履歴、テンプレート、フォルダの色 | RQ-02-NTE | BD-03-NTE |
| LST | 一覧と検索 | ノートの一覧、並び順、まとめ方、絞り込み、検索 | RQ-02-LST | BD-03-LST |
| CAL | カレンダー | 月・週・日の表、予定、通知、端末の予定表、色、よその予定表、グループカレンダー、チームの CSV | RQ-02-CAL | BD-03-CAL |
| SYN | 同期・共有 | Google Drive への同期、統合、共有フォルダ | RQ-02-SYN | BD-03-SYN |
| IMP | 取り込み・書き出し | OneNote、ほかの形式のファイル、バックアップと復元、PDF | RQ-02-IMP | BD-03-IMP |
| UI | 画面と設定 | 3列の画面、テーマ、キー操作、命令の一覧、ダイアログ、初めて開いたときの案内、保存ディレクトリ、起動、core の呼び出し | RQ-02-UI | BD-02 |
| DEV | 開発 | 配布（Release の資材、署名、iPhone へのインストール）、試験の仕組み（総ざらい、総当たり、依頼の記録ファイルの検査、変異テスト） | RQ-03 | BD-07・BD-08 |

領域は、利用者の作業の1つの基準で分けます。画面（どの画面で起きるか）や版（どの版で起きるか）で分けないのは、
1つの依頼が「作業」と「画面」の両方に当てはまり、どちらの領域に入れるかを決められなくなるためです。

**依頼の主な領域は、「その機能が壊れたときに、利用者のどの作業が止まるか」で決めます。**
画面の文言・アイコンの依頼と、機能の試験が失敗した依頼は、その機能の領域に入れます。たとえば、カレンダーの画面の文言の依頼と、
Windows の CI でカレンダーの試験が失敗した依頼は、どちらも CAL です。利用者の作業が止まらない依頼（開発の文書・試験の仕組みそのもの・配布の資材）のみを DEV に入れます。
主な領域のほかに関係する領域は、要件の条件の列や未決事項に「副の領域」として書いてかまいません。

**会社向けの版は、領域にしません。** 会社向けの版の要件は、各領域の要件の表の「対象」の列に「デスクトップ版（会社向け）」と記載します。
会社向けの版で無効にする機能の一覧は、複数の領域にまたがるため、RQ-05 の「会社向けの版」の章にまとめます。

RQ-05 には、領域に属さない全体の前提・制約を記載します。RQ-05 の対象外とする事項の ID は、略号に `ALL` を使います（`RQ-C-ALL-01`）。

> **補足** どの領域にも当てはまらない機能が見つかった場合は、近い領域に含めず、[README.md](../README.md) の未決事項に記載してください。区分を追加するかどうかを議論するためです。

## 2. ID の形式

| 種類 | 形式 | 例 | 定義する箇所 |
| --- | --- | --- | --- |
| 要件定義のファイル | `RQ-<番号>[-<略号>]` | `RQ-02-CAL` | ファイルの見出し |
| 機能要件 | `RQ-F-<略号>-<連番2桁>` | `RQ-F-CAL-02` | 機能要件の表の1列目 |
| 非機能要件 | `RQ-N-<分類>-<連番2桁>` | `RQ-N-ENV-01` | 非機能要件の表の1列目 |
| 対象外とする事項 | `RQ-C-<略号>-<連番2桁>` | `RQ-C-CAL-01` | 対象外とする事項の表の1列目 |
| 依頼 | `REQUESTS.ja.md` の番号をそのまま使います | `711` | 依頼と検査の表の1列目 |
| 基本設計のファイル | `BD-<番号>[-<略号>]` | `BD-03-CAL` | ファイルの見出し |
| 詳細設計のファイル | `DD-<略号>-<連番2桁>` | `DD-CAL-02` | ファイルの見出し |

依頼の番号は、新しい依頼を追加する際に、すべての要件定義の中の最大の番号に1を足して付けます。
番号は、cian の依頼の記録ファイルの番号と続いています。同じ日に両方へ依頼を追加した場合でも、番号でどちらの依頼かを区別できるためです。

非機能要件は、次の6つに分類します。

| 分類 | 内容 |
| --- | --- |
| ENV | 動作環境（macOS、Windows、iOS、Intel の Mac） |
| PRF | 性能（大きいノートを開く時間など） |
| REL | 信頼性（保存の失敗、同期の衝突からの復旧） |
| SEC | セキュリティ・権限（ロック、OAuth の権限の範囲） |
| MNT | 保守性（試験、検査） |
| MIG | 移行（変えてはいけない名前、設定の引き継ぎ） |

## 3. ファイル名

ファイル名は `<ID>-<英語の短い名前>.md` とします（例: `RQ-02-CAL-calendar.md`）。
パスに日本語を使用しないのは、リンクとコマンドで扱いやすくするためです。タイトルは、ファイル内の見出しに日本語で記載します。

詳細設計は、領域ごとのフォルダに配置します（例: `30-detail/CAL/DD-CAL-01-month-table.md`）。

## 4. 以前の ID との対応

2026-12-03 に、領域を 12 から 8 に組み直しました（本人の決定）。編集（EDT）と表示画面（PAP）は書く（WRT）に、
共通（CMN）は画面と設定（UI）に、配布（DST）と試験の仕組み（TST）は開発（DEV）にまとめました。
会社向けの版（OFC）の要件は、それぞれの機能の領域へ移しました。
引き継ぎ・変更履歴など、以前の ID のまま残っている文書は、次の表で読み替えてください。
変更しなかった領域（NTE・LST・CAL・SYN・IMP・UI の 01〜33）と非機能要件（RQ-N）の ID は、そのままです。

| 以前の ID | 現在の ID |
| --- | --- |
| RQ-F-EDT-01 | RQ-F-WRT-01 |
| RQ-F-EDT-02 | RQ-F-WRT-02 |
| RQ-F-EDT-03 | RQ-F-WRT-03 |
| RQ-F-EDT-04 | RQ-F-WRT-04 |
| RQ-F-EDT-05 | RQ-F-WRT-05 |
| RQ-F-EDT-06 | RQ-F-WRT-06 |
| RQ-F-EDT-07 | RQ-F-WRT-07 |
| RQ-F-EDT-08 | RQ-F-WRT-08 |
| RQ-F-EDT-09 | RQ-F-WRT-09 |
| RQ-F-EDT-10 | RQ-F-WRT-10 |
| RQ-F-EDT-11 | RQ-F-WRT-11 |
| RQ-F-EDT-12 | RQ-F-WRT-12 |
| RQ-F-EDT-13 | RQ-F-WRT-13 |
| RQ-F-EDT-14 | RQ-F-WRT-14 |
| RQ-F-EDT-15 | RQ-F-WRT-15 |
| RQ-F-EDT-16 | RQ-F-WRT-16 |
| RQ-F-EDT-17 | RQ-F-WRT-17 |
| RQ-F-EDT-18 | RQ-F-WRT-18 |
| RQ-F-EDT-19 | RQ-F-WRT-19 |
| RQ-F-EDT-20 | RQ-F-WRT-20 |
| RQ-F-EDT-21 | RQ-F-WRT-21 |
| RQ-F-EDT-22 | RQ-F-WRT-22 |
| RQ-F-EDT-23 | RQ-F-WRT-23 |
| RQ-F-EDT-24 | RQ-F-WRT-24 |
| RQ-F-EDT-25 | RQ-F-WRT-25 |
| RQ-F-PAP-01 | RQ-F-WRT-26 |
| RQ-F-PAP-02 | RQ-F-WRT-27 |
| RQ-F-PAP-03 | RQ-F-WRT-28 |
| RQ-F-PAP-04 | RQ-F-WRT-29 |
| RQ-F-PAP-05 | RQ-F-WRT-30 |
| RQ-F-PAP-06 | RQ-F-WRT-31 |
| RQ-F-PAP-07 | RQ-F-WRT-32 |
| RQ-F-PAP-08 | RQ-F-WRT-33 |
| RQ-F-PAP-09 | RQ-F-WRT-34 |
| RQ-F-PAP-10 | RQ-F-WRT-35 |
| RQ-F-PAP-11 | RQ-F-WRT-36 |
| RQ-F-PAP-12 | RQ-F-WRT-37 |
| RQ-F-PAP-13 | RQ-F-WRT-38 |
| RQ-F-PAP-14 | RQ-F-WRT-39 |
| RQ-F-PAP-15 | RQ-F-WRT-40 |
| RQ-F-PAP-16 | RQ-F-WRT-41 |
| RQ-F-PAP-17 | RQ-F-WRT-42 |
| RQ-F-PAP-18 | RQ-F-WRT-43 |
| RQ-F-PAP-19 | RQ-F-WRT-44 |
| RQ-F-PAP-20 | RQ-F-WRT-45 |
| RQ-F-PAP-21 | RQ-F-WRT-46 |
| RQ-F-PAP-22 | RQ-F-WRT-47 |
| RQ-F-PAP-23 | RQ-F-WRT-48 |
| RQ-F-PAP-24 | RQ-F-WRT-49 |
| RQ-F-PAP-25 | RQ-F-WRT-50 |
| RQ-F-PAP-26 | RQ-F-WRT-51 |
| RQ-F-PAP-27 | RQ-F-WRT-52 |
| RQ-F-PAP-28 | RQ-F-WRT-53 |
| RQ-F-PAP-29 | RQ-F-WRT-54 |
| RQ-F-PAP-30 | RQ-F-WRT-55 |
| RQ-F-PAP-31 | RQ-F-WRT-56 |
| RQ-F-PAP-32 | RQ-F-WRT-57 |
| RQ-C-EDT-01 | RQ-C-WRT-01 |
| RQ-C-EDT-02 | RQ-C-WRT-02 |
| RQ-C-EDT-03 | RQ-C-WRT-03 |
| RQ-C-EDT-04 | RQ-C-WRT-04 |
| RQ-C-EDT-05 | RQ-C-WRT-05 |
| RQ-C-EDT-06 | RQ-C-WRT-06 |
| RQ-C-EDT-07 | RQ-C-WRT-07 |
| RQ-C-EDT-08 | RQ-C-WRT-08 |
| RQ-C-EDT-09 | RQ-C-WRT-09 |
| RQ-C-EDT-10 | RQ-C-WRT-10 |
| RQ-C-EDT-11 | RQ-C-WRT-11 |
| RQ-C-PAP-01 | RQ-C-WRT-12 |
| RQ-C-PAP-02 | RQ-C-WRT-13 |
| RQ-C-PAP-03 | RQ-C-WRT-14 |
| RQ-C-PAP-04 | RQ-C-WRT-15 |
| RQ-C-PAP-05 | RQ-C-WRT-16 |
| RQ-C-PAP-06 | RQ-C-WRT-17 |
| RQ-C-PAP-07 | RQ-C-WRT-18 |
| RQ-C-PAP-08 | RQ-C-WRT-19 |
| RQ-C-PAP-09 | RQ-C-WRT-20 |
| RQ-C-PAP-10 | RQ-C-WRT-21 |
| RQ-C-PAP-11 | RQ-C-WRT-22 |
| RQ-F-CMN-01 | RQ-F-UI-34 |
| RQ-F-CMN-02 | RQ-F-UI-35 |
| RQ-F-CMN-03 | RQ-F-UI-36 |
| RQ-F-CMN-04 | RQ-F-UI-37 |
| RQ-F-CMN-05 | RQ-F-UI-38 |
| RQ-F-CMN-06 | RQ-F-UI-39 |
| RQ-F-CMN-07 | RQ-F-UI-40 |
| RQ-F-CMN-08 | RQ-F-UI-41 |
| RQ-F-CMN-09 | RQ-F-UI-42 |
| RQ-F-CMN-10 | RQ-F-UI-43 |
| RQ-F-CMN-11 | RQ-F-UI-44 |
| RQ-F-CMN-12 | RQ-F-UI-45 |
| RQ-C-CMN-01 | RQ-C-ALL-01 |
| RQ-C-CMN-02 | RQ-C-ALL-02 |
| RQ-C-CMN-03 | RQ-C-ALL-03 |
| RQ-C-CMN-04 | RQ-C-ALL-04 |
| RQ-F-OFC-01 | RQ-F-UI-46 |
| RQ-F-OFC-02 | RQ-F-UI-47 |
| RQ-F-OFC-04 | RQ-F-UI-48 |
| RQ-F-OFC-06 | RQ-F-UI-49 |
| RQ-F-OFC-03 | RQ-F-SYN-25 |
| RQ-F-OFC-05 | RQ-F-CAL-28 |
| RQ-F-OFC-07 | RQ-F-DEV-30 |
| RQ-C-OFC-01 | RQ-C-CAL-14 |
| RQ-C-OFC-02 | RQ-C-UI-13 |
| RQ-F-DST-01 | RQ-F-DEV-01 |
| RQ-F-DST-02 | RQ-F-DEV-02 |
| RQ-F-DST-03 | RQ-F-DEV-03 |
| RQ-F-DST-04 | RQ-F-DEV-04 |
| RQ-F-DST-05 | RQ-F-DEV-05 |
| RQ-F-DST-06 | RQ-F-DEV-06 |
| RQ-F-DST-07 | RQ-F-DEV-07 |
| RQ-F-DST-08 | RQ-F-DEV-08 |
| RQ-F-DST-09 | RQ-F-DEV-09 |
| RQ-F-DST-10 | RQ-F-DEV-10 |
| RQ-F-DST-11 | RQ-F-DEV-11 |
| RQ-F-TST-01 | RQ-F-DEV-12 |
| RQ-F-TST-02 | RQ-F-DEV-13 |
| RQ-F-TST-03 | RQ-F-DEV-14 |
| RQ-F-TST-04 | RQ-F-DEV-15 |
| RQ-F-TST-05 | RQ-F-DEV-16 |
| RQ-F-TST-06 | RQ-F-DEV-17 |
| RQ-F-TST-07 | RQ-F-DEV-18 |
| RQ-F-TST-08 | RQ-F-DEV-19 |
| RQ-F-TST-09 | RQ-F-DEV-20 |
| RQ-F-TST-10 | RQ-F-DEV-21 |
| RQ-F-TST-11 | RQ-F-DEV-22 |
| RQ-F-TST-12 | RQ-F-DEV-23 |
| RQ-F-TST-13 | RQ-F-DEV-24 |
| RQ-F-TST-14 | RQ-F-DEV-25 |
| RQ-F-TST-15 | RQ-F-DEV-26 |
| RQ-F-TST-16 | RQ-F-DEV-27 |
| RQ-F-TST-17 | RQ-F-DEV-28 |
| RQ-F-TST-18 | RQ-F-DEV-29 |
| RQ-C-DST-01 | RQ-C-DEV-01 |
| RQ-C-DST-02 | RQ-C-DEV-02 |
| RQ-C-DST-03 | RQ-C-DEV-03 |
| RQ-C-DST-04 | RQ-C-DEV-04 |
| RQ-C-DST-05 | RQ-C-DEV-05 |
| RQ-C-TST-01 | RQ-C-DEV-06 |
| RQ-C-TST-02 | RQ-C-DEV-07 |
| RQ-C-TST-03 | RQ-C-DEV-08 |
| RQ-C-TST-04 | RQ-C-DEV-09 |
