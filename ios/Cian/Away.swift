import SwiftUI

/// **購読する予定表**（依頼 456・iPhone 版）。
///
/// Google カレンダーの非公開 URL も、iCloud の公開リンクも、内容は同じ形式（iCal）である。
/// 内容を読み取るのは core（`ics`）で、**デスクトップ版と同じ処理**を使う。このため、
/// 同じ URL を貼り付けると、デスクトップ版と iPhone 版に同じ予定が同じ日に表示される。
///
/// **URL は、この iPhone の中だけに保存する。** URL を知っている人は予定をすべて
/// 参照できるため、キーと同じように扱う。ノートにも `.amber/` にも書かない。
/// `.amber/` はフォルダと一緒に同期されるため。
@MainActor
enum Away {
    struct Feed: Identifiable, Hashable {
        let url: String
        let name: String
        var id: String { url }
    }

    private static let key = "amber.away"

    static var feeds: [Feed] {
        get {
            let rows = UserDefaults.standard.array(forKey: key) as? [[String: String]] ?? []
            return rows.compactMap {
                guard let u = $0["url"] else { return nil }
                return Feed(url: u, name: $0["name"] ?? u)
            }
        }
        set {
            UserDefaults.standard.set(newValue.map { ["url": $0.url, "name": $0.name] }, forKey: key)
        }
    }

    enum Trouble: LocalizedError {
        case road, reply(String), notCalendar, tooBig
        var errorDescription: String? {
            switch self {
            case .road: return "URL の形になっていません"
            case .reply(let why): return why
            case .notCalendar: return "予定表の形をしていません"
            case .tooBig: return "大きすぎます（8MB まで）"
            }
        }
    }

    /// 予定表を取得する。**`http`/`https` だけを受け付ける**（`Clipping` と同じ理由）。
    static func fetch(_ url: URL) async throws -> String {
        var ask = URLRequest(url: url, timeoutInterval: 15)
        ask.setValue("amber (+calendar)", forHTTPHeaderField: "User-Agent")
        ask.setValue("text/calendar,text/plain", forHTTPHeaderField: "Accept")
        do {
            let (data, answer) = try await URLSession.shared.data(for: ask)
            if let http = answer as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                throw Trouble.reply("\(http.statusCode) \(HTTPURLResponse.localizedString(forStatusCode: http.statusCode))")
            }
            if data.count > 8 * 1024 * 1024 { throw Trouble.tooBig }
            return String(decoding: data, as: UTF8.self)
        } catch let e as Trouble {
            throw e
        } catch {
            throw Trouble.reply(error.localizedDescription)
        }
    }

    /// 予定表を読み取れるかを確認し、予定表の名前を返す。
    static func check(_ text: String) throws -> String {
        let got = try Cian.call("ics", ["text": text, "year": 2026, "month": 1])
        return got["name"] as? String ?? ""
    }

    /// 購読しているすべての予定表から、指定した月の予定を返す。
    ///
    /// **1 つの予定表を取得できなくても、ほかの予定表の予定は表示する。**
    /// 1 つのサーバーの障害ですべての予定が表示されなくなると、カレンダーとして使えないため。
    static func month(_ year: Int, _ month: Int) async -> [Calendaring.Slot] {
        var out: [Calendaring.Slot] = []
        for f in feeds {
            guard let u = Clipping.reach(f.url) else { continue }
            guard let text = try? await fetch(u) else { continue }
            guard let got = try? Cian.call("ics", [
                "text": text, "year": year, "month": month,
            ]) else { continue }
            for r in got["days"] as? [[String: Any]] ?? [] {
                // 終わりの時刻も受け取る（依頼 751・C-012）。
                out.append(Calendaring.Slot(
                    day: r["day"] as? String ?? "",
                    at: r["at"] as? String,
                    title: r["title"] as? String ?? "",
                    path: "",
                    kind: "away",
                    place: r["place"] as? String ?? "",
                    from: f.name,
                    to: r["to"] as? String))
            }
        }
        return out
    }
}

/// 購読する予定表を追加・解除する画面。
struct Feeds: View {
    @Environment(\.dismiss) private var dismiss
    @State private var feeds = Away.feeds
    @State private var asking = false
    @State private var url = ""
    @State private var busy = false
    @State private var trouble: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(feeds) { f in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(f.name)
                            Text(f.url).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                        }
                    }
                    .onDelete { at in
                        feeds.remove(atOffsets: at)
                        Away.feeds = feeds
                    }
                    if feeds.isEmpty {
                        Text("まだ読んでいる予定表はありません。")
                            .foregroundStyle(.secondary).font(.footnote)
                    }
                } header: {
                    Text("読んでいる予定表")
                } footer: {
                    Text("参照のみです。同期先の予定表は更新しません。"
                         + "URL はこの iPhone の中だけに保存します。")
                }
                Section {
                    Button {
                        url = ""
                        asking = true
                    } label: {
                        Label("カレンダーを追加する", systemImage: "plus")
                    }
                } footer: {
                    Text("Google カレンダーの場合は、「設定 → カレンダーの統合 → "
                         + "非公開 URL（iCal 形式）」の URL を入力します。")
                }
            }
            .navigationTitle("カレンダー設定追加")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) { EditButton() }
            }
            .overlay {
                if busy {
                    ZStack {
                        Color.black.opacity(0.25).ignoresSafeArea()
                        VStack(spacing: 10) {
                            ProgressView()
                            Text("取得しています").font(.footnote)
                        }
                        .padding(22)
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
            .alert("カレンダーを追加する", isPresented: $asking) {
                TextField("https://…", text: $url)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                Button("追加する") { add() }
                Button("やめる", role: .cancel) {}
            } message: {
                Text("iCal（.ics）の URL を貼り付けてください。")
            }
            .alert("できません", isPresented: Binding(
                get: { trouble != nil }, set: { if !$0 { trouble = nil } })
            ) { Button("閉じる") {} } message: { Text(trouble ?? "") }
        }
    }

    private func add() {
        // **`webcal://` の URL も受け付ける**（依頼 725）。iCloud の公開カレンダーの共有リンクが
        // この形式のため。読み替えは core の 1 か所で行う（デスクトップ版も同じ処理を呼び出す）。
        let typed = (try? Cian.call("icsurl", ["url": url]))?["url"] as? String ?? url
        guard let u = Clipping.reach(typed) else {
            trouble = "URL の形になっていません"
            return
        }
        busy = true
        Task { @MainActor in
            defer { busy = false }
            do {
                let text = try await Away.fetch(u)
                let name = try Away.check(text)
                feeds.removeAll { $0.url == u.absoluteString }
                feeds.append(Away.Feed(url: u.absoluteString,
                                       name: name.isEmpty ? (u.host ?? "予定表") : name))
                Away.feeds = feeds
            } catch {
                trouble = error.localizedDescription
            }
        }
    }
}
