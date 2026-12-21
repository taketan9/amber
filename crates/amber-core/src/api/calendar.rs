//! 予定・通知・チームの予定表の操作。
//! `api::call` の対応表から呼ばれる。引数と結果の形は `api.rs` の説明のとおりである。

use super::*;

/// **予定のメモ欄のタグを読む**（依頼 523）。誰の用事かは、メモの最後にあるタグだけの行に書く。
/// **読む処理も書く処理も core の 1 か所にある**ため、デスクトップ版（`amber-cal` 経由）と
/// iPhone 版（EventKit）で結果が同じになる。
pub(super) fn caltag(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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

/// **予定表の一覧の 1 行を作成する**（依頼 705）。
///
/// 括弧の中には、予定表の提供元（アカウント）を表示する。画面の側で固定の文字
/// （「（このパソコン）」「（この iPhone）」）を表示すると、利用者はどれが何のカレンダーかを
/// 判断できないため。**提供元から表示を決める判断は、core の 1 か所に置く。**
pub(super) fn callist(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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

/// **その予定を、どの色で表示するかを決める**（依頼 711）。
///
/// 端末に予定表が複数あっても、すべての予定が同じ色で表示されると区別できないため、
/// **予定表ごとの色を使う。** iPhone が持っている予定表の色をそのまま使うため、
/// 利用者が設定を変更しなくても予定表ごとに色が分かれる。
///
/// 色の値そのものを返すのは、予定に書いてあった色と、予定表の色だけである。
/// 青や琥珀は、明るい背景と暗い背景で濃さを変えたいため、**どの色で表示するかの
/// 名前だけを返し、色の値は画面の側が決める。**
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

/// 「10分前」のようなアラームの言葉を、分の数に変換する（依頼 739）。読み方は
/// `note::alarm_minutes` の 1 か所にある。iPhone 版が予定表にアラームを付ける場合も、この操作を使う。
/// 知らない言葉の場合は `null` を返す（通知しないほうが、意図しない時刻に通知するより利用者が困らないため）。
pub(super) fn alarmmin(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "min": crate::note::alarm_minutes(&arg(p, "word")) }))
}

/// 選択できるアラームの言葉を返す（依頼 753）。**画面の選択肢は、この一覧から作成する。**
/// 両方の版が自分で一覧を持つと、追加した言葉が片方の版でだけ選択できるようになるため。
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

/// **端末の予定表の予定を、日ごとに並べる**（依頼 718）。並べ方はノートの予定と同じ決まり
/// （`month::spread`）である。iPhone 版と Mac の道具は、この操作を使う。返すのは
/// 「何番目の予定を、どの日に、何時に表示するか」だけであり、予定そのものは呼び出し側が持つ。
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
                // 週と日の表で描く終わりの時刻（依頼 807）。両方の版がこの値をそのまま使う。
                "to": crate::month::slot_end(start, start_at, end, end_at, all_day, d),
            }));
        }
    }
    Ok(serde_json::json!({ "slots": slots }))
}

/// タグを書き換えた**メモ欄の全体**を返す。利用者が書いた文章は変更しない。
/// 予定表に書き戻すのは呼び出し側である（`amber-cal notes <id> <テキスト>`・EventKit）。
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

/// **今日が終日の予定の日であるノートを返す**（通知は amber を起動した時点で行う、と本人が決めた）。
///
/// 終日の予定（`remind: 2026-09-23` のような、時刻の無い一度きりの予定）は、通知の時刻を
/// 持たない。本人が決めた通知の時点は、**その日に amber を開いた時点**である。
/// 「今日かどうか」は**core で一度だけ判断する。** デスクトップ版と iPhone 版が
/// それぞれ今日の日付を求めると、日付の変わり目で片方の端末だけ通知する日ができるため。
/// 通知したかどうかは、それぞれの端末が記録する。ノートには書かない。
/// ノートに書くと、通知しただけでノートが変更され、同期先で差分になるため。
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

/// **全員に通知する予定**（依頼 701）を返す。
///
/// 予定表のアラーム（`EKAlarm`）は**登録した端末にしか設定されない**ため、
/// 同期した相手の端末では通知されない。相手の端末でも通知する方法は 1 つであり、
/// **各端末が、同期で受け取ったノートを読んで、自分でアラームを設定する。** そのための情報をここで返す。
///
/// 返すのは `alarm-who: 全員` と書いてある予定だけである。それ以外の予定の通知は、
/// 予定を作成した端末が設定するため、この操作では扱わない。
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

/// **1 か月分の予定を返す**（依頼 453）。カレンダーの画面に必要なのは
/// 「この月の、どの日に、何があるか」だけのため、1 回で返す。
///
/// 対象は、amber が既に読めるものだけである（front matter の `remind:` と `repeat:`、
/// ノートを書いた日）。**読む書き方を増やさない。** ほかのカレンダーの予定は、
/// 画面の側でこの結果に追加する形で表示する。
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

/// 予定表の URL を、取得できる形式に変換する（依頼 725・`webcal://` → `https://`）。
pub(super) fn icsurl(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    Ok(serde_json::json!({ "url": crate::ics::feed_url(&arg(p, "url")) }))
}

/// **ほかのサービスの予定表（.ics）を読む**（依頼 456）。予定表を取得するのは呼び出し側である
/// （デスクトップ版は `fetchPage`、iPhone 版は `URLSession`）。core はネットワークに接続しない。
/// 返す形式は `month` と同じため、画面は両方の結果を混ぜて並べるだけでよい。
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

/// **人ごとに並べる予定表を、CSV から読む**（依頼 471）。
///
/// ファイルを取得しに行かない。別のツールが置いたファイルを読むだけである。形式の決まりは
/// `docs/team-csv.ja.md` にある。**読めない場合も、理由を返して終わる。**
/// 会社のネットワークの中にしか無いファイルのため、自宅では必ず読めないため。
pub(super) fn team(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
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

/// そのノートの通知の設定と、繰り返しの実行していない日の一覧を返す。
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

/// **期日の来た繰り返しを、保存ディレクトリのすべてのノートについて複製する**（依頼 747）。
/// 両方の版が、アプリを開いた際と日付が変わった際に、保存ディレクトリごとに呼ぶ。
pub(super) fn catchup(p: &serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let (_, walk) = survey_all(p)?;
    let made = crate::note::catch_up_all(&walk.rows, chrono_today())?;
    Ok(serde_json::json!({
        "made": made.iter().map(|p| p.display().to_string()).collect::<Vec<_>>(),
    }))
}
