---
id: task-004
title: iOS 先顯示舊價、背景更新（手機直抓與伺服器兩種報價來源），版號 1.5.0
status: pending
parallel: true
depends_on: []
affected_files:
  - ios/ExpenseTracker/Core/Logic/QuoteFreshness.swift
  - ios/Tests/LogicTests/QuoteFreshnessTests.swift
  - ios/ExpenseTracker/Core/QuoteService.swift
  - ios/ExpenseTracker/Core/Models.swift
  - ios/ExpenseTracker/Features/Dashboard/DashboardView.swift
  - ios/ExpenseTracker/Features/More/AssetsView.swift
  - ios/project.yml
estimated_hours: 5
rules: [rules/00-core/00-overview.md, rules/00-core/03-timezone.md]
---
## 目標

iOS App 打開總覽與資產頁時，淨資產與漲跌幅先用手機裡 7 天內的上次報價立刻顯示，再在背景更新
（規格 `propose-v1.8.0.md` 的 iOS 條目與 S180-15～21；實作邊界見 `tasks-v1.8.0.md § 盲點` 12）。

- **純邏輯**（`Core/Logic/QuoteFreshness.swift`，只依賴 Foundation）：
  - 給報價的年齡、該類報價的 TTL、舊價上限（7 天），判定「新鮮／可先用／不可用」；剛好等於 7 天算可先用，超過才不可用；
    年齡為負（手機時間被調回去）當成新鮮以外的保守處理要寫清楚並有測試
  - 伺服器報價的重查節奏：是否該重查（`prices_stale` 為 true 且已重查次數 < 3）、間隔 2 秒
- **手機直抓**（`QuoteService`）：`netWorth(...)` 增加「允許先用舊價」的模式——每個報價先看快取：新鮮就用；可先用就用舊值並記下
  這次有用到舊價（沿用 `staleSince`）且需要更新；不可用才等外部來源。回傳值要讓呼叫端知道「需要背景更新」。
  背景更新用既有的抓價路徑（成功寫回快取並 `persist()`，失敗退回快取並帶 `staleSince`）。actor 內同一時間只跑一個背景更新。
- **畫面**（`DashboardView.loadNetWorth`、`AssetsView` 載入漲跌幅處）：先用「允許先用舊價」的結果更新畫面；需要背景更新時
  備註顯示「報價更新中」，背景更新完成後再更新數字與備註（成功 →「報價：手機直抓」；失敗 → 既有的「部分為 M/d HH:mm 的快取」文字）。
  畫面離開（task 被取消）時不再更新狀態。下拉更新等既有流程照常可用，不會同時跑兩個背景更新。
- **伺服器報價**：`NetWorth` 型別加 `prices_stale: Bool?`、`prices_as_of: Date?`（可省略；日期解碼沿用 `DateCoding` 既有做法）。
  走 `/net-worth` 時若 `prices_stale == true`：先顯示、備註「報價更新中」，2 秒後重查，最多 3 次；之後仍是舊價，
  備註顯示「報價：伺服器（M/d HH:mm 的價格）」。
- **版號**：`ios/project.yml` `MARKETING_VERSION` 1.5.0、`CURRENT_PROJECT_VERSION` 10。
- 既有行為不變：報價來源設定、清除報價快取、離線橫幅與 GET 回應快取、424 的錯誤文字。

## 測試（先寫、先看它失敗；名稱含情境編號）

`ios/Tests/LogicTests/QuoteFreshnessTests.swift`（XCTest，比照同目錄既有測試的寫法）：
- S180-15：年齡 2 小時、TTL 90 秒、上限 7 天 → 可先用
- S180-18：年齡 8 天 → 不可用；沒有報價由呼叫端處理（文件註明），不在此函式
- S180-19：剛好 7 天 → 可先用；7 天又 1 秒 → 不可用
- 年齡小於 TTL → 新鮮；年齡為負 → 依實作的保守處理
- S180-20：`prices_stale` true 且已重查 0、1、2 次 → 該重查；已重查 3 次 → 不該；`prices_stale` false 或 nil → 不該

S180-16、S180-17、S180-21 與畫面有關，這台機器無法編譯 SwiftUI，列為實機走查（步驟寫在回報裡）。

## 必讀檔（Just-in-time）

- `AGENTS.md`（Code Style、毀滅性操作禁止）、`rules/00-core/00-overview.md`、`rules/00-core/03-timezone.md`
- `docs/Tasks/v1.8.0/propose-v1.8.0.md`、`docs/Tasks/v1.8.0/tasks-v1.8.0.md § 盲點` 12
- `ios/README.md`、`ios/Package.swift`、`ios/ExpenseTracker/Core/QuoteService.swift`、`ios/Tests/LogicTests/`（既有測試寫法）

## Acceptance

1. `docker run --rm -v <worktree>/ios:/src -w /src swift:6.1-noble swift test 2>&1 | tail -15` 全過，輸出含 `QuoteFreshnessTests`
2. `grep -n "MARKETING_VERSION\|CURRENT_PROJECT_VERSION" ios/project.yml` 顯示 1.5.0 與 10
3. `grep -rn "import SwiftUI\|import UIKit" ios/ExpenseTracker/Core/Logic/` 沒有結果（純邏輯不依賴 UI 框架）
4. SwiftUI 與 `QuoteService` 的編譯由推分支後的 `ios-build.yml` 驗證（worker 不推送，標「待 Actions 驗證」）
