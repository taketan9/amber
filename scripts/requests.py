#!/usr/bin/env python3
"""依頼の記録ファイル（REQUESTS.ja.md）に書いた依頼が、今も守られているかを確認する。
実行: python3 scripts/requests.py [--list]（検査の欄の書き方: docs/source-notes.ja.md）"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TABLE = ROOT / "REQUESTS.ja.md"


def rows() -> list[dict]:
    """Every data row of the one table in the register."""
    out: list[dict] = []
    for line in TABLE.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line.startswith("|"):
            continue
        cells = [c.strip() for c in line.strip("|").split("|")]
        # 一つ目のセルが数字の行だけが依頼の行である。それ以外は見出しか区切りなので、
        # 読み飛ばす。
        if not cells or not cells[0].isdigit():
            continue
        # セルの数が合わない行は、読み飛ばさずにエラーとして報告する。検査の欄に `|` を書くと表のセルが増え、
        # 読み飛ばすと、確認していない依頼も「すべて守られています」に含まれるためである。
        if len(cells) != 5:
            out.append({
                "n": cells[0],
                "asked": cells[2] if len(cells) > 2 else "",
                "error": f"5列のはずが {len(cells)} 列です。検査の欄に `|` は書けません（表のセルが分かれるため）",
            })
            continue
        num, date, asked, what, check = cells
        # パスには空白を含めてよい（たとえば `packaging/welcome/amber へようこそ.md`）。
        # パスと正規表現の区切りは、空白に挟まれた最初の `~` か `!~` とする。
        m = re.match(r"`(.+?)\s+(!?~)\s+(.+)`$", check)
        if not m:
            out.append({"n": num, "asked": asked, "error": f"検査の欄を読み取れません: {check}"})
            continue
        out.append({
            "n": num, "date": date, "asked": asked, "what": what,
            "path": m.group(1), "negate": m.group(2) == "!~", "pattern": m.group(3),
        })
    return out


def read_target(path: str) -> str | None:
    """検査の対象の中身を返す。` + ` で並べたパスと、`*` で一致するファイルは、すべてつないで返す。"""
    files: list[Path] = []
    for part in path.split(" + "):
        found = sorted(ROOT.glob(part)) if "*" in part else [ROOT / part]
        if not found or not all(f.is_file() for f in found):
            return None
        files += found
    return "\n".join(f.read_text(encoding="utf-8") for f in files)


def main() -> int:
    listing = "--list" in sys.argv
    entries = rows()
    if not entries:
        print(f"！ {TABLE} に読み取れる依頼の行がありません")
        return 1

    bad: list[tuple[dict, str]] = []
    for e in entries:
        if "error" in e:
            bad.append((e, e["error"]))
            continue
        text = read_target(e["path"])
        if text is None:
            bad.append((e, f"{e['path']} がありません"))
            continue
        try:
            rx = re.compile(e["pattern"], re.MULTILINE)
        except re.error as err:
            bad.append((e, f"正規表現が壊れています: {err}"))
            continue
        hit = rx.search(text)
        if e["negate"] and hit:
            line = text[: hit.start()].count("\n") + 1
            bad.append((e, f"{e['path']}:{line} に、含まれてはいけない文字列があります"))
        elif not e["negate"] and not hit:
            bad.append((e, f"{e['path']} が条件を満たしていません"))
        elif listing:
            op = "!~" if e["negate"] else "~"
            print(f"  ok  {e['n']:>2}. {e['asked'][:44]}")
            print(f"          {e['path']}  {op}  {e['pattern'][:60]}")

    print("=" * 72)
    if bad:
        print(f"守られていない依頼が {len(bad)} 件あります。\n")
        for e, why in bad:
            print(f"  ✗ {e['n']}. {e.get('date', '')}  {e['asked']}")
            print(f"      満たすもの: {e.get('what', '(未記入)')}")
            print(f"      {why}\n")
        print("直す前に、本人に確認してください。依頼によって追加されたものです。")
        print("=" * 72)
        return 1
    print(f"依頼 {len(entries)} 件、すべて守られています")
    print("=" * 72)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
