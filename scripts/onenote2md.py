#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
onenote2md.py: OneNote が書き出したファイルを Markdown に変換し、ambər の保存ディレクトリに出力する。

利用者の操作はボタンの押下 1 回だけとする。
`onenote2md.bat` をダブルクリックすると、小さいウィンドウが表示される。
利用者は取り込むファイルと出力先を選択し、「取り込む」を押下する。
`.onepkg` をバッチファイルにドラッグした場合は、画面を表示せずに変換する。

  py -3 scripts\\onenote2md.py                         ウィンドウを表示する
  py -3 scripts\\onenote2md.py --out <出力先> <.onepkg>   コマンドで変換する
  py -3 scripts\\onenote2md.py --peek <フォルダ>          形式を数えるだけ

ノートブック・セクショングループ・セクション・ページの階層を、そのままフォルダ構成にして
出力する。出力先は、**ambər の保存ディレクトリとしてそのまま読める形**とする。

    <out>/
      <ノートブック>/
        <セクショングループ>/ … 任意の深さ
          <セクション>/
            attachments/        … ambər の画像の保存場所（ノートと同じフォルダ）
            <ページ>.md
            <ページ>/           … サブページはページ名のフォルダに入る
              <サブページ>.md

必要なものは **Python だけ**である。
  Office・pywin32・32 bit の Python は不要で、ネットワークにも接続しない。
  `.one` はただのバイナリファイルで、このスクリプトが自分で読むため、mac と Linux でも動く。

  以前は OneNote に COM で接続していたが、利用者の会社の端末では接続できなかったため外した。
  外した 23 件の依頼は `REQUESTS.withdrawn.ja.md` に、元のコードは `git log` にある。

取り込むもの
  OneNote の「ファイル」→「エクスポート」→「**ノートブック**」で出力した `.onepkg`。
  （ノートブック全体を出力できる形式は `.pdf` `.xps` `.onepkg` の 3 つだけである。）
  `.one` を直接指定してもよく、`.one` が入ったフォルダを指定してもよい。
  **`.onepkg` のファイル名が、そのままノートブックのフォルダ名になる。**

  読めるのは**公開仕様の `.one`**（`109ADD3F…`）だけである。SharePoint に保存されている
  ノートは `638DE92F…` という別の形式だが、**エクスポートすると公開仕様で出力される。**
  どちらの形式かは `--peek` で確認できる。

繰り返し実行するための決まり
  1. **同じページは同じファイルに書く。** 同じ親フォルダで同じ名前のページは、同じファイルに書く。
     題が重複した場合は `名前 (2).md` に変える（上書きすると本文が消えるため）。
  2. **改行は LF とする。** Windows の `write_text` は CRLF で書くため、`newline="\\n"` を指定する。
  3. **名前は SharePoint と WebDAV でも使えるものにする。** `\\ / : * ? " < > |` に加えて
     `# % & ~ { }` と先頭の `_vti_`、末尾の `.` と空白を避ける。1 階層の名前は 120 文字まで、
     パス全体が 200 文字を超えそうな場合は短くする（WebDAV のパスの上限が 256 文字のため）。
  4. **画像は `attachments/` に置く**（ambər の決まり）。ノートと同じフォルダに置き、名前は
     `<ページ名>-001.png` とする。区切りは**ハイフン**とする。`note::attach` と同じ形で、
     ambər は「ファイル名の本体 + ハイフン」で自分の画像を判別するためである。
     ファイル名の本体は 60 文字まで（`note::file_stem`）。
  5. **同時に 1 つだけ実行する**（OS のファイルロックを使う）。ページが多いと数分かかるため、
     終わる前に次の回が始まると、2 つの処理が同じファイルに同時に書いてしまう。
  6. **`--log` を指定する。** 画面を表示せずに定時実行すると、誰も画面を見ていない。
     失敗したことが記録に残らないと、失敗していないことと区別できないためである。
  7. **変換は一方向である。** ambər 側で編集したページは、次に取り込んだときに上書きされる。

  Markdown にどう変換されるかは docs/onenote.ja.md を参照する。試験は scripts/onenote-test.py、
  その試験を壊して確認する変異テストは scripts/onenote-mutate.sh である。
"""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import importlib
import logging
import os
import re
import struct
import sys
import tempfile
import zlib
from datetime import datetime, timedelta
from pathlib import Path

XS_2013 = 2           # XMLSchema.xs2013
ATTACH = "attachments"   # ambər の画像の置き場所（ノートの隣・この名前）
PATH_LIMIT = 200         # WebDAV のパスの長さの壁（256）に余裕を見た数

log = logging.getLogger("onenote2md")


def use_utf8():
    """標準出力と標準エラー出力の文字コードを UTF-8 にする。

    日本語 Windows の既定の文字コードは cp932 である。画面に直接出力する場合は問題ないが、
    出力をファイルへリダイレクトすると cp932 で書かれる。
    `--probe` が失敗した行に付ける `✗` と、`--help` に含まれる `ambər` は cp932 に無いため、
    その行で `UnicodeEncodeError` が発生して出力が途中で止まる。止まるのは、最も必要な行である。
    `--probe` は接続できない端末の状態を貼り付けてもらうための道具なので、ファイルに出力できないと使えない。
    `pythonw.exe` には stdout が無いため、stdout がある場合だけ設定する。"""
    for stream in (sys.stdout, sys.stderr):
        if not hasattr(stream, "reconfigure"):
            continue
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except (ValueError, OSError):
            try:
                stream.reconfigure(errors="replace")   # 少なくとも例外で止まらないようにする
            except (ValueError, OSError):
                pass


# ---------------------------------------------------------------------------
# COM
# ---------------------------------------------------------------------------
























# `.one` の形式。**2 種類ある。**
ONE_FORMATS = {
    "109add3f-911b-49f5-a5d0-1791edc8aed8": ("公開仕様（MS-ONESTORE）", True),
    "638de92f-a6d4-4bc1-9a36-b3fc2511a5b7": ("未公開の別形式（Office 365 由来）", False),
}


def one_format(path):
    """`.one` の形式を表す GUID を読む。読むのは**先頭 64 バイトだけ**である。

    ノートの中身は読まない。形式は 48 バイト目からの 16 バイトに書いてあるため、
    **会社のノートの中身を外へ出さずに形式を判定できる。**
    """
    try:
        with open(path, "rb") as f:
            head = f.read(64)
    except OSError as e:
        return None, f"読めません（{e.strerror or e}）"
    if len(head) < 64:
        return None, "短すぎます"
    import uuid
    got = str(uuid.UUID(bytes_le=head[48:64])).lower()
    name, _ok = ONE_FORMATS.get(got, ("知らない形式", False))
    return got, name


# ---------------------------------------------------------------------------
# CAB: `.onepkg` の中身の形式。**`expand` に渡さず、このスクリプトで展開する。**
# ---------------------------------------------------------------------------
#
# CAB のヘッダー・ファイルの一覧・中身を、すべてこのスクリプトで読む（依頼 617）。
# 理由は次の 2 つである。
#
#   * **ヘッダーの位置を正しく読む必要がある。** CAB のヘッダーは 26 バイト目が
#     `cFolders`、28 バイト目が `cFiles` である。26 バイト目をファイルの数として読むと、
#     一覧が**フォルダの数だけ**で終わり、セクションが数個しか出力されない。
#     試験用の CAB を同じ誤りのある方法で作ると、試験もこの誤りを検出できない。
#   * **`expand` は日本語の名前を壊す。** 展開したファイルを大きさで一覧と照合する方法では、
#     同じ大きさのファイルが 2 つあると取り違える。
#
# **名前は一覧に書かれたまま使い**、フォルダの区切り（`\`）もそのまま使うため、
# セクショングループの階層が失われない。mac と Linux でも展開できるため、
# 試験で本物の形式の CAB を作って確認できる。

_A_NAME_IS_UTF = 0x80            # CFFILE.attribs: 名前が UTF-8 であることを示すビット
_HDR_PREV, _HDR_NEXT, _HDR_RESERVE = 0x0001, 0x0002, 0x0004
COMP_NAMES = {0: "無圧縮", 1: "MSZIP", 2: "Quantum", 3: "LZX"}


class CabUnsupported(Exception):
    """このスクリプトでは展開できない圧縮形式（Quantum / LZX）。**`expand` で展開するための例外。**"""


def _cstr(d, i):
    """NUL で終わるバイト列を 1 つ読み、`(中身, 次の位置)` を返す。"""
    j = d.find(b"\0", i)
    if j < 0:
        return b"", len(d)
    return d[i:j], j + 1


def cab_name(raw, attribs):
    """一覧に書かれた名前を文字列に変換する。**UTF-8 を先に試す。**

    仕様では、`_A_NAME_IS_UTF`（0x80）のビットが立っていれば UTF-8、立っていなければ
    環境の文字コードである。しかし **OneNote は、このビットを立てずに UTF-8 で名前を書く。**
    cp932 で読むと、セクションの名前が読めない漢字の列になる（数字はそのまま表示される）。

    このため、ビットに関係なく、**UTF-8 として読めるなら UTF-8** とする。
    UTF-8 は不正なバイト列を検出できる文字コードである。cp932 の日本語
    （`打` = 91 C5 のように、UTF-8 の継続バイトで始まる並び）は UTF-8 として読めないため、取り違えない。
    """
    for enc in (("utf-8",) if attribs & _A_NAME_IS_UTF else ("utf-8", "cp932", "cp1252")):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1")


def cab_read(d):
    """CAB のヘッダー・フォルダ・ファイルの一覧を読み、`(中身, 理由)` を返す。

    返す `files` の `name` は、**CAB の中でのパス**（`400_打合せ/水曜日打合せ.one`）である。
    """
    if len(d) < 36 or d[:4] != b"MSCF":
        return None, "CAB ではない"
    coff_files = struct.unpack("<I", d[16:20])[0]
    # **26 バイト目が `cFolders`、28 バイト目が `cFiles` である。** 取り違えると、
    # ファイルの一覧がフォルダの数だけで終わるため（依頼 617）。
    n_folders, n_files, flags = struct.unpack("<HHH", d[26:32])
    i, cb_folder, cb_data = 36, 0, 0
    if flags & _HDR_RESERVE:
        if len(d) < 40:
            return None, "ヘッダーが短すぎます"
        cb_header, cb_folder, cb_data = struct.unpack("<HBB", d[36:40])
        i = 40 + cb_header
    for flag in (_HDR_PREV, _HDR_NEXT):
        if flags & flag:
            _, i = _cstr(d, i)
            _, i = _cstr(d, i)
    folders = []
    for _ in range(n_folders):
        if i + 8 > len(d):
            break
        off, blocks, comp = struct.unpack("<IHH", d[i:i + 8])
        i += 8 + cb_folder
        folders.append({"off": off, "blocks": blocks,
                        "comp": comp & 0x000F, "window": (comp >> 8) & 0x1F})
    files, j = [], coff_files
    for _ in range(n_files):
        if j + 16 > len(d):
            break
        size, off, folder, _da, _ti, attribs = struct.unpack("<IIHHHH", d[j:j + 16])
        raw, j = _cstr(d, j + 16)
        if not raw:
            break
        files.append({"name": cab_name(raw, attribs).replace(chr(92), "/"),
                      "size": size, "off": off, "folder": folder})
    return {"folders": folders, "files": files, "cb_data": cb_data}, None


def cab_names(at):
    """CAB の**ファイルの一覧**を読み、`[(パス, 大きさ)]` を格納順に返す。

    中身は展開しない。読むのは**名前と大きさだけ**である（`--peek` と照合に使う）。
    読めない場合は空の一覧を返す。**分からないことを、分かったように返さないため。**
    """
    try:
        d = at.read_bytes() if hasattr(at, "read_bytes") else open(at, "rb").read()
    except OSError:
        return []
    got, _why = cab_read(d)
    if got is None:
        return []
    return [(f["name"], f["size"]) for f in got["files"]]


def _folder_stream(d, folder, cb_data, sink):
    """CAB のフォルダ 1 つ分の中身を展開し、`sink` に渡す。

    **MSZIP はブロックごとの deflate**（先頭に `CK`）で、**前のブロックの末尾 32KB を辞書に使う。**
    ブロックごとに独立して展開すると、2 つ目以降のブロックの中身が壊れるため、辞書を引き継ぐ。
    """
    comp = folder["comp"]
    if comp not in (0, 1):
        raise CabUnsupported(COMP_NAMES.get(comp, str(comp)))
    i, history = folder["off"], b""
    for _ in range(folder["blocks"]):
        if i + 8 > len(d):
            raise ValueError("ブロックが途中で切れています")
        cb, cbu = struct.unpack("<HH", d[i + 4:i + 8])
        i += 8 + cb_data
        blob = d[i:i + cb]
        i += cb
        if comp == 0:
            out = blob
        else:
            if blob[:2] != b"CK":
                raise ValueError("MSZIP の目印（CK）がありません")
            z = zlib.decompressobj(-15, zdict=history)
            out = z.decompress(blob[2:]) + z.flush()
        if cbu and len(out) != cbu:
            raise ValueError(f"展開した大きさが一致しません（{len(out)} ≠ {cbu}）")
        sink(out)
        history = (history + out)[-32768:]


def _safe_parts(name):
    """CAB の中のパスを、**出力先の外を指せない形**に変換する。

    `..` と絶対パスは取り除く。CAB に書かれたパスをそのまま使うと、
    `..\\..\\` を含む CAB を渡されたときに出力先の外へ書いてしまうため。
    """
    parts = []
    for x in name.replace(chr(92), "/").split("/"):
        x = x.strip()
        if not x or x in (".", ".."):
            continue
        if len(x) > 1 and x[1] == ":":        # C:\... はパスではなく名前として扱う
            x = x.replace(":", "_")
        parts.append(x)
    return parts


def _expand_fallback(at, into, listed):
    """このスクリプトで展開できない圧縮形式は、**Windows の `expand` で展開する。**

    `expand` は日本語の名前を壊すため、展開したファイルを**大きさで一覧と照合し**、
    一覧の正しい名前に付け直す。同じ大きさのファイルが複数ある場合は、展開された順に割り当てる。
    取り違える可能性はあるが、名前が文字化けしたままになるよりよいためである。
    """
    import subprocess
    raw = Path(into) / "_expand"
    raw.mkdir(parents=True, exist_ok=True)
    try:
        got = subprocess.run(["expand", "-F:*", str(at), str(raw)],
                             capture_output=True, timeout=1800)
    except FileNotFoundError:
        return None, "この圧縮形式はこのスクリプトでは展開できず、expand もありません（Windows で実行してください）"
    except subprocess.TimeoutExpired:
        return None, "expand が応答しません"
    if got.returncode != 0:
        return None, f"expand が失敗しました（終了コード {got.returncode}）"
    on_disk = sorted(raw.rglob("*"), key=lambda q: (q.stat().st_size if q.is_file() else 0))
    left = [q for q in on_disk if q.is_file()]
    out = []
    for f in listed:
        hit = next((q for q in left if q.stat().st_size == f["size"]), None)
        if hit is None:
            continue
        left.remove(hit)
        parts = _safe_parts(f["name"])
        if not parts:
            continue
        dest = Path(into).joinpath(*parts)
        dest.parent.mkdir(parents=True, exist_ok=True)
        hit.replace(dest)
        out.append((f["name"], dest))
    return out, None


def unpack_onepkg(at, into):
    """`.onepkg` を展開し、`([(CAB の中でのパス, 展開したファイル), …], 理由)` を返す。

    OneNote でノートブック全体をエクスポートできる形式は `.pdf` `.xps` `.onepkg` だけのため、
    取り込む元はこの形式になる。`.onepkg` の中身は CAB である。
    """
    at = Path(at)
    into = Path(into)
    into.mkdir(parents=True, exist_ok=True)
    try:
        d = at.read_bytes()
    except OSError as e:
        return None, f"読めません（{e.strerror or e}）"
    got, why = cab_read(d)
    if got is None:
        return None, why
    if not got["files"]:
        return None, "ファイルの一覧が空です（壊れているか、CAB ではありません）"
    comps = sorted({f["comp"] for f in got["folders"]})
    log.debug("CAB: フォルダ %d / ファイル %d / 圧縮 %s", len(got["folders"]),
              len(got["files"]), "・".join(COMP_NAMES.get(c, str(c)) for c in comps))
    # **CAB のフォルダごとに展開し、展開した中身からファイルを切り出す。**
    #
    # ファイルは「フォルダの中での位置」で格納されているため、まずフォルダを 1 つの並びに展開する。
    # ノートブックによっては数百 MB になるため、**メモリーに全部は読み込まない。**
    # 一時ファイルに書き、その中を seek で切り出し、**そのフォルダのファイルを出力したら一時ファイルを消す。**
    # 全部を展開してから出力すると、一時ファイルと出力先で 2 倍の容量が必要になるため。
    out = []
    by_folder = {}
    for k, f in enumerate(got["files"]):
        by_folder.setdefault(f["folder"], []).append((k, f))
    tmp = into / "_stream.bin"
    try:
        for n, folder in enumerate(got["folders"]):
            mine = by_folder.get(n)
            if not mine:
                continue
            with open(tmp, "wb") as w:
                _folder_stream(d, folder, got["cb_data"], w.write)
            with open(tmp, "rb") as src:
                for k, f in mine:
                    parts = _safe_parts(f["name"])
                    if not parts:
                        continue
                    dest = into.joinpath(*parts)
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    src.seek(f["off"])
                    left = f["size"]
                    with open(dest, "wb") as w:
                        while left > 0:
                            chunk = src.read(min(left, 1 << 20))
                            if not chunk:
                                break
                            w.write(chunk)
                            left -= len(chunk)
                    out.append((k, f["name"], dest))
            tmp.unlink(missing_ok=True)
    except CabUnsupported as e:
        log.info("%s は %s で圧縮されています。expand で展開します", at.name, e)
        return _expand_fallback(at, into, got["files"])
    except (ValueError, zlib.error, OSError) as e:
        return None, f"展開できません（{e}）"
    finally:
        tmp.unlink(missing_ok=True)
    # **一覧の順に返す。** フォルダごとに出力したため、一覧の番号で並べ直す。
    out.sort(key=lambda kv: kv[0])
    return [(name, dest) for _k, name, dest in out], None


def load_beside(name):
    """同じフォルダの `<name>.py` を読み込む。**ファイルのパスを指定して読み込む。**

    `import` で読み込むと、**実行する場所によっては読み込めない。** `sys.path` に `scripts/` が
    入るとは限らず、`ModuleNotFoundError` が発生するため。
    試験でも偽のモジュールを `sys.modules` に入れずに、本物の読み込みを通す必要がある。
    偽のモジュールで試験すると、本物の読み込みの失敗を検出できないためである。
    """
    import importlib.util
    got = sys.modules.get(name)
    if got is not None:
        return got                       # 読み込み済みのモジュールを再利用する
    at = Path(__file__).resolve().parent / f"{name}.py"
    if not at.is_file():
        sys.exit(f"{at} がありません（`git pull` は済んでいますか）。")
    spec = importlib.util.spec_from_file_location(name, at)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def load_onestore():
    """`.one` を読む `onestore.py` を読み込む。**ファイルのパスを指定して読み込む**（`load_beside`）。"""
    return load_beside("onestore")


def opened_sections(pkg, entries):
    """展開した `.onepkg` の中身を、**CAB の中でのパスごと**返す。

    返す値は `[(ノートブック, パスの各階層, ファイル, セクション名)]` で、パスの各階層が
    セクショングループである。`.one` がどのフォルダにあったかを残すのは、
    `400_打合せ/水曜日打合せ` のような多層の階層を 1 階層にまとめると、
    セクションが取り込まれていないように見えるためである（依頼 597）。

    CAB の一覧に書いてあるパスをそのまま使う。`expand` を通さないため、名前も階層も壊れない（依頼 617）。
    """
    out = []
    for name, at in entries:
        if not name.lower().endswith(".one"):
            continue
        parts = _safe_parts(name)
        if not parts:
            continue
        out.append((pkg.stem, parts[:-1], Path(at), Path(parts[-1]).stem))
    return out


def from_files(where, args, out_root):
    """**OneNote がエクスポートしたファイルから変換する。** COM を使わない方法である（依頼 594）。

    受け取るのは、`.onepkg`（ノートブック全体）か `.one`（セクション 1 つ）か、それらが入ったフォルダである。
    `.onepkg` は**このスクリプトで展開して**から、中の `.one` を読む。

    出力するフォルダの構成は、**セクションがフォルダ、ページが `.md`、
    画像はノートと同じフォルダの `attachments/`** である。
    """
    onestore = load_onestore()

    root = Path(where)
    if not root.exists():
        sys.exit(f"ありません: {root}")
    kinds = (".one", ".onepkg")
    if root.is_file():
        found = [root]
    elif root.is_dir():
        found = sorted(q for q in root.rglob("*")
                       if q.is_file() and q.suffix.lower() in kinds)
    else:
        found = []
    sections = []
    for q in found:
        if q.suffix.lower() == ".onepkg":
            into = Path(tempfile.gettempdir()) / f"amber-onepkg-{os.getpid()}-{q.stem[:20]}"
            entries, why = unpack_onepkg(q, into)
            if entries is None:
                log.error("開けない %s: %s", q.name, why)
                continue
            sections += opened_sections(q, entries)
        else:
            sections.append((q.parent.name, [], q, q.stem))
    if not sections:
        sys.exit(f"{root} の下に .one がありません。")

    stats = {"pages": 0, "written": 0, "skipped_pages": 0, "images": 0, "errors": 0,
             "skipped_sections": 0, "filtered_sections": 0, "pruned": 0, "pruned_images": 0}
    written: set = set()
    # **進み具合を `[3/12]` のように数で記録する**（依頼 617）。
    # 処理中であることを示すだけの進捗バーは進み具合を表さず、利用者の役に立たないため。
    for n, (book, groups, at, name) in enumerate(sections, 1):
        nb = sanitize(book)
        # **セクショングループは、フォルダのまま出力する。** 1 階層にまとめると、
        # `400_打合せ/月_定例` が 1 階層になり、セクションが取り込まれていないように見えるため。
        gs = [sanitize(g) for g in groups]
        sec = sanitize(name)
        if not chosen("/".join([nb] + gs + [sec]), args):
            stats["filtered_sections"] += 1
            log.debug("絞り込みで除外しました: %s/%s", nb, sec)
            continue
        try:
            got = onestore.pages(at.read_bytes())
        except Exception as e:  # noqa
            log.error("読めない %s: %s", at.name, e)
            stats["errors"] += 1
            continue
        log.info("[%d/%d] %s ── %d ページ", n, len(sections),
                 "/".join([nb] + gs + [sec]), len(got))
        if not got:
            # **ページが 0 件の場合は、警告を記録する。** 多くの場合、原因は形式である
            # （`638DE92F…` は読めない。依頼 591）。このため、警告に形式を書く。
            _, what = one_format(at)
            log.warning("%s は 1 ページも取れなかった ── %s", sec, what)
            stats["skipped_sections"] += 1
        sec_dir = out_root / nb
        for g in gs:
            sec_dir = sec_dir / g
        sec_dir = sec_dir / sec
        levels = {1: sec_dir}
        for pg in got:
            stats["pages"] += 1
            title = (pg["title"] or "").strip() or "Untitled"
            level = max(1, pg["level"])
            parent = levels.get(level - 1, sec_dir) if level > 1 else sec_dir
            # **同じ題のページが 2 つある場合は、2 つ目を `名前 (2).md` にする。**
            # 同じファイルに書くと、上書きで先のページの本文が消えるため。
            base = sanitize(title)
            n = 1
            while True:
                md_path = shorten(parent / (f"{base}.md" if n == 1 else f"{base} ({n}).md"))
                if md_path.resolve() not in written:
                    break
                n += 1
            levels[level] = parent / md_path.stem
            for k in [k for k in levels if k > level]:
                del levels[k]
            if args.dry_run:
                print("  " * level + f"- {title}")
                continue
            # **画像は、ノートと同じフォルダの `attachments/` に保存する**（ambər の決まり・依頼 593）。
            img_dir = md_path.parent / ATTACH
            stem = amber_stem(md_path.stem)
            shots = []
            if not args.no_images:
                for i, im in enumerate(pg.get("images") or [], 1):
                    raw = im.get("bytes") or b""
                    # **拡張子は、画像の中身から決める**（依頼 620）。OneNote の画像は
                    # 多くの場合ファイル名を持たない。名前だけで決めるとすべて `.png` になり、
                    # **JPEG を .png として保存する**ことになるため（ambər では開けるが、
                    # ほかのアプリで開くときに問題になる）。
                    kind = im.get("kind")
                    if not kind:
                        ext = (Path(im.get("name") or "").suffix or "").lstrip(".").lower()
                        kind = ext if ext in ("png", "jpg", "jpeg", "gif", "bmp",
                                              "webp", "tif") else None
                    if not kind:
                        # **画像の形式が分からない中身は保存しない。** 画像でないバイト列
                        # （プロパティの集合など）を `.png` として保存すると、開けない画像が
                        # ノートごとに並ぶため。
                        log.debug("画像として読めない中身を除外しました（%d バイト）", len(raw))
                        stats["skipped_images"] = stats.get("skipped_images", 0) + 1
                        continue
                    fname = f"{stem}-{i:03d}.{kind}"
                    img_dir.mkdir(parents=True, exist_ok=True)
                    at_img = img_dir / fname
                    if not (at_img.exists() and at_img.stat().st_size == len(raw)
                            and at_img.read_bytes() == raw):
                        at_img.write_bytes(raw)
                    shots.append(f"![]({ATTACH}/{fname})")
                    stats["images"] += 1
            lines = [onestore.as_markdown(ln) for ln in pg["lines"]]
            lines = [x for x in lines if x and x.strip()]
            # **表は、そのページの本文の後に置く**（画像より前）。
            # 表をページの外にまとめると、どのページの表か分からなくなるため。
            for t in pg.get("tables") or []:
                lines.append("\n".join(onestore.table_markdown(t)))
            lines += shots
            md_path.parent.mkdir(parents=True, exist_ok=True)
            created = pg.get("created")
            day = (datetime(1980, 1, 1) + timedelta(seconds=created)).strftime("%Y-%m-%d") \
                if created else datetime.now().strftime("%Y-%m-%d")
            head = ["---", f'title: "{title.replace(chr(34), chr(39))}"',
                    f"created: {day}",
                    f'onenote_path: "{" / ".join([nb] + gs + [sec])}"', "---", ""]
            with open(md_path, "w", encoding="utf-8", newline="\n") as f:
                f.write("\n".join(head) + f"# {title}\n\n" + "\n\n".join(lines) + "\n")
            written.add(md_path.resolve())
            stats["written"] += 1
    log.info("完了: ページ %d（書き込み %d）/ セクション %d / 絞り込みで除外 %d / エラー %d",
             stats["pages"], stats["written"], len(sections),
             stats["filtered_sections"], stats["errors"])
    return 1 if stats["errors"] else 0


def peek(where):
    """`.one` を探して、**形式ごとの数だけ**を数える。

    利用者がフォルダを 1 つ指定すると、このスクリプトが下のフォルダまですべて探して数える。
    散らばったファイルを利用者が 1 つずつ開いてパスを入力する手間を無くすため。
    """
    root = Path(where)
    if not root.exists():
        print(f"ありません: {root}")
        return 1
    kinds = {".one": [], ".onetoc2": [], ".onepkg": []}
    if root.is_file():
        found = [root]
    else:
        found = [q for q in root.rglob("*")
                 if q.is_file() and q.suffix.lower() in kinds]
    # **`.onepkg` は複数の `.one` をまとめたファイルである。** 展開しないと、形式は分からない。
    # **展開したら、中のパスをそのまま表示する。** 階層が正しいかは、利用者がパスを見ればすぐ分かる。
    # 数だけを表示すると、どの階層が失われたのかが分からないため。
    opened = []
    for q in [q for q in found if q.suffix.lower() == ".onepkg"]:
        raw = q.read_bytes()
        head, why = cab_read(raw)
        if head is None:
            print(f"読めません {q.name}: {why}")
            continue
        comps = "・".join(sorted({COMP_NAMES.get(f["comp"], str(f["comp"]))
                                  for f in head["folders"]})) or "？"
        print(f"{q.name}: フォルダ {len(head['folders'])} / "
              f"ファイル {len(head['files'])} / 圧縮 {comps}")
        into = Path(tempfile.gettempdir()) / f"amber-onepkg-{os.getpid()}-{q.stem[:20]}"
        entries, why = unpack_onepkg(q, into)
        if entries is None:
            print(f"  展開できません: {why}")
            continue
        for name, at in entries:
            if Path(name).suffix.lower() in kinds:
                print(f"  {name}")
        opened += [Path(at) for name, at in entries
                   if Path(name).suffix.lower() in kinds]
    found += opened
    for q in found:
        kinds[q.suffix.lower()].append(q)
    if not any(kinds.values()):
        print(f"{root} の下に .one はありませんでした。")
        print("ノートブックが SharePoint にしか無いのかもしれません（手元は別の形）。")
        return 1

    counts, sample = {}, {}
    for q in kinds[".one"]:
        got, name = one_format(q)
        key = f"{(got or '?')[:8]}…（{name}）"
        counts[key] = counts.get(key, 0) + 1
        sample.setdefault(key, q)
    print(f"探したフォルダ: {root}")
    for ext in (".one", ".onetoc2", ".onepkg"):
        if kinds[ext]:
            print(f"  {ext:10} {len(kinds[ext])} 本")
    print()
    for key, n in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"  {n:4} 本  {key}")
        print(f"          例: {sample[key]}")
    # **数えた結果が何を意味するかを表示する。** 数字だけを表示して、利用者に判断させないため。
    ok = sum(n for k, n in counts.items()
             if any(k.startswith(g[:8]) for g, (_n, good) in ONE_FORMATS.items() if good))
    total = sum(counts.values())
    print()
    if total and ok == total:
        print("→ **ぜんぶ公開仕様です。** ファイルから直接読む方法（案C）で取り込めます。")
    elif ok:
        print(f"→ 公開仕様は {ok}/{total} 本。混ざっています。")
    else:
        print("→ **一本も公開仕様ではありません。** この形式は読めないため、OneNote からノートブックをエクスポートしてください。")
    return 0





























































@contextlib.contextmanager
def only_one(out_root: Path):
    """同時に 1 つだけ実行する。**1 時間ごとに定時実行する場合に必要になる。**

    初回は全ページを書くため、1 時間で終わらないことがある。終わる前に次の回が始まると、
    2 つの処理が同じファイルへ同時に書く。さらに `--prune` が、もう一方がまだ書いていないページを
    「OneNote 側で削除されたページ」と判断して削除する。

    ロックには OS のファイルロックを使う（PID を書いたファイルは使わない）。
    処理が異常終了しても電源が切れても、**解除できないロックが残らない**ためである。
    ロックファイルは出力先ではなく一時フォルダに置く。出力先は ambər の保存ディレクトリで、
    そこに置いたファイルはノートの一覧に表示されるためである。
    """
    key = hashlib.sha1(str(out_root.resolve()).encode("utf-8")).hexdigest()[:16]
    lock_path = Path(tempfile.gettempdir()) / f"onenote2md-{key}.lock"
    fd = os.open(str(lock_path), os.O_RDWR | os.O_CREAT, 0o600)
    try:
        try:
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            sys.exit(f"前の回がまだ走っています（ロックファイル: {lock_path}）。今回は何もしません。")
        yield
    finally:
        os.close(fd)


# ---------------------------------------------------------------------------
# 名前: SharePoint・WebDAV・Windows のどれでも使える名前にする
# ---------------------------------------------------------------------------
# Windows で使えない文字 + SharePoint が断る文字（# % & ~ { }）+ 制御文字
_INVALID = re.compile(r'[\\/:*?"<>|#%&~{}\x00-\x1f]+')


# Windows の予約名（Windows は `CON.md` も CON として扱う）。ambər の `note::file_stem`
# と同じ一覧である。
_RESERVED = {"CON", "PRN", "AUX", "NUL",
             *(f"COM{i}" for i in range(1, 10)), *(f"LPT{i}" for i in range(1, 10))}


def amber_stem(title):
    """**ambər が画像の名前に使うファイル名の本体**を返す（`note::file_stem` と同じ規則）。

    正しい定義は `crates/amber-core/src/note.rs` の `pub fn file_stem` で、この関数はそのコピーである。
    **コピーは元の定義と食い違うことがある。** 食い違うと、ambər がノートの名前を変更・移動したときに
    画像が一緒に移動しない（ambər は「ファイル名の本体 + ハイフン」で自分の画像を判別するため）。
    このため、試験で同じ結果になることを確認している。

      * 使えない文字（`/ \\ : * ? " < > |` と制御文字）は取り除き、連続した部分は
        `-` 1 つにまとめる。**先頭には `-` を置かない**（`?? notes` は `notes`）
      * 60 文字まで
      * 前後の空白・`.`・全角空白は取り除く
      * 予約名の場合は先頭に `_` を付ける
    """
    out, gap = [], False
    for c in (title or "").strip():
        if c in '/\\:*?"<>|' or ord(c) < 0x20:
            gap = True
            continue
        if gap and out:
            out.append("-")
        gap = False
        if len(out) >= 60:
            break
        out.append(c)
    got = "".join(out).strip(" ." + chr(0x3000))
    if not got:
        return ""
    head = got.split(".")[0].upper()
    return f"_{got}" if head in _RESERVED else got


def sanitize(name, fallback="untitled"):
    name = (name or "").strip()
    name = _INVALID.sub("_", name)
    name = re.sub(r"\s+", " ", name).strip(" .")
    # SharePoint は `_vti_` で始まる名前を断る。
    if name.lower().startswith("_vti_"):
        name = "x" + name
    # Windows の予約名（CON・PRN・AUX・NUL・COM1〜・LPT1〜）。
    if re.fullmatch(r"(?i)(con|prn|aux|nul|com[1-9]|lpt[1-9])", name):
        name = name + "_"
    # **60 文字で切る。** ambər の `file_stem` が 60 文字で切るため。120 文字のままにすると、
    # **長い題のページだけ、画像の名前の本体が ambər と食い違い**、そのノートの名前を変更・移動した
    # ときに画像が一緒に移動しない。
    return name[:60] or fallback


def shorten(path: Path, room: int = PATH_LIMIT) -> Path:
    """パス全体が長すぎる場合は、ファイル名の本体を短くする（拡張子は残す）。"""
    s = str(path)
    if len(s) <= room:
        return path
    over = len(s) - room
    stem = path.stem
    if len(stem) - over < 8:
        return path  # 短くしきれない場合はそのまま返す。書き込みに失敗したら、エラーとして記録する
    return path.with_name(stem[: len(stem) - over].rstrip(" .") + path.suffix)




# ---------------------------------------------------------------------------
# インライン変換（<one:T> の中身は HTML 風テキスト）
# ---------------------------------------------------------------------------















# ---------------------------------------------------------------------------
# front matter: ambər が読む `title:` と `created:` を書く
# ---------------------------------------------------------------------------



















def chosen(sec_path: str, args) -> bool:
    """このセクションを変換するかを返す。`sec_path` は **OneNote 側のパス**
    （`ノートブック/グループ/セクション`）で、出力先の名前ではない。

    **絞り込みは、いつも OneNote で表示されているパスと照合する。**
    出力先の名前と照合すると、出力の設定によって同じ `--only` が別のセクションを選ぶため。

    `--only` は「どれか 1 つに一致すれば変換する」、`--skip` は「どれか 1 つに一致すれば
    変換しない」である。両方を指定した場合は `--skip` を優先する。
    逆にすると、除外したはずのセクションが出力に含まれてしまうため。
    """
    low = sec_path.lower()
    if args.only and not any(pat.lower() in low for pat in args.only):
        return False
    if args.skip and any(pat.lower() in low for pat in args.skip):
        return False
    return True






def build_parser():
    """引数の定義は**この関数だけ**に書く。試験（onenote-test.py）も同じ定義を使う。
    定義をコピーすると、片方にだけ追加したオプションで試験が失敗し、
    しかもエラーが `AttributeError` になるため、何が足りないのかが分からない。"""
    ap = argparse.ArgumentParser(description="OneNote → Markdown（階層保持・ambər の保存ディレクトリ向け）")
    ap.add_argument("--out", help="出力先フォルダ（ambər の保存ディレクトリの下）")
    ap.add_argument("files", nargs="?", metavar="ファイル",
                    help=".onepkg / .one / それが入ったフォルダ")
    ap.add_argument("--only", action="append", metavar="パス",
                    help="このセクションだけ変換します。`ノートブック/グループ/セクション` のパスに部分一致します（複数指定可）")
    ap.add_argument("--skip", action="append", metavar="パス",
                    help="このセクションは変換しません。--only より優先します（複数指定可）")
    ap.add_argument("--peek", metavar="パス",
                    help=".one を探して、形式ごとの数だけを数えます（中身は読みません）")
    ap.add_argument("--ui", action="store_true",
                    help="小さいウィンドウを表示して、ウィンドウで選択します（引数を何も渡さずに実行した場合の初期設定です）")
    ap.add_argument("--dry-run", action="store_true", help="どこに何を書くかを一覧にするだけで、書き込みません")
    ap.add_argument("--no-images", action="store_true", help="画像を出力しません")
    ap.add_argument("--log", metavar="ファイル", help="経過をこのファイルにも追記します")
    ap.add_argument("-v", "--verbose", action="store_true")
    return ap




def main():
    args = build_parser().parse_args()
    use_utf8()

    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO,
                        format="%(levelname)s %(message)s")
    if args.log:
        # 定時実行の回の記録を残す。**失敗したことが記録に残らないと、
        # 失敗していないことと区別できないため。**
        fh = logging.FileHandler(args.log, encoding="utf-8")
        fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        logging.getLogger().addHandler(fh)

    # **引数が何も無い場合は、ウィンドウを表示する。** バッチファイルをダブルクリックした
    # 利用者は引数を渡せないため、使い方を表示して終了しても利用者は先へ進めない。
    if args.ui or not (args.files or args.peek):
        # **`onenote_ui.py` は、ファイルのパスを指定して読み込む**（`load_onestore` と同じ理由）。
        # `import` で読み込むと、実行する場所によっては `sys.path` に `scripts/` が入らず
        # `ModuleNotFoundError` が発生し、ウィンドウが表示されないため。
        return load_beside("onenote_ui").ask_and_run(args)

    if not args.peek:
        log.info("=== onenote2md 開始 %s", datetime.now().isoformat(timespec="seconds"))
    out_root = Path(args.out) if args.out else Path(".")
    try:
        if args.peek or args.dry_run:
            return run(args, out_root)
        with only_one(out_root):
            return run(args, out_root)
    except SystemExit as e:
        # **`sys.exit("理由")` の理由は stderr にしか出力されない。** 定時実行に使う
        # `pythonw.exe` には stderr が無いため、ログにも書いて理由を記録に残す。
        if isinstance(e.code, str):
            log.error("%s", e.code)
            return 1
        return e.code or 0
    except Exception:
        log.exception("落ちました")
        return 1


def run(args, out_root: Path):
    if args.peek:
        return peek(args.peek)
    if not args.out:
        sys.exit("--out（出力先フォルダ）を指定してください。")
    return from_files(args.files, args, out_root)


if __name__ == "__main__":
    sys.exit(main() or 0)
