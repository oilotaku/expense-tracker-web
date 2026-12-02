---
id: task-009
title: iOS 交易類型容錯解碼與交易清單顯示買賣列
status: done
parallel: true
depends_on: [task-003]
affected_files:
  - ios/ExpenseTracker/Core/Logic/TransactionKind.swift
  - ios/Tests/LogicTests/TransactionKindTests.swift
  - ios/ExpenseTracker/Core/Models.swift
  - ios/ExpenseTracker/Core/OfflineStore.swift
  - ios/ExpenseTracker/UI/Theme.swift
  - ios/ExpenseTracker/Features/Transactions/TransactionListView.swift
  - ios/ExpenseTracker/Features/Transactions/TransactionFormView.swift
  - ios/ExpenseTracker/Features/More/RecurringView.swift
  - ios/ExpenseTracker/Features/Dashboard/DashboardView.swift
estimated_hours: 4
rules: [rules/00-core/00-overview.md, rules/50-ci-cd/00-overview.md]
---
## 目標

- 在 `Core/Logic/TransactionKind.swift`（只用 Foundation）定義交易類型的解碼規則：已知值 `income`／`expense`／`transfer`／`trade`，其他任何字串解成 `unknown`（保留原字串），**不得讓整個回應解碼失敗**。`Models.swift` 的交易回應改用它；交易回應加上 task-003 的 `trade` 摘要（選填）。
- 交易清單與總覽最近交易：`trade` 列顯示「買入／賣出 {名稱} {數量}{單位}」與帶號金額（買入 −、賣出 +），點擊不開編輯、左滑沒有刪除，改為提示「請到 更多 → 資產 / 負債 管理」；`unknown` 列顯示「其他」與金額，同樣不可編輯。
- 記一筆、週期規則的類型選項維持收入／支出（／轉帳），不出現 `trade` 與 `unknown`；離線佇列只接受這些類型。
- VoiceOver：`trade` 列的朗讀內容含「買入」或「賣出」、名稱與帶號金額。

## Acceptance

- [x] `docker run --rm -v "$PWD/ios:/pkg" -w /pkg swift:6.1-noble swift test` 全綠，測試名稱含情境編號：S130-22（交易陣列中混一筆 `"transaction_type":"dividend"` → 整個陣列解碼成功、該筆為 `unknown("dividend")`、其餘筆正常）；另含 `trade` 帶摘要與不帶摘要兩種 JSON 都能解碼
- [x] `grep -rnE "^import (SwiftUI|UIKit|Combine)" ios/ExpenseTracker/Core/Logic` 無結果
- [x] `git status --porcelain ios` 在跑完 `swift test` 後只有本 task 的檔案變動（`.build/` 已忽略）
- [ ] App 能否編譯列為手動步驟：推分支後由 GitHub Actions `ios-build.yml` 驗證（推送需使用者同意）——待推送

## 必讀檔（Just-in-time）

- rules/00-core/00-overview.md
- rules/50-ci-cd/00-overview.md
- docs/Rules/01-money-format.md
