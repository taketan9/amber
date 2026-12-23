import SwiftUI

/// カレンダー表示設定を保存する（依頼 515）。予定表を区別するキーは、デスクトップ版と同じである。
/// 表示の好みは端末ごとに異なるため、iPhone の中だけに保存し、ノートと一緒に同期しない。
@MainActor
enum CalPrefs {
    private static let hideKey = "amber.calHide"
    private static let weekendKey = "amber.calWeekend"
    private static let colorKey = "amber.calHereColor"
    private static let viewKey = "amber.calView"
    /// グループカレンダーの名前（依頼 530）。
    private static let groupKey = "amber.calGroupName"
    /// 表示している範囲（`me` / `group` / `both`）。
    private static let sideKey = "amber.calSide"
    private static let groupIdKey = "amber.calGroupId"
    private static let groupAskedKey = "amber.calGroupAsked"
    private static let tagsKey = "amber.calTagsKnown"
    /// 人のタグごとに選択した色（依頼 749）。iPhone の中だけに保存する（デスクトップ版の `calColors` と同じ）。
    /// タグの色は、家族の間でそろえないため（RQ-C-CAL-07）。
    private static let tagColorsKey = "amber.calTagColors"
    /// 週と日の表に表示する時間帯（依頼 751）。初期設定は 8 時から 19 時で、設定で広げられる。
    private static let hourFromKey = "amber.calHourFrom"
    private static let hourTillKey = "amber.calHourTill"
    /// 予定表ごとに利用者が選択した色（依頼 711）。形式は `予定表の名前 → #rrggbb` とする。
    /// 登録の無い予定表には、iPhone が予定表に設定している色を使う。
    private static let shelfColorKey = "amber.calShelfColors"

    static var hide: [String] {
        get { UserDefaults.standard.stringArray(forKey: hideKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: hideKey) }
    }
    static var weekend: Bool {
        get { UserDefaults.standard.object(forKey: weekendKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: weekendKey) }
    }
    /// 「自分の色」。空の場合は緑を使う（初期設定・デスクトップ版と同じ）。
    static var hereColor: String {
        get { UserDefaults.standard.string(forKey: colorKey) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: colorKey) }
    }
    /// 表示の単位。月・週・日の 3 つで、デスクトップ版の `calView` と同じ。
    static var view: String {
        get { UserDefaults.standard.string(forKey: viewKey) ?? "month" }
        set { UserDefaults.standard.set(newValue, forKey: viewKey) }
    }

    /// 選択できる八色。デスクトップ版の `CAL_COLORS` と同じ色を同じ順に並べる（依頼 540）。
    static let colors: [(hex: String, name: String)] = [
        ("#e0669c", "ローズ"), ("#d9a400", "アンバー"), ("#2f8a52", "リーフ"),
        ("#8e5cb3", "バイオレット"), ("#1fa3a3", "シアン"), ("#c0392b", "カーマイン"),
        ("#7a5c3a", "セピア"), ("#5a6b7f", "スレート"),
    ]
    static func colorName(_ hex: String) -> String { colors.first { $0.hex == hex }?.name ?? hex }
    /// グループカレンダーの名前（無い場合は空）。同じ名前の予定表を、iPhone の予定表から参照する。
    /// デスクトップ版で作成した場合は、Google のアカウントを通して iPhone に同期される。
    static var groupName: String {
        get { UserDefaults.standard.string(forKey: groupKey) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: groupKey) }
    }

    /// グループカレンダーの id。招待の画面を開く際に使う。
    static var groupId: String {
        get { UserDefaults.standard.string(forKey: groupIdKey) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: groupIdKey) }
    }

    /// 見つけたグループカレンダーを使うかどうかを、一度確認したか（依頼 538）。
    /// 断った利用者に、カレンダーを開くたびに確認しないため。
    static var groupAsked: Bool {
        get { UserDefaults.standard.bool(forKey: groupAskedKey) }
        set { UserDefaults.standard.set(newValue, forKey: groupAskedKey) }
    }

    /// 招待された利用者の iPhone に、グループカレンダーがあるかを名前で調べる（依頼 538）。
    /// 招待された利用者の amber には名前が保存されておらず、ほかの予定表と区別できないため。
    static let groupWord = "ambər グループ"
    static func foundGroup() -> Bool {
        groupName.isEmpty && !groupAsked && Phone.calendars.contains(groupWord)
    }

    /// 読み込んだことのあるタグの一覧（依頼 545・デスクトップ版の `tagsKnown` と同じ）。
    /// 予定を登録するときに、名前を入力せずに選択できるように保存する。
    static var tagsKnown: [String] {
        get { UserDefaults.standard.stringArray(forKey: tagsKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: tagsKey) }
    }
    /// 色を選択していないタグに、五色を順に割り当てる（依頼 545・デスクトップ版の `tagColor` と同じ）。
    /// `among` はタグを保存した順の一覧で、デスクトップ版の `tagOrder` にあたる。
    static let laneColors = ["#e0669c", "#d9a400", "#2f8a52", "#8e5cb3", "#1fa3a3"]
    static func laneColor(_ t: String, among all: [String]) -> String {
        let i = all.firstIndex(of: t) ?? 0
        return laneColors[i % laneColors.count]
    }

    /// 週と日の表に表示する時間帯の始まり（時・初期設定は 8）。
    static var hourFrom: Int {
        get { UserDefaults.standard.object(forKey: hourFromKey) as? Int ?? 8 }
        set { UserDefaults.standard.set(newValue, forKey: hourFromKey) }
    }
    /// 週と日の表に表示する時間帯の終わり（時・初期設定は 19）。
    static var hourTill: Int {
        get { UserDefaults.standard.object(forKey: hourTillKey) as? Int ?? 19 }
        set { UserDefaults.standard.set(newValue, forKey: hourTillKey) }
    }

    /// 人のタグごとに選択した色（依頼 749）。
    static var tagColors: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: tagColorsKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: tagColorsKey) }
    }
    /// タグの色を返す（依頼 749）。利用者が選択した色が無い場合は、順に割り当てた色を返す。
    static func tagColor(_ t: String) -> String {
        tagColors[t] ?? laneColor(t, among: tagsKnown)
    }

    static func rememberTag(_ t: String) {
        var all = tagsKnown
        guard !t.isEmpty, !all.contains(t) else { return }
        all.append(t)
        tagsKnown = all
    }

    /// カレンダーを起動時の画面にするか（依頼 697）。
    /// カレンダーを開くと true になり、「ノートに戻る」をタップすると false になる。
    static var stay: Bool {
        get { UserDefaults.standard.bool(forKey: "amber.cal.stay") }
        set { UserDefaults.standard.set(newValue, forKey: "amber.cal.stay") }
    }

    /// 表示している範囲（`me` / `group` / `both`）。初期設定は `both`（両方）とする。
    static var side: String {
        get { UserDefaults.standard.string(forKey: sideKey) ?? "both" }
        set { UserDefaults.standard.set(newValue, forKey: sideKey) }
    }

    /// 予定がグループカレンダーのものかを、予定表の名前で判定する（依頼 530・デスクトップ版の `inGroup` と同じ）。
    static func inGroup(_ s: Calendaring.Slot) -> Bool {
        !groupName.isEmpty && s.isPhone && s.from == groupName
    }

    static var hereTint: Color { Color(hex: hereColor.isEmpty ? "#2f8a52" : hereColor) ?? .green }

    /// 予定表ごとの色の上書き（依頼 711）。形式は `予定表の名前 → #rrggbb`。
    static var shelfColors: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: shelfColorKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: shelfColorKey) }
    }

    /// iPhone が予定表ごとに設定している色（依頼 711）。予定を読み込むときと設定を変えたときに更新する。
    /// 予定1件ごとに EventKit から読み直すと、描画のたびにすべての予定表を読むため、保存して使う。
    private static var osColors: [String: String] = [:]

    /// 予定表の色を EventKit から読み直す。
    static func refreshShelfColors() {
        var out: [String: String] = [:]
        for r in Phone.shelves {
            guard let title = r["title"] as? String, !title.isEmpty else { continue }
            let hex = r["color"] as? String ?? ""
            if !hex.isEmpty { out[title] = hex }
        }
        osColors = out
    }

    /// 予定表の色を返す（`#rrggbb`・決まらない場合は空）。
    /// 利用者が選択した色を、iPhone が設定している色より優先する。
    static func shelfHex(_ title: String) -> String {
        if title.isEmpty { return "" }
        if let mine = shelfColors[title], !mine.isEmpty { return mine }
        return osColors[title] ?? ""
    }

    /// 予定がどの予定表のものかを、デスクトップ版の `whoOf` と同じキーで返す。
    static func key(of s: Calendaring.Slot) -> String {
        if s.kind == "away" { return "away:" + s.from }
        if s.kind == "here" { return "here:" + s.from }
        return "me"
    }
    /// 予定を表示するかを判定する。非表示にした予定表と、「自分だけ」「グループ」の絞り込みを確認する。
    static func visible(_ s: Calendaring.Slot) -> Bool {
        if hide.contains(key(of: s)) { return false }
        if groupName.isEmpty || side == "both" { return true }
        return side == "group" ? inGroup(s) : !inGroup(s)
    }

    /// iPhone の予定表の一覧を、設定画面の行の形で返す（依頼 705）。行の文字は core の `callist` が作成する。
    /// 予定表を読み込めない場合（参照の許可が無い場合など）は、空の一覧を返す。
    static func shelfRows() -> [(key: String, title: String, name: String, writable: Bool, hex: String)] {
        let rows = Phone.shelves
        guard !rows.isEmpty,
              let out = try? Cian.call("callist", ["rows": rows, "group": groupName]),
              let got = out["rows"] as? [[String: Any]]
        else { return [] }
        return got.map { r in
            let title = r["title"] as? String ?? ""
            return (key: r["key"] as? String ?? "",
                    title: title,
                    name: r["name"] as? String ?? "",
                    writable: r["writable"] as? Bool ?? false,
                    // 現在の表示色（依頼 711）。利用者が選択した色、無い場合は iPhone が設定している色とする。
                    hex: shelfColors[title] ?? (rows.first {
                        $0["title"] as? String == title
                    }?["color"] as? String ?? ""))
        }
    }

    /// 予定に書き込む色の名前を返す（依頼 713）。色が選択されていない場合は「自分の色」を返す。
    /// 予定表の予定とノートの予定の両方で使う。総ざらいから呼び出せるように、画面の外に置く（依頼 707）。
    static func colorToWrite(chosen: String) -> String {
        if !chosen.isEmpty { return chosen }
        return hereColor.isEmpty ? "" : colorName(hereColor)
    }

    /// 予定の色だけを書き換えたメモ欄を返す（依頼 712）。`color` が空の場合は、色の指定を外す。
    /// 現在のタグも渡す。渡さないと core がタグを外し、だれの用事かが分からなくなるため（依頼 703）。
    static func recolored(notes: String, tags: [String], color: String) -> String? {
        guard let out = try? Cian.call("caltagset", [
            "notes": notes, "tags": tags, "color": color,
        ]), let text = out["notes"] as? String else { return nil }
        return text
    }

    /// グループの予定表を設定する（依頼 698・707）。`name` が空の場合は「使わない」を表す。
    static func pickGroup(_ name: String) {
        groupName = name
        // amber が作成した予定表でない場合は、招待と削除に使う id を消す。
        // 残すと、利用者が選択したほかの予定表に、削除のボタンが表示されるため。
        if groupWord != name { groupId = "" }
        groupAsked = true
        // グループの予定表を選び直したら、絞り込みを「両方」に戻す（依頼 707）。
        // 「グループ」のまま残すと、選択した予定表が空の場合に、ノートの予定も表示されないため。
        side = "both"
    }

    /// 表示・非表示を切り替えられる予定表の一覧（デスクトップ版の `calSources` と同じ並び）。
    static func sources() -> [(key: String, name: String)] {
        var out: [(key: String, name: String)] = [("me", "自分のノート（日付を書いたノート）")]
        for r in shelfRows() { out.append((r.key, r.name)) }
        for f in Away.feeds { out.append(("away:" + f.name, f.name + "（「カレンダー設定追加」で追加したもの）")) }
        // 非表示にしたまま一覧から消えた予定表（削除された予定表）も表示する。
        // 表示しないと、利用者が非表示を解除できないため。
        for k in hide where !out.contains(where: { $0.key == k }) {
            out.append((k, String(k.drop(while: { $0 != ":" }).dropFirst())))
        }
        return out
    }
}

/// カレンダー表示設定の画面（シート）。
struct CalSettings: View {
    /// 設定を変更したら呼び出す（呼び出し元が表を描画し直す）。
    let changed: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var hide = CalPrefs.hide
    @State private var weekend = CalPrefs.weekend
    @State private var color = CalPrefs.hereColor
    /// タグの色を選択したあとに描画し直すための数。`CalPrefs.tagColors` は `@State` ではないため。
    @State private var tagTick = 0
    @State private var hourFrom = CalPrefs.hourFrom
    @State private var hourTill = CalPrefs.hourTill
    @State private var group = CalPrefs.groupName
    /// 予定表の色を表示する行（依頼 711）。読み込んだ行を保存し、色を選び直したときだけ `reload` で読み直す。
    /// 描画のたびに読み直すと、EventKit の読み込みと core の呼び出しが増えるため。
    @State private var shelves = CalPrefs.shelfRows()

    /// 予定表の色を選び直したあと、丸の色を描画し直す。
    private func reload() {
        shelves = CalPrefs.shelfRows()
        changed()
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(CalPrefs.sources(), id: \.key) { s in
                        Toggle(s.name, isOn: Binding(
                            get: { !hide.contains(s.key) },
                            set: { on in
                                if on { hide.removeAll { $0 == s.key } } else if !hide.contains(s.key) { hide.append(s.key) }
                                CalPrefs.hide = hide
                                changed()
                            }))
                    }
                } header: {
                    Text("表示する予定表")
                } footer: {
                    Text("オフにした予定表は表に表示されなくなるだけで、予定は削除されません")
                }
                Section {
                    Toggle("土日表示", isOn: Binding(get: { weekend }, set: { weekend = $0; CalPrefs.weekend = $0; changed() }))
                } footer: {
                    Text(weekend ? "" : "月〜金のみ表示しています")
                }
                groupSection
                // 週と日の表に表示する時間帯（依頼 751）。「何時まで」には、「何時から」より後の時刻だけを表示する。
                Section {
                    Picker("何時から", selection: Binding(get: { hourFrom }, set: {
                        hourFrom = $0; CalPrefs.hourFrom = $0
                        if hourTill <= $0 { hourTill = $0 + 1; CalPrefs.hourTill = $0 + 1 }
                        changed()
                    })) { ForEach(0..<23, id: \.self) { Text("\($0)時").tag($0) } }
                    Picker("何時まで", selection: Binding(get: { hourTill }, set: {
                        hourTill = $0; CalPrefs.hourTill = $0; changed()
                    })) { ForEach((hourFrom + 1)...24, id: \.self) { Text("\($0)時").tag($0) } }
                } header: { Text("週と日に表示する時間帯") } footer: {
                    Text("狭くするほど、予定が1件ずつ読みやすくなります。時間帯の外の予定は、上端か下端に表示されます。")
                }
                colorSection
            }
            .navigationTitle("カレンダー表示設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
        }
    }

    /// グループの予定表と、人のタグの色の区画。
    @ViewBuilder
    private var groupSection: some View {
        // グループの予定表を、iPhone にある予定表から選択する（依頼 698）。
        // amber が作成した予定表だけでなく、家族で以前から使っている予定表も選択できるようにするため。
        Section {
            Picker("グループの予定表", selection: Binding(
                get: { group },
                set: { name in
                    group = name
                    CalPrefs.pickGroup(name)
                    changed()
                })) {
                Text("使わない").tag("")
                // 参照のみの予定表（祝日など）も選択できる（依頼 698）。色分けと絞り込みは動作し、予定の追加だけ失敗する。
                // 名前には、選択する前に区別できるように、提供元と参照のみかどうかを含める（依頼 705）。
                ForEach(CalPrefs.shelfRows(), id: \.key) {
                    Text($0.name).tag($0.title)
                }
            }
        } header: {
            Text("グループ")
        } footer: {
            Text(group.isEmpty
                 ? "家族やグループと共有する予定表を選択すると、その予定表の予定が色分けされ、「自分だけ／グループ」で絞り込めます"
                 : "「\(group)」の予定を、グループの予定として扱います")
        }
        // 人のタグの色を、予定と同じ八色から選択する（依頼 749）。選択しない場合は、順に割り当てた色を使う。
        if !CalPrefs.tagsKnown.isEmpty {
            Section("人のタグの色") {
                ForEach(CalPrefs.tagsKnown, id: \.self) { t in
                    Menu {
                        ForEach(CalPrefs.colors, id: \.hex) { c in
                            Button(c.name) {
                                var all = CalPrefs.tagColors
                                all[t] = c.hex
                                CalPrefs.tagColors = all
                                tagTick += 1
                                changed()
                            }
                        }
                    } label: {
                        HStack {
                            Circle().fill(Color(hex: CalPrefs.tagColor(t)) ?? .gray).frame(width: 14, height: 14)
                            Text("#" + t).foregroundStyle(.primary)
                            Spacer()
                            Text(CalPrefs.colorName(CalPrefs.tagColor(t))).foregroundStyle(.secondary)
                        }
                    }
                    .id("\(t)-\(tagTick)")
                }
            }
        }
    }

    /// 自分の色の区画。
    @ViewBuilder
    private var colorSection: some View {
        Section("自分の色") {
            ForEach(CalPrefs.colors, id: \.hex) { c in
                Button {
                    color = c.hex
                    CalPrefs.hereColor = c.hex
                    changed()
                } label: {
                    HStack {
                        Circle().fill(Color(hex: c.hex) ?? .gray).frame(width: 14, height: 14)
                        Text(c.name).foregroundStyle(.primary)
                        Spacer()
                        if c.hex == (color.isEmpty ? "#2f8a52" : color) { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                }
            }
        }
        // 予定表ごとの色を選択する（依頼 711）。
        // 初期設定の色は、iPhone が予定表に設定している色で、カレンダーアプリの色と同じである。
        if !shelves.isEmpty {
            Section {
                ForEach(shelves, id: \.key) { r in
                    Menu {
                        ForEach(CalPrefs.colors, id: \.hex) { c in
                            Button {
                                var all = CalPrefs.shelfColors
                                all[r.title] = c.hex
                                CalPrefs.shelfColors = all
                                reload()
                            } label: { Text(c.name) }
                        }
                        Divider()
                        // 選択した色を取り消し、iPhone が予定表に設定している色に戻す。
                        Button("iPhone の色にもどす") {
                            var all = CalPrefs.shelfColors
                            all[r.title] = nil
                            CalPrefs.shelfColors = all
                            reload()
                        }
                    } label: {
                        HStack {
                            Circle().fill(Color(hex: r.hex) ?? .secondary)
                                .frame(width: 14, height: 14)
                            Text(r.title).foregroundStyle(.primary)
                            Spacer()
                            if CalPrefs.shelfColors[r.title] != nil {
                                Text("選んだ色").font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
            } header: {
                Text("予定表の色")
            } footer: {
                Text("初期設定では、iPhone が予定表に設定している色で表示します（カレンダーアプリと同じ色）。予定に色を指定している場合は、予定の色を優先します")
            }
        }
    }
}
