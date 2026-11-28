#!/bin/zsh
# **Mac の予定表に本当に書く確認のための、Electron の写し**を作る（依頼 760）。
#
#     scripts/cal-electron.sh
#     scripts/walk.sh walk-cal
#
# 二行目は、環境変数を二つ付けて走らせる: `AMBER_ELECTRON="$PWD/target/mac/calcheck/run"`
# （この写しで出す）と `PATIENCE=70000`（許可の画面を待つ）。
#
# macOS は、予定表への許可を「画面を持つアプリ」ごとに訊く。デスクトップ版が
# 呼ぶ Mac の道具（amber-cal）の許可は、呼んだアプリのものになる。開発用の
# Electron は予定表を使う理由の文を持っていないので、macOS は確認の画面を
# 出さずに断る ── 試験から Mac の予定表へ書き込む確認ができなかった。
#
# ここでは開発用の Electron を `target/mac/calcheck/` に写し、理由の文と試験の
# 名前（`com.taketan.amber.calcheck`）を足して、署名し直す。**本人の amber
# （cian.app）とも、開発用の Electron とも別のアプリ**として許可を持つ。
# 配る amber には入らない（`target/` は git に入らない）。
set -e
here="${0:A:h}"
root="${here:h}"
src="$root/gui/node_modules/electron/dist/Electron.app"
dst="$root/target/mac/calcheck/Electron.app"
rm -rf "$dst"
mkdir -p "${dst:h}"
cp -R "$src" "$dst"
plist="$dst/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.taketan.amber.calcheck" "$plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName ambər 試験" "$plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string ambər 試験" "$plist" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName ambər 試験" "$plist"
/usr/libexec/PlistBuddy -c "Add :NSCalendarsFullAccessUsageDescription string 試験の予定表（amber 試験）に予定を書き込んで、ambər の動きを確かめます。" "$plist"
codesign --force --deep --sign - "$dst" 2>&1 | tail -1
# **責任を手放して起動する**（`scripts/disclaim.c`）── 端末から起動すると、
# 許可を訊かれるのは起動した側になる。
xcrun clang -O2 -o "${dst:h}/disclaim" "$here/disclaim.c"
codesign --force --sign - "${dst:h}/disclaim"
cat > "${dst:h}/run" <<SH
#!/bin/zsh
exec "${dst:h}/disclaim" "$dst/Contents/MacOS/Electron" "\$@"
SH
chmod +x "${dst:h}/run"
echo "できました: target/mac/calcheck/run"
