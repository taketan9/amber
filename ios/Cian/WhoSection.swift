import SwiftUI

/// 予定が誰の用事かを選ぶ区画。予定を作る画面（`EventForm`）と修正する画面（`EventEdit`）が共用する。
struct WhoSection: View {
    @Binding var who: [String]
    let known: [String]
    /// 「＋ 名前を追加」をタップしたときに呼ぶ。
    let add: () -> Void

    var body: some View {
        Section("だれの") {
            ForEach(known, id: \.self) { t in
                Button {
                    if let i = who.firstIndex(of: t) { who.remove(at: i) } else { who.append(t) }
                } label: {
                    HStack {
                        Circle().fill(Color(hex: CalPrefs.tagColor(t)) ?? .gray)
                            .frame(width: 10, height: 10)
                        Text(t).foregroundStyle(.primary)
                        Spacer()
                        if who.contains(t) { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                    // 名前の右の空いた部分をタップしても選択できるように、行の全体をタップの対象にする。
                    .contentShape(Rectangle())
                }
                // `Button` の既定では文字が琥珀色になり、すべての名前が選択されているように見えるため、色を付けない。
                .buttonStyle(.plain)
            }
            Button("＋ 名前を追加", action: add)
        }
    }
}
