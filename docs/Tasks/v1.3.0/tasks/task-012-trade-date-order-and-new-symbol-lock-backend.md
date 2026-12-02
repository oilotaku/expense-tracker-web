---
id: task-012
title: 成交日期不得早於該持股最近一筆、新代號買入加鎖（後端）
status: in_progress
parallel: false
depends_on: [task-002]
affected_files:
  - backend/app/services/asset_trade_service.py
  - backend/app/repositories/asset_trade_repository.py
  - backend/tests/services/test_asset_trade_service.py
estimated_hours: 2
rules: [rules/20-backend/03-async-and-tx.md, rules/20-backend/05-exceptions-and-logging.md, rules/20-backend/07-testing.md]
---
## 目標

依 propose 變更紀錄（2026-12-02）與 fixed.md §5、§6 修正 `AssetTradeService`：

- **成交順序**：`buy`（合併進既有持股時）與 `sell` 的成交日期不得早於該持股最近一筆未刪除成交的成交日期（同一天可以）；違反 → 422，錯誤訊息含該最近成交的日期（例：「這檔最近一筆成交是 2026-12-02，請先刪除較新的成交再依序補記」）。「最近一筆」沿用 repository 既有的單一排序定義，不另寫排序。新建持股的買入不受限。
- **新代號併發**：`buy` 在查找／建立持股前，先以（使用者 uid、資產類型、正規化名稱：去前後空白並轉小寫）取 PostgreSQL 交易層級 advisory lock（`pg_advisory_xact_lock`），兩個同時的買入只會建一筆持股、第二筆合併進去。
- 既有 buy／sell／delete 其餘行為不變。

## Acceptance

- [ ] `uv run pytest tests/services/test_asset_trade_service.py` 全綠，新增測試名稱含情境編號：S130-26（最近成交 12/02，記 12/01 賣出 → 422、帳戶與持股不變；記 12/02 同日賣出 → 成功）；另含：合併進既有持股的買入日期早於最近成交 → 422；兩個獨立 session 同時買入同一個新代號 → 只有一筆持股、數量與本金為兩筆合計
- [ ] 暫時拿掉 advisory lock 時併發買入測試會失敗（回報附輸出），確認測試真的測到鎖；還原後全綠
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/20-backend/03-async-and-tx.md
- rules/20-backend/05-exceptions-and-logging.md
- rules/20-backend/07-testing.md
