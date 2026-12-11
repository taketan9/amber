//! **1 か月分の予定**を返す（依頼 453）。
//!
//! カレンダーの画面が必要とするのは「この月の、どの日に、何があるか」だけである。
//! それを 1 回の呼び出しで返す。
//!
//! # 対象は、amber が既に扱っている項目だけ
//!
//! 対象は front matter の `remind:`（1 回だけ）と `repeat:`（繰り返し）だけである。
//! **語彙を増やさない。** 「ノートに日付を書くと予定になる」という仕組みが既にあるため、
//! カレンダーはそれを表示する画面とする。外部のカレンダー（Outlook など）は
//! この結果に**追加する**形で扱い、この関数が返す形は変えない。
//!
//! # ノートの予定も一緒に返す
//!
//! 予定表とノートが別のアプリでは実現できないことを実現するのが、この画面の
//! 目的である。ノートに書いた予定が、予定表の予定の隣に並ぶ。

use chrono::Datelike;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

/// 1 回読み込んだノートについて、メモリに保持しておく内容。
///
/// **月を切り替えるたびにすべてを読み直さない**（依頼 470）。2 万件のノートで測定すると
/// 1 回 415 ミリ秒かかり、ボタンを押下するたびにその時間がかかるため。ファイルの更新日時と
/// 大きさが変わっていなければ、前に読み込んだ内容をそのまま使う。
///
/// **ディスクには保存しない。** `.amber/` はフォルダと一緒に同期されるため、
/// そこに索引を置くと、別の端末で古い索引を読み込むことになるため。エンジンが
/// 動いているあいだだけ、メモリに保持する。
#[derive(Clone)]
struct Known {
    when: u64,
    size: u64,
    title: String,
    plan: crate::note::Remind,
}

fn seen() -> &'static Mutex<HashMap<std::path::PathBuf, Known>> {
    static SEEN: OnceLock<Mutex<HashMap<std::path::PathBuf, Known>>> = OnceLock::new();
    SEEN.get_or_init(|| Mutex::new(HashMap::new()))
}

/// ファイルが変更されたかを判定するための値（更新日時と長さ）を取得する。
///
/// **更新日時は秒より細かい単位で比較する。** 秒までしか比較しないと、同じ 1 秒の
/// あいだに書き換えて長さも変わらなかったノートを、変更されていないと
/// 判定するため。その場合、1 文字だけ修正したタイトルが、月の表に古いまま表示される。
fn mark(at: &std::path::Path) -> Option<(u64, u64)> {
    let m = std::fs::metadata(at).ok()?;
    let when = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    Some((when, m.len()))
}

/// **書き込まれたばかりのファイルは、保持した内容を使わない**（依頼 552）。
///
/// 判定に使う値は「更新日時と長さ」だが、**更新日時の精度はファイルシステムによって異なる**:
///
/// - NTFS の時刻はシステム時計の刻み（約 15ms）でしか進まない
/// - HFS+ は 1 秒、FAT は 2 秒の精度である
///
/// そのため、同じ刻みのあいだに**同じ長さで**書き換えると、判定に使う値がまったく
/// 変わらず、修正したタイトルが古いまま表示され続ける（たとえば Windows の NTFS）。
///
/// この場合を区別する方法が無いため、**新しすぎるタイムスタンプのファイルは常に読み直す。** git も
/// 「racily clean」と呼んで同じ処理をしている。読み直すのは「直前に
/// 書き込まれた数件」だけなので、保持による効果（2 万件で 415ms → 58ms）は残る。
const GRACE: u64 = 2_000_000_000;

fn now_nanos() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0)
}

/// 始まりの**次の日**から終わりの日まで（依頼 700）の日付を返す。
///
/// 始まりの日は呼び出し側が既に並べているため、ここでは返さない。
/// `until` が無い場合・始まりより前の場合・同じ日の場合は、何も返さない。
/// **100 日で打ち切る。** 書き間違いで `until: 2099-01-01` と入力されても、
/// 月の表が何万行にもならないようにするため。
fn spans(start: chrono::NaiveDate, until: Option<chrono::NaiveDate>,
         from: chrono::NaiveDate, to: chrono::NaiveDate) -> Vec<chrono::NaiveDate> {
    let Some(last) = until else { return Vec::new() };
    let mut out = Vec::new();
    let mut d = start;
    for _ in 0..100 {
        let Some(next) = d.succ_opt() else { break };
        if next > last {
            break;
        }
        d = next;
        if d >= from && d <= to {
            out.push(d);
        }
    }
    out
}

/// 端末の予定表の予定を、日ごとに並べる（RQ-F-CAL-09・依頼 718）。
///
/// **ノートの予定（`of`）と同じ決まりで並べる。** 始まりの日は始まりの時刻、
/// 2 日目から先は時刻なし、終わる日は終わりの時刻とし、最大 100 日とする。終日の予定は、
/// どの日も時刻なしとする。
///
/// iPhone 版（`Phone.swift`）と Mac のツール（`amber-cal.swift`）が、この関数を使って並べる。
/// 並べ方を 3 か所に書くと食い違いが起き、たとえば時刻つきで日をまたぐ予定
/// （夜勤の 22:00〜翌 2:00、時刻を入れた旅行）が、始まりの日にしか表示されなくなるため。
///
/// **真夜中ちょうどに終わる予定（22:00〜24:00）は、前の日で終わったものとして
/// 扱う。** 次の日に「00:00」の予定が 1 つ表示されるのは誤りであるため。
pub fn spread(start: chrono::NaiveDate, start_at: Option<chrono::NaiveTime>,
              end: chrono::NaiveDate, end_at: Option<chrono::NaiveTime>, all_day: bool,
              from: chrono::NaiveDate, to: chrono::NaiveDate)
              -> Vec<(chrono::NaiveDate, Option<chrono::NaiveTime>)> {
    let midnight = chrono::NaiveTime::from_hms_opt(0, 0, 0);
    let (end, end_at) = if !all_day && end > start && end_at == midnight {
        (end.pred_opt().unwrap_or(end), None)
    } else {
        (end, end_at)
    };
    let mut out = Vec::new();
    if start >= from && start <= to {
        out.push((start, if all_day { None } else { start_at }));
    }
    for d in spans(start, Some(end), from, to) {
        let at = if !all_day && d == end { end_at } else { None };
        out.push((d, at));
    }
    out
}

/// 週と日の表で、その日の予定をどこまで描くか（`HH:MM`）を返す（依頼 751・807・C-024）。
///
/// 時刻つきで日をまたぐ予定の始まりの日は、その日の終わり（`24:00`）まで描く。その日のうちに終わりが
/// 無い予定を30分で描くと、短い予定に見えるためである。その日のうちに終わる予定は終わりの時刻を返す。
/// 終日の予定と、始まりの日以外の日は `None` を返す（描く高さは呼び出し側の初期値になる）。
pub fn slot_end(start: chrono::NaiveDate, start_at: Option<chrono::NaiveTime>,
                end: chrono::NaiveDate, end_at: Option<chrono::NaiveTime>, all_day: bool,
                day: chrono::NaiveDate) -> Option<String> {
    if all_day || start_at.is_none() || day != start {
        return None;
    }
    if end > start {
        return Some("24:00".to_string());
    }
    end_at.map(|t| t.format("%H:%M").to_string())
}

/// 予定を登録してよいかを確認する（依頼 728・753）。登録できない場合は、画面に表示する文を返す。
///
/// 日付は `YYYY-MM-DD`、時刻は `HH:MM` の文字列のまま比較する（どちらも桁が
/// そろっているため、文字列の順がそのまま時刻の順になる）。
///
/// * **夜をまたぐ予定（22:00〜翌 02:00）も登録できる。** 終わりの日が後であれば、
///   時刻の前後は問わない
/// * **「いつまで」が始まりの日より前の場合は登録できない。** 通知せずに登録すると、予定表には
///   1 日だけの予定として登録され、ノートには逆順の `until:` が残るため
///
/// この判定はデスクトップ版と iPhone 版の両方が使う。2 つの画面で決まりが異なると、
/// 同じ予定が片方の画面でだけ登録できてしまうため。
pub fn form_check(title: &str, all_day: bool, start: &str, till: &str,
                  day: &str, last_day: &str) -> Option<&'static str> {
    if title.trim().is_empty() {
        return Some("タイトルを入れてください");
    }
    if !all_day && start.is_empty() {
        return Some("開始の時刻を選んでください（終日なら「終日」にチェックを）");
    }
    if !all_day && till.is_empty() {
        return Some("終了の時刻を選んでください");
    }
    if last_day < day {
        return Some("「いつまで」は開始の日より後にしてください");
    }
    if !all_day && last_day == day && till <= start {
        return Some("終了は開始より後にしてください");
    }
    None
}

/// その日にある予定 1 件。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Slot {
    pub day: chrono::NaiveDate,
    /// 時刻。終日の予定と、日付だけのノートは `None`。
    pub at: Option<chrono::NaiveTime>,
    pub title: String,
    /// 元のノートのパス（押下したときに開くノート）。
    pub path: String,
    pub kind: Kind,
    /// その予定の色の名前（依頼 702・front matter の `color:`）。無い場合は `None`。
    pub color: Option<String>,
    /// 同期している全員の端末に通知するか（依頼 701・front matter の `alarm-who: 全員`）。
    pub alarm_all: bool,
}

/// 予定の種類。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// `remind: 2026-09-10 09:00` の形の、1 回だけの予定。
    Once,
    /// `repeat: weekly wed 09:00` の形の繰り返しのうち、その月に当たる回。
    Repeat,
}

impl Kind {
    pub fn word(self) -> &'static str {
        match self {
            Kind::Once => "once",
            Kind::Repeat => "repeat",
        }
    }
}

fn first_of(year: i32, month: u32) -> Option<chrono::NaiveDate> {
    chrono::NaiveDate::from_ymd_opt(year, month, 1)
}

fn last_of(year: i32, month: u32) -> Option<chrono::NaiveDate> {
    let (y, m) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
    chrono::NaiveDate::from_ymd_opt(y, m, 1)?.pred_opt()
}

/// 繰り返しの予定が、この月のどの日に当たるかを返す。
///
/// **`due_since` は使わない。** `due_since` は「アプリを使っていない間に過ぎた回」を数える
/// 関数で、上限も `last:` も必要とする。この関数で求めるのは「未来も含めて、
/// この月のどの日か」であり、求めるものが異なるため。
fn lands(every: crate::note::Every, from: chrono::NaiveDate, to: chrono::NaiveDate)
    -> Vec<chrono::NaiveDate>
{
    let mut out = Vec::new();
    let mut d = from;
    while d <= to {
        let hit = match every {
            crate::note::Every::Daily => true,
            crate::note::Every::Weekly(w) => d.weekday().num_days_from_monday() == w,
            // 31 日は、短い月では最後の日とする（`due_on` と同じ結果）。
            crate::note::Every::Monthly(day) => {
                d.day() == day.min(last_of(d.year(), d.month()).map(|l| l.day()).unwrap_or(28))
            }
        };
        if hit {
            out.push(d);
        }
        let Some(next) = d.succ_opt() else { break };
        d = next;
    }
    out
}

/// 1 か月分の予定を、日の早い順に返す。
pub fn of(rows: &[crate::survey::Row], year: i32, month: u32) -> Vec<Slot> {
    let (Some(from), Some(to)) = (first_of(year, month), last_of(year, month)) else {
        return Vec::new();
    };
    let mut out: Vec<Slot> = Vec::new();
    // **現在時刻は 1 回だけ取得する**（依頼 552）。ノートごとに取得すると、処理している
    // あいだに時刻が進み、同じ 1 回の処理の中で、保持した内容を使うかどうかの判定が食い違うため。
    let here = now_nanos();

    for r in rows {
        if r.is_dir {
            continue;
        }
        let name = r.path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let low = name.to_lowercase();
        if !(low.ends_with(".md") || low.ends_with(".markdown")) {
            continue;
        }
        // **変わっていなければ、読み直さない**（依頼 470）。
        let now = mark(&r.path);
        let mut store = seen().lock().ok();
        let cached = store.as_ref().and_then(|m| m.get(&r.path)).cloned().filter(|k| {
            // **更新日時が新しすぎる場合は、保持した内容を使わない**（依頼 552）。精度の低い時計では、
            // 同じ刻みのあいだの書き換えを区別できないため。
            now.is_some_and(|(w, z)| k.when == w && k.size == z && here.saturating_sub(w) >= GRACE)
        });
        let known = match cached {
            Some(k) => k,
            None => {
                // **ファイルは 1 回だけ読み込む。** タイトルも予定も、同じ先頭の行から読み取る。
                // ノートの一覧と同じ保持内容を使う（同じ先頭の行から作成したもの・依頼 693）。
                let Some((note, plan)) = crate::note::remembered_full(r) else { continue };
                let k = Known {
                    when: now.map(|(w, _)| w).unwrap_or(0),
                    size: now.map(|(_, z)| z).unwrap_or(0),
                    title: if note.title.is_empty() {
                        name.trim_end_matches(".md").to_string()
                    } else {
                        note.title.clone()
                    },
                    plan,
                };
                if let Some(m) = store.as_mut() {
                    // 保持する件数に上限を設ける。非常に多くのノートを走査した
                    // 場合は、いったんすべて破棄して保持し直す。
                    if m.len() > 50_000 {
                        m.clear();
                    }
                    m.insert(r.path.clone(), k.clone());
                }
                k
            }
        };
        drop(store);
        let path = r.path.to_string_lossy().into_owned();
        let title = known.title.clone();

        // **作成した日にノートを並べない**（依頼 735・本人が決めた）。
        // カレンダーに並べるのは予定だけとする。作成した日にも「ノート」として
        // 並べると、予定と区別しにくいため。

        let plan = &known.plan;
        if let Some(once) = plan.once {
            let d = once.date();
            if d >= from && d <= to {
                out.push(Slot { day: d, at: Some(once.time()), title: title.clone(),
                                path: path.clone(), kind: Kind::Once,
                                color: plan.color.clone(), alarm_all: plan.alarm_all });
            }
            // **日をまたぐ予定は、終わりの日まで並べる**（依頼 700）。始まった日だけに表示すると、
            // 2 日目を表示している人には何も予定が無いように見えるため。
            // **2 日目から先には時刻を付けない。** 付けると「毎日 22 時から」と
            // 読めるため。終わる日の時刻だけは、終わりの時刻として表示する。
            for d in spans(d, plan.until, from, to) {
                let at = if Some(d) == plan.until { plan.until_at } else { None };
                out.push(Slot { day: d, at, title: title.clone(),
                                path: path.clone(), kind: Kind::Once,
                                color: plan.color.clone(), alarm_all: plan.alarm_all });
            }
        }
        // **時刻の無い 1 回だけの予定（終日）も、その日に表示する。**
        // 表示しないと、予定表を使えない端末で「終日」を登録した予定が、
        // カレンダーのどこにも表示されないため。
        if let Some(d) = plan.day {
            if d >= from && d <= to {
                out.push(Slot { day: d, at: None, title: title.clone(),
                                path: path.clone(), kind: Kind::Once,
                                color: plan.color.clone(), alarm_all: plan.alarm_all });
            }
            for d2 in spans(d, plan.until, from, to) {
                out.push(Slot { day: d2, at: None, title: title.clone(),
                                path: path.clone(), kind: Kind::Once,
                                color: plan.color.clone(), alarm_all: plan.alarm_all });
            }
        }
        if let Some((every, h, m)) = plan.every {
            let at = chrono::NaiveTime::from_hms_opt(h, m, 0);
            for d in lands(every, from, to) {
                out.push(Slot { day: d, at, title: title.clone(),
                                path: path.clone(), kind: Kind::Repeat,
                                color: plan.color.clone(), alarm_all: plan.alarm_all });
            }
        }
    }

    // 日の順に並べる。同じ日の場合は時刻の早い順とし、時刻の無い予定は後ろに並べる。
    out.sort_by(|a, b| {
        a.day.cmp(&b.day)
            .then(a.at.is_none().cmp(&b.at.is_none()))
            .then(a.at.cmp(&b.at))
            .then(a.title.cmp(&b.title))
    });
    out
}

#[cfg(test)]
mod tests {
    fn walk(root: &std::path::Path) -> Vec<crate::survey::Row> {
        let stop = std::sync::atomic::AtomicBool::new(false);
        let limits = crate::survey::Limits { depth: 4, rows: 200, hidden: false, ..Default::default() };
        crate::survey::survey(root, limits, &stop).rows
    }

    /// 依頼 728・753。デスクトップ版と iPhone 版が同じ決まりで登録を拒否することを確認する。
    #[test]
    fn 予定の登録は_夜をまたぐなら通し_いつまでが前なら断る() {
        let ok = |all, a, b, day, last| super::form_check("会議", all, a, b, day, last);
        assert_eq!(ok(false, "09:00", "10:00", "2026-11-28", "2026-11-28"), None);
        assert_eq!(ok(false, "22:00", "02:00", "2026-11-28", "2026-11-29"), None, "夜をまたぐ");
        assert_eq!(ok(false, "22:00", "02:00", "2026-11-28", "2026-11-28"),
                   Some("終了は開始より後にしてください"));
        assert_eq!(ok(false, "10:00", "10:00", "2026-11-28", "2026-11-28"),
                   Some("終了は開始より後にしてください"), "同じ時刻も断る");
        assert_eq!(ok(true, "", "", "2026-11-28", "2026-11-27"),
                   Some("「いつまで」は開始の日より後にしてください"));
        assert_eq!(ok(true, "", "", "2026-11-28", "2026-11-30"), None, "終日の何日間");
        assert_eq!(ok(false, "", "", "2026-11-28", "2026-11-28"),
                   Some("開始の時刻を選んでください（終日なら「終日」にチェックを）"));
        assert_eq!(ok(false, "09:00", "", "2026-11-28", "2026-11-28"),
                   Some("終了の時刻を選んでください"));
        assert_eq!(super::form_check("  ", true, "", "", "2026-11-28", "2026-11-28"),
                   Some("タイトルを入れてください"));
    }

    /// 依頼 718。端末の予定表の予定も、ノートと同じ決まりで並ぶことを確認する。
    #[test]
    fn 端末の予定も_日をまたぐと終わりの日まで並び_あいだは時刻なし() {
        let d = |s: &str| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let t = |s: &str| chrono::NaiveTime::parse_from_str(s, "%H:%M").ok();
        let (from, to) = (d("2026-11-01"), d("2026-11-30"));
        let show = |v: Vec<(chrono::NaiveDate, Option<chrono::NaiveTime>)>| -> Vec<String> {
            v.into_iter().map(|(day, at)| format!("{} {}", day,
                at.map(|x| x.format("%H:%M").to_string()).unwrap_or_else(|| "-".into()))).collect()
        };
        // 時刻つきで 3 日にまたがる予定（始まりの日にしか表示されない不具合があった形）。
        assert_eq!(show(super::spread(d("2026-11-28"), t("09:00"), d("2026-11-30"), t("10:00"), false, from, to)),
                   ["2026-11-28 09:00", "2026-11-29 -", "2026-11-30 10:00"]);
        // 1 日で終わる予定は、1 件だけになる。
        assert_eq!(show(super::spread(d("2026-11-10"), t("14:00"), d("2026-11-10"), t("15:00"), false, from, to)),
                   ["2026-11-10 14:00"]);
        // 終日で 3 日の予定（どの日も時刻なし）。
        assert_eq!(show(super::spread(d("2026-11-02"), None, d("2026-11-04"), None, true, from, to)),
                   ["2026-11-02 -", "2026-11-03 -", "2026-11-04 -"]);
        // 真夜中ちょうどに終わる予定は、次の日に表示しない。
        assert_eq!(show(super::spread(d("2026-11-12"), t("22:00"), d("2026-11-13"), t("00:00"), false, from, to)),
                   ["2026-11-12 22:00"]);
        // 夜勤（翌朝に終わる予定）は、次の日に終わりの時刻で表示される。
        assert_eq!(show(super::spread(d("2026-11-12"), t("22:00"), d("2026-11-13"), t("02:00"), false, from, to)),
                   ["2026-11-12 22:00", "2026-11-13 02:00"]);
        // 月をまたぐ予定は、その月の分だけになる。
        assert_eq!(show(super::spread(d("2026-10-30"), t("09:00"), d("2026-11-02"), t("10:00"), false, from, to)),
                   ["2026-11-01 -", "2026-11-02 10:00"]);
        // 終わりが始まりより前の予定（壊れた予定）は、始まりの日だけになる。
        assert_eq!(show(super::spread(d("2026-11-20"), t("09:00"), d("2026-11-18"), t("10:00"), false, from, to)),
                   ["2026-11-20 09:00"]);
    }

    #[test]
    fn 日をまたぐ予定は_終わりの日まで並ぶ() {
        // 依頼 700。`remind:` が始まりで、`until:` が終わりである。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("旅行.md"),
            "---\ntitle: 家族旅行\nremind: 2026-11-02\nuntil: 2026-11-05\n---\n\n三泊四日。\n").unwrap();
        let got = super::of(&walk(root), 2026, 11);
        let days: Vec<String> = got.iter()
            .filter(|s| s.title == "家族旅行" && s.kind == super::Kind::Once)
            .map(|s| s.day.to_string())
            .collect();
        assert_eq!(days, ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05"]);
    }

    #[test]
    fn 日をまたぐ予定の_二日目から先に時刻は付かない() {
        // 時刻を付けると「毎日 22 時から」と読めるため付けない。終わる日の時刻だけ、終わりの時刻として表示する。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("当番.md"),
            "---\ntitle: 夜の当番\nremind: 2026-11-07 22:00\nuntil: 2026-11-10 02:00\n---\n\n夜。\n").unwrap();
        let got = super::of(&walk(root), 2026, 11);
        // `remind:` による行だけを確認する。この試験はノートを今日作成するため、今日が
        // 11 月の場合は「その日に書いたノート」の行も混ざる可能性があるため。
        let mine: Vec<(String, Option<String>)> = got.iter()
            .filter(|s| s.title == "夜の当番" && s.kind == super::Kind::Once)
            .map(|s| (s.day.to_string(), s.at.map(|t| t.format("%H:%M").to_string())))
            .collect();
        assert_eq!(mine, [
            ("2026-11-07".to_string(), Some("22:00".to_string())),
            ("2026-11-08".to_string(), None),
            ("2026-11-09".to_string(), None),
            ("2026-11-10".to_string(), Some("02:00".to_string())),
        ], "始まる日と終わる日だけ時刻が付き、あいだの日は付かない");
    }

    #[test]
    fn 終わりの日が遠すぎても_百日で打ち切る() {
        // 書き間違いで `until: 2099-01-01` と入力されても、月の表が何万行にもならないことを確認する。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("ずっと.md"),
            "---\ntitle: ずっと\nremind: 2026-11-01\nuntil: 2099-01-01\n---\n\n長い。\n").unwrap();
        let got = super::of(&walk(root), 2026, 11);
        let n = got.iter().filter(|s| s.title == "ずっと" && s.kind == super::Kind::Once).count();
        assert_eq!(n, 30, "十一月は三十日ぶんだけ（百日の打ち切りは翌月以降に適用される）");
        // 2 か月先は、打ち切りの分だけ件数が減る。
        let far = super::of(&walk(root), 2027, 3);
        let m = far.iter().filter(|s| s.title == "ずっと").count();
        assert_eq!(m, 0, "百日を越えた先には出ない");
    }

    #[test]
    fn 色と_全員に通知するかが_予定に乗る() {
        // 依頼 701・702。色も通知も front matter から読み取る。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("面談.md"),
            "---\ntitle: 面談\nremind: 2026-11-10 14:00\ncolor: カーマイン\nalarm: 10分前\nalarm-who: 全員\n---\n\n話す。\n").unwrap();
        std::fs::write(root.join("素.md"),
            "---\ntitle: 素のまま\nremind: 2026-11-11 09:00\n---\n\n何も書かない。\n").unwrap();
        let got = super::of(&walk(root), 2026, 11);
        // ここも `remind:` による行だけを確認する。今日書いたノートの行が先に並ぶと、
        // 色の付いていない行を取得してしまうため。
        let once = |t: &str| got.iter()
            .find(|s| s.title == t && s.kind == super::Kind::Once)
            .unwrap();
        let one = once("面談");
        assert_eq!(one.color.as_deref(), Some("カーマイン"));
        assert!(one.alarm_all);
        let bare = once("素のまま");
        assert_eq!(bare.color, None, "書いていなければ色は付かない");
        assert!(!bare.alarm_all, "書いていなければ自分だけ");
    }

    #[test]
    fn 時刻の無い一度きりは_その日に終日で出る() {
        // 20 日に作成して、23 日に通知したいノート。23 日に予定として表示されることを確認する
        // （crmaine の紹介動画の撮影で問題になった形）。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("歯医者.md"),
            "---\ntitle: 歯医者\ncreated: 2026-09-20\nremind: 2026-09-23\n---\n\n# 歯医者\n").unwrap();

        let got = super::of(&walk(root), 2026, 9);
        let once: Vec<&super::Slot> = got.iter().filter(|s| s.kind == super::Kind::Once).collect();
        assert_eq!(once.len(), 1, "予定として一つ出る: {:?}", got);
        assert_eq!(once[0].day.to_string(), "2026-09-23", "登録した日に出る");
        assert_eq!(once[0].at, None, "時刻は無い（終日）");
        // **作成した日には何も表示されないことを確認する**（依頼 735・本人が「出さない」を選んだ）。
        // カレンダーに並べるのは予定だけである。
        assert!(!got.iter().any(|s| s.day.to_string() == "2026-09-20"), "作った日に出ています: {:?}", got);
    }

    #[test]
    fn 月の予定は_単発と繰り返しを持ち_作っただけのノートは持たない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let put = |name: &str, body: &str| std::fs::write(root.join(name), body).unwrap();

        put("面談.md", "---\ntitle: 面談\ncreated: 2026-09-09\nremind: 2026-09-09 14:00\n---\n\n# 面談\n");
        put("週報.md", "---\ntitle: 週報\ncreated: 2026-08-01\nrepeat: weekly wed 09:00\n---\n\n# 週報\n");
        // 来月の予定は表示されない。
        put("来月.md", "---\ntitle: 来月\ncreated: 2026-10-02\nremind: 2026-10-02 10:00\n---\n\n# 来月\n");

        let got = super::of(&walk(root), 2026, 9);

        let once: Vec<&super::Slot> = got.iter().filter(|s| s.kind == super::Kind::Once).collect();
        assert_eq!(once.len(), 1, "一度きりは一つだけ");
        assert_eq!(once[0].title, "面談");
        assert_eq!(once[0].day.to_string(), "2026-09-09");
        assert_eq!(once[0].at.unwrap().to_string(), "14:00:00");

        // 2026 年 9 月の水曜は 2・9・16・23・30 の 5 日である。
        let rep: Vec<&super::Slot> = got.iter().filter(|s| s.kind == super::Kind::Repeat).collect();
        assert_eq!(rep.len(), 5, "毎週水曜は五回: {:?}", rep.iter().map(|s| s.day).collect::<Vec<_>>());
        assert!(rep.iter().all(|s| s.title == "週報"));

        // **作成しただけのノートは表示されない**（依頼 735）。予定は 1 回だけの予定 1 件と繰り返し 5 件だけである。
        assert_eq!(got.len(), 6, "予定だけが出る: {:?}", got.iter().map(|s| (s.day, &s.title)).collect::<Vec<_>>());

        assert!(!got.iter().any(|s| s.title == "来月"), "別の月の予定は表示されない");
        // 日の早い順に並んでいることを確認する。
        assert!(got.windows(2).all(|w| w[0].day <= w[1].day));
    }

    /// 31 日の繰り返しは、短い月では**最後の日**になることを確認する。
    /// 「毎月31日」の予定が 7 か月にしか表示されないと、利用者が誤りに気づけないため。
    #[test]
    fn 三十一日は_短い月では末日に落ちる() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(
            d.path().join("棚卸し.md"),
            "---\ntitle: 棚卸し\ncreated: 2026-01-01\nrepeat: monthly 31 18:00\n---\n\n# 棚卸し\n",
        ).unwrap();
        let got = super::of(&walk(d.path()), 2026, 9);
        let rep: Vec<&super::Slot> = got.iter().filter(|s| s.kind == super::Kind::Repeat).collect();
        assert_eq!(rep.len(), 1);
        assert_eq!(rep[0].day.to_string(), "2026-09-30", "九月は三十日まで");
    }

    /// 保持した内容が、**ファイルを書き換えたあとに古いまま表示されない**ことを確認する（依頼 470）。
    ///
    /// 2 万件のノートで測定すると、月を切り替えるたびに 415 ミリ秒かかる。保持して
    /// おくと 58 ミリ秒になる。ただし、保持で最も問題になるのは
    /// 速さではなく、**修正した予定が古い内容で表示され続けること**なので、その点を確認する。
    /// 特に、同じ 1 秒のあいだに長さも変えずに書き換えた場合を確認する。
    #[test]
    fn 書き換えたノートは読み直される() {
        let d = tempfile::tempdir().unwrap();
        let at = d.path().join("面談.md");
        std::fs::write(
            &at,
            "---\ntitle: 面談あ\ncreated: 2026-09-01\nremind: 2026-09-10 10:00\n---\n\n# 面談あ\n",
        ).unwrap();
        let first = super::of(&walk(d.path()), 2026, 9);
        assert!(first.iter().any(|s| s.title == "面談あ"));

        // 長さも変えず、時間も置かずに書き換える。
        std::fs::write(
            &at,
            "---\ntitle: 面談い\ncreated: 2026-09-01\nremind: 2026-09-11 10:00\n---\n\n# 面談い\n",
        ).unwrap();
        let then = super::of(&walk(d.path()), 2026, 9);
        assert!(then.iter().any(|s| s.title == "面談い"), "直したタイトルで出る");
        assert!(!then.iter().any(|s| s.title == "面談あ"), "古いタイトルは残らない");
        let moved = then
            .iter()
            .find(|s| s.title == "面談い" && s.kind == super::Kind::Once)
            .unwrap();
        assert_eq!(moved.day.to_string(), "2026-09-11", "動かした日で出る");
    }

    /// **精度の低い時計でも、修正した内容が表示される**ことを確認する（依頼 552）。
    ///
    /// NTFS の時刻はシステム時計の刻み（約 15ms）でしか進まず、HFS+ は 1 秒、
    /// FAT は 2 秒の精度である。同じ刻みのあいだに**同じ長さで**書き換えると、
    /// 判定に使う値がまったく変わらない。上の試験は、実行する環境の時計の精度によって
    /// この状況を再現できる場合とできない場合がある。
    ///
    /// ここでは**更新日時を試験の中で戻して**、その状況をどの環境でも再現する。
    #[test]
    fn 時計の粗い環境で書き換えたノートも読み直される() {
        let d = tempfile::tempdir().unwrap();
        let at = d.path().join("面談.md");
        std::fs::write(
            &at,
            "---\ntitle: 面談あ\ncreated: 2026-09-01\nremind: 2026-09-10 10:00\n---\n\n# 面談あ\n",
        ).unwrap();
        let stamp = std::fs::metadata(&at).unwrap().modified().unwrap();
        let first = super::of(&walk(d.path()), 2026, 9);
        assert!(first.iter().any(|s| s.title == "面談あ"));

        // 長さも変えずに書き換えて、**更新日時を書き換える前の値に戻す**。
        std::fs::write(
            &at,
            "---\ntitle: 面談い\ncreated: 2026-09-01\nremind: 2026-09-10 10:00\n---\n\n# 面談い\n",
        ).unwrap();
        let f = std::fs::File::options().write(true).open(&at).unwrap();
        f.set_times(std::fs::FileTimes::new().set_modified(stamp)).unwrap();
        drop(f);
        assert_eq!(
            std::fs::metadata(&at).unwrap().modified().unwrap(),
            stamp,
            "しるしは書き替える前と同じ（粗い時計と同じ状況）"
        );

        let then = super::of(&walk(d.path()), 2026, 9);
        assert!(then.iter().any(|s| s.title == "面談い"), "直したタイトルで出る");
        assert!(!then.iter().any(|s| s.title == "面談あ"), "古いタイトルは残らない");
    }
}
