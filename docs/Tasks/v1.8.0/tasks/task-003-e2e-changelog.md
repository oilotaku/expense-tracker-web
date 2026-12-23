---
id: task-003
title: e2e（route mock，不碰 DB）、CHANGELOG
status: pending
parallel: false
depends_on: [task-001, task-002]
affected_files:
  - frontend/e2e/net-worth-stale.spec.ts
  - CHANGELOG.md
estimated_hours: 2
rules: [rules/10-frontend/*.md, rules/00-core/11-rule-evolution.md]
---
## 目標

- `frontend/e2e/net-worth-stale.spec.ts`：比照 `dashboard-chart-layout.spec.ts` 的 `page.route('**/api/v1/**')` 假資料手法（不碰 DB），
  驗 S180-12（第一次回 `prices_stale` true、第二次回 false → 淨資產數字更新、「報價更新中」消失）與
  S180-13（一直回 true → `/net-worth` 總共被打 4 次，最後顯示「報價時間：」）。
- `CHANGELOG.md` 的 `[Unreleased]` 補「變更（Changed）」與「注意（Notes）」：淨資產立刻顯示、可能短暫是舊價、最久 7 天、iOS 不變。
  版本標題與套件版號不動（`tasks-v1.8.0.md § 盲點` 10）。

## 必讀檔（Just-in-time）

- `AGENTS.md`、`rules/10-frontend/*.md`、`rules/00-core/11-rule-evolution.md`（CORE-079 CHANGELOG 格式）
- `docs/Tasks/v1.8.0/propose-v1.8.0.md`、`frontend/e2e/dashboard-chart-layout.spec.ts`

## Acceptance

1. `npx playwright test e2e/net-worth-stale.spec.ts --trace off` 全過（對本機起的前端，API 全部 route mock）
2. `grep -n "Unreleased" -A12 CHANGELOG.md` 看得到本版條目
