---
id: task-010
title: iOS 資產頁買入、賣出、已實現損益與刪除最近一筆成交
status: done
parallel: false
depends_on: [task-002, task-009]
affected_files:
  - ios/ExpenseTracker/Core/Logic/TradeInput.swift
  - ios/Tests/LogicTests/TradeInputTests.swift
  - ios/ExpenseTracker/Core/Models.swift
  - ios/ExpenseTracker/Features/More/AssetsView.swift
  - ios/ExpenseTracker/Features/More/AssetTradeViews.swift
estimated_hours: 6
rules: [rules/00-core/00-overview.md, rules/30-database/05-precision.md, rules/50-ci-cd/00-overview.md]
---
## 目標

iOS「更多 → 資產 / 負債」做到與網頁相同的買賣功能，串 task-002 的 API。

- `Core/Logic/TradeInput.swift`（只用 Foundation、金額用 `Decimal`）：買賣表單的輸入驗證與賣出預估（數量、金額 > 0；賣出數量換算基本單位後不得超過持有；預估成本 = 本金 × 賣出 ÷ 持有，四捨五入到 0.01，賣光時等於全部本金；損益 = 實收 − 成本）。
- `Models.swift`：成交紀錄、已實現損益合計的回應模型。
- `AssetTradeViews.swift`：買入表單（帳戶只列 TWD）、賣出表單（從持股開啟，顯示持有數量、本金、預估損益）、已實現損益畫面（年度切換、全年與每月合計、明細）、成交紀錄（只有 `deletable` 的列可左滑刪除，409 時顯示「請先刪除這檔較新的成交」）。
- `AssetsView.swift`：金融資產區加「買入」入口、每筆持股加「賣出」（左滑動作與點開後的按鈕都要有，VoiceOver 可從動作選單觸發）、加「已實現損益」與「成交紀錄」入口；原「＋」改名為「登錄已持有的部位」。
- **離線**：`AppState` 判定離線時，買入、賣出、刪除成交按鈕停用並顯示「買賣需要連線」。
- 送出成功後重新載入持股、帳戶與淨資產。

## Acceptance

- [x] `docker run --rm -v "$PWD/ios:/pkg" -w /pkg swift:6.1-noble swift test` 全綠，`TradeInputTests` 測試名稱含情境編號：S130-04（14 股本金 36,000 賣 7 股實收 15,000 → 預估成本 18,000、損益 −3,000）、S130-06（3 股本金 1,000 依序各賣 1 股 → 333.33、333.33、333.34）、S130-07（持有 7 股輸入 8 股 → 驗證失敗）、S130-08（2 張本金 200,000 賣 500 股 → 成本 50,000）
- [x] `grep -rnE "^import (SwiftUI|UIKit|Combine)" ios/ExpenseTracker/Core/Logic` 無結果
- [ ] App 能否編譯列為手動步驟：推分支後由 GitHub Actions `ios-build.yml` 驗證（推送需使用者同意）——待推送
- [ ] 手動（收口時於實機）：S130-21（iOS 買入再賣出，帳戶、持股、損益與網頁一致）、S130-23（關掉網路 → 買入、賣出鈕停用並顯示「買賣需要連線」）——待實機

## 必讀檔（Just-in-time）

- rules/00-core/00-overview.md
- rules/30-database/05-precision.md
- rules/50-ci-cd/00-overview.md
- docs/Rules/01-money-format.md
