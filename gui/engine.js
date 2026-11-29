'use strict';
// `amber-server` を子プロセスとして起動し、その標準入出力を Promise で呼び出せる形にする。
//
// 送信も受信も、1行に JSON を1つ書く。応答は呼び出しの `id` を持っているため、
// 複数の呼び出しを同時に送っても、応答の順序に依存しなくてよい。
// ディレクトリの読み取りがキー入力の処理より遅くなると、応答の順序は入れ替わるため。
//
// cian の `gui/engine.js` と同じ構造である。**コピーしたのは通信の処理だけで、判断は
// コピーしていない。** 判断を返すのは `amber_core::api` だけである。

const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');

/// エンジン（`amber-server`）のパスを返す。配布物とソースからの起動の両方に対応する。
///
/// 配布物では、`engine.js` と同じフォルダにある。ソースから起動する場合は `target/` の下にあり、
/// **release と debug のうち、更新日時が新しいほうを使う。**
///
/// release を常に優先すると、古い release のビルドが残っている場合に、新しく
/// `cargo build` した debug が使われないため。その場合デスクトップ版は古いエンジンを呼び出し、
/// 新しく追加した操作に「知らない操作」というエラーが返る。
function enginePath() {
    const exe = process.platform === 'win32' ? 'amber-server.exe' : 'amber-server';
    const beside = path.join(__dirname, exe);
    if (fs.existsSync(beside)) return beside;
    const built = ['release', 'debug']
        .map((profile) => path.join(__dirname, '..', 'target', profile, exe))
        .filter((p) => fs.existsSync(p))
        .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (built.length) return built[0];
    throw new Error('amber-server が見つかりません。cargo build -p amber-server でビルドしてください');
}

class Engine {
    constructor() {
        this.next = 1;
        this.pending = new Map();
        this.child = spawn(enginePath(), [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
        readline.createInterface({ input: this.child.stdout }).on('line', (line) => {
            let msg;
            try {
                msg = JSON.parse(line);
            } catch {
                // JSON ではない行。エンジンが出力した内容は、ログに記録する。
                // 捨てると、後から見たときにエンジンが何も出力しなかったように見えるため。
                console.error('engine said:', line);
                return;
            }
            const waiting = this.pending.get(msg.id);
            if (!waiting) return;
            this.pending.delete(msg.id);
            if (msg.error) waiting.reject(new Error(msg.error));
            else waiting.resolve(msg.ok);
        });
        this.child.stderr.on('data', (b) => console.error('engine:', String(b).trimEnd()));
        // エンジンが終了した場合は、待っている呼び出しをすべて失敗させる。呼び出し側を永久に待たせないため。
        this.child.on('exit', (code) => {
            this.gone = true;
            const dead = new Error(`エンジンが止まりました (exit ${code})`);
            for (const { reject } of this.pending.values()) reject(dead);
            this.pending.clear();
        });
        // **デスクトップ版を閉じる際の書き込みでは、エンジンが既に終了していることがある。**
        // 閉じる直前には設定（大きさ・見た目・開いていたノート）を保存し、そのどれもがエンジンの呼び出しになる。
        // 閉じたパイプへの書き込みは `write EOF` になり、処理する関数が無い `error` として
        // Node が例外にするため、ここで受け止める。閉じかけのエンジンへの書き込みの失敗は
        // 不具合ではない。どのみち応答は使わないため。
        const quiet = () => { this.gone = true; };
        this.child.stdin.on('error', quiet);
        this.child.on('error', quiet);
    }

    call(method, params = {}) {
        const id = this.next++;
        const line = JSON.stringify({ id, method, params });
        return new Promise((resolve, reject) => {
            if (this.gone || !this.child.stdin.writable) {
                reject(new Error('エンジンが動いていません'));
                return;
            }
            this.pending.set(id, { resolve, reject });
            this.child.stdin.write(line + '\n', (e) => {
                if (!e) return;
                this.pending.delete(id);
                reject(e);
            });
        });
    }

    stop() {
        this.gone = true;
        this.child.kill();
    }
}

module.exports = { Engine };
