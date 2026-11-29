//! クラウドの同期サービスが、ノートと同じフォルダに作成するファイルを判定する。
//!
//! amber は同期の仕組みを持たない。ノートは通常のフォルダに置いた通常の Markdown で、
//! 端末間でファイルを転送するのは iCloud や Dropbox などの同期サービスの役割である。
//! **ただし、同期サービスがノートのフォルダに作成するファイルが 2 種類ある。**
//!
//! 1 つ目は**まだダウンロードされていないファイル**である。
//! iCloud も OneDrive も、初期設定では「使うときにダウンロードする」動作で、iCloud はそのとき
//! `買い物リスト.md` を削除して `.買い物リスト.md.icloud` という**プレースホルダ**を置く。
//! 名前が異なるため amber の一覧には表示されず、利用者には**ノートが削除されたように見える**。
//! 実際にはダウンロードを待てばよいだけなので、amber はプレースホルダを検出して画面に伝える。
//!
//! 2 つ目は**競合コピー**である。2 台の端末で同時に書き込むと、amber 自身の競合の検査より
//! 先に、同期サービスが `買い物リスト (Taketan の競合コピー 2026-09-06).md` を作成する。
//! このファイルは amber からは**新しいノート**に見え、そのままでは 2 つのリストが
//! 並んで、どちらが正しいノートか分からなくなる。
//!
//! # 名前の形だけでは、競合コピーの印を付けない
//!
//! **`買い物リスト 2.md` は競合コピーとして扱わない。** iCloud も Finder もその名前で競合コピーを
//! 作成するが、「週報 2」という**利用者が作成したノート**と名前の上で区別できないため。
//! 利用者が作成したノートに「競合コピー」の印を付けるほうが、競合コピーを見逃すより悪い。
//! 見逃した競合コピーは通常のノートとして読めるが、印を付けられたノートは削除してよいものに
//! 見えるため。**確実に区別できる名前の形だけ**を競合コピーとして扱う。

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

/// この名前のファイルが、同期サービスが作成したものかを判定する。
///
/// 渡すのはファイル名だけとする（パスではない）。判定にパスは不要であり、パスを見ると
/// フォルダの名前によって誤判定するおそれがあるため。
pub fn shape(name: &str) -> Option<Spot> {
    // ── まだダウンロードされていないファイル ──────────
    //
    // `.買い物リスト.md.icloud` の形である。先頭の `.` はファイルを隠すためのもので、名前の
    // 一部ではない。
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
    // ── 競合コピー ────────────────────────────────────────
    //
    // Syncthing: `買い物リスト.sync-conflict-20260906-210400-ABCDEFG.md`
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
    // Dropbox: `買い物リスト (Taketan's conflicted copy 2026-09-06).md`
    //          `買い物リスト (Taketan の競合コピー 2026-09-06).md`
    //          `買い物リスト (conflicted copy).md`
    //
    // **括弧の中に決まった言葉がある場合だけ、競合コピーとする。** 「(下書き)」で終わるノートを
    // 競合コピーとして扱わないように、括弧の中の言葉を確認する。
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

/// まだダウンロードされていないノートを探す。
///
/// **フォルダをもう一度すべて探し直さない。** ノートの一覧を作る処理（`note::list`）は隠しファイルを
/// 読まないためプレースホルダが 1 つも見つからないが、**その処理で見つけたフォルダは分かって
/// いる**。それらのフォルダの直下を 1 つずつ確認するだけで足りるため。
///
/// 競合コピーはこの関数では探さない。競合コピーは隠しファイルではなく、ノートとして
/// 一覧に表示されているため。**一覧から削除せずに印を付ける**のが正しい（削除すると、中身を
/// 取り戻す手段が無くなるため）。
///
/// 返すのは**本来のノートのパス**（プレースホルダのパスではない）。iPhone 版はこのパスを iOS に
/// 渡してダウンロードを依頼する（`startDownloadingUbiquitousItem`）。プレースホルダのパスを
/// 渡しても、iOS はダウンロードできないため。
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
        // amber 自身のフォルダ（`.amber` の中の履歴）は確認しない。そこに
        // 同期サービスのプレースホルダが作成されることはあるが、ノートではないため。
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
        // **元の名前を返すことを確認する。** 「.買い物リスト.md.icloud が無い」と表示しても
        // 利用者には分からないため。利用者が探しているのは「買い物リスト」である。
        assert_eq!(s.of, "買い物リスト.md");

        assert_eq!(shape(".週報.markdown.icloud").unwrap().of, "週報.markdown");
        // ノート以外のファイルのプレースホルダは、対象外であることを確認する。
        assert!(shape(".写真.png.icloud").is_none());
        // 先頭に `.` の付かない `.icloud` は、プレースホルダではなく、その名前の通常のファイルである。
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

        // Syncthing。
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
        // **並び順は確認しない。** 表示順は画面が決め、またパスの順で並べて
        // いるためフォルダの構成によって変わるため。ここで確認するのは、2 つとも見つかること、
        // 同じものを 2 回返さないこと、`.amber` の中を確認しないことである。
        names.sort();
        assert_eq!(names, vec!["買い物リスト.md", "週報.md"]);

        // 返すのは**本来のパス**（プレースホルダのパスではない）であることを確認する。iPhone 版はこのパスを渡して
        // ダウンロードを依頼するため。
        assert!(out.iter().all(|p| !p.exists() && !p.to_string_lossy().contains(".icloud")));
        assert!(out.iter().any(|p| p.ends_with("仕事/週報.md")));
    }

    #[test]
    fn 当てずっぽうで本物のノートにラベルを貼らない() {
        // **このモジュールでいちばん重要な試験である。**
        // 見逃した競合コピーは通常のノートとして読めるが、印を付けられた利用者のノートは
        // 「削除してよいもの」に見えるため。
        assert!(shape("週報 2.md").is_none(), "iCloud の控えと同じ形だが、本物かもしれない");
        assert!(shape("買い物リスト (下書き).md").is_none(), "括弧で終わるだけのノート");
        assert!(shape("会議メモ (2026-09-06).md").is_none(), "日付を括弧に入れる人はいる");
        assert!(shape("copy of 週報.md").is_none());
        assert!(shape("買い物リスト.md").is_none());
        assert!(shape("読書メモ.txt").is_none(), "そもそもノートではない");
    }
}
