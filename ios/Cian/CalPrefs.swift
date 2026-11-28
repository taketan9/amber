import SwiftUI

/// **カレンダー表示設定**（依頼 515・デスクトップ版の `cmdCalSettings` と同じ3 つ）──
/// どの予定表を出すか・土日を出すか・個人カレンダーの色。
///
/// デスクトップ版と同じ鍵（`me` / `here:<予定表>` / `away:<名前>`）で持つが、**この端末の中だけ**
/// ── 見え方の好みは端末ごとで、ノートと一緒に旅をさせない（デスクトップ版も `remember`）。
@MainActor
enum CalPrefs {
    private static let hideKey = "amber.calHide"
    private static let weekendKey = "amber.calWeekend"
    private static let colorKey = "amber.calHereColor"
    private static let viewKey = "amber.calView"
    /// グループカレンダーの名前（依頼 530）。**デスクトップ版が作り、iPhone は見るだけ。**
    private static let groupKey = "amber.calGroupName"
    /// 何を出しているか ── `me` / `group` / `both`。
    private static let sideKey = "amber.calSide"
    private static let groupIdKey = "amber.calGroupId"
    private static let groupAskedKey = "amber.calGroupAsked"
    private static let tagsKey = "amber.calTagsKnown"
    /// 人のタグごとに選んだ色（依頼 749）。**この端末の中だけ**（デスクトップ版の
    /// `calColors` と同じ ── タグの色は家族の間でそろえない・RQ-C-CAL-07）。
    private static let tagColorsKey = "amber.calTagColors"
    /// 週と日の表に出す時間帯（依頼 751・本人「8から19時を基本として、設定で伸ばせる」）。
    private static let hourFromKey = "amber.calHourFrom"
    private static let hourTillKey = "amber.calHourTill"
    /// 予定表ごとの色の**上書き**（依頼 711）。`予定表の名前 → #rrggbb`。
    /// 入っていない予定表は、iPhone が持っている色をそのまま使う。
    private static let shelfColorKey = "amber.calShelfColors"

    static var hide: [String] {
        get { UserDefaults.standard.stringArray(forKey: hideKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: hideKey) }
    }
    static var weekend: Bool {
        get { UserDefaults.standard.object(forKey: weekendKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: weekendKey) }
    }
    /// 個人カレンダー（この端末の予定表）の色。空なら緑（既定・デスクトップ版と同じ）。
    static var hereColor: String {
        get { UserDefaults.standard.string(forKey: colorKey) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: colorKey) }
    }
    /// 月／週／日（デスクトップ版の `calView` と同じ3 つ）。
    static var view: String {
        get { UserDefaults.standard.string(forKey: viewKey) ?? "month" }
        set { UserDefaults.standard.set(newValue, forKey: viewKey) }
    }

    /// デスクトップ版の `CAL_COLORS` と同じ八色・同じ順（依頼 540）。
    static let colors: [(hex: String, name: String)] = [
        ("#e0669c", "ローズ"), ("#d9a400", "アンバー"), ("#2f8a52", "リーフ"),
        ("#8e5cb3", "バイオレット"), ("#1fa3a3", "シアン"), ("#c0392b", "カーマイン"),
        ("#7a5c3a", "セピア"), ("#5a6b7f", "スレート"),
    ]
    static func colorName(_ hex: String) -> String { colors.first { $0.hex == hex }?.name ?? hex }
    /// グループカレンダーの名前（無ければ空）。**デスクトップ版が作ったものを、iPhone は
    /// 端末のカレンダー越しに見る** ── Google のアカウントが iPhone に足して
    /// あれば、作った翌日には降りてきている。
    static var groupName: String {
        get { UserDefaults.standard.string(forKey: groupKey) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: groupKey) }
    }

    /// グループカレンダーの id（招待の画面を開くのに使う）。
    static var groupId: String {
        get { UserDefaults.standard.string(forKey: groupIdKey) ?? "" }
        set { UserDefaults.standard.set(newValue, forKey: groupIdKey) }
    }

    /// 見つけたグループカレンダーについて、一度訊いたか（依頼 538）。
    /// **断った人に毎回訊かない。**
    static var groupAsked: Bool {
        get { UserDefaults.standard.bool(forKey: groupAskedKey) }
        set { UserDefaults.standard.set(newValue, forKey: groupAskedKey) }
    }

    /// **招待された側が、グループカレンダーを見つける**（依頼 538）。
    ///
    /// 作った端末は名前を憶えているが、**招待された人の amber は何も知らない**
    /// ── カレンダーは端末に降りてくるのに、amber から見ると「よその予定表」と
    /// 見分けが付かず、絞り込みも色分けも出ない。名前が決まっているので、
    /// 端末の予定表にその名前があれば見つけられる。
    static let groupWord = "ambər グループ"
    static func foundGroup() -> Bool {
        groupName.isEmpty && !groupAsked && Phone.calendars.contains(groupWord)
    }

    /// この端末が見たことのあるタグ（依頼 545・デスクトップ版の `tagsKnown` と同じ）。
    /// **選ばせるために憶えておく** ── 毎回名前を打たせない。
    static var tagsKnown: [String] {
        get { UserDefaults.standard.stringArray(forKey: tagsKey) ?? [] }
        set { UserDefaults.standard.set(newValue, forKey: tagsKey) }
    }
    /// そのタグの色（依頼 545・デスクトップ版の `tagColor` と同じ五色・同じ配り方）。
    /// **決めていなければ、順に配る** ── 設定を開かなくても色分けされた表が
    /// 見られるほうがよい。`among` は憶えている順で、デスクトップ版の `tagOrder` にあたる。
    static let laneColors = ["#e0669c", "#d9a400", "#2f8a52", "#8e5cb3", "#1fa3a3"]
    static func laneColor(_ t: String, among all: [String]) -> String {
        let i = all.firstIndex(of: t) ?? 0
        return laneColors[i % laneColors.count]
    }

    /// 週と日の表に出す時間帯の始まり（時・既定 8）。
    static var hourFrom: Int {
        get { UserDefaults.standard.object(forKey: hourFromKey) as? Int ?? 8 }
        set { UserDefaults.standard.set(newValue, forKey: hourFromKey) }
    }
    /// 週と日の表に出す時間帯の終わり（時・既定 19）。
    static var hourTill: Int {
        get { UserDefaults.standard.object(forKey: hourTillKey) as? Int ?? 19 }
        set { UserDefaults.standard.set(newValue, forKey: hourTillKey) }
    }

    /// 人のタグごとに選んだ色（依頼 749）。
    static var tagColors: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: tagColorsKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: tagColorsKey) }
    }
    /// **そのタグの色**（依頼 749）── 選んであればそれ、無ければ今までどおり順に配る。
    /// 前は iPhone 版で選ぶ道が無く、いつも順に配った色だった（デスクトップ版は選べた）。
    static func tagColor(_ t: String) -> String {
        tagColors[t] ?? laneColor(t, among: tagsKnown)
    }

    static func rememberTag(_ t: String) {
        var all = tagsKnown
        guard !t.isEmpty, !all.contains(t) else { return }
        all.append(t)
        tagsKnown = all
    }

    /// **カレンダーを既定の画面にしておくか**（依頼 697・本人「一度カレンダーに
    /// 遷移したら、意図的にノートに戻る を押下しない限り カレンダーをデフォルト
    /// 表示にしてほしい」）。
    ///
    /// カレンダーを開いた時点で立ち、「ノートに戻る」を押したときだけ倒れる。
    /// アプリを開き直したときも、立っていればカレンダーから始まる。
    /// 鍵は `amber.` で始める ── `cian.` は消えると困るものだけ。
    static var stay: Bool {
        get { UserDefaults.standard.bool(forKey: "amber.cal.stay") }
        set { UserDefaults.standard.set(newValue, forKey: "amber.cal.stay") }
    }

    /// 何を出しているか（`me` / `group` / `both`）。**既定は両方**。
    static var side: String {
        get { UserDefaults.standard.string(forKey: sideKey) ?? "both" }
        set { UserDefaults.standard.set(newValue, forKey: sideKey) }
    }

    /// その予定は、グループカレンダーのものか（依頼 530）。
    ///
    /// **予定表の名前で当てる** ── デスクトップ版の `inGroup` とまったく同じ決まり。
    /// ここがデスクトップ版とずれると、同じ予定が端末によって違う顔をする。
    static func inGroup(_ s: Calendaring.Slot) -> Bool {
        !groupName.isEmpty && s.isPhone && s.from == groupName
    }

    static var hereTint: Color { Color(hex: hereColor.isEmpty ? "#2f8a52" : hereColor) ?? .green }

    /// 予定表ごとの色の上書き（依頼 711）。`予定表の名前 → #rrggbb`。
    static var shelfColors: [String: String] {
        get { UserDefaults.standard.dictionary(forKey: shelfColorKey) as? [String: String] ?? [:] }
        set { UserDefaults.standard.set(newValue, forKey: shelfColorKey) }
    }

    /// **iPhone が持っている、予定表ごとの色**（依頼 711）。
    ///
    /// **憶えておく。** 予定一つごとに EventKit を数え直すと、月の表を
    /// 描くたびに予定表ぜんぶを走ることになる。中身を入れ直すのは、
    /// 月を読み込むときと、設定を閉じたとき（`refreshShelfColors`）。
    private static var osColors: [String: String] = [:]

    /// 予定表の色を読み直す。
    static func refreshShelfColors() {
        var out: [String: String] = [:]
        for r in Phone.shelves {
            guard let title = r["title"] as? String, !title.isEmpty else { continue }
            let hex = r["color"] as? String ?? ""
            if !hex.isEmpty { out[title] = hex }
        }
        osColors = out
    }

    /// その予定表を何色で塗るか（`#rrggbb`・決まらなければ空）。
    ///
    /// **人が選んだものが、iPhone の色より強い。**
    static func shelfHex(_ title: String) -> String {
        if title.isEmpty { return "" }
        if let mine = shelfColors[title], !mine.isEmpty { return mine }
        return osColors[title] ?? ""
    }

    /// その予定はどの予定表のものか（デスクトップ版の `whoOf` と同じ鍵）。
    static func key(of s: Calendaring.Slot) -> String {
        if s.kind == "away" { return "away:" + s.from }
        if s.kind == "here" { return "here:" + s.from }
        return "me"
    }
    /// 出すか。引っ込めた予定表を落とし、**自分だけ／グループの絞り込み**も効かせる。
    static func visible(_ s: Calendaring.Slot) -> Bool {
        if hide.contains(key(of: s)) { return false }
        if groupName.isEmpty || side == "both" { return true }
        return side == "group" ? inGroup(s) : !inGroup(s)
    }

    /// 端末の予定表を、画面に出す一行まで組んだもの（依頼 705）。
    ///
    /// **組むのは core**（`callist`）── デスクトップ版と同じ字にする。
    /// 読めなければ空を返す（予定表を読む許可が無いときなど）。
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
                    // **いま塗られている色**（依頼 711）── 人が選んだもの、
                    // 無ければ iPhone が持っているもの。設定で丸に出す。
                    hex: shelfColors[title] ?? (rows.first {
                        $0["title"] as? String == title
                    }?["color"] as? String ?? ""))
        }
    }

    /// **この予定に書き込む色の名前**（依頼 713）。
    ///
    /// 作る画面で選ばれていればそれ、選ばれていなければ「自分の色」。
    /// 端末の予定表に入る予定（メモ欄）も、ノートに書く予定（前書き）も、
    /// **ここ一つから取る** ── 二か所で決めると、同じ操作が行き先によって
    /// 違う色になる。
    ///
    /// 画面の外に置くのは、総ざらいから呼べるようにするため（依頼 707）。
    static func colorToWrite(chosen: String) -> String {
        if !chosen.isEmpty { return chosen }
        return hereColor.isEmpty ? "" : colorName(hereColor)
    }

    /// **その予定だけの色を書き換えたメモ欄**（依頼 712）。`color` が空なら
    /// やめる。書けなければ `nil`。
    ///
    /// 画面の中に書かず、ここに置く ── 画面の閉じたところに置くと、
    /// 総ざらいから呼べず、**書いたことを書いたまま確かめる段**しか作れない
    /// （依頼 707 で踏んだ）。
    ///
    /// **いまのタグを渡すのが肝。** 渡さないと core は「タグをやめた」と
    /// 読み、色を変えただけで、だれの用事かが同期した全員から消える
    /// （依頼 703 の註に書いてあった罠）。
    static func recolored(notes: String, tags: [String], color: String) -> String? {
        guard let out = try? Cian.call("caltagset", [
            "notes": notes, "tags": tags, "color": color,
        ]), let text = out["notes"] as? String else { return nil }
        return text
    }

    /// **グループの予定表を選ぶ**（依頼 698・707）。
    ///
    /// 画面の中に書かず、ここに置く ── 画面の閉じたところに置くと、
    /// 総ざらいから呼べず、**書いたことを書いたまま確かめる段**しか作れない。
    ///
    /// `name` が空なら「使わない」。
    static func pickGroup(_ name: String) {
        groupName = name
        // **id は amber が作った予定表のものだけ**（招待と削除に使う）。
        // 人が選んだ予定表には無いので、違う名前になったら捨てる ──
        // 残すと、よその予定表を amber が消せるように見える。
        if groupWord != name { groupId = "" }
        groupAsked = true
        // **選び直したら、絞り込みを「両方」に戻す**（依頼 707・2026-10-31）。
        //
        // 「グループを作る」を押した日に `side` が「グループ」で憶えられ、
        // **予定表を選び直しても戻らなかった。** 選んだ予定表が空だと
        // カレンダーが空になり、しかもノートに書いた予定はグループ側に
        // 出ない作りなので**それも全部消える** ── 理由の分からない空の
        // 画面になる。本人が「お互いの予定が見れない」と言った日の形がこれ。
        side = "both"
    }

    /// 出し入れできる予定表の一覧（デスクトップ版の `calSources` と同じ並び）。
    static func sources() -> [(key: String, name: String)] {
        var out: [(key: String, name: String)] = [("me", "自分のノート（日付を書いたノート）")]
        for r in shelfRows() { out.append((r.key, r.name)) }
        for f in Away.feeds { out.append(("away:" + f.name, f.name + "（カレンダー設定追加で足したもの）")) }
        // 隠しているのに一覧に無いもの（もう無い予定表）も出す ── 戻せないと困る。
        for k in hide where !out.contains(where: { $0.key == k }) {
            out.append((k, String(k.drop(while: { $0 != ":" }).dropFirst())))
        }
        return out
    }
}

/// カレンダー表示設定の紙。
struct CalSettings: View {
    /// 変えたら呼ぶ（表を描き直す）。
    let changed: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var hide = CalPrefs.hide
    @State private var weekend = CalPrefs.weekend
    @State private var color = CalPrefs.hereColor
    /// タグの色を選んだら描き直すための数（`CalPrefs.tagColors` は `@State` ではない）。
    @State private var tagTick = 0
    @State private var hourFrom = CalPrefs.hourFrom
    @State private var hourTill = CalPrefs.hourTill
    @State private var group = CalPrefs.groupName
    /// 予定表の色を出す行（依頼 711）。**憶えておく** ── 色を選び直した
    /// ときだけ数え直す（`reload`）。描くたびに数えると、EventKit を走って
    /// core を叩く往復が、丸の数だけ増える。
    @State private var shelves = CalPrefs.shelfRows()

    /// 予定表の色を選び直したあと、丸の色を描き直す。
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
                    Text("出す予定表")
                } footer: {
                    Text("切ったものは表から消えるだけで、予定そのものは消えません")
                }
                Section {
                    Toggle("土日表示", isOn: Binding(get: { weekend }, set: { weekend = $0; CalPrefs.weekend = $0; changed() }))
                } footer: {
                    Text(weekend ? "" : "月〜金だけ出しています")
                }
                // **グループの予定表を、端末にあるものから選ぶ**（依頼 698・本人
                // 「最初に設定をして、選択するような形にできないかな」）。
                //
                // いままで名前は `ambər グループ` 固定で、選ぶ道が無かった ──
                // amber が作ったものしかグループになれず、**前から家族で使って
                // いる予定表**を指せなかった。名前は憶えるだけなので、端末に
                // ある予定表のどれでも指せる。
                //
                // **id は持たない。** あれは amber が作ったときだけ分かるもので
                // （招待と削除に使う）、人が選んだ予定表には無い。空にしておけば、
                // 招待と削除の口は出ない ── そこは Google の画面の仕事。
                Section {
                    Picker("グループの予定表", selection: Binding(
                        get: { group },
                        set: { name in
                            group = name
                            CalPrefs.pickGroup(name)
                            changed()
                        })) {
                        Text("使わない").tag("")
                        // **どれでも選べるまま**（依頼 698・本人が 2026-10-31 に
                        // 決めた）。読むだけの予定表（祝日・購読しているもの）を
                        // グループに指すのは、ちゃんと意味がある ── 色分けと
                        // 絞り込みは効く。効かないのは予定を足すところだけで、
                        // そこは「書けません」と正しく断る（`Phone.add`）。
                        //
                        // **名前には出どころと、読むだけかどうかが入る**
                        // （依頼 705）── 「ファミリー（iCloud）」
                        // 「日本の祝日（その他・読むだけ）」。選ぶ前に分かる。
                        ForEach(CalPrefs.shelfRows(), id: \.key) {
                            Text($0.name).tag($0.title)
                        }
                    }
                } header: {
                    Text("グループ")
                } footer: {
                    Text(group.isEmpty
                         ? "家族やグループと分け合う予定表を選ぶと、その予定が色分けされ、「自分だけ／グループ」で絞り込めます"
                         : "「\(group)」の予定を、グループの予定として扱います")
                }
                // **「自分の色」一つで両方を塗る**（依頼 702・本人が乙を選んだ）。
                //
                // 前は「個人カレンダーの色」で、端末の予定表から来た予定だけを
                // 塗っていた。いまは**自分が作る予定の色**でもあり、作るときに
                // ノートの前書きへ `color:` として書き込む ── だから
                // **同期している全員に、同じ色で見える**。
                // 分けなかったのは、欲しいのが「誰が作ったか」の色分けだから
                // （分けると、自分の予定なのに出どころで二色になる）。
                // **人のタグの色**（依頼 749・本人が「両方作る」を選んだ）。選べるのは
                // 予定と同じ八色。選ばなければ、今までどおり順に配った色。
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
                // **週と日に出す時間帯**（依頼 751）。始まりより後だけを終わりに出す。
                Section {
                    Picker("何時から", selection: Binding(get: { hourFrom }, set: {
                        hourFrom = $0; CalPrefs.hourFrom = $0
                        if hourTill <= $0 { hourTill = $0 + 1; CalPrefs.hourTill = $0 + 1 }
                        changed()
                    })) { ForEach(0..<23, id: \.self) { Text("\($0)時").tag($0) } }
                    Picker("何時まで", selection: Binding(get: { hourTill }, set: {
                        hourTill = $0; CalPrefs.hourTill = $0; changed()
                    })) { ForEach((hourFrom + 1)...24, id: \.self) { Text("\($0)時").tag($0) } }
                } header: { Text("週と日に出す時間帯") } footer: {
                    Text("狭いほど一つ一つが読みやすくなります。時間帯の外の予定は、上か下の端に出ます。")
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
                // **予定表ごとの色**（依頼 711）。本人が奥さんの予定表と
                // 同期できた日に言った ──「全部同じ色に見えるな・・・。
                // 各カレンダーの色をセットできるようにすると、僕と妻の
                // カレンダーの色を分けれるよね？」
                //
                // **はじめから分かれている。** 丸に出ている色は iPhone が
                // その予定表に持っている色で、カレンダーアプリで見えている
                // ものと同じ ── ここを一度も開かなくても分かれる。
                // 開くのは、気に入らない色を変えたいときだけ。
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
                                // **iPhone の色に戻す道を残す。** 選んだあとに
                                // 「元はどうだったか」へ帰れないのは事故。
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
                        Text("はじめは iPhone が持っている色で塗ります（カレンダーアプリと同じ色）。予定そのものに色を指しているものは、そちらが優先されます")
                    }
                }
            }
            .navigationTitle("カレンダー表示設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } } }
        }
    }
}
