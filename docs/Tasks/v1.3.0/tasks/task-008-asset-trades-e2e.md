---
id: task-008
title: 買賣流程 e2e（route mock，不碰 DB）
status: done
parallel: false
depends_on: [task-006, task-007]
affected_files:
  - frontend/e2e/asset-trades.spec.ts
estimated_hours: 3
rules: [rules/10-frontend/00-overview.md, rules/50-ci-cd/01-frontend-jobs.md]
---
## 目標

用 Playwright 走過整條買賣流程，API 以 `page.route('**/api/v1/**')` 回應假資料（做法同 `frontend/e2e/dashboard-chart-layout.spec.ts`、`transactions-load-more.spec.ts`），可對任何環境跑、不寫入正式庫。假資料依 task-002／003 的回應契約產生，路由處理器依請求內容更新記憶體中的狀態（買入後持股出現、賣出後損益出現）。手機寬度（390）與桌機寬度（1280）各跑一次。

## Acceptance

- [x] （2026-12-02 部署 sha-fc8398d 後對正式站實跑 10/10，修正 spec 選擇器見 fixed §15；本機已驗 `--list` 列出 10 個測試、結束碼 0）`npx playwright test e2e/asset-trades.spec.ts` 全綠，測試名稱含情境編號：S130-01（資產頁買入 → 持股清單出現 2330 100 股）、S130-05（全部賣出 → 持股消失、已實現損益出現 −4,000）、S130-10（交易清單出現買入與賣出兩列、篩選「買賣」只剩兩列）、S130-13（已實現損益顯示全年 −9,000）、S130-19（刪除持股後損益區仍在）；兩種寬度頁面皆無水平溢出（`document.documentElement.scrollWidth <= innerWidth`）
- [x] spec 內不呼叫任何寫入正式庫的真實 API（`grep -n "E2E_ALLOW_SEED" frontend/e2e/asset-trades.spec.ts` 無結果）
- [x] `npm run lint && npm run typecheck` 全綠（lint=0、tc=0；tsconfig include `**/*.ts` 涵蓋 e2e）

e2e 指令與瀏覽器環境同既有 e2e workflow；本機在容器內執行。

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/50-ci-cd/01-frontend-jobs.md

## 規格補充（2026-12-02，orchestrator）

- 本機沒有在跑的前端服務（`playwright.config.ts` 不含 `webServer`，禁宿主機 `next dev`；起臨時服務需使用者同意），比照 v1.2.0 task-006：本 task 只要求 spec 寫好且能被 Playwright 解析，**實跑移到收口**（部署後以 `E2E_BASE_URL` 指向正式站執行；全部 API 走 route mock，不寫入正式庫）。
- 本機驗收改為：`npx playwright test e2e/asset-trades.spec.ts --list` 列出全部測試名稱（含情境編號）且無錯誤；`npm run lint && npm run typecheck` 全綠。原 Acceptance 第 1 條改標「待部署後實跑」。
