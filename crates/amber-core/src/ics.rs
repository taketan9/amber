//! 外部の予定表（iCal 形式・RFC 5545）を読み込む（依頼 456）。書き戻す方法が無い形式のため、参照のみとする。
//! `Z`（UTC）以外の時刻は、端末のローカル時刻として読む。詳しい説明: docs/source-notes.ja.md

use chrono::{Datelike, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};

/// 外部の予定 1 件。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    pub day: NaiveDate,
    /// 終日の予定の場合は `None`。
    pub at: Option<NaiveTime>,
    /// 終わりの時刻。週と日の表で、予定の枠の高さに使う。値が無い場合は、呼び出し側が高さを決める。
    /// 日をまたぐ予定の始まりの日は `DAY_END` を持ち、画面へ渡すときに `24:00` にする（依頼 807）。
    pub to: Option<NaiveTime>,
    pub title: String,
    /// 場所（`LOCATION`）。無い場合は空。
    pub place: String,
}

/// 日の終わりまで描く予定の `to`（依頼 807）。`NaiveTime` は `24:00` を持てないため、23:59:59 で表す。
pub const DAY_END: NaiveTime = match NaiveTime::from_hms_opt(23, 59, 59) {
    Some(t) => t,
    None => NaiveTime::MIN,
};

/// 終わりの時刻を、画面へ渡す `HH:MM` にする。`DAY_END` は `24:00` にする。
pub fn end_text(t: NaiveTime) -> String {
    if t == DAY_END { "24:00".to_string() } else { t.format("%H:%M").to_string() }
}

/// 折り返された行をつなぎ、`名前;引数:中身` の行に分ける。
/// 長い行は、次の行の先頭に空白を置いて折り返す決まりのため、先につながないとタイトルが途中で切れる。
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

/// `\,` `\;` `\\` を元の文字に戻し、改行を表す `\n` は空白に変える。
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

/// `20260909T140000Z` / `20260909T140000` / `20260909` の形の日時を読み取る。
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
    // UTC の時刻は端末のローカル時刻へ変換する。
    let here = chrono::Utc
        .from_utc_datetime(&NaiveDateTime::new(day, time))
        .with_timezone(&chrono::Local);
    Some((here.date_naive(), Some(here.time())))
}

/// `d` が属する月の、最後の日を返す。
fn month_last(d: NaiveDate) -> Option<u32> {
    let (y, m) = if d.month() == 12 { (d.year() + 1, 1) } else { (d.year(), d.month() + 1) };
    NaiveDate::from_ymd_opt(y, m, 1)?.pred_opt().map(|x| x.day())
}

/// 繰り返しの決まり（必要な項目だけを持つ）。
#[derive(Debug, Clone, Default)]
struct Rule {
    freq: String,
    every: u32,
    /// 毎週の繰り返しの場合の曜日（月曜=0）。空の場合は開始日の曜日とする。
    days: Vec<u32>,
    /// 毎月の繰り返しの「第何何曜日」。`2MO` は `(2, 0)`、`-1FR` は `(-1, 4)` である。
    /// 番号の無い `MO` は `(0, 0)` で、毎週を表す。空の場合は、開始日と同じ日に繰り返す。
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
                    // `2MO` のような形もあるため、最後の 2 文字だけで曜日を判定する。
                    let tail: String = d.chars().rev().take(2).collect::<Vec<_>>()
                        .into_iter().rev().collect();
                    let n = match tail.to_ascii_uppercase().as_str() {
                        "MO" => 0, "TU" => 1, "WE" => 2, "TH" => 3,
                        "FR" => 4, "SA" => 5, "SU" => 6,
                        _ => continue,
                    };
                    r.days.push(n);
                    // 先頭の番号（`2`・`-1`）を読み取る。読み取れない場合は番号なし（0）とする。
                    let head = &d[..d.len() - tail.len()];
                    r.nth.push((head.trim().parse().unwrap_or(0), n));
                }
            }
            _ => {}
        }
    }
    r
}

/// 繰り返しの予定が、`from` から `to` までのどの日に当たるかを返す。
/// 壊れた `RRULE` を渡された場合も処理が終わるように、日を数える回数に上限を置く。
fn repeats(start: NaiveDate, r: &Rule, from: NaiveDate, to: NaiveDate) -> Vec<NaiveDate> {
    let mut out = Vec::new();
    let mut seen = 0u32;
    // 表示する範囲の最初の日から数え、上限を 4,000 日とする（依頼 679）。古い予定も、今の月に表示するためである。
    // `COUNT` がある場合は、回数を数えるために開始日から数え、上限を 40,000 日とする。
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
                // 隔週の判定は、週の始まりの日どうしの差で行う。週番号は、年が変わると 1 に戻るためである。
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
                    // 「第何何曜日」で決める毎月の繰り返し（`BYDAY=2MO`）を判定する。
                    // 月の初めから数えた番号と、月の終わりから数えた番号（`-1` は最後）の両方と比べる。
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

/// 読み取り中の 1 件の予定（BEGIN:VEVENT から END:VEVENT まで）。
#[derive(Default)]
struct VEvent {
    title: String,
    place: String,
    start: Option<(NaiveDate, Option<NaiveTime>)>,
    end: Option<NaiveDate>,
    till: Option<NaiveTime>,
    // 時刻つきの予定の、終わりの日（日をまたぐかの判定に使う）。
    till_day: Option<NaiveDate>,
    rrule: Option<Rule>,
    skip: Vec<NaiveDate>,
}

impl VEvent {
    /// 予定の中の 1 行（SUMMARY・DTSTART など）を読む。
    fn read(&mut self, line: &str) {
        let Some((head, value)) = line.split_once(':') else { return };
        let mut bits = head.split(';');
        let name = bits.next().unwrap_or("").to_ascii_uppercase();
        let args: Vec<&str> = bits.collect();
        match name.as_str() {
            "SUMMARY" => self.title = unescape(value),
            "LOCATION" => self.place = unescape(value),
            "DTSTART" => self.start = stamp(value, value.ends_with('Z')),
            "DTEND" => {
                let date = args.iter().any(|a| a.eq_ignore_ascii_case("VALUE=DATE"));
                if date {
                    self.end = stamp(value, false).map(|(d, _)| d);
                } else {
                    let got = stamp(value, value.ends_with('Z'));
                    self.till = got.and_then(|(_, t)| t);
                    self.till_day = got.map(|(d, _)| d);
                }
            }
            "RRULE" => self.rrule = Some(rule(value)),
            "EXDATE" => {
                for one in value.split(',') {
                    if let Some((d, _)) = stamp(one, one.ends_with('Z')) {
                        self.skip.push(d);
                    }
                }
            }
            _ => {}
        }
    }

    /// `from` から `to` までのうち、予定に当たる日を `out` に追加する。
    fn push_days(&self, from: NaiveDate, to: NaiveDate, out: &mut Vec<Event>) {
        let Some((day, at)) = self.start else { return };
        let name = if self.title.is_empty() { "（タイトルなし）".to_string() } else { self.title.clone() };
        let mut days: Vec<NaiveDate> = Vec::new();
        if let Some(r) = &self.rrule {
            days = repeats(day, r, from, to);
        } else if day >= from && day <= to {
            days.push(day);
        }
        // 終日で複数の日にまたがる予定は、すべての日に表示する。
        if at.is_none() && self.rrule.is_none() {
            if let Some(last) = self.end {
                let mut d = day;
                days.clear();
                // `DTEND` は「その日を含まない」決まりである。
                while d < last {
                    if d >= from && d <= to {
                        days.push(d);
                    }
                    let Some(next) = d.succ_opt() else { break };
                    d = next;
                }
            }
        }
        // 時刻つきで日をまたぐ予定も、終わりの日まで表示する（依頼 718 と同じ考え方）。
        // 日ごとの時刻は、amber の予定と同じ `month::spread` と `month::slot_end` で決める（依頼 807）。
        if let (Some(_), None, Some(last)) = (at, &self.rrule, self.till_day) {
            if last > day {
                for (d, at2) in crate::month::spread(day, at, last, self.till, false, from, to) {
                    if self.skip.contains(&d) {
                        continue;
                    }
                    let end = crate::month::slot_end(day, at, last, self.till, false, d).map(|_| DAY_END);
                    out.push(Event { day: d, at: at2, to: end, title: name.clone(), place: self.place.clone() });
                }
                return;
            }
        }
        for d in days {
            if self.skip.contains(&d) {
                continue;
            }
            out.push(Event {
                day: d, at, to: self.till, title: name.clone(), place: self.place.clone(),
            });
        }
    }
}

/// 1 か月分の予定を、日の早い順に返す。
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
    let mut cur: Option<VEvent> = None;
    for line in lines(text) {
        let upper = line.to_ascii_uppercase();
        if upper.starts_with("BEGIN:VEVENT") {
            cur = Some(VEvent::default());
            continue;
        }
        let Some(ev) = cur.as_mut() else { continue };
        if upper.starts_with("END:VEVENT") {
            ev.push_days(from, to, &mut out);
            cur = None;
            continue;
        }
        ev.read(&line);
    }

    out.sort_by(|a, b| {
        a.day.cmp(&b.day)
            .then(a.at.is_none().cmp(&b.at.is_none()))
            .then(a.at.cmp(&b.at))
            .then(a.title.cmp(&b.title))
    });
    out
}

/// 予定表そのものの名前（`X-WR-CALNAME`）を返す。無い場合は空を返す。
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

/// 予定表の URL を、取得できる形に変換する（依頼 725）。`webcal://` は `https://` に変える。
/// iCloud の共有リンクは `webcal://` で渡され、取得する側は `http`・`https` だけを受け付けるためである。
pub fn feed_url(text: &str) -> String {
    let t = text.trim();
    for head in ["webcals://", "webcal://"] {
        if t.len() >= head.len() && t[..head.len()].eq_ignore_ascii_case(head) {
            return format!("https://{}", &t[head.len()..]);
        }
    }
    // `https://` を省略した URL は、`page_url` が補う（依頼 736）。
    page_url(t)
}

/// 利用者が入力した URL の前後の空白を除き、省略された `https://` を補う（依頼 736・依頼 421）。
/// `://` を含む URL は、`http` を `https` に変えずに返す。予定表の URL（`feed_url`）にも使う。
pub fn page_url(text: &str) -> String {
    let t = text.trim();
    if !t.is_empty() && !t.contains("://") {
        return format!("https://{t}");
    }
    t.to_string()
}

/// 内容の見た目から、予定表のファイルかどうかを判定する。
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
BEGIN:VEVENT\r\nDTSTART:20260910T000000Z\r\nSUMMARY:長いタイトルは折り返され\r\n て届く\r\n\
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

        // 終日で複数の日にまたがる予定を、すべての日に表示することを確認する（`DTEND` の日は含まない）。
        let trip: Vec<&super::Event> = got.iter().filter(|e| e.title == "出張").collect();
        assert_eq!(trip.len(), 3, "21・22・23 の三日");
        assert!(trip.iter().all(|e| e.at.is_none()));
        assert_eq!(trip[0].day.to_string(), "2026-09-21");
        assert_eq!(trip[2].day.to_string(), "2026-09-23");

        // 毎週水曜は 2・9・16・23・30 だが、16 は EXDATE で除外されることを確認する。
        let am: Vec<String> = got.iter().filter(|e| e.title == "朝会")
            .map(|e| e.day.to_string()).collect();
        assert_eq!(am, vec!["2026-09-02", "2026-09-09", "2026-09-23", "2026-09-30"]);

        // 折り返されたタイトルがつながっていることを確認する。
        assert!(got.iter().any(|e| e.title == "長いタイトルは折り返されて届く"),
            "{:?}", got.iter().map(|e| &e.title).collect::<Vec<_>>());
    }

    /// 隔週の繰り返しが、年をまたいでもずれないことを確認する。
    /// 週番号の差で判定すると、年が変わる 1 月にずれるためである。
    #[test]
    fn 隔週の繰り返しが年をまたいでも続く() {
        let text = "BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART:20251217T090000Z\n\
RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=WE\nSUMMARY:隔週\nEND:VEVENT\nEND:VCALENDAR\n";
        let got: Vec<String> = super::month(text, 2026, 1).iter()
            .map(|e| e.day.to_string()).collect();
        // 12 月 17 日から 2 週ごとに数え、12 月 31 日・1 月 14 日・1 月 28 日に当たる。
        assert_eq!(got, vec!["2026-01-14", "2026-01-28"], "{got:?}");
    }

    /// 時刻つきで日をまたぐ予定も、終わりの日まで並ぶことを確認する（依頼 718 と同じ考え方）。
    /// 始まりの日は始まりの時刻、間の日は時刻なし、終わりの日は終わりの時刻で表示する。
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
        // 始まりの日は、日の終わりまで描く（依頼 807・C-024）。
        assert_eq!(show("研修"), vec!["2026-12-01 09:00 23:59", "2026-12-02 - -", "2026-12-03 17:00 -"]);
        assert_eq!(show("夜勤"), vec!["2026-12-05 22:00 23:59", "2026-12-06 02:00 -"]);
        assert_eq!(super::end_text(super::DAY_END), "24:00");
        // 1 日で終わる予定は、従来どおり終わりの時刻を持つことを確認する。
        assert_eq!(show("打ち合わせ"), vec!["2026-12-10 10:00 11:30"]);
    }

    /// 毎月「第何何曜日」の繰り返しが、指定した曜日に並ぶことを確認する（RFC 5545 の `BYDAY=2MO`）。
    /// `BYDAY` を読み取らないと、開始日と同じ日付に並び、曜日が月ごとに変わるためである。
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
        // 「日」で決める毎月の繰り返しは、従来どおりであることを確認する。
        assert_eq!(one("FREQ=MONTHLY"), vec!["2026-12-09"]);
    }

    /// `webcal://` の URL を `https://` に変換することを確認する（依頼 725）。
    #[test]
    fn webcal_の_url_は_https_に読み替える() {
        assert_eq!(super::feed_url("webcal://p01-caldav.icloud.com/published/2/abc"),
                   "https://p01-caldav.icloud.com/published/2/abc");
        assert_eq!(super::feed_url("  WEBCAL://example.com/a.ics \n"), "https://example.com/a.ics");
        assert_eq!(super::feed_url("webcals://example.com/a.ics"), "https://example.com/a.ics");
        // `https://` を省略しても受け付けることを確認する（依頼 736）。
        assert_eq!(super::feed_url("example.com/a.ics"), "https://example.com/a.ics");
        assert_eq!(super::feed_url("  calendar.google.com/x/basic.ics"), "https://calendar.google.com/x/basic.ics");
        // ほかの形はそのまま返すことを確認する（http を https に変換しない）。
        assert_eq!(super::feed_url("http://example.com/a.ics"), "http://example.com/a.ics");
        assert_eq!(super::feed_url("https://calendar.google.com/x/basic.ics"),
                   "https://calendar.google.com/x/basic.ics");
    }

    /// Web のページの URL も、`https://` を省略して入力できることを確認する。
    #[test]
    fn ページの_url_も_https_を補う() {
        assert_eq!(super::page_url("example.com/a"), "https://example.com/a");
        assert_eq!(super::page_url("  www.example.co.jp/記事?id=1 \n"), "https://www.example.co.jp/記事?id=1");
        assert_eq!(super::page_url("http://example.com/a"), "http://example.com/a");
        assert_eq!(super::page_url("https://example.com/a"), "https://example.com/a");
        // 空の入力に `https://` だけを返さないことを確認する。
        assert_eq!(super::page_url("   "), "");
    }

    /// `UNTIL` も `COUNT` も無い毎日の繰り返しでも、処理が終わることを確認する。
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
    // 依頼 679: 何年も前から繰り返している予定が、今の月にも表示されることを確認する。
    fn cal(dtstart: &str, rrule: &str) -> String {
        format!("BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:x\r\nDTSTART;VALUE=DATE:{dtstart}\r\nRRULE:{rrule}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
    }

    #[test]
    fn 昔からの繰り返しが今の月に出る() {
        assert_eq!(super::month(&cal("19900101", "FREQ=YEARLY"), 2026, 1).len(), 1);
        let weekly = super::month(&cal("20140106", "FREQ=WEEKLY"), 2026, 10);
        assert_eq!(weekly.len(), 4, "2026年10月の月曜は4回");
        // `COUNT` がある場合は、開始日から数える。3 回で終わった繰り返しは、今の月には表示されない。
        assert!(super::month(&cal("20200101", "FREQ=YEARLY;COUNT=3"), 2026, 1).is_empty());
        assert_eq!(super::month(&cal("20200101", "FREQ=YEARLY;COUNT=10"), 2026, 1).len(), 1);
    }
}
