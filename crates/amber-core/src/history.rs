//! ノートの以前の内容（履歴）を保存・一覧・復元する。
//!
//! **amber は自動保存のため、履歴が必要である。** amber はキー入力の 0.9 秒後に
//! 保存するため、文章を削除したことに気づいたときには、削除後の内容が既に保存されて
//! いる。取り消し（`stepBack`）はアプリを閉じると失われるため、日をまたいだ後の
//! 復元には使えない。
//!
//! **1 世代は「書いていた 1 区切り」とする。** 保存のたびに残すと、1 回の執筆で
//! 数十世代になり、50 世代の上限がすぐに埋まるため。最後のキー入力から時間が空いたときだけ
//! 残す。これにより、世代の単位が人の感覚（「昨日の夕方の内容」）とそろう。
//!
//! **保存場所は `.amber/history/` とする。** ノートと同じ保存ディレクトリの中の通常のファイルのため、
//! 同期先にもそのまま転送される（Inkdrop は最新の版しか同期しないと説明している）。名前が `.` で
//! 始まるため、ノートの一覧にもフォルダの監視にも表示されない。
//!
//! 削除の決まりも件数と日数で明示する。**新しい 50 世代、または 30 日以内**（多いほう）を
//! 残す。人が「残す」と指定した世代は、件数にも日数にも含めない。

use anyhow::Result;
use std::path::{Path, PathBuf};

/// 残す世代の数。**残す件数を明示できるのは、履歴が通常のファイルであるためである。**
/// Inkdrop は「容量のために自動で削除する」としか説明できない（中身が CouchDB の
/// 版のため、削除される版は世代数ではなく圧縮の都合で決まる）。
pub const KEEP_GENS: usize = 50;
/// 残す日数。世代数による条件と**どちらか多いほう**を残す。
pub const KEEP_DAYS: u64 = 30;

/// 以前の内容 1 世代分。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Version {
    /// `2026-09-06T12-30-05` の形の時刻。名前の順がそのまま時刻の順になる。
    pub stamp: String,
    /// このノートの、保存ディレクトリから見た相対パス。
    pub note: String,
    /// 人が「残す」と指定したか。
    pub kept: bool,
    pub bytes: u64,
}

/// 履歴の保存場所（`<root>/.amber/history`）を返す。
pub fn home(root: &Path) -> PathBuf {
    root.join(".amber").join("history")
}

/// このノートの以前の内容を保存するディレクトリを返す。
///
/// ノートのパスをそのまま使った形にする。たとえば `仕事/週報.md` なら
/// `.amber/history/仕事/週報.md/` とする。Finder で開いても、どのノートの履歴かを
/// 名前で判断できるため（1 つのフォルダに符号の名前で並べると、人には読めない）。
pub fn shelf(root: &Path, note: &Path) -> Option<PathBuf> {
    let rel = note.strip_prefix(root).ok()?;
    Some(home(root).join(rel))
}

/// 現在の内容を 1 世代残す。**前の世代と同じ内容なら残さない。**
///
/// `kept` は人が付ける「削除しない」の指定である。`force` が偽のときは、前の世代から
/// `gap` 秒たっていなければ残さない。キー入力のたびに残すと、1 回の執筆で
/// 50 世代が埋まるため。
pub fn keep(
    root: &Path,
    note: &Path,
    text: &str,
    gap: u64,
    force: bool,
    kept: bool,
) -> Result<Option<String>> {
    let Some(shelf) = shelf(root, note) else {
        anyhow::bail!("ノートの置き場所の外です");
    };
    let mine = list_shelf(&shelf);
    if let Some(last) = mine.last() {
        // 同じ内容を 2 回保存しない。開いて閉じただけで 1 世代増えると、
        // 履歴が「開いた回数」の記録になってしまうため。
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
    // **同じ秒に 2 世代が保存されることがある。** 自動で保存した世代の直後に人が
    // 「残す」を押下すると、名前が重複して前の世代が通知されずに上書きされるため。
    // 名前が重複した場合は `.2` `.3` を付ける。時刻として並べると `…05` → `…05.2` → `…06`
    // の順になる（並べ方は `list_shelf` を参照）。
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
        anyhow::bail!("ノートの置き場所の外です");
    };
    let mut out = Vec::new();
    // `at` がノート 1 つのディレクトリ（中に `<stamp>.md` が並ぶ）でも、フォルダ（中にディレクトリが
    // 並ぶ）でも、同じ走査の方法で集められる。
    if shelf.is_dir() {
        walk(&shelf, &home(root), &mut out, 0);
    }
    // 新しい順に並べる。`stamp` がそのまま時刻のため、`stamp` で並べれば時刻順になる。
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
        // ディレクトリのパスが、そのノートのパスになる。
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
        anyhow::bail!("ノートの置き場所の外です");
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
        anyhow::bail!("ノートの置き場所の外です");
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

/// 古いものを削除する。**「残す」が付いたものは、件数にも日数にも入れない。**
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
        // 新しい 50 世代、**または** 30 日以内。どちらかを満たせば残す。
        if n <= KEEP_GENS || young {
            continue;
        }
        let _ = std::fs::remove_file(&at);
    }
}

/// ディレクトリの中のファイル名を、古い順に返す。
///
/// **並べるのは時刻であり、ファイル名ではない。** ファイル名で並べると
/// `…01.2.md` が `…01.md` より前になる（`.` の次の `2` と `m` を比較する
/// ため）。その場合、いちばん新しい世代が途中に並び、「前の世代と同じ内容か」の判定が
/// 1 つ前の世代と比較してしまうため。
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

/// `2026-09-06T12-30-05.md` / `….keep.md` / `…05.2.md` から時刻を取り出す。
/// それ以外の名前は `None` を返す（人が置いた別のファイルを履歴として数えないため）。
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

/// 現在の時刻を、ファイル名に使える形で返す。
///
/// **端末のローカル時刻を使う。** 履歴を読むのは書いた人であり、「昨日の夕方」の内容が
/// 昨日の夕方として表示される必要があるため。UTC を使うと、夜に書いたものが
/// 翌日として表示される。
fn now_stamp() -> String {
    crate::note::now_local().format("%Y-%m-%dT%H-%M-%S").to_string()
}

/// 時刻を、人が読む形（`2026-09-06 12:30`）に変換する。
pub fn spoken(stamp: &str) -> String {
    if stamp.len() < 19 {
        return stamp.to_string();
    }
    format!("{} {}:{}", &stamp[..10], &stamp[11..13], &stamp[14..16])
}
