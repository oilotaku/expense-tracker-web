# Fixed v1.7.0

> 格式 → `HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`（CORE-071～074）。

## §1 — S170-13 的測試資料用「500」，實際 API 回傳「500.00」，情境在真實資料下不成立

- **time**: 2026-12-22T09:38:00+08:00
- **commit**: `pending`
- **files**: `frontend/src/utils/amountExpression.ts`、`frontend/src/components/transactions/TransactionFormDialog.tsx`、`frontend/src/components/transactions/TransactionFormDialog.test.tsx`、`frontend/src/components/TransactionList.test.tsx`
- **問題**: task-002 的 S170-13 測試以金額 `500` 開啟編輯表單，Backspace 再打 5 得到 `505`，通過。寫 e2e 時對照交易清單的實際資料才發現 API 金額固定兩位小數（`500.00`），
  編輯表單原樣預帶，金額欄只能從尾端刪，真實操作會得到 `500.05`。
- **根因**: 寫情境與元件測試時用了手寫的整數金額，沒有對照 `TransactionResponse.amount` 的實際格式；既有測試「編輯模式預帶既有值」同樣用整數 `3000`，沒有任何一個元件測試用到兩位小數的預帶值來提醒。
- **修正**: 1. `utils/amountExpression.ts` 新增 `trimAmountZeros`（只處理純數字，去掉小數尾端的 0 與多餘的小數點）。2. `TransactionFormDialog` 編輯模式預帶金額時套用（一般交易與轉帳兩處）。
  3. S170-13 測試改用 `500.00`，並補「不改金額直接儲存送出 500」。4. `TransactionList.test.tsx` 的預帶金額斷言由 `120.50` 改為 `120.5`（行為刻意改變）。propose 加變更紀錄。
- **rule**: NONE
- **後續**: reflect 候選（測試資料要照 API 實際格式，尤其金額與日期這類有固定格式的欄位）。
