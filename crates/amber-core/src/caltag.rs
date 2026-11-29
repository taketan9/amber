//! **予定のメモ欄に置くタグ**（誰の用事か）を読み書きする。
//!
//! グループカレンダーの予定に「太郎の用事」「次郎の用事」のような印を付けるために使う。
//! タグは**メモ欄のいちばん最後の、タグだけの行**に置く。
//!
//! # タイトルではなくメモ欄に置く理由
//!
//! タイトルに `#太郎` と書くと、Google カレンダーを他の人に見られたときに**氏名が
//! 画面に表示される**ため。メモ欄であれば月の表には表示されず、予定を開いた人にだけ表示される。
//!
//! # amber の中に対応表を持たない理由
//!
//! 予定を指す ID が信頼できないため。EventKit の `eventIdentifier` は端末ごとに
//! 異なる値になりうる。端末をまたいでそろう `calendarItemExternalIdentifier` は、
//! **繰り返し予定のすべての回で同じ値**になる（「毎週水曜の当番のうち、今週だけ
//! 次郎」を表せない）。作り直された予定では対応表の行がどの予定にも対応しなくなり、
//! **対応が壊れても画面には何も表示されない**。つまり、タグが通知されずに失われる。
//!
//! メモ欄に書けば、タグは**予定そのものと一緒に保存される**。端末を替えても、
//! アプリを替えてもタグは残り、ID の問題が発生しない。
//!
//! # 人が書いた文章は変更しない
//!
//! メモ欄は人が文章を書く場所でもある。そのため、**読み取りも書き換えも、
//! いちばん最後の一行だけ**を対象にする。最後の行が「タグだけの行」でなければ、この予定に
//! タグは無いとする。本文の途中にある `#1 の件` をタグとして読み取らないための決まりでもある。
//! 行の途中を対象にすると、人の文章がタグとして読まれるため。
//!
//! 例外として、core が削除するのは**末尾の空行**だけである。タグ行を置ける場所が末尾しか無く、
//! 空行を残したままだと「最後の行」が二通りに解釈できてしまうため。
//!
//! # 呼び出し側への注意：書き戻す前に元の文字列と比較すること
//!
//! `set` は**常に整形した文字列を返す。** 末尾の空行が削除されるため、タグが
//! 何も変わっていなくても元の文字列と一字異なることがある。それをそのまま保存すると
//! **編集していない予定の更新時刻が変わる**。
//!
//! 更新時刻が変わると、同期先には「相手が編集した」と見えるため、呼び出し側は、
//! **`set` の返り値が元の文字列と同じなら書き込まない**。core では判断できない。
//! 何が「元の文字列」かを知っているのは、予定を持っている呼び出し側であるため。

/// 改行コードを返す。**元のメモに合わせて返す。** Windows や Exchange で作成された
/// メモを LF で書き戻すと、編集していない行まで差分になるため。
fn newline(notes: &str) -> &'static str {
    if notes.contains("\r\n") { "\r\n" } else { "\n" }
}

/// その行が「タグだけの行」かを判定する。
///
/// 空白で区切ったどの語も `#` で始まり、`#` のあとに 1 文字以上ある行をタグ行とする。
/// 語が 1 つも無い行（空行）は**タグ行ではない**。
fn only_tags(line: &str) -> bool {
    let mut any = false;
    for word in line.split_whitespace() {
        any = true;
        let rest = match word.strip_prefix('#') {
            Some(r) => r,
            None => return false,
        };
        if rest.is_empty() {
            return false;
        }
    }
    any
}

/// メモを「人の文章」と「タグ行」に分ける。
///
/// 返り値は (本文の終わりの位置, タグ行) とする。本文はメモの先頭からその位置までである。
fn split(notes: &str) -> (usize, Option<&str>) {
    let mut lines: Vec<(usize, &str)> = Vec::new();
    let mut at = 0usize;
    for line in notes.split('\n') {
        let clean = line.strip_suffix('\r').unwrap_or(line);
        lines.push((at, clean));
        at += line.len() + 1;
    }
    // 末尾の空行を除いて、内容のある最後の行を探す。
    let last = lines.iter().rposition(|(_, l)| !l.trim().is_empty());
    match last {
        Some(i) if only_tags(lines[i].1) => (lines[i].0, Some(lines[i].1)),
        Some(i) => (lines[i].0 + lines[i].1.len(), None),
        None => (0, None),
    }
}

/// メモ欄の最後の行に置ける情報。**誰の用事か**のほかに、**色**と
/// **全員に通知するか**を持つ（依頼 701・702・本人が甲の案を選択した）。
///
/// # 同じ 1 行に置く理由
///
/// 行を増やすと「どちらの行が新しいか」を決める必要が生じるため。1 行であれば、
/// 読み取り・書き込み・削除が従来と同じ 1 か所で済む。
///
/// # 人の名前と、amber が置いた情報の区別
///
/// amber が置く情報は `#色:カーマイン` のように `:` の前にキーを書く。読み取るときは、**amber が知っている
/// キーだけを読み取り、知らないキーのタグは人の名前として残す。** 人が `#A:B` と
/// 書いていた場合、それは人が書いた文字であるため。逆の扱いにすると、人のタグが通知されずに
/// 失われる。
///
/// # Google カレンダーの画面に表示されることを承知の上で置いている
///
/// この行は Google カレンダーの画面にも表示される。それでもメモ欄に置くと本人が
/// 決めた。**色と通知が予定そのものと一緒に保存される**ため、
/// 同期した相手の amber でも同じ色・同じ通知になる。amber の中に対応表を
/// 持つ案は採用しなかった（モジュールの冒頭に書いた ID の問題と同じ理由）。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Marks {
    /// 誰の用事か。
    pub tags: Vec<String>,
    /// 色の名前（`カーマイン` など）。
    pub color: Option<String>,
    /// 全員に通知する場合の、何分前かを表す言葉（`10分前` など）。
    /// 分の数値への変換は `crate::note::alarm_minutes` が行う。
    pub alarm_all: Option<String>,
}

/// 色のキー。
const COLOR_KEY: &str = "色:";
/// 全員に通知するかのキー。
const ALARM_KEY: &str = "全員に通知:";

/// メモ欄の最後の行を読み取る。
pub fn marks(notes: &str) -> Marks {
    let (_, line) = split(notes);
    let mut out = Marks::default();
    let Some(line) = line else { return out };
    for word in line.split_whitespace() {
        let rest = word.trim_start_matches('#');
        if let Some(v) = rest.strip_prefix(COLOR_KEY) {
            if out.color.is_none() && !v.is_empty() {
                out.color = Some(v.to_string());
            }
            continue;
        }
        if let Some(v) = rest.strip_prefix(ALARM_KEY) {
            if out.alarm_all.is_none() && !v.is_empty() {
                out.alarm_all = Some(v.to_string());
            }
            continue;
        }
        if !rest.is_empty() && !out.tags.iter().any(|t| t == rest) {
            out.tags.push(rest.to_string());
        }
    }
    out
}

/// この予定に付いているタグ。**`#` は外して返す。**
///
/// 同じタグが 2 回書いてあれば、最初の 1 つだけを返す。順番は書いてある順とし、
/// 並べ替えない（人が並べた順に意味があることがあるため）。
/// **amber が置いた情報（`#色:…`）は含まない。**
pub fn tags(notes: &str) -> Vec<String> {
    marks(notes).tags
}

/// タグ行を除いた、**人が書いた文章**を返す。
pub fn body(notes: &str) -> &str {
    let (end, _) = split(notes);
    notes[..end].trim_end_matches(['\r', '\n'])
}

/// タグを書き換える。**変更するのはタグ行だけである。**
///
/// - タグが空の場合は、タグ行を削除する（本文だけが残る）。
/// - タグ行が既にある場合は、置き換える。
/// - タグ行が無い場合は、本文のうしろに**空行を 1 つ入れて**追加する。
/// - 本文が空の場合は、タグ行だけを返す（先頭に空行を入れない）。
pub fn set(notes: &str, tags: &[String]) -> String {
    // **色と通知は、そのまま残す。** タグだけを渡す呼び出し（デスクトップ版の `caltagset`）があり、
    // その呼び出しで色が消えると、**人を 1 人追加しただけで、同期した全員の画面で色が消える**ため。
    let mut m = marks(notes);
    m.tags = tags.to_vec();
    set_marks(notes, &m)
}

/// タグ・色・全員に通知するかを、まとめて書き換える。
///
/// 並べる順は**人の名前が先、amber が置く情報があと**とする。読むのは人であり、
/// 知りたい情報が先頭にあるほうが読みやすいため。何も無ければ、その行ごと削除する。
pub fn set_marks(notes: &str, m: &Marks) -> String {
    let nl = newline(notes);
    let body = body(notes);
    let mut words: Vec<String> = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for t in &m.tags {
        let name = t.trim().trim_start_matches('#').trim();
        if name.is_empty() || name.contains(char::is_whitespace) || seen.contains(&name) {
            continue;
        }
        // **amber のキーと同じ形の名前は書かない。** 書くと、読み直したときに
        // 人の名前が色として読み取られるため。
        if name.starts_with(COLOR_KEY) || name.starts_with(ALARM_KEY) {
            continue;
        }
        seen.push(name);
        words.push(format!("#{name}"));
    }
    for (key, value) in [(COLOR_KEY, &m.color), (ALARM_KEY, &m.alarm_all)] {
        let Some(v) = value.as_deref() else { continue };
        let v = v.trim();
        // **空白を含む値は書かない。** 空白で区切って読み取るため、書くと
        // 正しく読み直せない。壊れた行を通知せずに書くより、その値を除外する。
        if v.is_empty() || v.contains(char::is_whitespace) {
            continue;
        }
        words.push(format!("#{key}{v}"));
    }
    if words.is_empty() {
        return body.to_string();
    }
    let line = words.join(" ");
    if body.is_empty() {
        line
    } else {
        format!("{body}{nl}{nl}{line}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(names: &[&str]) -> Vec<String> {
        names.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn タグだけの最終行がタグ行になる() {
        let memo = "買い物のあと、駅前で待ち合わせ。\n保険証を忘れずに。\n\n#太郎 #次郎";
        assert_eq!(tags(memo), v(&["太郎", "次郎"]));
        assert_eq!(body(memo), "買い物のあと、駅前で待ち合わせ。\n保険証を忘れずに。");
    }

    #[test]
    fn ハッシュを含むだけの文はタグ行ではない() {
        // **この判定を誤ると、人の文章がタグとして扱われる。**
        assert!(tags("#1 の件、よろしく").is_empty());
        assert!(tags("明日は #太郎 の参観日です").is_empty());
        assert!(tags("# 見出し").is_empty());
        assert!(tags("#").is_empty());
        assert_eq!(body("#1 の件、よろしく"), "#1 の件、よろしく");
    }

    #[test]
    fn 裸のハッシュは人の書いた文字なので残す() {
        // **`tags()` の確認だけでは足りない。** `#` を「タグ行」と判定しても、
        // 名前が空なので `tags()` は空を返し、正しい場合と区別できない。
        // 違いが現れるのは `body()` で、人が書いた 1 文字を削除するかどうかを確認する。
        assert_eq!(body("#"), "#");
        assert_eq!(body("本文\n\n#"), "本文\n\n#");
        assert_eq!(set("#", &v(&["太郎"])), "#\n\n#太郎");
    }

    #[test]
    fn 空行はタグ行ではない() {
        // 現在は空行を先に除外してから呼び出しているが、**呼び出し側の処理に
        // 依存しない。** 除外する場所が変わると、空行がタグ行として扱われるため。
        assert!(!only_tags(""));
        assert!(!only_tags("   "));
        assert!(only_tags("#太郎"));
    }

    #[test]
    fn メモが無ければタグも無い() {
        assert!(tags("").is_empty());
        assert!(tags("   \n\n  ").is_empty());
        assert_eq!(body(""), "");
    }

    #[test]
    fn メモ全体がタグ行一行のこともある() {
        assert_eq!(tags("#太郎"), v(&["太郎"]));
        assert_eq!(body("#太郎"), "");
    }

    #[test]
    fn タグを書いても_人が書いた内容には触らない() {
        let memo = "買い物のあと、駅前で待ち合わせ。\n保険証を忘れずに。";
        let out = set(memo, &v(&["太郎"]));
        assert_eq!(out, "買い物のあと、駅前で待ち合わせ。\n保険証を忘れずに。\n\n#太郎");
        assert_eq!(body(&out), memo);
    }

    #[test]
    fn 書き直すとタグ行だけが置き換わる() {
        let memo = "保険証を忘れずに。\n\n#太郎 #次郎";
        let out = set(memo, &v(&["花子"]));
        assert_eq!(out, "保険証を忘れずに。\n\n#花子");
        // 2 回書いても増えないことを確認する。
        assert_eq!(set(&out, &v(&["花子"])), out);
    }

    #[test]
    fn タグを空にすると_その行と直前の空行も消える() {
        let memo = "保険証を忘れずに。\n\n#太郎";
        assert_eq!(set(memo, &[]), "保険証を忘れずに。");
        // 元々タグ行が無ければ、何も変わらないことを確認する。
        assert_eq!(set("保険証を忘れずに。", &[]), "保険証を忘れずに。");
        assert_eq!(set("", &[]), "");
    }

    #[test]
    fn 空のメモに付けたタグは_それだけで成り立つ() {
        assert_eq!(set("", &v(&["太郎"])), "#太郎");
        assert_eq!(set("   ", &v(&["太郎"])), "#太郎");
    }

    #[test]
    fn タグ行の形は往復しても変わらない() {
        // テキスト → タグ → テキスト → タグ と変換して、同じ文字列に戻ることを確認する。
        for memo in [
            "",
            "#太郎",
            "本文だけ",
            "本文\n\n#太郎 #次郎",
            "本文\n二行目\n\n#家族",
        ] {
            let got = tags(memo);
            assert_eq!(set(memo, &got), memo.trim_end().to_string(), "{memo:?}");
        }
    }

    #[test]
    fn メモの末尾の改行は保たれる() {
        // **Exchange や Windows で作成されたメモを LF で書き戻さない。**
        // 編集していない行まで差分になるため。
        let memo = "保険証を忘れずに。\r\n二行目。";
        assert_eq!(set(memo, &v(&["太郎"])), "保険証を忘れずに。\r\n二行目。\r\n\r\n#太郎");
        assert_eq!(tags("本文\r\n\r\n#太郎 #次郎"), v(&["太郎", "次郎"]));
        assert_eq!(body("本文\r\n\r\n#太郎"), "本文");
    }

    #[test]
    fn 同じ名前を二度書いてもタグは一つ() {
        assert_eq!(tags("#太郎 #太郎 #次郎"), v(&["太郎", "次郎"]));
        assert_eq!(set("", &v(&["太郎", "太郎"])), "#太郎");
    }

    #[test]
    fn 書くときの先頭のハッシュは省ける() {
        // 呼び出し側が `#太郎` と渡しても `太郎` と渡しても、同じ結果になることを確認する。
        assert_eq!(set("", &v(&["#太郎"])), "#太郎");
        assert_eq!(set("", &v(&["  太郎  "])), "#太郎");
    }

    #[test]
    fn 空白を含む名前はタグにならない() {
        // 空白で区切って読み取るため、空白を含む名前は**書けない**。
        // 壊れた行を通知せずに書くより、その名前を除外する。
        assert_eq!(set("", &v(&["山田 太郎"])), "");
        assert_eq!(set("", &v(&["太郎", "山田 太郎"])), "#太郎");
    }

    #[test]
    fn 色と全員通知は_人の名前と同じ行に並ぶ() {
        // 依頼 701・702（甲）。人の名前が先、amber が置く情報があとになることを確認する。
        let m = Marks {
            tags: v(&["太郎"]),
            color: Some("カーマイン".into()),
            alarm_all: Some("10分前".into()),
        };
        let out = set_marks("駅前で待ち合わせ。", &m);
        assert_eq!(out, "駅前で待ち合わせ。\n\n#太郎 #色:カーマイン #全員に通知:10分前");
        // 読み直すと同じ内容に戻り、**人の名前に amber の情報が混ざらない**ことを確認する。
        let got = marks(&out);
        assert_eq!(got, m);
        assert_eq!(tags(&out), v(&["太郎"]), "色は人の名前ではない");
        assert_eq!(body(&out), "駅前で待ち合わせ。");
    }

    #[test]
    fn 知らない鍵は_人の名前として残す() {
        // **人が `#A:B` と書いていた場合、それは人が書いた文字として扱う。**
        // 逆の扱いにすると、人のタグが通知されずに失われるため。
        let got = marks("#太郎 #担当:次郎 #色:シアン");
        assert_eq!(got.tags, v(&["太郎", "担当:次郎"]));
        assert_eq!(got.color.as_deref(), Some("シアン"));
        assert_eq!(got.alarm_all, None);
    }

    #[test]
    fn タグだけを渡す呼び出しで_色が落ちない() {
        // **この試験が失敗する場合、人を 1 人追加しただけで、同期した全員の画面で色が消える。**
        // デスクトップ版の `caltagset` はタグだけを渡すため。
        let memo = "本文\n\n#太郎 #色:カーマイン #全員に通知:30分前";
        let out = set(memo, &v(&["太郎", "花子"]));
        assert_eq!(out, "本文\n\n#太郎 #花子 #色:カーマイン #全員に通知:30分前");
        // タグを空にしても、色と通知は残ることを確認する（色と通知を削除するのは `set_marks`）。
        assert_eq!(set(memo, &[]), "本文\n\n#色:カーマイン #全員に通知:30分前");
    }

    #[test]
    fn 色をやめると_その言葉だけが消える() {
        let memo = "本文\n\n#太郎 #色:カーマイン";
        let out = set_marks(memo, &Marks { tags: v(&["太郎"]), ..Default::default() });
        assert_eq!(out, "本文\n\n#太郎");
        // 何も残らなければ、行ごと削除されることを確認する。
        assert_eq!(set_marks(memo, &Marks::default()), "本文");
    }

    #[test]
    fn 空白を含む色や言葉は書かない() {
        // 空白で区切って読み取るため、空白を含む値を書くと正しく読み直せない。
        let m = Marks {
            tags: Vec::new(),
            color: Some("カー マイン".into()),
            alarm_all: Some("".into()),
        };
        assert_eq!(set_marks("", &m), "");
        // キーと同じ形の名前も書かないことを確認する。書くと、読み直したときに色として読み取られるため。
        let bad = Marks { tags: v(&["色:カーマイン"]), ..Default::default() };
        assert_eq!(set_marks("", &bad), "");
    }

    #[test]
    fn 色と通知の形は往復しても変わらない() {
        for memo in [
            "#色:アンバー",
            "#全員に通知:前日",
            "本文\n\n#太郎 #色:リーフ",
            "本文\n二行目\n\n#家族 #色:シアン #全員に通知:1時間前",
        ] {
            let got = marks(memo);
            assert_eq!(set_marks(memo, &got), memo.trim_end().to_string(), "{memo:?}");
        }
    }

    #[test]
    fn 末尾の空行は消えるが_ほかは消えない() {
        // タグ行を置ける場所が末尾しか無いため、末尾の空行だけは削除する。
        assert_eq!(body("本文\n\n\n"), "本文");
        assert_eq!(set("本文\n\n\n", &v(&["太郎"])), "本文\n\n#太郎");
        // 途中の空行は、人が書いた段落の区切りなので残す。
        assert_eq!(body("一段落\n\n二段落"), "一段落\n\n二段落");
    }
}
