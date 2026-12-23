//! ノートに書けない情報（フォルダの色・空のお気に入りフォルダなど）を `.amber/settings.json` に読み書きする。
//! 詳しい説明: docs/source-notes.ja.md

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Book {
    /// フォルダのパス（ルートからの相対パス）と、付けられた色。
    /// 利用者が自分で選んだ色も保存できるように、値の形式は検査しない。
    pub colors: BTreeMap<String, String>,
    /// お気に入りのフォルダ。まだ何も入っていないものも含む。
    pub stars: Vec<String>,
    /// 共有フォルダへ移したノートの相対パスと、移動前のフォルダ（ルート直下だった場合は空）。
    /// 共有相手が読むノートに amber の管理用の情報を書き込まないため、設定ファイルに記録する。
    pub came: BTreeMap<String, String>,
    /// 現在の端末で同期の対象から外す、ルート直下のフォルダ名（依頼 655）。同期先にあるノートは削除しない。
    /// 空の文字列（`LOOSE`）は、どのフォルダにも入っていないノートを表す。
    pub skip: Vec<String>,
}

/// どのフォルダにも入っていないノートを表す値（[`Book::skip`] の中で使う）。
pub const LOOSE: &str = "";

/// 相対パスが、同期の対象から外したフォルダの中にあるかを判定する。
/// 判定するのは最上位のフォルダだけである。`仕事` を外すと、`仕事/2026/見積.md` も対象外になる。
pub fn skipped(rel: &str, skip: &[String]) -> bool {
    if skip.is_empty() {
        return false;
    }
    let top = rel.split('/').next().unwrap_or("");
    // 直下のノート（`買い物.md`）は、区切りが無いため `top` がファイル名になる。
    let top = if rel.contains('/') { top } else { LOOSE };
    skip.iter().any(|s| s == top)
}

/// 共有フォルダであることを示すファイルの名前。フォルダと一緒に同期する。
/// 設定ファイルに書くと相手の amber に伝わらないため、共有フォルダの中に置く。
pub const SHARE_MARK: &str = ".amber-share.json";

/// 共有フォルダを示すファイルに書いてある内容。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Shelf {
    /// 誰が共有を始めたか。空のこともある（名前を入力しなかった場合）。
    pub by: String,
    /// 共有を始めた日。`YYYY-MM-DD` の形。
    pub since: String,
    /// ほかの人から受け取った共有フォルダの場合は、同期先のフォルダの ID。自分が共有を始めた場合は空である。
    /// 空でないフォルダは相手の Drive にあるため、自分の同期先へアップロードしない（RQ-F-SYN-23）。
    pub from: String,
}

/// フォルダにある `SHARE_MARK` を読み、共有の情報を返す。共有フォルダでない場合は `None` を返す。
pub fn share_mark(dir: &Path) -> Option<Shelf> {
    let text = std::fs::read_to_string(dir.join(SHARE_MARK)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some(Shelf {
        by: v.get("by").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        since: v.get("since").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        from: v.get("from").and_then(|s| s.as_str()).unwrap_or("").to_string(),
    })
}

/// ほかの人から受け取った共有フォルダの相対パスと、同期先のフォルダの ID を返す。
/// 受け取るフォルダは 1 つだけと決めている（`PLANS.ja.md` 二章「受け取る側」）。
pub fn received(root: &Path) -> Option<(String, String)> {
    let mut found: Vec<(String, String)> = std::fs::read_dir(root)
        .ok()?
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| {
            let name = e.file_name().to_str()?.to_string();
            if name.starts_with('.') {
                return None;
            }
            let mark = share_mark(&e.path())?;
            (!mark.from.is_empty()).then_some((name, mark.from))
        })
        .collect();
    found.sort();
    found.into_iter().next()
}

/// ルートからの相対パス `rel` が、受け取った共有フォルダ `dir` の中にあるかを判定する。
pub fn inside(rel: &str, dir: &str) -> bool {
    !dir.is_empty() && rel.starts_with(&format!("{dir}/"))
}

/// ほかの人から受け取った共有フォルダをルートの直下に用意し、相対パスを返す。同じ ID のフォルダがあれば使う。
/// 同じ名前の自分のフォルダと混ざらないように、名前が重なる場合は「（共有）」を付ける。
pub fn receive(root: &Path, from: &str, name: &str, by: &str, today: &str) -> anyhow::Result<String> {
    if from.is_empty() {
        anyhow::bail!("受け取る共有フォルダの ID がありません");
    }
    if let Some((rel, id)) = received(root) {
        if id == from {
            return Ok(rel);
        }
    }
    let base = crate::naming::leaf_name(name.trim());
    let base = if base.is_empty() { "共有フォルダ".to_string() } else { base };
    let mut pick = base.clone();
    for n in 1..100 {
        let dir = root.join(&pick);
        if !dir.exists() {
            break;
        }
        if share_mark(&dir).is_some_and(|m| m.from == from) {
            return Ok(pick);
        }
        pick = if n == 1 { format!("{base}（共有）") } else { format!("{base}（共有 {n}）") };
    }
    let dir = root.join(&pick);
    std::fs::create_dir_all(&dir)?;
    let v = serde_json::json!({ "by": by, "since": today, "from": from });
    std::fs::write(dir.join(SHARE_MARK), serde_json::to_string_pretty(&v)?)?;
    Ok(pick)
}

/// 共有フォルダを示すファイルを置く。
/// 共有を始めた人の名前を上書きしないように、既にある場合は変更しない。
pub fn mark_share(dir: &Path, by: &str, today: &str) -> anyhow::Result<()> {
    if share_mark(dir).is_some() {
        return Ok(());
    }
    std::fs::create_dir_all(dir)?;
    let v = serde_json::json!({ "by": by, "since": today });
    std::fs::write(dir.join(SHARE_MARK), serde_json::to_string_pretty(&v)?)?;
    Ok(())
}

/// 共有フォルダを示すファイルを削除する。中のノートは変更しない。
pub fn unmark_share(dir: &Path) -> anyhow::Result<()> {
    let at = dir.join(SHARE_MARK);
    if at.exists() {
        std::fs::remove_file(at)?;
    }
    Ok(())
}

/// フォルダに付けられる 11 色の値と名前（依頼 716）。デスクトップ版と iPhone 版の両方が使う。
/// 名前は変更してよい。値は `settings.json` に保存されているため、変更すると付けた色と一致しなくなる。
pub const PALETTE: [(&str, &str); 11] = [
    ("#0E93A8", "シアン"),
    ("#2AA79B", "ターコイズ"),
    ("#3D7FA8", "ラピス"),
    ("#6E7BC4", "バイオレット"),
    ("#9A6FB5", "ウィステリア"),
    ("#C2649A", "ベルガモット"),
    ("#C4564E", "カーマイン"),
    ("#D07A2E", "アンバー"),
    ("#B08A2E", "マスタード"),
    // `#5E8C42`（オリーブ寄り）は、緑というよりくすんだ黄土色に見えるため使わない。
    ("#3FA05C", "バジル"),
    ("#7A7A7A", "アッシュ"),
];

/// フォルダの色とお気に入りのフォルダを保存するファイル（`<root>/.amber/settings.json`）のパスを返す。
pub fn file(root: &Path) -> PathBuf {
    root.join(".amber").join("settings.json")
}

/// 以前の保存場所のパスを返す。`.amber` へ移行していないフォルダを読み込むときだけ使う。
fn old_file(root: &Path) -> PathBuf {
    root.join(".cian").join("settings.json")
}

/// 以前の隠しフォルダ（`.cian`）にある設定と同期の記録を、`.amber` へ移す。移動先にある場合は何もしない。
/// 途中で失敗しても元のファイルが残るように、コピーしてから削除する。
pub fn tidy(root: &Path) {
    let old = root.join(".cian");
    if !old.is_dir() {
        return;
    }
    let new = root.join(".amber");
    for name in ["settings.json", "sync.json"] {
        let (from, to) = (old.join(name), new.join(name));
        if !from.is_file() || to.exists() {
            continue;
        }
        if std::fs::create_dir_all(&new).is_err() {
            return;
        }
        if std::fs::copy(&from, &to).is_ok() {
            let _ = std::fs::remove_file(&from);
        }
    }
    // `.cian` が空の場合だけ削除する。`remove_dir` は、中身のあるフォルダを削除しない。
    let _ = std::fs::remove_dir(&old);
}

/// フォルダの設定を返す。ファイルが無い場合と壊れている場合は、初期値を返す。
/// 色などの付随する情報を読めなくても、ノートを表示できるようにするためである。
pub fn read(root: &Path) -> Book {
    // `.cian` に設定がある場合は、`.amber` より優先して読む。
    // `.cian` が残っているフォルダでは、移行の前に使っていた設定が `.cian` にある。
    let from = if old_file(root).exists() { old_file(root) } else { file(root) };
    let Ok(text) = std::fs::read_to_string(from) else { return Book::default() };
    let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { return Book::default() };
    let mut b = Book::default();
    if let Some(m) = v.get("colors").and_then(|c| c.as_object()) {
        for (k, val) in m {
            if let Some(s) = val.as_str() {
                b.colors.insert(k.clone(), s.to_string());
            }
        }
    }
    if let Some(a) = v.get("stars").and_then(|s| s.as_array()) {
        b.stars = a.iter().filter_map(|s| s.as_str()).map(str::to_string).collect();
    }
    if let Some(m) = v.get("came").and_then(|c| c.as_object()) {
        for (k, val) in m {
            if let Some(s) = val.as_str() {
                b.came.insert(k.clone(), s.to_string());
            }
        }
    }
    if let Some(a) = v.get("skip").and_then(|s| s.as_array()) {
        b.skip = a.iter().filter_map(|s| s.as_str()).map(str::to_string).collect();
    }
    b
}

/// 設定を書き込む。`.amber` が無ければ作成する。以前の隠しフォルダに残っているファイルは、
/// 書き込む前に移す（[`tidy`]）。
pub fn write(root: &Path, b: &Book) -> anyhow::Result<()> {
    tidy(root);
    let at = file(root);
    if let Some(dir) = at.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let v = serde_json::json!({ "colors": b.colors, "stars": b.stars, "came": b.came,
                                "skip": b.skip });
    std::fs::write(at, serde_json::to_string_pretty(&v)?)?;
    Ok(())
}

/// 走査の結果から、`SHARE_MARK` のファイルがあるフォルダの一覧を、ルートからの相対パスで返す。
pub fn shares(root: &Path, rows: &[crate::survey::Row]) -> Vec<String> {
    let mut out = Vec::new();
    if share_mark(root).is_some() {
        // ルートそのものが共有フォルダである場合もある（フォルダ全体を共有した人）。
        out.push(String::new());
    }
    for r in rows {
        if !r.is_dir || r.rel.split('/').any(|p| p.starts_with('.')) {
            continue;
        }
        if share_mark(&r.path).is_some() {
            out.push(r.rel.clone());
        }
    }
    out.sort();
    out
}

/// `book` が、共有フォルダか、共有フォルダの配下のフォルダかを判定する。
/// `shares` が空の場合は、共有しているフォルダが無いものとして `false` を返す。
pub fn shared(shares: &[String], book: &str) -> bool {
    shares.iter().any(|s| {
        if s.is_empty() {
            return true;
        }
        book == s || book.starts_with(&format!("{s}/"))
    })
}

/// フォルダに色を付ける、または色を外す。
pub fn set_color(root: &Path, folder: &str, color: Option<&str>) -> anyhow::Result<()> {
    let mut b = read(root);
    match color {
        Some(c) => b.colors.insert(folder.to_string(), c.to_string()),
        None => b.colors.remove(folder),
    };
    write(root, &b)
}

/// お気に入りのフォルダを記録する。空のフォルダも次回以降に残るようにするため。
pub fn add_star(root: &Path, folder: &str) -> anyhow::Result<()> {
    let mut b = read(root);
    if folder.is_empty() || b.stars.iter().any(|s| s == folder) {
        return Ok(());
    }
    b.stars.push(folder.to_string());
    b.stars.sort();
    write(root, &b)
}

/// 共有フォルダへ入れたノートの、移動前のフォルダを記録する。`rel` は移動後のノートの相対パスである。
/// `from` は移動前のフォルダで、ルート直下だった場合は空にする。
pub fn came_from(root: &Path, rel: &str, from: &str) -> anyhow::Result<()> {
    let mut b = read(root);
    b.came.insert(rel.to_string(), from.to_string());
    write(root, &b)
}

/// 移動前のフォルダを返し、記録を削除する。記録が無い場合は `None` を返す。
/// 記録を残すと、次に共有を外したときに、古い移動元へ戻す場合がある。
pub fn came_back(root: &Path, rel: &str) -> Option<String> {
    let mut b = read(root);
    let from = b.came.remove(rel)?;
    let _ = write(root, &b);
    Some(from)
}

/// ノートが改名されたときに、記録のキーを新しいパスに変更する（依頼 492）。記録が無ければ何もしない。
pub fn came_moved(root: &Path, from: &str, to: &str) {
    let mut b = read(root);
    if let Some(v) = b.came.remove(from) {
        b.came.insert(to.to_string(), v);
        let _ = write(root, &b);
    }
}

/// お気に入りのフォルダ 1 件と、配下のフォルダを記録から削除する。
pub fn drop_star(root: &Path, folder: &str) -> anyhow::Result<()> {
    let mut b = read(root);
    let under = format!("{folder}/");
    b.stars.retain(|s| s != folder && !s.starts_with(&under));
    write(root, &b)
}

/// `from` にあるノート・画像・設定をすべて `to` へ移し、移したファイルの数を返す。
/// 途中で失敗しても元のファイルが残るように、すべてコピーしてから削除する。同じ名前があれば中止する。
pub fn migrate(from: &Path, to: &Path) -> anyhow::Result<usize> {
    let from = from.canonicalize()?;
    let to = to.canonicalize()?;
    if from == to {
        return Ok(0);
    }
    if to.starts_with(&from) {
        anyhow::bail!("移動先が、現在の場所の中にあります");
    }

    let mut jobs: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut walk = vec![from.clone()];
    while let Some(dir) = walk.pop() {
        for e in std::fs::read_dir(&dir)? {
            let at = e?.path();
            let Ok(rel) = at.strip_prefix(&from) else { continue };
            let dest = to.join(rel);
            if at.is_dir() {
                walk.push(at);
                std::fs::create_dir_all(&dest)?;
            } else {
                if dest.exists() {
                    anyhow::bail!("移す先に同じ名前があります: {}", rel.display());
                }
                jobs.push((at, dest));
            }
        }
    }
    for (src, dest) in &jobs {
        if let Some(dir) = dest.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::copy(src, dest)?;
    }
    // すべてのファイルのコピーが終わったため、元のファイルを削除する。
    for (src, _) in &jobs {
        let _ = std::fs::remove_file(src);
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    let mut walk = vec![from.clone()];
    while let Some(dir) = walk.pop() {
        for e in std::fs::read_dir(&dir)? {
            let at = e?.path();
            if at.is_dir() {
                walk.push(at.clone());
                dirs.push(at);
            }
        }
    }
    dirs.sort_by_key(|d| std::cmp::Reverse(d.components().count()));
    for d in dirs {
        let _ = std::fs::remove_dir(d);
    }
    Ok(jobs.len())
}

/// 取り込んだ結果。取り込んだ数・名前を変えた数・取り込めなかった数を持つ。
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Brought {
    pub put: usize,
    pub renamed: usize,
    pub failed: usize,
}

/// 外部の Markdown ファイルを、保存ディレクトリへコピーする。元のファイルは変更しない。
/// 同じ名前がある場合は `週報-2.md` とする。`週報 2.md` は同期の競合コピーと同じ形のため使わない（依頼 316）。
pub fn bring(files: &[std::path::PathBuf], to: &Path) -> anyhow::Result<Brought> {
    std::fs::create_dir_all(to)?;
    let mut put = 0usize;
    let mut renamed = 0usize;
    let mut failed = 0usize;
    for from in files {
        let Some(name) = from.file_name() else { continue };
        let mut dest = to.join(name);
        if dest.exists() {
            let stem = Path::new(name)
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();
            let ext = Path::new(name)
                .extension()
                .map(|s| format!(".{}", s.to_string_lossy()))
                .unwrap_or_default();
            // 番号は 99 までとする。上限を超えた場合は取り込まず、失敗の件数に数える。
            let mut n = 2;
            while dest.exists() && n <= 99 {
                dest = to.join(format!("{stem}-{n}{ext}"));
                n += 1;
            }
            if dest.exists() {
                // 99 個の名前がすべて使われている場合は、取り込まずに次のファイルへ進む。
                failed += 1;
                continue;
            }
            renamed += 1;
        }
        // 1 つのファイルのコピーに失敗しても、残りのファイルの取り込みを続ける。
        match std::fs::copy(from, &dest) {
            Ok(_) => put += 1,
            Err(_) => failed += 1,
        }
    }
    Ok(Brought { put, renamed, failed })
}

/// 取り込んだ結果。保存したパス、一緒に移した画像の数、名前を変えたかを持つ。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Adopted {
    pub path: PathBuf,
    pub images: usize,
    pub renamed: bool,
}

/// 外部から開いたノートを、参照している画像と一緒に保存ディレクトリへ取り込み、元のノートを削除する（依頼 658）。
/// 元の画像は、同じフォルダの別のノートが参照している場合があるため、削除しない。
pub fn adopt(note: &Path, to: &Path) -> anyhow::Result<Adopted> {
    let Some(stem) = note.file_stem().map(|s| s.to_string_lossy().to_string()) else {
        anyhow::bail!("名前が読めません");
    };
    let ext = note
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    // `.txt` などの拡張子は、ノートの一覧と同期の対象になる `.md` に変える。
    let ext = if ext == "markdown" { "markdown" } else { "md" };
    std::fs::create_dir_all(to)?;
    let text = std::fs::read_to_string(note)?;

    // 画像の名前が変わると本文のリンクも書き換えるため、画像をノートより先にコピーする。
    let here = note.parent().unwrap_or(Path::new("."));
    let mut text = text;
    let mut images = 0usize;
    for at in crate::spare::points_at(&text, here) {
        if !at.is_file() {
            continue;
        }
        let Ok(rel) = at.strip_prefix(here) else { continue };
        // 本文のリンクと照合するため、パスの区切りを `/` にそろえる。
        // Windows の `Path` の文字列は区切りが `\` のため、本文の `attachments/図.png` と一致しない。
        let rel_str = slashed(rel);
        let want = to.join(rel);
        let bytes = std::fs::read(&at)?;
        if want.exists() {
            if std::fs::read(&want).unwrap_or_default() == bytes {
                images += 1;
                continue;
            }
            // 同じ名前で内容が異なる場合は、別の名前で保存して、本文も修正する。
            let istem = want.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let iext = want.extension().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let dir = want.parent().unwrap_or(to).to_path_buf();
            let (fresh, _) = put_new(&dir, &istem, &iext, &bytes)?;
            let Some(fresh_name) = fresh.file_name().and_then(|s| s.to_str()) else { continue };
            let to_link = match rel.parent().map(slashed).filter(|p| !p.is_empty()) {
                Some(dir) => format!("{dir}/{fresh_name}"),
                None => fresh_name.to_string(),
            };
            text = text.replace(&rel_str, &to_link);
            images += 1;
            continue;
        }
        if let Some(dir) = want.parent() {
            std::fs::create_dir_all(dir)?;
        }
        std::fs::write(&want, &bytes)?;
        images += 1;
    }

    let (dest, renamed) = put_new(to, &stem, ext, text.as_bytes())?;
    // コピーしたファイルを読み直し、内容が一致する場合だけ、元のファイルを削除する。
    if std::fs::read_to_string(&dest)? != text {
        anyhow::bail!("コピーしたファイルの内容が元のファイルと異なります: {}", dest.display());
    }
    std::fs::remove_file(note)?;
    Ok(Adopted { path: dest, images, renamed })
}

/// パスを、本文に書く形（`/` 区切り）に変換する（依頼 596・603）。
fn slashed(p: &Path) -> String {
    p.components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

/// `stem.ext` を `dir` に新しく作成し、パスと、番号を付けたかどうかを返す。
/// 同じ名前がある場合は `-2` から順に番号を付ける。既にあるファイルは、どの場合も上書きしない。
fn put_new(dir: &Path, stem: &str, ext: &str, bytes: &[u8]) -> std::io::Result<(PathBuf, bool)> {
    use std::io::Write;
    for n in 1u32.. {
        let at = dir.join(if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") });
        // 名前を確かめた後に別のアプリが同じ名前で作成しても上書きしないように、`create_new` で開く。
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&at) {
            Ok(mut f) => {
                f.write_all(bytes)?;
                return Ok((at, n > 1));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::ErrorKind::AlreadyExists.into())
}

/// zip の中のラベルから、どの範囲のバックアップかを読み取る。ラベルが無い場合は `None` を返す。
fn read_label(zip: &Path) -> Option<String> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip).ok()?).ok()?;
    let mut f = z.by_name(crate::zipbox::LABEL).ok()?;
    let mut body = String::new();
    use std::io::Read;
    f.read_to_string(&mut body).ok()?;
    let v: serde_json::Value = serde_json::from_str(&body).ok()?;
    v["scope"].as_str().map(str::to_string)
}

/// バックアップを復元し、復元した数と、変更しなかった数を返す。
/// バックアップより新しいノートを失わないように、既にあるノートは上書きしない。
pub fn restore(zip: &Path, to: &Path) -> anyhow::Result<(usize, usize)> {
    std::fs::create_dir_all(to)?;

    // 展開途中のファイルが保存ディレクトリに混ざらないように、一時フォルダへ展開する。
    // 同時に 2 つ復元しても混ざらないように、一時フォルダの名前にはプロセスの番号と連番を付ける。
    static ROOM: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nth = ROOM.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let hold = std::env::temp_dir().join(format!(
        "amber-restore-{}-{nth}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&hold);
    std::fs::create_dir_all(&hold)?;

    let members = crate::zipbox::list(zip)?;
    // 保存ディレクトリ全体のバックアップと、ラベルの無い zip では、先頭のフォルダの名前を取り除く。
    // 1 つのフォルダのバックアップも同じ構造のため、zip の中のラベル（`zipbox::LABEL`）で区別する。
    let scope = read_label(zip);
    let top = members
        .iter()
        .filter(|m| m.as_str() != crate::zipbox::LABEL)
        .filter_map(|m| m.split('/').next())
        .collect::<std::collections::BTreeSet<_>>();
    let one_head = top.len() == 1 && members.iter().any(|m| m.contains('/'));
    let strip = match scope.as_deref() {
        Some("all") if one_head => top.into_iter().next().unwrap_or("").to_string(),
        Some(_) => String::new(),
        None if one_head => top.into_iter().next().unwrap_or("").to_string(),
        None => String::new(),
    };
    if let Err(e) = crate::zipbox::extract(zip, &hold, &strip) {
        let _ = std::fs::remove_dir_all(&hold);
        return Err(e);
    }

    let mut put = 0usize;
    let mut kept = 0usize;
    let mut walk = vec![hold.clone()];
    while let Some(dir) = walk.pop() {
        for e in std::fs::read_dir(&dir)? {
            let at = e?.path();
            let Ok(rel) = at.strip_prefix(&hold) else { continue };
            let dest = to.join(rel);
            if at.is_dir() {
                walk.push(at);
                std::fs::create_dir_all(&dest)?;
            } else if at.file_name().is_some_and(|n| n == crate::zipbox::LABEL) {
                // ラベルはノートではないため、保存ディレクトリには展開しない。
            } else if dest.exists() {
                kept += 1;
            } else {
                if let Some(d) = dest.parent() {
                    std::fs::create_dir_all(d)?;
                }
                std::fs::copy(&at, &dest)?;
                put += 1;
            }
        }
    }
    let _ = std::fs::remove_dir_all(&hold);
    Ok((put, kept))
}


#[cfg(test)]
mod tests {
    /// 色の名前が重複せず、色の値が変わっていないことを確認する（依頼 716）。
    /// 値が変わると、フォルダに付けた色がどの選択肢とも一致しなくなる。
    #[test]
    fn 色の名前は重ならず_色の値は前のまま() {
        let names: std::collections::HashSet<_> = PALETTE.iter().map(|(_, n)| *n).collect();
        assert_eq!(names.len(), PALETTE.len(), "同じ名前の色が二つある（メニューで言い分けられない）");
        let hexes: Vec<_> = PALETTE.iter().map(|(h, _)| *h).collect();
        assert_eq!(hexes, [
            "#0E93A8", "#2AA79B", "#3D7FA8", "#6E7BC4", "#9A6FB5", "#C2649A",
            "#C4564E", "#D07A2E", "#B08A2E", "#3FA05C", "#7A7A7A",
        ], "色の値が変わると、フォルダに設定済みの色が表と一致しなくなる");
    }

    use super::*;

    #[test]
    fn 名前が埋まっていたら_取り込みは両方を残す() {
        let home = tempfile::tempdir().unwrap();
        let root = home.path().join("ノート");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("週報.md"), "いま書いているほう").unwrap();

        let away = tempfile::tempdir().unwrap();
        let one = away.path().join("週報.md");
        let two = away.path().join("献立.md");
        std::fs::write(&one, "よそから来たほう").unwrap();
        std::fs::write(&two, "カレー").unwrap();

        let r = bring(&[one.clone(), two], &root).unwrap();
        assert_eq!(r, Brought { put: 2, renamed: 1, failed: 0 });

        // 保存ディレクトリにあった同じ名前のノートは、変更しない。
        assert_eq!(std::fs::read_to_string(root.join("週報.md")).unwrap(), "いま書いているほう");
        assert_eq!(std::fs::read_to_string(root.join("週報-2.md")).unwrap(), "よそから来たほう");
        assert!(root.join("献立.md").exists());

        // 元のファイルはそのまま残り、コピーされるだけであることを確認する。
        assert!(one.exists());

        // 同じファイルを 2 回取り込んだ場合も、別の名前で追加する。
        let r = bring(&[one], &root).unwrap();
        assert_eq!(r, Brought { put: 1, renamed: 1, failed: 0 });
        assert!(root.join("週報-3.md").exists());

        // 空白を挟む名前にはしない。同期サービスの競合コピーと同じ名前の形にならないようにするため。
        assert!(!root.join("週報 2.md").exists());

        // 1 つ読めなくても、残りは取り込むことを確認する。
        let gone = away.path().join("ない.md");
        let ok = away.path().join("味噌汁.md");
        std::fs::write(&ok, "だし").unwrap();
        let r = bring(&[gone, ok], &root).unwrap();
        assert_eq!(r, Brought { put: 1, renamed: 0, failed: 1 });
        assert!(root.join("味噌汁.md").exists());
    }

    #[test]
    fn フォルダは色と_空のお気に入りを憶えている() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert_eq!(read(root), Book::default());

        set_color(root, "仕事", Some("#D9822B")).unwrap();
        add_star(root, "買い物").unwrap();
        add_star(root, "買い物/週次").unwrap();
        add_star(root, "買い物").unwrap(); // 2 回追加しても増えない

        let b = read(root);
        assert_eq!(b.colors.get("仕事").map(String::as_str), Some("#D9822B"));
        assert_eq!(b.stars, vec!["買い物".to_string(), "買い物/週次".to_string()]);

        // 親のフォルダを外すと、下のフォルダも外れる。
        // 下だけが残ると、一覧に親が無く、利用者が開けないためである。
        drop_star(root, "買い物").unwrap();
        assert!(read(root).stars.is_empty());

        set_color(root, "仕事", None).unwrap();
        assert!(read(root).colors.is_empty());
    }

    #[test]
    fn 壊れた設定ファイルは_ノートを失う理由にならない() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".amber")).unwrap();
        std::fs::write(file(dir.path()), "{ これは JSON ではない").unwrap();
        assert_eq!(read(dir.path()), Book::default());
    }

    #[test]
    fn 前の隠しフォルダに置いた色は_引き継がれて片付く() {
        // `.cian` に設定があるフォルダでも、フォルダの色を読めることを確認する。
        // 設定を書き込んだ時点で `.amber` へ移り、`.cian` のファイルが残らないことも確認する。
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".cian")).unwrap();
        std::fs::write(
            dir.path().join(".cian").join("settings.json"),
            r##"{"colors":{"仕事":"#D07A2E"},"stars":["買い物"]}"##,
        )
        .unwrap();
        let b = read(dir.path());
        assert_eq!(b.colors.get("仕事").map(String::as_str), Some("#D07A2E"));
        assert_eq!(b.stars, vec!["買い物".to_string()]);

        write(dir.path(), &b).unwrap();
        assert!(file(dir.path()).exists(), ".amber に移っていること");
        assert!(!dir.path().join(".cian").exists(), "空になった .cian は残さない");
        // 移したあとも、同じ結果になることを確認する。
        assert_eq!(read(dir.path()), b);
    }

    #[test]
    fn 共有をやめたら_もといたフォルダへ戻る() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        // 「くらし」にあった買い物リストを、「家族」へ入れた場合。
        came_from(root, "家族/買い物.md", "くらし").unwrap();
        assert_eq!(read(root).came.get("家族/買い物.md").map(String::as_str), Some("くらし"));
        // 共有をやめると元のフォルダを返し、記録を削除することを確認する。
        assert_eq!(came_back(root, "家族/買い物.md"), Some("くらし".into()));
        assert_eq!(came_back(root, "家族/買い物.md"), None, "戻すのは一度きり");
        assert!(read(root).came.is_empty());
    }

    #[test]
    fn ルート直下から入れたノートは_ルート直下へ戻る() {
        // 空は「記録が無い」ではなく「いちばん上の階層にあった」を表す。取り違えると、
        // いちばん上の階層にあったノートが元の場所に戻らないため。
        let dir = tempfile::tempdir().unwrap();
        came_from(dir.path(), "家族/めも.md", "").unwrap();
        assert_eq!(came_back(dir.path(), "家族/めも.md"), Some(String::new()));
    }

    #[test]
    fn 色とブックマークと憶えは_同じ帳画面に並んで残る() {
        // どれか 1 つを書き込んだときに、ほかの設定が消えないことを確認する。
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        add_star(root, "買い物").unwrap();
        let mut b = read(root);
        b.colors.insert("仕事".into(), "#D07A2E".into());
        write(root, &b).unwrap();
        came_from(root, "家族/め.md", "仕事").unwrap();
        let got = read(root);
        assert_eq!(got.stars, vec!["買い物".to_string()]);
        assert_eq!(got.colors.get("仕事").map(String::as_str), Some("#D07A2E"));
        assert_eq!(got.came.get("家族/め.md").map(String::as_str), Some("仕事"));
    }

    #[test]
    fn 古い方が居るあいだは_古い方を読む() {
        // `.cian` と `.amber` の両方に設定がある場合は、`.cian` を読むことを確認する。
        // `.cian` が残っているフォルダでは、`.amber` の設定のほうが古いためである。
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".cian")).unwrap();
        std::fs::create_dir_all(dir.path().join(".amber")).unwrap();
        std::fs::write(dir.path().join(".amber").join("settings.json"), r#"{"stars":["ふるい"]}"#)
            .unwrap();
        std::fs::write(dir.path().join(".cian").join("settings.json"), r#"{"stars":["いま"]}"#)
            .unwrap();
        assert_eq!(read(dir.path()).stars, vec!["いま".to_string()]);
    }

    #[test]
    fn 本文に書く道は_いつもスラッシュ() {
        // Windows でも Mac でも同じ条件で確認できるように、パスを要素から組み立てる。
        let p: PathBuf = ["attachments", "図.png"].iter().collect();
        assert_eq!(slashed(&p), "attachments/図.png");
        assert_eq!(slashed(Path::new("")), "");
    }

    #[test]
    fn 取り込みは_画像を連れて_元を消す() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("外");
        let root = d.path().join("ノート");
        std::fs::create_dir_all(out.join("attachments")).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(out.join("attachments/図-1.png"), b"PNG1").unwrap();
        let note = out.join("メモ.md");
        std::fs::write(&note, "# メモ\n\n![](attachments/図-1.png)\n").unwrap();

        let got = adopt(&note, &root).unwrap();
        assert_eq!(got.path, root.join("メモ.md"));
        assert_eq!(got.images, 1);
        assert!(!got.renamed);
        // 画像が一緒に移らないと、取り込んだ先でリンクが切れるため、確認する。
        assert!(root.join("attachments/図-1.png").is_file());
        // 元のノートは削除される。
        assert!(!note.exists());
        // 元の画像は、同じフォルダの別のノートが参照している場合があるため、削除しない。
        assert!(out.join("attachments/図-1.png").is_file());
    }

    #[test]
    fn 取り込みで_txt_は_md_になる() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("外");
        let root = d.path().join("ノート");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        let note = out.join("買い物.txt");
        std::fs::write(&note, "たまご\nぎゅうにゅう\n").unwrap();
        // `.txt` のノートを、`.md` に変えて取り込むことを確認する。
        // `.txt` のままでは一覧にも同期にも含まれず、元のファイルも削除されるため、ノートが失われたように見える。
        let got = adopt(&note, &root).unwrap();
        assert_eq!(got.path, root.join("買い物.md"));
        assert_eq!(std::fs::read_to_string(&got.path).unwrap(), "たまご\nぎゅうにゅう\n");
        assert!(!note.exists());
    }

    #[test]
    fn 取り込みは_同じ名前を上書きしない() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("外");
        let root = d.path().join("ノート");
        std::fs::create_dir_all(&out).unwrap();
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("メモ.md"), "# もとからある\n").unwrap();
        let note = out.join("メモ.md");
        std::fs::write(&note, "# 外から来た\n").unwrap();

        let got = adopt(&note, &root).unwrap();
        assert_eq!(got.path, root.join("メモ-2.md"));
        assert!(got.renamed);
        assert_eq!(std::fs::read_to_string(root.join("メモ.md")).unwrap(), "# もとからある\n");
    }

    #[test]
    fn 画像の名前がぶつかったら_本文のリンクも直す() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("外");
        let root = d.path().join("ノート");
        std::fs::create_dir_all(out.join("attachments")).unwrap();
        std::fs::create_dir_all(root.join("attachments")).unwrap();
        // 同じ名前で内容が異なる画像がある場合に、本文のリンクが書き換わることを確認する。
        std::fs::write(out.join("attachments/図.png"), b"AAAA").unwrap();
        std::fs::write(root.join("attachments/図.png"), b"BBBB").unwrap();
        let note = out.join("メモ.md");
        std::fs::write(&note, "# メモ\n\n![](attachments/図.png)\n").unwrap();

        let got = adopt(&note, &root).unwrap();
        let text = std::fs::read_to_string(&got.path).unwrap();
        assert!(text.contains("attachments/図-2.png"), "{text}");
        // Windows でも、本文のリンクに `\` を書き込まないことを確認する。
        assert!(!text.contains('\\'), "{text}");
        assert_eq!(std::fs::read(root.join("attachments/図-2.png")).unwrap(), b"AAAA");
        // 元からあった画像は、そのまま残ることを確認する。
        assert_eq!(std::fs::read(root.join("attachments/図.png")).unwrap(), b"BBBB");
    }

    #[test]
    fn 同期に出さないのは_最上位で決まる() {
        let skip = vec!["仕事".to_string()];
        assert!(skipped("仕事/見積.md", &skip));
        // 入れ子のフォルダは、最上位のフォルダの設定に従う。
        assert!(skipped("仕事/2026/見積.md", &skip));
        assert!(skipped("仕事/attachments/図-1.png", &skip));
        assert!(!skipped("家族/買い物.md", &skip));
        // 名前の先頭が同じだけのフォルダは、別のフォルダとして扱う。
        assert!(!skipped("仕事用/見積.md", &skip));
        // 何も設定していなければ、何も対象から外さない。
        assert!(!skipped("仕事/見積.md", &[]));
    }

    #[test]
    fn フォルダに入っていないノートは_空の札で外れる() {
        // `LOOSE` を指定した場合は、ルート直下のノートだけを対象から外す。
        let loose = vec![LOOSE.to_string()];
        assert!(skipped("パスワード.md", &loose));
        assert!(!skipped("仕事/見積.md", &loose));
        // 逆に、フォルダだけを外したときは、直下のノートは同期の対象に残る。
        let work = vec!["仕事".to_string()];
        assert!(!skipped("パスワード.md", &work));
    }

    #[test]
    fn 同期に出さないフォルダは_書いて読み戻せる() {
        let dir = tempfile::tempdir().unwrap();
        let b = Book { skip: vec!["仕事".to_string(), LOOSE.to_string()], ..Default::default() };
        write(dir.path(), &b).unwrap();
        assert_eq!(read(dir.path()).skip, vec!["仕事".to_string(), LOOSE.to_string()]);
    }

    /// 同じ名前のノートと画像が 99 個ずつあっても、元からあるファイルを上書きしないことを確認する。
    #[test]
    fn 取り込みは_同じ名前がいくつあっても上書きしない() {
        let dir = tempfile::tempdir().unwrap();
        let (from, to) = (dir.path().join("外"), dir.path().join("中"));
        std::fs::create_dir_all(from.join("attachments")).unwrap();
        std::fs::create_dir_all(to.join("attachments")).unwrap();
        let note = from.join("メモ.md");
        std::fs::write(&note, "取り込む\n\n![](attachments/図.png)\n").unwrap();
        std::fs::write(from.join("attachments/図.png"), "新しい図").unwrap();
        let name = |stem: &str, n: usize, ext: &str| {
            if n == 1 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") }
        };
        for n in 1..=99 {
            std::fs::write(to.join(name("メモ", n, "md")), format!("元 {n}")).unwrap();
            std::fs::write(to.join("attachments").join(name("図", n, "png")), format!("元の図 {n}")).unwrap();
        }
        let r = adopt(&note, &to).unwrap();
        for n in 1..=99 {
            assert_eq!(std::fs::read_to_string(to.join(name("メモ", n, "md"))).unwrap(), format!("元 {n}"));
            let at = to.join("attachments").join(name("図", n, "png"));
            assert_eq!(std::fs::read_to_string(at).unwrap(), format!("元の図 {n}"));
        }
        assert_eq!(r.path, to.join("メモ-100.md"));
        assert_eq!(std::fs::read_to_string(&r.path).unwrap(), "取り込む\n\n![](attachments/図-100.png)\n");
        assert_eq!(std::fs::read_to_string(to.join("attachments/図-100.png")).unwrap(), "新しい図");
        assert!(!note.exists());
    }
}
