import SwiftUI
import WebKit

/// 書式のボタンの列（SwiftUI）から、「表示」画面（WebView）へ指示を渡すオブジェクト。
/// 詳しい説明: docs/source-notes.ja.md
final class PaperHand: ObservableObject {
    var send: ((String) -> Void)?
    func mark(_ what: String) { send?(what) }
    /// 目次で選択された行の見出しへ移動する。`line` は、front matter を含むファイルの行番号である。
    func go(line: Int) { send?("go:\(line)") }
    /// ポップアップで選択された操作を、画面の側で実行させる（依頼 403）。
    func did(_ what: String) { send?("did:\(what)") }
    /// 絵文字を、入力中の位置に挿入する（依頼 418）。
    func put(_ ch: String) { send?("put:\(ch)") }
}

struct Paper: UIViewRepresentable {
    /// 表示中のノートの Markdown（front matter を除いた本文）。
    @Binding var text: String
    /// 表示しているノートのフォルダ。画像の相対パスの起点にする。
    let folder: URL
    let dark: Bool
    /// 「表示」画面の文字の大きさ（px）。一覧と同じ比率の大きさを、数値で渡す。
    /// SwiftUI の文字の大きさの設定は、WebView に反映されないため。
    let size: Int
    /// チェックボックスがタップされた際に呼ぶ関数。変更を core を通して保存するため。
    var onCheck: ((Int, Bool) -> Void)?
    /// 表示中（入力中）のファイルの行番号を受け取る関数。画面を切り替える際に使う。
    var onAt: ((Int) -> Void)?
    /// 同期で相手から反映された行と、競合して両方を残した行（ファイルの行番号・0 起点）。
    /// ノートの本文には記録されていないため、色を付ける行を呼び出し側から渡す。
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
    /// ロック（依頼 629）。true の間は、「表示」画面の本文を編集できない状態にする。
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
        // 表示中の行番号を、画面が動くたびに受け取る。
        // 画面を切り替えた後では「表示」画面が既に無く、同じ位置を開くための行番号を取得できないため。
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
        // 同期で反映された行の背景色を、更新のたびに付け直す。画面を作り直すと、色が消えるため。
        let js = "window.paint(\(came),\(both)); true"
        web.evaluateJavaScript(js.replacingOccurrences(of: " ", with: ""))
        web.evaluateJavaScript("window.setLocked(\(locked)); true")
    }

    /// 「表示」画面の HTML。見た目はデスクトップ版に合わせる。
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
      /* 折りたたみ（依頼 619）。見た目はデスクトップ版と同じにし、タップで開閉する。 */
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
      /* コードブロックの中の琥珀色の文字（依頼 437）。デスクトップ版より小さい文字で表示する。
       * ロゴの絵は 43 列あり、本文と同じ大きさでは、iPhone の画面の右端で切れるため。 */
      #paper pre > code.language-amber{color:var(--amber);display:block;
        line-height:1;font-size:.72em}
      #paper table{border-collapse:collapse;display:block;overflow-x:auto;
        max-width:100%}
      #paper th,#paper td{border:1px solid var(--line);padding:6px 10px;
        text-align:left}
      #paper th{background:var(--rail);font-weight:700}
      #paper img{max-width:100%;height:auto;border-radius:9px;
        border:1px solid var(--line)}
      /* チェックボックスの枠は、タップできる大きさにするため CSS で描く（依頼 395）。
       * core が入れる文字（`☑` / `☐`）は、枠の中に重なって見えるため表示しない。 */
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
      /* 注記の5種類を、デスクトップ版と同じ色で分ける（依頼 465）。
       * 見た目が同じだと、警告と備忘が並んだときに見分けられないため。 */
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
      /* 同期で反映された行は、背景を淡い色にする（デスクトップ版と同じ）。
       * 同じ箇所を2人が更新し、両方を残した行だけ、左側に線を追加する。 */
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
    /// IME の変換中かどうか。変換が確定するまで、画面を変更しない（デスクトップ版と同じ）。
    let composing = false;
    /// 変換中に届いた画面の作り直しの指示を、確定するまで保留する。
    let drawAfter = false;
    let drawAfter0 = null;

    window.onerror = (m, s, l) =>
      window.webkit.messageHandlers.trouble.postMessage(m + ' @' + l);

    /// ロック（依頼 629）。true の間は、画面を作り直しても本文を編集できない状態にする。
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
      // 変換中は画面を作り直さず、変換が確定した後に実行する（デスクトップ版と同じ・`drawAfter`）。
      // 作り直すと、未確定の文字が消えるため。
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
      // 画像を `<figure>` で囲む（デスクトップ版の `findPictures` と同じ）。`armPaper` の後に実行する。
      // 囲まないと元のテキスト（`data-md`）を持てず、「表示」画面で入力したときに画像が消える（依頼 411）。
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

    /// 入力が 500ms 止まったら、Markdown に書き戻して Swift に渡す。IME の変換中は渡さない。
    /// 変換中に渡すと、未確定の文字がノートに保存され、同期先にも送信されるため。
    box.addEventListener('input', () => {
      if (quiet) return;
      clearTimeout(hold);
      const send = () => {
        // 待ち時間が変換中に終わった場合は、待ち時間を計り直すだけで、渡さない。
        if (composing) { hold = setTimeout(send, 500); return; }
        const md = paperToMd(box, head);
        // 書き戻せない場合は本文を渡さず、書き戻せないことを1回だけ Swift に通知する（PAPER.ja.md 六章の戊）。
        // 空の本文を渡すと、書き戻せないブロックがノートから消えるため。
        if (md === null) {
          if (!stuck) { stuck = true; window.webkit.messageHandlers.stuck.postMessage(true); }
          return;
        }
        if (stuck) { stuck = false; window.webkit.messageHandlers.stuck.postMessage(false); }
        window.webkit.messageHandlers.wrote.postMessage(md);
      };
      hold = setTimeout(send, 500);
    });

    /// 同期で反映された行に背景色を付ける。箇条書きは、変わった `<li>` だけに付ける（依頼 356）。
    /// 最初の `<li>` は行番号を持たないため、親の行番号を使う。`<li>` が無い場合は、ブロック全体に付ける。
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

    /// 表示中の行番号を Swift に渡す。caret のあるブロックを優先し、無い場合は最上部に見えるブロックを使う。
    /// 画面を切り替える時点で問い合わせると、結果を待つ間、切り替えが止まるため。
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

    /// チェックボックスがタップされたときに、完了と未完了を切り替える。
    /// 切り替える対象は、何番目かではなく行番号で指定する。
    box.addEventListener('click', (e) => {
      const mark = e.target.closest('.box');
      if (mark) {
        e.preventDefault();
        const done = mark.getAttribute('aria-pressed') !== 'true';
        // チェックの表示は、core の結果を待たず、タップした時点で切り替える（デスクトップ版と同じ・依頼 408）。
        mark.setAttribute('aria-pressed', String(done));
        window.webkit.messageHandlers.tick.postMessage({
          line: Number(mark.dataset.line), done,
        });
        return;
      }
    });

    /// 図・画像・リンクをタップすると、操作を選択するダイアログを Swift 側で表示する（依頼 403）。
    /// タップされた要素を `picked` に保存し、操作が選択されると `window.did` が処理する。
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
      // 編集できるコードブロックでは、ダイアログを表示せず、タップした位置に caret を置く（依頼 645）。
      if (art.tagName === 'PRE' && !richBlock(art)) return;
      // 画像がタップされた場合は、囲んでいる `<figure>` を対象にする（依頼 420）。
      // 元のテキスト（`data-md`）を `<figure>` が持ち、大きさの変更に必要なため。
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

    /// 編集できるコードブロックは、長押しすると操作のダイアログを表示する（依頼 645）。
    /// 文字を選択している場合は表示しない。表示すると、コピーや削除の操作ができないため。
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

    /// caret が動くたびに、位置を保存する（`markCaret`）。
    /// 絵文字など、画面からフォーカスが外れた後に挿入するものは、保存した位置に入る。
    document.addEventListener('selectionchange', () => markCaret(box));

    /// 絵文字を、保存した caret の位置に挿入する（依頼 418）。
    /// `focus()` だけでは caret が元の位置に戻らず、絵文字がノートの先頭に入るため（依頼 461）。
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
      // 書式のボタンの処理。同じボタンで、書式の付与と解除を行う（デスクトップ版と同じ・依頼 406）。
      // ブロックの種類は、デスクトップ版と共用する `blockAs` が変更する。
      if (what === 'bold') document.execCommand('bold');
      else if (what === 'italic') document.execCommand('italic');
      else if (what === 'strike') document.execCommand('strikeThrough');
      else if (what === 'ul' || what === 'ol') {
        if (!blockAs(box, what)) return;
      } else if (what === 'quote') {
        blockAs(box, 'blockquote');
      } else if (what === 'fence') {
        // 選択した範囲をコードブロックで囲む（依頼 644）。選択が無い場合は、下に空のコードブロックを追加する。
        // 元のテキストを持たない図が範囲に含まれる場合は、囲むと図が消えるため、何もしない。
        if (!fenceAs(box)) return;
      } else if (what === 'check') check();
      else if (what === 'head') {
        // タップするたびに、見出しが 1 段深くなる。デスクトップ版と同じ（`#` → `##` → `###` → 無し）。
        // 深さは caret のある行で判定する（デスクトップ版と同じ `headNow`・依頼 776）。
        const now = headNow(box);
        if (!blockAs(box, now >= 3 ? 'p' : 'h' + (now + 1))) return;
      } else if (what === 'para') {
        // 段落を分ける。iPhone の Return は改行のため、新しい段落はボタンで作る。
        // デスクトップ版の Enter と同じ関数を順に呼び、どれも処理しない場合は既定の動作で分ける。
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

    /// caret を上下左右に1つ移動する（依頼 398）。`selection.modify` を使い、書式の境目も越えて移動する。
    /// `WKWebView` では、キーボードの上に iOS 標準の矢印のボタンが表示されないため。
    const move = (dir) => {
      box.focus();
      const sel = getSelection();
      if (!sel || !sel.modify) return;
      const by = (dir === 'up' || dir === 'down') ? 'line' : 'character';
      const to = (dir === 'up' || dir === 'left') ? 'backward' : 'forward';
      sel.modify('move', to, by);
    };

    /// caret のある行を、タップできるチェックボックスの付いた行にする。
    function check() {
      // デスクトップ版と共用する `checkLine` が、チェックボックスの追加と解除を行う。
      // 表のセルでは何もしない。
      checkLine(box);
    }

    /// Enter の処理。デスクトップ版と共用する関数に渡し、同じ操作の結果を端末でそろえる。
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      if (e.shiftKey || e.metaKey || e.ctrlKey) return;
      // caret のあるノードを取得する。`here()` は画面の直下の要素を返し、`<li>` を特定できないため使わない。
      let n = getSelection()?.anchorNode;
      if (n && n.nodeType === 3) n = n.parentElement;
      if (!n || !box.contains(n)) return;
      // コードブロックの中では、`checkFenceReturn` が改行を入れる（依頼 644）。
      // 既定の動作では、コードブロックが2つに分かれるため、ほかの処理より先に確認する。
      if (checkFenceReturn(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      const li = n.closest('li');
      // チェックボックス・引用・見出し・表の Enter は、デスクトップ版と同じ関数で処理する。
      // ほかの場所では改行にする。iPhone には Shift+Enter が無く、新しい段落はボタンで作るため。
      if (li ? checkEnter(li) : false) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (quitEnter(n)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (checkReturn(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (quoteEnter(box)) { e.preventDefault(); box.dispatchEvent(new Event('input')); return; }
      if (!checkSoftReturn(box)) return;
      e.preventDefault();
      box.dispatchEvent(new Event('input'));
    });

    /// 行頭の Backspace は、デスクトップ版と同じ関数（`checkBack`）に渡す。`beforeinput` でも受け取る。
    /// iPhone のキーボードの delete は、`keydown` の `keyCode` が 229 になる場合があるため。
    const back = (e) => {
      if (e.isComposing) return;
      // 選択範囲がある場合は、先に `cutSpan` で削除する（デスクトップ版と同じ・依頼 770）。
      // 表を壊さず、どの操作で削除しても同じ結果にするため。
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

    /// 外付けのキーボードの Tab。デスクトップ版と同じく、項目の階層を変える。
    /// iPhone のキーボードには Tab が無く、書式のボタンの列の「一段深く」「一段浅く」を使う。
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || e.isComposing || e.keyCode === 229) return;
      if (!checkTab(box, e.shiftKey)) return;
      e.preventDefault();
      box.dispatchEvent(new Event('input'));
    });

    /// 目次から呼ばれ、指定された行のブロックを画面の最上部へスクロールする。
    /// 指定された行のブロックが無い場合は、移動しない。
    window.go = (n) => {
      const at = box.querySelector('[data-line="' + n + '"]');
      if (at) at.scrollIntoView({ block: 'start', behavior: 'smooth' });
    };

    /// 書式の直後に入力した文字を、書式の外に置く（デスクトップ版と同じ `outOfDress`）。
    /// かな漢字の変換では、変換の開始時に外へ出す。変換中に選択範囲を動かすと、変換が中断されるため。
    box.addEventListener('beforeinput', (e) => {
      if (e.isComposing || e.inputType !== 'insertText' || e.data == null) return;
      // 範囲を選択して入力した場合は、先に選択した範囲を削除する（デスクトップ版と同じ・`cutSpan`・依頼 770）。
      if (cutSpan(box)) {
        e.preventDefault();
        typeIn(e.data);
        box.dispatchEvent(new Event('input'));
        return;
      }
      // `# ` と `- [ ] ` は、空白を入力した時点で書式にする（デスクトップ版と同じ `shapeNow`・依頼 805）。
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
      // 確定した文字も、通常の待ち時間の後に Swift へ渡す。
      // 変換中に保留した画面の作り直しがあれば、続けて実行する。
      box.dispatchEvent(new Event('input'));
      if (drawAfter) { drawAfter = false; window.show(drawAfter0.html, drawAfter0.text, drawAfter0.dark); }
    });

    /// 図を描画する。mermaid は 3.4MB あるため、図のあるノートでだけ読み込む。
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
      // mermaid が大きさを測るために作成した仮の要素を、`document.body` の直下からだけ削除する。
      // 画面に挿入した SVG にも同じ id が付き、id だけで探すと図そのものが消えるため。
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
          // 図の元のテキストと行番号を、描画した要素に引き継ぐ。
          // 引き継がないと Markdown に書き戻せず、保存したときに図が消えるため。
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

        /// core が作成した HTML を画面に渡す。`text`・明暗・文字の大きさが変わった場合だけ実行する。
        func show(_ text: String, dark: Bool, size: Int) {
            guard ready, let web,
                  text != shown || dark != darkShown || size != sizeShown else { return }
            // チェックボックスのタップで変わったテキストは、表示済みとして記録し、画面を作り直さない。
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
                // チェックボックスの変更を core に渡す。画面の表示は既に切り替わっているため、作り直さない。
                // 作り直すと、caret の位置が変わり、長いノートでは表示が一瞬止まるため（依頼 408）。
                ticking = true
                parent.onCheck?(line, done)
            case "fix":
                if let md = m.body as? String { parent.onFix?(md) }
            case "stuck":
                parent.onStuck?((m.body as? Bool) ?? false)
            // `paper.js` を含む、画面の中で発生したエラーをログに出力する。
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

        /// バンドルの中のファイル（`app`）と、ノートのフォルダの中のファイル（`note`）だけを返す。
        /// ノートに `..` を含む画像のパスが書かれていても、フォルダの外のファイルを表示しないため。
        func webView(_ web: WKWebView, start task: WKURLSchemeTask) {
            guard let url = task.request.url else { return task.didFailWithError(Waiter.gone) }
            let name = url.lastPathComponent
            var at: URL?
            if url.host == "app" {
                at = Bundle.main.url(forResource: (name as NSString).deletingPathExtension,
                                     withExtension: (name as NSString).pathExtension)
            } else if url.host == "note", let folder {
                at = Waiter.file(url.path, in: folder)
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

    /// 図の設定を返す。図の編集画面（`Drawing.swift`）と同じ設定を使い、同じ図を同じ色で表示する。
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

        /// ノートに書かれたパスのファイルを返す。`folder` の外を指す場合は nil を返す。
        /// 区切りの「/」まで比べる。`Notes` を開いているときに、隣の `Notes2` を中と判定しないためである。
        static func file(_ path: String, in folder: URL) -> URL? {
            let rest = path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            let want = folder.appendingPathComponent(rest).standardizedFileURL
            return want.path.hasPrefix(folder.standardizedFileURL.path + "/") ? want : nil
        }
    }
}
