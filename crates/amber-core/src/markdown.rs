//! Markdown の解釈を 1 か所で行うモジュール。デスクトップ版と iPhone 版の両方が使う。
//! 詳しい説明: docs/source-notes.ja.md

/// 同じ意味を持つ、ひと続きのテキスト。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Inline {
    Text(String),
    /// `` `code` ``。1 つの範囲であり、入れ子にはならない。
    Code(String),
    Bold(String),
    Italic(String),
    /// 太字と斜体の両方を指定したテキスト（アスタリスク 3 つで囲む）。
    /// `inline` は入れ子を解釈しないため、入れ子で表さず 1 つのバリアントにする。
    BoldItalic(String),
    Strike(String),
    Link {
        text: String,
        url: String,
    },
    /// 本文に何にも囲まれずに書かれた `https://…`（依頼 606）。押下すると開く。
    /// `Link` と分けるのは、書き戻す側（`inlineToMd`）が `[…](…)` に書き換えず、元の URL だけを戻すためである。
    Bare(String),
    /// `<span style="color:#rrggbb">…</span>`。インラインの記法のうち、HTML のタグで書くのは色だけである。
    /// Markdown に色の記法が無いためである。色として受け付けるのは、確認済みの 16 進の値だけである。
    Colored { text: String, color: String },
}

impl Inline {
    /// 記号を除いた文字列を返す。強調の種類が要らない、幅の計測や検索で使う。
    pub fn text(&self) -> &str {
        match self {
            Inline::Text(t)
            | Inline::Code(t)
            | Inline::Bold(t)
            | Inline::Italic(t)
            | Inline::BoldItalic(t)
            | Inline::Strike(t) => t,
            Inline::Link { text, .. } => text,
            Inline::Bare(t) => t,
            Inline::Colored { text, .. } => text,
        }
    }
}

/// 表の列の寄せ方。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
}

/// 1 行を、記法の要素とテキストに分割する。先頭から順に読み、入れ子は解釈しない。
/// 閉じていない記号はテキストのまま残す。対になっていないアスタリスクを文字として表示するためである。
pub fn inline(text: &str) -> Vec<Inline> {
    let chars: Vec<char> = text.chars().collect();
    let mut out: Vec<Inline> = Vec::new();
    let mut buf = String::new();
    let mut i = 0;
    while i < chars.len() {
        if let Some((token, next)) = TOKENS.iter().find_map(|f| f(&chars, i)) {
            if !buf.is_empty() {
                out.push(Inline::Text(std::mem::take(&mut buf)));
            }
            out.push(token);
            i = next;
            continue;
        }
        buf.push(chars[i]);
        i += 1;
    }
    if !buf.is_empty() {
        out.push(Inline::Text(buf));
    }
    out
}

/// inline が文字の位置ごとに試す記法。順番は判定の優先順位である（アスタリスク 3 つは 2 つより先）。
/// 一致した場合は、記法の要素と、記法の次の文字の位置を返す。
type Token = fn(&[char], usize) -> Option<(Inline, usize)>;
const TOKENS: [Token; 8] = [
    color_token, code_token, bold_italic_token, bold_token,
    strike_token, italic_token, bare_url_token, link_token,
];

// 色の span を読む。判定は `note::first_color` で行い、`note::spans` と共用する。
// デスクトップ版と iPhone 版で、色の解釈を一致させるためである。
fn color_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    if chars[i] != '<' {
        return None;
    }
    let rest: String = chars[i..].iter().collect();
    let (inner, color, took) = crate::note::first_color(&rest)?;
    Some((Inline::Colored { text: inner, color }, i + took))
}

// インラインコードを読む。バッククォートの中はすべて文字どおりに扱うため、強調の記号より先に判定する。
fn code_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    if chars[i] != '`' {
        return None;
    }
    let end = chars[i + 1..].iter().position(|&x| x == '`')?;
    Some((Inline::Code(chars[i + 1..i + 1 + end].iter().collect()), i + end + 2))
}

// 太字と斜体の同時指定（記号 3 つで囲む）を読む。閉じの記号が無い場合は None を返し、太字の判定に進む。
// 太字より先に判定する。後にすると太字が先に一致し、先頭にアスタリスクが 1 つ余って表示されるためである。
fn bold_italic_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    let c = chars[i];
    if !((c == '*' || c == '_') && i + 2 < chars.len() && chars[i + 1] == c && chars[i + 2] == c) {
        return None;
    }
    let end = close_run(chars, i, i + 3, c, 3)?;
    Some((Inline::BoldItalic(chars[i + 3..end].iter().collect()), end + 3))
}

// 太字（アスタリスク 2 つ、またはアンダースコア 2 つで囲んだテキスト）を読む。
fn bold_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    let c = chars[i];
    if !((c == '*' || c == '_') && i + 1 < chars.len() && chars[i + 1] == c) {
        return None;
    }
    let end = close_run(chars, i, i + 2, c, 2)?;
    Some((Inline::Bold(chars[i + 2..end].iter().collect()), end + 2))
}

// 取り消し線 ~~…~~
fn strike_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    if !(chars[i] == '~' && i + 1 < chars.len() && chars[i + 1] == '~') {
        return None;
    }
    let end = find_run(chars, i + 2, ['~', '~'])?;
    Some((Inline::Strike(chars[i + 2..end].iter().collect()), end + 2))
}

// 斜体 *…* または _…_。記号の直後が空白の場合は除外する。
// `a * b * c` の途中が強調にならないようにするため。
fn italic_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    let c = chars[i];
    if c != '*' && c != '_' {
        return None;
    }
    let end = close_run(chars, i, i + 1, c, 1)?;
    let inner: String = chars[i + 1..end].iter().collect();
    if inner.is_empty() || inner.starts_with(' ') {
        return None;
    }
    Some((Inline::Italic(inner), end + 1))
}

// 何にも囲まれていない `https://…` を、押下すると開くリンクとして読む（依頼 606）。
// URL は `url_stop` の文字で終える。句点や閉じ括弧まで含めると、リンク先を開けないためである。
fn bare_url_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    let c = chars[i];
    if !((c == 'h' || c == 'H') && starts_url(chars, i)) {
        return None;
    }
    let mut end = i;
    while end < chars.len() && !url_stop(chars[end]) {
        end += 1;
    }
    // 末尾の句読点は、たいてい文の一部であるため、URL から除く（`…example.com.` の `.`）。
    while end > i && matches!(chars[end - 1], '.' | ',' | '、' | '。' | '!' | '?' | ':' | ';') {
        end -= 1;
    }
    let url: String = chars[i..end].iter().collect();
    // `https://` だけのような中身の無いものは、ただの文字列として扱う。
    if url.len() > 8 && safe_url(&url).is_some() {
        return Some((Inline::Bare(url), end));
    }
    None
}

// リンク [テキスト](url)
fn link_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    if chars[i] != '[' {
        return None;
    }
    let close = chars[i + 1..].iter().position(|&x| x == ']')?;
    let after = i + 1 + close + 1;
    if chars.get(after) != Some(&'(') {
        return None;
    }
    let paren = chars[after + 1..].iter().position(|&x| x == ')')?;
    let link = Inline::Link {
        text: chars[i + 1..i + 1 + close].iter().collect(),
        url: chars[after + 1..after + 1 + paren].iter().collect(),
    };
    Some((link, after + 1 + paren + 1))
}

/// `at` の位置から `http://` か `https://` が始まっているかを判定する。直前が文字の場合は開始としない。
/// `xhttps://…` や、`[テキスト](url)` の中の URL をリンクとして 2 回読み取らないためである。
fn starts_url(chars: &[char], at: usize) -> bool {
    if at > 0 {
        let before = chars[at - 1];
        if before.is_alphanumeric() || before == '/' || before == '(' {
            return false;
        }
    }
    let rest: String = chars[at..].iter().take(8).collect();
    let low = rest.to_ascii_lowercase();
    low.starts_with("https://") || low.starts_with("http://")
}

/// URL の終わりとする文字かを判定する。対象は、空白と、日本語の文で URL の後ろに来る文字である。
fn url_stop(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '<' | '>' | '"' | '`' | '｜' | '|' | '、' | '。' | '）' | ')' | '］' | ']'
                | '」' | '』' | '＞' | '　'
        )
}

/// `_` を強調の記号として扱うかを判定する。語の中（前後が文字か数字）の `_` は扱わない（CommonMark の決まり）。
/// `open` と `close` は開きと閉じの記号の先頭の位置、`run` は記号の長さである（依頼 666）。
fn uscore_ok(chars: &[char], open: usize, close: usize, run: usize) -> bool {
    let before = if open == 0 { None } else { Some(chars[open - 1]) };
    let after = chars.get(close + run).copied();
    !before.is_some_and(char::is_alphanumeric) && !after.is_some_and(char::is_alphanumeric)
}

/// 閉じの記号を探す。`_` の場合は、語の中にある記号を読み飛ばして、次を探す。
/// 読み飛ばさずに終えると、`_強調_ と MAX_LEN` のような文で、手前の強調が失われるためである。
fn close_run(chars: &[char], open: usize, from: usize, mark: char, run: usize) -> Option<usize> {
    let mut at = from;
    loop {
        let end = match run {
            3 => find_run3(chars, at, mark)?,
            2 => find_run(chars, at, [mark, mark])?,
            _ => at + chars[at..].iter().position(|&x| x == mark)?,
        };
        if mark != '_' || uscore_ok(chars, open, end, run) {
            return Some(end);
        }
        at = end + 1;
    }
}

/// `from` 以降で、`mark` が 3 文字続く箇所の開始位置を返す。
fn find_run3(chars: &[char], from: usize, mark: char) -> Option<usize> {
    let mut i = from;
    while i + 2 < chars.len() {
        if chars[i] == mark && chars[i + 1] == mark && chars[i + 2] == mark {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// `from` 以降で、`marker` が 2 文字続く箇所の開始位置を返す。
fn find_run(chars: &[char], from: usize, marker: [char; 2]) -> Option<usize> {
    let mut i = from;
    while i + 1 < chars.len() {
        if chars[i] == marker[0] && chars[i + 1] == marker[1] {
            return Some(i);
        }
        i += 1;
    }
    None
}

// ---- ブロックの判定 ----
//
// どの関数も、1 行について 1 つのことだけを判定する。

/// 見出しのアンカーを作成する。GitHub と同じく、小文字にし、空白をハイフンにし、記号を除く。日本語は残す。
/// 連続するハイフンはまとめない。まとめると、GitHub 向けに書かれたリンクと一致しなくなるためである。
pub fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.trim().chars() {
        if c.is_whitespace() {
            out.push('-');
        } else if c.is_alphanumeric() || c == '-' || c == '_' {
            out.extend(c.to_lowercase());
        }
        // それ以外の文字（`.`・`(`・`:`・絵文字など）は、GitHub と同じように除く。
    }
    out
}

pub fn heading(line: &str) -> Option<(usize, String)> {
    let t = line.trim_start();
    let hashes = t.chars().take_while(|c| *c == '#').count();
    if hashes == 0 || hashes > 6 {
        return None;
    }
    let rest = t[hashes..].trim_start();
    // `#hashtag` は見出しではない。見出しは `#` の後ろに空白がある行だけである。
    if rest.len() == t.len() - hashes {
        return None;
    }
    Some((hashes, rest.to_string()))
}

/// `---`・`***`・`___` が単独で置かれた行（水平線）かを判定する。
pub fn is_rule(line: &str) -> bool {
    let t = line.trim();
    t.len() >= 3 && (t.chars().all(|c| c == '-') || t.chars().all(|c| c == '*') || t.chars().all(|c| c == '_'))
}

/// コードブロックの開始の行から言語を読む。言語の指定が無い場合は `Some("")` を返す。
/// 開始の記号は、GFM と同じく、3 つ以上のバッククォートか `~` とする。
pub fn fence_lang(line: &str) -> Option<String> {
    let t = line.trim_start();
    for mark in ["```", "~~~"] {
        if let Some(rest) = t.strip_prefix(mark) {
            // 記号を 4 つ以上書いたフェンスもあるため、続く記号をすべて除いてから言語を読む。
            let rest = rest.trim_start_matches(mark.chars().next().unwrap());
            return Some(rest.trim().to_string());
        }
    }
    None
}

/// リストの項目を読む。`- もの`・`1. もの` から `(記号, 中身, インデント)` を返す。
pub fn list_item(raw: &str) -> Option<(String, String, usize)> {
    let indent = raw.len() - raw.trim_start().len();
    let t = raw.trim_start();
    for m in ["- ", "* ", "+ "] {
        if let Some(rest) = t.strip_prefix(m) {
            return Some(("•".to_string(), rest.to_string(), indent));
        }
    }
    let digits = t.chars().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 {
        let after = &t[digits..];
        for m in [". ", ") "] {
            if let Some(rest) = after.strip_prefix(m) {
                return Some((format!("{}{}", &t[..digits], m.trim_end()), rest.to_string(), indent));
            }
        }
    }
    None
}

/// チェックボックスの項目を読む。`[ ] やること`・`[x] やったこと` から `(済んだか, 中身)` を返す。
pub fn task_item(text: &str) -> Option<(bool, String)> {
    let t = text.trim_start();
    for (mark, done) in [("[ ] ", false), ("[x] ", true), ("[X] ", true)] {
        if let Some(rest) = t.strip_prefix(mark) {
            return Some((done, rest.to_string()));
        }
    }
    None
}

/// `| --- | :-: |` のような、表のヘッダー行の下に来る区切り行かを判定する。
pub fn is_table_separator(line: &str) -> bool {
    let t = line.trim();
    if !t.contains('-') || !t.starts_with('|') {
        return false;
    }
    t.trim_matches('|')
        .split('|')
        .all(|c| {
            let c = c.trim();
            !c.is_empty() && c.chars().all(|ch| ch == '-' || ch == ':')
        })
}

/// `| a | b |` の行をセルに分ける。
pub fn split_cells(line: &str) -> Vec<String> {
    line.trim()
        .trim_matches('|')
        .split('|')
        .map(|c| c.trim().to_string())
        .collect()
}

/// 区切り行のセルから列の寄せ方を読む。`:-:` は中央、`--:` は右、それ以外は左とする。
pub fn cell_align(sep: &str) -> Align {
    let s = sep.trim();
    match (s.starts_with(':'), s.ends_with(':')) {
        (true, true) => Align::Center,
        (false, true) => Align::Right,
        _ => Align::Left,
    }
}

// HTML への描画。デスクトップ版と iPhone 版の表示画面が使う。
// 外部から来たファイルの中身を実行しないように、テキストはすべてエスケープする。

/// そのままではマークアップとして解釈される 5 文字をエスケープする。
fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// `href` に入れてよい URL（http・https・mailto・相対パス）だけを返す。
/// `javascript:` などは攻撃に使われるため、リンクにせずテキストとして表示する。
fn safe_url(url: &str) -> Option<String> {
    let u = url.trim();
    let lower = u.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") {
        return Some(esc(u));
    }
    // 相対パスはスキームを持たない。最初のスラッシュより前にコロンがあるもの（`foo:bar` など）は、
    // スキームの付いた URL の可能性があるため、リンクにしない。
    let scheme_ish = u.split('/').next().unwrap_or("").contains(':');
    if !scheme_ish && !u.is_empty() {
        return Some(esc(u));
    }
    None
}

/// 段落の 1 行から前後の半角空白と tab を除き、行末の改行マーク（空白 2 つか `\`）を制御文字に置き換えて返す。
/// 行頭の全角空白は、利用者が入力したインデントのため残す。
fn mark_break(line: &str) -> String {
    let head = line.trim_start_matches([' ', '\t']);
    let body = head.trim_end_matches([' ', '\t']);
    // `\` が 2 つ以上並んでいる場合、最後の 1 つはエスケープされた `\` であり、
    // 改行マークではない。そのため、`\` の数が奇数の場合だけ改行マークとして扱う。
    let slashes = body.len() - body.trim_end_matches('\\').len();
    if slashes % 2 == 1 {
        return format!("{}\u{2}", &body[..body.len() - 1]);
    }
    if head.len() >= body.len() + 2 {
        return format!("{body}\u{1}");
    }
    body.to_string()
}

/// 段落の中の改行を `<br>` にする。改行マークがあった箇所は、マークの種類を `data-hard` に記録する。
/// 空白でつながないのは、表示画面から書き戻す際に、改行が失われるためである（`PAPER.ja.md` 六章）。
fn breaks(html: &str) -> String {
    html.replace("\u{1}\n", "<br data-hard=\"  \">")
        .replace("\u{2}\n", "<br data-hard=\"\\\">")
        .replace('\n', "<br>")
}

fn inline_html(text: &str) -> String {
    let mut out = String::new();
    for piece in inline(text) {
        match piece {
            Inline::Text(t) => out.push_str(&esc(&t)),
            Inline::Code(t) => {
                out.push_str("<code>");
                out.push_str(&esc(&t));
                out.push_str("</code>");
            }
            Inline::Bold(t) => {
                out.push_str("<strong>");
                out.push_str(&esc(&t));
                out.push_str("</strong>");
            }
            Inline::Italic(t) => {
                out.push_str("<em>");
                out.push_str(&esc(&t));
                out.push_str("</em>");
            }
            Inline::BoldItalic(t) => {
                out.push_str("<strong><em>");
                out.push_str(&esc(&t));
                out.push_str("</em></strong>");
            }
            Inline::Strike(t) => {
                out.push_str("<del>");
                out.push_str(&esc(&t));
                out.push_str("</del>");
            }
            // 色の値は 16 進 6 桁と確認済みのため、style 属性にそのまま書き出せる。
            // 色の内側の記号は、1 段だけ解釈する（依頼 633）。OneNote の表の見出しは、色の中に太字があるためである。
            Inline::Colored { text, color } => {
                out.push_str(&format!(
                    "<span style=\"color:{color}\">{}</span>",
                    inline_html(&text)
                ));
            }
            Inline::Link { text, url } => match safe_url(&url) {
                Some(href) => {
                    out.push_str(&format!("<a href=\"{href}\">{}</a>", esc(&text)));
                }
                // リンクにできない URL の場合は、表示する文字列だけを、クリックできないテキストとして出力する。
                None => out.push_str(&esc(&text)),
            },
            // `data-bare` は、書き戻す側（`inlineToMd`）が参照する目印である。
            // 目印がある場合は `[…](…)` にせず URL だけを戻すため、ファイルの内容が変わらない。
            Inline::Bare(url) => match safe_url(&url) {
                Some(href) => out.push_str(&format!(
                    "<a href=\"{href}\" data-bare=\"1\">{}</a>",
                    esc(&url)
                )),
                None => out.push_str(&esc(&url)),
            },
        }
    }
    out
}

/// 書式のボタンの処理。選択された文字列を受け取り、置き換えた文字列を返す。
/// 位置で受け取らないのは、JS（UTF-16 の単位）と Rust（文字数）で、絵文字の数え方が異なるためである。
pub mod marks {
    /// 記号で囲む。既に囲まれている場合は外す。誤って押下した場合に、もう一度押下して戻せるようにするためである。
    pub fn wrap(text: &str, mark: &str) -> String {
        if mark.is_empty() {
            return text.to_string();
        }
        // 選択が無い場合は記号だけを置く。記号のあいだにカーソルを置いて入力できるようにするため。
        if text.is_empty() {
            return format!("{mark}{mark}");
        }
        if let Some(inner) = text
            .strip_prefix(mark)
            .and_then(|t| t.strip_suffix(mark))
            .filter(|_| text.len() >= mark.len() * 2)
        {
            return inner.to_string();
        }
        format!("{mark}{text}{mark}")
    }

    /// 1 行を、インデント・引用の記号・本文に分ける。インデントは半角の空白と tab だけとする。
    /// 全角空白は利用者が入力した文字のため、本文に含める（`PAPER.ja.md` 6章の乙・依頼 774）。
    fn parts(l: &str) -> (&str, &str, &str) {
        let rest = l.trim_start_matches([' ', '\t']);
        let indent = &l[..l.len() - rest.len()];
        if let Some(b) = rest.strip_prefix('>') {
            let body = b.strip_prefix(' ').unwrap_or(b);
            return (indent, &rest[..rest.len() - body.len()], body);
        }
        (indent, "", rest)
    }

    /// 本文の先頭の、箇条書きの記号とチェックボックスを読む。`(記号, チェックボックス, 中身)` を返す。
    fn item(body: &str) -> Option<(&str, &str, &str)> {
        let len = if ["- ", "* ", "+ "].iter().any(|m| body.starts_with(m)) {
            2
        } else {
            let d = body.chars().take_while(|c| c.is_ascii_digit()).count();
            if d == 0 || !(body[d..].starts_with(". ") || body[d..].starts_with(") ")) {
                return None;
            }
            d + 2
        };
        let (mark, rest) = body.split_at(len);
        for b in ["[ ] ", "[x] ", "[X] "] {
            if let Some(r) = rest.strip_prefix(b) {
                return Some((mark, &rest[..b.len()], r));
            }
        }
        Some((mark, "", rest))
    }

    /// 番号の記号か（`1. `・`2) `）を返す。
    fn numbered(mark: &str) -> bool {
        mark.starts_with(|c: char| c.is_ascii_digit())
    }

    /// 表の行（`| 掃除 | 片づけ |`）かを判定する。表の行には、行頭の記号を付けない（依頼 773）。
    /// 行頭に記号を付けると、記号を付けた行が表から外れ、表が 2 つに分かれるためである。
    fn is_row(body: &str) -> bool {
        body.trim_start().starts_with('|')
    }

    /// 注記のラベルの行（`> [!NOTE]`）かを返す。
    fn is_label(l: &str) -> bool {
        super::alert_kind(l.trim()).is_some()
    }

    /// 見出しの記号と全角空白のインデントを外した本文を返す。1 行は見出しか項目のどちらか一つにするためである。
    /// 外さないと `- # 見出し` や `　- インデント` になる（`PAPER.ja.md` 6章の丙・依頼 774）。
    fn plain(body: &str) -> &str {
        let body = match super::heading(body) {
            Some(_) => body.trim_start_matches('#').trim_start(),
            None => body,
        };
        body.trim_start_matches('\u{3000}')
    }

    /// 行頭に記号を付ける。すべての行に付いている場合は外し、1 つでも無い場合は全行に付ける。
    /// 別の種類の行頭の記号は、先に外す。結果を表示画面と同じにするためである（`PAPER.ja.md` 6章の丙・依頼 774）。
    pub fn prefix(text: &str, mark: &str) -> String {
        #[derive(PartialEq, Clone, Copy)]
        enum Kind {
            Quote,
            Bullet,
            Number,
            Check,
            Other,
        }
        let kind = match mark {
            "> " => Kind::Quote,
            "- [ ] " => Kind::Check,
            "- " | "* " | "+ " => Kind::Bullet,
            m if numbered(m) => Kind::Number,
            _ => Kind::Other,
        };
        let lines: Vec<&str> = text.split('\n').collect();
        // 空行・表の行・注記のラベルは、記号を付ける対象から除き、数にも入れない。
        // 数に入れると、空行が 1 行あるだけで、記号を外せなくなるためである。
        let target = |l: &str| !l.trim().is_empty() && !is_row(parts(l).2) && !is_label(l);
        let has = |l: &str| -> bool {
            let (_, q, body) = parts(l);
            match kind {
                Kind::Quote => !q.is_empty(),
                Kind::Bullet => item(body).is_some_and(|(m, _, _)| !numbered(m)),
                Kind::Number => item(body).is_some_and(|(m, _, _)| numbered(m)),
                Kind::Check => item(body).is_some_and(|(_, b, _)| !b.is_empty()),
                Kind::Other => l.trim_start().starts_with(mark),
            }
        };
        let live: Vec<&str> = lines.iter().copied().filter(|l| target(l)).collect();
        // 対象の行が無い場合（表の行だけを選択した場合など）は、何もしない。
        if live.is_empty() {
            return text.to_string();
        }
        let all = live.iter().all(|l| has(l));

        let mut n = 0usize;
        let mut out: Vec<String> = Vec::new();
        for l in &lines {
            if is_label(l) {
                // 注記を外す場合は、ラベルの行も削除する（依頼 771）。ラベルだけが残ると、中身の無い注記になるためである。
                if (kind == Kind::Quote && all) || kind == Kind::Check {
                    continue;
                }
                out.push(l.to_string());
                continue;
            }
            if !target(l) {
                out.push(l.to_string());
                continue;
            }
            let (indent, q, body) = parts(l);
            let line = match kind {
                Kind::Quote if all => format!("{indent}{body}"),
                Kind::Quote => match item(body) {
                    // 項目は記号を外し、入れ子の項目はいちばん外側へ出してから引用にする（依頼 774）。
                    Some((_, _, rest)) => format!("> {rest}"),
                    None => format!("{indent}> {body}"),
                },
                Kind::Bullet | Kind::Number if all => {
                    let rest = item(body).map(|(_, _, r)| r).unwrap_or(body);
                    format!("{indent}{q}{rest}")
                }
                // 一覧にする場合は、チェックボックスを残したまま記号だけを替え（`1. [x] やった`）、
                // 引用・注記の中の行は引用の中に残す（`> - 引用の行`）。
                Kind::Bullet | Kind::Number => {
                    n += 1;
                    let m = if kind == Kind::Number { format!("{n}. ") } else { mark.to_string() };
                    match item(body) {
                        Some((_, b, rest)) => format!("{indent}{q}{m}{b}{rest}"),
                        None => format!("{indent}{q}{m}{}", plain(body)),
                    }
                }
                // チェックリストは、項目ならチェックボックスだけを付け外しする（`2. [ ] 二番`・`- やること`）。
                Kind::Check if all => match item(body) {
                    Some((m, _, rest)) => format!("{indent}{q}{m}{rest}"),
                    None => l.to_string(),
                },
                Kind::Check => match item(body) {
                    Some((_, b, _)) if !b.is_empty() => l.to_string(),
                    Some((m, _, rest)) => format!("{indent}{q}{m}[ ] {rest}"),
                    // 引用・注記の行は外へ出す（表示画面の `checkLine` と同じ）。
                    None => format!("- [ ] {}", plain(body)),
                },
                Kind::Other => {
                    let body = strip_any(l.trim_start());
                    let indent = &l[..l.len() - l.trim_start().len()];
                    if all {
                        format!("{indent}{body}")
                    } else {
                        format!("{indent}{mark}{body}")
                    }
                }
            };
            out.push(line);
        }
        out.join("\n")
    }

    /// 行頭に付いている記号を、種類を問わず外す。
    fn strip_any(t: &str) -> &str {
        for m in ["- [ ] ", "- [x] ", "- [X] ", "> ", "- ", "* ", "+ "] {
            if let Some(r) = t.strip_prefix(m) {
                return r;
            }
        }
        let d = t.chars().take_while(|c| c.is_ascii_digit()).count();
        if d > 0 {
            if let Some(r) = t[d..].strip_prefix(". ") {
                return r;
            }
        }
        t
    }

    /// 見出しにする行を、`(インデント, 引用の記号, 見出しの深さ, 本文)` に分ける。
    /// 項目の記号と、項目のインデントは外す。引用の記号は残す（`PAPER.ja.md` 6章の丙・依頼 774）。
    fn head_parts(l: &str) -> (&str, &str, usize, &str) {
        let (indent, q, body) = parts(l);
        let (indent, body) = match item(body) {
            Some((_, _, rest)) => ("", rest),
            None => (indent, body),
        };
        let body = body.trim_start_matches('\u{3000}');
        match super::heading(body) {
            Some((n, _)) => (indent, q, n, body.trim_start_matches('#').trim_start()),
            None => (indent, q, 0, body),
        }
    }

    /// 見出しにしない行（空行・表の行・注記のラベル）かを返す。
    fn not_head(l: &str) -> bool {
        l.trim().is_empty() || is_row(parts(l).2) || is_label(l)
    }

    /// 見出しの深さを `n` にする。`0` の場合は見出しをやめる。
    /// [`deepen`] と分けるのは、キーボードから 1 回のキー入力で、深さを直接指定するためである。
    pub fn level(text: &str, n: usize) -> String {
        text.split('\n')
            .map(|l| {
                if not_head(l) {
                    return l.to_string();
                }
                let (indent, q, _, body) = head_parts(l);
                if n == 0 {
                    return format!("{indent}{q}{body}");
                }
                format!("{indent}{q}{} {body}", "#".repeat(n.min(6)))
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// 見出しを 1 段深くする。`#` → `##` → `###` → 見出しなし、の順に変わる。
    /// 1 つのボタンで、見出しのすべての深さを選択できるようにするためである。
    pub fn deepen(text: &str) -> String {
        text.split('\n')
            .map(|l| {
                if not_head(l) {
                    return l.to_string();
                }
                let (indent, q, n, body) = head_parts(l);
                if body.is_empty() && n == 0 {
                    return l.to_string();
                }
                match n {
                    0 => format!("{indent}{q}# {body}"),
                    1 => format!("{indent}{q}## {body}"),
                    2 => format!("{indent}{q}### {body}"),
                    _ => format!("{indent}{q}{body}"),
                }
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    /// `at` 行目（0 から数える）を含むブロックの、最後の行の番号を返す。表と水平線を挿入する位置に使う（依頼 772）。
    /// ブロックは空行までとし、見出しは 1 行、コードブロックと front matter は閉じる行までとする。
    pub fn block_end(text: &str, at: usize) -> usize {
        let lines: Vec<&str> = text.split('\n').collect();
        let at = at.min(lines.len().saturating_sub(1));
        let owned: Vec<String> = lines.iter().map(|s| s.to_string()).collect();
        let head = crate::note::front(&owned).lines;
        if at < head {
            return head - 1;
        }
        let mut i = head;
        while i <= at {
            if super::fence_lang(lines[i]).is_some() {
                let mut j = i + 1;
                while j < lines.len() && super::fence_lang(lines[j]).is_none() {
                    j += 1;
                }
                let end = j.min(lines.len() - 1);
                if at <= end {
                    return end;
                }
                i = end + 1;
                continue;
            }
            i += 1;
        }
        if lines[at].trim().is_empty() || super::heading(lines[at]).is_some() {
            return at;
        }
        let mut e = at;
        while e + 1 < lines.len() {
            let next = lines[e + 1];
            if next.trim().is_empty() || super::heading(next).is_some() || super::fence_lang(next).is_some() {
                break;
            }
            e += 1;
        }
        e
    }
}

/// 埋め込んだマーカー（`\u{1}` 行番号 `\u{2}`）を、直後の開始タグの `data-line`・`data-span` 属性に変える。
/// 行数は次のマーカーまでとする。出力の無い行（空行など）のマーカーは削除する。
fn stamps(raw: &str, total: usize) -> String {
    // 最初に、(マーカーの位置, 行番号, マーカーの長さ) を集める。
    let mut marks: Vec<(usize, usize, usize)> = Vec::new();
    let b = raw.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == 1 {
            if let Some(end) = raw[i..].find('\u{2}') {
                let n: usize = raw[i + 1..i + end].parse().unwrap_or(0);
                marks.push((i, n, end + 1));
                i += end + 1;
                continue;
            }
        }
        i += 1;
    }

    let mut out = String::with_capacity(raw.len());
    let mut cut = 0;
    for (k, &(at, line, len)) in marks.iter().enumerate() {
        out.push_str(&raw[cut..at]);
        cut = at + len;
        // 次のマーカーの行番号との差が、ブロックの行数である。
        let next = marks.get(k + 1).map(|m| m.1).unwrap_or(total);
        let span = next.saturating_sub(line).max(1);
        // 終了タグは読み飛ばし、次の開始タグに属性を挿入する。
        // 箇条書きの 2 つ目以降の項目では、マーカーの直後に、前の項目の `</li>` が来るためである。
        let rest = &raw[cut..];
        let mut j = 0;
        loop {
            let r = &rest[j..];
            j += r.len() - r.trim_start().len();
            let r = &rest[j..];
            if r.starts_with("</") {
                match r.find('>') {
                    Some(p) => {
                        j += p + 1;
                        continue;
                    }
                    None => break,
                }
            }
            break;
        }
        if rest[j..].starts_with('<') && !rest[j..].starts_with("</") {
            if let Some(p) = rest[j..].find('>') {
                out.push_str(&rest[..j + p]);
                out.push_str(&format!(" data-line=\"{line}\" data-span=\"{span}\""));
                cut += j + p;
            }
        }
    }
    out.push_str(&raw[cut..]);
    out
}

/// 行全体が `<details>` の開始タグかを判定する。
/// `<details open>` の場合は、初めから開いた状態で表示する。
pub fn is_details_open(t: &str) -> bool {
    let t = t.trim();
    t == "<details>" || (t.starts_with("<details ") && t.ends_with('>'))
}

/// `> [!NOTE]` の 1 行から、注記の種類を返す。GitHub が表示できる 5 種類だけを受け付ける。
/// 種類を増やすと、同じノートが GitHub で正しく表示されないためである。
pub fn alert_kind(t: &str) -> Option<String> {
    let rest = t.strip_prefix('>')?.trim_start();
    let inner = rest.strip_prefix("[!")?.strip_suffix(']')?;
    let k = inner.to_ascii_lowercase();
    matches!(k.as_str(), "note" | "tip" | "important" | "warning" | "caution").then_some(k)
}

/// Markdown を HTML として描画する。行単位で処理する。
pub fn to_html(lines: &[String]) -> String {
    render(lines, true)
}

/// Markdown を HTML にする。`stamp` が真の場合は、各ブロックに元のファイルの行番号と行数を付ける。
/// 引用や注記の中で呼び出す場合は付けない。切り出した後の行番号は、ファイルの行番号と異なるためである。
fn render(lines: &[String], stamp: bool) -> String {
    let mut o = Html { html: String::new(), open: Vec::new(), li: false, inner: !stamp };
    // front matter を読み飛ばす。タイトルとタグは、表示画面が本文とは別に表示するためである。
    // 先頭の `---` が front matter か水平線かは、`note::front` が判断する。
    let mut i = crate::note::front(lines).lines;
    while i < lines.len() {
        if stamp {
            o.html.push('\u{1}');
            o.html.push_str(&i.to_string());
            o.html.push('\u{2}');
        }
        i = match BLOCKS.iter().find_map(|b| b(&mut o, lines, i)) {
            Some(next) => next,
            None => paragraph(&mut o, lines, i),
        };
    }
    o.close_lists();
    if stamp {
        return stamps(&o.html, lines.len());
    }
    o.html
}

/// render が段落より先に試すブロック。順番は判定の優先順位である（水平線はリストより先）。
type BlockWriter = fn(&mut Html, &[String], usize) -> Option<usize>;
const BLOCKS: [BlockWriter; 10] = [
    code_block, blank_line, rule_block, heading_block, table_block,
    image_block, details_block, alert_block, quote_block, list_block,
];

/// render が組み立てる HTML と、開いているリストの状態。
struct Html {
    html: String,
    // 開いているリストの階層を、（インデント, 番号付きか）の組で持つ。
    // 番号付きのリストは `<ol>` で出力し、閉じるタグも番号付きかどうかで選ぶ。
    open: Vec<(usize, bool)>,

    // 引用・注記・折りたたみの中かどうか。行番号を付けないため、画像の行には元の文字を持たせる。
    inner: bool,

    // 最も内側の開いているリストに、閉じていない項目があるかを表す。
    // 項目は、入れ子のリストを `<li>` の中に入れるため、次の項目かリストの終わりまで開いたままにする。
    li: bool,
}

impl Html {
    /// 開いているリストをすべて閉じる。リストの項目でない行は、すべてのリストを終わらせるためである。
    fn close_lists(&mut self) {
        let html = &mut self.html;
        while let Some((_, ord)) = self.open.pop() {
            if self.li {
                html.push_str("</li>\n");
            }
            html.push_str(if ord { "</ol>\n" } else { "</ul>\n" });
            self.li = !self.open.is_empty();
        }
        self.li = false;
    }

    /// インデントが indent より深いリストを閉じる。同じ深さの項目も閉じる。
    fn close_lists_to(&mut self, indent: usize) {
        let html = &mut self.html;
        while self.open.last().is_some_and(|(d, _)| *d > indent) {
            if self.li {
                html.push_str("</li>\n");
            }
            let (_, ord) = self.open.pop().unwrap();
            html.push_str(if ord { "</ol>\n" } else { "</ul>\n" });
            // 閉じたリストを入れ子として含む親の項目は、まだ開いている。
            self.li = !self.open.is_empty();
        }
        if self.li && !self.open.is_empty() {
            html.push_str("</li>\n");
            self.li = false;
        }
    }
}

/// コードブロックを出力する。該当しない行では何も出力せず None を返す。
fn code_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    // コードブロックは、閉じるフェンスまでの内容をそのまま取り込む。
    if let Some(lang) = fence_lang(raw) {
        o.close_lists();
        let mut body = String::new();
        i += 1;
        while i < lines.len() && fence_lang(&lines[i]).is_none() {
            body.push_str(&esc(&lines[i]));
            body.push('\n');
            i += 1;
        }
        i += 1; // 閉じるフェンスの行を読み飛ばす。
        let class = if lang.is_empty() {
            String::new()
        } else {
            format!(" class=\"language-{}\"", esc(&lang))
        };
        o.html.push_str(&format!("<pre><code{class}>{body}</code></pre>\n"));
        return Some(i);
    }
    None
}

/// 空行で、開いているリストを閉じる。該当しない行では何も出力せず None を返す。
fn blank_line(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    if t.is_empty() {
        o.close_lists();
        i += 1;
        return Some(i);
    }
    None
}

/// 水平線を出力する。該当しない行では何も出力せず None を返す。
fn rule_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    if is_rule(raw) {
        o.close_lists();
        // 水平線の書き方（`---`・`***`・`___`）を記録する。
        // 1 つの形にまとめると、テキストに戻す際に、利用者の書いた行が書き換わるためである。
        o.html.push_str(&format!("<hr data-mark=\"{}\">\n", esc(t)));
        i += 1;
        return Some(i);
    }
    None
}

/// 見出しを出力する。該当しない行では何も出力せず None を返す。
fn heading_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    if let Some((level, text)) = heading(raw) {
        o.close_lists();
        // 見出しにアンカーを付ける。同じファイルの中のリンク（`[…](#usage)`）で移動できるようにするためである。
        o.html.push_str(&format!(
            "<h{level} id=\"{}\">{}</h{level}>\n",
            slug(&text),
            inline_html(&text)
        ));
        i += 1;
        return Some(i);
    }
    None
}

/// 表を出力する。該当しない行では何も出力せず None を返す。
fn table_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // 表は、ヘッダー行・区切り行と、続く `|` で始まる行からなる。
    if t.starts_with('|') && i + 1 < lines.len() && is_table_separator(&lines[i + 1]) {
        o.close_lists();
        let head = split_cells(raw);
        let aligns: Vec<Align> = split_cells(&lines[i + 1]).iter().map(|c| cell_align(c)).collect();
        let at = |n: usize| match aligns.get(n).copied().unwrap_or_default() {
            Align::Left => "",
            Align::Center => " style=\"text-align:center\"",
            Align::Right => " style=\"text-align:right\"",
        };
        // 区切り行のセルを、元のテキストのまま `data-sep` に保持する。
        // `Align` から戻すと、`:---` が `---` になり、利用者の書いた行が書き換わるためである。
        let seps = split_cells(&lines[i + 1]);
        let sep = |n: usize| {
            seps.get(n)
                .map(|c| format!(" data-sep=\"{}\"", esc(c.trim())))
                .unwrap_or_default()
        };
        o.html.push_str("<table>\n<thead><tr>");
        for (n, c) in head.iter().enumerate() {
            o.html.push_str(&format!("<th{}{}>{}</th>", at(n), sep(n), inline_html(c)));
        }
        o.html.push_str("</tr></thead>\n<tbody>\n");
        i += 2;
        while i < lines.len() && lines[i].trim().starts_with('|') {
            o.html.push_str("<tr>");
            for (n, c) in split_cells(&lines[i]).iter().enumerate() {
                o.html.push_str(&format!("<td{}>{}</td>", at(n), inline_html(c)));
            }
            o.html.push_str("</tr>\n");
            i += 1;
        }
        o.html.push_str("</tbody>\n</table>\n");
        return Some(i);
    }
    None
}

/// 画像だけの行を出力する。該当しない行では何も出力せず None を返す。
fn image_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // 行全体が画像の場合は、画像として出力する。判定は `note::lone_image` で行う。
    // iPhone 版とデスクトップ版で、画像として表示する行を一致させるためである。
    if let Some(crate::note::Block::Image { alt, link }) = crate::note::lone_image(t) {
        o.close_lists();
        match safe_url(&link) {
            Some(src) => {
                // 大きさは、代替テキストの中の指定から読む（Marp と同じ書き方・依頼 413）。
                let (alt, size) = picture_size(&alt);
                // 引用の中では、画面が元の行を取り出せない。文字に戻せるように、元の行を `data-md` で渡す。
                let from = if o.inner { format!(" data-md=\"{}\"", esc(t)) } else { String::new() };
                o.html.push_str(&format!(
                    "<img src=\"{src}\" alt=\"{}\"{size}{from}>\n",
                    esc(&alt)
                ));
            }
            // 表示できない参照先の場合は、書いてあったものをそのままテキストで表示する。
            // 参照先が書いてあることを、利用者が画面で確認できるようにするためである。
            None => o.html.push_str(&format!("<p>{}</p>\n", esc(t))),
        }
        i += 1;
        return Some(i);
    }
    None
}

/// 折りたたみ（<details>）を出力する。該当しない行では何も出力せず None を返す。
fn details_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // `<details>` を折りたたみとして出力する（依頼 619）。行全体がタグの場合だけを対象とする。
    // 中身は `render` で組み立てるため、コードブロック・表・図も入れられる。
    if is_details_open(t) {
        o.close_lists();
        let open = t.contains(" open");
        i += 1;
        // 見出しは次の 1 行（`<summary>…</summary>`）である。無くてもよい。
        let mut title = String::new();
        if i < lines.len() {
            let head = lines[i].trim();
            if let Some(rest) = head.strip_prefix("<summary>") {
                if let Some(inner) = rest.strip_suffix("</summary>") {
                    title = inner.to_string();
                    i += 1;
                }
            }
        }
        // 入れ子の数も数える。中の `</details>` で外側を閉じると、続きが折りたたみの外に表示されるためである。
        let mut body = Vec::new();
        let mut depth = 1usize;
        while i < lines.len() {
            let q = lines[i].trim();
            if q == "</details>" {
                depth -= 1;
                i += 1;
                if depth == 0 {
                    break;
                }
                body.push(lines[i - 1].clone());
                continue;
            }
            if is_details_open(q) {
                depth += 1;
            }
            body.push(lines[i].clone());
            i += 1;
        }
        // 見出しを書かなかった場合も、三角だけでなくテキストを表示する。
        // 閉じた状態でも、押下できる場所を示すためである。
        let head = if title.trim().is_empty() {
            "詳しく".to_string()
        } else {
            inline_html(&title)
        };
        o.html.push_str(&format!(
            "<details{}><summary>{head}</summary>\n",
            if open { " open" } else { "" }
        ));
        o.html.push_str(&render(&body, false));
        o.html.push_str("</details>\n");
        return Some(i);
    }
    None
}

/// GitHub と同じ形式の注記を出力する。該当しない行では何も出力せず None を返す。
fn alert_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // GitHub と同じ形式の注記。`> [!NOTE]` に続く引用を、色の付いた枠で表示する。
    // 引用の 1 行目に書いた場合だけ注記とする。本文に書いた `[!NOTE]` は、文字のまま表示する。
    if let Some(kind) = alert_kind(t) {
        o.close_lists();
        let mut body = Vec::new();
        i += 1;
        while i < lines.len() {
            let q = lines[i].trim();
            let Some(rest) = q.strip_prefix('>') else { break };
            body.push(rest.trim_start().to_string());
            i += 1;
        }
        let name = match kind.as_str() {
            "note" => "備忘",
            "tip" => "ヒント",
            "important" => "重要",
            "warning" => "注意",
            _ => "警告",
        };
        o.html.push_str(&format!(
            "<div class=\"alert {kind}\"><p class=\"alert-h\">{name}</p>\n"
        ));
        o.html.push_str(&render(&body, false));
        o.html.push_str("</div>\n");
        return Some(i);
    }
    None
}

/// 引用を出力する。該当しない行では何も出力せず None を返す。
fn quote_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    if t.starts_with("> ") || t == ">" {
        o.close_lists();
        let mut body = Vec::new();
        while i < lines.len() {
            let q = lines[i].trim();
            let Some(rest) = q.strip_prefix('>') else { break };
            body.push(rest.trim_start().to_string());
            i += 1;
        }
        o.html.push_str("<blockquote>\n");
        o.html.push_str(&render(&body, false));
        o.html.push_str("</blockquote>\n");
        return Some(i);
    }
    None
}

/// リストの項目を出力する。該当しない行では何も出力せず None を返す。
fn list_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    if let Some((mark, text, indent)) = list_item(raw) {
        // `list_item` は記号をそのまま返す。黒丸なら "•"、番号なら "1." である。
        let ord = mark != "•";
        // 1 から始まらない番号は `start` で渡す。渡さないと、途中の番号から書いた
        // 番号付きのリスト（手順の続き）が、1 から表示されるためである。
        let open_tag = |o: bool| -> String {
            if !o {
                return "<ul>\n".to_string();
            }
            let n: usize = mark.trim_end_matches(['.', ')']).parse().unwrap_or(1);
            if n == 1 {
                "<ol>\n".to_string()
            } else {
                format!("<ol start=\"{n}\">\n")
            }
        };
        if o.open.last().is_some_and(|(d, _)| indent > *d) {
            // より深い階層の場合は、親の項目を開いたままにし、新しいリストを親の項目の中に入れる。
            o.open.push((indent, ord));
            o.html.push_str(&open_tag(ord));
        } else {
            o.close_lists_to(indent);
            // 同じ深さで記号が変わった場合は、別のリストとする。黒丸のリストの続きに
            // 番号を混ぜると、片方の記法がもう片方の見た目で表示されるため。
            if o.open.last().is_some_and(|(_, o)| *o != ord) {
                o.close_lists();
            }
            if o.open.is_empty() {
                o.open.push((indent, ord));
                o.html.push_str(&open_tag(ord));
            }
        }
        // 行頭の記号と番号を、書いたとおりに `data-mark` へ記録する。
        // 1 つの形にまとめると、テキストに戻す際に、利用者の書いた行が書き換わるためである。
        let head = raw.trim_start();
        let mark_raw = &head[..head.len() - text.len()];
        let mark_at = format!(" data-mark=\"{}\"", esc(mark_raw));
        match task_item(&text) {
            // チェックボックスは、元の行番号を持つ `<button>` で出力する。切り替え（`note::set_check`）に行番号が要る。
            // `<span>` にすると、Tab キーで移動できず、読み上げでも操作できる要素として扱われないためである。
            Some((done, rest)) => {
                // チェックの文字（`[x]` か `[X]`）も、そのまま保持する。
                let box_at = text.trim_start();
                let up = box_at.starts_with("[X]");
                o.html.push_str(&format!(
                    "<li class=\"task\"{}{}><button type=\"button\" class=\"box\" data-line=\"{}\" aria-pressed=\"{}\">{}</button>{}",
                    mark_at,
                    if up { " data-box=\"X\"" } else { "" },
                    i,
                    done,
                    if done { "☑" } else { "☐" },
                    inline_html(&rest),
                ));
            }
            None => o.html.push_str(&format!("<li{}>{}", mark_at, inline_html(&text))),
        }
        o.li = true;
        i += 1;
        return Some(i);
    }
    None
}

/// 段落を出力し、次の行番号を返す。ほかのどのブロックにも当たらない行の連続を、1 つの段落とする。
fn paragraph(o: &mut Html, lines: &[String], mut i: usize) -> usize {
    // 段落の中の改行は `<br>` にし、空白でつながない（`PAPER.ja.md` 六章）。
    // 空白でつなぐと、表示画面から書き戻す際（`paperToMd`）に、3 行の段落が 1 行になって保存されるためである。
    o.close_lists();
    let mut para = Vec::new();
    while i < lines.len() {
        let p = &lines[i];
        let pt = p.trim();
        if pt.is_empty()
            || heading(p).is_some()
            || is_rule(p)
            || fence_lang(p).is_some()
            || list_item(p).is_some()
            || pt.starts_with('|')
            || pt.starts_with('>')
            // 折りたたみのタグでも段落を区切る（依頼 619）。
            // 区切らないと、`<details>` が前の段落に取り込まれ、山括弧が文字として表示されるためである。
            || is_details_open(pt)
            || pt == "</details>"
        {
            break;
        }
        para.push(mark_break(p));
        i += 1;
    }
    o.html.push_str(&format!("<p>{}</p>\n", breaks(&inline_html(&para.join("\n")))));
    i
}



/// 代替テキストから画像の大きさの指定（`width:`・`w:`・`height:`・`h:`）を読み、残りの文字列と style を返す（依頼 413）。
/// 値は数値と単位だけを受け付ける。`style` に入れる値に、`}` や `;` を混ぜないためである。
fn picture_size(alt: &str) -> (String, String) {
    let mut words = Vec::new();
    let (mut w, mut h) = (None, None);
    for word in alt.split(' ') {
        let got = match word.split_once(':') {
            Some(("width", v) | ("w", v)) => length(v).map(|v| (&mut w, v)),
            Some(("height", v) | ("h", v)) => length(v).map(|v| (&mut h, v)),
            _ => None,
        };
        match got {
            Some((slot, v)) => *slot = Some(v),
            None => words.push(word),
        }
    }
    // 片方だけが指定された場合は、もう片方を比率に合わせる。
    // 高さを省くと、CSS に `height:auto` の無い表示環境で、画像がゆがむためである。
    let css = match (w, h) {
        (None, None) => String::new(),
        (Some(w), None) => format!("width:{w};height:auto"),
        (None, Some(h)) => format!("height:{h};width:auto"),
        (Some(w), Some(h)) => format!("width:{w};height:{h}"),
    };
    let size = if css.is_empty() { String::new() } else { format!(" style=\"{css}\"") };
    (words.join(" ").trim().to_string(), size)
}

/// 長さを読む。受け付けるのは `200`・`200px`・`50%`・`10em` のような、数と既知の単位だけである。
fn length(v: &str) -> Option<String> {
    let (num, unit) = match v.find(|c: char| !c.is_ascii_digit() && c != '.') {
        Some(at) => (&v[..at], &v[at..]),
        None => (v, ""),
    };
    if num.is_empty() || !num.chars().all(|c| c.is_ascii_digit() || c == '.') {
        return None;
    }
    match unit {
        // 単位を書かない場合は px とする（Marp と同じ）。
        "" => Some(format!("{num}px")),
        "px" | "%" | "em" | "rem" | "vw" | "vh" => Some(format!("{num}{unit}")),
        _ => None,
    }
}

/// 画像の行の大きさの指定を書き換える（依頼 420）。`width` が `None` の場合は指定を外す。
/// 代替テキストは変えない。書き込む形は、利用者が入力する記法（`![猫 w:200px](…)`）と同じである。
pub fn set_picture_size(line: &str, width: Option<&str>) -> String {
    let Some(crate::note::Block::Image { alt, link }) = crate::note::lone_image(line.trim()) else {
        // 画像の行でない場合は、何も変えない。
        return line.to_string();
    };
    let mut words: Vec<&str> = alt
        .split(' ')
        .filter(|w| !matches!(w.split_once(':'),
            Some(("width" | "w" | "height" | "h", v)) if length(v).is_some()))
        .filter(|w| !w.is_empty())
        .collect();
    let hold;
    if let Some(w) = width {
        hold = format!("w:{w}");
        // 大きさの指定は、代替テキストの後ろに置く。「コード」画面で、何の画像かを先に読めるようにするためである。
        words.push(&hold);
    }
    format!("![{}]({link})", words.join(" "))
}

/// 代替テキストの1語が、大きさの指定（`w:200px` など）かどうかを返す。
fn size_word(w: &str) -> bool {
    matches!(w.split_once(':'), Some(("width" | "w" | "height" | "h", v)) if length(v).is_some())
}

/// 画像の行の説明文（代替テキストから大きさの指定を除いたもの）を返す。画像の行でなければ `None` を返す。
pub fn picture_alt(line: &str) -> Option<String> {
    let Some(crate::note::Block::Image { alt, .. }) = crate::note::lone_image(line.trim()) else {
        return None;
    };
    Some(alt.split(' ').filter(|w| !w.is_empty() && !size_word(w)).collect::<Vec<_>>().join(" "))
}

/// 画像の行の説明文を書き換える（依頼 806）。大きさの指定は残し、画像の行でない場合は何も変えない。
/// 改行は空白に、`[` `]` は全角に置き換える。そのまま書くと、画像の記法が途中で閉じるためである。
pub fn set_picture_alt(line: &str, text: &str) -> String {
    let Some(crate::note::Block::Image { alt, link }) = crate::note::lone_image(line.trim()) else {
        return line.to_string();
    };
    let clean = text.replace(['\n', '\r'], " ").replace('[', "［").replace(']', "］");
    let clean = clean.trim();
    let mut words: Vec<&str> = Vec::new();
    if !clean.is_empty() {
        words.push(clean);
    }
    words.extend(alt.split(' ').filter(|w| size_word(w)));
    format!("![{}]({link})", words.join(" "))
}

#[cfg(test)]
mod tests {
    #[test]
    fn 画像の説明文を直しても_大きさの指定は残る() {
        let set = super::set_picture_alt;
        assert_eq!(set("![猫 w:200px](a.png)", "黒い猫"), "![黒い猫 w:200px](a.png)");
        assert_eq!(set("![](a.png)", "猫"), "![猫](a.png)");
        assert_eq!(set("![猫 w:200px](a.png)", ""), "![w:200px](a.png)");
        // 記法を閉じる文字と改行は、そのまま書かない。
        assert_eq!(set("![](a.png)", "a]b\nc"), "![a］b c](a.png)");
        // 画像の行でないものは、変えない。
        assert_eq!(set("ただの本文", "猫"), "ただの本文");
        assert_eq!(super::picture_alt("![黒い猫 w:200px](a.png)").as_deref(), Some("黒い猫"));
        assert_eq!(super::picture_alt("ただの本文"), None);
        // 書き込んだ文字列を、もう一度読み取れる。
        let out = super::to_html(&[set("![猫 w:200px](a.png)", "黒い猫")]);
        assert!(out.contains(r#"alt="黒い猫""#), "{out}");
    }

    #[test]
    fn 画像サイズの設定は_人が打つのと同じ形で書く() {
        let one = |line: &str, w: Option<&str>| super::set_picture_size(line, w);

        // 大きさを付ける。
        assert_eq!(one("![猫](a.png)", Some("200px")), "![猫 w:200px](a.png)");
        // 付け直す。指定を 2 つ並べない。
        assert_eq!(one("![猫 w:200px](a.png)", Some("400px")), "![猫 w:400px](a.png)");
        // 外す。代替テキストは残る。
        assert_eq!(one("![猫 w:200px](a.png)", None), "![猫](a.png)");
        // 代替テキストが無くても、正しく書き換える。
        assert_eq!(one("![](a.png)", Some("200px")), "![w:200px](a.png)");
        assert_eq!(one("![w:200px](a.png)", None), "![](a.png)");
        // 高さの指定も一緒に外す（大きさは 1 か所で決めるため）。
        assert_eq!(one("![猫 h:80px w:1](a.png)", Some("200px")), "![猫 w:200px](a.png)");
        // 画像の行でない場合は、何も変えない。
        assert_eq!(one("ただの本文", Some("200px")), "ただの本文");
        assert_eq!(one("# 見出し", None), "# 見出し");
        // 書き込んだ文字列を、もう一度読み取れる（書き込みと読み取りの結果が一致する）。
        let out = super::to_html(&[one("![猫](a.png)", Some("200px"))]);
        assert!(out.contains(r#"style="width:200px;height:auto""#), "{out}");
        assert!(out.contains(r#"alt="猫""#), "{out}");
    }

    #[test]
    fn 画像サイズは_marp_の書き方も読み_言葉を残す() {
        let one = |md: &str| super::to_html(&[md.to_string()]);

        let out = one("![width:200px](猫.png)");
        assert!(out.contains(r#"style="width:200px;height:auto""#), "{out}");
        assert!(out.contains(r#"alt="""#), "説明文まで残っている: {out}");

        // 短い書き方と、代替テキストを一緒に書いた場合。
        let out = one("![猫 w:200](猫.png)");
        assert!(out.contains(r#"style="width:200px;height:auto""#), "{out}");
        assert!(out.contains(r#"alt="猫""#), "説明が落ちた: {out}");

        // 幅と高さの両方が指定された場合は、そのまま使う。
        let out = one("![w:200px h:80%](猫.png)");
        assert!(out.contains(r#"style="width:200px;height:80%""#), "{out}");

        // 大きさの指定が無い画像には、style を付けない。
        let out = one("![猫](猫.png)");
        assert!(!out.contains("style="), "{out}");
        assert!(out.contains(r#"alt="猫""#), "{out}");

        // 大きさとして読めない指定は、代替テキストとして扱う。利用者の書いた文字列を `style` に入れないためである。
        for bad in ["w:200}", "w:red", "w:", "w:1;color:red", "width:2em;x"] {
            let out = one(&format!("![{bad}](猫.png)"));
            assert!(!out.contains("style="), "{bad} が通った: {out}");
            assert!(out.contains("alt="), "{bad}: {out}");
        }
    }


    /// `super::to_html` の結果から行のマーカー（`data-line`・`data-span`）を除いて返す。
    /// マーカーの増減だけで HTML の試験が失敗しないようにするため、モジュール内の試験は同名の関数を使う。
    fn to_html(lines: &[String]) -> String {
        let mut out = super::to_html(lines);
        for key in [" data-line=\"", " data-span=\""] {
            while let Some(at) = out.find(key) {
                let Some(end) = out[at + key.len()..].find('"') else { break };
                out.replace_range(at..at + key.len() + end + 1, "");
            }
        }
        out
    }

    #[test]
    fn 一行に色付きの語が二つあっても両方残る() {
        // `find` はバイトを数え、走査は文字を数える。両者を混ぜると、日本語を挟んだ span の後ろの文字が失われる。
        // span が 2 つある行で、文字が失われないことを確認する。
        let line = "ふつうの字と<span style=\"color:#D9822B\">だいだいの字</span>と、\
<span style=\"color:#0E93A8\">シアン</span>。";
        let out = to_html(&lines(line));
        assert!(out.contains("<span style=\"color:#d9822b\">だいだいの字</span>"), "{out}");
        assert!(out.contains("<span style=\"color:#0e93a8\">シアン</span>"), "{out}");
        assert!(!out.contains("e=&quot;color"), "span の途中から文字が出ている: {out}");
        assert!(out.contains("と、"), "間の文字が食われた: {out}");
    }

    #[test]
    fn 太字と斜体の同時指定は_両方として読む() {
        // 同じノートが、デスクトップ版と iPhone 版で同じに表示されることを確認する（判定は `inline` が行う）。
        for line in ["***両方***", "___両方___"] {
            let out = to_html(&lines(line));
            assert!(out.contains("<strong><em>両方</em></strong>"), "{line}: {out}");
            assert!(!out.contains("*両方"), "記号が文字として出ている {line}: {out}");
            assert!(!out.contains("_両方"), "記号が文字として出ている {line}: {out}");
        }
        assert_eq!(inline("***両方***"), vec![Inline::BoldItalic("両方".into())]);
    }

    #[test]
    fn 語の中のアンダースコアは_強調にしない() {
        // 語の中の `_` を斜体として読まないことを確認する（依頼 666）。
        // 斜体として読むと、書き戻した際に `READ_COUNT` が `READ*COUNT` になり、名前が壊れるためである。
        for line in [
            "表の READ_COUNT と LAST_UPDATED を見る",
            "snake_case_name を二つ my_var_name 書く",
            "run_batch.sh、run_sys.sh、run_java.sh",
            "V$SERV_MOD_ACT_STATS で、MODULE ごとの累積統計が取れる",
            "a_b と c_d",
            "10_jdbc.txt、04_plsql_commit.txt",
        ] {
            let out = to_html(&lines(line));
            assert!(!out.contains("<em>"), "語の中で斜体になった {line}: {out}");
            assert!(!out.contains("<strong>"), "語の中で太字になった {line}: {out}");
            // 文字はそのまま残り、失われない。
            assert!(out.contains('_'), "アンダースコアが消えた {line}: {out}");
        }
    }

    #[test]
    fn 本物の強調は_語の中の記号があっても生きる() {
        // 語の中の `_` は読み飛ばし、次の閉じの記号を探す。途中で終えると、手前の強調が失われるためである。
        let out = to_html(&lines("_強調_ と MAX_LEN"));
        assert!(out.contains("<em>強調</em>"), "{out}");
        assert!(out.contains("MAX_LEN"), "{out}");
        // `_foo_bar_` は、中の `_` を文字として残し、最も後ろの `_` で閉じる（CommonMark の決まり）。
        let mid = to_html(&lines("_foo_bar_"));
        assert!(mid.contains("<em>foo_bar</em>"), "{mid}");
        // `*` は語の中でも強調にする（CommonMark の決まり。`_` だけが別扱い）。
        let star = to_html(&lines("a*b*c"));
        assert!(star.contains("a<em>b</em>c"), "{star}");
    }

    #[test]
    fn 閉じない三連記号は_元の形に戻す() {
        // 記号が 3 つ並んでいても、閉じの記号が 2 つの場合は、太字だけとして読む。
        let out = to_html(&lines("***閉じていない**"));
        assert!(out.contains("<strong>*閉じていない</strong>"), "{out}");
        // 2 つ並んだ太字は、太字と斜体の両方ではない。
        assert_eq!(
            inline("**太****い**"),
            vec![Inline::Bold("太".into()), Inline::Bold("い".into())],
        );
        assert_eq!(inline("2 * 3 = 6"), vec![Inline::Text("2 * 3 = 6".into())]);
        assert_eq!(inline("`a***b***c`"), vec![Inline::Code("a***b***c".into())]);
        // 閉じの記号も 3 つ数える。中の 2 つで閉じると、続く 3 文字を読み飛ばし、`b` が失われるためである。
        assert_eq!(inline("***a**b***"), vec![Inline::BoldItalic("a**b".into())]);
    }

    #[test]
    fn front_matter_は自己説明であって_本文ではない() {
        let out = to_html(&lines("---\ntitle: 週報\ntags: [仕事]\n---\n\n# 見出し\n"));
        assert!(!out.contains("title:"), "{out}");
        assert!(out.contains("見出し"), "{out}");
        // 先頭の `---` が front matter でない場合は、水平線とする。
        let rule = to_html(&lines("---\n\n本文。\n"));
        assert!(rule.contains("<hr"), "{rule}");
    }

    #[test]
    fn escape_を通っても色だけは残り_ほかは残らない() {
        let out = to_html(&lines("ふつうと<span style=\"color:#0E93A8\">シアン</span>。"));
        assert!(out.contains("<span style=\"color:#0e93a8\">シアン</span>"), "{out}");
        // 色の span 以外の HTML は、文字として表示する。
        let out = to_html(&lines("<span onclick=\"x\">あ</span>"));
        assert!(out.contains("&lt;span"), "{out}");
        assert!(!out.contains("onclick=\"x\""), "{out}");
        // 色以外の span も文字のまま表示する。
        let out = to_html(&lines("<span class=\"x\">あ</span>"));
        assert!(out.contains("&lt;span"), "{out}");
    }
    use super::*;

    fn lines(s: &str) -> Vec<String> {
        s.lines().map(str::to_string).collect()
    }

    #[test]
    fn インライン記号の解釈は一度だけ() {
        assert_eq!(
            inline("a **b** c `d` [e](http://x) ~~f~~"),
            vec![
                Inline::Text("a ".into()),
                Inline::Bold("b".into()),
                Inline::Text(" c ".into()),
                Inline::Code("d".into()),
                Inline::Text(" ".into()),
                Inline::Link { text: "e".into(), url: "http://x".into() },
                Inline::Text(" ".into()),
                Inline::Strike("f".into()),
            ]
        );
    }

    /// 何にも囲まれていない URL はクリックできるが、ファイルの内容は変わらない（依頼 606）。
    /// 書き戻す側（`inlineToMd`）が参照する目印（`data-bare`）が付くことを確認する。
    #[test]
    fn 裸の_url_は押せるが_文字は変わらない() {
        let got = super::to_html(&["見て https://example.com/a 。".to_string()]);
        assert!(got.contains("data-bare=\"1\""), "何にも囲まれていない URL の目印（data-bare）がありません: {got}");
        assert!(got.contains("href=\"https://example.com/a\""), "{got}");
        // 句点を URL に含めない。`…/a。` は開けないリンク先になるためである。
        assert!(!got.contains("/a。"), "句点は URL の外: {got}");
        // 英文の終止符とカンマも URL に含めない。後ろに空白が無い場合があるため、URL の末尾から除く。
        let dot = super::to_html(&["see https://example.com/a. next".to_string()]);
        assert!(dot.contains("href=\"https://example.com/a\""), "終止符は URL の外: {dot}");
        let comma = super::to_html(&["a https://example.com/b, b".to_string()]);
        assert!(comma.contains("href=\"https://example.com/b\""), "読点も外: {comma}");

        // `[テキスト](url)` のリンクには、何にも囲まれていない URL の目印（`data-bare`）を付けない。
        let named = super::to_html(&["[例](https://example.com/a)".to_string()]);
        assert!(!named.contains("data-bare"), "名前付きのリンクに data-bare が付いています: {named}");

        // 括弧の中の url を 2 回読み取らない。
        let once = inline("[例](https://example.com/a)");
        assert_eq!(once.len(), 1, "{once:?}");

        // 直前が文字の場合は、URL の開始位置としない。
        let glued = inline("xhttps://example.com/a");
        assert!(
            !glued.iter().any(|i| matches!(i, Inline::Bare(_))),
            "文字にくっついた綴りは URL ではない: {glued:?}"
        );

        // 閉じ括弧・かぎ括弧で URL を終える（日本語の文の形）。
        for line in ["（https://example.com/a）", "「https://example.com/a」"] {
            let got = super::to_html(&[line.to_string()]);
            assert!(got.contains("href=\"https://example.com/a\""), "{line}: {got}");
        }

        // `javascript:` は通さない（`safe_url` の決まりはそのまま）。
        let bad = inline("javascript:alert(1)");
        assert!(!bad.iter().any(|i| matches!(i, Inline::Bare(_))), "{bad:?}");
    }

    /// 折りたたみは、GitHub と同じ `<details>` で書く（依頼 619）。
    #[test]
    fn 折りたたみは_details_で出す() {
        let md = "<details>\n<summary>ながい **コード**</summary>\n\n                  ```js\nconst a = 1;\n```\n\n</details>\n";
        let got = to_html(&lines(md));
        assert!(got.contains("<details"), "畳みにならない: {got}");
        assert!(got.contains("<summary>ながい <strong>コード</strong></summary>"),
                "見出しの書式が出ない: {got}");
        // 折りたたみの中のコードブロックも、通常どおり組み立てる。
        assert!(got.contains("<pre") && got.contains("const a = 1;"), "中の枠が出ない: {got}");
        // 山括弧が、文字（`&lt;details&gt;`）として表示されないことを確認する。
        assert!(!got.contains("&lt;details"), "文字のまま出ている: {got}");

        // 見出しを書かなかった場合も、押下する場所があることを確認する。
        let bare = to_html(&lines("<details>\n\n中身\n\n</details>\n"));
        assert!(bare.contains("<summary>詳しく</summary>"), "{bare}");

        // `open` と書いてある場合は、初めから開いた状態で表示する。
        let open = to_html(&lines("<details open>\n\n中身\n\n</details>\n"));
        assert!(open.contains("<details open"), "{open}");

        // 入れ子の数も数える。中の `</details>` で外側を閉じると、続きが折りたたみの外に表示されるためである。
        let nest = to_html(&lines(
            "<details>\n<summary>そと</summary>\n\n<details>\n<summary>なか</summary>\n\n             おく\n\n</details>\n\n</details>\n\nそと側の段\n",
        ));
        assert_eq!(nest.matches("<details").count(), 2, "{nest}");
        assert!(nest.contains("<p data-line") || nest.contains("そと側の段"), "{nest}");
        // 外側の折りたたみの中に、内側の折りたたみが入っていることを確認する。
        let outer = &nest[nest.find("<details").unwrap()..];
        assert!(outer.find("なか").unwrap() < outer.find("</details>").unwrap(), "{nest}");

        // 折りたたみとするのは、行全体がタグの場合だけである。本文の途中に書いた山括弧は、文字のまま表示する。
        let mid = to_html(&lines("これは <details> という札です\n"));
        assert!(mid.contains("&lt;details&gt;"), "文字のまま出ない: {mid}");

        // 段落の次の行に書いた場合も、段落に取り込まれず、折りたたみになる。
        let after = to_html(&lines("まえの段。\n<details>\n\n中身\n\n</details>\n"));
        assert!(after.contains("<p") && after.contains("<details"), "飲み込まれた: {after}");
    }

    #[test]
    fn 閉じていない記号はテキストのまま() {
        // 対になっていないアスタリスクは、文字のまま表示する。
        // 強調の開始として扱うと、行の残りがすべて強調になるためである。
        assert_eq!(inline("2 * 3 = 6"), vec![Inline::Text("2 * 3 = 6".into())]);
    }

    #[test]
    fn コードが強調より優先される() {
        // バッククォートの中の `*` は、強調の記号として扱わず、文字として表示する。
        assert_eq!(inline("`a*b*c`"), vec![Inline::Code("a*b*c".into())]);
    }

    #[test]
    fn 本文中の_html_は表示され_実行されない() {
        let html = to_html(&lines("<script>alert(1)</script>"));
        assert!(html.contains("&lt;script&gt;"), "{html}");
        assert!(!html.contains("<script>"), "{html}");
    }

    #[test]
    fn 押せるセルは_押せるものとして名乗る() {
        // `<span>` で出力すると、読み上げはただのテキストとして読み、Tab キーでは移動できないため、
        // `<button>` で出力されることを確認する。
        let out = super::to_html(&lines("- [ ] やること\n- [x] 済んだ\n"));
        assert!(out.contains("<button type=\"button\" class=\"box\""), "チェックボックスが押せない: {out}");
        assert!(out.contains("aria-pressed=\"false\""), "入り切りが伝わらない: {out}");
        assert!(out.contains("aria-pressed=\"true\""), "入り切りが伝わらない: {out}");
        // 行番号は残す。`note::set_check` が受け取るのは行番号のため。
        assert!(out.contains("data-line=\"0\"") && out.contains("data-line=\"1\""), "{out}");
    }

    #[test]
    fn github_の注記は五つだけ受ける() {
        let out = to_html(&lines("> [!NOTE]\n> 覚えておくこと。\n"));
        assert!(out.contains("<div class=\"alert note\">"), "枠にならない: {out}");
        assert!(out.contains("覚えておくこと。"), "中身が消えた: {out}");
        let out = to_html(&lines("> [!WARNING]\n> 気をつける。\n"));
        assert!(out.contains("alert warning"), "{out}");

        // 通常の引用は、通常の引用のまま表示する。
        let out = to_html(&lines("> ふつう\n"));
        assert!(out.contains("<blockquote>") && !out.contains("alert"), "{out}");
        // 注記は、引用の 1 行目に書いた場合だけ始まる。本文に書いた角括弧は、文字のまま表示する。
        let out = to_html(&lines("本文に [!NOTE] と書いた\n"));
        assert!(out.contains("[!NOTE]"), "本文の角括弧が消えた: {out}");
        // 知らない種類は、通常の引用として表示する。amber だけが表示できる記法を増やさないため。
        let out = to_html(&lines("> [!SPICY]\n> から\n"));
        assert!(!out.contains("alert"), "知らない種類が枠になった: {out}");
    }

    #[test]
    fn かたまりは元の行を持って出る() {
        // 各ブロックに、元のファイルの行番号と行数が付くことを確認する。
        // 表示画面が、編集するブロックの元のテキストを取得するために使う。
        let out = super::to_html(&lines("---\ntitle: t\n---\n\n# 題\n\n本文。\n続き。\n"));
        assert!(out.contains("<h1 id=\"題\" data-line=\"4\" data-span=\"1\">"), "{out}");
        // 2 行にわたる段落は、1 つのブロックとして 2 行分を数える。
        assert!(out.contains("<p data-line=\"6\" data-span=\"2\">"), "{out}");

        // コードブロックは、閉じるまでが 1 つのブロックになる。
        let out = super::to_html(&lines("```\na\nb\n```\nあと\n"));
        assert!(out.contains("<pre data-line=\"0\" data-span=\"4\">"), "{out}");

        // 終了タグには属性を挿入しない。箇条書きの 2 つ目の項目では、マーカーの直後に `</li>` が来るためである。
        let out = super::to_html(&lines("- あ\n- い\n"));
        assert!(!out.contains("</li data-line"), "終了タグに挿入されている: {out}");
        assert!(out.contains("data-line=\"1\""), "二つ目に差さっていない: {out}");

        // 引用の中では行番号を付けない。中の行番号は、ファイルの行番号ではないため。
        let out = super::to_html(&lines("> 引用\n> の中\n"));
        assert_eq!(out.matches("data-line").count(), 1, "中まで差さっている: {out}");
    }

    #[test]
    fn 番号つきは番号で出る() {
        // 書いた `1. 2.` が黒丸で表示されると、書いたものと表示が異なるため、番号で表示されることを確認する。
        let out = to_html(&lines("1. 一つ\n2. 二つ\n"));
        assert!(out.contains("<ol>"), "番号つきが <ol> で出ていない: {out}");
        assert!(!out.contains("<ul>"), "黒丸が混ざっている: {out}");
        assert!(out.contains("</ol>"), "閉じていない: {out}");

        // 途中から続ける手順は、書いた番号から始まる。
        let out = to_html(&lines("3. 3 つめから\n"));
        assert!(out.contains("<ol start=\"3\">"), "始まりが渡っていない: {out}");

        // 黒丸のリストは黒丸のまま表示する。
        let out = to_html(&lines("- 黒丸\n"));
        assert!(out.contains("<ul>") && !out.contains("<ol"), "{out}");

        // 同じ深さで記号が変わった場合は、別のリストになる。
        let out = to_html(&lines("- 黒丸\n1. 番号\n"));
        assert!(out.contains("</ul>") && out.contains("<ol>"), "混ざっている: {out}");
    }

    #[test]
    fn 引用と注記の中の画像は_元の行を持つ() {
        let pic = "![猫 w:200](a&b.jpg)";
        for md in [format!("> 文\n>\n> {pic}\n"), format!("> [!NOTE]\n> {pic}\n"), format!("> > {pic}\n")] {
            let out = to_html(&lines(&md));
            assert!(out.contains("data-md=\"![猫 w:200](a&amp;b.jpg)\""), "元の行が無い: {out}");
        }
        // 引用の外の画像は、画面が行番号から元の行を取り出すため、付けない。
        let out = to_html(&lines(&format!("{pic}\n")));
        assert!(out.contains("<img") && !out.contains("data-md"), "{out}");
    }

    #[test]
    fn 行そのものが画像なら画像で出る() {
        let out = to_html(&lines("![猫](cat.jpg)\n"));
        assert!(out.contains("<img src=\"cat.jpg\" alt=\"猫\">"), "画像になっていない: {out}");
        assert!(!out.contains("!<a"), "`!` が文字のまま残っている: {out}");

        // 表示できない参照先は、隠さずに文字で表示する。
        let out = to_html(&lines("![だめ](javascript:alert(1))\n"));
        assert!(!out.contains("<img"), "危ない画像が出ている: {out}");
        assert!(!out.contains("javascript:alert(1)</"), "そのまま href になっている: {out}");
        assert!(out.contains("だめ"), "書いてあったものが消えている: {out}");
    }

    #[test]
    fn javascript_のリンクはリンクにしない() {
        // `javascript:` のリンクを、クリックできないテキストとして表示することを確認する。
        // 外部から受け取ったノートに書かれていても、実行しないためである。
        let html = to_html(&lines("[click](javascript:alert(1))"));
        assert!(html.contains("click"), "{html}");
        assert!(!html.contains("<a "), "{html}");
    }

    #[test]
    fn 相対リンクは動く() {
        let html = to_html(&lines("[readme](docs/README.md)"));
        assert!(html.contains(r#"<a href="docs/README.md">readme</a>"#), "{html}");
    }

    /// 見出しの深さを、1 回のキー入力で指定する。
    #[test]
    fn 見出しの深さを_直に決められる() {
        use super::marks::level;
        assert_eq!(level("ためし", 1), "# ためし");
        assert_eq!(level("# ためし", 3), "### ためし");
        assert_eq!(level("### ためし", 1), "# ためし");
        // 0 は見出しをやめる。どの深さの見出しからでも同じである。
        assert_eq!(level("###### ためし", 0), "ためし");
        // インデントは残す（箇条書きの中の見出しの位置を変えないため）。
        assert_eq!(level("  ## 中", 1), "  # 中");
        // 6 より深い見出しは無い。
        assert_eq!(level("あ", 9), "###### あ");
    }

    /// 「コード」画面の書式のボタンは、表示画面と同じ結果にする（依頼 771・773・774）。
    #[test]
    fn コード画面の書式のボタンは_表示画面と同じ形にする() {
        use super::marks::{deepen, prefix};
        // 見出しは、項目の記号・チェックボックス・全角空白のインデントを外し、引用の記号は残す。
        assert_eq!(deepen("- ひとつ"), "# ひとつ");
        assert_eq!(deepen("- [x] やった"), "# やった");
        assert_eq!(deepen("  - 入れ子"), "# 入れ子");
        assert_eq!(deepen("2. 二番"), "# 二番");
        assert_eq!(deepen("> 引用の一行目"), "> # 引用の一行目");
        assert_eq!(deepen("> # 引用の一行目"), "> ## 引用の一行目");
        assert_eq!(deepen("　インデントた段落。"), "# インデントた段落。");
        // 表の行と注記のラベルは変えない。
        assert_eq!(deepen("| 掃除 | 片づけ |"), "| 掃除 | 片づけ |");
        assert_eq!(deepen("> [!NOTE]"), "> [!NOTE]");

        // 見出しの行を一覧にすると、見出しは外れる。
        assert_eq!(prefix("# 見出し", "- "), "- 見出し");
        assert_eq!(prefix("# 見出し", "1. "), "1. 見出し");
        assert_eq!(prefix("# 見出し", "- [ ] "), "- [ ] 見出し");
        // 全角空白のインデントは外す。引用では、インデントを記号の後ろに残す。
        assert_eq!(prefix("　インデントた段落。", "- "), "- インデントた段落。");
        assert_eq!(prefix("　インデントた段落。", "- [ ] "), "- [ ] インデントた段落。");
        assert_eq!(prefix("　インデントた段落。", "> "), "> 　インデントた段落。");
        // 番号リストにしても、チェックの状態は残す。
        assert_eq!(prefix("- [x] やった", "1. "), "1. [x] やった");
        assert_eq!(prefix("- [ ] やること", "1. "), "1. [ ] やること");
        // チェックリストは、項目のチェックボックスだけを付け外しする。
        assert_eq!(prefix("2. 二番", "- [ ] "), "2. [ ] 二番");
        assert_eq!(prefix("- [ ] やること", "- [ ] "), "- やること");
        assert_eq!(prefix("  - 入れ子", "- [ ] "), "  - [ ] 入れ子");
        // 引用・注記の中の行を一覧にした場合は、引用の中に残す。チェックリストは引用の外へ出す。
        assert_eq!(prefix("> 引用の一行目", "- "), "> - 引用の一行目");
        assert_eq!(prefix("> 引用の一行目", "1. "), "> 1. 引用の一行目");
        assert_eq!(prefix("> 引用の一行目", "- [ ] "), "- [ ] 引用の一行目");
        // 入れ子の項目を引用にすると、いちばん外側へ出してから引用にする。
        assert_eq!(prefix("  - 入れ子", "> "), "> 入れ子");
        // 注記のラベルを含めて引用を押下すると、注記を外して普通の段落にする。
        assert_eq!(prefix("> [!NOTE]\n> 注記の本文", "> "), "注記の本文");
        assert_eq!(prefix("> [!NOTE]\n> 注記の本文", "- [ ] "), "- [ ] 注記の本文");
        // 一覧にする場合は、ラベルを残して注記の中で一覧にする。
        assert_eq!(prefix("> [!NOTE]\n> 注記の本文", "- "), "> [!NOTE]\n> - 注記の本文");
        // 表の行には、行頭の記号を付けない。
        for m in ["- ", "1. ", "- [ ] ", "> "] {
            assert_eq!(prefix("| 掃除 | 片づけ |", m), "| 掃除 | 片づけ |", "{m}");
        }
    }

    /// 「コード」画面の表と水平線は、caret のあるブロックの後ろに入れる（依頼 772）。
    #[test]
    fn ブロックの終わりの行を返す() {
        use super::marks::block_end;
        let t = "# 見出し\n段落の一行目\n段落の二行目\n\n- ひとつ\n- ふたつ\n\n```\nコード\n\nまだコード\n```\n最後";
        assert_eq!(block_end(t, 0), 0, "見出しは1行で1つのブロック");
        assert_eq!(block_end(t, 1), 2, "段落は空行の前まで");
        assert_eq!(block_end(t, 4), 5, "一覧は空行の前まで");
        assert_eq!(block_end(t, 3), 3, "空行はその行");
        assert_eq!(block_end(t, 9), 11, "コードブロックの中の空行は区切りにしない");
        assert_eq!(block_end(t, 12), 12);
        assert_eq!(block_end("---\ntitle: あ\n---\n本文", 1), 2, "front matter は閉じる行まで");
    }

    #[test]
    fn 表は寄せ方を保つ() {
        let html = to_html(&lines("| a | b |\n| :- | --: |\n| 1 | 2 |"));
        assert!(html.contains("<table>"), "{html}");
        assert!(html.contains(r#"text-align:right"#), "{html}");
        // 区切り行は、元のテキストのまま保持する。
        // `Align` では `:-` と `-` を区別できず、テキストに戻す際に書き換わるためである。
        assert!(html.contains(r#"data-sep=":-""#), "{html}");
        assert!(html.contains(r#"data-sep="--:""#), "{html}");
    }

    #[test]
    fn 入れ子のリストは順に閉じる() {
        let html = to_html(&lines("- one\n  - deep\n- two"));
        assert_eq!(html.matches("<ul>").count(), 2, "{html}");
        assert_eq!(html.matches("</ul>").count(), 2, "{html}");
        // 項目は `<li data-mark=…>` の形のため、`<li>` ではなく `<li` で数える。
        assert_eq!(html.matches("<li").count(), 3, "{html}");
        assert_eq!(html.matches("</li>").count(), 3, "{html}");
    }

    #[test]
    fn 入れ子のリストは親の項目の中に入る() {
        // 入れ子の `<ul>` が、親の `</li>` より前にあることを確認する。
        // 親の項目の外に出力すると、ブラウザが誤ったインデントで表示するためである。
        let html = to_html(&lines("- one\n  - deep"));
        let li = html.find(">one").unwrap();
        let ul = html[li..].find("<ul>").unwrap();
        let close = html[li..].find("</li>").unwrap();
        assert!(ul < close, "入れ子の <ul> は、親の </li> より前に置く必要があります\n{html}");
    }

    #[test]
    fn コードブロックはそのまま出す() {
        let html = to_html(&lines("```rust\nlet x = *p;\n```"));
        assert!(html.contains(r#"<code class="language-rust">"#), "{html}");
        assert!(html.contains("let x = *p;"), "{html}");
        // コードの中の `*` を強調に変えない。
        assert!(!html.contains("<em>"), "{html}");
    }

    #[test]
    fn リストは次のものの前で閉じる() {
        // 最も外側のリストを `</ul>` で閉じることを確認する。
        // 閉じないと、リストより後ろの段落が、すべてインデントされて表示されるためである。
        let html = to_html(&lines("- one\n  - deep\n- two\n\npara"));
        assert_eq!(html.matches("<ul>").count(), html.matches("</ul>").count(), "{html}");
        assert!(html.find("</ul>").unwrap() < html.find("<p>para").unwrap(), "{html}");
    }

    #[test]
    fn 改行で折り返した段落は一つの段落() {
        let html = to_html(&lines("one\ntwo\n\nthree"));
        assert_eq!(html.matches("<p>").count(), 2, "{html}");
        // 段落は 1 つにまとめ、改行は `<br>` で表示する（`PAPER.ja.md` 六章）。
        // 空白でつなぐと、表示画面から書き戻す際に、3 行の段落が 1 行になるためである。
        assert!(html.contains("<p>one<br>two</p>"), "{html}");
    }

    #[test]
    fn 行末の改行のマークは_そのまま憶える() {
        // 改行マーク（空白 2 つと `\`）は、見た目が同じでも、種類を `data-hard` に保持する。
        // テキストに戻す際に、利用者が入力した文字を復元するためである。
        let two = to_html(&lines("one  \ntwo"));
        assert!(two.contains(r#"<br data-hard="  ">"#), "{two}");
        let slash = to_html(&lines("one\\\ntwo"));
        assert!(slash.contains(r#"<br data-hard="\">"#), "{slash}");
        // マークの無い改行は、ただの `<br>` になる。
        let bare = to_html(&lines("one\ntwo"));
        assert!(bare.contains("<br>") && !bare.contains("data-hard"), "{bare}");
    }

    #[test]
    fn 行頭の全角空白は_落とさない() {
        // 行頭の全角空白を残すことを確認する。
        // `trim()` を使うと全角空白も削られるため、削る文字を半角の空白と tab に限っている。
        let html = to_html(&lines("　字下げた段落。"));
        assert!(html.contains("<p>　字下げた段落。</p>"), "{html}");
    }

    #[test]
    fn 波線の枠も_枠として組む() {
        // `~~~` もコードブロックとして読む。読まないと、中のコードが箇条書きや取り消し線として表示されるためである。
        let html = to_html(&lines("~~~\n- これは点ではない\n~~~"));
        assert!(html.contains("<pre><code>"), "{html}");
        assert!(!html.contains("<del>"), "{html}");
        assert!(!html.contains("<li>"), "{html}");
    }

    #[test]
    fn チェックボックスはマークが付き_元の行番号を持つ() {
        let html = super::to_html(&lines("- [x] done\n- [ ] not"));
        assert!(html.contains("☑"), "{html}");
        assert!(html.contains("☐"), "{html}");
        // 押下して切り替えるために必要な情報は行番号だけである。`note::set_check` は
        // 行番号を受け取るため。front matter の行も含めて数える。
        assert!(html.contains("data-line=\"0\""), "{html}");
        assert!(html.contains("data-line=\"1\""), "{html}");
        let with_front = super::to_html(&lines("---\ntitle: x\n---\n\n- [ ] a\n"));
        assert!(with_front.contains("data-line=\"4\""), "{with_front}");
    }

    #[test]
    fn 見出しにはリンク先のアンカーが付く() {
        assert_eq!(slug("Usage"), "usage");
        assert_eq!(slug("Getting started!"), "getting-started");
        // 連続する空白と、ダッシュを除いた跡は、まとめずにハイフン 2 つにする。
        // GitHub のアンカーの作り方と同じで、README のリンクがそのまま使えるようにするためである。
        assert_eq!(slug("v1.2 — notes (draft)"), "v12--notes-draft");
        // 日本語は残す。除くと、日本語の文書ではすべての見出しが同じ空のアンカーになるため。
        assert_eq!(slug("使い方"), "使い方");
        assert_eq!(slug("  trailing  "), "trailing", "先に両端の空白を除く");
        assert_eq!(slug("###"), "");

        let html = to_html(&["# 使い方".to_string(), "## Getting started".to_string()]);
        assert!(html.contains("<h1 id=\"使い方\">"), "{html}");
        assert!(html.contains("<h2 id=\"getting-started\">"), "{html}");
    }
}
