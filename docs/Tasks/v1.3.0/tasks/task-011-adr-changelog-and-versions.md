---
id: task-011
title: ADR-0009、CHANGELOG 與版號
status: in_progress
parallel: false
depends_on: [task-001, task-002, task-003, task-004, task-005, task-006, task-007, task-008, task-009, task-010, task-012]
affected_files:
  - docs/Arch/adr/0009-asset-trades.md
  - CHANGELOG.md
  - frontend/package.json
  - frontend/package-lock.json
  - backend/pyproject.toml
  - backend/uv.lock
  - ios/project.yml
estimated_hours: 2
rules: [rules/00-core/11-rule-evolution.md, rules/00-core/01-versions.md]
---
## 目標

- `docs/Arch/adr/0009-asset-trades.md`：格式同 ADR-0006～0008。記錄決策（新交易類型 `trade` + 成交紀錄表、平均成本、實付／實收含費用、只能刪最近一筆且成交須照日期順序記錄、買賣與損益不進收支、限 TWD 帳戶）、不採用的方案與原因（只存成交紀錄不進交易清單；借用轉帳類型）、iOS 相容性與上線順序、舊資料轉換方式。
- `CHANGELOG.md`：`Unreleased` 下新增 v1.3.0 條目（新增／變更／相容性注意：舊版 iOS 讀到 `trade` 會讀不出交易清單）。
- 版號：前端 `package.json`／`package-lock.json`、後端 `pyproject.toml`／`uv.lock` 改為 1.3.0；iOS `MARKETING_VERSION` 1.3.0、`CURRENT_PROJECT_VERSION` 8（App 版號獨立一條線，在 CHANGELOG 註明對應）。正式發版的 tag 由使用者決定，本 task 不打 tag。

## Acceptance

- [ ] `[ -f docs/Arch/adr/0009-asset-trades.md ]` 且 `grep -c "trade" docs/Arch/adr/0009-asset-trades.md` ≥ 1
- [ ] `grep -n '"version": "1.3.0"' frontend/package.json` 與 `grep -n '^version = "1.3.0"' backend/pyproject.toml` 皆有結果
- [ ] `grep -n 'MARKETING_VERSION: "1.3.0"' ios/project.yml` 有結果
- [ ] `grep -n "v1.3.0" CHANGELOG.md` 有結果
- [ ] 前端 `npm ci && npm run build`、後端 `uv sync --frozen` 在容器內成功（lockfile 與版號一致）

## 必讀檔（Just-in-time）

- rules/00-core/11-rule-evolution.md
- rules/00-core/01-versions.md
