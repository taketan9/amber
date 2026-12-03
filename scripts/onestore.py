#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""MS-ONESTORE 形式の `.one` を読み、ファイルの構造とプロパティの集合を取り出す。

**このファイルは、OneNote がエクスポートした `.one` を直接読む。** COM を使わずに変換するためである。
会社の端末では、登録も実体も正常なのに OneNote の COM の呼び出しが失敗し、
amber の側では直せなかった（依頼 589）。

**読めるのは公開仕様の形式だけ**である（`guidFileFormat` が
`{109ADD3F-911B-49F5-A5D0-1791EDC8AED8}`）。SharePoint に保存されている `.one` は
MS-FSSHTTPB で包まれた別の形式のため読めない。**OneNote からエクスポートすると、
公開仕様の形式で出力される**（依頼 592）。

**値の意味は、記憶で書かずに資料で確認する。** ノードの意味は Apache Tika の
`FndStructureConstants.java`、プロパティの意味は `OneNotePropertyEnum.java` に書かれている。
以前、記憶で書いた結果、ノードの名前の取り違えと、`TextExtendedAscii` を UTF-16 で読む誤りが起きたため。

    ヘッダー(1024) → fcrFileNodeListRoot(172 バイト目)
      → FileNodeListFragment（先頭の識別用の数値）→ FileNode をたどる
        → ObjectDeclaration → プロパティの集合 → タイトルと本文
"""
import struct

FRAG  = 0xA4567AB1F5F7F4C4
DECLS = {0x0A4, 0x0A5, 0x0C4, 0x0C5}     # ObjectDeclaration2*RefCount / ReadOnly


def _ref(b, i, stpf, cbf):
    n = {0: 8, 1: 4, 2: 2, 3: 4}[stpf]
    stp = int.from_bytes(b[i:i + n], "little"); i += n
    if stpf in (2, 3): stp *= 8
    m = {0: 4, 1: 8, 2: 1, 3: 2}[cbf]
    cb = int.from_bytes(b[i:i + m], "little"); i += m
    if cbf in (2, 3): cb *= 8
    return stp, cb, i


def objects(d):
    """ファイル中のオブジェクト宣言を、**出てくる順に**返す。"""
    out, seen = [], set()

    def frag(stp, cb):
        if not stp or (stp, cb) in seen or stp + cb > len(d): return
        seen.add((stp, cb))
        f = d[stp:stp + cb]
        if struct.unpack("<Q", f[0:8])[0] != FRAG: return
        i, end = 16, cb - 20
        while i + 4 <= end:
            h = struct.unpack("<I", f[i:i + 4])[0]
            if h == 0: break
            nid, size = h & 0x3FF, (h >> 10) & 0x1FFF
            stpf, cbf, base = (h >> 23) & 3, (h >> 25) & 3, (h >> 27) & 0xF
            if size < 4 or i + size > end: break
            if base in (1, 2):
                cstp, ccb, after = _ref(f, i + 4, stpf, cbf)
                if base == 2:
                    frag(cstp, ccb)
                elif nid in DECLS and cstp and cstp + ccb <= len(d):
                    oid = struct.unpack("<I", f[after:after + 4])[0]
                    jcid = struct.unpack("<I", f[after + 4:after + 8])[0]
                    out.append({"oid": oid, "jcid": jcid, "stp": cstp, "cb": ccb})
            i += size
        nstp, ncb, _ = _ref(f, cb - 20, 0, 0)
        frag(nstp, ncb)

    stp, cb = struct.unpack("<QI", d[172:184])
    frag(stp, cb)
    return out


# 型ごとの、rgData に格納される大きさ。0 は「rgData に格納されない」を表す。
FIXED = {0x1: 0, 0x2: 0, 0x3: 1, 0x4: 2, 0x5: 4, 0x6: 8}


def propset(b, i=0, oids=None):
    """PropertySet を読み、`{id: 値}` を返す。

    **参照の値は、先頭の OID の一覧から順に割り当てる**（依頼 608）。`rgData` には
    参照の個数しか格納されず、参照先（OID）は PropertySet の先頭の一覧にまとめて格納されている。
    この一覧を読まないと、参照を持つプロパティがすべて `("ref", 1)` という中身の無い値になる。
    `oids` を渡すと、出てくる順に OID を取り出し、参照先そのものを返す。
    """
    if i + 2 > len(b): return {}, i
    n = struct.unpack("<H", b[i:i + 2])[0]; i += 2
    prids = []
    for _ in range(n):
        if i + 4 > len(b): return {}, i
        v = struct.unpack("<I", b[i:i + 4])[0]; i += 4
        prids.append((v & 0x03FFFFFF, (v >> 26) & 0x1F, (v >> 31) & 1))
    out = {}
    for pid, typ, flag in prids:
        if typ in FIXED:
            m = FIXED[typ]
            out[pid] = flag if typ == 0x2 else b[i:i + m]
            i += m
        elif typ == 0x7:                       # 長さ + 中身
            if i + 4 > len(b): break
            ln = struct.unpack("<I", b[i:i + 4])[0]; i += 4
            out[pid] = b[i:i + ln]; i += ln
        elif typ in (0x8, 0xA, 0xC):           # 参照 1 つ（rgData には格納されない）
            out[pid] = ("ref", oids.pop(0) if oids else None)
        elif typ in (0x9, 0xB, 0xD):           # 参照の一覧（rgData には個数だけ格納される）
            if i + 4 > len(b): break
            cnt = struct.unpack("<I", b[i:i + 4])[0]; i += 4
            take = [oids.pop(0) for _ in range(min(cnt, len(oids)))] if oids else []
            out[pid] = ("refs", take if take else cnt)
        elif typ == 0x10:                      # 値の一覧
            if i + 8 > len(b): break
            cnt = struct.unpack("<I", b[i:i + 4])[0]; i += 4
            i += 4                             # prid
            kids = []
            for _ in range(cnt):
                kid, i = propset(b, i, oids)
                kids.append(kid)
            out[pid] = kids
        elif typ == 0x11:                      # 入れ子の PropertySet
            kid, i = propset(b, i, oids)
            out[pid] = kid
        else:
            break
    return out, i


def read_props(d, o):
    """オブジェクトの実体を読み、プロパティの集合を返す。**実体の先頭には参照の一覧が入っている。**"""
    b = d[o["stp"]:o["stp"] + o["cb"]]
    if len(b) < 4: return {}
    h = struct.unpack("<I", b[0:4])[0]
    cnt = h & 0x00FFFFFF
    ext, no_osid = (h >> 30) & 1, (h >> 31) & 1
    # **参照先の一覧は、読み飛ばさずに保持する**（依頼 608）。
    oids = [struct.unpack("<I", b[4 + k * 4:8 + k * 4])[0]
            for k in range(cnt) if 8 + k * 4 <= len(b)]
    i = 4 + cnt * 4
    if not no_osid:                            # 続いて OSID の一覧がある
        if i + 4 > len(b): return {}
        h2 = struct.unpack("<I", b[i:i + 4])[0]
        c2, ext2 = h2 & 0x00FFFFFF, (h2 >> 30) & 1
        i += 4 + c2 * 4
        if ext2:                               # 続いてコンテキストの一覧もある
            if i + 4 > len(b): return {}
            c3 = struct.unpack("<I", b[i:i + 4])[0] & 0x00FFFFFF
            i += 4 + c3 * 4
    got, _ = propset(b, i, oids)
    return got


# ページの構造を組み立てる
# ---------------------------------------------------------------------------
#
# **`.one` は改訂の履歴をすべて保持する。** 同じページの古い版が何度も入っているため、
# 先頭から順に読むと、同じページのタイトルが何度も出てくる（サンプルではタイトルが `This is impo` から
# 5 回書き換わって `Section3HeaderTitle` になり、その途中の版がすべて並ぶ）。
# **オブジェクト空間 1 つがページ 1 つで、その最後の改訂が現在の版である。**

# jcid（下位 16bit）。値は Apache Tika の `JCIDPropertySetTypeEnum.java` による。
# **記憶で書かずに資料で確認する**（記憶で書くと値を取り違えるため）。
JC_PAGE, JC_OUTLINE, JC_OE, JC_TEXT, JC_PAGEMETA = 0x000B, 0x000C, 0x000D, 0x000E, 0x0030
JC_IMAGE, JC_NUMLIST, JC_TITLE, JC_FILE = 0x0011, 0x0012, 0x002C, 0x0035
JC_TABLE, JC_ROW, JC_CELL = 0x0022, 0x0023, 0x0024
P_TITLE, P_LEVEL   = 0x1CF3, 0x1DFF      # CachedTitleString / PageLevel
P_ASCII, P_UNICODE = 0x3498, 0x1C22      # TextExtendedAscii / RichEditTextUnicode
P_INDENT           = 0x1C03              # OutlineElementChildLevel
P_LASTMOD          = 0x1D7A

# **書式**（依頼 597）。値は Apache Tika の `OneNotePropertyEnum.java` による。
P_STYLE_ID   = 0x345A                    # ParagraphStyleId: "h1".."h6" "p" "cite" "code"
P_STYLE      = 0x342C                    # ParagraphStyle（参照）
P_BOLD, P_ITALIC     = 0x1C04, 0x1C05
P_UNDER, P_STRIKE    = 0x1C06, 0x1C07
P_LIST_NODES = 0x1C26                    # ListNodes（参照の一覧。ある場合は箇条書き）
P_NUM_FORMAT = 0x1C1A                    # NumberListFormat（ある場合は番号付きの箇条書き）
P_COL_WIDTHS = 0x1D66                    # TableColumnWidths
# **表は参照でたどる**（依頼 620）。表 → 行 → セル → 中身は、どれも
# `ElementChildNodes`（参照の一覧）でつながっている。定義は Tika の
# `OneNotePropertyEnum`（`ElementChildNodesOfTable(0x24001C20)`・型 9）による。
P_KIDS       = 0x1C20                    # ElementChildNodes（参照の一覧）
P_ROW_COUNT  = 0x1D57                    # RowCount
P_COL_COUNT  = 0x1D58                    # ColumnCount
# **色とリンク**（依頼 608）。値は Apache Tika の `OneNotePropertyEnum.java` による。
P_COLOR      = 0x1C0C                    # FontColor
P_HIGHLIGHT  = 0x1C0D                    # Highlight（蛍光ペン）
P_LINK       = 0x1E14                    # Hyperlink（リンクであることを示すフラグ）
P_LINK_URL   = 0x1E20                    # WzHyperlinkUrl
P_ROWS, P_COLS = 0x1D57, 0x1D58
P_PICTURE    = 0x1C3F                    # PictureContainer（参照）
P_FILE_BLOB  = 0x1D9B                    # EmbeddedFileContainer（参照）
P_IMG_NAME   = 0x1DD7                    # ImageFilename
P_IMG_ALT    = 0x1E58                    # ImageAltText
P_FILE_NAME  = 0x1D9C                    # EmbeddedFileName
P_TAG_SHAPE  = 0x3464                    # NoteTagShape（チェックボックスのタグ）
P_IS_TITLE   = 0x1CB4                    # IsTitleText
P_IS_DATE    = 0x1CB5                    # IsTitleDate
P_IS_TIME    = 0x1C87                    # IsTitleTime
P_IS_BOILER  = 0x1C88                    # IsBoilerText
P_X, P_Y     = 0x1C14, 0x1C15            # OffsetFromParentHoriz / Vert
P_CREATED    = 0x1D09                    # CreationTimeStamp


def spaces(d):
    """オブジェクトを**オブジェクト空間ごと・改訂ごと**に集める。

    返す値は `[(オブジェクト空間, [改訂ごとのオブジェクトの一覧])]` で、ファイルに出てきた順に並ぶ。
    """
    out, seen = {}, set()
    order = []
    ctx = {"os": None, "rev": 0}

    def frag(stp, cb):
        if not stp or (stp, cb) in seen or stp + cb > len(d): return
        seen.add((stp, cb))
        f = d[stp:stp + cb]
        if struct.unpack("<Q", f[0:8])[0] != FRAG: return
        i, end = 16, cb - 20
        while i + 4 <= end:
            h = struct.unpack("<I", f[i:i + 4])[0]
            if h == 0: break
            nid, size = h & 0x3FF, (h >> 10) & 0x1FFF
            s, c, base = (h >> 23) & 3, (h >> 25) & 3, (h >> 27) & 0xF
            if size < 4 or i + size > end: break
            if nid == 0x00C:                        # ObjectSpaceManifestListStart
                ctx["os"] = f[i + 4:i + 24].hex()
                if ctx["os"] not in out:
                    out[ctx["os"]] = {}
                    order.append(ctx["os"])
            elif nid in (0x01B, 0x01E, 0x01F):      # RevisionManifestStart*
                ctx["rev"] += 1
                out.setdefault(ctx["os"], {}).setdefault(ctx["rev"], [])
            elif nid in DECLS and base == 1:
                cstp, ccb, after = _ref(f, i + 4, s, c)
                if cstp and cstp + ccb <= len(d):
                    out.setdefault(ctx["os"], {}).setdefault(ctx["rev"], []).append({
                        "oid": struct.unpack("<I", f[after:after + 4])[0],
                        "jcid": struct.unpack("<I", f[after + 4:after + 8])[0] & 0xFFFF,
                        "stp": cstp, "cb": ccb})
            if base == 2:
                cs, cc, _ = _ref(f, i + 4, s, c)
                frag(cs, cc)
            i += size
        n, nc, _ = _ref(f, cb - 20, 0, 0)
        frag(n, nc)

    stp, cb = struct.unpack("<QI", d[172:184])
    frag(stp, cb)
    return [(k, out[k]) for k in order if out.get(k)]


def text_of(p):
    """本文の文字列を返す。**`TextExtendedAscii` は 1 バイト文字である**（名前のとおり）。

    UTF-16 で読むと `桔獩椠` のような意味の無い文字列になるため、latin-1 で読む。
    """
    for pid, enc in ((P_UNICODE, "utf-16-le"), (P_ASCII, "latin-1")):
        v = p.get(pid)
        if isinstance(v, bytes) and v:
            try:
                return v.decode(enc).replace("\x00", "")
            except Exception:
                continue
    return None


def current(revs):
    """改訂の一覧から、**現在の版**を選ぶ。

    `.one` は改訂の履歴をすべて保持するため、先頭から順に読むと同じページが何度も出てくる
    （サンプルではタイトルが `This is impo` から 5 回書き換わって `Section3HeaderTitle` になり、
    途中の版がすべて並ぶ）。**最後の改訂が現在の版である。**
    """
    return revs[max(revs)] if revs else []


def merged(revs):
    """改訂を**古い順に重ね**、OID ごとに新しい版を採用する。

    **最後の改訂だけでは足りないことがある**（依頼 617）。改訂は変更した部分しか
    保持しないことがあり、変更していない本文も、ページを表すオブジェクト（`Page`）も、
    前の改訂にだけ残る。その場合、`current` は**タイトルも本文も無いページ**を返し、
    変換しても中身が入らない。

    一方で、すべての改訂をそのまま並べると、同じタイトルが何度も出てくる。
    このため **OID ごとに重ねる。** 同じオブジェクトの新しい版が、古い版の位置に入る。
    Python の dict は挿入した順を保持し、同じキーに値を入れ直しても順は変わらないため、
    **ページ上の並び順は最も古い版の順のまま**になる。
    """
    got = {}
    for n in sorted(revs):
        for o in revs[n]:
            got[o["oid"]] = o
    return list(got.values())


def _str(p, pid, enc="utf-16-le"):
    v = p.get(pid)
    if not isinstance(v, bytes) or not v:
        return None
    try:
        return v.decode(enc).replace("\x00", "")
    except Exception:  # noqa
        return None


def _num(p, pid):
    v = p.get(pid)
    if isinstance(v, bytes) and len(v) == 4:
        return struct.unpack("<I", v)[0]
    return None


def _color(v):
    """`COLORREF` を `#rrggbb` に変換する。**「自動」の場合は色を付けない。**

    MS-ONE の仕様では、4 バイトのうち**最後のバイトが `0xFF` の場合は「自動」**である
    （前の 3 バイトは `0x00`）。「自動」は黒の指定ではなく、色を指定していないことを表す。
    ここで色を付けると、**ノートのすべての行が span で囲まれる**ため、色を付けない。
    最後のバイトが `0x00` の場合だけ、前の 3 バイトを赤・緑・青として読む。
    """
    if not isinstance(v, (bytes, bytearray)) or len(v) < 4:
        return None
    if v[3] != 0x00:
        return None
    return "#%02x%02x%02x" % (v[0], v[1], v[2])


def style_of(d, by_oid, p):
    """本文の段落の書式（`ParagraphStyle`）を返す。**太字などのフラグは書式のほうにある。**

    太字・斜体・取り消し線・色は、本文のオブジェクトではなく**書式のオブジェクト**が
    保持している（依頼 608）。本文のオブジェクトだけを読むと、書式が 1 つも反映されないため。
    """
    ref = p.get(P_STYLE)
    if not (isinstance(ref, tuple) and ref[0] == "ref" and ref[1]):
        return {}
    o = by_oid.get(ref[1])
    return read_props(d, o) if o else {}


def line_of(p, style=None):
    """本文 1 つを、**Markdown の 1 行**に変換するための情報にする。

    段落の種類（見出し・引用・コード）は `ParagraphStyleId` が保持している。
    **名前は OneNote の XML と同じ**である（`h1`〜`h6` `p` `cite` `code`）。
    """
    text = text_of(p)
    if text is None:
        return None
    text = text.rstrip("\r\n")
    if not text.strip():
        return None
    # **ページの先頭の日付と時刻は、本文として扱わない。** OneNote が自動で置くもので、
    # 変換すると毎ページに `Friday, November 22, 2019` と `6:39 AM` が入るため。
    if p.get(P_IS_DATE) or p.get(P_IS_TIME) or p.get(P_IS_BOILER):
        return None
    if p.get(P_IS_TITLE):
        return None                       # タイトルは front matter に書く
    got = {"text": text, "indent": (p.get(P_INDENT) or b"\x00")[0]
           if isinstance(p.get(P_INDENT), bytes) and p.get(P_INDENT) else 0}
    # **`style` は引数の名前**（書式のプロパティの集合）なので、ここで上書きしない。
    # 以前ここで上書きしたときは、書式のフラグが 1 つも反映されないまま、試験は通っていたため。
    sid = _str(p, P_STYLE_ID, "latin-1") or ""
    got["style"] = sid.strip()
    # **書式のフラグは、書式のオブジェクトが保持している**（依頼 608）。本文のオブジェクトも読むのは、
    # 試験が本文のオブジェクトだけを渡す場合にも対応するため。
    f = {**p, **(style or {})}
    got["bold"] = bool(f.get(P_BOLD))
    got["italic"] = bool(f.get(P_ITALIC))
    got["strike"] = bool(f.get(P_STRIKE))
    got["color"] = _color(f.get(P_COLOR))
    got["link"] = _str(f, P_LINK_URL)
    got["list"] = "number" if p.get(P_NUM_FORMAT) is not None else (
        "bullet" if p.get(P_LIST_NODES) is not None else None)
    tag = p.get(P_TAG_SHAPE)
    got["todo"] = isinstance(tag, bytes) and len(tag) == 2
    got["y"] = _num(p, P_Y) or 0
    got["x"] = _num(p, P_X) or 0
    return got


def linked(body, line):
    """本文をリンクにする。リンクは**いちばん内側**に置く（依頼 608）。順は `**[文字](url)**` である。

    リンクを外側に置くと `[**文字**](url)` になり、太字の記号がリンクの中に入るため。
    """
    url = line.get("link")
    return f"[{body}]({url})" if url else body


def colored(body, line):
    """本文に色を付ける。色は**いちばん外側**に置く（ambər の書き方。`note::first_color`）。

    太字などの記号の内側に置くと `**<span…>文字</span>**` になり、色の指定が記号に挟まれるため。
    """
    c = line.get("color")
    return f'<span style="color:{c}">{body}</span>' if c else body


def as_markdown(line):
    """1 行を Markdown に変換する。**書式の記号は、内側から順に付ける。**"""
    body = linked(line["text"].strip(), line)
    if line.get("bold"):
        body = f"**{body}**"
    if line.get("italic"):
        body = f"*{body}*"
    if line.get("strike"):
        body = f"~~{body}~~"
    body = colored(body, line)
    style = line.get("style") or ""
    pad = "  " * min(line.get("indent", 0), 6)
    if line.get("todo"):
        return f"{pad}- [ ] {body}"
    if line.get("list") == "number":
        return f"{pad}1. {body}"
    if line.get("list") == "bullet":
        return f"{pad}- {body}"
    if style.startswith("h") and style[1:].isdigit():
        # 見出しには太字などの記号を付けない（`# **文字**` は強調が二重になるため）。色とリンクは残す。
        head = colored(linked(line["text"].strip(), line), line)
        return "#" * min(int(style[1:]), 6) + f" {head}"
    if style == "cite":
        return f"> {body}"
    if style == "code":
        return "```\n" + line["text"] + "\n```"
    return f"{pad}{body}" if pad else body


# 画像の先頭の数バイト（**拡張子は、ファイル名ではなく中身で決める**）。
MAGIC = (
    (b"\x89PNG\r\n\x1a\n", "png"),
    (b"\xff\xd8\xff", "jpg"),
    (b"GIF87a", "gif"), (b"GIF89a", "gif"),
    (b"BM", "bmp"),
    (b"II*\x00", "tif"), (b"MM\x00*", "tif"),
    (b"RIFF", "webp"),                       # 実際は 8 バイト目から WEBP
)


def kind_of(raw):
    """バイト列の先頭から画像の種類を判定する。分からない場合は `None` を返す。"""
    if not raw:
        return None
    for head, ext in MAGIC:
        if raw.startswith(head):
            if ext == "webp" and raw[8:12] != b"WEBP":
                continue
            return ext
    return None


def _blob(d, o):
    """`FileDataStoreObject` の中身を取り出す（依頼 620）。

    **実体の先頭にはヘッダーが付いていることがある。** MS-ONESTORE の
    `FileDataStoreObject` は、`GUID(16) + 長さ(8) + 未使用(4) + 予備(8)` の
    36 バイトのヘッダーの後に中身を置く（Apache Tika の `deserializeFileDataStoreObject` と同じ形）。
    ヘッダーを付けたまま保存すると、**PNG のファイルが 36 バイトずれて開けない。**

    ヘッダーがある場合とない場合の両方に対応するため、**画像として判定できるほうを採用する。**
    """
    raw = d[o["stp"]:o["stp"] + o["cb"]]
    if kind_of(raw):
        return raw
    if len(raw) > 36:
        try:
            ln = struct.unpack("<Q", raw[16:24])[0]
        except struct.error:
            ln = 0
        if 0 < ln <= len(raw) - 36:
            inner = raw[36:36 + ln]
            if kind_of(inner):
                return inner
    return raw


def pictures(d, objs):
    """画像の実体の一覧（`[{名前, バイト列}]`）を返す。

    **画像の中身は、参照先のオブジェクトにある**（依頼 620）。`PictureContainer` も
    `EmbeddedFileContainer` も**参照**（型 8）である。定義は Tika の
    `OneNotePropertyEnum`（`PictureContainer(0x20001C3F)`）による。
    画像オブジェクト自身のバイト列はプロパティの集合で、画像として開けないため、参照先を読む。
    """
    look = by_oid(objs)
    out = []
    for o in objs:
        p = read_props(d, o)
        ref = p.get(P_PICTURE) or p.get(P_FILE_BLOB)
        if not (isinstance(ref, tuple) and ref[0] == "ref" and ref[1]):
            continue
        blob = look.get(ref[1])
        if blob is None:
            continue
        raw = _blob(d, blob)
        if not raw:
            continue
        out.append({"name": _str(p, P_IMG_NAME) or _str(p, P_FILE_NAME),
                    "alt": _str(p, P_IMG_ALT), "bytes": raw,
                    "kind": kind_of(raw), "oid": o["oid"]})
    return out


def by_oid(objs):
    """OID からオブジェクトを引く辞書を返す（参照をたどるために使う・依頼 608）。"""
    return {o["oid"]: o for o in objs}


def kids_of(p):
    """`ElementChildNodes` の参照先の一覧を返す（無い場合は空の一覧）。"""
    v = p.get(P_KIDS)
    if isinstance(v, tuple) and v[0] == "refs" and isinstance(v[1], list):
        return [x for x in v[1] if x]
    return []


def _under(d, look, oid, seen):
    """そのオブジェクトの下にある**本文の文字列**を、順に集める。

    セルの中は `セル → アウトライン要素 → 本文` の階層になっているため、**本文に達するまで
    下の階層をたどる。** 参照が循環している場合に無限に繰り返さないように、たどったオブジェクトを記録する。
    """
    o = look.get(oid)
    if o is None or id(o) in seen:
        return []
    seen.add(id(o))
    p = read_props(d, o)
    if o["jcid"] == JC_TEXT:
        one = line_of(p, style_of(d, look, p))
        return [one["text"].strip()] if one and one["text"].strip() else []
    got = []
    for k in kids_of(p):
        got += _under(d, look, k, seen)
    return got


def table_texts(d, objs):
    """**表の中にある本文**の集合（`id()` で保持する）を返す。

    表の中の本文を、ページの本文に重複して出力しないために使う。表の本文はセルをたどるときに
    読み取るため、ページの本文としても読み取ると、同じ文字列が表の外にも並ぶ。
    """
    look = by_oid(objs)
    inside = set()

    def walk(oid, seen):
        o = look.get(oid)
        if o is None or id(o) in seen:
            return
        seen.add(id(o))
        inside.add(id(o))
        for k in kids_of(read_props(d, o)):
            walk(k, seen)

    for o in objs:
        if o["jcid"] != JC_TABLE:
            continue
        for k in kids_of(read_props(d, o)):
            walk(k, set())
    return inside


def tables(d, objs):
    """表を組み立て、`[{"rows": [[セルの文字列, …], …], "y": 上からの位置}]` を返す。

    **表は参照でたどる**（依頼 620）。表 → 行 → セル → 中身は
    `ElementChildNodes`（参照の一覧）でつながっている。定義は Tika の
    `OneNotePropertyEnum`（`ElementChildNodesOfTable(0x24001C20)`）による。
    オブジェクトの並び順で表や行の始まりを判定すると、**実際のファイルでは改訂をまたぐと
    順が入れ替わる**ため、表の中身が崩れる。

    Markdown の表のセルには改行を入れられないため、**セルの中の複数行は空白でつなぐ**
    （`<br>` は ambər の画面にそのまま文字として表示されるため）。

    **参照の無い表は、並び順で組み立て直す。** 古い OneNote が書いた `.one` では参照が無いことがある。
    表を出力しないよりも、並び順で組み立てたほうが利用者の役に立つためである。
    """
    look = by_oid(objs)
    out = []
    for o in objs:
        if o["jcid"] != JC_TABLE:
            continue
        p = read_props(d, o)
        rows = []
        for r_oid in kids_of(p):
            r = look.get(r_oid)
            if r is None or r["jcid"] != JC_ROW:
                continue
            cells = []
            for c_oid in kids_of(read_props(d, r)):
                c = look.get(c_oid)
                if c is None or c["jcid"] != JC_CELL:
                    continue
                got = []
                for k in kids_of(read_props(d, c)):
                    got += _under(d, look, k, set())
                cells.append(" ".join(got))
            if cells:
                rows.append(cells)
        out.append({"rows": rows, "y": _num(p, P_Y) or 0, "x": _num(p, P_X) or 0,
                    "cols": _num(p, P_COL_COUNT) or _num(p, P_COLS) or 0})
    if any(t["rows"] for t in out):
        return [t for t in out if t["rows"]]
    return _tables_in_order(d, objs) or [t for t in out if t["rows"]]


def _tables_in_order(d, objs):
    """参照の無い表を、**オブジェクトの並び順**で組み立てる（古い形式のための代わりの方法）。"""
    look = by_oid(objs)
    out, table, row = [], None, None
    for o in objs:
        jc = o["jcid"]
        if jc == JC_TABLE:
            p = read_props(d, o)
            table = {"rows": [], "y": _num(p, P_Y) or 0, "x": _num(p, P_X) or 0,
                     "cols": _num(p, P_COL_COUNT) or _num(p, P_COLS) or 0}
            out.append(table)
            row = None
        elif jc == JC_ROW and table is not None:
            row = []
            table["rows"].append(row)
        elif jc == JC_CELL and row is not None:
            row.append([])
        elif jc == JC_TEXT and row and row[-1] is not None:
            pr = read_props(d, o)
            got = line_of(pr, style_of(d, look, pr))
            if got:
                row[-1].append(got["text"].strip())
    for t in out:
        t["rows"] = [[" ".join(c) for c in r] for r in t["rows"] if r]
    return [t for t in out if t["rows"]]


def table_markdown(t):
    """表を Markdown に変換する。**セルの数は全部の行でそろえる。** そろっていない表は表示が崩れるため。"""
    rows = t["rows"]
    if not rows:
        return []
    width = max(len(r) for r in rows)
    rows = [[c.replace("|", "\\|") for c in r] + [""] * (width - len(r)) for r in rows]
    # **空の見出しの行を置く**（依頼 578）。表に見出しの行があるとは限らず、OneNote は見出しかどうかを
    # フラグで保持するが、`.one` からは簡単に読み取れない。
    # 1 行目を見出しにすると、見出しでない表では**データの 1 行目が見出しとして扱われる**ため。
    out = ["|" + "  |" * width, "|" + " --- |" * width]
    for r in rows:
        out.append("| " + " | ".join(r) + " |")
    return out


def _content(d, objs):
    """オブジェクトの一覧から、**ページ 1 つ分の中身**を組み立てる。"""
    # **表の中の文字列は、ページの本文に重複して出力しない。** 表の本文はセルをたどるときに
    # 読み取るため、ここでも読み取ると同じ文字列が表の外にも並ぶ。
    #
    # **どの本文が表の中にあるかは、参照でたどって判定する**（依頼 620）。
    # 並び順で判定すると、順が入れ替わったときに、表の外の本文が消えたり、
    # 表の本文が重複して出力されたりするため。
    look = by_oid(objs)
    skip = table_texts(d, objs)
    if not skip:
        # 参照の無い表（古い形式）の場合だけ、並び順で判定する。
        in_table = False
        for o in objs:
            if o["jcid"] == JC_TABLE:
                in_table = True
            elif o["jcid"] in (JC_OUTLINE, JC_PAGE) and in_table:
                in_table = False
            elif in_table and o["jcid"] == JC_TEXT:
                skip.add(id(o))
    lines = []
    for o in objs:
        if o["jcid"] != JC_TEXT or id(o) in skip:
            continue
        pr = read_props(d, o)
        one = line_of(pr, style_of(d, look, pr))
        if one:
            lines.append(one)
    # **ページ上の位置の順に並べる。** OneNote はテキストのブロックをページのどこにでも置けるため、
    # ファイルに出てくる順は、ページ上の順と一致しない。
    # 上から下へ、同じ高さの場合は左から右へ並べる。
    lines.sort(key=lambda l: (l["y"], l["x"]))
    # **位置と文字列が同じ行は、1 つだけ残す。** 改訂を重ねて読み取ると、同じ行が
    # 2 つ並ぶことがあるため（依頼 617）。位置まで同じ行は、同じ行として扱う。
    seen, uniq = set(), []
    for l in lines:
        key = (l["text"], l["y"], l["x"])
        if key in seen:
            continue
        seen.add(key)
        uniq.append(l)
    # **front matter の情報は、最も新しいものを採用する。** タイトルは書き換わるため、
    # 古い改訂のほうを読み取ると、変更前のタイトルで出力されるため。
    meta = None
    for o in objs:
        if o["jcid"] == JC_PAGEMETA:
            meta = o
    title, level, created = None, 1, None
    if meta:
        mp = read_props(d, meta)
        title = _str(mp, P_TITLE)
        level = _num(mp, P_LEVEL) or 1
        created = _num(mp, P_CREATED)
    return {"title": title, "level": level, "created": created, "lines": uniq,
            "images": pictures(d, objs), "tables": tables(d, objs)}


def _has_body(pg):
    """**ページに中身があるか**を返す。タイトルは数えない。front matter だけのノートは、空のノートと同じであるため。"""
    return bool(pg["lines"] or pg["tables"] or pg["images"])


def _empty(pg):
    """**ページが空か**を返す。タイトルも本文も表も画像も無いページは、変換しても何も残らないため。"""
    return not (_has_body(pg) or (pg["title"] or "").strip())


def pages(d):
    """`.one` の、**現在の版のページ**だけを返す。"""
    got = []
    for _os, revs in spaces(d):
        if not revs:
            continue
        # **オブジェクト空間がすべてページとは限らない。** 先頭にセクション自体の空間が 1 つあり、
        # タイトルはあるが本文が無い。そのまま出力すると、**中身の無いノートがセクションごとに 1 つできる。**
        # ページの空間には `Page`（0x0B）のオブジェクトが入っているため、それで判定する。
        #
        # **`Page` のオブジェクトが最後の改訂にあるとは限らない**（依頼 617）。変更していない
        # オブジェクトは前の改訂にだけ残るため、最後の改訂だけで判定すると
        # **ページ全体が取り込まれない。** このため、すべての改訂を重ねた一覧で判定する。
        whole = merged(revs)
        if not any(o["jcid"] == JC_PAGE for o in whole):
            continue
        pg = _content(d, current(revs))
        if not _has_body(pg):
            # **最後の改訂が変更した部分しか保持していない場合は、すべての改訂を重ねて読み直す。**
            # 本文を変更していなければ、本文は前の改訂にだけ残る。タイトルだけが新しい改訂にあると、
            # **タイトルしか入っていないノート**が出力されるため。
            deep = _content(d, whole)
            if _has_body(deep):
                pg = deep
        if not _empty(pg):
            got.append(pg)
    return got
