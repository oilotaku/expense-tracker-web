---
id: task-005
title: 定期定額 e2e（route mock，不碰 DB）、CHANGELOG 與版號
status: pending
parallel: false
depends_on: [task-004]
affected_files:
  - frontend/e2e/dca-rules.spec.ts
  - CHANGELOG.md
  - frontend/package.json
  - frontend/package-lock.json
  - backend/pyproject.toml
  - backend/uv.lock
estimated_hours: 2
rules: [CORE-079, CORE-080, CORE-144]
---
## 目標

- `frontend/e2e/dca-rules.spec.ts`：全部用 route mock（不碰任何資料庫，寫法比照 `frontend/e2e/date-picker.spec.ts`）。
  S150-01：固定收支頁按「新增定期定額」→ 填 0056、3,000、`5, 15, 25` → 送出後清單出現「定期定額 0056｜每月 5、15、25 日」；
  S150-03：扣款日填 `29` 顯示錯誤且沒有送出請求；S150-26：交易清單中 `is_estimated` 的買入顯示「定期定額（估算）」。
- `CHANGELOG.md`：`[Unreleased]` 下新增 v1.5.0 條目（使用者看得到的行為：固定收支頁可設定定期定額、扣款日自動記一筆估算的買入、
  假日順延、買入標示「定期定額（估算）」、iOS App 這版看不到定期定額規則但看得到產生的買入）。
- 版號：`frontend/package.json`、`frontend/package-lock.json` → 1.5.0；`backend/pyproject.toml`、`backend/uv.lock` → 1.5.0。

## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint）
- `rules/00-core/11-rule-evolution.md`（→ CORE-079 / CORE-080 CHANGELOG 與版號）
- `frontend/e2e/date-picker.spec.ts`、`docs/Tasks/v1.4.0/tasks/task-003-e2e-changelog.md`

## Acceptance

- [ ] `npx playwright test e2e/dca-rules.spec.ts --list` 列出 S150-01、S150-03、S150-26 三個測試
- [ ] `grep -n '"version": "1.5.0"' frontend/package.json && grep -n '^version = "1.5.0"' backend/pyproject.toml`
- [ ] `grep -n "v1.5.0" CHANGELOG.md`
- [ ] 前端 `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠；後端 `uv sync --frozen` 成功；`git diff --exit-code` 無差異（→ CORE-144）
