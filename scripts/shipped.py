#!/usr/bin/env python3
"""デスクトップ版に配布していない変更が、溜まっていないかを確認する。

**iPhone 版はケーブルで、デスクトップ版はリリースで配布する。** 配布の経路が
異なるため、片方だけが新しくなることがある。たとえば iPhone 版だけを更新し続けると、
デスクトップ版の利用者には、修正したはずの不具合が直っていないように見える。

**手順として覚えておく決まりにしない。** 「iPhone 版を入れる際はデスクトップ版も上げる」を
決まりとして書いても、忘れた場合に誰も警告を出さないため。このスクリプトが件数を数える。

版のタグを付けるのは **Taketan** なので、このスクリプトは版を上げない。
**溜まっている件数を表示する**だけである。

    python3 scripts/shipped.py
"""
import subprocess
import sys

# 件数がこの値を超えた場合は、終了コード 1 で終わる。**日数ではなく件数で数える。**
# 1日に20件のコミットが入る日もあれば、1週間コミットが無い週もあるため、
# デスクトップ版に影響する変更の件数のほうが、配布の要否の判断に近い。
LIMIT = 10

# デスクトップ版に配布されるフォルダ。README や PLANS だけの変更は数えない。
# 意味の無い警告を出し続けると、利用者が警告を読まなくなるため。
WATCH = ("gui/", "crates/", "packaging/")


def run(*args):
    return subprocess.run(args, capture_output=True, text=True).stdout.strip()


def main():
    tag = run("git", "describe", "--tags", "--abbrev=0", "--match", "v*")
    if not tag:
        print("版のタグがまだありません。最初のタグは `git tag v0.1.0` で作成してください。")
        return 0

    commits = run("git", "rev-list", f"{tag}..HEAD", "--", *WATCH).splitlines()
    n = len(commits)
    when = run("git", "log", "-1", "--format=%ad", "--date=format:%m/%d %H:%M", tag)

    if n == 0:
        print(f"デスクトップ版には、すべての変更を配布済みです（{tag} ・ {when}）。")
        return 0

    print(f"デスクトップ版に配布していない変更が {n} 件あります（現在のタグは {tag} ・ {when}）。")
    for c in commits[:5]:
        print("  " + run("git", "log", "-1", "--format=%h %s", c))
    if n > 5:
        print(f"  ほか {n - 5} 件")

    if n <= LIMIT:
        return 0

    print()
    print(f"**{LIMIT} 件を超えました。** デスクトップ版は、タグを付けた版だけが配布されます。")
    print("そのため、修正したはずの不具合が、利用者には直っていないように見えます。")
    print("版を上げるかどうかは Taketan が決めます。Taketan に確認してください。")
    print("  git tag v?.?.? && git push origin v?.?.?")
    return 1


if __name__ == "__main__":
    sys.exit(main())
