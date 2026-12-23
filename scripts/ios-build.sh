#!/usr/bin/env bash
# amber-ffi を、iPhone の実機とシミュレータ向けにビルドし、XCFramework にまとめる。
# Xcode が無い場合は、ライブラリの作成まで実行し、残りの手順を表示する。詳しい説明: docs/source-notes.ja.md
set -euo pipefail
cd "$(dirname "$0")/.."

# rustup を、Homebrew のインストール先からも探す。Homebrew の rustup は PATH に含まれない（keg-only）。
# Homebrew の rustc には iOS の標準ライブラリが無く、ツールチェーン側の cargo を使わないとビルドが失敗する。
RUSTUP="$(command -v rustup || true)"
[ -n "$RUSTUP" ] || [ ! -x /usr/local/opt/rustup/bin/rustup ] || RUSTUP=/usr/local/opt/rustup/bin/rustup
[ -n "$RUSTUP" ] || [ ! -x /opt/homebrew/opt/rustup/bin/rustup ] || RUSTUP=/opt/homebrew/opt/rustup/bin/rustup
if [ -z "$RUSTUP" ]; then
    echo "rustup がありません。brew install rustup && rustup default stable を実行してください。"
    exit 1
fi
TC="$("$RUSTUP" show home)/toolchains/$("$RUSTUP" show active-toolchain | cut -d' ' -f1)/bin"
[ -x "$TC/cargo" ] || { echo "ツールチェーンが見つかりません: $TC"; exit 1; }
export PATH="$TC:$PATH" RUSTC="$TC/rustc"

TARGETS="aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios"
for t in $TARGETS; do
    "$RUSTUP" target list --installed | grep -qx "$t" || {
        echo "ターゲットがありません: $t"
        echo "  rustup target add $TARGETS"
        exit 1
    }
done

OUT=target/ios
rm -rf "$OUT"; mkdir -p "$OUT"

# release ではなく `--profile ios` でビルドする。
# release は、アプリがリンクするシンボルを `strip` で削除し、Xcode の LLVM が読めないビットコードを残す。
for t in $TARGETS; do
    echo "== $t"
    "$TC/cargo" build -p amber-ffi --profile ios --target "$t"
done

# シミュレータ向けは、Apple シリコンと Intel の2つのアーキテクチャを、1つのライブラリに入れる。
# 片方だけでは、もう片方の Mac でリンクに失敗するためである。
lipo -create \
  target/aarch64-apple-ios-sim/ios/libamber_ffi.a \
  target/x86_64-apple-ios/ios/libamber_ffi.a \
  -output "$OUT/libamber_ffi_sim.a"

# Swift がリンクする2つのシンボルがライブラリにあり、Apple のツールで読み取れることを確認する。
# `|| true` は nm の終了コードを無視し、`-arch all` は Mac と異なるアーキテクチャも調べる指定である。
for f in target/aarch64-apple-ios/ios/libamber_ffi.a "$OUT/libamber_ffi_sim.a"; do
    for sym in _amber_call _amber_free; do
        { nm -g -arch all "$f" 2>/dev/null || true; } | grep -q "T $sym" \
            || { echo "シンボルがありません: $sym in $f"; exit 1; }
    done
done
echo "シンボルを確認しました: _amber_call / _amber_free"

if xcodebuild -version >/dev/null 2>&1; then
    xcodebuild -create-xcframework \
      -library target/aarch64-apple-ios/ios/libamber_ffi.a -headers crates/amber-ffi/include \
      -library "$OUT/libamber_ffi_sim.a" -headers crates/amber-ffi/include \
      -output "$OUT/AmberFFI.xcframework"
    echo "できました: $OUT/AmberFFI.xcframework"
else
    echo
    echo "ライブラリを作成しました:"
    echo "  実機         target/aarch64-apple-ios/ios/libamber_ffi.a"
    echo "  シミュレータ $OUT/libamber_ffi_sim.a"
    echo "XCFramework にまとめるには Xcode が必要です（Command Line Tools だけでは作成できません）。"
fi
