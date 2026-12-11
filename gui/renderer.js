'use strict';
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

// マーク

/// アプリの中に表示するマーク。**アプリのアイコンの画像そのもの**を小さくして表示する。
///
/// SVG で同じ形を別に描くと、アイコンを変更したときに画面の中のマークだけが
/// 古い形のまま残る。複数のコピーが互いに一致するかは検査できても、
/// 「アイコンと同じか」は検査できないため。同じ画像を使えば、食い違いは起きない。
///
/// 画像は 128px のもので足りる。最も大きい表示（54）の2倍と、iPhone の
/// 38pt の3倍（114）の両方を満たすため。
function mark(size) {
    return '<img src="../packaging/amber-mark.png" width="' + size + '"'
        + ' height="' + size + '" alt="" aria-hidden="true">';
}

let sayTimer = null;
function say(text) {
    const box = el('say');
    box.textContent = text;
    box.classList.add('on');
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => box.classList.remove('on'), 2200);
}

// 行き先（左）

/// フォーカスがいまノートの中（表示画面か編集画面）にあるか。
///
/// **フォーカスがノートから外れると保存が実行される。** 保存は一覧を作り直すので、マウスの
/// ボタンを押してから離すまでのあいだに保存が実行されると `click` が発生しない。そのため、一覧や左の列を
/// 押下したときだけ、フォーカスを移さない。ほかの場所からは既定の動作のままとする（検索欄から押下した
/// ときにフォーカスが検索欄に残ると、↑↓ で一覧を移動できなくなるため）。
function inNote(at) {
    return !!at && (el('read').contains(at) || el('ed').contains(at));
}


function tagsOf(notes) {
    const seen = new Map();
    for (const n of notes) for (const t of n.tags || []) seen.set(t, (seen.get(t) || 0) + 1);
    return [...seen.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

const starred = (n) => n.star !== null && n.star !== undefined;

function drawRail() {
    // **カレンダーを表示しているあいだは、左の列でカレンダーだけを選択中の色で表示する。**
    // 行き先（すべてのノート など）の選択中の色は消す。カレンダーを閉じると元に戻る。
    const on = (kind, what) => !calOn && state.dest.kind === kind && state.dest.what === what;
    const rows = [];
    // 名前は固定の文字列なので、`BRAND` をそのまま置く（利用者が入力した文字は入らない）。
    rows.push('<div id="railtop"><span class="wm">' + BRAND + '</span></div>');
    // 「＋」を全角の空白で離すと、文字と記号のあいだが不揃いになる。
    // そのため、マークは琥珀色の円の中に描く（同じ太さ・同じ大きさで、文字と揃う）。
    // **カレンダーは、いちばん上に一つ**置く（ノートと切り離して最上段に置く）。
    // ここに置かないと、コマンドパレットを知っている人しかカレンダーを開けないため（依頼 454・467）。
    // **カレンダーを開いているあいだは、この行を選択中の表示にする。** 行き先は変えない（一覧はそのまま）が、
    // いま何を表示しているかは画面で示すため（依頼 477）。
    rows.push('<div class="dest' + (calOn ? ' on' : '')
        + '" data-kind="cal" data-what="" data-depth="0">'
        + '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true">'
        + '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"'
        + ' stroke-linejoin="round">' + RAIL_MARKS.cal + '</g></svg>'
        + '<span class="nm">カレンダー</span></div>');
    rows.push('<div class="sp"></div>');
    rows.push('<button id="new"><span class="ring">'
        + '<svg viewBox="0 0 16 16" aria-hidden="true">'
        + '<path d="M8 3.4v9.2M3.4 8h9.2" stroke="currentColor" stroke-width="2.2"'
        + ' stroke-linecap="round"/></svg></span>'
        + '<span>新しいノート</span></button>');

    // 「ノート」という見出しは置かない。すぐ下が「すべてのノート」なので、見出しの意味が無いため。
    // 「すべてのノート」は見出しの無い一行として置く。
    rows.push(dest('all', '', 'すべてのノート', state.notes.length, on('all', '')));

    const stars = state.notes.filter(starred);
    {
        // **ブックマークが一つも無くても見出しは表示する。** 無いときに見出しごと消えると、
        // 最初の一つを作る入口が無くなり、利用者には「実装されていないのか、
        // 表示されていないだけなのか」が区別できないため。
        rows.push(head('ブックマーク', 'star'));
        rows.push(dest('star', '', 'すべて', stars.length, on('star', '')));
        for (const sh of state.stars) {
            const n = stars.filter((x) => x.star === sh || (x.star || '').startsWith(sh + '/')).length;
            rows.push(dest('star', sh, sh.split('/').pop(), n, on('star', sh), sh.split('/').length - 1));
        }
    }

    {
        rows.push(head('フォルダ', 'book'));
        // **保存ディレクトリが二つ以上なら、それぞれが親の一行**になる（依頼 511・案ア）。
        // その下にフォルダを一段下げて並べる。一つだけの場合は、これまでどおり
        // フォルダだけを並べる（親が一つだけの階層は、不要な段になるため）。
        const base = manyPlaces() ? 1 : 0;
        for (const p of state.places) {
            if (manyPlaces()) rows.push(placeRow(p, on('place', p.dir)));
            for (const b of state.books) {
                if (rootOf(b) !== p.dir) continue;
                // **共有のフォルダは、ここには表示しない。** 下の「共有」の見出しの下に
                // 同じものが並ぶため。二つの場所に同じものが表示されると、利用者は
                // 二度削除しようとする（ブックマークを別の見出しにしたのと同じ理由）。
                if (state.shares.some((sh) => sh.at !== rootOf(sh.at) && (b === sh.at || b.startsWith(sh.at + '/')))) continue;
                const n = state.notes.filter((x) => x.book === b || x.book.startsWith(b + '/')).length;
                // ロックしたフォルダには 🔒 を付ける（依頼 629）。右クリックの
                // メニューを開くまで分からないと、ロックしたことを利用者が忘れるため。
                const shut = state.locks.some((l) => b === l || b.startsWith(l + '/'));
                rows.push(dest('book', b, leafOf(b) + (shut ? ' 🔒' : ''), n, on('book', b),
                               relOf(b).split('/').length - 1 + base, state.colors[b]));
            }
        }
    }

    // **共有は、行き先の一つ。** 共有の実際の処理はクラウドが行い、amber が持つ
    // のは「どのフォルダを共有しているか」だけである。そのため、ここは新しい仕組みではなく、
    // フォルダの一つを別の見出しで表示しているだけになる。
    //
    // **共有を設定していない場合は表示しない。** 空の「共有」が並んでいると、共有が
    // 壊れているのか、まだ何も共有していないのかを区別できないため。共有を設定する入口は
    // フォルダの右クリックのメニューにある。
    if (state.shares.length) {
        rows.push(head('共有'));
        for (const sh of state.shares) {
            const n = state.notes.filter((x) => inShare(sh.at, x)).length;
            const top = sh.at === rootOf(sh.at);
            rows.push(dest('share', sh.at, top ? (manyPlaces() ? bookName(sh.at) : 'すべて') : sh.at.split('/').pop(), n,
                           on('share', sh.at)));
        }
    }

    const tags = tagsOf(state.notes);
    {
        rows.push(head('タグ', 'tag'));
        // 30 件までにする。**タグは増え続ける**ので、すべて並べると行き先の列が
        // 「タグの一覧」になり、フォルダもブックマークも画面の外へ押し出されるため。
        for (const [t, n] of tags.slice(0, 30)) rows.push(dest('tag', t, t, n, on('tag', t)));
    }
    el('rail').innerHTML = rows.join('');
    el('new').onclick = () => cmdNewNote();
    if (el('savenow')) el('savenow').onclick = () => save();
    if (el('zenbtn')) el('zenbtn').onclick = () => setZen(!zen);
    for (const b of el('rail').querySelectorAll('.plus')) {
        b.onclick = (e) => { e.stopPropagation(); railPlus(b.dataset.plus); };
    }
    for (const d of el('rail').querySelectorAll('.dest')) {
        // 一覧の行と同じ理由で、ボタンを押した時点で処理する（`.row` のコメントを参照）。
        d.onmousedown = (e) => {
            if (e.button !== 0) return;
            if (inNote(document.activeElement)) e.preventDefault();
            // **カレンダーは行き先ではない。** 一覧を絞るのではなく、
            // 月の表を開く。押下したあとに一覧が空になると、利用者は
            // 何が起きたか分からないため（依頼 467）。
            if (d.dataset.kind === 'cal') { cmdCalendar(); return; }
            // **行き先を選択した場合は、カレンダーを閉じる**（依頼 554）。
            //
            // ノートを開いたときも同じ決まりである（依頼 478）。カレンダーを閉じないと、
            // 「すべてのノート」を押下して一覧を絞っても、月の表が表示されたままで、
            // 絞った結果が見えないため。
            // 閉じる処理は `calShut` にまとめてあるので、ここで書き直さない。
            if (calOn) calShut();
            state.dest = { kind: d.dataset.kind, what: d.dataset.what };
            drawRail();
            drawList();
        };
        d.oncontextmenu = (e) => {
            e.preventDefault();
            railMenu(d.dataset.kind, d.dataset.what, { x: e.clientX, y: e.clientY });
        };
    }
}

/// 行き先の左に表示するマーク。**フォルダと、ブックマークと、タグを、形で区別する。**
///
/// 名前だけでは、色を付けていないフォルダとブックマークのフォルダが文字でしか区別できない。
/// 列は上から下へ読むものなので、見出しを覚えていないと**いま何の
/// 一覧を見ているのか分からない**ため。
///
/// 色は形に加えて付ける（色だけで区別しない）。色を見分けにくい人にも、
/// フォルダがフォルダの形で表示されるようにするため。
const RAIL_MARKS = {
    all: '<path d="M1.5 9.5h3.2l1 1.8h4.6l1-1.8h3.2M1.5 9.5 3.4 3.6h9.2l1.9 5.9'
        + 'v3.4a1 1 0 0 1-1 1H2.5a1 1 0 0 1-1-1z"/>',
    star: '<path d="M8 1.9 10 6l4.5.6-3.3 3.1.8 4.4L8 12l-4 2.1.8-4.4L1.5 6.6 6 6z"/>',
    // 月の表。**四角に横線一本と、上の綴じ具二つ**を描く。どの国の人も
    // カレンダーだと分かる形にするため（絵は世界のどこでも同じ意味のものを選ぶ）。
    cal: '<path d="M2.2 4.4h11.6a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1H2.2a1 1 0 0 1-1-1'
        + 'V5.4a1 1 0 0 1 1-1zM1.2 7.4h13.6M5 2.2v2.6M11 2.2v2.6"/>',
    book: '<path d="M1.6 12.6V4.2a1 1 0 0 1 1-1h3.3l1.5 1.8h6a1 1 0 0 1 1 1v6.6'
        + 'a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/>',
    // **ラベルの形。** 「＃」を線で描くと、16px の枠に
    // 四本線が詰まって、文字の「＃」が太って見えるだけになるため、タグはラベルの形にする。
    // 共有は**二人の人の形**にする。フォルダでも星でもない形にして、「ここに置いたものは
    // 自分だけのものではない」ことが、名前を読まなくても分かるようにするため。
    share: '<circle cx="5.6" cy="5.4" r="2.5"/><circle cx="11.2" cy="6.6" r="1.9"/>'
        + '<path d="M1.6 13.4c0-2.2 1.8-3.6 4-3.6s4 1.4 4 3.6"/>'
        + '<path d="M11 9.9c1.9.1 3.4 1.4 3.4 3.5"/>',
    tag: '<path d="M9.1 1.9h3.9a1.1 1.1 0 0 1 1.1 1.1v3.9a1.1 1.1 0 0 1-.32.78'
        + 'l-6.1 6.1a1.1 1.1 0 0 1-1.56 0L1.9 9.58a1.1 1.1 0 0 1 0-1.56l6.1-6.1'
        + 'a1.1 1.1 0 0 1 .78-.32z"/><path d="M11.2 4.8h.01"/>',
    // 保存ディレクトリは**取っ手の付いた横長の収納の形**にして、フォルダの形と
    // 区別する。中にフォルダが並ぶ「フォルダを入れるもの」なので、同じ形だと
    // インデントの深さでしか区別できないため。
    place: '<path d="M1.8 6.2h12.4v6.3a1 1 0 0 1-1 1H2.8a1 1 0 0 1-1-1z'
        + 'M3.2 6.2 4.6 2.9h6.8l1.4 3.3M6.4 9.8h3.2"/>',
};

/// 保存ディレクトリの一行を作る（依頼 511）。右に同期先のラベル（Drive の場合のみ）とノートの数を表示する。
/// 読めなかった場合は薄く表示して「見つかりません」と表示する。行ごと消して、消えたように見せないため。
function placeRow(p, isOn) {
    const n = state.notes.filter((x) => x.root === p.dir).length;
    const lost = state.placeTrouble[p.dir];
    const badge = (p.sync === 'drive' && !OFFICE) ? '<span class="sy">Drive</span>' : '';
    return '<div class="dest' + (isOn ? ' on' : '') + (lost ? ' lost' : '') + '" data-kind="place"'
        + ' data-what="' + escapeAttr(p.dir) + '" data-depth="0"'
        + (lost ? ' title="' + escapeAttr(lost) + '"' : '') + '>'
        + '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true">'
        + '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"'
        + ' stroke-linejoin="round">' + RAIL_MARKS.place + '</g></svg>'
        + '<span class="nm">' + escapeHtml(p.name) + '</span>' + badge
        + '<span class="n">' + (lost ? '見つかりません' : n) + '</span></div>';
}

function dest(kind, what, name, n, isOn, depth, color) {
    const d = RAIL_MARKS[kind] || RAIL_MARKS.book;
    // **色を付けたフォルダは、塗る。** 線にだけ色を付けると、
    // 15px の輪郭の色を見分けることになり、「色を付けた」ことに気づけないため
    // （iPhone 版も塗っている）。塗ると、離れて見ても色で見分けられる。
    const tint = color ? ' style="color:' + escapeAttr(color) + '"' : '';
    const fill = color ? escapeAttr(color) : 'none';
    const mark = '<svg class="mk" viewBox="0 0 16 16" aria-hidden="true"' + tint + '>'
        + '<g fill="' + fill + '" stroke="currentColor" stroke-width="1.35"'
        + ' stroke-linecap="round" stroke-linejoin="round">' + d + '</g></svg>';
    return '<div class="dest' + (isOn ? ' on' : '') + '" data-kind="' + escapeAttr(kind) + '"'
        + ' data-what="' + escapeAttr(what) + '" data-depth="' + (depth || 0) + '">'
        + mark + '<span class="nm">' + escapeHtml(name) + '</span><span class="n">' + n + '</span></div>';
}

// 一覧（中）

/// このノートは、その共有のフォルダの中にあるか（`at` は絶対パス。保存ディレクトリそのもの
/// なら、その中のすべてが該当する）。
const inShare = (at, n) => !at || n.book === at || (n.book || '').startsWith(at + '/');

function inDest(n) {
    const kind = state.dest.kind;
    const what = state.dest.what;
    if (kind === 'share') return inShare(what, n);
    if (kind === 'place') return n.root === what;
    if (kind === 'book') return n.book === what || n.book.startsWith(what + '/');
    if (kind === 'tag') return (n.tags || []).includes(what);
    if (kind === 'star') {
        if (!starred(n)) return false;
        return what === '' || n.star === what || (n.star || '').startsWith(what + '/');
    }
    return true;
}

/// 一覧を絞り込む。**検索の文字列の意味は core が決める**（`note::terms` = OR of ANDs）。
/// キー入力ごとではなく、文字が変わったときに一度だけ問い合わせる（iPhone 版と同じ方式）。
/// この関数が行うのは照合だけで、どれか一組の語がすべて含まれていれば一致とする。
function narrowed() {
    let here = state.notes.filter(inDest);
    // **押して選んだものは、文字にしない。** `tag:仕事` のような文字を検索欄に
    // 入れると、押下しただけなのに記法が表示され、解除するには文字を削除する
    // ことになるため。選択したものは選択した状態として持つ。
    for (const t of state.picks.tag) here = here.filter((n) => (n.tags || []).includes(t));
    if (state.picks.book.length) {
        here = here.filter((n) => state.picks.book.some(
            (b) => n.book === b || (n.book || '').startsWith(b + '/')));
    }
    // **期間は記法ではなく、日付そのもので絞る。** `updated:` のような
    // 書き方を追加すると、利用者が覚える記法が一つ増えるため。
    if (state.when) here = here.filter(inWhen);
    if (!state.filter.trim() || !state.groups.length) return here;
    return here.filter((n) => state.groups.some((g) => g.every((t) => hitTerm(n, t))));
}

/// その日付が、選択した範囲の中にあるか。
///
/// **日付で比べる。** 秒で比べると「9月6日まで」が 9月6日の 0時0分までに
/// なり、その日に書いたノートがすべて除外されるため。利用者の言う「まで」はその日を
/// 含む。`YYYY-MM-DD` の文字列で比べれば、この取り違えは起きない。
function inWhen(n) {
    const at = n[state.when.which];
    if (!at) return false;
    const day = dayOf(at);
    if (state.when.from && day < state.when.from) return false;
    if (state.when.to && day > state.when.to) return false;
    return true;
}

/// 秒を `YYYY-MM-DD` に変換する（**端末のタイムゾーンの日付で**）。
function dayOf(sec) {
    const d = new Date(sec * 1000);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
        + '-' + String(d.getDate()).padStart(2, '0');
}

/// **終日の予定は、その日に amber を開いた時点で通知する。**
///
/// 時刻の無い予定（`remind: 2026-09-23`）には通知する時刻が無いので、
/// 「その日に開いた時点」で通知する決まりとする。「今日か」は core が判定する（`allday`）。
/// iPhone 版と同じ結果にするため。
///
/// **同じ日に何度開いても通知は一度だけとする。** 開き直すたびに通知すると、利用者が
/// 通知そのものを無効にするため。通知したことはこの端末の設定に記録し、ノートには
/// 書かない（通知しただけでノートが変わると、同期先で差分になるため）。
///
/// 通知を表示できない環境では、画面下の通知の一行で知らせる。何も表示せずに省くと、
/// 登録した予定が一度も知らされないまま過ぎるため。
let rangAllday = {};
let alldayOn = '';
/// 通知を表示する関数。**試験から差し替えられるように、間に一つ関数を挟む。** `window.amber` は
/// preload が変更不可にして渡すので、直接書き換えても何も報告されずに無視される。
/// その場合、試験中に実際の通知が Mac に表示されるため。
let ringNow = (title, body) => window.amber.ring(title, body);
/// **期日の来た繰り返しのノートを複製する**（依頼 747）。
/// iPhone 版だけが複製すると、デスクトップ版だけを使う人には繰り返しのノートが作成されないため。
/// 判断するのは core（`catchup`）で、保存ディレクトリごとに問い合わせる。
/// 起動時と、日付が変わってからウィンドウが前面に出たときに呼ぶ（`ringAllday` と同じ）。
async function catchUp() {
    let made = 0;
    for (const p of state.places) {
        if (state.placeTrouble[p.dir]) continue;
        try { made += ((await window.amber.call('catchup', { path: p.dir })).made || []).length; }
        catch { /* 失敗した保存ディレクトリは省いて次へ進む */ }
    }
    if (made) {
        await reload({ quiet: true });
        say('繰り返しのノートを ' + made + ' 件作りました');
    }
    return made;
}

async function ringAllday() {
    const rang = { ...rangAllday };
    let day = '';
    for (const p of state.places) {
        let got;
        try { got = await window.amber.call('allday', { path: p.dir }); } catch { continue; }
        day = got.day;
        for (const n of got.notes || []) {
            if (rang[n.path] === got.day) continue;
            rang[n.path] = got.day;
            let shown = false;
            try { shown = await ringNow(n.title, '今日の予定（終日）'); } catch { /* 下の say で知らせる */ }
            if (!shown) say('今日の予定（終日）: ' + n.title);
        }
    }
    if (!day) return;
    alldayOn = day;
    // 今日の分だけ残す。記録が際限なく増えないようにするため。
    for (const k of Object.keys(rang)) if (rang[k] !== day) delete rang[k];
    rangAllday = rang;
    window.amber.remember({ rangAllday: rang });
}

/// 検索の一語がノートに一致するか。**項目の指定ごとに検索する場所が異なる。**
///
/// 指定は `tag:定型` `book:仕事` `title:週報`（`タグ:` `フォルダ:` `タイトル:` も同じ）と、
/// `-` による否定である。どれが項目の指定でどれが検索の文字かを決めるのは `note::terms` で、
/// ここでは決めない。デスクトップ版が独自に `:` を解釈すると、iPhone 版と異なる結果を
/// 返す検索が二つできるため。
///
/// **`body:` は無い。** 一覧が持っているのは本文の先頭 100 文字だけなので、
/// 受け付けると「本文を検索したのに見つからない」状態を作るため。本文の奥の文は `find` で検索する。
function hitTerm(n, t) {
    let hay;
    switch (t.field) {
        case 'title': hay = n.title || ''; break;
        case 'tag': hay = (n.tags || []).join(' '); break;
        case 'book': hay = n.book || ''; break;
        default: hay = n.search || ((n.title || '') + ' ' + (n.excerpt || ''));
    }
    return hay.toLowerCase().includes(t.word) !== t.not;
}

/// 一覧の並び順。**iPhone 版と同じ 3 種類**とする（`NotesStore.sorted`）。
///
/// 名前順は `localeCompare(..., {numeric: true})` で比べる。そのままの `<` は「あ」と「い」も
/// `note-2` と `note-10` も正しく並べられないため。iPhone 版は Foundation の
/// `localizedStandardCompare` で、**同じ規則をそれぞれの環境の機能で実装して
/// いる**。core に移さないのはそのためで、Rust にはロケールに対応した自然順の比較が
/// 標準に無く、移すと iPhone 版の並びのほうが悪くなる。
///
/// **昇順と降順は、同じボタンを押下し続けて切り替える**（依頼 643）。
/// amber にあるのはボタン 1 つで、列の見出しは無い。そのため 3 種類 × 2 方向 = 6 つを順番に切り替える。
/// 押下し続ければ必ず最初の並び順へ戻り、**それ以上進めない状態が無い**。
///
/// 矢印は「上に来るのはどちらか」を表す。`↓` は大きいほうが上（新しい順・
/// ん→あ）、`↑` は小さいほうが上（古い順・あ→ん）。
const ORDERS = [
    // 名前は iPhone 版と同じ三語とする。
    ['updated', false, '更新順 ↓', '新しい順'],
    ['updated', true, '更新順 ↑', '古い順'],
    ['created', false, '作成順 ↓', '新しい順'],
    ['created', true, '作成順 ↑', '古い順'],
    ['title', true, 'タイトル順 ↑', 'あ→ん'],
    ['title', false, 'タイトル順 ↓', 'ん→あ'],
];
let order = 'updated';
/// 昇順か。**初期設定は降順**（更新順と作成順は新しい順。タイトル順だけは昇順が初期設定）。
let asc = false;

/// いま何番目の並び順かを返す。保存してある値が古い形式（方向を持たない）でも読めるように、
/// 見つからなければその並び順の**最初の方向**とする。
function orderAt() {
    const i = ORDERS.findIndex(([k, a]) => k === order && a === asc);
    return i >= 0 ? i : Math.max(0, ORDERS.findIndex(([k]) => k === order));
}

/// 名前順に並べる比較の関数。**一度だけ作成して、使い回す。**
///
/// `localeCompare(b, 'ja', {…})` は呼ぶたびに比較の準備をやり直す。1002 件を
/// 並べると一万回準備することになり、それだけで 119ms かかる（`Intl.Collator` を
/// 使い回すと 7ms）。並べ替えは一覧を作るたびに実行され、
/// 一覧は保存のたびに作り直されるため。
const BY_NAME = new Intl.Collator('ja', { numeric: true });

function sortNotes(list) {
    const out = [...list];
    if (order === 'title') {
        out.sort((a, b) => BY_NAME.compare(a.title || '', b.title || ''));
    } else if (order === 'created') {
        out.sort((a, b) => (b.created || 0) - (a.created || 0));
    } else {
        out.sort((a, b) => (b.updated || 0) - (a.updated || 0));
    }
    // **逆順は、並べ終えてから反転する**（依頼 643）。比較の向きを
    // 二通り書くと、同じ値のときの並びが方向によって変わるため（`sort` は安定
    // なので、反転すれば同じ値の中の順序もそのまま逆になる）。
    //
    // タイトル順だけ初期設定が昇順なので、タイトル順で反転するのは `asc` が偽のときである。
    const flip = order === 'title' ? !asc : asc;
    return flip ? out.reverse() : out;
}

function drawOrder() {
    const [, , label, which] = ORDERS[orderAt()];
    const next = ORDERS[(orderAt() + 1) % ORDERS.length];
    el('order').textContent = label;
    // **次に何になるかを、ボタンのツールチップに書く。** 6 つを順番に切り替えると「あと何回押下すれば
    // 目的の並び順になるか」が分からないため。次の一つが表示されていれば、押下しながら探せる。
    el('order').title = `${label}（${which}）。押下すると「${next[2]}」になります`;
}

el('findbtn').innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round">'
    + '<circle cx="7.2" cy="7.2" r="4.6"/><path d="m10.6 10.6 3 3"/></svg>'
    + '<span>ノートを探す</span>';
el('findbtn').onclick = () => (el('findbox').hidden ? openFind() : closeFind());
el('findoff').onclick = () => { closeFind(); el('find').blur(); };
el('guestclose').onclick = closeGuest;
// 単発で開いたファイルの上のバー（`#guestbar`）にある三つの操作（依頼 658）。**ボタンは「保存」だけを大きく**し、取り込みは
// 小さい文字のリンクにする。何もしなければ、元のファイルがそのまま更新される。
el('guestsave').onclick = () => save();
el('guestadopt').onclick = () => guestAdopt();
for (const b of el('tablebar').querySelectorAll('button')) {
    // 押下した時点で caret を失わないように、`mousedown` の既定の動作を止める。
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => tableDo(b.dataset.do);
}

el('order').onclick = nextOrder;

/// 次の並び順へ切り替える。**3 種類 × 2 方向を順番に切り替える**（依頼 643）。
function nextOrder() {
    const [k, a] = ORDERS[(orderAt() + 1) % ORDERS.length];
    order = k;
    asc = a;
    window.amber.remember({ order, orderAsc: asc });
    drawOrder();
    drawList();
}

function drawList() {
    const rows = sortNotes(narrowed());
    const what = state.dest.what;
    const name = {
        all: 'すべてのノート',
        book: bookName(what),
        place: bookName(what),
        share: '共有：' + (what === rootOf(what) ? (manyPlaces() ? bookName(what) : 'すべて') : what.split('/').pop()),
        tag: '#' + what,
        star: what ? '★ ' + what.split('/').pop() : '★ ブックマーク',
    }[state.dest.kind] || 'すべてのノート';
    el('where').textContent = name;
    const all = state.notes.filter(inDest).length;
    el('count').textContent = rows.length + ' 件' + (rows.length !== all ? '（' + all + ' 件中）' : '');
    if (!rows.length) {
        el('rows').innerHTML = '<div id="empty">'
            // **絞り込んだ結果が空なのか、もともと空なのかを分けて表示する。**
            // 同じ「ありません」だと、絞り込みを解除すれば表示されることに利用者が気づけないため。
            + (filtering() ? '絞り込みに当たるノートがありません'
                : 'ここにはまだノートがありません')
            + '</div>';
        return;
    }
    // ブックマークは**上に別の見出しで**表示する（iPhone 版と同じ形）。並び順に混ぜて上へ
    // 寄せるのではなく、別の見出しの下に並べる。
    // 「上に固定する」機能を別に作らないのは、ブックマークがあるためである。
    // 「これは大事」と示す方法を二つ持たない。
    const stuck = state.dest.kind === 'star' ? [] : rows.filter(starred);
    const rest = state.dest.kind === 'star' ? rows : rows.filter((n) => !starred(n));
    let html = '';
    if (stuck.length) {
        html += '<div class="sect">ブックマーク</div>' + stuck.map(row).join('');
        if (rest.length) html += '<div class="sect">ノート</div>';
    }
    html += rest.map(row).join('');
    el('rows').innerHTML = html;
    for (const r of el('rows').querySelectorAll('.row')) {
        // **マウスのボタンを押した時点（`mousedown`）で開く。** `click` は、ボタンを押した位置と
        // 離した位置が同じノードのときに初めて発生する。入力していたノートから一覧を押下すると、フォーカスが外れた
        // ことで保存が実行されて一覧が作り直され、ボタンを離す頃には押下した行が
        // 別のノードになっている。その結果、**一度目は開かず、二度目で開く**ため。
        // 押した時点で選択するのは、デスクトップのアプリの一覧で一般的な動作でもある。
        r.onmousedown = (e) => {
            if (e.button !== 0) return;
            if (inNote(document.activeElement)) e.preventDefault();
            const at = r.dataset.path;
            // **`Ctrl`／`⌘` を押しながらの押下は、選択に追加または選択から除外する。** ノートは開かない。
            // 二十件目を選択するたびに二十件目が開くと、選択している意味が無いため。
            if (e.metaKey || e.ctrlKey) { pickToggle(at); return; }
            // `Shift` を押しながらの押下は、起点からここまでを選択する。**一覧に表示されている順**で
            // 数える（並び替えたら、表示されているとおりに選択される）。
            if (e.shiftKey && state.anchor) { pickTo(at); return; }
            // **`⌥` を押しながらの押下で、新しいタブで開く。** `⌘` は
            // 「まとめて選択」に使っているため使わない。同梱先（crmaine）が
            // 使うキー（`⌘W`・`⌘＋数字`・`⌃Tab`）は、amber では使わない。
            if (e.altKey) { if (state.picked.size) unpickAll(); openNote(at, { tab: true }); return; }
            // 通常の押下は、これまでどおり開く。**選択は解除する。**
            // 選択したままにすると、次に押下した「ゴミ箱へ」が選択中の二十件に適用されるため。
            if (state.picked.size) unpickAll();
            state.anchor = at;
            openNote(at);
        };
        // 右クリックでも、⋯ と同じメニューを表示する。**ノートを開いてから表示する。** 開いていない
        // ノートに「削除」を表示すると、どのノートが削除されるのか画面に表示されないため。
        r.oncontextmenu = async (e) => {
            e.preventDefault();
            const at = r.dataset.path;
            // **選択している行を右クリックしたら、選択したノートのメニューを表示する。** ノートは開かない。
            // 開くと選択が解除されて、表示したかったメニューが表示できなくなるため。
            if (state.picked.has(at)) { pickedMenu({ x: e.clientX, y: e.clientY }); return; }
            if (state.picked.size) unpickAll();
            // **「新しいタブで開く」は、ノートを開く前に表示する。** 開いてしまうと、
            // いまのタブが差し替わったあとで「新しいタブ」を押下することになるため。
            if (!state.open || state.open.path !== at) {
                popMenu([
                    { name: '開く', run: () => openNote(at) },
                    { name: '新しいタブで開く', key: '⌥ 押し', run: () => openNote(at, { tab: true }) },
                    { html: 'そのほか<span class="arw">' + CHEV_ICON(true) + '</span>',
                      sep: true, run: async () => {
                        await openNote(at);
                        openMenu({ right: e.clientX + 190, bottom: e.clientY });
                    } },
                ], { x: e.clientX, y: e.clientY });
                return;
            }
            openMenu({ right: e.clientX + 190, bottom: e.clientY });
        };
    }
    drawPicked();
}

/// 一覧の行の無い場所を右クリックしたときのメニュー。**行の上ではない**ので、ノートではなく
/// 「この一覧」に対する操作を表示する。
el('list').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.row')) return;          // 行の上は、行のメニューが処理する
    if (e.target.closest('input, textarea')) return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    popMenu([
        { name: '新しいノート', key: '⌘N', run: newNote },
        { name: 'ここに貼り付けて新しいノート', run: cmdPasteNote },
        { name: '並び順：' + ORDERS[orderAt()][2], sep: true, run: nextOrder },
        { name: 'すべて選ぶ', key: '⌘A', sep: true, run: pickAll },
        { name: '一覧を折りたたむ', key: '⌘⌥/', run: toggleList },
    ], at);
});

/// 左の列の行の無い場所を右クリックしたときのメニュー。行き先の上ではないので、「この列」に対する操作を表示する。
el('rail').addEventListener('contextmenu', (e) => {
    if (e.target.closest('.dest, .plus')) return;  // 行き先の上は `railMenu` が処理する
    e.preventDefault();
    popMenu([
        { name: '新しいフォルダ', run: () => cmdMkBook() },
        { name: '新しいブックマークグループ', run: () => newShelf('') },
        { name: '左の列を折りたたむ', key: '⌘/', sep: true, run: toggleRail },
    ], { x: e.clientX, y: e.clientY });
});

/// 上部のバーのタイトルを右クリックしたときのメニュー。**一覧の行を右クリックしたときと同じメニュー**を表示する（依頼 612）。
///
/// 同じノートを右クリックしているのに、クリックした場所によって表示されるメニューが変わらないようにするため。
/// メニューの項目はコマンドの表にあるので、ここは `openMenu` を呼ぶだけでよい。
el('title').addEventListener('contextmenu', (e) => {
    if (!state.open) return;
    e.preventDefault();
    openMenu({ x: e.clientX, y: e.clientY });
});

/// Web ページから、新しいノートを一つ作成する。
/// **一つの Web ページを、一つのノートにする**（依頼 421・乙）。
///
/// 甲（ブラウザで選択してコピーし、貼り付ける）が「必要な部分だけ」を取り込むのに対して、
/// この機能はページ全体を取り込む。あとで読むためにページ全体を保存しておきたい場合に使う。
///
/// **本文と思われる部分だけを取り込む。** ページにはメニューも広告もフッターもあるので、
/// `article` があればそれを、無ければ**最も文字の多い要素**を取り込む。
/// 完全ではないが、すべて貼り付けるよりは読みやすい（不要な行は削除すればよい）。
async function cmdClip() {
    // クリップボードに URL があれば、最初から入力欄に入れておく。URL は入力するものではなく、
    // たいていコピー済みであるため。
    let seed = '';
    try {
        const t = (await navigator.clipboard.readText()).trim();
        if (/^https?:\/\//i.test(t)) seed = t;
    } catch { /* 読めなくても、利用者が入力すればよい */ }
    const url = await askText('Web からインポート', seed, 'ページの URL を貼ってください');
    if (url === null || !url.trim()) return;
    // **`https://` を省略した URL も受け付ける。** 補う処理は core が行う（`weburl`）。
    // iPhone 版と予定表の URL（`icsurl`）と同じ決まりにするため、画面の側では判断しない。
    const page = (await ask('weburl', { url })).url;
    say('取得しています');
    const got = await window.amber.fetchPage(page);
    if (!got || got.error) { say('インポートできません: ' + (got?.error || '応答がありません')); return; }
    let md = '';
    let title = '';
    try {
        title = clipTitle(got.html);
        md = webToMd(bestPart(got.html), got.url);
    } catch (e) {
        say('読めません: ' + why(e));
        return;
    }
    if (!md.trim()) { say('本文が見つかりませんでした'); return; }
    // **出典は本文の最後に、文字として書く。** front matter に `source:` を追加する方法は
    // 採らない。amber の都合をノートに書かないため。この一行なら、
    // メモ帳で開いた人にもそのまま読める。
    const from = (() => {
        try { return new URL(got.url).host + new URL(got.url).pathname; } catch { return got.url; }
    })();
    // **端末のタイムゾーンでの今日の日付を使う。** `toISOString()` は協定世界時なので、日本の
    // 朝に取り込むと前日の日付が入り、front matter の `created`（core が
    // 端末の日付で入れる）と一日ずれるため。
    const day = new Date();
    const today = day.getFullYear() + '-'
        + String(day.getMonth() + 1).padStart(2, '0') + '-'
        + String(day.getDate()).padStart(2, '0');
    const body = md + '\n\n---\n\n出典: [' + from + '](' + got.url + ')（'
        + today + ' に取り込み）\n';
    try {
        const made = await newNote(title);
        if (!made || !editor) return;
        loading = true;
        // front matter の後ろに一行空ける。新しいノートはその形で作成されるので、
        // ここで詰めると、取り込んだだけのノートが**同期先で差分**になるため
        // （`readSourceEdit` と同じ理由）。
        editor.setValue(state.head ? '\n' + body : body);
        loading = false;
        state.dirty = true;
        await save();
        await drawRead();
    } catch (e) {
        say('作れません: ' + why(e));
    }
}

/// **テンプレートを置くフォルダの名前。**
///
/// 固定の名前とし、設定にしない。設定にすると「どこに置けばテンプレートになるか」
/// が人によって異なり、サンプルのノートにも書けないため（読んだ人の amber では異なる
/// 名前かもしれない）。**通常のフォルダ**なので、中のノートは一覧にも
/// 通常どおり表示され、開いて修正できる。テンプレートのための新しい仕組みは作らない。
const TEMPLATES = 'テンプレート';

/// テンプレートから新しいノートを作成する（依頼 417）。
///
/// **コピーする仕組みは「複製」と同じ**（core の `duplicate`）で、コピー先だけが
/// 異なる。別の処理にすると、`created` を今日にする処理を片方だけ修正したときに、
/// 二つの作成方法が食い違うため。
///
/// 作成したノートは**いま表示しているフォルダ**へ置く（「新しいノート」と同じ）。
/// どこに作成されたか分からない状態が、利用者にとって最も困るため。
/// 次の関数は、そのフォルダが「テンプレート」の中にあるかを返す（どの保存ディレクトリのものでも）。
const inTemplates = (dir) => relOf(dir) === TEMPLATES || relOf(dir).startsWith(TEMPLATES + '/');

async function cmdTemplate() {
    const rows = state.notes.filter((n) => inTemplates(n.book));
    if (!rows.length) {
        // **テンプレートが無い場合は、その場で作成できるようにする**（依頼 506）。
        // 画面下の通知に一言表示するだけでは、見逃すと「押下しても何も起きない」ように見えるため。
        const items = [{ name: 'サンプルのテンプレートを入れる', sub: '週報・議事録・買い物リスト の三枚を「' + TEMPLATES + '」フォルダに', value: 'seed' }];
        if (state.open && !state.guest) items.push({ name: '今開いているノートをテンプレートにする', sub: '「' + (state.open.title || 'このノート') + '」を「' + TEMPLATES + '」フォルダへコピーします', value: 'this' });
        const pick = await askPick('テンプレートがまだありません', items,
            '「' + TEMPLATES + '」フォルダの中のノートが、テンプレートになります', true);
        if (pick === null) return;
        try {
            if (pick === 'seed') {
                const r = await window.amber.templates(state.root);
                say(r.put ? r.put + ' 件入れました' : 'もう入っています');
            } else {
                await cmdToTemplate();
            }
            await reload({ quiet: true });
        } catch (e) { say('入れられません: ' + why(e)); return; }
        return cmdTemplate();
    }
    const path = await askPick('どの型から',
        sortNotes(rows).map((n) => ({
            name: n.title || '（タイトルなし）',
            sub: (manyPlaces() ? n.place + (relOf(n.book) === TEMPLATES ? '' : ' › ') : '')
                + (relOf(n.book) === TEMPLATES ? '' : relOf(n.book).slice(TEMPLATES.length + 1)),
            value: n.path,
        })), '選ぶと、その中身で新しいノートを作ります');
    if (path === null) return;
    // **テンプレートのフォルダを表示しているときは、保存ディレクトリの直下に作成する。** そこに作成すると
    // テンプレートが増えていくだけで、書いたノートが通常のフォルダに表示されないため。
    const here = inTemplates(hereDir()) ? rootOf(hereDir()) : hereDir();
    try {
        const r = await ask('copy', { path, dir: here });
        await reload({ quiet: true });
        await openNote(r.path);
        if (editor) editor.focus();
    } catch (e) {
        say('作れません: ' + why(e));
    }
}

/// **このノートをテンプレートにする**（依頼 506）。「テンプレート」フォルダへコピーする。
/// 元のノートはそのまま残す（コピーしたものがテンプレートになる）。
async function cmdToTemplate() {
    if (!state.open || state.guest) return;
    if (state.dirty) await save();
    try {
        // コピー先は、**そのノートの保存ディレクトリ**の「テンプレート」フォルダとする。
        const r = await ask('copy', { path: state.open.path, dir: rootOf(state.open.path) + '/' + TEMPLATES });
        await reload({ quiet: true });
        say('「' + (state.open.title || 'このノート') + '」を「' + TEMPLATES + '」にコピーしました。次から「テンプレートから新しいノート」に表示されます');
        return r.path;
    } catch (e) {
        say('コピーできません: ' + why(e));
        return null;
    }
}

/// 同じ内容のノートをもう一つ作成する（依頼 412）。
///
/// **先に保存する。** 入力した文字がまだファイルに無いうちにコピーすると、コピーは
/// 画面に表示されている内容と異なるものになるため。「複製したのに古い」状態は、
/// 原因が画面のどこにも表示されない。
///
/// コピーしたほうを開く。押下した人がこれから編集するのはコピーしたほうで、元の
/// ノートが表示されたままだと「複製できたのか」が分からないため（一覧の同じタイトルが二つに
/// 増えただけに見える）。
async function cmdDup() {
    if (!state.open) return;
    try {
        await save();
        const r = await ask('copy', { path: state.open.path });
        await reload({ quiet: true });
        await openNote(r.path);
        say('複製しました');
    } catch (e) {
        say('複製できません: ' + why(e));
    }
}

async function cmdPasteNote() {
    let text = '';
    try {
        text = await navigator.clipboard.readText();
    } catch (e) {
        say('貼り付けられません: ' + why(e));
        return;
    }
    if (!text.trim()) { say('貼り付けるものがありません'); return; }
    const made = await newNote();
    if (!made || !editor || !state.open || state.open.path !== made) return;
    loading = true;
    editor.setValue(text);
    loading = false;
    state.dirty = true;
    await save();
}

// まとめて選択

/// いま一覧に表示されている順にノートを返す。**選択の範囲は、表示されているとおりにする。**
/// `drawList` と同じ並べ方を使う（ブックマークを上の別の見出しに表示するところまで同じ）。
function shownNotes() {
    const rows = sortNotes(narrowed());
    if (state.dest.kind === 'star') return rows;
    return [...rows.filter(starred), ...rows.filter((n) => !starred(n))];
}

function pickToggle(at) {
    if (state.picked.has(at)) state.picked.delete(at);
    else { state.picked.add(at); state.anchor = at; }
    drawList();
}

/// 起点からここまでを、まとめて選択する。**選択に追加するだけで、解除はしない。** 続けて
/// 二回 Shift を押しながら押下した人が、一回目に選択した分を失わないようにするため。
function pickTo(at) {
    const rows = shownNotes().map((n) => n.path);
    const a = rows.indexOf(state.anchor);
    const b = rows.indexOf(at);
    if (a < 0 || b < 0) { pickToggle(at); return; }
    for (const p of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) state.picked.add(p);
    drawList();
}

function pickAll() {
    // **絞り込んでいる場合は、絞り込んだ分だけを選択する。** 表示されていないノートまで
    // 選択すると、次に押下した「ゴミ箱へ」が表示されていないノートにも適用されるため。
    for (const n of shownNotes()) state.picked.add(n.path);
    drawList();
}

function unpickAll() {
    if (!state.picked.size) return;
    state.picked.clear();
    state.anchor = null;
    drawList();
}

/// 選択している間だけ、一覧の上に選択中の件数と操作のボタンを並べたバー（`#picked`）を表示する。
function drawPicked() {
    const bar = el('picked');
    const n = state.picked.size;
    bar.hidden = !n;
    if (!n) return;
    bar.innerHTML = '<span class="n">' + n + ' 件を選んでいます</span><span class="sp"></span>'
        + '<button id="pickdo">まとめて ▾</button><button id="pickoff">やめる</button>';
    el('pickdo').onclick = (e) =>
        pickedMenu(e.currentTarget.getBoundingClientRect());
    el('pickoff').onclick = unpickAll;
}

/// 選択したノートの行を返す（一覧に無いものは除く。amber の外で削除されていることがあるため）。
function pickedNotes() {
    return state.notes.filter((n) => state.picked.has(n.path));
}

/// 選択したノートに対する操作のメニュー。**「まとめて ▾」と、選択した行の右クリックで同じメニューを表示する。**
function pickedMenu(at) {
    const n = state.picked.size;
    popMenu([
        { name: n + ' 件にタグを付ける', run: () => manyTagOn() },
        { name: n + ' 件からタグを外す', run: () => manyTagOff() },
        { name: n + ' 件をフォルダへ移動', run: () => manyMove() },
        { name: n + ' 件をブックマークに登録する', run: () => manyStar(true) },
        { name: n + ' 件のブックマークを外す', run: () => manyStar(false) },
        { name: '選ぶのをやめる', key: 'Esc', sep: true, run: unpickAll },
        { name: n + ' 件を' + BIN + 'へ入れる', sep: true, run: () => manyDelete() },
    ], at);
}

/// 選択したノートを一件ずつ書き換える。**一件が失敗しても、残りの処理は続ける。**
/// 二十件のうち三件目で止まると、どこまで処理が済んだのかが分からないため。
///
/// `change(note, text)` が新しい本文を返す。**同じ本文を返した場合は書き込まない。**
/// 同期しているフォルダで、内容の変わらないファイルの更新時刻だけが変わると、
/// 同期先からは「相手が書き換えた」ように見えるため。
async function eachPicked(change) {
    const done = [];
    const skipped = [];
    const failed = [];
    for (const note of pickedNotes()) {
        try {
            const got = await ask('read', { path: note.path });
            const was = typeof got.text === 'string' ? got.text : null;
            if (was === null) { failed.push(note); continue; }
            const now = await change(note, was);
            if (now === null || now === was) { skipped.push(note); continue; }
            await ask('write', { path: note.path, text: now, force: true });
            done.push(note);
        } catch {
            failed.push(note);
        }
    }
    await reload({ quiet: true });
    // 開いていたノートも書き換わっている可能性があるため、読み直す。
    if (state.open && state.picked.has(state.open.path)) await openNote(state.open.path, { quiet: true });
    return { done, skipped, failed };
}

/// 結果を件数で表示する。**「済みました」だけにしない。** 何件に適用され、何件は
/// もともとその状態だったのかは、押下した人が知りたい情報そのものであるため。
function sayMany(verb, r, why2) {
    let m = r.done.length + ' 件' + verb;
    if (r.skipped.length) m += '（' + r.skipped.length + ' 件は' + why2 + '）';
    if (r.failed.length) m += '／' + r.failed.length + ' 件は書けませんでした';
    say(m);
}

async function manyTagOn() {
    const notes = pickedNotes();
    const all = tagsOf(state.notes).map(([t, c]) => ({ name: t, sub: c + ' 件', value: t }));
    const pick = await askPick(notes.length + ' 件に付けるタグ',
        [...all, { name: '＋ 新しいタグを作る', value: ' new' }]);
    if (pick === null) return;
    let tag = pick;
    if (pick === ' new') {
        const v = await askText('新しいタグの名前', '', '空白は使えません（`買い物` のように）');
        if (!v || !v.trim()) return;
        tag = v.trim().replace(/^#/, '').replace(/\s+/g, '');
        if (!tag) return;
    }
    const r = await eachPicked(async (note, text) => {
        const now = note.tags || [];
        // **既にタグが付いているノートは変更しない。** 書き換えないので、更新時刻も変わらない。
        if (now.includes(tag)) return null;
        const got = await ask('settags', { text, tags: [...now, tag] });
        return typeof got.text === 'string' ? got.text : null;
    });
    sayMany('に #' + tag + ' を付けました', r, 'もとから付いています');
}

async function manyTagOff() {
    const notes = pickedNotes();
    // **選択したノートに実際に付いているタグだけを、件数付きで表示する。**
    //
    // タグを入力させると、選択した二十件のうち十二件にしか無いタグを外したとき
    // 「残りの八件で何が起きたのか」が分からないため。一覧から選択させれば、
    // 付いていないタグは選択できない。
    const here = tagsOf(notes);
    if (!here.length) { say('選んだノートにタグは付いていません'); return; }
    const tag = await askPick(notes.length + ' 件から外すタグ',
        here.map(([t, c]) => ({ name: t, sub: notes.length + ' 件中 ' + c + ' 件', value: t })));
    if (tag === null) return;
    const r = await eachPicked(async (note, text) => {
        const now = note.tags || [];
        if (!now.includes(tag)) return null;
        const got = await ask('settags', { text, tags: now.filter((t) => t !== tag) });
        return typeof got.text === 'string' ? got.text : null;
    });
    sayMany('から #' + tag + ' を外しました', r, 'もとから付いていません');
}

async function manyStar(on) {
    const r = await eachPicked(async (note, text) => {
        if (starred(note) === on) return null;
        const got = await ask('star', { text, shelf: on ? '' : null });
        return typeof got.text === 'string' ? got.text : null;
    });
    sayMany(on ? 'をブックマークに入れました' : 'のブックマークを外しました',
        r, on ? 'もとから入っています' : 'もとから入っていません');
}

async function manyMove() {
    const notes = pickedNotes();
    const here = [...bookChoices(), { name: '＋ 新しいフォルダを作る', value: ' new' }];
    let to = await askPick(notes.length + ' 件をどのフォルダへ', here);
    if (to === null) return;
    if (to === ' new') {
        const made = await cmdMkBook();
        if (!made) return;
        to = made;
    }
    const dir = to;
    if (state.dirty) await save();
    let moved = 0;
    let failed = 0;
    const now = new Set();
    for (const note of notes) {
        // 既に移動先にあるノートは移動しない。
        if (note.book === dir) { now.add(note.path); continue; }
        try {
            const r = await moveOp(note.path, dir);
            moved++;
            if (r && r.path) now.add(r.path);
        } catch { failed++; now.add(note.path); }
    }
    // **選択はパスで記録している。** 移動するとパスが変わるので、新しいパスに付け替える。
    // 付け替えないと、移動した直後に選択が空になるため。
    state.picked = now;
    await reload({ quiet: true });
    if (state.open) await openNote(state.open.path, { quiet: true });
    drawList();
    say(moved + ' 件を' + dirWords(dir) + '移しました'
        + (failed ? '／' + failed + ' 件は移せませんでした' : ''));
}

/// まとめてゴミ箱へ入れる。**確認は一度だけとする。**
///
/// 一件ずつの `cmdDelete` を二十回実行すると、確認が二十回表示されるため。ゴミ箱の
/// 無い保存場所（会社の OneDrive）では、ゴミ箱へ入れられなかったあとにもう一度確認するので、四十回に
/// なる。件数を表示して一度だけ確認し、そのあとは確認せずに進める。
async function manyDelete() {
    const notes = pickedNotes();
    if (!notes.length) return;
    const knew = noBin();
    const head = notes.length + ' 件を';
    if (!await askYes(knew
        ? head + '消しますか（ここには' + BIN + 'が無いので、戻せません）'
        : head + BIN + 'へ入れますか')) return;
    let binned = 0;
    let erased = 0;
    let failed = 0;
    let asked = knew;
    for (const note of notes) {
        const got = await toBin(note.path);
        if (got === true) { binned++; if (noBin()) markNoBin(false); continue; }
        // ゴミ箱へ入れられなかった。**ゴミ箱が無いことがここで初めて分かったときだけ、もう一度確認する。**
        markNoBin(true);
        if (!asked) {
            asked = true;
            const go = await askYes(BIN + 'へ入れられませんでした'
                + (got && got.why ? '（' + got.why + '）' : '')
                + '。残りをこのまま消しますか。もう戻せません');
            if (!go) break;
        }
        try { await ask('delete', { path: note.path }); erased++; } catch { failed++; }
    }
    // 削除したノートを開いたままにしない。
    if (state.open && state.picked.has(state.open.path)) { state.open = null; state.dirty = false; applyView(); }
    unpickAll();
    await reload({ quiet: true });
    say((binned ? binned + ' 件を' + BIN + 'へ入れました' : '')
        + (binned && erased ? '／' : '') + (erased ? erased + ' 件を消しました' : '')
        + (failed ? '／' + failed + ' 件は消せませんでした' : '')
        || '何も消しませんでした');
}

function row(n) {
    const open = state.open && state.open.path === n.path;
    // **競合で作られたコピーは、一覧から除かずにラベルを付ける。** 一覧から除くと、内容を取り出す方法が
    // 無くなるため。一覧に並べたうえで、競合のコピーであることを表示する。
    const clash = n.clash
        ? '<span class="clashmark" title="クラウドが作ったコピーです">競合</span>'
        : '';
    // **共有中のノートは、書く前に分かるようにする。** グループが読むノートに、
    // 利用者が知らずに書かないようにするため。マークはタイトルの隣に表示する（開いてからでは遅いため）。
    const shared = n.shared && state.dest.kind !== 'share'
        ? '<span class="sharemark" title="グループと分けているフォルダの中です">共有</span>'
        : '';
    const tags = (n.tags || []).slice(0, 3)
        .map((t) => '<span class="tag">' + escapeHtml(t) + '</span>').join('');
    // チェックボックスのあるノートは、いくつ完了したかを表示する。**数えるだけで、
    // 新しい項目は作らない。** 進み具合は既にノートの中に書いてあるため。
    const done = (n.excerpt || '').match(/\[x\]/gi)?.length || 0;
    const todo = (n.excerpt || '').match(/\[ \]/g)?.length || 0;
    const bar = done + todo ? '<span class="done">' + done + '/' + (done + todo) + '</span>' : '';
    return '<div class="row' + (open ? ' on' : '') + (state.picked.has(n.path) ? ' pick' : '')
        + '" data-path="' + escapeAttr(n.path) + '">'
        + '<div class="t">' + (starred(n) ? '<span class="star">★</span> ' : '')
        + escapeHtml(n.title || '（タイトルなし）') + shared + clash + '</div>'
        + '<div class="x">' + escapeHtml(n.excerpt || '') + '</div>'
        + '<div class="m"><span class="d">' + when(n.updated) + '</span>' + bar
        + '<span class="tags">' + tags + '</span></div></div>';
}

/// 更新日時を読みやすい表記にする。**今日と昨日は日付にしない。** 利用者が見て分かるのは
/// 「さっき書いた」であって「09-05」ではないため。
function when(secs) {
    if (!secs) return '';
    const d = new Date(secs * 1000);
    const now = new Date();
    const same = (a, b) => a.toDateString() === b.toDateString();
    if (same(d, now)) return d.toTimeString().slice(0, 5);
    if (same(d, new Date(now.getTime() - 86400000))) return '昨日';
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '/' + d.getDate();
    return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate();
}

// 中身（右）

let editor = null;
let saveTimer = null;
/// 読み込み中は、変更を変更として扱わない。
let loading = false;

/// いま IME の変換の途中か。**確定するまで、画面を変更しない。**
///
/// `input` は変換の一字ごとに発生するので、`readChanged` の 700ms の待ち時間が**変換の
/// 途中で終わることがある**。そこで書き戻すと、未確定の文字が保存されるため。同期先に
/// 「あいう」が送られ、次に「愛」が送られる。履歴に確定前の内容が残り、マージする側
/// には「相手が二度書いた」ように見える。
///
/// 表示画面の作り直しも同じである。`syncRead` は表示画面の要素そのものに `contentEditable` を設定し直す
/// （`armPaper`）。変換中にその要素の属性を変更すると、変換が中断されるおそれがある。
let composing = false;
/// 変換中に要求された表示画面の作り直しを、確定するまで保留する。
let drawAfter = false;

function makeEditor() {
    return new Promise((resolve) => {
        // **絶対パスで渡す。**
        //
        // 相対パスのままだと、Monaco が worker のために組み立てるパスが
        // `file:///vendor/monaco/…`（ファイルシステムのルートから）になり、
        // 読み込みに失敗するため。失敗してもメインスレッドで代わりに動くので
        // 画面では気づけないが、長いノートでデスクトップ版が固まる。この失敗は `console-message` を
        // 端末へ出力しないと確認できない。
        const here = new URL('vendor/', location.href).href;
        require.config({
            paths: {
                vs: here + 'monaco/vs',
                'monaco-vim': here + 'monaco-vim/monaco-vim.umd',
            },
        });
        window.MonacoEnvironment = {
            getWorkerUrl: () => here + 'monaco/vs/base/worker/workerMain.js',
        };
        require(['vs/editor/editor.main'], () => {
            const dark = isDark();
            editor = monaco.editor.create(el('ed'), {
                value: '',
                language: 'markdown',
                theme: dark ? 'vs-dark' : 'vs',
                automaticLayout: true,
                wordWrap: 'on',
                lineNumbers: lineNo ? 'on' : 'off',
                minimap: { enabled: false },
                renderLineHighlight: 'none',
                scrollBeyondLastLine: false,
                fontSize: 15,
                lineHeight: 1.85,
                padding: { top: 18, bottom: 48 },
                folding: false,
                occurrencesHighlight: 'off',
                fontFamily: '"Hiragino Sans", "Yu Gothic UI", ui-monospace, monospace',
            });
            // **Monaco の中でも同じショートカットを登録する。** エディタが先に受け取って
            // `document` まで渡らないキーの組み合わせがあり、登録しないと
            // エディタの中でだけショートカットが動作しないため。
            const KM = monaco.KeyMod;
            const KC = monaco.KeyCode;
            editor.addCommand(KM.CtrlCmd | KC.KeyE, () => toggleRead());
            editor.addCommand(KM.CtrlCmd | KC.KeyP, () => toggleSplit());
            editor.addCommand(KC.F12, () => setZen(!zen));

            // **変換の途中かどうかを、エディタからも受け取る。** 表示画面では
            // `compositionstart` を受け取れるが、Monaco は内部で
            // 変換を扱うので、Monaco のイベントを使わないと分からないため。
            // **コード画面に貼るときも、HTML は Markdown に**（依頼 421）。
            //
            // 画面によって貼り付けの結果が異なる状態を作らない。ブラウザで
            // コピーした人は、どちらの画面に貼り付けても同じ内容が入ると考えるため。
            // Monaco の `onDidPaste` は貼り付けたあとに発生するので間に合わない。
            // そのため、ブラウザの `paste` を先に受け取って、amber が入力する。
            el('ed').addEventListener('paste', (e) => {
                if (!e.clipboardData) return;
                const md = clipText(e.clipboardData);
                if (md === e.clipboardData.getData('text/plain')) return;   // 変換するものが無い
                e.preventDefault();
                e.stopPropagation();
                put(md);
            }, true);
            editor.onDidCompositionStart?.(() => { composing = true; });
            editor.onDidCompositionEnd?.(() => { composing = false; });

            editor.onDidChangeModelContent(() => {
                // **読み込みの `setValue` も変更として通知される。** 除外しないと、
                // 開いただけで自動保存が実行され、編集していないノートの更新時刻が
                // 変わるため。同期しているフォルダでは、何もしていないのに
                // 相手側に「相手が編集した」と見える。
                if (loading || !state.open) return;
                // 入力したので、表示画面は最新の内容ではない（作り直すまで）。
                readStale();
                state.dirty = true;
                el('state').textContent = '書きかけ';
                drawSaveNow();
                drawStrip();
                clearTimeout(saveTimer);
                // **待ち時間が変換中に終わった場合は、さらに待つ。** Monaco も変換の一字ごとに
                // この処理を呼ぶので、待ち時間が変換の途中で終わることがある。そこで
                // 保存すると、未確定の文字がファイルに保存されるため（表示画面と同じ理由）。
                saveTimer = setTimeout(function again() {
                    if (composing) { saveTimer = setTimeout(again, 900); return; }
                    // 自動保存を無効にしているときは、「保存」を押下するまで書き込まない（依頼 512）。
                    if (autoSave) save();
                }, 900);
                readSoon();
                drawCount();
                zonesSoon();
                if (tocOn) clearTimeout(tocTimer), tocTimer = setTimeout(drawToc, 400);
            });
            // 設定で vim モードが有効なら、vim モードで始める。**エディタを作成した直後に設定する。** 後から
            // 設定すると、最初のノートだけ vim モードにならないため。
            if (fontStep) setFont(fontStep, true);
            if (vimOn) setVim(true);
            resolve();
        });
    });
}

// タブ

/// 開いているノートのタブの一覧。**iPhone 版と同じ形**（`Desk.Tab`）で、一つのノートの
/// 状態をまとめて保存しておく入れ物である。
///
/// **エディタは一つのままにする。** iPhone 版は画面をタブごとに持てるが、Monaco を
/// ノートの数だけ作成すると負荷が大きいため。タブを切り替えるときに本文と caret とスクロール位置を
/// 保存・復元すれば、同じ動作になる。
///
/// **単発で開いたファイル（`state.guest`）はタブに入れない。** そのファイルは amber のフォルダの
/// 外にあり、閉じれば元のタブへ戻るものである。タブに並べると、閉じたあとに
/// フォルダの外のノートがタブに残るため。
let tabs = [];
let showing = null;

/// タブ一つ分の状態を保存する。**ここに挙げたものは、タブごとに別々に持つ。**
/// 画面（表示／コード）はウィンドウ全体の設定なので、含めない。タブごとに
/// 変わると、切り替えるたびに画面の種類が変わるため。
function stashTab() {
    const t = tabs.find((x) => x.path === showing);
    if (!t || !state.open) return;
    t.keep = {
        open: state.open,
        stamp: state.stamp,
        head: state.head,
        base: state.base,
        was: state.was,
        dirty: state.dirty,
        backs: backs.slice(),
        forwards: forwards.slice(),
        lastSaved,
        incoming,
        body: editor ? editor.getValue() : '',
        at: editor ? editor.getPosition() : null,
        top: editor ? editor.getScrollTop() : 0,
    };
}

/// 保存しておいたタブの状態を復元する。**ファイルから読み直さない。** タブに戻ったときに
/// ファイルから読み直すと、入力途中の文字が消えるため（タブがある意味が無くなる）。
function restoreTab(t) {
    const k = t.keep;
    if (!k) return false;
    // **保存しておいたノートの情報は、保存した時点のものである。** そのあいだに場所が変わって
    // いることがある（共有に入れる・外す・フォルダへ移す）ので、いまの一覧に
    // 同じパスのノートがあれば、そちらを使う。パスは `afterRename` が
    // 付け替えるが、`rel` や `book` はここでしか更新されないため。
    // 一覧に無いノート（amber の外から開いたファイル）は、保存しておいた情報をそのまま使う。
    state.open = state.notes.find((n) => n.path === k.open.path) || k.open;
    state.stamp = k.stamp;
    state.head = k.head;
    state.base = k.base;
    state.was = k.was;
    state.dirty = k.dirty;
    backs = k.backs.slice();
    forwards = k.forwards.slice();
    lastSaved = k.lastSaved;
    incoming = k.incoming;
    if (editor) {
        loading = true;
        editor.setValue(k.body);
        loading = false;
        if (k.at) editor.setPosition(k.at);
        editor.setScrollTop(k.top || 0);
    }
    return true;
}

/// タブのバー（`#strip`）を描く。**タブが一つのときは表示しない。** 通常の画面を、タブのために
/// 一段分狭くしないため（iPhone 版も同じ）。
/// 次の変数は、最後に描いたタブのバーの状態である。**同じなら描き直さない。** 入力するたびにバーを作り
/// 直すと、スクロール位置が毎回先頭へ戻るため。
let stripWas = null;

function drawStrip() {
    const box = el('strip');
    const wrap = el('stripwrap');
    const was = wrap.hidden;
    wrap.hidden = state.guest || tabs.length < 2;
    // タブのバーの表示と非表示が切り替わると、下の画面の高さが変わる。Monaco はそれを検知
    // しないので、大きさを測り直させる（列を畳むキーと同じ扱い）。
    if (was !== wrap.hidden && editor) setTimeout(() => editor.layout(), 0);
    if (wrap.hidden) { box.innerHTML = ''; stripWas = null; return; }
    // **いま表示しているタブは、保存しておいた状態を使わない。** `keep` に書き込まれる
    // のはタブから離れるときなので、表示している間は古い。そのため、未保存を示す点が
    // 表示されず、タイトルを修正してもタブの名前が変わらない。現在の状態のほうを使う。
    const shape = tabs.map((t) => {
        const here = t.path === showing;
        return { path: t.path, here, name: tabName(t),
                 dirty: here ? state.dirty : !!(t.keep && t.keep.dirty) };
    });
    el('stripall').textContent = tabs.length + ' 件 ▾';
    const key = JSON.stringify(shape);
    if (key === stripWas) return;
    stripWas = key;
    box.innerHTML = shape.map((t, n) =>
        '<div class="tab' + (t.here ? ' on' : '') + '" data-n="' + n + '"'
        + ' title="' + escapeAttr(t.path) + '">'
        + (t.dirty ? '<span class="d"></span>' : '')
        + '<span class="t">' + escapeHtml(t.name) + '</span>'
        + '<button class="x" title="このノートを閉じる">' + X_ICON + '</button></div>').join('');
    for (const d of box.querySelectorAll('.tab')) {
        const t = tabs[Number(d.dataset.n)];
        d.onmousedown = (e) => {
            // 中ボタンの押下で閉じる（デスクトップのアプリで一般的な動作）。
            if (e.button === 1) { e.preventDefault(); closeTab(t.path); return; }
            if (e.button !== 0) return;
            if (e.target.closest('.x')) return;      // ✕ は下の `onclick` が処理する
            if (inNote(document.activeElement)) e.preventDefault();
        };
        // **タブを開くのはボタンを離したとき**とする（依頼 625）。押した時点で開くと、タブのバーをドラッグして
        // スクロールしようとしただけでそのタブが開くため。ドラッグしたあとの click は `stripEnds` の処理が取り消す。
        d.onclick = (e) => {
            if (e.target.closest('.x')) return;
            openNote(t.path, { keep: true });
        };
        d.querySelector('.x').onclick = (e) => { e.stopPropagation(); closeTab(t.path); };
        d.oncontextmenu = (e) => {
            e.preventDefault();
            const at = tabs.indexOf(t);
            popMenu([
                // 項目の名前は利用者が決めたものである。
                { name: 'このノートを閉じる', run: () => closeTab(t.path) },
                { name: 'このノートより右のものを閉じる', dim: at >= tabs.length - 1,
                  run: () => { for (const o of tabs.slice(at + 1)) closeTab(o.path); } },
                { name: 'このノート以外をすべて閉じる', dim: tabs.length < 2,
                  run: () => { for (const o of tabs.slice()) if (o.path !== t.path) closeTab(o.path); } },
                { name: '一覧でこのノートを選ぶ', sep: true, run: () => openNote(t.path, { keep: true }) },
                { name: MAC ? 'Finder で表示' : 'エクスプローラーで表示',
                  run: () => revealAt(t.path) },
            ], { x: e.clientX, y: e.clientY });
        };
    }
    const on = box.querySelector('.tab.on');
    if (on) on.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    stripEnds();
}

/// タブの表示名を返す。**タブと一覧で同じ名前にする。** タブで「議事録」と表示されているものが、
/// 一覧で別の名前になっていると、どれがどれか分からないため。
function tabName(t) {
    const here = t.path === showing;
    const row = state.notes.find((x) => x.path === t.path);
    const name = (here && state.open && state.open.title)
        || (t.keep && t.keep.open && t.keep.open.title)
        || (row && row.title) || baseOf(t.path);
    return name || '（タイトルなし）';
}

/// 開いているノートの一覧を表示する（依頼 627）。選択するとそのタブへ移る。**入力すれば絞り込める**
/// （5 件を超えるとダイアログが入力欄を表示する）。何十枚の中から探すには、名前を入力するほうが早いため。
async function cmdTabList() {
    if (tabs.length < 2) { say('開いているノートは 1 件だけです'); return; }
    const items = tabs.map((t) => ({
        name: (t.path === showing ? '● ' : '　') + tabName(t),
        sub: t.path === showing ? 'いま開いているノート' : shortPath(t.path),
        value: t.path,
    }));
    const go = await askPick('開いているノート（' + tabs.length + ' 件）', items,
        '選ぶと、そのノートを開きます');
    if (go) await openNote(go, { keep: true });
}

/// タブのバーの両端の ‹ › を、タブがバーの幅に収まらないときだけ表示する。スクロールできない方向のボタンは薄くする。
function stripEnds() {
    const box = el('strip');
    const over = box.scrollWidth > box.clientWidth + 1;
    el('stripleft').hidden = !over;
    el('stripright').hidden = !over;
    el('stripleft').disabled = box.scrollLeft <= 0;
    el('stripright').disabled = box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
}

{
    const box = el('strip');
    // **ホイールで横にスクロールする。** 通常のマウスのホイールは縦にしか回らないため。トラックパッドの
    // 横方向の操作（`deltaX`）はそのまま横にスクロールするので、縦方向の回転だけを横方向のスクロールに変換する。
    box.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        if (box.scrollWidth <= box.clientWidth) return;
        e.preventDefault();
        box.scrollLeft += e.deltaY;
    }, { passive: false });
    box.addEventListener('scroll', stripEnds);
    window.addEventListener('resize', stripEnds);
    // 両端の ‹ › は、**表示されている幅の八割ずつ**スクロールする。1 枚ずつだと 50 枚の端まで遠いため。
    const page = (dir) => box.scrollBy({ left: dir * box.clientWidth * 0.8, behavior: 'smooth' });
    el('stripleft').onclick = () => page(-1);
    el('stripall').onclick = () => cmdTabList();
    el('stripright').onclick = () => page(1);
    // **ドラッグでスクロールする**（スマートフォンのフリックと同じ操作）。押下しただけならタブを開く。
    // 5px 動いてからドラッグとして扱う。ドラッグしたあとのボタンの離しではタブを開かない。
    let drag = null;
    box.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.x')) return;
        drag = { x: e.clientX, left: box.scrollLeft, moved: false };
    }, true);
    window.addEventListener('mousemove', (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x;
        if (!drag.moved && Math.abs(dx) < 5) return;
        drag.moved = true;
        box.classList.add('grab');
        box.scrollLeft = drag.left - dx;
    });
    window.addEventListener('mouseup', () => {
        if (!drag) return;
        if (drag.moved) {
            box.classList.remove('grab');
            // ドラッグの終わりに発生する click を、タブに渡さない。
            const eat = (e) => { e.stopPropagation(); e.preventDefault(); };
            box.addEventListener('click', eat, { capture: true, once: true });
            setTimeout(() => box.removeEventListener('click', eat, { capture: true }), 0);
        }
        drag = null;
    });
}

/// **タブの数の上限**（依頼 556・799）。上限の値と、閉じるタブの決め方は core の `tabtrim` が持つ。
/// iPhone 版も同じ `tabtrim` を呼ぶため、上限の値をこのファイルに書かない。
///
/// **この値はタブの数の上限であり、タブを整理する機能ではない。** 通常の整理は「このノート以外を
/// すべて閉じる」で行う。上限が働くのは、整理を忘れて何百件も見て回った場合だけである。

/// 最後に表示した順を記録するための番号。**タブの並び順は「古さ」ではない。**
/// 新しいタブはいまのタブのすぐ右に入るので、左にあるものが古いとは限らないため。
let tabTick = 0;
function markSeen() {
    const t = tabs.find((x) => x.path === showing);
    if (t) t.seen = ++tabTick;
}

/// 上限を超えた分だけ、**古いものから**閉じる。どのタブを閉じるかは core の `tabtrim` が決める。
///
/// いま表示しているタブと、未保存の内容があるタブは閉じない。入力途中のタブを
/// 利用者に知らせずに閉じるよりは、上限を超えたままのほうがよいため。
async function trimTabs() {
    markSeen();
    const r = await ask('tabtrim', {
        showing,
        tabs: tabs.map((t) => ({ path: t.path, seen: t.seen || 0, dirty: !!(t.keep && t.keep.dirty) })),
    });
    let gone = 0;
    for (const path of r.close || []) {
        await closeTab(path);
        gone += 1;
    }
    // **閉じたことを必ず表示する。** 押下していないのにタブが減ると、利用者には
    // 「勝手に閉じた」としか見えないため。
    if (gone) say('タブが ' + r.max + ' 枚を超えたので、古いものを ' + gone + ' 枚閉じました');
}

/// タブを閉じる。**未保存の内容を破棄しない。**
///
/// このデスクトップ版は入力すると自動で保存されるので、閉じる前に一度保存してから閉じる。
/// 確認は表示しない（確認を表示するのは、このデスクトップ版の作りに合っていないため）。
async function closeTab(path) {
    const at = tabs.findIndex((t) => t.path === path);
    if (at < 0) return;
    if (path === showing && !(await mayLeaveRead())) return;
    if (path === showing) {
        clearTimeout(readTimer);
        await syncRead(true);
        if (state.dirty) await leaveSave();
        stashTab();
    } else {
        const t = tabs[at];
        // 表示していないタブの未保存の内容も、保存してから閉じる。
        if (t.keep && t.keep.dirty) await saveTab(t);
    }
    tabs.splice(at, 1);
    rememberTabs();
    if (path !== showing) { drawStrip(); return; }
    if (!tabs.length) {
        showing = null;
        state.open = null;
        state.dirty = false;
        applyView();
        drawStrip();
        drawList();
        return;
    }
    // **左隣のタブへ移る。** 利用者はそのタブから来たため。端まで移ると、利用者が元の場所を見失う。
    const next = tabs[Math.min(Math.max(0, at - 1), tabs.length - 1)];
    await openNote(next.path, { keep: true });
}

/// 表示していないタブの未保存の内容を、ファイルへ保存する。**タブを開き直さずに保存する。**
/// 閉じるためだけに画面を作り直すと処理が重く、caret の位置も変わるため。
async function saveTab(t) {
    const k = t.keep;
    if (!k) return;
    try {
        await ask('write', { path: t.path, text: k.head + k.body, stamp: k.stamp });
    } catch { /* 保存できなくても、閉じる処理は止めない（ファイルには前の内容が残っている） */ }
}

/// **削除されたノートのタブを除く**（依頼 612）。
///
/// **ノートを削除する方法は四つある。** ⋯ の「ゴミ箱へ入れる」、まとめて選択して削除、
/// フォルダごと削除、同期で相手側の削除が反映されたとき、である。削除のたびにタブを処理すると
/// **四か所に同じ一行を追加する形**になり、どこかで追加を忘れやすいため、
/// 一覧を読み直したあとの `reload` で一度だけ確認する。
///
/// **保存せずに除く。** `closeTab` は未保存の内容をファイルへ書き込むので、
/// **削除したはずのノートが書き戻されて再び作成される**ため。
///
/// **一覧に無いことは、削除されたことを意味しない。** 外付けのディスクを外した場合や、ネットワークの
/// 保存ディレクトリが一時的に切断された場合も一覧からは消える。そのタブを閉じると、
/// 再接続したときにタブが空になっている。**読めなかった保存ディレクトリの下のタブは
/// 除かない。** 単発で開いているファイル（`guest`）も、一覧の対象外なので除かない。
function dropGoneTabs() {
    if (state.guest || !tabs.length) return;
    const here = new Set(state.notes.map((n) => n.path));
    const troubled = Object.keys(state.placeTrouble || {});
    const gone = tabs.filter((t) => !here.has(t.path)
        && !troubled.some((d) => t.path.startsWith(d + "/")));
    if (!gone.length) return;
    const lost = new Set(gone.map((t) => t.path));
    const at = tabs.findIndex((t) => t.path === showing);
    tabs = tabs.filter((t) => !lost.has(t.path));
    // **表示の履歴からも除く。** `trail` は作り直さずに要素を除き、除いた分だけ `trailAt` を
    // 前へずらす（`trail` を作り直すと、同じ配列を参照している `trailAt` がずれるため）。
    for (let i = trail.length - 1; i >= 0; i -= 1) {
        if (!lost.has(trail[i])) continue;
        trail.splice(i, 1);
        if (i <= trailAt) trailAt -= 1;
    }
    for (const p of lost) delete incomings[p];
    rememberTabs();
    if (!lost.has(showing)) { drawStrip(); return; }
    // 表示していたタブが除かれた場合は、**左隣のタブへ移る。** 利用者はそのタブから来たため。
    showing = null;
    if (!tabs.length) {
        state.open = null;
        state.dirty = false;
        applyView();
        drawStrip();
        return;
    }
    const next = tabs[Math.min(Math.max(0, at - 1), tabs.length - 1)];
    openNote(next.path, { keep: true });
}

/// 左の列と一覧の幅をドラッグで変更するための設定（依頼 596）。
///
/// **幅はウィンドウの大きさと同じ方法で保存する**（`remember`）。次に起動したとき、
/// 前と同じ幅で表示するため。**狭すぎる幅と広すぎる幅には制限をかける。** 一覧が 140px を下回ると
/// タイトルが一文字も読めず、画面の半分を超えるとノートの表示幅が狭くなるため。
const GRAB = {
    rail: { el: 'rail', least: 120, most: 420, key: 'railWidth' },
    list: { el: 'list', least: 160, most: 640, key: 'listWidth' },
};

function setPaneWidth(which, px) {
    const g = GRAB[which];
    if (!g) return;
    // **画面の半分は超えさせない。** デスクトップ版のウィンドウを細くしたときに、左の列と一覧で埋まって
    // ノートが見えなくなり、ドラッグで元に戻せなくなるため。
    const cap = Math.min(g.most, Math.round(window.innerWidth * 0.45));
    const w = Math.max(g.least, Math.min(cap, Math.round(px)));
    const node = el(g.el);
    if (node) node.style.width = w + 'px';
    return w;
}

function grabsUp() {
    for (const [which, g] of Object.entries(GRAB)) {
        const bar = document.querySelector('.grab[data-for="' + which + '"]');
        const node = el(g.el);
        if (!bar || !node) continue;
        bar.onmousedown = (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            const from = e.clientX;
            const was = node.getBoundingClientRect().width;
            bar.classList.add('on');
            document.body.classList.add('grabbing');
            const move = (ev) => setPaneWidth(which, was + (ev.clientX - from));
            const up = () => {
                document.removeEventListener('mousemove', move);
                document.removeEventListener('mouseup', up);
                bar.classList.remove('on');
                document.body.classList.remove('grabbing');
                if (!state.guest) {
                    window.amber.remember({
                        [g.key]: Math.round(node.getBoundingClientRect().width) });
                }
            };
            document.addEventListener('mousemove', move);
            document.addEventListener('mouseup', up);
        };
        // **ダブルクリックで元の幅に戻す。** 幅を変えすぎた人が、ドラッグし直さずに戻せるようにするため。
        bar.ondblclick = () => {
            node.style.width = '';
            if (!state.guest) window.amber.remember({ [g.key]: null });
        };
    }
}

/// 開いていたタブを記録する。**次に起動したとき、同じタブの状態に戻す**（iPhone 版と同じ）。
function rememberTabs() {
    if (state.guest) return;
    window.amber.remember({ tabs: tabs.map((t) => t.path) });
}

async function openNote(path, opts) {
    // 表示画面の文字を保存できない状態なら、ほかのノートへ移る前に確認する（PAPER.ja.md 六章の戊）。
    if (state.open && state.open.path !== path && !(await mayLeaveRead())) return;
    // **ノートを開いた場合は、カレンダーを閉じる**（依頼 478）。カレンダーとノートは同じ場所を
    // 使うので、開いたノートがカレンダーの裏に隠れるため。
    calOn = false;
    // 一覧に無いファイル（amber の外から開いたもの）は、`opts.guest` で渡される。
    const note = (opts && opts.guest) || state.notes.find((n) => n.path === path);
    if (!note) return;
    // **先にタブを整える。** どのタブに表示するかを決めてからファイルを読む。
    if (!opts || !opts.guest) {
        const at = tabs.findIndex((t) => t.path === path);
        if (at >= 0) {
            // 既にタブがある場合は、そのタブへ移る。
            if (showing !== path) {
                clearTimeout(readTimer);
                await syncRead(true);
                if (state.dirty) await leaveSave();
                // 離れるノートのファイル名を、タイトルに揃えてから移る（依頼 492・決めごと 2）。
                if (state.open && state.open.path !== path) await settleName(state.open.path);
                stashTab();
                showing = path;
                // **待っているあいだに、タブの一覧が変わっていることがある。**
                // 上の `await`（書き戻し・保存・名前の変更）の最中に `reload` が
                // 実行されると、`dropGoneTabs` がタブの一覧を作り直す。そのため、**先に求めた
                // 番号は、別のタブを指している**（タブが減っていれば何も指さない）。
                // 番号ではなく、パスで取得し直すのはそのためである。
                //
                // 取得し直さないと `tabs[at]` が `undefined` になり、
                // `restoreTab` が「`keep` を読めません」で失敗して、**ノートが
                // 開かないまま処理が進む**（共有をやめた直後と、保存ディレクトリを
                // 移した直後に起きる。どちらもノートのパスが変わる操作である）。
                // 失敗するのは開く処理なので、**そのあとの操作はすべて前のノートに
                // 適用される**。
                //
                // **保存しておいた状態があるなら、ファイルから読み直さない。** タブは入力途中の文字を
                // 失わないためのものなので、戻るだけで内容を破棄しては意味が無いため。
                const back = tabs.find((t) => t.path === path);
                if (back && restoreTab(back)) {
                    if (!opts || !opts.walking) trailPush(path);
                    afterTab();
                    return;
                }
                // タブの一覧から消えていたら、タブを追加し直してからファイルを読む。
                // `showing` だけがタブの一覧に無いパスを指していると、次にタブを
                // 操作したときに同じ失敗が起きるため。
                if (!back) tabs.push({ path, keep: null });
            } else if (opts && opts.keep && tabs[at].keep) {
                // 表示中のタブを押下しただけなので、何もしない。
                return;
            }
        } else if (opts && opts.tab && showing) {
            // **新しいタブは、いまのタブのすぐ右へ追加する。** 端に追加すると、表示してきた
            // 順とタブの並びが合わなくなるため。
            clearTimeout(readTimer);
            await syncRead(true);
            if (state.dirty) await leaveSave();
            stashTab();
            tabs.splice(tabs.findIndex((t) => t.path === showing) + 1, 0, { path, keep: null });
            showing = path;
        } else if (showing) {
            // **押したぶんだけ、タブが増える**（依頼 555 で依頼 522 を撤回した）。
            // VS Code のプレビュータブ（一覧から押下しただけのノートは仮のタブで開き、
            // 次を押下すると入れ替わる）は分かりにくいため採らない。表示したノートのタブは残す。
            // 追加する位置は `⌥` を押しながらの押下と同じ「いまのタブのすぐ右」とする。表示してきた順とタブの並びが合うため。
            clearTimeout(readTimer);
            await syncRead(true);
            if (state.dirty) await leaveSave();
            if (state.open && state.open.path !== path) await settleName(state.open.path);
            stashTab();
            const now = tabs.findIndex((t) => t.path === showing);
            tabs.splice(now + 1, 0, { path, keep: null });
            showing = path;
        } else {
            tabs = [{ path, keep: null }];
            showing = path;
        }
        rememberTabs();
        await trimTabs();
    }
    // 履歴を戻る・進む操作の最中は、履歴に追加しない。追加すると、さらに前へ戻れなくなるため。
    if (!opts || !opts.walking) trailPush(path);
    // 開く前に、未保存の内容を保存する。**表示画面で入力した内容は、まだ Markdown になっていない。**
    // DOM に入力した内容が `syncRead` を通るまで、エディタは前の内容のままである。
    // 先に書き戻さないと、最後の数百ミリ秒分の入力が通知なく消えるため。
    clearTimeout(readTimer);
    await syncRead(true);
    if (state.dirty) await leaveSave();
    // 離れるノートのファイル名を、タイトルに揃えてから開く（依頼 492・決めごと 2）。
    if (state.open && state.open.path !== path && !(opts && opts.guest)) await settleName(state.open.path);
    if (!editor) await makeEditor();
    let r;
    try {
        r = await ask('read', { path });
    } catch (e) {
        say('開けません: ' + why(e));
        return;
    }
    // **front matter はエディタに表示しない。** タイトルもタグも作成日も、上部のバーに
    // 表示されているため。同じ情報を二度表示するうえ、`---` で始まる四行は書き始めの
    // 妨げになる。**どこで分けるかは core が決める**（`note::front`）。
    // 保存では必ず front matter を書き戻す。書き戻さないと、タイトルもタグも消えるため。
    let head = '';
    let body = r.text || '';
    try {
        const cut = await ask('split', { text: body });
        head = cut.head || '';
        body = cut.body || '';
    } catch {
        // 分けられない場合は、そのまま全部表示する。**隠して失うより、表示して残すため。**
        head = '';
    }
    // 別のノートを開いたら、元に戻す履歴は破棄する。別のノートの内容をこのノートへ
    // 戻せると、一度の操作の誤りで二つのノートが同時に壊れるため。
    if (!state.open || state.open.path !== path) {
        forgetSteps();
        // 前のノートの内容を画面に残さない。「コード」の画面では表示画面を作り直さない
        // ので、残すと次の書き戻しがその内容を今のノートへ書き込むため（`readDrawn`）。
        el('read').replaceChildren();
    }
    // 同じノートを開き直すときも、表示画面は最新の内容ではない（エディタは
    // このあとファイルの内容に置き換わる。作り直せばラベルは付け直される）。
    readStale();
    state.open = note;
    state.stamp = r.stamp || null;
    state.head = head;
    state.dirty = false;
    loading = true;
    editor.setValue(body);
    // **コード画面の色を、拡張子に合わせる**（依頼 668）。`.py` は Python、
    // `.json` は JSON として色が付く。表に無い拡張子は色を付けない。
    // Markdown のノートはこれまでどおり `markdown` とする。
    try {
        monaco.editor.setModelLanguage(editor.getModel(), langOf(note.path));
    } catch { /* 色が付かなくても編集はできる */ }
    loading = false;
    lastSaved = body;
    // 履歴に渡すのは「保存する前の内容」で、開いた時点の内容である。
    state.was = head + body;
    // **マージの基準にする内容（同期先と分かれる前の内容）は、`state.was` とは別に持つ。**
    // `state.was` は履歴のための「保存する前の内容」で、保存のたびに
    // 変わる。それを基準に使うと、自動保存が一度でも実行されたあとは
    // 「こちらは何も変更していない」ことになり、**相手側の内容で全体が上書き**
    // されて、追加した行が消えるため。
    // この値を更新するのは、**ファイルの内容と一致したことを確認した時点**だけとする。
    state.base = head + body;
    loadIncoming();
    el('state').textContent = when(note.updated)
        + ((note.tags || []).length ? '  ' + note.tags.map((t) => '#' + t).join(' ') : '');
    afterTab();
}

/// ノートを1つ表示したあとに、画面の各部分を更新する。**ノートを読み込んだときも、
/// タブに戻ったときも、同じ処理の組**を通す。
/// 二か所に同じ処理を並べると、片方にだけ描き直しの処理が追加されるおそれがあるため。
function afterTab() {
    // **ロックの状態はここで確認する**（依頼 629）。
    // 一覧からノートを開く処理と、タブへ戻る処理の両方がここを通るため。
    // タブへ戻る処理は途中で戻るので、開く処理の側に書くと、
    // 「今だけ編集する」の状態が別のノートへ持ち越されるため。
    for (const at of [...unlockedNow]) {
        if (!state.open || at !== state.open.path) unlockedNow.delete(at);
    }
    loadLock();
    markSeen();
    drawBand();
    drawTitle();
    drawCount();
    drawSteps();
    applyView();
    drawZones();
    drawStrip();
    if (!state.guest) drawList();
    if (state.open) window.amber.remember({ open: state.open.path });
}

/// 上部のバーにノートのタイトルを表示する。**開いたときだけでなく、保存のたびに書き直す。**
///
/// core はタイトルを1行目から決める（`note::title`）ので、新しいノートは1行目を
/// 入力した時点でタイトルを持つ。一覧の2列目と上部のバーで、同じノートの名前が
/// 食い違って表示されないようにするため。
function drawTitle() {
    // 利用者がタイトルを編集している最中は書き換えない。入力中の文字が消えるため。
    if (document.activeElement === el('title')) return;
    el('title').textContent = (state.open && state.open.title) || '（タイトルなし）';
}

// 上部のバーのタイトルを編集する

/// 利用者は上部のバーのタイトルを押下して編集できる。**書き換えるのは front matter の `title:` だけ。**
///
/// タイトルの決め方は core が決めている（`title:` → 最初の見出し → 本文の
/// 1行目 → ファイル名）。そのうち**書き換えるのは `title:` の欄だけ**に
/// する。見出しからタイトルが決まっていたノートでは、見出しはそのまま残り、`title:` が追加される。
///
/// **本文は変更しない。** 「タイトルを直す」を押下した利用者が期待しているのはタイトルが
/// 変わることで、1行目の見出しが書き換わることではないため。その結果、
/// タイトルと見出しが食い違うことがあるので、**一覧も上部のバーも同じ core の結果**を表示する
/// （どちらかが独自に「1行目がタイトル」と決めない。`freshenRow` と同じ理由）。
///
/// 空にした場合は `title:` を**削除する**。core は元の決め方（見出し・本文の1行目）に戻る。
/// 「タイトルを消す」ではなく「`title:` を付けるのをやめる」という扱いである。
async function renameTitle() {
    const box = el('title');
    box.contentEditable = 'plaintext-only';
    box.spellcheck = false;
    box.focus();
    // 全体を選択しておく。タイトルを直す利用者は、たいてい全体を書き換えるため。
    const r = document.createRange();
    r.selectNodeContents(box);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 編集したタイトルを保存する。**空白だけの場合は `title:` を付けない。**
async function titleDone(keep) {
    const box = el('title');
    box.contentEditable = 'false';
    if (!state.open) return;
    const want = keep ? box.textContent.trim().replace(/\s+/g, ' ') : null;
    drawTitle();
    if (!keep) return;
    // 「（タイトルなし）」は amber が表示している文言で、利用者が書いたタイトルではないため、空として扱う。
    const to = want === '（タイトルなし）' ? '' : want;
    if (to === (state.open.title || '')) return;
    try {
        // **front matter の組み立ては core が行う。** ここで `---` を書き足すと、
        // front matter の形を決める処理が二か所になるため。
        const got = await ask('setfield', {
            text: state.head + editor.getValue(),
            key: 'title',
            value: to || null,
        });
        if (typeof got.text !== 'string') return;
        const cut = await ask('split', { text: got.text });
        state.head = cut.head || '';
        loading = true;
        editor.setValue(cut.body || '');
        loading = false;
        state.dirty = true;
        await save();
        say(to ? 'タイトルを「' + to + '」にしました' : 'タイトルを外しました（見出しから決まります）');
        // **タイトルの欄からフォーカスが外れた時点で、ファイル名もタイトルに合わせる**（依頼 492・決めごと 1）。
        if (state.open) await settleName(state.open.path);
    } catch (e) {
        say('タイトルを変更できません: ' + why(e));
        drawTitle();
    }
}

el('title').onclick = () => { if (state.open && el('title').contentEditable !== 'plaintext-only') renameTitle(); };
el('title').onkeydown = (e) => {
    if (isEnter(e)) { e.preventDefault(); el('title').blur(); return; }
    // **編集を取り消した場合は、何も変更しない。** 入力途中の文字を破棄して元のタイトルに戻す。
    if (e.code === 'Escape') { e.preventDefault(); titleDone(false); el('title').blur(); }
};
el('title').onblur = () => {
    if (el('title').contentEditable === 'plaintext-only') titleDone(true);
};

// vim

/// **初期設定では vim モードはオフで、普通のテキストエディタとして動く。** 使いたい利用者だけがオンにする。
/// vim モードを知らない利用者には、`i` を押すまで1文字も入力できない画面が
/// 壊れているように見えるため。
///
/// 実装には `monaco-vim`（CodeMirror の vim を移植したもの）を使う。独自に
/// 書くと、`ci"` や `.` のような、vim では動く操作が動かない不足が必ず出るため。
let vimOn = false;
let vimMode = null;
let VimLib = null;

/// `monaco-vim` を読み込む。UMD の AMD 用の分岐が `monaco-editor/esm/…/editor.api`
/// を要求するので、**読み込み済みの `monaco` を返す代わりのモジュール**を先に定義しておく。
function loadVim() {
    if (VimLib) return Promise.resolve(VimLib);
    return new Promise((resolve, reject) => {
        try {
            define('monaco-editor/esm/vs/editor/editor.api', [], () => monaco);
        } catch {
            // 2回目の呼び出しでは既に定義済みのため例外になる。**これは失敗ではない。**
        }
        require(['monaco-vim'], (lib) => { VimLib = lib; resolve(lib); }, reject);
    });
}

async function setVim(on) {
    vimOn = on;
    document.body.classList.toggle('vim', on);
    window.amber.remember({ vim: on });
    drawMarks();
    if (!editor) return;
    if (!on) {
        if (vimMode) { vimMode.dispose(); vimMode = null; }
        el('vim').textContent = '';
        editor.focus();
        return;
    }
    try {
        const lib = await loadVim();
        vimMode = lib.initVimMode(editor, el('vim'));
        editor.focus();
    } catch (e) {
        // 読み込めない場合は、vim モードをオフのままにする。**vim モードを使えなくても、ノートの編集はできるようにするため。**
        vimOn = false;
        document.body.classList.remove('vim');
        drawMarks();
        say('vim を読めません: ' + why(e));
    }
}

// 編集画面の画像

/// `![](attachments/…)` の行の下に、その画像を小さく表示する。
///
/// **行の文字は消さない。** ファイルは Markdown のままで、行もそのまま残す。
/// 文字を消して画像に置き換えると、パスを1文字変えたいときに直す方法が無くなるため。
/// Monaco の `view zone` は行と行のあいだに空きを作る機能で、そこへ画像を置く。
///
/// 利用者が画像を貼り付けた直後に、意図した画像が入ったかを確認できるようにするため。
let zones = [];
let zoneTimer = null;

function drawZones() {
    if (!editor || !state.open) return;
    const model = editor.getModel();
    if (!model) return;
    const dir = dirOf(state.open.path);
    const want = [];
    for (let n = 1; n <= model.getLineCount(); n++) {
        const t = model.getLineContent(n).trim();
        // 行全体が画像の場合だけ表示する。文の途中にある画像は文の一部のため対象外とする。
        const m = /^!\[([^\]]*)\]\(([^)\s]+)\)$/.exec(t);
        if (!m) continue;
        const src = m[2];
        if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^file:/i.test(src)) continue;
        want.push({ line: n, alt: m[1], src });
    }

    editor.changeViewZones((acc) => {
        for (const z of zones) acc.removeZone(z);
        zones = [];
        for (const w of want) {
            const box = document.createElement('div');
            box.className = 'zoneimg';
            const img = document.createElement('img');
            img.alt = w.alt;
            // **読み込めない画像は、何も表示せずに空欄にしない。** 利用者が貼り間違いに気づけるように、
            // 読み込めなかった画像のパスを表示する。ただし、**読み込む手段をすべて試してから**表示する。
            // 表示画面と同じ `showPicture`（`fileBytes` による読み込みを含む）を使うのは、
            // 表示画面では表示できる画像を、コード画面でも表示するため。
            if (/^file:/i.test(w.src)) img.src = w.src;
            else showPicture(img, absPath(w.src, dir), () => {
                box.classList.add('bad');
                box.textContent = 'この画像は読めません: ' + w.src;
            });
            box.append(img);
            zones.push(acc.addZone({
                afterLineNumber: w.line,
                heightInPx: 128,
                domNode: box,
            }));
        }
    });
}

/// 入力中は画像の行を数え直さず、入力が止まってから数え直す。1文字ごとに全行を確認すると処理が重いため。
function zonesSoon() {
    clearTimeout(zoneTimer);
    zoneTimer = setTimeout(drawZones, 350);
}

// 表示画面で書く

/// **表示画面は、参照するだけの画面ではない。**
///
/// 利用者が入力欄を開く操作を挟まずに、テキストエディタと同じく caret を置いて
/// 入力できる。Markdown の記号は表示しないまま、下の書式のボタンの列（太字・斜体など）が使える。
///
/// 仕組みは次の3つである:
///
///   * 表示画面全体を `contenteditable` にする。入力した内容は DOM に反映される
///   * 入力が止まったら **DOM を Markdown に戻して**、通常の保存処理を通す
///   * **Markdown に戻せないブロックは、編集できないようにする**。図と画像は（`richBlock`）
///     `contenteditable="false"` にして、押下したら編集画面へ切り替える。
///     入力できるのに保存されない状態が**いちばん悪い**ため
///
/// Markdown に戻せるのは `to_html` が出力するタグだけである。タグの種類は amber が決めているので、
/// 逆変換も数十行で済む。**外部の HTML はそのまま入らない**（貼り付けは
/// Markdown の文字に変換してから入れる）。
let readTimer = null;
/// 書き戻している間は、描き直しを止める。自分の保存処理で、編集中の内容を消さないため。
let syncing = false;

/// **表示画面に組み立てた内容が、どのノートの文字か**を記録する。
///
/// `drawRead` が描いたときにラベル（`data-of`）を付け、**それ以外の理由で文字が変わったら
/// 外す**。たとえば、別のノートを開いたとき、「コード」の画面で入力したときである。
/// 書き戻し（`syncRead`）は、ラベルがいま開いているノートを指しているときだけ
/// 実行する。
///
/// このラベルが無いと、表示画面は「表示中の文字は、いま開いているノートの文字」と
/// みなしたまま書き戻す。「コード」の画面ではノートを切り替えても表示画面を組み直さない
/// ので、表示画面は**前のノートの文字のまま**になる。次に別のノートへ切り替えた時点で、
/// その文字が今のノートへ書き込まれ、front matter だけが元のまま**本文が別のノート**になる。
/// 同じ理由で、「コード」の画面で入力した行が、ノートを切り替えた時点で
/// **表示画面を描いたときの文字へ戻される**。
function readDrawn(path) { el('read').dataset.of = path; }
function readStale() { delete el('read').dataset.of; }
function readCurrent() { return !!state.open && el('read').dataset.of === state.open.path; }

/// 入力された内容を取得する。**表示画面全体が入力欄なので、`input` イベント1つで足りる。**
el('read').addEventListener('input', () => { readChanged(); tableBar(); });
document.addEventListener('selectionchange', () => {
    if (view !== 'write' && state.open) tableBar();
});
el('read').addEventListener('blur', () => { clearTimeout(readTimer); syncRead(true); }, true);

/// 表示画面からコピーするとき、**コードブロックの中を元の文字に戻す**（依頼 669）。
///
/// 表示画面のコードブロックは Monaco が色を付けたあとの状態で、**空白が U+00A0、タブは
/// 空白4つ**になっている（`codeOf` のコメントと同じ理由）。選択して ⌘C すると
/// その状態のままクリップボードに入るので、貼り付けた先では**コピー元と同じように動かないコード**
/// になる。Python のようにインデントで意味が決まる言語では、タブが空白に
/// 変わるだけで実行できなくなるため。コードブロックの「コピー」ボタンと同じく、
/// 選択してコピーする場合も元の文字を返す。
///
/// **選択範囲がコードブロックに重なっていない場合は、何もしない。** 文章の中の U+00A0 は
/// 書いた人が入れたもので、amber が消してよいものではないため。
el('read').addEventListener('copy', (e) => {
    if (!e.clipboardData) return;
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const base = sel.getRangeAt(0).cloneRange();
    if (!el('read').contains(base.commonAncestorContainer)) return;
    const pres = [...el('read').querySelectorAll('pre')].filter((p) => base.intersectsNode(p));
    if (!pres.length) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', copySel(sel, base, pres));
    e.clipboardData.setData('text/html', copySelHtml(base));
});

/// 選択範囲が、**画面の上でどういう文字として読めるか**を返す。
///
/// `Range.toString()` は使わない。`Range.toString()` はテキストノードをつなぐだけで、`<br>` を
/// 改行にしないため。コードブロックの中は Monaco が `<br>` で行を分けているので、
/// **コードブロック全体が1行につながってしまう**。
/// クリップボードに入るのは `Selection.toString()` の結果なので、範囲を選択し直して読み取る。
function selText(sel, range) {
    sel.removeAllRanges();
    sel.addRange(range);
    return sel.toString();
}

/// コピーする文字を作る。**コードブロックの部分だけ、画面の文字ではなく元の文字に差し替える。**
function copySel(sel, base, pres) {
    let text = sel.toString();
    let at = 0;
    for (const pre of pres) {
        const all = document.createRange();
        all.selectNodeContents(pre);
        const part = base.cloneRange();
        if (part.compareBoundaryPoints(Range.START_TO_START, all) < 0) {
            part.setStart(all.startContainer, all.startOffset);
        }
        if (part.compareBoundaryPoints(Range.END_TO_END, all) > 0) {
            part.setEnd(all.endContainer, all.endOffset);
        }
        // **コードブロック全体を選択したときだけ、元の文字に戻す。** 途中から途中までを
        // 選択したときは、画面の文字と元の文字の対応が決められないため、
        // U+00A0 だけを空白に戻し、タブは戻さない。
        const whole = part.compareBoundaryPoints(Range.START_TO_START, all) === 0
            && part.compareBoundaryPoints(Range.END_TO_END, all) === 0;
        const screen = selText(sel, part);
        if (!screen) continue;
        const hit = text.indexOf(screen, at);
        if (hit < 0) continue;
        const real = whole ? codeOf(pre) : screen.replace(/\u00a0/g, ' ');
        text = text.slice(0, hit) + real + text.slice(hit + screen.length);
        at = hit + real.length;
    }
    // **選択し直した範囲を元に戻す。** 戻さないと、コピーしたあとの選択範囲が
    // 最後のコードブロックだけになり、続けて入力するとその部分が消えるため。
    sel.removeAllRanges();
    sel.addRange(base);
    return text;
}

/// コピーする HTML を作る。**色はそのまま残す。** 貼り付け先が書式を読み取る場合、
/// 色が付いているほうが読みやすいため。取り除くのは画面用のボタンだけである
/// （`.cp`。残すと「コピー」という文字として貼り付け先に表示されるため）。
function copySelHtml(range) {
    const box = document.createElement('div');
    box.append(range.cloneContents());
    for (const b of box.querySelectorAll('.cp')) b.remove();
    return box.innerHTML;
}

/// 貼り付けでは**文字だけ**を入れる。ただし、ほかのアプリから来た HTML は
/// **Markdown の文字に変換してから**入れる（依頼 421）。
///
/// HTML をそのまま画面に入れると、`inlineToMd` が知らないタグが混ざり、
/// Markdown に戻したときに消える。貼り付けたはずの内容が保存されないのがいちばん悪いため。
/// 一方で文字だけにすると、**見出しも箇条書きもリンクも失われる**。ブラウザで
/// 選択してコピーした利用者が必要としているのは、まさにその書式であるため。
///
/// そのため、途中に1つ処理を挟む。`webToMd` が HTML を整え、`blockToMd` が Markdown にする。
/// 画像の貼り付けは別の処理で扱う。
el('read').addEventListener('paste', (e) => {
    if (!e.clipboardData) return;
    // **クリップボードの中身が画像だけのときだけ、画像を処理する関数に渡す**（依頼 616）。
    // Excel は表と一緒に画像も入れるので、「画像があれば画像」として扱うと表が画像になるため。
    if ([...e.clipboardData.items].some((i) => i.kind === 'file' && i.type.startsWith('image/'))
        && justAPicture(e.clipboardData)) return;
    e.preventDefault();
    // 範囲を選択して貼り付ける場合は、先に選択した範囲を削除する（依頼 770・Backspace と同じ削除のしかた）。
    cutSpan(el('read'));
    // **コードブロックの中へ貼るときは、行頭をそのままにする**（依頼 673）。行頭の空白を削除しない。
    // Python のインデントには意味があり、削除すると動かないコードになるため。
    const intoCode = inCode();
    const html = e.clipboardData.getData('text/html');
    const clean = html && html.trim() ? noNbsp(webClean(html, clipBase(html))) : null;
    // **セルが1つだけの表は、表として扱わない**（依頼 616・本人「不思議なところで改行する」）。
    // Excel はセルを1つコピーしても `<table>` として渡すので、そのまま入れると
    // 文の途中に表が入り、**そこで行が切れる**ため。文字だけを入れる。
    const one = oneCell(clean);
    if (one !== null) {
        document.execCommand('insertText', false, one);
        readChanged();
        return;
    }
    // **表のセルには文字だけを入れる（改行は空白にする）。箇条書きの項目にも文字だけを入れる（改行ごとに
    // 項目を増やす）。** ブロックのまま入れると、セルでは見出しの文字だけが
    // 混ざって箇条書きが消え、項目では箇条書きが入れ子になるため（本人が決めた）。
    {
        const plain = noHead(intoCode, (e.clipboardData.getData('text/plain')
            || (clean ? [...clean.children].map((n) => n.textContent).join('\n') : '')));
        const line = lineAt(el('read'));
        if (line && line.closest('td, th')) {
            document.execCommand('insertText', false, plain.replace(/\s*\n\s*/g, ' ').trim());
            return;
        }
        if (line && line.tagName === 'LI') {
            pasteLines(el('read'), plain.split('\n'));
            readChanged();
            return;
        }
    }
    // **表示画面には、HTML に変換した形のまま入れる。** Markdown の文字（`## 段取り`）を入れると
    // `##` という文字がそのまま表示されるため。整えたあとのタグは
    // amber が知っているものだけなので、そのまま入れられる。
    if (clean && edges(clean.textContent)) {
        // 見出しの途中に貼り付ける場合は、後ろの文字を段落に分けてから入れる（依頼 780）。
        headTail(el('read'));
        document.execCommand('insertHTML', false, clean.innerHTML);
        // **貼り付けたコードブロックに、元の文字を持たせる。** コードブロックは編集できないブロックで、
        // `paperToMd` は元の文字（`data-md`）が無いと**何も書き戻さない**。
        // 元の文字が無いと、貼り付けた時点から保存が何も通知せずに止まるため。
        for (const n of el('read').querySelectorAll('pre')) {
            if (n.dataset.md === undefined) n.dataset.md = blockToMd(n);
        }
        armRead();
        readChanged();
        return;
    }
    document.execCommand('insertText', false,
        noHead(intoCode, e.clipboardData.getData('text/plain')));
});

/// caret がコードブロックの中にあるかを返す（依頼 673）。
///
/// **`lineAt` では判定できない。** `lineAt` が行として数えるのは
/// `li, p, div, h1〜h6, td, th` だけで、`pre` も `code` も含まないため。
/// コードブロックの中では `null` が返るので「コードブロックの外」と判定され、
/// **コードブロックへ貼り付けたコードのインデントが削除される**ため。
function inCode() {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    return !!(n && el('read').contains(n) && n.closest('pre'));
}

/// **貼り付ける文字から、改行しない空白（U+00A0）と行頭の空白を削除する**（依頼 673）。
///
/// 改行しない空白（U+00A0）は、ほかのアプリが入れたものである（`noNbsp` のコメントを参照）。
///
/// **行頭の空白とタブも削除する**（本人「行頭にタブや空白があっても消していい」）。
/// 削除しないと、Chromium が**行頭の空白を表示するために** U+00A0 に
/// 置き換え、ファイルに U+00A0 が残るため（タブを1つ貼り付けただけでも
/// 1個入る）。Markdown の文章では、行頭の空白は表示するときに詰められる
/// ので、削除しても見た目は変わらない。
///
/// **コードブロックの中へ貼り付けるときは削除しない。** コードブロックの中では行頭の空白が意味を持つため。
function noHead(intoCode, text) {
    const flat = text.replace(/\u00a0/g, ' ');
    return intoCode ? flat : flat.replace(/^[ \t]+/gm, '');
}

/// **ほかのアプリから来た改行しない空白（U+00A0）を、通常の空白に変換する**（依頼 669）。
///
/// Word は空の段落に `&nbsp;` を入れ、色付きのエディタはインデントを
/// `&nbsp;` で作る。そのまま取り込むと**ファイルに U+00A0 が残る**。画面では
/// 空白と区別できないのに、そこからコピーしたコードは動かず、検索でも一致しないため
/// （本人「変な文字に化けていないか」）。
///
/// **変換するのは貼り付けのときだけである。** 既にノートに入っている U+00A0 は
/// 書いた人が入れたものかもしれないので、amber からは変更しない。
function noNbsp(box) {
    if (!box) return box;
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
        if (n.data.includes('\u00a0')) n.data = n.data.replace(/\u00a0/g, ' ');
    }
    return box;
}

/// セルが1つだけの表なら、そのセルの文字を返す。そうでなければ `null` を返す（依頼 616）。
///
/// **Excel はセルを1つコピーしても表として渡す。** 文の途中に貼り付けると表が入って
/// 行が切れ、利用者には「不思議なところで改行した」ように見えるため。
/// 末尾の改行も削除する。Excel は `text/plain` にも改行を1つ追加するため。
function oneCell(clean) {
    if (!clean) return null;
    const kids = [...clean.children];
    if (kids.length !== 1 || kids[0].tagName !== 'TABLE') return null;
    const cells = kids[0].querySelectorAll('td, th');
    if (cells.length !== 1) return null;
    return cells[0].textContent.replace(/\s*\n\s*/g, ' ').trim();
}

/// 貼り付けられた内容を、**編集画面に入れる文字**に変換する。
///
/// **`text/plain` のほうが十分に長ければ、`text/plain` を使う。** ブラウザによっては `text/html` に
/// 書式だけの空の要素を入れることがあり、整えると内容がほとんど残らない。
/// その場合に HTML を使うと、貼り付けた内容が消えたように見えるため。
function clipText(data) {
    const plain = data.getData('text/plain');
    const html = data.getData('text/html');
    if (!html || !html.trim()) return plain;
    // **セルが1つだけの表は、表として扱わない**（依頼 616）。`| 売上 |` の3行の表に
    // なるより、`売上` の文字だけが入るほうが、コピーした利用者の意図に合うため。
    const one = oneCell(webClean(html, clipBase(html)));
    if (one !== null) return one;
    let md = '';
    try {
        md = webToMd(html, clipBase(html));
    } catch { /* 変換できない HTML の場合は、`text/plain` の文字を貼り付ける */ }
    return md && md.length >= plain.trim().length / 2 ? md : plain;
}

/// コピー元のページの URL を返す。**ブラウザが URL を書き込む場合がある**ため。
/// Chrome と Safari は `text/html` の先頭に `<!--StartFragment-->` と一緒に元の URL を
/// 書き込む。URL が無い場合は、相対パスのままにする。
function clipBase(html) {
    return /<html[^>]*\ssourceurl=["']([^"']+)["']/i.exec(html)?.[1]
        || /<!--\s*sourceURL:\s*(\S+?)\s*-->/i.exec(html)?.[1]
        || '';
}

/// Enter キーで `<div>` ではなく `<p>` を作るように設定する。
///
/// **書式を `style` 属性で付けさせない**（`styleWithCSS` は false のままにする）。true にすると
/// 太字が `<b>` ではなく `<span style="font-weight:bold">` になり、Markdown に
/// 戻すときに書式が失われ、**太字にしたのに保存されない**ため。
/// 色だけは `<font color>` で付くので、`inlineToMd` がそちらを読み取る。
try {
    document.execCommand('defaultParagraphSeparator', false, 'p');
    document.execCommand('styleWithCSS', false, false);
} catch { /* 古い API のため、実行を拒否されても入力はできる */ }

/// 編集させてはいけないブロックかを返す。
function richBlock(node) {
    if (!node || node.nodeType !== 1) return false;
    // **表と注記とコードブロックは編集できる。** Markdown に戻せる形をしているので、
    // 編集を禁止する理由が無いため。編集できないままだと「表示画面だけで操作が完結する」
    // という方針が成り立たない。図と画像だけは、Markdown に戻せないので編集画面へ切り替える。
    //
    // **コードブロックも編集できる**（依頼 644・本人
    // 「IT素人にむけ、表示モードで操作が完結する思想なんだから、これは
    // 修正してほしい」）。言語を書いたコードブロックの内容は Monaco が色を付けた HTML だが、
    // `blockToMd` の `PRE` が `fenceText` で元の文字に戻し、
    // `` ``` `` で囲み直せば Markdown に戻せる。コピーボタン（`.cp`）は `<pre>` の直下に
    // あり `<code>` の中ではないので、文字には混ざらない。
    if (node.tagName === 'FIGURE') return true;
    if (node.classList.contains('mermaid')) return true;
    // **図のコードブロックだけは、編集できないままにする。** 図のコードブロックは押下すると図の編集画面が開く場所で、
    // 内容は mermaid の記法であり、直すのは図の編集画面の役割であるため。
    if (node.tagName === 'PRE' && node.querySelector('code.language-mermaid')) return true;
    // **折りたたみは、全体を元の文字のまま返す**（依頼 619）。
    //
    // 折りたたみの中は閉じているので、そこを Markdown に戻すことは「表示されていない内容を
    // 組み直す」ことになる。閉じたまま保存しただけで中身が書き換わる事故を防ぐため。
    // 押下して開閉するのは**表示**の切り替えで、文字は変更しない。
    if (node.tagName === 'DETAILS') return true;
    // **中にコードブロックや図を含むブロックも、編集できないようにする。**
    //
    // `> ``` ` のような引用は、外側が引用で、中がコードブロックである。外側を編集できるままにすると、
    // 中を Markdown に戻すのは `blockToMd` の役割になるが、`blockToMd` はコードブロックを扱わない
    // （知らないタグは中身の文字だけを取る）。そのため `` ` `` が行の途中のコードとして
    // 読み直され、**保存のたびに形が変わり続ける**（1回目で `> ` + 中身、
    // 2回目でさらに `` ` `` が増える）。同期していれば毎回差分になるため。
    //
    // 元の文字は外側のブロックが持っている（`data-md`）ので、外側ごと返せば
    // 1文字も失わない。中を直したい利用者は「コード」の画面を使う。編集できない
    // ブロックが1つ増えるが、**内容が壊れるより、編集できる範囲が狭いほうがよい**ため。
    return !!node.querySelector('pre, .mermaid');
}

/// 要素を別のタグに置き換えるときに、**元の行番号と元の文字を、新しいノードへ引き継ぐ。**
///
/// 置き換えるのは二か所である。画像を `<figure>` で囲むとき（`findPictures`）と、
/// 行の記号を外して段落にするとき（`asPara`）。引き継がないと、次の書き戻しで
/// **その1行が元の文字を失う**ため（編集できないブロックなら `null` になり、保存が
/// 止まる）。
///
/// **iPhone 版に切り出す範囲の中に置く。** iPhone 版も同じ置き換えをするので、
/// 範囲の外に置くと iPhone 版のバンドルに `keepMark` が含まれないため。
function keepMark(from, to) {
    for (const k of ['line', 'span', 'md']) {
        if (from.dataset[k] !== undefined) to.dataset[k] = from.dataset[k];
    }
}

/// 表示画面を描いたあとに、編集のための準備をする。
///
/// **元の文字を、ブロックごとに持たせておく**（`data-md`）。Markdown に戻せない
/// ブロックは、この文字をそのまま返す。行番号は `to_html` が付けている。
/// **要素と文字を引数で受け取る形にする。** ここから下（`armPaper`・`paperToMd`・
/// `blockToMd`・`inlineToMd`・`richBlock`・`checkEnter`）は、画面のどこにも
/// アクセスせず、渡された要素と文字だけを扱う。
///
/// そうする理由は、**iPhone 版が同じコードを使うため**である。iPhone 版の「表示」も
/// `WKWebView` の `contenteditable` で、同じ組み立て方・同じ書き戻し方をする。
/// 書き戻しを Swift でもう1つ書くと、**同じノートが端末によって別の文字で
/// 保存される**ため。失われるのはたいてい表とセルと図で、気づくのは何回か保存
/// したあとになる。`scripts/paper-test.js` が往復の試験をしているので、iPhone 版が使うのは
/// 試験に合格したコードそのものになる。
/// 次のブロックの行番号を返す。次のブロックが無い場合は、文書の行数を返す。
function blockEnd(node, src) {
    for (let x = node.nextElementSibling; x; x = x.nextElementSibling) {
        const n = Number(x.dataset.line);
        if (x.dataset.line !== undefined && !Number.isNaN(n)) return n;
    }
    return src.length;
}

/// ブロックの元の文字を返す。範囲は自分の行から次のブロックの行の手前までで、末尾の空行は除く。
/// 箇条書きの `data-span` は1つめの項目の行数しか持たないため、次のブロックの行番号で区切る。
function blockSource(node, src, at) {
    const lines = src.slice(at, Math.max(at, blockEnd(node, src)));
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.join('\n');
}

function armPaper(box, text, open) {
    box.contentEditable = open ? 'true' : 'false';
    box.spellcheck = false;
    if (!open) return;
    const src = text.split('\n');
    for (const node of [...box.children]) {
        const at = Number(node.dataset.line);
        const span = Number(node.dataset.span) || 1;
        // **一度持たせたら、二度と作り直さない。**
        //
        // 行番号は組み直した時点のもので、そのあと上の行が増えると**ずれる**。
        // `syncRead` は組み直さずに保存するので（caret の位置を変えないため）、
        // ずれた番号で文字を切り出すと、図の「元の文字」が**別の場所の文字**に
        // なる。次の保存でそれが図の場所へ書き戻され、**図が全体ごと消える**ため。
        // キーボードで削除していないのに消えるので、利用者には原因が分からない。
        //
        // 編集できないブロックの元の文字は、**組み直したときにしか変わらない**
        // （図の編集画面は `readSourceEdit` を通り、`readSourceEdit` は必ず組み直す）
        // ので、既に持っている場合はその文字が正しい。
        if (node.dataset.md === undefined && !Number.isNaN(at)) {
            node.dataset.md = src.slice(at, at + span).join('\n');
            // 描いた直後の形と元の文字を控える。`paperToMd` が、触っていないブロックを元の文字のまま返すため。
            if (!richBlock(node)) {
                node.dataset.drawn = blockToMd(node) ?? '';
                node.dataset.src = blockSource(node, src, at);
                node.dataset.end = String(blockEnd(node, src));
            }
        }
        if (richBlock(node)) {
            node.contentEditable = 'false';
            // **折りたたみは、押下しても画面を切り替えない**（依頼 619）。押下するのは
            // 開閉するためである。中を直したい利用者は、開いてから中のブロックを押下する。
            node.title = node.tagName === 'DETAILS'
                ? '押すと、開いたり閉じたりします'
                : (node.classList.contains('mermaid') || node.querySelector('code.language-mermaid')
                    ? '押すと、図を見ながら直せます'
                    : '押すと、「コード」のその行へ');
        }
    }
    // **コードブロックには、押下するだけでコピーできる「コピー」ボタンを付ける**（依頼 614・本人「押下するだけで
    // コピーできるコピーボタンがあるといい」）。
    //
    // **ボタンは `<pre>` の中に置いてよい。** Markdown に戻すときに読むのは `<code>` の中だけなので
    // （`blockToMd` の `PRE`）、ボタンの「コピー」の文字は混ざらないため。
    // **コードブロックを編集できるようにしたあとも同じである**（依頼 644）。入力した文字は
    // `<code>` の中に入り、このボタンはその外にあるため。
    // **図のコードブロックには付けない。** 図のコードブロックは押下すると図の編集画面が開く場所で、
    // 利用者がコピーしたいのは図であって文字ではないため。
    for (const pre of box.querySelectorAll('pre')) {
        if (pre.querySelector(':scope > .cp')) continue;
        if (pre.classList.contains('mermaid') || pre.querySelector('code.language-mermaid')) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cp';
        b.textContent = 'コピー';
        b.contentEditable = 'false';
        b.title = 'このコードブロックの内容をコピーします';
        // **押下のイベントをコードブロックに渡さない。** コードブロックを押下すると「コード」の画面へ切り替わるので、
        // コピーしたいだけの利用者が別の画面に移動してしまうため。
        b.onmousedown = (e) => e.stopPropagation();
        b.onclick = async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const text = codeOf(pre);
            try {
                await navigator.clipboard.writeText(text);
                b.textContent = 'コピーしました';
                b.classList.add('done');
                setTimeout(() => { b.textContent = 'コピー'; b.classList.remove('done'); }, 1400);
            } catch (err) {
                say('コピーできません: ' + why(err));
            }
        };
        pre.appendChild(b);
    }
    // チェックボックス（`.box`）は文字ではなく操作の対象のため、編集できないようにする。中に caret が入ると、押下するものが入力するものに見えるため。
    for (const b of box.querySelectorAll('.box')) b.contentEditable = 'false';
    // 注記の種類の見出しは、内容ではなく `> [!NOTE]` を言い換えた表示のため、編集できないようにする。
    // 編集できると「注意」を「ちゅうい」に書き換えられてしまい、記法が壊れるため。
    for (const h of box.querySelectorAll('.alert-h')) h.contentEditable = 'false';
}

/// コードブロックの中の文字を返す（依頼 614）。**画面の表示から読み取らない。**
///
/// 表示画面のコードブロックは Monaco が色を付けたあとの状態で、**改行は `<br>`、空白は
/// `&nbsp;`** になっている。`textContent` で読み取ると、コピーした文字が
/// 1行につながり、空白も別の文字になるため。
/// 元の文字はコードブロックが `data-md` に持っているので、囲みの行だけ外して返す。
function codeOf(pre) {
    const md = pre.dataset ? pre.dataset.md : '';
    if (md) {
        const lines = md.split('\n');
        if (/^\s*(`{3,}|~{3,})/.test(lines[0])) {
            lines.shift();
            if (lines.length && /^\s*(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1])) lines.pop();
        }
        return lines.join('\n');
    }
    // 元の文字を持たないコードブロック（ほかのアプリから貼り付けたもの）は、表示されている文字から読み取る。
    const code = pre.querySelector('code');
    return (code || pre).textContent.replace(/\u00a0/g, ' ').replace(/\n+$/, '');
}

/// DOM を Markdown に戻す。
function paperToMd(box, head) {
    const out = [];
    // 元の文字のまま返したブロックの行の範囲（`out` と同じ添字）。隣どうしなら、元の空行の数でつなぐ。
    const kept = [];
    for (const node of box.childNodes) {
        // **ブロックの外に、何にも囲まれていない文字がある場合がある。**
        //
        // 空のノートに入力した1文字目は `<p>` で囲まれず、コンテナの直下の
        // テキストノードとして入る（WebKit の動作）。ブロック（`children`）
        // だけを見ると、**入力した文字が保存されない**ため、テキストノードも読み取る。
        // 入力したのに保存されない状態が、いちばん悪いため。
        //
        // ブロックとブロックのあいだの改行や空白は、本文の文字ではないので削除する。
        if (node.nodeType !== 1) {
            if (node.nodeType === 3) {
                const t = edges(node.data);
                if (t) out.push(t);
            }
            continue;
        }
        // **画面の部品（選択画面など）は本文の文字ではない。** 書き戻さない。
        if (node.classList && node.classList.contains('gadget')) continue;
        if (richBlock(node)) {
            // **元の文字をそのまま返す。** 図やコードブロックを解析して
            // 組み直すより、編集させないほうが内容を失わないため。
            //
            // 元の文字を持っていないブロックが1つでもあれば、**書き戻さない**。
            // 空を返すと、そのブロックが何も通知されずに消えるため。消えたことに
            // 気づけるのは、たいてい何回か保存したあとになる。
            if (node.dataset.md === undefined) {
                // どのブロックかを記録する（PAPER.ja.md 六章の戊）。文字に戻せない形が増えたことに
                // 気付く方法は、数えることしか無いため。
                console.warn('文字に戻せないブロック', node.tagName, node.className, node.dataset.line);
                return null;
            }
            out.push(node.dataset.md);
            continue;
        }
        const md = blockToMd(node);
        // 描いた直後と同じ形のブロックは、元の文字を返す。表の区切りの行や箇条書きの続きの行を書き換えないため。
        if (md !== null && md === node.dataset.drawn && node.dataset.src !== undefined) {
            out.push(node.dataset.src);
            kept[out.length - 1] = {
                at: Number(node.dataset.line),
                end: Number(node.dataset.end),
                lines: node.dataset.src.split('\n').length,
            };
            continue;
        }
        if (md !== null) out.push(md);
    }
    // front matter の後ろに空行を1行入れる。新しいノートがその形で作成されるので、
    // ここで詰めると、開いただけのノートが**同期先で差分**になるため。
    let body = '';
    let prev = -1;
    for (let k = 0; k < out.length; k++) {
        if (out[k] === '') continue;
        if (prev >= 0) body += joint(kept[prev], kept[k]);
        body += out[k];
        prev = k;
    }
    body += '\n';
    return head ? '\n' + body : body;
}

/// 2つのブロックのあいだの改行を返す。どちらも元の文字のままで、元の文書でも隣どうしなら、元の空行の数を保つ。
/// 箇条書きの続きの行（`- あ` の次の `  続き`）のように、空行なしで並んでいた行を離さないため。
function joint(a, b) {
    if (!a || !b || b.at !== a.end) return '\n\n';
    return '\n'.repeat(Math.max(1, a.end - a.at - a.lines + 1));
}

/// コードブロックの中の文字を、画面の表示から読み取る（依頼 644）。
///
/// **`textContent` だけでは足りない。** 色を付けたあとのコードブロックは Monaco が組み立てた
/// 状態で、**改行は `<br>`、空白は `&nbsp;`** になっている（`codeOf` のコメントと
/// 同じ理由）。そのまま読み取ると、編集したコードブロックが**1行につながり**、空白がすべて
/// 別の文字（U+00A0）で保存されるため。
///
/// 色を付けていないコードブロック（言語を書いていないもの）はそのままの文字なので、
/// どちらの形でもこの関数を通せば同じ結果になる。
function fenceText(box) {
    let out = '';
    const walk = (n) => {
        for (const kid of n.childNodes) {
            if (kid.nodeType === 3) out += kid.data;
            else if (kid.tagName === 'BR') out += '\n';
            else if (kid.nodeType === 1) walk(kid);
        }
    };
    walk(box);
    return out.replace(/\u00a0/g, ' ').replace(/\n+$/, '');
}

function blockToMd(node, depth = 0) {
    if (node.nodeType === 3) return node.data.trim() ? node.data : null;
    if (node.nodeType !== 1) return null;
    if (node.classList.contains('gadget')) return null;      // 画面の部品は本文の文字ではないため、書き出さない
    const pad = '  '.repeat(depth);
    // 注記は `> [!NOTE]` に戻す。**種類の見出しは内容ではない**ので、
    // 見出しの1行（`.alert-h`）は書き出さず、種類は class から取得し直す。
    if (node.classList.contains('alert')) {
        const kind = [...node.classList].find((c) => c !== 'alert') || 'note';
        const body = [...node.children]
            .filter((c) => !c.classList.contains('alert-h'))
            .map((c) => blockToMd(c))
            .filter((x) => x !== null).join('\n\n');
        // **内容が空なら、種類の行だけを書く。** `>` の行を追加すると、表示画面で入れた直後の
        // 注記（`> [!NOTE]`）が次の保存で `> [!NOTE]⏎>` に変わり、同期先に
        // 差分が1回送られるため。
        if (!body.trim()) return '> [!' + kind.toUpperCase() + ']';
        return ['> [!' + kind.toUpperCase() + ']',
                ...body.split('\n').map((l) => (l ? '> ' + l : '>'))].join('\n');
    }
    switch (node.tagName) {
        case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6': {
            // **文字の無い見出しは書き出さない。** 画面には入力できる形で表示しているが、
            // 文字を入力するまでファイルには書かない（本人が決めた・
            // 総当たりの決めごと 7）。空の `# ` が同期先へ送られないようにするため。
            // 前後の改行と空白は書き出さない。項目を見出しにすると、項目の文字の後ろにある改行
            // （組み立てた HTML のインデント）が見出しの中に入り、空の行が1行増えるため（依頼 775）。
            const t = edges(inlineToMd(node));
            if (!t) return null;
            return '#'.repeat(Number(node.tagName[1])) + ' ' + t;
        }
        case 'UL': case 'OL': {
            // **文字に戻すあいだ、画面には一切触らない。**
            //
            // チェックボックス（`.box`）や入れ子の箇条書きを `remove()` してから読み取り、
            // あとで付け直す方式にすると、付け直し漏れがあった場合に画面からチェックボックスが消え、
            // 次の書き戻しでただの `- やること` になって、チェックが
            // ファイルから消えるため。
            //
            // 参照するだけで済むので、DOM を変更せずに読み取る。
            const rows = [];
            // **開始番号は、書いた人が決めたものを使う。** `3. 4.` と書いた番号付きリストを
            // `1. 2.` に振り直さない（core は `<ol start>` で開始番号を保持している）。
            let n = (Number(node.getAttribute('start')) || 1) - 1;
            for (const li of node.children) {
                if (li.tagName !== 'LI') continue;
                // **文字の無い項目は書き出さない**（入れ子も無い場合）。項目の末尾で
                // Enter を押した直後の `- ` や `- [ ] ` を、文字を入力するまでファイルに
                // 書かないため（本人が決めた・総当たりの決めごと 11）。
                if (!edges(inlineToMd(li)) && !li.querySelector(':scope > ul, :scope > ol')) continue;
                n += 1;
                const mark = li.querySelector(':scope > .box');
                // **書いた記号を、そのまま返す。** `* ` を `- ` に、`1) ` を
                // `1. ` に、`1. 1. 1.` を `1. 2. 3.` に統一しない。どれも
                // 見た目は同じだが、統一すると利用者が書いた行を書き換えることになるため
                // （同期していれば、開くたびに同期先へ差分が送られる）。
                // 記号を保持していない行（前の版で描いた画面・画面の上で作った行）は、
                // 従来どおりの形で書く。
                const was = li.dataset ? li.dataset.mark : '';
                const bullet = was || (node.tagName === 'OL' ? n + '. ' : '- ');
                const done = mark && mark.getAttribute('aria-pressed') === 'true';
                const head = mark
                    ? bullet + '[' + (done ? (li.dataset.box === 'X' ? 'X' : 'x') : ' ') + '] '
                    : bullet;
                rows.push(pad + head + inlineToMd(li).trim());
                // 入れ子の箇条書きは DOM では項目の中にあり、Markdown ではその項目の下の行に書く。
                for (const x of li.children) {
                    if (['UL', 'OL'].includes(x.tagName)) {
                        const inner = blockToMd(x, depth + 1);
                        if (inner !== null) rows.push(inner);
                    }
                }
            }
            return rows.length ? rows.join('\n') : null;
        }
        case 'TABLE': {
            const rows = [...node.querySelectorAll('tr')];
            if (!rows.length) return null;
            const cells = (tr) => [...tr.children]
                .map((c) => inlineToMd(c).trim().replace(/\|/g, '\\|') || '　');
            // **元の区切りの文字があるなら、それを返す。** `:---` と `---` は
            // core の `Align` では同じ値になる（見た目は同じでよい）が、
            // 文字に戻すときに統一すると**利用者が書いた行が書き換わる**ため。
            // 元の文字を保持していない場合（前の版で描いた画面）は、見た目から作る。
            const aligns = [...rows[0].children].map((c) => {
                if (c.dataset && c.dataset.sep) return c.dataset.sep;
                const a = c.getAttribute('style') || '';
                return a.includes('center') ? ':---:' : (a.includes('right') ? '---:' : '---');
            });
            const out = ['| ' + cells(rows[0]).join(' | ') + ' |',
                         '| ' + aligns.join(' | ') + ' |'];
            for (const tr of rows.slice(1)) out.push('| ' + cells(tr).join(' | ') + ' |');
            return out.join('\n');
        }
        case 'PRE': {
            // ここを通るのは2つの場合である。ほかのアプリから貼り付けた HTML（依頼 421）と、
            // **表示画面で編集したコードブロック**（依頼 644）。
            //
            // **内容は `<code>` から取得する。** `node.textContent` だと、コードブロックの中に
            // 置いてある「コピー」ボタン（依頼 614）の文字まで混ざるため。
            const code = node.querySelector(':scope > code');
            const body = fenceText(code || node);
            // **編集していないコードブロックは、読み込んだときの文字をそのまま返す**（依頼 644）。
            //
            // 囲みの記号は `` ``` `` とは限らず `~~~` の場合もあり、組み直すと
            // **編集していないコードブロックが同期先で差分になる**ため
            // （`~~~` で書いたコードブロックが `` ``` `` に変わる）。
            const was = node.dataset.md;
            if (was !== undefined) {
                const lines = was.split('\n');
                const closed = lines.length > 1
                    && /^\s*(`{3,}|~{3,})\s*$/.test(lines[lines.length - 1]);
                if (lines.slice(1, closed ? -1 : undefined).join('\n') === body) return was;
            }
            // 内容に ``` がある場合は、囲みの記号を長くする。短いと途中でコードブロックが閉じるため。
            const fence = '`'.repeat(Math.max(3, ...(body.match(/`+/g) || []).map((x) => x.length + 1)));
            const lang = (code?.className || '').match(/language-([\w+-]+)/)?.[1] || '';
            return fence + lang + '\n' + body + '\n' + fence;
        }
        case 'BLOCKQUOTE':
            return blockLines(node).map((l) => (l ? '> ' + l : '>')).join('\n');
        case 'HR':
            // 書いた形（`---` `***` `___`）をそのまま返す。
            return (node.dataset && node.dataset.mark) || '---';
        case 'BR':
            return null;
        default: {
            const t = edges(inlineToMd(node));
            // **段落の中に入った箇条書きを、失わない。** Chromium の
            // `insertOrderedList` は `<p>` の中に `<ol>` を作ることがあり
            // （`<p><ol><li>…</li></ol></p>`）、`inlineToMd` は箇条書きを読み飛ばす
            // ので、**その行が全体ごと消える**ため（段落で「番号リスト」を押下すると段落が消える）。
            // 中の箇条書きは、別のブロックとして続けて書く。内容を失うよりは、形が少し違うほうがよいため。
            const lists = [...node.children].filter((c) => ['UL', 'OL'].includes(c.tagName))
                .map((c) => blockToMd(c, depth)).filter((x) => x !== null);
            if (!lists.length) return t === '' ? null : pad + t;
            return [...(t === '' ? [] : [pad + t]), ...lists].join('\n\n');
        }
    }
}

function blockLines(node) {
    const out = [];
    let prev = null;
    for (const c of node.children) {
        const md = blockToMd(c);
        if (md === null) continue;
        // **ブロックとブロックのあいだに、必要な場合は空の行（`>`）を入れる**（依頼 778・本人が決めた）。
        // 段落が2つ続く場合は、空の行が無いと1つの段落につながる。一覧のすぐ下の段落は、
        // ほかのアプリ（GitHub・Obsidian）では一覧の項目の続きとして表示される。
        // amber の外で開いても同じ構造に見えるようにするため。
        const list = (n) => ['UL', 'OL'].includes(n.tagName);
        const para = (n) => ['P', 'DIV'].includes(n.tagName);
        if (prev && para(c) && (para(prev) || list(prev))) out.push('');
        out.push(...md.split('\n'));
        prev = c;
    }
    if (!out.length) {
        const t = edges(inlineToMd(node));
        if (t) out.push(t);
    }
    return out;
}

/// 前後の空白を削除する。**全角空白（`　`）は削除しない。** 全角空白はインデントで、利用者が
/// 入力した文字であるため。JavaScript の `trim()` は `　` も削除するので、削除するものを半角の
/// 空白と tab と改行だけに限定する（core の `mark_break` と同じ扱い）。
const edges = (s) => String(s).replace(/^[ \t\n]+/, '').replace(/[ \t\n]+$/, '');

/// 1つのブロックの中を、Markdown の文字に戻す。
///
/// **タグの種類は amber が決めている**（`to_html` が出力するもの）ので、
/// 知らないタグは中身の文字だけを取る。貼り付けで紛れ込んだタグを、記号として
/// 書き出さないため。
function inlineToMd(node) {
    let out = '';
    for (const c of node.childNodes) {
        if (c.nodeType === 3) { out += c.data; continue; }
        if (c.nodeType !== 1) continue;
        // チェックボックスは文字ではなく操作の対象で、行頭の `- [ ] ` として既に書いてあるため読み飛ばす。
        if (c.classList && c.classList.contains('box')) continue;
        // 入れ子の箇条書きは、別のブロックとして書く。
        if (['UL', 'OL'].includes(c.tagName)) continue;
        const inner = inlineToMd(c);
        switch (c.tagName) {
            case 'STRONG': case 'B': out += inner.trim() ? '**' + inner + '**' : ''; break;
            case 'EM': case 'I': out += inner.trim() ? '*' + inner + '*' : ''; break;
            case 'DEL': case 'S': case 'STRIKE': out += inner.trim() ? '~~' + inner + '~~' : ''; break;
            case 'CODE': out += '`' + c.textContent + '`'; break;
            case 'A':
                // **元から何にも囲まれていなかった URL は、そのまま戻す**（依頼 606）。
                // `[https://x](https://x)` に書き換えると、入力していない
                // 記号がファイルに増え、ほかのアプリで開いた利用者には別の文字に
                // 見えるため。リンクとして押下できるようにしただけで、文字は変えない決まりである。
                out += (c.dataset && c.dataset.bare)
                    ? inner
                    : '[' + inner + '](' + (c.getAttribute('href') || '') + ')';
                break;
            // **行末の改行の記号は、そのまま戻す。** 空白2つと `\` はどちらも
            // 「ここで改行」の記号で、amber は改行をそのまま表示するので**見た目は
            // 同じ**だが、利用者が入力した文字なので削除しない（`markdown.rs` の
            // `mark_break` が `data-hard` に記号を保持させている）。
            case 'BR': out += (c.dataset && c.dataset.hard ? c.dataset.hard : '') + '\n'; break;
            case 'IMG': out += ''; break;
            case 'FONT': case 'SPAN': {
                // 色だけは記法に戻し、ほかの書式は文字だけを取る。
                //
                // `execCommand('foreColor')` は `<font color="#rrggbb">` を
                // 置く。`styleWithCSS` を true にすれば `<span style>` になるが、
                // そうすると太字まで `<span>` になって失われるので、この関数で
                // 両方の形を読み取る。
                const raw = (c.getAttribute('color') || '') + ' ' + (c.getAttribute('style') || '');
                const hex = /#[0-9a-f]{6}/i.exec(raw);
                // 太字・斜体を `style` で指定しているタグも、読み取れる範囲で読み取る。
                let t = inner;
                if (/font-weight:\s*(bold|[6-9]00)/i.test(raw) && t.trim()) t = '**' + t + '**';
                if (/font-style:\s*italic/i.test(raw) && t.trim()) t = '*' + t + '*';
                if (/line-through/i.test(raw) && t.trim()) t = '~~' + t + '~~';
                out += hex ? '<span style="color:' + hex[0].toLowerCase() + '">' + t + '</span>' : t;
                break;
            }
            default: out += inner;
        }
    }
    return out;
}

/// セルの行で改行したら、次もセル。**空のセルで押したら、一覧から抜けて通常の段落にする。**
///
/// ここでの「セル」はチェックボックス（`.box`）を指す。
/// 箇条書きと番号付きリストでは、`contenteditable` の初期動作で次の動きになる。Enter を押すと次の行が
/// 同じ形で作られ、何も書かずにもう一度押すと通常の段落に移る。**チェックボックスだけは
/// 初期動作が異なる。** 初期動作はチェックボックスを持たない `<li>` を作るので、利用者はチェックボックスを
/// 追加したつもりでも、作られるのは箇条書きの点になる。
/// 次の行を通常の段落にすると**やることを続けて3つ書けず**、1つ書く
/// たびに書式のボタンの列の「チェックリスト」を押下し直すことになる。そのため、この関数で次の行にもチェックボックスを付ける。
///
/// 揃えるのは形ではなく**操作の感覚**である。3つとも「次の行も同じ形、空なら抜ける」とする。
function checkEnter(li) {
    if (!li) return false;
    if (!li.querySelector(':scope > .box')) return false;
    const list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;

    // チェックボックスだけで文字が無い行では、一覧から抜けて通常の段落にする。**後ろの行は残す**
    // （抜けた位置で一覧を2つに分ける）。削除すると、一覧の途中で Enter を押した利用者が
    // 下の行まで失うため。
    if (!li.textContent.trim()) {
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        const rest = [];
        for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
        list.after(p);
        if (rest.length) {
            const more = document.createElement(list.tagName);
            more.append(...rest);
            p.after(more);
        }
        li.remove();
        if (!list.children.length) list.remove();
        landAt(p, null);
        return true;
    }

    // **行頭で Enter を押したら、上に空のチェックボックスの行を追加する。** 後ろの文字を次の行へ移すと、チェック済みの
    // チェックボックス（`[x]`）が文字の無い行に残り、文字のほうが新しい空のチェックボックスに付く。
    // その結果、保存すると `- [x] やった` が `- [ ] やった` に変わるため。
    // 文字は、元のチェックボックスと同じ行に残す。
    if (atHead(li)) {
        const above = document.createElement('li');
        above.className = 'task';
        putBox(above);
        above.append(document.createElement('br'));
        li.before(above);
        landBackIn(li, 0);
        return true;
    }
    // 行の途中で Enter を押したら、caret より後ろの文字を次のチェックボックスの行へ移す（箇条書きや番号付きリストと同じ）。
    const cut = sel.getRangeAt(0).cloneRange();
    cut.setEndAfter(li.lastChild);
    const tail = cut.extractContents();

    const next = document.createElement('li');
    next.className = 'task';
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'box';
    box.setAttribute('aria-pressed', 'false');
    // **チェックボックスは文字ではなく操作の対象である。** 中に caret が入ると、押下するものが入力する
    // ものに見えるため、編集できないようにする（`armPaper` が描き直しのたびに設定しているのと同じ）。
    box.contentEditable = 'false';
    next.append(box, tail);
    li.after(next);
    landAt(next, box);
    return true;
}

/// 引用と注記の中の空の行で Enter を押下した場合は、**引用・注記の外に新しい行を作成し、caret を移動する**。
///
/// 引用の中で改行すると引用が続くのは初期動作のとおりで、それは正しい。ただし
/// 初期動作には**引用から抜ける方法が無い**（Esc を押しても、下矢印を押しても抜けられない）。
/// 箇条書きも番号付きリストもチェックボックスも「空の行でもう一度押したら抜ける」
/// ので、引用と注記でも同じ操作で抜けられるようにするため。
function quitEnter(node) {
    const box = node?.closest?.('blockquote, .alert');
    if (!box) return false;
    // 引用・注記のブロックの直下の1行を探す。入れ子（引用の中の箇条書き）は初期動作に任せる。
    let line = node.nodeType === 3 ? node.parentElement : node;
    while (line && line.parentElement !== box) line = line.parentElement;
    if (!line || line.classList.contains('alert-h')) return false;
    if (!['P', 'DIV'].includes(line.tagName)) return false;
    // 行に文字がある場合は、引用を続ける（初期動作のまま）。
    if (line.textContent.trim()) return false;

    const p = document.createElement('p');
    p.append(document.createElement('br'));
    // **後ろの行は残す。** 途中で Enter を押した利用者が下の行まで失わないように、
    // その位置でブロックを2つに分ける。
    const rest = [];
    for (let x = line.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    box.after(p);
    if (rest.length) {
        const more = box.cloneNode(false);
        more.removeAttribute('data-line');
        more.removeAttribute('data-md');
        more.removeAttribute('data-drawn');
        more.removeAttribute('data-src');
        more.removeAttribute('data-end');
        // 注記は種類の見出しから始まるので、分けた後ろのブロックにも同じ見出しを付ける。
        const label = box.querySelector(':scope > .alert-h');
        if (label) more.append(label.cloneNode(true));
        more.append(...rest);
        p.after(more);
    }
    line.remove();
    if (!box.querySelector(':scope > p, :scope > div, :scope > ul, :scope > ol')) box.remove();
    landAt(p, null);
    return true;
}

// インデントを深くする・浅くする（Tab / Shift+Tab）

/// いま caret がある「1行」の要素を返す。**ブロックの中の1行まで探す。** 引用の中の
/// 段落では、引用ではなく段落を1行として扱うため。
function lineAt(box) {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !box.contains(n)) return null;
    // 1行として扱うのは、項目・段落・見出し・表のセルである。
    //
    // **引数のコンテナ自身は返さない。** `div` を対象に含めているので、行が見つからない
    // 場所（表のセルの中など）では `#read` が返り、「行が
    // 見つかった」と判定される。その結果、セルの中の Enter が段落の Enter として
    // 処理され、表の中に `<br>` が入るため。
    const line = n.closest('li, p, div, h1, h2, h3, h4, h5, h6, td, th');
    return line && line !== box ? line : null;
}

/// caret が、そのノードの**行頭**にあるかを返す。
///
/// **caret より前に文字が1文字も無いことを確認する。** ノードの先頭の子がチェックボックス（`.box`）の
/// 場合があるので、`anchorOffset === 0` だけでは足りないため。
function atHead(node) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(node);
    try {
        r.setEnd(sel.anchorNode, sel.anchorOffset);
    } catch {
        return false;                    // caret がノードの外にある
    }
    // **チェックボックスの記号は、文字として数えない。** `☑` は操作の見た目で、利用者が入力した文字では
    // ないため。数えると、チェックボックスのある行の行頭が常に「行頭ではない」と判定され、
    // 記号を外すキー入力が動作しない。コピーを作り、チェックボックスを除いてから文字数を数える。
    const bit = r.cloneContents();
    for (const b of bit.querySelectorAll('.box')) b.remove();
    return bit.textContent.length === 0;
}

/// インデントを深くする・浅くする。キー入力を処理した場合は `true` を返す。
///
/// **一覧の中では子リストにし、一覧の外ではインデントにする。** Inkdrop も一覧の中の Tab は
/// 子リストで、外は行のインデントであり、動作の方針は同じである（Inkdrop は記号を表示する画面なので
/// 半角で書ける）。表示画面は記号を表示しないので、インデントには**全角空白**
/// （`　`）を1つ置く。半角の空白と tab は、4つ並ぶと Markdown が
/// コードブロックとして扱うので使えないため。`　` は**通常の文字**で、何段重ねてもコードブロックに
/// ならず、GitHub でも Obsidian でも同じ幅の空白として表示される。
///
/// **見出しでは何も起きない。フォーカスも移動しない。** 見出しにインデントは
/// 無く、フォーカスが表示画面から外れるのは事故であるため（`PAPER.ja.md` 6章の基本方針 1）。
function checkTab(box, back) {
    const line = lineAt(box);
    if (!line) return false;
    if (/^H[1-6]$/.test(line.tagName)) return true;      // キー入力は処理済みとするが、何もしない
    if (line.closest('td, th')) return false;            // 表では、表の操作の処理に任せる
    if (line.tagName === 'LI') return back ? outdent(line) : indent(line);
    return back ? unpad(line) : pad(line);
}

/// 項目を1段深くする。**上に項目が無い場合は、深くしない。**
///
/// Markdown では親の無い入れ子は書けない（`  - あ` だけの一覧は段落になる）
/// ので、一覧の最初の項目は深くできない。何も起きない動作が正しい。
function indent(li) {
    const above = li.previousElementSibling;
    if (!above || above.tagName !== 'LI') return true;
    const list = li.parentElement;
    // 上の項目が既に子リストを持っている場合は、その子リストへ入れる。新しい一覧を
    // 作ると、同じ段に一覧が2つ並ぶため。
    const there = [...above.children].find((x) => ['UL', 'OL'].includes(x.tagName));
    const into = there || document.createElement(list.tagName);
    if (!there) above.append(into);
    const at = caretIn(li);
    into.append(li);
    landBackIn(li, at);
    return true;
}

/// 項目を1段浅くする。**いちばん浅い段の場合は、何もしない。**
function outdent(li) {
    const list = li.parentElement;
    const up = list && list.parentElement;
    if (!up || up.tagName !== 'LI') return true;
    const at = caretIn(li);
    // 下にある兄弟の項目は、この項目の子リストとして一緒に移す。元の位置に残すと
    // 順番が入れ替わるため。
    const rest = [];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    up.after(li);
    if (rest.length) {
        const more = document.createElement(list.tagName);
        more.append(...rest);
        li.append(more);
    }
    if (!list.children.length) list.remove();
    landBackIn(li, at);
    return true;
}

/// 段落のインデントを1つ深くする（全角空白を1つ、先頭に置く）。
function pad(line) {
    const at = caretIn(line);
    line.insertBefore(document.createTextNode('　'), line.firstChild);
    line.normalize();
    landBackIn(line, at + 1);
    return true;
}

/// インデントを1つ外す。**インデントが無い場合は何もしない。**
function unpad(line) {
    const first = line.firstChild;
    if (!first || first.nodeType !== 3 || !first.data.startsWith('　')) return true;
    const at = caretIn(line);
    first.data = first.data.slice(1);
    landBackIn(line, Math.max(0, at - 1));
    return true;
}

/// そのノードの中で、caret が何文字目にあるかを返す。
function caretIn(node) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return 0;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(node);
    r.setEnd(sel.anchorNode, sel.anchorOffset);
    return r.toString().length;
}

/// そのノードの中の、指定した文字数の位置へ caret を戻す。
///
/// **インデントを変えるとノードが別の親へ移る**ので、選択範囲は外れている。そのため文字数で
/// 数えて caret を置き直す（`landAt` は先頭に置くだけで、元の位置には戻らないため）。
function landBackIn(node, at) {
    const walk = document.createTreeWalker(node, 4 /* NodeFilter.SHOW_TEXT */);
    let seen = 0;
    let t;
    while ((t = walk.nextNode())) {
        if (seen + t.data.length >= at) {
            const r = document.createRange();
            r.setStart(t, Math.max(0, at - seen));
            r.collapse(true);
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            return;
        }
        seen += t.data.length;
    }
    landAt(node, null);
}

// 矢印

/// 矢印キーで、編集できないブロックを飛び越える。キー入力を処理した場合は `true` を返す。
///
/// **図やコードブロックの中に caret を置かない**（`PAPER.ja.md` 6章の基本方針 3）。中に
/// 入ると「押下するものが入力するものに見える」ため。2つ続いている場合は、2つとも飛び越える。
///
/// **飛び越えた先に行が無い場合は、caret を置く行を作る。** 図で始まるノートの上に1行
/// 追加する方法を用意するため（末尾には `tailStop` がある）。
function checkArrow(box, dir) {
    const line = lineAt(box);
    if (!line) return false;
    // コンテナの直下のブロックまで親をたどる。飛び越える単位は「行」ではなく「ブロック」のため。
    let here = line;
    while (here && here.parentElement !== box) here = here.parentElement;
    if (!here) return false;

    const back = dir === 'up' || dir === 'left';
    // caret がブロックの端にあるときだけ飛び越える。途中にあるときは、通常どおり1文字ずつ移動する。
    if (back ? !atHead(here) : !atTail(here)) return false;

    let to = back ? here.previousElementSibling : here.nextElementSibling;
    if (!to || !richBlock(to)) return false;        // 隣が編集できないブロックでなければ、初期動作のまま
    while (to && richBlock(to)) to = back ? to.previousElementSibling : to.nextElementSibling;
    if (!to) {
        // 飛び越えた先に行が無いので、その側の端に caret を置ける1行を追加する。
        to = document.createElement('p');
        to.append(document.createElement('br'));
        if (back) box.prepend(to); else box.append(to);
    }
    landBackIn(to, back ? String(to.textContent).length : 0);
    return true;
}

/// caret が、そのノードの**末尾**にあるかを返す（`atHead` の逆）。
function atTail(node) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(node);
    try {
        r.setStart(sel.anchorNode, sel.anchorOffset);
    } catch {
        return false;
    }
    const bit = r.cloneContents();
    for (const b of bit.querySelectorAll('.box')) b.remove();
    return bit.textContent.length === 0;
}

/// 項目の**その項目自身の文字**の末尾に caret があるかを返す（入れ子の一覧は数えない）。
function atOwnTail(li) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.selectNodeContents(li);
    try {
        r.setStart(sel.anchorNode, sel.anchorOffset);
    } catch {
        return false;
    }
    const bit = r.cloneContents();
    for (const b of bit.querySelectorAll('.box, ul, ol')) b.remove();
    // 入れ子の手前の改行（組み立てた HTML のインデント）は、文字として数えない。
    return bit.textContent.trim().length === 0;
}

/// ノートの**先頭**が編集できないブロックなら、その上に caret を置ける1行を追加する。
///
/// `tailStop` と対になる関数である。末尾には `tailStop` がある（表や罫線で終わるノートに caret を
/// 置く行が必要なため・依頼 203）。先頭にも同じ行を置き、**図で始まるノートの上に
/// 1行追加できるようにする**ため。
///
/// **常に置く。** 「caret が近づいたときだけ置く」方法もあるが、増えたり
/// 消えたりする要素は往復の試験で数が合わなくなるため。空のままなら文字に
/// 戻すときに削除されるので、ファイルの内容は変わらない。
function headStop(box) {
    const first = box.firstElementChild;
    if (!first || !richBlock(first)) return;
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    box.prepend(p);
}

// Enter

/// 見出しと表での Enter を処理する。処理した場合は `true` を返す。
///
/// **見出しの次の行は段落にする。** 見出しは1行のもので、見出しが2つ続くことは
/// ほとんど無いため（Word も Docs も Notion も同じ動作）。**見出しの途中で Enter を押しても、
/// 後ろは段落にする**（本人が決めた「大きいままじゃない」）。
/// 初期動作は見出しを2つに分けるが、「見出しの途中で Enter」はたいてい
/// 「見出しを入力し終えて本文に移りたい」のに caret が末尾に無かっただけであり、
/// 見出しが2つになるより、後ろが本文になるほうが直す手間が少ないため。
///
/// **表のセルでの Enter は、下のセルへ移動する。** セルの中に改行は書けない
/// （Markdown の表は1行に1行分を書く）ため。初期動作に任せると、表を壊すか、改行を何も通知せずに
/// 削除するかのどちらかになる。最後の行の場合は、行を1つ追加する。
function checkReturn(box) {
    const line = lineAt(box);
    if (!line) return false;

    const cell = line.closest ? line.closest('td, th') : null;
    if (cell && box.contains(cell)) return nextCell(cell);

    if (!/^H[1-6]$/.test(line.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    // 見出しの先頭で Enter を押したら、上に空の**段落**を追加する。見出しは見出しのまま残す。
    //
    // **初期動作に任せない。** Chromium の初期動作では、見出しの先頭の Enter で
    // **空の見出し**を上に作り（`<h1><br></h1>`）、文字に戻すと `# ` の1行が
    // ファイルに残るため。`PAPER.ja.md` 6章の乙の決まりは
    // 「上に空の段落が1つ入る」なので、この関数で段落を追加する。
    if (atHead(line)) {
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        line.before(p);
        return true;
    }

    // caret より後ろの文字を、新しい段落へ移す（末尾で押した場合は空の段落になる）。
    const cut = sel.getRangeAt(0).cloneRange();
    cut.setEndAfter(line.lastChild || line);
    const tail = cut.extractContents();
    const p = document.createElement('p');
    p.append(tail);
    if (!p.textContent) p.append(document.createElement('br'));
    line.after(p);
    landBackIn(p, 0);
    return true;
}

/// 表の次のセルへ caret を移す。移動先は**下**（同じ列）のセルである。最後の行の場合は行を1つ追加する。
///
/// 表計算アプリはどれも Enter で下のセルへ移動するため。横へ移動するのは Tab（`tableDo` の処理）である。
function nextCell(cell) {
    const row = cell.parentElement;
    const table = cell.closest('table');
    if (!row || !table) return false;
    const at = [...row.children].indexOf(cell);
    const rows = [...table.querySelectorAll('tr')];
    const n = rows.indexOf(row);
    let below = rows[n + 1];
    if (!below) {
        // 最後の行なので、行を1つ追加する。**セルの数は上の行に合わせる**（セルの数が
        // 行ごとに違う表は、GFM では崩れるため）。
        const body = table.querySelector('tbody') || table;
        below = document.createElement('tr');
        for (let i = 0; i < row.children.length; i++) {
            below.append(document.createElement('td'));
        }
        body.append(below);
    }
    const to = below.children[at] || below.children[below.children.length - 1];
    if (to) landBackIn(to, 0);
    return true;
}

/// 引用・注記の中の Enter は、**改行**（`<br>`）を入れる。
///
/// 初期動作は段落を分ける。その場合、引用では文字に戻すときに2つの段落が連続した行にまとめられる
/// のに、注記では `>` の空行が挟まり、同じ種類のブロックなのに動作が異なるため
/// （本人が決めた「引用と同じ（改行）」）。
/// 空の行での Enter は、`quitEnter`（ブロックから抜ける）が先に処理する。
/// 処理した場合は `true` を返す。
function quoteEnter(box) {
    const line = lineAt(box);
    if (!line) return false;
    const wrap = line.closest('blockquote, .alert');
    if (!wrap || !box.contains(wrap)) return false;
    if (line.tagName === 'LI' || /^H[1-6]$/.test(line.tagName)) return false;
    if (!line.textContent.trim()) return false;
    return checkSoftReturn(box);
}

/// 段落の中の改行（`Shift+Enter`）を処理する。
///
/// **Enter は新しい段落、`Shift+Enter` は段落の中の改行とする**（本人が決めた
/// 「圧倒的に案 A」）。Word・Docs・Notion に慣れた利用者が、同じ操作で入力できるため。
/// core は段落の中の1つの改行を改行として表示するので（依頼 384）、
/// ここで入れる `<br>` は Markdown の文字でも改行として残る。
///
/// **見出し・項目の中では、通常の Enter と同じ動作にする。** 見出しと項目は
/// 1行のものであるため。表のセルには改行が書けないので、何も起きない。
function checkSoftReturn(box) {
    const line = lineAt(box);
    if (!line) return false;
    if (line.closest && line.closest('td, th')) return true;   // 処理済みとして、初期動作を止める
    if (line.tagName === 'LI' || /^H[1-6]$/.test(line.tagName)) return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    const r = sel.getRangeAt(0);
    r.deleteContents();
    const br = document.createElement('br');
    r.insertNode(br);
    // **行末に改行を入れた場合は、`<br>` をもう1つ追加する。** `<br>` がノードの最後だと caret の
    // 移動先が無く、caret が前の行の末尾にあるように見えるため（`contenteditable` の
    // よくある問題）。文字に戻すときは**末尾の改行として削除される**ので
    // （`edges`）、ファイルには書き出されない。
    if (!br.nextSibling) br.after(document.createElement('br'));
    const to = document.createRange();
    to.setStartAfter(br);
    to.collapse(true);
    sel.removeAllRanges();
    sel.addRange(to);
    return true;
}

/// コードブロックの中の Enter を処理する（依頼 644）。
///
/// **初期動作はコードブロックを2つに分ける。** `contenteditable` の中で Enter を押すと、
/// ブラウザは現在のブロックを複製して2つにする。段落ではそれが正しいが、
/// コードブロックでは「2行目を書いた」つもりが**コードブロックが2つ**になって表示されるため。
///
/// コードブロックの中では、改行は**通常の改行**として扱い、改行の文字を1つ入れるだけにする。
///
/// **行末で押したときは、改行を2つ入れる。** 1つだけだと `<pre>` の
/// いちばん後ろの改行に caret の移動先が無く、押したのに何も起きていない
/// ように見えるため。ファイルに書き出すときは末尾の改行が削除される（`blockToMd` の
/// `PRE`）ので、余分な空行は残らない。
function checkFenceReturn(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return false;
    let n = sel.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !box.contains(n)) return false;
    const pre = n.closest ? n.closest('pre') : null;
    // 編集できないブロック（図）には、そもそも caret が入らない。仮に caret が入る形に
    // 変わっても、ここでは書き換えない。
    if (!pre || !box.contains(pre) || richBlock(pre)) return false;
    const code = pre.querySelector(':scope > code') || pre;
    const r = sel.getRangeAt(0);
    if (!code.contains(r.startContainer)) return false;
    r.deleteContents();
    const tail = document.createRange();
    tail.setStart(r.endContainer, r.endOffset);
    tail.setEnd(code, code.childNodes.length);
    const after = tail.toString();

    // **空の行で、もう一度 Enter を押したらコードブロックから抜ける**（本人
    // 「改行を2回したら外にでるっていうルールがコードには適用されてなさそう」）。
    //
    // 改行を入れ続けるだけだと、**コードブロックの下へ抜ける方法が無い**ため。
    // コードブロックが最後のブロックだと、その先に何も書けなくなる。箇条書きや引用と同じ操作にする。
    const head = document.createRange();
    head.setStart(code, 0);
    head.setEnd(r.endContainer, r.endOffset);
    if (head.toString().endsWith('\n') && after.replace(/\n+$/, '') === '') {
        // 後ろの空行を削除する。残すと、抜けたあとのコードブロックの末尾に空の1行が残るため。
        tail.deleteContents();
        const n2 = r.endContainer;
        if (n2.nodeType === 3 && r.endOffset > 0 && n2.data[r.endOffset - 1] === '\n') {
            n2.deleteData(r.endOffset - 1, 1);
        }
        const out = document.createElement('p');
        out.append(document.createElement('br'));
        pre.after(out);
        landBackIn(out, 0);
        return true;
    }

    const nl = document.createTextNode(after === '' ? '\n\n' : '\n');
    r.insertNode(nl);
    const to = document.createRange();
    to.setStart(nl, 1);
    to.collapse(true);
    sel.removeAllRanges();
    sel.addRange(to);
    return true;
}

/// 選択したブロックを、コードブロックにする（依頼 644・iPhone 版の書式のボタンの列）。
///
/// **デスクトップ版と同じ結果を出すが、処理の経路が異なる。** デスクトップ版は Markdown の文字
/// （`readSourceEdit`）を組み直して Monaco に戻すが、iPhone 版には Monaco が
/// 無いため、引用や箇条書き（`blockAs`）と同じように、画面のブロックを
/// 直接入れ替える。文字に戻すのは `blockToMd` の `PRE` なので、**書き出される
/// Markdown は同じになる**。
///
/// **ブロック全体を囲む。** 段落の途中だけを選択しても、その段落全体がコードブロックに
/// なる。ブロックの種類を変える操作は、ブロック単位で適用するため。2つ以上の
/// ブロックにまたがって選択した場合は、まとめて1つのコードブロックにする。
///
/// 選択していない場合は、caret のあるブロックの下に空のコードブロックを置く（依頼 618。
/// 内容は空で作る。サンプルの文字を入れると、利用者はそれを削除するところから始めることになるため）。
///
/// Markdown に戻せないブロック（元の文字を持たない図）が含まれていたら、**何もしない**。
/// 囲んだ結果として図が消えるほうが、囲めないより悪いため。
function fenceAs(box) {
    const sel = getSelection();
    const kids = [...box.children];
    const blockOf = (n) => {
        if (n && n.nodeType === 3) n = n.parentNode;
        if (!n || !box.contains(n)) return null;
        while (n && n.parentElement !== box) n = n.parentElement;
        return n;
    };
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    pre.appendChild(code);
    const picked = sel && sel.rangeCount && !sel.isCollapsed && String(sel).trim();
    if (picked) {
        const r = sel.getRangeAt(0);
        const from = blockOf(r.startContainer);
        const to = blockOf(r.endContainer) || from;
        const a = from ? kids.indexOf(from) : -1;
        if (a >= 0) {
            const b = Math.max(a, kids.indexOf(to));
            const parts = kids.slice(a, b + 1)
                .map((n) => (richBlock(n) ? n.dataset.md : blockToMd(n)));
            if (parts.some((t) => t === undefined)) return false;
            code.textContent = parts.filter((t) => t !== null).join('\n\n');
            from.replaceWith(pre);
            for (const n of kids.slice(a + 1, b + 1)) n.remove();
            landInFence(pre);
            return true;
        }
    }
    const at = sel && sel.rangeCount ? blockOf(sel.getRangeAt(0).startContainer) : null;
    // 入力できる行を1つ入れておく。空の `<pre>` には caret を置けないため。
    code.textContent = '\n';
    if (at) at.after(pre);
    else box.appendChild(pre);
    landInFence(pre);
    return true;
}

/// コードブロックの中の先頭に caret を置く。
function landInFence(pre) {
    const code = pre.querySelector('code') || pre;
    const r = document.createRange();
    r.selectNodeContents(code);
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    pre.scrollIntoView({ block: 'nearest' });
}

/// 選択範囲（選択していなければ caret の行）が、指定したタグの中にあるかを返す。
function inside(box, tag) {
    for (const line of pickedLines(box)) {
        const n = line.closest ? line.closest(tag) : null;
        if (!n || !box.contains(n)) return false;
    }
    return true;
}

/// 選択範囲に重なっている「行」の一覧を返す。選択していなければ caret の1行だけを返す。
function pickedLines(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return [];
    const r = sel.getRangeAt(0);
    // 注記のラベル（`.alert-h`）は行として数えない。ラベルは中身ではなく、`> [!NOTE]` を言い換えた表示のため。
    const all = [...box.querySelectorAll('li, p, h1, h2, h3, h4, h5, h6')]
        .filter((n) => !n.classList.contains('alert-h') && r.intersectsNode(n));
    if (all.length) {
        // 入れ子の場合は、いちばん内側の行だけを返す。外側の項目も範囲に重なるため。
        // **ただし、入れ子の一覧を持つ項目は、それ自身も1行として返す**（依頼 775）。入れ子の
        // 項目は別の行で、外側の項目の文字は外側の項目にしか無いため。除くと、すべてを選択して
        // 見出しを押下したときに、入れ子を持つ項目（「ふたつ」）だけが一覧に残る。
        // 外側の項目を返すのは、選択範囲がその項目自身の文字（入れ子の一覧の外）に重なる場合だけとする。
        const own = (n) => !r.collapsed && n.tagName === 'LI' && [...n.childNodes]
            .some((c) => !['UL', 'OL'].includes(c.nodeName) && r.intersectsNode(c) && c.textContent.trim());
        return all.filter((n) => own(n) || !all.some((m) => m !== n && n.contains(m)));
    }
    const one = lineAt(box);
    return one ? [one] : [];
}

/// 選択範囲に重なる、コンテナの直下のブロックを**コードブロックの位置で区切って**返す（依頼 674）。
///
/// 選択範囲がコードブロックに重なっていない場合は `null` を返す。その場合は通常どおり、1回で書式を適用する。
function aroundFences(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const r = sel.getRangeAt(0);
    const hit = [...box.children].filter((n) => r.intersectsNode(n));
    // **表も、コードブロックと同じく区切りにする**（依頼 775）。表の外から中へ選択してボタンを押下すると、
    // `execCommand` が表のセルの文字を段落へ出し、表が2つに分かれて文字が重複するため。
    // 表のセルには見出しも一覧も書けないので、表は変えずに、前後のブロックだけに適用する。
    if (!hit.some(isFence)) return null;
    const runs = [];
    let run = [];
    for (const n of hit) {
        if (isFence(n)) {
            if (run.length) runs.push(run);
            run = [];
        } else {
            run.push(n);
        }
    }
    if (run.length) runs.push(run);
    return runs;
}

/// コードブロックか表かを返す（図のコードブロックも同じ扱いにする。どれも書式を適用する対象ではないため）。
function isFence(n) {
    if (!n || n.nodeType !== 1) return false;
    if (n.tagName === 'PRE' || n.tagName === 'TABLE') return true;
    return n.children.length === 1 && n.firstElementChild.tagName === 'TABLE';
}

/// 指定した一連のブロックだけを選択し直す。
function pickBlocks(list) {
    const r = document.createRange();
    r.setStartBefore(list[0]);
    r.setEndAfter(list[list.length - 1]);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 選択した行の見出しを、段落に戻す（箇条書きの記号を付ける前に実行する）。
function flattenHeads(box) {
    for (const line of pickedLines(box)) {
        if (!/^H[1-6]$/.test(line.tagName)) continue;
        const p = document.createElement('p');
        p.append(...line.childNodes);
        keepMark(line, p);
        line.replaceWith(p);
    }
}

/// 引用・注記のブロックから、選択した行を外に出す。**範囲を選択している場合は、選択したすべての行を出す。**
///
/// **行の順番を変えない。** 途中の行を外に出す場合は、そこでブロックを2つに分ける（`outOf`）。
/// ブロックの前へ移すと、外した行が上の行より前に表示されるため。
/// `tag` に `.alert` を渡すと、注記から外す（依頼 771・本人が決めた「注記の中で引用を押下すると、注記を外す」）。
function unwrapBlock(box, tag) {
    const lines = pickedLines(box);
    for (const line of lines) {
        const wrap = line.closest(tag);
        if (!wrap || !box.contains(wrap)) continue;
        let top = line;
        while (top.parentElement && top.parentElement !== wrap) top = top.parentElement;
        outOf(wrap, top);
    }
    if (lines[0]) landBackIn(lines[0], 0);
    return true;
}

/// 引用・注記のブロックの直下の要素 `top` を、ブロックの外（すぐ後ろ）へ出す。
///
/// `top` より下の要素は、同じ種類の新しいブロックに入れて `top` の後ろに置く（注記ならラベルも付ける）。
/// 中身が無くなったブロック（ラベルだけの注記を含む）は削除する。ラベルだけの注記が残ると、
/// `> [!NOTE]` だけの行がファイルに残るため。
function outOf(wrap, top) {
    const rest = [];
    for (let x = top.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    wrap.after(top);
    if (rest.length) {
        const more = wrap.cloneNode(false);
        more.removeAttribute('data-line');
        more.removeAttribute('data-md');
        more.removeAttribute('data-drawn');
        more.removeAttribute('data-src');
        more.removeAttribute('data-end');
        const label = wrap.querySelector(':scope > .alert-h');
        if (label) more.append(label.cloneNode(true));
        more.append(...rest);
        top.after(more);
    }
    if (![...wrap.children].some((c) => !c.classList.contains('alert-h'))) wrap.remove();
}

/// 一覧から、選択した項目を出して段落にする。**行頭の Backspace と同じ分け方**
/// （`unlist`）をする。一覧はその位置で2つに分かれ、下の項目も入れ子も残る。
function unwrapList(box) {
    const lines = pickedLines(box).filter((n) => n.tagName === 'LI');
    let last = null;
    for (const li of lines) {
        if (unlist(li)) last = li;
    }
    // `unlist` が caret を置くので、ここでは caret を置かない。
    return !!last || true;
}

/// 1行を、通常の段落にする（項目なら記号を外し、見出しなら `#` を外す）。
///
/// **1行は、見出しか項目のどちらか一つとする。** 項目の行を見出しにするときは、
/// 先に箇条書きの記号を外す（`PAPER.ja.md` 6章の丙・本人が決めた「点付きが見出しに
/// なっても驚かない」）。`formatBlock` を項目にそのまま適用すると、Chromium は
/// 一覧を分けて**空の見出しと空の項目を作り、文字を削除する**ため
/// （一覧の行で「見出し」を押下すると文字が消える）。
function lineToPara(box) {
    for (const line of pickedLines(box)) {
        if (line.tagName === 'LI') unlist(line);
    }
}

/// `execCommand` が段落の中に作ってしまった一覧を、外へ出す。
///
/// Chromium の `insertOrderedList` は、隣に一覧が無い段落では
/// `<p><ol><li>…</li></ol></p>` を作る（`<ul>` も同じ）。段落の中の一覧は
/// 文字に戻す処理が扱わないので、**その行が全体ごと消える**ため。外側の段落を外して、一覧を
/// 独立したブロックにする。元の行の属性（行番号など）は一覧へ引き継ぐ。
function tidyLists(box) {
    for (const wrap of [...box.querySelectorAll(':scope > p, :scope > div, :scope > h1, :scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')]) {
        // **注記は対象にしない。** 注記（`<div class="alert">`）の中の一覧は正しい形で、外へ出すと
        // 注記の中の項目が注記の外へ移るため（依頼 775）。
        if (wrap.classList.contains('alert')) continue;
        const lists = [...wrap.children].filter((c) => ['UL', 'OL'].includes(c.tagName));
        if (!lists.length) continue;
        // 一覧のほかに文字が無い場合は、外側の段落だけを外す。文字がある場合は、文字を段落に
        // 残して一覧を後ろに出す。
        for (const list of lists) keepMark(wrap, list);
        const rest = [...wrap.childNodes].filter((c) => !lists.includes(c));
        const text = rest.map((c) => c.textContent).join('').trim();
        if (text) {
            wrap.after(...lists);
        } else {
            wrap.replaceWith(...lists);
        }
    }
}

/// ボタンの対象にする行の一覧を返す（依頼 775・776）。選択していない場合は caret のある1行だけを返す。
///
/// **段落の中の改行（`<br>`）で区切った行は、それぞれ別の行として扱う。** 引用の2行は1つの段落で、
/// 2行目は `<br>` の後ろにある。段落ごと変えると、1行目で見出しを押下したときに2行が
/// 1行につながり、2行目で押下したときには何も起きないため（総当たりで見つかった）。
/// 対象の行だけを別の段落に分けてから返す。表のセルとコードブロックの中の行は返さない
/// （表のセルには見出しも一覧も書けず、コードブロックは書式を付ける対象ではないため）。
function targets(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return [];
    const r = sel.getRangeAt(0).cloneRange();
    const lines = pickedLines(box).filter((l) => !l.closest('td, th, pre'));
    const out = [];
    for (const line of lines) {
        if (!['P', 'DIV'].includes(line.tagName) || !line.querySelector(':scope > br')) { out.push(line); continue; }
        const parts = splitBr(line, r);
        if (parts.length !== 1 || parts[0] !== line || !line.querySelector(':scope > br')) out.split = true;
        out.push(...parts);
    }
    return out;
}

/// 段落を `<br>` の位置で分け、範囲 `r` に重なる行の要素を返す。重なる行が無ければ分けない。
///
/// **重ならない行は分けない。** 隣り合う重ならない行は、`<br>` でつないだ1つの段落のまま残す。
/// 分けると、押下していない行のあいだに空の行（`>`）が入り、段落が増えるため。
/// caret を置き直す。要素を移すと、選択範囲の端が移した要素の外へずれるため。
function splitBr(line, r) {
    const groups = [[]];
    for (const k of [...line.childNodes]) {
        if (k.nodeName === 'BR') groups.push([]);
        else groups[groups.length - 1].push(k);
    }
    // 末尾の `<br>`（caret を置くために入れたもの）の後ろは、行ではない。
    while (groups.length > 1 && !groups[groups.length - 1].some((n) => n.textContent.trim())) groups.pop();
    if (groups.length < 2) return [line];
    const span = (g) => {
        const s = document.createRange();
        s.setStartBefore(g[0]);
        s.setEndAfter(g[g.length - 1]);
        return s;
    };
    // 選択範囲が無い場合は、caret のある行だけを対象にする。
    const hit = groups.map((g) => g.length > 0 && (r.collapsed
        ? span(g).isPointInRange(r.startContainer, r.startOffset)
        : g.some((n) => r.intersectsNode(n))));
    if (!hit.some(Boolean)) return [line];
    if (r.collapsed) hit.forEach((h, i) => { if (h && hit.indexOf(true) !== i) hit[i] = false; });
    // caret の位置を、行の中の文字数で控える。
    let at = -1;
    let which = -1;
    groups.forEach((g, i) => {
        if (which >= 0 || !g.length || !span(g).isPointInRange(r.startContainer, r.startOffset)) return;
        const head = document.createRange();
        head.setStartBefore(g[0]);
        head.setEnd(r.startContainer, r.startOffset);
        which = i;
        at = head.toString().length;
    });
    // 分ける単位を作る。対象の行は1行ずつ、対象でない行は続いているものをまとめる。
    const parts = [];
    groups.forEach((g, i) => {
        const last = parts[parts.length - 1];
        if (!hit[i] && last && !last.hit) last.groups.push(g);
        else parts.push({ hit: hit[i], groups: [g], from: i });
    });
    if (parts.length < 2) return [line];
    for (const n of [...line.childNodes]) n.remove();
    const nodes = parts.map((part, i) => {
        const p = i === 0 ? line : document.createElement(line.tagName);
        part.groups.forEach((g, k) => {
            if (k > 0) p.append(document.createElement('br'));
            p.append(...g);
        });
        if (!p.childNodes.length) p.append(document.createElement('br'));
        return p;
    });
    let prev = line;
    for (const p of nodes.slice(1)) { prev.after(p); prev = p; }
    if (which >= 0) {
        const k = parts.findIndex((part) => part.from <= which && which < part.from + part.groups.length);
        const before = parts[k].groups.slice(0, which - parts[k].from).reduce((n, g) => n + g.reduce((m, x) => m + x.textContent.length, 0), 0);
        landBackIn(nodes[k], before + at);
    }
    return nodes.filter((_, i) => parts[i].hit);
}

/// 先頭の全角空白（インデント）を外す。見出しと項目にはインデントを付けないため（総当たりの決まり 9）。
function dropPad(n) {
    let first = n.firstChild;
    if (first && first.classList && first.classList.contains('box')) first = first.nextSibling;
    if (first && first.nodeType === 3) first.data = first.data.replace(/^　+/, '');
}

/// 段落・見出しを、一覧の1項目にする（DOM を直接組み替える）。作った項目を返す。
function toItem(line, tag) {
    const p = /^H[1-6]$/.test(line.tagName) ? toPara(line) : line;
    dropPad(p);
    const list = document.createElement(tag);
    keepMark(p, list);
    const li = document.createElement('li');
    li.append(...p.childNodes);
    if (!li.childNodes.length) li.append(document.createElement('br'));
    list.append(li);
    p.replaceWith(list);
    return li;
}

/// 隣り合う同じ種類の一覧を、1つにまとめる。**まとめるのは、どちらにも `items` の項目がある場合だけ**とする。
///
/// 1項目ずつ組み替えると、番号リストの2項目が `1. 一番⏎⏎- 二番` のように空行で離れた
/// 2つの一覧になるため（総当たりで見つかった）。利用者が空行で分けていた一覧は、まとめない。
function joinLists(items) {
    const lists = [...new Set(items.map((li) => li.parentElement).filter(Boolean))];
    for (const list of lists) {
        if (!list.isConnected) continue;
        let next = list.nextElementSibling;
        while (next && next.tagName === list.tagName && [...next.children].some((li) => items.includes(li))) {
            list.append(...next.children);
            next.remove();
            next = list.nextElementSibling;
        }
    }
}

/// `a` の先頭から `b` の末尾までを選択する。続けて同じボタンを押下したときに、同じ行が対象になるようにするため。
function pickRange(a, b) {
    if (!a || !b || !a.isConnected || !b.isConnected) return;
    const r = document.createRange();
    r.selectNodeContents(a);
    r.setEnd(b, b.childNodes.length);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 複数の行を、まとめて同じ種類にする（依頼 775）。**`execCommand` を使わず、DOM を直接組み替える。**
///
/// `execCommand` を複数のブロックにまたがる選択範囲に使うと、ブロックの組み合わせによって一部の
/// ブロックにしか適用されず、段落が2つから1つにつながるため（総当たりで見つかった。すべてを選択して見出しを
/// 押下すると「- ふたつ」だけが一覧に残り、2つの段落が1つになっていた）。1行ずつ同じ処理を適用する。
function linesAs(box, what, lines) {
    if (what === 'ul' || what === 'ol') {
        const tag = what.toUpperCase();
        if (lines.every((l) => l.tagName === 'LI' && l.parentElement.tagName === tag)) {
            const ps = lines.map((li) => unlist(li));
            pickRange(ps[0], ps[ps.length - 1]);
            return true;
        }
        const items = lines.map((l) => {
            if (l.tagName !== 'LI') return toItem(l, tag);
            if (l.parentElement.tagName !== tag) switchItem(l, tag);
            return l;
        });
        joinLists(items);
        pickRange(items[0], items[items.length - 1]);
        return true;
    }
    if (what === 'blockquote') {
        // 引用・注記の中の行はそのままにし、それ以外の行を段落にしてから引用にする。
        // 隣り合うブロックは1つの引用にまとめる（段落ごとに引用の記号が付く）。
        const blocks = [];
        for (const l of lines) {
            const q = l.closest('blockquote, .alert');
            if (q && box.contains(q)) continue;
            blocks.push(l.tagName === 'LI' ? unlist(l) : (/^H[1-6]$/.test(l.tagName) ? toPara(l) : l));
        }
        let group = [];
        const flush = () => {
            if (!group.length) return;
            const q = document.createElement('blockquote');
            group[0].before(q);
            q.append(...group);
            group = [];
        };
        for (const b of blocks) {
            if (group.length && group[group.length - 1].nextElementSibling !== b) flush();
            group.push(b);
        }
        flush();
        if (blocks.length) pickRange(blocks[0], blocks[blocks.length - 1]);
        return true;
    }
    const out = lines.map((l) => {
        const p = l.tagName === 'LI' ? unlist(l) : l;
        if (what === 'p') return /^H[1-6]$/.test(p.tagName) ? toPara(p) : p;
        dropPad(p);
        const h = document.createElement(what);
        h.append(...p.childNodes);
        if (!h.childNodes.length) h.append(document.createElement('br'));
        keepMark(p, h);
        p.replaceWith(h);
        return h;
    });
    pickRange(out[0], out[out.length - 1]);
    return true;
}

/// ブロックの種類を変える（見出し・箇条書き・番号付きリスト・引用）。**デスクトップ版と iPhone 版で同じ関数を使う。**
///
/// 決まり（`PAPER.ja.md` 6章の丙）はすべてここに実装する:
///   - 同じボタンで、付ける操作と外す操作をする（中で押したら外れる）
///   - 1行は、見出しか項目のどちらか一つ（箇条書きの記号を付ける前に見出しを段落に戻し、
///     見出しにする前に箇条書きの記号を外す）
///   - **表のセルの中では、一覧にしない。** Markdown の表のセルに一覧は
///     書けず、`insertOrderedList` はセルの文字を消すため。
///     その場合は何もせずに `false` を返す
///   - 注記の中で「引用」を押下すると、注記を外して普通の段落にする（依頼 771）
///   - 複数の行を選択した場合は、選択したすべての行に同じ処理を適用する（依頼 775）
function blockAs(box, what) {
    // **コードブロックと表はそのままにし、段落だけに書式を適用する**（依頼 674・775・本人が決めた）。
    //
    // `execCommand` は選択範囲全体を組み替えるので、コードブロックをまたいで選択すると
    // **中のコードが行内コードに変わり、空のコードブロックが残る**ため。引用では、
    // コードブロックの前後の段落が消える（総当たりの決めごと 丙。範囲を選択して削除する
    // 場合を除き、編集できないブロックは変わらないという決まり）。太字や斜体と同じく、コードブロックを変更せずに処理する。
    //
    // コードブロックと表の位置で区切って、前後のブロックに**それぞれ適用する**。
    const runs = aroundFences(box);
    if (runs) {
        let did = false;
        for (const run of runs) {
            pickBlocks(run);
            if (blockAs(box, what)) did = true;
        }
        // コードブロックだけを選択している場合は、何も起きない動作が正しい（操作を拒否したわけではない）。
        return runs.length ? did : true;
    }
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    const cell = n && n.closest ? n.closest('td, th') : null;
    if (cell && box.contains(cell)) return false;
    const cmd = (name, arg) => {
        try { document.execCommand(name, false, arg); } catch { /* 試験用の簡易な DOM には execCommand が無いため */ }
    };
    // **外す場合は、行を分けない。** 引用の中の段落で「引用」を押下すると、その段落が全体ごと外れる（丙）。
    if (what === 'ul' || what === 'ol') {
        if (inside(box, what.toUpperCase())) { unwrapList(box); return true; }
    }
    if (what === 'blockquote') {
        if (inside(box, 'blockquote')) { unwrapBlock(box, 'blockquote'); return true; }
        if (inside(box, '.alert')) { unwrapBlock(box, '.alert'); return true; }
    }
    const raw = pickedLines(box).filter((l) => !l.closest('td, th, pre'));
    // 引用にする場合は、行を分けない。引用の中の行はそのまま残すので、分ける必要が無いため。
    const lines = what === 'blockquote' ? raw : targets(box);
    if (!lines.length) return true;
    // **複数の行と、`<br>` で分けた行は、DOM を直接組み替える**（依頼 775・776）。1行だけの場合は従来どおり
    // `execCommand` を使う。隣の一覧に続ける動作（段落の下に一覧があれば、その一覧の続きになる）は、
    // `execCommand` の動作で、総当たりで確認済みのため。
    if (lines.length > 1 || lines.split || raw.length > 1) return linesAs(box, what, lines);
    // 1行だけの選択範囲は、その行の中だけにする。注記のラベルまで選択していると、`execCommand` がラベルの段落まで変えるため。
    if (sel && sel.rangeCount && !sel.isCollapsed) {
        const r = document.createRange();
        r.selectNodeContents(lines[0]);
        sel.removeAllRanges();
        sel.addRange(r);
    }
    if (what === 'ul' || what === 'ol') {
        // 別の種類の一覧の項目なら、**その1行だけ種類を変える**（本人が決めた）。
        const items = pickedLines(box).filter((l) => l.tagName === 'LI');
        if (items.length) {
            for (const li of items) switchItem(li, what.toUpperCase());
            return true;
        }
        flattenHeads(box);
        cmd(what === 'ul' ? 'insertUnorderedList' : 'insertOrderedList');
        tidyLists(box);
        // インデントを外す。項目にはインデントを付けないため（本人が決めた・総当たりの決めごと 9）。
        for (const li of pickedLines(box).filter((l) => l.tagName === 'LI')) dropPad(li);
        return true;
    }
    if (what === 'blockquote') {
        // 項目の行は、段落にしてから引用にする（一覧はその位置で分かれる・本人が決めた）。
        lineToPara(box);
        cmd('formatBlock', 'blockquote');
        return true;
    }
    if (/^h[1-6]$/.test(what) || what === 'p') {
        lineToPara(box);
        // 見出しにはインデントを付けないため、項目と同じく外す（総当たりの決めごと 9 と同じ理由）。
        if (what !== 'p') {
            for (const l of pickedLines(box)) dropPad(l);
        }
        cmd('formatBlock', what);
        return true;
    }
    cmd('formatBlock', what);
    return true;
}

/// いま見出しにしている深さを返す（見出しでなければ `0`）。**caret のある行で判定する。**
///
/// ブロックで判定すると、引用の中の見出し（`> # 見出し`）では引用のブロックを見るので、何回押下しても
/// `#` から深くならないため（依頼 776）。
function headNow(box) {
    const line = pickedLines(box).find((l) => !l.closest('td, th, pre'));
    return line && /^H[1-6]$/.test(line.tagName) ? Number(line.tagName[1]) : 0;
}

/// 「見出し」を押下するたびに見出しのレベルを1つ深くする。編集画面と同じ動作である（`#` → `##` → `###` → 無し）。
function readHeading() {
    const now = headNow(el('read'));
    readBlockAs(now >= 3 ? 'p' : 'h' + (now + 1));
}

// 選択して削除する

/// 選択範囲を削除するとき、表を壊さないように処理する。処理した場合は `true` を返す。
///
/// **セルの数を変える操作は、表の編集機能だけで行う。** `blockToMd` は行ごとにセルを
/// 数えて書くので、**列の数が行ごとに違う表は GFM で崩れる**ため。`contenteditable`
/// の初期動作は、セルをまたぐ選択範囲を削除するときに、セルや行そのものを削除したりつなげたり
/// する。そのため表計算アプリの Delete と同じく、**セルの内容を空にして、セルは残す。**
///
/// **表の外から中へまたがる選択範囲では、表の外は削除し、表の中は選択したセルを空にする**
/// （依頼 770・本人が決めた）。Backspace・Delete・文字の入力・Enter のどれで削除しても、
/// 同じ結果にするため。表の形（行と列の数）は変えない。
function checkCut(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    const r = sel.getRangeAt(0);
    const from = cellOf(r.startContainer, box);
    const to = cellOf(r.endContainer, box);
    if (!from && !to) return false;                 // 表に関係しない選択範囲
    if (!from || !to || from.closest('table') !== to.closest('table')) return cutAcross(box, r, from, to);
    if (from === to) return false;                  // 1つのセルの中は、初期動作のまま
    // セルをまたいでいるので、セルの内容だけを空にする。
    const cells = [...from.closest('table').querySelectorAll('th, td')];
    const a = cells.indexOf(from);
    const b = cells.indexOf(to);
    for (const c of cells.slice(Math.min(a, b), Math.max(a, b) + 1)) c.textContent = '';
    landBackIn(from, 0);
    return true;
}

/// 選択範囲が、1つの表の2つ以上のセルにまたがっているかを返す。
function cellSpan(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    const r = sel.getRangeAt(0);
    const from = cellOf(r.startContainer, box);
    const to = cellOf(r.endContainer, box);
    return !!from && !!to && from !== to && from.closest('table') === to.closest('table');
}

/// 表の内外にまたがる選択範囲を削除する（依頼 770）。**表の外の部分は削除し、表の中の部分はセルを空にする。**
///
/// 始まりが表の中なら、そのセルから表の最後のセルまでを空にする。終わりが表の中なら、表の最初のセルから
/// そのセルまでを空にする。表そのものは残すので、表の形は変わらない。caret は選択範囲の始まりに置く。
function cutAcross(box, r, from, to) {
    const tableOf = (cell) => {
        let t = cell.closest('table');
        while (t.parentElement && t.parentElement !== box && t.parentElement.children.length === 1) t = t.parentElement;
        return t;
    };
    const out = document.createRange();
    out.setStart(r.startContainer, r.startOffset);
    out.setEnd(r.endContainer, r.endOffset);
    if (from) {
        const cells = [...from.closest('table').querySelectorAll('th, td')];
        for (const c of cells.slice(cells.indexOf(from))) c.textContent = '';
        out.setStartAfter(tableOf(from));
    }
    if (to) {
        const cells = [...to.closest('table').querySelectorAll('th, td')];
        for (const c of cells.slice(0, cells.indexOf(to) + 1)) c.textContent = '';
        out.setEndBefore(tableOf(to));
    }
    // caret は、始まりが表の中ならそのセルに置き、表の外なら削除した位置に置く（`cutLines` が置く）。
    if (!out.collapsed) cutLines(box, out);
    if (from) landBackIn(from, 0);
    return true;
}

/// 段落の先頭で `#`〜`######` か `- [ ]` のあとに空白を入力したら、その場で見出しとチェック項目の形にする
/// （PAPER.ja.md 六章の己・依頼 805）。形にした場合は `true` を返す。
///
/// 対象はこの2つだけとする。`- ` や `**` も形にすると、`2*3` のように記号を文字として書く人の入力が変わるため。
/// 見出しとチェック項目は、書式のボタンと同じ関数（`blockAs`・`checkLine`）で作る。
function shapeNow(box, ch) {
    if (ch !== ' ') return false;
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const n = sel.anchorNode;
    const at = n && n.nodeType === 3 ? n.parentElement : n;
    const p = at && at.closest ? at.closest('p') : null;
    if (!p || p.parentElement !== box) return false;
    const r = sel.getRangeAt(0).cloneRange();
    r.setStart(p, 0);
    const mark = r.toString();
    const head = /^#{1,6}$/.test(mark) ? mark.length : 0;
    if (!head && mark !== '- [ ]') return false;
    r.deleteContents();
    if (!p.textContent.length && !p.querySelector('br')) p.append(document.createElement('br'));
    const c = document.createRange();
    c.setStart(p, 0);
    c.collapse(true);
    sel.removeAllRanges();
    sel.addRange(c);
    if (head) blockAs(box, 'h' + head); else checkLine(box);
    return true;
}

/// caret の位置に文字を入れる。**入れ子の一覧だけを持つ空の項目では、文字を自分で項目に入れる。**
///
/// その位置で `execCommand('insertText')` を実行すると、ブラウザが caret を入れ子の項目の先頭へ移し、
/// 文字が入れ子の項目に入るため。選択した範囲を削除して項目が空になった場合に、この位置になる（`cutLines`）。
function typeIn(text) {
    const sel = getSelection();
    const r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    const node = r && r.collapsed ? r.startContainer : null;
    const li = node ? (node.nodeType === 3 ? node.parentElement : node).closest('li') : null;
    const subs = li ? [...li.children].filter((n) => ['UL', 'OL'].includes(n.tagName)) : [];
    const own = li ? [...li.childNodes].filter((n) => !subs.includes(n)) : [];
    // HTML の整形で入った改行だけの文字ノードは、文字として数えない。
    if (subs.length && !own.some((n) => n.textContent.replace(/\n/g, '').length) && !subs.some((l) => l.contains(node))) {
        // 空の文字ノードと `<br>` を外し、入れ子の一覧の前に文字を入れる。
        for (const n of own) if (n.nodeType === 3 || n.nodeName === 'BR') n.remove();
        const t = document.createTextNode(text);
        li.insertBefore(t, subs[0]);
        const at = document.createRange();
        at.setStart(t, t.data.length);
        at.collapse(true);
        sel.removeAllRanges();
        sel.addRange(at);
        // `execCommand` と同じく input のイベントを出す。出さないと、絵文字のパネルから入れた場合に
        // 変更が保存の処理に伝わらないため。
        const box = li.closest('[contenteditable="true"]');
        if (box) box.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
        return;
    }
    document.execCommand('insertText', false, text);
}

/// 範囲を選択した状態で、Backspace・Delete・文字の入力・貼り付け・絵文字・Enter を実行する前に、
/// **選択した範囲を削除する**（依頼 770）。削除した場合は `true` を返し、caret は削除した位置に置く。
///
/// **どの操作でも、同じ削除のしかたにする。** ブラウザの既定の動作に任せると、項目を2つ選択して
/// 文字を入力した場合だけ空の項目が1つ残り、Enter では選択した文字が削除されずに見出しの記号だけが外れ、
/// 表のセルを選択して入力すると表の行が1行消えた（総当たりで見つかった）。
/// 1つの行の中の選択範囲は、ブラウザの既定の動作に任せる（`false` を返す）。
function cutSpan(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return false;
    if (checkCut(box)) return true;
    const r = sel.getRangeAt(0).cloneRange();
    const a = lineFor(box, r.startContainer, r.startOffset, false);
    const b = lineFor(box, r.endContainer, r.endOffset, true);
    // 両端が同じ行にある場合（行の無い場所、たとえば1つのセルの中も含む）は、ブラウザの既定の動作に任せる。
    if (a === b) return false;
    if (a && r.startContainer === box) r.setStart(a, 0);
    if (b && r.endContainer === box) r.setEnd(b, b.childNodes.length);
    cutLines(box, r);
    return true;
}

/// 範囲の端がある行（項目・段落・見出し・コードブロック）を返す。端がコンテナそのものにある場合
/// （すべてを選択した場合）は、その位置の最初か最後の行を返す。
function lineFor(box, node, offset, end) {
    const pick = 'li, p:not(.alert-h), h1, h2, h3, h4, h5, h6, pre';
    if (node === box) {
        // ブロックとブロックのあいだの改行の文字と、行を持たないブロック（図など）は飛ばす。
        const kids = [...box.childNodes];
        const order = end ? kids.slice(0, offset).reverse() : kids.slice(offset);
        for (const kid of order) {
            if (kid.nodeType !== 1) continue;
            const all = kid.matches(pick) ? [kid] : [...kid.querySelectorAll(pick)];
            if (all.length) return end ? all[all.length - 1] : all[0];
        }
        return null;
    }
    let n = node.nodeType === 3 ? node.parentElement : node;
    const line = n && n.closest ? n.closest(pick) : null;
    return line && box.contains(line) && line !== box ? line : null;
}

/// 範囲 `r` を削除し、**最後の行の残りを最初の行につなげる**。最初の行の種類を残す（見出しから
/// 選択すれば見出しになる）。最後の行が入れ子の一覧を持つ場合は、入れ子を残す（最初の行が項目なら
/// その項目の入れ子にし、そうでなければ同じ一覧に並べる）。範囲に含まれるブロックは、編集できない
/// ブロックも削除する（基本方針 2）。
function cutLines(box, r) {
    const a = lineFor(box, r.startContainer, r.startOffset, false);
    const b = lineFor(box, r.endContainer, r.endOffset, true);
    // caret を戻す位置として、最初の行の中で残る文字の数を控える。削除したあとの範囲は、
    // 最初の行の外（ブロックとブロックのあいだ）に移ることがあるため。
    let keep = -1;
    if (a && a.contains(r.startContainer)) {
        const head = document.createRange();
        head.selectNodeContents(a);
        head.setEnd(r.startContainer, r.startOffset);
        keep = head.toString().length;
    }
    r.deleteContents();
    // **コードブロックの行は、つなげない。** コードブロックに入れた文字は `<code>` の外に入り、
    // `blockToMd` は `<code>` の中しか読まないため、画面には表示されているのに保存されない。
    const pre = (n) => n && n.tagName === 'PRE';
    if (a && b && a !== b && !pre(a) && !pre(b) && a.isConnected && b.isConnected && !a.contains(b) && !b.contains(a)) {
        const sub = (n) => n.nodeType === 1 && ['UL', 'OL'].includes(n.tagName);
        const own = [...b.childNodes].filter((n) => !sub(n) && !(n.classList && n.classList.contains('box')));
        const nested = [...b.childNodes].filter(sub);
        const before = a.tagName === 'LI' ? [...a.children].find(sub) || null : null;
        // 空の行に置いた `<br>` は、文字をつなげる前に外す。残すと、つなげた文字の前で改行されるため。
        if (own.some((n) => n.textContent.length)) {
            for (const x of [...a.childNodes]) if (x.nodeName === 'BR' && !x.nextSibling) x.remove();
        }
        for (const n of own) {
            if (n.nodeName === 'BR' && !n.nextSibling && a.textContent.length) continue;
            a.insertBefore(n, before);
        }
        let up = b.parentElement;
        if (nested.length && a.tagName === 'LI') {
            for (const l of nested) a.append(l);
            b.remove();
        } else if (nested.length && b.tagName === 'LI') {
            b.replaceWith(...nested.flatMap((l) => [...l.children]));
        } else {
            b.remove();
        }
        // 中身が無くなった入れ物（一覧・引用・注記）を削除する。
        while (up && up !== box && up.isConnected
            && ![...up.children].some((c) => !c.classList.contains('alert-h'))) {
            const next = up.parentElement;
            up.remove();
            up = next;
        }
    }
    if (a && a.isConnected && !a.textContent && !a.querySelector('br')) a.append(document.createElement('br'));
    // **最初の行が入れ子の一覧だけを持つ空の項目になった場合は、入れ子の前に caret を置く。**
    // `landBackIn` は入れ子の文字まで数えるため、入れ子の項目の先頭に caret が置かれ、
    // 続けて入力した文字が入れ子の項目に入るため。
    const subs = a && a.isConnected && a.tagName === 'LI'
        ? [...a.children].filter((n) => ['UL', 'OL'].includes(n.tagName)) : [];
    if (subs.length && ![...a.childNodes].some((n) => !subs.includes(n) && n.textContent.replace(/\n/g, '').length)) {
        let br = [...a.childNodes].find((n) => n.nodeName === 'BR');
        if (!br) {
            br = document.createElement('br');
            a.insertBefore(br, subs[0]);
        }
        const at = document.createRange();
        at.setStartBefore(br);
        at.collapse(true);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(at);
        return;
    }
    if (a && a.isConnected && keep >= 0) {
        landBackIn(a, keep);
        return;
    }
    const sel = getSelection();
    const at = document.createRange();
    at.setStart(r.startContainer, r.startOffset);
    at.collapse(true);
    sel.removeAllRanges();
    sel.addRange(at);
}

/// そのノードが入っている表のセルを返す（コンテナの中にあるセルだけ）。
function cellOf(node, box) {
    let n = node && node.nodeType === 3 ? node.parentElement : node;
    const cell = n && n.closest ? n.closest('td, th') : null;
    return cell && box.contains(cell) ? cell : null;
}

// 行頭の Backspace

/// **行頭の Backspace は、その行の記号を1つ外す。**
///
/// `PAPER.ja.md` 6章の基本方針 1 のとおり、画面の上の1回のキー入力は、文字の上の1つの記号に
/// 対応させる。初期動作に任せると、途中の項目は**前の項目とつながる**ため（チェックボックスが1つ
/// 何も通知されずに消え、2つの「やること」が1行になる）。どの位置の項目でも
/// 同じ結果にならないと、利用者はキーを押すたびに結果を確認することになる。
///
/// 外す記号が無くなったら、Backspace は文字を削除するキーに戻る（`false` を返す）。
/// 処理した場合は `true` を返す。
function checkBack(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;   // 範囲を選択している場合は、選択範囲の削除として別に処理する
    const line = lineAt(box);
    if (!line || !atHead(line)) return false;

    // **編集できないブロックの隣では、何も起きない。** caret を置けない要素が
    // 1回のキー入力で消えるのは事故であるため（基本方針 2）。削除する方法は、押下したときに表示される吹き出しである。
    //
    // **コードブロックの隣でも、何も起きない**（依頼 674）。依頼 644 でコードブロックを
    // 編集できるようにしたため、`richBlock` はコードブロックに false を返す。
    // `richBlock` だけで判定すると、**コードブロックの下の段落の行頭で押したときに、初期動作の
    // Backspace が段落をコードブロックの中へ取り込む。** 取り込まれる先は `</code>` の
    // 外で、`blockToMd` の `PRE` は `<code>` の中しか読まないため、
    // **画面には表示されているのに、保存すると消える**。
    // 行末の `Delete`（`checkDel`）も「次が通常の段落でなければ何もしない」で
    // コードブロックを避けており、同じ扱いにする。
    const before = line.previousElementSibling;
    // **表のすぐ下の行頭では、caret を表の最後のセルの末尾へ移す**（依頼 746・
    // 本人が決めた）。初期動作に任せると、段落が最後のセルに取り込まれるため
    // （文字は消えないが、段落が表の一部になる）。段落は移動しない。
    const table = before && (before.tagName === 'TABLE' ? before
        : before.children.length === 1 && before.firstElementChild.tagName === 'TABLE' ? before.firstElementChild : null);
    if (table) {
        const cells = table.querySelectorAll('td, th');
        const last = cells[cells.length - 1];
        if (last) {
            const r = document.createRange();
            r.selectNodeContents(last);
            r.collapse(false);
            sel.removeAllRanges();
            sel.addRange(r);
        }
        return true;
    }
    if (before && (richBlock(before) || before.tagName === 'PRE')) return true;

    // **インデントには、何もしない。** `　` は通常の文字なので、caret がその
    // 後ろにあれば初期動作の Backspace が1つ削除する（基本方針 1 のとおりに動く）。
    // ここでインデントを外すと、`　` の**前**で Backspace を押した利用者のキー入力で、
    // インデントだけが消えるため。押した位置と結果が一致しなくなる。

    // 見出しは段落になる。**前の段落にはつなげない。** 見出しを前の段落の
    // 文字につなげたい利用者は、ほとんどいないため。
    if (/^H[1-6]$/.test(line.tagName)) return asPara(line);

    if (line.tagName === 'LI') {
        // 入れ子の項目なら、1段浅くする（Tab と対の動作にする）。
        if (line.parentElement?.parentElement?.tagName === 'LI') return outdent(line);
        return unlist(line);
    }

    // 引用・注記では、**最初の行の行頭だけ**ブロックから出る。途中の行は前の行とつながる
    // （初期動作のまま）。引用の中の行は行ごとの記号を持っていない（`>` はブロックの
    // 記号で、行の記号ではない）ので、2行目には外す記号が表示されていないため。
    const quote = line.closest('blockquote, .alert');
    if (quote && box.contains(quote)) {
        const head = [...quote.children].find((x) => !x.classList.contains('alert-h'));
        if (head === line) return unquote(quote, line);
    }
    return false;
}

/// **行末の Delete は、次の行が通常の段落のときだけ、次の行をつなげる。**
///
/// 行頭の Backspace は「この行の記号を1つ外す」（チェックボックスが何も通知されずに消えないようにするため）。
/// それと対になるように、行末の Delete は**次の行の記号を消さない。** 初期動作に任せると
/// `- [ ] やること⏎- [x] やった` が `- [ ] やることやった` になり（チェックボックスが
/// 1つ消える）、表の最後のセルは下の段落を取り込み、コードブロックは全体ごと消えて下の
/// 段落とつながるため（本人が決めた「次が記号付きの
/// 行なら、何も起きない」）。段落と段落は、従来どおりつながる。
/// 処理した場合は `true` を返す（何もしない）。
function checkDel(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const line = lineAt(box);
    if (!line) return false;
    // **項目の「終わり」は、入れ子の手前とする。** 入れ子を持つ項目は `textContent`
    // に子の文字まで含むので、`atTail` では終わりと判定されず、初期動作の Delete が
    // 入れ子の1つ目を親に取り込むため（`- ふたつ入れ子`）。
    if (!(line.tagName === 'LI' ? atOwnTail(line) : atTail(line))) return false;
    // セルの終わりでは、表の外の段落を取り込まない。
    const cell = line.closest('td, th');
    if (cell && box.contains(cell)) return true;
    // 項目の終わりでは、次の項目（入れ子も含む）の記号を消さない。
    if (line.tagName === 'LI') return true;
    // 引用・注記の中の段落は、同じブロックの中の次の段落とはつながる。ブロックの終わりでは止める。
    let here = line;
    while (here.parentElement && here.parentElement !== box) here = here.parentElement;
    if (here !== line) {
        const next = line.nextElementSibling;
        return !(next && next.tagName === 'P');
    }
    const next = here.nextElementSibling;
    if (!next) return false;                            // ノートの末尾では初期動作に任せる（何も起きない）
    return next.tagName !== 'P';                        // 次が通常の段落でなければ、何もしない
}

/// 見出しを段落にする（文字はそのまま）。
function asPara(line) {
    landBackIn(toPara(line), 0);
    return true;
}

/// 見出しを段落に置き換えて、その段落を返す。
function toPara(line) {
    const p = document.createElement('p');
    p.append(...line.childNodes);
    keepMark(line, p);
    line.replaceWith(p);
    return p;
}

/// 項目の記号を外して、段落にする。**一覧はその位置で分かれ、下の項目は残る。**
function unlist(li) {
    let list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName)) return false;
    // **入れ子の項目は、いちばん外側まで出してから段落にする。** 親の項目の
    // 中に段落は置けないため。置くと、文字に戻すときに親の文字につながる
    // （`- ふたつ入れ子`）。
    for (let n = 0; n < 8 && list.parentElement && list.parentElement.tagName === 'LI'; n += 1) {
        outdent(li);
        list = li.parentElement;
    }
    const p = document.createElement('p');
    // **入れ子の一覧は段落へ移さず、一覧に残す。** 段落の中に一覧を入れると、文字に
    // 戻す処理が読み飛ばし、**入れ子が全体ごと消える**ため
    // （一覧の途中の行頭で Backspace を押すと、その下の入れ子が消える）。
    // 入れ子の項目は、下に残る項目の先頭に並べる。
    const nested = [];
    // チェックボックスも一緒に外す。記号を外す操作には、チェックボックスを外すことも含まれるため。
    for (const x of [...li.childNodes]) {
        if (x.nodeType === 1 && x.classList?.contains('box')) continue;
        if (x.nodeType === 1 && ['UL', 'OL'].includes(x.tagName)) { nested.push(...x.children); continue; }
        p.append(x);
    }
    if (!p.childNodes.length) p.append(document.createElement('br'));
    const rest = [...nested];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    list.after(p);
    if (rest.length) {
        const more = document.createElement(list.tagName);
        more.append(...rest);
        p.after(more);
    }
    li.remove();
    if (!list.children.length) list.remove();
    landBackIn(p, 0);
    // 作った段落を返す。呼び出した側が、続けてその段落を見出しや引用にするため（`linesAs`）。
    return p;
}

/// 引用・注記の最初の行を、ブロックから出す。**ブロックに何も残らなければ、ブロックごと削除する**
/// （注記なら種類の見出しも削除する）。
function unquote(quote, line) {
    const p = document.createElement('p');
    // **ブロックから出すのは1行だけとする。** 段落の中の改行は `<br>` なので、2行の引用は
    // 1つの段落になっている。段落全体を出すと、1回のキー入力で2行分の `>` が
    // 外れるため（基本方針 1 は「1回のキー入力は1つの記号」）。最初の `<br>` で分ける。
    const at = [...line.childNodes].findIndex((x) => x.nodeName === 'BR');
    if (at >= 0) {
        p.append(...[...line.childNodes].slice(0, at));
        line.childNodes[0].remove();            // 分けた位置の `<br>` を削除する
    } else {
        p.append(...line.childNodes);
        line.remove();
    }
    if (!p.childNodes.length) p.append(document.createElement('br'));
    quote.before(p);
    const left = [...quote.children].filter((x) => !x.classList.contains('alert-h'));
    if (!left.length || !quote.textContent.trim()) quote.remove();
    landBackIn(p, 0);
    return true;
}

/// caret が書式の終わりにある場合は、caret を書式の外へ移動する。
///
/// **選択した文字に書式を付けたあと、続けて入力した文字まで太字にならないようにする。**
/// `execCommand` は caret を `<b>` の中に残すので、そこから入力すると `<b>` の中に入るため。
/// 書式を付けたのは**選択した文字**であって、これから入力する文字ではない。caret が書式の
/// 終わりにあるときだけ外へ出す（途中にある場合は、その位置は書式の中の文字であるため）。
const DRESS = 'b, strong, i, em, s, strike, del, code';

function outOfDress() {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const node = sel.anchorNode;
    const from = node && node.nodeType === 3 ? node.parentElement : node;
    if (!from || !from.closest) return false;
    let dress = from.closest(DRESS);
    if (!dress) return false;
    // いちばん外側の書式まで親をたどる（`**_こう_**` は書式が二重になるため）。
    for (let up = dress.parentElement; up && up.matches && up.matches(DRESS); up = up.parentElement) {
        dress = up;
    }
    // caret から書式の終わりまでに文字が残っている場合は、caret は書式の途中にある。
    const tail = document.createRange();
    tail.selectNodeContents(dress);
    tail.setStart(node, sel.anchorOffset);
    if (tail.toString().length) return false;

    const out = document.createRange();
    out.setStartAfter(dress);
    out.collapse(true);
    sel.removeAllRanges();
    sel.addRange(out);
    // **caret を移動するだけでは足りない。** ブラウザは「次に入力する文字の書式」
    // を別に保持していて（typing style）、書式の隣で入力した文字をその書式の中へ
    // 入れるため。caret を外に出しても、文字は書式の中に入る。そのため、保持している書式も解除する。
    // **古い API なので、使えない環境もある**（試験用の簡易な DOM など）。
    // 保持している書式を解除できなくても、caret は既に書式の外にある。
    try {
        for (const k of ['bold', 'italic', 'strikeThrough']) {
            if (document.queryCommandState(k)) document.execCommand(k, false, null);
        }
    } catch { /* 解除できなくても、caret が書式の外にあることは変わらない */ }
    return true;
}

/// チェックボックス（押下できるボタン）を、項目の先頭に置く。`checkEnter` で作るものと同じ形にする。
function putBox(li) {
    const box = document.createElement('button');
    box.type = 'button';
    box.className = 'box';
    box.setAttribute('aria-pressed', 'false');
    box.contentEditable = 'false';
    li.classList.add('task');
    li.prepend(box);
    return box;
}

/// 空の注記・引用に、**入力できる1行**を置く。
///
/// core は内容の無い注記を種類の見出しだけで組み立てる（`<div class="alert"><p class="alert-h">`）。
/// そのままでは caret を置く場所が無く、表示画面から追加した注記に**何も入力できない**ため
/// （本人が決めた「打てる空の行を中に置く」）。
/// 空のままなら文字に戻すときに削除される（`blockToMd` は内容が空なら種類の行だけを書く）。
function fillAlerts(box) {
    for (const wrap of box.querySelectorAll(':scope > .alert, :scope > blockquote')) {
        if (wrap.querySelector(':scope > p:not(.alert-h), :scope > ul, :scope > ol, :scope > table, :scope > pre, :scope > blockquote, :scope > h1, :scope > h2, :scope > h3')) continue;
        const p = document.createElement('p');
        p.append(document.createElement('br'));
        wrap.append(p);
    }
}

/// **チェックボックスは、caret のある1行だけに付ける。** 既に付いていれば外す。
///
/// core の `mark` にブロック全体を渡すと、4つの項目が
/// 一度にチェックボックスになり、引用は引用ごと外れ、見出しは `- [ ] # 見出し` になるため
/// （本人が決めた「caret の一行だけ。点・番号・
/// 引用・見出し・インデントは外してセルに」）。表のセルでは何もしない（`false` を返す）。
///
/// **範囲を選択している場合は、選択したすべての行を対象にする**（依頼 775・本人が決めた）。
/// 箇条書き・番号リストのボタンと同じ結果にするため。表のセルとコードブロックの中の行は対象にしない。
/// すべての行にチェックボックスが付いていれば、すべて外す。
/// **引用の中の2行目で押下した場合は、2行目だけを外へ出す**（依頼 776）。段落ごと出すと、
/// 押下していない1行目がチェック項目になるため（`targets`）。
function checkLine(box) {
    const raw = pickedLines(box).filter((l) => !l.closest('td, th, pre'));
    if (!raw.length) return false;
    if (raw.every((l) => l.tagName === 'LI' && l.querySelector(':scope > .box'))) {
        for (const li of raw) {
            li.querySelector(':scope > .box').remove();
            li.classList.remove('task');
        }
        return true;
    }
    const sel = getSelection();
    const one = raw.length === 1 && raw[0].tagName === 'LI' && sel && sel.isCollapsed;
    const at = one ? caretIn(raw[0]) : 0;
    const items = targets(box).map((line) => {
        if (line.tagName === 'LI') {
            if (!line.querySelector(':scope > .box')) putBox(line);
            return line;
        }
        // 見出しは段落にする。引用・注記の中なら、その1行をブロックの外へ出す。
        const p = /^H[1-6]$/.test(line.tagName) ? toPara(line) : line;
        const wrap = p.closest('blockquote, .alert');
        if (wrap && box.contains(wrap)) {
            let top = p;
            while (top.parentElement && top.parentElement !== wrap) top = top.parentElement;
            outOf(wrap, top);
        }
        // インデントを外す（項目にはインデントを付けないため）。
        dropPad(p);
        const li = document.createElement('li');
        li.append(...p.childNodes);
        if (!li.childNodes.length) li.append(document.createElement('br'));
        const ul = document.createElement('ul');
        keepMark(p, ul);
        ul.append(li);
        p.replaceWith(ul);
        putBox(li);
        return li;
    });
    if (!items.length) return false;
    joinLists(items);
    if (one) landBackIn(raw[0], at);
    else if (items.length === 1) landBackIn(items[0], items[0].textContent.length);
    else pickRange(items[0], items[items.length - 1]);
    return true;
}

/// 項目の種類を変える（箇条書き ⇄ 番号付きリスト）。**変えるのはその1行だけで、一覧はその位置で分かれる。**
///
/// 初期動作の `insertOrderedList` を箇条書きの項目に適用すると、空の項目が増え、
/// 押下した位置で結果が変わり、チェックボックスの行ではチェックボックスだけが外に出るため
/// （本人が決めた「その一行だけ種類を替える」）。チェックボックスは一緒に移す
/// （`1. [ ] やること` は Markdown で書ける形であるため）。
function switchItem(li, tag) {
    const list = li.parentElement;
    if (!list || !['UL', 'OL'].includes(list.tagName) || list.tagName === tag) return false;
    const at = caretIn(li);
    const rest = [];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) rest.push(x);
    const mine = document.createElement(tag);
    list.after(mine);
    mine.append(li);
    // 保持している記号（`- `・`2. `）は元の種類のものなので削除する。保持したままだと、元の記号のまま書き出されるため。
    if (li.dataset) delete li.dataset.mark;
    if (rest.length) {
        const more = document.createElement(list.tagName);
        more.append(...rest);
        mine.after(more);
    }
    if (!list.children.length) list.remove();
    landBackIn(li, at);
    return true;
}

/// 貼り付けられた文字を、項目の中へ入れる。**改行ごとに項目を増やす。**
///
/// 項目の中に見出しや一覧をそのまま貼り付けると、見出しの文字が項目の文字に混ざり、一覧は
/// 入れ子になるため（本人が決めた「項目には文字だけ、
/// 改行ごとに項目を増やす」）。
function pasteLines(box, lines) {
    const line = lineAt(box);
    if (!line || line.tagName !== 'LI') return false;
    const rows = lines.filter((t, i) => i === 0 || t.trim());
    // 記録しない: 試験用の簡易な DOM には execCommand が無く、その場合は文字を入れずに続けるため。
    try { typeIn(rows[0] || ''); } catch { /* 上の行のとおり */ }
    let at = line;
    const task = !!line.querySelector(':scope > .box');
    for (const t of rows.slice(1)) {
        const li = document.createElement('li');
        if (task) putBox(li);
        li.append(document.createTextNode(t));
        at.after(li);
        at = li;
    }
    if (at !== line) landBackIn(at, at.textContent.length);
    return true;
}

/// 太字にする範囲を返す（依頼 777）。**見出しを対象から外し、選択した文字の端は変えない。**
///
/// 見出しから段落まで選択した場合は、見出しを外した範囲に選択し直す。そのとき段落の端まで広げると、
/// 選択していない文字まで太字になるため（斜体と取り消し線は、選択した文字だけに付く）。
/// 見出しだけを選択している場合は `null` を返す（何もしない）。
function dressRange(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return null;
    const r0 = sel.getRangeAt(0);
    const lines = pickedLines(box);
    const heads = lines.filter((n) => /^H[1-6]$/.test(n.tagName));
    if (!heads.length) return r0.cloneRange();
    const rest = lines.filter((n) => !heads.includes(n));
    if (!rest.length) return null;
    const first = rest[0];
    const last = rest[rest.length - 1];
    const r = document.createRange();
    if (first.contains(r0.startContainer)) r.setStart(r0.startContainer, r0.startOffset);
    else r.setStart(first, 0);
    if (last.contains(r0.endContainer)) r.setEnd(r0.endContainer, r0.endOffset);
    else r.setEnd(last, last.childNodes.length);
    return r;
}

/// 見出しの途中に、見出しや一覧を含む内容を貼り付ける前に、**caret より後ろの文字を段落に分ける**（依頼 780・本人が決めた）。
///
/// 分けないと、貼り付けた内容の後ろの文字も見出しのまま残る（`# 見` と `# 出し` の2つの見出しになる）。
/// 見出しの途中で Enter を押下した場合（後半は本文になる・乙）と同じ結果にするため。
/// 分けた場合は `true` を返し、caret を見出しの末尾に置く。
function headTail(box) {
    const line = lineAt(box);
    if (!line || !/^H[1-6]$/.test(line.tagName) || atHead(line) || atTail(line)) return false;
    const sel = getSelection();
    const cut = sel.getRangeAt(0).cloneRange();
    cut.setEndAfter(line.lastChild);
    const p = document.createElement('p');
    p.append(cut.extractContents());
    line.after(p);
    const r = document.createRange();
    r.selectNodeContents(line);
    r.collapse(false);
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
}

/// インデントした段落の途中か末尾で Enter を押下した場合は、**次の段落にも同じインデントを付ける**（依頼 779・786・本人が決めた）。
///
/// 作文は段落ごとにインデントするためである（Word と同じ）。処理した場合は `true` を返す。
/// 末尾で押下した場合は、全角空白だけの段落を作る。文字を入力する前でも、その行は保存される（本人が了承した）。
/// インデントだけの段落で押下した場合は、インデントを外す（乙）。Enter でインデントを終えられるようにするため。
/// 段落の先頭（インデントの位置）では処理しない（`false` を返し、従来どおりの動作にする）。
function padEnter(box) {
    const line = lineAt(box);
    if (!line || line.tagName !== 'P' || line.closest('blockquote, .alert, li, td, th')) return false;
    const pad = /^\u3000+/.exec(line.textContent);
    const sel = getSelection();
    if (!pad || !sel || !sel.rangeCount || !sel.isCollapsed) return false;
    const tail = atTail(line);
    if (tail && pad[0].length === line.textContent.length) {
        line.replaceChildren(document.createElement('br'));
        landAt(line);
        return true;
    }
    if (caretIn(line) <= pad[0].length) return false;
    // 末尾で押下した場合は、何も移さず、インデントだけの段落を作る。caret より後ろを移すと、
    // 末尾のリンクの空の要素が次の段落へ移り、`　[](https://…)` のような文字が保存されるため。
    const cut = sel.getRangeAt(0).cloneRange();
    if (!tail) cut.setEndAfter(line.lastChild);
    const p = document.createElement('p');
    p.append(document.createTextNode(pad[0]), cut.extractContents());
    p.normalize();
    line.after(p);
    landBackIn(p, pad[0].length);
    return true;
}

/// caret を置く。`after` を指定した場合は、そのノードの**すぐ後ろ**へ置く。
function landAt(node, after) {
    const r = document.createRange();
    if (after) r.setStartAfter(after);
    else { r.selectNodeContents(node); }
    r.collapse(true);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// ノートからの相対パスで書かれた画像の、絶対パスを返す。
function absPath(src, dir) {
    return src.startsWith('/') || /^[a-z]:[/\\]/i.test(src) ? src : dir + src;
}

/// 画像を出す。**読めなかったら、開いているアプリに読んでもらう。**
///
/// この画面は crmaine の `<webview>` の中でも動く。crmaine の中では `file://` の
/// 画像を読み込めず、**サンプルのノートの画像だけが表示されない**ため（amber
/// のデスクトップ版では表示されるので、amber だけで確認しても気づけない）。
///
/// `fileBytes` は同梱する側（crmaine）も用意している関数で、読み込んだ内容をそのまま返す。
/// `data:` の URL なら、どの環境でも表示される。**先に `file:` を試すのは、そちらの
/// 処理が軽いため**（表示できるなら、大きな画像を毎回 base64 に変換する理由は無い）。
///
/// **表示画面とコード画面で、この1つの関数を使う。** 別々に書くと、`fileBytes` による読み込みや
/// パスの変換を片方だけに追加してしまい、片方の画面でだけ「この画像は読めません」と表示されるため。
function showPicture(img, at, onFail) {
    img.src = fileURL(at);
    img.addEventListener('error', async () => {
        // `fileBytes` で読み込んだ画像も表示できなかった場合は、ほかに手段が無いので、そのときに onFail で知らせる。
        if (onFail) img.addEventListener('error', onFail, { once: true });
        try {
            const got = await window.amber.fileBytes(at);
            if (got && got.b64) {
                img.src = 'data:image/' + (got.ext || 'png') + ';base64,' + got.b64;
                return;
            }
        } catch { /* 読み込めない場合は、下で onFail を呼ぶ */ }
        if (onFail) onFail();
    }, { once: true });
}

// ほかのアプリやページから貼り付けた HTML を、ノートの文字にする

/// **中身ごと削除するタグ。** 読むための内容ではない要素は、中身も含めて削除する。
const WEB_DROP = 'script,style,noscript,template,svg,canvas,iframe,object,embed,'
    + 'form,input,button,select,textarea,label,nav,header,footer,aside,'
    + 'video,audio,source,track,map,area,dialog,menu';

/// **タグだけを外すタグ。** 内容を囲むだけの要素は、中身を残してタグだけを外す。
///
/// タグを外さない場合、`blockToMd` は既定の処理を使い、`<div>` 1 つの中の段落・見出し・
/// 箇条書きが**すべて一行の文字**になる。既定の処理は中の文字だけを取得するため。
const WEB_PEEL = 'div,section,article,main,header,footer,figure,figcaption,'
    + 'details,summary,center,font,small,mark,ins,abbr,time,cite,q,dfn,'
    + 'picture,tbody,thead,tfoot,colgroup,col,noscript';

/// caret が最後にあった**正確な位置**（ブロックではなく、文字と文字のあいだ）を保持する。
///
/// **`focus()` は caret を連れてこない。** 利用者がパネルやボタンを押下した時点で
/// フォーカスはそちらへ移り、表示画面の選択は解除される。そこで `focus()` だけを
/// 呼んで文字を挿入すると、**文字がノートの先頭に入る**（依頼 461）。そのため、
/// caret が動いたときに位置を記録し、挿入する直前に戻す。
///
/// **デスクトップ版と iPhone 版で共通の処理とする。** 別々に書くと同じ誤りを二か所で直すことになるため、ここに置く。
let caretSpot = null;

/// caret が動いたときに呼ぶ。caret が `box` の中にある場合だけ位置を記録する。
function markCaret(box) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !box) return;
    let n = sel.getRangeAt(0).startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    if (!n || !box.contains(n)) return;
    caretSpot = sel.getRangeAt(0).cloneRange();
}

/// 記録した位置へ caret を戻す。**戻せたかどうかを返す。**
///
/// 戻せないのは、そのブロックが再描画されて無くなった場合である。その場合の扱い
/// （先頭に入れるか、何もしないか）は、呼び出した側が決める。
function caretBack(box) {
    if (!caretSpot || !box) return false;
    const n = caretSpot.startContainer;
    const holder = n.nodeType === 3 ? n.parentNode : n;
    if (!holder || !box.contains(holder)) return false;
    box.focus();
    const sel = getSelection();
    if (!sel) return false;
    sel.removeAllRanges();
    sel.addRange(caretSpot);
    return true;
}

/// ページのタイトルを返す。**`<title>` から、末尾のサイト名を削除する。**
/// 「段取りの決め方 | example」の `| example` は、ノートのタイトルには不要なため。
function clipTitle(html) {
    const raw = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '';
    const t = new DOMParser().parseFromString('<p>' + raw + '</p>', 'text/html')
        .body.textContent.trim();
    return edges(t.split(/\s+[|｜–—-]\s+/)[0] || t).slice(0, 120);
}

/// **不要なタグを削除するだけの関数。** 整形する前と、本文を選ぶ前の両方で使う。
function webDrop(body) {
    for (const n of body.querySelectorAll(WEB_DROP)) n.remove();
    // 隠してある要素は、読む人に見えていないため貼り付けない。
    for (const n of body.querySelectorAll('[hidden],[aria-hidden="true"]')) n.remove();
    return body;
}

/// ページの本文と思われる部分を返す。**`article` タグがあれば、それを本文とする。**
///
/// `article` が無い場合は、文字がいちばん多い要素を本文とする。ナビゲーションも
/// フッターも、文字の量では本文より少ないため。この方法で当たらない場合は、利用者が不要な部分を削除する。
///
/// **この関数には、整形する前の HTML を渡す。** 整形すると `article` も `main` もタグが外れて
/// 無くなるため、整形したあとに探しても見つからない。
/// いちばん確かな手がかりを失わないように、整形の前に本文を選ぶ。
function bestPart(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const body = doc.body;
    if (!body) return '';
    // **本文を選ぶ前に、不要なタグを削除しておく。** 削除しないと、ページの中の長いスクリプトや
    // 隠した要素が、文字の量で本文より多くなるため。
    webDrop(body);
    const named = body.querySelector('article, [role="main"], main');
    if (named && named.textContent.trim().length > 200) return named.outerHTML;
    let best = body;
    let most = body.textContent.trim().length;
    for (const n of body.querySelectorAll('*')) {
        const len = n.textContent.trim().length;
        // **文字の量が 6 割を下回る要素までは下りない。** 下りすぎると、
        // 長い段落を一つだけ採用して前後を捨てることになるため。
        if (len > most * 0.6 && len < most) { best = n; most = len; }
    }
    return best === body ? body.innerHTML : best.outerHTML;
}

/// 貼り付けた HTML を、**amber が扱える形に整形してから**文字にする。
///
/// **文字への変換は `blockToMd` だけで行う**（依頼 421）。画面の内容をファイルへ書き戻す処理と同じ関数を
/// 使う。この関数が行うのは整形だけである。つまり、不要なタグを削除し、囲むだけのタグを
/// 外し、画像とリンクの参照先を**絶対 URL**にする。変換の関数を二つ目として
/// 書かないため、片方だけを直して貼り付けと書き戻しの結果が異なることが起きない。
///
/// `base` はコピー元のページの URL（分かる場合）である。相対 URL のままでは、
/// 貼り付けたノートからは**どこも指していない文字**になるため。
function webToMd(html, base) {
    const body = webClean(html, base);
    if (!body) return '';
    // 整形したあとの、最上位の要素の並びを文字にする。
    const out = [];
    for (const n of [...body.childNodes]) {
        const md = n.nodeType === 3
            ? (edges(n.data) || null)
            : (n.nodeType === 1 ? blockToMd(n) : null);
        if (md !== null && md !== '') out.push(md);
    }
    // 連続する空行を一つにする。ほかのページには空の要素が多く、そのままでは
    // 貼り付けたノートが空行だらけになるため。
    return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/// 貼り付けた HTML を、**amber が扱えるタグだけの形に整形する。**
///
/// 整形した結果は「表示」画面がそのまま表示できる形のため、**表示画面に貼り付ける場合は
/// これをそのまま挿入する**。文字にしてから挿入すると、`##` が文字のまま表示されるため。
/// 編集画面に貼り付ける場合だけ、`webToMd` で文字にする。
function webClean(html, base) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const body = doc.body;
    if (!body) return null;
    webDrop(body);

    const abs = (u) => {
        const t = String(u || '').trim();
        if (!t || t.startsWith('#') || /^javascript:/i.test(t)) return '';
        try { return readableUrl(base ? new URL(t, base).href : t); } catch { return t; }
    };

    // **画像は、文字にしてから整形する。** `inlineToMd` は `<img>` を捨てる。
    // 表示画面では囲みの要素（`<figure>`）が元の文字を持っているため、それで問題ない。
    // 貼り付けた画像にはその囲みが無いため、ここで `![](…)` に変換する。
    //
    // **画像はダウンロードせず、リンクのまま残す**（本人の決定）。
    // `attachments/` へダウンロードすると、取り込むたびにフォルダの容量が増え、
    // 削除する手段も無いため。必要な画像だけを、利用者があとで貼り直せる。
    for (const img of [...body.querySelectorAll('img')]) {
        const src = abs(img.getAttribute('src'));
        // 一辺が 1px の画像は、たいてい閲覧数を数えるためのもので、読む内容ではないため除く。
        const tiny = Number(img.getAttribute('width')) === 1
            || Number(img.getAttribute('height')) === 1;
        const alt = (img.getAttribute('alt') || '').trim();
        img.replaceWith(doc.createTextNode(
            !src || tiny || src.startsWith('data:') ? '' : `![${alt}](${src})`));
    }
    for (const a of [...body.querySelectorAll('a')]) {
        const href = abs(a.getAttribute('href'));
        if (href) a.setAttribute('href', href);
        // 参照先の無いリンクはリンクとして扱わず、タグを外して文字だけを残す。
        else peel(a);
    }

    // 囲むだけのタグを外す。**内側から外す**。外側から外すと、外したあとの
    // 要素をもう一度調べることになるため。
    for (const n of [...body.querySelectorAll(WEB_PEEL)].reverse()) peel(n);
    stripAttrs(body);
    return body;
}

/// **ほかのアプリから貼り付けた書式は、取り込まない**（依頼 616・本人「やや白いハイライト
/// というかマーカーがついた文字で入力される」）。
///
/// Excel は、セルに `style="background:white;color:black;mso-pattern:…"` を
/// 付けて渡す。琥珀色の背景（`#fffdf8`）の上では、その白い背景が**マーカーを
/// 引いたように見える**ため。
///
/// **ambər が扱える書式は一つだけ**（`<span style="color:#rrggbb">`）
/// のため、それ以外は削除する。残すのは意味のある属性だけで、リンクの参照先
/// （`href`）、画像（`src` `alt`）、セルの結合（`colspan` `rowspan`）、
/// 番号付きの箇条書きの開始番号（`start`）、セルの配置（`align`）である。
///
/// **削除しない場合も、書式は保存の際に消える。** 書式は `paperToMd` で文字に変換されない
/// ため、貼り付けた直後だけ表示され、次の保存で消える。利用者が入力していないのに
/// 見た目が変わるのは、原因がいちばん分かりにくい。
const KEEP_ATTR = new Set(['href', 'src', 'alt', 'colspan', 'rowspan', 'start', 'align']);
function stripAttrs(body) {
    for (const n of body.querySelectorAll('*')) {
        for (const name of [...n.getAttributeNames()]) {
            if (KEEP_ATTR.has(name)) continue;
            // **コードブロックの言語は書式ではない。** `class="language-rust"` は
            // 「これは Rust のコードである」という内容の情報で、削除すると貼り付けた
            // コードブロックから言語が消えるため。ほかの `class` は削除する。
            if (name === 'class' && n.tagName === 'CODE') {
                const lang = /(?:^|\s)(language-[\w+-]+)/.exec(n.getAttribute('class') || '');
                if (lang) { n.setAttribute('class', lang[1]); continue; }
            }
            if (name === 'style') {
                // 文字の色だけは ambər の記法のため残す（`note::first_color`）。
                const color = /(?:^|;)\s*color\s*:\s*(#[0-9a-f]{6})\b/i
                    .exec(n.getAttribute('style') || '');
                // **黒は色として扱わない。** Excel も Word も既定の文字に
                // `color:black` を付けて渡すため、そのまま残すと
                // ノート全体が `<span style="color:#000000">` で埋まる。
                if (color && color[1].toLowerCase() !== '#000000') {
                    n.setAttribute('style', 'color:' + color[1]);
                    continue;
                }
            }
            n.removeAttribute(name);
        }
    }
    return body;
}

/// **URL を人が読める形にする。**
///
/// `new URL()` は日本語を `%E6%AC%A1` の形に変換する。URL としては正しいが、
/// ノートに残る文字としては読めない。ノートはただの Markdown ファイルのため、
/// メモ帳で開いた人もこの行を読む。
///
/// **元に戻すと問題になる文字を含む場合は、元に戻さない。** 空白と丸括弧は、Markdown の
/// `[文字](URL)` を途中で終わらせてしまうため。一つでも含む場合は、変換した
/// ままの形を返す（読みにくいが、リンクが壊れるよりよい）。
function readableUrl(url) {
    let plain;
    try { plain = decodeURI(url); } catch { return url; }
    return /[\s()<>"'\\]/.test(plain) ? url : plain;
}

/// タグを外して、中身をその場所に残す。
function peel(node) {
    const at = node.parentNode;
    if (!at) return;
    while (node.firstChild) at.insertBefore(node.firstChild, node);
    at.removeChild(node);
}

/// このデスクトップ版の「表示」画面を、上の切り出しに繋ぐ薄い包み。
///
/// **切り出しの範囲の外に置く。** iPhone 版が使うのは上の切り出しの範囲だけで、この関数は
/// `el('read')` と `state` を参照する。範囲の中に置くと、iPhone 版のバンドルに
/// 「呼び出すと例外が発生する関数」が入るため。
function armRead() {
    // ロックしたノートでは、画面を入力欄にしない（依頼 629）。見た目で入力を止めるのでは
    // なく、入力できる状態そのものにしない。
    armPaper(el('read'), whole(), !!state.open && view !== 'write' && canEdit());
    // ほかの人が変更した行の背景色は、再描画するたびに付け直す。背景色のクラスは再描画で消えるため。
    paintIncoming();
}

function readToMd() {
    return paperToMd(el('read'), state.head);
}

/// 表示画面の文字を Markdown に戻せない状態かどうか（PAPER.ja.md 六章の戊）。
let readStuck = false;

/// 表示画面を描いた直後（または最後に保存した時点）の文字。`of` はそのノートのパス。
let readBase = null;

/// 画面・ノート・タブを切り替えてよいかを返す（PAPER.ja.md 六章の戊）。
///
/// 表示画面の文字を Markdown に戻せない場合は、切り替える前に確認する。切り替えると
/// 表示画面を作り直すため、画面にだけある文字が失われる。通知せずに失わないためである。
async function mayLeaveRead() {
    if (!leaveLoses()) return true;
    return askYes('切り替えると、入力した文字が失われます。文字をコピーしましたか。');
}

/// 今切り替えると、表示画面にだけある文字が失われるかを返す。
function leaveLoses() {
    return !(view === 'write' || !readCurrent() || readToMd() !== null);
}

/// 二つの文字が同じノートとみなせるかを返す。**末尾の空行の数だけは比較しない。**
/// 末尾の空行の数は表示画面が自動で決めている（`tailStop`）ため、その差は
/// 利用者が書き換えた結果ではない。
function sameNote(a, b) {
    return String(a).replace(/\n+$/, '') === String(b).replace(/\n+$/, '');
}

/// 利用者が入力したら、入力が止まってからファイルへ書き戻す。
function readChanged() {
    if (syncing || view === 'write' || !state.open) return;
    state.dirty = true;
    el('state').textContent = '書きかけ';
    drawSaveNow();
    drawStrip();
    clearTimeout(readTimer);
    // **待ち時間が切れた時点で変換中なら、さらに待つ。** タイマーを掛け直すだけで、書き戻しはしない。
    // 未確定の文字を保存しないため（`composing` のコメントを参照）。
    readTimer = setTimeout(function again() {
        if (composing) { readTimer = setTimeout(again, 700); return; }
        syncRead();
    }, 700);
}

/// チェックボックスの行で押下した Enter を、`checkEnter` に渡す。**判断は切り出しの範囲の関数で行う。**
/// iPhone 版も同じ関数を呼ぶため、端末によって動作が異なることがない。
el('read').addEventListener('keydown', (e) => {
    if (!isEnter(e) || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey) return;
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    if (!n || !el('read').contains(n)) return;
    // **コードブロックの中では、最初にこの処理を行う**（依頼 644）。`⇧` が付いていても
    // 同じ処理とする。コードブロックの中に `<br>` を入れる意味は無いため。
    if (checkFenceReturn(el('read'))) { e.preventDefault(); readChanged(); return; }
    // **範囲を選択している場合は、先に選択した範囲を削除する**（依頼 770・本人が決めた）。そのあと、
    // 削除した位置で Enter を押下した場合と同じ処理をする。ブラウザの既定の動作に任せると、
    // 複数のブロックにまたがる選択では新しい行ができず、見出しから選択すると文字が削除されないため。
    // 表の複数のセルを選択している場合は、何も起きない（PAPER.ja.md 六章の B-6）。セルに改行は書けないため。
    if (cellSpan(el('read'))) { e.preventDefault(); return; }
    if (cutSpan(el('read'))) {
        e.preventDefault();
        let at = getSelection()?.anchorNode;
        if (at && at.nodeType === 3) at = at.parentElement;
        const line = lineAt(el('read'));
        const li = line && line.tagName === 'LI' ? line : null;
        if (!(li ? checkEnter(li) : false) && !quitEnter(at) && !checkReturn(el('read'))
            && !quoteEnter(el('read')) && !padEnter(el('read'))) {
            document.execCommand('insertParagraph');
        }
        readChanged();
        return;
    }
    // **`⇧Enter` は段落の中の改行とし、Enter は新しい段落とする**（本人の決定）。
    // Word・Google ドキュメント・Notion と同じ操作で使えるため。
    if (e.shiftKey) {
        if (checkSoftReturn(el('read'))) {
            e.preventDefault();
            readChanged();
            return;
        }
        // **見出しと箇条書きの項目の中では、Enter と同じ動作にする**（`PAPER.ja.md` 六章の乙）。
        // 既定の動作に任せると `<br>` が見出しの中に入り、`# 見⏎出し` の形で
        // ファイルに残るため。下の Enter と同じ処理を呼び、どの処理も
        // 対象としない場合は、段落を分ける既定の動作を明示して呼ぶ。
        const line = lineAt(el('read'));
        if (!line || !(line.tagName === 'LI' || /^H[1-6]$/.test(line.tagName))) return;
        const li = line.tagName === 'LI' ? line : null;
        e.preventDefault();
        if (!(li ? checkEnter(li) : false) && !quitEnter(n) && !checkReturn(el('read'))) {
            document.execCommand('insertParagraph');
        }
        readChanged();
        return;
    }
    const li = n.closest('li');
    if (!(li ? checkEnter(li) : false) && !quitEnter(n) && !checkReturn(el('read')) && !quoteEnter(el('read'))
        && !padEnter(el('read'))) return;
    e.preventDefault();
    readChanged();
});

/// 入力した文字を、書式の外へ出す。**文字を入力する直前に caret を書式の外へ出す。**
/// 書式を付けた直後に選択範囲を動かすと、続けて ⌘I を押下して書式を重ねられなくなるため。
/// IME の場合は変換の開始時に出す。変換の途中で選択範囲を動かすと、変換そのものが壊れるため。
el('read').addEventListener('beforeinput', (e) => {
    if (e.isComposing || e.inputType !== 'insertText' || e.data == null) return;
    // **範囲を選択して入力した場合は、先に選択した範囲を削除する**（依頼 770）。Backspace と同じ削除のしかたにするため。
    if (cutSpan(el('read'))) {
        e.preventDefault();
        typeIn(e.data);
        readChanged();
        return;
    }
    if (shapeNow(el('read'), e.data)) {
        e.preventDefault();
        readChanged();
        return;
    }
    if (!outOfDress()) return;
    e.preventDefault();
    document.execCommand('insertText', false, e.data);
    readChanged();
});
/// **日本語入力で、範囲を選択して変換を始める場合も、先に選択した範囲を削除する**（依頼 770）。
/// 変換の開始（`compositionstart`）では既に変換が始まっていて、DOM を変えると変換が中断される
/// おそれがある。そのため、変換が始まる前のキー入力（`keyCode` が 229 で、まだ変換中でないもの）で削除する。
el('read').addEventListener('keydown', (e) => {
    if (e.keyCode !== 229 || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
    if (cutSpan(el('read'))) readChanged();
});
// 日本語入力（変換中）

el('read').addEventListener('compositionstart', () => {
    composing = true;
    outOfDress();
});
el('read').addEventListener('compositionend', () => {
    composing = false;
    // **確定した時点では再描画しない。** 再描画すると caret の位置が変わるため。
    // 「入力している間は再描画しない」という決まりに含まれる。通常の待ち時間で書き戻すだけとする。
    readChanged();
    if (drawAfter) { drawAfter = false; readSoon(); }
});

/// Backspace と Delete を処理する。行頭の Backspace は、記号を一つ外す（`checkBack`）。
/// 範囲を選択している場合は `checkCut`、行末の Delete は `checkDel` が処理する。
/// **変換中は何もせず、キーを IME に渡す**（`PAPER.ja.md` 六章の丁）。
el('read').addEventListener('keydown', (e) => {
    if (!['Backspace', 'Delete'].includes(e.code) || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // 範囲を選択して削除する場合は、表を壊さず、どの操作でも同じ削除のしかたにする処理を先に適用する（`cutSpan`）。
    if (cutSpan(el('read'))) { e.preventDefault(); readChanged(); return; }
    if (e.code === 'Delete') {
        // **コードブロックのすぐ上の行末では、何もしない**（`checkDel`）。既定の動作では
        // コードブロックを丸ごと削除して下の段落とつなげてしまうため。
        if (checkDel(el('read'))) e.preventDefault();
        return;
    }
    if (!checkBack(el('read'))) return;
    e.preventDefault();
    readChanged();
});

/// 矢印キーでは、caret を置けないブロックを飛び越える（`checkArrow`）。
///
/// **変換中はキーを IME に渡す。** 変換中は、このキーで文節の区切りが動くため。
el('read').addEventListener('keydown', (e) => {
    const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.code];
    if (!dir || imeBusy(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;   // 範囲の選択と単語・行単位の移動は既定の動作のまま
    if ((dir === 'down' || dir === 'up') && checkCellArrow(dir)) { e.preventDefault(); return; }
    if (!checkArrow(el('read'), dir)) return;
    e.preventDefault();
});

/// **表の中の上下の矢印キーは、見た目どおり真下・真上のセルへ caret を移す**（依頼 559・本人）。
///
/// 既定の動作は「次の文字へ」のため、2×2 の表の左上で下を押すと**右上**のセルへ移る。
/// 表は格子の形に表示されているのに、caret の移動だけが一列に並んだ文字の順になるため、
/// Tab が「次のセルへ」移るのと同じ理由で、表示されている形に合わせる。
///
/// **セルの中で行が折り返している場合は、まずセルの中で移動する。** 一行に
/// 見えて実際は二行のことがあるため、caret がセルの最後の行にある
/// 場合だけ下の行のセルへ移す（上の場合は最初の行にあるときだけ）。
///
/// この関数は caret を表の外へは出さない。最後の行より下と最初の行より上は既定の動作に任せる
/// （`checkArrow` が表そのものを飛び越える）。
function checkCellArrow(dir) {
    let n = getSelection()?.anchorNode;
    if (!n) return false;
    if (n.nodeType === 3) n = n.parentElement;
    const cell = n?.closest?.('td, th');
    if (!cell || !el('read').contains(cell)) return false;
    const r = getSelection().getRangeAt(0).getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(cell).lineHeight) || r.height || 16;
    // **一行だけのセルでは、常に隣の行のセルへ移す**（ほとんどのセルが該当する）。折り返して
    // いるセルだけ、まずセルの中で移動する。折り返しはセルの高さで判定する
    // （余白の大きさに依存しないため）。
    const many = box.height > line * 1.8;
    if (many && dir === 'down' && r.bottom && r.bottom < box.bottom - line) return false;
    if (many && dir === 'up' && r.top && r.top > box.top + line) return false;
    const table = cell.closest('table');
    const rows = [...table.rows];
    const at = rows.indexOf(cell.parentElement);
    const to = rows[at + (dir === 'down' ? 1 : -1)]?.cells[cell.cellIndex];
    if (!to) return false;
    landInCell(to);
    return true;
}

/// Tab / Shift+Tab は、箇条書きの中では階層を変え、箇条書きの外ではインデントする（`checkTab`）。
/// 表の中の Tab は、次のセルへ移る。表の中では、この表の処理を先に適用する。
/// **表の入力は「セルからセルへ」と進めるもので、行ごとに入力するものではない。** 既定の Tab は
/// フォーカスを画面の外へ移すため、入力の途中で表から外れてしまう。
/// 最後のセルで押下した場合は**行を一つ追加する**。行の追加方法を利用者に探させないため。
/// **変換中はキーを IME に渡す。** 変換中は、このキーで文節の区切りが動くため（`PAPER.ja.md` 六章の丁）。
el('read').addEventListener('keydown', (e) => {
    if (e.code !== 'Tab' || imeBusy(e)) return;
    // caret の位置は、テキストノードの場合とセルそのものの場合がある。
    // 片方だけを調べると、caret をセルの末尾に置いたときだけ動作しないため。
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    const cell = e.target.closest?.('td, th') || n?.closest?.('td, th');
    if (!cell || !el('read').contains(cell)) {
        // **表の外の場合。** フォーカスを画面の外へ移さない。`checkTab` が処理した場合は既定の動作を止める。
        if (!checkTab(el('read'), e.shiftKey)) return;
        e.preventDefault();
        readChanged();
        return;
    }
    e.preventDefault();
    const table = cell.closest('table');
    const cells = [...table.querySelectorAll('th, td')];
    const at = cells.indexOf(cell);
    const to = cells[at + (e.shiftKey ? -1 : 1)];
    if (to) { landInCell(to); return; }
    if (e.shiftKey) return;
    // 最後のセルの場合は、行を追加して、その行の先頭のセルへ移る。
    const body = table.tBodies[0] || table;
    const wide = (table.tHead?.rows[0] || body.rows[0])?.cells.length || 1;
    const row = body.insertRow();
    for (let n = 0; n < wide; n++) {
        // 空のセルは、表示する側によっては消えるため、全角空白で埋める（表の
        // ツールバー（`tableDo`）と同じ埋め方）。
        row.insertCell().textContent = '　';
    }
    landInCell(row.cells[0]);
    readChanged();
});

function landInCell(cell) {
    const r = document.createRange();
    r.selectNodeContents(cell);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 表示画面の DOM を文字に戻して、通常の保存の処理で保存する。
///
/// **再描画しない。** 入力の途中で再描画すると、caret の位置が変わるため。
/// 画面は既に入力したとおりの表示になっているので、再描画する必要も無い。
async function syncRead(leaving) {
    if (syncing || !state.open || !editor) return;
    // **変換の途中なら、書き戻さない。** 未確定の文字は、まだ利用者が確定した文字ではないため。
    // 確定してから改めて書き戻す（`composing` のコメントを参照）。
    //
    // **ただし、ノートを去るときは別とする**（依頼 558）。変換の途中で一覧の別のノートを
    // 押下したときに、ここで何もせずに戻ると、**入力した文字がどこにも保存されずに
    // 消える**ため。日本語を入力する人は「一区切り入力して、まとめて変換する」ため、
    // 一度に消える量が大きい。一覧のノートは `mousedown` で開く（依頼 477）ため、
    // **変換の確定は押下のあとに来る**。確定を待つと間に合わないため、画面に表示されている文字をそのまま取得する。
    // 未確定の文字は読みの仮名のまま保存されるが、**消えるよりはるかによい。**
    if (composing && !leaving) return;
    // **画面の文字が、いま開いているノートのものでない場合は書き戻さない。**
    // 書き戻すと、前のノートの文字を今のノートへ書くことになるため（`readDrawn`）。
    //
    // 同じ確認で、**空の画面**からも書き戻さない。コード画面だけを使って
    // いる利用者の表示画面は一度も描画されず、空の画面を文字に戻すと `"\n"` になる。
    // その結果、「一文字のノートに書き換えられた」として保存されるため。
    // 描画していない画面にはラベル（`data-of`）も無いので、ここで止まる。
    // **確認は一か所だけで行う。** 二か所に置くと、片方だけを直したときに必ず結果が異なるため。
    if (!readCurrent()) return;
    const body = readToMd();
    if (body === null) {
        // **何も通知せずに止めない。** 入力した文字が消えたように見えるのが、いちばん悪いため。
        // 表示は1回だけにする（PAPER.ja.md 六章の戊）。書き戻しは 700ms ごとに試すため、毎回表示すると
        // 入力の邪魔になる。状態の表示欄は、次に保存できるまで「保存できません」のままにする。
        if (!readStuck) {
            readStuck = true;
            say('保存できません。入力した文字は画面にだけ表示されています。'
                + '文字を選択してコピーしてから、「コード」画面で直してください。');
        }
        el('state').textContent = '保存できません';
        drawSaveNow();
        return;
    }
    readStuck = false;
    // 描いた直後から画面が変わっていない場合は保存しない。開いただけのノートを書き換えないため。
    if (readBase && readBase.of === state.open.path && readBase.md === body) return;
    // **末尾の空行の数だけが異なる場合は、変更とみなさない。**
    //
    // 表示画面は末尾に常に空の段落を一つ置く（`tailStop`）。表や罫線で
    // 終わるノートにも caret を置く場所が必要なため。そのため文字に戻すと、末尾の
    // 改行が元の文字より一つ多くなる。比較しないと、**参照しただけのノートが毎回「変更された」
    // ことになる**。その場合、ノートAを参照してBを開くとAが保存され、履歴が
    // 1 つ追加され、フォルダ全体の件数が数え直される。
    //
    // 末尾の空行の数は、表示画面では利用者が決められない（削除しても `tailStop` が
    // 追加し直す）。**利用者が決められないものの差では、保存を実行しない。**
    if (sameNote(state.head + body, whole())) return;
    syncing = true;
    try {
        loading = true;
        editor.setValue(body);
        loading = false;
        state.dirty = true;
        await save();
        readBase = { of: state.open.path, md: body };
        // 元の文字（`data-md`）をまだ持たないブロックに持たせる（`armPaper`）。再描画はしない。
        armRead();
        drawCount();
        if (tocOn) drawToc();
    } finally {
        syncing = false;
    }
}

/// 注記を挿入する。**種類は利用者に選択させる。** `> [!WARNING]` の書き方を覚えている人は
/// 少なく、覚えていなければ機能が無いのと同じため。
async function cmdAlert() {
    const kind = await askPick('どの注記', [
        { name: '備忘', sub: '覚えておくこと', value: 'NOTE' },
        { name: 'ヒント', sub: '知っていると楽なこと', value: 'TIP' },
        { name: '重要', sub: '見落とすと困ること', value: 'IMPORTANT' },
        { name: '注意', sub: '気をつけること', value: 'WARNING' },
        { name: '警告', sub: '取り返しがつかないこと', value: 'CAUTION' },
    // **絞り込みの欄は表示しない**（依頼 615・本人「絞り込みの入力欄は不要」）。
    // 五つの項目を絞り込む人はいないため、押下して選択するだけの一覧にする。
    ], 'GitHub でも同じ形で表示されます', true);
    if (kind === null) return;
    if (onRead()) {
        // **注記の見出しの行だけを挿入し、その中の入力できる行に caret を置く**（本人の決定）。
        // `> ` の行も書くと、次の保存で `>` に変わり、同期先に不要な差分が一度送られるため。
        await readSourceEdit((md) => (md.trim() ? md + '\n\n' : '') + '> [!' + kind + ']', null, 'inside');
        return;
    }
    put('> [!' + kind + ']\n> ');
}

// 表

/// caret が表の中にあるとき、表のすぐ上に表のツールバーを表示する。
///
/// **利用者に縦棒を数えさせない。** 文字で入力する表は縦棒を数え続ける必要があり、配置の行
/// （`:---` `---:`）の書き方はほとんどの人が覚えていないため。iPhone 版の表と同じ考え方で、
/// 縦棒の数の管理は amber が行う。
function tableBar() {
    const bar = el('tablebar');
    const cell = caretCell();
    if (!cell) { bar.hidden = true; return; }
    const table = cell.closest('table');
    const box = table.getBoundingClientRect();
    bar.hidden = false;
    bar.style.left = box.left + 'px';
    bar.style.top = Math.max(box.top - 34, 8) + 'px';
}

function caretCell() {
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return null;
    let n = sel.getRangeAt(0).startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    const cell = n && n.closest ? n.closest('th, td') : null;
    return cell && el('read').contains(cell) ? cell : null;
}

/// 表のツールバーの処理。DOM を直接組み替え、そのあと `readToMd` が文字に戻す。
function tableDo(what) {
    const cell = caretCell();
    if (!cell) return;
    const table = cell.closest('table');
    const row = cell.parentElement;
    const at = [...row.children].indexOf(cell);
    const body = table.querySelector('tbody') || table;
    const rows = [...table.querySelectorAll('tr')];

    const blank = (tag) => {
        const c = document.createElement(tag);
        // **空のセルは全角空白で埋める。** 中身が空のセルは表示する側によっては
        // 消えてしまい、セルが消えた表は「作成に失敗した」ように見えるため。
        c.textContent = '　';
        return c;
    };

    if (what === 'row+') {
        const tr = document.createElement('tr');
        for (let i = 0; i < row.children.length; i++) tr.append(blank('td'));
        if (row.parentElement === body) row.after(tr);
        else body.prepend(tr);
    } else if (what === 'row-') {
        // 見出しの行は削除しない。削除すると表として成り立たなくなるため。
        if (row.parentElement !== body || rows.length <= 2) { say('この行は消せません'); return; }
        row.remove();
    } else if (what === 'col+') {
        for (const tr of rows) {
            const isHead = tr.children[0] && tr.children[0].tagName === 'TH';
            tr.children[at].after(blank(isHead ? 'th' : 'td'));
        }
    } else if (what === 'col-') {
        if (rows[0].children.length <= 1) { say('最後の列は消せません'); return; }
        for (const tr of rows) tr.children[at]?.remove();
    } else if (what.startsWith('align')) {
        const how = what.slice(6);
        for (const tr of rows) {
            const c = tr.children[at];
            if (!c) continue;
            if (how === 'left') c.removeAttribute('style');
            else c.setAttribute('style', 'text-align:' + how);
        }
    }
    readChanged();
    setTimeout(tableBar, 0);
}

// 表示画面の書式のボタンの処理

/// caret が最後にあった、最上位のブロック。
///
/// **ボタンを押下した時点では、caret の位置はもう取得できない。** 書式のボタンの列のボタンを押下すると
/// フォーカスはボタンへ移り、選択も解除される。そのとき `getSelection()` を呼んでも
/// 位置は返らず、挿入する内容はノートの末尾に入ってしまう（図がノートのいちばん下に入る原因）。
/// そのため、**caret が動いたときに位置を記録しておく**。
let caretAt = null;

document.addEventListener('selectionchange', () => {
    const box = el('read');
    const sel = getSelection();
    if (!sel || !sel.rangeCount) return;
    let n = sel.getRangeAt(0).startContainer;
    if (n.nodeType === 3) n = n.parentNode;
    if (!n || !box.contains(n)) return;
    // 文字と文字のあいだの位置（切り出しの範囲の `caretSpot`・依頼 461）と、ブロック（依頼 204）を記録する。
    // **二つは別のものを記録している。** 絵文字は前者の位置に挿入され、記号は後者のブロックに適用される。
    markCaret(box);
    while (n && n.parentElement !== box) n = n.parentElement;
    if (n) caretAt = n;
});

function caretBlock() {
    const box = el('read');
    const sel = getSelection();
    if (sel && sel.rangeCount) {
        let n = sel.getRangeAt(0).startContainer;
        if (n.nodeType === 3) n = n.parentNode;
        if (n && box.contains(n)) {
            while (n && n.parentElement !== box) n = n.parentElement;
            if (n) return n;
        }
    }
    // フォーカスが外れたあとは、最後に caret があったブロックを返す。そのブロックがまだ画面にある場合だけ。
    if (caretAt && box.contains(caretAt)) return caretAt;
    return box.lastElementChild;
}

/// 選択した文字の書式をその場で変える処理。
///
/// `execCommand` は古い API だが、**`contenteditable` で選択した範囲に
/// 書式を付ける方法は、現在も実質これしかない**。付くのは `<b>` や `<i>` で、
/// 文字に戻すときに `**` や `*` になる（`inlineToMd`）。
function readDress(cmd) {
    const box = el('read');
    box.focus();
    const sel = getSelection();
    const had = sel && !sel.isCollapsed;
    // **見出しは対象から除く。** 見出しは既に太字で表示される。見た目が変わらないのに
    // `## **見出し**` と記号だけが増えると、次の再描画で「何も変わって
    // いない」ように見えて、同期先では差分になるため。
    //
    // 選択した範囲が見出しだけなら、何もしない。見出しが含まれる場合は、見出しを
    // 除いた範囲に適用し直す。
    if (had && cmd === 'bold') {
        // 見出しを除いた範囲は、切り出しの範囲の関数（`dressRange`）が決める（依頼 777）。
        const r = dressRange(box);
        if (!r) return;                             // 見出しだけの場合は何もしない
        sel.removeAllRanges();
        sel.addRange(r);
    }
    document.execCommand(cmd);
    // **書式を付けたあと、caret を書式の外へ移動する。**
    //
    // 選択した範囲に `<strong>` を付けると、caret はその中に残る。
    // そのままでは、続けて入力した文字まで太字になる（「あああ だけ太字にしたいのに、
    // その後もずっと太字」）。範囲を選択していた場合だけ、付けたタグの**すぐ後ろ**へ
    // caret を移動する。選択していない場合は「ここから太字」の意味のため、そのままにする。
    if (!had) { readChanged(); return; }
    const now = getSelection();
    if (now && now.rangeCount) {
        let n = now.getRangeAt(0).endContainer;
        if (n.nodeType === 3) n = n.parentNode;
        const dress = n.closest ? n.closest('strong, b, em, i, del, s, strike, code') : null;
        if (dress && el('read').contains(dress)) {
            const r = document.createRange();
            r.setStartAfter(dress);
            r.collapse(true);
            now.removeAllRanges();
            now.addRange(r);
        }
    }
    readChanged();
}

/// ブロックの種類を変える処理（見出し・箇条書き・引用）。
///
/// **判断は切り出しの範囲の関数（`blockAs`）で行う。** 判断の内容は、同じボタンをもう一度押下すると外す、
/// 一行は見出しか箇条書きの項目のどちらか一つ、表のセルでは箇条書きにしない、の三つである。
/// iPhone 版も同じ関数を呼ぶため、端末によって動作が異なることがない。
function readBlockAs(what) {
    const box = el('read');
    box.focus();
    if (!blockAs(box, what)) { say('表の中では使えません'); return; }
    readChanged();
}

/// caret のある行にチェックボックスを付ける（`checkLine`・デスクトップ版と iPhone 版で共通の関数）。
function readCheck() {
    const box = el('read');
    box.focus();
    if (!checkLine(box)) { if (inCell()) say('表の中では使えません'); return; }
    readChanged();
}

/// caret が表のセルの中にあるかを返す（表示画面）。
function inCell() {
    const sel = getSelection();
    let n = sel && sel.rangeCount ? sel.anchorNode : null;
    if (n && n.nodeType === 3) n = n.parentElement;
    const cell = n && n.closest ? n.closest('td, th') : null;
    return !!cell && el('read').contains(cell);
}

/// Markdown の文字そのものを書き換える処理（チェックボックス・リンク・表など）。
///
/// **いったん全体を文字に戻してから書き換え、再描画する。** 画面の DOM の上で書き換えようと
/// すると、チェックボックスや表のような「タグの構造が決まっているもの」を DOM の上で組み立て
/// 直すことになり、その部分だけ別の作り方が必要になるため。
async function readSourceEdit(change, node, stay, upto) {
    const box = el('read');
    // 書き換える対象は、通常は caret のあるブロックである。**図の編集画面を開く場合だけは
    // 別とする。** 右クリックは caret を動かさないため、右クリックされた要素を引数で渡す。
    const at = [...box.children].indexOf(node || caretBlock());
    if (at < 0) return;
    // **選択した範囲が二つ以上のブロックにまたがることがある**（依頼 644 の
    // コードブロック）。`upto` を渡すと、そこまでをまとめて `change` に渡し、
    // 返ってきた文字で置き換える。渡さない場合は、従来どおり 1 つのブロックだけを対象とする。
    const end = upto ? Math.max(at, [...box.children].indexOf(upto)) : at;
    const blocks = [...box.children].map((n) =>
        richBlock(n) ? n.dataset.md : (blockToMd(n) ?? ''));
    if (blocks.some((b) => b === undefined)) {
        say('この画面からは書き戻せません（図の元の文字が取れません）');
        return;
    }
    try {
        blocks.splice(at, end - at + 1, await change(blocks.slice(at, end + 1).join('\n\n')));
    } catch (e) {
        say('置けません: ' + why(e));
        return;
    }
    const body = blocks.filter((s) => s !== '').join('\n\n') + '\n';
    loading = true;
    // front matter の後ろの空行一つを、ここでも戻す。`readToMd` も同じ処理をしており、
    // ここだけ空行を詰めると、書式のボタンで一か所を直しただけのノートが**同期先で差分**になるため。
    editor.setValue(state.head ? '\n' + body : body);
    loading = false;
    state.dirty = true;
    await save();
    await drawRead();
    // **挿入したブロックの次に caret を置く。** 再描画で caret は消えるため、
    // 置き直さないと次に入力した文字がどこへ入るか分からない。
    //
    // `stay` の場合は、**その行の末尾に caret を残す**。チェックリストや引用は
    // 「この行をその形にする」ためのボタンで、押下した人はその行に入力を続けるため。
    // 次の行へ移すと、改行されたように見える（箇条書きは DOM を直接変更するので
    // そうならず、二つのボタンの動作が異なっていた）。
    landAfter(at, stay);
}

/// `n` 番目のブロックの次のブロックに caret を置く。
function landAfter(n, stay) {
    const box = el('read');
    const kids = [...box.children];
    let to = stay ? kids[n] : (kids[n + 1] || kids[kids.length - 1]);
    if (!to) return;
    // **ブロックの中に caret を置く。** 注記を挿入したら、その中の入力できる行に caret を置く。
    if (stay === 'inside') {
        to = kids[n + 1] || to;
        const inner = to.querySelector(':scope > p:not(.alert-h)');
        if (inner) to = inner;
        stay = false;
    }
    box.focus();
    const r = document.createRange();
    r.selectNodeContents(to);
    // その行に残る場合は行の末尾へ、次のブロックへ移る場合は先頭へ置く。
    r.collapse(!stay);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    caretAt = to;
    to.scrollIntoView({ block: 'nearest' });
}

const readMark = (kind, withWhat, stay) => readSourceEdit((md) =>
    ask('mark', { kind, with: withWhat || '', text: md }).then((r) => r.text), null, stay);

const readPut = (text) => readSourceEdit((md) => (md.trim() ? md + '\n\n' : '') + text);

/// 表示画面の「コードブロック」ボタンの処理。
///
/// **選択している文字があれば、それをコードブロックにする**（依頼 644・本人
/// 「文字を範囲選択した状態で『コードブロック』を押下すると、選択した文字じゃ
/// なく、その文字の下側にコードブロックがでてくる」）。
///
/// 太字も引用も選択した範囲に適用されるため、コードブロックも同じく選択した範囲に適用する。
///
/// **ブロック単位で囲む。** 段落の途中だけを選択しても、その段落全体がコードブロックに
/// なる。引用や箇条書き（`readBlockAs`）と同じ考え方で、ブロックの種類を
/// 変えるボタンはブロック単位で適用するため。二つ以上のブロックにまたがって選択した場合は、まとめて 1 つのコードブロックにする。
///
/// 何も選択していない場合は、空のコードブロックを下に挿入する（依頼 618）。中身は空のまま
/// 挿入する。サンプルの文字を入れると、利用者はまずその文字を削除することになるため。
function readFence() {
    const box = el('read');
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return readPut('```\n\n```');
    const r = sel.getRangeAt(0);
    const blockOf = (n) => {
        if (n && n.nodeType === 3) n = n.parentNode;
        if (!n || !box.contains(n)) return null;
        while (n && n.parentElement !== box) n = n.parentElement;
        return n;
    };
    const from = blockOf(r.startContainer);
    const to = blockOf(r.endContainer) || from;
    if (!from) return readPut('```\n\n```');
    return readSourceEdit((md) => {
        // **囲む記号は、中身にある記号より長くする。** 中に `` ``` `` があると、そこでコードブロックが
        // 終わり、続きが本文として表示されるため（Markdown の決まり）。
        const longest = Math.max(0, ...md.split('\n')
            .map((l) => /^(`{3,})/.exec(l)?.[1].length || 0));
        const wall = '`'.repeat(Math.max(3, longest + 1));
        return wall + '\n' + md + '\n' + wall;
    }, from, false, to);
}

/// vim モードのオンとオフを切り替える。**設定（歯車のアイコン）の中だけに置く。**
/// 書式のボタンの列には置かない。使う人は少なく、毎日表示する書式のボタンの列に置く必要は無いため。
/// 選択した値は保存する。
async function cmdVim() {
    const to = await askPick('vimモード', [
        { name: 'vim で入力する', sub: 'ノーマル / 挿入 / ビジュアル、`:w` も', value: true },
        { name: '通常の入力にする', sub: 'vim を使わない入力', value: false },
    ], vimOn ? 'いま オン（vim で入力）' : 'いま オフ（通常の入力）');
    if (to === null || to === vimOn) return;
    setVim(to);
}

/// 行番号の表示のオンとオフを切り替える。**「コード」の画面だけに関わる設定である。**
async function cmdLineNo() {
    const to = await askPick('行番号', [
        { name: '出す', sub: '「コード」の左に', value: true },
        { name: '出さない', value: false },
    ], lineNo ? 'いま オン' : 'いま オフ');
    if (to === null || to === lineNo) return;
    setLineNo(to);
}

/// マークダウンの書き方の一覧を表示する。**選択できる形で表示し、選択した書き方をその場に挿入する。**
/// 参照するだけの一覧にすると、利用者は読んだあとに自分で入力し直すことになるため。
async function cmdSyntax() {
    const rows = [
        ['見出し', '# 大きい見出し', '# から始める。## で一段小さく'],
        ['箇条書き', '- もの', '行の頭に - と空白'],
        ['番号つき', '1. ひとつめ', '1. 2. 3. と書く'],
        ['チェック', '- [ ] やること', '押してチェックできるようになります'],
        ['太字', '**ここが太字**', '前後を ** で挟む'],
        ['斜体', '*ここが斜体*', '前後を * で挟む'],
        ['取り消し線', '~~消す文字~~', '前後を ~~ で挟む'],
        ['コード', '`コード`', '前後を ` で挟む'],
        ['コードブロック', '```\nここに何行でも\n```', '``` の行で挟む（書式のボタンの列の「コードブロック」でも入ります）'],
        ['折りたたみ', '<details>\n<summary>見出し</summary>\n\n中身\n\n</details>',
         '押すと開いたり閉じたり。GitHub でも同じ形で畳めます'],
        ['リンク', '[リンクの文字](https://)', '角括弧が文字、丸括弧が行き先'],
        ['画像', '![説明](画像の場所)', '頭に ! を付けるとリンクではなく画像'],
        ['引用', '> 引用する文章', '行の頭に > と空白'],
        ['注記', '> [!NOTE]\n> 覚えておくこと', 'NOTE / TIP / IMPORTANT / WARNING / CAUTION'],
        ['区切り線', '---', 'ハイフン3 つだけの行'],
        ['表', '| a | b |\n|---|---|\n| 1 | 2 |', '縦棒で区切る'],
        ['図', '```mermaid\nflowchart LR\n  A --> B\n```', 'mermaid の書き方で図になる'],
    ];
    const pick = await askPick('マークダウンの書き方', rows.map(([name, ex, how]) => ({
        name, sub: how, key: ex.split('\n')[0], value: ex,
    })), '選ぶと、いま書いているところに入ります');
    if (pick === null) return;
    if (onRead()) readPut(pick);
    else if (editor) put(pick + '\n');
}

// 書式のボタンの列

/// **ボタンを押下すると、利用者が自分で入力するはずの記号が入る。** ファイルは Markdown のままで、
/// ボタンで入れた記号と手で入力した記号は区別できない。
///
/// 何を入れるかは `amber-core` の `markdown::marks` が決める。デスクトップ版が自分で
/// `#` を数えると、iPhone 版と動作が異なってしまうため。
///
/// 並び順は iPhone 版と同じとする。上の一列はノートでよく使う記号で、
/// 残りはたまにしか使わない記号である。**十四個のボタンを一列に並べると、毎回使う五個のボタンが探しにくくなる。**
const MARKS = [
    [
        ['見出し', '⌘1', () => onRead() ? readHeading() : applyMark('heading')],
        ['箇条書き', '⌘⇧8', () => onRead() ? readBlockAs('ul') : applyMark('line', '- ')],
        // **表のセルでは何もしない。** 適用すると、表のすべての行に `- [ ] ` が付くため。
        ['チェックリスト', '⌘⇧9', () => onRead() ? readCheck() : applyMark('line', '- [ ] ')],
        ['番号リスト', '⌘⇧7', () => onRead() ? readBlockAs('ol') : applyMark('line', '1. ')],
        ['太字', '⌘B', () => onRead() ? readDress('bold') : applyMark('wrap', '**')],
        ['画像', '', pickPicture],
        // **「フロー」は「画像」の隣に置く。** 図は使う人と使わない人に分かれる機能で、折りたたんだ
        // 二列目に置くと、使う人にも機能があることに気づかれないため。
        ['フロー', '', cmdDiagram],
        // **「絵文字」は一列目に置く。** 毎日の返事に使うもので、折りたたんだ二列目に置くと
        // 機能があることに気づかれないため（依頼 418）。
        ['絵文字', '', openEmoji, '😀'],
    ],
    [
        ['斜体', '⌘I', () => onRead() ? readDress('italic') : applyMark('wrap', '*')],
        ['取り消し線', '⌘⇧X', () => onRead() ? readDress('strikeThrough') : applyMark('wrap', '~~')],
        ['|'],
        ['リンク', '⌘K', () => onRead() ? readPut('[リンクの文字](https://)') : put('[](https://)', 1)],
        // **セルを空で出さない。** 空の表では利用者が「これで合っているのか」を
        // 判断できず、入力の前に手が止まるため。サンプルの文字が入っていれば、
        // 上から順に置き換えるだけで済む。
        ['表', '⌘⇧T', () => onRead()
            ? readPut('| 見出し | 見出し |\n| --- | --- |\n| 項目 | 項目 |')
            : putAfterBlock('| 見出し | 見出し |\n| --- | --- |\n| 項目 | 項目 |', 2)],
        ['水平線', '', () => onRead() ? readPut('---') : putAfterBlock('---')],
        ['|'],
        ['引用', "⌘'", () => onRead() ? readBlockAs('blockquote') : applyMark('line', '> ')],
        ['注記', '', cmdAlert],
        // **ボタンの名前は「コードブロック」とする**（依頼 618・本人の決定）。
        //
        // 書式のボタンの列のすぐ上に「コード」という画面の切り替えのラベルがあるため、**「コード」という名前の
        // ボタンは置かない**。同じ名前が二つあると、押下する前にどちらの機能か分からないため。
        // 「コードブロック」なら、画面のラベルとは別のものだと名前から分かる。**書式のボタンの列でいちばん
        // 長い名前**だが、二列目は横にスクロールするため、ほかのボタンを画面の外へ押し出さない
        // （狭い画面でも収まる）。
        //
        // **中身は空で挿入する。** サンプルの文字を入れると（表はそうしている）、
        // コードブロックでは**まずサンプルを削除することになる**ため。コードブロックに入れたいのは
        // 利用者自身の文字で、書き換えるためのサンプルではない。
        ['コードブロック', '', () => (onRead() ? readFence() : putFence())],
        // **折りたたみ**（依頼 619・本人「コードがめちゃくちゃ長くて見にくい」）。
        // 記法は `<details>` とする。GitHub がそのまま折りたたんで表示する形で、メモ帳で開いた
        // 人にも「折りたたんであるもの」と読めるため。ambər だけの記号は作らない。
        ['折りたたみ', '', () => (onRead() ? readPut(FOLD.trimEnd()) : putFold())],
    ],
];

/// いま打っているのは表示画面か。
///
/// **表示している画面ではなく、フォーカスの位置で判定する。** 二つの画面を並べて表示しているときは両方が見えて
/// いるため、どちらの画面の操作かは、利用者が入力している場所で決める。
function onRead() {
    if (view === 'read') return true;
    if (view === 'write') return false;
    const at = getSelection()?.anchorNode;
    return !!at && el('read').contains(at.nodeType === 3 ? at.parentNode : at);
}
/// 書式のボタンの列の二列目は初期状態では折りたたんである。開いたままにしたかどうかは保存しておく。
let moreMarks = false;

function drawMarks() {
    const box = el('marks');
    box.innerHTML = '';
    MARKS.forEach((row, n) => {
        if (n > 0 && !moreMarks) return;
        const r = document.createElement('div');
        r.className = 'r';
        // **「ほかの記号」のボタンはスクロールさせない。** 書式のボタンの列は狭い画面で横にスクロールするため、
        // ボタンが増えると「ほかの記号」が右へ押し出されて**画面の外**へ出てしまう。
        // 折りたたみと展開のボタンが見えないと、二列目があること自体が
        // 分からないため、スクロールするのは記号のボタンだけにして、このボタンは端に残す。
        const scroll = document.createElement('div');
        scroll.className = 'rs';
        r.append(scroll);
        for (const [name, key, , icon] of row) {
            if (name === '|') {
                const sep = document.createElement('div');
                sep.className = 'sep';
                scroll.append(sep);
                continue;
            }
            const b = document.createElement('button');
            // **ボタンには名前だけを表示し、アイコンは置かない。**
            //
            // アイコンだけのボタンは、初めて使う人には何のボタンか分からないため（本人の判断）。
            //
            // **分かりやすさを、翻訳の都合で犠牲にしない。** 他の言語に対応する際は、名前を
            // その国の言葉に置き換えればよい（アイコンにしても、`⌗` が「注記」だと
            // 分かる人はどの国にもいない）。名前にアイコンを添えることもしない。名前で意味が
            // 分かるところにアイコンを添えても、二度読むことになるだけのため。
            b.textContent = name;
            // **例外は「絵文字」のボタンだけとする**（依頼 419・本人の決定）。
            // 「絵文字」と書くより 😀 のほうが速く分かり、しかも
            // **翻訳が要らない**。押下すると表示されるもののサンプルがアイコンそのものであり、
            // このボタンだけはアイコンが名前より多くを伝えるため。
            if (icon) b.textContent = icon;
            b.title = key ? `${name}（${keyText(key)}）` : name;
            // 押下した時点でフォーカスを移さない。移すと、どこに挿入するかを
            // 決める手がかり（選択した範囲）が先に消えるため。
            b.onmousedown = (e) => e.preventDefault();
            b.onclick = () => {
                // 鍵の付いたノートには挿入しない（依頼 629）。表示画面は入力できない状態にして
                // あるが、書式のボタンの列のボタンは表示画面を通らずに文字を挿入するため。
                if (!canEdit()) { say('このノートはロックされています（「今だけ編集する」を押下すると編集できます）'); return; }
                const found = MARKS.flat().find((m) => m[0] === name);
                if (found) found[2]();
            };
            scroll.append(b);
        }
        if (n === 0) {
            // **記号のボタンのすぐ右に置く**（本人の指摘）。端に寄せると、押下するボタンから
            // いちばん遠くなるため。記号の列の続きに見えるほうが、「ほかにもある」ことも伝わる。
            //
            // **vim のボタンは置かない。** 使う人は少なく、毎日表示する
            // 書式のボタンの列に置く必要は無いため。vim モードは ⚙ の中にある。
            const sep = document.createElement('div');
            sep.className = 'sep';
            const more = document.createElement('button');
            // **ボタンは文字で表示する。** 「…」では押下するまで何が表示されるか分からないため。
            // 「ほかの記号」なら、押下する前に分かる。
            more.textContent = moreMarks ? 'たたむ' : 'ほかの記号';
            more.title = more.textContent;
            more.setAttribute('aria-expanded', String(moreMarks));
            more.classList.toggle('on', moreMarks);
            more.onclick = () => {
                moreMarks = !moreMarks;
                drawMarks();
                window.amber.remember({ moreMarks });
                if (editor) editor.layout();
            };
            scroll.append(sep, more);
        }
        box.append(r);
    });
}

/// 選択した範囲を core に渡し、返ってきた文字で置き換える。
///
/// 関数の名前を `mark` にしないのは、**葉のロゴを描く `mark(size)` が既にある**ためである。
/// 同じ名前にすると `mark(size)` を上書きし、デスクトップ版の左上に `[object Promise]` が表示される。
///
/// **位置は渡さない。** JS は UTF-16 の単位で数え、Rust は文字の単位で数えるため、
/// 絵文字が一つ含まれるだけで範囲の境目がずれる。そのため、選択した文字そのものを渡す。
async function applyMark(kind, withWhat) {
    if (!editor || view === 'read') return;
    const model = editor.getModel();
    let sel = editor.getSelection();
    // 行頭の記号と見出しは、範囲を選択していなくても caret のある行を対象とする。
    if (kind !== 'wrap') {
        // **注記の本文をすべて選択している場合は、注記のラベルの行も一緒に渡す**（依頼 771）。
        // 引用とチェックリストのボタンは注記を外す決まりで、本文の行だけを渡すと
        // 中身の無いラベル（`> [!NOTE]`）が残るため。ラベルを外すかどうかは core が決める。
        const top = alertTop(model, sel.startLineNumber, sel.endLineNumber);
        sel = new monaco.Selection(
            top || sel.startLineNumber, 1,
            sel.endLineNumber, model.getLineMaxColumn(sel.endLineNumber));
    }
    const before = model.getValueInRange(sel);
    let after;
    try {
        after = (await ask('mark', { kind, with: withWhat || '', text: before })).text;
    } catch (e) {
        say('置けません: ' + why(e));
        return;
    }
    const start = sel.getStartPosition();
    const rows = after.split('\n');
    const endLine = start.lineNumber + rows.length - 1;
    const endCol = (rows.length === 1 ? start.column : 1) + rows[rows.length - 1].length;
    // 範囲を選択せずに記号で挟んだ場合は、**caret を記号のあいだに置く**。利用者はそこに入力するため。
    const inside = kind === 'wrap' && before === '';
    const end = inside
        ? new monaco.Selection(start.lineNumber, start.column + (withWhat || '').length,
                               start.lineNumber, start.column + (withWhat || '').length)
        : new monaco.Selection(start.lineNumber, start.column, endLine, endCol);
    editor.executeEdits('marks', [{ range: sel, text: after }], [end]);
    editor.focus();
}

/// `from` 行目から `to` 行目（1 から数える）が注記の本文のすべてなら、注記のラベルの行の番号を返す（依頼 771）。
///
/// 本文の一部だけを選択している場合は `0` を返す。ラベルを渡すと、選択していない本文の行まで
/// 注記から外れるため。
function alertTop(model, from, to) {
    const quoted = (n) => n >= 1 && n <= model.getLineCount() && /^\s*>/.test(model.getLineContent(n));
    const label = (n) => /^\s*>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.test(model.getLineContent(n));
    for (let n = from; n <= to; n += 1) if (!quoted(n) || label(n)) return 0;
    if (quoted(to + 1)) return 0;
    let n = from - 1;
    while (quoted(n) && !label(n)) n -= 1;
    return quoted(n) && label(n) && n === from - 1 ? n : 0;
}

/// 表と水平線を、caret のあるブロックの**後ろ**に入れる（依頼 772・本人が決めた）。
///
/// caret の位置に入れると、表は行の先頭から始まらないため表にならず、元の行も2つに分かれて、
/// 見出し・項目・表が壊れるため。表示画面の表と水平線も「そのブロックの次」に入るので、2つの画面の結果をそろえる。
/// **前後には空行を入れる。** 段落のすぐ下の `---` は、ほかのアプリでは前の行を見出しにするため。
/// どのブロックの後ろかは core が決める（`blockEnd`）。
async function putAfterBlock(text, caret) {
    if (!editor || view === 'read') return;
    const model = editor.getModel();
    const pos = editor.getSelection().getStartPosition();
    let end;
    try {
        end = (await ask('blockEnd', { text: model.getValue(), line: pos.lineNumber - 1 })).line + 1;
    } catch (e) {
        say('置けません: ' + why(e));
        return;
    }
    const blank = (n) => n >= 1 && n <= model.getLineCount() && model.getLineContent(n).trim() === '';
    const there = (n) => n >= 1 && n <= model.getLineCount() && !blank(n);
    let head;
    let at;
    if (blank(end)) {
        // caret が空行にある場合は、その空行に入れる。
        head = there(end - 1) ? '\n' : '';
        at = new monaco.Range(end, 1, end, 1);
    } else {
        head = '\n\n';
        at = new monaco.Range(end, model.getLineMaxColumn(end), end, model.getLineMaxColumn(end));
    }
    const tail = there(end + 1) ? '\n' : '';
    const put = head + text + tail;
    const rows = (head + text.slice(0, caret === undefined ? text.length : caret)).split('\n');
    const line = at.startLineNumber + rows.length - 1;
    const col = (rows.length === 1 ? at.startColumn : 1) + rows[rows.length - 1].length;
    editor.executeEdits('marks', [{ range: at, text: put }], [new monaco.Selection(line, col, line, col)]);
    editor.focus();
}

/// ひな形の文字を挿入して、入力を始める位置に caret を置く。
///
/// `caret` は**挿入した文字の先頭から数えた文字数**で、その位置から入力できるように
/// する。省いた場合は、挿入した文字の末尾に caret を置く。**縦棒の数の管理は amber が行う**ため、
/// 配置の行（`:---`）の書き方を利用者が覚えている必要は無い。
// 絵文字

/// 絵文字の一覧は core が持っている（依頼 418）。**一度だけ取得する。**
let faces = null;
/// 最近使った絵文字。**記録するのは文字だけとする。** 名前は一覧から取得できるため。
let usedFaces = [];
/// いま表示しているグループ（`0` は「最近つかったもの」）。
let faceTab = 0;

/// 絵文字のパネルを表示する。
///
/// **押下して挿入するだけにする。** `:tada:` のような記法には対応しない
/// （本人：「僕でも :tada とか打たない」）。覚える記法が
/// 増えるだけで、ノートに残るのは同じ一文字のため。
///
/// **ノートに残すのは絵文字そのものとする。** `:tada:` と書いて表示のときだけ
/// 絵文字にする方法は採らない。amber の外では意味の分からない文字が残り、
/// 「表示画面のまま編集できる」こととも相性が悪いため（絵文字から名前は一意に決まらない）。
async function openEmoji() {
    if (!faces) {
        try {
            faces = await ask('emoji', {});
        } catch (e) {
            say('絵文字を表示できません: ' + why(e));
            return;
        }
        if (!usedFaces.length) usedFaces = [...faces.first];
    }
    const box = el('emoji');
    const find = el('emojifind');
    find.value = '';
    faceTab = 0;
    drawFaceTabs();
    drawFaces();
    box.hidden = false;
    // **パネルは、書式のボタンの列の「絵文字」ボタンの真上に表示する。** 真上に置かないと、
    // 押下したボタンと表示されたパネルの関係が分からないため。
    const from = [...el('marks').querySelectorAll('button')]
        .find((b) => b.title.startsWith('絵文字'));
    const r = (from || el('marks')).getBoundingClientRect();
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    box.style.left = Math.max(8, Math.min(r.left - w / 2 + r.width / 2, innerWidth - w - 8)) + 'px';
    box.style.top = Math.max(8, r.top - h - 8) + 'px';
    find.focus();
    setTimeout(() => document.addEventListener('mousedown', closeEmojiOnce), 0);
}

function closeEmoji() {
    el('emoji').hidden = true;
    document.removeEventListener('mousedown', closeEmojiOnce);
}
/// パネルの外を押下したら閉じる。**パネルの中と、書式のボタンの列の絵文字のボタンは「外」として扱わない。**
/// 絵文字のボタンの押下でここが閉じると、開閉が 1 回分ずれるため。
function closeEmojiOnce(e) {
    if (el('emoji').contains(e.target)) return;
    if (e.target.closest && e.target.closest('#marks button')?.title.startsWith('絵文字')) return;
    closeEmoji();
}

el('emojifind').oninput = () => drawFaces();
el('emojifind').onkeydown = (e) => {
    e.stopPropagation();
    if (e.code === 'Escape') { e.preventDefault(); closeEmoji(); return; }
    // **検索して Enter を押下すると、いちばん上の絵文字を挿入する。** 検索した人に、さらに
    // 目で探して押下する操作をさせないため。
    if (isEnter(e) && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        const first = shownFaces()[0];
        if (first) putFace(first.ch);
    }
};

function drawFaceTabs() {
    const tabs = el('emojitabs');
    // 先頭のタブは「最近つかったもの」とする。二度目からは、このタブだけで済む人が多いため。
    const all = [{ icon: '🕘', name: '最近つかったもの' },
        ...faces.groups.map((g) => ({ icon: g.icon, name: g.name }))];
    tabs.innerHTML = all.map((g, n) =>
        '<button data-n="' + n + '"' + (n === faceTab ? ' class="on"' : '')
        + ' title="' + escapeAttr(g.name) + '">' + g.icon + '</button>').join('');
    for (const b of tabs.querySelectorAll('button')) {
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => {
            faceTab = Number(b.dataset.n);
            el('emojifind').value = '';
            drawFaceTabs();
            drawFaces();
        };
    }
}

/// いま表示する絵文字の一覧を返す。**検索しているときはグループを無視する。** 検索した人が
/// 探しているのは絵文字であって、どのグループに属するかではないため。
function shownFaces() {
    const q = el('emojifind').value.trim().toLowerCase();
    const all = faces.groups.flatMap((g) => g.faces);
    if (q) return all.filter((x) => x.ch === q || x.words.toLowerCase().includes(q));
    if (faceTab === 0) {
        return usedFaces.map((ch) => all.find((x) => x.ch === ch) || { ch, words: '' });
    }
    return faces.groups[faceTab - 1].faces;
}

function drawFaces() {
    const grid = el('emojigrid');
    const rows = shownFaces();
    if (!rows.length) {
        grid.innerHTML = '<div class="none">見つかりません</div>';
        el('emojiname').textContent = '';
        return;
    }
    grid.innerHTML = rows.map((x, n) =>
        '<button data-n="' + n + '" title="' + escapeAttr(firstWord(x.words)) + '">'
        + escapeHtml(x.ch) + '</button>').join('');
    el('emojiname').textContent = firstWord(rows[0].words);
    for (const b of grid.querySelectorAll('button')) {
        const x = rows[Number(b.dataset.n)];
        // マウスボタンを押し下げた時点でフォーカスを移さない。移すと、挿入する位置（caret）が消えるため。
        b.onmousedown = (e) => e.preventDefault();
        b.onmouseenter = () => { el('emojiname').textContent = firstWord(x.words); };
        b.onclick = () => putFace(x.ch);
    }
}

/// 絵文字の名前の一覧（`words`）の最初の一語を返す。パネルの下に表示する名前として使う。
const firstWord = (words) => String(words || '').split(' ')[0] || '';

/// 選択された絵文字を、いま入力している位置へ挿入する。
///
/// **パネルは閉じない。** 絵文字は続けて入れることが多く（「👍✨」）、一つ挿入する
/// たびにパネルを開き直させないため。パネルを閉じるのは Esc を押下したときか、パネルの外を押下したときとする。
function putFace(ch) {
    // **二つの画面を並べて表示している場合は、記録した caret の位置で挿入先を決める。** パネルを押下した時点でフォーカスは
    // パネルの検索欄に移っているため、`onRead()`（現在の選択範囲）は表示画面を指さない。
    // そのままでは、表示画面に入力していた絵文字がコード画面へ入るため。
    const spotInRead = caretSpot && el('read').contains(
        caretSpot.startContainer.nodeType === 3 ? caretSpot.startContainer.parentNode : caretSpot.startContainer);
    if (onRead() || (view === 'split' && spotInRead)) {
        // **記録した位置へ caret を戻してから挿入する。** `focus()` だけでは caret が
        // 先頭へ移り、絵文字がノートの先頭に入るため（依頼 461）。
        if (!caretBack(el('read'))) el('read').focus();
        // 範囲を選択していた場合は、先に選択した範囲を削除する（依頼 770・Backspace と同じ削除のしかた）。
        cutSpan(el('read'));
        typeIn(ch);
    } else {
        put(ch);
    }
    // 「最近つかったもの」に追加する。**既にある絵文字は先頭へ移す**（同じ絵文字を二つにしない）。
    usedFaces = [ch, ...usedFaces.filter((x) => x !== ch)].slice(0, 24);
    window.amber.remember({ faces: usedFaces });
    if (faceTab === 0 && !el('emojifind').value.trim()) drawFaces();
}

function put(text, caret) {
    if (!editor || view === 'read') return;
    const sel = editor.getSelection();
    const start = sel.getStartPosition();
    const at = (n) => {
        const head = text.slice(0, n);
        const rows = head.split('\n');
        const line = start.lineNumber + rows.length - 1;
        const col = (rows.length === 1 ? start.column : 1) + rows[rows.length - 1].length;
        return new monaco.Selection(line, col, line, col);
    };
    editor.executeEdits('marks', [{ range: sel, text }],
                        [at(caret === undefined ? text.length : caret)]);
    editor.focus();
}

/// ブロックを挿入して、caret をその中に置く（依頼 618・619）。
///
/// **行の途中に挿入すると、ブロックにならない。** `` ``` `` も `<details>` も行の
/// 先頭に無いとただの文字として扱われる。`もとの一行。```` の形でつながって入ると、**コードブロックが
/// 始まらないまま次の行を取り込み**、「表示」画面に空のコードブロックが表示されるため。
/// 入力している行に文字がある場合は、先に改行する。
function putBlock(text, caret) {
    if (!editor) return;
    const pos = editor.getSelection().getStartPosition();
    const before = editor.getModel().getLineContent(pos.lineNumber).slice(0, pos.column - 1);
    const head = before.trim() ? '\n' : '';
    put(head + text, head.length + caret);
}

/// コードブロック（`` ``` ``）を挿入し、caret を囲みの中に置く。
function putFence() {
    putBlock('```\n\n```\n', 4);
}

/// 折りたたみ（`<details>`）を挿入し、caret を見出しの文字の先頭に置く。
///
/// **サンプルの文字を入れる**（表と同じ・依頼 619）。空で挿入すると、利用者は「ここに何を
/// 書くのか」を思い出すところから始めることになるため。上から順に置き換えるだけで済むようにする。
const FOLD = '<details>\n<summary>見出し</summary>\n\n中身\n\n</details>\n';
function putFold() {
    putBlock(FOLD, '<details>\n<summary>'.length);
}

/// 画像をノートと同じフォルダに保存して、リンクを挿入する。
///
/// **画像はノートと同じフォルダに保存する。** 同期しているフォルダを別の端末で開いたとき、
/// 画像だけが同期されないノートでは「削除されたのか、元から無いのか」が分からないため。
async function pickPicture() {
    if (!state.open) return;
    const file = await window.amber.pickFile(
        [{ name: '画像', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'] }]);
    if (!file) return;
    const got = await window.amber.fileBytes(file);
    if (!got) { say('その画像は読めません'); return; }
    await attach(got.b64, got.ext);
}

async function attach(b64, ext) {
    try {
        const r = await ask('image', { note: state.open.path, b64, ext });
        // **どちらの画面でもリンクを挿入する。** `put` は「表示」画面では何もせずに戻るため、
        // 画面を確認せずに `put` を呼ぶと、**画像はフォルダに保存されたのに
        // リンクがどこにも入らない**。その結果、どのノートからも参照されない画像が
        // `attachments/` にたまる（ほかの記号は、書式のボタンの列の処理で画面を確認している）。
        if (onRead()) await readPut(`![](${r.link})`);
        else put(`![](${r.link})\n`);
        zonesSoon();
    } catch (e) {
        say('画像を置けません: ' + why(e));
    }
}

// 表示画面

/// いま右側に表示している画面。`write` / `read` / `split` のいずれか。
///
/// **二つの画面は重ねずに横へ並べる。** 同じ場所に重ねて片方を `display:none` にすると、
/// Monaco の `automaticLayout` が幅ゼロのまま測り、表示を戻したときに折り返しが
/// 直るまで一瞬レイアウトが崩れるため。非表示にするのは片方だけで、並び順は変えない。
/// **初期設定は「表示」とする。** ノートを開いて最初に見たいのは整形された内容で、記号の並びではないため。
/// 書きたくなったら、表示画面のままその場で入力できる。
let view = 'read';
/// ノートだけを大きく表示する状態（Inkdrop の distraction free と同じ機能）。
let zen = false;
/// 再描画の世代番号。遅れて返ってきた古い HTML で、新しい画面を上書きしないために使う。
let readSeq = 0;
/// 再描画を遅らせるタイマー。**書き戻しの `readTimer` とは別のもの**である。
/// こちらは「入力したので再描画する」、`readTimer` は「入力したので書き戻す」ためのタイマー。
let drawTimer = null;

/// front matter を戻した、ファイルにあるとおりの内容を返す。
///
/// **チェックボックスの行番号は、この内容で数えた行番号である。** 本文だけを渡すと、
/// front matter の行数の分だけずれた行のチェックボックスに印が付くため。
function whole() {
    return state.head + (editor ? editor.getValue() : '');
}

function applyView() {
    // **カレンダーを表示しているあいだは、ノートの画面を非表示にする**（依頼 478）。
    // 同じ場所を使うため、両方は表示できない。
    el('cal').hidden = !calOn;
    const open = !!state.open && !calOn;
    // **上部のバーは常に表示する。** 設定（⚙）はノートを開いていなくても必要なため。
    // 「保存場所を変える」は、ノートが一つも無いときにこそ使う操作である。
    el('top').hidden = false;
    for (const id of ['title', 'views', 'fontbtns', 'count2', 'state', 'dots', 'tocbtn']) el(id).hidden = !open;
    el('blank').hidden = open || calOn;
    el('work').hidden = !open;
    if (calOn) el('stripwrap').hidden = true;
    el('ed').hidden = !open || view === 'read';
    el('read').hidden = !open || view === 'write';
    el('toc').hidden = !open || !tocOn;
    // **表示画面でも書式のボタンの列を表示する。** 書式のボタンの列は記号を覚えていない人のためのもので、
    // 記号が見えない表示画面でこそ必要なため。
    document.body.classList.toggle('reading', false);
    document.body.classList.toggle('split', view === 'split');
    document.body.classList.toggle('zen', zen);
    for (const b of document.querySelectorAll('#views button[data-view]')) {
        b.classList.toggle('on', b.dataset.view === view);
    }
    // 幅が変わったため、エディタのレイアウトを計算し直す。**非表示の反映が終わった後で行う**（現在のフレームでは
    // まだ古い幅しか取得できないため）。
    if (editor && view !== 'read') setTimeout(() => editor.layout(), 0);
    // **再描画の完了を待つ Promise を返す。** 画面を切り替えたあとに「直前の位置」へ
    // caret を置くには、表示画面の再描画が終わってから置く必要があるため。
    // 終わる前に置くと、選択範囲が古い DOM のものになり、caret を置けない。
    const drawn = open && view !== 'write' ? drawRead() : Promise.resolve();
    if (open && tocOn) drawToc();
    return drawn;
}

/// いま参照している（入力している）のがファイルの何行目かを返す（`headLines` は下にある）。
///
/// 同じノートなら、画面を切り替えても同じ位置を表示する。切り替えた
/// 先で毎回先頭へ移ると、**切り替えるたびに位置を探し直す**ことになるため。
function whereAmI() {
    if (view === 'write' && editor) {
        return editor.getPosition().lineNumber - 1 + headLines();
    }
    // 表示画面の場合は caret のあるブロックとする。caret が無ければ、画面の上端に表示されているブロックとする。
    const rd = el('read');
    let n = getSelection()?.anchorNode;
    if (n && n.nodeType === 3) n = n.parentElement;
    let at = n && rd.contains(n) ? n.closest('#read > *') : null;
    if (!at) {
        const top = rd.getBoundingClientRect().top;
        for (const b of rd.children) {
            if (b.getBoundingClientRect().bottom > top + 4) { at = b; break; }
        }
    }
    const line = at && Number(at.dataset.line);
    return Number.isNaN(line) || line === null || at === null ? -1 : line;
}

/// 切り替えた先の画面で、指定した行の位置に caret を置く。
///
/// **図の中には caret を置かない。** 図は caret を置けないブロックで、caret を置くと
/// 押下するものが入力するものに見えるため。**図の一つ上**に置く（本人の言葉で
/// 「マーメイドのちょっと上にカーソルがあればいい」）。
function goToLine(line) {
    if (line < 0) return;
    if (view !== 'read' && editor) {
        const at = Math.max(line - headLines(), 0) + 1;
        const last = editor.getModel().getLineCount();
        const n = Math.min(at, last);
        editor.revealLineNearTop(n);
        editor.setPosition({ lineNumber: n, column: 1 });
        return;
    }
    const rd = el('read');
    let hit = null;
    for (const b of rd.children) {
        const from = Number(b.dataset.line);
        if (Number.isNaN(from)) continue;
        const span = Number(b.dataset.span) || 1;
        if (from <= line && line < from + span) { hit = b; break; }
        if (from > line) break;
        hit = b;
    }
    if (!hit) return;
    hit.scrollIntoView({ block: 'center' });
    // caret を置けないブロック（図・コードブロック・画像）の場合は、その一つ上の入力できるブロックに置く。
    let land = hit;
    while (land && richBlock(land)) land = land.previousElementSibling;
    // **フォーカスを移してから caret を置く。** 置くだけでは、画面にフォーカスが無いあいだの
    // 選択範囲はどの要素にも属さず、そのまま入力しても文字が入らないため
    // （`setView` は「表示」に切り替えるときにフォーカスを外すため、そのあとにこの処理が必要になる）。
    if (land && rd.isContentEditable) {
        rd.focus();
        landAt(land, null);
    }
}

async function setView(v) {
    // **Markdown 以外のファイルは、表示画面に切り替えない**（依頼 668）。`⌘E` も上部のバーの
    // ボタンもこの関数を呼ぶため、ここ一か所で断る。表示画面で開いて保存すると
    // `# ` が見出しに変換され、**動かないコードができるため。**
    if (v !== 'write' && state.guest && state.open && !isMd(state.open.path)) {
        say('表示できるのは Markdown だけです（このファイルはそのまま直せます）');
        return;
    }
    // **失われる文字が無い場合は、待たずにその場で切り替える。** 呼び出した側は、この関数を
    // 待たずに次の行で `view` やエディタを使うため（`toSource`・`toggleRead`）。確認するときだけ待つ。
    if (v !== view && leaveLoses() && !(await mayLeaveRead())) return;
    // **画面を切り替える前に、表示していた位置を記録する。** 画面を切り替えたあとでは、
    // 前の画面の caret もスクロール位置も残っていないため。
    const at = whereAmI();
    view = v;
    const drawn = applyView();
    window.amber.remember({ view: v });
    if (v === 'read') document.activeElement?.blur();
    else if (editor) editor.focus();
    await drawn;
    goToLine(at);
}

/// 上部のバーにある画面の切り替えボタン 3 つ。**ボタンもキーも、同じ関数（`setView`）を呼ぶ。**
for (const b of document.querySelectorAll('#views button[data-view]')) {
    b.onclick = () => setView(b.dataset.view);
}

el('gear').onclick = (e) => {
    if (el('more').hidden) openMenu(e.currentTarget.getBoundingClientRect(), 'app');
    else closeMenu();
};
// 目次を開閉するボタン。メニューの「目次」と同じ関数（`toggleToc`）を呼ぶ。
// メニューだけにすると、利用者が目次の機能を見つけられないため、上部のバーにもボタンを置く
// （`#meta` の幅を固定したため、ボタンを置く幅は空いている。依頼 297）。
el('tocbtn').onclick = () => toggleToc();

el('dots').onclick = (e) => {
    if (el('more').hidden) openMenu(e.currentTarget.getBoundingClientRect());
    else closeMenu();
};

/// 「コード」の画面に行番号を表示するか。**初期設定では表示しない。** ノートは
/// 行番号で場所を示す文書ではないため、通常は行番号の列が不要である。
let lineNo = false;

function setLineNo(on) {
    lineNo = !!on;
    window.amber.remember({ lineNo });
    if (editor) editor.updateOptions({ lineNumbers: lineNo ? 'on' : 'off' });
}

/// 文字の大きさ。**編集画面と表示画面の大きさを同時に変える。** 片方だけを変えると、
/// 二つの画面を並べたときに同じノートが二つの大きさで表示されるため。
let fontStep = 0;
const FONT_BASE = 15;
const FONT_MIN = -4;
const FONT_MAX = 8;

function setFont(step, quiet) {
    fontStep = Math.max(FONT_MIN, Math.min(FONT_MAX, step));
    // 上限または下限に達したら、その方向のボタンを無効にする。押下しても変わらないのに
    // 押下できる見た目のままだと、ボタンが動作していないように見えるため。
    el('fontdown').disabled = fontStep <= FONT_MIN;
    el('fontup').disabled = fontStep >= FONT_MAX;
    // **保存した値を戻すだけの場合（`quiet`）は、設定を保存しない。** 保存すると、起動しただけで設定が書き換わるため。
    if (!quiet) window.amber.remember({ fontStep });
    const px = FONT_BASE + fontStep;
    if (editor) editor.updateOptions({ fontSize: px });
    el('read').style.fontSize = (px - 0.5) + 'px';
    // 起動時に保存した値を戻す場合は、メッセージを表示しない。起動した時点で表示する理由が無いため。
    if (!quiet && fontStep !== 0) say('文字の大きさ ' + px + 'px（' + keyText('⌘0') + ' で戻る）');
}

/// **Ctrl＋ホイールで文字の大きさを変える**（依頼 634・本人「無意識に実施したんだけど
/// 有効じゃなかったので、ちょっと違和感があったんだ」）。
///
/// ほとんどのデスクトップアプリがこの操作で文字の大きさを変えるため、利用者は無意識にこの操作をする。
/// `preventDefault` は必要である。呼ばないと Electron がウィンドウ全体を拡大し、ノートだけでなく上部のバーも列も大きくなるため。
///
/// **ホイールの移動量をためてから一段だけ変える。** トラックパッドのピンチ操作も同じ形（`ctrlKey` 付きの
/// ホイール）のイベントで届くが、一回のピンチで数十回のイベントが届くため、そのまま一段ずつ
/// 数えると最小から最大まで一瞬で変わってしまうため。
let zoomRoll = 0;
const ZOOM_NOTCH = 40;
window.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomRoll += e.deltaY;
    if (Math.abs(zoomRoll) < ZOOM_NOTCH) return;
    // **一回の処理で一段だけ変える。** マウスホイールの一目盛りで移動量が 120 ほど届くため、割り算で数えると
    // 一目盛りで二段も三段も変わってしまう。ためた移動量はここで 0 に戻す。
    const way = zoomRoll > 0 ? -1 : 1;   // ホイールを手前に回すと小さくする
    zoomRoll = 0;
    if (el('cal').hidden) setFont(fontStep + way);
    else setCalFont(calFontStep + way);
}, { passive: false });

// 上部のバーの「A−」「A＋」のボタン（依頼 623）。キーと同じ関数（`setFont`）を呼ぶ。
el('fontdown').onclick = () => setFont(fontStep - 1);
el('fontup').onclick = () => setFont(fontStep + 1);
el('fontdown').title = '文字を小さく（' + keyText('⌘−') + '）';
el('fontup').title = '文字を大きく（' + keyText('⌘+') + '）';

/// カレンダーの文字の大きさ（依頼 623）。**ノートの文字の大きさとは別に設定する。** セルの中の文字の大きさは
/// すべて `em` で指定しているため、表の基準の大きさを一つ変えれば全体が同じ比率で変わる。カレンダーの上部の
/// ボタンは大きくしない。大きくするたびにボタンの行が折り返し、押下したボタンの位置が変わるため。
let calFontStep = 0;
const CAL_FONT_BASE = 14;
const CAL_FONT_MIN = -3;
const CAL_FONT_MAX = 6;
function setCalFont(step, quiet) {
    calFontStep = Math.max(CAL_FONT_MIN, Math.min(CAL_FONT_MAX, step));
    const box = el('calbox');
    const px = CAL_FONT_BASE + calFontStep;
    for (const part of box.querySelectorAll('.body, .calnone')) part.style.fontSize = px + 'px';
    box.querySelector('.fdown').disabled = calFontStep <= CAL_FONT_MIN;
    box.querySelector('.fup').disabled = calFontStep >= CAL_FONT_MAX;
    if (quiet) return;
    window.amber.remember({ calFontStep });
    say('カレンダーの文字 ' + px + 'px');
}

function toggleRead() { setView(view === 'read' ? 'write' : 'read'); }
function toggleSplit() { setView(view === 'split' ? 'write' : 'split'); }

function setZen(on) {
    zen = on;
    if (el('zenbtn')) { el('zenbtn').innerHTML = ZEN_ICON(on); el('zenbtn').title = on ? '元の大きさに戻す（F12 か Esc）' : 'ノートだけを大きく（F12）'; }
    applyView();
    // 元の大きさに戻すときは、メッセージを表示しない。`say('')` を呼ぶと空のメッセージが表示されるため。
    if (on) say('ノートだけを大きく（F12 か Esc で戻る）');
}

/// いまの文字数と行数を表示する。
///
/// **数えるのは本文だけとする。** front matter（タイトル・タグ・作成日）はノートを
/// 説明する情報で、利用者が書いた量ではないため。語数ではなく文字数にしたのは、日本語には
/// 語の区切りが無いためである。空白で区切って数えると、一段落が「1 語」になる。
function drawCount() {
    if (!editor || !state.open) { el('count2').textContent = ''; return; }
    const t = editor.getValue();
    const chars = [...t.replace(/\s/g, '')].length;
    const lines = t ? t.split('\n').length : 0;
    el('count2').textContent = chars.toLocaleString() + ' 文字 ・ ' + lines + ' 行';
}

/// 入力の途中の再描画は、入力が止まってから行う。
function readSoon() {
    if (view === 'write') return;
    clearTimeout(drawTimer);
    drawTimer = setTimeout(drawRead, 260);
}

async function drawRead() {
    if (view === 'write' || !state.open) return;
    // **変換中は再描画しない。** 再描画すると未確定の文字が消えるため。再描画の要求は
    // 記録しておき、確定してから実行する（同期先の変更の取り込み・テーマの変更・
    // チェックボックスの押下）。同期先の変更の取り込みは待っても問題ない（ファイルは既に同期先の内容で、
    // こちらが書き戻すときに統合される）。
    if (composing) { drawAfter = true; return; }
    const seq = ++readSeq;
    // 描画を始めたときのノートを記録する。結果が返ってきたときに別のノートが開いていたら
    // 結果を捨てる。「コード」の画面へ切り替えてから別のノートを開くと再描画が
    // 実行されない。そのため、遅れて届いた前のノートの内容が、今のノートとして表示されてしまう。
    const of = state.open.path;
    let html;
    try {
        html = (await ask('html', { text: whole() })).html || '';
    } catch (e) {
        say('組めません: ' + why(e));
        return;
    }
    // 新しい要求に追い越された結果は捨てる。速く入力すると、古い結果が後から届くため。
    if (seq !== readSeq) return;
    if (!state.open || state.open.path !== of) return;
    // 空のノートでも入力を始められるように、空の段落を一つ置く。
    // `contenteditable` は中身が無いと caret を置く場所が無いため。
    el('read').innerHTML = html.trim() ? html : '<p data-line="' + headLines() + '" data-span="1"><br></p>';
    readDrawn(of);
    // **末尾には、常に caret を置ける空の行を置く。**
    //
    // 表や水平線でノートが終わっていると、その下に caret を置く方法が
    // 無いため（表の外側は表の一部ではないので、矢印キーでも出られない）。
    // 空のままなら文字に戻すときに除かれるため、ファイルの内容は変わらない。
    tailStop();
    // 先頭が図やコードブロックの場合は、その上にも caret を置ける空の行を置く（`tailStop` と対になる処理）。
    headStop(el('read'));
    // 空の注記と引用に、入力できる行を一つ置く。
    fillAlerts(el('read'));
    // **各ブロックに元の文字（`data-md`）を持たせる処理（`armRead`）を先に行う。** 画像や図はこのあと
    // タグを置き換える（`<pre>` → `<div class="mermaid">`、`<img>` → `<figure>`）。置き換える前に
    // 元の文字を持たせておかないと、引き継ぐ情報が無くなり、図を入れたノートで
    // 保存が何も通知せずに止まるため。
    armRead();
    findPictures();
    // 描いた直後の文字を控える。`syncRead` が、画面が変わっていないノートを保存しないため。
    readBase = { of, md: readToMd() };
    // **コードブロックの色付けを先に行い、図の描画はそのあとに行う。** 図の読み込みは `define` を一時的に
    // 隠す処理を含み、Monaco はそのあいだに言語の定義を読み込むことがある
    // （`rust.js` は `define` を呼ぶ）。処理が重なると、コードブロックと図の両方があるノートで
    // どちらかが失敗するため。並行して実行しても速くならないため、順に実行する。
    paintCode().then(drawDiagrams);
}

/// 末尾に空の段落を一つ置く（既に空の段落で終わっている場合は置かない）。
function tailStop() {
    const box = el('read');
    const last = box.lastElementChild;
    if (last && last.tagName === 'P' && !last.textContent.trim()) return;
    const p = document.createElement('p');
    p.append(document.createElement('br'));
    box.append(p);
}

/// front matter の行数を返す。空のノートに置く段落の行番号に必要なため。
function headLines() {
    return state.head ? state.head.split('\n').length - 1 : 0;
}

// 図（mermaid）

/// mermaid が大きさを測るために作成した一時的な要素を削除する。
///
/// `render(id, …)` は `#<id>` と `#d<id>` を `document.body` に作成して
/// 大きさを測る。成功した場合は mermaid が削除するが、**失敗した場合は残したままにする**。
/// 残った要素がたまると画面の上に並び、幅を持つためノートの表示が狭くなる。**そのため、呼び出した側が削除する。**
function sweepMermaid(id) {
    for (const at of [id, 'd' + id]) {
        const n = document.getElementById(at);
        // **`document.body` の直下にある要素だけを削除する。** mermaid は返す SVG にも
        // 渡した id をそのまま付けるため、id だけで削除すると**画面に挿入した
        // 図そのもの**が消え、図が 1 つも表示されなくなるため。
        // 削除の対象は、大きさを測るために作成された一時的な要素だけとする。
        if (n && n.parentElement === document.body) n.remove();
    }
    // 以前の描画で残った要素も、あわせて削除する。
    for (const x of document.body.querySelectorAll(':scope > [id^="dmmd"], :scope > [id^="dstudio"]')) {
        x.remove();
    }
}

/// **mermaid は、図のあるノートを開くまで読み込まない。** mermaid は 3.4MB あり、ほとんどの
/// ノートには図が無いため、起動のたびに読み込む必要は無い。
let Mermaid = null;
let mermaidSeq = 0;

/// 図に使う色。**円グラフも年表もマインドマップも、この十一色を使う**。図ごとに
/// 別の色の並びを持つと、同じノートの中で色の意味が変わるため。
///
/// フォルダの色（`PALETTE`）は使わない。フォルダの色は明るさも鮮やかさも同じくらいで、
/// 広い面積を塗ると古い印象の図になるため。7px の点と、円の三割を占める
/// 面積では、同じ色ではうまく見えない。
///
/// 明るさを上げ、鮮やかさを落とした**淡い色**にする。濃い色を並べると、
/// 円の面積の大半が暗い色になり、図全体が暗く見えるため。ノートの背景は白く、その上に
/// 置く図が背景より重く見える理由は無い。
///
/// 淡い色のため、**文字は白ではなく濃い茶色**にする（`pieSectionTextColor`）。
/// 明るい背景の上の白い文字は読めないため。
const FAMILY = [
    '#F7BD5C', '#8FC8E8', '#A8D9A8', '#C9AEE0', '#F7A99C', '#8ED9CE',
    '#EFDA8A', '#AEBBEE', '#F4B4CE', '#C6DE8E', '#D3D3D9',
];

/// 淡い色の上に置く文字の色。
const FAMILY_INK = '#3a2408';

/// 図の設定を返す。**背景の明暗に合わせる。** 図だけが白いと、暗いテーマの画面でまぶしいため。
function mermaidOpts() {
    // mermaid の既定の図は**紫と水色**で、ノートの背景とも琥珀色とも合わず、図だけが
    // 別のアプリから貼り付けたように見える。そのため `base` に色を渡して、いま適用して
    // いるテーマの色で描画する（テーマを変えると図の色も変わる）。
    const css = getComputedStyle(document.documentElement);
    const v = (name, or_) => (css.getPropertyValue(name) || '').trim() || or_;
    const dark = isDark();
    return {
        startOnLoad: false,
        // **書き損じの絵を、mermaid に描かせない。**
        //
        // 既定では、図の文字に誤りがあると mermaid は**エラーの赤い図を描いて
        // 残す**。その場所は `document.body` で、amber の `catch` ではその図を削除できない。
        // 入力するたびに描き直すため、一文字ごとに 1 つずつ増え、画面の上に
        // 「Syntax error in text」が並ぶ。残った図は幅を持つため、**ノートの表示が左へ狭くなる**。
        // 元に戻す（⌘Z）は文字を戻すだけで、残った図は削除されないため、
        // ノートを閉じて開き直すまで直らない。そのため、エラーの図を描かせない。
        suppressErrorRendering: true,
        theme: 'base',
        themeVariables: {
            background: v('--paper', '#fffdf8'),
            primaryColor: v('--rail', '#f3ecdf'),
            primaryTextColor: v('--ink', '#2a2011'),
            primaryBorderColor: v('--amber', '#f0a52b'),
            secondaryColor: v('--list', '#f8f3e8'),
            tertiaryColor: v('--paper', '#fffdf8'),
            lineColor: v('--ink-3', '#9a8a6f'),
            textColor: v('--ink', '#2a2011'),
            mainBkg: v('--rail', '#f3ecdf'),
            nodeBorder: v('--amber', '#f0a52b'),
            clusterBkg: v('--list', '#f8f3e8'),
            clusterBorder: v('--line', '#e4d9c4'),
            edgeLabelBackground: v('--paper', '#fffdf8'),
            // 円グラフの色。**mermaid の既定の鮮やかな12色は、琥珀色と並べると調和しない。**
            // そのため、図に使う11色（`FAMILY`）を渡して、図の色を統一する。
            ...Object.fromEntries(FAMILY.map((c, n) => ['pie' + (n + 1), c])),
            // 年表は `cScale` を参照する。渡さないと**灰色の帯が並ぶだけ**に
            // なり、「いつ何があったか」がすべて同じ重さに見えるため。
            // 文字は塗りの上に表示されるため、濃い色の上は白、明るい色の上は濃い茶色にする。
            ...Object.fromEntries(FAMILY.flatMap((c, n) => [
                ['cScale' + n, c],
                ['cScaleLabel' + n, light(c) ? '#2a2011' : '#ffffff'],
                ['cScaleInv' + n, c],
            ])),
            pieStrokeColor: v('--paper', '#fffdf8'),
            pieOuterStrokeColor: v('--line', '#e4d9c4'),
            pieTitleTextColor: v('--ink', '#2a2011'),
            pieSectionTextColor: FAMILY_INK,
            pieLegendTextColor: v('--ink-2', '#6b5a41'),
            pieOpacity: '1',
            fontSize: '14px',
            // ノードの文字の色。
            nodeTextColor: v('--ink', '#2a2011'),
            darkMode: dark,
        },
        // 円グラフの文字の大きさと線の色、年表とマインドマップの色を CSS で指定する。
        themeCSS: '.pieTitleText{font-size:15px;font-weight:700}'
            + '.slice{font-size:13px;font-weight:600}'
            + '.pieCircle{stroke:' + v('--paper', '#fffdf8') + ';stroke-width:2px}'
            + '.pieOuterCircle{stroke:' + v('--line', '#e4d9c4') + '}'
            + '.legend text{font-size:13px}'
            // 年表のラベルの文字。**縮小される分を見込んで大きめにする。** 出来事が
            // 増えるほど図は横に長くなり、長くなった分だけ全体が縮小されて文字も小さくなるため。
            + '.timeline text,.timeline tspan{font-size:15px}'
            + '.timeline .sectionTitle,.timeline .sectionTitle tspan{font-weight:700}'
            // マインドマップだけは `themeVariables` を参照しない。そのままでは灰色と藤色で
            // 描かれ、琥珀色のノートの上で**図だけが別のアプリ**のように見えるため、CSS で色を指定する。
            // 枝は円グラフと同じ十一色にして、中心は琥珀色にする。
            // **中心は、ただの丸い橙色にしない。** 濃い琥珀色で塗り、
            // 一段明るい琥珀色の枠線を付け、影を 1 つ付ける。枝より手前にある
            // ように見えないと、形から中心だと分からないため。
            + '.mindmap-node.section--1 circle.basic{fill:#C97F16;stroke:'
                + v('--amber', '#f0a52b') + ';stroke-width:3px;'
                + 'filter:drop-shadow(0 2px 5px rgba(0,0,0,.28))}'
            + '.mindmap-node.section--1 .nodeLabel{color:#fff;font-weight:700;font-size:15px}'
            + FAMILY.map((c, n) =>
                // 色が淡いため、枝の背景を 14% の濃さにすると背景と区別できない。
                // 塗りを濃くし、枠線は一段暗くして形がはっきり見えるようにする。
                '.mindmap-node.section-' + n + ' .node-bkg{fill:color-mix(in srgb,' + c
                    + ' 46%,' + v('--paper', '#fffdf8') + ');stroke:color-mix(in srgb,'
                    + c + ' 78%,#6b5a41)}'
                // **枝の文字の色は amber が指定する。** 指定しないと mermaid が
                // 塗りの色から文字の色を決め、明るい琥珀色の枝では薄い文字が薄い背景の上に
                // 表示されて読めないため。背景はどの枝も淡い色のため、文字はノートの文字の色でよい。
                + '.mindmap-node.section-' + n + ' .nodeLabel{color:'
                    + v('--ink', '#2a2011') + ';font-weight:600}'
                + '.mindmap-node.section-' + n + ' line{stroke:color-mix(in srgb,'
                    + c + ' 78%,#6b5a41);stroke-width:2px}'
                // 線は淡い色のままだと背景と区別できないため、一段暗くした色で描く。
                + '.edge.section-edge-' + n + '{stroke:color-mix(in srgb,'
                    + c + ' 72%,#6b5a41);stroke-width:2.5px}').join(''),
        flowchart: { curve: 'basis', padding: 14, nodeSpacing: 44, rankSpacing: 46, htmlLabels: true },
        pie: { textPosition: 0.62, useMaxWidth: true },
        sequence: { actorMargin: 44, mirrorActors: false },
        // 年表は、既定ではラベルが小さく、中の文字が読めない。「いつ何があった
        // か」を見る図のため、ラベルを広げて文字に余白を持たせる。
        timeline: {
            useMaxWidth: true, width: 168, height: 66,
            padding: 10, boxMargin: 12, boxTextMargin: 8,
            diagramMarginX: 22, diagramMarginY: 18, leftMargin: 70,
        },
        // 予定表は、既定では狭い幅に目盛りが詰まり、日付が重なって読めない。
        // 横幅いっぱいまで広げ、棒と余白を広げて、目盛りの文字の間隔を空ける。
        gantt: {
            // **広い幅で描いてから、表示できる幅まで縮小する。** 既定の幅では目盛りが
            // 重なって日付が読めない（`09/1009/12…` になる）ため。広い幅で描けば
            // 文字の間隔が空き、`useMaxWidth` が表示の幅に合わせて全体を縮小する。
            useWidth: 980, useMaxWidth: true,
            barHeight: 22, barGap: 7,
            topPadding: 48, leftPadding: 88, gridLineStartPadding: 32,
            fontSize: 12, sectionFontSize: 12, numberSectionStyles: 4,
        },
        // ノートは人が書いたもののため、図のラベルに書いた HTML は実行しない。
        securityLevel: 'strict',
        fontFamily: '-apple-system, "Hiragino Sans", "Yu Gothic UI", sans-serif',
    };
}

/// 図の種類を選択させて、図を作成する。
///
/// **利用者は mermaid の書き方を覚えなくてよい。** よく使う種類だけを表示し、項目の名前を
/// 入力させてひな形を挿入する。複雑な図は書き方を覚えた人が書けばよく、
/// それを画面に載せると「難しいもの」に見えて誰も使わなくなるため。
async function cmdDiagram() {
    const kind = await askPick('どんな図', [
        { name: '流れ図', sub: 'A → B → C。手順や段取りに', value: 'flow' },
        { name: '分かれ道', sub: '「はい / いいえ」で分かれる', value: 'branch' },
        { name: 'マインドマップ', sub: '一つの言葉から枝を広げる', value: 'mind' },
        { name: '年表', sub: 'いつ何があったか。日記や記録に', value: 'time' },
        { name: '予定表', sub: '棒で見る段取り（ガント）', value: 'gantt' },
        { name: '四象限', sub: '影響と期限で、やることの順を決める', value: 'quad' },
        { name: 'やりとり', sub: '誰が誰に何を、の順番', value: 'seq' },
        { name: '円グラフ', sub: '割合を見せる', value: 'pie' },
    ], '選ぶと骨組みが入ります。中の言葉は、あとから書き換えられます');
    if (kind === null) return;

    const ask3 = async (title, foot, or_) => {
        const v = await askText(title, or_ || '', foot);
        return v === null ? null : (v.trim() || or_ || '');
    };
    // 読点でも矢印でも区切れるようにする。利用者は入力しながら決めるため、
    // どちらで区切ったかを覚えていないため。
    const parts = (v) => v.split(/\s*(?:→|->|、|,)\s*/).filter(Boolean);
    const name = (n) => String.fromCharCode(65 + n);
    let md = '';

    if (kind === 'flow') {
        const v = await ask3('順に並べる言葉', '「→」か読点で区切ってください', '書く → 見直す → 出す');
        if (v === null) return;
        const step = parts(v);
        md = '```mermaid\nflowchart LR\n'
            + step.map((t, n) => '  ' + name(n) + '[' + t + ']').join('\n') + '\n'
            + step.slice(1).map((_, n) => '  ' + name(n) + ' --> ' + name(n + 1)).join('\n')
            + '\n```';
    } else if (kind === 'branch') {
        const q = await ask3('分かれ道の問い', '', '左利きですか？');
        if (q === null) return;
        const yes = await ask3('「はい」のとき', '', '左利きのハサミを使う');
        if (yes === null) return;
        const no = await ask3('「いいえ」のとき', '', '右利きのハサミを使う');
        if (no === null) return;
        md = '```mermaid\nflowchart LR\n  A{' + q + '}\n  B[' + yes + ']\n  C[' + no + ']\n'
            + '  A -->|はい| B\n  A -->|いいえ| C\n```';
    } else if (kind === 'mind') {
        const root = await ask3('まん中に置く言葉', '', '来年やること');
        if (root === null) return;
        const v = await ask3('そこから広げる言葉', '読点で区切ってください', '仕事、家、体、学び');
        if (v === null) return;
        md = '```mermaid\nmindmap\n  root((' + root + '))\n'
            + parts(v).map((t) => '    ' + t).join('\n') + '\n```';
    } else if (kind === 'time') {
        const title = await ask3('年表のタイトル', '', '今年');
        if (title === null) return;
        const v = await ask3('できごと', '「いつ: なに」を読点で区切ってください',
            '4月: 引っ越し、7月: 新しい仕事、11月: 旅行');
        if (v === null) return;
        const rows = parts(v).map((x) => {
            const m = /^(.*?)\s*[:：]\s*(.*)$/.exec(x.trim());
            return m ? '  ' + m[1] + ' : ' + m[2] : '  ' + x.trim() + ' : ';
        });
        md = '```mermaid\ntimeline\n  title ' + title + '\n' + rows.join('\n') + '\n```';
    } else if (kind === 'gantt') {
        const title = await ask3('予定表のタイトル', '', '段取り');
        if (title === null) return;
        const v = await ask3('やること', '「なに: 始まり, 何日」を読点で区切ってください',
            '下ごしらえ: 2026-09-10, 3d、本番: 2026-09-13, 5d');
        if (v === null) return;
        const rows = v.split(/\s*[、]\s*/).filter(Boolean).map((x, n) => {
            const m = /^(.*?)\s*[:：]\s*(.*)$/.exec(x.trim());
            return m ? '  ' + m[1] + ' :t' + n + ', ' + m[2] : '  ' + x.trim() + ' :t' + n + ', 1d';
        });
        md = '```mermaid\ngantt\n  title ' + title + '\n  dateFormat YYYY-MM-DD\n'
            + '  axisFormat %m/%d\n  section やること\n' + rows.join('\n') + '\n```';
    } else if (kind === 'quad') {
        const v = await ask3('置くもの', '「なに: 影響, 期限の近さ」を 0〜1 で。読点で区切ってください',
            '週報: 0.8, 0.9、片付け: 0.3, 0.2、勉強: 0.9, 0.2');
        if (v === null) return;
        const rows = v.split(/\s*[、]\s*/).filter(Boolean).map((x) => {
            const m = /^(.*?)\s*[:：]\s*([\d.]+)\s*,\s*([\d.]+)/.exec(x.trim());
            return m ? '  "' + m[1] + '": [' + m[3] + ', ' + m[2] + ']' : null;
        }).filter(Boolean);
        md = '```mermaid\nquadrantChart\n  title やることの優先順\n'
            + '  x-axis 期限遠 --> 期限近\n  y-axis 影響小 --> 影響大\n'
            + '  quadrant-1 すぐやる\n  quadrant-2 段取りする\n'
            + '  quadrant-3 あとで\n  quadrant-4 誰かに頼む\n' + rows.join('\n') + '\n```';
    } else if (kind === 'seq') {
        const a2 = await ask3('だれが', '', '私');
        if (a2 === null) return;
        const b2 = await ask3('だれに', '', '相手');
        if (b2 === null) return;
        const what = await ask3('なにを', '', 'お願いする');
        if (what === null) return;
        md = '```mermaid\nsequenceDiagram\n  participant ' + a2 + '\n  participant ' + b2 + '\n'
            + '  ' + a2 + '->>' + b2 + ': ' + what + '\n  ' + b2 + '-->>' + a2 + ': わかった\n```';
    } else {
        const v = await ask3('割合', '「名前 数」を読点で区切ってください', '仕事 5、家 3、ほか 2');
        if (v === null) return;
        const rows = v.split(/\s*[、,]\s*/).filter(Boolean).map((x) => {
            const m = /^(.*?)\s+([\d.]+)$/.exec(x.trim());
            return m ? '  "' + m[1] + '" : ' + m[2] : '  "' + x.trim() + '" : 1';
        });
        md = '```mermaid\npie showData\n' + rows.join('\n') + '\n```';
    }
    if (onRead()) await readPut(md);
    else put(md + '\n');
}

function loadMermaid() {
    if (Mermaid) return Promise.resolve(Mermaid);
    return new Promise((resolve, reject) => {
        // **Monaco のローダでは読み込まない。**
        //
        // mermaid のバンドルの中には、`define.amd` を検出して AMD モジュールとして登録する
        // 小さなパーサーが含まれている。ローダはその登録を mermaid として
        // 受け取るため、返ってくるのは `initialize` を持たない別のモジュールになる
        // （エラー「mermaid を読み込めません」の原因）。
        //
        // そのため、**`define` を一時的に隠してから、通常の `<script>` で読み込む。** バンドルは
        // 最後に `globalThis.mermaid` へ自身を登録する。
        //
        // **フラグ（`define.amd`）を消すだけでは足りない。** 中のパーサーは
        // `typeof define === 'function'` しか確認しておらず、フラグが無くても
        // 登録を行い、「無名の define は一つまで」のエラーで失敗するため。
        //
        // `define` を隠しているあいだに Monaco が言語の定義を読み込むと、今度は Monaco が
        // `define is not a function` で失敗する（図とコードブロックの両方があるノートで発生する）。
        // **そのため、コードブロックの色付けを先に終わらせてからこの関数を呼ぶ**
        // （`drawRead` を参照）。`define` を隠すのは初回の一度だけである。
        const keep = window.define;
        window.define = undefined;
        const back = () => { window.define = keep; };
        const tag = document.createElement('script');
        tag.src = 'vendor/mermaid/mermaid.min.js';
        tag.onload = () => {
            back();
            const lib = globalThis.mermaid;
            if (!lib || typeof lib.initialize !== 'function') {
                reject(new Error('mermaid を読み込めません（initialize がありません）'));
                return;
            }
            lib.initialize(mermaidOpts());
            Mermaid = lib;
            resolve(lib);
        };
        tag.onerror = () => {
            back();
            reject(new Error('vendor/mermaid が置かれていません（node gui/vendor.js）'));
        };
        document.head.append(tag);
    });
}

async function drawDiagrams() {
    const blocks = [...el('read').querySelectorAll('pre > code.language-mermaid')];
    if (!blocks.length) return;
    const seq = readSeq;
    let lib;
    try {
        lib = await loadMermaid();
    } catch (e) {
        say('図を読めません: ' + (e && why(e) ? why(e) : e));
        return;
    }
    if (seq !== readSeq) return;
    for (const code of blocks) {
        const src = code.textContent;
        const id = 'mmd' + (++mermaidSeq);
        try {
            const { svg } = await lib.render(id, src);
            if (seq !== readSeq) return;
            const box = document.createElement('div');
            box.className = 'mermaid';
            box.innerHTML = svg;
            // **元の文字と行番号を引き継ぐ。** 引き継がないと、文字に戻すとき
            // この図の中身がどこにも無く、**保存のたびに図が消える**ため。
            // 再描画でタグを置き換える処理では、置き換えた要素に必ず元の情報を引き継ぐ。
            keepMark(code.parentElement, box);
            code.parentElement.replaceWith(box);
        } catch (e) {
            // **描画できない図は、書いた文字のまま残す。** 削除すると、利用者が直す方法が無くなるため。
            if (seq !== readSeq) return;
            code.parentElement.classList.add('bad');
            code.parentElement.title = '図にできません: ' + (e && why(e) ? why(e) : e);
        } finally {
            sweepMermaid(id);
        }
    }
    // 置き換えたあとの要素にも、caret を置けないことを示す印と元の文字を付ける。
    if (seq === readSeq) armRead();
}

// 図の編集画面（図を見ながら、表で直す）

/// **書き方を覚えなくても、作成した図を直せるようにする。**
///
/// 図の作成（`cmdDiagram`）は選択するだけで済む。図の修正も、文字を書き換えるだけの方法にしない。
/// `flowchart LR` も `A -->|はい| B` も覚えていない人にとって、文字でしか直せない図は
/// 「作り直すしか方法が無いもの」で、それでは図を作成できるとは言えないため。
///
/// 図を押下すると、図の編集画面が開く。左に表、右に図を表示する。表を直すとその場で図が描き直される
/// ため、**意図どおりかを、保存する前に目で確認できる**。
///
/// **表に読み戻せない図でも、編集画面は開く。** 手で書いた複雑な図は表にならない
/// が、その場合は文字の入力欄を表示し、利用者は文字で直しながら右側で図を確認できる。
/// 編集画面を開けない図は無い。

/// 図の種類を判定する。
function mmdKind(src) {
    const head = src.split('\n').map((l) => l.trim())
        .find((l) => l && !l.startsWith('%%')) || '';
    if (/^(flowchart|graph)\b/.test(head)) return 'flow';
    if (/^pie\b/.test(head)) return 'pie';
    if (/^mindmap\b/.test(head)) return 'mind';
    if (/^timeline\b/.test(head)) return 'time';
    if (/^gantt\b/.test(head)) return 'gantt';
    if (/^quadrantChart\b/.test(head)) return 'quad';
    if (/^sequenceDiagram\b/.test(head)) return 'seq';
    return null;
}

/// 図の文字を、表に読み戻す。読み取れない場合は `null` を返す（その場合は文字で直す画面になる）。
///
/// **読み取れなかった行を、通知せずに除外しない。** 一部だけ読み取れた表を表示すると、直して
/// 保存した時点で読み取れなかった行が消え、消えたことに利用者が気づくのは何日も後に
/// なるため。そのため、一行でも読み取れなければ、表にすること自体をやめる。
///
/// 表にしない行（`dateFormat`、`x-axis`、注釈など）は **`head` にそのまま
/// 保持しておき、書き戻すときに戻す**。読み取れた行だけを組み立て直し、それ以外は元の文字のままとする。
function mmdParse(src) {
    const kind = mmdKind(src);
    if (!kind) return null;
    const live = src.split('\n').filter((l) => l.trim() !== '');
    if (!live.length) return null;

    // マインドマップだけは、**インデントが意味を持つ**（枝の深さを表す）ため、別の方法で読み取る。
    if (kind === 'mind') {
        const lines = live.slice(1).filter((l) => !l.trim().startsWith('%%'));
        const rootAt = lines.findIndex((l) => /^\s*root\(\(/.test(l));
        if (rootAt < 0) return null;
        const kids = lines.filter((_, i) => i !== rootAt);
        // 形を指定した枝（`枝[四角]`）は表にできない。表にすると形の指定が失われるため。
        if (kids.some((l) => /[[({]/.test(l.trim()))) return null;
        const deep = (l) => /^\s*/.exec(l)[0].length;
        // **インデントの幅を、深さの番号に変換する。** 空白が二つでも四つでも
        // 「一段下」は一段下のため、現れたインデントの幅を浅い順に並べて
        // 何番目かを深さとする。人が書いた図の空白の数に依存しないため。
        const steps = [...new Set(kids.map(deep))].sort((x, y) => x - y);
        const rows = kids.map((l) => ({ a: l.trim(), at: steps.indexOf(deep(l)) }));
        // 深さが二段以上増える行（親の無い孫）は、そのまま保持すると書き戻したときに
        // 形が変わるため、深さを詰めて親のある形にしておく。
        let top = 0;
        for (const r of rows) {
            r.at = Math.min(r.at, top);
            top = r.at + 1;
        }
        return {
            kind, first: 'mindmap', head: [], edges: [],
            title: (/root\(\((.*)\)\)/.exec(lines[rootAt]) || ['', ''])[1],
            rows,
        };
    }

    const first = live[0].trim();
    const head = [];
    const rows = [];
    const edges = [];
    /// ノードごとの色（流れ図だけ）。`{ ノードの ID: '#RRGGBB' }`
    const paint = {};
    let title = '';
    // タイトルを表に表示する種類の図だけ、タイトルの行を取り出す。表示しない種類の図では
    // `head` に残す。利用者が編集していない行を書き換えないため。
    const wantsTitle = !!(DIAGRAM_FORM[kind] || {}).title;

    for (const line of live.slice(1)) {
        const l = line.trim();
        if (l.startsWith('%%')) { head.push('  ' + l); continue; }
        if (wantsTitle && /^title\b/.test(l)) { title = l.replace(/^title\s*/, ''); continue; }

        if (kind === 'pie') {
            const m = /^"(.*)"\s*:\s*([\d.]+)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[2] }); continue; }
        } else if (kind === 'quad') {
            const m = /^"(.*)"\s*:\s*\[\s*([\d.]+)\s*,\s*([\d.]+)\s*\]$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[3], c: m[2] }); continue; }
            if (/^(x-axis|y-axis|quadrant-)/.test(l)) { head.push('  ' + l); continue; }
        } else if (kind === 'time') {
            const m = /^(.*?)\s*:\s*(.*)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[2] }); continue; }
        } else if (kind === 'gantt') {
            if (/^(dateFormat|axisFormat|excludes|todayMarker|tickInterval|weekday)\b/.test(l)) {
                head.push('  ' + l);
                continue;
            }
            // **section は一つまで読む。** section が二つある予定表を一つの表として読むと、
            // 書き戻したときに全部の行が一つの section へ移り、表には表示されない変更が起きるため。
            if (/^section\b/.test(l)) {
                if (head.some((h) => /^\s*section\b/.test(h))) return null;
                head.push('  ' + l);
                continue;
            }
            const m = /^(.*?)\s*:\s*(?:[^,]*,\s*)?(\d{4}-\d{2}-\d{2})\s*,\s*(.+)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[2], c: m[3] }); continue; }
        } else if (kind === 'seq') {
            // 登場する人は行から作り直すので、`participant` の行は保持しない。
            // 保持すると、名前を変更したときに古い名前の列がもう一つ表示されるため。
            if (/^participant\b/.test(l)) continue;
            const m = /^(\S+?)\s*(-->>|->>|-->|->)\s*(\S+?)\s*:\s*(.*)$/.exec(l);
            if (m) { rows.push({ a: m[1], b: m[3], c: m[4], dashed: m[2].startsWith('--') }); continue; }
        } else {
            const n = /^([A-Za-z_]\w*)\s*([[({])(.*?)[\])}]$/.exec(l);
            if (n) {
                rows.push({ id: n[1], a: n[3], shape: { '{': 'diamond', '(': 'round' }[n[2]] || 'box' });
                continue;
            }
            const e = /^([A-Za-z_]\w*)\s*-->\s*(?:\|(.*?)\|\s*)?([A-Za-z_]\w*)$/.exec(l);
            if (e) { edges.push({ from: e[1], b: e[2] || '', to: e[3] }); continue; }
            // ノードの色。**amber が書く形の `style` だけを読む。** 利用者が手で書いた
            // `style`（線の太さや破線）を色だけの表に入れると、書き戻したときに色以外の指定が
            // 消えるため。読めない形の場合は表にせず、図の編集画面の文字の入力欄で直させる。
            const c = NODE_STYLE.exec(l);
            if (c) { paint[c[1]] = c[3]; continue; }
        }
        return null;    // 読めない行が一つでもあれば、表にしない
    }
    if (!rows.length) return null;
    // 色はノードの行に持たせる。表の行と色の行を別々に持つと、ノードを削除したときに
    // 色の行だけが残り、削除したはずのノードが図に再び現れるため。
    for (const r of rows) if (paint[r.id]) r.color = paint[r.id];
    const dir = (/^(?:flowchart|graph)\s+(\w+)/.exec(first) || [])[1] || 'LR';
    return { kind, first, head, title, rows, edges, dir };
}

/// 表を、図の文字に書き戻す。
function mmdBuild(d) {
    const q = (t) => String(t ?? '').trim().replace(/"/g, '”');
    // ノードの名前に括弧や縦棒が含まれると、mermaid はそこで形の指定が終わったと解釈し、
    // 図が壊れる。利用者が入力できる欄なので、書き戻す際にこれらの文字を取り除く。
    const plain = (t) => String(t ?? '').trim().replace(/[[\]{}()|]/g, '');
    const live = d.rows.filter((r) => Object.values(r).some((v) => String(v ?? '').trim()));
    const head = d.head.join('\n');
    const body = (first, rows) =>
        [first, d.title ? '  title ' + d.title : '', head, rows.join('\n')]
            .filter((s) => s !== '').join('\n');

    if (d.kind === 'mind') {
        // 深さ一段につき空白を二つ付ける。中心が空白二つなので、一段目の枝は空白四つにする。
        return 'mindmap\n  root((' + (plain(d.title) || 'まん中') + '))\n'
            + live.map((r) => ' '.repeat(4 + (r.at || 0) * 2) + plain(r.a)).join('\n');
    }
    if (d.kind === 'pie') {
        return body(d.first, live.map((r) => '  "' + q(r.a) + '" : ' + (Number(r.b) || 0)));
    }
    if (d.kind === 'quad') {
        return body(d.first, live.map((r) =>
            '  "' + q(r.a) + '": [' + num(r.c) + ', ' + num(r.b) + ']'));
    }
    if (d.kind === 'time') {
        return body(d.first, live.map((r) => '  ' + (q(r.a) || '　') + ' : ' + q(r.b)));
    }
    if (d.kind === 'gantt') {
        return body(d.first, live.map((r, n) =>
            '  ' + q(r.a) + ' :t' + n + ', ' + (q(r.b) || '2026-01-01') + ', ' + (q(r.c) || '1d')));
    }
    if (d.kind === 'seq') {
        const who = [...new Set(live.flatMap((r) => [r.a, r.b]).map(plain).filter(Boolean))];
        return body(d.first, [
            ...who.map((w) => '  participant ' + w),
            ...live.filter((r) => r.a && r.b).map((r) =>
                '  ' + plain(r.a) + (r.dashed ? '-->>' : '->>') + plain(r.b) + ': ' + q(r.c)),
        ]);
    }
    const wrap = { box: ['[', ']'], round: ['(', ')'], diamond: ['{', '}'] };
    const seen = new Set(live.map((r) => r.id));
    return body('flowchart ' + (d.dir || 'LR'), [
        ...live.map((r) => {
            const [o, c] = wrap[r.shape] || wrap.box;
            return '  ' + r.id + o + (plain(r.a) || r.id) + c;
        }),
        // 削除したノードを指している線は書き戻さない。書き戻すと、mermaid が
        // 名前だけのノードを自動で作り、削除したはずのノードが図に再び現れるため。
        ...d.edges.filter((e) => seen.has(e.from) && seen.has(e.to)).map((e) =>
            '  ' + e.from + ' -->' + (e.b.trim() ? '|' + plain(e.b) + '|' : '') + ' ' + e.to),
        // 色の行は最後にまとめて書く。ノードと線の行が先にあるほうが、コードのままでも
        // 図の形を先に読み取れるため。
        ...live.filter((r) => r.color).map((r) => nodeStyle(r.id, r.color)),
    ]);
}

// ノードの色

/// 図のノードの色。**色の名前は amber のどこでも同じ十一色**（フォルダの色と同じ）とする。
/// 利用者が覚える色の名前を、画面ごとに増やさないため。
///
/// 表示画面では**色を淡くして塗り、元の濃い色で枠線を引く**。濃い色のまま塗ると
/// ノードの中の文字が読みにくくなり、色によって白い文字に替える必要が生じるため。
/// 淡い背景であれば、文字の色はいつも同じ濃い色でよい。
const NODE_INK = '#3a2408';

/// amber が書く `style` の形。**`mmdParse` はこの形だけを読み戻す。**
const NODE_STYLE =
    /^style\s+([A-Za-z_]\w*)\s+fill:(#[0-9A-Fa-f]{6}),stroke:(#[0-9A-Fa-f]{6}),color:(#[0-9A-Fa-f]{6})$/;

/// 白と混ぜて淡くする。`keep` はもとの色の割合。
function soften(hex, keep) {
    const n = parseInt(String(hex).slice(1), 16);
    if (!Number.isFinite(n)) return hex;
    const mix = (v) => Math.round(v * keep + 255 * (1 - keep));
    return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255]
        .map((v) => mix(v).toString(16).padStart(2, '0')).join('').toUpperCase();
}

/// 一つのノードの `style` の行を作る。
function nodeStyle(id, hex) {
    return '  style ' + id + ' fill:' + soften(hex, 0.22)
        + ',stroke:' + String(hex).toUpperCase() + ',color:' + NODE_INK;
}

/// 値を 0〜1 に収める。**入力を誤っても図が壊れないようにするため。**
/// 四象限の図は、枠の外の点を表示しないので、点が消えたように見える。
function num(v) {
    const n = Number(String(v ?? '').trim());
    return Number.isFinite(n) ? Math.min(Math.max(n, 0), 1) : 0.5;
}

/// この色の上に濃い色の文字を置けるかを返す。**塗りの明るさで判断する。**
/// 白い文字は明るい黄色の上では読めず、濃い文字は深い青の上では読めないため。
/// 人の目が感じる明るさは色ごとに重みが異なるので、赤・緑・青に重みを掛けて計算する。
function light(hex) {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    return (r * 0.299 + g * 0.587 + b * 0.114) > 150;
}

/// 図の種類ごとの表の形。**列の名前をそのまま説明にする。** 列の名前が「なに」「いつ」
/// であれば、何を入力すればよいかを別に書かなくて済むため。
const DIAGRAM_FORM = {
    // 流れ図だけは表が二つ（ノードと線）なので、デスクトップ版は `studioFlow` が別に描画する。
    // **それでも `cols` は書いておく。** iPhone 版はここを読んで欄を作るので、
    // `cols` が無いと「形は選択できるのに名前を入力する欄が無い」画面になるため。
    flow: {
        name: '流れ図', add: '図形を追加',
        cols: [{ k: 'a', label: '図形の中の文字', w: 3, ph: '書く' }],
    },
    pie: {
        name: '円グラフ', title: 'タイトル', add: '割合を追加',
        cols: [{ k: 'a', label: '名前', w: 3, ph: '仕事' },
               { k: 'b', label: '数', w: 1, ph: '5' }],
    },
    quad: {
        name: '四象限', title: 'タイトル', add: 'やることを追加',
        cols: [{ k: 'a', label: 'やること', w: 3, ph: '週報' },
               { k: 'b', label: '影響', w: 1, ph: '0.8', slide: true },
               { k: 'c', label: '期限の近さ', w: 1, ph: '0.9', slide: true }],
    },
    time: {
        name: '年表', title: 'タイトル', add: 'できごとを追加',
        cols: [{ k: 'a', label: 'いつ', w: 1, ph: '4月' },
               { k: 'b', label: 'なに', w: 3, ph: '引っ越し' }],
    },
    gantt: {
        name: '予定表', title: 'タイトル', add: 'やることを追加',
        cols: [{ k: 'a', label: 'やること', w: 3, ph: '下ごしらえ' },
               { k: 'b', label: '始まり', w: 1, ph: '2026-09-10', date: true },
               { k: 'c', label: '長さ', w: 1, ph: '3d' }],
    },
    mind: {
        name: 'マインドマップ', title: 'まん中', add: '枝を追加', deep: true,
        cols: [{ k: 'a', label: '枝', w: 1, ph: '仕事' }],
    },
    seq: {
        name: 'やりとり', title: 'タイトル', add: 'やりとりを追加',
        cols: [{ k: 'a', label: 'だれが', w: 2, ph: '私' },
               { k: 'b', label: 'だれに', w: 2, ph: '相手' },
               { k: 'c', label: 'なにを', w: 3, ph: 'お願いする' },
               { k: 'dashed', label: '応答', w: 0, check: true }],
    },
};

const FLOW_SHAPE = [['box', '四角'], ['round', '丸み'], ['diamond', 'ひし形']];
const FLOW_DIR = [['LR', '左から右'], ['TD', '上から下'], ['RL', '右から左'], ['BT', '下から上']];

let studio = null;
let studioTimer = 0;

/// 図の編集画面を開く。`node` は表示画面の図（`.mermaid`）か、描画できなかったコードブロック。
async function studioOpen(node) {
    const md = node && node.dataset ? node.dataset.md : undefined;
    if (md === undefined) { say('この図の元の文字が取れません'); return; }
    const src = fenceBody(md);
    if (src === null) { say('図ではありません'); return; }
    const data = mmdParse(src);
    studio = { node, data, text: src, raw: !data, good: '' };
    el('studio').hidden = false;
    studioDraw();
    studioShow();
}

/// ` ```mermaid ` の中身を取り出す。図でなければ `null`。
function fenceBody(md) {
    const m = /^`{3,}\s*mermaid\s*\n([\s\S]*?)\n?`{3,}\s*$/.exec(String(md).trim());
    return m ? m[1] : null;
}

/// 現在の表（またはコード）から、図のコードを作る。
function studioText() {
    return studio.raw ? studio.text : mmdBuild(studio.data);
}

function studioClose() {
    el('studio').hidden = true;
    clearTimeout(studioTimer);
    studio = null;
    el('read').focus();
}

/// 編集した図を、ノートへ書き戻す。
async function studioOk() {
    const md = '```mermaid\n' + studioText().trim() + '\n```';
    const node = studio.node;
    studioClose();
    await readSourceEdit(() => md, node);
}

// 表を描く

function studioDraw() {
    const box = el('studio');
    const spec = studio.data ? DIAGRAM_FORM[studio.data.kind] : null;
    box.querySelector('.kind').textContent = spec ? spec.name : '図';
    const swap = box.querySelector('#studioswap');
    // 図の編集画面は、表で直すことを主とし、コードで直すことは補助とする（本人が決めた）。
    // ボタンには、いま表示していない側の名前を表示する。
    swap.textContent = studio.raw ? '図で直す' : 'コードで直す';
    // 表として読み戻せなかった図は、表に切り替えられない。押下できるように見えて
    // 何も起きないボタンより、押下できないと分かるボタンのほうがよいため、ボタンを無効にする。
    swap.disabled = studio.raw && !studio.data;
    swap.title = swap.disabled
        ? 'この図は表にできません（手で書いた形）。コードで直してください'
        : '';

    const form = box.querySelector('.form');
    form.textContent = '';
    if (studio.raw) { form.append(studioRaw()); return; }
    const d = studio.data;

    if (spec.title !== undefined) {
        form.append(studioField(spec.title, d.title, (v) => { d.title = v; studioShow(); }));
    }
    if (d.kind === 'flow') {
        form.append(studioPick('向き', FLOW_DIR, d.dir, (v) => { d.dir = v; studioShow(); }));
        form.append(studioFlow());
        return;
    }
    form.append(studioRows(spec.cols, d.rows, spec.add, () =>
        Object.fromEntries(spec.cols.map((c) => [c.k, c.check ? false : ''])), spec.deep));
    if (spec.deep) {
        form.append(tag('div', 'note',
            '「→」で一段深く、「←」で一段浅く。枝の下に枝を、'
            + 'そのまた下にも書けます（mermaid の枝と枝のあいだには文字を置けないので、'
            + '間に入れたい言葉は、一段下の枝として追加してください）。'));
    }
}

/// タイトルのような、一つだけの入力欄を作る。
function studioField(label, value, set) {
    const wrap = tag('div', 'grp');
    wrap.append(tag('label', '', label));
    const i = document.createElement('input');
    i.type = 'text';
    i.value = value || '';
    i.oninput = () => set(i.value);
    wrap.append(i);
    return wrap;
}

/// 選択する欄（向き・形）を作る。
function studioPick(label, opts, value, set) {
    const wrap = tag('div', 'grp');
    if (label) wrap.append(tag('label', '', label));
    const s = document.createElement('select');
    for (const [v, name] of opts) {
        const o = document.createElement('option');
        o.value = v;
        o.textContent = name;
        o.selected = v === value;
        s.append(o);
    }
    s.onchange = () => set(s.value);
    wrap.append(s);
    return wrap;
}

/// 行の並んだ表を作る。利用者は行を上下に移動・削除・追加できる。
///
/// **並べ替えをドラッグで行わない。** ドラッグは掴む場所を探す必要があり、
/// 離したときにどこへ移ったかが分かりにくいため。↑↓ のボタンであれば、
/// 一行ずつ見ながら移動できる。
function studioRows(cols, rows, addName, blank, deep) {
    const box = tag('div', 'rows');
    const head = tag('div', 'row hd');
    for (const c of cols) {
        const h = tag('span', '', c.label);
        h.style.flex = c.w ? c.w + ' 1 0' : '0 0 auto';
        head.append(h);
    }
    head.append(tag('span', 'sp' + (deep ? ' wide' : '')));
    box.append(head);

    // **親の無い枝を作らせない。** 一段目の次にいきなり三段目を置くと、
    // mermaid はその枝を捨てる。画面では追加したのに図に表示されないという、
    // いちばん分かりにくい壊れ方になるため。深くできるのは「一つ上の行より
    // 一段だけ」までとする。
    const roof = (n) => (n === 0 ? 0 : (rows[n - 1].at || 0) + 1);

    rows.forEach((r, n) => {
        const line = tag('div', 'row');
        if (deep) {
            // 深さはインデントで表示する。数字で「2」と書くより、
            // インデントされている形のほうが枝として読み取りやすいため。
            const pad = tag('span', 'deep');
            pad.style.flex = '0 0 ' + ((r.at || 0) * 17) + 'px';
            if (r.at) pad.textContent = '└';
            line.append(pad);
        }
        for (const c of cols) {
            const cell = studioCell(c, r);
            cell.style.flex = c.w ? c.w + ' 1 0' : '0 0 auto';
            line.append(cell);
        }
        const move = (to) => {
            if (to < 0 || to >= rows.length) return;
            rows.splice(to, 0, rows.splice(n, 1)[0]);
            if (deep) settle(rows);
            studioDraw();
            studioShow();
        };
        if (deep) {
            const shift = (by) => {
                r.at = Math.min(Math.max((r.at || 0) + by, 0), roof(n));
                settle(rows);
                studioDraw();
                studioShow();
            };
            const out = studioBtn('←', '一段浅く（親の隣へ）', () => shift(-1));
            const into = studioBtn('→', '一段深く（上の枝の下へ）', () => shift(1));
            out.disabled = (r.at || 0) === 0;
            into.disabled = (r.at || 0) >= roof(n);
            line.append(out, into);
        }
        line.append(studioBtn('↑', '一つ上へ', () => move(n - 1)));
        line.append(studioBtn('↓', '一つ下へ', () => move(n + 1)));
        line.append(studioBtn('✕', 'この行を消す', () => {
            rows.splice(n, 1);
            if (deep) settle(rows);
            studioDraw();
            studioShow();
        }));
        box.append(line);
    });

    const add = tag('button', 'add', '＋ ' + addName);
    add.onclick = () => {
        const fresh = blank();
        // **追加した枝は、直前の枝と同じ深さにする。** 一段目に戻すと、枝の下に
        // 続きを書いている途中で、追加するたびに深さが一段目に戻るため。
        if (deep && rows.length) fresh.at = rows[rows.length - 1].at || 0;
        rows.push(fresh);
        studioDraw();
        studioShow();
        // 追加した行の最初の欄に入力位置を移す。追加したあとに利用者が欄を選択し直さずに済むため。
        [...el('studio').querySelectorAll('.rows .row:not(.hd)')].pop()
            ?.querySelector('input')?.focus();
    };
    const wrap = tag('div', 'grp rowsgrp');
    wrap.append(box, add);
    return wrap;
}

/// 深さの飛びを詰める。行を移動・削除したあとに、親の無い枝が残ることがあるため。
function settle(rows) {
    let roof = 0;
    for (const r of rows) {
        r.at = Math.min(Math.max(r.at || 0, 0), roof);
        roof = r.at + 1;
    }
}

/// 一つの欄を作る。数は 0〜1 のスライダー、日付は日付の欄、それ以外は文字の欄にする。
function studioCell(c, r) {
    if (c.check) {
        const w = tag('label', 'chk');
        const i = document.createElement('input');
        i.type = 'checkbox';
        i.checked = !!r[c.k];
        i.onchange = () => { r[c.k] = i.checked; studioShow(); };
        w.append(i, tag('span', '', '点線'));
        w.title = '応答を表す点線の矢印にする';
        return w;
    }
    if (c.slide) {
        const w = tag('div', 'slide');
        const i = document.createElement('input');
        i.type = 'range';
        i.min = '0'; i.max = '1'; i.step = '0.05';
        i.value = String(num(r[c.k]));
        const n = tag('span', 'n', i.value);
        i.oninput = () => { r[c.k] = i.value; n.textContent = i.value; studioShow(); };
        w.append(i, n);
        return w;
    }
    const i = document.createElement('input');
    i.type = c.date ? 'date' : 'text';
    i.value = r[c.k] || '';
    i.placeholder = c.ph || '';
    i.oninput = () => { r[c.k] = i.value; studioShow(); };
    return i;
}

/// 流れ図の編集欄を作る。**ノードの表と線の表**の二つを並べる。
///
/// 線の始点と終点は、ノードの名前から選択させる。`A`、`B` のような ID を利用者に
/// 入力させると、削除したノードを指したままの線が残るため。
function studioFlow() {
    const d = studio.data;
    const wrap = document.createDocumentFragment();
    const box = tag('div', 'rows');
    const head = tag('div', 'row hd');
    head.append(tag('span', '', '図形の中の文字'));
    head.querySelector('span').style.flex = '3 1 0';
    const sh = tag('span', '', '形');
    sh.style.flex = '0 0 92px';
    const ch = tag('span', '', '色');
    ch.style.flex = '0 0 104px';
    head.append(sh, ch, tag('span', 'sp'));
    box.append(head);

    d.rows.forEach((r, n) => {
        const line = tag('div', 'row');
        const i = document.createElement('input');
        i.type = 'text';
        i.value = r.a || '';
        i.placeholder = '書く';
        i.style.flex = '3 1 0';
        i.oninput = () => { r.a = i.value; studioRelabel(); studioShow(); };
        line.append(i);
        const pick = studioPick('', FLOW_SHAPE, r.shape, (v) => { r.shape = v; studioShow(); });
        pick.classList.add('bare');
        pick.style.flex = '0 0 92px';
        line.append(pick);
        // **色の欄は形の欄の隣に置く。** ノードごとに色を決められないと、流れ図は
        // 「どれが主な流れでどれが行き止まりか」を形だけで表すことになるため。色の名前は
        // フォルダと同じ十一色とし、利用者が覚える色の名前を画面ごとに増やさない。
        const paint = studioPick('', [['', '色なし'], ...PALETTE.map(([h, name]) => [h, name])],
                                 r.color || '', (v) => {
                                     r.color = v || undefined;
                                     studioPaint(paint, v);
                                     studioShow();
                                 });
        paint.classList.add('bare', 'paint');
        paint.style.flex = '0 0 104px';
        studioPaint(paint, r.color || '');
        line.append(paint);
        const move = (to) => {
            if (to < 0 || to >= d.rows.length) return;
            d.rows.splice(to, 0, d.rows.splice(n, 1)[0]);
            studioDraw(); studioShow();
        };
        line.append(studioBtn('↑', '一つ上へ', () => move(n - 1)));
        line.append(studioBtn('↓', '一つ下へ', () => move(n + 1)));
        line.append(studioBtn('✕', 'この図形を削除', () => {
            const gone = d.rows.splice(n, 1)[0];
            d.edges = d.edges.filter((e) => e.from !== gone.id && e.to !== gone.id);
            studioDraw(); studioShow();
        }));
        box.append(line);
    });
    const addNode = tag('button', 'add', '＋ 図形を追加');
    addNode.onclick = () => {
        const id = freshId(d.rows.map((r) => r.id));
        d.rows.push({ id, a: '', shape: 'box' });
        // 追加したノードを、それまで最後だったノードと線でつなぐ。つながっていないノードは
        // 図の隅に離れて表示されるので、追加とつなぐ操作はたいてい一緒に行うため。
        const prev = d.rows[d.rows.length - 2];
        if (prev) d.edges.push({ from: prev.id, b: '', to: id });
        studioDraw(); studioShow();
        // 追加したノードの欄に入力位置を移す。追加したあとに利用者が欄を選択し直さずに済むため。
        [...el('studio').querySelectorAll('.rowsgrp')][0]
            ?.querySelector('.row:last-of-type input')?.focus();
    };
    const g1 = tag('div', 'grp rowsgrp');
    g1.append(tag('label', '', '図形'), box, addNode);

    const ebox = tag('div', 'rows');
    const ehead = tag('div', 'row hd');
    for (const [t, w] of [['ここから', '2 1 0'], ['線の言葉', '2 1 0'], ['ここへ', '2 1 0']]) {
        const s = tag('span', '', t);
        s.style.flex = w;
        ehead.append(s);
    }
    ehead.append(tag('span', 'sp'));
    ebox.append(ehead);

    const pickable = () => d.rows.map((r) => [r.id, (r.a || '').trim() || r.id]);
    d.edges.forEach((e, n) => {
        const line = tag('div', 'row');
        const from = studioPick('', pickable(), e.from, (v) => { e.from = v; studioShow(); });
        from.classList.add('bare', 'nodepick'); from.style.flex = '2 1 0';
        const label = document.createElement('input');
        label.type = 'text';
        label.value = e.b || '';
        label.placeholder = '（なし）';
        label.style.flex = '2 1 0';
        label.oninput = () => { e.b = label.value; studioShow(); };
        const to = studioPick('', pickable(), e.to, (v) => { e.to = v; studioShow(); });
        to.classList.add('bare', 'nodepick'); to.style.flex = '2 1 0';
        line.append(from, label, to);
        line.append(studioBtn('✕', 'この線を消す', () => {
            d.edges.splice(n, 1);
            studioDraw(); studioShow();
        }));
        ebox.append(line);
    });
    const addEdge = tag('button', 'add', '＋ 線を追加');
    addEdge.onclick = () => {
        if (d.rows.length < 2) { say('線を引くには、図形が2つ必要です'); return; }
        d.edges.push({ from: d.rows[0].id, b: '', to: d.rows[1].id });
        studioDraw(); studioShow();
    };
    const g2 = tag('div', 'grp rowsgrp');
    g2.append(tag('label', '', '線'), ebox, addEdge);

    wrap.append(g1, g2);
    return wrap;
}

/// 色を選択するプルダウンを、選択した色で塗る。**色の名前だけでは色が分からないため。**
/// たとえば「ベルガモット」がどの色かを覚えている利用者はいない。
function studioPaint(pick, hex) {
    const s = pick.querySelector('select');
    if (!s) return;
    s.style.color = hex || '';
    s.style.fontWeight = hex ? '700' : '';
    pick.style.background = hex ? soften(hex, 0.18) : '';
    pick.style.borderRadius = hex ? '7px' : '';
}

/// ノードの名前を変更したら、線の「ここから／ここへ」に表示する名前も変更する。
///
/// **編集欄の全体を描き直さない。** 描き直すと、入力中の欄から caret が外れ、
/// 一文字ごとに欄を選択し直すことになるため。変わるのは選択肢の表示名だけなので、
/// 表示名だけを書き換える。
function studioRelabel() {
    for (const pick of el('studio').querySelectorAll('.nodepick select')) {
        for (const o of pick.options) {
            const r = studio.data.rows.find((x) => x.id === o.value);
            if (r) o.textContent = (r.a || '').trim() || r.id;
        }
    }
}

/// まだ使われていないノードの ID を一つ返す。`A`…`Z` を使い切ったら `N1`、`N2`…とする。
function freshId(used) {
    for (let n = 0; n < 26; n++) {
        const id = String.fromCharCode(65 + n);
        if (!used.includes(id)) return id;
    }
    for (let n = 1; ; n++) if (!used.includes('N' + n)) return 'N' + n;
}

/// コードで編集する欄を作る。**表にできない図を編集する手段**であり、mermaid の書き方を
/// 覚えた利用者には早く編集できる手段でもある。
function studioRaw() {
    const wrap = tag('div', 'grp rawgrp');
    wrap.append(tag('label', '', 'mermaid のコード'));
    const t = document.createElement('textarea');
    t.value = studio.text;
    t.spellcheck = false;
    t.oninput = () => { studio.text = t.value; studioShow(); };
    wrap.append(t);
    if (!studio.data) {
        wrap.append(tag('div', 'note',
            'この図は表にできない形（手で書いたか、ambər の知らない書き方）です。'
            + '右の図を見ながら、ここで直してください。'));
    }
    return wrap;
}

function studioBtn(text, title, go) {
    const b = tag('button', 'mini', text);
    b.title = title;
    b.onclick = go;
    return b;
}

function tag(name, cls, text) {
    const n = document.createElement(name);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
}

// 図を描く

/// 入力のたびに図を描き直す。**利用者を待たせない程度に間隔を置く。** 一文字ごとに
/// 描くと、入力途中の不完全なコードに対して「図にできません」が点滅するため。
function studioShow() {
    clearTimeout(studioTimer);
    studioTimer = setTimeout(studioRender, 170);
}

async function studioRender() {
    if (!studio) return;
    const src = studioText().trim();
    const view = el('studio').querySelector('.view');
    const err = el('studio').querySelector('.err');
    let lib;
    try {
        lib = await loadMermaid();
    } catch (e) {
        err.hidden = false;
        err.textContent = '図を読めません: ' + (e && why(e) ? why(e) : e);
        return;
    }
    if (!studio) return;
    // **図の編集画面は、mermaid の描画の残りがいちばん溜まる場所である。** 入力のたびに
    // 描き直すので、図にならないコードを入力しているあいだは一文字ごとに描画が失敗する。
    // 失敗した描画の残りを片付けないと、その数だけ溜まるため、`sweepMermaid` で取り除く。
    const id = 'studio' + (++mermaidSeq);
    try {
        const { svg } = await lib.render(id, src);
        if (!studio) return;
        view.innerHTML = svg;
        studio.good = svg;
        err.hidden = true;
    } catch (e) {
        if (!studio) return;
        // **直前に描画できた図を残したまま、エラーを表示する。** 図を消すと、入力を誤った
        // 一文字のあいだ図が消え、利用者が何を編集していたのか分からなくなるため。
        if (studio.good) view.innerHTML = studio.good;
        err.hidden = false;
        err.textContent = 'いまの書き方では図になりません: ' + (e && why(e) ? why(e) : e);
    } finally {
        sweepMermaid(id);
    }
}

// 図の編集画面のイベント処理

el('studio').addEventListener('keydown', (e) => {
    // 図の編集画面の中で入力したキーを、外側のショートカット（`b` で太字、`e` で画面の
    // 切り替えなど）に渡さない。
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.code === 'Escape') { e.preventDefault(); studioClose(); return; }
    if (isEnter(e) && (e.metaKey || e.ctrlKey)) { e.preventDefault(); studioOk(); }
});
el('studio').addEventListener('mousedown', (e) => {
    if (e.target.id === 'studio') studioClose();
});
el('studioswap').onclick = () => {
    if (studio.raw) {
        // コードから表に切り替える。読めない場合は表にせず、メッセージを表示する。
        // 読めないコードを無理に表へ入れると、読めなかった部分が消えるため。
        const back = mmdParse(studio.text);
        if (!back) { say('いまの文字は表にできません（コード画面で直してください）'); return; }
        studio.data = back;
        studio.raw = false;
    } else {
        studio.text = studioText();
        studio.raw = true;
    }
    studioDraw();
    studioShow();
};
el('studiocancel').onclick = () => studioClose();
el('studiook').onclick = () => studioOk();

/// コードブロックに色を付ける。
///
/// **Monaco の色付けをそのまま使う。** 別のハイライタは使わない。
/// Monaco は既にデスクトップ版の中で `rust` も `js` も色分けしており、同じ言語に
/// 二つの色分けを持つと、編集画面と表示画面で色が異なるノートになるため。
/// 対応する言語は `vendor/monaco/vs/basic-languages` にあるものがそのまま使われる。
async function paintCode() {
    const seq = readSeq;
    for (const code of el('read').querySelectorAll('pre > code[class^="language-"]')) {
        const lang = code.className.replace('language-', '').trim();
        // mermaid は図として描画するので、文字に色を付けない。
        //
        // `amber` も Monaco に渡さない（依頼 437）。`amber` のブロックは絵であり、言語ではないため。
        // Monaco は知らない言語でも文字を span で囲んで返し、その色が
        // **amber のブロックの琥珀色を上書きして、文字が黒く表示される。**
        if (!lang || lang === 'mermaid' || lang === 'amber') continue;
        try {
            const painted = await monaco.editor.colorize(code.textContent, lang, { tabSize: 4 });
            // 待っているあいだに表示画面が組み直された場合は、利用者は既に別のノートを表示している。
            if (seq !== readSeq) return;
            code.innerHTML = painted;
        } catch {
            // Monaco が知らない言語の場合は、色を付けずにそのまま表示する。
            // **色が付かなくても、コードは読めるため。**
        }
    }
}


function findPictures() {
    const dir = state.open ? dirOf(state.open.path) : '';
    for (const img of el('read').querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (src && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith('//')) {
            showPicture(img, absPath(src, dir));
        }
        // **`alt` は書いた人の説明文なので、画像の下に表示する。** 表示しなければ、
        // 読み上げ機能でしか伝わらない文字になるため。`alt` が空の場合は何も追加しない。
        // 空の説明欄を表示すると、説明が無いことを示しているように見えるため。
        const alt = (img.getAttribute('alt') || '').trim();
        const box = document.createElement('figure');
        keepMark(img, box);
        img.replaceWith(box);
        box.append(img);
        if (alt) {
            const cap = document.createElement('figcaption');
            cap.textContent = alt;
            box.append(cap);
        }
    }
}

/// 表示画面の中で押下できるもの（チェックボックス・図・リンクなど）の処理。
el('read').addEventListener('click', async (e) => {
    const box = e.target.closest('.box');
    if (box) {
        // **押下した瞬間にチェックの表示を切り替える。** 保存の結果を待たない。
        // 100ms 後に変わると、利用者は操作が反映されたか分からなくなるため（`PAPER.ja.md` 六章の己）。
        // チェックの状態は DOM が既に持っている（`aria-pressed`）ので、そちらを先に切り替える。
        const line = Number(box.dataset.line);
        const done = box.textContent.trim() === '☐';
        box.textContent = done ? '☑' : '☐';
        box.setAttribute('aria-pressed', String(done));
        // **チェックの判断は core が行う。** `check` は文字を返すだけで、保存はいつもの
        // `save()` が行う。そのため、衝突の検査も通常の保存と同じものが働く。
        try {
            const r = await ask('check', { text: whole(), line, done });
            const cut = await ask('split', { text: r.text });
            loading = true;
            editor.setValue(cut.body || '');
            loading = false;
            state.head = cut.head || '';
            state.dirty = true;
            await save();
            // **表示画面を組み直さない**（`PAPER.ja.md` 六章の己）。表示は既に
            // 切り替わっており、組み直す理由が無いため。組み直すと caret が移動し、
            // 長いノートでは一瞬止まる。行番号は変わっていない（チェックボックスの一文字が
            // 変わっただけ）ので、`armRead` で編集の準備をし直すだけでよい。
            armRead();
            drawCount();
            if (tocOn) drawToc();
        } catch (err) {
            // 保存に失敗した場合は、チェックの表示を元に戻す。
            box.textContent = done ? '☐' : '☑';
            box.setAttribute('aria-pressed', String(!done));
            say('更新できません: ' + err.message);
        }
        return;
    }
    // **表示画面で直接編集できないものは、押下するとポップアップを表示する。** 図・コードブロック・
    // 画像で同じ動きに揃える（`PAPER.ja.md` 六章の甲・本人が決めた）。利用者が覚える操作を
    // 一つにするため。
    //
    // **「消す」を置くのは、図やコードブロックを消すために「コード」の画面へ移らずに済むようにするため**
    // （表示画面のまま消せるようにする）。
    const art = diagramAt(e.target);
    if (art) {
        e.preventDefault();
        popMenu([
            { name: '図を直す', sub: 'ツールが開きます', run: () => studioOpen(art) },
            { name: '消す', sep: true, run: () => dropBlock(art) },
        ], { x: e.clientX, y: e.clientY });
        return;
    }
    const a = e.target.closest('a');
    if (!a) {
        // **表示画面で直接編集できないブロックは、編集画面のその行へ移す手段を出す。**
        // 入力できるのに保存されない状態を作らないため。
        // **対象は `richBlock()` と同じ種類にする。** ここだけ古い一覧のままだと、
        // 直接編集できるようにした表を押下した瞬間に編集画面へ移ってしまうため。
        // **コードブロックはここで扱わない**（依頼 644）。コードブロックは直接編集できるように
        // なったので、押下は「中に caret を置く」操作になる。図のコードブロックだけは
        // `richBlock()` が直接編集できないものとしているので、ここで扱う。
        let rich = e.target.closest('pre, figure, .mermaid');
        if (rich && !richBlock(rich)) rich = null;
        if (rich && el('read').contains(rich)) {
            // **画像は、押下したら原寸のウィンドウで開く**（依頼 637）。表示画面では画像を
            // 本文の幅に合わせて縮めるので、文字の入ったスクリーンショットは読めないため。
            // 大きさの指定と削除は、原寸のウィンドウの中に置く。押下して最初にしたい操作は
            // 「大きく見る」であるため。
            if (rich.tagName === 'FIGURE') { openLens(rich); return; }
            popMenu([
                { name: 'コードで直す', sub: '「コード」のその行へ', run: () => toSource(rich) },
                { name: '消す', sep: true, run: () => dropBlock(rich) },
            ], { x: e.clientX, y: e.clientY });
        }
        return;
    }
    // **リンク先をデスクトップ版のウィンドウの中では開かない。** リンク先がウィンドウごと
    // 表示されると、タイトルバーをデスクトップ版の中に描いているため、元の画面へ戻る手段が無い。
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    // ノートの中の見出しへ移動するリンクは、そのまま移動する。ノートの外へ出ないので、
    // 「開く／直す」を確認する意味が無いため。
    if (href.startsWith('#')) {
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* そのまま使う */ }
        el('read').querySelector(`[id="${CSS.escape(id)}"]`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
    }
    // **リンクを押下するとポップアップを表示する。** 入力できる画面で押下した瞬間に外部へ
    // 移ると、リンクの文字を編集したい利用者に手段が無いため（右クリックを知らない人が多い）。
    // Notion・Google Docs と同じ動きであり、直接編集できないブロックの動きとも揃える。
    popMenu([
        { name: '開く', sub: href, run: () => openLink(href) },
        { name: '文字を直す', sub: 'ここに caret を置きます', run: () => landAt(a, null) },
        { name: 'リンク先をコピー', sep: true, run: () => copyText(href, 'リンク先') },
    ], { x: e.clientX, y: e.clientY });
});

/// 外部のリンク先を開く。
async function openLink(href) {
    if (!(await window.amber.openLink(href))) say('この行き先は開けません: ' + href);
}

/// **画像の大きさの選択肢。**
///
/// 数値は入力させない。「200px」と入力できる利用者は記法（`![w:200px]`）で書けるため。
/// このメニューを使うのは記法を知らない利用者なので、**言葉で選択させる**。
/// 幅だけを指定する。縦と横の両方を入力させると、縦横比を利用者が自分で保つ必要があるため。
const SIZES = [
    { name: '幅いっぱい', sub: '指示なし（もとの出かた）', px: null },
    { name: '大きめ', sub: '横 640px', px: '640px' },
    { name: '中くらい', sub: '横 400px', px: '400px' },
    { name: '小さめ', sub: '横 200px', px: '200px' },
];

/// 画像を原寸で表示するウィンドウ（依頼 637）。**画像を縮めない。** 縮めるなら開く意味が無いため。
/// ウィンドウからはみ出した部分はスクロールして表示する。「画面に合わせる」を押下すると縮めて表示できる。
let lensOf = null;
function openLens(fig) {
    const img = fig.querySelector('img');
    if (!img) return;
    lensOf = fig;
    const lens = el('lens');
    const shown = lens.querySelector('img');
    shown.src = img.currentSrc || img.src;
    shown.alt = img.getAttribute('alt') || '';
    lens.classList.remove('fit');
    lens.hidden = false;
    // **大きさは画像の読み込み後に取得する。** 読み込み前は大きさが 0 であるため。
    const tell = () => {
        const w = shown.naturalWidth;
        const h = shown.naturalHeight;
        lens.querySelector('.sz').textContent = w
            ? (img.getAttribute('alt') ? img.getAttribute('alt') + ' ・ ' : '') + w + ' × ' + h + ' px'
            : '';
    };
    if (shown.complete) tell(); else shown.onload = tell;
}

function closeLens() {
    el('lens').hidden = true;
    lensOf = null;
}

el('lens').onclick = (e) => {
    const what = e.target.closest('button')?.dataset.do;
    // **画像の外側を押下したら閉じる。** 画像そのものを押下しても閉じない。スクロールして
    // 見ている途中に一度押下しただけで閉じると、探していた場所を見失うため。
    if (!what) { if (!e.target.closest('#lensbox img')) closeLens(); return; }
    const fig = lensOf;
    if (what === 'fit') { el('lens').classList.toggle('fit'); return; }
    closeLens();
    if (!fig) return;
    if (what === 'size') askSize(fig);
    else if (what === 'alt') askAlt(fig);
    else if (what === 'drop') dropBlock(fig);
};

function sizeNow(fig) {
    const w = fig.querySelector('img')?.style.width || '';
    return SIZES.find((s) => s.px === w)?.name || (w ? '横 ' + w : '幅いっぱい');
}

/// 利用者に画像の大きさを選択させ、**結果をノートの本文に書く**。
///
/// 選択した結果は `![猫 w:200px](…)` という**入力できる文字**として残る。
/// そのため、あとから記法で編集でき、amber 以外のアプリでも読める（基本方針の 1）。
async function askSize(fig) {
    const now = fig.querySelector('img')?.style.width || '';
    const px = await askPick('画像の大きさ',
        SIZES.map((s) => ({ name: s.name, sub: s.sub, value: s.px === null ? '' : s.px })),
        SIZES.find((s) => s.px === now)
            ? 'いま ' + SIZES.find((s) => s.px === now).name
            : (now ? 'いま 横 ' + now : 'いま はばいっぱい'));
    if (px === null) return;
    await readSourceEdit(async (md) => {
        const r = await ask('imgsize', { line: md, width: px || null });
        return r.line;
    }, fig);
}

/// 画像の説明文（代替テキスト）を入力させ、**結果をノートの本文に書く**（PAPER.ja.md 六章の甲・依頼 806）。
///
/// 説明文は、画像を表示できないときと読み上げのときに使われる。大きさの指定（`w:200px`）は残す。
async function askAlt(fig) {
    const now = (await ask('imgalt', { line: fig.dataset.md || '' })).alt || '';
    const text = await askText('画像の説明文', now, '画像を表示できないときと、読み上げのときに使われます');
    if (text === null) return;
    await readSourceEdit(async (md) => (await ask('imgalt', { line: md, alt: text })).line, fig);
}

/// 表示画面で直接編集できないブロックについて、編集画面のその行へ移動する。
function toSource(rich) {
    const at = Number(rich.dataset.line);
    setView('split');
    if (!Number.isNaN(at) && editor) {
        const line = Math.max(at - headLines(), 0) + 1;
        editor.revealLineNearTop(line);
        editor.setPosition({ lineNumber: line, column: 1 });
        editor.focus();
    }
}

/// 表示画面で直接編集できないブロックを削除する。**確認は表示しない。** 取り消しで戻せるうえ、
/// 利用者が自分で「消す」を選択しているため（選択は利用者の意思・`PAPER.ja.md` 六章の基本方針の 2）。
function dropBlock(rich) {
    if (!rich || !el('read').contains(rich)) return;
    rich.remove();
    // 何も残らない場合は、入力できる空の行を一つ置く。空の画面には caret を置けないため。
    if (!el('read').children.length) tailStop();
    readChanged();
}

// 右クリックでも同じ画面を開く。**押下でも右クリックでも図の編集画面を開く。**
// どちらの操作だったかを覚えている利用者はいないので、両方に割り当てるため。
//
// ただし**ノードそのものを右クリックしたときは、色のメニューを表示する**（`paintNode`）。
// 図の余白を右クリックした場合は、図の編集画面を開く。
el('read').addEventListener('contextmenu', (e) => {
    const art = diagramAt(e.target);
    if (art) {
        e.preventDefault();
        if (paintNode(art, e)) return;
        studioOpen(art);
        return;
    }
    readMenu(e);
});

// 右クリック

/// 文字をクリップボードにコピーする。**失敗した場合も必ずメッセージを表示する。**
/// コピーできたと思った利用者が、貼り付けられずに困るのを防ぐため。
async function copyText(text, what) {
    try {
        await navigator.clipboard.writeText(text);
        say(what + 'をコピーしました');
    } catch (e) {
        say('コピーできません: ' + why(e));
    }
}

/// 「表示」画面の右クリックのメニュー。**右クリックした対象に対する操作だけを表示する。**
///
/// 表の上なら表の操作、リンクの上ならリンクの操作、チェックボックスの上ならチェックボックスの操作を表示する。
/// それ以外の文字の上なら、切り取り・コピー・貼り付けと書式を表示する。書式の一覧は書式のボタンの列
/// （`MARKS`）から取得する。**書式の一覧を二か所に書かない。** 二か所に書くと、記号を一つ追加
/// したときに書式のボタンの列にだけ追加され、右クリックのメニューには表示されないため。
function readMenu(e) {
    if (view === 'write') return;
    e.preventDefault();
    const at = { x: e.clientX, y: e.clientY };
    const t = e.target;
    const sel = String(getSelection() || '');

    // チェックボックスの上では、チェックの切り替えと、下に一つ追加する操作を表示する。
    const box = t.closest('.box');
    if (box) { popMenu([
        { name: 'チェックを入れ替える', run: () => box.click() },
        { name: 'この下に1つ追加', run: () => { landOnBox(box); readMark('line', '- [ ] ', true); } },
    ], at); return; }

    // リンクの上。
    const a = t.closest('a[href]');
    if (a) { popMenu([
        { name: '開く', sub: a.getAttribute('href'), run: () => window.amber.openLink(a.href) },
        { name: 'リンク先をコピー', run: () => copyText(a.getAttribute('href') || '', 'リンク先') },
        { name: '文字だけ残す', run: () => { landAt(a); readDress('unlink'); } },
    ], at); return; }

    // 表の中では、表のツールバー（`tableDo`）と同じ操作を表示する。**同じ処理を二度書かない。**
    const cell = t.closest('td, th');
    if (cell && el('read').contains(cell)) {
        landAt(cell);
        popMenu([
            { name: '行を追加', run: () => tableDo('row+') },
            { name: '行を削除', run: () => tableDo('row-') },
            { name: '列を追加', sep: true, run: () => tableDo('col+') },
            { name: '列を削除', run: () => tableDo('col-') },
            { name: '左に寄せる', sep: true, run: () => tableDo('align:left') },
            { name: '真ん中に寄せる', run: () => tableDo('align:center') },
            { name: '右に寄せる', run: () => tableDo('align:right') },
        ], at);
        return;
    }

    // コードブロックの中（依頼 644）。**コードブロックの押下は文字を入力するための操作**なので、
    // 「コードで直す」と「消す」は右クリックのメニューに置く。押下でこの二つを表示すると、
    // コードブロックの中に caret を置けず、本人の求める「表示モードで操作が完結する」状態に
    // ならないため。図（mermaid）は、押下で図の編集画面を開く。
    const fence = t.closest('pre');
    if (fence && el('read').contains(fence) && !richBlock(fence)) {
        popMenu([
            { name: '枠の中身をコピー', run: () => copyText(codeOf(fence), 'コード') },
            { name: 'コードで直す', sep: true, sub: '「コード」のその行へ', run: () => toSource(fence) },
            { name: 'この枠を消す', run: () => dropBlock(fence) },
        ], at);
        return;
    }

    // それ以外の文字の上では、切り取り・コピー・貼り付けと書式を表示する。
    popMenu([
        { name: '切り取り', key: '⌘X', dim: !sel, run: () => document.execCommand('cut') },
        { name: 'コピー', key: '⌘C', dim: !sel, run: () => document.execCommand('copy') },
        { name: '貼り付け', key: '⌘V', run: () => document.execCommand('paste') },
        ...MARKS.flat().filter(([n]) => n !== '|' && n !== '画像' && n !== 'フロー')
            .map(([name, key, run], i) => ({ name, key, sep: i === 0, run })),
    ], at);
}

/// チェックボックスのある行へ caret を置く。`landAt` は切り出した側にある関数を使う。
/// 同じ処理をする関数を二つ持たないため。
///
/// **関数名を `readSourceEdit` の末尾の関数と分けてある**（依頼 424）。
/// JavaScript では後から宣言した同じ名前の関数が前の関数を上書きするので、名前が同じだと
/// 記号（チェックリスト・リンク・表・水平線）や画像の大きさを表示画面から変更するたびに、
/// この関数に行番号が渡って例外が発生するため。例外は書き終えたあとに起きるので文字は入るが、
/// caret が別の場所へ移り、`console` にだけエラーが残る。
function landOnBox(box) {
    const li = box.closest('li') || box.parentElement;
    if (li) landAt(li);
}

/// 描画された図の図形そのものを右クリックして、色を変更する。処理した場合は `true` を返す。
///
/// **図の編集画面を開かずに、色を一つだけ変更できる手段。** 色を一つ変えるためだけに
/// 編集画面を開き、表から対象を探し、閉じるのは手間が多いため。フォルダの色を右クリックで
/// 変える操作と揃える（デスクトップ版では「色を変える」操作を右クリックに統一する）。
///
/// mermaid はノードに `id="<図の番号>-flowchart-<ノードの ID>-<番号>"` を付けるので、
/// そこからノードの ID を取り出す（**先頭に図ごとの番号が付くため、`^` で照合すると
/// 一つも一致しない**）。取り出せなければ `false` を返す。ノード以外の場所を右クリックした
/// 場合は、図の編集画面を開く。
function paintNode(art, e) {
    if (!art.classList.contains('mermaid')) return false;
    const g = e.target.closest('g.node');
    const id = g && /flowchart-(\w+)-\d+$/.exec(g.id || '');
    if (!id) return false;
    const src = fenceBody(art.dataset.md);
    const data = src === null ? null : mmdParse(src);
    if (!data || data.kind !== 'flow') return false;
    const row = data.rows.find((r) => r.id === id[1]);
    if (!row) return false;
    paintMenu({ x: e.clientX, y: e.clientY }, row.color, (hex) => {
        row.color = hex || undefined;
        readSourceEdit(() => '```mermaid\n' + mmdBuild(data).trim() + '\n```', art);
    });
    return true;
}

/// 色のメニュー。**色の名前と、その色のサンプルを並べて表示する。** たとえば「ベルガモット」が
/// どの色かを覚えている利用者はいないため。
function paintMenu(at, now, set) {
    popMenu([['', '色なし'], ...PALETTE].map(([hex, name]) => ({
        html: '<span class="dot" style="background:'
            + (hex ? escapeAttr(soften(hex, 0.3)) : 'transparent')
            + ';border-color:' + (hex ? escapeAttr(hex) : 'var(--line)') + '"></span>'
            + escapeHtml(name),
        key: hex === (now || '') ? 'いま' : '',
        run: () => set(hex),
    })), at);
}

/// 押下された場所の図を返す。描画できた図（`.mermaid`）と、描画できなかったコードブロックのどちらも対象とする。
function diagramAt(target) {
    const box = el('read');
    const done = target.closest('.mermaid');
    if (done && box.contains(done)) return done;
    const pre = target.closest('pre');
    if (pre && box.contains(pre) && pre.querySelector('code.language-mermaid')) return pre;
    return null;
}

/// 保存。**他の端末が先に書き込んでいた場合は上書きしない。**
///
/// 同じフォルダを二つの端末で編集することが amber の前提なので、「開いたときと
/// 同じファイルか」を毎回確認する。異なる場合は利用者に選択させる。通知せずに
/// どちらかを捨てるのがいちばん悪いため。
// 取り消しと、やり直し

/// **ノートの本文そのものを履歴に積む。** Monaco の取り消し機能には任せられない。
/// 表の挿入・図の挿入・チェックボックスの押下は、どれも `editor.setValue()` で本文を
/// 置き換えており、`setValue` は Monaco の取り消し履歴を**すべて破棄する**ため。
/// 押下した直後に ⌘Z を押しても、Monaco の履歴には何も残っていない。
///
/// 履歴に積むのは**保存のたび**（キー入力の 0.9 秒後）とする。続けて入力しているあいだは
/// 一つにまとまり、入力が止まるごとに一段になる。そのため、「さっきの状態」の単位が
/// 利用者の感覚と揃う。一文字ずつ積むと、削除した一段落を戻すのに何十回も押下する
/// ことになるため。
///
/// **ノートを切り替えたら履歴を破棄する。** 別のノートの状態をここへ戻す手段があると、
/// 一度の押し間違いで二つのノートがまとめて壊れるため。
let backs = [];
let forwards = [];
let lastSaved = '';
let steppingBack = false;
const BACKS = 120;

/// 過去のバージョン（`keep`）の一世代の区切り（秒）。**最後のキー入力から五分空いたら、その前の状態を一つ残す。**
/// 保存のたびに残すと、十分書けば数十世代になり、五十世代が一回の執筆で
/// 埋まるため。そうなると、「昨日の夕方の状態」を探したときには既に残っていない。
const KEEP_GAP = 300;

/// 現在の状態を履歴に積む。`save()` の中から、書き込む直前に呼ばれる。
function keepStep(now) {
    if (steppingBack || now === lastSaved) return;
    if (lastSaved !== '') {
        backs.push(lastSaved);
        if (backs.length > BACKS) backs.shift();
        // 新しく入力したら、やり直しの履歴を破棄する。分岐した履歴を保持すると、
        // 「やり直し」がどの状態を指すのか分からなくなるため。
        forwards = [];
    }
    lastSaved = now;
    drawSteps();
}

function forgetSteps() {
    backs = [];
    forwards = [];
    lastSaved = '';
    drawSteps();
}

/// 二つの文字列で、**初めて異なる行**（0 起点）を返す。同じなら `-1` を返す。
///
/// 取り消しのあとに、変わった場所へ移動するために使う。どこが変わったのかを利用者に
/// 伝えるには、変わった場所を表示するのがいちばん確実であるため。
function firstDiff(a, b) {
    const x = String(a).split('\n');
    const y = String(b).split('\n');
    const n = Math.min(x.length, y.length);
    for (let i = 0; i < n; i++) if (x[i] !== y[i]) return i;
    return x.length === y.length ? -1 : n;
}

/// 一段戻す（取り消し）／一段進める（やり直し）。
async function stepBack(forward) {
    const from = forward ? forwards : backs;
    const to = forward ? backs : forwards;
    if (!from.length || !editor) return;
    to.push(lastSaved);
    const text = from.pop();
    // **戻したら、戻った場所へ連れていく。**
    //
    // `editor.setValue` は Monaco の caret を 1 行目へ戻し、画面も先頭へ
    // スクロールする。そのため、十行目を編集して戻すと、**関係のない先頭へ表示が移る**。
    // 取り消しが実行されたことは分かっても、利用者はどこを表示しているのか分からなくなる。
    //
    // 移動先は**変わった行**とする。
    const at = firstDiff(lastSaved, text);
    steppingBack = true;
    loading = true;
    editor.setValue(text);
    loading = false;
    lastSaved = text;
    state.dirty = true;
    await save();
    steppingBack = false;
    await drawRead();
    drawCount();
    drawSteps();
    landBack(at);
    say(forward ? 'やり直しました' : '一つ戻しました');
}

/// 取り消しのあとの移動先へ移る。編集画面ならその行、表示画面ならその行を含むブロックへ移る。
///
/// 変わった行が無い（`-1`）ときは移動しない。移動する理由が無いのに表示が移ると、
/// 利用者がどこを表示していたのか分からなくなるため。
function landBack(at) {
    if (at < 0) return;
    // 編集画面が表示されているときは、Monaco の caret を移動する（`gotoHead` と同じ条件）。
    // 条件を `!== 'write'` と書くと、編集画面だけのときに移動しないため。
    if (view !== 'read' && editor) {
        const line = at + 1;
        editor.revealLineNearTop(line);
        editor.setPosition({ lineNumber: line, column: 1 });
    }
    if (view !== 'write') {
        // 表示画面のブロックは、元の文字の何行目から始まるかを `data-line` に持っている。
        // 変わった行を範囲に含むブロックが、移動先のブロックである。
        const cut = state.head ? state.head.split('\n').length - 1 : 0;
        const want = at + cut;
        let hit = null;
        for (const b of el('read').children) {
            const from2 = Number(b.dataset.line);
            if (Number.isNaN(from2)) continue;
            const span = Number(b.dataset.span) || 1;
            if (from2 <= want && want < from2 + span) { hit = b; break; }
            if (from2 > want) break;
            hit = b;
        }
        if (hit) hit.scrollIntoView({ block: 'center' });
    }
}

/// 矢印は文字ではなく線（SVG）で描く。「↩」は書体によって太さも向きも変わるため。
const STEP_ICON = (back) => '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="' + (back
        ? 'M6 3.6 2.4 7.2 6 10.8M2.4 7.2h6.9a3.4 3.4 0 0 1 0 6.8H7.4'
        : 'M10 3.6 13.6 7.2 10 10.8M13.6 7.2H6.7a3.4 3.4 0 0 0 0 6.8h1.9')
    + '" fill="none" stroke="currentColor" stroke-width="1.6"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// ベルのアイコン。**通知は画面の上部から設定できるようにする。** 通知は「このノート」に
/// 対して設定するもので、メニューの奥にあると、設定したことも設定済みであることも見えないため。
const BELL_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M8 1.6a3.9 3.9 0 0 0-3.9 3.9c0 3.4-1.3 4.4-1.3 4.4h10.4'
    + 's-1.3-1-1.3-4.4A3.9 3.9 0 0 0 8 1.6zM6.6 12.4a1.6 1.6 0 0 0 2.8 0"'
    + ' fill="none" stroke="currentColor" stroke-width="1.35"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 歯車のアイコン。**文字の `⚙` は書体によって形も太さも変わる**ので、ベルや矢印と同じく
/// 線で描く（crmaine と同じ方法）。
const GEAR_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + 'M6.27 1.53 L9.73 1.53 L10.5 3.67 L12.74 3.26 L14.47 6.27 L13.0 8.0 L14.47 9.73 L12.74 12.74 L10.5 12.33 L9.73 14.47 L6.27 14.47 L5.5 12.33 L3.26 12.74 L1.53 9.73 L3.0 8.0 L1.53 6.27 L3.26 3.26 L5.5 3.67Z'
    + 'M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4"'
    + ' fill="none" stroke="currentColor" stroke-width="1.35"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 送り（`‹` `›`）・閉じる（`✕`）・最大化（`⤢`）・表の寄せのアイコン。
/// **どれも文字ではなく線で描く**（本人の依頼）。記号の文字は書体によって太さも大きさも
/// 向きも変わり、隣にある線で描いたアイコンと見た目が揃わないため。
const CHEV_ICON = (right) => '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + (right ? 'M6.2 3.4 10.8 8 6.2 12.6' : 'M9.8 3.4 5.2 8 9.8 12.6')
    + '" fill="none" stroke="currentColor" stroke-width="1.6"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

const X_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M4.3 4.3 11.7 11.7M11.7 4.3 4.3 11.7" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

/// ノートだけを大きく表示するアイコン（`on` なら「元の大きさに戻す」）。四隅へ向かう矢印と、内側へ戻る矢印で描く。
const ZEN_ICON = (on) => '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + (on
        ? 'M12.8 3.2 9.6 6.4M9.6 6.4h3M9.6 6.4v-3M3.2 12.8 6.4 9.6M6.4 9.6h-3M6.4 9.6v3'
        : 'M13.2 2.8 10 6M13.2 2.8h-3M13.2 2.8v3M2.8 13.2 6 10M2.8 13.2h3M2.8 13.2v-3')
    + '" fill="none" stroke="currentColor" stroke-width="1.5"'
    + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';

/// 表の寄せのアイコン。**矢印ではなく、寄せた行の形**で表す。`⇤` は向きを読み取る
/// 必要があるが、短い行がどちらに寄っているかは見た瞬間に分かるため。
const ALIGN_ICON = (how) => '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="'
    + 'M3 4h10M3 12h10'
    + (how === 'left' ? 'M3 8h6' : how === 'right' ? 'M7 8h6' : 'M5 8h6')
    + '" fill="none" stroke="currentColor" stroke-width="1.5"'
    + ' stroke-linecap="round"/></svg>';

/// 目次の三本線のアイコン。`☰` も書体によって形が変わるので、同じく線で描く。
const TOC_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true">'
    + '<path d="M2.6 4h10.8M2.6 8h10.8M2.6 12h10.8" fill="none"'
    + ' stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

/// ボタンのアイコン（SVG）を設定する。**一度だけ実行する**（押下したときの処理は別の場所で設定する）。
///
/// 目次と設定のボタンは、ノートを開いていなくても表示されている。`drawSteps` は取り消し・
/// やり直しと一緒に呼ばれるので、そこに入れると**ノートを開くまでアイコンが表示されない**ため。
function drawIcons() {
    const put = (node, svg) => { if (node && !node.innerHTML) node.innerHTML = svg; };
    put(el('tocbtn'), TOC_ICON);
    put(el('gear'), GEAR_ICON);
    put(el('findoff'), X_ICON);
    put(el('zenbtn'), ZEN_ICON(false));
    put(el('stripleft'), CHEV_ICON(false));
    put(el('stripright'), CHEV_ICON(true));
    put(document.querySelector('#calbox .hd .prev'), CHEV_ICON(false));
    put(document.querySelector('#calbox .hd .next'), CHEV_ICON(true));
    for (const b of document.querySelectorAll('#tablebar [data-do^="align:"]')) {
        put(b, ALIGN_ICON(b.dataset.do.slice('align:'.length)));
    }
}

function drawSteps() {
    const b = el('back');
    const f = el('fwd');
    if (!b || !f) return;
    if (!b.innerHTML) {
        b.innerHTML = STEP_ICON(true);
        f.innerHTML = STEP_ICON(false);
        b.onclick = () => stepBack(false);
        f.onclick = () => stepBack(true);
        const bell = el('bell');
        bell.innerHTML = BELL_ICON;
        bell.onclick = () => cmdRemind();
    }
    const bell = el('bell');
    bell.hidden = !state.open;
    // 通知が設定済みかどうかは、開いているノートの front matter の `remind:` で判断する。
    bell.classList.toggle('on', !!state.open && /(^|\n)remind:/.test(state.head || ''));
    const on = !!state.open;
    b.disabled = !on || !backs.length;
    f.disabled = !on || !forwards.length;
    b.hidden = !on;
    f.hidden = !on;
}

// ほかの端末からの変更

/// 開いているノートに、ほかの端末から反映された変更（`null` なら何も無い）。
///
/// **確認済みかどうかは、この環境の保存領域（`amber.json`）に保存する。** 「自分が確認したか」は
/// 利用者ごと・環境ごとの情報であり、フォルダに保存するとグループの誰かが確認した時点で
/// 全員の表示が消えるため。ノートにも書かない（ノートはただの Markdown のまま保つ）。
let incoming = null;
let incomings = {};

function keepIncoming() {
    if (incoming) incomings[incoming.path] = incoming;
    else if (state.open) delete incomings[state.open.path];
    window.amber.remember({ incomings });
}

/// このノートに、まだ確認していない変更があるかを読み込む。**ノートを開き直しても表示する。**
/// 「確認した」を押下するまで残す（消え方①）。閉じただけで消えると、見逃した場合に
/// 気づく手段が無くなるため。
function loadIncoming() {
    incoming = (state.open && incomings[state.open.path]) || null;
}

/// お知らせ欄（`#band`）。ほかの端末から反映された変更の**行数**と、衝突した場所を表示する。
function drawBand() {
    const b = el('band');
    const spots = (incoming && incoming.spots) || [];
    const fields = (incoming && incoming.fields) || [];
    if (!incoming || (!incoming.came.length && !spots.length && !fields.length)) {
        b.hidden = true;
        b.innerHTML = '';
        return;
    }
    const who = (incoming.who || 'ほかの端末');
    b.hidden = false;
    if (spots.length || fields.length) {
        // **衝突した場所がある場合**は、件数と、その場所へ移動するボタンと、まとめて選択する
        // ボタンを表示する（本人が決めた表示）。
        const n = spots.length + fields.length;
        b.className = 'eyes';
        b.innerHTML = '<span class="dot"></span><span>' + escapeHtml(who) + 'と同じ箇所を編集していました（'
            + n + ' か所）。選択するまで、両方の内容を残しています</span>'
            + '<span class="nav">'
            + '<button class="k" data-go="-1">← 前</button><button class="k" data-go="1">次 →</button>'
            + '<button class="k" data-all="ours">すべてこの端末の変更を反映する</button>'
            + '<button class="k" data-all="theirs">すべて' + escapeHtml(who) + 'の変更を反映する</button></span>'
            + fields.map((f, i) => '<span class="fld">'
                + '<b>' + escapeHtml(fieldName(f.key)) + '</b>を両方の端末で変更していました：この端末「' + escapeHtml(f.ours) + '」／'
                + escapeHtml(who) + '「' + escapeHtml(f.theirs) + '」'
                + '<button class="k go" data-f="' + i + '" data-w="ours">この端末の変更を反映する</button>'
                + '<button class="k" data-f="' + i + '" data-w="theirs">' + escapeHtml(who) + 'の変更を反映する</button>'
                + (f.key === 'tags' ? '<button class="k" data-f="' + i + '" data-w="both">両方を反映する</button>' : '')
                + '</span>').join('');
        for (const x of b.querySelectorAll('[data-go]')) x.onclick = () => stepGadget(Number(x.dataset.go));
        for (const x of b.querySelectorAll('[data-all]')) x.onclick = () => chooseAll(x.dataset.all);
        for (const x of b.querySelectorAll('[data-f]')) x.onclick = () => chooseField(Number(x.dataset.f), x.dataset.w);
        return;
    }
    const n = incoming.came.length;
    b.className = '';
    b.innerHTML = '<span class="dot"></span><span>ほかの人が ' + n + ' 行更新しました</span>'
        + '<button class="act">確認した</button>';
    b.querySelector('.act').onclick = () => {
        incoming = null;
        keepIncoming();
        drawBand();
        paintIncoming();
    };
}

/// front matter のキーを、画面に表示する名前に変換する。
function fieldName(key) {
    return { title: 'タイトル', tags: 'タグ', created: '作った日', remind: '通知' }[key] || key;
}

/// 改行を行に含めたまま、文字列を行に分ける（core の `records` と同じ分け方）。
function rowsOf(text) {
    return text ? text.split(/(?<=\n)/) : [];
}

/// 衝突した場所を、現在の本文の中から**行の中身で**探す。こちらの行の
/// 直後に相手の行が並んでいる。見つからなければ -1 を返す（利用者が既に解決した場合）。
function spotAt(rows, spot) {
    const o = spot.ours;
    const t = spot.theirs;
    const n = o.length + t.length;
    if (!n) return -1;
    // **末尾の改行は比較しない。** 保持している行はファイルの文字（最後の行にも改行が
    // ある）で、現在の本文はエディタの文字（front matter を切り分けるときに末尾の改行が
    // 消える）である。そのため、最後の行が衝突した場所の場合に、そこだけ一致しなくなるため。
    const same = (a, b) => a !== undefined && a.replace(/\n$/, '') === b.replace(/\n$/, '');
    for (let i = 0; i + n <= rows.length; i += 1) {
        let ok = true;
        for (let k = 0; k < o.length && ok; k += 1) if (!same(rows[i + k], o[k])) ok = false;
        for (let k = 0; k < t.length && ok; k += 1) if (!same(rows[i + o.length + k], t[k])) ok = false;
        if (ok) return i;
    }
    return -1;
}

/// 表示画面で、その行を含むいちばん外側のブロックを返す。
///
/// **内側の要素の行番号も確認する。** 箇条書きの外側の要素は、最初の項目の一行分の
/// 行番号しか持たない（項目ごとに行番号があるため）。外側だけを確認すると、二つ目以降の項目が
/// どのブロックにも属さなくなり、衝突を解決するボタンを置けないため。
function blockOfLine(rd, line) {
    for (const b of rd.children) {
        const from = Number(b.dataset.line);
        if (Number.isNaN(from)) continue;
        let end = from + (Number(b.dataset.span) || 1);
        for (const c of b.querySelectorAll('[data-line]')) {
            const at = Number(c.dataset.line);
            if (!Number.isNaN(at)) end = Math.max(end, at + (Number(c.dataset.span) || 1));
        }
        if (from <= line && line < end) return b;
    }
    return null;
}

/// 衝突した場所に、**その場で選択するボタン**を表示画面に置く。
///
/// 選択肢は三つ（こちらを反映／相手を反映／両方を反映）とし、一方が削除した場合も同じ形にする
/// （本人が決めた）。ボタンはノートの文字ではないので、書き戻さない
/// （`paperToMd` が `.gadget` を読み飛ばす）。
function placeGadgets() {
    const rd = el('read');
    for (const g of rd.querySelectorAll('.gadget')) g.remove();
    if (!incoming || !incoming.spots || !incoming.spots.length) return;
    const rows = rowsOf(whole());
    const who = incoming.who || 'ほかの端末';
    incoming.spots.forEach((spot, n) => {
        const at = spotAt(rows, spot);
        if (at < 0) return;
        const top = blockOfLine(rd, at);
        if (!top) return;
        const g = document.createElement('div');
        g.className = 'gadget';
        g.contentEditable = 'false';
        const what = !spot.ours.length ? 'この端末では削除し、' + who + 'では編集していました'
            : !spot.theirs.length ? 'この端末では編集し、' + who + 'では削除していました'
            : '同じ行を両方の端末で編集していました';
        const hint = !spot.ours.length ? '（「この端末の変更を反映する」を押下すると、' + who + 'の行が削除されます）'
            : !spot.theirs.length ? '（「' + who + 'の変更を反映する」を押下すると、この行が削除されます）' : '';
        g.innerHTML = '<b>' + escapeHtml(what) + '</b>'
            + '<button class="go" data-w="ours">この端末の変更を反映する</button>'
            + '<button data-w="theirs">' + escapeHtml(who) + 'の変更を反映する</button>'
            + '<button data-w="both">両方を反映する</button>'
            + (hint ? '<span class="hint">' + escapeHtml(hint) + '</span>' : '');
        for (const x of g.querySelectorAll('button')) {
            x.onmousedown = (e) => e.preventDefault();
            x.onclick = () => chooseSpot(n, x.dataset.w);
        }
        top.before(g);
    });
}

/// 前または次の、衝突を選択するボタンへ移動する。
function stepGadget(dir) {
    const gs = [...el('read').querySelectorAll('.gadget')];
    if (!gs.length) return;
    const box = el('read').getBoundingClientRect();
    const mid = box.top + box.height / 2;
    // 表示している範囲の中央より下にある最初のもの（次）／上にある最後のもの（前）へ移動する。
    const to = dir > 0
        ? (gs.find((g) => g.getBoundingClientRect().top > mid + 8) || gs[0])
        : ([...gs].reverse().find((g) => g.getBoundingClientRect().top < mid - 8) || gs[gs.length - 1]);
    to.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/// 本文を丸ごと差し替えて保存する（front matter も含む）。
async function putWhole(text) {
    const cut = await ask('split', { text });
    state.head = cut.head || '';
    loading = true;
    editor.setValue(cut.body || '');
    loading = false;
    state.dirty = true;
    await save();
}

/// 衝突した場所の一つについて、反映する側を決める。`which` は ours / theirs / both。
async function chooseSpot(n, which) {
    if (!incoming || !incoming.spots || !incoming.spots[n]) return;
    const spot = incoming.spots[n];
    const rows = rowsOf(whole());
    const at = spotAt(rows, spot);
    if (at >= 0 && which !== 'both') {
        const drop = which === 'ours'
            ? [...Array(spot.theirs.length).keys()].map((k) => at + spot.ours.length + k)
            : [...Array(spot.ours.length).keys()].map((k) => at + k);
        if (drop.length) {
            const kept = rows.filter((_, i) => !drop.includes(i));
            const shift = (k) => (drop.includes(k) ? -1 : k - drop.filter((d) => d < k).length);
            incoming.came = incoming.came.map(shift).filter((k) => k >= 0);
            incoming.both = incoming.both.map(shift).filter((k) => k >= 0);
            await putWhole(kept.join(''));
        }
    } else if (at >= 0) {
        // 両方を残す。利用者が既に決めたので、相手の行に付けた「両方を残した」の色付けは外す。
        const from = at + spot.ours.length;
        incoming.both = incoming.both.filter((k) => k < from || k >= from + spot.theirs.length);
    }
    incoming.spots.splice(n, 1);
    if (!incoming.spots.length && !(incoming.fields || []).length && !incoming.came.length) incoming = null;
    keepIncoming();
    drawBand();
    await drawRead();
}

/// すべての競合について、この端末（または相手の端末）の変更を反映する。
async function chooseAll(which) {
    while (incoming && incoming.spots && incoming.spots.length) {
        await chooseSpot(0, which);
    }
    while (incoming && incoming.fields && incoming.fields.length) {
        await chooseField(0, which);
    }
}

/// front matter のキーについて、反映する側を決める。タグで「両方」を選択した場合は和集合にする。
async function chooseField(n, which) {
    if (!incoming || !incoming.fields || !incoming.fields[n]) return;
    const f = incoming.fields[n];
    let value = which === 'theirs' ? f.theirs : f.ours;
    if (which === 'both' && f.key === 'tags') {
        const list = (v) => String(v).replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
        value = '[' + [...new Set([...list(f.ours), ...list(f.theirs)])].join(', ') + ']';
    }
    try {
        const got = await ask('setfield', { text: whole(), key: f.key, value: value || null });
        if (typeof got.text === 'string') await putWhole(got.text);
    } catch (e) {
        say('反映できません: ' + why(e));
        return;
    }
    incoming.fields.splice(n, 1);
    if (!incoming.spots.length && !incoming.fields.length && !incoming.came.length) incoming = null;
    keepIncoming();
    drawBand();
    await drawRead();
}

/// ほかの端末から反映された行に、背景色を付ける。
///
/// **できるだけ細かい単位で。** 箇条書きは `<ul>` 一つで一つのブロックなので、
/// 外側の要素だけを見て色を付けると、**一行変わっただけで全部の行に色が付く**。
/// 買い物リストはこの形であり、それでは何が変わったのか分からないため。
/// 行番号の属性（`data-line`）は `<li>` も持っているので、`<li>` まで探す。
///
/// **最初の `<li>` は行番号を持たない**（親の `<ul>` が同じ行を指している）ので、
/// 親の行番号を引き継ぐ。`<li>` のような要素が無い形（段落の途中の一行など）は、そのブロック
/// 全体に色を付ける。色を付けすぎるほうが、付け忘れるより変更に気づきやすいため。
function paintIncoming() {
    const rd = el('read');
    for (const b of rd.querySelectorAll('.came, .both')) b.classList.remove('came', 'both');
    for (const g of rd.querySelectorAll('.gadget')) g.remove();
    if (!incoming) return;

    // 行番号から、その行を持ついちばん内側の要素を引く表。
    const owner = new Map();
    const walk = (node, inherited) => {
        for (const b of node.children) {
            let line = Number(b.dataset.line);
            // 箇条書きの最初の項目は、親と同じ行を指している。
            if (Number.isNaN(line) && inherited !== null && b === node.children[0]) line = inherited;
            if (!Number.isNaN(line)) owner.set(line, b);
            walk(b, Number.isNaN(line) ? inherited : line);
        }
    };
    walk(rd, null);

    const paint = (rows, cls) => {
        for (const n of rows) {
            const at = owner.get(n);
            if (at) { at.classList.add(cls); continue; }
            // 対応する要素が無い行は、その行を範囲に含むブロック全体に色を付ける。
            for (const b of rd.children) {
                const from = Number(b.dataset.line);
                if (Number.isNaN(from)) continue;
                const span = Number(b.dataset.span) || 1;
                if (from <= n && n < from + span) { b.classList.add(cls); break; }
            }
        }
    };
    paint(incoming.came, 'came');
    paint(incoming.both, 'both');
    placeGadgets();
}

/// 同期先のノートと統合して、書き戻す。統合した本文を返す（失敗したら `null`）。
///
/// **判断は core が行い、この関数はデータを受け渡すだけにする**（`sync` と同じ分け方）。
/// どの行が同期先から来たかも core が返すので、画面はそれを受け取って色を付ける。
///
/// **色付けの情報はノートに書かない。** この環境の保存領域（`amber.json`）に保存する。
/// 「自分が確認したか」は**利用者ごと・環境ごと**の情報であり、フォルダに
/// 保存するとグループの誰かが確認した時点で全員の表示が消えるため。
async function mergeIn(path, ours, was) {
    // 同期先の現在の中身を読む（ノートを開くときと同じ `read` を使う）。
    let theirs;
    try {
        const got2 = await ask('read', { path });
        theirs = got2 && typeof got2.text === 'string' ? got2.text : null;
    } catch (e) {
        say('同期先のノートを読めません: ' + why(e));
        return null;
    }
    // **空が返ってきたら、統合しない。** 読めなかったのか本当に空なのかを
    // 区別できないまま統合すると、**統合した結果も空**になり、それを
    // そのまま書き戻してノートの内容が消えるため。
    if (theirs === null) {
        say('同期先のノートを読めません');
        return null;
    }
    let got;
    try {
        got = await ask('merge', { was, ours, theirs });
    } catch (e) {
        say('統合できません: ' + why(e));
        return null;
    }
    // **空の本文を書き戻さない。** 統合した結果が空になるのは、どちらかが空だった
    // ときだけである。両方に文字があったのに空になった場合は、統合に失敗しているため。
    if (!got.text.trim() && (was.trim() || ours.trim())) {
        say('統合した結果が空になりました。ノートには保存していません');
        return null;
    }
    // **統合する前のこちらの状態を、必ず履歴に残す**（Git の ORIG_HEAD と同じ考え方）。
    // 選択を誤っても、「統合する前に戻す」を一回の操作で実行できるようにするため。
    try { await ask('keep', { root: rootOf(path), path, text: ours, gap: 0, force: true }); } catch { /* 履歴を保存できなくても統合を続ける */ }
    try {
        const w = await ask('write', { path, text: got.text, force: true });
        if (w && w.stamp) state.stamp = w.stamp;
    } catch (e) {
        say('保存できません: ' + why(e));
        return null;
    }
    // 画面に、何行・どこが変わったかを表示する。
    // **誰が書いたかは表示できない。** ノートはただの Markdown で、書いた人の名前は
    // どこにも書いていないため（書かないと決めた。依頼 320）。分からないことを
    // 分かったように表示しないため、`who` は「ほかの端末」とする。
    // 衝突した場所は**行の中身で**保持する（行番号は入力のたびに変わるため）。
    const rows = rowsOf(got.text);
    incoming = {
        path,
        came: got.came || [],
        both: got.both || [],
        eyes: !!got.eyes,
        who: 'ほかの端末',
        spots: (got.spots || []).map((sp) => ({
            ours: rows.slice(sp.ours[0], sp.ours[0] + sp.ours[1]),
            theirs: rows.slice(sp.theirs[0], sp.theirs[0] + sp.theirs[1]),
        })),
        fields: got.fields || [],
    };
    keepIncoming();
    // 統合した本文を画面に表示する。**caret を移動させない**ため、表示画面の組み直しはこのあとに行う。
    loading = true;
    const body = got.text.startsWith(state.head) ? got.text.slice(state.head.length) : got.text;
    editor.setValue(body);
    loading = false;
    lastSaved = body;
    state.was = got.text;
    state.base = got.text;
    drawBand();
    return got.text;
}

/// 自動保存（依頼 512・本人「基本は自動保存。自発的に切れるようにしたい」）。
/// 自動保存をオフにしているあいだは、入力しても保存しない。「保存」を押下したときと、ノートから
/// 離れるときに一度だけ確認してから保存する（iPhone 版と同じ決まり）。
let autoSave = true;

/// 「保存」のボタン。**自動保存がオフで、未保存の変更があるときだけ表示する。**
/// 自動保存がオンのときに表示すると、押下しないと保存されないように見えるため。
function drawSaveNow() {
    const b = el('savenow');
    if (!b) return;
    // **単発エディタで開いたファイルには、上部のバーに専用の「保存」がある**（依頼 658）。
    // そのため、こちらのボタンは表示しない。
    b.hidden = autoSave || !state.open || !state.dirty || state.guest;
    const g = el('guestsave');
    if (g) g.hidden = !state.guest || !state.dirty;
}

/// ノートから離れるときの保存。自動保存がオンなら確認せずに保存する。オフなら一度だけ確認する。
async function leaveSave() {
    if (!state.dirty) return;
    if (autoSave) return save();
    const name = (state.open && state.open.title) || stem();
    if (await askYes('「' + name + '」の書きかけを保存しますか')) return save();
    // 保存しない場合は、未保存の印だけを外す。次の保存で古い本文が書き込まれないようにするため。
    state.dirty = false;
    drawSaveNow();
}

async function cmdAutoSave() {
    autoSave = !autoSave;
    window.amber.remember({ autoSave });
    drawSaveNow();
    say(autoSave ? '自動保存をオンにしました（入力すると保存されます）' : '自動保存をオフにしました（「保存」を押下したときに保存します）');
}

// ロック（依頼 629）

/// 開いているノートのロックの状態（`{ locked, why, dir }`）。core が返す。
let lockNow = { locked: false };
/// **「今だけ編集する」**を押下したノート。**ノートから離れたら一覧から外す。**
/// 本人が「そのときだけ外す。閉じると自動でロックに戻る」と決めたため。
const unlockedNow = new Set();

/// 現在入力できるかを返す。ロックされていないか、「今だけ編集する」を押下した場合に入力できる。
function canEdit() {
    if (!state.open) return false;
    return !lockNow.locked || unlockedNow.has(state.open.path);
}

/// 書き込むときに添える引数。**「今だけ編集する」を押下したノートのときだけ `unlock` を付ける。**
/// 押下していないのに `unlock` を送ると、core のロックの検査を通ってしまうため。
function lockArg() {
    return state.open && unlockedNow.has(state.open.path) ? { unlock: true } : {};
}

/// core にロックの状態を問い合わせて、ロックのバー（`#lockbar`）と画面の状態を合わせる。
async function loadLock() {
    lockNow = { locked: false };
    if (!state.open) { drawLock(); return; }
    try {
        lockNow = await ask('locked', { path: state.open.path });
    } catch { /* 問い合わせに失敗したときはロックなしとして扱う（編集できないより、編集できるほうが利用者が困らないため） */ }
    drawLock();
}

/// ロックのバー（`#lockbar`）を表示し、入力できるかどうかを設定する。
function drawLock() {
    const bar = el('lockbar');
    const on = !!(state.open && lockNow.locked);
    bar.hidden = !on;
    if (on) {
        const free = unlockedNow.has(state.open.path);
        const where = lockNow.why === 'folder'
            ? '「' + leafOf(lockNow.dir || '') + '」はロックされたフォルダです'
            : 'このノートはロックされています';
        bar.querySelector('.t').textContent = free
            ? where + '。このノートを閉じるまで、一時的に編集できます'
            : where;
        el('lockedit').hidden = free;
        el('lockoff').textContent = lockNow.why === 'folder' ? 'フォルダのロックをやめる' : 'ロックをやめる';
    }
    // **入力自体をできなくする。** 見た目だけを読み取り専用にしても、入力すると自動保存が実行されるため。
    if (editor) editor.updateOptions({ readOnly: on && !unlockedNow.has(state.open?.path) });
    el('read').contentEditable = String(canEdit());
    document.body.classList.toggle('locked', on && !canEdit());
}

el('lockedit').onclick = () => {
    if (!state.open) return;
    unlockedNow.add(state.open.path);
    drawLock();
    if (editor && view !== 'read') editor.focus();
    say('いまだけ編集できます（閉じると、またロックに戻ります）');
};
el('lockoff').onclick = () => cmdLock(false);

/// ロックする／ロックをやめる。**ノートでもフォルダでも同じ関数を使う**（どちらかは core が判断する）。
async function cmdLock(on, what) {
    const path = what || (state.open && state.open.path);
    if (!path) { say('ロックするノートを、先に開いてください'); return; }
    const isDir = !!what && !path.endsWith('.md');
    const name = isDir ? '「' + leafOf(path) + '」' : 'このノート';
    if (!on) {
        // **ロックをやめる操作は元に戻せる**が、一度は確認する。ロックは押し間違いを
        // 防ぐためのもので、そのロック自体が一回の押下で外れては意味が薄いため。
        const ok = await askYes(name + 'のロックをやめますか');
        if (!ok) return;
    }
    try {
        await ask('lock', { path, on: !!on });
    } catch (e) {
        say('できません: ' + why(e));
        return;
    }
    if (!on) unlockedNow.delete(path);
    if (state.open) await loadLock();
    await reload({ quiet: true });
    say(on ? name + 'をロックしました' : name + 'のロックをやめました');
}

/// 保存。**他の端末が先に書き込んでいた場合は上書きしない。**
///
/// 同じフォルダを二つの端末で編集することが amber の前提なので、「開いたときと
/// 同じファイルか」を毎回確認する。異なる場合は利用者に選択させる。通知せずに
/// どちらかを捨てるのがいちばん悪いため。
async function save() {
    if (!state.open || !editor) return;
    // **ロックされたノートには書き込まない。** 画面は読み取り専用にしてあるが、貼り付けや
    // ほかの処理（同期の書き戻しなど）からこの関数が呼ばれることがあるため。
    if (!canEdit()) { state.dirty = false; return; }
    const path = state.open.path;
    // front matter を本文の先頭に戻してから書き込む。**戻さないと、保存のたびに front matter が
    // 消える**ため（タイトルもタグも作成日も）。
    // 統合したときに差し替えるので `let` にする。
    let text = state.head + editor.getValue();
    // 書き込む直前の状態を履歴に積む。書き込んだあとに積むと、戻る先が「現在の状態」になるため。
    keepStep(editor.getValue());
    // **過去バージョンの一世代にするかは core が決める。** 同じフォルダを二つの端末で
    // 編集するので、端末ごとに決まりが異なると、片方が削除した世代をもう片方は残っていると
    // 判断してしまうため。デスクトップ版は「保存する前の状態はこれです」と渡すだけにする。
    if (!state.guest) {
        try {
            await ask('keep', { root: rootOf(path), path, text: state.was ?? text, gap: KEEP_GAP });
        } catch { /* 履歴を保存できなくても、ノートの保存は続ける */ }
    }
    // **分岐する前の状態**（開いた時点、または前回保存できた時点の中身）。
    // `state.was` はこのあと上書きされるので、先に保持しておく。
    const ancestor = state.base ?? state.was ?? text;
    state.was = text;
    try {
        const r = await ask('write', { path, text, stamp: state.stamp, ...lockArg() });
        if (r && r.conflict) {
            // **どちらの変更も捨てず、統合する。**
            //
            // 「こちらで上書きする／相手の内容を読み直す」の二択にすると、どちらを選択しても
            // **片方が書いた内容が消える**ため。amber はグループで同じフォルダを編集することが
            // 前提なので、統合する。
            //
            // 統合の方法は core（`merge`）が決める。分岐する前（開いた時点の中身）と、
            // こちらと、同期先の 3 つを渡す。同じ場所を二人が書いていた場合は
            // 両方を残す（判断できない場合は残す）。
            const merged = await mergeIn(path, text, ancestor);
            if (merged === null) {
                // 統合できなかった場合（同期先を読めないなど）は、ノートを開き直してファイルの内容を表示する。
                state.dirty = false;
                await openNote(path);
                return;
            }
            text = merged;
        }
        if (r && r.stamp) state.stamp = r.stamp;
        // 書き込めた時点で画面とファイルが一致したので、統合の基準（`state.base`）を更新する。
        state.base = text;
        state.dirty = false;
        el('state').textContent = '保存しました';
        drawSaveNow();
        syncSoon();
        nameSoon();
        await freshenRow(path);
        drawStrip();
        setTimeout(() => {
            if (!state.dirty && state.open && state.open.path === path) {
                el('state').textContent = when(state.open.updated);
                drawSaveNow();
            }
        }, 1400);
    } catch (e) {
        el('state').textContent = '保存できません';
        drawSaveNow();
        say('保存できません: ' + why(e));
    }
}

/// 作成したノートの本文に入力位置を置く。表示画面では描き終えてから本文の末尾に置き、コード画面ではエディタに置く。
/// 表示画面のまま隠れたエディタに置くと、入力した文字が失われ、`n` が別のノートを作るため。
async function caretToNew() {
    if (view === 'write' || !state.open) { if (editor) editor.focus(); return; }
    await drawRead();
    const box = el('read');
    if (!readCurrent() || box.contentEditable !== 'true') return;
    const last = box.lastElementChild || box;
    box.focus();
    const r = document.createRange();
    r.selectNodeContents(last);
    r.collapse(!last.textContent.trim());
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
}

/// 新しいノートを作る。`title` を渡すと、そのタイトルで作る（Web から取り込むときに使う。
/// **ページのタイトルがそのままファイル名になる**ほうが、あとで探しやすいため）。
async function newNote(title) {
    // フォルダを表示している場合は、そのフォルダに作る。「どこに作成されたか分からない」
    // 状態が利用者にとっていちばん困るため。
    const dir = hereDir();
    try {
        const r = await ask('new', { dir, title: title || '' });
        await reload({ quiet: true });
        await openNote(r.path);
        await caretToNew();
        // **作成したノートのパスを返す。** 貼り付けてノートを作る処理（`cmdPasteNote`）が、
        // 作成できたかどうかを判断するのに使うため。
        return r.path;
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
}

/// **新しいノートのダイアログ**（依頼 513・iPhone 版の `Making` と同じ形にすると本人が決めた）。
/// タイトル・タグ・テンプレートを先に選択できる。**何も選択しなくても
/// 作成できる**（空のままなら本文の一行目がタイトルになる）。初めて使う利用者が、何も
/// 分からなくても「作成」を押下するだけで先へ進めるようにするため。
let nnDone = null;
function askNewNote() {
    const box = el('newform');
    const title = el('nntitle');
    const tagIn = el('nntag');
    const chips = el('nntags');
    const known = el('nnknown');
    const tmpl = el('nntmpl');
    const tags = [];
    title.value = '';
    tagIn.value = '';
    const drawChips = () => {
        chips.innerHTML = tags.map((t, i) => '<button type="button" class="on" data-i="' + i + '">#' + escapeHtml(t) + ' ✕</button>').join('');
        for (const b of chips.querySelectorAll('button')) b.onclick = () => { tags.splice(Number(b.dataset.i), 1); drawChips(); };
        const mine = tagsOf(state.notes).map(([t]) => t).filter((t) => !tags.includes(t)).slice(0, 12);
        known.innerHTML = mine.map((t) => '<button type="button">#' + escapeHtml(t) + '</button>').join('');
        known.querySelectorAll('button').forEach((b, i) => { b.onclick = () => { tags.push(mine[i]); drawChips(); }; });
        known.hidden = !mine.length;
    };
    const addTag = () => {
        const t = tagIn.value.trim().replace(/^#+/, '').trim();
        tagIn.value = '';
        if (t && !tags.includes(t)) tags.push(t);
        drawChips();
    };
    const drawTmpl = () => {
        const rows = sortNotes(state.notes.filter((n) => inTemplates(n.book)));
        if (!rows.length) {
            tmpl.innerHTML = '<button type="button" data-seed="1">サンプルのテンプレートを入れる（週報・議事録・買い物リスト）</button>'
                + '<span class="hint">「' + TEMPLATES + '」フォルダに置いたノートが、ここに並びます</span>';
            tmpl.querySelector('[data-seed]').onclick = async () => {
                try { await window.amber.templates(state.root); await reload({ quiet: true }); } catch (e) { say('入れられません: ' + why(e)); }
                drawTmpl();
            };
            return;
        }
        tmpl.innerHTML = rows.map((n, i) => '<button type="button" data-i="' + i + '">' + escapeHtml(n.title || '（タイトルなし）') + '</button>').join('');
        tmpl.querySelectorAll('button').forEach((b, i) => { b.onclick = () => shut({ template: rows[i].path }); });
    };
    const shut = (v) => {
        box.hidden = true;
        if (nnDone) { const f = nnDone; nnDone = null; f(v); }
    };
    const go = () => { addTag(); shut({ title: title.value.trim(), tags: tags.slice() }); };
    drawChips();
    drawTmpl();
    tagIn.onkeydown = (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (isEnter(e)) { e.preventDefault(); addTag(); }
        else if (e.code === 'Escape') { e.preventDefault(); shut(null); }
    };
    el('nnok').onclick = go;
    el('nncancel').onclick = () => shut(null);
    box.onmousedown = (e) => { if (e.target === box) shut(null); };
    box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Escape') { e.preventDefault(); shut(null); }
        else if (isEnter(e) && e.target === title) { e.preventDefault(); go(); }
    };
    box.hidden = false;
    title.focus();
    return new Promise((resolve) => { nnDone = resolve; });
}

/// 「新しいノート」。ダイアログで確認してから作成する。作成する場所は `newNote` と同じ（表示しているフォルダ）。
async function cmdNewNote() {
    if (state.guest) closeGuest();
    const got = await askNewNote();
    if (!got) return null;
    if (got.template) {
        try {
            const here = inTemplates(hereDir()) ? rootOf(hereDir()) : hereDir();
            const r = await ask('copy', { path: got.template, dir: here });
            await reload({ quiet: true });
            await openNote(r.path);
            if (editor) editor.focus();
            return r.path;
        } catch (e) { say('作れません: ' + why(e)); return null; }
    }
    const at = await newNote(got.title);
    if (at && got.tags.length) {
        await editNote((t) => ask('settags', { text: t, tags: got.tags }).then((r) => r.text));
    }
    return at;
}

// 読み直し

/// 保存したノート一つについて、一覧の行だけを更新する。
///
/// **保存したあとにフォルダ全体を読み直さない。** ノートが 1002 件ある場合、読み直しに毎回
/// 370ms かかる（core が 220ms、一覧の組み直しが 150ms）。しかも入力を終えて
/// 0.7 秒後に実行されるので、**入力を終えるたびに画面が固まる**ため。保存したノートの
/// 内容はデスクトップ版が把握しており、外部で何かが変わった場合はファイルの監視（`onChanged`）が
/// 別に通知する。
///
/// **上書きする項目は、名前を指定して選ぶ。** 返ってきた値をすべて上書きしてはいけない。
/// `note` は「amber の外にあるファイル」も読める関数なので、`rel` はファイル名
/// だけ、`book` は空で返る。すべて上書きすると、**保存するたびにノートが
/// いちばん上のフォルダへ移ったように見える**（共有のマークも消える）ため。
/// 本文を編集して変わるのは、下に並べた項目だけである。
///
/// 問い合わせに失敗した場合は、フォルダ全体を読み直す。一覧が古いまま残るよりよいため。
const FRESH = ['title', 'excerpt', 'tags', 'updated', 'created', 'bytes', 'search'];

/// デスクトップ版が最後に書き込んだノート。ファイルの監視が、デスクトップ版自身の書き込みで
/// 反応したのかを判断するために使う。
///
/// **一度だけ・数秒間だけ使う**（依頼 479）。書き込んだパスを保持し続けると、
/// **そのノートへの外部からの変更を、そのあとずっと無視する**ため。たとえば、
/// デスクトップ版で保存したあと iPhone 版で編集しても、デスクトップ版に反映されなくなる
/// （二台で同じフォルダを編集する場合に起きる）。
let lastWrote = null;
let lastWroteAt = 0;

async function freshenRow(path) {
    lastWrote = path;
    lastWroteAt = Date.now();
    const at = state.notes.findIndex((n) => n.path === path);
    if (at < 0) return reload({ quiet: true });
    let one;
    try {
        one = await ask('note', { path });
    } catch {
        return reload({ quiet: true });
    }
    const row = { ...state.notes[at] };
    for (const k of FRESH) if (k in one) row[k] = one[k];
    state.notes[at] = row;
    if (state.open && state.open.path === path) state.open = row;
    drawTitle();
    drawList();
}

async function reload(opts) {
    try {
        // **保存ディレクトリごとに読み込んで、一つの一覧にまとめる**（依頼 511）。core は
        // 一度に一つの保存ディレクトリしか扱わない。二つを一つに見せるのは画面の都合なので、
        // core ではなく画面の側で行う。相対パスで返ってくるパスは、ここで絶対パスにする。
        const notes = [];
        const books = [];
        const locks = [];
        const stars = new Set();
        const colors = {};
        const came = {};
        const waiting = [];
        const shares = [];
        const trouble = {};
        let firstErr = null;
        const places = state.places.length ? state.places : (state.root ? [{ name: bookName(state.root), dir: state.root }] : []);
        for (const p of places) {
            let r;
            try {
                r = await ask('notes', { path: p.dir });
            } catch (e) {
                // **読めない保存ディレクトリを、無かったことにしない。** 外付けのドライブを
                // 外した・フォルダを削除した場合は、一覧からはノートが消えるが、左の列には薄く残してエラーを表示する。
                trouble[p.dir] = why(e);
                firstErr = firstErr || e;
                continue;
            }
            const abs = (rel) => (rel ? p.dir + '/' + rel : p.dir);
            for (const n of r.notes || []) notes.push({ ...n, root: p.dir, place: p.name, book: abs(n.book) });
            for (const b of r.books || []) books.push(abs(b));
            for (const l of r.locks || []) locks.push(abs(l));
            for (const s of r.stars || []) stars.add(s);
            for (const [k, v] of Object.entries(r.colors || {})) colors[abs(k)] = v;
            // 共有へ移したノートが、元にあったフォルダ。**メニューに「どこへ戻すか」
            // を表示するのに使う。** メニューを開くたびに問い合わせると、押下する前に時間がかかるため。
            for (const [k, v] of Object.entries(r.came || {})) came[abs(k)] = abs(v);
            for (const w of r.waiting || []) waiting.push(w);
            for (const s of r.shares || []) shares.push({ at: abs(s.at), by: s.by, received: !!s.received });
        }
        state.placeTrouble = trouble;
        if (places.length && Object.keys(trouble).length === places.length) throw firstErr;
        state.notes = notes;
        state.books = books;
        state.locks = locks;
        state.stars = [...stars].sort();
        state.colors = colors;
        state.came = came;
        state.waiting = waiting;
        state.shares = shares;
        // 開いているノートの情報を、読み直した新しい行に置き換える（更新時刻が変わるため）。
        if (state.open) {
            state.open = state.notes.find((n) => n.path === state.open.path) || state.open;
            drawTitle();
        }
        // **削除されたノートのタブは、残さない**（依頼 612）。
        dropGoneTabs();
        // **削除されたタグやフォルダで絞り込んだままにしない。** 外部で削除された
        // ものを選択したままだと、一覧がずっと空になり、理由が絞り込みのボタンの列にしか表示されないため。
        const tags = new Set(tagsOf(state.notes).map(([t]) => t));
        state.picks.tag = state.picks.tag.filter((t) => tags.has(t));
        state.picks.book = state.picks.book.filter((b) => state.books.includes(b));
        drawRail();
        drawDrawers();
        drawDrawer();
        drawCloud();
        drawList();
        // 起動した直後は `state.root` がまだ無く同期の状態を描画できていないので、ここで描画する。
        drawSyncState();
    } catch (e) {
        if (!opts || !opts.quiet) say('読めません: ' + why(e));
    }
}

// キー

function moveCursor(delta) {
    const rows = [...el('rows').querySelectorAll('.row')];
    if (!rows.length) return;
    const at = rows.findIndex((r) => r.classList.contains('on'));
    const next = rows[Math.min(rows.length - 1, Math.max(0, (at < 0 ? -1 : at) + delta))];
    if (next) {
        openNote(next.dataset.path);
        next.scrollIntoView({ block: 'nearest' });
    }
}

// **キーは `e.code` で判定する。`e.key` ではない。** JIS 配列では `key` が
// `Zenkaku`・`Process`・`Unidentified` のどれにもなり、IME がキー入力を受け取っている
// 間は `?` も `Process` になるため。
/// 取り消し・やり直し。**キャプチャの段階でイベントを受け取る。**
///
/// Monaco にも表示画面にも独自の取り消し機能があるが、どちらも
/// `editor.setValue()` で本文を置き換えたところ（表・図・チェックボックス）で履歴がすべて消える。
/// そのため、押下した直後に ⌘Z を押しても何も起きない。ノートの本文を履歴に積んでいる
/// デスクトップ版の取り消しに一本化する。
///
/// **バブリングの段階ではイベントが渡らないことがある。** Monaco は自分の textarea で ⌘Z を
/// 受け取り、そこで止めることがあるため。キャプチャの段階であれば、どこで入力していても先に
/// 受け取れる。ダイアログと図の編集画面の中だけは、それぞれのイベント処理に任せる。
/// ⌘S は「保存」ではなく「過去バージョンを残す」とする。⌘S を押す習慣に、意味のある動作で応えるため。
document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.code !== 'KeyS' || e.shiftKey) return;
    if (!el('veil').hidden || !el('studio').hidden || !state.open) return;
    e.preventDefault();
    e.stopPropagation();
    cmdKeepNow();
}, true);

document.addEventListener('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.code !== 'KeyZ') return;
    if (!el('veil').hidden || !el('studio').hidden) return;
    if (!state.open) return;
    e.preventDefault();
    e.stopPropagation();
    stepBack(e.shiftKey);
}, true);

document.addEventListener('keydown', (e) => {
    const inField = e.target === el('find');
    const inEditor = el('ed').contains(e.target);
    // **表示画面も入力する場所として扱う。** 扱わないと、Enter がショートカットとして
    // 処理されてフォーカスが編集画面へ移り、表示画面で改行できなくなるため。
    const inRead = el('read').contains(e.target);

    // 画面の切り替えは、どこで入力していても動作させる。書いている最中に読みたく
    // なるので、エディタの中で動作しないと意味がないため。そのため、
    // 「入力する場所では修飾キーの無いキーは文字として扱う」処理より手前に置く。
    if (e.code === 'F12') { e.preventDefault(); setZen(!zen); return; }
    // F5 は、どこで入力していても動作させる。外部でフォルダごと削除されたときに
    // 押下するキーなので、エディタの中にいるときに動作しないと意味がないため。
    if (e.code === 'F5' || ((e.metaKey || e.ctrlKey) && e.code === 'KeyR' && !e.shiftKey)) {
        e.preventDefault(); cmdRefresh(); return;
    }
    if (e.code === 'Escape') {
        // **手前に表示されているものから閉じる。** ダイアログが開いているのに大きい画面の表示が
        // 戻ると、閉じたつもりのダイアログが残るため。
        // **はじめの案内（依頼 656）はいちばん手前にある。** Esc は「やめる」と同じ処理を行う。
        // 「次へ」を押下するまで進めない作りなので、Esc を無効にすると、案内が指す場所を見失った
        // 利用者にできることが無くなるため。
        if (tourOn && tourStop) { e.preventDefault(); tourStop(); return; }
        // ようこそ画面（依頼 654）は、いちばん手前にある。Esc は小さい文字のリンクと同じ処理を行う。
        // Esc を無効にしない。Esc で閉じられないようこそ画面は、押下する場所を見つけられなかった
        // 利用者にとって、先へ進めない画面になるため。
        if (helloOn && helloShut) { e.preventDefault(); helloShut('skip'); return; }
        if (!el('lens').hidden) { e.preventDefault(); closeLens(); return; }
        if (!el('emoji').hidden) { e.preventDefault(); closeEmoji(); return; }
        if (!el('more').hidden) { e.preventDefault(); closeMenu(); return; }
        if (!el('veil').hidden) { e.preventDefault(); closeSheet(null); return; }
        if (zen) { e.preventDefault(); setZen(false); return; }
        // 表示画面で入力している途中の Esc は、本文に書き戻してからフォーカスを外す。
        if (el('read').contains(e.target)) { syncRead(); document.activeElement?.blur(); return; }
    }

    // **修飾キー付きのキーは、修飾キーの無いキーより先に判定する。**
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyP') {
        e.preventDefault(); palette(); return;
    }
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyO') {
        e.preventDefault(); toggleToc(); return;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyD' && state.open) {
        e.preventDefault(); cmdStar(); return;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyE') { e.preventDefault(); toggleRead(); return; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyP') { e.preventDefault(); toggleSplit(); return; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyO') { e.preventDefault(); cmdOpenOutside(); return; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyS') { e.preventDefault(); save(); return; }
    // 文字の大きさ。**`e.code` はキーの位置を表す。** 刻印ではなく、US 配列での位置を返す。
    //
    // **JIS 配列の「＋」は `Semicolon` の位置にある**（`; ＋ れ` のキー）。`Equal` は JIS 配列では
    // 「＾ へ」のキーなので、`Equal` だけを判定すると、Ctrl＋「＋」を刻印どおりに
    // 押しても大きくならないため。ブラウザも JIS 配列では Ctrl＋; で拡大する。
    // `Equal` も残す（US 配列の `=` `+`、JIS 配列で＾を押す利用者のため）。
    // **カレンダーを表示しているときは、カレンダーの文字を変える**（依頼 623）。表示されていない
    // ノートの文字が変わっても、押した利用者には何も起きていないのと同じであるため。
    const calUp = !el('cal').hidden;
    if ((e.metaKey || e.ctrlKey) && (e.code === 'Equal' || e.code === 'Semicolon' || e.code === 'NumpadAdd')) {
        e.preventDefault(); if (calUp) setCalFont(calFontStep + 1); else setFont(fontStep + 1); return;
    }
    if ((e.metaKey || e.ctrlKey) && (e.code === 'Minus' || e.code === 'NumpadSubtract')) {
        e.preventDefault(); if (calUp) setCalFont(calFontStep - 1); else setFont(fontStep - 1); return;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'Digit0') {
        e.preventDefault(); if (calUp) setCalFont(0); else setFont(0); return;
    }
    // 書式のショートカット。**書式のボタンの列のボタンと同じ処理を通す。** ボタンを押下した場合と
    // キーで入力した場合で結果が異なると、どちらかが誤った結果になるため。
    if (e.metaKey || e.ctrlKey) {
        const hit = markKey(e);
        if (hit) { e.preventDefault(); hit(); return; }
    }
    // ショートカットの一覧（⌘?）。mac で「ショートカットを見る」はこのキーである。
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'Slash') {
        e.preventDefault(); cmdKeys(); return;
    }
    // 左の列を畳む（Inkdrop の ⌘/ と同じ）。狭い画面では二列分の幅を本文に使えるため。
    if ((e.metaKey || e.ctrlKey) && e.code === 'Slash') {
        e.preventDefault();
        // `⌥` を加えると二列目（ノートの一覧）を畳む。**同じキーの組み合わせに揃える。**
        // 畳む操作は一つの動きで、畳む対象が異なるだけであるため。
        //
        // **`⇧` ではない。** `⌘⇧/` は mac では `⌘?` であり、どのアプリでも
        // 「ショートカット一覧」を表すので、一つ上の条件が先に処理するため。`⌘⇧/` を割り当てると、
        // 一覧を畳む操作をキーボードから実行できない（依頼 447）。
        if (e.altKey) toggleList(); else toggleRail();
        return;
    }
    // **ノートをまとめて選択する。** 入力中は処理しない。エディタと検索欄の
    // `⌘A` は「文字をすべて選択する」であり、そちらを優先するため。
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyA' && !inField && !inEditor && !inNote(document.activeElement)) {
        e.preventDefault();
        pickAll();
        return;
    }
    // 新しいノートと、ノートの検索。
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyN') { e.preventDefault(); cmdNewNote(); return; }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyF') { e.preventDefault(); openFind(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === 'Escape') {
        // 検索欄の Esc は**検索欄を閉じて空にする。** 見えない絞り込みを残さないため。
        if (inField) { el('find').blur(); closeFind(); return; }
        // ノートを選択している場合は、まず選択を解除する。いちばん手前のものから閉じるため。
        if (state.picked.size) { unpickAll(); return; }
        if (inEditor) { document.activeElement.blur(); return; }
    }
    // 文字を入力する場所では、修飾キーの無いキーは文字として扱い、ショートカットとして扱わない。
    if (inField || inEditor || inRead) return;

    if (e.code === 'ArrowDown' || e.code === 'KeyJ') { e.preventDefault(); moveCursor(1); }
    else if (e.code === 'ArrowUp' || e.code === 'KeyK') { e.preventDefault(); moveCursor(-1); }
    else if (isEnter(e)) { e.preventDefault(); if (editor) editor.focus(); }
    else if (e.code === 'KeyN') { e.preventDefault(); cmdNewNote(); }
    // **消すのは、必ず訊いてから。** 入力する場所では上の行で処理を終えているので、
    // ここに来るのはノートの一覧を操作しているときだけである。
    else if ((e.code === 'Backspace' || e.code === 'Delete') && state.open) {
        e.preventDefault(); cmdDelete();
    }
    else if (e.code === 'Slash') { e.preventDefault(); openFind(); }
});

/// 修飾キー付きのキー入力を、書式のボタンの列のボタンと同じ処理に対応させる。
///
/// **表は一つ（`MARKS`）。** 編集画面用のコピーを別に持つと、キーボードから入力したときだけ
/// 表示画面で動作しない、という差が生じるため（⌘B が書式のボタンの列からは動作し、キーからは
/// 動作しない）。利用者には原因を区別できない。`MARKS` に書いたキーをそのまま使う。
///
/// **`e.code` で判定する。** JIS 配列では `e.key` が `Process` になり、数字の
/// 列は配列によって別の文字になるため。`Digit8` は「8 の位置のキー」なので、配列によらず動く。
function keyName(e) {
    const c = e.code;
    let base = '';
    if (/^Key[A-Z]$/.test(c)) base = c.slice(3);
    else if (/^Digit[0-9]$/.test(c)) base = c.slice(5);
    else if (c === 'Quote') base = "'";
    else return '';
    return '⌘' + (e.shiftKey ? '⇧' : '') + base;
}

/// 見出しの深さは、キーボードからは 1 回のキー入力で指定できるようにする。**書式のボタンの列のボタンは、
/// 押下するたびに深くなる**動きのままとする。「一つの機能に複数の名前を付けない」はボタンの決まりで、
/// キーボードには当てはまらないため（Inkdrop も `toggle-heading-1` … `-4` を別々に持っている）。
const HEAD_KEYS = { '⌘1': 1, '⌘2': 2, '⌘3': 3, '⌘4': 4 };

function markKey(e) {
    const name = keyName(e);
    if (!name) return null;
    const n = HEAD_KEYS[name];
    if (n !== undefined) {
        return () => (onRead()
            ? readBlockAs('h' + n)
            : applyMark('head', String(n)));
    }
    const found = MARKS.flat().find((m) => m[1] === name && m[2]);
    return found ? found[2] : null;
}

/// 貼り付けたものが画像の場合は、画像をノートと同じフォルダに保存してリンクを挿入する。
///
/// **処理するのは画像のときだけ。** 文字の貼り付けはエディタが処理する。
/// ここで文字の貼り付けを処理すると、Monaco の取り消しの履歴が途切れるため。
/// 貼り付けたものが**画像そのものかどうか**を判断する（依頼 616・本人「Excel で複数セルを
/// 範囲指定してコピーしてアンバーに貼り付けすると、絵の扱いになっている」）。
///
/// **Excel は、一回のコピーで 3 種類のデータをクリップボードに入れる。** 選択した範囲の画像
/// （PNG）、表（`text/html`）、タブ区切りの文字（`text/plain`）である。
/// 「画像があれば画像として扱う」と判断すると、**表を貼り付けたつもりがスクリーンショット**に
/// なるため。Word も Excel も、ブラウザの表も同じ形である。
///
/// **文字の有無で判断する。** スクリーンショットを撮って貼り付ける場合（⌘⇧4）は、
/// 文字が一つも含まれない。この場合だけが本当に「画像そのもの」である。
///
/// **ウェブの画像を右クリックでコピーした場合も、文字は含まれない**（`text/html` は
/// `<img>` だけで、`text/plain` は空）ので、画像として挿入する。
function justAPicture(data) {
    if (!data) return true;
    if ((data.getData('text/plain') || '').trim()) return false;
    const html = data.getData('text/html') || '';
    if (!html.trim()) return true;
    // 文字が無く `<img>` だけを含む HTML は、画像そのものとして扱う。
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    return !body || !body.textContent.trim();
}

document.addEventListener('paste', async (e) => {
    // **「表示」画面での貼り付けも処理する。** スクリーンショットを撮って貼り付ける操作は、
    // 「表示」画面でいちばん行いたい操作であるため。
    if (!state.open || !editor) return;
    const items = [...(e.clipboardData?.items || [])];
    const pic = items.find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    if (!pic || !justAPicture(e.clipboardData)) return;
    e.preventDefault();
    e.stopPropagation();
    const got = await window.amber.clipboardImage();
    if (!got) { say('その画像は読めません'); return; }
    await attach(got.b64, got.ext);
}, true);

/// 左の列を畳む。
let railOff = false;
function toggleRail() {
    railOff = !railOff;
    document.body.classList.toggle('norail', railOff);
    window.amber.remember({ railOff });
    if (editor) setTimeout(() => editor.layout(), 0);
}

/// ノートの一覧（二列目）を畳む。
///
/// **三列目だけを表示する「ノートだけ」の操作は作らない。** 二列とも畳めば同じ表示になり、
/// `F12`（ノートだけを大きく表示する）も既にあるため。同じ表示になる操作を三つ
/// 持つと、どの操作で畳んだのかによって戻し方が異なる画面になる。
let listOff = false;
function toggleList() {
    listOff = !listOff;
    document.body.classList.toggle('nolist', listOff);
    window.amber.remember({ listOff });
    if (editor) setTimeout(() => editor.layout(), 0);
}

/// 表示したノートの履歴。
///
/// **開いた順に積む。** 一覧の並び順ではない。「さっき表示していたノート」は、
/// 一覧の並び順の隣ではなく、開いた順の隣にあるため。
const trail = [];
let trailAt = -1;
function trailPush(path) {
    if (trail[trailAt] === path) return;
    trail.splice(trailAt + 1);
    trail.push(path);
    trailAt = trail.length - 1;
}
// 「前へ／次へ」の操作（`walk`）は作らない（本人「要らない」）。履歴（`trail`）は、
// 開き直しの `walking` の目印のために残している。


// ノートから使われていない画像（依頼 449）

/// 表示している画像の一覧と、選択されている画像。
let spareRows = [];
let sparePicked = new Set();

/// **使われていない画像を数えるのは core、削除は OS のゴミ箱へ移して行う。**
///
/// 「使われていない」と判断できるのは、すべてのノートを読み終えた場合だけである。
/// そのため、読めなかったノートがある場合は、削除する前にそのことを表示する。
/// 通知せずに少なく数えると、使われている画像を削除するおそれがあり、いちばん危ないため。
async function cmdSpare() {
    if (!state.root) { say('保存場所がありません'); return; }
    // すべての保存ディレクトリについて数え、一つの表にまとめる（依頼 511）。
    const got = { pictures: [], unsure: [] };
    for (const p of state.places) {
        if (state.placeTrouble[p.dir]) continue;
        try {
            const one = await window.amber.call('spare', { path: p.dir });
            got.pictures.push(...(one.pictures || []));
            got.unsure.push(...(one.unsure || []));
        } catch (e) {
            say('数えられません: ' + why(e));
            return;
        }
    }
    spareRows = got.pictures || [];
    sparePicked = new Set();
    const box = el('spare');
    const warn = box.querySelector('.warn');
    const unsure = got.unsure || [];
    warn.hidden = !unsure.length;
    warn.textContent = unsure.length
        ? '読めなかったノートが ' + unsure.length + ' 件あります（' + unsure.slice(0, 3).join('・')
          + (unsure.length > 3 ? ' ほか' : '') + '）。そのノートが使っている画像も、'
          + 'ここに混じります'
        : '';
    box.hidden = false;
    drawSpare();
}

function drawSpare() {
    const box = el('spare');
    box.querySelector('.go').textContent = BIN + 'へ入れる';
    const grid = box.querySelector('.grid');
    const sum = box.querySelector('.sum');
    if (!spareRows.length) {
        grid.innerHTML = '<div class="none">使われていない画像はありません。</div>';
        sum.textContent = '';
        box.querySelector('.go').disabled = true;
        box.querySelector('.all').disabled = true;
        return;
    }
    const bytes = spareRows.reduce((n, r) => n + (r.bytes || 0), 0);
    sum.textContent = spareRows.length + ' 枚・' + spareSize(bytes)
        + (sparePicked.size ? '（' + sparePicked.size + ' 枚を選んでいます）' : '');
    box.querySelector('.go').disabled = !sparePicked.size;
    box.querySelector('.all').disabled = false;
    box.querySelector('.all').textContent =
        sparePicked.size === spareRows.length ? 'すべてやめる' : 'すべて選ぶ';
    grid.innerHTML = spareRows.map((r) => {
        const on = sparePicked.has(r.path) ? ' on' : '';
        // 元のノートの名前は推測にすぎないので、断定する表現にしない。
        const from = r.note ? escapeHtml(r.note) + ' のもの' : '元のノートは不明です';
        return '<div class="cell' + on + '" data-at="' + escapeHtml(r.path) + '">'
            + '<div class="shot"><img loading="lazy" src="' + fileURL(r.path) + '" alt=""></div>'
            + '<div class="cap"><b>' + (sparePicked.has(r.path) ? '選んでいます' : from) + '</b><br>'
            + spareSize(r.bytes || 0) + '・' + (when(r.when) || '日付なし') + '</div></div>';
    }).join('');
}

/// バイト数を、利用者が読める表記に変換する。**関数名を一般的な名前にしない**（依頼 424）。
/// `size` のような名前は、あとから同じ名前の関数が書かれて上書きされるおそれがあるため。
function spareSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / 1024 / 1024).toFixed(1) + ' MB';
}

el('spare').addEventListener('click', async (e) => {
    const box = el('spare');
    if (e.target === box || e.target.closest('.x')) { box.hidden = true; return; }
    const cell = e.target.closest('.cell');
    if (cell) {
        const at = cell.dataset.at;
        if (sparePicked.has(at)) sparePicked.delete(at); else sparePicked.add(at);
        drawSpare();
        return;
    }
    if (e.target.closest('.all')) {
        if (sparePicked.size === spareRows.length) sparePicked = new Set();
        else sparePicked = new Set(spareRows.map((r) => r.path));
        drawSpare();
        return;
    }
    if (e.target.closest('.go')) {
        const n = sparePicked.size;
        if (!n) return;
        // **ゴミ箱へ移す。** 完全な削除ではないので戻せるが、それでも一度は確認する。
        if (!await askYes(n + ' 枚を' + BIN + 'へ入れますか')) return;
        let done = 0;
        const left = [];
        for (const at of sparePicked) {
            const ok = await toBin(at);
            if (ok === true) done += 1; else left.push(at);
        }
        box.hidden = true;
        say(done + ' 枚を' + BIN + 'へ入れました'
            + (left.length ? '（' + left.length + ' 枚は入れられませんでした）' : ''));
    }
});


// カレンダー（依頼 453）

/// 表示している月と、選択している日。**カレンダーを開くたびに今月へ戻さない。**
/// 先の予定を確認しに来た利用者を、閉じて開くたびに今日の表示へ戻さないため。
let calMonth = null;
let calDay = null;
/// 表示の種類（`month` / `week` / `day`）。**選択した種類を保存する。** 週の表示を使う利用者を、
/// 開くたびに月の表示へ戻さないため（依頼 468）。
let calView = 'month';
/// **並べて表示**（依頼 471・名前は依頼 527 で変更）。日と週の表示のときだけ
/// 適用される。月の表を人ごとに分けると、一人分のセルが文字より小さくなるため。
/// この設定も保存する。**「グループカレンダー」とは呼ばない。** その名前は、
/// グループと共有している予定表のほうに使っているため。
let calGroup = false;
/// グループカレンダー（依頼 525）。`{ id, name }` か null。**この環境に保存する**
/// （`amber.json` の `group`）。`calendar.app.created` には予定表の一覧を読む権限が無く、
/// 名前から探し直せないため、保存していなければ「まだ無い」と同じ扱いになる。
let groupCal = null;
/// 表示している予定（依頼 529）。`'me'`（自分だけ）／`'group'`／`'both'`。
/// **初期設定は両方**（本人が決めた）。グループカレンダーが無ければ、絞り込む対象が無いので
/// 絞り込みのボタン（自分だけ／グループ／両方）も表示しない。選択できないものを表示しないため。
let calSide = 'both';
/// 見つけたグループカレンダーについて、一度確認したか（依頼 538）。
/// **断った利用者に毎回確認しないため。**
let groupAsked = false;
/// グループカレンダーを作成するときの名前（本人が決めた）。**Google カレンダーにも、
/// 端末のカレンダーにも、グループ全員の画面にもこの名前で表示される。**
const GROUP_NAME = 'ambər グループ';
/// 表示しない人（人ごとの列のキー）。**全員を並べると読めないため。** 十五人の列から
/// 三人を探すのは、目で行う作業としては負担が大きい（依頼 473）。この設定も保存する。
let calHide = [];
/// 土日を表示するか（本人が決めた・設定で選択する）。初期設定では表示する。
let calWeekend = true;
/// この Mac の予定の色（依頼 498・本人「オレンジっぽい色が好き」）。初期設定は淡い緑。
let calHereColor = '';
/// 人ごとの色（全員の表・人ごとの列のキー → 色）。決めていない人には名前から一つ選ぶ。
let calColors = {};

/// 選択できる色。**名前で呼べる八色**（依頼 540・本人が名前を決めた）。明るい背景
/// でも暗い背景でも読める濃さにする。
///
/// **十色から二色を除いた**（本人が決めた）。青は水色と、オレンジは赤と似ていて、
/// 小さな一行になると区別できないため。選択できる数が多いほど利用者が迷うので、
/// 数は少ないほうがよい。
///
/// **青を除いたので、青は、ほかの予定表（`away`）の予定だけの色になる。** 利用者のタグに青が
/// 無いので、青い予定は「自分では編集できない予定」だと分かる。
const CAL_COLORS = [
    ['#e0669c', 'ローズ'], ['#d9a400', 'アンバー'], ['#2f8a52', 'リーフ'],
    ['#8e5cb3', 'バイオレット'], ['#1fa3a3', 'シアン'], ['#c0392b', 'カーマイン'],
    ['#7a5c3a', 'セピア'], ['#5a6b7f', 'スレート'],
];
const colorName = (hex) => (CAL_COLORS.find(([h]) => h === hex) || [])[1] || hex;
/// 色の名前から色そのものへ（依頼 702）。知らない名前の場合は空を返す。
/// 意図しない色で塗るより、通常の色のままのほうがよいため。
const colorHex = (name) => (CAL_COLORS.find(([, n]) => n === name) || [])[0] || '';
/// 予定表ごとの色の**上書き**（依頼 711）。`予定表の名前 → #rrggbb`。
/// ここに無い予定表は、この Mac が持っている色をそのまま使う。
let calShelfColors = {};
/// この Mac が予定表ごとに持っている色（`amber-cal` から読む）。
let osShelfColors = {};

/// 予定表の色を読み直す（依頼 711）。
///
/// **一度読んだ色は保持する。** 月を移動するたびに読み直すと、`amber-cal` を
/// 予定の取得と色の取得で二回呼ぶことになるため。予定表の色はめったに
/// 変わらないので、設定で選び直したときだけ `force` で読み直す。
async function refreshShelfColors(force) {
    if (!hereOn) { osShelfColors = {}; return; }
    if (!force && Object.keys(osShelfColors).length) return;
    try {
        const got = await window.amber.cal(['calendars']);
        const out = {};
        for (const r of (got && got.shelves) || []) {
            if (r && r.title && r.color) out[r.title] = r.color;
        }
        osShelfColors = out;
    } catch { /* 色を読めなくても、予定そのものは表示する */ }
}

/// その予定表を表示する色を返す（`#rrggbb`。決まらなければ空）。
/// **利用者が選んだ色を、この Mac の予定表の色より優先する。**
function shelfHex(title) {
    if (!title) return '';
    return calShelfColors[title] || osShelfColors[title] || '';
}

/// **予定の表示色を、読み込むときに決めておく**（依頼 711）。
///
/// 色を決めるのは core（`caltint`）である。この関数は、**同じ答えになる組み合わせを
/// 二度問い合わせない**ことだけを行う。予定の数だけ別のプロセスと通信しないため。
/// iPhone 版の `paintAll` と同じ処理である。
async function paintAll(slots) {
    await refreshShelfColors();
    const seen = new Map();
    for (const s of slots) {
        const shelf = s.kind === 'here' ? shelfHex(s.from || '') : '';
        const key = [s.color || '', shelf, s.kind].join('\u0001');
        if (seen.has(key)) { Object.assign(s, seen.get(key)); continue; }
        try {
            const got = await window.amber.call('caltint', {
                color: s.color || '', shelf,
                away: s.kind === 'away', here: s.kind === 'here', plan: s.kind !== 'note',
            });
            const paint = { paint: (got && got.from) || '', paintHex: (got && got.hex) || '' };
            seen.set(key, paint);
            Object.assign(s, paint);
        } catch { /* 色が決まらなくても、予定そのものは表示する */ }
    }
}

/// ノートに書いてある色を、予定のラベルと行に付ける（依頼 702・711）。
///
/// **色の優先順位を決めるのは core**（`caltint`）である。読み込むときに決めて
/// `paint` に入れてある。この関数は、色が決まっている予定に style を足すだけである。
///
/// 青と自分の色には style を足さない。これらの色は CSS が持っていて、明るい配色と
/// 暗い配色で濃さが変わる（`--cal-here`）ため。ここで `#rrggbb` に固定すると、
/// 配色を切り替えても濃さが変わらなくなる。
///
/// `paint` が空になるのは、core に問い合わせられなかったときである。その場合は
/// 依頼 702 の決まりでここで色を決める。色が付かないより、依頼 702 の決まりで決めた色を付けるほうがよいため。
function evPaint(s) {
    if (s.paint === 'event' || s.paint === 'shelf') {
        return s.paintHex ? ' style="color:' + escapeAttr(s.paintHex) + '"' : '';
    }
    if (s.paint) return '';
    const hex = colorHex(s.color || '');
    return hex ? ' style="color:' + escapeAttr(hex) + '"' : '';
}
/// 人やタグに自動で割り当てる五色。並んだ順にローズ・アンバー・リーフ・
/// バイオレット・シアンを割り当て、六人目は再びローズにする。
/// 利用者が「見栄えのよい五色に絞り、五人を超えたら繰り返す」と決めたため。
///
/// **五色に青を入れない**（依頼 540）。青そのものを自動の色から外したため。
const LANE_COLORS = ['#e0669c', '#d9a400', '#2f8a52', '#8e5cb3', '#1fa3a3'];
/// その段（人ごとの行）の色を返す。決めてあればその色、無ければ**並んだ順**で五色を割り当てる。
function laneColor(key, n) {
    if (calColors[key]) return calColors[key];
    return LANE_COLORS[(Number(n) || 0) % LANE_COLORS.length];
}
function paintHereColor() {
    if (calHereColor) document.documentElement.style.setProperty('--cal-here', calHereColor);
    else document.documentElement.style.removeProperty('--cal-here');
}

/// 表示する予定だけを残す（隠した予定表の予定を除く）。**どの表示形式でも同じ関数**を
/// 通す。月の表示だけ予定表を隠せていない、という不整合を防ぐため。ノートの予定は除かない。
/// **誰の用事かを示すタグ**（依頼 539）を、予定の `notes` からまとめて読む。
///
/// タグはメモ欄のいちばん最後の行に置く。**メモ欄のどこを読むかは core**
/// （`caltag`）が決める。ここで切り出すと、デスクトップ版と iPhone 版で読み方が二つになるため。
///
/// **core には一度で問い合わせる。** 月の表には予定が何十件も並ぶので、一件ずつ
/// 問い合わせると、その数だけ通信が発生するため。
async function readCalTags(slots) {
    // **色も、同じ一度の問い合わせで読む**（依頼 702・甲）。誰の用事かのタグは
    // グループの予定にしか入らないが、色は自分だけの予定にも入るため。
    // **ほかの予定表（`away`）のメモは読まない。** amber が読む理由が無いため。
    const want = slots.filter((s) => s.notes && (inGroup(s) || s.kind === 'here'));
    if (!want.length) return;
    try {
        const got = await window.amber.call('caltag', { notes: want.map((s) => s.notes) });
        const each = (got && got.each) || [];
        want.forEach((s, i) => {
            if (inGroup(s)) s.tags = (each[i] && each[i].tags) || [];
            s.color = (each[i] && each[i].color) || '';
        });
    } catch { /* タグを読めなくても、予定そのものは表示する */ }
}

/// **その予定の確定の度合いを、ラベルの見た目で示す**（依頼 561）。
///
/// チームの予定表は「いつなら空いているか」を読むためのものである。**仮の予定が
/// 確定の予定と同じ見た目で並ぶと、空き時間を読み取れない**（取り決めの `show_as`）。
/// 見た目の種類を増やしすぎないよう、足すのは一つだけにする。**仮（`tentative`）は
/// 点線の枠**で表示する。休み（`oof`）や在宅（`workingElsewhere`）はタイトルに書かれて
/// いるので、色や形は変えない。**空き（`free`）はそもそも表示しない**
/// （依頼 471・core が除外する）。
///
/// 中身の見えない予定（`shut`）は縞模様で表示する（依頼 471）。これは確定の度合いとは
/// 別の意味で、「中身を公開されていない」ことを示し、「決まっていない」ことではない。
const evMark = (s) => (s.shut ? ' shut' : '') + (s.show === 'tentative' ? ' soft' : '');

/// **表示した予定のラベルから、元の予定を取得できるようにする**（依頼 574）。
///
/// パス（`data-at`）だけでは足りない。**参照のみの予定にはパスが無い**ため、
/// パスだけでは、押下されたときに表示する予定を特定できない。表示するたびに番号を振り直す
/// （古い番号が残っても、次に表示した時点で消える）。
let calMarks = [];
const evId = (s) => ' data-ev="' + (calMarks.push(s) - 1) + '"';
const evOf = (el) => (el && el.dataset.ev ? calMarks[Number(el.dataset.ev)] : null);

/// そのタグの色（依頼 539）。
///
/// **利用者が色を決めていなければ、自動の色を順に割り当てる。** 設定を開かなくても
/// 色分けされた表を参照できるようにし、使う前に色を決めさせないため。決めた色は
/// `calColors` に保存し、この端末だけが保持する（`みんなの表` の人ごとの色と同じ仕組み）。
const tagKey = (t) => 'tag:' + t;
let tagOrder = [];
function tagColor(t) {
    const key = tagKey(t);
    if (calColors[key]) return calColors[key];
    if (!tagOrder.includes(t)) tagOrder.push(t);
    return LANE_COLORS[tagOrder.indexOf(t) % LANE_COLORS.length];
}

/// **段（人ごとの行）の並び順**（依頼 562・本人「上下を並べ替えられるようにしたい」）。
///
/// キーを並べた一覧である。一覧にある段が**この順で先に**並び、一覧に無い段は
/// 従来の決まり（自分 → 人のタグ → この端末 → ほかの予定表 → チーム、同じ
/// 種類なら名前順）で後ろに続く。**知らない人が増えても、利用者が決めた並びは
/// 崩れない**ようにするため（CSV は毎日書き換わるので、名前で固定すると、いなくなった人の位置が空く）。
let calOrder = [];

/// **段に利用者が付けた表示名**（依頼 563・本人「僕の予定は『予定表』という名称で
/// 出力されていそう」）。
///
/// Outlook は**自分の予定表**の表示名を「予定表」と返す。本来は書き出す側（crmaine）で
/// 直すものだが、**amber の側でも表示名を付けられるようにしておく**。同姓の人が二人いる
/// 場合にも使えるうえ、書き出す側が何を返すかは amber の側では決められないため。
///
/// **キーはメールアドレスである。** 名前が変わっても、予定との対応が変わらないようにするため
/// （`docs/team-csv.ja.md` の取り決めで、名前は変わりうるとしている）。
let calNames = {};
const laneName = (key, was) => calNames[key] || was;

/// **どれが自分か**（依頼 562・本人「日・週・月は僕じゃない人の予定に
/// なってそうだ」）。
///
/// チームの予定表は**人ごとの表**なので、日・週・月の表示に全員分を重ねると、
/// 自分の予定が他人の予定に埋もれる。そのため、日・週・月には自分の予定だけを表示すると
/// 本人が決めた。**「並べて表示」は対象外**である（全員を参照するための画面のため）。
/// 空の場合は、従来どおり全員を表示する。
let calMe = '';

/// この端末で表示したことのあるタグ（依頼 544）。**タグを選択肢として出すために保持する。**
/// 毎回名前を入力させないため。予定から読み取ったタグと、利用者が追加したタグの両方を持つ。
let tagsKnown = [];
const tagsSeen = () => {
    const out = tagsKnown.slice();
    for (const s of calSlots) for (const t of s.tags || []) if (!out.includes(t)) out.push(t);
    return out;
};
function rememberTag(t) {
    if (!tagsKnown.includes(t)) tagsKnown.push(t);
    window.amber.remember({ tagsKnown });
}

/// タグの色を、予定の一行に付ける（依頼 539）。
///
/// **タグが一人分ならその人の色にし、二人以上なら左端の色の帯を人数分に分ける。**
/// 二人の用事をどちらか片方の色にすると、誤った情報を表示することになるため。
/// タグが無ければ色を付けず、従来の取得元ごとの色のままにする。
function tagPaint(s) {
    const tags = (s.tags || []).filter(Boolean);
    if (!tags.length) return '';
    const colors = tags.map(tagColor);
    if (colors.length === 1) return ' style="--c:' + escapeAttr(colors[0]) + '"';
    const step = 100 / colors.length;
    const bands = colors
        .map((c, i) => escapeAttr(c) + ' ' + (i * step) + '% ' + ((i + 1) * step) + '%')
        .join(',');
    return ' style="--c:' + escapeAttr(colors[0])
        + ';--bands:linear-gradient(' + bands + ')"';
}

/// その予定は、グループカレンダーのものか（依頼 529）。
///
/// **予定表の名前で判定する。** EventKit が返すのは端末側のカレンダーの名前で、
/// Google のカレンダー id ではないため。利用者が Google の画面で名前を変えた場合は、
/// amber が保存している名前を更新するまで判定できない（`calGet` で名前を取得し直せる）。
/// **判定する処理は、この一か所だけ**にする。
function inGroup(s) {
    return !!groupCal && s.kind === 'here' && s.from === groupCal.name;
}

/// 表示する予定を返す。非表示にした人の予定を除き、**自分だけ／グループの絞り込み**を適用する。
///
/// ノートに書いた予定は「自分だけ」の予定として扱う。共有フォルダのノートでも、
/// カレンダーとしてはこの端末の予定なので、グループ側には表示しない。
function calShown() {
    return calSlots.filter((s) => {
        if (s.kind !== 'note' && calHide.includes(whoOf(s).key)) return false;
        // **日・週・月の表示に、他人の予定を混ぜない**（依頼 562・566）。
        //
        // チームの予定表は**人ごとの表**なので、全員分を重ねると自分の予定が
        // 埋もれるうえ、**自分ではない人の予定が自分の欄に表示される**ため。
        //
        // **自分を決めてあれば、その人の予定だけを表示する。決めていなければ一件も
        // 表示しない**（「並べて表示」で参照する）。「全員分」を初期設定にすると、
        // 自分を決めるまで、他人の予定を自分の予定として読むことになるため。
        // この処理は日・週・月の表示だけが通り、「並べて表示」は通らない（「並べて表示」は
        // `calSlots` を直接読む）。そのため、全員を参照する画面は全員分のまま表示される。
        if (s.kind === 'team' && whoOf(s).key !== calMe) return false;
        if (!groupCal || calSide === 'both') return true;
        return calSide === 'group' ? inGroup(s) : !inGroup(s);
    });
}
/// 表示する日だけを返す（土日を隠す設定なら平日だけ）。
function calDaysOf(days) {
    return calWeekend ? days : days.filter((d) => (new Date(d + 'T00:00:00').getDay() + 6) % 7 < 5);
}
/// その月の予定（core の `month` が返した値のまま）。
let calSlots = [];
/// **カレンダーは、ノートと並ぶ画面の一つとして表示する**（依頼 478）。
///
/// ダイアログとして上に重ねると**左右の幅が狭くなる**ため。ノートと同じ場所に
/// 表示すれば、全画面（F12）もそのまま使える。予定は短時間だけ開くものではなく、
/// しばらく参照し続けるものなので、ノートと同じ広さで表示する。
let calOn = false;

/// カレンダーを開く。
///
/// **ノートを表示する領域は変更しない。** 画面（表示／コード）はノートのための設定で、
/// カレンダーはノートではないため。カレンダーは上に重ねて表示し、ノートを開くときに閉じる。
async function cmdCalendar() {
    if (!state.root) { say('保存場所がありません'); return; }
    // 招待された側のために、グループカレンダーを一度だけ探す（依頼 538）。
    findGroupCal().catch(() => { /* 見つからなくても、カレンダーを開く処理は止めない */ });
    calOn = true;
    // **開いたときは、常に月の表示にする**（依頼 744・本人が iPhone 版の依頼 697 に
    // そろえると決めた）。カレンダーを開く理由はたいてい「今月の予定の確認」で、前回の
    // 続きではないため。開いているあいだの日・週・月の切り替えは、そのまま使える。
    calView = 'month';
    if (!calMonth) {
        const now = new Date();
        calMonth = { y: now.getFullYear(), m: now.getMonth() + 1 };
        calDay = ymd(now.getFullYear(), now.getMonth(), now.getDate());
    }
    applyView();
    // **左の列の選択も、いま表示している画面に合わせる**（依頼 477）。
    drawRail();
    await hereAsk();
    // **開いたときに、チームの予定表のファイルを読む**（依頼 476）。開いたあとは
    // 日を切り替えても読み直さない。読み直すのは「更新」を押下したときと、毎時十分である。
    if (teamFile && !teamPlans) { await teamLoad(); teamClock(); }
    await drawCal();
}

/// 表示している範囲が含む月の一覧を返す。
///
/// **週は月をまたぐ。** 九月三十日から十月四日までの週で九月の予定だけを
/// 読むと、十月の四日間が空白で表示される。予定が無いのか、読んでいない
/// のかを、画面から区別できなくなるため。
function calMonths() {
    if (calView === 'month') return [{ y: calMonth.y, m: calMonth.m }];
    const want = new Map();
    const add = (day) => {
        const y = Number(day.slice(0, 4));
        const m = Number(day.slice(5, 7));
        want.set(y * 100 + m, { y, m });
    };
    if (calView === 'day') add(calDay);
    else for (const d of weekOf(calDay)) add(d);
    return [...want.values()];
}

/// カレンダーを閉じて、ノートに戻る。**カレンダーを閉じる処理は、この関数だけである。**
function calShut() {
    calOn = false;
    applyView();
    drawRail();
    // **タブのバーを再表示する**（依頼 554）。`applyView` はカレンダーを表示している
    // あいだタブのバーを隠すため、ここで戻さないと、タブが二つあってもカレンダーから
    // 戻ったときにタブのバーが消えたままになる（「閉じる」でも同じ）。
    // 表示するかどうかを決めるのは `drawStrip` だけなので、`drawStrip` を呼ぶ。
    drawStrip();
}

async function drawCal() {
    const box = el('cal');
    calMarks = [];
    calSlots = [];
    awaySlots = [];
    let bad = '';
    // **チームの CSV を読んでいるあいだは、ローカルの予定を集めない**（依頼 734・
    // 本人が「消す（記録どおり）」を選んだ）。CSV に載っている予定がすべてで、
    // CSV に私用の予定は入っていないため。ノートの予定も、Mac の予定表も、
    // ほかの予定表も表示しない。月・週・日の表示も「並べて表示」も、ここで同じ結果になる。
    const csvOnly = !!teamFile;
    for (const { y, m } of calMonths()) {
        if (csvOnly) { calSlots = calSlots.concat(teamFor(y, m)); continue; }
        // 保存ディレクトリごとに core へ問い合わせて足す（依頼 511）。どの保存ディレクトリに
        // 置いたノートも、同じ表に表示するため。
        for (const p of state.places) {
            if (state.placeTrouble[p.dir]) continue;
            try {
                const got = await window.amber.call('month', { path: p.dir, year: y, month: m });
                calSlots = calSlots.concat(got.days || []);
            } catch (e) {
                bad = why(e);
            }
        }
        // この Mac の予定表と、ほかの予定表と、チームの予定表を足す。どれかを
        // 読めなくても、自分の予定は表示する。
        calSlots = calSlots.concat(await hereFor(y, m));
        const far = await awayFor(y, m);
        awaySlots = awaySlots.concat(far);
        calSlots = calSlots.concat(far, teamFor(y, m));
    }
    if (bad) say('カレンダーを読めません: ' + bad);
    // 誰の用事かのタグを、まとめて読む（依頼 539）。
    await readCalTags(calSlots);
    // **表示色も、ここで決めておく**（依頼 711）。表示するときに決めると、
    // 予定の数だけ core へ問い合わせることになるため。タグを読んだあとに置くのは、予定に
    // 書いてある色（`s.color`）を確認してから決めるため。
    await paintAll(calSlots);
    calSlots = calSlots.sort((a, b) =>
        a.day.localeCompare(b.day)
        || (a.at ? 0 : 1) - (b.at ? 0 : 1)
        || String(a.at).localeCompare(String(b.at))
        || a.title.localeCompare(b.title));
    // **いま表示している形式のボタンだけを強調する**（依頼 528・案ア）。並べて表示している
    // 場合は「並べて」を強調する。「並べて」を日・週・月と同じ並びに入れたので、強調するのは一つで済む。
    // 表示する予定の絞り込み（依頼 529）のボタンは、グループカレンダーが無ければ表示しない。
    const side = box.querySelector('.seg.side');
    if (side) {
        side.hidden = !groupCal;
        for (const b of side.querySelectorAll('button')) {
            b.classList.toggle('on', b.dataset.side === calSide);
        }
    }
    const showing = calGroup && calView !== 'month' ? 'crowd' : calView;
    // **対象を `.seg:not(.side)` に限定する。** `.seg button` にすると、直前に付けた
    // 絞り込みのボタンの強調を、このループがすべて外してしまうため
    // （絞り込みのボタンには `data-view` が無いので、必ず強調を外す側になる）。
    for (const b of box.querySelectorAll('.seg:not(.side) button')) {
        b.classList.toggle('on', b.dataset.view === showing);
    }
    // グループカレンダーのボタン。まだ無ければ「グループを作る」、あれば「招待」を表示する。
    // **見出しを表示する処理の中で設定する。** 「みんなの表」を表示する関数の中で設定すると、
    // 押下するまで文字が入らず、**空のボタンが表示される**ため。
    const gb = box.querySelector('.groupbtn');
    if (gb) {
        // **作成したら、カレンダーの上部のボタンの行からボタンを外す。** 作成は一度だけで、そのあとも
        // 表示し続けるとボタンの行がボタン一つ分狭くなり、折り返してしまうため。
        // 「招待」は**グループを表示しているときだけ**表示する。招待が必要になるのは、
        // グループを表示しているときのため。
        // **招待できるのは作成した人だけである。** 招待された側は Google 側の id を持たないので、
        // 共有設定の画面を開けないため（作成した人の端末から招待してもらう）。
        // **会社向けのビルドでは、作成も招待も表示しない**（依頼 602）。外部のサービスで予定を共有する機能のため。
        gb.hidden = OFFICE || (!!groupCal && (calSide !== 'group' || !groupCal.id));
        // **アイコンを添える。** 「＋ 予定を登録する」と同じく、アイコンで機能を示し、
        // 文字で確認できるようにする（依頼 288）。アイコンは左の列の共有と同じ二人の形にする。
        // 同じ機能には同じ形を使うため。
        gb.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true">'
            + '<g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"'
            + ' stroke-linejoin="round">' + RAIL_MARKS.share + '</g></svg>'
            + '<span>' + (groupCal ? '招待' : 'グループを作る') + '</span>';
        gb.title = groupCal
            ? '「' + groupCal.name + '」に人を招待します'
            : '一緒に使う人と予定を共有するためのカレンダーを作ります';
    }

    const grouped = calGroup && calView !== 'month';
    // 「人を選ぶ」は、並べて表示しているときだけ表示する。
    const pick = box.querySelector('.whobtn');
    pick.hidden = !grouped;
    if (grouped) {
        const all = crowdLanes(calView === 'day' ? [calDay] : weekOf(calDay), true).length;
        const on = Math.max(0, all - calHide.length);
        pick.textContent = calHide.length ? '人を選ぶ（' + on + '/' + all + '）' : '人を選ぶ';
    }

    box.querySelector('.mo').textContent = calTitle();
    // **件数はカレンダーの上部に表示しない**（依頼 528・案ア）。件数は表を見れば分かるため。
    // 予定が無いときだけ、表の中央にそう表示する。予定が無いのか、読めていないのかを
    // 利用者が区別できないことを防ぐため。
    const plans = calShown().filter((s) => s.kind !== 'note').length;
    const none = box.querySelector('.calnone');
    if (none) {
        none.hidden = plans > 0 || grouped;
        // **予定が表示されない理由を表示する**（依頼 574）。チームの予定表を読めていても、
        // 「自分」を決めていないと、日・週・月には一件も表示されない。理由を表示しないと、
        // 「読めていない」場合と区別できないため。
        none.textContent = !calMe && teamPeople.length
            ? '自分を設定すると、ここに自分の予定が表示されます（「並べて」で名前を右クリック →「自分はこの人」を選択）'
            : '予定はありません';
    }
    // **チームの予定表が、いつ時点のものかを表示する。** チームの予定は、定期的に
    // 置き換わるファイルを読んでいるだけなので、表示しないと古い予定を今の予定として読むため。
    //
    // **この表示が、読み込んだあとの操作の入口になる。** 合言葉は、まだ読み込んでいない人に
    // 機能を見せないためのものなので、**読み込み済みの人には毎回入力させない**。
    // 読み直す・別のファイルにする・読むのをやめる操作は、この表示から行う。
    const at = box.querySelector('.teamat');
    at.hidden = !teamFile;
    at.textContent = teamBad ? 'チームは読めません'
        : teamAt ? 'チームは ' + teamAt + ' 時点' : 'チームの予定表';
    at.classList.toggle('bad', !!teamBad);
    at.title = teamBad
        ? teamBad + '（' + shortPath(teamFile) + '）'
        : shortPath(teamFile) + '（押下すると、別のファイルへの変更か、読み込みの停止を選択できます）';
    box.querySelector('.teamnow').hidden = !teamFile;

    box.querySelector('.month').hidden = calView !== 'month';
    box.querySelector('.hours').hidden = calView === 'month' || grouped;
    box.querySelector('.crowd').hidden = !grouped;
    if (grouped) { drawCrowd(); return; }
    if (calView !== 'month') { drawHours(); return; }

    // **週は月曜はじまりにする。** 一覧の並びも週の表示も、月曜から並べる。
    const first = new Date(calMonth.y, calMonth.m - 1, 1);
    const lead = (first.getDay() + 6) % 7;
    const days = new Date(calMonth.y, calMonth.m, 0).getDate();
    const today = ymd(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    const cells = [];
    for (let i = 0; i < lead; i += 1) cells.push(null);
    for (let d = 1; d <= days; d += 1) cells.push(ymd(calMonth.y, calMonth.m - 1, d));
    while (cells.length % 7) cells.push(null);
    // 土日を隠す設定なら、七日のうち五日（月〜金）だけを並べる。
    const wide = calWeekend ? 7 : 5;
    const shownCells = calWeekend ? cells : cells.filter((_, i) => i % 7 < 5);
    box.querySelector('.dow').style.gridTemplateColumns = 'repeat(' + wide + ',1fr)';
    box.querySelector('.days').style.gridTemplateColumns = 'repeat(' + wide + ',1fr)';
    for (const i of box.querySelectorAll('.dow .sat, .dow .sun')) i.hidden = !calWeekend;
    const visible = calShown();

    box.querySelector('.days').innerHTML = shownCells.map((day) => {
        if (!day) return '<div class="d dim"></div>';
        const mine = visible.filter((s) => s.day === day);
        const plans = mine.filter((s) => s.kind !== 'note');
        const shown = new Set(plans.map((s) => s.path));
        // **予定を先に、ノートを後に並べる。** 件数が多くて表示しきれないときに、予定を残すため。
        // 予定として表示しているノートは、重ねて表示しない。
        const sorted = plans.concat(
            mine.filter((s) => s.kind === 'note' && !shown.has(s.path)));
        const chips = sorted.slice(0, 3).map((s) =>
            // **背景を塗った予定が、グループに公開されている予定である**（依頼 529）。
            // 文字の色はタグ（誰の用事か）にだけ使うので、公開されているかどうかは
            // 背景の塗りで示す。10px のマークでは、月の表の一行には小さすぎるため。
            '<span class="ev ' + s.kind + (inGroup(s) ? ' sh' : ' lo')
            + evMark(s) + '"' + evId(s) + tagPaint(s) + evPaint(s)
            + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '') + '>'
            + (s.at ? escapeHtml(s.at) + ' ' : '') + escapeHtml(s.title) + '</span>').join('');
        const rest = sorted.length > 3 ? '<span class="more">ほか ' + (sorted.length - 3) + '</span>' : '';
        const marks = (day === today ? ' today' : '') + (day === calDay ? ' on' : '');
        return '<div class="d' + marks + '" data-day="' + day + '">'
            + '<div class="n">' + Number(day.slice(8)) + '</div>' + chips + rest + '</div>';
    }).join('');

}


/// カレンダーの上部に表示する見出し。表示形式（月・週・日）によって変わる。
function calTitle() {
    if (calView === 'month') return calMonth.y + '年 ' + calMonth.m + '月';
    if (calView === 'day') return dayName(calDay) + '（' + weekName(calDay) + '）';
    const days = weekOf(calDay);
    return dayName(days[0]) + ' 〜 ' + dayName(days[6]);
}

const weekName = (d) => ['月', '火', '水', '木', '金', '土', '日'][
    (new Date(d + 'T00:00:00').getDay() + 6) % 7];

/// その日を含む週の七日を返す（月曜はじまり）。
function weekOf(day) {
    const d = new Date(day + 'T00:00:00');
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    const out = [];
    for (let i = 0; i < 7; i += 1) {
        out.push(ymd(d.getFullYear(), d.getMonth(), d.getDate()));
        d.setDate(d.getDate() + 1);
    }
    return out;
}

/// 時刻を分に変換する。読めなければ null を返す。
const mins = (t) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/// 週と日の表。**時刻を縦に並べる。**
///
/// 高さの基準は一時間 = `HOUR_PX` である。終わりの時刻が無い予定（amber 自身の
/// 予定は開始時刻しか持たない）は、三十分の高さにする。高さが小さすぎて
/// 読めなくなるより、少し大きいほうがよいため。
const HOUR_PX = 56;   // index.html の 3.5rem と合わせる
/// **表示する時間帯**（依頼 562・本人が「設定で決める・初期設定は 8〜19」を選んだ）。
///
/// 会社の予定は朝から夕方に集中していて、深夜の時間帯は使わない。
/// 24 時間分を表示すると、**一時間あたりの高さが半分以下**になり、三十分の会議の件名を
/// 読めなくなるため。8〜19 なら同じ画面の高さで一時間あたりが約二倍になる。
/// **家庭での使い方もあるので、設定で変更できる。**
let calFrom = 8;
let calTill = 19;
/// その時間帯に含まれる時間の一覧（目盛りと列の高さの基準）。
const calHours = () => Array.from({ length: Math.max(1, calTill - calFrom) }, (_, i) => calFrom + i);
/// 上端からの位置（分 → px）。**時間帯の開始時刻を 0 とする。**
const calTop = (m) => ((m - calFrom * 60) / 60) * HOUR_PX;

function drawHours() {
    const box = el('cal');
    const days = calView === 'day' ? [calDay] : calDaysOf(weekOf(calDay));
    const today = ymd(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
    const calSlotsShown = calShown();

    // 終日の予定の行（曜日の見出しも兼ねる）。
    const ad = box.querySelector('.allday');
    ad.style.gridTemplateColumns = '3rem repeat(' + days.length + ', 1fr)';
    ad.innerHTML = '<div></div>' + days.map((d) => {
        const w = (new Date(d + 'T00:00:00').getDay() + 6) % 7;
        const mark = (w === 5 ? ' sat' : w === 6 ? ' sun' : '') + (d === today ? ' today' : '');
        // **終日の行には「予定」だけを表示する。** その日に書いたノートは、この行ではなく
        // 下のその日の欄に表示する。この行に混ぜると、時刻つきの予定が上と下に
        // 二度並ぶため。
        const whole = calSlotsShown.filter((s) => s.day === d && !s.at && s.kind !== 'note');
        // **列に日付（`data-day`）を持たせる**（依頼 754）。ダブルクリックで終日の予定を
        // 登録する関数（`calSpotAt`）と、繰り返しの予定のどの回かを調べる関数（`dayOfEl`）が、
        // この日付を参照するため。日付が無いと、どちらも何もしない。
        return '<div data-day="' + d + '"><div class="hd' + mark + '">' + weekName(d) + ' '
            + Number(d.slice(8)) + '</div>'
            + whole.map((s) => '<div class="ad ' + s.kind + evMark(s) + '"' + evId(s)
                + evPaint(s)
                + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
                + '>' + escapeHtml(s.title) + '</div>').join('') + '</div>';
    }).join('');

    // 時刻の目盛りと、日ごとの列。
    const cols = box.querySelector('.cols');
    cols.style.gridTemplateColumns = '3rem repeat(' + days.length + ', 1fr)';
    const hours = calHours();
    cols.innerHTML = '<div class="clock">'
        + hours.map((h) => '<div>' + h + '</div>').join('') + '</div>'
        + days.map((d) => {
            const timed = calSlotsShown.filter((s) => s.day === d && s.at);
            // **時間が重なる予定は、横に分けて並べる**（依頼 574・本人「2行、3行あるものは
            // 文字が重なって見えない」）。
            //
            // 同じ時間の予定を同じ位置に重ねて表示すると、**下の予定を読めない**ため。
            // 時間が重なる予定を一つのグループにまとめ、その中で空いている列へ順に置き、
            // グループの中でいちばん多い列数で幅を割る。
            // **幅はグループごとに割る**（一日分の最大の列数では割らない）。一日分で割ると、
            // 朝に三つ重なった日は、夕方の一件まで三分の一の幅になるため。
            const put = timed.map((s) => {
                const from = mins(s.at);
                const till = mins(s.to);
                const to = till !== null && till > from ? till : (from === null ? null : from + 30);
                return { s, from, to };
            }).filter((x) => x.from !== null).sort((a, b) => a.from - b.from || a.to - b.to);
            let group = [];
            let edge = -1;
            const lay = (rows) => {
                const cols = [];
                for (const r of rows) {
                    let c = cols.findIndex((end) => end <= r.from);
                    if (c < 0) { c = cols.length; cols.push(0); }
                    cols[c] = r.to;
                    r.col = c;
                }
                for (const r of rows) { r.wide = cols.length; }
            };
            for (const r of put) {
                if (group.length && r.from >= edge) { lay(group); group = []; }
                group.push(r);
                edge = Math.max(edge, r.to);
            }
            if (group.length) lay(group);
            const blocks = put.map(({ s, from, col, wide }) => {
                const till = mins(s.to);
                const high = Math.max(18, ((till !== null && till > from ? till - from : 30)
                    / 60) * HOUR_PX);
                // **時間帯の外の予定は、上下の端に寄せて表示する。** 表示しないと
                // 「その日は空いている」と読めてしまうため。位置は正確ではないが、
                // 予定があることは正しく示せる。
                const top = Math.min(Math.max(calTop(from), 0), (hours.length * HOUR_PX) - high);
                const out = from < calFrom * 60 || from >= calTill * 60 ? ' out' : '';
                // 横の位置と幅（重なっている予定の数だけ細くなる）。
                const w = 100 / wide;
                const side = 'left:calc(' + (col * w) + '% + 2px);width:calc(' + w + '% - 4px);';
                // **狭いラベルは、時刻を省いて件名だけを表示する**（依頼 562・本人）。
                // 時刻はラベルの位置で分かるため。時刻と件名を 2 行に分けて表示するので、
                // 高さが足りるラベルだけ時刻を表示する。
                const tall = high >= 34;
                return '<div class="blk ' + s.kind + evMark(s) + out + (tall ? ' two' : '') + '"' + evId(s)
                    + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
                    + ' title="' + escapeAttr(s.at + ' ' + s.title) + '"'
                    + ' style="' + side + 'top:' + top + 'px;height:' + high + 'px">'
                    + (tall ? '<i>' + escapeHtml(s.at) + '</i>' : '')
                    + '<b>' + escapeHtml(s.title) + '</b></div>';
            }).join('');
            return '<div class="lane" data-day="' + d + '">'
                + hours.map(() => '<div class="hr"></div>').join('') + blocks + '</div>';
        }).join('');

    // **朝が見えているところから始める。** 開いたときに深夜の時間帯が表示されていると、
    // 利用者が毎回スクロールすることになるため。いちばん早い予定か、時間帯の開始時刻を表示する。
    const early = calSlotsShown
        .filter((s) => days.includes(s.day) && s.at)
        .map((s) => mins(s.at)).filter((n) => n !== null);
    const from = early.length ? Math.min(...early) : calFrom * 60;
    cols.scrollTop = Math.max(0, calTop(from) - HOUR_PX * 0.5);
}

// みんなの予定を、人ごとに並べる（依頼 471）

/// その予定が**誰のものか**を返す。段をまとめるキーと、段に表示する名前。
///
/// **キーは名前ではない。** 表示名は同姓・改姓・全角半角で変わりうるので、
/// チームの予定表はメールアドレスでまとめる（`docs/team-csv.ja.md` の取り決め）。
function whoOf(s) {
    if (s.kind === 'team') {
        const key = 'team:' + (s.mail || s.who);
        return { key, name: laneName(key, s.who || '（名前なし）') };
    }
    if (s.kind === 'away') return { key: 'away:' + (s.from || ''), name: s.from || '外部の予定表' };
    if (s.kind === 'here') return { key: 'here:' + (s.from || ''), name: s.from || 'この端末' };
    return { key: 'me', name: '自分のノート' };
}

/// 段の並びを返す。
///
/// **予定の無い人にも段を表示する。** 出張の週に段ごと消えると、書き出しに失敗
/// しているのか、本当に予定が無いのかを、画面から区別できないため。
/// 利用者がいちばん知りたいのは「空いているかどうか」である。
function crowdLanes(days, whole) {
    const lanes = new Map();
    const put = (key, name, kind) => {
        if (!lanes.has(key)) lanes.set(key, { key, name, kind, slots: [] });
        return lanes.get(key);
    };
    // 自分の段を先に、次にこの端末とほかの予定表、そのあとにチームを並べる。
    // 表示している利用者自身の段をいちばん上に置くため。
    put('me', '自分のノート', 'note');
    // **自分だけ／グループ／両方 の絞り込みを、ここでも適用する**（依頼 549）。
    // この関数は `calSlots` を直接読むので、ここで絞り込まないと、並べて表示では
    // 絞り込みのボタンを押下しても一覧が変わらないため（「グループ」が強調されているのに、会社の
    // 予定がそのまま並ぶ）。
    //
    // **非表示にした段（`calHide`）は、ここでは除かない。** ここで除くと、
    // その段が「人を選ぶ」の一覧からも消えて、**再表示する方法が無くなる**ため
    // （非表示の段を除くのは、この関数の最後の一行である）。
    const mine = calSlots.filter((s) => {
        if (!groupCal || calSide === 'both') return true;
        return calSide === 'group' ? inGroup(s) : !inGroup(s);
    });
    for (const s of mine) {
        if (!days.includes(s.day)) continue;
        if (s.kind === 'note') continue;
        // **名前が付いた予定は、予定表の段から抜けて、その人の段へ**移す（依頼 548・
        // 本人が決めた）。カレンダーを接続した直後はどの予定にも名前が付いて
        // いないので、**しばらくは従来どおり予定表ごとの段**だけが表示される。
        // 使い始める前に段を増やして表示しても、利用者には意味が分からないため。
        // **名前が二人以上なら、両方の段に表示する**（本人が決めた）。たとえば家族旅行は
        // 太郎の用事でもあり次郎の用事でもあるので、その日その人が何を
        // しているかを段で読み取れるようにするため。
        const tags = (s.tags || []).filter(Boolean);
        if (tags.length) {
            for (const t of tags) put('tag:' + t, t, 'tag').slots.push(s);
            continue;
        }
        const who = whoOf(s);
        put(who.key, who.name, s.kind).slots.push(s);
    }
    for (const w of teamPeople) {
        const key = 'team:' + (w.mail || w.name);
        put(key, laneName(key, w.name), 'team');
    }
    // 人の段は、予定表の段より上に並べる。グループを表示しているときに知りたいのは
    // 「誰の用事か」で、どの予定表の予定かではないため。
    // **保存した並び順を優先する。** 並び順に無い段は、従来の決まりで後ろに続く。
    const fixed = (l) => { const i = calOrder.indexOf(l.key); return i < 0 ? 9999 : i; };
    const rank = (l) => (l.key === 'me' ? 0 : l.kind === 'tag' ? 1
        : l.kind === 'here' ? 2 : l.kind === 'away' ? 3 : 4);
    // **自分のノートの段は、予定が無ければ表示しない**（依頼 549・本人が決めた）。
    // ノートに日付を書かない人には、空の段が常に一つ並ぶだけになるため。
    // **チームの段は空でも残す**（依頼 471）。チームの段が消えると、
    // 「書き出しに失敗している」と「本当に予定が無い」を区別できなくなるため。
    // 二つは逆の決まりなので、削除する段は `me` だけと名前で指定する。
    if (!lanes.get('me').slots.length) lanes.delete('me');
    const out = [...lanes.values()].sort((a, b) => fixed(a) - fixed(b)
        || rank(a) - rank(b)
        || a.name.localeCompare(b.name, 'ja'));
    // **選んだ人だけを並べる。** `whole` が真なら、人を選ぶための一覧なので全員を返す。
    return whole ? out : out.filter((l) => !calHide.includes(l.key));
}

/// 日の表示での一時間分の横幅。文字を読める幅を確保し、画面に収まらなければ
/// 横にスクロールさせる。一日を画面幅に収めると、三十分の会議が線のように細くなるため。
const CROWD_HOUR = 168;

/// **横軸に時間（または日付）、縦軸に人を並べて表示する。**
function drawCrowd() {
    const box = el('cal');
    const days = calView === 'day' ? [calDay] : calDaysOf(weekOf(calDay));
    const lanes = crowdLanes(days);
    // **日の表示は横にスクロールさせ、週の表示はスクロールさせない。** 一日を画面幅に
    // 収めると三十分の会議が線のように細くなるので幅を固定するが、週の七日は画面に
    // 収まるほうがよいため。七日のうち五日しか見えない表は、週の表として使えない。
    const wide = calView === 'day' ? ' style="width:' + calHours().length * CROWD_HOUR + 'px"' : '';
    const cell = calView === 'day' ? ' style="width:' + CROWD_HOUR + 'px"' : '';
    const today = ymd(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());

    // 上部の目盛り。日の表示なら時刻、週の表示なら日付を表示する。
    const ticks = calView === 'day'
        ? calHours().map((h) =>
            '<div class="tk"' + cell + '>' + h + '</div>').join('')
        : days.map((d) => {
            const w = (new Date(d + 'T00:00:00').getDay() + 6) % 7;
            const mark = (w === 5 ? ' sat' : w === 6 ? ' sun' : '') + (d === today ? ' today' : '');
            return '<div class="tk' + mark + '">'
                + weekName(d) + ' ' + Number(d.slice(8)) + '</div>';
        }).join('');

    const rows = lanes.map((lane, n) => {
        const got = calView === 'day' ? crowdDay(lane, days[0]) : { html: crowdWeek(lane, days), deep: 1 };
        const track = got.html;
        const tall = got.deep > 1 ? ';min-height:' + (got.deep * CROWD_ROW + 6) + 'px' : '';
        // 人の段は、その人の色で表示する（依頼 548）。予定の一行に付ける色と
        // 同じキー（`tag:<名前>`）を使うので、段の色を変えると予定の色も変わる。
        const tint = lane.kind === 'tag' ? tagColor(lane.name) : laneColor(lane.key, n);
        return '<div class="ln" style="--lane:' + tint + tall + '"><div class="who ' + lane.kind + '"'
            + ' data-key="' + escapeAttr(lane.key) + '" title="押下すると非表示にします。右クリックで色を変えます">'
            + '<span>' + escapeHtml(lane.name) + '</span></div>'
            + '<div class="track"' + wide + '>' + track + '</div></div>';
    }).join('');

    const crowd = box.querySelector('.crowd');
    crowd.classList.toggle('wk', calView !== 'day');
    crowd.innerHTML = '<div class="scroll">'
        + '<div class="axis"><div class="who"></div>'
        + '<div class="ticks"' + wide + '>' + ticks + '</div></div>'
        + '<div class="rows">' + rows + '</div></div>';

    // **朝が見えているところから始める**（縦の表と同じ）。
    if (calView === 'day') {
        const early = calSlots.filter((s) => s.day === days[0] && s.at)
            .map((s) => mins(s.at)).filter((n) => n !== null);
        const from = early.length ? Math.min(...early) : calFrom * 60;
        crowd.querySelector('.scroll').scrollLeft =
            Math.max(0, ((from - calFrom * 60) / 60 - 0.5) * CROWD_HOUR);
    }
}

/// 一人分・一日分の行を作る（横軸が時間）。
function crowdDay(lane, day) {
    const mine = lane.slots.filter((s) => s.day === day);
    // **終日の予定は、一日分の幅のバーにする。** 時間帯の幅いっぱいに表示して「終日」と
    // 書く。`00:00〜23:59` に読み替えると、時刻つきの予定に混ざって
    // 並び、画面に `00:00` という誤った時刻が表示されるため。
    const whole = mine.filter((s) => !s.at).map((s) =>
        '<div class="span ' + s.kind + evMark(s) + '"' + evId(s)
        + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
        + ' title="' + escapeAttr('終日 ' + s.title) + '">'
        // **文字は、画面に見えている範囲に固定する。** バーは一日分の幅が
        // あるので、文字を左端に置くと、横にスクロールしたときに文字が画面の外へ出る。
        // その場合、バーだけが残って、何の予定かを読めなくなるため。
        + '<b><i>終日</i> ' + escapeHtml(s.title) + '</b></div>').join('');
    // **重なるものは、縦に積む**（依頼 574・本人「重ならないようにして欲しい」）。
    //
    // この表は横軸が時間なので、縦の表とは逆に**下へずらす**。重なりはグループごとに
    // 数える。朝に三つ重なった日に、夕方の一件まで三分の一の高さにしないため。
    const put = mine.filter((s) => s.at).map((s) => {
        const from = mins(s.at);
        const till = mins(s.to);
        const to = till !== null && till > from ? till : (from === null ? null : from + 30);
        return { s, from, to };
    }).filter((x) => x.from !== null).sort((a, b) => a.from - b.from || a.to - b.to);
    let group = [];
    let edge = -1;
    let deep = 1;
    const lay = (rows) => {
        const cols = [];
        for (const r of rows) {
            let c = cols.findIndex((end) => end <= r.from);
            if (c < 0) { c = cols.length; cols.push(0); }
            cols[c] = r.to;
            r.row = c;
        }
        deep = Math.max(deep, cols.length);
    };
    for (const r of put) {
        if (group.length && r.from >= edge) { lay(group); group = []; }
        group.push(r);
        edge = Math.max(edge, r.to);
    }
    if (group.length) lay(group);
    const high = deep > 1 ? CROWD_ROW : 0;
    const bars = put.map(({ s, from, row }) => {
        const till = mins(s.to);
        const wide = Math.max(24, ((till !== null && till > from ? till - from : 30) / 60) * CROWD_HOUR);
        const span = calHours().length * CROWD_HOUR;
        const left = Math.min(Math.max(((from - calFrom * 60) / 60) * CROWD_HOUR, 0), span - wide);
        // **狭いラベルは、時刻を省いて件名だけを表示する**（依頼 562）。時刻はラベルの
        // 位置で分かるため。三十分の会議で「13:00」に幅を取られると、
        // 件名を一文字も読めない。
        const room = wide >= CROWD_HOUR * 0.75;
        // 重ねて並べるときだけ高さと位置を決める。予定が一行だけの段は、従来
        // どおり段の高さいっぱいに表示する（そのぶん件名を二行で表示できる）。
        const stack = high ? 'top:' + (3 + row * high) + 'px;height:' + (high - 3) + 'px;bottom:auto;' : '';
        return '<div class="bar ' + s.kind + evMark(s) + '"' + evId(s)
            + ' style="' + stack + 'left:' + left + 'px;width:' + wide + 'px"'
            + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
            + ' title="' + escapeAttr(s.at + (s.to ? '〜' + s.to : '') + ' ' + s.title
                + (s.place ? '（' + s.place + '）' : '')) + '">'
            + (room ? '<i>' + escapeHtml(s.at) + '</i> ' : '')
            + escapeHtml(s.title) + '</div>';
    }).join('');
    const hours = calHours().map((h, i) =>
        '<div class="vr' + (h % 3 === 0 ? ' thick' : '') + '" style="left:'
        + (i * CROWD_HOUR) + 'px"></div>').join('');
    return { html: hours + whole + bars, deep };
}

/// 予定を縦に重ねて並べるときの一行の高さ（依頼 574）。
const CROWD_ROW = 22;

/// 一人分・一週分の行を作る（横軸が日付）。
function crowdWeek(lane, days) {
    return days.map((d) => {
        const mine = lane.slots.filter((s) => s.day === d);
        // **終日の予定を先に並べる。** その日いっぱいの用事は、時刻つきの予定より先に
        // 目に入るほうがよいため（その人が在席しているかどうかに関わるため）。
        const mine2 = mine.filter((s) => !s.at).concat(mine.filter((s) => s.at));
        // **2 行に分けて表示する**（依頼 562・本人）。時刻を上、件名を下に置く。横に
        // 並べると「13:00」に幅を取られて、件名が三文字で切れるため。
        const chips = mine2.slice(0, 4).map((s) =>
            '<div class="chip two ' + s.kind + (s.at ? '' : ' all')
            + evMark(s) + '"' + evId(s)
            + (s.path ? ' data-at="' + escapeAttr(s.path) + '"' : '')
            + ' title="' + escapeAttr((s.at ? s.at + ' ' : '終日 ') + s.title
                + (s.place ? '（' + s.place + '）' : '')) + '">'
            + '<i>' + escapeHtml(s.at || '終日') + '</i>'
            + '<b>' + escapeHtml(s.title) + '</b></div>').join('');
        const rest = mine2.length > 4
            ? '<div class="more">ほか ' + (mine2.length - 4) + '</div>' : '';
        return '<div class="cell" data-day="' + d + '">' + chips + rest + '</div>';
    }).join('');
}


/// **段を上下に動かす**（依頼 562）。
///
/// 保存するのは**いま画面に表示している並び**そのものである。「この段を一つ上へ」
/// という操作だけを保存すると、人が増えたときに意味が変わるため。移動したあとの並びを
/// すべて保存するので、**次に開いても同じ順で表示される**。
async function moveLane(key, step) {
    const days = calView === 'day' ? [calDay] : weekOf(calDay);
    // **数えるのは、表示している段だけである**（依頼 574・本人）。非表示にした段まで
    // 数えると、その段の数だけ何度も操作することになるため。画面で一つ上に見えている
    // 位置へ、一回の操作で移動する。
    const seen = crowdLanes(days).map((l) => l.key);
    const now = crowdLanes(days, true).map((l) => l.key);
    const at = seen.indexOf(key);
    const to = at + step;
    if (at < 0 || to < 0 || to >= seen.length) return;
    // 非表示にした段は、いまの位置のまま残す。再表示したときに、
    // 以前の位置へ戻すため。
    const from = now.indexOf(key);
    const mark = now.indexOf(seen[to]);
    now.splice(from, 1);
    now.splice(step < 0 ? mark : mark - (mark > from ? 1 : 0), 0, key);
    calOrder = now;
    window.amber.remember({ calOrder });
    await drawCal();
}

/// **予定の中身を、そのまま表示するメニュー**（依頼 574・本人「マウスを重ねたり
/// クリックするとポップアップして全部読めるようにしてほしい」）。
///
/// 重なった予定は細くなり、三十分の会議は幅そのものが足りない。
/// **どう工夫しても文字が切れるラベルは残る**ので、押下すれば全文を読める方法を用意する。
/// 表示するのは**その予定が持っている情報だけ**（時刻・件名・場所・誰の予定か・
/// 取得元）で、ここで説明の言葉を足さない。
function popEvent(s, at) {
    const rows = [];
    const when = s.at ? s.at + (s.to ? '〜' + s.to : '') : '終日';
    rows.push({ html: '<b class="evh">' + escapeHtml(s.title || '（タイトルなし）') + '</b>', dim: true });
    rows.push({ name: when, dim: true });
    if (s.place) rows.push({ name: s.place, dim: true });
    const who = s.kind === 'team' ? whoOf(s) : null;
    if (who) rows.push({ name: who.name, dim: true });
    if (s.show && s.show !== 'busy') {
        rows.push({ name: { tentative: '仮の予定', oof: '休み・外出', workingelsewhere: '別の場所で仕事',
            free: '空き' }[s.show] || s.show, dim: true });
    }
    if (s.shut) rows.push({ name: '中身は見えていません', dim: true });
    // 開けるノートがあるなら、そのノートを開く項目も置く。参照のみの予定には表示しない。
    if (s.path && !s.noNote && s.kind === 'note') {
        rows.push({ name: 'このノートを開く', sep: true, run: () => { calShut(); openNote(s.path); } });
    }
    popMenu(rows, at);
}

/// **グループカレンダーを 1 つ作成する**（依頼 525・527）。
///
/// 利用者が押下するのは一回である。サインインも、カレンダーの権限の許可も、メインプロセス（Node）が
/// 処理する。利用者に手順を踏ませないため。
///
/// **既存の予定は一つも変更しない。** 新しいカレンダーが 1 つ増えるだけで、
/// 自分のカレンダー全体を共有する形は採らない（仕事の予定まで見えるため）。
/// 押下する前にそのことを表示する。「共有」を押下したときに何が起きるか分からないことを、
/// 利用者がいちばん不安に感じるため。
async function cmdMakeGroup() {
    // **見出しは一行にし、説明は下の欄に表示する。** 見出しは一行で表示されるので、
    // 見出しの中に `\n\n` を書いても改行にならず、空白になるため。
    const go = await askPick('グループカレンダーを作りますか', [
        { name: 'はい', value: true },
        { name: 'やめる', value: false },
    ], '「' + GROUP_NAME + '」という新しいカレンダーを作ります。'
        + 'このカレンダーに入れた予定だけが、招待した人に見えます。'
        + '今ある予定はそのままで、共有されません。', true);
    if (go !== true) return;
    say('カレンダーを作成しています');
    const got = await window.amber.calMake(GROUP_NAME);
    if (!got || got.error) {
        say('作成できませんでした: ' + ((got && got.error) || 'Google から応答がありません'));
        return;
    }
    groupCal = { id: got.id, name: got.name };
    // **作成した直後は「グループ」の予定を表示する**（依頼 737・本人が iPhone 版にそろえると決めた）。
    calSide = 'group';
    window.amber.remember({ group: groupCal, calSide });
    await drawCal();
    // **作成と招待の二つの手順があることを、作成の直後に表示する。** amber がカレンダーを
    // 作成しただけでは、誰にも共有されないため。人を招待する API には Google の審査が必要な
    // 権限が要るので、招待は Google の画面で行ってもらう（本人が決めた）。
    if (await askYes('「' + got.name + '」を作成しました。\n\n'
        + '続けて、一緒に使う人を招待しますか。\n'
        + 'Google カレンダーの共有設定が開きます。'
        + '相手のメールアドレスを入力すると、招待が届きます。')) {
        await window.amber.calShare(got.id);
    } else {
        say('招待は、カレンダーの「招待」からいつでもできます');
    }
}

/// **グループカレンダーを削除する**（依頼 535）。
///
/// **カレンダーそのものが削除される。** 作成した人が削除すると、グループの人の画面からも消える。
/// 「amber から外す」操作ではない。そのため、押下する前にそのことを表示する（元に戻す方法が
/// 無く、Google のゴミ箱にも残らないため）。**確認は一度だけ行う**（依頼 738・本人が
/// iPhone 版にそろえると決めた）。名前の入力は求めない。
async function cmdDropGroup() {
    if (!groupCal) return;
    const name = groupCal.name;
    if (!await askYes('「' + name + '」を削除しますか。\n\n'
        + '招待した人のカレンダーからも消えます。'
        + '中に入っている予定もすべて削除され、元に戻すことはできません。')) return;
    const got = await window.amber.calDrop(groupCal.id);
    if (got && got.error) { say('削除できませんでした: ' + got.error); return; }
    groupCal = null;
    calSide = 'both';
    window.amber.remember({ group: null, calSide });
    await drawCal();
    // **すでに削除されていた場合は、そのことを表示する**（依頼 536）。区別せずに
    // 「削除しました」と表示すると、amber が削除したように読めるため。
    say(got && got.gone
        ? '「' + name + '」は Google カレンダー側ですでに削除されていました（amber の設定からも解除しました）'
        : '「' + name + '」を削除しました');
}

/// グループに人を招待する。**招待は Google の画面で行う。**
async function cmdInvite() {
    if (!groupCal) return;
    await window.amber.calShare(groupCal.id);
    say('相手のメールアドレスを入力してください（Google カレンダーの共有設定を開きました）');
}

/// 並べて表示に出す人を選ぶ。
///
/// **一人ずつ切り替えて、そのつど選択画面を開き直す。** 複数を一度に選ぶ画面が無い
/// ので、選んだら閉じずにもう一度表示する。三人を非表示にするのに三回開き直すのは
/// 手間だが、選択の途中の状態が画面に残るので、選び間違いに気づきやすいため。
async function cmdWhoPick() {
    for (;;) {
        const lanes = crowdLanes(calView === 'day' ? [calDay] : weekOf(calDay), true);
        const rows = lanes.map((l) => ({
            name: (calHide.includes(l.key) ? '　　' : '✓　') + l.name,
            sub: calHide.includes(l.key) ? '表示していません' : '',
            value: l.key,
        }));
        rows.unshift({ name: '全員を表示する', value: '*' });
        const pick = await askPick('並べて表示に表示する人', rows,
            '選択すると表示・非表示を切り替えます。閉じるまで続けて選択できます', true);
        if (pick === null) return;
        if (pick === '*') calHide = [];
        else if (calHide.includes(pick)) calHide = calHide.filter((k) => k !== pick);
        else calHide = calHide.concat(pick);
        window.amber.remember({ calHide });
        await drawCal();
    }
}


// チームの予定表（CSV）

/// 読み込む CSV のパス。**この端末の設定（`amber.json`）だけに保存する**（ノートにも
/// `.amber/` にも書かない。ノートと `.amber/` はフォルダと一緒に同期・コピーされるので、
/// 会社のファイルの場所が、家の端末にまで伝わることになるため）。
let teamFile = '';
/// 最後に読み込めた内容。**月ごとには読み直さない**（依頼 476）。この CSV は
/// 「今日から何日分」のファイルで、月では分かれていないため。月を切り替えるたびに
/// 読み直すと、途中でファイルが置き換わったときに**月によって時点の違う予定が
/// 並ぶ**ことになる。読み込むのは、開いたとき・「更新」を押下したとき・毎時十分である。
let teamPlans = null;
let teamPeople = [];
/// その CSV が「いつ時点」のものか。
let teamAt = '';
/// 読み込めなかったときのエラーの文言。
let teamBad = '';
/// 次に読み込む時刻のタイマー。
let teamTick = null;

/// 読み込む CSV を選ぶ。
async function cmdTeam() {
    const pick = await window.amber.pickFile([
        { name: 'CSV', extensions: ['csv', 'txt'] },
    ]);
    if (!pick) return;
    teamFile = pick;
    teamPlans = null;
    window.amber.remember({ teamFile });
    await teamLoad();
    teamClock();
    say(teamBad ? '読めません: ' + teamBad
        : 'チームの予定表を読み込みました' + (teamAt ? '（' + teamAt + ' 時点）' : ''));
    if (!el('cal').hidden) await drawCal();
}

/// すでに読み込んでいる人のための入口。**この入口では、合言葉の入力を求めない。**
///
/// 合言葉（依頼 473）は「まだ読み込んでいない人のコマンドの一覧に、会社向けの機能を混ぜない」
/// ためのもので、**読み込み済みの人に毎回入力させるためのものではない**ため。
/// 読み込んでいるあいだは、いつ時点かを示す表示を押下すると、この入口が開く。
async function cmdTeamHere() {
    const pick = await askPick('チームの予定表', [
        { name: '別のファイルにする', sub: shortPath(teamFile) },
        { name: '読むのをやめる' },
    ].map((r, n) => ({ ...r, value: n })), '', true);
    if (pick === null) return;
    if (pick === 0) { await cmdTeam(); return; }
    await cmdTeamOff();
}

/// チームの予定表を読むのをやめる。
async function cmdTeamOff() {
    if (!teamFile) { say('チームの予定表は読んでいません'); return; }
    teamFile = '';
    teamPlans = null;
    teamPeople = [];
    teamAt = '';
    teamBad = '';
    teamClock();
    window.amber.remember({ teamFile });
    say('チームの予定表を読むのをやめました');
    if (!el('cal').hidden) await drawCal();
}

/// **いま読み込む。**「更新」を押下したときに呼ぶ。
///
/// **日を替えたときには読まない**（依頼 476）。前の月に戻ったときに、表示中の
/// 予定表の内容が入れ替わると、利用者にとっていちばん分かりにくいため。
/// 読み込むのは、利用者が「更新」を押下したときか、決めた時刻だけである。
async function cmdTeamNow() {
    if (!teamFile) return;
    say('読みにいっています');
    await teamLoad();
    if (!el('cal').hidden) await drawCal();
    say(teamBad ? '読めません: ' + teamBad
        : '読み直しました' + (teamAt ? '（' + teamAt + ' 時点）' : ''));
}

/// CSV を 1 つ丸ごと読み込む。
///
/// **読み込めなくても、前に読み込めた内容は破棄しない。** 会社のネットワークの中にしか無い
/// ファイルなので、家では必ず読み込めないため。そのたびに段がすべて消えると、
/// 「読めていない」のか「予定が無い」のかを画面から区別できなくなる。
async function teamLoad() {
    if (!teamFile) { teamPlans = null; teamPeople = []; teamAt = ''; teamBad = ''; return; }
    try {
        const got = await window.amber.call('team', { path: teamFile });
        teamPlans = got.days || [];
        teamPeople = got.people || [];
        teamAt = teamStamp(got.fetched);
        teamBad = '';
    } catch (e) {
        teamBad = why(e);
    }
}

/// 「2026-09-10T08:15:00+09:00」を「9/10 08:15」の形に変換する。
function teamStamp(text) {
    const w = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(String(text || ''));
    return w ? Number(w[2]) + '/' + Number(w[3]) + ' ' + w[4] : '';
}

/// 一か月分の予定を返す。**読み込み済みのデータから選ぶだけで、ここではファイルを開かない。**
function teamFor(y, m) {
    if (!teamPlans) return [];
    const want = String(y) + '-' + String(m).padStart(2, '0');
    return teamPlans.filter((p) => p.day.startsWith(want));
}

/// **次の「毎時十分」**（依頼 476）。
///
/// 元の CSV は毎時零分に置き換わる。**零分ちょうどには読まない。**
/// 書き込みの途中のファイルを読むと、列の揃っていない途中までの表になるため。
/// 十分待てば書き込みは終わっている。
function nextTenPast(now) {
    const at = new Date(now);
    at.setMinutes(10, 0, 0);
    if (at <= now) at.setHours(at.getHours() + 1);
    return at;
}

/// 次に読み込むタイマーを設定し直す。**CSV を読んでいないときは設定しない。**
function teamClock() {
    if (teamTick) { clearTimeout(teamTick); teamTick = null; }
    if (!teamFile) return;
    const now = new Date();
    teamTick = setTimeout(async () => {
        teamTick = null;
        await teamLoad();
        if (!el('cal').hidden) await drawCal();
        // **次のタイマーは、今回の読み込みが終わってから設定する。** 先に設定すると、
        // スリープから復帰したときに、たまったタイマーがまとめて何度も実行されるため。
        teamClock();
    }, nextTenPast(now) - now);
}



/// 予定を登録するダイアログ（依頼 493）。**タイトル・終日・開始・終了**を 1 つの画面で入力する。
/// 時刻は入力させず、十五分刻みから選択させる。開始を選択すると、終了を一時間後に
/// 設定する。終日なら時刻は選択できない。返す値は `{ title, allDay, start, end }` で、
/// 取り消したら null を返す。
///
/// **「日をまたぐ」と「アラーム」も選択できる**（依頼 753・本人「両方足す」）。
/// デスクトップ版からも複数日の予定とアラームを登録できるようにするため。
/// 画面の文言は iPhone 版と同じにする（依頼 699・701）。
/// `day` は登録する日で、「いつまで」の初期値と、日付の前後の判定に使う。
///
/// **`edit` を渡すと、予定を修正する画面になる**（依頼 754・本人「日時も直せる
/// ように」「両方作る」）。`edit` の中身は `{ title, day, allDay, start, end, until, tags,
/// group }` で、その値を入力した状態で開く。日付を選択できるようにし、登録先・アラーム・
/// 色は表示しない（色は「色を変える」で変更する）。グループの予定なら「だれの」を
/// 表示して、タグも変更できる。返す値には変更後の `day` が入る。
let evDone = null;
let alarmWords = null;
async function askEvent(head, at0, day, edit) {
    const box = el('evform');
    const title = el('evtitle');
    const all = el('evall');
    const start = el('evstart');
    const end = el('evend');
    const err = el('everr');
    if (!start.options.length) {
        const opts = ['<option value="">--:--</option>'];
        for (let h = 0; h < 24; h += 1) {
            for (const m of ['00', '15', '30', '45']) {
                const t = String(h).padStart(2, '0') + ':' + m;
                opts.push('<option value="' + t + '">' + t + '</option>');
            }
        }
        start.innerHTML = opts.join('');
        end.innerHTML = opts.join('');
    }
    const plus = (t, min) => {
        const [h, m] = t.split(':').map(Number);
        const n = Math.min(h * 60 + m + min, 23 * 60 + 45);
        return String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
    };
    box.querySelector('.hd').textContent = head;
    // **登録先の選択**（依頼 544）。グループカレンダーが無ければ表示しない
    // （選択肢が無いため）。あるときは、どちらも選ばれていない状態で開く。
    const where = el('evwhere');
    const who = el('evwho');
    let toGroup = null;
    let picked = [];
    where.hidden = !groupCal || !!edit;
    who.hidden = true;
    if (edit) {
        toGroup = !!edit.group;
        picked = (edit.tags || []).slice();
    }
    const paint = () => {
        for (const b of where.querySelectorAll('button')) {
            b.classList.toggle('on', toGroup !== null && b.dataset.to === (toGroup ? 'group' : 'me'));
        }
        // **誰の用事かは、グループに登録するときだけ選択させる。** ほかの人に見えない
        // 予定に、誰の用事かを書く意味が無いため。
        who.hidden = !toGroup;
        if (toGroup) drawEvTags();
        // 登録先を選択するまで登録できない（丙）。修正するときは、登録先はすでに決まっている。
        el('evok').disabled = !edit && !!groupCal && toGroup === null;
    };
    function drawEvTags() {
        const known = tagsSeen();
        el('evtags').innerHTML = known
            .map((t) => '<button class="chip' + (picked.includes(t) ? ' on' : '') + '"'
                + ' data-tag="' + escapeAttr(t) + '" style="--c:' + escapeAttr(tagColor(t)) + '">'
                + '<i class="dot"></i>' + escapeHtml(t) + '</button>').join('')
            + '<button class="chip add" data-tag=" new">＋ 名前を追加</button>';
    }
    el('evtags').onclick = async (e) => {
        const b = e.target.closest('.chip');
        if (!b) return;
        const t = b.dataset.tag;
        if (t === ' new') {
            const got = await askText('だれの用事ですか', '', '名前を入力してください（例: 太郎）');
            const name = (got || '').trim();
            if (!name || name.includes(' ')) return;
            if (!picked.includes(name)) picked.push(name);
            rememberTag(name);
        } else {
            picked = picked.includes(t) ? picked.filter((x) => x !== t) : picked.concat(t);
        }
        drawEvTags();
    };
    where.onclick = (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        toGroup = b.dataset.to === 'group';
        paint();
    };
    // **色の欄**（依頼 713）。選択肢は core の八色から作る（色を決めるのは core・
    // 依頼 711）。先頭は「自分の色」で、選択しなければ従来と同じ色で登録される。
    const color = el('evcolor');
    if (color && !color.options.length) {
        color.innerHTML = ['<option value="">自分の色</option>']
            .concat(CAL_COLORS.map(([, n]) =>
                '<option value="' + escapeAttr(n) + '">' + escapeHtml(n) + '</option>')).join('');
    }
    // **アラームの選択肢は core から取得して作る**（依頼 753）。選択肢の一覧を
    // デスクトップ版と iPhone 版が別々に持つと、追加した選択肢が片方でしか選べなくなるため。
    const alarm = el('evalarm');
    if (alarm && !alarm.options.length) {
        if (!alarmWords) {
            try { alarmWords = (await window.amber.call('alarmwords', {})).words || []; } catch { alarmWords = []; }
        }
        alarm.innerHTML = ['<option value="">なし</option>']
            .concat(alarmWords.map((w) => '<option value="' + escapeAttr(w) + '">' + escapeHtml(w) + '</option>')).join('');
    }
    const many = el('evmany');
    const until = el('evuntil');
    const allWho = el('evallwho');
    const dayBox = el('evday');
    el('evdayf').hidden = !edit;
    el('evalarmf').hidden = !!edit;
    el('evcolorf').hidden = !!edit;
    el('evok').textContent = edit ? '修正する' : '登録する';
    dayBox.value = edit ? edit.day : '';
    // 修正するときは、選択されている日付を開始日とする。
    const dayNow = () => (edit ? dayBox.value : '') || day || calDay || '';
    const day0 = dayNow();
    title.value = '';
    all.checked = false;
    // **開くたびに初期値に戻す**（色と同じ考え方・依頼 713）。前の予定で選んだ
    // 「日をまたぐ」やアラームが、利用者の気づかないうちに次の予定にも付くことを防ぐため。
    many.checked = false;
    until.value = day0;
    alarm.value = '';
    allWho.checked = false;
    // **開くたびに「自分の色」へ戻す**（依頼 713）。前に選んだ色が、利用者の気づかない
    // うちに次の予定にも付くと、色の使い分けが崩れるため。
    if (color) color.value = '';
    start.value = at0 || '';
    end.value = at0 ? plus(at0, 60) : '';
    if (edit) {
        title.value = edit.title || '';
        all.checked = !!edit.allDay;
        // 十五分刻みに無い時刻（予定表アプリで 10:10 と入力したものなど）も、そのまま表示する。
        // **値を設定する前に選択肢を追加する。** 選択肢に無い値を設定すると、欄が空になるため。
        for (const [box, v] of [[start, edit.start || ''], [end, edit.end || '']]) {
            if (v && ![...box.options].some((o) => o.value === v)) {
                box.add(new Option(v, v));
            }
        }
        start.value = edit.allDay ? '' : (edit.start || '');
        end.value = edit.allDay ? '' : (edit.end || (edit.start ? plus(edit.start, 60) : ''));
        many.checked = !!edit.until && edit.until > edit.day;
        until.value = many.checked ? edit.until : edit.day;
    }
    err.hidden = true;
    const gate = () => {
        start.disabled = all.checked; end.disabled = all.checked;
        el('evuntilf').hidden = !many.checked;
        el('evallf').hidden = !alarm.value;
        // **誰に通知されるかと、通知されない場合を表示する**（依頼 701・753）。
        // この端末の予定表が使えないときは予定をノートとして保存するので、
        // デスクトップ版はその時刻に通知しないため（通知するのは終日の予定だけ・依頼 649）。
        const hint = el('evalarmhint');
        const words = [];
        if (alarm.value && allWho.checked) words.push('同期相手に通知されます');
        if (alarm.value && !hereOn) words.push('この端末の予定表が使えないため、デスクトップ版では通知されません');
        hint.textContent = words.join('。');
        hint.hidden = !words.length;
    };
    gate();
    paint();
    // **入力を変更したら、エラーの文言を消す**（依頼 728）。残ったままだと、変更後の入力に
    // ついて誤った内容を表示することになるため。
    for (const f of [title, end, many, until, alarm, allWho, dayBox]) {
        f.oninput = () => { gate(); err.hidden = true; };
        f.onchange = f.oninput;
    }
    all.onchange = () => { gate(); err.hidden = true; };
    start.onchange = () => { if (start.value) end.value = plus(start.value, 60); err.hidden = true; };
    const shut = (v) => {
        box.hidden = true;
        if (evDone) { const f = evDone; evDone = null; f(v); }
        if (editor && !box.contains(document.activeElement)) editor.focus();
    };
    const go = async () => {
        const t = title.value.trim().replace(/\s+/g, ' ');
        const first = dayNow();
        if (!first) { err.textContent = '日付を選んでください'; err.hidden = false; dayBox.focus(); return; }
        const last = many.checked ? (until.value || first) : first;
        // **登録してよいかは core が判断する**（依頼 753・`evcheck`）。iPhone 版と
        // 同じ関数に問い合わせるため。夜をまたぐ予定（22:00〜翌 02:00）も、ここで登録が許可される。
        let why = null;
        try {
            why = (await window.amber.call('evcheck', {
                title: t, allDay: all.checked, start: start.value, till: end.value,
                day: first, lastDay: last,
            })).why;
        } catch (e) { why = '確かめられませんでした: ' + e.message; }
        if (why) {
            err.textContent = why; err.hidden = false;
            // 「終了は開始より後に」は「終了」と「開始」の両方を含むので、「終了」を先に確認する。
            (why.includes('タイトル') ? title : why.includes('いつまで') ? until
                : why.includes('終了') ? end : start).focus();
            return;
        }
        // **日をまたがない予定には、`until` のキーそのものを渡さない**（依頼 700）。空の
        // `until:` が残ると、読む側が「終了日がある」と判断して毎回日数を数えるため。
        const lastDay = many.checked && last > first ? last : '';
        shut({ title: t, day: first, allDay: all.checked, start: all.checked ? '' : start.value,
               end: all.checked ? '' : end.value, toGroup: !!toGroup, tags: picked.slice(),
               color: color ? color.value : '', until: lastDay,
               alarm: alarm.value, alarmWho: alarm.value && allWho.checked ? '全員' : '' });
    };
    el('evok').onclick = go;
    el('evcancel').onclick = () => shut(null);
    box.onmousedown = (e) => { if (e.target === box) shut(null); };
    box.onkeydown = (e) => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Escape') { e.preventDefault(); shut(null); }
        else if (isEnter(e) && e.target === title) { e.preventDefault(); go(); }
    };
    box.hidden = false;
    title.focus();
    return new Promise((resolve) => { evDone = resolve; });
}

/// **その日に予定を追加する。** この端末の予定表が使えない場合は、新しいノートを作成し、
/// 日付を front matter に書く。「ノートに日付を書くと予定になる」機能（依頼 73）が
/// すでにあるので、カレンダーのためだけの保存場所を作らないため。
async function calAdd(day, at0) {
    // **この端末の予定表が使えるなら、その予定表に登録する**（依頼 462）。普通の
    // カレンダーとして期待される動作のため。使えないときだけノートを作成する。
    // **ダイアログの見出しはボタンと同じ文言にする**（依頼 546）。ボタンが「予定を登録する」
    // なのに、開いたダイアログが「予定を足す」だと、別の操作をするように見えるため。
    const ev = await askEvent('予定を登録する（' + dayName(day) + '）', at0, day);
    if (!ev) return;
    const title = ev.title;
    if (hereOn) {
        // **選択された登録先に登録する**（依頼 544）。グループなら、グループのカレンダーへ
        // 書き、誰の用事かをメモ欄の最後の行に書く（`caltagset` が文字列を作る）。
        // **色もメモ欄のいちばん最後の行に書く**（依頼 702・甲・本人が決めた）。
        // 端末の予定表に登録する予定はノートを持たないので、front matter に書く場所が無いため。
        // メモ欄に書けば予定そのものと一緒に同期されるので、
        // 同期した相手の amber でも同じ色で表示される。
        let notes = '';
        try {
            const made = await window.amber.call('caltagset', {
                notes: '', tags: ev.toGroup ? ev.tags : [],
                // **色が選択されていればその色、選択されていなければ「自分の色」**を書く
                // （依頼 713）。
                color: ev.color || colorName(calHereColor),
                // **「全員に通知する」もメモ欄の最後の行に書く**（依頼 701・753）。
                // 予定表のアラームは登録した端末にしか設定されないので、予定を受け取った端末が
                // メモ欄を読んで、自分でアラームを設定するため（iPhone 版と同じ場所に書く）。
                ...(ev.alarmWho === '全員' && ev.alarm ? { alarm: ev.alarm } : {}),
            });
            notes = (made && made.notes) || '';
        } catch { /* タグを書けなくても、予定そのものは登録する */ }
        const into = ev.toGroup && groupCal ? groupCal.name : '';
        // **アラームは分に変換してから渡す**（依頼 753）。アラームの文言を分に変換する処理は
        // core だけが持つ（`alarmmin`・依頼 739）。Mac の予定表を操作するプログラムは判断を持たないため。
        let before = '';
        if (ev.alarm) {
            try {
                const m = (await window.amber.call('alarmmin', { word: ev.alarm })).min;
                if (Number.isInteger(m)) before = String(m);
            } catch { /* 変換できなければアラームを付けない。誤った時刻に通知するよりよいため */ }
        }
        const got = await window.amber.cal(['add', title, day, ev.start, ev.end, notes, into,
            ev.until || '', before]);
        if (!got || got.error) {
            say('登録できませんでした: ' + ((got && got.error) || 'カレンダーから応答がありません'));
            return;
        }
        await drawCal();
        say('「' + title + '」を ' + dayName(day) + ' に登録しました'
            + (ev.toGroup ? '（グループと共有します）' : ''));
        return;
    }
    // ノートに書ける時刻は開始時刻だけ（`remind:`）なので、終了時刻はノートに書かない。
    const when = ev.start ? day + ' ' + ev.start : day;
    try {
        const made = await window.amber.call('new', {
            dir: state.root, title: title.trim(),
        });
        const got = await window.amber.call('read', { path: made.path });
        let out = await window.amber.call('setfield', {
            text: got.text, key: 'remind', value: when,
        });
        // **色も front matter に書く**（依頼 713）。iPhone 版も書いているので（依頼 702）、
        // 書かないと同じ操作でも端末によって色が異なるため。空なら書かない（空のキーを残すと、
        // 読む側が毎回「色がある」と判断するため）。
        const mine = ev.color || colorName(calHereColor);
        // **front matter に書くのは、値を入力した項目だけである**（依頼 700・701・753）。キーは iPhone 版と
        // 同じ（`until`・`alarm`・`alarm-who`）。空のキーを残すと、読む側が
        // 毎回「終了日がある」「アラームがある」と判断するため。
        for (const [key, value] of [['until', ev.until], ['alarm', ev.alarm],
            ['alarm-who', ev.alarmWho], ['color', mine]]) {
            if (!value) continue;
            out = await window.amber.call('setfield', { text: out.text, key, value });
        }
        await window.amber.call('write', {
            path: made.path, text: out.text, stamp: got.stamp,
        });
        await reload({ quiet: true });
        await drawCal();
        // **どこに保存したかを表示する**（crmaine からの依頼）。この処理に来るのは
        // この端末の予定表が使えないとき（Windows・権限を拒否した Mac）で、
        // 保存したのは amber のノートであり、Google や Apple のカレンダーには表示されない。
        // 予定表に登録したときと同じ文言だと、利用者が予定表の側を探してしまうため。
        say('「' + title.trim() + '」を ' + dayName(day) + ' に登録しました'
            + '。この端末の予定表を使用できないため、ノートとして保存しました');
    } catch (e) {
        say('登録できません: ' + why(e));
    }
}

/// この端末の予定表の予定を、修正するか削除するかを選ばせる。
///
/// **`day` は押下した予定が並んでいた日**（依頼 754）。繰り返しの予定は、どの回も
/// 同じ識別子（`id`）を持っているので、識別子だけで探すとその月の最初の回を
/// 選んでしまうため。たとえば三回目を押下して「削除」を選ぶと、一回目が削除される。
async function hereEdit(id, day) {
    const one = calSlots.find((s) => s.kind === 'here' && s.path === id && s.day === day)
        || calSlots.find((s) => s.kind === 'here' && s.path === id);
    const pick = await askPick('この予定をどうしますか',
        [{ name: '予定を修正する', value: 'rename' },
         // **この予定だけ、別の色にする**（依頼 712・本人「タスクや予定に
         // 対して、デフォルトと違う色を指定することができるようにして
         // ほしい」）。色を読む処理（依頼 702）だけでは、**利用者が予定ごとに
         // 色を選ぶ方法が無い**ため。
         { name: '色を変える', value: 'color',
           sub: one && one.color ? 'いまは「' + one.color + '」' : '予定表の色で塗っています' },
         // **登録先をあとから変える**（依頼 808・PLANS.ja.md の「予定を登録するとき」）。
         // グループの予定表が無い場合は表示しない。選択させてから断らないため。
         ...(groupCal && one ? [inGroup(one)
             ? { name: '自分だけにする', value: 'mine', sub: 'グループの画面から、この予定が消えます' }
             : { name: 'グループと共有する', value: 'share', sub: '「' + groupCal.name + '」へ移します' }] : []),
         { name: '予定を削除する', value: 'drop' }],
        one ? one.title : '', true);
    if (pick === null) return;
    // **繰り返しの予定は、どの回かを日付で指定する**（依頼 754）。識別子だけだと、
    // OS は最初の回を返すため。
    const occ = one ? one.first || one.day : '';
    if (pick === 'rename') {
        if (!one) { say('その予定は、もうありません'); return; }
        // **タイトルだけでなく、日時とタグも修正できるようにする**（依頼 754・本人「日時も直せるように」
        // 「両方作る」）。タイトルだけを修正できる画面では、時刻を間違えた予定を
        // 削除して登録し直すしかないため。
        const group = !!groupCal && one.from === groupCal.name;
        const ev = await askEvent('予定を修正する', '', one.first, {
            title: one.title, day: one.first, allDay: one.allDay,
            start: one.firstAt, end: one.lastAt,
            until: one.last, tags: one.tags || [], group,
        });
        if (!ev) return;
        const args = ['update', id, occ, ev.title, ev.day, ev.start, ev.end, ev.until || ''];
        // **タグは、変更されたときだけ書く。** 変更の無い値を書くと、
        // 同期先からは「相手が修正した」ように見えるため。色と「全員に通知」は渡さない
        // ので、現在の値のまま残る（`caltagset` の仕様）。
        if (group && ev.tags.join(' ') !== (one.tags || []).join(' ')) {
            const made = await window.amber.call('caltagset', { notes: one.notes || '', tags: ev.tags });
            args.push((made && made.notes) || '');
        }
        const got = await window.amber.cal(args);
        if (!got || got.error) { say('修正できません: ' + (got?.error || '応答がありません')); return; }
        say('「' + ev.title + '」を修正しました');
    } else if (pick === 'color') {
        if (!one) { say('その予定は、もうありません'); return; }
        const c = await askPick('この予定の色', CAL_COLORS.map(([h, n]) => ({
            name: (n === one.color ? '● ' : '　 ') + n, value: n,
        // **元の色に戻す選択肢を残す。** 空を書くと、予定表の色に戻る。
        })).concat([{ name: '　 この予定だけの色をやめる', value: '' }]),
        '選択した色は予定そのものに設定されるため、同期している相手の amber でも同じ色で表示されます', true);
        if (c === null) return;
        // **メモ欄のどこを書き換えるかを決めるのは core**（`caltagset`）である。利用者が
        // 書いた文章は変更せず、最後の一行だけを差し替える。
        // **現在のタグも渡す。** 渡さないと「タグを外した」と判断され、
        // 色を変えただけで、誰の用事かのタグが全員の画面から消えるため。
        const made = await window.amber.call('caltagset', {
            notes: one.notes || '', tags: one.tags || [], color: c,
        });
        const text = (made && made.notes) || '';
        const wrote = await window.amber.cal(['notes', id, text, occ]);
        if (!wrote || wrote.error) { say('色を書けません: ' + (wrote?.error || '応答がありません')); return; }
    } else if (pick === 'mine' || pick === 'share') {
        if (!one || !groupCal) { say('その予定は、もうありません'); return; }
        // **自分だけにする前に確認する。** グループの全員の画面から予定が消えるため。
        if (pick === 'mine' && !await askYes('自分だけにすると、グループの画面からこの予定が消えます。よろしいですか')) return;
        const got = await window.amber.cal(['move', id, occ, pick === 'share' ? groupCal.name : '']);
        if (!got || got.error) { say('移せません: ' + (got?.error || '応答がありません')); return; }
        say('「' + one.title + '」を' + (pick === 'share' ? 'グループと共有しました' : '自分だけの予定にしました'));
    } else {
        if (!await askYes('この予定を削除しますか')) return;
        const got = await window.amber.cal(['drop', id, occ]);
        if (!got || got.error) { say('削除できません: ' + (got?.error || '応答がありません')); return; }
    }
    await drawCal();
}

el('cal').addEventListener('click', async (e) => {
    const box = el('cal');
    // **背景を押下しても閉じない**（依頼 478）。カレンダーはダイアログではなく画面の一つなので、
    // 何もないところを押下しても「閉じる」の意味にはならないため。
    if (e.target.closest('.x')) { calShut(); return; }
    // 文字の大きさ（依頼 623）。**`.seg button` より先に判定する。** 同じ形の枠に入れて
    // あるので、後に置くと「日・週・月」を処理する関数（ハンドラ）が先に受け取り、何も起きないため。
    if (e.target.closest('.fdown')) { setCalFont(calFontStep - 1); return; }
    if (e.target.closest('.fup')) { setCalFont(calFontStep + 1); return; }
    // **移動する幅は、表示形式に合わせる。** 週を表示しているときの「次」は次の週である。
    const step = (n) => {
        if (calView === 'month') {
            let m = calMonth.m + n;
            let y = calMonth.y;
            if (m < 1) { m = 12; y -= 1; }
            if (m > 12) { m = 1; y += 1; }
            calMonth = { y, m };
            return;
        }
        const d = new Date(calDay + 'T00:00:00');
        d.setDate(d.getDate() + n * (calView === 'week' ? 7 : 1));
        calDay = ymd(d.getFullYear(), d.getMonth(), d.getDate());
        calMonth = { y: d.getFullYear(), m: d.getMonth() + 1 };
    };
    if (e.target.closest('.prev')) { step(-1); await drawCal(); return; }
    if (e.target.closest('.next')) { step(1); await drawCal(); return; }
    const sideBtn = e.target.closest('.seg.side button');
    if (sideBtn) {
        calSide = sideBtn.dataset.side;
        window.amber.remember({ calSide });
        await drawCal();
        return;
    }
    const seg = e.target.closest('.seg button');
    if (seg) {
        if (seg.dataset.view === 'crowd') {
            // **並べて表示するのは、時間が横に並ぶ表示のときだけである。** 月の表示で押下されたら
            // 週の表示に切り替える。月の表を人ごとに分けると、一人分のセルが文字より小さくなるため。
            calGroup = true;
            if (calView === 'month') calView = 'week';
        } else {
            calView = seg.dataset.view;
            calGroup = false;
        }
        window.amber.remember({ calView, calGroup });
        await drawCal();
        return;
    }
    if (e.target.closest('.groupbtn')) {
        await (groupCal ? cmdInvite() : cmdMakeGroup());
        return;
    }
    if (e.target.closest('.whobtn')) { await cmdWhoPick(); return; }
    if (e.target.closest('.teamnow')) { await cmdTeamNow(); return; }
    if (e.target.closest('.teamat')) { await cmdTeamHere(); return; }
    // 名前を押下したら、その人の段を非表示にする。**再表示の方法をその場で表示する。**
    // 押下して消えた段の戻し方が画面のどこにも無いと、利用者が戻せなくなるため。
    const who = e.target.closest('.crowd .rows .who');
    if (who) {
        const key = who.dataset.key;
        if (!key) return;
        calHide = calHide.includes(key)
            ? calHide.filter((k) => k !== key) : calHide.concat(key);
        window.amber.remember({ calHide });
        say(who.textContent.trim() + ' を非表示にしました。再表示するには「人を選ぶ」を押下してください');
        await drawCal();
        return;
    }
    // みんなの表の予定を押下したとき。**参照のみの予定は、その中身を表示する。**
    const bar = e.target.closest('.crowd .bar, .crowd .chip');
    if (bar) {
        if (bar.dataset.at) {
            if (bar.classList.contains('here')) { await hereEdit(bar.dataset.at, dayOfEl(bar)); return; }
            calShut();
            await openNote(bar.dataset.at);
            return;
        }
        // **参照のみの予定は、中身を表示する**（依頼 574）。押下した利用者が知りたいのは、
        // **そのラベルに何が書いてあるか**であって、修正できるかどうかではないため。
        const got = evOf(bar);
        if (got) { popEvent(got, { x: e.clientX, y: e.clientY }); return; }
        say(bar.classList.contains('team')
            ? 'チームの予定表は参照のみです'
            : '外部の予定表の予定のため、amber では編集できません');
        return;
    }
    // 週の「並べて表示」で、空いているセルを押下したらその日を選択する。
    const box3 = e.target.closest('.crowd .cell');
    if (box3) { calDay = box3.dataset.day; await drawCal(); return; }
    // 週と日の表で、何もないところを押下したら**その日を選択する**。予定を追加するのは
    // ダブルクリックか右クリックのときである（本人が決めた）。一回の押下でダイアログが開くと、
    // 日を選ぶだけのつもりの操作でもダイアログが開いてしまうため。
    const lane = e.target.closest('.lane');
    if (lane && !e.target.closest('.blk')) {
        if (calDay !== lane.dataset.day) { calDay = lane.dataset.day; await drawCal(); }
        return;
    }
    const ad = e.target.closest('.ad');
    if (ad) {
        // **この Mac の予定は、修正するか削除するかを選ばせる**（依頼 754）。ノートと
        // 同じ処理で開くと、予定の識別子をファイルのパスとして読んでしまうため。
        if (ad.classList.contains('here') && ad.dataset.at) { await hereEdit(ad.dataset.at, dayOfEl(ad)); return; }
        if (ad.dataset.at) { calShut(); await openNote(ad.dataset.at); }
        else say('外部の予定表の予定のため、amber では編集できません');
        return;
    }
    const blk = e.target.closest('.blk');
    if (blk) {
        if (blk.classList.contains('here')) { await hereEdit(blk.dataset.at, dayOfEl(blk)); return; }
        if (!blk.dataset.at) { say('外部の予定表の予定のため、amber では編集できません'); return; }
        calShut();
        await openNote(blk.dataset.at);
        return;
    }
    if (e.target.closest('.today')) {
        const now = new Date();
        calMonth = { y: now.getFullYear(), m: now.getMonth() + 1 };
        calDay = ymd(now.getFullYear(), now.getMonth(), now.getDate());
        await drawCal();
        return;
    }
    if (e.target.closest('.add')) { await calAdd(calDay); return; }
    const cell = e.target.closest('.d[data-day]');
    if (cell) { calDay = cell.dataset.day; await drawCal(); }
});


/* ダブルクリックと右クリック（依頼 494）
 *
 * **押下した場所に予定を追加し、押下した予定を修正する。** 月・週・日・みんなの表の
 * どれでも、同じ二つの動作にする。何も無いところなら「その日・その時刻に予定を追加する」、
 * 予定の上なら「その予定を修正する」（この Mac の予定は修正と削除、ノートの予定は
 * そのノートを開く、ほかの予定表とチームの予定表は参照のみ）。ダブルクリックはすぐに実行し、
 * 右クリックはメニューを表示してから実行する。
 */

/// 押下した場所が示す日と時刻を返す（`{ day, at }`。at は無いこともある）。
function calSpotAt(e) {
    const lane = e.target.closest('.lane');
    if (lane) {
        const r = lane.getBoundingClientRect();
        const m = Math.max(0, Math.min(23 * 60 + 45, Math.floor((e.clientY - r.top) / HOUR_PX * 4) * 15));
        return { day: lane.dataset.day, at: String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') };
    }
    const track = e.target.closest('.crowd .track');
    if (track) {
        if (calView === 'day') {
            const r = track.getBoundingClientRect();
            const m = Math.max(0, Math.min(23 * 60 + 45, Math.floor((e.clientX - r.left) / CROWD_HOUR * 4) * 15));
            return { day: calDay, at: String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0') };
        }
        const cell = e.target.closest('.crowd .cell');
        return { day: cell ? cell.dataset.day : calDay, at: '' };
    }
    const cell = e.target.closest('.d[data-day]');
    if (cell) return { day: cell.dataset.day, at: '' };
    const col = e.target.closest('.allday > div[data-day]');
    if (col) return { day: col.dataset.day, at: '' };
    return null;
}

/// `calItemAt` は押下した予定（`.ev` `.blk` `.ad` `.bar` `.chip` `.span`）を返す。無ければ null。
/// `dayOfEl` は予定が並んでいる日（月のセル・週と日の列・みんなの表のセル）を返す。
/// 見つからなければ空を返し、呼び出し側は識別子だけで予定を探す。
function dayOfEl(node) {
    const d = node && node.closest('[data-day]');
    return d ? d.dataset.day : (node && node.dataset.day) || '';
}

function calItemAt(e) {
    const it = e.target.closest('.ev, .blk, .ad, .crowd .bar, .crowd .chip, .crowd .span');
    if (!it) return null;
    const kind = ['here', 'away', 'team', 'note', 'once', 'repeat'].find((k) => it.classList.contains(k)) || '';
    return { el: it, kind, at: it.dataset.at || '' };
}

/// 押下した予定を修正する（この Mac の予定）か、開く（ノート）か、中身を表示する（参照のみの予定）。
async function calEditItem(item, at) {
    if (item.kind === 'here' && item.at) { await hereEdit(item.at, dayOfEl(item.el)); return; }
    if (item.at) { calShut(); await openNote(item.at); return; }
    const got = evOf(item.el);
    if (got) { popEvent(got, at || { x: 300, y: 300 }); return; }
    say(item.kind === 'team' ? 'チームの予定表は参照のみです' : '外部の予定表の予定のため、amber では編集できません');
}

el('cal').addEventListener('dblclick', async (e) => {
    const item = calItemAt(e);
    if (item) { e.preventDefault(); await calEditItem(item, { x: e.clientX, y: e.clientY }); return; }
    const spot = calSpotAt(e);
    if (!spot) return;
    e.preventDefault();
    calDay = spot.day;
    await calAdd(spot.day, spot.at || undefined);
});

el('cal').addEventListener('contextmenu', async (e) => {
    const at = { x: e.clientX, y: e.clientY };
    // 人の名前の上で右クリックしたときは、その人の色を選ばせる（依頼 498）。
    const who = e.target.closest('.crowd .rows .who');
    if (who && who.dataset.key) {
        e.preventDefault();
        const key = who.dataset.key;
        const now = who.closest('.ln').style.getPropertyValue('--lane').trim();
        const 名 = who.textContent.trim();
        const rows = [
            { name: '上へ', run: () => moveLane(key, -1) },
            { name: '下へ', sep: true, run: () => moveLane(key, 1) },
        ];
        // **呼び名を変える**（依頼 563）。書き出す側が名前を「予定表」としか
        // 返さないことがあるため。**空にすれば元の名前に戻る。**
        rows.push({
            name: '呼び名を変える',
            sub: calNames[key] ? 'いまは「' + calNames[key] + '」' : '空にすると元に戻ります',
            sep: !key.startsWith('team:'),
            run: async () => {
                const got = await askText('この段の呼び名', calNames[key] || 名,
                    '空にすると、書き出された名前に戻ります');
                if (got === null) return;
                const to = got.trim();
                calNames = { ...calNames };
                if (to && to !== 名) calNames[key] = to; else delete calNames[key];
                window.amber.remember({ calNames });
                await drawCal();
            },
        });
        // **「自分はこの人」はチームの段だけに表示する**（依頼 562）。ほかの段は
        // もともと自分の予定なので、選ばせても意味が無いため。
        if (key.startsWith('team:')) {
            rows.push({
                name: calMe === key ? '自分の指定をやめる' : '自分はこの人',
                // 自分を決めていないあいだは、日・週・月にチームの予定を表示しない（依頼 562・
                // `calShown`）。説明の文言は、この動作に合わせる（依頼 732）。
                sub: calMe === key ? '日・週・月にチームの予定を出さなくなります（並べて表示では全員を見られます）'
                    : '日・週・月は、この人の予定だけになります',
                sep: true,
                run: async () => {
                    calMe = calMe === key ? '' : key;
                    window.amber.remember({ calMe });
                    say(calMe ? 名 + ' を自分にしました（日・週・月はこの人の予定だけ）'
                        : '自分の指定をやめました');
                    await drawCal();
                },
            });
        }
        // **選択できるのは予定と同じ八色である**（依頼 748・本人が「8色にそろえる」を選んだ）。
        // 自動で割り当てる五色（`LANE_COLORS`）は変えない。変えると、いま使っている
        // タグの色が、更新したときにまとめて変わるため。
        popMenu(rows.concat(CAL_COLORS.map(([h, n]) => ({
            name: (h === now ? '● ' : '　 ') + n + '（' + 名 + '）',
            run: async () => { calColors = { ...calColors, [key]: h }; window.amber.remember({ calColors }); await drawCal(); },
        }))), at);
        return;
    }
    const item = calItemAt(e);
    const spot = calSpotAt(e);
    if (!item && !spot) return;
    e.preventDefault();
    const rows = [];
    if (item) {
        if (item.kind === 'here' && item.at) {
            rows.push({ name: '予定を修正する', run: () => hereEdit(item.at, dayOfEl(item.el)) });
            rows.push({ name: '予定を削除する', run: async () => {
                if (!await askYes('この予定を削除しますか')) return;
                // どの回かを日付で指定する（`hereEdit` のコメントを参照・依頼 754）。
                const d = dayOfEl(item.el);
                const one = calSlots.find((s) => s.kind === 'here' && s.path === item.at && s.day === d);
                const got = await window.amber.cal(['drop', item.at, one ? one.first : '']);
                if (!got || got.error) { say('削除できません: ' + (got?.error || '応答がありません')); return; }
                await drawCal();
            } });
        } else if (item.at) {
            rows.push({ name: 'ノートを開く', run: () => calEditItem(item) });
        } else {
            rows.push({ name: item.kind === 'team' ? 'チームの予定（参照のみ）' : '外部の予定（参照のみ）', dim: true });
        }
    }
    const day = spot ? spot.day : calDay;
    const when = spot && spot.at ? dayName(day) + ' ' + spot.at : dayName(day);
    rows.push({ name: when + ' に予定を追加', sep: rows.length > 0, run: () => { calDay = day; return calAdd(day, spot && spot.at ? spot.at : undefined); } });
    popMenu(rows, at);
});

// 表示の設定（依頼 494）。どの予定表を表示するか・土日を表示するか

/// **招待された側の amber が、グループカレンダーを見つける**（依頼 538・`findGroupCal`）。
///
/// 作成した端末は名前を保存しているが、**招待された人の amber はグループカレンダーを知らない**。
/// カレンダーは端末の予定表に同期されるが、amber からは「ほかの予定表」と
/// 区別できず、絞り込みも色分けも表示されないため。
///
/// 名前は `ambər グループ` と決まっているので、**端末の予定表にその名前が
/// あれば見つけられる**。ノートの共有で決めた「受け取る側は自動で見つける」
/// と同じ考え方で、利用者に選ばせない。
///
/// **確認は一度だけ行う。** 断った人に毎回確認しないため。
/// `groupOf` は、保存しておいたグループカレンダーを読む（依頼 731）。
///
/// **招待された側は id を持たない**（作成した人ではないので、Google 側の id を
/// 知らない。`findGroupCal` を参照）。id の無いものを捨てると、招待された側は
/// **起動し直すたびにグループカレンダーが外れ**、「確認済み」（`groupAsked`）が
/// 残るので二度と見つけ直さないため。名前があれば使う。
function groupOf(saved) {
    const g = saved && saved.group;
    if (!g || typeof g.name !== 'string' || !g.name) return null;
    return { id: typeof g.id === 'string' ? g.id : '', name: g.name };
}

async function findGroupCal() {
    // 会社向けのビルドには、グループの機能そのものが無い（依頼 602）。
    if (OFFICE) return;
    if (groupCal || groupAsked || !hereOn) return;
    let names = [];
    try {
        const got = await window.amber.cal(['calendars']);
        names = (got && got.calendars) || [];
    } catch { return; }
    if (!names.includes(GROUP_NAME)) return;
    groupAsked = true;
    window.amber.remember({ groupAsked: true });
    if (!await askYes('「' + GROUP_NAME + '」というカレンダーが見つかりました。\n\n'
        + 'グループカレンダーとして使いますか。\n'
        + 'このカレンダーの予定が、グループの予定として色分けされます。')) return;
    // **id は持たない。** 招待された側は作成した人ではないので、Google 側の id を
    // 知らないため。そのため招待も削除もできない（作成した人の端末から行ってもらう）。
    groupCal = { id: '', name: GROUP_NAME };
    // 使うと決めた直後も「グループ」の予定を表示する（依頼 737）。
    calSide = 'group';
    window.amber.remember({ group: groupCal, calSide });
    await drawCal();
    say('「' + GROUP_NAME + '」をグループカレンダーとして使います');
}

/// この Mac の予定表の一覧を、画面に表示する一行の文言まで作って返す（依頼 705）。
///
/// **文言を作るのは core**（`callist`）である。iPhone 版と同じ文言にするため。古い `amber-cal`
/// は `shelves` を返さないので、その場合は名前だけで作る（取得元の括弧は
/// 表示しない）。**取得できていない情報を表示しないため。**
async function calShelves(got) {
    const shelves = (got && got.shelves)
        || ((got && got.calendars) || []).map((c) => ({ title: c, source: '', writable: true }));
    if (!shelves.length) return [];
    const out = await window.amber.call('callist', { rows: shelves, group: groupCal ? groupCal.name : '' });
    return (out && out.rows) || [];
}

/// 予定表の一覧を返す。この Mac の予定表（無ければ空）・ほかの予定表・チーム・自分のノート。
async function calSources() {
    const out = [{ key: 'me', name: '自分のノート（日付を書いたノート）' }];
    if (hereOn) {
        // **取得元を読んで表示する**（依頼 705）。取得元を表示しないと、iCloud の予定表も
        // Gmail の予定表もこの Mac の中だけの予定表も同じ文言になり、
        // **どれがどのカレンダーか区別できない**ため。
        // 一行の文言を作るのは core（`callist`）で、iPhone 版と同じ文言にする。
        const got = await window.amber.cal(['calendars']);
        for (const r of await calShelves(got)) out.push({ key: r.key, name: r.name });
    }
    for (const a of away) out.push({ key: 'away:' + a.name, name: a.name + '（「カレンダー設定追加」で追加したもの）' }); // iPhone 版と同じ文言（依頼 740）
    for (const w of teamPeople) {
        const key = 'team:' + (w.mail || w.name);
        out.push({ key, name: laneName(key, w.name) + '（チーム）' });
    }
    // 非表示にしているが一覧に無いもの（すでに無い予定表）も表示する。表示しないと、非表示を解除できなくなるため。
    for (const k of calHide) if (!out.some((x) => x.key === k)) out.push({ key: k, name: k.replace(/^[a-z]+:/, '') });
    return out;
}

/// **グループにする予定表を、この Mac の予定表から選ぶ**（依頼 750）。
///
/// 選んだ予定表は `{ id: '', name }` で保存する。招待された側と同じ形で、id が
/// 無いので招待と削除は表示しない（作成した人の端末か Google の画面で行う）。amber が
/// 作成した予定表を選び直したときは、id を残す。**選び直したら、絞り込みを「両方」に
/// 戻す**（iPhone 版と同じ・依頼 707）。前のグループの絞り込みのままだと、新しい
/// グループの予定が隠れるため。
async function pickGroupShelf() {
    const got = await window.amber.cal(['calendars']);
    const shelves = await calShelves(got);
    if (!shelves.length) { say('この Mac の予定表を読めません'); return; }
    const now = groupCal ? groupCal.name : '';
    const pick = await askPick('グループの予定表', [{ name: (now ? '　 ' : '● ') + 'なし', value: '*none' }]
        .concat(shelves.map((r) => ({ name: (r.title === now ? '● ' : '　 ') + r.name, value: r.title }))),
        '選んだ予定表の予定を、グループの予定として色分けします', true);
    if (pick === null) return;
    groupCal = pick === '*none' ? null
        : { id: groupCal && groupCal.name === pick ? groupCal.id : '', name: pick };
    calSide = 'both';
    window.amber.remember({ group: groupCal, calSide });
    say(groupCal ? '「' + pick + '」をグループの予定表にしました' : 'グループの予定表をなしにしました');
}

async function cmdCalSettings() {
    for (;;) {
        const rows = (await calSources()).map((c) => ({
            name: (calHide.includes(c.key) ? '　　' : '✓　') + c.name,
            sub: calHide.includes(c.key) ? '表示していません' : '',
            value: c.key,
        }));
        rows.push({ name: (calWeekend ? '✓　' : '　　') + '土日表示', value: '*weekend', sub: calWeekend ? '' : '月〜金のみ表示しています' });
        rows.push({ name: 'カラー設定：' + (calHereColor ? colorName(calHereColor) : 'リーフ（既定）'), value: '*color', sub: '押下すると選択できます' });
        // **予定表ごとの色**（依頼 711）。初期設定ではこの Mac の予定表の色で
        // 分かれているので、この項目は、利用者が色を変えたいときだけ使う。
        if (hereOn) {
            rows.push({ name: '予定表の色', value: '*shelfcolor',
                sub: 'はじめはこの Mac が持っている色で塗ります。予定そのものに色を指しているものは、そちらが優先されます' });
        }
        // **グループにする予定表を選ぶ**（依頼 750・本人が iPhone 版にそろえると決めた）。
        // amber が作成した「みんなの予定」以外の予定表も、グループにできるようにするため。
        // 会社向けのビルドにはグループの機能が無い（依頼 602）。
        if (hereOn && !OFFICE) {
            rows.push({ name: 'グループの予定表：' + (groupCal ? groupCal.name : 'なし'), value: '*group',
                sub: '選んだ予定表の予定を、グループの予定として扱います' });
        }
        rows.push({ name: '表示する時間帯：' + calFrom + '時 〜 ' + calTill + '時', value: '*hours',
            sub: '「日」「週」「並べて」に表示する時間の幅です。狭くするほど、予定が1件ずつ読みやすくなります' });
        const pick = await askPick('カレンダー表示設定', rows, '押下すると表示・非表示を切り替えます。閉じるまで続けて選択できます', true);
        if (pick === null) break;
        if (pick === '*weekend') { calWeekend = !calWeekend; window.amber.remember({ calWeekend }); continue; }
        if (pick === '*group') { await pickGroupShelf(); continue; }
        if (pick === '*hours') {
            // **開始時刻を選ばせてから、終了時刻を選ばせる。** 両方を一度に選ばせるダイアログは
            // 作らない。選ぶ項目が二つあるダイアログは、押下する前に何が起きるかが
            // 分かりにくいため。終了時刻の選択肢には、開始時刻より後の時刻だけを表示する。
            const hh = (n) => ({ name: n + '時', value: String(n) });
            const a = await askPick('表示する時間帯（開始）', Array.from({ length: 13 }, (_, i) => hh(i))
                .map((r) => (Number(r.value) === calFrom ? { ...r, name: '● ' + r.name } : { ...r, name: '　 ' + r.name })), '', true);
            if (a === null) continue;
            const from = Number(a);
            const b = await askPick('表示する時間帯（終了）',
                Array.from({ length: 24 - from }, (_, i) => hh(from + i + 1))
                    .map((r) => (Number(r.value) === calTill ? { ...r, name: '● ' + r.name } : { ...r, name: '　 ' + r.name })), '', true);
            if (b === null) continue;
            calFrom = from;
            calTill = Number(b);
            window.amber.remember({ calFrom, calTill });
            continue;
        }
        if (pick === '*color') {
            const c = await askPick('カラー設定（個人カレンダーの色）', CAL_COLORS.map(([h, n]) => ({
                name: (h === (calHereColor || '#2f8a52') ? '● ' : '　 ') + n, value: h,
            })), '', true);
            if (c !== null) { calHereColor = c; window.amber.remember({ calHereColor }); paintHereColor(); }
            continue;
        }
        if (pick === '*shelfcolor') {
            // **予定表を選ばせてから、色を選ばせる。** 両方を一度に選ばせない
            // （表示する時間帯と同じ考え方）。
            await refreshShelfColors(true);
            const got = await window.amber.cal(['calendars']);
            const shelves = await calShelves(got);
            if (!shelves.length) { say('この Mac の予定表を読めません'); continue; }
            const which = await askPick('予定表の色（予定表を選択）',
                shelves.map((r) => ({
                    name: r.name, value: r.title,
                    sub: calShelfColors[r.title] ? '選んだ色: ' + colorName(calShelfColors[r.title]) : '',
                })), '押下すると色を選択できます', true);
            if (which === null) continue;
            const now = shelfHex(which);
            const c = await askPick('「' + which + '」の色', CAL_COLORS.map(([h, n]) => ({
                name: (h === now ? '● ' : '　 ') + n, value: h,
            // **この Mac の色に戻す選択肢を残す。** 色を選んだあとに元の色へ
            // 戻せないと、利用者が元の色を復元できなくなるため。
            })).concat([{ name: '　 この Mac の色にもどす', value: '*reset' }]), '', true);
            if (c === null) continue;
            if (c === '*reset') delete calShelfColors[which];
            else calShelfColors[which] = c;
            window.amber.remember({ calShelfColors });
            if (calOn) await drawCal();
            continue;
        }
        calHide = calHide.includes(pick) ? calHide.filter((k) => k !== pick) : calHide.concat(pick);
        window.amber.remember({ calHide });
    }
    if (calOn) await drawCal();
}

// ほかの予定表（依頼 456）

/// 購読している予定表（`[{ url, name }]`）。**この端末の設定（`amber.json`）だけに保存する。**
///
/// アドレスを知っている人は予定をすべて読めるので、API キーと同じに扱うため。
/// ノートにも `.amber/` にも書かない（ノートと `.amber/` はフォルダと一緒に同期・コピーされるため）。
let away = [];
/// 取得した予定（月ごとに保持する。閉じれば破棄する）。
let awaySlots = [];

/// 購読する予定表を一つ追加する。
async function cmdSubscribe() {
    const typed = await askText('カレンダー設定追加', '',
        'Google カレンダーなら「設定 → カレンダーの統合 → 非公開 URL（iCal 形式）」');
    if (typed === null || !typed.trim()) return;
    // **`webcal://` も受け付ける**（依頼 725）。iCloud の公開カレンダーの共有リンクは
    // この形式のため。URL の変換は core だけが行う（iPhone 版も同じ関数に問い合わせる）。
    const url = (await window.amber.call('icsurl', { url: typed })).url;
    say('取得しています');
    const got = await window.amber.fetchPage(url.trim(), 'calendar');
    if (!got || got.error) { say('インポートできません: ' + (got?.error || '応答がありません')); return; }
    let name = '';
    try {
        const out = await window.amber.call('ics', {
            text: got.html, year: 2026, month: 1,
        });
        name = out.name || '';
    } catch (e) {
        say('予定表ではないようです: ' + why(e));
        return;
    }
    away = away.filter((a) => a.url !== url.trim());
    away.push({ url: url.trim(), name: name || readableUrl(url.trim()).slice(0, 40) });
    window.amber.remember({ away });
    say('「' + (name || '外部の予定表') + '」を追加しました');
    if (!el('cal').hidden) await drawCal();
}

/// 購読している予定表の一覧を表示し、選んだ予定表の購読をやめる。
async function cmdUnsubscribe() {
    if (!away.length) { say('読んでいる予定表はありません'); return; }
    const pick = await askPick('カレンダー設定解除',
        away.map((a) => ({ name: a.name, sub: readableUrl(a.url).slice(0, 60), value: a.url })),
        '選ぶと、カレンダーの同期が止まります（同期先の予定表は何も変わりません）', true);
    if (pick === null) return;
    away = away.filter((a) => a.url !== pick);
    window.amber.remember({ away });
    say('読むのをやめました');
    if (!el('cal').hidden) await drawCal();
}

/// その月の予定を、購読している予定表から取得する。
///
/// **一つを取得できなくても、ほかの予定表の予定は表示する。** 一つの取得先の障害で
/// すべての予定が表示されなくなると、カレンダーとして使えないため。
async function awayFor(y, m) {
    const out = [];
    for (const a of away) {
        try {
            const got = await window.amber.fetchPage(a.url, 'calendar');
            if (!got || got.error) continue;
            const rows = await window.amber.call('ics', { text: got.html, year: y, month: m });
            for (const r of rows.days || []) out.push({ ...r, from: a.name });
        } catch { /* 取得できなかった予定表は飛ばす */ }
    }
    return out;
}


/// この環境の予定表（`here`）を使えるかどうかを保持する。**許可を確認したかどうか**も保持する。
/// 拒否されたあとに毎回確認し直すと、利用者の操作を毎回妨げるため。
let hereOn = null;

/// 予定表の許可を確認する。**カレンダーを開いたときに一度だけ**確認する。
/// 起動した直後に確認すると、利用者は何のための許可か分からないまま拒否するため。
///
/// **保持するのは「許可された」場合だけ**（依頼 733）。
/// 拒否された結果まで保持すると、あとで「システム設定」で許可しても、
/// 再起動するまで Mac の予定表を読み込まないため。
/// 一度拒否された権限は OS が確認画面を出さずにすぐ答えるので、確認し直しても操作の妨げにならない。
async function hereAsk() {
    if (hereOn === true) return true;
    const got = await window.amber.cal(['ask']);
    hereOn = !!(got && got.ok);
    return hereOn;
}

/// Mac の予定表から、ひと月分の予定を取得する。
/// **読み込めない場合も、ほかの予定は表示する**（外部の予定表と同じ扱い）。
async function hereFor(y, m) {
    if (!hereOn) return [];
    const got = await window.amber.cal(['month', y, m]);
    if (!got || got.error) return [];
    return hereSlots(got.days || [], y, m);
}

/// Mac の予定表を読み込む補助プログラムが返した予定（1件1行）を、日ごとの予定に変換する（依頼 718）。
///
/// **日ごとに並べる処理は core が行う**（`calspread`）。
/// ノートの予定と同じ決まりで並べ、二日目以降は時刻を付けないためである。
/// これにより、時刻つきで日をまたぐ予定も、すべての日に表示される。
///
/// **メモ欄（`notes`）と終了時刻（`to`）を捨てない。**
/// `readCalTags` はメモ欄の無い予定を読み飛ばすので、メモ欄を捨てると、
/// メモ欄に書いた色とタグが Mac の予定表の予定に反映されないため。
/// 終了時刻を捨てると、週と日の表で予定の長さを表示できないため。
async function hereSlots(rows, y, m) {
    const pad = (n) => String(n).padStart(2, '0');
    const from = y + '-' + pad(m) + '-01';
    const to = y + '-' + pad(m) + '-' + pad(new Date(y, m, 0).getDate());
    const events = rows.map((r) => ({
        start: r.day, at: r.at || '', end: r.end || r.day, endAt: r.to || '', allDay: !!r.allDay,
    }));
    let got;
    try { got = await ask('calspread', { from, to, events }); } catch { return []; }
    return (got.slots || []).map((s) => {
        const r = rows[s.i];
        // 週と日の表で描く終わりの時刻は core が決める（`month::slot_end`・依頼 807）。
        // 日をまたぐ予定の始まりの日は、その日の終わり（`24:00`）まで描く。
        return {
            day: s.day, at: s.at || null, to: s.to || null, title: r.title,
            // **パスの代わりに、OS が付けた予定の識別子を保持する。** 予定を修正する際に必要なため。
            path: r.id, kind: 'here', place: r.place, from: r.from, notes: r.notes || '',
            // **予定そのものの開始と終了を保持する**（依頼 754）。
            // 修正の画面に入力する値であり、繰り返しの予定のどの回かを補助プログラムに伝える日（`first`）でもあるため。
            // 表示する日（`day`）は、日をまたぐ予定では二日目・三日目の日付になる。
            first: r.day, firstAt: r.at || '', last: r.end || r.day, lastAt: r.to || '',
            allDay: !!r.allDay,
        };
    });
}

// デスクトップ版ができること、ひとつの表

/// **コマンドパレットも ⋯ のメニューも、この表を参照する。**
///
/// 二か所に書くと、片方にだけ追加された命令ができ、一方のメニューに命令が無い状態になるため。
/// `need` は命令の実行に必要なもので、`note` は開いているノート、`root` は
/// 保存場所（常にある）を表す。`menu` が真なら、⋯ のメニューにも表示する。
/// **合言葉。** 利用者がこの語を入力するまで、チームの予定表の2行はどこにも表示しない
/// （依頼 473）。日本語の語にしないのは、変換の途中で偶然表示されないようにするためである。
/// つまり、この命令は入力しようと決めた人だけが使う。
const TEAM_WORD = 'csv';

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

const CMDS = [
    { id: 'new', name: '新しいノート', key: '⌘N', run: () => cmdNewNote() },
    { id: 'tmpl', name: 'テンプレートから新しいノート', sub: '「' + TEMPLATES + '」フォルダの中身',
      run: cmdTemplate },
    // 外部の Web のページを取得するため、会社向けのビルドでは表示しない（`net`）。
    { id: 'clip', name: 'Web からインポート', sub: 'URL を渡すと、一件のノートに', net: true, run: cmdClip },
    { id: 'outside', name: 'ほかの場所のノートを開く', key: '⌘O', app: true,
      run: cmdOpenOutside },
    // **`⌘S` は「現状バージョン保存」に割り当てている**（処理する関数はキーの捕捉の段階にある）。
    // ここにも同じキーを書くと、一覧に二つ並び、どちらが実行されるのかを
    // 画面で示せないため。通常は入力すると自動で保存される。
    { id: 'save', name: '保存', sub: '入力すると自動でも保存されます', need: 'note', run: () => save() },
    { id: 'read', name: '表示 / コードを入れ替え', key: '⌘E', need: 'note', run: () => toggleRead() },
    { id: 'split', name: '並べて表示', key: '⌘P', need: 'note', run: () => toggleSplit() },
    // **⚙ のメニューにも表示する。** キー（`⌘/`）を覚えていない人が、
    // 左の列を畳む手段をほかに持たないため。Inkdrop もメニューに並べている。
    { id: 'rail', name: '左の列を折りたたむ', key: '⌘/', app: true, run: () => toggleRail() },
    { id: 'list', name: '一覧を折りたたむ', key: '⌘⌥/', app: true, run: () => toggleList() },
    { id: 'find', name: 'ノートを探す', key: '⌘F', run: () => openFind() },
    // **絞り込みは、命令ではなくなった。** タグ・フォルダ・期間の3つは、
    // 一覧の上部に絞り込みのボタンとして常に表示している。
    // 命令の表から呼ぶものが別にあると、同じ操作の入口が二つになるため。
    // カレンダーは **⚙ のメニューには表示しない**（本人の指定）。左の列にカレンダーがあるため。表には残す。
    { id: 'cal', name: 'カレンダー', sub: '予定と、その日のノートを 1 つで', run: cmdCalendar },
    { id: 'sub', name: 'カレンダー設定追加', sub: 'iCal の URL を読みます（Google カレンダーなど）',
      app: true, net: true, run: cmdSubscribe },
    { id: 'unsub', name: 'カレンダー設定解除', app: true, net: true, run: cmdUnsubscribe },
    { id: 'calset', name: 'カレンダー表示設定', sub: 'どの予定表を出すか・土日を出すか', app: true, run: cmdCalSettings },
    // **合言葉を入力するまで、どこにも表示しない**（依頼 473）。
    //
    // 会社の Outlook は外部から読める形式を提供しないので、別のアプリが
    // 書き出した CSV を読む（依頼 471）。amber は CSV を読むだけで、取得も書き戻しもしない。
    // ただし、初めて amber を使う人にこの2行が表示されると、何の機能か分からず戸惑うため。
    //
    // 表示する方法: 「何をしますか」（⌘⇧P）で `csv` と入力する。合言葉は
    // `TEAM_WORD` の1行で定義しているので、変更する場合はそこを変える。
    { id: 'team', name: 'チームの予定表を読む（CSV）', word: TEAM_WORD,
      sub: 'ほかのアプリが書き出した予定表を、人ごとに並べます', run: cmdTeam },
    { id: 'teamoff', name: 'チームの予定表を読むのをやめる', word: TEAM_WORD,
      run: cmdTeamOff },
    { id: 'when', name: '期間で絞る', run: () => openDrawer('when') },

    // このノートに対する操作（⋯ のメニューと、ノートの右クリック）
    { id: 'star', name: 'ブックマークに登録する', key: '⌘D', need: 'note', menu: true, run: cmdStar },
    { id: 'tags', name: 'タグ設定', need: 'note', menu: true, run: cmdTags },
    // **ほかの人から受け取った共有フォルダのノートには、「移動」と「共有をやめる」を表示しない**（RQ-F-SYN-23）。
    // 移動した時点で相手から見えなくなるためである。core の `move` も断る。
    { id: 'move', name: 'フォルダへ移動', need: 'mine', menu: true, run: cmdMove },
    { id: 'toshare', name: 'グループと共有する', need: 'mine', menu: true, net: true, run: cmdToShare },
    // **「通知設定」はメニューに表示しない。** 上部のバーのベルのアイコンを押下すると、同じダイアログが表示される。
    // 同じ操作の入口が二つあると、片方を修正したときにもう片方が
    // 古いまま残るため。表には残す（⌘⇧P から名前で検索できる）。
    { id: 'remind', name: '通知設定', need: 'note', run: cmdRemind },
    { id: 'dup', name: '複製', sub: '同じ中身のノートをもう一つ', need: 'note', menu: true,
      run: cmdDup },
    { id: 'totmpl', name: 'このノートをテンプレートにする', sub: '「' + TEMPLATES + '」フォルダへコピーします',
      need: 'note', menu: true, run: cmdToTemplate },
    { id: 'export', name: 'エクスポート', need: 'note', menu: true, run: cmdExport },
    // **タイトルの右クリックにしか無かった4つの命令を、ここに置く**（依頼 612・本人「どちらも同じ
    // ポップアップにできる？」）。命令の表に置くと、
    // 一覧の右クリックからも ⋯ からも ⌘⇧P からも同じ命令が表示されるため。
    { id: 'rename', name: 'タイトルを直す', need: 'note', menu: true, run: renameTitle },
    { id: 'copyname', name: 'ファイル名をコピー', need: 'note', menu: true,
      run: () => copyText(baseOf(state.open.path), 'ファイル名') },
    { id: 'copypath', name: '場所をコピー', need: 'note', menu: true,
      run: () => copyText(state.open.path, '保存場所') },
    { id: 'reveal', name: MAC ? 'Finder で表示' : 'エクスプローラーで表示',
      need: 'note', menu: true, run: () => revealAt(state.open.path) },
    // **目次と拡大は、ノートのメニューに名前で表示する。** ☰ と ⤢ の記号だけでは、
    // どちらが目次でどちらが拡大かを、押下するまで判断できないため。
    { id: 'toc', name: '目次', key: '⌘⇧O', need: 'note', menu: true, run: () => toggleToc() },
    { id: 'closetab', name: 'このタブを閉じる', need: 'note', menu: true,
      run: () => closeTab(showing) },
    { id: 'zen', name: 'ノートだけを大きく', key: 'F12', need: 'note', menu: true, run: () => setZen(!zen) },
    { id: 'delete', name: BIN + 'へ入れる', need: 'note', menu: true, sep: true, run: cmdDelete },

    // amber 全体に対する操作（⚙ のメニュー）
    // **`⌘⇧/` は「ショートカット一覧」に割り当てる。** メニューに表示したキーには、
    // 必ずそれを処理する関数が必要である。処理する関数が無いと、
    // メニューに書いたキーと実際の動作が一致しないため。
    { id: 'keys', name: 'ショートカット一覧', key: '⌘⇧/', app: true, run: cmdKeys },
    { id: 'syntax', name: 'マークダウンの書き方', app: true, run: cmdSyntax },
    { id: 'theme', name: 'テーマ', app: true, run: cmdTheme },
    { id: 'autosave', name: '自動保存', app: true, run: cmdAutoSave },
    { id: 'vim', name: 'vimモード', app: true, run: cmdVim },
    { id: 'lineno', name: '行番号', app: true, run: cmdLineNo },
    // ノートの取り込みと書き出し
    // **入れる三つを、並べて置く。** 同じ操作（ノートを取り込む）は同じ場所に並べる。
    // 「サンプルのノートを入れる」だけを列の下に離して置くと、
    // 利用者は「amber について」の下まで探さないため。
    // 「インポート」はエクスポートと対になる語として本人が決めた。
    { id: 'bring', name: 'インポート', sub: 'ほかの .md をノートに', app: true, sep: true, run: cmdBring },
    // **OneNote の取り込みは「インポート」の隣に置く**（依頼 621・本人が配置を確認した）。
    // 会社向けのビルドにも表示する。ネットワークに接続せず、手元の `.onepkg` を読むだけのため。
    { id: 'onenote', name: 'OneNote を取り込む', sub: 'OneNote が書き出した .onepkg / .one から取り込みます', app: true, run: cmdOneNote },
    { id: 'welcome', name: 'サンプルのノートを入れる', app: true, run: cmdWelcome },
    { id: 'spare', name: '使われていない画像', app: true,
      sub: 'どのノートも使っていない画像を、選んで' + BIN + 'へ', run: cmdSpare },
    { id: 'backup', name: 'バックアップ', app: true, run: cmdBackup },
    { id: 'restore', name: 'バックアップから戻す', app: true, run: cmdRestore },
    // **保存ディレクトリの追加・変更・削除と同期先の設定を、一つの入口で行う**（依頼 511・本人「保存
    // ディレクトリを追加・変更・削除っていう表現で全部できるようにしない？」）。
    { id: 'places', name: '保存ディレクトリの追加・変更・削除', app: true, run: cmdPlaces },
    // **はじめの案内を、もう一度表示する入口**（依頼 656）。
    // はじめの案内は初回に一度だけ表示し、「次へ」を押下すると先へ進む作りである。
    // 読まずに進めた人が、あとで読み直せるようにするため。
    { id: 'tour', name: 'はじめの案内', sub: 'amber の使いかたを、もう一度見る',
      app: true, run: () => startTour(true) },
    // **作成する操作があるなら、削除する操作も用意する**（依頼 535）。置き場所は ⚙ のメニューとする。
    // めったに使わず、元に戻せない操作なので、毎日使うボタンの隣には置かないため。
    { id: 'groupdrop', name: 'グループカレンダーを削除する', app: true, need: 'group', net: true, run: cmdDropGroup },
    { id: 'sync', name: '同期', app: true, net: true, sub: '同期していません', run: cmdSync },
    { id: 'refresh', name: '読み直す', key: 'F5', app: true, sub: 'フォルダをもう一度読みます', run: cmdRefresh },
    { id: 'all', name: 'コマンド一覧', key: '⌘⇧P', app: true, sep: true, run: () => palette() },
    { id: 'about', name: 'ambər について', app: true, run: cmdAbout },
    // ノートのロック（依頼 629）。**置き場所はノートのメニューとする。**
    // 開いているノートに対する操作なので、⚙（amber 全体の設定）には置かないため。
    { id: 'lock', name: 'このノートをロックする', sub: 'うっかり書き換えないように',
      need: 'note', menu: true, run: () => cmdLock(true) },
    { id: 'unlock', name: 'このノートのロックをやめる', need: 'note', menu: true, run: () => cmdLock(false) },
    { id: 'history', name: '過去バージョン', need: 'note', menu: true, run: () => cmdHistory() },
    { id: 'keepnow', name: 'いまのバージョンを保護', key: '⌘S', need: 'note', menu: true, run: cmdKeepNow },
    // **`back` / `fwd` は上の「前に見たノート」で使っている。** 同じ id を
    // 二つ置くと、コマンドパレットで選択したときに、先に見つかったほうが実行されるため。
    { id: 'undo', name: '一つ戻す', key: '⌘Z', need: 'note', run: () => stepBack(false) },
    { id: 'redo', name: 'やり直す', key: '⌘⇧Z', need: 'note', run: () => stepBack(true) },

    // 表には必要だが、メニューには表示しないもの
    { id: 'mkbook', name: '新しいフォルダを作る', run: () => cmdMkBook() },
    { id: 'color', name: 'フォルダに色をつける', sub: 'フォルダを右クリックでも', run: () => cmdColor() },
    { id: 'tablist', name: '開いているノートの一覧', sub: 'タブが多いときに、名前で選ぶ', run: () => cmdTabList() },
    { id: 'bigger', name: '文字を大きく', key: '⌘+', run: () => setFont(fontStep + 1) },
    { id: 'smaller', name: '文字を小さく', key: '⌘−', run: () => setFont(fontStep - 1) },
    { id: 'font0', name: '文字の大きさを戻す', key: '⌘0', run: () => setFont(0) },
];

/// 命令の表にも、書式のボタンの列にも表示しないキー操作。**この一覧にしか書いていないキー。**
///
/// 一覧を上下する ↑↓ や、表の中の Tab は、利用者が押下してみるまで分からない。
/// 覚えなくても使えるようにするには、まず**どこかに書いてある**必要があるため。
const LOOSE_KEYS = [
    ['一覧を上下する', '↑ ↓ / J K', '一覧を見ているとき'],
    ['そのノートを開いて入力する', 'Enter', '一覧を見ているとき'],
    [BIN + 'へ入れる', 'Delete', '選んでいるノートを（確認してから）'],
    ['ノートを探す', '/', '一覧を見ているとき'],
    ['閉じる・やめる', 'Esc', 'ポップアップ・ツール・大きい画面から'],
    ['次のマスへ', 'Tab', '表の中で（' + keyText('⇧Tab') + ' で前へ、最後で押すと行が増える）'],
];

/// ショートカットの一覧（⌘⇧/）を表示する。**一覧で検索できれば、キーを覚える必要はない。**
///
/// キーは書式のボタンの列の吹き出しと ⋯ のメニューに分かれて書いてあり、
/// **すべてを一度に確認できる場所が無いため**、この一覧に集める。
/// 一覧で選択した命令はその場で実行する。参照のみの一覧にすると、
/// 利用者が一覧を見ながらキーを入力し直すことになるため。
async function cmdKeys() {
    const rows = [];
    const put = (name, key, sub, run) => rows.push({ name, key, sub, run });

    rows.push({ name: '書く道具（記号）', sub: '「表示」と「コード」の両方で使えます', head: true });
    for (const [name, key, run] of MARKS.flat()) {
        if (name === '|' || !run) continue;
        // 見出しだけは、キーとボタンで動作が異なる。キーは1回の入力でその深さの見出しにし、
        // ボタンは押下するたびに深くする。そのため、一覧には両方の動作を書く。
        if (name === '見出し') { put(name, '⌘1 ⌘2 ⌘3 ⌘4', '一回でその深さに（下のボタンは押すたび深く）', run); continue; }
        put(name, key || '', key ? '' : '下のボタンから', run);
    }
    put('マークダウンの書き方', '', '記号そのものを見る', cmdSyntax);

    rows.push({ name: 'デスクトップ版の操作', sub: 'どこで入力していても使えます', head: true });
    for (const c of CMDS) {
        if (!c.key || !canRun(c)) continue;
        put(c.name, keyText(c.key), '', () => c.run());
    }

    rows.push({ name: 'その他', head: true });
    for (const [name, key, sub] of LOOSE_KEYS) put(name, key, sub);

    const pick = await askPick('ショートカット一覧',
        rows.map((r, n) => ({ name: r.name, sub: r.sub || '', key: keyText(r.key), head: r.head, value: n })),
        '選ぶと、その場で動きます');
    if (pick === null) return;
    const hit = rows[pick];
    if (hit && hit.run) await hit.run();
}

const canRun = (c) => (c.need !== 'note' || !!state.open)
    && (c.need !== 'mine' || !!(state.open && !state.open.received))
    // グループを持っていない人には「削除」を表示しない（依頼 535）。
    // 「削除」はグループの作成者だけが実行できる。招待された人は削除できない。
    && (c.need !== 'group' || !!(groupCal && groupCal.id))
    // **会社向けのビルドでは、外部へデータを送る命令を一つも表示しない。**
    // 表（⌘⇧P）からも除く。名前で検索できると、機能を閉じたことにならないため。
    && !(OFFICE && c.net);

/// コマンドパレット（⌘⇧P）を表示する。**名前で検索できれば、覚える必要はない。**
///
/// **命令だけを表示するのではない**（依頼 414）。コマンドパレットを開く人は、
/// 命令よりも移動先（ノート・フォルダ・タグ・いま開いているノートの見出し）を
/// 探していることが多い。名前を入力するとすべてがここに表示される形が、
/// 利用者が覚えることがいちばん少ないため（Inkdrop も VS Code も同じ形である）。
///
/// **すべての種類を一つの一覧に混ぜる。** 種類ごとに別の画面を割り当てると、
/// 利用者は入力する前に「どの画面で探すか」を判断する必要があるため。
/// 入力した文字がどの項目に一致するかは、amber が判定すればよい。
///
/// **並びは、いま見ているものに近い順とする。** 命令 → いま開いているノートの見出し →
/// ノート → フォルダ → タグの順に並べる。見出しを上に置くのは、いま見ているノートの中の
/// 項目であるため。近い項目が画面の下にあると、利用者の目に入らないため。
async function palette() {
    const rows = [];
    const head = (name, sub) => rows.push({ name, sub, head: true });

    head('コマンド');
    // カレンダーは左の列のいちばん上にあるため、ここには表示しない（本人の指定）。
    for (const c of CMDS.filter((c) => canRun(c) && c.id !== 'cal')) {
        rows.push({
            name: c.name, key: keyText(c.key), run: () => c.run(),
            // 合言葉のある項目は、利用者が合言葉を入力するまで表示しない（依頼 473）。
            word: c.word,
        });
    }

    // 「このノートの見出し」と「ノートを開く」の区分は表示しない（本人の指定）。
    // 見出しは目次（⌘⇧O）で、ノートは一覧の検索欄で探せるため。

    const go = (kind, what) => () => {
        state.dest = { kind, what };
        drawRail();
        drawList();
    };
    if (state.books.length) {
        head('フォルダを開く');
        for (const b of state.books) {
            rows.push({
                name: b,
                sub: state.notes.filter((x) => x.book === b || x.book.startsWith(b + '/')).length + ' 件',
                run: go('book', b),
            });
        }
    }
    const tags = tagsOf(state.notes);
    if (tags.length) {
        head('タグで絞り込む');
        for (const [t, c] of tags) rows.push({ name: t, sub: c + ' 件', run: go('tag', t) });
    }

    const pick = await askPick('何をしますか',
        rows.map((r, n) => ({
            name: r.name, sub: r.sub || '', key: r.key || '', head: r.head,
            word: r.word, value: n,
        })),
        '↑↓ で選び、Enter で決定');
    if (pick === null) return;
    const hit = rows[pick];
    if (hit && hit.run) await hit.run();
}

/// ⋯ のメニューを表示する。**コマンドパレットと同じ表のうち、ノートに関わる命令だけを表示する。**
/// `which` が `app` なら設定のメニュー、初期設定ではノートのメニューを表示する。
///
/// **「見た目」をノートの右クリックのメニューに表示しない。** ノートを右クリックした人が
/// 求めているのは「このノートに対する操作」で、アプリの色ではないため。
function openMenu(at, which) {
    const key = which === 'app' ? 'app' : 'menu';
    const items = CMDS.filter((c) => c[key] && canRun(c)).map((c) => {
        // **現在の設定値を、押下する前に表示する。**
        // **「いま:」とは書かない。** メニューに表示する値は、これから選択する値ではなく
        // **現在の値**だけである。一行ごとに同じ文字を読ませる必要が無いため。
        // 有効・無効は「オン / オフ」でそろえる。片方だけ「出している」のような
        // 言い方をすると、同じ形の設定に二通りの言い方ができるため。
        if (c.id === 'theme') return { ...c, sub: themeName() };
        if (c.id === 'vim') return { ...c, sub: vimOn ? 'オン' : 'オフ' };
        if (c.id === 'lineno') return { ...c, sub: lineNo ? 'オン' : 'オフ' };
        if (c.id === 'rail') return { ...c, name: railOff ? '左の列を表示する' : '左の列を折りたたむ' };
        if (c.id === 'list') return { ...c, name: listOff ? '一覧を表示する' : '一覧を折りたたむ' };
        if (c.id === 'autosave') return { ...c, sub: autoSave ? 'オン：入力すると保存されます' : 'オフ：「保存」を押下したときに保存されます' };
        if (c.id === 'places') {
            return { ...c, sub: manyPlaces() ? state.places.map((p) => p.name).join('・') : shortPath(state.root) };
        }
        if (c.id === 'sync') return { ...c, sub: syncLabel() };
        if (c.id === 'toshare') {
            if (state.open && state.open.shared) {
                // **押下する前に、ノートをどこへ戻すかを表示する。** 「いちばん上へ」と
                // 表示しておいて別のフォルダへ移すと、利用者に知らせずに移動したことになるため。
                const home = homeOf(state.open);
                return { ...c, name: 'グループとの共有をやめる',
                    sub: home ? '「' + home.split('/').pop() + '」へ戻します' : 'いちばん上へ戻します' };
            }
            const to = state.shares[0];
            return { ...c, sub: to
                // **共有のフォルダが無ければ作成する。** 「共有する」を押下した人に、
                // その前に「フォルダを作る」を押下させないため。
                ? '「' + (to.at.split('/').pop() || 'すべて') + '」へ移します'
                : '「グループ」というフォルダを作って、そこへ移します' };
        }
        return c;
    });
    // 区切り線は**`sep` の付いた命令の手前**に置く。「最後の一つの前」に置くと、
    // 命令を追加したときに区切り線の位置が意図せず変わるため。
    popMenu(items, at);
}

/// メニューを表示する。**メニューの描画と配置は、この関数だけで行う。**
///
/// ⋯ のメニュー・左の列の右クリック・色のメニューが、それぞれ同じ処理を持つと、
/// 画面の外へはみ出さないための修正を一か所に入れても、残りが古いままになるため。
/// 右クリックのメニューは十か所あるので、処理を一つにまとめる。
///
/// `items` は `{ name, sub, key, sep, dim, html, run }` の並び。`at` は
/// 押下した位置（`{x, y}`）か、ボタンの四角（`{right, bottom}`。右端にそろえる）。
function popMenu(items, at) {
    const box = el('more');
    const rows = items.filter(Boolean);
    if (!rows.length) return;
    box.innerHTML = rows.map((c, n) =>
        (c.sep ? '<div class="sep"></div>' : '')
        + '<button data-n="' + n + '"' + (c.dim ? ' disabled' : '') + '>'
        + (c.html || escapeHtml(c.name))
        + (c.sub ? '<span class="sub">' + escapeHtml(c.sub) + '</span>' : '')
        + (c.key ? '<span class="k">' + escapeHtml(keyText(c.key)) + '</span>' : '')
        + '</button>').join('');
    for (const b of box.querySelectorAll('button')) {
        b.onclick = async () => {
            closeMenu();
            const c = rows[Number(b.dataset.n)];
            if (c && c.run) await c.run();
        };
    }
    box.hidden = false;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    // メニューは、ボタンの右端にそろえるか、押下した位置に置く。どちらの場合も**画面の外へは
    // 出さない。** 下に収まらない場合は、押下した位置の上に表示する。
    const x = at.right !== undefined ? at.right - w : at.x;
    const y = at.bottom !== undefined ? at.bottom + 6 : at.y + 4;
    box.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px';
    box.style.top = (y + h > innerHeight - 8 ? Math.max(8, y - h - 10) : y) + 'px';
    setTimeout(() => document.addEventListener('mousedown', closeMenuOnce, { once: true }), 0);
}

function closeMenu() { el('more').hidden = true; }
function closeMenuOnce(e) { if (!el('more').contains(e.target)) closeMenu(); }

// 目次

let tocOn = false;
let tocTimer = null;

function toggleToc() {
    tocOn = !tocOn;
    window.amber.remember({ tocOn });
    applyView();
    if (tocOn) drawToc();
}

/// 目次に見出しを並べる。
///
/// **どの行が見出しかは core が判定する**（`note::blocks`）。
/// デスクトップ版が `#` を数えて判定すると、`#仕事` というタグの行が目次に表示されるため
/// （見出しかタグかは `#` のあとの空白の有無で決まる）。
/// 行番号も core が返すので、移動先の行をデスクトップ版で数え直す必要はない。
async function drawToc() {
    if (!tocOn || !state.open || !editor) return;
    let heads;
    try {
        heads = ((await ask('blocks', { text: whole() })).blocks || [])
            .filter((b) => b.kind === 'heading');
    } catch {
        return;
    }
    const box = el('toc');
    if (!heads.length) {
        box.innerHTML = '<div class="none">見出しがありません</div>';
        return;
    }
    box.innerHTML = heads.map((h, n) =>
        '<button class="h" data-l="' + h.level + '" data-n="' + n + '">'
        + escapeHtml(h.text) + '</button>').join('');
    for (const b of box.querySelectorAll('.h')) {
        b.onclick = () => gotoHead(heads[Number(b.dataset.n)]);
        b.oncontextmenu = (e) => {
            e.preventDefault();
            const h = heads[Number(b.dataset.n)];
            popMenu([
                { name: 'ここへ飛ぶ', run: () => gotoHead(h) },
                { name: '見出しをコピー', run: () => copyText(h.text, '見出し') },
            ], { x: e.clientX, y: e.clientY });
        };
    }
}

/// 見出しへ移動する。コード画面ならその行へ、表示画面ならその見出しへ移動する。
function gotoHead(h) {
    if (view !== 'read' && editor) {
        // core の行番号は front matter を含むファイルの行番号である。エディタは本文だけを
        // 保持しているので、front matter の行数を引く。
        const cut = state.head ? state.head.split('\n').length - 1 : 0;
        const line = Math.max(h.line - cut, 0) + 1;
        editor.revealLineNearTop(line);
        editor.setPosition({ lineNumber: line, column: 1 });
        editor.focus();
    }
    if (view !== 'write') {
        const want = h.text.trim();
        for (const el2 of el('read').querySelectorAll('h1,h2,h3,h4,h5,h6')) {
            if (el2.textContent.trim() === want) {
                el2.scrollIntoView({ behavior: 'smooth', block: 'start' });
                break;
            }
        }
    }
}

// 色

/// 選択できるテーマの一覧。3つ目の値は「暗い配色か」で、`null` は OS の設定に従う。
///
/// **利用者が名前で選択したテーマは、選択したとおりに表示する。** 「ayu-dark にしたのに昼は
/// 明るい」では、選択した意味が無いため。初期設定（空）だけが OS の設定に従う。
/// **cian と同じ配色を、同じ順で並べる**（依頼 495・本人「全テーマを全く同一に」）。
/// 琥珀の3つは amber 独自の配色なので先頭に置く。そのあとに cian のデスクトップ版の
/// 3つの配色（白磁・陰翳・端末譲り）と、cian-tui の18の配色を並べる。配色の表は
/// `palettes.js` にある（cian からのコピーで、内容が古くなると `themes-test` が失敗する）。
const THEMES = [
    ['', '琥珀（OS に合わせる）', null],
    ['amber-light', '琥珀（明るい）', false],
    ['amber-dark', '琥珀（暗い）', true],
    ['hakuji', '白磁', false],
    ['inei', '陰翳', true],
    ['terminal', '端末譲り', true],
    ...CIAN_PALETTES.map((p) => [p.name, p.name, !lightColor(p.bg)]),
];
let theme = '';

/// amber のデスクトップ版が使う15の CSS 変数。cian の色からの変換は `palettes.js` の
/// `amberVarsOf` が行う（iPhone 版も同じ計算で `Palettes.swift` を生成する）。
const THEME_VARS = ['--amber', '--amber-soft', '--amber-deep', '--bg', '--rail', '--list', '--paper',
    '--line', '--line-2', '--ink', '--ink-2', '--ink-3', '--sel', '--hover', '--brand-s'];
const themeVars = (name) => amberVarsOf(name);

/// 現在の配色が暗いかどうかを返す。**Monaco と mermaid にも同じ結果を渡す。**
/// 別々に判定すると、テーマを変更したときにエディタだけが前の明暗のまま残るため。
function isDark() {
    const t = THEMES.find(([k]) => k === theme);
    return t && t[2] !== null ? t[2] : matchMedia('(prefers-color-scheme: dark)').matches;
}

function setTheme(name) {
    theme = name || '';
    const root = document.documentElement;
    for (const k of THEME_VARS) root.style.removeProperty(k);
    root.style.removeProperty('color-scheme');
    const got = theme ? themeVars(theme) : null;
    if (got) {
        // cian の配色は、CSS 変数を直接設定する（琥珀の3つは `index.html` の `data-theme` で切り替える）。
        root.dataset.theme = 'cian';
        for (const [k, v] of Object.entries(got.vars)) root.style.setProperty(k, v);
        root.style.setProperty('color-scheme', got.light ? 'light' : 'dark');
    } else if (theme) {
        root.dataset.theme = theme;
    } else {
        delete root.dataset.theme;
    }
    window.amber.remember({ theme });
    if (window.monaco && editor) monaco.editor.setTheme(isDark() ? 'vs-dark' : 'vs');
    if (Mermaid) {
        Mermaid.initialize(mermaidOpts());
        // 図は初期化し直しただけでは色が変わらないため、描き直す。
        if (view !== 'write') drawRead();
    }
}

/// 現在のテーマの名前を返す。メニューに表示するため。
function themeName() {
    const t = THEMES.find(([k]) => k === theme);
    return t ? t[1] : '琥珀';
}
/// 保存した設定に表に無いテーマ名が残っている場合（削除した配色）は、琥珀に戻す。
function knownTheme(name) {
    return THEMES.some(([k]) => k === name) ? name : '';
}

async function cmdTheme() {
    const at = await askPick('テーマ', THEMES.map(([k, n]) => ({
        name: n, sub: k === theme ? '● いま' : '', value: k,
    })), '琥珀は amber 独自の配色です');
    if (at === null) return;
    setTheme(at);
}

// 左の列の作成と削除

/// 左の列の区分の見出しに「＋」を添える。
///
/// フォルダもブックマークも階層を作れ、タグもノートに付ければ増える。
/// ただし、そのことを示す場所が画面に無いと、利用者にとっては機能が無いのと同じであるため。
/// 区分の見出しには **`data-head` を付ける。** 見出しの文字で探すと、見出しの文字を
/// 変更したときに、それを参照していた処理（はじめの案内の吹き出しなど・依頼 656）が
/// 通知せずに見出しを見つけられなくなるため。
function head(name, plus) {
    return '<div class="head" data-head="' + escapeAttr(name) + '">' + escapeHtml(name)
        // **「＋」も文字で書かない。** 全角の記号は行の高さと幅が文字の大きさに合わせて決まり、
        // 区分の見出しの隣で一つだけ大きく下にずれるため。記号は SVG の線で描く（「新しい
        // ノート」の丸と同じ太さ・同じ形）。
        + (plus ? '<button class="plus" data-plus="' + plus + '" title="増やす">'
            + '<svg viewBox="0 0 16 16" aria-hidden="true">'
            + '<path d="M8 3.6v8.8M3.6 8h8.8" stroke="currentColor" stroke-width="1.9"'
            + ' stroke-linecap="round"/></svg></button>' : '')
        + '</div>';
}

async function railPlus(kind) {
    if (kind === 'book') { await cmdMkBook(); return; }
    // 「/」は全角に置き換え、階層を作らない（依頼 211・797）。newShelf がその処理を行う。
    if (kind === 'star') { await newShelf(); return; }
    if (kind === 'tag') {
        // **タグはノートに付けたときに作成される。** 空のタグを作成できるようにすると、
        // どのノートにも付いていないタグが左の列に並ぶため。
        if (!state.open) { say('タグを付けるノートを、先に開いてください'); return; }
        await cmdTags();
    }
}

/// 左の列の項目を右クリックしたときのメニュー。**フォルダ・タグ・ブックマークの名前の変更と削除を行う。**
function railMenu(kind, what, at) {
    if (!what) return;
    if (kind === 'place') {
        // 保存ディレクトリの右クリックのメニューは、⚙ のダイアログと同じ4つの操作に、フォルダの作成を加えたもの（依頼 511）。
        const p = state.places.find((x) => x.dir === what);
        if (!p) return;
        popMenu([
            { name: 'この中にフォルダを作る', run: () => cmdMkBook(what) },
            { name: '過去バージョン', sub: 'この中のノートすべて', run: () => cmdHistory(what, true) },
            { name: '同期先', sub: SYNC_WORDS[p.sync], sep: true, run: () => placeSyncSheet(p) },
            { name: '名前を変える', run: () => placeRename(p) },
            { name: '場所を変更する', sub: shortPath(p.dir), run: () => placeMove(p) },
            { name: '外す', sub: 'ノートはそのまま残ります', run: () => placeDrop(p) },
        ], at);
        return;
    }
    const items = [];
    // **下の階層は、このメニューから作成する。** 名前に「/」を入力させる方法は、
    // その書き方を知っている人しか使えないため。
    if (kind === 'book') {
        items.push({ name: 'この中にフォルダを作る', run: () => cmdMkBook(what) });
        items.push({ name: 'フォルダに色をつける', run: () => cmdColor(what) });
        // フォルダのロック（依頼 629）は、**中のノートとサブフォルダのすべて**に適用する。
        // **ロックの印はロックしたフォルダだけに付く。** 上のフォルダのロックは、上のフォルダで解除する。
        const shut = state.locks.includes(what);
        const above = state.locks.find((l) => l !== what && what.startsWith(l + '/'));
        items.push({
            name: shut ? 'このフォルダのロックをやめる' : 'このフォルダをロックする',
            sub: above ? '「' + leafOf(above) + '」のロックが適用されています'
                : (shut ? '' : '中のノートとサブフォルダも、まとめて'),
            dim: !!above && !shut,
            run: () => cmdLock(!shut, what),
        });
        const isShare = state.shares.some((sh) => sh.at === what);
        // **ほかの人から受け取った共有フォルダには、招待と「共有をやめる」を表示しない**（RQ-F-SYN-23）。
        // 招待できるのはフォルダを作った人だけで、印を外すと相手のノートを自分の Drive へアップロードするためである。
        const gotIt = state.shares.some((sh) => sh.at === what && sh.received);
        // **会社向けのビルドでは、共有の項目を一つも表示しない**（依頼 602）。共有は、
        // クラウドのサービスでほかの人とフォルダを共有する機能のため。
        if (isShare && !gotIt && !OFFICE) {
            const drive = driveRelOf(what);
            items.push({
                name: 'グループへ招待',
                // Drive と同期している場合は、amber の中で招待する（利用者の決定）。そうでない場合は、
                // クラウドのサービスのフォルダを開く（招待はそのサービスの画面で行う）。
                sub: drive !== null ? 'メールアドレスを入力します' : 'クラウドの画面が開きます',
                run: () => (drive !== null ? cmdInvite(what, drive) : revealAt(what)),
            });
        }
        if (!OFFICE && !gotIt) {
            items.push({
                name: isShare ? 'グループとの共有をやめる' : 'グループと共有するフォルダにする',
                run: () => cmdShare(what, isShare),
            });
        }
        // フォルダの過去バージョンは、**中のノートの過去の版をまとめて時系列で表示する。**
        // 利用者は、壊した時期は覚えていても、どのノートかは覚えていないことが多いため。
        items.push({ name: '過去バージョン', sub: 'この中のノートすべて',
                     run: () => cmdHistory(what, true) });
    }
    if (kind === 'star') {
        items.push({ name: 'この中にブックマークグループを作る', run: () => newShelf(what) });
    }
    items.push({ name: '名前を変える', sep: items.length > 0, run: () => railRename(kind, what) });
    items.push({
        name: kind === 'book' ? 'このフォルダを削除'
            : (kind === 'tag' ? 'このタグを全部のノートから外す' : 'このブックマークグループを消す'),
        run: () => railDrop(kind, what),
    });
    popMenu(items, at);
}

/// 指定したフォルダ・タグ・ブックマークに含まれるノートを返す。
function underRail(kind, what) {
    if (kind === 'book') {
        return state.notes.filter((n) => n.book === what || (n.book || '').startsWith(what + '/'));
    }
    if (kind === 'tag') return state.notes.filter((n) => (n.tags || []).includes(what));
    return state.notes.filter((n) => n.star === what || (n.star || '').startsWith(what + '/'));
}

async function railRename(kind, what) {
    // フォルダとブックマークグループは、最下層の名前だけを変更する。入力した「/」は全角に置き換え、
    // 階層を移動しない（依頼 211・797）。フォルダは絶対パスで渡されるため、保存ディレクトリからの相対パスにする。
    // タグには階層が無いため、入力したとおりの名前にする。
    const full = kind === 'book' ? relOf(what) : what;
    const cut = kind === 'tag' ? -1 : full.lastIndexOf('/');
    const parent = cut < 0 ? '' : full.slice(0, cut + 1);
    const shown = full.slice(cut + 1);
    const to = await askText('新しい名前', shown, '');
    if (to === null || !to.trim() || to.trim() === shown) return;
    const name = parent + (kind === 'tag' ? to.trim() : (await ask('leafname', { name: to })).name);
    if (name === full) return;
    const hit = underRail(kind, what);
    const root = kind === 'book' ? rootOf(what) : state.root;
    try {
        if (kind === 'book') {
            // **中のノートを1件ずつ移動する。** フォルダはただのディレクトリで、
            // 名前の変更は中身の移動と同じである。途中で止まっても、移動した
            // ノートは新しい名前のフォルダの下に残る。
            await ask('mkbook', { dir: root + '/' + name });
            for (const n of hit) {
                const sub = (n.book || '').slice(what.length).replace(/^\//, '');
                const dir = root + '/' + name + (sub ? '/' + sub : '');
                await ask('mkbook', { dir });
                await ask('move', { path: n.path, dir, root });
            }
            await toBin(what);
        } else {
            for (const n of hit) await retagOne(n, kind, what, name);
            // ブックマークグループは、空でも core が記録している。中のノートだけを変更しても、
            // 前の名前のグループが一覧に残る（**ノートの無い空のグループは、ノートの変更だけでは名前が変わらない**）。
            if (kind === 'star') {
                // 下の階層ごと名前を変更する。`drop` は下の階層も一緒に削除するので、
                // 先に新しい名前で作成しておかないと、下の下の階層のグループが消えるため。
                // グループの記録は保存ディレクトリごとにある。作成は1つ目の保存ディレクトリに行い、
                // 削除はすべての保存ディレクトリから行う（どこに記録があっても消えるようにするため）。
                for (const sh of state.stars) {
                    if (sh !== what && !sh.startsWith(what + '/')) continue;
                    await ask('shelf', { path: state.root, name: name + sh.slice(what.length) });
                }
                await dropShelf(what);
            }
        }
        state.dest = { kind, what: kind === 'book' ? root + '/' + name : name };
        await reload({ quiet: true });
        say('「' + name + '」に変えました（' + hit.length + ' 件）');
    } catch (e) {
        say('変えられません: ' + why(e));
    }
}

/// ブックマークのグループを削除する。**すべての保存ディレクトリの記録から削除する。**
/// どこか一つに記録が残っていると、削除したはずのグループが一覧に再び表示されるため。
async function dropShelf(name) {
    for (const p of state.places) {
        if (state.placeTrouble[p.dir]) continue;
        try { await ask('shelf', { path: p.dir, name, drop: true }); } catch { /* 記録が無い保存ディレクトリもある */ }
    }
}

async function railDrop(kind, what) {
    const hit = underRail(kind, what);
    const what2 = kind === 'book' ? 'フォルダ' : (kind === 'tag' ? 'タグ' : 'ブックマーク');
    const ask2 = kind === 'book'
        ? '「' + bookLabel(what) + '」を、中の ' + hit.length + ' 件ごと' + BIN + 'へ入れますか'
        : kind === 'star'
            ? 'ブックマークグループ「' + what + '」を消しますか'
                + (hit.length ? '（中の ' + hit.length + ' 件はブックマークの直下へ）' : '')
            : '「' + what + '」の' + what2 + 'を ' + hit.length + ' 件から外しますか（ノートは残ります）';
    if (!await askYes(ask2)) return;
    let erased = false;
    try {
        if (kind === 'book') {
            const gone = await toBin(what);
            if (gone !== true) {
                // **ゴミ箱へ入れられなかった場合も、操作を終わらせない**（依頼 714）。
                // ノートの削除には別の手段がある（`cmdDelete` と `manyDelete`）ので、フォルダにも用意する。
                // 「入れられません」で終わると、利用者には押下できるのに動かないボタンに見えるため。
                // ネットワークやクラウドの保存場所にはゴミ箱が無いので、
                // そこでは削除するしか方法が無い。
                const rel = relOf(what);
                if (!rel) {
                    // **保存ディレクトリそのものは、ここから削除しない。**
                    // core の `drop` は `remove_dir_all` なので、ノートがすべて消えるため。
                    say(BIN + 'へ入れられません' + (gone && gone.why ? ': ' + gone.why : ''));
                    return;
                }
                markNoBin(true);
                const go = await askYes(BIN + 'へ入れられませんでした'
                    + (gone && gone.why ? '（' + gone.why + '）' : '')
                    + '。「' + bookLabel(what) + '」を、中の ' + hit.length
                    + ' 件ごとこのまま消しますか。もう戻せません');
                if (!go) return;
                await ask('book', { path: rootOf(what), book: rel, drop: true });
                erased = true;
            } else if (noBin()) {
                // ゴミ箱へ入れられたので、この場所にはゴミ箱がある。以前に失敗した記録があっても、記録を直す。
                markNoBin(false);
            }
        } else if (kind === 'star') {
            // **削除するのはブックマークグループで、ブックマークではない。** 中にあったノートは
            // ブックマークの直下へ移す。グループを整理したつもりで、
            // ブックマークまで一緒に消えると、元に戻せないため。
            for (const n of hit) await shelveOne(n, '');
            // **グループの記録そのものも削除する。** グループは空でも残るように core が
            // 記録している（`notebook::add_star`）。ノートからブックマークを外すだけでは、
            // 中身の無いグループが一覧に残り、**削除できないもの**になるため。
            await dropShelf(what);
        } else {
            for (const n of hit) await retagOne(n, kind, what, null);
        }
        state.dest = { kind: 'all', what: '' };
        state.open = null;
        applyView();
        await reload({ quiet: true });
        say(kind === 'book'
            ? (erased ? '消しました（' + hit.length + ' 件）' : BIN + 'へ入れました')
            : kind === 'star' ? '「' + what + '」を消しました'
                : '外しました（' + hit.length + ' 件）');
    } catch (e) {
        say('外せません: ' + why(e));
    }
}

/// 1件のノートのタグ（またはブックマーク）を付け替える。`to` が `null` なら外す。
///
/// **開いているノートは、開いたまま変更する。** 直接ファイルに書き込むと、デスクトップ版が
/// 保持している文字と食い違い、次の保存でどちらかの変更が消えるため。
/// `shelveOne` は、ノートを指定したブックマークグループへ移す（`''` はブックマークの直下）。
async function shelveOne(n, to) {
    const same = state.open && state.open.path === n.path;
    const text = same ? whole() : (await ask('read', { path: n.path })).text;
    const out = (await ask('star', { text, shelf: to })).text;
    if (same) { await putWhole(out); return; }
    const r = await ask('write', { path: n.path, text: out });
    if (r && r.conflict) throw new Error(n.path + ' は別のところで更新されています');
}

async function retagOne(n, kind, from, to) {
    const same = state.open && state.open.path === n.path;
    const text = same ? whole() : (await ask('read', { path: n.path })).text;
    let out;
    if (kind === 'tag') {
        const tags = (n.tags || []).filter((t) => t !== from);
        if (to) tags.push(to);
        out = (await ask('settags', { text, tags })).text;
    } else {
        const sub = (n.star || '').slice(from.length);
        out = (await ask('star', to === null ? { text } : { text, shelf: to + sub })).text;
    }
    if (same) {
        await putWhole(out);
    } else {
        const r = await ask('write', { path: n.path, text: out });
        if (r && r.conflict) throw new Error(n.path + ' は別のところで更新されています');
    }
}

// 保存場所の外にあるファイル

/// amber の保存場所の外にある `.md` を、**単発で**開く。
///
/// 保存場所は切り替えない。1件開くたびに一覧がすべて変わると、
/// 利用者には「さっきまでのノートが消えた」ように見えるため。一覧にも加えない。
/// 「フォルダがそのまま索引」という前提の外にあるファイルを索引に混ぜると、
/// 索引として使えなくなるため。
///
/// **通常と異なる開き方であることを、画面に表示する。** 左の2列を表示せず、上に単発用のバー（`#guestbar`）を表示する。
/// 表示しないと、利用者は通常のノートと区別できないまま別のフォルダのファイルに書き込むため。
/// 閉じると、さっきまで見ていた一覧とノートに戻る。
let guestBack = null;

/// パスを、一行に収まる長さに縮める。**途中を省略する。**
/// 先頭（どのユーザーのフォルダか）と末尾（どのファイルか）の両方が、場所の判断に必要なため。
///
/// **Windows のパスも縮める**（依頼 603・本人「保存ディレクトリの見た目が
/// 横に長くなりすぎない？」）。`/` だけで区切ると、
/// `C:\\Users\\t502960\\Documents\\OneNote` が**まったく縮まずにそのまま**表示されるため。
/// `leafOf` も同じ理由で両方の区切りを使う（依頼 596）。Windows のパスを
/// 扱う処理は、`/` と `\\` の両方で区切る。
///
/// ホームフォルダの下なら、先頭を `~` に置き換える（mac は `/Users/ユーザー名`、Windows は
/// `C:\\Users\\ユーザー名`）。それでも深いパスは、先頭の2つと末尾の2つを残して途中を `…` にする。
function shortPath(at) {
    const sep = /[\\/]/;
    const home = (state.root || '').match(/^(\/Users\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)/i);
    let t = home && at.startsWith(home[1]) ? '~' + at.slice(home[1].length) : at;
    const part = t.split(sep);
    // 区切り文字は、そのパスが使っているほうに合わせて戻す（混ぜると別のパスに見えるため）。
    const mark = t.includes('\\') ? '\\' : '/';
    if (part.length > 5) {
        t = part.slice(0, 2).join(mark) + mark + '…' + mark + part.slice(-2).join(mark);
    }
    return t;
}

async function openGuest(path) {
    // **拡張子では開くことを拒否しない**（依頼 668・本人「基本はマークダウンエディタだけど、
    // マークダウン以外も編集できるようにしたい」）。読めるかどうかは core が
    // 判定する。core は、フォルダ・32MB を超えるもの・バイナリ（先頭 8000 バイトに NUL を含む）・
    // UTF-8 でも Shift_JIS でもないものを拒否する。
    if (!path) return;
    let note;
    try {
        note = await ask('note', { path });
    } catch (e) {
        say('開けません: ' + why(e));
        return;
    }
    // 書きかけの内容を保存してから開く。戻ったときに内容が消えていることを防ぐため。
    if (state.dirty) await save();
    // 戻り先を保持する。**開く前に保持する。** 途中で失敗しても戻り先のパスが残るようにするため。
    if (!state.guest) {
        guestBack = { open: state.open, dest: state.dest, view, autoSave };
        // **保存場所の外のファイルは、自動で保存しない**（依頼 658・本人の指定）。
        // 自動保存の初期設定は「入」で、入力の 0.9 秒後に書き込む。誤って
        // 入力すると、利用者が気づかないうちに元のファイルが変更されるため。
        autoSave = false;
    }
    // はじめの案内の途中で開いた場合は、案内を終了する（依頼 658）。
    if (tourOn && tourStop) tourStop();
    state.guest = true;
    document.body.classList.add('guest');
    el('guestbar').hidden = false;
    el('guestwhere').textContent = shortPath(path);
    // **`.txt` はコード画面で開く**（本人の指定）。表示画面で開くと
    // `# ` が見出しに、`* ` が箇条書きに変換され、保存すると amber の書き方に変わるため
    // （表の空のセルが全角空白で埋まる、などの変換も起きる）。`.md` の変換前後の一致は
    // `round-test.js` が確認しているが、`.txt` を変換する理由は無い。
    // **Markdown 以外のファイルもコード画面で開く**（依頼 668。`.txt` は依頼 658）。
    // 表示画面で開くと、amber の書き方に変換されるため。
    if (!isMd(path)) view = 'write';
    // 取り込めるのは Markdown だけとする（依頼 668・本人「テキストの編集はするが、
    // アンバーに取り込みはしたくない」）。一覧は front matter とタイトルで
    // 作られているので、`.py` を並べるとタイトルの無い行が混ざるため。
    el('guestadopt').hidden = !isMd(path);
    await openNote(path, { guest: note });
}

async function closeGuest() {
    if (!state.guest) return;
    // **書きかけの内容を、確認せずに捨てない**（依頼 658）。単発で開いたファイルは自動保存を切っている
    // ので、確認せずに閉じると入力した内容が消えるため。
    if (state.dirty) {
        const name = leafOf(state.open && state.open.path) || 'このファイル';
        if (await askYes('「' + name + '」の書きかけを保存しますか')) await save();
    }
    state.guest = false;
    state.dirty = false;
    document.body.classList.remove('guest');
    el('guestbar').hidden = true;
    const back = guestBack;
    guestBack = null;
    // 自動保存の設定を元に戻す。自動保存を切ったのは、保存場所の外のファイルを開いている間だけのため。
    if (back && typeof back.autoSave === 'boolean') autoSave = back.autoSave;
    state.dest = back?.dest || { kind: 'all', what: '' };
    if (back?.view) view = back.view;
    state.open = null;
    applyView();
    reload({ quiet: true }).then(() => {
        if (back && back.open) openNote(back.open.path);
        else drawList();
    });
}

/// `.md` をデスクトップ版の画面にドロップした場合も、同じ開き方をする。
///
/// **Electron 32 以降には `File.path` が無い。** `webUtils.getPathForFile` で
/// パスを取得する（preload 側で実行する）。画面を描画する側（renderer）が任意のファイルのパスを取得できる入口は
/// 作らないため。
document.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    document.body.classList.add('dropping');
});
document.addEventListener('dragleave', (e) => {
    if (e.relatedTarget) return;
    document.body.classList.remove('dropping');
});
document.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    document.body.classList.remove('dropping');
    const at = window.amber.pathOf(e.dataTransfer.files[0]);
    if (!at) { say('このファイルの場所が分かりません'); return; }
    // 保存場所の中のファイルは、通常のノートとして開く。同じファイルが
    // 一覧と単発の画面の両方で開かれていると、どちらに書き込んだのか分からなくなるため。
    if (placeOf(at)) {
        if (state.guest) closeGuest();
        await reload({ quiet: true });
        const known = state.notes.find((n) => n.path === at);
        if (known) { await openNote(at); return; }
    }
    await openGuest(at);
});

/// フォルダの中身が外部で変更された場合は、一覧を読み直す。
///
/// **同じフォルダを二つの端末で編集することが、このアプリの前提である。**
/// 読み直さないと、iPhone で書いた内容がデスクトップ版を開き直すまで表示されず、
/// 同期はできているのに「同期していない」ように見えるため。
///
/// 開いているノートは、**入力の途中なら変更しない。** いま書いている内容を、
/// 相手の端末の版で利用者に知らせずに置き換えることを防ぐため。入力していなければ
/// 利用者に知らせずに読み直す（保存の際の衝突の検査は、そのまま残っている）。
let churn = null;
window.amber.onChanged((names) => {
    clearTimeout(churn);
    // **デスクトップ版自身の書き込みでは、フォルダを読み直さない。**
    //
    // 保存するとファイルが変更されるので、フォルダの監視がデスクトップ版自身の書き込みにも反応する。
    // 読み直すと、保存のたびに全ノート（1002 件で約 370ms）を読み直すことになるため。
    // 変更されたのが**いま自分で書いた1件だけ**なら、一覧はすでに新しい。
    // 名前は `NFC` にそろえて比較する。mac は濁点を分けて保持することがあり
    // （`が` = `か` + `゛`）、同じ名前でも文字列が一致しなくなるため。一致しなくても
    // 読み直すだけで害は無いが、**日本語の名前のノートだけ保存が遅くなる。**
    const nfc = (s) => String(s).normalize('NFC');
    // **仮の名前（`.amber-part`）のファイルの変更は数えない**（依頼 677）。保存は仮の名前のファイルに
    // 書いてから置き換えるので、監視には仮の名前の変更も通知される。これを数えると、
    // 自分の書き込みによる通知だと判定できず、打ち消しの記録が残り続ける。
    // その結果、そのあとの他の端末での変更まで無視するため。
    const part = (n) => String(n).endsWith('.amber-part');
    if (names && names.length && names.every(part)) return;
    names = (names || []).filter((n) => !part(n));
    // **無視するのは、自分の書き込みによる通知の1回だけとする。**
    //
    // 記録を消さずに残すと、そのノートが外部で何度変更されても無視し続けるため。
    // 自分の書き込みの通知が来ないこともある（別の変更と一つにまとめられる）ので、
    // 時間でも区切る。数秒より後に来た通知は、自分の書き込みによるものではない。
    if (names && names.length && lastWrote
        && Date.now() - lastWroteAt < 4000
        && names.every((n) => nfc(n) === nfc(lastWrote))) {
        lastWrote = null;
        return;
    }
    churn = setTimeout(async () => {
        if (state.guest) return;                 // 単発で開いているファイルは索引の対象外
        // **見比べる相手を、先に控える**（依頼 479）。つまり、比較する前の値を先に保持する。
        //
        // `reload` は、開いているノートの行を新しい値に置き換える。そのあとで
        // 「変わったか」を確認すると、新しい値どうしを比較することになり、
        // **常に「変わっていない」と判定するため。** その場合、二台で同じフォルダを
        // 編集すると、開いているノートの文字だけが古いまま残る。
        const was = state.open ? state.open.updated : null;
        const at = state.open ? state.open.path : null;
        await reload({});
        if (state.open && !state.dirty) {
            const now = state.notes.find((n) => n.path === state.open.path);
            // ノートが削除されていたら、開いたままにしない。存在しないノートを表示し続けると、
            // 次の保存でノートを作り直すため。
            if (!now) { state.open = null; applyView(); return; }
            if (now.path === at && now.updated !== was) {
                await openNote(now.path, { quiet: true });
            }
        }
    }, 250);
});

/// 外部から渡されたファイルを受け取る。**起動の途中でも渡される**ので、
/// 起動が終わってから開く。
window.amber.onGuest((at) => {
    if (booted) openGuest(at);
    else pendingGuest = at;
});
let booted = false;
let pendingGuest = null;

async function cmdOpenOutside() {
    const at = await window.amber.pickFile(
        [{ name: 'ノート', extensions: ['md', 'markdown', 'txt'] }]);
    if (!at) return;
    await openGuest(at);
}

// 命令

/// ノートの文字を書き換える処理。ノートの書き換えは、すべてこの関数を通す。
///
/// **front matter を戻し、本文と分け直し、通常の保存を実行する。** ブックマークもタグも通知も
/// front matter の1行なので、同じ処理を通れば衝突の検査も一度で済むため。
/// ボタンで付けたブックマークと、入力して書いたブックマークを、別に扱う理由は無い。
async function editNote(change) {
    if (!state.open || !editor) return false;
    let text;
    try {
        text = await change(whole());
    } catch (e) {
        say('編集できません: ' + why(e));
        return false;
    }
    if (text == null) return false;
    const cut = await ask('split', { text });
    loading = true;
    editor.setValue(cut.body || '');
    loading = false;
    state.head = cut.head || '';
    state.dirty = true;
    await save();
    await drawRead();
    return true;
}

/// いま開いているノートの、拡張子を除いたファイル名を返す。
function stem() {
    const f = baseOf(state.open?.path || 'note');
    return f.replace(/\.[^.]*$/, '');
}

/// ブックマークに登録する。
///
/// **登録先のブックマークグループを、その場で選択する。** 「登録する／外す」と「登録先を
/// 選ぶ」を別の命令にすると、登録したあとにもう一度命令を探して選択することになるため。
/// 「フォルダへ移動」と同じく、一回の操作で済ませる。登録先が無ければ、その場で作成する。
async function cmdStar() {
    if (starred(state.open)) {
        const now = state.open.star;
        const off = await askPick('このノートはブックマークに入っています',
            [{ name: 'ブックマークから外す', value: 'off' },
             { name: 'ブックマークグループを変える', value: 'move' }],
            now && now !== 'true' ? 'いま: ' + now : 'いま: ブックマークの直下');
        if (off === null) return;
        if (off === 'off') {
            if (await editNote((t) => ask('star', { text: t }).then((r) => r.text))) {
                say('ブックマークから外しました');
            }
            return;
        }
    }
    const where = [{ name: '（ブックマークの直下）', value: '' },
        ...state.stars.map((x) => ({ name: x, value: x })),
        { name: '＋ 新しいブックマークグループを作る', value: ' new' }];
    let to = await askPick('どこに登録しますか', where);
    if (to === null) return;
    if (to === ' new') {
        const made = await newShelf();
        if (made === null) return;
        to = made;
    }
    if (await editNote((t) => ask('star', { text: t, shelf: to }).then((r) => r.text))) {
        say(to ? '「' + to + '」に登録しました' : 'ブックマークに登録しました');
    }
}

/// ブックマークグループを一つ作成する。`under` があれば、その下に作成する。
///
/// **「/」を入力させない。** 階層は親のグループを右クリックして作成する。一行にすべて書かせる
/// 方法は、その書き方を知っている人しか使えないため。
async function newShelf(under) {
    const name = await askText(under ? '「' + under + '」の下に作る名前' : '新しいブックマークグループの名前',
        '', under ? '' : '下の階層は、ブックマークグループを右クリックして作れます');
    if (name === null || !name.trim()) return null;
    const leaf = (await ask('leafname', { name })).name;
    const full = under ? under + '/' + leaf : leaf;
    try {
        await ask('shelf', { path: state.root, name: full });
        await reload({ quiet: true });
        say('「' + full + '」を作りました');
        return full;
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
}

async function cmdTags() {
    let now = [...(state.open.tags || [])];
    for (;;) {
        const all = [...new Set([...tagsOf(state.notes).map(([t]) => t), ...now])]
            .sort((a, b) => a.localeCompare(b, 'ja'));
        const items = [
            ...all.map((t) => ({
                name: (now.includes(t) ? '☑  ' : '☐  ') + t,
                sub: now.includes(t) ? '' : (tagsOf(state.notes).find(([x]) => x === t)?.[1] || 0) + ' 件',
                value: t,
            })),
            { name: '＋ 新しいタグを作る', value: ' new' },
            { name: '✓ これで決定', key: 'Enter', value: ' done' },
        ];
        const pick = await askPick('タグ（押すと付け外し）',
            items, 'いま: ' + (now.length ? '#' + now.join(' #') : 'なし'));
        // **取り消した場合は、何も変更しない。** 途中まで操作していても書き戻さない。
        if (pick === null) return;
        if (pick === ' done') break;
        if (pick === ' new') {
            const v = await askText('新しいタグの名前', '', '空白は使えません（`買い物` のように）');
            if (v && v.trim()) {
                const t = v.trim().replace(/^#/, '').replace(/\s+/g, '');
                if (t && !now.includes(t)) now.push(t);
            }
            continue;
        }
        now = now.includes(pick) ? now.filter((t) => t !== pick) : [...now, pick];
    }
    const tags = now;
    if (await editNote((t) => ask('settags', { text: t, tags }).then((r) => r.text))) {
        say(tags.length ? '#' + tags.join(' #') : 'タグを外しました');
    }
}

// クラウドが作るファイル

/// **ノートが足りない一覧を、説明なしに表示しない。**
///
/// クラウドは二種類のファイルをノートの隣に作る。どちらも amber の側では
/// 直せないが、**説明しないと、利用者には「ノートが消えた」ように見えるため。**
///
/// * まだダウンロードされていないノート。iCloud は中身を消して `.買い物リスト.md.icloud`
///   という代わりのファイルを置く。名前が異なるので一覧に表示されない。待てば元に戻る。
/// * 同時に書き込んだときのコピー。クラウドが `買い物リスト (…競合コピー…).md` を作る。
///   これは**ノートとして一覧に表示する**（表示しないと、中身を取り出す手段が無くなるため）。
///   そのうえで、競合コピーであることを示すラベルを付ける。
function drawCloud() {
    const box = el('cloudsay');
    const waiting = state.waiting || [];
    const clash = state.notes.filter((n) => n.clash);
    if (!waiting.length && !clash.length) { box.hidden = true; box.innerHTML = ''; return; }

    const rows = [];
    if (waiting.length) {
        rows.push('<div class="c wait"><b>' + waiting.length
            + ' 件、まだダウンロードされていません</b>'
            + '<span>' + escapeHtml(waiting.slice(0, 3).map((w) => w.of).join('・'))
            + (waiting.length > 3 ? ' ほか' : '')
            + '：クラウドから中身がまだダウンロードされていないだけで、削除されてはいません</span></div>');
    }
    if (clash.length) {
        rows.push('<div class="c clash"><b>' + clash.length
            + ' 件、同時に更新されたコピーがあります</b>'
            + '<span>'
            + escapeHtml(clash.slice(0, 3).map((n) =>
                n.clash.of + (n.clash.by ? '（' + n.clash.by + '）' : '')).join('・'))
            + (clash.length > 3 ? ' ほか' : '')
            + '：クラウドが作成したコピーです。中身を見比べて、どちらを残すか決めてください</span></div>');
    }
    box.innerHTML = rows.join('');
    box.hidden = false;
}

// 絞り込みのボタンの列（タグ・フォルダ・期間）

/// **絞れることが、絞る前から見えている。** つまり、絞り込みのボタンを常に表示する。
///
/// 「フィルタ」という一つのボタンからダイアログを開き、タグ・フォルダ・期間の**どれか一つ**を
/// 選択する作りにすると、条件を重ねられないため。また、選択した結果を `tag:仕事` という
/// 文字にして検索欄に入れると、押下しただけで内部の書き方が表示され、
/// 解除するには文字を消す必要があるため。
///
/// タグ・フォルダ・期間の3つの絞り込みのボタンを常に並べ、条件はいくつでも重ねられる。
let drawer = null;

const DRAWERS = [
    ['tag', 'タグ'],
    ['book', 'フォルダ'],
    ['when', '期間'],
];

/// 何らかの絞り込みをしているかどうかを返す。
function filtering() {
    return !!(state.picks.tag.length || state.picks.book.length
        || state.when || state.filter.trim());
}

/// 絞り込みのボタンの列を描画する。**いくつ選択しているかを、絞り込みを開かずに表示する。**
function drawDrawers() {
    const box = el('drawers');
    box.innerHTML = '';
    for (const [kind, name] of DRAWERS) {
        const b = document.createElement('button');
        // **選択した条件を、絞り込みのボタンを開かずに読めるようにする。** 「タグ 1」では何で絞って
        // いるか分からないため。1つなら名前を、2つ以上なら数を表示する。
        const on = kind === 'when' ? state.when : state.picks[kind];
        b.textContent = drawerName(kind, name) + (drawer === kind ? ' ▴' : ' ▾');
        b.className = (on && (kind === 'when' || on.length) ? 'on' : '')
            + (drawer === kind ? ' open' : '');
        b.onclick = () => { drawer = drawer === kind ? null : kind; drawDrawers(); drawDrawer(); };
        box.append(b);
    }
    if (filtering()) {
        const c = document.createElement('button');
        c.className = 'clear';
        c.textContent = 'すべて外す';
        c.onclick = () => clearFilter();
        box.append(c);
    }
}

/// 絞り込みのボタンを一つ開く（命令の表から呼ぶ）。
function openDrawer(kind) {
    drawer = kind;
    drawDrawers();
    drawDrawer();
}

/// 絞り込みのボタンの一つに表示する文字を返す。
function drawerName(kind, name) {
    if (kind === 'when') {
        const w = state.when;
        if (!w) return name;
        // **「直した日」は表示しない。** 初期設定の値で、開いた絞り込みの中にも表示しているため。
        // 毎回同じ4文字を読ませると、日付を表示する幅が狭くなるため。
        const head = w.which === 'created' ? '作った日 ' : '';
        if (w.from && w.to) return head + dayName(w.from) + '〜' + dayName(w.to);
        return head + (w.from ? dayName(w.from) + ' から' : dayName(w.to) + ' まで');
    }
    const on = state.picks[kind];
    if (!on.length) return name;
    if (on.length === 1) return name + ' ' + on[0].split('/').pop();
    return name + ' ' + on.length;
}

function clearFilter() {
    state.picks = { tag: [], book: [] };
    state.when = null;
    closeFind();
    drawer = null;
    drawDrawers();
    drawDrawer();
    drawList();
}

/// 開いている絞り込みの中身を描画する。
function drawDrawer() {
    const box = el('drawer');
    if (!drawer) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = '';
    if (drawer === 'when') { drawWhen(box); return; }

    const rows = drawer === 'tag'
        ? tagsOf(state.notes).map(([t, n]) => [t, t, n])
        : state.books.map((b) => [b, bookLabel(b), state.notes.filter(
            (n) => n.book === b || (n.book || '').startsWith(b + '/')).length]);
    if (!rows.length) {
        box.innerHTML = '<div class="none">'
            + (drawer === 'tag' ? 'タグがまだありません（ノートにタグを付けると表示されます）'
                : 'フォルダがまだありません（左の「フォルダ ＋」から作れます）')
            + '</div>';
        return;
    }
    const head = document.createElement('div');
    head.className = 'sec';
    // **条件をどう組み合わせるかを表示する。** タグは「すべて付いたもの」、フォルダは「どれかに入っているもの」で異なる。
    // 表示しないと、選択した数と表示される件数が合わない理由が利用者に分からないため。
    head.textContent = drawer === 'tag' ? '押して付け外し（全部付いたものだけ）'
        : '押して付け外し（どれかに入っているもの）';
    box.append(head);
    for (const [value, name, n] of rows) {
        const on = state.picks[drawer].includes(value);
        const b = document.createElement('button');
        b.className = 'it' + (on ? ' on' : '');
        b.innerHTML = '<span class="bx' + (on ? ' on' : '') + '"></span>'
            + '<span>' + escapeHtml(name) + '</span><span class="n">' + n + ' 件</span>';
        b.onclick = () => {
            const at = state.picks[drawer].indexOf(value);
            if (at < 0) state.picks[drawer].push(value);
            else state.picks[drawer].splice(at, 1);
            drawDrawers();
            drawDrawer();
            drawList();
        };
        box.append(b);
    }
}

// 期間を選ぶための月の表

/// いま表示している月。**開くたびに今月へ戻さない。** 去年の秋のノートを探している
/// 人は、絞り込みを閉じて開くたびに今月へ戻されると探せないため。
let calAt = null;
/// 次に押下した日を、開始と終了のどちらに入れるか。
let calEdge = 'from';

const monthDays = (y, m) => new Date(y, m + 1, 0).getDate();
const ymd = (y, m, d) => y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
/// 日付の表示名を返す。**今年なら年を表示しない。** 絞り込みのボタンの列は幅が狭く、たいていは今年の日付のため。
/// 年が異なるときだけ年を表示する（`12/31` だけでは、去年か今年かを判断できないため）。
function dayName(s) {
    if (!s) return '';
    const md = s.slice(5).replace('-', '/');
    return s.slice(0, 4) === String(new Date().getFullYear()) ? md : s.slice(0, 4) + '/' + md;
}

/// 期間を選択する月の表を描画する。カレンダーで、**いつからいつまでを、押して決める。**
///
/// 「7日以内」のような固定の範囲では、**去年の秋**のノートを探せないため。押下した日が範囲の
/// 開始か終了になり、片方だけでもよい（「この日から先すべて」を指定できないと、範囲の
/// 指定として役に立たないため）。
function drawWhen(box) {
    const now = new Date();
    if (!calAt) calAt = { y: now.getFullYear(), m: now.getMonth() };

    // 更新日と作成日のどちらで絞るかを選択するボタン。
    const which = document.createElement('div');
    which.className = 'pills';
    for (const [key, name] of [['updated', '直した日'], ['created', '作った日']]) {
        const b = document.createElement('button');
        b.textContent = name;
        if ((state.when?.which || whichWhen) === key) b.className = 'on';
        b.onclick = () => {
            whichWhen = key;
            if (state.when) { state.when = { ...state.when, which: key }; drawList(); }
            drawDrawers();
            drawDrawer();
        };
        which.append(b);
    }
    box.append(which);

    // 開始と終了のボタン。**次に押下した日がどちらに入るかを、先に表示する。**
    const span = document.createElement('div');
    span.className = 'span';
    for (const [key, name] of [['from', 'いつから'], ['to', 'いつまで']]) {
        const b = document.createElement('button');
        const at = state.when?.[key];
        b.textContent = at ? dayName(at) : name;
        if (calEdge === key) b.className = 'on';
        b.title = '次に押した日が、ここに入ります';
        b.onclick = () => { calEdge = key; drawDrawer(); };
        span.append(b);
        if (at) {
            const x = document.createElement('button');
            x.className = 'x';
            x.innerHTML = X_ICON;
            x.title = name + 'を外す';
            x.onclick = () => setWhen(key, null);
            span.append(x);
        }
        if (key === 'from') {
            span.append(Object.assign(document.createElement('span'), { textContent: '〜' }));
        }
    }
    box.append(span);

    // 月の見出し。
    const head = document.createElement('div');
    head.className = 'calhead';
    const back = document.createElement('button');
    back.className = 'mv'; back.innerHTML = CHEV_ICON(false); back.title = '前の月';
    back.onclick = () => { calAt = stepMonth(calAt, -1); drawDrawer(); };
    const fwd = document.createElement('button');
    fwd.className = 'mv'; fwd.innerHTML = CHEV_ICON(true); fwd.title = '次の月';
    fwd.onclick = () => { calAt = stepMonth(calAt, 1); drawDrawer(); };
    const ttl = document.createElement('span');
    ttl.textContent = calAt.y + '年 ' + (calAt.m + 1) + '月';
    const here = document.createElement('button');
    here.className = 'now'; here.textContent = '今月';
    here.onclick = () => { calAt = { y: now.getFullYear(), m: now.getMonth() }; drawDrawer(); };
    head.append(back, ttl, fwd, here);
    box.append(head);

    // 日のボタン。**前の月と次の月の日も押下できる。** 月末をまたぐ範囲はよく使うので、
    // 押下できないと、月を切り替えてから押し直す必要があるため。
    const cal = document.createElement('div');
    cal.className = 'cal';
    for (const w of ['日', '月', '火', '水', '木', '金', '土']) {
        cal.append(Object.assign(document.createElement('div'), { className: 'wd', textContent: w }));
    }
    const first = new Date(calAt.y, calAt.m, 1).getDay();
    const days = monthDays(calAt.y, calAt.m);
    const prev = stepMonth(calAt, -1);
    const next = stepMonth(calAt, 1);
    const cells = [];
    for (let i = first; i > 0; i--) cells.push([prev, monthDays(prev.y, prev.m) - i + 1, true]);
    for (let d = 1; d <= days; d++) cells.push([calAt, d, false]);
    for (let d = 1; cells.length % 7; d++) cells.push([next, d, true]);

    const today = dayOf(Date.now() / 1000);
    const from = state.when?.from;
    const to = state.when?.to;
    for (const [at, d, out] of cells) {
        const key = ymd(at.y, at.m, d);
        const b = document.createElement('button');
        b.textContent = String(d);
        const edge = key === from || key === to;
        const inside = from && to && key > from && key < to;
        b.className = (out ? 'out ' : '') + (edge ? 'edge ' : (inside ? 'in ' : ''))
            + (key === today ? 'today' : '');
        b.onclick = () => setWhen(calEdge, key);
        cal.append(b);
    }
    box.append(cal);
}

function stepMonth({ y, m }, step) {
    const d = new Date(y, m + step, 1);
    return { y: d.getFullYear(), m: d.getMonth() };
}

/// 日付を一つも選択していない間の「どちらの日付で絞るか」の値。
let whichWhen = 'updated';

/// 範囲の開始か終了を設定する。
///
/// **開始と終了の前後が逆になったら、確認せずに入れ替える。** 「9月10日から」を決めた
/// あとに「9月1日まで」を押下するのは、たいてい開始日を指定し直しているため。
/// 0 件の一覧を返して利用者に考えさせる必要は無い。
function setWhen(edge, day) {
    const w = { which: state.when?.which || whichWhen,
                from: state.when?.from || null, to: state.when?.to || null };
    w[edge] = day;
    if (w.from && w.to && w.from > w.to) { const t = w.from; w.from = w.to; w.to = t; }
    state.when = (w.from || w.to) ? w : null;
    // 次に押下した日は、もう片方に入れる。二回押下すると範囲が決まる。
    if (day) calEdge = edge === 'from' ? 'to' : 'from';
    drawDrawers();
    drawDrawer();
    drawList();
}

// 語句で検索する

/// **語句の検索欄は、初期状態では非表示にする。** 絞り込みのボタンの列と並べて常に表示すると、
/// 一覧の上部に毎回2行分の高さが必要になるため。語句での検索は、絞り込みより使う回数が少ない。
function openFind() {
    el('findbox').hidden = false;
    el('findbtn').classList.add('on');
    el('find').focus();
    el('find').select();
}

/// 検索欄を閉じるときは**必ず空にする。** 見えない絞り込みが残ると、
/// 一覧の件数が減っている理由が、画面のどこにも表示されないため。
function closeFind() {
    el('findbox').hidden = true;
    el('findbtn').classList.remove('on');
    if (!el('find').value) return;
    el('find').value = '';
    state.filter = '';
    state.groups = [];
    drawDrawers();
    drawList();
}

/// フォルダの、Drive 上のパスを返す（保存ディレクトリの接頭辞を含む）。Drive と同期していない場合や、
/// サインインしていない場合は null を返す。
function driveRelOf(dir) {
    const place = placeOf(dir);
    if (!place || place.sync !== 'drive' || !syncAccount.signedIn) return null;
    const rel = dir === place.dir ? '' : dir.slice(place.dir.length + 1);
    return (place.at ? place.at + (rel ? '/' : '') : '') + rel;
}

/// 共有フォルダに人を招待する（RQ-F-SYN-23）。**招待は amber の中で完結させ、権限は常に「編集できる」にする**
/// （利用者の決定）。招待された人の amber は、次の同期で共有フォルダを見つけ、左の列に表示する。
async function cmdInvite(dir, rel) {
    const mail = await askText('招待する人のメールアドレス（Google のアカウント）', '',
        '招待された人は、このフォルダのノートを読み書きできます');
    if (mail === null || !mail.trim()) return;
    // 招待する前に同期する。フォルダがまだ Drive に無いと、空のフォルダに招待することになるため。
    await syncNow('手');
    const got = await window.amber.driveInvite({ rel, email: mail.trim() });
    if (got && got.error) { say('招待できません: ' + got.error); return; }
    say('「' + leafOf(dir) + '」に ' + mail.trim() + ' を招待しました');
}

/// フォルダを共有のフォルダにする（`off` が真なら、共有をやめる）。
///
/// **他の人とフォルダを共有する処理は、amber では行わない。** クラウドのフォルダ共有の機能を使う。
/// amber が行うのは、そのフォルダに**共有の印となるファイルを1つ置くこと**だけである。
/// 印のファイルはフォルダと一緒に共有されるので、**受け取った人は何も設定する必要が無い。**
/// 共有のフォルダを設定に保存する方法では、相手が自分の amber に共有のフォルダを設定し直す必要があり、
/// 機種を変更するたびにもう一度設定する必要があるため。
async function cmdShare(folder, off) {
    // `folder` は絶対パスである。core には、その保存ディレクトリからの相対パスで渡す。
    const root = rootOf(folder);
    const shown = bookLabel(folder);
    if (!off) {
        const ok = await askYes('「' + shown + '」を、グループと分けるフォルダにしますか');
        if (!ok) return;
    }
    const by = off ? '' : await myName();
    if (by === null) return;
    try {
        await ask('share', {
            path: root, folder: relOf(folder), off: !!off, by, today: today(),
        });
        // 共有の印の一覧は、`reload` が保存ディレクトリごとに読み直す。
        await reload({ quiet: true });
        if (off) { say('共有をやめました（ノートはそのままです）'); return; }
        // **共有には2つの段階があることを表示する。** amber が印を置いただけでは、誰とも共有されないため。
        // クラウド側で他の人とフォルダを共有する操作は、利用者が行う。
        await askYes('「' + shown + '」を共有のフォルダにしました。\n\n'
            + '続けて、クラウドのサービスで、このフォルダをグループの人と共有してください。'
            + '（いま開きますか）')
            ? revealAt(folder)
            : say('フォルダを右クリック→「グループへ招待」から後でも設定できます');
    } catch (e) {
        say('できません: ' + why(e));
    }
}

/// 利用者の名前を取得する。**名前の入力欄は設定画面に置かない。** 一度しか使わない入力欄を、毎日見る画面に
/// 置く必要は無いため。**必要になったときに一度だけ**確認して、保存しておく。
///
/// 名前は**履歴に記録する**（ノートには書かない）ので、相手の amber が
/// 「Taketan が足しました」と表示できる。名前は入力しなくてもよい。その場合は
/// 「だれか」と表示するだけで、共有そのものは動作する。
async function myName() {
    if (state.me) return state.me;
    const saved = (await window.amber.recall()).me;
    if (saved) { state.me = saved; return saved; }
    const got = await askText('あなたの名前',
        await window.amber.userName() || '',
        '共有したノートに「誰が直したか」を出すために使います（ノートには書きません）');
    if (got === null) return null;
    state.me = got.trim();
    window.amber.remember({ me: state.me });
    return state.me;
}

const today = () => {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
        + '-' + String(d.getDate()).padStart(2, '0');
};

/// 開いているノートを、共有のフォルダへ移す、または共有のフォルダから戻す。
///
/// **共有のフォルダが無ければ作成する。** 「共有する」を押下した人に、その前に「フォルダを
/// 作る」と「フォルダにする」を押下させない。利用者の目的は共有することであって、
/// フォルダを作ることではないため。
async function cmdToShare() {
    if (!state.open) return;
    const back = state.open.shared;
    if (back) {
        // **元のフォルダへ戻す。** 元のフォルダの記録が無ければ、
        // いちばん上へ戻す。記録する仕組みを入れる前に共有へ移したノートもあるため。
        const root = rootOf(state.open.path);
        const home = homeOf(state.open);
        const rel = state.open.rel;
        const top = !home || home === root;
        const ok = await askYes('「' + (state.open.title || stem()) + '」を共有から外しますか（'
            + (top ? 'いちばん上へ戻します' : '「' + home.split('/').pop() + '」へ戻します') + '）');
        if (!ok) return;
        await moveNote(home || root, { home: top ? '' : home, forget: rel });
        return;
    }
    // 共有のフォルダは、**そのノートと同じ保存ディレクトリにあるもの**を優先する。別の保存
    // ディレクトリの共有のフォルダへ移すと、画像と履歴が一緒に移らないため。
    const root = rootOf(state.open.path);
    const near = state.shares.find((sh) => rootOf(sh.at) === root) || state.shares[0];
    let to = near ? near.at : undefined;
    if (to === undefined) {
        const ok = await askYes('「グループ」というフォルダを作って、そこへ移しますか');
        if (!ok) return;
        const by = await myName();
        if (by === null) return;
        try {
            await ask('share', { path: root, folder: 'グループ', by, today: today() });
            to = root + '/グループ';
        } catch (e) { say('できません: ' + why(e)); return; }
    } else {
        const ok = await askYes('「' + (state.open.title || stem()) + '」を「'
            + (to === rootOf(to) ? 'すべて' : to.split('/').pop()) + '」へ移して共有しますか');
        if (!ok) return;
    }
    await moveNote(to, { from: state.open.book || root });
}

/// このノートが共有へ移る前にあったフォルダ（絶対パス）を返す。**記録が無ければ空を返す**（いちばん
/// 上へ戻す、という従来の動作になる）。
///
/// 記録したフォルダが、すでに無いことがある（削除した・名前を変えた）。
/// **存在しないフォルダへは戻さない。** 移動に失敗して止まるより、いちばん上へ戻すほうがよいため。
function homeOf(note) {
    if (!note || !note.path) return '';
    const home = (state.came || {})[note.path];
    if (!home) return '';
    return home === rootOf(note.path) || state.books.includes(home) ? home : '';
}

/// ノートを共有のフォルダへ移す（`to`）、または共有から外して戻す（`to` が空ならいちばん上）。
///
/// `opts.from` があれば、**移す前にあったフォルダを記録する。** 共有から外すときに
/// そこへ戻せるようにするため。`opts.home` は戻した先のフォルダで、完了の文言に表示するために保持する。
async function moveNote(to, opts) {
    try {
        // `to` は絶対パスである（保存ディレクトリそのものなら、そのいちばん上を表す）。
        const was = state.open.path;
        const root = rootOf(was);
        const r = await moveOp(was, to);
        // **元のフォルダは、移動に成功してから記録する。** 移動に失敗したときの記録が残ると、次に
        // 共有から外した人のノートが、意図しないフォルダへ移されるため。
        // 記録は保存ディレクトリごとにある。別の保存ディレクトリへ移したときは
        // 記録しない（移動先の保存ディレクトリの記録には、移動元のパスを書けないため）。
        try {
            if (opts && opts.from !== undefined && r && r.path && rootOf(r.path) === root
                && rootOf(opts.from) === root) {
                const got = await ask('came', { path: root, rel: relOf(r.path), from: relOf(opts.from) });
                if (got && got.came) await reload({ quiet: true });
            } else if (opts && opts.forget) {
                await ask('came', { path: root, rel: opts.forget, forget: true });
            }
        } catch { /* 記録に失敗しても、共有は止めない */ }
        await reload({ quiet: true });
        if (r && r.path) await openNote(r.path);
        // **移動先の有無では、共有したか外したかを判定できない。** 共有から外すときの `to` も、
        // 元のフォルダが入るので空ではないため。`opts.forget` で判定しないと、
        // 共有から外したのに「共有しました」と表示する。
        if (!opts || !opts.forget) { say('共有しました'); return; }
        const home = opts.home;
        say(home ? '共有から外して「' + home.split('/').pop() + '」へ戻しました' : '共有から外しました');
    } catch (e) {
        say('移せません: ' + why(e));
    }
}

async function cmdMove() {
    const here = [...bookChoices(), { name: '＋ 新しいフォルダを作る', value: ' new' }];
    let to = await askPick('どのフォルダへ', here);
    if (to === null) return;
    if (to === ' new') {
        const made = await cmdMkBook();
        if (!made) return;
        to = made;
    }
    const dir = to;
    try {
        // 書きかけの内容を先に保存する。保存しないと、移動先のファイルに古い内容が残るため。
        if (state.dirty) await save();
        const r = await moveOp(state.open.path, dir);
        await reload({ quiet: true });
        await openNote(r.path);
        say(dirWords(dir) + '移しました');
    } catch (e) {
        say('移せません: ' + why(e));
    }
}

/// フォルダを一つ作成する。`under`（絶対パス）があれば、その下に作成する。無ければ
/// **いま表示している保存ディレクトリ**のいちばん上に作成する。作成したフォルダの絶対パスを返す。
///
/// **「/」を入力させない。** 「仕事/2026」と書けば階層になる、という方法は書き方を
/// 知っている人しか使えないため。下の階層は、親のフォルダを右クリックして作成する。
async function cmdMkBook(under) {
    const base = under || rootOf(hereDir());
    const top = !under || under === rootOf(under);
    const where = top && manyPlaces() ? '「' + bookName(base) + '」に作る名前'
        : top ? '新しいフォルダの名前' : '「' + bookName(under) + '」の下に作る名前';
    const name = await askText(where, '', top ? '下の階層は、フォルダを右クリックして作れます' : '');
    if (name === null || !name.trim()) return null;
    const leaf = (await ask('leafname', { name })).name;
    const full = base + '/' + leaf;
    try {
        await ask('mkbook', { dir: full });
        await reload({ quiet: true });
        say('「' + bookLabel(full) + '」を作りました');
        return full;
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
}

/// フォルダの変更を監視できなかった場合は、そのことを表示する。
///
/// **表示しないと、誰も気づけないため。** 監視できないフォルダはある（ネットワーク
/// 越しのフォルダ・権限が無いフォルダ）。その場合 amber は外部での変更の通知を
/// 受け取らずに動作するので、二台で同じフォルダを編集していて片方が古い
/// ままになっても、利用者には分からない。フォルダを開かない理由にはならないので、**表示して
/// そのまま続ける。** 監視の結果を知っているのはこの関数なので、表示もこの関数が行う
/// （同梱する側が独自に表示する必要が無いようにするため）。
function sayIfBlind(got) {
    if (got === true || got === undefined) return;
    const why2 = got && got.why;
    say('このフォルダの変更を検知できません' + (why2 ? '（' + why2 + '）' : '')
        + '。ほかの端末やアプリで変更した内容は、開き直すと表示されます');
}

/// ゴミ箱の無い保存場所の一覧（記録したもの）。
///
/// **一度ゴミ箱へ入れられなかった場所では、次からは最初の確認でそのことを伝える。**
/// `Documents` が OneDrive へ移されている環境では、ゴミ箱へ入れる処理が毎回失敗する。
/// そこで確認を2回続けると、削除するたびに利用者が2回答えることになるため。
/// 分かっているなら、最初の1回で正しく確認すればよい。
///
/// 保存場所ごとに記録する。別の保存場所にはゴミ箱があることがあるため。
let noBins = [];
const noBin = () => noBins.includes(openRoot());

function markNoBin(yes) {
    const root = openRoot();
    const was = noBins.filter((r) => r !== root);
    noBins = yes ? [...was, root] : was;
    window.amber.remember({ noBins });
}

async function cmdDelete() {
    const name = state.open.title || stem();
    // **ゴミ箱が無いと分かっているなら、初めからそう訊く。**
    // 「ゴミ箱へ入れますか」→「入れられません」→「では消しますか」と確認すると、
    // 最初の確認の内容が誤っていたことになるため。
    const first = noBin()
        ? '「' + name + '」を消しますか（ここには' + BIN + 'が無いので、戻せません）'
        : '「' + name + '」を' + BIN + 'へ入れますか';
    // 確認する**前に**ゴミ箱が無いと分かっていたかを保持する。失敗したあとで確認し直すかどうかを、
    // この値で決めるため（すでに同意を得ているなら、二度は確認しない）。
    const knew = noBin();
    if (!await askYes(first)) return;
    // **削除せずに、ゴミ箱へ入れる。** core の `delete` はファイルを削除する（iPhone には
    // ゴミ箱が無いため）。デスクトップ版では、元に戻せない削除は避けるため。
    const path = state.open.path;
    // **戻り値は、真偽値でも理由つきのオブジェクトでも受け取る。** 同梱する側には `false` を返す
    // ものと、`{ ok:false, why }` を返すものがあるため。どちらの場合も
    // 利用者には理由を表示する。理由が無いときだけ、理由を省いた文言を表示する。
    const done = await toBin(path);
    if (done !== true) {
        // **断られたら、行き止まりにしない。** つまり、ゴミ箱へ入れられなかった場合も、削除の手段を用意する。
        //
        // Windows の会社の端末では `Documents` が OneDrive へ移されている
        // ことがあり（Known Folder Move）、そこにはゴミ箱が無い。
        // その場合は `Failed to perform delete operation` で失敗する。ネットワークの
        // 保存場所も同じである。ここで何もしないと、**そのノートは削除できなくなるため。**
        //
        // **削除は、確認してから行う。** 元に戻せることはゴミ箱が保証していたので、
        // ゴミ箱が無い場合は、元に戻せないことを確認の文言に表示してから削除する。
        // **ダイアログは Markdown の記号を解釈しない。** ここは `textContent` なので、
        // `**戻せません**` と書くと `*` が4つそのまま表示される。
        // 強調したいことは、文言で強調する。
        const why2 = done && done.why;
        markNoBin(true);
        if (!knew) {
            // 初めて失敗したときだけ、ここで確認する。二回目からは、最初の確認で
            // 「戻せません」と表示したうえで「はい」を得ているため。
            const go = await askYes(BIN + 'へ入れられませんでした'
                + (why2 ? '（' + why2 + '）' : '')
                + '。このまま消しますか。もう戻せません');
            if (!go) return;
        }
        try {
            await ask('delete', { path });
        } catch (e) {
            say('消せません: ' + why(e));
            return;
        }
    } else {
        // ゴミ箱へ入れられたので、この場所にはゴミ箱がある。以前に失敗した記録があっても、記録を直す。
        if (noBin()) markNoBin(false);
    }
    state.open = null;
    state.dirty = false;
    applyView();
    await reload({ quiet: true });
    say(BIN + 'へ入れました');
}

/// 通知の設定。**通知の設定はデスクトップ版でもできる。通知を出すのは主に iPhone 版である。**
///
/// デスクトップ版は閉じている時間のほうが長く、閉じている間の通知は表示できないため。
/// デスクトップ版が通知を出すのは「開いている間に来た時刻の分」だけである。同じフォルダを参照している
/// iPhone 版は、アプリを閉じていても通知を出す。
async function cmdRemind() {
    const kind = await askPick('いつ知らせるか', [
        { name: '一度だけ知らせる', value: 'once' },
        { name: '毎日', sub: '例: 09:00', value: 'daily' },
        { name: '毎週', sub: '例: 月 09:00', value: 'weekly' },
        { name: '毎月', sub: '例: 1 09:00', value: 'monthly' },
        { name: '（やめる）', value: 'off' },
    ], '通知は iPhone に届きます（このアプリを開いているあいだは、ここでも通知します）');
    if (kind === null) return;
    if (kind === 'off') {
        if (await editNote(async (t) => {
            const a = (await ask('setfield', { text: t, key: 'remind' })).text;
            return (await ask('setfield', { text: a, key: 'repeat' })).text;
        })) say('通知をやめました');
        return;
    }
    if (kind === 'once') {
        const v = await askText('いつ', ymdNow(), '2026-09-10 09:00 の形で');
        if (v === null || !v.trim()) return;
        if (await editNote((t) => ask('setfield', { text: t, key: 'remind', value: v.trim() })
            .then((r) => r.text))) say('通知を設定しました: ' + v.trim());
        return;
    }
    const hint = { daily: '09:00', weekly: '月 09:00', monthly: '1 09:00' }[kind];
    // 入力欄の見出しは日本語で表示する（`daily` のような内部の値を表示しないため）。
    const v = await askText('繰り返し（' + ({ daily: '毎日', weekly: '毎週', monthly: '毎月' }[kind] || kind) + '）', hint,
        '毎日は 09:00、毎週は 月 09:00、毎月は 1 09:00');
    if (v === null || !v.trim()) return;
    if (await editNote((t) => ask('setfield', { text: t, key: 'repeat', value: kind + ' ' + v.trim() })
        .then((r) => r.text))) say('繰り返しを設定しました');
}

function ymdNow() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' 09:00';
}

async function cmdExport() {
    const how = await askPick('どの形で書き出すか', [
        { name: 'Markdown', sub: 'ノートそのまま（前書きも含む）', value: 'md' },
        { name: 'HTML', sub: '読める形、1 つで完結', value: 'html' },
        { name: 'PDF', sub: '読める形を刷る', value: 'pdf' },
    ]);
    if (how === null) return;
    const name = stem();
    try {
        if (how === 'md') {
            // **ファイルと同じ文字にする。** 画面が保持している文字は最後の改行が
            // 無いので、そのまま書き出すと**元のノートと1バイト異なるため。**
            // 選択肢に「ノートそのまま」と表示している以上、内容を一致させる。core も保存の際に同じ改行を1文字足している。
            const text = whole();
            const at = await window.amber.saveText(
                name + '.md', text.endsWith('\n') ? text : text + '\n');
            if (at) say('書き出しました: ' + at);
            return;
        }
        const body = (await ask('html', { text: whole() })).html || '';
        const page = onePage(state.open.title || name, await inlinePictures(body));
        const at = how === 'html'
            ? await window.amber.saveText(name + '.html', page)
            : await window.amber.savePDF(name + '.pdf', page);
        if (at) say('書き出しました: ' + at);
    } catch (e) {
        say('書き出せません: ' + why(e));
    }
}

/// **画像を、書き出す 1 つの HTML の中へ埋め込む**（依頼 435）。
///
/// メニューは「1 つで完結」と表示しているため、画像を `attachments/…` のような
/// **隣のファイルを指すパス**のままにしない。パスのままの HTML を人に送ると、
/// 受け取った側では画像が表示されないため。
///
/// 読み込めない画像は、パスのまま残す。消すと「あったはずのものが無い」状態に
/// なり、そのほうが原因を特定しにくいため。
async function inlinePictures(html) {
    const dir = state.open ? dirOf(state.open.path) : '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    for (const img of doc.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) continue;
        try {
            const got = await window.amber.fileBytes(absPath(src, dir));
            if (got && got.b64) img.src = 'data:image/' + (got.ext || 'png') + ';base64,' + got.b64;
        } catch { /* 読み込めない画像は、パスのまま残す */ }
    }
    return doc.body.innerHTML;
}

/// 1 つのファイルで完結する HTML を作成する。
///
/// **外部のファイルを参照しない。** 字体は、開く環境にあるものだけを指定する。
/// 別の環境で開いても文字の形が崩れないようにするため。画像は `inlinePictures` が
/// HTML の中へ埋め込んである。
function onePage(title, body) {
    return '<!doctype html><html lang="ja"><head><meta charset="utf-8">'
        + '<title>' + escapeHtml(title) + '</title><style>'
        + 'body{max-width:44rem;margin:3rem auto;padding:0 1.4rem;'
        + 'font:16px/1.9 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Yu Gothic UI",sans-serif;'
        + 'color:#2a2011;background:#fffdf8}'
        + 'h1,h2,h3,h4{line-height:1.4;margin:1.6em 0 .5em}'
        + 'h2{padding-bottom:.2em;border-bottom:1px solid #efe6d4}'
        + 'pre>code.language-amber{color:#b5760f;display:block;line-height:1}'
        + 'code{font:.88em/1.6 ui-monospace,Menlo,monospace;background:#f3ecdf;'
        + 'border:1px solid #efe6d4;border-radius:5px;padding:.1em .35em}'
        + 'pre{padding:11px 14px;overflow-x:auto;background:#f3ecdf;'
        + 'border:1px solid #efe6d4;border-radius:9px}'
        + 'pre code{background:none;border:0;padding:0}'
        + 'blockquote{margin:.85em 0;padding:.1em 0 .1em 1em;border-left:3px solid #e4d9c4;color:#6b5a41}'
        + 'table{border-collapse:collapse}th,td{border:1px solid #e4d9c4;padding:5px 11px}'
        + 'th{background:#f3ecdf}img{max-width:100%;height:auto;border-radius:8px}'
        + 'hr{border:0;border-top:1px solid #e4d9c4;margin:1.6em 0}'
        + 'a{color:#b5760f}li.task{list-style:none;margin-left:-1.35em}'
        + '.box{display:inline-block;width:1.35em;background:none;border:0;'
        + 'color:#b5760f;font-size:1.05em}'
        + '</style></head><body>' + body + '</body></html>';
}

/// フォルダに付けられる十一色。**色の表は core から取得する。**
///
/// デスクトップ版と iPhone 版（`Colouring.palette`）がそれぞれ表のコピーを持つと、
/// 片方だけ直したときに色がずれる。iPhone 版で付けた色が Mac で別の色に
/// 表示されないように、表は core の一か所だけに置くため。
let PALETTE = [];

async function loadPalette() {
    try {
        const r = await ask('palette', {});
        PALETTE = (r.colors || []).map((c) => [c.hex, c.name]);
    } catch {
        // 色の表を取得できない場合は、色を付けられないだけにする。デスクトップ版の起動は止めないため。
        PALETTE = [];
    }
}

/// フォルダに色を付ける。**利用者がフォルダを右クリックしたときだけ呼ぶ。**
///
/// ⚙ のメニューから呼ぶと、どのフォルダが対象なのかが画面に表示されない。
/// 対象のフォルダを利用者が自分で指定できるように、右クリックのメニューに置くため。
async function cmdColor(folder) {
    const what = folder || (state.dest.kind === 'book' ? state.dest.what : '');
    if (!what) {
        say('色を付けるフォルダを右クリックしてください');
        return;
    }
    const hex = await askPick('「' + bookLabel(what) + '」の色', [
        { name: '（色を外す）', value: '' },
        ...PALETTE.map(([h, n]) => ({ name: n, sub: h, value: h })),
    ]);
    if (hex === null) return;
    try {
        await ask('color', { path: rootOf(what), folder: relOf(what), color: hex || null });
        // 色の一覧は保存ディレクトリごとに保存されるため、一覧を読み直して表示に反映する。
        await reload({ quiet: true });
    } catch (e) {
        say('色を付けられません: ' + why(e));
    }
}

/// バックアップ。**利用者にバックアップの範囲を選択させる。**
///
/// 範囲は四つ（すべて／フォルダ一つ／タグの付いたもの／このノート 1 つ）で、
/// iPhone 版と同じ選択肢を出す。同じ操作が端末によって異なることを防ぐため。
///
/// zip の名前には、中に何が入っているかを書く（`仕事-2026-09-06.zip`）。
/// 名前がすべて `backup.zip` だと、利用者がどれがどれかを区別できないため。
async function cmdBackup() {
    const here = state.dest.kind === 'book' ? state.dest.what : '';
    // zip には保存ディレクトリ一つぶんが入る。保存ディレクトリが二つ以上ある場合は、「すべて」も保存ディレクトリごとに出す。
    const items = state.places.map((p) => ({
        name: 'すべて' + (manyPlaces() ? '（' + p.name + '）' : ''),
        sub: 'ノートも画像も、まるごと一つに', value: ['all', p.dir, p.dir],
    }));
    for (const b of state.books || []) {
        items.push({ name: 'フォルダ: ' + bookLabel(b), sub: b === here ? 'いま見ているところ' : '', value: ['book', relOf(b), rootOf(b)] });
    }
    // タグは使われている件数の多い順（`tagsOf`）に並べる。残したいまとまりが
    // 一覧の上のほうに表示されることが多いため。
    // タグは**いま表示している保存ディレクトリ**の中から集める。
    const tagRoot = rootOf(hereDir());
    for (const [t, n] of tagsOf(state.notes.filter((x) => x.root === tagRoot)).slice(0, 20)) {
        items.push({ name: 'タグ: #' + t, sub: n + ' 件・フォルダをまたいで集めます'
            + (manyPlaces() ? '（' + bookName(tagRoot) + '）' : ''), value: ['tag', t, tagRoot] });
    }
    if (state.open) {
        items.push({ name: 'このノート 1 つ', sub: shortPath(state.open.path), value: ['note', state.open.path, rootOf(state.open.path)] });
    }
    const pick = await askPick('どこまで取っておきますか', items,
        '一つの zip にまとめます。いまあるノートは動きません');
    if (pick === null) return;
    const [scope, what, root] = pick;
    const into = await window.amber.pickFolder();
    if (!into) return;
    try {
        const r = await ask('backup', { path: root, scope, what, into });
        say(r.files + ' 件を保存しました: ' + shortPath(r.path || into));
    } catch (e) {
        say('保存できません: ' + why(e));
    }
}

/// 保存ディレクトリの外にある .md を、ノートとして取り込む。
///
/// iPhone 版と同じ機能をデスクトップ版にも置く。この機能が無いと、ほかのアプリから
/// 書き出した .md を、利用者が Finder で保存ディレクトリへ自分でコピーするしかないため。
///
/// **上書きせず、元のファイルも動かさない。** 同じ名前のノートがある場合は
/// `週報-2.md` にして両方残す。判断は core の `notebook::bring` が行う。
/// デスクトップ版と iPhone 版で別々に書くと、同じノートが端末によって別の名前で入るため。
/// 名前を変えた件数は数えて表示する。表示しないと、利用者は開いたノートが
/// 取り込んだものか、前からあったものかを区別できないため。
async function cmdBring() {
    const files = await window.amber.pickFiles([{ name: 'ノート', extensions: ['md', 'markdown', 'txt'] }]);
    if (!files || !files.length) return;
    try {
        // 取り込む先は、いま表示している保存ディレクトリの最上位のフォルダとする。
        const r = await ask('bring', { files, to: rootOf(hereDir()) });
        await reload({});
        // **取り込めなかった件数も表示する。** 十件選んで八件だけ取り込めた場合に
        // 何も表示しないと、利用者は二件が取り込まれていないことに気づけないため。
        const re = r.renamed ? '（' + r.renamed + ' 件は名前を変えました）' : '';
        const no = r.failed ? '。' + r.failed + ' 件は入れられませんでした' : '';
        say(r.put + ' 件をインポートしました' + re + no);
    } catch (e) {
        say('インポートできません: ' + why(e));
    }
}

// OneNote を取り込む（依頼 621）

/// 実行中の取り込み。**ダイアログを閉じても取り込みは続ける。**
/// 大きいノートブックは数分かかり、そのあいだ利用者にダイアログを表示させ続けないため。
/// 利用者がもう一度 ⚙ から開くと、進み具合のダイアログを再び表示する。
let oneRun = null;
/// 進み具合のダイアログを表示しているか（表示している場合は、ページを一つ書くたびに描き直す）。
let oneOpen = false;
let oneShown = 0;

/// OneNote を取り込む。**読み込みと書き出しはエンジン**（`amber_core::onenote`）が行う。
/// この関数は、利用者に取り込むものを選択させ、進み具合を表示するだけである。
async function cmdOneNote() {
    if (oneRun && !oneRun.over) { oneShow(); return; }
    const known = await window.amber.knownDirs();
    const from = await pickOneNote(known);
    if (!from) return;
    const to = await oneNoteOut(known);
    if (!to) return;
    await runOneNote(from, to);
}

/// 取り込むファイルを選択させる。ドキュメント・ダウンロード・デスクトップの直下にある
/// `.onepkg` を先に並べる。OneNote から書き出したファイルは、これらの場所にあることが多いため。
async function pickOneNote(known) {
    const dirs = [known.documents, known.downloads, known.desktop].filter(Boolean);
    let found = [];
    try { found = (await window.amber.onenote('onenote_find', { dirs })).found || []; } catch { /* 探せない場合も、利用者は自分でファイルを選択できる */ }
    const where = (at) => (at.startsWith(known.documents) ? 'ドキュメント'
        : at.startsWith(known.downloads) ? 'ダウンロード'
        : at.startsWith(known.desktop) ? 'デスクトップ' : shortPath(at));
    const day = (t) => { const d = new Date(t * 1000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
    const items = found.map((f) => ({ name: f.name + '.onepkg', sub: [where(f.path), day(f.modified), sizeWords(f.bytes)].join(' · '), value: f.path }));
    items.push({ name: 'ファイルを選ぶ', sub: '.onepkg / .one', value: ' file' });
    items.push({ name: 'フォルダを選ぶ', sub: '.one が入ったフォルダ', value: ' dir' });
    const go = await askPick('OneNote を取り込む', items,
        '書き出し方: OneNote の ファイル → エクスポート → ノートブック → .onepkg', true);
    if (go === null) return null;
    if (go === ' file') return window.amber.pickFile([{ name: 'OneNote', extensions: ['onepkg', 'one', 'onetoc2'] }]);
    if (go === ' dir') return window.amber.pickFolder();
    return go;
}

/// 書き出し先を選択させる。**一度選択された書き出し先は保存する**（`onenoteOut`）。
///
/// 保存した書き出し先が**どの保存ディレクトリの中にも無くなっていた場合は、もう一度選択させる。**
/// 利用者が ⚙「保存ディレクトリ」から外したフォルダには、書き出さないため。
/// また、保存ディレクトリの外に書き出したノートは左の列に表示されないため。
async function oneNoteOut(known) {
    // **区切りは `/` と `\\` の両方で判定する。** `placeOf` は `/` だけで判定するため、
    // Windows のパスはどの保存ディレクトリの中にも無いと判定される。その結果、毎回
    // 書き出し先を訊いたうえに、入れ子の保存ディレクトリを作ってしまうため。
    const inside = (dir) => state.places.some((p) => dir === p.dir
        || dir.startsWith(p.dir + '/') || dir.startsWith(p.dir + '\\'));
    const saved = (await window.amber.recall()).onenoteOut;
    if (typeof saved === 'string' && saved && inside(saved)) return saved;
    const sep = known.sep || '/';
    const docs = known.documents ? known.documents + sep + 'OneNote' : '';
    const here = state.places.length ? rootOf(hereDir()) : '';
    const items = [];
    if (docs) items.push({ name: 'ドキュメント／OneNote', sub: '新しい保存ディレクトリとして追加します（おすすめ）', value: 'new' });
    if (here) items.push({ name: '「' + bookName(here) + '」の中の「OneNote」フォルダ', sub: 'いまの保存ディレクトリの下に作ります', value: 'in' });
    items.push({ name: 'フォルダを選ぶ', sub: '選択したフォルダを保存ディレクトリとして追加します', value: 'pick' });
    const go = await askPick('どこへ書き出しますか', items,
        '選択した場所は記憶されます。⚙ →「保存ディレクトリの追加・変更・削除」で削除した場合は、次回また確認します', true);
    if (go === null) return null;
    let dir = go === 'new' ? docs : go === 'in' ? here + sep + 'OneNote' : await window.amber.pickFolder();
    if (!dir) return null;
    try {
        await ask('place', { dir });
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
    // 書き出し先が保存ディレクトリの外にある場合は、保存ディレクトリとして追加する（中にある場合は、すでに左の列に表示される）。
    if (!inside(dir) && !(await putPlace(dir))) return null;
    window.amber.remember({ onenoteOut: dir });
    return dir;
}

async function runOneNote(from, to) {
    oneRun = { name: leafOf(from), rows: [], skipped: [], over: false, pages: 0, pictures: 0, failed: 0, to };
    const run = oneRun;
    run.title = '「' + run.name + '」を読んでいます';
    oneShow();
    let got;
    try {
        got = await window.amber.onenote('onenote_open', { path: from });
    } catch (e) {
        run.over = true;
        window.amber.onenote('onenote_close', {}).catch(() => {});
        // **読み込めなかったことは、ダイアログに表示する。** 下のラベルは 2 秒で消えるため、
        // ラベルだけで知らせると、利用者には何も起きなかったのと区別できないため。
        // **ダイアログを閉じていた場合も、もう一度開いて結果を表示する。**
        run.title = '「' + run.name + '」を取り込めませんでした';
        run.trouble = oneTrouble(why(e));
        oneShow();
        return;
    }
    run.rows = (got.units || []).map((u) => ({
        name: [...(u.groups || []), u.name].join('／'), pages: u.pages, state: 'wait',
    }));
    // **読み込めなかった `.one` は、行とは別に保持する**（依頼 715）。
    // 行の番号は core の `units` と一対一で対応し、`onenote_write` にそのまま渡す。
    // 行に混ぜると、書き出すセクションが一つずれるため。
    run.skipped = got.skipped || [];
    run.failed += run.skipped.length;
    if (!run.rows.length) {
        run.over = true;
        window.amber.onenote('onenote_close', { key: got.key }).catch(() => {});
        if (run.skipped.length) {
            // 一つも読み込めなかった場合。**どのファイルがなぜ読み込めなかったかは、下の行に表示される。**
            run.title = '「' + run.name + '」の ' + run.skipped.length + ' 本とも読めませんでした';
            run.trouble = { what: 'どれも読める形ではありませんでした',
                hint: '下の行の「元の文言」をそのまま伝えてもらえると、原因が分かります', raw: '' };
        } else {
            run.title = '「' + run.name + '」には、セクションがありませんでした';
            run.trouble = { what: '取り込むページが見つかりませんでした', hint: 'OneNote で ファイル → エクスポート → ノートブック → .onepkg を書き出して、それを選んでください', raw: '' };
        }
        oneShow();
        return;
    }
    run.title = 'OneNote を取り込んでいます';
    for (let i = 0; i < run.rows.length; i += 1) {
        const row = run.rows[i];
        row.state = 'now';
        if (oneOpen) oneShow();
        try {
            const w = await window.amber.onenote('onenote_write', { key: got.key, i, to });
            row.state = 'done';
            run.pages += w.pages;
            run.pictures += w.pictures;
            run.dir = run.dir || w.dir;
        } catch (e) {
            // **一つのセクションを書き出せなくても、残りは書き出す。** 書き出せなかったセクションは行に表示する。
            row.state = 'fail';
            row.why = why(e);
            run.failed += 1;
        }
    }
    await window.amber.onenote('onenote_close', { key: got.key }).catch(() => {});
    run.over = true;
    await reload({});
    const pics = run.pictures ? '・画像 ' + run.pictures + ' 枚' : '';
    const bad = run.failed ? '。' + run.failed + ' セクションは書けませんでした' : '';
    run.title = '取り込みました: ' + run.pages + ' ページ' + pics + bad;
    say(run.title + '。左の列の「' + bookName(rootOf(to)) + '」に入っています');
    if (oneOpen) oneShow();
}

/// 読み込めなかった理由を、利用者が読める文に変換する。**先頭のパスは除く。**
/// エラーの先頭には `C:\\Users\\…\\x.one を開けません:` が付いており、そのままでは
/// ダイアログの幅で理由の部分が切れて表示されないため。
function oneTrouble(text) {
    const raw = String(text || '').replace(/^.*を開けません:\s*/, '');
    const low = raw.toLowerCase();
    // Windows の「別のプロセスが使用中」（os error 32）。OneNote が開いている `.one` で発生する。
    if (/os error 32|os error 33|being used by another process|別のプロセス/.test(low)) {
        return { what: 'OneNote がこのファイルを使っているので、読めません',
            hint: 'OneNote で ファイル → エクスポート → ノートブック → .onepkg を書き出して、それを選んでください', raw };
    }
    if (/unexpected end of file|unknown file format|malformed|not a (toc|section)/.test(low)) {
        return { what: 'OneNote のファイルとして読めませんでした',
            hint: '空か途中で切れているか、OneDrive 上にだけあってこのパソコンに落ちていないかもしれません。OneNote から .onepkg を書き出して選ぶのが確実です', raw };
    }
    if (/os error 5\b|permission denied|access is denied|アクセスが拒否/.test(low)) {
        return { what: 'このファイルを読む権限がありません',
            hint: 'ドキュメントなど自分のフォルダにコピーしてから選んでください', raw };
    }
    return { what: '読めませんでした',
        hint: 'OneNote で ファイル → エクスポート → ノートブック → .onepkg を書き出して、それを選ぶのが確実です', raw };
}

/// 進み具合のダイアログ。**ダイアログを閉じても取り込みは止まらない**（ダイアログにもそう表示する）。
function oneShow() {
    const run = oneRun;
    if (!run) return;
    const mark = { done: '✓ ', now: '▸ ', fail: '✗ ', wait: '　' };
    const items = run.rows.map((r) => ({
        name: mark[r.state] + r.name,
        sub: r.state === 'fail' ? '書けませんでした: ' + r.why : r.pages + ' ページ',
        value: ' row',
    }));
    // **読み込めなかった `.one` も並べる**（依頼 715）。フォルダの中の一つが読み込めなくても、
    // 残りは取り込み、読み込めなかったファイルをここに表示する。
    // ファイルの大きさも表示する。大きさと失敗の関係を、利用者と開発者が確認できるようにするため。
    for (const sk of run.skipped || []) {
        items.push({
            name: '✗ ' + sk.name,
            sub: '読めませんでした（' + sizeWords(sk.bytes) + '）: ' + sk.why,
            value: ' row',
        });
    }
    // **読み込んでいるあいだも、行を一つ表示する。** タイトルだけのダイアログでは、
    // 処理が止まっているのか動いているのかを利用者が区別できないため。
    if (!run.over && !run.rows.length) {
        items.push({ name: '▸ 読んでいます', sub: '大きいノートブックは数分かかります', value: ' row' });
    }
    // **理由と元の文言は、横に並べずに一行ずつ表示する。** 行の補足欄は一行で切れるため。
    // 対処の説明は、切れずに表示される下の補足欄（`foot`）に表示する。
    if (run.trouble) {
        items.push({ name: '✗ ' + run.trouble.what, value: ' row' });
        // 元の文言も表示する。問い合わせの際に利用者がこの文言を伝えると、原因を特定できるため。
        if (run.trouble.raw) items.push({ name: '元の文言: ' + run.trouble.raw, value: ' row' });
    }
    if (run.over && run.dir) items.push({ name: 'フォルダを開く', sub: shortPath(run.to), value: ' reveal' });
    const my = ++oneShown;
    oneOpen = true;
    const foot = run.trouble ? run.trouble.hint : (run.over ? '' : '閉じても、裏で続きます');
    sheet({ title: run.title, items, foot, bare: true }).then((v) => {
        if (my !== oneShown) return;
        oneOpen = false;
        if (v === ' reveal') revealAt(run.dir);
    });
}

/// バックアップから復元する。
///
/// **いまあるノートは消さない。** 復元の目的は消えたノートを取り戻すことで、
/// いま書いているノートを捨てることではないため。同じ名前のノートがある場合は
/// **いまのノートを残し**、残した件数を表示する。表示しないと、利用者は復元した
/// つもりのノートが戻っていないことに気づけないため。
async function cmdRestore() {
    const zip = await window.amber.pickFile([{ name: 'バックアップ', extensions: ['zip'] }]);
    if (!zip) return;
    const go = await askYes('「' + shortPath(zip) + '」から戻しますか');
    if (!go) return;
    try {
        const r = await ask('restore', { zip, to: rootOf(hereDir()) });
        await reload({});
        const kept = r.kept ? '（' + r.kept + ' 件は、いまのを残しました）' : '';
        say(r.put + ' 件を戻しました' + kept);
    } catch (e) {
        say('戻せません: ' + why(e));
    }
}

// 同期（Google Drive）

/// 同期の状態（メニューの横に表示する）。**利用者が押下する前に、いまの状態を表示する。**
let syncAccount = { signedIn: false };
function syncLabel() {
    if (!syncAccount.signedIn) return '同期していません';
    const who = syncAccount.who || {};
    const at = syncLast ? '・最終 ' + new Date(syncLast).toTimeString().slice(0, 5) : '';
    return 'Google Drive' + (who.email ? '（' + who.email + '）' : '') + at;
}
async function loadSync() {
    try { syncAccount = await window.amber.driveAccount(); } catch { syncAccount = { signedIn: false }; }
    // サインインしている場合は、定期の同期を開始し、一度同期する。
    // 起動の直後は少し待ってから同期する。一覧と画面を組み立てる前に裏で同期しないため。
    if (syncAccount.signedIn) { syncClock(); syncSoon(6000); } else { clearInterval(syncTick); syncTick = null; }
    drawSyncState();
}
// 起動の直後に一度、同期の状態を読み込む。メニューの横の状態を、押下する前から正しく表示するため。
// **会社向けのビルドでは、状態を問い合わせない**（依頼 602）。サインインの有無を
// 問い合わせること自体が、外部の認証情報の保存先にアクセスすることになるため。
officeReady.then(() => { if (!OFFICE) loadSync(); });

/* ファイル名はタイトルに合わせる（依頼 492）
 *
 * **どの名前にするかは core（`settle`）が決め、いつ改名するかはここで決める。**
 * タイトルの欄から出たとき（`titleDone`）は、その場で改名する。見出しや一行目でタイトルが決まる
 * ノートは、**そのノートから離れたとき**（別のノートを開く・ウィンドウから出る・
 * 入力が十秒止まったとき）に改名する。入力のたびに改名すると、「牛乳」を「牛乳と
 * パン」に直すあいだにファイルの名前が三度変わるため。
 */
/// 自動で改名するか。**総ざらいは、この設定を切ってから実行する。** 総ざらいは
/// 固定のファイル名で操作するため、名前が変わると次の項目がファイルを見つけられないため。
let nameAuto = true;
let nameTimer = null;

/// 改名したあと、パスで保持しているもの（タブ・戻る履歴・開いている
/// ノート・マージの記録）を新しいパスに更新する。フォルダの中のもの（履歴・保存した状態）は core が移す。
function afterRename(from, to) {
    for (const t of tabs) {
        if (t.path !== from) continue;
        t.path = to;
        if (t.keep && t.keep.open) t.keep.open = { ...t.keep.open, path: to };
    }
    if (showing === from) showing = to;
    for (let i = 0; i < trail.length; i += 1) if (trail[i] === from) trail[i] = to;
    if (incomings[from]) {
        incomings[to] = { ...incomings[from], path: to };
        delete incomings[from];
        window.amber.remember({ incomings });
    }
    if (incoming && incoming.path === from) incoming.path = to;
    if (state.open && state.open.path === from) {
        state.open = { ...state.open, path: to };
        window.amber.remember({ open: to });
    }
    rememberTabs();
    // ファイルの監視（`onChanged`）が、この変更を自分の書き込みとして読み飛ばせるようにするため。
    lastWrote = to;
    lastWroteAt = Date.now();
}

/// タイトルに合わせて改名する。改名した場合は新しいパス、改名しなかった場合は null を返す。
async function settleName(path) {
    if (!nameAuto || !path || state.guest || !placeOf(path)) return null;
    let r;
    try {
        r = await ask('settle', { path: rootOf(path), note: path });
    } catch (e) {
        say('名前を変えられません: ' + why(e));
        return null;
    }
    if (!r || !r.renamed) return null;
    afterRename(path, r.path);
    await reload({ quiet: true });
    // core が本文の画像のリンクも書き直した場合は、開いているノートを読み直す。
    if (r.rewrote && state.open && state.open.path === r.path && !state.dirty) {
        await openNote(r.path, { walking: true });
    }
    return r.path;
}

/// 入力が十秒止まったら、開いているノートの名前をタイトルに揃える。
function nameSoon() {
    if (!nameAuto) return;
    clearTimeout(nameTimer);
    nameTimer = setTimeout(() => {
        if (state.open && !state.dirty && !state.guest) settleName(state.open.path);
    }, 10_000);
}
window.addEventListener('blur', () => {
    if (state.open && !state.dirty && !state.guest) settleName(state.open.path);
});

/* 同期の実行
 *
 * **判断は core（`syncplan`）が行い、ファイルの送受信はここで行う。** 同期先の一覧を取得し、
 * core から手順を受け取って一つずつ実行し、完了したぶんを core に記録させる（`synced`）。
 * 途中で切れても、完了したぶんは記録に残るため、次回は続きから実行する。
 *
 * 同期する時機: 保存して三秒後・三十秒ごと・デスクトップ版に戻ったとき・サインインした
 * とき。**入力中のノートは書き換えない。** ダウンロードしたものは、ファイルが変わった
 * ときの処理（ファイルの監視 → 読み直す・入力中なら保存の際にマージする）で画面に反映される。
 */
let syncBusy = false;
/// 自動で同期するか。**総ざらいは、この設定を切ってから操作する**（保存のたびに裏で
/// 同期すると、総ざらいが確認している件数が変わるため）。手で呼ぶ `syncNow('手')` は、切っていても実行する。
let syncAuto = true;
let syncTimer = null;
let syncTick = null;
let syncLast = null;
let syncTrouble = '';
let syncLastReport = null;
/// 利用者が「あとで」を押下したか。デスクトップ版を開いているあいだだけ有効とし、
/// 次に開いた際は、また列を表示する（本人が決めた案い）。
let syncLater = false;
/// 同期に失敗しはじめた時刻（列に「hh:mm から」と表示する）。
let syncTroubleSince = null;
/// 同期した直後の件数（数秒だけ色つきの列に表示する）。
let syncFresh = null;
let syncFreshTimer = null;

function syncSoon(ms = 3000) {
    if (!syncAccount.signedIn) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => syncNow('保存'), ms);
}
function syncClock() {
    clearInterval(syncTick);
    syncTick = setInterval(() => syncNow('時計'), 30_000);
}
window.addEventListener('focus', () => { if (syncAccount.signedIn) syncNow('戻った'); });

/// 同期の対象。同期先を Drive にしてある保存ディレクトリのうち、読み込めているものだけを対象にする（依頼 511）。
const syncTargets = () => state.places.filter((p) => p.sync === 'drive' && !state.placeTrouble[p.dir]);

/// 同期先の一覧のうち、この保存ディレクトリのぶんを返す（パスは保存ディレクトリからの相対にする）。
///
/// **一つ目の保存ディレクトリは `ambər` の直下、二つ目からは `ambər/<at>/` に置く。**
/// いままでのノートを一つも動かさずに、二つ目の保存ディレクトリを追加できるようにするため。
/// `at` が '' のもの（一つ目）は、ほかの保存ディレクトリの接頭辞を持たないファイルすべてを受け持つ。
function remoteOf(all, place) {
    const others = state.places.map((p) => p.at).filter((a) => a && a !== place.at);
    const pre = place.at ? place.at + '/' : '';
    const out = [];
    for (const x of all) {
        if (pre) {
            if (!x.rel.startsWith(pre)) continue;
            out.push({ ...x, rel: x.rel.slice(pre.length) });
        } else {
            if (others.some((o) => x.rel.startsWith(o + '/'))) continue;
            out.push(x);
        }
    }
    return out;
}

/// 一度同期する。同期した件数を返す（試験が確認する）。
/// 保存ディレクトリごとに順に同期し、件数を合計する。`places` には保存ディレクトリごとの件数も残す。
/// 同期した直後の列に「仕事: アップロード1本」のように表示するため。
async function syncNow(reason) {
    const targets = syncTargets();
    if (!syncAccount.signedIn || syncBusy || !targets.length || state.guest) return null;
    if (!syncAuto && reason !== '手') return null;
    syncBusy = true;
    drawSyncState();
    const report = { reason, up: 0, down: 0, gone: 0, clash: 0, moved: 0, eyes: 0, trouble: [], places: {} };
    try {
        const snap = await window.amber.driveSnapshot();
        const all = snap.mine || [];
        let touched = false;
        let openTouched = false;
        // `key` は保存ディレクトリごとの件数の名前、`head` は問題の文の先頭に付ける名前である。
        const add = (key, head, one) => {
            for (const k of ['up', 'down', 'gone', 'clash', 'moved', 'eyes']) report[k] += one[k];
            for (const t of one.trouble) report.trouble.push(head + t);
            report.places[key] = one;
            touched = touched || one.touched;
            openTouched = openTouched || one.openTouched;
        };
        for (const place of targets) {
            const one = await syncPlace(place, remoteOf(all, place));
            add(place.name, manyPlaces() ? place.name + ' › ' : '', one);
        }
        // **ほかの人から受け取った共有フォルダを同期する**（RQ-F-SYN-23）。利用者には選択させない。
        if (snap.inbox) {
            const one = await syncInbox(snap.inbox, targets);
            if (one) add('共有フォルダ', '共有フォルダ › ', one);
        }
        if (touched) await reload({ quiet: true });
        // 開いているノートをダウンロードした場合。入力中でなければ、ダウンロードした内容で開き直す
        // （お知らせ欄と選択画面もここで表示される）。入力中なら、保存の際のマージに任せる。
        if (openTouched && state.open && !state.dirty && !calOn) {
            clearTimeout(readTimer);
            await syncRead(true);
            if (!state.dirty) await openNote(state.open.path, { walking: true });
        }
        syncLast = Date.now();
        syncTrouble = report.trouble.length ? report.trouble[0] : '';
        if (report.up + report.down + report.gone + report.clash + report.moved > 0) {
            syncFresh = { at: syncLast, ...report };
            clearTimeout(syncFreshTimer);
            syncFreshTimer = setTimeout(() => { syncFresh = null; drawSyncState(); }, 6000);
        }
    } catch (e) {
        syncTrouble = why(e);
        report.trouble.push(why(e));
    } finally {
        syncBusy = false;
        syncLastReport = report;
        if (syncTrouble) syncTroubleSince = syncTroubleSince || Date.now();
        else syncTroubleSince = null;
        drawSyncState();
    }
    return report;
}

// ファイルと同じ内容の本文を返す（依頼 676）。`read().text` は末尾の改行を持たないため、
// ディスクから読んだマージの基準の内容とマージすると、最後の行が `パンパン` のようにつながるため。
// アップロードする内容も、ファイルと同じ内容にそろえる。
const asFiled = (r) => (r.text || '') + (r.trailing_eol ? '\n' : '');

/// 一つの保存ディレクトリを同期する。`remote` はその保存ディレクトリのぶんの一覧（相対パス）。
///
/// core（`syncplan`・`synced`）は保存ディレクトリ一つの中だけを扱う。同期の記録
/// （`.amber/sync.json`）も保存ディレクトリの中にある。Drive 上のパスにだけ、`pre` を先頭に付ける。
/// 受け取った共有フォルダを同期する場合は、`place` に `{ dir, pre, parent }` を渡す。`pre` は Drive 上の
/// 共有フォルダのパス、`parent` はそのフォルダの ID である。アップロードと改名は、そのフォルダの中で行う。
async function syncPlace(place, remote) {
    const root = place.dir;
    const pre = place.pre !== undefined ? place.pre : place.at ? place.at + '/' : '';
    const parent = place.parent || undefined;
    const one = { up: 0, down: 0, gone: 0, clash: 0, moved: 0, eyes: 0, trouble: [], touched: false, openTouched: false };
    const plan = await ask('syncplan', { path: root, who: 'drive', remote });
    const done = [];
    const gone = [];
    const moved = [];
    // **開いているノートを書き換えたかを記録する。** ファイルの監視（`onChanged`）は、保存した
    // 直後の数秒間、そのノートの変更を自分の書き込みとして読み飛ばす。そのため、同期で
    // ダウンロードした内容が読み飛ばされ、画面が古いまま残ることがある。
    // 同期の処理が自分で開き直すのはこのためである（入力中なら開き直さず、保存の際にマージする）。
    for (const s of plan.steps || []) {
        const at = root + '/' + s.rel;
        const isOpen = !!(state.open && state.open.path === at);
        try {
            if (s.do === 'up') {
                const print = (await ask('syncprint', { path: at })).print;
                // 画像はバイト列のまま送る（画面の側を通さない・依頼 497）。
                const r = s.bin
                    ? await window.amber.driveUploadFile({ rel: pre + s.rel, file: at, print, id: s.id || undefined, parent })
                    : await window.amber.driveUpload({ rel: pre + s.rel, text: asFiled(await ask('read', { path: at })), print, id: s.id || undefined, parent });
                // **アップロードした内容のハッシュを渡す**（依頼 675）。渡さないと、同期の途中で入力した文字まで
                // アップロード済みとして記録される。その文字はアップロードされないまま、同期先の変更で上書きされるため。
                done.push({ rel: s.rel, id: r.id, tag: r.tag, hash: print });
                one.up += 1;
            } else if (s.do === 'down') {
                let downPrint = '';
                if (s.bin) {
                    await window.amber.driveDownloadFile({ id: s.id, to: at });
                } else {
                    const text = await window.amber.driveDownload(s.id);
                    downPrint = (await ask('syncdown', { path: at, text })).print || '';
                }
                const there = remote.find((x) => x.id === s.id);
                done.push({ rel: s.rel, id: s.id, tag: there ? there.tag : '', hash: downPrint });
                one.down += 1;
                one.touched = true;
                if (isOpen) one.openTouched = true;
            } else if (s.do === 'clash' && s.bin) {
                // **画像はマージできない。** この端末の画像を残し、同期先の画像は `名前.2.png` として
                // 同じフォルダに置く。どちらも失わないようにするため。`名前.2.png` は、次の同期でアップロードされる。
                const dot = at.lastIndexOf('.');
                let beside = at.slice(0, dot) + '.2' + at.slice(dot);
                for (let n = 3; n < 100; n += 1) {
                    try { await ask('syncprint', { path: beside }); } catch { break; }
                    beside = at.slice(0, dot) + '.' + n + at.slice(dot);
                }
                await window.amber.driveDownloadFile({ id: s.id, to: beside });
                const print = (await ask('syncprint', { path: at })).print;
                const r = await window.amber.driveUploadFile({ rel: pre + s.rel, file: at, print, id: s.id });
                done.push({ rel: s.rel, id: r.id, tag: r.tag, hash: print });
                one.up += 1;
                one.down += 1;
                one.touched = true;
            } else if (s.do === 'drophere') {
                // 同期先で削除され、この端末では変更していない場合。**ゴミ箱へ移す**（完全には削除しない）。
                await toBin(at);
                gone.push(s.rel);
                one.gone += 1;
                one.touched = true;
            } else if (s.do === 'dropthere') {
                await window.amber.driveTrash(s.id);
                gone.push(s.rel);
                one.gone += 1;
            } else if (s.do === 'movethere') {
                // この端末で改名した場合は、同期先も改名する（ID は変えない・依頼 492）。
                await window.amber.driveRename({ id: s.id, rel: pre + s.rel, parent });
                const there = remote.find((x) => x.id === s.id);
                done.push({ rel: s.rel, id: s.id, tag: there ? there.tag : '' });
                moved.push(s.rel);
                one.moved += 1;
            } else if (s.do === 'movehere') {
                // 同期先で改名された場合は、この端末でも改名する。
                const from = root + '/' + s.from;
                const wasOpen = !!(state.open && state.open.path === from);
                const r = await ask('syncmove', { path: root, from: s.from, to: s.rel });
                const there = remote.find((x) => x.id === s.id);
                done.push({ rel: r.rel, id: s.id, tag: there ? there.tag : '' });
                afterRename(from, r.path);
                one.moved += 1;
                one.touched = true;
                if (wasOpen) one.openTouched = true;
            } else if (s.do === 'clash') {
                // **両方で変更された場合は、マージする。** マージの基準（分かれる前の内容）は、
                // `synced` が保存しておいたものを使う。基準が無い場合は空とする。その場合は全体が
                // 競合した箇所になり、両方の内容を残して利用者が選ぶ。どちらの内容も失わないようにするため。
                const theirs = await window.amber.driveDownload(s.id);
                const ours = asFiled(await ask('read', { path: at }));
                const base = s.base ? (await ask('baseread', { path: root, hash: s.base })).text : null;
                const got = await ask('merge', { was: base || '', ours, theirs });
                // マージする前のこの端末の内容を履歴に保存する（Git の ORIG_HEAD と同じ考え方）。
                try { await ask('keep', { root, path: at, text: ours, gap: 0, force: true }); } catch { /* 履歴を保存できなくてもマージする */ }
                const print = (await ask('syncdown', { path: at, text: got.text })).print;
                const r = await window.amber.driveUpload({ rel: pre + s.rel, text: got.text, print, id: s.id });
                done.push({ rel: s.rel, id: r.id, tag: r.tag, hash: print });
                const there = remote.find((x) => x.id === s.id);
                noteIncoming(at, got, there && there.by ? there.by : 'ほかの端末');
                one.clash += 1;
                if (got.eyes) one.eyes += 1;
                one.touched = true;
                if (isOpen) one.openTouched = true;
            }
        } catch (e) {
            one.trouble.push(s.rel + ': ' + why(e));
        }
    }
    if (done.length || gone.length) await ask('synced', { path: root, who: 'drive', done, gone, moved });
    return one;
}

/// ほかの人から受け取った共有フォルダを同期する（RQ-F-SYN-23）。
///
/// 受け取るフォルダは、1 つ目の保存ディレクトリの直下に置く。フォルダの名前は core（`receive`）が決める。
/// 自分の保存ディレクトリの同期は、このフォルダを含めない（core の `syncplan` が除く）。
/// 中のノートは相手の Drive のフォルダへアップロードするため、相手とこちらの両方から見える。
async function syncInbox(inbox, targets) {
    const place = targets.find((p) => !p.at) || targets[0];
    if (!place) return null;
    let got;
    try {
        got = await ask('receive', { path: place.dir, id: inbox.id, name: inbox.name, by: inbox.by || '', today: today() });
    } catch (e) {
        return { up: 0, down: 0, gone: 0, clash: 0, moved: 0, eyes: 0, trouble: [why(e)], touched: false, openTouched: false };
    }
    const fresh = !state.shares.some((sh) => sh.at === got.path);
    const one = await syncPlace({ dir: got.path, pre: inbox.rel + '/', parent: inbox.id }, inbox.files || []);
    // 初めて受け取った場合は、左の列に共有フォルダを表示するため、一覧を読み直す。
    if (fresh) one.touched = true;
    return one;
}

/// 同期先とマージした記録（同期先から来た行・競合した箇所）を、そのノートについて保存する。
/// ノートを開いている場合は、お知らせ欄（`drawBand`）と選択画面を表示する。
function noteIncoming(path, got, who) {
    const rows = rowsOf(got.text);
    const entry = {
        path,
        came: got.came || [],
        both: got.both || [],
        eyes: !!got.eyes,
        who,
        spots: (got.spots || []).map((sp) => ({
            ours: rows.slice(sp.ours[0], sp.ours[0] + sp.ours[1]),
            theirs: rows.slice(sp.theirs[0], sp.theirs[0] + sp.theirs[1]),
        })),
        fields: got.fields || [],
    };
    incomings[path] = entry;
    window.amber.remember({ incomings });
    if (state.open && state.open.path === path) {
        incoming = entry;
        drawBand();
        paintIncoming();
    }
}

/// 同期のエラーを、利用者が読める文と、次に押下するボタンに変換する。
function syncTroubleFace(t) {
    const e = String(t || '');
    if (!navigator.onLine || /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EAI_AGAIN|socket hang up|network/i.test(e)) {
        return { text: 'インターネットに繋がっていないようです。次回接続時に同期します。', button: '接続確認する', go: 'retry' };
    }
    if (/サインインが切れ|invalid_grant|unauthorized|401/i.test(e)) {
        return { text: 'Google のサインインが切れています。もう一度サインインしてください。', button: 'Google でサインイン', go: 'signin' };
    }
    if (/insufficient|storage|quota|507/i.test(e)) {
        return { text: 'Google Drive の空きが足りないようです。空けてから、もう一度試してください。', button: 'もう一度試す', go: 'retry' };
    }
    return { text: e, button: 'もう一度試す', go: 'retry' };
}

/// **同期の状態を、一覧の先頭に表示する**（依頼 491・本人が決めた案甲）。
///
/// 色つきの列（`#syncsay`）を表示するのは、次の3 つの場合だけである。まだ同期を始めていない・
/// 同期に失敗している・同期した直後（数秒）。それ以外は一行（`#syncmark`）で表示する。
/// 画面の文字には「アップロード」「ダウンロード」「同期」を使う。
function drawSyncState() {
    const box = el('syncsay');
    const mark = el('syncmark');
    // 会社向けのビルドでは、この二つの要素を表示しない（依頼 602）。
    if (OFFICE) {
        for (const x of [box, mark]) { if (x) { x.hidden = true; x.innerHTML = ''; } }
        return;
    }
    const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
    const hide = (x) => { x.hidden = true; x.innerHTML = ''; };
    if (state.guest || !state.places.length) { hide(box); hide(mark); return; }
    const who = syncAccount.who || {};

    // **どの保存ディレクトリも「同期しない」の場合は、灰色の一行を表示する**（依頼 511）。
    // この場合はサインインを勧めない。利用者が同期したい場合は、保存ディレクトリの同期先から設定する。
    if (!state.places.some((p) => p.sync === 'drive')) {
        hide(box);
        el('syncmark').innerHTML = '';
        mark.innerHTML = '<span class="dot off"></span><span class="t">同期していません ・ どの保存ディレクトリも「同期しない」</span>'
            + '<button type="button">同期先を選ぶ</button>';
        mark.querySelector('button').onclick = () => cmdPlaces();
        mark.hidden = false;
        return;
    }

    // 一行で表示する場合。
    const line = (dot, text, act) => {
        mark.innerHTML = '<span class="dot ' + dot + '"></span><span class="t">' + escapeHtml(text) + '</span>'
            + (act ? '<button type="button">' + escapeHtml(act.name) + '</button>' : '');
        if (act) mark.querySelector('button').onclick = act.run;
        mark.hidden = false;
    };
    // 色つきの列で表示する場合。
    const column = (cls, head, text, acts) => {
        box.className = cls;
        box.innerHTML = '<b>' + escapeHtml(head) + '</b>' + (text ? '<span>' + escapeHtml(text) + '</span>' : '')
            + (acts && acts.length ? '<div class="act">' + acts.map((a, i) =>
                '<button type="button" data-n="' + i + '"' + (a.quiet ? ' class="quiet"' : '') + '>' + escapeHtml(a.name) + '</button>').join('') + '</div>' : '');
        for (const b of box.querySelectorAll('button')) b.onclick = acts[Number(b.dataset.n)].run;
        box.hidden = false;
    };

    if (!syncAccount.signedIn) {
        if (!syncLater) {
            hide(mark);
            column('before', 'まだ同期していません',
                'ノートはこのパソコンだけにあります。ほかの端末やグループの人と同じノートを使うには、Google でサインインします。',
                [{ name: '同期をはじめる', run: () => cmdSync() },
                 { name: 'あとで', quiet: true, run: () => { syncLater = true; drawSyncState(); } }]);
        } else {
            hide(box);
            line('off', '同期していません ・ ', { name: '同期をはじめる', run: () => cmdSync() });
        }
        return;
    }
    if (syncBusy) {
        hide(box);
        line('busy', '同期しています');
        return;
    }
    if (syncTrouble) {
        hide(mark);
        const f = syncTroubleFace(syncTrouble);
        column('bad', '同期できません（' + hhmm(syncTroubleSince || Date.now()) + ' から）', f.text,
            [{ name: f.button, run: async () => {
                if (f.go === 'signin') {
                    try { await window.amber.driveSignOut(); } catch { /* 認証情報はすでに無効になっている */ }
                    syncTrouble = ''; syncTroubleSince = null;
                    await cmdSync();
                    return;
                }
                syncNow('手');
            } }]);
        return;
    }
    if (syncFresh) {
        hide(mark);
        const partsOf = (r) => {
            const parts = [];
            if (r.up) parts.push('アップロード' + r.up + '件');
            if (r.down) parts.push('ダウンロード' + r.down + '件');
            if (r.gone) parts.push(BIN + 'へ' + r.gone + '件');
            if (r.clash) parts.push('同じ行を両方で直したノート' + r.clash + '件');
            if (r.moved) parts.push('名前の変更' + r.moved + '件');
            return parts;
        };
        // 保存ディレクトリが二つ以上ある場合は、**同期した保存ディレクトリの名前を先頭に付ける**（依頼 511）。
        // 通常の一行には名前を表示しない。名前が必要なのは、ファイルが同期されたときだけであるため。
        const each = Object.entries(syncFresh.places || {}).filter(([, r]) => partsOf(r).length);
        const text = manyPlaces() && each.length
            ? each.map(([name, r]) => name + ': ' + partsOf(r).join('・')).join('　')
            : partsOf(syncFresh).join('・');
        column('good', '同期しました（' + hhmm(syncFresh.at) + '）', text, []);
        return;
    }
    hide(box);
    line('', '同期しています' + (syncLast ? ' ・ 最終 ' + hhmm(syncLast) : '') + (who.email ? ' ・ ' + who.email : ''));
}

/// サインインに失敗したときのエラーを、**利用者が次に何をすればよいか**が分かる文に変換する。
function signInTrouble(err) {
    const e = String(err || '');
    if (/client_secret/i.test(e)) {
        return 'Google が「クライアント シークレット」を求めています。'
            + '手元のシークレットを ~/Library/Application Support/amber/google.json に'
            + ' {"secret": "…"} の形で置いて、もう一度試してください';
    }
    if (/access_denied/i.test(e)) {
        return 'Google がアクセスを拒否しました（アクセスをブロック）。Google Cloud のテストユーザーに、今回使用したアカウントを追加してください';
    }
    if (/時間切れ/.test(e)) return 'ブラウザで「許可」を押す前に、三分が過ぎました。もう一度試してください';
    if (/安全に置けません/.test(e)) return e;
    return 'サインインできませんでした: ' + e;
}

/// **保存ディレクトリの外から開いたファイルを、ambər に取り込む**（依頼 658・本人が決めた）。
///
/// **コピーではなく、移動する。** 元のファイルは削除されるため、押下する前に、そう表示した
/// 画面で一度確認する。利用者が知らずに元のファイルを削除する操作を作らないため。
///
/// 移動は core（`adopt`）が行う。手順は、コピー → 画像もコピー → 内容が同じか確認 →
/// **最後に元のファイルを削除**、である。一つでもコピーできなければ、何も削除しない。
async function guestAdopt() {
    if (!state.guest || !state.open) return;
    const at = state.open.path;
    // 取り込み先。**保存ディレクトリが二つ以上ある場合は、利用者に選択させる。** 自動で一つ目へ入れないため。
    let place = state.places[0];
    if (state.places.length > 1) {
        const pick = await askPick('どこに取り込みますか', state.places.map((p) => ({
            name: p.name, sub: shortPath(p.dir), value: p.dir,
        })), null, true);
        if (!pick) return;
        place = state.places.find((p) => p.dir === pick);
    }
    if (!place) { say('取り込む先がありません'); return; }
    // **「元のファイルは消えます」を、押下する前に表示する。**
    // 利用者が知らずに元のファイルを削除する操作を作らないため（本人が「本当に消す」を選んだ）。
    const txt = /\.txt$/i.test(at);
    const why2 = '元のファイルは消えます。'
        + (txt ? ' 一覧に出るように、名前を .md にします。' : '');
    const go = await askPick('「' + leafOf(at) + '」を ' + place.name + ' に取り込みますか',
        [{ name: '取り込む', sub: why2, value: 'go' }], why2, true);
    if (go !== 'go') return;
    // 未保存の変更がある場合は、先に保存する。コピーしたあとに保存すると、変更がコピーに含まれないため。
    if (state.dirty) await save();
    let got;
    try {
        got = await ask('adopt', { path: at, to: place.dir });
    } catch (e) {
        say('取り込めませんでした: ' + why(e));
        return;
    }
    state.dirty = false;
    await closeGuest();
    await reload({ quiet: true });
    await openNote(got.path);
    say('取り込みました' + (got.renamed ? '（同じ名前のノートがあったため、名前を変更しました）' : '')
        + (got.images ? ' ・ 画像 ' + got.images + ' 枚も一緒に' : ''));
}

// 同期の確認（依頼 655）

/// 「どのフォルダにも入っていないノート」を表す値（core の `notebook::LOOSE`）。
const LOOSE = '';

/// この保存ディレクトリのノートを、**最上位のフォルダごと**に数える。
///
/// **入れ子のフォルダのノートは、最上位のフォルダに数える。** たとえば `仕事/2026/見積.md` は
/// `仕事` の一件とする。深い階層まで並べると、選択肢が一画面に収まらないため。
///
/// **保存ディレクトリの直下のノートも数える。** 直下には `パスワード.md` のようなノートが
/// あることがあり、フォルダだけを並べると、直下のノートが利用者に知らされずにアップロードされるため。
function countTops(place) {
    const out = new Map();
    for (const n of state.notes) {
        if (n.root !== place.dir) continue;
        const rel = relOf(n.book || place.dir);
        const top = rel ? rel.split('/')[0] : LOOSE;
        out.set(top, (out.get(top) || 0) + 1);
    }
    return [...out.entries()].sort((a, b) => (a[0] === LOOSE) - (b[0] === LOOSE)
        || b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
}

/// 同期先の一覧を取得する関数。**試験で差し替えるための変数**（`ringNow` と同じ形）である。
/// preload が `window.amber` を凍結するため、`window.amber` の関数は試験で差し替えられないため。
let driveListNow = () => window.amber.driveList();

/// サインインした直後に一度だけ表示する。同期を始めたかどうかを返す。
///
/// **初期設定ではすべてをアップロードし、利用者があとで対象から外せる**（本人が決めた）。
/// 外す単位は最上位のフォルダである。**外しても同期先のファイルは削除しない。** これから
/// 同期しないだけとする。削除すると、家族の端末からもノートが消えるため。
///
/// **同期先にすでにノートがある場合は、文言を変える**（本人が書いた文）。
/// 「Drive に ambər のノートがあります。この端末に反映させます。」
/// 機種変更・二台目・入れ直しの場合は、この文言になる。
///
/// **保存ディレクトリが二つ以上ある場合は表示しない。** この画面は初回のためのもので、
/// 保存ディレクトリを二つ以上作った利用者は、同期の対象をすでに自分で決めているため。
async function firstSyncSheet() {
    const place = state.places[0];
    if (!place || state.places.length > 1 || OFFICE) return false;
    let remote = [];
    try {
        remote = remoteOf(await driveListNow(), place);
    } catch (e) {
        // **Drive に接続できない場合は、この画面を表示しない。** 表示しても押下した先で失敗し、
        // 「同期する」を押下したのに何も起きない状態になるため。エラーは画面の下に表示する一言（`say`）で知らせる。
        say('Drive に繋がりませんでした: ' + why(e));
        return false;
    }
    const there = remote.filter((x) => /\.(md|markdown)$/i.test(x.rel)).length;
    const tops = countTops(place);
    const here = tops.reduce((a, [, n]) => a + n, 0);
    const box = el('syncfirst');
    const rows = box.querySelector('.rows');
    const skip = new Set();

    const name = (top) => (top === LOOSE ? 'フォルダに入っていないノート' : top);
    const draw = () => {
        rows.innerHTML = '';
        for (const [top, n] of tops) {
            const r = document.createElement('div');
            r.className = 'r' + (skip.has(top) ? ' off' : '');
            const nm = document.createElement('span');
            nm.className = 'nm';
            nm.textContent = name(top);
            const cnt = document.createElement('span');
            cnt.className = 'n';
            cnt.textContent = n + ' 本';
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = skip.has(top) ? 'アップロードする' : 'アップロードしない';
            b.onclick = () => { if (skip.has(top)) skip.delete(top); else skip.add(top); draw(); };
            r.append(nm, cnt, b);
            rows.append(r);
        }
        rows.hidden = !tops.length;
    };

    // **文言は、同期の向きによって変える**（本人が書いた文）。
    const head = [];
    if (there) head.push('Drive に ' + BRAND + ' のノートがあります。この端末に反映させます。');
    if (here) head.push(there ? 'この端末のノートも、Drive にアップロードします。'
        : 'この端末のノートを、Drive にアップロードします。');
    if (!head.length) head.push('この端末と Drive を、これから同じにします。');
    box.querySelector('.hd').innerHTML = head.join('<br>');
    box.querySelector('.sub').textContent = there
        ? '同期先にあるノート ' + there + ' 本。この端末のノート ' + here + ' 本。'
        : 'この端末のノート ' + here + ' 本。';
    draw();
    box.hidden = false;
    return new Promise((done) => {
        const shut = async (go) => {
            box.hidden = true;
            if (!go) {
                // **「あとで」を押下した場合は、同期しない。** サインインしたまま初期設定が
                // 「同期する」だと、利用者が押下した覚えのないノートがアップロードされるため。
                place.sync = 'none';
                savePlaces();
                drawSyncState();
                done(false);
                return;
            }
            place.sync = 'drive';
            savePlaces();
            if (skip.size) {
                await ask('skipset', { path: place.dir, skip: [...skip] });
            }
            drawSyncState();
            await syncNow('手');
            done(true);
        };
        box.querySelector('.go').onclick = () => shut(true);
        box.querySelector('.later').onclick = () => shut(false);
    });
}

// はじめの案内（依頼 656）

/// 五つの吹き出し。**文は本人が書いた。**
///
/// 指す先は**左の列を上から**（カレンダー → 新しいノート → フォルダ）並べる。この
/// 並びは iPhone 版の一覧と同じ順に揃えてあるため（依頼 505・247）、両方の
/// amber で同じ案内を使える。最後の一つだけ、ノートを開いて書式のボタンの列（`#marks`）を指す。
///
/// **三つ目に指す先が無いのは、意図したものである。** 共有の項目は `state.shares` がある
/// 場合だけ表示されるため、初めて使う利用者の列には無い。そのため、吹き出しを画面の中央に
/// 置いて読ませる。文も、場所ではなく「何に使えるか」を説明している。
///
/// `office: false` は、会社向けのビルドで除く項目である（依頼 602 で共有を無効にしている）。
const TOUR = [
    { at: '#rail .dest[data-kind="cal"]', say: '予定表はここから。' },
    { at: '#new', say: 'ノートはここから。' },
    { at: null, office: false,
      say: '家族との買い物リストや、メモの共有に便利です。\nMarkdownの記法を知らなくても、ボタンでかんたんに書けます。' },
    { at: '#rail .head[data-head="フォルダ"]', say: 'フォルダとタグで整理できます。' },
    { at: '#marks', open: true, say: '見出し、表、チェックなど、ここから押すだけ。' },
];

/// 案内を表示しているか（Esc キーの処理から参照する）。
let tourOn = false;
let tourStop = null;

/// 指している要素を枠線で囲み、吹き出しを隣に置く。
///
/// **周りを暗くするには、枠線の影を広げる**（`box-shadow` を画面より大きくする）。
/// 四枚の板で囲う方法では、角の丸みと 1px のずれが出るため。
///
/// 吹き出しは右へ置き、入らなければ下へ、それも入らなければ上へ置く。**最後に必ず
/// 画面の中へ収める。** 狭いウィンドウで吹き出しが画面の外に出ると「次へ」を押下できず、
/// 案内を先へ進められなくなるため。
function tourPlace(mark) {
    const ring = document.querySelector('#tour .ring');
    const bub = document.querySelector('#tour .bub');
    const veil = document.querySelector('#tour .veil');
    const pad = 4;
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (!mark) {
        ring.hidden = true;
        // 指す先の無い項目だけ、画面全体を暗い幕で覆う。
        veil.hidden = false;
        bub.style.left = Math.round((W - bub.offsetWidth) / 2) + 'px';
        bub.style.top = Math.round((H - bub.offsetHeight) / 2) + 'px';
        return;
    }
    const r = mark.getBoundingClientRect();
    ring.hidden = false;
    // **枠線の影を、そのまま暗い幕として使う。** 幕と影を重ねると濃さが足し算になり、
    // 後ろの画面がほとんど見えなくなるため。案内は「どこにあるか」を見せるものなので、
    // 後ろの画面が見えないと意味が無い。
    veil.hidden = true;
    ring.style.left = (r.left - pad) + 'px';
    ring.style.top = (r.top - pad) + 'px';
    ring.style.width = (r.width + pad * 2) + 'px';
    ring.style.height = (r.height + pad * 2) + 'px';
    const bw = bub.offsetWidth;
    const bh = bub.offsetHeight;
    let x = r.right + 14;
    let y = r.top - 6;
    if (x + bw > W - 12) {
        x = r.left;
        y = r.bottom + 14;
        if (y + bh > H - 12) y = r.top - bh - 14;
    }
    bub.style.left = Math.max(12, Math.min(x, W - bw - 12)) + 'px';
    bub.style.top = Math.max(12, Math.min(y, H - bh - 12)) + 'px';
}

/// 最後の項目のために、サンプルのノートを一つ開く。
///
/// **表示画面で開く。** 編集画面で開くと Monaco の `setValue` が変更イベントを起こし、
/// 利用者が触っていないサンプルの更新時刻が変わるため。案内はアップロードの直後に実行されるため、
/// 同期先には「この端末で編集した」と見える。表示画面なら Monaco を通らない。
async function tourOpenSample() {
    if (state.open) return true;
    const want = state.notes.find((n) => (n.title || '').includes('ようこそ')) || state.notes[0];
    if (!want) return false;
    if (view !== 'read') await setView('read');
    await openNote(want.path);
    return !!state.open;
}

/// 案内を表示する。`forced` の場合は、一度見ていても表示する（設定から呼ぶとき）。
///
/// **指す先が画面に無い項目は、通知せずに飛ばす。** `#marks` は `#work` の中に
/// あってノートを開くまで表示されず、共有の項目は共有を持っていない利用者の列には無い。
/// 無い要素を指して止まると、案内を先へ進められなくなるため。
/// **項目が一つも残らない場合は、何も表示しない。**
async function startTour(forced) {
    if (tourOn) return;
    // **保存ディレクトリの外から開いたファイルを表示しているときは、案内しない**（依頼 658）。
    // その利用者は開きたいファイルがあって起動したため、ファイルの上に案内を重ねない。
    if (state.guest) { if (forced) say('外のファイルを閉じてから、もう一度どうぞ'); return; }
    const rows = TOUR.filter((r) => !(OFFICE && r.office === false));
    const box = el('tour');
    const bub = box.querySelector('.bub');
    const text = bub.querySelector('.t');
    const count = bub.querySelector('.n');
    const next = bub.querySelector('.next');
    const stop = bub.querySelector('.stop');
    // 表示する項目を先に選ぶ。項目の数を「1 / 4」のように表示するため。
    const plan = [];
    for (const r of rows) {
        if (r.open && !(await tourOpenSample())) continue;
        if (r.at && !document.querySelector(r.at)) continue;
        plan.push(r);
    }
    if (!plan.length) {
        if (forced) say('いまは案内するところがありません');
        window.amber.remember({ toured: true });
        return;
    }
    tourOn = true;
    box.hidden = false;
    let n = 0;
    return new Promise((done) => {
        const shut = () => {
            if (!tourOn) return;
            tourOn = false;
            tourStop = null;
            box.hidden = true;
            window.amber.remember({ toured: true });
            done();
        };
        const draw = () => {
            const r = plan[n];
            text.textContent = r.say;
            count.textContent = (n + 1) + ' / ' + plan.length;
            next.textContent = n === plan.length - 1 ? 'はじめる' : '次へ';
            // **吹き出しの大きさは、文を書いたあとに測る。** 文の長さで吹き出しの高さが変わるため。
            tourPlace(r.at ? document.querySelector(r.at) : null);
        };
        next.onclick = () => { n += 1; if (n >= plan.length) shut(); else draw(); };
        stop.onclick = shut;
        tourStop = shut;
        draw();
    });
}

/// 初めて使う利用者に、続けて案内を表示する。**ようこそ画面を閉じたあとに呼ぶ。**
async function tourIfFirst(saved) {
    if (saved.toured) return;
    await startTour(false);
}

// ようこそ画面（依頼 654）

/// 初めて起動した利用者に表示する三行（**本人が決めた文**）。
///
/// **Markdown という語は、最後に一度だけ使う。** 対象の利用者は記法を知らない人なので、
/// 先に「きれい・簡単」を見せて、Markdown の説明を後ろに置くため。
///
/// **会社向けのビルドには表示しない**（本人が決めた）。三行のうち二行が共有の説明で、
/// 依頼 602 で共有を無効にしてある会社向けのビルドでは、事実と異なる説明になるため。
/// また、会社で使う利用者は**何のアプリかをすでに知っており**、必要なのは保存場所の設定だけであるため。
const HELLO_SELL = [
    ['家族やグループと、同じカレンダーを。', '予定表を共有できます。'],
    ['家族やグループと、同じノートを。', '買い物リストや旅行表など共有できます。'],
    ['プロの使うマークダウンで、美しく。', 'ボタンを押すだけで簡単にマークダウンを記載できます。'],
];

/// ようこそ画面を表示しているか。
let helloOn = false;

/// ようこそ画面を組み立てて表示し、利用者が選んだ操作に応じて閉じる。返す値は `'in'`（サインインした）・
/// `'skip'`（いまはしない）・`'place'`（会社向けのビルドで保存場所を選んだ）のいずれかである。
///
/// **押下できるものは二つだけにする。** 大きなボタン一つと、小さな文字のリンク一つである。
/// 三つ目を追加すると「どれでもよい」ように見え、初回の目的（同期まで進めること）が
/// 伝わらなくなるため。Esc キーは小さいリンクと同じ扱いにする（Esc キーを無効にすると、画面を閉じられなくなるため）。
function showHello() {
    const box = el('hello');
    if (!box) return Promise.resolve('skip');
    const sell = box.querySelector('.sell');
    const go = box.querySelector('.go');
    const skip = box.querySelector('.skip');
    box.querySelector('.brand').innerHTML = BRAND + ' へようこそ';
    sell.innerHTML = '';
    for (const [head, rest] of HELLO_SELL) {
        const li = document.createElement('li');
        const b = document.createElement('b');
        b.textContent = head;
        const tail = document.createElement('span');
        tail.className = 'rest';
        tail.textContent = rest;
        li.append(b, tail);
        sell.append(li);
    }
    // **押下したあとに何が起きるかを、ボタンに書く**（本人が決めた）。「始める」だけだと、
    // 押下した先で Google の同意画面が表示され、利用者が驚くため。もう一つのリンクも同じ言葉で揃える。
    go.textContent = 'Google アカウント連携して始める';
    skip.textContent = 'いまはアカウント連携しない';
    helloOn = true;
    box.hidden = false;
    document.body.classList.add('hello');
    return new Promise((done) => {
        const shut = (road) => {
            if (!helloOn) return;
            helloOn = false;
            box.hidden = true;
            document.body.classList.remove('hello');
            // **表示済みの記録は、画面を閉じたときに保存する。** 開いたときに保存すると、途中で
            // アプリが終了した場合に二度と表示されず、初めての利用者がこの画面を一度も見られないため。
            window.amber.remember({ greeted: true });
            done(road);
        };
        go.onclick = async () => {
            // **ここでは画面を閉じない。** ブラウザが開いているあいだ画面を残して
            // おかないと、戻ってきた利用者には「押下したのに何も起きなかった」ように
            // 見えるため（サインインには十数秒かかる）。
            const ok = await signInNow();
            shut(ok ? 'in' : 'skip');
        };
        skip.onclick = () => shut('skip');
        helloShut = shut;
    });
}

/// Esc キーでようこそ画面を閉じるための関数（`keydown` の処理から呼ぶ）。
let helloShut = null;

/// 会社向けのビルドの初回に、保存場所を確認する（依頼 654）。
///
/// **利用者が答えられる形で確認する。** 選択肢は「このまま使う」と「別のフォルダにする」の二つである。
/// 「保存ディレクトリ」の画面（追加・名前の変更・削除）には「このままでよい」の選択肢が無いため。
/// crmaine の同梱版が作った `~/Documents/amber` を `firstRoot()` が見つけ、すでに使える状態に
/// なっていることが多い。
///
/// 別のフォルダは、**保存ディレクトリを付け替える**（`placeMove`）。追加すると、空の
/// 保存ディレクトリが一覧に残り、二つ並ぶため。
async function officeFirstPlace() {
    const p = state.places[0];
    if (!p) return;
    const go = await askPick('ノートの保存場所', [
        { name: 'このまま使う', sub: shortPath(p.dir), value: 'keep' },
        { name: '別のフォルダにする', sub: '会社で置き場所が決まっているとき', value: 'move' },
    ], 'ここに置いた .md が、そのままノートになります', true);
    if (go === 'move') await placeMove(p);
}

/// 初回の起動かどうかを判定する。**「ノートが空か」では判定しない。** ノートを消して閉じた利用者に
/// 毎回表示されることを防ぐため（`seedWelcome` と同じ考え方）。
async function helloIfFirst(saved) {
    if (saved.greeted) return null;
    // **会社向けのビルドには、ようこそ画面を表示しない**（本人が決めた）。
    // 必要なのは保存場所の確認だけである。会社ではノートの保存場所が決まっている
    // （共有フォルダや、ロックの指定）ことが多いため。
    if (OFFICE) {
        window.amber.remember({ greeted: true });
        await officeFirstPlace();
        return 'place';
    }
    return showHello();
}

/// **Google のサインインは、この関数だけで行う**（依頼 654）。ようこそ画面（`#hello`）と
/// 「同期」のコマンドの両方から呼ぶ。二か所に書くと、片方だけ直したときに、
/// 「デスクトップ版のどこから操作したかで動作が異なる」不具合になるため。
///
/// サインインできたかどうかを返す。**失敗しても、もう一度は勧めない**（本人が決めた）。
/// 二度目の勧誘は利用者に嫌われるため。
async function signInNow() {
    say('ブラウザで Google にサインインしてください');
    let got;
    try { got = await window.amber.driveSignIn(); } catch (e) { got = { error: why(e) }; }
    if (!got || got.error) {
        // **消えない形で表示する。** 画面の下に表示する一言（`say`）は数秒で消え、見逃すと「押下したのに
        // 何も起きない」としか見えないため。
        await askPick('サインインできませんでした', [{ name: '閉じる', value: 0 }],
            signInTrouble(got ? got.error : '応答がありません'), true);
        return false;
    }
    await loadSync();
    const who = got.who || {};
    say('Google にサインインしました' + (who.email ? '（' + who.email + '）' : ''));
    return true;
}

/// 「同期」。**利用者が押下するのは3 つ、入力するのは Google のパスワードだけにする**（本人が決めた案 甲）。
/// 手順は、amber の中で「Google でサインイン」を押下 → ブラウザで「許可」→ デスクトップ版に戻る、である。
/// URL は入力させない。
async function cmdSync() {
    await loadSync();
    if (!syncAccount.signedIn) {
        const go = await askPick('同期', [
            { name: 'Google でサインイン', sub: 'ブラウザが開きます。「許可」を押したら ambər に戻ってください', value: 'in' },
        ], 'Mac と iPhone で同じノートを使えるようにします。amber が操作するのは、amber が作成したファイルのみです', true);
        if (go !== 'in') return;
        await signInNow();
        return;
    }
    const go = await askPick('同期', [
        // iPhone 版と同じく、すぐに同期する項目を置く。
        { name: 'いま同期する', sub: '三十秒待たずに、いま合わせます', value: 'now' },
        { name: '同期をやめる', sub: 'Google のサインインを外します。ノートは消えません', value: 'out' },
    ], 'いま: ' + syncLabel(), true);
    if (go === 'now') { syncNow('手'); return; }
    if (go !== 'out') return;
    try { await window.amber.driveSignOut(); } catch (e) { say('やめられません: ' + why(e)); return; }
    await loadSync();
    say('同期をやめました');
}

const SYNC_WORDS = { none: '同期しない', drive: 'Google Drive' };

/// ⚙「保存ディレクトリの追加・変更・削除」（依頼 511・本人が決めた三階層の画面）。
/// **一つの入口ですべての操作を行う。** 手順は、一覧 → 一つを選ぶ → 同期先／名前／場所／外す、である。
/// 同期の有効・無効もここで設定する（保存ディレクトリごとに同期先を持つ作りのため）。
async function cmdPlaces() {
    for (;;) {
        // **パスは一行に収める**（依頼 603）。深い階層に置いた保存ディレクトリのパスは 80 文字を
        // 超えることがあり、3 つや 4 つ並ぶと、名前よりパスのほうが目立つため。
        // 同期先は、**「同期しない」以外の場合だけ**表示する。
        // 同期していない利用者の一覧に、同じ文字が何行も並ぶことを防ぐため。
        const items = state.places.map((p, i) => ({
            name: p.name,
            sub: [shortPath(p.dir),
                  (!OFFICE && p.sync !== 'none') ? SYNC_WORDS[p.sync] : '',
                  state.placeTrouble[p.dir] ? '見つかりません' : '']
                .filter(Boolean).join(' ・ '),
            value: i,
        }));
        items.push({ name: '＋ 保存ディレクトリを追加', sub: 'フォルダを一つ選びます。中の .md がノートになります', value: ' add' });
        const go = await askPick('保存ディレクトリ', items,
            'ノートを置くフォルダ。いくつでも。同期先はフォルダごとに選べます', true);
        if (go === null) return;
        if (go === ' add') { await addPlace(); continue; }
        const p = state.places[go];
        if (!p) return;
        await placeSheet(p);
    }
}

/// 一つの保存ディレクトリのダイアログ（二階層目）。
async function placeSheet(p) {
    const go = await askPick(p.name, [
        // 会社向けのビルドには、同期先の項目そのものを表示しない（依頼 602）。
        ...(OFFICE ? [] : [{ name: '同期先', sub: SYNC_WORDS[p.sync]
            + (p.sync === 'drive' && !syncAccount.signedIn ? '（まだサインインしていません）' : ''), value: 'sync' }]),
        { name: '名前を変える', sub: '一覧での呼び名だけ。フォルダの名前は変わりません', value: 'name' },
        { name: '場所を変更する', sub: 'いままでのノートも一緒に移せます', value: 'dir' },
        { name: '外す', sub: 'ambər の一覧から外します。フォルダとノートはそのまま', value: 'drop' },
    ], shortPath(p.dir), true);
    if (go === 'sync') await placeSyncSheet(p);
    else if (go === 'name') await placeRename(p);
    else if (go === 'dir') await placeMove(p);
    else if (go === 'drop') await placeDrop(p);
}

/// 同期先（三階層目）。**同期しない／Google Drive** から選ぶ（iCloud・OneDrive はまだ作っていない）。
async function placeSyncSheet(p) {
    const who = syncAccount.who || {};
    const now = (k) => (p.sync === k ? 'いまはこれ' : '');
    const go = await askPick('「' + p.name + '」の同期先', [
        { name: '同期しない', sub: now('none') || 'このパソコンだけに置きます', value: 'none' },
        { name: 'Google Drive', sub: now('drive') || (syncAccount.signedIn ? who.email || '' : 'Google でサインインします'), value: 'drive' },
    ], 'iCloud と OneDrive には今後対応します', true);
    if (go === null || go === p.sync) return;
    if (go === 'drive' && !syncAccount.signedIn) {
        await cmdSync();
        if (!syncAccount.signedIn) return;
    }
    p.sync = go;
    savePlaces();
    drawRail();
    drawSyncState();
    if (go === 'drive') {
        syncSoon(1000);
        say('「' + p.name + '」を Google Drive と同期します');
    } else {
        say('「' + p.name + '」は同期しません（Drive にあるものはそのままです）');
    }
}

async function placeRename(p) {
    const to = await askText('「' + p.name + '」の新しい呼び名', p.name, 'フォルダの名前は変わりません');
    if (to === null || !to.trim() || to.trim() === p.name) return;
    const name = to.trim();
    if (state.places.some((x) => x !== p && x.name === name)) { say('「' + name + '」はもうあります'); return; }
    p.name = name;
    savePlaces();
    await reload({ quiet: true });
    say('「' + name + '」に変えました');
}

/// 保存場所を選択させる（追加するときも、変更するときも同じダイアログを使う）。
///
/// **クラウドのフォルダは、サービスの名前で選択させる。** どのサービスもデスクトップ版から見れば
/// ただのフォルダなので、amber は同期の仕組みを知らなくてよい。ただし、
/// `~/Library/Mobile Documents/com~apple~CloudDocs` のようなパスを覚えている利用者はいないため。
/// この端末に入っているサービスだけを並べる。クラウドのフォルダの直下には置かない。
/// 同期フォルダのルートにノートを置くと、ほかのファイルと混ざって分けられなくなるため。
async function pickPlaceDir(current) {
    // **会社向けのビルドでは、クラウドのフォルダを並べず、フォルダを選択する画面を直接開く**（依頼 602）。
    // クラウドのフォルダは同期のための選択肢で、残る選択肢が「別の場所を選ぶ」の一つだけになるため。
    if (OFFICE) return (await window.amber.pickFolder()) || null;
    let found = [];
    try { found = await window.amber.clouds(); } catch { /* クラウドのフォルダが一つも無い環境 */ }
    const here = current ? found.find((c) => current.startsWith(c.dir)) : null;
    const items = [
        ...found.map((c) => ({
            name: c.name,
            sub: c.dir === (here || {}).dir ? 'いまここ' : 'この中の「amber」に置く',
            value: c.dir,
        })),
        { name: '別の場所を選ぶ', sub: 'フォルダを一つ選びます', value: ' pick' },
    ];
    const go = await askPick(current ? 'どこへ' : '保存ディレクトリを追加', items,
        current ? 'いま: ' + shortPath(current) + (here ? '（' + here.name + '）' : '')
            : 'クラウドのフォルダを選ぶと、その仕組みで同期されます');
    if (go === null) return null;
    if (go === ' pick') return (await window.amber.pickFolder()) || null;
    const dir = go + '/amber';
    try {
        await ask('place', { dir });
    } catch (e) {
        say('作れません: ' + why(e));
        return null;
    }
    return dir;
}

/// ほかの保存ディレクトリと重なるか（同じ・中・外）を判定する。**保存ディレクトリは入れ子にしない。**
/// 同じノートが二つの保存ディレクトリから見えると、二度数えられ、二度同期されるため。
function overlaps(dir, except) {
    return state.places.some((x) => x !== except && (within(dir, x.dir) || within(x.dir, dir)));
}

async function addPlace() {
    const dir = await pickPlaceDir('');
    if (!dir) return;
    const name = await putPlace(dir);
    if (name) say('「' + name + '」を追加しました。同期する場合は「' + name + '」→「同期先」から設定してください');
}

/// 保存ディレクトリを一つ追加する（名前を返す。追加できなければ null を返す）。
/// **追加の処理はこの関数だけにする。** ⚙ から追加する場合も、OneNote の書き出し先を追加する場合も
/// この関数を通る（依頼 621）。処理を二つに分けると、Drive 上の保存先の名前の重複を
/// 避ける処理を、片方だけ忘れるため。
async function putPlace(dir) {
    if (state.places.some((x) => x.dir === dir)) { say('「' + bookName(dir) + '」はもう入っています'); return null; }
    if (overlaps(dir)) { say('そこは、ほかの保存ディレクトリと重なります（入れ子にはできません）'); return null; }
    const leaf = leafOf(dir) || 'ambər';
    let name = leaf;
    for (let n = 2; state.places.some((x) => x.name === name); n += 1) name = leaf + ' ' + n;
    // Drive 上の保存先（`ambər/<at>/`）。一つ目の保存ディレクトリのフォルダと名前が
    // 重なると、同期先の一覧で区別できないため、使われていない名前にする。
    const taken = new Set([
        ...state.places.map((x) => x.at),
        ...state.books.filter((b) => rootOf(b) === state.root).map((b) => relOf(b).split('/')[0]),
    ]);
    let at = name;
    for (let n = 2; taken.has(at); n += 1) at = name + ' ' + n;
    // **追加した直後は同期しない**（本人が決めた）。会社の共有フォルダを
    // 追加した利用者のノートを、利用者に知らせずに Drive へアップロードしないため。
    state.places.push({ name, dir, sync: 'none', at });
    savePlaces();
    await rewatch();
    await reload({ quiet: true });
    return name;
}

/// 保存ディレクトリの場所を変更する（以前の「保存場所」と同じ手順）。
async function placeMove(p) {
    const dir = await pickPlaceDir(p.dir);
    if (!dir || dir === p.dir) return;
    if (overlaps(dir, p) || within(dir, p.dir)) {
        say('そこは、ほかの保存ディレクトリと重なります（入れ子にはできません）');
        return;
    }
    // **保存ディレクトリを変更しても、いままでのノートは自動では移動しない。**
    // 新しいフォルダが空の場合、利用者が知らずに場所を変更すると、書いたノートが
    // すべて表示されなくなるため、移すかどうかを確認する（iPhone 版も同じく確認する）。
    const had = state.notes.filter((n) => n.root === p.dir).length;
    if (had > 0 && await askYes('いままでの ' + had + ' 件を、新しい場所へ移しますか')) {
        try {
            // **表示する件数は、ノートの件数にする。** `migrate` が返すのは移動した
            // ファイルの数（画像・履歴・`.amber` も含む）で、6 件のノートでも
            // 「14 件を移しました」と表示され、利用者には何の件数か分からないため。
            await ask('migrate', { from: p.dir, to: dir });
            say('ノート ' + had + ' 件を、画像と履歴ごと移しました');
        } catch (e) {
            // **移動に失敗した場合は、保存場所を変更しない。** 一部だけ移動した状態で
            // 新しい場所を表示すると、残りのノートが消えたように見えるため。
            say('移せません: ' + why(e));
            return;
        }
    }
    p.dir = dir;
    savePlaces();
    await rewatch();
    state.open = null;
    applyView();
    await reload({});
    say('保存場所を変えました: ' + shortPath(dir));
}

/// 保存ディレクトリを一覧から外す。**ファイルは削除しない**（外すのは ambər の設定だけ）。
async function placeDrop(p) {
    if (state.places.length < 2) {
        say('保存ディレクトリは、少なくとも一つ必要です。別のディレクトリにするなら「場所を変更する」を選択');
        return false;
    }
    const n = state.notes.filter((x) => x.root === p.dir).length;
    const ok = await askYes('「' + p.name + '」を ambər から外しますか（' + shortPath(p.dir)
        + ' と、中の ' + n + ' 件のノートはそのまま残ります）');
    if (!ok) return false;
    // 区切りは `/` と `\\` の両方で判定する（`within`）。Windows でも、外した保存ディレクトリの
    // ノートのタブを閉じるため。
    const inside = (at) => within(at, p.dir);
    state.places = state.places.filter((x) => x !== p);
    tabs = tabs.filter((t) => !inside(t.path));
    rememberTabs();
    if (state.open && inside(state.open.path)) { state.open = null; applyView(); }
    if (['book', 'place', 'share'].includes(state.dest.kind) && inside(state.dest.what)) {
        state.dest = { kind: 'all', what: '' };
    }
    savePlaces();
    await rewatch();
    await reload({});
    say('「' + p.name + '」を外しました（フォルダはそのままです）');
    return true;
}

/// 実行中の amber の版と保存場所を表示する。
///
/// **不具合の報告は、他の人を経由して届くことが多いため、この画面が必要である。** amber の画面は
/// crmaine の中でも動いており、crmaine は社内の Windows 端末に配布される。届く報告は
/// たいてい「amber が変です」だけで、どの版のどのエンジンかは書かれていない。
/// 3 つ（版・エンジン・保存場所）を押下すれば読める場所に表示しておくと、
/// 報告する側も確認する側も一度のやり取りで済むため。
///
/// **画面とエンジンの版を別々に表示する。** 同梱する際は実行ファイルだけを差し替え
/// られるため、二つの版が異なることがある。版の違いが原因のときに、
/// 版を一つしか表示していないと原因を特定できないため。
async function cmdAbout() {
    let engine = '（応答がありません）';
    try {
        const r = await ask('version', {});
        engine = 'amber-server ' + (r.amber || '?');
    } catch (e) {
        engine = '応答がありません: ' + why(e);
    }
    // **ダイアログのタイトルは空にし、各行の名前をタイトルの代わりにする。** 上に「ambər について」と書き、その下に
    // もう一度 ambər と表示すると、同じことを二度表示するだけになるため。
    await askPick('', [
        { name: '画面', sub: 'ambər ' + (await window.amber.appVersion() || '?'), value: null },
        { name: 'エンジン', sub: engine, value: null },
        // **保存ディレクトリは一つずつ、一行ずつ表示する**（依頼 603）。パスを `・` で
        // つないで一行にすると、保存ディレクトリが増えるほど横に伸び、
        // ダイアログからはみ出して読めなくなるため。
        ...(state.places.length
            ? state.places.map((p, i) => ({
                name: i === 0 ? '保存ディレクトリ' : '', sub: shortPath(p.dir), value: null }))
            : [{ name: '保存ディレクトリ', sub: '（まだ決めていません）', value: null }]),
    // **`bare` には真を渡す。** 渡さないと `bare ?? few`（3 つ以下なら隠す）が適用され、
    // 行が四つを超えたときに**絞り込みの欄が表示される。** この画面は参照のみで、絞り込む対象が無いため。
    // `false` は渡せない（`??` が置き換えるのは null と undefined だけなので、
    // 偽を渡しても通過し、同じく欄が表示されるため）。
    ], '不具合を伝えるときは、この3 つを添えてください', true,
       'Advanced Markdown Browser & Editor for Readability');
}

// 過去のバージョン

/// **読み直す**（F5・⌘R・依頼 604）。
///
/// ファイルの監視（`fs.watch`）は、**監視しているフォルダそのものが削除されると停止する。**
/// そのとき監視は `eyes` から外れるだけで、監視を再び開始しない。amber の外で
/// まとめて削除した・別の端末の同期がダウンロードした・ネットワーク上のフォルダが
/// 一度切断された、のどれでも「画面だけが古いまま」になる。
///
/// **実行すると必ず読み直す。** 監視を再び開始してから数え直し、開いている
/// ノートが削除されていれば閉じる（無いノートを表示し続けると、次の保存で
/// ファイルを作り直してしまうため）。
///
/// **入力中のノートは閉じない。** 入力している最中に実行しても、そのノートは開いたまま残す。
/// 読み直しで、まだ保存していない文字を失わないようにするため。
async function cmdRefresh() {
    say('読み直しています');
    await rewatch();
    const at = state.open ? state.open.path : null;
    await reload({});
    if (at && !state.dirty && !state.notes.some((n) => n.path === at)) {
        state.open = null;
        applyView();
    }
    say('読み直しました ・ ノート ' + state.notes.length + ' 本');
}

/// サンプルのノートを、いまの保存場所に置く。
///
/// **初回にサンプルが置かれなかった利用者のための操作である。** 自動で置くのは、ノートが
/// 一つも無いときの一度だけである。すでにノートがあるフォルダに三つのファイルを置くと、
/// 利用者のフォルダが散らかるため。それでも利用者がサンプルを求めた場合に入れられる場所が
/// 必要である（iPhone 版の設定にも同じものがある）。
async function cmdWelcome() {
    const go = await askYes('サンプルのノートを、いまの保存場所に入れますか');
    if (!go) return;
    try {
        const r = await window.amber.welcome(state.root);
        await reload({});
        say(r.put ? r.put + ' 件置きました' : 'もう入っています（同じ名前は飛ばしました）');
    } catch (e) {
        say('置けません: ' + why(e));
    }
}

/// ⌘S。**保存ではなく、いまのバージョンを残す操作とする。**
///
/// amber はキー入力の 0.9 秒後に保存するため、保存という操作が無い。それでも
/// 利用者は習慣で ⌘S を押す。何も起きないと「保存されたのか」と不安になり、
/// 「自動保存です」と表示しても役に立たないため。
///
/// ⌘S を押すと、いまのバージョンに**削除されない印**が付く。五十世代・三十日の上限から
/// 外れるため、利用者は「ここまでは正しく動く状態」を自分で記録できる。これは自動保存では
/// 作れない、利用者にしか分からない区切りである。
async function cmdKeepNow() {
    if (!state.open) return;
    if (state.dirty) await save();
    try {
        const r = await ask('keep', {
            root: rootOf(state.open.path), path: state.open.path, gap: 0, force: true, kept: true,
        });
        say(r.stamp ? 'いまのバージョンを残しました（これは消えません）' : 'このバージョンはもう残してあります');
    } catch (e) {
        say('残せません: ' + why(e));
    }
}

/// 履歴を表示する。対象はノートでもフォルダでもよい。
///
/// **過去のバージョンに戻しても、いまのバージョンは失わない。** 戻す前にいまの内容を一世代
/// 残すため、戻したあとでも元に戻せる。これが無いと「戻す」は取り返しの
/// つかない操作になり、利用者が押下をためらうため。
async function cmdHistory(at, isBook) {
    const path = at || (state.open && state.open.path);
    if (!path) { say('ノートかフォルダを選んでください'); return; }
    const root = rootOf(path);
    let r;
    try {
        r = await ask('history', { root, path });
    } catch (e) {
        say('履歴を読めません: ' + why(e));
        return;
    }
    const rows = r.versions || [];
    if (!rows.length) {
        await askPick('過去バージョン', [{ name: 'まだありません', value: null }],
            '書いて手を止めるたびに、一つずつ残ります（' + r.gens + ' 世代・'
            + r.days + ' 日ぶん）');
        return;
    }
    const items = rows.map((v) => ({
        name: v.when + (v.kept ? '  ★' : ''),
        // フォルダの履歴を表示するときは、どのノートの履歴かを表示する。表示しないと、
        // 複数のノートをまとめた一覧を利用者が読み分けられないため。
        sub: (isBook ? v.note + '  ' : '') + Math.round(v.bytes / 10) / 100 + ' KB',
        value: v,
    }));
    const pick = await askPick('過去バージョン', items,
        '選ぶと中身を見られます（' + r.gens + ' 世代・' + r.days + ' 日ぶん残ります）');
    if (!pick) return;
    const note = isBook ? root + '/' + pick.note : path;
    let old;
    try {
        old = (await ask('oldtext', { root, path: note, stamp: pick.stamp })).text;
    } catch (e) {
        say('読めません: ' + why(e));
        return;
    }
    const go = await askPick(pick.when + ' のバージョン', [
        { name: 'このバージョンを見る', sub: '参照のみです。いまのノートは変更されません', value: 'peek' },
        { name: 'このバージョンに戻す', sub: 'いまのバージョンも一つ残ります', value: 'back' },
        { name: pick.kept ? '保護をやめる' : 'このバージョンを保護する',
          sub: '保護したものは、古くなっても消えません', value: 'mark' },
    ], shortPath(note) + '  ·  ' + old.length + ' 文字');
    if (go === null) return;
    if (go === 'mark') {
        await ask('keepmark', { root, path: note, stamp: pick.stamp, kept: !pick.kept });
        say(pick.kept ? '保護をやめました' : '保護しました（古くなっても消えません）');
        return;
    }
    if (go === 'peek') {
        await openGuestText(pick.when + ' のバージョン', old);
        return;
    }
    // **戻す前に、いまの内容を一世代残す。** 戻したあとでも元に戻せるようにするため。
    await ask('keep', { root, path: note, gap: 0, force: true });
    await ask('write', { path: note, text: old, force: true });
    await reload({});
    if (state.open && state.open.path === note) await openNote(note);
    say(pick.when + ' のバージョンに戻しました（いまのバージョンも残してあります）');
}

/// 過去のバージョンを、参照のみのノートとして開く。
///
/// **いまのノートは書き換えない。** 利用者が内容を確認してから戻すかを決められないと、
/// 名前と日付だけで決めることになるため。
async function openGuestText(title, text) {
    const at = await window.amber.scratch(title + '.md', text);
    if (!at) return;
    await openGuest(at);
}

// ダイアログ

/// コマンドを選ぶ・文字を入力する・一つ選ぶ、の三つを 1 つのダイアログで行う。
///
/// **ダイアログを3 つに分けない。** 別々に書くと、少しずつ異なる「Esc で閉じる」処理が3 つでき、
/// そのうち一つだけ閉じなくなる不具合が起きやすいため。ダイアログを閉じる処理はここだけにする。
///
/// `items` があれば選ぶダイアログ、無ければ文字を入力するダイアログになる。返すのは選んだ値
/// （または入力した文字）で、利用者が取り消したときは `null`。
let sheetDone = null;

/// アプリの名前を、ロゴの表記で表示するための HTML。
///
/// **ここだけ HTML を通す。** タイトル（`.hd`）と補足（`.foot`）は
/// `textContent` のままにする。タイトルと補足にはノートの名前が入る（「ゴミ箱へ
/// 入れる」など）ため、HTML として扱うと、利用者が書いた文字がタグとして解釈されるため。
/// アプリの名前は amber が書いた固定の文字列なので、ここだけ HTML を通してよい。
const BRAND = 'amb<span class="s">ə</span>r';

/// 一度に描画する行の上限。**絞り込みの対象の数ではなく、描画する数である。**
const SHEET_ROWS = 200;

function sheet({ title, value, placeholder, items, foot, bare, brand }) {
    closeSheet(null);
    const veil = el('veil');
    const input = veil.querySelector('input');
    // **選択肢が4つ以下の場合は、入力欄を表示しない。**
    //
    // 選択肢が少なく、絞り込む必要が無いため。また、「はい／やめる」の二択に
    // 入力欄が表示されていると「何か入力するものがある」ように見え、
    // 利用者の操作が止まるため（ゴミ箱へ入れるときも同じ）。
    //
    // 入力欄の要素は削除しない。上下キーと Enter キーを受けているのはこの欄なので、
    // 削除するとキーボードで選べなくなるため。表示しないだけにする。
    const few = items ? items.length <= 4 : false;
    veil.querySelector('#sheet').classList.toggle('bare', bare ?? few);
    const list = veil.querySelector('.items');
    const plate = veil.querySelector('.brand');
    plate.hidden = !brand;
    plate.innerHTML = brand
        ? '<div class="nm">' + BRAND + '</div><div class="ex">' + escapeHtml(brand) + '</div>'
        : '';
    veil.querySelector('.hd').textContent = title || '';
    veil.querySelector('.foot').textContent = foot || '';
    veil.querySelector('.foot').hidden = !foot;
    input.value = value || '';
    input.placeholder = placeholder || '';
    veil.hidden = false;
    input.focus();
    input.select();

    let at = 0;
    const draw = () => {
        if (!items) { list.innerHTML = ''; return; }
        const q = input.value.trim().toLowerCase();
        // 入力した文字を、名前のどこかに含むものを残す。**部分一致で判定する。** 利用者が
        // 覚えているのはたいてい名前の途中の一語で、先頭ではないため。
        const hit = items.filter((i) => {
            // **合言葉のある項目は、利用者が合言葉を入力するまで表示しない**（依頼 473）。
            // 合言葉は、項目の `word` に入っている。初めて amber を使う
            // 利用者の一覧に、会社向けの項目が混ざらないようにするため。
            if (i.word) return q.includes(i.word);
            return !q || (i.name + ' ' + (i.sub || '')).toLowerCase().includes(q);
        });
        // **絞り込みは全件から行い、描画は先頭の行だけにする。**
        //
        // 「何をしますか」はノートも行き先も一覧に含む（依頼 414）ため、
        // 項目の数は利用者のノートの数になる。千件のノートがある場合、
        // 1回のキー入力ごとに千行を組み立て直すことになるため。
        // **検索の範囲は狭めない**（入力すれば、下にあった項目も上に表示される）。
        const shown = hit.slice(0, SHEET_ROWS);
        // **見出しの行は選択の対象にしない。** 押しても何も起きない行が
        // 選択されていると、開いた直後に押した Enter キーが何も実行しないため
        // （「何をしますか」の一行目が見出しである）。
        const pickable = shown.filter((i) => !i.head);
        at = Math.min(at, Math.max(pickable.length - 1, 0));
        let n = 0;
        list.innerHTML = shown.map((i) => {
            if (i.head) {
                return '<div class="gp"><span>' + escapeHtml(i.name) + '</span>'
                    + (i.sub ? '<span class="sub">' + escapeHtml(i.sub) + '</span>' : '')
                    + '</div>';
            }
            const k = n++;
            return '<div class="it' + (k === at ? ' on' : '') + '" data-n="' + k + '">'
                + '<span>' + escapeHtml(i.name) + '</span>'
                + (i.sub ? '<span class="sub">' + escapeHtml(i.sub) + '</span>' : '')
                + (i.key ? '<span class="k">' + escapeHtml(keyText(i.key)) + '</span>' : '')
                + '</div>';
        }).join('')
            // **表示しなかった件数を表示する。** 通知せずに省略すると、利用者には項目が「無い」ように見えるため。
            + (hit.length > shown.length
                ? '<div class="more">ほか ' + (hit.length - shown.length)
                  + ' 件。入力すると絞り込めます</div>'
                : '');
        for (const row of list.querySelectorAll('.it')) {
            row.onclick = () => closeSheet(pickable[Number(row.dataset.n)].value);
            // **マウスを乗せた行を選択する**（依頼 613）。
            //
            // キーボードだけが `.on` を動かすと、「はい」にマウスを乗せて押下しているのに、
            // 強調表示は「いいえ」のままになる。押下する直前の画面の表示と、押下して起きることが
            // 一致しないため。特にゴミ箱の「はい／いいえ」で問題になる。
            //
            // **一覧を描き直さずに、強調表示だけを移す。** 一行ごとに組み立て直すと、
            // 千行の一覧でマウスを動かすたびに全体を描画することになるため。
            row.onmouseenter = () => {
                const k = Number(row.dataset.n);
                if (k === at) return;
                at = k;
                list.querySelector('.it.on')?.classList.remove('on');
                row.classList.add('on');
            };
        }
        list.querySelector('.it.on')?.scrollIntoView({ block: 'nearest' });
        return hit;
    };
    draw();

    input.oninput = () => { at = 0; draw(); };
    input.onkeydown = (e) => {
        e.stopPropagation();
        // **変換中の Enter キーは、変換の確定として扱い、ダイアログの決定にはしない。**
        //
        // 決定として扱うと、「さかな」→「魚」を Enter キーで確定した瞬間にダイアログが閉じ、
        // 「魚の目」と入力するつもりが「魚」というフォルダが作成されるため。
        // `isComposing` は変換中に真になる。`isComposing` に対応しない環境では、
        // `keyCode 229` で同じ状態を判定する（古い実装が残っているため）。
        if (e.isComposing || e.keyCode === 229) return;
        if (e.code === 'Escape') { e.preventDefault(); closeSheet(null); return; }
        if (!items) {
            if (isEnter(e)) { e.preventDefault(); closeSheet(input.value); }
            return;
        }
        // **矢印キーと Enter キーで移動するのは、描画してある行だけにする。** 描画していない行へ
        // 移動すると、選択が画面の外へ消えたように見えるため（描画する数には
        // 上限 `SHEET_ROWS` がある）。
        const hit = items.filter((i) => {
            const q = input.value.trim().toLowerCase();
            return !q || (i.name + ' ' + (i.sub || '')).toLowerCase().includes(q);
        }).slice(0, SHEET_ROWS).filter((i) => !i.head);
        if (e.code === 'ArrowDown') { e.preventDefault(); at = Math.min(at + 1, hit.length - 1); draw(); }
        else if (e.code === 'ArrowUp') { e.preventDefault(); at = Math.max(at - 1, 0); draw(); }
        else if (isEnter(e)) {
            e.preventDefault();
            if (hit[at]) closeSheet(hit[at].value);
        }
    };
    // ダイアログの外側の幕を押下したら取り消す。**ダイアログの中を押下しても閉じない。**
    veil.onmousedown = (e) => { if (e.target === veil) closeSheet(null); };
    return new Promise((resolve) => { sheetDone = resolve; });
}

function closeSheet(v) {
    const veil = el('veil');
    if (!veil.hidden) {
        veil.hidden = true;
        if (editor && !veil.contains(document.activeElement)) editor.focus();
    }
    if (sheetDone) { const f = sheetDone; sheetDone = null; f(v); }
}

/// 文字を入力するダイアログ。
const askText = (title, value, foot) => sheet({ title, value, foot });
/// 一つ選ぶダイアログ。`items` は `{ name, sub, key, value }`。
/// `bare` が真の場合は、文字を入力する欄を表示しない（押下して選ぶだけの一覧になる）。
const askPick = (title, items, foot, bare, brand) =>
    sheet({ title, items, placeholder: '絞り込む', foot, bare, brand });

/// はい／いいえを確認するダイアログ。**取り返しのつかない操作の確認だけに使う。**
function askYes(title) {
    return sheet({ title, bare: true, items: [
        { name: 'はい', value: true },
        { name: 'やめる', value: false },
    ] }).then((v) => v === true);
}

// HTML のエスケープ

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) =>
        ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
const escapeAttr = escapeHtml;

// 起動

(async function boot() {
    if (MAC) document.body.classList.add('mac');
    // **ボタンのツールチップに書いてあるキーも、実行中の OS の表記にする。**
    //
    // `index.html` には `title="言葉で探す（⌘F）"` のように直接書いてあるものが
    // ある。Windows には `⌘` というキーが無いため、そのままでは**押せないキーの案内**が
    // 表示される。起動時に一度だけすべての要素を走査して言い換える（`keyText` と同じ処理を使う）。
    if (!MAC) {
        for (const n of document.querySelectorAll('[title]')) {
            const t = n.getAttribute('title');
            if (!/[⌘⌃⇧⌥]/.test(t)) continue;
            n.setAttribute('title', t.replace(/[⌘⌃⇧⌥][^\s（）()]*/g, (m) => keyText(m)));
        }
    }
    el('blankmark').innerHTML = mark(54);
    // **どのビルドかを、画面を描画する前に確定する**（依頼 602）。あとで確定すると、
    // 会社向けのビルドでも最初の一瞬だけ Drive のラベルが表示されるため。
    await officeReady;
    const saved = await window.amber.recall();
    // 保存ディレクトリ（依頼 511）。**以前の設定 `root` から引き継ぐ。** 設定に
    // `places` が無い場合は、いままでの `root` を一つ目の保存ディレクトリにする（同期は
    // いままで通り Drive）。ここでは設定を書き戻さない（起動しただけで設定を書き換えないため）。
    const places = (Array.isArray(saved.places) ? saved.places : [])
        .filter((p) => p && typeof p.dir === 'string' && p.dir)
        .map((p) => ({
            name: (typeof p.name === 'string' && p.name.trim()) || p.dir.split('/').pop() || 'ambər',
            dir: p.dir,
            sync: p.sync === 'drive' ? 'drive' : 'none',
            at: typeof p.at === 'string' ? p.at : '',
        }));
    if (!places.length && saved.root) {
        places.push({ name: saved.root.split('/').pop() || 'ambər', dir: saved.root, sync: 'drive', at: '' });
    }
    state.places = places;
    state.root = places.length ? places[0].dir : saved.root;
    away = Array.isArray(saved.away) ? saved.away : [];
    if (['month', 'week', 'day'].includes(saved.calView)) calView = saved.calView;
    calGroup = !!saved.calGroup;
    groupCal = groupOf(saved);
    if (['me', 'group', 'both'].includes(saved.calSide)) calSide = saved.calSide;
    groupAsked = !!saved.groupAsked;
    if (Array.isArray(saved.tagsKnown)) tagsKnown = saved.tagsKnown.filter((t) => typeof t === 'string');
    if (Array.isArray(saved.calHide)) calHide = saved.calHide.filter((k) => typeof k === 'string');
    if (saved.calWeekend === false) calWeekend = false;
    // カレンダーの人ごとの行の並び順と「自分はこの人」の設定（依頼 562）。
    if (Array.isArray(saved.calOrder)) calOrder = saved.calOrder.filter((k) => typeof k === 'string');
    if (typeof saved.calMe === 'string') calMe = saved.calMe;
    if (saved.calNames && typeof saved.calNames === 'object') calNames = { ...saved.calNames };
    // 表示する時間帯（依頼 562）。**矛盾する組み合わせは読み込まない。**
    // 終わりが始まりより前だと、時間が一つも無い表になるため。
    if (Number.isInteger(saved.calFrom) && Number.isInteger(saved.calTill)
        && saved.calFrom >= 0 && saved.calTill <= 24 && saved.calTill > saved.calFrom) {
        calFrom = saved.calFrom;
        calTill = saved.calTill;
    }
    if (typeof saved.calHereColor === 'string' && /^#[0-9a-f]{6}$/i.test(saved.calHereColor)) calHereColor = saved.calHereColor;
    if (saved.calColors && typeof saved.calColors === 'object') calColors = saved.calColors;
    // 予定表ごとに選んだ色（依頼 711）。**`#rrggbb` の形の値だけを読み込む。**
    // 利用者が設定ファイルを手で書き換えた文字が、そのまま style に入らないようにするため。
    if (saved.calShelfColors && typeof saved.calShelfColors === 'object') {
        calShelfColors = {};
        for (const [k, v] of Object.entries(saved.calShelfColors)) {
            if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) calShelfColors[k] = v;
        }
    }
    paintHereColor();
    if (typeof saved.teamFile === 'string') { teamFile = saved.teamFile; teamClock(); }
    noBins = Array.isArray(saved.noBins) ? saved.noBins : [];
    incomings = (saved.incomings && typeof saved.incomings === 'object') ? saved.incomings : {};
    // フォルダの監視を開始し、amber の外でファイルが変更されたら通知を受ける。
    // 同じフォルダを二つの端末で使うことが前提のため、開き直さなくても変更を表示する必要がある。
    await rewatch();
    // 時刻のファイル名のまま残っているノートを、起動時に一度だけタイトルの名前に改名する（依頼 492・決めごと 7）。
    for (const p of state.places) {
        try {
            const got = await ask('tidynames', { path: p.dir });
            for (const r of got.renamed || []) afterRename(r.from, r.to);
        } catch { /* 改名できなくても起動は続ける */ }
    }
    await loadPalette();
    if (saved.view === 'read' || saved.view === 'split' || saved.view === 'write') {
        view = saved.view;
    }
    moreMarks = !!saved.moreMarks;
    drawMarks();
    // **上部のバーのアイコンを先に表示する。** ノートを一つも開かないまま終わる起動もある
    // （初めて起動したときなど）。そのとき設定の ⚙ が表示されていないと、
    // 保存場所を設定する手段がどこにも無いため。
    drawIcons();
    applyView();
    // ドラッグして列の幅を変える縦棒（依頼 596）。**保存した幅を先に戻してから**有効にする。
    grabsUp();
    if (typeof saved.railWidth === 'number') setPaneWidth('rail', saved.railWidth);
    if (typeof saved.listWidth === 'number') setPaneWidth('list', saved.listWidth);
    if (saved.railOff) { railOff = true; document.body.classList.add('norail'); }
    if (saved.listOff) { listOff = true; document.body.classList.add('nolist'); }
    // この時点ではエディタはまだ無い。vim モードはエディタを作成したときに反映する（`makeEditor` の末尾）。
    if (saved.vim) vimOn = true;
    if (saved.autoSave === false) autoSave = false;
    if (Array.isArray(saved.faces)) usedFaces = saved.faces.slice(0, 24);
    if (typeof saved.fontStep === 'number') fontStep = saved.fontStep;
    // ボタンの状態は起動の時点で合わせる（エディタを作成する前から、上部のバーの文字の大きさのボタンは表示されるため）。
    setFont(fontStep, true);
    setCalFont(typeof saved.calFontStep === 'number' ? saved.calFontStep : 0, true);
    if (saved.order) order = saved.order;
    // **並び順の向きを保存していない古い設定でも読み込む。** 向きが無い場合は、その並び順の初期設定を使う。
    if (typeof saved.orderAsc === 'boolean') asc = saved.orderAsc;
    else asc = order === 'title';
    if (saved.tocOn) tocOn = true;
    if (saved.theme) setTheme(knownTheme(saved.theme));
    if (saved.lineNo) lineNo = true;
    drawOrder();
    booted = true;
    if (pendingGuest) { const at = pendingGuest; pendingGuest = null; openGuest(at); }
    let t = null;
    el('find').oninput = () => {
        state.filter = el('find').value;
        clearTimeout(t);
        t = setTimeout(async () => {
            const q = state.filter.trim();
            // 検索語の解釈は core が行う。**キー入力のたびではなく、入力が止まってから一度だけ問い合わせる。**
            state.groups = q ? ((await ask('terms', { q })).groups || []) : [];
            drawDrawers();
            drawList();
        }, 150);
    };

    await reload();
    // **前回開いていたタブを復元する。** iPhone 版が前回の状態を保存しているのと同じ考え方である。
    // 閉じて開くたびにタブが一つに戻ると、作業画面として使えないため。
    //
    // 保存したパスのうち**いまフォルダにあるものだけ**を並べる（削除・移動したノートを
    // 並べると、押下できないタブが残るため）。内容はまだ読まない。押下されたタブ
    // だけ読めば足りるため（`restoreTab` が空を返せば、そこで読む）。
    const back = (saved.tabs || []).filter((at) => state.notes.some((n) => n.path === at));
    if (back.length) tabs = back.map((at) => ({ path: at, keep: null }));
    const first = (saved.open && back.includes(saved.open)) ? saved.open : back[0];
    if (first) { showing = first; await openNote(first, { keep: true }); }
    else if (saved.open && state.notes.some((n) => n.path === saved.open)) await openNote(saved.open);

    // **初めて使う利用者には、ようこそ画面を表示する**（依頼 654）。表示は**一覧を読み終えてから**行う。
    // 一覧も左の列もできていない画面に重ねると、閉じた瞬間に空の画面が表示されるため。
    //
    // また、会社向けの「保存場所はこれでよいか」の確認、案内（サンプルを開く）、
    // 同期の確認（件数を数える）は、いずれも `state.notes` を参照する。
    // `await reload()` の前に実行すると、ノートがあるのに `state.notes` が空のまま判定してしまうため。
    //
    // 会社向けのビルドかどうかは、`officeReady` が確定してから判定する。
    officeReady.then(async () => {
        // **案内を表示するのは、この起動でようこそ画面を表示した利用者だけにする。**
        // 以前から使っている利用者（`greeted` が保存されている利用者）の画面に、
        // 突然案内を重ねないため。もう一度見たい利用者は ⌘⇧P の「はじめの案内」から表示できる。
        const road = await helloIfFirst(saved);
        if (!road) return;
        // サインインまで完了した利用者には、**何を同期するかを先に表示する**（依頼 655）。
        // アップロード先が決まる前には同期の確認を表示できないため、この位置に置く。
        if (road === 'in') await firstSyncSheet();
        await tourIfFirst(saved);
    });

    // **終日の予定は、その日に amber を開いた時点で通知する**（`ringAllday`）。
    rangAllday = saved.rangAllday || {};
    await ringAllday();
    await catchUp();
    // amber を開いたまま日付が変わると、「開いた時点」が来ないまま当日が過ぎるため、
    // ウィンドウに戻った際、前回通知したときから**日付が変わっていれば**もう一度確認する。
    window.addEventListener('focus', () => {
        if (dayOf(Date.now() / 1000) !== alldayOn) { ringAllday(); catchUp(); }
    });

    // **未保存の変更がある場合は、閉じる前に保存する。**
    window.addEventListener('beforeunload', (e) => {
        if (state.dirty) save();
        // 表示画面の文字を保存できない場合は、閉じる前に main.js が確認する（PAPER.ja.md 六章の戊）。
        if (view !== 'write' && readCurrent() && readToMd() === null) e.returnValue = false;
    });
})();
