#!/usr/bin/env python3
"""同梱する側（crmaine）へ渡す zip（`amber-gui.zip`）を作成する。

    python3 packaging/gui_zip.py out/amber-gui.zip

zip に入れるのは次の4つである。

  * `gui/**`: デスクトップ版の画面（`node_modules` は入れない。`node_modules` には
    Electron 本体が入っており、同梱する側は自分の Electron の中で動作させるため）
  * `packaging/amber-mark.png`: 画面はアイコンとして `../packaging/amber-mark.png`
    を参照している。`gui/` だけでは、アイコンが表示されない画面になるため
  * `packaging/welcome/**`: 「サンプルノートを入れる」のコピー元。
    入れておかないと、同梱した側でその操作を実行した利用者に「サンプルが入っていません」が表示されるため
  * `packaging/templates/**`: 「サンプルのテンプレートを入れる」のコピー元
    （依頼 506）。`scripts/pack.js` と同じものを入れる。入れないと、この zip から組み立てた
    環境でだけ「サンプルのテンプレートが入っていません」が表示されるため。
    配布物の中身を二か所で列挙しているため、追加する際は両方に追加する

**`zip` コマンドではなく Python で作る。** サンプルノートの名前は日本語で、
1つは `ambər へようこそ.md`（シュワーを含む）である。Info-ZIP の `zip` は初期設定で
**UTF-8 フラグ（EFS ビット）を立てない**ため、日本語 Windows で展開すると
ファイル名が文字化けする。`zip -UN=UTF8` でフラグは立つが、**Apple が同梱している zip はその
オプションに対応していない**（`short option 'N' not supported`）ため、手元で試せない
処理を CI にだけ書くことになる。Python の `zipfile` は非 ASCII の名前に
必ずフラグを立て、手元でも CI でも同じ zip が作成される。

作成したあと、**zip を開いて中身を数える。** 入れたつもりで空の zip を配布しないため。
"""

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


# **フォルダの項目には、フォルダだと書く。**
#
# 初期状態の `ZipInfo` は権限を持たない。そのまま書くと `0o600`（`S_IFDIR` も
# 実行ビットも無し）になり、Unix で展開したフォルダに**入れなくなる**ため。
# その場合、中のファイルは正しく入っているのに `gui/index.html` が「無い」ように
# 見え、同梱する側の CI が失敗する。
# Windows は Unix の権限を参照しないため、Windows では問題が起きず、気づきにくい。
#
#   `0o40755 << 16` … S_IFDIR と rwxr-xr-x（フォルダに入るには実行ビットが必要）
#   `| 0x10`         … MS-DOS のフォルダ属性（Windows の道具が参照する）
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

    # **ファイル名の文字化けを防ぐフラグが立っているかを確認する。** フラグが立っていないと、
    # 日本語 Windows で展開したときにサンプルのファイル名だけが読めなくなるため。
    flat = [i.filename for i in info
            if not i.filename.isascii() and not (i.flag_bits & 0x800)]
    if flat:
        sys.exit("NG: UTF-8 フラグが立っていない名前があります: " + ", ".join(flat[:3]))

    # **フォルダの項目に、フォルダの属性が付いているかを確認する。** 付いていないと、
    # Unix で「中身の無いフォルダ」に見える zip になるため。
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
        # **フォルダの項目も書く。** `zip -r` はフォルダの項目を書くため、書かないと
        # 同じ中身でも**構造の異なる zip** になるため。同梱する側（crmaine）は
        # この zip をそのまま組み込む。展開する道具の多くは親フォルダを自動で作成するが、
        # すべての道具がそうとは限らないため、フォルダの項目を明示する。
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
