//! デスクトップ版と iPhone 版のリクエストに答える、ただ 1 つの関数を置くモジュール。
//! **入口が 2 つあっても、判断はこのモジュールだけで行う。**
//!
//! iPhone 版は C ABI（`amber-ffi`）から、デスクトップ版は標準入出力（`amber-server`）から、
//! このモジュールを呼ぶ。判断を入口ごとにコピーすると、片方だけを修正した時点で
//! 「同じ操作なのに Mac と iPhone で結果が違う」不具合が生じるため。
//!
//! 決まり: `call` は JSON を受け取って JSON を返す。失敗は `Err` で返し、入口の側が
//! `{"error": "…"}` の形にする。**入口は形を整えるだけで、判断しない。**



mod notes;
mod shelf;
mod sync;
mod history;
mod calendar;
#[cfg(feature = "desktop")]
mod onenote;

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
        // ノートの読み書き（api/notes.rs）
        "version" => notes::version(p),
        "notes" => notes::notes(p),
        "read" => notes::read(p),
        "write" => notes::write(p),
        "new" => notes::new(p),
        "blocks" => notes::blocks(p),
        "mark" => notes::mark(p),
        "blockEnd" => notes::block_end(p),
        "note" => notes::note(p),
        "html" => notes::html(p),
        "star" => notes::star(p),
        "settle" => notes::settle(p),
        "paint" => notes::paint(p),
        "palette" => notes::palette(p),
        "terms" => notes::terms(p),
        "split" => notes::split(p),
        "check" => notes::check(p),
        "find" => notes::find(p),
        "settags" => notes::settags(p),
        "setfield" => notes::setfield(p),
        "imgalt" => notes::imgalt(p),
        "imgsize" => notes::imgsize(p),
        "tabtrim" => notes::tabtrim(p),
        "leafname" => notes::leafname(p),
        "weburl" => notes::weburl(p),
        "emoji" => notes::emoji(p),
        "image" => notes::image(p),
        "lock" => notes::lock(p),
        "locked" => notes::locked(p),
        // フォルダと保存場所（api/shelf.rs）
        "shelf" => shelf::shelf(p),
        "color" => shelf::color(p),
        "migrate" => shelf::migrate(p),
        "bring" => shelf::bring(p),
        "adopt" => shelf::adopt(p),
        "book" => shelf::book(p),
        "spare" => shelf::spare(p),
        "copy" => shelf::copy(p),
        "move" => shelf::move_note(p),
        "place" => shelf::place(p),
        "mkbook" => shelf::mkbook(p),
        "delete" => shelf::delete(p),
        // 同期と共有（api/sync.rs）
        "syncplan" => sync::syncplan(p),
        "syncmove" => sync::syncmove(p),
        "tidynames" => sync::tidynames(p),
        "syncprint" => sync::syncprint(p),
        "syncdown" => sync::syncdown(p),
        "baseread" => sync::baseread(p),
        "synced" => sync::synced(p),
        "share" => sync::share(p),
        "skip" => sync::skip(p),
        "skipset" => sync::skipset(p),
        "merge" => sync::merge(p),
        "receive" => sync::receive(p),
        "came" => sync::came(p),
        // 過去の版とバックアップ（api/history.rs）
        "keep" => history::keep(p),
        "history" => history::history(p),
        "oldtext" => history::oldtext(p),
        "keepmark" => history::keepmark(p),
        "restore" => history::restore(p),
        "backup" => history::backup(p),
        // 予定と通知（api/calendar.rs）
        "caltag" => calendar::caltag(p),
        "callist" => calendar::callist(p),
        "caltint" => calendar::caltint(p),
        "alarmmin" => calendar::alarmmin(p),
        "alarmwords" => calendar::alarmwords(p),
        "evcheck" => calendar::evcheck(p),
        "calspread" => calendar::calspread(p),
        "caltagset" => calendar::caltagset(p),
        "allday" => calendar::allday(p),
        "alarms" => calendar::alarms(p),
        "month" => calendar::month(p),
        "icsurl" => calendar::icsurl(p),
        "ics" => calendar::ics(p),
        "team" => calendar::team(p),
        "remind" => calendar::remind(p),
        "catchup" => calendar::catchup(p),
        // OneNote の取り込み（api/onenote.rs）
        #[cfg(feature = "desktop")]
        "onenote_find" => onenote::find(p),
        #[cfg(feature = "desktop")]
        "onenote_open" => onenote::open(p),
        #[cfg(feature = "desktop")]
        "onenote_write" => onenote::write(p),
        #[cfg(feature = "desktop")]
        "onenote_close" => onenote::close(p),
        #[cfg(not(feature = "desktop"))]
        "onenote_find" | "onenote_open" | "onenote_write" | "onenote_close" => {
            anyhow::bail!("OneNote の取り込みは、パソコンの ambər だけにあります")
        }

        other => anyhow::bail!("知らない操作: {other}"),
    }
}

/// 引数の `path` のフォルダを、`depth` 階層（初期値は 6）まですべて読む。`alarms`・`catchup`・`spare` が使う。
/// フォルダの大きさは数えない。数えると時間がかかり、3つの操作はどれも大きさを使わないため。
fn survey_all(p: &serde_json::Value) -> anyhow::Result<(std::path::PathBuf, crate::survey::Survey)> {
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
    Ok((dir, walk))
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
    fn 繰り返しの書き方と最後に実行した日を読む() {
        let d = tempfile::tempdir().unwrap();
        let t = d.path().join("ごみ.md");
        std::fs::write(&t, "---\ntitle: ごみ\nrepeat: weekly wed 09:00\nlast: 2026-08-30\n---\n本文\n").unwrap();
        let path = t.to_str().unwrap();

        let r = call("remind", &serde_json::json!({ "path": path })).unwrap();
        assert_eq!(r["every"]["kind"], "weekly");
        assert_eq!(r["every"]["hour"], 9);
        assert_eq!(r["last"], "2026-08-30");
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
