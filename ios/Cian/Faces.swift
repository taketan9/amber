import SwiftUI

/// 絵文字の選択画面である（依頼 418）。**利用者は絵文字をタップして入力するだけである。**
///
/// `:tada:` のような記法には対応しない。記法を覚える手間が増えるだけで、
/// ノートに保存されるのはどちらも同じ 1 文字のためである。
///
/// 絵文字の表は core が持つ。デスクトップ版と iPhone 版で、並びと名前が異なる状態を作らないため。
/// 表をネットワークから取得しないため、電波が無い場所でも同じ表が表示される。
struct Faces: View {
    /// 選択された絵文字を渡す関数。画面を閉じるかどうかは、呼び出し側が決める。
    let put: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    /// 最近使った絵文字。**保存するのは文字だけである。** 名前は表から取得できるため。
    @AppStorage("amber.faces") private var usedRaw = ""
    @State private var table: FaceTable?
    @State private var trouble: String?
    @State private var find = ""
    /// 表示中のグループの番号（`0` は「最近使ったもの」）。
    @State private var tab = 0

    private var used: [String] {
        usedRaw.isEmpty ? (table?.first ?? []) : usedRaw.map(String.init)
    }

    /// 1 行に 8 つ並べる。デスクトップ版と同じ数にする。両方の端末を使う利用者が、
    /// 同じ位置に同じ絵文字を見つけられるようにするため。
    private let cols = Array(repeating: GridItem(.flexible(), spacing: 2), count: 8)

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if let table {
                    tabs(table)
                    Divider()
                    ScrollView {
                        let rows = shown(table)
                        if rows.isEmpty {
                            Text("見つかりません")
                                .font(.footnote).foregroundStyle(.secondary)
                                .padding(.top, 40)
                        } else {
                            LazyVGrid(columns: cols, spacing: 2) {
                                ForEach(rows, id: \.ch) { x in
                                    Button {
                                        tapped(x.ch)
                                    } label: {
                                        Text(x.ch).font(.system(size: 27))
                                            .frame(maxWidth: .infinity, minHeight: 42)
                                    }
                                    .buttonStyle(.plain)
                                    .accessibilityLabel(x.words.split(separator: " ").first
                                        .map(String.init) ?? x.ch)
                                }
                            }
                            .padding(.horizontal, 10)
                            .padding(.top, 6)
                        }
                    }
                } else if let trouble {
                    Text(trouble).font(.footnote).foregroundStyle(.secondary).padding()
                } else {
                    ProgressView().padding(.top, 40)
                    Spacer()
                }
            }
            .searchable(text: $find, placement: .navigationBarDrawer(displayMode: .always),
                        prompt: "絵文字を探す（おめでとう、など）")
            .navigationTitle("絵文字")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("閉じる") { dismiss() }
                }
            }
        }
        .task {
            guard table == nil else { return }
            do { table = try FaceTable.load() }
            catch { trouble = "絵文字を表示できません: " + error.localizedDescription }
        }
    }

    /// グループを切り替えるタブの列。先頭は「最近使ったもの」とする。
    /// 2 回目以降は、多くの場合この先頭のグループだけで目的の絵文字が見つかるため。
    private func tabs(_ t: FaceTable) -> some View {
        HStack(spacing: 2) {
            ForEach(Array((["🕘"] + t.groups.map(\.icon)).enumerated()), id: \.offset) { n, icon in
                Button {
                    tab = n
                    find = ""
                } label: {
                    Text(icon).font(.system(size: 19))
                        .frame(maxWidth: .infinity, minHeight: 32)
                        .background(n == tab ? Color.accentColor.opacity(0.22) : .clear,
                                    in: RoundedRectangle(cornerRadius: 7))
                        .opacity(n == tab ? 1 : 0.55)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 5)
    }

    /// 表示する絵文字の一覧を返す。**検索中は、グループを無視して全体から探す。**
    /// 検索する利用者が知りたいのは絵文字そのもので、どのグループに属するかではないため。
    private func shown(_ t: FaceTable) -> [Face] {
        let all = t.groups.flatMap(\.faces)
        let q = find.trimmingCharacters(in: .whitespaces).lowercased()
        if !q.isEmpty {
            return all.filter { $0.ch == q || $0.words.lowercased().contains(q) }
        }
        if tab == 0 {
            return used.map { ch in
                all.first { $0.ch == ch } ?? Face(ch: ch, words: "")
            }
        }
        return t.groups[tab - 1].faces
    }

    private func tapped(_ ch: String) {
        put(ch)
        // 既に一覧にある絵文字は先頭へ移動する（2 つに増やさない）。保存するのは 24 個までとする。
        var now = used.filter { $0 != ch }
        now.insert(ch, at: 0)
        usedRaw = now.prefix(24).joined()
    }
}

/// core から受け取った表。
struct Face: Hashable {
    let ch: String
    let words: String
}

struct FaceGroup: Hashable {
    let name: String
    let icon: String
    let faces: [Face]
}

struct FaceTable {
    let first: [String]
    let groups: [FaceGroup]

    /// **表は一度だけ core から取得する。** 表の内容は変わらないため、画面を開くたびに取得しない。
    static var kept: FaceTable?

    static func load() throws -> FaceTable {
        if let kept { return kept }
        let got = try Cian.call("emoji", [:])
        let first = (got["first"] as? [String]) ?? []
        let groups = ((got["groups"] as? [[String: Any]]) ?? []).map { g in
            FaceGroup(
                name: g["name"] as? String ?? "",
                icon: g["icon"] as? String ?? "",
                faces: ((g["faces"] as? [[String: Any]]) ?? []).map {
                    Face(ch: $0["ch"] as? String ?? "", words: $0["words"] as? String ?? "")
                })
        }
        let made = FaceTable(first: first, groups: groups)
        kept = made
        return made
    }
}
