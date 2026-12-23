#!/usr/bin/env bash
# 無料署名の有効期限（7 日）が切れる前に、残りが 4 日を切ったときだけ iPhone のアプリを入れ直す（依頼 709）。
# `launchd` が一日一度実行する。手で実行する場合の引数と仕組みの説明: docs/source-notes.ja.md
set -euo pipefail
cd "$(dirname "$0")/.."

# `launchd` から呼び出された場合は PATH がほとんど空なので、使うコマンドの場所を設定する。
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin"

log="$HOME/Library/Logs/amber-resign.log"
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
lock="${TMPDIR:-/tmp}/amber-resign.lock"

mode="${1:-}"

say() {
    printf '%s  %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" >>"$log"
}

# 失敗したときだけ画面に通知する。成功も毎回通知すると、利用者が対処の必要な通知を読み飛ばすためである。
# 環境変数 `AMBER_RESIGN_QUIET` を設定すると通知しない（tell を試験するときに使う）。
tell() {
    [ -n "${AMBER_RESIGN_QUIET:-}" ] && return 0
    osascript -e "display notification \"$1\" with title \"amber の署名\"" >/dev/null 2>&1 || true
}

# iPhone に入っているアプリの期限（残り日数）を返す。読み取れない場合は空を返す。
# Mac にあるプロファイルは新しくなっている場合があるため、ビルドしたアプリに埋め込まれたプロファイルから読み取る。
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

# 残りが 4 日以上ある場合は何もしない。一日一度呼び出されるため、
# 4 日を切った最初の日に入れ直せば、期限が切れる前に 7 日へ戻る。
if [ "$mode" != "--now" ] && [ -n "$left" ] && [ "$left" -ge 4 ]; then
    say "期限まで ${left} 日あるため、何もしません（$(expires_on) まで）"
    exit 0
fi

# 同時に2つ実行しない。総ざらい（`walk-phone.sh`）や `phone-install.sh` と重なると、
# 両方が xcodebuild を使おうとして失敗するためである。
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

# Mac にあるプロビジョニングプロファイルを削除する。残すと、Xcode が同じものを使い、期限が延びないためである。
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

# 入れ直しに成功しても期限が延びない場合があるため、残り日数が 6 日以上になったかを確認する。
# 新しい期限の残りは、切り捨てで 6 日になる。作成した当日の `--now` では増えないため、前の日数とは比べない。
now=$(days_left)
if [ -z "$now" ] || [ "$now" -lt 6 ]; then
    say "入れ直しましたが、期限が延びていません（${left:-不明} → ${now:-不明} 日）"
    tell "入れ直しましたが、期限が延びていません。Xcode で Apple ID に再度サインインする必要がある可能性があります。"
    exit 1
fi

say "期限が延びました（${left:-不明} → ${now} 日・$(expires_on) まで）"
