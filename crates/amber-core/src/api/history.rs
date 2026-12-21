//! 過去の版とバックアップの操作。
//! `api::call` の対応表から呼ばれる。引数と結果の形は `api.rs` の説明のとおりである。

use super::*;

/// ---- 以前の版（履歴） ----------------------------------------------
///
/// **履歴の判断は core で行う。** いつ 1 世代として保存するか、何世代残すか、いつ削除するかは、
/// デスクトップ版と iPhone 版で同じである必要がある。同じフォルダを 2 つの端末で使うため、
/// 決まりが異なると、片方の端末が削除した版を、もう片方の端末が残っていると判断するため。
/// 現在の内容を 1 つの版として保存する。前回の保存から `gap` 秒たっていない場合は何もしない。
pub(super) fn keep(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "root"));
    let note = std::path::PathBuf::from(arg(p, "path"));
    let gap = p["gap"].as_u64().unwrap_or(300);
    let force = p["force"].as_bool().unwrap_or(false);
    let kept = p["kept"].as_bool().unwrap_or(false);
    let text = match p["text"].as_str() {
        Some(t) => t.to_string(),
        None => std::fs::read_to_string(&note)?,
    };
    let stamp = crate::history::keep(&root, &note, &text, gap, force, kept)?;
    Ok(serde_json::json!({ "stamp": stamp }))
}

/// 以前の版を、新しい順に返す。`path` はノートでもフォルダでもよい。
pub(super) fn history(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "root"));
    let at = std::path::PathBuf::from(arg(p, "path"));
    let rows: Vec<serde_json::Value> = crate::history::list(&root, &at)?
        .into_iter()
        .map(|v| {
            serde_json::json!({
                "stamp": v.stamp,
                "when": crate::history::spoken(&v.stamp),
                "note": v.note,
                "kept": v.kept,
                "bytes": v.bytes,
            })
        })
        .collect();
    Ok(serde_json::json!({
        "versions": rows,
        "gens": crate::history::KEEP_GENS,
        "days": crate::history::KEEP_DAYS,
    }))
}

/// 1 つの版の中身を返す。
pub(super) fn oldtext(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "root"));
    let note = std::path::PathBuf::from(arg(p, "path"));
    let text = crate::history::read(&root, &note, arg(p, "stamp").as_str())?;
    Ok(serde_json::json!({ "text": text }))
}

/// 「残す」の指定を付ける／外す。
pub(super) fn keepmark(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "root"));
    let note = std::path::PathBuf::from(arg(p, "path"));
    crate::history::mark(&root, &note, arg(p, "stamp").as_str(),
                         p["kept"].as_bool().unwrap_or(true))?;
    Ok(serde_json::json!({ "ok": true }))
}

/// バックアップの zip を保存ディレクトリへ戻す。デスクトップ版と同じ `notebook::restore` を呼ぶ。
pub(super) fn restore(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let zip = std::path::PathBuf::from(arg(p, "zip"));
    let to = std::path::PathBuf::from(arg(p, "to"));
    keep_out(p, &to.join("戻すもの.md"))?;
    let (put, kept) = crate::notebook::restore(&zip, &to)?;
    Ok(serde_json::json!({ "put": put, "kept": kept }))
}

/// バックアップを、どこにでも保存できる zip として作成する。
///
/// 範囲は呼び出し側が選択し、結果は zip のファイルで返す。amber はクラウドの保存先を知らないが、
/// iPhone の共有シートはすべての保存先を扱えるため。フォルダのコピーではなく zip にする理由は、
/// フォルダはメールアプリに添付できないためである。
///
/// `all`: ノートのルート配下のすべて。画像も含む。
/// `book`: ノートブック 1 つとその配下。
/// `tag`: そのタグを持つすべてのノート。場所は問わない。
/// `note`: ノート 1 つ。
pub(super) fn backup(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let scope = arg(p, "scope");
    let what = arg(p, "what");
    let mut sources: Vec<std::path::PathBuf> = Vec::new();
    // ファイル名は「何が入っているか」と日付にする。全体のバックアップの名前は `amber` で始める。
    let mut name = String::from("amber");
    match scope.as_str() {
        "all" => sources.push(root.clone()),
        "book" => {
            sources.push(root.join(&what));
            name = what.replace('/', "-");
        }
        "note" => {
            sources.push(std::path::PathBuf::from(&what));
            name = std::path::Path::new(&what)
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "note".into());
        }
        "tag" => {
            let limits = crate::survey::Limits {
                depth: 6, rows: crate::survey::ALL, hidden: false, ..Default::default()
            };
            let stop = std::sync::atomic::AtomicBool::new(false);
            let (found, _) = crate::note::list(&root, limits, &stop);
            for f in &found {
                if f.note.tags.iter().any(|t| t == &what) {
                    sources.push(f.note.path.clone());
                }
            }
            if sources.is_empty() {
                anyhow::bail!("#{what} のノートがありません");
            }
            name = format!("tag-{what}");
        }
        other => anyhow::bail!("知らない範囲: {other}"),
    }
    for s in &sources {
        if !s.exists() {
            anyhow::bail!("{} がありません", s.display());
        }
    }
    // 保存先の指定が無い場合は、アプリの一時フォルダに置く。名前には中身と日付を入れる。
    // `backup.zip` という名前ばかりだと、利用者がどれがどのバックアップかを区別できないため。
    let dir = std::path::PathBuf::from(arg(p, "into"));
    let dir = if dir.as_os_str().is_empty() { std::env::temp_dir() } else { dir };
    std::fs::create_dir_all(&dir)?;
    let at = dir.join(format!("{name}-{}.zip", crate::note::today()));
    let _ = std::fs::remove_file(&at);
    let cancel = std::sync::atomic::AtomicBool::new(false);
    let mut nothing = |_: usize, _: usize| {};
    let mut ctl = crate::Ctl { cancel: &cancel, on_progress: &mut nothing };
    // 何のバックアップかを zip の中に書いておく。戻す際に、先頭のフォルダを外すかどうかを
    // この情報で決めるため（`zipbox::LABEL` を参照）。
    let label = serde_json::json!({
        "scope": scope, "what": what, "made": crate::note::today(),
    })
    .to_string();
    let files = crate::zipbox::create_labelled(&sources, &at, Some(&label), &mut ctl)?;
    Ok(serde_json::json!({
        "path": at.display().to_string(),
        "files": files,
    }))
}
