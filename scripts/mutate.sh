#!/usr/bin/env bash
# ファイルの一か所だけを壊し、依頼の記録ファイルの検査が失敗することを確認してから元に戻す。
#
# **依頼の記録ファイル（`REQUESTS.ja.md`）に足した検査は、壊した版で失敗することを
# 確認するまで信用しない。** 検査が対象を照合できていない場合、検査は通知せずに
# 通り続ける。画面の上では「守られている」場合と区別できないため。
#
# **一致する箇所を、一つ目だけでなくすべて置き換える。** 一つ目だけを置き換えると、
# 同じ文字列が残っている箇所に検査が当たり続け、何も検出しない検査と区別できないため。
# 毎回手で置換のコマンドを入力すると `/g` を付け忘れるので、このスクリプトにした。
#
#   scripts/mutate.sh crates/cian-core/src/note.rs 'pub fn spans(' 'pub fn colours('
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
