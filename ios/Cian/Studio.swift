import SwiftUI
import JavaScriptCore

/// 図のソースの読み込みと書き出しを行う。図の編集画面で、図を表示しながら編集するために使う。
///
/// **デスクトップ版と同じ解析の処理を使う。** 8 種類の図の処理を Swift で別に書くと、結果が
/// 2 通りになり、特に確認しにくい箇所（マインドマップの深さや予定表の日付）で結果が異なるためである。
/// `gui/renderer.js` の読み書きの処理を切り出して、`JavaScriptCore` で実行する。
/// `scripts/diagram-test.js` が同じ切り出し方で、読み込んで書き出すと元に戻ることを確認しているため、
/// iPhone 版が使うのは**試験に合格した処理そのもの**である。
///
/// WebView ではなく `JSContext` を使う。この処理は単純な関数であり、画面も
/// DOM も不要なためである。図の描画は、これまでどおり `Drawing` が行う。
enum Mmd {
    /// 図のソースを表に変換する。解釈できなければ `nil` を返す（その場合は、ソースを直接編集する画面になる）。
    static func parse(_ src: String) -> [String: Any]? {
        guard let ctx = shared else { return nil }
        let out = ctx.objectForKeyedSubscript("mmdParse")?.call(withArguments: [src])
        guard let v = out, !v.isNull, !v.isUndefined else { return nil }
        return v.toDictionary() as? [String: Any]
    }

    /// 表を図のソースに変換する。
    static func build(_ model: [String: Any]) -> String? {
        guard let ctx = shared else { return nil }
        let out = ctx.objectForKeyedSubscript("mmdBuild")?.call(withArguments: [model])
        return out?.toString()
    }

    /// 図の種類ごとの表の形（`DIAGRAM_FORM`）。デスクトップ版と同じ欄・同じ名前である。
    static func shape(_ kind: String) -> [String: Any]? {
        guard let ctx = shared else { return nil }
        return ctx.objectForKeyedSubscript("amberForm")?
            .objectForKeyedSubscript(kind)?.toDictionary() as? [String: Any]
    }

    private static let shared: JSContext? = {
        guard let at = Bundle.main.url(forResource: "diagram", withExtension: "js"),
              let src = try? String(contentsOf: at, encoding: .utf8),
              let ctx = JSContext()
        else { return nil }
        // 切り出した処理は `say()` を呼ばない（呼び出すのは図の編集画面の側）。ただし、
        // 将来追加された場合に、通知なく例外で止まらないよう、例外の処理だけを設定しておく。
        ctx.exceptionHandler = { _, e in print("[図] \(e?.toString() ?? "?")") }
        ctx.evaluateScript(src)
        // **`const` で宣言した値は、グローバルオブジェクトのプロパティにならない。** `function` の宣言は
        // グローバルオブジェクトに追加されるため `mmdParse` は参照できるが、`const DIAGRAM_FORM` は
        // グローバルのレキシカル環境にあり、`objectForKeyedSubscript` から参照できない。
        // そのままでは表の形が空になり、「種類は選べるのに名前を入力する欄が無い」画面になる。
        // あとから実行する 1 行のスクリプトからは参照できるため、そこでグローバルオブジェクトに代入する。
        ctx.evaluateScript("globalThis.amberForm = DIAGRAM_FORM;")
        return ctx
    }()
}

/// iPhone 版の、図の編集画面である。
///
/// デスクトップ版は左に表・右に図の 2 列だが、402pt の幅には入らない。このため、**上に図、
/// 下に表**を表示する。表を編集すると上の図が描き直されるため、「図を見ながら編集する」ことは変わらない。
struct Studio: View {
    let source: String
    let onDone: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var model: [String: Any]?
    @State private var rows: [[String: Any]] = []
    @State private var edges: [[String: Any]] = []
    @State private var title = ""
    @State private var dir = "LR"
    @State private var raw = ""
    @State private var byText = false
    @State private var live = ""

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                // **図を上に置く。** 編集の結果が見えない位置に図を置くと、
                // 「図を見ながら編集する」ことができなくなるためである。
                Drawing(source: live.isEmpty ? source : live)
                    .padding(.horizontal, 12)
                    .padding(.top, 6)
                Divider().padding(.top, 8)
                form
            }
            .navigationTitle(byText || model == nil ? "コードで直す" : "図で直す")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("やめる") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("この形にする") { onDone(text()); dismiss() }.bold()
                }
                if model != nil {
                    ToolbarItem(placement: .bottomBar) {
                        Button(byText ? "図で直す" : "コードで直す") { swap() }
                    }
                }
            }
        }
        .onAppear(perform: load)
    }

    @ViewBuilder
    private var form: some View {
        if byText || model == nil {
            VStack(alignment: .leading, spacing: 8) {
                if model == nil {
                    Text("この図は表にできない形（手で書いたか、ambər の知らない書き方）です。上の図を見ながら、ここで直してください。")
                        .font(.footnote).foregroundStyle(.secondary)
                        .padding(.horizontal, 16).padding(.top, 10)
                }
                TextEditor(text: $raw)
                    .font(.callout.monospaced())
                    .onChange(of: raw) { _, _ in live = raw }
            }
        } else {
            List {
                if let t = shape()?["title"] as? String {
                    Section(t) {
                        TextField(t, text: $title).onChange(of: title) { _, _ in redraw() }
                    }
                }
                if kind == "flow" {
                    Section("向き") {
                        Picker("向き", selection: $dir) {
                            Text("左から右").tag("LR")
                            Text("上から下").tag("TD")
                            Text("右から左").tag("RL")
                            Text("下から上").tag("BT")
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: dir) { _, _ in redraw() }
                    }
                }
                Section(kind == "flow" ? "図形" : "中身") {
                    ForEach(rows.indices, id: \.self) { n in row(n) }
                        .onDelete { at in rows.remove(atOffsets: at); settle(); redraw() }
                        .onMove { from, to in rows.move(fromOffsets: from, toOffset: to); settle(); redraw() }
                    Button {
                        rows.append(blank())
                        redraw()
                    } label: {
                        Label(shape()?["add"] as? String ?? "追加", systemImage: "plus.circle")
                    }
                }
                if kind == "flow" {
                    Section("線") {
                        ForEach(edges.indices, id: \.self) { n in edge(n) }
                            .onDelete { at in edges.remove(atOffsets: at); redraw() }
                        Button {
                            guard rows.count >= 2 else { return }
                            edges.append(["from": rows[0]["id"] ?? "A",
                                          "to": rows[1]["id"] ?? "B", "b": ""])
                            redraw()
                        } label: { Label("線を追加", systemImage: "plus.circle") }
                    }
                }
                if deep {
                    Section {
                        Text("「→」で一段深く、「←」で一段浅く。枝の下に枝を、そのまた下にも書けます。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .environment(\.editMode, .constant(.active))
        }
    }

    // MARK: 表の 1 行

    @ViewBuilder
    private func row(_ n: Int) -> some View {
        let cols = (shape()?["cols"] as? [[String: Any]]) ?? []
        HStack(spacing: 8) {
            if deep {
                // 深さはインデントで表す。「2」のように数字で書くよりも、
                // インデントした形のほうが、枝の構造として読み取りやすいためである。
                let at = (rows[n]["at"] as? Int) ?? 0
                if at > 0 {
                    Text(String(repeating: "  ", count: at) + "└")
                        .font(.caption2).foregroundStyle(.tertiary)
                }
            }
            ForEach(cols.indices, id: \.self) { c in cell(n, cols[c]) }
            if kind == "flow" {
                Picker("", selection: shapeOf(n)) {
                    Text("四角").tag("box"); Text("丸み").tag("round"); Text("ひし形").tag("diamond")
                }
                .labelsHidden().pickerStyle(.menu)
                // **図の四角形の色を、iPhone 版でも変更できるようにする。**
                // デスクトップ版は右クリックのメニューと図の編集画面の両方から色を変更できる。
                // 片方の端末でしか変更できないと、利用者は iPhone 版では色を変更できないことに
                // 気づけず、色の機能が無いように見えるためである。
                Menu {
                    Button("色なし") { paint(n, nil) }
                    ForEach(Colouring.palette, id: \.0) { hex, name in
                        Button { paint(n, hex) } label: {
                            // **`systemImage:` を使うと、11 個とも同じ色になる。**
                            // メニューはアイコンをアクセント色で塗るためである（`Colouring.dot` のコメントを参照）。
                            Label { Text(name) } icon: { Image(uiImage: Colouring.dot(hex)) }
                        }
                    }
                } label: {
                    Image(systemName: (rows[n]["color"] as? String) == nil
                          ? "paintpalette" : "paintpalette.fill")
                        .foregroundStyle(colorOf(n).map { AnyShapeStyle($0) } ?? AnyShapeStyle(.tint))
                }
                .accessibilityLabel("図形の色")
            }
            if deep {
                Button { shift(n, -1) } label: { Image(systemName: "arrow.left") }
                    .buttonStyle(.borderless).disabled(((rows[n]["at"] as? Int) ?? 0) == 0)
                Button { shift(n, 1) } label: { Image(systemName: "arrow.right") }
                    .buttonStyle(.borderless).disabled(((rows[n]["at"] as? Int) ?? 0) >= roof(n))
            }
        }
    }

    @ViewBuilder
    private func cell(_ n: Int, _ col: [String: Any]) -> some View {
        let k = col["k"] as? String ?? "a"
        if col["check"] as? Bool == true {
            Toggle("点線", isOn: Binding(
                get: { (rows[n][k] as? Bool) ?? false },
                set: { rows[n][k] = $0; redraw() }))
                .labelsHidden()
        } else if col["slide"] as? Bool == true {
            let v = Binding<Double>(
                get: { Double(String(describing: rows[n][k] ?? "0.5")) ?? 0.5 },
                set: { rows[n][k] = String(format: "%.2f", $0); redraw() })
            VStack(spacing: 1) {
                Text(col["label"] as? String ?? "").font(.caption2).foregroundStyle(.secondary)
                Slider(value: v, in: 0...1, step: 0.05)
            }
        } else {
            TextField(col["ph"] as? String ?? (col["label"] as? String ?? ""), text: Binding(
                get: { String(describing: rows[n][k] ?? "") },
                set: { rows[n][k] = $0; redraw() }))
                .textInputAutocapitalization(.never)
        }
    }

    /// 線の行は**2 段**にする。402pt の幅に「ここから・言葉・ここへ」を横に 3 つ
    /// 並べると、四角形の名前が 2 文字ずつで折り返され、読めなくなるためである。
    @ViewBuilder
    private func edge(_ n: Int) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                Picker("", selection: pick(n, "from")) { nodes }
                    .labelsHidden().pickerStyle(.menu)
                Image(systemName: "arrow.right").font(.caption).foregroundStyle(.secondary)
                Picker("", selection: pick(n, "to")) { nodes }
                    .labelsHidden().pickerStyle(.menu)
                Spacer(minLength: 0)
            }
            TextField("線の言葉（なくてもいい）", text: Binding(
                get: { String(describing: edges[n]["b"] ?? "") },
                set: { edges[n]["b"] = $0; redraw() }))
                .font(.callout).textInputAutocapitalization(.never)
        }
    }

    /// 線の行き先は、四角形の名前の一覧から選択する。`A`、`B` のような識別子を利用者に
    /// 入力させないためである（入力させると、削除した四角形を指したままの線が残る）。
    private var nodes: some View {
        ForEach(rows.indices, id: \.self) { i in
            let id = String(describing: rows[i]["id"] ?? "")
            Text(String(describing: rows[i]["a"] ?? "").isEmpty
                 ? id : String(describing: rows[i]["a"] ?? "")).tag(id)
        }
    }

    // MARK: 表の内容の変更

    private var kind: String { (model?["kind"] as? String) ?? "" }
    private var deep: Bool { shape()?["deep"] as? Bool == true }
    private func shape() -> [String: Any]? { Mmd.shape(kind) }

    private func pick(_ n: Int, _ k: String) -> Binding<String> {
        Binding(get: { String(describing: edges[n][k] ?? "") },
                set: { edges[n][k] = $0; redraw() })
    }
    /// 四角形の色を設定する。`nil` の場合は色を外す。**色を外す際は、キーごと削除する。**
    /// 空の文字列を入れると、図のソースに書き戻す際に、色の無い `style` の行が出力されるためである。
    private func paint(_ n: Int, _ hex: String?) {
        if let hex { rows[n]["color"] = hex } else { rows[n].removeValue(forKey: "color") }
        redraw()
    }

    private func colorOf(_ n: Int) -> Color? {
        (rows[n]["color"] as? String).flatMap { Color(hex: $0) }
    }

    private func shapeOf(_ n: Int) -> Binding<String> {
        Binding(get: { String(describing: rows[n]["shape"] ?? "box") },
                set: { rows[n]["shape"] = $0; redraw() })
    }

    private func blank() -> [String: Any] {
        var out: [String: Any] = [:]
        for c in (shape()?["cols"] as? [[String: Any]]) ?? [] {
            out[c["k"] as? String ?? "a"] = (c["check"] as? Bool == true) ? false : ""
        }
        if kind == "flow" {
            out["id"] = freshId()
            out["shape"] = "box"
            if let prev = rows.last?["id"] {
                edges.append(["from": prev, "to": out["id"] ?? "", "b": ""])
            }
        }
        // 追加した枝は、直前の枝と同じ深さにする。1 段目に戻すと、枝の下に
        // 続きを入力している途中で、毎回中央の枝まで戻されるためである。
        if deep { out["at"] = (rows.last?["at"] as? Int) ?? 0 }
        return out
    }

    private func freshId() -> String {
        let used = Set(rows.compactMap { $0["id"] as? String })
        for c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ" where !used.contains(String(c)) {
            return String(c)
        }
        var n = 1
        while used.contains("N\(n)") { n += 1 }
        return "N\(n)"
    }

    /// **親の無い 3 段目の枝を作らせない。** 1 段目の次にいきなり 3 段目を置くと、
    /// mermaid はその枝を表示しない。その結果、「追加したのに図に表示されない」という
    /// 原因の分かりにくい不具合になるためである。
    private func roof(_ n: Int) -> Int { n == 0 ? 0 : ((rows[n - 1]["at"] as? Int) ?? 0) + 1 }

    private func shift(_ n: Int, _ by: Int) {
        let now = (rows[n]["at"] as? Int) ?? 0
        rows[n]["at"] = min(max(now + by, 0), roof(n))
        settle()
        redraw()
    }

    private func settle() {
        var top = 0
        for i in rows.indices {
            rows[i]["at"] = min(max((rows[i]["at"] as? Int) ?? 0, 0), top)
            top = ((rows[i]["at"] as? Int) ?? 0) + 1
        }
    }

    private func load() {
        let body = fence(source)
        raw = body
        live = body
        guard let m = Mmd.parse(body) else { model = nil; byText = true; return }
        model = m
        rows = (m["rows"] as? [[String: Any]]) ?? []
        edges = (m["edges"] as? [[String: Any]]) ?? []
        title = (m["title"] as? String) ?? ""
        dir = (m["dir"] as? String) ?? "LR"
    }

    private func swap() {
        if byText {
            guard let m = Mmd.parse(raw) else { return }
            model = m
            rows = (m["rows"] as? [[String: Any]]) ?? []
            edges = (m["edges"] as? [[String: Any]]) ?? []
            title = (m["title"] as? String) ?? ""
            dir = (m["dir"] as? String) ?? "LR"
            byText = false
        } else {
            raw = text()
            byText = true
        }
        live = byText ? raw : text()
    }

    private func redraw() { live = text() }

    /// 現在の表（またはソース）から、図のソースを作成する。
    private func text() -> String {
        if byText || model == nil { return raw }
        var m = model ?? [:]
        m["rows"] = rows
        m["edges"] = edges
        m["title"] = title
        m["dir"] = dir
        return Mmd.build(m) ?? raw
    }

    /// ` ```mermaid ` の中身を取り出す。
    private func fence(_ md: String) -> String {
        let t = md.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix("```") else { return t }
        var lines = t.components(separatedBy: "\n")
        lines.removeFirst()
        if lines.last?.trimmingCharacters(in: .whitespaces).hasPrefix("```") == true {
            lines.removeLast()
        }
        return lines.joined(separator: "\n")
    }
}
