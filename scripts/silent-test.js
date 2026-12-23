#!/usr/bin/env node
/* 失敗を何も残さずに無視する箇所が、記録ファイル（scripts/silent-ledger.json）より増えていないかを確認する。
 * 実行方法は `node scripts/silent-test.js` である。引数の説明: docs/source-notes.ja.md */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const LEDGER = path.join(__dirname, 'silent-ledger.json');

/// 確認するフォルダ。`/vendor/` と `node_modules/` は外部のコードのため、確認しない。
const DIRS = ['gui/', 'ios/Cian/', 'crates/', 'scripts/', 'mac/', 'packaging/'];
const LANG = { '.js': 'js', '.mjs': 'js', '.rs': 'rs', '.swift': 'swift', '.py': 'py', '.sh': 'sh' };

/// 無視する理由の書き方。同じ行か直前の行に「記録しない: 理由」がある箇所は、検出しない。
const ALLOW = /記録しない[:：]\s*\S/;

/// 日本語の文字（ひらがな・カタカナ・漢字・全角の文字）。
const JP = /[぀-ヿ㐀-鿿豈-﫿＀-￯]/;
const ID = /[\p{L}\p{N}\p{M}_$]/u;

/// 確認するファイルの数の下限。今は約180個ある。言語を絞って数えるときは、絞る前の数と比べる。
const MIN_FILES = 100;

/// 調べるファイルを読み取れない場合に、理由を表示して失敗にする。0件のときに「増えていない」と判定しないためである。
function enoughFiles(n) {
    if (n >= MIN_FILES) return;
    console.error(`NG: 調べるファイルが ${n} 個しか見つかりません（下限 ${MIN_FILES} 個）。読み取りの処理を確認してください`);
    process.exit(1);
}

/// 確認するファイルを返す。追跡していないファイルも含める。
/// 新しく作ったファイルをコミットする前に確認できるようにするためである。
function listFiles(langs) {
    const out = execFileSync('git', ['-C', ROOT, '-c', 'core.quotepath=false', 'ls-files', '-z',
        '--cached', '--others', '--exclude-standard', '--', ...DIRS], { encoding: 'utf8' });
    const all = [...new Set(out.split('\0').filter(Boolean))]
        .filter((f) => !f.includes('/vendor/') && !f.includes('node_modules/'))
        .filter((f) => LANG[path.extname(f)] && fs.existsSync(path.join(ROOT, f)));
    enoughFiles(all.length);
    return all.filter((f) => langs.includes(LANG[path.extname(f)])).sort();
}

/// ソースを先頭から読み、kind に各文字の種類（コード・文字列・コメント）を書き込む。`scan` が使う。
class Scanner {
    constructor(text, lang) {
        this.text = text;
        this.lang = lang;
        this.n = text.length;
        this.kind = new Uint8Array(this.n);
        this.prev = -1;
    }
    isId(c) { return c !== undefined && ID.test(c); }
    mark(from, to, k) { for (let j = from; j < to && j < this.n; j++) this.kind[j] = k; }

    lineComment(i) {
        while (i < this.n && this.text[i] !== '\n') this.kind[i++] = 2;
        return i;
    }
    // Rust と Swift のブロックコメントは入れ子にできるため、深さを数える。
    blockComment(i) {
        let depth = 0;
        while (i < this.n) {
            if (this.text[i] === '/' && this.text[i + 1] === '*') {
                this.mark(i, i + 2, 2); i += 2;
                depth = this.lang === 'js' ? 1 : depth + 1;
                continue;
            }
            if (this.text[i] === '*' && this.text[i + 1] === '/') {
                this.mark(i, i + 2, 2); i += 2;
                if (--depth === 0) return i;
                continue;
            }
            this.kind[i++] = 2;
        }
        return i;
    }
    quoted(i, q) {
        this.kind[i++] = 1;
        while (i < this.n) {
            const c = this.text[i];
            if (c === '\\') { this.mark(i, i + 2, 1); i += 2; continue; }
            this.kind[i++] = 1;
            if (c === q || (c === '\n' && this.lang === 'js')) return i;
        }
        return i;
    }
    template(i) {
        this.kind[i++] = 1;
        while (i < this.n) {
            const c = this.text[i];
            if (c === '\\') { this.mark(i, i + 2, 1); i += 2; continue; }
            if (c === '`') { this.kind[i++] = 1; return i; }
            if (c === '$' && this.text[i + 1] === '{') {
                this.mark(i, i + 2, 1);
                i = this.code(i + 2, '}');
                if (i < this.n) this.kind[i++] = 1;
                continue;
            }
            this.kind[i++] = 1;
        }
        return i;
    }
    regex(i) {
        this.kind[i++] = 1;
        let cls = false;
        while (i < this.n && this.text[i] !== '\n') {
            const c = this.text[i];
            if (c === '\\') { this.mark(i, i + 2, 1); i += 2; continue; }
            this.kind[i++] = 1;
            if (c === '[') cls = true;
            else if (c === ']') cls = false;
            else if (c === '/' && !cls) {
                while (i < this.n && /[a-z]/i.test(this.text[i])) this.kind[i++] = 1;
                return i;
            }
        }
        return i;
    }
    // JavaScript の `/` が正規表現の始まりかどうかを、直前のコードの文字で判断する。
    regexAllowed() {
        if (this.prev < 0) return true;
        const c = this.text[this.prev];
        if ('(,=:[!&|?{};+-*%<>~^'.includes(c)) return true;
        if (!this.isId(c)) return false;
        let s = this.prev;
        while (s > 0 && this.isId(this.text[s - 1])) s--;
        return /^(return|typeof|case|in|of|new|delete|void|throw|else|yield|await|do)$/.test(this.text.slice(s, this.prev + 1));
    }
    rawRust(i, q, hashes) {
        const close = '"' + '#'.repeat(hashes);
        const end = this.text.indexOf(close, q + 1);
        const stop = end < 0 ? this.n : end + close.length;
        this.mark(i, stop, 1);
        return stop;
    }
    // Rust の `'` は文字（'a'・'\n'）か生存期間（'a）のどちらかである。閉じる `'` があれば文字とみなす。
    rustChar(i) {
        if (this.text[i + 1] === '\\') {
            let j = i + 3;
            while (j < this.n && j < i + 14 && this.text[j] !== "'") j++;
            if (this.text[j] !== "'") return 0;
            this.mark(i, j + 1, 1);
            return j + 1;
        }
        const cp = this.text.codePointAt(i + 1);
        if (cp === undefined || this.text[i + 1] === "'") return 0;
        const len = cp > 0xffff ? 2 : 1;
        if (this.text[i + 1 + len] !== "'") return 0;
        this.mark(i, i + 2 + len, 1);
        return i + 2 + len;
    }
    swiftString(i) {
        let hashes = 0;
        while (this.text[i + hashes] === '#') hashes++;
        const multi = this.text.startsWith('"""', i + hashes);
        const open = hashes + (multi ? 3 : 1);
        const close = (multi ? '"""' : '"') + '#'.repeat(hashes);
        const esc = '\\' + '#'.repeat(hashes);
        this.mark(i, i + open, 1);
        i += open;
        while (i < this.n) {
            if (this.text.startsWith(close, i)) { this.mark(i, i + close.length, 1); return i + close.length; }
            if (this.text.startsWith(esc, i)) {
                const after = i + esc.length;
                this.mark(i, after + 1, 1);
                if (this.text[after] === '(') {
                    i = this.code(after + 1, ')');
                    if (i < this.n) this.kind[i++] = 1;
                } else {
                    i = after + 1;
                }
                continue;
            }
            if (!multi && this.text[i] === '\n') return i;
            this.kind[i++] = 1;
        }
        return i;
    }
    code(i, closeCh) {
        const openCh = closeCh === '}' ? '{' : closeCh === ')' ? '(' : null;
        let depth = 0;
        while (i < this.n) {
            const c = this.text[i];
            const d = this.text[i + 1];
            if (closeCh && c === closeCh && depth === 0) return i;
            if (c === openCh) depth++;
            else if (closeCh && c === closeCh) depth--;
            if (c === '/' && d === '/') { i = this.lineComment(i); continue; }
            if (c === '/' && d === '*') { i = this.blockComment(i); continue; }
            if (this.lang === 'js') {
                if (c === '"' || c === "'") { i = this.quoted(i, c); this.prev = i - 1; continue; }
                if (c === '`') { i = this.template(i); this.prev = i - 1; continue; }
                if (c === '/' && this.regexAllowed()) { i = this.regex(i); this.prev = i - 1; continue; }
            } else if (this.lang === 'rs') {
                if (c === '"') { i = this.quoted(i, '"'); continue; }
                if ((c === 'r' || (c === 'b' && d === 'r')) && !this.isId(this.text[i - 1])) {
                    const s = c === 'b' ? i + 2 : i + 1;
                    let h = 0;
                    while (this.text[s + h] === '#') h++;
                    if (this.text[s + h] === '"') { i = this.rawRust(i, s + h, h); continue; }
                }
                if (c === "'") {
                    const e = this.rustChar(i);
                    if (e) { i = e; continue; }
                }
            } else if (this.lang === 'swift') {
                if (c === '"' || (c === '#' && /^#+"/.test(this.text.slice(i, i + 8)))) { i = this.swiftString(i); continue; }
            }
            if (!/\s/.test(c)) this.prev = i;
            i++;
        }
        return i;
    }
}

/// ソースの各文字を、コード（0）・文字列（1）・コメント（2）に分ける。lang は js・rs・swift。
/// 文字列の中の式（JavaScript の `${…}`・Swift の `\(…)`）はコードとして扱う。
function scan(text, lang) {
    const sc = new Scanner(text, lang);
    sc.code(0, null);
    return sc.kind;
}

/// コメントを空白に、文字列を `"` に置き換えた文字列を返す。改行は残すため、行の番号は元と同じである。
function mask(text, kind) {
    const out = new Array(text.length);
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        out[i] = c === '\n' || kind[i] === 0 ? c : kind[i] === 1 ? '"' : ' ';
    }
    return out.join('');
}

/// Rust の試験関数の名前と位置を [{ name, at }] で返す。masked は `mask` の結果である。
/// `#[test]` と `fn` の間にある別の属性（`#[ignore]` など）は読み飛ばす。
function rustTests(masked) {
    const re = /#\[test\](?:\s*#\[[^\]]*\])*\s*(?:pub\s+)?(?:async\s+)?fn\s+([\p{L}\p{N}_]+)/gu;
    return [...masked.matchAll(re)].map((m) => ({ name: m[1], at: m.index + m[0].length - m[1].length }));
}

/// 文字の位置から行の番号（1 から始まる）を求める関数を返す。
function lineIndex(text) {
    const starts = [0];
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
    return (at) => {
        let lo = 0, hi = starts.length - 1;
        while (lo < hi) {
            const mid = (lo + hi + 1) >> 1;
            if (starts[mid] <= at) lo = mid; else hi = mid - 1;
        }
        return lo + 1;
    };
}

/// 対応する `{` と `}` の位置の組を返す。関数の範囲と、空の `catch` の中身を求めるために使う。
function bracePairs(masked) {
    const stack = [];
    const pairs = [];
    const close = new Map();
    for (let i = 0; i < masked.length; i++) {
        if (masked[i] === '{') stack.push(i);
        else if (masked[i] === '}' && stack.length) {
            const o = stack.pop();
            pairs.push([o, i]);
            close.set(o, i);
        }
    }
    return { pairs, close };
}

const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'else', 'do', 'try', 'with']);

/// `{` の直前にある見出し（`function f(a)`・`fn f() -> T` など）を返す。括弧の外の `;`・`{`・`}` で区切る。
function header(masked, b, lang) {
    let depth = 0;
    let j = b - 1;
    for (; j >= 0 && j > b - 600; j--) {
        const c = masked[j];
        if (c === ')' || c === ']') depth++;
        else if (c === '(' || c === '[') { if (depth === 0) break; depth--; }
        else if (depth === 0 && (c === ';' || c === '{' || c === '}' || (c === ',' && lang === 'js'))) break;
        else if (depth === 0 && c === '\n' && lang === 'swift'
            && !/^\s*(->|where|throws|rethrows|async)\b/.test(masked.slice(j + 1, b))) break;
    }
    return masked.slice(j + 1, b).replace(/\s+/g, ' ').trim();
}

function nameOf(h, lang) {
    let m;
    if (lang === 'rs') return (m = h.match(/\bfn\s+([\p{L}\p{N}_]+)/u)) ? m[1] : null;
    if (lang === 'swift') {
        if ((m = h.match(/\bfunc\s+([\p{L}\p{N}_]+)/u))) return m[1];
        if ((m = h.match(/\b(init|deinit)\b/))) return m[1];
        return (m = h.match(/^(?:[@\p{L}\p{N}_]+\s+)*(?:var|let)\s+([\p{L}\p{N}_]+)\s*:/u)) ? m[1] : null;
    }
    if ((m = h.match(/\bfunction\b\s*\*?\s*([\p{L}\p{N}_$]+)\s*\(/u))) return m[1];
    if ((m = h.match(/([\p{L}\p{N}_$]+)\s*[:=]\s*(?:async\s+)?(?:function\b|\(.*\)\s*=>|[\p{L}\p{N}_$]+\s*=>)/u))) return m[1];
    m = h.match(/^(?:async\s+|static\s+|get\s+|set\s+)*([\p{L}\p{N}_$]+)\s*\(.*\)$/u);
    return m && !NOT_NAMES.has(m[1]) ? m[1] : null;
}

/// 位置 at を囲む、いちばん内側の名前のある関数の名前を返す。無ければ空の文字列を返す。
/// JavaScript の無名の関数は、`ipcMain.handle('名前', …)` のように最初の引数の文字列で呼び分ける。
function enclosing(text, masked, pairs, at, lang) {
    const around = pairs.filter(([o, c]) => o < at && at < c).sort((a, b) => b[0] - a[0]);
    for (const [o] of around) {
        const name = nameOf(header(masked, o, lang), lang);
        if (name) return name;
        if (lang !== 'js') continue;
        const call = text.slice(Math.max(0, o - 300), o).match(/([\p{L}\p{N}_$]+)\(\s*(['"`])([^'"`\n]{1,60})\2\s*,[^;{}]*$/u);
        if (call) return `${call[1]}('${call[3]}')`;
    }
    return '';
}

/// 何も残さない文だけでできているか（空・return と定数・continue・break）。
const QUIET = /^(return(\s+(null|nil|undefined|true|false|-?\d+(\.\d+)?|"+|\[\s*\]|\{\s*\}|\(\s*\{\s*\}\s*\)))?|continue|break)$/;
const quietBody = (body) => body.split(/[;\n]/).every((s) => s.trim() === '' || QUIET.test(s.trim()));

/// JavaScript と Swift の、失敗を無視する箇所の位置を返す。各要素は [位置, 理由を書いてよい範囲の終わり]。
function catches(masked, close, lang) {
    const hits = [];
    const kw = lang === 'js'
        ? /(?<![.\p{L}\p{N}_$])catch\s*(?:\(\s*[^)]*\))?\s*\{/gu
        : /(?<![.\p{L}\p{N}_])catch(?:\s+(?:let|var)\s+[\p{L}\p{N}_]+|\s+_)?\s*\{/gu;
    for (const m of masked.matchAll(kw)) {
        const o = m.index + m[0].length - 1;
        const c = close.get(o);
        if (c !== undefined && quietBody(masked.slice(o + 1, c))) hits.push([m.index, c]);
    }
    if (lang === 'js') {
        const call = /\.catch\(\s*(?:async\s+)?(?:\(\s*[\p{L}\p{N}_$]*\s*\)|[\p{L}\p{N}_$]+)\s*=>\s*/gu;
        for (const m of masked.matchAll(call)) {
            const k = m.index + m[0].length;
            if (masked[k] === '{') {
                const c = close.get(k);
                if (c !== undefined && quietBody(masked.slice(k + 1, c)) && /^\s*\)/.test(masked.slice(c + 1))) {
                    hits.push([m.index, c]);
                }
            } else if (/^(null|undefined|true|false|-?\d+|"+|\[\s*\]|\(\s*\{\s*\}\s*\)|void 0)\s*\)/.test(masked.slice(k, k + 40))) {
                hits.push([m.index, k]);
            }
        }
    }
    if (lang === 'swift') {
        for (const m of masked.matchAll(/\btry\?/g)) {
            let q = m.index - 1;
            while (q >= 0 && /\s/.test(masked[q])) q--;
            const before = masked.slice(Math.max(0, q - 20), q + 1);
            let statement = q < 0 || '{;}'.includes(masked[q]) || /(^|[^\p{L}\p{N}_])in$/u.test(before);
            if (statement && masked[q] === '{' && valueClosure(masked, close, q)) statement = false;
            if (statement || /(^|[^\p{L}\p{N}_])_\s*=$/u.test(before)) hits.push([m.index, m.index]);
        }
    }
    return hits;
}

/// 1行で書いたクロージャ（`{ try? f() } ?? x` など）の値を、クロージャの外で使っているかを返す。
/// `Task { try? … }` は値を使わず、`.map { try? … } ?? x` は使うため、閉じる `}` の後ろの文字で区別する。
function valueClosure(masked, close, o) {
    const c = close.get(o);
    if (c === undefined || /[\n;]/.test(masked.slice(o + 1, c))) return false;
    return /^[ \t]*[^\s};]/.test(masked.slice(c + 1, c + 40));
}

/// Rust の、`Result` などを無視する箇所の位置を返す（`let _ = …;` と、文の終わりの `.ok();`）。
function rustDrops(masked) {
    const hits = [];
    for (const m of masked.matchAll(/\blet\s+_\s*(?::[^=;]*)?=(?!=)/g)) hits.push([m.index, m.index]);
    for (const m of masked.matchAll(/\.ok\(\)\s*;/g)) {
        let depth = 0;
        let j = m.index - 1;
        for (; j >= 0; j--) {
            const c = masked[j];
            if (c === ')' || c === ']' || c === '}') depth++;
            else if (c === '(' || c === '[' || c === '{') { if (depth === 0) break; depth--; }
            else if (c === ';' && depth === 0) break;
        }
        const st = masked.slice(j + 1, m.index).trim();
        if (/^let\s+_\s*[:=]/.test(st) || /^(let|return|break)\b/.test(st) || topAssign(st)) continue;
        hits.push([m.index, m.index]);
    }
    return hits;
}

/// 文の一番外側に代入（`=`・`+=` など）があるかどうか。値を使っている `.ok();` を除くためである。
function topAssign(st) {
    let depth = 0;
    for (let i = 0; i < st.length; i++) {
        const c = st[i];
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth--;
        else if (c === '=' && depth === 0 && !'=!<>'.includes(st[i - 1]) && !'=>'.includes(st[i + 1])) return true;
    }
    return false;
}

/// Python の広く捕まえる例外（`except:`・`except Exception`）で、何も残さない箇所を ast で求める。
const PY = `
import ast, json, sys
def broad(h):
    t = h.type
    names = list(t.elts) if isinstance(t, ast.Tuple) else [t]
    return t is None or any(isinstance(x, ast.Name) and x.id in ('Exception', 'BaseException') for x in names)
def empty(v):
    return (isinstance(v, (ast.List, ast.Tuple, ast.Set)) and not v.elts) or (isinstance(v, ast.Dict) and not v.keys)
def quiet(h):
    for st in h.body:
        if isinstance(st, (ast.Pass, ast.Continue, ast.Break)):
            continue
        if isinstance(st, ast.Return) and (st.value is None or isinstance(st.value, ast.Constant) or empty(st.value)):
            continue
        if isinstance(st, ast.Assign) and (isinstance(st.value, ast.Constant) or empty(st.value)):
            continue
        if isinstance(st, ast.Expr) and isinstance(st.value, ast.Constant):
            continue
        return False
    return True
out = []
def walk(node, func, f):
    for ch in ast.iter_child_nodes(node):
        if isinstance(ch, ast.ExceptHandler) and broad(ch) and quiet(ch):
            out.append({'file': f, 'line': ch.lineno, 'body': ch.body[-1].end_lineno, 'func': func})
        walk(ch, ch.name if isinstance(ch, (ast.FunctionDef, ast.AsyncFunctionDef)) else func, f)
for f in sys.argv[1:]:
    try:
        walk(ast.parse(open(f, encoding='utf-8').read()), '', f)
    except (OSError, SyntaxError, UnicodeDecodeError, ValueError) as e:
        out.append({'file': f, 'error': str(e)})
print(json.dumps(out))
`;

/// Python のコードを ast で調べる。1回の起動ですべてのファイルを調べ、実行時間を短くする。
function python(script, files) {
    if (!files.length) return [];
    const out = execFileSync('python3', ['-I', '-c', script, ...files], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
    const rows = JSON.parse(out);
    const broken = rows.filter((r) => r.error);
    if (broken.length) {
        for (const r of broken) console.error(`  ${r.file}: Python のコードとして読めません（${r.error}）`);
        process.exit(1);
    }
    return rows;
}

const tidy = (line) => line.trim().replace(/\s+/g, ' ').slice(0, 200);

/// 失敗を無視する箇所を、記録ファイルのキー（ファイル・関数名・行の中身・同じ中身の何番目か）の一覧で返す。
/// 行の番号は、無関係な行を足しただけで変わるため、キーに使わない。
function collect() {
    const found = [];
    const files = listFiles(['js', 'rs', 'swift', 'py']);
    const add = (file, func, lines, line, last) => {
        const near = lines.slice(Math.max(0, line - 2), Math.max(line, last));
        if (near.some((l) => ALLOW.test(l))) return;
        found.push({ file, func, text: tidy(lines[line - 1]), line });
    };
    for (const file of files) {
        const lang = LANG[path.extname(file)];
        if (lang === 'py') continue;
        const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
        const masked = mask(text, scan(text, lang));
        const { pairs, close } = bracePairs(masked);
        const lineOf = lineIndex(text);
        const lines = text.split('\n');
        const hits = lang === 'rs' ? rustDrops(masked) : catches(masked, close, lang);
        hits.sort((a, b) => a[0] - b[0]);
        for (const [at, end] of hits) add(file, enclosing(text, masked, pairs, at, lang), lines, lineOf(at), lineOf(end));
    }
    const pyFiles = files.filter((f) => LANG[path.extname(f)] === 'py');
    const texts = new Map(pyFiles.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n')]));
    for (const r of python(PY, pyFiles)) add(r.file, r.func, texts.get(r.file), r.line, r.body);
    return numbered(found);
}

/// 同じファイル・関数・中身の箇所に、出てきた順の番号を付ける。
function numbered(found) {
    const count = new Map();
    return found.map((h) => {
        const base = `${h.file}\t${h.func}\t${h.text}`;
        const nth = (count.get(base) || 0) + 1;
        count.set(base, nth);
        return { ...h, nth, key: `${base}\t${nth}` };
    });
}

/// 記録ファイルの読み書きと比較を行う。3つの検査で共用する（opts の説明: docs/source-notes.ja.md）。
/// 記録ファイルに箇所を増やすには `--allow-new 理由` が必要で、理由は記録ファイルに残る。
function ledgerMain(opts) {
    const argv = process.argv.slice(2);
    const update = argv.includes('--update');
    const at = argv.indexOf('--allow-new');
    const reason = at >= 0 ? (argv[at + 1] || '') : null;
    const rel = path.relative(ROOT, opts.file);
    if (reason !== null && (!reason.trim() || reason.startsWith('--'))) {
        console.error('NG: --allow-new の後に、増やす理由を入力してください');
        process.exit(1);
    }
    let old = null;
    try {
        old = JSON.parse(fs.readFileSync(opts.file, 'utf8'));
    } catch (e) {
        if (e.code !== 'ENOENT') {
            console.error(`NG: ${rel} が読めません（${e.message}）`);
            process.exit(1);
        }
    }
    const left = new Map();
    for (const k of old ? opts.keys(old) : []) left.set(k, (left.get(k) || 0) + 1);
    const added = [];
    for (const h of opts.now) {
        const c = left.get(h.key) || 0;
        if (c) left.set(h.key, c - 1); else added.push(h);
    }
    const removed = [...left.values()].reduce((a, b) => a + b, 0);
    const showAdded = () => {
        for (const h of added.slice(0, 30)) console.error(`  + ${h.show}`);
        if (added.length > 30) console.error(`  … ほか ${added.length - 30} 件`);
    };

    if (update) {
        if (added.length && reason === null) {
            console.error(`NG: ${opts.what}が ${added.length} 件増えています。記録ファイルは減る方向にだけ更新します。`);
            showAdded();
            console.error('  増やす場合は、--update --allow-new 理由 で理由を書いて実行してください');
            process.exit(1);
        }
        const history = (old && old['受け入れの記録']) || [];
        if (added.length) {
            history.push({ '日付': new Date().toISOString().slice(0, 10), '件数': added.length, '理由': reason });
        }
        const body = opts.write(opts.now);
        body['受け入れの記録'] = history;
        fs.writeFileSync(opts.file, JSON.stringify(body, null, 1) + '\n');
        console.log(`${rel} を更新しました（${opts.what} ${opts.now.length} 件・増えた ${added.length} 件・減った ${removed} 件）`);
        return;
    }
    if (!old) {
        console.error(`NG: ${rel} がありません。初めて作る場合は --update --allow-new 理由 で作成してください`);
        process.exit(1);
    }
    if (added.length) {
        console.error(`NG: ${opts.what}が ${added.length} 件増えました（記録ファイル: ${rel}）`);
        showAdded();
        console.error(opts.hint);
        process.exit(1);
    }
    const shrink = removed ? `。${removed} 件減りました。--update で記録ファイルを更新できます` : '';
    console.log(`OK: ${opts.what} ${opts.now.length} 件（調べたファイル ${opts.files} 個・増えていません${shrink}）`);
}

function main() {
    const now = collect().map((h) => ({ ...h, show: `${h.file}:${h.line}  ${h.func ? h.func + ': ' : ''}${h.text}` }));
    ledgerMain({
        file: LEDGER,
        what: '失敗を何も残さずに捨てる箇所',
        now,
        files: listFiles(['js', 'rs', 'swift', 'py']).length,
        keys: (obj) => (obj['箇所'] || []).map((e) => `${e['ファイル']}\t${e['関数']}\t${e['行の中身']}\t${e['番号']}`),
        write: (list) => ({
            'メモ': '失敗を何も残さずに捨てる箇所の記録ファイル。増えた場合だけ node scripts/silent-test.js が失敗する。'
                + '直して減らした後は --update で更新する',
            '件数': Object.fromEntries(Object.entries(list.reduce((a, h) => {
                const l = LANG[path.extname(h.file)];
                a[l] = (a[l] || 0) + 1;
                return a;
            }, {})).sort()),
            '箇所': list.map((h) => ({ 'ファイル': h.file, '関数': h.func, '行の中身': h.text, '番号': h.nth })),
        }),
        hint: '  失敗は画面かログに残してください。残さない場合は、同じ行か直前の行に「記録しない: 理由」と書いてください',
    });
}

module.exports = { ROOT, JP, LANG, listFiles, enoughFiles, scan, mask, rustTests, lineIndex, python, ledgerMain };

if (require.main === module) main();
