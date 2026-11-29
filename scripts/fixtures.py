#!/usr/bin/env python3
"""総ざらいの試験用フォルダに、**他のアプリで作られた形式のノート**を作成する。

core は、読み込んだときの文字コード・BOM・改行のまま保存する。総ざらいは、
**デスクトップ版と iPhone 版の画面を通して保存した場合も**同じ形式で残るかを
確認する（依頼 429）。そのため、Windows で作られたノート（CRLF）、BOM 付きの
ノート、古い日本語の文字コード（Shift_JIS）のノートを作成する。
"""
import pathlib
import sys

at = pathlib.Path(sys.argv[1])
body = (
    "---\ntitle: {t}\ncreated: 2026-09-03\n---\n\n"
    "# {t}\n\n本文です。\n\n- 一つめ\n- 二つめ\n"
)

# Windows で作られたノート（CRLF）
(at / "改行CRLF.md").write_bytes(
    body.format(t="改行CRLF").replace("\n", "\r\n").encode("utf-8"))

# BOM 付きのノート（古いメモ帳や Excel が BOM を付けて保存する）
(at / "BOM付き.md").write_bytes(
    b"\xef\xbb\xbf" + body.format(t="BOM付き").encode("utf-8"))

# 古い日本語の文字コードのノート（Shift_JIS・CRLF）
(at / "日本語SJIS.md").write_bytes(
    body.format(t="日本語SJIS").replace("\n", "\r\n").encode("shift_jis"))

print("他のアプリで作られた形式のノートを 3 つ作成しました")

# **大きいノート**を作成する。約1万行のノートで、画面の再描画と保存が
# 遅くならないかを総ざらいが確認する（依頼 431）。速度は一度測るだけでは、
# あとで遅くなった場合に気づけないため。
rows = []
for i in range(1, 2001):
    rows.append("## 見出し %d" % i)
    rows.append("")
    rows.append("段落 %d です。**太字**と[リンク](https://example.com/%d)。" % (i, i))
    rows.append("")
    rows.append("- 項目 %d" % i)
    rows.append("")
(at / "大きいノート.md").write_text(
    "---\ntitle: 大きいノート\ncreated: 2026-09-04\n---\n\n# 大きいノート\n\n"
    + "\n".join(rows) + "\n", encoding="utf-8")
print("約 1 万行のノートを作成しました")

# **マージの試験用のノート**を作成する。同じノートを2か所から更新した場合に、
# どちらの変更も失われないかを確認する（依頼 433）。総ざらいは、画面で
# 編集している最中に、このファイルを外から更新する。
(at / "混ぜる.md").write_text(
    "---\ntitle: 混ぜる\ncreated: 2026-09-05\n---\n\n# 混ぜる\n\n"
    "はじめの行。\n\nおわりの行。\n", encoding="utf-8")
print("マージの試験用のノートを作成しました")

# **使われていない画像**を作成する（依頼 449）。1つは本文から参照し、1つは
# どこからも参照しない。使われていない画像を数える処理が、参照されている
# 画像を誤って数えないかを確認するため。
import zlib as _z, struct as _s
def _png(path, w, h, rgb):
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    def chunk(t, d):
        c = t + d
        return _s.pack(">I", len(d)) + c + _s.pack(">I", _z.crc32(c) & 0xffffffff)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", _s.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", _z.compress(raw))
        + chunk(b"IEND", b""))

pics = at / "attachments"
pics.mkdir(exist_ok=True)
_png(pics / "絵のノート-1788000001.png", 60, 40, (240, 165, 43))
_png(pics / "絵のノート-1788000002.png", 40, 40, (90, 140, 200))
(at / "絵のノート.md").write_text(
    "---\ntitle: 絵のノート\ncreated: 2026-09-09\n---\n\n# 絵のノート\n\n"
    "![](attachments/絵のノート-1788000001.png)\n", encoding="utf-8")
print("使われている画像と、使われていない画像を作成しました")

# **カレンダーに表示されるノート**を作成する（依頼 453）。1回だけの予定、
# 繰り返しの予定、その日に作成したノートの3種類が、月の表に表示されるかを確認するため。
(at / "面談.md").write_text(
    "---\ntitle: 面談\ncreated: 2026-09-09\nremind: 2026-09-09 14:00\n---\n\n"
    "# 面談\n\n会議室 A。\n", encoding="utf-8")
(at / "週報.md").write_text(
    "---\ntitle: 週報\ncreated: 2026-08-01\nrepeat: weekly wed 09:00\n---\n\n"
    "# 週報\n", encoding="utf-8")
print("カレンダーに表示されるノートを 2 つ作成しました")
