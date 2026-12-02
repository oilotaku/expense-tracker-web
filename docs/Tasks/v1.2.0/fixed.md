# fixed — v1.2.0

> 格式定義：`HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`（CORE-072）。`§N` 全版本連號。

## §1 — task-007 的 `affected_files` 寫錯位置，離線佇列與金額解析的邏輯抽出後沒有接回 App

- **time**: 2026-12-01T15:20:00+08:00
- **commit**: `7f8f9b1`、`1de1b82`
- **files**: `docs/Tasks/v1.2.0/tasks/task-007-ios-logic-package-and-tests.md`、`ios/ExpenseTracker/Core/Formatting.swift`、`ios/ExpenseTracker/Core/AppState.swift`、`ios/ExpenseTracker/Features/Transactions/TransactionFormView.swift`
- **問題**: worker 依 task 抽出四塊純邏輯並通過 41 個測試，但離線佇列的判斷與上傳迴圈實際在 `TransactionFormView.swift`、`AppState.swift`，字串金額解析在 `Formatting.swift`，三個檔都不在 `affected_files`；worker 依 CORE-140 停手，結果是測試涵蓋的程式 App 沒有在用。
- **根因**: orchestrator 拆 task 時只憑審查摘要的檔名（`OfflineStore.swift`、`Pickers.swift`）填 `affected_files`，沒有實際開檔確認邏輯所在位置；iOS 不在 harness 技術棧內，也沒有既有 task 可對照。
- **修正**: 1. task-007 的 `affected_files` 補上三個檔並在 task 檔註記；2. 請 worker 把 `MoneyFormat.parseAmount`、進佇列判斷、上傳迴圈改為呼叫 `Core/Logic`，確保被測試的程式就是 App 執行的程式；3. 上傳迴圈加逐筆回呼，結果在送下一筆之前寫回佇列。
- **rule**: CORE-065
- **後續**: reflect 候選——拆 task 填 `affected_files` 前必須實際讀過該檔確認邏輯位置，不可只憑摘要或檔名推測。

## §2 — 「記一筆＋固定收支」建立的規則，隔天排程會補一筆建立當天的交易，與使用者剛記的那筆重複（task-001 驗收時發現）

- **time**: 2026-12-01T14:35:00+08:00
- **commit**: `4b630a6`
- **files**: `backend/app/services/recurring_service.py`、`backend/tests/services/test_recurring_service.py`
- **問題**: 總覽頁與 iOS 的記帳表單勾「固定收支」會同時建立一筆交易和一條 `anchor_date` 為今天的規則；補產生邏輯把建立日當成起算日，隔天 01:00 會再產生一筆今天的交易。
- **根因**: propose 的盲點只寫了「不回補建立日之前的到期日」，沒有涵蓋「建立當天就是到期日」；拆 task 時沒有盤點建立規則的所有入口與它們各自會不會同時記交易。
- **修正**: `last_generated_date` 為 NULL 時起算日改為建立日的隔天（與舊行為一致：建立當天不產生）。紅燈 `assert [<Transaction>] == []` → 綠燈。
- **rule**: CORE-063
- **後續**: 交易頁勾固定收支只建規則不記交易（既有行為，scan AD-019），三個入口行為不一致，列入下一版候選。

## §3 — 同一期已產生後修改起算日或週期，會再產生一筆（harness-scan `scan-261201153126` AD-013）

- **time**: 2026-12-01T16:10:00+08:00
- **commit**: `3bbda44`
- **files**: `backend/app/utils/recurring_schedule.py`（新增）、`backend/app/repositories/recurring_rule_repository.py`、`backend/app/services/recurring_service.py`、`backend/tests/services/test_recurring_service.py`
- **問題**: 每月 5 號的規則 12/5 已產生，12/7 把日期改成 10 號，12/10 會再產生一筆；改成已過的 6 號則下次排程會補出 12/6。綁負債的規則會多扣一次。
- **根因**: 冪等從「月粒度」改成「到期日粒度」時，只驗證了排程不變的情況；舊的月粒度冪等同時隱含了「改日期後同月不重複」的保護，改寫時沒有把它列為要保留的行為。
- **修正**: 修改規則時若 `anchor_date` / `interval_unit` / `interval_count` 的值真的改變，把同一期（週：ISO 週；月：日曆月；年：日曆年）剩餘的新到期日視為已付，推進 `last_generated_date`；只推進不回退。紅燈 4 條 → 綠燈，另 3 條防退化測試以故意改壞實作確認有效。
- **rule**: NONE
- **後續**: 殘餘風險——`last_generated_date` 有時是進度標記而非實際付款日（恢復暫停、31 天下限、上線回填），這些情況下改日期可能少記一期（不會多記）。根治需把「實際付款日」與「進度」分成兩個欄位，列入下一版候選。reflect 候選：改寫冪等或去重機制時，先列出舊機制隱含保護的所有情境。

## §4 — 上線回填一律填當天，在當天排程之前部署會永久漏掉當天到期的那一期（harness-scan AD-012）

- **time**: 2026-12-01T16:20:00+08:00
- **commit**: `b9dae46`
- **files**: `backend/alembic/versions/2026_12_01_1437-data_backfill_recurring_rules_last_generated_date.py`、`backend/tests/services/test_recurring_service.py`
- **問題**: 回填值是 migration 執行當天；若在 01:00 排程前部署或當天排程失敗，當天到期的規則被視為已處理，沒有交易也沒有 log。
- **根因**: 回填只考慮「不要重複產生」，沒有利用舊欄位 `last_generated_year_month` 區分「本月已產生」與「本月尚未產生」。
- **修正**: 回填改三種情況：本月已產生 → 今天；從未產生 → 建立日與昨天取較晚者；本月尚未產生 → 昨天。新增對資料實際執行這段 SQL 的測試（S120-05）。以正式庫備份副本演練：17 條規則回填 8 條今天、9 條昨天，模擬 35 天每條各產生 1 筆、當天 0 筆、疑似重複 0 筆。
- **rule**: DB-048
- **後續**: 部署仍建議排在當天排程之後（README 已寫）。

## §5 — 交易清單切換篩選時短暫顯示上一個條件的資料（harness-scan AD-016）

- **time**: 2026-12-01T16:05:00+08:00
- **commit**: `16e598a`
- **files**: `frontend/src/components/TransactionList.tsx`、`frontend/src/components/TransactionList.test.tsx`
- **問題**: 切換帳戶或類型篩選的瞬間，清單、筆數與「載入更多」仍是上一個條件的內容。
- **根因**: 使用 RTK Query 的 `data`（查詢參數改變時保留上一組結果）而不是 `currentData`；task-004 的測試以 mock hook 進行，沒有模擬「新查詢尚未回來」的中間狀態。
- **修正**: 第一頁與後續頁都改用 `currentData`，新查詢未回來時顯示載入狀態；程式註解改為據實描述各頁各自重抓的過渡狀態。
- **rule**: NONE
- **後續**: 各頁獨立重抓在重抓完成前仍可能短暫重複或缺一列；改用 RTK `infiniteQuery` 或游標分頁列入下一版候選。

## §6 — 預算超支不到 1 元時顯示「已超支 NT$0」（harness-scan AD-017）

- **time**: 2026-12-01T16:08:00+08:00
- **commit**: `cc6f41c`
- **files**: `frontend/src/app/budgets/page.tsx`、`frontend/src/app/budgets/page.test.tsx`
- **問題**: 金額統一四捨五入到整數後，超支 0.4 元顯示成「已超支 NT$0」。
- **根因**: task-003 把格式化規則統一時，只檢查了金額本身的顯示，沒有檢查「金額為 0 與否」會改變文案語意的地方。
- **修正**: 四捨五入後為 0 但實際有超支時顯示「已超支（不到 NT$1）」。
- **rule**: PROJ-001
- **後續**: 無。

## §7 — e2e S120-08 找不到帳戶篩選欄位（部署後首次實跑才發現）

- **time**: 2026-12-02T08:55:00+08:00
- **commit**: pending（分支 `fix/e2e-s120-08-selector`）
- **files**: `frontend/e2e/transactions-load-more.spec.ts`
- **問題**: 對正式站實跑 8 案中 S120-08 手機與桌機兩案逾時，`getByLabel('帳戶', { exact: true })` 找不到元素；其餘 6 案通過。
- **根因**: 篩選欄位是 `<label>` 包住 `<span>` 與 `<select>`，label 的文字包含所有 option，`exact` 比對不到；task-006 的 Acceptance 只要求 `--list` 列得出案例，本機沒有可跑 e2e 的站台，選擇器從未實際執行過就標 done。
- **修正**: 改用 `<span>` 文字定位同一個 label 內的 `<select>`；對正式站重跑 8/8 全綠。
- **rule**: CORE-066
- **後續**: reflect 候選——e2e task 的 Acceptance 不可只驗 `--list`；無法實跑時 task 不得標 done，改標 blocked 或把實跑列為 done 的前提。畫面可考慮改用 `htmlFor` / `aria-label` 讓 `getByLabel` 可用。

