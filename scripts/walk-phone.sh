#!/bin/zsh
# **iPhone の総ざらい**（依頼 448）。デスクトップ版の `walk.sh` に相当する。
#
#     scripts/walk-phone.sh
#
# 起動オプション `--walk` を付けて起動すると、iPhone 版は画面の代わりに `ios/Cian/Walk.swift` を実行し、
# 失敗した件数を表示して自分で終了する。`Walk.swift` は `#if DEBUG` の中にあるため、配布するアプリには含まれない。
#
# **アプリを削除してから入れ直し、空の状態から始める。** そのため、保存ディレクトリを決める処理も、
# サンプルのノートを入れる処理も、毎回実行される。デスクトップ版の `first-run.sh` と同じ考え方である。
# 利用者のノートは変更しない。シミュレータの iPhone 版は、アプリ専用の保存領域の中で動くため。
set -e
here="${0:A:h}"
root="${here:h}"
dev="${DEVICE:-iPhone 16 Pro}"
app="com.taketan.cian"
port="${PORT:-8778}"
work="${TMPDIR:-/tmp}/amber-phone-walk"

quit() {
  [ -n "$site" ] && kill "$site" 2>/dev/null
  pkill -f "fake-drive.js $driveport" 2>/dev/null || true
  rm -rf "$work"
}
trap quit EXIT INT TERM

# Web ページの取り込みを確認するための、手元のページを1つ作成する。**外部のページでは試験しない。**
# 外部のページの内容が変わった場合に、失敗の原因が amber か相手のページかを区別できなくなるため。
need="${NEED_MB:-1500}"
free="$(df -m "${TMPDIR:-/tmp}" | awk 'NR==2 { print $4 }')"
if [ "$free" -lt "$need" ]; then
  echo "ディスクの空きが ${free}MB しかありません（${need}MB 以上が必要です）。空きを作ってから、もう一度実行してください。"
  exit 1
fi
rm -rf "$work"; mkdir -p "$work"
cat > "$work/index.html" <<'PAGE'
<!doctype html><html lang="ja"><head><meta charset="utf-8">
<title>取り込みの試し | example</title></head><body>
<nav><a href="/">戻る</a></nav>
<article><h1>取り込みの試し</h1>
<p>本文の一段落目。<a href="/next">続き</a>があります。</p>
<p>本文らしいところだけ採るかを見たいので、案内や足より文字を多くしておきます。
だからこの段落はわざと長く書いてあります。もっと長く。もっと長く。</p>
</article><footer>足の文字。</footer></body></html>
PAGE
# 外部の予定表（依頼 456）。総ざらいが読み込む .ics ファイルを1つ作成する。
printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:%s\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Asia/Tokyo:20260904T183000\r\nSUMMARY:%s\r\nLOCATION:%s\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20260921\r\nDTEND;VALUE=DATE:20260924\r\nSUMMARY:%s\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART;TZID=Asia/Tokyo:20260907T200000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO\r\nSUMMARY:%s\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n' \
  '家の予定' '歯医者' '駅前' '旅行' 'ごみ出し' > "$work/away.ics"

# **サーバーは括弧（サブシェル）の中で起動しない。**
# 括弧の中で起動すると `$!` がサブシェルのプロセス番号になり、終了処理でサーバーが停止されずに残るため。
python3 -m http.server "$port" --directory "$work" >/dev/null 2>&1 &
site=$!
# **偽の Google Drive**（依頼 500）。iPhone 版の同期を、Google に接続せずに試験するため。
driveport="${DRIVEPORT:-8733}"
(node "$here/fake-drive.js" "$driveport" >/dev/null 2>&1 &)

boot=$(xcrun simctl list devices booted | grep -o '([0-9A-F-]\{36\})' | head -1 | tr -d '()')
if [ -z "$boot" ]; then
  xcrun simctl boot "$dev"
  sleep 8
  boot=$(xcrun simctl list devices booted | grep -o '([0-9A-F-]\{36\})' | head -1 | tr -d '()')
fi
[ -n "$boot" ] || { echo "iPhone のシミュレータが起動していません。"; exit 2 }

(cd "$root" && ./scripts/ios-build.sh >/dev/null 2>&1) || { echo "エンジンをビルドできません（scripts/ios-build.sh）。"; exit 2 }
(cd "$root/ios" && xcodebuild -project Cian.xcodeproj -scheme Cian \
  -sdk iphonesimulator -destination "platform=iOS Simulator,name=$dev" \
  -quiet build 2>&1 | grep -E 'error:' ) && { echo "iPhone 版をビルドできません。"; exit 2 }

built=$(ls -d ~/Library/Developer/Xcode/DerivedData/Cian-*/Build/Products/Debug-iphonesimulator/Cian.app 2>/dev/null | head -1)
[ -d "$built" ] || { echo "ビルドした iPhone 版（Cian.app）が見つかりません。"; exit 2 }

# **アプリを削除してから入れる。** 前回のノートが残っていると、「2回目は増えない」の確認が
# 1回目から2回目の状態で始まり、初回の処理を確認できないため。
xcrun simctl uninstall "$boot" "$app" >/dev/null 2>&1 || true
xcrun simctl install "$boot" "$built"
# **カレンダーへのアクセスを先に許可しておく。** 総ざらいは許可を求める画面のボタンを押下できない。
# そのため、ここで許可しておかないと「許可されていない」場合の処理しか確認できない（依頼 460）。
xcrun simctl privacy "$boot" grant calendar "$app" >/dev/null 2>&1 || true

out="$work/out.txt"
# 項目が進まない場合は、`Walk.swift` の `WalkGuard` が失敗として終了する（秒数は `STALL` で変更できる）。
# アプリが起動しない場合は `WalkGuard` も動かないため、`LIMIT` 秒（初期設定は 1,800 秒）で打ち切る。
SIMCTL_CHILD_SITE="http://127.0.0.1:$port/" SIMCTL_CHILD_STALL="${STALL:-300}" \
  SIMCTL_CHILD_AMBER_DRIVE_URL="http://127.0.0.1:$driveport" SIMCTL_CHILD_AMBER_DRIVE_TOKEN=fake \
  SIMCTL_CHILD_AMBER_DEVICE="試しの iPhone" \
  xcrun simctl launch --console-pty "$boot" "$app" --walk > "$out" 2>&1 &
launch=$!
for i in $(seq 1 "${LIMIT:-1800}"); do
  kill -0 "$launch" 2>/dev/null || break
  sleep 1
done
late=
if kill -0 "$launch" 2>/dev/null; then
  late=1
  kill "$launch" 2>/dev/null || true
  xcrun simctl terminate "$boot" "$app" >/dev/null 2>&1 || true
fi
wait "$launch" 2>/dev/null || true
cat "$out"
if [ -n "$late" ]; then
  echo "✗ ${LIMIT:-1800} 秒たっても総ざらいが終わらないため、打ち切りました"
  exit 1
fi
xcrun simctl uninstall "$boot" "$app" >/dev/null 2>&1 || true

# **`set -e` の下では `a && exit 1` と書かない。**
# grep が一致しなかった場合に grep 自体の失敗でスクリプトが終了し、試験が通ったのに失敗として終わるため。
if grep -q 'おかしいです' "$out"; then
  exit 1
fi
if grep -q '落ちたものはありません' "$out"; then
  exit 0
fi
echo "iPhone 版から結果が返ってきませんでした。"
exit 2
