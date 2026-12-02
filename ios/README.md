# iOS App（SwiftUI）

記帳網站的原生 iOS 版，直接呼叫既有 FastAPI（經前端同源 `/api/v1`），後端不需改動。

- 登入沿用 HttpOnly cookie（`access_token`），支援 PIN 快速登入
- 第一次開啟輸入伺服器位址（和瀏覽器開的網址相同；未寫開頭會補 `https://`，1.2.2 起也接受 `http://`，取捨見 `docs/Arch/adr/0008-ios-http-and-development-env.md`）
- 需求 iOS 17+；專案檔由 [XcodeGen](https://github.com/yonaskolb/XcodeGen) 依 `project.yml` 產生，不進版控

## 建置

手動觸發 `.github/workflows/ios-build.yml`（`gh workflow run ios-build.yml --ref <分支>`，分支要先推上去），在 macOS runner 產生未簽名 IPA（artifact `ExpenseTracker-unsigned`），再自行簽名安裝。

本機有 Xcode 時：

```bash
cd ios
brew install xcodegen
cp icon-source.png ExpenseTracker/Assets.xcassets/AppIcon.appiconset/AppIcon.png
xcodegen generate && open ExpenseTracker.xcodeproj
```

## 邏輯測試

金額型別（`Money`）、金額解析與四捨五入、還款金額驗證、負債表單的儲存判斷（含 `LiabilityWrite`）、伺服器位址整理、離線佇列判斷放在 `ExpenseTracker/Core/Logic/`（只能 `import Foundation`，同時編進 App），由 `Package.swift` 包成套件，測試在 `Tests/LogicTests/`。Linux 與 macOS 都能跑：

```bash
# 在 repo 根目錄（無 Swift 環境時用官方映像；產生的 ios/.build/ 已忽略）
docker run --rm -v "$PWD/ios:/pkg" -w /pkg swift:6.1-noble swift test

# 有 Swift／Xcode 時
cd ios && swift test
```

CI（`.github/workflows/ci.yml` 的 `ios-logic-test`）在 PR 與 main 上跑同一個指令；App 整體能否編譯仍要手動觸發 `ios-build.yml`。
