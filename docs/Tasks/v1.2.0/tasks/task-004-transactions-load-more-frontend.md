---
id: task-004
title: 交易清單載入更多與後端篩選串接（前端）
status: in_progress
parallel: false
depends_on: [task-002, task-003]
affected_files:
  - frontend/src/components/TransactionList.tsx
  - frontend/src/components/TransactionList.test.tsx
  - frontend/src/lib/api/transactionsApi.ts
estimated_hours: 4
rules: [rules/10-frontend/02-api-and-state.md, rules/10-frontend/05-components.md, rules/10-frontend/06-rwd.md]
---
## 目標

交易清單改為一次載入 50 筆，底部「載入更多」按鈕依 `offset` 繼續載入並接在既有清單後面；已載入筆數等於 `total` 時按鈕消失。帳戶與收支類型篩選改成送給後端（task-002 的 `account_uid`、`transaction_type`），移除前端在已載入頁面內就地過濾的寫法與那段「已知限制」註解；任何篩選條件改變時從第一頁重新載入。編輯、刪除一筆後清單內容要正確（重新載入已載入的範圍或更新快取，擇一，不可出現重複或缺漏）。「載入更多」按鈕符合 44×44px 觸控下限（→ FE-058）。若 harness 規則要求列表分頁走共用 hook（→ FE-048），照規則抽共用。測試假資料的型別必須取自 `transactionsApi.ts` 的回應型別，不另外手寫欄位（→ FE-066）。

## Acceptance

- [ ] `npm run test -- --run src/components/TransactionList.test.tsx` 全綠，測試名稱含情境編號：S120-07（120 筆 → 先 50 筆與「載入更多」；按兩次後 120 筆、按鈕消失）、S120-08（選帳戶後送出的請求帶 `account_uid`，且從第一頁載入）、S120-09（選「收入」後請求帶 `transaction_type=income`）
- [ ] `grep -n "limit: 100" frontend/src/components/TransactionList.tsx` 無結果
- [ ] `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠

## 必讀檔（Just-in-time）

- rules/10-frontend/02-api-and-state.md
- rules/10-frontend/05-components.md
- rules/10-frontend/06-rwd.md
