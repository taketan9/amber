import SwiftUI

/// ノートの構成要素1つ（段落・見出し・表など）を、画面で使う型にしたもの。
/// 行の種類は `amber_core::note` が判断し、iPhone 版では Markdown を解釈しない。
struct Block: Identifiable {
    let id = UUID()
    let kind: String
    let text: String
    let level: Int
    let n: Int
    let lang: String
    let alt: String
    let link: String
    /// チェックボックスの状態と、チェックボックスが書かれているノートの行番号。
    let done: Bool
    let line: Int
    /// 行を、色付きの部分と色無しの部分に分けたもの。分けるのは
    /// `amber_core::note::spans` のため、デスクトップ版も同じ分け方で描画する。
    let runs: [(String, String?)]
    /// 表のヘッダー、列ごとの寄せ方、本体の行。
    let head: [String]
    let align: [String]
    let rows: [[String]]
    /// `> [!NOTE]` のような注記の種類（GitHub の5種類のどれか）と、注記の中の段落。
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
        // セルの中の書式は、取り除かずに `text` のまま受け取る。
        // 取り除くには、iPhone 版にも Markdown の解釈処理が必要になるため。
        let cell = { (c: [String: Any]) in c["text"] as? String ?? "" }
        head = (o["head"] as? [[String: Any]] ?? []).map(cell)
        align = o["align"] as? [String] ?? []
        rows = (o["rows"] as? [[[String: Any]]] ?? []).map { $0.map(cell) }
        alert = o["alert"] as? String ?? ""
        body = (o["body"] as? [[String: Any]] ?? []).map(cell)
    }
}

// 「表示」画面は `Paper.swift` だけに置き、`Reading.swift` には `Block` だけを置く（依頼 609）。
// SwiftUI の `AttributedString(markdown:)` は、バックスラッシュの解釈がデスクトップ版と異なるため。
