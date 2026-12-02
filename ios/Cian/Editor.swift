import SwiftUI
import UIKit

/// 「コード」画面の入力欄と、**カーソルの位置**を扱う。
///
/// SwiftUI の `TextEditor` はカーソルの位置を返さない。このため、`TextEditor` を使うと、
/// 編集のボタン（たとえば「見出し」）は、どれもノートの最後の行に対して動作してしまう。
/// この View は、同じ入力欄（`UITextView`）から、カーソルの位置も受け取れるようにしたものである。
///
/// **変換中の文字は、本文として扱わない。** IME が変換している間
/// （`markedTextRange`）、入力欄には確定していない文字が入っている。
/// そこへ書き込むと変換が破棄され、入力の途中の語が消えるためである。
/// このため、変換が終わるまで、入力欄と本文の間で何も受け渡さない。
///
struct Editor: UIViewRepresentable {
    /// 入力欄そのもの。UIKit でしかできない処理（取り消しと、
    /// カーソルを 1 行ずつ移動すること）のために保持する。
    let pen: Pen
    @Binding var text: String
    /// 選択範囲。単位は UTF-16 である。`NSString` が数える単位であり、
    /// 以下のすべての編集の処理もその単位で書いてある。
    @Binding var pick: NSRange
    /// キーボードが表示されているか。この値は状態の報告であり、命令ではない。
    /// キーボードは、amber と関係のない理由でも閉じられるためである。
    @Binding var editing: Bool

    func makeUIView(context: Context) -> UITextView {
        let v = UITextView()
        v.delegate = context.coordinator
        v.font = .monospacedSystemFont(ofSize: UIFont.preferredFont(forTextStyle: .body).pointSize,
                                       weight: .regular)
        v.adjustsFontForContentSizeCategory = true
        v.backgroundColor = .clear
        v.textContainerInset = UIEdgeInsets(top: 8, left: 4, bottom: 8, right: 4)
        v.alwaysBounceVertical = true
        // 自動修正と自動の大文字化などを、すべて無効にする。ノートには `- [ ]` や
        // `](https://` のような記法を入力するため、自動で文字を変える機能は、
        // 利用者が意図して入力した文字を変えてしまうためである。
        v.autocorrectionType = .no
        v.autocapitalizationType = .none
        v.smartQuotesType = .no
        v.smartDashesType = .no
        v.text = text
        pen.view = v
        return v
    }

    func updateUIView(_ v: UITextView, context: Context) {
        // 変換中は、入力欄を一切変更しない。
        if v.markedTextRange != nil { return }
        if v.text != text {
            v.text = text
            v.selectedRange = clamp(pick, in: v.text)
        } else if v.selectedRange != pick {
            v.selectedRange = clamp(pick, in: v.text)
        }
        if editing, !v.isFirstResponder {
            v.becomeFirstResponder()
        } else if !editing, v.isFirstResponder {
            v.resignFirstResponder()
        }
    }

    private func clamp(_ r: NSRange, in s: String) -> NSRange {
        let n = (s as NSString).length
        let at = min(max(0, r.location), n)
        return NSRange(location: at, length: min(r.length, n - at))
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UITextViewDelegate {
        private let owner: Editor
        init(_ owner: Editor) { self.owner = owner }

        func textViewDidChange(_ v: UITextView) {
            guard v.markedTextRange == nil else { return }
            owner.text = v.text
            owner.pick = v.selectedRange
            owner.pen.refresh()
        }

        func textViewDidChangeSelection(_ v: UITextView) {
            guard v.markedTextRange == nil else { return }
            if owner.pick != v.selectedRange { owner.pick = v.selectedRange }
        }

        func textViewDidBeginEditing(_ v: UITextView) { owner.editing = true }
        func textViewDidEndEditing(_ v: UITextView) { owner.editing = false }
    }
}

/// 1 回の置換の内容。何を取り除き、何を入れ、カーソルをどこに置くかを表す。
///
/// **本文を丸ごと差し替えるのではなく、編集として渡す。** ノート全体を
/// 返す処理では「何が変わったか」の情報が失われ、UIKit の取り消しが
/// その変更を扱えない。その結果、「見出し」の操作を取り消せず、
/// 前後の入力だけが取り消されるためである。
struct Edit {
    let at: NSRange
    let with: String
    let then: NSRange
}

/// 「コード」画面の書式のボタンが行う編集を、(本文, 選択範囲) → 編集 という形の関数としてまとめる。
/// **どの記号を付けるか・外すかは core が決める**（`mark`・`blockEnd`。デスクトップ版の `applyMark`・
/// `putAfterBlock` と同じ操作）。ここで決めるのは、core に渡す範囲とカーソルの位置だけとする。
/// 記号の判断を iPhone 版にも書くと、同じボタンでもデスクトップ版と結果が異なるため（依頼 791）。
/// **core には位置ではなく文字列を渡す。** Swift の `NSRange` は UTF-16 の単位で数え、core は文字の単位で
/// 数えるため、絵文字が含まれると境目がずれるため。
enum Marks {
    /// カーソルのある行を、`text` 上の範囲として返す（末尾の改行を含む）。
    static func lineRange(_ text: String, _ pick: NSRange) -> NSRange {
        let s = text as NSString
        let at = min(max(0, pick.location), s.length)
        return s.lineRange(for: NSRange(location: at, length: 0))
    }

    /// 選択範囲が掛かる行の全体を返す。最初の行の行頭から、最後の行の行末まで（末尾の改行は含めない）。
    ///
    /// 行頭の記号と見出しは、範囲を選択していなくてもカーソルのある行を対象とするため
    /// （デスクトップ版の `applyMark` と同じ）。
    static func linesRange(_ text: String, _ pick: NSRange) -> NSRange {
        let s = text as NSString
        let from = min(max(0, pick.location), s.length)
        let to = min(from + max(0, pick.length), s.length)
        let first = s.lineRange(for: NSRange(location: from, length: 0)).location
        // 選択の末尾が行頭にある場合（前の行の改行まで選択した場合）は、その行を含めない。
        let lastAt = to > from && to > 0 && s.character(at: to - 1) == 0x0A ? to - 1 : to
        var end = NSMaxRange(s.lineRange(for: NSRange(location: lastAt, length: 0)))
        if end > first, end <= s.length, s.character(at: end - 1) == 0x0A { end -= 1 }
        return NSRange(location: first, length: max(0, end - first))
    }

    /// 本文を行に分け、各行の先頭の位置（UTF-16）を返す。
    private static func lineStarts(_ text: String) -> (lines: [String], starts: [Int]) {
        let lines = text.components(separatedBy: "\n")
        var starts: [Int] = []
        var at = 0
        for l in lines {
            starts.append(at)
            at += (l as NSString).length + 1
        }
        return (lines, starts)
    }

    /// `pick` の位置が何行目か（0 から数える）を返す。
    private static func lineIndex(_ text: String, _ at: Int) -> Int {
        let s = text as NSString
        let upto = s.substring(to: min(max(0, at), s.length))
        return upto.reduce(0) { $1 == "\n" ? $0 + 1 : $0 }
    }

    /// 注記のラベルの行（`> [!NOTE]`）か。
    private static func isLabel(_ l: String) -> Bool {
        l.range(of: #"^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$"#,
                options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// `from` 行目から `to` 行目（0 から数える）が注記の本文のすべてなら、ラベルの行の番号を返す（依頼 771）。
    ///
    /// 引用とチェックリストのボタンは注記を外す決まりで、本文の行だけを渡すと、中身の無い
    /// ラベルが残るため。ラベルを外すかどうかは core が決める（デスクトップ版の `alertTop` と同じ）。
    private static func alertTop(_ lines: [String], _ from: Int, _ to: Int) -> Int? {
        let quoted = { (n: Int) -> Bool in
            n >= 0 && n < lines.count && lines[n].range(of: #"^\s*>"#, options: .regularExpression) != nil
        }
        for n in from...to where !quoted(n) || isLabel(lines[n]) { return nil }
        if quoted(to + 1) { return nil }
        var n = from - 1
        while quoted(n) && !isLabel(lines[n]) { n -= 1 }
        return quoted(n) && isLabel(lines[n]) && n == from - 1 ? n : nil
    }

    /// 書式のボタンを1回タップした結果を、core の `mark` に訊いて編集にする。
    ///
    /// `kind` は core の `mark` と同じ（`wrap`・`line`・`heading`）。`wrap` は選択した文字だけを、
    /// それ以外は選択範囲が掛かる行の全体を core に渡す。
    static func mark(_ text: String, _ pick: NSRange, _ kind: String, _ with: String = "") throws -> Edit {
        let s = text as NSString
        var range = kind == "wrap" ? pick : linesRange(text, pick)
        if kind != "wrap" {
            let (lines, starts) = lineStarts(text)
            let from = lineIndex(text, range.location)
            let to = lineIndex(text, NSMaxRange(range))
            if let top = alertTop(lines, from, to) {
                range = NSRange(location: starts[top], length: NSMaxRange(range) - starts[top])
            }
        }
        let before = s.substring(with: range)
        let out = try Cian.call("mark", ["kind": kind, "with": with, "text": before])
        let after = out["text"] as? String ?? before
        let n = (after as NSString).length
        let then: NSRange
        if kind == "wrap" && pick.length == 0 {
            // 範囲を選択せずに記号で挟んだ場合は、カーソルを記号のあいだに置く。利用者はそこに入力するため。
            then = NSRange(location: range.location + (with as NSString).length, length: 0)
        } else if pick.length == 0 {
            // 選択していない場合は、行末からの距離を保ったまま、カーソルを置く。
            // 行頭の記号が増減しても、カーソルが入力していた文字の位置に残るようにするため。
            let back = NSMaxRange(range) - pick.location
            then = NSRange(location: max(range.location, range.location + n - back), length: 0)
        } else {
            // 選択していた場合は、置き換えた範囲を選択したままにする（デスクトップ版と同じ）。
            // もう一度タップすると記号を外せるようにするため。
            then = NSRange(location: range.location, length: n)
        }
        return Edit(at: range, with: after, then: then)
    }

    /// 「見出し」のボタン。タップするたびに `#` → `##` → `###` → 見出しなし、の順に変わる（依頼 81）。
    /// 深さの決まりは core の `marks::deepen` にある。
    static func deepen(_ text: String, _ pick: NSRange) throws -> Edit {
        try mark(text, pick, "heading")
    }

    /// 表と水平線を、カーソルのあるブロックの**後ろ**に入れる（依頼 772・デスクトップ版の `putAfterBlock` と同じ）。
    ///
    /// カーソルの位置に入れると、表は行の先頭から始まらないため表にならず、元の行も2つに分かれるため。
    /// どのブロックの後ろかは core が決める（`blockEnd`）。前後には空行を入れる。段落のすぐ下の
    /// `---` は、ほかのアプリでは前の行を見出しにするため。`caret` は `body` の先頭から数えた位置で、
    /// 省いた場合は `body` の末尾にカーソルを置く。
    static func afterBlock(_ text: String, _ pick: NSRange, _ body: String, caret: Int? = nil) throws -> Edit {
        let (lines, starts) = lineStarts(text)
        let line = lineIndex(text, pick.location)
        let got = try Cian.call("blockEnd", ["text": text, "line": line])
        let end = min(max(0, got["line"] as? Int ?? line), lines.count - 1)
        let blank = { (n: Int) -> Bool in
            n >= 0 && n < lines.count && lines[n].trimmingCharacters(in: .whitespaces).isEmpty
        }
        let there = { (n: Int) -> Bool in n >= 0 && n < lines.count && !blank(n) }
        let head: String
        let at: Int
        if blank(end) {
            // カーソルが空行にある場合は、その空行に入れる。
            head = there(end - 1) ? "\n" : ""
            at = starts[end]
        } else {
            head = "\n\n"
            at = starts[end] + (lines[end] as NSString).length
        }
        let tail = there(end + 1) ? "\n" : ""
        let land = at + (head as NSString).length + (caret ?? (body as NSString).length)
        return Edit(at: NSRange(location: at, length: 0), with: head + body + tail,
                    then: NSRange(location: land, length: 0))
    }

    /// ブロック（コードブロック・画像）をカーソルの位置に入れる（デスクトップ版の `putBlock` と同じ）。
    ///
    /// カーソルのある行のカーソルより前に文字がある場合は、先に改行する。` ``` ` は行の先頭に無いと
    /// コードブロックが始まらず、次の行を取り込んでしまうため。`caret` は `body` の先頭から数えた位置で、
    /// 省いた場合は `body` の末尾にカーソルを置く。
    static func block(_ text: String, _ pick: NSRange, _ body: String, caret: Int? = nil) -> Edit {
        let s = text as NSString
        let at = min(max(0, pick.location), s.length)
        let start = s.lineRange(for: NSRange(location: at, length: 0)).location
        let before = s.substring(with: NSRange(location: start, length: at - start))
        let head = before.trimmingCharacters(in: .whitespaces).isEmpty ? "" : "\n"
        let land = at + (head as NSString).length + (caret ?? (body as NSString).length)
        return Edit(at: NSRange(location: at, length: min(pick.length, s.length - at)), with: head + body,
                    then: NSRange(location: land, length: 0))
    }

    /// カーソル位置に文字列を入れる。選択があれば置き換える。`caret` は `body` の先頭から数えた位置。
    static func insert(_ text: String, _ pick: NSRange, _ body: String, caret: Int? = nil) -> Edit {
        Edit(at: pick, with: body,
             then: NSRange(location: pick.location + (caret ?? (body as NSString).length), length: 0))
    }
}

/// 入力欄を、View の外から操作するために保持する。
///
/// 取り消しは UIKit の機能を使う。三本指のスワイプやシェイクと同じ取り消しである。
/// Swift で取り消しを作り直すと、端末の動作と異なる 2 つ目の取り消しができるためである。
/// このため、編集の処理は本文の文字列を丸ごと差し替えるのではなく、
/// このクラスを通して入力欄に反映し、取り消しの履歴を登録する。
@MainActor
final class Pen: ObservableObject {
    weak var view: UITextView?
    @Published var canUndo = false
    @Published var canRedo = false

    func refresh() {
        canUndo = view?.undoManager?.canUndo ?? false
        canRedo = view?.undoManager?.canRedo ?? false
    }

    func undo() { view?.undoManager?.undo(); refresh() }
    func redo() { view?.undoManager?.redo(); refresh() }

    /// 編集を 1 回、端末の取り消しで扱える形で行う。
    ///
    /// **`replace(_:withText:)` ではなく text storage を通して書き込む。** `replace(_:withText:)` は
    /// キーボードの入力と同じ処理を通り、スマート置換が適用される。その結果、表の
    /// `| --- |` が `| — |`（emダッシュ）になり、表として読めなくなるためである。
    /// text storage へ書き込めばスマート置換は適用されない。取り消しの履歴は、UIKit ではなく
    /// ここで登録する。
    ///
    /// 表示中の View が無い場合は、文字列を直接差し替える。View が無い場面で
    /// 通知せずに何も起きない編集は、取り消せない編集よりも問題が大きいためである。
    func apply(_ e: Edit, to text: inout String, pick: inout NSRange) {
        guard let v = view else {
            let s = text as NSString
            text = s.replacingCharacters(in: e.at, with: e.with)
            pick = clamp(e.then, in: text)
            return
        }
        let was = v.text ?? ""
        let wasPick = v.selectedRange
        v.textStorage.replaceCharacters(in: e.at, with: e.with)
        v.selectedRange = clamp(e.then, in: v.text)
        remember(v, was, wasPick)
        text = v.text
        pick = v.selectedRange
        refresh()
    }

    /// 取り消しの 1 回分を登録する。取り消すと、ノート全体を編集前の内容に戻す。
    ///
    /// 単位を大きくしているのは意図的である。ボタンを 1 回タップしたことは 1 つの操作であり、
    /// 表の半分だけを取り消したい利用者はいないためである。取り消しの処理の中で逆向きの操作を
    /// 登録しておくと、やり直しができるようになる。
    private func remember(_ v: UITextView, _ was: String, _ pick: NSRange) {
        v.undoManager?.registerUndo(withTarget: v) { [weak self] tv in
            let now = tv.text ?? ""
            let nowPick = tv.selectedRange
            tv.text = was
            tv.selectedRange = self?.clamp(pick, in: was) ?? NSRange(location: 0, length: 0)
            self?.remember(tv, now, nowPick)
            tv.delegate?.textViewDidChange?(tv)
        }
    }

    /// カーソルを 1 つ移動する。**iPhone のキーボードに無い矢印キーの代わりである。**
    /// 矢印キーが無いと、iPhone で 1 行より長い文章を編集しにくいためである。上下の移動は
    /// `.layout` の方向の移動であり、折り返しも含めて*画面に表示されたとおりの*行に従う。
    func step(_ way: UITextLayoutDirection) {
        guard let v = view, let from = v.selectedTextRange?.start else { return }
        guard let to = v.position(from: from, in: way, offset: 1) else { return }
        v.selectedTextRange = v.textRange(from: to, to: to)
    }

    private func range(_ v: UITextView, _ r: NSRange) -> UITextRange? {
        guard let a = v.position(from: v.beginningOfDocument, offset: r.location),
              let b = v.position(from: a, offset: r.length) else { return nil }
        return v.textRange(from: a, to: b)
    }

    private func clamp(_ r: NSRange, in s: String) -> NSRange {
        let n = (s as NSString).length
        let at = min(max(0, r.location), n)
        return NSRange(location: at, length: min(r.length, n - at))
    }
}
