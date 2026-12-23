#!/bin/zsh
# デスクトップ版の総ざらいを、**利用者のデータから切り離した試験用の環境で**1回実行する。
#
#     scripts/walk.sh            # 総ざらい（walk.mjs）
#     scripts/walk.sh grid       # 総当たり：位置×操作の総当たり（grid.mjs）
#
# 処理の流れは次のとおりである。試験用のフォルダを作成する → デスクトップ版を起動する →
# `walk.mjs` を実行する → デスクトップ版を終了する → 利用者の設定が変わっていないかを確認する。
#
# **利用者のノートと設定は変更しない。** デスクトップ版に試験用のホームフォルダ
# （`AMBER_TEST_HOME`）を渡すと、設定（`amber.json`）・ドキュメント・
# 初めて開いたときの保存ディレクトリ・クラウドのフォルダが、すべてその下を指す
# （`gui/main.js`・依頼 717）。
#
# 利用者の設定をコピーして、終了後に書き戻す方式は使わない。macOS の Electron は
# `$HOME` を変えても `appData` の場所を変えないため、設定だけは利用者の設定ファイルに書き込まれる。
# また、コピーして書き戻す方式には次の3つの問題がある。途中で失敗すると元に戻らない。
# 実行中は利用者の設定ファイルそのものが書き換わる。利用者の amber が開いていると同じファイルを奪い合う。
#
# 終了時に**利用者の設定ファイルの更新日時と中身を比較し**、変わっていた場合は失敗として終了する。
set -e
here="${0:A:h}"
root="${here:h}"
# **末尾の `/` を削除してからつなげる。** macOS の `TMPDIR` は `/` で終わるため、
# そのままつなげると `…/T//amber-walk` のように `/` が重なる。デスクトップ版はパスを**文字列として**
# 比較するため、`//` が保存ディレクトリに入ると、**ファイルの変更の監視で検出した変更が
# 自分の保存によるものかを判別できなくなる。** その結果、`lastWrote` が消えず、
# 「二台目：こちらで保存する」の項目が失敗する。
tmp="${TMPDIR:-/tmp}"
work="${tmp%/}/amber-walk"
# 利用者の設定ファイル。**参照のみ**とする。終了時に変わっていないかを比較するため、
# 更新時刻・大きさ・ハッシュ値を記録する。
mine="$HOME/Library/Application Support/amber/amber.json"
port="${PORT:-9333}"
# 試験用のホームフォルダ（`AMBER_TEST_HOME`）と、その中の設定ファイル。フォルダの構成は `gui/main.js` の `testDirs` と同じ。
home="$work/home"
state="$home/appData/amber/amber.json"

# 利用者の設定ファイルの更新日時・大きさ・ハッシュ値を返す。ファイルが無い場合は「なし」を返す。
print_mine() {
  if [ -f "$mine" ]; then
    echo "$(stat -f '%m %z' "$mine") $(shasum -a 256 "$mine" | cut -d' ' -f1)"
  else
    echo "なし"
  fi
}

quit() {
  pkill -f 'Electron.*remote-debugging-port='"$port" 2>/dev/null || true
  pkill -f "http.server $siteport" 2>/dev/null || true
  pkill -f "fake-drive.js $driveport" 2>/dev/null || true
  sleep 1
  # OS の警告ダイアログを開いた Electron は通常の終了に応じないため、強制終了する。
  pkill -9 -f 'Electron.*remote-debugging-port='"$port" 2>/dev/null || true
  # **本物の設定が変わっていないかを、何があっても見る。** 試験が途中で失敗した場合も確認する。
  # 元に戻すのではなく、確認するだけである。試験用のホームフォルダが反映されていれば、利用者の設定は変更されないため。
  if [ -n "${before:-}" ]; then
    if [ "$(print_mine)" = "$before" ]; then
      echo "本物の設定は変わっていません"
    else
      echo "✗ 本物の設定（$mine）が変わりました"
      echo "  試験用のホームフォルダ（AMBER_TEST_HOME）が反映されていません。gui/main.js を確認してください。"
      exit 3
    fi
  fi
}
trap quit EXIT INT TERM

rm -rf "$work"
mkdir -p "$work/home/Documents/amber" "$work/site"
notes="$work/home/Documents/amber"
mkdir -p "$notes/attachments" "$notes/仕事" "$notes/テンプレート" "$notes/家族"
# **2つ目の保存ディレクトリ**（依頼 511）。総ざらいの中で追加し、削除する。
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

# **利用者の amber が開いている場合は、総ざらいを始めない**（依頼 667）。
#
# 現在は試験用のホームフォルダ（`AMBER_TEST_HOME`）でユーザーデータのフォルダ（`userData`）が
# 分かれているため（依頼 717）、2つのアプリが同じ `amber.json` を奪い合うことはない。
# **それでもこの確認を残すことを、本人が決めた。** `PLANS.ja.md` の「やらないと決めたこと」にも記載している。
#
# ユーザーデータのフォルダが分かれていない場合は、総ざらいが試し場に向けた設定を利用者の amber が上書きし、
# 総ざらいが利用者のノートを、同期先が drive のまま**空の偽 Drive** に向けるおそれがある。
# その状態で同期が進むと、利用者のノートがゴミ箱へ移る可能性がある。
# **配られているアプリの名前は `cian.app` である。**
# 表示名は amber だが、アプリの名前は cian のままである。バンドル ID と同じ理由で変更できない。
# そのため、`amb` で始まる名前だけを探すと、配布されている amber を検出できない。両方の名前を確認する。
if pgrep -f 'Applications/(amb|cian).*\.app/Contents/MacOS/' >/dev/null 2>&1; then
  echo "amber が開いています。終了してから、もう一度走らせてください。"
  exit 1
fi

# **別の試験が実行中の場合は、終了するまで待つ**（依頼 683・本人が決めた）。
#
# この Mac では Electron の試験を2つ同時に実行できない。swap が 6GB しかなく、
# 画面を描画するプロセスがページングで止まるためである。止まると「デスクトップ版が固まっています
# （1+1 の結果も返りません）」で失敗し、**失敗する項目が毎回異なる**ため、コードの不具合と区別できない。
#
# 確認する対象は、**作業場から起動した Electron の本体**（`gui/node_modules/.../MacOS/Electron`）である。
# 補助のプロセス（Helper）はパスに `Frameworks` が入るため、一致しない。この確認は自分の Electron を
# 起動する前に実行するため、自分自身は数えない。
busy() { pgrep -f 'gui/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron' 2>/dev/null | wc -l | tr -d ' '; }

# **Electron が一度終了しただけでは始めない。** 別の試験は Electron を**起動して終了し、また起動する**ため、
# そのあいだに必ず Electron が無い瞬間がある。そこで始めると、別の試験の次の起動と重なり、
# **関係のない項目で失敗する。** そのため、続けて空いていることを確認する。
# 10 秒ごとに確認し、Electron が無ければ回数を増やし、実行中であれば 0 に戻す。
# $1 回続けて Electron が無かった場合は 0 を返し、$2 回確認しても続かない場合は 1 を返す。
#
# **実行中を検出した場合も、すぐには戻らず 10 秒待ってから次の確認をする。**
# すぐに戻ると、外側の待つ繰り返しが一瞬で終わり、30 分待つはずの処理が 1 秒で中止されるため。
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

# 利用者の設定ファイルの状態を記録する。終了時の処理（quit）がこの値と比較する。
before="$(print_mine)"

# **ようこそ画面と案内は、表示済みとして設定に記録した状態で始める**（依頼 654・656）。
# どちらも画面全体を覆い、案内は「次へ」を押下するまで先へ進めない。記録せずに始めると、
# **総ざらいの項目が1件目からすべて失敗する。**
#
# **書き込む先は試験用のホームフォルダの設定ファイル**（`$state`）である。デスクトップ版に
# `AMBER_TEST_HOME` を渡すため、Electron はこちらを読み込む。利用者の設定は変更しない。
#
# スクリプト（`AMBER_DO`）で `showHello()` と `startTour()` を直接呼び出す項目があるため、
# 起動時に表示されなくても、2つの画面は確認できる。
#
# **保存ディレクトリも、ここで試し場に変更する**（依頼 667）。保存ディレクトリは
# **絶対パスで設定に記録されている**ため、`$HOME` を変えるだけでは変わらない。
# 設定が利用者のノートを指したままの場合、総ざらいが利用者のノートを操作するため。
# 総ざらいが用意する同期先は空の偽 Drive のため、利用者のノートに向けたまま同期が実行されると、
# amber は「同期先ですべて削除された」と判断するおそれがある。
mkdir -p "$(dirname "$state")"
AMBER_STATE="$state" AMBER_NOTES="$notes" python3 "$root/scripts/walk-first.py"

# 試験に使うノート。**書ける書式を一通り**入れておく。
cp "$root/packaging/welcome/attachments/amber.png" "$notes/attachments/" 2>/dev/null || true
# **行の途中に入力するためのノート**（依頼 461）。書式の無い長い段落を1つだけ入れる。
# よくばり.md は書式で文字列が細かく分かれていて、caret を「途中」に置けないため。
cat > "$notes/途中.md" <<'MD'
---
title: 途中
created: 2026-09-01
---

# 途中

これは書式のない十分に長い段落なので、まん中あたりにカーソルを置けます。
MD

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
# **競合コピーのファイル。** クラウドのサービスが同時の更新を検出したときに作成する形のファイルである。
# 競合コピーがあるノートの一覧を開く処理を確認するため、1本入れておく。
printf -- '---\ntitle: 買い物\ncreated: 2026-09-08\n---\n\n# 買い物\n\n- 牛乳を二本\n' \
  > "$notes/買い物 (Taketan の競合コピー 2026-09-08).md"

# **往復の試験だけに使うノート。ほかの項目はこのノートを操作しない。**
# 「よくばり」は書式のボタンの列のボタンを順に押下する項目でも使うため、往復の試験の時点では
# 壊れやすい行が残っておらず、前後の空白を削除する不具合を入れても往復の試験が失敗しないため。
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

# **コードブロックの項目が使うノート**（依頼 644）。色を付けるコードブロック（言語つき）と段落を混ぜておく。
# 表示画面で選択してコードブロックで囲む操作と、コードブロックの中に入力する操作を、このノートで試験する。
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

# **改名の項目が使うノート**（依頼 492）。1行目でタイトルが決まるノートと、タイトルが同じ2本目のノート。
printf -- '名前は一行目から\n\n本文。\n' > "$notes/改名.md"
printf -- '# 買い物\n\n二本目。\n' > "$notes/二本目.md"

# **総当たりが使うノート**（`grid.mjs`）。中身は総当たりが毎回置き換えるため、ここで用意するのは
# ファイルが1本あることと front matter だけである。front matter の無いノートも1本用意する。
printf -- '---\ntitle: 総当たり\ncreated: 2026-09-01\n---\n\nここは総当たりのテストが使うノートです。\n' > "$notes/総当たり.md"
printf -- '一行目の段落。\n\n二行目の段落。\n' > "$notes/前書きなし.md"

# **ほかの環境で作成された形のノート。** Windows で作成されたもの・古い文字コードの日本語のもの。
# core は読み込んだときの文字コード・BOM・改行のまま書き戻す。**デスクトップ版を通した場合も
# 同じになるか**を確認するため、これらのノートを入れておく。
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

# **偽の Google Drive**（`scripts/fake-drive.js`）。同期のアップロードとダウンロードを、Google に
# 接続せずに試験する。デスクトップ版には `AMBER_DRIVE_URL` と `AMBER_DRIVE_TOKEN` を渡し、
# 偽の Drive を Google Drive として扱い、サインイン済みの状態で動かす。利用者が使う処理には影響しない。
driveport="${DRIVEPORT:-8732}"
(node "$here/fake-drive.js" "$driveport" >/dev/null 2>&1 &)
sleep 0.5

# **エンジンをビルドしてからデスクトップ版を起動する。** デスクトップ版は起動時のエンジンの実行ファイルを
# 使い続けるため、ビルドしないと、修正した判断が反映されないまま試験が通るため。
(cd "$root" && cargo build -q -p amber-server) || {
  echo "エンジン（amber-server）をビルドできません。"; exit 2
}

# デスクトップ版を起動する。
# **タイマーの間引きを止める。** デスクトップ版が隠れる（画面が消える・ほかのウィンドウの下に入る）と、
# Chromium は数分でタイマーの実行を1分に1回まで間引く。間引かれると、総当たりの実行時間が大きく延び、
# 「応答が返ってきません」の失敗が混ざるため、起動オプションで止める。
# **ユーザーデータのフォルダ（`userData`）は、試験用のホームフォルダに置く**（`AMBER_TEST_HOME`・依頼 717）。
# 空のユーザーデータで起動した Electron はキーチェーンに問い合わせて止まるが、
# 下の `--use-mock-keychain` を付ければ、空のユーザーデータでも総ざらいが最後まで通る。
# `AMBER_AWAKE` は、後ろに隠れた試験用のアプリを App Nap で停止させないための設定である（`main.js`）。
# **起動オプション `--use-mock-keychain` を付ける。** `$HOME` を変えているため、Chromium が
# キーチェーンを `$HOME/Library/Keychains` から探して見つけられず、**利用者の画面に
# 「amber を保持するキーチェーンが見つかりません」と表示して、利用者が応答するまで止まる**ため。
# この起動オプションを付けると、Chromium はキーチェーンの代わりに一時的な保存領域を使うため、何も問い合わせない。
# `AMBER_ELECTRON` を渡した場合は、その Electron で起動する（`scripts/cal-electron.sh`・依頼 760）。
# **`${=…}` で空白ごとに分割する。** zsh は変数を空白で分割しないため、初期設定の `npx electron` が1語になるため。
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
