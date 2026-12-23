import Foundation
import UIKit
import WebKit

/// Web のページを取得し、1件のノートとして取り込む（依頼 421）。
/// 画面に表示しない `WKWebView` で、デスクトップ版と同じ `paper.js` を使って Markdown に変換する。
@MainActor
final class Clipping: NSObject {
    /// 入力された文字列を、取得できる URL に変換する。`https://` の補完は、core の `weburl` が行う。
    /// 端末の中のファイルを読み出せないように、`http` と `https` だけを許可する（デスクトップ版と同じ）。
    static func reach(_ text: String) -> URL? {
        guard let t = (try? Cian.call("weburl", ["url": text]))?["url"] as? String,
              !t.isEmpty else { return nil }
        guard let u = URL(string: t), let s = u.scheme?.lowercased(),
              s == "http" || s == "https", u.host != nil else { return nil }
        return u
    }

    enum Trouble: LocalizedError {
        case road, reply(String), notPage(String), tooBig, empty, js(String)
        var errorDescription: String? {
            switch self {
            case .road: return "URL の形になっていません"
            case .reply(let why): return why
            case .notPage(let kind): return "ページではありません（\(kind)）"
            case .tooBig: return "大きすぎます（8MB まで）"
            case .empty: return "本文が見つかりませんでした"
            case .js(let why): return "本文を読み取れませんでした（\(why)）"
            }
        }
    }

    /// ページを取得し、ノートに入れる Markdown に変換する。タイトルも返す。
    func clip(_ url: URL) async throws -> (title: String, body: String) {
        let (data, answer) = try await fetch(url)
        let kind = (answer as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? ""
        if !kind.isEmpty, !(kind.contains("html") || kind.contains("xml")) {
            throw Trouble.notPage(kind)
        }
        if data.count > 8 * 1024 * 1024 { throw Trouble.tooBig }
        let here = answer.url ?? url
        let got = try await turn(Self.text(data, said: kind), at: here)
        if got.md.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            throw Trouble.empty
        }

        // 取り込み元の URL は、本文の最後に文字として書く（依頼 423・デスクトップ版と同じ）。
        // amber だけが使う項目を増やさないため、front matter に `source:` は書かない。
        let day = DateFormatter()
        day.dateFormat = "yyyy-MM-dd"
        let from = Self.host(here) + here.path
        let body = got.md + "\n\n---\n\n出典: [\(from)](\(here.absoluteString))"
            + "（\(day.string(from: Date())) に取り込み）\n"
        return (got.title, body)
    }

    /// 取り込み元の行に表示するホスト名を返す。標準の 80 と 443 以外のポート番号を付ける。
    /// `URL.host` はポート番号を含まないため、デスクトップ版で使う JS の `URL.host` と同じ形に揃える。
    private static func host(_ url: URL) -> String {
        let name = url.host ?? ""
        guard let port = url.port else { return name }
        let plain = url.scheme?.lowercased() == "https" ? 443 : 80
        return port == plain ? name : "\(name):\(port)"
    }

    private func fetch(_ url: URL) async throws -> (Data, URLResponse) {
        var ask = URLRequest(url: url, timeoutInterval: 15)
        // User-Agent の無い要求を拒否するサーバーがあるため、User-Agent を送る。
        ask.setValue("amber (+markdown clipper)", forHTTPHeaderField: "User-Agent")
        ask.setValue("text/html,application/xhtml+xml", forHTTPHeaderField: "Accept")
        do {
            let (data, answer) = try await URLSession.shared.data(for: ask)
            if let http = answer as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                throw Trouble.reply("\(http.statusCode) \(HTTPURLResponse.localizedString(forStatusCode: http.statusCode))")
            }
            return (data, answer)
        } catch let e as Trouble {
            throw e
        } catch {
            throw Trouble.reply(error.localizedDescription)
        }
    }

    /// ページが指定している文字コードを先に調べ、文字列に変換する（デスクトップ版と同じ）。
    /// Shift_JIS などのページを UTF-8 で読むと、文字を正しく表示できないためである。
    private static func text(_ data: Data, said kind: String) -> String {
        let names = [name(in: kind), name(in: String(decoding: data.prefix(4096), as: UTF8.self))]
        for n in names.compactMap({ $0 }) {
            let cf = CFStringConvertIANACharSetNameToEncoding(n as CFString)
            if cf != kCFStringEncodingInvalidId {
                let enc = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(cf))
                if let s = String(data: data, encoding: enc) { return s }
            }
        }
        return String(decoding: data, as: UTF8.self)
    }

    private static func name(in text: String) -> String? {
        guard let r = text.range(of: "charset=", options: .caseInsensitive) else { return nil }
        let tail = text[r.upperBound...].prefix(40)
        let got = tail.drop { $0 == "\"" || $0 == "'" }
            .prefix { $0.isLetter || $0.isNumber || $0 == "-" || $0 == "_" }
        return got.isEmpty ? nil : String(got)
    }

    // MARK: Markdown への変換

    private var web: WKWebView?

    /// HTML を、`paper.js` の処理でタイトルと本文に変換する（デスクトップ版の `cmdClip` と同じ順）。
    /// HTML は引数で渡す。JS のコードに埋め込むと、本文の文字によってコードが壊れるためである。
    private func turn(_ html: String, at url: URL) async throws
        -> (title: String, md: String) {
        let web = try ready()
        let js = """
        return { title: clipTitle(html), md: webToMd(bestPart(html), base) };
        """
        do {
            let got = try await web.callAsyncJavaScript(
                js, arguments: ["html": html, "base": url.absoluteString],
                contentWorld: .page)
            guard let out = got as? [String: Any] else { throw Trouble.empty }
            return (out["title"] as? String ?? "", out["md"] as? String ?? "")
        } catch let e as Trouble {
            throw e
        } catch {
            // `WKError` のメッセージでは原因が分からないため、JavaScript の例外の内容を記録する。
            let why = (error as NSError)
                .userInfo["WKJavaScriptExceptionMessage"] as? String
            NSLog("amber clip: %@", why ?? error.localizedDescription)
            throw Trouble.js(why ?? error.localizedDescription)
        }
    }

    /// `paper.js` を読み込んだ `WKWebView` を返す。HTML に埋め込むと `</script` で切れるため、`WKUserScript` で読み込む。
    /// ウィンドウに追加しないと `evaluateJavaScript` の結果が返らない場合があるため、大きさ 0 で追加する。
    private func ready() throws -> WKWebView {
        if let web { return web }
        // `paper.js` はデスクトップ版の `gui/screen/paper.js` をビルドの際にコピーしたもの。
        let slice = Bundle.main.url(forResource: "paper", withExtension: "js")
            .flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
        let setup = WKWebViewConfiguration()
        setup.userContentController.addUserScript(
            WKUserScript(source: slice, injectionTime: .atDocumentEnd,
                         forMainFrameOnly: true))
        let made = WKWebView(frame: .zero, configuration: setup)
        made.isHidden = true
        if let on = UIApplication.shared.connectedScenes
            .compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first {
            on.addSubview(made)
        }
        // baseURL は指定しない。
        // `amber://` を指定すると、ファイルを返す処理が無いため、ページも `paper.js` も読み込まれない。
        made.loadHTMLString("<!doctype html><meta charset=\"utf-8\"><body>",
                            baseURL: nil)
        web = made
        return made
    }

    /// `paper.js` の読み込みが終わるまで待つ。待たずに呼び出すと、`webToMd` がまだ定義されていない。
    func warm() async {
        guard let web = try? ready() else { return }
        for _ in 0..<40 {
            if let ok = try? await web.evaluateJavaScript("typeof webToMd"),
               (ok as? String) == "function" { return }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
    }
}
