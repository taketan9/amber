import SwiftUI

/// 「マークダウンの書き方」の画面。項目はデスクトップ版と同じにする（`gui/screen/read.js` の `cmdSyntax`）。
/// 設定から開くため入力中の位置が無く、デスクトップ版と違って記号は挿入せず、説明だけを表示する。
struct Syntax: View {
    private static let rows: [(String, String, String)] = [
        ("見出し", "# 大きい見出し", "# から始める。## で一段小さく"),
        ("箇条書き", "- もの", "行の頭に - と空白"),
        ("番号つき", "1. ひとつめ", "1. 2. 3. と書く"),
        ("チェック", "- [ ] やること", "押してチェックできるようになります"),
        ("太字", "**ここが太字**", "前後を ** で挟む"),
        ("斜体", "*ここが斜体*", "前後を * で挟む"),
        ("取り消し線", "~~消す文字~~", "前後を ~~ で挟む"),
        ("コード", "`コード`", "前後を ` で挟む"),
        ("コードの枠", "```\nここに何行でも\n```", "``` の行で挟む"),
        ("リンク", "[リンクの文字](https://)", "角括弧が文字、丸括弧が行き先"),
        ("画像", "![説明](画像の場所)", "頭に ! を付けるとリンクではなく画像"),
        ("引用", "> 引用する文章", "行の頭に > と空白"),
        ("注記", "> [!NOTE]\n> 覚えておくこと", "NOTE / TIP / IMPORTANT / WARNING / CAUTION"),
        ("区切り線", "---", "ハイフン3 つだけの行"),
        ("表", "| a | b |\n|---|---|\n| 1 | 2 |", "縦棒で区切る"),
        ("図", "```mermaid\nflowchart LR\n  A --> B\n```", "mermaid の書き方で図になる"),
    ]

    var body: some View {
        List(Self.rows, id: \.0) { name, example, how in
            VStack(alignment: .leading, spacing: 4) {
                Text(name).font(.body.weight(.semibold))
                Text(example)
                    .font(.system(.footnote, design: .monospaced))
                    .foregroundStyle(.tint)
                    .textSelection(.enabled)
                Text(how).font(.caption).foregroundStyle(.secondary)
            }
            .padding(.vertical, 2)
        }
        .navigationTitle("マークダウンの書き方")
        .navigationBarTitleDisplayMode(.inline)
    }
}

/// 「amber について」の画面（デスクトップ版の `cmdAbout` と同じ項目）。
/// 不具合の連絡に必要な、画面の版・エンジンの版・ノートの保存場所を表示する。
struct About: View {
    let store: NotesStore?

    init(store: NotesStore? = nil) { self.store = store }

    private var app: String {
        let v = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "?"
        let b = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "?"
        return "ambər \(v) (\(b))"
    }

    private var engine: String {
        guard let out = try? Cian.call("version", [:]) else { return "（応答がありません）" }
        return "amber-server " + (out["amber"] as? String ?? "?")
    }

    /// アプリの名前を、ə だけを琥珀色にしたロゴの形で返す。
    /// ボタンの色と別に変えられるように、色は `AccentColor` ではなく `BrandSchwa` に定義する。
    private var plate: Text {
        Text("amb")
            + Text("ə").foregroundColor(Color("BrandSchwa"))
            + Text("r")
    }

    var body: some View {
        List {
            // アプリの名前と名前の意味を、版の数字より先に表示する。名前の意味は、メニューなどほかの画面には表示しない。
            Section {
                plate.font(.title.weight(.semibold))
                Text("Advanced Markdown Browser & Editor for Readability")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            Section {
                LabeledContent("画面", value: app)
                LabeledContent("エンジン", value: engine)
                LabeledContent("ノートの保存場所", value: store?.rootName ?? "（この画面からは見えません）")
            } footer: {
                Text("不具合を伝えるときは、この3 つを添えてください。")
            }
        }
        .navigationTitle("ambər について")
        .navigationBarTitleDisplayMode(.inline)
    }
}
