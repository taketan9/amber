//! 予定を表示する色を、予定に書いた色や予定表の色から決める（依頼 711・712）。
//! 詳しい説明: docs/source-notes.ja.md

/// 予定に選択できる 8 色の値と名前（依頼 540）。小さな表示でも区別できる色だけを持つ。
/// 青は、外部から追加した予定表の色として使うため含めない。
pub const COLORS: [(&str, &str); 8] = [
    ("#e0669c", "ローズ"),
    ("#d9a400", "アンバー"),
    ("#2f8a52", "リーフ"),
    ("#8e5cb3", "バイオレット"),
    ("#1fa3a3", "シアン"),
    ("#c0392b", "カーマイン"),
    ("#7a5c3a", "セピア"),
    ("#5a6b7f", "スレート"),
];

/// 予定を表示する色の種類。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Pick {
    /// 予定に書いてある色（`#rrggbb`）。
    Event(String),
    /// 予定が入っている予定表の色（`#rrggbb`）。
    Shelf(String),
    /// 外部から追加した予定表（青）。
    Away,
    /// 使用中の端末の予定表の色（自分の色）。
    Here,
    /// 自分のノートに書いた予定（琥珀）。
    Plan,
    /// 画面の初期設定の色を使う。
    Other,
}

impl Pick {
    /// 画面に渡す種類の名前。
    pub fn word(&self) -> &'static str {
        match self {
            Pick::Event(_) => "event",
            Pick::Shelf(_) => "shelf",
            Pick::Away => "away",
            Pick::Here => "here",
            Pick::Plan => "plan",
            Pick::Other => "other",
        }
    }

    /// 予定または予定表の色の `#rrggbb` を返す。画面の側が値を決める種類の場合は、空を返す。
    pub fn hex(&self) -> &str {
        match self {
            Pick::Event(h) | Pick::Shelf(h) => h,
            _ => "",
        }
    }
}

/// 色の名前を `#rrggbb` に変換する。表に無い名前の場合は空を返す。
pub fn hex_of(name: &str) -> &'static str {
    COLORS
        .iter()
        .find(|(_, n)| *n == name)
        .map(|(h, _)| *h)
        .unwrap_or("")
}

/// 予定を表示する色の種類を決める。`color` は予定に書いた色の名前、`shelf` は予定表の色の値である。
/// `away` は外部の予定表、`here` は端末の予定表、`plan` はノートに書いた予定かどうかを表す。
pub fn pick(color: &str, shelf: &str, away: bool, here: bool, plan: bool) -> Pick {
    if !color.is_empty() {
        let hex = hex_of(color);
        if !hex.is_empty() {
            return Pick::Event(hex.to_string());
        }
    }
    // 外部から追加した予定表は、予定表の色より先に判定し、青で表示する。
    // 青を、amber では編集できない予定の目印として使うためである。
    if away {
        return Pick::Away;
    }
    if !shelf.is_empty() {
        return Pick::Shelf(shelf.to_string());
    }
    if here {
        return Pick::Here;
    }
    if plan {
        return Pick::Plan;
    }
    Pick::Other
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 予定に書いてある色がいちばん強い() {
        let got = pick("カーマイン", "#1fa3a3", false, true, false);
        assert_eq!(got, Pick::Event("#c0392b".into()));
        assert_eq!(got.word(), "event");
        assert_eq!(got.hex(), "#c0392b");
    }

    #[test]
    fn 知らない色の名前は捨てて_予定表の色に落ちる() {
        // 表に無い色の名前は無視し、予定表の色を使う。利用者が選んでいない色で表示しないためである。
        let got = pick("すごい色", "#1fa3a3", false, true, false);
        assert_eq!(got, Pick::Shelf("#1fa3a3".into()));
    }

    #[test]
    fn 予定表の色があれば_それで塗る() {
        let got = pick("", "#e0669c", false, true, false);
        assert_eq!(got, Pick::Shelf("#e0669c".into()));
        assert_eq!(got.word(), "shelf");
    }

    #[test]
    fn 予定表の色が読めなければ_いままでの自分の色() {
        // 予定表の色を取得できない端末の予定を、自分の色で表示することを確認する（依頼 711）。
        let got = pick("", "", false, true, false);
        assert_eq!(got, Pick::Here);
        assert_eq!(got.hex(), "");
    }

    #[test]
    fn よその予定表は_予定表の色より青が強い() {
        // 青は、amber では編集できない予定の目印として使う。
        assert_eq!(pick("", "#e0669c", true, false, false), Pick::Away);
    }

    #[test]
    fn よその予定表でも_予定に書いてある色には負ける() {
        assert_eq!(pick("シアン", "", true, false, false), Pick::Event("#1fa3a3".into()));
    }

    #[test]
    fn 自分のノートに書いた予定は琥珀() {
        assert_eq!(pick("", "", false, false, true), Pick::Plan);
    }

    #[test]
    fn どれでもなければ_画面にまかせる() {
        let got = pick("", "", false, false, false);
        assert_eq!(got, Pick::Other);
        assert_eq!(got.word(), "other");
        assert_eq!(got.hex(), "");
    }

    #[test]
    fn 色の名前を_rrggbb_に変換する() {
        assert_eq!(hex_of("カーマイン"), "#c0392b");
        assert_eq!(hex_of("すごい色"), "");
    }

    #[test]
    fn 八色に同じものが二つ無い() {
        for (i, (h, n)) in COLORS.iter().enumerate() {
            for (h2, n2) in COLORS.iter().skip(i + 1) {
                assert_ne!(h, h2, "同じ色が二つあります");
                assert_ne!(n, n2, "同じ名前が二つあります");
            }
        }
    }
}
