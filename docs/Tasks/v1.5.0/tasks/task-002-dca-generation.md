---
id: task-002
title: 定期定額產生服務、收盤價清單、兩個觸發點（後端）
status: pending
parallel: false
depends_on: [task-001]
affected_files:
  - backend/app/services/dca_service.py
  - backend/tests/services/test_dca_service.py
  - backend/app/repositories/recurring_rule_repository.py
  - backend/app/repositories/stock_close_price_repository.py
  - backend/app/repositories/asset_trade_repository.py
  - backend/app/services/asset_trade_service.py
  - backend/app/services/stock_close_service.py
  - backend/tests/services/test_stock_close_service.py
  - backend/app/api/v1/internal.py
  - backend/tests/api/test_internal.py
estimated_hours: 8
rules: [DB-038, BE-080, BE-081, CORE-041, CORE-043, CORE-044]
---
## 目標

到了扣款日自動產生一筆估算的買入。新增 `DcaService.generate_due_buys(*, as_of: date | None = None) -> list[AssetTrade]`。

- **挑規則**：啟用中（`is_active`、未刪除）、`transaction_type = trade`、扣款帳戶未刪除的規則；一條規則出錯（記 warning）不影響其他規則。
- **起算與補記範圍**：與 `RecurringService` 相同——起算日 = `last_generated_date` 隔天與 `anchor_date` 取較晚者（從未產生過時用建立日隔天）；
  只處理最近 31 天內的扣款日，更早的視為已處理並推進 `last_generated_date`（沿用 `BACKFILL_WINDOW_DAYS`，不另定義）。
- **逐期處理**（依扣款日先後；每一期在自己的 savepoint／transaction 內，先以 `SELECT … FOR UPDATE` 鎖住規則並重讀 `last_generated_date`，已處理過就略過）：
  1. 成交日 T = 該代號 `stock_close_prices` 中 `trade_date >= 扣款日` 的最早一筆。找不到 → **停止這條規則之後的所有期**（等收盤價），不推進進度。
  2. 參考價 = 該代號 `trade_date < T` 的最近一筆收盤價；沒有就用 T 的收盤價。
  3. 股數 = `estimate_shares(規則預算, 參考價)`；金額 = `estimate_amount(股數, T 的收盤價, 規則手續費)`（都用 `app/utils/dca.py`，不得另寫公式）。
  4. 以下情況這一期**不產生、記 warning、推進 `last_generated_date`**（視為已處理）：股數為 0；帳戶不是新台幣帳戶；
     該使用者在 T 已有同代號、`recurring_rule_uid IS NULL` 的買入（手動記的）；該持股最近一筆成交日期晚於 T。
  5. 其餘 → 呼叫 `AssetTradeService.buy(...)`（`asset_type = stock`、單位「股」、`trade_date = T`），並把規則 uid 寫進成交的 `recurring_rule_uid`；
     對應交易列的 `description` 為既有格式後面加上「 定期定額（估算）」（例：`買入 0056 79股 定期定額（估算）`）。成功後推進 `last_generated_date = 扣款日`。
- **不檢查帳戶餘額**。兩個扣款日順延到同一個交易日時，兩期各產生一筆（第二期不算「已有手動買入」）。
- **`AssetTradeService.buy`**：加可選參數把 `recurring_rule_uid` 與明細後綴傳到 `_record`；不帶時行為與現在完全相同。
- **收盤價清單**：`StockClosePriceRepository.list_held_tickers` 併入「啟用中、未刪除的定期定額規則」的代號（去重排序）；並加上查詢
  「某代號在某日（含）之後最早一筆」「某代號在某日之前最近一筆」的方法。
- **觸發點**（`app/api/v1/internal.py`）：
  - `POST /internal/recurring/run`：照舊產生固定收支後，再跑 `DcaService.generate_due_buys()`；回應在既有 `generated` 之外多一個 `dca_generated`
  - `POST /internal/stock-close/run`：照舊存收盤價後，再跑 `DcaService.generate_due_buys()`（只跑定期定額，不跑固定收支）；回應多一個 `dca_generated`

## 測試（先寫、先看它失敗；名稱含情境編號；範例數字照 propose）

`tests/services/test_dca_service.py`（收盤價直接寫進 `stock_close_prices`，`as_of` 指定今天）：
S150-05、S150-06、S150-07、S150-08、S150-09、S150-10（兩個獨立 session 同時執行，做法參考 `tests/services/test_asset_trade_service.py` 的併發測試）、
S150-11、S150-12、S150-13、S150-14、S150-15、S150-16、S150-17、S150-18、
S150-22（刪除產生的買入後再執行不會補回）、S150-23（產生買入後 `GET /api/v1/dashboard` 的收支與預算已用金額不變）、S150-25。

`tests/services/test_stock_close_service.py`：S150-25 的前半——代號沒有持股但有啟用中規則時 `snapshot()` 仍抓該代號；規則暫停或刪除後不抓。

`tests/api/test_internal.py`：兩個端點的回應都有 `dca_generated`；`stock-close/run` 不產生固定收支。


## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style、Testing、毀滅性操作禁止）
- `rules/00-core/00-overview.md`、`rules/00-core/03-timezone.md`（→ CORE-041 / CORE-043 / CORE-044）
- `rules/20-backend/*.md`（→ BE-080 / BE-081 測試打真實 DB）
- `rules/30-database/*.md`（→ DB-033 不刪欄位、DB-038 金額 Decimal）
- `docs/Tasks/v1.5.0/propose-v1.5.0.md`（範圍與 S150 情境）、`docs/Tasks/v1.5.0/tasks-v1.5.0.md § 盲點`
- `docs/Arch/adr/0007-stock-close-price-snapshot.md`、`docs/Arch/adr/0009-asset-trades.md`

## Acceptance（在 backend 容器內）

- [ ] `uv run pytest tests/services/test_dca_service.py tests/services/test_stock_close_service.py tests/api/test_internal.py tests/services/test_asset_trade_service.py` 全綠
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠
- [ ] `grep -rn "1\.05" backend/app | grep -v "app/utils/dca.py"` 沒有輸出（估算係數只有一處）
