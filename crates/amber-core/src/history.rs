//! ノートの以前の内容（履歴）を保存し、一覧にし、読み出す。保存先は `.amber/history/` である。
//! 時間を空けて書いた内容ごとに 1 世代とし、50 世代か 30 日以内を残す。詳しい説明: docs/source-notes.ja.md

use anyhow::Result;
use std::path::{Path, PathBuf};

/// 保存ディレクトリの外にあるノートの、過去バージョンの操作を断る文言。
const OUTSIDE: &str = "このノートは保存ディレクトリの外にあるため、過去バージョンを使用できません";

/// 残す世代の数。
pub const KEEP_GENS: usize = 50;
/// 残す日数。世代の数と日数の、どちらかの条件を満たす世代を残す。
pub const KEEP_DAYS: u64 = 30;

/// 以前の内容 1 世代分。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    /// `年-月-日T時-分-秒` の形の時刻。文字列の順が、時刻の順になる。
    pub stamp: String,
    /// ノートの、保存ディレクトリからの相対パス。
    pub note: String,
    /// 人が「残す」と指定したか。
    pub kept: bool,
    pub bytes: u64,
}

/// 履歴の保存場所（`<root>/.amber/history`）を返す。
pub fn home(root: &Path) -> PathBuf {
    root.join(".amber").join("history")
}

/// ノートの以前の内容を保存するディレクトリを返す。`仕事/週報.md` の場合は `.amber/history/仕事/週報.md/` である。
/// ノートのパスを使うのは、Finder で開いても、どのノートの履歴かを名前で判断できるようにするためである。
pub fn shelf(root: &Path, note: &Path) -> Option<PathBuf> {
    let rel = note.strip_prefix(root).ok()?;
    Some(home(root).join(rel))
}

/// 現在の内容を 1 世代残す。前の世代と同じ内容の場合は残さない。`kept` は「残す」の指定である。
/// `force` も `kept` も偽の場合は、前の世代から `gap` 秒たつまで残さない。保存のたびに世代が増えるのを防ぐ。
pub fn keep(
    root: &Path,
    note: &Path,
    text: &str,
    gap: u64,
    force: bool,
    kept: bool,
) -> Result<Option<String>> {
    let Some(shelf) = shelf(root, note) else {
        anyhow::bail!(OUTSIDE);
    };
    let mine = list_shelf(&shelf);
    if let Some(last) = mine.last() {
        // 同じ内容を 2 回保存しない。保存すると、開いて閉じるだけで 1 世代増えるためである。
        let at = shelf.join(last);
        if std::fs::read_to_string(&at).map(|s| s == text).unwrap_or(false) {
            return Ok(None);
        }
        if !force && !kept {
            let age = age_secs(&at).unwrap_or(u64::MAX);
            if age < gap {
                return Ok(None);
            }
        }
    }
    std::fs::create_dir_all(&shelf)?;
    // 同じ秒に 2 世代を保存する場合は、名前に `.2` `.3` を付ける。
    // 自動の保存の直後に「残す」を押下しても、前の世代を上書きしないためである。
    let base = now_stamp();
    let mut stamp = base.clone();
    for n in 2..100 {
        if !shelf.join(format!("{stamp}.md")).exists()
            && !shelf.join(format!("{stamp}.keep.md")).exists()
        {
            break;
        }
        stamp = format!("{base}.{n}");
    }
    let name = if kept {
        format!("{stamp}.keep.md")
    } else {
        format!("{stamp}.md")
    };
    std::fs::write(shelf.join(&name), text)?;
    sweep(&shelf);
    Ok(Some(stamp))
}

/// 以前の内容の一覧を新しい順に返す。`at` はノート 1 つでもフォルダでもよい。
pub fn list(root: &Path, at: &Path) -> Result<Vec<Version>> {
    let Some(shelf) = shelf(root, at) else {
        anyhow::bail!(OUTSIDE);
    };
    let mut out = Vec::new();
    // `at` がノートの場合は世代のファイルが、フォルダの場合はノートごとのディレクトリが、中に並ぶ。
    // どちらの場合も、同じ走査で集められる。
    if shelf.is_dir() {
        walk(&shelf, &home(root), &mut out, 0);
    }
    // 新しい順に並べる。`stamp` は、文字列の順が時刻の順と一致する。
    out.sort_by(|a, b| b.stamp.cmp(&a.stamp));
    Ok(out)
}

fn walk(dir: &Path, home: &Path, out: &mut Vec<Version>, depth: usize) {
    if depth > 8 {
        return;
    }
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut here: Vec<PathBuf> = Vec::new();
    for e in rd.flatten() {
        let at = e.path();
        if at.is_dir() {
            walk(&at, home, out, depth + 1);
        } else {
            here.push(at);
        }
    }
    for at in here {
        let Some(name) = at.file_name().and_then(|n| n.to_str()) else { continue };
        let Some(stamp) = stamp_of(name) else { continue };
        // ディレクトリのパスが、履歴の元になったノートのパスである。
        let note = dir
            .strip_prefix(home)
            .map(|r| r.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        out.push(Version {
            stamp,
            note,
            kept: name.ends_with(".keep.md"),
            bytes: std::fs::metadata(&at).map(|m| m.len()).unwrap_or(0),
        });
    }
}

/// 1 世代分の内容を読み込む。
pub fn read(root: &Path, note: &Path, stamp: &str) -> Result<String> {
    let Some(shelf) = shelf(root, note) else {
        anyhow::bail!(OUTSIDE);
    };
    for name in [format!("{stamp}.md"), format!("{stamp}.keep.md")] {
        let at = shelf.join(&name);
        if at.exists() {
            return Ok(std::fs::read_to_string(at)?);
        }
    }
    anyhow::bail!("その時点の内容はもうありません（{stamp}）")
}

/// 「残す」の指定を付ける／外す。
pub fn mark(root: &Path, note: &Path, stamp: &str, kept: bool) -> Result<()> {
    let Some(shelf) = shelf(root, note) else {
        anyhow::bail!(OUTSIDE);
    };
    let plain = shelf.join(format!("{stamp}.md"));
    let held = shelf.join(format!("{stamp}.keep.md"));
    match (kept, plain.exists(), held.exists()) {
        (true, true, _) => std::fs::rename(&plain, &held)?,
        (false, _, true) => std::fs::rename(&held, &plain)?,
        _ => {}
    }
    if !kept {
        sweep(&shelf);
    }
    Ok(())
}

/// 古い世代を削除する。「残す」が付いた世代は、件数にも日数にも含めない。
fn sweep(shelf: &Path) {
    let all = list_shelf(shelf);
    let mut n = 0usize;
    for name in all.iter().rev() {
        if name.ends_with(".keep.md") {
            continue;
        }
        n += 1;
        let at = shelf.join(name);
        let young = age_secs(&at).map(|s| s < KEEP_DAYS * 86_400).unwrap_or(true);
        // 新しい 50 世代か、30 日以内のどちらかを満たす世代を残す。
        if n <= KEEP_GENS || young {
            continue;
        }
        let _ = std::fs::remove_file(&at);
    }
}

/// ディレクトリの中の世代のファイル名を、時刻の古い順に返す。
/// ファイル名の順にすると、`….2.md` が `….md` より前になり、最も新しい世代を取り違えるためである。
fn list_shelf(shelf: &Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(shelf) else { return Vec::new() };
    let mut out: Vec<(String, String)> = rd
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|n| stamp_of(&n).map(|s| (s, n)))
        .collect();
    out.sort();
    out.into_iter().map(|(_, n)| n).collect()
}

/// 世代のファイル名（`….md`・`….keep.md`・`….2.md`）から時刻を取り出す。
/// ほかの名前には `None` を返す。人が置いたファイルを、履歴として数えないためである。
fn stamp_of(name: &str) -> Option<String> {
    let base = name
        .strip_suffix(".keep.md")
        .or_else(|| name.strip_suffix(".md"))?;
    let b = base.as_bytes();
    // `YYYY-MM-DDTHH-MM-SS` の形で、後ろに `.2` が付くことがある。
    let shape = b.len() >= 19 && b[4] == b'-' && b[7] == b'-' && b[10] == b'T';
    let tail = b.len() == 19 || (b.len() > 20 && b[19] == b'.' && b[20..].iter().all(u8::is_ascii_digit));
    (shape && tail).then(|| base.to_string())
}

fn age_secs(at: &Path) -> Option<u64> {
    let m = std::fs::metadata(at).ok()?;
    let t = m.modified().ok()?;
    std::time::SystemTime::now().duration_since(t).ok().map(|d| d.as_secs())
}

/// 現在の時刻を、ファイル名に使える形で返す。UTC ではなく、端末のローカル時刻を使う。
/// 夜に書いた内容が、履歴の一覧で翌日として表示されるのを防ぐためである。
fn now_stamp() -> String {
    crate::note::now_local().format("%Y-%m-%dT%H-%M-%S").to_string()
}

/// 時刻を、画面に表示する形（`年-月-日 時:分`）に変換する。
pub fn spoken(stamp: &str) -> String {
    if stamp.len() < 19 {
        return stamp.to_string();
    }
    format!("{} {}:{}", &stamp[..10], &stamp[11..13], &stamp[14..16])
}
