//! ノートのファイル名をタイトルに合わせ、画像・本文のリンク・履歴・同期の記録も一緒に移す（依頼 492）。
//! 詳しい説明: docs/source-notes.ja.md

use std::path::{Path, PathBuf};

/// タイトルからファイル名の本体（拡張子なし）を作る。使えない文字は、読めるように全角に置き換える。
/// たとえば「A/B」というタイトルのノートは `A／B.md` になる。タイトルが空の場合は `None` を返す。
pub fn title_name(title: &str) -> Option<String> {
    let mut out = String::new();
    for c in title.chars() {
        let c = match c {
            '/' => '／',
            '\\' => '＼',
            ':' => '：',
            '*' => '＊',
            '?' => '？',
            '"' => '＂',
            '<' => '＜',
            '>' => '＞',
            '|' => '｜',
            c if c.is_control() => ' ',
            c => c,
        };
        out.push(c);
    }
    // 連続する空白は 1 つにまとめる（改行やタブは空白にする）。全角の空白は文字として残す。
    let out = out
        .split([' ', '\t', '\n', '\r'])
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    // 長いタイトルは切る。段落をそのままタイトルにしたノートで、ファイル名が長くなりすぎないようにするため。
    let out: String = out.chars().take(80).collect();
    // 先頭の `.` は隠しファイルになるため取り除く。末尾の `.` と空白は Windows が取り除くため、先に取り除く。
    let out = out.trim_start_matches('.').trim_matches([' ', '.', '\u{3000}']).to_string();
    if out.is_empty() {
        return None;
    }
    // `CON.md` は Windows では CON という予約名として扱われるため、先頭に `_` を付ける。
    let head = out.split('.').next().unwrap_or(&out).to_ascii_uppercase();
    if crate::note::RESERVED.contains(&head.as_str()) {
        return Some(format!("_{out}"));
    }
    Some(out)
}

/// フォルダとブックマークグループの 1 階層分の名前を作る。前後の空白は取り除く（依頼 211・797）。
/// 「仕事/2026」が 2 階層にならないように、区切りの `/` と `\` は全角に置き換える。
pub fn leaf_name(name: &str) -> String {
    name.trim().replace('/', "／").replace('\\', "＼")
}

/// ノートのタイトルから求めたファイル名の本体を返す。タイトルが空の場合は `None` を返す。
pub fn wanted_stem(note: &Path) -> Option<String> {
    let n = crate::note::read(note, 60)?;
    title_name(&n.title)
}

/// 名前が同じかを判定する（大文字小文字は区別しない。Mac と Windows のファイルシステムが区別しないため）。
fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// `買い物.2` の形の場合に、番号を除いた名前と、番号を返す。
fn numbered(stem: &str) -> Option<(&str, u32)> {
    let (head, n) = stem.rsplit_once('.')?;
    let n: u32 = n.parse().ok()?;
    (n >= 2 && !head.is_empty()).then_some((head, n))
}

/// フォルダ `dir` で、`wanted` に付けるファイル名を返す。使われていなければ `wanted.md` とする。
/// 使われていれば、最も大きい番号に 1 を足した番号を付ける。途中の空いた番号は使わない。
fn free_name(dir: &Path, wanted: &str, me: &Path) -> String {
    let mut taken = false;
    let mut top = 1u32;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            if e.path() == me {
                continue;
            }
            let name = e.file_name().to_string_lossy().into_owned();
            let Some(stem) = name.strip_suffix(".md") else { continue };
            if same(stem, wanted) {
                taken = true;
            } else if let Some((head, n)) = numbered(stem) {
                if same(head, wanted) {
                    taken = true;
                    top = top.max(n);
                }
            }
        }
    }
    if !taken {
        format!("{wanted}.md")
    } else {
        format!("{wanted}.{}.md", top.max(1) + 1)
    }
}

/// ファイル名をタイトルに合わせて変更し、新しいパスと、本文を書き換えたかどうかを返す。
/// タイトルが空のノート、名前が既に一致するノート、同期の競合コピーは変更せず、`None` を返す。
pub fn settle(root: &Path, note: &Path) -> anyhow::Result<Option<(PathBuf, bool)>> {
    let name = note.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    if crate::cloud::shape(&name).is_some() {
        return Ok(None);
    }
    let Some(wanted) = wanted_stem(note) else { return Ok(None) };
    let stem = note.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    if same(&stem, &wanted) {
        return Ok(None);
    }
    if let Some((head, _)) = numbered(&stem) {
        if same(head, &wanted) {
            return Ok(None);
        }
    }
    let Some(dir) = note.parent() else { anyhow::bail!("パスがありません") };
    let to = dir.join(free_name(dir, &wanted, note));
    let rewrote = relocate(root, note, &to, true)?;
    Ok(Some((to, rewrote)))
}

/// ノートを `to` へ移動し、画像・本文のリンク・履歴・同期の記録も一緒に移す。本文を書き換えたかどうかを返す。
/// 同期先の改名を端末に反映する場合は、同じ改名を同期先へ送り返さないように `record_move` を偽にする。
pub fn relocate(root: &Path, from: &Path, to: &Path, record_move: bool) -> anyhow::Result<bool> {
    if to.exists() {
        anyhow::bail!("{} はもうあります", to.display());
    }
    if from.parent().is_none() {
        anyhow::bail!("パスがありません")
    }
    let Some(to_dir) = to.parent() else { anyhow::bail!("パスがありません") };
    std::fs::create_dir_all(to_dir)?;

    // 本文が参照している画像を移す。
    let fresh = bring_pictures(from, to)?;

    // ノートを移動する。
    std::fs::rename(from, to)?;
    // 書き換えた本文は、ノートを移動した後に保存する。
    // 先に保存すると、移動に失敗した場合に、元のノートが移動先の画像を参照したまま残る。
    let rewrote = match fresh {
        Some(t) => {
            std::fs::write(to, t)?;
            true
        }
        None => false,
    };
    carry(root, from, to, record_move);
    Ok(rewrote)
}

/// ノートの本文が参照している画像を、移動先の `attachments/` へ移す（依頼 576）。ノート自体は移動しない。
/// ほかのノートも参照している画像はコピーする。画像の名前が変わった場合だけ、書き換えた本文を返す。
pub(crate) fn bring_pictures(from: &Path, to: &Path) -> anyhow::Result<Option<String>> {
    let (Some(from_dir), Some(to_dir)) = (from.parent(), to.parent()) else {
        return Ok(None);
    };
    // 同じフォルダの中の改名では、`attachments/…` のリンクが変わらないため、画像を移動しない。
    if from_dir == to_dir {
        return Ok(None);
    }
    let Some((text, utf8)) = note_text(from) else { return Ok(None) };
    let att_from = from_dir.join("attachments");
    let mut mine: Vec<PathBuf> = crate::spare::points_at(&text, from_dir)
        .into_iter()
        .filter(|p| p.parent() == Some(att_from.as_path()) && p.is_file())
        .collect();
    mine.sort();
    mine.dedup();
    if mine.is_empty() {
        return Ok(None);
    }

    let shared = pointed_at_by_others(from_dir, from);
    let att_to = to_dir.join("attachments");
    let mut plan: Vec<(PathBuf, PathBuf, bool)> = Vec::new();
    let mut renamed: Vec<(String, String)> = Vec::new();
    let mut taken: Vec<String> = Vec::new();
    for p in &mine {
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let at = att_to.join(&name);
        // 移動先に同じ名前で同じ内容の画像がある場合は、移動先の画像を使う。
        if !taken.contains(&name) && same_file(p, &at) {
            continue;
        }
        let free = free_picture_name(&att_to, &name, &taken);
        taken.push(free.clone());
        if free != name {
            // UTF-8 でないノートは書き戻せないため、本文のリンクを修正できない。
            // 画像の名前だけを変えると、画像が表示されなくなるため、エラーにする。
            if !utf8 {
                anyhow::bail!("{} に同じ名前の画像があります: {}", att_to.display(), name);
            }
            renamed.push((name.clone(), free.clone()));
        }
        plan.push((p.clone(), att_to.join(&free), shared.iter().any(|s| s == p)));
    }
    if plan.is_empty() && renamed.is_empty() {
        return Ok(None);
    }
    std::fs::create_dir_all(&att_to)?;
    for (a, b, copy) in &plan {
        if *copy {
            std::fs::copy(a, b)?;
        } else {
            std::fs::rename(a, b)?;
        }
    }
    if renamed.is_empty() {
        return Ok(None);
    }
    // 名前が変わった画像のリンクを書き換える。
    // `%E6%AC%A1` のように符号化されたリンクは、文字列が一致しないため書き換わらない。
    let mut out = text.clone();
    for (a, b) in &renamed {
        out = out.replace(&format!("attachments/{a}"), &format!("attachments/{b}"));
    }
    Ok(if out != text { Some(out) } else { None })
}

/// 同じフォルダにあるほかのノートが参照している、画像のパスを返す。
fn pointed_at_by_others(dir: &Path, me: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let at = e.path();
        if at == me || !is_note(&at) {
            continue;
        }
        // Shift_JIS のノートも読み込む。
        // 読み飛ばすと、Shift_JIS のノートが参照している画像まで移動し、リンクが切れる。
        if let Some((text, _)) = note_text(&at) {
            out.extend(crate::spare::points_at(&text, dir));
        }
    }
    out
}

fn is_note(at: &Path) -> bool {
    at.is_file()
        && at
            .extension()
            .map(|e| {
                let e = e.to_string_lossy().to_lowercase();
                e == "md" || e == "markdown"
            })
            .unwrap_or(false)
}

/// ノートのテキストと、UTF-8 だったかを返す。
/// UTF-8 でないノートは、書き戻すと文字コードが変わるため、呼び出し側は書き戻さない。
fn note_text(at: &Path) -> Option<(String, bool)> {
    match std::fs::read_to_string(at) {
        Ok(t) => Some((t, true)),
        Err(_) => crate::text::read(at).ok().map(|f| (f.lines.join("\n"), false)),
    }
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::read(a), std::fs::read(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}

/// `名前.png` が使われていたら、`名前-2.png` のように番号を付けた名前を返す。
fn free_picture_name(dir: &Path, name: &str, taken: &[String]) -> String {
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{e}")),
        None => (name.to_string(), String::new()),
    };
    let mut n = 1;
    let mut try_name = name.to_string();
    while (dir.join(&try_name).exists() || taken.contains(&try_name)) && n < 1000 {
        n += 1;
        try_name = format!("{stem}-{n}{ext}");
    }
    try_name
}

/// 履歴のフォルダ・共有から戻す場所・同期の記録を、ノートの新しいパスに合わせて移す（依頼 496）。
/// 改名でもフォルダの移動でも、ノートを移動した後に呼び出す。
pub fn carry(root: &Path, from: &Path, to: &Path, record_move: bool) {
    // 履歴のディレクトリ（`.amber/history/<パス>/`）
    if let (Some(a), Some(b)) = (crate::history::shelf(root, from), crate::history::shelf(root, to)) {
        if a.is_dir() && !b.exists() {
            if let Some(p) = b.parent() {
                let _ = std::fs::create_dir_all(p);
            }
            let _ = std::fs::rename(&a, &b);
        }
    }
    // パスで記録しているもの
    if let (Some(fr), Some(tr)) = (rel_of(root, from), rel_of(root, to)) {
        crate::notebook::came_moved(root, &fr, &tr);
        crate::sync::moved(root, &fr, &tr, record_move);
    }
}

fn stem_of(p: &Path) -> String {
    p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

fn rel_of(root: &Path, p: &Path) -> Option<String> {
    let r = p.strip_prefix(root).ok()?;
    Some(r.to_string_lossy().replace('\\', "/"))
}

/// amber が付けた日時のファイル名のノートを、タイトルの名前に変更し、変更前と変更後のパスを返す。
/// 利用者が名前を付けたファイルは変更しない。
pub fn tidy_names(root: &Path) -> Vec<(PathBuf, PathBuf)> {
    let stop = std::sync::atomic::AtomicBool::new(false);
    // 走査ではファイル名だけを取得し、日時の名前のノートだけを読む。
    // 起動のたびにすべてのノートを読むと、起動が遅くなる。
    let walk = crate::survey::survey(
        root,
        crate::survey::Limits { depth: 6, rows: crate::survey::ALL, hidden: false, size_budget: 0 },
        &stop,
    );
    let mut out = Vec::new();
    for r in &walk.rows {
        if r.is_dir {
            continue;
        }
        let md = r.path.extension().and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"));
        if !md || r.path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("~$")) {
            continue;
        }
        if !crate::note::made_up_name(&stem_of(&r.path)) {
            continue;
        }
        // 読み込めないノートは、一覧にも表示されないため、改名しない。
        if crate::note::read(&r.path, 60).is_none() {
            continue;
        }
        if let Ok(Some((to, _))) = settle(root, &r.path) {
            out.push((r.path.clone(), to));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn 区切りの文字は全角にして1階層の名前にする() {
        assert_eq!(super::leaf_name(" 仕事/2026 "), "仕事／2026");
        assert_eq!(super::leaf_name("a\\b"), "a＼b");
    }

    use super::*;

    #[test]
    fn タイトルが_そのまま名前になる() {
        assert_eq!(title_name("買い物"), Some("買い物".into()));
        assert_eq!(title_name("  牛乳 と  パン \n"), Some("牛乳 と パン".into()));
        assert_eq!(title_name(""), None);
        assert_eq!(title_name("   "), None);
    }

    #[test]
    fn 使えない文字は_全角に置き換わる() {
        // 使えない文字は、削除せずに、読めるように全角に置き換える。
        assert_eq!(title_name("A/B:C*D?E\"F<G>H|I\\J"), Some("A／B：C＊D？E＂F＜G＞H｜I＼J".into()));
        assert_eq!(title_name(".隠れる"), Some("隠れる".into()));
        assert_eq!(title_name("末尾の点."), Some("末尾の点".into()));
        assert_eq!(title_name("con"), Some("_con".into()));
        let long: String = "あ".repeat(100);
        assert_eq!(title_name(&long).unwrap().chars().count(), 80);
    }

    fn root() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn タイトルを付けたノートは_その名前になる() {
        let d = root();
        let at = d.path().join("2026-09-06 19-18-30.md");
        std::fs::write(&at, "---\ntitle: 買い物\n---\n\n- 牛乳\n").unwrap();
        let (to, _) = settle(d.path(), &at).unwrap().unwrap();
        assert_eq!(to, d.path().join("買い物.md"));
        assert!(!at.exists() && to.exists());
        // 既に一致している場合は、何もしない。
        assert_eq!(settle(d.path(), &to).unwrap(), None);
    }

    #[test]
    fn 見出しや一行目からも_名前になる() {
        let d = root();
        let at = d.path().join("2026-09-06 19-18-30.md");
        std::fs::write(&at, "---\ncreated: 2026-09-06\n---\n\nめそぽたみあ\n").unwrap();
        let (to, _) = settle(d.path(), &at).unwrap().unwrap();
        assert_eq!(to, d.path().join("めそぽたみあ.md"));
        // タイトルが空の場合は、時刻の名前のままにする。
        let empty = d.path().join("2026-09-10 14-27-58.md");
        std::fs::write(&empty, "---\ncreated: 2026-09-10\n---\n\n").unwrap();
        assert_eq!(settle(d.path(), &empty).unwrap(), None);
    }

    #[test]
    fn 同じタイトルは_番号を加算する() {
        let d = root();
        std::fs::write(d.path().join("買い物.md"), "# 買い物\n").unwrap();
        let two = d.path().join("a.md");
        std::fs::write(&two, "# 買い物\n").unwrap();
        assert_eq!(settle(d.path(), &two).unwrap().unwrap().0, d.path().join("買い物.2.md"));
        let three = d.path().join("b.md");
        std::fs::write(&three, "# 買い物\n").unwrap();
        assert_eq!(settle(d.path(), &three).unwrap().unwrap().0, d.path().join("買い物.3.md"));
        // `買い物.2.md` を削除した後も、次の番号は 4 になる。
        std::fs::remove_file(d.path().join("買い物.2.md")).unwrap();
        let four = d.path().join("c.md");
        std::fs::write(&four, "# 買い物\n").unwrap();
        assert_eq!(settle(d.path(), &four).unwrap().unwrap().0, d.path().join("買い物.4.md"));
        // 番号付きで一致しているものは、番号を付け直さない。
        assert_eq!(settle(d.path(), &d.path().join("買い物.3.md")).unwrap(), None);
        // 大文字小文字だけが違うものも、同じ名前として扱う（Mac と Windows は区別しないため）。
        std::fs::write(d.path().join("Memo.md"), "# memo\n").unwrap();
        assert_eq!(settle(d.path(), &d.path().join("Memo.md")).unwrap(), None);
        let m = d.path().join("x.md");
        std::fs::write(&m, "# MEMO\n").unwrap();
        assert_eq!(settle(d.path(), &m).unwrap().unwrap().0, d.path().join("MEMO.2.md"));
    }

    #[test]
    fn 競合の控えは_改名しない() {
        let d = root();
        let at = d.path().join("買い物 (Taketan の競合コピー 2026-09-08).md");
        std::fs::write(&at, "# 買い物\n").unwrap();
        assert_eq!(settle(d.path(), &at).unwrap(), None);
    }

    /// 2 つのノートが参照している画像は、片方のノートを移動しても元の場所に残り、移動先にコピーされることを確認する。
    #[test]
    fn 二本が指している画像は_動かさずに写す() {
        let d = root();
        let r = d.path();
        std::fs::create_dir_all(r.join("attachments")).unwrap();
        std::fs::write(r.join("attachments/段取り-1.png"), [7u8]).unwrap();
        let mine = r.join("段取り.md");
        let other = r.join("会議.md");
        std::fs::write(&mine, "---\ntitle: 段取り\n---\n\n![](attachments/段取り-1.png)\n").unwrap();
        std::fs::write(&other, "---\ntitle: 会議\n---\n\n![](attachments/段取り-1.png)\n").unwrap();

        let to = crate::note::move_to(&mine, &r.join("仕事")).unwrap();

        assert_eq!(std::fs::read(r.join("仕事/attachments/段取り-1.png")).unwrap(), vec![7u8]);
        assert_eq!(
            std::fs::read(r.join("attachments/段取り-1.png")).unwrap(),
            vec![7u8],
            "残ったノートの画像まで連れ去っている",
        );
        // どちらのノートも、同じフォルダの `attachments/` を参照し、`..` を含むパスが無いことを確認する。
        for at in [&to, &other] {
            let text = std::fs::read_to_string(at).unwrap();
            assert!(!text.contains(".."), "`..` を含むパスが書き込まれた: {text}");
            let here = at.parent().unwrap();
            let seen = crate::spare::points_at(&text, here);
            assert!(seen.iter().any(|p| p.is_file()), "{at:?} から画像が見えない: {seen:?}");
        }
    }

    /// 1 つのノートだけが参照している画像は一緒に移し、どのノートも参照していない画像は移さないことを確認する。
    #[test]
    fn 一本しか指していない画像は_連れて行く() {
        let d = root();
        let r = d.path();
        std::fs::create_dir_all(r.join("attachments")).unwrap();
        std::fs::write(r.join("attachments/段取り-1.png"), [7u8]).unwrap();
        std::fs::write(r.join("attachments/誰も指さない.png"), [8u8]).unwrap();
        let mine = r.join("段取り.md");
        std::fs::write(&mine, "# 段取り\n![](attachments/段取り-1.png)\n").unwrap();

        crate::note::move_to(&mine, &r.join("仕事")).unwrap();

        assert!(r.join("仕事/attachments/段取り-1.png").is_file(), "画像が付いてこない");
        assert!(!r.join("attachments/段取り-1.png").exists(), "元の場所にも残っている");
        assert!(r.join("attachments/誰も指さない.png").is_file(), "指されていない画像まで連れ去った");
    }

    /// 名前の付け方では判定しないことを確認する。OneNote から取り込んだ `<ページ名>_001.png`
    /// のような画像も、本文が参照していれば一緒に移る。
    #[test]
    fn 名前の形が違う画像でも_本文が指していれば付いてくる() {
        let d = root();
        let r = d.path();
        std::fs::create_dir_all(r.join("attachments")).unwrap();
        std::fs::write(r.join("attachments/9月の定例_001.png"), [3u8]).unwrap();
        // amber が付ける日時の名前と同じく、空白を含む画像の名前も確認する。
        std::fs::write(r.join("attachments/2026-09-06 19-18-30-1.png"), [4u8]).unwrap();
        let mine = r.join("9月の定例.md");
        std::fs::write(
            &mine,
            "# 9月の定例\n![](attachments/9月の定例_001.png)\n![](attachments/2026-09-06 19-18-30-1.png)\n",
        ).unwrap();

        crate::note::move_to(&mine, &r.join("仕事")).unwrap();

        assert!(r.join("仕事/attachments/9月の定例_001.png").is_file(), "幹の形が違う画像が付いてこない");
        assert!(r.join("仕事/attachments/2026-09-06 19-18-30-1.png").is_file(), "空白入りの画像が付いてこない");
    }

    #[test]
    fn 画像とリンクと履歴と憶えが_付いてくる() {
        let d = root();
        let r = d.path();
        let at = r.join("2026-09-06 19-18-30.md");
        std::fs::create_dir_all(r.join("attachments")).unwrap();
        std::fs::write(r.join("attachments/2026-09-06 19-18-30-1.png"), [1u8]).unwrap();
        std::fs::write(&at, "# 旅\n![](attachments/2026-09-06 19-18-30-1.png)\n").unwrap();
        crate::history::keep(r, &at, "前の姿", 0, true, false).unwrap();
        crate::notebook::came_from(r, "2026-09-06 19-18-30.md", "くらし").unwrap();
        crate::sync::remember(r, "drive", &[crate::sync::Was {
            rel: "2026-09-06 19-18-30.md".into(), hash: "h".into(), id: "i".into(), tag: "t".into(),
        }], &[]).unwrap();

        let (to, rewrote) = settle(r, &at).unwrap().unwrap();
        assert_eq!(to, r.join("旅.md"));
        // 改名では、画像の名前も本文も変えない（依頼 576）。
        // 画像の名前を変えると、同じ画像を参照している別のノートで、画像が表示されなくなる。
        assert!(!rewrote, "改名で本文を書き直している");
        assert!(!r.join("attachments/旅-1.png").exists(), "画像まで改名している");
        assert!(r.join("attachments/2026-09-06 19-18-30-1.png").is_file(), "画像が消えた");
        assert_eq!(
            std::fs::read_to_string(&to).unwrap(),
            "# 旅\n![](attachments/2026-09-06 19-18-30-1.png)\n",
        );
        // 改名した後も、ノートから画像が表示されることを確認する（依頼 492）。
        let link = crate::spare::points_at(&std::fs::read_to_string(&to).unwrap(), r);
        assert!(link.iter().any(|p| p.is_file()), "ノートから画像が見えない: {link:?}");
        assert!(crate::history::shelf(r, &to).unwrap().is_dir(), "履歴のフォルダが付いてこない");
        assert_eq!(crate::notebook::read(r).came.get("旅.md").map(String::as_str), Some("くらし"));
        let was = crate::sync::recall(r, "drive");
        assert_eq!(was.len(), 1);
        assert_eq!(was[0].rel, "旅.md");
        assert_eq!(was[0].id, "i");
        assert_eq!(crate::sync::moves(r, "drive"), vec![("旅.md".to_string(), "2026-09-06 19-18-30.md".to_string())]);
    }

    #[test]
    fn フォルダへ移しても_同期の憶えと履歴が付いてくる() {
        let d = root();
        let r = d.path();
        let at = r.join("旅.md");
        std::fs::write(&at, "# 旅\n").unwrap();
        crate::history::keep(r, &at, "前の姿", 0, true, false).unwrap();
        crate::sync::remember(r, "drive", &[crate::sync::Was {
            rel: "旅.md".into(), hash: "h".into(), id: "i".into(), tag: "t".into(),
        }], &[]).unwrap();
        let to = crate::note::move_to(&at, &r.join("仕事")).unwrap();
        carry(r, &at, &to, true);
        assert_eq!(to, r.join("仕事/旅.md"));
        assert!(crate::history::shelf(r, &to).unwrap().is_dir(), "履歴のフォルダが付いてこない");
        let was = crate::sync::recall(r, "drive");
        assert_eq!(was[0].rel, "仕事/旅.md");
        assert_eq!(crate::sync::moves(r, "drive"), vec![("仕事/旅.md".to_string(), "旅.md".to_string())]);
    }

    #[test]
    fn 時刻の名前だけを_一度に揃える() {
        let d = root();
        let r = d.path();
        std::fs::write(r.join("2026-09-06 19-18-30.md"), "めそぽたみあ\n").unwrap();
        std::fs::write(r.join("2026-09-10 14-27-58.md"), "---\ncreated: 2026-09-10\n---\n\n").unwrap();
        // 人が名前を付けたファイルは、タイトルと違っていても変更しない。
        std::fs::write(r.join("memo.md"), "# 別のタイトル\n").unwrap();
        let done = tidy_names(r);
        assert_eq!(done.len(), 1);
        assert!(r.join("めそぽたみあ.md").exists());
        assert!(r.join("2026-09-10 14-27-58.md").exists(), "空のノートは時刻のまま");
        assert!(r.join("memo.md").exists());
    }
}
