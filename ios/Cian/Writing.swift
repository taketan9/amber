import SwiftUI
import UIKit

/// 画面に表示しているノート1件。表示中でも編集中でも、この View が表示する。
///
/// **本文はこの View ではなく、親の画面が持っている。** `TabView` はスワイプ
/// するとページを破棄するため、本文をページに持たせると、保存していない段落ごと
/// 失われる。スワイプのあとも残す値は binding で受け取り、この View の
/// `@State` には「いま画面に表示している状態」だけを持つ。
///
/// ナビゲーションバーのボタンもシートも保存も、1つ上の画面（`DeskView`）が持つ。
/// ページが自分でナビゲーションバーのボタンを組み立てると、ページが変わるたびに作り直され、
/// SwiftUI では「⋯」のボタンが点滅するように見えるため。
struct NoteView: View {
    @Binding var tab: Desk.Tab
    /// 目次で選択された移動先を受け取るために持つ。**画面は2つ（表示とコード）ある**ため、移動先は
    /// desk が持ち、移動はこの View が実行する。
    @ObservedObject var desk: Desk
    let store: NotesStore
    @ObservedObject var pen: Pen
    @Binding var writing: Bool
    /// 表のシートを親の画面に表示してもらう。**シートを表示するのは親の画面で、この View ではない。**
    /// `TabView` のページに付けたシートは、TabView がいつでも作り直せる View に
    /// 付いたシートのため、開かないことがある。
    let table: () -> Void
    /// 写真の選択画面も、同じ理由で親の画面に表示してもらう。
    let photo: () -> Void
    /// 「コード」画面の書式のボタンの列で、あまり使わないボタンの行を開いているか。
    @State private var more = false
    @State private var trouble: String?
    /// 長押しされた図の、元の文字列（コードブロックごと）。
    @State private var fixingText: Fixing?
    /// 競合した箇所を選択するダイアログ（依頼 501）。
    @State private var choosing = false
    /// 絵文字の一覧を表示しているか（依頼 418）。
    @State private var facing = false
    /// 画像の大きさを確認しているか（依頼 420）。
    @State private var sizing = false
    /// 画像の説明文を入力している間の文字（依頼 806）。`nil` の間はダイアログを表示しない。
    @State private var altering: String?
    /// 原寸で表示している画像（依頼 637）。
    @State private var peeking: URL?
    /// 「表示」画面でタップされた、直接編集できないブロック・リンク（依頼 403）。
    /// **どのダイアログを表示するか**は、この値で決める（ダイアログを閉じると空になる）。
    @State private var tapped: Tapped?
    /// **何をタップしたか**は、この値に残す。ダイアログは閉じてからボタンの処理を
    /// 実行するため、その時点では `tapped` はすでに空になっているため。
    @State private var held: Tapped?
    /// 「表示」画面へ操作の指示を渡すオブジェクト。
    @StateObject private var hand = PaperHand()
    /// 「表示」画面でキーボードが表示されているか。書式のボタンの列を表示するかどうかの判定に使う。
    @State private var reading = true

    /// 「表示」画面の書式のボタンの列。**「コード」画面より項目が少ない。** `execCommand` で確実に
    /// 実行できるものだけを表示する。実行できないものを並べると、タップしても何も起きない
    /// ボタンになり、ボタンが無いよりも利用者を混乱させるため。
    private var readMarks: some View {
        VStack(spacing: 0) {
            Divider()
            // **caret を動かす矢印。** 「コード」の画面は `UITextView` のため
            // iOS がキーボードの上に標準のボタン（∧ ∨）を表示するが、「表示」画面は
            // `WKWebView` のため表示されない。iPhone で caret を1文字動かすのは
            // 指では難しいため、矢印のボタンを置く（利用者の指摘）。
            //
            // **スクロールしない1行にする。** 入力している間ずっと使うものなので、
            // 横にスクロールする記号のボタンの行に混ぜると、スクロールした先に隠れてしまうため
            // （利用者は、書式のボタンの列が2行になってもよいと判断した）。
            //
            // **並びは vim の h j k l（左・下・上・右）にそろえる。** 利用者の手が覚えている順のためである。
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
                    // **リストのボタンの隣に置く。** iPhone には Tab キーが無いため、階層を
                    // 深く・浅くする手段はこの2つのボタンになる（デスクトップ版の
                    // Tab / Shift+Tab と同じ。段落ではインデント／インデント解除）。
                    // 記号のボタンの行は横にスクロールするため、**関連するボタンの隣に置かないと
                    // スクロールした先に隠れる。** 一度に表示されるボタンは六つだけである。
                    mark("一段深く", "increase.indent") { hand.mark("in") }
                    mark("一段浅く", "decrease.indent") { hand.mark("out") }
                    Divider().frame(height: 20)
                    mark("太字", "bold") { hand.mark("bold") }
                    mark("斜体", "italic") { hand.mark("italic") }
                    mark("取り消し線", "strikethrough") { hand.mark("strike") }
                    mark("引用", "text.quote") { hand.mark("quote") }
                    // **コードブロック**（依頼 644 の続き）。引用の隣に置く。
                    // どちらも「このブロックの種類を変える」ボタンで、選択した
                    // 箇所に適用されるため。デスクトップ版の書式のボタンの列でも並びは同じ。
                    mark("コードブロック", "chevron.left.forwardslash.chevron.right") { hand.mark("fence") }
                    // **新しい段落は、このボタンで作る。** iPhone の Return は改行に
                    // した（利用者が決めた。「改行二回で段落」の方式は採らない）ため、
                    // 段落を分ける手段を別に置く必要がある。
                    mark("新しい段落", "text.insert") { hand.mark("para") }
                    Divider().frame(height: 20)
                    mark("画像", "photo", act: photo)
                    mark("表", "tablecells", act: table)
                    // **絵文字は1行目に置く。** 毎日の返事に使うもので、折りたたんだ
                    // 側に入れると、利用者が機能に気づかないため（依頼 418）。
                    //
                    // アイコンは SF Symbol の顔にする。書式のボタンの列はすべて1色の記号で
                    // 揃っており、ここだけ色の付いた 😀 を置くと、1つだけ浮いて見えるため
                    // （デスクトップ版の書式のボタンの列は文字のため、😀 そのものを置いている）。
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

    /// caret を動かすボタン1つ。**アイコンだけを表示する。** 4つ並ぶため、名前を付けると
    /// 1行に収まらない（意味は形で分かる）。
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

    /// 一つ戻す・やり直す。**「表示」でも「コード」でも同じ処理を使う**（desk が
    /// ノートの内容の履歴を持つ。`Desk.stepBack` を参照）。
    ///
    /// UIKit の取り消し機能は使わない。UIKit の取り消しは入力した文字の取り消しで、見出しや
    /// チェックボックスのように画面を作り直した箇所では履歴ごと消え、「表示」画面には
    /// そもそも反映されないため。同じ名前のボタンが2つあり、片方だけが動作する状態は、
    /// 利用者には区別できない。
    ///
    /// **戻す・やり直すはスクロールさせない。** 記号のボタンの行は横にスクロールするが、この
    /// 2つは続けてタップするものなので、端に固定して指の位置から動かない
    /// ようにする（デスクトップ版の「ほかの記号」のボタンと同じ考え方）。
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
    /// 画面の背景色。配色がある場合はその背景色、無い場合は透明（iOS の背景色）。
    private var paperColor: Color { Color(hex: chosen?.vars["--paper"] ?? "") ?? .clear }

    struct Fixing: Identifiable {
        let md: String
        var id: String { md }
    }

    /// **タップされたもの。** デスクトップ版は画面の中に吹き出しを表示するが、iPhone 版は iOS のダイアログで
    /// 確認する。画面の中に独自に描くと、キーボードや選択範囲のつまみと重なるため。
    struct Tapped: Identifiable {
        /// `fig`（図）・`pre`（枠）・`img`（画像）・`link`。
        let kind: String
        /// 図とコードブロックは元の文字列、リンクはリンク先。
        let at: String
        /// ファイルの行（前書きを含む）。リンクは -1。
        let line: Int
        var id: String { kind + "\u{1}" + at + "\u{1}" + String(line) }
    }

    /// その種類のダイアログが表示されているか。閉じたら `tapped` も空にする。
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

    /// 選ばれた大きさを、**ノートの文字に書く**（依頼 420）。
    ///
    /// タップして選択した結果が `![猫 w:200px](…)` という**入力できる文字**として残る。
    /// そのため、あとから記法で修正でき、amber の外でも読める（基本方針 1・`PAPER.ja.md` 六章）。
    ///
    /// 書き換えるのは**その1行だけ**とする。同じ画像を2回貼っている場合に、
    /// もう一方まで変えないため（`held.at` はタップされた画像の元の文字列）。
    private func size(_ width: String?) {
        guard let was = held?.at, !was.isEmpty else { return }
        do {
            let now = try store.sized(was, width: width)
            guard now != was else { return }
            tab.text = tab.text.replacingOccurrences(of: was, with: now)
        } catch { trouble = error.localizedDescription }
    }

    /// 絵文字を、いま入力している位置に挿入する（依頼 418）。
    ///
    /// **画面ごとに挿入の方法が違う。** 「表示」画面は `WKWebView` の中の caret、
    /// 「コード」画面は `UITextView` の選択範囲に挿入する。同じ文字を、それぞれの画面が
    /// 保持している位置に置く。
    private func putFace(_ ch: String) {
        // **ブロックではなく、文字として挿入する。** `Marks.block` はカーソルの前に文字があると改行する
        // ため、文の途中に絵文字を入れたい利用者には使えないため。
        if tab.reading { hand.put(ch) } else { put(Marks.insert(tab.text, tab.pick, ch)) }
    }

    /// コードブロックを「コード」の画面のその行で開く。**「表示」画面で修正できないものは、記号を表示して修正させる。**
    private func toCode(_ line: Int) {
        // **ダイアログが完全に閉じてから画面を切り替える。** 同じタイミングで画面を切り替えると、
        // SwiftUI はダイアログを閉じる処理の途中で下の view を作り直すことになり、
        // 切り替えたはずの画面が「表示」のまま残るため（タップしても何も起きないように
        // 見える）。次の実行サイクルに回すと、ダイアログが閉じてから切り替わる。
        DispatchQueue.main.async {
            tab.reading = false
            // **画面が切り替わってから行へ移動する。** 同じタイミングで行を渡すと、受け取る
            // 「コード」画面がまだ作成されておらず、先頭のまま止まるため。
            if line >= 0 { DispatchQueue.main.async { desk.jumping = line } }
        }
    }

    /// リンク先を外部のアプリで開く。**amber の中では開かない。** amber の中で開くと、
    /// ノートの画面へ戻る手段が無いため（デスクトップ版と同じ）。
    private func open(_ href: String) {
        guard let u = URL(string: href), u.scheme != nil,
              UIApplication.shared.canOpenURL(u) else {
            trouble = "この行き先は開けません: " + href
            return
        }
        UIApplication.shared.open(u)
    }

    /// ` ```mermaid ` の中身。
    private func fence(_ md: String) -> String {
        var lines = md.components(separatedBy: "\n")
        if lines.first?.hasPrefix("```") == true { lines.removeFirst() }
        if lines.last?.trimmingCharacters(in: .whitespaces).hasPrefix("```") == true {
            lines.removeLast()
        }
        return lines.joined(separator: "\n")
    }

    /// 目次で選択された見出しへ移動する。**編集画面ならその行へ、「表示」画面ならその見出しへ移動する**
    /// （デスクトップ版の `gotoHead` と同じ）。
    ///
    /// core の行番号は、前書きを含むファイルの行である。編集画面が持っているのは
    /// 本文だけのため、前書きの行数を引く。引き忘れると、前書きのある
    /// ノートでだけ数行ずれるため。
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

    /// 修正した図を、本文の中の元の場所へ戻す。
    ///
    /// **コードブロックごと置き換える。** 行番号で位置を決めると、前書きのあるノートでずれるため、
    /// 元の文字列そのものを探して置き換える。
    /// 同じ図が2つあるノートでは前のほうが置き換わるが、利用者が修正しているのは
    /// たいてい前のほうである。
    private func swapFence(_ whole: String, was: String, now: String) -> String {
        let from = "```mermaid\n" + was + "\n```"
        let to = "```mermaid\n" + now.trimmingCharacters(in: .whitespacesAndNewlines) + "\n```"
        if whole.contains(from) { return whole.replacingOccurrences(of: from, with: to) }
        // コードブロックの言語名が `mermaid` 以外（大文字など）で書かれていることがあるため、元の文字列でも探す。
        if whole.contains(was) { return whole.replacingOccurrences(of: was, with: now) }
        return whole
    }

    /// ロックの状態を表示する行（依頼 629）。誤って更新しないように、編集の前に操作を1つ挟む。
    /// **デスクトップ版と同じ2つの操作**（今だけ編集する／ロックをやめる）を置く。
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

    /// 同期で受け取った変更を知らせる行。**画面の上部に置く。** 「表示」でも「コード」でも
    /// 同じ変更が起きているため、片方の画面の中に置くと、画面を切り替えたときに
    /// 消えたように見える（デスクトップ版と同じ形・依頼 354）。
    ///
    /// 文言は「更新」に揃えてある。行とボタンで文言が異なると、同じことに
    /// 2つの名前が付くため。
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
            // **競合した箇所がある場合の表示**（依頼 501・デスクトップ版と同じ文言）。箇所の数と、選択のボタンを表示する。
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
                // **デスクトップ版と同じ画面を使う。** HTML を組み立てるのは core の `to_html`、
                // Markdown に書き戻すのは `gui/renderer.js` から切り出したコード（`paper.js`）である。
                // iPhone 版だけ参照のみの画面にすると、同じ名前の画面が2つの amber で別のものに
                // なるため。SwiftUI で書き直すと書き戻しの処理がもう1つでき、同じ
                // ノートが端末によって別の文字列として保存される。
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
                    // **書式のボタンの列は、「表示」画面にも表示する。** 入力できる画面なのに
                    // 記号を挿入する手段が無いと、`#` や `- [ ]` を覚えている利用者に
                    // しか使えないため。iPhone のキーボードには、それらの記号が表示されていない。
                    if reading { readMarks }
                }
                .background(paperColor)
                .sheet(isPresented: $choosing) {
                    Choosing(desk: desk, store: store, id: tab.id)
                }
                // **図の編集画面（`Studio`）はここで開く。** 図は「表示」画面の中にあり、修正した文字列を
                // 戻す先はこのノートの本文のため、ほかの画面を経由しない。
                .sheet(item: $fixingText) { f in
                    Studio(source: f.md) { now in
                        tab.text = swapFence(tab.text, was: fence(f.md), now: now)
                    }
                }
                // **直接編集できないブロックとリンクは、タップすると操作を確認する**（デスクトップ版の
                // 吹き出しと同じ項目・依頼 403）。タップできるものをタップして何も
                // 起きないと、利用者には壊れているのと区別できないため。
                //
                // **タップされたものの種類ごとに、別のダイアログを書く。** 1つのダイアログの
                // 中でボタンを組み替えるより、どれをタップすると何が並ぶかをコードから
                // 読み取りやすいため。種類は4つしかない。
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
                    // **原寸で見る**（依頼 637）。画像は画面の幅に合わせて表示するため、
                    // 文字の入ったスクリーンショットは縮小されて読めない。
                    // デスクトップ版と同じ操作（タップすると原寸で表示する）にする。
                    Button("原寸で見る") { peeking = picURL(held?.at ?? "") }
                    // **画像の大きさは、タップして選択できる**（依頼 420）。記法を
                    // 覚えていない利用者が、最も変更したい項目であるため。
                    // **説明文はタップして直せる**（依頼 806）。画像を表示できないときと読み上げのときに使われる。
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
                    // 数値は入力させない。数値を入力できる利用者は記法で書く（`![w:200px]`）。
                    // この画面を使うのは記法を使わない利用者のため、文言で選択させる。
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
            } else {
                VStack(spacing: 0) {
                    lockBand
                    band
                    Editor(pen: pen, text: $tab.text, pick: $tab.pick, editing: $writing)
                        .disabled(tab.locked && !tab.freed)
                    // キーボードが表示されている間だけ、書式のボタンの列を表示する。その間だけ
                    // 書式のボタンの列は*キーボードの上*にあり、それ以外では入力していない
                    // ページの下端に残り続けるため。
                    if writing { marks }
                }
            }
        }
        // **絵文字の一覧は、どちらの画面からも開ける**（依頼 418）。「表示」でも「コード」でも
        // 同じ一覧から同じ文字を挿入する。画面によってボタンが違うと、画面を切り替えた利用者が
        // ボタンを見失うため。
        //
        // 一覧は絵文字を選択しても閉じない。絵文字は続けて入力することが多く（「👍✨」）、
        // 1つ入れるたびに開き直させないため。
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
        // 目次で選択された見出しへ移動する。**受け取ったら空に戻す。** 値を残しておくと、
        // 画面を切り替えたときにもう一度移動するため。
        .onChange(of: desk.jumping) { _, line in
            guard let line else { return }
            jump(line)
            desk.jumping = nil
        }
    }

    // MARK: 「コード」画面の書式のボタンの列

    /// iPhone のキーボードでは探さないと入力できない Markdown の記号と、
    /// キーボードに無い4つのキー（矢印）。
    ///
    /// 2行で構成し、2行目は折りたたんである。1行目はノートでよく使う記号、
    /// 2行目は Markdown の記号だがあまり使わないものを置く。14 個のアイコンを
    /// 1行に並べると、毎回使う5つを見つけにくくなるため。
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
                        // **「コードブロック」の名前とアイコンは、「表示」画面の書式のボタンの列と同じにする**
                        // （デスクトップ版の依頼 618 と同じ名前）。行内の「コード」のボタンは置かない
                        // （デスクトップ版の依頼 215）。「コード」画面の切り替えのボタンと同じ名前になり、
                        // 同じ波括弧のアイコンのボタンが2つ並んで、タップするまで区別できなかったため。
                        // `</>` のアイコンは、「コード」画面の表示中はナビゲーションバーで使われていない。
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
            // 移動のボタンは独立した行の右側に置く。親指のある側で、記号のボタンから
            // 離してある。片方をタップしたつもりで、もう片方に当たらないようにするため。
            HStack(spacing: 6) {
                Button("閉じる") { writing = false }.font(.callout)
                Spacer(minLength: 0)
                // **UIKit の取り消し機能は使わない。** UIKit の取り消しは入力した文字の
                // 取り消しで、見出しやチェックボックスのように画面を作り直した箇所では履歴
                // ごと消え、「表示」画面には反映されないため。desk が
                // ノートの内容の履歴を持つ処理を使う（デスクトップ版と同じ理由・同じ持ち方）。
                mark("一つ戻す", "arrow.uturn.backward") { desk.stepBack(forward: false, store) }
                    .disabled(!desk.canStepBack)
                mark("やり直す", "arrow.uturn.forward") { desk.stepBack(forward: true, store) }
                    .disabled(!desk.canStepForward)
                Spacer().frame(width: 18)
                // **iPhone のキーボードに無い矢印キー。** vim の並び（左・下・上・右）にしてある。
                // 利用者が vim の並びに慣れているため。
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

    /// 書式のボタンの結果を core に訊いて入れる（`Marks.mark`）。core が断った場合は、理由を表示する。
    /// 通知せずに何も起きないボタンは、押下できるのに動作しないボタンと区別できないため。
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

    /// 編集はテキストビュー（`pen`）を経由して1回だけ行う。`Pen.apply` が、この編集を
    /// 取り消しの履歴に1回分として登録するため。
    private func put(_ e: Edit) {
        var text = tab.text
        var pick = tab.pick
        pen.apply(e, to: &text, pick: &pick)
        tab.text = text
        tab.pick = pick
    }

    /// 「表示」画面でタップされたチェックボックスを切り替える。
    ///
    /// 本文に直接書き込む。保存は、ほかの入力と同じように、少しあとで親の画面が行う。
    private func tick(_ b: Block) {
        guard b.line >= 0 else { return }
        do {
            // **ノート全体を渡す。チェックボックスの行番号は、ファイルの中の
            // 行番号であるため。** エディタが持っているのは本文だけで、
            // front matter はその上の行を使っている。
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
    /// **外部の URL は返さない。** 原寸で見る機能はファイルを表示するためのもので、
    /// ネットワークへアクセスする機能ではないため（デスクトップ版と同じ）。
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

/// 画像を原寸で表示する画面（依頼 637）。**縮小しない。** 縮小するなら、この画面を開く意味が無いため。
/// 画面からはみ出した部分は、スクロールして表示する。「画面に合わせる」をタップした場合だけ縮小する。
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

/// アプリのアイコン。図形を描かずに画像を読み込む。
///
/// アプリのアイコンをそのまま使う。ホーム画面のアイコンと一覧の上部のアイコンが
/// ずれないようにするため。
///
/// **現在は iPhone 版のどこからも呼び出していない**（一覧の上部のアイコンを、アプリの名前の
/// 文字に替えたため。アイコンと文字を並べると重複するため）。残してある理由は、画像
/// （`Mark.imageset`）がまだバンドルに入っており、デスクトップ版は空の画面で同じ画像を表示して
/// いるためである。
struct Mark: View {
    // **アプリのアイコンそのもの**を縮小して表示する。案2「琥珀の中の
    // Markdown」で、`packaging/amber_icon.py` が生成した 128px の画像である。
    //
    // 図形を `Path` で描かない。図形のコピーを複数の場所に持つと、`agree()` で
    // コピー同士が揃っているかを確認できても、アイコンと同じかは確認できないため。
    // アイコンを替えると、コピーだけが古い図形のまま残る。同じ画像を使えば、ずれは起きない。
    //
    // 配色の変更には追従させない（`Color.accentColor` を使わない）。
    // **ロゴは、どの配色でも同じ色で表示するものとするため。**
    var body: some View {
        Image("Mark")
            .resizable()
            .interpolation(.high)
            .aspectRatio(contentMode: .fit)
            .accessibilityHidden(true)
    }
}

/// 現在の場所を、フォルダの名前を並べたパンくずリストとして表示する。
///
/// **フォルダの名前だけでは、現在の場所を表せない。** 別々の場所に
/// ある「2026」という2つのフォルダは、一覧の上では区別できないため。
/// それぞれの名前は、その階層へ戻るボタンになっている。
struct Crumbs: View {
    /// ルートからのパス。ルート自身は `""`。
    let at: String
    let root: String
    /// 戻り先のパスを渡して呼ばれる。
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

    /// 現在の場所は本文の色、戻れる場所はアクセント色で表示する。
    /// 同じ色にすると、最後の名前もタップできるように見えるが、タップしても
    /// 何も起きないため。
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

/// すべてのフォルダを、そのままの構造で並べる。
///
/// 一覧は1階層ずつ表示する。フォルダを*使う*にはその方式が適しているが、
/// *全体を把握する*には適していない。この画面は、中に何があり、
/// どこまで深いのかを確認するために使う。
struct Tree: View {
    @ObservedObject var store: NotesStore
    let go: (String) -> Void
    /// この画面から新しいフォルダを作成する。**フォルダの選択と作成は、同じ目的の操作である。**
    /// 利用者は「フォルダへ移動したい」ときにこの画面を開き、無ければその場で作成するため。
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
                // インデントでフォルダの構造を表す。`allBooks` は既にすべての
                // フォルダを順に並べているため、パスの深さをそのまま行の
                // インデントの深さにする。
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
