//! 予定表の一覧に表示する「ファミリー（iCloud）」のような行を作成する（依頼 705・710）。
//! 詳しい説明: docs/source-notes.ja.md

/// 画面から渡される予定表 1 つ分の情報。JSON との変換は `api` が行う。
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
    /// 表示・非表示の設定に使うキー（`here:` と予定表の名前）。
    /// 形式を変えると、非表示に設定した予定表が再び表示される。
    pub key: String,
    pub title: String,
    /// 画面に表示する 1 行。
    pub name: String,
    /// 予定表の提供元の一覧。同じ名前の予定表が複数ある場合は、すべての提供元が入る。
    pub sources: Vec<String>,
    /// 同じ名前の予定表のうち、1 つでも書き込めるかどうか。
    pub writable: bool,
    /// グループの予定表として選択されているか。
    pub group: bool,
}

/// 書き込めない予定表の名前に添える言葉。
const READONLY: &str = "参照のみ";
/// グループの予定表の名前に添える言葉。
const GROUPED: &str = "グループの予定表";

/// 予定表の一覧を、画面に表示する行に変換する。同じ名前の予定表は 1 行にまとめる。
/// 設定アプリの表示と順番をそろえるため、渡された順のまま並べる。
pub fn rows(shelves: &[Shelf], group: &str) -> Vec<Row> {
    let mut out: Vec<Row> = Vec::new();
    for s in shelves {
        if s.title.is_empty() {
            continue;
        }
        // 同じ名前の予定表の場合は、提供元を追加するだけにする。
        if let Some(seen) = out.iter_mut().find(|r| r.title == s.title) {
            // 同じ名前の予定表のうち 1 つでも書き込める場合は、予定を追加できるものとして扱う。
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
    // 表示する名前は、すべての提供元を集めた後に作成する。
    for r in out.iter_mut() {
        r.name = name(&r.title, &r.sources, r.writable, r.group);
    }
    out
}

/// 1 行に表示する名前を作成する。括弧の中には、提供元・「参照のみ」・「グループの予定表」を並べる。
/// 括弧に入れる内容が無い場合は、名前だけを返す。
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
        // 書き込める予定表があるため、「参照のみ」が表示されないことを確認する。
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
