import SwiftUI
import UserNotifications

/// ノートに書かれた通知の設定。
struct Reminder: Equatable {
    var once: String = ""
    /// 時刻の無い、1回だけの通知の日付（終日の予定）。OS には登録しない。
    /// 「通知設定」の画面で決定したときに、終日の予定が削除されないように持つ（依頼 724）。
    var day: String = ""
    /// "", "daily", "weekly", "monthly"
    var kind: String = ""
    /// 曜日（0 = 月曜）、または月の何日目か。
    var n: Int = 0
    var hour: Int = 9
    var minute: Int = 0
    var last: String = ""
    /// 繰り返しの期日になったが、まだノートに記録していない日。
    var due: [String] = []

    var repeats: Bool { !kind.isEmpty }

    init() {}

    init(_ o: [String: Any]) {
        once = o["once"] as? String ?? ""
        day = o["day"] as? String ?? ""
        last = o["last"] as? String ?? ""
        due = o["due"] as? [String] ?? []
        if let e = o["every"] as? [String: Any] {
            kind = e["kind"] as? String ?? ""
            n = e["n"] as? Int ?? 0
            hour = e["hour"] as? Int ?? 9
            minute = e["minute"] as? Int ?? 0
        }
    }

    /// ノートに書く繰り返しの設定の文字列。
    var repeatLine: String? {
        switch kind {
        case "daily": return String(format: "daily %02d:%02d", hour, minute)
        case "weekly": return String(format: "weekly %@ %02d:%02d", Bell.dayNames[n], hour, minute)
        case "monthly": return String(format: "monthly %d %02d:%02d", n, hour, minute)
        default: return nil
        }
    }
}

/// iPhone の OS に通知を登録する。iOS は決まった時刻に amber の処理を実行しないため、通知の表示は OS に任せる。
/// 繰り返しの記録（ノートの `last`）は、次に amber を開いたときに書き込む。
@MainActor
enum Bell {
    static let dayNames = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    static let dayLabels = ["月", "火", "水", "木", "金", "土", "日"]

    /// 通知の許可を求める。拒否された場合は、起動のたびに確認しない。
    static func ask() async -> Bool {
        let c = UNUserNotificationCenter.current()
        if let granted = try? await c.requestAuthorization(options: [.alert, .sound, .badge]) {
            return granted
        }
        return false
    }

    /// ノートの通知を OS に登録する。
    /// 識別子はノートのパスなので、登録し直すと前の通知が置き換わり、重複しない。
    #if DEBUG
    /// 総ざらいが確認するための、登録しようとした通知の記録（依頼 723）。
    /// 総ざらいでは通知の許可が無く、OS が登録を拒否するため、記録で確認する。
    static var asked: [String] = []
    #endif

    static func set(_ note: Note, _ r: Reminder) {
        let c = UNUserNotificationCenter.current()
        let ids = ["\(note.path)#once", "\(note.path)#every"]
        c.removePendingNotificationRequests(withIdentifiers: ids)

        let body = UNMutableNotificationContent()
        body.title = note.title
        body.body = note.excerpt.isEmpty ? "ambər" : note.excerpt
        body.sound = .default
        // 通知に、対象のノートのパスを含める。含めないと、通知をタップしても amber が開くだけで、
        // 利用者が通知の対象のノートを自分で探すことになるため。
        body.userInfo = ["path": note.path]

        // 過ぎた時刻の通知は登録しない（依頼 723）。
        // OS が1つのアプリに許可する 64 件が、過ぎた予定で埋まることを防ぐためである。
        if !r.once.isEmpty, let at = parts(r.once),
           let when = Calendar.current.date(from: at), when > Date() {
            #if DEBUG
            asked.append(ids[0])
            #endif
            let t = UNCalendarNotificationTrigger(dateMatching: at, repeats: false)
            c.add(UNNotificationRequest(identifier: ids[0], content: body, trigger: t))
        }
        if r.repeats {
            var when = DateComponents()
            when.hour = r.hour
            when.minute = r.minute
            switch r.kind {
            case "weekly":
                // `DateComponents.weekday` は日曜を 1、ノートは月曜を 0 と数えるため、変換する。
                when.weekday = (r.n + 1) % 7 + 1
            case "monthly":
                when.day = r.n
            default: break
            }
            let t = UNCalendarNotificationTrigger(dateMatching: when, repeats: true)
            c.add(UNNotificationRequest(identifier: ids[1], content: body, trigger: t))
        }
    }

    /// OS が 1 つのアプリに登録を許可する通知の数（依頼 745）。
    static let cap = 64

    /// OS に登録する通知を `cap` 件まで選び、ノートのパスを返す（依頼 745）。過ぎた通知は選ばない。
    /// 繰り返しの通知を先に選び、1回だけの通知は時刻の早い順に選ぶ。
    static func pick(_ items: [(path: String, plan: Reminder)], now: Date, cap: Int) -> Set<String> {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd HH:mm"
        var ranked: [(String, Date)] = []
        for (path, plan) in items {
            if plan.repeats {
                ranked.append((path, .distantPast))
            } else if let at = f.date(from: plan.once), at > now {
                ranked.append((path, at))
            }
        }
        ranked.sort { $0.1 < $1.1 }
        return Set(ranked.prefix(cap).map(\.0))
    }

    static func clear(_ note: Note) {
        UNUserNotificationCenter.current().removePendingNotificationRequests(
            withIdentifiers: ["\(note.path)#once", "\(note.path)#every"]
        )
    }

    private static func parts(_ s: String) -> DateComponents? {
        let bits = s.split(whereSeparator: { $0 == " " || $0 == "-" || $0 == ":" }).map(String.init)
        guard bits.count >= 5,
              let y = Int(bits[0]), let mo = Int(bits[1]), let d = Int(bits[2]),
              let h = Int(bits[3]), let mi = Int(bits[4]) else { return nil }
        var c = DateComponents()
        c.year = y; c.month = mo; c.day = d; c.hour = h; c.minute = mi
        return c
    }
}

/// タップされた通知のノートのパスを、一覧の画面が開くまで保持する。
/// アプリの停止中に通知がタップされると、結果を渡す先の View がまだ作成されていないためである。
@MainActor
final class Ring: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = Ring()
    /// タップされた通知のノートのパス。一覧の画面が、ノートを開くときに `nil` に戻す。
    @Published var wanted: String?

    /// 通知の受け取りを開始する。アプリの起動が終わる前に設定しなければならない。
    /// 設定が遅れると、ロック画面でタップされた通知が、どこにも渡らなくなるためである。
    static func listen() {
        UNUserNotificationCenter.current().delegate = shared
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse
    ) async {
        let path = response.notification.request.content.userInfo["path"] as? String
        await MainActor.run { Ring.shared.wanted = path }
    }

    /// amber を開いている間も通知を表示する。表示しないと、期日になっても
    /// 何も表示されず、通知が壊れているように見えるためである。
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.banner, .sound]
    }
}
