---
id: task-001
title: 帳戶排序欄位、migration、更新順序 API、ADR-0011（後端）
status: pending
parallel: false
depends_on: []
affected_files:
  - backend/alembic/versions/2026_12_19_1200-add_account_sort_order.py
  - backend/app/models/account.py
  - backend/app/repositories/account_repository.py
  - backend/app/schemas/account.py
  - backend/app/api/v1/accounts.py
  - backend/tests/api/test_accounts.py
  - backend/tests/api/test_net_worth.py
  - docs/Arch/adr/0011-account-sort-order.md
estimated_hours: 5
rules: [rules/30-database/02-soft-delete.md, rules/20-backend/07-testing.md, rules/00-core/04-api-docs.md]
---
## 目標

讓帳戶有使用者自訂順序（規格 `propose-v1.6.0.md`；實作邊界見 `tasks-v1.6.0.md § 盲點` 1～4）。

- **欄位**：`accounts.sort_order` INTEGER NOT NULL server_default `0`。migration 只加欄位（禁 `DROP`），
  `upgrade` 內以 `row_number() over (partition by user_uid order by created_at) - 1` 回填全部帳戶；`downgrade` 移除該欄位。
- **讀取順序**：`AccountRepository.list_by_user_uid` 改 `order_by(Account.sort_order, Account.created_at)`；淨資產沿用同一方法，不另改。
- **新帳戶**：建立時 `sort_order` = 該使用者現有帳戶（含已刪除）最大值 + 1，沒有帳戶時 0。
- **更新順序**：`PUT /api/v1/accounts/order`，request `{"account_uids": [UUID, ...]}`（需登入）。
  - 在同一交易內 `SELECT … FOR UPDATE` 鎖住自己所有未刪除帳戶，比對送來的清單：必須恰好是這些帳戶各一次。
    有重複、少、多、含別人或不存在的 uid → 422（訊息：「帳戶清單已變更，請重新整理後再排序」），不寫入。
  - 通過後依清單位置寫入 `sort_order = index`，回 200，內容與 `GET /api/v1/accounts` 相同格式（新順序）。
  - 路由需定義在 `/{account_uid}` 相關路由之前或不衝突；OpenAPI 說明照 `rules/00-core/04-api-docs.md`。
- **回應欄位**：`AccountResponse` 可加 `sort_order: int`；既有欄位名稱、型別不得改（S160-19 舊版 iOS 相容）。
- **ADR-0011**：`docs/Arch/adr/0011-account-sort-order.md`，記錄欄位存法、整批送出完整順序與 422 規則、鎖定方式；
  不採用：只送單一帳戶新位置（併發時易錯位）、順序存在手機或瀏覽器本機（兩邊不一致）。格式比照 `0010-dca-recurring-rules.md`。

## 測試（先寫、先看它失敗；名稱含情境編號）

`tests/api/test_accounts.py`：
- S160-01：依序建立中信、台新、日幣、SmartMoney 歷史，未排序時 `GET /accounts` 依建立時間
- S160-02：排成「台新、中信、日幣、SmartMoney 歷史」後新增「現金」→ 排最後，其餘不變
- S160-03：排成「台新、日幣、中信、SmartMoney 歷史」後刪除日幣 → 「台新、中信、SmartMoney 歷史」
- S160-05：`PUT /accounts/order` 成功，回應與之後的 `GET /accounts` 皆為新順序
- S160-06：少一個、多一個（自己已刪除的帳戶）、重複各一例 → 422，順序不變
- S160-07：先取清單 → 另外新增「現金」→ 用舊的 4 個送出 → 422，順序不變
- S160-08：清單含使用者 B 的帳戶 → 422，A、B 順序都不變
- S160-09：A 排序後 B 的 `GET /accounts` 順序不變
- S160-19：`GET /accounts` 每筆仍含 v1.5.0 的全部欄位且型別不變
- 未登入 `PUT /accounts/order` → 401

`tests/api/test_net_worth.py`：S160-04——排序後 `/net-worth` 的帳戶清單照新順序。

migration 回填（S160-01）：在測試或 round-trip 時以 SQL 確認既有帳戶回填後的順序等同 `created_at` 順序。

## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style、Testing、毀滅性操作禁止）
- `rules/00-core/00-overview.md`、`rules/00-core/04-api-docs.md`
- `rules/20-backend/*.md`（測試打真實 DB、交易與例外處理）
- `rules/30-database/*.md`（不刪欄位、軟刪除、SQL 安全）
- `docs/Tasks/v1.6.0/propose-v1.6.0.md`、`docs/Tasks/v1.6.0/tasks-v1.6.0.md § 盲點`
- `docs/Arch/adr/0010-dca-recurring-rules.md`（ADR 格式）

## Acceptance（在 backend 容器內）

- [ ] `uv run pytest tests/api/test_accounts.py tests/api/test_net_worth.py` 全綠，且含 S160-01～09、S160-19 命名的測試
- [ ] `uv run alembic upgrade head && uv run alembic downgrade -1 && uv run alembic upgrade head` 皆成功
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠
- [ ] `[ -f docs/Arch/adr/0011-account-sort-order.md ]`
