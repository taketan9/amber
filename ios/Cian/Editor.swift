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

/// 編集の処理を、(本文, 選択範囲) → 編集 という形の関数としてまとめる。
///
/// View から切り離してあるため、どれも (本文, 選択範囲) → 編集 の単純な
/// 関数になる。Markdown のボタンが行う処理はこの形ですべて書けるうえ、
/// 試験から呼び出せる形でもある。
enum Marks {
    /// カーソルのある行を、`text` 上の範囲として返す。
    static func lineRange(_ text: String, _ pick: NSRange) -> NSRange {
        let s = text as NSString
        let at = min(max(0, pick.location), s.length)
        return s.lineRange(for: NSRange(location: at, length: 0))
    }

    /// カーソルのある行に `prefix` を付ける。既に付いていれば外す。
    /// 付け外しの切り替えにする。ボタンをタップし間違えた利用者は、
    /// もう一度同じボタンをタップして戻そうとするためである。
    static func line(_ text: String, _ pick: NSRange, _ prefix: String) -> Edit {
        let s = text as NSString
        let r = lineRange(text, pick)
        var row = s.substring(with: r)
        let end = row.hasSuffix("\n") ? "\n" : ""
        if !end.isEmpty { row.removeLast() }
        let out: String
        let shift: Int
        if row.hasPrefix(prefix) {
            out = String(row.dropFirst(prefix.count))
            shift = -(prefix as NSString).length
        } else {
            out = prefix + row
            shift = (prefix as NSString).length
        }
        return Edit(at: r, with: out + end,
                    then: NSRange(location: max(r.location, pick.location + shift), length: 0))
    }

    /// カーソルのある行の `#` を 1 つ深くする。3 つの次は無しに戻る。
    static func deepen(_ text: String, _ pick: NSRange) -> Edit {
        let s = text as NSString
        let r = lineRange(text, pick)
        var row = s.substring(with: r)
        let end = row.hasSuffix("\n") ? "\n" : ""
        if !end.isEmpty { row.removeLast() }
        let had = row.prefix(while: { $0 == "#" }).count
        var body = String(row.dropFirst(had))
        if body.hasPrefix(" ") { body.removeFirst() }
        let next = (had + 1) % 4
        let out = next == 0 ? body : String(repeating: "#", count: next) + " " + body
        let before = (row as NSString).length
        let after = (out as NSString).length
        return Edit(at: r, with: out + end,
                    then: NSRange(location: max(r.location, pick.location + after - before), length: 0))
    }

    /// 選択範囲を記号で囲む。選択が無ければ空の記号の対を置き、カーソルをその中に置く。
    static func wrap(_ text: String, _ pick: NSRange, _ mark: String) -> Edit {
        let s = text as NSString
        let n = (mark as NSString).length
        if pick.length > 0 {
            let inner = s.substring(with: pick)
            return Edit(at: pick, with: mark + inner + mark,
                        then: NSRange(location: pick.location + n, length: pick.length))
        }
        return Edit(at: pick, with: mark + mark,
                    then: NSRange(location: pick.location + n, length: 0))
    }

    /// カーソルのある行の下にブロックを挿入する。
    ///
    /// `caret` は、挿入したブロックの中のどこにカーソルを置くかを表す。たとえばコードの
    /// フェンスでは、後ろではなく中に置く。利用者はそこから入力を始めるためである。
    ///
    static func block(_ text: String, _ pick: NSRange, _ body: String, caret: Int? = nil) -> Edit {
        let s = text as NSString
        let r = lineRange(text, pick)
        var at = min(r.location + r.length, s.length)
        var insert = body
        // 最終行が改行で終わっていないノートでは、先頭に改行を追加する。
        // 追加しないと、ブロックがその行の末尾につながるためである。
        if at > 0, s.substring(with: NSRange(location: at - 1, length: 1)) != "\n" {
            insert = "\n" + insert
        }
        if at > s.length { at = s.length }
        let landing = caret ?? (insert as NSString).length
        return Edit(at: NSRange(location: at, length: 0), with: insert,
                    then: NSRange(location: at + landing, length: 0))
    }

    /// カーソル位置に文字列を入れる。選択があれば置き換える。
    static func insert(_ text: String, _ pick: NSRange, _ body: String) -> Edit {
        Edit(at: pick, with: body,
             then: NSRange(location: pick.location + (body as NSString).length, length: 0))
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
