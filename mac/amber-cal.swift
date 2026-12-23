// 予定表を EventKit で操作するコマンド（依頼 462）。EventKit を呼び出せないデスクトップ版（Electron）が使う。
// 結果は JSON を1行で返す。サブコマンドの一覧と詳しい説明: docs/source-notes.ja.md

import EventKit
import Foundation

let store = EKEventStore()

/// 試験のときに読み書きする、ただ1つの予定表の名前（`AMBER_CAL_ONLY`）。通常の利用では nil である。
/// 試験の予定が利用者の予定表に登録されないように、デスクトップ版が試験のときだけ渡す（依頼 757）。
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

/// 読み込む予定表を返す。試験のときは、試験の予定表だけを返す（利用者の予定を試験の画面に表示しないため）。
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

/// 予定表への許可を確認し、許可されたかを返す。
/// 呼び出し側に結果を1行で返すため、利用者が答えるまで最大 60 秒待つ。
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
// 許可の状態によって画面の対処が違うため、`status` も返す（依頼 760）。
// 0 は未確認、1 は管理者による制限、2 は拒否、3 はフルアクセス、4 は書き込みのみを表す。
case "ask":
    let ok = ask()
    out(["ok": ok, "status": EKEventStore.authorizationStatus(for: .event).rawValue])

// 予定表の一覧を、名前の順に返す。カレンダー表示設定で、表示する予定表を選択するために使う。
// 名前の同じ予定表を区別できるように、取得元と書き込みの可否も返す（依頼 705）。表示の文字は core が作る。
case "calendars":
    need()
    let all = shelves().sorted { $0.title < $1.title }
    out(["ok": true,
         "calendars": all.map { $0.title },
         "shelves": all.map { [
            "title": $0.title,
            "source": sourceWord($0.source),
            // 予定表の色。カレンダーアプリの色と揃えるために渡し、読み取れない場合は空にする（依頼 711）。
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
        // 予定は1件を1行で渡す。日ごとに並べる処理は、core の `calspread` が行う（依頼 718）。
        // 終わりの時刻は、週と日の表で予定の高さを決めるために使う。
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
    // 書き込む予定表は、名前で指定する（依頼 544）。Google の id は EventKit の id と一致しないためである。
    // 指定が無い場合は、既定の予定表に書き込む。試験のときは、試験の予定表だけに書き込む。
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
    // 「いつまで」が渡された場合は、終わりの日まで予定を伸ばす（依頼 753・iPhone 版の依頼 700 と同じ）。
    // 時刻つきの予定は終わりの日の終了の時刻まで、終日の予定は終わりの日の終わりまでにする。
    if args.count >= 8 && !args[7].isEmpty {
        let until: String? = args.count >= 5 && !args[4].isEmpty ? args[4] : nil
        let text = at == nil ? args[7] : args[7] + " " + (until ?? at ?? "")
        guard let last = f.date(from: text) else { no("「いつまで」の日付を読めませんでした") }
        if last > (e.endDate ?? start) { e.endDate = last }
    }
    // 予定の何分前に通知するかを受け取り、アラームとして OS に登録する（依頼 753）。
    // 「10分前」のような言葉は、呼び出し側が core の `alarmmin` で数に変換して渡す。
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

// メモ欄をすべて入れ替える。
// タグの行だけを差し替えた文字列は、呼び出し側が core の `caltag::set` で作成して渡す。
case "notes":
    need()
    guard args.count >= 3, let e = find(args[1], args.count >= 4 ? args[3] : "") else {
        no("その予定は、もうありません")
    }
    guardOnly(e)
    // タグをすべて外すとメモが空になる場合があるため、空のメモも受け付ける。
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

// 予定のタイトルと日時を変更する（依頼 754）。引数の並びは `add` と同じで、開始を空にすると終日になる。
// 登録してよいかは呼び出し側が core の `evcheck` で確認するため、読み取れない日付だけをエラーにする。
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
    // 終日の予定は、終わりの日の終わりまでとする。
    // 時刻つきの予定で、終了が無い場合と開始より前の場合は、開始の1時間後にする（`add` と同じ）。
    e.endDate = at == nil ? max(end, start) : (end > start ? end : start.addingTimeInterval(3600))
    // タグの変更は、日時の変更と同じ1回の保存で書き込む（依頼 754）。
    // 2回に分けると、2回目の保存が移動前の日付で繰り返しの回を探し、見つけられないためである。
    if args.count >= 9 { e.notes = args[8].isEmpty ? nil : args[8] }
    do { try store.save(e, span: .thisEvent) } catch { no(error.localizedDescription) }
    out(["ok": true])

// 予定を別の予定表へ移す（依頼 808）。予定表の名前を省くと、既定の予定表へ移す。
// EventKit は繰り返しの1回分だけを移せないため、繰り返しの予定は、指定した回から先をまとめて移す。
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

// 試験の予定表を作成・削除する（`shelf make`・`shelf drop`）。試験のとき（`AMBER_CAL_ONLY`）だけ動作する。
// iCloud に作成すると iPhone にも同期されるため、パソコンの中だけの予定表として作成する。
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

/// 予定を識別子で探す。日付が渡された場合は、日付の一致する回を先に探す（依頼 756）。
/// 繰り返しの予定はどの回も識別子が同じで、識別子だけで探すと、OS が最初の回を返すためである。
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

/// 予定表の取得元を、画面に表示する名前で返す。
/// 端末の中だけの予定表は、API が「Default」と返す場合があるため、「このパソコン」とする（依頼 710）。
func sourceWord(_ s: EKSource?) -> String {
    guard let s else { return "" }
    if s.sourceType == .local { return "このパソコン" }
    return s.title
}

/// 予定表の色を `#rrggbb` の形で返す。読み取れない場合は空を返す。
/// 画面の色と一致させるため、sRGB に変換してから成分を取り出す。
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
        // メモ欄をそのまま渡す。最後の行に書かれた、だれの予定かを示すタグは、core の `caltag` が読み取る。
        "notes": e.notes ?? "",
        // 何分前に通知するか（依頼 753）。画面では使っていない。
        // 登録したアラームが予定表に入ったかを、試験が確認するために渡す。
        "alarms": (e.alarms ?? []).map { Int((-$0.relativeOffset / 60).rounded()) },
    ]
}
