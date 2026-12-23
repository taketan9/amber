import SwiftUI

/// すべてのフォルダとノートを、フォルダの構造のままツリーで表示する。お気に入りは先頭に、星印を付けて表示する。
/// 「並び順」のメニューの「フォルダごと（ツリー）」をオンにした場合に使う（`NotesStore.tree`）。
struct Nest: View {
    @ObservedObject var store: NotesStore
    let open: (Note) -> Void
    /// ノートの行は呼び出し側が作成する。ツリーの行と、ほかの一覧の行を同じ見た目にするため。
    let row: (Note) -> AnyView

    var body: some View {
        Group {
            if !store.stars.isEmpty || store.notes.contains(where: { $0.star != nil }) {
                Section {
                    branch(star: "", depth: 0)
                } header: {
                    // リストの見出しは英字を大文字にするため、`textCase(nil)` で利用者が付けた名前のまま表示する。
                    Label("ブックマーク", systemImage: "star.fill")
                        .foregroundStyle(.orange)
                        .textCase(nil)
                }
            }
            Section {
                branch(book: "", depth: 0)
            } header: {
                Label(store.rootName, systemImage: "tray.full.fill")
                    .foregroundStyle(.tint)
                    .textCase(nil)
            }
        }
    }

    // MARK: folders

    /// フォルダ1つの中身を、配下のフォルダ、直下のノートの順に表示する。
    /// 自分自身を含む View の型を Swift が推論できないため、再帰する `branch` だけで `AnyView` を使う。
    private func branch(book: String, depth: Int) -> AnyView {
        AnyView(branchBody(book: book, depth: depth))
    }

    @ViewBuilder
    private func branchBody(book: String, depth: Int) -> some View {
        ForEach(store.shelfless(in: book), id: \.path) { b in
            DisclosureGroup(isExpanded: store.opened(b.path)) {
                branch(book: b.path, depth: depth + 1)
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "folder.fill")
                        .foregroundStyle(store.colors[b.path].flatMap { Color(hex: $0) }
                            .map { AnyShapeStyle($0) } ?? AnyShapeStyle(.tint))
                    Text(b.name).lineLimit(1)
                    Spacer(minLength: 6)
                    Text("\(b.count)").foregroundStyle(.secondary).monospacedDigit().font(.caption)
                }
            }
            .padding(.leading, CGFloat(depth) * 10)
        }
        ForEach(store.notes.filter { store.here($0) && $0.book == book }.sorted { $0.title < $1.title }) { note in
            row(note).padding(.leading, CGFloat(depth) * 10 + 8)
        }
    }

    // MARK: お気に入りのフォルダ

    private func branch(star: String, depth: Int) -> AnyView {
        AnyView(branchBody(star: star, depth: depth))
    }

    @ViewBuilder
    private func branchBody(star: String, depth: Int) -> some View {
        ForEach(store.shelves(in: star), id: \.path) { s in
            DisclosureGroup(isExpanded: store.opened("★" + s.path)) {
                branch(star: s.path, depth: depth + 1)
            } label: {
                HStack(spacing: 8) {
                    // ディレクトリと区別できるように、フォルダのアイコンではなく星印を使う。
                    // お気に入りのフォルダへ入れても、ノートのファイルは移動しない。
                    Image(systemName: "star.square.fill").foregroundStyle(.orange)
                    Text(s.name).lineLimit(1)
                    Spacer(minLength: 6)
                    Text("\(s.count)").foregroundStyle(.secondary).monospacedDigit().font(.caption)
                }
            }
            .padding(.leading, CGFloat(depth) * 10)
        }
        ForEach(store.starred(on: star)) { note in
            row(note).padding(.leading, CGFloat(depth) * 10 + 8)
        }
    }
}
