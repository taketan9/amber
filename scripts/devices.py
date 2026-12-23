#!/usr/bin/env python3
"""接続している実機を、1台を1行のタブ区切りで表示する（依頼 541）。列の説明: docs/source-notes.ja.md
識別子は JSON の出力から取得する。文字の出力では、端末の名前の「の」が `?` に変わり、照合できない。"""

import json
import subprocess
import sys
import tempfile


def main() -> int:
    with tempfile.NamedTemporaryFile(suffix=".json") as f:
        got = subprocess.run(
            ["xcrun", "devicectl", "list", "devices", "--json-output", f.name],
            capture_output=True,
        )
        if got.returncode != 0:
            return 0
        try:
            d = json.load(open(f.name))
        except Exception:
            return 0
    for x in d.get("result", {}).get("devices", []):
        props = x.get("deviceProperties") or {}
        name = props.get("name") or "(名前なし)"
        ident = x.get("identifier") or ""
        hw = x.get("hardwareProperties") or {}
        udid = hw.get("udid") or ""
        model = hw.get("marketingName") or hw.get("productType") or ""
        # インストールできない理由は、端末が報告する状態から表示する（依頼 542）。
        # 推測した理由を並べると、利用者が行う操作を判断できないためである。
        trouble = ""
        if (props.get("developerModeStatus") or "") == "disabled":
            trouble = ("デベロッパモードがオフです（設定 → プライバシーとセキュリティ"
                       " → デベロッパモード → オン → 再起動）")
        elif (x.get("connectionProperties") or {}).get("pairingState") != "paired":
            trouble = "ペアリングが済んでいません（端末で「信頼」をタップしてください）"
        if ident and udid:
            print("\t".join([name, ident, udid, model, trouble]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
