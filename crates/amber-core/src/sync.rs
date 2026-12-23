//! 端末と同期先のノートを比べ、同期の手順の一覧を組み立てる。通信はせず、デスクトップ版と iPhone 版が行う。
//! 片方で削除し、もう片方で書き足した場合は、書き足したほうを残す。詳しい説明: docs/source-notes.ja.md

/// 端末にあるノート 1 つ。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Here {
    /// ルートからの相対パス（`家族/買い物リスト.md`）。
    pub rel: String,
    /// 中身のハッシュ。ダウンロードしたファイルの時刻は書いた時刻とは限らないため、時刻では比較しない。
    pub hash: String,
}

/// 同期先にあるノート 1 つ。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct There {
    pub rel: String,
    /// 同期先での識別子（Drive の file id など）。
    pub id: String,
    /// 同期先の版。変更されたかどうかの判定だけに使う（中身は問わない）。
    pub tag: String,
}

/// 前回同期したときの状態。端末と同期先のどちらが変更されたかの判定と、三方向マージの基準に使う。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Was {
    pub rel: String,
    pub hash: String,
    pub id: String,
    pub tag: String,
}

/// 手順 1 つ。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// 端末のノートを、同期先へ送信する。`id` が無い場合は新しく作成する。
    Up { rel: String, id: Option<String> },
    /// 同期先のノートを、端末へ受信する。
    Down { rel: String, id: String },
    /// 同期先で削除されたため、端末からも削除する。
    DropHere { rel: String },
    /// 端末で削除したため、同期先からも削除する。
    DropThere { rel: String, id: String },
    /// 両方で変更されたため、内容をマージする（マージの方法は `merge` が決める）。
    Clash { rel: String, id: String },
    /// 端末で名前が変わったため、同期先も改名する（依頼 492）。
    /// 削除と新規作成に分けないのは、Drive の ID と、同期先の版の履歴を引き継ぐためである。
    MoveThere { from: String, to: String, id: String },
    /// 同期先で名前が変わったため、端末でも改名する。
    MoveHere { from: String, to: String, id: String },
}

impl Step {
    pub fn rel(&self) -> &str {
        match self {
            Step::Up { rel, .. }
            | Step::Down { rel, .. }
            | Step::DropHere { rel }
            | Step::DropThere { rel, .. }
            | Step::Clash { rel, .. } => rel,
            Step::MoveThere { to, .. } | Step::MoveHere { to, .. } => to,
        }
    }

    pub fn word(&self) -> &'static str {
        match self {
            Step::Up { .. } => "up",
            Step::Down { .. } => "down",
            Step::DropHere { .. } => "drophere",
            Step::DropThere { .. } => "dropthere",
            Step::Clash { .. } => "clash",
            Step::MoveThere { .. } => "movethere",
            Step::MoveHere { .. } => "movehere",
        }
    }
}

/// 端末で改名し、まだ同期先に反映していないもの。（現在のパス, 同期先にあるパス）の組である。
pub type Move = (String, String);

/// 端末・同期先・前回の状態の 3 つを比べて、手順を組み立てる。
/// 時刻は判定に使わない。時計のずれた端末の内容が、毎回優先されるか、毎回上書きされるためである。
pub fn plan(here: &[Here], there: &[There], was: &[Was]) -> Vec<Step> {
    plan_with_moves(here, there, was, &[])
}

/// 改名も含めて手順を組み立てる（依頼 492）。名前で突き合わせる前に、変わらない ID で改名を見つける。
/// 端末と同期先で別の名前に変えていた場合は、同期先の名前に合わせる。
pub fn plan_with_moves(here: &[Here], there: &[There], was: &[Was], moves: &[Move]) -> Vec<Step> {
    use std::collections::BTreeMap;
    let mut here: Vec<Here> = here.to_vec();
    let mut there: Vec<There> = there.to_vec();
    let mut was: Vec<Was> = was.to_vec();
    let mut out = Vec::new();

    // 端末での改名を、同期先に反映する。記録は新しいパス、同期先は古いパスの状態である。
    for (now, old) in moves {
        let Some(w) = was.iter().find(|w| &w.rel == now) else { continue };
        let id = w.id.clone();
        let Some(t) = there.iter_mut().find(|t| t.id == id) else { continue };
        if &t.rel == old {
            out.push(Step::MoveThere { from: old.clone(), to: now.clone(), id: id.clone() });
            t.rel = now.clone();
        } else if &t.rel != now {
            // 同期先も別の名前に変えていた場合は、同期先に従う。
            let to = t.rel.clone();
            out.push(Step::MoveHere { from: now.clone(), to: to.clone(), id: id.clone() });
            rename_local(&mut here, &mut was, now, &to);
        }
    }

    // 同期先での改名（同じ ID が、記録と異なるパスにある）
    let mut skip: Vec<String> = Vec::new();
    let mut skip_rels: Vec<String> = Vec::new();
    for w in was.clone() {
        let Some(t) = there.iter().find(|t| t.id == w.id) else { continue };
        if t.rel == w.rel {
            continue;
        }
        let to = t.rel.clone();
        out.push(Step::MoveHere { from: w.rel.clone(), to: to.clone(), id: w.id.clone() });
        // 端末に同じ名前の別のノートがある場合は、改名後の名前に番号が付き、パスが決まらない。
        // 今回は改名だけを行い、内容は次の同期で転送する。
        let taken = here.iter().any(|h| h.rel == to) && !was.iter().any(|x| x.rel == to && x.id == w.id);
        if taken {
            skip.push(w.id.clone());
            skip_rels.push(w.rel.clone());
        } else {
            rename_local(&mut here, &mut was, &w.rel, &to);
        }
    }
    if !skip.is_empty() {
        there.retain(|t| !skip.contains(&t.id));
        was.retain(|w| !skip.contains(&w.id));
        here.retain(|h| !skip_rels.contains(&h.rel));
    }

    let h: BTreeMap<&str, &Here> = here.iter().map(|x| (x.rel.as_str(), x)).collect();
    let t: BTreeMap<&str, &There> = there.iter().map(|x| (x.rel.as_str(), x)).collect();
    let w: BTreeMap<&str, &Was> = was.iter().map(|x| (x.rel.as_str(), x)).collect();

    let mut names: Vec<&str> = h.keys().chain(t.keys()).chain(w.keys()).copied().collect();
    names.sort();
    names.dedup();

    for rel in names {
        if let Some(s) = step_for(rel, h.get(rel).copied(), t.get(rel).copied(), w.get(rel).copied()) {
            out.push(s);
        }
    }
    out
}

/// 1 つのパスについて、手元の端末・同期先・前回の記録の有無と内容から、行う手順を決める。
fn step_for(rel: &str, here: Option<&Here>, there: Option<&There>, was: Option<&Was>) -> Option<Step> {
    match (here, there, was) {
        // 前回の同期の記録が無い。
        (Some(_), None, None) => Some(Step::Up { rel: rel.into(), id: None }),
        (None, Some(t), None) => Some(Step::Down { rel: rel.into(), id: t.id.clone() }),
        // 前回の記録が無く、同じ名前で別々に作成されたノートである。両方の内容を残すため、マージする。
        (Some(a), Some(t), None) => {
            if a.hash == t.tag {
                None
            } else {
                Some(Step::Clash { rel: rel.into(), id: t.id.clone() })
            }
        }
        // 前回はあったが、現在はどちらにも無い。同期の記録を削除するだけにする。
        (None, None, Some(_)) => None,

        (Some(a), None, Some(w)) => {
            if a.hash == w.hash {
                // 端末では変更していないため、同期先の削除に合わせる。
                Some(Step::DropHere { rel: rel.into() })
            } else {
                // 同期先で削除され、端末では書き足していた場合は、書き足したほうを残す。
                // 書いた内容が、利用者に通知されずに失われるのを防ぐためである。
                Some(Step::Up { rel: rel.into(), id: None })
            }
        }
        (None, Some(t), Some(w)) => {
            if t.tag == w.tag {
                // 同期先では変更されていないため、端末の削除に合わせる。
                Some(Step::DropThere { rel: rel.into(), id: t.id.clone() })
            } else {
                // 端末で削除し、同期先では書き足されていた場合は、書き足したほうを残す。
                Some(Step::Down { rel: rel.into(), id: t.id.clone() })
            }
        }
        (Some(a), Some(t), Some(w)) => {
            match (a.hash != w.hash, t.tag != w.tag) {
                (false, false) => None,
                (true, false) => Some(Step::Up { rel: rel.into(), id: Some(t.id.clone()) }),
                (false, true) => Some(Step::Down { rel: rel.into(), id: t.id.clone() }),
                (true, true) => Some(Step::Clash { rel: rel.into(), id: t.id.clone() }),
            }
        }
        (None, None, None) => None,
    }
}

/// 手順を組み立てる間だけ、端末のノートと前回の記録を新しいパスで扱う。
fn rename_local(here: &mut [Here], was: &mut [Was], from: &str, to: &str) {
    for h in here.iter_mut() {
        if h.rel == from {
            h.rel = to.to_string();
        }
    }
    for w in was.iter_mut() {
        if w.rel == from {
            w.rel = to.to_string();
        }
    }
}

/// `attachments/` の中の画像の一覧を返す（依頼 497）。画像も、ノートと同じ手順の一覧で同期する。
/// 画像はマージできない。両方で変更された場合に両方を残す処理は、呼び出し側が行う。
pub fn assets(root: &std::path::Path) -> Vec<Here> {
    let mut out = Vec::new();
    let mut dirs = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = dirs.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let path = e.path();
            if !path.is_dir() {
                continue;
            }
            if name == "attachments" {
                let Ok(pics) = std::fs::read_dir(&path) else { continue };
                for pic in pics.flatten() {
                    let n = pic.file_name().to_string_lossy().into_owned();
                    if n.starts_with('.') || !crate::spare::is_picture(&n) || !pic.path().is_file() {
                        continue;
                    }
                    let at = pic.path();
                    let Ok(rel) = at.strip_prefix(root) else { continue };
                    out.push(Here { rel: rel.to_string_lossy().replace('\\', "/"), hash: print_of(&at) });
                }
            } else if depth < 6 {
                dirs.push((path, depth + 1));
            }
        }
    }
    out.sort_by(|a, b| a.rel.cmp(&b.rel));
    out
}

/// 画像のパスかを判定する（同じ手順の中で、テキストとして扱わないもの）。
pub fn is_asset(rel: &str) -> bool {
    rel.rsplit_once('/').map(|(d, _)| d.ends_with("attachments") || d == "attachments").unwrap_or(false)
        && crate::spare::is_picture(rel.rsplit('/').next().unwrap_or(rel))
}

/* 前回同期したときの状態を記録する */

/// 同期の記録の保存場所。ノートの内容ではなく amber のデータのため、`.amber` の中に置く。
pub fn ledger(root: &std::path::Path) -> std::path::PathBuf {
    root.join(".amber").join("sync.json")
}

/// 以前のバージョンの保存場所。記録を読み込むときだけ使う。
fn old_ledger(root: &std::path::Path) -> std::path::PathBuf {
    root.join(".cian").join("sync.json")
}

/// 読み込む記録のパスを返す。以前のバージョンが作成した `.cian` の記録がある場合は、`.cian` を優先する。
/// 次に記録を保存した時点で、`.amber` へ移る。
fn ledger_now(root: &std::path::Path) -> std::path::PathBuf {
    let old = old_ledger(root);
    if old.exists() { old } else { ledger(root) }
}

/// 同期先（`who`。`drive` など）ごとの記録を読み込む。
/// 同期先ごとに分けるのは、同期先が増えた場合に、記録を上書きし合わないようにするためである。
pub fn recall(root: &std::path::Path, who: &str) -> Vec<Was> {
    let Ok(text) = std::fs::read_to_string(ledger_now(root)) else { return Vec::new() };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return Vec::new() };
    let Some(files) = v.get(who).and_then(|w| w.get("files")).and_then(|f| f.as_object()) else {
        return Vec::new();
    };
    let mut out: Vec<Was> = files
        .iter()
        .filter_map(|(rel, f)| {
            Some(Was {
                rel: rel.clone(),
                hash: f.get("hash")?.as_str()?.to_string(),
                id: f.get("id")?.as_str()?.to_string(),
                tag: f.get("tag")?.as_str()?.to_string(),
            })
        })
        .collect();
    out.sort_by(|a, b| a.rel.cmp(&b.rel));
    out
}

/// 同期の記録のうち、転送が終わった分だけを保存する。
/// 途中で通信が切れた場合も、次の同期で残りだけを転送できるようにするためである。
pub fn remember(root: &std::path::Path, who: &str, done: &[Was], gone: &[String])
    -> anyhow::Result<()>
{
    // 以前の隠しフォルダに記録が残っている場合は、保存する前に移動する。移動の処理を
    // 2 か所に書かないため、片付けは `notebook::tidy` の 1 か所で行う。
    crate::notebook::tidy(root);
    let at = ledger(root);
    let mut v: serde_json::Value = std::fs::read_to_string(ledger_now(root))
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    if !v.is_object() {
        v = serde_json::json!({});
    }
    let files = v
        .as_object_mut()
        .unwrap()
        .entry(who.to_string())
        .or_insert_with(|| serde_json::json!({ "files": {} }))
        .as_object_mut()
        .unwrap()
        .entry("files".to_string())
        .or_insert_with(|| serde_json::json!({}));
    if !files.is_object() {
        *files = serde_json::json!({});
    }
    let m = files.as_object_mut().unwrap();
    for d in done {
        m.insert(
            d.rel.clone(),
            serde_json::json!({ "hash": d.hash, "id": d.id, "tag": d.tag }),
        );
    }
    for g in gone {
        m.remove(g);
    }
    if let Some(dir) = at.parent() {
        std::fs::create_dir_all(dir)?;
    }
    // 一時的な名前のファイルを経由して書き込む（途中で異常終了しても、記録が空にならないようにするため・依頼 677）
    crate::text::put(&at, serde_json::to_string_pretty(&v)?.as_bytes())?;
    Ok(())
}

/// 端末で改名したときに、すべての同期先の記録のキーを新しいパスに変更する（依頼 492）。
/// `record` が真の場合は、同期先に反映していない改名として残す。同期先から受けた改名では偽にする。
pub fn moved(root: &std::path::Path, from: &str, to: &str, record: bool) {
    let at = ledger(root);
    let Some(mut v) = std::fs::read_to_string(ledger_now(root))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
    else { return };
    let Some(whos) = v.as_object_mut() else { return };
    let mut touched = false;
    for (_, who) in whos.iter_mut() {
        let Some(who) = who.as_object_mut() else { continue };
        let had = who
            .get_mut("files")
            .and_then(|f| f.as_object_mut())
            .and_then(|f| f.remove(from));
        let Some(entry) = had else { continue };
        if let Some(f) = who.get_mut("files").and_then(|f| f.as_object_mut()) {
            f.insert(to.to_string(), entry);
        }
        touched = true;
        let m = who
            .entry("moves".to_string())
            .or_insert_with(|| serde_json::json!({}));
        if !m.is_object() {
            *m = serde_json::json!({});
        }
        let m = m.as_object_mut().unwrap();
        // 続けて改名した場合、同期先がまだ持つパスは最初のパスである。
        let origin = m
            .remove(from)
            .and_then(|o| o.as_str().map(str::to_string))
            .unwrap_or_else(|| from.to_string());
        if record && origin != to {
            m.insert(to.to_string(), serde_json::Value::String(origin));
        }
    }
    if touched {
        crate::notebook::tidy(root);
        if let Some(dir) = at.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(text) = serde_json::to_string_pretty(&v) {
            let _ = crate::text::put(&at, text.as_bytes());
        }
    }
}

/// まだ同期先に反映していない改名（現在のパス, 同期先がまだ持つパス）を返す。
pub fn moves(root: &std::path::Path, who: &str) -> Vec<Move> {
    let Ok(text) = std::fs::read_to_string(ledger_now(root)) else { return Vec::new() };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return Vec::new() };
    let Some(m) = v.get(who).and_then(|w| w.get("moves")).and_then(|m| m.as_object()) else {
        return Vec::new();
    };
    let mut out: Vec<Move> = m
        .iter()
        .filter_map(|(now, old)| Some((now.clone(), old.as_str()?.to_string())))
        .collect();
    out.sort();
    out
}

/// 同期先に反映し終わった改名を、記録から削除する。
pub fn forget_moves(root: &std::path::Path, who: &str, done: &[String]) {
    if done.is_empty() {
        return;
    }
    let at = ledger(root);
    let Some(mut v) = std::fs::read_to_string(ledger_now(root))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
    else { return };
    if let Some(m) = v.get_mut(who).and_then(|w| w.get_mut("moves")).and_then(|m| m.as_object_mut()) {
        for d in done {
            m.remove(d);
        }
    }
    if let Ok(text) = serde_json::to_string_pretty(&v) {
        let _ = crate::text::put(&at, text.as_bytes());
    }
}

/// ファイルのハッシュを返す。更新日時と長さが前回と同じ場合は、前回計算した値を返す（依頼 693）。
/// 2 秒以内に書き込まれたファイルは計算し直す。読み込めない場合は、空の内容のハッシュを返す。
pub fn print_of(at: &std::path::Path) -> String {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    type Seen = Mutex<HashMap<std::path::PathBuf, (u64, u64, String)>>;
    static SEEN: OnceLock<Seen> = OnceLock::new();
    const GRACE: u64 = 2_000_000_000;
    let mark = std::fs::metadata(at).ok().and_then(|m| {
        let w = m.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos() as u64;
        Some((w, m.len()))
    });
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let store = SEEN.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some((w, z)) = mark {
        if now.saturating_sub(w) >= GRACE {
            if let Some((cw, cz, h)) = store.lock().ok().and_then(|m| m.get(at).cloned()) {
                if cw == w && cz == z {
                    return h;
                }
            }
        }
    }
    let h = fingerprint(&std::fs::read(at).unwrap_or_default());
    if let (Some((w, z)), Ok(mut m)) = (mark, store.lock()) {
        if m.len() > 50_000 {
            m.clear();
        }
        m.insert(at.to_path_buf(), (w, z, h.clone()));
    }
    h
}

/// 内容のハッシュを FNV-1a で計算する。変更の判定にだけ使うため、暗号としての強さは要らない。
/// 外部のクレートを使わずに書ける方式を選んでいる。
pub fn fingerprint(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x1000_0000_01b3);
    }
    format!("{h:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn h(rel: &str, hash: &str) -> Here { Here { rel: rel.into(), hash: hash.into() } }
    fn t(rel: &str, tag: &str) -> There {
        There { rel: rel.into(), id: format!("id:{rel}"), tag: tag.into() }
    }
    fn w(rel: &str, hash: &str, tag: &str) -> Was {
        Was { rel: rel.into(), hash: hash.into(), id: format!("id:{rel}"), tag: tag.into() }
    }

    #[test]
    fn 憶えは_相手ごとに分かれている() {
        let d = tempfile::tempdir().unwrap();
        let one = vec![Was { rel: "a.md".into(), hash: "1".into(), id: "i".into(), tag: "x".into() }];
        remember(d.path(), "drive", &one, &[]).unwrap();
        // 2 つ目の同期先の記録を保存しても、1 つ目の同期先の記録を上書きしないことを確認する。
        let two = vec![Was { rel: "b.md".into(), hash: "2".into(), id: "j".into(), tag: "y".into() }];
        remember(d.path(), "webdav", &two, &[]).unwrap();

        assert_eq!(recall(d.path(), "drive"), one);
        assert_eq!(recall(d.path(), "webdav"), two);
        assert!(recall(d.path(), "だれか").is_empty());

        // 削除したノートは記録から削除されることを確認する。
        remember(d.path(), "drive", &[], &["a.md".to_string()]).unwrap();
        assert!(recall(d.path(), "drive").is_empty());
        assert_eq!(recall(d.path(), "webdav"), two, "ほかの同期先の記録は変更しない");
    }

    #[test]
    fn 壊れた憶えでも_落ちずに一から合わせる() {
        // 記録が読めない場合は、記録が無いものとして扱い、異常終了しない。
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".amber")).unwrap();
        std::fs::write(ledger(d.path()), "{ こわれている").unwrap();
        assert!(recall(d.path(), "drive").is_empty());
        // 記録を書き直せることを確認する（壊れたテキストを引き継がない）。
        let one = vec![Was { rel: "a.md".into(), hash: "1".into(), id: "i".into(), tag: "x".into() }];
        remember(d.path(), "drive", &one, &[]).unwrap();
        assert_eq!(recall(d.path(), "drive"), one);
    }

    #[test]
    fn 前の隠しフォルダの憶えは_引き継がれて片付く() {
        // `.cian/sync.json` に記録があるフォルダでも、次の同期ですべてを転送し直さないことを確認する。
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join(".cian")).unwrap();
        let one = vec![Was { rel: "a.md".into(), hash: "1".into(), id: "i".into(), tag: "x".into() }];
        std::fs::write(
            d.path().join(".cian").join("sync.json"),
            r#"{"drive":{"files":{"a.md":{"hash":"1","id":"i","tag":"x"}}}}"#,
        )
        .unwrap();
        assert_eq!(recall(d.path(), "drive"), one);

        let two = vec![Was { rel: "b.md".into(), hash: "2".into(), id: "j".into(), tag: "y".into() }];
        remember(d.path(), "drive", &two, &[]).unwrap();
        assert!(ledger(d.path()).exists(), ".amber に移っていること");
        assert!(!d.path().join(".cian").exists(), "空になった .cian は残さない");
        // 以前の記録を引き継ぐことを確認する。引き継がないと、次の同期ですべてのノートを転送し直すためである。
        let mut both = recall(d.path(), "drive");
        both.sort_by(|a, b| a.rel.cmp(&b.rel));
        assert_eq!(both.len(), 2, "前の一本も残っていること");
    }

    #[test]
    fn 指紋は_中身だけを見る() {
        assert_eq!(fingerprint(b"abc"), fingerprint(b"abc"));
        assert_ne!(fingerprint(b"abc"), fingerprint(b"abd"));
        assert_ne!(fingerprint(b""), fingerprint(b" "));
        assert_eq!(fingerprint(b"").len(), 16);
    }

    #[test]
    fn 触っていないものは_何もしない() {
        let out = plan(&[h("a.md", "1")], &[t("a.md", "x")], &[w("a.md", "1", "x")]);
        assert!(out.is_empty(), "{out:?}");
    }

    #[test]
    fn 片方だけ変わったら_その向きへ運ぶ() {
        // 端末で書いた場合。
        let out = plan(&[h("a.md", "2")], &[t("a.md", "x")], &[w("a.md", "1", "x")]);
        assert_eq!(out, vec![Step::Up { rel: "a.md".into(), id: Some("id:a.md".into()) }]);

        // 同期先で書かれた場合。
        let out = plan(&[h("a.md", "1")], &[t("a.md", "y")], &[w("a.md", "1", "x")]);
        assert_eq!(out, vec![Step::Down { rel: "a.md".into(), id: "id:a.md".into() }]);
    }

    #[test]
    fn 初めての一本は_あるほうから運ぶ() {
        let out = plan(&[h("a.md", "1")], &[], &[]);
        assert_eq!(out, vec![Step::Up { rel: "a.md".into(), id: None }]);

        let out = plan(&[], &[t("b.md", "x")], &[]);
        assert_eq!(out, vec![Step::Down { rel: "b.md".into(), id: "id:b.md".into() }]);
    }

    #[test]
    fn 両方が変わったら_混ぜる() {
        let out = plan(&[h("a.md", "2")], &[t("a.md", "y")], &[w("a.md", "1", "x")]);
        assert_eq!(out, vec![Step::Clash { rel: "a.md".into(), id: "id:a.md".into() }]);

        // 前回の記録が無く、同じ名前で別々に作成された場合も、内容をマージする。
        let out = plan(&[h("a.md", "2")], &[t("a.md", "y")], &[]);
        assert_eq!(out, vec![Step::Clash { rel: "a.md".into(), id: "id:a.md".into() }]);
    }

    #[test]
    fn 消したものは_触っていなければ従う() {
        // 同期先で削除され、端末では変更していない場合。
        let out = plan(&[h("a.md", "1")], &[], &[w("a.md", "1", "x")]);
        assert_eq!(out, vec![Step::DropHere { rel: "a.md".into() }]);

        // 端末で削除し、同期先では変更されていない場合。
        let out = plan(&[], &[t("a.md", "x")], &[w("a.md", "1", "x")]);
        assert_eq!(out, vec![Step::DropThere { rel: "a.md".into(), id: "id:a.md".into() }]);
    }

    #[test]
    fn 消すのと書くのがぶつかったら_書いたほうを残す() {
        // 片方で削除し、もう片方で書き足した場合は、書き足したほうを残すことを確認する。
        // 削除は元に戻せないが、残したノートは後から削除できるためである。

        // 同期先で削除され、端末では書き足していた場合。
        let out = plan(&[h("a.md", "2")], &[], &[w("a.md", "1", "x")]);
        assert_eq!(out, vec![Step::Up { rel: "a.md".into(), id: None }],
                   "この端末で書いた内容を、同期先の削除で消してはいけない");

        // 端末で削除し、同期先では書き足されていた場合。
        let out = plan(&[], &[t("a.md", "y")], &[w("a.md", "1", "x")]);
        assert_eq!(out, vec![Step::Down { rel: "a.md".into(), id: "id:a.md".into() }],
                   "同期先で書かれた内容を、この端末の削除で消してはいけない");
    }

    #[test]
    fn どちらにも無くなったものは_憶えを捨てるだけ() {
        let out = plan(&[], &[], &[w("a.md", "1", "x")]);
        assert!(out.is_empty(), "{out:?}");
    }

    #[test]
    fn こちらで改名したら_向こうも改名する() {
        // 記録は新しいパス、同期先は古いパスの状態にする。端末で改名すると、`moved` が同じ状態にする。
        let was = vec![Was { rel: "旅.md".into(), hash: "1".into(), id: "i".into(), tag: "x".into() }];
        let there = vec![There { rel: "old.md".into(), id: "i".into(), tag: "x".into() }];
        let mv = vec![("旅.md".to_string(), "old.md".to_string())];
        let out = plan_with_moves(&[h("旅.md", "1")], &there, &was, &mv);
        assert_eq!(out, vec![Step::MoveThere { from: "old.md".into(), to: "旅.md".into(), id: "i".into() }]);

        // 改名して、さらに書いた場合は、改名のあとに送信する。
        let out = plan_with_moves(&[h("旅.md", "2")], &there, &was, &mv);
        assert_eq!(out, vec![
            Step::MoveThere { from: "old.md".into(), to: "旅.md".into(), id: "i".into() },
            Step::Up { rel: "旅.md".into(), id: Some("i".into()) },
        ]);

        // 改名して、削除した場合は、同期先も削除する（改名は反映しない）。
        let out = plan_with_moves(&[], &there, &was, &mv);
        assert_eq!(out, vec![
            Step::MoveThere { from: "old.md".into(), to: "旅.md".into(), id: "i".into() },
            Step::DropThere { rel: "旅.md".into(), id: "i".into() },
        ]);
    }

    #[test]
    fn 向こうで改名されたら_こちらも改名する() {
        let was = vec![Was { rel: "old.md".into(), hash: "1".into(), id: "i".into(), tag: "x".into() }];
        let there = vec![There { rel: "旅.md".into(), id: "i".into(), tag: "x".into() }];
        let out = plan_with_moves(&[h("old.md", "1")], &there, &was, &[]);
        assert_eq!(out, vec![Step::MoveHere { from: "old.md".into(), to: "旅.md".into(), id: "i".into() }]);

        // 同期先で改名され、さらに書かれた場合は、改名のあとに受信する。
        let there2 = vec![There { rel: "旅.md".into(), id: "i".into(), tag: "y".into() }];
        let out = plan_with_moves(&[h("old.md", "1")], &there2, &was, &[]);
        assert_eq!(out, vec![
            Step::MoveHere { from: "old.md".into(), to: "旅.md".into(), id: "i".into() },
            Step::Down { rel: "旅.md".into(), id: "i".into() },
        ]);

        // 端末と同期先で別の名前に変えていた場合は、同期先の名前に合わせる。
        let was2 = vec![Was { rel: "こっち.md".into(), hash: "1".into(), id: "i".into(), tag: "x".into() }];
        let mv = vec![("こっち.md".to_string(), "old.md".to_string())];
        let out = plan_with_moves(&[h("こっち.md", "1")], &there, &was2, &mv);
        assert_eq!(out, vec![Step::MoveHere { from: "こっち.md".into(), to: "旅.md".into(), id: "i".into() }]);

        // 端末に同じ名前の別のノートがある場合は、改名だけを行い、内容は次の同期で転送する。
        let out = plan_with_moves(&[h("old.md", "2"), h("旅.md", "9")], &there2, &was, &[]);
        assert_eq!(out, vec![
            Step::MoveHere { from: "old.md".into(), to: "旅.md".into(), id: "i".into() },
            Step::Up { rel: "旅.md".into(), id: None },
        ]);
    }

    #[test]
    fn 改名の憶えは_続けて改名しても最初のパスを持つ() {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        remember(r, "drive", &[Was { rel: "a.md".into(), hash: "1".into(), id: "i".into(), tag: "x".into() }], &[]).unwrap();
        moved(r, "a.md", "b.md", true);
        moved(r, "b.md", "c.md", true);
        assert_eq!(moves(r, "drive"), vec![("c.md".to_string(), "a.md".to_string())]);
        assert_eq!(recall(r, "drive")[0].rel, "c.md");
        // 元の名前に戻した場合は、反映すべき改名は無い。
        moved(r, "c.md", "a.md", true);
        assert!(moves(r, "drive").is_empty());
        // 同期先から受けた改名は、同期先に反映していない改名として残さない。
        moved(r, "a.md", "d.md", false);
        assert!(moves(r, "drive").is_empty());
        assert_eq!(recall(r, "drive")[0].rel, "d.md");
        // 記録に無いノートについては、何も書かない。
        moved(r, "z.md", "y.md", true);
        assert!(moves(r, "drive").is_empty());
        // 反映し終わった改名は、記録から削除される。
        moved(r, "d.md", "e.md", true);
        forget_moves(r, "drive", &["e.md".to_string()]);
        assert!(moves(r, "drive").is_empty());
    }

    #[test]
    fn 画像も_手順書に乗る() {
        let d = tempfile::tempdir().unwrap();
        let r = d.path();
        std::fs::create_dir_all(r.join("attachments")).unwrap();
        std::fs::create_dir_all(r.join("仕事/attachments")).unwrap();
        std::fs::create_dir_all(r.join(".amber/attachments")).unwrap();
        std::fs::write(r.join("attachments/a-1.png"), [1u8, 2]).unwrap();
        std::fs::write(r.join("attachments/note.txt"), "x").unwrap();
        std::fs::write(r.join("仕事/attachments/b-2.jpg"), [3u8]).unwrap();
        std::fs::write(r.join(".amber/attachments/hidden.png"), [4u8]).unwrap();
        let got = assets(r);
        let rels: Vec<&str> = got.iter().map(|h| h.rel.as_str()).collect();
        assert_eq!(rels, vec!["attachments/a-1.png", "仕事/attachments/b-2.jpg"]);
        assert_eq!(got[0].hash, fingerprint(&[1u8, 2]));
        assert!(is_asset("attachments/a-1.png") && is_asset("仕事/attachments/b.jpg"));
        assert!(!is_asset("attachments.md") && !is_asset("仕事/b.jpg") && !is_asset("attachments/x.txt"));
    }

    #[test]
    fn たくさんあっても_パスの順に並ぶ() {
        let out = plan(
            &[h("z.md", "1"), h("a.md", "1")],
            &[t("m.md", "x")],
            &[],
        );
        let names: Vec<&str> = out.iter().map(|s| s.rel()).collect();
        assert_eq!(names, vec!["a.md", "m.md", "z.md"]);
    }
}
