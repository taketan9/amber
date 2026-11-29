# amber on iPhone

iPhone 版の amber です。デスクトップ版のうち、ノートとカレンダーの機能を iPhone で使えるようにしたものです。
判断はすべて `amber-core` が行い、iPhone 版は C ABI（`amber_call` / `amber_free`）を通して結果を受け取ります。

Xcode のプロジェクト名とターゲット名は `Cian` のままです。変更すると iOS が別のアプリと見なし、
iPhone のノートと設定が消えるためです（画面に表示されるアプリ名は `amber` です）。

## ビルドの手順

```sh
./scripts/ios-build.sh                 # Rust を 3 つのターゲット向けにビルドし、XCFramework にまとめる
xcodebuild -project ios/Cian.xcodeproj -target Cian \
  -sdk iphonesimulator -configuration Debug -arch x86_64 build
```

実機に入れる場合は署名が必要です。通常は `./scripts/phone-install.sh` を使います（[docs/on-device.ja.md](../docs/on-device.ja.md)）。
手で実行する場合のコマンドは次のとおりです。

```sh
xcodebuild -project ios/Cian.xcodeproj -target Cian \
  -sdk iphoneos -configuration Debug -allowProvisioningUpdates build
xcrun devicectl device install app --device <UDID> ios/build/Debug-iphoneos/Cian.app
```

## 注意すること

**`project.pbxproj` の設定の部分にコメントを書きません。** Xcode はプロジェクトを開いて保存するたびに
ファイルを整形し直し、書いたコメントを通知せずに削除するためです。
このため、プロジェクトの説明はこの README に書きます。

**ソースのファイルを `project.pbxproj` に列挙しません。** Xcode 16 の同期グループを使い、
`Cian` フォルダをそのままターゲットのソースにしています。ファイルを列挙する形式は、
マージのたびに衝突しやすく、直し損ねるとファイルがビルドから外れるためです。

**`Info.plist` は自動生成せず、手で書いています。** `GENERATE_INFOPLIST_FILE` は、Xcode に
build setting があるキーしか扱えません。`UIFileSharingEnabled` には build setting が無いため、
指定しても通知なく除外されます。一方、`LSSupportsOpeningDocumentsInPlace` は反映されるため、
「ファイル」アプリ側の問題のように見えます。ノートのフォルダが「ファイル」アプリに表示されるのは、
この 2 つの設定がそろった場合だけです。

**Rust のビルドには `[profile.ios]` を使います（`release` ではありません）。** `release` は
`strip = "symbols"` で `_amber_call` と `_amber_free` を削除し、`lto = "thin"` が
Xcode より新しい LLVM のビットコードを残すためです。どちらもリンクエラーとしてしか
表示されず、エラーの内容からは原因が分かりません。

**Xcode のビルドは Rust をビルドし直しません。** Xcode がリンクするのはビルド済みの
`target/ios/AmberFFI.xcframework` です。このため、`amber-core` や `amber-ffi` を変更したあとに
Xcode だけでビルドすると、ビルドもインストールも起動も成功しますが、
**新しいボタンをタップした時点で「知らない操作: remind」のようなエラーが表示されます。**
エラーの内容が Swift 側の問題に見えるため、原因の特定に時間がかかります。
これを防ぐため、`Engine freshness` というビルドフェーズ（`scripts/ios-fresh.sh`）を最初に実行し、
Rust のソースがライブラリより新しい場合は、その場でビルドを失敗させる仕組みです。
ビルドフェーズを追加する場合、id には使われていない 24 桁の値を選んでください。
既存の id と重複すると、Xcode は「プロジェクトを読めません」としか表示しません。

**アクセントの色は `Assets.xcassets/AccentColor` です**（ライトとダークのそれぞれ）。
`ASSETCATALOG_COMPILER_GLOBAL_ACCENT_COLOR_NAME` と、`CianApp` の `.tint` の両方で
指定しています。前者は Xcode のプレビューとシステムの UI のため、後者はアプリの画面のための指定です。

**無料の Apple ID の署名は 7 日で切れます。** 切れた場合は、上のインストールをやり直してください。
ノートは同期先と iPhone の中に残るため、入れ直してもノートは失われません。

## 初めて実機に入れる際に一度だけ必要な設定

1. Xcode → Settings → Accounts に Apple ID を追加します（無料の Apple ID でかまいません）。
2. プロジェクトの Signing & Capabilities で Team を選択します（`DEVELOPMENT_TEAM`）。
3. iPhone で、設定 → プライバシーとセキュリティ → **デベロッパモード** をオンにし、再起動します。
4. iPhone で、設定 → 一般 → VPN とデバイス管理 → そのデベロッパを **信頼** します。
