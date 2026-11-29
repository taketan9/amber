//! ファイルが、読み込んだときから変更されているかを判定する。
//!
//! **保存の前に、ファイルが読み込んだときと同じかを確認する。** 確認しないと、共有ドライブ上の
//! 1 つのノートを 2 人で編集して両方が保存したとき、後の保存が先の保存を通知せずに上書きし、
//! 画面には何も表示されないため。cian の保存は、文字コード・BOM・改行コードは読み込んだときのまま
//! 維持していたが、この確認は行っていなかった。
//!
//! この問題は共有フォルダ（同期された OneDrive、WebDAV でマウントした SharePoint、NFS のホーム）
//! で必ず起こりうる。検出に必要なのは `metadata` を 1 回呼び出すことだけである。
//!
//! **この方法で検出できない変更**: 同じ 1 秒の中で行われ、長さも変わらない変更。
//! ボリュームによっては mtime が秒単位までしか保持されないため、この組み合わせは
//! 実際に起こりうる。検出するには読み込みのたびに中身のハッシュを計算することになり、
//! この小さな漏れのために、開くたびにファイルサイズ分の処理が必要になる。
//! そのため、長さとタイムスタンプが両方一致した場合、この関数は「変更されていない」と
//! 判定するが、その判定は誤っていることがある。

use std::path::Path;
use std::time::SystemTime;

/// 読み込んだ時点でのファイルの状態。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    pub len: u64,
    /// ファイルシステムが時刻を返さない場合は `None` になる。時刻の無いスタンプは
    /// 長さだけで比較することになり、判定の精度は下がるが、よくある変更は
    /// それでも検出できる。
    pub modified: Option<SystemTime>,
}

/// ファイルのスタンプを取得する。ファイルが存在しない場合は `None` を返し、`None` も判定に使う。
/// 何も無かった場所にファイルが作成されていれば、それは変更であるため。
pub fn of(path: &Path) -> Option<Stamp> {
    let m = std::fs::metadata(path).ok()?;
    Some(Stamp { len: m.len(), modified: m.modified().ok() })
}

/// 利用者が知らないあいだにファイルが変更されたかを判定する。
///
/// *削除された*ファイルも変更として扱う。そのまま保存すると、誰にも確認せずにファイルを
/// 復活させることになり、削除は誰かが意図して行った操作であるため。
pub fn changed(path: &Path, since: &Stamp) -> bool {
    match of(path) {
        Some(now) => now != *since,
        None => true,
    }
}

/// 利用者に表示する文言を作る。「何かが違う」ではなく「何が違うか」を書く。
pub fn describe(path: &Path, since: &Stamp) -> String {
    let name = path
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.display().to_string());
    match of(path) {
        None => format!("{name} は消えています"),
        Some(now) if now.len != since.len => {
            let (a, b) = (since.len, now.len);
            format!("{name} は開いたあとで変わっています（{a} → {b} バイト）")
        }
        Some(_) => format!("{name} は開いたあとで更新されています"),
    }
}

/// スタンプを 1 つの文字列にする。スタンプをあとで返す必要がある呼び出し側のために使う（`api` が `stamp` として画面に渡す）。
///
/// **時刻を秒に丸めない。** iPhone 版はノートを読み込むときにスタンプを JSON で受け取り、保存時に
/// そのスタンプを返す。秒に丸めたスタンプは元のファイルのスタンプと一致しなくなるため、
/// 保存のたびに、誰も編集していないのに競合が報告される。
///
/// 文字列の中身は意図的に非公開の形式にしてある。呼び出し側は保存して返すだけで、このモジュールの
/// 外側が「長さと時刻である」ことを知る必要はないため。
pub fn token(s: &Stamp) -> String {
    match s.modified.and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()) {
        Some(d) => format!("{}:{}.{}", s.len, d.as_secs(), d.subsec_nanos()),
        // 時刻を返さないファイルシステムの場合は、時刻を `-` とする。長さだけでは判定の精度が下がるが、
        // よくある変更は検出できる。存在しない時刻を作ると、判定を誤るため。
        None => format!("{}:-", s.len),
    }
}

/// [`token`] が作成した文字列を読み戻す。それ以外の文字列の場合は `None` を返す。
pub fn from_token(t: &str) -> Option<Stamp> {
    let (len, time) = t.split_once(':')?;
    let len: u64 = len.parse().ok()?;
    if time == "-" {
        return Some(Stamp { len, modified: None });
    }
    let (secs, nanos) = time.split_once('.')?;
    let d = std::time::Duration::new(secs.parse().ok()?, nanos.parse().ok()?);
    Some(Stamp { len, modified: Some(std::time::UNIX_EPOCH + d) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write(p: &Path, s: &str) {
        let mut f = std::fs::File::create(p).unwrap();
        f.write_all(s.as_bytes()).unwrap();
    }

    #[test]
    fn 触っていないファイルは変わっていない() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("note.md");
        write(&p, "one\n");
        let s = of(&p).unwrap();
        assert!(!changed(&p, &s));
    }

    /// このモジュールの目的となる場合を確認する。開いているあいだに誰かがファイルを書き換えた場合である。
    #[test]
    fn 長さが違えば変更() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("note.md");
        write(&p, "one\n");
        let s = of(&p).unwrap();
        write(&p, "one\ntwo\n");
        assert!(changed(&p, &s));
        assert!(describe(&p, &s).contains("4 → 8"), "{}", describe(&p, &s));
    }

    /// **削除されたファイルは変更として扱う。** 保存するとファイルが復活してしまい、削除は
    /// 誰かが意図して行った操作であるため。
    #[test]
    fn 消えたファイルは変更() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("note.md");
        write(&p, "one\n");
        let s = of(&p).unwrap();
        std::fs::remove_file(&p).unwrap();
        assert!(changed(&p, &s));
        assert!(describe(&p, &s).contains("消えています"));
    }

    #[test]
    fn 往復したスタンプは同じスタンプ() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("note.md");
        write(&p, "one\n");
        let s = of(&p).unwrap();
        // 「ほぼ等しい」ではなく完全に一致することを確認する。`changed` は等価比較のため、受け渡しの
        // 途中で 1 ナノ秒でも失われたスタンプは「変更された」と判定されるため。
        assert_eq!(from_token(&token(&s)), Some(s.clone()));
        assert!(!changed(&p, &from_token(&token(&s)).unwrap()));
        // 時刻を返さないファイルシステムでも、文字列への変換と読み戻しができることを確認する。
        let no_time = Stamp { len: 12, modified: None };
        assert_eq!(from_token(&token(&no_time)), Some(no_time));
        // 壊れた入力は、推測せずに拒否することを確認する。
        assert_eq!(from_token("あ"), None);
        assert_eq!(from_token("12:x.y"), None);
    }

    /// 同じ長さの書き換えを、判定できるだけの時間を空けて行う。
    /// （1 秒以内の書き換えは判定できない。この制限はモジュールの冒頭に書いてある。）
    #[test]
    fn 長さが同じでも時刻が違えば変更() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("note.md");
        write(&p, "one\n");
        let s = of(&p).unwrap();
        // sleep せずに更新日時を過去に戻す。1 秒待つ試験は時間がかかり、実行されなくなりやすいため。
        let old = std::fs::metadata(&p).unwrap().modified().unwrap()
            - std::time::Duration::from_secs(120);
        std::fs::OpenOptions::new().write(true).open(&p).unwrap().set_modified(old).unwrap();
        assert!(changed(&p, &s));
    }
}
