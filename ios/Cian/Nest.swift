import SwiftUI

/// フォルダとノートのすべてを、フォルダの構造のままツリーで表示する。
/// フォルダを開くと、配下のフォルダとノートが表示される。
///
/// 一覧の「並び順」のメニューで「フォルダごと（ツリー）」をオンにした場合に、この表示を使う
/// （`NotesStore.tree`・初期設定はオフ）。1 階層ずつ表示する形はフォルダを*操作する*のに
/// 向いており、ツリーの表示はフォルダの構成を*把握する*のに向いている。
///
/// **お気に入りは先頭に表示し、フォルダとしては表示しない。** お気に入りは
/// ノートの 2 つ目の置き場所であり、ディレクトリではない。このため、フォルダと
/// 同じ見た目にせず、星印を付けていちばん上に表示する。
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
                    // `textCase(nil)` を付ける。付けないと、リストの見出しは名前を
                    // 大文字で表示する。たとえば「cian」が「CIAN」になり、
                    // 利用者が付けたフォルダ名と異なる表示になるため。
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

    /// フォルダ 1 つの中身を表示する。配下のフォルダを先に、そのあとにフォルダ直下のノートを並べる。
    ///
    /// インデントを付けた 1 段の一覧ではなく、再帰で作成する。開閉の三角は
    /// 自分の配下を隠す必要があり、1 段の一覧では、どの行が配下に当たるかを
    /// 自分で計算する必要があるためである。
    ///
    /// **`AnyView` はここだけで使う。** 自分自身を含む View は自分自身を含む型に
    /// なり、Swift はその型を推論できない（エラーは "defines the opaque type in
    /// terms of itself"）。このため、再帰が起きるこの 1 か所だけで型を消す。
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
                    // フォルダのアイコンではなく星印にする。お気に入りはディレクトリではなく、
                    // フォルダとして表示すると、利用者が「移動すればノートも移動する」と
                    // 誤解するためである。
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
