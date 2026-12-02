---
id: task-003
title: 統計排除買賣、交易 API 回傳買賣摘要並擋下對買賣列的修改（後端）
status: in_progress
parallel: true
depends_on: [task-001]
affected_files:
  - backend/app/services/dashboard_service.py
  - backend/app/repositories/transaction_repository.py
  - backend/app/schemas/transaction.py
  - backend/app/api/v1/transactions.py
  - backend/app/schemas/recurring_rule.py
  - backend/app/api/v1/recurring_rules.py
  - backend/tests/api/test_dashboard.py
  - backend/tests/api/test_budgets.py
  - backend/tests/api/test_transactions.py
  - backend/tests/api/test_recurring_rules.py
estimated_hours: 4
rules: [rules/20-backend/01-routing.md, rules/20-backend/03-async-and-tx.md, rules/20-backend/07-testing.md, rules/20-backend/08-performance.md, rules/00-core/04-api-docs.md]
---
## 目標

讓 `trade` 列不進任何收支統計，並且只能經 `/asset-trades` 異動。測試資料一律用 task-001 的 `AssetTradeService` 建立。

- **統計**：逐一檢查 `dashboard_service.py`、`budget_repository.py` 與所有以 `transaction_type` 判斷的查詢；凡是「不等於轉帳」的條件改為明確「收入或支出」（例：收支趨勢）。`budget_repository.py` 目前只計 `EXPENSE`，不改程式，只補測試鎖住行為。
- **交易清單與單筆回應**：`trade` 列回傳 `transaction_type: "trade"`，並附 `trade` 摘要（成交 uid、方向、持股名稱、資產類型、數量、單位）；非 `trade` 列該欄為 null。清單批次查詢，不得逐筆 N+1（→ 既有對方帳戶的批次寫法）。`GET /transactions?transaction_type=trade` 可篩選。
- **保護**：`POST /transactions` 不接受 `trade`（422）；`PATCH`、`DELETE /transactions/{uid}` 對 `trade` 列回 409（錯誤訊息指向資產頁）；`PATCH` 不能把類型改成 `trade`（422）。`transaction_repository._signed_delta` 遇到 `trade` 直接丟錯，避免被誤用。
- **週期規則**：建立或修改規則時 `transaction_type=trade` → 422。

## Acceptance

- [ ] `uv run pytest tests/api/test_dashboard.py tests/api/test_budgets.py tests/api/test_transactions.py tests/api/test_recurring_rules.py` 全綠，測試名稱含情境編號：S130-09（本月生活支出 3,000、「股票」分類有預算，再買入 10,000、賣出 8,000 → 總覽收入、支出、結餘、收支趨勢、支出分類、預算已用金額都與沒有買賣時相同）、S130-10（一買一賣 → 清單兩列帶 `trade` 摘要；`transaction_type=trade` 只回這兩列）、S130-11（PATCH 與 DELETE `trade` 列 → 409，資料不變）、S130-12（建立 `trade` 類型週期規則 → 422）
- [ ] `grep -n "!= TransactionType.TRANSFER" backend/app/services/dashboard_service.py` 無結果
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/20-backend/01-routing.md
- rules/20-backend/03-async-and-tx.md
- rules/20-backend/07-testing.md
- rules/20-backend/08-performance.md
- rules/00-core/04-api-docs.md
