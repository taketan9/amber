#!/usr/bin/env node
/* 総ざらいのうち、**同期の項目だけ**をまとめたもの。偽の Drive（`fake-drive.js`）を同期先にして、
 * アップロード・ダウンロード・競合の統合・競合の選択ボタン・削除を順に操作する。
 *
 *     scripts/walk.sh walk-sync   # 試験のフォルダを作成し、偽の Drive とデスクトップ版を起動して、このスクリプトだけを実行する
 *
 * `walk.mjs` からも同じ関数を呼び出す（総ざらいの二十の三）。
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { step, bad, tally, ready, report, NOTES } from './walk-harness.mjs';

/* 二十の三。**同期：偽の Drive とのアップロード・ダウンロード**（依頼 489〜）
 *
 * デスクトップ版は `AMBER_DRIVE_URL` で偽の Drive に接続し、サインイン済みの状態で動く。
 * 相手の端末（太郎の iPhone）の操作は、このスクリプトが偽の Drive に直接送る（`/_put` `/_trash`）。
 */
const DRIVE = process.env.DRIVE || '';
const drive = async (p, body) => {
    const r = await fetch(DRIVE + p, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
    return r.json();
};
export async function syncWalk() {
    if (!DRIVE) return;
    await drive('/_reset', {});
    await syncUpDown();
    await syncEdits();
    await syncStatus();
    await syncRenames();
}

/// アップロード・ダウンロード（ノートと画像）と、相手の端末が置いたノート。
async function syncUpDown() {
    await step('同期：サインイン済みに見える', `
        await loadSync();
        return syncAccount.signedIn ? true : 'サインインしていないことになっています';`, true);
    await step('同期：一度目でこちらのノートがぜんぶ上がる', `
        const r = await syncNow('手');
        if (!r) return '同期が実行されませんでした（' + JSON.stringify({ signed: syncAccount.signedIn, busy: syncBusy, root: !!state.root }) + '）';
        if (r.trouble.length) return '同期の問題: ' + r.trouble[0];
        const notes = state.notes.filter((n) => !n.guest).length;
        // 画像もアップロードされる（依頼 497）ため、アップロードの件数はノートの数より多い。
        return r.up >= notes ? true : r.up + ' 本しかアップロードされません（期待する値は ' + notes + ' 本）';`, true);
    tally.ran += 1;
    {
        const there = await drive('/_list');
        const rels = there.map((f) => f.appProperties.rel);
        if (!rels.includes('よくばり.md') || !rels.includes('仕事/段取り.md')) {
            bad.push({ name: '同期：向こうに同じパスで並ぶ', why: ['Drive 側の一覧: ' + rels.slice(0, 8).join(' / ')] });
        }
        if (!rels.includes('attachments/amber.png')) bad.push({ name: '同期：画像もアップロードされる', why: ['Drive 側の一覧に attachments/amber.png がありません'] });
        const pic = await drive('/_get?rel=' + encodeURIComponent('attachments/amber.png'));
        if (NOTES) {
            try {
                const mine = readFileSync(NOTES + '/attachments/amber.png').toString('base64');
                if (pic.b64 !== mine) bad.push({ name: '同期：画像は bytes のままアップロードされる', why: ['Drive 側の bytes が異なります（' + String(pic.b64 || '').length + ' / ' + mine.length + '）'] });
            } catch (e) { bad.push({ name: '同期：画像は bytes のままアップロードされる', why: [e.message] }); }
        }
        const one = await drive('/_get?rel=買い物.md');
        if (!one.text || !one.text.includes('- 牛乳')) bad.push({ name: '同期：Drive 側の内容がこちらと同じ', why: [String(JSON.stringify(one.text)).slice(0, 120)] });
    }
    await step('同期の様子：運んだ直後は色つきの列に「アップロードN本」', `
        const box = el('syncsay');
        if (box.hidden) return '同期の状態の行が表示されていません';
        if (!box.classList.contains('good')) return '色が ' + box.className + ' です';
        const t = box.textContent;
        if (!t.includes('同期しました') || !/アップロード\\d+件/.test(t)) return JSON.stringify(t);
        if (/上げ|下ろ|運/.test(t)) return '内部で使う言葉が表示されています: ' + t;
        return true;`, true);
    await step('同期の様子：数秒で一行に縮み、最終の時刻とメールアドレスが出る', `
        for (let i = 0; i < 40 && !el('syncsay').hidden; i += 1) await new Promise((g) => setTimeout(g, 250));
        if (!el('syncsay').hidden) return '同期の状態の行が消えません';
        const m = el('syncmark');
        if (m.hidden) return '1行の表示が出ていません';
        const t = m.textContent;
        return t.includes('同期しています') && t.includes('最終') && t.includes('@') ? true : JSON.stringify(t);`, true);
    await step('同期：二度目は何も運ばない', `
        const r = await syncNow('手');
        return r && r.up === 0 && r.down === 0 && r.clash === 0 ? true : JSON.stringify(r);`, true);

    // 相手の端末が画像を1つ置いた場合に、こちらへ bytes のままダウンロードされることを確認する（依頼 497）。
    const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    await drive('/_put', { rel: 'attachments/太郎の絵.png', b64: PNG1, by: '太郎の iPhone' });
    await step('同期：向こうが置いた画像が、こちらに bytes のままダウンロードされる', `
        const r = await syncNow('手');
        return r && r.down === 1 && !r.trouble.length ? true : JSON.stringify(r);`, true);
    if (NOTES) {
        tally.ran += 1;
        try {
            const got = readFileSync(NOTES + '/attachments/太郎の絵.png').toString('base64');
            if (got !== PNG1) bad.push({ name: '同期：ダウンロードした画像の bytes', why: ['異なります'] });
        } catch (e) { bad.push({ name: '同期：ダウンロードした画像の bytes', why: [e.message] }); }
    }

    // 相手の端末がノートを1本置いた場合。
    await drive('/_put', { rel: '太郎から.md', text: '---\ncreated: 2026-09-11\n---\n\n# 太郎から\n\niPhone で書いた。\n', by: '太郎の iPhone' });
    await step('同期：向こうが置いたノートが、こちらに来る', `
        const r = await syncNow('手');
        if (!r || r.down !== 1) return JSON.stringify(r);
        await new Promise((g) => setTimeout(g, 600));
        const n = state.notes.find((x) => x.title === '太郎から');
        return n ? true : 'ノートの一覧に表示されません';`, true);
    if (NOTES) {
        tally.ran += 1;
        try {
            const got = readFileSync(NOTES + '/太郎から.md', 'utf8');
            if (!got.includes('iPhone で書いた。')) bad.push({ name: '同期：ファイルにも同じ文字', why: [JSON.stringify(got.slice(0, 120))] });
        } catch (e) { bad.push({ name: '同期：ファイルにも同じ文字', why: [e.message] }); }
    }
}

/// 両方の端末での修正・競合の統合と選択ボタン。
async function syncEdits() {
    // 相手の端末がノートを修正した場合（こちらは修正していない）。
    await drive('/_put', { rel: '太郎から.md', text: '---\ncreated: 2026-09-11\n---\n\n# 太郎から\n\niPhone で書いた。\n\n直した。\n', by: '太郎の iPhone' });
    await step('同期：向こうが直したぶんが、確認なしでダウンロードされる', `
        const r = await syncNow('手');
        if (!r || r.down !== 1 || r.clash !== 0) return JSON.stringify(r);
        const got = await ask('read', { path: state.root + '/太郎から.md' });
        return got.text.includes('直した。') ? true : '古い内容のままです';`, true);

    // こちらで修正した場合に、Drive へアップロードされることを確認する。
    await step('同期：こちらで直すと、向こうに上がる', `
        await openNote(state.root + '/買い物.md');
        await new Promise((g) => setTimeout(g, 300));
        // 総ざらいの途中では、ノートを開く際に、前のノートの入力途中の内容が保存される場合がある。
        // そのため、先にその分を同期しておき、この項目でアップロードされるノートを1本だけにする。
        clearTimeout(syncTimer);
        await syncNow('手');
        setView('write');
        await new Promise((g) => setTimeout(g, 200));
        // エディタの文字列は末尾に改行を持たない（front matter を切り離す際に削除されるため）。
        const nl = String.fromCharCode(10);
        const v = editor.getValue();
        loading = true;
        editor.setValue(v + (v.endsWith(nl) ? '' : nl) + '- 卵' + nl);
        loading = false;
        readStale();   // 入力した場合と同じ扱いにする。表示画面の内容は、もう現在の文字列と一致しないため
        state.dirty = true;
        await save();
        clearTimeout(syncTimer);
        const r = await syncNow('手');
        return r && r.up === 1 && r.clash === 0 ? true : JSON.stringify(r);`, true);
    tally.ran += 1;
    {
        const one = await drive('/_get?rel=買い物.md');
        if (!one.text || !one.text.includes('- 卵')) bad.push({ name: '同期：Drive にアップロードされた内容', why: [String(JSON.stringify(one.text)).slice(0, 160)] });
    }

    // 同じ行を両方で修正した場合に、両方を残して統合し、競合の選択ボタンを表示することを確認する。
    {
        const one = await drive('/_get?rel=買い物.md');
        await drive('/_put', { rel: '買い物.md', text: String(one.text || '').replace('- 卵', '- 卵（向こうは六個）'), by: '太郎の iPhone' });
    }
    await step('同期：同じ行を両方で直すと、両方の行が残り、選択画面が表示される', `
        loading = true;
        editor.setValue(editor.getValue().replace('- 卵', '- 卵（こちらは十個）'));
        loading = false;
        readStale();   // 入力した場合と同じ扱いにする。表示画面の内容は、もう現在の文字列と一致しないため
        state.dirty = true;
        await save();
        clearTimeout(syncTimer);
        const r = await syncNow('手');
        if (!r || r.clash !== 1) return JSON.stringify(r);
        await new Promise((g) => setTimeout(g, 1200));
        const text = whole();
        if (!text.includes('十個') || !text.includes('六個')) return '両方の内容が残っていません: ' + JSON.stringify(text.slice(-80));
        if (!incoming || !incoming.spots || incoming.spots.length !== 1) return '競合した箇所が ' + JSON.stringify(incoming && incoming.spots) + ' です';
        if (incoming.who !== '太郎の iPhone') return '相手の名前が ' + incoming.who + ' です';
        if (el('band').hidden || !el('band').textContent.includes('太郎の iPhone')) return 'お知らせ欄に相手の名前が表示されません: ' + el('band').textContent;
        return true;`, true);
    tally.ran += 1;
    {
        const one = await drive('/_get?rel=買い物.md');
        if (!one.text || !one.text.includes('十個') || !one.text.includes('六個')) {
            bad.push({ name: '同期：統合した内容が Drive にもアップロードされる', why: [String(JSON.stringify(one.text)).slice(0, 160)] });
        }
    }
    await step('同期：「この端末の変更を反映する」を選択すると、同期先にもアップロードされる', `
        setView('read');
        await new Promise((g) => setTimeout(g, 600));
        const g = el('read').querySelector('.gadget');
        if (!g) {
            const rows = rowsOf(whole());
            const sp = incoming && incoming.spots && incoming.spots[0];
            const at = sp ? spotAt(rows, sp) : -2;
            return '競合の選択ボタンが表示されていません: ' + JSON.stringify({ view, sp, at, block: at >= 0 ? !!blockOfLine(el('read'), at) : null,
                lines: [...el('read').children].map((b) => b.tagName + ':' + b.dataset.line + '+' + (b.dataset.span || 1)).slice(0, 12) });
        }
        g.querySelector('button[data-w="ours"]').click();
        await new Promise((g) => setTimeout(g, 1200));
        clearTimeout(syncTimer);
        const r = await syncNow('手');
        if (!r || r.up !== 1) return JSON.stringify(r);
        const text = whole();
        return text.includes('十個') && !text.includes('六個') ? true : JSON.stringify(text.slice(-80));`, true);
    tally.ran += 1;
    {
        const one = await drive('/_get?rel=買い物.md');
        if (!one.text || one.text.includes('六個') || !one.text.includes('十個')) {
            bad.push({ name: '同期：選択したあとの内容が Drive にも反映される', why: [String(JSON.stringify(one.text)).slice(0, 160)] });
        }
    }
}

/// 接続できない場合の表示・サインインの前の表示・手元での改名と移動。
async function syncStatus() {
    // 接続できない場合は、赤い行と「接続確認する」が表示される。接続できる状態で押下すると、表示が元に戻る。
    await drive('/_break', { on: true });
    await step('同期の様子：繋がらないと赤い列に「接続確認する」', `
        const r = await syncNow('手');
        if (!r || !r.trouble.length) return '同期の問題として報告されません: ' + JSON.stringify(r);
        const box = el('syncsay');
        if (box.hidden || !box.classList.contains('bad')) return '赤い行が表示されていません: ' + box.className;
        const t = box.textContent;
        if (!t.includes('同期できません') || !t.includes('インターネットに繋がっていないようです')) return JSON.stringify(t);
        const b = box.querySelector('button');
        return b && b.textContent === '接続確認する' ? true : 'ボタンが ' + (b && b.textContent) + ' です';`, true);
    await drive('/_break', { on: false });
    await step('同期の様子：「接続確認する」を押すと、繋がっていれば直る', `
        el('syncsay').querySelector('button').click();
        for (let i = 0; i < 40 && (syncBusy || !el('syncsay').hidden); i += 1) await new Promise((g) => setTimeout(g, 250));
        if (!el('syncsay').hidden) return '赤い行が残っています: ' + el('syncsay').textContent;
        const t = el('syncmark').textContent;
        return t.includes('同期しています') ? true : JSON.stringify(t);`, true);

    // サインインする前の表示を確認する。このデスクトップ版はサインイン済みのため、状態の変数だけを書き換えて表示する。
    await step('同期の様子：始める前は「まだ同期していません」の列と二つのボタン', `
        const was = syncAccount;
        syncAccount = { signedIn: false };
        drawSyncState();
        const box = el('syncsay');
        const bs = [...box.querySelectorAll('button')].map((b) => b.textContent);
        const t = box.textContent;
        let out = true;
        if (box.hidden || !box.classList.contains('before')) out = '同期の状態の行が表示されていません: ' + box.className;
        else if (!t.includes('まだ同期していません')) out = JSON.stringify(t);
        else if (bs.join('/') !== '同期をはじめる/あとで') out = 'ボタンが ' + bs.join('/') + ' です';
        else {
            box.querySelectorAll('button')[1].click();
            if (!box.hidden) out = '「あとで」を押下しても行が消えません';
            else if (!el('syncmark').textContent.includes('同期していません')) out = '1行の表示が ' + el('syncmark').textContent + ' です';
        }
        syncAccount = was;
        syncLater = false;
        drawSyncState();
        return out;`, true);

    // こちらで改名すると、Drive 側のファイルも改名される（ID は変わらない・依頼 492）。
    await step('同期：こちらでタイトルを直すと、向こうのファイル名も変わる', `
        nameAuto = true;
        try {
            await openNote(state.root + '/買い物.md');
            el('title').textContent = '買いもの';
            await titleDone(true);
            if (!state.open.path.endsWith('/買いもの.md')) return 'パスが ' + state.open.path;
            clearTimeout(syncTimer);
            const r = await syncNow('手');
            return r && r.moved === 1 ? true : JSON.stringify(r);
        } finally { nameAuto = false; }`, true);
    tally.ran += 1;
    {
        const there = await drive('/_list');
        const rels = there.map((f) => f.appProperties.rel);
        if (!rels.includes('買いもの.md') || rels.includes('買い物.md')) bad.push({ name: '同期：向こうも新しい名前', why: ['Drive 側: ' + rels.join(' / ')] });
        const one = await drive('/_get?rel=買いもの.md');
        if (!one.text || !one.text.includes('十個')) bad.push({ name: '同期：改名しても中身は同じ', why: [String(JSON.stringify(one.text)).slice(0, 120)] });
    }
    await step('同期：タイトルを戻すと、向こうも戻る', `
        nameAuto = true;
        try {
            el('title').textContent = '買い物';
            await titleDone(true);
            clearTimeout(syncTimer);
            const r = await syncNow('手');
            return r && r.moved === 1 ? true : JSON.stringify(r);
        } finally { nameAuto = false; }`, true);

    // フォルダへ移すと、Drive 側も同じ ID のままパスが変わる（依頼 496）。
    await step('同期：フォルダへ移すと、同期先でも同じ ID のままパスが変わる', `
        // 総ざらいの途中では、このノートが別のフォルダにある場合や、買い物.3.md という名前の場合がある
        // （同じタイトルのノートが増えると番号が加算されるため）。そのため、開いているノート（タイトルが 買い物）を使う。
        const note = state.open;
        if (!note || note.title !== '買い物') return '買い物のノートが開いていません: ' + (note && note.title);
        const rel0 = note.path.slice(state.root.length + 1);
        const before = (await window.amber.driveList()).find((x) => x.rel === rel0);
        if (!before) return '向こうに ' + rel0 + ' がありません';
        const r0 = await ask('move', { path: note.path, dir: state.root + '/家族', root: state.root });
        await reload({ quiet: true });
        clearTimeout(syncTimer);
        const r = await syncNow('手');
        if (!r || r.moved !== 1 || r.gone !== 0 || r.up !== 0) return JSON.stringify(r);
        const name = note.path.split('/').pop();
        const after = (await window.amber.driveList()).find((x) => x.rel === '家族/' + name);
        if (!after || after.id !== before.id) return 'Drive 側のパスか ID が異なります: ' + JSON.stringify(after);
        // ノートを元のフォルダへ戻す。
        await ask('move', { path: r0.path, dir: note.path.slice(0, note.path.lastIndexOf('/')), root: state.root });
        await reload({ quiet: true });
        const r2 = await syncNow('手');
        return r2 && r2.moved === 1 ? true : JSON.stringify(r2);`, true);
}

/// 相手の端末での改名と削除・手元での削除・受け取った共有フォルダ。
async function syncRenames() {
    // 相手の端末で改名すると、こちらのファイルも改名される。
    await drive('/_move', { rel: '太郎から.md', to: '太郎のメモ.md' });
    await drive('/_put', { rel: '太郎のメモ.md', text: '---\ncreated: 2026-09-11\n---\n\n# 太郎のメモ\n\niPhone で書いた。\n\n直した。\n', by: '太郎の iPhone' });
    await step('同期：向こうで名前が変わると、こちらのファイルも変わる', `
        const r = await syncNow('手');
        if (!r || r.moved !== 1 || r.down !== 1) return JSON.stringify(r);
        await new Promise((g) => setTimeout(g, 600));
        if (state.notes.some((x) => x.path.endsWith('/太郎から.md'))) return '古い名前が残っています';
        const n = state.notes.find((x) => x.path.endsWith('/太郎のメモ.md'));
        return n && n.title === '太郎のメモ' ? true : '新しい名前のノートがありません';`, true);
    if (NOTES) {
        tally.ran += 1;
        try {
            const got = readFileSync(NOTES + '/太郎のメモ.md', 'utf8');
            if (!got.includes('# 太郎のメモ')) bad.push({ name: '同期：改名したファイルに新しい文字', why: [JSON.stringify(got.slice(0, 80))] });
        } catch (e) { bad.push({ name: '同期：改名したファイルに新しい文字', why: [e.message] }); }
    }

    // 相手の端末で削除すると、こちらのノートはゴミ箱へ移る。
    await drive('/_trash', { rel: '太郎のメモ.md' });
    await step('同期：向こうで消したノートは、こちらでもゴミ箱へ', `
        const r = await syncNow('手');
        if (!r || r.gone !== 1) return JSON.stringify(r);
        await new Promise((g) => setTimeout(g, 600));
        return state.notes.some((x) => x.title === '太郎のメモ') ? 'ノートの一覧に残っています' : true;`, true);

    // こちらで削除すると、Drive 側もゴミ箱へ移る。
    await step('同期：こちらで消したノートは、向こうでもゴミ箱へ', `
        const n = state.notes.find((x) => x.title === 'からっぽ');
        if (!n) return '「からっぽ」がありません';
        await ask('delete', { path: n.path });
        await reload({ quiet: true });
        const r = await syncNow('手');
        return r && r.gone === 1 ? true : JSON.stringify(r);`, true);
    tally.ran += 1;
    {
        const there = await drive('/_list');
        if (there.some((f) => f.appProperties.rel === 'からっぽ.md')) bad.push({ name: '同期：向こうからも消える', why: ['Drive 側に残っています'] });
    }

    // 受け取る側の共有フォルダ（RQ-F-SYN-23）。花子が共有フォルダを作り、こちらを招待した。
    const share = await drive('/_share', { rel: '花子の共有' });
    await drive('/_put', { rel: '花子の共有/おつかい.md', text: '# おつかい\n\n- 卵\n', others: true, parent: share.id, by: '花子の iPhone' });
    await step('共有の受け取り：花子の共有フォルダが、左の列の共有に表示される', `
        const r = await syncNow('手');
        if (!r || r.trouble.length) return JSON.stringify(r);
        await reload({ quiet: true });
        const sh = state.shares.find((x) => x.at === state.root + '/花子の共有');
        if (!sh || !sh.received) return '受け取った共有フォルダがありません: ' + JSON.stringify(state.shares);
        const n = state.notes.find((x) => x.path === state.root + '/花子の共有/おつかい.md');
        return n && n.received && n.shared ? true : 'ノートがありません';`, true);
    await step('共有の受け取り：受け取ったノートには「移動」と「共有をやめる」を表示しない', `
        await openNote(state.root + '/花子の共有/おつかい.md');
        const ids = CMDS.filter((c) => c.menu && canRun(c)).map((c) => c.id);
        if (ids.includes('move') || ids.includes('toshare')) return '表示されています: ' + ids.join(',');
        try { await ask('move', { path: state.open.path, dir: state.root }); return '自分のフォルダへ移動できました'; }
        catch (e) { return String(e.message || e).includes('移動できません') ? true : String(e); }`, true);
    await step('共有の受け取り：共有フォルダに書いたノートは、相手のフォルダへ届き、自分の同期には入らない', `
        await ask('write', { path: state.root + '/花子の共有/返事.md', text: '# 返事\\n\\n了解\\n', force: true });
        const r = await syncNow('手');
        if (!r || r.up !== 1 || r.trouble.length) return JSON.stringify(r);
        const again = await syncNow('手');
        return again && again.up === 0 && again.down === 0 ? true : '二度目も転送しています: ' + JSON.stringify(again);`, true);
    tally.ran += 1;
    {
        const there = (await drive('/_list')).filter((f) => String(f.appProperties.rel || '').startsWith('花子の共有/'));
        const reply = there.find((f) => f.appProperties.rel === '花子の共有/返事.md');
        if (!reply || reply.parents[0] !== share.id) bad.push({ name: '共有の受け取り：返事は花子のフォルダにある', why: [JSON.stringify(there.map((f) => [f.appProperties.rel, f.parents]))] });
        if (there.some((f) => f.parents[0] !== share.id && f.mimeType !== 'application/vnd.google-apps.folder')) bad.push({ name: '共有の受け取り：自分の Drive に複製しない', why: [JSON.stringify(there.map((f) => [f.appProperties.rel, f.parents]))] });
    }
    // 後の項目の件数を変えないため、受け取ったフォルダを片付ける（相手が共有をやめた形にする）。
    await drive('/_trash', { rel: '花子の共有' });
    await step('共有の受け取り：片付け', `
        await window.amber.trash(state.root + '/花子の共有');
        await reload({ quiet: true });
        return state.notes.some((x) => x.path.includes('/花子の共有/')) ? '残っています' : true;`, true);
}


if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    await ready();
    await syncWalk();
    report();
}
