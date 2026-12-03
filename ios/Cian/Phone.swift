import EventKit
import Foundation

/// **この iPhone の予定表**を参照・更新する（依頼 460）。
///
/// iOS の設定に追加してあるカレンダー（Google・iCloud・会社のカレンダー）を、
/// amber はそのまま参照し、そのまま更新できる。**amber はキーを一つも預からない。**
/// アカウントを管理するのは iPhone で、amber は iPhone の予定表を使うだけのためである。
///
/// 購読した予定表（`Away`・iCal）との違いは、**この予定表には書き込める**ことである。
/// 購読した予定表は参照用の形式で、書き戻す手段が無い。
@MainActor
enum Phone {
    private static let store = EKEventStore()

    /// 予定表を参照する許可を、利用者に確認したことがあるか。
    /// **確認する前の状態を、断られた状態として扱わない。**「まだ確認していない」と
    /// 「断られた」は別の状態で、断られた場合だけは設定アプリへ案内する必要があるため。
    static var asked: Bool {
        EKEventStore.authorizationStatus(for: .event) != .notDetermined
    }

    static var allowed: Bool {
        EKEventStore.authorizationStatus(for: .event) == .fullAccess
    }

    /// 予定表を参照する許可を求める。**利用者がボタンをタップしたときだけ求める。**
    /// 起動した直後に求めると、利用者は理由が分からないまま断るため。
    @discardableResult
    static func ask() async -> Bool {
        if allowed { return true }
        return (try? await store.requestFullAccessToEvents()) ?? false
    }

    /// この端末にある予定表の一覧（依頼 545）。名前で予定表を指定するために使う。
    /// 下の `calendars` は予定表の名前の一覧で、表示設定で表示・非表示を切り替えるために使う。
    static var calendarObjects: [EKCalendar] { store.calendars(for: .event) }

    static var calendars: [String] {
        guard allowed else { return [] }
        var seen: [String] = []
        for c in store.calendars(for: .event) where !seen.contains(c.title) { seen.append(c.title) }
        return seen
    }

    /// この端末にある予定表を、**提供元と、書き込めるかどうかを添えて**返す（依頼 705）。
    ///
    /// 画面に表示する 1 行は core（`callist`）が作成する。まとめ方も、括弧の中の並べ方も、
    /// 「読むだけ」と表示するかどうかも、すべて core が決める。
    /// **この関数が決めるのは、この OS での提供元の呼び名だけである**（下の `sourceWord`）。
    /// 呼び名は iPhone と Mac で異なってよく、iPhone は「このiPhone」、Mac は「このパソコン」とする。
    /// 提供元を添えないと、iCloud・Gmail・端末の中だけの予定表が同じ表示になり、
    /// 利用者が**どの予定表かを区別できないため。**
    ///
    /// **提供元の呼び名は、原則として OS の名前をそのまま渡す。** iOS は
    /// Google のアカウントを「Gmail」、購読している予定表を「その他」と呼ぶ。
    /// このため、設定アプリに表示される文字と一致する。
    ///
    /// **ただし、端末の中だけの予定表について、iOS の API は「Default」を返す**（依頼 710）。
    /// 設定アプリは同じ予定表を「このiPhone」と表示するので、**API の字は人に
    /// 見せられない。** その場合だけ、amber が呼び名を言い換える。
    /// 「Default」では、iCloud の予定表か端末の中だけの予定表かを区別できない。
    /// その違いは、**予定表を共有できるかどうかを決めるため**、利用者に区別できる必要がある。
    ///
    /// **予定表の色も渡す**（依頼 711）。iPhone が予定表ごとに設定している色をそのまま使う。
    /// このため、カレンダーアプリに表示される色と一致し、**設定を変更しなくても**
    /// 家族の予定表と色で区別できる。色を読み込めない場合は空を渡し、画面は従来の色で塗る。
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
    ///
    /// **sRGB に変換してから読み取る。** 予定表の色は iPhone の広い色空間で
    /// 渡されることがあり、そのまま成分を読み取ると画面の色と一致しないため。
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

        // **日ごとに並べるのは core**（`calspread`・依頼 718）。この関数は予定 1 件を
        // 1 つの要素にして core へ渡し、返ってきた「何番目の予定を、どの日に、何時で」を
        // 予定の一覧にする。
        //
        // 日ごとの並べ方を core の 1 か所にまとめるのは、時刻つきで日をまたぐ予定も、
        // ノートの予定と同じ規則ですべての日に表示するためである。
        // この規則では、二日目から先の予定は時刻なしで表示する。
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
            // **週と日の表で描く終わりの時刻は core が決める**（`month::slot_end`・依頼 751・807）。
            // 日をまたぐ予定の始まりの日は、その日の終わり（`24:00`）まで描く。
            let e = events[i]
            s.to = r["to"] as? String
            // **予定そのものの始まりと終わりを設定する**（依頼 754）。この値は修正画面の
            // 初期値に使う。`first` は、繰り返しの予定のどの回かを指す日としても使う。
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
            // **パスの代わりに、iOS が予定に付ける識別子（`eventIdentifier`）を保存する。**
            // あとでその予定を開く・修正する際に必要になるため。
            path: e.eventIdentifier ?? "",
            kind: "here",
            place: e.location ?? "",
            from: e.calendar?.title ?? "",
            // **メモ欄をそのまま読み込む**（依頼 547）。どの行がタグの行かは、ここでは判断しない。
            // タグの行の読み取りは core の 1 か所だけで行う。iPhone 版にも同じ処理を書くと、
            // デスクトップ版と iPhone 版で読み方が二通りになるため。
            notes: e.notes ?? "")
    }

    /// 予定を 1 件登録する。**書き込める予定表が無い場合は、エラーで理由を返す。**
    /// `into` に予定表の名前を渡すと、その予定表に書き込む（依頼 545）。
    /// グループカレンダーは端末に同期された予定表の 1 つなので、**名前でしか指定できない**ため。
    /// `notes` はメモ欄で、最後の行に誰の予定かを示すタグが入る。
    ///
    /// `until` は**日をまたぐ予定の最後の日**（依頼 700・`yyyy-MM-dd`）。
    /// `alarm` は「10分前」のような言葉（依頼 701）。アラームは端末の予定表に
    /// 登録するので、**アラームで通知するのは OS** で、amber が起動している必要はない。
    static func add(title: String, day: String, at: String?, end: String? = nil,
                    until: String? = nil, alarm: String? = nil,
                    notes: String = "", into: String = "") throws {
        var target = store.defaultCalendarForNewEvents
        if !into.isEmpty {
            // **予定表が「無い」場合と「書き込めない」場合を、別のエラーにする**（依頼 705）。
            // 同じエラーにすると、祝日や購読している予定表をグループに選択した利用者は、
            // 存在する予定表を「無い」と表示され、待てば登録できると考えて何度も試すため。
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
        // **日をまたぐ予定の場合は、終わりを最後の日まで延ばす**（依頼 700）。
        // 終日の予定は最後の日の終わりまで、時刻つきの予定は最後の日の終わりの時刻までとする。
        if let until, let last = when(until, at == nil ? nil : end), last > e.endDate ?? start {
            e.endDate = last
        }
        // **アラームは端末の予定表に登録する**（依頼 701）。アラームで通知するのは OS なので、
        // amber が起動していなくても通知されるため。
        if let alarm, let before = Self.before(alarm) {
            e.addAlarm(EKAlarm(relativeOffset: before))
        }
        if !notes.isEmpty { e.notes = notes }
        try store.save(e, span: .thisEvent)
    }

    /// 「10分前」のような言葉を、秒（負の数）に変換する（依頼 701）。
    /// 読み取れない言葉の場合は `nil` を返し、アラームを登録しない。
    /// 誤った時刻に通知しないため。
    /// **言葉の読み取りは core の 1 か所で行う**（依頼 739・`note::alarm_minutes`）。
    /// iPhone 版にも同じ表を書くと、言葉を 1 つ追加した際に片方だけ読み取れなくなるため。
    static func before(_ word: String) -> TimeInterval? {
        guard let got = try? Cian.call("alarmmin", ["word": word]),
              let min = got["min"] as? Int else { return nil }
        return -TimeInterval(min * 60)
    }

    /// **全員に通知する予定を、この端末の予定表から読み取る**（依頼 701）。
    ///
    /// 予定表のアラーム（`EKAlarm`）は**登録した端末にしか保存されない**ので、
    /// 同期した相手の端末では通知されない。そこで、メモ欄の最後の行に
    /// `#全員に通知:10分前` と書いてある予定は、**予定を受け取った端末が自分で
    /// 通知を登録する。** 通知を登録するのは `NotesStore` で、この関数は必要な情報を返す。
    ///
    /// **言葉を何分前かに変換するのは core である**（`caltag` が `alarmMin` を返す）。
    /// ここで変換すると、ノートの予定と端末の予定表の予定で、読み方が二通りになるため。
    ///
    /// 通知の時刻を過ぎた予定は返さない。登録すると、開いた直後に過去の予定が通知されるため。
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
    /// 総ざらいだけが使う関数で、毎週の予定を 1 件登録する（依頼 754）。amber の画面からは
    /// 繰り返しの予定を作成できないため、繰り返しの回を指定して修正・削除する試験のために使う。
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

    /// 予定を識別子で探す。**繰り返しの予定は、その回を日付で探す**（依頼 754・
    /// `amber-cal` の `find` と同じ）。
    ///
    /// 繰り返しの予定は、どの回も同じ識別子（`eventIdentifier`）を持っている。
    /// 識別子だけで探すと iOS は**最初の回**を返すため、三回目を削除したつもりで
    /// 一回目が削除される。このため、その回の日付（`yyyy-MM-dd`）が渡された場合は、
    /// その日の予定から識別子の一致するものを選ぶ。見つからない場合は、識別子だけで探す。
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

    /// 予定を削除する。`day` はその回の始まりの日で、繰り返しの予定のどの回かを指定する。
    static func drop(_ id: String, day: String = "") throws {
        guard let e = find(id, day) else { throw Trouble.gone }
        try store.remove(e, span: .thisEvent)
    }

    /// 予定を別の予定表へ移す（依頼 808）。`into` が空の場合は、既定の予定表（登録するときの「自分だけ」）へ移す。
    ///
    /// 繰り返しの予定は、その回から先をまとめて移す。iOS は1回分だけを別の予定表へ移せないため
    /// （デスクトップ版の `amber-cal move` と同じ）。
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

    /// **予定のタイトルと日時を修正する**（依頼 754）。
    /// 引数は `amber-cal update` と同じ形である。`at` が `nil` の場合は終日、`until` は
    /// 日をまたぐ予定の最後の日を表す。`notes` を渡した場合のみ、メモ欄も入れ替える
    /// （タグを修正した場合に使い、タイトル・日時と同じ 1 回の保存で書き込む）。
    ///
    /// 登録してよいかどうかは、呼び出す側が事前に core で判定している（`evcheck`）。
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

    /// メモ欄の全体を入れ替える（依頼 712・`amber-cal notes` と同じ）。
    ///
    /// タグの行だけを差し替えた文字列は、**呼び出す側が core で作成して渡す**（`caltagset`）。
    /// この関数は OS に書き込むだけで、「どこを書き換えるか」は判断しない。
    /// iPhone 版で判断すると、同じ予定が端末によって異なる内容になるため。
    ///
    /// **空の文字列も書き込める。** 色とタグをすべて外すと、メモ欄が空になることがあるため。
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
        /// 名前で指定した予定表が、この端末に見つからない（依頼 545）。
        case noNamed(String)
        /// 予定表はあるが、参照のみで書き込めない（依頼 705）。
        case readOnly(String)
        var errorDescription: String? {
            switch self {
            case .noCalendar: return "書ける予定表がこの iPhone にありません。"
            case .badDay: return "日付を読めませんでした。"
            case .gone: return "その予定は、もうありません。"
            // **通知せずに自分の予定表へ登録することはしない。** グループと共有するつもりで
            // 登録した予定が、ほかの人に表示されない予定表に入ってしまうため。
            case .noNamed(let name):
                return "「\(name)」がこの iPhone のカレンダーにまだありません。"
                    + "少し待ってから、もう一度お試しください。"
            // **待っても登録できないことを表示する。** 祝日や購読している予定表は
            // 参照のみで、待っても書き込めるようにはならないため。
            case .readOnly(let name):
                return "「\(name)」は参照のみの予定表のため、予定を追加できません。"
                    + "カレンダー表示設定の「グループ」で、書き込みできる予定表を選択してください。"
            }
        }
    }
}
