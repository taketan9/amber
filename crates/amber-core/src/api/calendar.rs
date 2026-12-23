//! 予定・通知・チームの予定表の操作。
//! `api::call` の対応表から呼ばれる。引数と結果の形は `api.rs` の説明のとおりである。

use super::*;

/// 予定のメモ欄の最後の行から、誰の用事かを表すタグ・色・通知の設定を読む（依頼 523）。
/// デスクトップ版は `amber-cal` から、iPhone 版は EventKit からメモ欄を取得して渡す。
pub(super) fn caltag(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    // 端末の予定表の予定には front matter が無いため、色と通知の設定もメモ欄から読む（依頼 701・702）。
    // 月の表の予定を 1 回の呼び出しで処理できるように、複数のメモ欄も受け取る（依頼 539）。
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

/// 予定表の一覧に表示する行を作成する（依頼 705）。
/// 同じ名前の予定表を区別できるように、行には提供元（アカウント）の名前を付ける。
pub(super) fn callist(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let shelves: Vec<crate::callist::Shelf> = p["rows"]
        .as_array()
        .map(|a| {
            a.iter()
                .map(|r| crate::callist::Shelf {
                    title: r["title"].as_str().unwrap_or_default().to_string(),
                    source: r["source"].as_str().unwrap_or_default().to_string(),
                    // 書き込めるかどうかの指定が無い予定表は、登録に失敗する場合があるため、書き込めないものとして扱う。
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

/// 予定を表示する色を決める（依頼 711）。予定に色が無い場合は、予定表ごとの色を使う。
/// 予定や予定表の色が無い場合は、色の種類の名前だけを返し、画面の側が背景に合う値を決める。
pub(super) fn caltint(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let got = crate::caltint::pick(
        p["color"].as_str().unwrap_or_default(),
        p["shelf"].as_str().unwrap_or_default(),
        p["away"].as_bool().unwrap_or(false),
        p["here"].as_bool().unwrap_or(false),
        p["plan"].as_bool().unwrap_or(false),
    );
    Ok(serde_json::json!({ "from": got.word(), "hex": got.hex() }))
}

/// 「10分前」のようなアラームの言葉を、分の数に変換する（依頼 739）。
/// 知らない言葉の場合は、意図しない時刻に通知しないように `null` を返す。
pub(super) fn alarmmin(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "min": crate::note::alarm_minutes(&arg(p, "word")) }))
}

/// 選択できるアラームの言葉を返す（依頼 753）。
/// デスクトップ版と iPhone 版の選択肢を一致させるため、両方の画面が同じ一覧を使う。
pub(super) fn alarmwords(_p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "words": crate::note::ALARM_WORDS.iter().map(|(w, _)| *w).collect::<Vec<_>>(),
    }))
}

/// 予定を登録してよいかを確認する（依頼 728・753）。登録できない場合は、画面に表示する文を `why` に返す。
pub(super) fn evcheck(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({
        "why": crate::month::form_check(
            &arg(p, "title"), p["allDay"].as_bool().unwrap_or(false),
            &arg(p, "start"), &arg(p, "till"), &arg(p, "day"), &arg(p, "lastDay")),
    }))
}

/// 端末の予定表の予定を、ノートの予定と同じ `month::spread` で日ごとに分ける（依頼 718）。
/// 返す `i` は、渡された予定の番号である。予定の内容は呼び出し側が持つ。
pub(super) fn calspread(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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
                // 週と日の表で、予定を描く範囲の終わりの時刻（依頼 807）。
                "to": crate::month::slot_end(start, start_at, end, end_at, all_day, d),
            }));
        }
    }
    Ok(serde_json::json!({ "slots": slots }))
}

/// タグを書き換えたメモ欄の全体を返す。利用者が書いた文章は変更しない。
/// 予定表への保存は、呼び出し側が `amber-cal notes` または EventKit で行う。
pub(super) fn caltagset(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let notes = p["notes"].as_str().unwrap_or_default();
    let tags: Vec<String> = p["tags"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|t| t.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    // 渡されなかった項目は、メモ欄にある値を残す（依頼 701・702）。空の文字列を渡された項目は削除する。
    // タグだけを渡す呼び出しで、色と通知の設定が消えないようにするためである。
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

/// 終日の予定が当日に当たるノートを返す。画面の側は、amber を開いた時点で通知する。
/// 通知済みかどうかは端末ごとに記録する。ノートに書くと、通知するだけで同期の差分になるためである。
pub(super) fn allday(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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
        // フォルダの大きさは予定の取得に使わず、数えると時間がかかるため、数えない。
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

/// `alarm-who: 全員` と書いてある予定と、通知の時刻を返す（依頼 701）。
/// 予定表のアラームは登録した端末でしか通知されないため、各端末が結果を使ってアラームを設定する。
pub(super) fn alarms(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let (_, walk) = survey_all(p)?;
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
        // 通知の時刻は、予定の時刻から `alarm:` の分数を引いた時刻とする。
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

/// 1 か月分の予定を返す（依頼 453）。対象は、ノートの front matter の `remind:` と `repeat:` である。
/// ほかのカレンダーの予定は、画面の側が結果に追加して表示する。
pub(super) fn month(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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
        // フォルダの大きさは予定の取得に使わず、数えると時間がかかるため、数えない。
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

/// 予定表の URL を、取得できる形式に変換する（依頼 725・`webcal://` → `https://`）。
pub(super) fn icsurl(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "url": crate::ics::feed_url(&arg(p, "url")) }))
}

/// ほかのサービスの予定表（.ics）のテキストから、1 か月分の予定を返す（依頼 456）。
/// 予定表の取得は、デスクトップ版は `fetchPage`、iPhone 版は `URLSession` で行う。
pub(super) fn ics(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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

/// ほかのツールが作成した CSV から、チームの予定を読む（依頼 471）。形式は `docs/team-csv.ja.md` にある。
/// 会社の外など、ファイルを読めない環境では、理由を付けたエラーを返す。
pub(super) fn team(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let at = std::path::PathBuf::from(arg(p, "path"));
    // 月の指定が無い場合は、ファイル全体の予定を返す（依頼 476）。
    // 呼び出し側が 1 回だけ読んで保持すると、途中でファイルが置き換わっても、月ごとの内容が食い違わない。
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

/// ノートの通知の設定と、繰り返しのうち実行していない日の一覧を返す。
pub(super) fn remind(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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
        // 時刻の無い一度きりの予定（終日）の日付。
        // `once` に入れると 0 時に通知されるため、時刻のある予定と分けて渡す。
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

/// 保存ディレクトリのすべてのノートについて、期日の来た繰り返しを複製する（依頼 747）。
/// デスクトップ版と iPhone 版が、アプリを開いた際と日付が変わった際に呼ぶ。
pub(super) fn catchup(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let (_, walk) = survey_all(p)?;
    let made = crate::note::catch_up_all(&walk.rows, chrono_today())?;
    Ok(serde_json::json!({
        "made": made.iter().map(|p| p.display().to_string()).collect::<Vec<_>>(),
    }))
}
