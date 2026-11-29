import SwiftUI
import UserNotifications

/// ノートに書かれた通知の設定。
struct Reminder: Equatable {
    var once: String = ""
    /// 時刻の無い 1 回だけの通知（終日の予定・`remind: 2026-12-05`）。通知する時刻が無いため
    /// OS には登録しないが、**「通知設定」の画面で削除してはいけない**（依頼 724）。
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

/// iPhone の OS に通知を登録する処理である。
///
/// **amber は、決まった時刻に自分で処理を実行できない。** iOS は、サンドボックスの中のアプリを
/// 決まった時刻（たとえば水曜の 9 時）に起動して、ファイルを書かせることはしないためである。
/// 実行できるように見せると、繰り返しの処理が、通知なく「アプリを開いたときだけ」実行されることになる。
/// このため、*通知*は OS に登録して時刻どおりに表示し、ノートへの記録は、次に amber を
/// 開いたときに行う。ノートの中の `last` は、この記録のための項目である。
///
@MainActor
enum Bell {
    static let dayNames = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    static let dayLabels = ["月", "火", "水", "木", "金", "土", "日"]

    /// 通知の許可を求める。許可を求めるのは 1 回だけとする。利用者が拒否した場合も、それを利用者の回答として扱い、起動のたびには尋ねない。
    static func ask() async -> Bool {
        let c = UNUserNotificationCenter.current()
        if let granted = try? await c.requestAuthorization(options: [.alert, .sound, .badge]) {
            return granted
        }
        return false
    }

    /// このノートの通知を OS に登録する。そのノートについて登録済みのものは
    /// 置き換える。
    ///
    /// 通知の識別子はノートのパスにする。登録し直すと、前の通知が置き換わり、重複しない。
    /// 5 回編集したノートの通知が、5 回表示されないようにするためである。
    #if DEBUG
    /// 総ざらいが確認するための記録（依頼 723）。総ざらいはアプリを入れ直すため通知の
    /// 許可が無く、OS は登録を拒否する。このため、**何を登録しようとしたか**だけを、ここで確認する。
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

        // **過ぎた時刻の通知は登録しない**（依頼 723）。amber は開くたびにすべてのノートの通知を
        // 登録し直すため、過去の 1 回だけの通知を登録すると、OS が 1 つのアプリに許可する数（64 件）が
        // 過ぎた予定で埋まるためである。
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
                // `DateComponents.weekday` は日曜を 1 と数え、ノート側は月曜を 0 と
                // 数える。ここを誤ると繰り返しの通知がすべて 1 日ずれるが、画面には
                // 何も表示されないため注意する。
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

    /// **OS に登録する通知を、時刻が近い順に `cap` 件まで選ぶ**（依頼 745・本人の決定）。
    /// 繰り返しの通知は常に近い時刻にあるため先に選び、1 回だけの通知は時刻の早い順に選ぶ。
    /// 過ぎた 1 回だけの通知と、通知の設定が無いノートは選ばない。戻り値はノートのパスである。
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

/// 通知の対象のノートのパスを、通知がタップされた時点から一覧の画面が開くまで
/// 保持する。
///
/// コールバックではなく、小さなオブジェクトにする。通知はアプリが動作していないときにも
/// タップされ、その場合、タップの結果は渡す先の View が作成される*前*に渡される。
/// このオブジェクトは、View が読み取るまでパスを保持するためだけにある。
@MainActor
final class Ring: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = Ring()
    /// タップされた通知のノートのパス。処理した側が消す。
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
