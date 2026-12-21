import SwiftUI
import WebKit

/// iPhone 版の「表示」画面である。**デスクトップ版と同じ処理を動かす。**
///
/// デスクトップ版の「表示」画面は `<div contenteditable>` で、利用者が直接入力できる。
/// iPhone 版だけが参照のみだと、**同じ名前の画面が 2 つの amber で別の動作**になる。
/// 入力できると思ってタップした利用者は、何も起きない画面を見て「壊れている」と判断するため。
///
/// この画面は SwiftUI で書き直さない。HTML を作成するのは core の `to_html`、
/// HTML を Markdown に書き戻すのは、デスクトップ版と共用する `gui/screen/paper.js` である。
/// **書き戻しの処理を Swift でもう 1 つ書くと、同じノートが端末によって別のテキストで保存される。**
/// 失われるのは多くの場合、表とチェックボックスと図で、利用者が気づくのは何回か保存した後になるため。
///
/// 画像と図は `amber://` のアドレスで渡す。`WKWebView` は、文字列から作成したページに
/// 同じフォルダのファイルを読み込ませないため、**Swift の側でファイルを返す**
/// （バンドルの中のライブラリと、ノートと同じフォルダの画像）。この仕組みにより、
/// ノートのフォルダの外にあるファイルを返さないことも、ここで保証できる。
///
/// `PaperHand` は、書式のボタンの列から「表示」画面へ指示を渡すためのオブジェクトである。
///
/// **書式のボタンの列は SwiftUI で、画面は WebView である。** 両者の間で指示を渡す経路が無いと、
/// 書式のボタンの列は「コード」の画面でしか使えない。iPhone の「表示」画面で入力できるようにしても、
/// 書式を付けられなければ、その効果が半分になるため。
final class PaperHand: ObservableObject {
    var send: ((String) -> Void)?
    func mark(_ what: String) { send?(what) }
    /// 目次で選択された行の見出しへ移動する。行番号は core が返す**ファイルの行番号**
    /// （front matter を含む）である。HTML を作成する core が、`data-line` にそのまま設定しているため。
    func go(line: Int) { send?("go:\(line)") }
    /// ポップアップで選択された操作を、画面の側で実行させる（依頼 403）。
    func did(_ what: String) { send?("did:\(what)") }
    /// 絵文字を、入力中の位置に挿入する（依頼 418）。
    func put(_ ch: String) { send?("put:\(ch)") }
}

struct Paper: UIViewRepresentable {
    /// 表示中のノートの Markdown（front matter を除いた本文）。
    @Binding var text: String
    /// このノートがあるフォルダ。画像の相対パスは、このフォルダを起点に解決する。
    let folder: URL
    let dark: Bool
    /// 「表示」画面の文字の大きさ（px）。**SwiftUI の文字の大きさの設定は WebView に反映されない**ため、
    /// 同じ比率の大きさを数値で渡す。一覧だけが大きくなり本文が小さいままだと、
    /// 文字を大きくする設定が半分にしか適用されないため。
    let size: Int
    /// チェックボックスがタップされた際に呼ぶ関数。変更を core を通して保存するため。
    var onCheck: ((Int, Bool) -> Void)?
    /// 表示中（入力中）のファイルの行番号を受け取る関数。画面を切り替える際に使う。
    var onAt: ((Int) -> Void)?
    /// 同期で相手から反映された行と、競合して両方を残した行（ファイルの行番号・0 起点）。
    /// **ノートの本文には印を書いていない**ため、色を付ける行は外から渡す。
    var came: [Int] = []
    var both: [Int] = []
    /// 配色（依頼 499）。画面の CSS 変数に設定する 15 個の値である。空の場合は琥珀の配色とする（明暗は `dark` で決める）。
    var palette: [String: String] = [:]
    /// 図が長押しされた際に呼ぶ関数（図の編集画面を開く）。
    var onFix: ((String) -> Void)?
    /// 表示画面の文字を Markdown に戻せなくなった（`true`）、または戻せるようになった（`false`）ときに呼ぶ。
    var onStuck: ((Bool) -> Void)?
    /// 直接編集できないブロックやリンクをタップした際に、操作を選択させるダイアログを表示する関数。
    var onMenu: ((String, String, Int) -> Void)?
    /// 書式のボタンの列からの指示を受け取るオブジェクト。
    var hand: PaperHand?
    /// ロック（依頼 629）。真の間は、画面を入力欄にしない。
    /// **見た目で入力を止めるのではなく、入力できる状態にしないことで止める。**
    var locked = false

    func makeCoordinator() -> Hand { Hand(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.userContentController.add(context.coordinator, name: "wrote")
        config.userContentController.add(context.coordinator, name: "tick")
        config.userContentController.add(context.coordinator, name: "fix")
        config.userContentController.add(context.coordinator, name: "menu")
        config.userContentController.add(context.coordinator, name: "trouble")
        config.userContentController.add(context.coordinator, name: "stuck")
        // **表示中の位置を受け取る。** 画面を切り替えた際に、同じ位置を表示するために必要である。
        // 切り替えた後に問い合わせると、前の画面が既に無いため。
        config.userContentController.add(context.coordinator, name: "at")
        config.setURLSchemeHandler(context.coordinator, forURLScheme: Waiter.scheme)
        let web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.keyboardDismissMode = .interactive
        context.coordinator.web = web
        context.coordinator.folder = folder
        hand?.send = { [weak web] what in
            if what.hasPrefix("go:") {
                let n = what.dropFirst(3)
                web?.evaluateJavaScript("window.go(\(n)); true")
            } else if what.hasPrefix("put:") {
                web?.evaluateJavaScript("window.putFace(\"\(what.dropFirst(4))\"); true")
            } else if what.hasPrefix("did:") {
                web?.evaluateJavaScript("window.did(\"\(what.dropFirst(4))\"); true")
            } else {
                web?.evaluateJavaScript("window.mark(\"\(what)\"); true")
            }
        }
        web.loadHTMLString(Self.page, baseURL: URL(string: Waiter.scheme + "://app/")!)
        return web
    }

    func updateUIView(_ web: WKWebView, context: Context) {
        context.coordinator.parent = self
        context.coordinator.folder = folder
        context.coordinator.show(text, dark: dark, size: size)
        context.coordinator.paint(web, palette)
        // **画面を作り直すたびに、色を付け直す。** 行のラベルは作り直しで消えるため、
        // 一度だけ渡すと、次に入力した時点で色が消えるため。
        let js = "window.paint(\(came),\(both)); true"
        web.evaluateJavaScript(js.replacingOccurrences(of: " ", with: ""))
        web.evaluateJavaScript("window.setLocked(\(locked)); true")
    }

    /// 画面の HTML。**見た目をデスクトップ版に合わせる。** 同じノートが 2 つの amber で
    /// 同じ形に見えないと、同じ画面とは言えないため。
    static let page = """
    <!doctype html><html><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
    <style>
      :root{--paper:#fffdf8;--ink:#2a2011;--ink-2:#6b5a41;--ink-3:#9a8a6f;
        --line:#e4d9c4;--line-2:#efe6d4;--amber:#f0a52b;--amber-deep:#b5760f;
        --rail:#f3ecdf;--sel:#f7e2b6;}
      html[data-dark]{--paper:#14110c;--ink:#f0e7d6;--ink-2:#bcac91;--ink-3:#8a7d66;
        --line:#302a20;--line-2:#262017;--amber-deep:#e0a94e;--rail:#1d1913;--sel:#3b2f16;}
      html,body{margin:0;padding:0;background:transparent;color:var(--ink);
        font:var(--size,17px)/1.85 -apple-system,"Hiragino Sans",sans-serif;
        -webkit-text-size-adjust:100%;}
      #paper{outline:none;padding:14px 16px 45vh;caret-color:var(--amber-deep);
        min-height:60vh;}
      #paper>*{margin:.85em 0}
      #paper h1{font-size:1.5em;font-weight:700;margin:.6em 0 .3em}
      #paper h2{font-size:1.25em;font-weight:700;margin:1.2em 0 .3em;
        border-bottom:1px solid var(--line-2);padding-bottom:.2em}
      #paper h3{font-size:1.08em;font-weight:700;margin:1.1em 0 .2em}
      #paper ul,#paper ol{padding-left:1.4em}
      #paper li{margin:.25em 0}
      #paper blockquote{margin:.9em 0;padding-left:.9em;
        border-left:3px solid var(--line);color:var(--ink-2)}
      #paper hr{border:0;border-top:1px solid var(--line);margin:1.6em 0}
      /* 折りたたみ（依頼 619）。**見た目はデスクトップ版と同じにする。** タップして開閉する。 */
      #paper details{margin:1.1em 0;border:1px solid var(--line-2);border-radius:10px;
        background:var(--rail)}
      #paper details>summary{cursor:pointer;padding:9px 14px;font-weight:600;
        color:var(--ink);list-style:none;border-radius:10px}
      #paper details>summary::-webkit-details-marker{display:none}
      #paper details>summary::before{content:'▸';display:inline-block;width:1.1em;
        color:var(--ink-3);transition:transform .12s}
      #paper details[open]>summary::before{transform:rotate(90deg)}
      #paper details>:not(summary){margin:.8em 14px}
      #paper details>:not(summary):last-child{margin-bottom:12px}
      #paper code{font:.88em ui-monospace,Menlo,monospace;background:var(--rail);
        padding:.1em .35em;border-radius:5px}
      #paper pre{background:var(--rail);padding:11px 13px;border-radius:9px;
        overflow-x:auto}
      #paper pre code{background:none;padding:0}
      /* コードブロックの中の琥珀色の文字（依頼 437）。デスクトップ版と同じにする。 */
      /* **iPhone では文字を少し小さくする。** ロゴの絵は 43 列あり、そのままの大きさでは
         右端が切れて「ambə」と表示されるため。初めて開いた利用者が最初に見る画面である。 */
      #paper pre > code.language-amber{color:var(--amber);display:block;
        line-height:1;font-size:.72em}
      #paper table{border-collapse:collapse;display:block;overflow-x:auto;
        max-width:100%}
      #paper th,#paper td{border:1px solid var(--line);padding:6px 10px;
        text-align:left}
      #paper th{background:var(--rail);font-weight:700}
      #paper img{max-width:100%;height:auto;border-radius:9px;
        border:1px solid var(--line)}
      /* チェックボックスは**枠を CSS で描く**（タップできる大きさが必要なため）。中の文字
         （core が入れる `☑` / `☐`）は**表示しない**。表示すると、塗った枠の
         中に小さいチェックがもう 1 つ見えるため（依頼 395）。デスクトップ版は枠を描かず、
         文字だけを表示するため、この問題は起きない。 */
      #paper .box{appearance:none;width:19px;height:19px;margin:0 7px 0 -1.5em;
        border:1.6px solid var(--ink-3);border-radius:5px;background:none;
        vertical-align:-4px;font-size:0;position:relative;padding:0}
      #paper .box[aria-pressed=true]{background:var(--amber);border-color:var(--amber);}
      /* 完了のチェックの印は、枠の上に CSS で描く。 */
      #paper .box[aria-pressed=true]::after{content:"";position:absolute;
        left:5.5px;top:2px;width:4px;height:9px;border:solid #fff;
        border-width:0 2.2px 2.2px 0;transform:rotate(45deg)}
      #paper li:has(>.box){list-style:none}
      #paper .alert{margin:.9em 0;padding:.1em .9em .1em .9em;border-radius:9px;
        border-left:3px solid var(--amber);background:var(--sel)}
      #paper .alert-h{font-weight:700;color:var(--amber-deep);margin:.7em 0 .2em}
      /* **五つを色で分ける（デスクトップ版と同じ色）。** 注記の名前が違っても見た目が
         同じだと、警告と備忘が並んだ際に見分けられないため（依頼 465）。 */
      #paper .alert.note{border-left-color:#3D7FA8}
      #paper .alert.tip{border-left-color:#5E8C42}
      #paper .alert.important{border-left-color:#9A6FB5}
      #paper .alert.warning{border-left-color:#D07A2E}
      #paper .alert.caution{border-left-color:#C4564E}
      #paper .alert.note .alert-h{color:#3D7FA8}
      #paper .alert.tip .alert-h{color:#5E8C42}
      #paper .alert.important .alert-h{color:#9A6FB5}
      #paper .alert.warning .alert-h{color:#D07A2E}
      #paper .alert.caution .alert-h{color:#C4564E}
      #paper .mermaid{margin:1.2em 0;text-align:center;overflow-x:auto}
      #paper .mermaid svg{max-width:100%;height:auto}
      /* 同期で反映された行は、**背景を淡い色にする**（デスクトップ版と同じ）。濃い色にすると文字が読みにくくなるため。
         同じ箇所を 2 人が更新し、両方を残した行だけ、左側に線を追加する。 */
      #paper .came{background:rgba(240,165,43,.14)}
      #paper .both{background:rgba(240,165,43,.14);box-shadow:inset 3px 0 0 #C4564E}
    </style></head><body><div id="paper"></div>
    <script src="paper.js"></script>
    <script>
    const box = document.getElementById('paper');
    let head = '';
    let quiet = false;
    let hold = null;
    /// 文字に戻せない状態かどうか（PAPER.ja.md 六章の戊）。状態が変わったときだけ Swift に知らせる。
    let stuck = false;
    /// IME の変換中かどうか。**確定するまで、画面を変更しない**（デスクトップ版と同じ規則）。
    let composing = false;
    /// 変換中に届いた画面の作り直しの指示を、確定するまで保留する。
    let drawAfter = false;
    let drawAfter0 = null;

    window.onerror = (m, s, l) =>
      window.webkit.messageHandlers.trouble.postMessage(m + ' @' + l);

    /// ロック（依頼 629）。**画面を入力欄にしない。** ロックされていることをお知らせ欄に表示するだけでは、
    /// 画面をタップすれば入力できてしまうため。画面を作り直すたびに、ロックをかけ直す。
    let locked = false;
    /// 最後に画面を作成した際のテキスト。ロックをかけ直す際に、行のラベルを再び付けるために使う。
    let lastText = '';
    window.setLocked = (on) => {
      const was = locked;
      locked = !!on;
      if (was !== locked) armPaper(box, lastText, !locked);
    };

    /// 配色（依頼 499）。ルート要素に CSS 変数を直接設定する。空の場合は琥珀の配色に戻す。
    window.setPalette = (vars) => {
      const r = document.documentElement.style;
      for (const k of ['--paper','--ink','--ink-2','--ink-3','--line','--line-2','--amber','--amber-soft','--amber-deep','--rail','--list','--bg','--sel','--hover','--brand-s']) r.removeProperty(k);
      for (const [k, v] of Object.entries(vars || {})) r.setProperty(k, v);
    };

    /// 作成した HTML を画面に表示し、入力できる状態にする。
    window.show = (html, text, dark) => {
      // **変換中は画面を作り直さない。** 作り直すと、未確定の文字が消えるため。
      // 指示は保留し、確定した後に実行する（デスクトップ版と同じ・`drawAfter`）。
      if (composing) { drawAfter = true; drawAfter0 = { html, text, dark }; return; }
      document.documentElement.toggleAttribute('data-dark', !!dark);
      quiet = true;
      box.innerHTML = html;
      // 画像はノートと同じフォルダにあるため、`amber://note/` のアドレスで取得する。
      for (const img of box.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (!/^[a-z]+:/i.test(src)) img.src = 'amber://note/' + src;
      }
      lastText = text;
      armPaper(box, text, !locked);
      // 空の注記と引用に、入力できる空の行を追加する（デスクトップ版と同じ）。
      fillAlerts(box);
      // **画像は `<figure>` で囲む。デスクトップ版の `findPictures` と同じ形にする。**
      //
      // 囲まないと、`<img>` は段落の中の要素のままになる。テキストに書き戻す際に、
      // `inlineToMd` はその要素を捨てる（`case 'IMG': out += ''`）。デスクトップ版では、
      // 囲んだ `<figure>` が元のテキスト（`data-md`）を持つため、画像は消えない。
      // 囲まない場合は、**「表示」画面で一度でも入力すると画像が消える**（依頼 411）。
      // 消えるのは保存の後のため、利用者には原因が分からない。
      //
      // **行のラベルを付けた後に囲む**（デスクトップ版と同じ順番）。`keepMark` が元のテキストを
      // `<figure>` へ移すため、先に `armPaper` がラベルを付けていないと、移すものが無いため。
      for (const img of box.querySelectorAll('img')) {
        const alt = (img.getAttribute('alt') || '').trim();
        const fig = document.createElement('figure');
        keepMark(img, fig);
        img.replaceWith(fig);
        fig.append(img);
        if (alt) {
          const cap = document.createElement('figcaption');
          cap.textContent = alt;
          fig.append(cap);
        }
      }
      draw();
      quiet = false;
    };

    /// 入力があった場合は、入力が止まってから Markdown に書き戻して Swift に渡す。
    ///
    /// **IME の変換中は渡さない。** `input` は変換中の 1 文字ごとに発生するため、
    /// 500ms の待ち時間が**変換の途中で終わる場合がある**。その時点で渡すと、未確定の
    /// 文字が保存される。同期先には「あいう」が送信され、次に「愛」が送信される。
    /// つまり、履歴に確定前のテキストが記録され、マージする側には相手が 2 回書いたように見えるため。
    /// デスクトップ版と同じ規則である（`gui/screen/editor.js` の `composing`）。
    box.addEventListener('input', () => {
      if (quiet) return;
      clearTimeout(hold);
      const send = () => {
        // 待ち時間が変換中に終わった場合は、待ち時間を計り直すだけで、渡さない。
        if (composing) { hold = setTimeout(send, 500); return; }
        const md = paperToMd(box, head);
        // **書き戻せない場合は渡さない。** 空を渡すと、そのブロックが通知されずに
        // 消え、利用者が気づくのは何回か保存した後になるため。
        // 渡せないことは1回だけ Swift に知らせ、Swift が利用者に表示する（PAPER.ja.md 六章の戊）。
        if (md === null) {
          if (!stuck) { stuck = true; window.webkit.messageHandlers.stuck.postMessage(true); }
          return;
        }
        if (stuck) { stuck = false; window.webkit.messageHandlers.stuck.postMessage(false); }
        window.webkit.messageHandlers.wrote.postMessage(md);
      };
      hold = setTimeout(send, 500);
    });

    /// 同期で反映された行に、背景色を付ける。**色は、できるだけ細かい単位で付ける。**
    ///
    /// 箇条書きは `<ul>` 1 つで 1 つのブロックのため、最上位の要素だけを見て色を付けると、
    /// 1 行が反映されただけで 3 行とも色が付く。買い物リストがこの形である（依頼 356）。
    /// 行のラベルは `<li>` にも付いているため、`<li>` まで下りて探す。最初の `<li>` は
    /// ラベルを持たない（親と同じ行を指す）ため、親の行番号を引き継ぐ。
    /// `<li>` まで下りられない形の場合は、そのブロック全体に色を付ける。
    window.paint = (came, both) => {
      for (const b of box.querySelectorAll('.came,.both')) b.classList.remove('came', 'both');
      if (!came.length && !both.length) return;
      const owner = new Map();
      const walk = (node, up) => {
        for (const b of node.children) {
          let line = Number(b.dataset.line);
          if (Number.isNaN(line) && up !== null && b === node.children[0]) line = up;
          if (!Number.isNaN(line)) owner.set(line, b);
          walk(b, Number.isNaN(line) ? up : line);
        }
      };
      walk(box, null);
      const put = (rows, cls) => {
        for (const n of rows) {
          const at = owner.get(n);
          if (at) { at.classList.add(cls); continue; }
          for (const b of box.children) {
            const from = Number(b.dataset.line);
            if (Number.isNaN(from)) continue;
            const span = Number(b.dataset.span) || 1;
            if (from <= n && n < from + span) { b.classList.add(cls); break; }
          }
        }
      };
      put(came, 'came');
      put(both, 'both');
    };

    /// **いまどこを見ているかを、こまめに伝えておく。**
    ///
    /// 画面を切り替える際に問い合わせる形にすると、結果を待つ間、画面が止まるため。
    /// 先に渡しておけば、切り替える側は待たずに参照できる。渡すのは caret の
    /// あるブロックの行番号で、caret が無い場合は**画面の最上部に見えているブロック**の行番号である。
    let tellAt = () => {
      let n = document.getSelection() && document.getSelection().anchorNode;
      if (n && n.nodeType === 3) n = n.parentElement;
      let at = n && box.contains(n) ? n.closest('#paper > *') : null;
      if (!at) {
        const top = box.getBoundingClientRect().top;
        for (const b of box.children) {
          if (b.getBoundingClientRect().bottom > top + 4) { at = b; break; }
        }
      }
      const line = at ? Number(at.dataset.line) : NaN;
      if (!Number.isNaN(line)) window.webkit.messageHandlers.at.postMessage(line);
    };
    let atHold = null;
    const tellSoon = () => { clearTimeout(atHold); atHold = setTimeout(tellAt, 250); };
    document.addEventListener('selectionchange', tellSoon);
    window.addEventListener('scroll', tellSoon, { passive: true });
    box.addEventListener('scroll', tellSoon, { passive: true });

    /// チェックボックスは入力するものではなく、タップするものである。
    /// 切り替える対象は、何番目かではなく行番号で指定する。
    box.addEventListener('click', (e) => {
      const mark = e.target.closest('.box');
      if (mark) {
        e.preventDefault();
        const done = mark.getAttribute('aria-pressed') !== 'true';
        // **タップした時点で、チェックを切り替える**（デスクトップ版と同じ・依頼 408）。
        // タップしてから少し遅れて変わると、利用者は操作が反映されたかどうかが分からないため。
        // core の結果は後で届くが、チェックボックスの状態は DOM が既に持っている。
        mark.setAttribute('aria-pressed', String(done));
        window.webkit.messageHandlers.tick.postMessage({
          line: Number(mark.dataset.line), done,
        });
        return;
      }
    });

    /// **直接編集できないブロックとリンクは、1 回のタップでポップアップを表示する**（デスクトップ版と同じ・依頼 403）。
    ///
    /// 長押しでしか図の編集画面を開けず、タップしても何も起きない場合、
    /// 利用者には壊れているように見えるため。また、タップでリンク先へ移動するだけでは、
    /// リンクの文字を修正する方法が無いため。
    ///
    /// 操作の選択には**iOS のダイアログ**（`confirmationDialog`）を使う。画面の中に独自に
    /// 描画すると、キーボードや選択範囲の表示と重なるため。タップされた要素はここで保存し、
    /// 操作が選択されると `window.did` が呼ばれる。
    let picked = null;
    box.addEventListener('click', (e) => {
      if (e.target.closest('.box')) return;            // チェックボックスは上の処理で扱う
      const a = e.target.closest('a[href]');
      if (a) {
        const href = a.getAttribute('href') || '';
        if (href.startsWith('#')) return;              // ノートの中への移動は、既定の動作のままにする
        e.preventDefault();
        picked = a;
        window.webkit.messageHandlers.menu.postMessage({ kind: 'link', at: href });
        return;
      }
      let art = e.target.closest('.mermaid, pre, figure, img');
      if (!art || !box.contains(art)) return;
      // **入力できるコードブロックは、タップすると caret を置く**（依頼 645）。
      // ポップアップを表示するのは、直接編集できないブロック（図・画像）だけである。
      // コードブロックでもポップアップを表示すると、**コードブロックの中をタップで編集できない**ため。
      // コードブロックのポップアップ（コードで直す・消す）は、長押しで表示する。
      if (art.tagName === 'PRE' && !richBlock(art)) return;
      // **画像は、囲んでいる `<figure>` を対象にする。** `closest` は最も内側の要素を返すため、
      // 画像をタップすると `<img>` が返る。元のテキスト（`data-md`）を持つのは、
      // `keepMark` で受け取った `<figure>` の側のため、親の要素へ移る。
      // `<figure>` を渡さないと、大きさを変更する対象が分からないため（依頼 420）。
      if (art.tagName === 'IMG' && art.parentElement?.tagName === 'FIGURE') {
        art = art.parentElement;
      }
      e.preventDefault();
      picked = art;
      const kind = art.tagName === 'FIGURE' || art.tagName === 'IMG' ? 'img'
        : (art.classList.contains('mermaid') || art.querySelector('code.language-mermaid') ? 'fig' : 'pre');
      window.webkit.messageHandlers.menu.postMessage({
        kind, at: art.dataset.md || '', line: Number(art.dataset.line ?? -1),
      });
    });

    /// **入力できるコードブロックのポップアップは、長押しで表示する**（依頼 645）。
    ///
    /// タップは「その位置に入力する」操作にしたため、「コードで直す」「消す」を選ぶ方法が
    /// 別に必要である。デスクトップ版では右クリックに移した操作を、iPhone 版では
    /// 長押しに割り当てる（`contextmenu` は `WKWebView` でも長押しで発生する）。
    ///
    /// **文字を選択している場合は、何もしない。** コードブロックの中の文字を選択するための長押しで
    /// ポップアップを表示すると、コピーも削除もできなくなるため。
    box.addEventListener('contextmenu', (e) => {
      const art = e.target.closest('pre');
      if (!art || !box.contains(art) || richBlock(art)) return;
      const sel = getSelection();
      if (sel && !sel.isCollapsed && String(sel).length) return;
      e.preventDefault();
      picked = art;
      window.webkit.messageHandlers.menu.postMessage({
        kind: 'pre', at: art.dataset.md || '', line: Number(art.dataset.line ?? -1),
      });
    });

    /// caret が動いたら、位置を保存する（切り出した処理の `markCaret`）。**フォーカスが
    /// 外れた後に挿入するもの（絵文字など）の挿入位置は、この保存した位置で決まる。**
    document.addEventListener('selectionchange', () => markCaret(box));

    /// 絵文字を caret の位置に挿入する（依頼 418）。
    ///
    /// **`focus()` だけでは caret は元の位置に戻らない。** 絵文字の選択画面を表示した時点で
    /// 画面からフォーカスが外れているため、保存した位置へ caret を戻してから挿入する。
    /// 戻さないと、絵文字がノートの先頭に挿入されるため（依頼 461）。
    window.putFace = (ch) => {
      if (!caretBack(box)) box.focus();
      // 範囲を選択していた場合は、先に選択した範囲を削除する（デスクトップ版と同じ・`cutSpan`・依頼 770）。
      cutSpan(box);
      typeIn(ch);
    };

    /// ダイアログで選択された操作を、画面の側で実行する。
    window.did = (what) => {
      const n = picked;
      picked = null;
      if (!n) return;
      if (what === 'drop') {
        // 画像を削除した段落が空になった場合は、段落ごと削除する。空の段落が残ると、
        // ノートに不要な空行が増えるため。
        const par = n.parentElement;
        n.remove();
        if (par && par !== box && !par.children.length && !par.textContent.trim()) par.remove();
        // 何も残らない場合は、入力できる空の行を追加する。
        if (!box.children.length) {
          const p = document.createElement('p');
          p.append(document.createElement('br'));
          box.append(p);
        }
        box.dispatchEvent(new Event('input'));
      } else if (what === 'edit') {
        // リンクの文字を修正する。リンクの末尾に caret を置くだけである。
        const r = document.createRange();
        r.selectNodeContents(n);
        r.collapse(false);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        box.focus();
      }
    };

    /// caret があるブロックを返す。
    function here() {
      const sel = getSelection();
      if (!sel || !sel.rangeCount) return null;
      let n = sel.getRangeAt(0).startContainer;
      while (n && n.parentElement !== box) n = n.parentElement || n.parentNode;
      return n && n.parentElement === box ? n : null;
    }

    /// 書式のボタンの列からの指示を実行する。デスクトップ版と同じ `execCommand` を使う。
    window.mark = (what) => {
      box.focus();
      // **同じボタンで、書式の付与と解除を行う**（デスクトップ版と同じ・依頼 406）。
      // 書式の中でボタンをタップすると、書式が解除される。長い引用を 1 行ずつ解除するのは、
      // タップでは手間がかかるため。
      //
      // **1 行は、見出しか箇条書きの項目のどちらか 1 つにする。** 箇条書きにする前に見出しを
      // 解除する。`- ## 見出し` は `blockToMd` が扱えず、保存すると通知されずに失われるため。
      //
      // **ブロックの種類は、切り出した処理の `blockAs` が決める**（デスクトップ版と共通）。
      // 表のセルでは箇条書きにしない、項目を見出しにする際は箇条書きを解除する、
      // 段落の中に入った箇条書きを外へ出す、といった判断である。ここに別の判断を書くと、
      // 同じノートが端末によって別のテキストになるため。
      if (what === 'bold') document.execCommand('bold');
      else if (what === 'italic') document.execCommand('italic');
      else if (what === 'strike') document.execCommand('strikeThrough');
      else if (what === 'ul' || what === 'ol') {
        if (!blockAs(box, what)) return;
      } else if (what === 'quote') {
        blockAs(box, 'blockquote');
      } else if (what === 'fence') {
        // **コードブロック**（依頼 644）。選択した範囲をコードブロックで囲む。選択していない
        // 場合は、下に空のコードブロックを追加する。判断は切り出した処理の `fenceAs` が行う
        // （デスクトップ版と共通）。ここに別の判断を書くと、同じノートが端末によって
        // 別のテキストになるため。
        // **囲めない場合は、何もせずに戻る。** 囲めないのは、元のテキストを持たない図が
        // 選択範囲に含まれる場合だけである。囲むと図が消えるため。
        if (!fenceAs(box)) return;
      } else if (what === 'check') check();
      else if (what === 'head') {
        // タップするたびに、見出しが 1 段深くなる。デスクトップ版と同じ（`#` → `##` → `###` → 無し）。
        // 深さは caret のある行で判定する（デスクトップ版と同じ `headNow`・依頼 776）。
        const now = headNow(box);
        if (!blockAs(box, now >= 3 ? 'p' : 'h' + (now + 1))) return;
      } else if (what === 'para') {
        // **段落を分ける。** iPhone の Return は改行のため、このボタンで新しい段落を作る。
        // 処理はデスクトップ版の Enter と同じ関数を通す（チェックボックス・引用・見出し・表。
        // それ以外はブラウザの既定の動作）。
        const sel = getSelection();
        let n = sel?.anchorNode;
        if (n && n.nodeType === 3) n = n.parentElement;
        const li = n?.closest?.('li');
        // コードブロックの中では、コードブロックの中で改行する（依頼 644・`checkFenceReturn`）。
        if (!checkFenceReturn(box)
          && !(li ? checkEnter(li) : false) && !quitEnter(n) && !checkReturn(box) && !padEnter(box)) {
          document.execCommand('insertParagraph');
        }
      } else if (what.startsWith('mv:')) move(what.slice(3));
      else if (what === 'in') checkTab(box, false);
      else if (what === 'out') checkTab(box, true);
      else if (what.startsWith('h')) { if (!blockAs(box, what)) return; }
      box.dispatchEvent(new Event('input'));
    };

    /// caret を 1 つ移動する（依頼 398）。
    ///
    /// **`WKWebView` には、iOS の矢印のボタンが表示されない。** 「コード」の画面は
    /// `UITextView` のため、キーボードの上に iOS 標準のボタン（∧ ∨）が表示される。
    /// 「表示」画面には表示されず、iPhone で caret を 1 文字移動するのは、指では難しいため。
    ///
    /// **移動は `selection.modify` で行う。** ノードを独自にたどると、チェックボックスや書式の
    /// 境目で止まるため。`selection.modify` は文字の並びを把握している。
    const move = (dir) => {
      box.focus();
      const sel = getSelection();
      if (!sel || !sel.modify) return;
      const by = (dir === 'up' || dir === 'down') ? 'line' : 'character';
      const to = (dir === 'up' || dir === 'left') ? 'backward' : 'forward';
      sel.modify('move', to, by);
    };

    /// 現在の行を、タップできるチェックボックスの付いた行にする。
    ///
    /// **`execCommand` ではチェックボックスを作成できない。** 箇条書きにしてから、
    /// チェックボックスを先頭に追加する。チェックボックスは `<button class="box">` で、
    /// `paperToMd` はこれを `- [ ]` に書き戻す。
    function check() {
      // **判断は切り出した処理の `checkLine` が行う**（デスクトップ版と共通）。caret のある 1 行だけを
      // チェックボックスにし、既に付いている場合は外す。表のセルでは何もしない。
      checkLine(box);
    }

    /// チェックボックスの行の Enter は、デスクトップ版と同じ関数（`checkEnter`）に渡す。
    ///
    /// **操作の結果を端末で分けない。** ここで別の処理を書くと、同じノートに
    /// デスクトップ版で行を追加するとチェックボックス、iPhone 版で追加すると箇条書きになる。
    /// 利用者がその違いに気づくのは、何日か経ってからになるため。
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      if (e.shiftKey || e.metaKey || e.ctrlKey) return;
      // `here()` は画面の直下の要素（ここでは `<ul>`）まで上がるため、caret の
      // ノードから直接たどる。
      let n = getSelection()?.anchorNode;
      if (n && n.nodeType === 3) n = n.parentElement;
      if (!n || !box.contains(n)) return;
      // **コードブロックの中は、最初にここで扱う**（依頼 644）。既定の動作では、コードブロックが
      // 2 つに分かれるため。デスクトップ版と同じ関数（`checkFenceReturn`）に渡す。
      if (checkFenceReturn(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      const li = n.closest('li');
      // **iPhone の Return は改行とする。** 新しい段落は、書式のボタンの列の「新しい段落」で作る。
      // iOS のメモも LINE も Return は改行で、iPhone には `Shift+Enter` が無いため。
      // チェックボックス・引用・見出し・表は、デスクトップ版と同じ関数を通す
      // （`checkEnter` / `quitEnter` / `checkReturn`）。
      if (li ? checkEnter(li) : false) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (quitEnter(n)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (checkReturn(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (quoteEnter(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (!checkSoftReturn(box)) return;
      e.preventDefault();
      box.dispatchEvent(new Event('input'));
    });

    /// 行頭の Backspace は、デスクトップ版と同じ関数（`checkBack`）に渡す。
    ///
    /// **操作の結果を端末で分けない。** 既定の動作では、途中の項目が前の項目と
    /// つながる。つまり、チェックボックスが 1 つ通知されずに消え、2 つの「やること」が 1 行に
    /// なる。デスクトップ版で修正した動作が iPhone 版で修正されていない状態を避けるため。
    ///
    /// **`beforeinput` でも受け取る。** iPhone のキーボードの delete は `keydown` を
    /// 発生させないことがある（`keyCode` が 229 のまま届く）。その場合は
    /// `deleteContentBackward` として `beforeinput` に届くため。
    const back = (e) => {
      if (e.isComposing) return;
      // 選択範囲を削除する場合は、表を壊さず、どの操作でも同じ削除のしかたにする処理を先に通す
      // （デスクトップ版と同じ・`cutSpan`・依頼 770）。
      if (cutSpan(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (!checkBack(box)) return;
      e.preventDefault();
      box.dispatchEvent(new Event('input'));
    };
    /// 行末の Delete（外付けのキーボード・fn+delete）。次の行が記号付きの行の場合は、何も
    /// しない（デスクトップ版と同じ・`checkDel`・総当たりの決まり 2）。
    const fwd = (e) => {
      if (e.isComposing) return;
      if (cutSpan(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (!checkDel(box)) return;
      e.preventDefault();
    };
    box.addEventListener('keydown', (e) => {
      if (e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Backspace') back(e);
      else if (e.key === 'Delete') fwd(e);
    });
    box.addEventListener('beforeinput', (e) => {
      if (e.inputType === 'deleteContentBackward') back(e);
      else if (e.inputType === 'deleteContentForward') fwd(e);
    });

    /// 外付けのキーボードの Tab。**iPhone のキーボードには Tab が無い**（通常は書式のボタンの列の「一段深く」「一段浅く」を使う）。
    /// 外付けのキーボードを接続した利用者が、デスクトップ版と同じ操作で使えるようにするため。
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.isComposing || e.keyCode === 229) return;
      if (!checkTab(box, e.shiftKey)) return;
      e.preventDefault();
      box.dispatchEvent(new Event('input'));
    });

    /// 目次から呼ばれ、指定の行のブロックを画面の最上部へスクロールする。
    ///
    /// **該当する行が無い場合は、何もしない。** 行番号は front matter を含むため、本文だけの
    /// 画面には存在しない番号が届くことがある。最上部へ移動するより、動かないほうが、
    /// 利用者は移動できなかったことが分かるため。
    window.go = (n) => {
      const at = box.querySelector('[data-line="' + n + '"]');
      if (at) at.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };

    /// 入力した文字を、書式の外に置く（デスクトップ版と同じ `outOfDress`）。
    ///
    /// **書式を付けたのは選択した文字で、これから入力する文字ではないため。** かな漢字の入力では、
    /// 変換の開始時に書式の外へ出す。変換中に選択範囲を動かすと、変換が壊れるため。
    box.addEventListener('beforeinput', (e) => {
      if (e.isComposing || e.inputType !== 'insertText' || e.data == null) return;
      // 範囲を選択して入力した場合は、先に選択した範囲を削除する（デスクトップ版と同じ・`cutSpan`・依頼 770）。
      if (cutSpan(box)) {
        e.preventDefault();
        typeIn(e.data);
        box.dispatchEvent(new Event('input'));
        return;
      }
      // `# ` と `- [ ] ` は入力した時点で形にする（デスクトップ版と同じ `shapeNow`・依頼 805）。
      if (shapeNow(box, e.data)) {
        e.preventDefault();
        box.dispatchEvent(new Event('input'));
        return;
      }
      if (!outOfDress()) return;
      e.preventDefault();
      document.execCommand('insertText', false, e.data);
      box.dispatchEvent(new Event('input'));
    });
    box.addEventListener('compositionstart', () => { composing = true; outOfDress(); });
    box.addEventListener('compositionend', () => {
      composing = false;
      // **確定した時点では、画面を作り直さない。** 作り直すと caret の位置が変わるため。
      // 通常の待ち時間で渡すだけにする。保留していた作り直しがあれば、その後で実行する。
      box.dispatchEvent(new Event('input'));
      if (drawAfter) { drawAfter = false; window.show(drawAfter0.html, drawAfter0.text, drawAfter0.dark); }
    });

    /// 図を描画する。**mermaid は必要な場合だけ読み込む。** 3.4MB のライブラリを、図の無いノートで読み込まないため。
    let lib = null;
    async function draw() {
      const blocks = [...box.querySelectorAll('pre > code.language-mermaid')];
      if (!blocks.length) return;
      if (!lib) {
        await new Promise((go, no) => {
          const tag = document.createElement('script');
          tag.src = 'mermaid.min.js';
          tag.onload = go;
          tag.onerror = no;
          document.head.append(tag);
        }).catch(() => {});
        lib = globalThis.mermaid || null;
        if (!lib) return;
        // 図の色と設定は、デスクトップ版と同じものを使う（`Drawing` が作成して渡す）。
        lib.initialize(window.__mmd
          || { startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true });
      }
      // mermaid が大きさを測るために作成した仮の要素を削除する。**削除するのは `document.body` の
      // 直下の要素だけである。** 返される SVG にも同じ id が付くため、id だけで
      // 削除すると、画面に挿入した図そのものが消えるため。
      const sweep = (id) => {
        for (const at of [id, 'd' + id]) {
          const n = document.getElementById(at);
          if (n && n.parentElement === document.body) n.remove();
        }
        for (const x of document.body.querySelectorAll(':scope > [id^="dm"]')) x.remove();
      };
      for (const code of blocks) {
        const id = 'm' + Math.random().toString(36).slice(2);
        try {
          const { svg } = await lib.render(id, code.textContent);
          const div = document.createElement('div');
          div.className = 'mermaid';
          div.innerHTML = svg;
          // **元のテキストと行番号を引き継ぐ。** 引き継がないと、テキストに書き戻す際に
          // この図の中身がどこにも無く、保存するたびに図が消えるため。
          for (const k of ['line', 'span', 'md']) {
            if (code.parentElement.dataset[k] !== undefined) {
              div.dataset[k] = code.parentElement.dataset[k];
            }
          }
          div.contentEditable = 'false';
          code.parentElement.replaceWith(div);
        } catch { /* 描画できない図は、書いたテキストのまま残す */ }
        finally { sweep(id); }
      }
    }
    </script></body></html>
    """

    final class Hand: NSObject, WKNavigationDelegate, WKScriptMessageHandler, WKURLSchemeHandler {
        var parent: Paper
        weak var web: WKWebView?
        var folder: URL?
        private var ready = false
        private var shown = ""
        private var darkShown: Bool?
        private var sizeShown: Int?
        private var paletteShown = ""

        /// 配色を画面に設定する（変更があった場合のみ）。
        func paint(_ web: WKWebView, _ vars: [String: String]) {
            guard ready else { return }
            let data = (try? JSONSerialization.data(withJSONObject: vars)) ?? Data("{}".utf8)
            let json = String(data: data, encoding: .utf8) ?? "{}"
            if json == paletteShown { return }
            paletteShown = json
            web.evaluateJavaScript("window.setPalette(\(json)); true")
        }
        /// チェックボックスがタップされた直後かどうか。真の場合、次に届くテキストは、既に画面に表示されている。
        private var ticking = false

        init(_ parent: Paper) { self.parent = parent }

        func webView(_ web: WKWebView, didFinish: WKNavigation!) {
            ready = true
            shown = ""
            paletteShown = ""
            paint(web, parent.palette)
            show(parent.text, dark: parent.dark, size: parent.size)
        }

        /// core が作成した HTML を画面に渡す。**HTML を作成するのは core である。** どの行が見出しかを
        /// iPhone 版が判断すると、`#仕事` というタグの行が見出しになるため。
        func show(_ text: String, dark: Bool, size: Int) {
            guard ready, let web,
                  text != shown || dark != darkShown || size != sizeShown else { return }
            // チェックボックスのタップで変わったテキストの場合は、**保存するだけで画面を作り直さない**。
            if ticking {
                ticking = false
                shown = text
                return
            }
            shown = text
            darkShown = dark
            sizeShown = size
            // 文字の大きさは、画面を作り直さずに変更できる。ルート要素に CSS 変数を 1 つ設定するだけである。
            web.evaluateJavaScript(
                "document.documentElement.style.setProperty('--size', '\(size)px'); true")
            guard let out = try? Cian.call("html", ["text": text]),
                  let html = out["html"] as? String
            else { return }
            web.evaluateJavaScript(
                "window.__mmd = \(Paper.mmdOptions(dark: dark));"
                + "window.show(\(json(html)), \(json(text)), \(dark)); true")
        }

        func userContentController(
            _ c: WKUserContentController, didReceive m: WKScriptMessage
        ) {
            switch m.name {
            case "wrote":
                guard let md = m.body as? String else { return }
                // 自分が渡したテキストが返ってきただけの場合は、更新しない。
                guard md != shown else { return }
                shown = md
                parent.text = md
            case "at":
                guard let line = (m.body as? NSNumber)?.intValue else { return }
                parent.onAt?(line)
            case "tick":
                guard let d = m.body as? [String: Any],
                      let line = (d["line"] as? NSNumber)?.intValue,
                      let done = d["done"] as? Bool else { return }
                // **画面を作り直さない。** チェックボックスは画面の上で既に切り替わっていて、core が
                // 返すのは同じ状態である。作り直すと caret の位置が変わり、長いノートでは
                // 画面が一瞬止まるため（デスクトップ版と同じ対応・依頼 408）。次に届くテキストは、
                // 既に表示しているものとして扱う。
                ticking = true
                parent.onCheck?(line, done)
            case "fix":
                if let md = m.body as? String { parent.onFix?(md) }
            case "stuck":
                parent.onStuck?((m.body as? Bool) ?? false)
            // **画面の中で発生したエラーは、ここでログに出力する。** 出力しないと、`window.onerror`
            // の送信先が無く、`paper.js` のエラーを誰も確認できないため。
            case "trouble":
                NSLog("amber paper: %@", String(describing: m.body))
            case "menu":
                guard let d = m.body as? [String: Any],
                      let kind = d["kind"] as? String else { return }
                parent.onMenu?(kind, d["at"] as? String ?? "",
                               (d["line"] as? NSNumber)?.intValue ?? -1)
            default:
                print("[表示] \(m.body)")
            }
        }

        private func json(_ v: Any) -> String {
            guard let d = try? JSONSerialization.data(withJSONObject: [v]),
                  let s = String(data: d, encoding: .utf8) else { return "\"\"" }
            return String(s.dropFirst().dropLast())
        }

        // MARK: `amber://` のファイルを返す処理
        //
        // **ノートのフォルダの外にあるファイルは返さない。** 画像のパスはノートのフォルダを起点に解決し、
        // `..` でフォルダの外を指すものは返さない。利用者が書いたテキストをページに表示している
        // ため、パスがフォルダの外を指していないことを、Swift の側で確認する。

        func webView(_ web: WKWebView, start task: WKURLSchemeTask) {
            guard let url = task.request.url else { return task.didFailWithError(Waiter.gone) }
            let name = url.lastPathComponent
            var at: URL?
            if url.host == "app" {
                at = Bundle.main.url(forResource: (name as NSString).deletingPathExtension,
                                     withExtension: (name as NSString).pathExtension)
            } else if url.host == "note", let folder {
                let rest = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                let want = folder.appendingPathComponent(rest).standardizedFileURL
                if want.path.hasPrefix(folder.standardizedFileURL.path) { at = want }
            }
            guard let at, let body = try? Data(contentsOf: at) else {
                return task.didFailWithError(Waiter.gone)
            }
            let kind = Waiter.kinds[at.pathExtension.lowercased()] ?? "application/octet-stream"
            task.didReceive(URLResponse(url: url, mimeType: kind,
                                        expectedContentLength: body.count,
                                        textEncodingName: "utf-8"))
            task.didReceive(body)
            task.didFinish()
        }

        func webView(_ web: WKWebView, stop task: WKURLSchemeTask) {}
    }

    /// 図の設定。**`Drawing` と同じものを使う。** 同じノートの同じ図が、
    /// 「表示」画面と図の編集画面で異なる色で表示されないようにするため。
    static func mmdOptions(dark: Bool) -> String {
        Canvas.Hand.options(dark: dark)
    }

    enum Waiter {
        static let scheme = "amber"
        static let gone = NSError(domain: "amber", code: 404)
        static let kinds = [
            "js": "text/javascript", "css": "text/css", "png": "image/png",
            "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif",
            "webp": "image/webp", "heic": "image/heic", "svg": "image/svg+xml",
        ]
    }
}
