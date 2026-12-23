//! フォルダの中を走査し、ファイルとフォルダの一覧・大きさ・更新時刻を集める。ノートの一覧や予定の作成に使う。
//! 詳しい説明: docs/source-notes.ja.md

use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::SystemTime;

/// 走査で見つかった 1 項目。
#[derive(Debug, Clone)]
pub struct Row {
    /// 走査を始めたフォルダからの相対パス。区切りは、どの OS でも `/` とする。
    /// 呼び出し側が、OS ごとに異なる区切りを扱わずに済むようにするためである。
    pub rel: String,
    pub path: PathBuf,
    pub is_dir: bool,
    /// 大きさ（バイト数）。フォルダの場合は、配下のすべてのファイルの合計とする。
    pub size: u64,
    /// 集計を [`SIZE_ENTRY_CAP`] などの上限で打ち切ったかどうか。
    /// 真の場合、`size` は合計ではなく、実際の大きさの下限を表す。
    pub size_capped: bool,
    /// 最終更新時刻。ファイルシステムが返さない場合は `None`。
    pub modified: Option<SystemTime>,
    /// ルートからの深さ。ルート直下の子が 1 である。
    pub depth: usize,
}

/// 項目の数を制限しない場合の、`Limits::rows` の値（依頼 692）。
/// 件数で打ち切ると、一覧に無いノートを同期が削除されたものと判断し、Drive から削除する（依頼 691）。
pub const ALL: usize = usize::MAX;

/// 走査する範囲。1 回の呼び出しでホームディレクトリの全体を走査しないように、深さと項目の数に上限を設ける。
/// 上限に達したことは、`Survey` の `unopened` と `stopped_at` で返す。
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// ルートからの階層数。1 の場合は直下の一覧だけになる。
    pub depth: usize,
    /// 返す項目数の上限。
    pub rows: usize,
    /// 名前がドットで始まるファイルとディレクトリ（`.git` など）を、走査に含めるか。
    pub hidden: bool,
    /// 大きさの集計で参照してよい項目の数。1 回の走査の全体で共有する。
    /// フォルダごとに上限を設けると、入れ子のフォルダで同じファイルを何度も数え、時間がかかる。
    pub size_budget: usize,
}

impl Default for Limits {
    fn default() -> Self {
        // 初期設定の 3 階層では、`project/src/module` の深さまでが一覧に入る。
        Self { depth: 3, rows: 600, hidden: false, size_budget: 120_000 }
    }
}

/// 走査の結果と、すべてを走査できたかどうか。
#[derive(Debug, Clone, Default)]
pub struct Survey {
    pub rows: Vec<Row>,
    /// 項目の数の上限に達した深さ。達していない場合は `None`。
    /// 浅い階層から順に走査するため、上限に達した深さより浅い階層は、すべて一覧に入っている。
    pub stopped_at: Option<usize>,
    /// 深さの上限で打ち切られ、中を調べなかったディレクトリの数。
    pub unopened: usize,
}

impl Survey {
    /// 深さか項目の数の上限によって、一覧に入っていない項目があるかを返す。
    pub fn partial(&self) -> bool {
        self.stopped_at.is_some() || self.unopened > 0
    }

    /// すべての項目が一覧に入っている、最も深い階層を返す。
    /// 1 階層目の途中で打ち切った場合は、該当する階層が無いため、`None` を返す。
    pub fn whole_to(&self) -> Option<usize> {
        match self.stopped_at {
            None => self.rows.iter().map(|r| r.depth).max(),
            Some(1) => None,
            Some(d) => Some(d - 1),
        }
    }
}

/// `root` の配下を、`limits` の範囲で、浅い階層から順に走査する。
/// フォルダの大きさは、一覧に入らない深い階層のファイルも含めて集計する。
pub fn survey(root: &Path, limits: Limits, cancel: &AtomicBool) -> Survey {
    let mut out = Survey::default();
    let mut budget = limits.size_budget;
    let mut queue = VecDeque::from([(root.to_path_buf(), 0usize)]);
    while let Some((dir, depth)) = queue.pop_front() {
        if cancel.load(Ordering::Relaxed) {
            return out;
        }
        // 権限が無いなどの理由で読めないフォルダは、読み飛ばして走査を続ける。
        let Ok(rd) = fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            if cancel.load(Ordering::Relaxed) {
                return out;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            if !limits.hidden && name.starts_with('.') {
                continue;
            }
            let path = e.path();
            let ft = e.file_type();
            // シンボリックリンクは、リンク先をたどらず、リンクそのものとして扱う（`du` と同じ決まり）。
            // リンクが循環しているフォルダでも、走査が終わるようにするためである。
            let link = ft.as_ref().map(|t| t.is_symlink()).unwrap_or(false);
            let is_dir = !link && ft.as_ref().map(|t| t.is_dir()).unwrap_or(false);
            let meta = e.metadata().ok();
            let modified = meta.as_ref().and_then(|m| m.modified().ok());
            let (size, size_capped) = if is_dir {
                subtree_size(&path, cancel, &mut budget)
            } else {
                (meta.as_ref().map(|m| m.len()).unwrap_or(0), false)
            };
            // 項目の数の上限に達した場合は、残りの件数を数えずに、達した深さを記録して終わる。
            if out.rows.len() >= limits.rows {
                out.stopped_at = Some(depth + 1);
                return out;
            }
            let rel = path
                .strip_prefix(root)
                .unwrap_or(&path)
                .components()
                .map(|c| c.as_os_str().to_string_lossy().into_owned())
                .collect::<Vec<_>>()
                .join("/");
            out.rows.push(Row { rel, path: path.clone(), is_dir, size, size_capped, modified, depth: depth + 1 });
            if is_dir {
                if depth + 1 < limits.depth {
                    queue.push_back((path, depth + 1));
                } else {
                    out.unopened += 1;
                }
            }
        }
    }
    out
}

/// 1 つのフォルダの大きさを集計する際に参照してよい項目の数。超えた場合、結果は下限の値になる。
/// 大量のファイルがあるフォルダの集計で、エンジンがほかの操作に応答できない時間を短くする。
pub const SIZE_ENTRY_CAP: usize = 20_000;

/// `dir` の配下にある通常のファイルの合計バイト数と、途中で打ち切ったかどうかを返す。
/// 参照した項目の数は `budget` からも引く。シンボリックリンクの先は数えない。
fn subtree_size(dir: &Path, cancel: &AtomicBool, budget: &mut usize) -> (u64, bool) {
    if *budget == 0 {
        return (0, true);
    }
    let mut total = 0u64;
    let mut seen = 0usize;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        if cancel.load(Ordering::Relaxed) {
            return (total, true);
        }
        let Ok(rd) = fs::read_dir(&d) else { continue };
        for e in rd.flatten() {
            seen += 1;
            *budget = budget.saturating_sub(1);
            if seen > SIZE_ENTRY_CAP || *budget == 0 {
                return (total, true);
            }
            let ft = e.file_type();
            if ft.as_ref().map(|t| t.is_symlink()).unwrap_or(false) {
                continue;
            }
            if ft.as_ref().map(|t| t.is_dir()).unwrap_or(false) {
                stack.push(e.path());
            } else {
                total += e.metadata().map(|m| m.len()).unwrap_or(0);
            }
        }
    }
    (total, false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        fs::create_dir_all(r.join("src/deep/deeper")).unwrap();
        fs::create_dir_all(r.join("node_modules/pkg")).unwrap();
        fs::create_dir(r.join(".git")).unwrap();
        fs::write(r.join("README.md"), vec![b'x'; 100]).unwrap();
        fs::write(r.join("src/main.rs"), vec![b'x'; 200]).unwrap();
        fs::write(r.join("src/deep/deeper/buried.rs"), vec![b'x'; 400]).unwrap();
        fs::write(r.join("node_modules/pkg/index.js"), vec![b'x'; 8000]).unwrap();
        fs::write(r.join(".git/HEAD"), vec![b'x'; 20]).unwrap();
        d
    }

    fn find<'a>(s: &'a Survey, rel: &str) -> &'a Row {
        s.rows.iter().find(|r| r.rel == rel).unwrap_or_else(|| panic!("no row {rel}: {:?}", s.rows.iter().map(|r| &r.rel).collect::<Vec<_>>()))
    }

    /// ディレクトリの大きさが、配下のファイルの合計になることを確認する。
    #[test]
    fn ディレクトリは配下の合計を持って返る() {
        let d = sandbox();
        let s = survey(d.path(), Limits::default(), &AtomicBool::new(false));
        assert_eq!(find(&s, "node_modules").size, 8000, "the package, not the folder entry");
        assert_eq!(find(&s, "src").size, 600, "200 here and 400 buried");
    }

    /// 一覧に入らない深い階層のファイルも、フォルダの大きさに含まれることを確認する。
    #[test]
    fn 深さの上限はサイズを小さくしない() {
        let d = sandbox();
        let shallow = survey(
            d.path(),
            Limits { depth: 1, ..Limits::default() },
            &AtomicBool::new(false),
        );
        assert!(!shallow.rows.iter().any(|r| r.rel.contains('/')), "one level listed");
        assert_eq!(find(&shallow, "src").size, 600, "still counted to the bottom");
        assert!(shallow.unopened >= 2, "and it says which doors it did not open");
    }

    /// `hidden` が偽の場合は `.git` が除外され、真の場合は含まれることを確認する。
    #[test]
    fn 隠しファイルを見るかどうかは選べる() {
        let d = sandbox();
        let without = survey(d.path(), Limits::default(), &AtomicBool::new(false));
        assert!(!without.rows.iter().any(|r| r.rel.starts_with(".git")));
        let with = survey(
            d.path(),
            Limits { hidden: true, ..Limits::default() },
            &AtomicBool::new(false),
        );
        assert!(with.rows.iter().any(|r| r.rel == ".git"));
    }

    /// 項目の数の上限で走査を打ち切った場合に、打ち切ったことを結果から判定できることを確認する。
    #[test]
    fn 上限に達した調査は_そう報告する() {
        let d = sandbox();
        let s = survey(
            d.path(),
            Limits { rows: 2, ..Limits::default() },
            &AtomicBool::new(false),
        );
        assert_eq!(s.rows.len(), 2);
        assert_eq!(s.stopped_at, Some(1), "it stopped inside the first level");
        assert_eq!(s.whole_to(), None, "so no level is known to be complete");
        assert!(s.partial());
        // 試験用のフォルダの最も深い階層まで走査する。
        // 初期設定の深さ 3 では `src/deep/deeper` の中を走査せず、`partial()` が真になる。
        let whole = survey(
            d.path(),
            Limits { depth: 6, ..Limits::default() },
            &AtomicBool::new(false),
        );
        assert!(!whole.partial(), "reaching the bottom claims nothing extra");
        assert_eq!(whole.whole_to(), Some(4), "and it knows how deep it went");

        // 上位の 2 階層をすべて一覧に入れた後に打ち切る場合、`whole_to()` は 2 を返す。
        let two = survey(
            d.path(),
            Limits { rows: 6, depth: 6, ..Limits::default() },
            &AtomicBool::new(false),
        );
        // 6 件は、最上位の 3 件と、2 階層目の 3 件である。7 件目が深さ 3 になる。
        assert_eq!(two.stopped_at, Some(3));
        assert_eq!(two.whole_to(), Some(2), "both levels above it are complete");
    }
}
