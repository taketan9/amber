"""試験用の「チームの予定表」の CSV を1つ作成する（依頼 471）。

CSV の形式は `docs/team-csv.ja.md` で決めている。**その文書に書いてある、
読み込みで失敗しやすい点をすべて入れる。** つまり BOM・CRLF・件名の中の読点・
件名を表示しない予定・取り消された予定・複数日の終日の予定・「空き時間」である。
"""
import sys

ROWS = [
    "fetched_at,owner,owner_mail,start,end,all_day,subject,location,"
    "show_as,sensitivity,cancelled,organizer,uid",
    "2026-09-09T08:15:00+09:00,山田 武,yamada@example.co.jp,"
    "2026-09-09T10:00:00+09:00,2026-09-09T11:00:00+09:00,false,週次定例,"
    "会議室A,busy,normal,false,鈴木 一郎,U1",
    "2026-09-09T08:15:00+09:00,山田 武,yamada@example.co.jp,"
    "2026-09-09T14:00:00+09:00,2026-09-09T15:30:00+09:00,false,"
    '"設計、および見積",,busy,normal,false,,U2',
    "2026-09-09T08:15:00+09:00,山田 武,yamada@example.co.jp,"
    "2026-09-10T00:00:00+09:00,2026-09-12T00:00:00+09:00,true,出張,,"
    "oof,normal,false,,U3",
    "2026-09-09T08:15:00+09:00,鈴木 一郎,suzuki@example.co.jp,"
    "2026-09-09T13:00:00+09:00,2026-09-09T14:00:00+09:00,false,,,"
    "busy,private,false,,U4",
    "2026-09-09T08:15:00+09:00,鈴木 一郎,suzuki@example.co.jp,"
    "2026-09-09T16:00:00+09:00,2026-09-09T17:00:00+09:00,false,消えた会議,,"
    "busy,normal,true,,U5",
    "2026-09-09T08:15:00+09:00,佐藤 花,sato@example.co.jp,"
    "2026-09-09T09:00:00+09:00,2026-09-09T09:30:00+09:00,false,あき,,"
    "free,normal,false,,U6",
]

with open(sys.argv[1], "wb") as f:
    f.write(("﻿" + "\r\n".join(ROWS) + "\r\n").encode("utf-8"))
