import Foundation
import AuthenticationServices
import CryptoKit
import Security
import UIKit

/// **Google Drive と通信する処理**（iPhone 版・依頼 500）。デスクトップ版の `gui/drive.js` と同じ処理である。
///
/// 利用者がタップするのは「Google でサインイン」だけとする。URL の入力や、Drive の設定画面の
/// 操作は求めない（本人の決定）。アクセスのためのキーはキーチェーンに保存する。**同期の判断はしない。**
/// 何を同期するかは core の `syncplan` が決め、同期を実行するのは `Syncing` である。ここは通信だけを行う。
///
/// iOS 用のクライアント ID には秘密の値が無い（Google の仕様）ため、
/// アプリに埋め込んでよい。認証後の戻り先は、そのクライアントの URL スキームである。
final class Drive {
    static let shared = Drive()

    static let clientId = "306373349806-paqosepmbnclbibibnq9ktodk42h6qbr.apps.googleusercontent.com"
    static let scheme = "com.googleusercontent.apps.306373349806-paqosepmbnclbibibnq9ktodk42h6qbr"
    static let redirect = scheme + ":/oauth2redirect"
    static let scope = "https://www.googleapis.com/auth/drive.file"
    /// **カレンダーの権限は、必要になった時点で追加する**（依頼 532・デスクトップ版の `CAL_SCOPE` と同じ）。
    /// ノートの同期だけを使う利用者には、カレンダーの権限を求めない。同意の画面に
    /// 並ぶ権限が増えるほど、同意せずに中止する利用者が増えるためである。`calendar.app.created` は
    /// 「アプリが自分で作成したカレンダーだけ」を対象とする権限で、**非機密**（Google の審査が不要）である。
    static let calScope = "https://www.googleapis.com/auth/calendar.app.created"
    static let homeName = "ambər"

    /// 試験のための接続先の差し替え（`walk-phone.sh` が偽の Drive を指定する）。通常の利用では使わない。
    private let env = ProcessInfo.processInfo.environment
    private var apiUrl: String { env["AMBER_DRIVE_URL"] ?? "https://www.googleapis.com" }
    private var tokenUrl: String { env["AMBER_DRIVE_URL"].map { $0 + "/token" } ?? "https://oauth2.googleapis.com/token" }
    private var aboutUrl: String { env["AMBER_DRIVE_URL"].map { $0 + "/about" } ?? "https://www.googleapis.com/drive/v3/about?fields=user" }
    private var revokeUrl: String { env["AMBER_DRIVE_URL"].map { $0 + "/revoke" } ?? "https://oauth2.googleapis.com/revoke" }
    private var fakeToken: String? { env["AMBER_DRIVE_TOKEN"] }

    /// この端末の名前（ほかの端末に「誰が変更したか」を表示するために使う）。
    var by: String { env["AMBER_DEVICE"] ?? UIDevice.current.name }

    struct Who: Codable, Equatable { let name: String; let email: String }
    struct Kept: Codable {
        var access: String
        var refresh: String?
        var until: TimeInterval
        var who: Who?
        /// **実際に付与された権限**（要求した権限ではない）。拒否された権限を持っていると
        /// 判断すると、その権限を使う時点まで誤りに気づけないためである。
        var scope: String?
    }
    struct Remote { let rel: String; let id: String; let tag: String; let by: String }

    enum Trouble: LocalizedError {
        case signedOut, http(Int, String), bad(String), cancelled
        var errorDescription: String? {
            switch self {
            case .signedOut: return "同期のサインインが切れています。設定の「同期」からもう一度サインインしてください"
            case .http(let code, let why): return why.isEmpty ? "HTTP \(code)" : why
            case .bad(let why): return why
            case .cancelled: return "サインインを中止しました"
            }
        }
    }

    // MARK: キーの保存

    private static let keychainKey = "amber.drive.token"

    private func load() -> Kept? {
        if let fake = fakeToken {
            return Kept(access: fake, refresh: nil, until: Date().timeIntervalSince1970 + 3600,
                        who: Who(name: "試し", email: "test@example.com"),
                        scope: Self.scope + " " + Self.calScope)
        }
        guard let data = Keychain.get(Self.keychainKey) else { return nil }
        return try? JSONDecoder().decode(Kept.self, from: data)
    }
    private func store(_ kept: Kept) {
        if let data = try? JSONEncoder().encode(kept) { Keychain.set(Self.keychainKey, data) }
    }
    private func forget() { Keychain.delete(Self.keychainKey) }

    var signedIn: Bool { load() != nil }
    var who: Who? { load()?.who }

    // MARK: サインイン（OAuth 2.0・PKCE）

    private static func b64url(_ d: Data) -> String {
        d.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// その権限を持っているかを返す。**API を呼び出す前に確認する。** 権限が無いまま呼び出すと、
    /// 利用者には「HTTP 403」としか表示されないためである。
    func grants(_ one: String) -> Bool {
        guard let kept = load() else { return false }
        return (kept.scope ?? Self.scope).split(separator: " ").map(String.init).contains(one)
    }

    /// 利用者にブラウザで「許可」をタップしてもらい、受け取ったコードをキーに交換してキーチェーンに保存する。
    /// 戻り値はサインインしたアカウントである。`want` を渡すと、その権限だけを追加で要求する。
    ///
    /// **この関数には `@MainActor` を付ける。** ブラウザの画面を表示するためである。
    /// 付ける位置を誤っても、ビルドは成功するため注意する。
    @MainActor
    func signIn(want: String? = nil) async throws -> Who {
        var raw = [UInt8](repeating: 0, count: 32)
        _ = SecRandomCopyBytes(kSecRandomDefault, raw.count, &raw)
        let verifier = Self.b64url(Data(raw))
        let challenge = Self.b64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        var state = [UInt8](repeating: 0, count: 16)
        _ = SecRandomCopyBytes(kSecRandomDefault, state.count, &state)
        let stateWord = Self.b64url(Data(state))
        var parts = URLComponents(string: "https://accounts.google.com/o/oauth2/v2/auth")!
        parts.queryItems = [
            .init(name: "client_id", value: Self.clientId),
            .init(name: "redirect_uri", value: Self.redirect),
            .init(name: "response_type", value: "code"),
            .init(name: "scope", value: want ?? Self.scope),
            // **以前に付与された権限を残す。** 残さないと、カレンダーの権限を
            // 追加した時点で Drive の権限が消え、同期が通知なく止まるためである。
            .init(name: "include_granted_scopes", value: "true"),
            .init(name: "code_challenge", value: challenge),
            .init(name: "code_challenge_method", value: "S256"),
            .init(name: "state", value: stateWord),
            .init(name: "access_type", value: "offline"),
            .init(name: "prompt", value: "consent"),
        ]
        let callback: URL = try await withCheckedThrowingContinuation { go in
            let session = ASWebAuthenticationSession(url: parts.url!, callbackURLScheme: Self.scheme) { url, err in
                if let url { go.resume(returning: url) }
                else if let e = err as? ASWebAuthenticationSessionError, e.code == .canceledLogin { go.resume(throwing: Trouble.cancelled) }
                else { go.resume(throwing: Trouble.bad(err?.localizedDescription ?? "ブラウザから応答がありませんでした")) }
            }
            session.presentationContextProvider = Presenter.shared
            session.prefersEphemeralWebBrowserSession = false
            if !session.start() { go.resume(throwing: Trouble.bad("ブラウザを開けませんでした")) }
        }
        let q = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let got = Dictionary(uniqueKeysWithValues: q.map { ($0.name, $0.value ?? "") })
        if let e = got["error"] { throw Trouble.bad("Google がサインインを拒否しました: " + e) }
        guard got["state"] == stateWord else { throw Trouble.bad("サインインの確認用の値（state）が一致しません。別のサインインの応答の可能性があります") }
        guard let code = got["code"], !code.isEmpty else { throw Trouble.bad("Google から認可コードが返されませんでした") }
        let tok = try await post(tokenUrl, form: [
            "client_id": Self.clientId, "code": code, "code_verifier": verifier,
            "redirect_uri": Self.redirect, "grant_type": "authorization_code",
        ])
        guard let access = tok["access_token"] as? String else { throw Trouble.bad("Google からアクセスキーが返されませんでした") }
        var kept = Kept(access: access, refresh: tok["refresh_token"] as? String,
                        until: Date().timeIntervalSince1970 + ((tok["expires_in"] as? Double) ?? 3600) - 60,
                        who: nil, scope: (tok["scope"] as? String) ?? want ?? Self.scope)
        kept.who = try? await whoAmI(access)
        store(kept)
        return kept.who ?? Who(name: "", email: "")
    }

    /// サインアウトする。Google 側の権限も取り消し、キーを削除する。
    func signOut() async {
        let kept = load()
        forget()
        if let kept, fakeToken == nil {
            var req = URLRequest(url: URL(string: revokeUrl + "?token=" + (kept.refresh ?? kept.access))!)
            req.httpMethod = "POST"
            _ = try? await URLSession.shared.data(for: req)
        }
    }

    private func whoAmI(_ access: String) async throws -> Who {
        var req = URLRequest(url: URL(string: aboutUrl)!)
        req.setValue("Bearer " + access, forHTTPHeaderField: "Authorization")
        let (data, _) = try await URLSession.shared.data(for: req)
        let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        let user = obj?["user"] as? [String: Any]
        return Who(name: user?["displayName"] as? String ?? "", email: user?["emailAddress"] as? String ?? "")
    }

    /// 現在使えるアクセスキーを返す。期限が切れている場合は、利用者に確認せずに更新する。キーが無い場合は nil を返す。
    private func token() async throws -> String? {
        guard var kept = load() else { return nil }
        if Date().timeIntervalSince1970 < kept.until { return kept.access }
        guard let refresh = kept.refresh else { return nil }
        let tok = try await post(tokenUrl, form: [
            "client_id": Self.clientId, "refresh_token": refresh, "grant_type": "refresh_token",
        ])
        guard let access = tok["access_token"] as? String else {
            forget()
            return nil
        }
        kept.access = access
        kept.until = Date().timeIntervalSince1970 + ((tok["expires_in"] as? Double) ?? 3600) - 60
        store(kept)
        return access
    }

    private func post(_ url: String, form: [String: String]) async throws -> [String: Any] {
        var req = URLRequest(url: URL(string: url)!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        var parts = URLComponents()
        parts.queryItems = form.map { URLQueryItem(name: $0.key, value: $0.value) }
        req.httpBody = Data((parts.percentEncodedQuery ?? "").utf8)
        let (data, resp) = try await URLSession.shared.data(for: req)
        let obj = (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
        if let http = resp as? HTTPURLResponse, http.statusCode >= 400 {
            let why = (obj["error_description"] as? String) ?? (obj["error"] as? String) ?? ""
            throw Trouble.http(http.statusCode, why)
        }
        return obj
    }

    // MARK: Drive の API（使う分だけ）

    private func api(_ pathAndQuery: String, method: String = "GET", body: Data? = nil,
                     contentType: String? = nil) async throws -> (Data, Int) {
        guard let access = try await token() else { throw Trouble.signedOut }
        var req = URLRequest(url: URL(string: apiUrl + pathAndQuery)!)
        req.httpMethod = method
        req.setValue("Bearer " + access, forHTTPHeaderField: "Authorization")
        if let contentType { req.setValue(contentType, forHTTPHeaderField: "Content-Type") }
        req.httpBody = body
        let (data, resp) = try await URLSession.shared.data(for: req)
        let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if code >= 400 {
            var why = "HTTP \(code)"
            if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               let e = obj["error"] as? [String: Any], let m = e["message"] as? String { why = m }
            throw Trouble.http(code, why)
        }
        return (data, code)
    }
    private func json(_ pathAndQuery: String, method: String = "GET", body: Data? = nil,
                      contentType: String? = nil) async throws -> [String: Any] {
        let (data, _) = try await api(pathAndQuery, method: method, body: body, contentType: contentType)
        return (try? JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:]
    }
    private static func q(_ s: String) -> String {
        s.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? s
    }

    /// **グループカレンダーを 1 つ作成する**（依頼 532）。戻り値は `(id, name)` である。
    ///
    /// **利用者のタップは 1 回で済むようにする。** サインインもカレンダーの権限も、この関数で処理し、
    /// 利用者に複数の手順を求めない。まだ Google にサインインしていない場合は、2 つの権限をまとめて
    /// 要求する（「サインイン」と「カレンダーの権限」で、ブラウザを 2 回開かせないため）。
    ///
    /// **予定の読み書きには、この関数を使わない。** 作成したカレンダーは、Google の
    /// アカウントが iPhone に追加してあれば、端末のカレンダーに同期される。
    /// それ以降は EventKit が処理するため、amber からの通信は不要である。
    func makeGroupCalendar(named name: String) async throws -> (id: String, name: String) {
        if !grants(Self.calScope) {
            let want = (load() == nil) ? Self.scope + " " + Self.calScope : Self.calScope
            _ = try await signIn(want: want)
            if !grants(Self.calScope) { throw Trouble.bad("カレンダーへのアクセスが許可されませんでした") }
        }
        // **タイムゾーンを指定する**（依頼 706）。指定しないと、Google は UTC のカレンダーを作成する。
        // UTC のカレンダーに Google の画面から予定を追加すると、初期値の時刻が
        // 日本時間から 9 時間ずれるためである。このため、端末のタイムゾーンを渡す。
        let body = try JSONSerialization.data(withJSONObject: [
            "summary": name, "timeZone": TimeZone.current.identifier,
        ])
        let got = try await json("/calendar/v3/calendars", method: "POST", body: body,
                                 contentType: "application/json")
        guard let id = got["id"] as? String else { throw Trouble.bad("カレンダーを作成できませんでした") }
        return (id, (got["summary"] as? String) ?? name)
    }

    /// **グループカレンダーを削除する**（依頼 535）。所有者が削除すると、グループの
    /// ほかの人の画面からも削除される。呼び出し側は、利用者がタップする前にそのことを表示すること。
    ///
    /// **Google 側に既に無い場合は、削除が完了したものとして扱う**（依頼 536）。利用者が Google の
    /// 画面で先に削除している場合がある。そこで「Not Found」のエラーで止まると、
    /// **amber に保存したカレンダーの設定を削除できなくなる**ためである。戻り値は「実際に削除したか」で、
    /// `false` は「既に無かった」ことを表す。
    @discardableResult
    func dropGroupCalendar(_ id: String) async throws -> Bool {
        guard !id.isEmpty else { throw Trouble.bad("削除するカレンダーが特定できません") }
        do {
            _ = try await api("/calendar/v3/calendars/" + Self.q(id), method: "DELETE")
            return true
        } catch Trouble.http(let code, _) where code == 404 || code == 410 {
            return false
        }
    }

    /// そのカレンダーが、まだ Google 側にあるかを確認する。**削除されていた場合は nil を返す。**
    func groupCalendar(_ id: String) async throws -> (id: String, name: String)? {
        do {
            let got = try await json("/calendar/v3/calendars/" + Self.q(id))
            guard let gid = got["id"] as? String else { return nil }
            return (gid, (got["summary"] as? String) ?? "")
        } catch Trouble.http(let code, _) where code == 404 {
            return nil
        }
    }

    private var homeId: String?
    private var dirIds: [String: String] = [:]

    /// Drive 上の amber のフォルダを返す（無ければ作成する）。
    private func home() async throws -> String {
        if let homeId { return homeId }
        let got = try await json("/drive/v3/files?q=" + Self.q("name='\(Self.homeName)' and mimeType='application/vnd.google-apps.folder' and trashed=false and 'root' in parents") + "&fields=files(id,name)")
        if let files = got["files"] as? [[String: Any]], let first = files.first, let id = first["id"] as? String {
            homeId = id
            return id
        }
        let meta: [String: Any] = ["name": Self.homeName, "mimeType": "application/vnd.google-apps.folder",
                                   "parents": ["root"], "appProperties": ["amber": "home"]]
        let made = try await json("/drive/v3/files?fields=id", method: "POST",
                                  body: try JSONSerialization.data(withJSONObject: meta), contentType: "application/json")
        homeId = made["id"] as? String ?? ""
        return homeId ?? ""
    }

    /// `仕事/入れ子` のようなフォルダを返す（無ければ、親から順に作成する）。
    private func dir(_ relDir: String) async throws -> String {
        if relDir.isEmpty { return try await home() }
        if let id = dirIds[relDir] { return id }
        if dirIds.isEmpty {
            let got = try await json("/drive/v3/files?q=" + Self.q("appProperties has { key='amber' and value='dir' } and trashed=false") + "&fields=files(id,appProperties,ownedByMe)&pageSize=1000")
            for f in got["files"] as? [[String: Any]] ?? [] {
                // **ほかの人のフォルダは含めない**（RQ-F-SYN-23・`gui/drive.js` の `dir` と同じ）。共有されたフォルダも
                // 同じ印を持つため、含めると自分のノートを相手のフォルダへアップロードするためである。
                if (f["ownedByMe"] as? Bool) == false { continue }
                if let ap = f["appProperties"] as? [String: Any], let rel = ap["rel"] as? String, let id = f["id"] as? String { dirIds[rel] = id }
            }
            if let id = dirIds[relDir] { return id }
        }
        let up = relDir.contains("/") ? String(relDir[..<relDir.lastIndex(of: "/")!]) : ""
        let parent = try await dir(up)
        let meta: [String: Any] = ["name": relDir.split(separator: "/").last.map(String.init) ?? relDir,
                                   "mimeType": "application/vnd.google-apps.folder", "parents": [parent],
                                   "appProperties": ["amber": "dir", "rel": relDir]]
        let made = try await json("/drive/v3/files?fields=id", method: "POST",
                                  body: try JSONSerialization.data(withJSONObject: meta), contentType: "application/json")
        let id = made["id"] as? String ?? ""
        dirIds[relDir] = id
        return id
    }

    /// ほかの人から受け取った共有フォルダ（RQ-F-SYN-23）。`files` の `rel` は、共有フォルダからの相対パスである。
    struct Inbox { let id: String; let name: String; let rel: String; let by: String; var files: [Remote] }

    /// Drive 上にあるノートと画像の一覧を、自分の保存ディレクトリのものと、受け取った共有フォルダのものに分けて返す。
    ///
    /// 分け方は `gui/drive.js` の `snapshot` と同じで、ノートが入っている Drive のフォルダの所有者で決める。
    /// - ほかの人のフォルダに入っているノートは `inbox` に入れる。自分がそのフォルダに書いたノートも同じである
    /// - 自分のフォルダに入っているノートは `mine` に入れる。共有した相手が書いたノートも同じである
    /// - どちらのフォルダにも入っていない、ほかの人のノートは対象にしない（依頼 521）
    func snapshot() async throws -> (mine: [Remote], inbox: Inbox?) {
        var dirs: [[String: Any]] = []
        var pageToken = ""
        repeat {
            let got = try await json("/drive/v3/files?q=" + Self.q("appProperties has { key='amber' and value='dir' } and trashed=false")
                + "&fields=nextPageToken,files(id,name,appProperties,ownedByMe,owners(displayName))&pageSize=1000"
                + (pageToken.isEmpty ? "" : "&pageToken=" + Self.q(pageToken)))
            dirs += got["files"] as? [[String: Any]] ?? []
            pageToken = got["nextPageToken"] as? String ?? ""
        } while !pageToken.isEmpty
        let isTheirs = { (f: [String: Any]) in (f["ownedByMe"] as? Bool) == false }
        let theirs = Set(dirs.filter(isTheirs).compactMap { $0["id"] as? String })
        var ours = Set(dirs.filter { !isTheirs($0) }.compactMap { $0["id"] as? String })
        if let homeId { ours.insert(homeId) }
        // 受け取る共有フォルダは 1 つだけにする。2 つ目の共有フォルダは扱わないと利用者が決めたためである。
        let share = dirs.filter { isTheirs($0) && (($0["appProperties"] as? [String: Any])?["share"] as? String) == "1" }
            .sorted { ($0["id"] as? String ?? "") < ($1["id"] as? String ?? "") }.first
        var inbox: Inbox?
        if let share, let sid = share["id"] as? String {
            let ap = share["appProperties"] as? [String: Any] ?? [:]
            let rel = ap["rel"] as? String ?? (share["name"] as? String ?? "")
            let owner = (share["owners"] as? [[String: Any]])?.first?["displayName"] as? String ?? ""
            inbox = Inbox(id: sid, name: share["name"] as? String ?? (rel.split(separator: "/").last.map(String.init) ?? rel),
                          rel: rel, by: owner, files: [])
        }
        var mine: [Remote] = []
        pageToken = ""
        repeat {
            let got = try await json("/drive/v3/files?q=" + Self.q("appProperties has { key='amber' and value='note' } and trashed=false")
                + "&fields=nextPageToken,files(id,name,md5Checksum,appProperties,ownedByMe,parents)&pageSize=1000"
                + (pageToken.isEmpty ? "" : "&pageToken=" + Self.q(pageToken)))
            for f in got["files"] as? [[String: Any]] ?? [] {
                let ap = f["appProperties"] as? [String: Any] ?? [:]
                guard let rel = ap["rel"] as? String, let id = f["id"] as? String else { continue }
                let row = Remote(rel: rel, id: id, tag: ap["print"] as? String ?? (f["md5Checksum"] as? String ?? ""),
                                 by: ap["by"] as? String ?? "")
                let parents = f["parents"] as? [String] ?? []
                if parents.contains(where: theirs.contains) {
                    guard let box = inbox, rel.hasPrefix(box.rel + "/") else { continue }
                    inbox?.files.append(Remote(rel: String(rel.dropFirst(box.rel.count + 1)), id: id, tag: row.tag, by: row.by))
                    continue
                }
                // 自分が所有するファイルか、自分のフォルダに相手が置いたファイルだけを対象にする（依頼 521）。
                // `ownedByMe` が無い応答は、所有するファイルとして扱う（デスクトップ版の `=== false` と同じ判定）。
                if (f["ownedByMe"] as? Bool) == false, !parents.contains(where: ours.contains) { continue }
                mine.append(row)
            }
            pageToken = got["nextPageToken"] as? String ?? ""
        } while !pageToken.isEmpty
        return (mine, inbox)
    }

    /// 自分の保存ディレクトリのノートと画像の一覧を返す（`snapshot` の `mine`）。
    func list() async throws -> [Remote] {
        try await snapshot().mine
    }

    /// 共有フォルダに人を招待する（RQ-F-SYN-23）。常に「編集できる」権限で招待する（利用者の決定）。
    /// フォルダに `share: "1"` の印を付ける。招待された人の amber は、この印で共有フォルダを見つける。
    func invite(rel: String, email: String) async throws {
        let mail = email.trimmingCharacters(in: .whitespaces)
        guard mail.range(of: "^[^@\\s]+@[^@\\s]+$", options: .regularExpression) != nil else {
            throw NSError(domain: "amber", code: 1, userInfo: [NSLocalizedDescriptionKey: "メールアドレスの形ではありません"])
        }
        let id = try await dir(rel)
        _ = try await json("/drive/v3/files/" + Self.q(id) + "?fields=id", method: "PATCH",
                           body: try JSONSerialization.data(withJSONObject: ["appProperties": ["share": "1"]]), contentType: "application/json")
        _ = try await json("/drive/v3/files/" + Self.q(id) + "/permissions?sendNotificationEmail=true&fields=id", method: "POST",
                           body: try JSONSerialization.data(withJSONObject: ["type": "user", "role": "writer", "emailAddress": mail]),
                           contentType: "application/json")
    }

    private static func mimeOf(_ name: String) -> String {
        let e = (name.split(separator: ".").last.map(String.init) ?? "").lowercased()
        return ["png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp",
                "heic": "image/heic", "bmp": "image/bmp", "svg": "image/svg+xml"][e] ?? "application/octet-stream"
    }

    /// 1 件のファイルをアップロードする（`id` があれば上書きする）。対象は文字列か画像で、戻り値は新しい id である。
    /// `into` がある場合は、そのフォルダへアップロードする（受け取った共有フォルダ・RQ-F-SYN-23）。
    func upload(rel: String, text: String? = nil, bytes: Data? = nil, print: String, id: String?, into: String? = nil) async throws -> String {
        let relDir = rel.contains("/") ? String(rel[..<rel.lastIndex(of: "/")!]) : ""
        let parent: String?
        if id != nil { parent = nil } else if let into { parent = into } else { parent = try await dir(relDir) }
        let mime = bytes != nil ? Self.mimeOf(rel) : "text/markdown"
        var meta: [String: Any] = ["name": rel.split(separator: "/").last.map(String.init) ?? rel, "mimeType": mime,
                                   "appProperties": ["amber": "note", "rel": rel, "print": print, "by": by]]
        if let parent { meta["parents"] = [parent] }
        let boundary = "amber" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        var body = Data()
        body.append(Data(("--" + boundary + "\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n").utf8))
        body.append(try JSONSerialization.data(withJSONObject: meta))
        body.append(Data(("\r\n--" + boundary + "\r\ncontent-type: " + mime + (bytes == nil ? "; charset=UTF-8" : "") + "\r\n\r\n").utf8))
        body.append(bytes ?? Data((text ?? "").utf8))
        body.append(Data(("\r\n--" + boundary + "--").utf8))
        let path = "/upload/drive/v3/files" + (id.map { "/" + Self.q($0) } ?? "") + "?uploadType=multipart&fields=id,md5Checksum"
        let got = try await json(path, method: id == nil ? "POST" : "PATCH", body: body,
                                 contentType: "multipart/related; boundary=" + boundary)
        return got["id"] as? String ?? (id ?? "")
    }

    /// 1 件のファイルをダウンロードする（文字列として）。
    func download(_ id: String) async throws -> String {
        let (data, _) = try await api("/drive/v3/files/" + Self.q(id) + "?alt=media")
        return String(data: data, encoding: .utf8) ?? ""
    }
    /// 1 件のファイルをダウンロードする（画像・バイト列のまま）。
    func downloadBytes(_ id: String) async throws -> Data {
        let (data, _) = try await api("/drive/v3/files/" + Self.q(id) + "?alt=media")
        return data
    }
    /// Drive 上のファイルを削除する（Drive のゴミ箱へ移す）。
    func trash(_ id: String) async throws {
        _ = try await json("/drive/v3/files/" + Self.q(id), method: "PATCH",
                           body: try JSONSerialization.data(withJSONObject: ["trashed": true]), contentType: "application/json")
    }
    /// Drive 上のファイルの名前（と親のフォルダ）を変更する。ID は変わらない。
    /// `into` がある場合は、フォルダを変えない（受け取った共有フォルダの中での改名・RQ-F-SYN-23）。
    func rename(_ id: String, rel: String, into: String? = nil) async throws {
        let name = rel.split(separator: "/").last.map(String.init) ?? rel
        let relDir = rel.contains("/") ? String(rel[..<rel.lastIndex(of: "/")!]) : ""
        let now = try await json("/drive/v3/files/" + Self.q(id) + "?fields=parents")
        let want: String
        if let into { want = into } else { want = try await dir(relDir) }
        let had = now["parents"] as? [String] ?? []
        var query = ""
        if !want.isEmpty, !had.contains(want) {
            query = "&addParents=" + Self.q(want) + (had.isEmpty ? "" : "&removeParents=" + Self.q(had.joined(separator: ",")))
        }
        let meta: [String: Any] = ["name": name, "appProperties": ["rel": rel]]
        _ = try await json("/drive/v3/files/" + Self.q(id) + "?fields=id" + query, method: "PATCH",
                           body: try JSONSerialization.data(withJSONObject: meta), contentType: "application/json")
    }
}

/// サインインのブラウザの画面を、現在のウィンドウの上に表示するための処理。
private final class Presenter: NSObject, ASWebAuthenticationPresentationContextProviding {
    static let shared = Presenter()
    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.flatMap { $0.windows }.first { $0.isKeyWindow } ?? ASPresentationAnchor()
    }
}

/// キーチェーンの読み書き。キーは暗号化して保存し、設定ファイルには書かない。
enum Keychain {
    private static func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "amber", kSecAttrAccount as String: key]
    }
    static func get(_ key: String) -> Data? {
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: AnyObject?
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    static func set(_ key: String, _ data: Data) {
        SecItemDelete(query(key) as CFDictionary)
        var q = query(key)
        q[kSecValueData as String] = data
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(q as CFDictionary, nil)
    }
    static func delete(_ key: String) { SecItemDelete(query(key) as CFDictionary) }
}
