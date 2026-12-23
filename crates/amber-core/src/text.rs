//! ノートを読み込み、読み込んだときと同じ文字コード・BOM・改行コードで書き戻す。
//! 書き込みの途中で失敗しても元の内容が残るように、一時ファイルを経由する。

use std::path::Path;

use anyhow::{Context, Result};

/// 開いたときのファイルの内容と形式。保存する際に、記録した形式のまま書き戻す。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextFile {
    pub lines: Vec<String>,
    pub encoding: Encoding,
    pub bom: bool,
    pub eol: Eol,
    /// 末尾が改行で終わっていたか。記録しないと、編集していないファイルでも、保存で末尾の改行が変わるためである。
    pub trailing_eol: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Encoding {
    Utf8,
    ShiftJis,
    Utf16Le,
    Utf16Be,
}

impl Encoding {
    pub fn decode(self, bytes: &[u8]) -> String {
        let enc = match self {
            Encoding::Utf8 => encoding_rs::UTF_8,
            Encoding::ShiftJis => encoding_rs::SHIFT_JIS,
            Encoding::Utf16Le => encoding_rs::UTF_16LE,
            Encoding::Utf16Be => encoding_rs::UTF_16BE,
        };
        enc.decode(bytes).0.into_owned()
    }

    pub fn encode(self, text: &str) -> Vec<u8> {
        match self {
            Encoding::Utf8 => text.as_bytes().to_vec(),
            Encoding::ShiftJis => encoding_rs::SHIFT_JIS.encode(text).0.into_owned(),
            // encoding_rs は UTF-16 の書き込みに対応していない（読み込みだけ）ため、バイト列を自分で作成する。
            Encoding::Utf16Le => text.encode_utf16().flat_map(u16::to_le_bytes).collect(),
            Encoding::Utf16Be => text.encode_utf16().flat_map(u16::to_be_bytes).collect(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Eol {
    Lf,
    Crlf,
    /// 古い Mac の改行コード。
    Cr,
}

impl Eol {
    pub fn as_str(self) -> &'static str {
        match self {
            Eol::Lf => "\n",
            Eol::Crlf => "\r\n",
            Eol::Cr => "\r",
        }
    }

    /// 最初に現れた改行コードを返す。改行コードが混在しているファイルも、最初の改行コードにそろえる。
    pub fn detect(text: &str) -> Eol {
        match text.find('\n') {
            Some(0) => Eol::Lf,
            Some(i) if text.as_bytes()[i - 1] == b'\r' => Eol::Crlf,
            Some(_) => Eol::Lf,
            None if text.contains('\r') => Eol::Cr,
            None => Eol::Lf,
        }
    }
}

/// 読み込むファイルの大きさの上限。人が書いたノートは、写真を埋め込んでも上限より十分に小さい。
const MAX_BYTES: u64 = 32 * 1024 * 1024;

/// `path` をテキストとして読み込む。タブは空白に展開しない。
/// 展開して保存すると、編集していない行が書き換わるためである。
pub fn read(path: &Path) -> Result<TextFile> {
    let meta = std::fs::metadata(path).with_context(|| format!("{} の情報を取得できません", path.display()))?;
    if meta.is_dir() {
        anyhow::bail!("フォルダのため、ノートとして開けません");
    }
    if meta.len() > MAX_BYTES {
        anyhow::bail!("{} MB を超えるファイルのため、ノートとして開けません", MAX_BYTES / (1024 * 1024));
    }
    let bytes = std::fs::read(path).with_context(|| format!("{} を読み込めません", path.display()))?;
    // UTF-16 の半角文字は片方のバイトが 0 になるため、UTF-16 の BOM があれば、バイナリファイルと判定しない。
    let utf16 = bytes.starts_with(&[0xFF, 0xFE]) || bytes.starts_with(&[0xFE, 0xFF]);
    if !utf16 && bytes.iter().take(8000).any(|b| *b == 0) {
        anyhow::bail!("バイナリファイルのため、ノートとして開けません");
    }
    let (encoding, bom) = match () {
        _ if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) => (Encoding::Utf8, true),
        _ if bytes.starts_with(&[0xFF, 0xFE]) => (Encoding::Utf16Le, true),
        _ if bytes.starts_with(&[0xFE, 0xFF]) => (Encoding::Utf16Be, true),
        _ => {
            // 先に UTF-8 として読み込み、読み込めない場合は Shift_JIS として読み込む。
            // 古いノートには、Shift_JIS で保存したものがあるためである。
            let (_, _, bad) = encoding_rs::UTF_8.decode(&bytes);
            if bad {
                let (_, _, sjis_bad) = encoding_rs::SHIFT_JIS.decode(&bytes);
                if sjis_bad {
                    anyhow::bail!("文字コードが UTF-8 でも Shift_JIS でもないため、開けません");
                }
                (Encoding::ShiftJis, false)
            } else {
                (Encoding::Utf8, false)
            }
        }
    };
    let text = encoding.decode(&bytes);
    let eol = Eol::detect(&text);
    let trailing_eol = text.ends_with('\n') || text.ends_with('\r');
    // `lines()` は CR だけの改行を区切らないため、LF に変えてから行に分ける。
    // 分けないと、行の中に CR が残り、保存のたびに末尾の改行が増えるためである。
    let text = if eol == Eol::Cr { text.replace('\r', "\n") } else { text };
    Ok(TextFile { lines: text.lines().map(str::to_string).collect(), encoding, bom, eol, trailing_eol })
}

/// 読み込んだときの文字コード・BOM・改行コードのまま書き戻す。
/// 形式を変えると、1 行も編集していないファイルの全行が、同期先で差分になるためである。
pub fn write(path: &Path, file: &TextFile) -> Result<()> {
    let sep = file.eol.as_str();
    let mut text = file.lines.join(sep);
    if file.trailing_eol {
        text.push_str(sep);
    }
    let mut bytes = Vec::new();
    if file.bom {
        bytes.extend_from_slice(match file.encoding {
            Encoding::Utf8 => &[0xEF, 0xBB, 0xBF][..],
            Encoding::Utf16Le => &[0xFF, 0xFE][..],
            Encoding::Utf16Be => &[0xFE, 0xFF][..],
            Encoding::ShiftJis => &[][..],
        });
    }
    if file.encoding == Encoding::ShiftJis {
        // Shift_JIS で書けない文字がある場合は、書き込まずにエラーを返す（依頼 677）。
        // encoding_rs は書けない文字を `&#128512;` のような数値参照に置き換え、成功と返すためである。
        let lost = not_in_shift_jis(&text);
        if !lost.is_empty() {
            anyhow::bail!(
                "このノートは Shift_JIS で保存しています。次の字は Shift_JIS に無いので保存できません: {}",
                lost.iter().collect::<String>()
            );
        }
    }
    bytes.extend_from_slice(&file.encoding.encode(&text));
    put(path, &bytes).with_context(|| format!("{} に書き込めません", path.display()))
}

/// Shift_JIS で書けない文字を返す（重複を除き、現れた順に並べる）。
fn not_in_shift_jis(text: &str) -> Vec<char> {
    let mut out: Vec<char> = Vec::new();
    if !encoding_rs::SHIFT_JIS.encode(text).2 {
        return out;
    }
    let mut buf = [0u8; 4];
    for c in text.chars() {
        if !out.contains(&c) && encoding_rs::SHIFT_JIS.encode(c.encode_utf8(&mut buf)).2 {
            out.push(c);
        }
    }
    out
}

/// 一時ファイルに書き込んでから、元のファイルと置き換える（依頼 677）。書き込みの途中で失敗しても、元の内容を残す。
/// シンボリックリンクの場合はリンク先を書き換え、権限も引き継ぐ。
pub(crate) fn put(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut name = real.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".amber-part");
    let tmp = real.with_file_name(name);
    let done = std::fs::write(&tmp, bytes).and_then(|_| {
        if let Ok(m) = std::fs::metadata(&real) {
            let _ = std::fs::set_permissions(&tmp, m.permissions());
        }
        std::fs::rename(&tmp, &real)
    });
    if done.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    done
}

/// まだ存在しないノートを書くための初期値。UTF-8 と LF とする。
impl Default for TextFile {
    fn default() -> Self {
        TextFile {
            lines: Vec::new(),
            encoding: Encoding::Utf8,
            bom: false,
            eol: Eol::Lf,
            trailing_eol: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 読んだ姿のまま書き戻す() {
        let dir = tempfile::tempdir().unwrap();
        for (bytes, enc, eol, bom) in [
            (b"\xe3\x81\x82\r\n\xe3\x81\x84\r\n".to_vec(), Encoding::Utf8, Eol::Crlf, false),
            (b"\xef\xbb\xbfa\nb\n".to_vec(), Encoding::Utf8, Eol::Lf, true),
            (b"\x82\xa0\r\n\x82\xa2\r\n".to_vec(), Encoding::ShiftJis, Eol::Crlf, false),
        ] {
            let at = dir.path().join("n.md");
            std::fs::write(&at, &bytes).unwrap();
            let f = read(&at).unwrap();
            assert_eq!((f.encoding, f.eol, f.bom), (enc, eol, bom));
            write(&at, &f).unwrap();
            assert_eq!(std::fs::read(&at).unwrap(), bytes, "書き戻して同じ byte にならない");
        }
    }

    #[test]
    fn 末尾の改行の有無を憶えている() {
        let dir = tempfile::tempdir().unwrap();
        let at = dir.path().join("n.md");
        std::fs::write(&at, b"a\nb").unwrap();
        let f = read(&at).unwrap();
        assert!(!f.trailing_eol);
        write(&at, &f).unwrap();
        assert_eq!(std::fs::read(&at).unwrap(), b"a\nb");
    }
}

#[cfg(test)]
mod tests_675 {
    use super::*;

    // 依頼 677: Shift_JIS に無い文字は、`&#128512;` に置き換えて書き込まず、エラーを返すことを確認する。
    #[test]
    fn shift_jis_に無い字は書かずに断る() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("sj.md");
        std::fs::write(&p, encoding_rs::SHIFT_JIS.encode("あい").0).unwrap();
        let mut f = read(&p).unwrap();
        assert_eq!(f.encoding, Encoding::ShiftJis);
        f.lines = vec!["あい😀髙".to_string()];
        let e = write(&p, &f).unwrap_err();
        assert!(format!("{e:#}").contains('😀'), "{e:#}");
        assert_eq!(read(&p).unwrap().lines, vec!["あい".to_string()], "元のまま残る");
    }

    // 依頼 677: 一時ファイルを経由して書き込み、書き込んだ後に一時ファイルが残らないことを確認する。
    #[test]
    fn 仮の名を経て書き_残骸を残さない() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("n.md");
        std::fs::write(&p, "old\n").unwrap();
        let mut f = read(&p).unwrap();
        f.lines = vec!["new".to_string()];
        write(&p, &f).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "new\n");
        let names: Vec<_> = std::fs::read_dir(d.path()).unwrap().flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(names, vec!["n.md".to_string()]);
        // 書き込めない場所を渡した場合は、エラーを返す。
        assert!(put(&d.path().join("無い/x.md"), b"x").is_err());
    }

    /// UTF-16 のファイルは半角文字の片方のバイトが 0 になるが、BOM があれば文字のファイルとして読むことを確認する。
    #[test]
    fn utf16のノートを_バイナリファイルと判定しない() {
        let dir = tempfile::tempdir().unwrap();
        for (bom, bytes) in [
            ([0xFF, 0xFE], "# abc\r\n日本\r\n".encode_utf16().flat_map(u16::to_le_bytes).collect::<Vec<_>>()),
            ([0xFE, 0xFF], "# abc\r\n日本\r\n".encode_utf16().flat_map(u16::to_be_bytes).collect::<Vec<_>>()),
        ] {
            let p = dir.path().join("メモ帳.md");
            let whole = [&bom[..], &bytes[..]].concat();
            std::fs::write(&p, &whole).unwrap();
            let f = read(&p).unwrap();
            assert_eq!(f.lines, ["# abc", "日本"]);
            write(&p, &f).unwrap();
            assert_eq!(std::fs::read(&p).unwrap(), whole);
        }
        let p = dir.path().join("絵.md");
        std::fs::write(&p, b"PNG\0\0").unwrap();
        assert!(read(&p).is_err());
    }

    /// 改行が CR だけのファイルを行に分け、保存しても末尾の改行が増えないことを確認する。
    #[test]
    fn 改行がcrだけのファイルは_保存しても変わらない() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("古い.md");
        for whole in ["一行\r二行\r", "一行\r二行", "一行\r\r二行\r"] {
            std::fs::write(&p, whole).unwrap();
            for _ in 0..2 {
                let f = read(&p).unwrap();
                assert!(f.lines.iter().all(|l| !l.contains('\r')), "{:?}", f.lines);
                write(&p, &f).unwrap();
            }
            assert_eq!(std::fs::read_to_string(&p).unwrap(), whole);
        }
    }
}
