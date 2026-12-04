//! ノートのフォルダが、フォルダ自身について持っている情報を扱う。
//!
//! ノートの中に書けない情報が 2 つある。**フォルダ**の色（書き込む先のノートが無い）と、
//! **空の**お気に入りフォルダ（ノートのパスだけで存在しているフォルダは、
//! 最後のノートが移動した時点で消える）である。この 2 つだけを、ノートと同じ
//! 保存ディレクトリの小さな JSON（`.amber/settings.json`）に保存する。
//!
//! **それ以外の情報はすべてノートの中に残す。** ノートがお気に入りかどうかはノート自身に
//! 書いてあるため、このファイルを失っても、失うのは色と空のフォルダだけで、ノート
//! 自身の情報は失われない。このファイルに置いてよいかどうかは、この基準で判断する。
//! つまり、失ったときに利用者が「書いたもの」が失われる情報は、ここには置かない。

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Book {
    /// フォルダのパス（ルートからの相対パス）→ 付けられた色。
    ///
    /// 値の形式は自由とする。選ぶのは利用者であり、アプリはパレットを提案するだけで
    /// 強制しないため。
    pub colors: BTreeMap<String, String>,
    /// お気に入りのフォルダ。まだ何も入っていないものも含む。
    pub stars: Vec<String>,
    /// 共有フォルダへ移したノートの、**移動前のフォルダ**。ルートからの相対パス →
    /// フォルダ（ルート直下だった場合は空）。
    ///
    /// **ノートには書かない。** ノートは通常の Markdown であり、amber の都合を中に
    /// 書き足す理由が無いため。家族に渡ったノートに「元は くらし にあった」と
    /// 書いてあっても、相手には意味が無い。そのため、この設定ファイルに 1 行で記録する。
    ///
    /// 記録するのは共有フォルダへ入れるときだけとする。通常の「フォルダへ移動」では記録しない。
    /// 利用者が自分で選んで移動したノートに、戻し先は不要なため。
    pub came: BTreeMap<String, String>,
    /// **この端末で、同期の対象から外す最上位のフォルダ**（依頼 655）。ルート直下の
    /// フォルダ名だけを持つ。入れ子のフォルダは親の設定に従う。
    ///
    /// 空の文字列（[`LOOSE`]）は「どのフォルダにも入っていないノート」を指す。
    /// 本人の保存ディレクトリの直下には `パスワード.md` のようなノートが複数
    /// あり、フォルダだけを選択肢に並べると、**それらのノートが通知されずに同期される**ため。
    ///
    /// **この設定はこの端末だけのものである。** `.amber/settings.json` は同期されないため、
    /// 端末ごとに異なる設定を持てる。たとえば、会社の Mac では同期せず、家の Mac では
    /// 同期する、という設定ができる。
    ///
    /// **同期の対象から外しても、同期先にあるノートは削除しない**（本人が決めた）。
    /// 今後転送しないだけである。削除するのは、本人が別に「同期先からも削除する」と
    /// 指示したときだけとする。
    pub skip: Vec<String>,
}

/// どのフォルダにも入っていないノートを表す値（[`Book::skip`] の中で使う）。
pub const LOOSE: &str = "";

/// その相対パスが、同期の対象から外したフォルダにあるかを判定する。
///
/// **判定するのは最上位のフォルダだけである。** `仕事/2026/見積.md` は `仕事` を外せば対象外になる。
/// 深い階層まで 1 つずつ選択させると、選択肢が 1 画面に収まらないため。
pub fn skipped(rel: &str, skip: &[String]) -> bool {
    if skip.is_empty() {
        return false;
    }
    let top = rel.split('/').next().unwrap_or("");
    // 直下のノート（`買い物.md`）は、区切りが無いため `top` がファイル名になる。
    let top = if rel.contains('/') { top } else { LOOSE };
    skip.iter().any(|s| s == top)
}

/// 共有フォルダであることを示すファイル。**設定ではなく、フォルダ自身が持つ。**
///
/// 「どれが共有フォルダか」を `.amber/settings.json` に書く方法では、**相手の amber に何も伝わらない。**
/// 受け取った人が自分で「これが共有フォルダです」と設定し直す必要があり、端末を替えるたびに
/// 同じ設定が必要になるため。
///
/// フォルダの中にファイルを 1 つ置けば、**ファイルを読み込むだけで共有フォルダだと分かる。** 設定する手間が、
/// どちらの側からも無くなる。しかも**フォルダと一緒に移動する**ため、保存場所を
/// 変えても端末を替えても食い違わない。これは amber が元々持っている考え方
/// （「隠しデータベースを持たない。すべてフォルダの中のファイルで持つ」）そのものである。
pub const SHARE_MARK: &str = ".amber-share.json";

/// 共有フォルダを示すファイルに書いてある内容。
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Shelf {
    /// 誰が共有を始めたか。空のこともある（名前を入力しなかった場合）。
    pub by: String,
    /// 共有を始めた日。`YYYY-MM-DD` の形。
    pub since: String,
    /// **ほかの人から受け取った共有フォルダの場合は、同期先のフォルダの ID。** 自分が共有を始めた
    /// フォルダでは空である。受け取ったフォルダは相手の Drive にあるため、自分の同期先へは
    /// アップロードせず、ノートを自分のフォルダへ移動させない（RQ-F-SYN-23）。
    pub from: String,
}

/// このフォルダが共有フォルダかを判定する。共有フォルダを示すファイルを読み込む。
pub fn share_mark(dir: &Path) -> Option<Shelf> {
    let text = std::fs::read_to_string(dir.join(SHARE_MARK)).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    Some(Shelf {
        by: v.get("by").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        since: v.get("since").and_then(|s| s.as_str()).unwrap_or("").to_string(),
        from: v.get("from").and_then(|s| s.as_str()).unwrap_or("").to_string(),
    })
}

/// ほかの人から受け取った共有フォルダを返す（ルートからの相対パスと、同期先のフォルダの ID）。
///
/// 受け取るフォルダは、ルートの直下に 1 つだけ置く。2 つ目の共有フォルダは扱わないと
/// 利用者が決めたためである（`PLANS.ja.md` 二章「受け取る側」）。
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

/// このパス（ルートからの相対）が、受け取った共有フォルダの中にあるかを判定する。
pub fn inside(rel: &str, dir: &str) -> bool {
    !dir.is_empty() && rel.starts_with(&format!("{dir}/"))
}

/// ほかの人から受け取った共有フォルダを、ルートの直下に用意する。用意したフォルダの相対パスを返す。
///
/// 同じ ID のフォルダが既にあれば、そのまま返す。**自分のフォルダと同じ名前の場合は、
/// 「（共有）」を付けた名前にする。** 自分のノートが入ったフォルダを、相手のフォルダとして
/// 扱わないためである。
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

/// 共有フォルダを示すファイルを置く。**既にある場合は変更しない。** 相手が置いたファイルの
/// 「誰が」を、この端末の名前で上書きしないため（共有を始めたのは相手であるため）。
pub fn mark_share(dir: &Path, by: &str, today: &str) -> anyhow::Result<()> {
    if share_mark(dir).is_some() {
        return Ok(());
    }
    std::fs::create_dir_all(dir)?;
    let v = serde_json::json!({ "by": by, "since": today });
    std::fs::write(dir.join(SHARE_MARK), serde_json::to_string_pretty(&v)?)?;
    Ok(())
}

/// 共有フォルダを示すファイルを削除する。**中のノートは変更しない。**
pub fn unmark_share(dir: &Path) -> anyhow::Result<()> {
    let at = dir.join(SHARE_MARK);
    if at.exists() {
        std::fs::remove_file(at)?;
    }
    Ok(())
}

/// フォルダに付けられる 11 色。
///
/// **定義はここ 1 か所だけとする。** デスクトップ版の `PALETTE` と iPhone 版の
/// `Colouring.palette` に同じ表を書くと、コメントで「同じ並び」と書いていても
/// 11 色のうち 6 色が食い違い、iPhone 版で付けた青が Mac では少し違う青で表示された。
/// コピーを持つと、いずれ食い違うため。
///
/// 色でしか区別できないノートは grep で検索できず、読み上げでも伝わらないため、色は
/// 増やさない。名前はカタカナでそろえる。「みどり青」と「青むらさき」は、2 つ
/// 並べたときにどちらがどちらかを区別できないため。
///
/// **名前は宝石・顔料・植物・香辛料から取る**（依頼 716・本人が選んだ）。
/// ブルー・パープル・グリーン・グレーのような普通の色の名前は、
/// ほかの 7 色（ターコイズ・カーマイン・ベルガモットなど）と並べると普通すぎるため。
///
/// **名前は変更してよいが、色の値は変更しない。** フォルダの色は値（`#3D7FA8`）で
/// `settings.json` に保存している。名前を変えても付けてある色は残るが、値を
/// 変えると、付けてある色が表のどの色とも一致しなくなるため。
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

/// 色とブックマークの保存場所（`<root>/.amber/settings.json`）を返す。
///
/// **amber の隠しフォルダは 1 つだけにする。** 人のノートのフォルダに amber のフォルダが
/// **2 か所**あり、片方が古い名前（`.cian`）で残っていると、いずれ片方だけが削除されるため。
pub fn file(root: &Path) -> PathBuf {
    root.join(".amber").join("settings.json")
}

/// 以前の保存場所。**まだ移行していないフォルダのために、読み込むときだけ使う。**
fn old_file(root: &Path) -> PathBuf {
    root.join(".cian").join("settings.json")
}

/// 以前の隠しフォルダ（`.cian`）に残っているファイルを、`.amber` へ移す。
///
/// **amber の隠しフォルダは 1 つだけにする。** 色とブックマークは `.cian/settings.json`、
/// 同期の記録は `.cian/sync.json` に置かれていることがある。
/// 人のノートのフォルダに amber のフォルダが 2 か所あり、片方が古い名前で残って
/// いると、**いずれ片方だけが削除される**ため。
///
/// **コピーしてから削除する。** `rename` は別のディスクをまたぐと失敗し、先に
/// 削除すると、途中で失敗したときに色も記録も失われるため。**移行先に同じ名前がある場合は
/// 何もしない。** 移行先のほうが新しいため。
///
/// 同期の記録（`sync.json`）もここで一緒に移す。移す処理を 2 か所に書くと、
/// 片方だけを修正したときに `.cian` が中途半端に残るため。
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
    // `.cian` が空になったら削除する。**空でなければ何もしない。** `remove_dir` は中身の
    // あるフォルダを削除しないため、amber が知らないファイルを置いた人の分は残る。
    let _ = std::fs::remove_dir(&old);
}

/// フォルダ自身が持っている情報を返す。無い場合は初期値を返す。
///
/// **エラーを返さない。** ファイルが無いのは「まだ色を付けていないフォルダ」で
/// あり、ファイルが壊れていることはノートの表示を拒否する理由にならないため。重要なのは
/// ノートであり、ここにあるのは表示と付随する情報だけである。
pub fn read(root: &Path) -> Book {
    // **`.cian` にある場合は、そちらを正とする。** 移行前の amber が書き込んでいたのは `.cian` で、
    // `.amber/settings.json` があるとすれば、それは改名前のさらに古い版が置いたファイルであるため。
    // 新しい名前のほうを先に読むと、色が何世代か前に戻る。次に何かを書き込んだ
    // 時点で `.amber` へ移り、`.cian` は削除される。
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

/// 走査結果から、共有フォルダを示すファイルがあるフォルダを取得する（ルートからの相対パスで返す）。
///
/// **設定しなくても共有フォルダだと分かる。** これが `settings.json` に記録する方式との
/// いちばんの違いで、受け取った人の設定の手間が 1 つ無くなる。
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

/// このパスが、共有フォルダの中にあるかを判定する。
///
/// 共有フォルダそのものと、その下すべてを対象にする。**共有フォルダが 1 つも無い場合は、何も共有していない**とする。
/// 空の一覧を「すべてが共有」と解釈すると、共有を設定していない人のノートが、すべて共有として
/// 扱われるため。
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

/// 共有フォルダへ入れたノートの、移動前のフォルダを記録する。
///
/// `rel` は移動後のルートからの相対パス（`家族/買い物.md`）、`from` は移動前に
/// あったフォルダ（ルート直下だった場合は空）とする。
pub fn came_from(root: &Path, rel: &str, from: &str) -> anyhow::Result<()> {
    let mut b = read(root);
    b.came.insert(rel.to_string(), from.to_string());
    write(root, &b)
}

/// 移動前のフォルダの記録を削除し、記録していた場所を返す。**元の場所に戻すのは 1 回だけとする。**
/// 戻したあとも記録が残っていると、別のフォルダへ移してから再度共有して外した人が、
/// **2 回前の場所**へ戻されるため。
///
/// 記録が無い場合は `None` を返す（いちばん上の階層へ戻す、という従来の動作）。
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

/// 1 件と、その配下すべてを記録から削除する。
pub fn drop_star(root: &Path, folder: &str) -> anyhow::Result<()> {
    let mut b = read(root);
    let under = format!("{folder}/");
    b.stars.retain(|s| s != folder && !s.starts_with(&under));
    write(root, &b)
}

/// `from` の配下すべてを `to` へ移す。
///
/// **コピー → 確認 → 削除の順で行う。** クラウドをまたぐ場合、この処理は rename ではない。
/// 移動元からファイルを削除する前に、移動先へ中身を書き終わっている必要があり、
/// どこかで失敗しても元のファイルが残るようにするため。移動の途中でノートを失うのは、
/// ノートアプリで起こりうる最も悪い事態である。
///
/// 上書きは一切しない。移動先に同じ名前が既にあれば、移動全体を中止する。
/// 2 つのノートフォルダを統合するかどうかは利用者が決めることで、amber が
/// 決めることではないため。
///
/// 移すのはノートだけではない。画像はノートと同じフォルダの `attachments/` にあり、
/// `.amber` には色と空のフォルダが入っている。ノートだけを移して画像を残すと、
/// 画像のあるノートがすべて壊れるため。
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
    // ここで初めて削除する。すべて移動先に書き終わっている。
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

/// 外部から持ってきた .md を、ノートの保存ディレクトリへ取り込む。
///
/// **同じ名前は、上書きではなく両方残す。** 復元（`restore`）は同じ
/// 名前を「現在のものを残す」として飛ばすが、取り込みは逆にする。復元は以前に
/// あったものを取り戻す操作で、取り込みは**まだ無いものを追加する**
/// 操作のため、飛ばすと「取り込んだはずのものが入っていない」状態になる。
/// `週報.md` が既にあれば `週報-2.md` にする。
///
/// **`週報 2.md`（間が空白）にはしない。** 同期サービスが作成する競合コピーが
/// その形式で、`cloud::shape` は当てずっぽうで印を付けないために、その形の名前を
/// 競合コピーとして扱わないと決めてある。取り込んだノートを、印の付かない競合コピーと
/// 同じ名前の形にしないため（依頼 316）。
///
/// **元のファイルは移動しない。** コピーするだけとする。利用者が選んだのは自分の
/// フォルダにあるファイルで、amber がそれを移動してよい理由は無いため。
///
/// 判断（名前の付け直し）を core に置くのは、デスクトップ版と iPhone 版に 2 つ書くと必ず
/// 食い違うため。コピーの処理そのものは呼び出し側でもできるが、**同じノートが
/// 端末によって別の名前で取り込まれる**ことは後から修正できない。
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
            // 99 で止める。ここまで重複した場合は、名前を付け直すのは利用者の役割で、
            // 数え続けても同じ名前のノートが 100 個並ぶだけであるため。
            let mut n = 2;
            while dest.exists() && n <= 99 {
                dest = to.join(format!("{stem}-{n}{ext}"));
                n += 1;
            }
            if dest.exists() {
                // ここまで重複した場合、名前を付け直すのは利用者の役割である。飛ばして次へ進む。
                failed += 1;
                continue;
            }
            renamed += 1;
        }
        // **1 つのファイルで失敗しても、残りは取り込む。** 10 個選んだうちの 3 個目が読めない
        // ときに 1 つも取り込まれないと、利用者は「1 つずつ選び直す」しか
        // できないため。取り込めた数を報告し、取り込めなかった数を添える。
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

/// **外部から開いたファイル 1 つを、保存ディレクトリへ取り込む**（依頼 658・本人が決めた）。
///
/// コピーする → **画像も一緒に移す** → 内容が同じか確認する → **その時点で初めて元のファイルを削除する**、の順で行う。
/// 1 つでも移せなければ、何も削除しない。`notebook::migrate` が「ここで初めて
/// 削除する。すべて移動先に書き終わっている」としているのと同じ順である。
///
/// **`.txt` は `.md` に改名する。** 一覧に表示されるのは `.md` と `.markdown` だけで
/// （`note::list`）、同期の対象も同じ（`cloud::is_note`）であるため。そのままコピーすると
/// 「取り込んだのに一覧に表示されず、同期もされない」状態になり、しかも**元のファイルは削除されている。**
///
/// **元の画像は削除しない。** 同じフォルダの別のノートが同じ画像を参照している
/// 可能性があり、削除してよいと判断できるのは、そのフォルダのノートをすべて読んだときだけであるため。
/// 保存ディレクトリへはコピーが作成されるため、リンクは切れない。
///
/// 名前が重複したら `-2`…`-99` を付ける（`bring` と同じ方法で、上書きはしない）。
/// **画像の名前が重複し、内容が異なる場合は、本文のリンクも書き換える。**
/// 書き換えないと、別のノートの画像を参照することになるため。
pub fn adopt(note: &Path, to: &Path) -> anyhow::Result<Adopted> {
    let Some(stem) = note.file_stem().map(|s| s.to_string_lossy().to_string()) else {
        anyhow::bail!("名前が読めません");
    };
    let ext = note
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    // **一覧に表示される形にする。** `.txt` は `.md` に変える。
    let ext = if ext == "markdown" { "markdown" } else { "md" };
    std::fs::create_dir_all(to)?;
    let text = std::fs::read_to_string(note)?;
    let (dest, renamed) = free_name(to, &stem, ext);

    // 画像を先に移す。本文の書き換えが必要かどうかが、ここで決まるため。
    let here = note.parent().unwrap_or(Path::new("."));
    let mut text = text;
    let mut images = 0usize;
    for at in crate::spare::points_at(&text, here) {
        if !at.is_file() {
            continue;
        }
        let Ok(rel) = at.strip_prefix(here) else { continue };
        // **本文の中のパスは、常に `/` 区切りにする。** `Path` の文字列を使うと Windows では
        // `attachments\\図.png` になり、ノートに書いてある `attachments/図.png` と
        // 一致しないため。その場合、書き換えが行われないか、行われてもバックスラッシュの
        // リンクを書き込む。この不具合は Windows でしか発生しないため、CI の Windows の試験で確認している。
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
            let (fresh, _) = free_name(&dir, &istem, &iext);
            let Some(fresh_name) = fresh.file_name().and_then(|s| s.to_str()) else { continue };
            std::fs::write(&fresh, &bytes)?;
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

    std::fs::write(&dest, &text)?;
    // **確認してから削除する。** 書き込めたつもりで書き込めていなかった場合に、元のファイルまで失わないようにするため。
    if std::fs::read_to_string(&dest)? != text {
        anyhow::bail!("コピーしたファイルの内容が元のファイルと異なります: {}", dest.display());
    }
    std::fs::remove_file(note)?;
    Ok(Adopted { path: dest, images, renamed })
}

/// パスを、本文に書く形（`/` 区切り）に変換する。
///
/// **`Path` の文字列をそのまま使わない。** Windows では区切りが `\` になり、
/// Markdown のリンクと一致しないため（依頼 596・603 ほかで発生した不具合）。
fn slashed(p: &Path) -> String {
    p.components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

/// 使われていない名前を選ぶ（`<本体>.<拡張子>`、使われていたら `-2`…`-99`）。
///
/// **上書きはしない。** 同じ名前の既存のノートを削除する方法は作らない。
/// 99 で止めるのは `bring` と同じである。そこまで重複した場合、名前を付け直すのは利用者の役割であるため。
fn free_name(dir: &Path, stem: &str, ext: &str) -> (PathBuf, bool) {
    let mut at = dir.join(format!("{stem}.{ext}"));
    if !at.exists() {
        return (at, false);
    }
    let mut n = 2;
    while at.exists() && n <= 99 {
        at = dir.join(format!("{stem}-{n}.{ext}"));
        n += 1;
    }
    (at, true)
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

/// バックアップを復元する。返すのは (復元した数, 変更しなかった数)。
///
/// **ノートフォルダの中へ追加するだけで、既存のノートを上書きすることはない。** 上書き
/// する復元は、先週のバックアップで今日の作業を失わせるおそれがあるため。
pub fn restore(zip: &Path, to: &Path) -> anyhow::Result<(usize, usize)> {
    std::fs::create_dir_all(to)?;

    // まず専用の一時ディレクトリへ展開する。展開途中のアーカイブがノートの
    // 中に混ざることが無いようにするため。
    //
    // **一時ディレクトリは呼び出しごとに作成し、プロセスごとには作成しない。** pid だけで
    // 名前を付けると、同時に 2 つ復元したときに同じディレクトリへ展開され、互いの
    // ファイルを数えてしまうため。さらに 2 つ目の `remove_dir_all` が、1 つ目の展開
    // 途中のアーカイブを削除するおそれもある。異常終了した実行が残した
    // ディレクトリが、別の実行に影響することも、この方法で無くなる。
    static ROOM: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let nth = ROOM.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let hold = std::env::temp_dir().join(format!(
        "amber-restore-{}-{nth}",
        std::process::id()
    ));
    let _ = std::fs::remove_dir_all(&hold);
    std::fs::create_dir_all(&hold)?;

    let members = crate::zipbox::list(zip)?;
    // **先頭のフォルダの名前を取り除く。ただし、ノートフォルダ全体のバックアップの場合だけとする。**
    //
    // ノートフォルダのバックアップは*そのフォルダの* zip のため、すべてのエントリが
    // `ノート/…` の形になる。そのまま展開すると、ノートの中に `ノート` というフォルダができ、
    // 中のノートがすべて新規に見える。**1 つのフォルダ**のバックアップも、まったく
    // 同じ形（`仕事/…`）であり、先頭のフォルダを残す必要がある。取り除くと、週報が
    // 仕事ではなくルートに戻り、元の場所に戻ったことにならないため。
    //
    // 構造からは区別できないため、zip 自身がどちらかを記録している（`zipbox::LABEL`・
    // 作成時に書き込む）。ラベルの無いアーカイブは、従来の推測に
    // フォールバックする。ノートフォルダ全体の場合には推測が正しく、そちらのほうが
    // よく作成されるバックアップであるため。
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
                // ラベルはノートではないため、ノートフォルダには展開しない。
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
    /// 依頼 716。**名前は変更してよいが、色の値は変更しない**ことを確認する。
    ///
    /// フォルダの色は値で `settings.json` に保存している。名前だけを変えるつもりで
    /// 値まで書き換えると、付けてある色が表のどの色とも一致しなくなる。
    /// 画面には何も表示されないため、気づくのは「色を選び直そうとしたら、現在の色が
    /// 選択されていない」ときになる。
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

        // **現在書いているノートは変更しないことを確認する。**
        assert_eq!(std::fs::read_to_string(root.join("週報.md")).unwrap(), "いま書いているほう");
        assert_eq!(std::fs::read_to_string(root.join("週報-2.md")).unwrap(), "よそから来たほう");
        assert!(root.join("献立.md").exists());

        // 元のファイルはそのまま残り、コピーされるだけであることを確認する。
        assert!(one.exists());

        // 2 回取り込めば、3 つ目のノートになる（飛ばさない）。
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

        // 親を削除すると下も削除される。残った子は、たどり着けない場所になるため。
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
        // `.cian` に色を置いていたフォルダを開いても、色は消えないことを確認する。また、
        // 何かを書き込んだ時点で `.amber` へ移り、古いほうは残らない。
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
        // 共有をやめると元の場所へ戻り、**記録が削除される**ことを確認する。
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
        // `.amber/settings.json` は、名前を替える前のさらに古い版が置いた
        // ファイルである。新しい名前のほうを先に読むと、色が何世代か前に戻るため。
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
        // **`Path` の文字列をそのまま使うと、Windows では `\` になる。**
        // ここでは要素を組み立ててパスを作るため、Windows でも Mac でも同じ条件で確認できる。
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
        // **元のファイルは削除される**（本人が決めた）。
        assert!(!note.exists());
        // **元の画像は削除しない。** 同じフォルダの別のノートが参照している可能性があるため。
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
        // そのままコピーすると、一覧に表示されず同期もされず、しかも元のファイルは削除されているため、確認する。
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
        // 同じ名前で内容が異なる画像。**リンクを修正しないと、別のノートの画像を参照することになる。**
        std::fs::write(out.join("attachments/図.png"), b"AAAA").unwrap();
        std::fs::write(root.join("attachments/図.png"), b"BBBB").unwrap();
        let note = out.join("メモ.md");
        std::fs::write(&note, "# メモ\n\n![](attachments/図.png)\n").unwrap();

        let got = adopt(&note, &root).unwrap();
        let text = std::fs::read_to_string(&got.path).unwrap();
        assert!(text.contains("attachments/図-2.png"), "{text}");
        // **バックスラッシュのリンクを書き込まないことを確認する。** Windows では
        // `attachments\\図-2.png` になることがあるため。
        assert!(!text.contains('\\'), "{text}");
        assert_eq!(std::fs::read(root.join("attachments/図-2.png")).unwrap(), b"AAAA");
        // 元からあった画像は、そのまま残ることを確認する。
        assert_eq!(std::fs::read(root.join("attachments/図.png")).unwrap(), b"BBBB");
    }

    #[test]
    fn 同期に出さないのは_最上位で決まる() {
        let skip = vec!["仕事".to_string()];
        assert!(skipped("仕事/見積.md", &skip));
        // **入れ子のフォルダは親の設定に従う。** 深い階層まで 1 つずつ選択させないため。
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
        // 本人の保存ディレクトリの直下には `パスワード.md` のようなノートが
        // 複数ある。フォルダだけを選択肢に並べると、それらが通知されずに同期されるため。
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
}
