import SwiftUI

/// ようこそ画面（依頼 654）。初めて amber を開いた利用者に、3つの説明と2つの選択肢を表示する。
/// 詳しい説明: docs/source-notes.ja.md
struct Hello: View {
    /// ようこそ画面を表示したかを保存する UserDefaults のキー。
    static let greetedKey = "amber.greeted"

    /// ようこそ画面を表示したことがあるか。
    static var seen: Bool { UserDefaults.standard.bool(forKey: greetedKey) }

    @ObservedObject var sync: Syncing
    /// ようこそ画面を閉じたあとに呼び出す処理。サインインが完了したかどうかを渡す。
    var done: (Bool) -> Void

    @State private var busy = false
    @State private var said: String?

    /// 説明の3行。デスクトップ版の `HELLO_SELL` と一致させる。
    private static let sell: [(String, String)] = [
        ("家族やグループと、同じカレンダーを。", "予定表を共有できます。"),
        ("家族やグループと、同じノートを。", "買い物リストや旅行表など共有できます。"),
        ("プロの使うマークダウンで、美しく。", "ボタンを押すだけで簡単にマークダウンを記載できます。"),
    ]

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            Spacer(minLength: 0)
            (Text("amb")
                + Text("ə").foregroundColor(Color("BrandSchwa"))
                + Text("r")
                + Text(" へようこそ"))
                .font(.largeTitle.weight(.bold))
                .accessibilityLabel("ambər へようこそ")
            VStack(alignment: .leading, spacing: 15) {
                ForEach(Self.sell, id: \.0) { head, rest in
                    // 説明は、見出しの下の行に表示する。見出しに続けると、文の途中で折り返され、読みにくいため。
                    VStack(alignment: .leading, spacing: 3) {
                        Text(head).font(.callout.weight(.semibold))
                        Text(rest).font(.callout).foregroundStyle(.secondary)
                    }
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
            if let said {
                Text(said).font(.footnote).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            VStack(spacing: 14) {
                Button {
                    start()
                } label: {
                    // ボタンの文言には、タップしたときに起きることを書く（文言は利用者が決めた）。
                    Text(busy ? "ブラウザで許可してください" : "Google アカウント連携して始める")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .disabled(busy)
                // サインインしない選択肢は、文字のリンクにする（利用者の決定）。
                // 同じ形のボタンにすると、2つの選択肢が同じ程度に勧められているように見えるため。
                Button("いまはアカウント連携しない") { shut(false) }
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .disabled(busy)
            }
        }
        .padding(.horizontal, 26)
        .padding(.bottom, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .background(Color(.systemBackground))
        .interactiveDismissDisabled()
    }

    private func start() {
        busy = true
        Task {
            do {
                _ = try await sync.signIn()
                shut(true)
            } catch {
                // エラーは、数秒で消える通知ではなく、画面に残る文字で表示する（デスクトップ版と同じ）。
                // サインインの再試行は勧めない（利用者の決定）。
                said = "サインインできませんでした: " + error.localizedDescription
                busy = false
            }
        }
    }

    private func shut(_ signedIn: Bool) {
        // 表示したことは、画面を閉じた時点で保存する。
        // 開いた時点で保存すると、途中でアプリが終了した場合に、ようこそ画面が二度と表示されないため。
        UserDefaults.standard.set(true, forKey: Self.greetedKey)
        done(signedIn)
    }
}
