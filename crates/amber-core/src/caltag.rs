//! 予定のメモ欄の最後の行にある、タグ（誰の用事か）・色・通知の設定を読み書きする。
//! 詳しい説明: docs/source-notes.ja.md

/// メモの改行コードを返す。
/// Windows や Exchange で作成されたメモを LF で書き戻すと、編集していない行まで差分になる。
fn newline(notes: &str) -> &'static str {
    if notes.contains("\r\n") { "\r\n" } else { "\n" }
}

/// 空白で区切ったすべての語が、`#` と 1 文字以上の名前でできている行かどうかを判定する。
/// 語の無い空行は、タグだけの行ではない。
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

/// メモ欄の最後の行に書く情報。誰の用事か・色・全員に通知するかを持つ（依頼 701・702）。
/// 予定と一緒に保存されるため、同期した相手の amber でも同じ色と通知になる。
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

/// 予定に付いているタグを、`#` を外して、書いてある順に返す。同じタグは 1 つにまとめる。
/// `#色:…` のような、amber が書いた情報は含まない。
pub fn tags(notes: &str) -> Vec<String> {
    marks(notes).tags
}

/// タグの行を除いた、利用者が書いた文章を返す。
pub fn body(notes: &str) -> &str {
    let (end, _) = split(notes);
    notes[..end].trim_end_matches(['\r', '\n'])
}

/// タグの行だけを書き換えたメモを返す。タグの行が無い場合は、本文の後ろに空行を 1 つ入れて追加する。
/// 書く情報が無い場合は、タグの行を削除する。
pub fn set(notes: &str, tags: &[String]) -> String {
    // タグだけを変更した際に色と通知の設定が消えないように、現在の値を残す。
    let mut m = marks(notes);
    m.tags = tags.to_vec();
    set_marks(notes, &m)
}

/// タグ・色・全員に通知するかをまとめて書き換えたメモを返す。何も無い場合は、タグの行を削除する。
/// 利用者が読む人の名前を先に、amber が使う色と通知の設定を後に書く。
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
        // amber が使うキー（`色:` など）で始まる名前は、読み直すと色や通知の設定になるため書かない。
        if name.starts_with(COLOR_KEY) || name.starts_with(ALARM_KEY) {
            continue;
        }
        seen.push(name);
        words.push(format!("#{name}"));
    }
    for (key, value) in [(COLOR_KEY, &m.color), (ALARM_KEY, &m.alarm_all)] {
        let Some(v) = value.as_deref() else { continue };
        let v = v.trim();
        // 空白を含む値は、読み直すときに途中で区切られるため書かない。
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
        // `#` を含む文章を、タグの行として扱わないことを確認する。
        assert!(tags("#1 の件、よろしく").is_empty());
        assert!(tags("明日は #太郎 の参観日です").is_empty());
        assert!(tags("# 見出し").is_empty());
        assert!(tags("#").is_empty());
        assert_eq!(body("#1 の件、よろしく"), "#1 の件、よろしく");
    }

    #[test]
    fn 裸のハッシュは人の書いた文字なので残す() {
        // `#` だけの行を、利用者が書いた文字として残すことを確認する。
        // `tags()` はどちらの判定でも空を返すため、`body()` で確認する。
        assert_eq!(body("#"), "#");
        assert_eq!(body("本文\n\n#"), "本文\n\n#");
        assert_eq!(set("#", &v(&["太郎"])), "#\n\n#太郎");
    }

    #[test]
    fn 空行はタグ行ではない() {
        // 呼び出し側が空行を除いていない場合も、空行をタグの行と判定しないことを確認する。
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
        // CRLF で作成されたメモを、CRLF のまま返すことを確認する。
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
        // 空白を含む名前は、読み直すときに途中で区切られるため書かない。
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
        // 書いた内容を読み直すと元に戻り、色と通知の設定がタグに混ざらないことを確認する。
        let got = marks(&out);
        assert_eq!(got, m);
        assert_eq!(tags(&out), v(&["太郎"]), "色は人の名前ではない");
        assert_eq!(body(&out), "駅前で待ち合わせ。");
    }

    #[test]
    fn 知らない鍵は_人の名前として残す() {
        // `#担当:次郎` のような知らないキーは、利用者が書いたタグとして残す。
        let got = marks("#太郎 #担当:次郎 #色:シアン");
        assert_eq!(got.tags, v(&["太郎", "担当:次郎"]));
        assert_eq!(got.color.as_deref(), Some("シアン"));
        assert_eq!(got.alarm_all, None);
    }

    #[test]
    fn タグだけを渡す呼び出しで_色が落ちない() {
        // タグだけを変更しても、色と通知の設定が残ることを確認する。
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
