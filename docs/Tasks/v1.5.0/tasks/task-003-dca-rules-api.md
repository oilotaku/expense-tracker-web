---
id: task-003
title: 定期定額規則 API 與估算標示欄位（後端）
status: pending
parallel: false
depends_on: [task-002]
affected_files:
  - backend/app/schemas/dca_rule.py
  - backend/app/api/v1/dca_rules.py
  - backend/app/api/v1/__init__.py
  - backend/app/repositories/recurring_rule_repository.py
  - backend/tests/api/test_dca_rules.py
  - backend/app/schemas/asset_trade.py
  - backend/app/api/v1/asset_trades.py
  - backend/tests/api/test_asset_trades.py
  - backend/app/schemas/transaction.py
  - backend/app/api/v1/transactions.py
  - backend/tests/api/test_transactions.py
estimated_hours: 6
rules: [DB-038, BE-080, BE-081, CORE-041]
---
## 目標

提供定期定額規則的建立與管理 API（皆需登入、只能操作自己的資料；分層與寫法比照 `app/api/v1/recurring_rules.py`）。

- `POST /api/v1/dca-rules`：`account_uid`、`asset_name`（台股代號）、`amount`（每次預算，> 0）、`days_of_month`（1～28 的整數清單，1～28 個、不可重複；存檔時遞增排序）、
  `fee`（≥ 0，預設 1）、`anchor_date`（起算日，預設今天，`API_TZ`）
- `GET /api/v1/dca-rules`：自己的定期定額規則清單（含暫停的）
- `PATCH /api/v1/dca-rules/{recurring_rule_uid}`：上述欄位皆可改，另可改 `is_active`（暫停／恢復）。
  恢復時沿用既有 `_skip_paused_due_dates`（暫停期間的扣款日不補）；改欄位不回頭動已產生的買入，也不動 `last_generated_date`。
- `DELETE /api/v1/dca-rules/{recurring_rule_uid}`：軟刪；已產生的買入不受影響
- 回應欄位：`recurring_rule_uid`、`account_uid`、`asset_name`、`amount`、`fee`、`days_of_month`、`anchor_date`、`is_active`、`last_generated_date`、
  `next_due_date`（下一個扣款日的日曆日，不做假日順延；暫停時為 null）
- **驗證與錯誤**：帳戶不存在或不是自己的 404；外幣帳戶 422「定期定額只能使用新台幣帳戶」；代號用既有 `validate_name_for_asset_type(AssetType.STOCK, …)`，不合 422；
  `days_of_month` 空、超出 1～28、重複 422；`amount <= 0`、`fee < 0` 422；別人的或不存在的規則、非定期定額的規則 404。
- **估算標示**：`AssetTradeResponse` 與交易回應裡的 `TradeSummary` 各加 `is_estimated: bool`（成交的 `recurring_rule_uid` 有值即為 true）；只加欄位，其他欄位不變。
- OpenAPI 說明照 `rules/00-core/04-api-docs.md`。

## 測試（先寫、先看它失敗；名稱含情境編號）

`tests/api/test_dca_rules.py`：
S150-01（建立後 `GET /dca-rules` 有這條，`days_of_month` 為 `[5, 15, 25]`、有 `next_due_date`）、S150-02、S150-03（0、29、重複、空清單各一例）、S150-04（`AAPL`）、
S150-19（1/4 暫停、1/10 恢復後執行 `DcaService`：1/5 不產生、1/15 產生）、S150-20（改預算為 5,000 後 1/5 那筆不變、1/15 用 5,000 估）、
S150-21（刪除規則後已產生的買入、持股、帳戶餘額不變，之後不再產生）、使用者 A 看不到也改不了使用者 B 的規則（404）、對一般固定支出的 uid 呼叫 `PATCH /dca-rules/…` 回 404。

`tests/api/test_asset_trades.py`、`tests/api/test_transactions.py`：S150-26——定期定額產生的買入 `is_estimated` 為 true、手動買入為 false；`description` 含「定期定額（估算）」。


## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style、Testing、毀滅性操作禁止）
- `rules/00-core/00-overview.md`、`rules/00-core/03-timezone.md`（→ CORE-041 / CORE-043 / CORE-044）
- `rules/20-backend/*.md`（→ BE-080 / BE-081 測試打真實 DB）
- `rules/30-database/*.md`（→ DB-033 不刪欄位、DB-038 金額 Decimal）
- `docs/Tasks/v1.5.0/propose-v1.5.0.md`（範圍與 S150 情境）、`docs/Tasks/v1.5.0/tasks-v1.5.0.md § 盲點`
- `docs/Arch/adr/0007-stock-close-price-snapshot.md`、`docs/Arch/adr/0009-asset-trades.md`

- `rules/00-core/04-api-docs.md`

## Acceptance（在 backend 容器內）

- [ ] `uv run pytest tests/api/test_dca_rules.py tests/api/test_asset_trades.py tests/api/test_transactions.py tests/api/test_recurring_rules.py` 全綠
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠
