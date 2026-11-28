// この Mac の予定表（依頼 462）。デスクトップ版（Electron）から呼ばれる小さなツール。
//
//     amber-cal ask                     許可を訊く
//     amber-cal month 2026 9            ひと月ぶん（JSON）
//     amber-cal add 題 2026-09-11 11:00 [終了] [メモ] [予定表名] [いつまで] [何分前]
//                                       足す（時刻は省ける＝終日）
//     amber-cal rename <id> 新しい題 [その回の日]   直す
//     amber-cal drop <id> [その回の日]              消す
//     amber-cal notes <id> <メモ> [その回の日]      メモ欄を書き換える（タグの置き場所）
//     amber-cal update <id> <その回の日> 題 日 [開始] [終了] [いつまで] [メモ]
//                                       題と日時を直す（時刻を省くと終日）。
//                                       メモを渡したときだけ、メモ欄も入れ替える
//
// 「その回の日」は、繰り返しの予定のどの回を指すか（`YYYY-MM-DD`）。
//
// **なぜ別の実行ファイルなのか。** Electron から EventKit は呼べない。
// AppleScript で「カレンダー」アプリを操作する方法もあるが、あちらは
// アプリを起こす必要があり、月ぶんを読むのに何秒もかかる。
// iPhone と同じ EventKit を使えば、デスクトップ版と iPhone で同じ答えになる。2 つの
// amber から見て、違う予定が出るのがいちばん困る。
//
// 答えは JSON を一行。**判断はここに置かない** ── 何を並べるか・何を
// 混ぜるかはデスクトップ版（と core）の仕事で、ここは OS への窓口だけ。

import EventKit
import Foundation

let store = EKEventStore()

/// **試験のときは、この名前の予定表しか読み書きしない**（`AMBER_CAL_ONLY`）。
///
/// デスクトップ版は、試験用の家（`AMBER_TEST_HOME`）で起動されたときに、
/// これを「amber 試験」にして渡す。総ざらいは予定を登録する段を持っているので、
/// Mac の予定表への許可がある Mac で走らせると、**本人の予定表（iCloud なら
/// iPhone にも）に試験の予定が入る** ── 書き込みの確認のために一度許可を
/// 出したあとも、そうならないようにする（依頼 754）。
///
/// 試験の予定表は「このMac内」に作る（`shelf`）── iCloud に作ると iPhone にも同期される。
let only: String? = {
    let v = ProcessInfo.processInfo.environment["AMBER_CAL_ONLY"] ?? ""
    return v.isEmpty ? nil : v
}()

/// 試験のときに、試験の予定表のものでなければ断る。
func guardOnly(_ e: EKEvent) {
    if let only, e.calendar?.title != only {
        no("試験のあいだは「\(only)」の予定表にしか書き込みません")
    }
}

/// 読む予定表。試験のときは試験の予定表だけ（本人の予定を画面に写さない）。
func shelves() -> [EKCalendar] {
    let all = store.calendars(for: .event)
    guard let only else { return all }
    return all.filter { $0.title == only }
}

func out(_ any: Any) -> Never {
    let data = (try? JSONSerialization.data(withJSONObject: any)) ?? Data("{}".utf8)
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
    exit(0)
}

func no(_ why: String) -> Never {
    out(["error": why])
}

/// 許可を訊く。**待つ** ── 呼んだ側は一行返ってくることだけを知っている。
func ask() -> Bool {
    if EKEventStore.authorizationStatus(for: .event) == .fullAccess { return true }
    var ok = false
    let wait = DispatchSemaphore(value: 0)
    store.requestFullAccessToEvents { got, _ in
        ok = got
        wait.signal()
    }
    _ = wait.wait(timeout: .now() + 60)
    return ok
}

func need() {
    if EKEventStore.authorizationStatus(for: .event) != .fullAccess {
        no("この Mac の予定表を読む許可がありません")
    }
}

let args = Array(CommandLine.arguments.dropFirst())
guard let what = args.first else { no("何をするか言われていません") }

switch what {
// **許可の状態も返す**（依頼 760）── 「許可が無い」には、まだ訊いていない・
// 断られた・使えない（管理者が止めている）の三つがあり、どれかで直し方が違う。
// 0 まだ訊いていない・1 使えない・2 断られた・3 フルアクセス・4 書き込みのみ。
case "ask":
    let ok = ask()
    out(["ok": ok, "status": EKEventStore.authorizationStatus(for: .event).rawValue])

// この Mac の予定表（表示の設定で、出す・出さないを選ぶのに使う）。
//
// **名前だけでなく、出どころと書けるかも返す**（依頼 705）。前は名前だけ
// だったので、画面側は括弧の中を「（このパソコン）」と決め打ちするしか
// なかった ── iCloud の予定表も Gmail の予定表も同じ字になっていた。
// 一行に組むのは core（`callist`）で、ここは見たものをそのまま渡す。
//
// **並びはいままでどおり名前の順。** 本人が見ている順を、こちらの
// 都合で変えない。
case "calendars":
    need()
    let all = shelves().sorted { $0.title < $1.title }
    out(["ok": true,
         "calendars": all.map { $0.title },
         "shelves": all.map { [
            "title": $0.title,
            "source": sourceWord($0.source),
            // **その予定表の色も渡す**（依頼 711）── カレンダーアプリで
            // 見えている色と揃える。読めなければ空。
            "color": hexOf($0.cgColor),
            "writable": $0.allowsContentModifications,
         ] }])

case "month":
    need()
    guard args.count >= 3, let year = Int(args[1]), let month = Int(args[2]) else {
        no("年と月が要ります")
    }
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = .current
    guard let from = cal.date(from: DateComponents(year: year, month: month, day: 1)),
          let to = cal.date(byAdding: DateComponents(month: 1), to: from) else {
        no("その月がありません")
    }
    let day = DateFormatter()
    day.dateFormat = "yyyy-MM-dd"
    let clock = DateFormatter()
    clock.dateFormat = "HH:mm"

    var rows: [[String: Any]] = []
    // 試験のときに試験の予定表が無ければ、何も読まない（`nil` を渡すと全部を読む）。
    let mine = shelves()
    if only != nil && mine.isEmpty { out(["days": []]) }
    for e in store.events(matching: store.predicateForEvents(withStart: from, end: to,
                                                               calendars: only == nil ? nil : mine)) {
        guard let start = e.startDate else { continue }
        let end = e.endDate ?? start
        // **一件を一行で渡す。日ごとに並べるのは core**（`calspread`・依頼 718）。
        // 前はここで並べていて、**終日の予定しか何日にも置いていなかった** ──
        // 時刻つきで日をまたぐ予定が、始まりの日にしか出なかった（iPhone と同じ形）。
        // 終わりの日（`end`）と終日か（`allDay`）を足して、画面が core に訊く。
        // **終わりの時刻も渡す** ── 週と日の表では、それが高さになる。
        var row = one(e, day.string(from: start),
                      e.isAllDay ? nil : clock.string(from: start),
                      e.isAllDay ? nil : clock.string(from: end))
        row["end"] = day.string(from: end)
        row["allDay"] = e.isAllDay
        rows.append(row)
    }
    out(["days": rows])

case "add":
    need()
    guard args.count >= 3 else { no("題と日が要ります") }
    // **どの予定表に書くか**（依頼 544）── 名前で指す。グループカレンダーは
    // 端末に同期されたデータなので、名前でしか指定できない（Google 側の id は、
    // 端末に降りた時点で別の世界のものになっている）。
    // 言われなければ、いままでどおり既定の予定表へ。
    // 試験のときは、言われなくても試験の予定表へ。ほかを言われたら断る。
    let wantCal: String? = args.count >= 7 && !args[6].isEmpty ? args[6] : only
    if let only, wantCal != only { no("試験のあいだは「\(only)」の予定表にしか書き込みません") }
    var into: EKCalendar? = store.defaultCalendarForNewEvents
    if let w = wantCal {
        into = store.calendars(for: .event).first { $0.title == w }
        if into == nil { no("「\(w)」という予定表が、この Mac にありません") }
        if into?.allowsContentModifications == false { no("「\(w)」には書けません") }
    }
    guard let into else {
        no("書ける予定表がこの Mac にありません")
    }
    let at: String? = args.count >= 4 && !args[3].isEmpty ? args[3] : nil
    let f = DateFormatter()
    f.dateFormat = at == nil ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm"
    guard let start = f.date(from: at == nil ? args[2] : args[2] + " " + (at ?? "")) else {
        no("日付を読めませんでした")
    }
    let e = EKEvent(eventStore: store)
    e.calendar = into
    e.title = args[1]
    e.startDate = start
    if at == nil {
        e.isAllDay = true
        e.endDate = start
    } else {
        // 終わりの時刻（依頼 493）── 渡されなければ一時間後。
        let until: String? = args.count >= 5 && !args[4].isEmpty ? args[4] : nil
        if let u = until, let endAt = f.date(from: args[2] + " " + u), endAt > start {
            e.endDate = endAt
        } else {
            e.endDate = start.addingTimeInterval(3600)
        }
    }
    // **日をまたぐなら、終わりの日まで伸ばす**（依頼 753・iPhone 版の依頼 700 と
    // 同じ形）。終日ならその日いっぱい、時刻つきなら終わりの日の終了の時刻まで。
    // 22:00〜翌 02:00 のような夜をまたぐ予定は、ここで翌日の 02:00 になる。
    if args.count >= 8 && !args[7].isEmpty {
        let until: String? = args.count >= 5 && !args[4].isEmpty ? args[4] : nil
        let text = at == nil ? args[7] : args[7] + " " + (until ?? at ?? "")
        guard let last = f.date(from: text) else { no("「いつまで」の日付を読めませんでした") }
        if last > (e.endDate ?? start) { e.endDate = last }
    }
    // **アラーム**（依頼 753）── 何分前かの数を受ける。言葉から直すのは core
    // （`alarmmin`）で、ここは数をそのまま OS に預ける。鳴らすのは OS なので、
    // amber が起きていなくても鳴る。
    if args.count >= 9, let min = Int(args[8]), min >= 0 {
        e.addAlarm(EKAlarm(relativeOffset: -TimeInterval(min * 60)))
    }
    // メモ（依頼 523）── 足すときからタグを持てる。いちばん後ろに置くのは、
    // いままでの呼び方（題・日・開始・終了）を一つも変えないため。
    if args.count >= 6 && !args[5].isEmpty { e.notes = args[5] }
    do { try store.save(e, span: .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true, "id": e.eventIdentifier ?? ""])

case "rename":
    need()
    guard args.count >= 3, let e = find(args[1], args.count >= 4 ? args[3] : "") else {
        no("その予定は、もうありません")
    }
    guardOnly(e)
    e.title = args[2]
    do { try store.save(e, span: .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true])

// メモ欄を丸ごと入れ替える。タグの行だけを差し替えた文字列は、呼び出し側が
// core（`caltag::set`）に作らせて持ってくる ── ここは OS への口だけで、
// 「どこを書き換えるか」の判断は持たない。
case "notes":
    need()
    guard args.count >= 3, let e = find(args[1], args.count >= 4 ? args[3] : "") else {
        no("その予定は、もうありません")
    }
    guardOnly(e)
    // **空にもできる。** タグを全部外すと、メモが空文字になることがある。
    e.notes = args[2].isEmpty ? nil : args[2]
    do { try store.save(e, span: .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true])

case "drop":
    need()
    guard args.count >= 2, let e = find(args[1], args.count >= 3 ? args[2] : "") else {
        no("その予定は、もうありません")
    }
    guardOnly(e)
    do { try store.remove(e, span: .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true])

// **題と日時を直す**（依頼 754・本人「日時も直せるように」）。前は題しか
// 直せず、時刻を間違えた予定は消して登録し直すしかなかった。
//
// 呼び方は `add` と同じ並び（題・日・開始・終了・いつまで）。開始を空に
// すると終日になる。**登録してよいかの判定は呼ぶ側が core に訊いてある**
// （`evcheck`）── ここは読めない日付だけを断る。
case "update":
    need()
    guard args.count >= 5, let e = find(args[1], args[2]) else {
        no("その予定は、もうありません")
    }
    guardOnly(e)
    let at: String? = args.count >= 6 && !args[5].isEmpty ? args[5] : nil
    let till: String? = args.count >= 7 && !args[6].isEmpty ? args[6] : nil
    let last: String = args.count >= 8 && !args[7].isEmpty ? args[7] : args[4]
    let f = DateFormatter()
    f.dateFormat = at == nil ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm"
    guard let start = f.date(from: at == nil ? args[4] : args[4] + " " + (at ?? "")),
          let end = f.date(from: at == nil ? last : last + " " + (till ?? at ?? "")) else {
        no("日付を読めませんでした")
    }
    e.title = args[3]
    e.isAllDay = at == nil
    e.startDate = start
    // 終了が無い・開始より前なら、一時間後（`add` と同じ）。終日は、その日いっぱい。
    e.endDate = at == nil ? max(end, start) : (end > start ? end : start.addingTimeInterval(3600))
    // **タグを直したときは、同じ一回の保存で書く**（依頼 754）── 分けて二回
    // 保存すると、繰り返しの回を日時で動かしたあとに、二回目が動かす前の日で
    // その回を探すことになる。
    if args.count >= 9 { e.notes = args[8].isEmpty ? nil : args[8] }
    do { try store.save(e, span: .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true])

// **試験の予定表を作る・消す**（`shelf make` / `shelf drop`）。試験のとき
// （`AMBER_CAL_ONLY`）しか動かない ── 普段の amber は予定表を作りも消しもしない。
// 作るのは「このMac内」だけ。iCloud に作ると iPhone にも同期される。
case "shelf":
    need()
    guard let only else { no("試験のときしか使えません") }
    let have = store.calendars(for: .event).filter { $0.title == only }
    // 毎週の予定を一つ置く（`shelf weekly 題 日 時刻`）── 繰り返しの回を
    // 指して直す・消す確認に使う。amber の画面からは繰り返しの予定を作らない。
    if args.count >= 5 && args[1] == "weekly" {
        guard let c = have.first else { no("先に「\(only)」を作ってください") }
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd HH:mm"
        guard let start = f.date(from: args[3] + " " + args[4]) else { no("日付を読めませんでした") }
        let e = EKEvent(eventStore: store)
        e.calendar = c
        e.title = args[2]
        e.startDate = start
        e.endDate = start.addingTimeInterval(3600)
        e.addRecurrenceRule(EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, end: nil))
        do { try store.save(e, span: .futureEvents) } catch { no(error.localizedDescription) }
        out(["ok": true, "id": e.eventIdentifier ?? ""])
    }
    if args.count >= 2 && args[1] == "drop" {
        for c in have {
            guard c.source?.sourceType == .local else { no("「\(only)」が「このMac内」にありません。消しません") }
            do { try store.removeCalendar(c, commit: true) } catch { no(error.localizedDescription) }
        }
        out(["ok": true, "dropped": have.count])
    }
    if let c = have.first {
        guard c.source?.sourceType == .local else { no("「\(only)」が「このMac内」の外にあります") }
        out(["ok": true, "made": false])
    }
    guard let local = store.sources.first(where: { $0.sourceType == .local }) else {
        no("「このMac内」がこの Mac にありません")
    }
    let c = EKCalendar(for: .event, eventStore: store)
    c.title = only
    c.source = local
    do { try store.saveCalendar(c, commit: true) } catch { no(error.localizedDescription) }
    out(["ok": true, "made": true])

default:
    no("知らない操作: \(what)")
}

/// 予定を名札で探す。**繰り返しの予定は、その回を日で探す**（依頼 754）。
///
/// 繰り返しの予定は、どの回も同じ名札（`eventIdentifier`）を持っている。
/// 名札だけで探すと OS は**最初の回**を返すので、三回目を消したつもりで
/// 一回目が消える。その回の日が渡されたら、その日の予定から名札の合う
/// ものを選ぶ。見つからないとき（渡されない・日が違う）は、いままでどおり名札だけで探す。
func find(_ id: String, _ day: String) -> EKEvent? {
    let f = DateFormatter()
    f.dateFormat = "yyyy-MM-dd"
    if !day.isEmpty, let from = f.date(from: day),
       let to = Calendar.current.date(byAdding: .day, value: 1, to: from) {
        let near = store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: nil))
        if let hit = near.first(where: {
            $0.eventIdentifier == id && Calendar.current.isDate($0.startDate, inSameDayAs: from)
        }) {
            return hit
        }
    }
    return store.event(withIdentifier: id)
}

/// 出どころの、人に見せる名前。
///
/// **端末の中だけの予定表は、API が「Default」と返すことがある** ── iPhone
/// では実際にそう返った（2026-10-31・依頼 710）。この Mac で何と返るかは
/// **確かめていません**（amber-cal は署名を打ち直すと予定表を読む許可を
/// 失い、人が居ないと許可を出せない）。iPhone と同じ形で言い換えておく ──
/// 「Default」のままよりも悪くなることはない。
func sourceWord(_ s: EKSource?) -> String {
    guard let s else { return "" }
    if s.sourceType == .local { return "このパソコン" }
    return s.title
}

/// 予定表の色を `#rrggbb` にする。読めなければ空。
///
/// **sRGB に直してから読む。** 予定表の色は広い色空間で来ることがあり、
/// そのまま成分を取ると画面の色と合わない。
func hexOf(_ c: CGColor?) -> String {
    guard let c,
          let space = CGColorSpace(name: CGColorSpace.sRGB),
          let same = c.converted(to: space, intent: .defaultIntent, options: nil),
          let p = same.components, p.count >= 3
    else { return "" }
    let v = p.prefix(3).map { Int((max(0, min(1, $0)) * 255).rounded()) }
    return String(format: "#%02x%02x%02x", v[0], v[1], v[2])
}

func one(_ e: EKEvent, _ day: String, _ at: String?, _ to: String?) -> [String: Any] {
    [
        "day": day,
        "at": at as Any,
        "to": to as Any,
        "title": e.title ?? "（題なし）",
        "id": e.eventIdentifier ?? "",
        "place": e.location ?? "",
        "from": e.calendar?.title ?? "",
        // **メモ欄をそのまま渡す。** 誰の用事かのタグはこの中の最後の行に
        // 置いてあるが、**それを読む判断は core（`caltag`）の仕事** ──
        // ここで切り出すと、デスクトップ版と iPhone で解釈が 2 通りになる。
        "notes": e.notes ?? "",
        // 何分前に知らせるか（依頼 753）。画面は使っていない ── 登録したアラームが
        // 予定表に入ったかを、試験が確かめるために渡す。
        "alarms": (e.alarms ?? []).map { Int((-$0.relativeOffset / 60).rounded()) },
    ]
}
