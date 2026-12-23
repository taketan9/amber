'use strict';
// 画面の共通の部品：画面の状態・保存場所とパス・会社向けの版の判定。

// amber のウィンドウの画面の共通部分。画面は三列で、左が行き先、中央がノートの一覧、右が本文である。
// タイトルの決め方や絞り込みなどの判断は core に問い合わせる。Mac と iPhone で結果を同じにするためである。

const el = (id) => document.getElementById(id);

/// Enter が押されたかを返す。フルサイズのキーボードのテンキーの Enter は `NumpadEnter` になる。
const isEnter = (e) => e.code === 'Enter' || e.code === 'NumpadEnter';

/// キー入力を IME が処理しているかを返す（依頼 560）。Windows では、変換中でなくても `keyCode` が 229 になる。
/// 229 だけで判定すると確定後の `⇧Enter` を無視するため、変換の開始を記録した `composing` も確認する。
const imeBusy = (e) => e.isComposing || (e.keyCode === 229 && composing);

/// パスの最後の要素（ファイル名）を返す。Windows のパスは `\` で区切られるため、`/` と `\` の両方で分割する。
const baseOf = (at) => String(at || '').split(/[/\\]/).pop();
/// パスの最後の要素を除いた部分を返す。後ろに名前をつなげるように、末尾の区切りは残す。
const dirOf = (at) => String(at || '').replace(/[^/\\]*$/, '');

/// ファイルのパスを、画像に渡せる `file:` の URL にする。Windows のパスは `file:///C:/Users/…` の形にする。
/// `\\server\share` の形のネットワークのパスは、ホスト名が入るため、斜線を2本のままにする。
const fileURL = (at) => {
    const p = String(at || '').replace(/\\/g, '/');
    if (p.startsWith('//')) return 'file:' + encodeURI(p);
    return 'file://' + encodeURI(p.startsWith('/') ? p : '/' + p);
};
/// デスクトップ版が macOS で動いているかを表す。画面に表示するキーの表記や語を切り替えるために使う。
const MAC = typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent);

/// Markdown のファイルかを返す（依頼 668）。表示画面で開くのは Markdown だけとする。
/// ほかの形式を表示画面で保存すると、`.py` の `# ` が見出しに変わるなど、内容が壊れるため（依頼 666）。
const isMd = (path) => /\.(md|markdown)$/i.test(String(path || ''));

/// 拡張子から Monaco の言語を求める表（依頼 668）。表に無い拡張子は `plaintext` とする。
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

/// ゴミ箱の呼び名。macOS は「ゴミ箱」、Windows は「ごみ箱」が正式名のため、OS に合わせる。
const BIN = MAC ? 'ゴミ箱' : 'ごみ箱';

/// キーの組み合わせを、OS の表記に変換する。表には mac の記号（`⌘⇧O`）で書き、表示の際に変換する。
/// Windows では `Ctrl+Shift+O` のように、`+` でつないだ表記になる。
const keyText = (k) => {
    if (!k || MAC) return k || '';
    // `⌘1 ⌘2 ⌘3 ⌘4` のように組み合わせが空白で並ぶ場合は、1つずつ変換する。
    // 記号で始まる部分が2つ以上ある場合に限る。`⌥ 押し` のような説明は、後の処理で分ける。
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
    // 記号の後の説明の語は、`+` でつながずに空白を空けて置く（`⌥ 押し` は `Alt 押し` になる）。
    // `←` と `→` は、どちらの OS でも同じ表記のため変換しない。
    const tail = rest.trim();
    if (!tail) return parts.join('+');
    return /^\s/.test(rest) ? parts.join('+') + ' ' + tail : parts.concat(tail).join('+');
};

const ask = (method, params) => window.amber.call(method, params || {});

/// エラーを、利用者に表示する文にする。`Error invoking remote method` は、Electron が付けた前置きなので外す。
/// `No handler registered` は、amber を同梱するアプリ（crmaine）に処理が無いという意味の文に置き換える。
function why(e) {
    const m = String((e && e.message) || e);
    if (/No handler registered/.test(m)) {
        return 'この画面を開いているアプリが、まだこの操作に対応していません';
    }
    // Electron が付けた前置きを除き、元のエラーの文だけを返す。
    const inner = m.match(/Error invoking remote method '[^']*':\s*(?:Error:\s*)?([\s\S]+)/);
    return inner ? inner[1] : m;
}

const state = {
    /// 1つ目の保存ディレクトリ（`places[0].dir`）。サンプルの配置など、1つで足りる処理が使う。
    /// ノートを扱う処理では、`rootOf(path)` でノートごとの保存ディレクトリを求める。
    root: '',
    /// 保存ディレクトリの一覧（依頼 511）。`[{ name, dir, sync: 'drive'|'none', at }]` の形で持つ。
    /// `at` は Drive 上の保存場所（'' は `ambər` の直下、ほかは `ambər/<at>/`）で、名前を変更しても変えない。
    places: [],
    /// 読めなかった保存ディレクトリ（`dir` → 理由）。外付けのディスクを外した場合や、削除した場合に入る。
    placeTrouble: {},
    notes: [],
    /// フォルダの一覧。絶対パスで持つ。
    /// 相対パスでは、2つの保存ディレクトリにある同じ名前のフォルダを区別できないためである。
    books: [],
    /// ロックしたフォルダ（絶対パス・依頼 629）。中のノートとサブフォルダにも適用する。
    locks: [],
    stars: [],
    /// 期間の絞り込み（`{ which: 'updated'|'created', from, to }`）。`from` と `to` は `YYYY-MM-DD` か null。
    /// 開始か終了の片方だけでも指定できる。
    when: null,
    /// まだダウンロードされていないノート。クラウドのサービスが、名前だけを端末に置いている。
    waiting: [],
    /// 利用者の名前。共有したノートの「誰が」に使う（ノートには書かない）。
    me: '',
    /// グループと共有しているフォルダの一覧。共有はフォルダごとに設定するため、複数ある場合がある。
    /// `[{ at, by }]` の形で持つ。
    shares: [],
    /// 押下して選択した絞り込み。タグは「すべてに一致」、フォルダは「どれかに一致」で絞る。
    /// ノートが入るフォルダは1つだけなので、「すべてに一致」では2つ選択すると0件になるためである。
    picks: { tag: [], book: [] },
    /// amber の保存ディレクトリの外にあるファイルを、単発で開いているか。
    guest: false,
    colors: {},
    /// 共有のフォルダへ移したノートの、元のフォルダ（ルートからのパス → フォルダ名）。
    /// 共有をやめた際に、元のフォルダへ戻すために使う。
    came: {},
    /// まとめて選択しているノートのパス。開いているノートとは別に持つ。
    /// 選択しても、右の列には開いているノートを表示し続ける。
    picked: new Set(),
    /// 範囲選択（Shift を押しながら押下）の起点。
    anchor: null,
    /// いま選択している行き先。kind は all / book / star / tag。
    dest: { kind: 'all', what: '' },
    filter: '',
    /// 絞り込みの条件。core が検索の文字を解釈して返した、AND の組を OR で並べた形で持つ。
    groups: [],
    open: null,      // いま開いているノート（一覧の行そのもの）
    stamp: null,     // 開いたときのファイルの状態。保存前に「まだ同じファイルか」を問い合わせる
    /// front matter。エディタには表示せず、保存の際に本文の先頭へ書き戻す。
    head: '',
    dirty: false,
};

/* 保存ディレクトリ（依頼 511）。`state.books`・`state.dest.what`・ノートの `book` は、絶対パスで持つ。
 * core に渡すときだけ、`relOf` で相対パスにする。 */

/// パスが入っている保存ディレクトリを返す（無ければ null）。
/// 保存ディレクトリが入れ子の場合は、内側を返すために、パスの長いほうを優先する。
function placeOf(path) {
    if (!path) return null;
    let hit = null;
    for (const p of state.places) {
        if (!within(path, p.dir)) continue;
        if (!hit || p.dir.length > hit.dir.length) hit = p;
    }
    return hit;
}

/// パスが入っている保存ディレクトリのパスを返す。見つからない場合は、1つ目の保存ディレクトリを返す。
const rootOf = (path) => { const p = placeOf(path); return p ? p.dir : state.root; };

/// 保存ディレクトリからの相対パスを、`/` 区切りで返す（保存ディレクトリそのものなら ''）。
/// core は相対パスを `/` 区切りで記録するため、Windows のパスも `/` に揃える。
function relOf(path) {
    const root = rootOf(path);
    if (!within(path, root)) return path;
    return slashed(path).slice(slashed(root).length).replace(/^\//, '');
}

const manyPlaces = () => state.places.length > 1;

/// パスの最後の要素の名前を返す（依頼 596）。どの OS のパスも渡されるため、`/` と `\` の両方で分割する。
function leafOf(path) {
    const s = String(path || '');
    const at = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
    return at < 0 ? s : s.slice(at + 1);
}

/// パスを比べるために、Windows のパスの区切りを `/` に揃え、末尾の区切りを除く（`D:\` は `D:` になる）。
/// Mac のファイル名には `\` を使えるため、Mac のパスの `\` は変えない。
function slashed(at) {
    const s = String(at || '');
    return (/^[a-z]:[\\/]|^\\\\/i.test(s) ? s.replace(/\\/g, '/') : s).replace(/(.)\/+$/, '$1');
}

/// `at` が `dir` と同じか、`dir` の中にあるかを返す。Windows では区切りが混ざるため、`slashed` で揃えて判定する。
/// `dir` の次の文字が区切りかも確認し、`amber` と `amber2` のような別のフォルダを区別する。
function within(at, dir) {
    const s = slashed(at);
    const d = slashed(dir);
    if (!d) return false;
    return s === d || s.startsWith(d.endsWith('/') ? d : d + '/');
}

/// OS の機能（ごみ箱・エクスプローラ）へ渡すパスの区切りを揃える。Windows のパスは `\` にする（依頼 714）。
/// 区切りが混ざったパスを、Windows のごみ箱は受け付けないためである。空のパスは空のまま返す。
function osPath(at) {
    const s = String(at == null ? '' : at);
    if (!s.trim()) return '';
    return /^[a-z]:[\\/]|^\\\\/i.test(s) ? s.replace(/\//g, '\\') : s;
}

/// ファイルやフォルダをごみ箱へ入れる。区切りを揃えずに渡すのを防ぐため、`window.amber.trash` は直接呼ばない。
const toBin = (at) => window.amber.trash(osPath(at));

/// ファイルやフォルダをエクスプローラ（Finder）で開き、選択した状態で表示する。パスの区切りも揃える。
const revealAt = (at) => window.amber.reveal(osPath(at));

/// ファイルの大きさを読みやすい表記にする。1 MB 以上は MB、1 MB 未満は KB で表す。
const sizeWords = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB'
    : Math.max(1, Math.round(n / 1024)) + ' KB');

/// フォルダの表示名を返す。保存ディレクトリそのものなら、保存ディレクトリの名前を返す。
function bookName(dir) {
    const p = placeOf(dir);
    if (p && p.dir === dir) return p.name;
    return leafOf(dir);
}

/// フォルダの表示用の文字列を作る（画面下の通知・ダイアログ）。保存ディレクトリが2つ以上ある場合は、
/// 保存ディレクトリの名前を先頭に付ける。同じ名前のフォルダを区別できるようにするためである。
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

/// 新しいノートを作成する場所を返す。表示しているフォルダか保存ディレクトリとする。
/// どちらも選択していない場合は、1つ目の保存ディレクトリの直下とする。
function hereDir() {
    const { kind, what } = state.dest;
    if ((kind === 'book' || kind === 'place') && what) return what;
    return state.root;
}

/// 移動先の一覧を作る（`askPick` の items）。保存ディレクトリごとに、直下と中のフォルダを並べる。
/// 値はすべて絶対パスである。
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

/// ノートを移動する。同じ保存ディレクトリの中では、core が画像の移動と同期の記録を行えるように `root` を渡す。
/// 別の保存ディレクトリへの移動では渡さない。同期では、削除と追加として扱う。
async function moveOp(path, dir) {
    const same = rootOf(path) === rootOf(dir);
    const r = await ask('move', { path, dir, root: same ? rootOf(path) : '' });
    // 移動した後に、タブ・表示の履歴・開いているノートのパスを新しいパスに付け替える。
    // 古いパスが残ると、以降の保存が「No such file」で失敗し、入力した文字が保存されないためである。
    if (r && r.path && r.path !== path) afterRename(path, r.path);
    return r;
}

/// 開いているノートの保存ディレクトリを返す。ノートを開いていない場合は、1つ目の保存ディレクトリを返す。
const openRoot = () => (state.open ? rootOf(state.open.path) : state.root);

/// 保存ディレクトリの一覧を設定に保存する。
/// `root` も保存するのは、サンプルの配置など、1つ目の保存ディレクトリだけを使う `main.js` の処理が読むためである。
function savePlaces() {
    state.root = state.places.length ? state.places[0].dir : state.root;
    window.amber.remember({ places: state.places, root: state.root });
}

/// すべての保存ディレクトリについて、ファイルの変更の監視を設定し直す。
async function rewatch() {
    sayIfBlind(await window.amber.watch(state.places.map((p) => p.dir)));
}

/// 会社向けのビルドかを表す。会社向けでは、外部へデータを送る機能（同期・iCal の購読・共有）を表示しない（依頼 602）。
/// カレンダーの画面とチームの CSV は、予定の参照だけで外部へ送らないため、会社向けでも表示する。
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
