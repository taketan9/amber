import SwiftUI

/// **カレンダー表示設定**を保存する（依頼 515）。設定する項目は、デスクトップ版の
/// `cmdCalSettings` と同じ 3 つ（表示する予定表・土日の表示・個人カレンダーの色）である。
///
/// 予定表はデスクトップ版と同じキー（`me` / `here:<予定表>` / `away:<名前>`）で区別する。
/// ただし、設定は**この端末の中だけ**に保存する。表示の好みは端末ごとに異なるため、
/// ノートと一緒に同期しない（デスクトップ版も `remember` で端末に保存する）。
@MainActor
enum CalPrefs {
    private static let hideKey = "amber.calHide"
    private static let weekendKey = "amber.calWeekend"
    private static let colorKey = "amber.calHereColor"
    private static let viewKey = "amber.calView"
    /// グループカレンダーの名前（依頼 530）。**デスクトップ版が作成し、iPhone 版は参照のみ。**
    private static let groupKey = "amber.calGroupName"
    /// 表示している範囲（`me` / `group` / `both`）。
    private static let sideKey = "amber.calSide"
    private static let groupIdKey = "amber.calGroupId"
    private static let groupAskedKey = "amber.calGroupAsked"
    private static let tagsKey = "amber.calTagsKnown"
    /// 人のタグごとに選択した色（依頼 749）。**この端末の中だけ**に保存する。
    /// デスクトップ版の `calColors` と同じく、タグの色は家族の間でそろえないため（RQ-C-CAL-07）。
    private static let tagColorsKey = "amber.calTagColors"
    /// 週と日の表に表示する時間帯（依頼 751）。初期設定は 8 時から 19 時で、設定で広げられる。
    private static let hourFromKey = "amber.calHourFrom"
    private static let hourTillKey = "amber.calHourTill"
    /// 予定表ごとの色の**上書き**（依頼 711）。形式は `予定表の名前 → #rrggbb`。
    /// 登録の無い予定表には、iPhone が予定表に設定している色をそのまま使う。
    private static let shelfColorKey = "amber.calShelfColors"

    static var hide: [String] {
        get { UserDefaults.standard.stringArray(forKey: hideKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: hideKey) }
    }
    static var weekend: Bool {
        get { UserDefaults.standard.object(forKey: weekendKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: weekendKey) }
    }
    /// 個人カレンダー（この端末の予定表）の色。空の場合は緑を使う（初期設定・デスクトップ版と同じ）。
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
    /// グループカレンダーの名前（無い場合は空）。**デスクトップ版が作成した予定表を、
    /// iPhone 版は端末のカレンダーを通して参照する。** iPhone に Google のアカウントを
    /// 追加してある場合は、作成した翌日までに iPhone へ同期される。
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
    /// **断った利用者に毎回確認しないため**に記録する。
    static var groupAsked: Bool {
        get { UserDefaults.standard.bool(forKey: groupAskedKey) }
        set { UserDefaults.standard.set(newValue, forKey: groupAskedKey) }
    }

    /// **招待された利用者の端末で、グループカレンダーを見つける**（依頼 538）。
    ///
    /// 作成した端末は名前を保存しているが、**招待された利用者の amber は名前を知らない。**
    /// カレンダーは端末に同期されても、amber はほかの予定表と区別できず、
    /// 絞り込みも色分けも表示できない。名前は固定のため、端末の予定表に
    /// その名前があれば、グループカレンダーとして見つけられる。
    static let groupWord = "ambər グループ"
    static func foundGroup() -> Bool {
        groupName.isEmpty && !groupAsked && Phone.calendars.contains(groupWord)
    }

    /// この端末が読み込んだことのあるタグ（依頼 545・デスクトップ版の `tagsKnown` と同じ）。
    /// **一覧から選択できるように保存する。** 利用者に毎回名前を入力させないため。
    static var tagsKnown: [String] {
        get { UserDefaults.standard.stringArray(forKey: tagsKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: tagsKey) }
    }
    /// タグの色（依頼 545）。デスクトップ版の `tagColor` と同じ五色を、同じ規則で割り当てる。
    /// **色を選択していないタグには、順に色を割り当てる。** 設定を開かなくても、
    /// 色分けされた表を表示するため。`among` は保存した順で、デスクトップ版の `tagOrder` にあたる。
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
    /// **タグの色を返す**（依頼 749）。利用者が選択した色があればその色を返し、
    /// 無い場合は順に割り当てた色を返す。デスクトップ版と同じく、iPhone 版でも色を選択できる。
    static func tagColor(_ t: String) -> String {
        tagColors[t] ?? laneColor(t, among: tagsKnown)
    }

    static func rememberTag(_ t: String) {
        var all = tagsKnown
        guard !t.isEmpty, !all.contains(t) else { return }
        all.append(t)
        tagsKnown = all
    }

    /// **カレンダーを最初に表示する画面にするか**（依頼 697）。
    ///
    /// カレンダーを開いた時点で true にし、「ノートに戻る」をタップした場合のみ false にする。
    /// true の場合は、アプリを開き直したときもカレンダーを表示する。
    /// キーは `amber.` で始める。`cian.` で始まるキーは、変えると設定が消えるものだけに使うため。
    static var stay: Bool {
        get { UserDefaults.standard.bool(forKey: "amber.cal.stay") }
        set { UserDefaults.standard.set(newValue, forKey: "amber.cal.stay") }
    }

    /// 表示している範囲（`me` / `group` / `both`）。**初期設定は両方**（`both`）。
    static var side: String {
        get { UserDefaults.standard.string(forKey: sideKey) ?? "both" }
        set { UserDefaults.standard.set(newValue, forKey: sideKey) }
    }

    /// 予定がグループカレンダーのものかを判定する（依頼 530）。
    ///
    /// **予定表の名前で判定する。** 規則はデスクトップ版の `inGroup` と同じである。
    /// 規則が異なると、同じ予定が端末によって異なる表示になるため。
    static func inGroup(_ s: Calendaring.Slot) -> Bool {
        !groupName.isEmpty && s.isPhone && s.from == groupName
    }

    static var hereTint: Color { Color(hex: hereColor.isEmpty ? "#2f8a52" : hereColor) ?? .green }

    /// 予定表ごとの色の上書き（依頼 711）。形式は `予定表の名前 → #rrggbb`。
    static var shelfColors: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: shelfColorKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: shelfColorKey) }
    }

    /// **iPhone が予定表ごとに設定している色**（依頼 711）。
    ///
    /// **読み込んだ色を保存しておく。** 予定 1 件ごとに EventKit から読み直すと、
    /// 月の表を描画するたびにすべての予定表を読むことになるため。内容を更新するのは、
    /// 月を読み込むときと、設定を閉じたとき（`refreshShelfColors`）である。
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

    /// 予定表を表示する色を返す（`#rrggbb`・決まらない場合は空）。
    ///
    /// **利用者が選択した色を、iPhone が設定している色より優先する。**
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
    /// 予定を表示するかを判定する。非表示にした予定表の予定を除き、
    /// **「自分だけ」／「グループ」の絞り込み**も適用する。
    static func visible(_ s: Calendaring.Slot) -> Bool {
        if hide.contains(key(of: s)) { return false }
        if groupName.isEmpty || side == "both" { return true }
        return side == "group" ? inGroup(s) : !inGroup(s)
    }

    /// 端末の予定表を、画面に表示する行の形にして返す（依頼 705）。
    ///
    /// **行の文字は core が作成する**（`callist`）。デスクトップ版と同じ文字にするため。
    /// 予定表を読み込めない場合（予定表を参照する許可が無い場合など）は、空を返す。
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
                    // **現在の表示色**（依頼 711）。利用者が選択した色、無い場合は
                    // iPhone が設定している色である。設定画面の丸の色に使う。
                    hex: shelfColors[title] ?? (rows.first {
                        $0["title"] as? String == title
                    }?["color"] as? String ?? ""))
        }
    }

    /// **予定に書き込む色の名前を返す**（依頼 713）。
    ///
    /// 作成画面で色が選択されていればその色、選択されていなければ「自分の色」を返す。
    /// 端末の予定表に登録する予定（メモ欄）も、ノートに書く予定（front matter）も、
    /// **この関数だけで色を決める。** 二か所で決めると、同じ操作が行き先によって
    /// 違う色になるため。
    ///
    /// 画面の外に置くのは、総ざらいから呼び出せるようにするためである（依頼 707）。
    static func colorToWrite(chosen: String) -> String {
        if !chosen.isEmpty { return chosen }
        return hereColor.isEmpty ? "" : colorName(hereColor)
    }

    /// **予定の色だけを書き換えたメモ欄を返す**（依頼 712）。`color` が空の場合は
    /// 色の指定を外す。書き換えられない場合は `nil` を返す。
    ///
    /// この処理は画面の中に書かず、ここに置く。画面の中に置くと総ざらいから
    /// 呼び出せず、**書いた内容を、書いた側でそのまま確認する試験**しか作れないため（依頼 707）。
    ///
    /// **現在のタグを必ず渡す。** タグを渡さないと、core は「タグを外した」と
    /// 判断する。その結果、色を変えただけで、誰の予定かを示すタグが同期した全員の
    /// 予定から消えるため（依頼 703）。
    static func recolored(notes: String, tags: [String], color: String) -> String? {
        guard let out = try? Cian.call("caltagset", [
            "notes": notes, "tags": tags, "color": color,
        ]), let text = out["notes"] as? String else { return nil }
        return text
    }

    /// **グループの予定表を設定する**（依頼 698・707）。
    ///
    /// この処理は画面の中に書かず、ここに置く。画面の中に置くと総ざらいから
    /// 呼び出せず、**書いた内容を、書いた側でそのまま確認する試験**しか作れないため。
    ///
    /// `name` が空の場合は「使わない」を意味する。
    static func pickGroup(_ name: String) {
        groupName = name
        // **id を持つのは amber が作成した予定表だけである**（招待と削除に使う）。
        // 利用者が選択した予定表には id が無いため、名前が変わったら id を消す。
        // id を残すと、ほかの予定表を amber が削除できるように表示されるため。
        if groupWord != name { groupId = "" }
        groupAsked = true
        // **選び直したら、絞り込みを「両方」に戻す**（依頼 707）。
        //
        // 絞り込み（`side`）が「グループ」のまま残ると、選択した予定表が空の場合に
        // カレンダーが空になる。ノートに書いた予定はグループ側に表示しない仕組みのため、
        // **ノートの予定も表示されない。** 利用者には、理由の分からない空の画面に見えるため。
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
    /// 予定表の色を表示する行（依頼 711）。**読み込んだ行を保存しておき**、
    /// 色を選び直したときだけ読み直す（`reload`）。描画のたびに読み直すと、
    /// EventKit の読み込みと core の呼び出しが、丸の数だけ増えるため。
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
                // **グループの予定表を、端末にあるものから選ぶ**（依頼 698）。
                //
                // 名前を `ambər グループ` に固定すると、amber が作成した予定表しか
                // グループにできず、**家族で以前から使っている予定表**を選択できないため。
                // amber は名前を保存するだけなので、端末にあるどの予定表でも選択できる。
                //
                // **id は保存しない。** id は amber が作成した予定表だけが持つもので
                // （招待と削除に使う）、利用者が選択した予定表には無い。id が空の場合は、
                // 招待と削除のボタンを表示しない。その操作は Google の画面で行うため。
                Section {
                    Picker("グループの予定表", selection: Binding(
                        get: { group },
                        set: { name in
                            group = name
                            CalPrefs.pickGroup(name)
                            changed()
                        })) {
                        Text("使わない").tag("")
                        // **どれでも選べるままにする**（依頼 698・本人が決めた）。
                        // 参照のみの予定表（祝日・購読しているもの）をグループに選択しても、
                        // 色分けと絞り込みは動作するため。予定の追加だけはできず、
                        // `Phone.add` が「書けません」と表示して断る。
                        //
                        // **名前には、予定表の提供元と、参照のみかどうかを含める**（依頼 705）。
                        // たとえば「ファミリー（iCloud）」「日本の祝日（その他・読むだけ）」である。
                        // 利用者が選択する前に区別できるようにするため。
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
                // **「自分の色」の 1 つで、端末の予定表の予定と自分が作成する予定の両方を塗る**
                // （依頼 702・本人が選んだ）。
                //
                // 自分が作成する予定には、ノートの front matter へ `color:` として色を書き込む。
                // このため、**同期している全員に同じ色で表示される。**
                // 色を分けないのは、必要なのが「誰が作成したか」の色分けのためである。
                // 分けると、自分の予定なのに保存先によって二色になる。
                //
                // **人のタグの色**（依頼 749・本人が「両方作る」を選んだ）。選択できるのは
                // 予定と同じ八色である。選択しない場合は、順に割り当てた色を使う。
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
                // **週と日に表示する時間帯**（依頼 751）。「何時まで」には、
                // 「何時から」より後の時刻だけを表示する。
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
                // **予定表ごとの色**（依頼 711）。
                //
                // **初期設定でも、予定表ごとに色が分かれる。** 丸の色は、iPhone が
                // その予定表に設定している色で、カレンダーアプリに表示される色と同じである。
                // このため、利用者はこの設定を開かなくても予定表を色で区別できる。
                // この設定を開くのは、色を変えたい場合だけである。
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
                                // **iPhone の色に戻すボタンを残す。** 色を選択したあとに
                                // 元の色へ戻せないと、利用者が元の色を復元できないため。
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
            .navigationTitle("カレンダー表示設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
        }
    }
}
