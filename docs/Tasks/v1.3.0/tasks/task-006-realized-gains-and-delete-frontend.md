---
id: task-006
title: 已實現損益區、成交紀錄刪除與刪除持股（前端）
status: in_progress
parallel: false
depends_on: [task-005]
affected_files:
  - frontend/src/components/assets/RealizedGainsSection.tsx
  - frontend/src/components/assets/RealizedGainsSection.test.tsx
  - frontend/src/components/assets/TradeHistoryList.tsx
  - frontend/src/components/assets/TradeHistoryList.test.tsx
  - frontend/src/lib/api/assetTradesApi.ts
  - frontend/src/lib/api/assetsApi.ts
  - frontend/src/app/assets/page.tsx
  - frontend/src/app/assets/page.test.tsx
estimated_hours: 5
rules: [rules/10-frontend/00-overview.md, rules/10-frontend/02-api-and-state.md, rules/10-frontend/04-datetime.md, rules/10-frontend/05-components.md, rules/10-frontend/06-rwd.md]
---
## 目標

- **`RealizedGainsSection`**（資產頁新區塊「已實現損益」）：年度選單（有賣出紀錄的年度 + 今年，預設今年）、全年合計、每月合計（只列有賣出的月份）、每次賣出明細（日期、名稱、數量、實收、成本、損益）。損益正負用既有收支語意色並帶 +／− 號；成本為 NULL 的列顯示「—」。沒有紀錄時顯示「這一年沒有賣出紀錄」，合計 0。
- **`TradeHistoryList`**（「成交紀錄」，含買入與賣出，新到舊）：只有 `deletable` 的列顯示「刪除」按鈕（`aria-label` 含日期與名稱），按下走既有 `<ConfirmDialog>`；後端回 409 時顯示訊息「請先刪除這檔較新的成交」。刪除成功後持股、帳戶、損益區重新取得。
- **刪除持股**：`assetsApi.ts` 新增刪除金融資產的 mutation（`DELETE /financial-assets/{uid}`，後端已存在）；持股列加「刪除 {名稱}」按鈕 + `<ConfirmDialog>`，說明「成交紀錄與已實現損益會保留」。
- 版面：損益區在手機上明細改卡片、不得水平溢出（→ 既有 RWD 稽核慣例）。

## Acceptance

- [ ] `npm run test -- --run src/components/assets/RealizedGainsSection.test.tsx src/components/assets/TradeHistoryList.test.tsx src/app/assets/page.test.tsx` 全綠（msw），測試名稱含情境編號：S130-13（summary 11 月 1,000、12 月 −10,000 → 畫面顯示全年 −9,000、兩個月份合計與三筆明細）、S130-14（切到 2025 → 顯示「這一年沒有賣出紀錄」、合計 0）、S130-15（刪最近一筆 → 送出 DELETE 並重新取得持股與損益）、S130-16（非最近一筆沒有刪除按鈕；後端回 409 時顯示「請先刪除這檔較新的成交」）、S130-17（刪除全部賣出那筆後持股清單重新出現該持股）、S130-19（刪除持股 → 確認對話框 → 送出 `DELETE /financial-assets/{uid}`，損益區資料不變）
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
