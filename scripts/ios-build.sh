#!/usr/bin/env bash
# amber-ffi を、iPhone の実機とシミュレータ向けにビルドする。
#
# **その環境でできるところまで実行し、できなかったことを具体的に表示する。**
# ライブラリ 3 つは rustup だけで作れるが、XCFramework にまとめるには
# Xcode が必要である（Command Line Tools とは別のもの）。このため Xcode の無い環境でも
# ライブラリは作成され、残りの手順だけが表示される。最初にエラーで止めるよりも、
# 直す人の手間が少ないため。
set -euo pipefail
cd "$(dirname "$0")/.."

# **Homebrew の rustup は PATH に含まれていない。** `rust` の formula と衝突しない
# ように keg-only にしてあるので、インストール先のパスを直接探す。
#
# **ツールチェーン側の cargo を実行すること。** Homebrew の cargo を使うと
# Homebrew の rustc が使われ、その rustc には iOS の標準ライブラリが入っていないため。
# そのときのエラーは "can't find crate for `core`" である。ターゲットの追加漏れの
# ように読めるが、**実際の原因はツールチェーンが混ざっていること**である。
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

# **release ではなく `--profile ios` でビルドする。** release は `strip` でアプリがリンク
# する 2 つのシンボルを削除し、thin LTO が Xcode の LLVM より新しいビットコードを
# 残すため（どちらも Xcode 側のリンクエラーになり、原因がここだとは表示されない）。
for t in $TARGETS; do
    echo "== $t"
    "$TC/cargo" build -p amber-ffi --profile ios --target "$t"
done

# **シミュレータ向けは、2 つのアーキテクチャを 1 つのライブラリに入れる。**
# 利用者の Mac は Intel で、CI の Mac は Apple Silicon である。片方しか入っていない
# ライブラリは、もう片方の Mac でリンクに失敗するため。そのときのエラーは
# アーキテクチャの不一致としか表示されず、足りないアーキテクチャは示されない。
lipo -create \
  target/aarch64-apple-ios-sim/ios/libamber_ffi.a \
  target/x86_64-apple-ios/ios/libamber_ffi.a \
  -output "$OUT/libamber_ffi_sim.a"

# **このスクリプトでいちばん重要な検査。** Swift がリンクする 2 つのシンボルが
# ライブラリに入っていて、しかも Apple のツールで読み取れることを確認する。
# release プロファイルでシンボルが削除された場合や、ビットコードを読み取れない場合は、
# Xcode のリンクエラーとして表示されるだけで、原因がここだとは示されないため。
#
# `|| true` が必要である。`nm` は、シンボルを 1 つも持たないメンバーを含む
# アーカイブで 0 以外を返す。Rust のアーカイブには必ず含まれるので、
# `grep` が成功しても `pipefail` により検査全体が失敗するため。
#
# `-arch all` が必要である。アーカイブは arm64 だが、このスクリプトを実行する Mac が
# arm64 とは限らない。`nm` は何も表示せずに**実行中の Mac のアーキテクチャだけ**を
# 調べるので、指定しないとシンボルが見つからず、正常なライブラリを不正と判定するため。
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
