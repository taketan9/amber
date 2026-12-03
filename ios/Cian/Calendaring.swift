import SwiftUI

/// **カレンダーの画面**（依頼 454・iPhone 版）。デスクトップ版と同じ構成にする。
///
/// 月の表に予定を並べ、利用者が日をタップするとその日の予定を下に表示する。
/// **予定をタップした場合は、そのノートを開く。** 予定は入口で、内容を書くのはノートであるため。
/// **何もない場所をタップした場合は、予定を追加できる。** 追加するのは新しいノートで、
/// 日付は前書きの `remind:` に書く。依頼 73 の書き方をそのまま使い、
/// カレンダーのためだけの保存場所は作らない。
///
/// 予定を数えるのは core（`month`）で、**デスクトップ版と同じ処理**を使う。
/// そのため、同じフォルダを両方から表示しても、同じ予定が同じ日に並ぶ。
struct Calendaring: View {
    @ObservedObject var store: NotesStore
    /// タップされたノートを開く処理（一覧の画面が担当する）。
    let open: (Note) -> Void
    @Environment(\.dismiss) private var dismiss

    /// 予定そのものの始まりと終わり（依頼 754）。表に並べた日（`Slot.day`）は、
    /// 日をまたぐ予定では二日目・三日目の日になるため、修正の画面にはこちらを渡す。
    /// `first` は、繰り返しの予定のどの回かを指す日としても使う。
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
        /// ほかの予定表の予定の場所と、その予定が属する予定表の名前。
        var place: String = ""
        var from: String = ""
        /// 予定のメモ欄（依頼 547）。**だれの用事かは、メモ欄の最後の行に書く。**
        var notes: String = ""
        /// メモ欄から読み取った、だれの用事か。読み取るのは core（`caltag`）である。
        var tags: [String] = []
        /// その予定の色の名前（依頼 702・前書きの `color:`）。空の場合は、予定表の色を使う。
        var color: String = ""
        /// 予定の表示色（依頼 711）。core（`caltint`）が決めた種類と、
        /// 色が決まっている場合は `#rrggbb` を持つ。
        ///
        /// **表示するときではなく、読み込むときに決める。** 月の表は再描画が多く、
        /// 予定を1つ表示するごとに core を呼び出すと、予定の数だけ呼び出しが発生するため
        /// （デスクトップ版では、それが別のプロセスとの通信になる）。
        var paint: String = ""
        var paintHex: String = ""
        /// 終わりの時刻（`HH:mm`）。その日のうちに終わる予定だけが持つ（依頼 751）。
        /// 目盛りの表で予定の長さを表示するために使う。無い場合は三十分として表示する（デスクトップ版と同じ）。
        var to: String? = nil
        /// 予定そのものの始まりと終わり（この iPhone の予定表のものだけ・依頼 754）。
        var span: Span? = nil
        var id: String { day + (at ?? "") + path + kind + title }
        var isPlan: Bool { kind != "note" }
        var isAway: Bool { kind == "away" }
        /// この iPhone の予定表の予定。**この予定は amber から修正できる**。
        var isPhone: Bool { kind == "here" }
        /// 開くノートを持たない予定（ほかの予定表・この iPhone の予定表）。
        var noNote: Bool { kind == "away" || kind == "here" }
    }

    /// 表示している予定の範囲（依頼 530）。`me` / `group` / `both` のいずれか。
    @State private var side = CalPrefs.side
    /// グループカレンダーの名前（依頼 534）。**`@State` で持つ。**
    ///
    /// `CalPrefs`（`UserDefaults`）を画面から直接読むと、**SwiftUI に変更が伝わらない**ため。
    /// その場合、グループを作成した直後に「グループへ招待」が表示されず、
    /// 別の画面へ移動して戻るまで再描画されない。
    /// 保存先は `CalPrefs` のままとし、**画面はこの値を参照する**。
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

    /// **画面を開くたびに今月へ戻さない。** 先の予定を確認している利用者が、
    /// 画面を閉じて開くたびに今日の月へ戻されないようにするため。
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
    /// 予定をどの予定表へ追加するか（依頼 545・デスクトップ版の `toGroup` と同じ）。**未選択の
    /// 状態で画面を開く。** 既定値を持たせると、利用者が確認しないまま既定の予定表に追加されるため。
    @State private var newToGroup: Bool?
    /// だれの用事か（グループの予定表に追加する場合のみ使う）。
    @State private var newTags: [String] = []
    /// いつまで・アラーム（依頼 700・701）。
    @State private var newUntil = ""
    @State private var newAlarm = ""
    @State private var newAlarmFor = ""
    /// 作成する予定だけに付ける色の名前（依頼 713）。空の場合は「自分の色」を使う。
    @State private var newColor = ""
    /// 修正中の、この iPhone の予定表の予定。
    @State private var editing: Slot?
    /// 色を選択させている予定（依頼 712）。
    @State private var coloring: Slot?
    /// 日時とタイトルを修正している予定（依頼 754）。
    @State private var revising: Slot?
    /// 月／週／日（依頼 515・デスクトップ版と同じ3 つ）。
    ///
    /// **開いたときは、いつも月**（依頼 697・利用者の指定）。前回に日の表示を見ていても、
    /// 次に開くときは月の表示にする。利用者がカレンダーを開く理由はたいてい「今月の予定の確認」で、
    /// 前回の続きではないため。`CalPrefs.view` は保存し続けるので、
    /// 画面を開いているあいだの切り替えはそのまま使える。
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
                // **利用者がカレンダーを開いたときに、予定表へのアクセスの許可を求める。** アプリの
                // 起動時に求めると、利用者は何のための許可か分からないまま拒否するため。
                if !Phone.asked { await Phone.ask() }
                count()
                // 招待された利用者のために、グループカレンダーを一度だけ探す（依頼 538）。
                if CalPrefs.foundGroup() { found = true }
            }
    }

    /// **1つの `body` にすべてを書かない。** すべてを書くと Swift の型検査が終わらず、
    /// 「時間内に型検査できません」というエラーでビルドに失敗するため。
    private var inside: some View {
        VStack(spacing: 0) {
            stepper
            // 月／週／日の切り替え（依頼 515）。デスクトップ版の表の上にある3つと同じ。
            // **表示する予定の範囲の切り替えは、その右に1つ置く**（依頼 531・利用者が案ウを選択）。
            // 行をもう1つ足すと月の表が 85pt（画面の一割）下がるため。iPhone は
            // 縦の領域が限られるので、横に並べて行を増やさない。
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
            // **設定で変わった値を、この画面にも反映する**（依頼 707・708）。
            // `side` と `groupName` はこの画面の `@State` のため、`CalPrefs` を
            // 書き換えただけでは再描画されない。依頼 534 の「作成したのに何も
            // 変わらないように見える」不具合と同じ原因である。
            //
            // **`groupName` を忘れると、グループが丸ごと無いことになる**
            // （依頼 708）。設定でグループの予定表を選択しても、見出しの
            // 「自分だけ／グループ／両方」が表示されず、予定を追加する画面に
            // 「グループと共有」も表示されず、設定には「グループを作る」が残る。
            // 別の画面へ移動して戻るまでその状態が続くため、利用者には
            // 「選択したのに何も起きない」としか見えない。
            CalSettings(changed: {
                side = CalPrefs.side
                groupName = CalPrefs.groupName
                prefsTick += 1
                count()
            })
        }
        .id(prefsTick)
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
                // **id は保存しない。** 招待された利用者はカレンダーの所有者ではないため、
                // Google 側の id を取得できない（招待も削除もできない）。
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
        // **招待の手順を表示する**（依頼 534）。iPhone 版では amber の中から招待できないため。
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

    /// 見出しと、前後の月へ移動する矢印（依頼 670）。**ボタンを右上の角に集めない。**
    ///
    /// 歯車・矢印・今日・矢印をすべてバーの右端に置くと、最もよくタップするボタンが、
    /// 親指から最も遠い位置に4つ並ぶため。見出しの両側に置くと、
    /// タップできる範囲を 56×44 確保できる。
    ///
    /// **`Text` に数値をそのまま渡さない。** SwiftUI は地域の設定に従って桁を
    /// 区切るため、年が「2,026年」と表示される。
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

    /// **予定を追加する丸いボタン**（依頼 672）。
    ///
    /// 月の表を画面全体に表示すると、下の日別リストと一緒に「予定を登録する」も
    /// 表示されなくなり、**月の表示から予定を追加する手段が無くなる。** そのため、
    /// 月・週・日のどの画面からでもタップできるように、このボタンを1つ置く。
    ///
    /// 置く場所は**右下**とする。最もよくタップするボタンを、親指の届く位置に置くため。
    /// 形は一覧の「新しいノート」と同じ琥珀色の丸に揃える。
    /// 追加先は、いま選択している日とする（登録の画面がその日付を表示する）。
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
        // **「＜」ではなく「ノートに戻る」**（依頼 697・利用者の指定）。矢印だけでは、
        // どこへ戻るのか利用者に分からないため。このボタンをタップするまではカレンダーが
        // 起動時の画面になるので、**このボタンはカレンダーを閉じる場所を示す役割**も持つ。
        ToolbarItem(placement: .topBarLeading) {
            Button {
                CalPrefs.stay = false
                dismiss()
            } label: {
                // **`Label` は使わない。** ナビゲーションバーの `Label` は文字を省いて
                // アイコンだけを表示することがあるため。アイコンと文字を並べて置くと、
                // 文字は必ず表示される。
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

    /// セルの高さと、1日に表示する件数（依頼 670）。
    ///
    /// **月の表を画面全体に表示する**ため、セルの高さを 118pt にできる。
    /// 日付 24pt ＋ 予定のラベル 4 件 ＋「ほか N」で 118pt に収まる。
    /// 1画面に5週分が入り、6週ある月だけ少しスクロールする（Urecy も同じ）。
    private static let cellHigh: CGFloat = 118
    private static let chips = 4
    /// セルとセルのすき間。**画面の端から端まで使う**（依頼 670）。
    /// 外側に 8pt の余白を置き、すき間を 3pt 取ると、横が 34pt 減ってセルの幅が 51pt になる。
    /// すき間を 1pt にして余白を無くすと 55pt になり、**表示できる文字が1文字増える**ため。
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
            // **横に払うと、前の月・次の月**（依頼 697・利用者の指定）へ移動する。
            //
            // **縦のスクロールを妨げない。** 横に 40pt 以上動き、かつ縦より
            // 横の移動量が大きい場合だけ月を切り替える。`simultaneousGesture` に
            // しないと、スクロールの操作が横の操作として扱われ、表がスクロールしなくなるため。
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
    /// **タグが1人ならその人の色、2人以上なら色の帯を人数分に分ける。**
    /// 2人の用事を片方の色で表示すると、誤った情報になるため。タグが無い場合は
    /// 何も表示せず、従来どおり予定表ごとの色のままにする。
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
    /// 表示している予定の範囲を切り替えるボタン（依頼 531）。**タップするたびに次の範囲へ切り替わる。**
    ///
    /// 切り替わる順は **両方 → 自分だけ → グループ → 両方**（利用者の指定）。
    /// 順に切り替える方式では、ほかに何を選択できるかがタップするまで分からない。
    /// そのため、**長押しで3つの選択肢を表示する。** 1回のタップで切り替えられる手軽さを残したまま、
    /// すべての選択肢を確認する手段も用意する。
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
            // **長押しで3つの選択肢を表示する。** 順に切り替える方式だけでは、選択できるものが分からないため。
            ForEach(Self.sides, id: \.self) { k in
                Button { setSide(k) } label: {
                    if k == side { Label(sideWord(k), systemImage: "checkmark") }
                    else { Text(sideWord(k)) }
                }
            }
        }
    }

    /// グループカレンダーを1つ作成する（依頼 532）。**利用者のタップは1回で済む。**
    ///
    /// サインインもカレンダーの権限も `Drive` が処理する。作成する前に
    /// 「今ある予定は共有されない」ことを表示する。「共有」をタップしたときに
    /// 何が起きるか分からないと、利用者が不安になるため。
    private func makeGroup() {
        busy = true
        Task {
            do {
                let got = try await Drive.shared.makeGroupCalendar(named: "ambər グループ")
                CalPrefs.groupName = got.name
                CalPrefs.groupId = got.id
                // **画面の状態も更新する。** 更新しないと、作成したのに何も
                // 変わらないように見えるため（依頼 534）。
                groupName = got.name
                side = "group"
                CalPrefs.side = "group"
                // **招待という次の手順があることを、作成した時点で表示する。** amber がカレンダーを
                // 作成しただけでは、ほかの人には共有されないため。招待は Google の画面で行う
                // （一般公開のときに amber の中で招待できるようにする）。
                made = "「\(got.name)」を作成しました。\n\n"
                    + "「グループへ招待」から、一緒に使う人を招待できます。"
                count()
            } catch {
                fail("作成できません", error.localizedDescription)
            }
            busy = false
        }
    }

    /// グループへ招待する。**現在は Google カレンダーのアプリで招待する**（依頼 534）。
    ///
    /// パソコン版の設定ページの URL を開く方式は使えない。**iPhone は `calendar.google.com` を
    /// Google カレンダーのアプリで開く**ため。アプリは設定ページを表示できず、
    /// 「このカレンダーにアクセスするには…ログインしてください」とだけ表示する。
    /// つまり、URL が正しくても、開くアプリの問題で設定ページに到達できない。
    ///
    /// iPhone でも、**Google カレンダーのアプリの設定から**共有できる。そのため
    /// **URL を当てにいかず、行き方を言う**。amber の中で招待できるようにする
    /// には `calendar.acls`（審査が必要な権限）が必要なため、一般公開のときに申請する。
    private func invite() { inviting = true }

    /// **グループカレンダーを削除する**（依頼 535）。
    ///
    /// **カレンダーそのものが削除される。** 所有者が削除すると、グループの全員の画面からも消える。
    /// 「amber の設定から外す」操作ではない。元に戻す手段が無いため、タップする前に確認を表示する。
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
                // **すでに削除されていた場合も、そう表示する**（依頼 536）。その場合に
                // 「削除しました」と表示すると、amber が削除したように誤解されるため。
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
            // **日をタップすると「日」の画面へ移動する**（依頼 670）。月の表の下に日別リストを
            // 置かないため、その日の予定は日の画面で確認する。
            .onTapGesture { picked = d; mode = "day" }
        }
    }

    /// 予定の色（依頼 702）。
    ///
    /// **色を決める優先順位は core が決める**（`caltint`・依頼 711）。予定を読み込むときに決めて
    /// `paint` に入れてある。この関数は、その種類を色に変換するだけである。
    ///
    /// **青と琥珀色は core から受け取らない。** 明るい背景と暗い背景で濃さを変える色のため、
    /// `#rrggbb` に固定すると暗い背景で読めなくなる。
    ///
    /// `paint` が空になるのは、core を呼び出せなかった場合である（通常は起きない）。
    /// その場合は従来の決まりで色を決める。色が無い状態より、従来の表示のほうが読みやすいため。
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

    /// 月の表の、予定1件分のラベル（依頼 670）。
    ///
    /// **8pt の文字だけで表示する方式をやめ、色の付いたラベルにする。**
    /// 文字は 11pt で、8pt より 3pt 大きいだけだが、色の付いた背景の上に置くと読みやすい。
    /// Urecy の月表示も同じ作りで、文字は 10pt 程度である。読みやすさを決めるのは文字の大きさ
    /// ではなく、**色と、月の表を画面全体に表示すること**である。
    ///
    /// **濃く塗った予定は、グループに公開されている予定**を表す（依頼 530）。
    /// 自分だけの予定は薄い色で塗る。だれの用事かは、左の色の帯で表す（依頼 547）。
    @ViewBuilder private func dayChip(_ s: Slot) -> some View {
        let tint = tint(of: s)
        let full = CalPrefs.inGroup(s)
        let tints = tagTints(s)
        // **文字の長さでセルの幅を変えない。**
        //
        // `fixedSize()` をそのまま使うと、長いタイトルの入ったセルだけ横に広がり、
        // **隣の列を押し出して土曜日が画面の外へ出る**ため。
        // 幅を決めるのは `Color.clear` で、文字はその上に重ねて、はみ出た部分を切る。
        // `overlay` で重ねたものは、下の要素の大きさに影響しない。
        Color.clear
            .frame(height: 15)
            .overlay(alignment: .leading) {
                // **だれの用事かを示す帯が無い場合は、すき間も取らない。**
                // 空の帯でも `HStack` の間隔は残り、文字の幅が 2pt 減るため。
                HStack(spacing: tints.isEmpty ? 0 : 2) {
                    if !tints.isEmpty { tagBand(s, width: 2, height: 12) }
                    // **「…」を付けずに切る**（Urecy と同じ）。セルは横 55pt しか無く、
                    // 「…」だけで1文字分の幅を使うため。「ドライブスル」のように途中で
                    // 切れていても、**5文字目まで読めるほうが内容が分かる**
                    // （「ドラ…」では、ドライブスルーかドラッグストアか区別できない）。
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

    // MARK: その日

    /// **日の表示も、時間の目盛りに並べる**（依頼 751）。予定名の文字は大きいままにする（依頼 670）。
    private var day: some View {
        VStack(spacing: 0) {
            Timeline(days: [picked], slots: shown(on: picked),
                     from: CalPrefs.hourFrom, till: CalPrefs.hourTill, one: true,
                     tint: tint(of:), tap: openSlot,
                     add: { d, at in addAt(d, at) },
                     pickDay: { _ in }, today: Self.today)
                .contentMargins(.bottom, 24, for: .scrollContent)
            HStack(spacing: 16) {
                // **グループを始めるボタンは、設定の中ではなくここに置く**（依頼 532）。
                // 想定する利用者は IT に詳しくない人で、**PC を持っていない
                // 可能性が高い**（利用者の判断）ため、iPhone で始められる必要がある。
                // グループを作成するとこのボタンは消え、代わりに「グループへ招待」を表示する。
                if groupName.isEmpty {
                    Button { making = true } label: {
                        Label("グループを作る", systemImage: "person.2.badge.plus")
                    }
                    .disabled(busy)
                } else if side == "group" && !CalPrefs.groupId.isEmpty {
                    // **招待と削除は、作成した利用者だけに表示する。** 招待された利用者は Google 側の
                    // id を持たないため、共有設定の画面も開けず、削除もできない
                    // （どちらも作成した利用者の端末から実行してもらう）。
                    Button { invite() } label: {
                        Label("グループへ招待", systemImage: "person.2")
                    }
                    // **作成するボタンがある場合は、削除するボタンも置く**（依頼 535）。
                    // 削除すると元に戻せないため、ボタンを赤くし、タップしたあとに確認を表示する。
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

    /// 予定がタップされたときの処理。この iPhone の予定表の予定なら修正の画面を開き、
    /// ほかの予定表の予定なら修正できないことを表示し、ノートの予定ならノートを開く。
    /// 週の表と日の表で同じ処理を使う（依頼 751）。
    private func openSlot(_ s: Slot) {
        // **ほかの予定表の予定にはノートが無い。** タップしても何も起きない状態にせず、
        // 開かない理由を表示する。
        if s.isPhone {
            editing = s
            return
        }
        if s.isAway {
            fail("編集できません", "外部の予定表の予定のため、amber では編集できません。")
            return
        }
        guard let n = store.notes.first(where: { $0.path == s.path }) else { return }
        // **カレンダーの画面は自分では閉じない**（依頼 670）。一覧へ戻ってからノートを
        // 開くのは一覧の画面の役割で、カレンダーはタップされたノートを渡すだけである。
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

    /// **予定のタイトルと日時とタグを修正する**（依頼 754）。
    /// タイトルだけを修正できる作りでは、時刻を間違えた予定を削除して登録し直すしかないため。
    /// **タグは、変わった場合だけ書き込む。** 変更の無い値を書き込むと、同期先からは
    /// 「相手が修正した」と見えるため。色と「全員に通知」は渡さないので、
    /// 今の値のまま残る（`caltagset` の仕様）。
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

    /// 予定を削除する。**繰り返しの予定は、その回の日付で指定する**（依頼 754）。識別子だけで
    /// 指定すると、iOS は最初の回を返すため。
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

    /// **この予定だけの色を書き換える**（依頼 712）。`name` が空の場合は、色の指定を解除する。
    ///
    /// メモ欄の最後の行（タグと同じ行）に `#色:カーマイン` を置く。
    /// **どこを書き換えるかを決めるのは core**（`caltagset`）である。ここで
    /// 判断すると、同じ予定がデスクトップ版と iPhone 版で違う内容になるため。
    ///
    /// **利用者が書いた文章は変更しない。** 書き換えるのはその1行だけである。
    ///
    /// 文字列を組み立てるのは `CalPrefs.recolored` である。総ざらいから呼び出せるように、
    /// 画面の外に置いてある。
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

    /// 週の表。**週の予定は、時間の目盛りに並べる**（依頼 751）。
    private var week: some View {
        Timeline(days: weekDays, slots: weekDays.flatMap(shown(on:)),
                 from: CalPrefs.hourFrom, till: CalPrefs.hourTill, one: false,
                 tint: tint(of:), tap: openSlot,
                 add: { d, at in addAt(d, at) },
                 pickDay: { d in picked = d; mode = "day" }, today: Self.today)
        // 右下の「＋」の下に予定が隠れないように、下側を空ける（依頼 672）。
        .contentMargins(.bottom, 86, for: .scrollContent)
    }

    /// その日のその時刻で、登録の画面を開く。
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
            guard want.map({ "\($0.0)-\($0.1)" }) == months.map({ "\($0.0)-\($0.1)" }) else { return }   // 月を替えたあとの答えは捨てる（週・日の表でも同じ）
            slots = (slots.filter { !$0.isAway } + more).sorted {
                ($0.day, $0.at == nil ? 1 : 0, $0.at ?? "", $0.title)
                    < ($1.day, $1.at == nil ? 1 : 0, $1.at ?? "", $1.title)
            }
        }
    }

    /// 保存ディレクトリのノートの予定と、この iPhone の予定表の予定を集める。
    ///
    /// 保存ディレクトリごとに core を呼び出して予定を集める（依頼 511）。そのため、
    /// どの保存ディレクトリに置いたノートの予定も、同じ表に表示される。
    ///
    /// **1つが読めなくても、ほかの予定は集める**（依頼 729・デスクトップ版の `drawCal` と同じ）。
    /// 1つ目で失敗した時点で収集をやめると、削除された保存ディレクトリが1つあるだけで、
    /// ほかの保存ディレクトリの予定も、この iPhone の予定表の予定も表示されないため。
    /// 読めなかったことは `trouble` で返す。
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
            // この iPhone の予定表の予定（アクセスが許可されている場合のみ）。
            all += Phone.month(y, m)
        }
        return (all, bad)
    }

    /// **だれの用事かを、メモ欄から読む**（依頼 547・デスクトップ版の `readCalTags` と同じ）。
    ///
    /// 読み取るのはグループカレンダーの予定だけとする。自分だけの予定には人の名前が
    /// 入らず、ほかの予定表のメモ欄を読み取る必要も無いため。**一度にまとめて
    /// core を呼び出す**（`caltag` は文字列の一覧を受け取る）。予定の数だけ呼び出さないため。
    private func readTags(_ all: [Slot]) -> [Slot] {
        // **色は、この端末の予定表の予定すべてから読み取る**（依頼 702・案甲）。
        // だれの用事かはグループの予定にしか入らないが、色は自分だけの
        // 予定にも入るため。**ほかの予定表のメモ欄は読み取らない**（`isAway` を除外する）。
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

    /// **予定の表示色を、読み込むときに決めておく**（依頼 711）。
    ///
    /// 色を決めるのは core（`caltint`）である。この関数は、**同じ結果になる組み合わせを
    /// 二度問い合わせない**ようにするだけである。1か月分の予定の組み合わせ（予定表の色・
    /// 予定に書いてある色・種類）は、たいてい数通りしかないため。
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

    /// **自分の色の名前**（依頼 702）。ノートの前書きにも、予定表の
    /// メモ欄にも、同じ名前を書く。
    ///
    /// **自分の色を設定していない場合は、何も書かない。** 既定の色を書き込むと、
    /// 色を選択していない利用者の予定にまで色の名前が入るため（グループの予定では、
    /// その文字が相手の Google カレンダーにも表示される）。また、どちらの端末も
    /// 既定のままでは**2人が同じ色になる**ので、書き込んでも区別できない。
    /// 色で区別したい利用者は、設定で色を選択する。
    private func myColorName() -> String {
        CalPrefs.hereColor.isEmpty ? "" : CalPrefs.colorName(CalPrefs.hereColor)
    }

    /// この予定に書き込む色の名前（依頼 713）。決めるのは
    /// `CalPrefs.colorToWrite` である。総ざらいから呼び出せるように、画面の外に置いてある。
    private func chosenColor() -> String {
        CalPrefs.colorToWrite(chosen: newColor)
    }

    /// 予定を追加する。**この iPhone の予定表が使える場合は、そちらへ追加する**（依頼 460）。
    /// 利用者が普通のカレンダーとして期待する動作のため。予定表が使えない場合だけ、
    /// 従来どおりノートを作成する（画面にもそう表示する）。
    private func add() {
        let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return }
        let at = newAt.trimmingCharacters(in: .whitespacesAndNewlines)
        let end = newEnd.trimmingCharacters(in: .whitespacesAndNewlines)
        if Phone.allowed {
            // **選択された予定表に追加する**（依頼 545）。グループの場合はそのカレンダーへ
            // 書き込み、だれの用事かをメモ欄の最後の行に置く（文字列を作るのは core の
            // `caltagset` で、デスクトップ版と同じ関数を呼び出す）。
            let toGroup = newToGroup == true && !groupName.isEmpty
            // **色と「全員に通知する」も、メモ欄の最後の行に置く**
            // （依頼 701・702・利用者が案甲を選択）。
            //
            // 端末の予定表に入る予定は**ノートを持たない**ため、前書きに
            // 書く場所が無い。メモ欄に置くと予定と一緒に同期されるので、
            // 同期した相手の amber でも同じ色・同じ通知になる。
            // 文字列を作るのは core の `caltagset` で、デスクトップ版と同じ
            // 関数を呼び出す。
            //
            // **色は常に書き込む。** 書き込んでおくと、あとで設定の色を変えても
            // 古い予定の色は変わらないため（ノートの予定と同じ決まり）。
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
            // **前書きには、入力された項目だけを書く**（依頼 700・701）。値が空のキーを
            // 残すと、読み取る側が毎回「終わりがある」「アラームがある」と判定するため。
            // **自分の色を書き込む**（依頼 702）。書き込むことで、
            // 同期した先でも同じ色で表示される。設定を変えても古い予定の色は
            // 変わらない（書き込んだ時点の色が、そのノートの色になる）。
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
///
/// 画面の本体から分けた理由は、**1つの `body` にすべて書くと型検査が終わらない**ためである。
/// 見た目の都合ではなく、ビルドできるかどうかの都合である。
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
    /// その予定だけの色を書き換える（依頼 712）。空の場合は、色の指定を解除する。
    let recolor: (String) -> Void
    /// 予定を別の予定表へ移す（依頼 808）。空の名前は「自分だけ」（既定の予定表）を表す。
    let move: (Calendaring.Slot, String) -> Void

    func body(content: Content) -> some View {
        content
            .alert(failed, isPresented: Binding(
                get: { trouble != nil }, set: { if !$0 { trouble = nil } })
            ) { Button("閉じる") {} } message: { Text(trouble ?? "") }
            // **削除する前に確認する**（依頼 743・利用者がデスクトップ版にそろえると決めた）。
            .alert("この予定を削除しますか", isPresented: Binding(
                get: { doomed != nil }, set: { if !$0 { doomed = nil } })
            ) {
                Button("削除する", role: .destructive) { if let d = doomed { drop(d) } }
                Button("やめる", role: .cancel) {}
            } message: { Text("「\(doomed?.title ?? "")」を削除します。元に戻すことはできません。") }
            // **時刻は入力させず、選択させる**（依頼 493 の iPhone 版）。手で入力すると誤りが起きやすいため。
            // デスクトップ版と同じダイアログを1つ使う。項目はタイトル・終日・開始・終了（十五分刻み）。
            .sheet(isPresented: $adding) {
                EventForm(day: day, toPhone: toPhone, groupName: groupName,
                          title: $newTitle, at: $newAt, end: $newEnd,
                          toGroup: $newToGroup, tags: $newTags,
                          untilDay: $newUntil, alarmAt: $newAlarm, alarmFor: $newAlarmFor,
                          color: $newColor,
                          add: add)
                    .presentationDetents([.large])
            }
            // この iPhone の予定表の予定は、**タップすると修正できる**（ほかの予定表と
            // 違って、書き込む手段があるため）。
            .alert("予定を修正する", isPresented: Binding(
                get: { editing != nil }, set: { if !$0 { editing = nil } })
            ) {
                // **タイトル・日時・タグは、登録と同じ形の画面で修正する**（依頼 754）。
                Button("修正する") { revising = editing }
                // **この予定だけ、別の色にする**（依頼 712）。色を読み取る処理は依頼 702 で
                // 入ったが、それだけでは**利用者が色を選択する画面が無い**ため。
                //
                // 八色の一覧は、このアラートには並べず、別のダイアログ（`confirmationDialog`）に表示する。
                Button("色を変える") { coloring = editing }
                // **登録先をあとから変える**（依頼 808・PLANS.ja.md の「予定を登録するとき」）。
                // グループの予定表が無い場合は表示しない。選択させてから断らないため。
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
            // **色を選択させる**（依頼 712）。閉じるときに `coloring` を空にする。
            .confirmationDialog("この予定の色", isPresented: Binding(
                get: { coloring != nil }, set: { if !$0 { coloring = nil } }),
                titleVisibility: .visible
            ) {
                ForEach(CalPrefs.colors, id: \.hex) { c in
                    Button(c.name) { recolor(c.name) }
                }
                // **元に戻す手段を残す。** 色を選択したあとに元の色へ戻せないと、
                // 利用者が困るため。空の値を書き込むと、予定表の色に戻る。
                Button("この予定だけの色をやめる") { recolor("") }
                Button("やめる", role: .cancel) {}
            } message: {
                Text("選択した色は予定そのものに設定されるため、同期している相手の amber でも同じ色で表示されます")
            }
    }
}

/// **予定を登録するダイアログ**（デスクトップ版の `askEvent` と同じ4項目）。開始を選択すると終了は一時間後になり、
/// 終日をオンにすると時刻は選択できず、タイトルが空のままでは登録できない。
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
    /// この予定だけの色の名前（依頼 713）。空の場合は「自分の色」を使う。
    @Binding var color: String
    let add: () -> Void
    /// **選択の状態は、このダイアログが持つ**（依頼 547）。`@Binding` を直接書き換えると、
    /// 1つ選択するたびに外側の画面まで再描画され、選択のチェックマークが消えるため。
    /// 外側に値を渡すのは「登録する」をタップしたときだけとする。
    @State private var toG: Bool?
    @State private var who: [String] = []
    @Environment(\.dismiss) private var dismiss
    @State private var allDay = false
    @State private var start = "09:00"
    @State private var till = "10:00"
    @State private var said = ""
    @State private var known: [String] = []
    /// グループカレンダーが、この端末の予定表に同期されているか（依頼 545）。
    /// **名前を保存しているだけでは不十分である。** 作成した直後や、Google の
    /// アカウントをまだ iPhone に追加していない間は、予定表そのものが無いため。
    /// その状態で選択肢を表示すると、選択して「登録する」をタップしたときに「予定表がありません」
    /// と表示される。選択させておいて断る動作は、利用者にとって最も分かりにくい。
    @State private var canGroup = false
    @State private var naming = false
    @State private var typed = ""
    /// 終わりの日とアラーム（依頼 699）。
    @State private var manyDays = false
    @State private var until = Date()
    @State private var alarm = "なし"
    @State private var alarmWho = "自分だけ"
    /// **選択肢は core から取得する**（`alarmwords`・依頼 753）。デスクトップ版にも
    /// 同じ選択肢があるため、選択肢の一覧を core の1か所にまとめている。
    static let alarms: [String] = ["なし"] + ((try? Cian.call("alarmwords"))?["words"] as? [String] ?? [])

    static let times: [String] = (0..<24).flatMap { h in ["00", "15", "30", "45"].map { String(format: "%02d:", h) + $0 } }

    var body: some View {
        NavigationStack {
            Form {
                // **どこに入れるかを、最初に選択させる**（依頼 545・デスクトップ版と同じ案丙）。
                // グループカレンダーが無い場合は、選択肢が無いため表示しない。
                if canGroup {
                    Section("どこに入れる") {
                        Picker("どこに入れる", selection: $toG) {
                            Text("自分だけ").tag(Bool?.some(false))
                            Text("グループと共有").tag(Bool?.some(true))
                        }
                        .pickerStyle(.segmented)
                        .labelsHidden()
                    }
                    // **だれの用事かは、グループの予定表に追加する場合だけ確認する。** ほかの人に
                    // 公開されない予定に、誰の用事かを書く意味が無いため。
                    if toG == true {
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
                                    // **行のどこをタップしても選択できるようにする。** `.plain` に
                                    // するとタップできるのは文字の部分だけになり、
                                    // 名前の右の空いた部分をタップしても何も起きないため。
                                    .contentShape(Rectangle())
                                }
                                // **選択していない名前を、選択した色で表示しない。**
                                // `Button` の文字は既定で琥珀色になるため、すべての名前が
                                // 選択されているように見える。
                                .buttonStyle(.plain)
                            }
                            Button("＋ 名前を追加") { typed = ""; naming = true }
                        }
                    }
                }
                Section {
                    TextField("タイトル", text: $title)
                } footer: {
                    Text(toPhone ? "\(day) の予定表に登録します" : "\(day) に、ノートが一件できます")
                }
                Section {
                    Toggle("終日", isOn: $allDay)
                    Picker("開始", selection: $start) { ForEach(Self.times, id: \.self) { Text($0).tag($0) } }
                        .disabled(allDay)
                        .onChange(of: start) { _, now in till = Self.plus(now, 60) }
                    Picker("終了", selection: $till) { ForEach(Self.times, id: \.self) { Text($0).tag($0) } }
                        .disabled(allDay)
                    // **「日をまたぐ」と「いつまで」**（依頼 699・利用者が文言を決めた）。
                    //
                    // 「何日もつづく」「終わりの日」という文言は使わない。**「終わりの日」は世の終わりに読める**ため。
                    // また、「何日もつづく」は否定的な印象を与えるため。
                    // 「日をまたぐ」なら、終日の数日間の予定も、22:00〜翌 02:00 のような
                    // 夜をまたぐ予定も、同じ文言で表せる。
                    //
                    // **項目を折りたたまない**（利用者が案甲を選択）。アラームは
                    // 予定の登録のついでに付けるもので、1回タップしないと表示されない場所に置くと
                    // 使われないため。すべての項目を表示しても1画面に収まる。
                    Toggle("日をまたぐ", isOn: $manyDays)
                    if manyDays {
                        DatePicker("いつまで", selection: $until, displayedComponents: .date)
                    }
                } footer: {
                    if !said.isEmpty { Text(said).foregroundStyle(.red) }
                }
                Section {
                    Picker("アラーム", selection: $alarm) {
                        ForEach(Self.alarms, id: \.self) { Text($0).tag($0) }
                    }
                    if alarm != "なし" {
                        // **文言に「鳴らす」を使わない**（依頼 701・利用者の指定）。
                        // アラームを鳴らすのは端末で、人ではないため。オフの場合は自分の端末だけ、
                        // オンの場合は同期している全員の端末に通知する。
                        // 設定は前書きの `alarm-who` に保存されるので、変更すると全員に反映される。
                        Toggle("全員に通知する", isOn: Binding(
                            get: { alarmWho == "全員" },
                            set: { alarmWho = $0 ? "全員" : "自分だけ" }))
                    }
                } footer: {
                    // **誰に通知されるかだけを表示する**（依頼 701・利用者が文言を決めた）。
                    // 「次の同期で通知される」という時間差は、利用者が自明と判断したため書かない。
                    if alarmWho == "全員" { Text("同期相手に通知されます") }
                }
                // **作成するときに色を選択できる**（依頼 713・利用者が決めた）。
                //
                // 既定（自分の色）を先頭に置く。ほとんどの予定は既定の色を使い、
                // 色を選択しなければ従来と同じ色で登録されるため。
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
                    // 予定表を選択するまで登録できない（依頼 545）。**タップできないボタンは
                    // タップできない見た目にする。** 見た目が同じだと、利用者には「タップしても
                    // 何も起きない」状態に見えるため。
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
            // **入力を修正したら、エラーの文言を消す**（依頼 728）。消さないと、タイトルを
            // 入力したあとも「タイトルを入れてください」が残り、今の入力について誤った内容を表示するため。
            .onChange(of: [title, start, till, String(allDay), String(manyDays), Self.ymd(until)]) { _, _ in said = "" }
            .onAppear {
                allDay = at.isEmpty
                if !at.isEmpty { start = at }
                till = end.isEmpty ? Self.plus(start, 60) : end
                known = CalPrefs.tagsKnown
                canGroup = toPhone && !groupName.isEmpty && Phone.calendars.contains(groupName)
                toG = nil
                who = []
                // **ダイアログを開くたびに「自分の色」へ戻す**（依頼 713）。前に一度
                // 選択した色が通知せずに次の予定にも付くと、利用者が気づかないまま
                // 色の意味が崩れるため。
                color = ""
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
        // **日をまたがない場合は、キーそのものを書かない**（依頼 700）。空の
        // `until:` が前書きに残ると、読み取る側は「終わりがある」と判定して毎回計算するため。
        untilDay = manyDays ? Self.ymd(until) : ""
        alarmAt = alarm == "なし" ? "" : alarm
        // **通知先が自分だけの場合は、キーを書かない**（依頼 701）。既定値を前書きに
        // 書いても、読み取る側の処理が増えるだけのため。
        alarmFor = (alarm == "なし" || alarmWho != "全員") ? "" : "全員"
        add()
        dismiss()
    }

    /// 予定を登録してよいかを確認する。登録できない場合は、画面に表示する文言を返す。
    ///
    /// **夜をまたぐ予定（22:00〜翌 02:00）も登録できる**（依頼 728）。終わりの日が
    /// 始まりの日より後の場合は、時刻の前後を問わない。
    /// **「いつまで」が始まりの日より前の場合は断る。** 断らないと、iOS の
    /// 予定表には一日だけの予定として登録され、ノートには前後が逆の `until:` が残るため。
    ///
    /// **判定するのは core**（`evcheck`・依頼 753）。デスクトップ版と iPhone 版で決まりが
    /// 分かれると、同じ予定が片方でだけ登録できるようになるため。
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
