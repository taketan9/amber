//! ファイルが、読み込んだときから変更されているかを、長さと更新時刻で判定する。
//! 共有フォルダのノートで、ほかの人の保存を上書きしないためである。詳しい説明: docs/source-notes.ja.md

use std::path::Path;
use std::time::SystemTime;

/// 読み込んだ時点でのファイルの状態。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    pub len: u64,
    /// 更新時刻。ファイルシステムが時刻を返さない場合は `None` になり、長さだけで比較する。
    pub modified: Option<SystemTime>,
}

/// ファイルのスタンプを取得する。ファイルが存在しない場合は `None` を返す。
/// `None` も判定に使う。無かったファイルが作成された場合も、変更として扱うためである。
pub fn of(path: &Path) -> Option<Stamp> {
    let m = std::fs::metadata(path).ok()?;
    Some(Stamp { len: m.len(), modified: m.modified().ok() })
}

/// スタンプを取得した後に、ファイルが変更されたかを判定する。削除された場合も、変更として扱う。
/// 削除されたファイルに保存すると、利用者に確認せずにファイルを復活させるためである。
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

/// スタンプを 1 つの文字列にする。画面の側は中身を読まずに保持し、保存の際に返す。
/// 時刻は秒に丸めない。丸めるとファイルの時刻と一致せず、すべての保存が競合として扱われるためである。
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

    /// 開いている間に、ほかの人がファイルを書き換え、長さが変わった場合を確認する。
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

    /// 削除されたファイルを、変更として扱うことを確認する。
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

    /// 同じ長さの書き換えを、時刻で判定できるだけの間を空けて行う。
    /// 同じ 1 秒の中で書き換えた場合は、更新時刻を秒単位で保持するボリュームでは判定できない。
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
