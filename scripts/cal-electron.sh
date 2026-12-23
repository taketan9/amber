#!/bin/zsh
# Mac の実際の予定表に書き込む試験で使う、Electron のコピーを作る（依頼 760）。実行: scripts/cal-electron.sh
# コピーした Electron は、予定表への許可を求める画面を表示できる。詳しい説明: docs/source-notes.ja.md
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
# 起動した側の責任を引き継がずに起動する（`scripts/disclaim.c`）。
# 端末から普通に起動すると、許可を確認される対象が起動した側のアプリになるためである。
xcrun clang -O2 -o "${dst:h}/disclaim" "$here/disclaim.c"
codesign --force --sign - "${dst:h}/disclaim"
cat > "${dst:h}/run" <<SH
#!/bin/zsh
exec "${dst:h}/disclaim" "$dst/Contents/MacOS/Electron" "\$@"
SH
chmod +x "${dst:h}/run"
echo "できました: target/mac/calcheck/run"
