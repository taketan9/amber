import Foundation

/// iPhone 版から amber の core を呼び出す、唯一の入口である。
///
/// ノートの情報（タイトル・その下の行・タグなど）は、すべてここを通して Rust の core から
/// 受け取る。**ノートに関する判断は、Swift では何も行わない。** Mac のデスクトップ版も
/// 同じ `amber_core::note` を使う。「何がタイトルか」の実装が 2 つあると、片方を
/// 変更した時点から、2 つの実装の結果が異なっていくためである。
enum Cian {
    enum Failure: LocalizedError {
        case engine(String)
        var errorDescription: String? {
            switch self { case .engine(let why): return why }
        }
    }

    /// amber の core を呼び出す。`method` と `params` を JSON で渡し、結果も
    /// JSON で受け取る。
    ///
    /// 結果のメモリは C 側で確保されているため、**必ず**解放しなければならない。
    /// `defer` を使い、関数を抜けるすべての経路（throw する経路も含む）で解放する。
    /// 解放の処理を末尾に書かないのはこのためである。
    static func call(_ method: String, _ params: [String: Any] = [:]) throws -> [String: Any] {
        // **クラウドと同期しているフォルダのファイルを読み書きする際は、NSFileCoordinator を通す**（PLANS 一）。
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
        // **NSFileCoordinator を通せなかった場合も、読み書きの失敗にしない。**
        // NSFileCoordinator は同期のための仕組みであり、端末の中のフォルダなら通さなくても読み書きできるため。
        if let answer { return try answer.get() }
        _ = trouble
        return try raw(method, params)
    }

    /// NSFileCoordinator を通す操作と、その対象のファイルを決める。
    ///
    /// **すべての操作には通さない。** 一覧（`notes`）はフォルダを読み取るだけで、
    /// 同期を止める必要が無く、通すと毎回すべてのファイルの分だけ待つことになるためである。
    /// 通すのは **1 件のノートを読み込む操作と書き込む操作**だけとする。
    ///
    /// 読み込みで通すと、iOS は**まだダウンロードされていないファイルをダウンロードして
    /// から**渡す。このため、代わりのファイル（`.名前.md.icloud`）しか無いノートを
    /// 開いた場合も、「ファイルが無い」ではなく本文が返る。
    /// 書き込みで通すと、書き込んでいる間だけクラウドの同期が止まる。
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
        // エラーも、ほかの結果と同じ 1 つの JSON で返る。呼び出しが失敗する経路はほかに
        // 無いため、エラーを確認する場所はここだけでよい。
        if let why = obj["error"] as? String { throw Failure.engine(why) }
        return obj
    }
}

/// amber が返すノート 1 件の形。
///
/// `Codable` を使わず、JSON から組み立てる普通の struct にする。
/// core が返すフィールドは今後も増えるため、知らないキーで失敗する decoder を使うと、
/// core にフィールドが 1 つ追加された時点で iPhone 版が動かなくなるためである。
struct Note: Identifiable, Hashable {
    let path: String
    /// タイトル。**空の場合がある。** amber が自動で付けたファイル名（`2026-09-06 13-07-22` など）は、
    /// 利用者が付けた名前ではないため、core はタイトルとして返さない。
    /// 画面に表示する際は `shown`（「（タイトルなし）」）を使う。
    let title: String
    /// 画面に表示するタイトル。本文を 1 行書けば、その行がタイトルになる。
    var shown: String { title.isEmpty ? "（タイトルなし）" : title }
    let excerpt: String
    let tags: [String]
    let updated: UInt64
    /// ノートの作成日時。最終更新日時とは別の情報であり、利用者はその両方を使って
    /// ノートを探すため、両方を保持する。
    let created: UInt64
    /// 選択したルートから見た、そのノートのディレクトリ（Inkdrop のノートブックに当たる）。
    /// ルート直下のノートでは空である。
    ///
    /// 一覧は 6 階層までのノートを表示するため、ディレクトリも表示する。表示しないと、
    /// 別の月のフォルダにある同じ名前の「打合せ」2 件が、同じ行に見えるためである。
    let book: String
    /// ノートが入っている保存ディレクトリのパスと、その表示名（依頼 511）。
    /// `book` は保存ディレクトリからの相対パスのままにする。2 つの保存ディレクトリにある
    /// 同じ名前の「仕事」フォルダは、こちらの値で区別する。
    let root: String
    let place: String
    /// お気に入りかどうかと、どのお気に入りのフォルダに入っているか。`""` は
    /// お気に入りの最上位を表す。**お気に入りはノートの移動ではなく、2 つ目の置き場所である。**
    /// ノートは作成したフォルダに残り、この値は、ほかにどこへ表示されるかを表す。
    let star: String?
    /// タイトル・`#tags`・本文の冒頭を小文字にした文字列。**「このノートが何に
    /// 一致するか」を core が決めた値**であるため、この値で検索すると、
    /// デスクトップ版と同じノートが見つかる。
    let search: String
    /// クラウドのサービスが、同時に書き込まれた際に作成したコピーの場合は、元のノートの名前と
    /// 書き込んだ人。**このノートは一覧から除かない。** 除くと、利用者が中身を取り出す手段が
    /// 無くなるためである。一覧に並べたうえで、ラベルを付けて表示する。
    let clash: Clash?
    /// グループと共有しているフォルダの中のノートかどうか。**判断は core だけが行う。**
    /// デスクトップ版と iPhone 版の両方に判断を書くと、片方だけに「共有」のマークが表示されるノートができるため。
    let shared: Bool
    /// ほかの人から受け取った共有フォルダのノートかどうか（RQ-F-SYN-23）。**判断は core が行う。**
    /// 受け取ったノートには「フォルダへ移動」と「共有をやめる」を表示しない。移動すると相手から見えなくなるためである。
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
