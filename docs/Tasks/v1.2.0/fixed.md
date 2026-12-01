# fixed — v1.2.0

> 格式定義：`HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`（CORE-072）。`§N` 全版本連號。

## §1 — task-007 的 `affected_files` 寫錯位置，離線佇列與金額解析的邏輯抽出後沒有接回 App

- **time**: 2026-12-01T15:20:00+08:00
- **commit**: pending（分支 `feat/v1.2.0-t007`）
- **files**: `docs/Tasks/v1.2.0/tasks/task-007-ios-logic-package-and-tests.md`、`ios/ExpenseTracker/Core/Formatting.swift`、`ios/ExpenseTracker/Core/AppState.swift`、`ios/ExpenseTracker/Features/Transactions/TransactionFormView.swift`
- **問題**: worker 依 task 抽出四塊純邏輯並通過 41 個測試，但離線佇列的判斷與上傳迴圈實際在 `TransactionFormView.swift`、`AppState.swift`，字串金額解析在 `Formatting.swift`，三個檔都不在 `affected_files`；worker 依 CORE-140 停手，結果是測試涵蓋的程式 App 沒有在用。
- **根因**: orchestrator 拆 task 時只憑審查摘要的檔名（`OfflineStore.swift`、`Pickers.swift`）填 `affected_files`，沒有實際開檔確認邏輯所在位置；iOS 不在 harness 技術棧內，也沒有既有 task 可對照。
- **修正**: 1. task-007 的 `affected_files` 補上三個檔並在 task 檔註記；2. 請 worker 把 `MoneyFormat.parseAmount`、進佇列判斷、上傳迴圈改為呼叫 `Core/Logic`，確保被測試的程式就是 App 執行的程式；3. 上傳迴圈加逐筆回呼，結果在送下一筆之前寫回佇列。
- **rule**: CORE-065
- **後續**: reflect 候選——拆 task 填 `affected_files` 前必須實際讀過該檔確認邏輯位置，不可只憑摘要或檔名推測。
