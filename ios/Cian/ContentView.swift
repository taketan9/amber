import SwiftUI
import UniformTypeIdentifiers
import PhotosUI

/// ノートの一覧と、開いているノートの画面。
///
/// 一覧の1件は、タイトルとその下の1行で表示する。デスクトップ版と同じ2行の形で、
/// 理由も同じである。利用者はタイトルを縦に目で追い、気になったノートでだけ
/// 2行目を読むため。
struct ContentView: View {
    @StateObject private var store = NotesStore()
    @StateObject private var desk = Desk()
    @ObservedObject private var ring = Ring.shared
    @State private var picking = false
    /// 初めてアプリを開いた利用者に、ようこそ画面を表示しているか（依頼 654）。
    /// **「ノートが空か」では判定しない。** ノートを削除して閉じた利用者に毎回表示されると、
    /// 利用者の迷惑になるため（`seedWelcome` と同じ考え方）。
    @State private var greeting = !Hello.seen
    /// はじめの案内（依頼 656）。案内の最後の手順で、ノートを開くよう一覧の画面に求める。
    @ObservedObject private var tour = Tour.shared
    @State private var naming = false
    @State private var booking = false
    /// 1つだけあるファイルの選択画面を、今回は何のために開いているか。
    @State private var fetching: Fetching?
    /// **同じ値を、選択の結果を受け取るために保持しておく。**
    ///
    /// 選択画面を閉じると `isPresented` が false になり、その setter が
    /// `fetching` を消す。*そのあとで*完了処理が実行されて `fetching` を読むため、
    /// その時点では `nil` になっている。つまり、画面が開き、フォルダが選択されても、
    /// 処理が `nil` の分岐に入って何も起きない。そのため、完了処理はこちらの値を読む。
    ///
    @State private var asked: Fetching?
    enum Fetching { case folder, addFolder, notes, zip, outside }
    /// 場所を変えようとしている保存ディレクトリ（`nil` の場合は追加する）。
    @State private var relocating: String?
    /// 変更前のフォルダ。中のノートを移動するかを確認している間だけ保持する。
    @State private var moving: URL?
    @State private var moved: String?
    /// この一覧から移動する先の画面（依頼 697）。**`NavigationStack` の path で持つ。**
    ///
    /// 2つの真偽値で移動先を選ぶ作りでは、**ノートから戻ると一覧まで戻ってしまう**ため。
    /// 予定をタップして開いたノートで「戻る」をタップした場合は、カレンダーへ戻る必要がある
    /// （利用者の指定）。path で持つと、`[.cal, .desk]` から `.desk` が外れるだけで、
    /// 追加の処理なしにカレンダーへ戻る。
    enum Going: Hashable { case cal, desk }
    @State private var path: [Going] = []
    /// ノートを開いているか（path の末尾が `.desk` か）。
    private var showing: Bool { path.last == .desk }
    /// ノートの画面へ移動する。二度タップしても画面は重ならない。
    private func openDesk() { if path.last != .desk { path.append(.desk) } }
    /// カレンダーの画面へ移動する。**これ以降は、カレンダーが起動時の画面になる**
    /// （依頼 697・利用者が「ノートに戻る」をタップするまで）。
    private func openCal() {
        CalPrefs.stay = true
        if path.first != .cal { path = [.cal] }
    }
    /// 指がどのフォルダの行の上にあるか（`..` の場合も含む）。
    @State private var into: String?
    @State private var outside = false
    @State private var needle = ""
    /// 検索欄を表示しているか。**通常は非表示にしておく**（デスクトップ版と同じ）。
    @State private var seeking = false
    /// いま開いている絞り込みの画面。
    @State private var sifting: Sifting.Which?
    /// これから共有フォルダにするフォルダ（利用者の名前を確認している間だけ保持する）。
    @State private var sharing: String?
    /// 招待する共有フォルダの、Drive 上のパス（RQ-F-SYN-23）。値があるあいだ、メールアドレスを入力するダイアログを表示する。
    @State private var inviting: String?
    /// 利用者の名前（共有で使う）。**設定画面には置かない。** 一度しか使わない項目を、
    /// 毎日使う画面に置く必要は無いため。必要になった時点で一度だけ確認して保存する。
    @AppStorage("cian.me") private var me = ""
    @State private var shelving: Note?
    @State private var colouring: String?
    @State private var renaming: String?
    @State private var dropping: String?
    @State private var fresh = ""
    @State private var treeing = false
    /// この中にフォルダを作成する（親フォルダのパス）。
    @State private var making: String?
    /// 一覧がどのフォルダのものか、および最後にどちらの向きへ移動したか。
    @State private var walked = ""
    /// 履歴を表示している対象（ノートかフォルダ）。
    @State private var past: Past.Which?
    /// 削除してよいかを確認している対象。**削除すると元に戻せないため、必ず確認する。**
    @State private var dropping2: Note?
    @State private var deeper = true
    @State private var wide: CGFloat = 393

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if store.rootName.isEmpty {
                    empty
                } else {
                    list
                }
            }
            // ナビゲーションバーにはタイトルを表示しない。現在の場所のパスは一覧の中に表示するため。
            // 大きな見出しでフォルダ名を表示し、*さらに*パンくずリストで同じ名前を表示すると、
            // 名前が2回表示されることになる。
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
                // **ナビゲーションバーに置くボタンは、歯車のボタンだけにする**（最上位の一覧の場合。
                // フォルダの中では「上へ」のボタンも置く）。
                // ノートやフォルダを作成するボタンは一覧の先頭に置き、
                // 並べ替えとフィルタはその下に置く。デスクトップ版と同じ配置にすることで、
                // 利用者が2つの amber で同じ場所を探せるようにするため。
                if store.up == nil {
                    ToolbarItem(placement: .topBarLeading) {
                        // **マークではなく、名前。**
                        //
                        // iPhone には Dock も ⌘Tab も無く、「いま何のアプリか」を
                        // 表示するものが無いため、ここにアプリの名前を表示する。
                        // 名前の綴りそのものを表示する（デスクトップ版の上部のバーと同じ）。
                        //
                        // **アイコンと文字を並べない**（利用者の指定）。
                        // 同じことを2つの形で表示することになるため。
                        //
                        // 大きなタイトル（34pt）にはしない。大きなタイトルはスクロールすると縮むが、
                        // 開くたびに一覧を 52pt 押し下げるため。ナビゲーションバーに置けば
                        // 高さは変わらない。この画面は一覧を見るための画面である。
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
        // **確認のタイトルは「削除しますか」とし、元に戻せないことを表示する。** iPhone 版には
        // ゴミ箱が無く、core の `delete` はファイルを削除するため。文の形はデスクトップ版の
        // ゴミ箱が無い場合の確認（「〜を消しますか（…戻せません）」）とフォルダの削除の確認にそろえる。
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
        // 共有フォルダへの招待（RQ-F-SYN-23）。**アラートではなくシートにする。** 同じ画面に `.alert` を
        // 2 つ置くと片方が動作しないため（下の「できません」のコメント）。
        .modifier(InviteSheet(inviting: $inviting))
        // **ようこそ画面は、最も手前に表示する**（依頼 654）。閉じるまでほかの操作をさせない
        // ため `fullScreenCover` を使う。下の一覧が見えていると、利用者が読まずに一覧をタップするため。
        .fullScreenCover(isPresented: $greeting) {
            Hello(sync: Syncing.shared) { _ in
                greeting = false
                // **案内を表示するのは、この起動でようこそ画面を表示した利用者だけとする**
                // （依頼 656）。以前から使っている利用者の画面に、ある日突然
                // 案内を重ねないため。もう一度見たい利用者は、設定の「はじめの案内」から表示する。
                if !Tour.seen { Tour.shared.start(office: false, forced: false) }
            }
        }
        // ほかのアプリから渡されたノートを、ノートの画面で開く（依頼 659）。**一覧には追加しない。**
        // amber のフォルダの外にあるファイルのため、一覧には表示しない。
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
        // 案内の最後の手順は、ノートの画面の下の書式のボタンの列を指す。一覧の画面には無いため、
        // 案内から求められたらサンプルのノートを1つ開く。**ノートを開くのは一覧の画面の役割とする**
        // （どのノートがあるかを把握しているのは一覧の画面のため）。
        .modifier(TourHooks(openSample: openSample,
                            // 案内が終わった時点で初めて、通知の許可を求める（依頼 654）。
                            afterTour: { Task { _ = await Bell.ask(); store.catchUp() } }))
        .sheet(isPresented: $picking) {
            // 設定のシートが先に閉じ、ファイルの選択画面は少し遅れて、
            // 画面が重なっていないこの位置から開く。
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
        // **削除する前に、削除するノートの件数を表示する。** iPhone にはゴミ箱が無く、
        // 削除すると取り消せないため。「中のノートごと」は、文字どおり中のノートも削除される。
        // 確認文はデスクトップ版と同じ形にする（利用者の指定）。iPhone にはゴミ箱が無いため「削除」とする。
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
        // タップされた通知は、その通知のノートを開く。通知はノートの一覧が
        // 読み込まれる前に届くことがある（ロック画面からタップして、アプリが起動していない状態から
        // 起動した場合）。そのため、通知だけでなくノートの一覧も監視し、後に変わったほうで
        // ノートを開く。
        .onChange(of: ring.wanted) { _, _ in answer() }
        .onChange(of: store.notes) { _, _ in answer() }
        .task {
            // **前回カレンダーの画面で終了していた場合は、カレンダーの画面から始める**
            // （依頼 697）。利用者が「ノートに戻る」をタップしない限り、カレンダーを起動時の画面にする。
            if CalPrefs.stay && path.isEmpty { path = [.cal] }
            store.restore()
            // 同期（依頼 500）。ノートの一覧と作業画面を渡し、サインインしている場合は定期的な同期を始める。
            Syncing.shared.store = store
            Syncing.shared.desk = desk
            Syncing.shared.load()
            desk.store = store
            // アプリが動いていない間に期日が来た繰り返しの予定を処理する。
            // アプリを開いたときに一度だけ実行する。予定の時刻ではなくこの時点で実行する理由は
            // `Bell` を参照。
            //
            // **初めての利用者には、ここで通知の許可を求めない**（依頼 654）。ここで求めると、通知の確認が
            // ようこそ画面の上に表示されるため。**初めてアプリを開いた利用者が最初に見る画面が、
            // OS の許可を求める画面**になり、さらに利用者は通知が必要な理由を読まないまま
            // 答えることになる。許可は案内が終わってから求める（`TourHooks` の `afterTour`）。
            if !greeting { _ = await Bell.ask() }
            store.catchUp()
        }
        // **`.fileImporter` は1つだけにする。** 同じ View に2つ置くと、SwiftUI は
        // 最後のものだけを残し、もう一方のボタンはタップしても何もしないため
        // （たとえば「保存場所を選ぶ」が「インポート」に置き換わる）。そのため
        // 1つにまとめ、何を選択しているかで受け付けるファイルの種類を決める。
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
                // **保存場所を切り替えたあとに、ノートを移動するかを確認する。** 今の保存場所にある
                // ノートは自動では移動しない。新しいフォルダは空のため、それを予想していなかった
                // 利用者は、書いたノートをすべて見失ったように見えるため。
                if let url = urls.first, let id = relocating,
                   let p = store.places.first(where: { $0.id == id }) {
                    let old = store.url(of: p)
                    store.relocate(id, to: url)
                    if let old, store.trouble == nil, store.notesAt(old) > 0 { moving = old }
                }
            case (.addFolder, .success(let urls)):
                // **保存ディレクトリを追加する**（依頼 511）。追加した直後は同期しない（`NotesStore.add`）。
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
        // **1つの View に `.alert` を2つ置くと、1つしか動作しない。** SwiftUI は
        // 最後のものを残し、もう一方はボタンが何もしないまま表示されるため。
        // 表示されるのに、どちらのボタンをタップしても何も起きず、理由もどこにも表示されない。
        // このアラートは、一覧ではなく1つ上の階層のスタックに置いてある。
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
                    // 作成したノートは、そのままノートの画面で開く。書くために作成したため。
                    //
                    // **作ったノートも「表示」で開く。** デスクトップ版と同じ動作にするため。
                    // 入力したくなった場合は、画面のどこをタップしても
                    // その場で編集画面に切り替わる（`NoteView`）。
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
    /// ノートを削除する前の確認の本文。**元に戻せないことを表示する。** iPhone 版には
    /// ゴミ箱が無いため。
    static let dropWords = "iPhone 版にはゴミ箱が無いため、削除したノートは元に戻せません。"

    /// ノートを削除し、失敗した場合はエラーを表示する。ここで `try?` を使わない。
    /// 通知せずに失敗した削除は、利用者からは削除を実行しなかった場合と区別できず、
    /// 一覧の行が残ったままになるため。
    private func remove(_ note: Note) {
        do { try store.remove(note) } catch { store.trouble = error.localizedDescription }
    }

    @ViewBuilder
    private func row(_ note: Note) -> some View {
                Button {
                desk.open(note, store)
                openDesk()
            } label: {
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
                        // 検索した語が実際に見つかった行を表示する。代わりにノートの冒頭を
                        // 表示しても、利用者が探している情報にならないため。
                        if let hit = store.hits[note.path], !needle.isEmpty {
                            Text(hit).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        } else if !note.excerpt.isEmpty {
                            Text(note.excerpt).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                        // 保存ディレクトリが2つ以上ある場合は、ほかの保存ディレクトリの
                        // ノートにその名前を表示する（依頼 511）。検索の結果に混ざるため。
                        let away = store.many && !store.here(note)
                        if !note.tags.isEmpty || !note.book.isEmpty || away {
                            HStack(spacing: 6) {
                                if !note.book.isEmpty || away {
                                    // フォルダを先に表示する。フォルダは*ノートの場所*を表し、
                                    // 同じ名前の2件を区別する手がかりになるため。
                                    // タグより控えめな色にする。タグは場所ではなく、
                                    // 利用者が自分で付けたものであるため。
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
                    // 行の全体をタップできる範囲にする。ラベルの幅は最も長い行に
                    // 合わせられるため、短いタイトルでは行の大半がタップに反応しない。
                    // ある場所では反応し、その隣では反応しない行は、
                    // 利用者には不具合に見えるため。
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                // 行の文字は指定した色のまま表示する。リンクの青で表示した
                // タイトルは、一覧のすべてのノートが「リンク」に見えるため。
                .buttonStyle(.plain)
                // 行を長押ししてノートをドラッグできるようにする。ドラッグで渡すのはパスで、
                // ドロップ先のどの処理もパスを受け取るため。
                .draggable(note.path)
                // スワイプしてから「削除」をタップする。この2つの操作が確認の役割を果たし、
                // Apple の「メモ」も同じ方式である。`allowsFullSwipe: false` に
                // してあるため、長いスワイプだけでは削除されない。iPhone には
                // ゴミ箱が無く、この一覧で唯一取り消せない操作であるため。
                //
                // スワイプのあとに確認のアラートは表示しない。自動の検査のタップでは、
                // アラートの削除ボタンが反応せず、取り消しのボタンだけが反応し、
                // その原因が分からなかったため。動作を確認できていない確認画面を表示するより、
                // 動作を確認したこのスワイプの操作のほうが安全である。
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
                .contextMenu {
                    // **新しいタブで開く。** タップしただけでは今のタブを
                    // 差し替えるため（デスクトップ版と同じ）、タブを増やす操作をここに置く。
                    // iPhone には右クリックが無いため、長押しのメニューを使う。デスクトップ版の
                    // 「⌥ を押しながらの押下」と同じ動作をする。
                    Button {
                        desk.open(note, store)
                        openDesk()
                    } label: {
                        Label("新しいタブで開く", systemImage: "rectangle.stack.badge.plus")
                    }
                    // **同じ内容のノートをもう1つ作成する**（依頼 412）。下書きのひな形を
                    // 持っている利用者が、毎回それを開いて全文をコピーせずに済むようにするため。
                    //
                    // 置くのは**この区画**（区切り線の上）とする。下の3つは
                    // 「ブックマーク → フォルダへ移動 → エクスポート」という
                    // よく使う順で並んでおり（依頼 90）、間に入れるとその順が崩れるため。
                    // 複製は「もう1つ増やす」操作のため、「新しいタブで開く」と同じ区画に置く。
                    Button {
                        do { _ = try store.duplicate(note) }
                        catch { store.trouble = error.localizedDescription }
                    } label: {
                        Label("複製", systemImage: "plus.square.on.square")
                    }
                    // **このノートをテンプレートにする**（依頼 506・デスクトップ版と同じ言葉）。
                    Button {
                        do { _ = try store.toStencil(note) }
                        catch { store.trouble = error.localizedDescription }
                    } label: {
                        Label("このノートをテンプレートにする", systemImage: "doc.on.doc")
                    }
                    Divider()
                    // よく使う順に並べる。外へ出す操作（エクスポート）は常に最後に置く。
                    Button { shelving = note } label: {
                        Label(note.star == nil ? "ブックマークに登録する" : "ブックマークグループを変える", systemImage: "star")
                    }
                    // このノートと同じ階層だけでなく、すべてのフォルダを表示する。
                    // **受け取った共有フォルダのノートには表示しない**（RQ-F-SYN-23）。移動すると相手から見えなくなるため。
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
                    // ノートを共有フォルダへ移動する、または共有フォルダから戻す。**移動以外のことは
                    // しない。** 前書きに書き込むと、共有を解除した日にすべての
                    // ノートを書き換えることになり、同期先ですべてのノートが差分になるため。
                    if !note.received {
                        Button {
                            // 共有を解除するときは、**元のフォルダへ戻す**（デスクトップ版と
                            // 同じ）。最上位へ戻すと、フォルダで整理している利用者ほど
                            // ノートの場所が分からなくなるため。
                            if note.shared { unshare(note) }
                            else if let sh = store.shares.first { share(note, sh.at) }
                            else { sharing = "グループ" }   // 共有フォルダが無い場合は、作成から始める
                        } label: {
                            Label(note.shared ? unshareWords(note) : "グループと共有する",
                                  systemImage: "person.2")
                        }
                    }
                    // **長押しのメニューから履歴を開く。** デスクトップ版は右クリックで開く。iPhone には
                    // 右クリックが無いため、同じ役割の長押しに割り当てる。
                    Button { past = .init(at: note.path, book: false) } label: {
                        Label("過去バージョン", systemImage: "clock.arrow.circlepath")
                    }
                    // **長押しからも消せる。** 削除の方法がスワイプだけだと、利用者は
                    // 「長押しのメニューに無い＝削除できない」と判断するため。
                    // デスクトップ版のメニューにもある項目である。
                    Divider()
                    // 項目の名前は「削除」とする。iPhone 版にはゴミ箱が無く、元に戻せないため。
                    Button(role: .destructive) { dropping2 = note } label: {
                        Label("削除", systemImage: "trash")
                    }
                }
    }

    /// フォルダにドロップされたノートを移動する。`nil` は最上位。
    ///
    /// 移動したノートがあるかを返す。iOS はその値で、ドロップのアニメーションを
    /// 続けるか、行を元に戻すかを決める。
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

    /// フォルダの錠（依頼 629）。**目印を置いたフォルダごと**かける／やめる。
    private func setBookLock(_ book: String, on: Bool) {
        let at = URL(fileURLWithPath: store.rootPath).appendingPathComponent(book).path
        do {
            try store.setLock(path: at, on: on)
            store.reload()
        } catch {
            store.trouble = error.localizedDescription
        }
    }

    /// 共有フォルダを「ファイル」アプリで開く。クラウド側でグループと共有する設定は、利用者が行う。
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

    /// **タップする前に、どこへ戻るかを表示する。** 「やめる」とだけ表示して別の
    /// フォルダへ移動すると、通知せずにノートを移動するのと同じになるため。
    private func unshareWords(_ note: Note) -> String {
        guard let home = store.home(of: note) else { return "グループとの共有をやめる" }
        return "共有をやめて「\(home.split(separator: "/").last.map(String.init) ?? home)」へ戻す"
    }

    private func make(_ title: String, _ tags: [String]) -> Note? {
        do { return try store.make(titled: title, tags: tags) }
        catch { store.trouble = error.localizedDescription; return nil }
    }

    /// 案内の最後の手順のために、サンプルのノートを1つ開く（依頼 656）。
    ///
    /// **ノートを開くのは一覧の画面の役割とする。** どのノートがあるかを把握しているのは一覧の画面のため。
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

    /// フォルダを移動し、移動したことがアニメーションで分かるようにする。
    ///
    /// **一瞬で切り替わる一覧は、利用者には変わらなかったように見える**ため。
    /// その場合、利用者は操作が反映されたかを確認するために、もう一度タップすることになる。
    /// スライドの向きで、下の階層と上の階層のどちらへ移動したかを表す。
    private func go(_ act: () -> Void) {
        let was = store.at
        act()
        guard store.at != was else { return }
        deeper = store.at.count > was.count
        withAnimation(.easeOut(duration: 0.24)) { walked = store.at }
    }

    /// 共有のフォルダを除いた、自分だけのフォルダ。
    ///
    /// **同じフォルダを2か所に表示しない。** 共有フォルダは上の「共有」の区画に
    /// 並ぶため（ブックマークを別の区画にしたのと同じ理由）。1か所で判定しないと、
    /// 区画が空なのに見出しだけが残るため。
    private var ownBooks: [(name: String, path: String, count: Int)] {
        store.books.filter { b in
            !store.shares.contains { !$0.at.isEmpty
                && (b.path == $0.at || b.path.hasPrefix($0.at + "/")) }
        }
    }

    /// いまツリー表示を描いているかどうか。
    ///
    /// この判定は4か所（フォルダの行・お気に入り・ツリー本体・見出し）で使う。
    /// すべてが一致している必要があり、同じ条件を4か所に書くと、
    /// いずれ一部だけが変更されて食い違うため、1か所にまとめる。
    private var treeing2: Bool {
        store.tree && needle.isEmpty && !store.narrowing && !store.flat
    }

    private var list: some View {
        List {
            if needle.isEmpty {
                // **並び順は利用者が決めた**（依頼 505）。検索（タイトルの下の行）→
                // タグ／フォルダ／期間 → 同期の状態 → カレンダー → 新しいノート →
                // すべてのノート → ブックマーク → フォルダ。**デスクトップ版の左の列と同じ順**
                // （依頼 247）とし、デスクトップ版もカレンダーを最上部に置いている。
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
                        // **右の余白は、何でもない場所**（依頼 270）とする。行のどこをタップしても
                        // 最初のボタンが反応しないように、行そのものにタップの範囲を設定する。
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
                        // **同期の状態は一覧の先頭に表示する**（依頼 500・デスクトップ版と同じ場所）。
                        SyncLine()
                            .listRowBackground(Color.clear)
                            .listRowSeparator(.hidden)
                            .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 4, trailing: 16))
                        // **クラウドが残したファイルを知らせる。** ノートが欠けた一覧を、通知せずに表示しない。
                        // ダウンロードされていないノートも、同時に更新されたコピーも、
                        // amber の側では直せないが、知らせないと利用者には「ノートが消えた」
                        // としか見えないため（デスクトップ版と同じ文言）。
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
                        // **カレンダー**（依頼 454）。デスクトップ版の左の列でも最上部に置いている。
                        // **3つの行（「カレンダー」「新しいノート」「すべてのノート」）は、同じ大きさ・同じ色**（利用者の指定）にする。アイコンは 26pt の
                        // 枠にアクセント色、文字は 16pt の太字。「新しいノート」と揃える。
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
                        // **最も利用者にタップしてほしいボタン。** デスクトップ版と同じ形にし、
                        // 行全体を塗らずに、琥珀色は丸の部分だけに使う。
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
                    } else {
                        // フォルダの名前だけでは、そのフォルダがどこにあるかを表せない。
                        // 「2026」という名前のフォルダが2つある場合も区別できるように、
                        // 一覧の先頭にパンくずリストを表示する。
                        Crumbs(at: store.at, root: store.rootName) { to in
                            go { store.leave(for: to) }
                        }
                        .listRowInsets(EdgeInsets(top: 2, leading: 16, bottom: 8, trailing: 16))
                    }
                }
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            // ブックマーク。**デスクトップ版と同じ名前**にする（依頼 212 で「お気に入り」から
            // 名前を変えた）。iPhone 版だけ古い名前のままだと、同じものが
            // 2つの amber で違う名前で呼ばれるため。
            // ブックマークしたノートは、「ブックマーク」の見出しの下に表示する。
            // 見出しなしで先頭へ移動すると、利用者には理由の分からない移動に見えるため。
            let stuck = treeing2 ? [] : store.pinnedHere(needle)
            // **ブックマークが1つも無くても、ブックマークの区画は表示する**（デスクトップ版と同じ）。1つも無いときに区画ごと消えると、
            // 最初の1つを登録する方法が画面のどこにも表示されないため。
            // 「機能が無いのか、まだ登録していないだけなのか」を、利用者は区別できない。
            if !stuck.isEmpty || (needle.isEmpty && store.at.isEmpty && !store.flat) {
                Section {
                    if stuck.isEmpty {
                        // **登録の方法を表示する。** 「まだありません」だけでは、
                        // 登録の方法が画面のどこにも書かれていないため（利用者の指摘）。
                        // スワイプは長押しより操作が少ないため、スワイプの方法を表示する。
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
            // **共有フォルダは、移動先のフォルダの1つとして表示する。** 共有の設定はクラウドが行い、
            // amber が持つのは「どのフォルダが共有フォルダか」だけである。新しい仕組みではなく、
            // フォルダの1つを別の区画に表示しているだけである。
            //
            // **共有フォルダが無い場合は表示しない。** 空の「共有」の区画を表示すると、共有が
            // 壊れているのか、まだ何も共有していないのかを区別できないため。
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

            // 先にフォルダ、次にこのフォルダのノートを表示する。フォルダをファイルより上に
            // 置くのは、一般的なファイル管理のアプリと同じ操作（フォルダに入って、戻る）にするため。
            // 1階層ずつの一覧。**ツリー表示の間は表示しない。**
            // 表示すると、フォルダもお気に入りも2回ずつ表示され、一覧が壊れたように見えるため。
            if !store.flat && needle.isEmpty && !treeing2 {
                // `..` の行は、上の階層へ移動するボタンであり、ノートを上の階層へ
                // ドロップする場所でもある。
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
                  // **保存ディレクトリが2つ以上ある場合は、切り替えの行を表示する**（依頼 511）。デスクトップ版は
                  // 左の列に親として並べるが、iPhone 版は1階層ずつ表示するため、フォルダの先頭に1行置く。
                  // タップすると一覧が表示され、選択した保存ディレクトリのフォルダに切り替わる。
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
                  ForEach(ownBooks, id: \.path) { b in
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
                    // フォルダにドロップしたノートは、画像も含めてそのフォルダの中へ移動する。
                    // 移動の処理は `note::move_to` が行う。
                    .dropDestination(for: String.self) { paths, _ in
                        drop(paths, into: b.path)
                    } isTargeted: { over in into = over ? b.path : nil }
                    .listRowBackground(into == b.path ? Color.accentColor.opacity(0.15) : nil)
                    .contextMenu {
                        // **下の階層のフォルダは、ここから作成する**（デスクトップ版と同じ）。名前に「/」を
                        // 入力させる方式は、書き方を知っている利用者にしか使えないため。
                        Button { making = b.path } label: {
                            Label("この中にフォルダを作る", systemImage: "folder.badge.plus")
                        }
                        Button { colouring = b.path } label: {
                            Label("フォルダに色をつける", systemImage: "paintpalette")
                        }
                        // フォルダのロック（依頼 629）。**中のノートとサブフォルダのすべてが対象になる。**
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
                        // **受け取った共有フォルダには、招待と「共有するフォルダにする」を表示しない**（RQ-F-SYN-23）。
                        // 招待できるのはフォルダを作った人だけのためである。
                        let gotIt = store.shares.contains(where: { $0.at == b.path && $0.received })
                        if !gotIt, store.shares.contains(where: { $0.at == b.path }) {
                            // Drive と同期している場合は amber の中で招待する（利用者の決定）。そうでない場合は、
                            // 共有の設定をクラウドが行うため、「ファイル」アプリでそのフォルダを開く。
                            Button { invite(b.path) } label: {
                                Label("グループへ招待", systemImage: "person.badge.plus")
                            }
                        }
                        // **共有の設定はクラウドが行う。** amber が保存するのは
                        // 「どのフォルダが共有フォルダか」だけである。そのうえで、
                        // 利用者がクラウド側でこのフォルダをグループの人と共有する。
                        if !gotIt {
                            Button {
                                sharing = b.path
                            } label: {
                                Label("グループと共有するフォルダにする", systemImage: "person.2")
                            }
                        }
                        // フォルダの履歴は、**中のノートの過去の内容をまとめて**表示する。
                        // 利用者は、どのノートを壊したかを覚えていないことが多いため。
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
                  }
                } header: {
                    // フォルダの中にいるときは、上のパンくずリストが現在の場所を表示しているため、見出しを表示しない。
                    // **フォルダのことは、この印一つに**まとめる（依頼 269）。タップするとフォルダの
                    // 構成が表示され、そこで選択または作成する（名前をいきなり入力させない）。
                    // 置く場所は「フォルダ」の見出しの右とする（依頼 504・利用者の指定）。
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

            // **タグの一覧は、一覧の中ではなく、絞り込みの行の「タグ ▾」に置く。**
            //
            // 同じ操作の入口が2つあると、片方を直したときにもう片方が
            // 古いまま残るため。また、一覧の中のタグの行は、**タップすると一覧全体が
            // 動く**ため（絞り込んだ時点でタグの行が消え、次にタップした指が
            // 別の行に当たる）。
            // **検索していないときだけツリーを表示する。** 検索結果のツリーは
            // 読みにくいため。絞り込んでいるときに必要なのは
            // 結果の短い一覧で、そうでないときに必要なのは
            // 何がどこにあるかの確認である。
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
        // 区画の間隔を詰める。既定のままだと、ボタンと絞り込みと見出しだけで
        // 画面の三分の一を使い、ノートが下に押し出されるため。
        .listSectionSpacing(.compact)
        // 検索欄のすぐ下から一覧を始める。一覧が既定で取る上の余白は、
        // 大きなタイトルを置くためのもので、この画面では何も置いていないため。
        .contentMargins(.top, 2, for: .scrollContent)
        // フォルダが変わると一覧ごと差し替える。移動した方向から
        // スライドさせて表示するため。
        .id(walked)
        .transition(.asymmetric(
            insertion: .move(edge: deeper ? .trailing : .leading).combined(with: .opacity),
            removal: .move(edge: deeper ? .leading : .trailing).combined(with: .opacity)
        ))
        // **画面の端から始めたスワイプだけを扱う。** 画面の中央の横スワイプは、行の操作
        // （ノートのブックマークや削除）に使うため、上の階層へ戻る操作は
        // iOS の標準と同じ画面の端に置く。排他ではなく同時に認識させるのは、
        // スクロールを優先するため。この処理が動作を決めるのは、指が離れたあとだけである。
        .simultaneousGesture(
            DragGesture(minimumDistance: 12).onEnded { g in
                // 素早い動きは、実際の距離より長く数える。画面から離れる
                // 瞬間も動いていた指は、さらに先まで動かすつもりだったと見なすため。
                // この処理が無いと、画面の 3 分の 1 をゆっくりドラッグする必要があり、
                // スワイプの操作にならない。
                let went = max(abs(g.translation.width), abs(g.predictedEndTranslation.width) * 0.6)
                guard went > abs(g.translation.height) * 1.4, went > 22 else { return }
                if g.startLocation.x < 36, g.translation.width > 0, let up = store.up {
                    go { store.leave(for: up) }
                } else if g.startLocation.x > wide - 36, g.translation.width < 0 {
                    // **右から左は「開いていたノートへ戻る」。**
                    //
                    // 一覧で左へスワイプする操作は、ノートを開くときと同じ向きのため、
                    // 開いていたノートがある場合は、そのノートへ戻る。
                    // フォルダの「進む」より、開いていたノートを優先する。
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
        // `go` 以外の理由でフォルダが変わることもある（フォルダの復元や、
        // ノートの画面から戻ったとき）。その場合も `walked` を現在のフォルダに合わせる。
        .onChange(of: store.at, initial: true) { _, now in if walked != now { walked = now } }
        // 検索欄（`Seeking`）。
        .modifier(Seeking(needle: $needle, on: $seeking, tags: store.tagsHere))
        .onChange(of: needle) { _, now in
            store.read(now)
            store.find(now)
        }
        .refreshable { store.reload() }
        .modifier(Waking(store: store, desk: desk))
        // ノートの画面は、開いているノートごとに1画面で、その上にタブを置く。
        //
        // **カレンダーも、浮かぶカードではなく画面**（依頼 670）として表示する。シートでは
        // 上に一覧が見えており、下へスワイプすると閉じてしまうため。画面を切り替える方式に
        // すると、左上は「‹ 戻る」になり、月の表を画面全体に表示できる。
        //
        // **移動先は `NavigationStack` の path で選ぶ。** `navigationDestination(isPresented:)` を
        // 同じ画面に二つ置くと**あとに書いたほうだけが効く**ため（依頼 670）、
        // 真偽値を2つ並べる方式は使わない。path なら値で移動先が分かれる。
        .navigationDestination(for: Going.self) { go in
            switch go {
            case .cal:
                // 予定をタップしたら、カレンダーの**上に**ノートの画面を重ねる。
                // 「戻る」をタップするとカレンダーへ戻る（依頼 697）。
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

/// **戻ってきたら、読み直す**（依頼 479）。
///
/// 同じフォルダをデスクトップ版と iPhone 版が更新するため、iPhone を使っていない間に
/// デスクトップ版でノートが書かれる。読み直さないと、アプリを開いた時点の一覧が古いまま表示される。
/// **「引き下げれば更新される」方式では、利用者が気づけない。** 新しいノートがあると
/// 知らない利用者は、引き下げようと思わないため。
///
/// 保存していない編集がある場合は読み直さない。入力中の文字を書き換えないため。
///
/// **一覧の本体には書かない。** 一覧の `body` は型検査が終わる限界に近く、
/// 1行足すだけでビルドできなくなるため（`Seeking` と同じ理由で、ここに分ける）。
struct Waking: ViewModifier {
    let store: NotesStore
    @ObservedObject var desk: Desk

    /// **`scenePhase` ではなく、通知を受け取る。** `onChange(of:)` は
    /// 新旧どちらの形として解釈されるかが呼び出す場所で変わり、引数の数によってビルドできたり
    /// できなかったりするため。必要なのはアプリが前面に戻ったことだけのため、
    /// それだけを知らせる通知を直接受け取る。
    func body(content: Content) -> some View {
        content.onReceive(
            NotificationCenter.default
                .publisher(for: UIApplication.willEnterForegroundNotification)
        ) { _ in
            // **保存していない編集がある場合は読み直さない。** 一覧を読み直すと
            // 開いているタブまで作り直され、入力した文字が消えることがあるため。
            if desk.tabs.contains(where: { $0.dirty }) { return }
            store.reload()
            Task { await Syncing.shared.now("戻った") }
        }
    }
}

/// ノートの検索欄。
///
/// **「ノートを探す」の入力欄は、一覧の上に常に表示する**（依頼 504）。
/// タップしたときだけ表示する方式では、入力欄が小さく、利用者が見つけにくいため。
struct Seeking: ViewModifier {
    @Binding var needle: String
    @Binding var on: Bool
    let tags: [String]

    func body(content: Content) -> some View {
        // **検索欄は常に表示する**（利用者の指定）。
        content
                .searchable(text: $needle, isPresented: $on,
                            placement: .navigationBarDrawer(displayMode: .always),
                            prompt: "ノートを探す")
                // **タグは、検索欄に入力するときに候補として表示する。** 一覧に行として置くと
                // 常に1行分の場所を使うが、タップされるのはときどきだけであるため。
                .searchSuggestions {
                    if needle.trimmingCharacters(in: .whitespaces).isEmpty {
                        ForEach(tags.prefix(20), id: \.self) { t in
                            Label("#\(t)", systemImage: "tag").searchCompletion("#\(t)")
                        }
                    }
                }
    }
}

/// 一覧の先頭の1行。「● 同期しています ・ 最終 hh:mm ・ メールアドレス」の形で表示する。
/// 同期に失敗している場合は赤色で、エラーの内容と「接続確認する」を表示する。同期を始める前は灰色で
/// 「同期していません」と表示する（同期は設定から始める）。
struct SyncLine: View {
    @ObservedObject private var sync = Syncing.shared

    var body: some View {
        if sync.store?.places.contains(where: { $0.sync == "drive" }) == false {
            // **どの保存ディレクトリも「同期しない」の場合は、灰色の1行を表示する**（依頼 511・デスクトップ版と同じ）。
            HStack(spacing: 6) {
                Circle().fill(Color.secondary).frame(width: 7, height: 7)
                Text("同期していません ・ どの保存ディレクトリも「同期しない」").font(.footnote).foregroundStyle(.secondary)
            }
        } else if !sync.signedIn, !sync.later {
            // **同期を始める前は、色付きの区画を表示する**（デスクトップ版の `before` と同じ・利用者が案甲を選択）。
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

/// 招待の画面を表示する。本体の式に直接書くと、`body` の型の確認が時間内に終わらないため、分けている。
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
