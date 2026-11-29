//! **人ごとに並べる予定表を、CSV から読み込む**（依頼 471）。
//!
//! 会社の Outlook は、外部から読み取れる形式を提供していない（ICS も
//! 書き出せず、Graph も利用できない）。そこで、**別のツールが 30 分ごとに書き出す
//! 1 つの CSV** を読み込む。amber は取得しに行かず、置いてあるファイルを読み込むだけである。
//!
//! 列の決まりは `docs/team-csv.ja.md`（書き出す側と決めたもの）にある。
//! ただし、**その形式だけを読み込むようには作らない。** 見出しの名前も日時の
//! 書き方もツールによって異なるため。読めるものは読み込み、読めない行は通知せずに
//! 飛ばす。1 行のせいで、その日の全員の予定が表示されなくなるほうがはるかに困るため。

use chrono::{NaiveDate, NaiveTime, TimeZone};

/// CSV の 1 行から作成した、誰かの予定。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    /// 人ごとの行に表示する名前。
    pub who: String,
    /// **人を照合するためのキー。** 表示名は同姓・改姓・全角半角の違いで一致しないことがあるため、
    /// 人ごとの行をまとめるときはこのキーを使う（無い場合は表示名で代用する）。
    pub mail: String,
    pub day: String,
    /// `None` の場合は終日である。
    pub at: Option<String>,
    pub to: Option<String>,
    pub title: String,
    pub place: String,
    /// `busy` / `tentative` / `oof` / `workingElsewhere` など。色に使う。
    pub show: String,
    /// **内容が公開されていない。** 件名が非公開であるという意味で、
    /// 「読み取れなかった」とは異なるため、表示を変える。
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
    /// **いつ時点のデータか。** CSV は 30 分ごとに置き換わるため、この時刻を
    /// 表示しないと、古いデータを現在の予定だと誤解するため。
    pub fetched: String,
    pub people: Vec<Who>,
    pub plans: Vec<Plan>,
}

/// その月の分を読み込む。
///
/// **人ごとの行を表示するかどうかは、その月に予定があるかどうかで決めない。** 予定の無い
/// 週の人の行が表示されないと、その人だけ書き出せていないのか、本当に予定が無い
/// のかを区別できないため。CSV に現れる人は、予定が無くても行を持つ。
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
    // **人の列が無い場合は、人ごとに並べられないため何も返さない。** ほかの列が見つかって
    // いても返さない。全員が「（名前なし）」の 1 行にまとまるほうが困るため。
    if cols.who.is_none() && cols.mail.is_none() {
        return Team::default();
    }
    let mut out = Team::default();
    // **同じ予定を 2 回表示しない。** 置き換えの途中の CSV を読んだり、書き出す側が
    // 2 回実行したりすると、同じ行が並ぶため。繰り返しの予定は回ごとに展開されて
    // いるため、`uid` だけで重複を判定すると回が消える。開始の日時と組にして判定する。
    let mut said: std::collections::HashSet<(String, String, String)> =
        std::collections::HashSet::new();
    for row in rows.iter().skip(1) {
        if out.fetched.is_empty() {
            out.fetched = cols.get(row, cols.fetched).to_string();
        }
        // **人ごとの行は、予定を追加する前に作成する。** その人の CSV の行が「空き時間」と
        // 取り消しだけだった週に人ごとの行が表示されないと、書き出せていないのか
        // 本当に予定が無いのかを画面から区別できないため。この表でいちばん知りたいのが
        // 「空いているかどうか」である。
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

/// 見出しを比較しやすい形に正規化する。**大文字小文字の違い・空白・記号を取り除く。**
/// 「開始日時」「開始 日時」「Start Time」「start_time」は同じ列として扱うため。
fn plain(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace() && *c != '_' && *c != '-' && *c != '　' && *c != '\u{feff}')
        .flat_map(|c| c.to_lowercase())
        .collect()
}

fn hit(head: &[String], names: &[&str]) -> Option<usize> {
    let flat: Vec<String> = head.iter().map(|h| plain(h)).collect();
    // **完全に一致するものを先に探す。** 「開始」と「開始日」が両方あるとき、
    // 前から順に部分一致で探すと、「開始日」が「開始」に一致してしまうため。
    for n in names {
        if let Some(i) = flat.iter().position(|h| h == n) {
            return Some(i);
        }
    }
    None
}

/// 日と時刻が**別の列に分かれている**形式を判定する。
///
/// 「開始時刻」の意味はツールによって異なる。1 つの列に日時をまとめて書く
/// ツールもあれば、日本語版 Outlook のように「開始日」と組で時刻だけを書く
/// ツールもある。**「開始日」が別にある場合は、時刻の列を時刻だけの列**として扱う。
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
            // **人を照合するためのキー。** 表示名は一致しないことがあるため、人ごとの行をまとめるときは
            // このキー（列の決まりの `owner_mail`）を使う。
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

    /// その行が誰の予定かを返す。**予定として表示するかどうかとは別に判定する。**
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

    /// 1 行から、**日ごとに 1 件ずつ**予定を作成する。
    ///
    /// 終日の予定は複数の日にまたがることがあり、最初の日にだけ表示すると、
    /// 3 日間の出張が初日にしか表示されず、表の上では「2 日目からは在席している」と
    /// 読めてしまうため。
    fn plans(&self, row: &[String]) -> Option<Vec<Plan>> {
        let who = self.get(row, self.who);
        let mail = self.get(row, self.mail);
        if who.is_empty() && mail.is_empty() {
            return None;
        }
        // **取り消された予定は、予定として扱わない。** 残すと、取り消されたはずの
        // 会議のせいで一日が埋まっているように見えるため。
        if yes(self.get(row, self.gone)) {
            return None;
        }
        // **「空き時間」は表示しない。** 本人が「空いています」と登録している
        // ものを予定として並べると、誰が空いているかを確認するための表が、
        // その部分で読めなくなるため。
        let show = plain(self.get(row, self.show));
        if show == "free" || show == "空き時間" || show == "空き" {
            return None;
        }

        // 終日かどうかを**先に**決める。終日の日付は、どこで読んでも
        // その日である。時差で変換すると、日をまたいで前日にずれるため。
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
        // **件名の無い予定にも、何かを表示する。** 件名を非公開にして書き出す会社が
        // ある。件名が空欄の予定は、押下できない模様にしか見えないため。
        //
        // 「公開されていない」と「読み取れなかった」は異なるため、文言も
        // 分ける。**どちらも「空」とは書かない。** 直前の処理で「空き時間」
        // を除外しているため、同じ文言を使うと「空いている」と読めてしまう。
        // ここで予定が表示されるということは、**予定はある**ということである。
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
            // **終わりの日は含めない。** 1 日の終日予定は、翌日の
            // 0 時が終わりとして書き出されるため（Graph も ICS もこの数え方である）。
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
            // **日をまたぐ場合は、その日の終わりまでとする。** 翌朝の時刻をそのまま
            // 終わりの時刻にすると、予定の表示が上に向かって伸びてしまうため。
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

    /// 日時を 1 つ読み取る。**1 つの列にまとまっている形式と、日と時刻が別の
    /// 列に分かれている形式**（日本語版 Outlook の書き出しはこちら）の両方に対応する。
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

/// 日時の文字列を読み取る。
///
/// **タイムゾーン付きの日時は、端末のローカル時刻に変換する。** Graph が返すのは初期設定で
/// 協定世界時（UTC）のため、変換しないと 10 時の会議が午前 1 時に並ぶ。一目で分かる
/// 誤りではなく、「何となく時刻がずれている」という形で現れるため、気づきにくい。
pub fn moment(text: &str) -> Option<(NaiveDate, Option<NaiveTime>)> {
    read(text, false)
}

/// `float` が真の場合は、**時差を無視してそのままの日付を取得する。** 終日の
/// 予定はどこで読んでもその日であり、変換すると前日にずれるため。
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
    // **4 桁のほうを年とする。** アメリカ式の `9/10/2026` と日本式の `2026/9/10`
    // は、どちらも 3 つの数字の組であるため、年がどちらにあるかで区別する。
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

/// CSV を表の形式に変換する。
///
/// **引用符の中の区切り文字と改行を、区切りとして扱わない。** 件名に読点が入る
/// のは普通のことで（「定例、および…」）、そこで列がずれると、その行
/// から先のすべての列が 1 つずつ横にずれる。気づきにくい不具合の代表例である。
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

/// 区切り文字を判定する。**タブ区切りの CSV もある。** Excel で開いて
/// 保存し直すと、タブ区切りになる環境があるため。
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

    /// 列の決まり（`docs/team-csv.ja.md`）のサンプルが、そのまま読み込めることを確認する。
    /// **この試験が失敗した場合は、書き出す側との決まりが食い違っている。**
    const DEAL: &str = "\u{feff}fetched_at,owner,owner_mail,start,end,all_day,subject,location,show_as,sensitivity,cancelled,organizer,uid\r\n2026-09-10T08:15:00+09:00,山田 武,yamada.takeshi@example.co.jp,2026-09-10T10:00:00+09:00,2026-09-10T11:00:00+09:00,false,週次定例,会議室A,busy,normal,false,鈴木 一郎,040000008200E00074C5B7101A82E008\r\n2026-09-10T08:15:00+09:00,山田 武,yamada.takeshi@example.co.jp,2026-09-11T00:00:00+09:00,2026-09-12T00:00:00+09:00,true,終日出張,,oof,normal,false,,040000008200E00074C5B7101A82E009\r\n2026-09-10T08:15:00+09:00,鈴木 一郎,suzuki.ichiro@example.co.jp,2026-09-10T14:00:00+09:00,2026-09-10T15:00:00+09:00,false,,,busy,private,false,,040000008200E00074C5B7101A82E00A\r\n";

    /// `+09:00` の時刻を、**端末のローカル時刻で**表す（依頼 551）。
    ///
    /// 期待値を「10:00」と書くと、**日本時間の環境でしか成功しない試験**になる。
    /// 時刻つきの予定は現地時刻に変換する決まり（依頼 471）のため、UTC の環境で
    /// 読み込めば 01:00 が正しい。CI は Windows で試験を実行し、その環境は UTC であるため、
    /// 期待値を固定すると CI で失敗する。
    fn 東京の(h: u32, m: u32) -> chrono::DateTime<chrono::Local> {
        use chrono::TimeZone;
        chrono::FixedOffset::east_opt(9 * 3600)
            .unwrap()
            .with_ymd_and_hms(2026, 9, 10, h, m, 0)
            .unwrap()
            .with_timezone(&chrono::Local)
    }

    /// **v0.3 のサンプルが、そのまま読み込めること**を確認する。
    ///
    /// `docs/team-csv.ja.md` のサンプルそのものである。v0.1 からの変更点は 3 つで、
    /// **`cancelled` の列が無くなり**、`organizer` は表示名になり、開始と終了は
    /// 最初からローカル時刻になった。列が無くなっても失敗しないことを、
    /// 上の v0.1 の試験とは**別に**確認する。片方だけが成功する場合があるため。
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

    /// **同じ会議が、出席者の人数分残ること**を確認する（v0.3 のキー）。
    ///
    /// チームの会議は出席者全員の予定表に**同じ識別子・同じ開始**で登録される
    /// （実際のデータでは 2,218 件のうち 1,009 件がこれに当たる）。`uid` と開始だけで重複を判定すると、
    /// **その会議が 1 人分しか残らない。** 人ごとの行に並べる表のため、
    /// キーには人が必要である。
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

    /// **人ごとの行は、表示名ではなくメールアドレスでまとめる**ことを確認する。同じ人が
    /// 「山田 武」「山田武」で書き出されても、行は 1 つになる。
    #[test]
    fn 同じ人を二通りに書いても一つの列になる() {
        let csv = "owner,owner_mail,subject,start,end\n                   山田 武,a@example.jp,朝会,2026-09-10T09:00:00+09:00,2026-09-10T09:30:00+09:00\n                   山田武,a@example.jp,夕会,2026-09-10T17:00:00+09:00,2026-09-10T17:30:00+09:00\n";
        let got = of(csv, 2026, 9);
        assert_eq!(got.people.len(), 1);
        assert_eq!(got.plans.len(), 2);
    }

    /// **同じ行が 2 回あっても、2 回は表示しない**ことを確認する。置き換えの途中の CSV を読むと
    /// 同じ行が 2 回現れる。ただし、**繰り返しの予定は `uid` が同じで開始が異なる**ため、
    /// `uid` だけで重複を判定すると回が消える。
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

    /// **複数の日にまたがる終日の予定は、日ごとに表示する**ことを確認する。最初の日にだけ表示すると、
    /// 3 日間の出張が初日にしか表示されず、2 日目からは在席しているように読めるため。
    #[test]
    fn 複数日にまたがる終日予定は_どの日にも出る() {
        let csv = "owner,subject,start,end,all_day\n                   山田,出張,2026-09-10T00:00:00+09:00,2026-09-13T00:00:00+09:00,true\n";
        let got = of(csv, 2026, 9);
        let days: Vec<&str> = got.plans.iter().map(|p| p.day.as_str()).collect();
        assert_eq!(days, vec!["2026-09-10", "2026-09-11", "2026-09-12"],
                   "終わりの日は入らない（Graph も ICS もこの数え方）");
    }

    /// **終日の日付は、時差で変換しない**ことを確認する。変換すると、どこで読むかによって前日に
    /// ずれ、1 日の出張が前日に表示されるため。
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

    /// **件名に読点が入っても、列がずれない**ことを確認する。ずれると、その行から
    /// 先のすべての列が 1 つずつ横にずれるため。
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

    /// **UTC の時刻は、端末のローカル時刻に変換する**ことを確認する（Graph の初期設定は UTC）。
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

    /// 日と時刻が**別の列**に分かれている形式（日本語版 Outlook の書き出し）を確認する。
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

    /// 件名を非公開にして書き出す会社があるため、件名を空欄のまま表示しないことを確認する。
    /// **「空」とは書かない**（「空き時間」と誤解されるため）。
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

    /// **1 日中予定が無い人も、人ごとの行を持つ**ことを確認する。行が表示されないと、書き出せて
    /// いないのか本当に予定が無いのかを、画面から区別できないため。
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

    /// 日をまたぐ予定は、**その日の終わりで区切る**ことを確認する。翌朝の時刻をそのまま
    /// 終わりの時刻にすると、予定の表示が上に向かって伸びるため。
    #[test]
    fn 日付をまたぐ予定は_その日の終わりで止まる() {
        let csv = format!("{HEAD}山田,夜勤,2026-09-10 22:00,2026-09-11 06:00,\n");
        assert_eq!(of(&csv, 2026, 9).plans[0].to.as_deref(), Some("24:00"));
    }

    /// **人の列が無い場合は、何も表示しない**ことを確認する。全員が 1 行にまとまるほうが困るため。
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
