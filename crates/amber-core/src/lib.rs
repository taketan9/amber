//! amber の core。Markdown のノートについての判断だけを持つ。
//!
//! **このクレートは cian に依存しない。** 依存の向きは `amber ← cian` の一方向とする。
//! cian-core がこのクレートに依存し、既存の `crate::note::…` が動き続けるように再輸出している。
//!
//! 規則は `cian-core` と同じで、I/O の都合と UI に依存しない処理だけを置く。
//! フロントエンド（iPhone の Swift、デスクトップ版の JS、端末の Rust）は表示だけを行う。
//! **同じ判断を二か所に書くと、一度の編集で二つの結果が食い違うため。**

pub mod api;
pub mod callist;
pub mod caltag;
pub mod caltint;
pub mod cloud;
pub mod emoji;
pub mod history;
pub mod ics;
pub mod lock;
pub mod markdown;
pub mod merge;
pub mod naming;
pub mod month;
pub mod note;
pub mod notebook;
#[cfg(feature = "desktop")]
pub mod onenote;
pub mod spare;
pub mod stamp;
pub mod sync;
pub mod text;
pub mod survey;
pub mod team;
pub mod zipbox;

use std::sync::atomic::{AtomicBool, Ordering};

/// このビルドがデスクトップ版の機能を持つかを表す。**iPhone 版では false になる。**
///
/// 代表はゴミ箱である。`trash` クレートは Windows・macOS・Linux 向けで、iPhone には
/// `NSFileManager trashItemAtURL` が無い。ゴミ箱が無い環境では「削除する」と表示する。
/// ゴミ箱へ移したように見せて実際には削除すると、利用者が復元できると誤解するため。
/// cian-core にも同じ名前の定数があるが、cian 側の定数であり、**amber は cian に依存しない。**
pub const DESKTOP: bool = cfg!(feature = "desktop");

/// 処理を途中で中止するためのフラグ（`cancel`）と、進み具合を伝える関数（`on_progress`）。
///
/// cian-core の `progress::Ctl` と同じ形だが、cian-core の型は `elevate`（管理者権限への昇格）と
/// `ops`（ファイル操作）に依存している。ノートの復元に昇格は不要なため、コピーせずに定義し直した。
/// **同じ形の型が二つあるのは重複ではなく、クレートの境界である。**
/// cian-core の型に機能が増えても、こちらの型には影響しない。
pub struct Ctl<'a> {
    pub cancel: &'a AtomicBool,
    pub on_progress: &'a mut dyn FnMut(usize, usize),
}

impl Ctl<'_> {
    pub fn stopped(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }
    pub fn step(&mut self, done: usize, all: usize) {
        (self.on_progress)(done, all);
    }
}
