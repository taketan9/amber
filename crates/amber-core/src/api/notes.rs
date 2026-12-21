//! ノートの読み書き・書式・検索・画像・ロックの操作。
//! `api::call` の対応表から呼ばれる。引数と結果の形は `api.rs` の説明のとおりである。

use super::*;

pub(super) fn version(_p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "amber": env!("CARGO_PKG_VERSION"),
        // このビルドにデスクトップ版の機能（feature `desktop`）が含まれているかを返す。
        // iPhone 版のビルドでは false になる。
        "desktop": crate::DESKTOP,
    }))
}

/// ディレクトリ配下のすべてのノートを返す。デスクトップ版と iPhone 版で同じ走査を使う。
pub(super) fn notes(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let dir = std::path::PathBuf::from(arg(p, "path"));
    if !dir.is_dir() {
        anyhow::bail!("{} を開けません", dir.display());
    }
    let limits = crate::survey::Limits {
        depth: p["depth"].as_u64().unwrap_or(6) as usize,
        rows: crate::survey::ALL,
        hidden: false,
        // フォルダの大きさは、この操作では使わないため数えない（数えると時間がかかるため）
        size_budget: 0,
    };
    // **フォルダを開いた際に、以前の隠しフォルダの内容を移す。** `.cian` と `.amber` の
    // 2 つが利用者のノートのフォルダに並んだままにすると、いずれ片方だけが削除されるため。
    // 移すものが無い場合は何もしない。
    crate::notebook::tidy(&dir);
    let stop = std::sync::atomic::AtomicBool::new(false);
    let (found, walk) = crate::note::list(&dir, limits, &stop);
    let book = crate::notebook::read(&dir);
    // **共有かどうかは、フォルダの中の印で判断する。** 設定に書くと、共有した相手の amber には
    // 伝わらず、受け取った利用者が自分で設定し直す必要があるため（`notebook::SHARE_MARK` のコメント）。
    let shares = crate::notebook::shares(&dir, &walk.rows);
    let inbox = crate::notebook::received(&dir).map(|(rel, _)| rel);
    let shelves = star_shelves(&book, &found);
    let notes: Vec<serde_json::Value> = found.iter().map(|f| note_row(f, &shares, inbox.as_ref())).collect();
    // フォルダの一覧も同じ走査の結果から作成する。**ノートからではなく、ディレクトリから作成する。**
    // 作成したばかりのノートブックは空のため、中のノートから作成した一覧には表示されない。
    // その場合、利用者は「フォルダが作成されなかった」と区別できないため。
    let mut books: Vec<String> = walk
        .rows
        .iter()
        .filter(|r| r.is_dir && r.rel != "attachments")
        .filter(|r| !r.rel.split('/').any(|p| p == "attachments"))
        .map(|r| r.rel.clone())
        .collect();
    books.sort();
    // ロックされたフォルダを集める（依頼 629）。**同じ走査の結果から取得する。** デスクトップ版が
    // フォルダごとに問い合わせ直すと、一覧を作成するたびに何十回も呼び出しが発生するため。
    // ルート自身も確認する（保存ディレクトリ全体のロック）。
    let locks: Vec<String> = std::iter::once(String::new())
        .chain(books.iter().cloned())
        .filter(|rel| dir.join(rel).join(crate::lock::MARK).exists())
        .collect();
    // **まだダウンロードされていないノートを集める。** iCloud は中身を削除して
    // `.買い物リスト.md.icloud` というプレースホルダを置くため、名前が異なり一覧に表示されない。
    // 何も表示しないと、利用者には「ノートが消えた」ように見えるが、
    // 実際にはダウンロードを待てば元に戻るため、その旨を画面に伝える。
    let waiting: Vec<serde_json::Value> = crate::cloud::waiting(&dir, &walk.rows)
        .into_iter()
        .map(|at| {
            serde_json::json!({
                "of": at.file_name().and_then(|f| f.to_str()).unwrap_or(""),
                // 本来のパス。iPhone 版はこのパスを iOS に渡して、ダウンロードを依頼する。
                "at": at.to_string_lossy(),
            })
        })
        .collect();
    Ok(serde_json::json!({
        "root": dir.display().to_string(),
        // **共有のフォルダは 1 つとは限らない。** 家族用と仕事用のフォルダが両方あってよい。
        // 共有の目印はフォルダごとに置くため、数を制限する理由が無い。
        "shares": shares.iter().map(|s| serde_json::json!({
            "at": s,
            "by": crate::notebook::share_mark(&dir.join(s))
                .map(|m| m.by).unwrap_or_default(),
            // ほかの人から受け取ったフォルダか。受け取ったフォルダには、招待の操作を表示しない。
            "received": inbox.as_deref() == Some(s.as_str()),
        })).collect::<Vec<_>>(),
        "waiting": waiting,
        "books": books,
        // ロックされたフォルダ（ルートからの相対パス。空はルート自身）。
        "locks": locks,
        "stars": shelves,
        "colors": book.colors,
        // 共有へ入れたノートの、元のフォルダ。**一覧と一緒に渡す。** メニューに
        // 「どこへ戻すか」を表示するために必要なため（別に問い合わせると、
        // 押下する前に情報を使い切ってしまうため）。
        "came": book.came,
        "notes": notes,
        "partial": walk.partial().then(|| serde_json::json!({
            "whole_to": walk.whole_to(),
            "stopped": walk.stopped_at.is_some(),
            "unopened": walk.unopened,
        })),
    }))
}

/// お気に入りのフォルダを集める。ノートが実際に入っているフォルダに加えて、作成しただけで
/// まだ空のフォルダも含める。空のフォルダを含めないと、最後のノートを外した時点で
/// フォルダが一覧から消え、amber がフォルダを失ったように見えるため。
fn star_shelves(book: &crate::notebook::Book, found: &[crate::note::Found]) -> Vec<String> {
    let mut shelves: Vec<String> = book.stars.clone();
    for f in found {
        if let Some(sh) = f.note.star.clone() {
            // 途中の階層もすべて含める。`買い物/週次` にノートがある場合は、`買い物` も、
            // 直下にノートがあるかどうかに関わらず、存在するフォルダとして扱う。
            let parts: Vec<&str> = sh.split('/').filter(|p| !p.is_empty()).collect();
            for n in 1..=parts.len() {
                shelves.push(parts[..n].join("/"));
            }
        }
    }
    shelves.sort();
    shelves.dedup();
    shelves
}

/// 一覧の1行（ノート1件）を、画面に渡す形にする。
fn note_row(f: &crate::note::Found, shares: &[String], inbox: Option<&String>) -> serde_json::Value {
    let n = &f.note;
    serde_json::json!({
        "path": n.path.display().to_string(),
        "rel": f.rel,
        // そのノートが入っているディレクトリ（ルートからの相対パス）。
        // デスクトップ版と同じく、ノートブックはディレクトリを指す。
        "book": f.rel.rsplit_once('/').map(|(d, _)| d).unwrap_or(""),
        "title": n.title,
        "excerpt": n.excerpt,
        "tags": n.tags,
        "updated": n.updated,
        "created": n.created,
        "bytes": n.bytes,
        "star": n.star,
        // iPhone 版が一覧を絞り込む際の照合対象。`#仕事` でデスクトップ版と同じノートが
        // 見つかるように、iPhone 版で作成させず、core から送る。
        // iPhone 版で作成させると、端末によって検索の結果が異なるようになるため。
        "search": crate::note::haystack(n),
        // **家族と共有しているノートかどうか。** 判断は core の 1 か所で行う。
        // デスクトップ版と iPhone 版に別々に書くと、片方にだけ「共有」と表示される
        // ノートができるため。
        "shared": crate::notebook::shared(
            shares,
            f.rel.rsplit_once('/').map(|(d, _)| d).unwrap_or(""),
        ),
        // **ほかの人から受け取った共有フォルダのノートかどうか**（RQ-F-SYN-23）。
        // 画面は、このノートに「移動」と「共有をやめる」を表示しない。
        "received": inbox.is_some_and(|d| crate::notebook::inside(&f.rel, d)),
        // **クラウドの同期が作った競合のコピーであれば、その情報を返す。**
        // 一覧からは除かない。除くと、利用者が中身を取り戻す手段が無くなるため。
        // 一覧に表示したうえで、目印を付ける。
        "clash": n.path.file_name()
            .and_then(|f| f.to_str())
            .and_then(crate::cloud::shape)
            .filter(|s| s.kind == crate::cloud::Kind::Clash)
            .map(|s| serde_json::json!({ "of": s.of, "by": s.by })),
    })
}

/// ノート 1 件の本文と、読んだ時点でのファイルの状態（スタンプ）を返す。
///
/// スタンプも一緒に返す。iPhone 版は保存の際にスタンプを渡し直す必要があるため。
/// この仕組みは、同期したディレクトリを 2 台の端末で使う場合に、相手の変更を上書きしないためのものである。
/// 「このファイルは自分が開いたときのままか」の判断は core が行い、呼び出し側は判断の方法を知らなくてよい。
pub(super) fn read(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let path = std::path::PathBuf::from(arg(p, "path"));
    let f = crate::text::read(&path)?;
    let stamp = crate::stamp::of(&path);
    Ok(serde_json::json!({
        "text": f.lines.join("\n"),
        "encoding": format!("{:?}", f.encoding),
        "eol": format!("{:?}", f.eol),
        "bom": f.bom,
        "trailing_eol": f.trailing_eol,
        "stamp": stamp.as_ref().map(stamp_json),
    }))
}

/// ノートを保存する。ただし、先にほかの端末が書き込んでいた場合は保存しない。
///
/// 文字コード・改行コード・末尾の改行は、ファイル自身のものをここでもう一度読む。
/// Shift_JIS と CRLF で読んだノートは、その形式で保存する。iPhone 版が UTF-8 と LF で
/// 保存すると、Mac からは、編集していない行も含めてすべての行が変更されたように見えるため。
pub(super) fn write(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let path = std::path::PathBuf::from(arg(p, "path"));
    let text = arg(p, "text");
    keep_out(p, &path)?;
    let force = p["force"].as_bool().unwrap_or(false);
    if !force {
        if let Some(expect) = p.get("stamp").and_then(json_stamp) {
            if crate::stamp::changed(&path, &expect) {
                return Ok(serde_json::json!({
                    "conflict": true,
                    "why": crate::stamp::describe(&path, &expect),
                }));
            }
        }
    }
    // まだ存在しないノートは新規のノートとして扱い、失敗にしない。
    // iPhone 版は作成したばかりのノートを書き込むため。
    let mut f = crate::text::read(&path).unwrap_or_default();
    // **「今だけ編集する」で保存しても、ロックは外れない**（依頼 629）。保存は front matter も
    // 含めて書き直すため、`locked: true` の行が無い内容を書くとロックまで外れるため。
    // ロックを外す操作は「ロックをやめる」だけにする、と本人が決めた。
    let text = if crate::lock::note_locked(&path) {
        crate::note::set_field(&text, "locked", Some("true"))
    } else {
        text
    };
    f.lines = text.split('\n').map(|l| l.to_string()).collect();
    crate::text::write(&path, &f)?;
    Ok(serde_json::json!({
        "ok": true,
        "stamp": crate::stamp::of(&path).as_ref().map(stamp_json),
    }))
}

/// 新しいノートを作成する。名前も中身の形も、デスクトップ版と同じ規則で決める。
pub(super) fn new(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let dir = std::path::PathBuf::from(arg(p, "dir"));
    keep_out(p, &dir.join("新しいノート.md"))?;
    let at = crate::note::create(
        &dir,
        &arg(p, "title"),
        &crate::note::today(),
        &crate::note::now_stamp(),
    )?;
    Ok(serde_json::json!({
        "path": at.display().to_string(),
        "name": at.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default(),
    }))
}

/// ノートを表示の単位（ブロック）に分割して返す。iPhone 版の表示画面が使う。
/// どの行が見出しかは `crate::note` が決め、見出しをどう表示するかは iPhone 版が決める。
/// 逆に分けると、Rust の試験の対象外の場所に Markdown のパーサーを置くことになるため。
pub(super) fn blocks(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = if p["text"].is_string() {
        arg(p, "text")
    } else {
        let path = std::path::PathBuf::from(arg(p, "path"));
        crate::text::read(&path)?.lines.join("\n")
    };
    use crate::note::Block;
    // 行の色付きの部分を求める。core で求めることで、デスクトップ版と iPhone 版の
    // ノートの解釈が同じになる。
    fn runs(text: &str) -> serde_json::Value {
        serde_json::Value::Array(
            crate::note::spans(text)
                .into_iter()
                .map(|s| serde_json::json!({ "text": s.text, "color": s.color }))
                .collect(),
        )
    }
    let out: Vec<serde_json::Value> = crate::note::blocks(&text)
        .into_iter()
        .map(|b| match b {
            Block::Heading { level, text, line } => serde_json::json!({
                "kind": "heading", "level": level, "runs": runs(&text),
                "text": text, "line": line,
            }),
            Block::Paragraph(text) => serde_json::json!({
                "kind": "paragraph", "runs": runs(&text), "text": text,
            }),
            Block::Bullet(text) => serde_json::json!({
                "kind": "bullet", "runs": runs(&text), "text": text,
            }),
            Block::Check { done, text, line } => serde_json::json!({
                "kind": "check", "done": done, "runs": runs(&text), "text": text, "line": line,
            }),
            Block::Numbered { n, text } => serde_json::json!({
                "kind": "numbered", "n": n, "runs": runs(&text), "text": text,
            }),
            Block::Quote(text) => serde_json::json!({
                "kind": "quote", "runs": runs(&text), "text": text,
            }),
            Block::Code { lang, text } => {
                serde_json::json!({ "kind": "code", "lang": lang, "text": text })
            }
            Block::Image { alt, link } => {
                serde_json::json!({ "kind": "image", "alt": alt, "link": link })
            }
            // **セルは `runs` を付けて渡す。** 表の中にも太字は書かれる。
            // 受け取る側が自分で `**` を取り除くと、Markdown を解釈する処理が
            // 2 か所に増えるため。
            Block::Table { head, align, rows } => serde_json::json!({
                "kind": "table",
                "align": align.iter().map(|a| match a {
                    crate::markdown::Align::Center => "center",
                    crate::markdown::Align::Right => "right",
                    crate::markdown::Align::Left => "left",
                }).collect::<Vec<_>>(),
                "head": head.iter().map(|c| serde_json::json!({
                    "runs": runs(c), "text": c,
                })).collect::<Vec<_>>(),
                "rows": rows.iter().map(|r| r.iter().map(|c| serde_json::json!({
                    "runs": runs(c), "text": c,
                })).collect::<Vec<_>>()).collect::<Vec<_>>(),
            }),
            Block::Alert { kind, body } => serde_json::json!({
                "kind": "alert", "alert": kind,
                "body": body.iter().map(|t| serde_json::json!({
                    "runs": runs(t), "text": t,
                })).collect::<Vec<_>>(),
            }),
            Block::Rule => serde_json::json!({ "kind": "rule" }),
        })
        .collect();
    Ok(serde_json::json!({ "blocks": out }))
}

/// 書式のボタンを 1 回押下した結果を返す。**押下したときに何が起きるかは、core が決める。**
///
/// 呼び出し側が渡すのは**選択された文字列だけ**で、位置は渡さない。JS は UTF-16 の単位で
/// 数え、Rust は文字で数えるため、絵文字が 1 つ混ざると境目がずれるため。
/// 呼び出し側は、返した文字列で選択範囲を置き換える。
pub(super) fn mark(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let with = arg(p, "with");
    let out = match arg(p, "kind").as_str() {
        "wrap" => crate::markdown::marks::wrap(&text, &with),
        "line" => crate::markdown::marks::prefix(&text, &with),
        "heading" => crate::markdown::marks::deepen(&text),
        // `with` は深さ（`"2"` で `##`、`"0"` で見出しをやめる）。
        "head" => crate::markdown::marks::level(
            &text,
            with.parse::<usize>().unwrap_or(1),
        ),
        other => anyhow::bail!("知らないマークです: {other}"),
    };
    Ok(serde_json::json!({ "text": out }))
}

/// caret のある行を含むブロックの、最後の行の番号を返す（依頼 772）。
///
/// 「コード」画面の表と水平線は、この行の後ろに入れる。行の番号（0 から数える）は、
/// UTF-16 と文字の数え方の違いの影響を受けないため、位置として渡してよい。
pub(super) fn block_end(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let line = p["line"].as_u64().unwrap_or(0) as usize;
    Ok(serde_json::json!({ "line": crate::markdown::marks::block_end(&text, line) }))
}

/// ファイルを 1 つだけ、ノートとして読む。
///
/// `notes` はフォルダを走査する操作のため、**amber の保存ディレクトリの外にあるファイル**には
/// 使えない。一方で、画面の側がタイトルを自分で決めると、そのファイルだけ別の規則のタイトルになるため。
/// タイトルの規則（`title:` → 最初の見出し → 本文の 1 行目 → ファイル名）は `note::read` の 1 か所にある。
pub(super) fn note(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let path = std::path::PathBuf::from(arg(p, "path"));
    let Some(n) = crate::note::read(&path, 40) else {
        anyhow::bail!("{} を読めません", path.display());
    };
    Ok(serde_json::json!({
        "path": n.path.display().to_string(),
        "rel": n.path.file_name().map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default(),
        "book": "",
        "title": n.title,
        "excerpt": n.excerpt,
        "search": crate::note::haystack(&n),
        "star": n.star,
        "tags": n.tags,
        "updated": n.updated,
        "created": n.created,
        "bytes": n.bytes,
    }))
}

/// 表示画面の HTML を返す。**HTML の組み立ては core が行い、見た目は画面の側が決める。**
///
/// `blocks` とは別の操作にする理由は、デスクトップ版と iPhone 版で表示の方法が異なるためである。
/// iPhone 版は SwiftUI の View を組み立てるため `blocks` を使い、デスクトップ版は
/// HTML を流し込むほうが速い。**解釈は 1 つである。** どちらも `note::blocks` と同じ
/// 行単位の読み方を使い、異なるのは最後の組み立てだけである。
///
/// エスケープ（`javascript:` を除く、`onclick` も `class` も文字として表示する、
/// 色は確認済みの 6 桁だけを通す）は `markdown::to_html` の中で行う。
/// **ここに追加すると、エスケープの処理が 2 か所になるため。**
pub(super) fn html(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = if p["text"].is_string() {
        arg(p, "text")
    } else {
        let path = std::path::PathBuf::from(arg(p, "path"));
        crate::text::read(&path)?.lines.join("\n")
    };
    let lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
    Ok(serde_json::json!({ "html": crate::markdown::to_html(&lines) }))
}

/// ノートをお気に入りフォルダに入れる、または外す。
///
/// ほかの編集と同じく、テキストを受け取ってテキストを返す。お気に入りの情報は
/// ノート自身の front matter の 1 行のため、ノートと一緒に移動し、
/// Mac でも同じ項目を読む。
pub(super) fn star(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let shelf = p["shelf"].as_str();
    let out = match shelf {
        // `star:` ではなく `star: true` と書く。`note::star` は、値の無い `star:` を
        // 「お気に入りではない」と読むため。
        Some("") => crate::note::set_field(&text, "star", Some("true")),
        Some(sh) => crate::note::set_field(&text, "star", Some(sh)),
        None => crate::note::set_field(&text, "star", None),
    };
    // `pinned` は、お気に入りに今の名前が付く前の書き方である。残しておくと、
    // お気に入りから外したあともお気に入りとして読まれるため、削除する。
    let out = crate::note::set_field(&out, "pinned", None);
    Ok(serde_json::json!({ "text": out }))
}

/// **タイトルに合わせてファイル名を変更する**（依頼 492）。変更した場合は新しいパスを返す。
/// いつ呼ぶかは呼び出し側が決める（タイトルの欄から離れた場合・ノートから離れた場合）。
pub(super) fn settle(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let note = std::path::PathBuf::from(arg(p, "note"));
    match crate::naming::settle(&root, &note)? {
        Some((to, rewrote)) => Ok(serde_json::json!({
            "path": to.display().to_string(), "renamed": true, "rewrote": rewrote,
        })),
        None => Ok(serde_json::json!({ "path": note.display().to_string(), "renamed": false, "rewrote": false })),
    }
}

/// テキストを色の span で囲む。形式は amber が読む形式と同じにする。この処理は画面の側ではなく
/// core に置く。記法は 1 つの決まりごとであり、書く場所が 2 か所あると、
/// 片方を修正した時点で記法が 2 種類になるため。
pub(super) fn paint(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "text": crate::note::paint(&arg(p, "text"), &arg(p, "color")),
    }))
}

/// フォルダに付けられる色の一覧を返す。**色の定義は core が持つ。** デスクトップ版と
/// iPhone 版に同じ表を別々に書くと、色の値が端末によって異なるようになるため。
pub(super) fn palette(_p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "colors": crate::notebook::PALETTE
            .iter()
            .map(|(hex, name)| serde_json::json!({ "hex": hex, "name": name }))
            .collect::<Vec<_>>(),
    }))
}

/// 検索ボックスの入力の意味を、語のグループとして返す。
///
/// ノートごとではなく、クエリごとに 1 回問い合わせる。クエリの意味は決まりごとであり、core で決めるため。
/// iPhone 版のメモリ上にある一覧に対して照合する処理は、iPhone 版が行う。
pub(super) fn terms(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    // 画面の側は **項目ごとに探し分ける**（タイトルだけ・タグだけ・フォルダだけ）。
    // そのため項目の情報（`field`）も返す。文字列だけを渡すと、`tag:定型` と入力しても
    // 「tag:定型」という文字列を本文から探すことになるため。
    let groups: Vec<serde_json::Value> = crate::note::terms(&arg(p, "q"))
        .into_iter()
        .map(|g| {
            serde_json::Value::Array(
                g.into_iter()
                    .map(|t| serde_json::json!({
                        "field": t.field, "word": t.word, "not": t.not,
                    }))
                    .collect(),
            )
        })
        .collect();
    Ok(serde_json::json!({ "groups": groups }))
}

/// ノートを front matter と本文に分ける。
///
/// **編集画面が本文だけを表示できるようにするため。** front matter は amber の管理情報
/// （タイトル・日付・設定画面から設定したタグ）であり、front matter を入力していない利用者が、
/// 本文の 1 行目に移動するためにスクロールする必要は無い。
/// front matter がどこで終わるかは `note::front` が決め、表示画面もデスクトップ版も
/// 同じ結果を使う。
pub(super) fn split(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let lines: Vec<String> = text.lines().map(str::to_string).collect();
    let n = crate::note::front(&lines).lines;
    // バイト位置で切らず、行から組み立て直す。ノートは改行で終わらない場合があり、
    // front matter の部分は自分の改行を保つ必要があるため。
    let head = if n == 0 {
        String::new()
    } else {
        let mut h = lines[..n].join("\n");
        h.push('\n');
        h
    };
    let body = text.get(head.len()..).unwrap_or("").to_string();
    Ok(serde_json::json!({ "head": head, "body": body }))
}

/// チェックボックスを 1 つ切り替える。どのチェックボックスかは行番号で指定する。
///
/// ほかの編集と同じく、テキストを受け取ってテキストを返す。呼び出し側が通常の手順で
/// 保存するため、チェックボックスを押下する操作も、入力と同じく、ディスク上のファイルとの
/// 競合の確認を通る。この確認は特に重要である。チェックボックスは、利用者が
/// 編集画面を開かずに行う唯一の編集のため。
pub(super) fn check(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let line = p["line"].as_u64().unwrap_or(0) as usize;
    let done = p["done"].as_bool().unwrap_or(false);
    Ok(serde_json::json!({ "text": crate::note::set_check(&text, line, done) }))
}

/// 一覧が既に持っている情報だけでなく、ノートの本文の全体を検索する。
///
/// 一覧はノートごとに 1 行の情報（タイトル・タグ・先頭 100 文字）を持ち、検索欄はそれに対して
/// すぐに絞り込む。ただし、利用者が覚えている文は、たいてい本文のもっと下にあるため、
/// この操作でファイルを走査して検索する。
pub(super) fn find(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let cap = p["limit"].as_u64().unwrap_or(200) as usize;
    let cancel = std::sync::atomic::AtomicBool::new(false);
    // 検索の判断は core の `note::find` で行う。**cian の grep は使わない。** cian の grep は
    // 入力した文字列をそのまま含むかを調べるだけで、デスクトップ版の `/` の絞り込みの
    // AND と OR が使えないため。`note::find` を使うと、同じ言葉で検索した場合に、
    // どのフロントエンドでも同じノートが見つかる。結果は 1 つのノートにつき 1 行である。
    let hits: Vec<serde_json::Value> = crate::note::find(
        &root,
        &arg(p, "needle"),
        cap,
        // 一覧と同じ深さで、件数の上限なしで検索する（依頼 692）。既定の上限（600 項目・3 階層）では、
        // ノートの多い利用者の検索で、一致するはずのノートの一部しか見つからないため
        crate::survey::Limits { depth: 6, rows: crate::survey::ALL, ..Default::default() },
        &cancel,
    )
    .into_iter()
    .map(|h| {
        serde_json::json!({
            "path": h.path.display().to_string(),
            "line": h.line,
            "text": h.text,
        })
    })
    .collect();
    Ok(serde_json::json!({ "hits": hits }))
}

/// タグを付ける、または外す。テキストを受け取ってテキストを返す。呼び出し側は
/// ほかの編集と同じ手順で保存するため、タグの変更も入力と同じ競合の確認を通る。
/// この操作が自分でファイルを書くと、ノートを保存する経路が 2 つになり、
/// 2 つ目の経路がほかの人の書いた段落を上書きして消す場合があるため。
pub(super) fn settags(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let tags: Vec<String> = p["tags"]
        .as_array()
        .map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect())
        .unwrap_or_default();
    Ok(serde_json::json!({
        "text": crate::note::set_tags(&arg(p, "text"), &tags),
    }))
}

/// front matter の単純なフィールドを 1 つ設定または削除する（`pinned` など、どのフィールドでもよい）。
/// テキストを受け取ってテキストを返すため、ほかの編集と同じ手順で保存される。
pub(super) fn setfield(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let value = p["value"].as_str();
    Ok(serde_json::json!({
        "text": crate::note::set_field(&arg(p, "text"), &arg(p, "key"), value),
    }))
}

/// 画像の大きさを、押下して選択した大きさに書き換える（依頼 420）。
/// **書き方を決めるのは core の 1 か所である。** デスクトップ版と iPhone 版が別々に文字列を
/// 書き換えると、片方で付けた大きさを、もう片方が読めない形式になるため。
/// 画像の説明文を返す。`alt` を渡した場合は、説明文を書き換えた行も返す（依頼 806）。
pub(super) fn imgalt(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let line = arg(p, "line");
    Ok(serde_json::json!({
        "alt": crate::markdown::picture_alt(&line),
        "line": p["alt"].as_str().map(|a| crate::markdown::set_picture_alt(&line, a)).unwrap_or(line.clone()),
    }))
}

pub(super) fn imgsize(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let width = p["width"].as_str();
    Ok(serde_json::json!({
        "line": crate::markdown::set_picture_size(&arg(p, "line"), width),
    }))
}

/// タブの数の上限を超えたときに閉じるタブを返す（依頼 556）。デスクトップ版と iPhone 版が、
/// タブを開いたあとに呼ぶ。`tabs` は `{path, seen, dirty}` の配列である。
pub(super) fn tabtrim(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let tabs: Vec<crate::tabs::TabInfo> = p["tabs"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|t| crate::tabs::TabInfo {
                    path: t["path"].as_str().unwrap_or("").to_string(),
                    seen: t["seen"].as_u64().unwrap_or(0),
                    dirty: t["dirty"].as_bool().unwrap_or(false),
                })
                .collect()
        })
        .unwrap_or_default();
    Ok(serde_json::json!({
        "close": crate::tabs::overflow(&tabs, &arg(p, "showing")),
        "max": crate::tabs::TABS_MAX,
    }))
}

/// フォルダとブックマークグループの1階層分の名前を返す。デスクトップ版と iPhone 版が、
/// 名前の入力欄の値をこの操作に通してから作成する（依頼 797）。
pub(super) fn leafname(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "name": crate::naming::leaf_name(&arg(p, "name")) }))
}

/// Web のページの URL を、取得できる形式に変換する（`https://` を補う）。
/// 「Web からインポート」が使う。予定表の URL と同じ決まりで補う。
pub(super) fn weburl(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "url": crate::ics::page_url(&arg(p, "url")) }))
}

/// 絵文字の表を返す（依頼 418）。**一度受け取ったあとの処理は、画面の側が行う。**
/// 外部のサーバーから取得しない。社内の閉じたネットワークの端末でも動くようにするため。
pub(super) fn emoji(_p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(crate::emoji::table())
}

/// 写真を、ノートと同じフォルダの `attachments/` に保存する。iPhone 版が base64 で送る理由は、C の文字列で
/// 渡せるためである。保存場所に関わる判断はすべて `crate::note::attach` にあり、
/// デスクトップ版がエディタにスクリーンショットを貼り付けた際に呼ぶ関数と同じである。
pub(super) fn image(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let note = std::path::PathBuf::from(arg(p, "note"));
    keep_out(p, &note)?;
    let bytes = b64(&arg(p, "b64")).ok_or_else(|| anyhow::anyhow!("画像を読めません"))?;
    let link = crate::note::attach(&note, &bytes, &arg(p, "ext"))?;
    Ok(serde_json::json!({ "link": link, "bytes": bytes.len() }))
}

/// ロックを設定する（依頼 629）。**ロックの設定と解除**はこの操作で行う。**今だけ編集する**場合は、
/// 書き込む際に `unlock: true` を付ける（その場合、ロックはそのまま残る）。
pub(super) fn lock(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let path = std::path::PathBuf::from(arg(p, "path"));
    let on = p["on"].as_bool().unwrap_or(true);
    if path.is_dir() {
        crate::lock::set_dir(&path, on)?;
    } else {
        crate::lock::set_note(&path, on)?;
    }
    Ok(crate::lock::tell(&path))
}

/// 現在ロックされているかを返す。**そのノート自身と、上位のすべてのフォルダ**を確認した結果である。
pub(super) fn locked(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(crate::lock::tell(std::path::Path::new(&arg(p, "path"))))
}
