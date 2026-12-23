'use strict';
// Google カレンダーに接続し、グループカレンダーの作成・確認・削除を行う。キーは Drive と同じものを使う。
// 予定の読み書きは、端末の予定表（EventKit・`amber-cal`）で行う。詳しい説明: docs/source-notes.ja.md

const CAL_API = 'https://www.googleapis.com/calendar/v3';

/// カレンダーの共有設定のページ。利用者が、グループに招待する人をページで入力する。
/// URL には、カレンダーの id を base64 にし、末尾の `=` を除いて付ける。id が無い場合は、設定の最初のページを開く。
const SETTINGS_URL = 'https://calendar.google.com/calendar/u/0/r/settings';

function shareUrl(id) {
    if (!id) return SETTINGS_URL;
    const tag = Buffer.from(String(id), 'utf8').toString('base64').replace(/=+$/, '');
    return SETTINGS_URL + '/calendar/' + encodeURIComponent(tag);
}

/// Google カレンダーとの接続を作成する。`token()` は、使用できるキーか null を返す関数である。
/// `fetch` と `apiUrl` は、試験で Google の代わりに試験用のサーバーへ接続するために渡す。
function createCal(opts) {
    const {
        token,
        fetch: doFetch = globalThis.fetch,
        apiUrl = CAL_API,
    } = opts;

    /// カレンダーの API を1回呼び出す。キーが無い場合は、サインインの方法を示す文言で例外を投げる。
    async function api(pathAndQuery, init = {}) {
        const access = await token();
        if (!access) {
            throw new Error('Google へのサインインが切れています。⚙ の「同期」からサインインし直してください');
        }
        const r = await doFetch(apiUrl + pathAndQuery, {
            ...init,
            headers: { ...(init.headers || {}), authorization: 'Bearer ' + access },
        });
        if (r.status === 204) return null;
        const text = await r.text();
        if (!r.ok) {
            let why = 'HTTP ' + r.status;
            try { why = JSON.parse(text).error.message || why; } catch { /* JSON でなければ HTTP の状態コードのまま */ }
            // 権限が足りない場合は、カレンダーへのアクセスが許可されていないことを、エラーの文言に書く。
            if (r.status === 401 || r.status === 403) {
                throw new Error('カレンダーへのアクセスが許可されていません（' + why + '）');
            }
            throw new Error(why);
        }
        return text ? JSON.parse(text) : null;
    }

    /// グループカレンダーを1つ作成し、`{ id, name }` を返す。同じ名前でも別のカレンダーになるため、id は呼び出し側が保存する。
    /// 端末のタイムゾーンを指定する（依頼 706）。指定しないと UTC になり、日本では予定の初期値が9時間ずれる。
    async function make(name) {
        const body = { summary: name };
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (zone) body.timeZone = zone;
        const got = await api('/calendars', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
        return { id: got.id, name: got.summary || name };
    }

    /// カレンダーが Google に残っているかを確認する。利用者が Google の画面で削除していた場合は、null を返す。
    async function get(id) {
        try {
            const got = await api('/calendars/' + encodeURIComponent(id));
            return { id: got.id, name: got.summary || '' };
        } catch (e) {
            if (/HTTP 404|Not Found/i.test(e.message)) return null;
            throw e;
        }
    }

    /// カレンダーの名前を変更する。
    async function rename(id, name) {
        await api('/calendars/' + encodeURIComponent(id), {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ summary: name }),
        });
        return { ok: true };
    }

    /// カレンダーを削除する。グループ全員の画面から消えるため、呼び出し側は先に利用者へ確認する。
    /// Google に既に無い場合は、`gone` を付けて削除済みとして返す（依頼 536）。amber の設定から id を外すためである。
    async function drop(id) {
        try {
            await api('/calendars/' + encodeURIComponent(id), { method: 'DELETE' });
            return { ok: true };
        } catch (e) {
            if (/HTTP 404|HTTP 410|Not Found/i.test(e.message)) return { ok: true, gone: true };
            throw e;
        }
    }

    return { make, get, rename, drop, shareUrl, api };
}

module.exports = { createCal, shareUrl, SETTINGS_URL, CAL_API };
