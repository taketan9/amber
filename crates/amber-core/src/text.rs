//! ノートを読み込み、**読み込んだときと同じ形式で**書き戻す。
//!
//! cian-core の `grepedit::read_text` / `write_text` と同じ処理を、このモジュールに書き直した。
//! cian-core の関数は `crate::cloud`（OneDrive のプレースホルダの判定）と
//! `crate::viewer`（さらに `crate::office`：SharePoint の文書から本文を取り出す 895 行）に
//! 依存しており、ノートを開くためにそこまでの機能は不要なため。
//!
//! **動作を 1 つだけ変えた。** cian-core はクラウドにしか無いファイルを
//! 「まだダウンロードされていない」として読み込まない。grep が何百ものファイルを読むとき、そのたびに
//! ダウンロードが始まらないようにするための動作で、grep では正しい。**利用者が開くように指示した
//! 1 つのノートでは逆**で、読み込まないと「同期しているのに開けない」状態になる。
//! そのため、このモジュールはダウンロードしてから開く。

use std::path::Path;

use anyhow::{Context, Result};

/// 開いたときのファイルの内容と形式。保存では、ここに記録した形式のまま書き戻す。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextFile {
    pub lines: Vec<String>,
    pub encoding: Encoding,
    pub bom: bool,
    pub eol: Eol,
    /// 末尾が改行で終わっていたか。**記録しないと、保存のたびに差分が発生する。**
    /// 無かった改行を追加するか、あった改行を削除するかのどちらかを、
    /// 編集していないファイルに対して行うことになるため。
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
    /// 古い Mac の改行コード。ほとんど使われないが、LF と CRLF を扱うなら、CR を追加する手間はほとんど無いため対応する。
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

    /// **最初に現れた改行コードで決める。** 改行コードが混在しているファイルもあるが、その場合は
    /// 最初に現れた改行コードが、書いた人の意図にいちばん近いため。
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

/// この大きさを超えるファイルは読み込まない。ノートは人が書いた文章であり、この大きさを超える
/// ファイルはノートではないため（写真を埋め込んだ .md でも、大きさの桁が違う）。
const MAX_BYTES: u64 = 32 * 1024 * 1024;

/// `path` を文章として読み込む。タブはタブのまま読み込む。画面で桁を揃えるための
/// タブの展開は表示側が行う処理で、保存に含めると編集していない行が書き換わるため。
pub fn read(path: &Path) -> Result<TextFile> {
    let meta = std::fs::metadata(path).with_context(|| format!("{} の情報を取得できません", path.display()))?;
    if meta.is_dir() {
        anyhow::bail!("フォルダのため、ノートとして開けません");
    }
    if meta.len() > MAX_BYTES {
        anyhow::bail!("{} MB を超えるファイルのため、ノートとして開けません", MAX_BYTES / (1024 * 1024));
    }
    let bytes = std::fs::read(path).with_context(|| format!("{} を読み込めません", path.display()))?;
    if bytes.iter().take(8000).any(|b| *b == 0) {
        anyhow::bail!("バイナリファイルのため、ノートとして開けません");
    }
    let (encoding, bom) = match () {
        _ if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) => (Encoding::Utf8, true),
        _ if bytes.starts_with(&[0xFF, 0xFE]) => (Encoding::Utf16Le, true),
        _ if bytes.starts_with(&[0xFE, 0xFF]) => (Encoding::Utf16Be, true),
        _ => {
            // 先に UTF-8 として読み込み、読み込めない場合は Shift_JIS として読み込む。grep と同じ順で、
            // 古いファイルには Shift_JIS のものがまだあるため。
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
    Ok(TextFile { lines: text.lines().map(str::to_string).collect(), encoding, bom, eol, trailing_eol })
}

/// 読んだときの文字コード・BOM・改行のまま書き戻す。
///
/// **Shift_JIS で CRLF のノートは、Shift_JIS と CRLF のまま書き戻す。** iPhone 版が UTF-8 と LF で
/// 保存し直すと、Mac 側では 1 行も編集していないファイルの全行が差分になるため。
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
        // **Shift_JIS で書けない文字があれば、書き込まずにエラーを返す**（依頼 677）。encoding_rs は
        // 書けない文字を `&#128512;` のような数値参照に置き換えて「成功」と返すため、
        // 保存できたように見えても、開き直すと本文に `&#128512;` が入っているため。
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

/// **一時的な名前のファイルに書き込んでから、元のファイルと置き換える**（依頼 677）。直接上書きすると、ディスクが
/// 満杯のときや書き込みの途中で異常終了したときに、ノートが 0 バイトで残るため。
/// その場合、保存は「書けません」で失敗するのに、中身は既に空になっている（同期で他の端末にも反映される）。
///
/// シンボリックリンクのノートはリンク先を書き換え（リンクは残す）、権限も引き継ぐ。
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

    // 依頼 677: Shift_JIS に無い文字は、書き込まずにエラーを返す（`&#128512;` に置き換えない）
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

    // 依頼 677: 一時的な名前のファイルを経由して書き込む（途中で異常終了しても 0 バイトにしない）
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
        // 書き込めない場所の場合も、元のファイルは残る
        assert!(put(&d.path().join("無い/x.md"), b"x").is_err());
    }
}
