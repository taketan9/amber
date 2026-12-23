//! ノートの読み書き・書式・検索・画像・ロックの操作。
//! `api::call` の対応表から呼ばれる。引数と結果の形は `api.rs` の説明のとおりである。

use super::*;

pub(super) fn version(_p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "amber": env!("CARGO_PKG_VERSION"),
        // ビルドにデスクトップ版の機能（feature `desktop`）を含むかどうか。iPhone 版では `false` になる。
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
        // フォルダの大きさは一覧で使わず、数えると時間がかかるため、数えない。
        size_budget: 0,
    };
    // 以前の隠しフォルダ（`.cian`）が残っている場合は、中の設定を `.amber` へ移す。
    crate::notebook::tidy(&dir);
    let stop = std::sync::atomic::AtomicBool::new(false);
    let (found, walk) = crate::note::list(&dir, limits, &stop);
    let book = crate::notebook::read(&dir);
    // 共有フォルダかどうかは、フォルダの中にある `notebook::SHARE_MARK` のファイルで判定する。
    let shares = crate::notebook::shares(&dir, &walk.rows);
    let inbox = crate::notebook::received(&dir).map(|(rel, _)| rel);
    let shelves = star_shelves(&book, &found);
    let notes: Vec<serde_json::Value> = found.iter().map(|f| note_row(f, &shares, inbox.as_ref())).collect();
    // フォルダの一覧は、走査で見つかったディレクトリから作成する。
    // ノートの場所から作成すると、作成したばかりの空のフォルダが表示されない。
    let mut books: Vec<String> = walk
        .rows
        .iter()
        .filter(|r| r.is_dir && r.rel != "attachments")
        .filter(|r| !r.rel.split('/').any(|p| p == "attachments"))
        .map(|r| r.rel.clone())
        .collect();
    books.sort();
    // ロックされたフォルダを、走査の結果から集める（依頼 629）。最上位のフォルダも確認する。
    // デスクトップ版がフォルダごとに問い合わせると、一覧を表示するたびに多数の呼び出しが発生する。
    let locks: Vec<String> = std::iter::once(String::new())
        .chain(books.iter().cloned())
        .filter(|rel| dir.join(rel).join(crate::lock::MARK).exists())
        .collect();
    // iCloud からまだダウンロードされていないノートを集める。端末には `.買い物リスト.md.icloud` だけがある。
    // 画面でダウンロード待ちと表示し、ノートが消えたと誤解されないようにする。
    let waiting: Vec<serde_json::Value> = crate::cloud::waiting(&dir, &walk.rows)
        .into_iter()
        .map(|at| {
            serde_json::json!({
                "of": at.file_name().and_then(|f| f.to_str()).unwrap_or(""),
                // ダウンロード後のノートのパス。iPhone 版が iOS にダウンロードを依頼する際に使う。
                "at": at.to_string_lossy(),
            })
        })
        .collect();
    Ok(serde_json::json!({
        "root": dir.display().to_string(),
        // 共有フォルダの一覧。家族用と仕事用のように、複数の共有フォルダを持てる。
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
        // 共有フォルダへ入れたノートの、移動前のフォルダ。画面のメニューに戻し先を表示するために渡す。
        "came": book.came,
        "notes": notes,
        "partial": walk.partial().then(|| serde_json::json!({
            "whole_to": walk.whole_to(),
            "stopped": walk.stopped_at.is_some(),
            "unopened": walk.unopened,
        })),
    }))
}

/// お気に入りのフォルダの一覧を返す。ノートの `star:` にあるフォルダと、設定にあるフォルダを合わせる。
/// 最後のノートを外した後も、空のフォルダを一覧に残すためである。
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
        // ノートが入っているフォルダの、ルートからの相対パス。
        "book": f.rel.rsplit_once('/').map(|(d, _)| d).unwrap_or(""),
        "title": n.title,
        "excerpt": n.excerpt,
        "tags": n.tags,
        "updated": n.updated,
        "created": n.created,
        "bytes": n.bytes,
        "star": n.star,
        // iPhone 版が一覧を絞り込む際に照合する文字列。
        // デスクトップ版と同じ検索結果になるように、core で作成する。
        "search": crate::note::haystack(n),
        // 共有フォルダの中にあるノートかどうか。
        "shared": crate::notebook::shared(
            shares,
            f.rel.rsplit_once('/').map(|(d, _)| d).unwrap_or(""),
        ),
        // ほかの人から受け取った共有フォルダのノートかどうか（RQ-F-SYN-23）。
        // 真の場合、画面は「移動」と「共有をやめる」を表示しない。
        "received": inbox.is_some_and(|d| crate::notebook::inside(&f.rel, d)),
        // クラウドの同期が作った競合のコピーの場合は、元の名前などの情報を返す。
        // 利用者が中身を取り戻せるように、一覧から除かず、画面で目印を付ける。
        "clash": n.path.file_name()
            .and_then(|f| f.to_str())
            .and_then(crate::cloud::shape)
            .filter(|s| s.kind == crate::cloud::Kind::Clash)
            .map(|s| serde_json::json!({ "of": s.of, "by": s.by })),
    })
}

/// ノート 1 件の本文と、読んだ時点のファイルの状態（スタンプ）を返す。
/// 保存の際にスタンプを渡すと、ほかの端末が先に変更していないかを core が確認できる。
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

/// ノートを保存する。スタンプを取得した後にほかの端末が変更していた場合は、保存せずに競合を返す。
/// 変更していない行まで差分にならないように、文字コードと改行コードは現在のファイルに合わせる。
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
    // ロックされたノートを保存した後も、ロックを残す（依頼 629）。
    // 「今だけ編集する」で渡された本文に `locked: true` が無い場合も、書き足してから保存する。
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

/// ノートをブロックに分割して返す。iPhone 版が、目次に表示する見出しを取得するために使う。
/// 行の種類は `crate::note` が決める。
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
            // セルの文字は、色ごとに分けた `runs` を付けて渡す。画面の側が記法を解釈せずに済むようにするためである。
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

/// 書式のボタンを押下した結果の文字列を返す。呼び出し側は、選択範囲を返された文字列で置き換える。
/// JavaScript と Rust は文字の数え方が異なるため、位置ではなく、選択された文字列を受け取る。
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

/// `line` の行を含むブロックの、最後の行の番号（0 起点）を返す（依頼 772）。
/// 「コード」画面で、表と水平線をブロックの後ろに入れる位置を決めるために使う。
pub(super) fn block_end(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let line = p["line"].as_u64().unwrap_or(0) as usize;
    Ok(serde_json::json!({ "line": crate::markdown::marks::block_end(&text, line) }))
}

/// ファイルを 1 つだけ、ノートとして読む。保存ディレクトリの外にあるファイルにも使う。
/// `notes` の一覧と同じ規則でタイトルを決めるため、`note::read` を使う。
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

/// ノートを HTML に変換して返す。デスクトップ版と iPhone 版の表示画面が使い、見た目は画面の側が決める。
/// 危険な HTML を除くエスケープの処理は、`markdown::to_html` だけで行う。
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

/// ノートのテキストを受け取り、お気に入りに入れるか外したテキストを返す。
/// `shelf` は、最上位の場合は空の文字列、外す場合は指定なしとする。以前の書き方の `pinned` は削除する。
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

/// タイトルに合わせてファイル名を変更し、現在のパスを返す（依頼 492）。
/// 呼び出し側は、利用者がタイトルの欄から離れたときと、ノートから離れたときに呼ぶ。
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

/// テキストを色の span で囲んで返す。
/// 読む側の `note::spans` と記法を一致させるため、core で行う。
pub(super) fn paint(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "text": crate::note::paint(&arg(p, "text"), &arg(p, "color")),
    }))
}

/// フォルダに付けられる色の値と名前の一覧を返す。デスクトップ版と iPhone 版の色を一致させるため、core で持つ。
pub(super) fn palette(_p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "colors": crate::notebook::PALETTE
            .iter()
            .map(|(hex, name)| serde_json::json!({ "hex": hex, "name": name }))
            .collect::<Vec<_>>(),
    }))
}

/// 検索ボックスの入力を、語のグループに分けて返す。画面の側は、入力ごとに 1 回だけ呼ぶ。
/// iPhone 版は、返されたグループを使い、メモリ上の一覧と照合する。
pub(super) fn terms(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    // 画面の側がタイトル・タグ・フォルダを分けて探せるように、項目の名前（`field`）も返す。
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

/// ノートを front matter と本文に分けて返す。
/// 編集画面に本文だけを表示し、利用者が入力していない front matter を隠すために使う。
pub(super) fn split(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let lines: Vec<String> = text.lines().map(str::to_string).collect();
    let n = crate::note::front(&lines).lines;
    // front matter は、行から組み立てて末尾に改行を付け、続きを本文とする。
    // 閉じの `---` の後ろに改行が無いノートでは、範囲がテキストの終わりを越えるため、本文を空にする。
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

/// 行番号で指定したチェックボックスを切り替え、ノートのテキストを返す。
/// 呼び出し側が本文と同じ手順で保存し、競合を確認できるように、ファイルには書き込まない。
pub(super) fn check(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let text = arg(p, "text");
    let line = p["line"].as_u64().unwrap_or(0) as usize;
    let done = p["done"].as_bool().unwrap_or(false);
    Ok(serde_json::json!({ "text": crate::note::set_check(&text, line, done) }))
}

/// 保存ディレクトリのノートについて、本文の全体を検索する。
/// 一覧の絞り込みは本文の先頭の文字だけが対象のため、本文の後ろにある語は `find` で検索する。
pub(super) fn find(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let root = std::path::PathBuf::from(arg(p, "path"));
    let cap = p["limit"].as_u64().unwrap_or(200) as usize;
    let cancel = std::sync::atomic::AtomicBool::new(false);
    // 一覧の絞り込みと同じ書き方（AND・OR・除外）で検索できるように、`note::find` を使う。
    let hits: Vec<serde_json::Value> = crate::note::find(
        &root,
        &arg(p, "needle"),
        cap,
        // 一覧と同じ深さで、件数の上限なしで検索する（依頼 692）。初期設定の上限（600 項目・3 階層）では、
        // ノートの多い利用者の検索で、一致するノートの一部しか見つからないためである。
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

/// ノートのタグを入れ替えたテキストを返す。
/// 呼び出し側が本文と同じ手順で保存し、競合を確認できるように、ファイルには書き込まない。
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

/// 画像の説明文を返す。`alt` を渡した場合は、説明文を書き換えた行も返す（依頼 806）。
pub(super) fn imgalt(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let line = arg(p, "line");
    Ok(serde_json::json!({
        "alt": crate::markdown::picture_alt(&line),
        "line": p["alt"].as_str().map(|a| crate::markdown::set_picture_alt(&line, a)).unwrap_or(line.clone()),
    }))
}

/// 画像の行に、選択された大きさ（`width`）を書き込んで返す（依頼 420）。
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

/// 入力された名前を、フォルダとブックマークグループに使える 1 階層分の名前に変えて返す（依頼 797）。
pub(super) fn leafname(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "name": crate::naming::leaf_name(&arg(p, "name")) }))
}

/// Web のページの URL を、取得できる形式に変換する（`https://` を補う）。
/// 「Web からインポート」が使う。予定表の URL と同じ決まりで補う。
pub(super) fn weburl(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "url": crate::ics::page_url(&arg(p, "url")) }))
}

/// 絵文字の表を返す（依頼 418）。
/// 外部に接続できない社内の端末でも使えるように、サーバーから取得せず、core に含める。
pub(super) fn emoji(_p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(crate::emoji::table())
}

/// base64 で受け取った画像を、ノートと同じフォルダの `attachments/` に保存し、本文に書く相対パスを返す。
/// iPhone 版は C の文字列でデータを渡すため、画像を base64 に変換して送る。
pub(super) fn image(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let note = std::path::PathBuf::from(arg(p, "note"));
    keep_out(p, &note)?;
    let bytes = b64(&arg(p, "b64")).ok_or_else(|| anyhow::anyhow!("画像を読めません"))?;
    let link = crate::note::attach(&note, &bytes, &arg(p, "ext"))?;
    Ok(serde_json::json!({ "link": link, "bytes": bytes.len() }))
}

/// ノートまたはフォルダのロックを、設定または解除する（依頼 629）。
/// 「今だけ編集する」場合は、ロックを解除せず、`write` に `unlock: true` を渡す。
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

/// ノート自身か上位のフォルダがロックされているかを返す。
pub(super) fn locked(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(crate::lock::tell(std::path::Path::new(&arg(p, "path"))))
}
