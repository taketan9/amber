// この Mac の予定表を操作するコマンド（依頼 462）。デスクトップ版（Electron）が呼び出す。
//
//     amber-cal ask                     予定表への許可を確認する
//     amber-cal month 2026 9            1か月分の予定を返す（JSON）
//     amber-cal add タイトル 2026-09-11 11:00 [終了] [メモ] [予定表名] [いつまで] [何分前]
//                                       予定を追加する（時刻を省くと終日）
//     amber-cal rename <id> 新しいタイトル [その回の日]   タイトルを変更する
//     amber-cal drop <id> [その回の日]              予定を削除する
//     amber-cal notes <id> <メモ> [その回の日]      メモ欄を書き換える（タグの置き場所）
//     amber-cal update <id> <その回の日> タイトル 日 [開始] [終了] [いつまで] [メモ]
//                                       タイトルと日時を変更する（時刻を省くと終日）。
//                                       メモを渡した場合のみ、メモ欄も入れ替える
//     amber-cal move <id> <その回の日> [予定表名]   予定を別の予定表へ移す（名前を省くと既定の予定表）
//
// 「その回の日」は、繰り返しの予定のどの回を対象にするかを、`YYYY-MM-DD` で指定する。
//
// **予定表の操作は、Electron とは別の実行ファイルで行う。** Electron からは EventKit を呼び出せないため。
// AppleScript で「カレンダー」アプリを操作する方法は使わない。アプリを起動する必要があり、
// 1か月分を読み込むのに数秒かかるため。
// iPhone と同じ EventKit を使うことで、デスクトップ版と iPhone 版に同じ予定を表示する。
// 2つの版で異なる予定が表示されることを防ぐため。
//
// 結果は JSON を1行で返す。**このコマンドには判断を書かない。** 何を表示するか・何を統合するかは
// デスクトップ版と core が決め、このコマンドは OS との受け渡しだけを行うため。

import EventKit
import Foundation

let store = EKEventStore()

/// **試験のときは、この名前の予定表しか読み書きしない**（`AMBER_CAL_ONLY`）。
///
/// デスクトップ版は、試験用のホームフォルダ（`AMBER_TEST_HOME`）で起動された場合に、
/// この値を「amber 試験」にして渡す（依頼 757）。総ざらいには予定を登録する項目があり、
/// 予定表への許可がある Mac で実行すると、**本人の予定表（iCloud の場合は iPhone にも）に
/// 試験の予定が登録される**ため。
///
/// 試験の予定表は「このMac内」に作成する（`shelf`）。iCloud に作成すると、iPhone にも同期されるため。
let only: String? = {
    let v = ProcessInfo.processInfo.environment["AMBER_CAL_ONLY"] ?? ""
    return v.isEmpty ? nil : v
}()

/// 試験のときに、対象が試験の予定表でなければ、エラーを返す。
func guardOnly(_ e: EKEvent) {
    if let only, e.calendar?.title != only {
        no("試験のあいだは「\(only)」の予定表にしか書き込みません")
    }
}

/// 読み込む予定表を返す。試験のときは、試験の予定表だけを返す（本人の予定を試験の画面に表示しないため）。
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

/// 予定表への許可を確認する。**利用者が答えるまで待つ**（最大 60 秒）。
/// 呼び出したデスクトップ版は、結果が1行返ってくることだけを前提にしているため。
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
        no("この Mac の予定表を参照する許可がありません")
    }
}

let args = Array(CommandLine.arguments.dropFirst())
guard let what = args.first else { no("操作が指定されていません") }

switch what {
// **許可の状態も返す**（依頼 760）。許可が無い場合には、まだ確認していない・拒否された・
// 使えない（管理者が制限している）の3つがあり、それぞれ対処が異なるため。
// 値は 0 まだ確認していない・1 使えない・2 拒否された・3 フルアクセス・4 書き込みのみ。
case "ask":
    let ok = ask()
    out(["ok": ok, "status": EKEventStore.authorizationStatus(for: .event).rawValue])

// この Mac の予定表の一覧を返す（カレンダー表示設定で、表示する予定表を選択するために使う）。
//
// **名前だけでなく、取得元と書き込めるかどうかも返す**（依頼 705）。
// 名前だけでは、画面が iCloud の予定表と Gmail の予定表を区別して表示できないため。
// 表示する1行を組み立てるのは core（`callist`）で、このコマンドは OS から取得した値をそのまま渡す。
//
// **並び順は名前の順とする。** 利用者が見慣れている順を変えないため。
case "calendars":
    need()
    let all = shelves().sorted { $0.title < $1.title }
    out(["ok": true,
         "calendars": all.map { $0.title },
         "shelves": all.map { [
            "title": $0.title,
            "source": sourceWord($0.source),
            // **予定表の色も渡す**（依頼 711）。カレンダーアプリで表示される色と揃えるため。
            // 色を読み取れない場合は空にする。
            "color": hexOf($0.cgColor),
            "writable": $0.allowsContentModifications,
         ] }])

case "month":
    need()
    guard args.count >= 3, let year = Int(args[1]), let month = Int(args[2]) else {
        no("年と月を指定してください")
    }
    var cal = Calendar(identifier: .gregorian)
    cal.timeZone = .current
    guard let from = cal.date(from: DateComponents(year: year, month: month, day: 1)),
          let to = cal.date(byAdding: DateComponents(month: 1), to: from) else {
        no("指定された年月が正しくありません")
    }
    let day = DateFormatter()
    day.dateFormat = "yyyy-MM-dd"
    let clock = DateFormatter()
    clock.dateFormat = "HH:mm"

    var rows: [[String: Any]] = []
    // 試験のときに試験の予定表が無い場合は、何も読み込まない。`nil` を渡すとすべての予定表を読み込むため。
    let mine = shelves()
    if only != nil && mine.isEmpty { out(["days": []]) }
    for e in store.events(matching: store.predicateForEvents(withStart: from, end: to,
                                                               calendars: only == nil ? nil : mine)) {
        guard let start = e.startDate else { continue }
        let end = e.endDate ?? start
        // **予定は1件を1行で渡し、日ごとに並べる処理は core が行う**（`calspread`・依頼 718）。
        // このコマンドは終わりの日（`end`）と終日かどうか（`allDay`）を渡し、画面がその値で core に並べ方を問い合わせる。
        // core が並べるため、時刻つきで日をまたぐ予定も、終わりの日まで表示される。
        // **終わりの時刻も渡す。** 週と日の表で、予定の高さを決めるために使うため。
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
    guard args.count >= 3 else { no("タイトルと日付を指定してください") }
    // **書き込む予定表は、名前で指定する**（依頼 544）。グループカレンダーは端末に同期された
    // データで、Google 側の id は端末の EventKit の id と一致しないため。
    // 予定表が指定されない場合は、既定の予定表に書き込む。
    // 試験のときは、指定が無くても試験の予定表に書き込み、ほかの予定表が指定された場合はエラーを返す。
    let wantCal: String? = args.count >= 7 && !args[6].isEmpty ? args[6] : only
    if let only, wantCal != only { no("試験のあいだは「\(only)」の予定表にしか書き込みません") }
    var into: EKCalendar? = store.defaultCalendarForNewEvents
    if let w = wantCal {
        into = store.calendars(for: .event).first { $0.title == w }
        if into == nil { no("「\(w)」という予定表が、この Mac にありません") }
        if into?.allowsContentModifications == false { no("「\(w)」には書き込めません") }
    }
    guard let into else {
        no("書き込める予定表が、この Mac にありません")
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
        // 終わりの時刻（依頼 493）。渡されない場合は、開始の1時間後にする。
        let until: String? = args.count >= 5 && !args[4].isEmpty ? args[4] : nil
        if let u = until, let endAt = f.date(from: args[2] + " " + u), endAt > start {
            e.endDate = endAt
        } else {
            e.endDate = start.addingTimeInterval(3600)
        }
    }
    // **「いつまで」が渡された場合は、終わりの日まで予定を伸ばす**（依頼 753・iPhone 版の依頼 700 と同じ）。
    // 終日の予定は終わりの日の終わりまで、時刻つきの予定は終わりの日の終了の時刻までとする。
    // 22:00〜翌 02:00 のように夜をまたぐ予定は、ここで終了が翌日の 02:00 になる。
    if args.count >= 8 && !args[7].isEmpty {
        let until: String? = args.count >= 5 && !args[4].isEmpty ? args[4] : nil
        let text = at == nil ? args[7] : args[7] + " " + (until ?? at ?? "")
        guard let last = f.date(from: text) else { no("「いつまで」の日付を読めませんでした") }
        if last > (e.endDate ?? start) { e.endDate = last }
    }
    // **アラーム**（依頼 753）。何分前かを数で受け取り、そのまま OS に登録する。
    // 「10分前」のような言葉を数に変換するのは core（`alarmmin`）である。
    // アラームの通知は OS が行うため、amber が起動していなくても通知される。
    if args.count >= 9, let min = Int(args[8]), min >= 0 {
        e.addAlarm(EKAlarm(relativeOffset: -TimeInterval(min * 60)))
    }
    // メモ（依頼 523）。予定を追加する時点でタグを書き込めるようにする。
    // 引数の最後に置くのは、既存の引数（タイトル・日・開始・終了）の位置を変えないため。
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

// メモ欄をすべて入れ替える。タグの行だけを差し替えた文字列は、呼び出し側が core（`caltag::set`）で作成して渡す。
// どこを書き換えるかの判断は、このコマンドには書かないため。
case "notes":
    need()
    guard args.count >= 3, let e = find(args[1], args.count >= 4 ? args[3] : "") else {
        no("その予定は、もうありません")
    }
    guardOnly(e)
    // **空のメモも受け付ける。** タグをすべて外すと、メモが空文字になることがあるため。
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

// **タイトルと日時を変更する**（依頼 754）。時刻を誤った予定を、削除せずに修正できるようにするため。
//
// 引数は `add` と同じ並び（タイトル・日・開始・終了・いつまで）とする。開始を空にすると終日になる。
// **登録してよいかの判定は、呼び出し側が core（`evcheck`）で済ませている。**
// このコマンドは、読み取れない日付だけをエラーにする。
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
    // 終了が無い場合と、開始より前の場合は、開始の1時間後にする（`add` と同じ）。終日の予定は、その日の終わりまでとする。
    e.endDate = at == nil ? max(end, start) : (end > start ? end : start.addingTimeInterval(3600))
    // **タグを変更した場合は、日時と同じ1回の保存で書き込む**（依頼 754）。
    // 2回に分けて保存すると、繰り返しの回の日時を移動したあとに、2回目の保存が移動前の日付で
    // その回を探し、見つからないため。
    if args.count >= 9 { e.notes = args[8].isEmpty ? nil : args[8] }
    do { try store.save(e, span: .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true])

// **予定を別の予定表へ移す**（依頼 808）。「グループと共有する」「自分だけにする」で使う。
// 予定表の名前を省くと、既定の予定表（予定を登録するときの「自分だけ」と同じ予定表）へ移す。
// 繰り返しの予定は、その回から先をまとめて移す。EventKit は1回分だけを別の予定表へ移せないため。
case "move":
    need()
    guard args.count >= 3, let e = find(args[1], args[2]) else {
        no("その予定は、もうありません")
    }
    guardOnly(e)
    let wantCal: String? = args.count >= 4 && !args[3].isEmpty ? args[3] : only
    if let only, wantCal != only { no("試験のあいだは「\(only)」の予定表にしか書き込みません") }
    var into: EKCalendar? = store.defaultCalendarForNewEvents
    if let w = wantCal {
        into = store.calendars(for: .event).first { $0.title == w }
        if into == nil { no("「\(w)」という予定表が、この Mac にありません") }
    }
    guard let into, into.allowsContentModifications else { no("移す先の予定表に書き込めません") }
    e.calendar = into
    do { try store.save(e, span: e.hasRecurrenceRules ? .futureEvents : .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true])

// **試験の予定表を作成・削除する**（`shelf make` / `shelf drop`）。試験のとき（`AMBER_CAL_ONLY`）だけ動作する。
// 通常の amber は、予定表を作成も削除もしないため。
// 作成先は「このMac内」だけとする。iCloud に作成すると、iPhone にも同期されるため。
case "shelf":
    need()
    guard let only else { no("この操作は試験のときだけ使えます") }
    let have = store.calendars(for: .event).filter { $0.title == only }
    // 毎週の予定を1件登録する（`shelf weekly タイトル 日 時刻`）。繰り返しの予定の特定の回を修正・削除する試験に使う。
    // amber の画面からは、繰り返しの予定を作成できないため。
    if args.count >= 5 && args[1] == "weekly" {
        guard let c = have.first else { no("先に「\(only)」を作成してください") }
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
            guard c.source?.sourceType == .local else { no("「\(only)」が「このMac内」にないため、削除しません") }
            do { try store.removeCalendar(c, commit: true) } catch { no(error.localizedDescription) }
        }
        out(["ok": true, "dropped": have.count])
    }
    if let c = have.first {
        guard c.source?.sourceType == .local else { no("「\(only)」は「このMac内」以外の場所にあります") }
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

/// 予定を識別子で探す。**繰り返しの予定は、対象の回を日付で探す**（依頼 756）。
///
/// 繰り返しの予定は、どの回も同じ識別子（`eventIdentifier`）を持つ。
/// 識別子だけで探すと、OS は**最初の回**を返すため、3回目を削除したつもりで1回目が削除される。
/// その回の日付が渡された場合は、その日の予定から識別子の一致するものを選ぶ。
/// 見つからない場合（日付が渡されない・日付が異なる）は、識別子だけで探す。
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

/// 予定表の取得元を、画面に表示する名前にする。
///
/// **端末の中だけの予定表は、API が取得元の名前を「Default」と返すことがある**（依頼 710。iPhone で確認済み）。
/// この Mac で何が返るかは確認していない。amber-cal は署名し直すと予定表への許可を失い、
/// 許可を出すには利用者の操作が必要なため。iPhone 版と同じ名前に言い換える。
/// 「Default」のまま表示するより分かりやすいため。
func sourceWord(_ s: EKSource?) -> String {
    guard let s else { return "" }
    if s.sourceType == .local { return "このパソコン" }
    return s.title
}

/// 予定表の色を `#rrggbb` の形にする。読み取れない場合は空にする。
///
/// **sRGB に変換してから読み取る。** 予定表の色は広い色空間で返ることがあり、
/// そのまま成分を取り出すと、画面で表示される色と一致しないため。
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
        "title": e.title ?? "（タイトルなし）",
        "id": e.eventIdentifier ?? "",
        "place": e.location ?? "",
        "from": e.calendar?.title ?? "",
        // **メモ欄をそのまま渡す。** 誰の予定かを示すタグはメモ欄の最後の行にあるが、
        // **タグを読み取る判断は core（`caltag`）が行う。** このコマンドで切り出すと、
        // デスクトップ版と iPhone 版で解釈が2通りになるため。
        "notes": e.notes ?? "",
        // 何分前に通知するか（依頼 753）。画面では使っていない。
        // 登録したアラームが予定表に入ったかを、試験が確認するために渡す。
        "alarms": (e.alarms ?? []).map { Int((-$0.relativeOffset / 60).rounded()) },
    ]
}
