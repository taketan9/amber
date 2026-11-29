#!/usr/bin/env bash
# iPhone 版に組み込むエンジンが、ソースより古くないかを確認する。
#
# **Xcode は作成済みの `AmberFFI.xcframework` をリンクするだけで、Rust を
# ビルドし直さない。** このため `amber-core` や `amber-ffi` を直したあとも
# Xcode のビルドは成功し、アプリも起動する。しかし新しいボタンを初めて押下した
# ときに、エンジンが「知らない操作: remind」と返す。Swift 側の不具合に見えるが、
# 原因は古いエンジンである。この検査は、ビルドの時点で古いエンジンを検出する。
#
# **確認するファイルの名前は `AmberFFI`。** `ios-build.sh` と pbxproj が作る名前と
# 一致させる必要がある。一致しない場合、この検査は常に「エンジンがまだありません」で
# 失敗し、iPhone 版のビルドが一度も成功しなくなるため。
set -euo pipefail
cd "$(dirname "$0")/.."

FW=target/ios/AmberFFI.xcframework/Info.plist
if [ ! -f "$FW" ]; then
    echo "error: エンジンがまだありません。scripts/ios-build.sh を実行してください。"
    exit 1
fi

# **版の数字も見る。** `*.rs` だけを確認すると、`Cargo.toml` の版だけを上げた場合に
# この検査が通ってしまう。その場合「ambər について」の画面に
# 「画面 2.7.0 / エンジン 2.6.0」のように異なる版が表示されるため。
#
# **空行の除去は `sed` で行う。** `grep -v '^$'` を使うと、新しいファイルが無いときに
# grep が 1 を返し、`set -e` によりスクリプトが何も表示せずに終了する。
# その場合、画面に何も表示されないまま iPhone 版のビルドだけが止まるため。
NEWER=$(find crates/amber-core/src crates/amber-ffi/src -name '*.rs' -newer "$FW")
STAMPS=$(find Cargo.toml crates/amber-core/Cargo.toml crates/amber-ffi/Cargo.toml \
              -newer "$FW")
NEWER=$(printf '%s\n%s' "$NEWER" "$STAMPS" | sed '/^$/d' | head -5)
if [ -n "$NEWER" ]; then
    echo "error: エンジンがソースより古いです。scripts/ios-build.sh を実行してください。"
    echo "$NEWER" | while read -r f; do echo "error:   $f"; done
    exit 1
fi
echo "エンジンは最新です"
