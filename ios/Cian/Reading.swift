import SwiftUI

/// ノートの構成要素 1 つを、描画できる形にしたものである。
///
/// どの行が見出し*である*かは `amber_core::note` が判断し、どう表示するかはここで決める。
/// 逆の分け方にすると、試験で確認できない iPhone 側に Markdown パーサーを
/// 置くことになるため。
struct Block: Identifiable {
    let id = UUID()
    let kind: String
    let text: String
    let level: Int
    let n: Int
    let lang: String
    let alt: String
    let link: String
    /// チェックボックスと、それが書かれているノートの行番号。
    let done: Bool
    let line: Int
    /// 行を、色付きの部分と色無しの部分に分けたもの。分けるのは
    /// `amber_core::note::spans` のため、デスクトップ版も同じ分け方で描画する。
    let runs: [(String, String?)]
    /// 表のヘッダー、列ごとの寄せ方、本体の行。
    let head: [String]
    let align: [String]
    let rows: [[String]]
    /// `> [!NOTE]` の注記。GitHub の 5 種類のうちのどれかと、その下の段落。
    let alert: String
    let body: [String]

    init(_ o: [String: Any]) {
        kind = o["kind"] as? String ?? "paragraph"
        text = o["text"] as? String ?? ""
        level = o["level"] as? Int ?? 0
        n = o["n"] as? Int ?? 0
        lang = o["lang"] as? String ?? ""
        alt = o["alt"] as? String ?? ""
        link = o["link"] as? String ?? ""
        done = o["done"] as? Bool ?? false
        line = o["line"] as? Int ?? -1
        runs = (o["runs"] as? [[String: Any]] ?? []).map {
            ($0["text"] as? String ?? "", $0["color"] as? String)
        }
        // セルの中の書式は `text` のまま受け取り、描画する際に解釈する。
        // ここで書式を取り除くと、iPhone 側に Markdown の解釈処理がもう 1 つ追加されるため。
        let cell = { (c: [String: Any]) in c["text"] as? String ?? "" }
        head = (o["head"] as? [[String: Any]] ?? []).map(cell)
        align = o["align"] as? [String] ?? []
        rows = (o["rows"] as? [[[String: Any]]] ?? []).map { $0.map(cell) }
        alert = o["alert"] as? String ?? ""
        body = (o["body"] as? [[String: Any]] ?? []).map(cell)
    }
}

// **このファイルには `Reading` の画面を置かない**（依頼 609）。
//
// 「表示」画面は `Paper.swift` の 1 つだけにする。`Paper.swift` は `core` の `to_html` を
// WKWebView で表示し、書き戻しはデスクトップ版と共有する処理（`paper.js`）で行う。
// `Reading` は SwiftUI で作った 2 つ目の表示処理で、**どこからも呼ばれて
// いなかった。** 残すと、iPhone に Markdown の表示処理がもう 1 つあるように見える。
// さらに `Reading` は `AttributedString(markdown:)` を使うため、
// **バックスラッシュの解釈がデスクトップ版と異なる。** 使われていない処理でも、
// 後で画面に接続すると、端末によって表示が異なる不具合になるため、取り除いた。
//
// このファイルに残すのは `Block` だけである。`Block` は `NotesStore.blocks(of:)` が
// core の結果から作成する型で、iPhone の画面で使う。
