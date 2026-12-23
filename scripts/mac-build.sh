#!/bin/zsh
# Mac の予定表を読み書きするツール（target/mac/amber-cal）をビルドする（依頼 462）。実行: scripts/mac-build.sh
# 予定表の API（EventKit）を iPhone 版と同じように使うため、Swift で書いている。
set -e
here="${0:A:h}"
root="${here:h}"
mkdir -p "$root/target/mac"
# 予定表を使う理由の文を含む Info.plist を、実行ファイルに埋め込む（依頼 466）。
# 理由の文が無い実行ファイルからの要求を、macOS は確認の画面を表示せずに断るためである。
xcrun swiftc -O -swift-version 5 \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist \
  -Xlinker "$root/mac/amber-cal.plist" \
  -o "$root/target/mac/amber-cal" "$root/mac/amber-cal.swift"

# 署名する。macOS は署名の無い実行ファイルへの許可を保存できず、
# 毎回確認するか、許可を与えられないためである。
codesign --force --sign - "$root/target/mac/amber-cal"
echo "できました: target/mac/amber-cal"
