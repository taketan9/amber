import SwiftUI
import WebKit

/// mermaid の図を描画する。
///
/// **iPhone 版でも、デスクトップ版と同じように図として表示する。** 図のソース（`flowchart LR` と
/// インデントされた行）をそのまま表示すると、同じノートが、どちらの amber で開いたかによって
/// 別の内容に見えるためである。
///
/// 描画は `WKWebView` の中の mermaid が行い、iPhone 用に Swift で描画の処理を書かない。
/// 8 種類の図の描画を別に実装すると、結果が 2 通りになり、特に複雑な箇所
/// （マインドマップの配置、ガントの目盛り）で 2 つの実装の結果が異なるためである。
///
/// **ライブラリは、図のあるノートを開くまで読み込まない。** mermaid は 3.4MB
/// あり、ほとんどのノートには図が無いためである。デスクトップ版があとから読み込むのと
/// 同じ理由である。
struct Drawing: View {
    let source: String
    @Environment(\.colorScheme) private var scheme
    @State private var tall: CGFloat = 120
    @State private var missing = false

    var body: some View {
        Group {
            if missing || Diagrams.tool == nil {
                // **描画できない場合は、図のソースを表示する。** 描画できなかった図も
                // 利用者が書いた内容であり、隠すと、この端末でだけ
                // ノートの内容が失われたように見えるためである。
                ScrollView(.horizontal, showsIndicators: false) {
                    Text(source).font(.callout.monospaced())
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.accentColor.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
            } else {
                Canvas(source: source, dark: scheme == .dark, tall: $tall)
                    .frame(height: tall)
                    .frame(maxWidth: .infinity)
            }
        }
        .onAppear { missing = Diagrams.tool == nil }
    }
}

/// 描画に使うファイルを展開する場所。
///
/// ライブラリとそれを使うページは、バンドルから Caches へ一度だけコピーする。
/// `WKWebView` は `file:` のページを読み込み、その**同じフォルダ**にあるスクリプトを
/// 読み込めるが、文字列から作成したページのためにアプリのバンドルを読むことはしない
/// ためである。表示する図ごとに 3.4MB を HTML へ埋め込むより、コピーするほうが負荷が小さい。
enum Diagrams {
    static let tool: URL? = unpack()

    private static func unpack() -> URL? {
        guard let lib = Bundle.main.url(forResource: "mermaid.min", withExtension: "js") else {
            return nil        // built without `node gui/vendor.js`
        }
        let fm = FileManager.default
        guard let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let dir = caches.appendingPathComponent("draw", isDirectory: true)
        let js = dir.appendingPathComponent("mermaid.min.js")
        let page = dir.appendingPathComponent("draw.html")
        do {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
            // アプリのファイルが展開済みのものより新しければ、コピーし直す。
            // コピーし直さないと、アプリの更新で追加された新しい mermaid が使われないためである。
            if !fm.fileExists(atPath: js.path) || newer(lib, than: js) {
                try? fm.removeItem(at: js)
                try fm.copyItem(at: lib, to: js)
            }
            try Self.html.write(to: page, atomically: true, encoding: .utf8)
        } catch {
            // 失敗した理由をログに出力する。画面は図のソースを表示するだけで、
            // 図を描画できない理由がどこにも残らないためである。
            print("[図] 描画に使うファイルを \(dir.path) にコピーできません: \(error)")
            return nil
        }
        return page
    }

    private static func newer(_ a: URL, than b: URL) -> Bool {
        let at = (try? a.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        let bt = (try? b.resourceValues(forKeys: [.contentModificationDateKey]))?.contentModificationDate
        guard let at, let bt else { return true }
        return at > bt
    }

    /// 図に使う 11 色。**デスクトップ版と同じ 11 色にする**（`gui/screen/mermaid.js` の `FAMILY` を参照）。
    /// 2 つの表の色が異なると、同じ円グラフが iPhone 版では違う色で表示されるためである。
    ///
    static let family = [
        "#F7BD5C", "#8FC8E8", "#A8D9A8", "#C9AEE0", "#F7A99C", "#8ED9CE",
        "#EFDA8A", "#AEBBEE", "#F4B4CE", "#C6DE8E", "#D3D3D9",
    ]
    static let ink = "#3a2408"

    private static let html = """
    <!doctype html><html><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>
      html,body{margin:0;padding:0;background:transparent;
        -webkit-text-size-adjust:100%;overflow-x:auto;overflow-y:hidden}
      #box{display:flex;justify-content:center;padding:1px}
      #box svg{max-width:100%;height:auto}
      #bad{margin:0;padding:9px 11px;border-radius:8px;white-space:pre-wrap;
        font:13px/1.6 -apple-system,sans-serif}
    </style></head><body><div id="box"></div>
    <script src="mermaid.min.js"></script>
    <script>
    window.onerror = (m, src, line) => {
      window.webkit.messageHandlers.trouble.postMessage(m + ' @' + src + ':' + line);
    };
    function tell() {
      // 2 フレーム待つ。1 つ目のフレームで SVG が挿入され、2 つ目のフレームで
      // ブラウザが配置を終えるためである。早すぎると高さが 0 で返り、
      // 図が細い帯の高さで表示される。
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const h = document.getElementById('box').getBoundingClientRect().height;
        window.webkit.messageHandlers.tall.postMessage(Math.ceil(h) + 2);
      }));
    }
    // mermaid が大きさを測るために作成した仮の要素を削除する。**対象は `document.body` の
    // 直下の要素だけとする。** 返される SVG にも同じ id が付くため、id だけで
    // 削除すると、画面に挿入した図そのものが削除されるためである。
    window.sweep = (id) => {
      for (const at of [id, 'd' + id]) {
        const n = document.getElementById(at);
        if (n && n.parentElement === document.body) n.remove();
      }
      for (const x of document.body.querySelectorAll(':scope > [id^="dm"]')) x.remove();
    };
    window.draw = async (src, opts, bad) => {
      const box = document.getElementById('box');
      const id = 'm' + Math.random().toString(36).slice(2);
      try {
        mermaid.initialize(opts);
        const { svg } = await mermaid.render(id, src);
        box.innerHTML = svg;
      } catch (e) {
        // **図を描画できなかった場合は、書かれていた文字列と、描画できなかった理由を表示する。** 何も表示しないと、
        // 利用者には「ノートの内容が失われた」ように見えるためである。
        const p = document.createElement('pre');
        p.id = 'bad';
        p.style.background = bad.bg;
        p.style.color = bad.fg;
        p.textContent = '図にできません: ' + String((e && e.message) || e) + '\\n\\n' + src;
        box.innerHTML = '';
        box.append(p);
      } finally {
        window.sweep(id);
      }
      tell();
    };
    </script></body></html>
    """
}

/// 図を描画する WKWebView。
struct Canvas: UIViewRepresentable {
    let source: String
    let dark: Bool
    @Binding var tall: CGFloat

    func makeCoordinator() -> Hand { Hand(tall: $tall) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(context.coordinator, name: "tall")
        config.userContentController.add(context.coordinator, name: "trouble")
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        // 背景を透明にして、ノートの背景を表示する。図の後ろに白い背景があると、
        // ダークの外観のノートの中で、その部分だけが明るい四角になるためである。
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        // ページは自分の高さを返し、スクロールは外側の画面が行う。
        // スクロールする領域の中に別のスクロールがあると、指の操作が内側に取られるためである。
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        // **タップの操作は WKWebView で受け取らず、外側の View へ通す。** 図はタップしても
        // 何も起きないため、WKWebView が受け取る必要が無い。受け取ると、長押しで図の編集画面を
        // 開く操作が、図の上でだけ動作しなくなるためである。
        web.isUserInteractionEnabled = false
        if let page = Diagrams.tool {
            web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        }
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.want = (source, dark)
        context.coordinator.draw(web)
    }

    final class Hand: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
        @Binding var tall: CGFloat
        var want: (String, Bool)?
        private var drawn: String?
        private weak var web: WKWebView?
        private var ready = false

        init(tall: Binding<CGFloat>) { _tall = tall }

        func webView(_ web: WKWebView, didFail: WKNavigation!, withError e: Error) {
            print("[図] ページを開けません: \(e)")
        }

        func webView(_ web: WKWebView, didFinish: WKNavigation!) {
            ready = true
            self.web = web
            draw(web)
        }

        func draw(_ web: WKWebView) {
            self.web = web
            guard ready, let (src, dark) = want else { return }
            // 同じ図は描き直さない。レイアウトのたびに描き直すと、利用者が
            // スクロールしている最中に、mermaid が図の配置を計算し直すためである。
            let key = src + (dark ? "#dark" : "#light")
            guard key != drawn else { return }
            drawn = key
            let opts = Self.options(dark: dark)
            // **最後の式を `true` にして、Promise を返さない。** `draw` は async のため、最後の式の値は
            // Promise になり、WKWebView は「対応していないタイプ」のエラーを返す。
            // 図は正しく描画されているのに、毎回エラーが 1 件記録されるためである。
            let call = "window.draw(\(json(src)), \(opts), \(Self.bad(dark))); true"
            web.evaluateJavaScript(call) { _, err in
                if let err { print("[図] 描画の処理を呼び出せません: \(err)") }
            }
        }

        func userContentController(
            _ c: WKUserContentController, didReceive message: WKScriptMessage
        ) {
            if message.name == "trouble" {
                print("[図] \(message.body)")
                return
            }
            guard let h = message.body as? NSNumber else { return }
            let want = max(CGFloat(truncating: h), 40)
            if abs(want - tall) > 1 { tall = want }
        }

        /// Swift の値を JavaScript のリテラルにする。
        private func json(_ v: Any) -> String {
            guard let d = try? JSONSerialization.data(withJSONObject: [v], options: []),
                  let s = String(data: d, encoding: .utf8)
            else { return "\"\"" }
            return String(s.dropFirst().dropLast())
        }

        /// 描けなかった図に使う色。
        ///
        /// **raw 文字列の `#` は 2 つにする。** 1 つだと `"#3b2f16"` の中の `"#` で
        /// リテラルが終わり、行の残りがコードとして読まれるためである。
        static func bad(_ dark: Bool) -> String {
            dark ? ##"{"bg":"#3b2f16","fg":"#bcac91"}"## : ##"{"bg":"#f7e2b6","fg":"#6b5a41"}"##
        }

        /// mermaid の設定。**デスクトップ版と同じ設定**（`gui/screen/mermaid.js` の `mermaidOpts`）に、
        /// CSS 変数の代わりに iPhone 版の色を入れたものである。デスクトップ版はテーマの色を
        /// ページから読み取るが、ここではライトとダークの 2 つのテーマの色を直接書いてある。
        /// iPhone 版の図の外観は、ライトとダークの 2 つだけであるためである。
        static func options(dark: Bool) -> String {
            let paper = dark ? "#14110c" : "#fffdf8"
            let rail = dark ? "#1d1913" : "#f3ecdf"
            let list = dark ? "#1a1611" : "#f8f3e8"
            let line = dark ? "#302a20" : "#e4d9c4"
            let ink = dark ? "#f0e7d6" : "#2a2011"
            let ink2 = dark ? "#bcac91" : "#6b5a41"
            let ink3 = dark ? "#8a7d66" : "#9a8a6f"
            let amber = "#f0a52b"
            var vars: [String: String] = [
                "background": paper, "primaryColor": rail, "primaryTextColor": ink,
                "primaryBorderColor": amber, "secondaryColor": list, "tertiaryColor": paper,
                "lineColor": ink3, "textColor": ink, "mainBkg": rail, "nodeBorder": amber,
                "clusterBkg": list, "clusterBorder": line, "edgeLabelBackground": paper,
                "pieStrokeColor": paper, "pieOuterStrokeColor": line, "pieTitleTextColor": ink,
                "pieSectionTextColor": Diagrams.ink, "pieLegendTextColor": ink2,
                "pieOpacity": "1", "fontSize": "14px", "nodeTextColor": ink,
            ]
            for (n, c) in Diagrams.family.enumerated() {
                vars["pie\(n + 1)"] = c
                vars["cScale\(n)"] = c
                vars["cScaleInv\(n)"] = c
                // 11 色はどれも淡い色のため、その上の文字は常に濃い色にする。
                // デスクトップ版は色の明るさから文字の色を計算しており、結果は同じになる。
                vars["cScaleLabel\(n)"] = Diagrams.ink
            }
            let mind = Diagrams.family.enumerated().map { n, c in
                ".mindmap-node.section-\(n) .node-bkg{fill:color-mix(in srgb,\(c) 46%,\(paper));"
                + "stroke:color-mix(in srgb,\(c) 78%,#6b5a41)}"
                + ".mindmap-node.section-\(n) .nodeLabel{color:\(ink);font-weight:600}"
                + ".mindmap-node.section-\(n) line{stroke:color-mix(in srgb,\(c) 78%,#6b5a41);stroke-width:2px}"
                + ".edge.section-edge-\(n){stroke:color-mix(in srgb,\(c) 72%,#6b5a41);stroke-width:2.5px}"
            }.joined()
            let css = ".pieTitleText{font-size:15px;font-weight:700}"
                + ".slice{font-size:13px;font-weight:600}"
                + ".pieCircle{stroke:\(paper);stroke-width:2px}"
                + ".pieOuterCircle{stroke:\(line)}"
                + ".legend text{font-size:13px}"
                + ".timeline text,.timeline tspan{font-size:15px}"
                + ".mindmap-node.section--1 circle.basic{fill:#C97F16;stroke:\(amber);"
                + "stroke-width:3px;filter:drop-shadow(0 2px 5px rgba(0,0,0,.28))}"
                + ".mindmap-node.section--1 .nodeLabel{color:#fff;font-weight:700;font-size:15px}"
                + mind
            let opts: [String: Any] = [
                "startOnLoad": false,
                // **書き方に誤りのある図のエラー表示を、mermaid に描画させない。**
                //
                // 初期設定では、図のソースを解釈できない場合、mermaid が自分で赤いエラーの図を描画して
                // `document.body` に追加する。この図には amber の `catch` が働かない。
                // 入力のたびに描き直すため、1 文字ごとにエラーの図が 1 つ追加され、
                // 追加された図の幅で画面の表示が崩れるためである（依頼 347）。
                "suppressErrorRendering": true,
                "theme": "base",
                "themeVariables": vars.merging(["darkMode": dark ? "true" : "false"]) { a, _ in a },
                "themeCSS": css,
                // **iPhone の画面の幅は 402 ポイントである。** デスクトップ版は図を 52em まで
                // 広げてスクロールさせるが、iPhone 版では図全体を画面の幅に収める必要があるため、
                // 間隔を詰め、図の中の四角形を狭くしてある。
                "flowchart": ["curve": "basis", "padding": 10, "nodeSpacing": 28,
                              "rankSpacing": 32, "htmlLabels": true, "useMaxWidth": true],
                "pie": ["textPosition": 0.62, "useMaxWidth": true],
                "sequence": ["actorMargin": 28, "mirrorActors": false, "useMaxWidth": true],
                "timeline": ["useMaxWidth": true, "width": 140, "height": 60, "padding": 8,
                             "boxMargin": 9, "boxTextMargin": 6, "diagramMarginX": 14,
                             "diagramMarginY": 14, "leftMargin": 46],
                "gantt": ["useWidth": 720, "useMaxWidth": true, "barHeight": 20, "barGap": 6,
                          "topPadding": 42, "leftPadding": 72, "gridLineStartPadding": 26,
                          "fontSize": 11, "sectionFontSize": 11, "numberSectionStyles": 4],
                // ノートの内容は利用者が書いたものであり、信頼できるとは限らない。
                // このため、図のラベルの中の HTML は実行させない。
                "securityLevel": "strict",
                "fontFamily": "-apple-system, \"Hiragino Sans\", sans-serif",
            ]
            guard let d = try? JSONSerialization.data(withJSONObject: opts),
                  let s = String(data: d, encoding: .utf8)
            else { return "{}" }
            return s
        }
    }
}
