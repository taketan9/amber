//! 同じノートを、2 人（2 台の端末）が別々に書いたときにマージする。**別々の場所の変更はマージする。
//! 同じ場所の変更はマージせず、両方を残して利用者に選択させる。**
//!
//! 使う場面は 2 つある。クラウド経由で同期したときの `sync::Step::Clash` と、
//! 家族と共有しているフォルダで両方が同じノートを書いたときである。どちらの場面でも、
//! 「どちらかを捨てる」という選択にしない。
//!
//! # Git のマージの方法をそのまま使う
//!
//! 手順は Git の `git merge-file`（libxdiff の `xdl_merge`）と同じにしてある
//! （本人の希望「Git のマージの仕組みを可能な限りそのまま」）:
//!
//! 1. 元 → 自分、元 → 相手 の**2 つの差分**を Myers のアルゴリズムで求める
//!    （つなぎ目を探すのではなく、差分の重なりで「同じ場所か」を判定する）
//! 2. **元の行の範囲が重なるか隣接する**変更を 1 つのグループにする。グループの中で、
//!    片方だけが変更していればその変更を採用し、両方が同じ内容なら 1 つにし、
//!    両方が別々に変更していれば**競合した場所**とする
//! 3. 競合した場所は、自分と相手をもう一度比較して、**同じ行を競合の外に出す**
//!    （Git の zealous）。これにより、段落全体ではなく、異なる行だけが競合になる
//!
//! 同じ入力を `git merge-file` に渡したときと結果が一致することを、試験で
//! 確認している（`agrees_with_git_merge_file`）。
//!
//! # Git と異なる点（amber の側で決めたこと）
//!
//! **ノートには何も書き足さない。** `<<<<<<<` を本文に入れない。ノートは
//! 通常の Markdown で、GitHub でも VS Code でも開けるため。マーカーを入れると、マージした時点から
//! **そのノートは amber でしか正しく読めない形**になる。代わりに「どの行が相手から
//! 来たか」「どこが競合したか」を**返り値で**返す（`Merged::came` /
//! `Merged::spots`）。画面はそれを使って色を付け、3 つの選択肢を表示する。
//!
//! **競合した場所は両方を残す。** 自分の内容を上、相手の内容を下に置く。利用者が選択するまで何も失わない。
//!
//! **front matter はキーごとにマージする。** 本文と同じように扱うと、同じキーが 2 行並んで YAML が壊れるため。
//! 競合したキーは `Merged::fields` で返し、本文には自分の値を置く。
//!
//! # 時刻を使わない
//!
//! どちらが新しいかは判定しない。**3 つの内容を比較するだけである。** 分かれる前の内容
//! （`was`）・自分（`ours`）・相手（`theirs`）である。時計のずれた端末が
//! 毎回優先される、という不具合を起こさないため。
//!
//! # 行の一致は、空白を含めた完全一致とする
//!
//! 行末の空白も改行の有無も、行の一部として扱う（本人が決めた）。正規化すると、
//! 人が書いた内容を書き換えることになるため。

/// マージした結果。
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Merged {
    /// マージした本文。
    pub text: String,
    /// **相手から来た行**（`text` の中の行番号・0 起点）。
    /// 画面はこの行に印を付けられる。本文には何も書き足していない。
    pub came: Vec<usize>,
    /// 競合した場所の、**相手側の行**（`came` にも含まれる）。
    pub both: Vec<usize>,
    /// **競合した場所**。利用者が 3 つの選択肢（自分／相手／両方）から選択する。
    pub spots: Vec<Spot>,
    /// **front matter で競合したキー**。本文には自分の値が置いてある。
    pub fields: Vec<Field>,
}

/// 競合した場所。`text` の中の行の範囲（0 起点・`(始まり, 行数)`）。
/// 自分の行が先、相手の行がその直後に並んでいる。片方が削除していた場合、その側の
/// 行数は 0 になる。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spot {
    pub ours: (usize, usize),
    pub theirs: (usize, usize),
}

/// front matter で競合したキー。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Field {
    pub key: String,
    pub ours: String,
    pub theirs: String,
}

impl Merged {
    /// 利用者の確認が必要か。つまり、競合した場所があるかどうか。
    pub fn needs_eyes(&self) -> bool {
        !self.spots.is_empty() || !self.fields.is_empty()
    }
}

/* 入口 */

/// 分かれる前・自分・相手 の 3 つをマージする。
///
/// 行単位で比較する。**行の中までは比較しない。** 1 行の中で 2 人が別の語を
/// 修正したとき、文字単位でマージすると「どちらの文でもない文」ができるため。行ごと
/// 両方を残せば、読んだ人が選択できる。
pub fn merge(was: &str, ours: &str, theirs: &str) -> Merged {
    // front matter はキーごとにマージする。3 つとも front matter を持っている場合だけとする。
    if let (Some(a), Some(b), Some(c)) = (head_of(was), head_of(ours), head_of(theirs)) {
        if let Some(out) = merge_with_head(was, ours, theirs, a, b, c) {
            return out;
        }
    }
    merge_lines(was, ours, theirs)
}

/// 本文だけを行単位でマージする。
fn merge_lines(was: &str, ours: &str, theirs: &str) -> Merged {
    let a = records(was);
    let b = records(ours);
    let c = records(theirs);
    let m = merge3(&a, &b, &c);
    Merged {
        text: m.rows.concat(),
        came: m.came,
        both: m.both,
        spots: m.spots,
        fields: Vec::new(),
    }
}

/// 行に分ける。**改行は行の一部とする。** `"あ"` と `"あ\n"` は別の行である（Git と同じ）。
/// マージしたあとに連結するだけで元の形に戻るため、末尾の改行の有無も保たれる。
fn records(s: &str) -> Vec<&str> {
    s.split_inclusive('\n').collect()
}

/* front matter */

/// front matter の範囲（`---` の行から閉じの `---` の行まで・バイト単位）を返す。無ければ None。
fn head_of(s: &str) -> Option<(usize, usize)> {
    if !s.starts_with("---\n") {
        return None;
    }
    let rest = &s[4..];
    let close = rest.find("\n---\n").map(|p| p + 4 + 5)
        .or_else(|| if rest.ends_with("\n---") { Some(s.len()) } else { None })?;
    Some((0, close))
}

/// front matter の行を `キー: 値` として読み取る。読めない行が 1 つでもあれば None を返す（その場合は行単位でマージする）。
fn fields_of(head: &str) -> Option<Vec<(String, String)>> {
    let mut out = Vec::new();
    for line in head.lines() {
        if line == "---" || line.trim().is_empty() {
            continue;
        }
        let (k, v) = line.split_once(':')?;
        if k.trim().is_empty() || k.starts_with(' ') {
            return None;
        }
        out.push((k.trim().to_string(), v.trim().to_string()));
    }
    Some(out)
}

fn merge_with_head(
    was: &str, ours: &str, theirs: &str,
    a: (usize, usize), b: (usize, usize), c: (usize, usize),
) -> Option<Merged> {
    let fa = fields_of(&was[a.0..a.1])?;
    let fb = fields_of(&ours[b.0..b.1])?;
    let fc = fields_of(&theirs[c.0..c.1])?;
    let get = |f: &[(String, String)], k: &str| f.iter().find(|(x, _)| x == k).map(|(_, v)| v.clone());

    // キーの並び順。元の順、そのあとに自分が追加したキー、相手が追加したキーの順とする。
    let mut keys: Vec<String> = Vec::new();
    for (k, _) in fa.iter().chain(fb.iter()).chain(fc.iter()) {
        if !keys.contains(k) {
            keys.push(k.clone());
        }
    }
    let mut lines: Vec<String> = Vec::new();
    let mut fields = Vec::new();
    for k in &keys {
        let (va, vb, vc) = (get(&fa, k), get(&fb, k), get(&fc, k));
        let pick = if vb == vc {
            vb
        } else if vb == va {
            vc
        } else if vc == va {
            vb
        } else {
            // 両方が別々に変更した場合は、自分の値を置き、競合したキーとして返す。
            fields.push(Field {
                key: k.clone(),
                ours: vb.clone().unwrap_or_default(),
                theirs: vc.clone().unwrap_or_default(),
            });
            // 自分が削除していた場合は、相手の値を置く（削除した値はほかに無いため）。
            vb.clone().or(vc)
        };
        if let Some(v) = pick {
            lines.push(if v.is_empty() { format!("{k}:\n") } else { format!("{k}: {v}\n") });
        }
    }
    let head_text = format!("---\n{}---\n", lines.concat());
    let head_rows = head_text.matches('\n').count();

    // 本文は行単位でマージする。
    let body = merge_lines(&was[a.1..], &ours[b.1..], &theirs[c.1..]);
    Some(Merged {
        text: head_text + &body.text,
        came: body.came.into_iter().map(|n| n + head_rows).collect(),
        both: body.both.into_iter().map(|n| n + head_rows).collect(),
        spots: body.spots.into_iter().map(|s| Spot {
            ours: (s.ours.0 + head_rows, s.ours.1),
            theirs: (s.theirs.0 + head_rows, s.theirs.1),
        }).collect(),
        fields,
    })
}

/* 三方向マージ（Git の xmerge.c を Rust に移植したもの）
 *
 * 手順も規則も `xdiff/xmerge.c`（`xdl_do_merge`・`xdl_append_merge`・
 * `xdl_refine_conflicts`・`xdl_simplify_non_conflicts`・`xdl_fill_merge_buffer`）
 * をそのまま Rust に移植している。`git merge-file` の初期設定（`XDL_MERGE_ZEALOUS_ALNUM`・
 * マーカーの長さ以外のオプションは無し）に合わせた。元のコードと比較できるように、名前も
 * 近いままにしてある。
 */

struct Woven<'a> {
    rows: Vec<&'a str>,
    came: Vec<usize>,
    both: Vec<usize>,
    spots: Vec<Spot>,
}

/// 元の内容に対する 1 つの変更（Git の `xdchange_t`）。元の `[i1, i1+chg1)` が、
/// その側の `[i2, i2+chg2)` になったことを表す。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Change {
    i1: isize,
    chg1: isize,
    i2: isize,
    chg2: isize,
}

/// マージした 1 区画（Git の `xdmerge_t`）。`mode` は 0=競合・1=自分だけ・
/// 2=相手だけ・4=同じ変更。`i1`/`chg1` は自分の行、`i2`/`chg2` は相手の行。
#[derive(Debug, Clone, Copy)]
struct Region {
    mode: u8,
    i0: isize,
    chg0: isize,
    i1: isize,
    chg1: isize,
    i2: isize,
    chg2: isize,
}

/// `xdl_append_merge`。**どちらかの側で接していれば、前の区画につなぐ。**
/// 種類が異なれば、競合した区画になる。
#[allow(clippy::too_many_arguments)]
fn append(list: &mut Vec<Region>, mode: u8, i0: isize, chg0: isize, i1: isize, chg1: isize, i2: isize, chg2: isize) {
    if let Some(m) = list.last_mut() {
        if i1 <= m.i1 + m.chg1 || i2 <= m.i2 + m.chg2 {
            if mode != m.mode {
                m.mode = 0;
            }
            m.chg0 = i0 + chg0 - m.i0;
            m.chg1 = i1 + chg1 - m.i1;
            m.chg2 = i2 + chg2 - m.i2;
            return;
        }
    }
    list.push(Region { mode, i0, chg0, i1, chg1, i2, chg2 });
}

fn merge3<'a>(base: &[&'a str], ours: &[&'a str], theirs: &[&'a str]) -> Woven<'a> {
    let s1 = script(base, ours);
    let s2 = script(base, theirs);
    let mut w = Woven { rows: Vec::new(), came: Vec::new(), both: Vec::new(), spots: Vec::new() };

    // `xdl_merge`。片方が変更していなければ、もう片方をそのまま使う。
    if s1.is_empty() {
        // 自分は未変更のため、相手をそのまま使う。**追加された行にだけ印を付ける**（変更の記録から）。
        w.rows.extend_from_slice(theirs);
        for c in &s2 {
            for k in c.i2..c.i2 + c.chg2 {
                w.came.push(k as usize);
            }
        }
        return w;
    }
    if s2.is_empty() {
        w.rows.extend_from_slice(ours);
        return w;
    }

    let mut list = regions(&s1, &s2, base, ours, theirs);
    refine(&mut list, ours, theirs);
    simplify(&mut list, ours);
    fill(&list, ours, theirs, &mut w);
    w
}

/// `xdl_do_merge`。2つの変更の記録を、区画の一覧に並べる。
fn regions(s1: &[Change], s2: &[Change], base: &[&str], ours: &[&str], theirs: &[&str]) -> Vec<Region> {
    let mut list: Vec<Region> = Vec::new();
    let (mut x1, mut x2) = (0usize, 0usize);
    while x1 < s1.len() && x2 < s2.len() {
        let (a, b) = (s1[x1], s2[x2]);
        if a.i1 + a.chg1 < b.i1 {
            append(&mut list, 1, a.i1, a.chg1, a.i2, a.chg2, b.i2 - b.i1 + a.i1, a.chg1);
            x1 += 1;
            continue;
        }
        if b.i1 + b.chg1 < a.i1 {
            append(&mut list, 2, b.i1, b.chg1, a.i2 - a.i1 + b.i1, b.chg1, b.i2, b.chg2);
            x2 += 1;
            continue;
        }
        let same = a.i1 == b.i1 && a.chg1 == b.chg1 && a.chg2 == b.chg2
            && (0..a.chg2).all(|k| ours[(a.i2 + k) as usize] == theirs[(b.i2 + k) as usize]);
        if !same {
            let off = a.i1 - b.i1;
            let ffo = off + a.chg1 - b.chg1;
            let (mut i0, mut i1, mut i2) = (a.i1, a.i2, b.i2);
            if off > 0 {
                i0 -= off;
                i1 -= off;
            } else {
                i2 += off;
            }
            let mut chg0 = a.i1 + a.chg1 - i0;
            let mut chg1 = a.i2 + a.chg2 - i1;
            let mut chg2 = b.i2 + b.chg2 - i2;
            if ffo < 0 {
                chg0 -= ffo;
                chg1 -= ffo;
            } else {
                chg2 += ffo;
            }
            append(&mut list, 0, i0, chg0, i1, chg1, i2, chg2);
        }
        let e1 = a.i1 + a.chg1;
        let e2 = b.i1 + b.chg1;
        if e1 >= e2 {
            x2 += 1;
        }
        if e2 >= e1 {
            x1 += 1;
        }
    }
    let shift2 = theirs.len() as isize - base.len() as isize;
    while x1 < s1.len() {
        let a = s1[x1];
        append(&mut list, 1, a.i1, a.chg1, a.i2, a.chg2, a.i1 + shift2, a.chg1);
        x1 += 1;
    }
    let shift1 = ours.len() as isize - base.len() as isize;
    while x2 < s2.len() {
        let b = s2[x2];
        append(&mut list, 2, b.i1, b.chg1, b.i1 + shift1, b.chg1, b.i2, b.chg2);
        x2 += 1;
    }
    list
}

/// `xdl_fill_merge_buffer`。自分の内容を基に、相手だけの区画と競合した
/// 区間を差し込む。印は付けない。
fn fill<'a>(list: &[Region], ours: &[&'a str], theirs: &[&'a str], w: &mut Woven<'a>) {
    let mut i: isize = 0;
    for m in list {
        if m.mode == 0 {
            for k in i..m.i1 {
                w.rows.push(ours[k as usize]);
            }
            let os = w.rows.len();
            for k in m.i1..m.i1 + m.chg1 {
                w.rows.push(ours[k as usize]);
            }
            let ts = w.rows.len();
            for k in m.i2..m.i2 + m.chg2 {
                w.came.push(w.rows.len());
                w.both.push(w.rows.len());
                w.rows.push(theirs[k as usize]);
            }
            if m.chg1 > 0 || m.chg2 > 0 {
                w.spots.push(Spot { ours: (os, m.chg1 as usize), theirs: (ts, m.chg2 as usize) });
            }
        } else if m.mode & 3 != 0 {
            for k in i..m.i1 {
                w.rows.push(ours[k as usize]);
            }
            if m.mode & 1 != 0 {
                for k in m.i1..m.i1 + m.chg1 {
                    w.rows.push(ours[k as usize]);
                }
            }
            if m.mode & 2 != 0 {
                for k in m.i2..m.i2 + m.chg2 {
                    w.came.push(w.rows.len());
                    w.rows.push(theirs[k as usize]);
                }
            }
        } else {
            continue;
        }
        i = m.i1 + m.chg1;
    }
    for k in i..ours.len() as isize {
        w.rows.push(ours[k as usize]);
    }
}

/// `xdl_refine_conflicts`。競合した区画の中で、自分と相手をもう一度
/// 比較し、**同じ行は競合の外に出す**。違いが 1 つも無ければ「同じ変更」とする。
fn refine(list: &mut Vec<Region>, ours: &[&str], theirs: &[&str]) {
    let mut out: Vec<Region> = Vec::with_capacity(list.len());
    for m in list.iter() {
        if m.mode != 0 || m.chg1 == 0 || m.chg2 == 0 {
            out.push(*m);
            continue;
        }
        let o = &ours[m.i1 as usize..(m.i1 + m.chg1) as usize];
        let t = &theirs[m.i2 as usize..(m.i2 + m.chg2) as usize];
        let xs = script(o, t);
        if xs.is_empty() {
            out.push(Region { mode: 4, ..*m });
            continue;
        }
        for x in xs {
            out.push(Region {
                mode: 0, i0: m.i0, chg0: m.chg0,
                i1: x.i1 + m.i1, chg1: x.chg1, i2: x.i2 + m.i2, chg2: x.chg2,
            });
        }
    }
    *list = out;
}

/// `xdl_simplify_non_conflicts`。競合した区画どうしのあいだが **3 行以下**、
/// または英数字を 1 つも含まなければ、あいだの行ごと 1 つにまとめる
/// （`XDL_MERGE_ZEALOUS_ALNUM`・`git merge-file` の初期設定）。
fn simplify(list: &mut Vec<Region>, ours: &[&str]) {
    let mut n = 0usize;
    while n + 1 < list.len() {
        let (m, next) = (list[n], list[n + 1]);
        let begin = m.i1 + m.chg1;
        let end = next.i1;
        let alnum = (begin..end).any(|k| ours[k as usize].bytes().any(|b| b.is_ascii_alphanumeric()));
        if m.mode != 0 || next.mode != 0 || (end - begin > 3 && alnum) {
            n += 1;
            continue;
        }
        list[n].chg1 = next.i1 + next.chg1 - m.i1;
        list[n].chg2 = next.i2 + next.chg2 - m.i2;
        list.remove(n + 1);
    }
}

/* 差分の手順（`xdl_do_diff` + `xdl_change_compact` + `xdl_build_script`） */

/// `a` → `b` の変更の一覧を返す。Myers で比較したあと、Git と同じように**変更のまとまりを移動して
/// 整える**（`xdl_change_compact`）。同じ内容の行（空行など）が並ぶ箇所で、
/// どの行を削除したことにするかを Git とそろえるため。
fn script(a: &[&str], b: &[&str]) -> Vec<Change> {
    let pairs = myers(a, b);
    let mut ca = vec![true; a.len()];
    let mut cb = vec![true; b.len()];
    for &(x, y) in &pairs {
        ca[x] = false;
        cb[y] = false;
    }
    compact(a, &mut ca, &mut cb);
    compact(b, &mut cb, &mut ca);
    let mut out = Vec::new();
    let (mut i, mut j) = (0usize, 0usize);
    while i < ca.len() || j < cb.len() {
        if (i < ca.len() && ca[i]) || (j < cb.len() && cb[j]) {
            let (i1, i2) = (i, j);
            while i < ca.len() && ca[i] {
                i += 1;
            }
            while j < cb.len() && cb[j] {
                j += 1;
            }
            out.push(Change { i1: i1 as isize, chg1: (i - i1) as isize, i2: i2 as isize, chg2: (j - i2) as isize });
        } else {
            i += 1;
            j += 1;
        }
    }
    out
}

/// 変更された行の連続した範囲（Git の `xdlgroup`）。
#[derive(Clone, Copy)]
struct Group {
    start: usize,
    end: usize,
}

fn group_init(ch: &[bool]) -> Group {
    let mut end = 0;
    while end < ch.len() && ch[end] {
        end += 1;
    }
    Group { start: 0, end }
}

fn group_next(ch: &[bool], g: &mut Group) -> bool {
    if g.end == ch.len() {
        return false;
    }
    g.start = g.end + 1;
    g.end = g.start;
    while g.end < ch.len() && ch[g.end] {
        g.end += 1;
    }
    true
}

fn group_previous(ch: &[bool], g: &mut Group) -> bool {
    if g.start == 0 {
        return false;
    }
    g.end = g.start - 1;
    g.start = g.end;
    while g.start > 0 && ch[g.start - 1] {
        g.start -= 1;
    }
    true
}

fn slide_down(recs: &[&str], ch: &mut [bool], g: &mut Group) -> bool {
    if g.end < recs.len() && recs[g.start] == recs[g.end] {
        ch[g.start] = false;
        g.start += 1;
        ch[g.end] = true;
        g.end += 1;
        while g.end < ch.len() && ch[g.end] {
            g.end += 1;
        }
        true
    } else {
        false
    }
}

fn slide_up(recs: &[&str], ch: &mut [bool], g: &mut Group) -> bool {
    if g.start > 0 && recs[g.start - 1] == recs[g.end - 1] {
        g.start -= 1;
        ch[g.start] = true;
        g.end -= 1;
        ch[g.end] = false;
        while g.start > 0 && ch[g.start - 1] {
            g.start -= 1;
        }
        true
    } else {
        false
    }
}

/// `xdl_change_compact`（インデントによる評価は使わない。`git merge-file` の初期設定と同じ）。
///
/// 変更のまとまりを上へ寄せ、下へ寄せ、接したまとまりはつなぐ。移動できる範囲がある場合は、
/// **もう片方の側にも変更がある位置**にそろえ、無ければいちばん下に置く。
fn compact(recs: &[&str], ch: &mut [bool], other: &mut [bool]) {
    let mut g = group_init(ch);
    let mut go = group_init(other);
    loop {
        if g.end != g.start {
            let mut earliest_end;
            let mut end_matching_other: Option<usize>;
            loop {
                let groupsize = g.end - g.start;
                end_matching_other = None;
                while slide_up(recs, ch, &mut g) {
                    if !group_previous(other, &mut go) {
                        return;    // 一致の対応が壊れている。Git はこの状態を BUG として扱うが、ここでは整えずに返す
                    }
                }
                earliest_end = g.end;
                if go.end > go.start {
                    end_matching_other = Some(g.end);
                }
                loop {
                    if !slide_down(recs, ch, &mut g) {
                        break;
                    }
                    if !group_next(other, &mut go) {
                        return;
                    }
                    if go.end > go.start {
                        end_matching_other = Some(g.end);
                    }
                }
                if groupsize == g.end - g.start {
                    break;
                }
            }
            if g.end != earliest_end && end_matching_other.is_some() {
                while go.end == go.start {
                    if !slide_up(recs, ch, &mut g) || !group_previous(other, &mut go) {
                        return;
                    }
                }
            }
        }
        if !group_next(ch, &mut g) {
            break;
        }
        if !group_next(other, &mut go) {
            break;
        }
    }
}

/* Myers の差分（メモリ使用量は線形） */

/// `a` の行が `b` のどこに残っているかを返す（一致した行の組・両方とも昇順）。
///
/// Myers の O(ND) のアルゴリズムを、中央のスネークで 2 つに分割する形で実装する（メモリ使用量は線形）。
/// Git（libxdiff）と同じアルゴリズムのため、一致させ方の傾向もおおむね同じになる。
fn myers<'a>(a: &[&'a str], b: &[&'a str]) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let cap = a.len() + b.len() + 3;
    let mut vf = V::new(cap);
    let mut vb = V::new(cap);
    conquer(a, 0, a.len(), b, 0, b.len(), &mut out, &mut vf, &mut vb);
    out
}

/// 負のインデックスを持つ配列（対角線の番号 `k` で参照する）。
struct V {
    off: isize,
    v: Vec<isize>,
}

impl V {
    fn new(n: usize) -> V {
        V { off: n as isize, v: vec![0; 2 * n + 1] }
    }
}

impl std::ops::Index<isize> for V {
    type Output = isize;
    fn index(&self, k: isize) -> &isize { &self.v[(k + self.off) as usize] }
}
impl std::ops::IndexMut<isize> for V {
    fn index_mut(&mut self, k: isize) -> &mut isize { &mut self.v[(k + self.off) as usize] }
}

#[allow(clippy::too_many_arguments)]
fn conquer<'a>(
    a: &[&'a str], mut a0: usize, mut a1: usize,
    b: &[&'a str], mut b0: usize, mut b1: usize,
    out: &mut Vec<(usize, usize)>, vf: &mut V, vb: &mut V,
) {
    // 前後の一致している部分を先に取り除く。
    while a0 < a1 && b0 < b1 && a[a0] == b[b0] {
        out.push((a0, b0));
        a0 += 1;
        b0 += 1;
    }
    let mut tail = Vec::new();
    while a0 < a1 && b0 < b1 && a[a1 - 1] == b[b1 - 1] {
        a1 -= 1;
        b1 -= 1;
        tail.push((a1, b1));
    }
    if a0 < a1 && b0 < b1 {
        if let Some((x, y)) = middle(a, a0, a1, b, b0, b1, vf, vb) {
            conquer(a, a0, x, b, b0, y, out, vf, vb);
            conquer(a, x, a1, b, y, b1, out, vf, vb);
        }
        // スネークが見つからない場合は、一致する行が 1 つも無い（削除と追加だけ）。
    }
    tail.reverse();
    out.extend(tail);
}

/// 中央のスネークの先端。前方から伸ばす経路と後方から伸ばす経路が出会う点。
#[allow(clippy::too_many_arguments)]
fn middle(
    a: &[&str], a0: usize, a1: usize,
    b: &[&str], b0: usize, b1: usize,
    vf: &mut V, vb: &mut V,
) -> Option<(usize, usize)> {
    let n = (a1 - a0) as isize;
    let m = (b1 - b0) as isize;
    let delta = n - m;
    let odd = delta & 1 == 1;
    vf[1] = 0;
    vb[1] = 0;
    let d_max = (n + m + 1) / 2 + 1;
    for d in 0..d_max {
        // 前方から伸ばす。
        let mut k = d;
        while k >= -d {
            let mut x = if k == -d || (k != d && vf[k - 1] < vf[k + 1]) { vf[k + 1] } else { vf[k - 1] + 1 };
            let mut y = x - k;
            let (x0, y0) = (x, y);
            while x < n && y < m && a[a0 + x as usize] == b[b0 + y as usize] {
                x += 1;
                y += 1;
            }
            vf[k] = x;
            if odd && (k - delta).abs() < d && vf[k] + vb[-(k - delta)] >= n {
                return Some((a0 + x0 as usize, b0 + y0 as usize));
            }
            k -= 2;
        }
        // 後方から伸ばす。
        let mut k = d;
        while k >= -d {
            let mut x = if k == -d || (k != d && vb[k - 1] < vb[k + 1]) { vb[k + 1] } else { vb[k - 1] + 1 };
            let mut y = x - k;
            while x < n && y < m && a[a1 - 1 - x as usize] == b[b1 - 1 - y as usize] {
                x += 1;
                y += 1;
            }
            vb[k] = x;
            if !odd && (k - delta).abs() <= d && vb[k] + vf[-(k - delta)] >= n {
                return Some((a1 - x as usize, b1 - y as usize));
            }
            k -= 2;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn t(s: &[&str]) -> String {
        s.join("\n") + "\n"
    }

    /* 以前からの決まり */

    #[test]
    fn 離れた場所の変更は_両方入る() {
        // 2 人が別の場所を書いた場合は、どちらも残ることを確認する。これが**通常の状態**で、
        // 家族と買い物リストを分担していれば、たいていこの形になる。
        let was = t(&["# 買い物", "", "- 牛乳", "- パン"]);
        let ours = t(&["# 買い物", "", "- 牛乳", "- パン", "- 卵"]);
        let theirs = t(&["# 買い物", "", "- 牛乳 2本", "- パン"]);

        let m = merge(&was, &ours, &theirs);
        assert_eq!(m.text, t(&["# 買い物", "", "- 牛乳 2本", "- パン", "- 卵"]));
        assert_eq!(m.came, vec![2]);
        assert!(!m.needs_eyes());
    }

    #[test]
    fn 同じ行を両方が変えたら_両方残す() {
        // **同じ行を、2 人が別々に書き換えた場合。** どちらかを捨てず、
        // 両方を置いて、利用者が選択する（`spots`）ことを確認する。
        let was = t(&["集合は 10 時"]);
        let ours = t(&["集合は 11 時"]);
        let theirs = t(&["集合は 12 時"]);

        let m = merge(&was, &ours, &theirs);
        assert_eq!(m.text, t(&["集合は 11 時", "集合は 12 時"]));
        assert_eq!(m.came, vec![1]);
        assert_eq!(m.both, vec![1]);
        assert_eq!(m.spots, vec![Spot { ours: (0, 1), theirs: (1, 1) }]);
        assert!(m.needs_eyes(), "人が読んで、要らないほうを消す");
    }

    #[test]
    fn こちらが消し_向こうが書いた行は残る() {
        // **迷ったら残す。** 自分が削除し、相手が書き足した行は残ることを確認する。
        // また、それは**競合した場所**になる（削除した側の行数は 0）。
        let was = t(&["- 牛乳", "- パン"]);
        let ours = t(&["- パン"]);
        let theirs = t(&["- 牛乳 2本", "- パン"]);

        let m = merge(&was, &ours, &theirs);
        assert_eq!(m.text, t(&["- 牛乳 2本", "- パン"]));
        assert_eq!(m.spots, vec![Spot { ours: (0, 0), theirs: (0, 1) }]);
        assert!(m.needs_eyes());
    }

    #[test]
    fn 片方が手つかずなら_もう片方を採る() {
        let was = t(&["ひとつ", "ふたつ"]);
        let ours = was.clone();
        let theirs = t(&["ひとつ", "ふたつ", "みっつ"]);

        let m = merge(&was, &ours, &theirs);
        assert_eq!(m.text, theirs);
        // **追加された行にだけ印が付く**ことを確認する。変更していない 2 行には付かない。
        assert_eq!(m.came, vec![2]);

        let m = merge(&was, &theirs, &was);
        assert_eq!(m.text, theirs);
        assert!(m.came.is_empty());
    }

    #[test]
    fn 両方が同じ編集をしたら競合しない() {
        let was = t(&["集合は 10 時"]);
        let same = t(&["集合は 11 時"]);
        let m = merge(&was, &same, &same);
        assert_eq!(m.text, same);
        assert!(m.came.is_empty(), "二重に置かない");
        assert!(!m.needs_eyes());
    }

    #[test]
    fn 末尾の改行は保たれる() {
        let was = "あ\nい\n";
        let m = merge(was, "あ\nい\nう\n", "あ\nい\n");
        assert!(m.text.ends_with('\n'));

        // 元から無い場合は、追加しないことを確認する。
        let m = merge("あ", "あ\nい", "あ");
        assert!(!m.text.ends_with('\n'), "{:?}", m.text);

        // **改行は行の一部とする**（Git と同じ）。自分が末尾の改行を削除したら、改行は無くなる。
        let m = merge("a\nb\n", "a\nb", "a\nb\n");
        assert_eq!(m.text, "a\nb");
        assert!(!m.needs_eyes());
    }

    #[test]
    fn 空の入力でも_panic_しない() {
        assert_eq!(merge("", "", "").text, "");
        assert_eq!(merge("", "あ\n", "").text, "あ\n");
        assert_eq!(merge("あ\n", "", "").text, "");
        let m = merge("あ\n", "", "い\n");
        assert!(m.text.contains('い'), "削除と追記が競合した場合は、追記した側を残す");
        assert!(m.needs_eyes());
        // 空の状態から、両方が別の内容を書いた場合は競合する（Git と同じ）。
        let m = merge("", "a\n", "b\n");
        assert_eq!(m.text, "a\nb\n");
        assert_eq!(m.spots, vec![Spot { ours: (0, 1), theirs: (1, 1) }]);
    }

    #[test]
    fn 図の入ったノートもマージを通る() {
        let was = t(&["# 図", "", "```mermaid", "flowchart LR", "  A --> B", "```", "", "あと"]);
        let ours = t(&["# 図", "", "```mermaid", "flowchart LR", "  A --> B", "```", "", "あと", "追記"]);
        let theirs = t(&["# 図と字", "", "```mermaid", "flowchart LR", "  A --> B", "```", "", "あと"]);

        let m = merge(&was, &ours, &theirs);
        assert!(m.text.contains("```mermaid\nflowchart LR\n  A --> B\n```"), "{:?}", m.text);
        assert!(m.text.contains("# 図と字"));
        assert!(m.text.contains("追記"));
        assert!(!m.needs_eyes());
    }

    #[test]
    fn 目印の付いた行は_マージ後の本文を指す() {
        let was = t(&["a", "b", "c"]);
        let ours = t(&["a", "b", "c", "ours"]);
        let theirs = t(&["a", "THEIRS", "c"]);

        let m = merge(&was, &ours, &theirs);
        let rows: Vec<&str> = m.text.lines().collect();
        for &n in &m.came {
            assert!(n < rows.len(), "行番号が本文の外: {n}");
        }
        assert_eq!(m.came.iter().map(|&n| rows[n]).collect::<Vec<_>>(), vec!["THEIRS"]);
    }

    #[test]
    fn 非常に長いノートでも答えが返る() {
        let was: String = (0..3000).map(|i| format!("行 {i}\n")).collect();
        let ours = was.replace("行 0\n", "こちら\n");
        let theirs = was.replace("行 2999\n", "向こう\n");
        let m = merge(&was, &ours, &theirs);
        assert!(m.text.contains("こちら"));
        assert!(m.text.contains("向こう"));
        assert!(!m.needs_eyes());
    }

    /* Git の `merge-file` と同じ結果（実際の Git で確認した形） */

    #[test]
    fn 隣接する変更は_git_と同じように競合する() {
        // 隣り合う行を別々に修正した場合。あいだに変更されていない行が無いため、
        // Git は競合と判定する。amber も同じにする。
        let m = merge("a\nb\nc\n", "a\nB\nc\n", "a\nb\nC\n");
        assert_eq!(m.text, "a\nB\nc\nb\nC\n");
        assert_eq!(m.spots, vec![Spot { ours: (1, 2), theirs: (3, 2) }]);

        // あいだに 1 行あれば、両方の変更が入る。
        let m = merge("a\nb\nc\nd\n", "a\nB\nc\nd\n", "a\nb\nc\nD\n");
        assert_eq!(m.text, "a\nB\nc\nD\n");
        assert!(!m.needs_eyes());

        // 離れた 2 か所でも、あいだの 1 行を片方が変更していれば接していると判定する。
        let m = merge("a\nb\nc\nd\ne\n", "a\nb\nX\nd\ne\n", "a\nY\nc\nd\ne\n");
        assert_eq!(m.text, "a\nb\nX\nY\nc\nd\ne\n");
        assert_eq!(m.spots, vec![Spot { ours: (1, 2), theirs: (3, 2) }]);
    }

    #[test]
    fn 整形すると_同じ内容の行が競合から外れる() {
        // 同じ置き換えの中の 1 行だけが異なる場合、一致している行は競合の外に出て、
        // 異なる 1 行だけが競合する（Git の zealous）。
        let m = merge("x\n", "a\nb\nc\n", "a\nB\nc\n");
        assert_eq!(m.text, "a\nb\nB\nc\n");
        assert_eq!(m.spots, vec![Spot { ours: (1, 1), theirs: (2, 1) }]);
        assert_eq!(m.both, vec![2]);
    }

    #[test]
    fn 末尾への追加() {
        // 両方が同じ行を追加した場合は 1 つになる。別の行を追加した場合は競合する。片方だけが追加した場合は、その行が入る。
        assert!(!merge("a\nb\nc\n", "a\nb\nc\nd\n", "a\nb\nc\nd\n").needs_eyes());
        let m = merge("a\nb\nc\n", "a\nb\nc\nd\n", "a\nb\nc\ne\n");
        assert_eq!(m.text, "a\nb\nc\nd\ne\n");
        assert_eq!(m.spots, vec![Spot { ours: (3, 1), theirs: (4, 1) }]);
        let m = merge("a\nb\nc\n", "a\nb\nc\nd\n", "a\nb\nc\n");
        assert_eq!(m.text, "a\nb\nc\nd\n");
        assert!(!m.needs_eyes());
    }

    #[test]
    fn こちらが削除し向こうが編集した箇所は_片側が空の競合になる() {
        let m = merge("a\nb\nc\n", "a\nc\n", "a\nBB\nc\n");
        assert_eq!(m.text, "a\nBB\nc\n");
        assert_eq!(m.spots, vec![Spot { ours: (1, 0), theirs: (1, 1) }]);
    }

    /* front matter */

    #[test]
    fn front_matter_はキー単位でマージする() {
        let was = "---\ntitle: 買い物\ntags: [家]\n---\n\n- 牛乳\n";
        let ours = "---\ntitle: 買い物\ntags: [家, 急ぎ]\n---\n\n- 牛乳\n";
        let theirs = "---\ntitle: 週末の買い物\ntags: [家]\n---\n\n- 牛乳\n";
        let m = merge(was, ours, theirs);
        // 別々のキーを変更した場合は、どちらも入り、同じキーが 2 行にならないことを確認する。
        assert_eq!(m.text, "---\ntitle: 週末の買い物\ntags: [家, 急ぎ]\n---\n\n- 牛乳\n");
        assert!(!m.needs_eyes());
    }

    #[test]
    fn front_matter_の競合はこちらを残し_キーを報告する() {
        let was = "---\ntags: [家]\n---\n\n本文\n";
        let ours = "---\ntags: [家, 仕事]\n---\n\n本文\n";
        let theirs = "---\ntags: [家, 急ぎ]\n---\n\n本文\n";
        let m = merge(was, ours, theirs);
        assert_eq!(m.text, ours, "本文にはこの端末の値を使い、同じキーを2行並べない");
        assert_eq!(m.fields, vec![Field {
            key: "tags".into(), ours: "[家, 仕事]".into(), theirs: "[家, 急ぎ]".into(),
        }]);
        assert!(m.needs_eyes());
    }

    #[test]
    fn 本文の目印は_front_matter_のぶんずれる() {
        let was = "---\ntitle: t\n---\n\na\nb\n";
        let ours = "---\ntitle: t\n---\n\na\nb\n";
        let theirs = "---\ntitle: t\n---\n\na\nB\n";
        let m = merge(was, ours, theirs);
        let rows: Vec<&str> = m.text.lines().collect();
        assert_eq!(m.came.iter().map(|&n| rows[n]).collect::<Vec<_>>(), vec!["B"]);
    }

    /* Git の結果を正として、自動で比較する */

    /// 環境に Git がある場合は、`git merge-file -p` と同じ結果になるかを確認する。
    /// **マーカー行（`<<<<<<<` `=======` `>>>>>>>`）を除いた Git の出力が、
    /// amber の本文と完全に同じ**であることを確認する。競合した場所も、
    /// 自分→相手の順で両方を置くため、マーカーを除けば同じになる。
    fn git_says(was: &str, ours: &str, theirs: &str) -> Option<(String, bool)> {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("amber-merge-{}-{}", std::process::id(), rand_seed()));
        std::fs::create_dir_all(&dir).ok()?;
        for (name, text) in [("base", was), ("ours", ours), ("theirs", theirs)] {
            let mut f = std::fs::File::create(dir.join(name)).ok()?;
            f.write_all(text.as_bytes()).ok()?;
        }
        let out = std::process::Command::new("git")
            .args(["merge-file", "-p", "ours", "base", "theirs"])
            .current_dir(&dir)
            .output()
            .ok()?;
        let _ = std::fs::remove_dir_all(&dir);
        let code = out.status.code().unwrap_or(-1);
        if code < 0 {
            return None;
        }
        let text = String::from_utf8(out.stdout).ok()?;
        let clean: String = text
            .split_inclusive('\n')
            .filter(|l| !(l.starts_with("<<<<<<< ") || l.starts_with("=======") || l.starts_with(">>>>>>> ")))
            .collect();
        Some((clean, code > 0))
    }

    fn rand_seed() -> u64 {
        use std::sync::atomic::{AtomicU64, Ordering};
        static N: AtomicU64 = AtomicU64::new(1);
        N.fetch_add(1, Ordering::Relaxed)
    }

    /// 依存を増やさない乱数（xorshift）。**同じシードなら同じ乱数の列になる。** 試験が失敗したときに、
    /// 同じ入力をもう一度作れるようにするため。
    struct Dice(u64);
    impl Dice {
        fn next(&mut self) -> u64 {
            let mut x = self.0;
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            self.0 = x;
            x
        }
        fn below(&mut self, n: usize) -> usize { (self.next() % n.max(1) as u64) as usize }
    }

    /// ノートに近い元の内容（空行の多い Markdown）を作る。
    fn some_note(d: &mut Dice) -> Vec<String> {
        let words = ["牛乳", "パン", "卵", "掃除", "洗濯", "散歩", "会議", "電話", "買い出し", "休み"];
        let n = 3 + d.below(12);
        let mut out = Vec::new();
        out.push("# 題\n".to_string());
        for i in 0..n {
            match d.below(4) {
                0 => out.push("\n".to_string()),
                1 => out.push(format!("- {}\n", words[d.below(words.len())])),
                2 => out.push(format!("{}は{}。\n", words[d.below(words.len())], words[d.below(words.len())])),
                _ => out.push(format!("{} {}\n", i, words[d.below(words.len())])),
            }
        }
        out
    }

    /// ランダムに 1〜3 か所を変更する（書き換え・削除・追加）。
    fn edited(d: &mut Dice, rows: &[String]) -> Vec<String> {
        let mut out = rows.to_vec();
        for _ in 0..(1 + d.below(3)) {
            if out.is_empty() {
                out.push("足した\n".to_string());
                continue;
            }
            let at = d.below(out.len());
            match d.below(3) {
                0 => out[at] = format!("直した{}\n", d.below(100)),
                1 => { out.remove(at); }
                _ => out.insert(at, format!("足した{}\n", d.below(100))),
            }
        }
        out
    }

    #[test]
    fn git_merge_file_と結果が一致する() {
        // Git が無い環境ではスキップする（Windows の CI など）。
        if git_says("a\n", "a\n", "a\n").is_none() {
            eprintln!("git が無いので飛ばします");
            return;
        }
        let mut d = Dice(0x9e37_79b9_7f4a_7c15);
        let mut differ = Vec::new();
        let total = 400;
        for n in 0..total {
            let was = some_note(&mut d);
            let ours = edited(&mut d, &was);
            let theirs = edited(&mut d, &was);
            let (was, ours, theirs) = (was.concat(), ours.concat(), theirs.concat());
            let m = merge(&was, &ours, &theirs);
            let (git, clashed) = git_says(&was, &ours, &theirs).unwrap();
            if m.text != git || m.needs_eyes() != clashed {
                differ.push(format!(
                    "#{n}\n前:\n{was}\nこの端末:\n{ours}\n同期先:\n{theirs}\nGit（競合の印を除いた結果）:\n{git}\namber:\n{}\n競合: git={clashed} amber={}\n",
                    m.text, m.needs_eyes()
                ));
            }
        }
        // **すべて同じであることを確認する。** 一致させ方の傾向は Myers を同じにしてあるため
        // そろうはずである。違いが出た場合は、傾向の違いではなく実装の違いである。
        assert!(differ.is_empty(), "{} / {} 件が Git と違います。最初の3 つ:\n{}",
            differ.len(), total, differ.iter().take(3).cloned().collect::<Vec<_>>().join("\n----\n"));
    }

    /* 性質の試験：ランダムな変更を大量に作り、内容が失われないことを確認する */

    #[test]
    fn 片方だけが書いた内容は失われない() {
        let mut d = Dice(42);
        for _ in 0..2000 {
            let was = some_note(&mut d);
            let ours = edited(&mut d, &was);
            let theirs = edited(&mut d, &was);
            let m = merge(&was.concat(), &ours.concat(), &theirs.concat());
            let out: Vec<&str> = m.text.split_inclusive('\n').collect();
            // 自分が追加した行（元に無い行）は、必ず結果にある。相手も同じである。
            for r in ours.iter().chain(theirs.iter()) {
                if !was.contains(r) {
                    assert!(out.contains(&r.as_str()), "追加した行が消えました: {r:?}\n前:{:?}\nこの端末:{:?}\n同期先:{:?}\n結果:{:?}",
                        was, ours, theirs, m.text);
                }
            }
            // 同じ入力なら同じ出力になることを確認する。
            assert_eq!(merge(&was.concat(), &ours.concat(), &theirs.concat()), m);
            // 競合の範囲が本文の中を指していることを確認する。
            let n = out.len();
            for &k in m.came.iter().chain(m.both.iter()) {
                assert!(k < n, "マークが本文の外: {k} / {n}");
            }
            for s in &m.spots {
                assert!(s.ours.0 + s.ours.1 <= n && s.theirs.0 + s.theirs.1 <= n);
                assert_eq!(s.ours.0 + s.ours.1, s.theirs.0, "この端末の行の直後に、同期先の行が並ぶ");
            }
        }
    }

    #[test]
    fn 左右を入れ替えても同じ行になる() {
        // 自分と相手を入れ替えても、**残る行の内容は同じ**であることを確認する（順番が異なるだけ）。
        let mut d = Dice(7);
        for _ in 0..1000 {
            let was = some_note(&mut d);
            let ours = edited(&mut d, &was);
            let theirs = edited(&mut d, &was);
            let a = merge(&was.concat(), &ours.concat(), &theirs.concat());
            let b = merge(&was.concat(), &theirs.concat(), &ours.concat());
            let mut x: Vec<&str> = a.text.split_inclusive('\n').collect();
            let mut y: Vec<&str> = b.text.split_inclusive('\n').collect();
            x.sort();
            y.sort();
            assert_eq!(x, y, "この端末と同期先を入れ替えると、結果に含まれる行が変わりました\n前:{:?}\nこの端末:{:?}\n同期先:{:?}", was, ours, theirs);
            assert_eq!(a.needs_eyes(), b.needs_eyes());
        }
    }
}
