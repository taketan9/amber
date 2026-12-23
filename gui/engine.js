'use strict';
// `amber-server` を子プロセスとして起動し、標準入出力を Promise で呼び出せる形にする。
// 送受信は1行に JSON を1つ書く。応答の順序は入れ替わるため、応答の `id` で呼び出しと対応付ける。

const { spawn } = require('node:child_process');
const readline = require('node:readline');
const path = require('node:path');
const fs = require('node:fs');

/// エンジン（`amber-server`）のパスを返す。配布物では `engine.js` と同じフォルダのものを使う。
/// ソースから起動した場合は release と debug の新しいほうを使う。古いと「知らない操作」のエラーが返るため。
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
                // JSON ではない行は、エンジンが出力したメッセージとしてログに記録する。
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
        // エンジンが終了した場合は、待っている呼び出しをすべて失敗させる。応答が無いまま待ち続けるのを防ぐためである。
        this.child.on('exit', (code) => {
            this.gone = true;
            const dead = new Error(`ambər の処理が停止しました（終了コード ${code}）。ambər を終了してから、開き直してください`);
            for (const { reject } of this.pending.values()) reject(dead);
            this.pending.clear();
        });
        // 閉じる際に終了済みのエンジンへ設定を書き込むと、`write EOF` の `error` イベントが発生する。
        // 処理する関数が無いと Node が例外にするので、`quiet` で受け止める。応答は使わないため、失敗しても支障は無い。
        const quiet = () => { this.gone = true; };
        this.child.stdin.on('error', quiet);
        this.child.on('error', quiet);
    }

    call(method, params = {}) {
        const id = this.next++;
        const line = JSON.stringify({ id, method, params });
        return new Promise((resolve, reject) => {
            if (this.gone || !this.child.stdin.writable) {
                reject(new Error('ambər の処理が停止しています。ambər を終了してから、開き直してください'));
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
