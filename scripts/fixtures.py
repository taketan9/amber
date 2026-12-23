#!/usr/bin/env python3
"""総ざらいの試験用フォルダに、試験用のノートと画像を作成する。CRLF・BOM 付き・Shift_JIS のノートは、
画面を通して保存したあとも、読み込んだときの形式が残るかの確認に使う（依頼 429）。"""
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

# 大きいノート（約 1 万 2 千行）を作成する。
# 画面の再描画と保存が遅くならないかを、総ざらいが毎回確認する（依頼 431）。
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

# マージの試験用のノートを作成する（依頼 433）。総ざらいが画面で編集している最中に外から更新し、
# どちらの変更も失われないかを確認する。
(at / "混ぜる.md").write_text(
    "---\ntitle: 混ぜる\ncreated: 2026-09-05\n---\n\n# 混ぜる\n\n"
    "はじめの行。\n\nおわりの行。\n", encoding="utf-8")
print("マージの試験用のノートを作成しました")

# 本文から参照する画像と、どこからも参照しない画像を1つずつ作成する（依頼 449）。
# 使われていない画像を数える処理が、参照されている画像を数えないかの確認に使う。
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

# 1回だけの予定・繰り返しの予定・作成日のあるノートを作成する（依頼 453）。
# カレンダーの月の表に、3種類とも表示されるかの確認に使う。
(at / "面談.md").write_text(
    "---\ntitle: 面談\ncreated: 2026-09-09\nremind: 2026-09-09 14:00\n---\n\n"
    "# 面談\n\n会議室 A。\n", encoding="utf-8")
(at / "週報.md").write_text(
    "---\ntitle: 週報\ncreated: 2026-08-01\nrepeat: weekly wed 09:00\n---\n\n"
    "# 週報\n", encoding="utf-8")
print("カレンダーに表示されるノートを 2 つ作成しました")
