import Foundation
import UserNotifications
import SwiftUI

/// ノートの保存場所（保存ディレクトリ）と、保存場所にあるノートの一覧を管理する。
/// 詳しい説明: docs/source-notes.ja.md
@MainActor
final class NotesStore: ObservableObject {
    @Published var notes: [Note] = []
    @Published var trouble: String?

    /// 保存ディレクトリ（依頼 511）。デスクトップ版の `state.places` と同じ形で、数に上限は無い。
    /// `sync` は `drive` か `none`、`at` は Drive 上の保存場所（空の文字列は1つ目の保存ディレクトリ）を表す。
    struct Place: Identifiable, Codable, Equatable {
        var id: String
        var name: String
        var sync: String
        var at: String
        /// アプリ自身のフォルダか（「ファイル」アプリでは「この iPhone 内 → ambər」に表示される）。
        var own: Bool
        var bookmark: Data?
    }
    @Published var places: [Place] = []
    /// 読めなかった保存ディレクトリ（id → 理由）。読めなかったことを画面に表示するために保持する。
    @Published var placeTrouble: [String: String] = [:]
    /// いま開いている保存ディレクトリの識別子。一覧には、開いている保存ディレクトリのフォルダを表示する。
    @Published var placeId: String = ""
    /// アクセスを開始した保存ディレクトリ（id → URL）。アクセスは開始したままにする。
    private var urls: [String: URL] = [:]
    private static let bookmarkKey = "cian.notes.root"
    private static let placesKey = "amber.places"
    private static let placeKey = "amber.place"
    private static let seededKey = "amber.notes.seeded"

    /// アプリ自身のフォルダを返す。初回は選択画面を表示せず、アプリ自身のフォルダを保存場所にする。
    /// 選択画面では、端末に入っていないクラウドの項目が灰色で表示され、理由が利用者に伝わらないためである。
    private var ownFolder: URL? {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    }

    /// いま開いている保存ディレクトリ（無い場合は1つ目）。
    var place: Place? { places.first { $0.id == placeId } ?? places.first }
    /// いま開いている保存ディレクトリのフォルダを返す。
    private var root: URL? { place.flatMap { urls[$0.id] } }
    func url(of p: Place) -> URL? { urls[p.id] }
    /// 保存ディレクトリが2つ以上あるか。保存ディレクトリの名前を先頭に付けるのは、2つ以上ある場合だけとする。
    var many: Bool { places.count > 1 }
    /// 一覧の上に出す名前（いま開いている保存ディレクトリのもの）。
    var rootName: String { place?.name ?? "" }
    /// ノートが、選んだフォルダではなくアプリ自身のフォルダにあるか。
    var own: Bool { place?.own ?? true }
    /// 保存場所のパスを、名前を並べた形で返す（「この iPhone › ambər › 仕事」）。
    /// 同じ名前のフォルダが複数のクラウドにある場合に、フォルダの名前だけでは区別できないためである。
    var trail: [String] { place.map(trail(of:)) ?? [] }
    func trail(of p: Place) -> [String] {
        if p.own { return ["この iPhone", "ambər"] }
        guard let url = urls[p.id] else { return [p.name, "（見つかりません）"] }
        // パスの末尾だけを表示する。前半はプロバイダ自身の管理用のフォルダで、
        // 利用者にとって意味が無いため。
        let parts = url.pathComponents.filter { $0 != "/" }
        let keep = parts.suffix(4)
        return (parts.count > keep.count ? ["…"] : []) + keep
    }

    /// 選択したフォルダのパス。パスを表示する画面のために使う。
    var rootPath: String { root?.path ?? "" }
    var rootURL: URL? { root }

    /// 指定したパスが入っている保存ディレクトリのフォルダを返す。複数が一致する場合は、パスが長いほうを返す。
    /// 一致するものが無い場合は、いま開いている保存ディレクトリを返す。
    func rootOf(_ path: String) -> String {
        var hit = ""
        for (_, url) in urls where path == url.path || path.hasPrefix(url.path + "/") {
            if url.path.count > hit.count { hit = url.path }
        }
        return hit.isEmpty ? rootPath : hit
    }
    /// ノートが、いま開いている保存ディレクトリのものかを返す。
    func here(_ n: Note) -> Bool { n.root == rootPath }
    /// ノートの場所を、表示用の文字列で返す。
    /// 保存ディレクトリが2つ以上ある場合は、保存ディレクトリの名前を先頭に付ける。
    func bookLabel(_ n: Note) -> String {
        let name = places.first { urls[$0.id]?.path == n.root }?.name ?? ""
        if n.book.isEmpty { return many ? name : rootName }
        return (many && !name.isEmpty ? name + " › " : "") + n.book
    }

    /// 保存ディレクトリを、アプリ自身のフォルダ1つだけに戻す。
    /// 総ざらいと「この iPhone の中に戻す」で使う。
    func useOwn() {
        UserDefaults.standard.removeObject(forKey: Self.bookmarkKey)
        for p in places where !p.own { urls[p.id]?.stopAccessingSecurityScopedResource() }
        let own = Place(id: places.first { $0.own }?.id ?? UUID().uuidString, name: "ambər", sync: "drive", at: "", own: true, bookmark: nil)
        urls = [:]
        placeTrouble = [:]
        places = [own]
        placeId = own.id
        open()
        persist()
        reload()
        tidyNames()
    }

    /// 保存ディレクトリを1つ追加する（依頼 511）。追加した直後は同期しない。
    /// 会社の共有フォルダを追加した利用者のノートを、確認せずに Drive へアップロードしないためである。
    func add(_ url: URL, named: String? = nil) {
        let path = url.standardizedFileURL.path
        if urls.values.contains(where: { $0.path == path }) { trouble = "そのフォルダはもう入っています"; return }
        if urls.values.contains(where: { path.hasPrefix($0.path + "/") || $0.path.hasPrefix(path + "/") }) {
            trouble = "そこは、ほかの保存ディレクトリと重なります（入れ子にはできません）"
            return
        }
        let leaf = named ?? url.lastPathComponent
        var name = leaf
        var n = 2
        while places.contains(where: { $0.name == name }) { name = leaf + " \(n)"; n += 1 }
        // Drive 上の保存場所を決める。1つ目の保存ディレクトリのフォルダと名前が重ならないようにするため。
        var taken = Set(places.map(\.at))
        if let first = places.first, let f = urls[first.id] {
            for b in booksBy[f.path] ?? [] { taken.insert(String(b.split(separator: "/").first ?? "")) }
        }
        var at = name
        n = 2
        while taken.contains(at) { at = name + " \(n)"; n += 1 }
        let p = Place(id: UUID().uuidString, name: name, sync: "none", at: at, own: false, bookmark: try? url.bookmarkData())
        places.append(p)
        open()
        placeId = p.id
        self.at = ""
        persist()
        reload()
        tidyNames()
    }

    /// 保存ディレクトリの場所を変える。ノートを移動するかどうかは、画面が利用者に確認する。
    func relocate(_ id: String, to url: URL) {
        guard let i = places.firstIndex(where: { $0.id == id }) else { return }
        let path = url.standardizedFileURL.path
        if urls.contains(where: { $0.key != id && ($0.value.path == path || path.hasPrefix($0.value.path + "/") || $0.value.path.hasPrefix(path + "/")) }) {
            trouble = "そこは、ほかの保存ディレクトリと重なります（入れ子にはできません）"
            return
        }
        if let was = urls[id], !places[i].own { was.stopAccessingSecurityScopedResource() }
        urls[id] = nil
        places[i].own = false
        places[i].bookmark = try? url.bookmarkData()
        open()
        persist()
        reload()
        tidyNames()
    }

    /// 保存ディレクトリの場所を、iPhone の中（アプリ自身のフォルダ）に変更する。
    func relocateToOwn(_ id: String) {
        guard let i = places.firstIndex(where: { $0.id == id }) else { return }
        if places.contains(where: { $0.own && $0.id != id }) { trouble = "この iPhone の中は、もう別の保存ディレクトリになっています"; return }
        if let was = urls[id], !places[i].own { was.stopAccessingSecurityScopedResource() }
        urls[id] = nil
        places[i].own = true
        places[i].bookmark = nil
        open()
        persist()
        reload()
    }

    /// 保存ディレクトリを一覧から外す。ファイルは削除しない。最後の1つは外せない。
    @discardableResult
    func remove(place id: String) -> Bool {
        guard places.count > 1, let i = places.firstIndex(where: { $0.id == id }) else { return false }
        if let was = urls[id], !places[i].own { was.stopAccessingSecurityScopedResource() }
        urls[id] = nil
        placeTrouble[id] = nil
        places.remove(at: i)
        if placeId == id { placeId = places[0].id; at = "" }
        persist()
        reload()
        return true
    }

    func rename(place id: String, to name: String) {
        let n = name.trimmingCharacters(in: .whitespaces)
        guard !n.isEmpty, let i = places.firstIndex(where: { $0.id == id }) else { return }
        if places.contains(where: { $0.id != id && $0.name == n }) { trouble = "「\(n)」はもうあります"; return }
        places[i].name = n
        persist()
        reload()
    }

    func setSync(_ id: String, _ sync: String) {
        guard let i = places.firstIndex(where: { $0.id == id }) else { return }
        places[i].sync = sync == "drive" ? "drive" : "none"
        persist()
    }

    /// 別の保存ディレクトリへ切り替える（一覧のフォルダの行での切り替え）。
    func enter(_ id: String) {
        guard places.contains(where: { $0.id == id }), id != placeId else { return }
        placeId = id
        at = ""
        forward.removeAll()
        UserDefaults.standard.set(id, forKey: Self.placeKey)
    }

    private func persist() {
        if let data = try? JSONEncoder().encode(places) { UserDefaults.standard.set(data, forKey: Self.placesKey) }
        UserDefaults.standard.set(placeId, forKey: Self.placeKey)
    }

    /// 保存してある保存ディレクトリを開き、アクセスを開始する。開けないものは `placeTrouble` に記録する。
    private func open() {
        for i in places.indices {
            let p = places[i]
            if urls[p.id] != nil { continue }
            if p.own {
                if let own = ownFolder { urls[p.id] = own; placeTrouble[p.id] = nil }
                continue
            }
            guard let data = p.bookmark else { placeTrouble[p.id] = "そのフォルダの記録がありません"; continue }
            var stale = false
            guard let url = try? URL(resolvingBookmarkData: data, options: [], relativeTo: nil, bookmarkDataIsStale: &stale) else {
                // 移動やサインアウトでクラウドのフォルダを読めない場合は、理由を表示する。
                // 空の一覧だけを表示すると、ノートが1つも無い状態と区別できないためである。
                placeTrouble[p.id] = "そのフォルダが見つかりません"
                continue
            }
            // 利用者が選択したフォルダを読むには、アクセスの開始と終了の呼び出しが必要である。
            // アプリの中のフォルダは、アクセスを開始できなくても読めるため、そのまま使う。
            if !url.startAccessingSecurityScopedResource(), !FileManager.default.isReadableFile(atPath: url.path) {
                placeTrouble[p.id] = "そのフォルダを開く許可がありません"
                continue
            }
            urls[p.id] = url
            placeTrouble[p.id] = nil
            if places[i].name.isEmpty { places[i].name = url.lastPathComponent }
            if stale, let fresh = try? url.bookmarkData() { places[i].bookmark = fresh }
        }
    }

    /// 開いている「ほかの場所のノート」の URL（1つだけ持ち、次を開いたら前のアクセスは終了する）。
    private var outside: URL?

    /// 保存ディレクトリの外にある .md を、一覧に入れずに開く（デスクトップ版の ⌘O と同じ・依頼 517）。
    /// 一時的に開いているノートであることは、返すノートの `root` を空にして表す。
    func openOutside(_ url: URL) -> Note? {
        outside?.stopAccessingSecurityScopedResource()
        _ = url.startAccessingSecurityScopedResource()
        outside = url
        guard let got = try? Cian.call("note", ["path": url.path]), let note = Note(got) else {
            trouble = "そのファイルを読めません"
            return nil
        }
        return note
    }

    /// いま一時的に開いている、ほかの場所のノートか。
    func isOutside(_ path: String) -> Bool { outside?.path == path }

    /// 保存ディレクトリの外にある Markdown のファイルを、コピーして取り込む。元のファイルは残す。
    /// 名前の付け直しは core が決める。端末によって、別の名前で取り込まれないようにするためである。
    func bring(_ urls: [URL]) {
        guard let root else { return }
        var scoped: [URL] = []
        defer { for u in scoped { u.stopAccessingSecurityScopedResource() } }
        for url in urls where url.startAccessingSecurityScopedResource() { scoped.append(url) }
        do {
            let r = try Cian.call("bring", [
                "files": urls.map(\.path),
                "to": root.path,
            ])
            if (r["put"] as? Int ?? 0) > 0 { reload() }
            // 取り込めなかったファイルがある場合は、件数を表示する（デスクトップ版と同じ）。
            if let no = r["failed"] as? Int, no > 0 {
                trouble = "\(no) 件は入れられませんでした。"
            }
        } catch {
            trouble = error.localizedDescription
        }
    }

    /// 前回の保存ディレクトリを開く。無い場合はアプリ自身のフォルダを開く。
    /// `places` の設定が無い場合は、従来の `cian.notes.root` の場所を1つ目にする（依頼 511）。
    func restore() {
        seedWelcome()
        let d = UserDefaults.standard
        if let data = d.data(forKey: Self.placesKey),
           let saved = try? JSONDecoder().decode([Place].self, from: data), !saved.isEmpty {
            places = saved
        } else if let data = d.data(forKey: Self.bookmarkKey) {
            places = [Place(id: UUID().uuidString, name: "", sync: "drive", at: "", own: false, bookmark: data)]
        } else {
            places = [Place(id: UUID().uuidString, name: "ambər", sync: "drive", at: "", own: true, bookmark: nil)]
        }
        open()
        let want = d.string(forKey: Self.placeKey) ?? ""
        placeId = places.contains { $0.id == want } ? want : places[0].id
        persist()
        reload()
        tidyNames()
    }

    /// 初めてアプリを開いたときに、サンプルのノート（`packaging/welcome`）を置く。
    /// サンプルを置いたことを記録し、利用者が削除したサンプルを次の起動で再び置かない。
    private func seedWelcome() {
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: Self.seededKey) else { return }
        // 既にフォルダを選択している利用者には、サンプルを置かない。
        // 利用者が参照していないアプリ自身のフォルダに、出どころの分からないファイルが作成されるためである。
        guard defaults.data(forKey: Self.bookmarkKey) == nil, defaults.data(forKey: Self.placesKey) == nil else {
            defaults.set(true, forKey: Self.seededKey)
            return
        }
        guard let from = Bundle.main.resourceURL?.appendingPathComponent("welcome"),
              FileManager.default.fileExists(atPath: from.path),
              let to = ownFolder else { return }
        // 既にノートがある場合（アプリ自身のフォルダにあるノートか、復元したバックアップ）は、サンプルを置かない。
        // 置かない場合も「置いた」と記録し、あとでフォルダが空になっても、サンプルを置かないようにする。
        if !hasNotes(to) {
            copyTree(from: from, to: to)
        }
        defaults.set(true, forKey: Self.seededKey)
    }

    /// サンプルのノートを、いま開いているフォルダへ置く。戻り値は、置いたファイルの数である。
    /// 初回にサンプルが置かれなかった利用者が、後から追加するときに使う。同じ名前のファイルは飛ばす。
    @discardableResult
    func addWelcome() -> Int {
        guard let from = Bundle.main.resourceURL?.appendingPathComponent("welcome"),
              FileManager.default.fileExists(atPath: from.path),
              let to = root
        else {
            trouble = "サンプルが入っていません"
            return 0
        }
        let before = countNotes(to)
        copyTree(from: from, to: to)
        reload()
        return countNotes(to) - before
    }

    private func countNotes(_ dir: URL) -> Int {
        var n = 0
        let walker = FileManager.default.enumerator(
            at: dir, includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles, .skipsPackageDescendants])
        while let next = walker?.nextObject() as? URL {
            if next.pathExtension.lowercased() == "md" { n += 1 }
        }
        return n
    }

    private func hasNotes(_ dir: URL) -> Bool {
        let walker = FileManager.default.enumerator(
            at: dir, includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles, .skipsPackageDescendants])
        while let next = walker?.nextObject() as? URL {
            if next.pathExtension.lowercased() == "md" { return true }
        }
        return false
    }

    /// フォルダを、中の構造ごとコピーして取り込む。
    /// 利用者のノートをサンプルで上書きしないように、既にあるファイルは飛ばす。
    private func copyTree(from: URL, to: URL) {
        let fm = FileManager.default
        guard let walker = fm.enumerator(
            at: from, includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsHiddenFiles]) else { return }
        for case let at as URL in walker {
            let rest = at.path.replacingOccurrences(of: from.path + "/", with: "")
            let landing = to.appendingPathComponent(rest)
            let isDir = (try? at.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory ?? false
            if isDir {
                try? fm.createDirectory(at: landing, withIntermediateDirectories: true)
            } else if !fm.fileExists(atPath: landing.path) {
                try? fm.createDirectory(
                    at: landing.deletingLastPathComponent(), withIntermediateDirectories: true)
                try? fm.copyItem(at: at, to: landing)
            }
        }
    }

    /// 今の保存場所にあるすべてのファイルを、選択したフォルダへ移動し、移動したノートの件数を返す（依頼 314・793）。
    /// core の `migrate` の戻り値は画像と履歴を含むファイルの数なので、件数は移動する前に数える。
    func migrate(from old: URL, to fresh: URL) throws -> Int {
        let scoped = old.startAccessingSecurityScopedResource()
        defer { if scoped { old.stopAccessingSecurityScopedResource() } }
        let had = notesAt(old)
        _ = try Cian.call("migrate", ["from": old.path, "to": fresh.path])
        reload()
        return had
    }

    /// バックアップをノートのフォルダへ書き戻す。既にあるファイルは上書きせず、
    /// 書き戻さなかった件数も返す。
    func restore(_ zip: URL) throws -> (Int, Int) {
        guard let root else { throw Cian.Failure.engine("保存場所がありません") }
        let scoped = zip.startAccessingSecurityScopedResource()
        defer { if scoped { zip.stopAccessingSecurityScopedResource() } }
        let out = try Cian.call("restore", ["zip": zip.path, "to": root.path])
        reload()
        return (out["put"] as? Int ?? 0, out["kept"] as? Int ?? 0)
    }

    /// 指定したフォルダ（今の保存場所ではないフォルダ）にあるノートの件数を返す。
    /// 保存場所を切り替えた後に、`ContentView` が元のノートを移動するかを確認するときに使う。
    func notesAt(_ url: URL) -> Int {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let out = try? Cian.call("notes", ["path": url.path]) else { return 0 }
        return (out["notes"] as? [[String: Any]])?.count ?? 0
    }

    /// アプリ自身のフォルダの表示名。「この iPhone の中に戻す」で使う。
    var ownName: String { "この iPhone の中（ambər）" }

    /// フォルダ・色・ロック・共有する前のフォルダ・共有のマークを、core から保存ディレクトリごとに読み取って持つ。
    /// 画面には、いま開いている保存ディレクトリの分だけを表示する。
    private var booksBy: [String: [String]] = [:]
    private var colorsBy: [String: [String: String]] = [:]
    /// ロックされたフォルダ（保存ディレクトリからのパス・依頼 629）。
    private var locksBy: [String: [String]] = [:]
    private var cameBy: [String: [String: String]] = [:]
    private var sharesBy: [String: [Shelf]] = [:]

    /// 保存ディレクトリごとにノートを読み取り、1つの一覧にまとめる（依頼 511・デスクトップ版の `reload` と同じ）。
    /// core は一度に1つの保存ディレクトリしか扱わないため、一覧をまとめる処理は画面側に置く。
    func reload() {
        var all: [Note] = []
        var stars = Set<String>()
        var waiting: [String] = []
        var fetchRows: [[String: Any]] = []
        var firstTrouble: String?
        var readAny = false
        for p in places {
            guard let url = urls[p.id] else { continue }
            do {
                let answer = try Cian.call("notes", ["path": url.path])
                var rows = answer["notes"] as? [[String: Any]] ?? []
                for i in rows.indices { rows[i]["root"] = url.path; rows[i]["place"] = p.name }
                all += rows.compactMap(Note.init)
                booksBy[url.path] = answer["books"] as? [String] ?? []
                for st in answer["stars"] as? [String] ?? [] { stars.insert(st) }
                colorsBy[url.path] = answer["colors"] as? [String: String] ?? [:]
                locksBy[url.path] = answer["locks"] as? [String] ?? []
                cameBy[url.path] = answer["came"] as? [String: String] ?? [:]
                sharesBy[url.path] = (answer["shares"] as? [[String: Any]] ?? []).compactMap {
                    guard let at = $0["at"] as? String else { return nil }
                    return Shelf(at: at, by: $0["by"] as? String ?? "", received: $0["received"] as? Bool ?? false)
                }
                waiting += (answer["waiting"] as? [[String: Any]] ?? []).compactMap { $0["of"] as? String }
                fetchRows += answer["waiting"] as? [[String: Any]] ?? []
                placeTrouble[p.id] = nil
                readAny = true
            } catch {
                placeTrouble[p.id] = error.localizedDescription
                firstTrouble = firstTrouble ?? error.localizedDescription
            }
        }
        notes = all
        self.stars = stars.sorted()
        self.waiting = waiting
        fetch(fetchRows)
        clashes = notes.filter { $0.clash != nil }
        // エラーは、すべての保存ディレクトリを読めなかった場合だけ画面に表示する。
        // 一部だけを読めなかった場合は、読めなかった保存ディレクトリの行に理由を表示する。
        trouble = readAny || places.isEmpty ? nil : firstTrouble
    }

    /// 保存したノート1件の行だけを更新する（デスクトップ版の `freshenRow` と同じ処理）。
    /// 全件の読み直しは遅いため、core がノート1件を読んで返した値で上書きする。失敗した場合は全件を読み直す。
    func freshen(_ path: String) {
        guard let at = notes.firstIndex(where: { $0.path == path }),
              let one = try? Cian.call("note", ["path": path])
        else { return reload() }
        let now = notes[at]
        var o: [String: Any] = [
            "path": now.path, "book": now.book, "shared": now.shared, "received": now.received, "root": now.root, "place": now.place,
            "title": now.title, "excerpt": now.excerpt, "tags": now.tags,
            "updated": now.updated, "created": now.created, "search": now.search,
        ]
        if let s = now.star { o["star"] = s }
        if let c = now.clash { o["clash"] = ["of": c.of, "by": c.by] }
        // 上書きする項目は、名前で指定する。`note` はフォルダの名前（`book`）を空で返すため、
        // すべての項目を上書きすると、ノートが最上位のフォルダへ移動したように表示される。
        for k in ["title", "excerpt", "tags", "updated", "created", "search"] {
            if let v = one[k] { o[k] = v }
        }
        guard let fresh = Note(o) else { return reload() }
        notes[at] = fresh
    }

    /// グループと共有しているフォルダの一覧。複数の場合がある。
    /// 共有のマークのファイル（`notebook::SHARE_MARK`）も同期されるため、受け取った利用者の設定は不要である。
    var shares: [Shelf] { sharesBy[rootPath] ?? [] }

    struct Shelf: Identifiable, Equatable {
        let at: String
        let by: String
        /// ほかの人から受け取った共有フォルダか（RQ-F-SYN-23）。受け取ったフォルダには、招待と「共有をやめる」を表示しない。
        var received = false
        var id: String { at }
        var name: String { at.split(separator: "/").last.map(String.init) ?? "すべて" }
    }

    /// ノートが、指定した共有フォルダの中にあるかを返す。
    func inShare(_ at: String, _ note: Note) -> Bool {
        at.isEmpty || note.book == at || note.book.hasPrefix(at + "/")
    }

    /// フォルダを共有フォルダにする。フォルダが無い場合は作成する。
    /// `off` を指定した場合は、共有を解除する。
    func setShare(_ folder: String, off: Bool = false, by: String = "") throws {
        guard let root else { return }
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        _ = try Cian.call("share", [
            "path": root.path, "folder": folder, "off": off,
            "by": by, "today": f.string(from: Date()),
        ])
        reload()
    }

    /// まだダウンロードされていないノートの名前。画面に表示し、ノートが削除された状態と区別できるようにする。
    /// iCloud は中身の代わりに `.買い物リスト.md.icloud` のようなファイルを置くため、一覧には表示されない。
    @Published var waiting: [String] = []

    /// クラウドが作成した競合のコピー。ノートとして一覧に表示したまま、ラベルを付ける。
    @Published var clashes: [Note] = []

    /// ダウンロードされていないファイルを、iCloud に要求する。完了は待たず、ファイルの監視が一覧を更新する。
    /// 要求に失敗しても、利用者にできる操作が無いため、エラーは表示しない。
    private func fetch(_ rows: [[String: Any]]) {
        for r in rows {
            guard let at = r["at"] as? String else { continue }
            try? FileManager.default
                .startDownloadingUbiquitousItem(at: URL(fileURLWithPath: at))
        }
    }

    /// ノートの本文で検索の語が見つかった場所（ノートのパス → 見つかった行）。
    /// ファイルを読み取るため遅い。タイトル・タグ・先頭の文字での絞り込みには `notes` を使う。
    @Published var hits: [String: String] = [:]

    private var finding: Task<Void, Never>?

    /// 入力が止まって少し経ってから、ノートの本文を `needle` で検索する。
    /// 1回のキー入力ごとにフォルダ全体を読み取ると、使われない検索が端末の電池を消費するためである。
    func find(_ needle: String) {
        finding?.cancel()
        let n = needle.trimmingCharacters(in: .whitespaces)
        let roots = places.compactMap { urls[$0.id]?.path }
        guard !roots.isEmpty, n.count >= 2 else {
            hits = [:]
            return
        }
        finding = Task {
            try? await Task.sleep(for: .milliseconds(250))
            if Task.isCancelled { return }
            var found: [String: String] = [:]
            for root in roots {
                guard let answer = try? Cian.call("find", ["path": root, "needle": n]) else { continue }
                if Task.isCancelled { return }
                for h in answer["hits"] as? [[String: Any]] ?? [] {
                    if let p = h["path"] as? String { found[p] = h["text"] as? String ?? "" }
                }
            }
            hits = found
        }
    }

    /// 一覧の並び順（依頼 643）。種類と順番はデスクトップ版と同じで、既定は新しい順とする。
    /// 矢印の `↓` は大きいほうが上（新しい順・ん→あ）、`↑` は小さいほうが上（古い順・あ→ん）を表す。
    enum Order: String, CaseIterable, Identifiable {
        case updated, updatedAsc, created, createdAsc, titleAsc, titleDesc
        var id: String { rawValue }
        var label: String {
            switch self {
            case .updated: return "更新順 ↓"
            case .updatedAsc: return "更新順 ↑"
            case .created: return "作成順 ↓"
            case .createdAsc: return "作成順 ↑"
            case .titleAsc: return "タイトル順 ↑"
            case .titleDesc: return "タイトル順 ↓"
            }
        }
        /// 並べる基準となる項目。一覧の見出しの区切り（`bands`）も、並べる基準で決まる。
        var by: By { switch self {
            case .updated, .updatedAsc: return .updated
            case .created, .createdAsc: return .created
            case .titleAsc, .titleDesc: return .title
        } }
        /// 小さいほうが上か。
        var ascending: Bool { switch self {
            case .updatedAsc, .createdAsc, .titleAsc: return true
            default: return false
        } }
        enum By { case updated, created, title }
    }

    @Published var order: Order = .updated

    /// 絞り込みに使っているタグ。利用者がタップして選択する。
    /// 複数を選択した場合は、選択したすべてのタグを持つノートだけを表示する。
    @Published var only: Set<String> = []

    /// 絞り込んでいるフォルダ。複数を選択した場合は、いずれかのフォルダに入っているノートを表示する。
    /// ノートは1つのフォルダにしか入らないため、「すべて」を条件にすると 0 件になる。
    @Published var onlyBooks: Set<String> = []

    /// 期間の絞り込み。`from` と `to` は `YYYY-MM-DD` で、片方だけでもよい。
    /// 終わりの日に書いたノートも含めるため、秒ではなく日付で比較する。
    struct Span: Equatable {
        var created = false
        var from: String?
        var to: String?
    }
    @Published var span: Span?

    /// 絞り込みの条件があるか（語での検索は含めない）。
    var narrowing: Bool { !only.isEmpty || !onlyBooks.isEmpty || span != nil }

    /// ノートの日付が、選択した期間の中にあるか。
    func inSpan(_ note: Note) -> Bool {
        guard let s = span else { return true }
        let at = s.created ? note.created : note.updated
        let day = Self.day(at)
        if let from = s.from, day < from { return false }
        if let to = s.to, day > to { return false }
        return true
    }

    /// 秒を `YYYY-MM-DD` に変換する（端末の地域の日付で）。
    static func day(_ secs: UInt64) -> String {
        stamper.string(from: Date(timeIntervalSince1970: TimeInterval(secs)))
    }

    /// 日付を文字列に変換する `DateFormatter`。一覧を絞り込むたびに何度も使うため、毎回作成せずに使い回す。
    private static let stamper: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar.current
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// いま表示しているノートに付いているタグを、よく使われている順に返す。
    /// 表示していないノートのタグは、タップしても絞り込む対象が無いため含めない。
    var tagsHere: [String] {
        var count: [String: Int] = [:]
        for n in notes where flat || (here(n) && (n.book == at || at.isEmpty)) {
            for t in n.tags { count[t, default: 0] += 1 }
        }
        return count.keys.sorted {
            count[$0] == count[$1] ? $0 < $1 : count[$0]! > count[$1]!
        }
    }

    /// 開いているフォルダ。最上位からの相対パスで、`""` は最上位を表す。
    /// 絞り込みではなく現在の場所を表すため、下の階層のフォルダにあるノートは含めない。
    @Published var at = ""

    /// 上の階層へ戻る前に開いていたフォルダの履歴。新しいものが末尾に入る。
    /// 逆向きのスワイプで、戻る前のフォルダを開くために使う。
    @Published private(set) var forward: [String] = []

    /// 1つ上の階層へ移動する。移動前にいた場所は保存しておく。
    func leave(for to: String) {
        forward.append(at)
        at = to
    }

    /// 利用者が選択したフォルダへ移動する。新しい移動のため、
    /// 戻る前の履歴は削除する。
    func into(_ book: String) {
        forward.removeAll()
        at = book
    }

    /// 戻る前にいたフォルダへ移動する。履歴がある場合のみ移動する。
    func back() -> Bool {
        guard let last = forward.popLast() else { return false }
        at = last
        return true
    }

    /// フォルダの区別をせずに、すべてのノートを一度に表示するか。
    /// フォルダを使わず検索だけで探す利用者もいるため、切り替えられるようにしている。
    @Published var flat = false

    /// すべてのフォルダ（最上位からの相対パス）を返す。
    /// 空のフォルダも含めるため、ノートの一覧からではなく、core が走査した結果から作る。
    var allBooks: [String] { booksBy[rootPath] ?? [] }

    /// お気に入りのフォルダすべて。空のものも含む。
    @Published var stars: [String] = []
    /// フォルダのパス → 付けられた色。
    var colors: [String: String] { colorsBy[rootPath] ?? [:] }

    /// ロックされたフォルダの一覧（依頼 629）。
    /// 上の階層のフォルダのロックは、下の階層のフォルダにも適用される。
    var locks: [String] { locksBy[rootPath] ?? [] }
    func isLocked(book: String) -> Bool {
        locks.contains { $0.isEmpty || book == $0 || book.hasPrefix($0 + "/") }
    }
    /// ロックの目印のファイルがあるフォルダを返す。ロックを解除するときは、返したフォルダの目印を削除する。
    func lockRoot(of book: String) -> String? {
        locks.first { $0.isEmpty || book == $0 || book.hasPrefix($0 + "/") }
    }

    /// `shelf` の直下にあるフォルダと、それぞれの配下のノート数。
    func shelves(in shelf: String) -> [(name: String, path: String, count: Int)] {
        let prefix = shelf.isEmpty ? "" : shelf + "/"
        var seen: [String] = []
        for s in stars where s.hasPrefix(prefix) {
            let rest = String(s.dropFirst(prefix.count))
            guard !rest.isEmpty else { continue }
            let head = rest.split(separator: "/").first.map(String.init) ?? rest
            let full = prefix + head
            if !seen.contains(full) { seen.append(full) }
        }
        return seen.map { full in
            let n = notes.filter { $0.star == full || ($0.star?.hasPrefix(full + "/") ?? false) }.count
            return (String(full.dropFirst(prefix.count)), full, n)
        }
    }

    /// ツリーの中で開いているフォルダとお気に入り。
    /// 一覧の View は再読み込みのたびに作り直され、View に持たせると開閉の状態が消えるため、ストアに置く。
    @Published var unfolded: Set<String> = []

    func opened(_ key: String) -> Binding<Bool> {
        Binding(
            get: { self.unfolded.contains(key) },
            set: { if $0 { self.unfolded.insert(key) } else { self.unfolded.remove(key) } }
        )
    }

    /// フォルダを1階層ずつではなく、ツリーで表示するか。初期設定はオフで、デスクトップ版の左の列と同じ形にする。
    /// 「並び順」のメニューの「フォルダごと（ツリー）」で切り替え、`amber.tree` に保存する（依頼 800）。
    @Published var tree = UserDefaults.standard.bool(forKey: "amber.tree") {
        didSet { UserDefaults.standard.set(tree, forKey: "amber.tree") }
    }

    /// 指定したフォルダの直下にあるフォルダを返す。
    /// `books` は開いている階層（`at`）だけを扱うため、すべての階層を表示するツリーでは代わりに使う。
    func shelfless(in book: String) -> [(name: String, path: String, count: Int)] {
        let prefix = book.isEmpty ? "" : book + "/"
        var seen: [String] = []
        for b in allBooks where b.hasPrefix(prefix) {
            let rest = String(b.dropFirst(prefix.count))
            guard !rest.isEmpty else { continue }
            let head = rest.split(separator: "/").first.map(String.init) ?? rest
            let full = prefix + head
            if !seen.contains(full) { seen.append(full) }
        }
        return seen.map { full in
            (String(full.dropFirst(prefix.count)), full, under(full))
        }
    }

    /// 指定したお気に入りのフォルダに、直接入っているノートを返す。
    func starred(on shelf: String) -> [Note] {
        sorted(notes.filter { $0.star == shelf })
    }

    /// ノートをお気に入りフォルダに入れる。`shelf` が nil の場合は、お気に入りから外す。
    /// 一覧ではノートを開いていないため、ファイルを読み取り、本文と一緒に返る `stamp` で競合を確認して保存する。
    func star(_ note: Note, on shelf: String?) throws {
        let (text, stamp) = try open(note)
        var p: [String: Any] = ["text": text]
        if let shelf { p["shelf"] = shelf }
        let out = try Cian.call("star", p)
        _ = try save(note, text: out["text"] as? String ?? text, stamp: stamp)
        reload()
    }

    /// お気に入りフォルダを作成する、または配下ごと削除する。
    func shelf(_ name: String, drop: Bool = false) throws {
        if drop {
            for p in places { if let u = urls[p.id] { _ = try? Cian.call("shelf", ["path": u.path, "name": name, "drop": true]) } }
        } else {
            guard let first = places.first, let u = urls[first.id] else { return }
            _ = try Cian.call("shelf", ["path": u.path, "name": name, "drop": false])
        }
        reload()
    }

    /// 指定したフォルダの配下にある、すべてのノートの件数を返す。
    /// フォルダを削除する前に、一緒に削除されるノートの件数を表示するために使う。
    func under(_ book: String) -> Int {
        notes.filter { here($0) && ($0.book == book || $0.book.hasPrefix(book + "/")) }.count
    }

    /// フォルダの名前を変更する。中のノートの名前も内容も変わらない。
    func rename(_ book: String, to name: String) throws {
        guard let root else { return }
        _ = try Cian.call("book", ["path": root.path, "book": book, "name": name])
        // 開いているタブに新しいパスを伝える（依頼 730）。フォルダの中のノートは、すべてパスが変わるため。
        let parent = (book as NSString).deletingLastPathComponent
        let trimmed = try NotesStore.leaf(name)
        let fresh = parent.isEmpty ? trimmed : parent + "/" + trimmed
        relink?(root.appendingPathComponent(book).path, root.appendingPathComponent(fresh).path)
        // 開いているフォルダの名前が変わった場合は、古いパスのフォルダが無くなるため、1つ上の階層へ移動する。
        if at == book || at.hasPrefix(book + "/") {
            at = book.split(separator: "/").dropLast().joined(separator: "/")
        }
        reload()
    }

    /// フォルダを中身ごと削除する。iPhone 版では削除を取り消せない。
    /// 利用者への確認は、`drop` を呼び出す前に画面が行う。
    func drop(_ book: String) throws {
        guard let root else { return }
        _ = try Cian.call("book", ["path": root.path, "book": book, "drop": true])
        if at == book || at.hasPrefix(book + "/") {
            at = book.split(separator: "/").dropLast().joined(separator: "/")
        }
        reload()
    }

    /// フォルダに色を付ける、または外す。
    func color(_ folder: String, _ hex: String?) throws {
        guard let root else { return }
        _ = try Cian.call("color", ["path": root.path, "folder": folder, "color": hex ?? NSNull()])
        reload()
    }

    /// 開いているフォルダの直下のフォルダと、それぞれの配下に
    /// あるノートの数。
    var books: [(name: String, path: String, count: Int)] {
        let prefix = at.isEmpty ? "" : at + "/"
        var seen: [String] = []
        for b in allBooks where b.hasPrefix(prefix) {
            let rest = String(b.dropFirst(prefix.count))
            guard !rest.isEmpty else { continue }
            let head = rest.split(separator: "/").first.map(String.init) ?? rest
            let full = prefix + head
            if !seen.contains(full) { seen.append(full) }
        }
        return seen.map { full in
            let n = notes.filter { here($0) && ($0.book == full || $0.book.hasPrefix(full + "/")) }.count
            return (String(full.dropFirst(prefix.count)), full, n)
        }
    }

    /// 一覧の上に表示する名前。
    var here: String {
        at.isEmpty ? rootName : (at.split(separator: "/").last.map(String.init) ?? at)
    }

    /// 1 つ上の階層。最上位では nil。
    var up: String? {
        guard !at.isEmpty else { return nil }
        let parts = at.split(separator: "/").dropLast()
        return parts.joined(separator: "/")
    }

    /// 検索の文字列を語に分けたもの。AND でまとめた語を、OR でつないだ形で持つ。
    /// 分け方は core（`note::terms`）が決める。検索の文字列が変わったときに一度だけ呼び出す。
    private var groups: [[Term]] = []

    /// 絞り込みの1語。`tag:定型`・`book:仕事`・`title:週報` のような項目名と、`-` による否定を扱う。
    /// 項目名と検索語の区別は core の `note::terms` が決める。デスクトップ版と同じ検索結果にするためである。
    private struct Term {
        let field: String
        let word: String
        let not: Bool
    }

    func read(_ needle: String) {
        let q = needle.trimmingCharacters(in: .whitespaces)
        let raw = (try? Cian.call("terms", ["q": q])["groups"] as? [[[String: Any]]]) ?? []
        groups = raw.map { g in
            g.compactMap { d in
                guard let w = d["word"] as? String else { return nil }
                return Term(field: d["field"] as? String ?? "any",
                            word: w,
                            not: d["not"] as? Bool ?? false)
            }
        }
    }

    /// 1語がノートに一致するかを返す。検索する対象は、項目名ごとに違う。
    /// `search` は `note::haystack`（タイトル・`#タグ`・本文の先頭）の値で、既に小文字になっている。
    private func hit(_ note: Note, _ t: Term) -> Bool {
        let hay: String
        switch t.field {
        case "title": hay = note.title.lowercased()
        case "tag": hay = note.tags.joined(separator: " ").lowercased()
        case "book": hay = note.book.lowercased()
        default: hay = note.search
        }
        return hay.contains(t.word) != t.not
    }

    /// 検索の語と、タグ・フォルダ・期間の条件に合うノートを返す。ファイル名は検索の対象にしない。
    func matching(_ needle: String) -> [Note] {
        let n = needle.trimmingCharacters(in: .whitespaces).lowercased()
        var out = notes
        // 検索とタグの絞り込みでは、開いているフォルダだけでなく、すべてのフォルダのノートを対象にする。
        // 利用者が検索で探すのは、置いた場所が分からないノートのためである。
        if !flat && n.isEmpty && !narrowing { out = out.filter { here($0) && $0.book == at } }
        if !n.isEmpty {
            // 一覧が持つ情報に一致するか、本文の検索で見つかった場合に表示する。
            // 1つのグループの語はすべて一致する必要がある。グループはどれか1つが一致すればよい。
            out = out.filter { note in
                if hits[note.path] != nil { return true }
                guard !groups.isEmpty else { return note.search.contains(n) }
                return groups.contains { g in g.allSatisfy { hit(note, $0) } }
            }
        }
        if !only.isEmpty { out = out.filter { only.isSubset(of: Set($0.tags)) } }
        // フォルダは「いずれか」、タグは「すべて」で絞り込む。条件の組み合わせ方が違う理由は
        // `onlyBooks` のコメントに書いてある（デスクトップ版と同じ）。
        if !onlyBooks.isEmpty {
            out = out.filter { note in
                here(note) && onlyBooks.contains { note.book == $0 || note.book.hasPrefix($0 + "/") }
            }
        }
        if span != nil { out = out.filter(inSpan) }
        // お気に入りは一覧の上の独立した区画に表示するため、一覧からは除外する。
        // 同じノートが2か所に表示されると、別のノートと誤解した利用者が、2回削除しようとするためである。
        let stuck = Set(pinnedHere(needle).map(\.path))
        return sorted(out.filter { !stuck.contains($0.path) })
    }

    /// 一覧の上に表示するお気に入りを返す。最上位では、すべてのフォルダのお気に入りを返す。
    /// フォルダを開いている場合は、開いているフォルダのお気に入りだけを返す。
    func pinnedHere(_ needle: String) -> [Note] {
        guard needle.trimmingCharacters(in: .whitespaces).isEmpty, !flat, !narrowing else { return [] }
        let all = notes.filter { $0.star != nil }
        return sorted(at.isEmpty ? all : all.filter { here($0) && $0.book == at })
    }

    /// 1つの見出しの下に並ぶノートのまとまり。
    struct Band: Identifiable {
        let name: String
        let notes: [Note]
        var id: String { name }
    }

    /// 一覧を、見出しごとのまとまりに分けて返す。
    /// 見出しは並び順に合わせ、名前順の場合は頭文字、日付順の場合は日付にする。
    func bands(_ list: [Note]) -> [Band] {
        var names: [String] = []
        var rows: [String: [Note]] = [:]
        for n in list {
            let name = order.by == .title ? initial(n.title) : when(order.by == .created ? n.created : n.updated)
            if rows[name] == nil { names.append(name) }
            rows[name, default: []].append(n)
        }
        return names.map { Band(name: $0, notes: rows[$0] ?? []) }
    }

    /// 日付の見出し（「今日」「昨日」「今週」「今月」「それ以前」など）を返す。
    private func when(_ secs: UInt64) -> String {
        guard secs > 0 else { return "日付なし" }
        let cal = Calendar.current
        let day = Date(timeIntervalSince1970: TimeInterval(secs))
        if cal.isDateInToday(day) { return "今日" }
        if cal.isDateInYesterday(day) { return "昨日" }
        if cal.isDate(day, equalTo: Date(), toGranularity: .weekOfYear) { return "今週" }
        if cal.isDate(day, equalTo: Date(), toGranularity: .month) { return "今月" }
        if cal.isDate(day, equalTo: Date(), toGranularity: .year) {
            return "\(cal.component(.month, from: day)) 月"
        }
        return "\(cal.component(.year, from: day)) 年"
    }

    private func initial(_ title: String) -> String {
        guard let c = title.first else { return "—" }
        return String(c).uppercased()
    }

    private func sorted(_ list: [Note]) -> [Note] {
        var out = list
        switch order.by {
        case .updated: out.sort { $0.updated > $1.updated }
        case .created: out.sort { $0.created > $1.created }
        // `<` ではなく `localizedStandardCompare` を使う。「あ」を「い」より前に、
        // note-2 を note-10 より前に並べるため。そのままの文字列順では、どちらも誤った順になる。
        case .title: out.sort { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        }
        // 逆順は、並べ終えてから反転して作る（依頼 643）。比較の向きを2通り書かないためである。
        // タイトル順は既定が昇順なので、降順のときに反転する。
        let flip = order.by == .title ? !order.ascending : order.ascending
        return flip ? out.reversed() : out
    }

    /// ノートの本文と、どの時点の内容かを表すスタンプ（core の `stamp`）を返す。
    /// 保存にはスタンプが必要なので、呼び出し側が取得を忘れないように、本文と一緒に返す。
    func open(_ note: Note) throws -> (String, String) {
        let answer = try Cian.call("read", ["path": note.path])
        return (answer["text"] as? String ?? "", answer["stamp"] as? String ?? "")
    }

    /// ノートを、前書き（front matter）と本文に分けて返す。編集画面には本文だけを表示する。
    /// 分ける位置は core の `split` が決めるため、iPhone 版とデスクトップ版で本文の開始位置が一致する。
    func split(_ text: String) throws -> (String, String) {
        let out = try Cian.call("split", ["text": text])
        return (out["head"] as? String ?? "", out["body"] as? String ?? text)
    }

    /// チェックボックスを 1 つ切り替えたノートを、保存用のテキストとして返す。
    /// 何番目のチェックボックスかではなく、行番号で指定する（`note::set_check` を参照）。
    func checked(_ text: String, line: Int, done: Bool) throws -> String {
        let out = try Cian.call("check", ["text": text, "line": line, "done": done])
        return out["text"] as? String ?? text
    }

    /// タグを入れ替えたノートの内容を返す。ファイルには書き込まない。
    /// 呼び出し側が保存し、ほかの編集と同じ競合の確認を行うためである。
    func tagged(_ text: String, _ tags: [String]) throws -> String {
        let answer = try Cian.call("settags", ["text": text, "tags": tags])
        return answer["text"] as? String ?? text
    }

    /// すべてのノートのタグを、よく使われている順に返す。タグを入力するときの候補に使う。
    var allTags: [String] {
        var n: [String: Int] = [:]
        for note in notes { for t in note.tags { n[t, default: 0] += 1 } }
        return n.sorted { $0.value > $1.value || ($0.value == $1.value && $0.key < $1.key) }
            .map(\.key)
    }

    /// ノートに書かれている通知の設定を返す。
    func reminder(of text: String) throws -> Reminder {
        Reminder(try Cian.call("remind", ["text": text]))
    }

    /// front matter の項目を 1 つ設定または削除し、保存用のテキストとして返す。
    func field(_ text: String, _ key: String, _ value: String?) throws -> String {
        let out = try Cian.call("setfield", [
            "text": text, "key": key, "value": value ?? NSNull(),
        ])
        return out["text"] as? String ?? text
    }

    /// 繰り返しの予定のうち、期日が来た分のノートのコピーを作成し、作成したことを記録する。
    /// アプリを開いたときに実行する。アプリを閉じている間は、iOS がコピーの処理を実行しないためである。
    func catchUp() {
        guard root != nil else { return }
        var made = 0
        var plans: [(note: Note, plan: Reminder)] = []
        // 期日が来た繰り返しの予定のコピーは、保存ディレクトリごとに core が作成する（依頼 747）。
        // デスクトップ版と同じ処理を使うためである。
        for p in places {
            guard let url = url(of: p),
                  let got = try? Cian.call("catchup", ["path": url.path]) else { continue }
            made += (got["made"] as? [String])?.count ?? 0
        }
        for note in notes {
            guard let r = try? Cian.call("remind", ["path": note.path]) else { continue }
            plans.append((note, Reminder(r)))
        }
        // カレンダーや同期で追加された予定も通知するため、アプリを開くたびに OS に登録し直す（依頼 723・RQ-F-CAL-16）。
        // 登録は、OS の上限の 64 件まで近い順に行う（依頼 745）。残りの予定と、削除された予定の通知は取り消す。
        let keep = Bell.pick(plans.map { ($0.note.path, $0.plan) }, now: Date(), cap: Bell.cap)
        for (note, plan) in plans {
            if keep.contains(note.path) { Bell.set(note, plan) } else { Bell.clear(note) }
        }
        if made > 0 { reload() }
        var notesRung: Set<String>? = []
        if let root {
            ringAllday(root)
            notesRung = ringShared(root)
        }
        // 端末の予定表に入っている「全員に通知する」予定の通知も登録する（依頼 701）。
        // ノートとは別の経路のため、保存ディレクトリが無くても確認する。
        ringSharedPlans(notes: notesRung)
    }

    /// `alarm-who: 全員` と書いてあるノートの予定の通知を登録し、識別子を返す（依頼 701）。
    /// 識別子はノートのパスから作るため、登録し直しても重複しない。ノートを読めない場合は nil を返す。
    func ringShared(_ root: URL) -> Set<String>? {
        guard let r = try? Cian.call("alarms", ["path": root.path]),
              let notes = r["notes"] as? [[String: Any]] else { return nil }
        var rung: Set<String> = []
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd HH:mm"
        for n in notes {
            guard let path = n["path"] as? String,
                  let at = n["at"] as? String, let when = f.date(from: at) else { continue }
            // 過ぎた時刻の通知は、`ringOne` が除外する。
            // 登録すると、同期した時点で過去の予定の通知がまとめて表示されるためである。
            ringOne(id: "\(path)#shared", title: n["title"] as? String ?? "",
                    at: when, path: path)
            rung.insert("\(path)#shared")
        }
        return rung
    }

    /// 端末の予定表にある「全員に通知する」予定の通知を登録する（依頼 701）。`notes` は `ringShared` の結果である。
    /// 予定表にも `notes` にも無い予定の通知は取り消す。`notes` が nil の場合は、必要な通知を消さないため取り消さない。
    func ringSharedPlans(notes: Set<String>?) {
        let want = Phone.sharedAlarms()
        let keep = notes.map { $0.union(want.map { "\($0.id)#shared" }) }
        let c = UNUserNotificationCenter.current()
        c.getPendingNotificationRequests { waiting in
            guard let keep else { return }
            let stale = waiting.map(\.identifier)
                .filter { $0.hasSuffix("#shared") && !keep.contains($0) }
            if !stale.isEmpty { c.removePendingNotificationRequests(withIdentifiers: stale) }
        }
        for a in want { ringOne(id: "\(a.id)#shared", title: a.title, at: a.at, path: a.id) }
    }

    /// 通知を1件登録する。同じ識別子（ノートのパスか予定の識別子）の通知は、置き換える。
    /// 過ぎた時刻の通知は登録しない。
    private func ringOne(id: String, title: String, at: Date, path: String) {
        let c = UNUserNotificationCenter.current()
        c.removePendingNotificationRequests(withIdentifiers: [id])
        guard at > Date() else { return }
        let body = UNMutableNotificationContent()
        body.title = title
        body.body = "まもなくです"
        body.sound = .default
        body.userInfo = ["path": path]
        let parts = Calendar.current.dateComponents(
            [.year, .month, .day, .hour, .minute], from: at)
        c.add(UNNotificationRequest(
            identifier: id, content: body,
            trigger: UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)))
    }

    /// 終日の予定を、予定の日に amber を開いた時点で通知する。今日の予定かは core の `allday` が判定する。
    /// 通知したことは端末の `amber.alldayRang` に保存し、同じ日には一度だけ通知する。
    func ringAllday(_ root: URL) {
        guard let r = try? Cian.call("allday", ["path": root.path]),
              let day = r["day"] as? String,
              let notes = r["notes"] as? [[String: Any]] else { return }
        let key = "amber.alldayRang"
        var rang = UserDefaults.standard.dictionary(forKey: key) as? [String: String] ?? [:]
        // 今日の分だけを残す。保存する記録が際限なく増えないようにするため。
        rang = rang.filter { $0.value == day }
        for n in notes {
            guard let path = n["path"] as? String, rang[path] != day else { continue }
            rang[path] = day
            let body = UNMutableNotificationContent()
            body.title = n["title"] as? String ?? ""
            body.body = "今日の予定（終日）"
            body.sound = .default
            body.userInfo = ["path": path]
            UNUserNotificationCenter.current().add(
                UNNotificationRequest(identifier: "\(path)#allday#\(day)", content: body, trigger: nil))
        }
        UserDefaults.standard.set(rang, forKey: key)
    }

    /// ノートの一部または全部を zip にし、ファイルの URL を返す。ほかのアプリに渡すときに使う。
    func backup(scope: String, what: String) throws -> URL {
        guard let root else { throw Cian.Failure.engine("保存場所がありません") }
        let r = try Cian.call("backup", [
            "path": root.path, "scope": scope, "what": what,
        ])
        guard let at = r["path"] as? String else { throw Cian.Failure.engine("作れません") }
        return URL(fileURLWithPath: at)
    }

    /// ノートを、描画単位に分けて返す。
    /// 保存前の編集もプレビューに表示するため、ファイルのパスではなく本文を受け取る。
    func blocks(of text: String) throws -> [Block] {
        let answer = try Cian.call("blocks", ["text": text])
        return (answer["blocks"] as? [[String: Any]] ?? []).map(Block.init)
    }

    enum Saved {
        case ok(stamp: String)
        /// ほかの端末が先に保存し、ファイルに何も書き込まなかった場合。`why` は core が返す差分の説明である。
        case conflict(why: String)
    }

    /// 結合した結果。本文と、どの行が相手の側から来たかを持つ。
    struct Merged {
        let text: String
        /// 相手の側から来た行（ファイルの行番号・0 起点）。
        let came: [Int]
        /// 同じ箇所を2人が更新し、両方を残した行。
        let both: [Int]
        /// 利用者の確認が必要か。
        let eyes: Bool
        /// 同じ行を両方の端末で修正した箇所（行の内容で持つ）と、前書きのキーの競合。
        let spots: [Desk.Spot]
        let fields: [Desk.Field]

        /// core の結果（`came`・`both`・`spots`・`fields`）を、行の内容で持つ形に変換する。
        static func from(_ got: [String: Any], text: String) -> Merged {
            let rows = Desk.rowsOf(text)
            let slice = { (a: [Any]?) -> [String] in
                guard let a, a.count == 2, let s = (a[0] as? NSNumber)?.intValue, let n = (a[1] as? NSNumber)?.intValue,
                      s >= 0, s + n <= rows.count else { return [] }
                return Array(rows[s..<(s + n)])
            }
            return Merged(
                text: text,
                came: (got["came"] as? [Any] ?? []).compactMap { ($0 as? NSNumber)?.intValue },
                both: (got["both"] as? [Any] ?? []).compactMap { ($0 as? NSNumber)?.intValue },
                eyes: got["eyes"] as? Bool ?? false,
                spots: (got["spots"] as? [[String: Any]] ?? []).map {
                    Desk.Spot(ours: slice($0["ours"] as? [Any]), theirs: slice($0["theirs"] as? [Any]))
                },
                fields: (got["fields"] as? [[String: Any]] ?? []).map {
                    Desk.Field(key: $0["key"] as? String ?? "", ours: $0["ours"] as? String ?? "", theirs: $0["theirs"] as? String ?? "")
                }
            )
        }
    }

    /// 同じノートを2人が更新したとき、両方の内容を結合して返す。結合の方法は core の `merge` が決める。
    /// 画面側では、ファイルの今の内容（相手の側）を読み取り、core に渡す処理だけを行う。
    func merge(_ note: Note, was: String, ours: String) throws -> Merged {
        let answer = try Cian.call("read", ["path": note.path])
        // ファイルの内容を読み取れなかった場合は、結合しない。
        // 空の内容と区別せずに結合すると、結合した結果も空になり、書き戻したノートの内容が消えるためである。
        guard let theirs = answer["text"] as? String else {
            throw Cian.Failure.engine("同期先のノートを読み込めません")
        }
        let got = try Cian.call("merge", ["was": was, "ours": ours, "theirs": theirs])
        let text = got["text"] as? String ?? ""
        if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           !(was + ours).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw Cian.Failure.engine("統合した結果が空になりました")
        }
        return Merged.from(got, text: text)
    }

    /// ファイル名をタイトルに合わせて変更する（依頼 502・デスクトップ版と同じ core の `settle` を使う）。
    /// 名前を変更した場合は、新しいパスを返す。
    func settle(_ path: String) -> String? {
        let root = rootOf(path)
        guard !root.isEmpty else { return nil }
        guard let got = try? Cian.call("settle", ["path": root, "note": path]),
              got["renamed"] as? Bool == true, let to = got["path"] as? String else { return nil }
        return to
    }

    /// 時刻の名前のまま残っているノートを、一度だけタイトルの名前に揃える（決めごと 7）。
    @discardableResult
    func tidyNames() -> Int {
        var n = 0
        for p in places {
            guard let u = urls[p.id] else { continue }
            let got = try? Cian.call("tidynames", ["path": u.path])
            n += (got?["renamed"] as? [[String: Any]])?.count ?? 0
        }
        if n > 0 { reload() }
        return n
    }

    /// ノートのロックの状態を返す（依頼 629）。
    /// core が、前書きの `locked: true` と、上の階層のフォルダにある目印のファイル（`.amberlock`）を確認する。
    func lock(of path: String) -> (locked: Bool, why: String, dir: String) {
        guard let a = try? Cian.call("locked", ["path": path]) else { return (false, "", "") }
        return (a["locked"] as? Bool ?? false, a["why"] as? String ?? "", a["dir"] as? String ?? "")
    }

    @discardableResult
    func setLock(path: String, on: Bool) throws -> (locked: Bool, why: String, dir: String) {
        let a = try Cian.call("lock", ["path": path, "on": on])
        return (a["locked"] as? Bool ?? false, a["why"] as? String ?? "", a["dir"] as? String ?? "")
    }

    func save(_ note: Note, text: String, stamp: String, force: Bool = false,
              unlock: Bool = false) throws -> Saved {
        // 書き込む直前の内容を履歴に渡す。世代として残すかは、最後の世代からの時間をもとに core が決める。
        // 履歴を保存できなくても、ノートの保存は続ける。
        _ = try? Cian.call("keep", [
            "root": rootOf(note.path), "path": note.path, "gap": 300,
        ])
        var params: [String: Any] = ["path": note.path, "text": text, "force": force]
        // 利用者が「今だけ編集する」をタップした場合だけ、ロックを無視して保存する（依頼 629）。
        if unlock { params["unlock"] = true }
        if !stamp.isEmpty { params["stamp"] = stamp }
        let answer = try Cian.call("write", params)
        if answer["conflict"] as? Bool == true {
            return .conflict(why: answer["why"] as? String ?? "開いたあとで更新されています")
        }
        // 保存の三秒後に同期する（依頼 500・デスクトップ版の `syncSoon` と同じ）。
        Syncing.shared.soon()
        return .ok(stamp: answer["stamp"] as? String ?? "")
    }

    /// 現在の内容を、保護のマークを付けた1つの世代として残す（デスクトップ版の ⌘S と同じ `keep` を使う）。
    /// マークの付いた世代は件数の上限の対象外なので、後から削除されない。
    func keepNow(path: String, text: String) throws -> String {
        let root = rootOf(path)
        guard !root.isEmpty else { return "保存場所がありません" }
        let out = try Cian.call("keep", [
            "root": root, "path": path, "text": text,
            "gap": 0, "force": true, "kept": true,
        ])
        let stamp = out["stamp"] as? String ?? ""
        return stamp.isEmpty
            ? "このバージョンは、もう保護してあります。"
            : "いまのバージョンを保護しました（古くなっても消えません）。"
    }

    /// 画像をノートの隣に保存し、画像を表示する Markdown のリンクを返す。
    /// core へは文字列で渡すため、画像を base64 に変換する。保存する場所は core が決める。
    func attach(_ data: Data, ext: String, to note: Note) throws -> String {
        let answer = try Cian.call("image", [
            "note": note.path,
            "b64": data.base64EncodedString(),
            "ext": ext,
        ])
        guard let link = answer["link"] as? String else {
            throw Cian.Failure.engine("画像を置けませんでした")
        }
        return link
    }

    /// フォルダとブックマークグループの1階層分の名前を、core に作らせる（依頼 797）。
    /// 「/」を全角に置き換える決まりを、デスクトップ版と同じ1か所で判断するため。
    static func leaf(_ name: String) throws -> String {
        try Cian.call("leafname", ["name": name])["name"] as? String ?? ""
    }

    /// 開いているフォルダの中に、フォルダを作成する。
    func makeBook(_ name: String, under: String? = nil) throws {
        guard let root else { return }
        // 名前の「/」は全角に置き換え、階層を作らない（依頼 211・797）。下の階層は親のフォルダから作成する。
        let clean = try NotesStore.leaf(name)
        guard !clean.isEmpty else { return }
        let dir = root.appendingPathComponent(under ?? at).appendingPathComponent(clean)
        _ = try Cian.call("mkbook", ["dir": dir.path])
        reload()
    }

    /// ノートを別のフォルダへ移動する（`nil` は最上位）。
    func move(_ note: Note, to book: String?) throws {
        guard let root else { return }
        let dir = book.map { root.appendingPathComponent($0) } ?? root
        // 同じ保存ディレクトリの中で移動する場合は `root` を渡し、画像の移動と同期用の記録も core に任せる（依頼 496）。
        // 別の保存ディレクトリへ移動する場合は、移動先の記録に外部のパスが書かれるため、渡さない。
        var p: [String: Any] = ["path": note.path, "dir": dir.path]
        if note.root == root.path { p["root"] = root.path }
        let got = try Cian.call("move", p)
        reload()
        // 開いているタブに新しいパスを伝える（依頼 730）。伝えないと、タブは古いパスの
        // まま残り、次の保存が古い場所に書き込まれるため。
        if let to = got["path"] as? String, to != note.path { relink?(note.path, to) }
    }

    /// ノートのパスが変わったことを、開いているタブへ伝える処理（依頼 730・`Desk` が設定する）。
    /// フォルダの名前が変わった場合は、フォルダの中のすべてのノートが対象になる。
    var relink: ((_ from: String, _ to: String) -> Void)?
    /// ノートが削除されたことを、開いているタブへ伝える処理（依頼 730）。
    var dropped: ((_ path: String) -> Void)?

    /// 画像の行の説明文を返す（依頼 806）。画像の行でなければ空を返す。
    func pictureAlt(_ line: String) throws -> String {
        try Cian.call("imgalt", ["line": line])["alt"] as? String ?? ""
    }

    /// 画像の行の説明文を書き換えた行を返す。大きさの指定は残す（依頼 806）。
    func setPictureAlt(_ line: String, _ alt: String) throws -> String {
        try Cian.call("imgalt", ["line": line, "alt": alt])["line"] as? String ?? line
    }

    /// 画像の行に大きさの指定を書き込むか、削除した行を返す（依頼 420）。書き方は core の `imgsize` が決める。
    func sized(_ line: String, width: String?) throws -> String {
        var p: [String: Any] = ["line": line]
        if let width { p["width"] = width }
        let got = try Cian.call("imgsize", p)
        return got["line"] as? String ?? line
    }

    /// テンプレートを置くフォルダの名前（デスクトップ版と同じ名前・依頼 417）。
    /// サンプルのノートで置き場所を説明できるように、設定では変えられない固定の名前にする。
    static let templates = "テンプレート"

    /// いま置いてあるテンプレートを返す。フォルダが無い場合は空を返す。
    var stencils: [Note] {
        notes.filter { $0.book == Self.templates || $0.book.hasPrefix(Self.templates + "/") }
    }

    /// サンプルのテンプレート（週報・議事録・買い物リスト）を「テンプレート」フォルダへ置く（依頼 506）。
    /// 同じ名前のファイルは飛ばす。戻り値は、置いたファイルの数である。
    @discardableResult
    func addStencils() -> Int {
        guard let from = Bundle.main.resourceURL?.appendingPathComponent("templates"),
              FileManager.default.fileExists(atPath: from.path), let root
        else { trouble = "サンプルのテンプレートが入っていません"; return 0 }
        let dir = root.appendingPathComponent(Self.templates)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var put = 0
        for name in ((try? FileManager.default.contentsOfDirectory(atPath: from.path)) ?? []).sorted() where name.hasSuffix(".md") {
            let to = dir.appendingPathComponent(name)
            if FileManager.default.fileExists(atPath: to.path) { continue }
            if (try? FileManager.default.copyItem(at: from.appendingPathComponent(name), to: to)) != nil { put += 1 }
        }
        reload()
        return put
    }

    /// ノートを「テンプレート」フォルダへコピーして、テンプレートにする。元のノートは残す。
    @discardableResult
    func toStencil(_ note: Note) throws -> String? {
        let root = rootOf(note.path)
        guard !root.isEmpty else { return nil }
        let got = try Cian.call("copy", ["path": note.path, "dir": root + "/" + Self.templates])
        reload()
        return got["path"] as? String
    }

    /// テンプレートを最上位のフォルダへコピーして、新しいノートを作成する。
    /// コピーには、「複製」と同じ core の `duplicate` を使う。
    func fromStencil(_ note: Note) throws -> String? {
        guard let root else { return nil }
        let got = try Cian.call("copy", ["path": note.path, "dir": root.path])
        reload()
        return got["path"] as? String
    }

    /// 同じ内容のノートをもう1つ作成し、作成したノートのパスを返す（依頼 412）。
    /// コピーする項目は core が決める。`created` は今日の日付にし、タイトルは元のノートと同じにする。
    @discardableResult
    func duplicate(_ note: Note) throws -> String? {
        let got = try Cian.call("copy", ["path": note.path])
        reload()
        return got["path"] as? String
    }

    /// 保存ディレクトリからの相対パス（`グループ/買い物.md`）を返す。core が返す `rel` と同じ形である。
    /// 共有する前のフォルダの記録で、キーに使う。
    private func rel(of note: Note) -> String {
        let name = URL(fileURLWithPath: note.path).lastPathComponent
        return note.book.isEmpty ? name : note.book + "/" + name
    }

    /// 共有を解除したときの移動先のフォルダを返す。
    /// 記録が無い場合と、記録したフォルダが既に無い場合は nil を返し、呼び出し側が最上位へ戻す。
    func home(of note: Note) -> String? {
        guard let was = cameBy[note.root]?[rel(of: note)],
              (booksBy[note.root] ?? []).contains(was) else { return nil }
        return was
    }

    /// ノートを共有フォルダへ移動する。共有を解除したときに元の場所へ戻せるように、
    /// 移動する前のフォルダを `.amber/settings.json` に記録する（デスクトップ版と同じ）。
    func share(_ note: Note, to book: String) throws {
        guard let root else { return }
        let from = note.book
        try move(note, to: book)
        // 移動に成功してから、移動前のフォルダを記録する。
        // 失敗した移動の記録が残ると、次に共有を解除したノートが、意図しないフォルダへ移動するためである。
        let name = URL(fileURLWithPath: note.path).lastPathComponent
        let now = book.isEmpty ? name : book + "/" + name
        // 記録に失敗しても、共有は続ける。
        if let got = try? Cian.call("came", ["path": root.path, "rel": now, "from": from]) {
            cameBy[root.path] = got["came"] as? [String: String] ?? cameBy[root.path]
        }
    }

    /// 共有を解除してノートを元のフォルダへ戻し、移動前のフォルダの記録を削除する。
    /// 記録が残ると、もう一度共有して解除したときに、古い記録のフォルダへ移動するためである。
    func unshare(_ note: Note) throws {
        guard let root else { return }
        let was = rel(of: note)
        try move(note, to: home(of: note))
        if let got = try? Cian.call("came", ["path": root.path, "rel": was, "forget": true]) {
            cameBy[root.path] = got["came"] as? [String: String] ?? cameBy[root.path]
        }
    }

    /// ノートを削除する。iPhone 版では削除を取り消せないため、呼び出し側が先に利用者へ確認する。
    func remove(_ note: Note) throws {
        _ = try Cian.call("delete", ["path": note.path])
        reload()
        // 開いているタブを閉じる（依頼 730）。残すと、削除したノートに書き戻すため。
        dropped?(note.path)
    }

    /// 選択したフォルダに新しいノートを作成する。ファイル名も形式も amber が決める。
    func make(titled title: String, tags: [String] = []) throws -> Note? {
        guard let root else { return nil }
        // 常に最上位ではなく、開いているフォルダの中に作成する。
        // 最上位に作成すると、利用者が毎回あとから整理することになるため。
        let dir = root.appendingPathComponent(at)
        let made = try Cian.call("new", ["dir": dir.path, "title": title])
        guard let path = made["path"] as? String else { return nil }
        // タグは、作成したノートを読み取り、書き直して付ける。`new` にはタグを渡さない。
        // ノートの前書きの形を決める処理を、core の `note::set_tags` の1か所にまとめるためである。
        if !tags.isEmpty {
            let read = try Cian.call("read", ["path": path])
            let text = read["text"] as? String ?? ""
            let out = try Cian.call("settags", ["text": text, "tags": tags])
            _ = try Cian.call("write", [
                "path": path,
                "text": out["text"] as? String ?? text,
                "stamp": read["stamp"] as? String ?? "",
            ])
        }
        reload()
        return notes.first { $0.path == path }
    }
}
