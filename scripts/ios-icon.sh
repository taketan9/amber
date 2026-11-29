#!/usr/bin/env bash
# iOS のアプリアイコンを埋め込む。
#
#   ./scripts/ios-icon.sh
#
# **アイコンを作る処理は `packaging/amber_icon.py` にある。** このスクリプトは、
# 実行する入口を1つに保つためだけに残している。
#
# アイコンの作り方の決まり:
#
#   * **iOS はアイコンに自分で角丸を付ける。** 角が透明な画像を渡すと角が二重に
#     丸くなり、透明だった部分が黒くなる。このため 1024 の画像は**角丸なしの正方形**で
#     作る（`amber-master-square.png`）。
#   * **App Store はアルファチャネルのあるアイコンを受け付けない。** このため PNG を
#     色型 2（RGB）で書き出す。JPEG を経由しないので画質も落ちない。
#   * AppKit では作らない。`swift` のスクリプトから `NSImage.draw(in:)` を呼ぶと
#     何も描画されず、真っ黒な 1024×1024 の画像になるため。
set -euo pipefail
cd "$(dirname "$0")/.."

python3 packaging/amber_icon.py

OUT=ios/Cian/Assets.xcassets/AppIcon.appiconset/AppIcon.png
# 作成した画像が正方形で、アルファチャネルが無いかを確認する。どちらかを満たさないと、アイコンが黒くなるため。
read -r W H A < <(sips -g pixelWidth -g pixelHeight -g hasAlpha "$OUT" \
  | awk '/pixelWidth/{w=$2} /pixelHeight/{h=$2} /hasAlpha/{a=$2} END{print w, h, a}')
[ "$W" = 1024 ] && [ "$H" = 1024 ] || { echo "画像の大きさが 1024x1024 ではありません: ${W}x${H}"; exit 1; }
[ "$A" = "no" ] || { echo "アルファチャネルが残っています"; exit 1; }
echo "確認しました: $OUT (${W}x${H}, アルファチャネルなし)"
