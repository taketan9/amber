#!/usr/bin/env node
/* コメント・文書・画面の文言・ログに、使わない語と英語の説明文が無いかを確認する（依頼 642・761）。
 * 実行: node scripts/plain-test.js [パス...]（書き方の正本: docs/writing-style.ja.md） */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { scan } = require('./silent-test.js');

const ROOT = path.join(__dirname, '..');
const ONLY = process.argv.slice(2);

/// 使わない語と、代わりに使う語の表（依頼 642・761）。
/// 本人と決めた表のため、語を追加する場合は本人に確認する。
const PLAIN = [
    ['窓', '画面／デスクトップ版'], ['電話', 'iPhone'], ['扉', '入口'],
    ['献立', 'メニュー'], ['升', 'セル／チェックボックス'], ['飾り', '書式'],
    ['一枚', 'ファイル／ビルド'], ['一冊', 'ノートブック'], ['機械', '端末／環境'],
    ['持ち物', '自前の型'], ['借り物', '外部クレート'], ['束ね', 'バンドル'],
    ['見本', 'サンプル'], ['字下げ', 'インデント'], ['鍵盤', 'キーボード'],
    // 依頼 761 で追加した語（crmaine と同じ書き方。`docs/writing-style.ja.md` の4章）。
    ['旗', '起動オプション／フラグ／設定名'], ['鍵束', 'キーチェーン'], ['鐘', 'ベルのアイコン'],
    ['黙', '通知せずに／何も報告しない'], ['鳴', '検出する／失敗する'], ['札', 'ラベル／タグ／名前'],
    ['束', 'グループ／一覧'], ['写し', 'コピー'], ['写す', 'コピーする'], ['写して', 'コピーして'],
    ['写した', 'コピーした'], ['道', 'パス'], ['選び口', '選択画面'], ['受け口', '処理する関数'],
    ['箱', 'ブロック／要素'], ['机', 'デスクトップ版／作業画面'], ['用の家', 'ホームフォルダ'],
    ['引き出し', '保存領域'], ['糸', 'スレッド'], ['根っこ', 'ルート'], ['根に', 'ルートに'],
    ['根まで', 'ルートまで'], ['台帳', '依頼の記録ファイル'], ['関門', '検査'], ['見張', '監視／検査'],
    ['台本', 'スクリプト'], ['一打', '1回のキー入力'], ['裸', '何にも囲まれていない'],
    ['拾', '取得する／読み取る'], ['届か', '反映されない／渡らない'], ['焼', '生成する／埋め込む'],
    ['生え', '追加される'], ['嘘', '誤った結果'], ['踏ん', '発生した'], ['転ぶ', '失敗する'],
    ['顔をし', '区別できない'], ['溶け', '時間がかかる'], ['正解', '正しい'], ['芯', '基本方針'],
    ['網', '総当たり'], ['字の節', 'テキストノード'], ['文字節', 'テキストノード'], ['輪', '枠線'],
    ['化け', '文字化け'], ['右押し', '右クリック'],
    // 依頼 766 で追加した。ダッシュで文をつなぐと、文の関係（理由・条件・言い換え）が読み取れないためである。
    ['──', '文を分けるか、「〜ため」「つまり」で関係を書く'],
    // 本人の指示で追加した（依頼 803）。ノートの名前は画面でも文書でも「タイトル」にそろえるため。
    ['題', 'タイトル'],
    // 利用者の共通の指示（~/.claude/CLAUDE.md）で使わないと決めた語（依頼 816）。
    ['シームレス', '途切れずに'], ['寄り添', '合わせる'], ['担保', '保証'],
    ['包括的', '全体の'], ['深掘り', '詳しく調べる'], ['を踏まえ', 'をもとに'],
    // 何が起きるかを書かずに済ませる語のため（依頼 820）。有効・無効は普通の語なので、正規表現で除く。
    [/(?<![有無])効(?:く|か|き|い|け)/, '適用される／動作する／止める／速くなる（起きることを書く）'],
];

/// 確認するフォルダ。`crates/vendor` は外部のクレートのコピーなので、対象にしない（依頼 636）。
const DIRS = ['crates/amber-core', 'crates/amber-ffi', 'crates/amber-server',
              'crates/amber-onenote', 'gui', 'ios/Cian', 'scripts', 'docs',
              'packaging', '.github', '.claude/skills', 'mac'];

/// 確認するファイルのうち、リポジトリの直下にあるもの。
/// `REQUESTS*.md` は、本人の言葉と当時の記録をそのまま残すファイルのため、対象にしない。
const ROOTS = ['README.ja.md', 'PAPER.ja.md', 'PLANS.ja.md', 'CLAUDE.md', 'CHANGELOG.ja.md', 'Cargo.toml'];

/// 対象にしないファイル。`packaging/welcome/` は、本人が確認済みのサンプルのノートである。
/// 残りの2つは使わない語を一覧にしているため、対象にすると常に失敗する。
const SKIP = ['packaging/welcome/', 'scripts/plain-test.js', 'docs/writing-style.ja.md'];

/// 検出しない箇所（例外）の一覧。例外には1つずつ理由を書く。例外は、検出した語の位置に重なる場合だけ適用する。
/// 行全体を例外にすると、同じ行に書いた別の語も検出されないためである。
const KEEP = [
    // 試験データ。直すと入力と期待値がずれる。
    /# 図と字/, /献立\.md/, /スマホ 電話 phone/, /"電話"/, /\| 面 \| いつ \|/,
    /"面"\.to_string/, /だいだいの字/, /という札です/, /ふつうの字と/,
    // amber の名前の意味（依頼 329・本人が決定）。README・画面・iPhone 版・サンプルのノートで同じ字を使う名前のため。
    /Advanced Markdown Browser & Editor for Readability/,
    // 普通の日本語で、たとえではないもの。
    /添え字/, /星印/, /目印/, /印を付け/, /印刷/, /来た道/, /道があれば/,
    /窓口/, /葉に字を書いた/,
    // 普通の日本語で、たとえではないもの（依頼 761）。
    /道具/, /北海道/, /都道府県/, /報道/, /約束/, /ゴミ箱/, /ごみ箱/, /網羅/, /輪郭/, /文字化け/,
    /悲鳴/, /(アラーム|通知|音|ベル|着信)(が|を)?鳴/, /鳴らす時刻/, /「鳴らす」/, /焼き(肉|鳥|魚|そば)/,
    /分かれ道/, /通知が届[かくい]/,
    // 試験データ。直すと試験の入力と期待値がずれる。
    /#持ち物/, /字下げた段落/, /枠の中の升/, /根っこ\\n/, /まる 正解 circle/, /^根っこ$/, /写し\.md/,
    // 本人の言葉の引用（依頼 669 ほか）。本人の言葉は言い換えないため。
    /変な文字に化けていないか/, /本人の言葉（[0-9-]+）:「[^」]*」/,
    // 試験データ（OneNote のセクションの名前）。
    /９月の定例 ── ＡＢＣ/,
    // Rust の試験関数名（識別子）を文書から参照している箇所。
    /裸のハッシュは人の書いた文字なので残す/, /本文に書く道は_いつもスラッシュ/,
    // 「手でなく決まりどおりに」の意味の語で、端末とも環境とも言い換えられないため。
    /機械的/,
    // 普通の語の一部で、ノートのタイトルの意味ではないもの（依頼 803）。
    /問題/, /宿題/, /本題/, /課題/, /話題/, /議題/, /主題/, /例題/, /出題/, /難題/, /命題/, /題材/, /無題/,
    // 試験データ（ノートの中身）。直すと入力と期待値がずれる。
    /# 題/, /id=\\"題\\"/, /"題"/, /題:週報/,
    // タイトルで検索する書き方（以前から受け付けているもの）の説明。
    /「題」も引き続き/,
    // 依頼 670 の検査（`REQUESTS.ja.md`）が照合する文字列。言い換えるには本人の確認が必要なため（依頼 820）。
    /あとに書いたほうだけが効く/,
    // 使わない語そのものを「」で挙げる箇所。語を使っているのではなく、語の名前を書いているため（依頼 820）。
    /「効く」/, /「効かない」/,
];

/// 要件定義の「依頼と検査」の表は、3列目（本人の言葉）と5列目（検査の正規表現）を対象にしない。
/// どちらも `REQUESTS.ja.md` からの転記で、言い換えないためである（writing-rules.md 5章）。
const ASKED = /^docs\/design\/10-requirements\//;

/// 「頼まれたこと」の列と「検査」の列の、行の中での範囲（[始まり, 終わり] の一覧）。対象の行でなければ null。
function askedCell(file, section, line) {
    if (!ASKED.test(file) || !/依頼と検査/.test(section)) return null;
    if (!/^\|\s*\d+\s*\|/.test(line)) return null;
    const bars = [];
    for (let i = line.indexOf('|'); i >= 0; i = line.indexOf('|', i + 1)) bars.push(i);
    if (bars.length < 4) return null;
    const out = [[bars[2] + 1, bars[3]]];
    // 検査の列は最後の列。正規表現の中に `|` は書かない決まりなので、最後の2つの区切りの間になる。
    if (bars.length >= 6) out.push([bars[bars.length - 2] + 1, bars[bars.length - 1]]);
    return out;
}

/// 行の中の語の位置が、例外（KEEP）に一致した範囲に含まれるかを返す。
function kept(line, at, word) {
    for (const k of KEEP) {
        const re = new RegExp(k.source, 'g');
        for (let m = re.exec(line); m; m = re.exec(line)) {
            if (m.index <= at && at + word.length <= m.index + m[0].length) return true;
            if (m.index === re.lastIndex) re.lastIndex += 1;
        }
    }
    return false;
}

/// 行の中で語が現れる位置と、現れた文字の一覧を返す。語は文字列か正規表現で書く。
function found(line, pattern) {
    if (typeof pattern === 'string') {
        const out = [];
        for (let at = line.indexOf(pattern); at >= 0; at = line.indexOf(pattern, at + 1)) out.push([at, pattern]);
        return out;
    }
    return [...line.matchAll(new RegExp(pattern.source, 'g'))].map((m) => [m.index, m[0]]);
}

/// 英語の説明文の行かどうかを判定する。コマンドの例・CSS のセレクタ・記号の名前・エラーの文は、
/// 入力するもの、または表示されるもののため、英語のままでよい。
function englishProse(line) {
    let t = line.replace(/"""/g, ' ').replace(/^\s*(\/\/\/|\/\/!|\/\/|\/\*+|#(?!!)|\*|<!--)\s*/, '').trim();
    if (/[ぁ-んァ-ヶ一-龥]/.test(t)) return false;
    // コマンドの例・パス・起動オプション。
    if (/^(node|npm|npx|cargo|python3?|bash|sh|zsh|git|gh|curl|scripts[\\/]|\.[\\/]|--|\||dist[\\/]|target[\\/]|package\.json|Error:|MARK:)/.test(t)) return false;
    // CSS のセレクタ。
    if (/[{};]\s*$|^[#.][\w-]+[\s,.:]|::before|::after|:hover|:not\(/.test(t)) return false;
    // 数値と名前の対応表（`0=log 1=info`）。
    if (/\b\d+=\w/.test(t)) return false;
    // 矢印を使った対応表（`- 名前` → `(記号, 中身)` の形）。
    if (/[→←]/.test(t)) return false;
    // 逆引用符と引用符の中は、書いてあるとおりに入力するものなので、語を数える前に除く。
    t = t.replace(/`[^`]*`/g, ' ').replace(/"[^"]*"/g, ' ');
    const words = t.match(/[A-Za-z][A-Za-z'-]{2,}/g) || [];
    return words.length >= 4;
}

/// 文字列とコメントを `scan` で見分ける拡張子と、渡す言語の名前。C のコメントは JavaScript と同じ書き方である。
const SCAN = { '.js': 'js', '.mjs': 'js', '.rs': 'rs', '.swift': 'swift', '.c': 'js' };

/// 行ごとの、コードの後ろか途中に書いたコメントの文字を返す。無い行は空の文字列になる。
function trailing(ext, text) {
    const lines = text.split('\n');
    if (SCAN[ext]) {
        const kind = scan(text, SCAN[ext]);
        let at = 0;
        return lines.map((l) => {
            const from = at;
            at += l.length + 1;
            return l.replace(/[^]/g, (c, i) => (kind[from + i] === 2 ? c : ' ')).trim();
        });
    }
    if (ext === '.html') return lines.map((l) => (l.match(/\/\*.*?\*\/|<!--.*?-->/g) || []).join(' '));
    // Python・シェル・YAML・TOML は、引用符の中を除いた `#` から後ろをコメントとみなす。
    return lines.map((l) => {
        const bare = l.replace(/'[^']*'|"[^"]*"/g, (q) => ' '.repeat(q.length));
        const m = /\s#\s/.exec(bare);
        return m ? l.slice(m.index).trim() : '';
    });
}

/// 検査の対象の行を、コードブロックの中かどうかと一緒に返す。
/// `.md` のコードブロックの中は入力するものを書く部分のため、語の検査だけを行い、英語の説明文の検査はしない。
function comments(file, text) {
    const out = [];
    const ext = path.extname(file);
    const mark = ext === '.py' || ext === '.sh' || ext === '.yml' || ext === '.toml'
        ? /^\s*#(?!!)/ : /^\s*(\/\/\/|\/\/!|\/\/|\/\*|\*|<!--)/;
    let fence = false;
    // Python は docstring（三連引用符の中）も対象にする。
    // `#` の行だけでは、docstring に説明を書いたスクリプトが検査から漏れるためである。
    let doc = false;
    const tails = ext === '.md' ? [] : trailing(ext, text);
    text.split('\n').forEach((line, i) => {
        if (ext === '.md' && /^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
        if (ext === '.py') {
            const ticks = (line.match(/"""/g) || []).length;
            const inside = doc;
            if (ticks % 2 === 1) doc = !doc;
            if (inside || ticks) { out.push([i + 1, line, fence]); return; }
        }
        if (mark.test(line) || (ext === '.md' && line.trim())) { out.push([i + 1, line, fence]); return; }
        if (tails[i]) out.push([i + 1, tails[i], fence]);
        // 画面の文言とログも見る（依頼 761）。引用符の中の日本語の文字列に、語の検査だけを行う。
        // 引用符の外は識別子で、識別子は直さない決まりのためである（`docs/writing-style.ja.md` の6章）。
        if (ext !== '.md') {
            const quoted = (line.match(/'[^'\n]*'|"[^"\n]*"|`[^`\n]*`/g) || [])
                .filter((q) => /[ぁ-んァ-ヶ一-龥]/.test(q));
            if (quoted.length) out.push([i + 1, quoted.join(' '), true]);
        }
    });
    return out;
}

function main() {
    const files = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'buffer' })
        .toString('utf8').split('\0').filter(Boolean)
        .filter((f) => DIRS.some((d) => f.startsWith(d)) || ROOTS.includes(f))
        .filter((f) => !f.startsWith('gui/node_modules') && !f.includes('/vendor/'))
        .filter((f) => !SKIP.some((s) => f.startsWith(s)))
        .filter((f) => /\.(rs|swift|js|mjs|c|py|sh|yml|toml|md|html)$/.test(f))
        // 引数を渡した場合は、引数のパスで始まるファイルだけを確認し、見つけた場所をすべて表示する。
        .filter((f) => !ONLY.length || ONLY.some((o) => f.startsWith(o)));

    const bad = [];
    for (const f of files) {
        const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
        let section = '';
        for (const [n, line, fence] of comments(f, text)) {
            if (!fence && /^#{2,}\s/.test(line)) section = line;
            const asked = askedCell(f, section, line);
            for (const [pattern, instead] of PLAIN) {
                for (const [at, word] of found(line, pattern)) {
                    if (kept(line, at, word)) continue;
                    if (asked && asked.some(([a, b]) => a <= at && at + word.length <= b)) continue;
                    bad.push({ f, n, word, instead, line: line.trim() });
                    break;
                }
            }
            if (!fence && KEEP.some((k) => k.test(line))) continue;
            if (!fence && englishProse(line)) {
                bad.push({ f, n, word: '英語のまま', instead: '日本語で書く', line: line.trim() });
            }
        }
    }
    if (bad.length) {
        console.error(`普通の日本語でないところが ${bad.length} か所あります（依頼 642）:\n`);
        const shown = ONLY.length ? bad.length : 20;
        for (const b of bad.slice(0, shown)) {
            console.error(`  ${b.f}:${b.n}  「${b.word}」→ ${b.instead}`);
            console.error(`      ${b.line.slice(0, 90)}`);
        }
        if (bad.length > shown) console.error(`  … ほか ${bad.length - shown} か所`);
        process.exit(1);
    }
    console.log(`コメントは普通の日本語です（${files.length} ファイル・${PLAIN.length} 語と、英語の地の文を見ました）`);
}

main();
