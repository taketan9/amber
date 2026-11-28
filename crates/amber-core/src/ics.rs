//! **よその予定表を読む**（依頼 456）。
//!
//! Google カレンダーの「非公開 URL（iCal 形式）」も、iCloud の公開リンクも、
//! 書き出した `.ics` ファイルも、中身は同じ一つの形（RFC 5545）── だから
//! **口を一つ持てば、どこの予定表でも読める**。会社ごとの繋ぎこみも、
//! アカウントも、鍵も要らない。
//!
//! # 読むだけ
//!
//! この形は**読むためのもの**で、書き戻す口が無い。向こうが正で、こちらは
//! 写し ── 写しを書き換えても向こうは変わらないので、書けるふりをしない。
//!
//! # 返す形は `month` と同じ
//!
//! 画面は「この月の、どの日に、何があるか」しか要らない。同じ形で返すので、
//! 画面は amber 自身の予定と混ぜて並べるだけでよい。
//!
//! # タイムゾーンが分からないときは、端末のローカル時刻として読む
//!
//! `TZID=Asia/Tokyo` のような名札は付いているが、**時間帯の表を抱えない**
//! ── 抱えると、その表が古くなった日に静かに一時間ずれる。
//! `Z`（UTC）だけは端末のローカル時刻へ直し、それ以外は書いてある
//! とおりの時刻として読む。**自分の予定表を自分の国で見るぶんには合う。**

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};

/// よその予定、一つ。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub day: NaiveDate,
    /// 終日なら `None`。
    pub at: Option<NaiveTime>,
    /// 終わりの時刻。**週と日の表で高さになる** ── 無ければ呼んだ側が
    /// 決める（いまは三十分ぶんの高さにしている）。
    pub to: Option<NaiveTime>,
    pub title: String,
    /// 場所（`LOCATION`）。無ければ空。
    pub place: String,
}

/// 折り返された行を継ぎ、`名前;引数:中身` に分ける。
///
/// **継ぐのが先。** 長い題は途中で折り返して次の行の頭に空白を置く決まりで、
/// 継がずに読むと題が切れる（そして切れた続きが別の項目に見える）。
fn lines(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in text.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if (line.starts_with(' ') || line.starts_with('\t')) && !out.is_empty() {
            let last = out.len() - 1;
            out[last].push_str(&line[1..]);
        } else {
            out.push(line.to_string());
        }
    }
    out
}

/// `\,` `\;` `\n` `\\` を元の文字に戻す。
fn unescape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars();
    while let Some(c) = it.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match it.next() {
            Some('n') | Some('N') => out.push(' '),
            Some(other) => out.push(other),
            None => {}
        }
    }
    out
}

/// `20260909T140000Z` / `20260909T140000` / `20260909`。
fn stamp(value: &str, utc: bool) -> Option<(NaiveDate, Option<NaiveTime>)> {
    let v = value.trim();
    let day = NaiveDate::from_ymd_opt(
        v.get(0..4)?.parse().ok()?,
        v.get(4..6)?.parse().ok()?,
        v.get(6..8)?.parse().ok()?,
    )?;
    if v.len() < 15 || !v.as_bytes().get(8).is_some_and(|c| *c == b'T') {
        return Some((day, None));
    }
    let time = NaiveTime::from_hms_opt(
        v.get(9..11)?.parse().ok()?,
        v.get(11..13)?.parse().ok()?,
        v.get(13..15)?.parse().ok()?,
    )?;
    if !utc {
        return Some((day, Some(time)));
    }
    // UTC は端末のローカル時刻へ。
    let here = chrono::Utc
        .from_utc_datetime(&NaiveDateTime::new(day, time))
        .with_timezone(&chrono::Local);
    Some((here.date_naive(), Some(here.time())))
}

/// その日のある月の、最後の日。
fn month_last(d: NaiveDate) -> Option<u32> {
    let (y, m) = if d.month() == 12 { (d.year() + 1, 1) } else { (d.year(), d.month() + 1) };
    NaiveDate::from_ymd_opt(y, m, 1)?.pred_opt().map(|x| x.day())
}

/// 繰り返しの決まり（要るところだけ）。
#[derive(Debug, Clone, Default)]
struct Rule {
    freq: String,
    every: u32,
    /// 週ごとのとき、どの曜日か（月曜=0）。空なら開始の曜日。
    days: Vec<u32>,
    /// 毎月のときの「第何何曜日」（`2MO` は `(2, 0)`、`-1FR` は `(-1, 4)`、
    /// 番号の無い `MO` は `(0, 0)` で、その月の毎週）。空なら開始日と同じ日。
    nth: Vec<(i32, u32)>,
    until: Option<NaiveDate>,
    count: Option<u32>,
}

fn rule(value: &str) -> Rule {
    let mut r = Rule { every: 1, ..Default::default() };
    for part in value.split(';') {
        let Some((k, v)) = part.split_once('=') else { continue };
        match k.to_ascii_uppercase().as_str() {
            "FREQ" => r.freq = v.to_ascii_uppercase(),
            "INTERVAL" => r.every = v.parse().unwrap_or(1).max(1),
            "COUNT" => r.count = v.parse().ok(),
            "UNTIL" => r.until = stamp(v, v.ends_with('Z')).map(|(d, _)| d),
            "BYDAY" => {
                for d in v.split(',') {
                    // `2MO` のような形もあるので、最後の二文字だけ見る。
                    let tail: String = d.chars().rev().take(2).collect::<Vec<_>>()
                        .into_iter().rev().collect();
                    let n = match tail.to_ascii_uppercase().as_str() {
                        "MO" => 0, "TU" => 1, "WE" => 2, "TH" => 3,
                        "FR" => 4, "SA" => 5, "SU" => 6,
                        _ => continue,
                    };
                    r.days.push(n);
                    // 頭の番号（`2`・`-1`）。読めなければ番号なし。
                    let head = &d[..d.len() - tail.len()];
                    r.nth.push((head.trim().parse().unwrap_or(0), n));
                }
            }
            _ => {}
        }
    }
    r
}

/// 繰り返しが、この幅のどの日に落ちるか。
///
/// **数え上げに上限を置く。** 壊れた `RRULE`（`UNTIL` も `COUNT` も無い
/// 毎日、のような）を渡されても、ここで止まる。
fn repeats(start: NaiveDate, r: &Rule, from: NaiveDate, to: NaiveDate) -> Vec<NaiveDate> {
    let mut out = Vec::new();
    let mut seen = 0u32;
    // **見る幅の頭から数え始める**（依頼 679）。開始日から1日ずつ 4000 日（約11年）で
    // 打ち切っていたので、1990年からの誕生日や 2014年からの毎週の定例が、今の月に
    // 1件も出ませんでした。当たりの判定は開始日からの差だけで決まるので、途中から
    // 数えても同じ日に当たります。`COUNT` だけは頭から数える必要があるので、
    // そのときは頭から（上限は百年ぶん）
    let mut d = if r.count.is_none() && from > start { from } else { start };
    let cap = if r.count.is_some() { 40_000 } else { 4000 };
    let mut steps = 0;
    while d <= to && steps < cap {
        steps += 1;
        if let Some(n) = r.count {
            if seen >= n {
                break;
            }
        }
        if let Some(u) = r.until {
            if d > u {
                break;
            }
        }
        let hit = match r.freq.as_str() {
            "DAILY" => (d - start).num_days() % (r.every as i64) == 0,
            "WEEKLY" => {
                let want = if r.days.is_empty() {
                    vec![start.weekday().num_days_from_monday()]
                } else {
                    r.days.clone()
                };
                // **週の頭からの差で数える。** 年をまたぐと週番号は
                // 巻き戻るので、番号で引き算すると隔週がずれる。
                let head = |x: NaiveDate| {
                    x - chrono::Duration::days(x.weekday().num_days_from_monday() as i64)
                };
                let weeks = (head(d) - head(start)).num_days() / 7;
                weeks.rem_euclid(r.every as i64) == 0
                    && want.contains(&d.weekday().num_days_from_monday())
            }
            "MONTHLY" => {
                let months = (d.year() - start.year()) * 12 + d.month() as i32 - start.month() as i32;
                let on = if r.nth.is_empty() {
                    d.day() == start.day()
                } else {
                    // **「第何何曜日」で決める毎月**（`BYDAY=2MO`）。前から数えた
                    // 番号と、後ろから数えた番号（`-1` は最後）の両方を見る。
                    let last = month_last(d).unwrap_or(31);
                    let from_head = ((d.day() - 1) / 7 + 1) as i32;
                    let from_tail = -(((last - d.day()) / 7 + 1) as i32);
                    let w = d.weekday().num_days_from_monday();
                    r.nth.iter().any(|&(n, day)| day == w && (n == 0 || n == from_head || n == from_tail))
                };
                on && months % (r.every as i32) == 0
            }
            "YEARLY" => {
                d.day() == start.day() && d.month() == start.month()
                    && (d.year() - start.year()) % (r.every as i32) == 0
            }
            _ => false,
        };
        if hit {
            seen += 1;
            if d >= from {
                out.push(d);
            }
        }
        let Some(next) = d.succ_opt() else { break };
        d = next;
    }
    out
}

/// ひと月ぶん、日の早い順に。
pub fn month(text: &str, year: i32, want: u32) -> Vec<Event> {
    let (Some(from), Some(to)) = (
        NaiveDate::from_ymd_opt(year, want, 1),
        NaiveDate::from_ymd_opt(
            if want == 12 { year + 1 } else { year },
            if want == 12 { 1 } else { want + 1 },
            1,
        )
        .and_then(|d| d.pred_opt()),
    ) else {
        return Vec::new();
    };

    let mut out: Vec<Event> = Vec::new();
    let mut inside = false;
    let mut title = String::new();
    let mut place = String::new();
    let mut start: Option<(NaiveDate, Option<NaiveTime>)> = None;
    let mut end: Option<NaiveDate> = None;
    let mut till: Option<NaiveTime> = None;
    // 時刻つきの予定の、終わりの日（日をまたぐかを見る）。
    let mut till_day: Option<NaiveDate> = None;
    let mut rrule: Option<Rule> = None;
    let mut skip: Vec<NaiveDate> = Vec::new();

    for line in lines(text) {
        let upper = line.to_ascii_uppercase();
        if upper.starts_with("BEGIN:VEVENT") {
            inside = true;
            title.clear();
            place.clear();
            start = None;
            end = None;
            till = None;
            till_day = None;
            rrule = None;
            skip.clear();
            continue;
        }
        if !inside {
            continue;
        }
        if upper.starts_with("END:VEVENT") {
            inside = false;
            let Some((day, at)) = start else { continue };
            let name = if title.is_empty() { "（題なし）".to_string() } else { title.clone() };
            let mut days: Vec<NaiveDate> = Vec::new();
            if let Some(r) = &rrule {
                days = repeats(day, r, from, to);
            } else if day >= from && day <= to {
                days.push(day);
            }
            // **終日で何日かにまたがるものは、その日ぶんぜんぶに置く** ──
            // 出張や休みは、始まった日にだけ出ても役に立たない。
            if at.is_none() && rrule.is_none() {
                if let Some(last) = end {
                    let mut d = day;
                    days.clear();
                    // `DTEND` は「その日を含まない」決まり。
                    while d < last {
                        if d >= from && d <= to {
                            days.push(d);
                        }
                        let Some(next) = d.succ_opt() else { break };
                        d = next;
                    }
                }
            }
            // **時刻つきで日をまたぐものも、終わりの日まで置く**（依頼 718 と同じ型）。
            // 並べ方は端末の予定表と同じ決まり（`month::spread`）── 始まりの日は
            // 始まりの時刻、あいだの日は時刻なし、終わりの日は終わりの時刻。
            // 一日ごとの「終わりの時刻」は持たない（その日の中で終わらないので）。
            if let (Some(_), None, Some(last)) = (at, &rrule, till_day) {
                if last > day {
                    for (d, at) in crate::month::spread(day, at, last, till, false, from, to) {
                        if skip.contains(&d) {
                            continue;
                        }
                        out.push(Event { day: d, at, to: None, title: name.clone(), place: place.clone() });
                    }
                    continue;
                }
            }
            for d in days {
                if skip.contains(&d) {
                    continue;
                }
                out.push(Event {
                    day: d, at, to: till, title: name.clone(), place: place.clone(),
                });
            }
            continue;
        }
        let Some((head, value)) = line.split_once(':') else { continue };
        let mut bits = head.split(';');
        let name = bits.next().unwrap_or("").to_ascii_uppercase();
        let args: Vec<&str> = bits.collect();
        match name.as_str() {
            "SUMMARY" => title = unescape(value),
            "LOCATION" => place = unescape(value),
            "DTSTART" => start = stamp(value, value.ends_with('Z')),
            "DTEND" => {
                let date = args.iter().any(|a| a.eq_ignore_ascii_case("VALUE=DATE"));
                if date {
                    end = stamp(value, false).map(|(d, _)| d);
                } else {
                    let got = stamp(value, value.ends_with('Z'));
                    till = got.and_then(|(_, t)| t);
                    till_day = got.map(|(d, _)| d);
                }
            }
            "RRULE" => rrule = Some(rule(value)),
            "EXDATE" => {
                for one in value.split(',') {
                    if let Some((d, _)) = stamp(one, one.ends_with('Z')) {
                        skip.push(d);
                    }
                }
            }
            _ => {}
        }
    }

    out.sort_by(|a, b| {
        a.day.cmp(&b.day)
            .then(a.at.is_none().cmp(&b.at.is_none()))
            .then(a.at.cmp(&b.at))
            .then(a.title.cmp(&b.title))
    });
    out
}

/// 予定表そのものの名前（`X-WR-CALNAME`）。無ければ空。
pub fn name(text: &str) -> String {
    for line in lines(text) {
        if line.to_ascii_uppercase().starts_with("X-WR-CALNAME") {
            if let Some((_, v)) = line.split_once(':') {
                return unescape(v).trim().to_string();
            }
        }
    }
    String::new()
}

/// 予定表の URL を、取りに行ける形にする（依頼 725）。
///
/// **`webcal://` は、予定表を購読するための頭**で、中身は `https://` と同じ
/// ところを指す。iCloud の公開カレンダーの共有リンクはこの形で渡ってくる ──
/// 取りに行く側（デスクトップ版の `fetchPage`・iPhone 版の `URLSession`）は
/// `http`/`https` しか通さないので、ここで読み替える。端末ごとに書くと
/// いつかずれるので、core に一つ。
pub fn feed_url(text: &str) -> String {
    let t = text.trim();
    for head in ["webcals://", "webcal://"] {
        if t.len() >= head.len() && t[..head.len()].eq_ignore_ascii_case(head) {
            return format!("https://{}", &t[head.len()..]);
        }
    }
    // **頭を省いても受ける**（依頼 736）── 「example.com/a.ics」と打つ人のために。
    // 前は iPhone 版だけが足していて、デスクトップ版は断っていた。
    if !t.is_empty() && !t.contains("://") {
        return format!("https://{t}");
    }
    t.to_string()
}

/// 見た目だけでも、予定表かどうか。
pub fn looks_like(text: &str) -> bool {
    text.to_ascii_uppercase().contains("BEGIN:VCALENDAR")
}

#[cfg(test)]
mod tests {
    const SAMPLE: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nX-WR-CALNAME:家の予定\r\n\
BEGIN:VEVENT\r\nDTSTART;TZID=Asia/Tokyo:20260909T140000\r\n\
DTEND;TZID=Asia/Tokyo:20260909T153000\r\nSUMMARY:面談\r\n\
LOCATION:会議室 A\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20260921\r\nDTEND;VALUE=DATE:20260924\r\n\
SUMMARY:出張\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nDTSTART;TZID=Asia/Tokyo:20260902T090000\r\nRRULE:FREQ=WEEKLY;BYDAY=WE\r\n\
SUMMARY:朝会\r\nEXDATE;TZID=Asia/Tokyo:20260916T090000\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nDTSTART:20260910T000000Z\r\nSUMMARY:長い題は折り返され\r\n て届く\r\n\
END:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn カレンダーが日ごとの予定になる() {
        let got = super::month(SAMPLE, 2026, 9);
        assert_eq!(super::name(SAMPLE), "家の予定");
        assert!(super::looks_like(SAMPLE));

        let one = got.iter().find(|e| e.title == "面談").expect("面談");
        assert_eq!(one.day.to_string(), "2026-09-09");
        assert_eq!(one.at.unwrap().to_string(), "14:00:00");
        assert_eq!(one.to.unwrap().to_string(), "15:30:00", "終わりの時刻も読む");
        assert_eq!(one.place, "会議室 A");

        // 終日でまたがるものは、その日ぶんぜんぶに（`DTEND` は含まない）。
        let trip: Vec<&super::Event> = got.iter().filter(|e| e.title == "出張").collect();
        assert_eq!(trip.len(), 3, "21・22・23 の三日");
        assert!(trip.iter().all(|e| e.at.is_none()));
        assert_eq!(trip[0].day.to_string(), "2026-09-21");
        assert_eq!(trip[2].day.to_string(), "2026-09-23");

        // 毎週水曜は 2・9・16・23・30 だが、16 は EXDATE で抜く。
        let am: Vec<String> = got.iter().filter(|e| e.title == "朝会")
            .map(|e| e.day.to_string()).collect();
        assert_eq!(am, vec!["2026-09-02", "2026-09-09", "2026-09-23", "2026-09-30"]);

        // 折り返された題が繋がっている。
        assert!(got.iter().any(|e| e.title == "長い題は折り返されて届く"),
            "{:?}", got.iter().map(|e| &e.title).collect::<Vec<_>>());
    }

    /// 隔週は、年をまたいでもずれない ── 週番号で引き算していたときは
    /// 一月にずれた。
    #[test]
    fn 隔週の繰り返しが年をまたいでも続く() {
        let text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20251217T090000Z\n\
RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE\nSUMMARY:隔週\nEND:VEVENT\nEND:VCALENDAR\n";
        let got: Vec<String> = super::month(text, 2026, 1).iter()
            .map(|e| e.day.to_string()).collect();
        // 2025-12-17 から二週ごと: 12-31・01-14・01-28
        assert_eq!(got, vec!["2026-01-14", "2026-01-28"], "{got:?}");
    }

    /// **時刻つきで日をまたぐ予定も、終わりの日まで並ぶ**（依頼 718 と同じ型）。
    /// 並べ方は端末の予定表と同じ決まり（`month::spread`）── 始まりの日は
    /// 始まりの時刻、あいだの日は時刻なし、終わりの日は終わりの時刻。
    #[test]
    fn 時刻つきで日をまたぐ予定も_終わりの日まで並ぶ() {
        let text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261201T090000\n\
DTEND:20261203T170000\nSUMMARY:研修\nEND:VEVENT\n\
BEGIN:VEVENT\nDTSTART:20261205T220000\nDTEND:20261206T020000\nSUMMARY:夜勤\nEND:VEVENT\n\
BEGIN:VEVENT\nDTSTART:20261210T100000\nDTEND:20261210T113000\nSUMMARY:打ち合わせ\nEND:VEVENT\n\
END:VCALENDAR\n";
        let got = super::month(text, 2026, 12);
        let show = |t: &str| got.iter().filter(|e| e.title == t)
            .map(|e| format!("{} {} {}", e.day,
                e.at.map(|a| a.format("%H:%M").to_string()).unwrap_or("-".into()),
                e.to.map(|a| a.format("%H:%M").to_string()).unwrap_or("-".into())))
            .collect::<Vec<_>>();
        assert_eq!(show("研修"), vec!["2026-12-01 09:00 -", "2026-12-02 - -", "2026-12-03 17:00 -"]);
        assert_eq!(show("夜勤"), vec!["2026-12-05 22:00 -", "2026-12-06 02:00 -"]);
        // 一日で終わる予定は、いままでどおり終わりの時刻を持つ。
        assert_eq!(show("打ち合わせ"), vec!["2026-12-10 10:00 11:30"]);
    }

    /// **毎月「第何何曜日」の繰り返しは、その曜日に並ぶ**（RFC 5545 の `BYDAY=2MO`）。
    /// 読まずにいると、開始日と同じ「日」に並ぶ ── 第2月曜の会議が、翌月は水曜に出る。
    #[test]
    fn 毎月第何何曜日の繰り返しは_その曜日に並ぶ() {
        let one = |rule: &str| {
            let text = format!("BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20261109T100000\n\
RRULE:{rule}\nSUMMARY:x\nEND:VEVENT\nEND:VCALENDAR\n");
            super::month(&text, 2026, 12).iter().map(|e| e.day.to_string()).collect::<Vec<_>>()
        };
        assert_eq!(one("FREQ=MONTHLY;BYDAY=2MO"), vec!["2026-12-14"], "第2月曜");
        assert_eq!(one("FREQ=MONTHLY;BYDAY=-1FR"), vec!["2026-12-25"], "最後の金曜");
        assert_eq!(one("FREQ=MONTHLY;BYDAY=MO"),
            vec!["2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"], "番号が無ければ、その月の毎週");
        // 「日」で決める毎月は、いままでどおり。
        assert_eq!(one("FREQ=MONTHLY"), vec!["2026-12-09"]);
    }

    /// **`webcal://` の URL も登録できる**（依頼 725）── iCloud の公開カレンダーの
    /// 共有リンクはこの形。取りに行く側は https しか通さないので、読み替える。
    #[test]
    fn webcal_の_url_は_https_に読み替える() {
        assert_eq!(super::feed_url("webcal://p01-caldav.icloud.com/published/2/abc"),
                   "https://p01-caldav.icloud.com/published/2/abc");
        assert_eq!(super::feed_url("  WEBCAL://example.com/a.ics \n"), "https://example.com/a.ics");
        assert_eq!(super::feed_url("webcals://example.com/a.ics"), "https://example.com/a.ics");
        // **頭を省いても受ける**（依頼 736・本人が決めた）── iPhone 版は前からそうだった。
        assert_eq!(super::feed_url("example.com/a.ics"), "https://example.com/a.ics");
        assert_eq!(super::feed_url("  calendar.google.com/x/basic.ics"), "https://calendar.google.com/x/basic.ics");
        // ほかの形はそのまま（http を勝手に https にしない）。
        assert_eq!(super::feed_url("http://example.com/a.ics"), "http://example.com/a.ics");
        assert_eq!(super::feed_url("https://calendar.google.com/x/basic.ics"),
                   "https://calendar.google.com/x/basic.ics");
    }

    /// **壊れた繰り返しで止まらない。** `UNTIL` も `COUNT` も無い毎日を
    /// 渡されても、数え上げは月の終わりで終わる。
    #[test]
    fn 暴走しそうな繰り返し規則でも必ず終わる() {
        let text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20200101T090000Z\n\
RRULE:FREQ=DAILY\nSUMMARY:毎日\nEND:VEVENT\nEND:VCALENDAR\n";
        let got = super::month(text, 2026, 9);
        assert_eq!(got.len(), 30, "九月ぶんだけ");
    }
}

#[cfg(test)]
mod tests_675 {
    // 依頼 679: 何年も前から繰り返している予定が、今の月にも出る
    fn cal(dtstart: &str, rrule: &str) -> String {
        format!("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:x\r\nDTSTART;VALUE=DATE:{dtstart}\r\nRRULE:{rrule}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
    }

    #[test]
    fn 昔からの繰り返しが今の月に出る() {
        assert_eq!(super::month(&cal("19900101", "FREQ=YEARLY"), 2026, 1).len(), 1);
        let weekly = super::month(&cal("20140106", "FREQ=WEEKLY"), 2026, 10);
        assert_eq!(weekly.len(), 4, "2026年10月の月曜は4回");
        // COUNT は頭から数える（3回で終わった繰り返しは、今は出ない）
        assert!(super::month(&cal("20200101", "FREQ=YEARLY;COUNT=3"), 2026, 1).is_empty());
        assert_eq!(super::month(&cal("20200101", "FREQ=YEARLY;COUNT=10"), 2026, 1).len(), 1);
    }
}
