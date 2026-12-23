'use strict';
// 行数・関数の長さ・重複の検査（size-test.js・long-test.js・dup-test.js）が共通に使う、ソースの読み取りの処理。
// 文字列とコメントの見分けは silent-test.js の scan を使う。見分け方を2か所に書くと片方が古くなるためである。
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ROOT, enoughFiles, scan, mask, lineIndex, python } = require('./silent-test.js');

const LANGS = { '.js': 'js', '.mjs': 'js', '.rs': 'rs', '.swift': 'swift', '.py': 'py', '.sh': 'sh' };
const DIRS = ['gui/', 'ios/Cian/', 'crates/', 'scripts/', 'mac/', 'packaging/'];

/// 数える対象のソースを返す。同梱した外部のコード（vendor・node_modules）は除く。
function listCode() {
    const out = execFileSync('git', ['-C', ROOT, '-c', 'core.quotepath=false', 'ls-files', '-z',
        '--cached', '--others', '--exclude-standard', '--', ...DIRS], { encoding: 'utf8' });
    const files = [...new Set(out.split('\0').filter(Boolean))]
        .filter((f) => !f.includes('vendor/') && !f.includes('node_modules/'))
        .filter((f) => LANGS[path.extname(f)] && fs.existsSync(path.join(ROOT, f)))
        .sort();
    enoughFiles(files.length);
    return files;
}

/// ファイルの本体の文字を返す。Rust は `#[cfg(test)]` を付けた項目（試験のモジュール）を除く（依頼 821）。
function bodyText(file) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    if (LANGS[path.extname(file)] !== 'rs') return text;
    const masked = mask(text, scan(text, 'rs'));
    let out = '';
    let from = 0;
    for (let at = masked.indexOf('#[cfg(test)]'); at >= 0; at = masked.indexOf('#[cfg(test)]', from)) {
        const semi = masked.indexOf(';', at);
        const open = masked.indexOf('{', at);
        let end = semi >= 0 && (open < 0 || semi < open) ? semi + 1 : -1;
        for (let depth = 0, i = open; end < 0 && i >= 0 && i < masked.length; i++) {
            if (masked[i] === '{') depth++;
            else if (masked[i] === '}' && --depth === 0) end = i + 1;
        }
        if (end < 0) end = masked.length;
        out += text.slice(from, at);
        from = end;
    }
    return out + text.slice(from);
}

/// 本体の行数を返す。末尾の改行の後の空の行は数えない。
function bodyLines(file) {
    const text = bodyText(file).replace(/\n+$/, '');
    return text ? text.split('\n').length : 0;
}

/// コメントを空白にした文字を返す。文字列の中身は残す。同じ処理かどうかを文字列まで含めて比べるためである。
function withoutComments(file, text) {
    const lang = LANGS[path.extname(file)];
    if (lang === 'py' || lang === 'sh') {
        return text.split('\n').map((l) => (/^\s*#/.test(l) ? '' : l)).join('\n');
    }
    const kind = scan(text, lang);
    let out = '';
    for (let i = 0; i < text.length; i++) out += kind[i] === 2 && text[i] !== '\n' ? ' ' : text[i];
    return out;
}

const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'else', 'do', 'try',
    'with', 'match', 'loop', 'guard', 'defer', 'repeat']);

/// 関数の名前を、`{` の直前の見出しから求める。名前の無い JavaScript の関数は、渡した先の関数の名前で呼ぶ。
/// 見出しは括弧の対応を数えて遡る。引数の分割代入（`function f({ a, b })`）の `{` で見出しを切らないためである。
function nameBefore(masked, b, lang) {
    let depth = 0;
    let j = b - 1;
    for (; j >= 0 && j > b - 600; j--) {
        const c = masked[j];
        if (c === ')' || c === ']') depth++;
        else if (c === '(' || c === '[') { if (depth === 0) break; depth--; }
        else if (depth === 0 && (c === ';' || c === '{' || c === '}')) break;
    }
    const tail = masked.slice(j + 1, b);
    let m;
    if (lang === 'rs') return (m = tail.match(/\bfn\s+([\p{L}\p{N}_]+)[^]*$/u)) ? m[1] : null;
    if (lang === 'swift') {
        if ((m = tail.match(/\bfunc\s+([\p{L}\p{N}_]+)/u))) return m[1];
        if (/^\s*(?:[\p{L}_]+\s+)*init\s*\??\s*\(/u.test(tail)) return 'init';
        return (m = tail.match(/\bvar\s+([\p{L}\p{N}_]+)\s*:[^=]*$/u)) ? m[1] : null;
    }
    if ((m = tail.match(/\bfunction\b\s*\*?\s*([\p{L}\p{N}_$]+)\s*\(/u))) return m[1];
    if ((m = tail.match(/([\p{L}\p{N}_$]+)\s*[:=]\s*(?:async\s+)?(?:function\b|\(.*\)\s*=>|[\p{L}\p{N}_$]+\s*=>)/u))) return m[1];
    if ((m = tail.match(/^\s*(?:async\s+|static\s+|get\s+|set\s+)*([\p{L}\p{N}_$]+)\s*\(.*\)\s*$/su)) && !NOT_NAMES.has(m[1])) return m[1];
    if (masked[j] === '(' && /=>\s*$|\bfunction\s*\*?\s*\(.*\)\s*$/s.test(tail)) {
        m = masked.slice(Math.max(0, j - 80), j).match(/([\p{L}\p{N}_$]+)\s*$/u);
        if (m && !NOT_NAMES.has(m[1])) return `${m[1]}(無名)`;
    }
    return null;
}

/// ファイルの関数を [{ name, line, lines }] で返す。lines は見出しの行から閉じ括弧の行までの行数。
function functionSpans(file) {
    const lang = LANGS[path.extname(file)];
    const text = bodyText(file);
    if (lang === 'py') return [];
    if (lang === 'sh') return shellSpans(text);
    const masked = mask(text, scan(text, lang));
    const lineOf = lineIndex(text);
    const out = [];
    const stack = [];
    for (let i = 0; i < masked.length; i++) {
        if (masked[i] === '{') stack.push(i);
        else if (masked[i] === '}' && stack.length) {
            const o = stack.pop();
            const name = nameBefore(masked, o, lang);
            if (name) out.push({ name, line: lineOf(o), lines: lineOf(i) - lineOf(o) + 1 });
        }
    }
    return out.sort((a, b) => a.line - b.line);
}

/// シェルの関数（`name() {` から行頭の `}` まで）を返す。
function shellSpans(text) {
    const lines = text.split('\n');
    const out = [];
    lines.forEach((l, i) => {
        const m = l.match(/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{\s*$/);
        if (!m) return;
        const end = lines.findIndex((x, j) => j > i && /^\}/.test(x));
        if (end > i) out.push({ name: m[1], line: i + 1, lines: end - i + 1 });
    });
    return out;
}

const PY_SPANS = `
import ast, json, sys
out = []
for f in sys.argv[1:]:
    try:
        tree = ast.parse(open(f, encoding='utf-8').read())
    except (OSError, SyntaxError, UnicodeDecodeError, ValueError) as e:
        out.append({'file': f, 'error': str(e)})
        continue
    for n in ast.walk(tree):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
            out.append({'file': f, 'name': n.name, 'line': n.lineno, 'lines': n.end_lineno - n.lineno + 1})
print(json.dumps(out))
`;

/// Python の関数を ast で求め、{ ファイル: [{ name, line, lines }] } で返す。
function pythonSpans(files) {
    const by = {};
    for (const r of python(PY_SPANS, files)) (by[r.file] = by[r.file] || []).push(r);
    return by;
}

/// 同じ名前が同じファイルに複数ある場合に、出てきた順の番号を付けたキーを返す。
function numberedKeys(file, spans) {
    const seen = new Map();
    return spans.map((s) => {
        const n = (seen.get(s.name) || 0) + 1;
        seen.set(s.name, n);
        return { ...s, file, key: `${file}\t${s.name}\t${n}` };
    });
}

module.exports = { ROOT, LANGS, listCode, bodyText, bodyLines, withoutComments, functionSpans, pythonSpans, numberedKeys };
