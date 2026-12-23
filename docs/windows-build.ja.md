# インターネットに接続できない Windows で使う

## Release に置いてあるもの（依頼 641）

GitHub の Release には、会社の環境で作成できないものだけを置いています。置いてあるのは次の 4 つです。

| 資材 | 大きさ | 用途 |
|---|---|---|
| `amber-src.zip` | 10MB | **会社へ持ち込む一式。** ビルドに必要なものがすべて入っている |
| `amber-dev.zip` | 30MB | 判断の処理（Rust）まで修正する場合に使う |
| `amber-gui.zip` | 4.5MB | 同梱する側（crmaine）が `vendor-amber\` に置く画面一式 |
| `amber-server-win-x64.exe.zip` | 1.7MB | 同上。エンジンの実行ファイル |

ビルド済みの `amber-win-x64-<版>.zip` は置いていません。
会社の端末には Node と Electron があり、下のコマンド1行で同じものを作成できるためです。
120MB のファイルを版ごとに置く必要はありません。

**Windows の ambər には、同期と Google カレンダーを入れません。**
下のコマンドは、初期設定では**会社向け（office）のみ**をビルドします。
会社向けでは、同期・iCal 購読・グループ共有がメニューにも ⌘⇧P にも表示されず、外部への接続も行いません。

**カレンダー画面とチームの CSV は、会社向けにも残っています。**
どちらも会社の Outlook が書き出したファイルを読み込むだけで、外部へは何も送信しないためです（[team-csv.ja.md](team-csv.ja.md)）。

会社向けと通常の版の違いは、`gui\edition.json` があるかどうかだけです。
手元で表示を比べる場合は、環境変数で切り替えるほうが早く確認できます。

```bash
AMBER_EDITION=office ./gui/run.sh
```

Mac と Linux のエンジンと `amber-cal-mac` も置いていません。
手元の Mac には Rust と Xcode があり、その Mac でビルドすれば作成できるためです。
CI はこれまでどおりすべてをビルドしているため、必要な場合は `gh run download` で取得できます。

---

ここから下は、**自分でビルドする場合**の手順です。

---

## いちばん手軽な方法：`amber-src.zip` を持ち込む（依頼 639）

cian や crmaine と同じ方法です。
持ち込むのは 1 ファイルのみで、会社ではビルドを実行するだけです。

1. Release から **`amber-src.zip`**（10MB 程度）をダウンロードし、USB メモリで運びます。
2. 会社の端末で展開します（`amber-src\` が1つ作成されます）。
3. `amber-src\` の中でコマンドプロンプトを開き、次の1行を実行します。

```
node scripts\build-win.js --electron C:\electron-v33.4.11-win32-x64
```

`dist\` に、次の**3 つ**が作成されます。

| ファイル | 内容 |
|---|---|
| `amber-gui.zip` | 同梱する側（crmaine）へ渡す画面一式 |
| `amber-server-win-x64.exe.zip` | エンジンの実行ファイル |
| `amber-win-x64-office-<版>.zip` | 会社向けの ambər 本体 |

- **必要なものは Node と Electron の一式のみです。** Rust も npm も python も必要ありません
  （エンジンと `gui/vendor/` は一式に含まれています）。
- **一式に Electron は含まれていません。** Electron は 100MB 程度あり、会社には cian 用の Electron が既にあるためです。
- 名前とアイコンを exe に埋め込む場合は、`--rcedit C:\tools\rcedit-x64.exe` を追加します。
- 通常の版（同期あり）も必要な場合は、`--full` を追加します。
- **このビルドは、ネットワークに一度も接続しません。**

手元で `amber-src.zip` を作成し直す場合は、次のように実行します。

```bash
cd gui && npm ci && node vendor.js && cd ..
gh release download --pattern amber-server-win-x64.exe.zip --dir dist
unzip dist/amber-server-win-x64.exe.zip -d dist
node scripts/src-zip.js --engine dist/amber-server-win-x64.exe --out out/amber-src.zip
```

**CI は、この一式から会社と同じコマンドでビルドし、3 つのファイルが作成されたかを数えて確認します**
（`release.yml` の「一式から、会社と同じ手順でビルドしてみる」）。
配布したあとに会社でビルドの失敗が分かると、一式の作成と持ち込みをやり直すことになるためです。

---

## 会社でソースを修正する方法：`amber-dev.zip`（依頼 640）

判断の処理（Rust）まで会社で修正する場合は、Release の `amber-dev.zip`（**30MB**）と **Rust 本体**を持ち込みます。

```
amber-dev\
  はじめに読んでください.txt                  ← Rust のダウンロード先が書いてある
  amber\                                     ← ソース一式（試験と依頼の記録ファイルを含む）
    .cargo\config.toml                       ← 依存ライブラリは隣の vendor から読み込む
    vendor\                                  ← 依存の実体（cargo vendor）
    amber-server-win-x64.exe                  ← ビルド済みのエンジン
```

**Rust 本体（375MB）は、この一式に含まれていません**（依頼 641）。
Rust 本体は amber の版が変わっても 1 バイトも変わりません。
そのため、版ごとに置くと、同じ 375MB がタグの数だけ増えます。
インターネットに接続できないのは**会社の端末**のみで、ダウンロードする人の手元の端末は接続できます。
Rust 本体は**一度だけ**ダウンロードし、`amber-dev.zip` と一緒に USB メモリへ入れてください。
次回からは同じ Rust 本体を使い回せます。

```
https://static.rust-lang.org/dist/rust-<版>-x86_64-pc-windows-gnu.msi
```

Rust の版は、`はじめに読んでください.txt` に書き込んであります。
この版は、CI がビルドに成功したことを確認した版です。
そのため、会社でインストールする Rust と、CI で確認した Rust が同じものになります。

1. ダウンロードした `rust-<版>-x86_64-pc-windows-gnu.msi` をダブルクリックしてインストールします
   （**Visual Studio は必要ありません。** このインストーラに、ビルドに必要なものがすべて入っています）。
2. `cd amber` を実行します。
3. ビルドします：`cargo build --release -p amber-server --target x86_64-pc-windows-gnu`
4. 試験を実行します：`cargo test --workspace` ／ `python scripts\requests.py`

**会社の端末で実行できない試験**は、次のとおりです。

- jsdom を使う試験（`paper-test` など）：npm が必要なため
- iPhone 版の試験：Mac と Xcode が必要なため

**MSVC 版ではなく gnu 版を使う理由**は、インストーラ 1 つでビルドできるためです。
MSVC 版は、Visual Studio の Build Tools（数 GB）が別に必要です。
CI は毎回 gnu 版でエンジンをビルドし、起動を確認してから zip にまとめています
（`release.yml` の「自己完結版（gnu）で、エンジンをビルドしてみる」）。

**必要なディスク容量**は、Rust 本体で 1.2GB 程度、`target\` で 2〜3GB です。

---

## Electron ごと持ち込む方法（`offline-kit`）

会社に Electron が無い場合は、この方法（300MB 程度）を使います。

### 自宅で行うこと（一度だけ）

```bash
cd gui && npm install && node vendor.js   # エディタと図の実体（16MB・git には入らない）
cd .. && gh release download --pattern amber-server-win-x64.exe.zip --dir dist
unzip dist/amber-server-win-x64.exe.zip -d dist
node scripts/offline-kit.js --out dist --zip
```

Electron の一式（`electron-v33.4.11-win32-x64`）がリポジトリと同じ階層にある場合、`offline-kit.js` が自動で使用します。
無い場合は、[electron/releases](https://github.com/electron/electron/releases) から
`electron-v33.4.11-win32-x64.zip` をダウンロードして展開し、`--electron` でそのフォルダを指定します。

`dist/amber-kit-<版>.zip`（300MB 程度）が作成されます。**このファイルを USB メモリで運びます。**

中身は次のとおりです。

| 中身 | 説明 |
|---|---|
| `amber/` | 現在の **HEAD** の中身（`git archive`）＋ `gui/vendor/` |
| `electron-v33.4.11-win32-x64/` | Electron の一式 |
| `amber-server-win-x64.exe` | エンジン。**C ランタイム（CRT）を静的にリンク**しているため、置くだけで動作する（Visual C++ の再頒布可能パッケージが不要） |
| `rcedit-x64.exe` | exe のアイコンと名前を埋め込むツール（`--rcedit` を指定した場合のみ含まれる） |
| `組み方.txt` | 下と同じ手順が、実際のパスつきで書いてある |

**コミットしていない変更は含まれません。** `git archive` は HEAD の内容のみを使うためです。
修正したばかりの内容を持ち込む場合は、先にコミットしてください。
コミットしていない変更がある場合は、`offline-kit.js` がまとめる際に「一式に入るのは HEAD の中身です」と表示します。

---

### 会社で行うこと（`offline-kit` を持ち込んだ場合）

必要なものは **Node.js のみ**です（`node --version` が実行できること）。このビルドは、ネットワークに一度も接続しません。

```
cd C:\amber-kit\amber

node scripts\pack.js --out dist --platform win32 ^
  --electron ..\electron-v33.4.11-win32-x64 ^
  --engine ..\amber-server-win-x64.exe ^
  --rcedit ..\rcedit-x64.exe ^
  --zip
```

`dist\amber-win-x64\amber.exe` が作成されます。`--zip` を付けると、配布用の zip も作成されます。

**会社向けをビルドする場合**は、`--edition office` を追加します。
その場合、出力先は `dist\amber-win-x64-office\` に変わります。
出力先の名前を分けないと、どちらの版を配布しているのかを手元で区別できないためです。

**cian と同じオプション名でも指定できます。** `--platform win32` は `--win` と、`--engine` は `--server` と同じ意味です。
利用者が使い慣れているほうの名前で指定できるようにするためです。

---

## 失敗しやすいところ

| 表示される内容・起きること | 原因と対処 |
|---|---|
| **`gui/vendor/` がありません** | 持ち込んだ一式の `amber\gui\vendor` が欠けていることが原因です。`gui/vendor/` は `npm install` が作成したものをコピーしたもので、git には含まれていないため、インターネットに接続できない環境では作成できません。一式を持ち込み直してください。`pack.js` は、Electron（200MB 程度）をコピーする前にこのエラーを表示する仕組みです |
| **exe のアイコンが Electron のまま** | `--rcedit` を指定していないか、Windows 以外でビルドしていることが原因です。アイコンと名前は PE のリソースのため、**Windows でしか埋め込めません**。Windows で `--rcedit` を指定してビルドしてください |
| **zip の日本語のファイル名が文字化けする** | `Compress-Archive` で zip を作成し直したことが原因です。`scripts/zip.js` は UTF-8 フラグ（汎用ビット 11）を必ず設定しますが、`Compress-Archive` は設定しません。`scripts/zip.js` で作成した zip をそのまま使ってください |
| **エンジンだけが古い** | `amber-server-win-x64.exe` は Release の資材のため、リポジトリを更新しても自動では更新されないことが原因です。版を上げた場合は、エンジンをダウンロードし直してください |

---

## electron-builder を使わない理由

electron-builder は、ビルド中にインターネットからファイルを取得します。
そのため、インターネットに接続できない環境では動作しません。
接続できる環境でも、途中で失敗すると不完全な生成物が残り、その生成物は正常なものと区別できません
（crmaine の whl と vsce で、2回発生しています）。
`scripts/pack.js` はファイルをコピーするだけで生成物を作成し、**最後に必ずファイルの数を確認して**、欠けている場合は失敗にします。
