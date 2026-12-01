---
id: task-008
title: iOS 已還清負債可改名稱與利率、金額顯示不經浮點數
status: in_progress
parallel: false
depends_on: [task-007]
affected_files:
  - ios/ExpenseTracker/Core/Models.swift
  - ios/ExpenseTracker/Features/More/AssetsView.swift
  - ios/ExpenseTracker/Features/Budgets/BudgetsView.swift
  - ios/ExpenseTracker/Features/Dashboard/DashboardView.swift
  - ios/ExpenseTracker/Core/Logic/LiabilityEditing.swift
  - ios/Tests/LogicTests/LiabilityEditingTests.swift
  - ios/project.yml
estimated_hours: 3
rules: [rules/00-core/00-overview.md, rules/30-database/05-precision.md]
---
## 目標

已還清（金額 0）的負債在編輯表單：金額欄唯讀，儲存時 PATCH 不送 `amount`（`LiabilityWrite.amount` 改為可省略，nil 時不輸出該 key），只送名稱與利率；未還清的負債行為不變（金額必須大於 0）。「要不要送金額、表單能不能儲存」的判斷抽成 `Core/Logic/LiabilityEditing.swift` 的純函式並補測試。`BudgetsView`、`DashboardView` 目前先把金額轉成 `Double` 再轉回 `Decimal` 來顯示或加總，改成全程用 `Decimal`。`ios/project.yml` 版號改 `MARKETING_VERSION: "1.2.4"`、`CURRENT_PROJECT_VERSION: "7"`。

## Acceptance

- [ ] `docker run --rm -v "$PWD/ios:/pkg" -w /pkg swift:6.1-noble swift test` 全綠，測試名稱含情境編號 S120-13（已還清：可儲存、送出的內容不含 `amount`；未還清且金額 0 → 不可儲存）；另含 `LiabilityWrite` 編碼 `amount` 為 nil 時 JSON 沒有該 key
- [ ] `grep -nE "\.double" ios/ExpenseTracker/Features/Budgets/BudgetsView.swift ios/ExpenseTracker/Features/Dashboard/DashboardView.swift` 中不再有「金額轉 double 後用於加總或顯示金額」的用法（圖表座標軸需要 Double 的地方可保留，於回報逐一說明）
- [ ] `grep -n "MARKETING_VERSION: \"1.2.4\"" ios/project.yml && grep -n "CURRENT_PROJECT_VERSION: \"7\"" ios/project.yml`
- [ ] 畫面行為列為手動步驟：裝新版後開啟已還清負債 → 金額欄不能編輯 → 改名稱儲存成功、仍顯示已還清

## 必讀檔（Just-in-time）

- rules/00-core/00-overview.md
- rules/30-database/05-precision.md
