//! 同期と共有の操作。手順の決定と記録だけを行い、通信は呼び出し側が行う。
//! `api::call` の対応表から呼ばれる。引数と結果の形は、`api.rs` の説明のとおりである。

use super::*;

/// 端末のファイルを走査し、同期先の一覧と前回の記録に照合して、同期の手順の一覧を返す。
/// 同期先の一覧は、呼び出し側が取得して渡す。
pub(super) fn syncplan(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let who = p["who"].as_str().unwrap_or("drive");
    let stop = std::sync::atomic::AtomicBool::new(false);
    let (found, walk) = crate::note::list(
        &root,
        crate::survey::Limits { depth: 6, rows: crate::survey::ALL, hidden: false, size_budget: 0 },
        &stop,
    );
    // すべてのノートを数えられなかった場合は、同期の手順を作成しない（依頼 691）。
    // 数えられなかったノートが「端末で削除した」と判定され、同期先から削除されるためである。
    if walk.partial() {
        anyhow::bail!(
            "ノートが多すぎるか、フォルダが深すぎるため、すべてのノートを数えられませんでした（{} 件で打ち切り）。同期先のノートを消してしまわないよう、同期を止めています",
            walk.rows.len()
        );
    }
    let mut here: Vec<crate::sync::Here> = found
        .iter()
        .map(|f| crate::sync::Here {
            rel: f.rel.clone(),
            // 変更されていないファイルは読み直さない。読み直すと、30 秒ごとにすべてのファイルを読むためである。
            hash: crate::sync::print_of(&f.note.path),
        })
        .collect();
    // 画像も一緒に同期する（依頼 497）。
    here.extend(crate::sync::assets(&root));
    // 「同期しない」と設定したフォルダを、端末の一覧・同期先の一覧・前回の記録のすべてから除く（依頼 655）。
    // 端末の一覧からだけ除くと、「端末で削除した」と判定され、同期先のノートが削除されるためである。
    let skip = crate::notebook::read(&root).skip;
    // ほかの人から受け取った共有フォルダも除く（RQ-F-SYN-23）。中身は相手の Drive にあり、別の同期で扱う。
    // 除かないと、相手のノートが自分の Drive にもアップロードされ、同じノートが 2 つに分かれる。
    let away = crate::notebook::received(&root).map(|(rel, _)| rel).unwrap_or_default();
    here.retain(|h| !crate::notebook::inside(&h.rel, &away));
    if !skip.is_empty() {
        here.retain(|h| !crate::notebook::skipped(&h.rel, &skip));
    }
    let mut there: Vec<crate::sync::There> = p["remote"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| {
                    Some(crate::sync::There {
                        rel: v.get("rel")?.as_str()?.to_string(),
                        id: v.get("id")?.as_str()?.to_string(),
                        tag: v.get("tag")?.as_str()?.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    there.retain(|t| !crate::notebook::inside(&t.rel, &away));
    if !skip.is_empty() {
        there.retain(|t| !crate::notebook::skipped(&t.rel, &skip));
    }
    let mut was = crate::sync::recall(&root, who);
    was.retain(|w| !crate::notebook::inside(&w.rel, &away));
    if !skip.is_empty() {
        was.retain(|w| !crate::notebook::skipped(&w.rel, &skip));
    }
    // 端末で改名し、まだ同期先に反映していないファイル（依頼 492）。
    let moves = crate::sync::moves(&root, who);
    let steps: Vec<serde_json::Value> = crate::sync::plan_with_moves(&here, &there, &was, &moves)
        .into_iter()
        .map(|s| step_json(s, &was))
        .collect();
    Ok(serde_json::json!({ "steps": steps }))
}

/// 同期の手順の1つを、画面に渡す形にする。競合の手順には、分かれる前の版のハッシュ（`base`）を付ける。
fn step_json(s: crate::sync::Step, was: &[crate::sync::Was]) -> serde_json::Value {
    let from = match &s {
        crate::sync::Step::MoveThere { from, .. }
        | crate::sync::Step::MoveHere { from, .. } => Some(from.clone()),
        _ => None,
    };
    let (id, rel) = match &s {
        crate::sync::Step::Up { id, rel } => (id.clone(), rel.clone()),
        crate::sync::Step::Down { id, rel }
        | crate::sync::Step::DropThere { id, rel }
        | crate::sync::Step::Clash { id, rel } => (Some(id.clone()), rel.clone()),
        crate::sync::Step::DropHere { rel } => (None, rel.clone()),
        crate::sync::Step::MoveThere { id, to, .. }
        | crate::sync::Step::MoveHere { id, to, .. } => (Some(id.clone()), to.clone()),
    };
    // 競合した場合は、分かれる前の版のハッシュを付ける。
    // 呼び出し側は、ハッシュを `baseread` に渡して分かれる前の中身を取得し、三方向マージを行う。
    let base = match &s {
        crate::sync::Step::Clash { .. } => was
            .iter()
            .find(|w| w.rel == rel)
            .map(|w| serde_json::Value::String(w.hash.clone()))
            .unwrap_or(serde_json::Value::Null),
        _ => serde_json::Value::Null,
    };
    serde_json::json!({ "do": s.word(), "rel": rel, "id": id, "base": base, "from": from,
                        "bin": crate::sync::is_asset(&rel) })
}

/// 同期先で改名されたファイルを、端末でも改名する（`movehere`）。同じ名前がある場合は番号を付ける。
/// 番号を付けた場合は、同期先にも反映する改名として記録する。
pub(super) fn syncmove(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let from = root.join(arg(p, "from"));
    let want = arg(p, "to");
    let to = root.join(&want);
    if !from.is_file() {
        anyhow::bail!("{} がありません", from.display());
    }
    let (to, deviated) = if to.exists() {
        let dir = to.parent().map(std::path::Path::to_path_buf).unwrap_or_else(|| root.clone());
        let stem = to.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let mut n = 2;
        let mut at = dir.join(format!("{stem}.{n}.md"));
        while at.exists() && n < 1000 {
            n += 1;
            at = dir.join(format!("{stem}.{n}.md"));
        }
        (at, true)
    } else {
        (to, false)
    };
    let rewrote = crate::naming::relocate(&root, &from, &to, deviated)?;
    let rel = to
        .strip_prefix(&root)
        .map(|r| r.to_string_lossy().replace('\\', "/"))
        .unwrap_or(want);
    Ok(serde_json::json!({ "path": to.display().to_string(), "rel": rel, "deviated": deviated, "rewrote": rewrote }))
}

/// ファイル名が作成日時のままのノートを、一度だけ、タイトルに合わせて改名する（依頼 492）。
pub(super) fn tidynames(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let done: Vec<serde_json::Value> = crate::naming::tidy_names(&root)
        .into_iter()
        .map(|(a, b)| serde_json::json!({ "from": a.display().to_string(), "to": b.display().to_string() }))
        .collect();
    Ok(serde_json::json!({ "renamed": done }))
}

/// ファイル 1 件のハッシュ（`sync::fingerprint`）を返す。アップロードの際に、同期先へメタデータとして付ける。
pub(super) fn syncprint(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let bytes = std::fs::read(arg(p, "path")).unwrap_or_default();
    Ok(serde_json::json!({ "print": crate::sync::fingerprint(&bytes) }))
}

/// 同期先からダウンロードしたファイルを保存する。親のフォルダが無い場合は作成する。
/// 途中で止まっても書きかけのノートを残さないように、仮の名前で書き込んでから改名する。
pub(super) fn syncdown(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let path = std::path::PathBuf::from(arg(p, "path"));
    let text = arg(p, "text");
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("md.amber-part");
    std::fs::write(&tmp, text.as_bytes())?;
    std::fs::rename(&tmp, &path)?;
    Ok(serde_json::json!({
        "ok": true,
        // 書き込んだ中身のハッシュ。呼び出し側が `synced` に渡す（依頼 675）。
        "print": crate::sync::fingerprint(text.as_bytes()),
        "stamp": crate::stamp::of(&path).as_ref().map(stamp_json),
    }))
}

/// 分かれる前の版の中身（`synced` が保存したもの）を返す。無い場合は null を返す。
pub(super) fn baseread(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let hash = arg(p, "hash");
    let at = root.join(".amber").join("base").join(&hash);
    Ok(serde_json::json!({ "text": std::fs::read_to_string(at).ok() }))
}

/// 同期が終わったファイルだけを記録する。残りは次の同期で扱う。
pub(super) fn synced(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let who = p["who"].as_str().unwrap_or("drive");
    // 同期した版の中身を `.amber/base/<ハッシュ>` に保存する。三方向マージで、分かれる前の版として使うためである。
    let keep_base = p["base"].as_bool().unwrap_or(true);
    let done: Vec<crate::sync::Was> = p["done"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| {
                    let rel = v.get("rel")?.as_str()?.to_string();
                    // 呼び出し側が渡す、同期した中身のハッシュを記録する（依頼 675）。改名だけの場合は、ファイルから計算する。
                    // 同期の途中で入力した文字を「同期済み」と記録すると、アップロードされずに上書きされるためである。
                    let hash = match v.get("hash").and_then(|h| h.as_str()) {
                        Some(h) if !h.is_empty() => h.to_string(),
                        _ => crate::sync::fingerprint(
                            &std::fs::read(root.join(&rel)).unwrap_or_default(),
                        ),
                    };
                    Some(crate::sync::Was {
                        rel,
                        hash,
                        id: v.get("id")?.as_str()?.to_string(),
                        tag: v.get("tag")?.as_str()?.to_string(),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let gone: Vec<String> = p["gone"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    if keep_base {
        let dir = root.join(".amber").join("base");
        std::fs::create_dir_all(&dir)?;
        for d in &done {
            // 画像はマージしないため、分かれる前の版を保存しない。
            if crate::sync::is_asset(&d.rel) {
                continue;
            }
            let at = dir.join(&d.hash);
            if !at.exists() {
                if let Ok(bytes) = std::fs::read(root.join(&d.rel)) {
                    // ハッシュが一致する場合だけ保存する。同期の途中で書き換わった内容は、分かれる前の版ではないためである。
                    // 保存しなかったノートは、競合した場合に、異なる箇所を利用者が選択する。
                    if crate::sync::fingerprint(&bytes) == d.hash {
                        let _ = std::fs::write(&at, bytes);
                    }
                }
            }
        }
    }
    crate::sync::remember(&root, who, &done, &gone)?;
    // 同期先に反映した改名（`movethere` を実行したパス）は、記録から削除する。
    let moved: Vec<String> = p["moved"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    crate::sync::forget_moves(&root, who, &moved);
    if keep_base {
        // 同期先（`who`）の記録から参照されていない版は削除する。`.amber/base` の容量が増え続けるのを防ぐためである。
        let live: std::collections::HashSet<String> =
            crate::sync::recall(&root, who).into_iter().map(|w| w.hash).collect();
        if let Ok(rd) = std::fs::read_dir(root.join(".amber").join("base")) {
            for e in rd.flatten() {
                if let Some(name) = e.file_name().to_str() {
                    if !live.contains(name) {
                        let _ = std::fs::remove_file(e.path());
                    }
                }
            }
        }
    }
    Ok(serde_json::json!({ "kept": done.len(), "dropped": gone.len() }))
}

/// フォルダに目印のファイルを置き、共有フォルダにする（`off` の場合は解除する）。フォルダが無い場合は作成する。
/// 目印はフォルダと一緒に同期されるため、受け取った利用者は設定しなくてよい。
pub(super) fn share(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let folder = p["folder"].as_str().unwrap_or("").trim_matches('/');
    let dir = if folder.is_empty() { root.clone() } else { root.join(folder) };
    if p["off"].as_bool().unwrap_or(false) {
        crate::notebook::unmark_share(&dir)?;
    } else {
        let by = p["by"].as_str().unwrap_or("");
        let today = p["today"].as_str().unwrap_or("");
        crate::notebook::mark_share(&dir, by, today)?;
    }
    let stop = std::sync::atomic::AtomicBool::new(false);
    let walk = crate::survey::survey(&root, crate::survey::Limits {
        depth: 6, rows: crate::survey::ALL, hidden: false, ..Default::default()
    }, &stop);
    Ok(serde_json::json!({ "shares": crate::notebook::shares(&root, &walk.rows) }))
}

/// 端末で同期しない、最上位のフォルダの名前の一覧を返す（依頼 655）。
/// 空の文字列は、フォルダに入っていないノートを表す。
pub(super) fn skip(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    Ok(serde_json::json!({ "skip": crate::notebook::read(&root).skip }))
}

/// 同期しないフォルダの一覧を、渡された一覧で置き換える。
pub(super) fn skipset(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let mut book = crate::notebook::read(&root);
    book.skip = p["skip"]
        .as_array()
        .map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    book.skip.sort();
    book.skip.dedup();
    crate::notebook::write(&root, &book)?;
    Ok(serde_json::json!({ "skip": book.skip }))
}

/// 分かれる前・端末・同期先の 3 つの内容をマージし、結果と、同期先から来た行の番号を返す。
/// 通信とファイルへの保存は、呼び出し側が行う。
pub(super) fn merge(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let m = crate::merge::merge(&arg(p, "was"), &arg(p, "ours"), &arg(p, "theirs"));
    Ok(serde_json::json!({
        "text": m.text,
        "came": m.came,
        "both": m.both,
        "eyes": m.needs_eyes(),
        // 競合した場所（利用者が 3 つの選択肢から選ぶ）。端末の行の範囲と、直後に続く同期先の行の範囲である。
        "spots": m.spots.iter().map(|s| serde_json::json!({
            "ours": [s.ours.0, s.ours.1], "theirs": [s.theirs.0, s.theirs.1],
        })).collect::<Vec<_>>(),
        // front matter で競合したキー（本文には端末の値を入れてある）。
        "fields": m.fields.iter().map(|f| serde_json::json!({
            "key": f.key, "ours": f.ours, "theirs": f.theirs,
        })).collect::<Vec<_>>(),
    }))
}

/// ほかの人から受け取った共有フォルダを、ルートの直下に用意する（RQ-F-SYN-23）。
/// フォルダの名前は core が決め、利用者には選択させない。
pub(super) fn receive(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let rel = crate::notebook::receive(&root, &arg(p, "id"), &arg(p, "name"), &arg(p, "by"), &arg(p, "today"))?;
    Ok(serde_json::json!({ "rel": rel, "path": root.join(&rel).display().to_string() }))
}

/// 共有フォルダへ移したノートの、移動前のフォルダを記録する。共有をやめたときに、元のフォルダへ戻すためである。
/// `forget` の場合は記録を削除する。相手に見えるノートには書かず、`.amber/settings.json` に保存する。
pub(super) fn came(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let rel = arg(p, "rel");
    if p["forget"].as_bool().unwrap_or(false) {
        crate::notebook::came_back(&root, &rel);
    } else {
        crate::notebook::came_from(&root, &rel, &arg(p, "from"))?;
    }
    Ok(serde_json::json!({ "came": crate::notebook::read(&root).came }))
}
