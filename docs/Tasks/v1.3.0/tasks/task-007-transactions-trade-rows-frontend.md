---
id: task-007
title: 交易清單、總覽最近交易與篩選顯示買賣列（前端）
status: in_progress
parallel: true
depends_on: [task-003]
affected_files:
  - frontend/src/lib/api/transactionsApi.ts
  - frontend/src/components/TransactionList.tsx
  - frontend/src/components/TransactionList.test.tsx
  - frontend/src/app/transactions/page.tsx
  - frontend/src/app/transactions/page.test.tsx
  - frontend/src/app/dashboard/page.tsx
  - frontend/src/app/dashboard/page.test.tsx
  - frontend/src/components/transactions/TransactionFormDialog.tsx
  - frontend/src/components/transactions/TransactionFormDialog.test.tsx
estimated_hours: 4
rules: [rules/10-frontend/00-overview.md, rules/10-frontend/02-api-and-state.md, rules/10-frontend/05-components.md, rules/10-frontend/06-rwd.md]
---
## 目標

- `transactionsApi.ts`：`TransactionType` 加 `'trade'`，回應型別加 task-003 的 `trade` 摘要（可為 null）；`NonTransferType` 等衍生型別改為只含 `income`／`expense`，避免表單把 `trade` 當成可選類型。
- 交易清單（桌機表格與行動卡片）：`trade` 列顯示「買入／賣出 {名稱} {數量}{單位}」，金額帶號（買入 −、賣出 +），不顯示分類；**沒有編輯與刪除按鈕**，改顯示一個連到資產頁的「在資產頁管理」連結。讀屏名稱比照既有交易卡（含類型與帶號金額）。
- 類型篩選加「買賣」選項，送出 `transaction_type=trade`（後端篩選）。
- 總覽「最近交易」的 `trade` 列顯示同樣文字與帶號金額。
- `TransactionFormDialog`：收支類型選項維持收入／支出／轉帳，不出現買賣；若以 `trade` 列開啟（防禦）則不渲染表單。

## Acceptance

- [ ] `npm run test -- --run src/components/TransactionList.test.tsx src/app/transactions/page.test.tsx src/app/dashboard/page.test.tsx src/components/transactions/TransactionFormDialog.test.tsx` 全綠（msw），測試名稱含情境編號：S130-10（一買一賣 → 顯示「買入 2330 100 股」金額 −102,145 與「賣出 …」金額帶 +；篩選「買賣」送出 `transaction_type=trade`）、S130-11（`trade` 列沒有編輯與刪除按鈕，有「在資產頁管理」連結指向 `/assets`）
- [ ] 另含：總覽最近交易的 `trade` 列顯示「買入／賣出 名稱」；表單的收支類型選項只有收入、支出、轉帳
- [ ] `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠
- [ ] `git diff --exit-code` 在 build 後無差異（→ CORE-144）

前端指令在 `node:<NODE_VERSION>-alpine` 容器內執行，同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/10-frontend/02-api-and-state.md
- rules/10-frontend/05-components.md
- rules/10-frontend/06-rwd.md
- docs/Rules/01-money-format.md
