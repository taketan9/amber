import SwiftUI

/// はじめの案内（依頼 656）。初めて amber を開いた利用者に、一覧とノートの画面の使い方を5つの手順で示す。
/// 詳しい説明: docs/source-notes.ja.md
@MainActor
final class Tour: ObservableObject {
    static let shared = Tour()

    /// 案内を表示したかを保存する UserDefaults のキー。
    static let touredKey = "amber.toured"
    static var seen: Bool { UserDefaults.standard.bool(forKey: touredKey) }

    struct Step {
        /// 案内が指す場所の名前。`nil` の場合は、案内を画面の中央に表示する。
        let at: String?
        let say: String
        /// 会社向けのビルドでも表示するか（会社向けのビルドでは共有の機能を無効にしている・依頼 602）。
        let office: Bool
        /// 案内の前にノートを開く手順かどうか。
        let opens: Bool

        init(at: String?, say: String, office: Bool = true, opens: Bool = false) {
            self.at = at
            self.say = say
            self.office = office
            self.opens = opens
        }
    }

    /// 案内の手順。文は利用者が決めたもので、デスクトップ版の `TOUR` と一致させる。
    /// 3つ目は場所を指さず、中央に表示する。共有の項目は、初めての利用者の一覧に表示されないため。
    static let steps: [Step] = [
        Step(at: "cal", say: "予定表はここから。"),
        Step(at: "new", say: "ノートはここから。"),
        Step(at: nil,
             say: "家族との買い物リストや、メモの共有に便利です。\nMarkdownの記法を知らなくても、ボタンでかんたんに書けます。",
             office: false),
        Step(at: "book", say: "フォルダとタグで整理できます。"),
        Step(at: "marks", say: "見出し、表、チェックなど、ここから押すだけ。", opens: true),
    ]

    @Published private(set) var on = false
    @Published private(set) var n = 0
    /// 最後の手順のために、ノートを開く必要があることを表す。一覧の画面が監視し、ノートを開く。
    @Published private(set) var wantsNote = false

    /// 開いたノートが表示されるのを待っている状態か。待っている間は、案内の重ね表示を出さない。
    /// 「表示」画面は最初の描画まで少し時間がかかり、何も無い場所を枠で囲むことになるため。
    @Published private(set) var waiting = false

    /// ノートが開いたことを受け取る。少し待ってから、案内の重ね表示を出す。
    func opened() {
        guard on, waiting else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) { [weak self] in
            self?.waiting = false
        }
    }

    private(set) var plan: [Step] = []

    /// 案内が指す場所の位置（画面全体の座標）。動いた場合は `moved` を更新して描き直す。
    /// View の作成の途中で書き込むため、`@Published` にすると SwiftUI の警告が出る。
    private(set) var frames: [String: CGRect] = [:]

    /// 指している場所が動いた回数。値が変わると、枠を新しい位置に描き直す。
    /// 一覧の上に行が追加されて場所が下がった場合に、枠が元の位置に残らないようにするため。
    @Published private(set) var moved = 0

    /// 案内が指す場所の位置を保存する。位置が変わっていた場合は、次の描画で描き直す。
    func note(_ name: String, _ rect: CGRect?) {
        if let rect {
            if frames[name] == rect { return }
            frames[name] = rect
        } else {
            if frames[name] == nil { return }
            frames[name] = nil
        }
        guard on, step?.at == name else { return }
        // View の作成が終わってから更新する。
        // 作成の途中で `@Published` を変更すると、「表示の更新中に状態を変更した」という警告が出るため。
        DispatchQueue.main.async { [weak self] in self?.moved += 1 }
    }

    var step: Step? { plan.indices.contains(n) ? plan[n] : nil }
    var count: Int { plan.count }

    /// 現在の手順が指している場所の枠。無ければ `nil` を返す（案内を中央に表示する）。
    func frame() -> CGRect? {
        guard let at = step?.at else { return nil }
        return frames[at]
    }

    /// 案内を最初の手順から表示する。`office` が true の場合は、`office` 用でない手順を除く。
    /// 表示する手順が1つも無い場合は、案内を表示済みとして記録する。
    func start(office: Bool, forced: Bool) {
        guard !on else { return }
        // ほかのアプリから渡されたファイルを開いている場合は、案内を表示しない（依頼 659）。
        guard !Guest.shared.on else { return }
        plan = Self.steps.filter { $0.office || !office }
        guard !plan.isEmpty else {
            UserDefaults.standard.set(true, forKey: Self.touredKey)
            return
        }
        n = 0
        on = true
        waiting = plan[0].opens
        wantsNote = plan[0].opens
    }

    /// 次の手順へ進む。最後の手順の場合は、案内を終了する。
    func next() {
        guard on else { return }
        var i = n + 1
        // 指す場所が無くなった手順は飛ばす（位置を書き込んでいない画面があるため）。
        while i < plan.count, let at = plan[i].at, frames[at] == nil, !plan[i].opens {
            i += 1
        }
        if i >= plan.count { shut(); return }
        n = i
        waiting = plan[i].opens
        wantsNote = plan[i].opens
    }

    /// 案内を中止または終了し、案内を表示したことを保存する。
    func shut() {
        guard on else { return }
        on = false
        wantsNote = false
        waiting = false
        UserDefaults.standard.set(true, forKey: Self.touredKey)
    }
}

/// 案内が指す場所に名前を付ける。位置は画面全体の座標で保存する。
struct TourAnchor: ViewModifier {
    let name: String

    func body(content: Content) -> some View {
        content.background(
            GeometryReader { g in
                Color.clear
                    .onAppear { Tour.shared.note(name, g.frame(in: .global)) }
                    .onChange(of: g.frame(in: .global)) { _, now in
                        Tour.shared.note(name, now)
                    }
                    .onDisappear { Tour.shared.note(name, nil) }
            }
        )
    }
}

extension View {
    /// はじめの案内が指す場所として登録する（依頼 656）。
    func tourAnchor(_ name: String) -> some View { modifier(TourAnchor(name: name)) }
}

/// 案内の状態を監視して一覧の画面に伝える、2つの `onChange` をまとめた ViewModifier。
/// `ContentView` の本体に追加すると、Swift の型検査が時間内に終わらず、ビルドに失敗するため。
struct TourHooks: ViewModifier {
    @ObservedObject var tour = Tour.shared
    /// 最後の手順のために、サンプルのノートを 1 件開く処理。
    let openSample: () -> Void
    /// 案内が終わったあとに行う処理。通知の許可を求めるために使う（依頼 654）。
    let afterTour: () -> Void

    func body(content: Content) -> some View {
        content
            .onChange(of: tour.on) { was, now in
                if was, !now { afterTour() }
            }
            .onChange(of: tour.wantsNote) { _, want in
                if want { openSample() }
            }
    }
}

/// 案内の重ね表示。移動した先の画面にも表示するため、アプリの最も外側の View に付ける。
struct TourVeil: View {
    @ObservedObject var tour = Tour.shared

    var body: some View {
        // `ignoresSafeArea` は外側に付け、位置を測る枠と描画する枠を、どちらも画面全体にする。
        // 内側だけに付けると、2つの枠の基準がセーフエリアの分だけ異なり、枠が 60pt ほど上にずれるため。
        GeometryReader { screen in
            if tour.on, !tour.waiting, let step = tour.step {
                // 指す場所は画面全体の座標で保存してあるため、重ね表示の座標に変換する。
                let mine = screen.frame(in: .global)
                let hole = tour.frame().map {
                    $0.offsetBy(dx: -mine.minX, dy: -mine.minY).insetBy(dx: -4, dy: -4)
                }
                ZStack(alignment: .topLeading) {
                    // 暗い背景は、指す場所の上下左右に置く4つの四角形で作る。
                    // `blendMode` で切り抜く方法は、端末と外観（ライト・ダーク）によって表示が変わるため。
                    shade(hole, screen.size)
                    if let hole {
                        RoundedRectangle(cornerRadius: 10)
                            .strokeBorder(Color.accentColor, lineWidth: 2)
                            .frame(width: hole.width, height: hole.height)
                            .position(x: hole.midX, y: hole.midY)
                            .allowsHitTesting(false)
                    }
                    bubble(step)
                        .frame(width: min(300, screen.size.width - 40))
                        .position(spot(hole, screen.size))
                }
                // 案内の後ろの画面をタップできないようにする。案内は「次へ」をタップしたときだけ進む。
                .contentShape(Rectangle())
                .onTapGesture {}
            }
        }
        .ignoresSafeArea()
    }

    /// 暗い背景。指す場所のまわりを 4 枚の四角形で囲む。指す場所が無ければ、画面全体を覆う。
    @ViewBuilder
    private func shade(_ hole: CGRect?, _ size: CGSize) -> some View {
        let ink = Color.black.opacity(0.5)
        if let h = hole {
            ZStack(alignment: .topLeading) {
                ink.frame(width: size.width, height: max(0, h.minY)).position(
                    x: size.width / 2, y: max(0, h.minY) / 2)
                ink.frame(width: size.width, height: max(0, size.height - h.maxY)).position(
                    x: size.width / 2, y: (h.maxY + size.height) / 2)
                ink.frame(width: max(0, h.minX), height: h.height).position(
                    x: max(0, h.minX) / 2, y: h.midY)
                ink.frame(width: max(0, size.width - h.maxX), height: h.height).position(
                    x: (h.maxX + size.width) / 2, y: h.midY)
            }
        } else {
            ink
        }
    }

    private func bubble(_ step: Tour.Step) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(step.say).font(.callout).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 10) {
                Text("\(tour.n + 1) / \(tour.count)").font(.caption2).foregroundStyle(.secondary)
                Spacer(minLength: 0)
                // 「やめる」は、どの手順でも表示する。指す場所が分からない利用者も、案内を終了できるようにするため。
                Button("やめる") { tour.shut() }
                    .font(.caption).foregroundStyle(.secondary)
                Button(tour.n == tour.count - 1 ? "はじめる" : "次へ") { tour.next() }
                    .font(.footnote.weight(.semibold))
                    .buttonStyle(.borderedProminent).controlSize(.small)
            }
        }
        .padding(13)
        .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 13))
        .shadow(color: .black.opacity(0.28), radius: 14, y: 6)
    }

    /// 案内の文を表示する位置を返す。指す場所の下に置き、入らない場合は上に置く。
    /// 画面からはみ出す場合は、画面の内側に収める。
    private func spot(_ hole: CGRect?, _ size: CGSize) -> CGPoint {
        let w = min(300, size.width - 40)
        guard let hole else { return CGPoint(x: size.width / 2, y: size.height / 2) }
        let h: CGFloat = 130
        var y = hole.maxY + 14 + h / 2
        if y + h / 2 > size.height - 20 { y = hole.minY - 14 - h / 2 }
        y = min(max(y, h / 2 + 20), size.height - h / 2 - 20)
        let x = min(max(hole.midX, w / 2 + 16), size.width - w / 2 - 16)
        return CGPoint(x: x, y: y)
    }
}
