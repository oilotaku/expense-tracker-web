---
id: task-009
title: CHANGELOG 與版號對齊
status: done
parallel: false
depends_on: [task-001, task-002, task-003, task-004, task-005, task-006, task-007, task-008]
affected_files:
  - CHANGELOG.md
  - frontend/package.json
  - frontend/package-lock.json
  - backend/pyproject.toml
  - backend/uv.lock
estimated_hours: 2
rules: [rules/00-core/11-rule-evolution.md, rules/00-core/01-versions.md]
---
## 目標

新增根目錄 `CHANGELOG.md`（格式 → CORE-079：Keep a Changelog 簡化版，段落順序 Added → Changed → Fixed → Deprecated → Removed → Security，日期 `YYYY-MM-DD`；一條一個使用者看得到的行為，**禁**寫 commit hash、內部變數名、主機或網址 → CORE-080）。從 v1.0.0 補起：v1.0.0、v1.1.0（含 `propose-v1.1.0.md` 變更紀錄追認的項目與 2026-12-01 的三個金額修正）、v1.2.0（本版；日期留「未發版」）。文末加一段「iOS App 版號」：App 版號跟建置走、與網站版號獨立，列出 App 1.0～1.2.4 各自對應的網站版本。`frontend/package.json`、`backend/pyproject.toml` 的 `version` 改 `1.2.0`，lock 檔只同步專案自身那一筆版本，不升任何相依套件。

> 2026-12-01 註記：CHANGELOG 的版本標題依 CORE-079 寫成 `## [v1.1.0]`、`## [v1.0.0]`；v1.2.0 尚未發版，依 CORE-080 列在 `## [Unreleased]`，發版時再搬成 `## [v1.2.0] — 日期`。下方第 1 條的 grep 樣式以此為準。

## Acceptance

- [x] `[ -f CHANGELOG.md ] && grep -q "## \[1.2.0\]" CHANGELOG.md && grep -q "## \[1.1.0\]" CHANGELOG.md && grep -q "## \[1.0.0\]" CHANGELOG.md`
- [x] `grep -n '"version": "1.2.0"' frontend/package.json && grep -n '^version = "1.2.0"' backend/pyproject.toml`
- [x] `git diff main --stat -- frontend/package-lock.json backend/uv.lock` 各只有專案自身版本那幾行變動
- [x] `uv sync --frozen` 與 `npm ci` 成功；前後端全套檢查（`AGENTS.md § Build / Test / Lint`）全綠
- [x] `grep -nE "[0-9a-f]{7,40}|tplinkdns|ts\.net" CHANGELOG.md` 無結果

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/00-core/11-rule-evolution.md
- rules/00-core/01-versions.md
