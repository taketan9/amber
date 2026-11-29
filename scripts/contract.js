#!/usr/bin/env node
/* 同梱する側との約束を、今も守れているかを確認する。
 *
 * amber の画面は crmaine の中でも動いている。crmaine が前提にしているのは次の
 * **4 つ**である。これが通知なしに変わると、crmaine では「ラベルは表示されるのに
 * 何も起きない」という不具合になる。原因を特定しにくく、しかも amber 側では何も起きないため、
 * この試験で検出する。
 *
 * 名前を変えてはいけないという意味ではない。**変える場合にこの試験が失敗する**
 * ようにしておき、失敗したら crmaine の担当者に連絡してから直す。
 *
 *     node scripts/contract.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

let bad = 0;
const ok = (yes, what, why) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (why) console.log('      ' + why); }
};

/* ── 1 ── 画面の側（renderer）に公開している関数の名前 ───────────────────
 *
 * crmaine はこのうちの一部を呼び出す。どれを呼び出しているかは crmaine 側で決まるので、
 * **公開している関数をすべて約束にする。** 使われていないと思って削除した関数を、
 * crmaine が呼び出している可能性があるため。
 */
console.log('画面の側に公開している関数（window.amber）');
{
    const src = read('gui/preload.js');
    const WANT = [
        'call', 'recall', 'remember', 'pickFolder', 'pickFile', 'pickFiles', 'saveAs',
        'openLink', 'fileBytes', 'onGuest', 'pathOf', 'trash', 'saveText',
        'savePDF', 'ring', 'clipboardImage', 'appVersion', 'watch', 'onChanged', 'scratch', 'welcome',
        // クラウド（依頼 313・320）。保存先の名前を利用者に分かる言葉で返す関数、
        // フォルダを Finder やエクスプローラーで開く関数、この端末の利用者名を返す関数。
        'clouds', 'reveal', 'userName',
    ];
    // `exposeInMainWorld('amber', { … })` の中の、行頭にある名前だけを取得する。
    const body = src.slice(src.indexOf("exposeInMainWorld('amber'"));
    const found = [...body.matchAll(/^\s{4}(\w+):/gm)].map((m) => m[1]);
    for (const name of WANT) {
        ok(found.includes(name), 'window.amber.' + name,
            'preload.js から削除されたか、名前が変わっています');
    }
    const extra = found.filter((n) => !WANT.includes(n));
    // 関数が増えても crmaine は壊れない。ただし**増えたことは表示する。**
    // 約束の一覧に追加するかを決めるのは人であり、通知なしに公開する範囲が広がるのは別の問題になるため。
    if (extra.length) console.log('  ・ 一覧に無い関数が増えています（一覧に追加するかを決めてください）: ' + extra.join(', '));
}

/* ── 2 ── エンジンは画面のファイルと同じフォルダにある ─────────────────────── */
console.log('エンジンの探し方');
{
    const src = read('gui/engine.js');
    ok(/const beside = path\.join\(__dirname, exe\)/.test(src),
        '画面と同じフォルダの amber-server(.exe) を先に探す',
        '同梱する側は、そのフォルダに実行ファイルを置いています');
    ok(/'amber-server\.exe'/.test(src) && /'amber-server'/.test(src),
        '名前は amber-server / amber-server.exe');
}

/* ── 3 ── 画面が参照しているマークの画像 ──────────────────────────────── */
console.log('マークの画像の場所');
{
    ok(read('gui/renderer.js').includes('"../packaging/amber-mark.png"'),
        '画面は ../packaging/amber-mark.png を参照する',
        '同梱する側は gui/ の隣に packaging/ を置いています');
    ok(fs.existsSync(path.join(root, 'packaging/amber-mark.png')),
        'そのパスにファイルがある',
        'python3 packaging/amber_icon.py で生成できます');
}

/* ── サンプルのノート ──────────────────────────────────────────
 * 「サンプルのノートを入れる」は `<画面のフォルダ>/../packaging/welcome` をコピーする。
 * **同梱する側はサンプルのコピーを持たない**（持つと、amber を入れ替えたときに古い
 * サンプルが残るため）。このため、ここに無いサンプルは crmaine にも渡らず、
 * 押下した利用者には「サンプルが入っていません」とだけ表示される。
 */
console.log('サンプルのノートの場所');
{
    const at = path.join(root, 'packaging/welcome');
    const notes = fs.existsSync(at)
        ? fs.readdirSync(at).filter((f) => f.endsWith('.md'))
        : [];
    ok(notes.length > 0, 'packaging/welcome に .md がある（' + notes.length + ' 枚）',
        '同梱する側の「サンプルのノートを入れる」が、このフォルダをコピーします');
    ok(read('.github/workflows/release.yml').includes('packaging/gui_zip.py'),
        '配布物は gui_zip.py が作る（サンプルを入れて、開いて数える）',
        'zip コマンドは UTF-8 のフラグを設定しないため、日本語のファイル名が Windows で文字化けします');
    // **配布物は、タグから同じものをビルドし直せるようにする。** `npm install` は lock を
    // 書き直すことがあり、書き直されたファイルがそのまま zip に入る。
    // その結果、どのコミットにも無いファイルが配布物に混ざるため。
    ok(/npm ci /.test(read('.github/workflows/release.yml')),
        '配布物は npm ci でビルドする（lock を書き換えない）',
        'npm install では lock が変わり、同じタグから同じ配布物をビルドできなくなります');
}

/* ── 4 ── 画面の組み立て手順 ──────────────────────────────── */
console.log('画面の組み立て');
{
    const vendor = read('gui/vendor.js');
    ok(/const OUT = path\.join\(HERE, 'vendor'\)/.test(vendor),
        'ライブラリのコピー先は gui/vendor/');
    ok(/node_modules/.test(vendor),
        'npm install が置いたファイルをコピーする（ダウンロードはしない）');
    for (const [file, what] of [['gui/run.sh', 'Mac'], ['gui/run.bat', 'Windows']]) {
        const s = read(file);
        ok(/npm install/.test(s) && /vendor\.js/.test(s),
            what + ' の起動スクリプトが npm install → node vendor.js を実行する');
    }
    // Monaco・vim・図の 3 つを確認する。どれが欠けても、デスクトップ版は起動するが中身が表示されないため。
    for (const need of ['monaco/vs/loader.js', 'monaco-vim/monaco-vim.umd.js',
                        'mermaid/mermaid.min.js']) {
        ok(vendor.includes(need), 'コピーするライブラリ: ' + need);
    }
}

console.log(bad
    ? '\n同梱する側の前提が ' + bad + ' 件変わっています。'
        + '\n直す前に crmaine の担当者に連絡してください（通知なしに変わると、crmaine で'
        + '「ラベルは表示されるのに何も起きない」という不具合になります）。'
    : '\n同梱する側との約束は、すべて守られています');
process.exit(bad ? 1 : 0);
