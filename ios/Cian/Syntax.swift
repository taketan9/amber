import SwiftUI

/// iPhone 版の「マークダウンの書き方」の画面である。
///
/// **項目はデスクトップ版と同じにする**（`gui/screen/read.js` の `cmdSyntax`）。記号の説明が
/// 端末によって異なると、一方の端末で覚えた書き方が、もう一方の端末で通じないため。
///
/// iPhone では**入れる**のではなく**見せる**だけにした。デスクトップ版は、項目を選択すると
/// 入力中の位置に記号を挿入する。iPhone 版はこの画面を設定から開くため、
/// 戻る頃には入力していた位置を離れている。このため、iPhone 版は記号を挿入せず、
/// 説明の表示だけを行う。記号の入力は、ノートの画面の下にある書式のボタンの列から行う。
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

/// iPhone 版の「amber について」の画面である。
///
/// **不具合を伝える際に必要な 3 つの情報を表示する**（デスクトップ版の `cmdAbout` と同じ項目）。
/// 3 つとは、画面の版、エンジンの版、ノートの保存場所である。
/// これらが無いと、どちらの amber のどの版の不具合なのかが分からないため。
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

    /// **アプリの名前を、ロゴの形で表示する。iPhone 版でこの表示があるのは、この画面だけである。**
    ///
    /// シュワ（ə）だけを琥珀色にできるのは、この画面だけである。ホーム画面のアプリ名と、
    /// 「ファイル」アプリに表示されるフォルダ名は iOS が描画するため、色を指定できない。
    /// 色は、明るい背景では濃い琥珀色（#b5760f）、暗い背景では明るい琥珀色（#f0a52b）とする。
    /// この 2 色は、色のアセット `BrandSchwa` に定義してある。`AccentColor` とは別のアセットに
    /// した。`AccentColor` はアプリ全体のボタンの色のため、共用すると、この画面だけを
    /// 変えたい場合にボタンの色も変わるためである。
    private var plate: Text {
        Text("amb")
            + Text("ə").foregroundColor(Color("BrandSchwa"))
            + Text("r")
    }

    var body: some View {
        List {
            // **名前を先に、版の数字を後に表示する。** 画面を開いた際に、最初に名前が目に入るため。
            // 名前の意味（Advanced Markdown ...）は、メニューにもナビゲーションバーにも表示しない。
            // 一度読めば済む情報で、毎日開く場所に表示する必要が無いため
            // （設定に名前の欄を作らなかったのと同じ理由である）。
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
