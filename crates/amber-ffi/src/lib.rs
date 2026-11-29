//! iPhone 版がノートの機能を呼び出すための入口。
//!
//! デスクトップ版は `amber-server` をパイプ経由で呼び出し、操作名と JSON を渡して JSON を受け取る。
//! iPhone 版も同じやり取りを行い、経路が C の ABI になる点だけが異なる。
//!
//! 公開する関数は 1 つ（`amber_call`）だけにする。C の ABI で公開した関数は、ブリッジング
//! ヘッダーにも同じ宣言が必要になり、手作業で突き合わせて保守することになるため。
//! 関数を増やすと、操作を 1 つ追加するたびに 3 か所の修正が必要になる。
//! 3 か所目は Xcode の中にあり、このクレートの試験からは確認できない。
//! 入口が 1 つであれば、`amber_core::api` の match に分岐を追加するだけで済む。
//!
//! このクレートは判断を持たない。タイトルの決め方も抜粋の切り方も `amber_core::note` にあり、
//! デスクトップ版も同じコードを使う。このクレートは文字列の受け渡しだけを行う。

use std::ffi::{c_char, CStr, CString};

/// リクエストを処理して応答を返す。引数はどちらも UTF-8 の C 文字列で、返り値は JSON である。
/// 返り値は呼び出し側が [`amber_free`] で解放する。
///
/// # Safety
///
/// `method` と `params` は NUL 終端の文字列か null とする。返したポインタの所有権は
/// 呼び出し側に移り、解放には [`amber_free`] だけを使う。この関数は null を返さない。
#[no_mangle]
pub unsafe extern "C" fn amber_call(method: *const c_char, params: *const c_char) -> *mut c_char {
    // panic を捕捉し、iPhone 版が表示できるエラーの JSON にして返す。
    // C の ABI を越えて panic が巻き戻るのは未定義動作であり、呼び出し元の iPhone 版が
    // 利用者に何も表示せずに終了してしまうため。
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
/// `p` はこのライブラリが返した、まだ解放していないポインタ。null を渡しても
/// よく、その場合は何もしない（呼び出し側のエラー処理がそこを通る）。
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
    // 応答の途中に NUL 文字がある場合は、応答の代わりにエラーを返す。
    // NUL 文字があると C の境界で応答が途中で切れ、通知せずに不完全な JSON を返すことになるため。
    // `serde_json` が NUL 文字をエスケープするので、通常は発生しない。
    CString::new(text)
        .unwrap_or_else(|_| CString::new(r#"{"error":"応答に NUL 文字が含まれていたため、応答を返せません。"}"#).unwrap())
        .into_raw()
}

fn err(why: String) -> serde_json::Value {
    serde_json::json!({ "error": why })
}

// 入口そのものの試験。判断の内容は `amber_core::api` の試験が確認している。
// ここでは、C の境界を越えても応答が壊れないことだけを確認する。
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
