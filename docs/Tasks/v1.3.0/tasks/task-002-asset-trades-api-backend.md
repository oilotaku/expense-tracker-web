---
id: task-002
title: /asset-trades API：買入、賣出、清單、已實現損益合計、刪除（後端）
status: in_progress
parallel: true
depends_on: [task-001]
affected_files:
  - backend/app/api/v1/asset_trades.py
  - backend/app/api/v1/__init__.py
  - backend/app/schemas/asset_trade.py
  - backend/tests/api/test_asset_trades.py
  - backend/app/repositories/asset_trade_repository.py
  - backend/app/services/asset_trade_service.py
estimated_hours: 5
rules: [rules/20-backend/01-routing.md, rules/20-backend/02-auth.md, rules/20-backend/05-exceptions-and-logging.md, rules/20-backend/07-testing.md, rules/00-core/04-api-docs.md, rules/00-core/03-timezone.md]
---
## 目標

依 propose「對外承諾」開出 `/api/v1/asset-trades` 路由，handler 只呼叫 task-001 的 `AssetTradeService`，不重寫業務規則。皆需登入、只能存取自己的資料，回應包在既有 `ApiResponse`。

- `POST /asset-trades/buy`：body 帳戶 uid、資產類型、名稱、數量、單位、實付金額、成交日期（選填，預設 API_TZ 今天）。回 201：成交紀錄 + 更新後持股。
- `POST /asset-trades/sell`：body 帳戶 uid、持股 uid、數量、單位、實收金額、成交日期。回 201：成交紀錄（含成本、已實現損益）+ 更新後持股（全部賣出時 `removed: true`）。
- `GET /asset-trades?side=buy|sell&year=YYYY`：成交紀錄清單，成交日期新到舊；每筆含持股名稱、類型、數量、單位、金額、成本、損益，以及 `deletable`（是否為該持股最近一筆、可刪）。
- `GET /asset-trades/realized-summary?year=YYYY`（year 必填）：`{ year, total, months: [{ month: 1..12, total }] }`，12 個月都回（沒有賣出的月份為 0）；損益為 NULL 的賣出不計入。月份依成交日期（API_TZ）。
- `DELETE /asset-trades/{asset_trade_uid}`：成功回 200；非最近一筆或其他不可還原狀態回 409（訊息說明要先刪後面的成交）。
- 錯誤對照：外幣帳戶 422、賣出超過持有 422、數量或金額 ≤ 0 422、成交日期晚於今天 422、別人的或已移除的持股／帳戶／成交 404。OpenAPI summary 與錯誤碼依 API 文件規則補齊。

## Acceptance

- [ ] `uv run pytest tests/api/test_asset_trades.py` 全綠，測試名稱含情境編號：S130-03（日幣帳戶買入 → 422、餘額不變）、S130-07（賣超過持有 → 422）、S130-13（2026-11 賣出賺 1,000、2026-12 兩筆賠 6,000 與 4,000 → 清單三筆；summary 11 月 1,000、12 月 −10,000、全年 −9,000）、S130-14（`year=2025` 無賣出 → 清單空、summary 全年 0 且 12 個月皆 0）、S130-16（先買後賣後 DELETE 買入 → 409）
- [ ] 另含：別的使用者的持股賣出 → 404；未登入 → 401；`deletable` 只在最近一筆為 true；POST buy 回 201 且 `GET /api/v1/financial-assets` 看得到合併後持股
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/20-backend/01-routing.md
- rules/20-backend/02-auth.md
- rules/20-backend/05-exceptions-and-logging.md
- rules/20-backend/07-testing.md
- rules/00-core/04-api-docs.md
- rules/00-core/03-timezone.md

## Blocked（2026-12-02）

- **卡點**：`AssetTradeRepository` 只有 create / find_by_asset_trade_uid / find_latest_by_financial_asset_uid / soft_delete，沒有「成交清單（side、year 篩選、join 持股名稱與類型，含已軟刪持股）」與「已實現損益依月份加總」的查詢；`AssetTradeService` 也沒有清單／summary／deletable 方法。這兩個 endpoint 與 `deletable` 無法只靠 affected_files（api、`__init__`、schemas、tests）完成。
- **已試方案**：未寫任何程式；僅確認 service／repository 既有方法（見上）。API 層直接寫 SQLAlchemy 查詢與另一套排序會違反分層規則，且 `deletable` 會與 `find_latest_by_financial_asset_uid` 排序規則分岔，故不採用。
- **建議**：擴充 affected_files，加入 `backend/app/repositories/asset_trade_repository.py`（新增 `list_by_user(user_uid, side, year)`、`sum_realized_gain_by_month(user_uid, year)`，並提供一次查出清單內各持股「最近一筆」uid 的方法，與 `find_latest_by_financial_asset_uid` 共用同一排序），必要時 `asset_trade_service.py` 加薄包裝；buy／sell／delete 三個 endpoint 不受影響，可先做。

## 規格補充（2026-12-02，orchestrator，見 fixed.md §4）

- affected_files 加入 `backend/app/repositories/asset_trade_repository.py`、`backend/app/services/asset_trade_service.py`；estimated_hours 4 → 5。
- repository 新增：成交清單查詢（`side`、`year` 篩選，join 持股名稱與類型，含已軟刪持股，成交日期新到舊）、已實現損益依月份加總（損益 NULL 不計）、一次查出多個持股各自「最近一筆」成交 uid 的方法——排序**必須與** `find_latest_by_financial_asset_uid` 共用同一份定義（抽成單一排序表達式），`deletable` 只用它判斷。service 只加薄包裝，不改既有 buy／sell／delete 行為。
