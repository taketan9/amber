import SwiftUI

/// タイトルとタグを入力し、ナビゲーションバーの「作成」でノートを作成するシート。
/// 作成した後にタグを付け直さなくてよいように、2つの項目を1つのシートで入力する。
struct Making: View {
    /// ナビゲーションバーの「作成」をタップした際に、タイトルとタグを渡して呼び出す処理。
    let make: (String, [String]) -> Void
    let known: [String]
    /// 現在あるテンプレートの一覧（依頼 417）。
    let stencils: [Note]
    /// テンプレートが選択された際の処理。呼び出し側がノートを作成し、`Making` のシートは閉じる。
    let fromStencil: (Note) -> Void
    /// テンプレートが 1 つも無い場合に、サンプルの 3 件（週報・議事録・買い物リスト）を追加する処理（依頼 506）。
    var seedStencils: (() -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var tags: [String] = []
    @State private var typed = ""
    @FocusState private var naming: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section("タイトル") {
                    TextField("例: 買い物メモ", text: $title)
                        .focused($naming)
                        // キーボードの return では、ノートを作成せずに、タグの入力へ進む。
                        // ノートを作成するのは、ナビゲーションバーの「作成」だけにする。
                        .submitLabel(.next)
                        .onSubmit { naming = false }
                    Text("空のままでもかまいません。そのときは、本文の1行目がタイトルになります")
                        .font(.caption).foregroundStyle(.secondary)
                }
                // テンプレートの一覧。選択した時点で、タイトルとタグを入力せずにノートを作成する。
                // タイトルとタグは、テンプレートに書いてある内容を使うためである。
                Section("テンプレートから") {
                    if stencils.isEmpty {
                        // テンプレートが無い場合は、サンプルを追加するボタンを表示する（依頼 506）。
                        // 欄を非表示にすると、テンプレートの機能があることが利用者に伝わらないためである。
                        if let seedStencils {
                            Button { seedStencils() } label: {
                                Label("サンプルのテンプレートを入れる（週報・議事録・買い物リスト）", systemImage: "doc.on.doc")
                            }
                        }
                        Text("「テンプレート」フォルダの中のノートが、ここに並びます。ノートを長押し →「このノートをテンプレートにする」でも増やせます。")
                            .font(.caption).foregroundStyle(.secondary)
                    } else {
                        ForEach(stencils, id: \.path) { t in
                            Button {
                                fromStencil(t)
                                dismiss()
                            } label: {
                                Label(t.title.isEmpty ? "（タイトルなし）" : t.title,
                                      systemImage: "doc.on.doc")
                            }
                        }
                    }
                }
                Section {
                    if !tags.isEmpty {
                        HStack {
                            ForEach(tags, id: \.self) { t in
                                Button {
                                    tags.removeAll { $0 == t }
                                } label: {
                                    Label("#\(t)", systemImage: "xmark.circle.fill")
                                        .labelStyle(.titleAndIcon)
                                        .font(.caption)
                                }
                                .buttonStyle(.bordered)
                            }
                        }
                    }
                    HStack {
                        TextField("新しいタグ", text: $typed)
                            .autocorrectionDisabled()
                            .onSubmit { add(typed) }
                        Button("作成") { add(typed) }.disabled(clean(typed).isEmpty)
                    }
                    ForEach(known.filter { !tags.contains($0) }, id: \.self) { t in
                        Button("#\(t)") { add(t) }
                    }
                } header: {
                    Text("タグ")
                } footer: {
                    Text("あとからでも付けられます。前に使ったタグは押すだけで付きます")
                }
            }
            .navigationTitle("新しいノート")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("やめる") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("作成") { make(title, tags); dismiss() }.bold()
                }
            }
            .task { naming = true }
        }
    }

    private func clean(_ s: String) -> String {
        s.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "#"))
            .trimmingCharacters(in: .whitespaces)
    }

    private func add(_ s: String) {
        let t = clean(s)
        guard !t.isEmpty, !tags.contains(t) else { typed = ""; return }
        tags.append(t)
        typed = ""
    }
}
