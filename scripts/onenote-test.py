#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""onenote2md.py の試験。OneNote の部分を偽物に差し替えて、mac の上ですべて実行する。

本物の OneNote を使う処理は、Windows のデスクトップ版 OneNote が無いと実行できない。
定時に実行する処理は、誰も画面を見ていないため、壊れても気づきにくい。
そのため、OneNote から受け取るデータだけを偽物に差し替え、名前の付け方・
階層の作り方・差分の判断・`--prune` を mac の上で確認する。

偽物では確認できないことは2つある。OneNote が本当にその形のデータを返すかと、
`SyncHierarchy` が本当に同期するかである。この2つは会社の Windows で確認する。

    python3 scripts/onenote-test.py
"""

from __future__ import annotations

import base64
import importlib.util
import os
import shutil
import sys
import tempfile
from pathlib import Path

# **試験の対象の `.pyc` を作らない。** 変異テストは同じパスのファイルを壊しては戻す。
# `cp` が付ける更新時刻（秒）とファイルの大きさが前回と一致すると、Python は古い
# `.pyc` をそのまま使う。その結果、戻したはずの原本ではなく**直前に壊した版**が
# 実行され、有効な検査が何も検出しないように見えるため。
sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("onenote2md", ROOT / "onenote2md.py")
o2m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(o2m)


def _parse(argv):
    """**本体の引数定義をそのまま使う。** 試験の側にコピーを持つと、本体に
    オプションを追加した際に試験だけが古い定義で実行され、`AttributeError` で
    失敗するため。その場合、画面には何が足りないのかが表示されない。"""
    return o2m.build_parser().parse_args(argv)


FAILED = []


def check(name, cond, detail=""):
    if cond:
        print(f"  ok   {name}")
    else:
        print(f"  NG   {name}  {detail}")
        FAILED.append(name)


# ---------------------------------------------------------------------------


def t_lock(tmp):
    print("同時に実行できるのは1つだけ")
    out = tmp / "lock"
    out.mkdir(parents=True, exist_ok=True)
    with o2m.only_one(out):
        try:
            with o2m.only_one(out):
                check("2つめの実行は断られる", False, "通ってしまった")
        except SystemExit as e:
            check("2つめの実行は断られる", "前の回がまだ走っています" in str(e), str(e))
    with o2m.only_one(out):
        check("1つめが終われば、再び実行できる", True)
    other = tmp / "lock2"
    other.mkdir(parents=True, exist_ok=True)
    with o2m.only_one(out):
        with o2m.only_one(other):
            check("出力先が違えば同時に実行できる", True)


def t_names(tmp):
    print("名前")
    check("Windows で使えない文字", o2m.sanitize('a/b:c*d?e"f<g>h|i') == "a_b_c_d_e_f_g_h_i")
    check("SharePoint が断る文字", o2m.sanitize("a#b%c&d~e{f}g") == "a_b_c_d_e_f_g")
    check("_vti_ で始まらない", not o2m.sanitize("_vti_x").lower().startswith("_vti_"))
    check("予約名 CON", o2m.sanitize("CON") == "CON_")
    check("末尾の点と空白", o2m.sanitize("あ. ") == "あ")
    check("空なら fallback", o2m.sanitize("   ") == "untitled")
    check("日本語は削られない", o2m.sanitize("九月の定例") == "九月の定例")
    # **ページの名前も 60 文字で切る。** amber の `file_stem` が 60 文字で切るため。
    # 120 文字のままだと、**長い題のページだけ画像のファイル名の基になる部分がずれ**、
    # 改名・移動の際に画像が一緒に移動しない。
    check("ページの名前も 60 文字で切る", len(o2m.sanitize("あ" * 100)) == 60,
          len(o2m.sanitize("あ" * 100)))

    # **ファイル名の基になる部分（幹）を amber の決まりに合わせる**（依頼 593）。
    # 使えない文字をハイフンにし、60 文字で切る。正しい定義は core の `note::file_stem` で、
    # onenote2md.py はそのコピーを持つ。**コピーは本体とずれることがある**ため、試験で確認する。
    check("ファイル名の基になる部分は 60 文字で切る", len(o2m.amber_stem("あ" * 120)) == 60,
          len(o2m.amber_stem("あ" * 120)))
    check("使えない文字はハイフンに", o2m.amber_stem("斜/線") == "斜-線", o2m.amber_stem("斜/線"))
    # **先頭にハイフンを置かない。** 置くと、`-001.png` のような名前になるため。
    check("先頭にハイフンを置かない", not o2m.amber_stem("??  notes").startswith("-"),
          o2m.amber_stem("??  notes"))
    check("予約名は避ける", o2m.amber_stem("CON") != "CON", o2m.amber_stem("CON"))


def t_select(tmp):
    print("取り込むセクションを選ぶ")

    class A:
        only = None
        skip = None

    a = A()
    a.only = ["議事録"]
    check("--only に当たるものだけ", o2m.chosen("仕事/議事録", a) is True)
    check("--only に当たらなければ取り込まない", o2m.chosen("仕事/買い物", a) is False)
    # **大文字と小文字を区別しない。** 利用者は、セクションの名前の大文字と小文字まで覚えていないため。
    a.only = ["ONENOTE"]
    check("大文字小文字は問わない", o2m.chosen("仕事/onenote メモ", a) is True)
    # **`--skip` は `--only` より優先する。** 「これだけ取り込み、ただしこれは除く」と
    # 指定できないと、1つを除くために、残りの一覧をすべて書き出す必要があるため。
    a.only = ["仕事"]
    a.skip = ["秘密"]
    check("--skip は外す", o2m.chosen("仕事/秘密", a) is False)
    check("--skip は --only より強い", o2m.chosen("仕事/議事録", a) is True)
    a.only = None
    a.skip = None
    check("どちらも無ければ、すべて取り込む", o2m.chosen("なんでも/よい", a) is True)


def t_cp932(tmp):
    print("日本語版 Windows の画面")
    import subprocess
    # **日本語版 Windows の初期設定の文字コードは cp932 である。** そのまま出力すると、
    # セクションの名前が文字化けして表示される。そのため、出力先を UTF-8 に設定する。
    r = subprocess.run(
        [sys.executable, "-c",
         "import io, sys;"
         "sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='cp932');"
         "sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='cp932');"
         "sys.path.insert(0, %r);" % str(ROOT) +
         "import importlib.util as iu;"
         "sp = iu.spec_from_file_location('o', %r);" % str(ROOT / "onenote2md.py") +
         "m = iu.module_from_spec(sp); sp.loader.exec_module(m);"
         "m.use_utf8(); print('セクション：９月の定例 ── ＡＢＣ')"],
        capture_output=True, text=True, errors="replace")
    check("cp932 に向けても、最後まで出る", "９月の定例" in r.stdout, r.stdout + r.stderr)


def t_offline(tmp):
    print("ネットワークに接続しない")
    # **会社の端末はネットワークに接続できない**（依頼 582）。取り込みの処理に
    # ネットワークへ接続する箇所が1つでもあると、その箇所で処理が止まるため。
    for name in ("onenote2md.py", "onestore.py", "onenote_ui.py"):
        src = (ROOT / name).read_text(encoding="utf-8")
        bad = [w for w in ("urllib.request", "requests.get", "http://", "https://",
                           "socket.create_connection", "pip install")
               if w in src and "example.com" not in src.split(w)[0][-40:]]
        check(f"ネットワークに接続しない（{name}）", not bad, bad)


# ---------------------------------------------------------------------------
# 記録（ログ）と、.one の形式の数え方
# ---------------------------------------------------------------------------
import types  # noqa: E402


def t_log(tmp):
    print("失敗の理由を、記録に残す")
    import subprocess
    at = tmp / "log"
    at.mkdir(exist_ok=True)
    logfile = at / "t.log"
    r = subprocess.run([sys.executable, str(ROOT / "onenote2md.py"),
                        "--out", str(at / "o"), "--log", str(logfile),
                        str(at / "そんなフォルダは無い")],
                       capture_output=True, text=True)
    body = logfile.read_text(encoding="utf-8") if logfile.exists() else ""
    # **定時の実行では、画面を見ている人がいない。** `pythonw.exe` には stderr が無いため、
    # `sys.exit("理由")` の文字はどこにも表示されない。そのため、記録のファイルに残す。
    check("失敗した場合は 0 を返さない", r.returncode != 0, r.returncode)
    check("失敗の理由が、記録に残る", "そんなフォルダは無い" in body, body)
    check("記録に ERROR として残る", "ERROR" in body, body)


def _one(at, fmt_guid):
    """試験用の `.one` を作成する。**形式の判定は先頭の 64 バイトだけを読む**ため、そこだけを本物と同じにする。"""
    import uuid
    head = bytearray(64)
    head[0:16] = uuid.UUID("7B5C52E4-D88C-4DA7-AEB1-5378D02996D3").bytes_le
    head[48:64] = uuid.UUID(fmt_guid).bytes_le
    at.write_bytes(bytes(head) + b"\x00" * 64)


def t_peek(tmp):
    print(".one の形式を数える（--peek）")
    import io, contextlib
    d = tmp / "peek"
    (d / "奥").mkdir(parents=True, exist_ok=True)
    _one(d / "古い.one", "109ADD3F-911B-49F5-A5D0-1791EDC8AED8")
    _one(d / "奥" / "365-1.one", "638DE92F-A6D4-4BC1-9A36-B3FC2511A5B7")
    _one(d / "奥" / "365-2.one", "638DE92F-A6D4-4BC1-9A36-B3FC2511A5B7")
    (d / "目次.onetoc2").write_bytes(b"\x00" * 64)
    (d / "ただの.md").write_text("x", encoding="utf-8")

    def run(where):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = o2m.peek(str(where))
        return code, buf.getvalue()

    code, out = run(d)
    check("下の階層まで数える", "3 本" in out and "2 本" in out and "1 本" in out, out)
    check("形式ごとに分ける", "109add3f" in out and "638de92f" in out, out)
    check("目次も数える", ".onetoc2" in out, out)
    check("関係ないファイルは数えない", "ただの" not in out, out)
    # **形式を数えるのは `.one` だけにする。** 目次（`.onetoc2`）を含めると、
    # 「いくつのファイルを読めるか」の分母が変わるため。利用者はこの数字で判断する。
    check("形式を数えるのは .one だけ", "1/3 本" in out and "目次" not in out, out)
    # **数えた結果の意味も表示する。** 数字だけを表示すると、利用者が判断できないため。
    check("形式が混在していれば、その旨を表示する", "混ざっています" in out, out)
    check("パスの例を表示する", "365-1.one" in out or "365-2.one" in out, out)
    check("見つかった場合は 0 を返す", code == 0, code)

    only = tmp / "peek-ok"
    only.mkdir(exist_ok=True)
    _one(only / "a.one", "109ADD3F-911B-49F5-A5D0-1791EDC8AED8")
    _, out = run(only)
    check("すべて公開仕様なら、取り込めると表示する", "ぜんぶ公開仕様" in out, out)

    bad = tmp / "peek-ng"
    bad.mkdir(exist_ok=True)
    _one(bad / "a.one", "638DE92F-A6D4-4BC1-9A36-B3FC2511A5B7")
    _, out = run(bad)
    check("1つも公開仕様でなければ、その旨を表示する", "一本も公開仕様ではありません" in out, out)

    empty = tmp / "peek-empty"
    empty.mkdir(exist_ok=True)
    code, out = run(empty)
    # **1つも無い場合も、考えられる理由を表示する。** ノートブックが SharePoint にしか無い可能性があるため。
    check("1つも無ければ、SharePoint にある可能性を表示する", "SharePoint" in out, out)
    check("1つも無い場合は 0 を返さない", code != 0, code)
    code, out = run(tmp / "そんなパスは無い")
    check("パスが無ければ、その旨を表示する", "ありません" in out and code != 0, out)
    # `.onepkg` は、複数の .one をまとめた CAB 形式のファイルである。
    #
    # **中を開かないと形式は分からない。** OneNote でノートブックをまとめて
    # エクスポートすると、選べる形式は .pdf・.xps・.onepkg だけになる。
    # **偽物では試さない。** 本物の CAB を作成し、本当に開けるかを確認する。
    pkg = tmp / "pkg"
    pkg.mkdir(exist_ok=True)
    body = (b"\x00" * 48
            + __import__("uuid").UUID("109ADD3F-911B-49F5-A5D0-1791EDC8AED8").bytes_le
            + b"\x00" * 16)
    (pkg / "まとめ.onepkg").write_bytes(
        _cab([("400_打合せ/水曜日打合せ.one", body)], compress=True))
    _, out = run(pkg)
    check(".onepkg を開いて、中の形式まで数える", "109add3f" in out, out)
    check("中のパスをそのまま出す",
          "  400_打合せ/水曜日打合せ.one" in out.splitlines(), out)
    check("圧縮の種類を表示する", "MSZIP" in out, out)

    # CAB でなければ、開かずに断る。
    notcab = tmp / "notcab"
    notcab.mkdir(exist_ok=True)
    (notcab / "ちがう.onepkg").write_bytes(b"PK\x03\x04" + b"\x00" * 60)
    _, out = run(notcab)
    check("CAB でなければ、その旨を表示する", "CAB ではない" in out, out)

    # ファイルを1つだけ指定してもよい。
    _, out = run(d / "古い.one")
    check("ファイルを1つ指定しても数える", "1 本" in out, out)


def t_from_files(tmp):
    print("エクスポートしたファイルから取り込む")
    # **実行する場所を変えても onestore.py を読み込めるかを確認する。** `import onestore` に
    # 頼ると、`sys.path` に `scripts/` が入らない場所から実行した場合に失敗するため。
    import subprocess
    here = tmp / "よそ"
    here.mkdir(exist_ok=True)
    r = subprocess.run([sys.executable, str(ROOT / "onenote2md.py"),
                        "--out", str(tmp / "どこか"), str(here)],
                       capture_output=True, text=True, cwd=str(here), errors="replace")
    # **読み込みが済み、処理が先へ進んだことを確認する。** 空のフォルダを渡すため、
    # 読み込みが済んでいれば「.one がありません」が表示される。エラーの文字が
    # 無いことだけを確認すると、別の原因（パスの誤り・ファイルが無い）の失敗を検出できないため。
    check("別の場所から実行しても、同じフォルダの onestore.py を読める",
          "の下に .one がありません" in (r.stdout + r.stderr), (r.stdout + r.stderr)[-200:])
    # **onestore.py が同じフォルダに無い場合は、その旨を表示する。** ファイルが揃わないまま
    # 実行した利用者に `FileNotFoundError` のトレースバックを見せても、対処が分からないため。
    alone = tmp / "ひとりぼっち"
    alone.mkdir(exist_ok=True)
    shutil.copy(ROOT / "onenote2md.py", alone / "onenote2md.py")
    r = subprocess.run([sys.executable, str(alone / "onenote2md.py"),
                        "--out", str(tmp / "どこか2"), str(here)],
                       capture_output=True, text=True, errors="replace")
    both = r.stdout + r.stderr
    check("onestore.py が無ければ、その旨を表示する（トレースバックではなく）",
          "onestore.py がありません" in both and "Traceback" not in both, both[-200:])
    import io, contextlib
    # **本物の読み込みの処理を通す。** `sys.modules` に偽物を差し込むと、本体が
    # 同じフォルダのファイルを読み込む処理を試験しないため。その場合、
    # `ModuleNotFoundError` を試験で検出できない。
    ost = o2m.load_onestore()

    src = tmp / "書き出し"
    src.mkdir(exist_ok=True)
    (src / "議事録.one").write_bytes(b"\x00" * 8)     # 中身は偽物の pages が読む
    out = tmp / "fromfiles"
    keep = ost.pages
    try:
        # **同じ題のページを2つ用意する。** 上書きすると内容が失われるため、2つめの名前を変える。
        ost.pages = lambda d: [
            {"title": "9月の定例", "level": 1,
             "lines": [{"text": "決めたこと", "indent": 0},
                       {"text": "宿題", "indent": 1}]},
            {"title": "9月の定例", "level": 1, "lines": [{"text": "別の 1 つ", "indent": 0}]},
            {"title": "補足", "level": 2, "lines": [{"text": "サブページ", "indent": 0}]},
        ]
        args = _parse(["--out", str(out), str(src)])
        code = o2m.run(args, out)
        check("エラー無しなら 0 を返す", code == 0, code)
        got = sorted(str(q.relative_to(out)) for q in out.rglob("*.md"))
        check("セクション＝フォルダ、ページ＝.md",
              "書き出し/議事録/9月の定例.md" in got, got)
        check("同じ題は上書きせず、ずらす",
              "書き出し/議事録/9月の定例 (2).md" in got, got)
        # **サブページは、親ページの名前のフォルダに入れる。**
        check("サブページは親の下へ",
              "書き出し/議事録/9月の定例/補足.md" in got
              or "書き出し/議事録/9月の定例 (2)/補足.md" in got, got)
        body = (out / "書き出し" / "議事録" / "9月の定例.md").read_bytes()
        check("改行は LF", b"\r\n" not in body)
        text = body.decode("utf-8")
        check("前書きに題", 'title: "9月の定例"' in text, text[:120])
        check("本文が入る", "決めたこと" in text and "宿題" in text, text)
        # **何番目のセクションを処理中かを数字で表示する**（依頼 617）。デスクトップ版は
        # この行を読み取り、進み具合として表示するため。
        import logging as _lg, io as _io
        buf = _io.StringIO()
        h = _lg.StreamHandler(buf)
        o2m.log.addHandler(h)
        was = o2m.log.level
        o2m.log.setLevel(_lg.INFO)
        try:
            o2m.run(_parse(["--out", str(tmp / "fromfiles-progress"), str(src)]),
                    tmp / "fromfiles-progress")
        finally:
            o2m.log.removeHandler(h)
            o2m.log.setLevel(was)
        check("処理中のセクションが何番目かを数字で表示する", "[1/1]" in buf.getvalue(), buf.getvalue()[:200])
        # `--only` による絞り込みも効くことを確認する。
        out2 = tmp / "fromfiles2"
        code = o2m.run(_parse(["--out", str(out2), str(src), "--only", "そんな名前は無い"]), out2)
        check("--only で外れたら書かない", not list(out2.rglob("*.md")) if out2.exists() else True)
        # 読めないファイルがあっても処理を止めず、エラーとして数える。
        ost.pages = lambda d: (_ for _ in ()).throw(ValueError("壊れている"))
        out3 = tmp / "fromfiles3"
        # **例外で止まる場合も、結果を報告しない失敗として扱う**（依頼 569）。例外を受け止めて NG にする。
        try:
            code = o2m.run(_parse(["--out", str(out3), str(src)]), out3)
        except Exception as e:  # noqa
            code = f"落ちた: {type(e).__name__}"
        check("読めないファイルは、止まらずにエラーとして数える", code == 1, code)

        # **0 ページの場合は警告を出す。** 原因の多くは読めない形式（`638DE92F…`）である。
        # 理由を表示しないと、利用者は何をすればよいか分からないため。
        ost.pages = lambda d: []
        import uuid as _uu
        src4 = tmp / "読めない形式"
        src4.mkdir(exist_ok=True)
        (src4 / "議事録.one").write_bytes(
            b"\x00" * 48 + _uu.UUID("638de92f-a6d4-4bc1-9a36-b3fc2511a5b7").bytes_le)
        out4 = tmp / "fromfiles4"
        import logging
        buf = io.StringIO()
        h = logging.StreamHandler(buf)
        o2m.log.addHandler(h)
        was = o2m.log.level
        o2m.log.setLevel(logging.INFO)
        try:
            o2m.run(_parse(["--out", str(out4), str(src4)]), out4)
        finally:
            o2m.log.removeHandler(h)
            o2m.log.setLevel(was)
        said = buf.getvalue()
        check("1 ページも取り込めなければ、形式による理由を表示する",
              "1 ページも取れなかった" in said and "形式" in said, said[-300:])

        # **現在の版を選ぶ規則**は、偽物を使わずに直接試験する。`pages` を丸ごと
        # 差し替えた状態では、この規則が壊れても試験が検出しないため。
        check("いまの版は、最後の改訂",
              ost.current({1: ["古い"], 2: ["途中"], 3: ["いま"]}) == ["いま"],
              ost.current({1: ["古い"], 3: ["いま"]}))
        # 例外で止まる場合も、結果を報告しない失敗として扱う（依頼 569）。例外を受け止めて NG にする。
        try:
            empty = ost.current({})
        except Exception as e:  # noqa
            empty = f"落ちた: {type(e).__name__}"
        check("改訂が無ければ、空", empty == [], empty)
    finally:
        ost.pages = keep


def t_onestore_shape(tmp):
    print("`.one` の中身を Markdown に変換する")
    import importlib.util as iu
    spec = iu.spec_from_file_location("onestore", ROOT / "onestore.py")
    ost = iu.module_from_spec(spec)
    spec.loader.exec_module(ost)

    def md(**kw):
        got = {"text": kw.pop("text", "文字"), "indent": kw.pop("indent", 0),
               "style": kw.pop("style", ""), "bold": False, "italic": False,
               "strike": False, "list": None, "todo": False, "y": 0, "x": 0}
        got.update(kw)
        return ost.as_markdown(got)

    check("見出しは #", md(text="決めたこと", style="h1") == "# 決めたこと", md(style="h1"))
    check("深い見出しもレベルに合わせる", md(style="h3") == "### 文字", md(style="h3"))
    check("見出しはレベル 6 まで", md(style="h9") == "###### 文字", md(style="h9"))
    check("太字は **", md(bold=True) == "**文字**", md(bold=True))
    check("斜体は *", md(italic=True) == "*文字*", md(italic=True))
    check("取り消し線は ~~", md(strike=True) == "~~文字~~", md(strike=True))
    check("箇条書きは -", md(list="bullet") == "- 文字", md(list="bullet"))
    check("番号は 1.", md(list="number") == "1. 文字", md(list="number"))
    check("チェックはチェックボックス", md(todo=True) == "- [ ] 文字", md(todo=True))
    check("引用は >", md(style="cite") == "> 文字", md(style="cite"))
    check("コードはコードブロック", md(style="code") == "```\n文字\n```", md(style="code"))
    check("深さはインデント", md(indent=2, list="bullet") == "    - 文字", md(indent=2, list="bullet"))
    # **箇条書きのマークは外側に置く。** 太字の中に入れると `**- 文字**` になり、箇条書きとして読まれないため。
    check("箇条書きのマークは、太字の外",
          md(list="bullet", bold=True) == "- **文字**", md(list="bullet", bold=True))

    # **ページの先頭の日付と時刻は、本文に含めない。**
    for pid in (ost.P_IS_DATE, ost.P_IS_TIME, ost.P_IS_BOILER, ost.P_IS_TITLE):
        got = ost.line_of({ost.P_ASCII: b"Friday, November 22, 2019", pid: 1})
        check(f"0x{pid:04X} の行は本文に混ぜない", got is None, got)
    check("通常の行は残る",
          ost.line_of({ost.P_ASCII: b"a"}) is not None)
    check("空の行は除く", ost.line_of({ost.P_ASCII: b"   "}) is None)

    # **行は上から下へ、同じ高さなら左から右へ並べる。**
    import struct as st

    # **本物の `pages` の並べ方を確認する。** 試験の側で `sorted` を書いて確認しても、
    # 本体が同じ順に並べているかは確認できないため。
    keep_sp, keep_rp = ost.spaces, ost.read_props
    try:
        def four(v):
            return st.pack("<I", v)
        made = [{"oid": i, "jcid": ost.JC_TEXT, "stp": 0, "cb": 0} for i in range(3)]
        made.append({"oid": 3, "jcid": ost.JC_PAGE, "stp": 0, "cb": 0})
        props = {0: {ost.P_ASCII: b"shita", ost.P_Y: four(200), ost.P_X: four(0)},
                 1: {ost.P_ASCII: b"migi", ost.P_Y: four(100), ost.P_X: four(90)},
                 2: {ost.P_ASCII: b"hidari", ost.P_Y: four(100), ost.P_X: four(10)},
                 3: {}}
        ost.spaces = lambda d: [("os", {1: made})]
        ost.read_props = lambda d, o: props[o["oid"]]
        got = [l["text"] for l in ost.pages(b"")[0]["lines"]]
        check("並びは上から下・左から右", got == ["hidari", "migi", "shita"], got)
    finally:
        ost.spaces, ost.read_props = keep_sp, keep_rp


def t_style(tmp):
    print("装飾は、書式のオブジェクトが持つ")
    import importlib.util as iu
    spec = iu.spec_from_file_location("onestore", ROOT / "onestore.py")
    ost = iu.module_from_spec(spec)
    spec.loader.exec_module(ost)

    # **色の決まり**（MS-ONE の COLORREF）。最後のバイトが 0x00 の場合のみ色として扱う。
    check("自動（最後が 0xFF）は色を付けない", ost._color(b"\x00\x00\x00\xff") is None)
    check("最後が 0x00 なら、前の3 つが色", ost._color(b"\x76\x76\x76\x00") == "#767676")
    check("赤・緑・青の順", ost._color(b"\x12\x34\x56\x00") == "#123456")
    check("短すぎる・欄が無いときは色なし",
          ost._color(b"\x01\x02") is None and ost._color(None) is None)

    # **本物の `read_props` に、本物と同じ形のバイト列を渡す。**
    #
    # このあとの試験は `read_props` を偽物に差し替えるため、**参照の読み方は
    # そこでは試験されない**（依頼 595 と同じ理由）。そのため、property set を手で
    # 作成し、参照先が本当に各プロパティに割り当てられるかを確認する。
    import struct as st2
    oid = 0x0000ABCD
    props = st2.pack("<H", 2)                          # プロパティ二つ
    props += st2.pack("<I", (0x8 << 26) | ost.P_STYLE)  # 参照を1つ持つ
    props += st2.pack("<I", (0x3 << 26) | ost.P_BOLD)   # 1 バイトの値
    props += b"\x01"                                    # ↑ の中身
    head = st2.pack("<I", 1 | (1 << 31))                # 参照先 1 個・OSID 無し
    head += st2.pack("<I", oid)                        # ← 参照先の一覧（読み飛ばすと参照がずれる）
    raw = head + props
    got = ost.read_props(raw, {"oid": 0, "jcid": ost.JC_TEXT, "stp": 0, "cb": len(raw)})
    check("参照は、先頭の一覧から参照先を受け取る",
          got.get(ost.P_STYLE) == ("ref", oid), got)
    check("参照のあとの値も、ずれずに読める", got.get(ost.P_BOLD) == b"\x01", got)

    # **太字・斜体・取り消し線の属性は、本文ではなく書式のオブジェクトが持つ**（依頼 608）。
    # 本文だけを読むと、太字も斜体も取り消し線も Markdown に変換されないため。
    keep = ost.read_props
    try:
        text = {"oid": 1, "jcid": ost.JC_TEXT, "stp": 0, "cb": 0}
        style = {"oid": 7, "jcid": 0x004D, "stp": 0, "cb": 0}
        props = {
            1: {ost.P_ASCII: b"important", ost.P_STYLE: ("ref", 7)},
            7: {ost.P_BOLD: 1, ost.P_COLOR: b"\x12\x34\x56\x00"},
        }
        ost.read_props = lambda d, o: props[o["oid"]]
        look = ost.by_oid([text, style])
        st = ost.style_of(b"", look, props[1])
        check("本文から書式をたどれる", st.get(ost.P_BOLD) == 1, st)
        got = ost.line_of(props[1], st)
        check("太字として読み取る", got["bold"] is True, got)
        check("色が取れる", got["color"] == "#123456", got)
        md = ost.as_markdown(got)
        check("色はマークの外、文字はマークの中",
              md == '<span style="color:#123456">**important**</span>', md)

        # 参照先が無い場合や壊れている場合は、書式の無いテキストとして扱う。
        check("たどれなければ書式なし", ost.style_of(b"", look, {}) == {})
        check("参照先が無ければ書式なし",
              ost.style_of(b"", look, {ost.P_STYLE: ("ref", 999)}) == {})

        # **リンクはいちばん内側に置く。** 外側に置くと、太字などのマークがリンクの文字に含まれるため。
        props[7] = {ost.P_BOLD: 1, ost.P_LINK_URL: "https://x/a".encode("utf-16-le")}
        got = ost.line_of(props[1], ost.style_of(b"", look, props[1]))
        check("リンクの行き先が取れる", got["link"] == "https://x/a", got)
        check("リンクはマークの中", ost.as_markdown(got) == "**[important](https://x/a)**",
              ost.as_markdown(got))

        # 見出しはマークを重ねないが、色とリンクは残す。
        props[7] = {ost.P_COLOR: b"\x12\x34\x56\x00"}
        h = ost.line_of(props[1], ost.style_of(b"", look, props[1]))
        h["style"] = "h2"
        check("見出しにも色は付く",
              ost.as_markdown(h) == '## <span style="color:#123456">important</span>',
              ost.as_markdown(h))
    finally:
        ost.read_props = keep


def t_pictures(tmp):
    print("画像は、参照先から取り出す")
    import importlib.util as iu, struct as st
    spec = iu.spec_from_file_location("onestore", ROOT / "onestore.py")
    ost = iu.module_from_spec(spec)
    spec.loader.exec_module(ost)

    PNG = b"\x89PNG\r\n\x1a\n" + "ちいさな絵".encode() + b"\x00" * 8
    JPG = b"\xff\xd8\xff\xe0" + b"jfif" + b"\x00" * 12

    check("先頭のバイト列から種類が分かる（png）", ost.kind_of(PNG) == "png")
    check("先頭のバイト列から種類が分かる（jpg）", ost.kind_of(JPG) == "jpg")
    check("画像でなければ None", ost.kind_of(b"<?xml version=") is None)
    check("空でも失敗しない", ost.kind_of(b"") is None and ost.kind_of(None) is None)
    # RIFF は 8 バイト目より後ろまで読まないと、WebP かどうか判定できない。
    check("RIFF だけでは webp と判定しない", ost.kind_of(b"RIFF" + b"\x00" * 8) is None)
    check("WEBP まで読んで webp と判定する", ost.kind_of(b"RIFF" + b"\x00" * 4 + b"WEBP") == "webp")

    # **画像は参照先から取り出す。** 画像オブジェクト自身のバイト列は property set であり、
    # そのまま .png として保存すると、画像として開けないため。
    keep = ost.read_props
    try:
        img = {"oid": 1, "jcid": ost.JC_IMAGE, "stp": 0, "cb": 0}
        blob = {"oid": 9, "jcid": 0x0000, "stp": 0, "cb": len(PNG)}
        props = {1: {ost.P_PICTURE: ("ref", 9),
                     ost.P_IMG_NAME: "猫.png".encode("utf-16-le")},
                 9: {}}
        ost.read_props = lambda d, o: props[o["oid"]]
        got = ost.pictures(PNG, [img, blob])
        check("参照先の中身を取る", len(got) == 1 and got[0]["bytes"] == PNG, got)
        check("種類も返す", got and got[0]["kind"] == "png", got)
        check("名前も取る", got and got[0]["name"] == "猫.png", got)

        # **参照先が無ければ、画像を出力しない。**
        props[1] = {ost.P_PICTURE: ("ref", 999)}
        check("参照先が無ければ出さない", ost.pictures(PNG, [img, blob]) == [])
        # **参照を持たないオブジェクトは、画像として扱わない。**
        props[1] = {ost.P_IMG_NAME: "猫.png".encode("utf-16-le")}
        check("参照が無ければ出さない", ost.pictures(PNG, [img, blob]) == [])

        # **`FileDataStoreObject` の先頭の 36 バイト（ヘッダー）を除く。**
        head = b"\x01" * 16 + st.pack("<Q", len(PNG)) + b"\x00" * 4 + b"\x00" * 8
        wrapped = head + PNG + b"\x00" * 4
        blob2 = {"oid": 9, "jcid": 0x0000, "stp": 0, "cb": len(wrapped)}
        props[1] = {ost.P_PICTURE: ("ref", 9)}
        got = ost.pictures(wrapped, [img, blob2])
        check("ヘッダーが付いていても、画像だけを取り出す",
              len(got) == 1 and got[0]["bytes"] == PNG, got and got[0]["bytes"][:12])

        # **先頭が既に画像の形式であれば、ヘッダーを除く処理をしない。**
        #
        # 16〜24 バイト目が偶然に長さと同じ形の数になっていると、ヘッダーが
        # 付いていると誤って判定し、**画像の途中から切り出す**ため。
        # 先頭のバイト列が示す形式を優先する。
        inner = b"\x89PNG\r\n\x1a\n" + "なかみ".encode()
        tricky = (b"\x89PNG\r\n\x1a\n" + b"\x00" * 8
                  + st.pack("<Q", len(inner)) + b"\x00" * 12 + inner)
        blob3 = {"oid": 9, "jcid": 0x0000, "stp": 0, "cb": len(tricky)}
        props[1] = {ost.P_PICTURE: ("ref", 9)}
        got = ost.pictures(tricky, [img, blob3])
        check("先頭が画像なら、そのまま出力する",
              len(got) == 1 and got[0]["bytes"] == tricky, got and got[0]["bytes"][:12])

        # 埋め込みファイル（`EmbeddedFileContainer`）も、同じ方法で取り出す。
        props[1] = {ost.P_FILE_BLOB: ("ref", 9), ost.P_FILE_NAME: "図.png".encode("utf-16-le")}
        got = ost.pictures(wrapped, [img, blob2])
        check("埋め込みファイルも同じ方法で取り出す", len(got) == 1 and got[0]["name"] == "図.png", got)
    finally:
        ost.read_props = keep


def t_table_refs(tmp):
    print("表は、参照先をたどって組み立てる")
    import importlib.util as iu
    spec = iu.spec_from_file_location("onestore", ROOT / "onestore.py")
    ost = iu.module_from_spec(spec)
    spec.loader.exec_module(ost)
    keep = ost.read_props
    try:
        objs, props = [], {}

        def add(jc, *, kids=None, text=None):
            o = {"oid": len(objs) + 1, "jcid": jc, "stp": 0, "cb": 0}
            objs.append(o)
            pr = {}
            if kids is not None:
                pr[ost.P_KIDS] = ("refs", list(kids))
            if text is not None:
                if text.isascii():
                    pr[ost.P_ASCII] = text.encode("latin-1")
                else:
                    pr[ost.P_UNICODE] = text.encode("utf-16-le")
            props[o["oid"]] = pr
            return o["oid"]

        # **セルの中は、セル → アウトライン要素 → 本文 の順にたどる。**
        t11 = add(ost.JC_TEXT, text="name")
        t12 = add(ost.JC_TEXT, text="value")
        t21 = add(ost.JC_TEXT, text="apple")
        t22 = add(ost.JC_TEXT, text="120")
        o11 = add(ost.JC_OE, kids=[t11]); o12 = add(ost.JC_OE, kids=[t12])
        o21 = add(ost.JC_OE, kids=[t21]); o22 = add(ost.JC_OE, kids=[t22])
        c11 = add(ost.JC_CELL, kids=[o11]); c12 = add(ost.JC_CELL, kids=[o12])
        c21 = add(ost.JC_CELL, kids=[o21]); c22 = add(ost.JC_CELL, kids=[o22])
        r1 = add(ost.JC_ROW, kids=[c11, c12])
        r2 = add(ost.JC_ROW, kids=[c21, c22])
        add(ost.JC_TABLE, kids=[r1, r2])
        そと = add(ost.JC_TEXT, text="そとの文字")

        ost.read_props = lambda d, o: props[o["oid"]]
        got = ost.tables(b"", objs)
        check("参照先をたどって表を組み立てる", got and got[0]["rows"] == [["name", "value"], ["apple", "120"]],
              got)

        # **オブジェクトの並び順を入れ替えても、同じ表になることを確認する。**
        # 本物の .one は、改訂をまたぐとオブジェクトの並び順が入れ替わるため。
        shuffled = list(reversed(objs))
        check("並びが入れ替わっても、同じ表",
              ost.tables(b"", shuffled) and
              ost.tables(b"", shuffled)[0]["rows"] == [["name", "value"], ["apple", "120"]],
              ost.tables(b"", shuffled))

        # 表の中の文字は、本文に重ねて出力しない（参照先をたどって数える）。
        inside = ost.table_texts(b"", objs)
        check("表の中の文字を数える", len(inside) >= 4, len(inside))
        check("表の外の文字は数えない",
              id(objs[[o["oid"] for o in objs].index(そと)]) not in inside)

        # **表の中の文字を本文に重ねて出力しない。** `_content` を通して、表の外の文字だけが残ることを確認する。
        keep_sp = ost.spaces
        try:
            ost.spaces = lambda d: [("os", {1: list(objs) + [
                {"oid": 999, "jcid": ost.JC_PAGE, "stp": 0, "cb": 0}]})]
            props[999] = {}
            pg = ost.pages(b"")[0]
            body = [l["text"] for l in pg["lines"]]
            check("表の中の文字は、本文に二度出さない", body == ["そとの文字"], body)
            check("表はちゃんと組める", pg["tables"] and
                  pg["tables"][0]["rows"] == [["name", "value"], ["apple", "120"]], pg["tables"])
        finally:
            ost.spaces = keep_sp

        # **行でないオブジェクトを行として数えない。** 表の下にアウトラインが
        # 入っていることがあり、それを行に含めるとセルがずれるため。
        # 試験では**セルを含む行以外のオブジェクト**を入れる。中身が空のオブジェクトでは、
        # 行として数えても結果が変わらず、検査が誤りを検出しないため。
        tx = add(ost.JC_TEXT, text="まぎれ")
        oe = add(ost.JC_OE, kids=[tx])
        cx = add(ost.JC_CELL, kids=[oe])
        まぎれ = add(ost.JC_OE, kids=[cx])
        tbl = next(o for o in objs if o["jcid"] == ost.JC_TABLE)
        props[tbl["oid"]] = {ost.P_KIDS: ("refs", [r1, まぎれ, r2])}
        got2 = ost.tables(b"", objs)
        check("行でないものは行にしない",
              got2 and got2[0]["rows"] == [["name", "value"], ["apple", "120"]], got2)
    finally:
        ost.read_props = keep


def t_tables(tmp):
    print("表")
    import importlib.util as iu
    spec = iu.spec_from_file_location("onestore", ROOT / "onestore.py")
    ost = iu.module_from_spec(spec)
    spec.loader.exec_module(ost)
    keep = ost.read_props
    try:
        objs, props = [], {}

        def add(jc, text=None):
            o = {"oid": len(objs), "jcid": jc, "stp": 0, "cb": 0}
            objs.append(o)
            if text is None:
                props[o["oid"]] = {}
            elif text.isascii():
                props[o["oid"]] = {ost.P_ASCII: text.encode("latin-1")}
            else:
                props[o["oid"]] = {ost.P_UNICODE: text.encode("utf-16-le")}

        add(ost.JC_TABLE)
        add(ost.JC_ROW); add(ost.JC_CELL); add(ost.JC_TEXT, "name")
        add(ost.JC_CELL); add(ost.JC_TEXT, "value")
        add(ost.JC_ROW); add(ost.JC_CELL); add(ost.JC_TEXT, "apple")
        add(ost.JC_CELL); add(ost.JC_TEXT, "120")
        ost.read_props = lambda d, o: props[o["oid"]]
        got = ost.tables(b"", objs)
        check("表・行・セルをたどる", got and got[0]["rows"] == [["name", "value"], ["apple", "120"]],
              got)
        md = ost.table_markdown(got[0])
        check("Markdown の表になる", md[1] == "| --- | --- |" and "| apple | 120 |" in md, md)
        # **1行目を見出しにすると、そのデータが1行分失われる**（依頼 578 と同じ理由）。
        # 「1行目が残っている」ことの確認だけでは足りない。見出しに使っても残って
        # 見えるため、**見出しの行が空であること**と**行の数**の両方を確認する。
        check("見出しの行は空で置く（データを一行も減らさない）",
              md[0].replace("|", "").strip() == ""
              and len(md) == len(got[0]["rows"]) + 2
              and "| name | value |" in md[2:], md)

        # **行ごとのセルの数を揃える。** セルの数が行ごとに違う表は、画面の上で崩れるため。
        # OneNote ではセルを結合できるので、セルの数が揃っていない表はよくある。
        objs.clear(); props.clear()
        add(ost.JC_TABLE)
        add(ost.JC_ROW); add(ost.JC_CELL); add(ost.JC_TEXT, "a")
        add(ost.JC_CELL); add(ost.JC_TEXT, "b")
        add(ost.JC_ROW); add(ost.JC_CELL); add(ost.JC_TEXT, "c")
        md = ost.table_markdown(ost.tables(b"", objs)[0])
        check("セルの数を、行ごとに揃える",
              len({r.count("|") for r in md}) == 1 and "| c |  |" in md, md)

        # セルの中が複数行の場合は、空白でつなぐ（Markdown の表のセルには改行を入れられないため）。
        objs.clear(); props.clear()
        add(ost.JC_TABLE); add(ost.JC_ROW); add(ost.JC_CELL)
        add(ost.JC_TEXT, "one"); add(ost.JC_TEXT, "two")
        got = ost.tables(b"", objs)
        check("セルの中の改行は、空白で繋ぐ", got[0]["rows"] == [["one two"]], got)

        # **表の中の文字は、本文に重ねて出力しない。**
        objs.clear(); props.clear()
        add(ost.JC_PAGE)
        add(ost.JC_TEXT, "そとの文字")
        add(ost.JC_TABLE); add(ost.JC_ROW); add(ost.JC_CELL); add(ost.JC_TEXT, "なかの文字")
        keep_sp = ost.spaces
        try:
            ost.spaces = lambda d: [("os", {1: list(objs)})]
            pg = ost.pages(b"")[0]
            body = [l["text"] for l in pg["lines"]]
            check("表の中の文字は、本文に二度出さない",
                  body == ["そとの文字"] and pg["tables"][0]["rows"] == [["なかの文字"]],
                  (body, pg["tables"]))
        finally:
            ost.spaces = keep_sp
    finally:
        ost.read_props = keep


def t_empty_space(tmp):
    print("中身のない空間")
    import importlib.util as iu
    spec = iu.spec_from_file_location("onestore", ROOT / "onestore.py")
    ost = iu.module_from_spec(spec)
    spec.loader.exec_module(ost)
    keep_sp, keep_rp = ost.spaces, ost.read_props
    try:
        # **セクション自身の空間**（題は持つが `Page` が無い）と、
        # **本物のページ**（`Page` がある）を並べる。
        sec = [{"oid": 0, "jcid": ost.JC_PAGEMETA, "stp": 0, "cb": 0}]
        page = [{"oid": 1, "jcid": ost.JC_PAGE, "stp": 0, "cb": 0},
                {"oid": 2, "jcid": ost.JC_PAGEMETA, "stp": 0, "cb": 0}]
        titles = {0: "セクションの名前", 2: "ほんとうのページ"}
        ost.spaces = lambda d: [("a", {1: sec}), ("b", {1: page})]
        ost.read_props = lambda d, o: ({ost.P_TITLE: titles[o["oid"]].encode("utf-16-le")}
                                       if o["oid"] in titles else {})
        got = ost.pages(b"")
        check("Page の無い空間は、ページにしない（空のノートを作らない）",
              [g["title"] for g in got] == ["ほんとうのページ"], got)
    finally:
        ost.spaces, ost.read_props = keep_sp, keep_rp

def t_revisions(tmp):
    print("改訂を重ねる")
    import importlib.util as iu
    spec = iu.spec_from_file_location("onestore", ROOT / "onestore.py")
    ost = iu.module_from_spec(spec)
    spec.loader.exec_module(ost)

    def obj(oid, jc):
        return {"oid": oid, "jcid": jc, "stp": 0, "cb": 0}

    # **改訂は OID ごとに重ねる。** 同じオブジェクトの新しい版は、古い版の位置に入る。
    # 並び順は変えない。文書の上の並び順が崩れると、本文の順が入れ替わって出力されるため。
    old_t = obj(7, ost.JC_TEXT)
    new_t = obj(7, ost.JC_TEXT)
    got = ost.merged({1: [obj(1, ost.JC_PAGE), old_t], 2: [new_t]})
    check("同じ OID は新しいほうを採る", got[1] is new_t, got)
    check("古い版の位置のまま", [o["oid"] for o in got] == [1, 7], got)
    check("改訂が無ければ、空", ost.merged({}) == [], ost.merged({}))

    keep_sp, keep_rp = ost.spaces, ost.read_props
    try:
        # **最後の改訂は、変更した箇所しか持っていないことがある。**
        # `Page` のオブジェクトも本文も前の改訂にだけある場合、最後の改訂だけを読むと
        # **ページが丸ごと取り込まれない**ため。
        first = [obj(1, ost.JC_PAGE), obj(2, ost.JC_PAGEMETA), obj(3, ost.JC_TEXT)]
        later = [obj(4, ost.JC_PAGEMETA)]
        body = {3: "本文だ"}
        titles = {2: "むかしの題", 4: "いまの題"}

        def props(d, o):
            if o["oid"] in titles:
                return {ost.P_TITLE: titles[o["oid"]].encode("utf-16-le")}
            if o["oid"] in body:
                return {ost.P_UNICODE: body[o["oid"]].encode("utf-16-le")}
            return {}

        ost.spaces = lambda d: [("a", {1: first, 2: later})]
        ost.read_props = props
        got = ost.pages(b"")
        check("最後の改訂に Page が無くても、取りこぼさない", len(got) == 1, got)
        if got:
            check("前の改訂の本文を取得する",
                  [l["text"] for l in got[0]["lines"]] == ["本文だ"], got[0]["lines"])
            check("題はいちばん新しいものを採る", got[0]["title"] == "いまの題", got[0])

        # **同じ位置の同じ文字は1つにまとめる。** 改訂を重ねて読み取ると、同じ行が2つ並ぶことがあるため。
        ost.spaces = lambda d: [("a", {1: [obj(1, ost.JC_PAGE), obj(3, ost.JC_TEXT),
                                           obj(5, ost.JC_TEXT)]})]
        ost.read_props = lambda d, o: ({ost.P_UNICODE: "おなじ".encode("utf-16-le")}
                                       if o["jcid"] == ost.JC_TEXT else {})
        got = ost.pages(b"")
        check("同じ場所の同じ文字は一つにまとめる",
              got and [l["text"] for l in got[0]["lines"]] == ["おなじ"], got)

        # **本文も題も無い空間は、ノートにしない。**
        ost.spaces = lambda d: [("a", {1: [obj(1, ost.JC_PAGE)]})]
        ost.read_props = lambda d, o: {}
        check("題も本文も無ければ、ノートを作らない", ost.pages(b"") == [], ost.pages(b""))
    finally:
        ost.spaces, ost.read_props = keep_sp, keep_rp


def _cab(entries, *, utf8_flag=False, encoding="utf-8", compress=False, block=32768):
    """**本物と同じ形式の CAB を作成する。**（無圧縮 / MSZIP）

    `entries` は `[(CAB の中のパス, 中身)]`。試験用の CAB の形式が本物と違うと、
    本体の読み方に誤りがあっても、試験が同じ誤りを含むため検出できない（依頼 617）。
    そのため、実際の CAB と同じ並びで作成し、ヘッダーの読み方の誤りが NG になるようにする。
    """
    import struct as st
    import zlib

    blob = b"".join(body for _, body in entries)
    blocks, hist = [], b""
    for k in range(0, max(len(blob), 1), block):
        chunk = blob[k:k + block]
        if compress:
            co = (zlib.compressobj(9, zlib.DEFLATED, -15, zdict=hist) if hist
                  else zlib.compressobj(9, zlib.DEFLATED, -15))
            data = b"CK" + co.compress(chunk) + co.flush()
        else:
            data = chunk
        blocks.append((data, len(chunk)))
        hist = (hist + chunk)[-32768:]

    files, at = b"", 0
    for name, body in entries:
        attribs = 0x20 | (0x80 if utf8_flag else 0)
        raw = name.replace("/", chr(92)).encode(encoding)
        files += st.pack("<IIHHHH", len(body), at, 0, 0, 0, attribs) + raw + b"\0"
        at += len(body)

    coff_files = 36 + 8
    data_off = coff_files + len(files)
    folder = st.pack("<IHH", data_off, len(blocks), 1 if compress else 0)
    data = b"".join(st.pack("<IHH", 0, len(d), cbu) + d for d, cbu in blocks)
    total = data_off + len(data)
    head = st.pack("<4sIIIIIBBHHHHH", b"MSCF", 0, total, 0, coff_files, 0, 3, 1,
                   1, len(entries), 0, 0, 0)
    assert len(head) == 36, len(head)
    return head + folder + files + data


def t_cab(tmp):
    print("CAB を自前で展開する")
    want = [("400_打合せ/水曜日打合せ.one", b"A" * 111),
            ("400_打合せ/金曜日打合せ.one", b"B" * 222),
            ("表紙.onetoc2", b"C" * 333)]
    names = [n for n, _ in want]

    at = tmp / "t.onepkg"
    # **名前の文字コードは3とおり試す。** OneNote が作る CAB は「UTF-8 なのに、UTF-8 の
    # フラグが立っていない」形式である。この形式を誤って読むと、数字は正しく表示され、
    # 漢字だけが文字化けする。
    for label, kw in (("UTF-8 のフラグつき", dict(utf8_flag=True, encoding="utf-8")),
                      ("フラグなしの UTF-8（OneNote の形式）", dict(encoding="utf-8")),
                      ("フラグなしの cp932", dict(encoding="cp932"))):
        at.write_bytes(_cab(want, **kw))
        got = o2m.cab_names(at)
        check(f"目録の名前を読む（{label}）", [n for n, _ in got] == names, got)
        check(f"大きさも読む（{label}）",
              [cb for _, cb in got] == [len(b) for _, b in want], got)

    # **ファイルの数は 28 バイト目にある。** 26 バイト目（フォルダの数）を読むと、
    # 目録が途中で切れ、一部のセクションしか取り込まれないため。
    at.write_bytes(_cab(want))
    check("フォルダの数ではなくファイルの数を読む", len(o2m.cab_names(at)) == 3,
          o2m.cab_names(at))

    # **展開した結果の中身・名前・階層が一致するかを確認する。**
    for label, comp in (("無圧縮", False), ("MSZIP", True)):
        at.write_bytes(_cab(want, compress=comp))
        into = tmp / f"opened-{label}"
        entries, why = o2m.unpack_onepkg(at, into)
        check(f"開ける（{label}）", entries is not None, why)
        if entries is None:
            continue
        check(f"目録のパスのまま出す（{label}）", [n for n, _ in entries] == names, entries)
        for (name, q), (_n, body) in zip(entries, want):
            check(f"中身が合う（{label}・{name}）", q.read_bytes() == body,
                  f"{len(q.read_bytes())} ≠ {len(body)}")
        # **セクショングループはフォルダのまま残す**（依頼 597）。フォルダが無くなると
        # 複数の階層が1つの階層にまとまり、取り込まれていないように見えるため。
        check(f"セクショングループはフォルダのまま（{label}）",
              (into / "400_打合せ" / "水曜日打合せ.one").is_file(),
              sorted(str(q.relative_to(into)) for q in into.rglob("*")))

    # **MSZIP は、前のブロックを辞書として使う。** 1つのブロックに収まるデータでは、
    # その処理が一度も実行されないため、32KB を超えるデータで確認する。
    big = [("長い/中身.one", bytes(range(256)) * 400)]     # 102,400 バイト
    at.write_bytes(_cab(big, compress=True, block=32768))
    entries, why = o2m.unpack_onepkg(at, tmp / "opened-big")
    check("ブロックをまたいでも中身が一致する（MSZIP）",
          entries is not None and entries[0][1].read_bytes() == big[0][1], why)

    # **CAB の中のパスを、そのまま使わない。** `..` を含む CAB をそのまま展開すると、
    # 出力先のフォルダの外にファイルを書き込めてしまうため。
    evil = [("../../逃げる.one", b"X" * 9)]
    at.write_bytes(_cab(evil))
    into = tmp / "opened-evil"
    entries, _why = o2m.unpack_onepkg(at, into)
    check("出力先の外に書かない（.. は除く）",
          entries and entries[0][1] == into / "逃げる.one", entries)

    # **セクションのパスは、目録から組み立てる。**
    at.write_bytes(_cab(want))
    entries, _ = o2m.unpack_onepkg(at, tmp / "opened-sec")
    secs = o2m.opened_sections(tmp / "みそそ.onepkg", entries)
    check(".one だけを取り出す（目次は取り込まない）", len(secs) == 2, secs)
    check("ノートブック・グループ・セクションに分かれる",
          [(b, g, n) for b, g, _q, n in secs]
          == [("みそそ", ["400_打合せ"], "水曜日打合せ"),
              ("みそそ", ["400_打合せ"], "金曜日打合せ")], secs)

    # **CAB でなければ、CAB として読まない。**
    at.write_bytes(b"PK\x03\x04" + b"\x00" * 60)
    check("CAB でなければ、空を返す", o2m.cab_names(at) == [], o2m.cab_names(at))
    got, why = o2m.unpack_onepkg(at, tmp / "opened-not")
    # **理由はそのまま返す。** 「目録が空」と言い換えると、ヘッダーを確認せずに中身を
    # 読み、偶然に空だった場合と区別できないため。
    check("CAB でなければ、理由を返す", got is None and why == "CAB ではない", why)


def t_ui(tmp):
    print("取り込むファイルを選ぶ小さいウィンドウ")
    import importlib.util as iu, subprocess
    spec = iu.spec_from_file_location("onenote_ui", ROOT / "onenote_ui.py")
    ui = iu.module_from_spec(spec)
    spec.loader.exec_module(ui)

    # **実行するコマンドは、Tk を使わない関数で組み立てる。** Tk の中で組み立てると、
    # Tk がある環境でしか確認できず、ボタンを押下したときに実行される内容を試験できないため。
    cmd = ui.command("C:\\out\\mesoso.onepkg", "C:\\Users\\t\\Documents\\OneNote")
    check("実行するのは、現在動いている Python", cmd[0] == sys.executable, cmd)
    check("呼び出すのは同じフォルダの onenote2md.py", cmd[1].endswith("onenote2md.py"), cmd)
    check("出力先と取り込むものを渡す",
          cmd[2:] == ["--out", "C:\\Users\\t\\Documents\\OneNote", "C:\\out\\mesoso.onepkg"], cmd)

    # **出力先は、amber の初期設定の保存フォルダの下に作らない**（本人の決定）。
    out = ui._guess_out()
    check("出力先の候補は、ドキュメントの下の OneNote", out.name == "OneNote", str(out))
    check("amber のフォルダの下には作らない", "amber" not in str(out).lower(), str(out))

    # **Tk が無い環境では、何もせずに終わるのではなく、代わりに実行するコマンドを表示する。**
    src = (ROOT / "onenote_ui.py").read_text(encoding="utf-8")
    hidden = tmp / "tk無し"
    hidden.mkdir(exist_ok=True)
    (hidden / "onenote_ui.py").write_text(src, encoding="utf-8")
    (hidden / "tkinter.py").write_text("raise ImportError('tk なし')\n", encoding="utf-8")
    r = subprocess.run(
        [sys.executable, "-c",
         "import sys; sys.path.insert(0, '.'); import onenote_ui;"
         "sys.exit(onenote_ui.ask_and_run(type('A', (), {'files': '', 'out': ''})()))"],
        cwd=str(hidden), capture_output=True, text=True, errors="replace")
    both = r.stdout + r.stderr
    check("Tk が無ければ、代わりのコマンドを表示して 1 を返す",
          r.returncode == 1 and "onenote2md.py --out" in both, both[-200:])

    # **進み具合を測らずに動き続けるだけのプログレスバーは置かない**（依頼 617）。
    # 実際の進み具合を表さないため、処理が止まっているように見えるため。
    check("動き続けるだけのプログレスバーを置かない", "Progressbar" not in src, "")
    check("本体が出力する [n/m] を読み取り、上の1行に表示する",
          "(\\d+)/(\\d+)" in src and "変換しています" in src, "")

    # **バッチファイルは、ダブルクリックで起動しても、ファイルをドロップしても動く。**
    bat = (ROOT / "onenote2md.bat").read_text(encoding="utf-8", errors="replace")
    check("Python が無ければ、インストール方法を表示して止まる",
          "Python が見つかりません" in bat and "exit /b 1" in bat, "")
    check("ダブルクリックで起動したらウィンドウを表示する", 'if "%~1"=="" (' in bat, "")
    check("ファイルをドロップしたら、そのまま取り込む", "--out" in bat and "shift" in bat, "")
    # **日本語版 Windows の初期設定の文字コードは cp932 である。** UTF-8 に切り替えないと、画面の文字が文字化けするため。
    check("先に chcp 65001 を実行する", "chcp 65001" in bat, "")
    check("初期設定の出力先は、amber のフォルダの下ではない",
          "Documents\\OneNote" in bat and "Documents\\amber" not in bat, "")


def main():
    tmp = Path(tempfile.mkdtemp(prefix="onenote-test-"))
    try:
        for fn in (t_names, t_select, t_cp932, t_offline, t_log, t_lock, t_cab, t_peek, t_from_files, t_ui,
                   t_onestore_shape, t_style, t_pictures, t_table_refs, t_tables, t_empty_space, t_revisions):
            fn(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print()
    if FAILED:
        print(f"NG {len(FAILED)} 件: " + " / ".join(FAILED))
        return 1
    print("すべて通りました。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
