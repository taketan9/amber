#!/usr/bin/env bash
# iOS のアプリアイコンを `packaging/amber_icon.py` で生成し、大きさとアルファチャネルを確認する。
# 実行方法は `./scripts/ios-icon.sh` である。詳しい説明: docs/source-notes.ja.md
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
