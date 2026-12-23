//! どのノートからも参照されていない画像を探す。一覧を返すだけで、削除は呼び出し側が行う。
//! 読めないノートがある場合は `unsure` で返す。参照の有無を判断できないためである。詳しい説明: docs/source-notes.ja.md

use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// 使われていない画像 1 件。
#[derive(Debug, Clone)]
pub struct Spare {
    pub path: PathBuf,
    /// 保存ディレクトリからの相対パス（`attachments/段取り-123.png`）。
    pub rel: String,
    pub bytes: u64,
    /// 最後に更新された時刻（秒）。
    pub when: u64,
    /// 名前から推測した、元のノートの名前（分からない場合は空）。
    pub note: String,
}

/// 画像として扱う拡張子。表に無い拡張子のファイルは、使われていない画像として数えない。
const KINDS: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "heic", "bmp", "svg"];

pub fn is_picture(name: &str) -> bool {
    name.rsplit_once('.')
        .map(|(_, e)| KINDS.contains(&e.to_lowercase().as_str()))
        .unwrap_or(false)
}

/// ノートのテキストから、参照先（`](…)` と `src="…"`）をすべて取得する。
/// コードブロックの中も対象にする。判断に迷う画像を、削除の候補に入れないためである。
fn targets(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let b: Vec<char> = text.chars().collect();
    // 文字の番号からバイトの位置を求める表。先頭から毎回数え直さないために、先に作成する（依頼 678）。
    // 数え直すと、大きいノートで処理が数十秒かかり、保存も一覧も応答しなくなる。
    let at: Vec<usize> = text.char_indices().map(|(n, _)| n).collect();
    let mut i = 0;
    while i < b.len() {
        if b[i] == ']' && i + 1 < b.len() && b[i + 1] == '(' {
            let mut j = i + 2;
            let mut deep = 0;
            let mut got = String::new();
            while j < b.len() {
                match b[j] {
                    '(' => { deep += 1; got.push('('); }
                    ')' if deep == 0 => break,
                    ')' => { deep -= 1; got.push(')'); }
                    '\n' => break,
                    c => got.push(c),
                }
                j += 1;
            }
            out.push(got);
            i = j;
        } else if b[i] == 's' && text[at[i]..].starts_with("src=") {
            let rest = &text[at[i] + 4..];
            let quote = rest.chars().next();
            if let Some(q) = quote.filter(|c| *c == '"' || *c == '\'') {
                if let Some(end) = rest[1..].find(q) {
                    out.push(rest[1..1 + end].to_string());
                }
            }
        }
        i += 1;
    }
    out
}

/// ノートが参照しているファイルのパスを返す。
/// 使われていない画像の判定と、ノートの移動で共用する。参照の読み取り方が異なると、使う画像を失うためである。
pub(crate) fn points_at(text: &str, here: &Path) -> Vec<PathBuf> {
    targets(text).iter().filter_map(|t| resolve(here, t)).collect()
}

/// 参照先をファイルのパスに変換する。外部 URL の場合は None を返す。
fn resolve(from: &Path, target: &str) -> Option<PathBuf> {
    let t = without_title(target);
    if t.is_empty() { return None; }
    let low = t.to_lowercase();
    if low.starts_with("http://") || low.starts_with("https://")
        || low.starts_with("data:") || low.starts_with("mailto:")
        || t.starts_with('#')
    {
        return None;
    }
    let t = t.split('#').next().unwrap_or(t);
    let t = t.split('?').next().unwrap_or(t);
    let t = percent(t);
    if t.is_empty() { return None; }
    let at = if t.starts_with('/') { PathBuf::from(&t) } else { from.join(&t) };
    Some(tidy(&at))
}

/// `![](a.png "説明")` の説明を取り除く。取り除くのは、引用符で囲まれた説明だけである。
/// 最初の空白では切らない。amber が付ける画像の名前（`年-月-日 時-分-秒-1.png`）に、空白が入るためである。
fn without_title(target: &str) -> &str {
    let t = target.trim();
    if let Some(inner) = t.strip_prefix('<').and_then(|r| r.strip_suffix('>')) {
        return inner.trim();
    }
    for q in ['"', '\''] {
        let Some(head) = t.strip_suffix(q) else { continue };
        let Some(at) = head.rfind(q) else { continue };
        // 引用符の前が空白の場合だけ、引用符から後ろを説明とする。
        let before = &t[..at];
        if before.ends_with(char::is_whitespace) {
            return before.trim_end();
        }
    }
    t
}

/// `%E6%AC%A1` のような表記を、元の文字に戻す。文字として読めない場合は、元の文字列をそのまま返す。
fn percent(s: &str) -> String {
    if !s.contains('%') { return s.to_string(); }
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            // `%` の後ろが日本語でも panic しないように、文字の境界を確認して切り出す（依頼 678）。
            // panic すると、同じフォルダの移動と、同期の改名がすべて失敗する。
            if let Some(Ok(n)) = s.get(i + 1..i + 3).map(|h| u8::from_str_radix(h, 16)) {
                out.push(n);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

/// `a/./b` と `a/x/../b` を、ファイルにアクセスせずに正規化する。
/// `canonicalize` は、同期の途中などで存在しないファイルを渡すと失敗するためである。
fn tidy(at: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for part in at.components() {
        match part {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => { out.pop(); }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

/// 使われていない画像と、読めなかったノート。
pub struct Found {
    pub spare: Vec<Spare>,
    /// 読めなかったノートのパス（1 件でもある場合、`spare` の件数は実際より多い可能性がある）。
    pub unsure: Vec<String>,
}

/// 保存ディレクトリの下をすべて調べ、どのノートからも参照されていない画像を返す。
pub fn find(root: &Path, rows: &[crate::survey::Row]) -> Found {
    let mut used: HashSet<PathBuf> = HashSet::new();
    let mut unsure: Vec<String> = Vec::new();
    let mut dirs: HashSet<PathBuf> = HashSet::new();
    dirs.insert(root.to_path_buf());

    for r in rows {
        if r.is_dir {
            dirs.insert(r.path.clone());
            continue;
        }
        let name = r.path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let md = name.to_lowercase();
        if !(md.ends_with(".md") || md.ends_with(".markdown")) {
            continue;
        }
        let Some(here) = r.path.parent() else { continue };
        let text = match std::fs::read_to_string(&r.path) {
            Ok(t) => t,
            Err(_) => match crate::text::read(&r.path) {
                Ok(f) => f.lines.join("\n"),
                Err(_) => {
                    unsure.push(r.rel.clone());
                    continue;
                }
            },
        };
        for t in targets(&text) {
            if let Some(at) = resolve(here, &t) {
                used.insert(at);
            }
        }
    }

    let mut spare = Vec::new();
    for d in &dirs {
        let at = d.join("attachments");
        let Ok(rd) = std::fs::read_dir(&at) else { continue };
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || !is_picture(&name) {
                continue;
            }
            let path = tidy(&e.path());
            if used.contains(&path) {
                continue;
            }
            let meta = e.metadata().ok();
            let when = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            let note = name
                .rsplit_once('-')
                .map(|(head, _)| head.to_string())
                .unwrap_or_default();
            let rel = path
                .strip_prefix(root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_else(|_| name.clone());
            spare.push(Spare {
                path,
                rel,
                bytes: meta.as_ref().map(|m| m.len()).unwrap_or(0),
                when,
                note,
            });
        }
    }
    // 新しいものを上に並べる。削除してよいか迷うのは、たいてい最近の画像であるため。
    spare.sort_by(|a, b| b.when.cmp(&a.when).then(a.rel.cmp(&b.rel)));
    Found { spare, unsure }
}

#[cfg(test)]
mod title_tests {
    use super::*;

    /// 空白を含む名前の画像を、参照されている画像と判定することを確認する。
    /// amber が付ける画像の名前には、日付と時刻の間に空白が入るためである。
    #[test]
    fn 空白を含む名前の画像を_見失わない() {
        let here = Path::new("/notes");
        let got = resolve(here, "attachments/2026-09-06 19-18-30-1.png");
        assert_eq!(got, Some(PathBuf::from("/notes/attachments/2026-09-06 19-18-30-1.png")));
    }

    #[test]
    fn 引用符の説明は_落とす() {
        let here = Path::new("/notes");
        for t in ["a.png \"説明\"", "a.png '説明'", "<a.png>"] {
            assert_eq!(resolve(here, t), Some(PathBuf::from("/notes/a.png")), "{t}");
        }
        // 空白を含むパスと説明が、両方ある場合。
        assert_eq!(
            resolve(here, "b c.png \"説明\""),
            Some(PathBuf::from("/notes/b c.png")),
        );
        assert_eq!(resolve(here, "<b c.png>"), Some(PathBuf::from("/notes/b c.png")));
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    fn walk(root: &Path) -> Vec<crate::survey::Row> {
        let stop = std::sync::atomic::AtomicBool::new(false);
        let limits = crate::survey::Limits { depth: 6, rows: 500, hidden: false, ..Default::default() };
        crate::survey::survey(root, limits, &stop).rows
    }

    #[test]
    fn 誰も参照していない画像だけを拾う() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::create_dir_all(root.join("attachments")).unwrap();
        let put = |name: &str, body: &str| std::fs::write(root.join(name), body).unwrap();
        let pic = |name: &str| std::fs::write(root.join("attachments").join(name), [0u8; 8]).unwrap();

        pic("段取り-1.png");
        pic("段取り-2.png");
        pic("空 白-3.png");
        pic("よそ-4.png");
        pic("メモ.txt");           // 画像ではないため数えない
        pic("段取り-5.png");

        put("段取り.md", "# 段取り\n![](attachments/段取り-1.png)\n");
        // 表示画面が書き戻した形も取得することを確認する。
        put("写し.md", "<img src=\"attachments/段取り-2.png\">\n");
        // エスケープされた名前も取得することを確認する。
        put("空.md", "![](attachments/%E7%A9%BA%20%E7%99%BD-3.png)\n");
        // 外部の URL は数えないことを確認する。外部の URL によって `よそ-4.png` が使われていると判断されない。
        put("外.md", "![](https://example.com/よそ-4.png)\n");

        let got = super::find(root, &walk(root));
        let mut names: Vec<&str> = got.spare.iter().map(|s| s.rel.as_str()).collect();
        names.sort_unstable();
        assert_eq!(
            names,
            vec!["attachments/よそ-4.png", "attachments/段取り-5.png"],
            "指されている三枚は残り、指されていない二枚だけが出る",
        );
        assert!(got.unsure.is_empty());
        let one = got.spare.iter().find(|s| s.rel.ends_with("段取り-5.png")).unwrap();
        assert_eq!(one.note, "段取り", "もとのノートの名前が読める");
        assert_eq!(one.bytes, 8);
    }

    /// コードブロックの中に書かれたパスも、参照として扱い、削除の候補に入れないことを確認する。
    #[test]
    fn コードブロックの中に書かれたパスも_使われているとみなす() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::create_dir_all(root.join("attachments")).unwrap();
        std::fs::write(root.join("attachments").join("控え-1.png"), [0u8; 4]).unwrap();
        std::fs::write(
            root.join("書き方.md"),
            "# 書き方\n\n```\n![](attachments/控え-1.png)\n```\n",
        )
        .unwrap();

        let got = super::find(root, &walk(root));
        assert!(got.spare.is_empty(), "{:?}", got.spare.iter().map(|s| &s.rel).collect::<Vec<_>>());
    }
}

#[cfg(test)]
mod tests_675 {
    // 依頼 678: `%` の後ろが日本語でも panic しないこと・大きなノートで処理時間が二乗にならないことを確認する
    #[test]
    fn 百分率の後ろが日本語でも落ちない() {
        assert_eq!(super::percent("資料/売上100%増.xlsx"), "資料/売上100%増.xlsx");
        assert_eq!(super::percent("%E6%AC%A1.png"), "次.png");
    }

    #[test]
    fn 大きなノートのリンク拾いが速い() {
        let mut big = String::new();
        for i in 0..20_000 {
            big.push_str(&format!("this is some text {i} <img src=\"a{i}.png\"> [x](b{i}.md)\n"));
        }
        let t = std::time::Instant::now();
        let got = super::points_at(&big, std::path::Path::new("/n/x.md"));
        assert!(got.len() >= 40_000, "取得した画像の数: {}", got.len());
        assert!(t.elapsed().as_secs_f64() < 2.0, "遅すぎます: {:?}", t.elapsed());
    }
}
