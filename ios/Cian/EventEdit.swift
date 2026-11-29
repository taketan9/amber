import SwiftUI

/// **予定を修正する画面**（依頼 754）。
///
/// 修正できる項目は、デスクトップ版（`askEvent` の修正の形）と同じである。
/// 対象は、タイトル・日付・終日・開始・終了・日をまたぐ（いつまで）と、
/// グループの予定の場合は「だれの」である。
///
/// **登録先・アラーム・色は表示しない。** 登録先を変えることは別の予定表へ移すことに
/// なり、色は「色を変える」で修正するため。
struct EventEdit: View {
    let slot: Calendaring.Slot
    /// グループカレンダーの名前（空の場合は、まだ作成していない）。
    let groupName: String
    let save: (Change) -> Void

    /// 修正した内容。`at` が `nil` の場合は終日、`until` は日をまたぐ予定の最後の日を表す。
    /// `tags` はグループの予定の場合だけ値が入る。
    struct Change {
        let title: String
        let day: String
        let at: String?
        let end: String?
        let until: String?
        let tags: [String]?
    }

    @Environment(\.dismiss) private var dismiss
    @State private var title = ""
    @State private var date = Date()
    @State private var allDay = false
    @State private var start = "09:00"
    @State private var till = "10:00"
    @State private var manyDays = false
    @State private var until = Date()
    @State private var who: [String] = []
    @State private var known: [String] = []
    @State private var said = ""
    @State private var naming = false
    @State private var typed = ""
    /// 現在の予定の内容を入力欄に設定し終えたか。**設定し終えるまでは、開始を変更しても
    /// 終了を一時間後に設定し直さない。** 設定し直すと、画面を開いただけで終わりの時刻が変わるため。
    @State private var ready = false

    private var isGroup: Bool { !groupName.isEmpty && slot.from == groupName }

    /// 十五分刻みの時刻に、現在の予定の時刻を加えた一覧。予定表アプリで 10:10 と入力した
    /// 予定を開いても、その時刻が選択肢から消えないようにするため。
    private func choices(_ now: String) -> [String] {
        EventForm.times.contains(now) || now.isEmpty ? EventForm.times : (EventForm.times + [now]).sorted()
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("タイトル", text: $title)
                }
                Section {
                    DatePicker("日付", selection: $date, displayedComponents: .date)
                    Toggle("終日", isOn: $allDay)
                    Picker("開始", selection: $start) { ForEach(choices(start), id: \.self) { Text($0).tag($0) } }
                        .disabled(allDay)
                        .onChange(of: start) { _, now in if ready { till = EventForm.plus(now, 60) } }
                    Picker("終了", selection: $till) { ForEach(choices(till), id: \.self) { Text($0).tag($0) } }
                        .disabled(allDay)
                    Toggle("日をまたぐ", isOn: $manyDays)
                    if manyDays {
                        DatePicker("いつまで", selection: $until, displayedComponents: .date)
                    }
                } footer: {
                    if !said.isEmpty { Text(said).foregroundStyle(.red) }
                }
                if isGroup {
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
                                // 行のどこをタップしても選択できるようにする（`EventForm` と同じ）。
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                        }
                        Button("＋ 名前を追加") { typed = ""; naming = true }
                    }
                }
            }
            .navigationTitle("予定を修正する")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("やめる") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("修正する") { go() }.bold() }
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
            // 入力を修正したら、エラーの文言を消す（依頼 728 と同じ）。
            .onChange(of: [title, start, till, String(allDay), String(manyDays),
                           EventForm.ymd(date), EventForm.ymd(until)]) { _, _ in said = "" }
            .onAppear(perform: fill)
        }
    }

    /// 現在の予定の内容を入力欄に設定して、画面を開く。
    private func fill() {
        let span = slot.span
        title = slot.title
        let first = span?.first ?? slot.day
        let last = span?.last ?? first
        date = Self.date(first) ?? Date()
        allDay = span?.allDay ?? (slot.at == nil)
        if !allDay {
            start = span?.firstAt.isEmpty == false ? span!.firstAt : (slot.at ?? "09:00")
            let end = span?.lastAt ?? ""
            till = end.isEmpty ? EventForm.plus(start, 60) : end
        }
        manyDays = last > first
        until = Self.date(manyDays ? last : first) ?? date
        known = CalPrefs.tagsKnown
        who = slot.tags
        // 予定に付いている名前のうち、この端末がまだ読み込んでいない名前も表示する。
        for t in slot.tags where !known.contains(t) { known.append(t) }
        DispatchQueue.main.async { ready = true }
    }

    private func go() {
        let day = EventForm.ymd(date)
        let last = manyDays ? EventForm.ymd(until) : day
        if let why = EventForm.check(title: title, allDay: allDay, start: start, till: till,
                                     day: day, lastDay: last) {
            said = why
            return
        }
        save(Change(title: title.trimmingCharacters(in: .whitespacesAndNewlines),
                    day: day, at: allDay ? nil : start, end: allDay ? nil : till,
                    until: manyDays && last > day ? last : nil,
                    tags: isGroup ? who : nil))
        dismiss()
    }

    static func date(_ ymd: String) -> Date? {
        let f = DateFormatter()
        f.calendar = Calendar(identifier: .gregorian)
        f.dateFormat = "yyyy-MM-dd"
        return f.date(from: ymd)
    }
}
