import SwiftUI

/// ノート1件のタグを編集するシート。フォルダに既にあるタグを、候補として表示する。
/// 入力し直すと、表記が少し異なる別のタグができるため、候補から選択できるようにする。
struct Tagging: View {
    @Binding var tags: [String]
    let known: [String]
    @Environment(\.dismiss) private var dismiss
    @State private var typed = ""

    var body: some View {
        NavigationStack {
            List {
                Section("このノート") {
                    if tags.isEmpty {
                        Text("まだありません").foregroundStyle(.secondary)
                    }
                    ForEach(tags, id: \.self) { t in
                        HStack {
                            Text("#\(t)")
                            Spacer()
                            Button {
                                tags.removeAll { $0 == t }
                            } label: {
                                Image(systemName: "minus.circle.fill").foregroundStyle(.red)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
                Section("新しいタグを作る") {
                    HStack {
                        TextField("新しいタグ", text: $typed)
                            .autocorrectionDisabled()
                            .onSubmit { add(typed) }
                        Button("作る") { add(typed) }
                            .disabled(clean(typed).isEmpty)
                    }
                    // フォルダに既にあるタグのうち、編集中のノートに付いていないタグを候補として表示する。
                    ForEach(known.filter { !tags.contains($0) }, id: \.self) { t in
                        Button("#\(t)") { add(t) }
                    }
                }
            }
            .navigationTitle("タグ")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("閉じる") { dismiss() } }
            }
        }
    }

    /// 入力された文字から、前後の空白と `#` を取り除いてタグにする。
    /// `#` を付けたまま保存すると、画面に `##仕事` と表示されるため。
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
