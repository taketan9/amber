import SwiftUI
import UniformTypeIdentifiers

/// 設定の画面。ノートの保存場所と、インポートやエクスポートなどの操作をまとめる。
/// 保存場所を先に表示し、OS のファイルの選択画面は、保存場所に対する操作の1つとして開く。
struct Where: View {
    @ObservedObject var store: NotesStore
    /// 保存ディレクトリの場所を選択する画面を、設定のシートを閉じた後に、親の画面で開く処理。
    /// 引数が `nil` の場合は保存ディレクトリを追加し、id の場合は指定した保存ディレクトリの場所を変更する。
    let choose: (String?) -> Void
    let bringIn: () -> Void
    /// ほかの場所の .md を一時的に開く（依頼 517・デスクトップ版の ⌘O）。
    let openOutside: () -> Void
    let restore: () -> Void
    /// Web のページを取得し、1件のノートにする（依頼 421）。
    /// 取得と変換は、`Clipping` と core が行う。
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

    /// Web から取り込む URL を入力するシート（依頼 442）。`alert` には置けないペーストのボタンを使うため、シートにする。
    /// ペーストのボタンをタップした場合は、iOS がクリップボードの許可を確認しない。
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
                        // URL の形式になっていない間は、ボタンを無効にする。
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

    /// 追加したサンプルの件数。
    /// 既にあるサンプルは追加しないため、何も追加しなかった場合も、結果が分かるように件数を表示する。
    @State private var added: Int?
    @Environment(\.dismiss) private var dismiss
    @State private var zip: URL?
    @State private var trouble: String?
    /// Web から取り込む際の URL と、取り込み中かどうか（依頼 421・439）。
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
                dirsSection

                syncSection

                backupSection

                helpSections

                themeSection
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
            // Web から取り込む URL を入力するシートを表示する（依頼 421）。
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
                    // ページの取得には数秒かかるため、取り込み中であることを表示する。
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

    /// 保存ディレクトリの区画（追加・変更・削除）。
    @ViewBuilder
    private var dirsSection: some View {
        // 保存ディレクトリの一覧（依頼 511）。デスクトップ版の「保存ディレクトリの追加・変更・削除」と同じ3段で開く。
        // 一覧から保存ディレクトリを選択し、同期先・名前・場所の変更と削除を行う。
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
            // フォルダの選択画面での探し方を、具体的に表示する。
            // クラウドのフォルダは選択画面の何段か下にあり、利用者が見つけにくいためである。
            Text("ノートを保存するフォルダです。複数のフォルダを追加できます。同期先はフォルダごとに選択できます（iCloud と OneDrive には今後対応します）。\n\n選択画面が開いたら、左上の「ブラウズ」から探します。iCloud Drive は一覧にそのまま表示され、Google Drive / Dropbox は「場所」の下に表示されます。表示されない場合は、「…」→「サイドバーを編集」でオンにしてください（「ファイル」アプリ側の設定です）。パソコン版の ambər に同じフォルダを指定すると、両方から同じノートを編集できます。")
        }
    }

    /// 同期の区画。
    @ViewBuilder
    private var syncSection: some View {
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
    }

    /// バックアップとインポートの区画。
    @ViewBuilder
    private var backupSection: some View {
        Section {
            // Web から取り込むボタン（依頼 421・デスクトップ版と同じ）。タップした時点では、クリップボードを読み取らない。
            // 読み取ると、入力のシートより先に、iOS がペーストの許可を確認するためである（依頼 442）。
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
            // 購読する予定表を追加・削除する画面を開くボタン（依頼 456）。
            Button {
                feeding = true
            } label: {
                Label("カレンダー設定追加", systemImage: "calendar.badge.plus")
            }
            // 使われていない画像を削除する画面を開くボタン（依頼 449）。
            // ノートを削除しても画像は `attachments/` に残り、フォルダの容量が増えるためである。
            Button {
                sparing = true
            } label: {
                Label("使われていない画像", systemImage: "photo.badge.checkmark")
            }
            // バックアップの範囲を利用者に選択させる。
            // アプリの入れ直しやフォルダの受け渡しなど、目的によって必要な範囲が違うためである。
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
            Text("「インポート」で選択したファイルは、開いている保存ディレクトリの直下にコピーされます。元のファイルは変更しません。同じ名前のノートがある場合は、番号を付けて保存します。\n\n「使われていない画像」では、どのノートでも使われていない画像を選択して削除できます。削除した画像は元に戻せません。")
        }
    }

    /// はじめの案内・自動保存・困ったときの区画。
    @ViewBuilder
    private var helpSections: some View {
        // はじめの案内をもう一度表示するボタン（依頼 656）。デスクトップ版では、⌘⇧P の「はじめの案内」で表示する。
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

        // Markdown の書き方などを調べる項目。デスクトップ版の ⚙ の設定にある2つの項目と同じである。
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
    }

    /// テーマの区画。
    @ViewBuilder
    private var themeSection: some View {
        Section {
            // テーマの一覧。琥珀の3つと、cian と同じ21種類の配色を、デスクトップ版と同じ文言で並べる。
            // 琥珀は `look` に、配色は `palette` に保存する。配色を選択した場合の明暗は、配色に従う。
            Picker("テーマ", selection: themeKey) {
                Text("琥珀（OS に合わせる）").tag("")
                Text("琥珀（明るい）").tag("amber-light")
                Text("琥珀（暗い）").tag("amber-dark")
                ForEach(Palettes.all, id: \.name) { Text($0.label).tag($0.name) }
            }
            // 文字の大きさの設定。デスクトップ版の ⌘+ / ⌘− と同じ機能である。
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

    private func make(_ scope: String, _ what: String) {
        do { zip = try store.backup(scope: scope, what: what) }
        catch { trouble = error.localizedDescription }
    }
}

extension URL: @retroactive Identifiable {
    public var id: String { absoluteString }
}

/// 既に存在するファイルを渡すための、OS の共有シート。
/// バックアップのファイルはタップした後に作成するため、View の作成時に対象が必要な `ShareLink` は使えない。
struct ActivityView: UIViewControllerRepresentable {
    let item: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [item], applicationActivities: nil)
    }
    func updateUIViewController(_ vc: UIActivityViewController, context: Context) {}
}

/// 保存ディレクトリ1つの設定画面（2段目・依頼 511）。同期先・名前・場所の変更と削除を行う。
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
