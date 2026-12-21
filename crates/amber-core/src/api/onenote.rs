//! OneNote を取り込む操作（依頼 621）。デスクトップ版だけの機能で、iPhone 版のビルドには含めない。
//! デスクトップ版は、大きいノートブックを読む間もノートの一覧と保存を待たせないため、別のエンジンで実行する。

use super::*;

pub(super) fn find(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let dirs: Vec<std::path::PathBuf> = p["dirs"]
        .as_array()
        .map(|a| a.iter().filter_map(|d| d.as_str()).map(Into::into).collect())
        .unwrap_or_default();
    let got: Vec<_> = crate::onenote::find(&dirs)
        .into_iter()
        .map(|f| serde_json::json!({
            "path": f.path.to_string_lossy(),
            "name": f.name,
            "bytes": f.bytes,
            "modified": f.modified,
        }))
        .collect();
    Ok(serde_json::json!({ "found": got }))
}

pub(super) fn open(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let (key, mut sum) = crate::onenote::open(std::path::Path::new(&arg(p, "path")))?;
    sum["key"] = key.into();
    Ok(sum)
}

pub(super) fn write(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let key = p["key"].as_u64().ok_or_else(|| anyhow::anyhow!("key がありません"))?;
    let i = p["i"].as_u64().ok_or_else(|| anyhow::anyhow!("i がありません"))? as usize;
    let to = arg(p, "to");
    if to.is_empty() {
        anyhow::bail!("出力先がありません");
    }
    let w = crate::onenote::write(key, i, std::path::Path::new(&to))?;
    Ok(serde_json::json!({
        "dir": w.dir.to_string_lossy(),
        "pages": w.pages,
        "pictures": w.pictures,
        "files": w.files,
    }))
}

pub(super) fn close(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    if let Some(key) = p["key"].as_u64() {
        crate::onenote::close(key);
    }
    Ok(serde_json::json!({ "ok": true }))
}
