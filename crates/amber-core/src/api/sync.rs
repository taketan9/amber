//! 同期と共有の操作。通信は呼び出し側が行い、ここでは手順を決めて記録を残す。
//! `api::call` の対応表から呼ばれる。引数と結果の形は `api.rs` の説明のとおりである。

use super::*;

/// 同期の合わせ方を決める。**この操作は同期先と通信しない。**
///
/// 同期先にあるファイルの一覧は、呼び出し側が取得して渡す。通信は I/O であり、core の外で行うため。
/// この操作は、手元のファイルを走査して指紋（ハッシュ）を取得し、前回の同期の記録と
/// 照合して、**各ファイルを送るか受け取るかを決める。**
pub(super) fn syncplan(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let who = p["who"].as_str().unwrap_or("drive");
    let stop = std::sync::atomic::AtomicBool::new(false);
    let (found, walk) = crate::note::list(
        &root,
        crate::survey::Limits { depth: 6, rows: crate::survey::ALL, hidden: false, size_budget: 0 },
        &stop,
    );
    // **すべてのノートを数えられなかった場合は、同期の手順を作成しない**（依頼 691）。
    // 数えられなかったノートは「手元で削除した」と判断され、Drive から削除する手順が作成されるため。
    // 走査の上限そのものをどうするかは、本人が決める。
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
            // 変わっていないファイルは読み直さない（読み直すと、30 秒ごとにすべてのファイルを読むことになるため）
            hash: crate::sync::print_of(&f.note.path),
        })
        .collect();
    // 画像も一緒に同期する（依頼 497）。
    here.extend(crate::sync::assets(&root));
    // **この端末で「同期しない」と設定したフォルダは、存在しないものとして
    // 同期の手順を作成する**（依頼 655）。手元の一覧・同期先の一覧・前回の同期の記録の
    // すべてから除く。
    //
    // **3 つとも除くことが重要である。** 手元の一覧からだけ除くと「手元で削除した」と
    // 判断され、同期先のファイルを削除する手順が作成されるため。その結果、除いたフォルダの
    // ノートが家族の端末から削除される。本人が決めたのは
    // 「これから同期しないだけで、同期先のものは削除しない」である。
    let skip = crate::notebook::read(&root).skip;
    // **ほかの人から受け取った共有フォルダも、存在しないものとして扱う**（RQ-F-SYN-23）。
    // そのフォルダの中身は相手の Drive にあり、別の同期（`path` にそのフォルダを渡す）で扱うためである。
    // 除かないと、相手のノートを自分の Drive にもう 1 つアップロードし、同じノートが 2 つに分かれる。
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
    // 手元で改名し、まだ同期先に反映していないファイル（依頼 492）。
    let moves = crate::sync::moves(&root, who);
    let steps: Vec<serde_json::Value> = crate::sync::plan_with_moves(&here, &there, &was, &moves)
        .into_iter()
        .map(|s| step_json(s, &was))
        .collect();
    Ok(serde_json::json!({ "steps": steps }))
}

/// 同期の手順の1つを、画面に渡す形にする。競合の手順には、分かれる前の版の指紋（`base`）を付ける。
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
    // **競合した場合は、分かれる前の版の指紋を付ける。** 呼び出し側は
    // `baseread` でその中身を取得し、3 方向でマージする。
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

/// 同期先で改名されたファイルを、手元でも改名する（`movehere`）。その名前が既に使われている
/// 場合は番号を付け、**番号を付けた改名は、同期先へ反映するものとして記録する。**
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

/// 作成時刻の名前のまま残っているノートを、一度だけタイトルの名前にそろえる（決めごと 7）。
pub(super) fn tidynames(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let done: Vec<serde_json::Value> = crate::naming::tidy_names(&root)
        .into_iter()
        .map(|(a, b)| serde_json::json!({ "from": a.display().to_string(), "to": b.display().to_string() }))
        .collect();
    Ok(serde_json::json!({ "renamed": done }))
}

/// ファイル 1 件の指紋（`sync::fingerprint`）を返す。アップロードの際に、同期先へメタデータとして付ける。
pub(super) fn syncprint(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let bytes = std::fs::read(arg(p, "path")).unwrap_or_default();
    Ok(serde_json::json!({ "print": crate::sync::fingerprint(&bytes) }))
}

/// 同期先からダウンロードしたファイルを保存する。**親のフォルダが無ければ作成し、仮の名前で
/// 書き込んでから改名する**（Git が object を書く方法と同じ）。途中で処理が止まっても、
/// 書きかけのノートを残さないため。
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
        // 書き込んだ中身の指紋（`synced` に渡すため・依頼 675）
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

/// 同期が終わったファイルを記録する。
///
/// **すべて記録するか何も記録しないか、の方式にはしない。** その方式では、電波の悪い場所で
/// 1 件も同期が進まなくなるため。同期できたファイルだけを記録し、残りは次回に同期する。
pub(super) fn synced(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let who = p["who"].as_str().unwrap_or("drive");
    // **同期した版の中身を保存する**（Git の merge base と同じ考え方）。
    // 指紋だけでは 3 方向のマージができないため。保存先は `.amber/base/<指紋>` である。
    let keep_base = p["base"].as_bool().unwrap_or(true);
    let done: Vec<crate::sync::Was> = p["done"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| {
                    let rel = v.get("rel")?.as_str()?.to_string();
                    // **同期した中身の指紋**を記録する（依頼 675）。呼び出し側が渡す指紋は、
                    // `syncprint` または `syncdown` が計算したものである。
                    // ディスクから計算し直すと、同期の途中で入力した文字が「同期済み」と記録され、
                    // アップロードされないまま後で上書きされるため。
                    // 指紋が渡されない場合（改名だけの場合）は、現在のディスクの内容から計算する。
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
            // 画像の分かれる前の版は保存しない（画像はマージしないため不要である）。
            if crate::sync::is_asset(&d.rel) {
                continue;
            }
            let at = dir.join(&d.hash);
            if !at.exists() {
                if let Ok(bytes) = std::fs::read(root.join(&d.rel)) {
                    // **同期した版と同じ内容の場合だけ**保存する。途中で書き換わっていた場合は、
                    // 分かれる前の版ではないため。保存しなかった場合は、マージの際にすべての箇所を
                    // 利用者が選択する。内容を失うより安全なため。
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
        // どの記録からも参照されていない版は削除する。`.amber/base` の容量が増え続けないようにするため。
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

/// フォルダを共有フォルダにする（`off` の場合は解除する）。
///
/// **ファイルを共有相手に配るのは、クラウドの同期サービスである。** amber が行うのは、
/// そのフォルダに目印のファイルを 1 つ置くことだけである。そのため「このノートを共有する」は
/// ノートをそのフォルダへ移すことになり、既存のフォルダの仕組みがそのまま使える。
/// 目印のファイルはフォルダと一緒に同期されるため、**受け取った利用者は何も設定しなくてよい。**
///
/// フォルダが無い場合は作成する。「共有する」を押下した利用者に、その前に
/// 「フォルダを作る」を押下させないため。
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

/// **この端末で同期しないフォルダの一覧を返す**（依頼 655）。持つのは最上位のフォルダの名前だけである。
/// 空の文字列は「どのフォルダにも入っていないノート」を表す。
///
/// ノートの数を数えるのは画面の側が行う（画面は一覧を既に持っているため）。core は設定を保存するだけである。
pub(super) fn skip(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    Ok(serde_json::json!({ "skip": crate::notebook::read(&root).skip }))
}

/// 同期しないフォルダの一覧を書き換える。**一覧の全体を置き換える。** 追加と削除を別々の操作にすると、
/// 2 つの画面から同時に操作した場合に、片方の設定が失われるため。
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

/// 同じノートを 2 人が編集した場合に、内容をマージする。**この操作は通信しない。** 3 つの
/// 内容を受け取り、マージの結果と「どの行が同期先から来たか」を返すだけである。
/// ファイルに書き戻すのは呼び出し側である（通信も保存も I/O のため）。
pub(super) fn merge(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let m = crate::merge::merge(&arg(p, "was"), &arg(p, "ours"), &arg(p, "theirs"));
    Ok(serde_json::json!({
        "text": m.text,
        "came": m.came,
        "both": m.both,
        "eyes": m.needs_eyes(),
        // 競合した場所（利用者が 3 つの選択肢から選ぶ）。手元の行の範囲と、その直後の同期先の行の範囲。
        "spots": m.spots.iter().map(|s| serde_json::json!({
            "ours": [s.ours.0, s.ours.1], "theirs": [s.theirs.0, s.theirs.1],
        })).collect::<Vec<_>>(),
        // front matter で競合したキー（本文には手元の値を入れてある）。
        "fields": m.fields.iter().map(|f| serde_json::json!({
            "key": f.key, "ours": f.ours, "theirs": f.theirs,
        })).collect::<Vec<_>>(),
    }))
}

/// **ほかの人から受け取った共有フォルダを、ルートの直下に用意する**（RQ-F-SYN-23）。
/// 同期先で共有フォルダを見つけた画面が呼ぶ。フォルダの名前を決めるのは core である。
/// 利用者には選択させない（対象の利用者に、アプリをまたいだ操作をさせないため）。
pub(super) fn receive(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let rel = crate::notebook::receive(&root, &arg(p, "id"), &arg(p, "name"), &arg(p, "by"), &arg(p, "today"))?;
    Ok(serde_json::json!({ "rel": rel, "path": root.join(&rel).display().to_string() }))
}

/// 共有フォルダへ入れたノートの、**移動前のフォルダ**を記録する、または記録を削除する。
///
/// 「共有をやめる」を押下した利用者が探すのは、そのノートの移動前のフォルダである。
/// 保存ディレクトリの最上位へ戻すと、フォルダに分けて整理している利用者ほど
/// ノートの場所が分からなくなるため。
///
/// **移動前のフォルダはノートには書かない。** ノートはただの Markdown であり、家族に共有した
/// ノートに「元は くらし に居た」と書いてあっても、相手には意味が無いため。
/// 設定ファイル（`.amber/settings.json`）に 1 行で持つ。
///
/// 記録は `notes` が一覧と一緒に渡すため、この操作は**書き込むだけ**である。
/// `from` があれば記録し、`forget` であれば削除する。戻したあとも記録を残すと、
/// 別のフォルダへ移してからもう一度共有して外した利用者が、
/// **2 回前の場所**へ戻されるため。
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
