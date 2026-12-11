#!/usr/bin/env python3
"""**`_` が誤って `*` に置き換わった箇所を、`_` に戻す**（依頼 666）。

    scripts/unstar.py <フォルダかファイル> ...          参照のみ（初期設定）
    scripts/unstar.py --write <フォルダかファイル> ...   ファイルを更新する

依頼 666 で修正する前の amber は、`READ_COUNT と LAST_UPDATED` のように
**`_` が2つ以上ある行**を強調として読み、保存のたびに `READ*COUNT と
LAST*UPDATED` と保存していた。このスクリプトは、置き換わった箇所を探して `_` に戻す。

**本来のアスタリスクは変えない。** そのための決まりが3つある。

  一。**コードブロックの中は対象にしない。** コードブロックの中では強調が
      適用されないため、そこにある `*` は置き換わった箇所ではない。

  二。**行内コードの中も対象にしない。** 理由は一と同じである。

  三。**既知の製品名はそのままにする。** `SQL*Net`・`SQL*Plus`・
      `SQL*Loader` は Oracle の正しい表記のため。`_` に変えると、
      修正のつもりで文書を壊すことになる。

**初期設定では参照のみである。** `--write` を付けた場合のみファイルを更新する。
戻す処理が戻しすぎると、利用者の文書を壊すため。
"""
import io
import os
import re
import sys

# 置き換わった箇所の形。**前が英字・数字・`$` のどれかで、後ろが英字・数字・`_` のどれか。**
#
# 誤った強調は語の中でだけ起きていたため、両隣が語の文字である `*` だけを対象にする。
# `A * B` のように空白で囲まれた `*` は、もともと強調ではない。
STAR = re.compile(r'(?<=[0-9A-Za-z$])\*(?=[0-9A-Za-z_])')

# **本来のアスタリスクを含む製品名。** 製品名の全体で判定する。
#
# 前の語だけで判定すると誤るため。たとえば `DBMS*SQL*MONITOR` の2つめの `*` を
# 「`SQL` の直後なので製品名」と判定し、`DBMS_SQL*MONITOR` までしか戻せない。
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
        # **既知の製品名はそのままにする。** 前後の語をつないで製品名と照合する。
        head = re.search(r'[0-9A-Za-z$]+$', body[:at])
        tail = re.match(r'[0-9A-Za-z]+', body[at + 1:])
        if head and tail and (head.group(0) + '*' + tail.group(0)).upper() in KEEP_WORDS:
            return '*'
        n += 1
        return '_'

    body = STAR.sub(swap, body)
    body = re.sub('\x00(\\d+)\x00', lambda m: holes[int(m.group(1))], body)
    return body, n


# **修正のあとに残った `*`。** 文字の隣にある `*` は、置き換わった箇所の場合も
# 本来の `*` の場合もあり、スクリプトでは区別できない。そのため推測で変えず、一覧に表示する。
# たとえば `gc_contact_*.log`（`*` はワイルドカード）は `gc*contact**.log` になる。
# 前半は戻せるが、`**` の片方は本来の `*` のため、どちらを戻すか決められない。
LEFT = re.compile(r'[0-9A-Za-z$_]\*|\*[0-9A-Za-z_]')


def fix_text(text):
    """ファイル1つ分を修正する。**コードブロックの中は対象にしない。**"""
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
        # 修正のあとに文字の隣の `*` が残っていれば、確認の一覧に入れる。
        # **判定できるもの（行内コード・既知の製品名・本来の強調）は先に除く。**
        # 除かないと、`SQL*Plus` の行で一覧が埋まり、読めなくなるため。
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
