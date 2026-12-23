#if DEBUG
import Foundation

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

/// **iPhone 版の総ざらい**（依頼 448）。デスクトップ版の `scripts/walk.sh` にあたる。
///
///     scripts/walk-phone.sh
///
/// デスクトップ版の総ざらいは、画面の座標を押下せず、**デスクトップ版の関数**を呼び出す
/// （`openNote`・`setView`・`toggleToc` など）。iPhone 版も同じ方式にする。つまり、
/// 画面の下にある関数（`NotesStore` と `Cian` と `Clipping`）を順に呼び出し、
/// **例外が発生しないこと・結果が正しい形であること**を確認する。
///
/// 画面の座標をタップする方式（XCUITest）を採らない。
/// **ボタンの位置が変わるたびに検査が失敗する**ため、検査が直されないまま放置され、
/// 実行されなくなるためである。確認したいのは「タップできるか」ではなく
/// 「**タップした先の処理が正しいか**」で、それは関数の側で確認できる。
///
/// **画面の座標でしか操作できないもの**は、この総ざらいでは確認できない。
/// たとえば吹き出し・書式のボタンの列・写真の選択・共有シートである。これらは手でタップして
/// 確認する（`.claude/skills/check-all/SKILL.md` の「三。iPhone（手で押す）」）。
///
/// **総ざらいは、アプリの後処理を代わりに実行しない。** 一覧を読み直すのは
/// `NotesStore` の役割である。総ざらいの側で `reload()` を呼ぶと、
/// **アプリが読み直しを忘れた不具合を総ざらいが隠してしまう**ため。
/// `remove` から読み直しを取り除いた版でも、総ざらいは「落ちたものはありません」と
/// 報告した。総ざらいが `reload()` を呼ぶのは、アプリのどこも読み直さない箇所
/// （保存のあと）だけとする。
///
/// 起動オプション `--walk` を付けて起動すると、画面の代わりにこの総ざらいを実行し、
/// 終わったら失敗した件数を終了コードにしてアプリを終了する。**`#if DEBUG` の中**に置くため、
/// 配布するアプリには含まれない。
@MainActor
enum Walk {
    static var asked: Bool { ProcessInfo.processInfo.arguments.contains("--walk") }

    private static var bad: [(String, String)] = []
    private static var ran = 0

    /// 項目を1つ実行し、例外が発生しなかったか・結果が正しい形かを確認する。
    ///
    /// 戻り値は「合格なら nil、不合格ならその理由」とする。真偽値で返すと、
    /// 不合格のときに何が違ったのかが記録に残らないため。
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
        // **総ざらい専用のフォルダで実行する。** 総ざらいはフォルダを選ぶダイアログを表示できず、
        // 表示できたとしても利用者のノートを変更してしまうため。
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
            // 別の端末が先に保存した状態を作る。これでスタンプ（core の `stamp`）が変わる。
            // **スタンプを作って渡さない。** 形の違うスタンプを渡すと、core が通知せずに確認を省くため。
            _ = try store.save(note, text: text + "よそから。\n", stamp: "", force: true)
            // こちらは、古いスタンプのまま保存しようとする。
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
        // MARK: 三の五。この iPhone の予定表（依頼 460）
        //
        // **参照だけでなく、書き込みもできることを確認する。** ほかの予定表（iCal）との
        // 違いはその1点のため、追加・修正・削除を順に実行する。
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
            store.reload()   // 保存では一覧を読み直さないため、ここは総ざらいが読み直す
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
            return nil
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
            // こちらは、古い内容をもとに保存しようとする。
            let out = try store.merge(n, was: was, ours: was + "こちらの行。\n")
            if !out.text.contains("向こうの行。") { return "向こうの行が消えました" }
            if !out.text.contains("こちらの行。") { return "こちらの行が消えました" }
            return nil
        }
        // 確認の文に、元に戻せないことを表示する（iPhone 版にはゴミ箱が無いため）。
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

        // 「コード」画面の書式のボタンは、デスクトップ版と同じく core の `mark`・`blockEnd` で結果を決める。
        // 以前は Swift の処理で記号を入れており、次の4つがデスクトップ版と異なっていた。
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
        if let site = ProcessInfo.processInfo.environment["SITE"],
           let ics = Clipping.reach(site + "away.ics") {
            await step("iCal（.ics）の予定表を読み込む") {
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
        // **時刻つきで日をまたぐ予定は、終わりの日まで並ぶことを確認する**（RQ-F-CAL-09・依頼 718）。
        // 終日の予定だけを複数の日に並べる作りでは、09:00〜翌々日 10:00 の予定が
        // 初日にしか表示されないため。並べ方は core（`calspread`）が決め、
        // 二日目から先は時刻を表示しない。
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
        // **予定の日時を修正できることを確認する**（依頼 754）。夜をまたぐ日時に修正し、
        // 並びと終わりの時刻が予定表に反映されたかを確認する。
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
        // **繰り返しの予定は、タップした回を削除・修正する**（依頼 754）。繰り返しの予定は
        // どの回も同じ識別子を持つため、識別子だけで探すと iOS は最初の回を返す。
        // 次の項目は、この OS の動作を確認する。この動作が変わった場合は、
        // `Phone.find` のコメントも直す。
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
        if let site = ProcessInfo.processInfo.environment["SITE"],
           let url = Clipping.reach(site) {
            await step("Web からインポート") {
                let hand = Clipping()
                await hand.warm()
                let got = try await hand.clip(url)
                if got.title.isEmpty { return "タイトルが取れません" }
                if !got.body.contains("出典:") { return "出典の行がありません" }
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
        // **予定表の一覧の名前を確認する**（依頼 705）。端末にどの予定表があるかには
        // 依存させない。確認したいのは「OS が返した値を core に渡し、
        // デスクトップ版と同じ文字で表示する」処理だけであるため。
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
            // **キーの形は変えない。** 変えると、非表示にした予定表の設定が
            // 一致しなくなり、通知せずに再び表示されるため。
            if got[0]["key"] as? String != "here:ファミリー" { return "鍵の形が変わっています: \(got[0]["key"] ?? "")" }
            return nil
        }
        // **予定を作成するときに色を選択できることを確認する**（依頼 713・利用者が決めた）。
        step("カレンダー：作るときに選んだ色が、既定より強い") {
            let was = CalPrefs.hereColor
            defer { CalPrefs.hereColor = was }
            CalPrefs.hereColor = "#c0392b"
            // 色を選択しない場合は「自分の色」になる。
            if CalPrefs.colorToWrite(chosen: "") != "カーマイン" {
                return "自分の色になっていません: \(CalPrefs.colorToWrite(chosen: ""))"
            }
            // 色を選択した場合は、その色になる。
            if CalPrefs.colorToWrite(chosen: "シアン") != "シアン" {
                return "選んだ色が反映されていません: \(CalPrefs.colorToWrite(chosen: "シアン"))"
            }
            // **「自分の色」も設定していない場合は、何も書き込まない。** 既定の色を書き込むと、
            // 色を選択していない利用者の予定にまで色の名前が入るため（依頼 702）。
            CalPrefs.hereColor = ""
            if !CalPrefs.colorToWrite(chosen: "").isEmpty { return "決めていない色を書いています" }
            if CalPrefs.colorToWrite(chosen: "リーフ") != "リーフ" { return "選んだ色が消えました" }
            return nil
        }
        // **予定ごとに、既定と違う色を指定できることを確認する**（依頼 712）。
        // 色を読み取る処理は依頼 702 で入ったが、それだけでは**利用者が色を選択する画面が無く**、
        // amber が書き込む色は常に「自分の色」になるため。
        step("カレンダー：予定ごとに色を指せて、タグが消えない") {
            let memo = "駅前で待ち合わせ。\n\n#太郎 #色:リーフ"
            guard let got = CalPrefs.recolored(notes: memo, tags: ["太郎"], color: "カーマイン")
            else { return "色を書けません" }
            if !got.contains("#色:カーマイン") { return "色が変わっていません: \(got)" }
            // **タグが消えないことを確認する。** タグを渡し忘れると、色を変えただけで
            // 「だれの用事か」が同期した全員の予定から消えるため（依頼 703）。
            if !got.contains("#太郎") { return "タグが消えました: \(got)" }
            // **利用者が書いた文章は変更しない。**
            if !got.hasPrefix("駅前で待ち合わせ。") { return "本文が変わりました: \(got)" }
            // **色の指定を解除できることを確認する。** 空の値を書き込むと、予定表の色に戻る。
            guard let off = CalPrefs.recolored(notes: got, tags: ["太郎"], color: "")
            else { return "色をやめられません" }
            if off.contains("#色:") { return "色が残っています: \(off)" }
            if !off.contains("#太郎") { return "色をやめたらタグも消えました: \(off)" }
            return nil
        }
        // **予定表ごとに色が分かれることを確認する**（依頼 711）。色が分かれないと、
        // 複数の人の予定表を同期したときに、すべての予定が同じ色で表示されるため。
        step("カレンダー：予定表ごとに色が分かれる") {
            // 色を決める優先順位は core（`caltint`）が決める。
            guard let a = try Cian.call("caltint", ["shelf": "#1fa3a3", "here": true]) as [String: Any]?,
                  let b = try Cian.call("caltint", ["shelf": "#c0392b", "here": true]) as [String: Any]?
            else { return "塗りが返りません" }
            if a["hex"] as? String != "#1fa3a3" { return "予定表の色で塗っていません: \(a["hex"] ?? "")" }
            if b["hex"] as? String == a["hex"] as? String { return "別の予定表でも同じ色です" }
            // **予定に書いてある色を、予定表の色より優先する。**
            let mine = try Cian.call("caltint", ["color": "カーマイン", "shelf": "#1fa3a3", "here": true])
            if mine["hex"] as? String != "#c0392b" { return "予定の色が負けています: \(mine["hex"] ?? "")" }
            // **色を読み取れない予定表では、従来と同じ表示にする。**
            let old = try Cian.call("caltint", ["here": true])
            if old["from"] as? String != "here" { return "色が無いとき、前の決まりに落ちていません" }
            if !(old["hex"] as? String ?? "x").isEmpty { return "自分の色まで core が決めています" }
            return nil
        }
        // **利用者が選択した色を、端末の色より優先することを確認する**（依頼 711）。
    }

    /// 四の四。カレンダー表示設定と、読める形の書き出し（中ほど）。
    private static func prefsWalkB(_ store: NotesStore, _ note: Note) async {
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
            // **端末の色に戻せることを確認する。**
            CalPrefs.shelfColors = [:]
            if CalPrefs.shelfHex(title) == "#8e5cb3" { return "選んだ色を外せません" }
            return nil
        }
        // **端末の中だけにある予定表を「Default」と表示しないことを確認する**（依頼 710）。
        // iOS の API は、端末の中だけにある予定表の出どころとして「Default」という名前を返す。
        // 設定アプリは同じものを「このiPhone」と表示するため、API の文字をそのまま表示すると
        // 利用者に意味が通じない。また、iCloud か端末の中だけかの違いによって、
        // **予定表を共有できるかどうかが決まる。**
        //
        // **確認する対象が無い場合は、そう報告して不合格にする。** 通知せずに合格にすると、
        // 予定表を1つも読めていない場合と、正しく言い換えている場合を区別できないため。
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
        // **参照のみの予定表をグループの予定表に指定しても、選択できることを確認する**
        // （依頼 698・利用者が決めた）。その場合に使えないのは予定の追加だけで、
        // 追加しようとすると「書き込めない」と正しく断る。存在する予定表について
        // 「まだありません。少し待ってから」と表示しないことも確認する。
        step("カレンダー：参照のみの予定表に追加しようとすると、書き込めないと表示する") {
            // **この端末にどの予定表があるかには依存させない。** 参照のみの予定表が無い
            // シミュレータでは、端末の予定表に依存した確認は**何も検出せずに合格する**。
            // 「指摘が消えた」と「検査が何も確認していない」は区別できないため、
            // エラーの文言そのものを確認する。
            let 無い = Phone.Trouble.noNamed("あ").localizedDescription
            let 読むだけ = Phone.Trouble.readOnly("あ").localizedDescription
            if !無い.contains("まだありません") { return "予定表が無いときの文言が違います: \(無い)" }
            if !読むだけ.contains("参照のみ") { return "書き込めないときの文言が違います: \(読むだけ)" }
            // **2つのエラーの文言は同じにしない。** 同じ文言では、分けた意味が無くなるため。
            if 無い == 読むだけ { return "予定表が無いときと書き込めないときが同じ文言です" }
            if 読むだけ.contains("少し待ってから") { return "待てば追加できるように読める文言です: \(読むだけ)" }
            // この端末に無い名前を指定した場合は、「無い」と報告することを確認する。
            do {
                try Phone.add(title: "試し", day: "2026-09-11", at: "10:00",
                              into: "この端末には無い予定表")
                return "存在しない予定表に追加できてしまいました"
            } catch let e {
                if !e.localizedDescription.contains("まだありません") {
                    return "存在しない予定表に追加したときのエラーの文言が違います: \(e.localizedDescription)"
                }
            }
            // 参照のみの予定表がこの端末にある場合は、そちらも確認する。
            if let name = Phone.shelves.first(where: { ($0["writable"] as? Bool) == false })?["title"] as? String {
                do {
                    try Phone.add(title: "試し", day: "2026-09-11", at: "10:00", into: name)
                    return "参照のみの予定表に追加できてしまいました: \(name)"
                } catch let e {
                    if !e.localizedDescription.contains("参照のみ") {
                        return "参照のみの予定表に追加したときのエラーの文言が違います: \(e.localizedDescription)"
                    }
                }
            }
            return nil
        }
        // **グループの予定表を選び直した場合は、絞り込みが「両方」に戻ることを確認する**
        // （依頼 707）。戻らないと、選択した予定表が空のときにカレンダーが空になり、
        // ノートに書いた予定も表示されなくなるため。ノートの予定はグループ側に
        // 表示しない作りなので、利用者には理由の分からない空の画面になる。
    }

    /// 四の四。カレンダー表示設定と、読める形の書き出し（後半）。
    private static func prefsWalkC(_ store: NotesStore, _ note: Note) async {
        step("カレンダー表示設定：グループの予定表を選び直すと、絞り込みが両方に戻る") {
            let (g, sd, gid) = (CalPrefs.groupName, CalPrefs.side, CalPrefs.groupId)
            defer { CalPrefs.groupName = g; CalPrefs.side = sd; CalPrefs.groupId = gid }
            CalPrefs.groupName = "ambər グループ"
            CalPrefs.groupId = "c1@group.calendar.google.com"
            CalPrefs.side = "group"
            // **設定の画面が呼び出すものと同じ関数を呼び出す。** 画面の中に判断が
            // あると、総ざらいでは手順をコピーすることしかできず、**書いた手順を
            // そのまま確認するだけの項目**になるため。
            CalPrefs.pickGroup("ファミリー")
            if CalPrefs.side != "both" { return "絞り込みが \(CalPrefs.side) のままです" }
            if CalPrefs.groupName != "ファミリー" { return "選択した予定表が保存されていません: \(CalPrefs.groupName)" }
            if !CalPrefs.groupId.isEmpty { return "amber が作成していない予定表に変更したのに、id が残っています" }
            // **amber が作成した名前に戻した場合は、id を削除しない。**
            CalPrefs.groupId = "c1@group.calendar.google.com"
            CalPrefs.pickGroup(CalPrefs.groupWord)
            if CalPrefs.groupId.isEmpty { return "自分が作った予定表なのに id を捨てました" }
            CalPrefs.groupName = "ファミリー"
            CalPrefs.groupId = ""
            // **ノートの予定はグループ側に表示しない。** この動作が変わると、
            // 「グループだけ」にしたときにノートの予定が消える動作も変わる。
            let note = Calendaring.Slot(day: "2026-09-01", at: nil, title: "t", path: "/x.md", kind: "note")
            if CalPrefs.inGroup(note) { return "ノートの予定がグループに入っています" }
            CalPrefs.side = "group"
            if CalPrefs.visible(note) { return "グループだけにしたのにノートが見えます" }
            CalPrefs.side = "both"
            if !CalPrefs.visible(note) { return "両方にしたのにノートが見えません" }
            return nil
        }
        // **週と日の目盛りの表の並べ方を確認する**（依頼 751）。時刻が重なる予定は横に分け、
        // 終わりの時刻が無い予定は三十分として表示する（デスクトップ版と同じ）。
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
        // **人のタグの色を、iPhone 版でも選択できることを確認する**（依頼 749）。
        // 色を選択していないタグには、従来どおり順に色を割り当てる。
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
        // **タブの上限はデスクトップ版と同じ 50 枚で、値と閉じる順は core の `tabtrim` が決める**（依頼 799）。
        // 読み込んでいないタブは保存もファイル名の変更もしないため、存在しないパスのノートで確認できる。
        step("タブ：50 枚を超えたら、古いものから閉じる（デスクトップ版と同じ上限）") {
            let many = Desk()
            func fake(_ i: Int) -> Note? { Note(["path": "/上限の試験/\(i).md"]) }
            for i in 0..<52 { if let n = fake(i) { many.open(n) } }
            if many.tabs.count != 50 { return "50 枚に戻っていません（\(many.tabs.count)）" }
            if many.tabs.contains(where: { $0.id == "/上限の試験/0.md" || $0.id == "/上限の試験/1.md" }) { return "古いものから閉じていません" }
            if many.showing != "/上限の試験/51.md" { return "表示中のタブが変わりました" }
            return many.trimmed == nil ? "閉じたことを知らせていません" : nil
        }
        // **表示画面の文字を保存できない状態なら、切り替える前に確認する**（PAPER.ja.md 六章の戊・依頼 804）。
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
        // **ノートに書いてある時刻の予定は、ノートを開いたときに OS へ通知を登録する**（依頼 723）。
        // 「通知設定」の画面からしか登録しない作りでは、カレンダーから作成した予定と
        // 同期で受け取った予定のアラームが鳴らないため。過ぎた予定は登録しない。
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
        // **「通知設定」で、終日の予定を消さないことを確認する**（依頼 724）。「通知設定」の画面は
        // 時刻のある一度きりの予定しか読み取れないため、終日の予定があっても「一度だけ知らせる」は
        // オフの状態で表示される。そのまま決定しても `remind:` を削除しないことを確認する。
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
        // **予定の登録画面の入力の確認が正しいことを確認する**（依頼 728）。夜をまたぐ予定を
        // 誤って断らないことと、「いつまで」が開始より前の予定は断ることを確認する。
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
        // **開いているノートをフォルダへ移動しても、タブが新しい場所を指すことを確認する**
        // （依頼 730）。ファイルを移動しても、タブが古いパスのままだと、そのあとの
        // 保存が古い場所に書き込まれるため。パスを2か所で持つ場合に起きる不具合である。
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
        // **フォルダの作成と名前の変更では、「/」を全角に置き換え、階層を作らない**（依頼 211・797）。
        // デスクトップ版と同じく、下の階層は親のフォルダから作成するため。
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
        // **一覧から移動しても・フォルダの名前を変えても、開いているタブが新しい場所を指すことを確認する**
        // （依頼 730）。一覧の「移す」・ドラッグでの移動・共有・フォルダの名前の変更は、
        // いずれも開いているタブに変更を伝える必要があるため。削除したノートのタブは閉じる。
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
        // **OS に登録する通知は、近い順に 64 件までとする**（依頼 745）。繰り返しの予定を先に選び、
        // 一度きりの予定は早い順に選ぶ。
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
        // **前書きだけを変えても、ファイルに保存されることを確認する**（依頼 722）。
        // 「タグ設定」と「通知設定」は前書きだけを書き換える（`adopt`）。保存が必要かを
        // 本文だけで判定すると、どちらの変更もファイルに保存されないため。画面とベルの
        // アイコンは変わるので、利用者は気づけない。画面と同じ処理（`Desk`）で実行する。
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

    /// 試験用の Drive（`scripts/fake-drive.js`）を相手に、アップロード・ダウンロード・
    /// 名前の変更の反映・削除を確認する。
    /// 相手の端末の操作は `/_put` `/_move` `/_trash` で再現する（デスクトップ版の `walk-sync.mjs` と同じ）。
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
            // **分かれたあとに、こちらも同じ行を直す**（依頼 682）。こちらの修正が
            // 1回目の同期より前だけだと、分かれたあとに修正したのは相手だけになる。
            // その場合は「相手の内容を採る」が正しい結果で、競合が起きないため、
            // この項目の名前どおりの確認にならない。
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
        // 受け取る側の共有フォルダ（RQ-F-SYN-23）。花子が共有フォルダを作り、こちらを招待した。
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


    /// **保存ディレクトリを2つ使う場合を確認する**（依頼 511・デスクトップ版の「二十の四」と同じ）。
    /// 追加・切り替え・作成・移動・同期・解除を順に実行する。2つ目の保存ディレクトリは
    /// アプリの一時フォルダに置き、設定には保存しない。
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
        // **1つの保存ディレクトリが読めなくても、ほかの予定は表示されることを確認する**（依頼 729）。
        // 1つ目で失敗した時点で予定の収集をやめると、残りの保存ディレクトリの予定も、
        // この iPhone の予定表の予定も表示されないため。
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
        print("\(ran) とおり動かして、\(bad.isEmpty ? "落ちたものはありません" : "\(bad.count) 件おかしいです")")
        // 出力をすべて書き出してから終了する。
        fflush(stdout)
        exit(bad.isEmpty ? 0 : 1)
    }
}
#endif
