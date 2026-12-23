import SwiftUI

/// ほかのアプリから渡された1つのファイルを、ノートの一覧に追加せずに開く（依頼 659・デスクトップ版の `openGuest`）。
/// ファイルを閉じるまでアクセス権を保持する。アクセス権が無いと、表示はできても保存に失敗する。
@MainActor
final class Guest: ObservableObject {
    static let shared = Guest()

    @Published private(set) var note: Note?
    @Published var trouble: String?
    /// 取り込んだ先のパス。画面が参照し、取り込んだノートを開き直す。
    @Published var adopted: String?

    /// アクセス権を取得したファイルの URL。アクセス権は、ファイルを閉じるときに解放する。
    private var scoped: URL?

    var on: Bool { note != nil }

    /// 開くことができる拡張子（デスクトップ版と同じ3種類）。
    static let kinds = ["md", "markdown", "txt"]

    /// ファイルを「コード」画面で開くか。`.txt` の場合に true を返す。
    /// 「表示」画面で保存すると、`# ` や `* ` で始まる行が、amber の Markdown の書き方に変わるためである。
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
        // はじめの案内の表示中にファイルが渡された場合は、案内を終了する（依頼 659）。
        // 開いたファイルの上に、案内が重なったままにならないようにする。
        Tour.shared.shut()
    }

    func shut() {
        scoped?.stopAccessingSecurityScopedResource()
        scoped = nil
        note = nil
    }

    /// ファイルを ambər のフォルダに移動して取り込む。一覧に表示できるように、`.txt` は `.md` に変更する。
    /// core の `adopt` が、ファイルと画像をコピーし、内容が同じかを確認した後に、元のファイルを削除する。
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
/// `ContentView` に `onChange` を追加すると Swift の型検査が時間切れになるため、分けている（依頼 656）。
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
