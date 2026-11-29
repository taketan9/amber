import SwiftUI

/// iPhone 版で、利用者の名前を入力するシートである。
///
/// **この入力欄は設定画面に置かない。** 名前は一度しか入力しないため、
/// 毎日開く画面に置く必要が無い。iPhone 版は、初めてフォルダを共有する
/// 際に一度だけ名前を尋ね、保存する。
///
/// 名前は**変更の履歴に記録する**（ノートの本文には書かない）。このため、
/// 相手の amber が「Taketan が足しました」と表示できる。**名前は空でもよい。**
/// 空の場合は名前が「だれか」と表示されるだけで、共有は動作する。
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
                    Text("「\(folder)」を、グループと分けるフォルダにします。")
                        .font(.footnote).foregroundStyle(.secondary)
                    Text("続けて、クラウドのサービスで、このフォルダをグループの人と共有してください。ambər がフォルダにマークを置いただけでは、まだ誰にも共有されません。")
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
                // **端末の名前を初期値にする。** 端末が既に持っている名前を、利用者に入力させないため。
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
