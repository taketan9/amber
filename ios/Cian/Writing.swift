import SwiftUI
import UIKit

/// 画面に表示しているノート1件。「表示」と「コード」のどちらの画面も表示する。
/// 本文とナビゲーションバーのボタンは、スワイプで作り直されないように、親の `DeskView` と `Desk` が持つ。
struct NoteView: View {
    @Binding var tab: Desk.Tab
    /// 目次で選択された移動先を受け取るために持つ。移動先は `Desk` が持ち、移動は `NoteView` が実行する。
    @ObservedObject var desk: Desk
    let store: NotesStore
    @ObservedObject var pen: Pen
    @Binding var writing: Bool
    /// 表を作成するシートを、親の画面に表示させる処理。
    /// `TabView` のページに付けたシートは、ページが作り直されると開かない場合があるためである。
    let table: () -> Void
    /// 写真の選択画面を、親の画面に表示させる処理。親の画面に表示させる理由は `table` と同じである。
    let photo: () -> Void
    /// 「コード」画面の書式のボタンの列で、あまり使わないボタンの行を開いているか。
    @State private var more = false
    @State private var trouble: String?
    /// 長押しされた図の、元の文字列（コードブロックごと）。
    @State private var fixingText: Fixing?
    /// 競合した箇所を選択するシートを表示しているか（依頼 501）。
    @State private var choosing = false
    /// 絵文字の一覧を表示しているか（依頼 418）。
    @State private var facing = false
    /// 画像の大きさを選択するダイアログを表示しているか（依頼 420）。
    @State private var sizing = false
    /// 画像の説明文を入力している間の文字（依頼 806）。`nil` の間はダイアログを表示しない。
    @State private var altering: String?
    /// 原寸で表示している画像（依頼 637）。
    @State private var peeking: URL?
    /// 「表示」画面でタップされた、直接編集できないブロックかリンク（依頼 403）。
    /// 表示するダイアログの種類を決める。ダイアログを閉じると空になる。
    @State private var tapped: Tapped?
    /// ダイアログのボタンの処理で使う、タップされた対象。
    /// ボタンの処理はダイアログを閉じた後に実行され、`tapped` が空になっているため、別に持つ。
    @State private var held: Tapped?
    /// 「表示」画面へ操作の指示を渡すオブジェクト。
    @StateObject private var hand = PaperHand()
    /// 「表示」画面に、書式のボタンの列を表示するか。値を変える処理は無く、常に表示する。
    @State private var reading = true

    /// 「表示」画面の書式のボタンの列。「コード」画面より項目が少ない。
    /// タップしても何も起きないボタンを置かないように、`execCommand` で実行できる項目だけを表示する。
    private var readMarks: some View {
        VStack(spacing: 0) {
            Divider()
            // caret を動かす矢印のボタン。`WKWebView` の「表示」画面には、iOS が標準の矢印を表示しないため置く。
            // 続けて使うため、スクロールしない行に置く。並びは vim の h j k l（左・下・上・右）と同じにする。
            HStack(spacing: 2) {
                arrow("chevron.left", "mv:left")
                arrow("chevron.down", "mv:down")
                arrow("chevron.up", "mv:up")
                arrow("chevron.right", "mv:right")
                Spacer()
            }
            .padding(.horizontal, 10)
            .padding(.top, 5)
            Divider()
            HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    mark("見出し", "number") { hand.mark("head") }
                    mark("箇条書き", "list.bullet") { hand.mark("ul") }
                    mark("チェック", "checklist") { hand.mark("check") }
                    mark("番号リスト", "list.number") { hand.mark("ol") }
                    // 階層を変えるボタン。iPhone のキーボードには Tab キーが無いため置く（デスクトップ版の Tab / Shift+Tab と同じ）。
                    // 横にスクロールした先に隠れないように、関連するリストのボタンの隣に置く。
                    mark("一段深く", "increase.indent") { hand.mark("in") }
                    mark("一段浅く", "decrease.indent") { hand.mark("out") }
                    Divider().frame(height: 20)
                    mark("太字", "bold") { hand.mark("bold") }
                    mark("斜体", "italic") { hand.mark("italic") }
                    mark("取り消し線", "strikethrough") { hand.mark("strike") }
                    mark("引用", "text.quote") { hand.mark("quote") }
                    // コードブロックのボタン（依頼 644）。引用と同じくブロックの種類を変えるボタンなので、引用の隣に置く。
                    mark("コードブロック", "chevron.left.forwardslash.chevron.right") { hand.mark("fence") }
                    // 新しい段落を作るボタン。iPhone 版の Return は改行を入力するため、段落を分ける手段を別に置く。
                    mark("新しい段落", "text.insert") { hand.mark("para") }
                    Divider().frame(height: 20)
                    mark("画像", "photo", act: photo)
                    mark("表", "tablecells", act: table)
                    // 絵文字のボタン（依頼 418）。よく使うため、折りたたまない1行目に置く。
                    // 書式のボタンの列は1色の記号で揃えているため、色の付いた 😀 ではなく SF Symbol の顔を使う。
                    mark("絵文字", "face.smiling") { facing = true }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
            }
            steps
            }
            // はじめの案内の最後の手順で指し示す場所（依頼 656）。
            .tourAnchor("marks")
        }
        .background(.bar)
    }

    /// caret を動かすボタンを1つ作る。1行に4つ並べるため、名前を付けずにアイコンだけを表示する。
    private func arrow(_ icon: String, _ what: String) -> some View {
        Button { hand.mark(what) } label: {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .semibold))
                .frame(width: 46, height: 30)
        }
        .buttonStyle(.plain)
        .foregroundStyle(.tint)
        .accessibilityLabel(["mv:left": "左へ", "mv:up": "上へ",
                             "mv:down": "下へ", "mv:right": "右へ"][what] ?? "")
    }

    /// 「一つ戻す」と「やり直す」のボタン。`Desk.stepBack` を使い、「表示」と「コード」で同じ処理にする。
    /// 続けてタップできるように、横にスクロールしない端に固定する。
    private var steps: some View {
        HStack(spacing: 6) {
            Divider().frame(height: 20)
            mark("一つ戻す", "arrow.uturn.backward") { desk.stepBack(forward: false, store) }
                .disabled(!desk.canStepBack)
            mark("やり直す", "arrow.uturn.forward") { desk.stepBack(forward: true, store) }
                .disabled(!desk.canStepForward)
        }
        .padding(.trailing, 10)
        .padding(.vertical, 7)
    }
    @Environment(\.colorScheme) private var scheme
    @AppStorage("cian.look") private var look = Look.auto
    @AppStorage("amber.font") private var font = Size.system
    /// 配色（依頼 499・cian と同じ二十一種類）。空の場合は琥珀色。
    @AppStorage("amber.palette") private var palette = ""
    private var chosen: Palette? { Palettes.named(palette) }
    /// 画面の背景色。配色を選択している場合は配色の背景色、選択していない場合は透明（iOS の背景色）にする。
    private var paperColor: Color { Color(hex: chosen?.vars["--paper"] ?? "") ?? .clear }

    struct Fixing: Identifiable {
        let md: String
        var id: String { md }
    }

    /// 「表示」画面でタップされた対象。操作は iOS のダイアログで確認する。
    /// デスクトップ版のように画面の中へ吹き出しを描くと、キーボードや選択範囲のつまみと重なるためである。
    struct Tapped: Identifiable {
        /// `fig`（図）・`pre`（枠）・`img`（画像）・`link`。
        let kind: String
        /// 図とコードブロックは元の文字列、リンクはリンク先。
        let at: String
        /// ファイルの行（前書きを含む）。リンクは -1。
        let line: Int
        var id: String { kind + "\u{1}" + at + "\u{1}" + String(line) }
    }

    /// 指定した種類のダイアログが表示されているかを返す。閉じたら `tapped` も空にする。
    private func showing(_ kind: String) -> Binding<Bool> {
        Binding(get: { tapped?.kind == kind }, set: { if !$0 { tapped = nil } })
    }

    /// 画像の説明文を書き換える（依頼 806）。大きさの指定は core が残す。
    private func describe(_ alt: String) {
        guard let was = held?.at, !was.isEmpty else { return }
        do {
            let now = try store.setPictureAlt(was, alt)
            guard now != was else { return }
            tab.text = tab.text.replacingOccurrences(of: was, with: now)
        } catch { trouble = error.localizedDescription }
    }

    /// 選択された画像の大きさを、`![猫 w:200px](…)` の形でノートの文字に書く（依頼 420）。
    /// 同じ画像のほかの行を変えないように、`held.at`（タップされた画像の元の文字列）の1行だけを書き換える。
    private func size(_ width: String?) {
        guard let was = held?.at, !was.isEmpty else { return }
        do {
            let now = try store.sized(was, width: width)
            guard now != was else { return }
            tab.text = tab.text.replacingOccurrences(of: was, with: now)
        } catch { trouble = error.localizedDescription }
    }

    /// 絵文字を、いま入力している位置に挿入する（依頼 418）。
    /// 「表示」画面では `WKWebView` の中の caret、「コード」画面では `UITextView` の選択範囲に挿入する。
    private func putFace(_ ch: String) {
        // 文の途中にも挿入できるように、ブロックではなく文字として挿入する。
        // `Marks.block` は、カーソルの前に文字がある場合に改行する。
        if tab.reading { hand.put(ch) } else { put(Marks.insert(tab.text, tab.pick, ch)) }
    }

    /// コードブロックを、「コード」画面の指定した行で開く。
    /// 「表示」画面で修正できないブロックを、記号を表示した状態で修正させるためである。
    private func toCode(_ line: Int) {
        // ダイアログが閉じてから画面を切り替えるため、次の実行サイクルで処理する。
        // 同時に切り替えると、SwiftUI が下の View を作り直せず、「表示」画面のまま残る。
        DispatchQueue.main.async {
            tab.reading = false
            // 「コード」画面が作成されてから行へ移動するため、さらに次の実行サイクルで行を渡す。
            if line >= 0 { DispatchQueue.main.async { desk.jumping = line } }
        }
    }

    /// リンク先を外部のアプリで開く（デスクトップ版と同じ）。
    /// amber の中で開くと、ノートの画面へ戻る手段が無いためである。
    private func open(_ href: String) {
        guard let u = URL(string: href), u.scheme != nil,
              UIApplication.shared.canOpenURL(u) else {
            trouble = "この行き先は開けません: " + href
            return
        }
        UIApplication.shared.open(u)
    }

    /// ` ```mermaid ` のコードブロックの中身を返す。
    private func fence(_ md: String) -> String {
        var lines = md.components(separatedBy: "\n")
        if lines.first?.hasPrefix("```") == true { lines.removeFirst() }
        if lines.last?.trimmingCharacters(in: .whitespaces).hasPrefix("```") == true {
            lines.removeLast()
        }
        return lines.joined(separator: "\n")
    }

    /// 目次で選択された見出しへ移動する（デスクトップ版の `gotoHead` と同じ）。
    /// `line` はファイルの行番号である。本文だけを持つ「コード」画面では、前書きの行数を引いて使う。
    private func jump(_ line: Int) {
        guard line >= 0 else { return }
        if tab.reading { hand.go(line: line); return }
        let head = tab.head.isEmpty ? 0 : tab.head.components(separatedBy: "\n").count - 1
        let want = max(0, line - head)
        let rows = tab.text.components(separatedBy: "\n")
        guard want < rows.count else { return }
        var at = 0
        for i in 0..<want { at += rows[i].utf16.count + 1 }
        tab.pick = NSRange(location: at, length: 0)
    }

    /// チェックボックスがタップされたときの処理。行番号で指定して切り替える（何番目のチェックボックスかではない）。
    private func tickLine(_ line: Int, _ done: Bool) {
        guard line >= 0 else { return }
        do {
            let whole = try store.checked(tab.whole, line: line, done: done)
            let (head, body) = try store.split(whole)
            tab.head = head
            tab.text = body
            tab.blocks = try store.blocks(of: whole)
        } catch { trouble = error.localizedDescription }
    }

    /// 修正した図を、本文の中の元のコードブロックと置き換えて返す。
    /// 行番号は前書きの分だけずれるため、元の文字列で探す。同じ図が2つある場合は、前の図を置き換える。
    private func swapFence(_ whole: String, was: String, now: String) -> String {
        let from = "```mermaid\n" + was + "\n```"
        let to = "```mermaid\n" + now.trimmingCharacters(in: .whitespacesAndNewlines) + "\n```"
        if whole.contains(from) { return whole.replacingOccurrences(of: from, with: to) }
        // コードブロックの言語名が `mermaid` 以外（大文字など）で書かれていることがあるため、元の文字列でも探す。
        if whole.contains(was) { return whole.replacingOccurrences(of: was, with: now) }
        return whole
    }

    /// ロックの状態を表示する行（依頼 629）。
    /// デスクトップ版と同じ2つの操作（今だけ編集する・ロックをやめる）を置く。
    @ViewBuilder private var lockBand: some View {
        if tab.locked {
            HStack(spacing: 9) {
                Image(systemName: tab.freed ? "lock.open" : "lock.fill")
                    .foregroundStyle(Color("AccentColor"))
                Text(tab.freed
                     ? "いまだけ編集しています（閉じると戻ります）"
                     : (tab.lockWhy == "folder"
                        ? "「\((tab.lockDir as NSString).lastPathComponent)」はロックされたフォルダです"
                        : "このノートはロックされています"))
                    .font(.footnote)
                Spacer(minLength: 8)
                if !tab.freed {
                    Button("今だけ編集する") { desk.freeNow(tab.id) }
                        .font(.footnote.weight(.semibold))
                }
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .background(Color.secondary.opacity(0.12))
            Divider()
        }
    }

    /// 同期で受け取った変更を知らせる行（依頼 354・デスクトップ版と同じ形）。
    /// 画面を切り替えても消えないように、「表示」と「コード」の両方の画面の上部に置く。
    @ViewBuilder
    private var band: some View {
        // ほかの場所のノートを一時的に開いている場合の表示（依頼 517・デスクトップ版と同じ文言）。
        if store.isOutside(tab.note.path) {
            HStack(spacing: 9) {
                Circle().fill(Color("AccentColor")).frame(width: 8, height: 8)
                Text("ほかの場所のノートを、一時的に開いています").font(.footnote)
                Spacer(minLength: 8)
                Button("閉じる") { desk.close(tab.id) }.font(.footnote.weight(.semibold))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .background(Color("AccentColor").opacity(0.12))
            Divider()
        }
        if tab.clashing {
            // 競合した箇所の数と、選択のボタンを表示する行（依頼 501・デスクトップ版と同じ文言）。
            HStack(spacing: 9) {
                Circle().fill(Color(red: 0.77, green: 0.34, blue: 0.31)).frame(width: 8, height: 8)
                Text("\(tab.who.isEmpty ? "ほかの端末" : tab.who)と同じ箇所を編集していました（\(tab.spots.count + tab.fields.count) か所）。選択するまで、両方の内容を残しています")
                    .font(.footnote)
                Spacer(minLength: 8)
                Button("選ぶ") { choosing = true }
                    .font(.footnote.weight(.semibold))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .background(Color(red: 0.77, green: 0.34, blue: 0.31).opacity(0.12))
            Divider()
        } else if !tab.came.isEmpty {
            HStack(spacing: 9) {
                Circle()
                    .fill(tab.eyes ? Color(red: 0.77, green: 0.34, blue: 0.31) : Color("BrandSchwa"))
                    .frame(width: 8, height: 8)
                Text(tab.eyes
                     ? "同じところを二人が更新しました。どちらにするか決めてください"
                     : "ほかの人が \(tab.came.count) 行更新しました")
                    .font(.footnote)
                Spacer(minLength: 8)
                Button("確認した") { desk.seenIncoming(tab.id) }
                    .font(.footnote.weight(.semibold))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .background(Color("BrandSchwa").opacity(0.12))
            Divider()
        }
    }

    var body: some View {
        Group {
            if tab.reading {
                readingView
            } else {
                VStack(spacing: 0) {
                    lockBand
                    band
                    Editor(pen: pen, text: $tab.text, pick: $tab.pick, editing: $writing)
                        .disabled(tab.locked && !tab.freed)
                    // 書式のボタンの列は、キーボードが表示されている間だけ、キーボードの上に表示する。
                    if writing { marks }
                }
            }
        }
        // 絵文字の一覧。「表示」と「コード」のどちらの画面からも開ける（依頼 418）。
        // 続けて入力できるように、絵文字を選択しても閉じない。
        .sheet(isPresented: $facing) {
            Faces(put: putFace)
                .presentationDetents([.medium, .large])
        }
        .alert(
            "できません",
            isPresented: Binding(get: { trouble != nil }, set: { if !$0 { trouble = nil } })
        ) {
            Button("閉じる") {}
        } message: {
            Text(trouble ?? "")
        }
        // 目次で選択された見出しへ移動し、`jumping` を空に戻す。
        // 値が残ると、画面を切り替えたときにもう一度移動するためである。
        .onChange(of: desk.jumping) { _, line in
            guard let line else { return }
            jump(line)
            desk.jumping = nil
        }
    }

    /// 「表示」の画面の本体（`Paper`）と、競合した箇所の選択と図の編集のシート。
    private var paperView: some View {
        // 「表示」画面はデスクトップ版と同じ処理を使い、端末によって違う文字列が保存されることを防ぐ。
        // HTML は core の `to_html` が作り、Markdown へは共用の `gui/screen/paper.js` が書き戻す。
        VStack(spacing: 0) {
            lockBand
            band
            Paper(text: $tab.text, folder: folder,
                  dark: chosen.map { !$0.light } ?? (look == .dark || (look == .auto && scheme == .dark)),
                  size: font.px,
                  onCheck: tickLine, onAt: { tab.at = $0 },
                  came: tab.came, both: tab.both,
                  palette: chosen?.vars ?? [:],
                  onFix: { fixingText = Fixing(md: $0) },
                  onStuck: { now in
                      // 戻せなくなった時点で1回だけ知らせる（PAPER.ja.md 六章の戊）。
                      if now && !tab.stuck { desk.stuckSaid = true }
                      tab.stuck = now
                  },
                  onMenu: {
                      let t = Tapped(kind: $0, at: $1, line: $2)
                      held = t
                      tapped = t
                  },
                  hand: hand,
                  locked: tab.locked && !tab.freed)
            // 書式のボタンの列を、「表示」画面にも表示する。
            // Markdown の記号を知らない利用者も、書式を付けられるようにするためである。
            if reading { readMarks }
        }
        .background(paperColor)
        .sheet(isPresented: $choosing) {
            Choosing(desk: desk, store: store, id: tab.id)
        }
        // 図の編集画面（`Studio`）を開く。修正した図は、表示しているノートの本文へ戻す。
        .sheet(item: $fixingText) { f in
            Studio(source: f.md) { now in
                tab.text = swapFence(tab.text, was: fence(f.md), now: now)
            }
        }
    }

    /// 「表示」の画面（デスクトップ版と共用する `paper.js` の画面）と、ブロックをタップしたときの選択肢。
    private var readingView: some View {
        paperView
        // 直接編集できないブロックとリンクをタップすると、操作を選択するダイアログを表示する（依頼 403）。
        // 並べるボタンが種類ごとに違うため、4つの種類ごとに別のダイアログを書く。
        .confirmationDialog("枠", isPresented: showing("pre"),
                            titleVisibility: .visible) {
            Button("コードで直す") { toCode(held?.line ?? -1) }
            Button("消す", role: .destructive) { hand.did("drop") }
            Button("やめる", role: .cancel) {}
        }
        .confirmationDialog("図", isPresented: showing("fig"),
                            titleVisibility: .visible) {
            Button("図で直す") { if let md = held?.at { fixingText = Fixing(md: md) } }
            Button("消す", role: .destructive) { hand.did("drop") }
            Button("やめる", role: .cancel) {}
        }
        .confirmationDialog("画像", isPresented: showing("img"),
                            titleVisibility: .visible) {
            // 画像を原寸で表示するボタン（依頼 637・デスクトップ版と同じ操作）。
            // 幅に合わせて縮小した画像では、文字の入ったスクリーンショットを読めない場合があるためである。
            Button("原寸で見る") { peeking = picURL(held?.at ?? "") }
            // 記法を知らない利用者も、画像の説明文（依頼 806）と大きさ（依頼 420）をタップして変更できるようにする。
            // 説明文は、画像を表示できないときと、読み上げのときに使われる。
            Button("説明を直す") { altering = (try? store.pictureAlt(held?.at ?? "")) ?? "" } // 記録しない: 読めない場合は空の欄から入力させるため
            Button("大きさを指定") { sizing = true }
            Button("消す", role: .destructive) { hand.did("drop") }
            Button("やめる", role: .cancel) {}
        }
        .alert("画像の説明文", isPresented: Binding(get: { altering != nil }, set: { if !$0 { altering = nil } })) {
            TextField("説明文", text: Binding(get: { altering ?? "" }, set: { altering = $0 }))
            Button("やめる", role: .cancel) {}
            Button("直す") { if let a = altering { describe(a) } }
        } message: {
            Text("画像を表示できないときと、読み上げのときに使われます")
        }
        .confirmationDialog("画像の大きさ", isPresented: $sizing,
                            titleVisibility: .visible) {
            // 画像の大きさは、数値を入力させず、文言で選択させる。数値で指定する場合は記法（`![w:200px]`）で書く。
            Button("小さめ（横 200px）") { size("200px") }
            Button("中くらい（横 400px）") { size("400px") }
            Button("大きめ（横 640px）") { size("640px") }
            Button("はばいっぱい") { size(nil) }
            Button("やめる", role: .cancel) {}
        }
        .fullScreenCover(item: $peeking) { at in Peeking(at: at) }
        .confirmationDialog(held?.at ?? "リンク", isPresented: showing("link"),
                            titleVisibility: .visible) {
            Button("開く") { open(held?.at ?? "") }
            Button("文字を直す") { hand.did("edit") }
            Button("リンク先をコピー") { UIPasteboard.general.string = held?.at }
            Button("やめる", role: .cancel) {}
        }
    }

    // MARK: 「コード」画面の書式のボタンの列

    /// 「コード」画面の書式のボタンの列。Markdown の記号と、iPhone のキーボードに無い矢印を置く。
    /// よく使う記号を見つけやすいように1行目に置き、あまり使わない記号は2行目に折りたたむ。
    private var marks: some View {
        VStack(spacing: 0) {
            if more {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        mark("絵文字", "face.smiling") { facing = true }
                        mark("斜体", "italic") { wrap("*") }
                        mark("取り消し線", "strikethrough") { wrap("~~") }
                        Divider().frame(height: 20)
                        mark("リンク", "link") { put(Marks.insert(tab.text, tab.pick, "[](https://)", caret: 1)) }
                        mark("表", "tablecells", act: table)
                        mark("水平線", "minus") { afterBlock("---") }
                        Divider().frame(height: 20)
                        mark("引用", "text.quote") { line("> ") }
                        mark("番号つき", "list.number") { line("1. ") }
                        // 名前とアイコンは、「表示」画面のコードブロックのボタンと同じにする（デスクトップ版の依頼 618）。
                        // 行内の「コード」のボタンは、画面の切り替えのボタンと区別できないため、置かない（依頼 215）。
                        mark("コードブロック", "chevron.left.forwardslash.chevron.right") { block("```\n\n```\n", caret: 4) }
                        // 文字色のボタンは置かない（デスクトップ版の依頼 217）。Markdown に文字色の記法は無く、
                        // `<span style>` は GitHub では色が付かないため。
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                }
                Divider()
            }
            // ノートでよく使う記号の行。「見出し」をタップするたびに階層が深くなる
            // （# → ## → ### → 無し）。見出しの階層ごとにボタンを3つ置かず、1つのボタンにまとめる。
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    mark("見出し", "number", on: heads > 0) {
                        do { put(try Marks.deepen(tab.text, tab.pick)) }
                        catch { trouble = "見出しにできません: " + error.localizedDescription }
                    }
                    mark("箇条書き", "list.bullet") { line("- ") }
                    mark("チェック", "checklist") { line("- [ ] ") }
                    mark("太字", "bold") { wrap("**") }
                    mark("画像", "photo", act: photo)
                    Divider().frame(height: 20)
                    mark(more ? "たたむ" : "ほかの記号", "ellipsis", on: more) {
                        withAnimation(.easeOut(duration: 0.15)) { more.toggle() }
                    }
                }
                .padding(.horizontal, 10)
                .padding(.top, 6)
            }
            // カーソルを動かすボタンは、記号のボタンとは別の行の、親指に近い右側に置く。
            // 記号のボタンをタップするつもりで、誤ってタップしないようにするため。
            HStack(spacing: 6) {
                Button("閉じる") { writing = false }.font(.callout)
                Spacer(minLength: 0)
                // `Desk` が持つノートの内容の履歴を使い、「表示」画面と同じ処理で元に戻す（デスクトップ版と同じ）。
                // UIKit の取り消しは、画面を作り直した箇所の履歴が消えるため使わない。
                mark("一つ戻す", "arrow.uturn.backward") { desk.stepBack(forward: false, store) }
                    .disabled(!desk.canStepBack)
                mark("やり直す", "arrow.uturn.forward") { desk.stepBack(forward: true, store) }
                    .disabled(!desk.canStepForward)
                Spacer().frame(width: 18)
                // iPhone のキーボードに無い矢印のボタン。並びは vim の h j k l（左・下・上・右）と同じにする。
                mark("左", "arrow.left") { pen.step(.left) }
                mark("下", "arrow.down") { pen.step(.down) }
                mark("上", "arrow.up") { pen.step(.up) }
                mark("右", "arrow.right") { pen.step(.right) }
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
        }
        .background(.bar)
    }

    private func mark(_ name: String, _ icon: String, on: Bool = false,
                      act: @escaping () -> Void) -> some View {
        Button(action: act) { Image(systemName: icon) }
            .buttonStyle(.bordered)
            .tint(on ? Color.accentColor : nil)
            .accessibilityLabel(name)
    }

    // MARK: 直すところ

    /// カーソルのある行に、`#` がいくつ付いているか。
    private var heads: Int {
        let r = Marks.lineRange(tab.text, tab.pick)
        let row = (tab.text as NSString).substring(with: r)
        return row.prefix(while: { $0 == "#" }).count
    }

    /// 書式のボタンの結果を core（`Marks.mark`）から受け取り、本文に反映する。core が断った場合は、理由を表示する。
    /// 表示しないと、利用者には、タップしても何も起きないボタンに見えるため。
    private func apply(_ kind: String, _ with: String = "") {
        do { put(try Marks.mark(tab.text, tab.pick, kind, with)) }
        catch { trouble = "書式を付けられません: " + error.localizedDescription }
    }
    private func line(_ prefix: String) { apply("line", prefix) }
    private func wrap(_ mark: String) { apply("wrap", mark) }
    private func block(_ body: String, caret: Int? = nil) {
        put(Marks.block(tab.text, tab.pick, body, caret: caret))
    }
    private func afterBlock(_ body: String, caret: Int? = nil) {
        do { put(try Marks.afterBlock(tab.text, tab.pick, body, caret: caret)) }
        catch { trouble = "入れられません: " + error.localizedDescription }
    }

    /// 編集を、テキストビュー（`pen`）を経由して1回だけ行う。
    /// `Pen.apply` が、1つの編集を取り消しの履歴に1回分として登録する。
    private func put(_ e: Edit) {
        var text = tab.text
        var pick = tab.pick
        pen.apply(e, to: &text, pick: &pick)
        tab.text = text
        tab.pick = pick
    }

    /// チェックボックスを切り替え、本文に反映する。
    /// 保存は、ほかの入力と同じように、少し待ってから親の画面が行う。
    private func tick(_ b: Block) {
        guard b.line >= 0 else { return }
        do {
            // チェックボックスの行番号はファイルの中の行番号なので、前書きを含むノート全体を渡す。
            let whole = try store.checked(tab.whole, line: b.line, done: !b.done)
            let (head, body) = try store.split(whole)
            tab.head = head
            tab.text = body
            tab.blocks = try store.blocks(of: whole)
        } catch { trouble = error.localizedDescription }
    }

    private var folder: URL {
        URL(fileURLWithPath: tab.note.path).deletingLastPathComponent()
    }

    /// `![説明](attachments/x.png)` のパスを、開けるファイルの URL に変換する（依頼 637）。
    /// 外部の URL の場合は、ネットワークへアクセスしないように、nil を返す（デスクトップ版と同じ）。
    private func picURL(_ md: String) -> URL? {
        guard let open = md.firstIndex(of: "("), let close = md.lastIndex(of: ")"),
              open < close else { return nil }
        var link = String(md[md.index(after: open)..<close])
        // `![説明 w:200px](…)` の大きさの指定はパスではないため、空白より前までを使う。
        if let sp = link.firstIndex(of: " ") { link = String(link[..<sp]) }
        link = link.removingPercentEncoding ?? link
        if link.isEmpty || link.contains("://") { return nil }
        return folder.appendingPathComponent(link)
    }
}

/// 画像を原寸で表示する画面（依頼 637）。画面からはみ出した部分は、スクロールして表示する。
/// 利用者が「画面に合わせる」をタップした場合だけ、縮小する。
struct Peeking: View {
    let at: URL
    @Environment(\.dismiss) private var shut
    @State private var fit = false

    var body: some View {
        let img = UIImage(contentsOfFile: at.path)
        return VStack(spacing: 0) {
            ScrollView([.horizontal, .vertical]) {
                if let img {
                    Image(uiImage: img)
                        .resizable()
                        .aspectRatio(contentMode: .fit)
                        .frame(width: fit ? nil : img.size.width,
                               height: fit ? nil : img.size.height)
                } else {
                    Text("画像を開けません").foregroundStyle(.secondary).padding()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.black.opacity(0.9))
            HStack(spacing: 10) {
                if let img {
                    Text("\(Int(img.size.width)) × \(Int(img.size.height)) px")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Spacer()
                Button(fit ? "原寸で見る" : "画面に合わせる") { fit.toggle() }.font(.footnote)
                Button("閉じる") { shut() }.font(.footnote.weight(.semibold))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 10)
            .background(.bar)
        }
    }
}

/// アプリのアイコンを表示する部品。iPhone 版では、現在どの画面からも使っていない。
struct Mark: View {
    // `packaging/amber_icon.py` が生成した 128px の画像を使い、アプリのアイコンと形が違わないようにする。
    // ロゴはどの配色でも同じ色にするため、`Color.accentColor` は使わない。
    var body: some View {
        Image("Mark")
            .resizable()
            .interpolation(.high)
            .aspectRatio(contentMode: .fit)
            .accessibilityHidden(true)
    }
}

/// 現在の場所を、フォルダの名前を並べたパンくずリストで表示する。名前をタップすると、階層を移動する。
/// 別々の場所にある同じ名前のフォルダを、区別できるようにするためである。
struct Crumbs: View {
    /// ルートからのパス。ルート自身は `""`。
    let at: String
    let root: String
    /// 名前がタップされたときに、移動先のパスを渡して呼び出す処理。
    let go: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 4) {
                step(root, "")
                ForEach(Array(parts.enumerated()), id: \.offset) { i, name in
                    Image(systemName: "chevron.right")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                    step(String(name), parts[...i].joined(separator: "/"))
                }
            }
            .padding(.vertical, 2)
        }
    }

    private var parts: [String] {
        at.split(separator: "/").map(String.init)
    }

    /// 現在の場所は本文の色、移動できる場所はアクセント色で表示し、タップできる名前を区別する。
    private func step(_ name: String, _ path: String) -> some View {
        let here = path == at
        return Button {
            if !here { go(path) }
        } label: {
            Text(name)
                .font(.subheadline.weight(here ? .semibold : .regular))
                .foregroundStyle(here ? AnyShapeStyle(.primary) : AnyShapeStyle(.tint))
                .lineLimit(1)
        }
        .buttonStyle(.plain)
        .disabled(here)
    }
}

/// すべてのフォルダを、階層の構造のまま並べる画面。
/// 一覧は1階層ずつ表示するため、全体の構造と深さを確認するときに使う。
struct Tree: View {
    @ObservedObject var store: NotesStore
    let go: (String) -> Void
    /// 新しいフォルダを作成する処理。
    /// 移動先のフォルダが無い場合に、画面を閉じずに作成できるようにする。
    var make: ((String) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @State private var making: String?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    row(store.rootName, "", 0, store.notes.filter(store.here).count)
                    ForEach(store.allBooks, id: \.self) { b in
                        row(b.split(separator: "/").last.map(String.init) ?? b,
                            b,
                            b.split(separator: "/").count,
                            store.under(b))
                    }
                } footer: {
                    Text("数字は、そのフォルダの中にあるノートの本数です（下の階層も数えます）。")
                }
            }
            .navigationTitle("フォルダ")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("閉じる") { dismiss() } }
                if make != nil {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { making = store.at } label: {
                            Image(systemName: "folder.badge.plus")
                        }
                        .accessibilityLabel("新しいフォルダ")
                    }
                }
            }
            .sheet(item: Binding(
                get: { making.map { Where.Named(name: $0) } },
                set: { if $0 == nil { making = nil } }
            )) { at in
                Booking(inside: at.name.isEmpty ? store.rootName : at.name) { name in
                    make?(name)
                    making = nil
                    dismiss()
                }
            }
        }
    }

    private func row(_ name: String, _ path: String, _ depth: Int, _ count: Int) -> some View {
        Button {
            go(path)
            dismiss()
        } label: {
            HStack(spacing: 8) {
                // `allBooks` はフォルダを階層の順に並べているため、パスの深さをインデントの深さとして使う。
                if depth > 0 {
                    Spacer().frame(width: CGFloat(depth - 1) * 18)
                    Image(systemName: "arrow.turn.down.right")
                        .font(.caption2)
                        .foregroundStyle(.tertiary)
                }
                Image(systemName: depth == 0 ? "tray.full.fill" : "folder.fill")
                    .foregroundStyle(store.colors[path].flatMap { Color(hex: $0) }
                        .map { AnyShapeStyle($0) } ?? AnyShapeStyle(.tint))
                Text(name).lineLimit(1)
                Spacer(minLength: 6)
                Text("\(count)").foregroundStyle(.secondary).monospacedDigit()
                if path == store.at {
                    Image(systemName: "location.fill").font(.caption2).foregroundStyle(.tint)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}
