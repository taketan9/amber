# 利用者の設定ファイル（amber.json）が、試験の前後で変わっていないかを確認する関数。
# walk.sh と first-run.sh が `source` で読み込む。設定ファイルは参照だけを行い、変更しない。
mine="$HOME/Library/Application Support/amber/amber.json"

# 設定ファイルの更新日時・大きさ・ハッシュ値を返す。ファイルが無い場合は「なし」を返す。
print_mine() {
  if [ -f "$mine" ]; then
    echo "$(stat -f '%m %z' "$mine") $(shasum -a 256 "$mine" | cut -d' ' -f1)"
  else
    echo "なし"
  fi
}

# 試験の前の状態（$before）と比較し、変わっていた場合は終了コード 3 で終わる。試験の前に失敗した場合は比較しない。
check_mine() {
  [ -n "${before:-}" ] || return 0
  if [ "$(print_mine)" = "$before" ]; then
    echo "本物の設定は変わっていません"
    return 0
  fi
  echo "✗ 本物の設定（$mine）が変わりました"
  echo "  試験用のホームフォルダ（AMBER_TEST_HOME）が反映されていません。gui/main.js を確認してください。"
  exit 3
}
