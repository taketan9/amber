#!/usr/bin/env bash
# ファイルを壊した版で検査が失敗するかを確認し、元に戻す。4つ目からの引数は検査のコマンドで、省くと requests.py を実行する。
# 例: scripts/mutate.sh gui/screen/paper.js "'- '" "'* '" node scripts/key-test.js
set -euo pipefail
cd "$(dirname "$0")/.."

file="${1:?壊すファイルを指定してください}"
from="${2:?置き換える元の文字列を指定してください}"
to="${3?置き換える先の文字列を指定してください（削除する場合は空の文字列）}"
shift 3
[ $# -gt 0 ] || set -- python3 scripts/requests.py

[ -f "$file" ] || { echo "ファイルがありません: $file"; exit 1; }

# 合否は終了コードで判定する。検査が例外で終わった場合も、失敗として扱うためである。
if ! "$@" >/dev/null 2>&1; then
    echo "壊す前から、検査が失敗しています。先に直してください: $*"
    exit 1
fi

# 更新日時も戻すため `-p` を付ける。戻した後に、エンジンがソースより古いと判定されるのを防ぐためである。
keep=$(mktemp)
cp -p "$file" "$keep"
trap 'cp -p "$keep" "$file"; rm -f "$keep"' EXIT

# 同じファイルに上書きする。別のファイルに置き換えると、フォルダの更新日時が変わり、戻した後も `ios-fresh.sh` が失敗するためである。
FROM="$from" TO="$to" perl -0pe 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$keep" > "$file"
if cmp -s "$keep" "$file"; then
    echo "置き換えても、ファイルが変わりませんでした。元の文字列がファイルにあるかを確認してください: $from"
    exit 1
fi

if said=$("$@" 2>&1); then
    echo "✗ 壊しても検査が失敗しません: $file の「$from」（$*）"
    echo "  検査が別の場所を照合しているか、正規表現の条件が緩すぎます。"
    exit 1
fi
echo "ok 壊すと検査が失敗します: $file の「$from」（$*）"
# 失敗の理由も表示する。切り出しの失敗など、目的と違う理由で失敗した場合に気付けるようにするためである。
why=$(printf '%s\n' "$said" | grep -E '✗|NG|Error|ません' | head -3 || true)
printf '%s\n' "${why:-$said}" | head -5
