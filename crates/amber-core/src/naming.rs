//! **ファイル名をタイトルに合わせる**（依頼 492・本人が決めた）。
//!
//! ファイル名は、amber の外から見える唯一の名前である。Finder、iPhone の
//! 「ファイル」、Drive の画面、家族が開いたとき、将来対応するクラウドのすべてで、ファイル名が表示される。
//! タイトルを amber の中だけで持っていると、外から見るたびに `2026-09-06 19-18-30.md` のような名前になるため。
//!
//! 決まり（本人の回答）:
//!
//! 1. 改名は**タイトルの欄からフォーカスが外れたとき**に行う（1 文字ごとには行わない）。
//! 2. 名前の元は**一覧に表示されているタイトル**（`title:` → 見出し → 1 行目）とする。見出しや
//!    1 行目でタイトルが決まるノートは、入力のたびには改名せず、**そのノートから移動した
//!    とき**に改名する。タイトルが空の場合は、作成した時刻の名前のままにする。
//! 3. ファイル名に使えない文字は**全角に置き換える**。先頭の `.` は取り除く。長いタイトルは 80 文字で切る。
//! 4. 同じタイトルには `買い物.2.md` `買い物.3.md` のように番号を付ける。番号は**増やすだけ**とする（空いた番号を使わない）。
//! 5. 改名と一緒に移すもの: 画像（`attachments/<名前>-…`）と本文のリンク・履歴のディレクトリ・
//!    共有から戻る場所の記録・同期の記録。
//! 6. 同期では「削除＋新規作成」ではなく**名前の変更**として転送する（`sync::moved`）。
//! 7. 既にある時刻の名前のノートは、1 回だけタイトルの名前にそろえる（`tidy_names`）。
//!
//! このモジュールは、**いつ**改名するかを決めない。それはデスクトップ版と iPhone 版が決める
//! （入力欄からフォーカスが外れたとき・ノートから移動したとき）。このモジュールが決めるのは、**どういう名前にするか**と、
//! 改名と一緒に移すものをすべて移すことである。

use std::path::{Path, PathBuf};

/// タイトルからファイル名の本体（拡張子なし）を作る。**使えない文字は全角に置き換える。**
///
/// `file_stem`（画像の名前に使う）は使えない文字を `-` に置き換えるが、この関数は読める
/// ように全角へ置き換える。たとえば「A/B」というタイトルのノートは `A／B.md` になる。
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

/// フォルダとブックマークグループの1階層分の名前を作る。**区切りの `/` と `\` は全角に置き換える**（依頼 211・797）。
///
/// 「仕事/2026」と入力すると階層ができる方法は、その書き方を知っている人しか使えないため。
/// 下の階層は、親のフォルダやグループを右クリックして作成する。前後の空白は取り除く。
pub fn leaf_name(name: &str) -> String {
    name.trim().replace('/', "／").replace('\\', "＼")
}

/// このノートの、タイトルから求めたファイル名の本体を返す。タイトルが空の場合は `None`（時刻の名前のまま）。
pub fn wanted_stem(note: &Path) -> Option<String> {
    let n = crate::note::read(note, 60)?;
    title_name(&n.title)
}

/// 名前が同じかを判定する（大文字小文字は区別しない。Mac と Windows のファイルシステムが区別しないため）。
fn same(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

/// `買い物.2` の形の場合は、その本体と番号を返す。
fn numbered(stem: &str) -> Option<(&str, u32)> {
    let (head, n) = stem.rsplit_once('.')?;
    let n: u32 = n.parse().ok()?;
    (n >= 2 && !head.is_empty()).then_some((head, n))
}

/// このフォルダで `wanted` に付ける名前を返す。空いていれば `wanted.md`、
/// 使われていれば**いちばん大きい番号＋1** とする（空いた番号は使わない。本人の決定）。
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

/// **タイトルに合わせて改名する。** 改名した場合は新しいパスを返し、改名が不要な場合は `None` を返す。
///
/// 改名しないもの: タイトルが空・既に一致している（`買い物.2` のように番号付きで
/// 一致しているものも含む）・同期サービスが作成した競合コピー（名前に印がある）。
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

/// ノート 1 つを `to` へ移動する。**一緒に移すものをすべて移す。**
///
/// 一緒に移すのは、画像・本文のリンク・履歴のディレクトリ・共有から戻る場所・同期の記録である。`record_move`
/// が真の場合は、同期の記録に「まだ同期先に反映していない改名」を残す（同期先の改名を
/// この端末に反映するときは残さない。同期先は既にその改名を持っているため）。
pub fn relocate(root: &Path, from: &Path, to: &Path, record_move: bool) -> anyhow::Result<bool> {
    if to.exists() {
        anyhow::bail!("{} はもうあります", to.display());
    }
    if from.parent().is_none() {
        anyhow::bail!("パスがありません")
    }
    let Some(to_dir) = to.parent() else { anyhow::bail!("パスがありません") };
    std::fs::create_dir_all(to_dir)?;

    // 画像と、本文のリンク
    let fresh = bring_pictures(from, to)?;

    // ノートそのもの
    std::fs::rename(from, to)?;
    // **本文の書き戻しは、移動したあとに新しい場所で行う。** 先に書き戻すと、移動に失敗した
    // ときに「元の場所にあるノートが、移動先の画像を参照している」状態が残るため。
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

/// ノートと一緒に移す画像を、移動先の `attachments/` へ移す。返すのは書き直した本文
/// （書き直す箇所が無い場合は `None`）。**ノートそのものは移動しない。**
/// 呼び出し側が最後に移動する（画像を移せない場合は、ノートも移動しないため）。
///
/// **名前の付け方では判定せず、本文が参照している画像を移す**（依頼 576）。
/// `attachments/<本体>-<時刻>` の付け方で判定すると、改名で本体が変わったときに
/// 画像を見失い、その付け方でない画像（OneNote から取り込んだ `<ページ名>_001.png` など）は
/// 移せないため。
///
/// ほかのノートも参照している画像は、移動せずにコピーする。移動すると、残ったほうのノートは
/// 1 文字も編集されていないのに画像を失うため。コピーすれば、両方のノートが自分と同じフォルダの
/// `attachments/` を参照したままで、`..` の付いたパスが 1 つも作られない。
/// そのため、ノートはいつでも自分と同じフォルダの `attachments/` だけで移動できる。
///
/// 探すのは移動元のフォルダの中だけでよい。`..` が無い以上、その画像を
/// 参照しうるノートは同じフォルダにしか無いため。
pub(crate) fn bring_pictures(from: &Path, to: &Path) -> anyhow::Result<Option<String>> {
    let (Some(from_dir), Some(to_dir)) = (from.parent(), to.parent()) else {
        return Ok(None);
    };
    // **同じフォルダでの改名では、画像を変更しない。** 画像は移動せず、本文の
    // `attachments/…` も変わらないため、ノートからは従来どおり表示される。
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
        // 移動先に既にある画像が**同じ内容**なら、それを使う（コピーも改名も不要）。
        if !taken.contains(&name) && same_file(p, &at) {
            continue;
        }
        let free = free_picture_name(&att_to, &name, &taken);
        taken.push(free.clone());
        if free != name {
            // 文字コードが UTF-8 でないノートは書き戻せない。リンクを修正できないまま
            // 画像の名前だけを変えると、通知せずに画像を見失うため、エラーにする。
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
    // `%E6%AC%A1` と書かれたリンクは修正できない（ここでは文字列のまま探すため）。名前が
    // 重複するのは、同じ名前で内容の異なる画像が移動先に既にある場合だけなので、対応して
    // いない。修正できなかったリンクは、移動前と同じ内容で残る。
    let mut out = text.clone();
    for (a, b) in &renamed {
        out = out.replace(&format!("attachments/{a}"), &format!("attachments/{b}"));
    }
    Ok(if out != text { Some(out) } else { None })
}

/// 同じフォルダの**ほかの**ノートが参照している画像のパスを返す。
fn pointed_at_by_others(dir: &Path, me: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let Ok(rd) = std::fs::read_dir(dir) else { return out };
    for e in rd.flatten() {
        let at = e.path();
        if at == me || !is_note(&at) {
            continue;
        }
        // Shift_JIS のノートも読み込む。読み込まずに飛ばすと、そのノートが参照していた画像を
        // 「どのノートも参照していない」と判断して移動してしまうため。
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

/// ノートのテキストと、**そのノートが UTF-8 だったか**を返す。偽の場合は書き戻さない。
/// 書き戻すと文字コードが変わり、依頼されていないのにファイルの内容が変わるため。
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

/// パスで記録しているもの（履歴のディレクトリ・共有から戻る場所・同期の記録）を、新しいパスへ移す。
/// **改名でもフォルダの移動でも、この関数を使う**（`move` の操作もここを通る・
/// 依頼 496）。ノートそのものを移動したあとに呼び出す。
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

/// 1 回だけ実行する: **時刻の名前のまま残っているノートを、タイトルの名前にそろえる**（決まり 7）。
///
/// 対象は amber が付けた時刻の名前（`2026-09-06 19-18-30.md`）だけである。人が
/// 名前を付けたファイルは、タイトルと違っていても、ここでは変更しない。開いて移動したときに
/// そろう。返すのは改名した (前, 後) のパスである。
pub fn tidy_names(root: &Path) -> Vec<(PathBuf, PathBuf)> {
    let stop = std::sync::atomic::AtomicBool::new(false);
    // **時刻の名前かどうかは、走査した結果の名前だけで判定できる。** 先頭の行を読み込むのは、時刻の名前のノートだけにする
    // （起動のたびにすべてのノートの先頭を読み込むと 212ms かかり、この方法では 30ms になるため）。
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
        // `list` が除外する「読み込めないノート」は、ここでも除外する。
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
        // 本人が決めた（決まり 3）。置き換えて消すのではなく、読めるように全角に置き換える。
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
        // **空いた番号は使わない**（本人の決定）。2 を削除しても、次は 4 になる。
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

    /// 2 つのノートが同じ画像を参照している状態から、片方を移動する。
    ///
    /// **画像を名前の本体で判定して移動すると、残ったほうのノートが壊れる。** `会議.md` は
    /// 1 文字も編集されていないのに画像を失い、利用者が気づくのは次に開いたときで、
    /// 原因を特定しにくいため、確認する。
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
        // どちらのノートも、**自分と同じフォルダの `attachments/`** を参照したままであることを確認する。`..` は 1 つも追加されない。
        for at in [&to, &other] {
            let text = std::fs::read_to_string(at).unwrap();
            assert!(!text.contains(".."), "`..` を含むパスが書き込まれた: {text}");
            let here = at.parent().unwrap();
            let seen = crate::spare::points_at(&text, here);
            assert!(seen.iter().any(|p| p.is_file()), "{at:?} から画像が見えない: {seen:?}");
        }
    }

    /// どのノートも参照していない画像は、一緒に移さないことを確認する。それは「使われていない画像」である。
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
        // **空白を含む名前も確認する。** amber 自身の初期設定の名前がこの形である。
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
        // **改名では、画像を変更しない**（依頼 576）。画像の名前をノートの名前に
        // 合わせる必要は無い。同じフォルダにあるため、本文の
        // `attachments/…` はそのままで、ノートからは従来どおり表示される。
        // 画像の名前をノートの名前に合わせると、**同じ画像を参照しているもう 1 つのノートを
        // 通知せずに壊す**ため（そのノートは 1 文字も編集されていないのに）。
        assert!(!rewrote, "改名で本文を書き直している");
        assert!(!r.join("attachments/旅-1.png").exists(), "画像まで改名している");
        assert!(r.join("attachments/2026-09-06 19-18-30-1.png").is_file(), "画像が消えた");
        assert_eq!(
            std::fs::read_to_string(&to).unwrap(),
            "# 旅\n![](attachments/2026-09-06 19-18-30-1.png)\n",
        );
        // 依頼 492 の「画像も一緒に移す」。**ノートから画像が表示され続ける**ことを確認する。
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
