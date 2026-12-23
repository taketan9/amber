//! amber の core。ノートについての判断だけを持ち、画面と通信には依存しない。表示はフロントエンドが行う。
//! cian には依存しない（cian が amber に依存する）。詳しい説明: docs/source-notes.ja.md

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
pub mod tabs;
pub mod team;
pub mod zipbox;

use std::sync::atomic::{AtomicBool, Ordering};

/// デスクトップ版の機能（feature `desktop`）を含むビルドかを表す。iPhone 版では false になる。
/// feature `desktop` で有効になるのは、OneNote の取り込み（`onenote`・`amber-onenote`）である。
pub const DESKTOP: bool = cfg!(feature = "desktop");

/// 処理を途中で中止するためのフラグ（`cancel`）と、進み具合を伝える関数（`on_progress`）。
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
