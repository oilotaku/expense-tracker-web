---
id: task-001
title: 週期規則依日期冪等並補產生（後端）
status: in_progress
parallel: true
depends_on: []
affected_files:
  - backend/app/models/recurring_rule.py
  - backend/alembic/versions/{rev}_add_last_generated_date_to_recurring_rules.py
  - backend/app/repositories/recurring_rule_repository.py
  - backend/app/services/recurring_service.py
  - backend/tests/services/test_recurring_service.py
  - backend/tests/api/test_internal.py
estimated_hours: 6
rules: [rules/20-backend/03-async-and-tx.md, rules/20-backend/07-testing.md, rules/30-database/07-alembic.md, rules/30-database/00-overview.md, rules/00-core/03-timezone.md]
---
## 目標

`recurring_rules` 新增可為 NULL 的日期欄位 `last_generated_date`（最近一次已產生的到期日）。排程 `generate_due_transactions` 改成：對每條啟用中的規則，從「起算日」到今天（`Settings.API_TZ` 的日曆日）逐日找出到期日，每個到期日產生一筆，交易日期用**到期日**；產生後把 `last_generated_date` 更新為該到期日。同一規則同一到期日只會產生一筆。舊欄位 `last_generated_year_month` 保留並照舊寫入（**禁** `DROP COLUMN`），但不再用它過濾。

起算日 = 下列各項取最晚者：`last_generated_date` 的隔天、`anchor_date`、規則建立日（`created_at` 轉 API_TZ 的日期；`last_generated_date` 為 NULL 時才用，避免新規則回頭產生建立前的日期）、今天往回 31 天。早於「今天往回 31 天」而被略過的到期日只記一筆 warning log，不產生。

migration：新增欄位並把**所有未刪除規則**的 `last_generated_date` 回填為 migration 執行當天（上線當天起算，不回補歷史）；downgrade 只移除本欄位以外不得動其他資料（downgrade 移除新增欄位屬 round-trip 所需，不算毀滅性操作，但**禁**碰舊欄位）。

暫停再恢復：規則由 `is_active=false` 改回 `true` 時，把 `last_generated_date` 設為「恢復當天的前一天」與原值取較晚者，暫停期間的到期日不補。此邏輯放在 repository / service，不放 handler（本 task 不動 `api/v1/recurring_rules.py`；若現有更新路徑只經 `repo.update_fields`，就在該方法內處理）。

綁負債的規則（`liability_uid` 有值）：每筆補產生的金額仍是 `min(規則金額, 當下剩餘負債)`；還清後規則照既有行為軟刪，後面的到期日不再產生。外幣帳戶上的負債規則照既有行為跳過，且不更新 `last_generated_date`。跨表寫入維持同一個 transaction 邊界（→ BE-038）。

## Acceptance

- [ ] `uv run pytest tests/services/test_recurring_service.py tests/api/test_internal.py` 全綠，測試名稱含情境編號：S120-01（每週規則同月第二次到期也產生）、S120-02（漏跑三天後補一筆、交易日期是到期日）、S120-03（同日重跑不重複）、S120-04（停 40 天只補 31 天內、更早的有 warning log）、S120-05（`last_generated_date` 已是今天且今天不是到期日 → 0 筆）、S120-06（剩餘 500、每期 300、漏兩期 → 300 與 200、負債 0、規則軟刪）
- [ ] 另含三個邊界測試：年單位規則到期產生；新規則 `anchor_date` 在三個月前、今天不是到期日 → 0 筆；暫停 10 天後恢復 → 暫停期間的到期日不補
- [ ] `uv run alembic upgrade head && uv run alembic downgrade -1 && uv run alembic upgrade head` round-trip 成功
- [ ] `uv run ruff check . && uv run ruff format --check . && uv run mypy app && uv run pytest` 全綠
- [ ] `grep -n "last_generated_year_month" backend/app/models/recurring_rule.py` 仍有結果（舊欄位保留）

本機後端指令經測試容器執行（獨立測試庫），指令內容同 `AGENTS.md § Build / Test / Lint`。

## 必讀檔（Just-in-time）

- rules/20-backend/03-async-and-tx.md
- rules/20-backend/07-testing.md
- rules/30-database/07-alembic.md
- rules/30-database/00-overview.md
- rules/00-core/03-timezone.md
