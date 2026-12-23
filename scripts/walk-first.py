#!/usr/bin/env python3
"""試験用の設定ファイルを、総ざらいを始められる状態に書き換える（依頼 654・656・667）。`walk.sh` が実行する。
ようこそ画面を表示済みにし、保存ディレクトリを試験用に変える。詳しい説明: docs/source-notes.ja.md"""
import io
import json
import os

at = os.environ['AMBER_STATE']
# パスを正規化してから設定に書く。デスクトップ版はパスを文字列で比べるため、
# `//` が混ざると、監視で検出した変更が、自分の保存によるものかを判別できない。
notes = os.path.normpath(os.environ['AMBER_NOTES'])

try:
    now = json.load(io.open(at, encoding='utf-8'))
except Exception:
    now = {}

now['greeted'] = True
now['toured'] = True

# 保存ディレクトリを試験用の1つだけにする。名前は画面に表示されるため、試験用と分かる名前にする。
now['root'] = notes
now['places'] = [{'name': '試し場', 'dir': notes, 'sync': 'drive', 'at': ''}]

# 利用者のノートのパスを、試験用の設定に残さない。
for k in ('open', 'tabs', 'incomings', 'noBins'):
    now.pop(k, None)

io.open(at, 'w', encoding='utf-8').write(json.dumps(now, ensure_ascii=False, indent=2))
