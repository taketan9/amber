//! OneNote を取り込む（依頼 621）。⚙「OneNote を取り込む」の処理を実装する。
//!
//! **ファイルの読み込みは `amber-onenote` が行い、どこにどういう名前で保存するかはこのモジュールが決める。**
//! 名前の決まり（名前は 60 文字まで・使えない文字は `-`・同じ名前には `-2`）は
//! `note::file_stem` と `note::create` の決まりをそのまま使う。取り込んだ
//! ノートと手で作成したノートが、同じフォルダの中で別の決まりの名前にならないようにするため。
//!
//! 保存する場所の構成（本人が確認したもの）:
//!
//! ```text
//! <出力先>/<ノートブック>/<セクショングループ>/…/<セクション>/<ページ>.md
//!                                                        /attachments/<ページ>-001.png
//! ```
//!
//! **一度にすべてを書き込まない。** エンジンは 1 本のスレッドで順にリクエストを処理するため、大きい
//! `.onepkg` を 1 回の呼び出しで書き込むと、その間は画面からのどの問い合わせにも応答できなくなる。
//! `open` で読み込みを終えてメモリに保持し、書き込みは `write` で**セクションを 1 つずつ**行う。
//! これにより、デスクトップ版は書き込みの合間に「3/12」のような進み具合を表示できる。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use amber_onenote::{Opened, PageOut};

/// 開いた OneNote の内容を保持する場所。**キーは数値とする。** パスをキーにすると、同じ `.onepkg` を
/// 2 回開いたときに、片方の `close` がもう片方の内容も削除するため。
static OPENED: Mutex<Option<(u64, HashMap<u64, Opened>)>> = Mutex::new(None);

/// 取り込む前の一覧に表示する `.onepkg` の 1 件。
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub path: PathBuf,
    pub name: String,
    pub bytes: u64,
    /// 更新日時（UNIX 秒）。新しい順に並べるために使う。
    pub modified: u64,
}

/// `.onepkg` を探す。**探すのは渡されたフォルダの直下だけとする。** ドキュメントのフォルダの下を
/// すべて探すと、会社の端末では共有ドライブのコピーまで探しに行き、処理が終わらなくなるため。
/// 結果は新しい順に並べる（直前に書き出したファイルが一番上になる）。
pub fn find(dirs: &[PathBuf]) -> Vec<Found> {
    let mut out = Vec::new();
    for d in dirs {
        let Ok(rd) = std::fs::read_dir(d) else { continue };
        for e in rd.flatten() {
            let p = e.path();
            let is_pkg = p
                .extension()
                .map(|x| x.eq_ignore_ascii_case("onepkg"))
                .unwrap_or(false);
            if !is_pkg || out.iter().any(|f: &Found| f.path == p) {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            if !meta.is_file() {
                continue;
            }
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            out.push(Found {
                name: p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
                path: p,
                bytes: meta.len(),
                modified,
            });
        }
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified).then(a.name.cmp(&b.name)));
    out
}

/// ファイルを開いて読み込み、内容を [`OPENED`] に保持する。返すのはキーと、内容の一覧（書き込む前に画面に表示するため）。
///
/// **パーサーの panic をここで捕捉する。** 壊れた `.onepkg` は珍しくなく、
/// 外部クレートのパーサーが panic すると、エンジンが異常終了してアプリ全体が止まるため。
pub fn open(path: &Path) -> anyhow::Result<(u64, serde_json::Value)> {
    let got = std::panic::catch_unwind(|| amber_onenote::open(path))
        .map_err(|_| anyhow::anyhow!("ファイルの形式を読み込めませんでした（ファイルが壊れている可能性があります）。"))??;
    let summary = summary(&got);
    let mut slot = OPENED.lock().unwrap_or_else(|e| e.into_inner());
    let (next, map) = slot.get_or_insert_with(|| (1, HashMap::new()));
    let key = *next;
    *next += 1;
    map.insert(key, got);
    Ok((key, summary))
}

fn summary(o: &Opened) -> serde_json::Value {
    let units: Vec<_> = o
        .units
        .iter()
        .map(|u| {
            serde_json::json!({
                "groups": u.groups,
                "name": u.name,
                "pages": u.pages.len(),
                "pictures": u.pages.iter().map(|p| p.pictures.len()).sum::<usize>(),
            })
        })
        .collect();
    serde_json::json!({
        "book": o.book,
        "units": units,
        "pages": o.units.iter().map(|u| u.pages.len()).sum::<usize>(),
        // **読み込めなかったファイルを、画面に渡す**（依頼 715）。
        // 値が入るのはフォルダを開いたときだけである。通知せずに除外すると、画面には
        // 「取り込みました」と表示されるのに、取り込んだ内容が足りなくなるため。
        "skipped": o.skipped.iter().map(|s| serde_json::json!({
            "name": s.name,
            "bytes": s.bytes,
            "why": s.why,
        })).collect::<Vec<_>>(),
    })
}

/// 保持している内容を破棄する。**書き込みが終わったら必ず呼び出す。** 画像の中身まで保持しているため、
/// 破棄しないと取り込むたびにエンジンのメモリ使用量が増えるため。
pub fn close(key: u64) {
    let mut slot = OPENED.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((_, map)) = slot.as_mut() {
        map.remove(&key);
    }
}

/// 書き込んだ件数。
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Wrote {
    pub dir: PathBuf,
    pub pages: usize,
    pub pictures: usize,
    pub files: usize,
}

/// セクションを 1 つ書き込む。`to` は出力先とする（その下にノートブック名のフォルダを作成する）。
pub fn write(key: u64, i: usize, to: &Path) -> anyhow::Result<Wrote> {
    let slot = OPENED.lock().unwrap_or_else(|e| e.into_inner());
    let Some(o) = slot.as_ref().and_then(|(_, m)| m.get(&key)) else {
        anyhow::bail!("OneNote のファイルが開かれていません。もう一度ファイルを選択してください。");
    };
    let Some(u) = o.units.get(i) else {
        anyhow::bail!("{} 番目のセクションはありません", i + 1);
    };
    let mut dir = to.to_path_buf();
    // `.one` を 1 つだけ開いた場合（ノートブック名が無い場合）は、セクションを出力先の直下に作成する。
    for seg in std::iter::once(&o.book).chain(u.groups.iter()).chain(std::iter::once(&u.name)) {
        let s = crate::note::file_stem(seg);
        if !s.is_empty() {
            dir.push(s);
        }
    }
    std::fs::create_dir_all(&dir)?;
    let mut wrote = Wrote { dir: dir.clone(), ..Wrote::default() };
    for p in &u.pages {
        let (pics, files) = page(&dir, p)?;
        wrote.pages += 1;
        wrote.pictures += pics;
        wrote.files += files;
    }
    Ok(wrote)
}

/// ページを 1 つ書き込む。**既存のファイルは上書きしない。** 同じタイトルには `-2` を付ける（手で作成するノートと同じ）。
/// 2 回取り込むとノートが 2 つになるが、1 つ目を通知せずに上書きすると、利用者が書き加えた内容が失われるため。
fn page(dir: &Path, p: &PageOut) -> anyhow::Result<(usize, usize)> {
    let stem = match crate::note::file_stem(&p.title) {
        s if s.is_empty() => "無題".to_string(),
        s => s,
    };
    let at = fresh(dir, &stem, "md")?;
    let stem = at
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or(stem);

    let mut pics = Vec::new();
    if !p.pictures.is_empty() || !p.files.is_empty() {
        std::fs::create_dir_all(dir.join("attachments"))?;
    }
    for (n, pic) in p.pictures.iter().enumerate() {
        // 画像の名前は、ページの名前と番号にする（`段取り-001.png`）。**フォルダを開いた人が、
        // どのページの画像かを判断できるようにするため。**
        let got = fresh(&dir.join("attachments"), &format!("{}-{:03}", plain(&stem), n + 1), &pic.ext)?;
        std::fs::write(&got, &pic.bytes)?;
        pics.push(link(&got));
    }
    let mut files = Vec::new();
    for f in &p.files {
        let name = Path::new(&f.name);
        let base = crate::note::file_stem(
            &name.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
        );
        let base = match plain(&base) {
            b if b.is_empty() => format!("{}-添付", plain(&stem)),
            b => b,
        };
        let ext = name
            .extension()
            .map(|e| crate::note::file_stem(&e.to_string_lossy()))
            .unwrap_or_default();
        let got = fresh(&dir.join("attachments"), &base, &ext)?;
        std::fs::write(&got, &f.bytes)?;
        files.push(link(&got));
    }

    let body = amber_onenote::fill(&p.body, &pics, &files);
    // front matter は手で作成するノートと同じ形（`note::new_note`）にする。内容はタイトルと作成日である。
    let text = format!("---\ntitle: {}\ncreated: {}\n---\n\n{}", one_line(&p.title), p.created, body);
    std::fs::write(&at, text.as_bytes())?;
    Ok((pics.len(), files.len()))
}

/// タイトルを front matter の 1 行に収める。タイトルに改行が入っていると、front matter が壊れるため。
fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Markdown に書くパス（`attachments/名前`）を作る。**名前はエンコードせずにそのまま書く。** デスクトップ版はパスを
/// 自分で URL に変換するため、ここで `%20` に変換すると二重に変換されて画像が表示されなくなる。
/// その代わりに、保存するファイルの名前から空白と括弧を取り除いておく（[`plain`]）。
fn link(file: &Path) -> String {
    let name = file.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    format!("attachments/{name}")
}

/// 添付ファイルの名前に使う形に変換する。**空白と括弧は `-` に置き換える。** `![](a b.png)` も
/// `![](a(1).png)` も、パーサーによってはその位置でパスが途切れるため。
fn plain(stem: &str) -> String {
    let mut out = String::new();
    for c in stem.chars() {
        let c = if c.is_whitespace() || matches!(c, '(' | ')' | '[' | ']' | '<' | '>' | '#' | '%') { '-' } else { c };
        if c == '-' && out.ends_with('-') {
            continue;
        }
        out.push(c);
    }
    out.trim_matches('-').to_string()
}

/// まだ使われていない名前（`名前.ext`、`名前-2.ext`、…）でファイルを作成する。
///
/// `note::fresh_file` と同じ方法（`create_new`）で作成するが、**番号の上限を 99 ではなく 100,000 とする。**
/// 手で作成するノートが 99 個同じ名前になることは無いが、OneNote のセクションに
/// 「無題」のページが 100 ページ以上あることはありうるため。
fn fresh(dir: &Path, stem: &str, ext: &str) -> anyhow::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let name = |n: usize| {
        let s = if n == 1 { stem.to_string() } else { format!("{stem}-{n}") };
        if ext.is_empty() { s } else { format!("{s}.{ext}") }
    };
    for n in 1.. {
        let at = dir.join(name(n));
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&at) {
            Ok(_) => return Ok(at),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && n < 100_000 => continue,
            Err(e) => return Err(e.into()),
        }
    }
    unreachable!()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn samples() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../amber-onenote/tests/samples")
    }

    /// 依頼 715。**読み込めなかったファイルを、画面に渡すことを確認する。**
    ///
    /// フォルダの中に読み込めない `.one` があっても、残りを読み込み、どのファイルが
    /// なぜ読み込めなかったかを返す。返さないと、画面には「取り込みました」と表示されるのに、
    /// 取り込んだ内容が足りなくなるため。
    #[test]
    fn 読めなかった一本は_名前と大きさと理由つきで返る() {
        let d = tempfile::tempdir().unwrap();
        std::fs::copy(
            samples().join("notebook/New Section 1.one"),
            d.path().join("あ 読める.one"),
        )
        .unwrap();
        std::fs::write(d.path().join("ん 壊れている.one"), b"MSCF not really").unwrap();

        let (key, sum) = open(d.path()).unwrap();
        assert_eq!(sum["units"].as_array().unwrap().len(), 1, "読めた一本が無い");
        let sk = sum["skipped"].as_array().unwrap();
        assert_eq!(sk.len(), 1, "報せが無い: {sum}");
        assert_eq!(sk[0]["name"], "ん 壊れている.one");
        assert_eq!(sk[0]["bytes"], 15);
        assert!(!sk[0]["why"].as_str().unwrap().is_empty());
        close(key);

        // 読み込めるファイルだけの場合、`skipped` は空の配列になる（`skipped` の欄そのものは必ず存在する。
        // 欄が無いと、画面側が `undefined` に対して繰り返し処理を行うことになるため）。
        let (key2, sum2) = open(&samples().join("notebook")).unwrap();
        assert!(sum2["skipped"].is_array());
        assert_eq!(sum2["skipped"].as_array().unwrap().len(), 0);
        close(key2);
    }

    #[test]
    fn 探すのは直下の_onepkg_だけで_新しい順() {
        let t = tempfile::tempdir().unwrap();
        let docs = t.path().join("Documents");
        std::fs::create_dir_all(docs.join("奥")).unwrap();
        std::fs::write(docs.join("古い.onepkg"), b"x").unwrap();
        std::fs::write(docs.join("奥/深い.onepkg"), b"x").unwrap();
        std::fs::write(docs.join("ほか.one"), b"x").unwrap();
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
        std::fs::File::options().write(true).open(docs.join("古い.onepkg")).unwrap().set_modified(old).unwrap();
        std::fs::write(docs.join("新しい.ONEPKG"), b"xy").unwrap();
        // 同じフォルダを 2 回渡しても、同じファイルを 2 回数えないことを確認する。
        let got = find(&[docs.clone(), docs.clone(), t.path().join("無い")]);
        let names: Vec<_> = got.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["新しい", "古い"]);
        assert_eq!(got[0].bytes, 2);
    }

    #[test]
    fn セクションごとに_ノートブック_セクションの下へ書く() {
        let t = tempfile::tempdir().unwrap();
        let (key, sum) = open(&samples().join("fsshttp/New Section 1.one")).unwrap();
        assert_eq!(sum["units"][0]["name"], "New Section 1");
        assert_eq!(sum["units"][0]["pictures"], 1);
        let w = write(key, 0, t.path()).unwrap();
        // `.one` を 1 つだけ開いた場合はノートブック名が無いため、出力先の直下にセクションが作成される。
        assert_eq!(w.dir, t.path().join("New Section 1"));
        assert_eq!((w.pages, w.pictures), (1, 1));
        let md = std::fs::read_to_string(w.dir.join("Test Page.md")).unwrap();
        assert!(md.starts_with("---\ntitle: Test Page\ncreated: 2020-10-27\n---\n\n"), "{md}");
        assert!(md.contains("![](attachments/Test-Page-001.jpg)"), "{md}");
        assert!(!md.contains(amber_onenote::PIC_OPEN), "マークが残った");
        let jpg = std::fs::read(w.dir.join("attachments/Test-Page-001.jpg")).unwrap();
        assert!(jpg.starts_with(b"\xff\xd8\xff"));

        // **2 回書き込んでも上書きしないことを確認する。**
        let w2 = write(key, 0, t.path()).unwrap();
        assert_eq!(w2.pages, 1);
        let md2 = std::fs::read_to_string(w.dir.join("Test Page-2.md")).unwrap();
        assert!(md2.contains("![](attachments/Test-Page-2-001.jpg)"), "{md2}");
        assert_eq!(std::fs::read_to_string(w.dir.join("Test Page.md")).unwrap(), md);

        close(key);
        assert!(write(key, 0, t.path()).is_err(), "手放したのに書けた");
    }

    #[test]
    fn ノートブックの名前とセクションの名前がフォルダになる() {
        let t = tempfile::tempdir().unwrap();
        let (key, sum) = open(&samples().join("notebook")).unwrap();
        assert_eq!(sum["units"].as_array().unwrap().len(), 2);
        let w = write(key, 1, t.path()).unwrap();
        close(key);
        assert_eq!(w.dir, t.path().join("notebook").join("New Section 2"));
        assert_eq!(w.files, 1);
        let mp3 = w.dir.join("attachments/ff-16b-2c-44100hz.mp3");
        assert!(mp3.is_file(), "添付が置かれていない");
        let any = std::fs::read_dir(&w.dir)
            .unwrap()
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "md"))
            .map(|e| std::fs::read_to_string(e.path()).unwrap())
            .collect::<String>();
        assert!(any.contains("[ff-16b-2c-44100hz.mp3](attachments/ff-16b-2c-44100hz.mp3)"), "{any}");
    }

    #[test]
    fn 名前の決まりはノートと同じ() {
        let t = tempfile::tempdir().unwrap();
        let a = fresh(t.path(), "無題", "md").unwrap();
        let b = fresh(t.path(), "無題", "md").unwrap();
        assert_eq!(a.file_name().unwrap(), "無題.md");
        assert_eq!(b.file_name().unwrap(), "無題-2.md");
        assert_eq!(link(Path::new("x/段取り-001.png")), "attachments/段取り-001.png");
        assert_eq!(plain("a b(1) [x]"), "a-b-1-x");
        assert_eq!(one_line("上\n下"), "上 下");
    }

    #[test]
    fn 読めないものは断る_落ちない() {
        let t = tempfile::tempdir().unwrap();
        let bad = t.path().join("壊れた.onepkg");
        std::fs::write(&bad, b"MSCF not really").unwrap();
        assert!(open(&bad).is_err());
    }
}
