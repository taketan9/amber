#!/usr/bin/env bash
# **無料署名の有効期限（7 日）が切れる前に、iPhone のアプリを入れ直して期限を延ばす**（依頼 709）。
#
#     ./scripts/resign.sh          必要な場合だけ入れ直す
#     ./scripts/resign.sh --now    残り日数を確認せずに、すぐ入れ直す
#     ./scripts/resign.sh --check  何もせず、残り日数だけを表示する
#
# `launchd` が一日一度このスクリプトを呼び出す（`packaging/resign.plist`）。
# **呼び出されるたびに入れ直すのではなく、残りが 4 日を切ったときだけ
# 入れ直す。** 毎日ビルドしても証明書の期限は延びず、Mac の負荷が増えるだけのため。
#
# # 証明書を削除してから入れ直す理由
#
# 無料の個人チームの証明書は **7 日で期限が切れる**。入れ直すだけでは期限は延びない。
# Xcode は手元にある証明書をそのまま使うので、期限も元のままになるため。
# **証明書を削除すると新しい証明書が作成され、その日から 7 日**になる。
#
# 削除するのは**この Mac の中にある証明書（プロビジョニングプロファイル）**だけである。
# iPhone に入っているアプリは自分の証明書を持っているので、入れ直しに失敗しても、
# **元の期限までは今までどおり起動できる。**
#
# # 失敗を通知せずに終わらせない
#
# 無料アカウントでは、Xcode の画面で Apple ID に再度サインインするよう求められることがある。
# 利用者が Mac の前にいないときに求められると、入れ直しは失敗する。このため次のようにする。
#
# - 必ず記録を書く（`~/Library/Logs/amber-resign.log`）
# - **期限が延びていない場合は、延びていないと記録する。** 入れ直せたことと、
#   期限が延びたことは別のことであるため
# - 失敗した場合は画面に通知する。何日以内に対処すればよいかが分かるように、残り日数も表示する
set -euo pipefail
cd "$(dirname "$0")/.."

# `launchd` から呼び出された場合は PATH がほとんど空なので、ここで設定する。
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin"

log="$HOME/Library/Logs/amber-resign.log"
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
lock="${TMPDIR:-/tmp}/amber-resign.lock"

mode="${1:-}"

say() {
    printf '%s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >>"$log"
}

# 画面に通知する。通知するのは失敗したときだけにする。成功したときにも毎回通知すると、
# 利用者が通知に慣れて、本当に対処が必要な通知を読み飛ばすため。
# 環境変数 `AMBER_RESIGN_QUIET` を設定すると通知しない（この処理を試験するときに使う）。
tell() {
    [ -n "${AMBER_RESIGN_QUIET:-}" ] && return 0
    osascript -e "display notification \"$1\" with title \"amber の署名\"" >/dev/null 2>&1 || true
}

# 今 iPhone に入っているアプリの期限（残り日数）を返す。読み取れない場合は空を返す。
#
# **読み取るのは、ビルドしたアプリに埋め込まれた証明書**で、この Mac にある証明書ではない。
# Mac の証明書を新しくしても、入れ直すまで iPhone のアプリの証明書は古いままのため。
days_left() {
    local prof
    prof=$(find "$HOME/Library/Developer/Xcode/DerivedData"/Cian-*/Build/Products/Debug-iphoneos/Cian.app \
           -name 'embedded.mobileprovision' 2>/dev/null | head -1)
    [ -z "$prof" ] && return 0
    security cms -D -i "$prof" 2>/dev/null | python3 -c "
import sys, plistlib, datetime
try:
    d = plistlib.loads(sys.stdin.buffer.read())
except Exception:
    raise SystemExit(0)
end = d.get('ExpirationDate')
if end:
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    print((end - now).days)
" 2>/dev/null || true
}

expires_on() {
    local prof
    prof=$(find "$HOME/Library/Developer/Xcode/DerivedData"/Cian-*/Build/Products/Debug-iphoneos/Cian.app \
           -name 'embedded.mobileprovision' 2>/dev/null | head -1)
    [ -z "$prof" ] && return 0
    security cms -D -i "$prof" 2>/dev/null | python3 -c "
import sys, plistlib
try:
    d = plistlib.loads(sys.stdin.buffer.read())
except Exception:
    raise SystemExit(0)
end = d.get('ExpirationDate')
if end:
    print(f'{end:%Y-%m-%d}')
" 2>/dev/null || true
}

left=$(days_left)

if [ "$mode" = "--check" ]; then
    if [ -z "$left" ]; then
        echo "まだ一度もビルドしていないため、期限を読み取れません。"
    else
        echo "$(expires_on) まで起動できます（あと ${left} 日）。"
    fi
    exit 0
fi

# **必要な場合だけ入れ直す。** 残りが 4 日以上ある場合は何もしない。
# 一日一度呼び出されるので、4 日を切った最初の日に入れ直せば、期限は 7 日に戻るため。
if [ "$mode" != "--now" ] && [ -n "$left" ] && [ "$left" -ge 4 ]; then
    say "期限まで ${left} 日あるため、何もしません（$(expires_on) まで）"
    exit 0
fi

# **2つ同時に実行しない。** 総ざらい（`walk-phone.sh`）や、手で実行した
# `phone-install.sh` と重なると、両方が xcodebuild を使おうとして失敗するため。
# また、この Mac は swap が少ないので、重なった場合は失敗する試験の項目が毎回変わる。
if ! mkdir "$lock" 2>/dev/null; then
    say "ほかの入れ直しが走っているので、今日は見送ります"
    exit 0
fi
trap 'rmdir "$lock" 2>/dev/null || true' EXIT

for busy in xcodebuild walk-phone.sh phone-install.sh; do
    if pgrep -f "$busy" >/dev/null 2>&1; then
        say "$busy が走っているので、今日は見送ります"
        exit 0
    fi
done

say "入れ直します（残り ${left:-不明} 日）"

# **この Mac にある証明書を削除する。** 削除しないと期限が延びないため。
# 削除しても、iPhone に入っているアプリは元の期限まで起動できる。
rm -f "$profiles"/*.mobileprovision 2>/dev/null || true

out="${TMPDIR:-/tmp}/amber-resign-out.$$"
if ./scripts/phone-install.sh >"$out" 2>&1; then
    sed 's/^/    /' "$out" >>"$log"
else
    sed 's/^/    /' "$out" >>"$log"
    say "入れ直しに失敗しました"
    tell "入れ直しに失敗しました。期限まで残り ${left:-不明} 日です。記録: ~/Library/Logs/amber-resign.log"
    rm -f "$out"
    exit 1
fi
rm -f "$out"

# **入れ直せたことと、期限が延びたことは別のこと。**
# 期限を確認しないと、同じ証明書で入れ直しただけの場合も「成功」と記録するため。
#
# 確認するのは**残り日数が 6 日以上になったか**である。新しい証明書は作成した日から
# 7 日なので、切り捨てで 6 日と表示される。「前より増えたか」で確認すると、
# 証明書を作成した当日に `--now` で実行した場合に、誤って失敗と判定するため
# （その日は既に新しい証明書なので、日数は増えない）。
now=$(days_left)
if [ -z "$now" ] || [ "$now" -lt 6 ]; then
    say "入れ直しましたが、期限が延びていません（${left:-不明} → ${now:-不明} 日）"
    tell "入れ直しましたが、期限が延びていません。Xcode で Apple ID に再度サインインする必要がある可能性があります。"
    exit 1
fi

say "期限が延びました（${left:-不明} → ${now} 日・$(expires_on) まで）"
