---
id: task-005
title: 資產頁買入與賣出表單（前端）
status: in_progress
parallel: true
depends_on: [task-002]
affected_files:
  - frontend/src/lib/api/assetTradesApi.ts
  - frontend/src/lib/api/assetTradesApi.test.ts
  - frontend/src/components/assets/TradeFormDialog.tsx
  - frontend/src/components/assets/TradeFormDialog.test.tsx
  - frontend/src/app/assets/page.tsx
  - frontend/src/app/assets/page.test.tsx
estimated_hours: 5
rules: [rules/10-frontend/00-overview.md, rules/10-frontend/02-api-and-state.md, rules/10-frontend/04-datetime.md, rules/10-frontend/05-components.md, rules/10-frontend/06-rwd.md]
---
## 目標

在網頁資產頁加入「買入」與「賣出」，串 task-002 的 API。

- 新 RTK Query slice `assetTradesApi.ts`：`buy`、`sell`、`list`、`realizedSummary`、`delete` 五個 endpoint 與型別（型別依 task-002 的回應契約撰寫）。買賣與刪除成功後讓持股、淨資產、帳戶、交易清單、總覽的快取失效（沿用各 slice 既有 tag 名稱）。
- `TradeFormDialog`：一個對話框兩種模式。
  - 買入：帳戶（**只列 TWD 帳戶**）、資產類型、代號／名稱、數量、單位（依類型限制，同現行新增持股）、實付金額、成交日期（預設今天）。
  - 賣出：從持股列的「賣出」按鈕開啟，持股已帶入（顯示目前持有數量與本金）；帳戶、賣出數量、單位、實收金額、成交日期。送出前可在畫面上看到預估成本與損益（平均成本，與後端同算法），送出後以後端回傳值為準顯示結果訊息（例：「已賣出鴻海 7 股，損益 −3,000」）；全部賣出時提示持股已移除。
  - 後端 422／409 的訊息顯示在表單內，不關閉對話框。
- 資產頁：金融資產區加「買入」按鈕、每筆持股加「賣出 {名稱}」按鈕（`aria-label` 含名稱）；原「新增持股」改名為「登錄已持有的部位」並附一行說明「不會動到帳戶餘額」。
- 金額顯示一律用既有 `formatMoney`（→ PROJ-001）；按鈕觸控目標 ≥ 44px、hover 才顯示的元素用 `can-hover:`（→ 既有慣例）。

## Acceptance

- [ ] `npm run test -- --run src/lib/api/assetTradesApi.test.ts src/components/assets/TradeFormDialog.test.tsx src/app/assets/page.test.tsx` 全綠（msw 模擬 API），測試名稱含情境編號：S130-01（買入送出的 body 正確、成功後關閉並觸發持股與帳戶重新取得）、S130-03（帳戶下拉沒有日幣帳戶）、S130-04（賣 7 股時畫面預估成本 18,000、損益 −3,000；送出後顯示後端回傳的損益）、S130-05（全部賣出後顯示「已移除」提示）、S130-07（後端回 422 → 錯誤訊息出現在表單內、對話框不關閉）、S130-18（「登錄已持有的部位」按鈕存在且說明文字含「不會動到帳戶餘額」）
- [ ] `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠
- [ ] `git diff --exit-code` 在 build 後無差異（→ CORE-144）

前端指令在 `node:<NODE_VERSION>-alpine` 容器內執行，同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/10-frontend/02-api-and-state.md
- rules/10-frontend/04-datetime.md
- rules/10-frontend/05-components.md
- rules/10-frontend/06-rwd.md
- docs/Rules/01-money-format.md
