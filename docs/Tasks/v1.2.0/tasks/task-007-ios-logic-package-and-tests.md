---
id: task-007
title: iOS 金額與離線邏輯抽成可測試的純邏輯並補測試
status: in_progress
parallel: true
depends_on: []
affected_files:
  - ios/Package.swift
  - ios/.gitignore
  - ios/ExpenseTracker/Core/Logic/AmountParsing.swift
  - ios/ExpenseTracker/Core/Logic/RepaymentValidation.swift
  - ios/ExpenseTracker/Core/Logic/ServerAddress.swift
  - ios/ExpenseTracker/Core/Logic/OfflineQueuePolicy.swift
  - ios/Tests/LogicTests/AmountParsingTests.swift
  - ios/Tests/LogicTests/RepaymentValidationTests.swift
  - ios/Tests/LogicTests/ServerAddressTests.swift
  - ios/Tests/LogicTests/OfflineQueuePolicyTests.swift
  - ios/ExpenseTracker/UI/Pickers.swift
  - ios/ExpenseTracker/Features/Auth/AuthViews.swift
  - ios/ExpenseTracker/Core/OfflineStore.swift
  - ios/ExpenseTracker/Core/Formatting.swift
  - ios/ExpenseTracker/Core/AppState.swift
  - ios/ExpenseTracker/Features/Transactions/TransactionFormView.swift
  - ios/ExpenseTracker/Features/More/AssetsView.swift
  - .github/workflows/ci.yml
  - ios/README.md
estimated_hours: 6
rules: [rules/00-core/00-overview.md, rules/50-ci-cd/00-overview.md]
---
## 目標

iOS 不在 harness 技術棧內，本 task 只適用核心規則（commit 格式、毀滅性操作、不擴 scope）。把下列只依賴 Foundation 的邏輯從畫面程式抽到 `ios/ExpenseTracker/Core/Logic/`（App target 的 `sources: ExpenseTracker` 會自動包含），畫面改為呼叫它們，行為不變：金額字串解析與四捨五入（現在在 `UI/Pickers.swift`）、還款金額驗證（等於剩餘可送出；超過、0、負數擋下）、伺服器位址整理（沒寫開頭補 `https://`、保留 `http://`、去掉結尾斜線）、離線佇列的判斷（只有確定沒送出才進佇列；逾時或 504 標「不確定」且不自動重送；恢復連線依序上傳、不重送）。

新增 `ios/Package.swift`：一個只含 `ExpenseTracker/Core/Logic` 的 library target 與 `Tests/LogicTests` 測試 target，讓 `swift test` 在 Linux 與 macOS 都能跑（Logic 內**禁** import SwiftUI / UIKit / Combine）。`ios/.gitignore` 加 `.build/`。`.github/workflows/ci.yml` 新增一個獨立 job 用官方 swift 映像跑 `swift test`（Action 一律釘 commit SHA；不加進 `publish-images` 的 `needs`）。`ios/README.md` 補一段怎麼跑測試。

> 2026-12-01 更正：`affected_files` 補上 `Core/Formatting.swift`、`Core/AppState.swift`、`Features/Transactions/TransactionFormView.swift`（字串金額解析與離線佇列的判斷實際在這三個檔，見 `fixed.md` §1）。範圍仍在 propose In Scope 內，不是擴 scope。

## Acceptance

- [ ] `docker run --rm -v "$PWD/ios:/pkg" -w /pkg swift:6.1-noble swift test` 全綠，測試名稱含情境編號：S120-14（剩餘 7,400：輸入 7400 通過；7400.01、0、-1 被擋；字串「7,400」解析為 7400）、S120-15（確定沒送出 → 進佇列；逾時與 504 → 標不確定且不自動重送；恢復連線後每筆只上傳一次）
- [ ] 另含：伺服器位址整理三案；金額四捨五入到小數兩位的邊界（第三位為 5）
- [ ] `grep -rnE "^import (SwiftUI|UIKit|Combine)" ios/ExpenseTracker/Core/Logic` 無結果
- [ ] `git status --porcelain ios` 在跑完 `swift test` 後乾淨（`.build/` 已忽略）
- [ ] App 是否仍能編譯列為手動步驟：推分支後由 GitHub Actions `ios-build.yml` 驗證（推送需使用者同意）

## 必讀檔（Just-in-time）

- rules/00-core/00-overview.md
- rules/50-ci-cd/00-overview.md
