//! iPhone 版が `amber_core::api` を呼び出すための、C の ABI の入口。文字列の受け渡しだけを行う。
//! 詳しい説明: docs/source-notes.ja.md

use std::ffi::{c_char, CStr, CString};

/// 操作の名前と JSON の引数を受け取り、応答の JSON を返す。null は返さない。
///
/// # Safety
///
/// `method` と `params` は NUL 終端の文字列か null とする。返り値は [`amber_free`] で 1 回だけ解放する。
#[no_mangle]
pub unsafe extern "C" fn amber_call(method: *const c_char, params: *const c_char) -> *mut c_char {
    // panic を捕捉し、iPhone 版が表示できるエラーの JSON にして返す。
    // C の ABI を越えて panic が伝わると、iPhone 版が異常終了する。
    let answer = std::panic::catch_unwind(|| {
        let method = unsafe { cstr(method) };
        let params = unsafe { cstr(params) };
        let params: serde_json::Value = if params.trim().is_empty() {
            serde_json::json!({})
        } else {
            match serde_json::from_str(&params) {
                Ok(v) => v,
                Err(e) => return err(format!("params は JSON ではありません: {e}")),
            }
        };
        match amber_core::api::call(&method, &params) {
            Ok(v) => v,
            Err(e) => err(format!("{e:#}")),
        }
    })
    .unwrap_or_else(|_| err("amber の内部で処理が異常終了しました。".into()));
    into_c(answer)
}

/// [`amber_call`] が返した文字列を解放する。
///
/// # Safety
///
/// `p` は [`amber_call`] が返した解放前のポインタか null とする。null の場合は何もしない。
#[no_mangle]
pub unsafe extern "C" fn amber_free(p: *mut c_char) {
    if !p.is_null() {
        drop(unsafe { CString::from_raw(p) });
    }
}

unsafe fn cstr(p: *const c_char) -> String {
    if p.is_null() {
        return String::new();
    }
    unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()
}

fn into_c(v: serde_json::Value) -> *mut c_char {
    let text = v.to_string();
    // NUL 文字があると C の文字列が途中で切れるため、応答の代わりにエラーを返す。
    // `serde_json` が NUL 文字をエスケープするため、通常は発生しない。
    CString::new(text)
        .unwrap_or_else(|_| CString::new(r#"{"error":"応答に NUL 文字が含まれていたため、応答を返せません。"}"#).unwrap())
        .into_raw()
}

fn err(why: String) -> serde_json::Value {
    serde_json::json!({ "error": why })
}

// C の境界を越えても、応答とエラーを正しく受け取れることを確認する。
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn おかしなリクエストは_クラッシュではなく答えで返る() {
        assert!(amber_core::api::call("いない", &serde_json::json!({})).is_err());
        // 実際の入口（`amber_call`）を通した場合も、エラーは通常の JSON で返ることを確認する。
        // null を受け取った iPhone 版は、何が起きたのかを利用者に伝える手段が無いため。
        let m = CString::new("いない").unwrap();
        let p = CString::new("{}").unwrap();
        let out = unsafe { amber_call(m.as_ptr(), p.as_ptr()) };
        assert!(!out.is_null());
        let text = unsafe { CStr::from_ptr(out) }.to_string_lossy().into_owned();
        unsafe { amber_free(out) };
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert!(v["error"].as_str().unwrap().contains("知らない操作"), "{text}");
    }

    #[test]
    fn null_や壊れた_json_でアプリを道連れにしない() {
        // Swift は null ポインタを渡すことがある。null を受け取っても iPhone 版が異常終了しないことを確認する。
        let out = unsafe { amber_call(std::ptr::null(), std::ptr::null()) };
        assert!(!out.is_null());
        unsafe { amber_free(out) };

        let m = CString::new("notes").unwrap();
        let p = CString::new("{ これは JSON ではない").unwrap();
        let out = unsafe { amber_call(m.as_ptr(), p.as_ptr()) };
        let text = unsafe { CStr::from_ptr(out) }.to_string_lossy().into_owned();
        unsafe { amber_free(out) };
        assert!(text.contains("JSON ではありません"), "{text}");

        // null の解放を許可する。呼び出し側のエラー処理が null を解放することがあるため。
        unsafe { amber_free(std::ptr::null_mut()) };
    }
}
