#!/usr/bin/env node
/* **試験用の偽の Google Drive**。手元でサーバーを起動し、同期のアップロードとダウンロードを Google に接続せずに試験する。
 *
 *     node scripts/fake-drive.js 8790      # サーバーを起動して待つ
 *     const { start } = require('./fake-drive'); const { url, close } = await start();
 *
 * 応答するのは amber が使う API だけである（`gui/drive.js` が送るリクエストの形のまま）:
 *
 *   POST  /token                                   トークンの交換（サインインの試験）
 *   GET   /about                                   利用者の情報
 *   GET   /drive/v3/files?q=…                      一覧（appProperties で絞り込む）
 *   POST  /drive/v3/files                          フォルダの作成（JSON）
 *   POST  /upload/drive/v3/files?uploadType=multipart      新規のアップロード
 *   PATCH /upload/drive/v3/files/:id?uploadType=multipart  上書き
 *   GET   /drive/v3/files/:id?alt=media            ダウンロード
 *   PATCH /drive/v3/files/:id                      ゴミ箱へ移動（trashed: true）
 *
 * ほかに、**別の端末の操作を再現する API**（Google には無い）がある:
 *
 *   POST /_put   { rel, text, by, others }   別の端末がファイルを 1 つ置いた（既にあれば上書き）。
 *                                    `others: true` は、ほかの利用者が所有するファイル（`ownedByMe: false`）として置く
 *   GET  /_get?rel=…                 今 Drive にあるファイルの中身
 *   GET  /_list                      すべてのファイル
 *   POST /_trash { rel }             別の端末で削除した
 *   POST /_move  { rel, to }         別の端末で名前を変えた（ID はそのまま）
 *   POST /_share { rel }             ほかの利用者（花子）が共有フォルダを作り、こちらを招待した（RQ-F-SYN-23）。
 *                                    `/_put` に `parent`（返した id）を付けると、そのフォルダにファイルを置く
 *   POST /_reset                     空の状態に戻す
 *   POST /_break { on }              接続できない状態にする（Drive の API だけ、応答せずに切断する）
 *
 * **このサーバーは判断をしない。** 置かれたファイルを、置かれたとおりに保持するだけである。
 */
'use strict';
const http = require('node:http');

function start(port = 0) {
    let files = new Map();     // id → { id, name, mimeType, parents, appProperties, text, trashed, md5 }
    let seq = 0;
    let broken = false;        // 接続できない状態か（`/_break`）
    const md5 = (t) => require('node:crypto').createHash('md5').update(t).digest('hex');
    const id = () => 'f' + (++seq).toString(36).padStart(6, '0');

    const byRel = (rel) => [...files.values()].find((f) => f.appProperties && f.appProperties.rel === rel && !f.trashed);
    const meta = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents,
        appProperties: f.appProperties, md5Checksum: f.md5, trashed: f.trashed, version: String(f.version || 1),
        ownedByMe: f.others !== true, owners: [{ displayName: f.others === true ? '花子' : '試し 太郎' }],
        permissions: f.permissions || [] });

    /// multipart/related を、metadata（JSON）と中身に分ける。**中身はバイト列のまま扱う**（画像を壊さないため）。
    function parts(body, type) {
        const m = /boundary="?([^";]+)"?/.exec(type || '');
        if (!m) return null;
        const sep = Buffer.from('--' + m[1]);
        const out = [];
        let at = body.indexOf(sep);
        while (at >= 0) {
            const next = body.indexOf(sep, at + sep.length);
            const chunk = body.subarray(at + sep.length, next >= 0 ? next : body.length);
            at = next;
            if (chunk.length < 4 || chunk.subarray(0, 2).toString() === '--') continue;
            const cut = chunk.indexOf('\r\n\r\n');
            if (cut < 0) continue;
            const head = chunk.subarray(0, cut).toString('utf8');
            let bytes = chunk.subarray(cut + 4);
            if (bytes.length >= 2 && bytes.subarray(bytes.length - 2).toString() === '\r\n') bytes = bytes.subarray(0, bytes.length - 2);
            out.push({ head, bytes, text: bytes.toString('utf8') });
        }
        return out;
    }

    const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(Buffer.from(c));
        const bodyBytes = Buffer.concat(chunks);
        const body = bodyBytes.toString('utf8');
        const u = new URL(req.url, 'http://127.0.0.1');
        const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
        try {
            // サインインの試験のための API
            if (u.pathname === '/token') {
                const form = Object.fromEntries(new URLSearchParams(body));
                return json(200, { access_token: 'fake-' + (form.grant_type || ''), refresh_token: 'fake-refresh', expires_in: 3600, scope: 'drive.file' });
            }
            if (u.pathname === '/about') return json(200, { user: { displayName: '試し 太郎', emailAddress: 'taro@example.com' } });

            // 別の端末の操作を再現する API
            if (u.pathname === '/_reset') { files = new Map(); broken = false; return json(200, { ok: true }); }
            if (u.pathname === '/_break') { broken = !!JSON.parse(body || '{}').on; return json(200, { broken }); }
            if (u.pathname === '/_list') return json(200, [...files.values()].filter((f) => !f.trashed).map(meta));
            if (u.pathname === '/_get') {
                const f = byRel(u.searchParams.get('rel'));
                return f ? json(200, { text: f.bytes ? undefined : f.text, b64: f.bytes ? f.bytes.toString('base64') : undefined, ...meta(f) })
                         : json(404, { error: 'ありません' });
            }
            if (u.pathname === '/_put') {
                // 中身は `text`（文字）か `b64`（画像）で受け取る。
                const { rel, text, b64, by, others, parent } = JSON.parse(body || '{}');
                const bytes = b64 ? Buffer.from(b64, 'base64') : null;
                const content = bytes || Buffer.from(String(text || ''), 'utf8');
                let f = byRel(rel);
                const print = 'x' + md5(content);
                if (f) { f.text = bytes ? '' : text; f.bytes = bytes; f.md5 = md5(content); f.version = (f.version || 1) + 1; f.appProperties = { ...f.appProperties, print, by: by || '太郎の iPhone' }; }
                else {
                    f = { id: id(), name: rel.split('/').pop(), mimeType: bytes ? 'image/png' : 'text/markdown', parents: [parent || 'root'], version: 1,
                          appProperties: { amber: 'note', rel, print, by: by || '太郎の iPhone' }, text: bytes ? '' : text, bytes, md5: md5(content), trashed: false,
                          others: others === true };
                    files.set(f.id, f);
                }
                return json(200, meta(f));
            }
            if (u.pathname === '/_share') {
                const { rel } = JSON.parse(body || '{}');
                const f = { id: id(), name: rel.split('/').pop(), mimeType: 'application/vnd.google-apps.folder', parents: ['root'],
                            appProperties: { amber: 'dir', rel, share: '1' }, text: '', md5: '', trashed: false, version: 1, others: true };
                files.set(f.id, f);
                return json(200, meta(f));
            }
            if (u.pathname === '/_move') {
                const { rel, to } = JSON.parse(body || '{}');
                const f = byRel(rel);
                if (!f) return json(404, { error: 'ありません' });
                f.name = to.split('/').pop();
                f.appProperties = { ...f.appProperties, rel: to };
                f.version = (f.version || 1) + 1;
                return json(200, meta(f));
            }
            if (u.pathname === '/_trash') {
                const { rel } = JSON.parse(body || '{}');
                const f = byRel(rel);
                if (f) f.trashed = true;
                return json(200, { ok: !!f });
            }

            // Drive の API（amber が使うものだけ）
            // 接続できない状態では、応答せずに切断する（デスクトップ版には fetch failed として見える）。
            if (broken) { req.socket.destroy(); return; }
            if (req.method === 'GET' && u.pathname === '/drive/v3/files') {
                const q = u.searchParams.get('q') || '';
                let out = [...files.values()];
                if (q.includes("value='note'")) out = out.filter((f) => f.appProperties && f.appProperties.amber === 'note');
                if (q.includes("value='dir'")) out = out.filter((f) => f.appProperties && f.appProperties.amber === 'dir');
                if (q.includes('trashed=false') || q.includes('trashed = false')) out = out.filter((f) => !f.trashed);
                const nm = /name\s*=\s*'([^']+)'/.exec(q);
                if (nm) out = out.filter((f) => f.name === nm[1]);
                return json(200, { files: out.map(meta) });
            }
            if (req.method === 'POST' && u.pathname === '/drive/v3/files') {
                const m = JSON.parse(body || '{}');
                const f = { id: id(), name: m.name, mimeType: m.mimeType, parents: m.parents || ['root'],
                            appProperties: m.appProperties || {}, text: '', md5: '', trashed: false, version: 1 };
                files.set(f.id, f);
                return json(200, meta(f));
            }
            const up = /^\/upload\/drive\/v3\/files(?:\/([^/?]+))?$/.exec(u.pathname);
            if (up && (req.method === 'POST' || req.method === 'PATCH')) {
                const ps = parts(bodyBytes, req.headers['content-type']);
                if (!ps || ps.length < 2) return json(400, { error: { message: 'multipart が読めません' } });
                const m = JSON.parse(ps[0].text || '{}');
                const isText = /text\//.test(ps[1].head) || /text\//.test(m.mimeType || '');
                const text = isText ? ps[1].text : '';
                const bytes = isText ? null : Buffer.from(ps[1].bytes);
                let f = up[1] ? files.get(up[1]) : null;
                if (up[1] && !f) return json(404, { error: { message: 'ありません' } });
                if (!f) {
                    f = { id: id(), name: m.name, mimeType: m.mimeType || 'text/markdown', parents: m.parents || ['root'],
                          appProperties: m.appProperties || {}, text: '', md5: '', trashed: false, version: 0 };
                    files.set(f.id, f);
                }
                if (m.name) f.name = m.name;
                if (m.appProperties) f.appProperties = { ...f.appProperties, ...m.appProperties };
                f.text = text;
                f.bytes = bytes;
                f.md5 = md5(bytes || text);
                f.version = (f.version || 0) + 1;
                return json(200, meta(f));
            }
            const perm = /^\/drive\/v3\/files\/([^/?]+)\/permissions$/.exec(u.pathname);
            if (perm && req.method === 'POST') {
                const f = files.get(perm[1]);
                if (!f) return json(404, { error: { message: 'ありません' } });
                const m = JSON.parse(body || '{}');
                f.permissions = [...(f.permissions || []), { type: m.type, role: m.role, emailAddress: m.emailAddress }];
                return json(200, { id: 'p' + f.permissions.length });
            }
            const one = /^\/drive\/v3\/files\/([^/?]+)$/.exec(u.pathname);
            if (one) {
                const f = files.get(one[1]);
                if (!f) return json(404, { error: { message: 'ありません' } });
                if (req.method === 'GET' && u.searchParams.get('alt') === 'media') {
                    if (f.bytes) { res.writeHead(200, { 'content-type': f.mimeType || 'application/octet-stream' }); return res.end(f.bytes); }
                    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8' });
                    return res.end(f.text);
                }
                if (req.method === 'GET') return json(200, meta(f));
                if (req.method === 'PATCH') {
                    const m = JSON.parse(body || '{}');
                    if (m.trashed !== undefined) f.trashed = !!m.trashed;
                    if (m.name) f.name = m.name;
                    if (m.appProperties) f.appProperties = { ...f.appProperties, ...m.appProperties };
                    const add = u.searchParams.get('addParents');
                    const rm = u.searchParams.get('removeParents');
                    if (rm) f.parents = (f.parents || []).filter((x) => !rm.split(',').includes(x));
                    if (add) f.parents = [...(f.parents || []), ...add.split(',')];
                    return json(200, meta(f));
                }
                if (req.method === 'DELETE') { files.delete(f.id); res.writeHead(204); return res.end(); }
            }
            return json(404, { error: { message: '対応していない API のパスです: ' + req.method + ' ' + u.pathname } });
        } catch (e) {
            return json(500, { error: { message: e.message } });
        }
    });
    return new Promise((go) => {
        server.listen(port, '127.0.0.1', () => {
            const url = 'http://127.0.0.1:' + server.address().port;
            go({ url, close: () => server.close(), files: () => files });
        });
    });
}

module.exports = { start };

if (require.main === module) {
    start(Number(process.argv[2] || 0)).then(({ url }) => {
        console.log(url);
    });
}
