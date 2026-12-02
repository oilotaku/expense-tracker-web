---
id: task-004
title: 舊股票收支轉成買賣的轉換工具（後端）
status: in_progress
parallel: true
depends_on: [task-001]
affected_files:
  - backend/app/scripts/__init__.py
  - backend/app/scripts/convert_legacy_trades.py
  - backend/tests/scripts/__init__.py
  - backend/tests/scripts/test_convert_legacy_trades.py
estimated_hours: 3
rules: [rules/20-backend/03-async-and-tx.md, rules/20-backend/05-exceptions-and-logging.md, rules/20-backend/07-testing.md, rules/30-database/04-sql-safety.md]
---
## 目標

提供一次性的轉換工具，把「已經用收入／支出記下的股票買賣」改成 `trade`，**不改帳戶餘額、不改持股**，只補成交紀錄與損益。正式庫要轉哪幾筆由使用者在收口時提供對照檔，對照檔不進 repo。

- 執行方式：`uv run python -m app.scripts.convert_legacy_trades <對照檔.json> [--apply]`；不加 `--apply` 只印出預計變更（dry-run），加了才寫入，全部在同一個 DB transaction，任一筆不合規就整批不寫。
- 對照檔每筆：交易 uid、持股 uid、方向、數量、單位。
- 檢查：交易與持股屬於同一使用者；買入對應 `expense`、賣出對應 `income`；帳戶為 TWD。已是 `trade` 或已有對應成交紀錄的交易 → 略過並在輸出標「已轉換」。
- 轉換：交易類型改 `trade`、分類改 NULL、描述改成與新買賣相同格式；建立成交紀錄（成交日期 = 原交易日期的 API_TZ 日曆日）。賣出成本 = 持股目前本金 × 賣出數量 ÷ 持股數量（持股即使已軟刪也用其本金與數量），`has_removed_holding` = 持股已軟刪且賣出數量等於持股數量；損益 = 金額 − 成本。持股與帳戶不動。
- 輸出摘要：每筆的結果與損益、轉換前後帳戶餘額（應相同）。

## Acceptance

- [ ] `uv run pytest tests/scripts/test_convert_legacy_trades.py` 全綠，測試名稱含情境編號：S130-24（建立 9/9 中鋼支出 21,000、12/02 鴻海收入 30,000 與中鋼收入 17,000，持股皆已軟刪且本金 36,000／21,000 → `--apply` 後三筆都是 `trade`、帳戶餘額不變、12 月收入少 47,000、損益 −6,000 與 −4,000）、S130-25（再跑一次 → 全部標「已轉換」、筆數與數字不變）
- [ ] 另含：dry-run 不寫入任何資料；對照檔有一筆類型不符 → 整批不寫並回非 0 結束碼
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/20-backend/03-async-and-tx.md
- rules/20-backend/05-exceptions-and-logging.md
- rules/20-backend/07-testing.md
- rules/30-database/04-sql-safety.md
