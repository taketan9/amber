import SwiftUI

/// ノート 1 件のタグを編集するシートである。
///
/// フォルダに既にあるタグを候補として表示し、利用者が選択できるようにする。
/// 利用者に同じタグを入力し直させないためである。入力し直すと、たとえば
/// 「仕事」と「 仕事」（先頭に空白がある）のように、見た目がほぼ同じ別のタグが
/// 作成され、画面には何も警告が表示されない。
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
                    // フォルダに既にあるタグのうち、このノートに
                    // まだ付いていないタグを候補として表示する。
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
    /// 利用者が `#` を入力するのは、タグがどの画面でも `#仕事` の形で表示されるためである。
    /// `#` を付けたまま保存すると、表示が `##仕事` になる。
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
