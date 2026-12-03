#!/usr/bin/env bash
# onenote-test.py の検査が有効かを、対象のソースを1か所ずつ壊して確認する（変異テスト）。
#
# `scripts/mutate.sh` と同じ理由で、壊し方をスクリプトに書いておく。手で壊し方を
# 入力し直すと、入力の誤りで何も壊れずに試験が通った場合と、検査が効かない場合を
# 区別できないため。壊し方を書いておけば、次に検査を追加する人も同じ方法で確認できる。
#
#   scripts/onenote-mutate.sh
set -uo pipefail
cd "$(dirname "$0")/.."

# **壊す対象のファイルは3つある。** 本体（onenote2md.py）、`.one` を読む onestore.py
# （依頼 594）、小さいウィンドウの onenote_ui.py である。
# `mutate` は、置換元の文字列がどのファイルにあるかを自分で探す。呼び出す側にファイルを
# 指定させると、ファイルを追加した際に指定を忘れることがあるため。
TARGETS=(scripts/onenote2md.py scripts/onestore.py scripts/onenote_ui.py)
keep=$(mktemp -d)
for t in "${TARGETS[@]}"; do cp "$t" "$keep/$(basename "$t")"; done
restore() { for t in "${TARGETS[@]}"; do cp "$keep/$(basename "$t")" "$t"; done; }
trap 'restore; rm -rf "$keep"' EXIT

restore
if ! python3 scripts/onenote-test.py >/dev/null 2>&1; then
    echo "壊す前の状態で onenote-test.py が失敗しています。先に試験が通るように直してください。"
    exit 1
fi

silent=0

mutate() {  # 壊し方の名前 / 検出してほしい検査の名前 / 置換元 / 置換先
    local name="$1" want="$2" from="$3" to="$4"
    restore
    # **置換でファイルが本当に変わったかは、ハッシュ値で確認する。** `grep -F "$to"` で
    # 確認すると、`to` が複数行の場合に grep はそれを**複数のパターン**として扱い、
    # どれか1行が元からあれば一致する。その結果、何も置換されていないのに
    # 置換したと判定し、検出できなかった原因が検査にあるように見えるため。
    local was
    was=$(shasum "${TARGETS[@]}" | cut -d" " -f1 | tr -d "\n")
    for t in "${TARGETS[@]}"; do
        FROM="$from" TO="$to" perl -0pi -e 's/\Q$ENV{FROM}\E/$ENV{TO}/g' "$t"
    done
    if [ "$was" = "$(shasum "${TARGETS[@]}" | cut -d" " -f1 | tr -d "\n")" ]; then
        echo "★置換できません: $name（置換元の文字列が対象のファイルにありません）"
        silent=$((silent + 1))
        return
    fi
    local out
    out=$(python3 scripts/onenote-test.py 2>&1)
    if printf '%s\n' "$out" | grep -qF "NG   $want"; then
        echo "検出した   $name"
    else
        echo "★検出しない $name  →  $want"
        printf '%s\n' "$out" | grep -F "NG " | head -5
        silent=$((silent + 1))
    fi
}

mutate "失敗しても 0 を返す" "読めないファイルは、止まらずにエラーとして数える" \
    'return 1 if stats["errors"] else 0' 'return 0'
# **`glob` のパターンを壊す変異は置かない。** 番号の形式は正規表現で判定しており、
# `glob` は速度のためだけに使っているため。動作の変わらない壊し方を並べると、
# 「検出しないのが普通」という状態になる。
mutate "ロックを掛けない" "2つめの実行は断られる" \
    'fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)' 'pass'
mutate "--skip を見ない" "--skip は外す" \
    'if args.skip and any(pat.lower() in low for pat in args.skip):
        return False' 'if False:
        return False'
mutate "--skip を見ない" "--skip は外す" \
    'if args.skip and any(pat.lower() in low for pat in args.skip):
        return False
    return True' 'return True'
mutate "大文字小文字を区別する" "大文字小文字は問わない" \
    'if args.only and not any(pat.lower() in low for pat in args.only):' \
    'if args.only and not any(pat in sec_path for pat in args.only):'
# `os.access` に戻す変異は**意図して置かない。** POSIX の `os.access` は正しい結果を
# 返すため、mac では検出できない。Windows の上でだけ問題になる変更であり、
# 検出できない壊し方を並べると「検出しないのが普通」という状態になるため。
mutate "失敗の理由を記録に残さない" "失敗の理由が、記録に残る" \
    'if isinstance(e.code, str):
            log.error("%s", e.code)
            return 1' \
    'if isinstance(e.code, str):
            return 1'
mutate "想定外の例外を通知せずに捨てる" "失敗の理由が、記録に残る" \
    'except SystemExit as e:' 'except ZeroDivisionError as e:'
mutate "画面の文字を cp932 のままにする" "cp932 に向けても、最後まで出る" \
    'stream.reconfigure(encoding="utf-8", errors="replace")' 'pass' 
# 構文を壊す変異は書かない。試験全体が止まると、「NG が無い」場合と区別できないため（依頼 569）。
mutate "ネットワークに接続する処理を追加する" "ネットワークに接続しない（onenote2md.py）" \
    'import struct' 'import struct, urllib.request'
# **次の2つは変異を置かない**（`os.access` と同じ理由）。どちらも `winreg` の上でだけ
# 問題になり、mac には `winreg` が無いため検出できない。
#   * COM サーバーを pywintypes 経由で取得する（pywin32 の無い Python では見つからない）
#   * Office のビット数を 32 ビットのレジストリの表示で読む（32 ビットの処理からは見えない）
# 検出できない壊し方を並べると「検出しないのが普通」という状態になるため。
mutate "下の階層まで探さない" "下の階層まで数える" \
    'found = [q for q in root.rglob("*")' 'found = [q for q in root.glob("*")'
mutate "形式を見ずに数える" "形式ごとに分ける" \
    'got = str(uuid.UUID(bytes_le=head[48:64])).lower()' 'got = "00000000-0000-0000-0000-000000000000"'
mutate "目次まで形式に数える" "形式を数えるのは .one だけ" \
    'for q in kinds[".one"]:' 'for q in found:'
mutate "数だけを表示し、意味を表示しない" "形式が混在していれば、その旨を表示する" \
    'print(f"→ 公開仕様は {ok}/{total} 本。混ざっています。")' 'pass'
mutate "すべて公開仕様でも表示しない" "すべて公開仕様なら、取り込めると表示する" \
    'if total and ok == total:' 'if False:'
mutate "1つも公開仕様でないのに取り込めると表示する" "1つも公開仕様でなければ、その旨を表示する" \
    'if total and ok == total:' 'if total:'
mutate "パスの例を表示しない" "パスの例を表示する" \
    'print(f"          例: {sample[key]}")' 'pass'
mutate "1つも無いときに SharePoint の可能性を表示しない" "1つも無ければ、SharePoint にある可能性を表示する" \
    'print("ノートブックが SharePoint にしか無いのかもしれません（手元は別の形）。")' 'pass'
mutate "1つも無いのに 0 を返す" "1つも無い場合は 0 を返さない" \
    'print("ノートブックが SharePoint にしか無いのかもしれません（手元は別の形）。")
        return 1' 'return 0'
mutate ".onepkg の中を読まない" ".onepkg を開いて、中の形式まで数える" \
    'found += opened' 'found += []'
mutate "中のパスを表示しない" "中のパスをそのまま出す" \
    'print(f"  {name}")' 'pass'
mutate "圧縮の種類を表示しない" "圧縮の種類を表示する" \
    'COMP_NAMES = {0: "無圧縮", 1: "MSZIP", 2: "Quantum", 3: "LZX"}' 'COMP_NAMES = {}'
mutate "ファイル名の基になる部分を 60 文字で切らない" "ファイル名の基になる部分は 60 文字で切る" \
    'if len(out) >= 60:' 'if len(out) >= 120:'
mutate "ページの名前を 120 文字のままにする" "ページの名前も 60 文字で切る" \
    'return name[:60] or fallback' 'return name[:120] or fallback'
mutate "使えない文字を除いて詰める" "使えない文字はハイフンに" \
    'if gap and out:
            out.append("-")' 'if False:
            out.append("-")'
mutate "先頭にも - を置く" "先頭にハイフンを置かない" \
    'if gap and out:' 'if gap:'
mutate "予約名を確認しない" "予約名は避ける" \
    'return f"_{got}" if head in _RESERVED else got' 'return got'
mutate "同じタイトルを上書きする" "同じタイトルは上書きせず、ずらす" \
    'if md_path.resolve() not in written:
                    break' 'break'
mutate "サブページを親の下に置かない" "サブページは親の下へ" \
    'parent = levels.get(level - 1, sec_dir) if level > 1 else sec_dir' 'parent = sec_dir'
mutate "ファイルからの取り込みで絞り込みを確認しない" "--only で外れたら書かない" \
    'if not chosen("/".join([nb] + gs + [sec]), args):' 'if False:'
mutate "読めないファイルで止まる" "読めないファイルは、止まらずにエラーとして数える" \
    'except Exception as e:  # noqa
            log.error("読めない %s: %s", at.name, e)' 'except ZeroDivisionError as e:
            log.error("読めない %s: %s", at.name, e)'
mutate "ファイルからの取り込みで CRLF にする" "改行は LF" \
    'with open(md_path, "w", encoding="utf-8", newline="\n") as f:
                f.write("\n".join(head)' \
    'with open(md_path, "w", encoding="utf-8", newline="\r\n") as f:
                f.write("\n".join(head)'
mutate "最後の改訂でなく最初を採る" "いまの版は、最後の改訂" \
    'return revs[max(revs)] if revs else []' 'return revs[min(revs)] if revs else []'
mutate "改訂が無いときに例外で止まる" "改訂が無ければ、空" \
    'return revs[max(revs)] if revs else []' 'return revs[max(revs)]'
mutate "同じフォルダの onestore.py を import で読み込む" "別の場所から実行しても、同じフォルダの onestore.py を読める" \
    'at = Path(__file__).resolve().parent / f"{name}.py"' 'at = Path(f"{name}.py")'
mutate "onestore.py が無いときに通知せずに進む" "onestore.py が無ければ、その旨を表示する（トレースバックではなく）" \
    'if not at.is_file():
        sys.exit(f"{at} がありません（`git pull` は済んでいますか）。")' 'pass'
mutate "見出しをレベルに合わせない" "深い見出しもレベルに合わせる" \
    'return "#" * min(int(style[1:]), 6)' 'return "#" * min(1, 6)'
mutate "見出しのレベルの上限を設けない" "見出しはレベル 6 まで" \
    'min(int(style[1:]), 6)' 'int(style[1:])'
mutate "箇条書きのマークを太字の中に入れる" "箇条書きのマークは、太字の外" \
    'body = linked(line["text"].strip(), line)
    if line.get("bold"):
        body = f"**{body}**"' 'body = linked(line["text"].strip(), line)
    if line.get("bold"):
        body = body'
mutate "日付の行も本文に混ぜる" "0x1CB5 の行は本文に混ぜない" \
    'if p.get(P_IS_DATE) or p.get(P_IS_TIME) or p.get(P_IS_BOILER):
        return None' 'if False:
        return None'
mutate "タイトルの行も本文に混ぜる" "0x1CB4 の行は本文に混ぜない" \
    'if p.get(P_IS_TITLE):
        return None' 'if False:
        return None'
mutate "空の行も残す" "空の行は除く" \
    'if not text.strip():
        return None' 'if False:
        return None'
mutate "ページの上の位置の順に並べない" "並びは上から下・左から右" \
    'lines.sort(key=lambda l: (l["y"], l["x"]))' 'pass'
# CAB を自前で展開する（依頼 617）
mutate "CAB でなくても読み込む" "CAB でなければ、理由を返す" \
    'if len(d) < 36 or d[:4] != b"MSCF":
        return None, "CAB ではない"' 'if False:
        return None, "CAB ではない"'
mutate "ファイルの数をフォルダの数と取り違える" "フォルダの数ではなくファイルの数を読む" \
    'n_folders, n_files, flags = struct.unpack("<HHH", d[26:32])' \
    'n_files, n_folders, flags = struct.unpack("<HHH", d[26:32])'
mutate "名前を cp932 から先に試して読む（漢字が文字化けする）" "目録の名前を読む（フラグなしの UTF-8（OneNote の形式））" \
    'for enc in (("utf-8",) if attribs & _A_NAME_IS_UTF else ("utf-8", "cp932", "cp1252")):' \
    'for enc in (("utf-8",) if attribs & _A_NAME_IS_UTF else ("cp932", "cp1252", "utf-8")):'
mutate "CAB の中のフォルダを捨てる" "セクショングループはフォルダのまま（無圧縮）" \
    'files.append({"name": cab_name(raw, attribs).replace(chr(92), "/"),' \
    'files.append({"name": cab_name(raw, attribs).split(chr(92))[-1],'
mutate "MSZIP で前のブロックを辞書に使わない" "ブロックをまたいでも中身が一致する（MSZIP）" \
    'z = zlib.decompressobj(-15, zdict=history)' 'z = zlib.decompressobj(-15)'
mutate "MSZIP のブロックをつながない" "ブロックをまたいでも中身が一致する（MSZIP）" \
    'history = (history + out)[-32768:]' 'history = b""'
mutate "CAB の中のパスをそのまま使う" "出力先の外に書かない（.. は除く）" \
    'if not x or x in (".", ".."):' 'if not x:'
mutate "セクショングループをまとめて1階層にする" "ノートブック・グループ・セクションに分かれる" \
    'out.append((pkg.stem, parts[:-1], Path(at), Path(parts[-1]).stem))' \
    'out.append((pkg.stem, [], Path(at), Path(parts[-1]).stem))'
mutate "目次まで取り込む" ".one だけを取り出す（目次は取り込まない）" \
    'if not name.lower().endswith(".one"):
            continue' 'if False:
            continue'
mutate "セルの中の改行を捨てる（最後だけ残す）" "セルの中の改行は、空白で繋ぐ" \
    't["rows"] = [[" ".join(c) for c in r] for r in t["rows"] if r]' \
    't["rows"] = [[(c[-1] if c else "") for c in r] for r in t["rows"] if r]'
mutate "1 行目を見出しに使う（データが1行失われる）" "見出しの行は空で置く" \
    'out = ["|" + "  |" * width, "|" + " --- |" * width]' \
    'out = ["| " + " | ".join(rows.pop(0)) + " |", "|" + " --- |" * width]'
mutate "セルの数を行ごとに揃えない" "セルの数を、行ごとに揃える" \
    'for c in r] + [""] * (width - len(r)) for r in rows]' \
    'for c in r] for r in rows]'
mutate "表の中の文字を本文にも出す" "表の中の文字は、本文に二度出さない" \
    'skip.add(id(o))' \
    'pass'
mutate "Page の無い空間もページにする" "Page の無い空間は、ページにしない（空のノートを作らない）" \
    'if not any(o["jcid"] == JC_PAGE for o in whole):
            continue' 'if False:
            continue'
# 改訂を重ねる（依頼 617）
mutate "最後の改訂だけで Page を探す" "最後の改訂に Page が無くても、取りこぼさない" \
    'if not any(o["jcid"] == JC_PAGE for o in whole):' \
    'if not any(o["jcid"] == JC_PAGE for o in current(revs)):'
mutate "古い版を新しい版より優先する" "同じ OID は新しいほうを採る" \
    'got[o["oid"]] = o' 'got.setdefault(o["oid"], o)'
mutate "改訂を新しい順に重ねる" "同じ OID は新しいほうを採る" \
    'for n in sorted(revs):' 'for n in sorted(revs, reverse=True):'
mutate "本文が空でも前の改訂から取得し直さない" "前の改訂の本文を取得する" \
    'if not _has_body(pg):' 'if False:'
mutate "タイトルを本文の代わりに数える" "前の改訂の本文を取得する" \
    'return bool(pg["lines"] or pg["tables"] or pg["images"])' \
    'return bool(pg["lines"] or pg["tables"] or pg["images"] or pg["title"])'
mutate "前書きを古いほうから採る" "タイトルはいちばん新しいものを採る" \
    'meta = None
    for o in objs:
        if o["jcid"] == JC_PAGEMETA:
            meta = o' \
    'meta = next((o for o in objs if o["jcid"] == JC_PAGEMETA), None)
    if False:
        pass'
mutate "同じ行を二度並べる" "同じ場所の同じ文字は一つにまとめる" \
    'if key in seen:
            continue' 'if False:
            continue'
# 進み具合の表示（依頼 617）
mutate "何番目かを表示しない" "処理中のセクションが何番目かを数字で表示する" \
    'log.info("[%d/%d] %s：%d ページ", n, len(sections),' \
    'log.info("%d/%d %s：%d ページ", n, len(sections),'
mutate "0 ページでも警告を出さない" "1 ページも取り込めなければ、形式による理由を表示する" \
    'log.warning("%s から 1 ページも取得できませんでした（%s）", sec, what)' 'pass'
mutate "参照先の一覧を読み飛ばす" "参照は、先頭の一覧から参照先を受け取る" \
    'oids = [struct.unpack("<I", b[4 + k * 4:8 + k * 4])[0]
            for k in range(cnt) if 8 + k * 4 <= len(b)]' 'oids = []'
mutate "参照に参照先を割り当てない" "参照は、先頭の一覧から参照先を受け取る" \
    'out[pid] = ("ref", oids.pop(0) if oids else None)' 'out[pid] = ("ref", None)'
mutate "太字などの属性を本文からだけ読む" "太字として読み取る" \
    'f = {**p, **(style or {})}' 'f = p'
mutate "自動の色も色として出す" "自動（最後が 0xFF）は色を付けない" \
    'if v[3] != 0x00:
        return None' 'if False:
        return None'
mutate "色を青・緑・赤の順に読む" "赤・緑・青の順" \
    'return "#%02x%02x%02x" % (v[0], v[1], v[2])' 'return "#%02x%02x%02x" % (v[2], v[1], v[0])'
mutate "リンクで囲まない" "リンクはマークの中" \
    'return f"[{body}]({url})" if url else body' 'return body'
mutate "色で囲まない" "色はマークの外、文字はマークの中" \
    "return f'<span style=\"color:{c}\">{body}</span>' if c else body" 'return body'
mutate "見出しから色とリンクを落とす" "見出しにも色は付く" \
    'head = colored(linked(line["text"].strip(), line), line)' \
    'head = line["text"].strip()'
mutate "ウィンドウを表示できないのに 0 を返す" "Tk が無ければ、代わりのコマンドを表示して 1 を返す" \
    '        return 1' '        return 0'
mutate "現在とは別の Python で実行する" "実行するのは、現在動いている Python" \
    'return [sys.executable, str(HERE / "onenote2md.py"), "--out", out, where]' \
    'return ["python", str(HERE / "onenote2md.py"), "--out", out, where]'
mutate "出力先を amber のフォルダの下に作る" "amber のフォルダの下には作らない" \
    'return _docs() / "OneNote"' 'return _docs() / "amber" / "OneNote"'
mutate "CRLF で書く" "改行は LF" \
    'with open(md_path, "w", encoding="utf-8", newline="\n") as f:' \
    'with open(md_path, "w", encoding="utf-8", newline="\r\n") as f:'

restore
echo
if [ "$silent" != "0" ]; then
    echo "★ $silent 件は、壊しても検出しません。その検査は何も確認していません。"
    exit 1
fi
echo "壊した箇所を、すべて検出しました。"
