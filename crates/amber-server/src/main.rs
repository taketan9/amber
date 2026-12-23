//! デスクトップ版が呼び出すサーバー。1 行の JSON を受け取り、`amber_core::api::call` の結果を 1 行の JSON で返す。
//! 標準出力は応答専用とし、ログは標準エラーに出力する。詳しい説明: docs/source-notes.ja.md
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

/// 1 行のリクエストに 1 行で応答する。panic はエラーの応答に変え、関数の外へ出さない。
fn answer(line: &str) -> serde_json::Value {
    let msg: serde_json::Value = match serde_json::from_str(line) {
        Ok(v) => v,
        // JSON として読めない行には、`id` の無いエラーを返す。`id` を読めず、リクエストと対応付けられないためである。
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
