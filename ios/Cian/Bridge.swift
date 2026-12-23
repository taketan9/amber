import Foundation

/// iPhone 版から amber の core を呼び出す、ただ1つの入口。
/// デスクトップ版と結果が違わないように、ノートに関する判断は Swift では行わず、core に任せる。
enum Cian {
    enum Failure: LocalizedError {
        case engine(String)
        var errorDescription: String? {
            switch self { case .engine(let why): return why }
        }
    }

    /// core の操作 `method` を呼び出す。引数と結果は JSON で受け渡す。
    /// 結果のメモリは C 側で確保されるため、throw する場合も含めて `defer` で解放する。
    static func call(_ method: String, _ params: [String: Any] = [:]) throws -> [String: Any] {
        // クラウドと同期しているフォルダのファイルは、NSFileCoordinator を通して読み書きする（PLANS 一）。
        guard let at = coordinated(method, params) else { return try raw(method, params) }
        var answer: Result<[String: Any], Error>!
        var trouble: NSError?
        let hand = NSFileCoordinator()
        let take = { (_: URL) in answer = Result { try raw(method, params) } }
        if writers.contains(method) {
            hand.coordinate(writingItemAt: at, options: .forMerging,
                            error: &trouble, byAccessor: take)
        } else {
            hand.coordinate(readingItemAt: at, options: [],
                            error: &trouble, byAccessor: take)
        }
        // NSFileCoordinator を通せなかった場合は、直接読み書きする。
        // 端末の中のフォルダのファイルは、NSFileCoordinator を通さなくても読み書きできるためである。
        if let answer { return try answer.get() }
        _ = trouble
        return try raw(method, params)
    }

    /// NSFileCoordinator を通す操作の名前。1件のノートを読み書きする操作だけを通し、一覧（`notes`）は通さない。
    /// 読み込みでは iOS がファイルをダウンロードしてから渡し、書き込みの間はクラウドの同期が止まる。
    private static let writers: Set<String> = ["write", "keep", "syncdown"]
    private static let readers: Set<String> = ["read", "blocks", "html", "oldtext", "syncprint"]

    private static func coordinated(_ method: String, _ params: [String: Any]) -> URL? {
        guard writers.contains(method) || readers.contains(method),
              let path = params["path"] as? String, !path.isEmpty
        else { return nil }
        return URL(fileURLWithPath: path)
    }

    private static func raw(_ method: String, _ params: [String: Any]) throws -> [String: Any] {
        let body = String(
            data: try JSONSerialization.data(withJSONObject: params),
            encoding: .utf8
        ) ?? "{}"
        guard let out = method.withCString({ m in body.withCString { p in amber_call(m, p) } }) else {
            throw Failure.engine("ambər の core から応答がありませんでした")
        }
        defer { amber_free(out) }
        let text = String(cString: out)
        guard let obj = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else {
            throw Failure.engine("core の応答を読み取れません: \(text)")
        }
        // core のエラーは、ほかの結果と同じ JSON の `error` で返る。
        if let why = obj["error"] as? String { throw Failure.engine(why) }
        return obj
    }
}

/// core が返すノート1件の情報。
/// core に項目が追加されても読み込みに失敗しないように、`Codable` を使わず JSON から組み立てる。
struct Note: Identifiable, Hashable {
    let path: String
    /// タイトル。利用者が名前を付けていないノートでは、core が空を返す。
    /// 画面に表示する際は、`shown` を使う。
    let title: String
    /// 画面に表示するタイトル。タイトルが空の場合は「（タイトルなし）」を返す。
    var shown: String { title.isEmpty ? "（タイトルなし）" : title }
    let excerpt: String
    let tags: [String]
    let updated: UInt64
    /// ノートの作成日時。最終更新日時（`updated`）とは別に、並び順と絞り込みに使う。
    let created: UInt64
    /// 保存ディレクトリから見た、ノートのフォルダの相対パス。最上位のノートでは空である。
    /// 同じ名前のノートを一覧で区別できるように、フォルダの名前も表示する。
    let book: String
    /// ノートが入っている保存ディレクトリのパスと表示名（依頼 511）。
    /// `book` は相対パスなので、別の保存ディレクトリにある同じ名前のフォルダは、`root` で区別する。
    let root: String
    let place: String
    /// ノートを入れたお気に入りのフォルダ。`nil` はお気に入りでないこと、`""` はお気に入りの最上位を表す。
    /// お気に入りに入れても、ノートのファイルは移動しない。
    let star: String?
    /// 検索に使う文字列。core がタイトル・`#tags`・本文の冒頭を小文字にして作る。
    let search: String
    /// クラウドのサービスが作成した競合のコピーの場合に、元のノートの名前と書き込んだ人を持つ。
    /// 利用者が中身を取り出せるように、コピーも一覧に残し、ラベルを付けて表示する。
    let clash: Clash?
    /// グループと共有しているフォルダの中のノートか。core が判断する。
    let shared: Bool
    /// ほかの人から受け取った共有フォルダのノートか。core が判断する（RQ-F-SYN-23）。
    /// 移動すると相手から見えなくなるため、「フォルダへ移動」と「共有をやめる」を表示しない。
    let received: Bool

    struct Clash: Equatable, Hashable {
        let of: String
        let by: String
    }

    var id: String { path }

    init?(_ o: [String: Any]) {
        guard let path = o["path"] as? String else { return nil }
        self.path = path
        title = o["title"] as? String ?? path
        excerpt = o["excerpt"] as? String ?? ""
        tags = o["tags"] as? [String] ?? []
        updated = o["updated"] as? UInt64 ?? 0
        created = o["created"] as? UInt64 ?? o["updated"] as? UInt64 ?? 0
        book = o["book"] as? String ?? ""
        root = o["root"] as? String ?? ""
        place = o["place"] as? String ?? ""
        star = o["star"] as? String
        search = o["search"] as? String ?? ""
        shared = o["shared"] as? Bool ?? false
        received = o["received"] as? Bool ?? false
        if let c = o["clash"] as? [String: Any] {
            clash = Clash(of: c["of"] as? String ?? "", by: c["by"] as? String ?? "")
        } else {
            clash = nil
        }
    }
}
