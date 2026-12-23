#!/bin/zsh
# デスクトップ版の総ざらいを、利用者のデータから切り離した試験用のフォルダで1回実行する。
# 引数が無ければ総ざらい（walk.mjs）、`grid` なら総当たり（grid.mjs）である。詳しい説明: docs/source-notes.ja.md
set -e
here="${0:A:h}"
root="${here:h}"
# 末尾の `/` を削除してからつなげる。macOS の `TMPDIR` は `/` で終わり、パスに `//` が入るためである。
# デスクトップ版はパスを文字列で比べるため、`//` が入ると、自分の保存と外部の変更を区別できない。
tmp="${TMPDIR:-/tmp}"
work="${tmp%/}/amber-walk"
port="${PORT:-9333}"
# 試験用のホームフォルダ（`AMBER_TEST_HOME`）と設定ファイル。フォルダの構成は `gui/main.js` の `testDirs` と同じ。
home="$work/home"
state="$home/appData/amber/amber.json"

source "$here/own-settings.sh"

quit() {
  pkill -f 'Electron.*remote-debugging-port='"$port" 2>/dev/null || true
  pkill -f "http.server $siteport" 2>/dev/null || true
  pkill -f "fake-drive.js $driveport" 2>/dev/null || true
  sleep 1
  # OS の警告ダイアログを開いた Electron は通常の終了に応じないため、強制終了する。
  pkill -9 -f 'Electron.*remote-debugging-port='"$port" 2>/dev/null || true
  # 利用者の設定ファイルが変わっていないかを確認する。試験が途中で失敗した場合も確認する。
  check_mine
}
# 実行を断る確認は、後片付けの登録（trap）と作業フォルダの削除より先に行う。
# 後に行うと、断るだけの場合にも、実行中の別の総ざらいを終了させてしまうためである。

# 利用者の amber が開いている場合は、総ざらいを始めない（依頼 667）。
# 配布するアプリの名前は `cian.app` のため、`amb` と `cian` の両方の名前を探す。
if pgrep -f 'Applications/(amb|cian).*\.app/Contents/MacOS/' >/dev/null 2>&1; then
  echo "amber が開いています。終了してから、もう一度走らせてください。"
  exit 1
fi

# 作業ツリーから起動した Electron の数を返す。別の試験の実行中かを調べ、終了するまで待つためである（依頼 683）。
# Electron の試験を2つ同時に実行すると、メモリーが足りず、描画のプロセスが止まる。
busy() { pgrep -f 'gui/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron' 2>/dev/null | wc -l | tr -d ' '; }

# 10 秒ごとに調べ、Electron の無い状態が $1 回続いたら 0 を返す。$2 回調べても続かない場合は 1 を返す。
# 別の試験は Electron を何度も起動し直すため、1回無かっただけでは、試験が終わったと判断できない。
quiet() {
  run=0; seen=0
  while [ "$seen" -lt "$2" ]; do
    if [ "$(busy)" = "0" ]; then
      run=$((run + 1))
      [ "$run" -ge "$1" ] && return 0
    else
      run=0
    fi
    seen=$((seen + 1))
    sleep 10
  done
  return 1
}
# 最初から Electron が無くても 30 秒は確認する。別の試験の項目と項目のあいだに Electron が無い時間は数秒のため、
# 30 秒確認すれば区別できる。実行中の場合は、Electron が無い状態が 120 秒続くまで最大 30 分待つ。
if [ "$(busy)" != "0" ] || ! quiet 3 3; then
  echo "別の試験が実行中です。終了するまで待ちます（最大 30 分）。"
  if ! quiet 12 180; then
    echo "別の試験がまだ実行中です。別の試験が終了してから、もう一度実行してください。"
    echo
    echo "  2つ同時に実行すると、画面を描画するプロセスがページングで止まり、"
    echo "  関係のない項目が「固まっています」で失敗します。"
    exit 1
  fi
  echo "別の試験が終了しました。総ざらいを始めます。"
fi

# ディスクの空きが少ない場合は始めない。試験中に満杯になると、Electron がログの書き込みに失敗して
# OS の警告ダイアログを開き、閉じられるまで止まるためである。
need="${NEED_MB:-1500}"
free="$(df -m "$tmp" | awk 'NR==2 { print $4 }')"
if [ "$free" -lt "$need" ]; then
  echo "ディスクの空きが ${free}MB しかありません（${need}MB 以上が必要です）。空きを作ってから、もう一度実行してください。"
  exit 1
fi

trap quit EXIT INT TERM

rm -rf "$work"
mkdir -p "$work/home/Documents/amber" "$work/site"
notes="$work/home/Documents/amber"
mkdir -p "$notes/attachments" "$notes/仕事" "$notes/テンプレート" "$notes/家族"
# 2つ目の保存ディレクトリ（依頼 511）。総ざらいの中で追加し、削除する。
notes2="$work/home/Documents/二つ目"
mkdir -p "$notes2/持ち帰り"
cat > "$notes2/別口.md" <<'MD'
---
title: 別口
---
# 別口

二つ目の保存ディレクトリのノート。#別口
MD
cat > "$notes2/持ち帰り/宿題.md" <<'MD'
# 宿題

持ち帰りのフォルダの中。
MD

# 利用者の設定ファイルの状態を記録する。終了時に quit が、記録した状態と比べる。
before="$(print_mine)"

# 試験用の設定ファイルに、ようこそ画面と案内を表示済みと記録し、保存ディレクトリを試験用に変える（依頼 654・656・667）。
# どちらの画面も全体を覆うため、記録せずに始めると、総ざらいの項目が1件目からすべて失敗する。
mkdir -p "$(dirname "$state")"
AMBER_STATE="$state" AMBER_NOTES="$notes" python3 "$root/scripts/walk-first.py"

# ノートに表示する画像をコピーする。
cp "$root/packaging/welcome/attachments/amber.png" "$notes/attachments/" 2>/dev/null || true
# 行の途中に入力する項目のノート（依頼 461）。書式の無い長い段落を1つだけ入れる。
# よくばり.md は書式で文字列が細かく分かれていて、行の途中に caret を置けないためである。
cat > "$notes/途中.md" <<'MD'
---
title: 途中
created: 2026-09-01
---

# 途中

これは書式のない十分に長い段落なので、まん中あたりにカーソルを置けます。
MD

# 書式のボタンで書ける書式を一通り入れたノート。
cat > "$notes/よくばり.md" <<'MD'
---
title: よくばり
created: 2026-09-01
tags: [仕事, 急ぎ]
---

# よくばり

段落です。**太字**と*斜体*と~~取り消し~~と`コード`と[リンク](https://example.com/a)。

## 一覧

- ひとつ
- ふたつ
  - 入れ子

1. 番号
2. 番号

- [ ] やること
- [x] やった

## 表

| 朝 | 夕 |
| :--- | ---: |
| 掃除 | 片づけ |

> 引用です。

> [!NOTE]
> 注記です。

```rust
fn main() { println!("{}", 1); }
```

![amber の印](attachments/amber.png)

```mermaid
graph TD
  A --> B
```

---

　全角のインデント。
MD
printf -- '---\ntitle: 買い物\ncreated: 2026-09-08\ntags: [暮らし]\n---\n\n# 買い物\n\n- 牛乳\n- パン\n' > "$notes/買い物.md"
printf -- '---\ntitle: からっぽ\ncreated: 2026-09-06\n---\n\n' > "$notes/からっぽ.md"
printf -- '---\ntitle: 段取り\ncreated: 2026-09-07\ntags: [仕事]\n---\n\n# 段取り\n\n## 朝\n\n本文。\n' > "$notes/仕事/段取り.md"
printf -- '---\ntitle: 週報のひな型\ncreated: 2020-01-01\n---\n\n# 週報\n\n## やったこと\n' > "$notes/テンプレート/週報のひな型.md"
printf -- '---\ntitle: 買い物リスト\ncreated: 2026-09-05\n---\n\n# 買い物リスト\n\n- 家族のぶん\n' > "$notes/家族/買い物リスト.md"
# 競合コピーのファイル。クラウドのサービスが、同時の更新を検出したときに作成するファイルと同じ名前にする。
# 競合コピーがあるノートの一覧を開く処理を確認するためである。
printf -- '---\ntitle: 買い物\ncreated: 2026-09-08\n---\n\n# 買い物\n\n- 牛乳を二本\n' \
  > "$notes/買い物 (Taketan の競合コピー 2026-09-08).md"

# 往復の試験だけに使うノート。ほかの項目では操作しない。
# よくばり.md は書式のボタンの項目で書き換わり、壊れやすい行が往復の試験の前に消えるためである。
cat > "$notes/往復.md" <<'MD'
---
title: 往復
created: 2026-09-02
---

# 往復

　全角のインデントから始まる段落。
行末で折り返した  
つづき。

* 点は星のまま
* 二つめ

1. 番号は
1. 書いた通り
1. 3 つめ

> 引用。
> 二行目。

| 朝 | 夕 |
| :--- | ---: |
| 掃除 | 片づけ |

```rust
fn main() {}
```

![amber の印](attachments/amber.png)
MD

# コードブロックの項目が使うノート（依頼 644）。言語つきのコードブロックと段落を混ぜておく。
# コードブロックで囲む操作と、コードブロックの中に入力する操作を試験する。
cat > "$notes/枠.md" <<'MD'
---
title: 枠
created: 2026-09-03
---

前の段落。

```js
const a = 1;
```

後ろの段落。

もう一つの段落。

```rust
fn main() {
    let x = 1;
}
```
MD

# ファイル名の変更の項目が使うノート（依頼 492）。1行目でタイトルが決まるノートと、タイトルが重複するノート。
printf -- '名前は一行目から\n\n本文。\n' > "$notes/改名.md"
printf -- '# 買い物\n\n二本目。\n' > "$notes/二本目.md"

# 総当たり（`grid.mjs`）が使うノート。front matter のあるノートと無いノートを1本ずつ用意する。
# 中身は総当たりが毎回置き換える。
printf -- '---\ntitle: 総当たり\ncreated: 2026-09-01\n---\n\nここは総当たりのテストが使うノートです。\n' > "$notes/総当たり.md"
printf -- '一行目の段落。\n\n二行目の段落。\n' > "$notes/前書きなし.md"

# Windows で作成された形と、古い文字コードの日本語のノートを作成する。
# デスクトップ版で保存しても、文字コード・BOM・改行が変わらないことを確認するためである。
python3 "$here/fixtures.py" "$notes"

# Web ページの取り込みに使うページ（外部には接続しない）。
siteport="${SITEPORT:-8731}"
cat > "$work/site/index.html" <<'HTML'
<!doctype html><html><head><meta charset="utf-8">
<title>段取りの決め方 | 試しのページ</title></head><body>
<nav>案内</nav><article><h1>段取りの決め方</h1>
<p>まず<b>朝</b>に<a href="/次">次</a>を決めます。</p>
<ul><li>一つめ</li></ul><pre><code class="language-js">const a = 1;</code></pre>
</article><footer>足</footer></body></html>
HTML
# 外部の予定表（依頼 456）。一度きり・終日で複数日にまたがるもの・毎週の、3つの予定を入れる。
printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:%s\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Asia/Tokyo:20260904T183000\r\nSUMMARY:%s\r\nLOCATION:%s\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20260921\r\nDTEND;VALUE=DATE:20260924\r\nSUMMARY:%s\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Asia/Tokyo:20260907T200000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO\r\nSUMMARY:%s\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' \
  '家の予定' '歯医者' '駅前' '旅行' 'ごみ出し' > "$work/site/away.ics"
# チームの予定表（依頼 471）。`docs/team-csv.ja.md` に定めた形で作成する。
# BOM あり・CRLF・件名の中の読点・非公開・取り消し・複数日にまたがる終日の予定を含める。
python3 "$here/team-fixture.py" "$work/team.csv"

(cd "$work/site" && python3 -m http.server "$siteport" >/dev/null 2>&1 &)

# 偽の Google Drive（`scripts/fake-drive.js`）を起動し、Google に接続せずに同期を試験する。
# デスクトップ版には `AMBER_DRIVE_URL` と `AMBER_DRIVE_TOKEN` で渡し、サインイン済みの状態で動かす。
driveport="${DRIVEPORT:-8732}"
(node "$here/fake-drive.js" "$driveport" >/dev/null 2>&1 &)
sleep 0.5

# エンジンをビルドしてから、デスクトップ版を起動する。
# ビルドしないと、修正前のエンジンで試験が行われ、修正した判断を確認できないためである。
(cd "$root" && cargo build -q -p amber-server) || {
  echo "エンジン（amber-server）をビルドできません。"; exit 2
}

# 試験用のホームフォルダでデスクトップ版を起動する（依頼 717・760）。`${=…}` は、値を空白で分割する zsh の書き方である。
# 起動オプションは、キーチェーンの確認画面で止まることと、隠れたときにタイマーが遅くなることを防ぐ。
(cd "$root/gui" && env HOME="$home" AMBER_TEST_HOME="$home" AMBER_AWAKE=1 AMBER_DRIVE_URL="http://127.0.0.1:$driveport" AMBER_DRIVE_TOKEN=fake \
  ${=AMBER_ELECTRON:-npx electron} --remote-debugging-port="$port" --use-mock-keychain \
  --disable-background-timer-throttling --disable-renderer-backgrounding \
  --disable-features=IntensiveWakeUpThrottling . \
  >"$work/win.log" 2>&1 &)
for i in $(seq 1 40); do
  curl -s -m 1 "http://127.0.0.1:$port/json" >/dev/null 2>&1 && break
  sleep 0.5
done

# 実行するスクリプトを選ぶ（初期設定は総ざらい）。
script="${1:-walk}"
SITE="http://127.0.0.1:$siteport/" PORT="$port" NOTES="$notes" NOTES2="$notes2" TEAMCSV="$work/team.csv" TEST_HOME="$home" \
  DRIVE="http://127.0.0.1:$driveport" node "$here/$script.mjs"
