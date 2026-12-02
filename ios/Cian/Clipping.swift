import Foundation
import UIKit
import WebKit

/// **Web のページを 1 件のノートとして取り込む**（依頼 421 の乙・iPhone 版の処理）。
///
/// デスクトップ版と同じ手順を、同じ処理で行う。ページを取得し、不要な部分を取り除き、
/// Markdown に変換し、ノートにする。
/// **Markdown への変換は、デスクトップ版と同じ処理**（`paper.js` の `webClean` / `webToMd`）を使う。
/// 別の変換の処理を書くと、同じページが端末によって別の文字列で保存されるためである。
///
/// このために、画面に表示しない `WKWebView` を 1 つ使う。**`WKWebView` を作成するのは
/// 取り込みの際だけ**であり、常に作成しておくものではない。
@MainActor
final class Clipping: NSObject {
    /// 取得できる URL かを確認する。**`http`/`https` だけを許可する。** `file:` を許可すると、
    /// 入力した URL で端末の中のファイルを読み出せるためである（デスクトップ版と同じ）。
    ///
    /// 「example.com/…」のように `https://` を省いて入力した URL に `https://` を補う処理は、
    /// core の `weburl` が行う（デスクトップ版と同じ操作）。補い方を iPhone 版にも書くと、
    /// 同じ URL でも端末によって取得する先が変わりうるため。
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

        // **取り込み元の URL は、本文の最後に文字として書く**（依頼 423・デスクトップ版と同じ）。
        // front matter に `source:` は追加しない。amber だけが使う項目をノートに書かないためである。
        let day = DateFormatter()
        day.dateFormat = "yyyy-MM-dd"
        let from = Self.host(here) + here.path
        let body = got.md + "\n\n---\n\n出典: [\(from)](\(here.absoluteString))"
            + "（\(day.string(from: Date())) に取り込み）\n"
        return (got.title, body)
    }

    /// 取り込み元の行に表示する**ホスト名**。
    ///
    /// **デスクトップ版と同じ形にする。** JS の `new URL(…).host` はポート番号を付ける
    /// （標準の 80 と 443 の場合だけ省く）が、Swift の `URL.host` は
    /// 常にポート番号を省く。そのまま使うと、同じページを取り込んでも、iPhone 版だけ
    /// ポート番号が表示されないためである。
    private static func host(_ url: URL) -> String {
        let name = url.host ?? ""
        guard let port = url.port else { return name }
        let plain = url.scheme?.lowercased() == "https" ? 443 : 80
        return port == plain ? name : "\(name):\(port)"
    }

    private func fetch(_ url: URL) async throws -> (Data, URLResponse) {
        var ask = URLRequest(url: url, timeoutInterval: 15)
        // **User-Agent を送る。** User-Agent の無い要求を拒否するサーバーがあるため。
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

    /// **ページが指定している文字コードを先に確認する。** 日本語の古いページは
    /// Shift_JIS の場合があり、UTF-8 で読むとすべて文字化けするためである（デスクトップ版と同じ）。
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

    /// HTML を **タイトルと本文**に変換する。**デスクトップ版から切り出した処理を使う。**
    ///
    /// 画面に表示しない `WKWebView` を 1 つ作成して `paper.js` を読み込み、その中の `clipTitle` と
    /// `bestPart` と `webToMd` を、**デスクトップ版の `cmdClip` とまったく同じ順で**呼び出す。
    /// Swift 側で処理を書き直さないため、片方だけを直してデスクトップ版と iPhone 版で
    /// 結果が異なる、ということが起きない。
    ///
    /// **HTML は引数で渡す。** 本文を JS のコードの中に文字列として差し込むと、
    /// 差し込む位置の目印（`HTML`）が本文の `outerHTML` の中にもある場合に、置き換えで
    /// コードが壊れ、取り込みに失敗するためである。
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
            // **JavaScript の中で発生した例外の内容を記録する。** `WKError` のメッセージは
            // 「例外が発生しました」だけで、原因を調べる手がかりが残らないため。
            let why = (error as NSError)
                .userInfo["WKJavaScriptExceptionMessage"] as? String
            NSLog("amber clip: %@", why ?? error.localizedDescription)
            throw Trouble.js(why ?? error.localizedDescription)
        }
    }

    /// 画面に表示しない `WKWebView` を作成し、デスクトップ版から切り出した処理を読み込む。
    ///
    /// 単純に書くと動作しない点が 2 つある。
    ///
    /// 1 つ目。**切り出した処理は `WKUserScript` で読み込む。** HTML の文字列の中に含めると、
    /// ページの内容（`</script` という文字の並び）によって、処理が途中で切れるためである。
    ///
    /// 2 つ目。**`WKWebView` をウィンドウに追加する。** どのウィンドウにも追加されていない
    /// `WKWebView` は、中の処理が止められることがあり、`evaluateJavaScript` から結果が
    /// 返らなくなる。その場合、画面は「取得しています」のまま止まる。
    /// このため、大きさを 0 にして、利用者に見えない状態でウィンドウに追加しておく。
    private func ready() throws -> WKWebView {
        if let web { return web }
        // `paper.js` はデスクトップ版の `gui/renderer.js` から切り出したもの（ビルドの際にコピーしている）。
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
        // **baseURL は指定しない。** `amber://` を指定すると、そのパスのファイルを返す処理が
        // この `WKWebView` には無いため、ページが読み込まれない。ページが読み込まれないと
        // 切り出した処理も読み込まれず、`webClean` が見つからないというエラーになる。
        made.loadHTMLString("<!doctype html><meta charset=\"utf-8\"><body>",
                            baseURL: nil)
        web = made
        return made
    }

    /// 切り出した処理の読み込みが終わるまで待つ。**待たずに呼び出すと、`webToMd` がまだ定義されていない。**
    func warm() async {
        guard let web = try? ready() else { return }
        for _ in 0..<40 {
            if let ok = try? await web.evaluateJavaScript("typeof webToMd"),
               (ok as? String) == "function" { return }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
    }
}
