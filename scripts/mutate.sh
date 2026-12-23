#!/usr/bin/env bash
# ファイルを壊した版で、依頼の記録ファイルの検査が失敗するかを確認し、元に戻す。
# 例: scripts/mutate.sh crates/amber-core/src/note.rs 'pub fn spans(' 'pub fn x('
set -euo pipefail
cd "$(dirname "$0")/.."

file="${1:?壊すファイルを指定してください}"
from="${2:?置き換える元の文字列を指定してください}"
to="${3:?置き換える先の文字列を指定してください}"

[ -f "$file" ] || { echo "ファイルがありません: $file"; exit 1; }

before=$(python3 scripts/requests.py 2>&1 | grep -c "✗" || true)
if [ "$before" != "0" ]; then
    echo "壊す前から、依頼の記録ファイルの検査が $before 件失敗しています。先に直してください。"
    exit 1
fi

keep=$(mktemp)
cp "$file" "$keep"
trap 'cp "$keep" "$file"; rm -f "$keep"' EXIT

FROM="$from" TO="$to" perl -0pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$file"
if ! grep -qF -- "$to" "$file"; then
    echo "置き換えられませんでした。この文字列はファイルにありません: $from"
    exit 1
fi

after=$(python3 scripts/requests.py 2>&1 | grep -c "✗" || true)
if [ "$after" = "0" ]; then
    echo "✗ 壊しても検査が失敗しません: $file の「$from」"
    echo "  検査が別の場所を照合しているか、正規表現の条件が緩すぎます。"
    exit 1
fi
echo "ok 壊すと検査が $after 件失敗します: $file の「$from」"
