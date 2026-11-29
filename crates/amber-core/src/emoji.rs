//! 絵文字の表。**表は amber の中に持つ**（依頼 418）。
//!
//! 絵文字の表を外部から取得しない。会社の閉じた端末ではインターネットに接続できず、
//! 接続できる端末でも、接続の状態によって絵文字が表示されない日があってはならないため。
//!
//! **すべての絵文字は載せない。** Unicode の絵文字は 3,000 を超え、その中から選ぶのは
//! 利用者の負担になるため。この表に載せるのは**日本語の名前を付けた
//! 絵文字だけ**とする。名前が付いていない絵文字は検索できないため、載せても使われない。
//! 表に無い絵文字は OS の絵文字パレットから入力できる（`.md` に入るのは同じ文字である）。
//!
//! 1 つの表をデスクトップ版と iPhone 版の両方が読み込む。並びや名前が端末によって異ならないようにするため。

/// 絵文字 1 つ。`words` は**空白で区切った検索の語**（日本語が先）。
pub struct Face {
    pub ch: &'static str,
    pub words: &'static str,
}

/// 絵文字のグループ 1 つ。`icon` はグループを切り替えるボタンに表示する絵文字。
pub struct Group {
    pub name: &'static str,
    pub icon: &'static str,
    pub faces: &'static [Face],
}

const fn f(ch: &'static str, words: &'static str) -> Face {
    Face { ch, words }
}

/// **初めて開いた人が見る 24 個。**
///
/// 「最近つかったもの」の初期値でもある。空の一覧を表示しないため。
/// 選んだ基準は「毎日の返信で使うもの」で、祝う・褒める・頼む・目印を付ける、の 4 つである。
/// 👍 と 👌 は、本人がいちばん使うと言った絵文字である。
pub const FIRST: [&str; 24] = [
    "🎉", "🎊", "🥳", "👏", "🙌", "✨", "👍", "👌",
    "😀", "😂", "🥲", "😍", "🤔", "😴", "🙏", "💪",
    "✅", "❌", "⚠️", "🔥", "⭐️", "📌", "📝", "💡",
];

const FACES: &[Face] = &[
    f("😀", "にっこり 笑顔 うれしい grin"),
    f("😄", "笑う たのしい smile"),
    f("😁", "にやり 笑顔 beam"),
    f("😂", "爆笑 泣き笑い うける joy"),
    f("🤣", "大爆笑 うける rofl"),
    f("🙂", "微笑み ふつう slight"),
    f("😉", "ウィンク wink"),
    f("😊", "照れ うれしい ほほえみ blush"),
    f("😍", "好き 大好き ハート目 heart eyes"),
    f("🥰", "愛しい 好き love"),
    f("😘", "投げキス kiss"),
    f("🤗", "ハグ 歓迎 hug"),
    f("🤔", "考える うーん 悩む thinking"),
    f("🤨", "疑い ほんとに eyebrow"),
    f("😐", "無表情 まじめ neutral"),
    f("🙄", "やれやれ 目をそらす roll eyes"),
    f("😏", "ドヤ にやり smirk"),
    f("😥", "困った すみません sad"),
    f("😭", "号泣 かなしい sob"),
    f("😱", "驚き 悲鳴 scream"),
    f("😳", "びっくり 照れ flushed"),
    f("🥺", "お願い うるうる pleading"),
    f("😤", "ふんぬ 気合い triumph"),
    f("😡", "怒り おこ angry"),
    f("🥲", "うれし涙 やれやれ tear"),
    f("😅", "汗 苦笑い sweat"),
    f("😇", "天使 いい子 innocent"),
    f("🤩", "きらきら すごい star struck"),
    f("😎", "かっこいい サングラス cool"),
    f("🥳", "お祝い パーティ party"),
    f("😴", "寝る おやすみ sleep"),
    f("🤒", "熱 具合が悪い sick"),
    f("🤯", "衝撃 頭が爆発 mind blown"),
    f("🫠", "とけた だめ melting"),
    f("😬", "気まずい grimace"),
    f("🤫", "しずかに ないしょ shush"),
];

const HANDS: &[Face] = &[
    f("👍", "いいね ぐっど 賛成 親指 good thumbs up"),
    f("👎", "だめ 反対 thumbs down"),
    f("👌", "オーケー おっけー 了解 ok"),
    f("🙏", "お願い ありがとう 拝む 感謝 pray thanks"),
    f("👏", "拍手 すごい clap"),
    f("🙌", "やった 万歳 raise hands"),
    f("🤝", "握手 よろしく handshake"),
    f("✌️", "ピース victory"),
    f("🤞", "祈る うまくいけ fingers crossed"),
    f("👋", "やあ ばいばい 手を振る wave"),
    f("💪", "がんばる 力こぶ muscle"),
    f("🫡", "了解 敬礼 salute"),
    f("👀", "見てる 注目 eyes"),
    f("🧠", "頭 考え brain"),
    f("❤️", "ハート 好き heart"),
    f("💔", "失恋 かなしい broken heart"),
    f("🎯", "的中 ねらい target"),
    f("🫶", "ハートの手 感謝 heart hands"),
];

const NATURE: &[Face] = &[
    f("🐶", "犬 いぬ dog"),
    f("🐱", "猫 ねこ cat"),
    f("🐻", "熊 くま bear"),
    f("🐰", "兎 うさぎ rabbit"),
    f("🐼", "パンダ panda"),
    f("🐧", "ペンギン penguin"),
    f("🐤", "ひよこ chick"),
    f("🐝", "蜂 はち bee"),
    f("🐢", "亀 かめ turtle"),
    f("🐳", "鯨 くじら whale"),
    f("🌸", "桜 さくら 花 cherry blossom"),
    f("🌱", "芽 はじまり 育つ seedling"),
    f("🌳", "木 き tree"),
    f("🍀", "四つ葉 幸運 clover"),
    f("🌼", "花 はな flower"),
    f("🌞", "太陽 晴れ sun"),
    f("🌙", "月 夜 moon"),
    f("⭐️", "星 ほし star"),
    f("☁️", "雲 くもり cloud"),
    f("🌧️", "雨 あめ rain"),
    f("❄️", "雪 ゆき 寒い snow"),
    f("🌈", "虹 にじ rainbow"),
    f("🔥", "炎 ほのお 熱い すごい fire"),
    f("💧", "水 しずく drop"),
    f("🌊", "波 海 wave"),
    f("🏔️", "山 やま mountain"),
];

const FOOD: &[Face] = &[
    f("🍎", "りんご 林檎 apple"),
    f("🍌", "バナナ banana"),
    f("🍇", "ぶどう 葡萄 grapes"),
    f("🍓", "いちご 苺 strawberry"),
    f("🍅", "トマト tomato"),
    f("🥕", "にんじん 人参 carrot"),
    f("🍞", "パン ぱん bread"),
    f("🍚", "ご飯 ごはん 米 rice"),
    f("🍙", "おにぎり onigiri"),
    f("🍜", "ラーメン 麺 ramen"),
    f("🍣", "寿司 すし sushi"),
    f("🍛", "カレー curry"),
    f("🍕", "ピザ pizza"),
    f("🍔", "ハンバーガー burger"),
    f("🍰", "ケーキ cake"),
    f("🍩", "ドーナツ doughnut"),
    f("🍫", "チョコ chocolate"),
    f("☕️", "コーヒー 珈琲 coffee"),
    f("🍵", "お茶 緑茶 tea"),
    f("🍺", "ビール beer"),
    f("🥛", "牛乳 ミルク milk"),
    f("🧃", "ジュース juice"),
];

const DOING: &[Face] = &[
    f("⚽️", "サッカー soccer"),
    f("⚾️", "野球 baseball"),
    f("🏃", "走る ランニング run"),
    f("🚶", "歩く walk"),
    f("🧘", "座禅 落ち着く meditate"),
    f("🎧", "音楽 ヘッドホン music"),
    f("🎸", "ギター guitar"),
    f("🎮", "ゲーム game"),
    f("📷", "写真 カメラ camera"),
    f("🎬", "映画 撮影 movie"),
    f("🎨", "絵 アート art"),
    f("✈️", "飛行機 旅 plane"),
    f("🚗", "車 くるま car"),
    f("🚃", "電車 でんしゃ train"),
    f("🏠", "家 いえ home"),
    f("🏢", "会社 ビル office"),
    f("🏥", "病院 hospital"),
    f("🛏️", "寝る ベッド bed"),
    f("🛒", "買い物 カート cart"),
    f("🎁", "贈り物 プレゼント gift"),
    f("🎂", "誕生日 ケーキ birthday"),
    f("🎊", "紙吹雪 お祝い confetti"),
    f("🎉", "クラッカー おめでとう 祝い パーティ tada"),
    f("🍾", "乾杯 シャンパン champagne"),
];

const THINGS: &[Face] = &[
    f("📝", "メモ 書く note memo"),
    f("📄", "書類 ファイル page"),
    f("📚", "本 ほん 資料 books"),
    f("📌", "ピン 留める 大事 pin"),
    f("📎", "クリップ 添付 clip"),
    f("📁", "フォルダ folder"),
    f("🗓️", "予定 カレンダー calendar"),
    f("⏰", "時間 目覚まし alarm"),
    f("⏳", "待ち 砂時計 hourglass"),
    f("💡", "ひらめき アイデア idea bulb"),
    f("🔑", "鍵 かぎ key"),
    f("🔒", "鍵をかける 非公開 lock"),
    f("💰", "お金 かね money"),
    f("💻", "パソコン ノートパソコン laptop"),
    f("📱", "スマホ 電話 phone"),
    f("🖥️", "画面 デスクトップ desktop"),
    f("⌨️", "キーボード keyboard"),
    f("🖨️", "印刷 プリンタ printer"),
    f("🔍", "探す 検索 虫眼鏡 search"),
    f("🔧", "直す 工具 wrench"),
    f("🧹", "掃除 片づけ broom"),
    f("🗑️", "ごみ箱 捨てる trash"),
    f("💊", "薬 くすり pill"),
    f("✉️", "手紙 メール mail"),
    f("📢", "お知らせ announce"),
    f("🔔", "通知 ベル bell"),
    f("🏷️", "タグ ラベル label"),
    f("🧪", "実験 試す test"),
];

const SIGNS: &[Face] = &[
    f("✅", "チェック 済み 完了 done check"),
    f("☑️", "チェック 済み checkbox"),
    f("❌", "だめ 中止 バツ cross"),
    f("⭕️", "まる 正解 circle"),
    f("⚠️", "注意 警告 warning"),
    f("❓", "疑問 質問 question"),
    f("❗️", "大事 注目 exclamation"),
    f("💯", "満点 完璧 hundred"),
    f("✨", "きらきら 新しい すごい sparkles"),
    f("🚀", "打ち上げ 速い 出発 rocket"),
    f("🐛", "不具合 バグ bug"),
    f("🔗", "リンク つなぐ link"),
    f("➡️", "右 次へ right"),
    f("⬅️", "左 戻る left"),
    f("⬆️", "上 up"),
    f("⬇️", "下 down"),
    f("🔁", "繰り返し ループ repeat"),
    f("➕", "足す 追加 plus"),
    f("➖", "引く 減らす minus"),
    f("🆕", "新しい new"),
    f("🆗", "オーケー ok"),
    f("🈵", "満 いっぱい full"),
    f("🅰️", "A えー a"),
    f("🔴", "赤 red"),
    f("🟠", "橙 orange"),
    f("🟡", "黄 yellow"),
    f("🟢", "緑 green"),
    f("🔵", "青 blue"),
    f("⚫️", "黒 black"),
    f("⚪️", "白 white"),
];

/// すべてのグループ。**この並びがそのまま、グループを切り替えるボタンの並びになる。**
pub const GROUPS: &[Group] = &[
    Group { name: "顔", icon: "😀", faces: FACES },
    Group { name: "手・気持ち", icon: "👍", faces: HANDS },
    Group { name: "自然・動物", icon: "🌸", faces: NATURE },
    Group { name: "食べもの", icon: "🍎", faces: FOOD },
    Group { name: "することと場所", icon: "⚽️", faces: DOING },
    Group { name: "もの", icon: "📝", faces: THINGS },
    Group { name: "記号", icon: "✅", faces: SIGNS },
];

/// 画面に渡す形にする。デスクトップ版も iPhone 版もこの表を 1 回受け取り、その後は画面の側で並べる。
pub fn table() -> serde_json::Value {
    serde_json::json!({
        "first": FIRST,
        "groups": GROUPS.iter().map(|g| serde_json::json!({
            "name": g.name,
            "icon": g.icon,
            "faces": g.faces.iter().map(|x| serde_json::json!({
                "ch": x.ch, "words": x.words,
            })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn 絵文字はどれも日本語の語を持ち_一度だけ出る() {
        let mut seen = std::collections::HashMap::new();
        for g in super::GROUPS {
            assert!(!g.faces.is_empty(), "{} が空です", g.name);
            for x in g.faces {
                // **名前の無い絵文字は載せない。** 検索できないため、載せても使われない。
                assert!(!x.words.trim().is_empty(), "{} に探し言葉がありません", x.ch);
                assert!(
                    x.words.chars().any(|c| c > '\u{7f}'),
                    "{} の探し言葉が日本語を含みません: {}",
                    x.ch,
                    x.words
                );
                // 同じ絵文字が 2 つのグループに載っていると、検索結果に 2 回表示されるため。
                if let Some(was) = seen.insert(x.ch, g.name) {
                    panic!("{} が {was} と {} の両方にあります", x.ch, g.name);
                }
            }
        }
        // 最初の 24 個は、どれも表のどこかに載っていることを確認する。載っていないと、選択したあと
        // 「最近つかったもの」から名前を取得できないため。
        for ch in super::FIRST {
            assert!(seen.contains_key(ch), "{ch} が表にありません");
        }
        // 本人がいちばん使うと言った絵文字。
        assert!(super::FIRST.contains(&"👍"), "👍 が初めの 24 にありません");
        assert!(super::FIRST.contains(&"👌"), "👌 が初めの 24 にありません");
    }
}
