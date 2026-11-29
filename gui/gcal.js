'use strict';
// Google カレンダーとの接続。**グループカレンダーを1つ作成する処理だけを持つ。**
//
// 予定の読み書きはこのファイルを通らない。端末のカレンダー（EventKit・`amber-cal`）が行う。
// amber が作成したカレンダーは、Google アカウントを接続している Mac と iPhone に同期されるため。
// そのため**通信が必要なのは「作成」と「招待」のときだけ**で、日々の読み書きでは通信しない。
//
// # スコープは `calendar.app.created` の1つだけ
//
// このスコープで可能な操作は「アプリが自分で作った二次カレンダーだけを作成・閲覧・変更・削除」である。
// Drive の `drive.file` と同じ考え方で、**利用者のメインのカレンダーには一切アクセスしない**。
// `calendar.app.created` は Google の区分で**非機密**（審査が不要）である。
//
// # 招待だけは、この処理を通らない
//
// 人を招待する API（`Acl: insert`）には `calendar.acls` が必要で、そちらは
// **機密**（審査が必要）である。そのため現在は、**そのカレンダーの共有設定のページを開き、
// 利用者にメールアドレスを入力してもらう**（本人の決定）。一般公開の際は、審査を通して
// amber の中で招待を完結させる。
//
// # キーは Drive と同じものを使う
//
// `createDrive` の `token()` をそのまま渡す。**サインインを二度させないためである。**
// 利用者から見れば「Google に接続する」操作は1回であるべきため。カレンダーの権限だけは、
// **必要になった時点で**追加する（`drive.signIn({ scope })`）。

const CAL_API = 'https://www.googleapis.com/calendar/v3';

/// カレンダーの設定ページ。**利用者がこのページで、グループの人を招待する。**
///
/// Google はこの URL に、カレンダーの id を base64 にして埋め込む（末尾の `=` は除く）。
/// この形式は、Google の画面が表示する URL と一字一句同じである。
/// id が無い場合のために、設定ページの入口の URL も持っておく。
const SETTINGS_URL = 'https://calendar.google.com/calendar/u/0/r/settings';

function shareUrl(id) {
    if (!id) return SETTINGS_URL;
    const tag = Buffer.from(String(id), 'utf8').toString('base64').replace(/=+$/, '');
    return SETTINGS_URL + '/calendar/' + encodeURIComponent(tag);
}

/// Google カレンダーとの接続を作成する。**キーの取得方法は呼び出し側が渡す**（通常は Drive と同じキー、試験では試験用のキー）。
///
/// - `token()`: 現在使えるキーを返す（無い場合は null）
/// - `fetch`: 初期値は Node の fetch
/// - `apiUrl`: 試験で、試験用の Google の代わりのサーバーに接続するため
function createCal(opts) {
    const {
        token,
        fetch: doFetch = globalThis.fetch,
        apiUrl = CAL_API,
    } = opts;

    /// カレンダーの API を1回呼び出す。キーが無い場合は、**利用者が対処できる文言で**エラーを返す。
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
            // **権限が足りない場合は、そのことを文言で伝える。** 「HTTP 403」だけでは、もう一度
            // サインインすれば直ることが利用者に分からないため。
            if (r.status === 401 || r.status === 403) {
                throw new Error('カレンダーへのアクセスが許可されていません（' + why + '）');
            }
            throw new Error(why);
        }
        return text ? JSON.parse(text) : null;
    }

    /// グループカレンダーを1つ作成する。返す値は `{ id, name }`。
    ///
    /// **同じ名前でも、作成するたびに別のカレンダーになる。** 2つ作成するとグループの予定が
    /// 2つに分かれるため、**作成済みかどうかは呼び出し側が記録する**（設定に id を保存する）。
    /// ここで名前から検索し直さないのは、`calendar.app.created` に一覧を読む権限が無いためである。
    ///
    /// **タイムゾーンを指定する**（依頼 706）。指定しないと Google は UTC で作成するため。
    /// UTC のカレンダーに Google の画面から予定を追加すると、9時間ずれた時刻が初期値になる。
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

    /// そのカレンダーが、まだ Google にあるかを確認する。**削除されていた場合は null を返す。**
    ///
    /// 利用者が Google の画面でカレンダーを削除することがあり、その場合 amber が記録している id は
    /// 使えなくなる。通知せずに空の月を表示するのではなく、「もうありません」と表示できるようにするため。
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

    /// カレンダーを削除する。**呼び出し側は、押下の前に「グループの人からも消えます」と表示すること。**
    /// グループカレンダーは、所有者が削除すると全員の画面から消えるため。
    ///
    /// **もう向こうに無ければ、消し終わっている**（依頼 536）。つまり、Google に既に無い場合は削除済みとして扱う。
    /// 利用者が Google の画面で先に削除していることがあり、その場合に「Not Found」で処理を止めると、
    /// **amber の設定に残った id を永久に外せなくなるため。** その場合は `gone` で、既に無かったことを返す。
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
