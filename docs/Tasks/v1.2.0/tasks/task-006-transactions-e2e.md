---
id: task-006
title: 交易清單載入更多與篩選、金額格式 e2e
status: in_progress
parallel: false
depends_on: [task-004, task-005]
affected_files:
  - frontend/e2e/transactions-load-more.spec.ts
estimated_hours: 2
rules: [rules/20-backend/07-testing.md, rules/10-frontend/06-rwd.md]
---
## 目標

新增 Playwright spec，沿用 `frontend/e2e/dashboard-chart-layout.spec.ts` 的做法：以 `page.route('**/api/v1/**')` 回假資料，**不**建立帳號、不寫任何資料庫，可對任何環境執行。涵蓋：120 筆時載入更多到全部顯示（S120-07）、切換帳戶篩選後送出的請求帶 `account_uid`（S120-08）、金額顯示千分位（S120-11）、總覽最近交易轉入轉出文字（S120-10）；手機寬度 390 與桌機寬度 1280 各跑一次。

## Acceptance

- [ ] `[ -f frontend/e2e/transactions-load-more.spec.ts ]` 且 `npx playwright test e2e/transactions-load-more.spec.ts --list` 列出的案例名稱含 S120-07、S120-08、S120-10、S120-11
- [ ] `grep -c "auth/register" frontend/e2e/transactions-load-more.spec.ts` 為 0（不建帳號）
- [ ] `npm run lint && npm run typecheck` 全綠
- [ ] 實際執行列為手動步驟：部署後對正式站執行本 spec 全綠（由主代理在部署後執行並回報）

## 必讀檔（Just-in-time）

- rules/20-backend/07-testing.md
- rules/10-frontend/06-rwd.md
