import SwiftUI

/// **週と日の表を、時間の目盛りに並べる**（依頼 751・本人「8から19時を基本として、
/// 設定で伸ばせるようにしたい」「目盛りの表に作り直す」）。
///
/// 前の iPhone 版の週と日は、日ごとに予定を並べた一覧だった。デスクトップ版は
/// 目盛りの表で、時間帯の設定もそちらにしか無かった。決まりはデスクトップ版と同じ:
///
///   * 終わりの時刻の無い予定は、三十分として描く
///   * 重なる予定は、横に分けて並べる
///   * 時間帯の外の予定は、上か下の端に寄せる（落とすと「空いている」と読める）
///   * 時刻の無い予定（終日）は、目盛りの上の段にまとめる
///
/// **日の表は、予定名を大きいまま描く**（依頼 670・本人「2倍から3倍くらい文字を
/// 大きく」）。週の表は七列並ぶので小さくし、日の名前を押すとその日の表へ移る。
struct Timeline: View {
    let days: [String]
    let slots: [Calendaring.Slot]
    let from: Int
    let till: Int
    /// 一日だけ（日の表）か。
    let one: Bool
    let tint: (Calendaring.Slot) -> Color
    let tap: (Calendaring.Slot) -> Void
    /// 何も無いところを押した ── その日のその時刻で登録する。
    let add: (String, String) -> Void
    /// 週の表で日の名前を押した。
    let pickDay: (String) -> Void
    let today: String

    private var hourH: CGFloat { one ? 64 : 48 }
    private let gutter: CGFloat = 34
    private var hours: [Int] { Array(from..<max(from + 1, till)) }

    var body: some View {
        VStack(spacing: 0) {
            if !one { header }
            allDay
            ScrollViewReader { reader in
                ScrollView {
                    HStack(alignment: .top, spacing: 0) {
                        ruler
                        ForEach(days, id: \.self) { d in column(d) }
                    }
                    .id("top")
                }
                .onAppear { reader.scrollTo("top", anchor: .top) }
            }
        }
    }

    // MARK: 見出しと終日

    private var header: some View {
        HStack(spacing: 0) {
            Color.clear.frame(width: gutter, height: 1)
            ForEach(days, id: \.self) { d in
                Button { pickDay(d) } label: {
                    VStack(spacing: 0) {
                        Text(Calendaring.weekName(d)).font(.caption2)
                        Text(String(Int(d.suffix(2)) ?? 0)).font(.subheadline.weight(d == today ? .bold : .regular))
                    }
                    .foregroundStyle(d == today ? Color.accentColor : Color.primary)
                    .frame(maxWidth: .infinity)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(d + " の日の表を開く")
            }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private var allDay: some View {
        let any = days.contains { d in slots.contains { $0.day == d && $0.at == nil } }
        if any {
            HStack(alignment: .top, spacing: 0) {
                Text("終日").font(.caption2).foregroundStyle(.secondary).frame(width: gutter)
                ForEach(days, id: \.self) { d in
                    VStack(spacing: 2) {
                        ForEach(slots.filter { $0.day == d && $0.at == nil }) { s in
                            Button { tap(s) } label: {
                                Text(s.title).font(one ? .body : .caption2).lineLimit(1)
                                    .padding(.horizontal, 3).frame(maxWidth: .infinity, alignment: .leading)
                                    .background(tint(s).opacity(0.18))
                                    .clipShape(RoundedRectangle(cornerRadius: 4))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.horizontal, 1)
                }
            }
            .padding(.vertical, 4)
            Divider()
        }
    }

    // MARK: 目盛り

    private var ruler: some View {
        VStack(spacing: 0) {
            ForEach(hours, id: \.self) { h in
                Text("\(h)").font(.caption2).foregroundStyle(.secondary).monospacedDigit()
                    .frame(width: gutter, height: hourH, alignment: .topTrailing)
                    .padding(.trailing, 4)
            }
        }
    }

    private func column(_ d: String) -> some View {
        let placed = Self.lay(slots.filter { $0.day == d && $0.at != nil }, from: from, till: till)
        return GeometryReader { g in
            ZStack(alignment: .topLeading) {
                // 一時間ごとの線と、押すと登録できる升目。
                VStack(spacing: 0) {
                    ForEach(hours, id: \.self) { h in
                        Rectangle().fill(Color.clear)
                            .frame(height: hourH)
                            .overlay(alignment: .top) { Divider() }
                            .contentShape(Rectangle())
                            .onTapGesture { add(d, String(format: "%02d:00", h)) }
                    }
                }
                ForEach(placed, id: \.slot.id) { p in
                    let w = g.size.width / CGFloat(p.wide)
                    let top = min(max(CGFloat(p.from - from * 60) / 60 * hourH, 0),
                                  CGFloat(hours.count) * hourH - height(p))
                    // **押せるのは予定のかたまりぜんぶ**（依頼 697・本人「文字以外の箇所を
                    // タップしてもその予定を編集できるようにしてほしい」）。
                    Button { tap(p.slot) } label: { block(p).contentShape(Rectangle()) }
                        .buttonStyle(.plain)
                        .frame(width: max(w - 2, 4), height: height(p))
                        .offset(x: CGFloat(p.col) * w + 1, y: top)
                }
            }
        }
        .frame(height: CGFloat(hours.count) * hourH)
        .overlay(alignment: .leading) { Divider() }
    }

    private func height(_ p: Placed) -> CGFloat {
        let len = p.till > p.from ? p.till - p.from : 30
        return max(18, CGFloat(len) / 60 * hourH)
    }

    @ViewBuilder private func block(_ p: Placed) -> some View {
        let s = p.slot
        let out = p.from < from * 60 || p.from >= till * 60
        VStack(alignment: .leading, spacing: 0) {
            if height(p) >= 34 {
                Text(s.at ?? "").font(one ? .subheadline : .caption2).monospacedDigit().foregroundStyle(.secondary)
            }
            // **日の表の予定名は大きいまま**（依頼 671・本人「2 倍から 3 倍に」）。
            Text(s.title).font(one ? .title2 : .caption2).lineLimit(one ? 2 : 3)
        }
        .padding(.horizontal, 3).padding(.vertical, 1)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(tint(s).opacity(CalPrefs.inGroup(s) ? 0.32 : 0.18))
        .overlay(alignment: .leading) { Rectangle().fill(tint(s)).frame(width: 3) }
        .clipShape(RoundedRectangle(cornerRadius: 4))
        .opacity(out ? 0.6 : 1)
    }

    // MARK: 並べ方（判断は画面の置き場所だけ ── どの日に何時かは core が決めている）

    struct Placed {
        let slot: Calendaring.Slot
        let from: Int
        let till: Int
        var col = 0
        var wide = 1
    }

    static func minutes(_ t: String?) -> Int? {
        guard let t else { return nil }
        let p = t.split(separator: ":").compactMap { Int($0) }
        return p.count == 2 ? p[0] * 60 + p[1] : nil
    }

    /// 重なる予定を横に分ける（デスクトップ版の週の表と同じ ── 重なる組ごとに、
    /// 空いている列の左から置く）。
    static func lay(_ list: [Calendaring.Slot], from: Int, till: Int) -> [Placed] {
        var put: [Placed] = list.compactMap { s in
            guard let a = minutes(s.at) else { return nil }
            let b = minutes(s.to).flatMap { $0 > a ? $0 : nil } ?? a + 30
            return Placed(slot: s, from: a, till: b)
        }
        .sorted { ($0.from, $0.till) < ($1.from, $1.till) }
        var group: [Int] = []
        var edge = Int.min
        func settle() {
            var cols: [Int] = []
            for i in group {
                if let c = cols.firstIndex(where: { $0 <= put[i].from }) {
                    cols[c] = put[i].till; put[i].col = c
                } else {
                    put[i].col = cols.count; cols.append(put[i].till)
                }
            }
            for i in group { put[i].wide = max(1, cols.count) }
        }
        for i in put.indices {
            if !group.isEmpty && put[i].from >= edge { settle(); group = [] }
            group.append(i)
            edge = max(edge, put[i].till)
        }
        if !group.isEmpty { settle() }
        return put
    }
}
