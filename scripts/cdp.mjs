// 起動済みのデスクトップ版に、CDP（Chrome DevTools Protocol）で接続する。
// 総ざらい（walk-harness.mjs）と総当たり（grid.mjs）が共用する。

/// ポート `port` のデスクトップ版の画面に接続し、開いた WebSocket を返す。
export async function openPage(port) {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    const page = tabs.find((x) => x.type === 'page');
    if (!page) {
        console.error(`デスクトップ版が見つかりません。ポート ${port} で起動しているか確認してください。`);
        process.exit(2);
    }
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((go, no) => { ws.onopen = go; ws.onerror = no; });
    return ws;
}

/// 画面が出力したエラー（console の error と assert、および例外）の文を返す。ほかの通知の場合は null を返す。
export function noiseOf(m) {
    if (m.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(m.params.type)) {
        return 'console: ' + m.params.args
            .map((a) => a.value ?? a.description ?? '?').join(' ').slice(0, 200);
    }
    if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params.exceptionDetails;
        return '例外: ' + String(d.exception?.description || d.text).split('\n')[0].slice(0, 200);
    }
    return null;
}
