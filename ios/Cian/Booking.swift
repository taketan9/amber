import SwiftUI

/// 新しいフォルダの名前を入力するシートである。
///
/// 入力欄を付けたアラートではなく、シートで表示する。理由は 2 つある。
/// 1 つ目は、シートにはフォルダが*どこに*作成されるかを書く余白があり、
/// アラートの 1 行には無いためである。2 つ目は、入力欄を付けたアラートは
/// アプリの動作を確認する試験（総ざらい）から操作できず、試験で確認できない
/// 画面になるためである。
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
