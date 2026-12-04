#!/usr/bin/env node
/* Google Drive のサインイン（`gui/drive.js`）を、**Google に接続せずに**最後まで実行する試験。
 *
 *     node scripts/drive-test.js
 *
 * 試験用の Google のサーバー（トークンを交換する URL・アカウントを返す URL）を手元で起動し、
 * 「ブラウザで開く」の代わりに、試験がリダイレクト先へ直接アクセスする。確認するのは次の5つ:
 *
 *   1. リダイレクトに `state` が付いていて、違う `state` は受け付けないこと
 *   2. トークンの交換に **PKCE の検証用の値（code_verifier）** が付いていること
 *   3. トークンが保存され、期限が切れたら refresh で利用者に知らせずに更新されること
 *   4. サインアウトするとトークンが削除され、取り消しの URL が呼ばれること
 *   5. トークンの復号・更新、クライアント シークレットの読み込みに失敗した場合は、理由が残ること
 *      （「サインインしていない」場合と区別できること）
 */
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDrive, pkce, CAL_SCOPE } = require('../gui/drive');
const { createCal, shareUrl, SETTINGS_URL } = require('../gui/gcal');

let bad = 0;
const ok = (yes, what, got) => {
    console.log((yes ? '  ✓ ' : '  ✗ ') + what);
    if (!yes) { bad++; if (got !== undefined) console.log('      ' + JSON.stringify(got)); }
};

(async () => {
    // 試験用の Google のサーバー
    const seen = { token: [], revoke: [], about: 0, cals: new Map(), made: 0 };
    let expiresIn = 3600;
    const fake = http.createServer(async (req, res) => {
        let body = '';
        for await (const c of req) body += c;
        if (req.url.startsWith('/token')) {
            const form = Object.fromEntries(new URLSearchParams(body));
            seen.token.push(form);
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ access_token: 'acc-' + seen.token.length, refresh_token: form.grant_type === 'authorization_code' ? 'ref-1' : undefined, expires_in: expiresIn, scope: 'drive.file' }));
        } else if (req.url.startsWith('/revoke')) {
            seen.revoke.push(new URL(req.url, 'http://x').searchParams.get('token'));
            res.writeHead(200); res.end('{}');
        } else if (req.url.startsWith('/about')) {
            seen.about++;
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ user: { displayName: '試し 太郎', emailAddress: 'taro@example.com' } }));
        } else if (req.url.startsWith('/cal/calendars')) {
            const id = decodeURIComponent(req.url.slice('/cal/calendars'.length).replace(/^\//, ''));
            if (req.method === 'POST') {
                const made = JSON.parse(body || '{}');
                const newId = 'c' + (++seen.made) + '@group.calendar.google.com';
                seen.cals.set(newId, { id: newId, summary: made.summary || '', timeZone: made.timeZone || '' });
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify(seen.cals.get(newId)));
            } else if (req.method === 'DELETE') {
                if (!seen.cals.has(id)) {
                    res.writeHead(404, { 'content-type': 'application/json' });
                    res.end('{"error":{"message":"Not Found"}}'); return;
                }
                seen.cals.delete(id);
                res.writeHead(204); res.end();
            } else if (req.method === 'PATCH') {
                const c = seen.cals.get(id);
                if (!c) { res.writeHead(404); res.end('{"error":{"message":"Not Found"}}'); return; }
                c.summary = JSON.parse(body || '{}').summary || c.summary;
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify(c));
            } else {
                const c = seen.cals.get(id);
                if (!c) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":{"message":"Not Found"}}'); return; }
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify(c));
            }
        } else { res.writeHead(404); res.end(); }
    });
    await new Promise((go) => fake.listen(0, '127.0.0.1', go));
    const at = 'http://127.0.0.1:' + fake.address().port;

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amber-drive-'));
    const vault = { dir, encrypt: (t) => Buffer.from('v1:' + t), decrypt: (b) => String(b).slice(3) };
    let lastAuth = null;
    let page = null;
    /// ブラウザの代わり。許可の画面の URL を受け取り、リダイレクト先へ直接アクセスする。
    /// **応答を待たない**（実際のブラウザも amber とは別のプロセスのため）。リダイレクト先の応答は、
    /// トークンの交換が済んでから返る。
    const open = async (url) => {
        lastAuth = new URL(url);
        const back = new URL(lastAuth.searchParams.get('redirect_uri'));
        back.searchParams.set('code', 'the-code');
        back.searchParams.set('state', lastAuth.searchParams.get('state'));
        page = fetch(back).then((r) => r.text());
    };
    const drive = createDrive({ open, vault, tokenUrl: at + '/token', revokeUrl: at + '/revoke', aboutUrl: at + '/about', authUrl: at + '/auth' });

    console.log('サインイン');
    const got = await drive.signIn();
    ok(got.ok === true, 'サインインできる', got);
    ok((await page).includes('サインインできました'), 'ブラウザには、交換が済んでから「できました」が1回表示される');
    ok(lastAuth.searchParams.get('code_challenge_method') === 'S256', '許可の URL に PKCE のハッシュ値（code_challenge）が付く');
    ok(lastAuth.searchParams.get('access_type') === 'offline' && lastAuth.searchParams.get('prompt') === 'consent', 'refresh トークンを受け取るパラメータが付く');
    ok(lastAuth.searchParams.get('scope') === 'https://www.googleapis.com/auth/drive.file', 'スコープは drive.file だけ');
    const ex = seen.token[0] || {};
    ok(ex.grant_type === 'authorization_code' && ex.code === 'the-code', 'リダイレクトで受け取った code でトークンを交換する', ex);
    ok(typeof ex.code_verifier === 'string' && ex.code_verifier.length >= 43, '交換に PKCE の検証用の値が付く', ex.code_verifier);
    ok(!('client_secret' in ex), 'クライアントシークレットが設定されていなければ、送らない');
    ok(got.who && got.who.email === 'taro@example.com', 'サインインしたアカウントが分かる', got.who);
    ok(fs.existsSync(drive.tokenFile), 'トークンが保存される');
    ok(String(fs.readFileSync(drive.tokenFile)).startsWith('v1:'), 'トークンは暗号化してから保存される');
    const acct = drive.account();
    ok(acct.signedIn && acct.who.email === 'taro@example.com', 'サインインの状態を問い合わせられる', acct);

    console.log('トークン');
    ok(await drive.token() === 'acc-1', '期限が切れていなければ、そのまま使う');
    // 期限切れのトークンに書き換えて、利用者に知らせずに更新されるかを確認する。
    const kept = JSON.parse(vault.decrypt(fs.readFileSync(drive.tokenFile)));
    kept.until = Date.now() - 1000;
    fs.writeFileSync(drive.tokenFile, vault.encrypt(JSON.stringify(kept)));
    const fresh = await drive.token();
    ok(fresh === 'acc-2', '期限が切れていたら refresh で更新される', fresh);
    ok(seen.token[1] && seen.token[1].grant_type === 'refresh_token' && seen.token[1].refresh_token === 'ref-1', 'refresh のリクエストの形', seen.token[1]);

    console.log('違う state は受け付けない');
    {
        let bogusPage = null;
        const bogus = async (url) => {
            const u = new URL(url);
            const back = new URL(u.searchParams.get('redirect_uri'));
            back.searchParams.set('code', 'x');
            back.searchParams.set('state', 'wrong');
            bogusPage = fetch(back).then((r) => r.text());
        };
        const d2 = createDrive({ open: bogus, vault: { ...vault, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'amber-drive2-')) }, tokenUrl: at + '/token', patience: 2000 });
        const r = await d2.signIn();
        ok(!!r.error, '受け付けずにエラーを返す', r);
        ok((await bogusPage).includes('できませんでした'), 'ブラウザにも「できませんでした」と表示される');
    }

    console.log('サインアウト');
    const out = await drive.signOut();
    ok(out.ok === true && !fs.existsSync(drive.tokenFile), 'トークンが削除される');
    ok(seen.revoke.length === 1 && seen.revoke[0] === 'ref-1', 'Google 側の許可も取り消す（refresh トークンで）', seen.revoke);
    ok(drive.account().signedIn === false, 'サインアウトしたあとの状態');

    console.log('PKCE');
    const p1 = pkce(); const p2 = pkce();
    ok(p1.verifier !== p2.verifier, '検証用の値は毎回違う');
    ok(/^[A-Za-z0-9_-]{43,}$/.test(p1.verifier) && /^[A-Za-z0-9_-]{43}$/.test(p1.challenge), 'base64url の形', p1);

    console.log('グループカレンダー（依頼 525）');
    {
        // **トークンは Drive と同じものを使う。** 利用者に2回サインインさせないため。
        const cal = createCal({ token: () => Promise.resolve('acc-1'), apiUrl: at + '/cal' });
        const made = await cal.make('ambər グループ');
        ok(!!made.id && made.name === 'ambər グループ', '1つ作成できる', made);
        // **時間帯を言って作る**（依頼 706）。時間帯を指定しないと、Google は UTC で
        // カレンダーを作成する。UTC のカレンダーに Google の画面から予定を追加すると、
        // 日本では9時間ずれた時刻が初期値になるため。
        const zone = seen.cals.get(made.id).timeZone;
        ok(zone === Intl.DateTimeFormat().resolvedOptions().timeZone,
           'この端末の時間帯を指定して作成する（UTC で作らせない）', zone);
        const again = await cal.get(made.id);
        ok(again && again.id === made.id, '作成したカレンダーを取得できる', again);
        await cal.rename(made.id, '家の予定');
        ok((await cal.get(made.id)).name === '家の予定', '名前を変えられる');
        await cal.drop(made.id);
        // **例外を出さないことを確認する。** ここで例外が出ると、この試験は失敗ではなく異常終了になり、
        // 後ろの確認が1つも実行されず、✗ も1つも表示されないため。
        const gone = await cal.get(made.id).catch((e) => '例外: ' + e.message);
        ok(gone === null, '削除したら null を返す（何も知らせずに空の月を表示しない）', gone);

        // **既に無いカレンダーの削除は、削除済みとして扱う**（依頼 536）。
        // 利用者が Google の画面で先に削除していることがある。そこでエラーにすると、
        // amber が記録しているカレンダーを、いつまでも外せなくなるため。
        const twice = await cal.make('二度消す');
        await cal.drop(twice.id);
        const again2 = await cal.drop(twice.id).catch((e) => ({ error: e.message }));
        ok(again2 && again2.ok === true && again2.gone === true,
           '既に無いものを削除しても、エラーにせず「既に無かった」と返す', again2);

        // **名前でカレンダーを探し直さない。** `calendar.app.created` の権限では一覧を読めないため、
        // 2回作成すると2つできる。作成したカレンダーを記録するのは、呼び出す側の役割になる。
        const a = await cal.make('同じ名前');
        const b = await cal.make('同じ名前');
        ok(a.id !== b.id, '同じ名前でも別のカレンダーになる（記録するのは呼び出す側）', [a.id, b.id]);

        // トークンが無い場合は、**利用者が読んで分かる文で**エラーを返す。
        const none = createCal({ token: () => Promise.resolve(null), apiUrl: at + '/cal' });
        const why = await none.make('x').then(() => '', (e) => e.message);
        ok(why.includes('サインイン'), 'トークンが無いときは、利用者が読んで分かる文でエラーを返す', why);

        // 許可が足りない場合も、「HTTP 403」だけを表示しない。
        const deny = createCal({
            token: () => Promise.resolve('acc-1'),
            apiUrl: at + '/cal',
            fetch: async () => new Response('{"error":{"message":"Insufficient Permission"}}', { status: 403 }),
        });
        const no403 = await deny.make('x').then(() => '', (e) => e.message);
        ok(no403.includes('許可されていません'), '許可が足りないときは、許可が足りないと表示する', no403);

        ok(shareUrl('') === SETTINGS_URL, 'id が無ければ、設定のトップページの URL を返す');
        ok(shareUrl('abc@group.calendar.google.com').startsWith(SETTINGS_URL + '/calendar/'),
           '共有設定のページの URL を組み立てられる（**実際の Google では確認していない**）', shareUrl('abc@group.calendar.google.com'));
    }

    console.log('カレンダーの許可は、必要になったときに追加する（依頼 525）');
    {
        const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'amber-scope-'));
        const v2 = { dir: dir2, encrypt: (t) => Buffer.from('v1:' + t), decrypt: (b) => String(b).slice(3) };
        const d2 = createDrive({ open, vault: v2, tokenUrl: at + '/token', revokeUrl: at + '/revoke',
                                 aboutUrl: at + '/about', authUrl: at + '/auth' });
        await d2.signIn();
        ok(lastAuth.searchParams.get('scope') === 'https://www.googleapis.com/auth/drive.file',
           '最初のサインインでは、カレンダーの許可を求めない', lastAuth.searchParams.get('scope'));
        ok(lastAuth.searchParams.get('include_granted_scopes') === 'true',
           '**前に得た許可を失わない**（無いと、許可を追加したときに同期が利用者に知らせずに止まる）');
        ok(d2.grants(CAL_SCOPE) === false, 'まだカレンダーの許可を持っていない');
        await d2.signIn({ scope: CAL_SCOPE });
        ok(lastAuth.searchParams.get('scope') === CAL_SCOPE, '必要になったときに、カレンダーの許可だけを追加する');
    }

    console.log('失敗した理由を残す（サインインしていない場合と区別する）');
    {
        // ターミナルへの出力を記録する。理由がターミナルに残ることを確認するためである。
        const said = [];
        const keepError = console.error;
        console.error = (...a) => said.push(a.join(' '));
        try {
            const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), 'amber-why-'));
            const plainVault = (d) => ({ dir: d, encrypt: (t) => Buffer.from('v1:' + t), decrypt: (b) => String(b).slice(3) });
            const expired = (v) => fs.writeFileSync(path.join(v.dir, 'drive.token'),
                v.encrypt(JSON.stringify({ access: 'old', refresh: 'ref-9', until: Date.now() - 1000, who: { email: 'taro@example.com' } })));

            // 1. 保存したキーを復号できない場合は、「サインインしていない」と区別できる値を返す。
            const vd = mk();
            fs.writeFileSync(path.join(vd, 'drive.token'), 'broken');
            const dBroken = createDrive({ open, vault: { dir: vd, encrypt: (t) => Buffer.from(t),
                decrypt: () => { throw new Error('復号できません（試験）'); } } });
            const a1 = dBroken.account();
            ok(a1.signedIn === false && /復号できません/.test(a1.why || ''), '復号できない場合は、理由を `why` で返す', a1);
            ok(said.some((l) => l.includes('保存した Google のキーを読み込めません') && l.includes('復号できません')), '復号できない理由をターミナルに出力する', said);
            const n = said.length;
            dBroken.account(); dBroken.account();
            ok(said.length === n, '同じ理由は1回だけ出力する（画面を描くたびに出力しない）', said.slice(n));
            const vNone = mk();
            const aNone = createDrive({ open, vault: plainVault(vNone) }).account();
            ok(aNone.signedIn === false && !('why' in aNone), 'キーのファイルが無い場合は、理由を付けない（サインインしていないだけ）', aNone);

            // 2. キーの更新で通信に失敗した場合は、「サインインが切れています」と表示しない。
            const v2 = plainVault(mk());
            expired(v2);
            const dNet = createDrive({ open, vault: v2, apiUrl: 'http://127.0.0.1:9',
                fetch: async () => { throw new TypeError('fetch failed'); } });
            ok(await dNet.token() === null, '通信に失敗したら、キーは返さない');
            const netWhy = await dNet.list().then(() => '', (e) => e.message);
            ok(netWhy.includes('fetch failed') && !netWhy.includes('サインインが切れ'), '通信の失敗は、通信の失敗としてエラーの文に含める', netWhy);
            ok(said.some((l) => l.includes('Google のキーを更新できません') && l.includes('fetch failed')), '更新できない理由をターミナルに出力する', said);

            // 3. Google が更新を断った場合（invalid_grant）は、サインインし直すよう表示する。
            const v3 = plainVault(mk());
            expired(v3);
            const dGrant = createDrive({ open, vault: v3, apiUrl: 'http://127.0.0.1:9',
                fetch: async () => new Response('{"error":"invalid_grant","error_description":"Token has been expired or revoked."}', { status: 400 }) });
            const grantWhy = await dGrant.list().then(() => '', (e) => e.message);
            ok(grantWhy.includes('サインインが切れ'), 'Google が更新を断った場合は「サインインが切れています」と表示する', grantWhy);

            // 4. クライアント シークレットのファイルが壊れている場合は、理由をターミナルに出力する。
            const v4 = plainVault(mk());
            expired(v4);
            fs.writeFileSync(path.join(v4.dir, 'google.json'), '{secret: 壊れている');
            let sent = null;
            const dSecret = createDrive({ open, vault: v4,
                fetch: async (u, init) => { sent = String(init.body); return new Response('{"error":"invalid_client"}', { status: 401 }); } });
            await dSecret.token();
            ok(sent !== null && !sent.includes('client_secret'), 'シークレットを読み込めない場合は、シークレットを送らない', sent);
            ok(said.some((l) => l.includes('クライアント シークレットのファイル') && l.includes('google.json')), 'シークレットを読み込めない理由をターミナルに出力する', said);
            const v5 = plainVault(mk());
            expired(v5);
            const before = said.length;
            await createDrive({ open, vault: v5, fetch: async () => new Response('{"access_token":"x","expires_in":3600}') }).token();
            ok(!said.slice(before).some((l) => l.includes('シークレット')), 'シークレットのファイルが無いだけの場合は、何も出力しない', said.slice(before));
        } finally {
            console.error = keepError;
        }
    }

    fake.close();

    console.log('試験用の Drive に、アップロード・一覧・ダウンロード・ゴミ箱への移動を行う');
    {
        const { start } = require('./fake-drive');
        const fd = await start();
        const d3 = createDrive({ open: async () => {}, vault: { ...vault, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'amber-drive3-')) },
            apiUrl: fd.url, fakeToken: 'fake', by: '試しの Mac' });
        ok((await d3.list()).length === 0, '最初は空');
        const a = await d3.upload({ rel: '買い物.md', text: '# 買い物\n\n- 牛乳\n', print: 'p1' });
        ok(!!a.id && a.tag === 'p1', '1つアップロードすると、id とハッシュ値が返る', a);
        const b = await d3.upload({ rel: '家族/週末.md', text: '# 週末\n', print: 'p2' });
        const seen = await d3.list();
        ok(seen.length === 2, '一覧に2つ表示される', seen);
        const fam = seen.find((x) => x.rel === '家族/週末.md');
        ok(fam && fam.id === b.id && fam.tag === 'p2' && fam.by === '試しの Mac', 'フォルダの中のパスと、アップロードした端末がプロパティに入る', fam);
        const dirs = [...fd.files().values()].filter((f) => f.appProperties.amber === 'dir');
        ok(dirs.length === 1 && dirs[0].appProperties.rel === '家族', 'Drive の上にもフォルダが作成される', dirs.map((x) => x.appProperties));
        ok(await d3.download(a.id) === '# 買い物\n\n- 牛乳\n', 'ダウンロードすると同じ文字');
        const c = await d3.upload({ rel: '買い物.md', text: '# 買い物\n\n- 牛乳 2本\n', print: 'p3', id: a.id });
        ok(c.id === a.id && (await d3.list()).find((x) => x.rel === '買い物.md').tag === 'p3', '上書きすると、同じ id のままハッシュ値が変わる');
        await d3.trash(b.id);
        ok((await d3.list()).length === 1, 'ゴミ箱に入れると一覧から消える');
        // 名前の変更（依頼 492）。同じ ID のまま名前とパスが変わり、フォルダが変われば親フォルダも変わる。
        await d3.rename({ id: a.id, rel: '家族/買いもの.md' });
        const moved = (await d3.list()).find((x) => x.id === a.id);
        ok(moved && moved.rel === '家族/買いもの.md' && moved.tag === 'p3', '名前を変えても同じ id で、パスが変わる', moved);
        const raw = fd.files().get(a.id);
        const famDir = [...fd.files().values()].find((f) => f.appProperties.amber === 'dir' && f.appProperties.rel === '家族');
        ok(raw.name === '買いもの.md' && famDir && raw.parents.length === 1 && raw.parents[0] === famDir.id, 'Drive の名前と親フォルダも変わる', { name: raw.name, parents: raw.parents });
        ok(await d3.download(a.id) === '# 買い物\n\n- 牛乳 2本\n', '中身はそのまま');
        // 画像（依頼 497）。バイト列のままアップロードし、バイト列のままダウンロードする。
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 255, 254, 0x0d, 0x0a, 0x2d, 0x2d]);
        const pic = await d3.upload({ rel: 'attachments/画像.png', bytes: png, print: 'p9' });
        const back = await d3.downloadBytes(pic.id);
        ok(Buffer.isBuffer(back) && back.equals(png), '画像はバイト列のまま往復する（改行や multipart の境界に似たバイトがあっても）', back && back.length);
        const raw2 = fd.files().get(pic.id);
        ok(raw2.mimeType === 'image/png' && raw2.appProperties.rel === 'attachments/画像.png', '画像の種類とパスがプロパティに入る', raw2 && raw2.mimeType);
        const got = await fetch(fd.url + '/_get?rel=' + encodeURIComponent('家族/買いもの.md')).then((r) => r.json());
        ok(got.text === '# 買い物\n\n- 牛乳 2本\n', '別の端末の代わりをする URL からも、同じ文字を取得できる');

        // 受け取る側の共有フォルダ（RQ-F-SYN-23）。花子が共有フォルダを作り、こちらを招待した。
        const post = (p, body) => fetch(fd.url + p, { method: 'POST', body: JSON.stringify(body) }).then((r) => r.json());
        const share = await post('/_share', { rel: '花子の共有' });
        await post('/_put', { rel: '花子の共有/おつかい.md', text: '- 卵\n', others: true, parent: share.id });
        await post('/_put', { rel: '花子のひみつ.md', text: '見えない\n', others: true });
        let snap = await d3.snapshot();
        ok(snap.inbox && snap.inbox.id === share.id && snap.inbox.name === '花子の共有' && snap.inbox.by === '花子',
            '受け取った共有フォルダを見つける（名前と共有した人）', snap.inbox);
        ok(snap.inbox && snap.inbox.files.length === 1 && snap.inbox.files[0].rel === 'おつかい.md',
            '共有フォルダのノートは、共有フォルダからの相対パスで返す', snap.inbox && snap.inbox.files);
        ok(!snap.mine.some((x) => x.rel.startsWith('花子')), '相手のノートは、自分の保存ディレクトリの一覧に入れない', snap.mine.map((x) => x.rel));
        // こちらが共有フォルダに書いたノートは、相手のフォルダへアップロードし、共有フォルダの側に入る。
        const reply = await d3.upload({ rel: '花子の共有/返事.md', text: '了解\n', print: 'p10', parent: share.id });
        ok(fd.files().get(reply.id).parents[0] === share.id, '共有フォルダに書いたノートは、相手のフォルダへアップロードする');
        snap = await d3.snapshot();
        ok(snap.inbox.files.some((x) => x.rel === '返事.md') && !snap.mine.some((x) => x.id === reply.id),
            '自分が共有フォルダに書いたノートも、共有フォルダの側に入る', snap.inbox.files);
        // 自分の「家族」フォルダに、相手が書いたノートは自分の一覧に入る（招待した側から見た場合）。
        await post('/_put', { rel: '家族/花子から.md', text: 'こんにちは\n', others: true, parent: famDir.id });
        snap = await d3.snapshot();
        ok(snap.mine.some((x) => x.rel === '家族/花子から.md'), '自分のフォルダに相手が書いたノートは、自分の一覧に入る', snap.mine.map((x) => x.rel));
        // 自分のフォルダを作る処理が、相手のフォルダを使わない（同じ名前でも）。**新しい接続で確認する。**
        // フォルダの一覧は最初の1回だけ読み込むため、共有フォルダができる前の接続では確認にならない。
        const d4 = createDrive({ open: async () => {}, vault: { ...vault, dir: fs.mkdtempSync(path.join(os.tmpdir(), 'amber-drive4-')) },
            apiUrl: fd.url, fakeToken: 'fake', by: '試しの Mac' });
        await d4.upload({ rel: '家族/ほか.md', text: '他\n', print: 'p12' });
        const mineThere = await d4.upload({ rel: '花子の共有/自分の.md', text: '自分\n', print: 'p11' });
        ok(fd.files().get(mineThere.id).parents[0] !== share.id, '同じ名前でも、自分のノートを相手のフォルダへアップロードしない');
        // 招待（常に「編集できる」権限）。
        await d3.invite({ rel: '家族', email: 'hanako@example.com' });
        const fam2 = fd.files().get(famDir.id);
        ok(fam2.appProperties.share === '1' && fam2.permissions.length === 1 && fam2.permissions[0].role === 'writer'
            && fam2.permissions[0].emailAddress === 'hanako@example.com', '招待すると、フォルダに印を付け、編集できる権限を与える', fam2.permissions);
        let refused = '';
        try { await d3.invite({ rel: '家族', email: 'まちがい' }); } catch (e) { refused = e.message; }
        ok(refused.includes('メールアドレス'), 'メールアドレスの形でなければ招待しない', refused);
        fd.close();
    }

    console.log(bad ? '\n' + bad + ' 件ちがいます' : '\nぜんぶ通りました');
    process.exit(bad ? 1 : 0);
})();
