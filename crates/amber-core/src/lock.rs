//! 誤って書き換えないためのロック（依頼 629）。書き込みの拒否は core で行い、どの画面からも同じように止める。
//! ノートは front matter の `locked: true`、フォルダは目印のファイルで表す。詳しい説明: docs/source-notes.ja.md

use std::path::{Path, PathBuf};

/// フォルダの目印のファイル名。`.` で始まるファイルは、ノートの一覧にも件数にも入らない。
pub const MARK: &str = ".amberlock";

/// ロックされている理由。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Why {
    /// ノート自身の front matter（`locked: true`）。
    Note,
    /// 目印のファイルがある、上位のフォルダ（値はフォルダのパス）。
    Folder(PathBuf),
}

/// ロックされているかを判定する。ノート自身と、上の階層のフォルダをルートまで確認する。
/// まだ存在しないファイルも、作成先のフォルダがロックされている場合は、ロックされているとする。
pub fn of(path: &Path) -> Option<Why> {
    if note_locked(path) {
        return Some(Why::Note);
    }
    let mut at = path.parent();
    while let Some(dir) = at {
        if dir.join(MARK).exists() {
            return Some(Why::Folder(dir.to_path_buf()));
        }
        at = dir.parent();
    }
    None
}

/// ロックされている場合はエラーを返す。`unlock` が真の場合（「今だけ編集する」を押下した場合）は許可する。
pub fn keep_out(path: &Path, unlock: bool) -> anyhow::Result<()> {
    if unlock {
        return Ok(());
    }
    match of(path) {
        None => Ok(()),
        Some(Why::Note) => anyhow::bail!("このノートはロックされています"),
        Some(Why::Folder(dir)) => {
            let name = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            anyhow::bail!("「{name}」はロックされているフォルダです")
        }
    }
}

/// ノート自身の front matter でロックされているかを判定する。`true`・`yes`・`on`・`1`・`はい` を、ロックとする。
pub fn note_locked(path: &Path) -> bool {
    // front matter はファイルの先頭にしか無いため、先頭だけを読み込む（何万行のノートを全部読み込まない）。
    let Some(lines) = crate::note::head(path, 32) else { return false };
    yes(crate::note::front(&lines).get("locked"))
}

fn yes(v: Option<&str>) -> bool {
    matches!(
        v.map(|s| s.trim().trim_matches(['"', '\'']).to_ascii_lowercase()).as_deref(),
        Some("true" | "yes" | "on" | "1" | "はい")
    )
}

/// ノートをロックする／ロックを解除する（front matter の `locked`）。
pub fn set_note(path: &Path, on: bool) -> anyhow::Result<()> {
    let f = crate::text::read(path)?;
    let text = f.lines.join("\n");
    let text = crate::note::set_field(&text, "locked", on.then_some("true"));
    let mut out = f;
    out.lines = text.split('\n').map(|l| l.to_string()).collect();
    crate::text::write(path, &out)?;
    Ok(())
}

/// フォルダをロックする／ロックを解除する（目印のファイル）。
pub fn set_dir(dir: &Path, on: bool) -> anyhow::Result<()> {
    if !dir.is_dir() {
        anyhow::bail!("{} がありません", dir.display());
    }
    let at = dir.join(MARK);
    if on {
        // 中身は、ファイルを開いた人への説明である。判定には使わず、ファイルの有無だけを確認する。
        std::fs::write(&at, "このフォルダは ambər でロックされています。\n")?;
    } else if at.exists() {
        std::fs::remove_file(&at)?;
    }
    Ok(())
}

/// 画面に渡す形にする。`locked` と、ロックの理由を返す。
pub fn tell(path: &Path) -> serde_json::Value {
    match of(path) {
        None => serde_json::json!({ "locked": false }),
        Some(Why::Note) => serde_json::json!({ "locked": true, "why": "note" }),
        Some(Why::Folder(dir)) => serde_json::json!({
            "locked": true, "why": "folder", "dir": dir.to_string_lossy(),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn put(at: &Path, text: &str) {
        std::fs::create_dir_all(at.parent().unwrap()).unwrap();
        std::fs::write(at, text).unwrap();
    }

    #[test]
    fn 前書きに書いてあれば錠() {
        let t = tempfile::tempdir().unwrap();
        let a = t.path().join("守る.md");
        put(&a, "---\ntitle: 守る\nlocked: true\n---\n\n本文\n");
        let b = t.path().join("ふつう.md");
        put(&b, "---\ntitle: ふつう\n---\n\n本文\n");
        assert_eq!(of(&a), Some(Why::Note));
        assert_eq!(of(&b), None);
        assert!(keep_out(&a, false).is_err());
        // 「今だけ編集する」を押下した場合は書き込めることを確認する。
        assert!(keep_out(&a, true).is_ok());
        assert!(keep_out(&b, false).is_ok());
    }

    #[test]
    fn 外したつもりの人を錠にしない() {
        let t = tempfile::tempdir().unwrap();
        let a = t.path().join("a.md");
        put(&a, "---\nlocked: false\n---\n\n本文\n");
        assert_eq!(of(&a), None);
        // 引用符で囲んだ `"true"` も、ロックとして扱うことを確認する。
        put(&a, "---\nlocked: \"true\"\n---\n\n本文\n");
        assert_eq!(of(&a), Some(Why::Note));
    }

    #[test]
    fn フォルダのロックはサブフォルダの中まで適用される() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("仕事");
        let deep = dir.join("2026").join("議事録.md");
        put(&deep, "---\ntitle: 議事録\n---\n\n本文\n");
        let outside = t.path().join("よそ.md");
        put(&outside, "x\n");
        assert_eq!(of(&deep), None);
        set_dir(&dir, true).unwrap();
        // サブフォルダの中のノートと、まだ作成していないノートもロックされることを確認する。
        assert_eq!(of(&deep), Some(Why::Folder(dir.clone())));
        let made = dir.join("2026").join("これから.md");
        assert_eq!(of(&made), Some(Why::Folder(dir.clone())), "まだ無いノートも錠");
        assert_eq!(of(&outside), None, "外のノートまで錠にしない");
        set_dir(&dir, false).unwrap();
        assert_eq!(of(&deep), None);
    }

    #[test]
    fn 錠をかける_やめる() {
        let t = tempfile::tempdir().unwrap();
        let a = t.path().join("a.md");
        put(&a, "---\ntitle: a\ncreated: 2026-09-18\n---\n\n本文\n");
        set_note(&a, true).unwrap();
        let text = std::fs::read_to_string(&a).unwrap();
        assert!(text.contains("locked: true"), "{text}");
        // 本文は変更しないことを確認する。
        assert!(text.ends_with("本文\n"), "{text}");
        assert!(text.contains("title: a"), "タイトルを落とした: {text}");
        assert_eq!(of(&a), Some(Why::Note));
        set_note(&a, false).unwrap();
        let text = std::fs::read_to_string(&a).unwrap();
        assert!(!text.contains("locked"), "{text}");
        assert_eq!(of(&a), None);
    }

    #[test]
    fn 画面に見せる形() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("仕事");
        let a = dir.join("a.md");
        put(&a, "x\n");
        assert_eq!(tell(&a)["locked"], false);
        set_dir(&dir, true).unwrap();
        assert_eq!(tell(&a)["why"], "folder");
        assert_eq!(tell(&a)["dir"], dir.to_string_lossy().to_string());
    }
}
