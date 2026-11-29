#!/usr/bin/env bash
# amber のデスクトップ版を、ソースから起動する。
#
#     ./gui/run.sh
#
# 起動の前にエンジン（amber-server）をビルドする。`cargo test` は実行ファイルを更新しないため、
# ビルドしないと古いエンジンで起動し、ソースの修正が反映されないため。
#
# **`vendor/` の有無も確認する。** Monaco・vim・図のライブラリは `gui/vendor/` に置き、
# git には入れていない（数 MB あり、変更されないファイルを、複製のたびに配布しないため）。
# `vendor/` が無いまま起動すると、デスクトップ版の中身が真っ白になり、
# 原因が画面のどこにも表示されないため。
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build -p amber-server
cd gui
[ -d node_modules ] || npm install
[ -d vendor/monaco ] || node vendor.js
npm start
