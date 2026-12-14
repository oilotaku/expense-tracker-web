---
id: task-001
title: 定期定額資料層：migration、估算純函式、既有清單排除、ADR-0010（後端）
status: done
parallel: false
depends_on: []
affected_files:
  - backend/alembic/versions/2026_12_14_1600-add_dca_to_recurring_rules.py
  - backend/app/models/recurring_rule.py
  - backend/app/models/asset_trade.py
  - backend/app/utils/dca.py
  - backend/tests/utils/test_dca.py
  - backend/app/repositories/recurring_rule_repository.py
  - backend/tests/api/test_recurring_rules.py
  - backend/tests/services/test_recurring_service.py
  - backend/app/services/recurring_service.py
  - docs/Arch/adr/0010-dca-recurring-rules.md
estimated_hours: 5
rules: [DB-033, DB-038, BE-080, BE-081, CORE-041, CORE-043]
---
## 目標

讓 `recurring_rules` 能存「定期定額」規則，並保證既有固定收支的清單、修改、產生流程完全不受影響。

- **migration**（只加不刪，禁 `DROP TABLE|COLUMN`；downgrade 寫法比照 `2026_12_02_1500-add_asset_trades.py` 與 DB 規則）：
  - `recurring_rules` 加三欄，皆可為 NULL：`asset_name VARCHAR(100)`（台股代號）、`days_of_month SMALLINT[]`（扣款日）、`fee NUMERIC(18,2)`（每筆手續費）
  - `recurring_rules.category_uid` 放寬為可 NULL
  - `ck_recurring_rules_transaction_type` 改為允許 `'income','expense','trade'`（先移除舊 constraint 再加新的，寫法比照 `2026_09_09_1900-add_transfer_transactions.py`）
  - 新 CHECK：`transaction_type = 'trade'` 時 `asset_name`、`days_of_month`、`fee` 都必須有值且 `cardinality(days_of_month) BETWEEN 1 AND 28`、`fee >= 0`；
    不是 `trade` 時三欄都必須是 NULL 且 `category_uid` 不可 NULL
  - `asset_trades` 加 `recurring_rule_uid UUID NULL`（FK → `recurring_rules.recurring_rule_uid`，加索引）：標記這筆成交是哪條定期定額規則產生的；手動買賣為 NULL
- **model**：`RecurringRule` 加上述三欄、`category_uid` 改 `Mapped[UUID | None]`；`AssetTrade` 加 `recurring_rule_uid`。
  定期定額規則的欄位用法：`transaction_type = trade`、`amount` = 每次預算、`anchor_date` = 起算日、`interval_unit = month`、`interval_count = 1`、
  `description` = `定期定額 <代號>`、`payment_method` = 空字串、`category_uid`／`liability_uid` = NULL。
- **`app/utils/dca.py`**（純函式，不碰 DB；估算係數只定義在這一個檔）：
  - `DCA_PRICE_BUFFER = Decimal("1.05")`
  - `dca_due_dates_between(days_of_month, start, end) -> list[date]`：`start`～`end`（含）之間「日」落在清單內的日期，遞增排序
  - `next_dca_due_date(days_of_month, on_or_after) -> date`
  - `estimate_shares(budget, reference_close) -> int`：`floor(budget / (reference_close * DCA_PRICE_BUFFER))`，不足一股回 0
  - `estimate_amount(shares, close, fee) -> Decimal`：`shares * close` 以 ROUND_HALF_UP 進位到元，再加 `fee`
- **既有固定收支不受影響**（`recurring_rule_repository.py`）：
  - `list_by_user_uid`、`find_by_recurring_rule_uid` 排除 `transaction_type = trade`（既有 `GET /recurring-rules` 不回定期定額；既有單筆 GET / PATCH / DELETE 對定期定額規則回 404）
  - `list_pending_as_of` 排除 `trade`（既有 `RecurringService` 不會把定期定額當一般收支產生）
- **ADR-0010**（格式比照 `0009-asset-trades.md`）：定期定額沿用 `recurring_rules`（共用暫停／恢復、31 天補記、進度欄位 `last_generated_date`）；
  交易日以收盤價快照判斷；股數與金額估算公式；成交以 `asset_trades.recurring_rule_uid` 標記；獨立路徑 `/api/v1/dca-rules`、既有固定收支 API 不回定期定額（保護 iOS 嚴格解析）；
  兩個觸發點（收盤後、每日凌晨）與規則鎖。不採用：資產頁底下獨立的定期定額計畫、主機排程直接寫資料庫、產生待確認買入。
  ADR 不寫真實帳號、金額、日期。

## 測試（先寫、先看它失敗）

- `tests/utils/test_dca.py`（測試名稱含情境編號）：
  - S150-05：預算 3,000、前一日收盤 36.00 → 79 股；79 股、收盤 36.40、手續費 1 → 2,877
  - S150-12：預算 3,000、參考價 36.40 → 78 股；78 股、收盤 36.40、手續費 1 → 2,840
  - S150-14：預算 30、參考價 36.00 → 0 股
  - 扣款日 `[5, 15, 25]` 在 2027-01-01～2027-02-10 的到期日為 1/5、1/15、1/25、2/5；`start` 晚於 `end` 回空清單
- `tests/api/test_recurring_rules.py`：
  - S150-24：同一使用者有一條固定支出與一條定期定額（直接用 model 建）→ `GET /api/v1/recurring-rules` 只回固定支出那條，每個欄位名稱與 v1.4.0 相同
  - 對定期定額規則的 uid 呼叫既有單筆 GET、PATCH、DELETE → 404，規則內容不變
- `tests/services/test_recurring_service.py`：存在到期的定期定額規則時，`RecurringService.generate_due_transactions()` 不為它產生任何交易


## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style、Testing、毀滅性操作禁止）
- `rules/00-core/00-overview.md`、`rules/00-core/03-timezone.md`（→ CORE-041 / CORE-043 / CORE-044）
- `rules/20-backend/*.md`（→ BE-080 / BE-081 測試打真實 DB）
- `rules/30-database/*.md`（→ DB-033 不刪欄位、DB-038 金額 Decimal）
- `docs/Tasks/v1.5.0/propose-v1.5.0.md`（範圍與 S150 情境）、`docs/Tasks/v1.5.0/tasks-v1.5.0.md § 盲點`
- `docs/Arch/adr/0007-stock-close-price-snapshot.md`、`docs/Arch/adr/0009-asset-trades.md`

## Acceptance（在 backend 容器內，→ `AGENTS.md § Build / Test / Lint`）

- [x] `uv run alembic upgrade head && uv run alembic downgrade -1 && uv run alembic upgrade head` 成功
- [x] `uv run pytest tests/utils/test_dca.py tests/api/test_recurring_rules.py tests/services/test_recurring_service.py` 全綠
- [x] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠
- [x] `[ -f docs/Arch/adr/0010-dca-recurring-rules.md ]`
