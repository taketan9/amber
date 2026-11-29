import SwiftUI
import UniformTypeIdentifiers

/// 設定の画面である。ノートの保存場所と、インポート・エクスポートなどの操作をまとめる。
///
/// フォルダのボタンをタップした際に、OS のファイルの選択画面をすぐには開かない。
/// 利用者が知りたいのは「ファイルを探す」ことではなく「ノートがどこにあるか、
/// 移動するかもしれない」ことであるためである。このため、まず保存場所を表示し、
/// ファイルの選択画面は、その場所に対してできる操作の 1 つとして表示する。
struct Where: View {
    @ObservedObject var store: NotesStore
    /// 保存ディレクトリの場所を選択する画面を、このシートが閉じたあとで開く。
    /// 引数が `nil` の場合は保存ディレクトリの追加、それ以外はその id の保存ディレクトリの場所の変更である。
    ///
    /// **シートの中からはファイルの選択画面を開けない。** シートの上にシートを
    /// 重ねることになり、通知なく何も起きないためである。
    /// このため、このシートを先に閉じ、その下の画面がファイルの選択画面を開く。
    let choose: (String?) -> Void
    let bringIn: () -> Void
    /// ほかの場所の .md を一時的に開く（依頼 517・デスクトップ版の ⌘O）。
    let openOutside: () -> Void
    let restore: () -> Void
    /// Web のページを取得し、1 件のノートにする（依頼 421 の乙）。
    ///
    /// **タイトルはページのタイトル、本文はページの本文だけ、取り込み元の URL は本文の最後に文字で書く。**
    /// 判断はすべて `Clipping` と core が行い、ここは画面と処理をつなぐだけである。
    private func clip() {
        guard let url = Clipping.reach(clipUrl) else {
            trouble = "URL の形になっていません"
            return
        }
        clipBusy = true
        Task { @MainActor in
            defer { clipBusy = false }
            let hand = Clipping()
            await hand.warm()
            do {
                let got = try await hand.clip(url)
                let name = got.title.isEmpty ? url.host ?? "インポート" : got.title
                guard let made = try store.make(titled: name) else {
                    trouble = "ノートを作れません"
                    return
                }
                let read = try Cian.call("read", ["path": made.path])
                let head = try store.split(read["text"] as? String ?? "").0
                _ = try store.save(made, text: head + "\n" + got.body,
                                   stamp: read["stamp"] as? String ?? "")
                store.reload()
                clipDone = name
            } catch {
                trouble = error.localizedDescription
            }
        }
    }

    /// **URL を入力するシート**（依頼 442 の丙）。
    ///
    /// ダイアログ（`alert`）ではなくシートにする。**ペーストのボタンを置けるのは
    /// シートだけ**であるためである。amber がクリップボードを読み取ると、iOS が毎回
    /// 「ペーストしてよいか」を利用者に確認する。しかし、**利用者がペーストのボタンをタップした
    /// こと自体が許可として扱われる**ため、確認は表示されない（iOS がそのために
    /// 用意したボタンである）。
    ///
    /// ボタンに表示される文字（「ペースト」）は iOS が決めるもので、amber からは
    /// 変更できない。このため、何をするボタンかは下の 1 行で説明する。
    @ViewBuilder private var clipSheet: some View {
        NavigationStack {
            Form {
                Section("URL を入力する") {
                    TextField("https://…", text: $clipUrl)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                }
                Section {
                    PasteButton(payloadType: String.self) { got in
                        guard let text = got.first,
                              let url = Clipping.reach(text) else { return }
                        clipUrl = url.absoluteString
                    }
                    .labelStyle(.titleAndIcon)
                    .frame(maxWidth: .infinity)
                } footer: {
                    Text("クリップボードの URL を貼り付ける")
                }
                Section {
                    Text("ページの本文だけを、一本のノートにします。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Web からインポート")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("やめる") { clipping = false }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("インポート") { clipping = false; clip() }
                        // **URL の形式になっていない間は、ボタンを無効にする。** タップしたあとに
                        // 「URL の形になっていません」と表示するよりも、利用者がすぐに気づけるためである。
                        .disabled(Clipping.reach(clipUrl) == nil)
                }
            }
        }
        .presentationDetents([.medium])
    }

    /// 名前を `sheet(item:)` に渡すための型。
    struct Named: Identifiable {
        let name: String
        var id: String { name }
    }

    /// 追加したサンプルの件数。**件数を表示しないと、タップしても何も起きなかったように
    /// 見えるためである**（既にあるサンプルは追加しないため、実際に何も追加されない場合がある）。
    @State private var added: Int?
    @Environment(\.dismiss) private var dismiss
    @State private var zip: URL?
    @State private var trouble: String?
    /// Web から取り込む際の URL と、取り込み中かどうか（依頼 421 の乙）。
    @State private var clipping = false
    @State private var clipUrl = ""
    @State private var clipBusy = false
    @State private var clipDone: String?
    /// 使われていない画像の削除の画面を開くか（依頼 449）。
    @State private var sparing = false
    /// 購読する予定表の追加と削除の画面を開くか（依頼 456）。
    @State private var feeding = false
    @AppStorage("cian.look") private var look = Look.auto
    @AppStorage("amber.palette") private var palette = ""
    @ObservedObject private var sync = Syncing.shared
    @State private var signingIn = false
    @State private var signInSaid: String?

    /// デスクトップ版の `THEMES` と同じキー。空は琥珀（OS に合わせる）、`amber-light`／`amber-dark`
    /// は琥珀のライトとダーク、それ以外は配色の名前である。
    private var themeKey: Binding<String> {
        Binding(
            get: { palette.isEmpty ? (look == .light ? "amber-light" : look == .dark ? "amber-dark" : "") : palette },
            set: { key in
                switch key {
                case "": palette = ""; look = .auto
                case "amber-light": palette = ""; look = .light
                case "amber-dark": palette = ""; look = .dark
                default: palette = key
                }
            }
        )
    }
    @AppStorage("amber.font") private var font = Size.system
    @AppStorage("cian.autosave") private var autosave = true

    var body: some View {
        NavigationStack {
            List {
                // **保存ディレクトリ**（依頼 511・デスクトップ版の ⚙「保存ディレクトリの追加・変更・削除」と
                // 同じ 3 段の画面）。一覧 → 1 つの保存ディレクトリ → 同期先／名前／場所／削除の順に開く。
                // 同期の有効と無効の切り替えも、ここで行う。
                Section {
                    ForEach(store.places) { p in
                        NavigationLink {
                            PlaceSheet(store: store, id: p.id, choose: { dismiss(); choose(p.id) })
                        } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(p.name)
                                    Text(store.trail(of: p).joined(separator: " › ") + " ・ "
                                         + (p.sync == "drive" ? "Google Drive" : "同期しない")
                                         + (store.placeTrouble[p.id] != nil ? " ・ 見つかりません" : ""))
                                        .font(.caption2).foregroundStyle(.secondary).lineLimit(2)
                                }
                                Spacer()
                                Text("\(store.notes.filter { $0.root == (store.url(of: p)?.path ?? "\u{0}") }.count) 件")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Button {
                        dismiss()
                        choose(nil)
                    } label: {
                        Label("保存ディレクトリを追加", systemImage: "folder.badge.plus")
                    }
                } header: {
                    Text("保存ディレクトリの追加・変更・削除")
                } footer: {
                    // **フォルダの選択画面での探し方を、ここに具体的に書く。** 利用者は、どこに
                    // 保存ディレクトリがあるかを探せずに困ることが多い（本人の指摘）。クラウドのサービスの
                    // フォルダは、どれも選択画面の何段か下にあり、利用者が見当を付けにくい場所にあるためである。
                    Text("ノートを保存するフォルダです。複数のフォルダを追加できます。同期先はフォルダごとに選択できます（iCloud と OneDrive には今後対応します）。\n\n選択画面が開いたら、左上の「ブラウズ」から探します。iCloud Drive は一覧にそのまま表示され、Google Drive / Dropbox は「場所」の下に表示されます。表示されない場合は、「…」→「サイドバーを編集」でオンにしてください（「ファイル」アプリ側の設定です）。パソコン版の ambər に同じフォルダを指定すると、両方から同じノートを編集できます。")
                }

                Section {
                    if sync.signedIn {
                        if let who = sync.who, !who.email.isEmpty {
                            LabeledContent("Google", value: who.email)
                        }
                        LabeledContent("最終", value: sync.last.map(Syncing.hhmm) ?? "まだ")
                        Button {
                            Task { await sync.now("手") }
                        } label: {
                            Label(sync.busy ? "同期しています" : "いま同期する", systemImage: "arrow.triangle.2.circlepath")
                        }
                        .disabled(sync.busy)
                        Button(role: .destructive) {
                            Task { await sync.signOut() }
                        } label: {
                            Label("同期をやめる", systemImage: "xmark.circle")
                        }
                    } else {
                        Button {
                            signingIn = true
                            Task {
                                defer { signingIn = false }
                                do {
                                    let who = try await sync.signIn()
                                    signInSaid = "Google にサインインしました" + (who.email.isEmpty ? "" : "（" + who.email + "）")
                                } catch {
                                    signInSaid = "サインインできませんでした: " + error.localizedDescription
                                }
                            }
                        } label: {
                            Label(signingIn ? "ブラウザで「許可」を押してください" : "Google でサインイン", systemImage: "person.crop.circle.badge.checkmark")
                        }
                        .disabled(signingIn)
                    }
                    if let said = signInSaid {
                        Text(said).font(.footnote).foregroundStyle(.secondary)
                    }
                } header: {
                    Text("同期")
                } footer: {
                    Text(sync.signedIn
                         ? "Mac と同じノートを Google Drive の「ambər」フォルダで使っています。保存の三秒後・三十秒ごと・この画面に戻ったときに同期します。"
                         : "Mac と iPhone で同じノートを使えるようにします。ambər が操作するのは、ambər が作成したファイルのみです。")
                }

                Section {
                    // **Web から取り込む**（依頼 421 の乙・デスクトップ版と同じ）。
                    //
                    // **ボタンをタップしただけでは、クリップボードを読み取らない**（依頼 442）。
                    // 読み取ると、iOS が毎回「ペーストしてよいか」を確認し、amber の文言ではない
                    // ダイアログが先に 1 つ表示されるためである。ペーストするかどうかは、
                    // 利用者がシートの中で決める。
                    Button {
                        clipUrl = ""
                        clipping = true
                    } label: {
                        Label("Web からインポート", systemImage: "safari")
                    }
                    Button {
                        dismiss()
                        bringIn()
                    } label: {
                        Label("インポート", systemImage: "square.and.arrow.down")
                    }
                    Button {
                        dismiss()
                        openOutside()
                    } label: {
                        Label("ほかの場所のノートを開く", systemImage: "doc.badge.ellipsis")
                    }
                    // 「バックアップ」から戻す操作。作成するだけで戻せない zip は、
                    // バックアップとして使えないためである。
                    Button {
                        dismiss()
                        restore()
                    } label: {
                        Label("バックアップから戻す", systemImage: "clock.arrow.circlepath")
                    }
                    // **使われていない画像の削除**（依頼 449）。画像を貼ったノートを削除しても、
                    // 画像は `attachments/` に残る。ほかに削除する手段が無いと、
                    // フォルダの容量だけが増えるためである。
                    Button {
                        feeding = true
                    } label: {
                        Label("カレンダー設定追加", systemImage: "calendar.badge.plus")
                    }
                    Button {
                        sparing = true
                    } label: {
                        Label("使われていない画像", systemImage: "photo.badge.checkmark")
                    }
                    // バックアップの範囲を利用者に選択させる。バックアップは、アプリの入れ直しの前・
                    // フォルダを誰かに渡す前・整理の前など、何かの*前*に行うもので、
                    // それぞれ必要な範囲が異なるためである。
                    Menu {
                        Button("すべて") { make("all", "") }
                        if !store.allBooks.isEmpty {
                            Menu("フォルダ") {
                                ForEach(store.allBooks, id: \.self) { b in
                                    Button(b) { make("book", b) }
                                }
                            }
                        }
                        if !store.allTags.isEmpty {
                            Menu("タグ") {
                                ForEach(store.allTags, id: \.self) { t in
                                    Button("#\(t)") { make("tag", t) }
                                }
                            }
                        }
                    } label: {
                        Label("バックアップ", systemImage: "square.and.arrow.up")
                    }
                } header: {
                    Text("バックアップとインポート")
                } footer: {
                    Text("取り込んだ .md は、このフォルダに写されます。元のファイルはそのまま。同じ名前があるときは番号を付けて、いまあるノートは上書きしません。\n\n「不要添付削除」は、どのノートも使っていない画像を小さく見て、選んでゴミ箱へ。")
                }

                // **はじめの案内を、もう一度表示する手段**（依頼 656）。はじめの案内は一度しか表示されず、
                // 「次へ」をタップして進める作りのため、読まずに進めた利用者が
                // もう一度見る手段が必要である。デスクトップ版では ⌘⇧P の「はじめの案内」で表示する。
                Section {
                    Button {
                        dismiss()
                        // 設定の画面が完全に閉じてから案内を開始する。重ねて開始すると、閉じる
                        // アニメーションの間に案内が表示され、指す場所の位置がずれるためである。
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                            Tour.shared.start(office: false, forced: true)
                        }
                    } label: {
                        Label("はじめの案内", systemImage: "hand.point.up.left")
                    }
                } footer: {
                    Text("予定表・ノート・共有・フォルダ・書く道具を、順に案内します。何度タップしても同じ案内が表示されます。")
                }

                Section {
                    Button {
                        let n = store.addWelcome()
                        added = n
                    } label: {
                        Label("サンプルのノートを入れる", systemImage: "sparkles")
                    }
                } footer: {
                    Text("Markdown の書き方・『覚悟の磨き方』・ストラテジーパターンの三枚を、いま見ているフォルダの直下に置きます（フォルダもタグも作りません）。同じ名前があるものは飛ばすので、二度押しても増えません。")
                }

                Section {
                    Toggle("自動保存", isOn: $autosave)
                } footer: {
                    Text("オフにすると、編集画面に「保存」が表示されます。オフの場合も、画面を離れるときに一度だけ確認します。")
                }

                // **デスクトップ版の ⚙ の設定にある 2 つの項目を、iPhone 版にも置く。**
                // Markdown の記号の書き方を知らない利用者が、最初に困るのが書き方であり、
                // 編集画面のボタンのほかに調べる手段が必要なためである。
                Section {
                    NavigationLink {
                        Syntax()
                    } label: {
                        Label("マークダウンの書き方", systemImage: "text.book.closed")
                    }
                    NavigationLink {
                        About(store: store)
                    } label: {
                        Label("ambər について", systemImage: "info.circle")
                    }
                } header: {
                    Text("困ったとき")
                }

                Section {
                    // **デスクトップ版の「テーマ」と同じ 1 つの一覧にする**（文言もデスクトップ版に合わせる・本人の指示）。
                    // 一覧は、琥珀の 3 つ（OS に合わせる・明るい・暗い）と、cian と同じ 21 種類の配色である。
                    // 琥珀を選択すると `look` に、配色を選択すると `palette` に保存する（明暗はその配色に従う）。
                    Picker("テーマ", selection: themeKey) {
                        Text("琥珀（OS に合わせる）").tag("")
                        Text("琥珀（明るい）").tag("amber-light")
                        Text("琥珀（暗い）").tag("amber-dark")
                        ForEach(Palettes.all, id: \.name) { Text($0.label).tag($0.name) }
                    }
                    // **文字の大きさの設定は、デスクトップ版にもある**（⌘+ / ⌘−）。iPhone 版にだけ
                    // 無いと、同じノートの読みやすさが端末によって異なるためである。
                    Picker("文字の大きさ", selection: $font) {
                        ForEach(Size.allCases) { Text($0.label).tag($0) }
                    }
                } header: {
                    Text("テーマ")
                } footer: {
                    // 琥珀の選択肢は 2 つではなく 3 つにする。夜になるとダークの外観になる端末が多く、
                    // 「OS に合わせる」へ戻せない設定にすると、一度設定したあとに元へ戻せなくなるためである。
                    Text("「琥珀（OS に合わせる）」を選択した場合は、OS がダークのときに一緒に暗くなります。")
                }
            }
            // zip は共有シートを開く前に作成済みのため、共有シートに渡すのは
            // 既に存在するファイルである。
            .sheet(item: $zip) { at in
                ActivityView(item: at)
            }
            .alert("サンプルのノート", isPresented: Binding(
                get: { added != nil }, set: { if !$0 { added = nil } }
            )) {
                Button("閉じる") {}
            } message: {
                Text(added == 0
                     ? "もう入っています（同じ名前のものは飛ばしました）。"
                     : "\(added ?? 0) 件置きました")
            }
            .alert(
                "できません",
                isPresented: Binding(get: { trouble != nil }, set: { if !$0 { trouble = nil } })
            ) {
                Button("閉じる") {}
            } message: {
                Text(trouble ?? "")
            }
            // **Web から取り込む**（依頼 421 の乙）。URL を 1 つ入力させ、
            // ページを取得して、1 件のノートにする。
            .sheet(isPresented: $clipping) { clipSheet }
            .sheet(isPresented: $sparing) { Sparing(store: store) }
            .sheet(isPresented: $feeding) { Feeds() }
            .alert("インポートしました", isPresented: Binding(
                get: { clipDone != nil }, set: { if !$0 { clipDone = nil } }
            )) {
                Button("閉じる") {}
            } message: {
                Text("「\(clipDone ?? "")」を作りました。")
            }
            .overlay {
                if clipBusy {
                    // **取り込み中であることを表示する。** ページの取得には数秒かかるため、
                    // 何も表示しないと、タップが受け付けられていないように見えるためである。
                    ZStack {
                        Color.black.opacity(0.25).ignoresSafeArea()
                        VStack(spacing: 10) {
                            ProgressView()
                            Text("取得しています").font(.footnote)
                        }
                        .padding(22)
                        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
            .navigationTitle("設定")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("閉じる") { dismiss() } }
            }
        }
    }

    private func make(_ scope: String, _ what: String) {
        do { zip = try store.backup(scope: scope, what: what) }
        catch { trouble = error.localizedDescription }
    }
}

extension URL: @retroactive Identifiable {
    public var id: String { absoluteString }
}

/// OS の共有シート。既に存在するファイルを渡すために使う。
///
/// `ShareLink` は View を作成する時点で共有する対象を必要とするが、バックアップの
/// ファイルが作成されるのはボタンをタップした時点であり、時点が異なるためである。
struct ActivityView: UIViewControllerRepresentable {
    let item: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [item], applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

/// **1 つの保存ディレクトリの画面**（2 段目・依頼 511）。同期先／名前／場所／削除を設定する。
struct PlaceSheet: View {
    @ObservedObject var store: NotesStore
    let id: String
    /// 場所を選択する画面を開く（設定のシートを閉じてから開く。シートの上に別のシートは開けないため）。
    let choose: () -> Void
    @ObservedObject private var sync = Syncing.shared
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var dropping = false
    @State private var signingIn = false

    private var place: NotesStore.Place? { store.places.first { $0.id == id } }

    var body: some View {
        List {
            if let p = place {
                Section {
                    Picker("同期先", selection: Binding(get: { p.sync }, set: { pick($0) })) {
                        Text("同期しない").tag("none")
                        Text("Google Drive").tag("drive")
                    }
                    .pickerStyle(.inline)
                    .labelsHidden()
                    if p.sync == "drive", !sync.signedIn {
                        Button { signIn() } label: {
                            Label(signingIn ? "ブラウザで「許可」を押してください" : "Google でサインイン",
                                  systemImage: "person.crop.circle.badge.checkmark")
                        }
                        .disabled(signingIn)
                    }
                } header: {
                    Text("同期先")
                } footer: {
                    Text(p.sync == "drive"
                         ? "Google Drive の「ambər」" + (p.at.isEmpty ? "" : " › " + p.at) + " に保存します。iCloud と OneDrive には今後対応します"
                         : "この iPhone にのみ保存します。iCloud と OneDrive には今後対応します")
                }
                Section {
                    TextField("呼び名", text: $name)
                        .onSubmit { store.rename(place: id, to: name) }
                } header: {
                    Text("名前")
                } footer: {
                    Text("一覧での呼び名だけ。フォルダの名前は変わりません")
                }
                Section {
                    LabeledContent("いま", value: store.trail(of: p).joined(separator: " › "))
                    Button { choose() } label: { Label("場所を変更する", systemImage: "folder") }
                    if !p.own, !store.places.contains(where: { $0.own }) {
                        Button { store.relocateToOwn(id) } label: { Label("この iPhone の中にする", systemImage: "iphone") }
                    }
                } header: {
                    Text("場所")
                } footer: {
                    Text("場所を変えると、いままでのノートを一緒に移すか確認します")
                }
                Section {
                    Button(role: .destructive) { dropping = true } label: { Label("外す", systemImage: "minus.circle") }
                        .disabled(store.places.count < 2)
                } footer: {
                    Text(store.places.count < 2
                         ? "保存ディレクトリは、少なくとも一つ必要です。別のディレクトリにするなら「場所を変更する」を選択"
                         : "ambər の一覧から外します。フォルダとノートはそのまま残ります")
                }
            }
        }
        .navigationTitle(place?.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear { name = place?.name ?? "" }
        .onDisappear { if let p = place, name != p.name { store.rename(place: id, to: name) } }
        .alert("「\(place?.name ?? "")」を ambər から外しますか", isPresented: $dropping) {
            Button("やめる", role: .cancel) {}
            Button("外す", role: .destructive) { if store.remove(place: id) { dismiss() } }
        } message: {
            Text("フォルダと中のノートはそのまま残ります")
        }
    }

    private func pick(_ to: String) {
        store.setSync(id, to)
        guard to == "drive" else { return }
        if sync.signedIn { sync.soon(1) } else { signIn() }
    }

    private func signIn() {
        signingIn = true
        Task {
            defer { signingIn = false }
            do { _ = try await sync.signIn(); sync.soon(1) }
            catch { store.trouble = "サインインできませんでした: " + error.localizedDescription }
        }
    }
}
