//! ノートの読み取り・検索・作成・書き換えを行う。ノートは front matter を持つ普通の Markdown ファイルである。
//! 詳しい説明: docs/source-notes.ja.md

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// ノートの front matter と、本文の開始位置。
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Front {
    /// `key: value` の組。キーの順に並べて保持する。
    /// 同じファイルを 2 回読んだ際に、結果の順序が変わらないようにするため。
    pub fields: BTreeMap<String, String>,
    /// `tags:` をリストとして読んだもの。`[a, b]` と `- a` の 2 通りの書き方を読む。
    pub tags: Vec<String>,
    /// front matter のブロックが占めた行数。区切り行を含む。
    /// front matter が無い場合は `0` とする。front matter の無いノートが普通であり、エラーではないため。
    pub lines: usize,
}

impl Front {
    pub fn get(&self, key: &str) -> Option<&str> {
        self.fields.get(key).map(String::as_str)
    }
}

/// ファイルの先頭にあり、かつ閉じている front matter だけを読み取る。
/// 途中の `---` や閉じていない `---` は水平線のため、front matter として扱うと本文の冒頭が画面から消える。
pub fn front(lines: &[String]) -> Front {
    let mut out = Front::default();
    if lines.first().map(|l| l.trim_end()) != Some("---") {
        return out;
    }
    let Some(end) = lines.iter().skip(1).position(|l| {
        let t = l.trim_end();
        t == "---" || t == "..."
    }) else {
        return out;
    };
    let end = end + 1;
    out.lines = end + 1;
    let mut list_key: Option<String> = None;
    for raw in &lines[1..end] {
        let line = raw.trim_end();
        // `  - value` の行は、直前にリストを開始したキーの要素として読む。
        if let Some(item) = line.trim_start().strip_prefix("- ") {
            if let Some(k) = &list_key {
                if k == "tags" {
                    out.tags.push(unquote(item.trim()).to_string());
                }
            }
            continue;
        }
        let Some((k, v)) = line.split_once(':') else { continue };
        let key = k.trim().to_ascii_lowercase();
        let val = v.trim();
        if val.is_empty() {
            list_key = Some(key);
            continue;
        }
        list_key = None;
        if key == "tags" {
            out.tags = split_list(val);
            continue;
        }
        out.fields.insert(key, unquote(val).to_string());
    }
    out
}

/// `[a, b]` または `a, b` を要素に分ける。引用符を外し、空の要素は除く。
fn split_list(v: &str) -> Vec<String> {
    let inner = v.trim().trim_start_matches('[').trim_end_matches(']');
    inner
        .split(',')
        .map(|x| unquote(x.trim()).to_string())
        .filter(|x| !x.is_empty())
        .collect()
}

fn unquote(s: &str) -> &str {
    let s = s.trim();
    for q in ['"', '\''] {
        if s.len() >= 2 && s.starts_with(q) && s.ends_with(q) {
            return &s[1..s.len() - 1];
        }
    }
    s
}

/// 一覧に表示するのに必要な、ノート 1 件ぶんの情報。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    pub path: PathBuf,
    /// 一覧に表示するタイトル。`title`、最初の見出し、本文の 1 行目、ファイル名の順に、最初に見つかったものを使う。
    /// amber が自動で付けたファイル名しか無い場合は、空になる。
    pub title: String,
    /// 一覧の 2 行目に表示する、本文の先頭数行を 1 行にまとめたもの。
    /// 見出し・コードブロック・front matter は、ノートの構成を表す部分のため除く。
    pub excerpt: String,
    /// 検索だけに使うテキスト。見出しと表のセルの文字を持つ（依頼 606）。
    /// `excerpt` に含めると一覧の行が長くなるため、表示用と検索用を分ける。
    pub findable: String,
    pub tags: Vec<String>,
    /// 更新時刻。front matter に `updated` があればその値、無ければファイルの mtime を、
    /// epoch からの秒数で持つ。日付の書式化は画面の側で行う。
    pub updated: Option<u64>,
    /// 作成時刻。front matter の `created`、ファイルの作成時刻、`updated` の順に、最初に取得できた値を使う。
    /// 一覧を作成順と更新順のどちらでも並べられるように、`updated` とは別に持つ。
    pub created: Option<u64>,
    pub bytes: u64,
    /// お気に入りのフォルダ。`Some("")` はお気に入りの最上位、`Some("買い物/週次")` は中のフォルダを表す。
    /// 移動や同期をしてもお気に入りの場所が失われないように、ノートの front matter（`star:`）に書く。
    pub star: Option<String>,
}

/// ノートのファイルの先頭の行だけを読む。長いノートが増えても、一覧の表示を遅くしないためである（依頼 470）。
/// UTF-8 として読めないノートは、文字コードを判定する `text::read` で読み直す（依頼 429）。
pub fn head(path: &Path, head_lines: usize) -> Option<Vec<String>> {
    use std::io::BufRead;
    let want = head_lines.max(8);
    let lines: Vec<String> = match std::fs::File::open(path) {
        Ok(f) => {
            let mut out = Vec::with_capacity(want.min(64));
            let mut bad = false;
            for line in std::io::BufReader::new(f).lines().take(want) {
                match line {
                    Ok(l) => out.push(l),
                    Err(_) => { bad = true; break; }
                }
            }
            if bad {
                crate::text::read(path).ok()?.lines.into_iter().take(want).collect()
            } else {
                out
            }
        }
        Err(_) => crate::text::read(path).ok()?.lines.into_iter().take(want).collect(),
    };
    // 1 行目の BOM を取り除く。残すと 1 行目が `---` と一致せず、front matter が本文として扱われる。
    let mut lines = lines;
    if let Some(first) = lines.first_mut() {
        if let Some(cut) = first.strip_prefix('\u{feff}') {
            *first = cut.to_string();
        }
    }
    Some(lines)
}

pub fn read(path: &Path, head_lines: usize) -> Option<Note> {
    // ノートの先頭を読み、一覧に表示する情報を返す。
    // `head` が文字コードを判定するため、Shift_JIS のノートも一覧に表示される（依頼 429）。
    let lines = head(path, head_lines)?;
    from_head(path, &lines)
}

/// 読み取り済みの先頭の行から、一覧に表示する情報を作成する。
/// 月の表が同じファイルを 2 回読まずに済むように、`head` とは別の関数にする（依頼 470）。
pub fn from_head(path: &Path, lines: &[String]) -> Option<Note> {
    let lines = lines.to_vec();
    let meta = std::fs::metadata(path).ok();
    let f = front(&lines);
    let body = &lines[f.lines.min(lines.len())..];
    // タイトルは `title:`、最初の見出し、本文の 1 行目、ファイル名の順に探す。
    // 本文の 1 行目を使うのは、「牛乳」とだけ書いた短いメモにタイトルを付ける手間を省くためである。
    let from_line = f
        .get("title")
        .map(str::to_string)
        .filter(|t| !t.trim().is_empty())
        .is_none()
        && heading(body).is_none();
    let title = f
        .get("title")
        .map(str::to_string)
        .filter(|t| !t.trim().is_empty())
        .or_else(|| heading(body))
        .or_else(|| first_line(body))
        .or_else(|| {
            // amber が自動で付けた日時のファイル名は、タイトルにしない（依頼 174）。
            // 利用者が付けていない名前を、画面に表示しないためである。
            path.file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .filter(|s| !made_up_name(s))
        })
        .unwrap_or_default();
    let updated = f
        .get("updated")
        .and_then(date_secs)
        .or_else(|| {
            meta.as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
        });
    // 作成時刻を持たないファイルシステムでは、mtime を作成時刻として使う。
    // 日付がまったく無いノートは日付でまとめた一覧に表示されず、利用者には削除されたノートと区別できないため。
    let created = f.get("created").and_then(date_secs).or_else(|| {
        meta.as_ref()
            .and_then(|m| m.created().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .or(updated)
    });
    Some(Note {
        path: path.to_path_buf(),
        title,
        // 本文の 1 行目をタイトルにした場合は、2 行目に同じ文字列を表示しないように、次の行から要約を作成する。
        excerpt: if from_line { excerpt(&body[first_at(body)..]) } else { excerpt(body) },
        findable: findable(body),
        star: star(&f),
        tags: f.tags,
        updated,
        created,
        bytes: meta.map(|m| m.len()).unwrap_or(0),
    })
}

/// お気に入りの中で、ノートを置くフォルダを返す。お気に入りでない場合は `None` を返す。
/// `true`・`yes`・`1` はお気に入りの最上位、`false` はお気に入りではない印、ほかの値はフォルダの名前として読む。
fn star(f: &Front) -> Option<String> {
    let raw = f
        .fields
        .get("star")
        .or_else(|| f.fields.get("favorite"))
        .or_else(|| f.fields.get("pinned"))?;
    let v = raw.trim();
    match v.to_ascii_lowercase().as_str() {
        "true" | "yes" | "1" => Some(String::new()),
        "false" | "no" | "0" | "" => None,
        _ => Some(v.trim_matches(['"', '\'']).to_string()),
    }
}

/// 本文に見出しがある場合は、最初の `# 見出し` の文字を返す。
fn heading(body: &[String]) -> Option<String> {
    body.iter()
        .map(|l| l.trim())
        .find(|l| l.starts_with('#'))
        .map(|l| l.trim_start_matches('#').trim().to_string())
        .filter(|t| !t.is_empty())
}

/// 本文の 1 行目を、タイトルとして返す。front matter のタイトルも見出しも無いノートで使う。
/// 行頭の記号と、強調・コードの記号を外し、一覧の 1 行に収まるように 60 文字で切る。
fn first_line(body: &[String]) -> Option<String> {
    let mut fenced = false;
    for line in body {
        let t = line.trim();
        if t.starts_with("```") {
            fenced = !fenced;
            continue;
        }
        // コードブロックの中の行（`fn main() {` など）は、タイトルにしない。
        if fenced || t.is_empty() || crate::markdown::is_rule(t) {
            continue;
        }
        let bare = match crate::markdown::list_item(t) {
            Some((_, rest, _)) => match crate::markdown::task_item(&rest) {
                Some((_, r)) => r,
                None => rest,
            },
            None => t.strip_prefix('>').map(|r| r.trim_start().to_string())
                .unwrap_or_else(|| t.to_string()),
        };
        let flat: String = crate::markdown::inline(&bare).iter().map(|i| i.text()).collect();
        let flat = flat.trim();
        if flat.is_empty() {
            continue;
        }
        return Some(clip(flat, 60));
    }
    None
}

/// `first_line` がタイトルにした行の、次の行の位置を返す。
fn first_at(body: &[String]) -> usize {
    let mut fenced = false;
    for (n, line) in body.iter().enumerate() {
        let t = line.trim();
        if t.starts_with("```") {
            fenced = !fenced;
            continue;
        }
        if fenced || t.is_empty() || crate::markdown::is_rule(t) {
            continue;
        }
        return (n + 1).min(body.len());
    }
    body.len()
}

/// 長い文字列を `n` 文字で切り、末尾に `…` を付ける。バイト数で切ると、日本語の文字が途中で切れる。
fn clip(s: &str, n: usize) -> String {
    if s.chars().count() <= n {
        return s.to_string();
    }
    s.chars().take(n).collect::<String>() + "…"
}

/// 本文の先頭の数行を、1 行にまとめる。
fn excerpt(body: &[String]) -> String {
    let mut out = String::new();
    let mut fenced = false;
    for line in body {
        let t = line.trim();
        if t.starts_with("```") {
            fenced = !fenced;
            continue;
        }
        if fenced || t.is_empty() || t.starts_with('#') || t.starts_with("---") {
            continue;
        }
        // 表は文ではないため、除く。`| 名前 | 状態 |` をノートの内容を示す行に表示しても、
        // 表があることしか伝わらず、表があることはノートを開けば分かるため。
        if t.starts_with('|') {
            continue;
        }
        // 折りたたみの範囲を示す `<details>` と `</details>` は、文ではないため除く（依頼 619）。
        // 見出し（`<summary>`）の中身は、利用者が付けた名前のため残す。
        if crate::markdown::is_details_open(t) || t == "</details>" {
            continue;
        }
        let t = match t.strip_prefix("<summary>").and_then(|r| r.strip_suffix("</summary>")) {
            Some(inner) => inner,
            None => t,
        };
        // 画像の記法を除く。残すと、画像で始まるノートの 2 行目が画像のファイル名で埋まる。
        let t = strip_images(t);
        // 色の記法（`<span style="color:#D9822B">` など）を除く。
        // 残すと、2 行目が記法で埋まり、色を付けた語が検索で見つからなくなる。
        let t = plain(&t);
        // 書式の記号と、引用・箇条書きの記号を除く（依頼 174・230）。
        // 残すと、2 行目に `*` などの記号が並び、強調した語を検索できなくなる。
        let t = match crate::markdown::list_item(t.trim()) {
            Some((_, rest, _)) => match crate::markdown::task_item(&rest) {
                Some((_, r)) => r,
                None => rest,
            },
            None => t
                .trim()
                .strip_prefix('>')
                .map(|r| r.trim_start().to_string())
                .unwrap_or_else(|| t.trim().to_string()),
        };
        let t: String = crate::markdown::inline(&t).iter().map(|i| i.text()).collect();
        let t = t.trim();
        if t.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(t);
        if out.chars().count() >= 120 {
            break;
        }
    }
    out.chars().take(120).collect()
}

/// 見出しと表のセルの文字を集めて返す。検索だけに使う（依頼 606）。書式の記号と表の区切り行は除く。
/// コードブロックは集めない。`fn` や `const` で検索すると、コードを含むノートがすべて一致するためである。
fn findable(body: &[String]) -> String {
    let mut out = String::new();
    let mut fenced = false;
    let mut put = |t: &str| {
        let t: String = crate::markdown::inline(t).iter().map(|i| i.text()).collect();
        let t = t.trim();
        if t.is_empty() {
            return;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(t);
    };
    for line in body {
        let t = line.trim();
        if t.starts_with("```") {
            fenced = !fenced;
            continue;
        }
        if fenced {
            continue;
        }
        // 折りたたみの見出し（`<summary>`）は、本文の見出しと同じ役割のため、検索の対象にする（依頼 619）。
        if let Some(inner) = t.strip_prefix("<summary>").and_then(|r| r.strip_suffix("</summary>")) {
            put(inner.trim());
        } else if let Some(rest) = t.strip_prefix('#') {
            put(rest.trim_start_matches('#').trim());
        } else if t.starts_with('|') {
            // 区切り行（`| --- | :--: |`）は書式であり本文ではないため、除く。
            let cells: Vec<&str> = t.trim_matches('|').split('|').map(str::trim).collect();
            if cells.iter().all(|c| {
                !c.is_empty() && c.chars().all(|ch| ch == '-' || ch == ':' || ch == ' ')
            }) {
                continue;
            }
            for c in cells {
                put(c);
            }
        }
    }
    out
}

/// 行から画像の記法 `![alt](link)` を取り除き、代替テキストだけを残す。
/// `[テキスト](link)` のリンクは、利用者が書いた言葉のため変えない。
fn strip_images(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(at) = rest.find("![") {
        out.push_str(&rest[..at]);
        let after = &rest[at + 2..];
        // `![alt](link)` は、`[alt]` と `(link)` の両方が揃っている場合だけ画像として扱う。
        // 揃っていない場合は、感嘆符で始まるただのテキストのため。
        let Some(close) = after.find(']') else { break };
        let tail = &after[close + 1..];
        if !tail.starts_with('(') {
            out.push_str(&rest[at..at + 2]);
            rest = after;
            continue;
        }
        let Some(end) = tail.find(')') else { break };
        // 代替テキストは利用者が画像に付けた名前のため、抜粋に入れる。
        // ファイル名は入れない。
        out.push_str(&after[..close]);
        rest = &tail[end + 1..];
    }
    out.push_str(rest);
    out
}

/// `YYYY-MM-DD` または `YYYY-MM-DDTHH:MM:SS` の日付の部分を、epoch からの秒数に変換する。
/// 利用者が入力した日付にはタイムゾーンの情報が無いため、暦の日数だけで計算する。
fn date_secs(s: &str) -> Option<u64> {
    let d = s.trim();
    let d = d.split(['T', ' ']).next()?;
    let mut it = d.split('-');
    let y: i64 = it.next()?.parse().ok()?;
    let m: i64 = it.next()?.parse().ok()?;
    let day: i64 = it.next()?.parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&day) {
        return None;
    }
    // Howard Hinnant の days_from_civil。
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(days.checked_mul(86_400)?).ok()
}

/// Windows が予約しているデバイス名の一覧。拡張子を付けても、ファイル名として使えない。
/// 「CON」のような略語をタイトルにする場合があるため、ファイル名を作る際に照合する。
pub const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// タイトルを、Windows・macOS・iOS・Linux で使えるファイル名に変える。使えない文字だけを除き、日本語は残す。
/// 長さは 60 文字で切る。日本語 60 文字は 180 バイトであり、ファイル名の上限の 255 バイトに収まる。
pub fn file_stem(title: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in title.trim().chars() {
        let bad = matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
            || c.is_control();
        if bad {
            gap = true;
            continue;
        }
        // 受け付けない文字が続いた場合は `-` 1 つにまとめる。`-` は先頭には置かない。
        // たとえば `?? notes` は、`- notes` ではなく `notes` にするため。
        if gap && !out.is_empty() {
            out.push('-');
        }
        gap = false;
        if out.chars().count() >= 60 {
            break;
        }
        out.push(c);
    }
    let out = out.trim_matches([' ', '.', '\u{3000}']).to_string();
    if out.is_empty() {
        return String::new();
    }
    // Windows は `CON.md` も `con` も、予約名の CON として扱うため、拡張子を外し大文字にして比べる。
    let head = out.split('.').next().unwrap_or(&out).to_ascii_uppercase();
    if RESERVED.contains(&head.as_str()) {
        return format!("_{out}");
    }
    out
}

/// ノートを検索するための 1 行（タイトル・タグ・本文の冒頭・見出しと表の文字）を、小文字で返す。
/// タグには `#` を付けるため、`#仕事` ではタグだけ、`仕事` では本文も検索できる。
pub fn haystack(n: &Note) -> String {
    let mut s = String::with_capacity(n.title.len() + n.excerpt.len() + 16);
    s.push_str(&n.title);
    for t in &n.tags {
        s.push_str(" #");
        s.push_str(t);
    }
    s.push(' ');
    s.push_str(&n.excerpt);
    // 見出しと表のセルは、検索の対象にだけ入れる。一覧の 2 行目には表示しない（依頼 606）。
    if !n.findable.is_empty() {
        s.push(' ');
        s.push_str(&n.findable);
    }
    s.to_lowercase()
}

/// 走査で見つかったノートと、走査したフォルダの中での位置。
pub struct Found {
    /// 走査したフォルダからの相対パス。区切りは `/`。
    pub rel: String,
    pub note: Note,
}

/// `dir` の配下にある Markdown ノートの一覧と、走査の結果を返す。
/// デスクトップ版と iPhone 版で同じファイルをノートと判定するように、判定を core で行う。
pub fn list(
    dir: &std::path::Path,
    limits: crate::survey::Limits,
    stop: &std::sync::atomic::AtomicBool,
) -> (Vec<Found>, crate::survey::Survey) {
    let found = crate::survey::survey(dir, limits, stop);
    let mut out = Vec::new();
    for r in &found.rows {
        if r.is_dir {
            continue;
        }
        let md = r
            .path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
            .unwrap_or(false);
        if !md {
            continue;
        }
        if scratch(&r.path) {
            continue;
        }
        let Some(note) = remembered(r) else { continue };
        out.push(Found { rel: r.rel.clone(), note });
    }
    (out, found)
}

/// ノートの情報を返す。更新時刻と長さが前回と同じファイルは、読み直さずに前回の結果を使う（依頼 552・693）。
/// 更新から 2 秒以内のファイルは読み直す。時刻の精度が粗いと、直後の変更を検出できないためである。
fn remembered(r: &crate::survey::Row) -> Option<Note> {
    remembered_full(r).map(|(n, _)| n)
}

/// 同じ記憶から、月の表が必要とする予定（`remind_lines`）も返す。
/// 起動のたびに、一覧と月の表が同じファイルの先頭を 2 回読まないようにするため（依頼 693）。
pub(crate) fn remembered_full(r: &crate::survey::Row) -> Option<(Note, Remind)> {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    type Seen = Mutex<HashMap<PathBuf, (u64, u64, Note, Remind)>>;
    static SEEN: OnceLock<Seen> = OnceLock::new();
    const GRACE: u64 = 2_000_000_000;
    let when = r
        .modified
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as u64);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let store = SEEN.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some(w) = when {
        if now.saturating_sub(w) >= GRACE {
            if let Some((cw, cz, n, k)) = store.lock().ok().and_then(|m| m.get(&r.path).cloned()) {
                if cw == w && cz == r.size {
                    return Some((n, k));
                }
            }
        }
    }
    let lines = head(&r.path, 60)?;
    let note = from_head(&r.path, &lines)?;
    let plan = remind_lines(&lines);
    if let (Some(w), Ok(mut m)) = (when, store.lock()) {
        if m.len() > 50_000 {
            m.clear();
        }
        m.insert(r.path.clone(), (w, r.size, note.clone(), plan.clone()));
    }
    Some((note, plan))
}

/// ファイル名が `~$` で始まる、編集中の一時ファイルかどうかを判定する。
/// `.` で始まる一時ファイルは走査が除く。同期の競合で作られたコピーは、利用者の文章のため除かない。
fn scratch(path: &std::path::Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|n| n.starts_with("~$"))
}

/// `dir` の中に新しいノートを作成し、作成したファイルのパスを返す。
/// 共有フォルダで 2 人が同時に作成しても相手のノートを上書きしないように、使われていないファイル名を使う。
pub fn create(
    dir: &std::path::Path,
    title: &str,
    today: &str,
    now: &str,
) -> anyhow::Result<std::path::PathBuf> {
    let (name, body) = new_note(title, today, now);
    let at = fresh_file(dir, name.trim_end_matches(".md"))?;
    std::fs::write(&at, body.as_bytes())?;
    Ok(at)
}

/// ノートを複製し、作成したファイルのパスを返す。`into` を渡した場合は、`into` のフォルダに作成する（依頼 417）。
/// `created` は `today` にし、`updated` は削除する。画像はコピーせず、元のノートと同じファイルを参照する。
pub fn duplicate(
    at: &std::path::Path,
    into: Option<&std::path::Path>,
    today: &str,
) -> anyhow::Result<std::path::PathBuf> {
    let dir = into.unwrap_or_else(|| at.parent().unwrap_or(std::path::Path::new(".")));
    let file = crate::text::read(at)?;
    let text = file.lines.join("\n");
    let text = set_field(&text, "created", Some(today));
    let text = set_field(&text, "updated", None);
    let stem = at
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| today.to_string());
    let made = fresh_file(dir, &stem)?;
    std::fs::write(&made, text.as_bytes())?;
    Ok(made)
}

/// 空のファイルを作成し、使われていない名前を確保する。`名前.md` があれば `名前-2.md` のように番号を付ける。
/// 空きの確認と作成を `create_new` で同時に行い、既存のファイルを上書きしない。
fn fresh_file(dir: &std::path::Path, stem: &str) -> anyhow::Result<std::path::PathBuf> {
    std::fs::create_dir_all(dir)?;
    let mut at = dir.join(format!("{stem}.md"));
    let mut n = 2;
    loop {
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&at) {
            Ok(_) => return Ok(at),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && n <= 99 => {
                at = dir.join(format!("{stem}-{n}.md"));
                n += 1;
            }
            Err(e) => return Err(e.into()),
        }
    }
}

/// 画像をノートと同じフォルダの `attachments/` に保存し、本文に書く相対パスを返す。
/// `attachments/` は複数のノートが共用するため、ファイル名にノートの名前と時刻を入れて重複を避ける。
pub fn attach(note: &std::path::Path, bytes: &[u8], ext: &str) -> anyhow::Result<String> {
    if bytes.is_empty() {
        anyhow::bail!("画像が空です");
    }
    let Some(dir) = note.parent() else {
        anyhow::bail!("そのノートの保存場所が分かりません")
    };
    let ext = match ext.trim().trim_start_matches('.') {
        "" => "png".to_string(),
        e => e.to_ascii_lowercase(),
    };
    let at = dir.join("attachments");
    std::fs::create_dir_all(&at)?;
    let stem = note
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "note".into());
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let name = format!("{}-{stamp}.{ext}", file_stem(&stem));
    std::fs::write(at.join(&name), bytes)?;
    // Markdown のリンクに書く URL のため、Windows でも `/` で区切る。
    Ok(format!("attachments/{name}"))
}

/// ノートを画面に表示するときの単位（ブロック）。画面の側は、上から順に並べて表示する。
/// 引用の中のリストのような入れ子は扱わない。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Block {
    /// 見出し。`line` は front matter を含めたファイルの行番号（0 起点）である。
    /// 目次から見出しへ移動する際に使う。
    Heading { level: u8, text: String, line: usize },
    Paragraph(String),
    /// リストの項目 1 つ。`text` はインラインの記法を保持したまま渡し、画面の側が処理する。
    Bullet(String),
    /// `- [ ] 牛乳` のようなチェックボックスの項目。`line` はファイルの行番号（0 起点）である。
    /// チェックを切り替える際に、画面の側が対象の行を `set_check` に渡すために持つ。
    Check { done: bool, text: String, line: usize },
    Numbered { n: u32, text: String },
    Quote(String),
    /// コードブロック。中の空行も含めてそのまま持つ。`lang` は空の場合がある。
    Code { lang: String, text: String },
    /// 1 行に `![alt](link)` だけがある画像。文の中にある画像は、段落の文字に残す。
    Image { alt: String, link: String },
    /// 表。`align` はヘッダーの列ごとに 1 つ持つ。
    /// 行の列数はヘッダーと異なる場合がある。core は書かれたとおりの列を渡し、過不足は画面の側が処理する。
    Table {
        head: Vec<String>,
        align: Vec<crate::markdown::Align>,
        rows: Vec<Vec<String>>,
    },
    /// `> [!NOTE]` のような注記。種類は GitHub と同じ 5 種類である。
    /// 画面の側が入れ子を解釈せずに済むように、`body` は段落の一覧で持つ。
    Alert { kind: String, body: Vec<String> },
    Rule,
}

/// ノートの本文をブロックに分割する。front matter は本文ではないため読み飛ばす。
/// デスクトップ版と iPhone 版で「どの行が見出しか」などの判定を同じにするため、core で行う。
pub fn blocks(text: &str) -> Vec<Block> {
    let lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    let mut out = Vec::new();
    let mut para: Vec<String> = Vec::new();
    let mut i = front(&lines).lines;
    while i < lines.len() {
        let t = lines[i].trim();
        let found = if t.is_empty() {
            Some((None, i + 1))
        } else {
            BLOCK_READERS.iter().find_map(|f| f(&lines, i)).map(|(b, next)| (Some(b), next))
        };
        let Some((block, next)) = found else {
            para.push(t.to_string());
            i += 1;
            continue;
        };
        if !para.is_empty() {
            out.push(Block::Paragraph(para.join(" ")));
            para.clear();
        }
        out.extend(block);
        i = next;
    }
    if !para.is_empty() {
        out.push(Block::Paragraph(para.join(" ")));
    }
    out
}

/// blocks が行ごとに試す読み取り。順番は判定の優先順位である。
/// 一致した場合は、ブロックと次の行の番号を返す。どれにも一致しない行は段落になる。
type BlockReader = fn(&[String], usize) -> Option<(Block, usize)>;
const BLOCK_READERS: [BlockReader; 9] = [
    code_lines, rule_line, heading_line, image_line, table_lines,
    alert_lines, quote_line, bullet_line, numbered_line,
];

// コードブロックを読む。閉じるフェンスが無い場合は、ノートの終わりまでをコードブロックとする。
fn code_lines(lines: &[String], mut i: usize) -> Option<(Block, usize)> {
    let lang = lines[i].trim().strip_prefix("```")?.trim().to_string();
    let mut body = Vec::new();
    i += 1;
    while i < lines.len() && !lines[i].trim().starts_with("```") {
        body.push(lines[i].clone());
        i += 1;
    }
    // 閉じるフェンスを読み飛ばす（無い場合はノートの終わりを越える）
    Some((Block::Code { lang, text: body.join("\n") }, i + 1))
}

// 水平線を読む。front matter は `blocks` が読み飛ばしているため、`---` は水平線だけを表す。
fn rule_line(lines: &[String], i: usize) -> Option<(Block, usize)> {
    let t = lines[i].trim();
    (t == "---" || t == "***" || t == "___").then_some((Block::Rule, i + 1))
}

/// 見出しの行を読む。
fn heading_line(lines: &[String], i: usize) -> Option<(Block, usize)> {
    let rest = lines[i].trim().strip_prefix('#')?;
    let level = 1 + rest.chars().take_while(|c| *c == '#').count();
    let text = rest.trim_start_matches('#').trim();
    // 行頭の `#tag` はタグであり、見出しではない。`#` のあとに空白がある場合だけ見出しとする。
    // Markdown の決まりがそうであるため。
    if level <= 6 && (rest.starts_with(' ') || rest.trim_start_matches('#').starts_with(' ')) {
        return Some((Block::Heading { level: level as u8, text: text.to_string(), line: i }, i + 1));
    }
    None
}

/// 画像だけの行を読む。
fn image_line(lines: &[String], i: usize) -> Option<(Block, usize)> {
    lone_image(lines[i].trim()).map(|img| (img, i + 1))
}

// 表を読む。ヘッダーの行の次に区切り行がある場合だけ、表と判定する。
// 区切り行が無い場合は、`|` を含むただの文である。
fn table_lines(lines: &[String], mut i: usize) -> Option<(Block, usize)> {
    let t = lines[i].trim();
    if !(t.starts_with('|') && i + 1 < lines.len() && crate::markdown::is_table_separator(&lines[i + 1])) {
        return None;
    }
    let head = crate::markdown::split_cells(t);
    let align = crate::markdown::split_cells(&lines[i + 1])
        .iter()
        .map(|c| crate::markdown::cell_align(c))
        .collect();
    i += 2;
    let mut rows = Vec::new();
    while i < lines.len() && lines[i].trim_start().starts_with('|') {
        rows.push(crate::markdown::split_cells(lines[i].trim()));
        i += 1;
    }
    Some((Block::Table { head, align, rows }, i))
}

// `> [!NOTE]` のような注記と、続く引用の行を読む。
fn alert_lines(lines: &[String], mut i: usize) -> Option<(Block, usize)> {
    let kind = crate::markdown::alert_kind(lines[i].trim())?;
    i += 1;
    let mut body = Vec::new();
    let mut piece: Vec<String> = Vec::new();
    while i < lines.len() {
        let q = lines[i].trim();
        let Some(rest) = q.strip_prefix('>') else { break };
        let rest = rest.trim();
        if rest.is_empty() {
            if !piece.is_empty() {
                body.push(piece.join(" "));
                piece.clear();
            }
        } else {
            piece.push(rest.to_string());
        }
        i += 1;
    }
    if !piece.is_empty() {
        body.push(piece.join(" "));
    }
    Some((Block::Alert { kind, body }, i))
}

/// 引用の行を読む。
fn quote_line(lines: &[String], i: usize) -> Option<(Block, usize)> {
    let t = lines[i].trim();
    let rest = t.strip_prefix("> ").or_else(|| t.strip_prefix('>'))?;
    Some((Block::Quote(rest.trim().to_string()), i + 1))
}

/// 箇条書きとチェックボックスの行を読む。
fn bullet_line(lines: &[String], i: usize) -> Option<(Block, usize)> {
    let t = lines[i].trim();
    let rest = t.strip_prefix("- ").or_else(|| t.strip_prefix("* "))?;
    // チェックボックスを箇条書きより先に判定する。`- [ ] x` は両方に当てはまり、
    // チェックボックスとして扱うほうが、利用者がチェックを切り替えられて便利なため。
    let block = match ticked(rest) {
        Some(done) => Block::Check { done, text: rest[3..].trim().to_string(), line: i },
        None => Block::Bullet(rest.trim().to_string()),
    };
    Some((block, i + 1))
}

/// 番号付きの行を読む。
fn numbered_line(lines: &[String], i: usize) -> Option<(Block, usize)> {
    let (num, rest) = lines[i].trim().split_once(". ")?;
    let n = num.parse::<u32>().ok()?;
    Some((Block::Numbered { n, text: rest.trim().to_string() }, i + 1))
}

/// 行の一部分の文字と、文字の色。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Span {
    pub text: String,
    /// 小文字の `#rrggbb`。画面の既定の色の場合は `None`。
    pub color: Option<String>,
}

/// 行を、色付きの部分と色無しの部分に分ける。読む記法は `<span style="color:#rrggbb">…</span>` だけである。
/// 形が異なる `<span>` は、入力されたとおりに残す。
pub fn spans(line: &str) -> Vec<Span> {
    let mut out: Vec<Span> = Vec::new();
    let mut rest = line;

    while let Some(at) = rest.find("<span") {
        let (before, from) = rest.split_at(at);
        let Some(gt) = from.find('>') else { break };
        let open = &from[..=gt];
        let Some(color) = color_of(open) else {
            // amber が書いた色の span ではないため、タグをテキストとして残して先へ進む。
            // そうしないと、`<span class=…>` の後ろにある行の残りが失われるため。
            push(&mut out, &rest[..at + gt + 1], None);
            rest = &from[gt + 1..];
            continue;
        };
        let after = &from[gt + 1..];
        let Some(end) = after.find("</span>") else { break };
        push(&mut out, before, None);
        push(&mut out, &after[..end], Some(color));
        rest = &after[end + "</span>".len()..];
    }
    push(&mut out, rest, None);
    out
}

/// `s` の先頭にある色の span について、テキスト・色・長さを返す。長さはバイト数ではなく文字数である。
/// 呼び出し側は行を 1 文字ずつ読むため、バイト数を返すと後ろの文字まで読み飛ばす。
pub fn first_color(s: &str) -> Option<(String, String, usize)> {
    if !s.starts_with("<span") {
        return None;
    }
    let gt = s.find('>')?;
    let color = color_of(&s[..=gt])?;
    let after = &s[gt + 1..];
    let end = after.find("</span>")?;
    let bytes = gt + 1 + end + "</span>".len();
    Some((after[..end].to_string(), color, s[..bytes].chars().count()))
}

fn push(out: &mut Vec<Span>, text: &str, color: Option<String>) {
    if text.is_empty() {
        return;
    }
    // 同じ色の部分が隣り合っている場合は 1 つにまとめる。
    // 画面の側が、行がどこで分割されたかを考慮せずに済むようにするため。
    if let Some(last) = out.last_mut() {
        if last.color == color {
            last.text.push_str(text);
            return;
        }
    }
    out.push(Span { text: text.to_string(), color });
}

/// `<span style="color:#0e93a8">` から `#rrggbb` を取り出す。取り出せない場合は `None` を返す。
/// `red` のような色の名前は、表示する環境によって色が異なるため受け付けない。
fn color_of(open: &str) -> Option<String> {
    let lower = open.to_ascii_lowercase();
    let at = lower.find("color:")?;
    let rest = lower[at + "color:".len()..].trim_start();
    let hex = rest.strip_prefix('#')?;
    let digits: String = hex.chars().take(6).collect();
    if digits.len() == 6 && digits.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(format!("#{digits}"))
    } else {
        None
    }
}

/// 検索ボックスに入力した語のうちの 1 語。`field` は `any`・`title`・`tag`・`book` のどれかである。
/// 一覧は本文の先頭の 120 文字だけを持つため、`body` は無い。本文の全体は `find` が検索する。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Term {
    pub field: String,
    pub word: String,
    /// 語の先頭に `-` を付けた条件かどうか。真の場合は、一致したノートを除く。
    pub not: bool,
}

/// 入力を空白で語に分ける。二重引用符の中の空白では分けない。
/// `title:"週次 報告"` を 1 語として扱うため。
fn shatter(query: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    for c in query.chars() {
        match c {
            '"' | '”' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

pub fn terms(query: &str) -> Vec<Vec<Term>> {
    let mut out: Vec<Vec<Term>> = Vec::new();
    let mut group: Vec<Term> = Vec::new();
    for word in shatter(query) {
        if matches!(word.as_str(), "OR" | "or" | "|" | "｜") {
            // 先頭にある単独の `OR` や、2 つ続いた `OR` は、利用者がまだ入力している途中とみなす。
            // すべてに一致する空のグループとして扱うと、入力の途中で一覧の全件が表示されるため。
            if !group.is_empty() {
                out.push(std::mem::take(&mut group));
            }
            continue;
        }
        let (not, rest) = match word.strip_prefix('-') {
            // `-` だけの場合は、まだ入力の途中とみなし、除外の条件にしない。
            Some(r) if !r.is_empty() => (true, r.to_string()),
            _ => (false, word),
        };
        // `tag:定型` のような絞り込みを読む。知らない接頭辞は、語の全体を文字列として扱う。
        // `http://…` や「10:30」を入力した場合にも、入力したとおりに検索するためである。
        let (field, w) = match rest.split_once(':') {
            Some((f, v))
                if !v.is_empty()
                    && matches!(
                        f,
                        "title" | "tag" | "book" | "タイトル" | "題" | "タグ" | "フォルダ"
                    ) =>
            {
                let f = match f {
                    // 画面の表記に合わせて、日本語の項目名でも入力できるようにする。
                    "タイトル" | "題" => "title",
                    "タグ" => "tag",
                    "フォルダ" => "book",
                    other => other,
                };
                (f.to_string(), v.to_string())
            }
            _ => ("any".to_string(), rest),
        };
        if w.is_empty() {
            continue;
        }
        group.push(Term { field, word: w.to_lowercase(), not });
    }
    if !group.is_empty() {
        out.push(group);
    }
    out
}

/// `hay` がクエリに一致するか。空のクエリはすべてに一致する。
pub fn hits(hay: &str, query: &str) -> bool {
    let groups = terms(query);
    if groups.is_empty() {
        return true;
    }
    let hay = hay.to_lowercase();
    // 検索対象が 1 つの文字列のため、`title:` などを付けた語も文字列の全体から探す。
    // 項目ごとに分けて探す処理は、タイトルとタグを別々に持つ一覧の側が行う（`Term::field`）。
    groups
        .iter()
        .any(|g| g.iter().all(|t| hay.contains(&t.word) != t.not))
}

/// 色の記法を取り除いた文字列を返す。
///
/// 表示ではなく文字だけが必要な場所で使う。使う場所は、一覧の 2 行目と検索の照合対象である。
pub fn plain(line: &str) -> String {
    spans(line)
        .into_iter()
        .map(|s| {
            // 色の内側に書式の記号がある場合は、書式の記号も取り除く（依頼 633）。
            // 残すと、抜粋に `**` が表示され、検索にも一致する。
            if s.text.contains('*') || s.text.contains('~') || s.text.contains('`') {
                let inner: String = spans(&s.text).into_iter().map(|x| x.text).collect();
                if inner != s.text {
                    return inner;
                }
            }
            s.text
        })
        .collect()
}

/// テキストを色の span で囲む。形式は、amber が読む形式（[`spans`]）と同じにする。
pub fn paint(text: &str, color: &str) -> String {
    format!("<span style=\"color:{color}\">{text}</span>")
}

/// 箇条書きの本文が `[ ] x` または `[x] x` で始まるかを判定し、チェックの状態を返す。
///
/// `[X]` も受け付ける。ほかのアプリで書いたノートも、同じように扱うため。
fn ticked(rest: &str) -> Option<bool> {
    let b = rest.as_bytes();
    if b.len() < 3 || b[0] != b'[' || b[2] != b']' {
        return None;
    }
    match b[1] {
        b' ' => Some(false),
        b'x' | b'X' => Some(true),
        _ => None,
    }
}

/// 指定した行のチェックボックスを切り替え、ノートの全体を返す。チェックボックスでない行の場合は、何も変えない。
/// 表示後にノートが変わっても別の項目を切り替えないように、何番目かではなく行番号で指定する。
pub fn set_check(text: &str, line: usize, done: bool) -> String {
    let mut lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    let Some(row) = lines.get_mut(line) else { return text.to_string() };
    let indent: String = row.chars().take_while(|c| c.is_whitespace()).collect();
    let t = row.trim_start();
    let Some(rest) = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")) else {
        return text.to_string();
    };
    if ticked(rest).is_none() {
        return text.to_string();
    }
    let lead = &t[..t.len() - rest.len()];
    *row = format!("{indent}{lead}[{}]{}", if done { "x" } else { " " }, &rest[3..]);
    let mut out = lines.join("\n");
    if text.ends_with('\n') {
        out.push('\n');
    }
    out
}

/// 行に `![alt](link)` だけがある場合に、画像のブロックを返す。
/// デスクトップ版と iPhone 版の判定を同じにするため、`markdown::to_html` も `lone_image` を呼ぶ。
pub(crate) fn lone_image(t: &str) -> Option<Block> {
    let rest = t.strip_prefix("![")?;
    let close = rest.find(']')?;
    let tail = &rest[close + 1..];
    let inner = tail.strip_prefix('(')?;
    let end = inner.find(')')?;
    if !inner[end + 1..].trim().is_empty() {
        return None;
    }
    Some(Block::Image {
        alt: rest[..close].to_string(),
        link: inner[..end].trim().to_string(),
    })
}

/// front matter の項目を 1 つ設定し、ノートの全体を返す。`value` が `None` の場合は、項目の行を削除する。
/// 呼び出し側が本文と同じ手順で保存し、競合を確認できるように、ファイルには書き込まない。
pub fn set_field(text: &str, key: &str, value: Option<&str>) -> String {
    let lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    let end = text.ends_with('\n');
    let f = front(&lines);
    let key_l = key.to_ascii_lowercase();
    let line = value.map(|v| format!("{key}: {v}"));

    let mut out: Vec<String> = Vec::with_capacity(lines.len() + 4);
    if f.lines == 0 {
        let Some(line) = line else { return text.to_string() };
        out.push("---".into());
        out.push(line);
        out.push("---".into());
        out.extend(lines);
    } else {
        let mut wrote = false;
        out.push(lines[0].clone());
        for raw in &lines[1..f.lines - 1] {
            let t = raw.trim_start();
            let k = t.split_once(':').map(|(k, _)| k.trim().to_ascii_lowercase());
            if k.as_deref() == Some(key_l.as_str()) {
                if let Some(line) = &line {
                    if !wrote {
                        out.push(line.clone());
                        wrote = true;
                    }
                }
                continue;
            }
            out.push(raw.clone());
        }
        if let Some(line) = line {
            if !wrote {
                out.push(line);
            }
        }
        out.push(lines[f.lines - 1].clone());
        out.extend(lines[f.lines..].iter().cloned());
    }
    let mut s = out.join("\n");
    if end {
        s.push('\n');
    }
    s
}

/// ノートのタグを入れ替え、ノートの全体を返す。front matter が無い場合は作成する。
/// `tags:` が無い場合は、利用者が決めた項目の順番を変えないように、front matter の末尾に追加する。
pub fn set_tags(text: &str, tags: &[String]) -> String {
    let lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    let end = text.ends_with('\n');
    let f = front(&lines);
    let line = format!(
        "tags: [{}]",
        tags.iter()
            .map(|t| t.trim())
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join(", ")
    );

    let mut out: Vec<String> = Vec::with_capacity(lines.len() + 4);
    if f.lines == 0 {
        // front matter がまったく無い場合は、先頭に `tags:` だけの front matter を置く。
        out.push("---".into());
        out.push(line);
        out.push("---".into());
        out.extend(lines);
    } else {
        // `f.lines` は区切り行も数えるため、中身は 1..f.lines-1 の範囲である。
        let mut wrote = false;
        out.push(lines[0].clone());
        let mut list = false;
        for raw in &lines[1..f.lines - 1] {
            let t = raw.trim_start();
            // リスト形式の `tags:` に続く `- item` の行も取り除く。
            if list && t.starts_with("- ") {
                continue;
            }
            list = false;
            let key = t.split_once(':').map(|(k, _)| k.trim().to_ascii_lowercase());
            if key.as_deref() == Some("tags") {
                if !wrote {
                    out.push(line.clone());
                    wrote = true;
                }
                list = t.split_once(':').map(|(_, v)| v.trim().is_empty()).unwrap_or(false);
                continue;
            }
            out.push(raw.clone());
        }
        if !wrote {
            out.push(line);
        }
        out.push(lines[f.lines - 1].clone());
        out.extend(lines[f.lines..].iter().cloned());
    }
    let mut s = out.join("\n");
    if end {
        s.push('\n');
    }
    s
}

/// ノートを、本文が参照している画像と一緒に別のフォルダへ移動する。同じ名前のファイルがある場合は中止する。
/// 別のノートも参照している画像は、移動せずにコピーする。
pub fn move_to(note: &std::path::Path, dir: &std::path::Path) -> anyhow::Result<std::path::PathBuf> {
    let Some(name) = note.file_name() else {
        anyhow::bail!("移せません: {}", note.display())
    };
    let Some(from) = note.parent() else {
        anyhow::bail!("移せません: {}", note.display())
    };
    if from == dir {
        return Ok(note.to_path_buf());
    }
    std::fs::create_dir_all(dir)?;
    let to = dir.join(name);
    if to.exists() {
        anyhow::bail!("{} には同じ名前があります", dir.display());
    }

    // 画像を先に移動し、ノートは最後に移動する。
    // 画像の移動に失敗した場合に、ノートを元の場所に残して中止するためである。
    let fresh = crate::naming::bring_pictures(note, &to)?;
    std::fs::rename(note, &to)?;
    if let Some(t) = fresh {
        std::fs::write(&to, t)?;
    }
    Ok(to)
}

/// 今日の日付を、端末のローカル時刻で返す。
/// UTC を使うと、日本で朝 9 時より前に作成したノートが前日の日付になる。
pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

/// 端末の時計が示す現在時刻を返す。
pub fn now_local() -> chrono::NaiveDateTime {
    chrono::Local::now().naive_local()
}

/// 秒までの現在時刻を返す。タイトルの無いノートのファイル名に使う。
/// 同じ日に作成した複数のノートを、名前で区別できるようにするためである。
pub fn now_stamp() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

/// ファイル名が、amber が自動で付けた作成日時の形（`YYYY-MM-DD HH-MM-SS`）かどうかを判定する。
/// 日時の名前をタイトルとして表示せず、利用者が付けた名前だけを表示するために使う（依頼 174）。
pub fn made_up_name(stem: &str) -> bool {
    let b = stem.as_bytes();
    b.len() == 19
        && b[4] == b'-'
        && b[7] == b'-'
        && b[10] == b' '
        && b[13] == b'-'
        && b[16] == b'-'
        && b.iter().enumerate().all(|(i, c)| {
            matches!(i, 4 | 7 | 10 | 13 | 16) || c.is_ascii_digit()
        })
}

/// 新しいノートのファイル名と、最初の中身を返す。日付は引数で受け取り、ファイルには書き込まない。
/// 改名したときに古いタイトルが残らないように、本文に `# タイトル` の見出しは書かない。
pub fn new_note(title: &str, today: &str, now: &str) -> (String, String) {
    let title = title.trim();
    // タイトルの無いノートのファイル名には、作成した日時を使う。
    // 日付だけにすると、同じ日に作成したノートを名前で区別できない。
    let shown = if title.is_empty() { now } else { title };
    let stem = match file_stem(shown) {
        s if s.is_empty() => today.to_string(),
        s => s,
    };
    // タイトルが入力されていない場合は、`title:` を書かない。本文の 1 行目がタイトルとして表示される。
    // 作成日時を `title:` に書くと、利用者が本文を書いた後もタイトルが日時のまま残る。
    let body = if title.is_empty() {
        format!("---\ncreated: {today}\n---\n\n")
    } else {
        format!("---\ntitle: {shown}\ncreated: {today}\n---\n\n")
    };
    (format!("{stem}.md"), body)
}

#[cfg(test)]
mod tests {
    /// 依頼 747。期日の来た繰り返しを、保存ディレクトリのすべてのノートについて 1 回で複製する。
    /// 2 回目は何も作成しない（`last:` が進むため）。
    #[test]
    fn 期日の来た繰り返しは_一度だけ複製される() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("毎日.md"),
            "---\ntitle: 毎日\nrepeat: daily 09:00\nlast: 2026-12-01\n---\n# 毎日\n").unwrap();
        std::fs::write(root.join("ただの.md"), "# ただの\n").unwrap();
        let rows = || {
            let stop = std::sync::atomic::AtomicBool::new(false);
            let limits = crate::survey::Limits { depth: 4, rows: 200, hidden: false, ..Default::default() };
            crate::survey::survey(root, limits, &stop).rows
        };
        let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 4).unwrap();
        let made = super::catch_up_all(&rows(), today).unwrap();
        let mut names: Vec<String> = made.iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
        names.sort();
        assert_eq!(names, vec!["毎日 2026-12-02.md", "毎日 2026-12-03.md", "毎日 2026-12-04.md"]);
        let text = std::fs::read_to_string(root.join("毎日.md")).unwrap();
        assert!(text.contains("last: 2026-12-04"), "last が進んでいません: {text}");
        // 記憶を使う待ち時間（書き込みから 2 秒以内は再び読む）を過ぎてから、もう一度実行する。
        std::thread::sleep(std::time::Duration::from_millis(2100));
        assert!(super::catch_up_all(&rows(), today).unwrap().is_empty(), "二度目に作りました");
    }

    #[test]
    fn utf8_でないノートも一覧に出る() {
        let dir = tempfile::tempdir().unwrap();
        // 古い日本語の形式（Shift_JIS・CRLF）。Windows のメモ帳が保存する形式である。
        let body = "---\r\ntitle: 日本語\r\ntags: [仕事]\r\n---\r\n\r\n# 日本語\r\n\r\n本文です。\r\n";
        let (bytes, _, bad) = encoding_rs::SHIFT_JIS.encode(body);
        assert!(!bad, "試しの文字が Shift_JIS で書けません");
        std::fs::write(dir.path().join("日本語.md"), &bytes[..]).unwrap();

        // BOM 付きの形式。古いメモ帳と Excel が保存する形式である。
        let mut bom = vec![0xEF, 0xBB, 0xBF];
        bom.extend_from_slice("---\ntitle: 前書き\n---\n\n本文。\n".as_bytes());
        std::fs::write(dir.path().join("BOM.md"), bom).unwrap();

        let one = |name: &str| super::read(&dir.path().join(name), 40).expect(name);

        // Shift_JIS のノートも、一覧に表示されることを確認する。
        let sjis = one("日本語.md");
        assert_eq!(sjis.title, "日本語");
        assert_eq!(sjis.tags, vec!["仕事"]);

        // BOM のあるノートでも、front matter のタイトルを読むことを確認する。
        let bom = one("BOM.md");
        assert_eq!(bom.title, "前書き");
        assert!(!bom.excerpt.contains('\u{feff}'), "BOM が本文に残っています: {:?}", bom.excerpt);
        assert!(!bom.excerpt.contains("---"), "前書きが本文に漏れています: {:?}", bom.excerpt);
    }

    /// Office と同じ形の一時ファイル（`~$…`）を一覧から除き、同期の競合で作られたコピーは残すことを確認する。
    /// 競合のコピーには、利用者が書いた文章が入っている。
    #[test]
    fn 一覧は一時ファイルを落とし_競合コピーは残す() {
        let dir = tempfile::tempdir().unwrap();
        let put = |name: &str, body: &str| {
            std::fs::write(dir.path().join(name), body).unwrap();
        };
        put("段取り.md", "---\ntitle: 段取り\n---\n\n# 段取り\n");
        put("~$段取り.md", "x");
        put("段取り (競合コピー 2026-09-09).md", "---\ntitle: 競合\n---\n\n# 競合\n");
        // 隠しファイルとフォルダが、一覧に無いことを確認する。隠しファイルは走査の側が除く。
        put(".段取り.md.icloud", "x");
        put("._段取り.md", "x");
        std::fs::create_dir(dir.path().join("フォルダ.md")).unwrap();

        let limits = crate::survey::Limits { depth: 4, rows: 100, hidden: false, ..Default::default() };
        let stop = std::sync::atomic::AtomicBool::new(false);
        let (found, _) = super::list(dir.path(), limits, &stop);
        let mut names: Vec<&str> = found.iter().map(|f| f.rel.as_str()).collect();
        names.sort_unstable();

        assert_eq!(
            names,
            vec!["段取り (競合コピー 2026-09-09).md", "段取り.md"],
            "一覧に出るのは人の書いたものだけ",
        );
    }

    #[test]
    fn 複製は本文を保ち_日付は今日になる() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path().join("段取り.md");
        std::fs::write(
            &at,
            "---\ntitle: 段取り\ncreated: 2020-01-01\nupdated: 2020-02-02\ntags: [仕事]\n---\n\n# 段取り\n\n本文。\n",
        )
        .unwrap();
        let made = super::duplicate(&at, None, "2026-09-08").unwrap();
        // コピー元は変更しない。
        assert!(at.is_file());
        assert_eq!(made.file_name().unwrap(), "段取り-2.md");
        let got = std::fs::read_to_string(&made).unwrap();
        // 利用者が書いた本文は、そのまま残る。
        assert!(got.contains("title: 段取り"), "{got}");
        assert!(got.contains("tags: [仕事]"), "{got}");
        assert!(got.contains("# 段取り"), "{got}");
        assert!(got.contains("本文。"), "{got}");
        // 作成日は今日になり、更新日は無い。
        assert!(got.contains("created: 2026-09-08"), "{got}");
        assert!(!got.contains("2020-01-01"), "{got}");
        assert!(!got.contains("updated:"), "{got}");
        // もう一度コピーしても、前のコピーを上書きしない。
        let again = super::duplicate(&at, None, "2026-09-08").unwrap();
        assert_eq!(again.file_name().unwrap(), "段取り-3.md");

        // コピー先のフォルダを渡すと、番号を付けずに同じ名前で保存する。
        let other = dir.path().join("仕事");
        let there = super::duplicate(&at, Some(&other), "2026-09-08").unwrap();
        assert_eq!(there.parent().unwrap(), other);
        assert_eq!(there.file_name().unwrap(), "段取り.md");
    }


    /// 試験を読みやすくするため、`Term` を `接頭辞:語` の 1 つの文字列にまとめる。
    fn flat(q: &str) -> Vec<Vec<String>> {
        terms(q)
            .into_iter()
            .map(|g| {
                g.into_iter()
                    .map(|t| format!("{}{}:{}", if t.not { "-" } else { "" }, t.field, t.word))
                    .collect()
            })
            .collect()
    }

    #[test]
    fn 検索ボックスは_and_のまとまりの_or() {
        assert_eq!(flat("仕事 週報"), vec![vec!["any:仕事", "any:週報"]]);
        assert_eq!(flat("仕事 OR 家"), vec![vec!["any:仕事"], vec!["any:家"]]);
        // OR のほうが結びつきが弱い。つまり (仕事 AND 週報) OR (家) と読む。
        assert_eq!(flat("仕事 週報 or 家"), vec![vec!["any:仕事", "any:週報"], vec!["any:家"]]);
        // 入力の途中の OR は、すべてに一致する空のグループにしない。
        assert!(flat("OR").is_empty());
        assert_eq!(flat("仕事 OR OR 家").len(), 2);
        // 全角の縦棒も同じ意味である。日本語の入力を切り替えずに入力できるのは全角の縦棒のため。
        assert_eq!(flat("あ ｜ い").len(), 2);

        assert!(hits("週報 仕事 定型", "仕事 週報"));
        assert!(!hits("週報 仕事", "仕事 買い物"));
        assert!(hits("買うもの 家", "仕事 OR 家"));
        assert!(hits("なんでも", ""), "空の問いは全部に当たる");
        // 大文字と小文字を区別しない。
        assert!(hits("Weekly Report", "weekly"));
    }

    #[test]
    fn 探す先を名指しできる() {
        // Inkdrop と同じ書き方である。日本語の接頭辞も受け付ける。日本語で書いている最中に、
        // `tag:` を入力するために英字へ切り替えるのは手間がかかるため。
        assert_eq!(flat("tag:定型"), vec![vec!["tag:定型"]]);
        assert_eq!(flat("タグ:定型"), vec![vec!["tag:定型"]]);
        assert_eq!(flat("book:仕事 題:週報"), vec![vec!["book:仕事", "title:週報"]]);
        // 「タイトル:」は `title:` と同じ意味として読む。
        assert_eq!(flat("タイトル:週報"), vec![vec!["title:週報"]]);
        // 二重引用符で囲むと、空白を含む 1 語になる。
        assert_eq!(flat("title:\"週次 報告\""), vec![vec!["title:週次 報告"]]);
        assert_eq!(flat("\"AND を含む句\"").len(), 1);

        // `-` を付けた語に一致するノートは除く。
        assert_eq!(flat("-tag:雑"), vec![vec!["-tag:雑"]]);
        assert!(hits("週報 仕事", "仕事 -買い物"));
        assert!(!hits("週報 仕事 買い物", "仕事 -買い物"));

        // 知らない接頭辞の付いた語は、全体を文字列として扱う。
        assert_eq!(flat("http://example.com"), vec![vec!["any:http://example.com"]]);
        assert_eq!(flat("10:30"), vec![vec!["any:10:30"]]);
        // `-` だけ、`tag:` だけの場合は、入力の途中とみなす。
        assert!(flat("-").is_empty() || flat("-") == vec![vec!["any:-"]]);
        assert_eq!(flat("tag:"), vec![vec!["any:tag:"]]);
    }

    #[test]
    fn 溜まったぶんの実行は_実行したことを記録する() {
        use chrono::NaiveDate;
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("週報.md");
        std::fs::write(
            &p,
            "---\ntitle: 週報\nrepeat: weekly wed 09:00\nlast: 2026-08-30\n---\n本文。\n",
        )
        .unwrap();

        let made = catch_up(&p, NaiveDate::from_ymd_opt(2026, 9, 5).unwrap()).unwrap();
        assert_eq!(made.len(), 1, "2026-09-02 は水曜: {made:?}");
        assert!(std::fs::read_to_string(&p).unwrap().contains("last: 2026-09-02"));

        // 2 回目は、何も作成しない。
        assert!(catch_up(&p, NaiveDate::from_ymd_opt(2026, 9, 5).unwrap()).unwrap().is_empty());

        // 繰り返しの無いノートでは何も作成せず、エラーにもしない。
        let plain = d.path().join("ただのノート.md");
        std::fs::write(&plain, "---\ntitle: x\n---\n本文。\n").unwrap();
        assert!(catch_up(&plain, NaiveDate::from_ymd_opt(2026, 9, 5).unwrap()).unwrap().is_empty());
    }

    #[test]
    fn 繰り返しが次に来る時刻() {
        use chrono::NaiveDate;
        let at = |y, m, d, h, mi| NaiveDate::from_ymd_opt(y, m, d).unwrap().and_hms_opt(h, mi, 0).unwrap();

        // 今日の時刻をまだ過ぎていなければ今日、過ぎていれば明日になる。
        assert_eq!(next_ring(Every::Daily, 9, 0, at(2026, 9, 5, 8, 0)), Some(at(2026, 9, 5, 9, 0)));
        assert_eq!(next_ring(Every::Daily, 9, 0, at(2026, 9, 5, 9, 0)), Some(at(2026, 9, 6, 9, 0)));

        // `from` の 9 月 5 日は土曜日で、次の水曜日は 9 月 9 日である。
        assert_eq!(
            next_ring(Every::Weekly(2), 9, 0, at(2026, 9, 5, 12, 0)),
            Some(at(2026, 9, 9, 9, 0))
        );
        // 当日の朝で、時刻の前であれば今日になる。
        assert_eq!(
            next_ring(Every::Weekly(2), 9, 0, at(2026, 9, 9, 8, 0)),
            Some(at(2026, 9, 9, 9, 0))
        );

        // 31 日の繰り返しは、30 日しかない月では末日に実行する。そうしないと、
        // 「毎月31日」が 1 年のうち 7 か月だけの実行になるため。
        assert_eq!(
            next_ring(Every::Monthly(31), 9, 0, at(2026, 11, 1, 0, 0)),
            Some(at(2026, 11, 30, 9, 0))
        );
        // 通知した直後に呼んでも、同じ時刻を返さない。
        let fired = at(2026, 9, 5, 9, 0);
        assert!(next_ring(Every::Daily, 9, 0, fired).unwrap() > fired);
    }

    #[test]
    fn 色は_span_として読み_ほかは打たれたまま残す() {
        let one = spans("ふつうの<span style=\"color:#0E93A8\">シアン</span>あと");
        assert_eq!(one.len(), 3);
        assert_eq!(one[0], Span { text: "ふつうの".into(), color: None });
        assert_eq!(one[1], Span { text: "シアン".into(), color: Some("#0e93a8".into()) });
        assert_eq!(one[2], Span { text: "あと".into(), color: None });

        // 色の無い span は amber が書いたものではないため、文字として残す。
        let asis = spans("<span class=\"x\">そのまま</span>");
        assert_eq!(asis.iter().filter(|s| s.color.is_some()).count(), 0);
        assert_eq!(asis.iter().map(|s| s.text.as_str()).collect::<String>(),
                   "<span class=\"x\">そのまま</span>");

        // 色の名前は読まない。表示する側ごとに異なる色になるため。
        assert!(spans("<span style=\"color:red\">あか</span>")
            .iter()
            .all(|s| s.color.is_none()));

        // 閉じていない span は、書いたとおりに残す。
        assert_eq!(spans("<span style=\"color:#123456\">とじ忘れ").len(), 1);

        // 色の無い行は 1 つの部分になる。
        assert_eq!(spans("ただの行"), vec![Span { text: "ただの行".into(), color: None }]);
        assert!(spans("").is_empty());

        // 表の行も一覧の 2 行目には表示しない。表があることは、ノートを開けば分かるため。
        {
            let d = tempfile::tempdir().unwrap();
            let p = d.path().join("t.md");
            std::fs::write(&p, "---\ntitle: x\n---\n\n本文です。\n\n| 名前 | 状態 |\n| --- | --- |\n| 通知 | 済 |\n").unwrap();
            assert_eq!(read(&p, 40).unwrap().excerpt, "本文です。");
        }

        // 一覧の 2 行目と検索は、色の記法を除いたテキストだけを対象にする。
        // 色を付けた語が検索で見つからなくなると、利用者が最も困るため。
        assert_eq!(plain("あ<span style=\"color:#0e93a8\">い</span>う"), "あいう");

        // 書いた文字がそのまま読める。
        let painted = paint("ここ", "#d9822b");
        let back = spans(&painted);
        assert_eq!(back, vec![Span { text: "ここ".into(), color: Some("#d9822b".into()) }]);
    }

    #[test]
    fn チェックボックスは押せるブロックで_箇条書きは違う() {
        let text = "---\ntitle: x\n---\n\n- [ ] 牛乳\n- [x] 珈琲\n- ふつうの箇条書き\n";
        let bs = blocks(text);
        let mut checks = Vec::new();
        for b in &bs {
            if let Block::Check { done, text, line } = b {
                checks.push((*done, text.clone(), *line));
            }
        }
        assert_eq!(checks.len(), 2, "{bs:?}");
        assert_eq!(checks[0], (false, "牛乳".to_string(), 4));
        assert_eq!(checks[1], (true, "珈琲".to_string(), 5));
        assert!(matches!(&bs[2], Block::Bullet(t) if t == "ふつうの箇条書き"));
    }

    #[test]
    fn チェックを押すとその行だけが変わる() {
        let text = "- [ ] 牛乳\n- [ ] 珈琲\n";
        let on = set_check(text, 1, true);
        assert_eq!(on, "- [ ] 牛乳\n- [x] 珈琲\n");
        assert_eq!(set_check(&on, 1, false), text);
        // 行番号が範囲の外の場合と、チェックボックスの無い項目の場合は、何もしない。
        assert_eq!(set_check(text, 9, true), text);
        assert_eq!(set_check("- ふつう\n", 0, true), "- ふつう\n");
        // インデントはそのまま残る。
        assert_eq!(set_check("  - [ ] 中\n", 0, true), "  - [x] 中\n");
    }
    use super::*;

    #[test]
    fn ノートはタイトルとタグで探せる_ファイル名ではなく() {
        let n = Note {
            path: "/n/page-0012.md".into(),
            title: "段取り".into(),
            excerpt: "本文です。".into(),
            findable: "来期の見通し ＣＰＵ ８コア".into(),
            tags: vec!["仕事".into(), "OneNote".into()],
            updated: Some(0),
            created: Some(0),
            bytes: 0,
            star: None,
        };
        let h = haystack(&n);
        assert!(h.contains("段取り"), "the title: {h}");
        assert!(h.contains("#仕事"), "the tag, with its hash: {h}");
        assert!(h.contains("#onenote"), "lowercased, so the filter need not be: {h}");
        assert!(h.contains("本文です"), "and the start of it: {h}");
        // 見出しと表のセルも検索の対象になる（依頼 606）。
        assert!(h.contains("来期の見通し"), "見出しも探し先に入る: {h}");
        // `haystack` は小文字で返すため、全角の英字も小文字で確認する。
        assert!(h.contains("ｃｐｕ"), "表のセルも検索対象に入る: {h}");
    }

    /// 見出しと表のセルが、検索の対象に入り、一覧の 2 行目には入らないことを確認する（依頼 606）。
    #[test]
    fn 見出しと表のセルは探せるが_一覧の二行目には出ない() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path().join("a.md");
        std::fs::write(
            &at,
            "---\ntitle: 週報\n---\n\n書き出しの一行。\n\n## **来期**の見通し\n\n             | 名前 | 値 |\n| --- | --- |\n| ＣＰＵ | ８コア |\n\n             ```md\n# 枠の中の見出し\n| 枠の中の升 |\n```\n",
        )
        .unwrap();
        let n = read(&at, 60).unwrap();
        // 一覧の 2 行目は、本文の文だけになる。
        assert_eq!(n.excerpt, "書き出しの一行。", "{:?}", n.excerpt);
        // 検索対象には、見出しとセルの文字が、書式の記号を除いて入る。
        let h = haystack(&n);
        assert!(h.contains("来期の見通し"), "見出し: {h}");
        assert!(h.contains("ｃｐｕ") && h.contains("８コア"), "セルの中身: {h}");
        assert!(h.contains("名前"), "ヘッダー行のセルも: {h}");
        // 区切り行は本文ではない。コードブロックの中は検索対象に入れない。
        assert!(!h.contains("---"), "区切りの行は入れない: {h}");
        // コードブロックの中の `#` の行と `|` の行は、見出しや表として扱わない。
        assert!(!h.contains("枠の中の見出し"), "コード枠の中の見出しは入れない: {h}");
        assert!(!h.contains("枠の中のセル"), "コード枠の中の表も入れない: {h}");
        assert!(!h.contains("**"), "書式は落とす: {h}");
    }

    /// 折りたたみの `<details>` と `</details>` は一覧の 2 行目に表示せず、見出しは残すことを確認する（依頼 619）。
    #[test]
    fn 折りたたみのラベルは抜粋に出さず_見出しは残す() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path().join("a.md");
        std::fs::write(
            &at,
            "---\ntitle: 週報\n---\n\n<details>\n<summary>ながいコード</summary>\n\n             書き出しの一行。\n\n</details>\n",
        )
        .unwrap();
        let n = read(&at, 60).unwrap();
        assert!(!n.excerpt.contains('<'), "山括弧が並んでいる: {:?}", n.excerpt);
        assert!(n.excerpt.contains("書き出しの一行"), "{:?}", n.excerpt);
        // 見出しは文として読めるため、抜粋にも検索対象にも残す。
        assert!(n.excerpt.contains("ながいコード"), "見出しが落ちた: {:?}", n.excerpt);
        assert!(haystack(&n).contains("ながいコード"), "探せない: {}", haystack(&n));
    }

    /// 表を、段落ではなくセルに分けて渡すことを確認する。
    /// 段落として渡すと、iPhone 版が表の行を 1 つの文につなげて表示する。
    #[test]
    fn 表はセルに切って渡す() {
        let b = blocks("| 面 | いつ |\n|---|:---:|\n| **表示** | ふだん |\n| コード | 直すとき |\n");
        let Block::Table { head, align, rows } = &b[0] else {
            panic!("表になっていません: {:?}", b)
        };
        assert_eq!(head, &["面".to_string(), "いつ".to_string()]);
        assert_eq!(align[0], crate::markdown::Align::Left);
        assert_eq!(align[1], crate::markdown::Align::Center);
        assert_eq!(rows.len(), 2);
        // セルの中の書式の記号は除かない。除く処理を 2 か所に持たないため。
        assert_eq!(rows[0][0], "**表示**");
        assert_eq!(rows[1][1], "直すとき");

        // 区切り行の無い縦棒の行は、利用者が書いた文として扱う。
        let b = blocks("| これは | 表ではない\n");
        assert!(matches!(b[0], Block::Paragraph(_)), "{:?}", b);
    }

    /// 注記は引用とは別のブロックである。`[!TIP]` を文字として表示しない。
    #[test]
    fn 注記は種類と中身に分かれる() {
        let b = blocks("> [!TIP]\n> ここで打てます。\n> 手順はありません。\n>\n> 二つめの段。\n");
        let Block::Alert { kind, body } = &b[0] else { panic!("注記になっていません: {:?}", b) };
        assert_eq!(kind, "tip");
        // 続く行は 1 つの段落にまとまり、空の `>` で段落が変わる。
        assert_eq!(body, &["ここで打てます。 手順はありません。".to_string(),
                           "二つめの段。".to_string()]);

        // GitHub が知らない種類は、ただの引用のまま扱う。amber だけが表示できる記法を増やすと、
        // 同じノートが GitHub で正しく表示されないため。
        let b = blocks("> [!HINT]\n> ふつうの引用です。\n");
        assert!(matches!(b[0], Block::Quote(_)), "{:?}", b);
    }

    #[test]
    fn 画像が_ノートの内容を示す行を埋めてしまわない() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.md");
        std::fs::write(
            &p,
            "# 題\n![](attachments/n-1788450324680.jpg)\n本文はこちら。\n",
        )
        .unwrap();
        let n = read(&p, 60).unwrap();
        assert_eq!(n.excerpt, "本文はこちら。", "got {:?}", n.excerpt);

        // 代替テキストは利用者が選んだ言葉のため、残す。
        std::fs::write(&p, "# 題\n![現場の写真](a.jpg) のとおり。\n").unwrap();
        assert_eq!(read(&p, 60).unwrap().excerpt, "現場の写真 のとおり。");

        // 通常のリンクは、タイトルと同じく、言葉を残して記法を除く。1 行の要約の中で
        // 数十文字の URL を読む利用者はいないため、URL は除き、`[手順](x.md)` は「手順」とする。
        std::fs::write(&p, "# 題\n[手順](x.md) を見て。\n").unwrap();
        assert_eq!(read(&p, 60).unwrap().excerpt, "手順 を見て。");

        // 強調の記号は、2 行目の表示と検索の妨げになるため除く。
        std::fs::write(&p, "# 題\n> **大事**なのは `ここ`。\n").unwrap();
        assert_eq!(read(&p, 60).unwrap().excerpt, "大事なのは ここ。");

        // 箇条書きの項目も文である。箇条書きの記号は文の一部ではないため、除く。
        std::fs::write(&p, "# 題\n- [ ] 牛乳を買う\n").unwrap();
        assert_eq!(read(&p, 60).unwrap().excerpt, "牛乳を買う");

        // 画像だけのノートは抜粋を持たない。ファイル名だけの抜粋を表示するより、利用者が読みやすいため。
        std::fs::write(&p, "# 題\n![](a.jpg)\n").unwrap();
        assert_eq!(read(&p, 60).unwrap().excerpt, "");
    }

    #[test]
    fn ノートは描画できる単位に分かれる() {
        let md = "---\ntitle: 段取り\n---\n# 見出し\n本文の一行目\nと二行目。\n\n- ひとつ\n2. ふたつ\n> 引用\n![現場](a.jpg)\n\n```rust\nfn main() {}\n\nlet x = 1;\n```\n---\nおわり\n";
        let b = blocks(md);
        // front matter はノート自身の情報であり、本文ではない。タイトルは既に画面に表示されているため。
        assert_eq!(b[0], Block::Heading { level: 1, text: "見出し".into(), line: 3 });
        // あいだに空行の無い 2 行は 1 つの段落になる。Markdown の決まりどおりであり、
        // iPhone で入力する利用者が期待する結果と同じである。
        assert_eq!(b[1], Block::Paragraph("本文の一行目 と二行目。".into()));
        assert_eq!(b[2], Block::Bullet("ひとつ".into()));
        assert_eq!(b[3], Block::Numbered { n: 2, text: "ふたつ".into() });
        assert_eq!(b[4], Block::Quote("引用".into()));
        assert_eq!(b[5], Block::Image { alt: "現場".into(), link: "a.jpg".into() });
        // コードブロックは空行を保つ。空行を除くと、コードの内容が変わるため。
        assert_eq!(b[6], Block::Code { lang: "rust".into(), text: "fn main() {}\n\nlet x = 1;".into() });
        assert_eq!(b[7], Block::Rule, "`---` below the front matter is a rule");
        assert_eq!(b[8], Block::Paragraph("おわり".into()));
        assert_eq!(b.len(), 9);
    }

    #[test]
    fn 空白の無いハッシュはタグであって見出しではない() {
        // `#` の後ろに空白が無い `#仕事` は、利用者が本文に書いたタグのため、見出しとして扱わない。
        assert_eq!(blocks("#仕事\n"), vec![Block::Paragraph("#仕事".into())]);
        assert_eq!(blocks("# 仕事\n"), vec![Block::Heading { level: 1, text: "仕事".into(), line: 0 }]);
        // 後ろに言葉が続く画像は文であり、単独の画像ではない。
        assert_eq!(
            blocks("![a](b.jpg) のとおり\n"),
            vec![Block::Paragraph("![a](b.jpg) のとおり".into())]
        );
        // 閉じていないコードブロックは、1 行ずつ段落にせず、残りを 1 つのコードブロックにまとめる。
        assert_eq!(
            blocks("```\nx\ny\n"),
            vec![Block::Code { lang: String::new(), text: "x\ny".into() }]
        );
    }

    #[test]
    fn 移動したノートは画像を連れていく() {
        let d = tempfile::tempdir().unwrap();
        let note = d.path().join("段取り.md");
        std::fs::write(&note, "# 段取り\n").unwrap();
        let link = attach(&note, &[1, 2, 3], "png").unwrap();
        // 一緒に移動する画像は、ファイル名から推測せず、ノートの本文のリンクで決める。
        // どのノートも参照していない画像は、使われていない画像として `spare::find` が扱う。
        std::fs::write(&note, format!("# 段取り\n![]({link})\n")).unwrap();
        // 別のノートの画像のため、元の場所に残す必要がある。
        let other = d.path().join("他.md");
        let others = attach(&other, &[9], "png").unwrap();
        std::fs::write(&other, format!("x ![]({others})\n")).unwrap();

        let book = d.path().join("仕事");
        let moved = move_to(&note, &book).unwrap();
        assert_eq!(moved, book.join("段取り.md"));
        // ノートの中のリンクは相対パスのため、移動先でも同じ画像を参照できる必要がある。
        assert_eq!(std::fs::read(book.join(&link)).unwrap(), vec![1, 2, 3]);
        assert!(!d.path().join(&link).exists(), "元の場所に画像が残っています");
        assert!(std::fs::read(d.path().join(&others)).is_ok(), "別のノートの画像が元の場所に残っていません");

        // 同じ名前のファイルが既にある場合は、上書きせずに移動を中止する。
        let clash = d.path().join("段取り.md");
        std::fs::write(&clash, "別物").unwrap();
        assert!(move_to(&clash, &book).is_err());
        assert_eq!(std::fs::read_to_string(&clash).unwrap(), "別物", "元の場所のファイルが変わっています");

        // 現在のフォルダへの移動は、失敗として扱わない。
        assert_eq!(move_to(&moved, &book).unwrap(), moved);
    }

    #[test]
    fn 繰り返しが作るのはタスクであってテンプレートではない() {
        use chrono::NaiveDate;
        let d = tempfile::tempdir().unwrap();
        let t = d.path().join("ごみ出し.md");
        std::fs::write(
            &t,
            "---\ntitle: ごみ出し\nrepeat: weekly wed 09:00\nlast: 2026-08-30\ntags: [家]\n---\n- [ ] 燃えるゴミ\n",
        )
        .unwrap();

        let made = carry_out(&t, NaiveDate::from_ymd_opt(2026, 9, 2).unwrap()).unwrap();
        assert_eq!(made.file_name().unwrap(), "ごみ出し 2026-09-02.md");
        let copy = std::fs::read_to_string(&made).unwrap();
        // 作成されるのはタスクであり、テンプレートではない。作成したノートが、さらに複製を作成してはならない。
        assert!(!copy.contains("repeat"), "{copy}");
        assert!(!copy.contains("last"), "{copy}");
        assert!(copy.contains("title: ごみ出し 2026-09-02"), "{copy}");
        assert!(copy.contains("created: 2026-09-02"), "{copy}");
        // 複製には、テンプレートのタグとチェックリストが残る。
        assert!(copy.contains("tags: [家]"), "{copy}");
        assert!(copy.contains("- [ ] 燃えるゴミ"), "{copy}");
        // テンプレート自体は変わらない。
        assert!(std::fs::read_to_string(&t).unwrap().contains("repeat: weekly wed 09:00"));

        // 同じ日に 2 回実行した場合は 1 回として扱う。そうしないと、2 台の端末が
        // 実行していない日のぶんを作成した際に、水曜日のノートが 2 つ並ぶため。
        let again = carry_out(&t, NaiveDate::from_ymd_opt(2026, 9, 2).unwrap()).unwrap();
        assert_eq!(again, made);
        assert_eq!(std::fs::read_dir(d.path()).unwrap().count(), 2);
    }

    #[test]
    fn 通知の書き方は三つの形() {
        use chrono::NaiveDate;
        let r = remind("---\nremind: 2026-09-10 09:00\n---\n本文\n");
        assert_eq!(r.once, NaiveDate::from_ymd_opt(2026, 9, 10).unwrap().and_hms_opt(9, 0, 0));

        assert_eq!(remind("---\nrepeat: daily 07:30\n---\n").every, Some((Every::Daily, 7, 30)));
        // 月曜が 0（chrono と同じ数え方）のため、水曜は 2 になる。
        assert_eq!(remind("---\nrepeat: weekly wed 09:00\n---\n").every, Some((Every::Weekly(2), 9, 0)));
        // 日本語で入力する 1 文字の曜日も読む。
        assert_eq!(remind("---\nrepeat: weekly 水 09:00\n---\n").every, Some((Every::Weekly(2), 9, 0)));
        assert_eq!(remind("---\nrepeat: monthly 1 09:00\n---\n").every, Some((Every::Monthly(1), 9, 0)));

        // 解釈できない値は「無し」にし、推測しない。入力の誤りから通知を作成すると、
        // 誰も選択していない時刻に通知されるため。
        assert_eq!(remind("---\nrepeat: weekly ときどき 09:00\n---\n").every, None);
        assert_eq!(remind("---\nremind: あした\n---\n").once, None);
        assert_eq!(remind("---\nremind: あした\n---\n").day, None);
        assert_eq!(remind("---\nrepeat: daily 25:00\n---\n").every, None);
        assert_eq!(remind("本文だけ\n"), Remind::default());
    }

    #[test]
    fn 時刻の無い通知は_終日として読む() {
        use chrono::NaiveDate;
        // 予定を書く側が使う、日付だけの形と、日付と時刻の形の両方を読めることを確認する。
        // デスクトップ版の `calAdd` と iPhone 版の `Calendaring` が、どちらかの形で書く。
        let d = NaiveDate::from_ymd_opt(2026, 9, 23).unwrap();
        let all = remind("---\nremind: 2026-09-23\n---\n");
        assert_eq!(all.day, Some(d), "日付だけは終日");
        assert_eq!(all.once, None, "終日の予定に、通知の時刻を設定しない");

        let timed = remind("---\nremind: 2026-09-23 14:30\n---\n");
        assert_eq!(timed.once, d.and_hms_opt(14, 30, 0));
        assert_eq!(timed.day, None, "時刻があれば終日ではない");
    }

    #[test]
    fn 電源が切れていたあいだに逃したぶんを_繰り返しが言える() {
        use chrono::NaiveDate;
        let d = |y, m, day| NaiveDate::from_ymd_opt(y, m, day).unwrap();

        // 9 月 2 日は水曜日である。10 日までの間に、実行していない水曜日が 2 回ある。
        let due = due_since(Every::Weekly(2), Some(d(2026, 8, 30)), d(2026, 9, 10));
        assert_eq!(due, vec![d(2026, 9, 2), d(2026, 9, 9)]);

        // 水曜日に実行した翌日には、実行していない日は無い。
        assert!(due_since(Every::Weekly(2), Some(d(2026, 9, 2)), d(2026, 9, 3)).is_empty());

        // 一度も実行していない場合は、今日が指定の曜日であれば、今日を返す。
        assert_eq!(due_since(Every::Weekly(2), None, d(2026, 9, 2)), vec![d(2026, 9, 2)]);
        assert!(due_since(Every::Weekly(2), None, d(2026, 9, 3)).is_empty());

        // 毎月 31 日の繰り返しは、31 日の無い月では末日に実行する。
        assert_eq!(
            due_since(Every::Monthly(31), Some(d(2026, 1, 31)), d(2026, 2, 28)),
            vec![d(2026, 2, 28)]
        );

        // `last` がかなり前の日付でも、返すのは数件であり、700 件ではない。
        assert!(due_since(Every::Daily, Some(d(2024, 1, 1)), d(2026, 9, 10)).len() <= 32);
    }

    #[test]
    fn ピン留めと解除で_何も失わない() {
        let src = "---\ntitle: 段取り\ntags: [仕事]\n---\n本文。\n";
        let on = set_field(src, "pinned", Some("true"));
        assert_eq!(on, "---\ntitle: 段取り\ntags: [仕事]\npinned: true\n---\n本文。\n");

        // 解除する際は、`pinned: false` を書かずに行ごと削除する。後ろが空の `pinned:` も残さない。
        let off = set_field(&on, "pinned", None);
        assert_eq!(off, src);

        // 2 回設定しても、2 行にはならない。
        let twice = set_field(&set_field(src, "pinned", Some("true")), "pinned", Some("true"));
        assert_eq!(twice.matches("pinned").count(), 1);

        // ノートに無いフィールドを削除しても、ノートは変わらない。
        assert_eq!(set_field(src, "pinned", None), src);
        // front matter が無く、書く値も無いノートは、そのまま変わらない。
        assert_eq!(set_field("本文。\n", "pinned", None), "本文。\n");
    }

    #[test]
    fn 人が_はい_と書く三通り() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.md");
        // `star`・`favorite`・`pinned` のどれで書いたノートも、お気に入りとして読む。
        for key in ["star", "favorite", "pinned"] {
            for (v, want) in [
                ("true", Some("")),
                ("yes", Some("")),
                ("1", Some("")),
                ("false", None),
                ("", None),
                ("買い物/週次", Some("買い物/週次")),
            ] {
                std::fs::write(&p, format!("---\ntitle: x\n{key}: {v}\n---\n本文。\n")).unwrap();
                assert_eq!(
                    read(&p, 20).unwrap().star.as_deref(),
                    want,
                    "{key}: {v:?}"
                );
            }
        }
    }

    #[test]
    fn タグを付けても_ノートのほかの部分は乱れない() {
        // タグの行だけを置き換え、ほかの項目と並び順は変えない。
        let src = "---\ntitle: 段取り\ncreated: 2026-09-04\ntags: [古い]\n---\n本文。\n";
        let out = set_tags(src, &["仕事".into(), "cian".into()]);
        assert_eq!(
            out,
            "---\ntitle: 段取り\ncreated: 2026-09-04\ntags: [仕事, cian]\n---\n本文。\n"
        );
        // 書き換えたノートを読み直し、新しいタグを読めることを確認する。
        let lines: Vec<String> = out.lines().map(String::from).collect();
        assert_eq!(front(&lines).tags, vec!["仕事".to_string(), "cian".into()]);

        // front matter が無い場合は作成し、本文は変えずに下に残す。
        let out = set_tags("# 題\n本文。\n", &["あ".into()]);
        assert_eq!(out, "---\ntags: [あ]\n---\n# 題\n本文。\n");

        // front matter はあるがタグが無い場合は、`tags:` の行を front matter の*末尾*に追加する。
        let out = set_tags("---\ntitle: x\n---\n本文。\n", &["あ".into()]);
        assert_eq!(out, "---\ntitle: x\ntags: [あ]\n---\n本文。\n");

        // リスト形式のタグは、`- ` の行も一緒に置き換える。
        let out = set_tags("---\ntags:\n  - 古い\n  - もっと古い\ntitle: x\n---\n本文。\n", &["新しい".into()]);
        assert_eq!(out, "---\ntags: [新しい]\ntitle: x\n---\n本文。\n");

        // すべてのタグを外すと、空のリストになる。不正な形式の行にはならない。
        let out = set_tags("---\ntags: [あ]\n---\n本文。\n", &[]);
        assert_eq!(out, "---\ntags: []\n---\n本文。\n");
    }

    #[test]
    fn 画像はノートの隣に置かれ_リンクがそれを指す() {
        let d = tempfile::tempdir().unwrap();
        let note = d.path().join("段取り.md");
        std::fs::write(&note, "# 段取り\n").unwrap();

        let link = attach(&note, &[1, 2, 3], "PNG").unwrap();
        assert!(link.starts_with("attachments/段取り-"), "{link}");
        assert!(link.ends_with(".png"), "the extension is lowercased: {link}");
        // リンクはノートからの相対パスのため、ノートのフォルダから辿ると画像のファイルに到達する。
        // Mac・エクスプローラー・iPhone のどれでも同じである。
        assert_eq!(std::fs::read(d.path().join(&link)).unwrap(), vec![1, 2, 3]);

        // 名前に時刻を入れるため、名前が重なるのは同じミリ秒に 2 回添付した場合だけである。
        // 2 回添付しても、名前が重なって前の画像が失われてはならない。
        let again = attach(&note, &[4], "png").unwrap();
        assert!(std::fs::read(d.path().join(&link)).is_ok(), "1 つ目の画像が残っていません");
        assert!(std::fs::read(d.path().join(&again)).is_ok());

        // ファイル名に使えない文字が画像のファイル名に入らないように、ノートの名前にも `file_stem` を通す。
        let odd = d.path().join("a-b.md");
        std::fs::write(&odd, "x").unwrap();
        assert!(attach(&odd, &[1], "").unwrap().ends_with(".png"), "拡張子の指定が無い場合は png にする");

        // 添付する中身が無い場合は、リンク先になる空のファイルを書かずにエラーにする。
        assert!(attach(&note, &[], "png").is_err());
    }

    #[test]
    fn 新しいノートは_自分が名乗るとおりに読み戻せる() {
        let (name, body) = new_note("段取り", "2026-09-02", "2026-09-02 14:03:09");
        assert_eq!(name, "段取り.md");
        // `new_note` が書いた front matter を、`front` で読めることを確認する。
        let lines: Vec<String> = body.lines().map(|l| l.to_string()).collect();
        let f = front(&lines);
        assert_eq!(f.fields.get("title").map(String::as_str), Some("段取り"));
        assert_eq!(f.fields.get("created").map(String::as_str), Some("2026-09-02"));
        assert!(f.tags.is_empty(), "an empty list is empty, not one empty tag: {:?}", f.tags);
    }

    /// amber が自動で付けた日時のファイル名を、タイトルとして表示しないことを確認する（依頼 174）。
    /// 利用者が付けたファイル名は、中身が空でもタイトルにする。
    #[test]
    fn 作った時刻のファイル名は_タイトルにならない() {
        let d = tempfile::tempdir().unwrap();

        // amber が付けた名前のノートで、中身が空の場合は、タイトルは無い。
        let made = d.path().join("2026-09-06 13-07-22.md");
        std::fs::write(&made, "---\ncreated: 2026-09-06\n---\n\n").unwrap();
        assert_eq!(read(&made, 60).unwrap().title, "");

        // 本文を 1 行書くと、書いた行がタイトルになる。
        std::fs::write(&made, "---\ncreated: 2026-09-06\n---\n\n牛乳\n").unwrap();
        assert_eq!(read(&made, 60).unwrap().title, "牛乳");

        // 利用者が付けたファイル名は、中身が空でもタイトルになる。
        let mine = d.path().join("買うもの.md");
        std::fs::write(&mine, "").unwrap();
        assert_eq!(read(&mine, 60).unwrap().title, "買うもの");

        // 形は似ているが利用者が付けた名前（秒が無い・文字が混じる）は、タイトルとして表示する。
        for name in ["2026-09-06.md", "2026-09-06 13-07.md", "2026-09-06 会議.md"] {
            let at = d.path().join(name);
            std::fs::write(&at, "").unwrap();
            assert_eq!(read(&at, 60).unwrap().title, name.trim_end_matches(".md"),
                       "{name} は人が名づけた名前です");
        }
    }

    #[test]
    fn タイトルを書かなかったノートには_タイトルを書かない() {
        let (name, body) = new_note("   ", "2026-09-02", "2026-09-02 14:03:09");
        // タイトルを入力していない場合は、front matter に `title:` を書かない。
        assert!(!body.contains("title:"), "タイトルが書き込まれている: {body}");
        // タグの無いノートが、空の配列を持つ必要も無い。
        assert!(!body.contains("tags:"), "空のタグが書き込まれている: {body}");
        // `created` は残す。利用者が読む名前ではなく、並べ替えに使う項目のため。
        assert!(body.contains("created: 2026-09-02\n"), "{body}");
        // タイトルの無いノートのファイル名は、作成した日時にする。
        // Windows ではファイル名に `:` を使えないため、`-` に変える。
        assert_eq!(name, "2026-09-02 14-03-09.md");

        // タイトルを入力した場合は、入力したとおりに書き込まれる。
        let (_, body) = new_note("段取り", "2026-09-02", "2026-09-02 14:03:09");
        assert!(body.contains("title: 段取り"), "{body}");
    }

    #[test]
    fn ファイルシステムが拒むタイトルは_受け付ける名前に直される() {
        // スラッシュとコロンは、利用者がタイトルによく入力する文字である（日付・パス・比など）。
        assert_eq!(file_stem("2026/09/02 の予定"), "2026-09-02 の予定");
        assert_eq!(file_stem("a:b*c?d"), "a-b-c-d");
        // 連続した文字はダッシュ 1 つにまとめ、名前の先頭には置かない。
        assert_eq!(file_stem("??  なぞ"), "なぞ");
        // エクスプローラーは末尾のドットと空白を削るため、残すと表示される名前が
        // ディスク上の名前と異なるようになる。
        assert_eq!(file_stem("あとで書く. "), "あとで書く");
        // Windows のデバイス名は、拡張子を付けてもデバイス名として扱われる。
        assert_eq!(file_stem("CON"), "_CON");
        assert_eq!(file_stem("con.old"), "_con.old");
        assert_eq!(file_stem("console"), "console", "予約名と完全に一致する名前だけを予約名として扱う");
        // 十分な長さで、文字の途中ではなく文字の境界で切る。日本語 60 文字は
        // 180 バイトであり、どのファイルシステムの上限にも収まるため。
        let long = "あ".repeat(200);
        assert_eq!(file_stem(&long).chars().count(), 60);
        // 使える文字が残らなかった場合は空を返し、呼び出し側が日付を名前に使う。
        assert_eq!(file_stem("///"), "");
    }

    fn ls(s: &str) -> Vec<String> {
        s.lines().map(str::to_string).collect()
    }

    #[test]
    fn front_matter_は書いても読んでも往復する() {
        let f = front(&ls("---\ntitle: 段取り\ntags: [onenote, 2026]\n---\n# 段取り\n"));
        assert_eq!(f.get("title"), Some("段取り"));
        assert_eq!(f.tags, ["onenote", "2026"]);
        assert_eq!(f.lines, 4, "front matter の行数は区切り行を含む");

        let f = front(&ls("---\ntags:\n  - a\n  - b\nstatus: done\n---\nbody\n"));
        assert_eq!(f.tags, ["a", "b"]);
        assert_eq!(f.get("status"), Some("done"));
    }

    /// 文書の途中にある `---` と、先頭にあって閉じていない `---` を、front matter として扱わないことを確認する。
    #[test]
    fn 水平線は_front_matter_ではない() {
        assert_eq!(front(&ls("# title\n\n---\n\nbody\n")).lines, 0);
        assert_eq!(front(&ls("---\nnot closed\nbody\n")).lines, 0);
        assert_eq!(front(&ls("")).lines, 0);
    }

    #[test]
    fn タイトルは見つかるまで順に候補を下る() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("kickoff.md");

        std::fs::write(&p, "---\ntitle: 名前\n---\n# 見出し\n").unwrap();
        assert_eq!(read(&p, 40).unwrap().title, "名前");

        std::fs::write(&p, "# 見出し\n本文\n").unwrap();
        assert_eq!(read(&p, 40).unwrap().title, "見出し", "タイトルが無い場合は見出しをタイトルにする");

        // 見出しも無い場合は、本文の 1 行目をタイトルにする。
        std::fs::write(&p, "本文だけ\n").unwrap();
        assert_eq!(read(&p, 40).unwrap().title, "本文だけ", "見出しも無い場合は本文の 1 行目をタイトルにする");

        // 行頭の記号は外す。`- 牛乳` のタイトルは「牛乳」になる。
        std::fs::write(&p, "- 牛乳\n- パン\n").unwrap();
        let n = read(&p, 40).unwrap();
        assert_eq!(n.title, "牛乳");
        // タイトルにした行は、一覧の 2 行目に表示しない。
        assert!(!n.excerpt.starts_with("牛乳"), "二度言っている: {}", n.excerpt);

        // チェックボックスの記号も、強調の記号も外す。
        std::fs::write(&p, "- [ ] **急ぎ**の用\n").unwrap();
        assert_eq!(read(&p, 40).unwrap().title, "急ぎの用");

        // コードブロックの中の行はタイトルにしない。`fn main() {` はノートの名前ではないため。
        std::fs::write(&p, "```rust\nfn main() {}\n```\nあとがき\n").unwrap();
        assert_eq!(read(&p, 40).unwrap().title, "あとがき");

        // 長い行は 60 文字で切り、末尾に `…` を付ける。
        std::fs::write(&p, "あ".repeat(200)).unwrap();
        let t = read(&p, 40).unwrap().title;
        assert_eq!(t.chars().count(), 61, "60 文字＋…: {t}");

        // 本文が空の場合だけ、ファイル名をタイトルにする。
        std::fs::write(&p, "---\ncreated: 2026-09-06\n---\n\n").unwrap();
        assert_eq!(read(&p, 40).unwrap().title, "kickoff", "本文も無い場合はファイル名をタイトルにする");
    }

    /// 一覧の 2 行目から、見出し・コードブロック・front matter を除くことを確認する。
    #[test]
    fn 抜粋は骨組みの部分を飛ばす() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.md");
        std::fs::write(&p, "---\ntitle: t\n---\n# 見出し\n\n本文の一行目。\n```\ncode\n```\n二行目。\n").unwrap();
        let n = read(&p, 40).unwrap();
        assert_eq!(n.excerpt, "本文の一行目。 二行目。");
    }

    #[test]
    fn 打たれた日付が_mtime_より優先される() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.md");
        std::fs::write(&p, "---\nupdated: 2020-01-02\n---\nx\n").unwrap();
        // 期待する値は、2020 年 1 月 2 日 0 時（UTC）の epoch からの秒数である。
        assert_eq!(read(&p, 40).unwrap().updated, Some(1_577_923_200));
        std::fs::write(&p, "x\n").unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH).unwrap().as_secs();
        let got = read(&p, 40).unwrap().updated.unwrap();
        assert!(got.abs_diff(now) < 60, "front matter に日付が無い場合はファイル自身の時刻を使う");
    }

    #[test]
    fn epoch_の計算が正しい() {
        assert_eq!(date_secs("1970-01-01"), Some(0));
        assert_eq!(date_secs("2026-09-02"), Some(1_788_307_200));
        assert_eq!(date_secs("2026-09-02T10:11:12"), Some(1_788_307_200), "日付の部分だけを使う");
        assert_eq!(date_secs("nonsense"), None);
        assert_eq!(date_secs("2026-13-01"), None, "13 月は無い");
    }
}

/// 繰り返しのノートについて、実行していない日の分をすべて作成し、作成したファイルのパスを返す。
/// 同じ日の分を次回に再び作成しないように、最後に実行した日を `last` に書く。
pub fn catch_up(path: &Path, today: chrono::NaiveDate) -> anyhow::Result<Vec<PathBuf>> {
    let text = std::fs::read_to_string(path)?;
    let r = remind(&text);
    let Some((every, _, _)) = r.every else { return Ok(Vec::new()) };
    let owed = due_since(every, r.last, today);
    let mut made = Vec::new();
    let mut last = None;
    for day in owed {
        made.push(carry_out(path, day)?);
        last = Some(day);
    }
    if let Some(day) = last {
        // 実行中にほかの利用者が変更した内容を消さないように、ファイルを読み直してから `last` を書く。
        let now = std::fs::read_to_string(path)?;
        std::fs::write(path, set_field(&now, "last", Some(&day.to_string())))?;
    }
    Ok(made)
}

/// `from` より後で、繰り返しの次の通知の時刻を返す。`from` と同じ時刻は含まない。
/// 通知を OS に登録できないデスクトップ版が、タイマーを設定するために使う。
pub fn next_ring(
    every: Every,
    hour: u32,
    minute: u32,
    from: chrono::NaiveDateTime,
) -> Option<chrono::NaiveDateTime> {
    let day = from.date();
    match every {
        Every::Daily => {
            let today = day.and_hms_opt(hour, minute, 0)?;
            if today > from {
                Some(today)
            } else {
                day.succ_opt()?.and_hms_opt(hour, minute, 0)
            }
        }
        Every::Weekly(w) => {
            // ノートの曜日は月曜を 0 とし、chrono も月曜を 0 とする（`num_days_from_monday`）。
            // 2 つの数え方が一致していることを前提にした処理のため、明記する。
            use chrono::Datelike;
            let mut d = day;
            for _ in 0..8 {
                if d.weekday().num_days_from_monday() == w {
                    if let Some(at) = d.and_hms_opt(hour, minute, 0) {
                        if at > from {
                            return Some(at);
                        }
                    }
                }
                d = d.succ_opt()?;
            }
            None
        }
        Every::Monthly(want) => {
            let mut d = day;
            // 64 日先まで調べる。31 日の無い月の扱いは `due_on` が決める。
            for _ in 0..64 {
                if due_on(want, d) {
                    if let Some(at) = d.and_hms_opt(hour, minute, 0) {
                        if at > from {
                            return Some(at);
                        }
                    }
                }
                d = d.succ_opt()?;
            }
            None
        }
    }
}

/// 繰り返しを 1 回実行し、テンプレートのノートから指定した日のノートを作成する。
/// `repeat`・`last`・`remind` を除き、`created` とタイトルの末尾に指定した日の日付を書く。
pub fn carry_out(
    template: &std::path::Path,
    on: chrono::NaiveDate,
) -> anyhow::Result<std::path::PathBuf> {
    let text = std::fs::read_to_string(template)?;
    let lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    let f = front(&lines);
    let title = f
        .fields
        .get("title")
        .cloned()
        .or_else(|| heading(&lines[f.lines..]))
        .unwrap_or_else(|| {
            template.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
        });
    let day = on.format("%Y-%m-%d").to_string();

    let mut copy = set_field(&text, "repeat", None);
    copy = set_field(&copy, "last", None);
    copy = set_field(&copy, "remind", None);
    copy = set_field(&copy, "created", Some(&day));
    copy = set_field(&copy, "title", Some(&format!("{title} {day}")));

    let Some(dir) = template.parent() else {
        anyhow::bail!("保存場所が分かりません: {}", template.display())
    };
    let name = format!("{}.md", file_stem(&format!("{title} {day}")));
    let at = dir.join(&name);
    // 同じ名前のファイルがある場合は、別の端末などで実行済みのため作成しない。
    if at.exists() {
        return Ok(at);
    }
    std::fs::write(&at, copy)?;
    Ok(at)
}

// ---- 通知と繰り返し ------------------------------------------------------

/// 繰り返しの周期。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Every {
    Daily,
    /// 0 が月曜（`chrono::Weekday::num_days_from_monday` の数え方に合わせる）。
    Weekly(u32),
    /// 毎月。値は日にちで、31 日などが無い月では末日に実行する。
    Monthly(u32),
}

/// ノートの予定と通知の設定。
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Remind {
    /// `remind: YYYY-MM-DD HH:MM`。時刻のある一度きりの予定。
    pub once: Option<chrono::NaiveDateTime>,
    /// `remind: YYYY-MM-DD`。時刻の無い一度きりの予定（終日）。
    /// 終日の予定は、amber が通知の時刻を決めず、当日に amber を開いた時点で通知するため、`once` と分ける。
    pub day: Option<chrono::NaiveDate>,
    /// `until: YYYY-MM-DD`。複数の日にわたる予定の最後の日（依頼 700）。開始は `remind:` に書く。
    /// 終日の予定にも、夜をまたぐ時刻付きの予定にも使う。
    pub until: Option<chrono::NaiveDate>,
    /// `until: YYYY-MM-DD HH:MM` の時刻の部分。終日の予定では `None` である。
    pub until_at: Option<chrono::NaiveTime>,
    /// `color: アンバー`。予定の色の名前（依頼 702）。名前はデスクトップ版の `CAL_COLORS` の 8 種類である。
    /// 値ではなく名前で持ち、後で色の値を調整しても、既存のノートに反映されるようにする。
    pub color: Option<String>,
    /// `alarm-who: 全員`。同期している全員の端末に通知するか（依頼 701）。
    /// 指定が無い場合は、自分の端末だけに通知する。
    pub alarm_all: bool,
    /// `alarm: 10分前`。何分前に通知するか（依頼 701）。指定が無い場合は `None`。
    pub alarm_min: Option<u32>,
    /// `repeat: weekly wed 09:00`。繰り返しの設定。
    pub every: Option<(Every, u32, u32)>,
    /// `last: YYYY-MM-DD`。繰り返しを最後に実行した日。
    /// 長く起動していなかった端末でも、実行していない日を計算できるように、ノートに書く。
    pub last: Option<chrono::NaiveDate>,
}

/// ノートの front matter から、予定と通知の設定を読む。読めない書き方の項目は、設定が無いものとして扱う。
pub fn remind(text: &str) -> Remind {
    let lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    remind_lines(&lines)
}

/// 「10分前」のような言葉を、何分前かの数に変換する（依頼 701）。知らない言葉の場合は `None` を返す。
/// ノートの front matter（`alarm:`）と、予定表のメモ欄（`#全員に通知:10分前`）の両方で使う。
pub fn alarm_minutes(word: &str) -> Option<u32> {
    let w = word.trim();
    ALARM_WORDS.iter().find(|(name, _)| *name == w).map(|(_, min)| *min)
}

/// 選択できるアラームの言葉と、何分前かの一覧（依頼 701・753）。
/// デスクトップ版と iPhone 版の選択肢が一致するように、画面の選択肢も同じ一覧から作成する。
pub const ALARM_WORDS: [(&str, u32); 5] = [
    ("5分前", 5),
    ("10分前", 10),
    ("30分前", 30),
    ("1時間前", 60),
    ("前日", 24 * 60),
];

/// 読み取り済みの行の front matter から、予定と通知の設定を読む。
/// 行を受け取り、呼び出し側が同じファイルを 2 回読まずに済むようにする（依頼 470）。
pub fn remind_lines(lines: &[String]) -> Remind {
    let f = front(lines);
    let mut out = Remind::default();

    if let Some(v) = f.fields.get("remind") {
        out.once = when(v);
        // 時刻が無い場合は、日付だけの終日の予定として読む（`day` のコメントを参照）。
        if out.once.is_none() {
            out.day = day(v.trim());
        }
    }
    if let Some(v) = f.fields.get("until") {
        // 時刻つきの場合は日付と時刻の両方を、日付だけの場合は日付だけを読む（依頼 700）。
        if let Some(t) = when(v) {
            out.until = Some(t.date());
            out.until_at = Some(t.time());
        } else {
            out.until = day(v.trim());
        }
    }
    if let Some(v) = f.fields.get("color") {
        let name = v.trim();
        if !name.is_empty() {
            out.color = Some(name.to_string());
        }
    }
    out.alarm_all = f.fields.get("alarm-who").is_some_and(|v| v.trim() == "全員");
    if let Some(v) = f.fields.get("alarm") {
        out.alarm_min = alarm_minutes(v);
    }
    if let Some(v) = f.fields.get("last") {
        out.last = day(v.trim());
    }
    if let Some(v) = f.fields.get("repeat") {
        let mut it = v.split_whitespace();
        let kind = it.next().unwrap_or("").to_ascii_lowercase();
        match kind.as_str() {
            "daily" => {
                if let Some((h, m)) = clock(it.next().unwrap_or("")) {
                    out.every = Some((Every::Daily, h, m));
                }
            }
            "weekly" => {
                let d = weekday(it.next().unwrap_or(""));
                if let (Some(d), Some((h, m))) = (d, clock(it.next().unwrap_or(""))) {
                    out.every = Some((Every::Weekly(d), h, m));
                }
            }
            "monthly" => {
                let d: Option<u32> = it.next().and_then(|s| s.parse().ok());
                if let (Some(d), Some((h, m))) = (d, clock(it.next().unwrap_or(""))) {
                    if (1..=31).contains(&d) {
                        out.every = Some((Every::Monthly(d), h, m));
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// `YYYY-MM-DD HH:MM` または `YYYY-MM-DDTHH:MM` を、日時として読む。
fn when(s: &str) -> Option<chrono::NaiveDateTime> {
    let s = s.trim();
    let (d, t) = s.split_once(['T', ' '])?;
    let d = day(d)?;
    let (h, m) = clock(t)?;
    d.and_hms_opt(h, m, 0)
}

fn day(s: &str) -> Option<chrono::NaiveDate> {
    let mut it = s.trim().split('-');
    let y: i32 = it.next()?.parse().ok()?;
    let m: u32 = it.next()?.parse().ok()?;
    let d: u32 = it.next()?.parse().ok()?;
    chrono::NaiveDate::from_ymd_opt(y, m, d)
}

fn clock(s: &str) -> Option<(u32, u32)> {
    let (h, m) = s.trim().split_once(':')?;
    let h: u32 = h.parse().ok()?;
    let m: u32 = m.parse().ok()?;
    (h < 24 && m < 60).then_some((h, m))
}

/// 曜日を読む。`mon`…`sun` と、日本語で入力する 1 文字の曜日（「月」…「日」）を受け付ける。
fn weekday(s: &str) -> Option<u32> {
    let s = s.trim().to_ascii_lowercase();
    let names = [
        ("mon", "月"), ("tue", "火"), ("wed", "水"), ("thu", "木"),
        ("fri", "金"), ("sat", "土"), ("sun", "日"),
    ];
    names.iter().position(|(en, ja)| s.starts_with(en) || s == *ja).map(|i| i as u32)
}

/// `last` の翌日から `today` までで、繰り返しを実行する日の一覧を返す。`today` も含む。
/// 長く開いていなかったノートで大量のファイルを作成しないように、32 件までにする。
pub fn due_since(
    every: Every,
    last: Option<chrono::NaiveDate>,
    today: chrono::NaiveDate,
) -> Vec<chrono::NaiveDate> {
    use chrono::Datelike;
    let from = match last {
        // 一度も実行していない場合は、今日から数える。今日が実行する日であれば今日も含める。
        None => today,
        Some(l) => l.succ_opt().unwrap_or(today),
    };
    let mut out = Vec::new();
    let mut d = from;
    while d <= today && out.len() < 32 {
        let hit = match every {
            Every::Daily => true,
            Every::Weekly(w) => d.weekday().num_days_from_monday() == w,
            Every::Monthly(day) => due_on(day, d),
        };
        if hit {
            out.push(d);
        }
        let Some(next) = d.succ_opt() else { break };
        d = next;
    }
    out
}

/// 保存フォルダのすべてのノートについて、期日の来た繰り返しを複製する（依頼 747）。
/// 繰り返しの無いノートは `remembered_full` の結果で判定し、ファイルを読み直さない。
pub fn catch_up_all(
    rows: &[crate::survey::Row],
    today: chrono::NaiveDate,
) -> anyhow::Result<Vec<PathBuf>> {
    let mut made = Vec::new();
    for r in rows {
        if r.is_dir || !r.path.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")) {
            continue;
        }
        let Some((_, plan)) = remembered_full(r) else { continue };
        if plan.every.is_none() {
            continue;
        }
        made.extend(catch_up(&r.path, today)?);
    }
    Ok(made)
}

/// 毎月の繰り返しを、日付 `d` に実行するかどうかを判定する。
/// 31 日を指定した繰り返しは、31 日の無い月では末日に実行する。
fn due_on(want: u32, d: chrono::NaiveDate) -> bool {
    use chrono::Datelike;
    d.day() == want.min(last_day(d.year(), d.month()))
}

fn last_day(year: i32, month: u32) -> u32 {
    let (y, m) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
    chrono::NaiveDate::from_ymd_opt(y, m, 1)
        .and_then(|d| d.pred_opt())
        .map(|d| chrono::Datelike::day(&d))
        .unwrap_or(28)
}

/// 検索に一致したノートと、結果に表示する行。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hit {
    pub path: std::path::PathBuf,
    /// 行番号。画面の表示と同じく 1 から数える。どの行にも一致しなかった場合は 0 とする。
    pub line: usize,
    pub text: String,
}

/// ノートのタイトル・タグ・本文の全体を検索し、1 つのノートにつき 1 件の結果を返す。
/// デスクトップ版の `/` の絞り込みと同じ `hits` を使うため、AND・OR・除外の指定ができる。
pub fn find(
    dir: &std::path::Path,
    query: &str,
    limit: usize,
    limits: crate::survey::Limits,
    stop: &std::sync::atomic::AtomicBool,
) -> Vec<Hit> {
    if query.trim().is_empty() {
        return Vec::new();
    }
    // 結果に表示する行を選ぶための語を集める。除外の語（`-`）は、一致したノートに無いため含めない。
    let words: Vec<String> = terms(query)
        .into_iter()
        .flatten()
        .filter(|t| !t.not)
        .map(|t| t.word)
        .collect();
    let (found, _) = list(dir, limits, stop);
    let mut out = Vec::new();
    for f in found {
        if out.len() >= limit || stop.load(std::sync::atomic::Ordering::Relaxed) {
            break;
        }
        let Ok(file) = crate::text::read(&f.note.path) else { continue };
        let body = file.lines.join("\n");
        let hay = format!("{}\n{}\n{}", f.note.title, f.note.tags.join(" "), body);
        if !hits(&hay, query) {
            continue;
        }
        let (line, text) = file
            .lines
            .iter()
            .enumerate()
            .find(|(_, l)| {
                let low = l.to_lowercase();
                words.iter().any(|w| low.contains(&w.to_lowercase()))
            })
            .map(|(i, l)| (i + 1, l.trim().to_string()))
            .unwrap_or((0, String::new()));
        out.push(Hit { path: f.note.path.clone(), line, text });
    }
    out
}

#[cfg(test)]
mod find_tests {
    use super::*;

    fn write(dir: &std::path::Path, name: &str, body: &str) {
        std::fs::write(dir.join(name), body).unwrap();
    }

    #[test]
    fn 本文とタグとタイトルから探す() {
        let d = tempfile::tempdir().unwrap();
        write(d.path(), "a.md", "---\ntitle: 段取り\ntags: [仕事]\n---\n明日は会議。\n");
        write(d.path(), "b.md", "# 買い物\n牛乳とパン\n");
        let stop = std::sync::atomic::AtomicBool::new(false);
        let lim = crate::survey::Limits::default();

        let r = find(d.path(), "会議", 20, lim, &stop);
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].text, "明日は会議。");
        assert_eq!(r[0].line, 5, "front matter を数えた行番号であること");

        // タイトルからも、タグからも見つかる。
        assert_eq!(find(d.path(), "段取り", 20, lim, &stop).len(), 1);
        assert_eq!(find(d.path(), "仕事", 20, lim, &stop).len(), 1);
    }

    #[test]
    fn and_と_or_で絞り込める() {
        let d = tempfile::tempdir().unwrap();
        write(d.path(), "a.md", "# 一\n牛乳とパン\n");
        write(d.path(), "b.md", "# 二\n牛乳だけ\n");
        let stop = std::sync::atomic::AtomicBool::new(false);
        let lim = crate::survey::Limits::default();
        // AND の場合は、両方の語を含むノートだけが見つかる。
        assert_eq!(find(d.path(), "牛乳 パン", 20, lim, &stop).len(), 1);
        // OR の場合は、どちらかの語を含む 2 つのノートが両方とも見つかる。
        assert_eq!(find(d.path(), "パン OR だけ", 20, lim, &stop).len(), 2);
    }

    #[test]
    fn 空の問いでは何も返さない() {
        let d = tempfile::tempdir().unwrap();
        write(d.path(), "a.md", "# 一\n本文\n");
        let stop = std::sync::atomic::AtomicBool::new(false);
        assert!(find(d.path(), "   ", 20, crate::survey::Limits::default(), &stop).is_empty());
    }
}
