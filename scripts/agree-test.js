#!/usr/bin/env node
/* デスクトップ版と iPhone 版が、同じノートを同じ文字に戻すかを確認する試験（依頼 427）。
 * 実行方法は `node scripts/agree-test.js` である。詳しい説明: docs/source-notes.ja.md */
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

/// iPhone 版で、画像を囲む処理。`Paper.swift` の中の `window.show` から、画像を囲む部分だけを切り出す。
const swift = fs.readFileSync(path.join(ROOT, 'ios', 'Cian', 'Paper.swift'), 'utf8');
const phoneFrom = swift.indexOf("for (const img of box.querySelectorAll('img')) {\n        const alt");
if (phoneFrom < 0) {
    console.error('ios/Cian/Paper.swift から画像を囲む処理を切り出せません');
    process.exit(2);
}
const phoneTo = swift.indexOf('\n      }\n', phoneFrom);
const phoneGlue = swift.slice(phoneFrom, phoneTo + 9);
const pageFrom = swift.indexOf('static let page');
if (phoneTo < 0 || pageFrom < 0) {
    console.error('ios/Cian/Paper.swift から、画像を囲む処理の終わりか `static let page` を見つけられません');
    process.exit(2);
}

/* 1. 関数の名前が重複していないか */

let bad = 0;
const names = [...slice.matchAll(/^function ([A-Za-z_$][\w$]*)\s*\(/gm)].map((m) => m[1]);
// iPhone 版の中の JS すべて（Swift の `page` の中身）。
const phoneJs = swift.slice(pageFrom);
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

/// 比べるノートの一覧。端末で処理が分かれるのは画像を囲む部分のため、画像のあるノートを多めにする。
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
        // 両方で同じ文字が消えた場合も一致するため、元のノートの文字とも比べる。末尾の改行の数は比べない。
        if (String(asWindow).trimEnd() !== md) {
            bad += 1;
            console.log('✗ 元のノートの文字に戻りません: ' + JSON.stringify(md));
            console.log('   戻した文字: ' + JSON.stringify(asWindow));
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
