#!/bin/zsh
# **mac の Dock に、ambər を 1 つ置く**（依頼 446）。
#
#     scripts/dock.sh          # ~/Applications/ambər.app を作る（作り直す）
#
# Dock のアイコンを押下するたびに、その時点の最新のデスクトップ版が起動する。
# 中身をコピーせず、このリポジトリの `gui/` をそのまま参照しているため。
# 起動のたびにエンジンも `cargo build` するので、直した操作がデスクトップ版に
# 反映されないことは起きない（`gui/engine.js` は新しいほうのビルドを使うので、
# debug のビルドで足りる）。
#
# 作り方は electron-packager と同じで、Electron の一式をコピーし、名前とアイコンと
# 中身だけを差し替える。**最後に必ず署名し直す。** Apple Silicon の Mac は、中身を
# 変更したアプリを、何も表示せずに起動しないため。
set -e
here="${0:A:h}"
root="${here:h}"
app="$HOME/Applications/ambər.app"
el="$root/gui/node_modules/electron/dist/Electron.app"

[ -d "$el" ] || { echo "Electron がありません。cd gui && npm install を実行してください。"; exit 2 }
[ -f "$root/packaging/amber.icns" ] || { echo "アイコンのファイルがありません: packaging/amber.icns"; exit 2 }

mkdir -p "$HOME/Applications"
rm -rf "$app"
cp -R "$el" "$app"

res="$app/Contents/Resources"
# **中身はコピーせず、リンクにする。** コピーすると、コピーした時点の版から更新されなくなるため。
rm -rf "$res/app" "$res/default_app.asar"
ln -s "$root/gui" "$res/app"
cp "$root/packaging/amber.icns" "$res/amber.icns"

# 起動する前に、エンジンを最新の状態にビルドする。
cat > "$app/Contents/MacOS/ambər" <<RUN
#!/bin/zsh
cd "$root" && cargo build -q -p amber-server 2>/dev/null || true
exec "\$0:A:h/Electron" "\$@"
RUN
chmod +x "$app/Contents/MacOS/ambər"

plist="$app/Contents/Info.plist"
set_it() { /usr/libexec/PlistBuddy -c "Set :$1 $2" "$plist" 2>/dev/null \
        || /usr/libexec/PlistBuddy -c "Add :$1 string $2" "$plist" }
set_it CFBundleExecutable "ambər"
set_it CFBundleName "ambər"
set_it CFBundleDisplayName "ambər"
set_it CFBundleIdentifier "com.taketan.amber"
set_it CFBundleIconFile "amber.icns"
# **予定表を使う理由の文を設定する**（依頼 462）。macOS は許可を確認する画面に
# この文をそのまま表示する。設定しない場合は「アクセスします」だけの画面になるため。
/usr/libexec/PlistBuddy -c 'Delete :NSCalendarsFullAccessUsageDescription' "$plist" >/dev/null 2>&1 || true
/usr/libexec/PlistBuddy -c 'Add :NSCalendarsFullAccessUsageDescription string この Mac の予定表を、ambər のカレンダーに並べます。予定を追加するときにも使います。' "$plist"
set_it CFBundleShortVersionString "$(node -p "require('$root/gui/package.json').version" 2>/dev/null || echo 0)"

# **署名し直す。** 中身を変更したので、元の署名とは一致しなくなったため。
codesign --force --deep --sign - "$app" >/dev/null 2>&1 || true

# Finder にアイコンの変更を通知する。通知しない場合、アイコンが白い紙のままになるため。
touch "$app"

echo "できました: $app"
echo "Dock に置くには、open ~/Applications でフォルダを表示し、ambər を Dock へドラッグしてください。"
echo "（Dock に置いたあとは、このリポジトリを移動しないでください。アプリがリポジトリの中身を参照しています）"
