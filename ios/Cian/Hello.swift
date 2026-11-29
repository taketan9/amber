import SwiftUI

/// **ようこそ画面**（依頼 654）。初めて amber を開いた利用者に、3 つの説明だけを表示する。
///
/// デスクトップ版の `#hello` と同じ 3 行の説明と、同じ操作にする。**文は本人が書いたものである。**
/// Markdown という語は 3 行目に一度だけ表示する。2 行目と 3 行目の両方に書くと、
/// 2 行目で利用者を身構えさせ、3 行目でそれを打ち消す形になるためである。
///
/// **タップできるものは 2 つだけにする。** 大きな「Google アカウント連携して始める」のボタンと、
/// 小さな文字のリンクである。3 つ目を追加すると「どれを選んでもよい」ように見え、
/// 同期の設定まで進んでもらう目的が果たせなくなるためである。
///
/// **サインインしない選択肢を必ず置く。** App Store の審査ガイドライン 5.1.1(v) は、
/// 主な機能に不要なサインインを強制することを禁じており、選択肢を置かないと審査に通らないためである。
struct Hello: View {
    /// ようこそ画面を表示したかを保存する UserDefaults のキー。**新しいキーは `amber.` で始める**
    /// （`cian.` で始まるキーは、変えると利用者の設定が消えるため残しているだけである）。
    static let greetedKey = "amber.greeted"

    /// ようこそ画面を表示したことがあるか。
    static var seen: Bool { UserDefaults.standard.bool(forKey: greetedKey) }

    @ObservedObject var sync: Syncing
    /// ようこそ画面を閉じたあとに呼び出す処理。サインインが完了したかどうかを渡す。
    var done: (Bool) -> Void

    @State private var busy = false
    @State private var said: String?

    /// デスクトップ版の `HELLO_SELL` と同じ 3 行。**デスクトップ版と iPhone 版で同じ文にする。**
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
                    // **説明は、見出しの下の行に表示する。** 見出しの末尾に続けると、
                    // 折り返しの位置が文の途中になり、読みにくいためである。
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
                    // **タップすると何が起きるかを、ボタンの文言に書く**（本人の決定）。
                    Text(busy ? "ブラウザで許可してください" : "Google アカウント連携して始める")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.borderedProminent)
                .disabled(busy)
                // **サインインしない選択肢は、文字のリンクにする**（本人の決定）。
                // ボタンにすると、どちらを選んでもよい二択に見えるためである。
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
                // **エラーは、消えない形で表示する**（デスクトップ版と同じ）。数秒で消える通知では、
                // 見逃した利用者には「タップしたのに何も起きない」ようにしか見えないためである。
                // **サインインの再試行は勧めない**（本人の決定）。同じ誘いを 2 回表示すると、利用者に嫌われるためである。
                said = "サインインできませんでした: " + error.localizedDescription
                busy = false
            }
        }
    }

    private func shut(_ signedIn: Bool) {
        // **表示したことは、画面を閉じた時点で保存する。** 開いた時点で保存すると、
        // 途中でアプリが終了した場合に、ようこそ画面が二度と表示されないためである。
        UserDefaults.standard.set(true, forKey: Self.greetedKey)
        done(signedIn)
    }
}
