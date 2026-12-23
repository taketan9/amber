#!/usr/bin/env node
/* デスクトップ版と iPhone 版が、**同じノートを同じテキストに戻すか**を確認する試験（依頼 427）。
 *
 *     .md → to_html → デスクトップ版のつなぎの処理（findPictures） → paperToMd → 戻った .md
 *     .md → to_html → iPhone 版のつなぎの処理（Paper.swift）       → paperToMd → 戻った .md
 *
 *     2つの「戻った .md」が同じかを確認する。
 *
 * **切り出した関数を共有していても、前後の処理は別に書いてある。** テキストに戻す関数
 * （`paperToMd`／`blockToMd`）は両方が同じものを使うが、**その前後のつなぎの処理は
 * 別々に書いてある。** デスクトップ版は `gui/screen/paper.js`、iPhone 版は `ios/Cian/Paper.swift`
 * の中の JS に書いてある。片方だけに処理を追加したり、追加を忘れたりすると、同じノートが端末によって
 * 別の文字で保存されるため。
 *
 * たとえば、デスクトップ版だけが `<img>` を `<figure>` で囲んで元の文字を持たせ、
 * iPhone 版が囲んでいないと、「表示」画面で1回入力しただけで、iPhone 版でだけ画像が消える。
 * 往復の試験（`round-test`）はデスクトップ版のつなぎの処理だけを通すため、この不具合を検出できない。
 *
 * 確認するのは次の2つ:
 *   1. 同じ `.md` が、両方のつなぎの処理を通して同じテキストに戻ること
 *   2. **iPhone 版のつなぎの処理が、切り出した関数を上書きしていないこと。**
 *      同じ名前で書き直すと、片方だけを直したときに、通知されずに動作がずれるため
 *
 *     node scripts/agree-test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { ROOT, startPaper } = require('./page-engine');

/* 切り出した関数と、2つのつなぎの処理 */

const { screenFile, screenFunction } = require('./gui-source');
const paperSrc = screenFile('paper');
const slice = paperSrc;

/// デスクトップ版のつなぎの処理。`drawRead` が HTML を組み立てたあとに呼び出す。
const windowGlue = screenFunction('function findPictures(');

/// iPhone 版のつなぎの処理。`Paper.swift` の中の `window.show` が、各ブロックに元の文字を割り当てたあとに
/// 画像を囲む処理。**その部分だけを切り出す**（前後は Swift の文字列の中のため）。
const swift = fs.readFileSync(path.join(ROOT, 'ios', 'Cian', 'Paper.swift'), 'utf8');
const phoneFrom = swift.indexOf("for (const img of box.querySelectorAll('img')) {\n        const alt");
if (phoneFrom < 0) {
    console.error('ios/Cian/Paper.swift から画像を囲む処理を切り出せません');
    process.exit(2);
}
const phoneTo = swift.indexOf('\n      }\n', phoneFrom);
const phoneGlue = swift.slice(phoneFrom, phoneTo + 9);

/* 1. 関数の名前が重複していないか */

let bad = 0;
const names = [...slice.matchAll(/^function ([A-Za-z_$][\w$]*)\s*\(/gm)].map((m) => m[1]);
// iPhone 版の中の JS すべて（Swift の `page` の中身）。
const phoneJs = swift.slice(swift.indexOf('static let page'));
for (const n of names) {
    // 切り出した関数と同じ名前の関数を、iPhone 版が別に書いていないか。
    const again = new RegExp('(?:^|\\n)\\s*(?:function\\s+' + n + '\\s*\\(|const\\s+' + n + '\\s*=)');
    if (again.test(phoneJs)) {
        bad += 1;
        console.log('✗ iPhone が「' + n + '」を別に書いています。'
            + '切り出した関数と同じ名前の関数は、片方だけを直したときに、通知されずに動作がずれます');
    }
}

/* 2. 同じノートが、同じテキストに戻るか */

const { box, ask: call, close } = startPaper();
global.URL = window.URL;
// eslint-disable-next-line no-eval
(0, eval)(slice
    + windowGlue
    + 'function fileURL(at) { return "file://" + at; }\n'
    + 'const dirOf = (at) => String(at || "").replace(/[^/\\\\]*$/, "");\n'
    + 'const escapeHtml = (s) => String(s);\n'
    // iPhone 版のつなぎの処理は、そのままだと `box` を外から取得するため、関数で囲んで名前を付ける。
    + 'function phonePictures(box) {\n' + phoneGlue + '\n}\n');
global.el = () => box;
global.state = { open: { path: '/notes/試し.md' } };
global.window.amber = { fileBytes: async () => null };

/// 1件ずつ、エンジン（amber-server）に HTML を組み立てさせる。
/// 試験に使うノート。**画像のあるノート**を多めにする。2つのつなぎの処理（`findPictures` と
/// `Paper.swift` の画像を囲む処理）が扱うのは画像のため。
const CASES = [
    '![説明](attachments/あ.png)',
    '![](attachments/あ.png)',
    '![width:200px](attachments/あ.png)',
    '![猫 w:200 h:80%](attachments/あ.png)',
    '本文の前\n\n![説明](attachments/あ.png)\n\n本文のあと',
    '![外の画像](https://example.com/a.png)',
    '# 見出し\n\n段落。\n\n![説明](attachments/あ.png)\n\n- 一つ\n- 二つ',
    '| 朝 | 夕 |\n| --- | --- |\n| 掃除 | 片づけ |\n\n![説明](attachments/あ.png)',
    '```rust\nfn main() {}\n```\n\n![説明](attachments/あ.png)',
    '> 引用\n\n![説明](attachments/あ.png)\n\n---',
    '- [ ] やること\n- [x] やった\n\n![説明](attachments/あ.png)',
];

(async () => {
    for (const md of CASES) {
        const html = (await call('html', { text: md })).ok?.html;
        if (html === undefined) { console.log('✗ HTML を組み立てられません: ' + JSON.stringify(md)); bad += 1; continue; }

        // デスクトップ版の順（`drawRead`）。各ブロックに元の文字を割り当ててから、画像を囲む。
        box.innerHTML = html;
        armPaper(box, md, true);
        findPictures();
        const asWindow = paperToMd(box, '');

        // iPhone 版の順（`Paper.swift` の `window.show`）。デスクトップ版と同じ順。
        box.innerHTML = html;
        for (const img of box.querySelectorAll('img')) {
            const at = img.getAttribute('src') || '';
            if (!/^[a-z]+:/i.test(at)) img.src = 'amber://note/' + at;
        }
        armPaper(box, md, true);
        phonePictures(box);
        const asPhone = paperToMd(box, '');

        if (asWindow !== asPhone) {
            bad += 1;
            console.log('✗ デスクトップ版と iPhone で文字が違います: ' + JSON.stringify(md));
            console.log('   デスクトップ版: ' + JSON.stringify(asWindow));
            console.log('   iPhone: ' + JSON.stringify(asPhone));
        }
    }

    close();
    console.log('');
    if (bad) {
        console.log(CASES.length + ' 件中、' + bad + ' 件ずれています');
        process.exit(1);
    }
    console.log('デスクトップ版と iPhone は、同じ文字に戻ります（' + CASES.length + ' 件）');
})();
