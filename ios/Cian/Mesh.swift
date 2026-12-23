#if DEBUG
import SwiftUI
import WebKit

/// iPhone 版の総当たり。「表示」画面で、位置 × 操作の組み合わせをすべて試す（`scripts/walk-phone.sh`）。
/// 詳しい説明: docs/source-notes.ja.md
@MainActor
enum Mesh {
    struct Outcome {
        var ran = 0
        var bad: [(String, String)] = []
    }

    /// 行のどこで実行しても同じ結果になるべき操作（デスクトップ版の総当たりの `SAME_ANYWHERE`）。
    private static let sameAnywhere: Set<String> = [
        "見出し", "箇条書き", "チェック", "番号", "引用", "Tab", "⇧Tab",
    ]

    static func run() async -> Outcome {
        var out = Outcome()
        // hand は画面からの通知の受信処理で、総当たりが終わるまで残す。
        let (web, hand) = makeWeb()
        defer { web.removeFromSuperview(); withExtendedLifetime(hand) {} }
        guard await load(web, &out) else { return out }

        // 操作を 1 つずつ実行する。
        guard let plan = (try? await web.callAsyncJavaScript(
            "return __mesh.plan()", contentWorld: .page)) as? [[String: Any]] else {
            out.bad.append(("iPhone の総当たり：試験の一覧", "plan() が一覧を返しません"))
            return out
        }
        var seen: [String: [String: String]] = [:]     // 位置による結果の違いを確認するため
        for c in plan {
            guard let md = c["md"] as? String, let target = c["target"] as? String,
                  let text = c["text"] as? String, let kind = c["kind"] as? String,
                  let whereAt = c["where"] as? String, let op = c["op"] as? String
            else { continue }
            let name = "iPhone の総当たり：\(target) / \(whereAt) / \(op)"
            let html = (try? Cian.call("html", ["text": md]))?["html"] as? String ?? ""
            if html.isEmpty { out.ran += 1; out.bad.append((name, "core が HTML を作成できません")); continue }
            let d = await runOne(web, name, "return await __mesh.run(html, md, text, kind, where, op)",
                                 ["html": html, "md": md, "text": text, "kind": kind, "where": whereAt, "op": op], &out)
            if sameAnywhere.contains(op), let after = d["md"] as? String {
                seen["\(target) / \(op)", default: [:]][whereAt] = after
            }
        }
        // 段落の先頭に記号と空白を入力した時点で、見出しとチェックボックスの書式になることを確認する（依頼 805）。
        let shapeMd = "上の段落。\n\nあ\n"
        let shapeHtml = (try? Cian.call("html", ["text": shapeMd]))?["html"] as? String ?? ""
        for (mark, want) in [("#", "# "), ("##", "## "), ("- [ ]", "- [ ] ")] {
            _ = await runOne(web, "iPhone の総当たり：段落の先頭で「\(mark)」のあとに空白を入力する",
                             "return await __mesh.runShape(html, md, mark, want)",
                             ["html": shapeHtml, "md": shapeMd, "mark": mark, "want": want], &out)
        }
        // 項目を2つ選択して文字を入力した結果を確認する（依頼 770）。
        let listMd = "- ひとつ\n- ふたつ\n  - 入れ子\n- みっつ\n"
        let listHtml = (try? Cian.call("html", ["text": listMd]))?["html"] as? String ?? ""
        for op in ["あ", "絵文字"] {
            _ = await runOne(web, "iPhone の総当たり：項目を2つ選択して / \(op)",
                             "return await __mesh.runSel(html, md, op)",
                             ["html": listHtml, "md": listMd, "op": op], &out)
        }
        await dressed(web, &out)
        // 行のどこで実行しても同じ結果かを確認する。
        for (key, byWhere) in seen where byWhere.count > 1 {
            out.ran += 1
            let values = Array(Set(byWhere.values.map { $0.trimmingCharacters(in: .newlines) }))
            if values.count > 1 {
                out.bad.append(("iPhone の総当たり：\(key)",
                                "行のどこで押したかで結果が違います（" + byWhere.keys.sorted().joined(separator: "・") + "）"))
            }
        }
        return out
    }

    /// 書式と改行を含む行の種類を変えても、文字と書式が失われないことを確認する（デスクトップ版の `walk-blocks.mjs`）。
    private static func dressed(_ web: WKWebView, _ out: inout Outcome) async {
        let texts = [
            ("前の文。**太字**と*斜体*と`コード`と[リンク](https://example.com/a)の後ろ。",
             ["前の文。", "**太字**", "*斜体*", "`コード`", "[リンク](https://example.com/a)", "の後ろ。"]),
            ("一行目の**太字**の後。\n二行目の文。", ["一行目の", "**太字**", "の後。", "二行目の文。"]),
            ("- 項目の**太字**と後ろの文", ["項目の", "**太字**", "と後ろの文"]),
            ("## 見出しの**太字**と後ろの文", ["見出しの", "**太字**", "と後ろの文"]),
        ]
        // 引用と注記の中の画像が、同じ引用の文字を直した後も残ることを確認する。
        let one = "![印](attachments/amber.png)", two = "![二つ目 w:200](attachments/amber.png)"
        for (md, keep) in [
            ("> 前の文\n>\n> \(one)\n> \(two)\n>\n> 後の文", ["前の文", one, two, "後の文"]),
            ("> [!NOTE]\n> 前の文\n>\n> \(one)", ["[!NOTE]", "前の文", one]),
            ("> 前の文 \(one) 後の文", ["前の文", one, "後の文"]),
        ] {
            let html = (try? Cian.call("html", ["text": md]))?["html"] as? String ?? ""
            _ = await runOne(web, "iPhone の総当たり：引用の中の画像 / \(md.prefix(12))",
                             "return await __mesh.runPicture(html, md, keep)",
                             ["html": html, "md": md, "keep": keep], &out)
        }
        for (md, keep) in texts {
            let html = (try? Cian.call("html", ["text": md]))?["html"] as? String ?? ""
            for op in ["quote", "head", "ul", "ol", "check"] {
                _ = await runOne(web, "iPhone の総当たり：書式のある行 / \(op) / \(md.prefix(12))",
                                 "return await __mesh.runDressed(html, md, op, keep)",
                                 ["html": html, "md": md, "op": op, "keep": keep], &out)
            }
        }
    }

    /// 総当たりに使う画面を、`Paper.makeUIView` と同じ構成で作る。
    /// 隠した画面では選択範囲や `execCommand` が動作しないことがあるため、ほぼ透明にして画面の端に置く。
    private static func makeWeb() -> (WKWebView, Paper.Hand) {
        let paper = Paper(text: .constant(""), folder: FileManager.default.temporaryDirectory,
                          dark: false, size: 17)
        let hand = Paper.Hand(paper)
        let config = WKWebViewConfiguration()
        for name in ["wrote", "tick", "fix", "menu", "trouble", "at"] {
            config.userContentController.add(hand, name: name)
        }
        config.setURLSchemeHandler(hand, forURLScheme: Paper.Waiter.scheme)
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 390, height: 640), configuration: config)
        web.navigationDelegate = hand
        web.alpha = 0.02
        hand.web = web
        if let on = UIApplication.shared.connectedScenes
            .compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first {
            on.addSubview(web)
        }
        web.loadHTMLString(Paper.page, baseURL: URL(string: Paper.Waiter.scheme + "://app/")!)
        return (web, hand)
    }

    /// paper.js が読み込まれるまで待ち、総当たりのスクリプトを読み込む。失敗した場合は out に記録して false を返す。
    private static func load(_ web: WKWebView, _ out: inout Outcome) async -> Bool {
        var up = false
        for _ in 0..<80 {
            if let ok = try? await web.evaluateJavaScript(
                "typeof paperToMd === 'function' && typeof window.show === 'function'"),
               (ok as? Bool) == true { up = true; break }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
        out.ran += 1
        guard up else {
            out.bad.append(("iPhone の総当たり：画面の作成", "paper.js か window.show が読み込まれていません"))
            return false
        }
        do {
            _ = try await web.evaluateJavaScript(
                "window.__mmd = \(Paper.mmdOptions(dark: false)); " + script + " true")
        } catch {
            out.bad.append(("iPhone の総当たり：スクリプトの読み込み", why(error)))
            return false
        }
        return true
    }

    /// 操作を1つ実行し、スクリプトが不合格の理由（`why`）を返した場合は、`out` に記録する。
    /// 戻り値は、スクリプトが返した辞書である。
    private static func runOne(_ web: WKWebView, _ name: String, _ js: String,
                               _ args: [String: Any], _ out: inout Outcome) async -> [String: Any] {
        out.ran += 1
        do {
            let got = try await web.callAsyncJavaScript(js, arguments: args, contentWorld: .page)
            let d = got as? [String: Any] ?? [:]
            if let bad = d["why"] as? [String], !bad.isEmpty {
                out.bad.append((name, bad.joined(separator: " / ")))
            }
            return d
        } catch {
            out.bad.append((name, "スクリプトでエラーが発生しました: " + why(error)))
            return [:]
        }
    }

    private static func why(_ error: Error) -> String {
        ((error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String)
            ?? error.localizedDescription
    }

    /// 画面の中で実行するスクリプト。デスクトップ版の `grid-page.js` と `grid.mjs` のコピーである。
    /// 操作の方法だけが異なる。決まりを追加する場合は、デスクトップ版の `expect` と両方を直す。
    static let script = #"""
    window.__mesh = (() => {
      const NORMAL = [
        '# 見出し', '',
        '書式のない長い段落です。まん中に置けるくらいには長い。', '',
        '- ひとつ', '- ふたつ', '  - 入れ子', '- みっつ', '',
        '1. 一番', '2. 二番', '',
        '- [ ] やること', '- [x] やった', '',
        '> 引用の一行目', '> 引用の二行目', '',
        '> [!NOTE]', '> 注記の本文', '',
        '| 朝 | 夕 |', '| --- | --- |', '| 掃除 | 片づけ |', '| 洗濯 | 買い出し |', '',
        '上の段落。', '',
        '```rust', 'fn main() {}', '```', '',
        '下の段落。', '',
        '　インデントた段落。', '',
        '最後の段落。',
      ].join('\n');
      const TARGETS = [
        ['見出し（頭）', '見出し', 'h'],
        ['段落', '書式のない長い段落です。まん中に置けるくらいには長い。', 'p'],
        ['一覧の一つめ', 'ひとつ', 'li1'],
        ['一覧の途中', 'ふたつ', 'li'],
        ['入れ子', '入れ子', 'nest'],
        ['一覧の最後', 'みっつ', 'liN'],
        ['番号', '二番', 'ol'],
        ['セル', 'やること', 'task'],
        ['済んだセル', 'やった', 'done'],
        ['引用の一行目', '引用の一行目', 'q1'],
        ['引用の二行目', '引用の二行目', 'q2'],
        ['注記', '注記の本文', 'alert'],
        ['表のセル', '掃除', 'cell'],
        ['表の最後のセル', '買い出し', 'cellN'],
        ['枠の上の段落', '上の段落。', 'before'],
        ['枠の下の段落', '下の段落。', 'after'],
        ['インデント', '　インデントた段落。', 'pad'],
        ['末尾の段落', '最後の段落。', 'last'],
      ];
      const WHERES = ['行頭', '行中', '行末'];
      const OPS = ['あ', '絵文字', '太字→あ', 'Backspace', 'Delete', 'Return', '段落',
                   'Tab', '⇧Tab', '見出し', '箇条書き', 'チェック', '番号', '引用'];
      const PARA = ['p', 'before', 'after', 'pad', 'last'];
      const LIST = ['li1', 'li', 'nest', 'liN', 'ol', 'task', 'done'];
      const CELL = ['cell', 'cellN'];
      const ALL = ['ひとつ', 'ふたつ', '入れ子', 'みっつ', '一番', '二番', 'やること', 'やった'];

      const pause = (ms) => new Promise((g) => setTimeout(g, ms));
      const same = (a, b) => String(a).replace(/\n+$/, '') === String(b).replace(/\n+$/, '');
      const show = (s) => JSON.stringify(String(s)).replace(/\\n/g, '⏎');
      const mdLine = (md, t) => String(md).split('\n').find((l) => l.includes(t)) ?? null;
      const indentOf = (l) => (l === null ? -1 : l.length - l.trimStart().length);
      const shape = (md) => String(md).split('\n').filter((l) => l.trim().startsWith('|'))
        .map((l) => l.split('|').length - 2).join('/');
      function diff(a, b) {
        const x = String(a).replace(/\n+$/, '').split('\n');
        const y = String(b).replace(/\n+$/, '').split('\n');
        let i = 0;
        while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
        let j = 0;
        while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j += 1;
        return (i + 1) + ' 行目: ' + show(x.slice(i, x.length - j).join('\n')) + ' → ' + show(y.slice(i, y.length - j).join('\n'));
      }

      let errors = [];
      const before = window.onerror;
      window.onerror = (m, s, l) => { errors.push(String(m)); if (before) before(m, s, l); };

      function plan() {
        const out = [];
        for (const [target, text, kind] of TARGETS) {
          for (const op of OPS) {
            for (const where of WHERES) out.push({ md: NORMAL, target, text, kind, where, op });
          }
        }
        return out;
      }

      function seek(text) {
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walk.nextNode())) {
          const at = node.data.indexOf(text);
          if (at >= 0) return { node, at };
        }
        return null;
      }
      const lineOf = (n) => (n.nodeType === 3 ? n.parentElement : n).closest('li, p, h1, h2, h3, h4, h5, h6, td, th');
      let line = null;
      let pos = 0;
      function spot(text, where) {
        const hit = seek(text);
        if (!hit) return '画面に「' + text + '」がありません';
        const n = text.length;
        const off = hit.at + (where === '行頭' ? 0 : where === '行中' ? Math.floor(n / 2) : n);
        const r = document.createRange();
        r.setStart(hit.node, off);
        r.collapse(true);
        box.focus();
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        document.dispatchEvent(new Event('selectionchange'));
        line = lineOf(hit.node);
        pos = line ? caretIn(line) : off;
        return null;
      }
      function caretInBox() {
        const sel = getSelection();
        let n = sel && sel.rangeCount ? sel.anchorNode : null;
        if (n && n.nodeType === 3) n = n.parentElement;
        return !!n && box.contains(n);
      }
      function key(k) {
        const e = new KeyboardEvent('keydown', { key: k, code: k, bubbles: true, cancelable: true });
        box.dispatchEvent(e);
        return e.defaultPrevented;
      }
      async function doOp(op) {
        switch (op) {
          case 'あ': document.execCommand('insertText', false, 'あ'); return;
          case '絵文字': window.putFace('😀'); return;
          case '太字→あ': window.mark('bold'); await pause(30); document.execCommand('insertText', false, 'あ'); return;
          // 外付けのキーボードと同じ順に、keydown を送り、処理されない場合に標準の動作を実行する。
          // 削除する文字が無い場合は `beforeinput` が発生せず、文書の先頭の見出しを確認できないため。
          case 'Backspace': if (!key('Backspace')) document.execCommand('delete'); return;
          case 'Delete': if (!key('Delete')) document.execCommand('forwardDelete'); return;
          case 'Return': if (!key('Enter')) document.execCommand('insertParagraph'); return;
          case '段落': window.mark('para'); return;
          case 'Tab': window.mark('in'); return;
          case '⇧Tab': window.mark('out'); return;
          case '見出し': window.mark('head'); return;
          case '箇条書き': window.mark('ul'); return;
          case 'チェック': window.mark('check'); return;
          case '番号': window.mark('ol'); return;
          case '引用': window.mark('quote'); return;
          default: throw new Error('知らない操作: ' + op);
        }
      }

      /// 決まりのとおりかを判定する。true は合格、文字列は不合格の理由、undefined は決まりが無いことを表す。
      function expect(c) {
        const { op, kind, where, text, bt, lt, md, was, blocks, block } = c;
        const unchanged = same(md, was);
        const stay = (why) => (unchanged ? true : why + 'のに文字が変わりました: ' + diff(was, md));
        const line = (want) => {
          const got = mdLine(md, text.replace(/^　+/, ''));
          return got === want ? true : 'その行が ' + show(want) + ' になるはずが ' + show(got) + ' です';
        };
        const keepList = (r) => {
          if (r !== true) return r;
          for (const t of ALL) if (was.includes(t) && !md.includes(t)) return '「' + t + '」が消えました: ' + diff(was, md);
          return true;
        };
        const dent = (d) => {
          const a = indentOf(mdLine(was, text));
          const b = indentOf(mdLine(md, text));
          if (b === -1) return 'その行が文字から消えました';
          return b === a + d ? true : 'インデントが ' + a + ' → ' + b + '（' + (a + d) + ' のはず）';
        };
        const ins = (s) => {
          if (lt === null) return '入れたあと、狙った行が画面から消えました';
          const want = bt.slice(0, pos) + s + bt.slice(pos);
          if (lt === want) return true;
          const at = lt.indexOf(s);
          if (at < 0) return '「' + s + '」が入っていません: ' + show(bt) + ' → ' + show(lt);
          return '「' + s + '」が caret のところに入っていません（' + pos + ' 文字目のはずが ' + at + ' 文字目）: ' + show(lt);
        };
        const k = pos - bt.indexOf(text);
        switch (op) {
          case 'あ': return ins('あ');
          case '絵文字': return ins('😀');
          case '太字→あ': {
            const r = ins('あ');
            if (r !== true) return r;
            if (kind === 'h') return true;
            return md.includes('**あ**') ? true : '文字は入りましたが太字になっていません';
          }
          case 'Tab': {
            if (kind === 'h') return stay('見出しで Tab');
            if (CELL.includes(kind)) return stay('セルで Tab');
            if (['li1', 'nest', 'task'].includes(kind)) return stay('上に項目が無い');
            if (LIST.includes(kind)) return dent(2);
            return lt === '　' + bt ? true : 'インデントが付いていません: ' + show(bt) + ' → ' + show(lt);
          }
          case '⇧Tab': {
            if (kind === 'nest') return dent(-2);
            if (kind === 'pad') return lt === bt.slice(1) ? true : 'インデントが外れていません: ' + show(lt);
            return stay('外すインデントが無い');
          }
          case 'Backspace': {
            if (where !== '行頭') {
              if (pos === 0) return stay('消す文字が無い');
              const want = bt.slice(0, pos - 1) + bt.slice(pos);
              return lt === want ? true : '一文字消えるはずが: ' + show(bt) + ' → ' + show(lt);
            }
            switch (kind) {
              case 'h': return line(text);
              case 'nest': return dent(-2);
              case 'li1': case 'li': case 'liN': case 'ol': case 'task': case 'done': return keepList(line(text));
              case 'q1': return md.includes('引用の一行目\n\n> 引用の二行目') ? true : '一行目だけ引用から出るはずが: ' + diff(was, md);
              case 'q2': return md.includes('引用の一行目引用の二行目') ? true : '前の行と繋がるはずが: ' + diff(was, md);
              case 'alert': return line(text) === true && !md.includes('[!NOTE]') ? true : '注記から出るはずが: ' + diff(was, md);
              case 'after': return stay('枠のすぐ下の行頭で Backspace');
              // 表のすぐ下の行頭では、何も変えずに、caret を表の最後のセルへ移動する（依頼 746）。
              case 'before': return stay('表のすぐ下の行頭で Backspace');
              case 'cell': case 'cellN': return shape(md) === shape(was) ? undefined : '表の形が変わりました';
              case 'p': case 'last': case 'pad': {
                const prev = blocks.slice(0, block).filter((b) => b).pop();
                if (prev === undefined) return stay('前の行が無い');
                const tail = String(prev).split('\n').pop();
                return md.includes(tail + bt) ? true : '前の行と繋がるはずが: ' + diff(was, md);
              }
              default: return undefined;
            }
          }
          case 'Delete': {
            if (where === '行末') {
              if (['before', 'last'].includes(kind) || LIST.includes(kind) || CELL.includes(kind)) return stay('行末で Delete');
              if (kind === 'h') return md.includes('# 見出し書式のない') ? true : '次の段落と繋がるはずが: ' + diff(was, md);
              if (kind === 'q1') return md.includes('引用の一行目引用の二行目') ? true : '同じ引用の次の行とつながるはずが: ' + diff(was, md);
              if (['p', 'q2', 'alert', 'after', 'pad'].includes(kind)) {
                const next = blocks.slice(block + 1).find((b) => b !== null && b !== '');
                const plain = next !== undefined && !/^(#|-|\d+\.|>|\||`|!\[)/.test(next);
                if (!plain) return stay('次が記号付きの行');
                return md.includes(bt + next.split('\n')[0]) ? true : '次の段落と繋がるはずが: ' + diff(was, md);
              }
              return undefined;
            }
            const want = bt.slice(0, pos) + bt.slice(pos + 1);
            return lt === want ? true : '一文字消えるはずが: ' + show(bt) + ' → ' + show(lt);
          }
          case 'Return': {
            // iPhone の Return は改行である。表のセル・見出し・表・ブロックでは、デスクトップ版の Enter と同じ結果にする。
            if (kind === 'h') {
              if (where !== '行中') return stay('見出しの端で Return');
              return md.includes('# ' + text.slice(0, k) + '\n\n' + text.slice(k)) ? true : '前は見出し・後ろは段落のはずが: ' + diff(was, md);
            }
            if (kind === 'cell') return stay('セルで Return（下のセルへ）');
            if (kind === 'cellN') return md.includes('| 　 | 　 |') ? true : '最後の行のセルで Return を押しても、行が増えません';
            if (['task', 'done'].includes(kind)) {
              if (where !== '行中') return stay('セルの端で Return');
              return undefined;
            }
            // 入れ子を持つ項目（ふたつ）の行末では、標準の動作が入れ子を新しい項目へ移す。決まりが無いため判定しない（デスクトップ版と同じ）。
            if (kind === 'li' && where === '行末') return undefined;
            if (LIST.includes(kind)) { if (where !== '行中') return stay('項目の端で Return'); return undefined; }
            if (['q1', 'q2', 'alert'].includes(kind)) {
              if (where === '行中') return md.includes('> ' + text.slice(0, k) + '\n> ' + text.slice(k)) ? true : '改行になるはずが: ' + diff(was, md);
              return undefined;
            }
            if (PARA.includes(kind)) {
              if (where !== '行中') return stay('段落の端で Return');
              return md.includes(bt.slice(0, pos) + '\n' + bt.slice(pos)) ? true : '段落の中の改行になるはずが: ' + diff(was, md);
            }
            return undefined;
          }
          case '段落': {
            // インデントした段落は、デスクトップ版の Enter と同じ決まり（依頼 779・786・C-2）。
            // 先頭ではファイルは変わらず、途中と末尾では次の段落にも同じインデントを付けるため。
            if (kind === 'pad') {
              if (where === '行頭') return stay('インデントした段落の先頭で「新しい段落」');
              if (where === '行末') return md.includes(bt + '\n\n　\n') ? true : '次の段落にインデントが付くはずが: ' + diff(was, md);
              return md.includes(bt.slice(0, pos) + '\n\n　' + bt.slice(pos)) ? true : '後ろの段落にインデントが付くはずが: ' + diff(was, md);
            }
            if (PARA.includes(kind)) {
              if (where !== '行中') return stay('段落の端で「新しい段落」');
              return md.includes(bt.slice(0, pos) + '\n\n' + bt.slice(pos)) ? true : '段落が二つに割れるはずが: ' + diff(was, md);
            }
            return undefined;
          }
          case '見出し': {
            if (PARA.includes(kind)) return line('# ' + bt.replace(/^　+/, ''));
            if (kind === 'h') return line('## ' + text);
            if (LIST.includes(kind)) return keepList(line('# ' + text));
            if (CELL.includes(kind)) return stay('セルで見出し');
            return undefined;
          }
          case '箇条書き': {
            if (PARA.includes(kind)) return line('- ' + bt.replace(/^　+/, ''));
            if (kind === 'h') return line('- ' + text);
            if (['li1', 'li', 'liN', 'nest', 'task', 'done'].includes(kind)) return keepList(line(text));
            if (kind === 'ol') return keepList(line('- ' + text));
            if (CELL.includes(kind)) return stay('セルで箇条書き');
            return undefined;
          }
          case '番号': {
            if (PARA.includes(kind)) return line('1. ' + bt.replace(/^　+/, ''));
            if (kind === 'h') return line('1. ' + text);
            if (kind === 'ol') return keepList(line(text));
            if (['li1', 'li', 'liN'].includes(kind)) return keepList(line('1. ' + text));
            if (kind === 'nest') return keepList(line('  1. ' + text));
            if (kind === 'task') return keepList(line('1. [ ] ' + text));
            if (kind === 'done') return keepList(line('1. [x] ' + text));
            if (CELL.includes(kind)) return stay('セルで番号');
            return undefined;
          }
          case 'チェック': {
            if (PARA.includes(kind)) return line('- [ ] ' + bt.replace(/^　+/, ''));
            if (kind === 'h') return line('- [ ] ' + text);
            if (['li1', 'li', 'liN'].includes(kind)) return line('- [ ] ' + text);
            if (kind === 'nest') return line('  - [ ] ' + text);
            if (kind === 'ol') return line('2. [ ] ' + text);
            if (['task', 'done'].includes(kind)) return line('- ' + text);
            if (kind === 'q1') return md.includes('- [ ] 引用の一行目') ? true : '引用から出てセルになるはずが: ' + diff(was, md);
            if (kind === 'alert') return line('- [ ] ' + text) === true && !md.includes('[!NOTE]') ? true : '注記から出てセルになるはずが: ' + diff(was, md);
            if (CELL.includes(kind)) return stay('セルでチェック');
            return undefined;
          }
          case '引用': {
            if (PARA.includes(kind)) return line('> ' + bt);
            if (LIST.includes(kind)) return keepList(line('> ' + text));
            if (kind === 'q1' || kind === 'q2') return mdLine(md, '引用の一行目') === '引用の一行目' ? true : '引用の中で押したら外れるはずが: ' + diff(was, md);
            return undefined;
          }
          default: return undefined;
        }
      }

      async function run(html, md, text, kind, where, op) {
        errors = [];
        window.show(html, md, false);
        await pause(20);
        const was = paperToMd(box, head);
        const blocks = [...box.children].map((n) => (richBlock(n) ? (n.dataset.md ?? null) : blockToMd(n)));
        const missing = spot(text, where);
        if (missing) return { md: was, why: [missing] };
        const bt = line ? line.textContent : '';
        const block = (() => { let n = line; while (n && n.parentElement !== box) n = n.parentElement; return n ? [...box.children].indexOf(n) : -1; })();
        const why = [];
        try { await doOp(op); } catch (e) { why.push('押したら落ちました: ' + e.message); }
        await pause(40);
        if (errors.length) why.push(...errors.map((e) => '例外: ' + e));
        let now = null;
        try { now = paperToMd(box, head); } catch (e) { why.push('文字に戻すとき落ちます: ' + e.message); }
        if (now === null && !why.length) why.push('もう文字に戻せません（paperToMd が null）');
        if (!caretInBox()) why.push('焦点が画面から外れました');
        const lt = line && box.contains(line) ? line.textContent : null;
        if (now !== null) {
          const want = expect({ op, kind, where, text, bt, lt, md: now, was, blocks, block });
          if (typeof want === 'string') why.push(want);
        }
        return { md: now, why };
      }

      /// 項目を2つ選択して文字を入力する（依頼 770）。デスクトップ版の総当たりの「[選ぶ] 行をまたぐ」と同じ決まり。
      /// 項目が1つになり、入れ子が残り、入力した文字が残った項目に入ることを確認する。
      async function runSel(html, md, op) {
        errors = [];
        window.show(html, md, false);
        await pause(20);
        const a = seek('ひとつ');
        const b = seek('ふたつ');
        if (!a || !b) return { md: '', why: ['画面に「ひとつ」「ふたつ」がありません'] };
        const r = document.createRange();
        r.setStart(a.node, a.at);
        r.setEnd(b.node, b.at + 3);
        box.focus();
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(r);
        // 実際の画面と同じく、選択した時点で caret の位置を記録させる（`markCaret`）。絵文字の挿入に使うため。
        document.dispatchEvent(new Event('selectionchange'));
        await pause(20);
        const why = [];
        const t = op === '絵文字' ? '😀' : 'あ';
        try {
          if (op === '絵文字') window.putFace(t);
          else {
            const e = new InputEvent('beforeinput', { inputType: 'insertText', data: t, bubbles: true, cancelable: true });
            box.dispatchEvent(e);
            if (!e.defaultPrevented) document.execCommand('insertText', false, t);
          }
        } catch (e) { why.push('押したら落ちました: ' + e.message); }
        await pause(40);
        if (errors.length) why.push(...errors.map((e) => '例外: ' + e));
        let now = null;
        try { now = paperToMd(box, head); } catch (e) { why.push('文字に戻すとき落ちます: ' + e.message); }
        if (now !== null && !('\n' + now).includes('\n- ' + t + '\n  - 入れ子\n- みっつ')) {
          why.push('項目は1つになり、入れ子は残り、文字はその項目に入るはずが: ' + show(now));
        }
        return { md: now, why };
      }

      /// 段落の先頭に記号と空白を入力する（依頼 805）。`# ` と `- [ ] ` は、空白を入力した時点で書式になる。
      async function runShape(html, md, mark, want) {
        errors = [];
        window.show(html, md, false);
        await pause(20);
        const p = [...box.querySelectorAll('p')].find((x) => x.textContent === 'あ');
        if (!p) return { why: ['画面に「あ」の段落がありません'] };
        p.textContent = mark;
        box.focus();
        const r = document.createRange();
        r.setStart(p.firstChild, mark.length);
        r.collapse(true);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        const why = [];
        const e = new InputEvent('beforeinput', { inputType: 'insertText', data: ' ', bubbles: true, cancelable: true });
        box.dispatchEvent(e);
        if (!e.defaultPrevented) document.execCommand('insertText', false, ' ');
        document.execCommand('insertText', false, 'い');
        await pause(40);
        if (errors.length) why.push(...errors.map((x) => '例外: ' + x));
        const now = paperToMd(box, head);
        if (now === null || !now.includes('\n' + want + 'い\n')) why.push(want + 'い になるはずが: ' + show(now || ''));
        return { why };
      }

      /// 書式を含む行で、行の種類を変えるボタンを押下する。`keep` の文字列が、1回ずつ残ることを確認する。
      async function runDressed(html, md, op, keep) {
        const why = [];
        for (const at of [0, 5, 99]) {
          errors = [];
          window.show(html, md, false);
          await pause(20);
          const line = box.querySelector('li, p, h2');
          box.focus();
          landBackIn(line, Math.min(at, line.textContent.length));
          window.mark(op);
          await pause(40);
          if (errors.length) why.push(...errors.map((x) => '例外: ' + x));
          const now = String(paperToMd(box, head));
          const lost = keep.filter((k) => now.split(k).length !== 2);
          if (lost.length) why.push(at + ' 文字目: 失われた文字 ' + lost.join(' / ') + ' → ' + show(now));
          if (op === 'quote' && !now.trim().split('\n').every((l) => l.startsWith('>'))) why.push(at + ' 文字目: 引用になりません → ' + show(now));
        }
        return { why };
      }

      /// 引用の最初の文字列に文字を足し、画像の行が残ることを確認する。描画はアプリと同じ `window.show` で行う。
      async function runPicture(html, md, keep) {
        const why = [];
        errors = [];
        window.show(html, md, false);
        await pause(20);
        const walk = document.createTreeWalker(box, 4);
        let t;
        while ((t = walk.nextNode()) && !t.data.includes('前の文'));
        box.focus();
        getSelection().collapse(t, 3);
        document.execCommand('insertText', false, 'を直した');
        await pause(40);
        if (errors.length) why.push(...errors.map((x) => '例外: ' + x));
        const now = String(paperToMd(box, head));
        const lost = [...keep, 'を直した'].filter((k) => now.split(k).length !== 2);
        if (lost.length) why.push('失われたもの: ' + lost.join(' / ') + ' → ' + show(now));
        return { why };
      }

      return { plan, run, runSel, runShape, runDressed, runPicture };
    })();
    """#
}
#endif
