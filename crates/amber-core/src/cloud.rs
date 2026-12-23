//! 同期サービス（iCloud・Dropbox など）がノートのフォルダに作成する、プレースホルダと競合コピーを判定する。
//! 利用者が作成したノートと区別できる名前だけを対象とする。詳しい説明: docs/source-notes.ja.md

/// 同期サービスが作成したファイルの種類。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// まだダウンロードされていない。置いてあるのは中身ではなくプレースホルダである。
    Waiting,
    /// 同時に書き込まれたため、同期サービスが作成した競合コピー。
    Clash,
}

impl Kind {
    pub fn word(self) -> &'static str {
        match self {
            Kind::Waiting => "waiting",
            Kind::Clash => "clash",
        }
    }
}

/// 判定した 1 件。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spot {
    pub kind: Kind,
    /// もとのノートのファイル名（`買い物リスト.md`）。
    pub of: String,
    /// 誰の競合コピーか。分からない場合は空。
    pub by: String,
}

/// Markdown のノートの名前かを判定する。
fn is_note(name: &str) -> bool {
    let low = name.to_lowercase();
    low.ends_with(".md") || low.ends_with(".markdown")
}

/// ファイル名から、同期サービスが作成したファイルかを判定する。
/// パスを受け取らないのは、フォルダの名前による誤判定を防ぐためである。
pub fn shape(name: &str) -> Option<Spot> {
    // まだダウンロードされていないファイル（`.買い物リスト.md.icloud` の形）。
    // 先頭の `.` はファイルを隠すための文字で、元の名前には含まれない。
    if let Some(rest) = name.strip_prefix('.') {
        if let Some(of) = rest.strip_suffix(".icloud") {
            if is_note(of) {
                return Some(Spot { kind: Kind::Waiting, of: of.to_string(), by: String::new() });
            }
        }
    }
    if !is_note(name) {
        return None;
    }
    // Syncthing の競合コピー。`買い物リスト.sync-conflict-20260906-210400-ABCDEFG.md` の形である。
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s, e),
        None => return None,
    };
    if let Some((of, _tail)) = stem.split_once(".sync-conflict-") {
        return Some(Spot {
            kind: Kind::Clash,
            of: format!("{of}.{ext}"),
            by: String::new(),
        });
    }
    // Dropbox の競合コピー。`買い物リスト (Taketan の競合コピー 日付).md` や `… (conflicted copy).md` の形である。
    // 「(下書き)」で終わる利用者のノートを除くため、括弧の中に決まった言葉がある場合だけを対象とする。
    if stem.ends_with(')') {
        if let Some(at) = stem.rfind(" (") {
            let inside = &stem[at + 2..stem.len() - 1];
            let low = inside.to_lowercase();
            let mark = if low.contains("conflicted copy") {
                Some("'s conflicted copy")
            } else if inside.contains("競合コピー") {
                Some(" の競合コピー")
            } else {
                None
            };
            if let Some(mark) = mark {
                let of = stem[..at].to_string();
                let by = inside.split(mark).next().unwrap_or("").trim().to_string();
                // `(conflicted copy)` だけの場合は、誰の競合コピーかが書かれていない。
                let by = if by.eq_ignore_ascii_case("conflicted copy") { String::new() } else { by };
                return Some(Spot { kind: Kind::Clash, of: format!("{of}.{ext}"), by });
            }
        }
    }
    None
}

/// まだダウンロードされていないノートを探し、プレースホルダではなく、元のノートのパスを返す。
/// iPhone 版が、元のノートのパスで iOS にダウンロードを依頼するためである。競合コピーは含めない。
pub fn waiting(root: &std::path::Path, rows: &[crate::survey::Row]) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    let mut look = |dir: &std::path::Path| {
        let Ok(rd) = std::fs::read_dir(dir) else { return };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if let Some(s) = shape(&name) {
                if s.kind == Kind::Waiting {
                    out.push(dir.join(&s.of));
                }
            }
        }
    };
    look(root);
    for r in rows {
        // `.amber` などの隠しフォルダは確認しない。履歴のプレースホルダは、ノートではないためである。
        if r.is_dir && !r.rel.split('/').any(|p| p.starts_with('.')) {
            look(&r.path);
        }
    }
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn まだ落ちてきていないラベルを見分ける() {
        let s = shape(".買い物リスト.md.icloud").unwrap();
        assert_eq!(s.kind, Kind::Waiting);
        // プレースホルダの名前ではなく、元のノートの名前を返すことを確認する。画面に表示する名前のためである。
        assert_eq!(s.of, "買い物リスト.md");

        assert_eq!(shape(".週報.markdown.icloud").unwrap().of, "週報.markdown");
        // ノート以外のファイルのプレースホルダは、対象外であることを確認する。
        assert!(shape(".写真.png.icloud").is_none());
        // 先頭に `.` の付かない `.icloud` のファイルは、プレースホルダとして扱わない。
        assert!(shape("買い物リスト.md.icloud").is_none());
    }

    #[test]
    fn 衝突の控えを見分ける() {
        let s = shape("買い物リスト (Taketan's conflicted copy 2026-09-06).md").unwrap();
        assert_eq!(s.kind, Kind::Clash);
        assert_eq!(s.of, "買い物リスト.md");
        assert_eq!(s.by, "Taketan");

        // Dropbox は、利用者の言語で競合コピーの名前を付ける。
        let j = shape("買い物リスト (Taketan の競合コピー 2026-09-06).md").unwrap();
        assert_eq!(j.of, "買い物リスト.md");
        assert_eq!(j.by, "Taketan");

        // 誰の競合コピーかが書かれていない場合もある。
        let n = shape("買い物リスト (conflicted copy).md").unwrap();
        assert_eq!(n.of, "買い物リスト.md");
        assert_eq!(n.by, "");

        // Syncthing の競合コピーの名前。
        let y = shape("買い物リスト.sync-conflict-20260906-210400-ABCDEFG.md").unwrap();
        assert_eq!(y.kind, Kind::Clash);
        assert_eq!(y.of, "買い物リスト.md");
    }

    #[test]
    fn 落ちてきていないラベルを_歩き直さずに拾う() {
        let d = tempfile::tempdir().unwrap();
        let sub = d.path().join("仕事");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::create_dir_all(d.path().join(".amber").join("history")).unwrap();
        std::fs::write(d.path().join(".買い物リスト.md.icloud"), "").unwrap();
        std::fs::write(sub.join(".週報.md.icloud"), "").unwrap();
        std::fs::write(d.path().join("ふつう.md"), "本文\n").unwrap();
        // `.amber` の中のプレースホルダは、ノートではないため対象外とする。
        std::fs::write(d.path().join(".amber").join(".なにか.md.icloud"), "").unwrap();

        let stop = std::sync::atomic::AtomicBool::new(false);
        let walk = crate::survey::survey(d.path(), crate::survey::Limits::default(), &stop);
        let out = waiting(d.path(), &walk.rows);
        let mut names: Vec<&str> = out
            .iter()
            .map(|p| p.file_name().and_then(|f| f.to_str()).unwrap_or(""))
            .collect();
        // 2 つとも見つかること、同じノートを 2 回返さないこと、`.amber` の中を確認しないことを試験する。
        // 結果の順番はフォルダの構成で変わるため、並べ替えてから比べる。
        names.sort();
        assert_eq!(names, vec!["買い物リスト.md", "週報.md"]);

        // プレースホルダではなく、元のノートのパスを返すことを確認する。iPhone 版が、ダウンロードの依頼に使うためである。
        assert!(out.iter().all(|p| !p.exists() && !p.to_string_lossy().contains(".icloud")));
        assert!(out.iter().any(|p| p.ends_with("仕事/週報.md")));
    }

    #[test]
    fn 当てずっぽうで本物のノートにラベルを貼らない() {
        // 利用者が作成したノートの名前を、競合コピーと判定しないことを確認する。
        // 競合コピーの印が付くと、利用者が、必要なノートを削除するおそれがあるためである。
        assert!(shape("週報 2.md").is_none(), "iCloud の控えと同じ形だが、本物かもしれない");
        assert!(shape("買い物リスト (下書き).md").is_none(), "括弧で終わるだけのノート");
        assert!(shape("会議メモ (2026-09-06).md").is_none(), "日付を括弧に入れる人はいる");
        assert!(shape("copy of 週報.md").is_none());
        assert!(shape("買い物リスト.md").is_none());
        assert!(shape("読書メモ.txt").is_none(), "そもそもノートではない");
    }
}
