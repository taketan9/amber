import SwiftUI

/// お気に入り（ブックマーク）と、その中のフォルダ（ブックマークグループ）の画面である。
///
/// **お気に入りはノートの 2 つ目の置き場所であり、ノートの移動ではない。** ノートは
/// 作成したフォルダに残り、お気に入りは同じファイルを開く別の入口である。
/// このため、お気に入りのフォルダはディレクトリではなく、1 件のノートを入れられるのは
/// 1 つのフォルダだけとする。「このノートはどこにあるか」の答えが 2 つにならないようにするため。
struct Stars: View {
    @ObservedObject var store: NotesStore
    let open: (Note) -> Void
    /// 開いているお気に入りのフォルダ。`""` は最上位を表す。
    @State private var at = ""
    @State private var making = false
    @State private var name = ""
    @State private var moving: Note?

    var body: some View {
        List {
            if !at.isEmpty {
                Button {
                    at = up
                } label: {
                    Label("..", systemImage: "arrow.up.left").foregroundStyle(.tint)
                }
                .buttonStyle(.plain)
            }
            ForEach(store.shelves(in: at), id: \.path) { s in
                Button { at = s.path } label: {
                    HStack {
                        Label {
                            Text(s.name)
                        } icon: {
                            // フォルダのアイコンではなく星印にする。お気に入りのフォルダはディレクトリではなく、
                            // ディレクトリとして表示すると、利用者が「移動すればファイルも移動する」と
                            // 誤解するためである。
                            Image(systemName: "star.square.fill").foregroundStyle(.orange)
                        }
                        Spacer()
                        Text("\(s.count)").foregroundStyle(.secondary).monospacedDigit()
                        Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .swipeActions {
                    Button("ブックマークグループを消す", role: .destructive) {
                        // ノートは変更しない。削除するのはお気に入りのフォルダだけで、
                        // ノートは元のフォルダに残ったままである。
                        do { try store.shelf(s.path, drop: true) }
                        catch { store.trouble = error.localizedDescription }
                    }
                }
            }
            ForEach(store.starred(on: at)) { note in
                Button { open(note) } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(note.shown).font(.body.weight(.semibold)).lineLimit(1)
                        // ノートが実際に保存されているフォルダを表示する。
                        // お気に入りから開く利用者は、ノートの保存場所を確認したくなるため。
                        Label(store.bookLabel(note), systemImage: "folder")
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .swipeActions {
                    Button("外す") {
                        do { try store.star(note, on: nil) }
                        catch { store.trouble = error.localizedDescription }
                    }
                    .tint(.orange)
                }
                .contextMenu {
                    Button { moving = note } label: { Label("ブックマークグループを変える", systemImage: "star") }
                }
            }
            if store.shelves(in: at).isEmpty && store.starred(on: at).isEmpty {
                Text("ここには何もありません。ノートを左にスワイプして ⭐️ を押すと、ここに並びます。")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
        .navigationTitle(at.isEmpty ? "ブックマーク" : (at.split(separator: "/").last.map(String.init) ?? at))
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { name = ""; making = true } label: {
                    Image(systemName: "plus.rectangle.on.folder")
                }
                .accessibilityLabel("新しいブックマークグループ")
            }
        }
        .alert("新しいブックマークグループ", isPresented: $making) {
            TextField("名前", text: $name)
            Button("やめる", role: .cancel) {}
            Button("作成") {
                do {
                    // 名前の「/」は全角に置き換え、階層を作らない（依頼 211・797）。
                    let n = try NotesStore.leaf(name)
                    guard !n.isEmpty else { return }
                    try store.shelf(at.isEmpty ? n : "\(at)/\(n)")
                } catch { store.trouble = error.localizedDescription }
            }
        } message: {
            Text(at.isEmpty ? "ブックマークの中に作ります" : "「\(at)」の中に作ります")
        }
        .sheet(item: $moving) { note in
            Shelving(store: store, note: note)
        }
    }

    private var up: String {
        at.split(separator: "/").dropLast().joined(separator: "/")
    }
}

/// お気に入りに追加するノートを、どのフォルダに入れるかを選択するシートである。
struct Shelving: View {
    @ObservedObject var store: NotesStore
    let note: Note
    @Environment(\.dismiss) private var dismiss
    @State private var making = false
    @State private var name = ""

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row("（トップページ）", "")
                    ForEach(store.stars, id: \.self) { s in row(s, s) }
                }
                // **フォルダを選択するこのシートで、新しいフォルダを作成できるようにする。**
                // お気に入りに追加する時点で入れたいフォルダが無い場合に、このシートを離れずに
                // 作成できるようにするためである。
                Section {
                    Button {
                        name = ""
                        making = true
                    } label: {
                        Label("新しいブックマークグループ", systemImage: "plus.rectangle.on.folder")
                    }
                }
            }
            .navigationTitle("ブックマークグループを選ぶ")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("やめる") { dismiss() } }
            }
            .alert("新しいブックマークグループ", isPresented: $making) {
                TextField("名前", text: $name)
                Button("やめる", role: .cancel) {}
                Button("作成") {
                    do {
                        let n = try NotesStore.leaf(name)
                        guard !n.isEmpty else { return }
                        try store.shelf(n)
                        try store.star(note, on: n)
                        dismiss()
                    } catch { store.trouble = error.localizedDescription }
                }
            } message: {
                Text("作ってから、このノートをそこに入れます。「グループ/中のグループ」と書けば階層になります")
            }
        }
    }

    private func row(_ label: String, _ shelf: String) -> some View {
        Button {
            do { try store.star(note, on: shelf) } catch { store.trouble = error.localizedDescription }
            dismiss()
        } label: {
            HStack {
                Text(label)
                Spacer()
                if note.star == shelf {
                    Image(systemName: "checkmark").foregroundStyle(.tint)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

/// フォルダの色を選択するシートである。
///
/// **シアン系の色だけでなく、色相の異なる色から選択できるようにする。** フォルダに
/// 色を付けるのは一目で見分けるためであり、同じ色相の色だけでは見分けられないためである。
struct Colouring: View {
    @ObservedObject var store: NotesStore
    let folder: String
    @Environment(\.dismiss) private var dismiss

    /// フォルダに付けられる色の一覧。**一覧は core から取得する。**
    ///
    /// core から取得する理由は、iPhone 版とデスクトップ版の両方に同じ表を書くと、片方だけが
    /// 変更されて色がずれ、iPhone で付けた色が Mac では違う色で表示されるためである。
    static let palette: [(String, String)] = {
        guard let out = try? Cian.call("palette", [:]),
              let rows = out["colors"] as? [[String: Any]]
        else { return [] }
        return rows.compactMap { r in
            guard let hex = r["hex"] as? String, let name = r["name"] as? String
            else { return nil }
            return (hex, name)
        }
    }()

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(Self.palette, id: \.0) { hex, name in
                        Button {
                            pick(hex)
                        } label: {
                            HStack(spacing: 12) {
                                RoundedRectangle(cornerRadius: 5)
                                    .fill(Color(hex: hex) ?? .gray)
                                    .frame(width: 22, height: 22)
                                Text(name)
                                Spacer()
                                if store.colors[folder] == hex {
                                    Image(systemName: "checkmark").foregroundStyle(.tint)
                                }
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
                Section {
                    Button("色をなくす", role: .destructive) { pick(nil) }
                }
            }
            .navigationTitle(folder.split(separator: "/").last.map(String.init) ?? folder)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("やめる") { dismiss() } }
            }
        }
    }

    private func pick(_ hex: String?) {
        do { try store.color(folder, hex) } catch { store.trouble = error.localizedDescription }
        dismiss()
    }
}

extension Colouring {
    /// メニューに表示する、色の丸 1 つの画像を作成する。
    ///
    /// **`.alwaysOriginal` を付ける。** 付けないと、メニューはほかのアイコンと同じように
    /// 画像をアクセント色で塗るため、`systemImage:` で作成した色の丸が
    /// すべて同じシアンで表示されるためである。
    static func dot(_ hex: String) -> UIImage {
        let side = 16.0
        let r = UIGraphicsImageRenderer(size: CGSize(width: side, height: side))
        let img = r.image { ctx in
            (UIColor(Color(hex: hex) ?? .gray)).setFill()
            ctx.cgContext.fillEllipse(in: CGRect(x: 0, y: 0, width: side, height: side))
        }
        return img.withRenderingMode(.alwaysOriginal)
    }
}

extension Color {
    /// 設定ファイルに書かれた `#RRGGBB` の形式の色から作成する。形式が異なる場合は `nil` を返す。
    /// 利用者が設定ファイルに直接書いた色が誤っていても、一覧全体の読み込みに失敗しないようにするため。
    ///
    init?(hex: String) {
        var s = hex.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let n = UInt32(s, radix: 16) else { return nil }
        self.init(
            red: Double((n >> 16) & 0xFF) / 255,
            green: Double((n >> 8) & 0xFF) / 255,
            blue: Double(n & 0xFF) / 255
        )
    }
}
