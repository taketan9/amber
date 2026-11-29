import SwiftUI

/// **ほかのアプリから渡された 1 つのファイルを、単発で開く**（依頼 659）。
///
/// デスクトップ版の `openGuest` と同じ考え方である。対象は amber のフォルダの外にある
/// ファイルで、ノートの一覧には追加せず、タブで開く。画面の上部に「元のファイルを直しています」と
/// 表示し、利用者が何も操作しなければ、元のファイルがそのまま更新される（本人の決定）。
///
/// **ファイルへのアクセス権は、ファイルを開いてから閉じるまで保持する。**
/// 「ファイル」アプリから渡された場所はアクセス権が必要な場所である。
/// `startAccessingSecurityScopedResource` を実行しないと、**画面には表示されるのに、
/// 保存だけが通知されずに失敗する**ためである。
@MainActor
final class Guest: ObservableObject {
    static let shared = Guest()

    @Published private(set) var note: Note?
    @Published var trouble: String?
    /// 取り込んだ先のパス。画面がこのパスを参照して、ノートを開き直す。
    @Published var adopted: String?

    /// アクセス権を取得したファイルの URL。**ファイルを閉じるまで、アクセス権を解放しない。**
    private var scoped: URL?

    var on: Bool { note != nil }

    /// 開くことができる拡張子。**デスクトップ版と同じ 3 種類である。**
    static let kinds = ["md", "markdown", "txt"]

    /// ファイルを「コード」画面（そのままのテキスト）で開くかどうか。`.txt` の場合は
    /// 「コード」画面で開く（本人の決定）。
    ///
    /// 「表示」画面で開くと、`# ` が見出しに、`* ` が箇条書きに変換され、保存した際に
    /// amber の書き方にそろえられる。`.md` は、変換して保存しても内容が変わらないことを
    /// `round-test.js` が総当たりで確認しているが、`.txt` を amber の書き方にそろえる理由は無いため。
    var bare: Bool { (note?.path ?? "").lowercased().hasSuffix(".txt") }

    func take(_ url: URL) {
        shut()
        guard Self.kinds.contains(url.pathExtension.lowercased()) else {
            trouble = "開けるのは .md / .markdown / .txt です"
            return
        }
        // アクセス権を取得できなくても、読み取りができる場合はそのまま開く（アプリ自身のフォルダの場合）。
        let ok = url.startAccessingSecurityScopedResource()
        if ok { scoped = url }
        guard ok || FileManager.default.isReadableFile(atPath: url.path) else {
            trouble = "そのファイルを開く許可がありません"
            shut()
            return
        }
        guard let got = try? Cian.call("note", ["path": url.path]), let one = Note(got) else {
            trouble = "開けません: " + url.lastPathComponent
            shut()
            return
        }
        note = one
        // **はじめの案内の表示中にファイルが渡された場合は、案内を終了する**（依頼 659）。
        // ファイルを開くために来た利用者の画面に、案内を重ねたままにしないため。
        Tour.shared.shut()
    }

    func shut() {
        scoped?.stopAccessingSecurityScopedResource()
        scoped = nil
        note = nil
    }

    /// **ファイルを ambər のフォルダに取り込む（移動する）。** 判断は core（`adopt`）が行う。
    /// core は、ファイルをコピーし、画像もコピーし、内容が同じかを確認したあとで、
    /// **初めて元のファイルを削除する。**
    ///
    /// `.txt` は `.md` に名前が変更される。ノートの一覧に表示されるのは `.md` だけのため。
    func adopt(into dir: String) {
        guard let note else { return }
        do {
            let got = try Cian.call("adopt", ["path": note.path, "to": dir])
            let at = got["path"] as? String ?? ""
            shut()
            adopted = at
        } catch {
            trouble = "取り込めませんでした: " + error.localizedDescription
        }
    }
}

/// ほかのアプリから渡されたファイルの状態を監視し、一覧の画面に伝える ViewModifier。
///
/// **監視の処理を 1 つの ViewModifier にまとめる。** `ContentView` の本体に `onChange` を
/// 追加するたびに、Swift の型検査が時間切れで失敗するためである（依頼 656）。
struct GuestHooks: ViewModifier {
    @ObservedObject var guest = Guest.shared
    /// ほかのアプリから渡されたファイルを、タブで開く（`Desk.open`）。
    let open: (Note) -> Void
    /// 取り込んだ先のノートを開き直す。
    let opened: (String) -> Void

    func body(content: Content) -> some View {
        content
            .onChange(of: guest.note) { _, note in
                if let note { open(note) }
            }
            .onChange(of: guest.adopted) { _, at in
                guard let at else { return }
                guest.adopted = nil
                opened(at)
            }
            .alert("開けません", isPresented: Binding(
                get: { guest.trouble != nil }, set: { if !$0 { guest.trouble = nil } }
            )) {
                Button("閉じる", role: .cancel) {}
            } message: {
                Text(guest.trouble ?? "")
            }
    }
}
