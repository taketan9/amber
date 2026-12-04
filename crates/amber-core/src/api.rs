//! デスクトップ版と iPhone 版のリクエストに答える、ただ 1 つの関数を置くモジュール。
//! **入口が 2 つあっても、判断はこのモジュールだけで行う。**
//!
//! iPhone 版は C ABI（`amber-ffi`）から、デスクトップ版は標準入出力（`amber-server`）から、
//! このモジュールを呼ぶ。判断を入口ごとにコピーすると、片方だけを修正した時点で
//! 「同じ操作なのに Mac と iPhone で結果が違う」不具合が生じるため。
//!
//! 決まり: `call` は JSON を受け取って JSON を返す。失敗は `Err` で返し、入口の側が
//! `{"error": "…"}` の形にする。**入口は形を整えるだけで、判断しない。**



fn arg(p: &serde_json::Value, key: &str) -> String {
    p[key].as_str().unwrap_or("").to_string()
}

/// ノートやフォルダにロックがかかっていないかを確認する（依頼 629）。**確認はファイルに書き込む操作だけで行う。**
///
/// 書式を付ける・タグを付ける・分割する、といった操作は文字列を返すだけであり、ファイルに
/// 書き込むのは必ず `write` である。そのため、**確認する場所は 1 か所でよい。** 確認する場所を
/// 2 か所にすると、片方だけを修正した場合に、もう片方からロックされたノートに書き込めてしまうため。
///
/// `unlock: true` は、利用者が「今だけ編集する」を押下したことを表す。デスクトップ版も
/// iPhone 版も、利用者が操作した場合だけ `unlock: true` を付ける。
fn keep_out(p: &serde_json::Value, path: &std::path::Path) -> anyhow::Result<()> {
    crate::lock::keep_out(path, p["unlock"].as_bool().unwrap_or(false))
}

/// **受け取った共有フォルダのノートを、そのフォルダの外へ移動させない**（RQ-F-SYN-23）。
///
/// 移動した時点で、共有した相手からそのノートが見えなくなるためである。利用者が決めたのは
/// 「その操作を最初から用意しない」であり、画面はメニューを表示しない。この検査は、画面の
/// 抜けがあってもノートが相手から消えないようにするためにある。
fn refuse_leaving(note: &std::path::Path, dir: &std::path::Path) -> anyhow::Result<()> {
    let Some(inbox) = note
        .ancestors()
        .skip(1)
        .take(8)
        .find(|d| crate::notebook::share_mark(d).is_some_and(|m| !m.from.is_empty()))
    else {
        return Ok(());
    };
    if dir.starts_with(inbox) {
        return Ok(());
    }
    anyhow::bail!("ほかの人から受け取った共有フォルダのノートは、自分のフォルダへ移動できません")
}

/// 操作の名前と引数を受け取り、結果を返す。
///
/// `extern "C"` の関数とは別の関数にする。下の試験はポインタの操作ではなくこの関数を
/// 直接呼ぶため、試験で確認した規則は、iPhone 版にもそのまま当てはまる。
pub fn call(method: &str, p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match method {
        "version" => Ok(serde_json::json!({
            "amber": env!("CARGO_PKG_VERSION"),
            // このビルドにデスクトップ版の機能（feature `desktop`）が含まれているかを返す。
            // iPhone 版のビルドでは false になる。
            "desktop": crate::DESKTOP,
        })),

        // ディレクトリ配下のすべてのノートを返す。デスクトップ版と iPhone 版で同じ走査を使う。
        "notes" => {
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
            // お気に入りのフォルダを集める。ノートが実際に入っているフォルダに加えて、作成しただけで
            // まだ空のフォルダも含める。空のフォルダを含めないと、最後のノートを外した時点で
            // フォルダが一覧から消え、amber がフォルダを失ったように見えるため。
            let mut shelves: Vec<String> = book.stars.clone();
            for f in &found {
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
            let notes: Vec<serde_json::Value> = found
                .iter()
                .map(|f| {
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
                            &shares,
                            f.rel.rsplit_once('/').map(|(d, _)| d).unwrap_or(""),
                        ),
                        // **ほかの人から受け取った共有フォルダのノートかどうか**（RQ-F-SYN-23）。
                        // 画面は、このノートに「移動」と「共有をやめる」を表示しない。
                        "received": inbox.as_ref().is_some_and(|d| crate::notebook::inside(&f.rel, d)),
                        // **クラウドの同期が作った競合のコピーであれば、その情報を返す。**
                        // 一覧からは除かない。除くと、利用者が中身を取り戻す手段が無くなるため。
                        // 一覧に表示したうえで、目印を付ける。
                        "clash": n.path.file_name()
                            .and_then(|f| f.to_str())
                            .and_then(crate::cloud::shape)
                            .filter(|s| s.kind == crate::cloud::Kind::Clash)
                            .map(|s| serde_json::json!({ "of": s.of, "by": s.by })),
                    })
                })
                .collect();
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

        // ノート 1 件の本文と、読んだ時点でのファイルの状態（スタンプ）を返す。
        //
        // スタンプも一緒に返す。iPhone 版は保存の際にスタンプを渡し直す必要があるため。
        // この仕組みは、同期したディレクトリを 2 台の端末で使う場合に、相手の変更を上書きしないためのものである。
        // 「このファイルは自分が開いたときのままか」の判断は core が行い、呼び出し側は判断の方法を知らなくてよい。
        "read" => {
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

        // ノートを保存する。ただし、先にほかの端末が書き込んでいた場合は保存しない。
        //
        // 文字コード・改行コード・末尾の改行は、ファイル自身のものをここでもう一度読む。
        // Shift_JIS と CRLF で読んだノートは、その形式で保存する。iPhone 版が UTF-8 と LF で
        // 保存すると、Mac からは、編集していない行も含めてすべての行が変更されたように見えるため。
        "write" => {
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

        // 新しいノートを作成する。名前も中身の形も、デスクトップ版と同じ規則で決める。
        "new" => {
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

        // ノートを表示の単位（ブロック）に分割して返す。iPhone 版の表示画面が使う。
        // どの行が見出しかは `crate::note` が決め、見出しをどう表示するかは iPhone 版が決める。
        // 逆に分けると、Rust の試験の対象外の場所に Markdown のパーサーを置くことになるため。
        "blocks" => {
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

        // 書式のボタンを 1 回押下した結果を返す。**押下したときに何が起きるかは、core が決める。**
        //
        // 呼び出し側が渡すのは**選択された文字列だけ**で、位置は渡さない。JS は UTF-16 の単位で
        // 数え、Rust は文字で数えるため、絵文字が 1 つ混ざると境目がずれるため。
        // 呼び出し側は、返した文字列で選択範囲を置き換える。
        "mark" => {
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

        // caret のある行を含むブロックの、最後の行の番号を返す（依頼 772）。
        //
        // 「コード」画面の表と水平線は、この行の後ろに入れる。行の番号（0 から数える）は、
        // UTF-16 と文字の数え方の違いの影響を受けないため、位置として渡してよい。
        "blockEnd" => {
            let text = arg(p, "text");
            let line = p["line"].as_u64().unwrap_or(0) as usize;
            Ok(serde_json::json!({ "line": crate::markdown::marks::block_end(&text, line) }))
        }

        // ファイルを 1 つだけ、ノートとして読む。
        //
        // `notes` はフォルダを走査する操作のため、**amber の保存ディレクトリの外にあるファイル**には
        // 使えない。一方で、画面の側がタイトルを自分で決めると、そのファイルだけ別の規則のタイトルになるため。
        // タイトルの規則（`title:` → 最初の見出し → 本文の 1 行目 → ファイル名）は `note::read` の 1 か所にある。
        "note" => {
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

        // 表示画面の HTML を返す。**HTML の組み立ては core が行い、見た目は画面の側が決める。**
        //
        // `blocks` とは別の操作にする理由は、デスクトップ版と iPhone 版で表示の方法が異なるためである。
        // iPhone 版は SwiftUI の View を組み立てるため `blocks` を使い、デスクトップ版は
        // HTML を流し込むほうが速い。**解釈は 1 つである。** どちらも `note::blocks` と同じ
        // 行単位の読み方を使い、異なるのは最後の組み立てだけである。
        //
        // エスケープ（`javascript:` を除く、`onclick` も `class` も文字として表示する、
        // 色は確認済みの 6 桁だけを通す）は `markdown::to_html` の中で行う。
        // **ここに追加すると、エスケープの処理が 2 か所になるため。**
        "html" => {
            let text = if p["text"].is_string() {
                arg(p, "text")
            } else {
                let path = std::path::PathBuf::from(arg(p, "path"));
                crate::text::read(&path)?.lines.join("\n")
            };
            let lines: Vec<String> = text.lines().map(|l| l.to_string()).collect();
            Ok(serde_json::json!({ "html": crate::markdown::to_html(&lines) }))
        }

        // ノートをお気に入りフォルダに入れる、または外す。
        //
        // ほかの編集と同じく、テキストを受け取ってテキストを返す。お気に入りの情報は
        // ノート自身の front matter の 1 行のため、ノートと一緒に移動し、
        // Mac でも同じ項目を読む。
        "star" => {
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

        // お気に入りフォルダを作成する、または記録から削除する。記録が必要なのは空のフォルダだけである。
        // 空でないフォルダは、中のノートがフォルダの名前を持っているため。
        "shelf" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let name = arg(p, "name");
            if p["drop"].as_bool().unwrap_or(false) {
                crate::notebook::drop_star(&root, &name)?;
            } else {
                crate::notebook::add_star(&root, &name)?;
            }
            Ok(serde_json::json!({ "stars": crate::notebook::read(&root).stars }))
        }

        // 同期の合わせ方を決める。**この操作は同期先と通信しない。**
        //
        // 同期先にあるファイルの一覧は、呼び出し側が取得して渡す。通信は I/O であり、core の外で行うため。
        // この操作は、手元のファイルを走査して指紋（ハッシュ）を取得し、前回の同期の記録と
        // 照合して、**各ファイルを送るか受け取るかを決める。**
        "syncplan" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let who = p["who"].as_str().unwrap_or("drive");
            let stop = std::sync::atomic::AtomicBool::new(false);
            let (found, walk) = crate::note::list(
                &root,
                crate::survey::Limits { depth: 6, rows: crate::survey::ALL, hidden: false, size_budget: 0 },
                &stop,
            );
            // **すべてのノートを数えられなかった場合は、同期の手順を作成しない**（依頼 691）。
            // 数えられなかったノートは「手元で削除した」と判断され、Drive から削除する手順が作成されるため。
            // 走査の上限そのものをどうするかは、本人が決める。
            if walk.partial() {
                anyhow::bail!(
                    "ノートが多すぎるか、フォルダが深すぎるため、すべてのノートを数えられませんでした（{} 件で打ち切り）。同期先のノートを消してしまわないよう、同期を止めています",
                    walk.rows.len()
                );
            }
            let mut here: Vec<crate::sync::Here> = found
                .iter()
                .map(|f| crate::sync::Here {
                    rel: f.rel.clone(),
                    // 変わっていないファイルは読み直さない（読み直すと、30 秒ごとにすべてのファイルを読むことになるため）
                    hash: crate::sync::print_of(&f.note.path),
                })
                .collect();
            // 画像も一緒に同期する（依頼 497）。
            here.extend(crate::sync::assets(&root));
            // **この端末で「同期しない」と設定したフォルダは、存在しないものとして
            // 同期の手順を作成する**（依頼 655）。手元の一覧・同期先の一覧・前回の同期の記録の
            // すべてから除く。
            //
            // **3 つとも除くことが重要である。** 手元の一覧からだけ除くと「手元で削除した」と
            // 判断され、同期先のファイルを削除する手順が作成されるため。その結果、除いたフォルダの
            // ノートが家族の端末から削除される。本人が決めたのは
            // 「これから同期しないだけで、同期先のものは削除しない」である。
            let skip = crate::notebook::read(&root).skip;
            // **ほかの人から受け取った共有フォルダも、存在しないものとして扱う**（RQ-F-SYN-23）。
            // そのフォルダの中身は相手の Drive にあり、別の同期（`path` にそのフォルダを渡す）で扱うためである。
            // 除かないと、相手のノートを自分の Drive にもう 1 つアップロードし、同じノートが 2 つに分かれる。
            let away = crate::notebook::received(&root).map(|(rel, _)| rel).unwrap_or_default();
            here.retain(|h| !crate::notebook::inside(&h.rel, &away));
            if !skip.is_empty() {
                here.retain(|h| !crate::notebook::skipped(&h.rel, &skip));
            }
            let mut there: Vec<crate::sync::There> = p["remote"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|v| {
                            Some(crate::sync::There {
                                rel: v.get("rel")?.as_str()?.to_string(),
                                id: v.get("id")?.as_str()?.to_string(),
                                tag: v.get("tag")?.as_str()?.to_string(),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            there.retain(|t| !crate::notebook::inside(&t.rel, &away));
            if !skip.is_empty() {
                there.retain(|t| !crate::notebook::skipped(&t.rel, &skip));
            }
            let mut was = crate::sync::recall(&root, who);
            was.retain(|w| !crate::notebook::inside(&w.rel, &away));
            if !skip.is_empty() {
                was.retain(|w| !crate::notebook::skipped(&w.rel, &skip));
            }
            // 手元で改名し、まだ同期先に反映していないファイル（依頼 492）。
            let moves = crate::sync::moves(&root, who);
            let steps: Vec<serde_json::Value> = crate::sync::plan_with_moves(&here, &there, &was, &moves)
                .into_iter()
                .map(|s| {
                    let from = match &s {
                        crate::sync::Step::MoveThere { from, .. }
                        | crate::sync::Step::MoveHere { from, .. } => Some(from.clone()),
                        _ => None,
                    };
                    let (id, rel) = match &s {
                        crate::sync::Step::Up { id, rel } => (id.clone(), rel.clone()),
                        crate::sync::Step::Down { id, rel }
                        | crate::sync::Step::DropThere { id, rel }
                        | crate::sync::Step::Clash { id, rel } => (Some(id.clone()), rel.clone()),
                        crate::sync::Step::DropHere { rel } => (None, rel.clone()),
                        crate::sync::Step::MoveThere { id, to, .. }
                        | crate::sync::Step::MoveHere { id, to, .. } => (Some(id.clone()), to.clone()),
                    };
                    // **競合した場合は、分かれる前の版の指紋を付ける。** 呼び出し側は
                    // `baseread` でその中身を取得し、3 方向でマージする。
                    let base = match &s {
                        crate::sync::Step::Clash { .. } => was
                            .iter()
                            .find(|w| w.rel == rel)
                            .map(|w| serde_json::Value::String(w.hash.clone()))
                            .unwrap_or(serde_json::Value::Null),
                        _ => serde_json::Value::Null,
                    };
                    serde_json::json!({ "do": s.word(), "rel": rel, "id": id, "base": base, "from": from,
                                        "bin": crate::sync::is_asset(&rel) })
                })
                .collect();
            Ok(serde_json::json!({ "steps": steps }))
        }

        // **タイトルに合わせてファイル名を変更する**（依頼 492）。変更した場合は新しいパスを返す。
        // いつ呼ぶかは呼び出し側が決める（タイトルの欄から離れた場合・ノートから離れた場合）。
        "settle" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let note = std::path::PathBuf::from(arg(p, "note"));
            match crate::naming::settle(&root, &note)? {
                Some((to, rewrote)) => Ok(serde_json::json!({
                    "path": to.display().to_string(), "renamed": true, "rewrote": rewrote,
                })),
                None => Ok(serde_json::json!({ "path": note.display().to_string(), "renamed": false, "rewrote": false })),
            }
        }

        // 同期先で改名されたファイルを、手元でも改名する（`movehere`）。その名前が既に使われている
        // 場合は番号を付け、**番号を付けた改名は、同期先へ反映するものとして記録する。**
        "syncmove" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let from = root.join(arg(p, "from"));
            let want = arg(p, "to");
            let to = root.join(&want);
            if !from.is_file() {
                anyhow::bail!("{} がありません", from.display());
            }
            let (to, deviated) = if to.exists() {
                let dir = to.parent().map(std::path::Path::to_path_buf).unwrap_or_else(|| root.clone());
                let stem = to.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                let mut n = 2;
                let mut at = dir.join(format!("{stem}.{n}.md"));
                while at.exists() && n < 1000 {
                    n += 1;
                    at = dir.join(format!("{stem}.{n}.md"));
                }
                (at, true)
            } else {
                (to, false)
            };
            let rewrote = crate::naming::relocate(&root, &from, &to, deviated)?;
            let rel = to
                .strip_prefix(&root)
                .map(|r| r.to_string_lossy().replace('\\', "/"))
                .unwrap_or(want);
            Ok(serde_json::json!({ "path": to.display().to_string(), "rel": rel, "deviated": deviated, "rewrote": rewrote }))
        }

        // 作成時刻の名前のまま残っているノートを、一度だけタイトルの名前にそろえる（決めごと 7）。
        "tidynames" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let done: Vec<serde_json::Value> = crate::naming::tidy_names(&root)
                .into_iter()
                .map(|(a, b)| serde_json::json!({ "from": a.display().to_string(), "to": b.display().to_string() }))
                .collect();
            Ok(serde_json::json!({ "renamed": done }))
        }

        // ファイル 1 件の指紋（`sync::fingerprint`）を返す。アップロードの際に、同期先へメタデータとして付ける。
        "syncprint" => {
            let bytes = std::fs::read(arg(p, "path")).unwrap_or_default();
            Ok(serde_json::json!({ "print": crate::sync::fingerprint(&bytes) }))
        }

        // 同期先からダウンロードしたファイルを保存する。**親のフォルダが無ければ作成し、仮の名前で
        // 書き込んでから改名する**（Git が object を書く方法と同じ）。途中で処理が止まっても、
        // 書きかけのノートを残さないため。
        "syncdown" => {
            let path = std::path::PathBuf::from(arg(p, "path"));
            let text = arg(p, "text");
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)?;
            }
            let tmp = path.with_extension("md.amber-part");
            std::fs::write(&tmp, text.as_bytes())?;
            std::fs::rename(&tmp, &path)?;
            Ok(serde_json::json!({
                "ok": true,
                // 書き込んだ中身の指紋（`synced` に渡すため・依頼 675）
                "print": crate::sync::fingerprint(text.as_bytes()),
                "stamp": crate::stamp::of(&path).as_ref().map(stamp_json),
            }))
        }

        // 分かれる前の版の中身（`synced` が保存したもの）を返す。無い場合は null を返す。
        "baseread" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let hash = arg(p, "hash");
            let at = root.join(".amber").join("base").join(&hash);
            Ok(serde_json::json!({ "text": std::fs::read_to_string(at).ok() }))
        }

        // 同期が終わったファイルを記録する。
        //
        // **すべて記録するか何も記録しないか、の方式にはしない。** その方式では、電波の悪い場所で
        // 1 件も同期が進まなくなるため。同期できたファイルだけを記録し、残りは次回に同期する。
        "synced" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let who = p["who"].as_str().unwrap_or("drive");
            // **同期した版の中身を保存する**（Git の merge base と同じ考え方）。
            // 指紋だけでは 3 方向のマージができないため。保存先は `.amber/base/<指紋>` である。
            let keep_base = p["base"].as_bool().unwrap_or(true);
            let done: Vec<crate::sync::Was> = p["done"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|v| {
                            let rel = v.get("rel")?.as_str()?.to_string();
                            // **同期した中身の指紋**を記録する（依頼 675）。呼び出し側が渡す指紋は、
                            // `syncprint` または `syncdown` が計算したものである。
                            // ディスクから計算し直すと、同期の途中で入力した文字が「同期済み」と記録され、
                            // アップロードされないまま後で上書きされるため。
                            // 指紋が渡されない場合（改名だけの場合）は、現在のディスクの内容から計算する。
                            let hash = match v.get("hash").and_then(|h| h.as_str()) {
                                Some(h) if !h.is_empty() => h.to_string(),
                                _ => crate::sync::fingerprint(
                                    &std::fs::read(root.join(&rel)).unwrap_or_default(),
                                ),
                            };
                            Some(crate::sync::Was {
                                rel,
                                hash,
                                id: v.get("id")?.as_str()?.to_string(),
                                tag: v.get("tag")?.as_str()?.to_string(),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            let gone: Vec<String> = p["gone"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            if keep_base {
                let dir = root.join(".amber").join("base");
                std::fs::create_dir_all(&dir)?;
                for d in &done {
                    // 画像の分かれる前の版は保存しない（画像はマージしないため不要である）。
                    if crate::sync::is_asset(&d.rel) {
                        continue;
                    }
                    let at = dir.join(&d.hash);
                    if !at.exists() {
                        if let Ok(bytes) = std::fs::read(root.join(&d.rel)) {
                            // **同期した版と同じ内容の場合だけ**保存する。途中で書き換わっていた場合は、
                            // 分かれる前の版ではないため。保存しなかった場合は、マージの際にすべての箇所を
                            // 利用者が選択する。内容を失うより安全なため。
                            if crate::sync::fingerprint(&bytes) == d.hash {
                                let _ = std::fs::write(&at, bytes);
                            }
                        }
                    }
                }
            }
            crate::sync::remember(&root, who, &done, &gone)?;
            // 同期先に反映した改名（`movethere` を実行したパス）は、記録から削除する。
            let moved: Vec<String> = p["moved"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            crate::sync::forget_moves(&root, who, &moved);
            if keep_base {
                // どの記録からも参照されていない版は削除する。`.amber/base` の容量が増え続けないようにするため。
                let live: std::collections::HashSet<String> =
                    crate::sync::recall(&root, who).into_iter().map(|w| w.hash).collect();
                if let Ok(rd) = std::fs::read_dir(root.join(".amber").join("base")) {
                    for e in rd.flatten() {
                        if let Some(name) = e.file_name().to_str() {
                            if !live.contains(name) {
                                let _ = std::fs::remove_file(e.path());
                            }
                        }
                    }
                }
            }
            Ok(serde_json::json!({ "kept": done.len(), "dropped": gone.len() }))
        }

        // フォルダを共有フォルダにする（`off` の場合は解除する）。
        //
        // **ファイルを共有相手に配るのは、クラウドの同期サービスである。** amber が行うのは、
        // そのフォルダに目印のファイルを 1 つ置くことだけである。そのため「このノートを共有する」は
        // ノートをそのフォルダへ移すことになり、既存のフォルダの仕組みがそのまま使える。
        // 目印のファイルはフォルダと一緒に同期されるため、**受け取った利用者は何も設定しなくてよい。**
        //
        // フォルダが無い場合は作成する。「共有する」を押下した利用者に、その前に
        // 「フォルダを作る」を押下させないため。
        "share" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let folder = p["folder"].as_str().unwrap_or("").trim_matches('/');
            let dir = if folder.is_empty() { root.clone() } else { root.join(folder) };
            if p["off"].as_bool().unwrap_or(false) {
                crate::notebook::unmark_share(&dir)?;
            } else {
                let by = p["by"].as_str().unwrap_or("");
                let today = p["today"].as_str().unwrap_or("");
                crate::notebook::mark_share(&dir, by, today)?;
            }
            let stop = std::sync::atomic::AtomicBool::new(false);
            let walk = crate::survey::survey(&root, crate::survey::Limits {
                depth: 6, rows: crate::survey::ALL, hidden: false, ..Default::default()
            }, &stop);
            Ok(serde_json::json!({ "shares": crate::notebook::shares(&root, &walk.rows) }))
        }

        // フォルダの色を設定する。色を選ぶのは利用者である。amber は色の候補を表示するだけで、
        // 色を自動では決めない。
        "color" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let folder = arg(p, "folder");
            crate::notebook::set_color(&root, &folder, p["color"].as_str())?;
            Ok(serde_json::json!({ "colors": crate::notebook::read(&root).colors }))
        }

        // テキストを色の span で囲む。形式は amber が読む形式と同じにする。この処理は画面の側ではなく
        // core に置く。記法は 1 つの決まりごとであり、書く場所が 2 か所あると、
        // 片方を修正した時点で記法が 2 種類になるため。
        "paint" => {
            Ok(serde_json::json!({
                "text": crate::note::paint(&arg(p, "text"), &arg(p, "color")),
            }))
        }
        // すべてのノートを新しい保存ディレクトリへ移す。デスクトップ版と同じ `notebook::migrate` を呼ぶ。
        // コピー → 確認 → 削除の順で処理し、既存のファイルは一切上書きしない。
        "migrate" => {
            let from = std::path::PathBuf::from(arg(p, "from"));
            let to = std::path::PathBuf::from(arg(p, "to"));
            Ok(serde_json::json!({ "moved": crate::notebook::migrate(&from, &to)? }))
        }

        // ---- 以前の版（履歴） ----------------------------------------------
        //
        // **履歴の判断は core で行う。** いつ 1 世代として保存するか、何世代残すか、いつ削除するかは、
        // デスクトップ版と iPhone 版で同じである必要がある。同じフォルダを 2 つの端末で使うため、
        // 決まりが異なると、片方の端末が削除した版を、もう片方の端末が残っていると判断するため。

        // 現在の内容を 1 つの版として保存する。前回の保存から `gap` 秒たっていない場合は何もしない。
        "keep" => {
            let root = std::path::PathBuf::from(arg(p, "root"));
            let note = std::path::PathBuf::from(arg(p, "path"));
            let gap = p["gap"].as_u64().unwrap_or(300);
            let force = p["force"].as_bool().unwrap_or(false);
            let kept = p["kept"].as_bool().unwrap_or(false);
            let text = match p["text"].as_str() {
                Some(t) => t.to_string(),
                None => std::fs::read_to_string(&note)?,
            };
            let stamp = crate::history::keep(&root, &note, &text, gap, force, kept)?;
            Ok(serde_json::json!({ "stamp": stamp }))
        }

        // 以前の版を、新しい順に返す。`path` はノートでもフォルダでもよい。
        "history" => {
            let root = std::path::PathBuf::from(arg(p, "root"));
            let at = std::path::PathBuf::from(arg(p, "path"));
            let rows: Vec<serde_json::Value> = crate::history::list(&root, &at)?
                .into_iter()
                .map(|v| {
                    serde_json::json!({
                        "stamp": v.stamp,
                        "when": crate::history::spoken(&v.stamp),
                        "note": v.note,
                        "kept": v.kept,
                        "bytes": v.bytes,
                    })
                })
                .collect();
            Ok(serde_json::json!({
                "versions": rows,
                "gens": crate::history::KEEP_GENS,
                "days": crate::history::KEEP_DAYS,
            }))
        }

        // 1 つの版の中身を返す。
        "oldtext" => {
            let root = std::path::PathBuf::from(arg(p, "root"));
            let note = std::path::PathBuf::from(arg(p, "path"));
            let text = crate::history::read(&root, &note, arg(p, "stamp").as_str())?;
            Ok(serde_json::json!({ "text": text }))
        }

        // 「残す」の指定を付ける／外す。
        "keepmark" => {
            let root = std::path::PathBuf::from(arg(p, "root"));
            let note = std::path::PathBuf::from(arg(p, "path"));
            crate::history::mark(&root, &note, arg(p, "stamp").as_str(),
                                 p["kept"].as_bool().unwrap_or(true))?;
            Ok(serde_json::json!({ "ok": true }))
        }

        // **予定のメモ欄のタグを読む**（依頼 523）。誰の用事かは、メモの最後にあるタグだけの行に書く。
        // **読む処理も書く処理も core の 1 か所にある**ため、デスクトップ版（`amber-cal` 経由）と
        // iPhone 版（EventKit）で結果が同じになる。
        "caltag" => {
            // **複数の予定をまとめて問い合わせられるようにする**（依頼 539）。月の表には予定が
            // 何十件も並ぶため、1 件ずつ問い合わせると、その数だけ呼び出しが発生するため。
            // **色と「全員に通知する」の設定も、同じ行から返す**（依頼 701・702）。
            // 端末の予定表の予定はノートを持たず、front matter が無いため。
            // 書く場所はメモ欄の最後の行とする（本人が決めた）。
            let one = |notes: &str| {
                let m = crate::caltag::marks(notes);
                serde_json::json!({
                    "tags": m.tags,
                    "body": crate::caltag::body(notes),
                    "color": m.color,
                    "alarmAll": m.alarm_all,
                    // 何分前かは、言葉から core が計算する。画面の側に別の読み方を置かないため。
                    "alarmMin": m.alarm_all.as_deref().and_then(crate::note::alarm_minutes),
                })
            };
            if let Some(many) = p["notes"].as_array() {
                let out: Vec<_> = many
                    .iter()
                    .map(|n| one(n.as_str().unwrap_or_default()))
                    .collect();
                return Ok(serde_json::json!({ "each": out }));
            }
            Ok(one(p["notes"].as_str().unwrap_or_default()))
        }

        // **予定表の一覧の 1 行を作成する**（依頼 705）。
        //
        // 括弧の中には、予定表の提供元（アカウント）を表示する。画面の側で固定の文字
        // （「（このパソコン）」「（この iPhone）」）を表示すると、利用者はどれが何のカレンダーかを
        // 判断できないため。**提供元から表示を決める判断は、core の 1 か所に置く。**
        "callist" => {
            let shelves: Vec<crate::callist::Shelf> = p["rows"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|r| crate::callist::Shelf {
                            title: r["title"].as_str().unwrap_or_default().to_string(),
                            source: r["source"].as_str().unwrap_or_default().to_string(),
                            // **書き込めるかどうかの指定が無い場合は、書き込めないものとして扱う。**
                            // 書き込めない予定表に追加しようとして失敗するより、
                            // 選択できないほうが利用者が困らないため。
                            writable: r["writable"].as_bool().unwrap_or(false),
                        })
                        .collect()
                })
                .unwrap_or_default();
            let group = p["group"].as_str().unwrap_or_default();
            let out: Vec<_> = crate::callist::rows(&shelves, group)
                .into_iter()
                .map(|r| {
                    serde_json::json!({
                        "key": r.key,
                        "title": r.title,
                        "name": r.name,
                        "sources": r.sources,
                        "writable": r.writable,
                        "group": r.group,
                    })
                })
                .collect();
            Ok(serde_json::json!({ "rows": out }))
        }

        // **その予定を、どの色で表示するかを決める**（依頼 711）。
        //
        // 端末に予定表が複数あっても、すべての予定が同じ色で表示されると区別できないため、
        // **予定表ごとの色を使う。** iPhone が持っている予定表の色をそのまま使うため、
        // 利用者が設定を変更しなくても予定表ごとに色が分かれる。
        //
        // 色の値そのものを返すのは、予定に書いてあった色と、予定表の色だけである。
        // 青や琥珀は、明るい背景と暗い背景で濃さを変えたいため、**どの色で表示するかの
        // 名前だけを返し、色の値は画面の側が決める。**
        "caltint" => {
            let got = crate::caltint::pick(
                p["color"].as_str().unwrap_or_default(),
                p["shelf"].as_str().unwrap_or_default(),
                p["away"].as_bool().unwrap_or(false),
                p["here"].as_bool().unwrap_or(false),
                p["plan"].as_bool().unwrap_or(false),
            );
            Ok(serde_json::json!({ "from": got.word(), "hex": got.hex() }))
        }

        // 「10分前」のようなアラームの言葉を、分の数に変換する（依頼 739）。読み方は
        // `note::alarm_minutes` の 1 か所にある。iPhone 版が予定表にアラームを付ける場合も、この操作を使う。
        // 知らない言葉の場合は `null` を返す（通知しないほうが、意図しない時刻に通知するより利用者が困らないため）。
        "alarmmin" => Ok(serde_json::json!({ "min": crate::note::alarm_minutes(&arg(p, "word")) })),
        // 選択できるアラームの言葉を返す（依頼 753）。**画面の選択肢は、この一覧から作成する。**
        // 両方の版が自分で一覧を持つと、追加した言葉が片方の版でだけ選択できるようになるため。
        "alarmwords" => Ok(serde_json::json!({
            "words": crate::note::ALARM_WORDS.iter().map(|(w, _)| *w).collect::<Vec<_>>(),
        })),
        // 予定を登録してよいかを確認する（依頼 728・753）。登録できない場合は、画面に表示する文を `why` に返す。
        "evcheck" => Ok(serde_json::json!({
            "why": crate::month::form_check(
                &arg(p, "title"), p["allDay"].as_bool().unwrap_or(false),
                &arg(p, "start"), &arg(p, "till"), &arg(p, "day"), &arg(p, "lastDay")),
        })),
        // **端末の予定表の予定を、日ごとに並べる**（依頼 718）。並べ方はノートの予定と同じ決まり
        // （`month::spread`）である。iPhone 版と Mac の道具は、この操作を使う。返すのは
        // 「何番目の予定を、どの日に、何時に表示するか」だけであり、予定そのものは呼び出し側が持つ。
        "calspread" => {
            let day = |v: &serde_json::Value| chrono::NaiveDate::parse_from_str(v.as_str().unwrap_or(""), "%Y-%m-%d").ok();
            let clock = |v: &serde_json::Value| chrono::NaiveTime::parse_from_str(v.as_str().unwrap_or(""), "%H:%M").ok();
            let from = day(&p["from"]).ok_or_else(|| anyhow::anyhow!("from は YYYY-MM-DD です"))?;
            let to = day(&p["to"]).ok_or_else(|| anyhow::anyhow!("to は YYYY-MM-DD です"))?;
            let mut slots = Vec::new();
            for (i, e) in p["events"].as_array().map(|a| a.as_slice()).unwrap_or(&[]).iter().enumerate() {
                let Some(start) = day(&e["start"]) else { continue };
                let end = day(&e["end"]).unwrap_or(start);
                let all_day = e["allDay"].as_bool().unwrap_or(false);
                let (start_at, end_at) = (clock(&e["at"]), clock(&e["endAt"]));
                for (d, at) in crate::month::spread(start, start_at, end, end_at, all_day, from, to) {
                    slots.push(serde_json::json!({
                        "i": i,
                        "day": d.format("%Y-%m-%d").to_string(),
                        "at": at.map(|t| t.format("%H:%M").to_string()),
                        // 週と日の表で描く終わりの時刻（依頼 807）。両方の版がこの値をそのまま使う。
                        "to": crate::month::slot_end(start, start_at, end, end_at, all_day, d),
                    }));
                }
            }
            Ok(serde_json::json!({ "slots": slots }))
        }


        // タグを書き換えた**メモ欄の全体**を返す。利用者が書いた文章は変更しない。
        // 予定表に書き戻すのは呼び出し側である（`amber-cal notes <id> <テキスト>`・EventKit）。
        "caltagset" => {
            let notes = p["notes"].as_str().unwrap_or_default();
            let tags: Vec<String> = p["tags"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|t| t.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            // **渡されなかった項目は、現在の値のまま残す**（依頼 701・702）。
            // タグだけを渡す呼び出しが以前からあるため、そこで色が消えると、
            // **人を 1 人追加しただけで、同期した全員の画面から予定の色が消えるため。**
            // 空の文字列を渡した場合だけ、その設定を解除する。
            let mut m = crate::caltag::marks(notes);
            m.tags = tags;
            if let Some(c) = p["color"].as_str() {
                m.color = (!c.trim().is_empty()).then(|| c.trim().to_string());
            }
            if let Some(a) = p["alarm"].as_str() {
                m.alarm_all = (!a.trim().is_empty()).then(|| a.trim().to_string());
            }
            Ok(serde_json::json!({ "notes": crate::caltag::set_marks(notes, &m) }))
        }

        // **この端末で同期しないフォルダの一覧を返す**（依頼 655）。持つのは最上位のフォルダの名前だけである。
        // 空の文字列は「どのフォルダにも入っていないノート」を表す。
        //
        // ノートの数を数えるのは画面の側が行う（画面は一覧を既に持っているため）。core は設定を保存するだけである。
        "skip" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            Ok(serde_json::json!({ "skip": crate::notebook::read(&root).skip }))
        }

        // 同期しないフォルダの一覧を書き換える。**一覧の全体を置き換える。** 追加と削除を別々の操作にすると、
        // 2 つの画面から同時に操作した場合に、片方の設定が失われるため。
        "skipset" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let mut book = crate::notebook::read(&root);
            book.skip = p["skip"]
                .as_array()
                .map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect())
                .unwrap_or_default();
            book.skip.sort();
            book.skip.dedup();
            crate::notebook::write(&root, &book)?;
            Ok(serde_json::json!({ "skip": book.skip }))
        }

        // フォルダに付けられる色の一覧を返す。**色の定義は core が持つ。** デスクトップ版と
        // iPhone 版に同じ表を別々に書くと、色の値が端末によって異なるようになるため。
        "palette" => Ok(serde_json::json!({
            "colors": crate::notebook::PALETTE
                .iter()
                .map(|(hex, name)| serde_json::json!({ "hex": hex, "name": name }))
                .collect::<Vec<_>>(),
        })),

        // 同じノートを 2 人が編集した場合に、内容をマージする。**この操作は通信しない。** 3 つの
        // 内容を受け取り、マージの結果と「どの行が同期先から来たか」を返すだけである。
        // ファイルに書き戻すのは呼び出し側である（通信も保存も I/O のため）。
        "merge" => {
            let m = crate::merge::merge(&arg(p, "was"), &arg(p, "ours"), &arg(p, "theirs"));
            Ok(serde_json::json!({
                "text": m.text,
                "came": m.came,
                "both": m.both,
                "eyes": m.needs_eyes(),
                // 競合した場所（利用者が 3 つの選択肢から選ぶ）。手元の行の範囲と、その直後の同期先の行の範囲。
                "spots": m.spots.iter().map(|s| serde_json::json!({
                    "ours": [s.ours.0, s.ours.1], "theirs": [s.theirs.0, s.theirs.1],
                })).collect::<Vec<_>>(),
                // front matter で競合したキー（本文には手元の値を入れてある）。
                "fields": m.fields.iter().map(|f| serde_json::json!({
                    "key": f.key, "ours": f.ours, "theirs": f.theirs,
                })).collect::<Vec<_>>(),
            }))
        }

        // 保存ディレクトリの外から .md のファイルを取り込む。**既存のファイルは上書きしない**（`notebook::bring`）。
        "bring" => {
            let to = std::path::PathBuf::from(arg(p, "to"));
            keep_out(p, &to.join("入れるもの.md"))?;
            let files: Vec<std::path::PathBuf> = p["files"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str()).map(std::path::PathBuf::from).collect())
                .unwrap_or_default();
            let r = crate::notebook::bring(&files, &to)?;
            Ok(serde_json::json!({ "put": r.put, "renamed": r.renamed, "failed": r.failed }))
        }

        // **保存ディレクトリの外から開いたファイルを、保存ディレクトリへ取り込む**（依頼 658）。
        //
        // コピーする → 画像もコピーする → 確認する → **確認できてから元のファイルを削除する**。
        // `.txt` は `.md` に改名する（一覧に表示されるのは `.md` だけのため）。
        "adopt" => {
            let note = std::path::PathBuf::from(arg(p, "path"));
            let to = std::path::PathBuf::from(arg(p, "to"));
            keep_out(p, &note)?;
            keep_out(p, &to.join("取り込むもの.md"))?;
            let r = crate::notebook::adopt(&note, &to)?;
            Ok(serde_json::json!({
                "path": r.path.display().to_string(),
                "images": r.images,
                "renamed": r.renamed,
            }))
        }

        // バックアップの zip を保存ディレクトリへ戻す。デスクトップ版と同じ `notebook::restore` を呼ぶ。
        "restore" => {
            let zip = std::path::PathBuf::from(arg(p, "zip"));
            let to = std::path::PathBuf::from(arg(p, "to"));
            keep_out(p, &to.join("戻すもの.md"))?;
            let (put, kept) = crate::notebook::restore(&zip, &to)?;
            Ok(serde_json::json!({ "put": put, "kept": kept }))
        }

        // フォルダ（ノートブック）を削除する、または名前を変更する。
        "book" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let root = root.canonicalize()?;
            let from = root.join(arg(p, "book"));
            let inside = |at: &std::path::Path| -> anyhow::Result<std::path::PathBuf> {
                let full = at.canonicalize()?;
                if !full.starts_with(&root) {
                    anyhow::bail!("保存ディレクトリの外は操作できません");
                }
                Ok(full)
            };
            let from = inside(&from)?;
            if p["drop"].as_bool().unwrap_or(false) {
                // **保存ディレクトリそのものは削除できないようにする**（依頼 714）。
                // この下の処理は `remove_dir_all` のため、保存ディレクトリを指したまま実行すると
                // すべてのノートが削除されるため。`inside` の確認では防げない。
                // `root` は `root` の下にあると判定されるため。
                //
                // **文字列では比べない。** 空の文字列のほかに、`.` や `仕事/..` でも
                // 保存ディレクトリを指すため。正規化したあとのパスが保存ディレクトリと同じかを確認する。
                // 画面の側にも確認はあるが、**削除を実行する側の確認は core に置く。**
                if from == root {
                    anyhow::bail!("保存ディレクトリそのものは消せません");
                }
                let n = crate::note::list(
                    &from,
                    crate::survey::Limits { depth: 9, rows: crate::survey::ALL, hidden: false, ..Default::default() },
                    &std::sync::atomic::AtomicBool::new(false),
                )
                .0
                .len();
                std::fs::remove_dir_all(&from)?;
                return Ok(serde_json::json!({ "gone": n }));
            }
            // 名前の `/` は全角に置き換え、階層を作らない（依頼 797）。
            let name = crate::naming::leaf_name(&arg(p, "name"));
            let name = name.as_str();
            if name.is_empty() || name == "." || name == ".." {
                anyhow::bail!("フォルダの名前に使えません");
            }
            let to = from
                .parent()
                .map(|d| d.join(name))
                .ok_or_else(|| anyhow::anyhow!("いちばん外側は変えられません"))?;
            if to.exists() {
                anyhow::bail!("{name} はもうあります");
            }
            std::fs::rename(&from, &to)?;
            Ok(serde_json::json!({ "path": to.display().to_string() }))
        }

        // 検索ボックスの入力の意味を、語のグループとして返す。
        //
        // ノートごとではなく、クエリごとに 1 回問い合わせる。クエリの意味は決まりごとであり、core で決めるため。
        // iPhone 版のメモリ上にある一覧に対して照合する処理は、iPhone 版が行う。
        "terms" => {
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

        // ノートを front matter と本文に分ける。
        //
        // **編集画面が本文だけを表示できるようにするため。** front matter は amber の管理情報
        // （タイトル・日付・設定画面から設定したタグ）であり、front matter を入力していない利用者が、
        // 本文の 1 行目に移動するためにスクロールする必要は無い。
        // front matter がどこで終わるかは `note::front` が決め、表示画面もデスクトップ版も
        // 同じ結果を使う。
        "split" => {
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

        // チェックボックスを 1 つ切り替える。どのチェックボックスかは行番号で指定する。
        //
        // ほかの編集と同じく、テキストを受け取ってテキストを返す。呼び出し側が通常の手順で
        // 保存するため、チェックボックスを押下する操作も、入力と同じく、ディスク上のファイルとの
        // 競合の確認を通る。この確認は特に重要である。チェックボックスは、利用者が
        // 編集画面を開かずに行う唯一の編集のため。
        "check" => {
            let text = arg(p, "text");
            let line = p["line"].as_u64().unwrap_or(0) as usize;
            let done = p["done"].as_bool().unwrap_or(false);
            Ok(serde_json::json!({ "text": crate::note::set_check(&text, line, done) }))
        }

        // 一覧が既に持っている情報だけでなく、ノートの本文の全体を検索する。
        //
        // 一覧はノートごとに 1 行の情報（タイトル・タグ・先頭 100 文字）を持ち、検索欄はそれに対して
        // すぐに絞り込む。ただし、利用者が覚えている文は、たいてい本文のもっと下にあるため、
        // この操作でファイルを走査して検索する。
        "find" => {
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

        // タグを付ける、または外す。テキストを受け取ってテキストを返す。呼び出し側は
        // ほかの編集と同じ手順で保存するため、タグの変更も入力と同じ競合の確認を通る。
        // この操作が自分でファイルを書くと、ノートを保存する経路が 2 つになり、
        // 2 つ目の経路がほかの人の書いた段落を上書きして消す場合があるため。
        "settags" => {
            let tags: Vec<String> = p["tags"]
                .as_array()
                .map(|a| a.iter().filter_map(|t| t.as_str().map(String::from)).collect())
                .unwrap_or_default();
            Ok(serde_json::json!({
                "text": crate::note::set_tags(&arg(p, "text"), &tags),
            }))
        }

        // front matter の単純なフィールドを 1 つ設定または削除する（`pinned` など、どのフィールドでもよい）。
        // テキストを受け取ってテキストを返すため、ほかの編集と同じ手順で保存される。
        "setfield" => {
            let value = p["value"].as_str();
            Ok(serde_json::json!({
                "text": crate::note::set_field(&arg(p, "text"), &arg(p, "key"), value),
            }))
        }

        // 画像の大きさを、押下して選択した大きさに書き換える（依頼 420）。
        // **書き方を決めるのは core の 1 か所である。** デスクトップ版と iPhone 版が別々に文字列を
        // 書き換えると、片方で付けた大きさを、もう片方が読めない形式になるため。
        // 画像の説明文を返す。`alt` を渡した場合は、説明文を書き換えた行も返す（依頼 806）。
        "imgalt" => {
            let line = arg(p, "line");
            Ok(serde_json::json!({
                "alt": crate::markdown::picture_alt(&line),
                "line": p["alt"].as_str().map(|a| crate::markdown::set_picture_alt(&line, a)).unwrap_or(line.clone()),
            }))
        }
        "imgsize" => {
            let width = p["width"].as_str();
            Ok(serde_json::json!({
                "line": crate::markdown::set_picture_size(&arg(p, "line"), width),
            }))
        }

        // **どのノートからも使われていない画像を返す**（依頼 449）。
        //
        // 数えるだけで、削除しない。削除するのは呼び出し側である（デスクトップ版はゴミ箱へ入れる）。
        // 読めなかったノートがある場合は、`unsure` で知らせる。「使われていない」と判断できるのは
        // すべてのノートを読み終えた場合だけであり、読めなかったノートを通知せずに
        // 少なく数えると、使われている画像を削除する危険があるため。
        "spare" => {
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
            let stop = std::sync::atomic::AtomicBool::new(false);
            let walk = crate::survey::survey(&dir, limits, &stop);
            let got = crate::spare::find(&dir, &walk.rows);
            Ok(serde_json::json!({
                "pictures": got.spare.iter().map(|s| serde_json::json!({
                    "path": s.path.to_string_lossy(),
                    "rel": s.rel,
                    "bytes": s.bytes,
                    "when": s.when,
                    "note": s.note,
                })).collect::<Vec<_>>(),
                "bytes": got.spare.iter().map(|s| s.bytes).sum::<u64>(),
                "unsure": got.unsure,
            }))
        }
        // **今日が終日の予定の日であるノートを返す**（通知は amber を起動した時点で行う、と本人が決めた）。
        //
        // 終日の予定（`remind: 2026-09-23` のような、時刻の無い一度きりの予定）は、通知の時刻を
        // 持たない。本人が決めた通知の時点は、**その日に amber を開いた時点**である。
        // 「今日かどうか」は**core で一度だけ判断する。** デスクトップ版と iPhone 版が
        // それぞれ今日の日付を求めると、日付の変わり目で片方の端末だけ通知する日ができるため。
        // 通知したかどうかは、それぞれの端末が記録する。ノートには書かない。
        // ノートに書くと、通知しただけでノートが変更され、同期先で差分になるため。
        "allday" => {
            let dir = std::path::PathBuf::from(arg(p, "path"));
            if !dir.is_dir() {
                anyhow::bail!("{} を開けません", dir.display());
            }
            let today = chrono_today();
            use chrono::Datelike;
            let limits = crate::survey::Limits {
                depth: p["depth"].as_u64().unwrap_or(6) as usize,
                rows: crate::survey::ALL,
                hidden: false,
                // フォルダの大きさは、この操作では使わないため数えない（数えると時間がかかるため）
                size_budget: 0,
            };
            let stop = std::sync::atomic::AtomicBool::new(false);
            let walk = crate::survey::survey(&dir, limits, &stop);
            let slots = crate::month::of(&walk.rows, today.year(), today.month());
            Ok(serde_json::json!({
                "day": today.to_string(),
                "notes": slots.iter()
                    .filter(|s| s.kind == crate::month::Kind::Once && s.at.is_none() && s.day == today)
                    .map(|s| serde_json::json!({ "path": s.path, "title": s.title }))
                    .collect::<Vec<_>>(),
            }))
        }
        // **全員に通知する予定**（依頼 701）を返す。
        //
        // 予定表のアラーム（`EKAlarm`）は**登録した端末にしか設定されない**ため、
        // 同期した相手の端末では通知されない。相手の端末でも通知する方法は 1 つであり、
        // **各端末が、同期で受け取ったノートを読んで、自分でアラームを設定する。** そのための情報をここで返す。
        //
        // 返すのは `alarm-who: 全員` と書いてある予定だけである。それ以外の予定の通知は、
        // 予定を作成した端末が設定するため、この操作では扱わない。
        "alarms" => {
            let dir = std::path::PathBuf::from(arg(p, "path"));
            if !dir.is_dir() {
                anyhow::bail!("{} を開けません", dir.display());
            }
            let limits = crate::survey::Limits {
                depth: p["depth"].as_u64().unwrap_or(6) as usize,
                rows: crate::survey::ALL,
                hidden: false,
                size_budget: 0,
            };
            let stop = std::sync::atomic::AtomicBool::new(false);
            let walk = crate::survey::survey(&dir, limits, &stop);
            let mut out = Vec::new();
            for r in &walk.rows {
                if r.is_dir {
                    continue;
                }
                let name = r.path.file_name().and_then(|n| n.to_str()).unwrap_or("");
                let low = name.to_lowercase();
                if !(low.ends_with(".md") || low.ends_with(".markdown")) {
                    continue;
                }
                let Some((note, plan)) = crate::note::remembered_full(r) else { continue };
                if !plan.alarm_all {
                    continue;
                }
                let Some(once) = plan.once else { continue };
                // **鳴らす時刻は、予定の時刻から前へずらす。** ずらす分数は `alarm:` の値である。
                let at = once - chrono::Duration::minutes(plan.alarm_min.unwrap_or(0) as i64);
                out.push(serde_json::json!({
                    "path": r.path.to_string_lossy(),
                    "title": if note.title.is_empty() {
                        name.trim_end_matches(".md").to_string()
                    } else {
                        note.title.clone()
                    },
                    "at": at.format("%Y-%m-%d %H:%M").to_string(),
                }));
            }
            Ok(serde_json::json!({ "notes": out }))
        }
        // **1 か月分の予定を返す**（依頼 453）。カレンダーの画面に必要なのは
        // 「この月の、どの日に、何があるか」だけのため、1 回で返す。
        //
        // 対象は、amber が既に読めるものだけである（front matter の `remind:` と `repeat:`、
        // ノートを書いた日）。**読む書き方を増やさない。** ほかのカレンダーの予定は、
        // 画面の側でこの結果に追加する形で表示する。
        "month" => {
            let dir = std::path::PathBuf::from(arg(p, "path"));
            if !dir.is_dir() {
                anyhow::bail!("{} を開けません", dir.display());
            }
            let year = p["year"].as_i64().unwrap_or(0) as i32;
            let month = p["month"].as_u64().unwrap_or(0) as u32;
            if !(1..=12).contains(&month) {
                anyhow::bail!("月が 1〜12 ではありません: {month}");
            }
            let limits = crate::survey::Limits {
                depth: p["depth"].as_u64().unwrap_or(6) as usize,
                rows: crate::survey::ALL,
                hidden: false,
                // フォルダの大きさは、この操作では使わないため数えない（数えると時間がかかるため）
                size_budget: 0,
            };
            let stop = std::sync::atomic::AtomicBool::new(false);
            let walk = crate::survey::survey(&dir, limits, &stop);
            let slots = crate::month::of(&walk.rows, year, month);
            Ok(serde_json::json!({
                "days": slots.iter().map(|s| serde_json::json!({
                    "day": s.day.to_string(),
                    "at": s.at.map(|t| t.format("%H:%M").to_string()),
                    "title": s.title,
                    "path": s.path,
                    "kind": s.kind.word(),
                    // 色と、全員に通知するか（依頼 701・702）。どちらも front matter から読む。
                    "color": s.color,
                    "alarmAll": s.alarm_all,
                })).collect::<Vec<_>>(),
            }))
        }
        // 予定表の URL を、取得できる形式に変換する（依頼 725・`webcal://` → `https://`）。
        "icsurl" => Ok(serde_json::json!({ "url": crate::ics::feed_url(&arg(p, "url")) })),
        // Web のページの URL を、取得できる形式に変換する（`https://` を補う）。
        // 「Web からインポート」が使う。予定表の URL と同じ決まりで補う。
        // フォルダとブックマークグループの1階層分の名前を返す。デスクトップ版と iPhone 版が、
        // 名前の入力欄の値をこの操作に通してから作成する（依頼 797）。
        // タブの数の上限を超えたときに閉じるタブを返す（依頼 556）。デスクトップ版と iPhone 版が、
        // タブを開いたあとに呼ぶ。`tabs` は `{path, seen, dirty}` の配列である。
        "tabtrim" => {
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
        "leafname" => Ok(serde_json::json!({ "name": crate::naming::leaf_name(&arg(p, "name")) })),
        "weburl" => Ok(serde_json::json!({ "url": crate::ics::page_url(&arg(p, "url")) })),
        // **ほかのサービスの予定表（.ics）を読む**（依頼 456）。予定表を取得するのは呼び出し側である
        // （デスクトップ版は `fetchPage`、iPhone 版は `URLSession`）。core はネットワークに接続しない。
        // 返す形式は `month` と同じため、画面は両方の結果を混ぜて並べるだけでよい。
        "ics" => {
            let text = arg(p, "text");
            if !crate::ics::looks_like(&text) {
                anyhow::bail!("予定表の形をしていません");
            }
            let year = p["year"].as_i64().unwrap_or(0) as i32;
            let month = p["month"].as_u64().unwrap_or(0) as u32;
            if !(1..=12).contains(&month) {
                anyhow::bail!("月が 1〜12 ではありません: {month}");
            }
            let got = crate::ics::month(&text, year, month);
            Ok(serde_json::json!({
                "name": crate::ics::name(&text),
                "days": got.iter().map(|e| serde_json::json!({
                    "day": e.day.to_string(),
                    "at": e.at.map(|t| t.format("%H:%M").to_string()),
                    "to": e.to.map(crate::ics::end_text),
                    "title": e.title,
                    "place": e.place,
                    "kind": "away",
                })).collect::<Vec<_>>(),
            }))
        }
        // **人ごとに並べる予定表を、CSV から読む**（依頼 471）。
        //
        // ファイルを取得しに行かない。別のツールが置いたファイルを読むだけである。形式の決まりは
        // `docs/team-csv.ja.md` にある。**読めない場合も、理由を返して終わる。**
        // 会社のネットワークの中にしか無いファイルのため、自宅では必ず読めないため。
        "team" => {
            let at = std::path::PathBuf::from(arg(p, "path"));
            // **月を指定しない場合は、ファイル全体を返す**（依頼 476）。
            //
            // このファイルは「今日から何日分」の予定であり、月ごとに分かれていない。月を切り替えるたびに
            // 読み直すと、同じファイルを何度も読むうえ、**途中でファイルが置き換わると、月によって
            // 異なる時点の予定が並ぶため。** 呼び出し側が一度だけ読んで保持する。
            let year = p["year"].as_i64().unwrap_or(0) as i32;
            let month = p["month"].as_u64().unwrap_or(0) as u32;
            if month != 0 && !(1..=12).contains(&month) {
                anyhow::bail!("月が 1〜12 ではありません: {month}");
            }
            let file = crate::text::read(&at)
                .map_err(|e| anyhow::anyhow!("{} を読めません（{e}）", at.display()))?;
            let text = file.lines.join("\n");
            let got = if month == 0 {
                crate::team::all(&text)
            } else {
                crate::team::of(&text, year, month)
            };
            Ok(serde_json::json!({
                "fetched": got.fetched,
                "people": got.people.iter().map(|w| serde_json::json!({
                    "name": w.name,
                    "mail": w.mail,
                })).collect::<Vec<_>>(),
                "days": got.plans.iter().map(|p| serde_json::json!({
                    "day": p.day,
                    "at": p.at,
                    "to": p.to,
                    "title": p.title,
                    "place": p.place,
                    "who": p.who,
                    "mail": p.mail,
                    "show": p.show,
                    "shut": p.shut,
                    "kind": "team",
                })).collect::<Vec<_>>(),
            }))
        }

        // 絵文字の表を返す（依頼 418）。**一度受け取ったあとの処理は、画面の側が行う。**
        // 外部のサーバーから取得しない。社内の閉じたネットワークの端末でも動くようにするため。
        "emoji" => Ok(crate::emoji::table()),

        // 同じ中身のノートを、もう 1 つ作成する（依頼 412）。
        "copy" => {
            let at = std::path::PathBuf::from(arg(p, "path"));
            // `dir` を渡された場合は、そのフォルダへコピーする（テンプレートから作成する場合）。
            let into = p["dir"].as_str().map(std::path::PathBuf::from);
            keep_out(p, into.as_deref().map(|d| d.join("写し.md")).as_deref().unwrap_or(&at))?;
            let made = crate::note::duplicate(&at, into.as_deref(), &crate::note::today())?;
            Ok(serde_json::json!({ "path": made.display().to_string() }))
        }

        // ノートを別のノートブックへ移動する。画像も一緒に移動する。
        //
        // `root` を渡された場合は、履歴のディレクトリ・共有から戻す場所・同期の記録も一緒に移す
        // （依頼 496）。同期では「削除して新しくアップロードする」ではなく「名前が変わった」として扱うため。
        "move" => {
            let note = std::path::PathBuf::from(arg(p, "path"));
            let dir = std::path::PathBuf::from(arg(p, "dir"));
            keep_out(p, &note)?;
            keep_out(p, &dir.join(note.file_name().map(std::ffi::OsString::from).unwrap_or_default()))?;
            refuse_leaving(&note, &dir)?;
            let at = crate::note::move_to(&note, &dir)?;
            if let Some(root) = p["root"].as_str().filter(|r| !r.is_empty()) {
                let root = std::path::PathBuf::from(root);
                if at != note {
                    crate::naming::carry(&root, &note, &at, true);
                }
            }
            Ok(serde_json::json!({ "path": at.display().to_string() }))
        }

        // **ほかの人から受け取った共有フォルダを、ルートの直下に用意する**（RQ-F-SYN-23）。
        // 同期先で共有フォルダを見つけた画面が呼ぶ。フォルダの名前を決めるのは core である。
        // 利用者には選択させない（対象の利用者に、アプリをまたいだ操作をさせないため）。
        "receive" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let rel = crate::notebook::receive(&root, &arg(p, "id"), &arg(p, "name"), &arg(p, "by"), &arg(p, "today"))?;
            Ok(serde_json::json!({ "rel": rel, "path": root.join(&rel).display().to_string() }))
        }

        // 共有フォルダへ入れたノートの、**移動前のフォルダ**を記録する、または記録を削除する。
        //
        // 「共有をやめる」を押下した利用者が探すのは、そのノートの移動前のフォルダである。
        // 保存ディレクトリの最上位へ戻すと、フォルダに分けて整理している利用者ほど
        // ノートの場所が分からなくなるため。
        //
        // **移動前のフォルダはノートには書かない。** ノートはただの Markdown であり、家族に共有した
        // ノートに「元は くらし に居た」と書いてあっても、相手には意味が無いため。
        // 設定ファイル（`.amber/settings.json`）に 1 行で持つ。
        //
        // 記録は `notes` が一覧と一緒に渡すため、この操作は**書き込むだけ**である。
        // `from` があれば記録し、`forget` であれば削除する。戻したあとも記録を残すと、
        // 別のフォルダへ移してからもう一度共有して外した利用者が、
        // **2 回前の場所**へ戻されるため。
        "came" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let rel = arg(p, "rel");
            if p["forget"].as_bool().unwrap_or(false) {
                crate::notebook::came_back(&root, &rel);
            } else {
                crate::notebook::came_from(&root, &rel, &arg(p, "from"))?;
            }
            Ok(serde_json::json!({ "came": crate::notebook::read(&root).came }))
        }

        // クラウドのフォルダの中に、amber の保存場所を用意する。保存場所の実体はフォルダであり、
        // 同じ場所を Mac から参照するとフォルダとして見える。
        //
        // **`mkbook` とは別の操作にする。** `mkbook` は「新しいフォルダを作る」操作であり、
        // フォルダが既にある場合はエラーにするのが正しい（同じ名前のフォルダを、通知せずに 2 つ作らないため）。
        // この操作は「ここに保存したい」であり、**2 回目に同じ場所を選択した利用者を
        // 止める理由が無い。** 1 回目に作成したフォルダが、2 回目にエラーになるのは不自然なため。
        "place" => {
            let dir = std::path::PathBuf::from(arg(p, "dir"));
            if dir.as_os_str().is_empty() {
                anyhow::bail!("場所がありません");
            }
            std::fs::create_dir_all(&dir)?;
            Ok(serde_json::json!({ "dir": dir.to_string_lossy() }))
        }

        // ノートブック（フォルダ）を新しく作成する。既にある場合はエラーにする。
        "mkbook" => {
            let dir = std::path::PathBuf::from(arg(p, "dir"));
            if dir.as_os_str().is_empty() {
                anyhow::bail!("名前がありません");
            }
            if dir.exists() {
                anyhow::bail!("{} はもうあります", dir.display());
            }
            std::fs::create_dir_all(&dir)?;
            Ok(serde_json::json!({ "path": dir.display().to_string() }))
        }

        // バックアップを、どこにでも保存できる zip として作成する。
        //
        // 範囲は呼び出し側が選択し、結果は zip のファイルで返す。amber はクラウドの保存先を知らないが、
        // iPhone の共有シートはすべての保存先を扱えるため。フォルダのコピーではなく zip にする理由は、
        // フォルダはメールアプリに添付できないためである。
        //
        // `all`: ノートのルート配下のすべて。画像も含む。
        // `book`: ノートブック 1 つとその配下。
        // `tag`: そのタグを持つすべてのノート。場所は問わない。
        // `note`: ノート 1 つ。
        "backup" => {
            let root = std::path::PathBuf::from(arg(p, "path"));
            let scope = arg(p, "scope");
            let what = arg(p, "what");
            let mut sources: Vec<std::path::PathBuf> = Vec::new();
            // ファイル名は「何が入っているか」と日付にする。全体のバックアップの名前は `amber` で始める。
            let mut name = String::from("amber");
            match scope.as_str() {
                "all" => sources.push(root.clone()),
                "book" => {
                    sources.push(root.join(&what));
                    name = what.replace('/', "-");
                }
                "note" => {
                    sources.push(std::path::PathBuf::from(&what));
                    name = std::path::Path::new(&what)
                        .file_stem()
                        .map(|s| s.to_string_lossy().into_owned())
                        .unwrap_or_else(|| "note".into());
                }
                "tag" => {
                    let limits = crate::survey::Limits {
                        depth: 6, rows: crate::survey::ALL, hidden: false, ..Default::default()
                    };
                    let stop = std::sync::atomic::AtomicBool::new(false);
                    let (found, _) = crate::note::list(&root, limits, &stop);
                    for f in &found {
                        if f.note.tags.iter().any(|t| t == &what) {
                            sources.push(f.note.path.clone());
                        }
                    }
                    if sources.is_empty() {
                        anyhow::bail!("#{what} のノートがありません");
                    }
                    name = format!("tag-{what}");
                }
                other => anyhow::bail!("知らない範囲: {other}"),
            }
            for s in &sources {
                if !s.exists() {
                    anyhow::bail!("{} がありません", s.display());
                }
            }
            // 保存先の指定が無い場合は、アプリの一時フォルダに置く。名前には中身と日付を入れる。
            // `backup.zip` という名前ばかりだと、利用者がどれがどのバックアップかを区別できないため。
            let dir = std::path::PathBuf::from(arg(p, "into"));
            let dir = if dir.as_os_str().is_empty() { std::env::temp_dir() } else { dir };
            std::fs::create_dir_all(&dir)?;
            let at = dir.join(format!("{name}-{}.zip", crate::note::today()));
            let _ = std::fs::remove_file(&at);
            let cancel = std::sync::atomic::AtomicBool::new(false);
            let mut nothing = |_: usize, _: usize| {};
            let mut ctl = crate::Ctl { cancel: &cancel, on_progress: &mut nothing };
            // 何のバックアップかを zip の中に書いておく。戻す際に、先頭のフォルダを外すかどうかを
            // この情報で決めるため（`zipbox::LABEL` を参照）。
            let label = serde_json::json!({
                "scope": scope, "what": what, "made": crate::note::today(),
            })
            .to_string();
            let files = crate::zipbox::create_labelled(&sources, &at, Some(&label), &mut ctl)?;
            Ok(serde_json::json!({
                "path": at.display().to_string(),
                "files": files,
            }))
        }

        // そのノートの通知の設定と、繰り返しの実行していない日の一覧を返す。
        "remind" => {
            let text = if p["text"].is_string() {
                arg(p, "text")
            } else {
                crate::text::read(&std::path::PathBuf::from(arg(p, "path")))?
                    .lines
                    .join("\n")
            };
            let r = crate::note::remind(&text);
            let today = chrono_today();
            let due: Vec<String> = match r.every {
                Some((every, _, _)) => crate::note::due_since(every, r.last, today)
                    .iter()
                    .map(|d| d.to_string())
                    .collect(),
                None => Vec::new(),
            };
            Ok(serde_json::json!({
                "once": r.once.map(|t| t.format("%Y-%m-%d %H:%M").to_string()),
                // 時刻の無い一度きりの予定（終日）。**通知の時刻は渡さない。**
                // `once` に入れると、通知する側が 0 時に通知するため（`note::Remind::day`）。
                "day": r.day.map(|d| d.to_string()),
                "every": r.every.map(|(e, h, m)| serde_json::json!({
                    "kind": match e {
                        crate::note::Every::Daily => "daily",
                        crate::note::Every::Weekly(_) => "weekly",
                        crate::note::Every::Monthly(_) => "monthly",
                    },
                    "n": match e {
                        crate::note::Every::Daily => 0,
                        crate::note::Every::Weekly(w) => w,
                        crate::note::Every::Monthly(d) => d,
                    },
                    "hour": h,
                    "minute": m,
                })),
                "last": r.last.map(|d| d.to_string()),
                "due": due,
            }))
        }

        // **期日の来た繰り返しを、保存ディレクトリのすべてのノートについて複製する**（依頼 747）。
        // 両方の版が、アプリを開いた際と日付が変わった際に、保存ディレクトリごとに呼ぶ。
        "catchup" => {
            let dir = std::path::PathBuf::from(arg(p, "path"));
            if !dir.is_dir() {
                anyhow::bail!("{} を開けません", dir.display());
            }
            let limits = crate::survey::Limits {
                depth: p["depth"].as_u64().unwrap_or(6) as usize,
                rows: crate::survey::ALL,
                hidden: false,
                size_budget: 0,
            };
            let stop = std::sync::atomic::AtomicBool::new(false);
            let walk = crate::survey::survey(&dir, limits, &stop);
            let made = crate::note::catch_up_all(&walk.rows, chrono_today())?;
            Ok(serde_json::json!({
                "made": made.iter().map(|p| p.display().to_string()).collect::<Vec<_>>(),
            }))
        }
        // 繰り返しを 1 回実行し、実行した日を `last` に記録する。2 つの手順を 1 回の呼び出しで行う。
        // 記録せずに作成したコピーは、次の日にもう一度作成されるため。
        "carryout" => {
            let path = std::path::PathBuf::from(arg(p, "path"));
            let on = arg(p, "on");
            let Some(day) = chrono::NaiveDate::parse_from_str(&on, "%Y-%m-%d").ok() else {
                anyhow::bail!("日付が読めません: {on}")
            };
            let made = crate::note::carry_out(&path, day)?;
            let text = std::fs::read_to_string(&path)?;
            crate::text::put(&path, crate::note::set_field(&text, "last", Some(&on)).as_bytes())?;
            Ok(serde_json::json!({ "path": made.display().to_string() }))
        }

        // 写真を、ノートと同じフォルダの `attachments/` に保存する。iPhone 版が base64 で送る理由は、C の文字列で
        // 渡せるためである。保存場所に関わる判断はすべて `crate::note::attach` にあり、
        // デスクトップ版がエディタにスクリーンショットを貼り付けた際に呼ぶ関数と同じである。
        "image" => {
            let note = std::path::PathBuf::from(arg(p, "note"));
            keep_out(p, &note)?;
            let bytes = b64(&arg(p, "b64")).ok_or_else(|| anyhow::anyhow!("画像を読めません"))?;
            let link = crate::note::attach(&note, &bytes, &arg(p, "ext"))?;
            Ok(serde_json::json!({ "link": link, "bytes": bytes.len() }))
        }

        // ノートを削除する。
        //
        // ファイルを完全に削除する。この操作はゴミ箱へは移さない。
        // 呼び出し側が利用者に確認したことを前提にしており、この削除は取り消せない。
        "delete" => {
            let path = std::path::PathBuf::from(arg(p, "path"));
            if !path.is_file() {
                anyhow::bail!("{} がありません", path.display());
            }
            keep_out(p, &path)?;
            std::fs::remove_file(&path)?;
            Ok(serde_json::json!({ "ok": true }))
        }

        // OneNote を取り込む（依頼 621）。**デスクトップ版だけの機能である。** iPhone 版のバンドルには
        // OneNote を読む処理が入っていないため、呼ばれた場合は「この端末には無い」と答える。
        // デスクトップ版はこの操作を**別のエンジン**で実行する（大きいノートブックを読むあいだ、
        // ノートの一覧や保存を待たせないため）。
        #[cfg(feature = "desktop")]
        "onenote_find" => {
            let dirs: Vec<std::path::PathBuf> = p["dirs"]
                .as_array()
                .map(|a| a.iter().filter_map(|d| d.as_str()).map(Into::into).collect())
                .unwrap_or_default();
            let got: Vec<_> = crate::onenote::find(&dirs)
                .into_iter()
                .map(|f| serde_json::json!({
                    "path": f.path.to_string_lossy(),
                    "name": f.name,
                    "bytes": f.bytes,
                    "modified": f.modified,
                }))
                .collect();
            Ok(serde_json::json!({ "found": got }))
        }
        #[cfg(feature = "desktop")]
        "onenote_open" => {
            let (key, mut sum) = crate::onenote::open(std::path::Path::new(&arg(p, "path")))?;
            sum["key"] = key.into();
            Ok(sum)
        }
        #[cfg(feature = "desktop")]
        "onenote_write" => {
            let key = p["key"].as_u64().ok_or_else(|| anyhow::anyhow!("key がありません"))?;
            let i = p["i"].as_u64().ok_or_else(|| anyhow::anyhow!("i がありません"))? as usize;
            let to = arg(p, "to");
            if to.is_empty() {
                anyhow::bail!("出力先がありません");
            }
            let w = crate::onenote::write(key, i, std::path::Path::new(&to))?;
            Ok(serde_json::json!({
                "dir": w.dir.to_string_lossy(),
                "pages": w.pages,
                "pictures": w.pictures,
                "files": w.files,
            }))
        }
        #[cfg(feature = "desktop")]
        "onenote_close" => {
            if let Some(key) = p["key"].as_u64() {
                crate::onenote::close(key);
            }
            Ok(serde_json::json!({ "ok": true }))
        }
        #[cfg(not(feature = "desktop"))]
        "onenote_find" | "onenote_open" | "onenote_write" | "onenote_close" => {
            anyhow::bail!("OneNote の取り込みは、パソコンの ambər だけにあります")
        }

        // ロックを設定する（依頼 629）。**ロックの設定と解除**はこの操作で行う。**今だけ編集する**場合は、
        // 書き込む際に `unlock: true` を付ける（その場合、ロックはそのまま残る）。
        "lock" => {
            let path = std::path::PathBuf::from(arg(p, "path"));
            let on = p["on"].as_bool().unwrap_or(true);
            if path.is_dir() {
                crate::lock::set_dir(&path, on)?;
            } else {
                crate::lock::set_note(&path, on)?;
            }
            Ok(crate::lock::tell(&path))
        }
        // 現在ロックされているかを返す。**そのノート自身と、上位のすべてのフォルダ**を確認した結果である。
        "locked" => Ok(crate::lock::tell(std::path::Path::new(&arg(p, "path")))),

        other => anyhow::bail!("知らない操作: {other}"),
    }
}

fn chrono_today() -> chrono::NaiveDate {
    chrono::Local::now().date_naive()
}

/// base64 をデコードする。外部のクレートを使わずに、ここに書く。20 行で済むうえ、
/// フィールドを 1 つデコードするためだけの依存は、iOS 版のバンドルにも含める必要があるため。
fn b64(text: &str) -> Option<Vec<u8>> {
    // ブラウザが渡す値は data: URL のため、先頭の `data:…,` を外して読む。
    // iPhone 版が data: URL を送っても同じように読める。
    let text = match text.find(',') {
        Some(at) if text.starts_with("data:") => &text[at + 1..],
        _ => text,
    };
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let mut acc: u32 = 0;
    let mut bits = 0u32;
    for c in text.bytes() {
        if c == b'=' || c.is_ascii_whitespace() {
            continue;
        }
        let v = TABLE.iter().position(|&t| t == c)? as u32;
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

/// スタンプを、呼び出し側が保持して保存の際に返すための 1 つの文字列にする。
///
/// 秒に丸めた時刻（`{len, modified: <秒>}`）は使わない。秒に丸めた時刻は元のファイルの時刻と
/// 一致しないため、**すべての**保存が、相手のいない競合として扱われるため。
/// `crate::stamp::token` は時刻を正確なまま保ち、iPhone 版は中身を知らなくてよい。
fn stamp_json(s: &crate::stamp::Stamp) -> serde_json::Value {
    serde_json::Value::String(crate::stamp::token(s))
}

fn json_stamp(v: &serde_json::Value) -> Option<crate::stamp::Stamp> {
    crate::stamp::from_token(v.as_str()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note_dir() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(
            d.path().join("a.md"),
            "---\ntitle: 段取り\ntags: [仕事]\n---\n本文です。\n",
        )
        .unwrap();
        std::fs::write(d.path().join("b.txt"), "not a note\n").unwrap();
        d
    }

    /// 「Web からインポート」の URL は、`https://` を省略しても受け付ける。
    /// デスクトップ版は、この操作に問い合わせてからページを取得する。
    #[test]
    fn web_からインポートの_url_は_https_を補う() {
        let got = call("weburl", &serde_json::json!({ "url": " example.com/a " })).unwrap();
        assert_eq!(got["url"], "https://example.com/a");
        let got = call("weburl", &serde_json::json!({ "url": "http://example.com/a" })).unwrap();
        assert_eq!(got["url"], "http://example.com/a");
    }

    /// 同期しないフォルダのノートは、アップロードの手順にも削除の手順にも含まれない（依頼 655）。
    #[test]
    fn 同期に出さないフォルダは_運ぶ段にも_消す段にも出ない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::create_dir_all(root.join("仕事")).unwrap();
        std::fs::create_dir_all(root.join("家族")).unwrap();
        std::fs::write(root.join("仕事/見積.md"), "# 見積\n").unwrap();
        std::fs::write(root.join("家族/買い物.md"), "# 買い物\n").unwrap();
        std::fs::write(root.join("パスワード.md"), "# ないしょ\n").unwrap();

        let plan = |remote: serde_json::Value| {
            let r = call("syncplan", &serde_json::json!({
                "path": root.to_string_lossy(), "who": "drive", "remote": remote,
            })).unwrap();
            r["steps"].as_array().unwrap().iter()
                .map(|s| (s["do"].as_str().unwrap().to_string(), s["rel"].as_str().unwrap().to_string()))
                .collect::<Vec<_>>()
        };

        // まだ何も除いていない場合は、3 つのノートすべてにアップロードの手順が作成される。
        let all = plan(serde_json::json!([]));
        assert_eq!(all.len(), 3, "{all:?}");
        assert!(all.iter().all(|(w, _)| w == "up"), "{all:?}");

        // **「仕事」と、フォルダに入っていないノートを同期の対象から除く。**
        call("skipset", &serde_json::json!({
            "path": root.to_string_lossy(), "skip": ["仕事", crate::notebook::LOOSE],
        })).unwrap();
        // 同期先には、除いたノートが既にある（以前に同期したもの）。
        let after = plan(serde_json::json!([
            { "rel": "仕事/見積.md", "id": "a", "tag": "1" },
            { "rel": "パスワード.md", "id": "b", "tag": "1" },
        ]));
        // **残るのは「家族」の 1 つだけである。** 除いたノートは、アップロードもダウンロードもしない。
        assert_eq!(after, vec![("up".to_string(), "家族/買い物.md".to_string())], "{after:?}");
        // **同期先のファイルを削除する手順が作成されてはならない**（本人が決めた）。
        // 削除すると、家族の端末からもノートが削除されるため。
        assert!(!after.iter().any(|(w, _)| w.contains("消")), "{after:?}");
    }

    /// 終日の予定は、その日に amber を開いた時点で通知する（本人が決めた）。
    /// 「今日かどうか」は core が判断する。今日の終日の予定だけを返し、ほかの日の予定と時刻の
    /// ある予定は返さない（時刻のある予定は、OS の通知の仕組みが通知するため）。
    #[test]
    fn 今日が終日の日のノートだけを返す() {
        let d = tempfile::tempdir().unwrap();
        let today = chrono_today();
        // ほかの日は**同じ月の別の日**にする。月末に実行した場合に明日を使うと来月になり、
        // この月の予定に入らないため、「今日だけを返すか」を確認しないまま試験が通ってしまうため。
        use chrono::Datelike;
        let other = today.with_day(if today.day() == 1 { 2 } else { 1 }).unwrap();
        let put = |name: &str, body: String| std::fs::write(d.path().join(name), body).unwrap();
        put("今日.md", format!("---\ntitle: 今日の終日\nremind: {today}\n---\n"));
        put("別の日.md", format!("---\ntitle: 別の日の終日\nremind: {other}\n---\n"));
        put("時刻.md", format!("---\ntitle: 今日の十時\nremind: {today} 10:00\n---\n"));
        put("ただ.md", "---\ntitle: 何もない\n---\n".to_string());

        let r = call("allday", &serde_json::json!({ "path": d.path().to_string_lossy() })).unwrap();
        assert_eq!(r["day"], today.to_string());
        let titles: Vec<&str> = r["notes"].as_array().unwrap().iter()
            .map(|n| n["title"].as_str().unwrap()).collect();
        assert_eq!(titles, vec!["今日の終日"], "今日の終日だけ: {titles:?}");
        assert!(r["notes"][0]["path"].as_str().unwrap().ends_with("今日.md"));
    }

    /// ロック（依頼 629）。**ロックの確認は `write` の 1 か所で行う。** 書式を付ける・タグを付ける操作は
    /// 文字列を返すだけのため、それらを使ってもロックされたノートには書き込めない。
    #[test]
    fn 錠のかかったノートは書けない() {
        let d = note_dir();
        let a = d.path().join("a.md");
        let path = a.to_string_lossy().to_string();
        // ロックを設定する（front matter に `locked: true` を書く）。
        let r = call("lock", &serde_json::json!({ "path": path })).unwrap();
        assert_eq!(r["locked"], true);
        assert_eq!(call("locked", &serde_json::json!({ "path": path })).unwrap()["why"], "note");

        let write = |extra: serde_json::Value| {
            let mut p = serde_json::json!({ "path": path, "text": "書き換えた\n", "force": true });
            for (k, v) in extra.as_object().unwrap() { p[k] = v.clone(); }
            call("write", &p)
        };
        assert!(write(serde_json::json!({})).is_err(), "錠なのに書けた");
        assert!(call("delete", &serde_json::json!({ "path": path })).is_err(), "錠なのに消せた");
        assert!(std::fs::read_to_string(&a).unwrap().contains("本文です。"), "中身が変わった");

        // **今だけ編集する**（`unlock`）場合も、ロックは外れたままにならない。
        assert!(write(serde_json::json!({ "unlock": true })).is_ok());
        assert_eq!(call("locked", &serde_json::json!({ "path": path })).unwrap()["locked"], true,
            "一度書いたら錠が外れてしまった");

        // **ロックを解除する。**
        call("lock", &serde_json::json!({ "path": path, "on": false })).unwrap();
        assert_eq!(call("locked", &serde_json::json!({ "path": path })).unwrap()["locked"], false);
        assert!(write(serde_json::json!({})).is_ok());
    }

    #[test]
    fn 錠のかかったフォルダには入れられない() {
        let d = note_dir();
        let dir = d.path().to_string_lossy().to_string();
        call("lock", &serde_json::json!({ "path": dir })).unwrap();
        assert!(call("new", &serde_json::json!({ "dir": dir, "title": "新しい" })).is_err());
        assert!(call("copy", &serde_json::json!({
            "path": d.path().join("a.md").to_string_lossy(), "dir": dir,
        })).is_err());
        // フォルダの中のノートもロックされる（上位のフォルダを確認するため）。
        let a = d.path().join("a.md").to_string_lossy().to_string();
        assert_eq!(call("locked", &serde_json::json!({ "path": a })).unwrap()["why"], "folder");
        assert!(call("write", &serde_json::json!({ "path": a, "text": "x", "force": true })).is_err());
        // ロックを解除すると、再び作成できる。
        call("lock", &serde_json::json!({ "path": dir, "on": false })).unwrap();
        assert!(call("new", &serde_json::json!({ "dir": dir, "title": "新しい" })).is_ok());
    }

    #[test]
    fn ノートは描画単位になって渡る() {
        let r = call("blocks", &serde_json::json!({
            "text": "---\ntitle: x\n---\n# 題\n本文。\n![](a.jpg)\n",
        })).unwrap();
        let b = r["blocks"].as_array().unwrap();
        assert_eq!(b[0]["kind"], "heading");
        assert_eq!(b[0]["level"], 1);
        assert_eq!(b[1]["text"], "本文。");
        assert_eq!(b[2]["kind"], "image");
        assert_eq!(b[2]["link"], "a.jpg");
        assert_eq!(b.len(), 3, "front matter はブロックに含めない");
    }

    #[test]
    fn 書く道具は_押し直すと外れる() {
        let m = |kind: &str, with: &str, text: &str| -> String {
            call("mark", &serde_json::json!({ "kind": kind, "with": with, "text": text }))
                .unwrap()["text"].as_str().unwrap().to_string()
        };
        // 記号で囲む・外す
        assert_eq!(m("wrap", "**", "太字"), "**太字**");
        assert_eq!(m("wrap", "**", "**太字**"), "太字");
        // 選択が無い場合は記号だけを入れる。記号のあいだにカーソルを置いて入力できるようにするため。
        assert_eq!(m("wrap", "`", ""), "``");

        // 行頭の記号。**すべての行に付いている場合は外す。**
        assert_eq!(m("line", "- ", "あ\nい"), "- あ\n- い");
        assert_eq!(m("line", "- ", "- あ\n- い"), "あ\nい");
        // 1 行でも付いていない行がある場合は、すべての行に付けてそろえる。
        assert_eq!(m("line", "- ", "- あ\nい"), "- あ\n- い");
        // 別の記号は付け替える。`> - もの` は、たいてい利用者が意図した結果ではないため。
        assert_eq!(m("line", "> ", "- あ"), "> あ");
        // チェックボックスは `[x]` の状態でも「付いている」と判定する。外すのはチェックボックスだけで、
        // 項目は残す（表示画面と同じ・依頼 774）。
        assert_eq!(m("line", "- [ ] ", "- [x] 済み"), "- 済み");
        // 番号は振り直す。
        assert_eq!(m("line", "1. ", "あ\nい\nう"), "1. あ\n2. い\n3. う");
        // 空行は数に入れない。
        assert_eq!(m("line", "- ", "- あ\n\n- い"), "あ\n\nい");

        // 見出しは押下するたびに 1 段深くなり、4 回目で見出しでなくなる。
        assert_eq!(m("heading", "", "題"), "# 題");
        assert_eq!(m("heading", "", "# 題"), "## 題");
        assert_eq!(m("heading", "", "## 題"), "### 題");
        assert_eq!(m("heading", "", "### 題"), "題");

        assert!(call("mark", &serde_json::json!({ "kind": "なにか", "text": "あ" })).is_err());
    }

    #[test]
    fn デスクトップ版に渡す読める形は_前書きを出さず_危ないものを文字にする() {
        let r = call("html", &serde_json::json!({
            "text": "---\ntitle: x\ntags: [仕事]\n---\n# 題\n- [ ] やること\n",
        })).unwrap();
        let h = r["html"].as_str().unwrap();
        assert!(h.contains("<h1"), "見出しが組まれていない: {h}");
        assert!(!h.contains("title: x"), "前書きが漏れている: {h}");
        // チェックボックスは行番号を付けて渡す。何番目のチェックボックスかで数えると、
        // front matter のあるノートで位置がずれるため。
        assert!(h.contains("data-line="), "チェックに行番号が無い: {h}");

        // エスケープは `markdown::to_html` の中で行う。**`html` の操作でもエスケープされること**を
        // 確認する。確認しないと、操作を追加した際に、エスケープを通らない経路ができるため。
        let bad = call("html", &serde_json::json!({
            "text": "<script>alert(1)</script>\n\n[押す](javascript:alert(1))\n",
        })).unwrap();
        let h = bad["html"].as_str().unwrap();
        assert!(!h.contains("<script"), "script が生きている: {h}");
        assert!(!h.contains("javascript:"), "javascript: が生きている: {h}");
    }

    #[test]
    fn 憶えている文は_たいてい抜粋より下にある() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(
            d.path().join("long.md"),
            // その語は、抜粋を切る位置より後ろにある。この操作は、そのような語を検索するためにある。
            format!("---\ntitle: 長いノート\n---\n{}\n合言葉はここ。\n", "埋草。".repeat(80)),
        )
        .unwrap();
        std::fs::write(d.path().join("other.txt"), "合言葉はここ。\n").unwrap();

        let r = call("find", &serde_json::json!({
            "path": d.path().to_str().unwrap(), "needle": "合言葉",
        })).unwrap();
        let hits = r["hits"].as_array().unwrap();
        assert_eq!(hits.len(), 1, "the .txt is not a note: {hits:?}");
        assert!(hits[0]["path"].as_str().unwrap().ends_with("long.md"));
        assert_eq!(hits[0]["text"], "合言葉はここ。");

        // 検索語が無い場合は、すべてのノートではなく、何も返さない。
        let r = call("find", &serde_json::json!({
            "path": d.path().to_str().unwrap(), "needle": "  ",
        })).unwrap();
        assert!(r["hits"].as_array().unwrap().is_empty());
    }

    #[test]
    fn 空のノートブックもノートブック() {
        let d = note_dir();
        let made = call("mkbook", &serde_json::json!({
            "dir": d.path().join("仕事").to_str().unwrap(),
        })).unwrap();
        assert!(made["path"].as_str().unwrap().ends_with("仕事"));

        let r = call("notes", &serde_json::json!({ "path": d.path().to_str().unwrap() })).unwrap();
        let books: Vec<String> = r["books"].as_array().unwrap()
            .iter().map(|b| b.as_str().unwrap().to_string()).collect();
        // 中身がまだ無くても、フォルダは一覧に表示される必要がある。そうでないと、利用者は
        // フォルダが作成されたのか作成されなかったのかを区別できないため。
        assert!(books.contains(&"仕事".to_string()), "{books:?}");
        // `attachments` は画像の保存場所であり、ノートブックではない。
        let note = d.path().join("a.md");
        crate::note::attach(&note, &[1], "png").unwrap();
        let r = call("notes", &serde_json::json!({ "path": d.path().to_str().unwrap() })).unwrap();
        let books: Vec<String> = r["books"].as_array().unwrap()
            .iter().map(|b| b.as_str().unwrap().to_string()).collect();
        assert!(!books.iter().any(|b| b.contains("attachments")), "{books:?}");

        // 既にあるフォルダを作成しようとした場合は、エラーにする。通知せずに何もしないと、
        // 利用者には作成に成功したように見えるため。
        assert!(call("mkbook", &serde_json::json!({
            "dir": d.path().join("仕事").to_str().unwrap(),
        })).is_err());
    }

    #[test]
    fn バックアップは_ほかのアプリに渡せるファイルになる() {
        let d = note_dir();
        std::fs::create_dir_all(d.path().join("仕事")).unwrap();
        std::fs::write(
            d.path().join("仕事/x.md"),
            "---\ntitle: x\ntags: [家]\n---\n本文\n",
        )
        .unwrap();
        let out = tempfile::tempdir().unwrap();
        let root = d.path().to_str().unwrap();

        for (scope, what) in [("all", ""), ("book", "仕事"), ("tag", "家")] {
            let r = call("backup", &serde_json::json!({
                "path": root, "scope": scope, "what": what,
                "into": out.path().to_str().unwrap(),
            })).unwrap();
            let at = std::path::PathBuf::from(r["path"].as_str().unwrap());
            assert!(at.is_file(), "{scope}: {at:?}");
            // 名前に中身と日付を入れる。`backup.zip` という名前ばかりだと、
            // どれがどのバックアップかを区別できないため。
            assert!(at.to_string_lossy().contains(&crate::note::today()), "{at:?}");
            assert!(std::fs::metadata(&at).unwrap().len() > 0, "{scope} は空でした");
        }

        // どのノートにも付いていないタグはエラーにする。バックアップに見えるのに、
        // 必要になった日に開くと空の zip は作成しないため。
        assert!(call("backup", &serde_json::json!({
            "path": root, "scope": "tag", "what": "ない",
            "into": out.path().to_str().unwrap(),
        })).is_err());
    }

    #[test]
    fn 繰り返しは一度だけ実行され_記録される() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path().join("ごみ.md");
        std::fs::write(&t, "---\ntitle: ごみ\nrepeat: weekly wed 09:00\nlast: 2026-08-30\n---\n本文\n").unwrap();
        let path = t.to_str().unwrap();

        let r = call("remind", &serde_json::json!({ "path": path })).unwrap();
        assert_eq!(r["every"]["kind"], "weekly");
        assert_eq!(r["every"]["hour"], 9);
        assert_eq!(r["last"], "2026-08-30");

        let made = call("carryout", &serde_json::json!({ "path": path, "on": "2026-09-02" })).unwrap();
        assert!(made["path"].as_str().unwrap().ends_with("ごみ 2026-09-02.md"));
        // 実行した日を記録する。記録しないと、次の日にもう一度実行されるため。
        let after = call("remind", &serde_json::json!({ "path": path })).unwrap();
        assert_eq!(after["last"], "2026-09-02");
    }

    #[test]
    fn 写真はノートの隣に書かれ_リンクがそれを指す() {
        let d = note_dir();
        let note = d.path().join("a.md").to_str().unwrap().to_string();
        // "aGk=" は "hi" である。パディングも data: の前置きも、正しく読める必要がある。
        // 2 つの呼び出し側が、実際にその形で送るため。
        let r = call("image", &serde_json::json!({
            "note": note, "b64": "data:image/png;base64,aGk=", "ext": "png",
        })).unwrap();
        let link = r["link"].as_str().unwrap();
        assert_eq!(r["bytes"], 2);
        assert_eq!(std::fs::read(d.path().join(link)).unwrap(), b"hi");
        // 添付する中身が無い場合は、ノートのリンクが参照する空のファイルを、
        // 通知せずに作成しない。
        assert!(call("image", &serde_json::json!({ "note": note, "b64": "" })).is_err());
    }

    #[test]
    fn 削除はノートを消し_無ければ無いと言う() {
        let d = note_dir();
        let note = d.path().join("a.md").to_str().unwrap().to_string();
        assert_eq!(call("delete", &serde_json::json!({ "path": note })).unwrap()["ok"], true);
        assert!(!d.path().join("a.md").exists());
        // 2 回目はエラーにし、通知せずに成功を返さない。呼び出し側は、存在しない
        // ファイルの削除を求めているため。
        assert!(call("delete", &serde_json::json!({ "path": note })).is_err());
    }

    #[test]
    fn 照合対象は_iphone_に渡す_向こうで導出させない() {
        let d = note_dir();
        let r = call("notes", &serde_json::json!({ "path": d.path().to_str().unwrap() })).unwrap();
        let notes = r["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 1, "Markdown のファイルだけがノートである");
        assert_eq!(notes[0]["title"], "段取り");
        // デスクトップ版が絞り込みに使う文字列と同じものを返すため、`#仕事` で両方の版で同じノートに
        // 絞り込める。iPhone 版で作成させると、端末によって結果が異なるようになるため。
        let search = notes[0]["search"].as_str().unwrap();
        assert!(search.contains("#仕事"), "{search}");
        assert!(search.contains("段取り"), "{search}");
    }

    #[test]
    fn 読んで書き戻したノートは同じファイル() {
        let d = note_dir();
        let path = d.path().join("a.md").to_str().unwrap().to_string();
        let before = std::fs::read(d.path().join("a.md")).unwrap();

        let r = call("read", &serde_json::json!({ "path": path })).unwrap();
        let text = r["text"].as_str().unwrap().to_string();
        let stamp = r["stamp"].clone();

        let w = call(
            "write",
            &serde_json::json!({ "path": path, "text": text, "stamp": stamp }),
        )
        .unwrap();
        assert_eq!(w["ok"], true, "{w}");
        assert_eq!(
            std::fs::read(d.path().join("a.md")).unwrap(),
            before,
            "a round trip that changes the bytes would show the Mac a diff on \
             every line of a file the phone did not edit"
        );
    }

    #[test]
    fn 他人の書き込みへの上書きは_実行せず拒否する() {
        let d = note_dir();
        let path = d.path().join("a.md").to_str().unwrap().to_string();
        let r = call("read", &serde_json::json!({ "path": path })).unwrap();
        let stamp = r["stamp"].clone();

        // もう一方の端末が書き込んだものとする。内容を長くしてあるため、ファイルシステムの
        // タイムスタンプの精度が粗い環境でも、スタンプが変わる。
        std::fs::write(d.path().join("a.md"), "むこうで書き足した行\nもう一行\nさらに\n").unwrap();

        let w = call(
            "write",
            &serde_json::json!({ "path": path, "text": "こちらの版", "stamp": stamp }),
        )
        .unwrap();
        assert_eq!(w["conflict"], true, "{w}");
        assert!(
            std::fs::read_to_string(d.path().join("a.md")).unwrap().contains("むこうで"),
            "相手の端末が書いた内容が残っている"
        );

        // `force` は、利用者が競合を確認したうえで、それでも保存する場合に使う。
        let w = call(
            "write",
            &serde_json::json!({ "path": path, "text": "こちらの版", "stamp": stamp, "force": true }),
        )
        .unwrap();
        assert_eq!(w["ok"], true, "{w}");
    }

    #[test]
    fn 新しいノートは指定された場所にできる() {
        let d = tempfile::tempdir().unwrap();
        let sub = d.path().join("まだ無い");
        let r = call(
            "new",
            &serde_json::json!({ "dir": sub.to_str().unwrap(), "title": "段取り" }),
        )
        .unwrap();
        assert_eq!(r["name"], "段取り.md");
        assert!(sub.join("段取り.md").is_file(), "まだ無いフォルダも作成する");
        // 同じ日に 2 回作っても、1 つ目を上書きしない。
        let r2 = call(
            "new",
            &serde_json::json!({ "dir": sub.to_str().unwrap(), "title": "段取り" }),
        )
        .unwrap();
        assert_eq!(r2["name"], "段取り-2.md");
    }

    #[test]
    fn 色付きの語は_描く側が使える形に分かれて返る() {
        let text = "ふつうと<span style=\"color:#0E93A8\">シアン</span>。\n";
        let bs = call("blocks", &serde_json::json!({ "text": text })).unwrap();
        let runs = bs["blocks"][0]["runs"].as_array().unwrap();
        assert_eq!(runs.len(), 3);
        assert_eq!(runs[0]["color"], serde_json::Value::Null);
        assert_eq!(runs[1]["text"], "シアン");
        assert_eq!(runs[1]["color"], "#0e93a8");

        // 書き込む処理も、同じ 1 か所を使う。
        let out = call("paint", &serde_json::json!({ "text": "ここ", "color": "#d9822b" })).unwrap();
        assert_eq!(out["text"], "<span style=\"color:#d9822b\">ここ</span>");
    }

    #[test]
    fn 予定表の一覧は_出どころを括弧に入れて返す() {
        // **操作が `callist` に接続されていることを確認する。** 名前を組み立てる判断の
        // 試験は `callist` にある。ここで確認するのは、デスクトップ版と iPhone 版が
        // 呼ぶ操作の名前で、同じ結果が返ることだけである。
        let got = call(
            "callist",
            &serde_json::json!({
                "rows": [
                    { "title": "ファミリー", "source": "iCloud", "writable": true },
                    { "title": "日本の祝日", "source": "その他", "writable": false },
                ],
                "group": "ファミリー",
            }),
        )
        .unwrap();
        let rows = got["rows"].as_array().unwrap();
        assert_eq!(rows[0]["name"], "ファミリー（iCloud・グループの予定表）");
        assert_eq!(rows[0]["key"], "here:ファミリー");
        assert_eq!(rows[0]["group"], true);
        assert_eq!(rows[1]["name"], "日本の祝日（その他・参照のみ）");
        assert_eq!(rows[1]["writable"], false);

        // **書き込めるかどうかの指定が無い場合は、書き込めないものとして扱う。**
        // 予定を追加できない予定表を、グループとして選択させないため。
        let shy = call(
            "callist",
            &serde_json::json!({ "rows": [{ "title": "あ", "source": "iCloud" }] }),
        )
        .unwrap();
        assert_eq!(shy["rows"][0]["writable"], false);
    }

    /// 依頼 718。iPhone 版と Mac の道具が呼ぶ操作を確認する。
    #[test]
    fn アラームの言葉を分に直す操作は_知らない言葉に何も返さない() {
        let got = |w: &str| call("alarmmin", &serde_json::json!({ "word": w })).unwrap()["min"].clone();
        assert_eq!(got("10分前"), 10);
        assert_eq!(got("1時間前"), 60);
        assert_eq!(got("前日"), 24 * 60);
        assert!(got("15分前").is_null(), "知らない言葉の場合は通知しない");
    }

    /// 依頼 753。選択肢の一覧と、登録してよいかの判定は、core の 1 か所で行う。
    #[test]
    fn アラームの選択肢と登録の判定は_core_から返る() {
        let words = call("alarmwords", &serde_json::json!({})).unwrap()["words"].clone();
        assert_eq!(words, serde_json::json!(["5分前", "10分前", "30分前", "1時間前", "前日"]));
        let why = |v: serde_json::Value| call("evcheck", &v).unwrap()["why"].clone();
        assert!(why(serde_json::json!({ "title": "夜勤", "allDay": false, "start": "22:00",
            "till": "02:00", "day": "2026-11-28", "lastDay": "2026-11-29" })).is_null());
        assert_eq!(why(serde_json::json!({ "title": "旅行", "allDay": true, "start": "",
            "till": "", "day": "2026-11-28", "lastDay": "2026-11-27" })),
            "「いつまで」は開始の日より後にしてください");
    }

    #[test]
    fn 端末の予定を日ごとに並べる操作は_何番目の予定をどの日に何時で返す() {
        let out = call("calspread", &serde_json::json!({
            "from": "2026-11-01", "to": "2026-11-30",
            "events": [
                { "start": "2026-11-28", "at": "09:00", "end": "2026-11-30", "endAt": "10:00", "allDay": false },
                { "start": "2026-11-03", "allDay": true },
            ],
        })).unwrap();
        let got: Vec<String> = out["slots"].as_array().unwrap().iter().map(|s| format!("{} {} {}",
            s["i"], s["day"].as_str().unwrap(), s["at"].as_str().unwrap_or("-"))).collect();
        assert_eq!(got, ["0 2026-11-28 09:00", "0 2026-11-29 -", "0 2026-11-30 10:00", "1 2026-11-03 -"]);
        // 日をまたぐ予定の始まりの日は、その日の終わりまで描く（依頼 807・C-024）。ほかの日は描く長さを持たない。
        let ends: Vec<String> = out["slots"].as_array().unwrap().iter()
            .map(|s| s["to"].as_str().unwrap_or("-").to_string()).collect();
        assert_eq!(ends, ["24:00", "-", "-", "-"]);
        let one = call("calspread", &serde_json::json!({
            "from": "2026-11-01", "to": "2026-11-30",
            "events": [{ "start": "2026-11-05", "at": "09:00", "end": "2026-11-05", "endAt": "10:30" }],
        })).unwrap();
        assert_eq!(one["slots"][0]["to"], "10:30");
        assert!(call("calspread", &serde_json::json!({ "from": "x", "to": "2026-11-30" })).is_err());
    }

    #[test]
    fn 予定を何で塗るかを_名前と色で返す() {
        // **操作が `caltint` に接続されていることを確認する。** 色を決める順序の試験は
        // `caltint` にある。
        let got = call(
            "caltint",
            &serde_json::json!({ "shelf": "#1fa3a3", "here": true }),
        )
        .unwrap();
        assert_eq!(got["from"], "shelf");
        assert_eq!(got["hex"], "#1fa3a3");

        // 予定に書いてあった色は、名前で渡すと色の値で返る。
        let mine = call(
            "caltint",
            &serde_json::json!({ "color": "カーマイン", "shelf": "#1fa3a3", "here": true }),
        )
        .unwrap();
        assert_eq!(mine["from"], "event");
        assert_eq!(mine["hex"], "#c0392b");

        // **色の値を決めないものは、色の値を返さない。** 青と琥珀の濃さは画面の側が決めるため。
        let plan = call("caltint", &serde_json::json!({ "plan": true })).unwrap();
        assert_eq!(plan["from"], "plan");
        assert_eq!(plan["hex"], "");

    }

    #[test]
    fn 予定のタグ行は_書いて読み戻せる() {
        // **操作が `caltag` に接続されていることを確認する。** 判断の試験は
        // `caltag` にある。ここで確認するのは、デスクトップ版と iPhone 版が呼ぶ操作の名前で、
        // 同じ結果が返ることだけである。
        let memo = "保険証を忘れずに。\n\n#太郎 #次郎";
        let got = call("caltag", &serde_json::json!({ "notes": memo })).unwrap();
        assert_eq!(got["tags"][0], "太郎");
        assert_eq!(got["tags"][1], "次郎");
        assert_eq!(got["body"], "保険証を忘れずに。");

        let out = call(
            "caltagset",
            &serde_json::json!({ "notes": memo, "tags": ["花子"] }),
        )
        .unwrap();
        assert_eq!(out["notes"], "保険証を忘れずに。\n\n#花子");

        // 空のタグで呼ぶと、タグの行ごと削除される（利用者の文章はそのまま残る）。
        let none = call(
            "caltagset",
            &serde_json::json!({ "notes": memo, "tags": [] }),
        )
        .unwrap();
        assert_eq!(none["notes"], "保険証を忘れずに。");

        // メモが無い予定でも、エラーにならない。
        let empty = call("caltag", &serde_json::json!({})).unwrap();
        assert!(empty["tags"].as_array().unwrap().is_empty());

        // **まとめて問い合わせられる**（依頼 539）。月の表のすべての予定を 1 回で問い合わせる。
        let many = call(
            "caltag",
            &serde_json::json!({ "notes": [memo, "本文だけ", "", "#花子"] }),
        )
        .unwrap();
        let each = many["each"].as_array().unwrap();
        assert_eq!(each.len(), 4);
        assert_eq!(each[0]["tags"][0], "太郎");
        assert!(each[1]["tags"].as_array().unwrap().is_empty());
        assert_eq!(each[1]["body"], "本文だけ");
        assert!(each[2]["tags"].as_array().unwrap().is_empty());
        assert_eq!(each[3]["tags"][0], "花子");
    }

    #[test]
    fn お気に入りは二つ目の居場所であって_移動ではない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::create_dir_all(root.join("仕事")).unwrap();
        let note = root.join("仕事").join("週報.md");
        std::fs::write(&note, "---\ntitle: 週報\n---\n本文。\n").unwrap();

        // お気に入りに入れても、ノートは「仕事」フォルダから移動しない。
        let text = std::fs::read_to_string(&note).unwrap();
        let out = call("star", &serde_json::json!({ "text": text, "shelf": "買い物/週次" })).unwrap();
        std::fs::write(&note, out["text"].as_str().unwrap()).unwrap();

        let all = call("notes", &serde_json::json!({ "path": root.display().to_string() })).unwrap();
        let n = &all["notes"].as_array().unwrap()[0];
        assert_eq!(n["book"], "仕事", "実体のフォルダは変わらない");
        assert_eq!(n["star"], "買い物/週次");
        // 途中の階層のフォルダも、存在するものとして返る。
        let stars: Vec<String> = all["stars"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_string())
            .collect();
        assert_eq!(stars, vec!["買い物".to_string(), "買い物/週次".to_string()]);

        // 空のフォルダは、設定ファイルに記録されている。
        call("shelf", &serde_json::json!({ "path": root.display().to_string(), "name": "あとで" })).unwrap();
        let all = call("notes", &serde_json::json!({ "path": root.display().to_string() })).unwrap();
        assert!(all["stars"].as_array().unwrap().iter().any(|v| v == "あとで"));

        // お気に入りから外すと、古い `pinned` も一緒に削除される。
        let text = std::fs::read_to_string(&note).unwrap();
        let text = text.replace("---\ntitle:", "---\npinned: true\ntitle:");
        let out = call("star", &serde_json::json!({ "text": text })).unwrap();
        let text = out["text"].as_str().unwrap();
        assert!(!text.contains("pinned"), "{text}");
        assert!(!text.contains("star"), "{text}");
    }

    #[test]
    fn 全体の移動はコピーが先で_上書きはしない() {
        let d = tempfile::tempdir().unwrap();
        let from = d.path().join("いま");
        let to = d.path().join("あたらしい");
        std::fs::create_dir_all(from.join("仕事")).unwrap();
        std::fs::create_dir_all(from.join("attachments")).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        std::fs::write(from.join("a.md"), "---\ntitle: a\n---\n本文\n").unwrap();
        std::fs::write(from.join("仕事").join("b.md"), "---\ntitle: b\n---\n本文\n").unwrap();
        // 画像も一緒に移動する。画像を残すと、画像のあるノートのすべての画像が表示されなくなるため。
        std::fs::write(from.join("attachments").join("p.png"), [0u8; 4]).unwrap();

        let out = call("migrate", &serde_json::json!({
            "from": from.display().to_string(), "to": to.display().to_string(),
        })).unwrap();
        assert_eq!(out["moved"], 3);
        assert!(to.join("仕事").join("b.md").is_file());
        assert!(to.join("attachments").join("p.png").is_file());
        assert!(!from.join("a.md").exists());

        // 移動先に同じ名前のファイルがある場合は、**何も移動しない**。
        let again = d.path().join("もどす");
        std::fs::create_dir_all(&again).unwrap();
        std::fs::write(again.join("a.md"), "べつの中身\n").unwrap();
        std::fs::write(to.join("a.md"), "こちら\n").unwrap();
        assert!(call("migrate", &serde_json::json!({
            "from": to.display().to_string(), "to": again.display().to_string(),
        })).is_err());
        assert_eq!(std::fs::read_to_string(again.join("a.md")).unwrap(), "べつの中身\n");
    }

    #[test]
    fn バックアップの書き戻しは_そこにあるものを踏まない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("ノート");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("a.md"), "---\ntitle: a\n---\nむかしの\n").unwrap();
        let out = call("backup", &serde_json::json!({
            "path": root.display().to_string(), "scope": "all", "what": "",
            "into": d.path().display().to_string(),
        })).unwrap();
        let zip = out["path"].as_str().unwrap().to_string();

        // 現在のノートを書き換えてから戻す。戻す処理が、書き換えたノートを上書きしないことを確認する。
        std::fs::write(root.join("a.md"), "きょうの\n").unwrap();
        let back = call("restore", &serde_json::json!({
            "zip": zip, "to": root.display().to_string(),
        })).unwrap();
        assert_eq!(back["kept"].as_u64().unwrap_or(0), 1, "{back}");
        assert_eq!(std::fs::read_to_string(root.join("a.md")).unwrap(), "きょうの\n");
    }

    /// 4 つの範囲（`all`・`book`・`tag`・`note`）が、**それぞれ異なるものを含む**かを確認する。
    #[test]
    fn 範囲の四つは_それぞれ違うものを包む() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("ノート");
        std::fs::create_dir_all(root.join("仕事")).unwrap();
        std::fs::create_dir_all(root.join("日記")).unwrap();
        std::fs::write(root.join("上.md"), "---\ntags: [雑]\n---\n根っこ\n").unwrap();
        std::fs::write(root.join("仕事/週報.md"), "---\ntags: [仕事]\n---\n今週\n").unwrap();
        std::fs::write(root.join("仕事/議事.md"), "---\ntags: [仕事, 雑]\n---\n打合せ\n").unwrap();
        std::fs::write(root.join("日記/9月.md"), "---\ntags: [日記]\n---\n晴れ\n").unwrap();

        let take = |scope: &str, what: &str| -> (String, u64) {
            let out = call("backup", &serde_json::json!({
                "path": root.display().to_string(), "scope": scope, "what": what,
                "into": d.path().display().to_string(),
            })).unwrap();
            (out["path"].as_str().unwrap().to_string(), out["files"].as_u64().unwrap())
        };

        let (all, n) = take("all", "");
        assert_eq!(n, 4, "すべて: {all}");
        // 名前は、何が入っているかを表す。`backup.zip` という名前ばかりだと、
        // どれがどのバックアップかを区別できないため。
        assert!(all.contains("amber-"), "全体の zip の名前: {all}");

        let (book, n) = take("book", "仕事");
        assert_eq!(n, 2, "フォルダ: {book}");
        assert!(book.contains("仕事-"), "{book}");

        // タグは**フォルダをまたいで集める。** 「雑」のタグは、最上位のノートと「仕事」のノートの両方にある。
        let (tag, n) = take("tag", "雑");
        assert_eq!(n, 2, "タグ: {tag}");
        assert!(tag.contains("tag-雑"), "{tag}");

        let (note, n) = take("note", &root.join("日記/9月.md").display().to_string());
        assert_eq!(n, 1, "ノート一つ: {note}");
        assert!(note.contains("9月-"), "{note}");

        // 一致するノートが無い場合は、空の zip を作らずにエラーにする。中身の無い zip は
        // 作成に成功したように見えるが、戻しても何も戻らないため。
        assert!(call("backup", &serde_json::json!({
            "path": root.display().to_string(), "scope": "tag", "what": "存在しない",
            "into": d.path().display().to_string(),
        })).is_err());
        assert!(call("backup", &serde_json::json!({
            "path": root.display().to_string(), "scope": "book", "what": "無いフォルダ",
            "into": d.path().display().to_string(),
        })).is_err());
    }

    /// **別のノートが入っている場所へ戻した場合の動作を確認する。**
    ///
    /// 戻す目的は「削除されたものを取り戻す」ことであり、現在書いているものを削除してよいという
    /// 意味ではない。次の 3 つを確認する。zip に無いノートは残る。同じ名前のファイルは現在のものを残す。
    /// フォルダの構造が異なっても戻せる。
    #[test]
    fn 戻すとき_いまあるものを消さない() {
        let d = tempfile::tempdir().unwrap();
        let from = d.path().join("むかし");
        std::fs::create_dir_all(from.join("仕事")).unwrap();
        std::fs::write(from.join("a.md"), "むかしの a\n").unwrap();
        std::fs::write(from.join("仕事/b.md"), "むかしの b\n").unwrap();
        let zip = call("backup", &serde_json::json!({
            "path": from.display().to_string(), "scope": "all", "what": "",
            "into": d.path().display().to_string(),
        })).unwrap()["path"].as_str().unwrap().to_string();

        // 戻す先は**別の保存ディレクトリ**であり、中身もフォルダの構造も異なる。
        let to = d.path().join("いま");
        std::fs::create_dir_all(to.join("日記")).unwrap();
        std::fs::write(to.join("a.md"), "いまの a\n").unwrap();          // 同じ名前
        std::fs::write(to.join("知らない.md"), "触るな\n").unwrap();     // 向こうに無い
        std::fs::create_dir_all(to.join("仕事")).unwrap();
        std::fs::write(to.join("仕事/c.md"), "いまの c\n").unwrap();     // 同じフォルダの別のファイル
        std::fs::write(to.join("日記/9月.md"), "晴れ\n").unwrap();       // 向こうに無い棚

        let back = call("restore", &serde_json::json!({
            "zip": zip, "to": to.display().to_string(),
        })).unwrap();
        assert_eq!(back["put"].as_u64().unwrap(), 1, "入ったのは b だけ: {back}");
        assert_eq!(back["kept"].as_u64().unwrap(), 1, "避けたのは a だけ: {back}");

        // 同じ名前のファイルは、**現在のものを残す**。
        assert_eq!(std::fs::read_to_string(to.join("a.md")).unwrap(), "いまの a\n");
        // zip に無かったファイルは、そのまま残る。
        assert_eq!(std::fs::read_to_string(to.join("知らない.md")).unwrap(), "触るな\n");
        assert_eq!(std::fs::read_to_string(to.join("日記/9月.md")).unwrap(), "晴れ\n");
        // 同じフォルダの別のファイルも、そのまま残る。
        assert_eq!(std::fs::read_to_string(to.join("仕事/c.md")).unwrap(), "いまの c\n");
        // zip にしか無かったファイルは、フォルダの構造ごと戻る。
        assert_eq!(std::fs::read_to_string(to.join("仕事/b.md")).unwrap(), "むかしの b\n");
    }

    /// ファイル 1 つだけの zip も、フォルダだけの zip も、同じ場所へ戻せるかを確認する。
    ///
    /// 全体の zip は `ノート/…` という 1 つのフォルダの下にあるため、先頭のフォルダを外して戻す。
    /// **ファイル 1 つだけの zip には共通の親フォルダが無い。** 同じ方法で先頭を外すと、
    /// ファイル名そのものが外れて、何も戻らないため。
    #[test]
    fn ファイル一つだけの_zip_も戻せる() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("ノート");
        std::fs::create_dir_all(root.join("仕事")).unwrap();
        std::fs::write(root.join("仕事/週報.md"), "今週の\n").unwrap();

        let one = call("backup", &serde_json::json!({
            "path": root.display().to_string(), "scope": "note",
            "what": root.join("仕事/週報.md").display().to_string(),
            "into": d.path().display().to_string(),
        })).unwrap()["path"].as_str().unwrap().to_string();

        let to = d.path().join("さら");
        let back = call("restore", &serde_json::json!({
            "zip": one, "to": to.display().to_string(),
        })).unwrap();
        assert_eq!(back["put"].as_u64().unwrap(), 1, "{back}");
        assert_eq!(std::fs::read_to_string(to.join("週報.md")).unwrap(), "今週の\n");

        // **フォルダの zip は、そのフォルダごと戻る。** 中身だけが保存ディレクトリの最上位に
        // 展開されると、戻したのに元の場所に戻っていないことになるため。
        let book = call("backup", &serde_json::json!({
            "path": root.display().to_string(), "scope": "book", "what": "仕事",
            "into": d.path().display().to_string(),
        })).unwrap()["path"].as_str().unwrap().to_string();
        let to2 = d.path().join("さら2");
        call("restore", &serde_json::json!({
            "zip": book, "to": to2.display().to_string(),
        })).unwrap();
        assert_eq!(std::fs::read_to_string(to2.join("仕事/週報.md")).unwrap(), "今週の\n");

        // ラベルのファイル自体は、ノートのフォルダに展開しない。
        assert!(!to2.join(crate::zipbox::LABEL).exists());
    }

    /// 履歴の 1 世代が「書いていた 1 区切り」になるかを確認する。
    ///
    /// **保存のたびに履歴を残すと、しばらく書くだけで数十世代になる。** 50 世代が 1 回の
    /// 執筆で埋まり、「昨日の版」を探したときには既に削除されているため。
    #[test]
    fn 続けて打っているあいだは_一世代のまま() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().to_path_buf();
        let note = root.join("a.md");
        std::fs::write(&note, "一\n").unwrap();

        let keep = |text: &str, gap: u64| {
            call("keep", &serde_json::json!({
                "root": root.display().to_string(), "path": note.display().to_string(),
                "text": text, "gap": gap,
            })).unwrap()["stamp"].as_str().map(str::to_string)
        };
        let count = || {
            call("history", &serde_json::json!({
                "root": root.display().to_string(), "path": note.display().to_string(),
            })).unwrap()["versions"].as_array().unwrap().len()
        };

        assert!(keep("一\n", 300).is_some(), "はじめの一つは残る");
        assert_eq!(count(), 1);
        // キー入力のたびに呼ばれても、時間の間隔が空いていなければ世代は増えない。
        for n in 2..30 {
            keep(&format!("{n}\n"), 300);
        }
        assert_eq!(count(), 1, "続けて入力しているあいだは、世代が増えない");
        // 時間の間隔が空いたことにすると、世代が 1 つ増える。
        assert!(keep("あとで\n", 0).is_some());
        assert_eq!(count(), 2);
        // **同じ中身は 2 回保存しない。** 開いて閉じただけで世代が増えると、履歴が
        // 「ノートを開いた回数」の記録になるため。
        assert!(keep("あとで\n", 0).is_none());
        assert_eq!(count(), 2);
    }

    /// 古いものは削除されるか。**「残す」を付けたものは残るか。**
    #[test]
    fn 五十を超えたら落ちる_ただしマークのあるものは残る() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().to_path_buf();
        let note = root.join("a.md");
        std::fs::write(&note, "").unwrap();
        let shelf = crate::history::shelf(&root, &note).unwrap();
        std::fs::create_dir_all(&shelf).unwrap();

        // 60 世代を、古い日付（30 日より前）で保存する。
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(40 * 86_400);
        for n in 0..60 {
            let at = shelf.join(format!("2026-01-{:02}T00-00-{:02}.md", n / 24 + 1, n % 60));
            std::fs::write(&at, format!("{n}")).unwrap();
            let f = std::fs::File::options().write(true).open(&at).unwrap();
            f.set_modified(old).unwrap();
        }
        // 1 つだけ「残す」を指定する（いちばん古いもの）。
        let oldest = "2026-01-01T00-00-00";
        std::fs::rename(shelf.join(format!("{oldest}.md")),
                        shelf.join(format!("{oldest}.keep.md"))).unwrap();

        // ここで 1 つ追加すると、古い世代の削除が実行される。
        call("keep", &serde_json::json!({
            "root": root.display().to_string(), "path": note.display().to_string(),
            "text": "あたらしい", "gap": 0,
        })).unwrap();

        let rows = call("history", &serde_json::json!({
            "root": root.display().to_string(), "path": note.display().to_string(),
        })).unwrap();
        let v = rows["versions"].as_array().unwrap();
        // 「残す」の指定が無いものは、新しい 50 件まで残る（ほかに、今追加した 1 件）。
        assert!(v.len() <= crate::history::KEEP_GENS + 2, "{} 件", v.len());
        // **「残す」が付いたものは、どれだけ古くても残る。**
        assert!(v.iter().any(|x| x["stamp"] == oldest && x["kept"] == true),
                "「残す」を付けたいちばん古いものが消えました");
    }

    /// フォルダを指定すると、その中のノートの版が**まとめて**時系列で返るかを確認する。
    #[test]
    fn フォルダに訊くと_中のノートの姿がまとめて出る() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().to_path_buf();
        std::fs::create_dir_all(root.join("仕事")).unwrap();
        for (at, text) in [("仕事/a.md", "あ"), ("仕事/b.md", "い"), ("外.md", "そと")] {
            let note = root.join(at);
            std::fs::write(&note, text).unwrap();
            call("keep", &serde_json::json!({
                "root": root.display().to_string(), "path": note.display().to_string(),
                "text": text, "gap": 0,
            })).unwrap();
        }
        let rows = call("history", &serde_json::json!({
            "root": root.display().to_string(),
            "path": root.join("仕事").display().to_string(),
        })).unwrap();
        let v = rows["versions"].as_array().unwrap();
        assert_eq!(v.len(), 2, "{v:?}");
        // どのノートの版かを返す。返さないと、まとめた一覧を利用者が読めないため。
        let notes: Vec<&str> = v.iter().map(|x| x["note"].as_str().unwrap()).collect();
        assert!(notes.contains(&"仕事/a.md"), "{notes:?}");
        assert!(notes.contains(&"仕事/b.md"), "{notes:?}");
    }

    /// 以前の版を読み出せるかを確認する。**保存ディレクトリの外のファイルを扱わないか**も確認する。
    #[test]
    fn 前の姿を読み出せる_外は触れない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().to_path_buf();
        let note = root.join("a.md");
        std::fs::write(&note, "むかし\n").unwrap();
        let stamp = call("keep", &serde_json::json!({
            "root": root.display().to_string(), "path": note.display().to_string(),
            "text": "むかし\n", "gap": 0,
        })).unwrap()["stamp"].as_str().unwrap().to_string();

        let got = call("oldtext", &serde_json::json!({
            "root": root.display().to_string(), "path": note.display().to_string(),
            "stamp": stamp,
        })).unwrap();
        assert_eq!(got["text"].as_str().unwrap(), "むかし\n");

        // 保存ディレクトリの外のノートには、履歴を作成しない。
        let outside = d.path().parent().unwrap().join("よそ.md");
        assert!(call("keep", &serde_json::json!({
            "root": root.display().to_string(), "path": outside.display().to_string(),
            "text": "よそ", "gap": 0,
        })).is_err());
    }

    #[test]
    fn 合わせ方を決めて_運び終わったぶんを憶える() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("こちらだけ.md"), "本文\n").unwrap();
        std::fs::write(d.path().join("両方.md"), "本文\n").unwrap();
        let root = d.path().to_string_lossy().to_string();

        // 1 回目は同期の記録が無いため、手元のファイルはアップロードし、同期先のファイルはダウンロードする。
        let out = call("syncplan", &serde_json::json!({
            "path": root, "who": "drive",
            "remote": [
                { "rel": "両方.md", "id": "id2", "tag": "v1" },
                { "rel": "あちらだけ.md", "id": "id3", "tag": "v1" },
            ],
        }))
        .unwrap();
        let steps = out["steps"].as_array().unwrap();
        let got: Vec<(&str, &str)> = steps
            .iter()
            .map(|s| (s["rel"].as_str().unwrap(), s["do"].as_str().unwrap()))
            .collect();
        assert_eq!(got, vec![
            ("あちらだけ.md", "down"),
            ("こちらだけ.md", "up"),
            // 以前に同期したことがなく、同じ名前のファイルが両方にある場合は、マージする。
            ("両方.md", "clash"),
        ], "{got:?}");

        // 同期が終わったことにする。
        call("synced", &serde_json::json!({
            "path": root, "who": "drive",
            "done": [{ "rel": "こちらだけ.md", "id": "id1", "tag": "v1" }],
        }))
        .unwrap();

        // 2 回目は、**記録したファイルを再び同期しない。**
        let remote = serde_json::json!([
            { "rel": "こちらだけ.md", "id": "id1", "tag": "v1" },
            { "rel": "両方.md", "id": "id2", "tag": "v1" },
        ]);
        let out = call("syncplan", &serde_json::json!({
            "path": root, "who": "drive", "remote": remote,
        }))
        .unwrap();
        let got: Vec<(&str, &str)> = out["steps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| (s["rel"].as_str().unwrap(), s["do"].as_str().unwrap()))
            .collect();
        // 記録したファイルは手順から消え、まだマージしていないファイルだけが残る。
        assert_eq!(got, vec![("両方.md", "clash")], "{got:?}");

        // 中身を変更すると、再びアップロードする。**時刻ではなく指紋で比べるため。**
        std::fs::write(d.path().join("こちらだけ.md"), "直した\n").unwrap();
        let out = call("syncplan", &serde_json::json!({
            "path": root, "who": "drive", "remote": remote,
        }))
        .unwrap();
        let up = out["steps"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["rel"] == "こちらだけ.md")
            .unwrap()
            .clone();
        assert_eq!(up["do"], "up");
        assert_eq!(up["id"], "id1", "同期先の ID を記録しているので、作り直さない");
    }

    #[test]
    fn 受け取った共有フォルダは_自分の同期に含めず_外へ移動させない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().to_string_lossy().to_string();
        std::fs::create_dir_all(d.path().join("グループ")).unwrap();
        std::fs::write(d.path().join("グループ").join("自分の.md"), "本文\n").unwrap();
        std::fs::write(d.path().join("メモ.md"), "本文\n").unwrap();

        // **自分のフォルダと同じ名前なら、「（共有）」を付けた名前にする。** 自分のノートを相手のフォルダとして扱わないため。
        let got = call("receive", &serde_json::json!({
            "path": root, "id": "F1", "name": "グループ", "by": "花子", "today": "2026-12-04",
        })).unwrap();
        assert_eq!(got["rel"], "グループ（共有）");
        // 同じ ID で呼び直しても、同じフォルダを返す（同期のたびに呼ぶため）。
        let again = call("receive", &serde_json::json!({
            "path": root, "id": "F1", "name": "グループ", "by": "花子", "today": "2026-12-05",
        })).unwrap();
        assert_eq!(again["rel"], "グループ（共有）");
        let inbox = d.path().join("グループ（共有）");
        std::fs::write(inbox.join("買い物.md"), "- 牛乳\n").unwrap();

        // 一覧では、受け取ったノートと受け取ったフォルダが分かる。
        let out = call("notes", &serde_json::json!({ "path": root })).unwrap();
        let note = out["notes"].as_array().unwrap().iter().find(|n| n["rel"] == "グループ（共有）/買い物.md").unwrap().clone();
        assert_eq!(note["received"], true);
        assert_eq!(note["shared"], true, "受け取ったノートも「共有」と表示する");
        let mine = out["notes"].as_array().unwrap().iter().find(|n| n["rel"] == "メモ.md").unwrap().clone();
        assert_eq!(mine["received"], false);
        let share = out["shares"].as_array().unwrap().iter().find(|s| s["at"] == "グループ（共有）").unwrap().clone();
        assert_eq!(share["received"], true);
        assert_eq!(share["by"], "花子");

        // **自分の同期の手順に、受け取ったフォルダのノートを含めない。** 含めると、相手のノートを自分の Drive にも置くため。
        let plan = call("syncplan", &serde_json::json!({ "path": root, "who": "drive", "remote": [
            { "rel": "グループ（共有）/古い.md", "id": "X", "tag": "t" },
        ] })).unwrap();
        let rels: Vec<String> = plan["steps"].as_array().unwrap().iter()
            .map(|s| s["rel"].as_str().unwrap().to_string()).collect();
        assert!(rels.contains(&"メモ.md".to_string()), "{rels:?}");
        assert!(rels.contains(&"グループ/自分の.md".to_string()), "{rels:?}");
        assert!(!rels.iter().any(|r| r.starts_with("グループ（共有）/")), "{rels:?}");

        // 受け取ったフォルダ自身を同期する場合は、中のノートが対象になる。
        let plan = call("syncplan", &serde_json::json!({
            "path": inbox.to_string_lossy(), "who": "drive", "remote": [],
        })).unwrap();
        assert_eq!(plan["steps"][0]["rel"], "買い物.md");
        assert_eq!(plan["steps"][0]["do"], "up");

        // **受け取ったノートは、自分のフォルダへ移動できない。** 移動すると相手から見えなくなるため。
        let err = call("move", &serde_json::json!({
            "path": inbox.join("買い物.md").to_string_lossy(), "dir": root,
        })).unwrap_err();
        assert!(err.to_string().contains("移動できません"), "{err}");
        assert!(inbox.join("買い物.md").is_file());
        // 自分のノートを受け取ったフォルダへ入れること（相手と共有すること）はできる。
        call("move", &serde_json::json!({
            "path": d.path().join("メモ.md").to_string_lossy(), "dir": inbox.to_string_lossy(),
        })).unwrap();
        assert!(inbox.join("メモ.md").is_file());
    }

    #[test]
    fn 家族と分けるフォルダを_一つ憶える() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("共有").join("買い物")).unwrap();
        std::fs::create_dir_all(d.path().join("仕事")).unwrap();
        std::fs::write(d.path().join("共有").join("リスト.md"), "- [ ] 牛乳\n").unwrap();
        std::fs::write(d.path().join("共有").join("買い物").join("週末.md"), "本文\n").unwrap();
        std::fs::write(d.path().join("仕事").join("週報.md"), "本文\n").unwrap();
        std::fs::write(d.path().join("ひとりごと.md"), "本文\n").unwrap();
        let root = serde_json::json!({ "path": d.path().to_string_lossy() });

        // 共有フォルダを設定するまでは、何も共有していない。**共有フォルダの一覧が空の場合に「すべて」と読まない。**
        let out = call("notes", &root).unwrap();
        assert!(out["shares"].as_array().unwrap().is_empty());
        assert!(out["notes"].as_array().unwrap().iter().all(|n| n["shared"] == false));

        call("share", &serde_json::json!({
            "path": d.path().to_string_lossy(), "folder": "共有",
            "by": "Taketan", "today": "2026-09-07",
        }))
        .unwrap();

        // **共有の目印はフォルダの中に置く。** 設定ではなく、フォルダ自身が目印を持つ。
        assert!(d.path().join("共有").join(crate::notebook::SHARE_MARK).is_file());
        let mark = crate::notebook::share_mark(&d.path().join("共有")).unwrap();
        assert_eq!(mark.by, "Taketan");

        let out = call("notes", &root).unwrap();
        assert_eq!(out["shares"][0]["at"], "共有");
        assert_eq!(out["shares"][0]["by"], "Taketan");
        // **タイトルではなくパスで確認する。** タイトルは本文の 1 行目から決まるため、
        // `- [ ] 牛乳` で始まるノートのタイトルは「牛乳」になる（タイトルの決まりは、この試験の対象ではない）。
        let shared: Vec<&str> = out["notes"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|n| n["shared"] == true)
            .map(|n| n["rel"].as_str().unwrap_or(""))
            .collect();
        // フォルダそのものと、その下のすべてが共有の対象になる。
        assert_eq!(shared.len(), 2, "共有/ の下は全部: {shared:?}");
        assert!(shared.contains(&"共有/リスト.md"));
        assert!(shared.contains(&"共有/買い物/週末.md"));

        // **フォルダが無い場合は作成する。** 「共有する」を押下した利用者に、その前に
        // 「フォルダを作る」を押下させないため。
        call("share", &serde_json::json!({
            "path": d.path().to_string_lossy(), "folder": "あたらしい棚",
            "by": "Taketan", "today": "2026-09-07",
        }))
        .unwrap();
        assert!(d.path().join("あたらしい棚").is_dir());

        // 共有を解除すると、何も共有していない状態に戻る。ノートは 1 つも書き換えない。
        for f in ["共有", "あたらしい棚"] {
            call("share", &serde_json::json!({
                "path": d.path().to_string_lossy(), "folder": f, "off": true,
            }))
            .unwrap();
        }
        let out = call("notes", &root).unwrap();
        assert!(out["shares"].as_array().unwrap().is_empty());
        assert!(out["notes"].as_array().unwrap().iter().all(|n| n["shared"] == false));
        assert!(d.path().join("共有").join("リスト.md").is_file(), "ノートは残る");
    }

    #[test]
    fn クラウドの置き土産を_一覧が言う() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("買い物リスト.md"), "- [ ] 牛乳\n").unwrap();
        // ダウンロードされていないファイルのプレースホルダ（隠しファイル）。
        std::fs::write(d.path().join(".週報.md.icloud"), "").unwrap();
        // クラウドの同期が作った競合のコピー。**ノートとして一覧に並ぶ。**
        std::fs::write(
            d.path().join("買い物リスト (Taketan の競合コピー 2026-09-06).md"),
            "- [ ] 牛乳\n- [ ] パン\n",
        )
        .unwrap();

        let out = call("notes", &serde_json::json!({ "path": d.path().to_string_lossy() })).unwrap();

        let waiting = out["waiting"].as_array().unwrap();
        assert_eq!(waiting.len(), 1);
        assert_eq!(waiting[0]["of"], "週報.md");

        let notes = out["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 2, "競合のコピーも一覧に表示する。除くと中身を取り戻せないため");
        let clash: Vec<&serde_json::Value> =
            notes.iter().filter(|n| !n["clash"].is_null()).collect();
        assert_eq!(clash.len(), 1);
        assert_eq!(clash[0]["clash"]["of"], "買い物リスト.md");
        assert_eq!(clash[0]["clash"]["by"], "Taketan");

        // 通常のノートには、競合の情報は付かない。
        let plain: Vec<&serde_json::Value> =
            notes.iter().filter(|n| n["clash"].is_null()).collect();
        assert_eq!(plain.len(), 1);
    }

    #[test]
    fn 置き場所は_二度目でも作れる() {
        // **この確認が、`mkbook` と別の操作にする理由である。** 1 回目に作成したフォルダが
        // 2 回目にエラーになるのは不自然なため。クラウドを選択し直した利用者は、
        // たいてい同じ場所をもう一度選択する。
        let d = tempfile::tempdir().unwrap();
        let ask = |dir: &std::path::Path| {
            call("place", &serde_json::json!({ "dir": dir.to_string_lossy() }))
        };
        let dir = d.path().join("amber");
        assert!(ask(&dir).is_ok());
        assert!(dir.is_dir());
        assert!(ask(&dir).is_ok(), "二度目で止まってはいけない");

        // 深い階層も、途中のフォルダを作成しながら作成する。
        let deep = d.path().join("Library").join("CloudStorage").join("Dropbox").join("amber");
        assert!(ask(&deep).is_ok());
        assert!(deep.is_dir());

        // 場所が空の場合は、作成せずにエラーを返す。
        assert!(call("place", &serde_json::json!({ "dir": "" })).is_err());
    }

    #[test]
    fn フォルダは改名も削除もできるが_ノートの中に限る() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("仕事")).unwrap();
        std::fs::write(root.join("仕事").join("a.md"), "---\ntitle: a\n---\n本文\n").unwrap();
        let at = root.display().to_string();

        // 名前を変更する。
        call("book", &serde_json::json!({ "path": at, "book": "仕事", "name": "しごと" })).unwrap();
        assert!(root.join("しごと").is_dir());
        assert!(!root.join("仕事").exists());

        // `..` を渡しても、保存ディレクトリの外は操作できない。
        std::fs::create_dir_all(d.path().join("よそ")).unwrap();
        assert!(call("book", &serde_json::json!({ "path": at, "book": "../よそ", "drop": true })).is_err()
            || d.path().join("よそ").is_dir());

        // 名前の `/` は全角に置き換え、階層を作らない（依頼 797）。
        call("book", &serde_json::json!({ "path": at, "book": "しごと", "name": "a/b" })).unwrap();
        assert!(root.join("a／b").is_dir());
        assert!(!root.join("a").exists());
        call("book", &serde_json::json!({ "path": at, "book": "a／b", "name": "しごと" })).unwrap();
        // 空の名前と、`.`・`..` は名前にできない。
        for name in ["  ", ".", ".."] {
            assert!(call("book", &serde_json::json!({ "path": at, "book": "しごと", "name": name })).is_err());
        }

        // **保存ディレクトリそのものは削除できない**（依頼 714）。
        // 削除の処理は `remove_dir_all` のため、空の `book` で実行するとすべてのノートが削除される。
        // `inside` の確認では防げない（root は root の下にあると判定されるため）。
        for book in ["", "  ", ".", "./", "しごと/.."] {
            assert!(
                call("book", &serde_json::json!({ "path": at, "book": book, "drop": true })).is_err(),
                "book が {book:?} でも消せてしまった"
            );
            assert!(root.join("しごと").is_dir(), "保存ディレクトリが消えた（book が {book:?}）");
        }

        // フォルダを削除する。削除の前に、一緒に削除されるノートの数を返す。
        let out = call("book", &serde_json::json!({ "path": at, "book": "しごと", "drop": true })).unwrap();
        assert_eq!(out["gone"], 1);
        assert!(!root.join("しごと").exists());
    }

    #[test]
    fn ノートは管理情報と本文に分かれる() {
        let text = "---\ntitle: x\ntags: [a]\n---\n\n本文。\n";
        let out = call("split", &serde_json::json!({ "text": text })).unwrap();
        assert_eq!(out["head"], "---\ntitle: x\ntags: [a]\n---\n");
        assert_eq!(out["body"], "\n本文。\n");
        // front matter と本文を連結すると元に戻る。ここがずれると、利用者が書いた内容が失われるため。
        let back = format!("{}{}", out["head"].as_str().unwrap(), out["body"].as_str().unwrap());
        assert_eq!(back, text);

        // front matter の無いノートは、全体が本文になる。
        let plain = call("split", &serde_json::json!({ "text": "ただの本文\n" })).unwrap();
        assert_eq!(plain["head"], "");
        assert_eq!(plain["body"], "ただの本文\n");
    }

    #[test]
    fn チェックボックスは押せる形で返り_押すと行が書き換わる() {
        let text = "- [ ] 牛乳\n- [x] 珈琲\n";
        let bs = call("blocks", &serde_json::json!({ "text": text })).unwrap();
        let bs = bs["blocks"].as_array().unwrap();
        assert_eq!(bs[0]["kind"], "check");
        assert_eq!(bs[0]["done"], false);
        assert_eq!(bs[0]["line"], 0);
        assert_eq!(bs[1]["done"], true);

        let out = call(
            "check",
            &serde_json::json!({ "text": text, "line": 0, "done": true }),
        )
        .unwrap();
        assert_eq!(out["text"], "- [x] 牛乳\n- [x] 珈琲\n");
    }
}

#[cfg(test)]
mod tests_675 {
    use super::call;

    // 依頼 675: 同期の途中で入力した文字を「同期済み」として記録しない
    #[test]
    fn 同期の途中で書き換わったノートは次の同期で上がる() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("週報.md"), "一行目\n").unwrap();
        let carried = crate::sync::fingerprint("一行目\n".as_bytes());
        // アップロードしたあと、synced の前に 1 行追加された
        std::fs::write(root.join("週報.md"), "一行目\n二行目\n").unwrap();
        call("synced", &serde_json::json!({
            "path": root.display().to_string(), "who": "drive",
            "done": [{ "rel": "週報.md", "id": "X1", "tag": "t1", "hash": carried }],
            "gone": [],
        })).unwrap();
        let was = crate::sync::recall(root, "drive");
        assert_eq!(was[0].hash, carried, "同期した内容のハッシュを記録する");
        // ディスクの内容は同期した版と異なるため、分かれる前の版として保存しない
        assert!(!root.join(".amber/base").join(&carried).exists());
        // 次の同期の手順では、追加した行をアップロードする
        let plan = call("syncplan", &serde_json::json!({
            "path": root.display().to_string(), "who": "drive",
            "remote": [{ "rel": "週報.md", "id": "X1", "tag": "t1" }],
        })).unwrap();
        let steps = plan["steps"].as_array().unwrap();
        assert!(steps.iter().any(|s| s["do"] == "up"), "{plan}");
    }

    #[test]
    fn 下ろした中身の指紋を返す() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.md");
        let r = call("syncdown", &serde_json::json!({ "path": p.display().to_string(), "text": "x\n" })).unwrap();
        assert_eq!(r["print"], crate::sync::fingerprint(b"x\n"));
    }
}

#[cfg(test)]
mod tests_691 {
    use super::call;

    // 依頼 691: すべてを数えられない場合は、同期の手順を作成しない（削除の手順を作成しない）
    #[test]
    fn 数え切れないときは同期を組まない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        // 深すぎるフォルダは数えられない（項目の数の上限は外した・依頼 692）
        let deep = root.join("1/2/3/4/5/6/7/8");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("奥.md"), "x\n").unwrap();
        let r = call("syncplan", &serde_json::json!({
            "path": root.display().to_string(), "who": "drive", "remote": [],
        }));
        assert!(r.is_err(), "{r:?}");
        assert!(format!("{:#}", r.unwrap_err()).contains("同期を止めています"));
    }

    // 依頼 692: 4,000 項目を超えても、一覧から消えず、同期の手順も作成できる
    #[test]
    fn 四千本を超えても全部が出て同期も組める() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        for i in 0..4100 {
            std::fs::write(root.join(format!("n{i:05}.md")), "x\n").unwrap();
        }
        let notes = call("notes", &serde_json::json!({ "path": root.display().to_string() })).unwrap();
        let n = notes["notes"].as_array().map(|a| a.len()).unwrap_or(0);
        assert_eq!(n, 4100, "{}", &notes.to_string()[..200.min(notes.to_string().len())]);
        let r = call("syncplan", &serde_json::json!({
            "path": root.display().to_string(), "who": "drive", "remote": [],
        }));
        assert!(r.is_ok(), "{r:?}");
    }
}
