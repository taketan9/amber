import Foundation
import SwiftUI

/// **iPhone 版の同期を実行する**（依頼 500）。デスクトップ版の `syncNow`（`gui/screen/sync.js`）と同じ処理である。
///
/// **何をするかの判断は core（`syncplan`）が行い、ファイルの送受信はこのクラスが行う。**
/// このクラスは、Google Drive のファイルの一覧を取得し、core から手順の一覧を受け取り、
/// 1 件ずつ実行し、完了した分だけを core に記録させる（`synced`）。
/// 途中で接続が切れても、完了した分は記録に残るため、次回は続きから実行する。
///
/// 同期を実行する時機は、保存の 3 秒後・30 秒ごと・アプリが前面に出たとき・サインインしたときである。
/// **入力の途中のノートは変更しない。** ダウンロードしたノートは、未保存の変更が無いタブだけを
/// 読み込み直す。未保存の変更があるタブは、保存の際のマージ（`Desk.save`）に任せる。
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

    /// 自動で同期するかどうか。**総ざらいは自動の同期を止めてから、1 つずつ操作する。**
    /// 手動で呼び出す `now("手")` は、自動の同期を止めていても実行される。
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
        /// 保存ディレクトリごとの件数（保存ディレクトリの名前 → その件数・依頼 511）。
        var places: [String: Report] = [:]
    }

    /// 同期の対象。同期先を Drive に設定した保存ディレクトリのうち、開くことができるものだけである（依頼 511）。
    private func targets(_ store: NotesStore) -> [NotesStore.Place] {
        store.places.filter { $0.sync == "drive" && store.url(of: $0) != nil }
    }

    /// Drive のファイルの一覧のうち、この保存ディレクトリの分を返す（パスは保存ディレクトリからの相対パスにする）。
    /// **1 つ目の保存ディレクトリは `ambər` の直下、2 つ目以降は `ambər/<at>/` に保存する**（デスクトップ版の `remoteOf` と同じ）。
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

    /// Drive のサインインの状態を読み込む。アプリを開いた直後に 1 回呼び出す。
    /// サインインしている場合は、30 秒ごとの同期を開始し、6 秒後に 1 回同期する。
    /// サインインしていない場合は、30 秒ごとの同期を止める。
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
            // **ほかの人から受け取った共有フォルダを同期する**（RQ-F-SYN-23・デスクトップ版の `syncInbox` と同じ）。
            // 受け取るフォルダは、1 つ目の保存ディレクトリの直下に置く。名前は core（`receive`）が決める。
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

    /// 1 つの保存ディレクトリを同期する。`remote` はその保存ディレクトリの分の一覧（相対パス）である。
    ///
    /// core（`syncplan`・`synced`）は、1 つの保存ディレクトリだけを対象に判断する。
    /// 同期の記録（`.amber/sync.json`）も、その保存ディレクトリの中にある。
    /// このため、Drive 上のパスにだけ、先頭に `pre` を付ける。
    private func carry(_ place: NotesStore.Place, _ remote: [Drive.Remote], _ store: NotesStore) async -> Report {
        guard let root = store.url(of: place)?.path else { return Report(reason: place.name) }
        return await carryAt(root, pre: place.at.isEmpty ? "" : place.at + "/", into: nil, remote, store, name: place.name)
    }

    /// 1 つのフォルダを同期する。`into` は、受け取った共有フォルダの Drive 上の ID である（RQ-F-SYN-23）。
    /// `into` がある場合は、アップロードと改名をそのフォルダの中で行う。
    private func carryAt(_ root: String, pre: String, into: String?, _ remote: [Drive.Remote], _ store: NotesStore,
                         name: String) async -> Report {
        var report = Report(reason: name)
        do {
            let plan = try Cian.call("syncplan", [
                "path": root, "who": "drive",
                "remote": remote.map { ["rel": $0.rel, "id": $0.id, "tag": $0.tag, "by": $0.by] },
            ])
            var done: [[String: String]] = []
            var gone: [String] = []
            var moved: [String] = []
            for s in plan["steps"] as? [[String: Any]] ?? [] {
                guard let what = s["do"] as? String, let rel = s["rel"] as? String else { continue }
                let id = s["id"] as? String ?? ""
                let bin = s["bin"] as? Bool ?? false
                let at = root + "/" + rel
                let there = remote.first { $0.id == id }
                do {
                    switch what {
                    case "up":
                        let print = try Cian.call("syncprint", ["path": at])["print"] as? String ?? ""
                        let newId: String
                        if bin {
                            newId = try await Drive.shared.upload(rel: pre + rel, bytes: try Data(contentsOf: URL(fileURLWithPath: at)),
                                                                  print: print, id: id.isEmpty ? nil : id, into: into)
                        } else {
                            let text = Self.asFiled(try Cian.call("read", ["path": at]))
                            newId = try await Drive.shared.upload(rel: pre + rel, text: text, print: print, id: id.isEmpty ? nil : id, into: into)
                        }
                        // アップロードした内容のハッシュを渡す（依頼 675・デスクトップ版と同じ）。渡さないと、
                        // 同期の途中で入力した文字までアップロード済みとして記録され、
                        // あとで Drive 側の変更で上書きされるため。
                        done.append(["rel": rel, "id": newId, "tag": print, "hash": print])
                        report.up += 1
                    case "down":
                        var downPrint = ""
                        if bin {
                            try Self.put(try await Drive.shared.downloadBytes(id), at: at)
                        } else {
                            let text = try await Drive.shared.download(id)
                            downPrint = try Cian.call("syncdown", ["path": at, "text": text])["print"] as? String ?? ""
                        }
                        done.append(["rel": rel, "id": id, "tag": there?.tag ?? "", "hash": downPrint])
                        report.down += 1
                        report.touched.insert(at)
                    case "drophere":
                        // Drive 側で削除され、iPhone 側では変更していないファイルは、ゴミ箱へ移す（完全には削除しない）。
                        let url = URL(fileURLWithPath: at)
                        do { try FileManager.default.trashItem(at: url, resultingItemURL: nil) }
                        catch { try FileManager.default.removeItem(at: url) }
                        gone.append(rel)
                        report.gone += 1
                        report.touched.insert(at)
                    case "dropthere":
                        try await Drive.shared.trash(id)
                        gone.append(rel)
                        report.gone += 1
                    case "movethere":
                        try await Drive.shared.rename(id, rel: pre + rel, into: into)
                        done.append(["rel": rel, "id": id, "tag": there?.tag ?? ""])
                        moved.append(rel)
                        report.moved += 1
                    case "movehere":
                        let from = s["from"] as? String ?? ""
                        let r = try Cian.call("syncmove", ["path": root, "from": from, "to": rel])
                        let to = r["path"] as? String ?? at
                        done.append(["rel": r["rel"] as? String ?? rel, "id": id, "tag": there?.tag ?? ""])
                        desk?.moved(from: root + "/" + from, to: to, store)
                        report.moved += 1
                        report.touched.insert(to)
                    case "clash" where bin:
                        // 画像はマージできないため、iPhone 側の画像を残し、Drive 側の画像は同じフォルダに `名前.2.png` として保存する。
                        var beside = Self.numbered(at, 2)
                        var n = 3
                        while FileManager.default.fileExists(atPath: beside) && n < 100 { beside = Self.numbered(at, n); n += 1 }
                        try Self.put(try await Drive.shared.downloadBytes(id), at: beside)
                        let print = try Cian.call("syncprint", ["path": at])["print"] as? String ?? ""
                        let newId = try await Drive.shared.upload(rel: pre + rel, bytes: try Data(contentsOf: URL(fileURLWithPath: at)), print: print, id: id, into: into)
                        done.append(["rel": rel, "id": newId, "tag": print, "hash": print])
                        report.up += 1
                        report.down += 1
                        report.touched.insert(at)
                    case "clash":
                        // 両方で変更されたノートはマージする。変更前の共通の内容は、synced が保存した内容を使う。
                        let theirs = try await Drive.shared.download(id)
                        let ours = Self.asFiled(try Cian.call("read", ["path": at]))
                        var base = ""
                        if let hash = s["base"] as? String, !hash.isEmpty {
                            base = try Cian.call("baseread", ["path": root, "hash": hash])["text"] as? String ?? ""
                        }
                        let got = try Cian.call("merge", ["was": base, "ours": ours, "theirs": theirs])
                        let text = got["text"] as? String ?? ours
                        // 記録しない: 履歴を保存できなくてもマージは続ける（デスクトップ版の syncPlace と同じ）
                        _ = try? Cian.call("keep", ["root": root, "path": at, "text": ours, "gap": 0, "force": true])
                        let print = try Cian.call("syncdown", ["path": at, "text": text])["print"] as? String ?? ""
                        let newId = try await Drive.shared.upload(rel: pre + rel, text: text, print: print, id: id, into: into)
                        done.append(["rel": rel, "id": newId, "tag": print, "hash": print])
                        let merged = NotesStore.Merged.from(got, text: text)
                        desk?.incoming(at, merged, who: (there?.by.isEmpty == false ? there!.by : "ほかの端末"), store)
                        report.clash += 1
                        if merged.eyes { report.eyes += 1 }
                        report.touched.insert(at)
                    default:
                        break
                    }
                } catch {
                    report.trouble.append(rel + ": " + error.localizedDescription)
                }
            }
            if !done.isEmpty || !gone.isEmpty {
                _ = try Cian.call("synced", ["path": root, "who": "drive", "done": done, "gone": gone, "moved": moved])
            }
        } catch {
            report.trouble.append(error.localizedDescription)
        }
        return report
    }

    /// 今日の日付（`YYYY-MM-DD`）。受け取った共有フォルダの印に、受け取った日として書く。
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
        if e.contains("サインインが切れ") || e.contains("invalid_grant") || e.contains("401") {
            return ("Google のサインインが切れています。もう一度サインインしてください。", "Google でサインイン", false)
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
    /// `read` の `text` は末尾の改行を含まないため、そのままマージすると最後の行が次の行とつながるため。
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
    /// ダウンロードしたノートを、**未保存の変更が無いタブだけ**読み込み直す（依頼 500）。
    func pull(_ paths: Set<String>, _ store: NotesStore) {
        for at in tabs.indices where paths.contains(tabs[at].note.path) && !tabs[at].dirty {
            let id = tabs[at].id
            tabs[at].loaded = false
            try? load(id, store)
        }
    }

    /// Drive 側で名前が変更されたノートを開いているタブがあれば、そのタブを新しいパスのノートに差し替える。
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
