//! チームの予定の CSV を読み込み、人ごとに並べる予定を作成する（依頼 471）。列の決まりは docs/team-csv.ja.md にある。
//! 見出しの名前と日時の書き方はツールごとの違いを受け付け、読めない行は飛ばす。詳しい説明: docs/source-notes.ja.md

use chrono::{NaiveDate, NaiveTime, TimeZone};

/// CSV の 1 行から作成した、誰かの予定。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// 人ごとの行に表示する名前。
    pub who: String,
    /// 人ごとの行をまとめるときのキー。表示名は、改姓や全角半角の違いで一致しない場合があるためである。
    /// CSV にメールアドレスが無い場合は、表示名を入れる。
    pub mail: String,
    pub day: String,
    /// `None` の場合は終日である。
    pub at: Option<String>,
    pub to: Option<String>,
    pub title: String,
    pub place: String,
    /// `busy` / `tentative` / `oof` / `workingElsewhere` など。色に使う。
    pub show: String,
    /// 件名や内容が非公開の予定かを表す。「読み取れなかった」場合と、画面の表示を分けるためである。
    pub shut: bool,
}

/// 人ごとの行に表示する 1 人。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Who {
    pub name: String,
    pub mail: String,
}

/// 1 つの CSV を読み込んだ結果。
#[derive(Debug, Clone, Default)]
pub struct Team {
    /// CSV を書き出した時刻。画面に表示し、利用者が、いつの時点の予定かを判断できるようにする。
    pub fetched: String,
    pub people: Vec<Who>,
    pub plans: Vec<Plan>,
}

/// 指定した月の予定を読み込む。人の一覧は、指定した月に予定が無い人も含めて返す。
/// 行が表示されないと、書き出しの漏れなのか、予定が無いのかを区別できないためである。
pub fn of(text: &str, year: i32, month: u32) -> Team {
    let mut got = all(text);
    let want = format!("{year:04}-{month:02}");
    got.plans.retain(|p| p.day.starts_with(&want));
    got
}

/// すべての予定を読み込む。
pub fn all(text: &str) -> Team {
    let rows = rows(text);
    let Some(head) = rows.first() else {
        return Team::default();
    };
    let cols = Columns::find(head);
    // 人を表す列が無い場合は、何も返さない。全員の予定が、1 人分の行にまとまるのを防ぐためである。
    if cols.who.is_none() && cols.mail.is_none() {
        return Team::default();
    }
    let mut out = Team::default();
    // 重複の判定に使うキー（人, `uid`, 開始の日時）。`uid` が空の場合は件名を使う。
    // 繰り返しの予定と、チームの会議は `uid` が同じため、開始の日時と人もキーに含める。
    let mut said: std::collections::HashSet<(String, String, String)> =
        std::collections::HashSet::new();
    for row in rows.iter().skip(1) {
        if out.fetched.is_empty() {
            out.fetched = cols.get(row, cols.fetched).to_string();
        }
        // 人の一覧には、予定を追加する前に登録する。「空き時間」と取り消しだけの人も、行を表示するためである。
        if let Some(w) = cols.person(row) {
            if !out.people.iter().any(|x| x.mail == w.mail) {
                out.people.push(w);
            }
        }
        let Some(made) = cols.plans(row) else { continue };
        for p in made {
            let uid = cols.get(row, cols.uid).to_string();
            let key = (
                p.mail.clone(),
                if uid.is_empty() { p.title.clone() } else { uid },
                format!("{} {}", p.day, p.at.clone().unwrap_or_default()),
            );
            if !said.insert(key) {
                continue;
            }
            out.plans.push(p);
        }
    }
    out.people.sort_by(|a, b| a.name.cmp(&b.name));
    out.plans.sort_by(|a, b| {
        a.mail
            .cmp(&b.mail)
            .then(a.day.cmp(&b.day))
            .then(a.at.cmp(&b.at))
            .then(a.title.cmp(&b.title))
    });
    out
}

/// 見出しの行から、どの列が何の項目かを判定する。
struct Columns {
    who: Option<usize>,
    mail: Option<usize>,
    fetched: Option<usize>,
    uid: Option<usize>,
    gone: Option<usize>,
    shut: Option<usize>,
    title: Option<usize>,
    from: Option<usize>,
    from_day: Option<usize>,
    from_at: Option<usize>,
    till: Option<usize>,
    till_day: Option<usize>,
    till_at: Option<usize>,
    place: Option<usize>,
    whole: Option<usize>,
    show: Option<usize>,
}

/// 見出しを比較しやすい形にする。大文字を小文字にし、空白と記号を取り除く。
/// 「開始日時」「開始 日時」や、「Start Time」「start_time」を、同じ列として扱うためである。
fn plain(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace() && *c != '_' && *c != '-' && *c != '　' && *c != '\u{feff}')
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn hit(head: &[String], names: &[&str]) -> Option<usize> {
    let flat: Vec<String> = head.iter().map(|h| plain(h)).collect();
    // 完全に一致する見出しを先に探す。部分一致だけで探すと、「開始」を探す際に「開始日」が一致するためである。
    for n in names {
        if let Some(i) = flat.iter().position(|h| h == n) {
            return Some(i);
        }
    }
    None
}

/// 日と時刻が別の列に分かれている形式かを判定する。
/// 日の列（「開始日」）が別にある場合は、「開始時刻」を時刻だけの列として扱う。
fn pair(
    head: &[String],
    one: &[&str],
    day: &[&str],
    at: &[&str],
) -> (Option<usize>, Option<usize>, Option<usize>) {
    let day = hit(head, day);
    let mut one = hit(head, one);
    let mut clock = hit(head, at);
    if day.is_some() {
        // 「開始日」がある場合は、「開始時刻」を時刻の列とする。
        if clock.is_none() {
            clock = one;
        }
        if clock == one {
            one = None;
        }
    } else {
        // 日の列が無い場合は、時刻だけの列は使えない。
        clock = None;
    }
    (one, day, clock)
}

impl Columns {
    fn find(head: &[String]) -> Self {
        let (from, from_day, from_at) = pair(
            head,
            &[
                "start", "開始", "開始日時", "開始時刻", "starttime", "startdatetime",
                "startsat", "from", "begin",
            ],
            &["開始日", "startdate", "startday"],
            &["開始時刻", "開始時間", "starttime", "starttimeofday"],
        );
        let (till, till_day, till_at) = pair(
            head,
            &[
                "end", "終了", "終了日時", "終了時刻", "endtime", "enddatetime",
                "endsat", "to", "finish",
            ],
            &["終了日", "enddate", "endday"],
            &["終了時刻", "終了時間", "endtime", "endtimeofday"],
        );
        Self {
            from,
            from_day,
            from_at,
            till,
            till_day,
            till_at,
            who: hit(
                head,
                &[
                    "owner", "名前", "氏名", "表示名", "担当", "担当者", "社員", "メンバー",
                    "人", "ユーザー", "ユーザー名", "name", "displayname", "username",
                    "user", "member", "person", "calendar", "ownername",
                ],
            ),
            // 人ごとの行をまとめるときのキーの列（列の決まりの `owner_mail`）。
            mail: hit(
                head,
                &[
                    "ownermail", "owner_mail", "メール", "メールアドレス", "mail", "email",
                    "emailaddress", "upn", "userprincipalname", "address",
                ],
            ),
            fetched: hit(head, &["fetchedat", "取得時刻", "取得日時", "asof", "updatedat"]),
            uid: hit(head, &["uid", "icaluid", "id", "eventid", "識別子"]),
            // 取り消された予定は、予定として扱わない。
            gone: hit(head, &["cancelled", "canceled", "iscancelled", "取消", "取り消し"]),
            shut: hit(head, &["sensitivity", "公開範囲", "秘密度"]),
            title: hit(
                head,
                &["件名", "予定", "予定名", "タイトル", "内容", "subject", "title", "summary"],
            ),
            place: hit(head, &["場所", "会議室", "location", "place", "room", "where"]),
            whole: hit(
                head,
                &["終日", "終日イベント", "allday", "isallday", "alldayevent", "wholeday"],
            ),
            show: hit(
                head,
                &["公開方法", "状態", "予定の状態", "showas", "status", "freebusy", "busystatus"],
            ),
        }
    }

    fn get<'a>(&self, row: &'a [String], at: Option<usize>) -> &'a str {
        at.and_then(|i| row.get(i)).map(|s| s.trim()).unwrap_or("")
    }

    /// 行が誰の予定かを返す。予定として表示しない行（「空き時間」など）でも返す。
    fn person(&self, row: &[String]) -> Option<Who> {
        let who = self.get(row, self.who);
        let mail = self.get(row, self.mail);
        if who.is_empty() && mail.is_empty() {
            return None;
        }
        Some(Who {
            name: if who.is_empty() { mail.to_string() } else { who.to_string() },
            mail: if mail.is_empty() { who.to_string() } else { mail.to_string() },
        })
    }

    /// 1 行から、日ごとに 1 件ずつ予定を作成する。
    /// 複数の日にまたがる終日の予定を、最初の日だけでなく、すべての日に表示するためである。
    fn plans(&self, row: &[String]) -> Option<Vec<Plan>> {
        let who = self.get(row, self.who);
        let mail = self.get(row, self.mail);
        if who.is_empty() && mail.is_empty() {
            return None;
        }
        // 取り消された予定は除く。
        if yes(self.get(row, self.gone)) {
            return None;
        }
        // 「空き時間」の予定は除く。誰が空いているかを確認する表で、予定がある時間と区別できなくなるためである。
        let show = plain(self.get(row, self.show));
        if show == "free" || show == "空き時間" || show == "空き" {
            return None;
        }

        // 終日かどうかを先に判定する。終日の日付を時差で変換すると、前日にずれるためである。
        let said = plain(self.get(row, self.whole));
        let flagged = match said.as_str() {
            "true" | "1" | "yes" | "はい" | "○" | "真" => Some(true),
            "false" | "0" | "no" | "いいえ" => Some(false),
            _ => None,
        };
        let float = flagged == Some(true);
        let start = self.moment(row, self.from, self.from_day, self.from_at, float)?;
        let end = self.moment(row, self.till, self.till_day, self.till_at, float);
        let whole = flagged.unwrap_or(start.1.is_none());

        let title = self.get(row, self.title);
        let shut = matches!(
            plain(self.get(row, self.shut)).as_str(),
            "private" | "confidential" | "personal"
        );
        // 件名の無い予定には、「非公開」か「件名なし」と表示する。
        // 予定があることを示すためで、「空」という語は、空き時間と読めるため使わない。
        let title = if !title.is_empty() {
            title.to_string()
        } else if shut {
            "非公開".to_string()
        } else {
            "件名なし".to_string()
        };

        let one = |day: chrono::NaiveDate, at: Option<String>, to: Option<String>| Plan {
            who: if who.is_empty() { mail.to_string() } else { who.to_string() },
            mail: if mail.is_empty() { who.to_string() } else { mail.to_string() },
            day: day.format("%Y-%m-%d").to_string(),
            at,
            to,
            title: title.clone(),
            place: self.get(row, self.place).to_string(),
            show: show.clone(),
            shut,
        };

        if whole {
            // 終わりの日は含めない。1 日の終日の予定は、翌日の 0 時を終わりとして書き出されるためである。
            let mut out = Vec::new();
            let last = end.map(|e| e.0).unwrap_or(start.0);
            let mut d = start.0;
            while d < last && out.len() < 400 {
                out.push(one(d, None, None));
                d = d.succ_opt()?;
            }
            if out.is_empty() {
                out.push(one(start.0, None, None));
            }
            return Some(out);
        }

        let to = end.and_then(|e| {
            // 日をまたぐ場合は、始まりの日の 24:00 までとする。
            // 翌日の時刻を終わりにすると、終わりが始まりより前になり、枠を描けないためである。
            if e.0 == start.0 {
                e.1.map(clock)
            } else if e.0 > start.0 {
                Some("24:00".to_string())
            } else {
                None
            }
        });
        Some(vec![one(start.0, start.1.map(clock), to)])
    }

    /// 日時を 1 つ読み取る。日時が 1 つの列にある形式と、日と時刻が別の列にある形式の両方を読む。
    /// 日本語版 Outlook は、日と時刻を別の列に書き出す。
    fn moment(
        &self,
        row: &[String],
        one: Option<usize>,
        day: Option<usize>,
        at: Option<usize>,
        float: bool,
    ) -> Option<(NaiveDate, Option<NaiveTime>)> {
        let both = self.get(row, one);
        if !both.is_empty() {
            return read(both, float);
        }
        let d = self.get(row, day);
        if d.is_empty() {
            return None;
        }
        let t = self.get(row, at);
        if t.is_empty() {
            return read(d, float);
        }
        read(&format!("{d} {t}"), float)
    }
}

/// 「はい」と書いてあるかを判定する。書き方はツールによって異なる。
fn yes(s: &str) -> bool {
    matches!(plain(s).as_str(), "true" | "1" | "yes" | "はい" | "○" | "真")
}

fn clock(t: NaiveTime) -> String {
    t.format("%H:%M").to_string()
}

/// 日時の文字列を読み取る。タイムゾーン付きの日時は、端末のローカル時刻に変換する。
/// Graph の初期設定は協定世界時（UTC）のため、変換しないと 10 時の会議が 1 時に並ぶ。
pub fn moment(text: &str) -> Option<(NaiveDate, Option<NaiveTime>)> {
    read(text, false)
}

/// `float` が真の場合は、時差を無視して、書いてある日付を返す。
/// 終日の予定の日付を変換すると、前日にずれるためである。
fn read(text: &str, float: bool) -> Option<(NaiveDate, Option<NaiveTime>)> {
    let s = text.trim().trim_matches('"').trim();
    if s.is_empty() {
        return None;
    }
    // タイムゾーンの部分を切り離す。
    let (body, shift) = split_shift(s);
    let body = body.trim();
    let (dpart, tpart) = match body.find(['T', 't', ' ']) {
        Some(i) if body.len() > i + 1 => (&body[..i], body[i + 1..].trim()),
        _ => (body, ""),
    };
    let date = date(dpart)?;
    let time = if tpart.is_empty() { None } else { time(tpart) };

    match (if float { None } else { shift }, time) {
        (Some(off), Some(t)) => {
            let naive = date.and_time(t);
            let there = chrono::FixedOffset::east_opt(off)?.from_local_datetime(&naive).single()?;
            let here = there.with_timezone(&chrono::Local).naive_local();
            Some((here.date(), Some(here.time())))
        }
        _ => Some((date, time)),
    }
}

/// 末尾の `Z` や `+09:00` を切り離して、秒に変換する。
fn split_shift(s: &str) -> (&str, Option<i32>) {
    if let Some(rest) = s.strip_suffix(['Z', 'z']) {
        return (rest, Some(0));
    }
    let b = s.as_bytes();
    // `+09:00` / `-0500` / `+09`
    for cut in [6usize, 5, 3] {
        if b.len() > cut {
            let i = b.len() - cut;
            let sign = b[i] as char;
            if sign != '+' && sign != '-' {
                continue;
            }
            // 日付の `-` と間違えないように、前に時刻があることを条件にする。
            if !s[..i].contains(':') {
                continue;
            }
            let tail = &s[i + 1..];
            let digits: String = tail.chars().filter(|c| c.is_ascii_digit()).collect();
            if digits.len() != 4 && digits.len() != 2 {
                continue;
            }
            let h: i32 = digits[..2].parse().ok().unwrap_or(0);
            let m: i32 = if digits.len() == 4 { digits[2..].parse().ok().unwrap_or(0) } else { 0 };
            let secs = (h * 60 + m) * 60;
            return (&s[..i], Some(if sign == '-' { -secs } else { secs }));
        }
    }
    (s, None)
}

fn date(s: &str) -> Option<NaiveDate> {
    let parts: Vec<&str> = s.split(['-', '/', '.', '年', '月']).filter(|p| !p.is_empty()).collect();
    let parts: Vec<&str> = parts.iter().map(|p| p.trim_end_matches('日')).collect();
    if parts.len() < 3 {
        return None;
    }
    let a: i32 = parts[0].trim().parse().ok()?;
    let b: u32 = parts[1].trim().parse().ok()?;
    let c: u32 = parts[2].trim().parse().ok()?;
    // 4 桁の数字を年とする。「月/日/年」（アメリカ式）と「年/月/日」（日本式）を、年の位置で区別する。
    if parts[0].trim().len() == 4 || a > 31 {
        NaiveDate::from_ymd_opt(a, b, c)
    } else {
        NaiveDate::from_ymd_opt(c as i32, a as u32, b)
    }
}

fn time(s: &str) -> Option<NaiveTime> {
    let low = s.to_ascii_lowercase();
    let pm = low.contains("pm") || s.contains("午後");
    let am = low.contains("am") || s.contains("午前");
    let body: String = s
        .chars()
        .map(|c| if c == '時' || c == '分' { ':' } else { c })
        .filter(|c| c.is_ascii_digit() || *c == ':')
        .collect();
    let parts: Vec<&str> = body.split(':').filter(|p| !p.is_empty()).collect();
    if parts.is_empty() {
        return None;
    }
    let mut h: u32 = parts[0].parse().ok()?;
    let m: u32 = parts.get(1).and_then(|p| p.parse().ok()).unwrap_or(0);
    let sec: u32 = parts.get(2).and_then(|p| p.parse().ok()).unwrap_or(0);
    if pm && h < 12 {
        h += 12;
    }
    if am && h == 12 {
        h = 0;
    }
    NaiveTime::from_hms_opt(h, m, sec)
}

/// CSV を行と列に分ける。引用符の中の区切り文字と改行は、区切りとして扱わない。
/// 件名にカンマが入る場合に、後ろの列がずれるのを防ぐためである。
fn rows(text: &str) -> Vec<Vec<String>> {
    let sep = guess(text);
    let mut out: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut cell = String::new();
    let mut inside = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if inside {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    cell.push('"');
                } else {
                    inside = false;
                }
            } else {
                cell.push(c);
            }
            continue;
        }
        match c {
            '"' => inside = true,
            _ if c == sep => row.push(std::mem::take(&mut cell)),
            '\r' => {}
            '\n' => {
                row.push(std::mem::take(&mut cell));
                if row.iter().any(|f| !f.trim().is_empty()) {
                    out.push(std::mem::take(&mut row));
                } else {
                    row.clear();
                }
            }
            _ => cell.push(c),
        }
    }
    row.push(cell);
    if row.iter().any(|f| !f.trim().is_empty()) {
        out.push(row);
    }
    // 先頭の BOM を取り除く。
    if let Some(first) = out.first_mut() {
        if let Some(cell) = first.first_mut() {
            *cell = cell.trim_start_matches('\u{feff}').to_string();
        }
    }
    out
}

/// 区切り文字を判定する。Excel で開いて保存し直すと、タブ区切りになる環境があるためである。
fn guess(text: &str) -> char {
    let head = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let commas = head.matches(',').count();
    let tabs = head.matches('\t').count();
    let semis = head.matches(';').count();
    if tabs > commas && tabs >= semis {
        '\t'
    } else if semis > commas {
        ';'
    } else {
        ','
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = "名前,件名,開始,終了,場所\n";

    /// 列の決まりの v0.1 のサンプル（`cancelled` の列がある形）が、そのまま読み込めることを確認する。
    /// 失敗した場合は、書き出す側との決まりが食い違っている。
    const DEAL: &str = "\u{feff}fetched_at,owner,owner_mail,start,end,all_day,subject,location,show_as,sensitivity,cancelled,organizer,uid\r\n2026-09-10T08:15:00+09:00,山田 武,yamada.takeshi@example.co.jp,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,false,週次定例,会議室A,busy,normal,false,鈴木 一郎,040000008200E00074C5B7101A82E008\r\n2026-09-10T08:15:00+09:00,山田 武,yamada.takeshi@example.co.jp,2026-09-11T00:00:00+09:00,2026-09-12T00:00:00+09:00,true,終日出張,,oof,normal,false,,040000008200E00074C5B7101A82E009\r\n2026-09-10T08:15:00+09:00,鈴木 一郎,suzuki.ichiro@example.co.jp,2026-09-10T14:00:00+09:00,2026-09-10T15:00:00+09:00,false,,,busy,private,false,,040000008200E00074C5B7101A82E00A\r\n";

    /// `+09:00` の時刻を、端末のローカル時刻で返す（依頼 551・依頼 471）。
    /// 期待値を「10:00」と固定すると、CI の Windows（UTC）のように、日本時間でない環境で失敗するためである。
    fn 東京の(h: u32, m: u32) -> chrono::DateTime<chrono::Local> {
        use chrono::TimeZone;
        chrono::FixedOffset::east_opt(9 * 3600)
            .unwrap()
            .with_ymd_and_hms(2026, 9, 10, h, m, 0)
            .unwrap()
            .with_timezone(&chrono::Local)
    }

    /// 列の決まり（`docs/team-csv.ja.md`）の v0.3 のサンプルが、そのまま読み込めることを確認する。
    /// v0.1 と異なり、`cancelled` の列が無く、`organizer` は表示名である。
    const DEAL3: &str = "\u{feff}fetched_at,owner,owner_mail,start,end,all_day,subject,location,show_as,sensitivity,organizer,uid\r\n2026-09-10T08:15:00+09:00,山田 武,yamada.takeshi@example.co.jp,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,false,週次定例,会議室A,busy,normal,鈴木 一郎,040000008200E00074C5B7101A82E008\r\n2026-09-10T08:15:00+09:00,山田 武,yamada.takeshi@example.co.jp,2026-09-11T00:00:00+09:00,2026-09-12T00:00:00+09:00,true,終日出張,,oof,normal,,040000008200E00074C5B7101A82E009\r\n2026-09-10T08:15:00+09:00,鈴木 一郎,suzuki.ichiro@example.co.jp,2026-09-10T14:00:00+09:00,2026-09-10T15:00:00+09:00,false,,,busy,private,,040000008200E00074C5B7101A82E00A\r\n";

    #[test]
    fn v03_の形が取り決めどおり読める() {
        let got = of(DEAL3, 2026, 9);
        assert_eq!(got.fetched, "2026-09-10T08:15:00+09:00", "いつ時点かを出す");
        assert_eq!(got.people.len(), 2, "二人");
        assert_eq!(got.plans.len(), 3, "取消の列が無くても、三件そのまま");
        let 始 = 東京の(10, 0);
        let one = got.plans.iter().find(|p| p.title == "週次定例").unwrap();
        assert_eq!(one.at.as_deref(), Some(始.format("%H:%M").to_string().as_str()));
        assert_eq!(one.mail, "yamada.takeshi@example.co.jp", "鍵はメール");
        let hidden = got.plans.iter().find(|p| p.shut).unwrap();
        assert_eq!(hidden.title, "非公開", "件名が見えなくても、予定はある");
    }

    /// 同じ会議が、出席者の人数分残ることを確認する（v0.3 のキー）。
    /// 会議は、出席者全員の予定表に同じ `uid` と開始で登録されるため、重複を判定するキーに人を含める。
    #[test]
    fn 同じ会議は出席者全員に残る() {
        let csv = "owner,owner_mail,start,end,subject,uid\n                   山田 武,a@x.jp,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,週次定例,U1\n                   鈴木 一郎,b@x.jp,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,週次定例,U1\n                   佐藤 花子,c@x.jp,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,週次定例,U1\n                   山田 武,a@x.jp,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,週次定例,U1\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.people.len(), 3, "三人");
        assert_eq!(got.plans.len(), 3, "同じ人の同じ行だけを重ねる（三人ぶんは残す）");
        let mut who: Vec<&str> = got.plans.iter().map(|p| p.mail.as_str()).collect();
        who.sort();
        assert_eq!(who, vec!["a@x.jp", "b@x.jp", "c@x.jp"]);
    }

    #[test]
    fn 取り決めた形が取り決めどおり読める() {
        let got = of(DEAL, 2026, 9);
        assert_eq!(got.fetched, "2026-09-10T08:15:00+09:00", "いつ時点かを出す");
        assert_eq!(got.people.len(), 2, "二人");
        assert_eq!(got.plans.len(), 3);

        let 始 = 東京の(10, 0);
        let 終 = 東京の(11, 0);
        let weekly = got.plans.iter().find(|p| p.title == "週次定例").unwrap();
        assert_eq!(weekly.day, 始.format("%Y-%m-%d").to_string(), "時刻つきは現地時刻の日");
        assert_eq!(weekly.at.as_deref(), Some(始.format("%H:%M").to_string().as_str()));
        assert_eq!(weekly.to.as_deref(), Some(終.format("%H:%M").to_string().as_str()));
        assert_eq!(weekly.place, "会議室A");
        assert_eq!(weekly.mail, "yamada.takeshi@example.co.jp", "鍵はメール");
        assert_eq!(weekly.show, "busy");

        let tabi = got.plans.iter().find(|p| p.title == "終日出張").unwrap();
        assert_eq!(tabi.day, "2026-09-11");
        assert_eq!(tabi.at, None, "終日は時刻を持たない");
        assert_eq!(tabi.show, "oof");

        // 件名が公開されていない予定。
        let hidden = got.plans.iter().find(|p| p.shut).unwrap();
        assert_eq!(hidden.title, "非公開");
        assert_eq!(hidden.who, "鈴木 一郎");
    }

    /// 人ごとの行を、表示名ではなくメールアドレスでまとめることを確認する。
    /// 「山田 武」と「山田武」のように書き方が異なっても、行は 1 つになる。
    #[test]
    fn 同じ人を二通りに書いても一つの列になる() {
        let csv = "owner,owner_mail,subject,start,end\n                   山田 武,a@example.jp,朝会,2026-09-10T09:00:00+09:00,2026-09-10T09:30:00+09:00\n                   山田武,a@example.jp,夕会,2026-09-10T17:00:00+09:00,2026-09-10T17:30:00+09:00\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.people.len(), 1);
        assert_eq!(got.plans.len(), 2);
    }

    /// 同じ行が 2 回あっても、1 回だけ表示することを確認する。
    /// 繰り返しの予定は、`uid` が同じでも開始が異なるため、すべて残る。
    #[test]
    fn 重複行は落とすが_繰り返しの予定は落とさない() {
        let csv = "owner_mail,subject,start,end,uid\n                   a@x.jp,定例,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,U1\n                   a@x.jp,定例,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,U1\n                   a@x.jp,定例,2026-09-17T10:00:00+09:00,2026-09-17T11:00:00+09:00,U1\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.plans.len(), 2, "同じ回は一つ、次の回は残る");
    }

    /// 取り消された予定は、予定として扱わないことを確認する。
    #[test]
    fn 取り消された予定は_その日を埋めない() {
        let csv = "owner,subject,start,end,cancelled\n                   山田,消えた会議,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,true\n                   山田,ある会議,2026-09-10T13:00:00+09:00,2026-09-10T14:00:00+09:00,false\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.plans.len(), 1);
        assert_eq!(got.plans[0].title, "ある会議");
    }

    /// 複数の日にまたがる終日の予定を、すべての日に表示することを確認する。
    #[test]
    fn 複数日にまたがる終日予定は_どの日にも出る() {
        let csv = "owner,subject,start,end,all_day\n                   山田,出張,2026-09-10T00:00:00+09:00,2026-09-13T00:00:00+09:00,true\n";
        let got = of(csv, 2026, 9);
        let days: Vec<&str> = got.plans.iter().map(|p| p.day.as_str()).collect();
        assert_eq!(days, vec!["2026-09-10", "2026-09-11", "2026-09-12"],
                   "終わりの日は入らない（Graph も ICS もこの数え方）");
    }

    /// 終日の日付を、時差で変換しないことを確認する。変換すると、環境によって前日に表示されるためである。
    #[test]
    fn 終日予定は日付を保つ() {
        let csv = "owner,subject,start,end,all_day\n                   山田,休み,2026-09-10T00:00:00+09:00,2026-09-11T00:00:00+09:00,true\n";
        assert_eq!(of(csv, 2026, 9).plans[0].day, "2026-09-10");
    }

    #[test]
    fn 素の形式を読める() {
        let csv = format!(
            "{HEAD}山田 太郎,定例,2026-09-10 10:00,2026-09-10 11:00,会議室A\n\
             鈴木 花子,面談,2026-09-10 13:30,2026-09-10 14:00,\n"
        );
        let got = of(&csv, 2026, 9);
        assert_eq!(got.plans.len(), 2);
        assert_eq!(got.people.len(), 2);
        let one = got.plans.iter().find(|p| p.who == "山田 太郎").unwrap();
        assert_eq!(one.at.as_deref(), Some("10:00"));
        assert_eq!(one.to.as_deref(), Some("11:00"));
        assert_eq!(one.place, "会議室A");
    }

    /// 件名にカンマが入っても、後ろの列がずれないことを確認する。
    #[test]
    fn 件名の中のカンマで列がずれない() {
        let csv = format!("{HEAD}山田,\"定例、および報告\",2026-09-10 10:00,2026-09-10 11:00,A\n");
        let got = of(&csv, 2026, 9);
        assert_eq!(got.plans.len(), 1);
        assert_eq!(got.plans[0].title, "定例、および報告");
        assert_eq!(got.plans[0].place, "A");
    }

    /// 引用符の中の改行と、引用符の中の `""` を確認する。
    #[test]
    fn 引用符の中の改行は_新しい行ではない() {
        let csv = format!("{HEAD}山田,\"一行目\n二行目\",2026-09-10 10:00,,\n山田,\"\"\"引用\"\"\",2026-09-11 09:00,,\n");
        let got = of(&csv, 2026, 9);
        assert_eq!(got.plans.len(), 2);
        assert!(got.plans.iter().any(|p| p.title == "一行目\n二行目"));
        assert!(got.plans.iter().any(|p| p.title == "\"引用\""));
    }

    /// UTC の時刻を、端末のローカル時刻に変換することを確認する（Graph の初期設定は UTC）。
    #[test]
    fn utc_の時刻はローカル時刻になる() {
        let got = of(&format!("{HEAD}山田,朝会,2026-09-10T01:00:00Z,2026-09-10T02:00:00Z,\n"), 2026, 9);
        let same = of(&format!("{HEAD}山田,朝会,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,\n"), 2026, 9);
        assert_eq!(got.plans[0].at, same.plans[0].at);
        assert_eq!(got.plans[0].day, same.plans[0].day);
    }

    /// 時差の無い日時は、そのまま読み込むことを確認する（変換すると二重にずれるため）。
    #[test]
    fn タイムゾーンの無い時刻はそのまま() {
        let csv = format!("{HEAD}山田,朝会,2026-09-10T10:00:00,2026-09-10T11:00:00,\n");
        assert_eq!(of(&csv, 2026, 9).plans[0].at.as_deref(), Some("10:00"));
    }

    /// 日と時刻が別の列に分かれている形式（日本語版 Outlook の書き出し）を確認する。
    #[test]
    fn 日付と時刻が別の列でも読める() {
        let csv = "表示名,件名,開始日,開始時刻,終了日,終了時刻,終日イベント\n\
                   山田,定例,2026/09/10,10:00:00,2026/09/10,11:30:00,FALSE\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.plans[0].at.as_deref(), Some("10:00"));
        assert_eq!(got.plans[0].to.as_deref(), Some("11:30"));
    }

    /// アメリカ式の `9/10/2026` と、午前・午後の表記を確認する。
    #[test]
    fn 米国式の形式も読める() {
        let csv = "Name,Subject,Start Time,End Time,Location,All day event\n\
                   Yamada,Sync,9/10/2026 1:00:00 PM,9/10/2026 2:00:00 PM,Room,FALSE\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.plans[0].day, "2026-09-10");
        assert_eq!(got.plans[0].at.as_deref(), Some("13:00"));
        assert_eq!(got.plans[0].to.as_deref(), Some("14:00"));
    }

    /// 件名が空欄の予定にも、文言を表示することを確認する。件名を非公開にして書き出す会社があるためである。
    /// 文言に「空」は使わない（「空き時間」と読めるため）。
    #[test]
    fn 件名の無い予定でも何か言う() {
        let csv = format!("{HEAD}山田,,2026-09-10 10:00,2026-09-10 11:00,\n");
        assert_eq!(of(&csv, 2026, 9).plans[0].title, "件名なし");
    }

    /// 「空き時間」は空いているという意味のため、表示しないことを確認する。
    #[test]
    fn 空き時間は予定ではない() {
        let csv = "名前,件名,開始,終了,公開方法\n\
                   山田,あき,2026-09-10 10:00,2026-09-10 11:00,Free\n\
                   山田,会議,2026-09-10 13:00,2026-09-10 14:00,Busy\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.plans.len(), 1);
        assert_eq!(got.plans[0].title, "会議");
    }

    /// 空き時間と取り消しだけの人も、人ごとの行を持つことを確認する。
    /// 行が表示されないと、書き出しの漏れなのか、予定が無いのかを区別できないためである。
    #[test]
    fn 空き時間しか無い人にも列ができる() {
        let csv = "名前,件名,開始,終了,公開方法,cancelled\n\
                   山田,会議,2026-09-10 13:00,2026-09-10 14:00,Busy,false\n\
                   佐藤,あき,2026-09-10 10:00,2026-09-10 11:00,Free,false\n\
                   鈴木,消えた,2026-09-10 10:00,2026-09-10 11:00,Busy,true\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.plans.len(), 1);
        let names: Vec<&str> = got.people.iter().map(|w| w.name.as_str()).collect();
        assert!(names.contains(&"佐藤"), "空いている人の段が消えた");
        assert!(names.contains(&"鈴木"), "取り消しだけの人の段が消えた");
    }

    /// 日をまたぐ予定を、始まりの日の 24:00 で区切ることを確認する。
    #[test]
    fn 日付をまたぐ予定は_その日の終わりで止まる() {
        let csv = format!("{HEAD}山田,夜勤,2026-09-10 22:00,2026-09-11 06:00,\n");
        assert_eq!(of(&csv, 2026, 9).plans[0].to.as_deref(), Some("24:00"));
    }

    /// 人を表す列が無い場合は、何も返さないことを確認する。
    #[test]
    fn 人の列が無ければ何も出ない() {
        let csv = "件名,開始,終了\n定例,2026-09-10 10:00,2026-09-10 11:00\n";
        assert!(of(csv, 2026, 9).plans.is_empty());
    }

    /// 読めない行は飛ばし、読める行は表示することを確認する。1 行のせいで全部が表示されなくなることは無い。
    #[test]
    fn 壊れた行が_ほかの行を巻き添えにしない() {
        let csv = format!("{HEAD}山田,こわれ,いつか,,\n山田,定例,2026-09-10 10:00,,\n");
        let got = of(&csv, 2026, 9);
        assert_eq!(got.plans.len(), 1);
        assert_eq!(got.plans[0].title, "定例");
    }

    /// タブ区切り（Excel で開いて保存し直すと、タブ区切りになる環境がある）を確認する。
    #[test]
    fn タブ区切りも読める() {
        let csv = "名前\t件名\t開始\t終了\n山田\t定例\t2026-09-10 10:00\t2026-09-10 11:00\n";
        assert_eq!(of(csv, 2026, 9).plans.len(), 1);
    }

    /// 先頭の BOM によって、1 つ目の見出しが読めなくならないことを確認する（列の決まりでは BOM ありとしている）。
    #[test]
    fn bom_があっても最初の列は隠れない() {
        let csv = format!("\u{feff}{HEAD}山田,定例,2026-09-10 10:00,,\n");
        assert_eq!(of(&csv, 2026, 9).plans.len(), 1);
    }

    /// ほかの月の予定は表示しないことを確認する。
    #[test]
    fn ほかの月は入らない() {
        let csv = format!("{HEAD}山田,先月,2026-08-31 10:00,,\n山田,今月,2026-09-01 10:00,,\n");
        let got = of(&csv, 2026, 9);
        assert_eq!(got.plans.len(), 1);
        assert_eq!(got.plans[0].title, "今月");
    }

    /// 空の CSV でも失敗しないことを確認する（置き換えの途中の CSV を読むと、空になることがある）。
    #[test]
    fn 空のシートでも落ちない() {
        assert!(of("", 2026, 9).plans.is_empty());
        assert!(of("fetched_at,owner,start\n", 2026, 9).plans.is_empty());
    }
}
