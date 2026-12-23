#if DEBUG
import Foundation
import UserNotifications

/// 総ざらいの項目が進まない場合に、止まった項目の名前を表示して、失敗として終了する。
/// 総ざらいはメインスレッドで動くため、メインスレッドが止まっても数えられるように別のスレッドで監視する。
enum WalkGuard {
    private static let lock = NSLock()
    nonisolated(unsafe) private static var idle = 0
    nonisolated(unsafe) private static var doing = "（開始前）"
    /// 進まない時間の上限（秒）。`STALL` で変更できる。
    private static let limit = Int(ProcessInfo.processInfo.environment["STALL"] ?? "") ?? 300

    /// 項目を始めるたびに呼び、進まない時間の計測を 0 に戻す。
    static func tick(_ name: String) {
        lock.lock(); defer { lock.unlock() }
        idle = 0
        doing = name
    }

    static func start() {
        Thread.detachNewThread {
            while true {
                Thread.sleep(forTimeInterval: 1)
                lock.lock()
                idle += 1
                let (seconds, name) = (idle, doing)
                lock.unlock()
                if seconds < limit { continue }
                print("✗ \(limit) 秒進まないため中止しました（止まった項目: \(name)）")
                print("1 件おかしいです")
                fflush(stdout)
                exit(1)
            }
        }
    }
}

/// iPhone 版の総ざらい（依頼 448）。`scripts/walk-phone.sh` が起動オプション `--walk` を付けて実行する。
/// 画面の下にある関数を順に呼び出して結果を確認する。詳しい説明: docs/source-notes.ja.md
@MainActor
enum Walk {
    static var asked: Bool { ProcessInfo.processInfo.arguments.contains("--walk") }

    private static var bad: [(String, String)] = []
    private static var ran = 0
    /// シミュレータに対象が無いために確認できなかった内容。件数の前に出力する。
    private static var skipped: [String] = []

    /// 項目を1つ実行し、例外が発生しないかと、結果が正しいかを確認する。
    /// `body` は、合格の場合に nil を、不合格の場合に記録へ残す理由を返す。
    private static func step(_ name: String, _ body: () throws -> String?) {
        ran += 1
        WalkGuard.tick(name)
        do {
            if let why = try body() { bad.append((name, why)) }
        } catch {
            bad.append((name, error.localizedDescription))
        }
    }

    private static func step(_ name: String, _ body: () async throws -> String?) async {
        ran += 1
        WalkGuard.tick(name)
        do {
            if let why = try await body() { bad.append((name, why)) }
        } catch {
            bad.append((name, error.localizedDescription))
        }
    }

    static func run() async {
        let store = NotesStore()
        // 総ざらい専用のフォルダで実行する。
        // 利用者のノートを変更しないためと、総ざらいからはフォルダの選択画面を操作できないためである。
        store.useOwn()
        store.reload()

        // MARK: 一。始まり
        step("サンプルが入る") {
            let put = store.addWelcome()
            return store.notes.isEmpty ? "一本も入りませんでした（置いたのは \(put) 本）" : nil
        }
        step("二度目は増えない") {
            let before = store.notes.count
            _ = store.addWelcome()
            return store.notes.count == before ? nil
                : "\(before) 本が \(store.notes.count) 本になりました"
        }

        // MARK: 二。ノート1件
        var made: Note?
        step("ノートを作る") {
            made = try store.make(titled: "総ざらい")
            return made == nil ? "作れませんでした" : nil
        }
        guard let note = made else { return finish() }

        step("開いて、読める") {
            let (text, stamp) = try store.open(note)
            if text.isEmpty { return "中身が空です" }
            if stamp.isEmpty { return "スタンプ（更新の確認に使う値）がありません" }
            return nil
        }
        step("入力して保存すると、同じ文字を読み返せる") {
            let (text, stamp) = try store.open(note)
            let want = text + "\n打った行。\n"
            guard case .ok = try store.save(note, text: want, stamp: stamp) else {
                return "保存できませんでした"
            }
            let (again, _) = try store.open(note)
            return again == want ? nil : "書いた文字と読んだ文字が違います"
        }
        step("スタンプが古いと、通知せずに上書きすることはない") {
            let (text, stamp) = try store.open(note)
            // 別の端末が先に保存した状態を作り、スタンプ（core の `stamp`）を変える。
            // 作ったスタンプを渡すと、形が違う場合に core が競合の確認を省くため、実際に保存して変える。
            _ = try store.save(note, text: text + "よそから。\n", stamp: "", force: true)
            // 自分の端末は、古いスタンプのまま保存しようとする。
            if case .ok = try store.save(note, text: text + "こちらから。\n", stamp: stamp) {
                return "古いスタンプで書き込めてしまいました"
            }
            return nil
        }
        step("前書きと本文に分かれる") {
            let (text, _) = try store.open(note)
            let (head, body) = try store.split(text)
            if !head.hasPrefix("---") { return "前書きが前書きに見えません: \(head.prefix(20))" }
            if body.contains("title:") { return "前書きが本文に漏れています" }
            return nil
        }
        step("かたまりに分かれる") {
            let (text, _) = try store.open(note)
            let (_, body) = try store.split(text)
            return try store.blocks(of: body).isEmpty ? "一つも組めません" : nil
        }

        await noteOpsA(store, note)
        await noteOpsB(store, note)
        await pictureWalk(store, note)
        await calWalk(store, note)
        // MARK: 三の五。iPhone の予定表（依頼 460）
        // iPhone の予定表は iCal と違って書き込めるため、参照だけでなく追加・修正・削除も確認する。
        if Phone.allowed {
            await phoneWalkA(store, note)
            await phoneWalkB(store, note)
        } else {
            step("iPhone の予定表") { "許可されていません（走査の前に grant していますか）" }
        }

        await importWalk(store, note)
        await prefsWalkA(store, note)
        await prefsWalkB(store, note)
        await prefsWalkC(store, note)

        // MARK: 四の五。タブ（依頼 555・利用者が依頼 522 の仮のタブを撤回した）
        let desk = Desk()
        desk.store = store
        await tabWalkA(store, note, desk)
        await tabWalkB(store, note, desk)
        await tabWalkC(store, note, desk)

        await alarmAndPictureWalk(store)

        // MARK: 五。「表示」画面の総当たり（位置 × 操作・`Mesh`）
        let grid = await Mesh.run()
        ran += grid.ran
        bad.append(contentsOf: grid.bad)

        finish()
    }

    /// 三。ノートに対する操作（タグ・ブックマーク・複製など）の前半。
    private static func noteOpsA(_ store: NotesStore, _ note: Note) async {
        // MARK: 三。ノートに対する操作のすべて
        step("タグを付ける") {
            let (text, stamp) = try store.open(note)
            let out = try store.tagged(text, ["仕事", "段取り"])
            _ = try store.save(note, text: out, stamp: stamp)
            store.reload()   // 保存では一覧を読み直さないため、総ざらいが読み直す
            let now = store.notes.first { $0.path == note.path }
            return now?.tags.contains("仕事") == true ? nil : "タグが読み返せません"
        }
        step("チェックを押す") {
            let out = try store.checked("- [ ] 牛乳\n", line: 0, done: true)
            return out.contains("- [x]") ? nil : "チェックが入りません: \(out)"
        }
        step("画像の大きさを変える") {
            let out = try store.sized("![画像](a.png)", width: "200")
            if !out.contains("w:200") { return "大きさが入りません: \(out)" }
            let off = try store.sized(out, width: nil)
            return off.contains("w:") ? "大きさが外れません: \(off)" : nil
        }
        step("絵文字の表がある") {
            let table = try Cian.call("emoji")
            let groups = table["groups"] as? [[String: Any]] ?? []
            let first = table["first"] as? [String] ?? []
            if groups.isEmpty { return "組がありません" }
            if !first.contains("👍") || !first.contains("👌") { return "よく使う二十四に 👍👌 がありません" }
            return nil
        }
        step("★ を付けて、外す") {
            let on = store.notes.first { $0.path == note.path }!
            try store.star(on, on: "あとで")
            let mid = store.notes.first { $0.path == note.path }
            if mid?.star != "あとで" { return "付きません（いまは \(mid?.star ?? "なし")）" }
            try store.star(mid!, on: nil)
            return store.notes.first { $0.path == note.path }?.star == nil
                ? nil : "外れません"
        }
        step("フォルダを作って、移して、戻す") {
            try store.makeBook("段取り")
            let n = store.notes.first { $0.path == note.path }!
            try store.move(n, to: "段取り")
            guard let moved = store.notes.first(where: { $0.title == n.title }) else {
                return "移した先で見つかりません"
            }
            if !moved.path.contains("段取り") { return "移っていません: \(moved.path)" }
            try store.move(moved, to: nil)
            guard let back = store.notes.first(where: { $0.title == n.title }) else {
                return "戻した先で見つかりません"
            }
            return back.path == n.path ? nil : "元の場所に戻っていません: \(back.path)"
        }
        step("複製すると、二本になる") {
            let before = store.notes.count
            let n = store.notes.first { $0.title == "総ざらい" }!
            _ = try store.duplicate(n)
            return store.notes.count == before + 1 ? nil
                : "\(before) 本が \(store.notes.count) 本になりました"
        }
        step("探すと、見つかる") {
            let hit = store.matching("総ざらい")
            return hit.isEmpty ? "一本も見つかりません" : nil
        }
        step("現在の内容を履歴に保存し、読み返せる") {
            let n = store.notes.first { $0.title == "総ざらい" }!
            let (text, _) = try store.open(n)
            _ = try store.keepNow(path: n.path, text: text)
            let past = try Cian.call("history", ["root": store.rootPath, "path": n.path])
            let rows = past["versions"] as? [[String: Any]] ?? []
            return rows.isEmpty ? "一世代も残っていません" : nil
        }
        step("同時に書いても、どちらも消えない") {
            let n = store.notes.first { $0.title == "総ざらい" }!
            let (was, stamp) = try store.open(n)
            // 相手の端末が先に保存した状態を作る。
            _ = try store.save(n, text: was + "向こうの行。\n", stamp: stamp, force: true)
            // 自分の端末は、古い内容をもとに保存しようとする。
            let out = try store.merge(n, was: was, ours: was + "こちらの行。\n")
            if !out.text.contains("向こうの行。") { return "向こうの行が消えました" }
            if !out.text.contains("こちらの行。") { return "こちらの行が消えました" }
            return nil
        }
    }

    /// 三。ノートに対する操作の後半。
    private static func noteOpsB(_ store: NotesStore, _ note: Note) async {
        step("削除の確認の文が、元に戻せないことを表示する") {
            let n = store.notes.first { $0.title == "総ざらい" }!
            let title = ContentView.dropTitle(n)
            if title.contains("ゴミ箱") { return "タイトルがゴミ箱へ入れる操作に見えます: \(title)" }
            if !title.contains("削除") { return "タイトルに「削除」がありません: \(title)" }
            return ContentView.dropWords.contains("元に戻せません") ? nil : "元に戻せないことが表示されません"
        }
        step("削除すると、一覧から消え、ファイルも残らない") {
            let n = store.notes.first { $0.title == "総ざらい" }!
            try store.remove(n)
            if FileManager.default.fileExists(atPath: n.path) { return "ファイルが残っています" }
            return store.notes.contains { $0.path == n.path }
                ? "まだ一覧にいます" : nil
        }

        // 保存ディレクトリの場所を変えたときに表示する件数は、ノートの件数とする（依頼 314・デスクトップ版と同じ）。
        // core の `migrate` は画像も数えるため、ノート 2 件と画像 1 枚では 3 を返す。
        step("保存ディレクトリを移すと、ノートの件数を返す（画像は数えない）") {
            let base = FileManager.default.temporaryDirectory
                .appendingPathComponent("移す-\(Int(Date().timeIntervalSince1970))", isDirectory: true)
            let from = base.appendingPathComponent("元", isDirectory: true)
            let to = base.appendingPathComponent("先", isDirectory: true)
            // 記録しない: 試験の後片付けで、失敗しても試験の結果に影響しないため。
            defer { try? FileManager.default.removeItem(at: base) }
            try FileManager.default.createDirectory(at: from.appendingPathComponent("仕事"), withIntermediateDirectories: true)
            try FileManager.default.createDirectory(at: from.appendingPathComponent("attachments"), withIntermediateDirectories: true)
            try FileManager.default.createDirectory(at: to, withIntermediateDirectories: true)
            try "# 一つ目\n".write(to: from.appendingPathComponent("一つ目.md"), atomically: true, encoding: .utf8)
            try "# 二つ目\n".write(to: from.appendingPathComponent("仕事/二つ目.md"), atomically: true, encoding: .utf8)
            try Data([0x89, 0x50, 0x4E, 0x47]).write(to: from.appendingPathComponent("attachments/絵.png"))
            let n = try store.migrate(from: from, to: to)
            if !FileManager.default.fileExists(atPath: to.appendingPathComponent("attachments/絵.png").path) {
                return "画像が移っていません"
            }
            return n == 2 ? nil : "\(n) 件と数えました（ノートは 2 件）"
        }

        // 「コード」画面の書式のボタンの結果は、デスクトップ版と同じく core の `mark` と `blockEnd` が決める。
        step("コード画面：書式のボタンの結果がデスクトップ版と同じになる") {
            func run(_ text: String, _ at: Int, _ len: Int, _ kind: String, _ with: String) throws -> String {
                let e = try Marks.mark(text, NSRange(location: at, length: len), kind, with)
                return (text as NSString).replacingCharacters(in: e.at, with: e.with)
            }
            let cases: [(String, Int, Int, String, String, String)] = [
                ("- 買い物", 2, 0, "line", "> ", "> 買い物"),
                ("| 掃除 | 片づけ |", 2, 0, "line", "- ", "| 掃除 | 片づけ |"),
                ("# 見出し", 2, 0, "line", "- ", "- 見出し"),
                ("- [x] やった", 2, 0, "line", "1. ", "1. [x] やった"),
                ("**太字**", 0, 6, "wrap", "**", "太字"),
                ("前\n一行目\n二行目\n後", 2, 7, "line", "- ", "前\n- 一行目\n- 二行目\n後"),
                ("見出し😀", 3, 0, "heading", "", "# 見出し😀"),
                ("> [!NOTE]\n> 中身", 12, 0, "line", "> ", "中身"),
            ]
            for (text, at, len, kind, with, want) in cases {
                let got = try run(text, at, len, kind, with)
                if got != want { return "\(kind)「\(with)」: \(text.debugDescription) → \(got.debugDescription)（\(want.debugDescription) のはず）" }
            }
            return nil
        }
        step("コード画面：選択せずに太字を押すと、カーソルが記号のあいだに入る") {
            let e = try Marks.mark("あい", NSRange(location: 1, length: 0), "wrap", "**")
            return e.with == "****" && e.then.location == 3 ? nil : "\(e.with) / \(e.then.location)"
        }
        step("コード画面：表と水平線は、カーソルのある段落を分けずに後ろへ入る") {
            let text = "一行目の段落\n続きの行\n\n次の段落"
            let e = try Marks.afterBlock(text, NSRange(location: 2, length: 0), "---")
            let got = (text as NSString).replacingCharacters(in: e.at, with: e.with)
            let want = "一行目の段落\n続きの行\n\n---\n\n次の段落"
            return got == want ? nil : got.debugDescription
        }
        step("コード画面：コードブロックは、文の途中なら改行してから入る") {
            let text = "あいう"
            let e = Marks.block(text, NSRange(location: 3, length: 0), "```\n\n```\n", caret: 4)
            let got = (text as NSString).replacingCharacters(in: e.at, with: e.with)
            return got == "あいう\n```\n\n```\n" && e.then.location == 8 ? nil : "\(got.debugDescription) / \(e.then.location)"
        }
    }

    /// 三の二。使われていない画像（依頼 449）。
    // MARK: 四の六。「全員に通知」の予定と、画像を読み取るフォルダの範囲

    private static func alarmAndPictureWalk(_ store: NotesStore) async {
        await step("通知：「全員に通知」のノートの通知が、予定表の通知を登録した後も残る") {
            let center = UNUserNotificationCenter.current()
            // 仮の許可（`provisional`）は、確認の画面を表示せずに得られる。
            guard try await center.requestAuthorization(options: [.alert, .sound, .provisional]) else {
                return "通知の仮の許可を得られません"
            }
            let f = DateFormatter()
            f.dateFormat = "yyyy-MM-dd HH:mm"
            guard let n = try store.make(titled: "全員に通知の試し") else { return "ノートを作成できません" }
            let (text, stamp) = try store.open(n)
            var next = try store.field(text, "remind", f.string(from: Date().addingTimeInterval(7200)))
            next = try store.field(next, "alarm-who", "全員")
            _ = try store.save(n, text: next, stamp: stamp)
            store.reload()
            store.catchUp()
            try await Task.sleep(nanoseconds: 1_000_000_000)
            let mine = { await center.pendingNotificationRequests().map(\.identifier)
                .filter { $0.hasSuffix("/全員に通知の試し.md#shared") } }
            let kept = await mine()
            // ノートを削除した後は、通知も取り消す。
            try store.remove(n)
            store.reload()
            store.catchUp()
            try await Task.sleep(nanoseconds: 1_000_000_000)
            let left = await mine()
            if kept.count != 1 { return "登録した通知が取り消されました（\(kept.count) 件）" }
            return left.isEmpty ? nil : "削除したノートの通知が残っています"
        }
        step("表示：画像は、ノートのフォルダの中だけを読み取る") {
            let folder = URL(fileURLWithPath: "/tmp/Notes")
            let inside = Paper.Waiter.file("/attachments/図.png", in: folder)?.path
            if inside != "/tmp/Notes/attachments/図.png" { return "中の画像: \(inside ?? "なし")" }
            for bad in ["/../Notes2/a.png", "/../a.png", "/attachments/../../Notes2/a.png"] {
                if let at = Paper.Waiter.file(bad, in: folder) { return "外のファイルを読み取れます: \(at.path)" }
            }
            return nil
        }
    }

    private static func pictureWalk(_ store: NotesStore, _ note: Note) async {
        // MARK: 三の二。使われていない画像（依頼 449）
        step("使われていない画像だけを数える") {
            guard let root = store.rootURL else { return "保存場所がありません" }
            let pics = root.appendingPathComponent("attachments")
            try FileManager.default.createDirectory(at: pics, withIntermediateDirectories: true)
            let used = pics.appendingPathComponent("走査-1.png")
            let idle = pics.appendingPathComponent("走査-2.png")
            try Data([0x89, 0x50, 0x4E, 0x47]).write(to: used)
            try Data([0x89, 0x50, 0x4E, 0x47, 0x00]).write(to: idle)
            guard let n = try store.make(titled: "画像のノート") else { return "作れませんでした" }
            let (text, stamp) = try store.open(n)
            _ = try store.save(n, text: text + "\n![](attachments/走査-1.png)\n", stamp: stamp)

            let got = try Cian.call("spare", ["path": root.path])
            let rows = (got["pictures"] as? [[String: Any]] ?? [])
                .compactMap { $0["rel"] as? String }
            if rows.contains(where: { $0.contains("走査-1") }) {
                return "使っている画像が出ています"
            }
            if !rows.contains(where: { $0.contains("走査-2") }) {
                return "使っていない画像が出ていません"
            }
            if let unsure = got["unsure"] as? [String], !unsure.isEmpty {
                return "読めないノートがあります: \(unsure.joined(separator: "・"))"
            }
            // 削除できることも確認する。数えるだけでは、不要な画像を片づけられないため。
            let at = (got["pictures"] as? [[String: Any]] ?? [])
                .first { ($0["rel"] as? String ?? "").contains("走査-2") }?["path"] as? String
            _ = try Cian.call("delete", ["path": at ?? ""])
            return FileManager.default.fileExists(atPath: idle.path)
                ? "消えていません" : nil
        }
    }

    /// 三の三・三の四。カレンダーと、ほかの予定表（依頼 454・456）。
    private static func calWalk(_ store: NotesStore, _ note: Note) async {
        // MARK: 三の三。カレンダー（依頼 454）
        step("カレンダーに、一度きりと繰り返しが並ぶ") {
            guard let n = try store.make(titled: "面談") else { return "作れませんでした" }
            let (text, stamp) = try store.open(n)
            let one = try Cian.call("setfield", [
                "text": text, "key": "remind", "value": "2026-09-09 14:00",
            ])
            _ = try store.save(n, text: one["text"] as? String ?? text, stamp: stamp)

            guard let w = try store.make(titled: "週報") else { return "作れませんでした" }
            let (wt, ws) = try store.open(w)
            let many = try Cian.call("setfield", [
                "text": wt, "key": "repeat", "value": "weekly wed 09:00",
            ])
            _ = try store.save(w, text: many["text"] as? String ?? wt, stamp: ws)

            let got = try Cian.call("month", [
                "path": store.rootPath, "year": 2026, "month": 9,
            ])
            let rows = got["days"] as? [[String: Any]] ?? []
            let once = rows.filter { ($0["kind"] as? String) == "once" && ($0["title"] as? String) == "面談" }
            let rep = rows.filter { ($0["kind"] as? String) == "repeat" && ($0["title"] as? String) == "週報" }
            if once.count != 1 { return "一度きりが \(once.count) 件です" }
            if rep.count != 5 { return "毎週水曜が \(rep.count) 回です" }
            if (once[0]["at"] as? String) != "14:00" { return "時刻が違います" }
            return nil
        }

        // MARK: 三の四。ほかの予定表（依頼 456）
        if let site = ProcessInfo.processInfo.environment["SITE"] {
            await step("iCal（.ics）の予定表を読み込む") {
                guard let ics = Clipping.reach(site + "away.ics") else { return "試験用の URL を許可しません: \(site)" }
                let text = try await Away.fetch(ics)
                let name = try Away.check(text)
                if name != "家の予定" { return "名前が \(name) です" }
                Away.feeds = [Away.Feed(url: ics.absoluteString, name: name)]

                let got = await Away.month(2026, 9)
                let trip = got.filter { $0.title == "旅行" }.map(\.day)
                let bin = got.filter { $0.title == "ごみ出し" }
                if trip.count != 3 { return "終日でまたぐものが \(trip.count) 日です" }
                if trip.first != "2026-09-21" { return "またぐ初日が \(trip.first ?? "") です" }
                if bin.count != 4 { return "毎週月曜が \(bin.count) 回です" }
                guard let one = got.first(where: { $0.title == "歯医者" }) else {
                    return "時刻つきのものが出ていません"
                }
                if one.at != "18:30" { return "時刻が \(one.at ?? "なし") です" }
                if one.place != "駅前" { return "場所が読めていません" }
                if !one.isAway { return "iCal の予定表の予定として扱われていません" }
                Away.feeds = []
                return nil
            }
        }
    }

    /// 三の五。手元の iPhone の予定表への追加・修正・削除と、日をまたぐ予定（依頼 460）。
    private static func phoneWalkA(_ store: NotesStore, _ note: Note) async {
        step("iPhone の予定表に、追加・修正・削除できる") {
            let day = "2026-09-11"
            let name = "走査の予定 \(Int(Date().timeIntervalSince1970))"
            try Phone.add(title: name, day: day, at: "11:00")

            var got = Phone.month(2026, 9)
            guard let made = got.first(where: { $0.title == name }) else {
                return "追加した予定が表示されません"
            }
            if made.day != day { return "日が \(made.day) です" }
            if made.at != "11:00" { return "時刻が \(made.at ?? "なし") です" }
            if !made.isPhone { return "この iPhone のものだと分かりません" }

            try Phone.rename(made.path, to: name + "・直した")
            got = Phone.month(2026, 9)
            if !got.contains(where: { $0.title == name + "・直した" }) {
                return "直したのに、タイトルが変わっていません"
            }

            try Phone.drop(made.path)
            got = Phone.month(2026, 9)
            if got.contains(where: { $0.title.hasPrefix(name) }) {
                return "消したのに、まだあります"
            }
            return nil
        }
        // 時刻つきで日をまたぐ予定は、終わりの日まで並ぶことを確認する（RQ-F-CAL-09・依頼 718）。
        // 並べ方は core の `calspread` が決め、二日目から後は時刻を表示しない。
        step("iPhone の予定表：時刻つきで日をまたぐ予定は、終わりの日まで並ぶ") {
            let name = "走査の旅行 \(Int(Date().timeIntervalSince1970))"
            try Phone.add(title: name, day: "2026-09-14", at: "09:00", end: "10:00", until: "2026-09-16")
            let got = Phone.month(2026, 9).filter { $0.title == name }
            defer { if let one = got.first { try? Phone.drop(one.path) } }
            let seen = got.map { "\($0.day) \($0.at ?? "-")" }.sorted()
            let want = ["2026-09-14 09:00", "2026-09-15 -", "2026-09-16 10:00"]
            if seen != want { return "並びが違います: \(seen.joined(separator: "、"))" }
            return nil
        }
    }

    /// 三の五。手元の iPhone の予定表の日時の修正と、繰り返しの予定（依頼 754・755）。
    private static func phoneWalkB(_ store: NotesStore, _ note: Note) async {
        // 予定の日時を、夜をまたぐ日時に修正できることを確認する（依頼 754）。
        // 予定表の並びと終わりの時刻に、修正した内容が反映されたかを調べる。
        step("iPhone の予定表：予定の日時を直すと、日をまたぐ形にもなる") {
            let name = "走査の夜勤 \(Int(Date().timeIntervalSince1970))"
            try Phone.add(title: name, day: "2026-09-21", at: "09:00", end: "10:00")
            guard let one = Phone.month(2026, 9).first(where: { $0.title == name }) else {
                return "追加した予定が表示されません"
            }
            defer { try? Phone.drop(one.path) }
            guard let span = one.span, span.first == "2026-09-21", span.firstAt == "09:00",
                  span.lastAt == "10:00", !span.allDay else {
                return "始まりと終わりを持っていません: \(String(describing: one.span))"
            }
            try Phone.update(one.path, occurrence: span.first, title: name, day: "2026-09-22",
                             at: "22:00", end: "02:00", until: "2026-09-23")
            let seen = Phone.month(2026, 9).filter { $0.title == name }
                .map { "\($0.day) \($0.at ?? "-") \($0.span?.lastAt ?? "")" }.sorted()
            let want = ["2026-09-22 22:00 02:00", "2026-09-23 02:00 02:00"]
            if seen != want { return "並びが違います: \(seen.joined(separator: "、"))" }
            return nil
        }
        // 識別子だけを指定した削除で、iOS が繰り返しの最初の回を削除することを確認する（依頼 754）。
        // 繰り返しの予定はどの回も識別子が同じである。OS の動作が変わった場合は、`Phone.find` のコメントも直す。
        step("iPhone の予定表：識別子だけで削除すると、繰り返しの最初の回が削除される（OS の動作）") {
            let name = "走査の朝会（前） \(Int(Date().timeIntervalSince1970))"
            let id = try Phone.addWeekly(title: name, day: "2026-09-02", at: "07:00")
            defer { Phone.dropAll(id) }
            try Phone.drop(id)
            let days = Phone.month(2026, 9).filter { $0.title == name }.map(\.day).sorted()
            if days != ["2026-09-09", "2026-09-16", "2026-09-23", "2026-09-30"] {
                return "消えた回が思っていたものと違います: \(days.joined(separator: " "))"
            }
            return nil
        }
        step("iPhone の予定表：繰り返しの予定の三回目を消すと、三回目だけが消える") {
            let name = "走査の朝会 \(Int(Date().timeIntervalSince1970))"
            let id = try Phone.addWeekly(title: name, day: "2026-09-02", at: "07:00")
            defer { Phone.dropAll(id) }
            let days = { Phone.month(2026, 9).filter { $0.title == name }.map(\.day).sorted() }
            if days() != ["2026-09-02", "2026-09-09", "2026-09-16", "2026-09-23", "2026-09-30"] {
                return "繰り返しの予定が並んでいません: \(days().joined(separator: " "))"
            }
            try Phone.drop(id, day: "2026-09-16")
            if days() != ["2026-09-02", "2026-09-09", "2026-09-23", "2026-09-30"] {
                return "消えた回が違います: \(days().joined(separator: " "))"
            }
            try Phone.update(id, occurrence: "2026-09-23", title: name, day: "2026-09-23",
                             at: "08:00", end: "09:00", until: nil)
            let at = Phone.month(2026, 9).filter { $0.title == name }
                .map { "\($0.day) \($0.at ?? "-")" }.sorted()
            if at != ["2026-09-02 07:00", "2026-09-09 07:00", "2026-09-23 08:00", "2026-09-30 07:00"] {
                return "動いた回が違います: \(at.joined(separator: "、"))"
            }
            return nil
        }
    }

    /// 四〜四の三。外部からの取り込み・同期・保存ディレクトリを2つ使う場合。
    private static func importWalk(_ store: NotesStore, _ note: Note) async {
        // MARK: 四。外部から取り込むもの
        // `https://` を省いた URL に補う処理は core の `weburl` が行う（デスクトップ版と同じ）。
        step("Web からインポート：https:// を省いた URL を補い、file: は断る") {
            let got = Clipping.reach(" example.com/a ")?.absoluteString
            if got != "https://example.com/a" { return "補った URL が \(got ?? "nil") です" }
            if Clipping.reach("http://example.com/a")?.absoluteString != "http://example.com/a" { return "http が https に変わりました" }
            if Clipping.reach("file:///etc/hosts") != nil { return "file: の URL を許可しました" }
            return Clipping.reach("   ") == nil ? nil : "空の入力を URL にしました"
        }
        if let site = ProcessInfo.processInfo.environment["SITE"] {
            await step("Web からインポート") {
                guard let url = Clipping.reach(site) else { return "試験用の URL を許可しません: \(site)" }
                let hand = Clipping()
                await hand.warm()
                let got = try await hand.clip(url)
                if got.title.isEmpty { return "タイトルが取れません" }
                if !got.body.contains("出典:") { return "出典の行がありません" }
                // 短い段落と見出しも残ることを確認する。長い段落だけを選ぶと、失われるためである。
                if !got.body.contains("本文の一段落目。") || !got.body.contains("# 取り込みの試し") {
                    return "見出しか短い段落が失われました: \(got.body)"
                }
                if !got.body.contains("本文らしいところだけ採るか") { return "本文を取り込めていません: \(got.body)" }
                // ページの案内（`nav`）と足（`footer`）の文字は、本文に入れない。
                for extra in ["戻る", "足の文字。"] where got.body.contains(extra) {
                    return "本文ではない「\(extra)」が入っています"
                }
                return nil
            }
        }

        // MARK: 四の二。同期（試験用の Drive を相手にする・依頼 500）
        if let drive = ProcessInfo.processInfo.environment["AMBER_DRIVE_URL"] {
            await syncWalk(store, drive)
        }

        // MARK: 四の三。保存ディレクトリを2つ使う（依頼 511）
        await placeWalk(store, ProcessInfo.processInfo.environment["AMBER_DRIVE_URL"])
    }

    /// 四の四。カレンダー表示設定と、読める形の書き出し（前半）。
    private static func prefsWalkA(_ store: NotesStore, _ note: Note) async {
        // MARK: 四の四。カレンダー表示設定と、読める形の書き出し（依頼 515・516）
        step("カレンダー表示設定：隠した予定表は見えなくなり、戻せば見える") {
            let was = CalPrefs.hide
            defer { CalPrefs.hide = was }
            let me = Calendaring.Slot(day: "2026-09-01", at: nil, title: "t", path: "/x.md", kind: "note")
            let away = Calendaring.Slot(day: "2026-09-01", at: nil, title: "t", path: "", kind: "away", place: "", from: "会社")
            CalPrefs.hide = []
            if !CalPrefs.visible(me) || !CalPrefs.visible(away) { return "隠していないのに見えません" }
            CalPrefs.hide = ["away:会社"]
            if CalPrefs.visible(away) { return "隠したのに見えます" }
            if !CalPrefs.visible(me) { return "別のものまで隠れました" }
            if !CalPrefs.sources().contains(where: { $0.key == "away:会社" }) { return "隠したものが一覧に無く、戻せません" }
            return nil
        }
        // 予定表の一覧の名前が、デスクトップ版と同じ文字で表示されることを確認する（依頼 705）。
        // 端末にある予定表の違いで結果が変わらないように、OS が返す形の値を用意して core に渡す。
        step("カレンダー表示設定：予定表の一覧は、取得元を括弧に入れて表示する") {
            let rows: [[String: Any]] = [
                ["title": "ファミリー", "source": "iCloud", "writable": true],
                ["title": "日本の祝日", "source": "その他", "writable": false],
                ["title": "誕生日", "source": "iCloud", "writable": false],
                ["title": "誕生日", "source": "Gmail", "writable": false],
            ]
            let out = try Cian.call("callist", ["rows": rows, "group": "ファミリー"])
            guard let got = out["rows"] as? [[String: Any]] else { return "一覧が返りません" }
            if got.count != 3 { return "行が \(got.count) 本です（同じ名前はまとめるはず）" }
            let names = got.map { $0["name"] as? String ?? "" }
            if names[0] != "ファミリー（iCloud・グループの予定表）" { return "取得元とグループが表示されていません: \(names[0])" }
            if names[1] != "日本の祝日（その他・参照のみ）" { return "参照のみと表示していません: \(names[1])" }
            if names[2] != "誕生日（iCloud・Gmail・参照のみ）" { return "同じ名前をまとめていません: \(names[2])" }
            // キーの形が変わっていないことを確認する。
            // 変わると、非表示にした予定表の設定と一致しなくなり、予定表が再び表示されるためである。
            if got[0]["key"] as? String != "here:ファミリー" { return "鍵の形が変わっています: \(got[0]["key"] ?? "")" }
            return nil
        }
        // 予定を作成するときに、色を選択できることを確認する（依頼 713）。
        step("カレンダー：作るときに選んだ色が、既定より強い") {
            let was = CalPrefs.hereColor
            defer { CalPrefs.hereColor = was }
            CalPrefs.hereColor = "#c0392b"
            // 色を選択しない場合は「自分の色」になる。
            if CalPrefs.colorToWrite(chosen: "") != "カーマイン" {
                return "自分の色になっていません: \(CalPrefs.colorToWrite(chosen: ""))"
            }
            // 色を選択した場合は、選択した色を書き込む。
            if CalPrefs.colorToWrite(chosen: "シアン") != "シアン" {
                return "選んだ色が反映されていません: \(CalPrefs.colorToWrite(chosen: "シアン"))"
            }
            // 予定の色も「自分の色」も設定していない場合は、色を書き込まない（依頼 702）。
            // 既定の色を書き込むと、色を選択していない利用者の予定にも色の名前が入るためである。
            CalPrefs.hereColor = ""
            if !CalPrefs.colorToWrite(chosen: "").isEmpty { return "決めていない色を書いています" }
            if CalPrefs.colorToWrite(chosen: "リーフ") != "リーフ" { return "選んだ色が消えました" }
            return nil
        }
        // 予定ごとに、「自分の色」と違う色を指定できることを確認する（依頼 712）。
        step("カレンダー：予定ごとに色を指せて、タグが消えない") {
            let memo = "駅前で待ち合わせ。\n\n#太郎 #色:リーフ"
            guard let got = CalPrefs.recolored(notes: memo, tags: ["太郎"], color: "カーマイン")
            else { return "色を書けません" }
            if !got.contains("#色:カーマイン") { return "色が変わっていません: \(got)" }
            // 色を変えてもタグが消えないことを確認する。
            // タグが消えると、だれの予定かの表示が、同期した全員の画面から消えるためである（依頼 703）。
            if !got.contains("#太郎") { return "タグが消えました: \(got)" }
            // 利用者がメモ欄に書いた文章が変わらないことを確認する。
            if !got.hasPrefix("駅前で待ち合わせ。") { return "本文が変わりました: \(got)" }
            // 色の指定を解除できることを確認する。空の値を書き込むと、予定表の色に戻る。
            guard let off = CalPrefs.recolored(notes: got, tags: ["太郎"], color: "")
            else { return "色をやめられません" }
            if off.contains("#色:") { return "色が残っています: \(off)" }
            if !off.contains("#太郎") { return "色をやめたらタグも消えました: \(off)" }
            return nil
        }
        // 予定表ごとに色が分かれることを確認する（依頼 711）。
        // 色が分かれないと、複数の人の予定表を同期したときに、だれの予定かを色で区別できない。
        step("カレンダー：予定表ごとに色が分かれる") {
            // 色を決める優先順位は core（`caltint`）が決める。
            guard let a = try Cian.call("caltint", ["shelf": "#1fa3a3", "here": true]) as [String: Any]?,
                  let b = try Cian.call("caltint", ["shelf": "#c0392b", "here": true]) as [String: Any]?
            else { return "塗りが返りません" }
            if a["hex"] as? String != "#1fa3a3" { return "予定表の色で塗っていません: \(a["hex"] ?? "")" }
            if b["hex"] as? String == a["hex"] as? String { return "別の予定表でも同じ色です" }
            // 予定に書いてある色を、予定表の色より優先することを確認する。
            let mine = try Cian.call("caltint", ["color": "カーマイン", "shelf": "#1fa3a3", "here": true])
            if mine["hex"] as? String != "#c0392b" { return "予定の色が負けています: \(mine["hex"] ?? "")" }
            // 予定表の色を読み取れない場合は、core が色を決めず、「自分の色」を使うことを確認する。
            let old = try Cian.call("caltint", ["here": true])
            if old["from"] as? String != "here" { return "色が無いとき、前の決まりに落ちていません" }
            if !(old["hex"] as? String ?? "x").isEmpty { return "自分の色まで core が決めています" }
            return nil
        }
    }

    /// 四の四。カレンダー表示設定と、読める形の書き出し（中ほど）。
    private static func prefsWalkB(_ store: NotesStore, _ note: Note) async {
        // 利用者が選択した色を、端末の予定表の色より優先することを確認する（依頼 711）。
        step("カレンダー表示設定：予定表の色は、選んだものが端末の色より強い") {
            let was = CalPrefs.shelfColors
            defer { CalPrefs.shelfColors = was }
            CalPrefs.refreshShelfColors()
            // 端末にある予定表を1つ使う。予定表が無い場合は、確認できないと報告する。
            guard let title = Phone.shelves.compactMap({ $0["title"] as? String }).first(where: { !$0.isEmpty })
            else { return "予定表を一つも読めていないので、確かめられません" }
            CalPrefs.shelfColors = [title: "#8e5cb3"]
            if CalPrefs.shelfHex(title) != "#8e5cb3" {
                return "選んだ色が反映されていません: \(CalPrefs.shelfHex(title))"
            }
            // 選択した色を解除し、端末の予定表の色に戻せることを確認する。
            CalPrefs.shelfColors = [:]
            if CalPrefs.shelfHex(title) == "#8e5cb3" { return "選んだ色を外せません" }
            return nil
        }
        // 端末の中だけにある予定表を、iOS の API が返す「Default」の名前で表示しないことを確認する（依頼 710）。
        // 予定表を1つも読めない場合は、正しく表示できた場合と区別できるように、不合格にする。
        step("カレンダー：端末の中だけの予定表を「Default」と呼ばない") {
            let rows = Phone.shelves
            if rows.isEmpty { return "予定表を一つも読めていないので、確かめられません" }
            for r in rows {
                let from = r["source"] as? String ?? ""
                if from == "Default" {
                    return "「\(r["title"] as? String ?? "")」の取得元が Default のままです"
                }
            }
            return nil
        }
        // 参照のみの予定表に予定を追加しようとすると、「書き込めない」と表示することを確認する（依頼 698）。
        // 予定表は存在するため、予定表が無いときの「まだありません」は表示しない。
        step("カレンダー：参照のみの予定表に追加しようとすると、書き込めないと表示する") {
            // エラーの文言は、端末の予定表を使わずに確認する。
            // 参照のみの予定表が無いシミュレータでも、文言の誤りを検出できるようにするためである。
            let 無い = Phone.Trouble.noNamed("あ").localizedDescription
            let 読むだけ = Phone.Trouble.readOnly("あ").localizedDescription
            if !無い.contains("まだありません") { return "予定表が無いときの文言が違います: \(無い)" }
            if !読むだけ.contains("参照のみ") { return "書き込めないときの文言が違います: \(読むだけ)" }
            // 予定表が無い場合と書き込めない場合を利用者が区別できるように、文言が違うことを確認する。
            if 無い == 読むだけ { return "予定表が無いときと書き込めないときが同じ文言です" }
            if 読むだけ.contains("少し待ってから") { return "待てば追加できるように読める文言です: \(読むだけ)" }
            // 端末に無い予定表の名前を指定した場合は、「無い」と報告することを確認する。
            do {
                try Phone.add(title: "試し", day: "2026-09-11", at: "10:00",
                              into: "この端末には無い予定表")
                return "存在しない予定表に追加できてしまいました"
            } catch let e {
                if !e.localizedDescription.contains("まだありません") {
                    return "存在しない予定表に追加したときのエラーの文言が違います: \(e.localizedDescription)"
                }
            }
            // 端末に参照のみの予定表がある場合は、実際に追加を試して、断られることも確認する。
            if let name = Phone.shelves.first(where: { ($0["writable"] as? Bool) == false })?["title"] as? String {
                do {
                    try Phone.add(title: "試し", day: "2026-09-11", at: "10:00", into: name)
                    return "参照のみの予定表に追加できてしまいました: \(name)"
                } catch let e {
                    if !e.localizedDescription.contains("参照のみ") {
                        return "参照のみの予定表に追加したときのエラーの文言が違います: \(e.localizedDescription)"
                    }
                }
            } else {
                skipped.append("参照のみの予定表への追加が断られること（端末に参照のみの予定表がありません）")
            }
            return nil
        }
    }

    /// 四の四。カレンダー表示設定と、読める形の書き出し（後半）。
    private static func prefsWalkC(_ store: NotesStore, _ note: Note) async {
        step("カレンダー表示設定：グループの予定表を選び直すと、絞り込みが両方に戻る") {
            let (g, sd, gid) = (CalPrefs.groupName, CalPrefs.side, CalPrefs.groupId)
            defer { CalPrefs.groupName = g; CalPrefs.side = sd; CalPrefs.groupId = gid }
            CalPrefs.groupName = "ambər グループ"
            CalPrefs.groupId = "c1@group.calendar.google.com"
            CalPrefs.side = "group"
            // 設定の画面と同じ関数を呼び出し、絞り込みが「両方」に戻ることを確認する（依頼 707）。
            // 戻らないと、選択した予定表が空の場合に、ノートに書いた予定も表示されない。
            CalPrefs.pickGroup("ファミリー")
            if CalPrefs.side != "both" { return "絞り込みが \(CalPrefs.side) のままです" }
            if CalPrefs.groupName != "ファミリー" { return "選択した予定表が保存されていません: \(CalPrefs.groupName)" }
            if !CalPrefs.groupId.isEmpty { return "amber が作成していない予定表に変更したのに、id が残っています" }
            // amber が作成した予定表の名前に戻した場合は、予定表の id が残ることを確認する。
            CalPrefs.groupId = "c1@group.calendar.google.com"
            CalPrefs.pickGroup(CalPrefs.groupWord)
            if CalPrefs.groupId.isEmpty { return "自分が作った予定表なのに id を捨てました" }
            CalPrefs.groupName = "ファミリー"
            CalPrefs.groupId = ""
            // ノートの予定をグループの予定として扱わず、「グループだけ」のときに表示しないことを確認する。
            let note = Calendaring.Slot(day: "2026-09-01", at: nil, title: "t", path: "/x.md", kind: "note")
            if CalPrefs.inGroup(note) { return "ノートの予定がグループに入っています" }
            CalPrefs.side = "group"
            if CalPrefs.visible(note) { return "グループだけにしたのにノートが見えます" }
            CalPrefs.side = "both"
            if !CalPrefs.visible(note) { return "両方にしたのにノートが見えません" }
            return nil
        }
        // 週と日の目盛りの表の並べ方が、デスクトップ版と同じことを確認する（依頼 751）。
        // 時刻が重なる予定は横に分け、終わりの時刻が無い予定は三十分として表示する。
        step("カレンダー：目盛りの表で、重なる予定は横に分かれ、終わりの無い予定は三十分") {
            func s(_ t: String, _ a: String, _ b: String?) -> Calendaring.Slot {
                Calendaring.Slot(day: "2026-12-01", at: a, title: t, path: t, kind: "once", to: b)
            }
            let got = Timeline.lay([s("朝会", "09:00", "10:00"), s("面談", "09:30", nil), s("昼", "12:00", "13:00")], from: 8, till: 19)
            let by = Dictionary(uniqueKeysWithValues: got.map { ($0.slot.title, $0) })
            guard let a = by["朝会"], let b = by["面談"], let c = by["昼"] else { return "並べられていません" }
            if b.till - b.from != 30 { return "終わりの無い予定が \(b.till - b.from) 分" }
            if a.wide != 2 || b.wide != 2 || a.col == b.col { return "重なる予定が横に分かれていません" }
            return c.wide == 1 && c.col == 0 ? nil : "重ならない予定まで細くなっています"
        }
        // 人のタグの色を選択できることを確認する（依頼 749）。
        // 色を選択していないタグには、順番に色を割り当てる。
        step("カレンダー表示設定：人のタグの色を選ぶと、その色で塗る") {
            let was = (CalPrefs.tagsKnown, CalPrefs.tagColors)
            defer { CalPrefs.tagsKnown = was.0; CalPrefs.tagColors = was.1 }
            CalPrefs.tagsKnown = ["太郎", "花子"]
            CalPrefs.tagColors = [:]
            if CalPrefs.tagColor("花子") != CalPrefs.laneColors[1] { return "選んでいないタグが、順に配った色になっていません" }
            CalPrefs.tagColors = ["花子": "#c0392b"]
            if CalPrefs.tagColor("花子") != "#c0392b" { return "選んだ色になっていません: \(CalPrefs.tagColor("花子"))" }
            return CalPrefs.tagColor("太郎") == CalPrefs.laneColors[0] ? nil : "ほかのタグの色まで変わりました"
        }
        step("カレンダー表示設定：土日と個人カレンダーの色を保存する") {
            let (w, c) = (CalPrefs.weekend, CalPrefs.hereColor)
            defer { CalPrefs.weekend = w; CalPrefs.hereColor = c }
            CalPrefs.weekend = false
            CalPrefs.hereColor = "#c0392b"
            if CalPrefs.weekend { return "土日が戻っています" }
            // 保存先のキーが変わると、利用者の設定が失われるため、キーを指定して読む。
            let kept = UserDefaults.standard
            if kept.object(forKey: "amber.calWeekend") as? Bool != false { return "土日の設定が保存されていません" }
            if kept.string(forKey: "amber.calHereColor") != "#c0392b" { return "個人カレンダーの色が保存されていません" }
            if CalPrefs.colorName(CalPrefs.hereColor) != "カーマイン" { return "色の名前が \(CalPrefs.colorName(CalPrefs.hereColor))" }
            return nil
        }
        step("カレンダー：週は月曜から、日は一日ずつ") {
            if Calendaring.shift("2026-09-12", 7) != "2026-09-19" { return "七日先が違います" }
            if Calendaring.weekName("2026-09-12") != "土" { return "曜日が \(Calendaring.weekName("2026-09-12"))" }
            if Calendaring.shift("2026-09-30", 1) != "2026-10-01" { return "月を跨げません" }
            return nil
        }
        step("ほかの場所のノートを開く：一覧に入れずに読める") {
            let at = FileManager.default.temporaryDirectory.appendingPathComponent("よそ-\(Int(Date().timeIntervalSince1970)).md")
            try "# よそのファイル\n\n一覧には入らない。\n".write(to: at, atomically: true, encoding: .utf8)
            defer { try? FileManager.default.removeItem(at: at) }
            guard let n = store.openOutside(at) else { return "開けません: \(store.trouble ?? "")" }
            if n.title != "よそのファイル" { return "タイトルが \(n.title)" }
            if !store.isOutside(n.path) { return "一時的に開いているマークが付いていません" }
            if store.notes.contains(where: { $0.path == at.path }) { return "一覧に入っています" }
            return nil
        }
        step("エクスポート：HTML は 1 ファイルで完結し、PDF はページになる") {
            guard let note = store.notes.first(where: { $0.title == "ストラテジーパターン" }) ?? store.notes.first else { return "ノートがありません" }
            let (text, _) = try store.open(note)
            let html = try Exporting.html(note, text: text)
            let page = try String(contentsOf: html, encoding: .utf8)
            if !page.contains("<!doctype html") || !page.contains(note.shown) { return "HTML の形になっていません" }
            let pdf = try Exporting.pdf(note, text: text)
            let bytes = try Data(contentsOf: pdf)
            if bytes.count < 1000 || String(decoding: bytes.prefix(5), as: UTF8.self) != "%PDF-" { return "PDF になっていません（\(bytes.count) bytes）" }
            return nil
        }
    }

    /// 四の五。タブ・表示画面の確認・ツリー。
    private static func tabWalkA(_ store: NotesStore, _ note: Note, _ desk: Desk) async {
        step("タブ：押したぶんだけ増える（入れ替わらない）") {
            guard store.notes.count >= 3 else { return "ノートが足りません" }
            let (a, b, c) = (store.notes[0], store.notes[1], store.notes[2])
            desk.open(a, store)
            desk.open(b, store)
            if desk.tabs.count != 2 { return "二本目で \(desk.tabs.count) 枚です" }
            desk.open(c, store)
            if desk.tabs.count != 3 { return "三本目で \(desk.tabs.count) 枚です（入れ替わっています）" }
            if desk.showing != c.path { return "三本目が出ていません" }
            return nil
        }
        step("タブ：同じノートをもう一度押しても増えない") {
            guard store.notes.count >= 3 else { return "ノートが足りません" }
            desk.open(store.notes[1], store)
            if desk.tabs.count != 3 { return "同じ一本で増えました（\(desk.tabs.count) 枚）" }
            if desk.showing != store.notes[1].path { return "そのタブに移っていません" }
            guard let id = desk.current?.id else { return "タブが無い" }
            desk.closeOthers(id)
            return desk.tabs.count == 1 ? nil : "ほかを閉じられません（\(desk.tabs.count)）"
        }
        // タブの上限は 50 枚で、値と閉じる順は core の `tabtrim` が決める（依頼 799・デスクトップ版と同じ）。
        // 読み込んでいないタブは閉じるときに保存されないため、存在しないパスのノートで確認できる。
        step("タブ：50 枚を超えたら、古いものから閉じる（デスクトップ版と同じ上限）") {
            let many = Desk()
            func fake(_ i: Int) -> Note? { Note(["path": "/上限の試験/\(i).md"]) }
            for i in 0..<52 { if let n = fake(i) { many.open(n) } }
            if many.tabs.count != 50 { return "50 枚に戻っていません（\(many.tabs.count)）" }
            if many.tabs.contains(where: { $0.id == "/上限の試験/0.md" || $0.id == "/上限の試験/1.md" }) { return "古いものから閉じていません" }
            if many.showing != "/上限の試験/51.md" { return "表示中のタブが変わりました" }
            return many.trimmed == nil ? "閉じたことを知らせていません" : nil
        }
        // 表示画面の文字を保存できない状態で切り替えると、先に確認することを調べる（PAPER.ja.md 六章の戊・依頼 804）。
        step("表示画面：保存できない状態では、切り替える前に確認する") {
            let d = Desk()
            guard let a = Note(["path": "/戊の試験/a.md"]), let b = Note(["path": "/戊の試験/b.md"]) else { return "ノートを作れません" }
            d.open(a)
            d.open(b)
            var went = false
            d.leave { went = true }
            if !went || d.leaving != nil { return "保存できる状態なのに確認しました" }
            guard let n = d.tabs.firstIndex(where: { $0.id == b.path }) else { return "タブが無い" }
            d.tabs[n].stuck = true
            went = false
            d.leave { went = true }
            if went { return "確認せずに切り替えました" }
            guard let go = d.leaving else { return "確認を表示していません" }
            go()
            return went ? nil : "「切り替える」で切り替わりません"
        }
        step("ツリー：選んだ状態を覚える（初期設定はオフ）") {
            let was = store.tree
            defer { store.tree = was }
            store.tree = true
            if !UserDefaults.standard.bool(forKey: "amber.tree") { return "オンにしたことを覚えていません" }
            store.tree = false
            return UserDefaults.standard.bool(forKey: "amber.tree") ? "オフにしたことを覚えていません" : nil
        }
    }

    /// 四の五。通知・通知設定・予定の登録・フォルダへの移動。
    private static func tabWalkB(_ store: NotesStore, _ note: Note, _ desk: Desk) async {
        // ノートを開いたときに、ノートに書いてある時刻の予定を、OS の通知に登録することを確認する（依頼 723）。
        // カレンダーや同期で追加された予定も通知するためである。過ぎた予定は登録しない。
        step("通知：ノートに書いてある時刻の予定は、開いたときに預ける（過ぎたものは預けない）") {
            let f = DateFormatter()
            f.dateFormat = "yyyy-MM-dd HH:mm"
            let soon = f.string(from: Date().addingTimeInterval(3600))
            let past = f.string(from: Date().addingTimeInterval(-3600))
            guard let a = try store.make(titled: "届いた予定の試し"),
                  let b = try store.make(titled: "過ぎた予定の試し") else { return "作れませんでした" }
            defer { try? store.remove(a); try? store.remove(b) }
            for (n, when) in [(a, soon), (b, past)] {
                let (text, stamp) = try store.open(n)
                _ = try store.save(n, text: try store.field(text, "remind", when), stamp: stamp)
            }
            store.reload()
            Bell.asked = []
            store.catchUp()
            if !Bell.asked.contains("\(a.path)#once") { return "これからの予定を預けていません" }
            if Bell.asked.contains("\(b.path)#once") { return "過ぎた予定まで預けています" }
            return nil
        }
        // 「通知設定」をオフのまま決定しても、終日の予定の `remind:` が削除されないことを確認する（依頼 724）。
        // 「通知設定」の画面は、終日の予定がある場合も「一度だけ知らせる」をオフで表示する。
        step("通知設定：終日の予定があるノートで、オフのまま決めても予定は消えない") {
            let text = "---\ntitle: 終日\nremind: 2026-12-05\n---\n# 終日\n"
            let had = try store.reminder(of: text)
            if had.day != "2026-12-05" { return "終日の予定を読めていません: \(had.day)" }
            let kept = try Ringing.written(text, had: had, once: nil, store)
            if !kept.contains("remind: 2026-12-05") { return "終日の予定が消えました" }
            let none = try Ringing.written("---\ntitle: x\nremind: 2026-12-05 09:00\n---\n", had: Reminder(), once: nil, store)
            if none.contains("remind:") { return "時刻のある一度きりをオフにしても消えません" }
            let set = try Ringing.written(text, had: had, once: "2026-12-05 09:00", store)
            return set.contains("remind: 2026-12-05 09:00") ? nil : "オンにした時刻が書かれていません"
        }
        // 予定の登録画面の、入力の確認を調べる（依頼 728）。
        // 夜をまたぐ予定は受け付け、「いつまで」が開始より前の予定は断る。
        step("予定の登録：夜をまたぐ予定は通し、逆さの「いつまで」は断る") {
            let ok = { (start: String, till: String, last: String) in
                EventForm.check(title: "夜勤", allDay: false, start: start, till: till,
                                         day: "2026-12-05", lastDay: last)
            }
            if let why = ok("22:00", "02:00", "2026-12-06") { return "夜をまたぐ予定を断りました: \(why)" }
            if ok("10:00", "09:00", "2026-12-05") == nil { return "同じ日の逆さの時刻を通しました" }
            if ok("09:00", "10:00", "2026-12-04") == nil { return "始まりより前の「いつまで」を通しました" }
            if ok("09:00", "10:00", "2026-12-05") != nil { return "ふつうの予定を断りました" }
            return nil
        }
        // 開いているノートをフォルダへ移動した後、タブが新しいパスを指すことを確認する（依頼 730）。
        // タブに古いパスが残ると、移動した後の保存が古い場所に書き込まれるためである。
        step("フォルダへ移動：開いているノートを移しても、そのあとの編集は新しい場所に保存される") {
            guard let p = store.places.first(where: { $0.id == store.placeId }),
                  let root = store.url(of: p) else { return "保存ディレクトリが無い" }
            try FileManager.default.createDirectory(at: root.appendingPathComponent("移動先"), withIntermediateDirectories: true)
            guard let n = try store.make(titled: "移す試し") else { return "作れませんでした" }
            let old = n.path
            desk.open(n, store)
            try desk.load(old, store)
            try desk.move(old, to: "移動先", store)
            let new = root.appendingPathComponent("移動先/移す試し.md").path
            defer {
                desk.close(desk.current?.id ?? old)
                try? FileManager.default.removeItem(atPath: new)
                try? FileManager.default.removeItem(atPath: old)
                try? FileManager.default.removeItem(at: root.appendingPathComponent("移動先"))
                store.reload()
            }
            guard let at = desk.tabs.firstIndex(where: { $0.id == new }) else {
                return "タブが新しい場所を指していません（\(desk.tabs.map(\.id).map { ($0 as NSString).lastPathComponent })）"
            }
            desk.tabs[at].text += "\n移したあとの一行\n"
            try desk.save(new, store)
            if FileManager.default.fileExists(atPath: old) { return "古い場所にファイルができました" }
            let text = try String(contentsOfFile: new, encoding: .utf8)
            return text.contains("移したあとの一行") ? nil : "新しい場所に編集が入っていません"
        }
    }

    /// 四の五。フォルダの名前・一覧からの移動・通知の上限・前書きだけの変更。
    private static func tabWalkC(_ store: NotesStore, _ note: Note, _ desk: Desk) async {
        // フォルダの作成と名前の変更で、「/」を全角に置き換え、階層を作らないことを確認する（依頼 211・797）。
        step("フォルダ：名前の「/」は全角になり、階層を作らない（作成・名前の変更）") {
            guard let p = store.places.first(where: { $0.id == store.placeId }),
                  let root = store.url(of: p) else { return "保存ディレクトリが無い" }
            let fm = FileManager.default
            let made = root.appendingPathComponent("区切り／作成")
            let renamed = root.appendingPathComponent("区切り／変更")
            defer {
                // 記録しない: 試験の後片付けで、無いファイルを消せなくても試験の結果は変わらないため。
                for u in [made, renamed, root.appendingPathComponent("区切り")] { try? fm.removeItem(at: u) }
                store.reload()
            }
            let was = store.at
            store.at = ""
            defer { store.at = was }
            try store.makeBook("区切り/作成")
            if !fm.fileExists(atPath: made.path) { return "「区切り/作成」が1つの名前のフォルダになりません" }
            if fm.fileExists(atPath: root.appendingPathComponent("区切り").path) { return "「/」で階層ができました" }
            try store.rename("区切り／作成", to: "区切り/変更")
            return fm.fileExists(atPath: renamed.path) ? nil : "名前の変更で「/」が全角になりません"
        }
        // 一覧から移動した場合とフォルダの名前を変えた場合に、開いているタブのパスも変わることを確認する（依頼 730）。
        // 削除したノートのタブは閉じる。
        step("フォルダへ移動：一覧から移しても・フォルダの名前を変えても、開いているタブが付いてくる") {
            guard let p = store.places.first(where: { $0.id == store.placeId }),
                  let root = store.url(of: p) else { return "保存ディレクトリが無い" }
            let fm = FileManager.default
            try fm.createDirectory(at: root.appendingPathComponent("付いてくる"), withIntermediateDirectories: true)
            defer {
                try? fm.removeItem(at: root.appendingPathComponent("付いてくる"))
                try? fm.removeItem(at: root.appendingPathComponent("付いてきた"))
                store.reload()
            }
            guard let n = try store.make(titled: "付いてくる試し") else { return "作れませんでした" }
            desk.open(n, store)
            try desk.load(n.path, store)
            try store.move(n, to: "付いてくる")
            let moved = root.appendingPathComponent("付いてくる/付いてくる試し.md").path
            if !desk.tabs.contains(where: { $0.id == moved }) { return "一覧から移したのに、タブが古い場所のまま" }
            try store.rename("付いてくる", to: "付いてきた")
            let renamed = root.appendingPathComponent("付いてきた/付いてくる試し.md").path
            if !desk.tabs.contains(where: { $0.id == renamed }) { return "フォルダの名前を変えたのに、タブが古い場所のまま" }
            guard let now = store.notes.first(where: { $0.path == renamed }) else { return "移したノートが一覧に無い" }
            try store.remove(now)
            return desk.tabs.contains(where: { $0.id == renamed }) ? "消したノートのタブが残っています" : nil
        }
        // OS に登録する通知を、上限の 64 件までに絞ることを確認する（依頼 745）。
        // 繰り返しの予定を先に選び、一度きりの予定は早い順に選ぶ。
        step("通知：OS に預けるのは近い順に上限まで（繰り返しが先・過ぎたものは除く）") {
            let now = Date(timeIntervalSince1970: 1_800_000_000)
            let f = DateFormatter()
            f.calendar = Calendar(identifier: .gregorian)
            f.dateFormat = "yyyy-MM-dd HH:mm"
            func once(_ min: Double) -> Reminder { var r = Reminder(); r.once = f.string(from: now.addingTimeInterval(min * 60)); return r }
            var weekly = Reminder(); weekly.kind = "weekly"
            let items: [(path: String, plan: Reminder)] = [
                ("遠い", once(300)), ("近い", once(10)), ("過ぎた", once(-10)),
                ("毎週", weekly), ("中くらい", once(60)), ("無い", Reminder()),
            ]
            let got = Bell.pick(items, now: now, cap: 3)
            return got == ["毎週", "近い", "中くらい"] ? nil : "選んだもの: \(got.sorted())"
        }
        // 「タグ設定」と「通知設定」による前書きだけの変更が、ファイルに保存されることを確認する（依頼 722）。
        // 画面と同じ処理を通すため、`Desk` の `adopt` を使う。
        step("タグ設定と通知設定：前書きだけを変えても、ファイルに保存される") {
            guard let n = try store.make(titled: "前書きだけの試し") else { return "作れませんでした" }
            defer { desk.close(n.path); try? store.remove(n) }
            desk.open(n, store)
            try desk.load(n.path, store)
            guard let whole = desk.tabs.first(where: { $0.id == n.path })?.whole else { return "タブがありません" }
            desk.adopt(n.path, try store.tagged(whole, ["前書きの試し"]), store)
            if desk.tabs.first(where: { $0.id == n.path })?.dirty != true {
                return "前書きを変えても、保存が要らないことになっています"
            }
            try desk.save(n.path, store)
            let (text, _) = try store.open(n)
            return text.contains("前書きの試し") ? nil : "タグがファイルに入っていません"
        }
    }

    /// 試験用の Drive（`scripts/fake-drive.js`）を使い、アップロードから削除までの同期を確認する。
    /// 相手の端末の操作は `/_put`・`/_move`・`/_trash` で再現する（デスクトップ版の `walk-sync.mjs` と同じ）。
    private static func syncWalk(_ store: NotesStore, _ drive: String) async {
        await syncWalkA(store, drive)
        await syncWalkB(store, drive)
        await syncWalkC(store, drive)
    }

    /// 同期の前半：アップロード・ダウンロード・ほかの利用者のノート・名前の変更の反映。
    private static func syncWalkA(_ store: NotesStore, _ drive: String) async {
        _ = await talk(drive, "/_reset", [:])
        let sync = Syncing.shared
        sync.store = store
        sync.auto = false
        sync.load()
        await step("同期：サインイン済みに見える") { sync.signedIn ? nil : "サインインしていないことになっています" }
        await step("同期：1回目の同期で、この端末のノートがすべてアップロードされる") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if let t = r.trouble.first { return "困りごと: " + t }
            return r.up >= store.notes.count ? nil : "\(r.up) 本しか上がりません（\(store.notes.count) 本のはず）"
        }
        await step("同期：同期先に同じパスで並ぶ") {
            let there = await driveRels(drive)
            return there.contains("ambər へようこそ.md") ? nil : "同期先の一覧: " + there.prefix(6).joined(separator: " / ")
        }
        await step("同期：2回目の同期では何も転送しない") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            return r.up == 0 && r.down == 0 && r.clash == 0 ? nil : "\(r.up)/\(r.down)/\(r.clash)"
        }
        _ = await talk(drive, "/_put", ["rel": "太郎から.md", "text": "---\ncreated: 2026-09-12\n---\n\n# 太郎から\n\nMac で書いた。\n", "by": "太郎の Mac"])
        await step("同期：同期先に追加されたノートが、この端末にダウンロードされる") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.down != 1 { return "下りたのが \(r.down) 本" }
            return store.notes.contains { $0.title == "太郎から" } ? nil : "一覧に出ません"
        }
        // ほかの利用者が所有するファイルは、同期の対象にしない（依頼 521・デスクトップ版の `gui/drive.js` と同じ）。
        _ = await talk(drive, "/_put", ["rel": "花子の共有.md", "text": "# 花子の共有\n\n共有された。\n", "by": "花子の Mac", "others": true])
        await step("同期：ほかの利用者が所有するノートは、ダウンロードしない") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.down != 0 { return "下りたのが \(r.down) 本" }
            return store.notes.contains { $0.title == "花子の共有" } ? "一覧に出ています" : nil
        }
        await step("同期：この端末で修正すると、同期先にアップロードされる") {
            guard let note = store.notes.first(where: { $0.title == "太郎から" }) else { return "太郎から がありません" }
            let (text, stamp) = try store.open(note)
            _ = try store.save(note, text: text + "\niPhone で足した。\n", stamp: stamp)
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.up != 1 { return "上がったのが \(r.up) 本" }
            let got = await talk(drive, "/_get?rel=" + ("太郎から.md".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))
            return (got["text"] as? String ?? "").contains("iPhone で足した。") ? nil : "同期先の文字が古いままです"
        }
        _ = await talk(drive, "/_move", ["rel": "太郎から.md", "to": "太郎のメモ.md"])
        await step("同期：同期先で名前が変わると、この端末のファイルの名前も変わる") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.moved != 1 { return "改名が \(r.moved) 本（\(r.trouble.joined(separator: " / ")))" }
            let here = store.notes.map { $0.path.split(separator: "/").last.map(String.init) ?? "" }
            if here.contains("太郎から.md") { return "古い名前が残っています" }
            return here.contains("太郎のメモ.md") ? nil : "新しい名前がありません: " + here.prefix(6).joined(separator: " / ")
        }
    }

    /// 同期の中ほど：同じ行を両方で修正した場合と、タイトルに合わせた名前の変更。
    private static func syncWalkB(_ store: NotesStore, _ drive: String) async {
        let sync = Syncing.shared
        // 同じ行を両方の端末で修正した場合は、両方の内容を残し、どちらを採るかの選択画面を表示する（依頼 501）。
        let desk = Desk()
        desk.store = store
        Syncing.shared.desk = desk
        await step("同期：同じ行を両方で修正すると、両方残って選択画面が表示される") {
            guard let note = store.notes.first(where: { $0.path.hasSuffix("/太郎のメモ.md") }) else { return "太郎のメモ.md がありません" }
            desk.open(note, store, writing: true)
            try desk.load(note.path, store)
            guard let at = desk.tabs.firstIndex(where: { $0.id == note.path }) else { return "目印がありません" }
            desk.tabs[at].text = desk.tabs[at].text.replacingOccurrences(of: "iPhone で足した。", with: "iPhone で足した（こちらは十個）。")
            _ = try desk.save(note.path, store)
            _ = await sync.now("手")
            let there = await talk(drive, "/_get?rel=" + ("太郎のメモ.md".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))
            let far = (there["text"] as? String ?? "").replacingOccurrences(of: "こちらは十個", with: "向こうは六個")
            _ = await talk(drive, "/_put", ["rel": "太郎のメモ.md", "text": far, "by": "太郎の Mac"])
            // 相手の修正と分かれた後に、自分の端末でも同じ行を修正し、競合を起こす（依頼 682）。
            // 修正が1回目の同期より前だけの場合は、相手の内容を採る結果になり、競合が起きない。
            desk.tabs[at].text = desk.tabs[at].text.replacingOccurrences(of: "こちらは十個", with: "こちらは九個")
            desk.tabs[at].text += "\nこちらでもう一行。\n"
            _ = try desk.save(note.path, store)
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.clash != 1 { return "競合が \(r.clash)（\(r.trouble.joined(separator: " / ")))" }
            guard let now = desk.tabs.firstIndex(where: { $0.id == note.path }) else { return "目印が消えました" }
            let tab = desk.tabs[now]
            if !tab.whole.contains("九個") || !tab.whole.contains("六個") { return "両方残っていません" }
            if tab.spots.count != 1 { return "競合した箇所が \(tab.spots.count) か所です" }
            if tab.who != "太郎の Mac" { return "相手の名前が \(tab.who) です" }
            return nil
        }
        await step("同期：「この端末の変更を反映する」を選択すると、同期先の行が消えて、同期先にもアップロードされる") {
            guard let note = store.notes.first(where: { $0.path.hasSuffix("/太郎のメモ.md") }) else { return "太郎のメモ.md がありません" }
            desk.chooseSpot(note.path, 0, "ours", store)
            guard let now = desk.tabs.firstIndex(where: { $0.id == note.path }) else { return "目印が消えました" }
            let tab = desk.tabs[now]
            if tab.whole.contains("六個") || !tab.whole.contains("九個") { return "選んだあとの文字が違います" }
            if tab.clashing { return "選択画面が残っています" }
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.up != 1 { return "上がったのが \(r.up) 本" }
            let there = await talk(drive, "/_get?rel=" + ("太郎のメモ.md".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))
            let t = there["text"] as? String ?? ""
            desk.close(note.path)
            return t.contains("九個") && !t.contains("六個") ? nil : "同期先の文字が違います"
        }
        // ファイル名はタイトルに合わせる（依頼 502）。ノートを閉じたときと、時刻の名前を一度に揃えたときを確認する。
        await step("名前：一行目でタイトルが決まるノートは、閉じたときに名前が揃う") {
            let made = try Cian.call("new", ["dir": store.rootPath, "title": ""])
            guard let path = made["path"] as? String else { return "作れません" }
            _ = try Cian.call("write", ["path": path, "text": "名前は一行目から\n\n本文。\n", "force": true])
            store.reload()
            guard let note = store.notes.first(where: { $0.path == path }) else { return "一覧にありません" }
            desk.open(note, store)
            try desk.load(path, store)
            desk.close(path)
            let names = store.notes.map { $0.path.split(separator: "/").last.map(String.init) ?? "" }
            if names.contains(path.split(separator: "/").last.map(String.init) ?? "?") { return "時刻の名前のままです" }
            return names.contains("名前は一行目から.md") ? nil : "揃っていません: " + names.prefix(8).joined(separator: " / ")
        }
        await step("名前：時刻の名前のノートは、一度にタイトルの名前に揃う") {
            let made = try Cian.call("new", ["dir": store.rootPath, "title": ""])
            guard let path = made["path"] as? String else { return "作れません" }
            _ = try Cian.call("write", ["path": path, "text": "めそぽたみあ\n", "force": true])
            let n = store.tidyNames()
            let names = store.notes.map { $0.path.split(separator: "/").last.map(String.init) ?? "" }
            return n >= 1 && names.contains("めそぽたみあ.md") ? nil : "揃ったのが \(n) 本: " + names.prefix(8).joined(separator: " / ")
        }
        await step("同期：改名したノートは、同期先でも同じ ID のままパスが変わる") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.trouble.first != nil { return "困りごと: " + r.trouble[0] }
            let there = await driveRels(drive)
            return there.contains("名前は一行目から.md") && there.contains("めそぽたみあ.md") ? nil : "同期先: " + there.suffix(6).joined(separator: " / ")
        }
    }

    /// 同期の後半：画像・削除・受け取った共有フォルダ。
    private static func syncWalkC(_ store: NotesStore, _ drive: String) async {
        let sync = Syncing.shared
        Syncing.shared.desk = nil
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        _ = await talk(drive, "/_put", ["rel": "attachments/太郎の絵.png", "b64": png, "by": "太郎の Mac"])
        await step("同期：同期先に追加された画像が、同じバイト列のままダウンロードされる") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.down != 1 { return "下りたのが \(r.down) 本（\(r.trouble.joined(separator: " / ")))" }
            let at = store.rootPath + "/attachments/太郎の絵.png"
            guard let data = FileManager.default.contents(atPath: at) else { return "画像がありません" }
            return data.base64EncodedString() == png ? nil : "bytes が違います"
        }
        // ノートを閉じたときにタイトル（# 太郎から）に合わせて 太郎から.md に名前が変わり、
        // 相手の側も同じ名前になっている。そのため、今の名前で削除する。
        let taro = store.notes.first { $0.title == "太郎から" }.map { $0.path.split(separator: "/").last.map(String.init) ?? "" } ?? "太郎から.md"
        _ = await talk(drive, "/_trash", ["rel": taro])
        await step("同期：同期先で削除したノートは、この端末からも削除される") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.gone != 1 { return "消えたのが \(r.gone) 本（\(taro)・\(r.trouble.joined(separator: " / ")))" }
            return store.notes.contains { $0.title == "太郎から" } ? "一覧に残っています" : nil
        }
        await step("同期：この端末で削除したノートは、同期先でもゴミ箱へ移動する") {
            guard let note = store.notes.first(where: { $0.title == "ストラテジーパターン" }) else { return "ノートがありません" }
            try store.remove(note)
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.gone != 1 { return "消えたのが \(r.gone) 本" }
            return (await driveRels(drive)).contains("ストラテジーパターン.md") ? "同期先に残っています" : nil
        }
        // 招待された側の共有フォルダを確認する（RQ-F-SYN-23）。花子が共有フォルダを作り、利用者を招待した状態を作る。
        let share = await talk(drive, "/_share", ["rel": "花子のおつかい"])
        let shareId = share["id"] as? String ?? ""
        _ = await talk(drive, "/_put", ["rel": "花子のおつかい/卵.md", "text": "# 卵\n\n- 6個\n", "by": "花子の iPhone",
                                 "others": true, "parent": shareId])
        let inbox = store.rootPath + "/花子のおつかい"
        await step("共有の受け取り：花子の共有フォルダを受け取り、移動の操作を表示しない") {
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if let t = r.trouble.first { return "困りごと: " + t }
            store.reload()
            guard store.shares.contains(where: { $0.at == "花子のおつかい" && $0.received }) else { return "受け取った共有フォルダがありません" }
            guard let n = store.notes.first(where: { $0.path == inbox + "/卵.md" }) else { return "ノートがありません" }
            if !n.received || !n.shared { return "受け取ったノートの印がありません" }
            if (try? Cian.call("move", ["path": n.path, "dir": store.rootPath])) != nil { return "自分のフォルダへ移動できました" }
            return nil
        }
        await step("共有の受け取り：共有フォルダに書いたノートは、相手のフォルダへ届き、自分の同期には入らない") {
            _ = try Cian.call("write", ["path": inbox + "/返事.md", "text": "# 返事\n\n了解\n", "force": true])
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if r.up != 1 { return "アップロードが \(r.up) 件（\(r.trouble.joined(separator: " / "))）" }
            let list = (await talk(drive, "/_list"))["list"] as? [[String: Any]] ?? []
            let reply = list.first { ($0["appProperties"] as? [String: Any])?["rel"] as? String == "花子のおつかい/返事.md" }
            if (reply?["parents"] as? [String])?.first != shareId { return "返事が花子のフォルダにありません" }
            guard let again = await sync.now("手") else { return "同期を実行できませんでした" }
            return again.up == 0 && again.down == 0 ? nil : "二度目も転送しています（\(again.up)/\(again.down)）"
        }
        // 後の項目の件数を変えないため、受け取ったフォルダを片付ける。
        _ = await talk(drive, "/_trash", ["rel": "花子のおつかい"])
        try? FileManager.default.removeItem(atPath: inbox)  // 記録しない: 試験の片付けで、残っても次の起動で作り直すため
        store.reload()
        sync.auto = true
    }

    /// 試験用の Drive（fake-drive.js）に、相手の端末の操作を1つ送る。body がある場合は POST で送る。
    private static func talk(_ drive: String, _ path: String, _ body: [String: Any]? = nil) async -> [String: Any] {
        var req = URLRequest(url: URL(string: drive + path)!)
        if let body {
            req.httpMethod = "POST"
            req.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        guard let (data, _) = try? await URLSession.shared.data(for: req) else { return [:] }
        if let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] { return obj }
        if let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] { return ["list": arr] }
        return [:]
    }

    /// 試験用の Drive にあるファイルの rel の一覧を返す。
    private static func driveRels(_ drive: String) async -> [String] {
        let got = await talk(drive, "/_list")
        return (got["list"] as? [[String: Any]] ?? []).compactMap { ($0["appProperties"] as? [String: Any])?["rel"] as? String }
    }


    /// 保存ディレクトリを2つ使う場合の操作を確認する（依頼 511・デスクトップ版の「二十の四」と同じ）。
    /// 2つ目の保存ディレクトリはアプリの一時フォルダに置き、設定には保存しない。
    private static func placeWalk(_ store: NotesStore, _ drive: String?) async {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("二つ目-\(Int(Date().timeIntervalSince1970))", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir.appendingPathComponent("持ち帰り"), withIntermediateDirectories: true)
        try? "---\ntitle: 別口\n---\n# 別口\n\n二つ目の保存ディレクトリのノート。\n"
            .write(to: dir.appendingPathComponent("別口.md"), atomically: true, encoding: .utf8)
        try? "# 宿題\n\n持ち帰りの中。\n"
            .write(to: dir.appendingPathComponent("持ち帰り/宿題.md"), atomically: true, encoding: .utf8)
        let first = store.placeId
        let before = store.notes.count
        step("保存ディレクトリ：一つのときは切り替えが無い") { store.many ? "二つ以上あります" : nil }
        step("保存ディレクトリ：二つ目を追加すると、一覧が二つ分になる") {
            store.add(dir, named: "二つ目")
            if store.places.count != 2 { return "場所が \(store.places.count) つ（\(store.trouble ?? "")）" }
            if store.notes.count != before + 2 { return "\(before) 本が \(store.notes.count) 本" }
            if store.rootName != "二つ目" { return "開いているのが \(store.rootName)" }
            if !store.allBooks.contains("持ち帰り") { return "二つ目のフォルダが無い: \(store.allBooks)" }
            if store.notes.filter(store.here).count != 2 { return "二つ目の中が \(store.notes.filter(store.here).count) 本" }
            if store.places[1].sync != "none" { return "追加した直後から同期する設定になっています" }
            return nil
        }
        // 1つの保存ディレクトリを読めない場合も、ほかの保存ディレクトリの予定が表示されることを確認する（依頼 729）。
        // iPhone の予定表の予定も、同じように表示される。
        step("カレンダー：保存ディレクトリが一つ消えても、ほかの予定は表に出る") {
            let gone = FileManager.default.temporaryDirectory
                .appendingPathComponent("消える-\(Int(Date().timeIntervalSince1970))", isDirectory: true)
            try FileManager.default.createDirectory(at: gone, withIntermediateDirectories: true)
            let here = store.placeId
            store.add(gone, named: "消える")
            defer {
                if let p = store.places.first(where: { $0.name == "消える" }) { _ = store.remove(place: p.id) }
                store.enter(here)
            }
            try FileManager.default.removeItem(at: gone)
            guard let first = store.places.first, let firstURL = store.url(of: first) else { return "一つ目が無い" }
            let mark = firstURL.appendingPathComponent("消えない予定.md")
            try "---\ntitle: 消えない予定\nremind: 2026-12-10 09:00\n---\n# 消えない予定\n".write(to: mark, atomically: true, encoding: .utf8)
            defer { try? FileManager.default.removeItem(at: mark) }
            let got = Calendaring.gather(store, [(2026, 12)])
            guard let slots = got.slots else { return "一つが読めないだけで、表が空になりました（\(got.trouble ?? "")）" }
            if !slots.contains(where: { $0.title == "消えない予定" }) { return "一つ目の予定が出ていません" }
            return got.trouble == nil ? "読めなかったことを言いません" : nil
        }
        step("保存ディレクトリ：二つ目で作ると、二つ目に出来る") {
            guard let n = try store.make(titled: "二つ目の新しいノート") else { return "作れません" }
            return n.path.hasPrefix(dir.path) ? nil : "作成されたパス: \(n.path)"
        }
        step("保存ディレクトリ：一つ目に戻ると、一つ目のフォルダだけ") {
            store.enter(first)
            if store.rootName == "二つ目" { return "戻れていません" }
            if store.allBooks.contains("持ち帰り") { return "二つ目のフォルダが混ざっています" }
            return nil
        }
        step("保存ディレクトリ：二つ目のノートを一つ目へ移せる") {
            guard let n = store.notes.first(where: { $0.title == "二つ目の新しいノート" }) else { return "ノートが無い" }
            try store.move(n, to: nil)
            guard let now = store.notes.first(where: { $0.title == "二つ目の新しいノート" }) else { return "移したら消えた" }
            return now.root == store.rootPath ? nil : "保存先: \(now.root)"
        }
        step("保存ディレクトリ：別の保存ディレクトリのノートは、保存ディレクトリの名前を先頭に付けて表示する") {
            guard let n = store.notes.first(where: { $0.title == "別口" }) else { return "別口が無い" }
            return store.bookLabel(n) == "二つ目" ? nil : store.bookLabel(n)
        }
        if let drive { await placeSyncWalk(store, drive) }
        step("保存ディレクトリ：外すと一覧から消える（ファイルは残る）") {
            guard let p = store.places.first(where: { $0.name == "二つ目" }) else { return "二つ目が無い" }
            if !store.remove(place: p.id) { return "外せません" }
            if store.places.count != 1 { return "場所が \(store.places.count) つ" }
            if store.notes.contains(where: { $0.title == "別口" }) { return "別口が残っています" }
            return FileManager.default.fileExists(atPath: dir.appendingPathComponent("別口.md").path) ? nil : "ファイルが消えています"
        }
        try? FileManager.default.removeItem(at: dir)
    }

    /// 2つ目の保存ディレクトリを Drive と同期する場合と、同期をやめた場合を確認する。
    private static func placeSyncWalk(_ store: NotesStore, _ drive: String) async {
        let sync = Syncing.shared
        sync.store = store
        sync.auto = false
        await step("同期：二つ目を Drive にすると、同期先では ambər/二つ目/ の下にアップロードされる") {
            guard let p = store.places.first(where: { $0.name == "二つ目" }) else { return "二つ目が無い" }
            store.setSync(p.id, "drive")
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            if let t = r.trouble.first { return "困りごと: " + t }
            guard let two = r.places["二つ目"], two.up >= 2 else { return "二つ目のぶんが上がっていません: \(r.places.keys.sorted())" }
            let there = await driveRels(drive)
            if !there.contains("二つ目/別口.md") || !there.contains("二つ目/持ち帰り/宿題.md") {
                return "同期先の一覧: " + there.filter { $0.contains("二つ目") || $0.contains("別口") }.joined(separator: " / ")
            }
            if !sync.freshWords(r).contains("二つ目:") { return "列に名前が付いていません: " + sync.freshWords(r) }
            return nil
        }
        await step("同期：二つ目を「同期しない」に戻すと、一つ目だけを同期する") {
            guard let p = store.places.first(where: { $0.name == "二つ目" }) else { return "二つ目が無い" }
            store.setSync(p.id, "none")
            guard let r = await sync.now("手") else { return "同期を実行できませんでした" }
            return r.places.keys.contains("二つ目") ? "二つ目も同期しています" : nil
        }
        sync.auto = true
    }

    private static func finish() {
        print("")
        for (name, why) in bad {
            print("✗ \(name)")
            print("   \(why)")
        }
        for what in skipped { print("確認を省きました: \(what)") }
        print("\(ran) とおり動かして、\(bad.isEmpty ? "落ちたものはありません" : "\(bad.count) 件おかしいです")")
        // 出力をすべて書き出してから終了する。
        fflush(stdout)
        exit(bad.isEmpty ? 0 : 1)
    }
}
#endif
