/* 総ざらいの共通部分。デスクトップ版との接続・1項目を実行して確認する `step`・
 * 失敗した項目の一覧の表示をまとめる。`walk.mjs`（すべての項目）と `walk-sync.mjs`（同期の項目のみ）が
 * 同じものを使う。
 *
 *     import { step, run, bad, tally, sleep, ready, report, NOTES } from './walk-harness.mjs';
 *
 * **ウィンドウへ送る文字列の中に、逆引用符と円記号を書かないこと。**
 * 送る文字列はテンプレート文字列の中にあるため、逆引用符を書くとそこでテンプレートが閉じ、
 * 円記号を書くと改行などのエスケープとして解釈されるため。送る文字列の中のコメントにも書けない。
 * 改行が必要な場合は String.fromCharCode(10) を使う。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PORT = process.env.PORT || 9333;
/// 試し場のノートを置いたフォルダのパス（`walk.sh` が環境変数で渡す）。
export const NOTES = process.env.NOTES || '';

/* デスクトップ版との接続 */

const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = tabs.find((x) => x.type === 'page');
if (!page) {
    console.error(`デスクトップ版が見つかりません。ポート ${PORT} で起動しているか確認してください。`);
    process.exit(2);
}
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((go, no) => { ws.onopen = go; ws.onerror = no; });

let id = 0;
const waits = new Map();
/// デスクトップ版が出力したエラー（console の error と assert、および発生した例外）。
let noise = [];
let pausedAt = null;
ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); return; }
    if (m.method === 'Debugger.paused') { if (pausedAt) pausedAt(m.params); return; }
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(m.params.type)) {
        noise.push('console: ' + m.params.args
            .map((a) => a.value ?? a.description ?? '?').join(' ').slice(0, 200));
    }
    if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        noise.push('例外: ' + String(d.exception?.description || d.text).split('\n')[0].slice(0, 200));
    }
};
const send = (method, params) => new Promise((go) => {
    const n = ++id;
    waits.set(n, go);
    ws.send(JSON.stringify({ id: n, method, params }));
});
await send('Runtime.enable');

export const sleep = (ms) => new Promise((go) => setTimeout(go, ms));

/// デスクトップ版の中でスクリプトを1つ実行する。戻り値は、実行結果の値か、失敗した理由である。
///
/// **応答を無期限には待たない。** ダイアログを開く命令を `await` すると、ダイアログを閉じる人が
/// いないため応答が返らず、総ざらいが何も報告せずに止まるため。
/// 待つのをやめた場合は、その項目を失敗として報告する。
export async function run(src) {
    const r = await Promise.race([
        send('Runtime.evaluate', {
            expression: `(async () => { ${src} })()`,
            awaitPromise: true, returnByValue: true, userGesture: true,
        }),
        sleep(Number(process.env.PATIENCE || 8000)).then(() => 'まった'),
    ]);
    if (r === 'まった') {
        // **どこで止まっているかを報告する。** デスクトップ版の JS が実行され続けている場合は 1+1 も返らない。
        // Promise が解決しないだけの場合は 1+1 は返る。2つの場合で直す場所が異なるため、区別して報告する。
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
            // **応答しないデスクトップ版に、残りの項目を実行しても意味が無い。**
            // 1項目ごとに10秒待つと全体で2時間かかるため、**どこで実行が止まっているか**を取得して終了する。
            // 実行され続けている JS も、`Debugger.pause` を送れば次の割り込みで停止できる。
            // **応答しない場合を、すべて「固まっている」と報告しない。**
            //
            // デスクトップ版が外部から強制終了された場合も、応答しない点では固まった場合と区別できない。
            // たとえば、別の作業場のセッション（`~/workspace/crmaine`）は、自分の Electron を起動する前に
            // Electron をまとめて強制終了する。そのため、先にアプリのログで強制終了を確認する。
            const killed = wasKilled();
            if (killed) return { bad: killed, killed: true };
            const where = await whereStuck();
            return { bad: 'デスクトップ版が固まっています（1+1 の結果も返りません）', frozen: true, where };
        }
        return { bad: '応答が返ってきません（デスクトップ版は動いています・' + (busy && busy.result && busy.result.result ? busy.result.result.value : '?') + '）' };
    }
    // **CDP が値の代わりにエラーを返した場合**（画面を描画するプロセスが終了した・作り直された）。
    // ここで扱わないと「返り値が undefined」とだけ報告され、何が起きたかが分からないため。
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
///
/// **強制終了された場合と固まった場合は、応答だけでは区別できない。** どちらも `1+1` が返らない。
/// 区別しないと、原因ではないコードと環境を調べることになるため。
function wasKilled() {
    const at = join(process.env.TMPDIR || '/tmp', 'amber-walk', 'win.log');
    let tail = '';
    try {
        tail = readFileSync(at, 'utf8').slice(-4000);
    } catch {
        return null;
    }
    // 強制終了には、本体のプロセスが終了する場合と、**画面を描画するプロセスだけが終了する場合**の2通りがある。
    // 描画するプロセスだけが終了した場合は本体が動いているため、1つ目の文言はログに出力されない。
    // そのため、2つ目の文言も確認する。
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
    // **操作したあとも、表示画面の内容を Markdown に戻せるかを確認する。**
    // 戻した結果が `null` になったノートは、見た目に変化が無いまま、以降の保存が通知なく止まるため。
    const back = await run(`
        if (!state.open || view === 'write') return 'skip';
        return paperToMd(el('read'), state.head) === null ? '表示画面の内容を Markdown に戻せなくなりました' : 'ok';
    `);
    // **タブのパスと、タブが保存しているノートのパスが一致しているかを確認する。**
    // タブは `t.path` と `t.keep.open.path` の2か所で同じノートを指している。
    // ノートを移した（共有に入れる・外す・フォルダへ移す）ときに片方だけを更新すると、
    // そのタブへ戻ったときに `state.open` が**存在しないパス**になり、以降の保存が通知なく失敗する。
    // 画面には変化が無く、同期が「変わっていません」と表示するまで気づけない。
    // そのため、失敗の原因になった項目で検出できるように、毎項目で確認する。
    const tabsOk = await run(`
        const ずれ = tabs.filter((t) => t.keep && t.keep.open && t.keep.open.path !== t.path);
        if (!ずれ.length) return 'ok';
        return 'タブのパスと、タブが保存しているノートのパスが一致しません: ' + JSON.stringify(ずれ.map((t) => [
            t.path.replace(state.root, ''), t.keep.open.path.replace(state.root, '')]));
    `);
    const why = [];
    if (r.bad) why.push(r.bad);
    if (tabsOk.value && tabsOk.value !== 'ok') why.push(tabsOk.value);
    if (r.frozen) {
        why.push(...(r.where || []));
        bad.push({ name, why });
        report();
    }
    if (said.length) why.push(...said);
    if (back.value && back.value !== 'ok' && back.value !== 'skip') why.push(back.value);
    if (typeof want === 'function') {
        // 確認する関数が渡された場合。速さのように、値そのものではなく
        // 「値が範囲内か」を確認したいときに使う。
        const said2 = want(r.value);
        if (said2 !== true) why.push(String(said2));
    } else if (want !== undefined && r.value !== want) {
        why.push(`返り値が ${JSON.stringify(r.value)} です（期待する値は ${JSON.stringify(want)}）`);
    }
    if (why.length) bad.push({ name, why });
}

/// **報告せずに除外するエラー。** デスクトップ版の不具合ではないもの・試験の環境が原因のもの。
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

/// **デスクトップ版のスクリプトとエンジンが起動するのを待つ。**
/// デスクトップ版が表示された直後は、エンジンの子プロセスがまだ起動していない場合がある。
/// **ノートを読み込めるまで繰り返し確認する。** 1回だけ確認すると、ときどき失敗する検査になるため。
/// そのあと、自動の同期を止める。同期の項目は同期を手動で呼び出すので、自動の同期が動くと件数が変わるため。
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

/// 結果を表示し、デスクトップ版との接続を閉じて終了する。失敗した項目だけを表示し、すべて通った場合は1行だけ表示する。
export function report(times = []) {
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

/// **入力を求める命令には、このスクリプトが応答する。** `await` すると、ダイアログが閉じられるのを
/// 待つため応答が返らない。そのため、命令を呼び出したあとは待たずに、表示されたダイアログに応答する。
/// 応答しないと、その先の処理を一度も実行できないため。
///
/// **応答は1回では足りない場合がある。** 「家族と共有する」はフォルダを作成するかを確認したあと、
/// もう一度**名前**の入力を求める。そのため、最大5回まで応答する。
/// 選択するダイアログの場合は1つ目の候補を押下し、入力するダイアログの場合は文字を入力する。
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
