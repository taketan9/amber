import SwiftUI

/// **同期で競合した箇所を、利用者が選択する画面である**（依頼 501・デスクトップ版の選択画面と同じ三択）。
///
/// 同じ行を両方の端末で編集した箇所と、front matter の項目（タグなど）の競合を、
/// 1 つずつ「こちらを残す／〇〇を残す／両方」から選択する。片方が削除した場合も
/// 同じ三択にする（本人の決定）。画面の上には「すべてこちら／すべて〇〇」を置く。
struct Choosing: View {
    @ObservedObject var desk: Desk
    let store: NotesStore
    let id: String
    @Environment(\.dismiss) private var dismiss

    private var tab: Desk.Tab? { desk.tabs.first { $0.id == id } }
    private var who: String { (tab?.who.isEmpty == false ? tab?.who : nil) ?? "ほかの端末" }

    var body: some View {
        NavigationStack {
            List {
                if let tab, tab.clashing {
                    Section {
                        Button("すべてこの端末の変更を反映する") { desk.chooseAll(id, "ours", store) }
                        Button("すべて\(who)の変更を反映する") { desk.chooseAll(id, "theirs", store) }
                    } footer: {
                        Text("1 つずつ選択する場合は、下の一覧から選択してください。どちらを残しても、統合する前のこの端末の内容は履歴に残っています。")
                    }
                    ForEach(Array(tab.spots.enumerated()), id: \.offset) { n, spot in
                        Section {
                            side("この端末", spot.ours)
                            side(who, spot.theirs)
                            HStack {
                                Button("この端末の変更を反映する") { desk.chooseSpot(id, n, "ours", store) }
                                    .buttonStyle(.borderedProminent)
                                Button("\(who)の変更を反映する") { desk.chooseSpot(id, n, "theirs", store) }
                                    .buttonStyle(.bordered)
                                Button("両方を反映する") { desk.chooseSpot(id, n, "both", store) }
                                    .buttonStyle(.bordered)
                            }
                            .font(.footnote.weight(.semibold))
                        } header: {
                            Text(spot.ours.isEmpty ? "この端末では削除し、\(who) では編集していました"
                                 : spot.theirs.isEmpty ? "この端末では編集し、\(who) では削除していました"
                                 : "同じ行を両方の端末で編集していました")
                        }
                    }
                    ForEach(Array(tab.fields.enumerated()), id: \.offset) { n, f in
                        Section {
                            LabeledContent("この端末", value: f.ours.isEmpty ? "（なし）" : f.ours)
                            LabeledContent(who, value: f.theirs.isEmpty ? "（なし）" : f.theirs)
                            HStack {
                                Button("この端末の変更を反映する") { desk.chooseField(id, n, "ours", store) }
                                    .buttonStyle(.borderedProminent)
                                Button("\(who)の変更を反映する") { desk.chooseField(id, n, "theirs", store) }
                                    .buttonStyle(.bordered)
                                Button("両方を反映する") { desk.chooseField(id, n, "both", store) }
                                    .buttonStyle(.bordered)
                            }
                            .font(.footnote.weight(.semibold))
                        } header: {
                            Text(f.key == "tags" ? "タグ" : f.key == "title" ? "タイトル" : f.key)
                        }
                    }
                } else {
                    Section {
                        Text("すべて決まりました").foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("競合した箇所")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("閉じる") { dismiss() } }
            }
        }
    }

    private func side(_ name: String, _ rows: [String]) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(name).font(.caption).foregroundStyle(.secondary)
            if rows.isEmpty {
                Text("（削除されています）").font(.footnote).foregroundStyle(.tertiary)
            } else {
                Text(rows.joined().trimmingCharacters(in: .newlines)).font(.body)
            }
        }
    }
}
