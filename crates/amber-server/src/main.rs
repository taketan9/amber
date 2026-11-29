//! amber のデスクトップ版が呼び出すサーバー。
//!
//! このサーバーは入口であり、判断を持たない。リクエストには `amber_core::api::call` が応答する。
//! iPhone 版の C ABI（`amber-ffi`）が呼び出すのと同じコードである。
//! このサーバーが行うのは、受け取った行を JSON に変換し、応答を行に戻すことだけである。
//!
//! やり取りの形式（cian のデスクトップ版とエンジンが使っている形式と同じ）:
//!
//! * 1 行に JSON オブジェクトを 1 つ書く。リクエストは `{"id":1,"method":"notes","params":{…}}` の形とする
//! * 応答は `{"id":1,"ok":{…}}` か `{"id":1,"error":"…"}` の形とする
//! * 応答には必ず `id` を含める。`id` が無いと、呼び出し側の Promise が解決しないため。
//!   複数のリクエストが同時に送られるので、応答の順番はリクエストの順番と一致しない
//!
//! 標準出力はこのやり取り専用とし、`println!` は使わない。ほかの出力が混ざると、
//! 呼び出し側は「エンジンが壊れた」としか判断できなくなるため。ログは標準エラーに出力する。
use std::io::{BufRead, Write};

fn main() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let answer = answer(&line);
        // 標準出力に書き込めない場合は、何も出力せずに終了する。
        // 書き込めないのはデスクトップ版が終了したためで、異常ではないため。
        if writeln!(out, "{answer}").is_err() || out.flush().is_err() {
            break;
        }
    }
}

/// 1 行のリクエストに 1 行で応答する。この関数から外へ panic を出さない。
fn answer(line: &str) -> serde_json::Value {
    let msg: serde_json::Value = match serde_json::from_str(line) {
        Ok(v) => v,
        // JSON として読めない行にも、エラーを返す。`id` が読めないため、どのリクエストへの応答にもならないが、
        // 通知せずに捨てると原因を調べられないため。呼び出し側は `id` の無い応答をログに出力する。
        Err(e) => return serde_json::json!({ "error": format!("行が JSON ではありません: {e}") }),
    };
    let id = msg["id"].clone();
    let method = msg["method"].as_str().unwrap_or("").to_string();
    let params = if msg["params"].is_object() {
        msg["params"].clone()
    } else {
        serde_json::json!({})
    };
    // 1 つの呼び出しで panic が発生しても、やり取りを続ける。エンジンが終了すると、
    // デスクトップ版で開いていたノートが、未保存の文字も含めて失われるため。
    let got = std::panic::catch_unwind(|| amber_core::api::call(&method, &params));
    match got {
        Ok(Ok(v)) => serde_json::json!({ "id": id, "ok": v }),
        Ok(Err(e)) => serde_json::json!({ "id": id, "error": format!("{e:#}") }),
        Err(_) => serde_json::json!({ "id": id, "error": "amber の内部で処理が異常終了しました。" }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 答えは必ずidを持って帰る() {
        let a = answer(r#"{"id":7,"method":"version","params":{}}"#);
        assert_eq!(a["id"], 7);
        assert!(a["ok"]["amber"].is_string());
        assert_eq!(a["ok"]["desktop"], true, "デスクトップ版として動いている");
    }

    #[test]
    fn 知らない操作でも_id_つきの_error_で返る() {
        let a = answer(r#"{"id":9,"method":"いない"}"#);
        assert_eq!(a["id"], 9);
        assert!(a["error"].as_str().unwrap().contains("いない"));
        assert!(a["ok"].is_null(), "error と ok が同時に立ってはいけない");
    }

    #[test]
    fn 壊れた行でも落ちない() {
        let a = answer("{ これは JSON ではない");
        assert!(a["error"].is_string());
    }

    #[test]
    fn params_が無くても_空の_object_として扱う() {
        // デスクトップ版は、引数の無い操作では `params` を省略する。
        let a = answer(r#"{"id":1,"method":"version"}"#);
        assert_eq!(a["id"], 1);
        assert!(a["error"].is_null());
    }
}
