import SwiftUI

/// 新しいフォルダの名前を入力するシート。作成する場所も表示する。
/// 入力欄を付けたアラートは、総ざらいから操作できず、動作を確認できないため使わない。
struct Booking: View {
    /// フォルダを作成する場所。画面の下にその場所を表示するために使う。
    let inside: String
    let make: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @FocusState private var typing: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("名前", text: $name)
                        .focused($typing)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { done() }
                } footer: {
                    Text("\(inside) の中に作ります")
                }
            }
            .navigationTitle("新しいフォルダ")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("やめる") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("作成") { done() }
                        .bold()
                        .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
            .task { typing = true }
        }
    }

    private func done() {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty else { return }
        make(n)
        dismiss()
    }
}
