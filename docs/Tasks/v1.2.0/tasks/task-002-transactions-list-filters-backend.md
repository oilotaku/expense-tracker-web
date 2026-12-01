---
id: task-002
title: 交易清單帳戶與類型篩選（後端）
status: in_progress
parallel: true
depends_on: []
affected_files:
  - backend/app/schemas/transaction.py
  - backend/app/repositories/transaction_repository.py
  - backend/app/api/v1/transactions.py
  - backend/tests/api/test_transactions.py
estimated_hours: 2
rules: [rules/20-backend/01-routing.md, rules/20-backend/08-performance.md, rules/30-database/08-indexes-and-perf.md, rules/00-core/04-api-docs.md]
---
## 目標

`GET /api/v1/transactions` 的查詢參數（`TransactionListFilter`）新增選填 `account_uid`、`transaction_type`。兩者都在資料庫查詢裡過濾，`total` 是過濾後的總筆數。帶 `account_uid` 時只回傳記在該帳戶的列（轉帳只回該帳戶那一側）。不帶新參數時行為與現在完全相同（非 breaking → CORE-076）。`account_uid` 不屬於本人時回空清單，不洩漏存在與否。排序、`limit`（上限 100）、`offset` 不變。

## Acceptance

- [ ] `uv run pytest tests/api/test_transactions.py` 全綠，測試名稱含情境編號：S120-08（120 筆中某帳戶最舊的 3 筆，帶 `account_uid` + `limit=50` → `items` 3 筆、`total` 3）、S120-09（帶 `transaction_type=income` → 全是收入、`total` 等於收入總筆數）
- [ ] 另含：兩個參數同時帶；帶別人的 `account_uid` → `items` 空、`total` 0；不帶新參數時既有測試全部不改且通過
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠
- [ ] OpenAPI：`uv run python -c "from app.main import app; import json; p=app.openapi()['paths']['/api/v1/transactions']['get']['parameters']; assert {'account_uid','transaction_type'} <= {x['name'] for x in p}"` 成功

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/20-backend/01-routing.md
- rules/20-backend/08-performance.md
- rules/30-database/08-indexes-and-perf.md
- rules/00-core/04-api-docs.md
