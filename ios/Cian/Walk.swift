#if DEBUG
import Foundation

/// **iPhone の総ざらい**（依頼 448）── デスクトップ版の `scripts/walk.sh` にあたるもの。
///
///     scripts/walk-phone.sh
///
/// デスクトップ版の総ざらいは、画素を押していない ── **デスクトップ版の関数**を押している
/// （`openNote`・`setView`・`toggleToc`…）。iPhone も同じにする: 画面の下に
/// ある関数（`NotesStore` と `Cian` と `Clipping`）を片端から呼び、
/// **落ちないこと・答えが筋の通った形であること**を見る。
///
/// 画素を押す道（XCUITest）を採らなかったのは、
/// **ボタンの位置が変わるたびに検査が壊れる**から ── 壊れた検査は直されず、
/// そのうち誰も走らせなくなる。ここで見たいのは「押せるか」ではなく
/// 「**押した先が壊れていないか**」で、それは関数の側にある。
///
/// **見えないところ**（画素でしか触れないもの）は、これでは見られない ──
/// 吹き出し・記号の帯・写真選び・共有シート。そこは手で押す（技能書の
/// 「三。iPhone（手で押す）」）。
///
/// **走査は、アプリの後片づけを肩代わりしない。** 一覧を読み直すのは
/// `NotesStore` の仕事で、ここで気を利かせて `reload()` を呼ぶと、
/// **読み直しを忘れた不具合をこちらが隠す** ── 実際に `remove` から
/// 読み直しを取り除いても、この走査は「落ちたものはありません」と
/// 言った（2026-09-09）。呼ぶのは、アプリの誰も読み直さないところだけ
/// （保存のあと）。
///
/// `--walk` を渡して起こすと、画面の代わりにこれがラン、終わったら
/// 落ちた数を持って自分で終わる。**`#if DEBUG` の中** ── 配るものには
/// 入らない。
@MainActor
enum Walk {
    static var asked: Bool { ProcessInfo.processInfo.arguments.contains("--walk") }

    private static var bad: [(String, String)] = []
    private static var ran = 0

    /// 一つ動かして、落ちなかったか・答えが筋の通った形かを見る。
    ///
    /// 返すのは「よければ nil、悪ければその理由」── 真偽値だと、落第の
    /// ときに何が違ったのかが残らない（デスクトップ版の総ざらいで学んだ）。
    private static func step(_ name: String, _ body: () throws -> String?) {
        ran += 1
        do {
            if let why = try body() { bad.append((name, why)) }
        } catch {
            bad.append((name, error.localizedDescription))
        }
    }

    private static func step(_ name: String, _ body: () async throws -> String?) async {
        ran += 1
        do {
            if let why = try await body() { bad.append((name, why)) }
        } catch {
            bad.append((name, error.localizedDescription))
        }
    }

    static func run() async {
        let store = NotesStore()
        // **自分のフォルダで走る。** 選ぶダイアログは出せないし、出せたとしても
        // 本人のノートを触ることになる。
        store.useOwn()
        store.reload()

        // ── 一。始まり ──────────────────────────────────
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

        // ── 二。一本のノート ────────────────────────────
        var made: Note?
        step("ノートを作る") {
            made = try store.make(titled: "総ざらい")
            return made == nil ? "作れませんでした" : nil
        }
        guard let note = made else { return finish() }

        step("開いて、読める") {
            let (text, stamp) = try store.open(note)
            if text.isEmpty { return "中身が空です" }
            if stamp.isEmpty { return "しるしがありません" }
            return nil
        }
        step("打って、保存されて、同じ文字が返る") {
            let (text, stamp) = try store.open(note)
            let want = text + "\n打った行。\n"
            guard case .ok = try store.save(note, text: want, stamp: stamp) else {
                return "保存できませんでした"
            }
            let (again, _) = try store.open(note)
            return again == want ? nil : "書いた文字と読んだ文字が違います"
        }
        step("しるしが古いと、黙って上書きしない") {
            let (text, stamp) = try store.open(note)
            // よそが先に書いた ── これでしるしが変わる。**作り物の
            // しるしを渡さない**（形が違うと、核が黙って見送る）。
            _ = try store.save(note, text: text + "よそから。\n", stamp: "", force: true)
            // こちらは、古いしるしのまま書こうとする。
            if case .ok = try store.save(note, text: text + "こちらから。\n", stamp: stamp) {
                return "古いしるしで書けてしまいました"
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

        // ── 三。ノートにすることぜんぶ ──────────────────
        step("タグを付ける") {
            let (text, stamp) = try store.open(note)
            let out = try store.tagged(text, ["仕事", "段取り"])
            _ = try store.save(note, text: out, stamp: stamp)
            store.reload()   // 保存は一覧を読み直さない ── ここは走査が読む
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
        step("いまの姿を残して、読み返せる") {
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
            // 向こうが先に書いた。
            _ = try store.save(n, text: was + "向こうの行。\n", stamp: stamp, force: true)
            // こちらは古い姿から書こうとする。
            let out = try store.merge(n, was: was, ours: was + "こちらの行。\n")
            if !out.text.contains("向こうの行。") { return "向こうの行が消えました" }
            if !out.text.contains("こちらの行。") { return "こちらの行が消えました" }
            return nil
        }
        step("ゴミ箱へ入れると、一覧から消える") {
            let n = store.notes.first { $0.title == "総ざらい" }!
            try store.remove(n)
            return store.notes.contains { $0.path == n.path }
                ? "まだ一覧にいます" : nil
        }

        // ── 三の二。使われていない画像（依頼 449）────────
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
            // 消せることも見る ── 数えるだけでは、片づけにならない。
            let at = (got["pictures"] as? [[String: Any]] ?? [])
                .first { ($0["rel"] as? String ?? "").contains("走査-2") }?["path"] as? String
            _ = try Cian.call("delete", ["path": at ?? ""])
            return FileManager.default.fileExists(atPath: idle.path)
                ? "消えていません" : nil
        }

        // ── 三の三。カレンダー（依頼 454）────────────────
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

        // ── 三の四。よその予定表（依頼 456）──────────────
        if let site = ProcessInfo.processInfo.environment["SITE"],
           let ics = Clipping.reach(site + "away.ics") {
            await step("よその予定表を読む") {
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
                if !one.isAway { return "よそのものだと分かりません" }
                Away.feeds = []
                return nil
            }
        }

        // ── 三の五。この iPhone の予定表（依頼 460）──────
        //
        // **読むだけでなく、書けること。** よその予定表（iCal）との違いは
        // そこ一つなので、足す・直す・消すを一周してみる。
        if Phone.allowed {
            step("iPhone の予定表に、足して・直して・消せる") {
                let day = "2026-09-11"
                let name = "走査の予定 \(Int(Date().timeIntervalSince1970))"
                try Phone.add(title: name, day: day, at: "11:00")

                var got = Phone.month(2026, 9)
                guard let made = got.first(where: { $0.title == name }) else {
                    return "足したものが出てきません"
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
            // **時刻つきで日をまたぐ予定は、終わりの日まで並ぶ**（RQ-F-CAL-09・依頼 718）。
            // 前は終日の予定しか何日にも置いていなかった ── シミュレータで
            // 11/28 09:00〜11/30 10:00 を登録したら、28 日にしか出なかった。
            // 並べ方は core（`calspread`）で、二日目から先は時刻なし。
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
            // **日時を直す**（依頼 754）── 前は題しか直せなかった。夜をまたぐ形に直し、
            // 並びと終わりの時刻が予定表に入ったかを見る。
            step("iPhone の予定表：予定の日時を直すと、日をまたぐ形にもなる") {
                let name = "走査の夜勤 \(Int(Date().timeIntervalSince1970))"
                try Phone.add(title: name, day: "2026-09-21", at: "09:00", end: "10:00")
                guard let one = Phone.month(2026, 9).first(where: { $0.title == name }) else {
                    return "足したものが出てきません"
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
            // **繰り返しの予定は、押した回を消す・直す**（依頼 754）。どの回も同じ
            // 名札を持っているので、名札だけで探すと iOS は最初の回を返す。
            // **名札だけで探すと、最初の回が返る**（依頼 754 の前の不具合）── OS の
            // ふるまいを見ておく段。これが変わったら、`Phone.find` の註も変える。
            step("iPhone の予定表：名札だけで消すと、繰り返しの最初の回が消える（OS のふるまい）") {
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
        } else {
            step("iPhone の予定表") { "許可されていません（走査の前に grant していますか）" }
        }

        // ── 四。よそから来るもの ────────────────────────
        if let site = ProcessInfo.processInfo.environment["SITE"],
           let url = Clipping.reach(site) {
            await step("Web からインポート") {
                let hand = Clipping()
                await hand.warm()
                let got = try await hand.clip(url)
                if got.title.isEmpty { return "タイトルが取れません" }
                if !got.body.contains("出典:") { return "出どころの行がありません" }
                return nil
            }
        }

        // ── 四の二。同期（偽の Drive を相手に・依頼 500） ────
        if let drive = ProcessInfo.processInfo.environment["AMBER_DRIVE_URL"] {
            await syncWalk(store, drive)
        }

        // ── 四の三。保存ディレクトリを二つ（依頼 511） ────
        await placeWalk(store, ProcessInfo.processInfo.environment["AMBER_DRIVE_URL"])

        // ── 四の四。カレンダー表示設定と、読める形の書き出し（依頼 515・516） ────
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
        // **予定表の一覧の名前**（依頼 705）。端末にどの予定表があるかに
        // 寄りかからせない ── 見たいのは「OS が言ったことを core に渡して、
        // デスクトップ版と同じ字で出す」ところだけ。
        step("カレンダー表示設定：予定表の一覧は、出どころを括弧に入れて出す") {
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
            if names[0] != "ファミリー（iCloud・グループの予定表）" { return "出どころとグループが出ていません: \(names[0])" }
            if names[1] != "日本の祝日（その他・読むだけ）" { return "読むだけと言っていません: \(names[1])" }
            if names[2] != "誕生日（iCloud・Gmail・読むだけ）" { return "同じ名前をまとめていません: \(names[2])" }
            // **鍵の形は変えない。** 変えると、引っ込めてある予定表の憶えが
            // 当たらなくなって黙って出てくる。
            if got[0]["key"] as? String != "here:ファミリー" { return "鍵の形が変わっています: \(got[0]["key"] ?? "")" }
            return nil
        }
        // **作るときに色を選べる**（依頼 713・本人が決めた）。
        step("カレンダー：作るときに選んだ色が、既定より強い") {
            let was = CalPrefs.hereColor
            defer { CalPrefs.hereColor = was }
            CalPrefs.hereColor = "#c0392b"
            // 選ばなければ「自分の色」。
            if CalPrefs.colorToWrite(chosen: "") != "カーマイン" {
                return "自分の色になっていません: \(CalPrefs.colorToWrite(chosen: ""))"
            }
            // 選べばそれ。
            if CalPrefs.colorToWrite(chosen: "シアン") != "シアン" {
                return "選んだ色が効いていません: \(CalPrefs.colorToWrite(chosen: "シアン"))"
            }
            // **自分の色も決めていなければ、何も書かない** ── 既定を書き込むと、
            // 選んでいない人の予定にまで色の名前が入る（依頼 702）。
            CalPrefs.hereColor = ""
            if !CalPrefs.colorToWrite(chosen: "").isEmpty { return "決めていない色を書いています" }
            if CalPrefs.colorToWrite(chosen: "リーフ") != "リーフ" { return "選んだ色が消えました" }
            return nil
        }
        // **予定ごとに、既定と違う色を指せる**（依頼 712）。読む仕掛けは
        // 依頼 702 で入っていたのに、**人が選ぶ口が無かった** ── amber が
        // 書くのはいつも「自分の色」だけだった。
        step("カレンダー：予定ごとに色を指せて、タグが消えない") {
            let memo = "駅前で待ち合わせ。\n\n#太郎 #色:リーフ"
            guard let got = CalPrefs.recolored(notes: memo, tags: ["太郎"], color: "カーマイン")
            else { return "色を書けません" }
            if !got.contains("#色:カーマイン") { return "色が変わっていません: \(got)" }
            // **タグが消えない。** 渡し忘れると、色を変えただけで
            // 「だれの用事か」が同期した全員から消える（依頼 703 の罠）。
            if !got.contains("#太郎") { return "タグが消えました: \(got)" }
            // **人が書いた文章には触らない。**
            if !got.hasPrefix("駅前で待ち合わせ。") { return "本文が変わりました: \(got)" }
            // **やめる道がある** ── 空を書くと、予定表の色に落ちる。
            guard let off = CalPrefs.recolored(notes: got, tags: ["太郎"], color: "")
            else { return "色をやめられません" }
            if off.contains("#色:") { return "色が残っています: \(off)" }
            if !off.contains("#太郎") { return "色をやめたらタグも消えました: \(off)" }
            return nil
        }
        // **予定表ごとに色が分かれる**（依頼 711）。本人が奥さんの予定表と
        // 同期できた日に言った ──「全部同じ色に見えるな」。
        step("カレンダー：予定表ごとに色が分かれる") {
            // 決める順は core（`caltint`）。
            guard let a = try Cian.call("caltint", ["shelf": "#1fa3a3", "here": true]) as [String: Any]?,
                  let b = try Cian.call("caltint", ["shelf": "#c0392b", "here": true]) as [String: Any]?
            else { return "塗りが返りません" }
            if a["hex"] as? String != "#1fa3a3" { return "予定表の色で塗っていません: \(a["hex"] ?? "")" }
            if b["hex"] as? String == a["hex"] as? String { return "別の予定表でも同じ色です" }
            // **予定に書いてある色が勝つ。**
            let mine = try Cian.call("caltint", ["color": "カーマイン", "shelf": "#1fa3a3", "here": true])
            if mine["hex"] as? String != "#c0392b" { return "予定の色が負けています: \(mine["hex"] ?? "")" }
            // **色が読めない予定表では、前と同じ絵のまま。**
            let old = try Cian.call("caltint", ["here": true])
            if old["from"] as? String != "here" { return "色が無いとき、前の決まりに落ちていません" }
            if !(old["hex"] as? String ?? "x").isEmpty { return "自分の色まで core が決めています" }
            return nil
        }
        // **人が選んだ色が、端末の色より強い**（依頼 711）。
        step("カレンダー表示設定：予定表の色は、選んだものが端末の色より強い") {
            let was = CalPrefs.shelfColors
            defer { CalPrefs.shelfColors = was }
            CalPrefs.refreshShelfColors()
            // 端末にある予定表を一つ借りる ── 無ければ確かめられないと言う。
            guard let title = Phone.shelves.compactMap({ $0["title"] as? String }).first(where: { !$0.isEmpty })
            else { return "予定表を一つも読めていないので、確かめられません" }
            CalPrefs.shelfColors = [title: "#8e5cb3"]
            if CalPrefs.shelfHex(title) != "#8e5cb3" {
                return "選んだ色が効いていません: \(CalPrefs.shelfHex(title))"
            }
            // **端末の色に戻す道がある。**
            CalPrefs.shelfColors = [:]
            if CalPrefs.shelfHex(title) == "#8e5cb3" { return "選んだ色を外せません" }
            return nil
        }
        // **端末の中だけの予定表を「Default」と出さない**（依頼 710）。
        // iOS の API は、端末の中だけの出どころに「Default」という名前を返す
        // （2026-10-31 に奥さんの iPhone で出た）。設定アプリは同じものを
        // 「このiPhone」と書くので、API の字をそのまま出すと意味が通らない ──
        // そして iCloud か端末の中だけかの違いが、**共有できるかどうかを
        // 決めている。**
        //
        // **見るものが無かったら、そう言って落ちる。** 黙って通ると、
        // 予定表を一つも読めていない回と、ちゃんと言い換えている回が
        // 同じ顔になる。
        step("カレンダー：端末の中だけの予定表を「Default」と呼ばない") {
            let rows = Phone.shelves
            if rows.isEmpty { return "予定表を一つも読めていないので、確かめられません" }
            for r in rows {
                let from = r["source"] as? String ?? ""
                if from == "Default" {
                    return "「\(r["title"] as? String ?? "")」の出どころが Default のままです"
                }
            }
            return nil
        }
        // **読むだけの予定表をグループに指しても、選べる**（依頼 698・本人が
        // 2026-10-31 に決めた）。効かないのは予定を足すところだけで、
        // そこは「書けません」と正しく断る ── 前は「まだありません。少し
        // 待ってから」と、あるものを無いと言っていた。
        step("カレンダー：読むだけの予定表に足そうとしたら、書けないと言う") {
            // **この端末にどの予定表があるかに寄りかからせない。** 読むだけの
            // 予定表が無いシミュレータでは、前の書き方だと**黙って通った** ──
            // 「指摘が消えた」と「検査が何も見ていない」は画面の上で同じ顔を
            // している。だから言い分そのものを確かめる。
            let 無い = Phone.Trouble.noNamed("あ").localizedDescription
            let 読むだけ = Phone.Trouble.readOnly("あ").localizedDescription
            if !無い.contains("まだありません") { return "無いときの言い分が違います: \(無い)" }
            if !読むだけ.contains("読むだけ") { return "書けないときの言い分が違います: \(読むだけ)" }
            // **二つが同じ文であってはいけない。** 分けたことの意味が無くなる。
            if 無い == 読むだけ { return "無いときと書けないときが同じ文です" }
            if 読むだけ.contains("少し待ってから") { return "待てば入ると思わせています: \(読むだけ)" }
            // この端末に無い名前を指したら「無い」と言うこと。
            do {
                try Phone.add(title: "試し", day: "2026-09-11", at: "10:00",
                              into: "この端末には無い予定表")
                return "無い予定表に足せてしまいました"
            } catch let e {
                if !e.localizedDescription.contains("まだありません") {
                    return "無い予定表の断り方が違います: \(e.localizedDescription)"
                }
            }
            // 読むだけの予定表がこの端末にあるなら、そちらも見る。
            if let name = Phone.shelves.first(where: { ($0["writable"] as? Bool) == false })?["title"] as? String {
                do {
                    try Phone.add(title: "試し", day: "2026-09-11", at: "10:00", into: name)
                    return "読むだけの予定表に足せてしまいました: \(name)"
                } catch let e {
                    if !e.localizedDescription.contains("読むだけ") {
                        return "読むだけの予定表の断り方が違います: \(e.localizedDescription)"
                    }
                }
            }
            return nil
        }
        // **グループの予定表を選び直したら、絞り込みは「両方」に戻る**
        // （依頼 707）。戻らないと、選んだ予定表が空のときにカレンダーが
        // 空になり、ノートに書いた予定も一緒に消える（あれはグループ側に
        // 出ない作りなので）── 理由の分からない空の画面になる。
        step("カレンダー表示設定：グループの予定表を選び直すと、絞り込みが両方に戻る") {
            let (g, sd, gid) = (CalPrefs.groupName, CalPrefs.side, CalPrefs.groupId)
            defer { CalPrefs.groupName = g; CalPrefs.side = sd; CalPrefs.groupId = gid }
            CalPrefs.groupName = "ambər グループ"
            CalPrefs.groupId = "c1@group.calendar.google.com"
            CalPrefs.side = "group"
            // **設定の画面が呼ぶのと同じ 1 つを呼ぶ。** 画面の中に判断が
            // あると、ここでは手順を写すことしかできず、**書いたことを
            // 書いたまま確かめる段**になる。
            CalPrefs.pickGroup("ファミリー")
            if CalPrefs.side != "both" { return "絞り込みが \(CalPrefs.side) のままです" }
            if CalPrefs.groupName != "ファミリー" { return "選んだ予定表が憶えられていません: \(CalPrefs.groupName)" }
            if !CalPrefs.groupId.isEmpty { return "よその予定表に付け替えたのに id が残っています" }
            // **amber が作った名前に戻したときは、id を捨てない。**
            CalPrefs.groupId = "c1@group.calendar.google.com"
            CalPrefs.pickGroup(CalPrefs.groupWord)
            if CalPrefs.groupId.isEmpty { return "自分が作った予定表なのに id を捨てました" }
            CalPrefs.groupName = "ファミリー"
            CalPrefs.groupId = ""
            // **ノートの予定はグループ側に出ない。** ここが変わると、
            // 「グループだけ」にしたときノートが消える話も変わる。
            let note = Calendaring.Slot(day: "2026-09-01", at: nil, title: "t", path: "/x.md", kind: "note")
            if CalPrefs.inGroup(note) { return "ノートの予定がグループに入っています" }
            CalPrefs.side = "group"
            if CalPrefs.visible(note) { return "グループだけにしたのにノートが見えます" }
            CalPrefs.side = "both"
            if !CalPrefs.visible(note) { return "両方にしたのにノートが見えません" }
            return nil
        }
        // **人のタグの色を、iPhone でも選べる**（依頼 749）。選んでいなければ、今までどおり順に配る。
        // **週と日の目盛りの表の並べ方**（依頼 751）。重なる予定は横に分け、終わりの
        // 無い予定は三十分にする（デスクトップ版と同じ）。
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
        step("カレンダー表示設定：土日と個人カレンダーの色を憶える") {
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

        // ── 四の五。タブ（依頼 555・本人が依頼 522 の仮のタブを撤回） ────
        do {
            let desk = Desk()
            desk.store = store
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
            // **前書きだけを変えても、保存される**（依頼 722）。「タグ設定」と
            // 「通知設定」は前書きだけを書き換える（`adopt`）。保存が要るかを本文
            // だけで見ていたので、どちらもファイルに残らなかった ── 画面とベルは
            // 変わるので、気づけない。画面と同じ道（`Desk`）で押す。
            // **ノートに書いてある時刻の予定は、開いたときに OS へ預ける**（依頼 723）。
            // 前は「通知設定」の画面からしか預けていなかった ── カレンダーから
            // 書いた予定も、同期で届いた予定も鳴らなかった。過ぎた予定は預けない。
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
            // **「通知設定」で、終日の予定を消さない**（依頼 724）。画面は時刻のある
            // 一度きりしか読めないので、終日の予定があっても「一度だけ知らせる」は
            // オフで開く。そのまま決めると `remind:` が消えていた。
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
            // **登録の画面の確かめ方**（依頼 728）。夜をまたぐ予定を断っていた。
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
            // **開いているノートをフォルダへ移しても、タブが新しい場所を指す**
            // （依頼 730）。ファイルは動いても、タブが古いパスのままだと、そのあとの
            // 保存が古い場所へ行く ── 「パスを二か所で持つ」型。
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
            // **一覧の側から移しても・フォルダの名前を変えても、開いているタブが付いてくる**
            // （依頼 730）。一覧の「移す」・引っぱり込み・共有・フォルダの改名は、
            // どれも開いているタブに知らせていなかった。消したノートのタブは閉じる。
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
            // **預けるのは近い順に 64 件まで**（依頼 745）。繰り返しが先、一度きりは早い順。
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

        // ── 五。「表示」画面の網（位置 × 操作・`Mesh`） ────
        let grid = await Mesh.run()
        ran += grid.ran
        bad.append(contentsOf: grid.bad)

        finish()
    }

    /// 偽の Drive（`scripts/fake-drive.js`）に、上げて・下ろして・改名を写して・消す。
    /// 向こうの端末は `/_put` `/_move` `/_trash` で演じる（デスクトップ版の `walk-sync.mjs` と同じ）。
    private static func syncWalk(_ store: NotesStore, _ drive: String) async {
        func talk(_ path: String, _ body: [String: Any]? = nil) async -> [String: Any] {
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
        func rels() async -> [String] {
            let got = await talk("/_list")
            return (got["list"] as? [[String: Any]] ?? []).compactMap { ($0["appProperties"] as? [String: Any])?["rel"] as? String }
        }
        _ = await talk("/_reset", [:])
        let sync = Syncing.shared
        sync.store = store
        sync.auto = false
        sync.load()
        await step("同期：サインイン済みに見える") { sync.signedIn ? nil : "サインインしていないことになっています" }
        await step("同期：一度目でこちらのノートがぜんぶ上がる") {
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if let t = r.trouble.first { return "困りごと: " + t }
            return r.up >= store.notes.count ? nil : "\(r.up) 本しか上がりません（\(store.notes.count) 本のはず）"
        }
        await step("同期：向こうに同じパスで並ぶ") {
            let there = await rels()
            return there.contains("ambər へようこそ.md") ? nil : "向こうの一覧: " + there.prefix(6).joined(separator: " / ")
        }
        await step("同期：二度目は何も運ばない") {
            guard let r = await sync.now("手") else { return "運びませんでした" }
            return r.up == 0 && r.down == 0 && r.clash == 0 ? nil : "\(r.up)/\(r.down)/\(r.clash)"
        }
        _ = await talk("/_put", ["rel": "太郎から.md", "text": "---\ncreated: 2026-09-12\n---\n\n# 太郎から\n\nMac で書いた。\n", "by": "太郎の Mac"])
        await step("同期：向こうが置いたノートが、こちらに来る") {
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.down != 1 { return "下りたのが \(r.down) 本" }
            return store.notes.contains { $0.title == "太郎から" } ? nil : "一覧に出ません"
        }
        await step("同期：こちらで直すと、向こうに上がる") {
            guard let note = store.notes.first(where: { $0.title == "太郎から" }) else { return "太郎から がありません" }
            let (text, stamp) = try store.open(note)
            _ = try store.save(note, text: text + "\niPhone で足した。\n", stamp: stamp)
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.up != 1 { return "上がったのが \(r.up) 本" }
            let got = await talk("/_get?rel=" + ("太郎から.md".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))
            return (got["text"] as? String ?? "").contains("iPhone で足した。") ? nil : "向こうの文字が古いままです"
        }
        _ = await talk("/_move", ["rel": "太郎から.md", "to": "太郎のメモ.md"])
        await step("同期：向こうで名前が変わると、こちらのファイルも変わる") {
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.moved != 1 { return "改名が \(r.moved) 本（\(r.trouble.joined(separator: " / ")))" }
            let here = store.notes.map { $0.path.split(separator: "/").last.map(String.init) ?? "" }
            if here.contains("太郎から.md") { return "古い名前が残っています" }
            return here.contains("太郎のメモ.md") ? nil : "新しい名前がありません: " + here.prefix(6).joined(separator: " / ")
        }
        // 同じ行を両方で直した → 両方残って、選び口（依頼 501）。
        let desk = Desk()
        desk.store = store
        Syncing.shared.desk = desk
        await step("同期：同じ行を両方で直すと、両方残って選び口が出る") {
            guard let note = store.notes.first(where: { $0.path.hasSuffix("/太郎のメモ.md") }) else { return "太郎のメモ.md がありません" }
            desk.open(note, store, writing: true)
            try desk.load(note.path, store)
            guard let at = desk.tabs.firstIndex(where: { $0.id == note.path }) else { return "目印がありません" }
            desk.tabs[at].text = desk.tabs[at].text.replacingOccurrences(of: "iPhone で足した。", with: "iPhone で足した（こちらは十個）。")
            _ = try desk.save(note.path, store)
            _ = await sync.now("手")
            let there = await talk("/_get?rel=" + ("太郎のメモ.md".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))
            let far = (there["text"] as? String ?? "").replacingOccurrences(of: "こちらは十個", with: "向こうは六個")
            _ = await talk("/_put", ["rel": "太郎のメモ.md", "text": far, "by": "太郎の Mac"])
            // **分かれたあとに、こちらも同じ行を直す**（依頼 682）。ここを足すまで、
            // この段は名前と違うことを見ていた ── 手元がその行を直したのは
            // 一回目の同期より前なので、分かれたあとに直しているのは向こうだけ。
            // それでは「向こうを採る」が正しい答えで、ぶつかりようがない。
            // 依頼 675・676 で分かれる前の姿が正しく取れるようになったとたん、
            // 三者混ぜが本来の働きをして、この段が落ちた。
            desk.tabs[at].text = desk.tabs[at].text.replacingOccurrences(of: "こちらは十個", with: "こちらは九個")
            desk.tabs[at].text += "\nこちらでもう一行。\n"
            _ = try desk.save(note.path, store)
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.clash != 1 { return "ぶつかりが \(r.clash)（\(r.trouble.joined(separator: " / ")))" }
            guard let now = desk.tabs.firstIndex(where: { $0.id == note.path }) else { return "目印が消えました" }
            let tab = desk.tabs[now]
            if !tab.whole.contains("九個") || !tab.whole.contains("六個") { return "両方残っていません" }
            if tab.spots.count != 1 { return "ぶつかった場所が \(tab.spots.count) です" }
            if tab.who != "太郎の Mac" { return "相手の名前が \(tab.who) です" }
            return nil
        }
        await step("同期：「こちらの記載を反映する」を選ぶと、向こうの行が消えて向こうにも上がる") {
            guard let note = store.notes.first(where: { $0.path.hasSuffix("/太郎のメモ.md") }) else { return "太郎のメモ.md がありません" }
            desk.chooseSpot(note.path, 0, "ours", store)
            guard let now = desk.tabs.firstIndex(where: { $0.id == note.path }) else { return "目印が消えました" }
            let tab = desk.tabs[now]
            if tab.whole.contains("六個") || !tab.whole.contains("九個") { return "選んだあとの文字が違います" }
            if tab.clashing { return "選び口が残っています" }
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.up != 1 { return "上がったのが \(r.up) 本" }
            let there = await talk("/_get?rel=" + ("太郎のメモ.md".addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""))
            let t = there["text"] as? String ?? ""
            desk.close(note.path)
            return t.contains("九個") && !t.contains("六個") ? nil : "向こうの文字が違います"
        }
        // ファイル名は題に合わせる（依頼 502）── 離れたときと、時刻名の揃え直し。
        await step("名前：一行目でタイトルが決まるノートは、離れたときに名前が揃う") {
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
        await step("同期：改名したぶんは、向こうも同じ ID のままパスが変わる") {
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.trouble.first != nil { return "困りごと: " + r.trouble[0] }
            let there = await rels()
            return there.contains("名前は一行目から.md") && there.contains("めそぽたみあ.md") ? nil : "向こう: " + there.suffix(6).joined(separator: " / ")
        }
        Syncing.shared.desk = nil
        let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
        _ = await talk("/_put", ["rel": "attachments/太郎の絵.png", "b64": png, "by": "太郎の Mac"])
        await step("同期：向こうが置いた画像が、bytes のまま下りてくる") {
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.down != 1 { return "下りたのが \(r.down) 本（\(r.trouble.joined(separator: " / ")))" }
            let at = store.rootPath + "/attachments/太郎の絵.png"
            guard let data = FileManager.default.contents(atPath: at) else { return "画像がありません" }
            return data.base64EncodedString() == png ? nil : "bytes が違います"
        }
        // 離れたときに題（# 太郎から）に揃えて 太郎から.md になり、向こうも同じ名前に
        // なっている ── いまの名前で消す。
        let taro = store.notes.first { $0.title == "太郎から" }.map { $0.path.split(separator: "/").last.map(String.init) ?? "" } ?? "太郎から.md"
        _ = await talk("/_trash", ["rel": taro])
        await step("同期：向こうで消したノートは、こちらからも消える") {
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.gone != 1 { return "消えたのが \(r.gone) 本（\(taro)・\(r.trouble.joined(separator: " / ")))" }
            return store.notes.contains { $0.title == "太郎から" } ? "一覧に残っています" : nil
        }
        await step("同期：こちらで消したノートは、向こうでもゴミ箱へ") {
            guard let note = store.notes.first(where: { $0.title == "ストラテジーパターン" }) else { return "ノートがありません" }
            try store.remove(note)
            guard let r = await sync.now("手") else { return "運びませんでした" }
            if r.gone != 1 { return "消えたのが \(r.gone) 本" }
            return (await rels()).contains("ストラテジーパターン.md") ? "向こうに残っています" : nil
        }
        sync.auto = true
    }

    /// **保存ディレクトリを二つ**（依頼 511・デスクトップ版の「二十の四」と同じ）── 足す・切り替える・
    /// 作る・移す・運ぶ・外す。二つ目はアプリの一時フォルダに置く（憶えは書かない）。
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
        step("保存ディレクトリ：二つ目を足すと、一覧が二つぶんになる") {
            store.add(dir, named: "二つ目")
            if store.places.count != 2 { return "場所が \(store.places.count) つ（\(store.trouble ?? "")）" }
            if store.notes.count != before + 2 { return "\(before) 本が \(store.notes.count) 本" }
            if store.rootName != "二つ目" { return "開いているのが \(store.rootName)" }
            if !store.allBooks.contains("持ち帰り") { return "二つ目のフォルダが無い: \(store.allBooks)" }
            if store.notes.filter(store.here).count != 2 { return "二つ目の中が \(store.notes.filter(store.here).count) 本" }
            if store.places[1].sync != "none" { return "足した直後に同期する設定になっています" }
            return nil
        }
        // **一つの保存ディレクトリが読めなくても、ほかの予定は出る**（依頼 729）。
        // 前は一つ目で失敗すると、そこで集めるのをやめていた ── 残りの保存
        // ディレクトリの予定も、この iPhone の予定表の予定も出なかった。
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
            return n.path.hasPrefix(dir.path) ? nil : "出来た道: \(n.path)"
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
            return now.root == store.rootPath ? nil : "居場所: \(now.root)"
        }
        step("保存ディレクトリ：よその保存ディレクトリのノートは、名前を頭に付けて言う") {
            guard let n = store.notes.first(where: { $0.title == "別口" }) else { return "別口が無い" }
            return store.bookLabel(n) == "二つ目" ? nil : store.bookLabel(n)
        }
        if let drive {
            func rels() async -> [String] {
                guard let url = URL(string: drive + "/_list"),
                      let (data, _) = try? await URLSession.shared.data(from: url),
                      let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return [] }
                return arr.compactMap { ($0["appProperties"] as? [String: Any])?["rel"] as? String }
            }
            let sync = Syncing.shared
            sync.store = store
            sync.auto = false
            await step("同期：二つ目を Drive にすると、向こうでは ambər/二つ目/ の下に上がる") {
                guard let p = store.places.first(where: { $0.name == "二つ目" }) else { return "二つ目が無い" }
                store.setSync(p.id, "drive")
                guard let r = await sync.now("手") else { return "運びませんでした" }
                if let t = r.trouble.first { return "困りごと: " + t }
                guard let two = r.places["二つ目"], two.up >= 2 else { return "二つ目のぶんが上がっていません: \(r.places.keys.sorted())" }
                let there = await rels()
                if !there.contains("二つ目/別口.md") || !there.contains("二つ目/持ち帰り/宿題.md") {
                    return "向こうの一覧: " + there.filter { $0.contains("二つ目") || $0.contains("別口") }.joined(separator: " / ")
                }
                if !sync.freshWords(r).contains("二つ目:") { return "列に名前が付いていません: " + sync.freshWords(r) }
                return nil
            }
            await step("同期：二つ目を「同期しない」に戻すと、一つ目だけを運ぶ") {
                guard let p = store.places.first(where: { $0.name == "二つ目" }) else { return "二つ目が無い" }
                store.setSync(p.id, "none")
                guard let r = await sync.now("手") else { return "運びませんでした" }
                return r.places.keys.contains("二つ目") ? "二つ目も運んでいます" : nil
            }
            sync.auto = true
        }
        step("保存ディレクトリ：外すと一覧から消える（ファイルは残る）") {
            guard let p = store.places.first(where: { $0.name == "二つ目" }) else { return "二つ目が無い" }
            if !store.remove(place: p.id) { return "外せません" }
            if store.places.count != 1 { return "場所が \(store.places.count) つ" }
            if store.notes.contains(where: { $0.title == "別口" }) { return "別口が残っています" }
            return FileManager.default.fileExists(atPath: dir.appendingPathComponent("別口.md").path) ? nil : "ファイルが消えています"
        }
        try? FileManager.default.removeItem(at: dir)
    }

    private static func finish() {
        print("")
        for (name, why) in bad {
            print("✗ \(name)")
            print("   \(why)")
        }
        print("\(ran) とおり動かして、\(bad.isEmpty ? "落ちたものはありません" : "\(bad.count) 件おかしいです")")
        // 出力が届いてから終わる。
        fflush(stdout)
        exit(bad.isEmpty ? 0 : 1)
    }
}
#endif
