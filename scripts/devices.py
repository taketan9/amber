#!/usr/bin/env python3
"""接続している実機を、1台を1行で表示する（依頼 541）。

    名前<TAB>入れるときの識別子<TAB>ビルドに使う識別子<TAB>機種<TAB>困りごと

**名前で突き合わせない。** `devicectl list devices` の文字の出力では、名前の
「の」が `?` に変わり、`xcodebuild -showdestinations` 側の名前と一致しない。
その結果、一致しなかった端末が通知されずに対象から外れるため。
JSON の出力を読めば、**インストールに使う識別子（identifier）と、ビルドに使う
識別子（udid）の両方**をそのまま取得できるので、端末を取り違えない。
"""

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
        # **入れられない理由は、端末が知っている**（依頼 542）。端末が報告する
        # 状態をそのまま表示する。スクリプトが推測した理由（「ロックされているか、
        # 接続されていません」など）を並べても、利用者は何をすればよいか分からないため。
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
