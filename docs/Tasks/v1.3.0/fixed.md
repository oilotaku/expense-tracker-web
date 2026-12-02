# Fixed v1.3.0

> 格式 → `HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`（CORE-071～074）。

## §1 — 分次賣出的成本四捨五入方式與 S130-06 情境互相矛盾

- **time**: 2026-12-02T15:00:00+08:00
- **commit**: `c727679`
- **files**: `backend/app/services/asset_quantity.py`、`docs/Tasks/v1.3.0/propose-v1.3.0.md`
- **問題**: propose In Scope 寫「成本四捨五入到分」，但依此算法本金 1,000 的 3 股逐股賣出會得 333.33／333.34／333.33（第二筆 666.67 ÷ 2 = 333.335 進位），與使用者確認的 S130-06（333.33／333.33／333.34）不符。
- **根因**: 寫 propose 預設值時只描述了「成本四捨五入、剩餘本金用減法」，沒有用 S130-06 的實際數字驗算兩條敘述是否一致；情境是後寫的，未回頭對照 In Scope。
- **修正**: 改為對「剩餘本金」四捨五入（ROUND_HALF_UP），成本 = 本金 − 剩餘本金；剩餘本金至少 0.01；全部賣出時成本 = 全部本金。符合 S130-06，分次賣完成本加總仍等於原本金。與 propose 文字的差異只在剛好落在半分的情況。函式 `asset_quantity.sell_cost`，task-004、task-010 共用同一規則。
- **rule**: NONE
- **後續**: reflect 候選——寫 propose 預設值時，凡有算式的條目要用情境數字驗算一次。

## §2 — task-001 要求 downgrade 移除新表，與禁止 DROP TABLE 的規則矛盾

- **time**: 2026-12-02T15:00:00+08:00
- **commit**: `c727679`
- **files**: `backend/alembic/versions/2026_12_02_1500-add_asset_trades.py`
- **問題**: task-001 寫「downgrade 還原約束並移除新表」，但規則禁止任何 migration 使用 `DROP TABLE`。
- **根因**: 拆 task 時以「round-trip 需要可逆」為前提寫 downgrade，沒有對照 SQL 安全規則；v1.2.0 只加欄位，沒有碰到建表的情況。
- **修正**: 依規則優先序，downgrade 只還原兩個交易約束並移除新表的索引，表本身保留；upgrade 寫成可重跑（表已存在時不重建）。作法與既有建表 migration 相同。
- **rule**: DB-033
- **後續**: 無。

## §3 — 成交紀錄的布林欄位名稱改為 has_removed_holding

- **time**: 2026-12-02T15:00:00+08:00
- **commit**: `c727679`
- **files**: `backend/app/models/asset_trade.py`、`docs/Tasks/v1.3.0/tasks/task-004-legacy-trade-conversion-backend.md`
- **問題**: task-001／task-004 寫欄位名 `removed_holding`，不符布林欄位命名規則。
- **根因**: 拆 task 時直接用自然語言意思命名，沒有對照資料庫命名規則。
- **修正**: 欄位命名為 `has_removed_holding`；task-004 檔內名稱同步更正。
- **rule**: DB-006
- **後續**: 無。
