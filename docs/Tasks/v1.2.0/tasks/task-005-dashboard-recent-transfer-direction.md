---
id: task-005
title: 總覽最近交易的轉帳列分出轉入與轉出（前端）
status: in_progress
parallel: false
depends_on: [task-003]
affected_files:
  - frontend/src/app/dashboard/page.tsx
  - frontend/src/app/dashboard/page.test.tsx
estimated_hours: 1
rules: [rules/10-frontend/05-components.md, rules/10-frontend/00-overview.md]
---
## 目標

總覽「最近交易」的轉帳列目前不分方向一律顯示「轉帳 →」。改成依 `transfer_direction`：轉出列顯示「轉出 → 對方帳戶名」，轉入列顯示「轉入 ← 對方帳戶名」；對方帳戶查不到名稱時顯示既有的後備文字。文字寫法與交易清單（`TransactionList.tsx`）一致；兩處若有重複的組字邏輯，抽成共用函式（→ FE-044）放在 `frontend/src/utils/format.ts` 以外的既有共用位置時需先回報，本 task 不改 `TransactionList.tsx`。

## Acceptance

- [ ] `npm run test -- --run src/app/dashboard/page.test.tsx` 全綠，測試名稱含情境編號 S120-10（轉出列出現「轉出 → 銀行」、轉入列出現「轉入 ← 現金」）
- [ ] `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠

## 必讀檔（Just-in-time）

- rules/10-frontend/05-components.md
- rules/10-frontend/00-overview.md
