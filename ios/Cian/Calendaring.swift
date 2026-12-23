import SwiftUI

/// カレンダーの画面（依頼 454）。予定を月・週・日の表に並べ、予定の修正と登録の画面も開く。
/// ノートの予定を集める処理は core の `month` で、デスクトップ版と同じである。
struct Calendaring: View {
    @ObservedObject var store: NotesStore
    /// タップされたノートを開く処理（一覧の画面が担当する）。
    let open: (Note) -> Void
    @Environment(\.dismiss) private var dismiss

    /// 予定そのものの始まりと終わり（依頼 754）。`first` は、繰り返しの予定の回を指定する日にも使う。
    /// 日をまたぐ予定では `Slot.day` が二日目以降の日になるため、修正の画面には `Span` を渡す。
    struct Span: Hashable {
        let first: String
        let firstAt: String
        let last: String
        let lastAt: String
        let allDay: Bool
    }

    struct Slot: Identifiable, Hashable {
        let day: String
        let at: String?
        let title: String
        /// ほかの予定表から読んだ予定には、開くノートが無い。
        let path: String
        let kind: String
        /// ほかの予定表の予定の場所と、予定が属する予定表の名前。
        var place: String = ""
        var from: String = ""
        /// 予定のメモ欄（依頼 547）。だれの用事かは、メモ欄の最後の行に書く。
        var notes: String = ""
        /// メモ欄から読み取った、だれの用事か。読み取るのは core（`caltag`）である。
        var tags: [String] = []
        /// 予定に付けた色の名前（依頼 702・前書きの `color:`）。空の場合は、予定表の色を使う。
        var color: String = ""
        /// core（`caltint`）が決めた表示色の種類と、`#rrggbb` の値（依頼 711）。予定を読み込むときに決める。
        /// 月の表は再描画が多く、表示のたびに core を呼び出すと、予定の数だけ呼び出しが発生するため。
        var paint: String = ""
        var paintHex: String = ""
        /// 終わりの時刻（`HH:mm`）。同じ日のうちに終わる予定だけが持つ（依頼 751）。
        /// 週と日の表で予定の長さを表す。無い場合は、デスクトップ版と同じく三十分として表示する。
        var to: String? = nil
        /// 予定そのものの始まりと終わり（依頼 754）。iPhone の予定表の予定だけが持つ。
        var span: Span? = nil
        var id: String { day + (at ?? "") + path + kind + title }
        var isPlan: Bool { kind != "note" }
        var isAway: Bool { kind == "away" }
        /// iPhone の予定表の予定か。iPhone の予定表の予定は、amber から修正できる。
        var isPhone: Bool { kind == "here" }
        /// 開くノートを持たない予定か（ほかの予定表と、iPhone の予定表の予定）。
        var noNote: Bool { kind == "away" || kind == "here" }
    }

    /// 表示している予定の範囲（依頼 530）。`me` / `group` / `both` のいずれか。
    @State private var side = CalPrefs.side
    /// グループカレンダーの名前（依頼 534）。保存先は `CalPrefs` で、画面は `@State` の値を参照する。
    /// `CalPrefs`（`UserDefaults`）を直接読むと変更が SwiftUI に伝わらず、画面が再描画されないため。
    @State private var groupName = CalPrefs.groupName
    /// グループを作成する前の確認と、作成中の状態（依頼 532）。
    @State private var making = false
    @State private var busy = false
    @State private var made = ""
    /// 招待の手順を表示している状態（依頼 534）。
    @State private var inviting = false
    /// 削除する前の確認（依頼 535）。
    @State private var dropping = false
    /// 見つかったグループカレンダーを使うかを確認している状態（依頼 538）。
    @State private var found = false

    /// 表示中の年と月。カレンダーの画面を開いたときは、今月から始める。
    @State private var year = Calendar.current.component(.year, from: Date())
    @State private var month = Calendar.current.component(.month, from: Date())
    @State private var picked = Calendaring.today
    @State private var slots: [Slot] = []
    @State private var trouble: String?
    /// エラーのアラートの見出し（依頼 742）。何に失敗したかを表示する。
    @State private var failed = "読めません"
    @State private var adding = false
    @State private var newTitle = ""
    @State private var newAt = "09:00"
    @State private var newEnd = ""
    /// 予定をどの予定表へ追加するか（依頼 545・デスクトップ版の `toGroup` と同じ）。初期値は未選択とする。
    /// 既定値を持たせると、利用者が確認しないまま既定の予定表に追加されるため。
    @State private var newToGroup: Bool?
    /// だれの用事か（グループの予定表に追加する場合のみ使う）。
    @State private var newTags: [String] = []
    /// 終わりの日・アラームの時刻・通知する相手（依頼 700・701）。設定しない場合は空。
    @State private var newUntil = ""
    @State private var newAlarm = ""
    @State private var newAlarmFor = ""
    /// 作成する予定だけに付ける色の名前（依頼 713）。空の場合は「自分の色」を使う。
    @State private var newColor = ""
    /// 修正中の、iPhone の予定表の予定。
    @State private var editing: Slot?
    /// 色を選択させている予定（依頼 712）。
    @State private var coloring: Slot?
    /// 日時とタイトルを修正している予定（依頼 754）。
    @State private var revising: Slot?
    /// 月・週・日のどの表を表示するか（依頼 515）。画面を開いたときは、常に月を表示する（依頼 697）。
    /// 利用者がカレンダーを開く目的は、多くの場合、今月の予定の確認であるため。
    @State private var mode = "month"
    @State private var settings = false
    /// 表示設定を変えたときに再描画するためのカウンター。
    @State private var prefsTick = 0

    static var today: String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: Date())
    }

    var body: some View {
        inside
            .task {
                // 予定表へのアクセスの許可は、利用者がカレンダーを開いたときに求める。
                // アプリの起動時に求めると、利用者は何のための許可か分からず、拒否しやすいため。
                if !Phone.asked { await Phone.ask() }
                count()
                // 招待された利用者のために、グループカレンダーを一度だけ探す（依頼 538）。
                if CalPrefs.foundGroup() { found = true }
            }
    }

    /// 月・週・日の表と、設定のシート。
    private var screen: some View {
        VStack(spacing: 0) {
            stepper
            // 月・週・日の切り替え（依頼 515）。右隣に、表示する予定の範囲を切り替えるボタンを置く（依頼 531）。
            // 別の行に置くと、月の表が 85pt 下がり、表示できる範囲が画面の一割ほど減るため。
            HStack(spacing: 8) {
                Picker("表示", selection: $mode) {
                    Text("月").tag("month")
                    Text("週").tag("week")
                    Text("日").tag("day")
                }
                .pickerStyle(.segmented)
                .onChange(of: mode) { _, now in CalPrefs.view = now; count() }
                if !groupName.isEmpty { sidePill }
            }
            .padding(.horizontal, 12).padding(.top, 6)
            if mode == "month" {
                grid
            } else if mode == "week" {
                week
            } else {
                day
            }
        }
        .overlay(alignment: .bottomTrailing) { plusButton }
        .navigationTitle("カレンダー")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbar { bar }
        .sheet(isPresented: $settings) {
            // 設定で変わった `side` と `groupName` を `@State` に入れ直し、画面を再描画する（依頼 707・708）。
            // `groupName` を入れ直さないと、グループを選択しても、範囲の切り替えと追加先の選択が表示されない。
            CalSettings(changed: {
                side = CalPrefs.side
                groupName = CalPrefs.groupName
                prefsTick += 1
                count()
            })
        }
        .id(prefsTick)
    }

    /// 月・週・日の表に、グループの作成・招待・削除の確認を付けた画面。
    /// 1つの `body` にすべて書くと、Swift の型検査が時間内に終わらず、ビルドに失敗するため分けている。
    private var inside: some View {
        screen
        // グループを作成する前の確認と、作成したあとの通知（依頼 532）。
        .alert("グループを作りますか", isPresented: $making) {
            Button("作る") { makeGroup() }
            Button("やめる", role: .cancel) { }
        } message: {
            Text("「ambər グループ」という新しいカレンダーを作ります。\n\n"
                 + "このカレンダーに入れた予定だけが、招待した人に見えます。"
                 + "今ある予定はそのままで、共有されません。")
        }
        // 招待された利用者に、一度だけ確認する（依頼 538）。
        .alert("グループカレンダーが見つかりました", isPresented: $found) {
            Button("使う") {
                CalPrefs.groupAsked = true
                CalPrefs.groupName = CalPrefs.groupWord
                // id は空にする。招待された利用者はカレンダーの所有者ではなく、Google から id を取得できないため。
                CalPrefs.groupId = ""
                groupName = CalPrefs.groupWord
                side = "group"
                CalPrefs.side = "group"
                count()
            }
            Button("使わない", role: .cancel) { CalPrefs.groupAsked = true }
        } message: {
            Text("「\(CalPrefs.groupWord)」というカレンダーがこの iPhone にあります。\n\n"
                 + "グループカレンダーとして使いますか。"
                 + "このカレンダーの予定が、グループの予定として色分けされます。")
        }
        .alert("グループカレンダーを削除しますか", isPresented: $dropping) {
            Button("削除", role: .destructive) { dropGroup() }
            Button("キャンセル", role: .cancel) { }
        } message: {
            Text("「\(groupName)」を削除します。\n\n"
                 + "招待した人のカレンダーからも消えます。"
                 + "中に入っている予定もすべて削除され、元に戻すことはできません。")
        }
        // 招待の手順を表示する（依頼 534）。iPhone 版では、amber の中から招待できないため。
        .alert("グループへ招待", isPresented: $inviting) {
            Button("Google カレンダーを開く") { openGoogleCalendar() }
            Button("閉じる", role: .cancel) { }
        } message: {
            Text("招待は Google カレンダーのアプリで行います。\n\n"
                 + "1. 左上のメニューから「設定」\n"
                 + "2. 「\(groupName)」を選ぶ\n"
                 + "3. 「ユーザーまたはグループを追加」\n\n"
                 + "相手のメールアドレスを入力すると、招待が届きます。")
        }
        .alert("完了しました", isPresented: Binding(get: { !made.isEmpty }, set: { if !$0 { made = "" } })) {
            Button("OK") { made = "" }
        } message: { Text(made) }
        .modifier(Asking(
            trouble: $trouble, failed: $failed, adding: $adding, editing: $editing, coloring: $coloring,
            newTitle: $newTitle, newAt: $newAt, newEnd: $newEnd, revising: $revising,
            newToGroup: $newToGroup, newTags: $newTags,
            newUntil: $newUntil, newAlarm: $newAlarm, newAlarmFor: $newAlarmFor,
            newColor: $newColor,
            day: spoken(picked), toPhone: Phone.allowed, groupName: groupName,
            add: add, revise: revise, drop: drop, recolor: recolor, move: moveTo))
    }

    /// 見出しと、前後へ移動する矢印（依頼 670）。矢印は見出しの両側に置き、56×44 の範囲でタップできる。
    /// 年は文字列にして渡す。`Text` に数値を渡すと「2,026年」のように桁が区切られるため。
    private var stepper: some View {
        HStack(spacing: 0) {
            Button { step(-1) } label: {
                Image(systemName: "chevron.left")
                    .font(.title3.weight(.semibold))
                    .frame(width: 56, height: 44)
            }
            .accessibilityLabel("前へ")
            Spacer(minLength: 0)
            Text(verbatim: heading)
                .font(.title2.weight(.semibold))
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.5)
            Spacer(minLength: 0)
            Button { step(1) } label: {
                Image(systemName: "chevron.right")
                    .font(.title3.weight(.semibold))
                    .frame(width: 56, height: 44)
            }
            .accessibilityLabel("次へ")
        }
        .padding(.horizontal, 4)
    }

    /// 予定を追加する丸いボタン（依頼 672）。月・週・日のどの表でも、親指が触れやすい右下に表示する。
    /// 追加先は、選択中の日である。
    private var plusButton: some View {
        Button {
            newTitle = ""
            newAt = "09:00"
            newEnd = ""
            adding = true
        } label: {
            Image(systemName: "plus")
                .font(.system(size: 24, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: 56, height: 56)
                .background(Circle().fill(Color.accentColor))
                .shadow(color: Color.accentColor.opacity(0.45), radius: 6, y: 2)
        }
        .accessibilityLabel("予定を登録する")
        .padding(.trailing, 18)
        .padding(.bottom, 18)
    }

    @ToolbarContentBuilder private var bar: some ToolbarContent {
        // 戻るボタンは、矢印だけにせず「ノートに戻る」と表示する（依頼 697）。戻る先を示すためである。
        // タップすると `stay` をオフにし、次の起動時にカレンダーを開かないようにする。
        ToolbarItem(placement: .topBarLeading) {
            Button {
                CalPrefs.stay = false
                dismiss()
            } label: {
                // `Label` を使わず、アイコンと文字を並べる。
                // ナビゲーションバーの `Label` は、文字を省いてアイコンだけを表示する場合があるため。
                HStack(spacing: 3) {
                    Image(systemName: "chevron.backward")
                    Text("ノートに戻る")
                }
            }
        }
        ToolbarItemGroup(placement: .topBarTrailing) {
            Button { settings = true } label: { Image(systemName: "gearshape") }
                .accessibilityLabel("カレンダー表示設定")
            Button("今日") {
                year = Calendar.current.component(.year, from: Date())
                month = Calendar.current.component(.month, from: Date())
                picked = Self.today
                count()
            }
        }
    }

    // MARK: 月の表

    /// セルの高さと、1日に表示する件数（依頼 670）。日付・予定 4 件・「ほか N」が 118pt に収まる。
    /// 1画面に5週分が入り、6週ある月だけスクロールする。
    private static let cellHigh: CGFloat = 118
    private static let chips = 4
    /// セルどうしのすき間（依頼 670）。1pt にし、表の外側の余白も置かないと、セルの幅は 55pt になる。
    /// すき間 3pt・余白 8pt の場合の 51pt より、予定名を1文字多く表示できる。
    private static let gap: CGFloat = 1

    private var grid: some View {
        VStack(spacing: 3) {
            // 曜日の行はスクロールさせない。スクロールすると、何曜日の列を見ているか分からなくなるため。
            HStack(spacing: Self.gap) {
                ForEach(Array(["月", "火", "水", "木", "金", "土", "日"].prefix(CalPrefs.weekend ? 7 : 5).enumerated()), id: \.offset) { i, w in
                    Text(w).font(.footnote.weight(.semibold))
                        .foregroundStyle(i == 5 ? Color.blue : (i == 6 ? Color.red : Color.secondary))
                        .frame(maxWidth: .infinity)
                }
            }
            ScrollView {
                VStack(spacing: Self.gap) {
                    ForEach(weeks, id: \.self) { week in
                        HStack(spacing: Self.gap) {
                            // 土日を表示しない設定の場合は、月〜金だけを表示する（依頼 515）。
                            ForEach(Array(week.prefix(CalPrefs.weekend ? 7 : 5)), id: \.self) { d in cell(d) }
                        }
                    }
                }
                .padding(.bottom, 86)
            }
            // 横にスワイプすると、前の月または次の月へ移動する（依頼 697）。横の移動量が縦の 1.5 倍を超えた場合に限る。
            // `simultaneousGesture` にしないと、縦に動かしても表がスクロールしなくなるため。
            .simultaneousGesture(
                DragGesture(minimumDistance: 40)
                    .onEnded { g in
                        let x = g.translation.width
                        let y = g.translation.height
                        guard abs(x) > abs(y) * 1.5 else { return }
                        step(x < 0 ? 1 : -1)
                    }
            )
        }
        .padding(.top, 6)
    }

    /// 予定に付いた人のタグの色（依頼 547・デスクトップ版の `tagPaint` と同じ決まり）。
    /// タグが2人以上の場合は、色の帯を人数分に分ける。タグが無い場合は、帯を表示しない。
    private func tagTints(_ s: Slot) -> [Color] {
        s.tags.compactMap { Color(hex: CalPrefs.tagColor($0)) }
    }

    /// タグの色の帯（予定の左に縦に置く）。色が無い場合は何も表示しない。
    @ViewBuilder private func tagBand(_ s: Slot, width: CGFloat, height: CGFloat) -> some View {
        let tints = tagTints(s)
        if !tints.isEmpty {
            VStack(spacing: 0) {
                ForEach(Array(tints.enumerated()), id: \.offset) { _, c in c }
            }
            .frame(width: width, height: height)
            .clipShape(RoundedRectangle(cornerRadius: width / 2))
        }
    }

    private static let sides = ["both", "me", "group"]
    private func sideWord(_ k: String) -> String {
        ["both": "両方", "me": "自分だけ", "group": "グループ"][k] ?? "両方"
    }
    private func setSide(_ k: String) {
        side = k
        CalPrefs.side = k
        count()
    }
    /// 表示する予定の範囲を切り替えるボタン（依頼 531）。タップするたびに、両方・自分だけ・グループの順に替わる。
    /// 長押しすると、3つの選択肢を一覧で表示する。
    private var sidePill: some View {
        Button {
            let i = Self.sides.firstIndex(of: side) ?? 0
            setSide(Self.sides[(i + 1) % Self.sides.count])
        } label: {
            Label(sideWord(side), systemImage: "person.2")
                .font(.footnote)
                .labelStyle(.titleAndIcon)
                .lineLimit(1)
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(Color(.secondarySystemBackground))
                .clipShape(Capsule())
        }
        .buttonStyle(.plain)
        .contextMenu {
            // 長押しで3つの選択肢を表示する。タップで順に切り替えるだけでは、選択できる範囲が分からないため。
            ForEach(Self.sides, id: \.self) { k in
                Button { setSide(k) } label: {
                    if k == side { Label(sideWord(k), systemImage: "checkmark") }
                    else { Text(sideWord(k)) }
                }
            }
        }
    }

    /// グループカレンダーを1つ作成する（依頼 532）。サインインとカレンダーの権限は `Drive` が処理する。
    private func makeGroup() {
        busy = true
        Task {
            do {
                let got = try await Drive.shared.makeGroupCalendar(named: "ambər グループ")
                CalPrefs.groupName = got.name
                CalPrefs.groupId = got.id
                // 画面の `@State` も更新する。更新しないと、作成した結果が画面に表示されないため（依頼 534）。
                groupName = got.name
                side = "group"
                CalPrefs.side = "group"
                // 作成した時点で、招待の手順があることを表示する。
                // カレンダーを作成しただけでは、ほかの人に共有されないため。
                made = "「\(got.name)」を作成しました。\n\n"
                    + "「グループへ招待」から、一緒に使う人を招待できます。"
                count()
            } catch {
                fail("作成できません", error.localizedDescription)
            }
            busy = false
        }
    }

    /// グループへ招待する手順を表示する。招待は Google カレンダーのアプリで行う（依頼 534）。
    private func invite() { inviting = true }

    /// グループカレンダーそのものを削除する（依頼 535）。グループの全員の画面から消え、元に戻せない。
    private func dropGroup() {
        busy = true
        Task {
            do {
                let killed = try await Drive.shared.dropGroupCalendar(CalPrefs.groupId)
                let was = groupName
                CalPrefs.groupName = ""
                CalPrefs.groupId = ""
                groupName = ""
                side = "both"
                CalPrefs.side = "both"
                // Google カレンダー側ですでに削除されていた場合は、削除済みだったことを表示する（依頼 536）。
                // 「削除しました」と表示すると、amber が削除したと誤解されるため。
                made = killed
                    ? "「\(was)」を削除しました。"
                    : "「\(was)」は Google カレンダー側ですでに削除されていました。\n\n"
                      + "amber の設定からも解除しました。"
                count()
            } catch {
                fail("削除できません", error.localizedDescription)
            }
            busy = false
        }
    }

    private func openGoogleCalendar() {
        if let u = URL(string: "https://calendar.google.com/") { UIApplication.shared.open(u) }
    }

    @ViewBuilder private func cell(_ d: String) -> some View {
        if d.isEmpty {
            Color.clear.frame(maxWidth: .infinity, minHeight: Self.cellHigh)
        } else {
            let mine = shown(on: d)
            let on = d == picked
            VStack(alignment: .leading, spacing: 2) {
                Text(String(Int(d.suffix(2)) ?? 0))
                    .font(.system(size: 20, weight: d == Self.today ? .bold : .medium))
                    .monospacedDigit()
                    .foregroundStyle(d == Self.today ? Color.accentColor : .primary)
                ForEach(mine.prefix(Self.chips)) { s in dayChip(s) }
                if mine.count > Self.chips {
                    Text("ほか \(mine.count - Self.chips)")
                        .font(.system(size: 11)).foregroundStyle(.secondary)
                        .padding(.leading, 3)
                }
                Spacer(minLength: 0)
            }
            .padding(2)
            .frame(maxWidth: .infinity, minHeight: Self.cellHigh, alignment: .topLeading)
            .background(on ? Color.accentColor.opacity(0.12) : Color(.secondarySystemBackground))
            .overlay(RoundedRectangle(cornerRadius: 6)
                .stroke(d == Self.today ? Color.accentColor : .clear, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 6))
            .contentShape(Rectangle())
            // 日をタップすると、日の表へ移動する（依頼 670）。月の表の下には、日別リストを置かないため。
            .onTapGesture { picked = d; mode = "day" }
        }
    }

    /// 予定の色を返す（依頼 702）。色の種類は core（`caltint`）が決めて `paint` に入っている（依頼 711）。
    /// `paint` が空の場合は core を呼び出せなかった場合で、予定の種類だけで色を決める。
    private func tint(of s: Slot) -> Color {
        switch s.paint {
        case "event", "shelf":
            if let got = Color(hex: s.paintHex) { return got }
        case "away": return .blue
        case "here": return CalPrefs.hereTint
        case "plan": return .accentColor
        case "other": return .secondary
        default: break
        }
        if s.isAway { return .blue }
        if s.isPhone { return CalPrefs.hereTint }
        return s.isPlan ? .accentColor : .secondary
    }

    /// 月の表に表示する、予定1件分のラベル（依頼 670）。だれの用事かは、左の色の帯で表す（依頼 547）。
    /// グループに公開されている予定は濃い色で、自分だけの予定は薄い色で塗る（依頼 530）。
    @ViewBuilder private func dayChip(_ s: Slot) -> some View {
        let tint = tint(of: s)
        let full = CalPrefs.inGroup(s)
        let tints = tagTints(s)
        // 幅は `Color.clear` が決め、文字は `overlay` で重ねて、はみ出た部分を切る。
        // 文字に幅を決めさせると、長いタイトルの列が広がり、土曜日の列が画面の外へ出るため。
        Color.clear
            .frame(height: 15)
            .overlay(alignment: .leading) {
                // だれの用事かを示す帯が無い場合は、間隔を 0 にする。
                // 間隔を残すと、文字を表示できる幅が 2pt 減るため。
                HStack(spacing: tints.isEmpty ? 0 : 2) {
                    if !tints.isEmpty { tagBand(s, width: 2, height: 12) }
                    // 長いタイトルは「…」を付けずに切る。セルの幅は 55pt しか無く、「…」が1文字分の幅を使うため。
                    Text(s.title)
                        .font(.system(size: 10.5))
                        .lineLimit(1)
                        .fixedSize()
                        .foregroundStyle(full ? Color.white : tint)
                }
                .padding(.leading, 1)
            }
            .clipped()
            .background(full ? CalPrefs.hereTint : tint.opacity(0.16))
            .clipShape(RoundedRectangle(cornerRadius: 3))
    }

    // MARK: 選んだ日の予定

    /// 日の表。時間の目盛りに予定を並べる（依頼 751）。予定名は大きい文字で表示する（依頼 670）。
    private var day: some View {
        VStack(spacing: 0) {
            Timeline(days: [picked], slots: shown(on: picked),
                     from: CalPrefs.hourFrom, till: CalPrefs.hourTill, one: true,
                     tint: tint(of:), tap: openSlot,
                     add: { d, at in addAt(d, at) },
                     pickDay: { _ in }, today: Self.today)
                .contentMargins(.bottom, 24, for: .scrollContent)
            HStack(spacing: 16) {
                // グループを作るボタンは、設定の中ではなく日の表の下に置く（依頼 532）。
                // PC を持たない利用者も、iPhone だけでグループを始められるようにするため。
                if groupName.isEmpty {
                    Button { making = true } label: {
                        Label("グループを作る", systemImage: "person.2.badge.plus")
                    }
                    .disabled(busy)
                } else if side == "group" && !CalPrefs.groupId.isEmpty {
                    // 招待と削除のボタンは、グループを作成した利用者だけに表示する。
                    // 招待された利用者は Google 側の id を持たず、招待も削除もできないため。
                    Button { invite() } label: {
                        Label("グループへ招待", systemImage: "person.2")
                    }
                    // グループを削除するボタンも置く（依頼 535）。元に戻せないため、赤くし、タップ後に確認を表示する。
                    Button(role: .destructive) { dropping = true } label: {
                        Label("グループカレンダーを削除", systemImage: "trash")
                    }
                    .disabled(busy)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            // 右下の「＋」（56pt）と重ならないように、右側を空ける。
            .padding(.leading, 16).padding(.trailing, 80).padding(.vertical, 8)
        }
    }

    /// 予定がタップされたときの処理（依頼 751）。iPhone の予定表の予定なら、修正の画面を開く。
    /// ほかの予定表の予定なら修正できないことを表示し、ノートの予定ならノートを開く。
    private func openSlot(_ s: Slot) {
        // iPhone の予定表の予定と、ほかの予定表の予定には、開くノートが無い。
        // ほかの予定表の予定は修正もできないため、理由を表示する。
        if s.isPhone {
            editing = s
            return
        }
        if s.isAway {
            fail("編集できません", "外部の予定表の予定のため、amber では編集できません。")
            return
        }
        guard let n = store.notes.first(where: { $0.path == s.path }) else { return }
        // タップされたノートを、一覧の画面に渡す（依頼 670）。一覧へ戻ってノートを開くのは、一覧の画面である。
        open(n)
    }

    // MARK: 数える・足す

    private func shown(on d: String) -> [Slot] {
        let mine = slots.filter { $0.day == d && CalPrefs.visible($0) }
        let plans = mine.filter(\.isPlan)
        let said = Set(plans.map(\.path))
        return plans + mine.filter { !$0.isPlan && !said.contains($0.path) }
    }

    private var weeks: [[String]] {
        var out: [[String]] = []
        var week: [String] = []
        var cal = Calendar(identifier: .gregorian)
        cal.firstWeekday = 2
        guard let first = cal.date(from: DateComponents(year: year, month: month, day: 1)),
              let span = cal.range(of: .day, in: .month, for: first)
        else { return [] }
        // 週は月曜日から始める。一覧の並びも週の表示も、月曜日を先頭にする。
        let lead = (cal.component(.weekday, from: first) + 5) % 7
        week.append(contentsOf: Array(repeating: "", count: lead))
        for d in span {
            week.append(String(format: "%04d-%02d-%02d", year, month, d))
            if week.count == 7 { out.append(week); week = [] }
        }
        if !week.isEmpty {
            week.append(contentsOf: Array(repeating: "", count: 7 - week.count))
            out.append(week)
        }
        return out
    }

    private func spoken(_ d: String) -> String {
        guard d.count == 10 else { return d }
        let m = Int(d.dropFirst(5).prefix(2)) ?? 0
        let day = Int(d.suffix(2)) ?? 0
        return "\(m)月\(day)日"
    }

    /// 予定のタイトル・日時・タグを修正する（依頼 754）。タグは、変わった場合だけ書き込む。
    /// 色と「全員に通知する」は `caltagset` に渡さないため、今の値のまま残る。
    private func revise(_ s: Slot, _ c: EventEdit.Change) {
        do {
            var notes: String? = nil
            if let tags = c.tags, tags != s.tags {
                notes = try Cian.call("caltagset", ["notes": s.notes, "tags": tags])["notes"] as? String ?? ""
            }
            try Phone.update(s.path, occurrence: s.span?.first ?? s.day, title: c.title, day: c.day,
                             at: c.at, end: c.end, until: c.until, notes: notes)
            count()
        } catch {
            fail("修正できません", error.localizedDescription)
        }
    }

    /// 予定を別の予定表へ移す（依頼 808）。`into` が空の場合は「自分だけ」（既定の予定表）へ移す。
    private func moveTo(_ s: Slot, _ into: String) {
        do {
            try Phone.move(s.path, day: s.span?.first ?? s.day, into: into)
            count()
        } catch {
            fail("移せません", error.localizedDescription)
        }
    }

    /// 予定を削除する。繰り返しの予定は、回の日付も渡す（依頼 754）。
    /// 識別子だけで指定すると、iOS が最初の回を返すため。
    private func drop(_ e: Slot) {
        do {
            try Phone.drop(e.path, day: e.span?.first ?? e.day)
            count()
        } catch {
            fail("削除できません", error.localizedDescription)
        }
    }

    /// エラーを表示する。アラートの見出しには、何に失敗したかを書く（依頼 742）。
    private func fail(_ title: String, _ why: String) {
        failed = title
        trouble = why
    }

    /// 予定1件だけの色を書き換える（依頼 712）。`name` が空の場合は、色の指定を解除する。
    /// 書き換えるのはメモ欄の最後の行だけで、文字列は `CalPrefs.recolored` が作成する。
    private func recolor(_ name: String) {
        guard let e = coloring else { return }
        guard let notes = CalPrefs.recolored(notes: e.notes, tags: e.tags, color: name) else {
            fail("色を変えられません", "色を書けませんでした。")
            return
        }
        do {
            try Phone.setNotes(e.path, notes, day: e.span?.first ?? e.day)
            count()
        } catch {
            fail("色を変えられません", error.localizedDescription)
        }
    }

    private func step(_ n: Int) {
        if mode == "week" || mode == "day" {
            picked = Self.shift(picked, n * (mode == "week" ? 7 : 1))
            year = Int(picked.prefix(4)) ?? year
            month = Int(picked.dropFirst(5).prefix(2)) ?? month
            count()
            return
        }
        var m = month + n
        var y = year
        if m < 1 { m = 12; y -= 1 }
        if m > 12 { m = 1; y += 1 }
        year = y
        month = m
        count()
    }

    // MARK: 週・日

    /// 選択した日の週（月曜日から）。土日を表示しない設定の場合は月〜金。
    private var weekDays: [String] {
        guard let d = Self.date(picked) else { return [picked] }
        var cal = Calendar(identifier: .gregorian)
        cal.firstWeekday = 2
        let lead = (cal.component(.weekday, from: d) + 5) % 7
        let monday = Self.shift(picked, -lead)
        let n = CalPrefs.weekend ? 7 : 5
        return (0..<n).map { Self.shift(monday, $0) }
    }

    /// 画面上部の見出し（月／週／日で異なる）。
    private var heading: String {
        if mode == "week", let a = weekDays.first, let b = weekDays.last { return spoken(a) + " 〜 " + spoken(b) }
        if mode == "day" { return spoken(picked) + "（" + Self.weekName(picked) + "）" }
        return "\(year)年 \(month)月"
    }

    /// 週の表。時間の目盛りに予定を並べる（依頼 751）。
    private var week: some View {
        Timeline(days: weekDays, slots: weekDays.flatMap(shown(on:)),
                 from: CalPrefs.hourFrom, till: CalPrefs.hourTill, one: false,
                 tint: tint(of:), tap: openSlot,
                 add: { d, at in addAt(d, at) },
                 pickDay: { d in picked = d; mode = "day" }, today: Self.today)
        // 右下の「＋」の下に予定が隠れないように、下側を空ける（依頼 672）。
        .contentMargins(.bottom, 86, for: .scrollContent)
    }

    /// タップされた日と時刻を入力した状態で、登録の画面を開く。
    private func addAt(_ d: String, _ at: String) {
        picked = d
        newTitle = ""
        newAt = at
        newEnd = ""
        adding = true
    }

    static func date(_ d: String) -> Date? {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        return f.date(from: d)
    }

    static func shift(_ d: String, _ n: Int) -> String {
        guard let at = date(d), let to = Calendar(identifier: .gregorian).date(byAdding: .day, value: n, to: at) else { return d }
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: to)
    }

    static func weekName(_ d: String) -> String {
        guard let at = date(d) else { return "" }
        let i = (Calendar(identifier: .gregorian).component(.weekday, from: at) + 5) % 7
        return ["月", "火", "水", "木", "金", "土", "日"][i]
    }

    /// 表示に必要な月（月の表示なら1つ・週の表示は月をまたぐ場合に2つまで・日の表示は1つ）。
    private var months: [(Int, Int)] {
        let days = mode == "week" ? weekDays : (mode == "day" ? [picked] : [])
        guard !days.isEmpty else { return [(year, month)] }
        var out: [(Int, Int)] = []
        for d in [days.first!, days.last!] {
            let y = Int(d.prefix(4)) ?? year
            let m = Int(d.dropFirst(5).prefix(2)) ?? month
            if !out.contains(where: { $0 == (y, m) }) { out.append((y, m)) }
        }
        return out
    }

    private func count() {
        guard !store.rootPath.isEmpty else { return }
        let want = months
        let got = Self.gather(store, want)
        if let all = got.slots { slots = readTags(all) }
        if let why = got.trouble { fail("読めません", why) }
        // ほかの予定表の予定は、あとから追加する。ほかの予定表を1つも読めなくても、自分の予定は表示するため。
        Task { @MainActor in
            var more: [Slot] = []
            for (y, m) in want { more += await Away.month(y, m) }
            guard want.map({ "\($0.0)-\($0.1)" }) == months.map({ "\($0.0)-\($0.1)" }) else { return }   // 取得中に表示する月が変わった場合は、結果を使わない
            slots = (slots.filter { !$0.isAway } + more).sorted {
                ($0.day, $0.at == nil ? 1 : 0, $0.at ?? "", $0.title)
                    < ($1.day, $1.at == nil ? 1 : 0, $1.at ?? "", $1.title)
            }
        }
    }

    /// 保存ディレクトリごとの予定と、iPhone の予定表の予定を集めて返す（依頼 511）。
    /// 読めない保存ディレクトリがあっても残りの収集を続け、読めなかったことを `trouble` で返す（依頼 729）。
    static func gather(_ store: NotesStore, _ want: [(Int, Int)]) -> (slots: [Slot]?, trouble: String?) {
        var all: [Slot] = []
        var bad: String?
        for (y, m) in want {
            for p in store.places {
                guard let url = store.url(of: p) else { continue }
                do {
                    let got = try Cian.call("month", [
                        "path": url.path, "year": y, "month": m,
                    ])
                    all += (got["days"] as? [[String: Any]] ?? []).map {
                        Slot(day: $0["day"] as? String ?? "",
                             at: $0["at"] as? String,
                             title: $0["title"] as? String ?? "",
                             path: $0["path"] as? String ?? "",
                             kind: $0["kind"] as? String ?? "note",
                             color: $0["color"] as? String ?? "")
                    }
                } catch {
                    bad = "「\(p.name)」の予定を読めません: " + error.localizedDescription
                }
            }
            // iPhone の予定表の予定（アクセスが許可されている場合のみ）。
            all += Phone.month(y, m)
        }
        return (all, bad)
    }

    /// だれの用事かと色を、メモ欄から読み取る（依頼 547・デスクトップ版の `readCalTags` と同じ）。
    /// 予定の数だけ core を呼び出さないように、`caltag` へメモ欄の一覧をまとめて渡す。
    private func readTags(_ all: [Slot]) -> [Slot] {
        // 色は自分だけの予定にも付くため、iPhone の予定表の予定すべてから読み取る（依頼 702）。
        // ほかの予定表のメモ欄は読み取らない。
        let want = all.indices.filter {
            !all[$0].notes.isEmpty && (CalPrefs.inGroup(all[$0]) || all[$0].isPhone)
        }
        guard !want.isEmpty else { return all }
        guard let got = try? Cian.call("caltag", ["notes": want.map { all[$0].notes }]),
              let each = got["each"] as? [[String: Any]] else { return all }
        var out = all
        for (i, k) in want.enumerated() where i < each.count {
            // タグはグループの予定だけに設定する。自分だけの予定には人の名前が入らないため。
            if CalPrefs.inGroup(out[k]) {
                out[k].tags = each[i]["tags"] as? [String] ?? []
            }
            out[k].color = each[i]["color"] as? String ?? ""
        }
        // 読み取った名前は保存する。次に予定を登録するときに、入力せずに選択できるようにするため。
        for s in out { for t in s.tags { CalPrefs.rememberTag(t) } }
        return paintAll(out)
    }

    /// 予定の表示色を、読み込むときに決めておく（依頼 711）。色を決めるのは core（`caltint`）である。
    /// 予定表の色・予定の色・種類が同じ予定は、前の結果を使い、core を呼び出さない。
    private func paintAll(_ all: [Slot]) -> [Slot] {
        CalPrefs.refreshShelfColors()
        var out = all
        var seen: [String: (String, String)] = [:]
        for i in out.indices {
            let shelf = out[i].isPhone ? CalPrefs.shelfHex(out[i].from) : ""
            let key = [out[i].color, shelf, out[i].kind].joined(separator: "\u{1}")
            if let got = seen[key] {
                out[i].paint = got.0
                out[i].paintHex = got.1
                continue
            }
            guard let got = try? Cian.call("caltint", [
                "color": out[i].color, "shelf": shelf,
                "away": out[i].isAway, "here": out[i].isPhone, "plan": out[i].isPlan,
            ]) else { continue }
            let word = got["from"] as? String ?? ""
            let hex = got["hex"] as? String ?? ""
            seen[key] = (word, hex)
            out[i].paint = word
            out[i].paintHex = hex
        }
        return out
    }

    /// 登録する予定に書き込む色の名前を返す（依頼 713）。
    /// 総ざらいからも呼び出せるように、判定は `CalPrefs.colorToWrite` に置いてある。
    private func chosenColor() -> String {
        CalPrefs.colorToWrite(chosen: newColor)
    }

    /// 予定を追加する。iPhone の予定表が使える場合は、予定表へ追加する（依頼 460）。
    /// 予定表が使えない場合だけ、`remind:` を書いたノートを作成する。
    private func add() {
        let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        let at = newAt.trimmingCharacters(in: .whitespacesAndNewlines)
        let end = newEnd.trimmingCharacters(in: .whitespacesAndNewlines)
        if Phone.allowed {
            // 選択された予定表に追加する（依頼 545）。グループの予定では、だれの用事かもメモ欄に書く。
            let toGroup = newToGroup == true && !groupName.isEmpty
            // 色と「全員に通知する」は、メモ欄の最後の行に書く（依頼 701・702）。予定表の予定には前書きが無いため。
            // 色は常に書き込む。書き込まないと、設定の色を変えたときに、登録済みの予定の色も変わるため。
            var notes = ""
            var ask: [String: Any] = [
                "notes": "", "tags": toGroup ? newTags : [], "color": chosenColor(),
            ]
            if newAlarmFor == "全員" && !newAlarm.isEmpty { ask["alarm"] = newAlarm }
            // タグを書き込めなくても、予定そのものは登録する。
            if let out = try? Cian.call("caltagset", ask) {
                notes = out["notes"] as? String ?? ""
            }
            do {
                try Phone.add(title: title, day: picked, at: at.isEmpty ? nil : at,
                              end: end.isEmpty ? nil : end,
                              until: newUntil.isEmpty ? nil : newUntil,
                              alarm: newAlarm.isEmpty ? nil : newAlarm,
                              notes: notes, into: toGroup ? groupName : "")
                count()
            } catch {
                fail("登録できません", error.localizedDescription)
            }
            return
        }
        let when = at.isEmpty ? picked : picked + " " + at
        do {
            guard let made = try store.make(titled: title) else {
                fail("登録できません", "ノートを作れませんでした。")
                return
            }
            let (text, stamp) = try store.open(made)
            var body = text
            // 前書きには、入力された項目だけを書く（依頼 700・701）。
            // 色は書き込んだ時点の自分の色で固定され、設定を変えても、同期した先でも変わらない（依頼 702）。
            let mine = chosenColor()
            for (key, value) in [("remind", when), ("until", newUntil),
                                 ("alarm", newAlarm), ("alarm-who", newAlarmFor),
                                 ("color", mine)]
            where !value.isEmpty {
                let out = try Cian.call("setfield", ["text": body, "key": key, "value": value])
                body = out["text"] as? String ?? body
            }
            _ = try store.save(made, text: body, stamp: stamp)
            store.reload()
            count()
        } catch {
            fail("登録できません", error.localizedDescription)
        }
    }
}

/// カレンダーが表示する確認とダイアログ（エラー・追加・修正）。
/// 画面の本体に含めると、1つの `body` が大きくなり、型検査が終わらずビルドできないため分けている。
private struct Asking: ViewModifier {
    @Binding var trouble: String?
    @Binding var failed: String
    /// 削除してよいかを確認している予定（依頼 743）。「予定を修正する」は閉じると
    /// `editing` を空にするため、タップした時点で予定を保存しておく。
    @State private var doomed: Calendaring.Slot?
    /// 「自分だけにする」を確認している予定（依頼 808）。グループの画面から消えるため、移す前に確認する。
    @State private var unsharing: Calendaring.Slot?
    @Binding var adding: Bool
    @Binding var editing: Calendaring.Slot?
    /// 色を選択させている予定（依頼 712）。
    @Binding var coloring: Calendaring.Slot?
    @Binding var newTitle: String
    @Binding var newAt: String
    @Binding var newEnd: String
    @Binding var revising: Calendaring.Slot?
    @Binding var newToGroup: Bool?
    @Binding var newTags: [String]
    @Binding var newUntil: String
    @Binding var newAlarm: String
    @Binding var newAlarmFor: String
    /// 作成する予定だけに付ける色の名前（依頼 713）。
    @Binding var newColor: String
    let day: String
    let toPhone: Bool
    let groupName: String
    let add: () -> Void
    let revise: (Calendaring.Slot, EventEdit.Change) -> Void
    let drop: (Calendaring.Slot) -> Void
    /// 予定1件だけの色を書き換える処理（依頼 712）。空の文字列を渡すと、色の指定を解除する。
    let recolor: (String) -> Void
    /// 予定を別の予定表へ移す（依頼 808）。空の名前は「自分だけ」（既定の予定表）を表す。
    let move: (Calendaring.Slot, String) -> Void

    func body(content: Content) -> some View {
        content
            .alert(failed, isPresented: Binding(
                get: { trouble != nil }, set: { if !$0 { trouble = nil } })
            ) { Button("閉じる") {} } message: { Text(trouble ?? "") }
            // 削除する前に確認する（依頼 743・デスクトップ版と同じ）。
            .alert("この予定を削除しますか", isPresented: Binding(
                get: { doomed != nil }, set: { if !$0 { doomed = nil } })
            ) {
                Button("削除する", role: .destructive) { if let d = doomed { drop(d) } }
                Button("やめる", role: .cancel) {}
            } message: { Text("「\(doomed?.title ?? "")」を削除します。元に戻すことはできません。") }
            // 予定を登録するダイアログを表示する。時刻は入力させず、選択させる（依頼 493）。
            // 手で入力すると、書き方の誤りが起きやすいため。
            .sheet(isPresented: $adding) {
                EventForm(day: day, toPhone: toPhone, groupName: groupName,
                          title: $newTitle, at: $newAt, end: $newEnd,
                          toGroup: $newToGroup, tags: $newTags,
                          untilDay: $newUntil, alarmAt: $newAlarm, alarmFor: $newAlarmFor,
                          color: $newColor,
                          add: add)
                    .presentationDetents([.large])
            }
            // iPhone の予定表の予定は、タップすると修正できる。ほかの予定表と違い、書き込む手段があるため。
            .alert("予定を修正する", isPresented: Binding(
                get: { editing != nil }, set: { if !$0 { editing = nil } })
            ) {
                // タイトル・日時・タグは、登録と同じ形の画面で修正する（依頼 754）。
                Button("修正する") { revising = editing }
                // タップされた予定1件だけの色を変える（依頼 712）。
                // 色の一覧は、アラートではなく別のダイアログ（`confirmationDialog`）に表示する。
                Button("色を変える") { coloring = editing }
                // 登録先の予定表をあとから変える（依頼 808）。グループの予定表が無い場合は、変更先が無いため表示しない。
                if let e = editing, !groupName.isEmpty {
                    if e.from == groupName {
                        Button("自分だけにする") { unsharing = e }
                    } else {
                        Button("グループと共有する") { move(e, groupName) }
                    }
                }
                Button("削除する", role: .destructive) { doomed = editing }
                Button("やめる", role: .cancel) {}
            } message: {
                Text("この iPhone の予定表のものです。")
            }
            .alert("自分だけにしますか", isPresented: Binding(
                get: { unsharing != nil }, set: { if !$0 { unsharing = nil } })
            ) {
                Button("自分だけにする") { if let u = unsharing { move(u, "") } }
                Button("やめる", role: .cancel) {}
            } message: { Text("自分だけにすると、グループの画面からこの予定が消えます。") }
            .sheet(item: $revising) { s in
                EventEdit(slot: s, groupName: groupName) { c in revise(s, c) }
                    .presentationDetents([.large])
            }
            // 色を選択するダイアログ（依頼 712）。閉じるときに `coloring` を空にする。
            .confirmationDialog("この予定の色", isPresented: Binding(
                get: { coloring != nil }, set: { if !$0 { coloring = nil } }),
                titleVisibility: .visible
            ) {
                ForEach(CalPrefs.colors, id: \.hex) { c in
                    Button(c.name) { recolor(c.name) }
                }
                // 予定の色の指定を解除するボタン。空の値を書き込み、予定表の色に戻す。
                Button("この予定だけの色をやめる") { recolor("") }
                Button("やめる", role: .cancel) {}
            } message: {
                Text("選択した色は予定そのものに設定されるため、同期している相手の amber でも同じ色で表示されます")
            }
    }
}

/// 予定を登録するダイアログ（デスクトップ版の `askEvent` と同じ）。
/// 終日をオンにすると時刻は選択できず、タイトルが空の場合は登録できない。
struct EventForm: View {
    let day: String
    let toPhone: Bool
    /// グループカレンダーの名前（空の場合は、まだ作成していない）。
    let groupName: String
    @Binding var title: String
    @Binding var at: String
    @Binding var end: String
    @Binding var toGroup: Bool?
    @Binding var tags: [String]
    /// 終わりの日（依頼 700）。`yyyy-MM-dd`。日をまたがない場合は空。
    @Binding var untilDay: String
    /// アラームの時刻と、通知する相手（依頼 701）。アラームを付けない場合は空。
    @Binding var alarmAt: String
    @Binding var alarmFor: String
    /// 予定1件だけの色の名前（依頼 713）。空の場合は「自分の色」を使う。
    @Binding var color: String
    let add: () -> Void
    /// 選択の状態はダイアログが持ち、「登録する」をタップしたときだけ外側に渡す（依頼 547）。
    /// `@Binding` を直接書き換えると、外側の画面まで再描画され、選択のチェックマークが消えるため。
    @State private var toG: Bool?
    @State private var who: [String] = []
    @Environment(\.dismiss) private var dismiss
    @State private var allDay = false
    @State private var start = "09:00"
    @State private var till = "10:00"
    @State private var said = ""
    @State private var known: [String] = []
    /// グループカレンダーが、iPhone の予定表に同期されているか（依頼 545）。
    /// 名前を保存してあっても、同期される前は予定表が無く、選択しても登録に失敗するため確認する。
    @State private var canGroup = false
    @State private var naming = false
    @State private var typed = ""
    /// 終わりの日とアラーム（依頼 699）。
    @State private var manyDays = false
    @State private var until = Date()
    @State private var alarm = "なし"
    @State private var alarmWho = "自分だけ"
    /// アラームの選択肢。デスクトップ版と同じ一覧を、core の `alarmwords` から取得する（依頼 753）。
    static let alarms: [String] = ["なし"] + ((try? Cian.call("alarmwords"))?["words"] as? [String] ?? [])

    static let times: [String] = (0..<24).flatMap { h in ["00", "15", "30", "45"].map { String(format: "%02d:", h) + $0 } }

    var body: some View {
        NavigationStack {
            Form {
                whereSection
                Section {
                    TextField("タイトル", text: $title)
                } footer: {
                    Text(toPhone ? "\(day) の予定表に登録します" : "\(day) に、ノートが一件できます")
                }
                timeSection
                Section {
                    Picker("アラーム", selection: $alarm) {
                        ForEach(Self.alarms, id: \.self) { Text($0).tag($0) }
                    }
                    if alarm != "なし" {
                        // オフの場合は自分の端末だけ、オンの場合は同期している全員の端末に通知する（依頼 701）。
                        // 設定は `alarm-who` に保存され、変更は全員に反映される。
                        Toggle("全員に通知する", isOn: Binding(
                            get: { alarmWho == "全員" },
                            set: { alarmWho = $0 ? "全員" : "自分だけ" }))
                    }
                } footer: {
                    // 全員に通知する場合だけ、通知される相手を表示する（依頼 701・文言は利用者の指定）。
                    if alarmWho == "全員" { Text("同期相手に通知されます") }
                }
                // 予定を作成するときに色を選択できる（依頼 713）。先頭は既定の「自分の色」とする。
                Section {
                    Picker("色", selection: $color) {
                        Text("自分の色").tag("")
                        ForEach(CalPrefs.colors, id: \.hex) { c in
                            Text(c.name).tag(c.name)
                        }
                    }
                } footer: {
                    Text(color.isEmpty
                         ? "設定の「自分の色」で塗ります"
                         : "この予定だけ「\(color)」で塗ります。あとから変えられます")
                }
            }
            .navigationTitle("予定を登録する")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("やめる") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    // 予定表を選択するまで、「登録する」をタップできない表示にする（依頼 545）。
                    // 見た目が同じままだと、利用者には、タップしても何も起きないボタンに見えるため。
                    Button("登録する") { go() }
                        .bold()
                        .disabled(canGroup && toG == nil)
                }
            }
            .alert("だれの用事ですか", isPresented: $naming) {
                TextField("名前を入力してください（例: 太郎）", text: $typed)
                Button("やめる", role: .cancel) {}
                Button("追加") {
                    let name = typed.trimmingCharacters(in: .whitespacesAndNewlines)
                    guard !name.isEmpty, !name.contains(" "), !name.contains("　") else { return }
                    CalPrefs.rememberTag(name)
                    known = CalPrefs.tagsKnown
                    if !who.contains(name) { who.append(name) }
                }
            }
            // 入力が変わったら、エラーの文言を消す（依頼 728）。
            // 残すと、タイトルを入力したあとも「タイトルを入れてください」と表示され続けるため。
            .onChange(of: [title, start, till, String(allDay), String(manyDays), Self.ymd(until)]) { _, _ in said = "" }
            .onAppear {
                allDay = at.isEmpty
                if !at.isEmpty { start = at }
                till = end.isEmpty ? Self.plus(start, 60) : end
                known = CalPrefs.tagsKnown
                canGroup = toPhone && !groupName.isEmpty && Phone.calendars.contains(groupName)
                toG = nil
                who = []
                // ダイアログを開くたびに「自分の色」へ戻す（依頼 713）。
                // 前回選択した色が残ると、利用者の知らないうちに次の予定にも付くため。
                color = ""
            }
        }
    }

    /// 終日・開始・終了・繰り返しの区画。
    @ViewBuilder
    private var timeSection: some View {
        Section {
            Toggle("終日", isOn: $allDay)
            Picker("開始", selection: $start) { ForEach(Self.times, id: \.self) { Text($0).tag($0) } }
                .disabled(allDay)
                .onChange(of: start) { _, now in till = Self.plus(now, 60) }
            Picker("終了", selection: $till) { ForEach(Self.times, id: \.self) { Text($0).tag($0) } }
                .disabled(allDay)
            // 日をまたぐ予定の終わりの日を選択する項目（依頼 699・文言は利用者の指定）。
            // 終日の数日間の予定と、22:00〜翌 02:00 のような夜をまたぐ予定の両方に使う。
            Toggle("日をまたぐ", isOn: $manyDays)
            if manyDays {
                DatePicker("いつまで", selection: $until, displayedComponents: .date)
            }
        } footer: {
            if !said.isEmpty { Text(said).foregroundStyle(.red) }
        }
    }

    /// どこに入れるか（自分の予定表かグループか）の区画。
    @ViewBuilder
    private var whereSection: some View {
        // 追加先の予定表を、最初に選択させる（依頼 545・デスクトップ版と同じ）。
        // グループカレンダーが無い場合は、選択肢が1つだけのため表示しない。
        if canGroup {
            Section("どこに入れる") {
                Picker("どこに入れる", selection: $toG) {
                    Text("自分だけ").tag(Bool?.some(false))
                    Text("グループと共有").tag(Bool?.some(true))
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            }
            // だれの用事かは、グループの予定表に追加する場合だけ確認する。
            // ほかの人に公開されない予定では、だれの用事かを書く必要が無いため。
            if toG == true {
                WhoSection(who: $who, known: known) { typed = ""; naming = true }
            }
        }
    }

    private func go() {
        if let why = Self.check(title: title, allDay: allDay, start: start, till: till,
                                day: day, lastDay: manyDays ? Self.ymd(until) : day) {
            said = why
            return
        }
        at = allDay ? "" : start
        end = allDay ? "" : till
        toGroup = toG
        tags = who
        // 日をまたがない場合は、`until` を空にして前書きに書かない（依頼 700）。
        // 空の `until:` を書くと、読み取る側が「終わりがある」と判定するため。
        untilDay = manyDays ? Self.ymd(until) : ""
        alarmAt = alarm == "なし" ? "" : alarm
        // 通知先が自分だけの場合は、既定値と同じため、`alarm-who` を書かない（依頼 701）。
        alarmFor = (alarm == "なし" || alarmWho != "全員") ? "" : "全員"
        add()
        dismiss()
    }

    /// 予定を登録できるかを core の `evcheck` で確認し、登録できない場合は表示する文言を返す（依頼 753）。
    /// 夜をまたぐ予定は登録できる。「いつまで」が始まりの日より前の予定は登録できない（依頼 728）。
    static func check(title: String, allDay: Bool, start: String, till: String,
                      day: String, lastDay: String) -> String? {
        do {
            let got = try Cian.call("evcheck", ["title": title, "allDay": allDay, "start": start,
                                                "till": till, "day": day, "lastDay": lastDay])
            return got["why"] as? String
        } catch {
            return "確かめられませんでした: " + error.localizedDescription
        }
    }

    /// `Date` を `yyyy-MM-dd`（前書きに書く形式）に変換する。
    static func ymd(_ d: Date) -> String {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: d)
    }

    static func plus(_ t: String, _ min: Int) -> String {
        let p = t.split(separator: ":").compactMap { Int($0) }
        guard p.count == 2 else { return t }
        let n = Swift.min(p[0] * 60 + p[1] + min, 23 * 60 + 45)
        return String(format: "%02d:%02d", n / 60, n % 60)
    }
}
