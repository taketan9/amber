import SwiftUI

/// 利用者の名前を入力するシート。フォルダを共有フォルダにするときに表示する。
/// 名前は、変更した人を表示するために変更の履歴に記録し、ノートの本文には書かない。空でも共有できる。
struct Naming: View {
    let folder: String
    @Binding var me: String
    let done: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @FocusState private var typing: Bool

    struct Which: Identifiable {
        let at: String
        var id: String { at }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("名前", text: $name)
                        .focused($typing)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { go() }
                } header: {
                    Text("あなたの名前")
                } footer: {
                    Text("共有したノートに「誰が直したか」を出すために使います。ノートには書きません（.md はただのマークダウンのままです）。空のままでも共有はできます。")
                }
                Section {
                    Text("「\(folder)」を、グループと共有するフォルダにします。")
                        .font(.footnote).foregroundStyle(.secondary)
                    Text("「共有する」をタップしただけでは、まだ誰にも共有されません。続けて、一覧でこのフォルダを長押しし、「グループへ招待」から相手を招待してください。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .navigationTitle("グループと共有する")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("やめる") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) { Button("共有する") { go() }.bold() }
            }
            .task {
                // 名前が未入力の場合は、保存してある名前か、端末の名前を初期値にする。
                if name.isEmpty { name = me.isEmpty ? UIDevice.current.name : me }
                typing = true
            }
        }
    }

    private func go() {
        let n = name.trimmingCharacters(in: .whitespacesAndNewlines)
        me = n
        done(n)
        dismiss()
    }
}
