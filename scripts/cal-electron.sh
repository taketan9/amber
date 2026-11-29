#!/bin/zsh
# **Mac の実際の予定表に書き込む試験のために、Electron のコピー**を作る（依頼 760）。
#
#     scripts/cal-electron.sh
#     scripts/walk.sh walk-cal
#
# 2行目の試験は、環境変数を2つ付けて実行する。`AMBER_ELECTRON="$PWD/target/mac/calcheck/run"`
# はこのコピーで起動する指定、`PATIENCE=70000` は許可の画面を待つ時間の指定である。
#
# macOS は、予定表への許可を、画面を持つアプリごとに確認する。デスクトップ版が
# 呼び出す Mac の道具（amber-cal）の許可は、呼び出したアプリの許可になる。開発用の
# Electron は予定表を使う理由の文を持っていないので、macOS は確認の画面を
# 表示せずに断る。このため、そのままでは試験から Mac の予定表へ書き込めない。
#
# このスクリプトは、開発用の Electron を `target/mac/calcheck/` にコピーし、理由の文と
# 試験用の識別子（`com.taketan.amber.calcheck`）を追加して、署名し直す。こうすると
# **利用者の amber（cian.app）とも、開発用の Electron とも別のアプリ**として許可を持つ。
# 配布する amber には含まれない（`target/` は git の管理外のため）。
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
# **起動した側の責任を引き継がずに起動する**（`scripts/disclaim.c`）。
# 端末から普通に起動すると、許可を確認される対象が起動した側のアプリになるため。
xcrun clang -O2 -o "${dst:h}/disclaim" "$here/disclaim.c"
codesign --force --sign - "${dst:h}/disclaim"
cat > "${dst:h}/run" <<SH
#!/bin/zsh
exec "${dst:h}/disclaim" "$dst/Contents/MacOS/Electron" "\$@"
SH
chmod +x "${dst:h}/run"
echo "できました: target/mac/calcheck/run"
