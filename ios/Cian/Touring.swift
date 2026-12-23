import SwiftUI

/// ノートの目次のシート。core が見出しと判断した行（`note::blocks`）を並べ、タップした見出しへ移動する。
/// 常に表示すると、iPhone の画面ではノートの表示幅が半分になるため、必要なときだけ開く。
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
