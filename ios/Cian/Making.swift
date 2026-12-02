import SwiftUI

/// ノートを作成するシートである。利用者がタイトルとタグを入力し、ナビゲーションバーの
/// 「作成」をタップした時点で、ノートが作成される。
///
/// タイトルの入力とタグの入力を、1 つのシートで順に行う。タイトルを入力して
/// キーボードの return をタップした時点でノートを作成すると、タグを付けるために、
/// 利用者が作成したばかりのノートへ戻る必要があるためである。
///
/// アラートではなくシートにする。入力欄を付けたアラートで入力できる項目は 1 つで、
/// ここでは 2 つの項目を入力するためである。
struct Making: View {
    /// ナビゲーションバーの「作成」をタップした際に、タイトルとタグを渡して呼び出す処理。
    let make: (String, [String]) -> Void
    let known: [String]
    /// 現在あるテンプレートの一覧（依頼 417）。
    let stencils: [Note]
    /// テンプレートが選択された際の処理。呼び出し側がノートを作成し、このシートは閉じる。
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
                        // キーボードの return では、ノートを作成せずタグの入力へ進む。
                        // ノートを作成するのは、ナビゲーションバーの「作成」ボタンだけにするため。
                        // （タグの欄の隣の「作成」は、タグを追加するボタンである。）
                        .submitLabel(.next)
                        .onSubmit { naming = false }
                    Text("空のままでもかまいません。そのときは、本文の1行目がタイトルになります")
                        .font(.caption).foregroundStyle(.secondary)
                }
                // **テンプレートは、ノートを作成するシートに置く。** 「新しいノート」を
                // タップした利用者がテンプレートを探すのはこの画面であり、メニューの奥に
                // 置くと見つけられないためである。
                // テンプレートを選択した時点でノートを作成する。選択したあとにタイトルとタグを
                // 尋ねると、テンプレートに書いてある内容を、もう一度入力させることになるため。
                Section("テンプレートから") {
                    if stencils.isEmpty {
                        // **テンプレートが無い場合は、この場でサンプルを追加できるようにする**（依頼 506）。
                        // この欄ごと隠すと、利用者がテンプレートの機能に気づけないため。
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
