#!/usr/bin/env python3
"""同梱する側（crmaine）へ渡す `amber-gui.zip`（画面・アイコン・サンプル・LICENSE）を作成する（依頼 506）。
実行: python3 packaging/gui_zip.py out/amber-gui.zip（説明: docs/source-notes.ja.md）"""

from __future__ import annotations

import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def rows() -> list[tuple[Path, str]]:
    """(実際のファイル, zip の中でのパス) の一覧を返す。"""
    out: list[tuple[Path, str]] = []
    for at in sorted((ROOT / "gui").rglob("*")):
        if not at.is_file():
            continue
        rel = at.relative_to(ROOT)
        if "node_modules" in rel.parts:
            continue
        out.append((at, rel.as_posix()))
    out.append((ROOT / "packaging" / "amber-mark.png", "packaging/amber-mark.png"))
    for sub in ("welcome", "templates"):
        for at in sorted((ROOT / "packaging" / sub).rglob("*")):
            if at.is_file():
                out.append((at, at.relative_to(ROOT).as_posix()))
    lic = ROOT / "LICENSE"
    if lic.exists():
        out.append((lic, "LICENSE"))
    return out


# フォルダの項目の属性。S_IFDIR と rwxr-xr-x（0o40755）に、MS-DOS のフォルダ属性（0x10）を加える。
# `ZipInfo` の初期値には実行ビットが無く、Unix で展開したフォルダの中に入れないためである。
DIR_MODE = (0o40755 << 16) | 0x10


def folder(name: str) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name)
    info.external_attr = DIR_MODE
    return info


def check(at: Path) -> None:
    """作成した zip を開いて、必要なファイルが実際に入っているかを確認する。"""
    with zipfile.ZipFile(at) as z:
        names = z.namelist()
        info = z.infolist()

    def want(pred, what: str) -> int:
        n = sum(1 for x in names if pred(x))
        if n == 0:
            sys.exit(f"NG: {what} が入っていません")
        return n

    want(lambda x: x == "gui/index.html", "画面")
    want(lambda x: x == "gui/vendor/monaco/vs/loader.js", "エディタ")
    want(lambda x: x == "gui/vendor/mermaid/mermaid.min.js", "図")
    want(lambda x: x == "packaging/amber-mark.png", "アイコン")
    seen = want(lambda x: x.startswith("packaging/welcome/") and x.endswith(".md"), "サンプルノート")
    kept = want(lambda x: x.startswith("packaging/templates/") and x.endswith(".md"), "サンプルのテンプレート")

    if any(x.startswith("gui/node_modules/") for x in names):
        sys.exit("NG: node_modules が混ざっています（200MB 超）")

    # 日本語の名前に UTF-8 のフラグが立っているかを確認する。
    # 立っていないと、日本語 Windows で展開したときにサンプルのファイル名を読めないためである。
    flat = [i.filename for i in info
            if not i.filename.isascii() and not (i.flag_bits & 0x800)]
    if flat:
        sys.exit("NG: UTF-8 フラグが立っていない名前があります: " + ", ".join(flat[:3]))

    # フォルダの項目に、フォルダの属性が付いているかを確認する。
    # 付いていないと、Unix で展開したフォルダの中に入れないためである。
    want(lambda x: x.endswith("/"), "フォルダの項目")
    for i in info:
        if not i.filename.endswith("/"):
            continue
        mode = i.external_attr >> 16
        if not mode & 0o040000:
            sys.exit(f"NG: {i.filename} が「フォルダ」になっていません（S_IFDIR 無し）")
        if not mode & 0o111:
            sys.exit(f"NG: {i.filename} に実行ビットがありません（Unix で中に入れません）")

    kb = at.stat().st_size // 1024
    print(f"作成しました: {at} ({kb} KB ・ {len(names)} 件 ・ サンプル {seen} 件 ・ テンプレート {kept} 件)")


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("使い方: python3 packaging/gui_zip.py <出力先>.zip")
    at = Path(sys.argv[1])
    at.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(at, "w", zipfile.ZIP_DEFLATED) as z:
        # フォルダの項目も書く。展開するツールの多くは親フォルダを自動で作成するが、
        # すべてのツールが作成するとは限らないためである。
        seen: set[str] = set()
        for _, inside in rows():
            parts = inside.split("/")[:-1]
            for i in range(len(parts)):
                d = "/".join(parts[: i + 1]) + "/"
                if d not in seen:
                    seen.add(d)
                    z.writestr(folder(d), b"")
        for real, inside in rows():
            z.write(real, inside)
    check(at)


if __name__ == "__main__":
    main()
