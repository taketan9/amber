#!/usr/bin/env node
/* コメントが、普通の日本語のままか（依頼 642）。
 *
 *     node scripts/plain-test.js
 *
 * 本人が 2026-09-20 に決めた: **比喩をやめて、全部普通の日本語にする。**
 * 決め手は数えたこと ── 本人の逐語の引用 94 件（2,289 字）の中に `窓`
 * `電話` `扉` `献立` `札` `印` は一度も出てこず、使っているのはタブ・
 * ボタン・スマホ・iPhone・画面・ファイル・フォルダだった。台帳には
 * 「道 とか 持ち物 とか 独創的だなｗ」という行まで残っていて、あれは
 * こちらの造語を面白がっていたのであって、採用していたわけではなかった。
 *
 * **これが無いと、また生える。** 用語表は覚えているあいだしか効かない。
 * 次に書く人（たいてい僕）が「窓」と書いた日に、ここが鳴る。
 *
 * 見るのは**コメントと、人が読む文字列**だけ。試験データ（ノートの中身・
 * 絵文字の名前・単語の並び）は見ない ── あれは「何を入れたか」であって
 * 説明ではないし、`# 図と字` を直すと試験の入力と期待値がずれる。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const ONLY = process.argv.slice(2);

/// 使わないと決めた語 → 代わりに使う語。**表そのものが決めごと**なので、
/// 増やすときは本人に訊く（依頼 642 で一つずつ決めた）。
const PLAIN = [
    ['窓', '画面／デスクトップ版'], ['電話', 'iPhone'], ['扉', '入口'],
    ['献立', 'メニュー'], ['升', 'セル／チェックボックス'], ['飾り', '書式'],
    ['一枚', 'ファイル／ビルド'], ['一冊', 'ノートブック'], ['機械', '端末／環境'],
    ['持ち物', '自前の型'], ['借り物', '外部クレート'], ['束ね', 'バンドル'],
    ['見本', 'サンプル'], ['字下げ', 'インデント'], ['鍵盤', 'キーボード'],
    // 2026-11-28 に追加（crmaine と同じ書き方にそろえた。`docs/writing-style.ja.md` の4章）。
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
];

/// 見にいく場所。`crates/vendor` は本家の写しなので触らない（依頼 636）。
const DIRS = ['crates/amber-core', 'crates/amber-ffi', 'crates/amber-server',
              'crates/amber-onenote', 'gui', 'ios/Cian', 'scripts', 'docs',
              'packaging', '.github', '.claude/skills', 'mac'];

/// **リポジトリの直下にある文書も見る**（2026-09-21）。
///
/// 依頼 642 のときはフォルダだけを見ていて、直下の `.md` が丸ごと外れて
/// いた ── `PAPER.ja.md` に 67 か所、`PLANS.ja.md` に 49 か所、昔の言葉が
/// 残ったまま通っていた。**見ていないところは、見ていないと気づけない。**
///
/// `REQUESTS*.md` は入れない ── **本人の逐語**と、あの日に何があったかの
/// 記録なので、あとから言葉を直すものではない（用語表を決めた行そのものも
/// あそこに居る）。
const ROOTS = ['README.ja.md', 'PAPER.ja.md', 'PLANS.ja.md', 'CLAUDE.md', 'CHANGELOG.ja.md'];

/// 見ない場所。
///
///   * `packaging/welcome/` ── **利用者が読む本文**で、コメントではない。
///     本人が良いと言ったものだし、松陰の引用も入っている
///   * このファイル自身 ── **使わないと決めた語を並べるのが仕事**なので、
///     自分を見ると必ず鳴る。作った直後は追跡下に無くて通り、コミットした
///     瞬間に鳴った（`git ls-files` は追跡しているものだけ返す）
const SKIP = ['packaging/welcome/', 'scripts/plain-test.js', 'docs/writing-style.ja.md'];

/// 直さないと決めたもの。**一つずつ理由を書く** ── 理由の書けない例外は、
/// 例外ではなく直し忘れ。
///
/// **当たるのは、その言葉の上に重なったときだけ**（2026-09-21）。前は
/// 「この行はぜんぶ見ない」だったので、`画面` や `文字` を含む行に混ざった
/// 「窓」が丸ごと見逃された ── 言い換えたあとの文書はほとんどの行に
/// `画面` か `文字` が入るので、**見張りがほぼ全部の行で黙っていた**。
/// 壊して鳴るのを見て気づいた。
const KEEP = [
    // 試験データ。直すと入力と期待値がずれる。
    /# 図と字/, /献立\.md/, /スマホ 電話 phone/, /"電話"/, /\| 面 \| いつ \|/,
    /"面"\.to_string/, /だいだいの字/, /という札です/, /ふつうの字と/,
    // **amber の綴りの解き方**（依頼 329・本人が決めた）。README・画面・
    // iPhone・サンプルのノートの四か所で同じ字。名前なので訳さない。
    /Advanced Markdown Browser & Editor for Readability/,
    // 普通の日本語で、比喩ではない。
    /添え字/, /星印/, /目印/, /印を付け/, /印刷/, /来た道/, /道があれば/,
    /窓口/, /葉に字を書いた/,
    // 普通の日本語で、たとえではない（2026-11-28）。
    /道具/, /北海道/, /都道府県/, /報道/, /約束/, /ゴミ箱/, /ごみ箱/, /網羅/, /輪郭/, /文字化け/,
    /悲鳴/, /(アラーム|通知|音|ベル|着信)(が|を)?鳴/, /鳴らす時刻/, /「鳴らす」/, /焼き(肉|鳥|魚|そば)/,
    /分かれ道/, /通知が届[かくい]/,
    // 試験データ。直すと試験の入力と期待値がずれる。
    /#持ち物/, /字下げた段落/, /枠の中の升/, /根っこ\\n/, /まる 正解 circle/, /^根っこ$/, /写し\.md/,
    // 本人の言葉の引用（依頼 669）。
    /変な文字に化けていないか/,
    // Rust の試験関数名（識別子）を文書から参照している箇所。
    /裸のハッシュは人の書いた文字なので残す/, /本文に書く道は_いつもスラッシュ/,
    // 「機械的に」は道具の話ではなく「手でなく決まりどおりに」の意味。
    // 端末とも環境とも言い換えられない。
    /機械的/,
];

/// **要件定義の「依頼と検査」の表の「頼まれたこと」の列は見ない。**
///
/// あの列は本人の言葉をそのまま写したもので、言い換えない決まり
/// （`docs/design/00-intro/writing-rules.md` 5章）── 台帳（`REQUESTS*.md`）を
/// 見ないのと同じ理由。台帳から移した行が、そのまま設計書に入る。
///
/// **外すのは三つ目の列だけ。** 同じ行の「要件」と「検査」の列は、開発者が
/// 書いたものなので見る。行ごと外すと、そこに混ざった言葉が見逃される。
const ASKED = /^docs\/design\/10-requirements\//;

/// 「頼まれたこと」の列の、行の中での始まりと終わり。その列でなければ null。
function askedCell(file, section, line) {
    if (!ASKED.test(file) || !/依頼と検査/.test(section)) return null;
    if (!/^\|\s*\d+\s*\|/.test(line)) return null;
    const bars = [];
    for (let i = line.indexOf('|'); i >= 0; i = line.indexOf('|', i + 1)) bars.push(i);
    if (bars.length < 4) return null;
    return [bars[2] + 1, bars[3]];
}

/// その場所が、直さないと決めたものの中に入っているか。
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

/// **英語の説明文かどうか。** 語彙だけ直しても、英語のまま残っていては
/// 「普通の日本語で書く」を果たしたことにならない ── 2026-09-20 に「英語は
/// repo から消えた」と書いたが、消えていなかった（`ios-build.sh` の頭など
/// 10 ファイルほどが英語のままだった）。**覚えているあいだしか効かない**
/// ので、機械に見させる。
///
/// **打ち方の見本は英語のまま。** `node scripts/paper-test.js` を日本語に
/// しても誰も打てない。CSS の選び方・記号の名前・引用したエラーの文面も
/// 同じ ── あれは説明ではなく、そう打つもの・そう出るもの。
function englishProse(line) {
    let t = line.replace(/^\s*(\/\/\/|\/\/!|\/\/|\/\*+|#(?!!)|\*|<!--)\s*/, '').trim();
    if (/[ぁ-んァ-ヶ一-龥]/.test(t)) return false;
    // 打ち方の見本・パス・旗。
    if (/^(node|npm|npx|cargo|python3?|bash|sh|zsh|git|gh|curl|scripts[\\/]|\.[\\/]|--|\||dist[\\/]|target[\\/]|package\.json|Error:|MARK:)/.test(t)) return false;
    // CSS の選び方。
    if (/[{};]\s*$|^[#.][\w-]+[\s,.:]|::before|::after|:hover|:not\(/.test(t)) return false;
    // 矢印の入った対応表（`- もの` → `(記号, 中身)` のたぐい）。
    if (/[→←]/.test(t)) return false;
    // 逆引用符の中は書いてあるとおりのもの ── 数える前に外す。
    t = t.replace(/`[^`]*`/g, ' ').replace(/"[^"]*"/g, ' ');
    const words = t.match(/[A-Za-z][A-Za-z'-]{2,}/g) || [];
    return words.length >= 4;
}

/// コメントの行を拾う。**囲みの中かどうかも一緒に返す** ── `.md` の
/// 囲み（``` で挟んだところ）に入っているのは説明ではなく、そう打つもの。
/// 語彙のほうは囲みの中も見る（書いてある言葉は言葉なので）が、英語の
/// 地の文は見ない。
function comments(file, text) {
    const out = [];
    const ext = path.extname(file);
    const mark = ext === '.py' || ext === '.sh' || ext === '.yml' || ext === '.toml'
        ? /^\s*#(?!!)/ : /^\s*(\/\/\/|\/\/!|\/\/|\/\*|\*|<!--)/;
    let fence = false;
    // **Python は説明文（三連引用符）も見る**（2026-10-18）。`#` の行しか
    // 見ていなかったので、`walk-first.py` の説明に混ぜた「窓」と「一枚」が
    // 素通りした ── あの台本は説明の大半をそこに書いている。
    let doc = false;
    text.split('\n').forEach((line, i) => {
        if (ext === '.md' && /^\s*(```|~~~)/.test(line)) { fence = !fence; return; }
        if (ext === '.py') {
            const ticks = (line.match(/"""/g) || []).length;
            const inside = doc;
            if (ticks % 2 === 1) doc = !doc;
            if (inside || ticks) { out.push([i + 1, line, fence]); return; }
        }
        if (mark.test(line) || (ext === '.md' && line.trim())) { out.push([i + 1, line, fence]); return; }
        // **画面の文言とログも見る**（2026-11-28）。コード中の文字列のうち、日本語を含む
        // ものを語彙の検査にかける。英語の地の文の検査はかけない（識別子や打ち方が混ざるため）。
        // 見るのは引用符の中だけ。引用符の外は識別子（Rust の日本語の試験関数名など）で、
        // 識別子は直さない決まりのため（`docs/writing-style.ja.md` の6章）。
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
        .filter((f) => /\.(rs|swift|js|mjs|py|sh|yml|toml|md|html)$/.test(f))
        // 引数を渡した場合は、そのパスで始まるファイルだけを見て、見つけた場所をすべて表示する。
        .filter((f) => !ONLY.length || ONLY.some((o) => f.startsWith(o)));

    const bad = [];
    for (const f of files) {
        const text = fs.readFileSync(path.join(ROOT, f), 'utf8');
        let section = '';
        for (const [n, line, fence] of comments(f, text)) {
            if (!fence && /^#{2,}\s/.test(line)) section = line;
            const asked = askedCell(f, section, line);
            for (const [word, instead] of PLAIN) {
                for (let at = line.indexOf(word); at >= 0; at = line.indexOf(word, at + 1)) {
                    if (kept(line, at, word)) continue;
                    if (asked && asked[0] <= at && at + word.length <= asked[1]) continue;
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
