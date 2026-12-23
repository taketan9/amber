//! amber のバックアップの zip を作成し、中のファイルを数え、復元する。
//! zip の中の名前は `/` 区切りの相対パスとする。`\` を使うと、Mac では 1 つのファイル名として扱われる。

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use anyhow::Result;

/// zip に入っているファイルの名前をすべて返す（ディレクトリの項目は除く）。
pub fn list(zip: &Path) -> Result<Vec<String>> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip)?)?;
    let mut out = Vec::new();
    for i in 0..z.len() {
        let f = z.by_index(i)?;
        if !f.is_dir() {
            out.push(f.name().to_string());
        }
    }
    Ok(out)
}

/// zip を `into` の下へ展開する。`strip` が空でない場合は、名前の先頭から `strip` のフォルダを取り除く。
/// 名前の `../` で `into` の外のファイルを書き換えられないように、外を指すファイルは展開しない。
pub fn extract(zip: &Path, into: &Path, strip: &str) -> Result<usize> {
    let mut z = zip::ZipArchive::new(std::fs::File::open(zip)?)?;
    let mut put = 0usize;
    for i in 0..z.len() {
        let mut f = z.by_index(i)?;
        if f.is_dir() {
            continue;
        }
        let name = f.name().replace('\\', "/");
        let rest = match strip.is_empty() {
            true => name.as_str(),
            false => name
                .strip_prefix(strip)
                .map(|r| r.trim_start_matches('/'))
                .unwrap_or(name.as_str()),
        };
        let Some(dest) = under(into, rest) else { continue };
        if let Some(up) = dest.parent() {
            std::fs::create_dir_all(up)?;
        }
        let mut body = Vec::new();
        f.read_to_end(&mut body)?;
        std::fs::write(&dest, &body)?;
        put += 1;
    }
    Ok(put)
}

/// `root` の下の書き込み先のパスを返す。`..` で `root` の外へ出ようとする名前の場合は `None` を返す。
fn under(root: &Path, rest: &str) -> Option<PathBuf> {
    let mut at = root.to_path_buf();
    for part in rest.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            p if p.contains('\0') => return None,
            p => at.push(p),
        }
    }
    (at != root).then_some(at)
}

/// 何のバックアップかを記録するため、zip の中に入れるファイルの名前。復元の際に、先頭のフォルダを取り除くかを決める。
/// 保存ディレクトリ全体の zip と、フォルダ 1 つの zip は、構造が同じで区別できないためである。
pub const LABEL: &str = ".amber-backup.json";

/// `sources` をすべて、フォルダの名前を先頭に付けて zip にする。
/// 名前を付けないと、展開した場所にノートが散らばり、何の zip かも名前から判断できないためである。
pub fn create(sources: &[PathBuf], dest: &Path, ctl: &mut crate::Ctl) -> Result<usize> {
    create_labelled(sources, dest, None, ctl)
}

pub fn create_labelled(
    sources: &[PathBuf],
    dest: &Path,
    label: Option<&str>,
    ctl: &mut crate::Ctl,
) -> Result<usize> {
    let mut jobs: Vec<(PathBuf, String)> = Vec::new();
    for src in sources {
        let head = src
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        if src.is_dir() {
            for (at, rel) in walk(src) {
                let rel = rel.to_string_lossy().replace('\\', "/");
                jobs.push((at, if head.is_empty() { rel } else { format!("{head}/{rel}") }));
            }
        } else if src.is_file() {
            jobs.push((src.clone(), head));
        }
    }
    let mut w = zip::ZipWriter::new(std::fs::File::create(dest)?);
    let opts: zip::write::FileOptions<()> =
        zip::write::FileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    if let Some(label) = label {
        w.start_file(LABEL, opts)?;
        w.write_all(label.as_bytes())?;
    }
    let mut done = 0usize;
    for (at, name) in &jobs {
        if ctl.stopped() {
            break;
        }
        w.start_file(name.clone(), opts)?;
        let mut body = Vec::new();
        std::fs::File::open(at)?.read_to_end(&mut body)?;
        w.write_all(&body)?;
        done += 1;
        ctl.step(done, jobs.len());
    }
    w.finish()?;
    Ok(done)
}

/// `root` の下の通常ファイルすべてについて、パスと `root` から見た相対パスの組を返す。
fn walk(root: &Path) -> Vec<(PathBuf, PathBuf)> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let at = e.path();
            match e.file_type() {
                Ok(t) if t.is_dir() => stack.push(at),
                Ok(t) if t.is_file() => {
                    if let Ok(rel) = at.strip_prefix(root) {
                        out.push((at.clone(), rel.to_path_buf()));
                    }
                }
                _ => {}
            }
        }
    }
    out.sort();
    out
}

// zip の中の名前が `root` の外を指す場合に、書き込み先を返さないことを確認する。
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 外へ出る名前は断る() {
        let root = Path::new("/tmp/x");
        assert!(under(root, "../../etc/passwd").is_none());
        assert!(under(root, "a/../../b").is_none());
        assert_eq!(under(root, "a/b.md"), Some(root.join("a").join("b.md")));
        assert_eq!(under(root, ""), None);
    }
}
