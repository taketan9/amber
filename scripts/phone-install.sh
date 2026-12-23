#!/usr/bin/env bash
# 実機の iPhone に amber を入れる（依頼 533）。
# 実行: ./scripts/phone-install.sh [--list | 名前の一部]（説明: docs/source-notes.ja.md）
set -euo pipefail
cd "$(dirname "$0")/.."

want="${1:-}"

rows=$(python3 scripts/devices.py || true)
echo "接続している実機:"
if [ -z "$rows" ]; then
    echo "  ありません。"
    echo
    echo "ケーブルで接続し、その端末で「信頼」をタップしてもらってください"
    echo "（持ち主自身に操作してもらってください。パスコードが必要です）。"
    exit 1
fi
while IFS=$'\t' read -r name ident udid model trouble; do
    printf '  %-24s %s\n' "$name" "$model"
    [ -n "$trouble" ] && printf '  %-24s → %s\n' '' "$trouble"
done <<< "$rows"
[ "$want" = "--list" ] && exit 0

hit=0
failed=0
# Xcode のプロジェクトに書いた版。ビルドしたアプリの版と異なる場合は、端末に入れずに失敗とする。
version=$(sed -n 's/.*MARKETING_VERSION = \([0-9.]*\);.*/\1/p' ios/Cian.xcodeproj/project.pbxproj | head -1)
while IFS=$'\t' read -r name ident udid model trouble; do
    [ -z "$ident" ] && continue
    if [ -n "$want" ] && [[ "$name" != *"$want"* ]]; then continue; fi
    hit=1
    echo
    echo "$name に入れます:"
    # 端末が返した理由を、そのまま表示する。スクリプトが推測した理由は表示しない。
    if [ -n "$trouble" ]; then echo "  $trouble"; continue; fi
    # 新しい端末は `-allowProvisioningUpdates` でプロビジョニングプロファイルに登録する（依頼 543）。
    # 利用者の Apple ID に開発用の端末として記録され、Xcode からいつでも削除できる。
    out=$(xcodebuild -project ios/Cian.xcodeproj -scheme Cian \
        -destination "platform=iOS,id=$udid" -configuration Debug \
        -allowProvisioningUpdates build 2>&1 || true)
    printf '%s\n' "$out" | grep -E 'error:|\*\* BUILD' || true
    # ビルドに失敗した場合は、入れない。続けると、DerivedData に残っている前回の `Cian.app` を入れて、
    # 「入れました」と表示するためである。
    if ! printf '%s\n' "$out" | grep -q '\*\* BUILD SUCCEEDED \*\*'; then
        echo "  ビルドに失敗しました。上の error を確認してください。この端末にはインストールしていません"
        failed=1
        continue
    fi
    app=$(find ~/Library/Developer/Xcode/DerivedData/Cian-*/Build/Products/Debug-iphoneos \
          -maxdepth 1 -name 'Cian.app' 2>/dev/null | head -1)
    [ -n "$app" ] || { echo "  ビルドしたアプリが見つかりません"; failed=1; continue; }
    # 入れる前に版を確認する。ビルドに成功しても、見つけた `Cian.app` が
    # 別の場所にある古い版の場合があるためである。
    got=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist" 2>/dev/null || true)
    if [ "$got" != "$version" ]; then
        echo "  ビルドしたはずの版（$version）ではなく $got が見つかりました。入れていません"
        failed=1
        continue
    fi
    if xcrun devicectl device install app --device "$ident" "$app" >/dev/null 2>&1; then
        echo "  入れました（$version）。"
    else
        echo "  入れられませんでした（端末のロックを解除し、接続したままにしてください）"
        failed=1
    fi
done <<< "$rows"

[ "$hit" = "1" ] || { echo; echo "「$want」に一致する端末がありません。"; exit 1; }

# 一台でも入れられなかった場合は、入れられなかったことを表示して終了する。
# 後ろの期限の表示は、前にビルドした古い署名の日付を読み取るため、表示しない。
if [ "$failed" = "1" ]; then
    echo
    echo "入らなかった端末があります。上の理由を見てください。"
    exit 1
fi

# 期限が切れる日を表示する。期限が切れると、アプリが起動しないためである。
prof=$(find ~/Library/Developer/Xcode/DerivedData/Cian-*/Build/Products/Debug-iphoneos/Cian.app \
       -name 'embedded.mobileprovision' 2>/dev/null | head -1)
if [ -n "$prof" ]; then
    echo
    security cms -D -i "$prof" 2>/dev/null | python3 -c "
import sys, plistlib, datetime
d = plistlib.loads(sys.stdin.buffer.read())
end = d.get('ExpirationDate')
if end:
    left = (end - datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)).days
    print(f'この版は {end:%Y-%m-%d} まで起動できます（あと {left} 日）。')
    print('期限が切れたら、このスクリプトをもう一度実行してください。')
"
fi
