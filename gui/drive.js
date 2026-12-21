'use strict';
// Google Drive との接続。**メインプロセス（Node）で動作する。**
//
// このファイルが行うのは、サインイン・キーの保持・キーの更新・サインアウトと、ファイルの転送だけである。
// 何をアップロード・ダウンロードするかは core（`sync::plan`）が判断し、このファイルは転送だけを行う
// （`PLANS.ja.md` 一章「通信は core に入れない」）。
//
// # 利用者の操作
//
// 「Google でサインイン」を押下する → 既定のブラウザが開く → 「許可」を押下する
// → デスクトップ版に戻る。操作はこれだけである（本人の決定・案 甲）。
// 利用者に URL を入力させず、Google の設定画面も操作させないため。
//
// # 仕組み（OAuth 2.0・PKCE・リダイレクト先は 127.0.0.1）
//
// amber は「公開クライアント」（RFC 8252）である。公開クライアントは秘密の値を保持できない前提の
// 設計で、秘密の値の代わりに **PKCE**（認証のたびに作成する使い捨ての値）を使う。
// クライアント ID は秘密ではない（Joplin も同じ方式で、配布物に埋め込んで配布している）。
//
//   1. 使い捨ての値（verifier）と、そのハッシュ（challenge）を作成する
//   2. 127.0.0.1 の空いているポートで、応答を一度だけ受け取るサーバーを起動する
//   3. ブラウザで Google の許可の画面を開く（challenge とリダイレクト先を添える）
//   4. Google がブラウザをリダイレクト先へ戻す。その URL に「code」が付いている
//   5. code と verifier を Google に送信して、キー（token）と交換する
//
// # キーの保存場所
//
// `userData/drive.token`。**暗号化して保存する**（Electron の `safeStorage` を使う。
// mac ではキーチェーン、Windows では DPAPI）。ノートのフォルダには保存しない。
// ノートのフォルダは同期で他の端末にコピーされるため。
//
// # クライアント シークレット
//
// Google はデスクトップ向けの登録にもシークレットを発行し、「インストール型の
// シークレットは秘密として扱わない」と説明している。**シークレットはリポジトリには置かない。**
// 必要な場合は `userData/google.json` の `{"secret": "..."}` から読み込む（本人の端末にだけある）。
// PKCE だけで認証できる場合は、置かなくてよい。

const crypto = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

/// 登録済みのクライアント（`PLANS.ja.md` 一章）。**秘密ではない。**
const CLIENT_ID = '306373349806-bskgnk86ciamokeeblmoqgi3t88sqqmf.apps.googleusercontent.com';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
// **カレンダーの権限は、必要になった時点で追加する**（依頼 525）。ノートの同期だけを
// 使う利用者には、カレンダーの権限を要求しない。同意の画面に並ぶ権限が多いほど、
// 許可せずに中断する利用者が増えるため。`calendar.app.created` で操作できるのは
// アプリが作った二次カレンダーだけで、Google の区分では**非機密**（審査が不要）である。
const CAL_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const ABOUT_URL = 'https://www.googleapis.com/drive/v3/about?fields=user';
const API_URL = 'https://www.googleapis.com';
/// Drive の中の、amber が使うフォルダの名前。**利用者が Drive の画面で見たときに、
/// amber のファイルがこのフォルダにあると分かるようにするため。**
const HOME_NAME = 'ambər';

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/// PKCE の使い捨ての値（verifier）とそのハッシュ（challenge）を作成する。
function pkce() {
    const verifier = b64url(crypto.randomBytes(32));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    return { verifier, challenge };
}

/// Google の許可の画面の URL を作成する。
function authUrl({ clientId, redirect, challenge, state, authUrl, scope }) {
    const u = new URL(authUrl || AUTH_URL);
    u.searchParams.set('client_id', clientId || CLIENT_ID);
    u.searchParams.set('redirect_uri', redirect);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('scope', scope || SCOPE);
    // **以前に許可された権限を残す。** この指定が無いと、カレンダーの権限を
    // 追加した時点で Drive の権限が消え、同期が通知せずに止まるため。
    u.searchParams.set('include_granted_scopes', 'true');
    u.searchParams.set('code_challenge', challenge);
    u.searchParams.set('code_challenge_method', 'S256');
    // **更新用のキー（refresh token）を受け取る。** 無いとキーが1時間で期限切れになり、
    // 利用者に毎日サインインさせることになるため。
    u.searchParams.set('access_type', 'offline');
    u.searchParams.set('prompt', 'consent');
    u.searchParams.set('state', state);
    return u.href;
}

/// リダイレクト後にブラウザに表示するページ。**結果を一文だけ表示する。**
function landing(ok) {
    const say = ok
        ? 'サインインできました。ambər に戻ってください。このタブは閉じてかまいません。'
        : 'サインインできませんでした。ambər に戻って、もう一度お試しください。';
    return '<!doctype html><meta charset="utf-8"><title>ambər</title>'
        + '<body style="font-family:-apple-system,Hiragino Sans,sans-serif;padding:3rem;line-height:1.8;color:#2a2011;background:#fffdf8">'
        + '<p style="font-size:1.2rem">' + say + '</p></body>';
}

/// Google Drive との接続を作成する。**OS の機能を使う関数は呼び出し側が渡す**（試験で代わりの関数を渡せるようにするため）。
///
/// - `open(url)`: ブラウザで開く（デスクトップ版では `shell.openExternal`）
/// - `vault`: キーの保存場所と暗号化の関数（`{ dir, encrypt, decrypt }`）
/// - `secretFile`: クライアント シークレットのファイル（無い場合はシークレットを使わない）
/// - `fetch`: 初期値は Node の fetch
class Drive {
    constructor(opts) {
        const {
            open,
            vault,
            clientId = CLIENT_ID,
            tokenUrl = TOKEN_URL,
            authUrl: authAt = AUTH_URL,
            revokeUrl = REVOKE_URL,
            aboutUrl = ABOUT_URL,
            apiUrl = API_URL,
            fetch: doFetch = globalThis.fetch,
            patience = 180_000,
            /// この端末の名前。他の端末に「どの端末が保存した版か」を表示するためのラベル。
            by = 'Mac',
            /// 試験用のキー（ある場合は、サインインせずに使える）。
            fakeToken = null,
        } = opts;
        this.open = open;
        this.vault = vault;
        this.clientId = clientId;
        this.tokenUrl = tokenUrl;
        this.authAt = authAt;
        this.revokeUrl = revokeUrl;
        this.aboutUrl = aboutUrl;
        this.apiUrl = apiUrl;
        this.doFetch = doFetch;
        this.patience = patience;
        this.by = by;
        this.fakeToken = fakeToken;
        this.tokenFile = path.join(vault.dir, 'drive.token');
        this.secretFile = path.join(vault.dir, 'google.json');
        /// 同じ失敗を、ターミナルに1回だけ出力する。`load` は画面を描くたびに呼ばれるため、
        /// 毎回出力すると同じ行がターミナルを埋めるためである。
        this.told = new Set();
        /// 保存しているキーを読み込めなかった理由（読み込めた場合と、ファイルが無い場合は null）。
        this.unreadable = null;
        /// キーの更新に失敗した理由（成功した場合は null）。
        this.refreshFailed = null;
        this.homeId = null;
        this.dirIds = new Map();      // 'フォルダ/入れ子' → id
    }

    warnOnce(what, e) {
        const line = what + ': ' + (e && e.message ? e.message : String(e));
        if (this.told.has(line)) return;
        this.told.add(line);
        console.error('[同期] ' + line);
    }

    /// クライアント シークレットを返す（無い場合は null）。**ファイルが無い場合だけ、何も出力しない。**
    /// ファイルはあるのに読み込めない場合は、シークレットを付けずに交換して Google に断られる。
    /// その際に理由がターミナルに残らないと、設定の誤りに気付けないためである。
    secret() {
        try {
            const j = JSON.parse(fs.readFileSync(this.secretFile, 'utf8'));
            return typeof j.secret === 'string' && j.secret ? j.secret : null;
        } catch (e) {
            if (e.code !== 'ENOENT') this.warnOnce('クライアント シークレットのファイル（' + this.secretFile + '）を読み込めません', e);
            return null;
        }
    }


    /// 保存しているキーを返す（無い場合は null）。**ファイルはあるのに読み込めない場合は、理由を
    /// `unreadable` に記録してターミナルに出力する。** 復号できない場合（キーチェーンの項目が変わった場合など）も
    /// null を返すため、記録しないと「サインインしていない」場合と区別できないためである。
    load() {
        if (this.fakeToken) {
            return { access: this.fakeToken, refresh: null, until: Date.now() + 3_600_000,
                     who: { name: '試し', email: 'test@example.com' } };
        }
        try {
            const raw = fs.readFileSync(this.tokenFile);
            const kept = JSON.parse(this.vault.decrypt(raw));
            this.unreadable = null;
            return kept;
        } catch (e) {
            this.unreadable = e.code === 'ENOENT' ? null : (e.message || String(e));
            if (this.unreadable) this.warnOnce('保存した Google のキーを読み込めません', e);
            return null;
        }
    }

    store(tok) {
        fs.mkdirSync(this.vault.dir, { recursive: true });
        fs.writeFileSync(this.tokenFile, this.vault.encrypt(JSON.stringify(tok)));
    }

    forget() {
        try { fs.unlinkSync(this.tokenFile); } catch { /* 既に無い */ }
        this.unreadable = null;
    }

    /// Google とキーを交換する（初回は code、以後は refresh）。
    async exchange(body) {
        const form = new URLSearchParams({ client_id: this.clientId, ...body });
        const s = this.secret();
        if (s) form.set('client_secret', s);
        const r = await this.doFetch(this.tokenUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: form.toString(),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.access_token) {
            const why = j.error_description || j.error || ('HTTP ' + r.status);
            // Google の誤りの種類（`invalid_grant` など）を `code` に残す。`why` には説明の文が入り、種類が含まれないことがあるためである。
            throw Object.assign(new Error(why), { code: j.error || null });
        }
        return j;
    }

    /// **サインインする。** ブラウザを開き、リダイレクトを待ち、キーを交換して保存する。
    /// 返す値は `{ ok: true, who }` か `{ error }`（利用者に表示する文言）。
    async signIn(want = {}) {
        const scope = want.scope || SCOPE;
        const { verifier, challenge } = pkce();
        const state = b64url(crypto.randomBytes(16));
        let settle;
        const got = new Promise((go) => { settle = go; });
        // **ブラウザへの応答は、キーの交換が済んでから返す。** 先に「できました」と
        // 表示してから交換に失敗すると、ブラウザは成功、デスクトップ版は失敗と、表示が食い違うため。
        let browser = null;
        const tell = (ok) => {
            if (!browser) return;
            browser.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
            browser.end(landing(ok));
            browser = null;
        };
        const server = http.createServer((req, res) => {
            const u = new URL(req.url, 'http://127.0.0.1');
            if (u.pathname !== '/') { res.writeHead(404); res.end(); return; }
            const ok = u.searchParams.get('state') === state && u.searchParams.get('code');
            browser = res;
            if (!ok) {
                tell(false);
                settle({ error: u.searchParams.get('error') || 'Google からの応答の形式が正しくありません' });
                return;
            }
            settle({ code: u.searchParams.get('code') });
        });
        await new Promise((go, no) => {
            server.once('error', no);
            server.listen(0, '127.0.0.1', go);
        });
        const port = server.address().port;
        const redirect = 'http://127.0.0.1:' + port;
        const timer = setTimeout(() => settle({ error: '時間切れです（3分以内に許可されませんでした）' }), this.patience);
        try {
            await this.open(authUrl({ clientId: this.clientId, redirect, challenge, state, authUrl: this.authAt, scope }));
            const back = await got;
            if (back.error) return { error: back.error };
            const tok = await this.exchange({
                code: back.code, code_verifier: verifier,
                grant_type: 'authorization_code', redirect_uri: redirect,
            });
            const now = Date.now();
            const kept = {
                access: tok.access_token,
                refresh: tok.refresh_token || null,
                until: now + Math.max(60, Number(tok.expires_in || 3600) - 60) * 1000,
                // **Google が返した権限をそのまま記録する。** 要求した権限ではなく、
                // Google が返した権限を保持する。要求したが拒否された権限を
                // 持っていると扱うと、使う時点まで気づけないため。
                scope: tok.scope || scope,
                who: null,
            };
            kept.who = await this.whoAmI(kept.access).catch(() => null);
            this.store(kept);
            tell(true);
            return { ok: true, who: kept.who };
        } catch (e) {
            // ターミナルにも出力する。デスクトップ版の画面の文言は消えるが、`run.sh` のターミナルには残るため。
            console.error('[同期] サインインできません:', e.message);
            tell(false);
            return { error: e.message };
        } finally {
            clearTimeout(timer);
            server.close();
        }
    }

    /// サインインしているアカウント（表示名とメールアドレス）を返す。
    async whoAmI(access) {
        const r = await this.doFetch(this.aboutUrl, { headers: { authorization: 'Bearer ' + access } });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        const u = j.user || {};
        return { name: u.displayName || '', email: u.emailAddress || '' };
    }


    /// 現在使えるキーを返す。**期限の1分前を過ぎている場合は、利用者に確認せずに更新する。** 無い場合は null。
    /// 更新に失敗した場合も null を返すが、理由を `refreshFailed` に記録してターミナルに出力する。
    /// 通信の失敗と、Google が更新を断った場合（`invalid_grant`）とで、利用者が行う対処が異なるためである。
    async token() {
        const kept = this.load();
        if (!kept) return null;
        if (Date.now() < kept.until) return kept.access;
        if (!kept.refresh) return null;
        try {
            const tok = await this.exchange({ refresh_token: kept.refresh, grant_type: 'refresh_token' });
            const next = {
                ...kept,
                access: tok.access_token,
                until: Date.now() + Math.max(60, Number(tok.expires_in || 3600) - 60) * 1000,
            };
            this.store(next);
            this.refreshFailed = null;
            return next.access;
        } catch (e) {
            console.error('[同期] Google のキーを更新できません:', (e.code ? e.code + ': ' : '') + (e.message || String(e)));
            // Google が更新を断った場合（`invalid_grant`）は、サインインし直す以外に対処が無い。
            // そのため、理由を記録せず、`api` に「サインインが切れています」と表示させる。
            this.refreshFailed = e.code === 'invalid_grant' ? null : (e.message || String(e));
            return null;
        }
    }

    /// その権限を持っているかを返す。**API を呼び出す前に確認する。** 権限が無いまま
    /// 呼び出すと、利用者には「HTTP 403」としか表示されないため。
    grants(one) {
        const kept = this.load();
        if (!kept) return false;
        return String(kept.scope || '').split(/\s+/).includes(one);
    }

    /// サインインの状態を返す。
    account() {
        const kept = this.load();
        // 読み込めなかった理由（`unreadable`）は `why` で返す。画面が「サインインしていない」と区別して表示できるようにするためである。
        if (kept) return { signedIn: true, who: kept.who, expired: Date.now() >= kept.until && !kept.refresh };
        return this.unreadable ? { signedIn: false, why: this.unreadable } : { signedIn: false };
    }

    /// サインアウトする。Google 側の許可も取り消し、キーを削除する。
    async signOut() {
        const kept = this.load();
        this.forget();
        if (kept) {
            try {
                await this.doFetch(this.revokeUrl + '?token=' + encodeURIComponent(kept.refresh || kept.access), { method: 'POST' });
            } catch { /* 取り消しに失敗しても、端末のキーは削除済み */ }
        }
        return { ok: true };
    }

    /* Drive を読み書きする（転送だけを行う。何を転送するかは core が決める） */

    /// Drive の API を1回呼び出す。キーが無い場合は、利用者が対処できる文言でエラーを返す。
    async api(pathAndQuery, init = {}) {
        const access = await this.token();
        // **キーの更新に失敗した場合は、失敗した理由をエラーの文に含める。** 理由を含めないと、通信の失敗も
        // 「サインインが切れています」と表示され、利用者はサインインし直しても直らないためである。
        if (!access && this.refreshFailed) throw new Error('Google のキーを更新できませんでした（' + this.refreshFailed + '）。通信の状態を確認してから、もう一度同期してください');
        if (!access) throw new Error('同期のサインインが切れています。⚙ の「同期」からもう一度サインインしてください');
        const r = await this.doFetch(this.apiUrl + pathAndQuery, {
            ...init,
            headers: { ...(init.headers || {}), authorization: 'Bearer ' + access },
        });
        if (r.status === 204) return null;
        if (init.bytes && r.ok) return Buffer.from(await r.arrayBuffer());
        const text = await r.text();
        if (!r.ok) {
            let why = 'HTTP ' + r.status;
            try { why = JSON.parse(text).error.message || why; } catch { /* JSON でなければ HTTP の状態コードのまま */ }
            throw new Error(why);
        }
        return init.raw ? text : (text ? JSON.parse(text) : null);
    }


    /// Drive の中の amber のフォルダの id を返す（無い場合は作成する）。
    async home() {
        if (this.homeId) return this.homeId;
        const got = await this.api('/drive/v3/files?q=' + encodeURIComponent(`name='${HOME_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false and 'root' in parents`) + '&fields=files(id,name)');
        if (got.files && got.files.length) { this.homeId = got.files[0].id; return this.homeId; }
        const made = await this.api('/drive/v3/files?fields=id', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: HOME_NAME, mimeType: 'application/vnd.google-apps.folder', parents: ['root'],
                                   appProperties: { amber: 'home' } }),
        });
        this.homeId = made.id;
        return this.homeId;
    }

    /// ノートのフォルダ（`グループ/買い物`）を Drive の上にも作成する。Drive の画面で
    /// 参照する利用者のためである。ノートの場所を決めるのは各ファイルの `appProperties.rel` で、Drive 上のフォルダは表示のためだけにある。
    async dir(relDir) {
        if (!relDir) return this.home();
        if (this.dirIds.has(relDir)) return this.dirIds.get(relDir);
        if (!this.dirIds.size) {
            // 最初の1回だけ、amber が作成したフォルダをすべて読み込む。
            const got = await this.api('/drive/v3/files?q=' + encodeURIComponent(`appProperties has { key='amber' and value='dir' } and trashed=false`) + '&fields=files(id,appProperties,ownedByMe)&pageSize=1000');
            // **ほかの人のフォルダは含めない。** 共有されたフォルダも同じ印を持つため、含めると自分のノートを
            // 相手のフォルダへアップロードするためである（RQ-F-SYN-23）。
            for (const f of got.files || []) if (f.ownedByMe !== false && f.appProperties && f.appProperties.rel) this.dirIds.set(f.appProperties.rel, f.id);
            if (this.dirIds.has(relDir)) return this.dirIds.get(relDir);
        }
        const up = relDir.includes('/') ? relDir.slice(0, relDir.lastIndexOf('/')) : '';
        const parent = await this.dir(up);
        const made = await this.api('/drive/v3/files?fields=id', {
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: relDir.split('/').pop(), mimeType: 'application/vnd.google-apps.folder', parents: [parent],
                                   appProperties: { amber: 'dir', rel: relDir } }),
        });
        this.dirIds.set(relDir, made.id);
        return made.id;
    }

    /// Drive にあるノートの一覧を、自分の保存ディレクトリの分（`mine`）と、ほかの人から受け取った共有フォルダの分
    /// （`inbox`）に分けて返す（RQ-F-SYN-23）。分け方は、ノートが入っている Drive のフォルダの所有者で決める。
    /// ノートの所有者で分けると、共有フォルダに相手が書いたノートが、どちらの同期にも入らないためである。
    /// `tag` はアップロードした端末が付けたハッシュ（無い場合は Drive の md5）。`inbox` の形式は
    /// `{ id, name, rel, by, files }` で、`files` の `rel` は共有フォルダからの相対パスである。
    async snapshot() {
        const dirs = [];
        let pageToken = '';
        do {
            const got = await this.api('/drive/v3/files?q=' + encodeURIComponent(`appProperties has { key='amber' and value='dir' } and trashed=false`)
                + '&fields=nextPageToken,files(id,name,appProperties,ownedByMe,owners(displayName))&pageSize=1000'
                + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
            dirs.push(...(got.files || []));
            pageToken = got.nextPageToken || '';
        } while (pageToken);
        const theirs = new Set(dirs.filter((d) => d.ownedByMe === false).map((d) => d.id));
        const ours = new Set(dirs.filter((d) => d.ownedByMe !== false).map((d) => d.id));
        if (this.homeId) ours.add(this.homeId);
        // **受け取る共有フォルダは 1 つだけにする。** 2 つ目の共有フォルダは扱わないと利用者が決めたためである。
        const share = dirs.filter((d) => d.ownedByMe === false && (d.appProperties || {}).share === '1')
            .sort((a, b) => String(a.id).localeCompare(String(b.id)))[0];
        const shareRel = share ? String((share.appProperties || {}).rel || share.name || '') : '';
        const inbox = share ? { id: share.id, name: share.name || shareRel.split('/').pop(), rel: shareRel,
                                by: ((share.owners || [])[0] || {}).displayName || '', files: [] } : null;
        const mine = [];
        pageToken = '';
        do {
            const got = await this.api('/drive/v3/files?q=' + encodeURIComponent(`appProperties has { key='amber' and value='note' } and trashed=false`)
                + '&fields=nextPageToken,files(id,name,md5Checksum,appProperties,ownedByMe,parents)&pageSize=1000'
                + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
            for (const f of got.files || []) {
                const ap = f.appProperties || {};
                if (!ap.rel) continue;
                const row = { rel: ap.rel, id: f.id, tag: ap.print || f.md5Checksum || '', by: ap.by || '' };
                const parents = f.parents || [];
                // ほかの人のフォルダのノートは、受け取った共有フォルダの分にする（自分が書いたノートも同じ）。
                if (parents.some((p) => theirs.has(p))) {
                    if (!inbox) continue;
                    // 共有フォルダの外（相手のほかのフォルダ）のノートは、受け取らない。
                    const rel = ap.rel.startsWith(shareRel + '/') ? ap.rel.slice(shareRel.length + 1) : '';
                    if (rel) inbox.files.push({ ...row, rel });
                    continue;
                }
                // **自分が所有するファイルか、自分のフォルダに相手が置いたファイルだけを対象にする**（依頼 521）。
                if (f.ownedByMe === false && !parents.some((p) => ours.has(p))) continue;
                mine.push(row);
            }
            pageToken = got.nextPageToken || '';
        } while (pageToken);
        return { mine, inbox };
    }

    /// 自分の保存ディレクトリのノートの一覧を返す（`snapshot` の `mine`）。
    async list() {
        return (await this.snapshot()).mine;
    }

    /// 共有フォルダに人を招待する（RQ-F-SYN-23）。**常に「編集できる」権限で招待する**（利用者の決定）。
    /// `rel` は Drive 上のフォルダのパス（保存ディレクトリの接頭辞を含む）。
    /// フォルダに `share: '1'` の印を付ける。招待された人の amber は、この印で共有フォルダを見つける。
    async invite({ rel, email }) {
        const mail = String(email || '').trim();
        if (!/^[^@\s]+@[^@\s]+$/.test(mail)) throw new Error('メールアドレスの形ではありません');
        const id = await this.dir(String(rel || ''));
        await this.api('/drive/v3/files/' + encodeURIComponent(id) + '?fields=id', { method: 'PATCH',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify({ appProperties: { share: '1' } }) });
        await this.api('/drive/v3/files/' + encodeURIComponent(id) + '/permissions?sendNotificationEmail=true&fields=id', { method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: mail }) });
        return { ok: true };
    }

    /// 画像の MIME タイプを拡張子から返す。知らない拡張子の場合は octet-stream。
    mimeOf(name) {
        const e = (name.split('.').pop() || '').toLowerCase();
        return { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
                 heic: 'image/heic', bmp: 'image/bmp', svg: 'image/svg+xml' }[e] || 'application/octet-stream';
    }

    /// ファイルを1件アップロードする（`id` がある場合は上書き）。文字（`text`）か画像（`bytes`・依頼 497）。返す値は `{ id, tag }`。
    /// `parent` がある場合は、そのフォルダへアップロードする（受け取った共有フォルダ・RQ-F-SYN-23）。
    async upload({ rel, text, bytes, print, id, parent: into }) {
        const relDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        const parent = id ? null : (into || await this.dir(relDir));
        const mime = bytes ? this.mimeOf(rel) : 'text/markdown';
        const meta = { name: rel.split('/').pop(), mimeType: mime,
                       appProperties: { amber: 'note', rel, print, by: this.by } };
        if (parent) meta.parents = [parent];
        const boundary = 'amber' + crypto.randomBytes(8).toString('hex');
        const head = Buffer.from('--' + boundary + '\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n'
            + JSON.stringify(meta) + '\r\n--' + boundary + '\r\ncontent-type: ' + mime
            + (bytes ? '' : '; charset=UTF-8') + '\r\n\r\n', 'utf8');
        const tail = Buffer.from('\r\n--' + boundary + '--', 'utf8');
        const body = Buffer.concat([head, bytes ? Buffer.from(bytes) : Buffer.from(text, 'utf8'), tail]);
        const path = '/upload/drive/v3/files' + (id ? '/' + encodeURIComponent(id) : '') + '?uploadType=multipart&fields=id,md5Checksum';
        const got = await this.api(path, { method: id ? 'PATCH' : 'POST',
            headers: { 'content-type': 'multipart/related; boundary=' + boundary }, body });
        return { id: got.id, tag: print };
    }

    /// ファイルを1件ダウンロードする（文字）。
    async download(id) {
        return this.api('/drive/v3/files/' + encodeURIComponent(id) + '?alt=media', { raw: true });
    }

    /// ファイルを1件ダウンロードする（画像。バイト列のまま返す）。
    async downloadBytes(id) {
        return this.api('/drive/v3/files/' + encodeURIComponent(id) + '?alt=media', { bytes: true });
    }

    /// Drive 上のファイルの名前を変更する（依頼 492）。中身は転送しない。フォルダが変わる
    /// 場合は親フォルダも変更する。**ID は変わらない**ため、履歴と Drive 上の版はそのまま残る。
    /// `parent` がある場合は、フォルダを変えない（受け取った共有フォルダの中での改名・RQ-F-SYN-23）。
    async rename({ id, rel, parent: into }) {
        const name = rel.split('/').pop();
        const relDir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
        const now = await this.api('/drive/v3/files/' + encodeURIComponent(id) + '?fields=parents');
        const want = into || await this.dir(relDir);
        const had = (now && now.parents) || [];
        let query = '';
        if (want && !had.includes(want)) {
            query = '&addParents=' + encodeURIComponent(want) + (had.length ? '&removeParents=' + encodeURIComponent(had.join(',')) : '');
        }
        await this.api('/drive/v3/files/' + encodeURIComponent(id) + '?fields=id' + query, { method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name, appProperties: { rel } }) });
        return { ok: true };
    }

    /// Drive 上のファイルを削除する。**完全には削除せず、ゴミ箱へ移す**（利用者が Drive で元に戻せるようにするため）。
    async trash(id) {
        await this.api('/drive/v3/files/' + encodeURIComponent(id), { method: 'PATCH',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
        return { ok: true };
    }
}

/// Google Drive との接続を作る。main.js と試験は createDrive から Drive を作る。
function createDrive(opts) {
    return new Drive(opts);
}

module.exports = { createDrive, pkce, authUrl, landing, CLIENT_ID, SCOPE, CAL_SCOPE };
