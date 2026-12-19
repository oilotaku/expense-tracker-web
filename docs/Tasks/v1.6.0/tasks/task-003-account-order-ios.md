---
id: task-003
title: iOS 帳戶管理排序模式
status: pending
parallel: true
depends_on: [task-001]
affected_files:
  - ios/ExpenseTracker/Core/Logic/AccountReorder.swift
  - ios/Tests/LogicTests/AccountReorderTests.swift
  - ios/ExpenseTracker/Core/Models.swift
  - ios/ExpenseTracker/Core/AppState.swift
  - ios/ExpenseTracker/Core/OfflineStore.swift
  - ios/ExpenseTracker/Features/More/MoreView.swift
estimated_hours: 5
rules: [rules/00-core/00-overview.md]
---
## 目標

iOS 帳戶管理頁可排序（規格 `propose-v1.6.0.md` In Scope「iOS 拖移」；盲點 6）。

- **純邏輯** `Core/Logic/AccountReorder.swift`（Foundation-only，`swift test` 可在 Linux 跑）：
  - `move(uids:fromOffsets:toOffset:)` → 新 uid 順序（與 SwiftUI `onMove` 語意相同）
  - 狀態機：`idle` →（`canStart(isOnline:accountCount:)` 為 true 才可）`editing(original:current:)` → `saving` → 成功回 `idle`（採用回應順序）／失敗回 `idle` 並還原 `original`、帶錯誤訊息
  - `allowsDelete(mode:)`：排序模式中為 false（左滑刪除與長按選單停用）
  - 離線：`canStart` 為 false，提供提示文字「需要連線才能排序」
- **畫面**（`MoreView.swift` 的帳戶管理）：
  - 右上加「排序」按鈕（帳戶 < 2 個時不顯示；離線時 disabled 並顯示提示），按下進入 `EditMode.active`，`ForEach` 加 `.onMove`，
    排序模式中不提供 `.onDelete`、`contextMenu`、新增按鈕
  - 「完成」：順序有變才呼叫 `PUT /accounts/order`（`{"account_uids": [...]}`），送出中顯示進度、按鈕停用；
    成功以回應更新 `state.accounts`，失敗還原並以既有 `ErrorBanner` 顯示錯誤（422 用後端訊息）
  - 底部提示文字加一句「按右上『排序』可調整順序」
- **離線快取**：排序成功後 `GET /accounts` 的快取要變成新順序（直接寫入快取，或成功後重抓一次 `/accounts`），讓之後離線開啟也看到新順序（S160-18）。
- `Models.swift` 的 `Account` 可加選填 `sort_order: Int?`；解碼不得因缺欄位失敗。
- 版號不改（發版時決定）。

## 測試（先寫、先看它失敗；名稱含情境編號）

`ios/Tests/LogicTests/AccountReorderTests.swift`：
- S160-14：把第 2 個（台新）移到最上 → 「台新、中信、日幣、SmartMoney 歷史」；沒移動時「完成」判定不需送出
- S160-15：`editing` 時 `allowsDelete` 為 false，`idle` 時為 true
- S160-16：`saving` 失敗 → 回 `idle`、順序等於 `original`、有錯誤訊息
- S160-17：`canStart(isOnline: false, …)` 為 false 且有提示文字；帳戶 1 個時也為 false
- S160-18：成功 → 採用回應順序（回應與本地不同時以回應為準），並標記需更新快取

## 必讀檔（Just-in-time）

- `AGENTS.md`、`ios/README.md`（編譯與 `swift test` 方式、LiveContainer 安裝注意）
- `docs/Tasks/v1.6.0/propose-v1.6.0.md`、`docs/Tasks/v1.6.0/tasks-v1.6.0.md § 盲點`
- `docs/Arch/adr/0011-account-sort-order.md`（task-001 產出，API 契約）
- 既有 `ios/ExpenseTracker/Core/Logic/OfflineQueuePolicy.swift`（純邏輯寫法範例）、`Core/APIClient.swift`、`Core/OfflineStore.swift`

## Acceptance

- [ ] `docker run --rm -v "$PWD/ios:/pkg" -w /pkg swift:6.1-noble swift test` 全綠，含 `AccountReorderTests` 的 S160-14～18
- [ ] `grep -n "onMove" ios/ExpenseTracker/Features/More/MoreView.swift` 有結果
- [ ] SwiftUI 部分 Pi 無法編譯：由主代理推分支後跑 `ios-build.yml` 確認編譯成功（推送前先問使用者）
