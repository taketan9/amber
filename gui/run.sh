#!/usr/bin/env bash
# amber のデスクトップ版を、ソースから起動する（使い方: ./gui/run.sh）。
# 古いエンジンや、`gui/vendor/`（Monaco・vim・図のライブラリ）の無い状態で起動しないようにする。
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build -p amber-server
cd gui
[ -d node_modules ] || npm install
[ -d vendor/monaco ] || node vendor.js
npm start
