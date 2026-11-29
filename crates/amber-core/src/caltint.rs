//! **予定を表示する色**を決める（依頼 711・712）。
//!
//! 本人の依頼は次のとおり。
//! 「ただ、全部同じ色に見えるな・・・。各カレンダーの色をセットできる
//! ようにすると、僕と妻のカレンダーの色を分けれるよね？」
//!
//! 予定表の色を使わない場合、端末にある予定表がいくつあっても**すべて 1 色**
//! （「自分の色」）で表示され、家族の予定も、自分の予定も、祝日も区別できない。
//!
//! # 色を決める優先順位
//!
//! 1. **その予定に書いてある色**。メモ欄の最後の行の `#色:カーマイン`、
//!    またはノートの front matter の `color:` である。人が 1 つの予定に指定した色なので、
//!    いちばん優先する
//! 2. **その予定表の色**（依頼 711）。iPhone が持っている色をそのまま使う。
//!    カレンダーアプリに表示される色とそろうため、設定を何も変更しなくても
//!    家族の予定と区別できる。amber の設定で上書きもできる
//! 3. 外部から追加したカレンダーの予定は、青
//! 4. この端末の予定表で、色を取得できなかったものは、「自分の色」
//! 5. 自分のノートに書いた予定は、琥珀
//! 6. それ以外は、画面の初期設定の色
//!
//! **3 以降は 2 を追加する前と同じ決まりである。** そのため、予定表の色を取得できない
//! 場合は、2 を追加する前と同じ表示になる。
//!
//! # 3 以降では色の値そのものを返さない
//!
//! 3・4・5 でどの色を使うかは**画面が決める**。青も琥珀も、明るいテーマと
//! 暗いテーマで異なる濃さにする必要があり、core で `#rrggbb` に決めると、
//! 暗いテーマで読めなくなるため。core が返すのは「どの種類の色で表示するか」だけである。
//!
//! # 8 色の名前
//!
//! `#色:カーマイン` の「カーマイン」を `#c0392b` に変換するのは、このモジュールの役割である。
//! **同じ表が iPhone 版とデスクトップ版にもある**（色を選択する丸いボタンを並べるため）。
//! 3 つの表が一致しているかは `scripts/colors-test.js` が確認している。

/// 選択できる色。**名前で指定できる 8 色**とする（依頼 540・本人が名前を決めた）。
///
/// **10 色から 2 色を除いた**（本人の判断）。青は水色と、オレンジは赤と似ており、
/// 小さな 1 行の表示では区別できないため。
///
/// **青を除いたため、青は外部の予定表だけの色になった。** 人のタグに青が
/// 使われないため、青い予定は「自分では修正できない予定」だと判断できる。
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
    /// その予定に書いてあった色。
    Event(String),
    /// その予定表の色。
    Shelf(String),
    /// 外部から追加した予定表（青）。
    Away,
    /// この端末の予定表（自分の色）。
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

    /// 色が決まっている場合は、その `#rrggbb` を返す。決まっていない場合は空を返す。
    pub fn hex(&self) -> &str {
        match self {
            Pick::Event(h) | Pick::Shelf(h) => h,
            _ => "",
        }
    }
}

/// 色の名前を `#rrggbb` に変換する。表に無い名前の場合は空を返す。
///
/// **表に無い名前を無視する**のは、意図しない色で表示するより、通常の色で表示するほうが
/// よいため。人がメモ欄に `#色:すごい色` と書いていても、それは人が書いた文字として扱う。
pub fn hex_of(name: &str) -> &'static str {
    COLORS
        .iter()
        .find(|(_, n)| *n == name)
        .map(|(h, _)| *h)
        .unwrap_or("")
}

/// `#rrggbb` を色の名前に変換する。表に無い色は、その `#rrggbb` のまま返す
/// （画面は `#rrggbb` のままでも表示できるため）。
pub fn name_of(hex: &str) -> String {
    COLORS
        .iter()
        .find(|(h, _)| *h == hex)
        .map(|(_, n)| n.to_string())
        .unwrap_or_else(|| hex.to_string())
}

/// その予定を表示する色の種類を決める。
///
/// - `color`: その予定に書いてあった色の名前（無ければ空）
/// - `shelf`: その予定が入っている予定表の色（`#rrggbb`・取得できなければ空）
/// - `away`: 外部から追加したカレンダーの予定か
/// - `here`: この端末の予定表の予定か
/// - `plan`: 自分のノートに書いた予定か
pub fn pick(color: &str, shelf: &str, away: bool, here: bool, plan: bool) -> Pick {
    if !color.is_empty() {
        let hex = hex_of(color);
        if !hex.is_empty() {
            return Pick::Event(hex.to_string());
        }
    }
    // **外部の予定表を先に判定する。** 外部の予定表は amber が予定表として持っていないため、
    // 色を上書きする方法が無く、青は「自分では修正できない予定」の印にしてあるため。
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
        // 意図しない色で表示するより、通常の色で表示するほうがよいため、表に無い名前は無視する。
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
        // **予定表の色の追加によって、従来の表示を変えないことを確認する。** 色を取得できない端末では、
        // 依頼 711 の前とまったく同じ表示になる。
        let got = pick("", "", false, true, false);
        assert_eq!(got, Pick::Here);
        assert_eq!(got.hex(), "");
    }

    #[test]
    fn よその予定表は_予定表の色より青が強い() {
        // 青は「自分では修正できない予定」の印である。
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
    fn 色の名前と_rrggbb_を行き来できる() {
        assert_eq!(hex_of("カーマイン"), "#c0392b");
        assert_eq!(hex_of("すごい色"), "");
        assert_eq!(name_of("#c0392b"), "カーマイン");
    }

    #[test]
    fn 知らない_rrggbb_は_そのまま返す() {
        // 予定表の色は iPhone が持っている色で、8 色の表には無い。
        assert_eq!(name_of("#123456"), "#123456");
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
