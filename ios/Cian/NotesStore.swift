import Foundation
import UserNotifications
import SwiftUI

/// ノートの保存場所と、保存場所にあるノートの一覧を管理する。
///
/// 利用者はフォルダを OS の選択画面で一度選択し、amber はそれを **security-scoped bookmark** として
/// 保存する。この方式により、amber は Google Drive・Dropbox・iCloud のコードを
/// 一切持たずに済む。iOS ではその3つとも「ファイル」のプロバイダのため、
/// 選択したフォルダ1つでどれにもアクセスできる。しかも、そのフォルダは
/// *Mac で開いているフォルダと同じもの*にできる。
@MainActor
final class NotesStore: ObservableObject {
    @Published var notes: [Note] = []
    @Published var trouble: String?

    /// **保存ディレクトリ**（依頼 511・デスクトップ版の `state.places` と同じ形）。**数に上限は無い。**
    /// `sync` は `drive`／`none`、`at` は Drive 上での保存場所（'' は1つ目の保存ディレクトリ）。
    /// 選択したフォルダは security-scoped bookmark で保存する。
    struct Place: Identifiable, Codable, Equatable {
        var id: String
        var name: String
        var sync: String
        var at: String
        /// アプリ自身のフォルダ（「ファイル」→ この iPhone 内 → ambər）。
        var own: Bool
        var bookmark: Data?
    }
    @Published var places: [Place] = []
    /// 読めなかった保存ディレクトリ（id → 理由）。読めなかったことを画面に表示するために保持する。
    @Published var placeTrouble: [String: String] = [:]
    /// いま開いている保存ディレクトリ（一覧のフォルダはこの中のもの）。
    @Published var placeId: String = ""
    /// アクセスを開始した保存ディレクトリ（id → URL）。アクセスは開始したままにする。
    private var urls: [String: URL] = [:]
    private static let bookmarkKey = "cian.notes.root"
    private static let placesKey = "amber.places"
    private static let placeKey = "amber.place"
    private static let seededKey = "amber.notes.seeded"

    /// アプリ自身のフォルダ。ほかに保存場所が指定されていないときの、ノートの保存場所。
    ///
    /// 「ファイル」アプリには **cian** として表示される。アプリが `UIFileSharingEnabled` を
    /// 宣言しているためで、つまり隠れた領域ではなく、ほかのアプリからもファイルを
    /// 置ける通常のフォルダである。初回は選択画面ではなく、このフォルダから始める。
    /// 選択画面はクラウドのプロバイダを並べるが、アプリが入っていないプロバイダは
    /// *灰色で表示される*。利用者にはそれが「Drive がこの端末に無い」ではなく
    /// 「amber が自分の Drive を参照できない」と見えるため。
    ///
    private var ownFolder: URL? {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    }

    /// いま開いている保存ディレクトリ（無い場合は1つ目）。
    var place: Place? { places.first { $0.id == placeId } ?? places.first }
    /// その保存ディレクトリのフォルダ。
    private var root: URL? { place.flatMap { urls[$0.id] } }
    func url(of p: Place) -> URL? { urls[p.id] }
    /// 保存ディレクトリが2つ以上あるか。保存ディレクトリの名前を先頭に付けるのは、2つ以上ある場合だけとする。
    var many: Bool { places.count > 1 }
    /// 一覧の上に出す名前（いま開いている保存ディレクトリのもの）。
    var rootName: String { place?.name ?? "" }
    /// ノートが、選んだフォルダではなくアプリ自身のフォルダにあるか。
    var own: Bool { place?.own ?? true }
    /// 保存場所のパスを、名前を並べた形で返す（「この iPhone › ambər › 仕事」）。
    ///
    /// iOS はパスを利用者に表示しない。しかし、同じフォルダ名が3つのクラウドに
    /// 存在しうるため、ここではパスを表示する。「ambər」だけでは、*どこにあるか*を
    /// 知りたい利用者に*フォルダの名前*しか伝わらないため。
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

    /// そのパスが入っている保存ディレクトリのフォルダ（複数が一致する場合は、パスが長いほうを採る）。
    /// 一致するものが無い場合は、いま開いている保存ディレクトリを返す。
    func rootOf(_ path: String) -> String {
        var hit = ""
        for (_, url) in urls where path == url.path || path.hasPrefix(url.path + "/") {
            if url.path.count > hit.count { hit = url.path }
        }
        return hit.isEmpty ? rootPath : hit
    }
    /// このノートは、いま開いている保存ディレクトリのものか。
    func here(_ n: Note) -> Bool { n.root == rootPath }
    /// ノートの場所を表示用の文字列にする（保存ディレクトリが2つ以上ある場合は、その名前を先頭に付ける）。
    func bookLabel(_ n: Note) -> String {
        let name = places.first { urls[$0.id]?.path == n.root }?.name ?? ""
        if n.book.isEmpty { return many ? name : rootName }
        return (many && !name.isEmpty ? name + " › " : "") + n.book
    }

    /// アプリ自身のフォルダに戻し、**保存ディレクトリを1つだけにする**（総ざらいと「この iPhone の中に戻す」で使う）。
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

    /// 保存ディレクトリを1つ追加する（依頼 511）。**追加した直後は同期しない。** 会社の共有
    /// フォルダを追加した利用者のノートを、通知せずに Drive へアップロードしないため。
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

    /// 保存ディレクトリの場所を、この iPhone の中（アプリ自身のフォルダ）にする。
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

    /// 保存ディレクトリを一覧から外す。**ファイルは削除しない。** 最後の1つは外せない。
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
                // クラウドのフォルダは、移動・サインアウト・更新後の古い状態などで読めなくなる。
                // その場合は理由を表示する。空の一覧を表示すると、利用者には
                // 「ノートが1つもありません」と見えるため。
                placeTrouble[p.id] = "そのフォルダが見つかりません"
                continue
            }
            // **利用者が選択したフォルダは、アクセスの開始と終了が必要である。**
            // アクセスを開始できなくても読める場合は、そのまま使う（アプリの中のフォルダ）。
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

    /// ほかの場所の .md を、一覧に入れずに開く（デスクトップ版の ⌘O と同じ・依頼 517）。
    /// 返すノートは `root` が空で、それが「一時的に開いている」ことを示す。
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

    /// ほかの場所の Markdown のファイルを、コピーして取り込む。
    ///
    /// **移動ではなくコピーする。** 元の場所にもファイルが残るようにするため。初めて試す
    /// 利用者は、amber をノートの保存場所にすると決める前に、元のファイルを残しておきたいためである。
    /// **名前の付け直しは core が決める。**
    ///
    /// デスクトップ版と iPhone 版で別々に名前の規則を書くと、規則がずれ、**同じ
    /// ノートが端末によって別の名前で取り込まれる**ため。コピーの処理だけはこちらに置く。
    /// 選択された URL へのアクセスを開始したまま保てるのは、この関数だけのため。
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

    /// 前回のフォルダを開く。無い場合はアプリ自身のフォルダを開く。
    ///
    /// **従来の `cian.notes.root` から設定を引き継ぐ**（依頼 511）。設定が `places` の形で
    /// 保存されていない iPhone では、従来の保存場所を1つ目にする（同期は従来どおり Drive）。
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

    /// **初めてアプリを開いた利用者に、空の一覧を表示しない。**
    ///
    /// ノートが1つも無いと、利用者はアプリで何ができるか（Markdown・フォルダ・タグ・図）を
    /// 知る手段が無いため。読めて、タップできて、書き換えられる3件のサンプルのノートは、
    /// 説明の画面より早くそれを伝える。また、Mac のデスクトップ版が置くものと同じ
    /// 3件（`packaging/welcome`）のため、どちらの amber も同じ画面で始まる。
    ///
    /// サンプルを置くのは一度だけとする。**利用者が削除したサンプルは削除したままにする。**
    /// 削除したものが次の起動で再び現れないように、記録するのは*サンプルを置いたこと*であり、
    /// 今フォルダが空かどうかではない。
    private func seedWelcome() {
        let defaults = UserDefaults.standard
        guard !defaults.bool(forKey: Self.seededKey) else { return }
        // **既にフォルダを選択した利用者は、初めてアプリを開いた利用者ではない。**
        // その利用者のノートは選択したフォルダにあるため、アプリ自身のフォルダに
        // サンプルを置くと、利用者が参照していない場所に3つのファイルが作成される。
        // 利用者は何週間も経ってから、出どころの分からないファイルとして見つけることになる。
        guard defaults.data(forKey: Self.bookmarkKey) == nil, defaults.data(forKey: Self.placesKey) == nil else {
            defaults.set(true, forKey: Self.seededKey)
            return
        }
        guard let from = Bundle.main.resourceURL?.appendingPathComponent("welcome"),
              FileManager.default.fileExists(atPath: from.path),
              let to = ownFolder else { return }
        // 既にノートがある場合（アプリ自身のフォルダにあるノートか、復元したバックアップ）は、サンプルを置かない。
        // それでも「置いた」と記録する。あとでフォルダが空になった場合も、空のままにするため。
        if !hasNotes(to) {
            copyTree(from: from, to: to)
        }
        defaults.set(true, forKey: Self.seededKey)
    }

    /// サンプルのノートを、いま開いているフォルダへ置く。
    ///
    /// **初回にサンプルが置かれなかった利用者のための手段である。** 自動でサンプルを置くのは、
    /// アプリ自身のフォルダを使っている初回だけとする。既に自分のフォルダを選択している利用者
    /// （同期先のフォルダを選択している利用者）には置かない。参照していない場所に3つのファイルが
    /// 作成され、何週間かあとに出どころの分からないファイルとして見つかるため。
    /// それでも、利用者がサンプルを追加したい場合に使える手段が必要である。
    ///
    /// 戻り値は置いたファイルの数。同じ名前のファイルがあるものは飛ばすため、二度タップしても
    /// 増えない。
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

    /// フォルダを構造ごとコピーして取り込む。**既にあるファイルは上書きしない。**
    /// サンプルで利用者のノートを上書きしないため。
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

    /// 今の保存場所にあるものすべてを、選択したばかりのフォルダへ移動する。
    /// **コピー → 確認 → 削除の順に実行する**（core の `migrate`）。2つのプロバイダをまたぐ移動は
    /// rename ではなく、途中でノートを失うことは最も重大な不具合のため。
    /// **戻り値は、移動したノートの件数とする**（依頼 314・793）。core の `migrate` が返すのは画像と
    /// 履歴を含むファイルの数で、表示すると何の件数か分からないため。
    /// 件数は移動する前に数える。移動したあとは元の場所にノートが無いため。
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
    /// 保存場所を切り替えたあと、元のフォルダにノートがある場合だけ移動するかを確認する。
    /// その判定と、確認の文に表示する件数に使う（`ContentView`）。
    func notesAt(_ url: URL) -> Int {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let out = try? Cian.call("notes", ["path": url.path]) else { return 0 }
        return (out["notes"] as? [[String: Any]])?.count ?? 0
    }

    /// アプリ自身のフォルダの表示名。**「この iPhone の中に戻す」で使う。**
    ///
    /// 過去に開いた場所の履歴は並べない。デスクトップ版と iPhone 版で「いまどこに
    /// 書いているか」の表し方が違うと、利用者に分かりにくいため。
    var ownName: String { "この iPhone の中（ambər）" }

    /// フォルダ・色・ロック・取り込み元・共有のマークは、**保存ディレクトリごと**に持つ
    /// （core がそれぞれの保存ディレクトリから読み取るため）。画面に表示するのは、
    /// いま開いている保存ディレクトリの分だけである。
    private var booksBy: [String: [String]] = [:]
    private var colorsBy: [String: [String: String]] = [:]
    /// ロックされたフォルダ（保存ディレクトリからのパス・依頼 629）。
    private var locksBy: [String: [String]] = [:]
    private var cameBy: [String: [String: String]] = [:]
    private var sharesBy: [String: [Shelf]] = [:]

    /// **保存ディレクトリごとにノートを読み取り、1つの一覧にまとめる**（依頼 511・デスクトップ版の `reload` と同じ）。
    /// core は一度に1つの保存ディレクトリしか扱わないため、複数を1つの一覧にまとめるのは画面側の処理とする。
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
        // すべての保存ディレクトリが読めなかった場合だけ、エラーを表示する。1つが読めない場合は、その行に表示するため。
        trouble = readAny || places.isEmpty ? nil : firstTrouble
    }

    /// 保存したノート1件の行だけを更新する。**保存したあとにフォルダ全体を読み直さない**
    /// （デスクトップ版の `freshenRow` と同じ処理）。
    ///
    /// デスクトップ版で測定した値では、1002 件のフォルダの全体の読み直しに 370ms かかるため
    /// （全件を読み直し、JSON にして渡す）。**保存したノートの変更内容は、amber 自身が把握している。**
    /// 文字を書いて変わるのはタイトル・書き出し・タグ・時刻だけで、どのフォルダにあるか
    /// （`book`・`shared`・`clash`）は変わらない。そのため、今の行の値を残し、
    /// core が返した値だけで上書きする。
    ///
    /// **タイトルの決め方は core の1か所にまとめる。** ここで「一行目がタイトル」と決めると、
    /// core の決め方（`title:` → 見出し → 書き出し → ファイル名）とずれて、
    /// 一覧とノートの画面のナビゲーションバーで違う名前が表示されるため。
    ///
    /// core を呼び出せなかった場合は、全体を読み直す。一覧が古いまま残るよりよいため。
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
        // **上書きする項目は名前で指定する。** `note` は「amber の外にあるノート」も読める
        // 関数のため、`book` は空で返る。すべての項目を上書きすると、保存するたびに
        // ノートが最上位のフォルダへ移動したように見えるため。
        for k in ["title", "excerpt", "tags", "updated", "created", "search"] {
            if let v = one[k] { o[k] = v }
        }
        guard let fresh = Note(o) else { return reload() }
        notes[at] = fresh
    }

    /// グループと共有しているフォルダの一覧。**1つとは限らない。** 共有のマークはフォルダごとに置くため、
    /// グループ用と仕事用の両方があってもよい。
    ///
    /// **利用者が設定しなくても、共有フォルダを判別できる。** 共有のマークは共有フォルダの中の
    /// 1つのファイル（`notebook::SHARE_MARK`）で、フォルダと一緒に同期されるため。受け取った
    /// 利用者が、自分の amber に共有フォルダであることを設定し直す必要は無い。
    var shares: [Shelf] { sharesBy[rootPath] ?? [] }

    struct Shelf: Identifiable, Equatable {
        let at: String
        let by: String
        /// ほかの人から受け取った共有フォルダか（RQ-F-SYN-23）。受け取ったフォルダには、招待と「共有をやめる」を表示しない。
        var received = false
        var id: String { at }
        var name: String { at.split(separator: "/").last.map(String.init) ?? "すべて" }
    }

    /// このノートが、そのフォルダの中にあるか。
    func inShare(_ at: String, _ note: Note) -> Bool {
        at.isEmpty || note.book == at || note.book.hasPrefix(at + "/")
    }

    /// フォルダを共有フォルダにする（`off` の場合は共有を解除する）。**フォルダが無い場合は作成する。**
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

    /// まだダウンロードされていないノートの名前。**ノートが欠けた一覧を、通知せずに表示しない。**
    ///
    /// iCloud はファイルの中身を削除して `.買い物リスト.md.icloud` というファイルを置くため、
    /// 名前が違い、一覧に表示されない。表示しないと利用者には「ノートが消えた」としか
    /// 見えないが、実際には待てばダウンロードされる。
    @Published var waiting: [String] = []

    /// クラウドが作成した競合のコピー。ノートとして一覧に表示したまま、ラベルを付ける。
    @Published var clashes: [Note] = []

    /// ダウンロードされていないファイルの、**ダウンロードを iCloud に要求する。**
    ///
    /// iCloud は、アプリからの要求があったときにファイルをダウンロードするため。
    /// 要求するだけで、完了は待たない（ダウンロードが終わると、ファイルの監視が一覧を再描画する）。
    ///
    /// 要求に失敗しても何も表示しない。iCloud に置いていないフォルダでは
    /// そもそもこのファイルが現れず、現れたのに要求できないのは iCloud 側の都合で、
    /// 利用者にできることが無いため。
    private func fetch(_ rows: [[String: Any]]) {
        for r in rows {
            guard let at = r["at"] as? String else { continue }
            try? FileManager.default
                .startDownloadingUbiquitousItem(at: URL(fileURLWithPath: at))
        }
    }

    /// ノートの本文で語が見つかった場所（パス → その行）。
    ///
    /// `notes` と分けている理由は、用途が違うためである。一覧はノートの
    /// タイトル・タグ・先頭 100 文字を持ち、入力した時点でそれで絞り込む。
    /// こちらはファイルを読み取るため遅いが、利用者が覚えている本文の文を
    /// 見つけられる。
    @Published var hits: [String: String] = [:]

    private var finding: Task<Void, Never>?

    /// 入力が止まって少し経ってから、ノートの本文を `needle` で検索する。
    ///
    /// 入力のたびには検索せず、途中で中止できるようにする。1回のキー入力ごとに検索すると、
    /// 5 文字の語でフォルダを 5 回読み取ることになり、使われない 4 回分が端末の電池を
    /// 消費するため。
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

    /// 一覧の並び順。
    ///
    /// 既定は新しい順とする。利用者はノートの一覧を上から読むため、最上部には
    /// 最後に書いていたノートを置く。名前順は、日付ではなく名前を覚えている場合に使う。
    /// **昇順と降順を持つ**（依頼 643）。デスクトップ版はボタン1つで6つの並び順を順に切り替え、
    /// iPhone 版はメニューから選択する。並び順の6つの種類と、その順番は同じにする。
    ///
    /// 矢印は「上に来るのはどちらか」を表す。`↓` は大きいほうが上（新しい順・
    /// ん→あ）、`↑` は小さいほうが上（古い順・あ→ん）。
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
        /// 並べる基準となる項目。一覧の見出しの区切り（`bands`）もこの値で決まる。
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

    /// 絞り込みに使っているタグ。利用者は入力ではなくタップで選択する。
    ///
    /// 複数を選択した場合は、**すべてのタグを持つノート**だけを表示する（たとえば仕事と
    /// 定型の両方を持つノート）。いずれか1つを持つノートを表示する方式では、
    /// タップするたびに一覧が増え、絞り込みと逆の動作になるため。
    @Published var only: Set<String> = []

    /// 絞り込んでいるフォルダ。**タグとは条件の組み合わせ方が違う。** ノートは1つの
    /// フォルダにしか入らないため、「すべてのフォルダに入っている」を条件にすると、2つ選択した時点で
    /// 必ず 0 件になる。そのため、いずれかのフォルダに入っていれば表示する（デスクトップ版と同じ）。
    @Published var onlyBooks: Set<String> = []

    /// 期間の絞り込み。`from` / `to` は `YYYY-MM-DD`（片方だけでもよい）。
    ///
    /// **日付で比較する。** 秒で比較すると「9月6日まで」が 9月6日 0時 までになり、
    /// その日に書いたノートがすべて除外されるため。利用者の言う「まで」はその日を含む。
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

    /// 毎回作成しない。一覧を絞り込むたびに数十回呼び出されるため。
    private static let stamper: DateFormatter = {
        let f = DateFormatter()
        f.calendar = Calendar.current
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    /// いま表示しているノートに付いているタグ。よく使われている順に並べる。
    ///
    /// フォルダ全体ではなく、表示しているノートから作る。40 個並んだタグの列は
    /// 利用者が読まず、タップする意味があるのは表示中のノートが実際に持っている
    /// タグだけであるため。
    var tagsHere: [String] {
        var count: [String: Int] = [:]
        for n in notes where flat || (here(n) && (n.book == at || at.isEmpty)) {
            for t in n.tags { count[t, default: 0] += 1 }
        }
        return count.keys.sorted {
            count[$0] == count[$1] ? $0 < $1 : count[$0]! > count[$1]!
        }
    }

    /// 開いているフォルダ。ルートからの相対パスで、`""` は最上位。
    /// これは*現在の場所*であって絞り込みではない。階層が1つの間は画面上で
    /// 同じに見えるが、フォルダの中にフォルダがある場合は動作が異なる。
    @Published var at = ""

    /// 上の階層へ戻る前にいたフォルダの履歴。新しいものが末尾。
    ///
    /// **戻る操作を取り消せるようにする。** 一方向のスワイプが「上の階層へ」の操作で、
    /// 取り消せない操作は利用者に使われなくなるため。逆向きの
    /// スワイプで、元のフォルダへ戻れるようにしてある。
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

    /// フォルダを無視して、すべてのノートを一度に表示する。
    ///
    /// 400 件を1か所に入れて検索で見つける利用者も、フォルダで整理したい利用者もいる。
    /// どちらもアプリが正すべき使い方ではないため、切り替えのスイッチにしてある。
    @Published var flat = false

    /// すべてのフォルダ（ルートからの相対パス）。空のフォルダも含む。
    /// そのため、ノートからではなく、core によるディレクトリの走査から
    /// 作っている。
    var allBooks: [String] { booksBy[rootPath] ?? [] }

    /// お気に入りのフォルダすべて。空のものも含む。
    @Published var stars: [String] = []
    /// フォルダのパス → 付けられた色。
    var colors: [String: String] { colorsBy[rootPath] ?? [:] }

    /// ロックされたフォルダ（依頼 629）。**上の階層のフォルダのロックは、その下のフォルダにも適用される。**
    /// ロックの目印のファイルが上のフォルダにあっても、下のフォルダはロックされた状態になる。
    var locks: [String] { locksBy[rootPath] ?? [] }
    func isLocked(book: String) -> Bool {
        locks.contains { $0.isEmpty || book == $0 || book.hasPrefix($0 + "/") }
    }
    /// ロックの目印のファイルがあるフォルダ（ロックを解除するときは、このフォルダの目印を削除する）。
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

    /// ツリーの中で、どのフォルダとお気に入りを開いているか。
    ///
    /// View ではなくストアに置く。一覧は1回のキー入力のたび、再読み込みのたびに
    /// 作り直されるため、開閉の状態を View に持たせると、ノートを保存する
    /// たびにフォルダがすべて閉じる。
    @Published var unfolded: Set<String> = []

    func opened(_ key: String) -> Binding<Bool> {
        Binding(
            get: { self.unfolded.contains(key) },
            set: { if $0 { self.unfolded.insert(key) } else { self.unfolded.remove(key) } }
        )
    }

    /// 1 階層ずつではなく、ツリーで表示する。
    ///
    /// **初期設定はオフ。** iPhone 版もデスクトップ版の左の列と同じ形にしているためである。
    /// ツリーを表示するときは、同じフォルダを二度表示しないよう、上のフォルダの行を非表示にする。
    /// 利用者は「並び順」のメニューの「フォルダごと（ツリー）」でオンにする。
    /// 選んだ状態は `amber.tree` に保存し、次に起動したときも同じ表示にする（依頼 800）。
    @Published var tree = UserDefaults.standard.bool(forKey: "amber.tree") {
        didSet { UserDefaults.standard.set(tree, forKey: "amber.tree") }
    }

    /// 指定したフォルダの直下のフォルダ。一覧がどの階層を表示していても使える。
    ///
    /// `books` と同じだが、`at` ではなく渡されたパスを基準にする。ツリーは
    /// 開いている階層だけでなく、すべての階層について呼び出すため。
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

    /// あるお気に入りフォルダの直下にあるお気に入り。
    func starred(on shelf: String) -> [Note] {
        sorted(notes.filter { $0.star == shelf })
    }

    /// ノートをお気に入りフォルダに入れる、またはお気に入りから完全に外す。
    ///
    /// 呼び出し側から本文を受け取らず、ファイルを読み取る。これは一覧から
    /// 行う操作で、一覧ではノートを開いていないため。本文と一緒に返る
    /// スタンプ（core の `stamp`）が保存時の照合に使われるため、星を付ける操作も入力と
    /// 同じ確認を通る。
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

    /// 指定したフォルダの配下すべてにノートがいくつあるか。削除の前に、
    /// 削除の対象となる件数を表示するために使う。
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
        // 名前を変更したフォルダの中にいる場合は、古いパスは存在しない
        // 場所になる。そのため、何も表示せずに1つ上の階層へ移動する。
        if at == book || at.hasPrefix(book + "/") {
            at = book.split(separator: "/").dropLast().joined(separator: "/")
        }
        reload()
    }

    /// フォルダを中身ごと削除する。**iPhone にはゴミ箱が無い**ため、確認は
    /// この関数を呼び出す前に画面が済ませておく。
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

    /// 検索の文字列を語のグループにしたもの。AND のまとまりを OR でつないだ形である。
    ///
    /// **検索の文字列の意味を決めるのは core**（`note::terms`）である。文字列が変わった
    /// ときに一度だけ呼び出し、ノートごとには呼び出さない。3つの画面が
    /// 「2 語」の意味を別々に決めると、2 語を入力するまでは同じ結果を返し、
    /// 2 語を入力した時点で結果が異なる検索欄が3つできるため。
    private var groups: [[Term]] = []

    /// 絞り込みの1語。**どれが項目名でどれが検索語かは `note::terms` が決める。**
    ///
    /// `tag:定型` `book:仕事` `title:週報`（`タグ:` `フォルダ:` `タイトル:` も同じ）と、
    /// `-` による否定を扱う。iPhone 版が自分で `:` を解釈すると、デスクトップ版と別のノートが
    /// 見つかる検索になるため。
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

    /// 1語がノートに一致するか。**項目名ごとに検索する対象が違う。**
    ///
    /// `search` は `note::haystack`（タイトル＋`#タグ`＋本文の先頭）で、既に小文字になっている。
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

    /// ファイル名ではなく、ノートが*何についてのものか*で絞り込む。
    func matching(_ needle: String) -> [Note] {
        let n = needle.trimmingCharacters(in: .whitespaces).lowercased()
        var out = notes
        // 検索は、どのフォルダを開いていても全体を対象にする。利用者が探している
        // ノートは、どこに置いたか忘れたノートであるため。
        // タグも検索と同じように、開いているフォルダだけでなく全体を絞り込む。
        // あるフォルダの中で「#仕事」をタップして、そのフォルダの仕事のノートだけが
        // 表示されても、利用者が求める結果ではないため。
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
        // お気に入りは一覧の上の独立した区画に表示するため、先頭へ並べ替える
        // のではなく、ここから除外する。同時に2か所に表示されるノートは、
        // 利用者が2回削除しようとするノートになるため。
        let stuck = Set(pinnedHere(needle).map(\.path))
        return sorted(out.filter { !stuck.contains($0.path) })
    }

    /// 一覧の上に表示するお気に入り。
    ///
    /// 最上位では、どのフォルダにあっても**すべての**お気に入りを表示する。何度も開く
    /// ノートを、探さずにすぐ開ける場所に置くことがお気に入りの目的のため。
    /// フォルダの中では、そのフォルダのお気に入りだけを表示する。
    /// 利用者がそのフォルダを意図して開いているため。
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

    /// 一覧を、利用者が読む単位のまとまりに分けたもの。
    ///
    /// **見出しは並び順に従う。** 名前順に並べながら日付でまとめると、
    /// 3月のノートの上に「今日」の見出しが表示され、意味の無い区切りになるため。
    /// 名前順の場合は見出しを頭文字に、日付順の場合は日付にする。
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

    /// 日付の見出し（今日 / 昨日 / 今週 / 今月 / それ以前）。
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
        // **逆順は、並べ終えてから反転する**（依頼 643）。比較の向きを
        // 2通り書くと、同じ値のときの並びが向きによって変わるため。`sort` は安定ソート
        // なので、反転すれば同じ値の中の順序も正しく逆になる。
        //
        // タイトル順だけは既定が昇順のため、反転するのは降順のときとする。
        let flip = order.by == .title ? !order.ascending : order.ascending
        return flip ? out.reversed() : out
    }

    /// ノートの本文と、どの時点の内容かを表すスタンプ（core の `stamp`）。
    ///
    /// 2つを一緒に返すのは意図的である。保存にはスタンプを渡す必要があり、別に
    /// 取得する必要がある作りでは、呼び出し側がいつか取得を忘れるため。
    /// 取得を忘れても、2台の端末が同じノートを開くまで不具合が表に出ない。
    ///
    func open(_ note: Note) throws -> (String, String) {
        let answer = try Cian.call("read", ["path": note.path])
        return (answer["text"] as? String ?? "", answer["stamp"] as? String ?? "")
    }

    /// ノートを、前書きと本文に分けたもの。
    ///
    /// 編集画面は本文だけを表示する（core の `split` を参照）。front matter が
    /// どこで終わるかは core が決めるため、iPhone 版・デスクトップ版・端末版で、
    /// 本文の開始位置が一致する。
    func split(_ text: String) throws -> (String, String) {
        let out = try Cian.call("split", ["text": text])
        return (out["head"] as? String ?? "", out["body"] as? String ?? text)
    }

    /// チェックボックスを 1 つ切り替えたノートを、保存用のテキストとして返す。
    ///
    /// 何番目のチェックボックスかではなく、行番号で指定する（`note::set_check` を参照）。
    func checked(_ text: String, line: Int, done: Bool) throws -> String {
        let out = try Cian.call("check", ["text": text, "line": line, "done": done])
        return out["text"] as? String ?? text
    }

    /// タグを入れ替えたノート。
    ///
    /// 呼び出し側が保存するためのテキストとして返すため、ほかの編集と
    /// 同じ競合の確認を通る。
    func tagged(_ text: String, _ tags: [String]) throws -> String {
        let answer = try Cian.call("settags", ["text": text, "tags": tags])
        return answer["text"] as? String ?? text
    }

    /// フォルダにあるすべてのタグ。よく使われている順に並べる。利用者に入力させるのではなく、
    /// 候補として表示するため。
    var allTags: [String] {
        var n: [String: Int] = [:]
        for note in notes { for t in note.tags { n[t, default: 0] += 1 } }
        return n.sorted { $0.value > $1.value || ($0.value == $1.value && $0.key < $1.key) }
            .map(\.key)
    }

    /// そのノートに書かれている通知の設定。
    func reminder(of text: String) throws -> Reminder {
        Reminder(try Cian.call("remind", ["text": text]))
    }

    /// front matter のフィールドを 1 つ設定／削除し、保存用のテキストとして返す。
    func field(_ text: String, _ key: String, _ value: String?) throws -> String {
        let out = try Cian.call("setfield", [
            "text": text, "key": key, "value": value ?? NSNull(),
        ])
        return out["text"] as? String ?? text
    }

    /// 繰り返しの予定のうち、期日が来た分のノートのコピーを作成し、作成したことを記録する。
    ///
    /// アプリを開いたときに実行する。iOS がこの処理を実行させるのは、アプリを開いたときだけのため
    /// （`Bell` を参照）。期日が来た分が無い場合は何もしない。
    ///
    func catchUp() {
        guard root != nil else { return }
        var made = 0
        var plans: [(note: Note, plan: Reminder)] = []
        // **期日が来た繰り返しのコピーは、保存ディレクトリごとに core が作成する**（依頼 747）。
        // デスクトップ版と同じ処理を使うため。
        for p in places {
            guard let url = url(of: p),
                  let got = try? Cian.call("catchup", ["path": url.path]) else { continue }
            made += (got["made"] as? [String])?.count ?? 0
        }
        for note in notes {
            guard let r = try? Cian.call("remind", ["path": note.path]) else { continue }
            plans.append((note, Reminder(r)))
        }
        // **時刻のある予定の通知を、OS に登録し直す**（依頼 723・RQ-F-CAL-16）。
        // 「通知設定」の画面で決定したときだけ登録すると、カレンダーから作成した予定・
        // デスクトップ版で作成した予定・同期で受け取った予定のアラームが鳴らないため。
        // アプリを開くたびに、ノートに書いてあるとおりに登録し直す（識別子はノートのパスなので、
        // 重複せずに置き換わる）。予定が削除されたノートの通知は取り消す。残すと、削除した予定の
        // アラームが鳴るため。
        // **登録するのは近い順に 64 件までとする**（依頼 745・利用者が決めた）。OS が1つの
        // アプリに許す件数は 64 件のため。開くたびに登録し直すので、先の予定もいずれ登録される。
        let keep = Bell.pick(plans.map { ($0.note.path, $0.plan) }, now: Date(), cap: Bell.cap)
        for (note, plan) in plans {
            if keep.contains(note.path) { Bell.set(note, plan) } else { Bell.clear(note) }
        }
        if made > 0 { reload() }
        if let root {
            ringAllday(root)
            ringShared(root)
        }
        // 端末の予定表に入っている「全員に通知する」予定（依頼 701・案甲）。
        // ノートとは別の経路のため、保存ディレクトリが無くても確認する。
        ringSharedPlans()
    }

    /// **全員に通知する予定の通知を、この端末でも登録する**（依頼 701）。
    ///
    /// 予定表のアラームは登録した端末にしか入らないため、同期した相手には
    /// 通知されない。`alarm-who: 全員` と書いてあるノートは、**受け取った端末が
    /// 自分で通知を登録する。** そのため、同期が実行されたあとに有効になる。
    ///
    /// **登録し直しても通知は重複しない。** 識別子はノートのパスのため、同じ
    /// ノートを五回修正しても五回はアラームが鳴らない（`Bell.set` と同じ決まり）。
    func ringShared(_ root: URL) {
        guard let r = try? Cian.call("alarms", ["path": root.path]),
              let notes = r["notes"] as? [[String: Any]] else { return }
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd HH:mm"
        for n in notes {
            guard let path = n["path"] as? String,
                  let at = n["at"] as? String, let when = f.date(from: at) else { continue }
            // **過ぎた時刻の通知は登録しない。** 登録すると、同期した時点で
            // 過去の予定の通知がまとめて表示されるため（`ringOne` が除外する）。
            ringOne(id: "\(path)#shared", title: n["title"] as? String ?? "",
                    at: when, path: path)
        }
    }

    /// **端末の予定表に入っている「全員に通知する」予定**（依頼 701・案甲）。
    ///
    /// `alarm-who: 全員` を前書きに書けるのはノートの予定だけである。画面から
    /// 登録した予定は端末の予定表に入るため、**メモ欄の最後の行**に
    /// 書いてある（`#全員に通知:10分前`）。予定を読み取るのは `Phone`、
    /// 何分前かを決めるのは core、通知を登録するのはこの関数である。
    ///
    /// **削除された予定の通知は取り消す。** 残すと、削除した予定のアラームが鳴るため。
    /// 識別子の末尾が `#shared` の通知のうち、今は不要なものを削除する。
    func ringSharedPlans() {
        let want = Phone.sharedAlarms()
        let keep = Set(want.map { "\($0.id)#shared" })
        let c = UNUserNotificationCenter.current()
        c.getPendingNotificationRequests { waiting in
            let stale = waiting.map(\.identifier)
                .filter { $0.hasSuffix("#shared") && !keep.contains($0) }
            if !stale.isEmpty { c.removePendingNotificationRequests(withIdentifiers: stale) }
        }
        for a in want { ringOne(id: "\(a.id)#shared", title: a.title, at: a.at, path: a.id) }
    }

    /// 通知を1件登録する。**同じ識別子の通知は重複しない**（識別子はノートのパス、
    /// または予定の識別子）。過ぎた時刻の通知は登録しない。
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

    /// **終日の予定は、その日に amber を開いた時点で通知する**（利用者が決めた）。
    ///
    /// 時刻の無い予定（`remind: 2026-09-23`）には通知する時刻が無いため、OS の
    /// 通知の予約（`Bell`）には登録できない。そのため、その日に amber を開いた時点で
    /// 通知する。「今日か」は core が判定する（`allday`）。デスクトップ版と同じ結果に
    /// するため。
    ///
    /// **同じ日に何度開いても、通知は一度だけとする。** 通知したことはこの端末に保存する
    /// （`amber.alldayRang`。新しいキーは `amber.` で始める。`cian.` のキーは
    /// 変えると設定が消えるため残してある）。ノートには書かない。通知しただけでノートが
    /// 変わると、同期先で差分になるため。
    ///
    /// 通知は即時に表示する。アプリが前面に表示されていても、`Ring`
    /// （`willPresent`）が画面の上部に表示する。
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

    /// ノートの一部または全部の zip。ほかのアプリに渡すため。
    func backup(scope: String, what: String) throws -> URL {
        guard let root else { throw Cian.Failure.engine("保存場所がありません") }
        let r = try Cian.call("backup", [
            "path": root.path, "scope": scope, "what": what,
        ])
        guard let at = r["path"] as? String else { throw Cian.Failure.engine("作れません") }
        return URL(fileURLWithPath: at)
    }

    /// ノートを、描画単位に分けたもの。
    ///
    /// パスではなく本文を渡す。画面に表示している内容を、まだ保存していない編集も含めて
    /// そのままプレビューに表示するため。ディスク上のファイルからプレビューを作ると、
    /// 保存前の古い内容が表示される。
    func blocks(of text: String) throws -> [Block] {
        let answer = try Cian.call("blocks", ["text": text])
        return (answer["blocks"] as? [[String: Any]] ?? []).map(Block.init)
    }

    enum Saved {
        case ok(stamp: String)
        /// ほかの端末が先に保存していた。`why` は amber による差分の説明で、
        /// この場合はファイルに何も書き込まない。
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

    /// 同じノートを2人が更新したとき、**どちらかを捨てずに結合する**。
    ///
    /// **判断するのは core**（`merge`）で、デスクトップ版と同じ関数を呼び出す。結合の処理を
    /// 2か所に書くと、同じノートが端末によって別の形に結合されるため。この関数が行うのは、
    /// 相手の側の今の内容を読み取って渡し、結合した結果を返すことだけである。
    func merge(_ note: Note, was: String, ours: String) throws -> Merged {
        let answer = try Cian.call("read", ["path": note.path])
        // **空の値が返った場合は結合しない。** 読めなかったのか本当に空なのかを
        // 区別できないまま結合すると、結合した結果も空になり、それを
        // そのまま書き戻してノートの内容が消えるため。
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

    /// **ファイル名をタイトルに合わせて変更する**（依頼 502・デスクトップ版と同じ core の `settle`）。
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

    /// ノートのロックの状態（依頼 629）。**判定するのは core** である。前書きの `locked: true` と、
    /// 上の階層のフォルダの目印のファイル（`.amberlock`）の両方を確認した結果を返す。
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
        // **書き込む直前の内容を、履歴に渡す。** 一世代として残すかどうかを決める
        // のは core である（最後の世代から時間が空いた場合だけ残す）。iPhone 版とデスクトップ版で
        // 決まりが違うと、片方で削除された世代をもう片方が残っていると判断するため。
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

    /// **現在の内容を、1つの世代として残す。**
    ///
    /// 自動保存では、世代の区切りがキー入力の間隔で決まる。そのため、「ここは残しておきたい」
    /// と利用者が指定できる手段が必要である（デスクトップ版の ⌘S と同じ `keep` を、時間を空けずに
    /// 保護のマークを付けて呼び出す）。マークの付いた世代は件数の上限の対象外のため、あとから削除されない。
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

    /// 画像をノートの隣に置き、そのための Markdown のリンクを返す。
    ///
    /// base64 にするのは、C の文字列で渡せるようにするためである。バイト列は一度だけ渡し、
    /// ファイルの置き場所はここでは決めない（core が決める）。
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
        // **同じ保存ディレクトリの中で移動する場合は `root` を渡す**（core が画像も一緒に移動し、
        // 同期のために「名前が変わった」ことを記録する・依頼 496）。別の保存ディレクトリへ
        // 移動する場合は渡さない。移動先の保存ディレクトリの記録に、外部のパスを書かせないため。
        var p: [String: Any] = ["path": note.path, "dir": dir.path]
        if note.root == root.path { p["root"] = root.path }
        let got = try Cian.call("move", p)
        reload()
        // 開いているタブに新しいパスを伝える（依頼 730）。伝えないと、タブは古いパスの
        // まま残り、次の保存が古い場所に書き込まれるため。
        if let to = got["path"] as? String, to != note.path { relink?(note.path, to) }
    }

    /// ノートのパスが変わったことを、開いているタブへ伝える処理（依頼 730・`Desk` が設定する）。
    /// フォルダの場合は、その中のすべてのノートが対象になる。
    var relink: ((_ from: String, _ to: String) -> Void)?
    /// ノートが削除されたことを、開いているタブへ伝える処理（依頼 730）。
    var dropped: ((_ path: String) -> Void)?

    /// 画像の行に、大きさの指定を書き込む／削除する（依頼 420）。**判断するのは core** である。
    /// デスクトップ版と iPhone 版が別々に文字列を書き換えると、片方で付けた大きさをもう片方が
    /// 読めない形になるため。
    /// 画像の行の説明文を返す（依頼 806）。画像の行でなければ空を返す。
    func pictureAlt(_ line: String) throws -> String {
        try Cian.call("imgalt", ["line": line])["alt"] as? String ?? ""
    }

    /// 画像の行の説明文を書き換えた行を返す。大きさの指定は残す（依頼 806）。
    func setPictureAlt(_ line: String, _ alt: String) throws -> String {
        try Cian.call("imgalt", ["line": line, "alt": alt])["line"] as? String ?? line
    }

    func sized(_ line: String, width: String?) throws -> String {
        var p: [String: Any] = ["line": line]
        if let width { p["width"] = width }
        let got = try Cian.call("imgsize", p)
        return got["line"] as? String ?? line
    }

    /// **テンプレートを置くフォルダの名前**（デスクトップ版と同じ名前・依頼 417）。
    ///
    /// 名前は固定にする。設定にすると「どこに置けばテンプレートになるか」が利用者に
    /// よって違い、サンプルのノートにも説明を書けないため。通常のフォルダのため、中の
    /// ノートは一覧にも表示され、開いて修正できる。
    static let templates = "テンプレート"

    /// いま置いてあるテンプレート。**無い場合は空**を返す。フォルダが無いのは通常の状態である。
    var stencils: [Note] {
        notes.filter { $0.book == Self.templates || $0.book.hasPrefix(Self.templates + "/") }
    }

    /// サンプルのテンプレート（週報・議事録・買い物リスト）を「テンプレート」フォルダへ置く
    /// （依頼 506・デスクトップ版と同じ `packaging/templates`）。同じ名前のファイルは飛ばす。戻り値は置いた数。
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

    /// このノートをテンプレートにする。「テンプレート」フォルダへコピーする（元のノートはそのまま残す）。
    @discardableResult
    func toStencil(_ note: Note) throws -> String? {
        let root = rootOf(note.path)
        guard !root.isEmpty else { return nil }
        let got = try Cian.call("copy", ["path": note.path, "dir": root + "/" + Self.templates])
        reload()
        return got["path"] as? String
    }

    /// テンプレートから新しいノートを作成する。**コピーの仕組みは「複製」と同じ**（core の
    /// `duplicate`）で、コピー先だけが違う。コピー先は最上位のフォルダとする。
    func fromStencil(_ note: Note) throws -> String? {
        guard let root else { return nil }
        let got = try Cian.call("copy", ["path": note.path, "dir": root.path])
        reload()
        return got["path"] as? String
    }

    /// 同じ内容のノートをもう1つ作成する（依頼 412）。作成したノートのパスを返す。
    ///
    /// 何をコピーして何をコピーしないかは core が決める（`created` は今日・タイトルは
    /// そのまま）。デスクトップ版と iPhone 版で別の内容のコピーができると、同じ名前の操作で
    /// 端末ごとに異なるノートが作成されるため。
    @discardableResult
    func duplicate(_ note: Note) throws -> String? {
        let got = try Cian.call("copy", ["path": note.path])
        reload()
        return got["path"] as? String
    }

    /// ルートからのパス（`グループ/買い物.md`）。共有前の場所の記録のキーに使う。core が
    /// `rel` として返す形と同じ。
    private func rel(of note: Note) -> String {
        let name = URL(fileURLWithPath: note.path).lastPathComponent
        return note.book.isEmpty ? name : note.book + "/" + name
    }

    /// 共有を解除したときの移動先。**記録が無い場合は nil** を返す（最上位へ戻す）。
    ///
    /// 記録していたフォルダが、削除や名前の変更で存在しない場合がある。
    /// **存在しないフォルダへは戻さない。** 移動に失敗して止まるより、最上位へ戻すほうがよいため。
    func home(of note: Note) -> String? {
        guard let was = cameBy[note.root]?[rel(of: note)],
              (booksBy[note.root] ?? []).contains(was) else { return nil }
        return was
    }

    /// ノートを共有フォルダへ移動する。**移動する前にあったフォルダを記録する。** 共有を解除したときに
    /// そこへ戻せるようにするため（デスクトップ版と同じ・`.amber/settings.json` に記録する）。
    func share(_ note: Note, to book: String) throws {
        guard let root else { return }
        let from = note.book
        try move(note, to: book)
        // **記録するのは移動に成功してからとする。** 移動に失敗した回の記録が残ると、次に
        // 共有を解除した利用者のノートが、意図しないフォルダへ移動されるため。
        let name = URL(fileURLWithPath: note.path).lastPathComponent
        let now = book.isEmpty ? name : book + "/" + name
        // 記録に失敗しても、共有は続ける。
        if let got = try? Cian.call("came", ["path": root.path, "rel": now, "from": from]) {
            cameBy[root.path] = got["came"] as? [String: String] ?? cameBy[root.path]
        }
    }

    /// 共有を解除する。元のフォルダへ戻し、**記録は削除する。** 戻した
    /// あとも記録が残っていると、別のフォルダへ移動してからもう一度共有して解除した
    /// 利用者のノートが、二回前の場所へ移動されるため。
    func unshare(_ note: Note) throws {
        guard let root else { return }
        let was = rel(of: note)
        try move(note, to: home(of: note))
        if let got = try? Cian.call("came", ["path": root.path, "rel": was, "forget": true]) {
            cameBy[root.path] = got["came"] as? [String: String] ?? cameBy[root.path]
        }
    }

    /// ノートを削除する。iPhone にはゴミ箱が無いため取り消せない。
    /// 呼び出し側が先に利用者へ確認する。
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
        // タグは、作成したばかりのノートを書き直して付ける。`new` にタグを渡さない。
        // ノートの front matter の形を決めるのは1か所にまとめ、それは既に `note::set_tags` であるため。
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
