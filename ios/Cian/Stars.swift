import SwiftUI

/// お気に入り（ブックマーク）と、お気に入りのフォルダ（ブックマークグループ）の画面。
/// ノートのファイルは元のフォルダに残る。1件のノートを入れられるお気に入りのフォルダは、1つだけである。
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
                            // ディレクトリと区別できるように、フォルダのアイコンではなく星印を使う。
                            // お気に入りのフォルダへ入れても、ノートのファイルは移動しない。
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
                // 入れたいフォルダが無い場合に、シートを閉じずに新しいフォルダを作成できるようにする。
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

/// フォルダの色を選択するシート。フォルダを見分けやすいように、色相の異なる色を並べる。
struct Colouring: View {
    @ObservedObject var store: NotesStore
    let folder: String
    @Environment(\.dismiss) private var dismiss

    /// フォルダに付けられる色の一覧。
    /// デスクトップ版と同じ色で表示するため、core から取得する。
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
    /// メニューに表示する、色の丸の画像を返す。
    /// メニューがアクセント色で塗り替えないように、`.alwaysOriginal` を付ける。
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
