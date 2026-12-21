import SwiftUI
import PhotosUI

/// 同時に開いているノート（タブ）を管理する。
///
/// **本文はこのクラスが持ち、View には持たせない。** `TabView` はスワイプのたびにページを
/// 作成しては破棄するため、ページが持っていた値は一緒に消える。ページが持つ値には、
/// 入力したまま保存していない文字も含まれる。そのため、タブの状態はこのクラスが持ち、
/// エディタはその値を参照して表示する。
@MainActor
final class Desk: ObservableObject {
    /// 競合した箇所。こちらの行と相手の行を持つ（どちらかが空のこともある）。
    struct Spot: Equatable {
        var ours: [String]
        var theirs: [String]
    }
    /// 前書きのキーの競合。
    struct Field: Equatable {
        let key: String
        let ours: String
        let theirs: String
    }

    struct Tab: Identifiable, Equatable {
        let note: Note
        /// ノートの前書き（先頭の `---` のブロック）。
        ///
        /// **本文と分けてあるため、編集画面には表示されない。**
        /// タイトル・日付・タグは amber の管理情報のため、利用者が本文の
        /// 1行目にたどり着くためにスクロールする必要は無い。前書きは入力では
        /// 変更できず、シートからのみ変更でき、その変更は `whole` を通る。
        ///
        var head = ""
        /// ノートの本文。エディタが表示するのはこの値である。
        var text = ""
        /// 開いたとき、または最後に保存したときのディスク上の状態。
        var stamp = ""
        /// 保存した時点の本文。「変更した」と「開いただけ」を区別するために使う。
        var saved = ""
        /// 保存した時点の前書き（依頼 722）。**本文だけを比べると、前書きだけの
        /// 変更（「タグ設定」「通知設定」）が保存されないため。** 画面とベルのアイコンは
        /// 変わるため、利用者は保存されていないことに気づけない。
        var savedHead = ""
        var reading = true
        /// ロックの状態（依頼 629）。**core が返した値をそのまま持つ。** 前書きの `locked: true` か、
        /// 上の階層のフォルダの目印のファイル（`.amberlock`）で決まる。デスクトップ版と同じ判断を二度書かないため。
        var locked = false
        /// ロックの理由（`"note"` / `"folder"`）と、ロックしているフォルダの名前。
        var lockWhy = ""
        var lockDir = ""
        /// **今だけ編集する**をタップしたか。タブを閉じると値が消えるため、ロックされた状態に戻る。
        var freed = false
        var blocks: [Block] = []
        var loaded = false
        /// 一つ戻すための履歴と、やり直すための履歴。**デスクトップ版と同じ持ち方**（`gui/screen/note.js`
        /// の `backs` / `forwards` / `lastSaved`）。
        ///
        /// UIKit の取り消しでは不十分である。UIKit の取り消しは入力した文字の取り消しで、
        /// 見出しやチェックボックスのように**画面を作り直した箇所では履歴ごと消える**ため。
        /// また、「表示」画面（`WKWebView`）には反映されない。デスクトップ版が
        /// 独自の履歴にまとめたのと同じ理由で、ここもノートの内容を履歴として持つ。
        var backs: [String] = []
        var forwards: [String] = []
        /// 最後に履歴に追加した内容。空の場合は「まだ何も追加していない」。
        var lastSaved = ""
        /// 表示画面の文字を Markdown に戻せない状態かどうか（PAPER.ja.md 六章の戊）。
        /// 真の間は、入力した文字が画面にだけあり、画面やタブを切り替えると失われる。
        var stuck = false
        /// カーソルの位置（UTF-16 単位）。本文と一緒にこのクラスが持つ。カーソルの位置は、
        /// 画面ではなくノートに属する値であるため。スワイプでほかのタブへ移動して
        /// 戻っても、カーソルは移動前の位置にある。
        var pick = NSRange(location: 0, length: 0)
        /// **結合するときの基準となる内容**（分かれる前の内容）。開いた時点、または前回
        /// 保存に成功した時点の内容である。更新するのは**ファイルと確実に一致した時点**
        /// だけとする。履歴用のコピーを基準に使うと、自動保存が一度でも成功したあと
        /// 「こちらは何も更新していない」と判定され、相手の内容で全体が上書き
        /// されるため（依頼 355）。
        var base = ""
        /// 相手の側から来た行と、両方を残した行。**「確認した」をタップするまで残る。**
        var came: [Int] = []
        var both: [Int] = []
        var eyes = false
        /// 同じ行を両方の端末で修正した箇所（依頼 501・デスクトップ版の `incoming.spots` と同じ・
        /// 行の内容で保存する）と、前書きのキーの競合と、相手の名前。
        var spots: [Spot] = []
        var fields: [Field] = []
        var who = ""
        var clashing: Bool { !spots.isEmpty || !fields.isEmpty }

        /// 「表示」画面で、いま表示している（入力している）**ファイルの行**。
        /// **画面を切り替えても同じ位置を表示する**ために使う。切り替えたあとでは、
        /// 前の画面の caret もスクロールの位置も残っていないため。まだ分からない場合は -1。
        var at = -1

        var id: String { note.path }
        /// ファイルに書き出すときの内容。
        var whole: String { head + text }
        var dirty: Bool { loaded && (text != saved || head != savedHead) }

        /// 編集画面の caret が、**ファイルの何行目**にあるか（前書きを含む）。
        /// core の行番号はファイルの行で、この画面が持っているのは本文だけのため、前書きの行数を足す。
        var lineOfCaret: Int {
            let head2 = head.isEmpty ? 0 : head.components(separatedBy: "\n").count - 1
            let upto = (text as NSString).substring(to: min(pick.location, (text as NSString).length))
            return head2 + upto.components(separatedBy: "\n").count - 1
        }

        static func == (a: Tab, b: Tab) -> Bool { a.id == b.id && a.text == b.text && a.reading == b.reading }
    }

    @Published var tabs: [Tab] = []
    /// 目次から選択された行。画面がその行へスクロールしたら `nil` に戻す。
    ///
    /// **画面は2つある**（`WKWebView` の「表示」と `UITextView` の「コード」）
    /// ため、移動先を持つのは desk、移動を実行するのはそれぞれの画面とする。
    @Published var jumping: Int?
    /// どのタブを表示しているか。**添え字ではなく、パスで持つ。** タブを閉じると
    /// それ以降の添え字がすべてずれ、添え字で持った選択は通知せずに隣のノートを
    /// 指すようになるため。
    @Published var showing: String = ""
    /// 表示画面の文字を保存できなくなったことを、利用者に知らせるかどうか。
    @Published var stuckSaid = false
    /// 保存できない文字を捨てて切り替えてよいかを確認している間の、切り替えの処理。
    @Published var leaving: (() -> Void)?

    /// 画面・タブを切り替える。表示中のタブの文字が保存できない状態なら、切り替える前に確認する。
    ///
    /// 切り替えると画面を作り直すため、画面にだけある文字は失われる。通知せずに失わないためである。
    func leave(_ go: @escaping () -> Void) {
        if current?.stuck == true { leaving = go } else { go() }
    }

    /// タブの上限で閉じたタブの枚数を知らせる文。表示したら `nil` に戻す。
    @Published var trimmed: String?

    var current: Tab? { tabs.first { $0.id == showing } }

    /// ノートをタブで開く。**押したぶんだけ、タブが増える**（依頼 555）。
    ///
    /// 一覧からタップしただけのノートを次のノートで置き換える「仮のタブ」
    /// （依頼 522・VS Code の決まり）は使わない。**利用者が分かりにくいと判断して撤回した**ため。
    /// 開いたノートのタブは残る。
    ///
    /// **既に開いているノートの場合は、そのタブを表示する。** 同じノートのタブが2つ並ぶと、
    /// 片方に入力した文字がもう片方に表示されないため。
    /// `store` は使わないが、呼び出し側の形を変えないために引数を残している。
    func open(_ note: Note, _ store: NotesStore? = nil, writing: Bool = false) {
        if let at = tabs.firstIndex(where: { $0.id == note.path }) {
            if writing { tabs[at].reading = false }
        } else {
            // 新しいタブは、今のタブのすぐ右に置く（デスクトップ版と同じ）。開いた順とタブの並びが合うため。
            let t = Tab(note: note, reading: !writing)
            if let now = tabs.firstIndex(where: { $0.id == showing }) { tabs.insert(t, at: now + 1) } else { tabs.append(t) }
        }
        showing = note.path
        trim()
    }

    /// 最後に表示した順の番号（タブのパス → 番号）。タブの並び順は古さを表さないため、別に持つ。
    private var seen: [String: UInt64] = [:]
    private var tick: UInt64 = 0

    /// タブの数が上限を超えたら、古いものから閉じる（依頼 556・799）。
    ///
    /// 上限の値と閉じるタブの決め方は core の `tabtrim` が持つ。デスクトップ版と同じ規則で閉じるためである。
    /// 閉じた場合は、閉じた枚数を必ず表示する。押下していないのにタブが減ると、利用者には理由が分からないため。
    private func trim() {
        tick += 1
        seen[showing] = tick
        let list: [[String: Any]] = tabs.map { ["path": $0.id, "seen": seen[$0.id] ?? 0, "dirty": $0.dirty] }
        guard let r = try? Cian.call("tabtrim", ["tabs": list, "showing": showing]),
              let gone = r["close"] as? [String], !gone.isEmpty else { return } // 記録しない: core が答えない場合はタブを閉じないだけで、失われるものが無いため
        for path in gone { close(path) }
        let max = r["max"] as? Int ?? 0
        trimmed = "タブが \(max) 枚を超えたので、古いものを \(gone.count) 枚閉じました"
    }

    /// このノートより右のものを閉じる。
    func closeRight(of id: String) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        for t in tabs[(at + 1)...].reversed() { close(t.id) }
    }

    /// このノート以外をすべて閉じる。
    func closeOthers(_ id: String) {
        for t in tabs.reversed() where t.id != id { close(t.id) }
    }

    /// ノートの読み書きを扱う `NotesStore`（タブを閉じるときにファイル名を揃えるために使う・依頼 502）。`ContentView` が渡す。
    /// 渡されたら、ノートの移動・フォルダの名前の変更・削除を通知してもらう
    /// （依頼 730）。一覧の側の操作も、開いているタブに反映するため。
    weak var store: NotesStore? {
        didSet {
            store?.relink = { [weak self] from, to in
                guard let self, let store = self.store else { return }
                self.relink(from: from, to: to, store)
            }
            store?.dropped = { [weak self] path in self?.forget(path) }
        }
    }

    /// タブを1つ閉じ、次に表示するタブを決める。
    ///
    /// 次に表示するのは左隣のタブとする。利用者はそのタブから移動してきたことが多いため。
    /// 端のタブへ移動すると、利用者が現在の位置を見失う。
    func close(_ id: String) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        // 閉じるノートのファイル名を、タイトルに揃えてから閉じる（依頼 502）。
        if let store { settle(id, store) }
        // 名前の変更でタブの識別子が変わっているため、位置を取得し直す。
        guard let at = tabs.firstIndex(where: { $0.id == id }) ?? tabs.firstIndex(where: { $0.id == showing && showing != id }) else { return }
        tabs.remove(at: at)
        if showing == id {
            let next = min(max(0, at - 1), tabs.count - 1)
            showing = tabs.indices.contains(next) ? tabs[next].id : ""
        }
    }

    /// ノートを1回だけ読み込む。タブに戻ったときに内容を破棄しないため。
    /// 本文をこのクラスに置いている理由はそのためである。
    func load(_ id: String, _ store: NotesStore) throws {
        guard let at = tabs.firstIndex(where: { $0.id == id }), !tabs[at].loaded else { return }
        let (text, stamp) = try store.open(tabs[at].note)
        let (head, body) = (try? store.split(text)) ?? ("", text)
        tabs[at].head = head
        tabs[at].text = body
        tabs[at].saved = body
        tabs[at].savedHead = head
        // **開いた時点の内容を、履歴の最初の内容にしておく。** 空のままだと最初の
        // 保存が「履歴に追加せず記録するだけ」で終わり、開いてから最初の
        // 操作だけ元に戻せないため（デスクトップ版の `openNote` も同じ処理をする）。
        tabs[at].lastSaved = body
        tabs[at].backs = []
        tabs[at].forwards = []
        tabs[at].stamp = stamp
        tabs[at].loaded = true
        tabs[at].blocks = (try? store.blocks(of: text)) ?? []
        // ロックの状態（依頼 629）。**開いたときに一度だけ確認する。** 入力のたびに確認すると、
        // 1文字ごとに core を呼び出すことになるため。
        let lock = store.lock(of: tabs[at].note.path)
        tabs[at].locked = lock.locked
        tabs[at].lockWhy = lock.why
        tabs[at].lockDir = lock.dir
        // 結合するときの基準とする。この時点でファイルと一致している。
        tabs[at].base = head + body
        // 以前に受け取り、まだ確認していない変更を読み込む（「確認した」をタップするまで残る）。
        recallIncoming(tabs[at].id)
    }

    /// ロックする／ロックをやめる（依頼 629）。ロックをやめたときは、「今だけ編集する」の状態も解除する。
    func lock(_ id: String, on: Bool, _ store: NotesStore) throws {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        let got = try store.setLock(path: tabs[at].note.path, on: on)
        guard let now = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs[now].locked = got.locked
        tabs[now].lockWhy = got.why
        tabs[now].lockDir = got.dir
        tabs[now].freed = false
        // 前書きが変わったため、読み直す（`locked: true` の行が増える／減る）。
        if let (text, stamp) = try? store.open(tabs[now].note) {
            let (head, body) = (try? store.split(text)) ?? ("", text)
            tabs[now].head = head
            tabs[now].text = body
            tabs[now].saved = body
            tabs[now].savedHead = head
            tabs[now].stamp = stamp
            tabs[now].base = head + body
        }
        redraw(id, store)
    }

    /// ロックの状態を確認し直すだけで、**ノートは変更しない。** フォルダのロックを解除した
    /// あとに呼び出す。ここでノートを書き直すと、前書きに何も無いノートの
    /// 更新時刻が変わり、同期先には「相手が編集した」と見えるため。
    func relock(_ id: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        let got = store.lock(of: tabs[at].note.path)
        tabs[at].locked = got.locked
        tabs[at].lockWhy = got.why
        tabs[at].lockDir = got.dir
        tabs[at].freed = false
    }

    /// **今だけ編集する。** ロックの設定はそのまま残し、タブを閉じるとロックされた状態に戻る。
    func freeNow(_ id: String) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs[at].freed = true
    }

    /// ノート全体を前書きと本文に分け直す。シートが前書きの項目を変えたあとに呼び出す。
    func adopt(_ id: String, _ whole: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        let (head, body) = (try? store.split(whole)) ?? ("", whole)
        tabs[at].head = head
        tabs[at].text = body
    }

    /// ブロックは**ノート全体**から作る。チェックボックスの行番号はファイルの
    /// 中の行番号で、`set_check` が受け取るのもその行番号であるため。
    func redraw(_ id: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs[at].blocks = (try? store.blocks(of: tabs[at].whole)) ?? []
    }

    /// 保存して、何が起きたかを返す。`nil` は「することが無い」。
    ///
    /// 競合は throw せず、その文言を返す。競合は失敗ではなく、
    /// 別の端末が先に保存していたことを意味するため。呼び出し側はエラーを報告するのでは
    /// なく、利用者に確認する必要がある。
    @discardableResult
    func save(_ id: String, _ store: NotesStore, force: Bool = false) throws -> String? {
        guard let at = tabs.firstIndex(where: { $0.id == id }), tabs[at].loaded else { return nil }
        guard force || tabs[at].dirty else { return nil }
        // **ロックされたノートは保存しない**（依頼 629）。「今だけ編集する」をタップした
        // 場合だけ、`unlock` を付けて保存する。タップしていない場合は core が保存を断る。
        if tabs[at].locked && !tabs[at].freed { return nil }
        // 書き込む直前の内容を履歴に追加する。書き込んだあとに追加すると、戻る先が「今の内容」に
        // なるため（デスクトップ版の `save()` と同じ位置で同じ処理をしている）。
        keepStep(at)
        switch try store.save(tabs[at].note, text: tabs[at].whole, stamp: tabs[at].stamp,
                              force: force, unlock: tabs[at].freed) {
        case .ok(let fresh):
            guard let now = tabs.firstIndex(where: { $0.id == id }) else { return nil }
            tabs[now].stamp = fresh
            tabs[now].saved = tabs[now].text
            tabs[now].savedHead = tabs[now].head
            // 保存に成功し、ファイルと一致したため、結合の基準を更新する。
            tabs[now].base = tabs[now].whole
            redraw(id, store)
            store.freshen(tabs[now].note.path)
            return nil
        case .conflict:
            // **どちらの変更も捨てず、統合する。**
            //
            // 「やめる／それでも上書き」と確認する方式は使わない。どちらを
            // タップしても片方の更新が消えるため。グループで同じフォルダを更新することが前提の
            // アプリのため、両方の更新を結合する（デスクトップ版と同じ処理・依頼 354）。
            let got = try store.merge(tabs[at].note, was: tabs[at].base, ours: tabs[at].whole)
            guard case .ok(let fresh) = try store.save(
                tabs[at].note, text: got.text, stamp: tabs[at].stamp, force: true,
                unlock: tabs[at].freed
            ) else { return nil }
            guard let now = tabs.firstIndex(where: { $0.id == id }) else { return nil }
            let (head, body) = (try? store.split(got.text)) ?? (tabs[now].head, got.text)
            tabs[now].stamp = fresh
            tabs[now].head = head
            tabs[now].text = body
            tabs[now].saved = body
            tabs[now].savedHead = head
            tabs[now].base = got.text
            tabs[now].came = got.came
            tabs[now].both = got.both
            tabs[now].eyes = got.eyes
            tabs[now].spots = got.spots
            tabs[now].fields = got.fields
            tabs[now].who = "ほかの端末"
            keepIncoming(tabs[now])
            redraw(id, store)
            store.freshen(tabs[now].note.path)
            return nil
        }
    }

    /// 同期で結合した結果のマークを、開いているタブに付ける（依頼 500・501）。
    func incoming(_ path: String, _ got: NotesStore.Merged, who: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.note.path == path }) else { return }
        tabs[at].loaded = false
        try? load(path, store)
        guard let now = tabs.firstIndex(where: { $0.note.path == path }) else { return }
        tabs[now].came = got.came
        tabs[now].both = got.both
        tabs[now].eyes = got.eyes
        tabs[now].spots = got.spots
        tabs[now].fields = got.fields
        tabs[now].who = who
        keepIncoming(tabs[now])
    }

    // MARK: 競合した箇所を選択する（依頼 501・デスクトップ版の chooseSpot / chooseField と同じ処理）

    /// 改行を行に含めたまま、文字列を行に分ける（core の `records` と同じ分け方）。
    nonisolated static func rowsOf(_ text: String) -> [String] {
        var out: [String] = []
        var cur = ""
        for ch in text {
            cur.append(ch)
            if ch == "\n" { out.append(cur); cur = "" }
        }
        if !cur.isEmpty { out.append(cur) }
        return out
    }
    /// 競合した箇所を、今の本文の中で探す（末尾の改行は比較しない）。見つからない場合は -1。
    nonisolated static func spotAt(_ rows: [String], _ spot: Spot) -> Int {
        let want = spot.ours + spot.theirs
        if want.isEmpty { return -1 }
        let trim = { (s: String) -> String in s.hasSuffix("\n") ? String(s.dropLast()) : s }
        if rows.count < want.count { return -1 }
        for i in 0...(rows.count - want.count) {
            var ok = true
            for k in 0..<want.count where trim(rows[i + k]) != trim(want[k]) { ok = false; break }
            if ok { return i }
        }
        return -1
    }

    /// 内容全体を差し替えて保存する（前書きも含む）。
    private func putWhole(_ id: String, _ text: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        let (head, body) = (try? store.split(text)) ?? ("", text)
        tabs[at].head = head
        tabs[at].text = body
        _ = try? save(id, store, force: true)
    }

    /// 競合した箇所を1つ選択する。`which` は ours / theirs / both。
    func chooseSpot(_ id: String, _ n: Int, _ which: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == id }), tabs[at].spots.indices.contains(n) else { return }
        let spot = tabs[at].spots[n]
        let rows = Self.rowsOf(tabs[at].whole)
        let found = Self.spotAt(rows, spot)
        if found >= 0, which != "both" {
            let drop: Set<Int> = which == "ours"
                ? Set((0..<spot.theirs.count).map { found + spot.ours.count + $0 })
                : Set((0..<spot.ours.count).map { found + $0 })
            if !drop.isEmpty {
                let kept = rows.enumerated().filter { !drop.contains($0.offset) }.map { $0.element }
                let shift = { (k: Int) -> Int in drop.contains(k) ? -1 : k - drop.filter { $0 < k }.count }
                tabs[at].came = tabs[at].came.map(shift).filter { $0 >= 0 }
                tabs[at].both = tabs[at].both.map(shift).filter { $0 >= 0 }
                tabs[at].spots.remove(at: n)
                putWhole(id, kept.joined(), store)
            }
        } else {
            if found >= 0 {
                let from = found + spot.ours.count
                tabs[at].both = tabs[at].both.filter { $0 < from || $0 >= from + spot.theirs.count }
            }
            tabs[at].spots.remove(at: n)
        }
        settleIncoming(id)
    }

    /// 前書きのキーの値を選択する。タグで「両方」を選択した場合は和集合にする。
    func chooseField(_ id: String, _ n: Int, _ which: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == id }), tabs[at].fields.indices.contains(n) else { return }
        let f = tabs[at].fields[n]
        var value: String? = which == "theirs" ? f.theirs : f.ours
        if which == "both", f.key == "tags" {
            let list = { (v: String) -> [String] in
                v.replacingOccurrences(of: "[", with: "").replacingOccurrences(of: "]", with: "")
                    .split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            }
            var seen: [String] = []
            for t in list(f.ours) + list(f.theirs) where !seen.contains(t) { seen.append(t) }
            value = "[" + seen.joined(separator: ", ") + "]"
        }
        if value?.isEmpty == true { value = nil }
        if let text = try? store.field(tabs[at].whole, f.key, value) { putWhole(id, text, store) }
        guard let now = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs[now].fields.remove(at: n)
        settleIncoming(id)
    }

    /// すべての競合を、こちら（または相手）の内容で解決する。
    func chooseAll(_ id: String, _ which: String, _ store: NotesStore) {
        while let at = tabs.firstIndex(where: { $0.id == id }), !tabs[at].spots.isEmpty { chooseSpot(id, 0, which, store) }
        while let at = tabs.firstIndex(where: { $0.id == id }), !tabs[at].fields.isEmpty { chooseField(id, 0, which, store) }
    }

    private func settleIncoming(_ id: String) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        if tabs[at].spots.isEmpty && tabs[at].fields.isEmpty {
            tabs[at].eyes = false
            if tabs[at].came.isEmpty { tabs[at].who = "" }
        }
        keepIncoming(tabs[at])
    }

    // MARK: ファイル名はタイトルに合わせる（依頼 502・デスクトップ版の settleName と同じ処理）

    /// 開いているノートを、別のフォルダへ移動する。**保存していない編集は先に保存する。** 移動した
    /// あとはタブを新しい場所で読み直すため、保存していない分が消える。
    func move(_ id: String, to book: String?, _ store: NotesStore) throws {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        _ = try save(id, store)
        try store.move(tabs[at].note, to: book)
    }

    /// **削除されたノートのタブを、何も書き込まずに閉じる**（依頼 730）。`close` は閉じる前に
    /// ファイル名をタイトルに揃える（`settle`）が、削除されたファイルにはその処理をしないため。
    func forget(_ id: String) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs.remove(at: at)
        if showing == id {
            let next = min(max(0, at - 1), tabs.count - 1)
            showing = tabs.indices.contains(next) ? tabs[next].id : ""
        }
    }

    /// **パスが変わったノートのタブを、新しいパスに付け替える**（依頼 730）。
    /// `from` がフォルダの場合は、その中のすべてのタブを付け替える（フォルダの名前の変更）。
    func relink(from: String, to: String, _ store: NotesStore) {
        for t in tabs {
            let p = t.note.path
            if p == from {
                moved(from: p, to: to, store)
            } else if p.hasPrefix(from + "/") {
                moved(from: p, to: to + p.dropFirst(from.count), store)
            }
        }
    }

    /// タブを閉じるときに、そのノートのファイル名をタイトルに揃える（保存していない編集がある場合は変更しない）。
    func settle(_ id: String, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == id }), tabs[at].loaded, !tabs[at].dirty else { return }
        guard let to = store.settle(tabs[at].note.path) else { return }
        moved(from: tabs[at].note.path, to: to, store)
        store.reload()
    }

    /// 同期で受け取った変更の記録。**この端末の UserDefaults に保存する。** 「自分が
    /// 確認したか」は利用者ごと・端末ごとの情報で、フォルダに置くとグループの
    /// 誰かが確認した時点で全員の記録が消えるため。ノートにも書かない。
    private static let seenKey = "amber.incoming"

    private func keepIncoming(_ tab: Tab) {
        var all = UserDefaults.standard.dictionary(forKey: Self.seenKey) ?? [:]
        if tab.came.isEmpty && !tab.clashing {
            all.removeValue(forKey: tab.id)
        } else {
            all[tab.id] = ["came": tab.came, "both": tab.both, "eyes": tab.eyes, "who": tab.who,
                           "spots": tab.spots.map { ["ours": $0.ours, "theirs": $0.theirs] },
                           "fields": tab.fields.map { ["key": $0.key, "ours": $0.ours, "theirs": $0.theirs] }]
        }
        UserDefaults.standard.set(all, forKey: Self.seenKey)
    }

    /// ノートを開いたときに、以前に受け取った変更の記録を読み込む（「確認した」をタップするまで残る）。
    func recallIncoming(_ id: String) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        let all = UserDefaults.standard.dictionary(forKey: Self.seenKey) ?? [:]
        guard let one = all[id] as? [String: Any] else { return }
        tabs[at].came = (one["came"] as? [Int]) ?? []
        tabs[at].both = (one["both"] as? [Int]) ?? []
        tabs[at].eyes = (one["eyes"] as? Bool) ?? false
        tabs[at].who = (one["who"] as? String) ?? ""
        tabs[at].spots = ((one["spots"] as? [[String: Any]]) ?? []).map {
            Spot(ours: $0["ours"] as? [String] ?? [], theirs: $0["theirs"] as? [String] ?? [])
        }
        tabs[at].fields = ((one["fields"] as? [[String: Any]]) ?? []).map {
            Field(key: $0["key"] as? String ?? "", ours: $0["ours"] as? String ?? "", theirs: $0["theirs"] as? String ?? "")
        }
    }

    /// 「確認した」がタップされたときに、変更のマークを消す。
    func seenIncoming(_ id: String) {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs[at].came = []
        tabs[at].both = []
        tabs[at].eyes = false
        tabs[at].spots = []
        tabs[at].fields = []
        tabs[at].who = ""
        keepIncoming(tabs[at])
    }

    /// 履歴に保存できる件数の上限。デスクトップ版と同じ（`BACKS`）。
    private static let backs = 120

    /// 今の内容を履歴に追加する。**元に戻している最中は追加しない。** 追加すると、戻った先の内容が
    /// また戻る先になり、やり直しができなくなるため。
    private var stepping = false

    private func keepStep(_ at: Int) {
        guard !stepping else { return }
        let now = tabs[at].text
        guard now != tabs[at].lastSaved else { return }
        if !tabs[at].lastSaved.isEmpty {
            tabs[at].backs.append(tabs[at].lastSaved)
            if tabs[at].backs.count > Self.backs { tabs[at].backs.removeFirst() }
            // 新しく入力したら、やり直しの履歴は消す。分かれた先の履歴を残すと、
            // 「やり直す」がどの内容を指すのか分からなくなるため。
            tabs[at].forwards = []
        }
        tabs[at].lastSaved = now
    }

    var canStepBack: Bool { current.map { !$0.backs.isEmpty } ?? false }
    var canStepForward: Bool { current.map { !$0.forwards.isEmpty } ?? false }

    /// 1つ元に戻す／やり直す。**「表示」でも「コード」でも同じ処理を使う。**
    func stepBack(forward: Bool, _ store: NotesStore) {
        guard let at = tabs.firstIndex(where: { $0.id == showing }) else { return }
        let has = forward ? !tabs[at].forwards.isEmpty : !tabs[at].backs.isEmpty
        guard has else { return }
        if forward {
            tabs[at].backs.append(tabs[at].lastSaved)
            tabs[at].text = tabs[at].forwards.removeLast()
        } else {
            tabs[at].forwards.append(tabs[at].lastSaved)
            tabs[at].text = tabs[at].backs.removeLast()
        }
        tabs[at].lastSaved = tabs[at].text
        stepping = true
        try? save(showing, store, force: true)
        stepping = false
        redraw(showing, store)
    }

    func binding(_ id: String) -> Binding<Tab>? {
        guard let at = tabs.firstIndex(where: { $0.id == id }) else { return nil }
        return Binding(
            get: { [weak self] in self?.tabs.indices.contains(at) == true ? self!.tabs[at] : Tab(note: Note(["path": id])!) },
            set: { [weak self] new in
                guard let self, let now = self.tabs.firstIndex(where: { $0.id == id }) else { return }
                self.tabs[now] = new
            }
        )
    }
}

/// **iPhone に置かないと決めたもの**（利用者と確認済み）。
///
/// デスクトップ版の機能のうち、iPhone 版に置かないものを次に記録する。
/// 「まだ作っていない」と「作らないことにした」は画面の上では区別できないため、
/// どちらなのかをここに書いておく。
///
/// * **並べて表示**（デスクトップ版の ⌘P）。393pt の幅で「表示」と「コード」を左右に
///   並べると、どちらも読めないため。iPhone 版は切り替えのままとする。**iPad 版を
///   作るときは必要になる**（利用者の判断）。
/// * **ノートだけを大きく表示する機能**（F12 と、上部のバーの ⤢）。iPhone はもともと全画面のため。
/// * **前に見たノート／次に見たノート**。デスクトップ版からも削除した（利用者の判断）。
///   移動は上のタブと「‹ 一覧」で足りるため。
/// * **文字数・行数**。デスクトップ版は上部のバーの右端に表示しているが、iPhone 版のナビゲーションバーは
///   4つのボタンですでに一杯のため（6つ並べると、iOS が通知せずに2つを非表示にする）。
/// * **ショートカット一覧・vim・行番号・コマンド一覧**。iPhone には物理キーボードが無いため。
///   操作は ⋯ と設定に名前で並んでいる（利用者の判断）。
/// * **チームの予定表（CSV）**。合言葉が必要な非公開の機能で、デスクトップ版だけに置く
///   （利用者の判断）。CSV は SharePoint の保存ディレクトリに置く予定である。
/// * **全部まとめて見る**。一覧の先頭の「すべてのノート」と同じ機能のため、
///   並び順のメニューから削除した（利用者の判断）。
///   「フォルダごと（ツリー）」はデスクトップ版の左の列にあたるもので、iPhone 版だけに残す。
///
/// 開いているノートと、その上のタブの行。
struct DeskView: View {
    @ObservedObject var desk: Desk
    let store: NotesStore
    @StateObject private var pen = Pen()
    @Environment(\.scenePhase) private var phase
    @State private var trouble: String?
    @State private var tagging = false
    @State private var ringing = false
    @State private var picking = false
    @State private var picked: PhotosPickerItem?
    @State private var busy = false
    @State private var tags: [String] = []
    @State private var writing = false
    @State private var saving: Task<Void, Never>?
    @State private var leaving = false
    @State private var tabling = false
    /// ⋯ から開くシート。**一覧まで戻らずに、開いているノートに対して操作する。**
    @State private var shelving: Note?
    /// このノート1つの zip（共有シートに渡す）。
    @State private var zipping: URL?
    @State private var pasting: String?
    @State private var dropping: Note?
    @State private var touring = false
    @State private var kept: String?
    /// 自動保存。既定はオン。オフは「いつ保存するかを自分で決めたい」利用者のための設定で、
    /// その場合は保存のボタンが必要になる。ほかに保存する手段が無いため。
    ///
    @AppStorage("cian.autosave") private var autosave = true

    /// 自動で保存するか。**ほかのアプリから渡されたファイルは、自動では保存しない**（依頼 659・
    /// デスクトップ版と同じ）。参照中に誤って触ると、利用者が気づかないうちに
    /// 元のファイルが変わるため。ナビゲーションバーに「保存」を表示し、タップしたときだけ保存する。
    private var autoWrite: Bool { autosave && !onGuest }

    private var here: Desk.Tab? { desk.current }

    /// ほかのアプリから渡されたファイル（依頼 659）。
    @ObservedObject private var guest = Guest.shared
    /// 取り込むかを確認している間。
    @State private var adopting = false

    /// いま表示しているのが、ほかのアプリから渡されたファイルか。
    private var onGuest: Bool { guest.on && desk.showing == guest.note?.path }

    /// **外部のファイルを編集していることを、行で表示する**（依頼 658・659）。
    ///
    /// **ボタンは置かない**（利用者の指定。元のファイルの更新を主な操作とする）。
    /// 何もしなければ元のファイルがそのまま更新される。取り込みは
    /// 小さい文字のリンクで、タップすると一度確認する。
    private var guestBand: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text("元のファイルを直しています")
                    .font(.caption.weight(.semibold)).foregroundStyle(Color("AccentColor"))
                // **末尾を省略しない。** パスはファイル名のある末尾のほうが重要なため、中央を省略する。
                Text(guest.note?.path ?? "")
                    .font(.caption2).foregroundStyle(.secondary)
                    .lineLimit(1).truncationMode(.middle)
            }
            Spacer(minLength: 0)
            Button("ambər に取り込む") { adopting = true }
                .font(.caption2).foregroundStyle(.secondary)
        }
        .padding(.horizontal, 14).padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color("AccentColor").opacity(0.12))
    }

    private var pages: some View {
        VStack(spacing: 0) {
            if onGuest { guestBand }
            if desk.tabs.count > 1 { strip }
            // 開いているノートの間をスワイプで移動する。ページのドットは `.never` で非表示にする。
            // 上のタブの行が「いくつあって、いまどれか」を既に表示しており、
            // 同じ情報を2か所に表示する必要は無いため。
            TabView(selection: $desk.showing) {
                ForEach(desk.tabs) { tab in
                    if let bound = desk.binding(tab.id) {
                        NoteView(tab: bound, desk: desk, store: store, pen: pen, writing: $writing,
                                 table: { tabling = true }, photo: { picking = true })
                            .tag(tab.id)
                    }
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
        }
    }

    var body: some View {
        wired
            .sheet(isPresented: $tabling) {
                Tabling { body in
                    guard let id = here?.id,
                          let at = desk.tabs.firstIndex(where: { $0.id == id }) else { return }
                    var text = desk.tabs[at].text
                    var pick = desk.tabs[at].pick
                    // 表は、カーソルのあるブロックの後ろに入れる（依頼 772・デスクトップ版と同じ）。
                    // どのブロックの後ろかは core が決める（`Marks.afterBlock`）。
                    let rows = body.hasSuffix("\n") ? String(body.dropLast()) : body
                    do {
                        pen.apply(try Marks.afterBlock(text, pick, rows, caret: 2), to: &text, pick: &pick)
                    } catch {
                        trouble = error.localizedDescription
                        return
                    }
                    desk.tabs[at].text = text
                    desk.tabs[at].pick = pick
                }
            }
            .sheet(item: $shelving) { note in Shelving(store: store, note: note) }
            .sheet(item: $zipping) { at in ActivityView(item: at) }
            .sheet(item: Binding(get: { pasting.map { Past.Which(at: $0, book: false) } },
                                 set: { if $0 == nil { pasting = nil } })) { w in
                Past(store: store, at: w.at, isBook: w.book)
            }
            // **「元のファイルは消えます」を、タップする前にはっきり表示する**（依頼 658・
            // 利用者が「元のファイルを削除する」方式を選択）。利用者が知らずにタップしないようにするため。
            .alert("ambər に取り込みますか", isPresented: $adopting) {
                Button("やめる", role: .cancel) {}
                Button("取り込む") {
                    guard let dir = store.rootURL?.path else { return }
                    guest.adopt(into: dir)
                }
            } message: {
                Text("元のファイルは消えます。"
                    + ((guest.note?.path ?? "").lowercased().hasSuffix(".txt")
                        ? "一覧に出るように、名前を .md にします。" : ""))
            }
            .sheet(isPresented: $touring) {
                Touring(heads: (here?.blocks ?? []).filter { $0.kind == "heading" }) { line in
                    desk.jumping = line
                }
            }
            // 確認の文は、一覧の長押しの「削除」と同じものを使う（`ContentView.dropTitle`）。
            .alert(dropping.map { ContentView.dropTitle($0) } ?? "", isPresented: Binding(
                get: { dropping != nil }, set: { if !$0 { dropping = nil } }
            )) {
                Button("やめる", role: .cancel) {}
                Button("削除", role: .destructive) { if let n = dropping { remove(n) } }
            } message: {
                Text(ContentView.dropWords)
            }
            .alert("残しました", isPresented: Binding(
                get: { kept != nil }, set: { if !$0 { kept = nil } }
            )) { Button("閉じる") {} } message: { Text(kept ?? "") }
            .sheet(isPresented: $tagging, onDismiss: applyTags) {
                Tagging(tags: $tags, known: store.allTags)
            }
            .sheet(isPresented: $ringing) {
                if let note = here?.note, let whole = here?.whole {
                    // このシートはノート*全体*を読み書きする。通知の設定は
                    // front matter にあり、エディタは front matter を持っていないため。
                    //
                    Ringing(
                        note: note,
                        text: Binding(
                            get: { whole },
                            set: { desk.adopt(note.path, $0, store) }
                        ),
                        store: store
                    )
                }
            }
            .alert(
                "できません",
                isPresented: Binding(get: { trouble != nil }, set: { if !$0 { trouble = nil } })
            ) { Button("閉じる") {} } message: { Text(trouble ?? "") }
            .alert("保存できません", isPresented: $desk.stuckSaid) {
                Button("閉じる") {}
            } message: {
                Text("入力した文字は画面にだけ表示されています。文字を選択してコピーしてから、「コード」画面で直してください。")
            }
            .alert("切り替えると、入力した文字が失われます。文字をコピーしましたか。",
                   isPresented: Binding(get: { desk.leaving != nil }, set: { if !$0 { desk.leaving = nil } })) {
                Button("切り替える", role: .destructive) { desk.leaving?(); desk.leaving = nil }
                Button("やめる", role: .cancel) {}
            }
            .alert(
                "タブを閉じました",
                isPresented: Binding(get: { desk.trimmed != nil }, set: { if !$0 { desk.trimmed = nil } })
            ) { Button("閉じる") {} } message: { Text(desk.trimmed ?? "") }
            .alert("保存していません", isPresented: $leaving) {
                Button("保存する") { now() }
                Button("そのままにする", role: .cancel) {}
            } message: {
                Text("自動保存を切っているので、書いたものはまだファイルになっていません。")
            }
    }

    /// ナビゲーションバーのボタンと、ノートを自動保存する処理。
    ///
    /// `body` から分けてある理由は、modifier を長くつなぐと Swift の型検査が
    /// 終わらなくなるためである。
    private var wired: some View {
        pages
            .navigationTitle(here?.note.shown ?? "")
            .navigationBarTitleDisplayMode(.inline)
            // **ナビゲーションバーのボタンはこの画面が持ち、ページには持たせない。**
            // `TabView` は隣のページを残したまま、変化に応じてページを
            // 作り直す。ページが組み立てたボタンも一緒に作り直され、
            // SwiftUI では「⋯」が一瞬表示されて消えるように見えるため。
            // ここに置けばボタンの組は1つで、ページが変わっても
            // 作り直されない。
            .toolbar { chrome }
            .photosPicker(isPresented: $picking, selection: $picked, matching: .images)
            .onChange(of: picked) { _, item in if let item { take(item) } }
            .onChange(of: desk.showing) { _, _ in load() }
            .task { load() }
            // 入力に合わせて自動保存する。保存の回数は間引いてある。1回のキー入力ごとに保存すると、
            // 一文で 40 回ファイルを書き直すことになり、同期フォルダでは相手の端末に
            // 40 回の変更が伝わるため。
            // 前書きだけの変更（タグ・通知）も保存のきっかけにする（依頼 722）。本文だけを
            // 監視すると、「タグ設定」で付けたタグが自動保存されないため。
            .onChange(of: here?.whole ?? "") { _, _ in if autoWrite { later() } }
            // アプリから離れる時点でも保存する。iOS は通知せずにアプリを停止できるため、
            // タイマーだけの保存では最後に入力した文字が失われる。
            //
            // 自動保存がオフの場合は、画面を閉じる時点で保存を*提案する*（「保存していません」の確認）。
            // オンの場合は、この時点で保存する。
            .onChange(of: phase) { _, going in if going != .active, autoWrite { now() } }
            .onDisappear {
                saving?.cancel()
                if autoWrite { now() } else if here?.dirty == true { leaving = true }
            }
    }

    @ToolbarContentBuilder
    private var chrome: some ToolbarContent {
        if !autoWrite {
            ToolbarItem(id: "save", placement: .topBarTrailing) {
                Button("保存") { now() }.disabled(here?.dirty != true)
            }
        }
        ToolbarItem(id: "state", placement: .topBarTrailing) {
            // 保存の状態を表示する（ボタンではない）。保存されたかどうかを表示しないと、
            // 利用者が安心してノートを閉じられないため。
            Group {
                if here?.dirty == true {
                    Label(autoWrite ? "保存中" : "未保存", systemImage: "circle.fill")
                        .font(.caption2)
                        .foregroundStyle(.orange)
                } else {
                    Label("保存済み", systemImage: "checkmark")
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .labelStyle(.iconOnly)
            .accessibilityLabel(here?.dirty == true ? "保存中" : "保存済み")
        }
        // **「一つ戻す」と「やり直す」のボタンは、ナビゲーションバーではなく書式のボタンの列に置く。**
        //
        // デスクトップ版は歯車の左に置いている（依頼 265）。iPhone で同じ場所に置くと、
        // タイトルの隣に6つのボタンが入らず、iOS が**通知せずに2つ**（「表示／コード」とベル）を
        // 非表示にするため。非表示になったことはどこにも表示されず、利用者には
        // 「無くなった」としか見えない。
        //
        // 書式のボタンの列（画面の下）に置く理由は幅だけではない。**iPhone では親指が画面の下にある**ため、
        // 入力しながらタップするボタンは、入力している手の側にあるほうがよい。書式のボタンの列は
        // 「表示」にも「コード」にも表示されるため、どちらの画面でも同じ場所からタップできる。
        ToolbarItem(id: "read", placement: .topBarTrailing) {
            Button {
                guard let id = here?.id else { return }
                // 表示画面の文字を保存できない状態なら、切り替える前に確認する（PAPER.ja.md 六章の戊）。
                desk.leave {
                    if here?.reading == false { desk.redraw(id, store) }
                    guard let n = desk.tabs.firstIndex(where: { $0.id == id }) else { return }
                    // **切り替える前に、現在の位置を保存する。** 切り替えたあとでは、
                    // 前の画面の caret もスクロールの位置も残っていないため。切り替えるたびに
                    // 先頭へ移動すると、利用者はそのつど位置を探し直すことになる（デスクトップ版と同じ
                    // 処理・依頼 346）。移動先を持つのは desk、移動を実行するのは画面とする。
                    let line = desk.tabs[n].reading
                        ? desk.tabs[n].at
                        : desk.tabs[n].lineOfCaret
                    desk.tabs[n].reading.toggle()
                    if line >= 0 { desk.jumping = line }
                }
            } label: {
                // **アイコンで、タップすると何に切り替わるかを表す。**
                //
                // `eye` / `eye.slash` は使わない。「隠す／表示する」と読めるため。
                // ここで切り替わるのは**整形した表示と記号そのもの**で、
                // 隠す操作ではない（利用者の指摘）。
                //
                // **文字にしない。** 将来、端末の言語に合わせて配布するときに、
                // 翻訳の不要な箇所を増やしておくため。`</>` はどの言語でも
                // コードを表す。タップすると切り替わる先を表示する（いま「表示」なら `</>`）。
                // 「表示」側は `doc.richtext` を使わない。iPhone では**「あ」の
                // 入ったアイコン**に見え、文字の入ったアイコンではアイコンで表す意味が薄れるため。
                // 行の並んだ `text.alignleft` を使う。`</>` と並べたときに
                // 「整形した文書 / 記号そのもの」と読める。
                Image(systemName: here?.reading == true
                      ? "chevron.left.forwardslash.chevron.right"
                      : "text.alignleft")
            }
            .accessibilityLabel(here?.reading == true ? "コード" : "表示")
        }
        // ベルのアイコンはメニューではなくナビゲーションバーに置く。通知が設定されているかどうかは、
        // 何も開かずに*表示*されている必要がある状態のため。
        // メニューの奥に隠れた状態は、利用者に気づかれない。
        //
        ToolbarItem(id: "bell", placement: .topBarTrailing) {
            Button { ringing = true } label: {
                Image(systemName: reminded ? "bell.fill" : "bell")
                    .foregroundStyle(reminded ? AnyShapeStyle(.orange) : AnyShapeStyle(.tint))
            }
            .accessibilityLabel(reminded ? "通知あり" : "通知")
        }
        // **⋯ のメニューの項目は、デスクトップ版の「ノート ▾」と同じにする。**
        //
        // ブックマーク・フォルダへの移動・履歴・削除は、開いているノートに対する操作のため、
        // **一覧まで戻って長押し**しなくても、開いている画面から実行できるようにする。
        // 2つの amber で同じ順に並べる。
        ToolbarItem(id: "more", placement: .topBarTrailing) {
            Menu {
                Button { shelving = here?.note } label: {
                    Label(here?.note.star == nil ? "ブックマークに登録する" : "ブックマークグループを変える",
                          systemImage: "star")
                }
                Button { tags = here?.note.tags ?? []; tagging = true } label: {
                    Label("タグ設定", systemImage: "tag")
                }
                // **受け取った共有フォルダのノートには表示しない**（RQ-F-SYN-23）。移動すると相手から見えなくなるため。
                if here?.note.received != true {
                    Menu {
                        Button("（トップページ）") { moveHere(nil) }
                        ForEach(store.allBooks, id: \.self) { b in
                            Button(b) { moveHere(b) }
                        }
                    } label: {
                        Label("フォルダへ移動", systemImage: "folder")
                    }
                }
                if let note = here?.note {
                    // デスクトップ版と同じ3つの形式（依頼 516）。Markdown はそのまま、HTML は1ファイルで完結し、PDF は印刷用の形式。
                    Menu {
                        ShareLink(item: URL(fileURLWithPath: note.path)) {
                            Label("Markdown", systemImage: "doc.plaintext")
                        }
                        Button { export("html") } label: { Label("HTML", systemImage: "doc.richtext") }
                        Button { export("pdf") } label: { Label("PDF", systemImage: "doc") }
                    } label: {
                        Label("エクスポート", systemImage: "square.and.arrow.up")
                    }
                    // デスクトップ版のバックアップの「このノート1つ」と同じ機能（画像も一緒に zip にする）。
                    Button {
                        do { zipping = try store.backup(scope: "note", what: note.path) }
                        catch { trouble = error.localizedDescription }
                    } label: {
                        Label("このノートをバックアップ", systemImage: "archivebox")
                    }
                }
                Divider()
                Button { touring = true } label: {
                    Label("目次", systemImage: "list.bullet.indent")
                }
                Button { pasting = here?.note.path } label: {
                    Label("過去バージョン", systemImage: "clock.arrow.circlepath")
                }
                // **今の内容を、一世代として残す。** 自動保存では世代の区切りが
                // キー入力の間隔で決まるため、「ここは残しておきたい」と利用者が
                // 指定できる手段を置く（デスクトップ版の ⌘S と同じ機能）。
                Button { keepNow() } label: {
                    Label("いまのバージョンを保護", systemImage: "square.and.arrow.down")
                }
                Divider()
                // ロック（依頼 629）。**開いているノートに対する操作**のため、
                // 設定ではなくこのメニューに置く（デスクトップ版の「ノート ▾」と同じ場所）。
                if let tab = here {
                    if tab.locked {
                        Button { setLock(false) } label: {
                            Label(tab.lockWhy == "folder" ? "フォルダのロックをやめる" : "ロックをやめる",
                                  systemImage: "lock.open")
                        }
                    } else {
                        Button { setLock(true) } label: {
                            Label("このノートをロックする", systemImage: "lock")
                        }
                    }
                }
                Divider()
                Button(role: .destructive) { dropping = here?.note } label: {
                    Label("削除", systemImage: "trash")
                }
            } label: {
                Image(systemName: "ellipsis.circle")
            }
            .accessibilityLabel("その他")
        }
    }

    private var reminded: Bool {
        guard let text = here?.whole else { return false }
        return (try? store.reminder(of: text)).map { !$0.once.isEmpty || $0.repeats } ?? false
    }

    /// 読める形式で書き出す（HTML／PDF）。書き出したファイルは共有シートに渡す。
    private func export(_ how: String) {
        guard let note = here?.note, let whole = here?.whole else { return }
        do {
            zipping = how == "pdf" ? try Exporting.pdf(note, text: whole) : try Exporting.html(note, text: whole)
        } catch { trouble = error.localizedDescription }
    }

    /// 開いているノートを、別のフォルダへ移動する。
    private func moveHere(_ book: String?) {
        guard let id = here?.id else { return }
        do { try desk.move(id, to: book, store) } catch { trouble = error.localizedDescription }
    }

    /// ロックする／ロックをやめる（依頼 629）。**フォルダのロックは、目印のファイルがあるフォルダごと解除する。**
    private func setLock(_ on: Bool) {
        guard let tab = here else { return }
        do {
            // フォルダのロックは、目印のファイルがあるフォルダで解除する。ノートの前書きを
            // 変更しても、上の階層のフォルダのロックは解除されないため。
            let what = (!on && tab.lockWhy == "folder" && !tab.lockDir.isEmpty)
                ? tab.lockDir : tab.note.path
            if what == tab.note.path {
                try desk.lock(tab.id, on: on, store)
            } else {
                try store.setLock(path: what, on: on)
                desk.relock(tab.id, store)
            }
            store.reload()
        } catch {
            trouble = error.localizedDescription
        }
    }

    /// **今の内容を、一世代として残す。** 自動保存では世代の区切りがキー入力の間隔で
    /// 決まるため、「ここは残しておきたい」と利用者が指定できる手段を置く（デスクトップ版の ⌘S）。
    private func keepNow() {
        guard let id = here?.id, let whole = here?.whole else { return }
        do {
            try desk.save(id, store)
            kept = try store.keepNow(path: id, text: whole)
        } catch { trouble = error.localizedDescription }
    }

    private func remove(_ note: Note) {
        do {
            try store.remove(note)
            desk.close(note.path)
        } catch { trouble = error.localizedDescription }
    }

    private func load() {
        guard !desk.showing.isEmpty else { return }
        do { try desk.load(desk.showing, store) } catch { trouble = error.localizedDescription }
    }

    /// 少しあとで保存する。その前に次の入力があった場合は、待ち時間をやり直す。
    private func later() {
        saving?.cancel()
        let id = desk.showing
        saving = Task {
            try? await Task.sleep(for: .milliseconds(900))
            if Task.isCancelled { return }
            write(id)
        }
    }

    /// いますぐ保存する。
    private func now(force: Bool = false) {
        saving?.cancel()
        write(desk.showing, force: force)
    }

    private func write(_ id: String, force: Bool = false) {
        guard !id.isEmpty else { return }
        do {
            try desk.save(id, store, force: force)
        } catch { trouble = error.localizedDescription }
    }

    private func applyTags() {
        guard let id = here?.id, let note = here?.note, tags != note.tags,
              let whole = here?.whole else { return }
        do {
            desk.adopt(id, try store.tagged(whole, tags), store)
            desk.redraw(id, store)
        } catch { trouble = error.localizedDescription }
    }

    /// 画像を先にディスクへ保存し、そのあとで本文にリンクを挿入する。逆の順にすると、
    /// 保存に失敗した場合に、存在しないファイルへのリンクを書くことになるため。
    private func take(_ item: PhotosPickerItem) {
        guard let id = here?.id, let note = here?.note else { return }
        busy = true
        Task {
            defer { busy = false; picked = nil }
            do {
                guard let data = try await item.loadTransferable(type: Data.self) else {
                    trouble = "その写真を読めませんでした"
                    return
                }
                let link = try store.attach(data, ext: Self.kind(of: data), to: note)
                guard let at = desk.tabs.firstIndex(where: { $0.id == id }) else { return }
                // 末尾ではなく、カーソルの位置に挿入する。画像は、挿入の操作をした
                // ときに書いていた段落に属するため。
                var text = desk.tabs[at].text
                var pick = desk.tabs[at].pick
                pen.apply(Marks.block(text, pick, "![](\(link))\n"), to: &text, pick: &pick)
                desk.tabs[at].text = text
                desk.tabs[at].pick = pick
            } catch {
                trouble = error.localizedDescription
            }
        }
    }

    /// 先頭のバイト列から画像の形式を判定する。スクリーンショットは PNG、写真は
    /// たいてい HEIC で、拡張子を取り違えると、どのアプリでも開けないファイルが
    /// 残るため。
    private static func kind(of data: Data) -> String {
        let b = [UInt8](data.prefix(12))
        if b.count >= 8, b[0] == 0x89, b[1] == 0x50 { return "png" }
        if b.count >= 3, b[0] == 0xFF, b[1] == 0xD8 { return "jpg" }
        if b.count >= 12, b[4] == 0x66, b[5] == 0x74, b[6] == 0x79, b[7] == 0x70 { return "heic" }
        if b.count >= 4, b[0] == 0x47, b[1] == 0x49, b[2] == 0x46 { return "gif" }
        return "png"
    }

    private var strip: some View {
        ScrollViewReader { to in
            HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(desk.tabs) { tab in
                        chip(tab)
                            .id(tab.id)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
            }
            tabList
            }
            .background(.bar)
            // タブの行の外にあるタブへスワイプしたら、タブの行も一緒にスクロールする。
            // スクロールしないと、タブの行と本文で「いまどのノートか」が食い違うため。
            .onChange(of: desk.showing) { _, now in
                withAnimation { to.scrollTo(now, anchor: .center) }
            }
            // **一覧から開いて戻ってきたときも、いま表示しているタブを見える位置へスクロールする**
            // （依頼 625）。タブの行は画面を開き直すたびに作り直され、そのとき
            // `showing` は変わっていないため、上の `onChange` が呼ばれない。そのため、
            // 開いたばかりのノートのタブが右端の外に隠れることがある。
            .onAppear { to.scrollTo(desk.showing, anchor: .center) }
            .onChange(of: desk.tabs.count) { _, _ in
                withAnimation { to.scrollTo(desk.showing, anchor: .center) }
            }
        }
    }

    /// 開いているノートの一覧（依頼 627）。
    ///
    /// タブの行は横にスクロールできるが、何十個も開くと探しにくい。そのため、**タブの行の右端に、名前で
    /// 選択できる一覧を置く。** デスクトップ版の「N 件 ▾」と同じ役割で、いま表示しているノートにチェックマークを付ける。
    private var tabList: some View {
        Menu {
            Section("開いているノート（\(desk.tabs.count) 件）") {
                ForEach(desk.tabs) { tab in
                    Button {
                        desk.leave { desk.showing = tab.id }
                    } label: {
                        if tab.id == desk.showing {
                            Label(tab.note.shown, systemImage: "checkmark")
                        } else {
                            Text(tab.note.shown)
                        }
                    }
                }
            }
        } label: {
            HStack(spacing: 2) {
                Text("\(desk.tabs.count)").font(.subheadline.monospacedDigit())
                Image(systemName: "chevron.down").font(.caption)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .contentShape(Rectangle())
        }
        .foregroundStyle(Color.accentColor)
        .accessibilityLabel("開いているノートの一覧")
        // **高さはタブの行に合わせる。** 縦に伸ばす指定（`maxHeight: .infinity`）を置くと、
        // タブの行が画面の半分まで広がり、本文が表示されなくなるため。
        .overlay(alignment: .leading) { Divider().frame(height: 20) }
    }

    private func chip(_ tab: Desk.Tab) -> some View {
        let on = tab.id == desk.showing
        return HStack(spacing: 4) {
            if tab.dirty {
                // 保存していないことを、利用者がタブを閉じるときに目に入る
                // この1か所で表示する。
                Circle().frame(width: 6, height: 6).foregroundStyle(.orange)
            }
            Text(tab.note.shown).lineLimit(1).font(.subheadline)
            Button {
                if tab.id == desk.showing { desk.leave { desk.close(tab.id) } } else { desk.close(tab.id) }
            } label: {
                Image(systemName: "xmark").font(.caption)
            }
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
            .accessibilityLabel("このノートを閉じる")
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(on ? Color.accentColor.opacity(0.18) : Color.secondary.opacity(0.12),
                    in: Capsule())
        .foregroundStyle(on ? Color.accentColor : Color.primary)
        .onTapGesture { desk.leave { desk.showing = tab.id } }
        .contextMenu {
            // 文言は利用者が決めた。
            Button { desk.close(tab.id) } label: { Label("このノートを閉じる", systemImage: "xmark") }
            Button { desk.closeRight(of: tab.id) } label: { Label("このノートより右のものを閉じる", systemImage: "arrow.right.to.line") }
            Button { desk.closeOthers(tab.id) } label: { Label("このノート以外をすべて閉じる", systemImage: "rectangle.on.rectangle.slash") }
        }
    }
}
