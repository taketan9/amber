import SwiftUI
import UIKit

/// 「コード」画面の入力欄（`UITextView`）。SwiftUI の `TextEditor` と違い、カーソルの位置も受け取れる。
/// IME の変換中は、入力欄を書き換えず、本文にも反映しない。書き換えると、変換中の文字が消えるため。
struct Editor: UIViewRepresentable {
    /// 入力欄そのもの。UIKit でしかできない処理（取り消しと、
    /// カーソルを 1 行ずつ移動すること）のために保持する。
    let pen: Pen
    @Binding var text: String
    /// 選択範囲。単位は、`NSString` と同じ UTF-16 である。
    @Binding var pick: NSRange
    /// 入力欄にフォーカスがあるか。利用者がキーボードを閉じた場合も、入力欄の状態に合わせて変わる。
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
        // 自動修正と、大文字・引用符・ダッシュの自動変換を無効にする。
        // `- [ ]` や `](https://` などの記法が、入力と違う文字に変わるため。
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

/// 1回の置換の内容。`at` の範囲を `with` に置き換え、`then` にカーソルを置く。
/// 本文全体ではなく変更の範囲を渡し、書式のボタンの操作を1回分として取り消せるようにする。
struct Edit {
    let at: NSRange
    let with: String
    let then: NSRange
}

/// 「コード」画面の書式のボタンの操作を、編集（`Edit`）に変換する。記号の付け外しは core が決める。
/// core には位置でなく文字列を渡す。`NSRange` は UTF-16、core は文字の単位で数えるため（依頼 791）。
enum Marks {
    /// カーソルのある行を、`text` 上の範囲として返す（末尾の改行を含む）。
    static func lineRange(_ text: String, _ pick: NSRange) -> NSRange {
        let s = text as NSString
        let at = min(max(0, pick.location), s.length)
        return s.lineRange(for: NSRange(location: at, length: 0))
    }

    /// 選択範囲が掛かる行の全体を返す。末尾の改行は含めない。
    /// 範囲を選択していない場合は、カーソルのある行を返す（デスクトップ版の `applyMark` と同じ）。
    static func linesRange(_ text: String, _ pick: NSRange) -> NSRange {
        let s = text as NSString
        let from = min(max(0, pick.location), s.length)
        let to = min(from + max(0, pick.length), s.length)
        let first = s.lineRange(for: NSRange(location: from, length: 0)).location
        // 選択の末尾が行頭にある場合（前の行の改行まで選択した場合）は、末尾の行を含めない。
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

    /// `at` の位置が何行目か（0 から数える）を返す。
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

    /// `from` 行目から `to` 行目が注記の本文のすべてなら、ラベルの行の番号を返す（依頼 771）。
    /// 本文の行だけを core に渡すと、引用を外したときに、中身の無いラベルが残るため。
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

    /// 書式のボタンを1回タップした結果を、core の `mark` を呼び出して編集にする。
    /// `kind` が `wrap` の場合は選択した文字だけを、ほかの場合は行の全体を core に渡す。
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
            // 範囲を選択せずに記号で挟んだ場合は、続けて入力できるように、カーソルを記号のあいだに置く。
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

    /// 表と水平線を、カーソルのあるブロックの後ろに空行を挟んで入れる（依頼 772）。位置は core が決める。
    /// カーソルの位置に入れると、元の行が2つに分かれ、表も行の先頭から始まらないため。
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
            // カーソルが空行にある場合は、空行の位置に入れる。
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

    /// コードブロックや画像を、カーソルの位置に入れる（デスクトップ版の `putBlock` と同じ）。
    /// カーソルの前に文字がある場合は、先に改行する。コードブロックの記号は、行の先頭に必要なため。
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
/// 取り消しは UIKit の機能を使い、三本指のスワイプやシェイクによる取り消しと履歴を共用する。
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

    /// 編集を1回行い、取り消しの履歴に登録する。表示中の View が無い場合は、文字列だけを差し替える。
    /// `replace(_:withText:)` は使わない。スマート置換が適用され、表の `---` が別の記号に変わるため。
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

    /// 取り消しの1回分を登録する。取り消すと、ノート全体を編集前の内容と選択範囲に戻す。
    /// 取り消しの処理の中で逆向きの操作を登録し、やり直しもできるようにする。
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

    /// カーソルを上下左右に1つ移動する。iPhone のキーボードに、矢印キーが無いため。
    /// 上下の移動は、折り返しを含め、画面に表示された行の単位で行う。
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
