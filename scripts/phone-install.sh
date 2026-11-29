#!/usr/bin/env bash
# **実機の iPhone に amber を入れる**（依頼 533）。
#
#     ./scripts/phone-install.sh              接続している実機すべてに入れる
#     ./scripts/phone-install.sh --list       今認識している実機を一覧するだけ
#     ./scripts/phone-install.sh <名前の一部> 名前が一致する端末にだけ入れる
#
# **シミュレータには入れない。** シミュレータ向けは `xcodebuild ... -sdk iphonesimulator`
# で別にビルドする。実機に入れたつもりでシミュレータを確認する取り違えを防ぐため、
# 処理を分けている。
#
# **識別子は二つある。** 入れるときの識別子と、ビルドするときの識別子は別のもので、
# 取り違えると「その端末は見つかりません」で止まる。`scripts/devices.py` が JSON で
# 端末の一覧を取得し、両方の識別子をそのまま返す。名前で照合すると、名前に含まれる
# 「の」が文字化けして一致せず、**その端末が通知されずに飛ばされる**ため。
#
# # 新しい端末を追加するには
#
# **一度だけ、ケーブルでこの Mac に接続し、端末で「信頼」をタップしてもらう**（その端末の
# パスコードが必要）。他人の端末なので、操作は持ち主自身に行ってもらう。
# 接続したあと、このスクリプトをもう一度実行すると一覧に表示される。
#
# # 7 日で期限が切れる
#
# 今の署名は**無料の個人チーム**なので、入れたアプリは **7 日で起動しなく
# なる**。期限が切れたら、このスクリプトをもう一度実行する（`scripts/resign.sh` が
# 自動で実行する）。Apple Developer Program（年 99 ドル）の TestFlight を使うと、
# ケーブルも Mac も不要で 90 日起動できる。どちらにするかは利用者が決める。
set -euo pipefail
cd "$(dirname "$0")/.."

want="${1:-}"

rows=$(python3 scripts/devices.py || true)
echo "── 接続している実機 ──"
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
# ビルドするはずの版。**入れたアプリの版がこれと異なる場合は、入れたと表示しない。**
version=$(sed -n 's/.*MARKETING_VERSION = \([0-9.]*\);.*/\1/p' ios/Cian.xcodeproj/project.pbxproj | head -1)
while IFS=$'\t' read -r name ident udid model trouble; do
    [ -z "$ident" ] && continue
    if [ -n "$want" ] && [[ "$name" != *"$want"* ]]; then continue; fi
    hit=1
    echo
    echo "── $name に入れる ──"
    # **端末が返した理由を、そのまま表示する。** こちらで推測した理由は表示しない。
    if [ -n "$trouble" ]; then echo "  $trouble"; continue; fi
    # **端末をプロビジョニングプロファイルに登録する**（`-allowProvisioningUpdates`・依頼 543）。
    # 新しい端末は、はじめはプロファイルに含まれていないので「この端末は入っていません」で
    # 止まる。このオプションを付けると、Xcode が Apple に端末を登録する。つまり
    # **利用者の Apple ID に「この端末で開発する」と記録される**（Xcode からいつでも削除できる）。
    out=$(xcodebuild -project ios/Cian.xcodeproj -scheme Cian \
        -destination "platform=iOS,id=$udid" -configuration Debug \
        -allowProvisioningUpdates build 2>&1 || true)
    printf '%s\n' "$out" | grep -E 'error:|\*\* BUILD' || true
    # **ビルドに失敗した場合は、入れない。** 失敗を無視して続けると、DerivedData にある
    # **前回ビルドした古い `Cian.app`** を入れて「入れました」と表示してしまうため。
    if ! printf '%s\n' "$out" | grep -q '\*\* BUILD SUCCEEDED \*\*'; then
        echo "  ビルドに失敗しました。上の error を確認してください。この端末にはインストールしていません"
        failed=1
        continue
    fi
    app=$(find ~/Library/Developer/Xcode/DerivedData/Cian-*/Build/Products/Debug-iphoneos \
          -maxdepth 1 -name 'Cian.app' 2>/dev/null | head -1)
    [ -n "$app" ] || { echo "  ビルドしたアプリが見つかりません"; failed=1; continue; }
    # **入れる前に、版を確認する。** ビルドに成功しても、見つけた `Cian.app` が
    # 別の場所にある古いものの場合は、古い版を入れてしまうため。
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

# **一台でも入れられなかった場合は、そう表示して終了する。** 下の期限の表示は、
# 入れられなかった場合に**前にビルドした古い署名の日付**を読み取ってしまうので、表示しない。
if [ "$failed" = "1" ]; then
    echo
    echo "入らなかった端末があります。上の理由を見てください。"
    exit 1
fi

# **期限がいつ切れるかを表示する。** 表示しないと、利用者が知らないうちにアプリが起動しなくなるため。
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
