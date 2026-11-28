//! **ひと月ぶんの予定**（依頼 453）。
//!
//! カレンダーの画面が要るのは「この月の、どの日に、何があるか」だけ。
//! それを一度の呼び出しで返す。
//!
//! # いま乗るのは、amber が既に知っているものだけ
//!
//! 前書きの `remind:`（一度きり）と `repeat:`（繰り返し）だけ。
//! **語彙を増やさない** ──「ノートに日付を書くと予定になる」が既にあるので、
//! カレンダーはそれを見せる場所になる。よそのカレンダー（Outlook など）は
//! ここに**足す**形で入る予定で、この関数の返す形は変えない。
//!
//! # ノートも一緒に返す
//!
//! 予定表とノートが別のアプリでは作れないものを作るのが、この画面の
//! 値打ち ── その日に書いたノートが、予定の隣に並ぶ。

use chrono::Datelike;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

/// 一度読んだノートの、憶えておく形。
///
/// **月を替えるたびに全部読み直さない**（依頼 470）── 二万本で測ると
/// 一回 415 ミリ秒かかっていて、押すたびにそれが乗る。ファイルの日付と
/// 大きさが変わっていなければ、前に読んだものをそのまま使う。
///
/// **ディスクには書かない。** `.amber/` はフォルダと一緒に旅をするので、
/// そこに索引を置くと、別の端末で古い索引を読むことになる。エンジンが
/// 生きているあいだだけ、頭の中に持つ。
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

/// ファイルの「変わったかどうか」を見るしるし。
///
/// **秒ではなく、もっと細かく見る。** 秒までしか見ないと、同じ一秒の
/// あいだに書き替えて長さも変わらなかったノートを、変わっていないものと
/// 思い込む ── 一字だけ直した題が、月の表に古いまま出ることになる。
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

/// **書かれたばかりのものは、信用しない**（依頼 552）。
///
/// しるしは「更新時刻と長さ」だが、**更新時刻はどこでも細かいわけではない**:
///
/// - NTFS の時刻はシステム時計の刻み（約 15ms）でしか進まない
/// - HFS+ は一秒、FAT は二秒まで
///
/// なので、同じ刻みのあいだに**同じ長さで**書き替えると、しるしが一字も
/// 変わらず、直した題が古いまま出続ける（CI の Windows で実際に出た）。
///
/// 見分ける方法が無いので、**新しすぎるタイムスタンプは初めから信じない** ── git が
/// 「racily clean」と呼んで同じことをしている。読み直すのは「たったいま
/// 書かれた数本」だけなので、憶えておく甲斐（二万本で 415ms → 58ms）は残る。
const GRACE: u64 = 2_000_000_000;

fn now_nanos() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0)
}

/// 始まりの**次の日**から終わりの日まで（依頼 700）。
///
/// 始まりの日は呼ぶ側が既に並べているので、ここでは出さない。
/// `until` が無い・始まりより前・同じ日なら、何も返さない。
/// **百日で打ち切る** ── 書き間違いで `until: 2099-01-01` と入っても、
/// 月の表が何万行にもならないように。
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
/// **ノートの予定（`of`）と同じ決まりで並べる** ── 始まりの日は始まりの時刻、
/// 二日目から先は時刻なし、終わる日は終わりの時刻、最大百日。終日の予定は、
/// どの日も時刻なし。
///
/// 前は iPhone 版（`Phone.swift`）と Mac の道具（`amber-cal.swift`）がそれぞれ
/// 並べていて、**終日の予定しか何日にも置いていなかった** ── 時刻つきで日を
/// またぐ予定（夜勤の 22:00〜翌 2:00、時刻を入れた旅行）は、始まりの日にしか
/// 出なかった。並べ方を三か所に書くと、いつかずれる。
///
/// **真夜中ちょうどに終わる予定（22:00〜24:00）は、前の日で終わったものとして
/// 扱う** ── 次の日に「00:00」の予定が一つ出るのは誤り。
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

/// 予定を登録してよいかを確かめる（依頼 728・753）。だめなら、画面に出す文を返す。
///
/// 日付は `YYYY-MM-DD`、時刻は `HH:MM` の文字のまま比べる（どちらも桁が
/// そろっているので、文字の順がそのまま時の順になる）。
///
/// * **夜をまたぐ予定（22:00〜翌 02:00）も登録できる。** 終わりの日が後なら、
///   時刻の前後は問わない
/// * **「いつまで」が始まりの日より前なら断る** ── 黙って通すと、予定表へは
///   一日だけで入り、ノートには逆さの `until:` が残る
///
/// 前は iPhone 版（`EventForm.check`）にだけあった。デスクトップ版にも
/// 「日をまたぐ」を足すので、ここに移した ── 二つの画面で決まりが分かれると、
/// 同じ予定が片方でだけ登録できる。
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

/// その日にあるもの、一つ。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Slot {
    pub day: chrono::NaiveDate,
    /// 時刻。終日のものと、日付だけのノートは `None`。
    pub at: Option<chrono::NaiveTime>,
    pub title: String,
    /// もとのノート（押したら開く先）。
    pub path: String,
    pub kind: Kind,
    /// その予定の色の名前（依頼 702・前書きの `color:`）。無ければ `None`。
    pub color: Option<String>,
    /// 同期している全員の端末に通知するか（依頼 701・前書きの `alarm-who: 全員`）。
    pub alarm_all: bool,
}

/// 何としてそこに居るか。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    /// `remind: 2026-09-10 09:00` ── 一度きり。
    Once,
    /// `repeat: weekly wed 09:00` ── 繰り返しの、その月にあたるぶん。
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

/// 繰り返しが、この月のどの日に落ちるか。
///
/// **`due_since` は借りない。** あちらは「留守の間に過ぎたぶん」を数える
/// もので、上限も `last:` も要る ── こちらが訊きたいのは「未来も含めて、
/// この月のどこか」なので、別の問い。
fn lands(every: crate::note::Every, from: chrono::NaiveDate, to: chrono::NaiveDate)
    -> Vec<chrono::NaiveDate>
{
    let mut out = Vec::new();
    let mut d = from;
    while d <= to {
        let hit = match every {
            crate::note::Every::Daily => true,
            crate::note::Every::Weekly(w) => d.weekday().num_days_from_monday() == w,
            // 三十一日は、短い月では最後の日へ寄せる（`due_on` と同じ答え）。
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

/// ひと月ぶん、日の早い順に。
pub fn of(rows: &[crate::survey::Row], year: i32, month: u32) -> Vec<Slot> {
    let (Some(from), Some(to)) = (first_of(year, month), last_of(year, month)) else {
        return Vec::new();
    };
    let mut out: Vec<Slot> = Vec::new();
    // **一度だけ時計を見る**（依頼 552）── 一本ごとに見ると、数えている
    // あいだに時が進んで、同じ一回の中で信じる／信じないが分かれる。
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
            // **新しすぎるしるしは信じない**（依頼 552）── 粗い時計の上では、
            // 同じ刻みのあいだの書き替えを見分けられない。
            now.is_some_and(|(w, z)| k.when == w && k.size == z && here.saturating_sub(w) >= GRACE)
        });
        let known = match cached {
            Some(k) => k,
            None => {
                // **一度だけ読む。** 題も予定も、同じ頭の行から読む ── 前は
                // `read` で一度、`read_to_string` でもう一度、まるごと読んで
                // いた。
                // 一覧と同じ憶えを使う（同じ頭の行から作ったもの・依頼 693）。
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
                    // 際限なく溜めない ── 途方もない数のノートを歩いた
                    // ときは、いったん捨てて憶え直す。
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

        // **作った日のノートは並べない**（依頼 735・本人が 2026-11-28 に決めた）。
        // カレンダーに並べるのは予定だけ ── 前は作った日にも「ノート」として
        // 並べていて、予定と見分けにくかった。

        let plan = &known.plan;
        if let Some(once) = plan.once {
            let d = once.date();
            if d >= from && d <= to {
                out.push(Slot { day: d, at: Some(once.time()), title: title.clone(),
                                path: path.clone(), kind: Kind::Once,
                                color: plan.color.clone(), alarm_all: plan.alarm_all });
            }
            // **日をまたぐぶんも並べる**（依頼 700）── 始まった日だけに出すと、
            // 二日目を見ている人には何も無いように見える。
            // **二日目から先に時刻は付けない** ── 付けると「毎日 22 時から」に
            // 読める。終わる日の時刻だけは、終わりとして出す。
            for d in spans(d, plan.until, from, to) {
                let at = if Some(d) == plan.until { plan.until_at } else { None };
                out.push(Slot { day: d, at, title: title.clone(),
                                path: path.clone(), kind: Kind::Once,
                                color: plan.color.clone(), alarm_all: plan.alarm_all });
            }
        }
        // **時刻の無い一度きり（終日）も、その日に出す**（2026-09-22）。前は
        // 読めずに捨てていたので、予定表の使えない端末で「終日」を登録すると、
        // 登録した日ではなく**作った日にノートとして**出るだけだった。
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

    // 日の順、同じ日なら時刻の早い順、時刻の無いものは後ろ。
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

    /// 依頼 728・753。デスクトップ版と iPhone 版が同じ決まりで断る。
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

    /// 依頼 718。端末の予定表の予定も、ノートと同じ決まりで並ぶ。
    #[test]
    fn 端末の予定も_日をまたぐと終わりの日まで並び_あいだは時刻なし() {
        let d = |s: &str| chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").unwrap();
        let t = |s: &str| chrono::NaiveTime::parse_from_str(s, "%H:%M").ok();
        let (from, to) = (d("2026-11-01"), d("2026-11-30"));
        let show = |v: Vec<(chrono::NaiveDate, Option<chrono::NaiveTime>)>| -> Vec<String> {
            v.into_iter().map(|(day, at)| format!("{} {}", day,
                at.map(|x| x.format("%H:%M").to_string()).unwrap_or_else(|| "-".into()))).collect()
        };
        // 時刻つきで三日にまたがる（実機で始まりの日にしか出なかった形）。
        assert_eq!(show(super::spread(d("2026-11-28"), t("09:00"), d("2026-11-30"), t("10:00"), false, from, to)),
                   ["2026-11-28 09:00", "2026-11-29 -", "2026-11-30 10:00"]);
        // 一日で終わるものは、一つだけ。
        assert_eq!(show(super::spread(d("2026-11-10"), t("14:00"), d("2026-11-10"), t("15:00"), false, from, to)),
                   ["2026-11-10 14:00"]);
        // 終日で三日（どの日も時刻なし）。
        assert_eq!(show(super::spread(d("2026-11-02"), None, d("2026-11-04"), None, true, from, to)),
                   ["2026-11-02 -", "2026-11-03 -", "2026-11-04 -"]);
        // 真夜中ちょうどに終わるものは、次の日に出さない。
        assert_eq!(show(super::spread(d("2026-11-12"), t("22:00"), d("2026-11-13"), t("00:00"), false, from, to)),
                   ["2026-11-12 22:00"]);
        // 夜勤（翌朝に終わる）は、次の日に終わりの時刻で出る。
        assert_eq!(show(super::spread(d("2026-11-12"), t("22:00"), d("2026-11-13"), t("02:00"), false, from, to)),
                   ["2026-11-12 22:00", "2026-11-13 02:00"]);
        // 月をまたぐものは、その月のぶんだけ。
        assert_eq!(show(super::spread(d("2026-10-30"), t("09:00"), d("2026-11-02"), t("10:00"), false, from, to)),
                   ["2026-11-01 -", "2026-11-02 10:00"]);
        // 終わりが始まりより前（壊れた予定）は、始まりの日だけ。
        assert_eq!(show(super::spread(d("2026-11-20"), t("09:00"), d("2026-11-18"), t("10:00"), false, from, to)),
                   ["2026-11-20 09:00"]);
    }

    #[test]
    fn 日をまたぐ予定は_終わりの日まで並ぶ() {
        // 依頼 700。`remind:` が始まりで `until:` が終わり。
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
        // 付けると「毎日 22 時から」に読める。終わる日の時刻だけ、終わりとして出す。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("当番.md"),
            "---\ntitle: 夜の当番\nremind: 2026-11-07 22:00\nuntil: 2026-11-10 02:00\n---\n\n夜。\n").unwrap();
        let got = super::of(&walk(root), 2026, 11);
        // `remind:` から出る行だけを見る。試験はノートを今日作るので、今日が
        // 十一月のうちは「その日に書いたノート」の行も混ざってくる。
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
        // 書き間違いで `until: 2099-01-01` と入っても、月の表が何万行にもならない。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("ずっと.md"),
            "---\ntitle: ずっと\nremind: 2026-11-01\nuntil: 2099-01-01\n---\n\n長い。\n").unwrap();
        let got = super::of(&walk(root), 2026, 11);
        let n = got.iter().filter(|s| s.title == "ずっと" && s.kind == super::Kind::Once).count();
        assert_eq!(n, 30, "十一月は三十日ぶんだけ（百日の打ち切りは翌月以降に効く）");
        // 二月先は、打ち切りのぶんだけ減る。
        let far = super::of(&walk(root), 2027, 3);
        let m = far.iter().filter(|s| s.title == "ずっと").count();
        assert_eq!(m, 0, "百日を越えた先には出ない");
    }

    #[test]
    fn 色と_全員に通知するかが_予定に乗る() {
        // 依頼 701・702。どちらも前書きから来る。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("面談.md"),
            "---\ntitle: 面談\nremind: 2026-11-10 14:00\ncolor: カーマイン\nalarm: 10分前\nalarm-who: 全員\n---\n\n話す。\n").unwrap();
        std::fs::write(root.join("素.md"),
            "---\ntitle: 素のまま\nremind: 2026-11-11 09:00\n---\n\n何も書かない。\n").unwrap();
        let got = super::of(&walk(root), 2026, 11);
        // ここも `remind:` の行だけ。今日書いたノートの行が先に並ぶと、
        // 色の付いていないほうを拾ってしまう。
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
        // crmaine が紹介動画を撮っていて踏んだ形そのまま（2026-09-22）──
        // 20 日に作って 23 日に知らせたいノート。前は 20 日に「ノート」として
        // 出るだけで、23 日には何も出なかった。
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        std::fs::write(root.join("歯医者.md"),
            "---\ntitle: 歯医者\ncreated: 2026-09-20\nremind: 2026-09-23\n---\n\n# 歯医者\n").unwrap();

        let got = super::of(&walk(root), 2026, 9);
        let once: Vec<&super::Slot> = got.iter().filter(|s| s.kind == super::Kind::Once).collect();
        assert_eq!(once.len(), 1, "予定として一つ出る: {:?}", got);
        assert_eq!(once[0].day.to_string(), "2026-09-23", "登録した日に出る");
        assert_eq!(once[0].at, None, "時刻は無い（終日）");
        // **作った日には何も出ない**（依頼 735・本人が 2026-11-28 に「出さない」を選んだ）。
        // カレンダーに並べるのは予定だけ。
        assert!(!got.iter().any(|s| s.day.to_string() == "2026-09-20"), "作った日に出ています: {:?}", got);
    }

    #[test]
    fn 月の予定は_単発と繰り返しを持ち_作っただけのノートは持たない() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let put = |name: &str, body: &str| std::fs::write(root.join(name), body).unwrap();

        put("面談.md", "---\ntitle: 面談\ncreated: 2026-09-09\nremind: 2026-09-09 14:00\n---\n\n# 面談\n");
        put("週報.md", "---\ntitle: 週報\ncreated: 2026-08-01\nrepeat: weekly wed 09:00\n---\n\n# 週報\n");
        // 来月のものは出ない。
        put("来月.md", "---\ntitle: 来月\ncreated: 2026-10-02\nremind: 2026-10-02 10:00\n---\n\n# 来月\n");

        let got = super::of(&walk(root), 2026, 9);

        let once: Vec<&super::Slot> = got.iter().filter(|s| s.kind == super::Kind::Once).collect();
        assert_eq!(once.len(), 1, "一度きりは一つだけ");
        assert_eq!(once[0].title, "面談");
        assert_eq!(once[0].day.to_string(), "2026-09-09");
        assert_eq!(once[0].at.unwrap().to_string(), "14:00:00");

        // 2026 年 9 月の水曜は 2・9・16・23・30 の五つ。
        let rep: Vec<&super::Slot> = got.iter().filter(|s| s.kind == super::Kind::Repeat).collect();
        assert_eq!(rep.len(), 5, "毎週水曜は五回: {:?}", rep.iter().map(|s| s.day).collect::<Vec<_>>());
        assert!(rep.iter().all(|s| s.title == "週報"));

        // **作っただけのノートは出ない**（依頼 735）── 予定は一度きり 1 と繰り返し 5 だけ。
        assert_eq!(got.len(), 6, "予定だけが出る: {:?}", got.iter().map(|s| (s.day, &s.title)).collect::<Vec<_>>());

        assert!(!got.iter().any(|s| s.title == "来月"), "よその月は出ない");
        // 日の早い順に並んでいる。
        assert!(got.windows(2).all(|w| w[0].day <= w[1].day));
    }

    /// 三十一日の繰り返しは、短い月では**最後の日**に落ちる ──
    /// 「毎月31日」が七か月だけになるのは、静かに間違っているほうが悪い。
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

    /// 憶えたものが、**書き替えたら古いまま出てこない**（依頼 470）。
    ///
    /// 二万本で測ると、月を替えるたびに 415 ミリ秒かかっていた ── 憶えて
    /// おくと 58 ミリ秒になる。ただし「憶える」を入れた日にいちばん怖いのは
    /// 速さではなく、**直した予定が古い姿で出続けること**なので、そこを見張る。
    /// とりわけ、同じ一秒のあいだに長さも変えずに書き替えた場合。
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

        // 長さも変えず、間も置かずに書き替える。
        std::fs::write(
            &at,
            "---\ntitle: 面談い\ncreated: 2026-09-01\nremind: 2026-09-11 10:00\n---\n\n# 面談い\n",
        ).unwrap();
        let then = super::of(&walk(d.path()), 2026, 9);
        assert!(then.iter().any(|s| s.title == "面談い"), "直した題で出る");
        assert!(!then.iter().any(|s| s.title == "面談あ"), "古い題は残らない");
        let moved = then
            .iter()
            .find(|s| s.title == "面談い" && s.kind == super::Kind::Once)
            .unwrap();
        assert_eq!(moved.day.to_string(), "2026-09-11", "動かした日で出る");
    }

    /// **粗い時計の上でも、直したものが出る**（依頼 552）。
    ///
    /// NTFS の時刻はシステム時計の刻み（約 15ms）でしか進まず、HFS+ は一秒、
    /// FAT は二秒まで ── 同じ刻みのあいだに**同じ長さで**書き替えると、
    /// 憶えたしるしが一字も変わらない。上の試験は mac の細かい時計に
    /// 寄りかかっていて、CI の Windows でだけ落ちた。
    ///
    /// ここでは**時刻を手で戻して**、その状況をどの環境でも再現する。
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

        // 長さも変えずに書き替えて、**時刻を書き替える前に戻す**。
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
        assert!(then.iter().any(|s| s.title == "面談い"), "直した題で出る");
        assert!(!then.iter().any(|s| s.title == "面談あ"), "古い題は残らない");
    }
}
