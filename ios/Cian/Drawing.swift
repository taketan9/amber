import SwiftUI
import WebKit

/// mermaid の図を描画する。デスクトップ版と同じ mermaid を `WKWebView` の中で実行する。
/// mermaid は 3.4MB あるため、図のあるノートを開くまで読み込まない。
struct Drawing: View {
    let source: String
    @Environment(\.colorScheme) private var scheme
    @State private var tall: CGFloat = 120
    @State private var missing = false

    var body: some View {
        Group {
            if missing || Diagrams.tool == nil {
                // mermaid を使えない場合は、図のソースを表示する。
                // 何も表示しないと、利用者にはノートの内容が失われたように見えるため。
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

/// 描画に使う mermaid とページを、バンドルから Caches へコピーする。
/// `WKWebView` のページは、同じフォルダにあるファイルだけを読み込めるため。
enum Diagrams {
    static let tool: URL? = unpack()

    private static func unpack() -> URL? {
        guard let lib = Bundle.main.url(forResource: "mermaid.min", withExtension: "js") else {
            return nil        // `node gui/vendor.js` を実行せずにビルドした場合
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

    /// 図に使う 11 色。デスクトップ版の `FAMILY`（`gui/screen/mermaid.js`）と一致させる。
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
      // 図の高さを測る前に、2フレーム待つ。
      // SVG を挿入した直後は配置が終わっておらず、高さが 0 で返るため。
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const h = document.getElementById('box').getBoundingClientRect().height;
        window.webkit.messageHandlers.tall.postMessage(Math.ceil(h) + 2);
      }));
    }
    // mermaid が大きさを測るために作成した仮の要素を、`document.body` の直下からだけ削除する。
    // 画面に挿入した SVG にも同じ id が付き、id だけで探すと図そのものが消えるため。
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
        // 図を描画できない場合は、描画できない理由と、図のソースを表示する。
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
        // 背景を透明にして、ノートの背景を表示する。
        // 白い背景のままだと、ダークの外観で、図の部分だけが明るい四角になるため。
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        // ページは自分の高さを返し、スクロールは外側の画面が行う。
        // スクロールする領域の中に別のスクロールがあると、指の操作が内側に取られるためである。
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        // タップの操作は、WKWebView で受け取らず、外側の View に渡す。
        // WKWebView が受け取ると、図の上で長押ししても、図の編集画面が開かないため。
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
            // 最後の式を `true` にして、Promise を返さない。`draw` は async 関数で、Promise を返す。
            // WKWebView は Promise を受け取れず、描画に成功しても、毎回エラーを返すため。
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

        /// 描画できない図の、背景と文字の色（JSON）。
        /// 値に `"#` を含むため、raw 文字列の `#` を2つにする。1つだと、文字列が途中で終わる。
        static func bad(_ dark: Bool) -> String {
            dark ? ##"{"bg":"#3b2f16","fg":"#bcac91"}"## : ##"{"bg":"#f7e2b6","fg":"#6b5a41"}"##
        }

        /// mermaid の設定。デスクトップ版の `mermaidOpts`（`gui/screen/mermaid.js`）と一致させる。
        /// 色は、ライトとダークの2つの外観の値を直接書く。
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
                // 11 色はどれも淡い色のため、上に重ねる文字は常に濃い色にする。
                // デスクトップ版は色の明るさから文字の色を計算し、結果は同じ色になる。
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
                // ソースを解釈できない図のエラー表示を、mermaid に描画させない（依頼 347）。
                // 初期設定では、描き直すたびに mermaid がエラーの図を `document.body` に追加するため。
                "suppressErrorRendering": true,
                "theme": "base",
                "themeVariables": vars.merging(["darkMode": dark ? "true" : "false"]) { a, _ in a },
                "themeCSS": css,
                // 図全体を iPhone の画面の幅（402pt）に収めるため、デスクトップ版より間隔を詰める。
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
