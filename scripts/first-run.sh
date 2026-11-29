#!/bin/zsh
# **初めて開いた人が見るもの**を、デスクトップ版を実際に起動して確認する（依頼 432）。
#
#     scripts/first-run.sh
#
# 総ざらい（`walk.sh`）は、ノートが既にある保存ディレクトリから始まる。
# そのため、ノートが1本も無い状態から始まる処理は、総ざらいでは確認できない。
# この処理では、保存ディレクトリを決め、サンプルのノートを入れ、最初の1本を開くまでが続けて行われる。
#
# 確認する項目は次の5つである。
#   一。保存ディレクトリが決まること（`~/Documents/amber` が作成される）
#   二。サンプルのノートが入ること（空のデスクトップ版を表示しない）
#   三。そのサンプルが**読める形**で表示されること（表示に失敗して白いままの画面を許さない）
#   四。例外も `console.error` も発生しないこと
#   五。**2回目に開いてもサンプルが増えないこと**（同じ名前のファイルは作成しない）
#
# 利用者のノートと設定は変更しない。デスクトップ版には試験用のホームフォルダ（`AMBER_TEST_HOME`）を渡す。
#
# 試験用のホームフォルダは毎回空の状態から作成する。そのため、利用者の設定を消さなくても、
# デスクトップ版は初めて開いた状態で起動する。利用者の設定を一時的に消す方式は、
# 途中で失敗すると利用者の設定が消えたまま残るため使わない。
set -e
here="${0:A:h}"
root="${here:h}"
work="${TMPDIR:-/tmp}"
work="${work%/}/amber-first"
# 利用者の設定ファイル。**参照のみ**とする。終了時に変わっていないかを比較するため、
# 更新時刻・大きさ・ハッシュ値を記録する。
mine="$HOME/Library/Application Support/amber/amber.json"
port="${PORT:-9334}"
home="$work/home"

print_mine() {
  if [ -f "$mine" ]; then
    echo "$(stat -f '%m %z' "$mine") $(shasum -a 256 "$mine" | cut -d' ' -f1)"
  else
    echo "なし"
  fi
}

quit() {
  pkill -f 'Electron.*remote-debugging-port='"$port" 2>/dev/null || true
  sleep 1
  # **本物の設定が変わっていないかを、何があっても見る**（`walk.sh` と同じ）。
  # 試験が途中で失敗した場合も、終了時に必ず利用者の設定ファイルを比較する。
  if [ -n "${before:-}" ]; then
    if [ "$(print_mine)" = "$before" ]; then
      echo "本物の設定は変わっていません"
    else
      echo "✗ 本物の設定（$mine）が変わりました"
      echo "  試験用のホームフォルダ（AMBER_TEST_HOME）が反映されていません。gui/main.js を確認してください。"
      exit 3
    fi
  fi
}
trap quit EXIT INT TERM

rm -rf "$work"
mkdir -p "$home"
before="$(print_mine)"

(cd "$root" && cargo build -q -p amber-server) || { echo "エンジン（amber-server）をビルドできません。"; exit 2 }

# **起動オプション `--use-mock-keychain` を付ける**（`walk.sh` と同じ）。
# 試験用のホームフォルダのユーザーデータは空のため、付けないと Chromium がキーチェーンに問い合わせ、
# 利用者の画面に「キーチェーンが見つかりません」と表示して止まるため。
(cd "$root/gui" && HOME="$home" AMBER_TEST_HOME="$home" npx electron --remote-debugging-port="$port" --use-mock-keychain . \
  >"$work/win.log" 2>&1 &)
for i in $(seq 1 40); do
  curl -s -m 1 "http://127.0.0.1:$port/json" >/dev/null 2>&1 && break
  sleep 0.5
done

PORT="$port" HOME_DIR="$home" node "$here/first-run.mjs"
