import EventKit
import Foundation

/// iPhone の予定表（Google・iCloud など、iOS の設定に追加してあるカレンダー）を参照・更新する（依頼 460）。
/// アカウントは iPhone が管理し、amber は保存しない。購読する予定表（`Away`）と違い、書き込める。
@MainActor
enum Phone {
    private static let store = EKEventStore()

    /// 予定表を参照する許可を、利用者に確認したことがあるか。
    /// 確認する前の状態と、断られた状態を区別するために使う。
    static var asked: Bool {
        EKEventStore.authorizationStatus(for: .event) != .notDetermined
    }

    static var allowed: Bool {
        EKEventStore.authorizationStatus(for: .event) == .fullAccess
    }

    /// 予定表を参照する許可を求め、許可されたかを返す。
    @discardableResult
    static func ask() async -> Bool {
        if allowed { return true }
        return (try? await store.requestFullAccessToEvents()) ?? false
    }

    /// iPhone にある予定表の一覧（依頼 545）。名前で予定表を指定するために使う。
    /// `calendars` は重複を除いた名前の一覧で、グループカレンダーがあるかの確認に使う。
    static var calendarObjects: [EKCalendar] { store.calendars(for: .event) }

    static var calendars: [String] {
        guard allowed else { return [] }
        var seen: [String] = []
        for c in store.calendars(for: .event) where !seen.contains(c.title) { seen.append(c.title) }
        return seen
    }

    /// iPhone にある予定表を、提供元・色・書き込めるかどうかを添えて返す（依頼 705・711）。
    /// 同じ名前の予定表を区別するために使う。画面に表示する文字は、core の `callist` が作成する。
    static var shelves: [[String: Any]] {
        guard allowed else { return [] }
        return store.calendars(for: .event).map { c in
            ["title": c.title,
             "source": sourceWord(c.source),
             "color": hexOf(c.cgColor),
             "writable": c.allowsContentModifications]
        }
    }

    /// 予定表の提供元を、画面に表示する名前にして返す。
    private static func sourceWord(_ s: EKSource?) -> String {
        guard let s else { return "" }
        if s.sourceType == .local { return "このiPhone" }
        return s.title
    }

    /// 予定表の色を `#rrggbb` の形にする。読み込めない場合は空を返す。
    /// 予定表の色は広い色空間で渡される場合があり、sRGB に変換しないと画面の色と一致しないため。
    private static func hexOf(_ c: CGColor?) -> String {
        guard let c,
              let space = CGColorSpace(name: CGColorSpace.sRGB),
              let same = c.converted(to: space, intent: .defaultIntent, options: nil),
              let p = same.components, p.count >= 3
        else { return "" }
        let v = p.prefix(3).map { Int((max(0, min(1, $0)) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", v[0], v[1], v[2])
    }

    /// 指定した月の予定を返す。
    static func month(_ year: Int, _ month: Int) -> [Calendaring.Slot] {
        guard allowed else { return [] }
        var cal = Calendar(identifier: .gregorian)
        cal.firstWeekday = 2
        guard let from = cal.date(from: DateComponents(year: year, month: month, day: 1)),
              let to = cal.date(byAdding: DateComponents(month: 1), to: from)
        else { return [] }
        let found = store.events(matching:
            store.predicateForEvents(withStart: from, end: to, calendars: nil))
        let day = DateFormatter()
        day.dateFormat = "yyyy-MM-dd"
        let clock = DateFormatter()
        clock.dateFormat = "HH:mm"

        // 予定を core の `calspread` に渡し、日ごとの予定の一覧にする（依頼 718）。
        // 日をまたぐ予定も、ノートの予定と同じ規則で、すべての日に表示するため。
        var events: [EKEvent] = []
        var asks: [[String: Any]] = []
        for e in found {
            guard let start = e.startDate else { continue }
            let end = e.endDate ?? start
            events.append(e)
            asks.append([
                "start": day.string(from: start),
                "at": e.isAllDay ? "" : clock.string(from: start),
                "end": day.string(from: end),
                "endAt": e.isAllDay ? "" : clock.string(from: end),
                "allDay": e.isAllDay,
            ])
        }
        let last = cal.date(byAdding: .day, value: -1, to: to) ?? to
        guard let got = try? Cian.call("calspread", [
            "from": day.string(from: from), "to": day.string(from: last), "events": asks,
        ]), let rows = got["slots"] as? [[String: Any]] else { return [] }
        var out: [Calendaring.Slot] = []
        for r in rows {
            guard let i = r["i"] as? Int, i < events.count, let d = r["day"] as? String else { continue }
            var s = slot(events[i], d, r["at"] as? String)
            // 週と日の表で描く終わりの時刻は、core が決める（`month::slot_end`・依頼 751・807）。
            // 日をまたぐ予定の始まりの日は、`24:00` まで描く。
            let e = events[i]
            s.to = r["to"] as? String
            // 予定そのものの始まりと終わり（依頼 754）。修正画面の初期値と、繰り返しの回の指定に使う。
            s.span = Calendaring.Span(first: asks[i]["start"] as? String ?? d,
                                      firstAt: asks[i]["at"] as? String ?? "",
                                      last: asks[i]["end"] as? String ?? d,
                                      lastAt: asks[i]["endAt"] as? String ?? "",
                                      allDay: e.isAllDay)
            out.append(s)
        }
        return out
    }

    private static func slot(_ e: EKEvent, _ day: String, _ at: String?) -> Calendaring.Slot {
        Calendaring.Slot(
            day: day, at: at,
            title: e.title ?? "（タイトルなし）",
            // パスの代わりに、iOS が予定に付ける識別子を保存する。予定を開く・修正するときに使う。
            path: e.eventIdentifier ?? "",
            kind: "here",
            place: e.location ?? "",
            from: e.calendar?.title ?? "",
            // メモ欄はそのまま渡す（依頼 547）。タグの行を読み取る処理は、core の `caltag` にある。
            notes: e.notes ?? "")
    }

    /// 予定を1件登録する。`into` の名前の予定表に書き込み、空の場合は既定の予定表に書き込む（依頼 545）。
    /// `until` は日をまたぐ予定の最後の日、`alarm` は「10分前」のような文字列である（依頼 700・701）。
    static func add(title: String, day: String, at: String?, end: String? = nil,
                    until: String? = nil, alarm: String? = nil,
                    notes: String = "", into: String = "") throws {
        var target = store.defaultCalendarForNewEvents
        if !into.isEmpty {
            // 予定表が無い場合と、書き込めない場合を、別のエラーにする（依頼 705）。
            // 参照のみの予定表では、同期を待っても登録できないことを、利用者に伝えるため。
            let same = calendarObjects.filter { $0.title == into }
            guard !same.isEmpty else { throw Trouble.noNamed(into) }
            target = same.first { $0.allowsContentModifications }
            guard target != nil else { throw Trouble.readOnly(into) }
        }
        guard let cal = target else {
            throw Trouble.noCalendar
        }
        guard let start = when(day, at) else { throw Trouble.badDay }
        let e = EKEvent(eventStore: store)
        e.calendar = cal
        e.title = title
        e.startDate = start
        if at == nil {
            e.isAllDay = true
            e.endDate = start
        } else if let end, let till = when(day, end), till > start {
            // 終わりの時刻を設定する（デスクトップ版と同じ・依頼 493）。
            // 終わりの時刻が開始より前の場合は、開始の一時間後にする。
            e.endDate = till
        } else {
            e.endDate = start.addingTimeInterval(60 * 60)
        }
        // 日をまたぐ予定の場合は、終わりを最後の日まで延ばす（依頼 700）。
        if let until, let last = when(until, at == nil ? nil : end), last > e.endDate ?? start {
            e.endDate = last
        }
        // アラームは iPhone の予定表に登録する（依頼 701）。
        // 通知は OS が行うため、amber が起動していなくても表示される。
        if let alarm, let before = Self.before(alarm) {
            e.addAlarm(EKAlarm(relativeOffset: before))
        }
        if !notes.isEmpty { e.notes = notes }
        try store.save(e, span: .thisEvent)
    }

    /// 「10分前」のような文字列を、予定の開始からの秒数（負の数）に変換する（依頼 701）。
    /// 変換は core の `alarmmin` が行い、読み取れない場合は `nil` を返す（依頼 739）。
    static func before(_ word: String) -> TimeInterval? {
        guard let got = try? Cian.call("alarmmin", ["word": word]),
              let min = got["min"] as? Int else { return nil }
        return -TimeInterval(min * 60)
    }

    /// メモ欄に `#全員に通知:10分前` のように書いてある予定と、通知の時刻を返す（依頼 701）。
    /// 予定表のアラームは登録した端末でしか通知されず、受け取った端末でも通知を登録する必要があるため。
    static func sharedAlarms(days: Int = 60) -> [(id: String, title: String, at: Date)] {
        guard allowed else { return [] }
        let now = Date()
        guard let to = Calendar.current.date(byAdding: .day, value: days, to: now) else {
            return []
        }
        let found = store.events(matching:
            store.predicateForEvents(withStart: now, end: to, calendars: nil))
        let memos = found.map { $0.notes ?? "" }
        guard !memos.isEmpty,
              let got = try? Cian.call("caltag", ["notes": memos]),
              let each = got["each"] as? [[String: Any]] else { return [] }
        var out: [(id: String, title: String, at: Date)] = []
        for (i, e) in found.enumerated() where i < each.count {
            guard let mins = each[i]["alarmMin"] as? Int,
                  let start = e.startDate,
                  let id = e.eventIdentifier else { continue }
            let at = start.addingTimeInterval(-Double(mins) * 60)
            if at > now { out.append((id: id, title: e.title ?? "", at: at)) }
        }
        return out
    }

    #if DEBUG
    /// 毎週の予定を1件登録する（依頼 754）。繰り返しの回を指定して修正・削除する総ざらいだけが使う。
    /// amber の画面からは、繰り返しの予定を作成できないため。
    static func addWeekly(title: String, day: String, at: String) throws -> String {
        guard let cal = store.defaultCalendarForNewEvents else { throw Trouble.noCalendar }
        guard let start = when(day, at) else { throw Trouble.badDay }
        let e = EKEvent(eventStore: store)
        e.calendar = cal
        e.title = title
        e.startDate = start
        e.endDate = start.addingTimeInterval(3600)
        e.addRecurrenceRule(EKRecurrenceRule(recurrenceWith: .weekly, interval: 1, end: nil))
        try store.save(e, span: .futureEvents)
        return e.eventIdentifier ?? ""
    }

    /// 総ざらいの後片づけに使う関数で、繰り返しの予定を、先の回まですべて削除する。
    static func dropAll(_ id: String) {
        guard let e = store.event(withIdentifier: id) else { return }
        try? store.remove(e, span: .futureEvents)
    }
    #endif

    /// 予定を識別子で探す（依頼 754・`amber-cal` の `find` と同じ）。`day` を渡すと、同じ日の回を優先する。
    /// 繰り返しの予定はどの回も識別子が同じで、識別子だけで探すと、iOS が最初の回を返すため。
    static func find(_ id: String, _ day: String = "") -> EKEvent? {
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

    /// 予定を削除する。`day` には、繰り返しの予定のうち削除する回の、始まりの日を渡す。
    static func drop(_ id: String, day: String = "") throws {
        guard let e = find(id, day) else { throw Trouble.gone }
        try store.remove(e, span: .thisEvent)
    }

    /// 予定を別の予定表へ移す（依頼 808）。`into` が空の場合は、既定の予定表（「自分だけ」）へ移す。
    /// 繰り返しの予定は、指定した回から先をまとめて移す。iOS は、1回分だけを移せないため。
    static func move(_ id: String, day: String, into: String) throws {
        guard let e = find(id, day) else { throw Trouble.gone }
        let to = into.isEmpty ? store.defaultCalendarForNewEvents
            : store.calendars(for: .event).first { $0.title == into }
        guard let to, to.allowsContentModifications else { throw Trouble.gone }
        e.calendar = to
        try store.save(e, span: e.hasRecurrenceRules ? .futureEvents : .thisEvent)
    }

    /// 予定のタイトルを修正する。
    static func rename(_ id: String, to title: String, day: String = "") throws {
        guard let e = find(id, day) else { throw Trouble.gone }
        e.title = title
        try store.save(e, span: .thisEvent)
    }

    /// 予定のタイトルと日時を修正する（依頼 754）。`at` が `nil` の場合は、終日の予定にする。
    /// `until` は最後の日、`notes` はメモ欄である。登録できるかは、呼び出す側が `evcheck` で確認する。
    static func update(_ id: String, occurrence: String, title: String, day: String,
                       at: String?, end: String?, until: String?, notes: String? = nil) throws {
        guard let e = find(id, occurrence) else { throw Trouble.gone }
        let last = until ?? day
        guard let start = when(day, at), let till = when(last, at == nil ? nil : (end ?? at)) else {
            throw Trouble.badDay
        }
        e.title = title
        e.isAllDay = at == nil
        e.startDate = start
        // 終わりが無い場合と、終わりが開始より前の場合は、開始の一時間後にする（`add` と同じ）。
        // 終日の予定は、最後の日の終わりまでとする。
        e.endDate = at == nil ? max(till, start) : (till > start ? till : start.addingTimeInterval(3600))
        if let notes { e.notes = notes.isEmpty ? nil : notes }
        try store.save(e, span: .thisEvent)
    }

    /// メモ欄の全体を入れ替える（依頼 712・`amber-cal notes` と同じ）。空の文字列も書き込む。
    /// 書き込む文字列は、呼び出す側が core の `caltagset` で作成する。
    static func setNotes(_ id: String, _ text: String, day: String = "") throws {
        guard let e = find(id, day) else { throw Trouble.gone }
        e.notes = text.isEmpty ? nil : text
        try store.save(e, span: .thisEvent)
    }

    private static func when(_ day: String, _ at: String?) -> Date? {
        let f = DateFormatter()
        f.dateFormat = at == nil ? "yyyy-MM-dd" : "yyyy-MM-dd HH:mm"
        return f.date(from: at == nil ? day : day + " " + (at ?? ""))
    }

    enum Trouble: LocalizedError {
        case noCalendar, badDay, gone
        /// 名前で指定した予定表が、iPhone に見つからない（依頼 545）。
        case noNamed(String)
        /// 予定表はあるが、参照のみで書き込めない（依頼 705）。
        case readOnly(String)
        var errorDescription: String? {
            switch self {
            case .noCalendar: return "予定を追加できる予定表が、この iPhone にありません。iPhone の「設定」でカレンダーのアカウントを追加するか、「カレンダー」アプリで予定表を作成してください。"
            case .badDay: return "日付を読めませんでした。"
            case .gone: return "その予定は、もうありません。"
            // 指定された予定表が無い場合は、既定の予定表に登録せず、エラーを表示する。
            // グループと共有する予定が、ほかの人に表示されない予定表に登録されるため。
            case .noNamed(let name):
                return "「\(name)」がこの iPhone のカレンダーにまだありません。"
                    + "少し待ってから、もう一度お試しください。"
            // 祝日や購読している予定表は、待っても書き込めるようにならないため、別の予定表の選択を求める。
            case .readOnly(let name):
                return "「\(name)」は参照のみの予定表のため、予定を追加できません。"
                    + "カレンダー表示設定の「グループ」で、書き込みできる予定表を選択してください。"
            }
        }
    }
}
