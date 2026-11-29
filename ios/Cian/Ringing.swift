import SwiftUI

/// ノートの通知と、繰り返しの設定。
struct Ringing: View {
    let note: Note
    @Binding var text: String
    let store: NotesStore
    @Environment(\.dismiss) private var dismiss

    @State private var r = Reminder()
    @State private var onceOn = false
    @State private var when = Date()
    @State private var everyOn = false
    @State private var kind = "weekly"
    @State private var day = 2
    @State private var monthDay = 1
    @State private var clock = Date()

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Toggle("一度だけ知らせる", isOn: $onceOn)
                    if onceOn {
                        DatePicker("いつ", selection: $when)
                    }
                }

                Section {
                    Toggle("繰り返す", isOn: $everyOn)
                    if everyOn {
                        Picker("間隔", selection: $kind) {
                            Text("毎日").tag("daily")
                            Text("毎週").tag("weekly")
                            Text("毎月").tag("monthly")
                        }
                        .pickerStyle(.segmented)
                        if kind == "weekly" {
                            Picker("曜日", selection: $day) {
                                ForEach(0..<7, id: \.self) { Text(Bell.dayLabels[$0]).tag($0) }
                            }
                            .pickerStyle(.segmented)
                        }
                        if kind == "monthly" {
                            Picker("日", selection: $monthDay) {
                                ForEach(1...31, id: \.self) { Text("\($0) 日").tag($0) }
                            }
                        }
                        DatePicker("時刻", selection: $clock, displayedComponents: .hourAndMinute)
                    }
                } footer: {
                    // 繰り返しの動作を正しく説明するための一文である。iOS はファイルを書き込ませる
                    // ためにアプリを起動しないため、繰り返しのノートは、利用者が amber を開いた
                    // ときにだけ作成される。この文がないと、利用者は時刻にノートが作成されると誤解するため。
                    Text("繰り返しの通知は、設定した時刻に届きます。その日のノートは、次に ambər を開いたときに作成されます（iPhone はアプリを自動で起動しないため）。")
                }
            }
            .navigationTitle("通知設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("やめる") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) { Button("決定") { apply() }.bold() }
            }
            .task { load() }
        }
    }

    private func load() {
        r = (try? store.reminder(of: text)) ?? Reminder()
        onceOn = !r.once.isEmpty
        if let at = date(r.once) { when = at }
        everyOn = r.repeats
        if r.repeats {
            kind = r.kind
            if r.kind == "weekly" { day = r.n }
            if r.kind == "monthly" { monthDay = r.n }
            var c = DateComponents()
            c.hour = r.hour; c.minute = r.minute
            clock = Calendar.current.date(from: c) ?? clock
        }
    }

    private func apply() {
        var out = text
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd HH:mm"
        out = (try? Self.written(out, had: r, once: onceOn ? f.string(from: when) : nil, store)) ?? out

        var next = Reminder()
        next.once = onceOn ? f.string(from: when) : ""
        if everyOn {
            let c = Calendar.current.dateComponents([.hour, .minute], from: clock)
            next.kind = kind
            next.n = kind == "weekly" ? day : (kind == "monthly" ? monthDay : 0)
            next.hour = c.hour ?? 9
            next.minute = c.minute ?? 0
        }
        out = (try? store.field(out, "repeat", next.repeatLine)) ?? out
        text = out
        Bell.set(note, next)
        dismiss()
    }

    /// 「一度だけ知らせる」の設定を、front matter の `remind:` に書き込む。
    ///
    /// **終日の予定は変更しない**（依頼 724）。この画面が読み取れるのは時刻のある
    /// 一度だけの通知だけで、終日の予定（`remind: 2026-12-05`）があっても「一度だけ
    /// 知らせる」はオフの状態で開く。そのまま「決定」をタップした場合に `remind:` を消すと、
    /// 通知設定の画面を開いて閉じただけで、カレンダーの予定が消えるため。
    static func written(_ text: String, had: Reminder, once: String?, _ store: NotesStore) throws -> String {
        if let once { return try store.field(text, "remind", once) }
        if !had.day.isEmpty { return text }
        return try store.field(text, "remind", nil)
    }

    private func date(_ s: String) -> Date? {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd HH:mm"
        return f.date(from: s)
    }
}
