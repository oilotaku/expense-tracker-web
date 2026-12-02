---
id: task-001
title: 成交紀錄資料模型、migration 與買入／賣出／刪除規則（後端核心）
status: pending
parallel: false
depends_on: []
affected_files:
  - backend/app/models/asset_trade.py
  - backend/app/models/transaction.py
  - backend/app/models/__init__.py
  - backend/alembic/versions/{rev}_add_asset_trades.py
  - backend/app/repositories/asset_trade_repository.py
  - backend/app/repositories/financial_asset_repository.py
  - backend/app/repositories/account_repository.py
  - backend/app/services/asset_quantity.py
  - backend/app/services/asset_trade_service.py
  - backend/app/api/v1/financial_assets.py
  - backend/tests/services/test_asset_trade_service.py
estimated_hours: 8
rules: [rules/20-backend/03-async-and-tx.md, rules/20-backend/05-exceptions-and-logging.md, rules/20-backend/07-testing.md, rules/30-database/00-overview.md, rules/30-database/01-identifiers.md, rules/30-database/02-soft-delete.md, rules/30-database/05-precision.md, rules/30-database/07-alembic.md, rules/30-database/08-indexes-and-perf.md, rules/00-core/03-timezone.md]
---
## 目標

建立買賣的資料層與業務規則，供 task-002（API）、task-003（統計排除）、task-004（舊資料轉換）使用。本 task 不新增路由。

**資料模型**
- 新表 `asset_trades`（命名、稽核欄位、軟刪除比照既有表 → DB 規則）：所屬使用者、持股 uid、帳戶 uid、對應交易 uid（唯一）、方向 `buy`／`sell`、成交日期（`date`，API_TZ 的日曆日）、輸入數量與單位、基本單位數量、金額（實付或實收，> 0）、成本（只有賣出有值，持股無本金時為 NULL）、已實現損益（= 金額 − 成本，同上）、`removed_holding`（這筆賣出是否把持股全部賣光而移除）。索引至少涵蓋（使用者, 成交日期）與（持股 uid）。
- `TransactionType` 新增 `TRADE = "trade"`；migration 放寬 `ck_transactions_transaction_type` 加入 `trade`，並改寫 `ck_transactions_transfer_shape`：`trade` 列的分類、`transfer_group_uid`、`transfer_direction` 皆為 NULL。只改約束與加表，**禁** `DROP TABLE/COLUMN`；downgrade 還原約束並移除新表（有 `trade` 列時 downgrade 失敗屬預期，不刪資料）。

**抽出數量／本金合併邏輯**
- 把 `api/v1/financial_assets.py` 的 `_to_base_quantity`、`_merged_quantity`、`_merged_principal` 搬到 `services/asset_quantity.py`（公開函式），`financial_assets.py` 改為匯入；既有 `tests/api/test_financial_assets_merge.py`、`tests/utils/test_unit_conversion.py` 不改仍全綠（行為不變）。

**`AssetTradeService`**（同一個 DB transaction 內完成所有寫入 → BE-038）
- `buy(user, account_uid, asset_type, name, quantity, unit, amount, trade_date)`：帳戶須屬於使用者、未刪除、幣別 TWD（否則丟對應的 AppError，422）；數量、金額 > 0；成交日期不得晚於 API_TZ 今天（422）。以同類型、同名稱（忽略大小寫與前後空白，沿用 `find_active_by_name`）找使用中持股並 `SELECT … FOR UPDATE`；有 → 用 `asset_quantity` 合併數量與本金（本金 += 實付）；沒有 → 新建持股，本金 = 實付。建立 `trade` 交易（金額正數、分類 NULL、描述「買入 {名稱} {數量}{單位}」、付款方式空字串、交易時間 = 成交日期 00:00 API_TZ 轉 UTC），帳戶餘額原子扣減（在 `account_repository.py` 新增公開的原子加減方法，寫法同 `TransactionRepository._adjust_account_balance`），寫入成交紀錄。
- `sell(user, account_uid, financial_asset_uid, quantity, unit, amount, trade_date)`：帳戶規則同上；持股須屬於使用者且未刪除（否則 404），`FOR UPDATE` 鎖住；賣出基本數量 > 持有 → 422。成本 = 本金 × 賣出基本數量 ÷ 持有基本數量，四捨五入到 0.01（ROUND_HALF_UP）；賣出數量等於持有時成本 = 全部本金、持股軟刪、`removed_holding=True`；否則持股本金 −= 成本、基本數量 −= 賣出量，輸入數量與單位依剩餘量重算（原單位為「張」且剩餘不足整張倍數時改以「股」表示）。持股本金為 NULL → 成本、損益 NULL。建立 `trade` 交易（描述「賣出 …」），帳戶餘額原子增加，寫入成交紀錄。
- `delete(user, asset_trade_uid)`：只允許刪該持股「最近一筆」未刪除成交（依成交日期、再依建立時間排序），否則 409；帳戶已刪除 → 409。還原：帳戶餘額反向；買入 → 持股基本數量 −= 該筆、本金 −= 實付，結果為 0 時持股軟刪，結果會小於 0（持股曾被手動編輯）→ 409 不動任何資料；賣出且 `removed_holding` → 持股恢復（取消軟刪，基本數量 = 該筆數量、本金 = 成本）；賣出但未移除 → 基本數量 += 該筆、本金 += 成本；持股被手動刪除（非賣出移除）→ 409。成交紀錄與對應交易一併軟刪。
- 併發：同一持股的兩筆操作互斥（列鎖），結果等同依序執行。

## Acceptance

- [ ] `uv run pytest tests/services/test_asset_trade_service.py` 全綠，測試名稱含情境編號：S130-01（餘額 200,000 買 2330 100 股實付 102,145 → 餘額 97,855、新持股本金 102,145）、S130-02（0050 495 股本金 52,381 加買 5 股 1,000 → 仍一筆、500 股、53,381）、S130-03（日幣帳戶買入 → 錯誤、餘額與持股不變）、S130-04（14 股本金 36,000 賣 7 股實收 15,000 → 成本 18,000、損益 −3,000、剩 7 股本金 18,000、帳戶 +15,000）、S130-05（100 股本金 21,000 全賣實收 17,000 → 損益 −4,000、持股軟刪）、S130-06（3 股本金 1,000 分三次各賣 1 股 → 成本 333.33／333.33／333.34）、S130-07（7 股賣 8 股 → 錯誤、不變）、S130-08（2 張本金 200,000 賣 500 股 → 成本 50,000、剩 1,500 股）、S130-15（刪最近一筆賣出 → 帳戶、持股、成交紀錄還原）、S130-16（先買後賣，刪買入 → 409）、S130-17（全賣移除後刪該筆賣出 → 持股 100 股本金 21,000 恢復）、S130-20（兩個獨立 session 同時各賣 6 股、持有 10 股 → 一筆成功一筆錯誤、剩 4 股）
- [ ] 另含邊界測試：成交日期為明天 → 422；持股本金 NULL 時賣出 → 成本與損益為 NULL；手動把數量改小後刪除先前的買入 → 409 且資料不變
- [ ] `uv run pytest tests/api/test_financial_assets_merge.py tests/utils/test_unit_conversion.py` 全綠（抽出合併邏輯後行為不變）
- [ ] `uv run alembic upgrade head && uv run alembic downgrade -1 && uv run alembic upgrade head` round-trip 成功
- [ ] `grep -rn "def _merged_quantity\|def _to_base_quantity" backend/app/api/v1/financial_assets.py` 無結果
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/20-backend/03-async-and-tx.md
- rules/20-backend/05-exceptions-and-logging.md
- rules/20-backend/07-testing.md
- rules/30-database/00-overview.md
- rules/30-database/01-identifiers.md
- rules/30-database/02-soft-delete.md
- rules/30-database/05-precision.md
- rules/30-database/07-alembic.md
- rules/30-database/08-indexes-and-perf.md
- rules/00-core/03-timezone.md
