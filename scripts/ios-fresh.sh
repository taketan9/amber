#!/usr/bin/env bash
# iPhone 版に組み込むエンジン（`AmberFFI.xcframework`）が、ソースより古くないかを確認する。
# Xcode は作成済みのエンジンをリンクするだけで、Rust をビルドし直さないためである。
set -euo pipefail
cd "$(dirname "$0")/.."

FW=target/ios/AmberFFI.xcframework/Info.plist
if [ ! -f "$FW" ]; then
    echo "error: エンジンがまだありません。scripts/ios-build.sh を実行してください。"
    exit 1
fi

# ファイルを削除すると、フォルダの更新日時だけが変わる。削除も検出するため、フォルダも調べる。
NEWER=$(find crates/amber-core/src crates/amber-ffi/src \( -name '*.rs' -o -type d \) -newer "$FW")
# 版の数字（`Cargo.toml`）と外部クレートの版（`Cargo.lock`）も見る。版だけを上げた場合も、エンジンが古くなるためである。
STAMPS=$(find Cargo.toml crates/amber-core/Cargo.toml crates/amber-ffi/Cargo.toml \
              Cargo.lock -newer "$FW")
# 空行は `sed` で除く。`grep -v` は該当する行が無いと 1 を返し、`set -e` で何も表示せずに終了する。
NEWER=$(printf '%s\n%s' "$NEWER" "$STAMPS" | sed '/^$/d' | head -5)
if [ -n "$NEWER" ]; then
    echo "error: エンジンがソースより古いです。scripts/ios-build.sh を実行してください。"
    echo "$NEWER" | while read -r f; do echo "error:   $f"; done
    exit 1
fi
echo "エンジンは最新です"
