#!/usr/bin/env python3
# 強調と誤って読まれて `*` に置き換わった `_` を探し、`_` に戻す（依頼 666）。
# 次の docstring の使い方は、引数が無い場合に画面へ表示する。詳しい説明: docs/source-notes.ja.md

"""

    scripts/unstar.py <フォルダかファイル> ...          参照のみ（初期設定）
    scripts/unstar.py --write <フォルダかファイル> ...   ファイルを更新する
"""
import io
import os
import re
import sys

# 置き換わった箇所の形。誤った強調は語の中でだけ起きるため、両隣が語の文字である `*` だけを対象にする。
# `A * B` のように空白で囲まれた `*` は対象にしない。
STAR = re.compile(r'(?<=[0-9A-Za-z$])\*(?=[0-9A-Za-z_])')

# 本来のアスタリスクを含む製品名。判定には製品名の全体を使う。
# 前の語だけで判定すると、`DBMS*SQL*MONITOR` の2つめの `*` も製品名の一部になり、`_` に戻せない。
KEEP_WORDS = frozenset((
    'SQL*PLUS', 'SQL*NET', 'SQL*LOADER',
    'SQL*FORMS', 'SQL*MENU', 'SQL*REPORT', 'SQL*DBA',
))

# 行内コード。中は対象にしない。
CODE = re.compile(r'`[^`]*`')


def fix_line(line):
    """1行を修正した結果と、修正した数を返す。行内コードの中は変えない。"""
    # 行内コードを一時的に目印に置き換え、修正のあとで元に戻す。
    holes = []

    def stash(m):
        holes.append(m.group(0))
        return '\x00%d\x00' % (len(holes) - 1)

    body = CODE.sub(stash, line)

    n = 0

    def swap(m):
        nonlocal n
        at = m.start()
        # 既知の製品名はそのままにする。前後の語をつないで製品名と照合する。
        head = re.search(r'[0-9A-Za-z$]+$', body[:at])
        tail = re.match(r'[0-9A-Za-z]+', body[at + 1:])
        if head and tail and (head.group(0) + '*' + tail.group(0)).upper() in KEEP_WORDS:
            return '*'
        n += 1
        return '_'

    body = STAR.sub(swap, body)
    body = re.sub('\x00(\\d+)\x00', lambda m: holes[int(m.group(1))], body)
    return body, n


# 修正のあとに残った `*` の形。置き換わった箇所か本来の `*` かをスクリプトでは区別できないため、一覧に表示する。
# たとえば `gc*contact**.log` の末尾の2つは、どちらが本来の `*`（ワイルドカード）かを決められない。
LEFT = re.compile(r'[0-9A-Za-z$_]\*|\*[0-9A-Za-z_]')


def fix_text(text):
    """ファイル1つ分を修正し、修正後の文字列・修正した行・確認が必要な行を返す。コードブロックの中は対象にしない。"""
    out = []
    hits = []
    left = []
    fence = None
    for no, line in enumerate(text.split('\n'), 1):
        bare = line.lstrip()
        if fence is None and (bare.startswith('```') or bare.startswith('~~~')):
            fence = bare[:3]
            out.append(line)
            continue
        if fence is not None:
            if bare.startswith(fence):
                fence = None
            out.append(line)
            continue
        fixed, n = fix_line(line)
        if n:
            hits.append((no, line, fixed))
        # 修正のあとに文字の隣の `*` が残っていれば、確認の一覧に入れる。一覧が読めなくなるのを防ぐため、
        # 判定できるもの（行内コード・既知の製品名・本来の強調）は先に除く。
        bare = CODE.sub('', fixed)
        for w in KEEP_WORDS:
            bare = re.sub(re.escape(w).replace(r'\*', r'\*'), ' ', bare, flags=re.I)
        bare = re.sub(r'\*\*[^*]+\*\*', ' ', bare)
        bare = re.sub(r'\*[^*\s][^*]*\*', ' ', bare)
        if LEFT.search(bare):
            left.append((no, fixed))
        out.append(fixed)
    return '\n'.join(out), hits, left


def walk(targets):
    for t in targets:
        if os.path.isfile(t):
            yield t
        else:
            for here, dirs, files in os.walk(t):
                # amber の履歴（`.amber/history`）は修正しない。履歴は過去の内容の
                # 記録であり、書き換えると戻す先が無くなるため。
                dirs[:] = [d for d in dirs if d != '.amber']
                for f in sorted(files):
                    if f.endswith('.md'):
                        yield os.path.join(here, f)


def main(argv):
    write = '--write' in argv
    targets = [a for a in argv if not a.startswith('--')]
    if not targets:
        print(__doc__.split('\n\n')[1].strip())
        return 2

    total = 0
    books = 0
    unsure = []
    for at in walk(targets):
        text = io.open(at, encoding='utf-8').read()
        fixed, hits, left = fix_text(text)
        if left:
            unsure.append((at, left))
        if not hits:
            continue
        books += 1
        total += sum(1 for _ in hits)
        print('ファイル: %s（%d 行）' % (at, len(hits)))
        for no, before, after in hits:
            print('  %5d 前: %s' % (no, before.strip()[:150]))
            print('        後: %s' % after.strip()[:150])
        if write:
            io.open(at, 'w', encoding='utf-8').write(fixed)

    if unsure:
        print('')
        print('次の行は自動では修正できません。目で確認してください。')
        for at, rows in unsure:
            print('  %s' % at)
            for no, line in rows:
                print('    %5d %s' % (no, line.strip()[:150]))
    print('')
    print('=' * 60)
    if not total:
        print('修正する箇所はありません。')
    elif write:
        print('%d ファイル・%d 行を修正しました。' % (books, total))
    else:
        print('%d ファイル・%d 行に修正する箇所があります（--write を付けるとファイルを更新します）。' % (books, total))
    print('=' * 60)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
