/* 総ざらいの共通部分。デスクトップ版との接続・1項目の実行と確認（`step`）・結果の表示をまとめる。
 * 送る文字列（コメントを含む）には、逆引用符と円記号を書けない。詳しい説明: docs/source-notes.ja.md */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openPage, noiseOf } from './cdp.mjs';

export const PORT = process.env.PORT || 9333;
/// 試験用のノートを置いたフォルダのパス（`walk.sh` が環境変数で渡す）。
export const NOTES = process.env.NOTES || '';

/* デスクトップ版との接続 */

const ws = await openPage(PORT);

let id = 0;
const waits = new Map();
/// デスクトップ版が出力したエラー（console の error と assert、および発生した例外）。
let noise = [];
let pausedAt = null;
ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); return; }
    if (m.method === 'Debugger.paused') { if (pausedAt) pausedAt(m.params); return; }
    const said = noiseOf(m);
    if (said) noise.push(said);
};
const send = (method, params) => new Promise((go) => {
    const n = ++id;
    waits.set(n, go);
    ws.send(JSON.stringify({ id: n, method, params }));
});
await send('Runtime.enable');

export const sleep = (ms) => new Promise((go) => setTimeout(go, ms));

/// 文字の列を、1文字ずつ本物のキー入力として送る。`every` は文字の間隔（ミリ秒）で、応答は待たない。
/// 改行は Enter として、英数字の無い文字（日本語など）は変換を確定した文字として送る。
export async function strike(text, every = 0) {
    for (const ch of text) {
        const up = ch.toUpperCase();
        if (ch === String.fromCharCode(10) || /[a-z0-9]/.test(ch)) {
            const enter = !/[a-z0-9]/.test(ch);
            const vk = enter ? 13 : up.charCodeAt(0);
            const base = {
                key: enter ? 'Enter' : ch, code: enter ? 'Enter' : (/[0-9]/.test(ch) ? 'Digit' : 'Key') + up,
                windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk,
            };
            const put = enter ? String.fromCharCode(13) : ch;
            send('Input.dispatchKeyEvent', { ...base, type: 'keyDown', text: put, unmodifiedText: put });
            send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
        } else {
            send('Input.insertText', { text: ch });
        }
        if (every) await sleep(every);
    }
    // 送った入力がすべて処理されるまで待つ。
    await send('Runtime.evaluate', { expression: '1', returnByValue: true });
}

/// 日本語の変換中の状態を作る。`text` は、まだ確定していない文字である。
export const compose = (text) => send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
/// 変換を確定する。
export const commit = (text) => send('Input.insertText', { text });

/// デスクトップ版の中でスクリプトを1つ実行し、実行結果の値か、失敗した理由を返す。
/// ダイアログを開く命令を `await` すると応答が返らないため、待つ時間に上限を設け、超えたら失敗とする。
export async function run(src) {
    const r = await Promise.race([
        send('Runtime.evaluate', {
            expression: `(async () => { ${src} })()`,
            awaitPromise: true, returnByValue: true, userGesture: true,
        }),
        sleep(Number(process.env.PATIENCE || 8000)).then(() => 'まった'),
    ]);
    if (r === 'まった') {
        // デスクトップ版の JS が実行され続けているのか、Promise が解決しないだけなのかを、`1+1` の応答で区別する。
        // 実行され続けている場合は `1+1` も返らず、2つの場合で直す場所が異なるためである。
        const alive = await Promise.race([
            send('Runtime.evaluate', { expression: '1+1', returnByValue: true }),
            sleep(2000).then(() => null),
        ]);
        const busy = await Promise.race([
            send('Runtime.evaluate', { expression: 'JSON.stringify({ syncBusy, veil: !el("veil").hidden, ev: !el("evform").hidden, dirty: state.dirty })', returnByValue: true }),
            sleep(2000).then(() => null),
        ]);
        if (!alive) {
            // OS がアプリを一時的に停止しているだけの場合もあるため、10秒待ってからもう一度だけ問い合わせる。
            await sleep(10000);
            const again = await Promise.race([
                send('Runtime.evaluate', { expression: '1+1', returnByValue: true }),
                sleep(3000).then(() => null),
            ]);
            if (again) return { bad: '応答が返ってきません（デスクトップ版は約10秒停止していました）' };
            // 応答しない場合は、強制終了されていないかをログで先に確認し、残りの項目を実行せずに終了する。
            // 強制終了でなければ、JS のどこで実行が止まっているかを取得して報告する。
            const killed = wasKilled();
            if (killed) return { bad: killed, killed: true };
            const where = await whereStuck();
            return { bad: 'デスクトップ版が固まっています（1+1 の結果も返りません）', frozen: true, where };
        }
        return { bad: '応答が返ってきません（デスクトップ版は動いています・' + (busy && busy.result && busy.result.result ? busy.result.result.value : '?') + '）' };
    }
    // CDP が値の代わりにエラーを返した場合（描画するプロセスが終了した・作り直された）を報告する。
    // 報告しないと「返り値が undefined」とだけ表示され、何が起きたかが分からないためである。
    if (r.error) {
        // アプリが強制終了をログに書くのは、CDP がエラーを返したあとになる場合がある。
        // そのため、少し待ってからもう一度ログを確認する。
        const killed = wasKilled() || (await sleep(1500), wasKilled());
        if (killed) return { bad: killed, killed: true };
        return { bad: 'デスクトップ版が値の代わりにエラーを返しました: ' + String(r.error.message || r.error.code) };
    }
    const bad = r.result?.exceptionDetails;
    if (bad) {
        return { bad: String(bad.exception?.description || bad.text).split('\n')[0].slice(0, 300) };
    }
    return { value: r.result?.result?.value };
}

/// デスクトップ版が外部から強制終了されたかを、`walk.sh` が書いているアプリのログの末尾で確認する。
/// 強制終了された場合も固まった場合も `1+1` が返らず、応答だけでは区別できないためである。
function wasKilled() {
    const at = join(process.env.TMPDIR || '/tmp', 'amber-walk', 'win.log');
    let tail = '';
    try {
        tail = readFileSync(at, 'utf8').slice(-4000);
    } catch {
        return null;
    }
    // 本体のプロセスが終了した場合の文言と、描画するプロセスだけが終了した場合の文言の両方を確認する。
    // 描画するプロセスだけが終了した場合は、1つ目の文言がログに出力されないためである。
    const m = /exited with signal (\w+)/.exec(tail)
        || /描く側が消えました: (killed) \(exit (\d+)\)/.exec(tail);
    if (!m) return null;
    return 'デスクトップ版が外部から強制終了されました（' + m[1] + (m[2] ? '・終了コード ' + m[2] : '') + '）。'
        + 'Mac の負荷やコードの不具合が原因ではありません。'
        + 'ほかのセッションが Electron をまとめて終了していないか確認してください'
        + '（`pkill` で終了するプロセスは、amber のパスで絞り込みます）。';
}

/* 1項目を実行して確認する */

export const bad = [];

/// 項目 `name` のスクリプトを実行し、例外が発生しないか・エラーが出力されないか・Markdown に戻せるかを確認する。
///
/// `want` を渡した場合は、返り値が `want` と一致するかも確認する（一致しなければ失敗とする）。
export async function step(name, src, want) {
    noise = [];
    tally.ran += 1;
    const r = await run(src);
    await sleep(Number(process.env.WAIT || 260));
    const said = noise.filter((s) => !QUIET.some((q) => s.includes(q)));
    // 操作したあとも、表示画面の内容を Markdown に戻せるかを確認する。
    // `null` になったノートは、見た目に変化が無いまま、以降の保存が通知なく止まるためである。
    const back = await run(`
        if (!state.open || view === 'write') return 'skip';
        return paperToMd(el('read'), state.head) === null ? '表示画面の内容を Markdown に戻せなくなりました' : 'ok';
    `);
    // タブのパス（`t.path`）と、タブが保存しているノートのパス（`t.keep.open.path`）が一致するかを毎項目で確認する。
    // 片方だけが更新されると、存在しないパスへの保存が通知なく失敗し、原因の項目が後から分からないためである。
    const tabsOk = await run(`
        const ずれ = tabs.filter((t) => t.keep && t.keep.open && t.keep.open.path !== t.path);
        if (!ずれ.length) return 'ok';
        return 'タブのパスと、タブが保存しているノートのパスが一致しません: ' + JSON.stringify(ずれ.map((t) => [
            t.path.replace(state.root, ''), t.keep.open.path.replace(state.root, '')]));
    `);
    const why = [];
    if (r.bad) why.push(r.bad);
    // 確認の処理が例外や時間切れで終わった場合も、失敗とする。値が無いため、値だけを見ると検出できない。
    if (back.bad) why.push('Markdown に戻せるかを確認できません: ' + back.bad);
    if (tabsOk.bad) why.push('タブのパスを確認できません: ' + tabsOk.bad);
    if (tabsOk.value && tabsOk.value !== 'ok') why.push(tabsOk.value);
    if (r.frozen) {
        why.push(...(r.where || []));
        bad.push({ name, why });
        report();
    }
    if (said.length) why.push(...said);
    if (back.value && back.value !== 'ok' && back.value !== 'skip') why.push(back.value);
    if (typeof want === 'function') {
        // 確認する関数が渡された場合は、返り値を関数で判定する。
        // 所要時間のように、値が範囲内かどうかを確認する項目で使う。
        const said2 = want(r.value);
        if (said2 !== true) why.push(String(said2));
    } else if (want !== undefined && r.value !== want) {
        why.push(`返り値が ${JSON.stringify(r.value)} です（期待する値は ${JSON.stringify(want)}）`);
    }
    if (why.length) bad.push({ name, why });
}

/// 報告せずに除外するエラー。デスクトップ版の不具合ではないものと、試験の環境が原因のものを書く。
const QUIET = [
    'Autofill.enable',                 // CDP を接続したときに Chromium が出力する
    'Request Autofill.setAddresses',
    'net::ERR_FILE_NOT_FOUND',         // 試験の保存ディレクトリに置いていない画像
];


/// 固まったデスクトップ版の、現在の呼び出し履歴（先頭から8件）を返す。取得できない場合は理由を1行返す。
async function whereStuck() {
    const got = new Promise((go) => { pausedAt = go; });
    send('Debugger.enable');
    send('Debugger.pause');
    const p = await Promise.race([got, sleep(6000).then(() => null)]);
    pausedAt = null;
    if (!p) return ['（一時停止できませんでした。画面を描画するプロセス自体が応答しません）'];
    const rows = (p.callFrames || []).slice(0, 8).map((f) =>
        (f.functionName || '（無名）') + ' @ ' + String(f.url || '').split('/').pop() + ':' + (f.location.lineNumber + 1));
    send('Debugger.resume');
    return rows.length ? rows : ['（呼び出し履歴が空です）'];
}

/// 実行した項目の件数。失敗した項目は `bad` に入る。
export const tally = { ran: 0 };

/// ノートを読み込めるまで繰り返し確認し、デスクトップ版のスクリプトとエンジンの起動を待つ（依頼 464）。
/// 自動の同期も止める。同期の項目は手動で呼び出すため、自動の同期が動くと件数が変わる。
export async function ready() {
    await step('読み込み直す', `
        // 起動直後は gui/screen/ のスクリプトがまだ評価されていない場合がある（reload is not defined）。
        for (let i = 0; i < 40 && typeof reload !== 'function'; i += 1) {
            await new Promise((g) => setTimeout(g, 250));
        }
        for (let i = 0; i < 20; i += 1) {
            await reload({ quiet: true });
            if (state.notes.length > 0) return true;
            await new Promise((g) => setTimeout(g, 250));
        }
        return 'ノートを1本も読み込めません';
    `, true);
    await step('同期を手動にする', `
        syncAuto = false;
        // 自動の改名も止める。総ざらいは固定のファイル名でノートを操作するため。改名の項目で有効にする。
        nameAuto = false;
        clearTimeout(syncTimer);
        // 起動直後の1回目の同期が実行中の場合は、終わるまで待つ。
        for (let i = 0; i < 80 && syncBusy; i += 1) await new Promise((g) => setTimeout(g, 250));
        return syncBusy ? '実行中の同期が終わりません' : true;`, true);
}

/// `walk.sh` が渡す環境変数のうち、値の無いものがあれば失敗とする。項目を実行せずに合格するのを防ぐためである。
export function needEnv(names) {
    tally.ran += 1;
    const missing = names.filter((n) => !process.env[n]);
    if (missing.length) bad.push({ name: '環境変数がそろっている', why: ['値がありません: ' + missing.join('・')] });
}

/// 結果を表示し、デスクトップ版との接続を閉じて終了する。失敗した項目だけを表示し、すべて通った場合は1行だけ表示する。
/// `least` は実行する件数の下限である。下回った場合は、実行していない項目があるため失敗とする。
export function report(times = [], least = 0) {
    if (tally.ran < least) {
        bad.push({ name: '実行した件数', why: [`${tally.ran} 件しか実行していません（下限は ${least} 件）`] });
    }
    console.log('');
    if (times.length) {
        console.log('大きいノート（一万二千行）で測ったもの:');
        for (const t of times) console.log('  ' + t);
        console.log('');
    }
    if (!bad.length) {
        console.log(`${tally.ran} 件を実行し、失敗した項目はありません。`);
        ws.close();
        process.exit(0);
    }
    console.log(`${tally.ran} 件を実行し、${bad.length} 件が失敗しました。`);
    console.log('');
    for (const b of bad) {
        console.log('✗ ' + b.name);
        for (const w of b.why) console.log('   ' + w);
    }
    ws.close();
    process.exit(1);
}

/// ウィンドウの中で、保存ディレクトリの下のファイルのパスを作る式を返す。
export const path = (n) => `state.root + '/${n}'`;

/// 入力を求める命令を呼び出し、表示されたダイアログに自動で応答する。`await` すると応答が返らないため、待たずに進む。
/// 「家族と共有する」のように続けて入力を求める命令があるため、最大5回まで応答する。
export const answering = (call, then) => `
    ${call}
    for (let i = 0; i < 5; i += 1) {
        await new Promise((g) => setTimeout(g, 450));
        if (el('veil').hidden) break;
        const first = document.querySelector('#veil #sheet .items .it');
        if (first) { first.click(); continue; }
        const box = document.querySelector('#veil input');
        closeSheet(box && box.value ? box.value : '試し');
    }
    await new Promise((g) => setTimeout(g, 900));
    ${then}`;
