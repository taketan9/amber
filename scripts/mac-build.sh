#!/bin/zsh
# **Mac の予定表を読み書きする道具（amber-cal）**をビルドする（依頼 462）。
#
#     scripts/mac-build.sh
#
# 作成されるファイルは `target/mac/amber-cal` で、デスクトップ版（`gui/main.js`）が呼び出す。
# Rust ではなく Swift で書くのは、**予定表の API（EventKit）が Apple の提供するものだから**である。
# iPhone 版と同じ EventKit を使うことで、デスクトップ版と iPhone 版で同じ結果になるため。
set -e
here="${0:A:h}"
root="${here:h}"
mkdir -p "$root/target/mac"
# **予定表を使う理由の文（`NSCalendarsFullAccessUsageDescription`）を含む Info.plist を、
# 実行ファイルに埋め込む。**
# 理由の文を持たない実行ファイルを、macOS は**確認の画面も表示せずに断る**ため（依頼 466）。
xcrun swiftc -O -swift-version 5 \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist \
  -Xlinker "$root/mac/amber-cal.plist" \
  -o "$root/target/mac/amber-cal" "$root/mac/amber-cal.swift"

# **署名する。** macOS は署名の無い実行ファイルへの許可を保存できず、
# 毎回確認するか、許可そのものが通らないため。
codesign --force --sign - "$root/target/mac/amber-cal"
echo "できました: target/mac/amber-cal"
