---
id: task-002
title: 交易表單日期與起算日換用月曆、Dialog 的 Esc 讓給月曆（前端）
status: done
parallel: false
depends_on: [task-001]
affected_files:
  - frontend/src/components/transactions/TransactionFormDialog.tsx
  - frontend/src/components/transactions/TransactionFormDialog.test.tsx
  - frontend/src/components/transactions/RecurringFieldset.tsx
  - frontend/src/components/transactions/RecurringFieldset.test.tsx
  - frontend/src/components/common/Dialog.tsx
  - frontend/src/components/common/Dialog.test.tsx
  - frontend/src/components/common/DateField.tsx       # 實作時追加：起算日有停用狀態，DateField 補 disabled
  - frontend/src/components/common/DateField.test.tsx
estimated_hours: 4
rules: [FE-043, FE-048, FE-053]
---
## 目標

- `TransactionFormDialog` 的「日期」欄改用 `<DateField>`（以 react-hook-form `Controller` 接 `transactionDate`），送出格式不變（`YYYY-MM-DDT00:00:00+08:00`，→ FE-043）。一般交易與轉帳共用。
- `RecurringFieldset` 的「起算日」改用 `<DateField>`，`anchorDate` 仍為 `YYYY-MM-DD`。
- 共用 `Dialog`：`RadixDialog.Content` 加 `onEscapeKeyDown`，事件目標在 `[data-dialog-esc-guard]` 內時 `preventDefault`（不關 Dialog），其餘行為不變。
- 既有測試照舊全綠；依賴 `<input type="date">` 的既有測試若改寫，只改選取方式，不弱化斷言。

## Acceptance

`FE` 同 task-001：

- [x] `$FE "npm ci && npx vitest run src/components/transactions/TransactionFormDialog.test.tsx src/components/transactions/RecurringFieldset.test.tsx src/components/common/Dialog.test.tsx"` 全綠，測試名稱含情境編號：
  S140-02（編輯 12/04 的支出，月曆點 1 號後儲存 → 送出 `transaction_date` 為 `2026-12-01T00:00:00+08:00`）、
  S140-03（編輯 12/04 的轉帳，改成 11/30 → 送出的轉帳 `transaction_date` 為 `2026-11-30T00:00:00+08:00`）、
  S140-08（Dialog 內月曆開著時按 Esc → 月曆關閉、Dialog 仍開著；月曆關著時按 Esc → Dialog 照常關閉）、
  S140-11（新增交易勾選固定收支 → 起算日有「選擇日期」按鈕，月曆選日後 `anchorDate` 更新）
- [x] `$FE "npm ci && npm run lint && npm run typecheck && npm run test -- --run && npm run build"` 全綠
- [x] `git diff --exit-code` 在 build 後無差異（→ CORE-144）

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/10-frontend/04-datetime.md
- rules/10-frontend/05-components.md
- docs/Tasks/v1.4.0/propose-v1.4.0.md
