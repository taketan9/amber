import EventKit
import Foundation

/// **この iPhone の予定表**（依頼 460）── 読み書きの両方。
///
/// iOS の設定に足してあるカレンダー（Google でも iCloud でも会社のでも）を、
/// そのまま読んで、そのまま書ける。**amber はキーを一つも預からない** ──
/// アカウントを持っているのは iPhone のほうで、amber はそれを借りるだけ。
///
/// よその予定表（`Away`・iCal）との違いは一つ、**こちらは書ける**こと。
/// 向こうは読むための形で、書き戻す口が無い。
@MainActor
enum Phone {
    private static let store = EKEventStore()

    /// 許可を訊いたことがあるか。**訊く前に断られた形にしない** ──
    /// 「まだ訊いていない」と「断られた」は別のことで、後者なら設定へ
    /// 案内するしかない。
    static var asked: Bool {
        EKEventStore.authorizationStatus(for: .event) != .notDetermined
    }

    static var allowed: Bool {
        EKEventStore.authorizationStatus(for: .event) == .fullAccess
    }

    /// 許可を訊く。**押されたときだけ訊く** ── 起きた瞬間に訊くと、
    /// 何のために訊かれたのか分からないまま断られる。
    @discardableResult
    static func ask() async -> Bool {
        if allowed { return true }
        return (try? await store.requestFullAccessToEvents()) ?? false
    }

    /// この端末にある予定表の名前（表示設定で出し入れするため）。
    /// 書ける予定表そのもの（名前で指すため・依頼 545）。
    static var calendarObjects: [EKCalendar] { store.calendars(for: .event) }

    static var calendars: [String] {
        guard allowed else { return [] }
        var seen: [String] = []
        for c in store.calendars(for: .event) where !seen.contains(c.title) { seen.append(c.title) }
        return seen
    }

    /// この端末にある予定表を、**出どころと書けるかまで添えて**返す（依頼 705）。
    ///
    /// 一行に組むのは core（`callist`）── まとめ方も、括弧の中の並べ方も、
    /// 「読むだけ」と言うかどうかも、ぜんぶあちらが決める。
    /// **ここが決めるのは、この OS での出どころの呼び名だけ**（下の
    /// `sourceWord`）── そこは iPhone と Mac で違っていてよい一つで、
    /// iPhone は「このiPhone」、Mac は「このパソコン」と言う。
    /// 前は名前だけだったので、画面側が括弧の中を「（この iPhone）」と
    /// 決め打ちしていた。iCloud の予定表も Gmail の予定表も端末の中だけの
    /// 予定表も同じ字になり、**何がなんの予定表か分からなかった**
    /// （本人・2026-10-31）。
    ///
    /// **出どころの言葉は、たいてい OS のものをそのまま渡す。** iOS は
    /// Google のアカウントを「Gmail」、購読しているものを「その他」と呼ぶ ──
    /// 設定アプリで見ている字と揃う。
    ///
    /// **ただし端末の中だけの予定表は「Default」と返ってくる**
    /// （2026-10-31 に奥さんの iPhone で実際に出た ── 依頼 710）。
    /// 設定アプリは同じものを「このiPhone」と書くので、**API の字は人に
    /// 見せられない。** そこだけこちらで言い換える。英語の一語が画面に出て
    /// しまうのもあるが、それ以上に困るのは**意味が通らない**ことで、
    /// 「Default」では iCloud なのか端末の中だけなのか分からない ──
    /// そしてその違いが、**共有できるかどうかを決めている。**
    /// **その予定表の色も渡す**（依頼 711）── iPhone が予定表ごとに
    /// 色を持っているので、それをそのまま使う。カレンダーアプリで
    /// 見えている色と揃うし、**設定を一つも触らずに**奥さんの予定と
    /// 分かれる。読めなければ空（画面がいままでの色で塗る）。
    static var shelves: [[String: Any]] {
        guard allowed else { return [] }
        return store.calendars(for: .event).map { c in
            ["title": c.title,
             "source": sourceWord(c.source),
             "color": hexOf(c.cgColor),
             "writable": c.allowsContentModifications]
        }
    }

    /// 出どころの、人に見せる名前。
    private static func sourceWord(_ s: EKSource?) -> String {
        guard let s else { return "" }
        if s.sourceType == .local { return "このiPhone" }
        return s.title
    }

    /// 予定表の色を `#rrggbb` にする。読めなければ空。
    ///
    /// **sRGB に直してから読む。** 予定表の色は iPhone の広い色空間で
    /// 来ることがあり、そのまま成分を取ると画面の色と合わない。
    private static func hexOf(_ c: CGColor?) -> String {
        guard let c,
              let space = CGColorSpace(name: CGColorSpace.sRGB),
              let same = c.converted(to: space, intent: .defaultIntent, options: nil),
              let p = same.components, p.count >= 3
        else { return "" }
        let v = p.prefix(3).map { Int((max(0, min(1, $0)) * 255).rounded()) }
        return String(format: "#%02x%02x%02x", v[0], v[1], v[2])
    }

    /// ひと月ぶん。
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

        // **日ごとに並べるのは core**（`calspread`・依頼 718）。ここでは一件を
        // 一つの問いにして渡し、返ってきた「何番目を、どの日に、何時で」を予定にする。
        //
        // 前はここで並べていて、**終日の予定しか何日にも置いていなかった** ──
        // 時刻つきで日をまたぐ予定（11/28 09:00〜11/30 10:00）が、始まりの日に
        // しか出なかった（シミュレータで登録して見つけた・2026-11-28）。
        // ノートの予定と同じ決まりで並べるので、二日目から先は時刻なし。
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
            // **その日のうちに終わるなら、終わりの時刻も持たせる**（依頼 751）。
            let e = events[i]
            if !e.isAllDay, let a = e.startDate, let b = e.endDate,
               day.string(from: a) == day.string(from: b) { s.to = clock.string(from: b) }
            // **予定そのものの始まりと終わり**（依頼 754）── 修正の画面に入れる値で、
            // 繰り返しの予定のどの回かを指す日（`first`）でもある。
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
            // **ここではパスの代わりに、iOS の言う名札を持つ** ── あとで
            // その予定そのものを開く／直すときに要る。
            path: e.eventIdentifier ?? "",
            kind: "here",
            place: e.location ?? "",
            from: e.calendar?.title ?? "",
            // **メモ欄をそのまま持ってくる**（依頼 547）── どこがタグ行かの
            // 判断はここでしない。切り出しは core に1 つだけ置く（写すと、
            // デスクトップ版と iPhone で二つの読み方ができる）。
            notes: e.notes ?? "")
    }

    /// 予定を登録する。**書ける先が無ければ、そう言う。**
    /// `into` に予定表の名前を渡すと、そこへ書く（依頼 545）──
    /// グループカレンダーは端末に降りてきた1 つなので、**名前でしか指せない**。
    /// `notes` はメモ欄（誰の用事かのタグが、その最後の行に入る）。
    /// 予定を一つ足す。
    ///
    /// `until` は**日をまたぐ予定の最後の日**（依頼 700・`yyyy-MM-dd`）。
    /// `alarm` は「10分前」のような言葉（依頼 701）── 端末の予定表に
    /// 置くので、**鳴らすのは OS** で、amber が起きている必要はない。
    static func add(title: String, day: String, at: String?, end: String? = nil,
                    until: String? = nil, alarm: String? = nil,
                    notes: String = "", into: String = "") throws {
        var target = store.defaultCalendarForNewEvents
        if !into.isEmpty {
            // **「無い」と「書けない」を分けて言う**（依頼 705・2026-10-31）。
            // 前はどちらも「まだありません。少し待ってから」と言っていた ──
            // 祝日や購読している予定表をグループに指した人は、あるものを
            // 「無い」と言われ、待てば入ると思って何度も試すことになる。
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
            // 終わりの時刻（デスクトップ版と同じ・依頼 493）── 開始より前なら一時間後に。
            e.endDate = till
        } else {
            e.endDate = start.addingTimeInterval(60 * 60)
        }
        // **日をまたぐなら、終わりの日まで伸ばす**（依頼 700）。終日なら
        // その日いっぱい、時刻つきなら終わりの時刻まで。
        if let until, let last = when(until, at == nil ? nil : end), last > e.endDate ?? start {
            e.endDate = last
        }
        // **アラームは端末の予定表に預ける**（依頼 701）── OS が鳴らすので、
        // amber が起きていなくても鳴る。
        if let alarm, let before = Self.before(alarm) {
            e.addAlarm(EKAlarm(relativeOffset: before))
        }
        if !notes.isEmpty { e.notes = notes }
        try store.save(e, span: .thisEvent)
    }

    /// 「10分前」のような言葉を、秒（負の数）に（依頼 701）。
    /// 知らない言葉なら `nil` ── 鳴らさないほうが、変な時刻に鳴るよりよい。
    /// **読み方は core に一つ**（依頼 739・`note::alarm_minutes`）── 前はここにも
    /// 同じ表を書いていて、言葉を一つ足すと片方だけ読めなくなる形だった。
    static func before(_ word: String) -> TimeInterval? {
        guard let got = try? Cian.call("alarmmin", ["word": word]),
              let min = got["min"] as? Int else { return nil }
        return -TimeInterval(min * 60)
    }

    /// **全員に通知する予定を、この端末の予定表から拾う**（依頼 701・甲）。
    ///
    /// 予定表のアラーム（`EKAlarm`）は**その端末にしか入らない**ので、
    /// 同期した相手には届かない。メモ欄のいちばん最後の行に
    /// `#全員に通知:10分前` と書いてある予定は、**受け取った端末が自分で
    /// 仕掛ける。** 仕掛けるのは `NotesStore` の仕事で、ここは材料を返す。
    ///
    /// **何分前かを言葉から直すのは core**（`caltag` が `alarmMin` を返す）
    /// ── ここで直すと、ノートの道と読み方が二つになる。
    ///
    /// 過ぎた時刻は返さない ── 仕掛けると、開いた瞬間に昔の予定が鳴る。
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
    /// 総ざらいだけが使う: 毎週の予定を一つ置く（依頼 754）。amber の画面からは
    /// 繰り返しの予定を作らないので、繰り返しの回を指して直す・消す確認のために置く。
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

    /// 総ざらいの後片づけ: 繰り返しの予定を、先の回まで丸ごと消す。
    static func dropAll(_ id: String) {
        guard let e = store.event(withIdentifier: id) else { return }
        try? store.remove(e, span: .futureEvents)
    }
    #endif

    /// 予定を名札で探す。**繰り返しの予定は、その回を日で探す**（依頼 754・
    /// `amber-cal` の `find` と同じ）。
    ///
    /// 繰り返しの予定は、どの回も同じ名札（`eventIdentifier`）を持っている。
    /// 名札だけで探すと iOS は**最初の回**を返すので、三回目を消したつもりで
    /// 一回目が消える。その回の日（`yyyy-MM-dd`）が渡されたら、その日の予定から
    /// 名札の合うものを選ぶ。見つからなければ、いままでどおり名札だけで探す。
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

    /// 予定を消す。`day` はその回の始まりの日（繰り返しの予定のどの回か）。
    static func drop(_ id: String, day: String = "") throws {
        guard let e = find(id, day) else { throw Trouble.gone }
        try store.remove(e, span: .thisEvent)
    }

    /// 題を直す。
    static func rename(_ id: String, to title: String, day: String = "") throws {
        guard let e = find(id, day) else { throw Trouble.gone }
        e.title = title
        try store.save(e, span: .thisEvent)
    }

    /// **題と日時を直す**（依頼 754・本人「日時も直せるように」「両方作る」）。
    /// `amber-cal update` と同じ形 ── `at` が `nil` なら終日、`until` は
    /// 日をまたぐ予定の最後の日。`notes` を渡したときだけ、メモ欄も入れ替える
    /// （タグを直したとき。同じ一回の保存で書く）。
    ///
    /// 登録してよいかの判定は、呼ぶ側が core に訊いてある（`evcheck`）。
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
        // 終了が無い・開始より前なら一時間後（`add` と同じ）。終日は、その日いっぱい。
        e.endDate = at == nil ? max(till, start) : (till > start ? till : start.addingTimeInterval(3600))
        if let notes { e.notes = notes.isEmpty ? nil : notes }
        try store.save(e, span: .thisEvent)
    }

    /// メモ欄を丸ごと入れ替える（依頼 712・`amber-cal notes` と同じ）。
    ///
    /// タグの行だけを差し替えた文字列は**呼ぶ側が core に作らせて持ってくる**
    /// （`caltagset`）── ここは OS への口だけで、「どこを書き換えるか」の
    /// 判断は持たない。持つと、同じ予定が端末によって違う顔をする。
    ///
    /// **空にもできる。** 色もタグも全部外すと、メモが空になることがある。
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
        /// 名前で指した予定表が、この端末に見つからない（依頼 545）。
        case noNamed(String)
        /// その予定表はあるが、読むだけで書けない（依頼 705）。
        case readOnly(String)
        var errorDescription: String? {
            switch self {
            case .noCalendar: return "書ける予定表がこの iPhone にありません。"
            case .badDay: return "日付を読めませんでした。"
            case .gone: return "その予定は、もうありません。"
            // **黙って自分の予定表に入れない。** グループと共有するつもりで
            // 登録した予定が、誰にも見えないところに入るほうがずっと悪い。
            case .noNamed(let name):
                return "「\(name)」がこの iPhone のカレンダーにまだありません。"
                    + "少し待ってから、もう一度お試しください。"
            // **待っても入らないことを言う。** 祝日や購読している予定表は
            // 読むだけで、いつまで待っても書けるようにはならない。
            case .readOnly(let name):
                return "「\(name)」は読むだけの予定表なので、予定を足せません。"
                    + "カレンダー表示設定の「グループ」で、書ける予定表を選んでください。"
            }
        }
    }
}
