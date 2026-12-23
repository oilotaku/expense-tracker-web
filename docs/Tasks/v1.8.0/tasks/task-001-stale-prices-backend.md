---
id: task-001
title: 上次成功報價存資料庫、淨資產先回舊值並背景查價、ADR-0012（後端）
status: done
parallel: true
depends_on: []
affected_files:
  - backend/alembic/versions/2026_12_23_2330-add_price_quotes.py
  - backend/app/models/price_quote.py
  - backend/app/models/__init__.py
  - backend/app/repositories/price_quote_repository.py
  - backend/app/services/pricing_service.py
  - backend/app/services/net_worth_service.py
  - backend/app/schemas/net_worth.py
  - backend/app/api/v1/net_worth.py
  - backend/app/api/deps.py
  - backend/app/main.py
  - backend/tests/api/test_net_worth.py
  - backend/tests/api/test_net_worth_stale_prices.py
  - backend/tests/services/test_pricing_service.py
  - backend/tests/services/test_pricing_service_stale.py
  - backend/tests/api/test_pricing_service_lifecycle.py
  - docs/Arch/adr/0012-stale-while-revalidate-prices.md
estimated_hours: 8
rules: [rules/20-backend/07-testing.md, rules/30-database/02-soft-delete.md, rules/40-cache/01-keys-and-ttl.md, rules/40-cache/02-patterns.md, rules/00-core/03-timezone.md, rules/00-core/04-api-docs.md]
---
## 目標

`GET /api/v1/net-worth` 在報價快取過期時，用資料庫裡 7 天內「上一次成功查到的價格」立刻回應並在背景查新價
（規格 `propose-v1.8.0.md`；實作邊界見 `tasks-v1.8.0.md § 盲點` 1～8、11）。

- **資料表**：`price_quotes`（盲點 1）。model 比照 `app/models/stock_close_price.py`（`BaseModel`、`public_uid()`、部分唯一索引
  `postgresql_where=text("is_deleted = false")`）；`price` 用 `Numeric`，精度要放得下匯率與貴金屬現貨價（比照既有欄位或更寬）。
  migration 只 `create_table` 與索引，`downgrade` 刪表—（已改為只移除索引、表留著：DB-033／DB-036 禁止 migration 內 `DROP TABLE`，比照 `add_stock_close_prices`）；檔名 `2026_12_23_2330-add_price_quotes.py`，`down_revision` 接目前的 head。
- **寫入**：每次成功向外部來源查到價格（既有 `get_*` 方法、批次台股、背景查價）都 upsert 該標的那一列（`price`、`fetched_at=現在 UTC`）。
  寫入失敗不可讓查價失敗（記 log 後照樣回傳價格）。
- **讀取順序**（淨資產用的入口，盲點 2～4）：Redis 命中 → 新鮮；否則讀 `price_quotes`：`fetched_at` 在該類 TTL 內 → 新鮮；
  在 7 天內 → 回舊價、標記為舊並啟動背景查價；沒有或超過 7 天 → 照現狀等外部來源。
- **背景查價**（盲點 5、6）：同一標的同時只跑一個；成功後寫回 Redis 與 `price_quotes`；失敗只記 log；`aclose()` 取消並等待。
  要有讓測試等待背景工作結束的方法。
- **回應欄位**：`NetWorthResponse` 加 `prices_stale: bool`、`prices_as_of: datetime | None`（盲點 8）；既有欄位名稱、型別不得改。
  OpenAPI 說明照 `rules/00-core/04-api-docs.md`。
- **不變的行為**：`/dashboard/*` 與其他呼叫 `PricingService` 既有方法的地方回應內容不變；台股非盤中用收盤價快照；
  沒有可用舊價且外部來源失敗時照舊 424（台股另有退回最近收盤價快照）。
- **ADR-0012**：`docs/Arch/adr/0012-stale-while-revalidate-prices.md`，記錄「先回舊值、背景更新」、舊值存 PostgreSQL 的理由（CACHE-013）、
  7 天上限、新鮮判定、行程內背景工作與 single-flight；不採用：定時預熱（沒人用時也持續打外部來源）、把 Redis TTL 拉長到 7 天（違反 CACHE-013）、
  獨立的背景工作行程或佇列（單一使用者規模不需要）。格式比照 `0011-account-sort-order.md`。

## 測試（先寫、先看它失敗；名稱含情境編號）

外部來源一律用假 client（比照 `tests/api/test_net_worth.py`、`tests/services/test_pricing_service.py` 既有手法），不打真實網路；
Redis 用測試環境的真實 Redis（CACHE-026）或 `None`，照既有測試慣例。時間用可注入的 now，不 sleep。

- S180-01 快取新鮮：不打外部來源，`prices_stale` false、`prices_as_of` null
- S180-02 美股 Redis 過期、資料庫有 3 天前價格：回應用舊價、`prices_stale` true、`prices_as_of` 等於該筆 `fetched_at`，
  且回應產生時假 client 尚未被呼叫完成（用一個測試可控制放行的假 client 證明沒有等它）
- S180-03 放行背景查價並等待結束後再查：新價、`prices_stale` false，`price_quotes` 與 Redis 都是新價
- S180-04 基金只有 8 天前價格：等外部來源、用新價、`prices_stale` false
- S180-05 沒有任何紀錄的美股：等外部來源，查完 `price_quotes` 有該標的一列
- S180-06 有 3 天前舊價、外部來源回錯誤：200 且用舊價；等背景工作結束後再查一次仍 200、仍用舊價
- S180-07 沒有 7 天內價格、外部來源回錯誤：424
- S180-08 美股 1 天前、黃金 3 天前：`prices_as_of` 是 3 天前那筆
- S180-09 美元帳戶、USD/TWD 匯率 Redis 過期、資料庫有昨天的匯率：用昨天匯率換算、`prices_stale` true
- S180-10 同一檔美股舊價過期時並行兩個查詢：假 client 只被呼叫一次
- S180-11 台股非盤中有最近收盤後的快照：用快照、不呼叫假 client、`prices_stale` false
- 邊界：剛好 7 天整可用、7 天又 1 秒不可用；`aclose()` 後沒有殘留未完成的背景 task
- 既有 `tests/api/test_net_worth.py`、`test_dashboard.py`、`tests/services/test_pricing_service.py` 全數維持通過（需要時只補新欄位的斷言）

## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style、Testing、毀滅性操作禁止）
- `rules/00-core/00-overview.md`、`rules/00-core/03-timezone.md`、`rules/00-core/04-api-docs.md`
- `rules/20-backend/*.md`、`rules/30-database/*.md`、`rules/40-cache/*.md`
- `docs/Tasks/v1.8.0/propose-v1.8.0.md`、`docs/Tasks/v1.8.0/tasks-v1.8.0.md § 盲點`
- `docs/Tasks/v1.6.0/fixed.md` §1（`PricingService` 為 app 共用實例）、`docs/Arch/adr/0007-*.md`（收盤價快照）

## Acceptance

在 worktree 的 `backend/` 執行（`/tmp/etw-test/bt.sh <backend 絕對路徑> "<指令>"`，共用 venv 與測試庫；先 `uv run alembic upgrade head`）：

1. `uv run ruff check . && uv run ruff format --check . && uv run mypy app` 全過
2. `uv run pytest tests/api/test_net_worth_stale_prices.py tests/services/test_pricing_service_stale.py -q` 全過，測試名稱涵蓋 S180-01～11
3. `uv run pytest -q` 全過（已知例外：限流測試一小時內重跑會失敗一個，需註明）
4. `uv run alembic downgrade -1 && uv run alembic upgrade head` 成功（round-trip）
5. `[ -f docs/Arch/adr/0012-stale-while-revalidate-prices.md ]`
