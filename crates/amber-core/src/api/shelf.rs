//! フォルダと保存場所の操作、ノートのコピー・移動・削除、外部のファイルの取り込みを行う。
//! `api::call` の対応表から呼ばれる。引数と結果の形は `api.rs` の説明にある。

use super::*;

/// お気に入りフォルダを作成する、または記録から削除する。記録が必要なのは空のフォルダだけである。
/// 空でないフォルダは、中のノートがフォルダの名前を持っているため。
pub(super) fn shelf(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let name = arg(p, "name");
    if p["drop"].as_bool().unwrap_or(false) {
        crate::notebook::drop_star(&root, &name)?;
    } else {
        crate::notebook::add_star(&root, &name)?;
    }
    Ok(serde_json::json!({ "stars": crate::notebook::read(&root).stars }))
}

/// フォルダの色を設定する。色を選ぶのは利用者である。amber は色の候補を表示するだけで、
/// 色を自動では決めない。
pub(super) fn color(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let folder = arg(p, "folder");
    crate::notebook::set_color(&root, &folder, p["color"].as_str())?;
    Ok(serde_json::json!({ "colors": crate::notebook::read(&root).colors }))
}

/// すべてのノートを新しい保存ディレクトリへ移す。デスクトップ版と同じ `notebook::migrate` を呼ぶ。
/// コピー → 確認 → 削除の順で処理し、既存のファイルは一切上書きしない。
pub(super) fn migrate(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let from = std::path::PathBuf::from(arg(p, "from"));
    let to = std::path::PathBuf::from(arg(p, "to"));
    Ok(serde_json::json!({ "moved": crate::notebook::migrate(&from, &to)? }))
}

/// 保存フォルダの外から Markdown ファイルを取り込む。既存のファイルは上書きしない（`notebook::bring`）。
pub(super) fn bring(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let to = std::path::PathBuf::from(arg(p, "to"));
    keep_out(p, &to.join("入れるもの.md"))?;
    let files: Vec<std::path::PathBuf> = p["files"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str()).map(std::path::PathBuf::from).collect())
        .unwrap_or_default();
    let r = crate::notebook::bring(&files, &to)?;
    Ok(serde_json::json!({ "put": r.put, "renamed": r.renamed, "failed": r.failed }))
}

/// 保存フォルダの外から開いたノートを、画像と一緒に保存フォルダへ取り込む（依頼 658）。
/// コピーした内容を確認できた場合だけ、元のノートを削除する（`notebook::adopt`）。
pub(super) fn adopt(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let note = std::path::PathBuf::from(arg(p, "path"));
    let to = std::path::PathBuf::from(arg(p, "to"));
    keep_out(p, &note)?;
    keep_out(p, &to.join("取り込むもの.md"))?;
    let r = crate::notebook::adopt(&note, &to)?;
    Ok(serde_json::json!({
        "path": r.path.display().to_string(),
        "images": r.images,
        "renamed": r.renamed,
    }))
}

/// フォルダ（ノートブック）を削除する、または名前を変更する。
pub(super) fn book(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let root = root.canonicalize()?;
    let from = root.join(arg(p, "book"));
    let inside = |at: &std::path::Path| -> anyhow::Result<std::path::PathBuf> {
        let full = at.canonicalize()?;
        if !full.starts_with(&root) {
            anyhow::bail!("保存ディレクトリの外は操作できません");
        }
        Ok(full)
    };
    let from = inside(&from)?;
    if p["drop"].as_bool().unwrap_or(false) {
        // すべてのノートが削除されるのを防ぐため、保存フォルダ自体の削除はエラーにする（依頼 714）。
        // `.` や `仕事/..` も保存フォルダを指すため、文字列ではなく正規化したパスで比較する。
        if from == root {
            anyhow::bail!("保存ディレクトリそのものは消せません");
        }
        let n = crate::note::list(
            &from,
            crate::survey::Limits { depth: 9, rows: crate::survey::ALL, hidden: false, ..Default::default() },
            &std::sync::atomic::AtomicBool::new(false),
        )
        .0
        .len();
        std::fs::remove_dir_all(&from)?;
        return Ok(serde_json::json!({ "gone": n }));
    }
    // 名前の `/` は全角に置き換え、階層を作らない（依頼 797）。
    let name = crate::naming::leaf_name(&arg(p, "name"));
    let name = name.as_str();
    if name.is_empty() || name == "." || name == ".." {
        anyhow::bail!("フォルダの名前に使えません");
    }
    let to = from
        .parent()
        .map(|d| d.join(name))
        .ok_or_else(|| anyhow::anyhow!("いちばん外側は変えられません"))?;
    if to.exists() {
        anyhow::bail!("{name} はもうあります");
    }
    std::fs::rename(&from, &to)?;
    Ok(serde_json::json!({ "path": to.display().to_string() }))
}

/// どのノートも参照していない画像の一覧を返す（依頼 449）。画像の削除は呼び出し側が行う。
/// 読めないノートがある場合は、使用中の画像を削除しないように、読めなかったことを `unsure` で返す。
pub(super) fn spare(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let (dir, walk) = survey_all(p)?;
    let got = crate::spare::find(&dir, &walk.rows);
    Ok(serde_json::json!({
        "pictures": got.spare.iter().map(|s| serde_json::json!({
            "path": s.path.to_string_lossy(),
            "rel": s.rel,
            "bytes": s.bytes,
            "when": s.when,
            "note": s.note,
        })).collect::<Vec<_>>(),
        "bytes": got.spare.iter().map(|s| s.bytes).sum::<u64>(),
        "unsure": got.unsure,
    }))
}

/// 同じ中身のノートを、もう 1 つ作成する（依頼 412）。
pub(super) fn copy(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let at = std::path::PathBuf::from(arg(p, "path"));
    // `dir` を渡された場合は、`dir` のフォルダへコピーする（テンプレートから作成する場合）。
    let into = p["dir"].as_str().map(std::path::PathBuf::from);
    keep_out(p, into.as_deref().map(|d| d.join("写し.md")).as_deref().unwrap_or(&at))?;
    let made = crate::note::duplicate(&at, into.as_deref(), &crate::note::today())?;
    Ok(serde_json::json!({ "path": made.display().to_string() }))
}

/// ノートを、画像と一緒に別のフォルダへ移動する。
/// `root` がある場合は、同期で名前の変更として扱えるように、履歴と同期の記録も移す（依頼 496）。
pub(super) fn move_note(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let note = std::path::PathBuf::from(arg(p, "path"));
    let dir = std::path::PathBuf::from(arg(p, "dir"));
    keep_out(p, &note)?;
    keep_out(p, &dir.join(note.file_name().map(std::ffi::OsString::from).unwrap_or_default()))?;
    refuse_leaving(&note, &dir)?;
    let at = crate::note::move_to(&note, &dir)?;
    if let Some(root) = p["root"].as_str().filter(|r| !r.is_empty()) {
        let root = std::path::PathBuf::from(root);
        if at != note {
            crate::naming::carry(&root, &note, &at, true);
        }
    }
    Ok(serde_json::json!({ "path": at.display().to_string() }))
}

/// クラウドのフォルダの中に、amber の保存フォルダを用意する。
/// 同じ場所を再び選択できるように、`mkbook` と異なり、フォルダが既にある場合もエラーにしない。
pub(super) fn place(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let dir = std::path::PathBuf::from(arg(p, "dir"));
    if dir.as_os_str().is_empty() {
        anyhow::bail!("場所がありません");
    }
    std::fs::create_dir_all(&dir)?;
    Ok(serde_json::json!({ "dir": dir.to_string_lossy() }))
}

/// ノートブック（フォルダ）を新しく作成する。既にある場合はエラーにする。
pub(super) fn mkbook(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let dir = std::path::PathBuf::from(arg(p, "dir"));
    if dir.as_os_str().is_empty() {
        anyhow::bail!("名前がありません");
    }
    if dir.exists() {
        anyhow::bail!("{} はもうあります", dir.display());
    }
    std::fs::create_dir_all(&dir)?;
    Ok(serde_json::json!({ "path": dir.display().to_string() }))
}

/// ノートのファイルを完全に削除する。元には戻せないため、呼び出し側が利用者に確認してから呼ぶ。
pub(super) fn delete(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let path = std::path::PathBuf::from(arg(p, "path"));
    if !path.is_file() {
        anyhow::bail!("{} がありません", path.display());
    }
    keep_out(p, &path)?;
    std::fs::remove_file(&path)?;
    Ok(serde_json::json!({ "ok": true }))
}
