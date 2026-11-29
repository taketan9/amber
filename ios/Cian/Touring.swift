import SwiftUI

/// iPhone 版の、ノートの目次のシートである。
///
/// **どの行が見出しかは core が決める**（`note::blocks`）。iPhone 版が自分で `#` を
/// 数えると、`#仕事` というタグの行が目次に表示され（見出しかどうかは `#` のあとの空白の有無で決まる）、
/// デスクトップ版と異なる目次になるためである。このシートは、見出しを並べ、タップした見出しへ移動するだけである。
///
/// デスクトップ版の目次は右側に常に表示する列だが、**iPhone 版では常には表示せず、シートで開く**。
/// 393pt の幅で常に 1 列を使うと、ノートの表示幅が半分になるためである。目次は
/// 「現在ノート全体のどこにいるか」を確認するために一時的に開くもので、編集中に常に表示するものではない。
struct Touring: View {
    /// 見出しのブロックだけの一覧（`kind == "heading"`）。
    let heads: [Block]
    /// 移動先の行へ移動する処理。引数はファイルの行番号（front matter を含む）である。
    let go: (Int) -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if heads.isEmpty {
                    ContentUnavailableView {
                        Label("見出しがありません", systemImage: "list.bullet.indent")
                    } description: {
                        Text("行の頭に `#` と空白を置くと見出しになります（下のボタンの「見出し」でも入ります）。")
                    }
                } else {
                    List(heads) { h in
                        Button {
                            go(h.line)
                            dismiss()
                        } label: {
                            HStack(spacing: 0) {
                                // 見出しの深さはインデントで表す。「2」のように数字で
                                // 書くよりも、形のほうが一目で読み取れるためである。
                                Spacer().frame(width: CGFloat(max(0, h.level - 1)) * 14)
                                Text(h.text)
                                    .font(h.level <= 1 ? .body.weight(.semibold) : .body)
                                    .foregroundStyle(h.level <= 2
                                        ? AnyShapeStyle(.primary) : AnyShapeStyle(.secondary))
                                    .lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .navigationTitle("目次")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("閉じる") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }
}
