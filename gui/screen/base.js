'use strict';
// 画面の共通の部品：画面の状態・保存場所とパス・会社向けの版の判定。

// amber のウィンドウの画面。三列で、左が行き先、真ん中がノートの一覧、右がノートの中身である。
//
// **判断はここに書かない。** タイトルの決め方、絞り込みの AND / OR の解き方、チェックの切り替え方は
// `amber-core` が答える。iPhone 版も同じコードに問い合わせている。
// 画面の側に判断をコピーすると、一度の編集で**同じ操作なのに Mac と iPhone で
// 結果が異なる**不具合が作れてしまうため。

const el = (id) => document.getElementById(id);

/// Enter が押されたか。**キーボードの右にもう一つある。**
///
/// フルサイズのキーボード（会社の端末によく付いているもの）は、テンキーの脇の
/// Enter を `NumpadEnter` として送る。`code === 'Enter'` だけを確認すると、
/// テンキーの Enter を押下した利用者には**表の次のセルが作成されない**ため。
///
/// 箇条書きの点と番号は、`contenteditable` の既定の動作でブラウザが付ける。
/// amber が処理を足しているのは表のセルだけなので、この確認が漏れると
/// **セルだけが作成されない**という形で現れる。
const isEnter = (e) => e.code === 'Enter' || e.code === 'NumpadEnter';

/// **そのキー入力を、いま IME が処理しているか**（依頼 560）。
///
/// `keyCode === 229` は「IME が処理中」を表す古い値である。**Windows では
/// 変換していなくても 229 になることがある。** 日本語入力を有効にしているだけで、
/// 確定済みの行末で押下した `⇧Enter` が 229 で渡される。これを「変換中」と判定して
/// 改行の処理を省くと、既定の `<br>` が 1 つだけ入る。**段落の末尾の `<br>`
/// 1 つは行にならない**ため、利用者には「二回押さないと改行しない」と見える。
///
/// **変換が実際に始まっているかは、amber が把握している**（`composing` は
/// `compositionstart`／`end` で設定している）。229 は `composing` が true のときだけ
/// 変換中とみなす。`isComposing` は仕様どおりの値なので、常に信用する。
const imeBusy = (e) => e.isComposing || (e.keyCode === 229 && composing);

/// パスの最後の要素（ファイル名）を返す。**区切りは `/` だけではない。**
///
/// core が返すパスは OS の形式で、Windows では `C:\Users\…\ノート.md` になる。
/// `split('/')` で分割すると**パス全体**が名前になる。その結果、書き出すと
/// `C：Users…ノート.md` のような名前のファイルが作成され、ゴミ箱へ入れる
/// 確認にもパス全体が表示される。画像の場所を求める処理は、ディレクトリを切り出せずに `''` に
/// なり、**画像が 1 つも表示されなくなる**（Windows の場合のみ）。
const baseOf = (at) => String(at || '').split(/[/\\]/).pop();
/// 最後の要素を除いた残りを返す（末尾の区切りは残す。後ろに名前を繋ぐため）。
const dirOf = (at) => String(at || '').replace(/[^/\\]*$/, '');

/// ファイルのパスを、画像に渡せる `file:` の形にする。
///
/// **Windows のパスは、そのままでは URL にならない。**
/// `'file://' + encodeURI('C:\\Users\\…\\画像.png')` は
/// `file://C:%5CUsers%5C…` になる。この形では `C:` が**ホスト名**として読まれ、
/// 円記号は `%5C` に変換されるため、「この画像は読めません」と表示される。
/// mac のパスは `/` で始まるので、結果として斜線が三本の正しい形になる。
///
/// 正しい形は `file:///C:/Users/…` である。円記号を `/` に直し、先頭に `/` を 1 つ足す。
/// **`\\\\server\\share` は別に扱う**（ホスト名が入るので、斜線は二本のまま）。
/// 会社の保存場所はネットワーク上のフォルダのことがあるため。
const fileURL = (at) => {
    const p = String(at || '').replace(/\\/g, '/');
    if (p.startsWith('//')) return 'file:' + encodeURI(p);
    return 'file://' + encodeURI(p.startsWith('/') ? p : '/' + p);
};
/// このデスクトップ版が動いている OS が mac か。**画面に表示する言葉は、この値で切り替える。**
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);

/// **このファイルは Markdown か**（依頼 668）。表示画面で開けるのは Markdown のファイルだけとする。
///
/// `.py` を表示画面で開いて保存すると、`# ` が見出しに、`* ` が箇条書きに
/// 変換され、**動かないコードが保存される**ため（依頼 666 で起きた不具合と同じ種類）。
const isMd = (path) => /\.(md|markdown)$/i.test(String(path || ''));

/// 拡張子から Monaco の言語を求める（依頼 668）。**表に無い拡張子は `plaintext` とする。**
///
/// Monaco には 81 言語が同梱されているので、配布するファイルは増えない。
const LANGS = {
    bat: 'bat', c: 'c', cc: 'cpp', cfg: 'ini', clj: 'clojure', conf: 'ini',
    cpp: 'cpp', cs: 'csharp', css: 'css', csv: 'plaintext', dart: 'dart',
    dockerfile: 'dockerfile', ex: 'elixir', fs: 'fsharp', go: 'go',
    gradle: 'java', graphql: 'graphql', h: 'cpp', hpp: 'cpp', htm: 'html',
    html: 'html', ini: 'ini', java: 'java', js: 'javascript', json: 'json',
    jsonc: 'json', jsx: 'javascript', kt: 'kotlin', less: 'less', log: 'plaintext',
    lua: 'lua', m: 'objective-c', md: 'markdown', markdown: 'markdown',
    mjs: 'javascript', mm: 'objective-c', pl: 'perl', php: 'php', ps1: 'powershell',
    py: 'python', r: 'r', rb: 'ruby', rs: 'rust', sass: 'scss', scala: 'scala',
    scss: 'scss', sh: 'shell', sql: 'sql', swift: 'swift', tf: 'hcl',
    toml: 'ini', ts: 'typescript', tsx: 'typescript', txt: 'plaintext',
    vb: 'vb', xml: 'xml', yaml: 'yaml', yml: 'yaml', zsh: 'shell',
};
const langOf = (path) => {
    const m = /\.([0-9A-Za-z]+)$/.exec(String(path || ''));
    const name = String(path || '').split(/[\\/]/).pop().toLowerCase();
    if (name === 'dockerfile' || name === 'makefile') return LANGS[name] || 'plaintext';
    return (m && LANGS[m[1].toLowerCase()]) || 'plaintext';
};

/// ゴミ箱の呼び名。**その OS で実際に使われている名前を表示する。**
/// macOS は「ゴミ箱」、Windows は「ごみ箱」である。どちらも正式名で、表記だけが異なる。
const BIN = MAC ? 'ゴミ箱' : 'ごみ箱';

/// キーの組み合わせを、その OS の表記に変換する。
///
/// **表には mac の記号で書いておく**（`⌘⇧O`）。一つの書き方に揃えておくと、
/// 項目を追加する人が迷わないため。表示するときにこの関数で変換する。
///
/// Windows には `⌘` というキーが無いので、`⌘` のまま表示すると**押下できないキーの案内**になる。
/// 記号だけでなく**繋ぎ方も異なる**。mac は詰めて書き（`⌘⇧O`）、Windows は
/// `+` で繋ぐ（`Ctrl+Shift+O`）のが、それぞれの OS の表記である。
const keyText = (k) => {
    if (!k || MAC) return k || '';
    // **空白で区切られている場合は、一つずつ変換する。**
    // `⌘1 ⌘2 ⌘3 ⌘4` のように**組み合わせを並べて**書く箇所があり、全体を一つの
    // 組み合わせとして変換すると `Ctrl+Ctrl+Ctrl+Ctrl+1 2 3 4` と表示されるため。
    // `⌥ 押し` のような説明は下で分けるので、ここでは
    // **記号で始まる部分が二つ以上ある場合だけ**分割する。
    const group = k.split(/\s+/).filter(Boolean);
    if (group.length > 1 && group.every((g) => /^[⌘⌃⇧⌥]/.test(g))) {
        return group.map((g) => keyText(g)).join(' ');
    }
    const map = { '⌘': 'Ctrl', '⌃': 'Ctrl', '⇧': 'Shift', '⌥': 'Alt' };
    const parts = [];
    let rest = '';
    for (const c of k) {
        if (map[c]) parts.push(map[c]);
        else rest += c;
    }
    if (!parts.length) return k;
    // `←` `→` はそのまま残す（矢印はどちらの OS でも同じ表記のため）。
    //
    // **記号のあとの言葉は、`+` で繋がない。** 「⌥ 押し」はキーの組み合わせでは
    // なく説明なので、`Alt+ 押し` と表示すると読めないため。空白で始まる場合は
    // そのまま後ろに置く。
    const tail = rest.trim();
    if (!tail) return parts.join('+');
    return /^\s/.test(rest) ? parts.join('+') + ' ' + tail : parts.concat(tail).join('+');
};

const ask = (method, params) => window.amber.call(method, params || {});

/// **この画面を開いているアプリに、呼び出した処理のハンドラが無い場合**の文言を作る。
///
/// amber の画面は crmaine の中でも動く。crmaine は独自に `ipcMain` を用意して
/// おり、**amber の preload が公開しているハンドラの一部しか持っていない**。
/// 無いハンドラを呼ぶと Electron が例外をそのまま返すので、利用者には
///
///     置けません: Error invoking remote method 'amber:welcome':
///     Error: No handler registered for 'amber.welcome'
///
/// という表示になる。これでは利用者は何が原因なのか分からない。
/// 利用者が対処する方法も無い（対処するのは同梱している側である）。
///
/// **そのエラーだけ、利用者に分かる文に置き換える。** ほかの失敗はそのまま表示する。
/// 「保存できません: 権限がありません」のような失敗は、利用者が対処できるため。
///
/// **包みだけを剥がす。** Electron は**成功しなかった呼び出しをすべて**
/// `Error invoking remote method` で包むので、この文字列で判定すると、エンジンの
/// 実際の失敗まで「対応していません」に置き換わる。**ハンドラが無いことを
/// 示しているのは `No handler registered` の一語だけである。**
function why(e) {
    const m = String((e && e.message) || e);
    if (/No handler registered/.test(m)) {
        return 'この画面を開いているアプリが、まだこの操作に対応していません';
    }
    // 包みの中の一行だけを表示する。外側の文言は、利用者には意味が無いため。
    const inner = m.match(/Error invoking remote method '[^']*':\s*(?:Error:\s*)?([\s\S]+)/);
    return inner ? inner[1] : m;
}

const state = {
    /// 1 つ目の保存ディレクトリ（`places[0].dir`）。**保存ディレクトリが一つだけだった
    /// 頃から残っている値**で、どれか一つで足りる処理（サンプルの配置・テンプレート）が使う。
    /// ノートを扱う処理は `rootOf(path)` で、そのノートの保存ディレクトリを求める。
    root: '',
    /// 保存ディレクトリの一覧（依頼 511）。**いくつでも登録できる。**
    /// `[{ name, dir, sync: 'drive'|'none', at }]`。`at` は Drive 上の
    /// 保存場所（'' は `ambər` の直下、それ以外は `ambər/<at>/`）。名前を変更しても
    /// `at` は変えない（Drive 上のフォルダを移動しないため）。
    places: [],
    /// 読めなかった保存ディレクトリ（`dir` → 理由）。外付けのディスクを外した場合や、削除した場合に入る。
    placeTrouble: {},
    notes: [],
    /// フォルダの一覧。**絶対パス**で持つ（相対パスだと、
    /// 二つの保存ディレクトリにある同じ名前の「仕事」を区別できないため）。
    books: [],
    /// ロックしたフォルダ（絶対パス・依頼 629）。中のノートとサブフォルダにも適用する。
    locks: [],
    stars: [],
    /// 期間の絞り込み（`{ which: 'updated'|'created', from, to }`）。
    /// `from` / `to` は `YYYY-MM-DD` か null（片方だけでもよい。「この日
    /// 以降すべて」「この日まで」を指定できないと、範囲の絞り込みとして使えないため）。
    when: null,
    /// まだダウンロードされていないノート（クラウドが名前だけ置いている）。
    waiting: [],
    /// 利用者の名前。共有したノートの「誰が」に使う（ノートには書かない）。
    me: '',
    /// グループと共有しているフォルダの一覧。**一つとは限らない。** 共有の設定はフォルダごとに置く
    /// ので、グループ用と仕事用の両方があってよい。`[{ at, by }]`。
    shares: [],
    /// 押下して選択した絞り込み。**タグはすべてに一致・フォルダはどれかに一致**で絞る。
    /// ノートは一つのフォルダにしか入らないので、フォルダを「すべてに一致」にすると
    /// 二つ選択した時点で必ず 0 件になるため。
    picks: { tag: [], book: [] },
    /// amber の保存ディレクトリの外にあるファイルを、単発で開いているか。
    guest: false,
    colors: {},
    /// 共有のフォルダへ入れたノートが、元にあったフォルダ（ルートからのパス →
    /// フォルダ名）。**共有をやめたときに、元のフォルダへ戻す。**
    came: {},
    /// まとめて選択しているノートのパス。**開いているノートとは別に持つ。**
    /// 選択していても、右の列にはこれまでどおり開いているノートが表示される。
    picked: new Set(),
    /// 範囲選択（Shift を押しながら押下）の起点。
    anchor: null,
    /// いま選択している行き先。kind は all / book / star / tag。
    dest: { kind: 'all', what: '' },
    filter: '',
    /// 絞り込みの意味。**core に問い合わせた OR of ANDs** を持っておく。
    groups: [],
    open: null,      // いま開いているノート（一覧の行そのもの）
    stamp: null,     // 開いたときのファイルの状態。保存前に「まだ同じファイルか」を問い合わせる
    /// front matter。**エディタには表示しないが、保存では必ず書き戻す。**
    head: '',
    dirty: false,
};

/* 保存ディレクトリ（依頼 511）
 *
 * **パスは絶対パスで持つ。** フォルダ（`state.books`・`state.dest.what`・ノートの
 * `book`）はすべて絶対パスである。相対パスにすると、二つの
 * 保存ディレクトリにある同じ名前の「仕事」を区別できないため。**相対パスが必要なのは
 * core に渡すときだけ**である（`relOf`）。
 */

/// そのパスが入っている保存ディレクトリを返す（無ければ null）。パスの長いほうを優先する。
/// 保存ディレクトリの中に別の保存ディレクトリがあっても、近いほうを返すため。
function placeOf(path) {
    if (!path) return null;
    let hit = null;
    for (const p of state.places) {
        if (path !== p.dir && !path.startsWith(p.dir + '/')) continue;
        if (!hit || p.dir.length > hit.dir.length) hit = p;
    }
    return hit;
}

/// そのパスの保存ディレクトリを返す。見つからなければ 1 つ目の保存ディレクトリを返す。
const rootOf = (path) => { const p = placeOf(path); return p ? p.dir : state.root; };

/// 保存ディレクトリからの相対パスを返す（保存ディレクトリそのものなら ''）。
function relOf(path) {
    const root = rootOf(path);
    if (path === root) return '';
    return path.startsWith(root + '/') ? path.slice(root.length + 1) : path;
}

const manyPlaces = () => state.places.length > 1;

/// パスの最後の要素の名前を返す。**`/` と `\\` の両方で分割する。**
///
/// `split('/')` だけでは、Windows のパス（`C:\Users\…\OneNote`）は一つも
/// 分割されず、**パス全体が返る**。その結果、左の列にパスがそのまま並んで読めなくなるため
/// （依頼 596）。この関数はどの OS のパスも受け取るので、
/// 区切りは実行中の OS に合わせない。
function leafOf(path) {
    const s = String(path || '');
    const at = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return at < 0 ? s : s.slice(at + 1);
}

/// `at` が `dir` そのものか、`dir` の中にあるかを返す。**区切りは `/` と `\\` の両方で判定する。**
///
/// Windows では、core が返すノートのパスは `C:\\Users\\…\\amber\\仕事\\a.md` の形になり、
/// この画面が `/` で繋いだパスと混ざる。`dir + '/'` だけで判定すると、Windows のパスはどの
/// フォルダの中にも無いと判定されるため。区切りの直前までで判定するので、名前の先頭が同じだけの
/// 別のフォルダ（`amber` と `amber2`）は中と判定しない。
function within(at, dir) {
    const s = String(at || '');
    const d = String(dir || '');
    if (!d) return false;
    return s === d || s.startsWith(d + '/') || s.startsWith(d + '\\');
}

/// OS の機能（ごみ箱・エクスプローラ）へ渡すパスの、区切りを揃える。
///
/// **区切りが混ざったパスを、Windows のごみ箱は受け付けない。** この画面は
/// 保存ディレクトリと中のパスを `/` で繋ぐので、Windows では
/// `C:\Users\…\OneNote/次期情報` という形になる。ファイルの読み書きは
/// この形でも成功する（Node も Rust も受け付ける）ので、**取り込みも表示も保存も
/// 動作する**。失敗するのはごみ箱へ入れる処理だけで、確認で「はい」を押下しても
/// 何も起きない（依頼 714）。
///
/// **この処理は画面側に置く。** 同梱する側（crmaine）は `amber:trash` を独自に
/// 実装しているので（`crmaine/gui/amber.js`）、amber の `main.js` で揃えても
/// crmaine の中の amber には反映されないため。画面は `amber-gui.zip` で配布される。
/// `main.js` の側にも同じ処理があり、最後の防止策として働く。
/// 二つの処理が食い違わないかは `scripts/win-test.js` が確認する。
///
/// 区切りは**そのパスが使っているほう**に合わせる（実行中の OS では決めない）。
/// 空のパスは空のまま返す。空のパスは「いまの場所」と解釈され、それを
/// ごみ箱へ渡すと作業中のディレクトリが削除されるため。
function osPath(at) {
    const s = String(at == null ? '' : at);
    if (!s.trim()) return '';
    return /^[a-z]:[\\/]|^\\\\/i.test(s) ? s.replace(/\//g, '\\') : s;
}

/// ごみ箱へ入れる。**`window.amber.trash` を直接呼ばない。** 呼び出す箇所を
/// この関数一つにして、区切りを揃える処理を忘れないようにするため。
const toBin = (at) => window.amber.trash(osPath(at));

/// その場所をエクスプローラ（Finder）で開き、選択した状態で表示する。同じ理由で、この関数を通す。
const revealAt = (at) => window.amber.reveal(osPath(at));

/// ファイルの大きさを読みやすい表記にする。1 MB 以上は MB、それ未満は KB で表す。
const sizeWords = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB'
    : Math.max(1, Math.round(n / 1024)) + ' KB');

/// フォルダの表示名を返す。保存ディレクトリそのものなら、保存ディレクトリの名前を返す。
function bookName(dir) {
    const p = placeOf(dir);
    if (p && p.dir === dir) return p.name;
    return leafOf(dir);
}

/// フォルダの表示用の文字列を作る（画面下の通知・ダイアログ）。保存ディレクトリが二つ以上ある場合は、
/// 保存ディレクトリの名前を先頭に付ける。「仕事」だけでは、どちらの仕事か分からないため。
function bookLabel(dir) {
    const p = placeOf(dir);
    const rel = relOf(dir);
    if (!p) return rel || dir;
    if (!rel) return manyPlaces() ? p.name + '（トップページ）' : '（トップページ）';
    return (manyPlaces() ? p.name + ' › ' : '') + rel;
}

/// 「〜へ」の形の文字列を作る（画面下の通知）。保存ディレクトリの直下なら「トップページへ」、フォルダなら「「仕事」へ」。
function dirWords(dir) {
    const p = placeOf(dir);
    if (p && p.dir === dir) return (manyPlaces() ? '「' + p.name + '」の' : '') + 'トップページへ';
    return '「' + bookLabel(dir) + '」へ';
}

/// 新しいノートを作成する場所を返す。**いま表示しているフォルダ**とする（フォルダも保存
/// ディレクトリも選択していなければ、1 つ目の保存ディレクトリの直下）。
function hereDir() {
    const { kind, what } = state.dest;
    if ((kind === 'book' || kind === 'place') && what) return what;
    return state.root;
}

/// 移動先の一覧を作る（`askPick` の items）。保存ディレクトリごとに、その直下と
/// 中のフォルダを並べる。値はすべて絶対パスである。
function bookChoices() {
    const out = [];
    for (const p of state.places) {
        out.push({ name: manyPlaces() ? p.name + '（トップページ）' : '（トップページ）', value: p.dir });
        for (const b of state.books) {
            if (rootOf(b) !== p.dir) continue;
            out.push({ name: (manyPlaces() ? p.name + ' › ' : '') + relOf(b), value: b });
        }
    }
    return out;
}

/// ノートを移動する。**同じ保存ディレクトリの中なら `root` を渡す**（core が画像も
/// 一緒に移動し、同期の記録に「名前が変わった」と記録するため）。別の保存ディレクトリへ
/// 移動する場合は渡さない。移動先の同期の記録に、保存ディレクトリの外のパスを書かないためである
/// （同期では、元の場所で削除し、移動先で新しく追加したものとして扱う）。
async function moveOp(path, dir) {
    const same = rootOf(path) === rootOf(dir);
    const r = await ask('move', { path, dir, root: same ? rootOf(path) : '' });
    // **移動したあとの処理は、名前の変更と同じにする。**
    //
    // パスで持っているもの（タブ・保存してあるタブの中のノート・表示の履歴・
    // 開いているノート）を新しいパスに付け替える。`afterRename` を呼ばないと、共有に入れる・外す・
    // フォルダへ移す のあと、保存してあるタブの中のノートだけが古いパスを指したままになる。
    // そのタブへ戻ると `restoreTab` が古いノートを `state.open` に戻すので、以降の保存は
    // **存在しないパス**へ書き込み、「No such file」で失敗する。入力した文字はファイルに
    // 保存されず、同期は「変わっていません」と表示するため。
    if (r && r.path && r.path !== path) afterRename(path, r.path);
    return r;
}

/// 開いているノートの保存ディレクトリを返す（開いていなければ 1 つ目の保存ディレクトリ）。
const openRoot = () => (state.open ? rootOf(state.open.path) : state.root);

/// 保存ディレクトリの一覧を設定に保存する（`root` も一緒に保存する。main.js のサンプルの配置など、一つで足りる処理が読むため）。
function savePlaces() {
    state.root = state.places.length ? state.places[0].dir : state.root;
    window.amber.remember({ places: state.places, root: state.root });
}

/// すべての保存ディレクトリについて、ファイルの変更の監視を設定し直す。
async function rewatch() {
    sayIfBlind(await window.amber.watch(state.places.map((p) => p.dir)));
}

/// **会社向けのビルドでは、外部のネットワークに接続する機能を表示しない**（依頼 602・本人
/// 「会社でビルドする際には、『同期』に関する機能や表示はすべてクローズに
/// したい」「カレンダーもフォルダも同期っていう概念は会社のビルドに不要だ」）。
///
/// 閉じるのは**外部へデータを送る機能**だけである。具体的には、Google Drive の同期、iCal の購読
/// （＝カレンダーの同期）、グループでの共有を閉じる。**カレンダーの画面そのものと、
/// チームの CSV は残す。** これらは会社の Outlook の予定を読むための機能で、
/// 外部へは何も送らない（参照のみ）ため。
///
/// 表示しないだけでなく、**処理も実行しない。** 押下しても動かないボタンを並べるより、表示しないほうがよいため。
let OFFICE = false;
const officeReady = (async () => {
    try {
        OFFICE = (await window.amber.edition()) === 'office';
    } catch {
        OFFICE = false;                       // 版を取得できない環境では、通常のビルドとして扱う
    }
    if (OFFICE) document.body.classList.add('office');
    return OFFICE;
})();
