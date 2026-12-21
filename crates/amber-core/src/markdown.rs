//! Markdown の解釈を 1 か所で行うモジュール。表示の方法が異なる 2 つのフロントエンドが使う。
//!
//! Markdown を認識する処理はこのモジュールに置き、表示する処理は各フロントエンドに置く。
//! パーサーを 2 つ持つと、`*a_b*` の意味について解釈が 2 通りでき、
//! 同じアプリの 2 つのフロントエンドで、同じ README の表示が異なるため。
//!
//! CommonMark には意図して準拠しない。このモジュールが読むのは、利用者が README やノートに
//! 実際に書く Markdown（見出し・リスト・フェンス・表・チェックボックス・
//! 4 種類のインライン記号）までである。完全な実装は依存が大きく、
//! そのほとんどの機能は使われないため。

/// 同じ意味を持つ、ひと続きのテキスト。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Inline {
    Text(String),
    /// `` `code` ``。1 つの範囲であり、入れ子にはならない。
    Code(String),
    Bold(String),
    Italic(String),
    /// `***both***`。太字と斜体の両方。このスキャナは入れ子を解釈しない
    /// （`inline` のコメントを参照）ため、入れ子にせず 1 つのバリアントにする。
    BoldItalic(String),
    Strike(String),
    Link {
        text: String,
        url: String,
    },
    /// 本文に何にも囲まれずに書かれた `https://…`（依頼 606・本人が決めた）。
    ///
    /// **クリックすれば開くが、ファイルの内容は 1 文字も変えない。** `[テキスト](url)` と
    /// 同じ形にして保存すると、利用者が書いていない記号が増え、ほかのアプリで
    /// 開いた利用者には別の文字列に見えるため。そのため `Link` とは別のバリアントにし、
    /// 書き戻す側（`inlineToMd`）が「元から何にも囲まれていなかった」と判断できるように、
    /// `data-bare` を付けて出力する。
    Bare(String),
    /// `<span style="color:#rrggbb">…</span>`。このモジュールが解釈する唯一の HTML である。
    /// Markdown には色の記法が無く、この書き方がほかのツールで最も広く解釈されるため。
    /// **通すのは確認済みの 16 進の色だけ**のため、`html` の決まり
    /// （ファイルから来たものはすべてエスケープする）は保たれる。
    Colored { text: String, color: String },
}

impl Inline {
    /// 記号を除いた文字列を返す。強調が関係なく、プレーンテキストが必要な用途
    /// （幅の計測や検索）で使う。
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

/// 1 行を、意味のまとまりごとに分割する。
///
/// 文法ではなく、先頭から順に読むスキャナとして書く。Markdown のインライン記号は、実際には
/// 入れ子にならないため（斜体の中のリンクの中の太字を書く利用者はいない）。
/// また、閉じていない記号をテキストのまま残すスキャナの動作は、対になっていない
/// アスタリスクに対して利用者が期待する結果と一致するため。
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

/// inline が文字の位置ごとに試す記法。順番は判定の優先順位である（`***` は `**` より先）。
/// 一致した場合は、記法の要素と、記法の次の文字の位置を返す。
type Token = fn(&[char], usize) -> Option<(Inline, usize)>;
const TOKENS: [Token; 8] = [
    color_token, code_token, bold_italic_token, bold_token,
    strike_token, italic_token, bare_url_token, link_token,
];

// 色の span。`note::spans` と同じ判定（`note::first_color`）を使うため、
// デスクトップ版と iPhone 版でノートの解釈が 2 通りにならない。
fn color_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    if chars[i] != '<' {
        return None;
    }
    let rest: String = chars[i..].iter().collect();
    let (inner, color, took) = crate::note::first_color(&rest)?;
    Some((Inline::Colored { text: inner, color }, i + took))
}

// インラインコードを先に判定する。バッククォートで囲まれた中はすべて文字どおりに扱うため、
// そこにある `*` はアスタリスクであり、強調の開始ではない。
fn code_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    if chars[i] != '`' {
        return None;
    }
    let end = chars[i + 1..].iter().position(|&x| x == '`')?;
    Some((Inline::Code(chars[i + 1..i + 1 + end].iter().collect()), i + end + 2))
}

// 太字と斜体の同時指定。`***…***` か `___…___`。
//
// **`**` より先に判定する。** 後に判定すると `**` が先に一致し、閉じの `***` の
// 1 つ目までを中身にするため。その場合、太字の先頭にアスタリスクが 1 つ増えて表示される。
// iPhone 版の表示画面（`ios/Cian/Paper.swift`）も `to_html` を使うため、両方の表示に影響する。
//
// 閉じの記号が無い場合は何もせず、下の `**` の判定に進む。そのため `***閉じていない**`
// は、`**` の判定のとおりに読む。
fn bold_italic_token(chars: &[char], i: usize) -> Option<(Inline, usize)> {
    let c = chars[i];
    if !((c == '*' || c == '_') && i + 2 < chars.len() && chars[i + 1] == c && chars[i + 2] == c) {
        return None;
    }
    let end = close_run(chars, i, i + 3, c, 3)?;
    Some((Inline::BoldItalic(chars[i + 3..end].iter().collect()), end + 3))
}

// 太字 **…** または __…__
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

// **何にも囲まれていない `https://…` も、押下すれば開く**（依頼 606）。
//
// `[テキスト](url)` の括弧の中の url を 2 回読み取らないため、直前が `(` の位置では
// URL の開始としない（`starts_url`）。**URL は行の中の区切りの文字で終える。**
// 日本語の文では URL のすぐ後ろに句点や閉じ括弧が来るため、それらまで URL に含めると
// リンク先が正しくなくなるため（`https://x/a。` は開けない）。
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

/// `http://` か `https://` が、この位置から始まっているかを判定する。
///
/// **直前が文字の場合は、開始位置としない。** `xhttps://…` や、既に `](` の中に
/// ある url を 2 回読み取らないため。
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

/// URL の終わりとする文字かを判定する。**空白と、日本語の文で URL の後ろに来る文字**が対象である。
fn url_stop(c: char) -> bool {
    c.is_whitespace()
        || matches!(
            c,
            '<' | '>' | '"' | '`' | '｜' | '|' | '、' | '。' | '）' | ')' | '］' | ']'
                | '」' | '』' | '＞' | '　'
        )
}

/// `_` を強調の記号として扱ってよいかを判定する。**語の中の `_` は強調の記号として扱わない。**
///
/// CommonMark の決まりでは、`_` は語の中（前後が文字か数字）では強調にならない
/// （`*` は語の中でも強調になる。`a*b*c` は斜体である）。この判定が無いと、
/// **`READ_COUNT と LAST_UPDATED` が斜体として読まれる。** 表示画面から書き戻すと
/// `READ*COUNT と LAST*UPDATED` になり、**ファイル名も Oracle のビュー名も壊れるため**（依頼 666）。
/// `_` が 1 つだけの `MAX_LEN` は対にならないため影響を受けず、`_` が 2 つ以上ある行だけが壊れる。
///
/// `open` は開きの記号の先頭、`close` は閉じの記号の先頭、`run` は記号の長さである。
fn uscore_ok(chars: &[char], open: usize, close: usize, run: usize) -> bool {
    let before = if open == 0 { None } else { Some(chars[open - 1]) };
    let after = chars.get(close + run).copied();
    !before.is_some_and(char::is_alphanumeric) && !after.is_some_and(char::is_alphanumeric)
}

/// 閉じの記号を探す。`_` の場合は、**語の中にある閉じの記号を読み飛ばして、次を探す。**
///
/// 読み飛ばさずに探すのをやめると、`_強調_ と MAX_LEN` のように後ろに語の中の `_` がある文で、
/// 手前の正しい強調まで失われるため。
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

/// 見出しのアンカーを作成する。作り方は GitHub と同じで、小文字にし、空白をハイフンにし、
/// 記号を除く。
///
/// **連続するハイフンは、意図してまとめない。** GitHub の slugger は
/// `v1.2 — notes` を `v12--notes` にする（ダッシュが除かれ、その前後の空白が
/// それぞれハイフンになる）。README の中のリンクはその結果に対して書かれているため、
/// まとめると、その文書のどのリンクとも一致しないアンカーになる。
///
/// 日本語は除かずに*残す*。GitHub は href では percent encode し、id には
/// 文字をそのまま残すため。日本語を除くと、日本語の文書ではすべての見出しが同じ空の
/// アンカーになり、アンカーが無いより悪い。デスクトップ版は id を探す前に
/// href を decode する。
pub fn slug(text: &str) -> String {
    let mut out = String::new();
    for c in text.trim().chars() {
        if c.is_whitespace() {
            out.push('-');
        } else if c.is_alphanumeric() || c == '-' || c == '_' {
            out.extend(c.to_lowercase());
        }
        // それ以外の文字（`.`・`(`・`:`・絵文字など）は、GitHub と同じように除く。
        //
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

/// コードブロックの開始の行から言語を読む。` ```rust ` は `Some("rust")`、` ``` ` は `Some("")` を返す。
/// **`~~~` もコードブロックの開始とする。** GFM は 3 つ以上の `` ` `` と `~` のどちらもコードブロックにするため。
/// `~~~` を読まないと、中のテキストが段落として整形される。`~~` が取り消し線として
/// 読まれ、中に `- ` があれば箇条書きの点になる。**コードが Markdown として解釈されるため、**
/// 表示が崩れるだけでなく、書き戻した際にコードの内容が変わる。
pub fn fence_lang(line: &str) -> Option<String> {
    let t = line.trim_start();
    for mark in ["```", "~~~"] {
        if let Some(rest) = t.strip_prefix(mark) {
            // 記号がさらに続く場合は、4 つ以上のフェンス（``````）である。記号をすべて
            // 除いてから言語を読む。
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

// ---- HTML への描画 ----
//
// デスクトップ版と iPhone 版の表示画面が使う HTML を作成する。
//
// **テキストはすべてエスケープする。** README は外部から来たファイルであり、
// 中身をそのまま実行する表示画面は、clone したリポジトリに入っていたものを
// 何でも実行してしまうため。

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

/// `href` に入れても安全な URL かを判定し、安全な場合だけ返す。
///
/// リンクの `javascript:` は古くからある攻撃の手口であり、README は外部から来たファイルのため。
/// http・https・mailto・相対パスのいずれでもないものは、リンクにしない。
/// テキストとして表示するため何も隠さず、クリックできないだけにする。
///
fn safe_url(url: &str) -> Option<String> {
    let u = url.trim();
    let lower = u.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:") {
        return Some(esc(u));
    }
    // 相対パスはスキームを持たない。`foo:bar` はスキームの可能性があるため、
    // 最初のスラッシュより前にコロンがあるものは拒否する。
    let scheme_ish = u.split('/').next().unwrap_or("").contains(':');
    if !scheme_ish && !u.is_empty() {
        return Some(esc(u));
    }
    None
}

/// 段落の 1 行を、前後を削って、**行末の改行マークを保持したまま**返す。
///
/// **行頭の空白は削らない。** 全角空白（`　`）はインデントであり、利用者が入力したものである。
/// `trim()` は全角空白も削るため、半角の空白と tab だけを除く。
///
/// **行末の改行マークは 2 種類ある。** 空白 2 つと `\` は、どちらも「ここで改行」を表す
/// マーク（CommonMark の hard break）である。amber は改行をそのまま改行として表示するため
/// **見た目は同じ**だが、利用者が入力した文字のため、**そのまま復元できるように**どちらのマークかを
/// 記録する（制御文字を 1 つ挟む。制御文字は普通の Markdown には現れないため）。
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

/// 段落の中の改行を `<br>` にする。**改行マークがあった箇所は、マークごと保持する。**
///
/// GitHub（CommonMark）は段落の中の 1 つの改行を空白にしてつなぐが、amber はつながない
/// （`PAPER.ja.md` 六章）。理由は見え方ではなく、**つなぐと文字が失われるため**である
/// （`render` の段落のコメントを参照）。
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
            // 色は、ここに来る前に 16 進 6 桁として確認済みである。style 属性を
            // 書き出すのはここ 1 か所だけのため、ほかの内容が混ざることはない。
            //
            //
            // **色の内側の記号は解釈する**（依頼 633）。中身を文字としてエスケープするだけだと、
            // `<span …>**hoge**</span>` が `**hoge**` と表示されるため。OneNote から取り込んだ
            // 表の見出し（濃い背景に白い太字）がこの形である。スキャナは入れ子を解釈しないが、
            // **ここで 1 段だけ中を解釈する**場合も、同じ決まりを保てる。中のテキストもこの関数がエスケープするため。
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
                // 隠さずに表示する。ただし、クリックはできない。
                None => out.push_str(&esc(&text)),
            },
            // **`data-bare` は、書き戻す側との決まりである。** 書き戻す側はこれを参照し、`[…](…)` に
            // せず URL の文字列だけを戻す。そのため、ファイルの内容が変わらない。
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

/// 書式のボタンの処理。**選択された文字列だけを受け取り、置き換えた文字列を返す。**
///
/// 位置（何文字目か）は受け取らない。JS は UTF-16 の単位で数え、Rust は
/// 文字数で数えるため、絵文字が 1 つ混ざるだけで境界がずれるため。選択された文字列そのものを
/// 受け取れば、そのずれは起きない。
///
/// **処理はこのモジュールに置く。** iPhone 版の `Marks.deepen` とデスクトップ版が別々に「見出しを
/// 深くする」処理を持つと、2 つのフロントエンドで操作の結果が異なるため。現在はデスクトップ版だけが
/// このモジュールを使い、iPhone 版は Swift で書いたコピーを持つ。**そろえる作業はまだ行っていない**
/// （`REQUESTS.ja.md` に記録した）。
pub mod marks {
    /// 記号で囲む。**既に囲まれている場合は外す。** 誤って押下した場合に、もう一度押下して戻せるようにするため。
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

    /// 1 行を、インデント・引用の記号・本文に分ける。
    ///
    /// **インデントは半角の空白と tab だけとする。** 全角空白（`　`）は利用者が入力したインデントの
    /// 文字で、Markdown の構造ではないため、本文に含める（`PAPER.ja.md` 6章の乙）。
    /// 全角空白をインデントとして扱うと、`　- [ ] 段落` のように記号の前に残り、項目にも見出しにも
    /// ならないため（依頼 774）。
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

    /// 表の行か（`| 掃除 | 片づけ |`）を返す。**表の行には、行頭の記号を付けない**（依頼 773）。
    /// Markdown の表のセルには見出しも一覧も書けず、記号を付けるとその行が表から外れて、
    /// 表が2つに分かれるため（表示画面の表のセルでボタンが何もしないのと同じ決まり）。
    fn is_row(body: &str) -> bool {
        body.trim_start().starts_with('|')
    }

    /// 注記のラベルの行（`> [!NOTE]`）かを返す。
    fn is_label(l: &str) -> bool {
        super::alert_kind(l.trim()).is_some()
    }

    /// 見出しの記号と全角空白のインデントを外した本文を返す。
    ///
    /// 見出し・項目にはインデントを付けず、1行は見出しか項目のどちらか一つにする（`PAPER.ja.md` 6章の丙）。
    /// 外さないと `- # 見出し` や `　- インデント` になるため（依頼 774）。
    fn plain(body: &str) -> &str {
        let body = match super::heading(body) {
            Some(_) => body.trim_start_matches('#').trim_start(),
            None => body,
        };
        body.trim_start_matches('\u{3000}')
    }

    /// 行頭の記号。**すべての行に付いていれば外し、1 つでも無ければ付ける。**
    ///
    /// 付ける際は、先に**別の行頭の記号を外す。** 箇条書きを引用にした場合に
    /// `> - もの` になるのは、たいてい利用者が望んだ結果ではないため。
    /// 結果は表示画面と同じにする（`PAPER.ja.md` 6章の丙・依頼 774）。2つの画面で同じ操作の結果が
    /// 異なると、利用者は画面ごとに結果を確認することになるため。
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
        // 表の行と注記のラベルは、記号を付ける対象にしない。
        // 空行・表の行・注記のラベルは数に入れない。空行が 1 行あるだけで記号を外せなくなることを防ぐため。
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
                // **注記を外す場合は、ラベルの行も削除する**（依頼 771・本人が決めた）。
                // ラベルだけが残ると、中身の無い注記が表示されるため。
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
    ///
    /// **項目の記号と全角空白のインデントは外す**（依頼 774）。1行は見出しか項目のどちらか一つで、
    /// 見出しにはインデントが無いため（`PAPER.ja.md` 6章の丙）。外さないと `# - ひとつ` になる。
    /// **引用の記号は残す**（`> # 引用の行`）。表示画面でも、引用の中の行は引用の中で見出しになるため。
    /// 項目だった行は、入れ子のインデントも外す（表示画面では、いちばん外側へ出してから見出しにする）。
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

    /// 見出しを、この深さにする。`0` なら見出しをやめる。
    ///
    /// **押下するたびに深くなる処理（[`deepen`]）とは別の処理である。** 書式のボタンの列のボタンは 1 つで
    /// 済ませたいが、キーボードからは 1 回のキー入力で `###` にしたいため。Inkdrop も
    /// `toggle-heading-1` … `-4` を別々に持っている。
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

    /// 見出し。**押下するたびに深くなる。** `#` → `##` → `###` → 見出しなし、の順に変わる。
    ///
    /// ボタンを 3 つ置くと、1 つの操作に 3 つの名前が付くため。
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

    /// `at` 行目（0 から数える）を含むブロックの、最後の行の番号を返す。
    ///
    /// 「コード」画面の表と水平線は、caret の位置で行を分けず、この行の後ろに入れる（依頼 772）。
    /// 行の途中に入れると表にならず、元の行も2つに分かれて見出し・項目・表が壊れるため。
    /// ブロックは空行で区切った行のまとまりとし、見出しは1行、コードブロックと front matter は閉じる行までとする。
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

/// 埋め込んだマーカーを `data-line`・`data-span` の属性に変える。
///
/// マーカーは `\u{1}` 行番号 `\u{2}` である。**次のマーカーまでが、そのブロックが読んだ行**である。
/// 何も出力しなかった行（空行など）はマーカーが続くだけのため、そのまま削除する。
///
/// 挿入先は**マーカーのすぐ後ろの開始タグ**である。表や引用のように中にタグを持つものでも、
/// 外側の 1 つだけに挿入する。中のタグにまで挿入すると、クリックした場所によって異なる行が
/// 返るため。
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
        // 次のマーカーの行番号までが、このブロックの行数である。
        let next = marks.get(k + 1).map(|m| m.1).unwrap_or(total);
        let span = next.saturating_sub(line).max(1);
        // **終了タグは読み飛ばし、次の開始タグに挿入する。**
        // 箇条書きの 2 つ目以降の項目は、前の項目を閉じてから始まるため、
        // 最初に見つかる `>` は `</li>` のものである。そこに挿入すると、
        // `</li data-line="10">` という、タグとして成立しないものができるため。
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

/// その行が `<details>` の開始かを判定する。**行全体がそのタグの場合だけ**開始とする。
///
/// `open` を書いてある場合は、初めから開いた状態で表示する（`<details open>`）。
pub fn is_details_open(t: &str) -> bool {
    let t = t.trim();
    t == "<details>" || (t.starts_with("<details ") && t.ends_with('>'))
}

/// `> [!NOTE]` の 1 行から、注記の種類を返す。**GitHub が読める 5 種類だけ**を受け付ける。
///
/// 種類を増やすと、amber だけが表示できる記法になり、同じノートが GitHub で正しく表示されないため。
pub fn alert_kind(t: &str) -> Option<String> {
    let rest = t.strip_prefix('>')?.trim_start();
    let inner = rest.strip_prefix("[!")?.strip_suffix(']')?;
    let k = inner.to_ascii_lowercase();
    matches!(k.as_str(), "note" | "tip" | "important" | "warning" | "caution").then_some(k)
}

/// Markdown を HTML として描画する。
///
/// 行単位で処理する。このモジュールが読むのは、利用者が実際に書く Markdown であり、
/// 仕様書に書かれたすべての Markdown ではない。
pub fn to_html(lines: &[String]) -> String {
    render(lines, true)
}

/// 各ブロックに、**元のファイルの何行目から何行分か**を付ける。
///
/// 表示画面で直接編集するために必要な情報である。クリックしたブロックの元のテキストを取得できないと、
/// 表示画面は閲覧専用のままになるため。チェックボックスが `data-line` を持つのと同じ理由で、
/// **何番目のブロックかで数えると、front matter のあるノートで位置がずれる。**
///
/// マーカーはいったん制御文字で置き、最後に属性へ変える。ブロックが何行読んだかは、
/// **次のブロックが始まる位置**を見るまで分からないため（コードブロックも表も引用も、
/// 閉じるまで読み進める）。開始の位置は毎回の先頭で分かるため、マーカーだけを先に
/// 置いておけば、`continue` で抜ける分岐でもマーカーが漏れない。
///
/// 引用や注記の中で呼び直す場合は付けない（`stamp = false`）。中の行番号は
/// 切り出したあとの数え方であり、ファイルの行番号ではないため。
/// 切り出したあとの数え方であり、ファイルの行番号ではないため。
fn render(lines: &[String], stamp: bool) -> String {
    let mut o = Html { html: String::new(), open: Vec::new(), li: false };
    // front matter があれば取り除く。front matter はノート自身の情報であり本文ではなく、
    // タイトルとタグは表示画面に既に表示されているため。先頭の `---` が front matter か水平線かは
    // `note::front` が判断する。判断が 1 か所のため、iPhone 版とデスクトップ版で、
    // 本文の開始位置の解釈が一致する。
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
    // どのリストの階層が開いているかを、インデントごとに持つ。番号付きかどうかも持つ。
    // Markdown の入れ子はインデントだけで決まるため、インデントだけで入れ子の構造を表せる。
    // フラグは、どちらのタグで閉じるかだけを表す。
    //
    // **番号付きのリストは `<ol>` で出力する。** `<ul>` で出力すると、書いた `1. 2. 3.` が
    // 黒丸で表示され、書いたものと表示が異なるため、Markdown が壊れているように見えるため。
    // 何番から始めるかは、`list_item` が返す記号から取得する。
    open: Vec<(usize, bool)>,

    // リストの項目は、ほかの要素が終わらせるまで開いたままにする。より深いリストは、
    // 上の項目の*内側*に属するため。項目を書いた直後に `<li>` を閉じると、入れ子の
    // `<ul>` が親の項目の中ではなく隣に置かれ、ブラウザは誤ったインデントで表示するため。
    //
    // `li_open` は「最も内側の開いているリストに、閉じていない項目がある」ことを表す。
    // 深い階層に入る際は意図して開いたままにし、戻る際に閉じる。入れ子のリストを閉じると、
    // 親のリストについても同じ判断が必要になる。親の項目も閉じていないため。
    li: bool,
}

impl Html {
    /// 開いているリストをすべて閉じる。リストの項目でない行は、すべてのリストを
    /// 終わらせる。リストの後の段落は、そのリストの中ではないため。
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
            // このリストを入れ子として含んでいた親の項目は、まだ開いている。
            self.li = !self.open.is_empty();
        }
        if self.li && !self.open.is_empty() {
            html.push_str("</li>\n");
            self.li = false;
        }
    }
}

/// コードブロックを出力する。 該当しない行では何も出力せず None を返す。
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
        i += 1; // the closing fence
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

/// 空行で、開いているリストを閉じる。 該当しない行では何も出力せず None を返す。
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

/// 水平線を出力する。 該当しない行では何も出力せず None を返す。
fn rule_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    if is_rule(raw) {
        o.close_lists();
        // **書いた形をそのまま記録する。** `---`・`***`・`___` はどれも水平線で、見た目も同じである。
        // ただし、テキストに戻す際に 1 つの形にまとめると、利用者の書いた行が書き換わり、
        // 同期先では差分になるため。
        o.html.push_str(&format!("<hr data-mark=\"{}\">\n", esc(t)));
        i += 1;
        return Some(i);
    }
    None
}

/// 見出しを出力する。 該当しない行では何も出力せず None を返す。
fn heading_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    if let Some((level, text)) = heading(raw) {
        o.close_lists();
        // アンカーを付ける。同じファイルの `[…](#usage)` のリンク先になるため。
        // README のリンクのほとんどは、同じファイルか隣のファイルを指す。それらを辿れない
        // 表示画面では、その文書が指すもののほとんどを開けないため。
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

/// 表を出力する。 該当しない行では何も出力せず None を返す。
fn table_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // 表。ヘッダー行・区切り行・`|` で始まる行が続くかぎりの本体からなる。
    if t.starts_with('|') && i + 1 < lines.len() && is_table_separator(&lines[i + 1]) {
        o.close_lists();
        let head = split_cells(raw);
        let aligns: Vec<Align> = split_cells(&lines[i + 1]).iter().map(|c| cell_align(c)).collect();
        let at = |n: usize| match aligns.get(n).copied().unwrap_or_default() {
            Align::Left => "",
            Align::Center => " style=\"text-align:center\"",
            Align::Right => " style=\"text-align:right\"",
        };
        // **区切り行は、元のテキストのまま保持する。**
        //
        // `Align` は 3 種類しか無く、`:---` と `---` はどちらも `Left` になる。見た目は同じでよいが、
        // `Align` だけから戻すと、**テキストに戻す際に `:---` が `---` になり**、利用者の書いた行が
        // 書き換わるため。長さ（`-----`）も同じである。表示は `style` が、テキストへの戻し方はこの属性が担う。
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

/// 画像だけの行を出力する。 該当しない行では何も出力せず None を返す。
fn image_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // 行そのものが画像であれば、画像として出力する。**画像かどうかの判断は
    // `note::lone_image` の 1 か所で行う。** iPhone 版が画像として表示する行をデスクトップ版が
    // テキストで表示すると、同じノートの表示が端末によって異なるため。
    if let Some(crate::note::Block::Image { alt, link }) = crate::note::lone_image(t) {
        o.close_lists();
        match safe_url(&link) {
            Some(src) => {
                // **大きさは代替テキストの中に書く**（Marp と同じ・依頼 413）。
                let (alt, size) = picture_size(&alt);
                o.html.push_str(&format!(
                    "<img src=\"{src}\" alt=\"{}\"{size}>\n",
                    esc(&alt)
                ));
            }
            // 表示できない参照先の場合は、書いてあったものをそのままテキストで表示する。
            // **隠して利用者が気づかないより、表示して残すほうがよいため。**
            None => o.html.push_str(&format!("<p>{}</p>\n", esc(t))),
        }
        i += 1;
        return Some(i);
    }
    None
}

/// 折りたたみ（<details>）を出力する。 該当しない行では何も出力せず None を返す。
fn details_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // **折りたたみ**（依頼 619）。長いコードなどを `<summary>` で折りたためるようにする。
    //
    // **新しい記法は作らない。** `<details>` は GitHub がそのまま折りたたむ形式であり、
    // メモ帳で開いた利用者にも「折りたたんであるもの」と読めるため。ambər だけの
    // 記号を作ると、同じノートがほかのアプリで正しく表示されない。
    //
    // **行全体がタグの場合だけ**折りたたみとする。本文の途中に `<details>` と書いただけで
    // 折りたたむと、山括弧を書いた行が表示されなくなるため（注記と同じ考え方）。
    //
    // 中身は通常どおり組み立てる（`render`）ため、折りたたんだ中にコードブロックも表も図も
    // 入れられる。折りたたみたいのは、たいてい長いコードブロックのため。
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
        // **入れ子も数える。** 中の `</details>` で外側の折りたたみを閉じると、
        // そこから下のすべてが折りたたみの外に表示されるため。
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
        // **押下する場所の無い折りたたみは作らない。** 見出しを書かなかった場合も、
        // 三角だけでなくテキストも表示する。閉じた状態で、何が折りたたんであるかを分かるようにするため。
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

/// GitHub と同じ形式の注記を出力する。 該当しない行では何も出力せず None を返す。
fn alert_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    let t = raw.trim();
    // GitHub と同じ形式の注記。`> [!NOTE]` に続く引用を、色の付いた枠にする。
    //
    // **注記は、引用の 1 行目に書いた場合だけ始まる。** 本文に `[!NOTE]` と書いただけで
    // 枠になると、角括弧を書いただけの行が表示されなくなるため。GitHub が
    // 読めるものと同じ 5 種類だけを受け付ける。増やすと、amber だけが表示できる
    // 記法になり、ノートが GitHub で正しく表示されないため。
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

/// 引用を出力する。 該当しない行では何も出力せず None を返す。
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

/// リストの項目を出力する。 該当しない行では何も出力せず None を返す。
fn list_block(o: &mut Html, lines: &[String], mut i: usize) -> Option<usize> {
    let raw = &lines[i];
    if let Some((mark, text, indent)) = list_item(raw) {
        // `list_item` は記号をそのまま返す。黒丸なら "•"、番号なら "1." である。
        let ord = mark != "•";
        // 1 から始まらない番号は `start` で渡す。書いた番号で表示しないと、
        // 途中から続ける番号付きのリスト（手順の続き）が毎回 1 に戻るため。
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
            // より深い階層の場合は、親の項目を開いたままにし、このリストをその中に入れる。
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
        // **行の記号を、そのまま保持する。** `- `・`* `・`+ ` はどれも同じ黒丸で、
        // `1. `・`1) ` はどれも番号である。見た目は同じだが、テキストに戻す際に 1 つの形に
        // まとめると、利用者の書いた行が書き換わるため。番号そのものも記録する
        // （`1. 1. 1.` と書いたリストを `1. 2. 3.` に振り直さないため）。
        let head = raw.trim_start();
        let mark_raw = &head[..head.len() - text.len()];
        let mark_at = format!(" data-mark=\"{}\"", esc(mark_raw));
        match task_item(&text) {
            // 元の行番号を一緒に持たせる。表示されているのに押下できないチェックボックスは、
            // 利用者にその行を自分で探させることになるため。`note::set_check` は
            // 行番号を受け取るため、デスクトップ版が切り替えるために必要な情報は行番号だけである。
            //
            // **`<span>` ではなく `<button>` で出力する。** 押下できるものは、操作できる要素として
            // 出力する必要があるため。`<span>` で出力すると、読み上げはただのテキストとして読み、
            // Tab キーでは移動できず、キーボードだけで操作する利用者には存在しないのと同じになる。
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

/// 段落を出力し、次の行番号を返す。段落は、ほかのどのブロックでもない行が続くかぎりである。
fn paragraph(o: &mut Html, lines: &[String], mut i: usize) -> usize {
    // 段落。この行と、それに続く、ほかのどのブロックでもない行からなる。
    //
    // **段落の中の改行は、改行として表示する。** GitHub（CommonMark）は段落の中の
    // 1 つの改行を空白にしてつなぐが、amber はつながない（`PAPER.ja.md` 六章）。
    //
    // 理由は見た目ではなく、**つなぐと文字が失われるため**である。「表示」画面は表示した
    // 結果からテキストに戻す（`paperToMd`）ため、空白でつないだ段落は**空白で
    // つながったまま保存される。** つまり、3 行で書いた段落が、画面で 1 文字
    // 入力した時点で 1 行になる。同期しているフォルダでは、その変更がすべて
    // 同期先へ差分として送られる。
    //
    // **ファイルは 1 文字も変わらない**（`\n` のまま）。変わるのは表示の方法だけである。
    // GitHub で表示するとつながって見えるが、日本語の間に半角の空白が入る表示は、
    // 記号を知らない利用者には「入力した改行が消えた」ように見えるため。行末の空白 2 つと `\` は、
    // これまでどおり改行として扱う（`inline_html` が判定する）。
    //
    // **行頭の空白は削らない。** 全角空白（`　`）はインデントであり、利用者が入力したものである。
    // `trim()` は全角空白も削るため、`trim_matches` で半角の空白と制御文字だけを除く。
    // 行末は除いてよい（行末の空白 2 つは `inline_html` が改行に変換したあとのため、
    // ここではもう意味を持たない）。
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
            // **折りたたみのタグで段落を区切る**（依頼 619）。区切らないと、
            // `もとの一行。` の次の行に `<details>` と書いただけで段落に取り込まれ、
            // 山括弧が文字として表示されるため。コードブロック（``` ）を `fence_lang` で
            // 区切るのと同じ考え方である。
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



/// **画像の大きさを、代替テキストの中の指定から読む**（依頼 413）。
///
/// 書き方は `![width:200px](猫.png)` で、Marp と同じである。新しい記法を作らない理由は、
/// **amber で作った書き方はほかのどこでも通じないため**である。
/// この書き方であれば、GitHub でも VS Code でも、この行はただの画像として表示され、壊れない。
///
/// 読むのは `width:`・`w:`・`height:`・`h:` の 4 つである。**残りは代替テキストとして**返す
/// ため、`![猫 w:200px](…)` は「猫」という説明の付いた 200px の画像になる。
///
/// 長さは**数値と単位だけ**を受け付ける。この値は `style` にそのまま入るため、
/// `}` や `;` の混ざったものは指定とみなさず、代替テキストの一部として残す
/// （表示されなくなるより、表示されるほうがよいため）。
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
    // **片方だけが指定された場合は、もう片方を比率に合わせる。** `width` だけを指定して
    // 高さを CSS のままにすると、`height:auto` を持たない表示環境で画像がゆがむため。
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

/// **画像の大きさを、押下して選択できるようにするための書き換え**（依頼 420）。
///
/// 記法を覚えていない利用者が、画像を押下して「小さめ」を選択すると、amber が
/// `![猫 w:200px](…)` と**書き込む。** 書き方は、記法を覚えている利用者が入力するものと同じである。
/// 2 つの方法の結果が同じ形になるため、片方で付けた大きさを、もう片方で変更できる。
///
/// `width` が `None` の場合は指定を外す（幅いっぱいに戻す）。
/// **代替テキストは変えない。** 利用者が書いた言葉のため、順番も含めてそのまま残す。
pub fn set_picture_size(line: &str, width: Option<&str>) -> String {
    let Some(crate::note::Block::Image { alt, link }) = crate::note::lone_image(line.trim()) else {
        // 画像の行でない場合は、何も変えない。読めないものを書き換えないため。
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
        // **大きさの指定は後ろに置く。** 代替テキストが先にあるほうが、コード画面を
        // 開いた利用者が「何の画像か」を先に読めるため。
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

/// 画像の行の説明文を書き換える（PAPER.ja.md 六章の甲・依頼 806）。大きさの指定はそのまま残す。
///
/// 改行は空白に、`[` `]` は全角に置き換える。そのまま書くと画像の記法が閉じ、画像が文字として表示されるためである。
/// 画像の行でない場合は、何も変えない。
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
        // **画像の行でないものは、変えない。**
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

        // 大きさの指定が無い画像は、これまでどおり表示する。
        let out = one("![猫](猫.png)");
        assert!(!out.contains("style="), "{out}");
        assert!(out.contains(r#"alt="猫""#), "{out}");

        // **大きさの指定に見えないものは、指定として扱わない。** `style` に利用者が書いた文字列を
        // そのまま入れる経路を作らないため。
        for bad in ["w:200}", "w:red", "w:", "w:1;color:red", "width:2em;x"] {
            let out = one(&format!("![{bad}](猫.png)"));
            assert!(!out.contains("style="), "{bad} が通った: {out}");
            assert!(out.contains("alt="), "{bad}: {out}");
        }
    }


    /// HTML の結果を確認する際は、**行のマーカーを外して比べる。**
    ///
    /// `data-line`・`data-span` は「元の何行目か」を記録する属性であり、HTML の組み立ての
    /// 一部ではない。文字列をそのまま比べると、マーカーを追加した際に、組み立てが変わっていないのに
    /// HTML の試験がすべて失敗するため。
    ///
    /// この関数は `super::to_html` と同じ名前のため、このモジュールの試験は自動でこの関数を
    /// 使う。マーカー自体を確認する試験だけが `super::to_html` を名前で指定する。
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
        // `find` はバイトを数え、走査は文字を数える。両者を混ぜると、
        // 日本語を挟んだ場合に span の**先まで**読み飛ばし、次の span の途中から
        // 文字が表示されるため、その状態にならないことを確認する。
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
        // 依頼 666。`READ_COUNT と LAST_UPDATED` を斜体として読むと、表示画面から
        // 書き戻した際に `READ*COUNT と LAST*UPDATED` になり、ファイル名も
        // Oracle のビュー名も壊れるため、斜体として読まないことを確認する。
        // `_` が 2 つ以上ある行だけが影響を受ける（1 つの場合は対にならないため）。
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
        // 語の中の `_` を見つけた時点で探すのをやめると、**手前の正しい強調まで失われる。**
        // 読み飛ばして、次の閉じの記号を探す必要がある。
        let out = to_html(&lines("_強調_ と MAX_LEN"));
        assert!(out.contains("<em>強調</em>"), "{out}");
        assert!(out.contains("MAX_LEN"), "{out}");
        // **閉じの候補が語の中にあっても、次を探す。** ここで探すのをやめると、
        // `_foo_bar_` の強調がすべて失われるため（CommonMark は中の `_` を文字として
        // 残したまま、最も後ろの `_` で閉じる）。
        let mid = to_html(&lines("_foo_bar_"));
        assert!(mid.contains("<em>foo_bar</em>"), "{mid}");
        // `*` は語の中でも強調にする（CommonMark の決まり。`_` だけが別扱い）。
        let star = to_html(&lines("a*b*c"));
        assert!(star.contains("a<em>b</em>c"), "{star}");
    }

    #[test]
    fn 閉じない三連記号は_元の形に戻す() {
        // 「3 つ並んでいたら必ず太字と斜体の両方」とすると、閉じていない記号のある行が
        // これまでと異なる形に読まれ、利用者が変更していない行の表示が変わるため。
        let out = to_html(&lines("***閉じていない**"));
        assert!(out.contains("<strong>*閉じていない</strong>"), "{out}");
        // 2 つ並んだ太字は、太字と斜体の両方ではない。
        assert_eq!(
            inline("**太****い**"),
            vec![Inline::Bold("太".into()), Inline::Bold("い".into())],
        );
        assert_eq!(inline("2 * 3 = 6"), vec![Inline::Text("2 * 3 = 6".into())]);
        assert_eq!(inline("`a***b***c`"), vec![Inline::Code("a***b***c".into())]);
        // **閉じの記号は 3 つ数える。** 中の `**` で閉じたことにすると、そこから
        // 3 文字読み飛ばすため `b` が表示されない。見た目だけでなく、文字が失われる。
        assert_eq!(inline("***a**b***"), vec![Inline::BoldItalic("a**b".into())]);
    }

    #[test]
    fn front_matter_は自己説明であって_本文ではない() {
        let out = to_html(&lines("---\ntitle: 週報\ntags: [仕事]\n---\n\n# 見出し\n"));
        assert!(!out.contains("title:"), "{out}");
        assert!(out.contains("見出し"), "{out}");
        // 先頭の `---` が front matter でない場合は、これまでどおり水平線とする。
        let rule = to_html(&lines("---\n\n本文。\n"));
        assert!(rule.contains("<hr"), "{rule}");
    }

    #[test]
    fn escape_を通っても色だけは残り_ほかは残らない() {
        let out = to_html(&lines("ふつうと<span style=\"color:#0E93A8\">シアン</span>。"));
        assert!(out.contains("<span style=\"color:#0e93a8\">シアン</span>"), "{out}");
        // ほかの HTML は、これまでどおり文字として表示する。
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

    /// **何にも囲まれていない URL は、クリックできるが、ファイルの内容は変わらない**（依頼 606・本人が決めた）。
    ///
    /// GitHub と同じく、書いた `https://…` はそのまま押下して開ける。ただし
    /// **ファイルの内容は 1 文字も変えない。** `[url](url)` に書き換えると、
    /// 利用者が入力していない記号が増え、ほかのアプリで開いた利用者には別の文字列に見えるため。
    /// 書き戻す側（`inlineToMd`）は、その目印（`data-bare`）を参照する。
    #[test]
    fn 裸の_url_は押せるが_文字は変わらない() {
        let got = super::to_html(&["見て https://example.com/a 。".to_string()]);
        assert!(got.contains("data-bare=\"1\""), "何にも囲まれていない URL の目印（data-bare）がありません: {got}");
        assert!(got.contains("href=\"https://example.com/a\""), "{got}");
        // **句点を URL に含めない。** `…/a。` は開けないリンク先になるため。
        assert!(!got.contains("/a。"), "句点は URL の外: {got}");
        // **英文の終止符も、文の一部として扱う。** 空白で区切られないため、末尾で除く。
        let dot = super::to_html(&["see https://example.com/a. next".to_string()]);
        assert!(dot.contains("href=\"https://example.com/a\""), "終止符は URL の外: {dot}");
        let comma = super::to_html(&["a https://example.com/b, b".to_string()]);
        assert!(comma.contains("href=\"https://example.com/b\""), "読点も外: {comma}");

        // `[テキスト](url)` はこれまでどおりであり、何にも囲まれていない URL の目印は付かない。
        let named = super::to_html(&["[例](https://example.com/a)".to_string()]);
        assert!(!named.contains("data-bare"), "名前付きのリンクに data-bare が付いています: {named}");

        // 括弧の中の url を 2 回読み取らない。
        let once = inline("[例](https://example.com/a)");
        assert_eq!(once.len(), 1, "{once:?}");

        // **直前が文字の場合は、URL の開始位置としない。**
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

    /// **折りたたみ**（依頼 619）。
    ///
    /// 記法は `<details>` である。GitHub がそのまま折りたたむ形式であり、メモ帳で開いた利用者にも
    /// 「折りたたんであるもの」と読めるため。**ambər だけの記号は作らない。**
    #[test]
    fn 折りたたみは_details_で出す() {
        let md = "<details>\n<summary>ながい **コード**</summary>\n\n                  ```js\nconst a = 1;\n```\n\n</details>\n";
        let got = to_html(&lines(md));
        assert!(got.contains("<details"), "畳みにならない: {got}");
        assert!(got.contains("<summary>ながい <strong>コード</strong></summary>"),
                "見出しの書式が出ない: {got}");
        // **中は通常どおり組み立てる。** 折りたたみたいのは、たいてい長いコードブロックのため。
        assert!(got.contains("<pre") && got.contains("const a = 1;"), "中の枠が出ない: {got}");
        // 山括弧が文字（`&lt;details&gt;`）として表示されていないこと。
        assert!(!got.contains("&lt;details"), "文字のまま出ている: {got}");

        // 見出しを書かなかった場合も、押下する場所があること。
        let bare = to_html(&lines("<details>\n\n中身\n\n</details>\n"));
        assert!(bare.contains("<summary>詳しく</summary>"), "{bare}");

        // `open` と書いてある場合は、初めから開いた状態で表示する。
        let open = to_html(&lines("<details open>\n\n中身\n\n</details>\n"));
        assert!(open.contains("<details open"), "{open}");

        // **入れ子も数える。** 中の `</details>` で外側の折りたたみを閉じると、
        // そこから下のすべてが折りたたみの外に表示されるため。
        let nest = to_html(&lines(
            "<details>\n<summary>そと</summary>\n\n<details>\n<summary>なか</summary>\n\n             おく\n\n</details>\n\n</details>\n\nそと側の段\n",
        ));
        assert_eq!(nest.matches("<details").count(), 2, "{nest}");
        assert!(nest.contains("<p data-line") || nest.contains("そと側の段"), "{nest}");
        // 外側の折りたたみの中に、内側の折りたたみが入っていること。
        let outer = &nest[nest.find("<details").unwrap()..];
        assert!(outer.find("なか").unwrap() < outer.find("</details>").unwrap(), "{nest}");

        // **行全体がタグの場合だけ**折りたたみとする。本文の途中に書いた山括弧は文字のまま表示する。
        let mid = to_html(&lines("これは <details> という札です\n"));
        assert!(mid.contains("&lt;details&gt;"), "文字のまま出ない: {mid}");

        // **段落の次の行でも折りたたみになる**（段落に取り込まれない）。
        let after = to_html(&lines("まえの段。\n<details>\n\n中身\n\n</details>\n"));
        assert!(after.contains("<p") && after.contains("<details"), "飲み込まれた: {after}");
    }

    #[test]
    fn 閉じていない記号はテキストのまま() {
        // 対になっていないアスタリスクは、アスタリスクのまま表示する。閉じない強調の開始として
        // 扱うと、その行の残りがすべて強調になるため。
        assert_eq!(inline("2 * 3 = 6"), vec![Inline::Text("2 * 3 = 6".into())]);
    }

    #[test]
    fn コードが強調より優先される() {
        // バッククォートの中の `*` はアスタリスクとして表示する。利用者が `*` をバッククォートで
        // 囲むのは、そのためである。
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
        // **注記は、引用の 1 行目に書いた場合だけ始まる。** 本文に書いた角括弧が
        // 表示されなくなると、書いたものと表示が異なるため。
        let out = to_html(&lines("本文に [!NOTE] と書いた\n"));
        assert!(out.contains("[!NOTE]"), "本文の角括弧が消えた: {out}");
        // 知らない種類は、通常の引用として表示する。amber だけが表示できる記法を増やさないため。
        let out = to_html(&lines("> [!SPICY]\n> から\n"));
        assert!(!out.contains("alert"), "知らない種類が枠になった: {out}");
    }

    #[test]
    fn かたまりは元の行を持って出る() {
        // 表示画面で直接編集するために必要である。クリックしたブロックの元のテキストを
        // 取得できないと、表示画面は閲覧専用のままになるため。
        let out = super::to_html(&lines("---\ntitle: t\n---\n\n# 題\n\n本文。\n続き。\n"));
        assert!(out.contains("<h1 id=\"題\" data-line=\"4\" data-span=\"1\">"), "{out}");
        // 2 行にわたる段落は、**1 つのブロックで 2 行分**になる。
        assert!(out.contains("<p data-line=\"6\" data-span=\"2\">"), "{out}");

        // コードブロックは、閉じるまでが 1 つのブロックになる。
        let out = super::to_html(&lines("```\na\nb\n```\nあと\n"));
        assert!(out.contains("<pre data-line=\"0\" data-span=\"4\">"), "{out}");

        // **終了タグには挿入しない。** 箇条書きの 2 つ目の項目は前の項目を閉じてから
        // 始まるため、単純に「次の `>`」を探すと `</li data-line=…>` になるため。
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
        // `javascript:` は古くからある攻撃の手口であり、README は外部から来たファイルのため。
        // テキストは表示されるが、クリックしてもどこへも移動しない。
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
        // **区切り行は、元のテキストのまま保持する。** `Align` は 3 種類しか無く、
        // `:-` と `-` はどちらも `Left` になる。見え方は同じでよいが、
        // テキストに戻す際に `:-` が `---` になると、利用者の書いた行が書き換わるため。
        assert!(html.contains(r#"data-sep=":-""#), "{html}");
        assert!(html.contains(r#"data-sep="--:""#), "{html}");
    }

    #[test]
    fn 入れ子のリストは順に閉じる() {
        let html = to_html(&lines("- one\n  - deep\n- two"));
        assert_eq!(html.matches("<ul>").count(), 2, "{html}");
        assert_eq!(html.matches("</ul>").count(), 2, "{html}");
        // **`<li` で数える。** 項目は記号を保持するため `<li data-mark=…>` の形であり、
        // `<li>` で数えると 0 になるため。`</li>` は `<` の次が `/` のため、`<li` には一致しない。
        assert_eq!(html.matches("<li").count(), 3, "{html}");
        assert_eq!(html.matches("</li>").count(), 3, "{html}");
    }

    #[test]
    fn 入れ子のリストは親の項目の中に入る() {
        // `<li>one</li><ul>…</ul>` の形で出力すると、ブラウザは受け付けるが、
        // 入れ子が異なるかのようにインデントされるため、`<ul>` が親の `</li>` より前にあることを確認する。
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
        // 最も外側のリストの記録を、`</ul>` を出力せずに捨てると、リストの後の段落がリストの中に入り、
        // リストのある文書のすべてで、以降の段落がインデントされたままになるため、閉じることを確認する。
        let html = to_html(&lines("- one\n  - deep\n- two\n\npara"));
        assert_eq!(html.matches("<ul>").count(), html.matches("</ul>").count(), "{html}");
        assert!(html.find("</ul>").unwrap() < html.find("<p>para").unwrap(), "{html}");
    }

    #[test]
    fn 改行で折り返した段落は一つの段落() {
        let html = to_html(&lines("one\ntwo\n\nthree"));
        assert_eq!(html.matches("<p>").count(), 2, "{html}");
        // **段落は 1 つである。ただし、改行は改行として表示する**（`PAPER.ja.md` 六章）。
        // `one two` と空白でつなぐと、「表示」画面はこの結果からテキストに戻すため、
        // **つないだまま保存され、3 行の段落が 1 行になる**ため。
        assert!(html.contains("<p>one<br>two</p>"), "{html}");
    }

    #[test]
    fn 行末の改行のマークは_そのまま憶える() {
        // 空白 2 つと `\` は、どちらも「ここで改行」を表すマークである。amber は改行を
        // そのまま表示するため**見た目は同じ**だが、利用者が入力した文字のため、
        // テキストに戻す際にそのまま復元できるように保持する。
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
        // インデントは利用者が入力した文字である。`trim()` は全角空白も削るため、削るものを
        // 半角の空白と tab に限っている。
        let html = to_html(&lines("　字下げた段落。"));
        assert!(html.contains("<p>　字下げた段落。</p>"), "{html}");
    }

    #[test]
    fn 波線の枠も_枠として組む() {
        // `~~~` を読まないと、中のテキストが段落として整形され、`~~` が
        // 取り消し線として読まれるため。つまり、**コードが Markdown として解釈される。**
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
        // 空白 2 つはハイフン 2 つになり、そのあいだで除かれたダッシュも同様に扱う。
        // GitHub の slugger がそのように処理し、README のリンクはその結果に対して書かれているため。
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
