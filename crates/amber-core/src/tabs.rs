//! タブの数の上限と、上限を超えたときに閉じるタブの決め方。
//!
//! デスクトップ版と iPhone 版が同じ規則でタブを閉じるため、判断をここに1回だけ書く。

/// タブの数の上限（依頼 556）。
///
/// この値はタブを整理する機能ではなく、整理を忘れて何百件も見て回った場合の上限である。
/// 値を低くすると、まだ使っているタブが通知なく消えるため、低くしない。
pub const TABS_MAX: usize = 50;

/// 閉じるかどうかを決めるための、タブ1枚の情報。
#[derive(Debug, Clone)]
pub struct TabInfo {
    /// タブで開いているノートのパス。
    pub path: String,
    /// 最後に表示した順の番号。大きいほど最近表示したタブである。
    pub seen: u64,
    /// 未保存の内容があるかどうか。
    pub dirty: bool,
}

/// 上限を超えた分だけ、最後に表示したのが古いタブから順に、閉じるタブのパスを返す。
///
/// いま表示しているタブと、未保存の内容があるタブは閉じない。入力途中のタブを
/// 利用者に知らせずに閉じるよりは、上限を超えたままのほうがよいためである。
pub fn overflow(tabs: &[TabInfo], showing: &str) -> Vec<String> {
    if tabs.len() <= TABS_MAX {
        return Vec::new();
    }
    let mut old: Vec<&TabInfo> = tabs.iter().filter(|t| t.path != showing && !t.dirty).collect();
    old.sort_by_key(|t| t.seen);
    old.into_iter().take(tabs.len() - TABS_MAX).map(|t| t.path.clone()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tab(i: usize, dirty: bool) -> TabInfo {
        TabInfo { path: format!("n{i}.md"), seen: i as u64, dirty }
    }

    #[test]
    fn 上限以内なら何も閉じない() {
        let tabs: Vec<_> = (0..TABS_MAX).map(|i| tab(i, false)).collect();
        assert!(overflow(&tabs, "n0.md").is_empty());
    }

    #[test]
    fn 超えた分だけ古いものから閉じ_表示中と未保存は残す() {
        let mut tabs: Vec<_> = (0..TABS_MAX + 3).map(|i| tab(i, false)).collect();
        tabs[1].dirty = true;
        let gone = overflow(&tabs, "n0.md");
        assert_eq!(gone, vec!["n2.md", "n3.md", "n4.md"]);
    }

    #[test]
    fn すべて未保存なら閉じない() {
        let tabs: Vec<_> = (0..TABS_MAX + 2).map(|i| tab(i, true)).collect();
        assert!(overflow(&tabs, "n0.md").is_empty());
    }
}
