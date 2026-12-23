import SwiftUI
import UniformTypeIdentifiers
import PhotosUI

/// ノートの一覧の画面。フォルダの移動・検索・絞り込みと、ノートやカレンダーの画面への移動を行う。
/// ノートの1件は、デスクトップ版と同じく、タイトルと本文の抜粋の2行で表示する。
struct ContentView: View {
    @StateObject private var store = NotesStore()
    @StateObject private var desk = Desk()
    @ObservedObject private var ring = Ring.shared
    @State private var picking = false
    /// 初めてアプリを開いた利用者に、ようこそ画面を表示しているか（依頼 654）。
    /// ノートの有無では判定しない。ノートをすべて削除した利用者にも、起動のたびに表示されるため。
    @State private var greeting = !Hello.seen
    /// はじめの案内（依頼 656）。案内の最後の手順で、ノートを開くよう一覧の画面に求める。
    @ObservedObject private var tour = Tour.shared
    @State private var naming = false
    @State private var booking = false
    /// ファイルの選択画面を開いている目的。`nil` の場合は、選択画面を閉じている。
    @State private var fetching: Fetching?
    /// ファイルの選択画面を開いた目的。完了処理は `fetching` ではなく `asked` を参照する。
    /// 選択画面が閉じると、完了処理が実行される前に `fetching` が `nil` に戻るため。
    @State private var asked: Fetching?
    enum Fetching { case folder, addFolder, notes, zip, outside }
    /// 場所を変えようとしている保存ディレクトリ（`nil` の場合は追加する）。
    @State private var relocating: String?
    /// 変更前のフォルダ。中のノートを移動するかを確認している間だけ保持する。
    @State private var moving: URL?
    @State private var moved: String?
    /// 一覧から移動した先の画面を、`NavigationStack` の path で持つ（依頼 697）。
    /// カレンダーから開いたノートで「戻る」をタップすると `.desk` だけが外れ、カレンダーへ戻る。
    enum Going: Hashable { case cal, desk }
    @State private var path: [Going] = []
    /// ノートを開いているか（path の末尾が `.desk` か）。
    private var showing: Bool { path.last == .desk }
    /// ノートの画面へ移動する。二度タップしても画面は重ならない。
    private func openDesk() { if path.last != .desk { path.append(.desk) } }
    /// カレンダーの画面へ移動し、次の起動時もカレンダーから始める（依頼 697）。
    /// 利用者が「ノートに戻る」をタップすると、起動時の画面は一覧に戻る。
    private func openCal() {
        CalPrefs.stay = true
        if path.first != .cal { path = [.cal] }
    }
    /// ドラッグ中の指が、どのフォルダの行の上にあるか（`..` の行も含む）。
    @State private var into: String?
    @State private var outside = false
    @State private var needle = ""
    /// 検索欄を入力中の状態にしているか。検索欄そのものは常に表示する（`Seeking`）。
    @State private var seeking = false
    /// いま開いている絞り込みの画面。
    @State private var sifting: Sifting.Which?
    /// これから共有フォルダにするフォルダ（利用者の名前を確認している間だけ保持する）。
    @State private var sharing: String?
    /// 招待する共有フォルダの、Drive 上のパス（RQ-F-SYN-23）。値があるあいだ、メールアドレスを入力するダイアログを表示する。
    @State private var inviting: String?
    /// 利用者の名前（共有で使う）。共有を始めるときに一度だけ確認するため、設定画面には置かない。
    @AppStorage("cian.me") private var me = ""
    @State private var shelving: Note?
    @State private var colouring: String?
    @State private var renaming: String?
    @State private var dropping: String?
    @State private var fresh = ""
    @State private var treeing = false
    /// 新しいフォルダを作成する親フォルダのパス。
    @State private var making: String?
    /// 一覧がどのフォルダのものか、および最後にどちらの向きへ移動したか。
    @State private var walked = ""
    /// 履歴を表示している対象（ノートかフォルダ）。
    @State private var past: Past.Which?
    /// 削除してよいかを確認しているノート。削除すると元に戻せないため、確認の画面を表示する。
    @State private var dropping2: Note?
    @State private var deeper = true
    @State private var wide: CGFloat = 393

    /// フォルダとノートの一覧を、ナビゲーションの階層に入れる。
    private var navStack: some View {
        NavigationStack(path: $path) {
            Group {
                if store.rootName.isEmpty {
                    empty
                } else {
                    list
                }
            }
            // ナビゲーションバーにはフォルダ名を表示しない。一覧の先頭のパンくずリストに表示しているため。
            .navigationTitle("")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let up = store.up {
                    ToolbarItem(placement: .topBarLeading) {
                        Button { go { store.leave(for: up) } } label: {
                            Label("上へ", systemImage: "chevron.backward")
                        }
                    }
                }
                // 最上位の一覧では、ナビゲーションバーに置くボタンを歯車だけにする。
                // 作成のボタンと並べ替えは、デスクトップ版と同じく一覧の先頭に置く。
                if store.up == nil {
                    ToolbarItem(placement: .topBarLeading) {
                        // アプリの名前を、デスクトップ版の上部のバーと同じ文字の綴りで表示する。アイコンは並べない。
                        // 大きなタイトル（34pt）にすると一覧が 52pt 下がるため、通常の見出しの大きさにする。
                        (Text("amb")
                            + Text("ə").foregroundColor(Color("BrandSchwa"))
                            + Text("r"))
                            .font(.headline)
                            .accessibilityLabel("ambər")
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { picking = true } label: { Image(systemName: "gearshape") }
                        .accessibilityLabel("設定")
                }
            }
        }
    }

    /// 削除の確認・共有・招待・ようこそ画面・案内の処理を付ける。
    private var withHooks: some View {
        navStack
        // 削除する前に、元に戻せないことを表示して確認する。core の `delete` がファイルを削除するため。
        // 文の形は、デスクトップ版の確認とフォルダの削除の確認にそろえる。
        .alert(dropping2.map { Self.dropTitle($0) } ?? "", isPresented: Binding(
            get: { dropping2 != nil }, set: { if !$0 { dropping2 = nil } }
        )) {
            Button("やめる", role: .cancel) {}
            Button("削除", role: .destructive) {
                if let n = dropping2 { remove(n) }
            }
        } message: {
            Text(Self.dropWords)
        }
        .sheet(item: Binding(get: { sharing.map { Naming.Which(at: $0) } },
                             set: { if $0 == nil { sharing = nil } })) { w in
            Naming(folder: w.at, me: $me) { by in
                do { try store.setShare(w.at, by: by) }
                catch { store.trouble = error.localizedDescription }
            }
        }
        .sheet(item: $past) { w in
            Past(store: store, at: w.at, isBook: w.book)
        }
        // 共有フォルダへの招待の画面（RQ-F-SYN-23）。アラートではなくシートで表示する。
        // 同じ画面に `.alert` を2つ置くと、片方が動作しないため。
        .modifier(InviteSheet(inviting: $inviting))
        // ようこそ画面は `fullScreenCover` で画面全体に表示する（依頼 654）。
        // 閉じるまで一覧を操作させず、利用者に内容を読んでもらうため。
        .fullScreenCover(isPresented: $greeting) {
            Hello(sync: Syncing.shared) { _ in
                greeting = false
                // ようこそ画面を閉じた利用者にだけ、はじめの案内を表示する（依頼 656）。
                // 以前から使っている利用者は、設定の「はじめの案内」から表示する。
                if !Tour.seen { Tour.shared.start(office: false, forced: false) }
            }
        }
        // ほかのアプリから渡されたノートを、ノートの画面で開く（依頼 659）。
        // amber のフォルダの外にあるファイルのため、一覧には追加しない。
        .modifier(GuestHooks(open: { note in
            desk.open(note, store)
            openDesk()
        }, opened: { at in
            // 取り込んだあとは、一覧を読み直して、取り込んだノートを開き直す。
            store.reload()
            if let one = store.notes.first(where: { $0.path == at }) {
                desk.open(one, store)
                openDesk()
            }
        }))
        // 案内の最後の手順はノートの画面にある書式のボタンの列を指すため、サンプルのノートを1つ開く。
        // ノートの一覧を持つのは一覧の画面のため、ノートを開く処理も一覧の画面に置く。
        .modifier(TourHooks(openSample: openSample,
                            // 案内が終わった時点で初めて、通知の許可を求める（依頼 654）。
                            afterTour: { Task { _ = await Bell.ask(); store.catchUp() } }))
    }

    /// 保存場所の選択・移行・名前の変更・フォルダの削除のシートと確認を付ける。
    private var withSheets: some View {
        withHooks
        .sheet(isPresented: $picking) {
            // ファイルの選択画面は、設定のシートが閉じてから開く。
            // 設定のシートを表示している間は、別の画面を重ねて開けないため。
            Where(store: store,
                  choose: { id in DispatchQueue.main.async {
                      relocating = id
                      asked = id == nil ? .addFolder : .folder
                      fetching = asked
                  } },
                  bringIn: { DispatchQueue.main.async { asked = .notes; fetching = .notes } },
                  openOutside: { DispatchQueue.main.async { asked = .outside; fetching = .outside } },
                  restore: { DispatchQueue.main.async { asked = .zip; fetching = .zip } })
        }
        .alert("いままでのノートを持っていきますか", isPresented: Binding(
            get: { moving != nil }, set: { if !$0 { moving = nil } }
        )) {
            Button("そのままにする", role: .cancel) {}
            Button("丸ごと移す") {
                guard let old = moving,
                      let fresh = relocating.flatMap({ id in store.places.first { $0.id == id } }).flatMap(store.url(of:))
                else { return }
                // 表示する件数はノートの件数とし、画像と履歴も移したことを書く（デスクトップ版と同じ文）。
                do { moved = "ノート \(try store.migrate(from: old, to: fresh)) 件を、画像と履歴ごと移しました。" }
                catch { store.trouble = error.localizedDescription }
            }
        } message: {
            if let old = moving {
                Text("フォルダの構成ごと、新しい保存場所へ移します（\(store.notesAt(old)) 件）。元の場所には残りません。同じ名前があるときは、何も動かしません。")
            }
        }
        .alert("できました", isPresented: Binding(
            get: { moved != nil }, set: { if !$0 { moved = nil } }
        )) { Button("閉じる") {} } message: { Text(moved ?? "") }
        .sheet(item: $shelving) { note in Shelving(store: store, note: note) }
        .sheet(item: $colouring) { f in Colouring(store: store, folder: f) }
        .sheet(item: Binding(
            get: { making.map { Where.Named(name: $0) } },
            set: { if $0 == nil { making = nil } }
        )) { at in
            Booking(inside: at.name.split(separator: "/").last.map(String.init) ?? at.name) { name in
                do { try store.makeBook(name, under: at.name) }
                catch { store.trouble = error.localizedDescription }
                making = nil
            }
        }
        .sheet(isPresented: $treeing) {
            Tree(store: store, go: { to in go { store.into(to) } },
                 make: { name in
                     do { try store.makeBook(name) }
                     catch { store.trouble = error.localizedDescription }
                 })
        }
        .alert("名前を変える", isPresented: Binding(
            get: { renaming != nil }, set: { if !$0 { renaming = nil } }
        )) {
            TextField("名前", text: $fresh)
            Button("やめる", role: .cancel) {}
            Button("変える") {
                guard let b = renaming else { return }
                do { try store.rename(b, to: fresh) }
                catch { store.trouble = error.localizedDescription }
            }
        } message: {
            Text("中のノートはそのままです。")
        }
        // フォルダを削除する前に、一緒に削除されるノートの件数を表示する。
        // 中のノートも削除され、元に戻せないため。文の形はデスクトップ版と同じにする。
        .alert("「\(dropping.map { $0.split(separator: "/").last.map(String.init) ?? $0 } ?? "")」を、中の \(dropping.map(store.under) ?? 0) 件ごと削除しますか", isPresented: Binding(
            get: { dropping != nil }, set: { if !$0 { dropping = nil } }
        )) {
            Button("やめる", role: .cancel) {}
            Button("削除", role: .destructive) {
                guard let b = dropping else { return }
                do { try store.drop(b) }
                catch { store.trouble = error.localizedDescription }
            }
        } message: {
            if let b = dropping {
                let n = store.under(b)
                Text(n == 0
                     ? "「\(b.split(separator: "/").last.map(String.init) ?? b)」は空です。元には戻せません。"
                     : "「\(b.split(separator: "/").last.map(String.init) ?? b)」の中のノート \(n) 件も一緒に消えます。元には戻せません。")
            }
        }
        .sheet(isPresented: $booking) {
            Booking(inside: store.here) { name in
                do { try store.makeBook(name) }
                catch { store.trouble = error.localizedDescription }
            }
        }
    }

    /// 通知への応答と、ファイルの取り込みを付ける。
    private var withFiles: some View {
        withSheets
        // タップされた通知のノートを開く。通知の値と、ノートの一覧の両方の変化を監視する。
        // アプリが起動していない状態で通知をタップすると、一覧の読み込みより先に通知が渡るため。
        .onChange(of: ring.wanted) { _, _ in answer() }
        .onChange(of: store.notes) { _, _ in answer() }
        .task {
            // 前回、カレンダーを開いたまま終了した場合は、カレンダーの画面から始める（依頼 697）。
            if CalPrefs.stay && path.isEmpty { path = [.cal] }
            store.restore()
            // 同期（依頼 500）。ノートの一覧と作業画面を渡し、サインインしている場合は定期的な同期を始める。
            Syncing.shared.store = store
            Syncing.shared.desk = desk
            Syncing.shared.load()
            desk.store = store
            // アプリが動いていない間に期日が来た、繰り返しの予定を処理する。
            // ようこそ画面を表示する場合は、通知の許可を案内の後（`afterTour`）に求める（依頼 654）。
            if !greeting { _ = await Bell.ask() }
            store.catchUp()
        }
        // `.fileImporter` は1つだけにし、`asked` の値で選択できるファイルの種類を変える。
        // 同じ View に2つ置くと、SwiftUI が最後の1つだけを残し、もう一方のボタンが動作しないため。
        .fileImporter(
            isPresented: Binding(get: { fetching != nil },
                                 set: { if !$0 { fetching = nil } }),
            allowedContentTypes: {
                switch asked {
                case .folder, .addFolder: return [.folder]
                case .zip: return [.zip]
                default: return [UTType(filenameExtension: "md") ?? .plainText, .plainText]
                }
            }(),
            allowsMultipleSelection: asked == .notes
        ) { r in
            switch (asked, r) {
            case (.folder, .success(let urls)):
                // 保存場所を切り替えたあとに、元の場所のノートを移動するかを確認する。
                // 確認しないと、ノートが元の場所に残ったままになり、利用者にはすべて消えたように見えるため。
                if let url = urls.first, let id = relocating,
                   let p = store.places.first(where: { $0.id == id }) {
                    let old = store.url(of: p)
                    store.relocate(id, to: url)
                    if let old, store.trouble == nil, store.notesAt(old) > 0 { moving = old }
                }
            case (.addFolder, .success(let urls)):
                // 保存ディレクトリを追加する（依頼 511）。追加した直後は同期しない（`NotesStore.add`）。
                if let url = urls.first { store.add(url) }
            case (.notes, .success(let urls)):
                store.bring(urls)
            case (.outside, .success(let urls)):
                // ほかの場所の .md を一時的に開く（一覧には入れない・依頼 517）。
                if let u = urls.first, let n = store.openOutside(u) {
                    desk.open(n, store)
                    openDesk()
                }
            case (.zip, .success(let urls)):
                guard let zip = urls.first else { break }
                do {
                    let (put, kept) = try store.restore(zip)
                    moved = kept > 0
                        ? "\(put) 件を戻しました。同じ名前の \(kept) 件は、いまのノートを残しました。"
                        : "\(put) 件を戻しました。"
                } catch { store.trouble = error.localizedDescription }
            case (_, .failure(let why)):
                store.trouble = why.localizedDescription
            case (nil, _):
                break
            }
            asked = nil
        }
    }

    var body: some View {
        withFiles
        // エラーのアラートは、一覧より1つ上の階層の View に置く。
        // 同じ View に `.alert` を2つ置くと、SwiftUI では最後の1つしか動作しないため。
        .alert(
            "できません",
            isPresented: Binding(get: { store.trouble != nil }, set: { if !$0 { store.trouble = nil } })
        ) {
            Button("閉じる") {}
        } message: {
            Text(store.trouble ?? "")
        }
        .sheet(isPresented: $naming) {
            Making(make: { title, tags in
                if let note = make(title, tags) {
                    // 作成したノートを、デスクトップ版と同じく「表示」の状態で開く。
                    // 利用者が本文をタップすると、編集の状態に切り替わる（`NoteView`）。
                    desk.open(note, store)
                    openDesk()
                }
            }, known: store.allTags, stencils: store.stencils, fromStencil: { t in
                do {
                    guard let made = try store.fromStencil(t),
                          let note = store.notes.first(where: { $0.path == made }) else { return }
                    desk.open(note, store)
                    openDesk()
                } catch { store.trouble = error.localizedDescription }
            }, seedStencils: {
                let n = store.addStencils()
                if n == 0, store.trouble == nil { store.trouble = "もう入っています" }
            })
        }
    }

    /// ノートを削除する前の確認のタイトル。一覧の長押しとノートの「その他」のメニューで同じ文を使う。
    static func dropTitle(_ note: Note) -> String { "「\(note.shown)」を削除しますか" }
    /// ノートを削除する前の確認の本文。元に戻せないことを表示する。
    static let dropWords = "iPhone 版にはゴミ箱が無いため、削除したノートは元に戻せません。"

    /// ノートを削除し、失敗した場合はエラーを表示する。
    /// 表示しないと、一覧に行が残る理由が利用者に分からないため。
    private func remove(_ note: Note) {
        do { try store.remove(note) } catch { store.trouble = error.localizedDescription }
    }

    @ViewBuilder
    private func row(_ note: Note) -> some View {
                Button {
                desk.open(note, store)
                openDesk()
            } label: {
                    rowLabel(note)
                }
                // 行の文字は、指定した色のまま表示する。
                // リンクの青で表示すると、利用者にはすべてのノートのタイトルがリンクに見えるため。
                .buttonStyle(.plain)
                // 行を長押ししてノートをドラッグできるようにする。ドラッグで渡すのはパスで、
                // ドロップ先のどの処理もパスを受け取るため。
                .draggable(note.path)
                // スワイプしたあとに「削除」をタップすると、確認を表示せずに削除する。
                // `allowsFullSwipe: false` を指定し、長いスワイプだけでは削除されないようにしている。
                .swipeActions(allowsFullSwipe: false) {
                    Button("削除", role: .destructive) { remove(note) }
                }
                // ブックマークは反対側に置く。左から始めるスワイプは残す操作、
                // 右から始めるスワイプは削除する操作とするため。
                .swipeActions(edge: .leading) {
                    Button {
                        do { try store.star(note, on: note.star == nil ? "" : nil) }
                        catch { store.trouble = error.localizedDescription }
                    } label: {
                        Label(note.star == nil ? "ブックマークに登録する" : "外す",
                              systemImage: note.star == nil ? "star" : "star.slash")
                    }
                    .tint(.orange)
                }
                .contextMenu { rowMenu(note) }
    }

    /// ノートの1行の表示（タイトル・印・抜粋・フォルダとタグ）。
    @ViewBuilder
    private func rowLabel(_ note: Note) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 4) {
                if note.star != nil {
                    Image(systemName: "star.fill")
                        .font(.caption2).foregroundStyle(.orange)
                }
                Text(note.shown).font(.body.weight(.semibold)).lineLimit(1)
                if note.shared {
                    Text("共有").font(.caption2.weight(.bold))
                        .padding(.horizontal, 5).padding(.vertical, 1)
                        .background(Capsule().fill(.green.opacity(0.2)))
                        .foregroundStyle(.green)
                }
                if note.clash != nil {
                    Text("競合").font(.caption2.weight(.bold))
                        .padding(.horizontal, 5).padding(.vertical, 1)
                        .background(Capsule().fill(.orange.opacity(0.22)))
                        .foregroundStyle(.orange)
                }
            }
            // 検索中は、検索した語が見つかった行を表示する。
            // ノートの冒頭を表示しても、ノートが検索の結果に含まれた理由が利用者に分からないため。
            if let hit = store.hits[note.path], !needle.isEmpty {
                Text(hit).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            } else if !note.excerpt.isEmpty {
                Text(note.excerpt).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            }
            // 保存ディレクトリが2つ以上ある場合は、ほかの保存ディレクトリのノートに、ディレクトリの名前を表示する。
            // 検索の結果に、複数の保存ディレクトリのノートが混ざるため（依頼 511）。
            let away = store.many && !store.here(note)
            if !note.tags.isEmpty || !note.book.isEmpty || away {
                HStack(spacing: 6) {
                    if !note.book.isEmpty || away {
                        // フォルダの名前を、タグより先に、タグより薄い色で表示する。
                        // 同じタイトルのノートが2件あるときに、フォルダの名前で区別できるため。
                        Label(store.bookLabel(note), systemImage: "folder")
                            .font(.caption2).foregroundStyle(.tint.opacity(0.8))
                    }
                    if !note.tags.isEmpty {
                        Text(note.tags.map { "#\($0)" }.joined(separator: " "))
                            .font(.caption2).foregroundStyle(.tint)
                    }
                }
            }
        }
        // 行の全体をタップできる範囲にする。
        // 指定しないと、文字のある部分だけが反応し、短いタイトルの行では余白が反応しないため。
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    /// ノートの行を長押ししたときのメニュー。
    @ViewBuilder
    private func rowMenu(_ note: Note) -> some View {
        // 新しいタブで開く。デスクトップ版の「⌥ を押しながらの押下」と同じ動作である。
        Button {
            desk.open(note, store)
            openDesk()
        } label: {
            Label("新しいタブで開く", systemImage: "rectangle.stack.badge.plus")
        }
        // 同じ内容のノートをもう1つ作成する（依頼 412）。ひな形のノートから書き始める利用者のため。
        // 下の3つの項目はよく使う順に並べてあるため、間に入れず、区切り線の上に置く（依頼 90）。
        Button {
            do { _ = try store.duplicate(note) }
            catch { store.trouble = error.localizedDescription }
        } label: {
            Label("複製", systemImage: "plus.square.on.square")
        }
        // ノートの内容からテンプレートを作成する（依頼 506・デスクトップ版と同じ文言）。
        Button {
            do { _ = try store.toStencil(note) }
            catch { store.trouble = error.localizedDescription }
        } label: {
            Label("このノートをテンプレートにする", systemImage: "doc.on.doc")
        }
        Divider()
        // ブックマーク・移動・エクスポート・共有・履歴の順に並べ、削除は区切り線の下に置く。
        Button { shelving = note } label: {
            Label(note.star == nil ? "ブックマークに登録する" : "ブックマークグループを変える", systemImage: "star")
        }
        // 移動先として、すべてのフォルダを表示する。受け取った共有フォルダのノートには表示しない（RQ-F-SYN-23）。
        // 移動すると、共有している相手から見えなくなるため。
        if !note.received {
            Menu("フォルダへ移動") {
                Button("（トップページ）") { moveTo(note, nil) }
                ForEach(store.allBooks, id: \.self) { b in
                    Button(b) { moveTo(note, b) }
                }
            }
        }
        // ノート1件を、ファイル・Drive・Dropbox・メールなどへ送る。OS の共有シートが処理する。
        ShareLink(item: URL(fileURLWithPath: note.path)) {
            Label("エクスポート", systemImage: "square.and.arrow.up")
        }
        // ノートを共有フォルダへ移動する、または共有フォルダから戻す。前書きは書き換えない。
        // 書き換えると、共有を解除したときにすべてのノートが変わり、同期先で差分になるため。
        if !note.received {
            Button {
                // 共有を解除するときは、デスクトップ版と同じく、共有する前のフォルダへ戻す。
                // 最上位へ戻すと、利用者がノートを見つけにくくなるため。
                if note.shared { unshare(note) }
                else if let sh = store.shares.first { share(note, sh.at) }
                else { sharing = "グループ" }   // 共有フォルダが無い場合は、作成から始める
            } label: {
                Label(note.shared ? unshareWords(note) : "グループと共有する",
                      systemImage: "person.2")
            }
        }
        // 履歴を開く。デスクトップ版の右クリックの項目を、iPhone 版では長押しのメニューに置く。
        Button { past = .init(at: note.path, book: false) } label: {
            Label("過去バージョン", systemImage: "clock.arrow.circlepath")
        }
        // 削除は、スワイプのほかに長押しのメニューにも置く。
        // スワイプの操作を知らない利用者も、削除できるようにするため。
        Divider()
        // 項目の名前は「削除」とする。iPhone 版では、削除したノートを元に戻せないため。
        Button(role: .destructive) { dropping2 = note } label: {
            Label("削除", systemImage: "trash")
        }
    }

    /// フォルダにドロップされたノートを移動し、移動したノートがあるかを返す。`nil` は最上位を表す。
    /// iOS は返した値で、ドロップのアニメーションを続けるか、行を元の位置に戻すかを決める。
    private func drop(_ paths: [String], into book: String?) -> Bool {
        var moved = false
        for path in paths {
            guard let note = store.notes.first(where: { $0.path == path }) else { continue }
            do { try store.move(note, to: book); moved = true }
            catch { store.trouble = error.localizedDescription }
        }
        into = nil
        outside = false
        return moved
    }

    /// 通知のノートを、一覧で見つかった時点で開く。
    private func answer() {
        guard let want = ring.wanted else { return }
        guard let note = store.notes.first(where: { $0.path == want }) else { return }
        ring.wanted = nil
        desk.open(note, store)
        openDesk()
    }

    private func moveTo(_ note: Note, _ book: String?) {
        do { try store.move(note, to: book) } catch { store.trouble = error.localizedDescription }
    }

    private func share(_ note: Note, _ book: String) {
        do { try store.share(note, to: book) } catch { store.trouble = error.localizedDescription }
    }

    /// フォルダをロックする、またはロックを解除する（依頼 629）。
    private func setBookLock(_ book: String, on: Bool) {
        let at = URL(fileURLWithPath: store.rootPath).appendingPathComponent(book).path
        do {
            try store.setLock(path: at, on: on)
            store.reload()
        } catch {
            store.trouble = error.localizedDescription
        }
    }

    /// グループへの招待を始める。Drive と同期している場合は、招待の画面を表示する。
    /// 同期していない場合は、フォルダを「ファイル」アプリで開き、クラウド側の共有の設定は利用者が行う。
    private func invite(_ book: String) {
        if let place = store.place, place.sync == "drive", Syncing.shared.signedIn {
            inviting = (place.at.isEmpty ? "" : place.at + "/") + book
            return
        }
        let at = URL(fileURLWithPath: store.rootPath).appendingPathComponent(book).path
        guard let enc = at.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "shareddocuments://" + enc) else { return }
        UIApplication.shared.open(url)
    }

    private func unshare(_ note: Note) {
        do { try store.unshare(note) } catch { store.trouble = error.localizedDescription }
    }

    /// 共有を解除するボタンの文言を返す。移動先が決まっている場合は、フォルダの名前を含める。
    /// タップする前に、ノートの移動先を利用者に示すため。
    private func unshareWords(_ note: Note) -> String {
        guard let home = store.home(of: note) else { return "グループとの共有をやめる" }
        return "共有をやめて「\(home.split(separator: "/").last.map(String.init) ?? home)」へ戻す"
    }

    private func make(_ title: String, _ tags: [String]) -> Note? {
        do { return try store.make(titled: title, tags: tags) }
        catch { store.trouble = error.localizedDescription; return nil }
    }

    /// 案内の最後の手順のために、サンプルのノートを1つ開く（依頼 656）。
    private func openSample() {
        guard !showing else { return }
        let note = store.notes.first { ($0.title ?? "").contains("ようこそ") } ?? store.notes.first
        guard let note else { return }
        desk.open(note, store)
        openDesk()
        // 「表示」画面が最初の描画を終えるまで、案内の表示を待つ。
        tour.opened()
    }

    private var empty: some View {
        ContentUnavailableView {
            Label("ノートの保存場所", systemImage: "folder.badge.questionmark")
        } description: {
            // 「フォルダを選ぶ」ではなく「ノートのあるフォルダ」と表示する。Mac で既に使っている
            // フォルダをそのまま指定できることを伝えるため。
            Text("ノートのあるフォルダを選びます。iCloud Drive・Google Drive・Dropbox のどれでも構いません。")
        } actions: {
            Button("保存場所を見る") { picking = true }.buttonStyle(.borderedProminent)
        }
    }

    /// クラウドが残したファイル（未ダウンロードのノート・競合のコピー）を知らせる1行。
    @ViewBuilder
    private func band(_ tint: Color, _ head: String, _ body: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(head).font(.footnote.weight(.semibold)).foregroundStyle(tint)
            Text(body).font(.caption2).foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 10).fill(tint.opacity(0.12)))
        .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 2, trailing: 16))
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }

    /// フォルダを移動し、一覧をスライドさせて表示する。
    /// スライドの向きで、下の階層と上の階層のどちらへ移動したかを表す。
    private func go(_ act: () -> Void) {
        let was = store.at
        act()
        guard store.at != was else { return }
        deeper = store.at.count > was.count
        withAnimation(.easeOut(duration: 0.24)) { walked = store.at }
    }

    /// 共有フォルダを除いた、自分だけのフォルダの一覧。
    /// 共有フォルダは「共有」の区画に表示するため、「フォルダ」の区画には表示しない。
    private var ownBooks: [(name: String, path: String, count: Int)] {
        store.books.filter { b in
            !store.shares.contains { !$0.at.isEmpty
                && (b.path == $0.at || b.path.hasPrefix($0.at + "/")) }
        }
    }

    /// 一覧をツリーで表示しているか。フォルダの行・ブックマーク・ツリー本体の表示で、同じ判定を使う。
    private var treeing2: Bool {
        store.tree && needle.isEmpty && !store.narrowing && !store.flat
    }

    /// 一覧の行（先頭の区画・ブックマーク・共有・フォルダ・ノート）を、上から順に並べる。
    @ViewBuilder
    private var listRows: some View {
        if needle.isEmpty {
            // 並び順は利用者が決めた（依頼 505）。検索・絞り込み・同期の状態・カレンダー・新しいノートと続く。
            // 後半は、すべてのノート・ブックマーク・共有・フォルダの順で、デスクトップ版の左の列と同じ（依頼 247）。
            topSection
        }
        pinnedSection
        sharesSection
        foldersSection
        notesSection
    }

    /// 先頭の区画（絞り込み・同期の状態・カレンダー・新しいノート）、またはフォルダの中のパンくずリスト。
    @ViewBuilder
    private var topSection: some View {
        Section {
            if store.at.isEmpty {
                // 絞り込みの行（デスクトップ版と同じ3つの絞り込み）と、並び順。
                HStack(alignment: .center, spacing: 10) {
                    Sifting(store: store, open: $sifting)
                    Spacer(minLength: 0)
                Menu {
                    Picker("並び", selection: $store.order) {
                        ForEach(NotesStore.Order.allCases) { Text($0.label).tag($0) }
                    }
                    Divider()
                    Toggle(isOn: $store.tree) {
                        Label("フォルダごと（ツリー）", systemImage: "list.bullet.indent")
                    }
                } label: {
                    Text("並び順").font(.subheadline)
                }
                }
                // 行の余白をタップしても何も起きないようにする（依頼 270）。
                // 指定しないと、余白をタップしたときに、行の最初のボタンが反応するため。
                .contentShape(Rectangle())
                .onTapGesture {}
                .listRowInsets(EdgeInsets(top: 4, leading: 16, bottom: 4, trailing: 16))
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
                if let which = sifting {
                    Sifted(store: store, which: which)
                        .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 8, trailing: 16))
                        .listRowSeparator(.hidden)
                }
                // 同期の状態は、デスクトップ版と同じく一覧の先頭に表示する（依頼 500）。
                SyncLine()
                    .listRowBackground(Color.clear)
                    .listRowSeparator(.hidden)
                    .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 4, trailing: 16))
                // 未ダウンロードのノートと、同時に更新されて作られたコピーがあることを、一覧に表示する。
                // クラウド側の状態で、amber では直せないため、ノートが消えたと誤解されないように知らせる。
            if !store.waiting.isEmpty {
                band(.blue, "\(store.waiting.count) 件、まだダウンロードされていません",
                     store.waiting.prefix(3).joined(separator: "・")
                     + (store.waiting.count > 3 ? " ほか" : "")
                     + "：クラウドから中身がまだダウンロードされていないだけで、削除されてはいません")
            }
            if !store.clashes.isEmpty {
                band(.orange, "\(store.clashes.count) 件、同時に更新されたコピーがあります",
                     store.clashes.prefix(3).map {
                         ($0.clash?.of ?? "") + (($0.clash?.by.isEmpty == false)
                             ? "（\($0.clash!.by)）" : "")
                     }.joined(separator: "・")
                     + (store.clashes.count > 3 ? " ほか" : "")
                     + "：クラウドが作成したコピーです。中身を見比べて、どちらを残すか決めてください")
            }
                mainButtons
            } else {
                // フォルダの中では、一覧の先頭にパンくずリストを表示する。
                // 同じ名前のフォルダが2つあっても、開いているフォルダの場所が分かるようにするため。
                Crumbs(at: store.at, root: store.rootName) { to in
                    go { store.leave(for: to) }
                }
                .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 8, trailing: 16))
            }
        }
        .listRowBackground(Color.clear)
        .listRowSeparator(.hidden)
    }

    /// 「カレンダー」「新しいノート」「すべてのノート」の3つの行。
    @ViewBuilder
    private var mainButtons: some View {
        // カレンダーを開くボタン（依頼 454）。デスクトップ版の左の列と同じく、最上部に置く。
        // 「新しいノート」「すべてのノート」と、アイコンの枠（26pt）と文字の大きさ（16pt）をそろえる。
        Button { openCal() } label: {
            HStack(spacing: 10) {
                Image(systemName: "calendar")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 26, height: 26)
                Text("カレンダー").font(.system(size: 16, weight: .semibold))
                Spacer(minLength: 0)
            }
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 0, trailing: 16))
        .tourAnchor("cal")
        // 新しいノートを作成するボタン。デスクトップ版と同じく、丸の部分だけを琥珀色で塗る。
        Button { naming = true } label: {
            HStack(spacing: 10) {
                ZStack {
                    Circle().fill(Color.accentColor)
                    Image(systemName: "plus")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(.white)
                }
                .frame(width: 26, height: 26)
                .shadow(color: Color.accentColor.opacity(0.45), radius: 3, y: 1)
                Text("新しいノート").font(.system(size: 16, weight: .semibold))
                Spacer(minLength: 0)
            }
        }
        .buttonStyle(.plain)
        .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 0, trailing: 16))
        .tourAnchor("new")
        Button { store.flat.toggle() } label: {
            HStack(spacing: 10) {
                Image(systemName: store.flat ? "tray.full.fill" : "tray.full")
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(Color.accentColor)
                    .frame(width: 26, height: 26)
                Text("すべてのノート").font(.system(size: 16, weight: .semibold))
                Spacer(minLength: 0)
                Text("\(store.notes.count)")
                    .foregroundStyle(.secondary).monospacedDigit()
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(store.flat ? AnyShapeStyle(.tint) : AnyShapeStyle(.primary))
        .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 0, trailing: 16))
    }

    /// ブックマークの区画。
    @ViewBuilder
    private var pinnedSection: some View {
        // ブックマークしたノートの一覧。名前はデスクトップ版と同じ「ブックマーク」にする（依頼 212）。
        // ツリー表示のときは、ノートが2回表示されないように空にする。
        let stuck = treeing2 ? [] : store.pinnedHere(needle)
        // 最上位の一覧では、ブックマークが1つも無くても、区画を表示する（デスクトップ版と同じ）。
        // 区画を消すと、ブックマークの機能があることと登録の方法が、画面から分からなくなるため。
        if !stuck.isEmpty || (needle.isEmpty && store.at.isEmpty && !store.flat) {
            Section {
                if stuck.isEmpty {
                    // ブックマークの登録の方法を表示する。長押しより操作の少ない、スワイプの方法を書く。
                    Text("ブックマークには何も登録されていません。ノートを右へ払って ★ を押すと登録できます。")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                ForEach(stuck) { row($0) }
            } header: {
                HStack {
                    Label {
                        Text("ブックマーク")
                    } icon: {
                        Image(systemName: "star.fill").foregroundStyle(.orange)
                    }
                    Spacer()
                    NavigationLink("すべて見る") {
                        Stars(store: store) { note in
                            desk.open(note, store)
                            openDesk()
                        }
                    }
                    .font(.caption)
                    .textCase(nil)
                }
            }
        }
    }

    /// 共有フォルダの区画。
    @ViewBuilder
    private var sharesSection: some View {
        // 共有フォルダの一覧。共有フォルダもフォルダの1つで、共有の設定はクラウド側が持つ。
        // 1つも無い場合は区画を表示しない。空の区画は、共有の失敗と区別できないため。
        if needle.isEmpty, store.at.isEmpty, !store.flat, !store.shares.isEmpty {
            Section("共有") {
                ForEach(store.shares) { sh in
                    Button { go { store.into(sh.at) } } label: {
                        HStack {
                            Label(sh.name, systemImage: "person.2")
                            Spacer()
                            Text("\(store.notes.filter { store.inShare(sh.at, $0) }.count)")
                                .foregroundStyle(.secondary).monospacedDigit()
                            Image(systemName: "chevron.right")
                                .font(.caption).foregroundStyle(.tertiary)
                        }
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }

    /// 上の階層へ戻る行と、フォルダの区画。
    @ViewBuilder
    private var foldersSection: some View {
        // 開いているフォルダの中のフォルダを、ノートより上に表示する。
        // ツリー表示のときは、同じフォルダが2回表示されるため、表示しない。
        if !store.flat && needle.isEmpty && !treeing2 {
            // `..` の行は、タップすると上の階層へ移動するボタンである。ノートのドロップ先にもなる。
            if let up = store.up {
                Button { go { store.leave(for: up) } } label: {
                    Label("..", systemImage: "arrow.up.left")
                        .foregroundStyle(.tint)
                }
                .buttonStyle(.plain)
                .dropDestination(for: String.self) { paths, _ in
                    drop(paths, into: up.isEmpty ? nil : up)
                } isTargeted: { over in outside = over }
                .listRowBackground(outside ? Color.accentColor.opacity(0.15) : nil)
            }
            Section {
              // 保存ディレクトリが2つ以上ある場合は、切り替えるメニューを1行表示する（依頼 511）。
              // 選択すると、一覧が選択した保存ディレクトリのフォルダに替わる。
              if store.many, store.at.isEmpty {
                  Menu {
                      ForEach(store.places) { p in
                          Button { go { store.enter(p.id) } } label: {
                              if p.id == store.placeId {
                                  Label(p.name, systemImage: "checkmark")
                              } else {
                                  Text(p.name + (store.placeTrouble[p.id] != nil ? "（見つかりません）" : ""))
                              }
                          }
                      }
                  } label: {
                      HStack {
                          Label(store.rootName, systemImage: "tray.full.fill")
                          Spacer()
                          if store.place?.sync == "drive" {
                              Text("Drive").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                                  .padding(.horizontal, 5).padding(.vertical, 1)
                                  .overlay(RoundedRectangle(cornerRadius: 4).stroke(Color.secondary.opacity(0.4)))
                          }
                          Text("\(store.notes.filter(store.here).count)").foregroundStyle(.secondary).monospacedDigit()
                          Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(.tertiary)
                      }
                      .contentShape(Rectangle())
                  }
                  .buttonStyle(.plain)
              }
              ForEach(ownBooks, id: \.path) { b in folderRow(b) }
            } header: {
                // 最上位の一覧では見出しを表示し、右のアイコンからフォルダの選択と作成を行う（依頼 269・504）。
                // フォルダの中では、パンくずリストが場所を表示しているため、見出しを表示しない。
                if store.at.isEmpty {
                    HStack {
                        Text("フォルダ")
                        Spacer()
                        Button { treeing = true } label: {
                            Image(systemName: "folder.badge.plus").font(.body)
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("フォルダを作る・選ぶ")
                    }
                    .tourAnchor("book")
                }
            }
            if store.at.isEmpty, ownBooks.isEmpty {
                Text("まだありません（上の「フォルダ」から作れます）")
                    .font(.footnote).foregroundStyle(.secondary)
            }
        }
    }

    /// ノートの区画（ツリー、または並び順の見出しごとの一覧）。
    @ViewBuilder
    private var notesSection: some View {
        // 検索も絞り込みもしていないときは、設定に従ってツリーで表示し、それ以外は1列の一覧で表示する。
        // タグの一覧は、絞り込みの行の「タグ ▾」にだけ置き、ノートの一覧の中には表示しない。
        if treeing2 {
            Nest(store: store, open: { note in
                desk.open(note, store)
                openDesk()
            }, row: { note in AnyView(row(note)) })
        } else {
            // 並び順に沿った見出しの下に置く（`bands` を参照）。
            ForEach(store.bands(store.matching(needle))) { band in
                Section(band.name) {
                    ForEach(band.notes) { row($0) }
                }
            }
        }
    }

    /// フォルダの1行。タップするとフォルダの中へ移動し、ノートをドロップするとノートが移動する。
    @ViewBuilder
    private func folderRow(_ b: (name: String, path: String, count: Int)) -> some View {
        Button {
            go { store.into(b.path) }
        } label: {
            HStack {
                Label {
                    HStack(spacing: 5) {
                        Text(b.name)
                        // ロックされたフォルダは、一覧で鍵のアイコンを表示する（依頼 629）。
                        // 長押しするまで分からないと、利用者がロックしたことを忘れるため。
                        if store.isLocked(book: b.path) {
                            Image(systemName: "lock.fill")
                                .font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                } icon: {
                    Image(systemName: "folder.fill")
                        .foregroundStyle(store.colors[b.path].flatMap { Color(hex: $0) }
                            .map { AnyShapeStyle($0) } ?? AnyShapeStyle(.tint))
                }
                Spacer()
                Text("\(b.count)").foregroundStyle(.secondary).monospacedDigit()
                Image(systemName: "chevron.right")
                    .font(.caption).foregroundStyle(.tertiary)
            }
        }
        .buttonStyle(.plain)
        // フォルダにドロップされたノートを、画像も含めて、ドロップ先のフォルダへ移動する。
        // 移動の処理は、core の `note::move_to` が行う。
        .dropDestination(for: String.self) { paths, _ in
            drop(paths, into: b.path)
        } isTargeted: { over in into = over ? b.path : nil }
        .listRowBackground(into == b.path ? Color.accentColor.opacity(0.15) : nil)
        .contextMenu { folderMenu(b) }
    }

    /// フォルダの行を長押ししたときのメニュー。
    @ViewBuilder
    private func folderMenu(_ b: (name: String, path: String, count: Int)) -> some View {
        // 長押ししたフォルダの中に、新しいフォルダを作成する（デスクトップ版と同じ）。
        // 名前に「/」を入力する書き方を知らない利用者も、下の階層に作成できるようにするため。
        Button { making = b.path } label: {
            Label("この中にフォルダを作る", systemImage: "folder.badge.plus")
        }
        Button { colouring = b.path } label: {
            Label("フォルダに色をつける", systemImage: "paintpalette")
        }
        // フォルダのロック（依頼 629）。中のノートとサブフォルダのすべてが対象になる。
        if let at = store.lockRoot(of: b.path) {
            Button { setBookLock(at, on: false) } label: {
                Label(at == b.path ? "このフォルダのロックをやめる"
                      : "「\((at as NSString).lastPathComponent)」のロックをやめる",
                      systemImage: "lock.open")
            }
        } else {
            Button { setBookLock(b.path, on: true) } label: {
                Label("このフォルダをロックする", systemImage: "lock")
            }
        }
        // 受け取った共有フォルダには、招待と共有の項目を表示しない（RQ-F-SYN-23）。
        // 招待できるのは、共有フォルダを作成した利用者だけのため。
        let gotIt = store.shares.contains(where: { $0.at == b.path && $0.received })
        if !gotIt, store.shares.contains(where: { $0.at == b.path }) {
            // Drive と同期している場合は、amber の中で招待する。
            // 同期していない場合は「ファイル」アプリでフォルダを開き、クラウド側で共有を設定してもらう。
            Button { invite(b.path) } label: {
                Label("グループへ招待", systemImage: "person.badge.plus")
            }
        }
        // フォルダを共有フォルダとして記録する。amber が記録するのは、共有フォルダの場所だけである。
        // グループの人を招待する操作は、利用者が別に行う。
        if !gotIt {
            Button {
                sharing = b.path
            } label: {
                Label("グループと共有するフォルダにする", systemImage: "person.2")
            }
        }
        // フォルダの中の、すべてのノートの過去の内容をまとめて表示する。
        // どのノートを変更したかが分からない場合も、フォルダから探せるようにするため。
        Button {
            past = .init(at: store.rootPath + "/" + b.path, book: true)
        } label: {
            Label("過去バージョン", systemImage: "clock.arrow.circlepath")
        }
        Button {
            renaming = b.path
            fresh = b.name
        } label: {
            Label("名前を変える", systemImage: "pencil")
        }
        Button(role: .destructive) { dropping = b.path } label: {
            Label("このフォルダを削除", systemImage: "trash")
        }
    }

    private var list: some View {
        List {
            listRows
        }
        // 区画の間隔を詰める。既定のままだと、ボタンと絞り込みと見出しだけで
        // 画面の三分の一を使い、ノートが下に押し出されるため。
        .listSectionSpacing(.compact)
        // 一覧の上の余白を 2pt にし、検索欄のすぐ下から一覧を始める。
        // 既定の余白は大きなタイトルのためのもので、一覧の画面ではタイトルを表示しないため。
        .contentMargins(.top, 2, for: .scrollContent)
        // フォルダが変わると一覧ごと差し替える。移動した方向から
        // スライドさせて表示するため。
        .id(walked)
        .transition(.asymmetric(
            insertion: .move(edge: deeper ? .trailing : .leading).combined(with: .opacity),
            removal: .move(edge: deeper ? .leading : .trailing).combined(with: .opacity)
        ))
        // 画面の端から始めたスワイプで、上の階層へ戻るか、先へ進む。中央の横スワイプは、行の操作に使う。
        // `simultaneousGesture` で認識させ、一覧のスクロールを妨げないようにする。
        .simultaneousGesture(
            DragGesture(minimumDistance: 12).onEnded { g in
                // 指が離れたあとも進むと予測される距離の 0.6 倍と、実際の距離の、長いほうで判定する。
                // 短く素早いスワイプでも、画面を移動できるようにするため。
                let went = max(abs(g.translation.width), abs(g.predictedEndTranslation.width) * 0.6)
                guard went > abs(g.translation.height) * 1.4, went > 22 else { return }
                if g.startLocation.x < 36, g.translation.width > 0, let up = store.up {
                    go { store.leave(for: up) }
                } else if g.startLocation.x > wide - 36, g.translation.width < 0 {
                    // 右端から左へスワイプすると、開いていたノートの画面へ戻る。
                    // 開いていたノートが無い場合は、直前に開いていたフォルダへ進む。
                    if !desk.showing.isEmpty && desk.current != nil {
                        openDesk()
                    } else {
                        go { _ = store.back() }
                    }
                }
            }
        )
        .background {
            GeometryReader { geo in
                Color.clear.onChange(of: geo.size.width, initial: true) { _, w in wide = w }
            }
        }
        // `go` を使わずにフォルダが変わった場合も、`walked` を現在のフォルダに合わせる。
        // フォルダを復元したときや、ノートの画面から戻ったときに、フォルダが変わるため。
        .onChange(of: store.at, initial: true) { _, now in if walked != now { walked = now } }
        .modifier(Seeking(needle: $needle, on: $seeking, tags: store.tagsHere))
        .onChange(of: needle) { _, now in
            store.read(now)
            store.find(now)
        }
        .refreshable { store.reload() }
        .modifier(Waking(store: store, desk: desk))
        // 移動先の画面は、path の値で選ぶ。`navigationDestination(isPresented:)` は使わない（依頼 670）。
        // 同じ画面に2つ置くと、SwiftUI では後に書いた1つしか動作しないため。
        .navigationDestination(for: Going.self) { go in
            switch go {
            case .cal:
                // 予定をタップしたら、カレンダーの上にノートの画面を重ねる。
                // 「戻る」をタップすると、カレンダーへ戻る（依頼 697）。
                Calendaring(store: store, open: { note in
                    desk.open(note, store)
                    openDesk()
                })
            case .desk:
                DeskView(desk: desk, store: store)
            }
        }

    }
}

/// フォルダのパスを `Identifiable` にする。パスに対してシートを表示できるようにするため。
extension String: @retroactive Identifiable {
    public var id: String { self }
}

/// アプリが前面に戻ったときに、ノートの一覧を読み直して同期する（依頼 479）。
/// デスクトップ版が書いたノートを、利用者が操作しなくても一覧に表示するため。
struct Waking: ViewModifier {
    let store: NotesStore
    @ObservedObject var desk: Desk

    /// 前面に戻ったことは、`scenePhase` ではなく通知で受け取る。
    /// `onChange(of:)` は引数の数で解釈が変わり、書く場所によってはビルドできないため。
    func body(content: Content) -> some View {
        content.onReceive(
            NotificationCenter.default
                .publisher(for: UIApplication.willEnterForegroundNotification)
        ) { _ in
            // 保存していない編集がある場合は、読み直さない。
            // 読み直すと開いているタブが作り直され、入力した文字が消える場合があるため。
            if desk.tabs.contains(where: { $0.dirty }) { return }
            store.reload()
            Task { await Syncing.shared.now("戻った") }
        }
    }
}

/// ノートの検索欄。利用者が見つけやすいように、一覧の上に常に表示する（依頼 504）。
struct Seeking: ViewModifier {
    @Binding var needle: String
    @Binding var on: Bool
    let tags: [String]

    func body(content: Content) -> some View {
        // 検索欄は、スクロールしても隠れない `.always` で表示する。
        content
                .searchable(text: $needle, isPresented: $on,
                            placement: .navigationBarDrawer(displayMode: .always),
                            prompt: "ノートを探す")
                // 検索欄が空のときに、タグを候補として表示する。
                .searchSuggestions {
                    if needle.trimmingCharacters(in: .whitespaces).isEmpty {
                        ForEach(tags.prefix(20), id: \.self) { t in
                            Label("#\(t)", systemImage: "tag").searchCompletion("#\(t)")
                        }
                    }
                }
    }
}

/// 一覧の先頭に表示する、同期の状態の行。同期中・失敗・未設定で、色と文言を変える。
/// 失敗している場合は、エラーの内容と「接続確認する」を表示する。
struct SyncLine: View {
    @ObservedObject private var sync = Syncing.shared

    var body: some View {
        if sync.store?.places.contains(where: { $0.sync == "drive" }) == false {
            // どの保存ディレクトリも「同期しない」の場合は、灰色の1行を表示する（依頼 511・デスクトップ版と同じ）。
            HStack(spacing: 6) {
                Circle().fill(Color.secondary).frame(width: 7, height: 7)
                Text("同期していません ・ どの保存ディレクトリも「同期しない」").font(.footnote).foregroundStyle(.secondary)
            }
        } else if !sync.signedIn, !sync.later {
            // 同期を始める前は、色付きの区画を表示する（デスクトップ版の `before` と同じ）。
            VStack(alignment: .leading, spacing: 4) {
                Text("まだ同期していません").font(.footnote.weight(.semibold)).foregroundStyle(Color("AccentColor"))
                Text("ノートはこの iPhone だけにあります。ほかの端末やグループの人と同じノートを使うには、Google でサインインします。")
                    .font(.footnote).foregroundStyle(.secondary)
                HStack(spacing: 8) {
                    Button("同期をはじめる") { Task { _ = try? await sync.signIn() } }
                        .buttonStyle(.borderedProminent).controlSize(.small)
                    Button("あとで") { sync.later = true }.controlSize(.small)
                }
            }
            .padding(10)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color("AccentColor").opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
        } else if !sync.signedIn {
            HStack(spacing: 6) {
                Circle().fill(Color.secondary).frame(width: 7, height: 7)
                Text("同期していません ・ ").font(.footnote).foregroundStyle(.secondary)
                // デスクトップ版と同じく、タップできるボタンを置く（利用者の指定）。
                Button("同期をはじめる") { Task { _ = try? await sync.signIn() } }.font(.footnote.weight(.semibold))
            }
        } else if !sync.trouble.isEmpty {
            VStack(alignment: .leading, spacing: 3) {
                Text("同期できません" + (sync.troubleSince.map { "（" + Syncing.hhmm($0) + " から）" } ?? ""))
                    .font(.footnote.weight(.semibold)).foregroundStyle(Color(red: 0.72, green: 0.26, blue: 0.23))
                Text(sync.troubleFace.text).font(.footnote).foregroundStyle(.secondary)
                if sync.troubleFace.again {
                    Button(sync.troubleFace.button) { Task { await sync.now("手") } }
                        .font(.footnote.weight(.semibold))
                }
            }
        } else if let fresh = sync.fresh {
            VStack(alignment: .leading, spacing: 2) {
                Text("同期しました" + (sync.last.map { "（" + Syncing.hhmm($0) + "）" } ?? ""))
                    .font(.footnote.weight(.semibold)).foregroundStyle(Color(red: 0.25, green: 0.49, blue: 0.32))
                Text(sync.freshWords(fresh)).font(.footnote).foregroundStyle(.secondary)
            }
        } else {
            HStack(spacing: 6) {
                Circle().fill(sync.busy ? Color("AccentColor") : Color(red: 0.25, green: 0.49, blue: 0.32)).frame(width: 7, height: 7)
                Text(sync.line).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
        }
    }
}

/// 招待の画面を表示する。本体の式に直接書くと、Swift の型検査が時間内に終わらないため、分けている。
private struct InviteSheet: ViewModifier {
    @Binding var inviting: String?
    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { inviting.map { Naming.Which(at: $0) } },
                                    set: { if $0 == nil { inviting = nil } })) { w in
            Inviting(rel: w.at)
        }
    }
}

/// 共有フォルダに人を招待する画面（RQ-F-SYN-23・デスクトップ版の `cmdInvite` と同じ）。
/// 権限は常に「編集できる」にする（利用者の決定）。`rel` は Drive 上のフォルダのパスである。
private struct Inviting: View {
    let rel: String
    @Environment(\.dismiss) private var dismiss
    @State private var mail = ""
    @State private var said = ""
    @State private var busy = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Google のアカウントのメールアドレス", text: $mail)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                } footer: {
                    Text("招待された人は、「\(name)」のノートを読み書きできます")
                }
                if !said.isEmpty { Section { Text(said) } }
            }
            .navigationTitle("グループへ招待")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("閉じる") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("招待する") { Task { await send() } }
                        .disabled(busy || mail.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }

    private var name: String { rel.split(separator: "/").last.map(String.init) ?? rel }

    private func send() async {
        busy = true
        defer { busy = false }
        let to = mail.trimmingCharacters(in: .whitespaces)
        // 招待する前に同期する。フォルダがまだ Drive に無いと、空のフォルダに招待することになるため。
        await Syncing.shared.now("手")
        do {
            try await Drive.shared.invite(rel: rel, email: to)
            said = "\(to) を招待しました"
            mail = ""
        } catch {
            said = "招待できません: " + error.localizedDescription
        }
    }
}
