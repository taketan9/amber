import SwiftUI

@main
struct CianApp: App {
    // 通知を受け取る処理は、View を作成する前に設定する。
    // 通知のタップで起動した場合、タップされた通知は起動の途中で渡されるため。
    init() { Ring.listen() }

    /// 外観の設定。ライト・ダーク・「OS に合わせる」から選択する。
    @AppStorage("cian.look") private var look = Look.auto
    /// 文字の大きさの設定。デスクトップ版の ⌘+ / ⌘− と同じ設定である。
    @AppStorage("amber.font") private var font = Size.system
    /// 配色の設定（依頼 499）。cian と同じ 21 種類から選択する。
    /// 空の場合は琥珀色の配色を使い、明暗は `look` に従う。
    @AppStorage("amber.palette") private var palette = ""
    private var chosen: Palette? { Palettes.named(palette) }

    var body: some Scene {
        WindowGroup {
            // 総ざらいの実行中は、通常の画面を表示しない（依頼 448）。
            // 一覧が自動で再読み込みし、総ざらいが確認している状態が変わるため。
            content
                // はじめの案内の重ね表示は、最も外側の View に付ける（依頼 656）。
                // 案内の最後の手順はノートの画面を指し、一覧の View に付けると表示できないため。
                .overlay(TourVeil())
                // 「ファイル」アプリや共有シートから渡されたファイルを受け取る（依頼 659）。
                // ファイルを開くのは、`Guest` の状態を監視している一覧の画面である。
                .onOpenURL { Guest.shared.take($0) }
                // 文字の大きさを選択していない場合は、iPhone の設定に従う。
                .modifier(Sized(size: font))
                // 操作できる部品の色は、アプリ全体で `AccentColor` の1色にする（依頼 75）。
                // 配色を選択しても変えない。色が画面ごとに異なると、操作できる部品を見分けにくいため。
                .tint(Color("AccentColor"))
                .preferredColorScheme(chosen.map { $0.light ? ColorScheme.light : .dark } ?? look.scheme)
        }
    }

    @ViewBuilder private var content: some View {
        #if DEBUG
        if Walk.asked {
            Color.clear.task { WalkGuard.start(); await Walk.run() }
        } else {
            ContentView()
        }
        #else
        ContentView()
        #endif
    }
}

/// 文字の大きさ。初期設定は「OS に合わせる」とし、iPhone の文字の大きさの設定に従う。
enum Size: String, CaseIterable, Identifiable {
    case small, system, big, bigger, biggest
    var id: String { rawValue }
    var label: String {
        switch self {
        case .small: return "小さめ"
        case .system: return "OS に合わせる"
        case .big: return "大きめ"
        case .bigger: return "もっと大きく"
        case .biggest: return "いちばん大きく"
        }
    }
    /// SwiftUI の文字の大きさの段階。`nil` は変更しないことを表す（iPhone の設定のまま）。
    var step: DynamicTypeSize? {
        switch self {
        case .small: return .small
        case .system: return nil
        case .big: return .xLarge
        case .bigger: return .xxLarge
        case .biggest: return .xxxLarge
        }
    }
    /// 「表示」画面（`WKWebView`）の文字の大きさを、一覧と同じ比率の px で返す。
    /// `WKWebView` には、SwiftUI の文字の大きさの設定が反映されないため。
    var px: Int {
        switch self {
        case .small: return 15
        case .system: return 17
        case .big: return 19
        case .bigger: return 21
        case .biggest: return 24
        }
    }
}

/// 文字の大きさの段階を選択している場合だけ、文字の大きさを差し替える ViewModifier。
struct Sized: ViewModifier {
    let size: Size
    func body(content: Content) -> some View {
        if let step = size.step { content.dynamicTypeSize(step) } else { content }
    }
}

/// アプリの外観（ライト・ダーク・OS に合わせる）。
enum Look: String, CaseIterable, Identifiable {
    case auto, light, dark
    var id: String { rawValue }
    var label: String {
        switch self {
        case .auto: return "OS に合わせる"
        case .light: return "ライト"
        case .dark: return "ダーク"
        }
    }
    var scheme: ColorScheme? {
        switch self {
        case .auto: return nil
        case .light: return .light
        case .dark: return .dark
        }
    }
}
