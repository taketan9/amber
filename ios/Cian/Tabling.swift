import SwiftUI

/// `|` を入力せずに表を作成するシートである。
///
/// **2×2 の空の表を挿入するだけにはしない。** 利用者が表を入力していくと
/// `|` を数え続けることになり、寄せ方を決める行（`:---` `:---:` `---:`）の
/// 書き方は多くの人が覚えていないためである。このため、列の数・列の名前・
/// 寄せ方をこのシートで選択させ、`|` は amber が書く。
///
/// 作成されるのは普通の Markdown の表である。amber 独自の表ではなく、
/// ほかのツールでも読める表を、`|` を数えずに作成できるようにする。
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
                    // 挿入前の表示は、描画した表ではなく、ノートに挿入される文字列のまま表示する。
                    // ノートは文字列であり、挿入される内容は、利用者が画面で確認した内容と
                    // 同じでなければならないため。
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

    /// この表を Markdown の文字列にする。
    ///
    /// 空のセルには全角空白を入れる。何も入れないと、`|  |  |` の行を
    /// 表示の処理が表として扱わないことがあり、表が表示されず
    /// 作成に失敗したように見えるためである。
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
