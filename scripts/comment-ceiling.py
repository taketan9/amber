#!/usr/bin/env python3
"""ソースのコメントの指摘を、ファイルごと・項目ごとに数えて上限（comment-ceiling.json）と比べる。
使い方は docs/cleanup-plan.ja.md の「コメントの件数の上限の検査」にある。判定は /comment-review と同じものを読み込む。"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LEDGER = os.path.join(ROOT, 'scripts', 'comment-ceiling.json')
CHECKER = os.path.expanduser('~/.claude/skills/comment-review/comment_diff.py')

# 指摘の文の頭から項目を決める。上から順に照合し、最初に一致した項目で数える。
# 「macOS の事情」は配布先が Windows の crmaine のための項目で、amber では数えない（依頼 821）。
ITEMS = [
    ('長さ', re.compile(r'^(?:長い|1行が長い|1文が長い)')),
    ('太字', re.compile(r'^太字')),
    ('指示語', re.compile(r'^指示語')),
    ('AI的な言い回し', re.compile(r'^AI的な言い回し')),
    ('作った言い回し', re.compile(r'^作った言い回し')),
    ('ダッシュ', re.compile(r'^ダッシュ')),
    ('日付', re.compile(r'^日付')),
    ('経緯', re.compile(r'^経緯')),
]
EXTS = ('*.rs', '*.js', '*.mjs', '*.swift', '*.py', '*.sh', '*.html', '*.c')
SKIP = re.compile(r'^(?:crates/vendor/|target/|packaging/welcome/)|node_modules/|/vendor/|\.min\.js$')


def load_checker():
    """/comment-review の判定のモジュールを読み込む。無い場合は None を返す。"""
    if not os.path.exists(CHECKER):
        return None
    spec = importlib.util.spec_from_file_location('comment_diff', CHECKER)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def files() -> list:
    """数える対象のソースを返す。同梱した外部のクレートとライブラリは除く。"""
    out = subprocess.run(['git', '-c', 'core.quotepath=false', 'ls-files', *EXTS],
                         cwd=ROOT, capture_output=True, text=True, check=True).stdout.split('\n')
    return sorted(f for f in out if f and not SKIP.search(f))


def count(cd) -> tuple[dict, list]:
    """{項目: {ファイル: 件数}} と、表示用の行の一覧を返す。"""
    coined = cd.load_coined(ROOT)
    counts: dict = {}
    listing = []
    for f in files():
        for _path, start, lines in cd.added_blocks(None, [os.path.join(ROOT, f)]):
            for found in cd.findings(lines, coined):
                item = next((name for name, rx in ITEMS if rx.search(found)), None)
                if item is None:
                    continue
                counts.setdefault(item, {})[f] = counts.get(item, {}).get(f, 0) + 1
                listing.append(f'{item}\t{f}:{start}\t{found}')
    return counts, listing


def main() -> int:
    args = sys.argv[1:]
    cd = load_checker()
    if cd is None:
        if os.environ.get('CI'):
            print(f'省略: コメントの判定のモジュールがありません（{CHECKER}）。CI では確かめません')
            return 0
        print(f'NG: コメントの判定のモジュールがありません（{CHECKER}）。/comment-review の skill を入れてください')
        return 1
    counts, listing = count(cd)
    names = [n for n, _ in ITEMS]
    if '--list' in args:
        print('\n'.join(listing))
    ledger = {}
    if os.path.exists(LEDGER):
        with open(LEDGER, encoding='utf-8') as fh:
            ledger = json.load(fh)
    if '--update' in args:
        grown = [(i, f, n, ledger.get(i, {}).get(f, 0)) for i, d in counts.items() for f, n in d.items()
                 if n > ledger.get(i, {}).get(f, 0)]
        if grown and ledger and '--allow-new' not in args:
            for i, f, n, old in grown:
                print(f'増えています: {i} {f} {old} → {n}')
            print('記録ファイルは減る方向にだけ更新します。増やす場合は --allow-new を付け、理由をコミットに書いてください。')
            return 1
        with open(LEDGER, 'w', encoding='utf-8') as fh:
            json.dump({i: dict(sorted(counts.get(i, {}).items())) for i in names}, fh, ensure_ascii=False, indent=1)
            fh.write('\n')
        print('記録ファイルを更新しました: ' + '、'.join(f'{i} {sum(counts.get(i, {}).values())}件' for i in names))
        return 0
    bad = [f'{i}: {f} が {ledger.get(i, {}).get(f, 0)}件 → {n}件に増えています'
           for i in names for f, n in counts.get(i, {}).items() if n > ledger.get(i, {}).get(f, 0)]
    total = '、'.join(f'{i} {sum(counts.get(i, {}).values())}件' for i in names)
    if bad:
        print('NG: 書き方の決まりに合わないコメントが増えています（docs/writing-style.ja.md）')
        print('\n'.join('  ' + b for b in bad))
        print('  該当する箇所は python3 scripts/comment-ceiling.py --list で表示できます')
        return 1
    print(f'OK: 決まりに合わないコメントは増えていません（{total}）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
