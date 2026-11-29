/* amber の core を Swift から呼び出すためのヘッダー。
 *
 * 公開する関数は 2 つだけにする。C の ABI は Swift の側で手作業で宣言し直す必要があり、
 * 関数が増えるほど宣言の食い違いが起きやすくなるため。
 * amber の core への問い合わせは、すべて `amber_call` を通す。
 *
 *     let out = amber_call("notes", "{\"path\":\"/…/notes\"}")
 *     defer { amber_free(out) }
 *     let json = String(cString: out!)
 *
 * `method` と `params` は UTF-8 とする。`params` は JSON オブジェクト（引数が無い場合は ""）である。
 * 応答は必ず JSON オブジェクトで、NULL にはならない。エラーは {"error":"…"} の形で返る。
 * つまり、呼び出しの失敗を知る方法はこの 1 つだけである。
 *
 * **応答の所有権は呼び出し側にある。** `amber_call` が返した文字列は、必ず 1 回だけ
 * `amber_free` に渡す。`amber_free(NULL)` は許可しているため、エラー処理では条件なしで呼び出してよい。
 *
 * 操作の例は "version"・"notes"・"read"・"write"・"new" である。
 * 各操作の引数と返り値は crates/amber-core/src/api.rs を参照する。
 */
#ifndef AMBER_H
#define AMBER_H

#ifdef __cplusplus
extern "C" {
#endif

char *amber_call(const char *method, const char *params);
void amber_free(char *p);

#ifdef __cplusplus
}
#endif

#endif /* AMBER_H */
