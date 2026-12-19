---
id: task-004
title: 帳戶排序 e2e（route mock，不碰 DB）、CHANGELOG 與版號
status: pending
parallel: false
depends_on: [task-002, task-003]
affected_files:
  - frontend/e2e/account-order.spec.ts
  - CHANGELOG.md
  - frontend/package.json
  - frontend/package-lock.json
  - backend/pyproject.toml
  - backend/uv.lock
estimated_hours: 3
rules: [rules/00-core/11-rule-evolution.md, rules/10-frontend/00-overview.md]
---
## 目標

- `frontend/e2e/account-order.spec.ts`：全程 `page.route('**/api/v1/**')` 回假資料（做法比照 `dashboard-chart-layout.spec.ts`、`dca-rules.spec.ts`），不碰任何 DB。
  涵蓋 S160-10（滑鼠拖移「台新」到最上→儲存→攔到的 PUT body 為新順序、畫面新順序）、S160-11（只用鍵盤 Tab 到「上移 台新」按 Enter→儲存）、
  S160-12（取消不發 PUT）、S160-13（PUT 回 422→順序還原、顯示錯誤）；手機 viewport 一案用觸控拖移。
- `CHANGELOG.md` 加 v1.6.0 段（帳戶自訂順序；migration 注意事項；iOS 需重新安裝才有排序按鈕）。
- 版號：`frontend/package.json`、`backend/pyproject.toml` 升 1.6.0（比照 v1.5.0 task-005 的做法，lock 檔同步）。

## 測試

e2e 本身即測試，名稱含 S160 情境編號。

## 必讀檔（Just-in-time）

- `AGENTS.md`、`rules/00-core/11-rule-evolution.md`
- `docs/Tasks/v1.5.0/tasks/task-005-e2e-changelog.md`（前一版做法）
- `frontend/e2e/dca-rules.spec.ts`、`frontend/playwright.config.ts`

## Acceptance

- [ ] `npx playwright test e2e/account-order.spec.ts --trace off`（對本機 build 起的前端，route mock）全綠
- [ ] `grep -q "1.6.0" CHANGELOG.md && grep -q '"version": "1.6.0"' frontend/package.json && grep -q 'version = "1.6.0"' backend/pyproject.toml`
- [ ] 前端 `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠
