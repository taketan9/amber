#!/bin/zsh
# 初めて開いた人が見るものを、デスクトップ版を実際に起動して確認する（依頼 432）。実行: scripts/first-run.sh
# 毎回、空の試験用のホームフォルダ（`AMBER_TEST_HOME`）で起動する。確認する項目: docs/source-notes.ja.md
set -e
here="${0:A:h}"
root="${here:h}"
work="${TMPDIR:-/tmp}"
work="${work%/}/amber-first"
port="${PORT:-9334}"
home="$work/home"

source "$here/own-settings.sh"

quit() {
  pkill -f 'Electron.*remote-debugging-port='"$port" 2>/dev/null || true
  sleep 1
  # 利用者の設定ファイルが変わっていないかを、試験が途中で失敗した場合も終了時に比較する（`walk.sh` と同じ）。
  check_mine
}
trap quit EXIT INT TERM

rm -rf "$work"
mkdir -p "$home"
before="$(print_mine)"

(cd "$root" && cargo build -q -p amber-server) || { echo "エンジン（amber-server）をビルドできません。"; exit 2 }

# 起動オプション `--use-mock-keychain` を付ける（`walk.sh` と同じ）。
# 付けないと、Chromium がキーチェーンに問い合わせ、確認の画面を表示して止まるためである。
(cd "$root/gui" && HOME="$home" AMBER_TEST_HOME="$home" npx electron --remote-debugging-port="$port" --use-mock-keychain . \
  >"$work/win.log" 2>&1 &)
for i in $(seq 1 40); do
  curl -s -m 1 "http://127.0.0.1:$port/json" >/dev/null 2>&1 && break
  sleep 0.5
done

PORT="$port" HOME_DIR="$home" node "$here/first-run.mjs"
