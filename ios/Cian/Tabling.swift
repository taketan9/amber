import SwiftUI

/// 列の数・列の名前・寄せ方を選択して、Markdown の表を作成するシート。
/// 利用者が `|` の数や、寄せ方を決める行（`:---:` など）の書き方を知らなくても、表を作れるようにする。
struct Tabling: View {
    /// 作成した Markdown を、挿入するために呼び出し側へ返す。
    let put: (String) -> Void
    @Environment(\.dismiss) private var dismiss

    @State private var heads: [String] = ["", ""]
    @State private var ways: [Way] = [.left, .left]
    @State private var rows = 2

    enum Way: String, CaseIterable, Identifiable {
        case left, center, right
        var id: String { rawValue }
        var mark: String {
            switch self {
            case .left: return "---"
            case .center: return ":---:"
            case .right: return "---:"
            }
        }
        var icon: String {
            switch self {
            case .left: return "text.alignleft"
            case .center: return "text.aligncenter"
            case .right: return "text.alignright"
            }
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    ForEach(heads.indices, id: \.self) { i in
                        HStack(spacing: 10) {
                            TextField("列 \(i + 1)", text: binding(i))
                                .textInputAutocapitalization(.never)
                            Picker("", selection: $ways[i]) {
                                ForEach(Way.allCases) { w in
                                    Image(systemName: w.icon).tag(w)
                                }
                            }
                            .pickerStyle(.segmented)
                            .frame(width: 132)
                            .labelsHidden()
                        }
                    }
                    // 列の数と行の数は、同じ文言・同じ形のコントロールで増減する。
                    // 同じ操作をする 2 つのコントロールが、別の操作に見えないようにするため。
                    more(add: { heads.append(""); ways.append(.left) },
                         drop: { heads.removeLast(); ways.removeLast() },
                         canAdd: heads.count < 6, canDrop: heads.count > 1)
                } header: {
                    Text("列")
                } footer: {
                    Text("見出しは空のままでも構いません。あとから書けます。")
                }

                Section("行") {
                    LabeledContent("空の行", value: "\(rows)")
                    more(add: { rows += 1 }, drop: { rows -= 1 },
                         canAdd: rows < 20, canDrop: rows > 0)
                }

                Section("できるもの") {
                    // 挿入される内容を利用者が確認できるように、描画した表ではなく Markdown の文字列を表示する。
                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(markdown)
                            .font(.caption.monospaced())
                            .textSelection(.enabled)
                    }
                }
            }
            .navigationTitle("表を作る")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("やめる") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("入れる") {
                        put(markdown)
                        dismiss()
                    }
                    .bold()
                }
            }
        }
    }

    /// 「増やす」と「減らす」のボタン。列と行の両方で同じ形を使う。
    private func more(add: @escaping () -> Void, drop: @escaping () -> Void,
                      canAdd: Bool, canDrop: Bool) -> some View {
        HStack {
            Button { add() } label: { Label("増やす", systemImage: "plus") }
                .disabled(!canAdd)
            Spacer()
            Button { drop() } label: { Label("減らす", systemImage: "minus") }
                .disabled(!canDrop)
        }
        .buttonStyle(.borderless)
    }

    private func binding(_ i: Int) -> Binding<String> {
        Binding(get: { heads.indices.contains(i) ? heads[i] : "" },
                set: { if heads.indices.contains(i) { heads[i] = $0 } })
    }

    /// 入力した内容から、表の Markdown の文字列を作る。
    /// 空のセルだけの行（`|  |  |`）は表として表示されない場合があるため、全角空白を入れる。
    private var markdown: String {
        let cells = heads.map { $0.isEmpty ? "\u{3000}" : $0 }
        var out = "| " + cells.joined(separator: " | ") + " |\n"
        out += "| " + ways.map(\.mark).joined(separator: " | ") + " |\n"
        for _ in 0..<rows {
            out += "| " + Array(repeating: "\u{3000}", count: heads.count).joined(separator: " | ") + " |\n"
        }
        return out
    }
}
