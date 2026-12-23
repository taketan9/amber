import SwiftUI

@main
struct CianApp: App {
    // 通知を受け取る処理は、View を作成する前に設定する。
    // ロック画面で通知をタップすると、その通知はアプリの起動の途中で渡されるため、
    // あとから設定した delegate には一度も渡らないためである。
    init() { Ring.listen() }

    /// 外観の設定。ライト、ダーク、「OS に合わせる」の **3 つから選択する。**
    /// ライトとダークの 2 つだけにすると、一度選択したあとに「OS に合わせる」へ戻せなくなるため。
    @AppStorage("cian.look") private var look = Look.auto
    /// 文字の大きさの設定。**デスクトップ版と同じ設定を iPhone 版にも置く**（デスクトップ版は ⌘+ / ⌘−）。
    @AppStorage("amber.font") private var font = Size.system
    /// 配色の設定（依頼 499）。cian と同じ 21 種類から選択する。
    /// 空の場合は琥珀色の配色を使い、明暗は `look` に従う。
    @AppStorage("amber.palette") private var palette = ""
    private var chosen: Palette? { Palettes.named(palette) }

    var body: some Scene {
        WindowGroup {
            // **総ざらいの実行中は、通常の画面を表示しない**（依頼 448）。
            // 表示すると、一覧が自動で再読み込みし、試験が確認している状態が変わるため。
            content
                // **はじめの案内の重ね表示は、いちばん外側の View に付ける**（依頼 656）。
                // 案内の最後の手順は、移動した先（ノートの画面）の書式のボタンの列を指すため、
                // 一覧の View に付けると、その位置まで表示できないためである。
                .overlay(TourVeil())
                // **ほかのアプリから渡されたファイルを受け取る**（依頼 659）。
                // 「ファイル」アプリの「ほかのアプリで開く」や、共有シートから渡される。
                //
                // ここではファイルを受け取るだけである。ファイルを開くのは一覧の画面で、
                // 一覧の画面が `Guest` の状態を監視している。
                .onOpenURL { Guest.shared.take($0) }
                // **文字の大きさを選択していない場合は、iPhone の設定に従う。**
                // iPhone で文字を大きくしている利用者の設定を、amber が上書きしないためである。
                // 上書きすると、amber だけ文字が小さいままになる。
                .modifier(Sized(size: font))
                // 操作できる部品の色（tint）は、アプリ全体で `AccentColor` の 1 色にする。
                // 色は、利用者が操作できる部品を見分ける手がかりであり、
                // 画面ごとに色が異なると手がかりにならないためである。
                // 配色を選択しても tint は変えない（依頼 75・色は 1 つ、設定する場所も 1 か所）。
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

/// 文字の大きさ。**初期設定は「OS に合わせる」とする。**
/// iPhone で文字を大きくしている利用者の設定を、amber が通知せずに上書きしないためである。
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
    /// 「表示」画面（`WKWebView`）の文字の大きさ。**`WKWebView` は SwiftUI の段階を参照しない**
    /// ため、同じ割合の大きさを px で渡す。一覧だけが大きくなり本文が小さいままだと、
    /// 設定の変更が一部にしか反映されないためである。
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
