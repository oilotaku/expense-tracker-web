# Fixed v1.3.0

> 格式 → `HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`（CORE-071～074）。

## §1 — 分次賣出的成本四捨五入方式與 S130-06 情境互相矛盾

- **time**: 2026-12-02T10:20:15+08:00
- **commit**: `66951a0`
- **files**: `backend/app/services/asset_quantity.py`、`docs/Tasks/v1.3.0/propose-v1.3.0.md`
- **問題**: propose In Scope 寫「成本四捨五入到分」，但依此算法本金 1,000 的 3 股逐股賣出會得 333.33／333.34／333.33（第二筆 666.67 ÷ 2 = 333.335 進位），與使用者確認的 S130-06（333.33／333.33／333.34）不符。
- **根因**: 寫 propose 預設值時只描述了「成本四捨五入、剩餘本金用減法」，沒有用 S130-06 的實際數字驗算兩條敘述是否一致；情境是後寫的，未回頭對照 In Scope。
- **修正**: 改為對「剩餘本金」四捨五入（ROUND_HALF_UP），成本 = 本金 − 剩餘本金；剩餘本金至少 0.01；全部賣出時成本 = 全部本金。符合 S130-06，分次賣完成本加總仍等於原本金。與 propose 文字的差異只在剛好落在半分的情況。函式 `asset_quantity.sell_cost`，task-004、task-010 共用同一規則。
- **rule**: NONE
- **後續**: reflect 候選——寫 propose 預設值時，凡有算式的條目要用情境數字驗算一次。

## §2 — task-001 要求 downgrade 移除新表，與禁止 DROP TABLE 的規則矛盾

- **time**: 2026-12-02T10:20:15+08:00
- **commit**: `66951a0`
- **files**: `backend/alembic/versions/2026_12_02_1500-add_asset_trades.py`
- **問題**: task-001 寫「downgrade 還原約束並移除新表」，但規則禁止任何 migration 使用 `DROP TABLE`。
- **根因**: 拆 task 時以「round-trip 需要可逆」為前提寫 downgrade，沒有對照 SQL 安全規則；v1.2.0 只加欄位，沒有碰到建表的情況。
- **修正**: 依規則優先序，downgrade 只還原兩個交易約束並移除新表的索引，表本身保留；upgrade 寫成可重跑（表已存在時不重建）。作法與既有建表 migration 相同。
- **rule**: DB-033
- **後續**: 無。

## §3 — 成交紀錄的布林欄位名稱改為 has_removed_holding

- **time**: 2026-12-02T10:20:15+08:00
- **commit**: `66951a0`
- **files**: `backend/app/models/asset_trade.py`、`docs/Tasks/v1.3.0/tasks/task-004-legacy-trade-conversion-backend.md`
- **問題**: task-001／task-004 寫欄位名 `removed_holding`，不符布林欄位命名規則。
- **根因**: 拆 task 時直接用自然語言意思命名，沒有對照資料庫命名規則。
- **修正**: 欄位命名為 `has_removed_holding`；task-004 檔內名稱同步更正。
- **rule**: DB-006
- **後續**: 無。

## §4 — task-002 的 affected_files 漏標 repository，worker 停手

- **time**: 2026-12-02T10:21:35+08:00
- **commit**: `ea27f63`（補規格）、`12a5ed1`（task-002 實作）
- **files**: `docs/Tasks/v1.3.0/tasks/task-002-asset-trades-api-backend.md`
- **問題**: task-002 要做成交清單、已實現損益合計與 `deletable`，但 task-001 的 repository 沒有對應查詢，而 task-002 的 affected_files 只有 API、schema 與測試，worker 依 CORE-140 標 blocked。
- **根因**: 拆解時把「資料查詢」默認歸在 task-001，但 task-001 的目標只列了 buy／sell／delete，沒列清單與彙總查詢；拆 task 時沒有逐一對照每個 endpoint 需要的 repository 方法落在哪個 task。
- **修正**: 補規格：task-002 affected_files 加入 `asset_trade_repository.py`、`asset_trade_service.py`（task-001 已 done、後續 task 依序執行，不會同時改），並要求「最近一筆」排序只有一份定義；同一 worker 續做。
- **rule**: CORE-065
- **後續**: reflect 候選——拆跨層 task 時，每個 endpoint 列出需要的 repository 方法並標明由哪個 task 實作。

## §5 — 「只能刪最近一筆」在補記較早成交時可能卡死

- **time**: 2026-12-02T10:22:46+08:00
- **commit**: `7ce61d7`
- **files**: `backend/app/services/asset_trade_service.py`、`docs/Tasks/v1.3.0/propose-v1.3.0.md`
- **問題**: task-001 worker 回報：持有 10 股，今天買 5 股，之後補記昨天賣出 10 股；最近一筆是今天的買入，刪除後持股歸零被移除，剩下的賣出因「持股已刪除」回 409，兩筆都無法再刪。另外補記的賣出會用到含之後買入的本金算成本。
- **根因**: propose 定了「只能刪最近一筆」與「平均成本依目前本金」，但沒有規定成交必須照時間順序記錄；兩條規則都隱含「記錄順序 = 時間順序」的前提，寫規格與盲點掃描時都沒寫出來。
- **修正**: 使用者 2026-12-02 選 A：新成交的成交日期不得早於該持股最近一筆成交（同日可），否則 422。propose 加變更紀錄與 S130-26；實作在 task-012。
- **rule**: NONE
- **後續**: reflect 候選——有「只能撤銷最後一步」的設計時，盲點掃描要檢查是否允許亂序輸入。

## §6 — 同時買入尚未持有的新代號可能建出兩筆持股

- **time**: 2026-12-02T10:22:46+08:00
- **commit**: `7ce61d7`
- **files**: `backend/app/services/asset_trade_service.py`
- **問題**: task-001 只在既有持股列上 `FOR UPDATE`；新代號還沒有持股列可鎖，兩個請求同時買入會各建一筆。
- **根因**: 併發設計只考慮「同一持股列」，沒考慮「同一持股尚未存在」的情況；對外承諾的「同一持股」沒定義到建立前。
- **修正**: task-012：買入前以（使用者、資產類型、正規化名稱）取交易層級的 advisory lock，再查找或建立持股。
- **rule**: NONE
- **後續**: 無。

## §7 — 週期規則的請求 schema 接受「轉帳」類型，產生時會違反交易約束（既存自 v1.0.0）

- **time**: 2026-12-02T10:46:32+08:00
- **commit**: `15b3c2e`
- **files**: `backend/app/schemas/recurring_rule.py`
- **問題**: task-003 要讓週期規則拒絕 `trade`，worker 發現請求 schema 的 `transaction_type` 是完整的 `TransactionType`，連 `transfer` 也能建；但 `recurring_service` 沒有轉帳的產生邏輯，到期時會建出分類非空、無轉帳群組的 `transfer` 列，違反 `ck_transactions_transfer_shape` 而失敗。
- **根因**: 2026-09-04 建立週期規則時 schema 直接沿用 `TransactionType` 列舉，沒有依「規則只產生收支」收窄；網頁與 iOS 的規則表單都只提供收入／支出，所以一直沒被觸發。新增 `trade` 時才因要逐一檢查交易類型而暴露。
- **修正**: schema 的 `transaction_type` 收窄為收入或支出（`Literal`），`transfer` 與 `trade` 皆 422。正式庫 21 條規則全為 `expense`，不需修資料。
- **rule**: NONE
- **後續**: 無。

## §8 — 網頁已實現損益固定用收支色，和同頁未實現損益的漲跌配色相反

- **time**: 2026-12-02T11:34:33+08:00
- **commit**: 見本節所在 commit
- **files**: `frontend/src/components/assets/RealizedGainsSection.tsx`、`frontend/src/components/assets/RealizedGainsSection.test.tsx`
- **問題**: 已實現損益區的正負色寫死為收支色（賺綠賠紅）；同一頁的未實現漲跌幅與 iOS 的漲跌徽章都依「漲跌配色偏好」（預設紅漲綠跌，台股慣例），預設設定下同一頁兩種損益顏色相反，網頁與 iOS 也不一致。task-010 worker 回報時發現。
- **根因**: task-006 規格（orchestrator 撰寫）寫「損益正負用既有收支語意色」，沒有查到 `usePriceColorPreference` 已是資產損益的既有慣例。
- **修正**: `GainText` 改用 `usePriceColorPreference().colorForGain`，0 維持中性色；測試補預設紅漲綠跌與切換綠漲紅跌兩條。成交紀錄、交易清單的買賣列是現金流方向（買入支出、賣出收入），維持收支色不變。
- **rule**: NONE
- **後續**: 無。

## §9 — 文件與測試寫入真實財務資料與帳號識別字（harness-scan AD-021）

- **time**: 2026-12-02T13:40:00+08:00
- **commit**: 見本節所在 commit（文件與測試的替換以改寫本分支未推送歷史完成，沒有獨立 commit）
- **files**: `docs/Tasks/v1.3.0/`（propose、tasks、task-001/002/004/005/006/008/010）、`backend/tests/{api/test_asset_trades,scripts/test_convert_legacy_trades,services/test_asset_trade_service}.py`、`frontend/e2e/asset-trades.spec.ts`、`frontend/src/{app/assets/page,components/assets/RealizedGainsSection,components/assets/TradeFormDialog,components/assets/TradeHistoryList,lib/api/assetTradesApi}.test.*`、`ios/Tests/LogicTests/{TradeInputTests,TransactionKindTests}.swift`、`ios/ExpenseTracker/Core/Logic/TradeInput.swift`、`docs/Tasks/v1.1.0/tasks/task-038-user-last-login-tracking.md`
- **問題**: repo 為公開，本版 propose、tasks、測試資料用了正式庫的登入帳號、另一位使用者的帳號與持股、真實持股名稱與代號、真實成交金額與損益、銀行帳戶名稱；main 既有 v1.1.0 task-038 也寫了另一位使用者的信箱（2026-09-11 起已公開）。
- **根因**: orchestrator 代寫規格時直接拿正式庫查到的資料當情境與舊資料轉換的對照，沒有區分「要給 repo 的情境」與「只在本機用的實際對照」。
- **修正**: 情境與測試改為一組虛構值（持股名稱、代號、帳戶名、金額整組替換，維持平均成本、損益與合計之間的算術關係）；舊資料轉換的實際對照與預期值移到維運紀錄，規格只寫流程；改寫本分支所有未推送 commit，讓原始內容不進公開歷史（改寫前留本機備份分支，不推送）。task-038 該行改為「某位使用者」。
- **rule**: NONE（建議 `/harness-reflect` 評估是否新增規則：文件與測試只用虛構資料，推送前比對正式資料關鍵字）
- **後續**: main 既有那一行的歷史仍在公開 repo，是否改寫已公開歷史由使用者決定。

## §10 — 「最近一筆」依 created_at 排序，同時送出的兩筆會判斷錯誰可刪（harness-scan AD-022）

- **time**: 2026-12-02T13:54:00+08:00
- **commit**: 見本節所在 commit
- **files**: `backend/app/repositories/asset_trade_repository.py`、`backend/tests/services/test_asset_trade_service.py`
- **問題**: 同一持股兩筆賣出同時送出時，持股鎖讓兩筆依序生效，但 `created_at`（`now()`）是 transaction 開始時間，先開始、後生效的那筆 created_at 反而較早；清單的 `deletable` 與刪除檢查會把先生效的那筆當成最近一筆，真正最後生效的那筆刪不掉，刪先生效那筆則會用過期的數量與本金還原持股。
- **根因**: 排序定義把 created_at 當成寫入先後，沒考慮它在 PostgreSQL 是 transaction 開始時間，而非列寫入時間。
- **修正**: `_LATEST_FIRST` 改為（成交日期新到舊、自增 uid 新到舊）。同一持股的成交都在持股鎖之後寫入，uid 即實際生效順序；成交日期不得早於最近一筆（§5、task-012），兩者一致。測試以兩條連線重現：A 先開 transaction、B 賣出並 commit、A 再賣出，A 必須是唯一可刪且能正確還原。
- **rule**: NONE
- **後續**: 無。

## §11 — 撤回全部賣出時，若已重新買入同代號會出現兩筆同名持股（harness-scan AD-023）

- **time**: 2026-12-02T13:54:00+08:00
- **commit**: 見本節所在 commit
- **files**: `backend/app/services/asset_trade_service.py`、`backend/tests/services/test_asset_trade_service.py`
- **問題**: 持股賣光（軟刪）後再買同代號會建立新持股；這時刪除先前那筆全部賣出，會把舊持股恢復成未刪除，同代號出現兩筆持股，之後買入只合併到最早的那筆。
- **根因**: `_revert_position` 恢復持股時只檢查舊持股仍是已刪除，沒有檢查是否已有同代號的持股；刪除流程也沒取代號鎖，與同時的新代號買入沒有互斥。
- **修正**: `delete()` 先取代號 advisory lock 再鎖持股（順序同買入：代號鎖 → 持股 → 帳戶）；恢復持股前以 `find_active_by_name` 檢查，已有同代號持股則回 409「已有同代號的持股，請先刪除之後的買入再刪這筆賣出」，帳戶、持股、成交都不變。
- **rule**: NONE
- **後續**: iOS 對含「請先刪除」的 409 照原文顯示，不需改；網頁原本對所有 409 加上「請先刪除這檔較新的成交」前綴，見 §12。

## §12 — 網頁刪除成交遇到與順序無關的 409 也提示「請先刪除這檔較新的成交」

- **time**: 2026-12-02T13:56:00+08:00
- **commit**: 見本節所在 commit
- **files**: `frontend/src/components/assets/TradeHistoryList.tsx`、`frontend/src/components/assets/TradeHistoryList.test.tsx`、`docs/Tasks/v1.3.0/fixed.md`（§11 後續）
- **問題**: 網頁把所有 409 都顯示成「請先刪除這檔較新的成交（原因）」；帳戶已刪除、持股已手動修改、§11 的同代號已有持股都不是順序問題，提示會誤導使用者去刪別筆。
- **根因**: task-006 撰寫訊息規則時只考慮「不是最近一筆」這種 409，iOS（task-010）後來寫了區分原因的版本，網頁沒有對齊。§11 修正時查證訊息顯示才發現。
- **修正**: 原因含「最近一筆／較新／後面的買賣」才加前綴；其他非空原因照後端原文；沒有原因時顯示固定提示。補 it.each 兩條（同代號已有持股、帳戶已刪除），S130-16 原測試不變。
- **rule**: NONE
- **後續**: 無。

## §13 — 刪除確認對話框在刪除中仍可再按，連點會誤顯示刪除失敗（harness-scan R-FE-006）

- **time**: 2026-12-02T13:57:00+08:00
- **commit**: 見本節所在 commit
- **files**: `frontend/src/components/common/ConfirmDialog.tsx`、`frontend/src/components/common/ConfirmDialog.test.tsx`、`frontend/src/components/assets/TradeHistoryList.tsx`、`frontend/src/components/assets/TradeHistoryList.test.tsx`、`frontend/src/app/assets/page.tsx`
- **問題**: 刪除成交、刪除持股的確認鈕在刪除中只把文字改成「刪除中…」，仍可點擊；連點兩下會送出兩次 DELETE，第二次對已刪的成交回 404，畫面在刪除成功後顯示「刪除失敗，請稍後再試」。
- **根因**: 共用 `ConfirmDialog` 沒有「進行中」狀態，呼叫端只能改文字。
- **修正**: `ConfirmDialog` 加 `confirming` prop：確認與取消鈕停用、ESC／遮罩不關閉；刪除成交與刪除持股傳入 mutation 的 `isLoading`，兩個 handler 開頭再擋一次。測試：ConfirmDialog 停用時不觸發回呼；TradeHistoryList 刪除中連點只送一次 DELETE、不出現錯誤。
- **rule**: NONE
- **後續**: 其他既有使用處（帳戶、分類、預算、週期規則、負債、交易清單、後台、圖示）未改，同樣問題存在但不在本版範圍。

## §14 — 舊資料轉換腳本單獨執行時寫入失敗（找不到 users 表）

- **time**: 2026-12-02T14:19:00+08:00
- **commit**: 見本節所在 commit
- **files**: `backend/app/models/__init__.py`、`backend/app/scripts/convert_legacy_trades.py`、`backend/tests/scripts/test_convert_legacy_trades.py`
- **問題**: 正式庫副本演練時，`python -m app.scripts.convert_legacy_trades <對照檔>` 在第一次 flush 丟 `NoReferencedTableError`（`transactions.user_uid` 找不到 `users` 表），dry-run 也跑不起來。
- **根因**: `app/models/__init__.py` 只匯入 `BaseModel`，alembic `env.py` 的「匯入所有 model」註解與實際不符；腳本只匯入自己用到的 model，`User` 等表沒註冊。pytest 經 conftest 載入整個 app，所有 model 都在，CLI 測試只在同一個直譯器內呼叫 `run()`，測不到。
- **修正**: `app/models/__init__.py` 匯入全部 model 模組；轉換腳本 `import app.models`。補測試：全新子直譯器只匯入腳本，所有外鍵指向的表都解析得到。修正後副本演練：dry-run／`--apply`／重跑（全部略過）皆結束碼 0，結果符合維運紀錄的預期值。
- **rule**: NONE（建議 `/harness-reflect` 評估：一次性工具要在全新直譯器實跑一次才算驗收）
- **後續**: 無。

## §15 — 資產買賣 e2e 在正式站首次實跑 7/10 失敗：輔助函式 field() 在對話框、區塊內找不到欄位

- **time**: 2026-12-02T14:58:00+08:00
- **commit**: 見本節所在 commit
- **files**: `frontend/e2e/asset-trades.spec.ts`、`docs/Tasks/v1.3.0/tasks/task-008-asset-trades-e2e.md`、`docs/Tasks/v1.3.0/tasks-v1.3.0.md`
- **問題**: 部署後對正式站執行，S130-05、S130-13（兩種寬度）與手機 S130-10 找不到欄位而逾時；S130-01（兩種寬度）的 `getByText('登錄已持有的部位')` 同時對到按鈕與說明文字（strict mode）。畫面本身正確（錯誤快照中欄位都在，「買賣」選項也在）。
- **根因**: `field()` 的 `has:` 內層 locator 用 `scope.locator(...)` 建立；scope 是 Locator 時內層會帶上 scope 自己的選擇器（等於在 label 裡找對話框），只有 scope 為 page 時才對。「年度」是 label 的文字節點，不在 span 內。task-008 本機只驗 `--list`，沒有對真實頁面跑過（同 v1.2.0 §7）。
- **修正**: `field()` 的內層改由 page 起頭；S130-01 改用 `getByRole('button', { name: '登錄已持有的部位' })`；S130-13 年度改 `getByLabel('年度')`。正式站重跑 10/10，回歸 v1.2.0 兩支 e2e 13/13。
- **rule**: NONE（與 v1.2.0 §7 同類：e2e 只驗 `--list` 不算驗收；已列入 reflect-report-261202143149 候選 15）
- **後續**: 無。
