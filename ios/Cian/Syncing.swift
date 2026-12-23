import Foundation
import SwiftUI

/// Google Drive との同期を実行する（依頼 500・デスクトップ版の `syncNow` と同じ）。
/// 手順は core（`syncplan`）が決める。詳しい説明: docs/source-notes.ja.md
@MainActor
final class Syncing: ObservableObject {
    static let shared = Syncing()

    @Published var signedIn = false
    @Published var who: Drive.Who?
    @Published var last: Date?
    @Published var busy = false
    @Published var trouble = ""
    @Published var troubleSince: Date?
    /// 利用者が「あとで」をタップしたかどうか（アプリの起動中だけ保持する・デスクトップ版の `syncLater` と同じ）。
    @Published var later = false
    /// 同期の直後の件数（数秒だけ表示する）。
    @Published var fresh: Report?

    /// 自動で同期するかどうか。総ざらいは、操作の途中で同期が始まらないように false にする。
    /// 手動の `now("手")` は、false の場合も実行する。
    var auto = true
    weak var store: NotesStore?
    weak var desk: Desk?

    private var soonTask: Task<Void, Never>?
    private var clockTask: Task<Void, Never>?
    private var freshTask: Task<Void, Never>?

    struct Report {
        var reason: String
        var up = 0, down = 0, gone = 0, clash = 0, moved = 0, eyes = 0
        var trouble: [String] = []
        var touched: Set<String> = []
        /// 保存ディレクトリの名前ごとの件数（依頼 511）。
        var places: [String: Report] = [:]
    }

    /// 同期の対象。同期先を Drive に設定した保存ディレクトリのうち、開くことができるものだけである（依頼 511）。
    private func targets(_ store: NotesStore) -> [NotesStore.Place] {
        store.places.filter { $0.sync == "drive" && store.url(of: $0) != nil }
    }

    /// Drive のファイルの一覧から、指定した保存ディレクトリの分を、相対パスにして返す。
    /// 保存先は、1つ目が `ambər` の直下、2つ目以降が `ambər/<at>/` である（デスクトップ版の `remoteOf` と同じ）。
    private static func remoteOf(_ all: [Drive.Remote], _ place: NotesStore.Place, _ places: [NotesStore.Place]) -> [Drive.Remote] {
        let others = places.map(\.at).filter { !$0.isEmpty && $0 != place.at }
        let pre = place.at.isEmpty ? "" : place.at + "/"
        var out: [Drive.Remote] = []
        for x in all {
            if !pre.isEmpty {
                guard x.rel.hasPrefix(pre) else { continue }
                out.append(Drive.Remote(rel: String(x.rel.dropFirst(pre.count)), id: x.id, tag: x.tag, by: x.by))
            } else {
                if others.contains(where: { x.rel.hasPrefix($0 + "/") }) { continue }
                out.append(x)
            }
        }
        return out
    }

    /// Drive のサインインの状態を読み込む。アプリを開いた直後と、サインイン・サインアウトの後に呼び出す。
    /// サインインしている場合は 30 秒ごとの同期を始め、していない場合は止める。
    func load() {
        signedIn = Drive.shared.signedIn
        who = Drive.shared.who
        if signedIn { clock(); soon(6) } else { clockTask?.cancel(); clockTask = nil }
    }

    func soon(_ seconds: Double = 3) {
        guard signedIn else { return }
        soonTask?.cancel()
        soonTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            guard !Task.isCancelled else { return }
            _ = await self?.now("保存")
        }
    }

    func clock() {
        clockTask?.cancel()
        clockTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 30_000_000_000)
                guard !Task.isCancelled else { return }
                _ = await self?.now("時計")
            }
        }
    }

    /// 同期を 1 回実行する。戻り値は送受信した件数である（総ざらいが確認する）。
    /// 保存ディレクトリごとに順に同期し、件数は合計する（`places` には保存ディレクトリごとの件数も残す）。
    @discardableResult
    func now(_ reason: String) async -> Report? {
        guard signedIn, !busy, let store else { return nil }
        let targets = targets(store)
        guard !targets.isEmpty else { return nil }
        if !auto && reason != "手" { return nil }
        busy = true
        defer { busy = false }
        var report = Report(reason: reason)
        do {
            let snap = try await Drive.shared.snapshot()
            let all = snap.mine
            func add(_ one: Report, _ name: String, _ head: String) {
                report.up += one.up; report.down += one.down; report.gone += one.gone
                report.clash += one.clash; report.moved += one.moved; report.eyes += one.eyes
                report.trouble += one.trouble.map { head + $0 }
                report.touched.formUnion(one.touched)
                report.places[name] = one
            }
            for place in targets {
                let one = await carry(place, Self.remoteOf(all, place, store.places), store)
                add(one, place.name, store.many ? place.name + " › " : "")
            }
            // ほかの人から受け取った共有フォルダを同期する（RQ-F-SYN-23・デスクトップ版の `syncInbox` と同じ）。
            // 1つ目の保存ディレクトリの直下に置き、フォルダの名前は core（`receive`）が決める。
            if let inbox = snap.inbox,
               let place = targets.first(where: { $0.at.isEmpty }) ?? targets.first,
               let root = store.url(of: place)?.path {
                do {
                    let got = try Cian.call("receive", ["path": root, "id": inbox.id, "name": inbox.name,
                                                        "by": inbox.by, "today": Self.today()])
                    let dir = got["path"] as? String ?? ""
                    let fresh = !FileManager.default.fileExists(atPath: dir + "/.amber")
                    var one = await carryAt(dir, pre: inbox.rel + "/", into: inbox.id, inbox.files, store, name: "共有フォルダ")
                    // 初めて受け取った場合は、一覧に共有フォルダを表示するため、一覧を読み直す。
                    if fresh { one.touched.insert(dir) }
                    add(one, "共有フォルダ", "共有フォルダ › ")
                } catch {
                    report.trouble.append("共有フォルダ › " + error.localizedDescription)
                }
            }
            if !report.touched.isEmpty || report.gone > 0 {
                store.reload()
                desk?.pull(report.touched, store)
            }
            last = Date()
            trouble = report.trouble.first ?? ""
            if report.up + report.down + report.gone + report.clash + report.moved > 0 {
                fresh = report
                freshTask?.cancel()
                freshTask = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 6_000_000_000)
                    if !Task.isCancelled { self?.fresh = nil }
                }
            }
        } catch {
            trouble = error.localizedDescription
            report.trouble.append(trouble)
        }
        troubleSince = trouble.isEmpty ? nil : (troubleSince ?? Date())
        return report
    }

    /// 1つの保存ディレクトリを同期する。`remote` は、保存ディレクトリからの相対パスの一覧である。
    /// core は1つの保存ディレクトリだけを扱うため、先頭に付ける `pre` は Drive 上のパスにだけ使う。
    private func carry(_ place: NotesStore.Place, _ remote: [Drive.Remote], _ store: NotesStore) async -> Report {
        guard let root = store.url(of: place)?.path else { return Report(reason: place.name) }
        return await carryAt(root, pre: place.at.isEmpty ? "" : place.at + "/", into: nil, remote, store, name: place.name)
    }

    /// 1つのフォルダの同期の途中の状態。`into` は、受け取った共有フォルダの Drive 上の ID である（RQ-F-SYN-23）。
    private struct Carrying {
        let root: String
        let pre: String
        let into: String?
        let remote: [Drive.Remote]
        let store: NotesStore
        var report: Report
        var done: [[String: String]] = []
        var gone: [String] = []
        var moved: [String] = []
    }

    /// 1つのフォルダを同期する。`into` は、受け取った共有フォルダの Drive 上の ID である（RQ-F-SYN-23）。
    /// `into` がある場合は、アップロードと改名を共有フォルダの中で行う。
    private func carryAt(_ root: String, pre: String, into: String?, _ remote: [Drive.Remote], _ store: NotesStore,
                         name: String) async -> Report {
        var c = Carrying(root: root, pre: pre, into: into, remote: remote, store: store, report: Report(reason: name))
        do {
            let plan = try Cian.call("syncplan", [
                "path": root, "who": "drive",
                "remote": remote.map { ["rel": $0.rel, "id": $0.id, "tag": $0.tag, "by": $0.by] },
            ])
            for s in plan["steps"] as? [[String: Any]] ?? [] {
                guard let rel = s["rel"] as? String else { continue }
                do {
                    try await carryStep(s, &c)
                } catch {
                    c.report.trouble.append(rel + ": " + error.localizedDescription)
                }
            }
            if !c.done.isEmpty || !c.gone.isEmpty {
                _ = try Cian.call("synced", ["path": root, "who": "drive", "done": c.done, "gone": c.gone, "moved": c.moved])
            }
        } catch {
            c.report.trouble.append(error.localizedDescription)
        }
        return c.report
    }

    /// core が決めた同期の手順を1つ実行する（アップロード・ダウンロード・削除・移動・競合）。
    private func carryStep(_ s: [String: Any], _ c: inout Carrying) async throws {
        guard let what = s["do"] as? String, let rel = s["rel"] as? String else { return }
        let id = s["id"] as? String ?? ""
        let bin = s["bin"] as? Bool ?? false
        let at = c.root + "/" + rel
        let there = c.remote.first { $0.id == id }
        switch what {
        case "up":
            let print = try Cian.call("syncprint", ["path": at])["print"] as? String ?? ""
            let newId: String
            if bin {
                newId = try await Drive.shared.upload(rel: c.pre + rel, bytes: try Data(contentsOf: URL(fileURLWithPath: at)),
                                                      print: print, id: id.isEmpty ? nil : id, into: c.into)
            } else {
                let text = Self.asFiled(try Cian.call("read", ["path": at]))
                newId = try await Drive.shared.upload(rel: c.pre + rel, text: text, print: print, id: id.isEmpty ? nil : id, into: c.into)
            }
            // アップロードした内容のハッシュを渡す（依頼 675・デスクトップ版と同じ）。
            // 渡さないと、同期の途中で入力した文字も送信済みと記録され、Drive 側の変更で上書きされるため。
            c.done.append(["rel": rel, "id": newId, "tag": print, "hash": print])
            c.report.up += 1
        case "down":
            var downPrint = ""
            if bin {
                try Self.put(try await Drive.shared.downloadBytes(id), at: at)
            } else {
                let text = try await Drive.shared.download(id)
                downPrint = try Cian.call("syncdown", ["path": at, "text": text])["print"] as? String ?? ""
            }
            c.done.append(["rel": rel, "id": id, "tag": there?.tag ?? "", "hash": downPrint])
            c.report.down += 1
            c.report.touched.insert(at)
        case "drophere":
            // Drive 側で削除され、iPhone 側では変更していないファイルを、iOS の `trashItem` で削除する。
            // `trashItem` が失敗した場合は、ファイルを完全に削除する。
            let url = URL(fileURLWithPath: at)
            do { try FileManager.default.trashItem(at: url, resultingItemURL: nil) }
            catch { try FileManager.default.removeItem(at: url) }
            c.gone.append(rel)
            c.report.gone += 1
            c.report.touched.insert(at)
        case "dropthere":
            try await Drive.shared.trash(id)
            c.gone.append(rel)
            c.report.gone += 1
        case "movethere":
            try await Drive.shared.rename(id, rel: c.pre + rel, into: c.into)
            c.done.append(["rel": rel, "id": id, "tag": there?.tag ?? ""])
            c.moved.append(rel)
            c.report.moved += 1
        case "movehere":
            let from = s["from"] as? String ?? ""
            let r = try Cian.call("syncmove", ["path": c.root, "from": from, "to": rel])
            let to = r["path"] as? String ?? at
            c.done.append(["rel": r["rel"] as? String ?? rel, "id": id, "tag": there?.tag ?? ""])
            desk?.moved(from: c.root + "/" + from, to: to, c.store)
            c.report.moved += 1
            c.report.touched.insert(to)
        case "clash" where bin:
            try await clashPicture(rel, id: id, at: at, &c)
        case "clash":
            try await clashNote(s, rel, id: id, at: at, there: there, &c)
        default:
            break
        }
    }

    /// 両方で変更された画像を同期する。画像はマージできないため、iPhone 側の画像を残し、
    /// Drive 側の画像は同じフォルダに `名前.2.png` として保存する。
    private func clashPicture(_ rel: String, id: String, at: String, _ c: inout Carrying) async throws {
        var beside = Self.numbered(at, 2)
        var n = 3
        while FileManager.default.fileExists(atPath: beside) && n < 100 { beside = Self.numbered(at, n); n += 1 }
        try Self.put(try await Drive.shared.downloadBytes(id), at: beside)
        let print = try Cian.call("syncprint", ["path": at])["print"] as? String ?? ""
        let newId = try await Drive.shared.upload(rel: c.pre + rel, bytes: try Data(contentsOf: URL(fileURLWithPath: at)), print: print, id: id, into: c.into)
        c.done.append(["rel": rel, "id": newId, "tag": print, "hash": print])
        c.report.up += 1
        c.report.down += 1
        c.report.touched.insert(at)
    }

    /// 両方で変更されたノートをマージする。
    /// 変更前の共通の内容には、前回の同期で core（`synced`）が保存した内容を使う。
    private func clashNote(_ s: [String: Any], _ rel: String, id: String, at: String,
                           there: Drive.Remote?, _ c: inout Carrying) async throws {
        let theirs = try await Drive.shared.download(id)
        let ours = Self.asFiled(try Cian.call("read", ["path": at]))
        var base = ""
        if let hash = s["base"] as? String, !hash.isEmpty {
            base = try Cian.call("baseread", ["path": c.root, "hash": hash])["text"] as? String ?? ""
        }
        let got = try Cian.call("merge", ["was": base, "ours": ours, "theirs": theirs])
        let text = got["text"] as? String ?? ours
        // 記録しない: 履歴を保存できなくてもマージは続ける（デスクトップ版の syncPlace と同じ）
        _ = try? Cian.call("keep", ["root": c.root, "path": at, "text": ours, "gap": 0, "force": true])
        let print = try Cian.call("syncdown", ["path": at, "text": text])["print"] as? String ?? ""
        let newId = try await Drive.shared.upload(rel: c.pre + rel, text: text, print: print, id: id, into: c.into)
        c.done.append(["rel": rel, "id": newId, "tag": print, "hash": print])
        let merged = NotesStore.Merged.from(got, text: text)
        desk?.incoming(at, merged, who: (there?.by.isEmpty == false ? there!.by : "ほかの端末"), c.store)
        c.report.clash += 1
        if merged.eyes { c.report.eyes += 1 }
        c.report.touched.insert(at)
    }

    /// 今日の日付（`YYYY-MM-DD`）。受け取った共有フォルダのマークのファイルに、受け取った日として書く。
    private static func today() -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date())
    }

    /// 同期の直後に表示する文字列。保存ディレクトリが 2 つ以上ある場合は、先頭に保存ディレクトリの名前を付ける（依頼 511）。
    func freshWords(_ r: Report) -> String {
        func parts(_ r: Report) -> [String] {
            var out: [String] = []
            if r.up > 0 { out.append("アップロード\(r.up)件") }
            if r.down > 0 { out.append("ダウンロード\(r.down)件") }
            if r.gone > 0 { out.append("ゴミ箱へ\(r.gone)件") }
            if r.clash > 0 { out.append("同じ行を両方で直したノート\(r.clash)件") }
            if r.moved > 0 { out.append("名前の変更\(r.moved)件") }
            return out
        }
        let each = r.places.filter { !parts($0.value).isEmpty }.sorted { $0.key < $1.key }
        if store?.many == true, !each.isEmpty {
            return each.map { $0.key + ": " + parts($0.value).joined(separator: "・") }.joined(separator: "　")
        }
        return parts(r).joined(separator: "・")
    }

    /// Google にサインインし、`load` でサインインの状態を読み込み直す（30 秒ごとの同期も開始する）。
    func signIn() async throws -> Drive.Who {
        let who = try await Drive.shared.signIn()
        load()
        return who
    }

    func signOut() async {
        await Drive.shared.signOut()
        load()
        last = nil
        trouble = ""
    }

    /// 同期のエラーを、利用者が読める文言とボタンの名前にする（デスクトップ版の `syncTroubleFace` と同じ）。
    var troubleFace: (text: String, button: String, again: Bool) {
        let e = trouble.lowercased()
        if e.contains("offline") || e.contains("network") || e.contains("インターネット") || e.contains("-1009") || e.contains("-1004") || e.contains("could not connect") {
            return ("インターネットに繋がっていないようです。次回接続時に同期します。", "接続確認する", true)
        }
        if e.contains("サインインの有効期限が切れ") || e.contains("invalid_grant") || e.contains("401") {
            return ("Google のサインインの有効期限が切れています。設定の「同期」で「同期をやめる」をタップし、続けて「Google でサインイン」をタップしてください。", "Google でサインイン", false)
        }
        if e.contains("insufficient") || e.contains("storage") || e.contains("quota") || e.contains("507") {
            return ("Google Drive の空きが足りないようです。空けてから、もう一度試してください。", "もう一度試す", true)
        }
        return (trouble, "もう一度試す", true)
    }

    /// 同期の状態を 1 行で表す文字列（一覧の上部に表示する）。
    var line: String {
        if let store, !store.places.contains(where: { $0.sync == "drive" }) { return "同期していません ・ どの保存ディレクトリも「同期しない」" }
        if !signedIn { return "同期していません" }
        if busy { return "同期しています" }
        var out = "同期しています"
        if let last { out += " ・ 最終 " + Self.hhmm(last) }
        if let who, !who.email.isEmpty { out += " ・ " + who.email }
        return out
    }

    static func hhmm(_ d: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        return f.string(from: d)
    }

    // MARK: 画像の保存

    /// 仮の名前で保存してから、名前を変更する。途中で処理が中断しても、不完全な画像を残さないため。
    private static func put(_ bytes: Data, at path: String) throws {
        let url = URL(fileURLWithPath: path)
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let tmp = URL(fileURLWithPath: path + ".amber-part")
        try bytes.write(to: tmp)
        if FileManager.default.fileExists(atPath: path) { try FileManager.default.removeItem(at: url) }
        try FileManager.default.moveItem(at: tmp, to: url)
    }

    /// ファイルに保存されている内容と同じ本文を返す（依頼 676・デスクトップ版の `asFiled` と同じ）。
    /// `read` の `text` は末尾の改行を含まず、マージすると最後の行が次の行とつながるため、改行を補う。
    private static func asFiled(_ r: [String: Any]) -> String {
        let text = r["text"] as? String ?? ""
        return (r["trailing_eol"] as? Bool ?? false) ? text + "\n" : text
    }

    private static func numbered(_ path: String, _ n: Int) -> String {
        guard let dot = path.lastIndex(of: "."), path[dot...].firstIndex(of: "/") == nil else { return path + ".\(n)" }
        return String(path[..<dot]) + ".\(n)" + String(path[dot...])
    }
}

extension Desk {
    /// ダウンロードしたノートを、未保存の変更が無いタブだけ読み込み直す（依頼 500）。
    func pull(_ paths: Set<String>, _ store: NotesStore) {
        for at in tabs.indices where paths.contains(tabs[at].note.path) && !tabs[at].dirty {
            let id = tabs[at].id
            tabs[at].loaded = false
            try? load(id, store)
        }
    }

    /// Drive 側で名前が変更されたノートのタブを、新しいパスのノートに差し替える。
    func moved(from: String, to: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.note.path == from }) else { return }
        guard let got = try? Cian.call("note", ["path": to]), let note = Note(got) else { return }
        let was = tabs[at]
        var fresh = Tab(note: note)
        fresh.reading = was.reading
        tabs[at] = fresh
        if showing == from { showing = to }
        try? load(to, store)
    }
}
