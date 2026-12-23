import SwiftUI

/// ノートから使われていない画像を、縮小した画像の一覧から選択して削除する画面（依頼 449）。
/// 使われていない画像は core の `spare` が調べる。ノートを削除しても、画像は `attachments/` に残る。
struct Sparing: View {
    @ObservedObject var store: NotesStore
    @Environment(\.dismiss) private var dismiss

    struct Picture: Identifiable, Hashable {
        let path: String
        let bytes: Int
        let when: Double
        /// ファイル名から推測した、画像を使っていたノートの名前。
        let note: String
        var id: String { path }
    }

    @State private var pictures: [Picture] = []
    @State private var unsure: [String] = []
    @State private var picked: Set<String> = []
    @State private var looking = true
    @State private var asking = false
    @State private var trouble: String?

    private let cells = [GridItem(.adaptive(minimum: 104), spacing: 10)]

    var body: some View {
        NavigationStack {
            Group {
                if looking {
                    ProgressView("数えています")
                } else if pictures.isEmpty {
                    ContentUnavailableView(
                        "使われていない画像はありません",
                        systemImage: "checkmark.circle",
                        description: Text("どの画像も、どこかのノートから使われています。"))
                } else {
                    ScrollView {
                        if !unsure.isEmpty {
                            Text("読めなかったノートが \(unsure.count) 件あります。"
                                 + "そのノートが使っている画像も、ここに混じります")
                                .font(.footnote)
                                .padding(12)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color.accentColor.opacity(0.15))
                        }
                        LazyVGrid(columns: cells, spacing: 10) {
                            ForEach(pictures) { p in cell(p) }
                        }
                        .padding(12)
                    }
                }
            }
            .navigationTitle("使われていない画像")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("閉じる") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("削除") { asking = true }
                        .disabled(picked.isEmpty)
                }
                ToolbarItem(placement: .bottomBar) {
                    if !pictures.isEmpty {
                        Button(picked.count == pictures.count ? "すべてやめる" : "すべて選ぶ") {
                            picked = picked.count == pictures.count
                                ? [] : Set(pictures.map(\.path))
                        }
                    }
                }
                ToolbarItem(placement: .status) {
                    if !pictures.isEmpty {
                        Text(sum).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            }
            // iPhone 版では削除した画像を元に戻せないため、削除の確認で、元に戻せないことを表示する。
            .confirmationDialog("\(picked.count) 枚を削除しますか",
                                isPresented: $asking, titleVisibility: .visible) {
                Button("削除する", role: .destructive) { drop() }
                Button("やめる", role: .cancel) {}
            } message: {
                Text("この iPhone にゴミ箱はありません。消したものは戻せません。")
            }
            .alert("できません", isPresented: Binding(
                get: { trouble != nil }, set: { if !$0 { trouble = nil } })
            ) {
                Button("閉じる") {}
            } message: {
                Text(trouble ?? "")
            }
        }
        .task { count() }
    }

    private var sum: String {
        let bytes = pictures.reduce(0) { $0 + $1.bytes }
        let head = "\(pictures.count) 枚・\(Self.size(bytes))"
        return picked.isEmpty ? head : head + "（\(picked.count) 枚を選んでいます）"
    }

    @ViewBuilder private func cell(_ p: Picture) -> some View {
        let on = picked.contains(p.path)
        VStack(spacing: 0) {
            ZStack {
                Color(.secondarySystemBackground)
                if let img = UIImage(contentsOfFile: p.path) {
                    Image(uiImage: img).resizable().scaledToFit()
                } else {
                    Image(systemName: "photo").foregroundStyle(.secondary)
                }
            }
            .frame(height: 92)
            .clipped()
            VStack(alignment: .leading, spacing: 2) {
                Text(on ? "選んでいます" : (p.note.isEmpty ? "元のノートは不明です"
                                            : "\(p.note) のもの"))
                    .font(.caption2).bold()
                    .lineLimit(1)
                Text("\(Self.size(p.bytes))・\(Self.day(p.when))")
                    .font(.caption2).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(6)
        }
        .background(Color(.systemBackground))
        .overlay(RoundedRectangle(cornerRadius: 9)
            .stroke(on ? Color.accentColor : Color(.separator), lineWidth: on ? 2 : 1))
        .clipShape(RoundedRectangle(cornerRadius: 9))
        .onTapGesture {
            if on { picked.remove(p.path) } else { picked.insert(p.path) }
        }
    }

    private func count() {
        looking = true
        defer { looking = false }
        guard !store.rootPath.isEmpty else { pictures = []; return }
        do {
            // すべての保存ディレクトリの画像を数え、1 つの一覧にまとめる（依頼 511）。
            var all: [Picture] = []
            var unsureAll: [String] = []
            for p in store.places {
                guard let url = store.url(of: p) else { continue }
                let got = try Cian.call("spare", ["path": url.path])
                all += (got["pictures"] as? [[String: Any]] ?? []).map {
                    Picture(path: $0["path"] as? String ?? "",
                            bytes: $0["bytes"] as? Int ?? 0,
                            when: $0["when"] as? Double ?? 0,
                            note: $0["note"] as? String ?? "")
                }
                unsureAll += got["unsure"] as? [String] ?? []
            }
            pictures = all
            unsure = unsureAll
            picked = []
        } catch {
            trouble = error.localizedDescription
        }
    }

    private func drop() {
        var gone = 0
        for at in picked {
            do {
                _ = try Cian.call("delete", ["path": at])
                gone += 1
            } catch {
                trouble = error.localizedDescription
            }
        }
        if gone > 0 { count() }
        if picked.isEmpty || gone == picked.count { dismiss() }
    }

    /// バイト数を、人が読める大きさの表記（KB・MB など）にする。
    static func size(_ n: Int) -> String {
        if n < 1024 { return "\(n) B" }
        if n < 1024 * 1024 { return "\(Int((Double(n) / 1024).rounded())) KB" }
        return String(format: "%.1f MB", Double(n) / 1024 / 1024)
    }

    /// 秒を、端末の時間帯の日付（`YYYY-MM-DD`）にする。
    static func day(_ sec: Double) -> String {
        if sec <= 0 { return "日付なし" }
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date(timeIntervalSince1970: sec))
    }
}
