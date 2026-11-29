//! **予定表の一覧に表示する名前**を作る（依頼 705）。
//!
//! カレンダーの表示設定には、「ファミリー（iCloud）」のような行が並ぶ。
//! 括弧の中には予定表の提供元（アカウント）を表示する。提供元を書かないと、
//! iCloud の予定表も Gmail の予定表も端末の中だけの予定表も同じ表示になり、
//! どの予定表がどのカレンダーかを利用者が区別できないため。
//!
//! # 提供元の名前は、呼び出し側が渡す文字列を使う
//!
//! EventKit は予定表ごとに提供元を持っている（`EKSource.title`）。
//! Google のアカウントは「Gmail」、祝日のような購読は「その他」になる。
//! **core では言い換えない。** 利用者が設定アプリで見ている文字と、amber が
//! 表示する文字をそろえるため。
//!
//! **ただし、端末の中だけの予定表に対して、API は「Default」を返す**（依頼 710）。
//! 設定アプリは同じ予定表を「このiPhone」と表示するため、API の文字は利用者に表示できない。
//! **この予定表だけは、呼び出し側（`Phone.swift` / `amber-cal.swift`）が言い換えて渡す。**
//! 呼び名が端末ごとに異なるため、core では決められない。
//! つまり、この関数が受け取る文字は、既に利用者に表示できる文字になっている。
//!
//! # 同じ名前の予定表は、1 行にまとめる
//!
//! 「誕生日」は iCloud にも Gmail にもある。amber は予定表を**名前で
//! 指定している**（`here:誕生日`）ため、1 行に 1 つの名前しか置けない。
//! そのため、提供元を 2 つ並べて「誕生日（iCloud・Gmail）」と表示する。
//! 表示・非表示の切り替えは、その名前の予定表すべてに反映される。
//!
//! **名前による指定をやめない。** キーの形式を変えると、本人が非表示にしてある
//! 予定表の設定（`hide`）が一致しなくなり、**通知せずに再び表示される**ため。

/// 画面から渡される予定表 1 つ分の情報。
///
/// **`serde` の derive は使わない。** amber-core は `serde_json` だけに
/// 依存しているため。JSON との変換は `api` が手作業で行う。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Shelf {
    /// 予定表の名前。
    pub title: String,
    /// 提供元（OS が返す名前）。取得できない場合は空。
    pub source: String,
    /// 予定を追加できるか。参照のみの予定表をグループの予定表として選択させないために使う。
    pub writable: bool,
}

/// 一覧の 1 行。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Row {
    /// 表示・非表示の設定に使うキー。**従来と同じ `here:` ＋ 名前の形式とする。**
    pub key: String,
    pub title: String,
    /// 画面に表示する 1 行。
    pub name: String,
    /// この名前の予定表の提供元（同じ名前の予定表が 2 つあれば 2 つ）。
    pub sources: Vec<String>,
    /// その名前の予定表のどれか 1 つでも書き込めるか。
    pub writable: bool,
    /// グループの予定表として選択されているか。
    pub group: bool,
}

/// 書き込めない予定表の名前に添える言葉。
const READONLY: &str = "参照のみ";
/// グループの予定表の名前に添える言葉。
const GROUPED: &str = "グループの予定表";

/// 渡された予定表を、一覧の行に変換する。
///
/// 並び順は**渡された順のまま**（OS が返した順）とする。core で並べ替えると、
/// 設定アプリに表示される順と異なってしまうため。
pub fn rows(shelves: &[Shelf], group: &str) -> Vec<Row> {
    let mut out: Vec<Row> = Vec::new();
    for s in shelves {
        if s.title.is_empty() {
            continue;
        }
        // 同じ名前の予定表の場合は、提供元を追加するだけにする。
        if let Some(seen) = out.iter_mut().find(|r| r.title == s.title) {
            // **1 つでも書き込めれば、書き込めるとする。** 参照のみの「誕生日」と
            // 書き込める「誕生日」があるとき、追加できないと表示すると誤りになるため。
            seen.writable = seen.writable || s.writable;
            if !s.source.is_empty() && !seen.sources.iter().any(|x| x == &s.source) {
                seen.sources.push(s.source.clone());
            }
            continue;
        }
        let on = !group.is_empty() && s.title == group;
        out.push(Row {
            key: "here:".to_string() + &s.title,
            title: s.title.clone(),
            name: String::new(),
            sources: if s.source.is_empty() {
                Vec::new()
            } else {
                vec![s.source.clone()]
            },
            writable: s.writable,
            group: on,
        });
    }
    // **表示する名前は最後に作成する。** 作成した名前を読み返して追加していくと、
    // 予定表の名前そのものに括弧が入っているときに正しく作成できないため
    // （「予定（旧）」の括弧を提供元と誤って読み取る）。
    for r in out.iter_mut() {
        r.name = name(&r.title, &r.sources, r.writable, r.group);
    }
    out
}

/// 1 行に表示する名前を作成する。
///
/// 括弧に入れる内容が無い場合は、括弧を表示しない。空の括弧は、何も情報が無いのに
/// 何かの情報があるように見えるため。
pub fn name(title: &str, from: &[String], writable: bool, group: bool) -> String {
    let mut marks: Vec<String> = from.to_vec();
    if !writable {
        marks.push(READONLY.to_string());
    }
    if group {
        marks.push(GROUPED.to_string());
    }
    if marks.is_empty() {
        return title.to_string();
    }
    format!("{}（{}）", title, marks.join("・"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shelf(title: &str, source: &str, writable: bool) -> Shelf {
        Shelf {
            title: title.to_string(),
            source: source.to_string(),
            writable,
        }
    }

    #[test]
    fn 出どころを括弧に入れて出す() {
        let got = rows(&[shelf("ファミリー", "iCloud", true)], "");
        assert_eq!(got[0].name, "ファミリー（iCloud）");
        assert_eq!(got[0].key, "here:ファミリー");
    }

    #[test]
    fn 出どころが読めなければ括弧を出さない() {
        let got = rows(&[shelf("自宅", "", true)], "");
        assert_eq!(got[0].name, "自宅");
    }

    #[test]
    fn 読むだけの予定表はそう言う() {
        let got = rows(&[shelf("日本の祝日", "その他", false)], "");
        assert_eq!(got[0].name, "日本の祝日（その他・参照のみ）");
        assert!(!got[0].writable);
    }

    #[test]
    fn グループに選ばれているものはそう言う() {
        let got = rows(&[shelf("ファミリー", "iCloud", true)], "ファミリー");
        assert_eq!(got[0].name, "ファミリー（iCloud・グループの予定表）");
        assert!(got[0].group);
    }

    #[test]
    fn 同じ名前の予定表は一行にまとめ_出どころを並べる() {
        let got = rows(
            &[
                shelf("誕生日", "iCloud", false),
                shelf("誕生日", "Gmail", false),
            ],
            "",
        );
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].name, "誕生日（iCloud・Gmail・参照のみ）");
    }

    #[test]
    fn まとめたとき_一つでも書ければ書けると言う() {
        let got = rows(
            &[
                shelf("予定", "その他", false),
                shelf("予定", "iCloud", true),
            ],
            "",
        );
        assert_eq!(got.len(), 1);
        assert!(got[0].writable);
        // 書き込める予定表があるため、「読むだけ」が表示されないことを確認する。
        assert_eq!(got[0].name, "予定（その他・iCloud）");
    }

    #[test]
    fn まとめても_グループの言葉は一度だけ() {
        let got = rows(
            &[
                shelf("ファミリー", "iCloud", true),
                shelf("ファミリー", "Gmail", true),
            ],
            "ファミリー",
        );
        assert_eq!(got.len(), 1);
        assert_eq!(
            got[0].name,
            "ファミリー（iCloud・Gmail・グループの予定表）"
        );
    }

    #[test]
    fn 同じ出どころが二度来ても_一度しか出さない() {
        let got = rows(
            &[
                shelf("仕事", "iCloud", true),
                shelf("仕事", "iCloud", true),
            ],
            "",
        );
        assert_eq!(got[0].name, "仕事（iCloud）");
    }

    #[test]
    fn 名前の無い予定表は落とす() {
        let got = rows(&[shelf("", "iCloud", true)], "");
        assert!(got.is_empty());
    }

    #[test]
    fn 予定表の名前に括弧が入っていても_出どころと混ざらない() {
        let got = rows(
            &[
                shelf("予定（旧）", "iCloud", true),
                shelf("予定（旧）", "Gmail", true),
            ],
            "",
        );
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].name, "予定（旧）（iCloud・Gmail）");
    }

    #[test]
    fn 並びは渡された順のまま() {
        let got = rows(
            &[
                shelf("あ", "iCloud", true),
                shelf("い", "Gmail", true),
                shelf("う", "", true),
            ],
            "",
        );
        let names: Vec<&str> = got.iter().map(|r| r.title.as_str()).collect();
        assert_eq!(names, ["あ", "い", "う"]);
    }
}
