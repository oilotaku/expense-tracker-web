# Fixed v1.5.0

> 格式 → `HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`（CORE-071～074）。來源：收尾時的獨立審查（`docs/Tasks/scan-project/scan-261214160141.md`，2026-12-14）與實作中各 task 的驗收。

## §1 — 修改扣款日會回頭補記已經過去的扣款日

- **time**: 2026-12-14T16:40:00+08:00
- **commit**: `bc9ebfc`
- **files**: `backend/app/repositories/recurring_rule_repository.py`、`backend/app/api/v1/dca_rules.py`、`backend/tests/api/test_dca_rules.py`、`docs/Tasks/v1.5.0/tasks-v1.5.0.md`
- **問題**: 規則原本扣款日 25 日、12/25 那期已產生；1/20 把扣款日改成「5、25」後，當天收盤就會補記一筆 1/5 的買入，帳戶被扣款、持股增加，但實際上沒有這筆交易。掃描 AD-027。
- **根因**: tasks 盲點 6 寫「改扣款日不回頭補已經過去的日子（進度欄位不動）」，括號裡的做法和前半句的目的相反：產生服務是從「上次處理日的隔天」起，用新的扣款日清單掃到今天，進度不動就等於回頭補。拆解時只想到「不重算已產生的」，沒有推演「新清單裡多出來的過去日期」；也沒有任何情境測試覆蓋。
- **修正**: 1. `update_dca_fields` 比對新舊值，扣款日、標的或扣款帳戶真的改變時把進度推到「修改當天的前一天」（沿用恢復暫停的 `_skip_paused_due_dates`）；只改預算、手續費或送出相同的扣款日不動進度。2. 新增測試 `test_s150_20_changing_days_does_not_backfill_past_due_dates`。3. 盲點 6 改寫成實際行為。
- **rule**: NONE
- **後續**: 無。

## §2 — 定期定額測試依賴真實日期

- **time**: 2026-12-14T16:40:00+08:00
- **commit**: `bc9ebfc`
- **files**: `backend/app/api/v1/dca_rules.py`、`backend/tests/services/test_dca_service.py`、`backend/tests/api/test_dca_rules.py`、`backend/tests/api/test_asset_trades.py`、`backend/tests/api/test_transactions.py`
- **問題**: 測試裡的規則建立時間由資料庫填「現在」，而從未產生過的規則是從建立日隔天起算；API 的「今天」也直接取系統時間。真實日期過了 2027-01-05，約 20 個 S150 測試就會失敗。
- **根因**: task-002、task-003 的測試交給無法執行測試的沙箱撰寫，範例日期用 2027 年 1 月，寫的時候真實日期在那之前所以都通過；驗收時只看當下紅綠，沒有檢查「日期往後移還會不會過」。
- **修正**: 1. 測試建立規則時明確給建立時間（2026-12-20）。2. `dca_rules.py` 的「今天」改成 `get_today` dependency，測試以 override 固定日期。3. S150-19 改成真的經由 API 暫停、恢復，並驗證恢復時進度被推進。
- **rule**: BE-088
- **後續**: 無。

## §3 — 三條情境測試沒有驗到重點

- **time**: 2026-12-14T16:40:00+08:00
- **commit**: `bc9ebfc`
- **files**: `backend/tests/api/test_dca_rules.py`、`backend/tests/services/test_dca_service.py`
- **問題**: S150-19（暫停期間不補）先手動把進度設成恢復後的值，恢復時的推進沒有被執行到；S150-21（刪除規則）刪除後沒有可用的收盤價，「之後不再產生」怎樣都成立，持股也沒有重讀；S150-05 沒驗帳戶餘額與持股；S150-20 的股數只驗「大於舊值」。掃描 AD-030。
- **根因**: 測試名稱對得上情境編號就被視為已涵蓋，驗收時沒有逐條問「把實作拿掉，這個斷言還會不會過」。
- **修正**: 四條測試改寫或補斷言（S150-05 驗餘額 97,123、持股 79 股、本金 2,877；S150-20 驗 132 股、4,806 元；S150-21 刪除後補上收盤價再執行並重讀持股）；另補「兩個扣款日順延到同一天各記一筆」。
- **rule**: NONE
- **後續**: S150-23 只驗總覽的收入、支出、結餘與預算剩餘，收支趨勢與支出分類圖沿用 v1.3.0 的買賣排除邏輯，未另寫定期定額專屬測試。

## §4 — 既有測試 S130-10 被刪掉兩個斷言（既存自 v1.3.0 的測試，本版誤刪）

- **time**: 2026-12-14T16:40:00+08:00
- **commit**: `bc9ebfc`
- **files**: `backend/tests/api/test_transactions.py`
- **問題**: task-003 的 commit 把 `test_s130_10_list_returns_trade_summary_and_filter_by_trade` 結尾的兩個斷言（非買賣列的 `trade` 為 null、單筆查詢的買入摘要）刪掉了。掃描 AD-031。
- **根因**: 沙箱寫的新測試引用了未定義的變數，驗收時修 lint 錯誤改寫了那一段，連帶把緊鄰的既有斷言一起移除，沒有對照 `git diff` 確認只動到新增的測試。
- **修正**: 兩個斷言加回原位。
- **rule**: NONE
- **後續**: 無。

## §5 — 定期定額出錯可能連帶 rollback 收盤價或固定收支

- **time**: 2026-12-14T16:40:00+08:00
- **commit**: `bc9ebfc`
- **files**: `backend/app/api/v1/internal.py`
- **問題**: 兩個內部觸發點把原本的工作（收盤價快照、固定收支）和定期定額放在同一個交易裡。定期定額在 savepoint 以外的地方出錯時，整個請求 rollback：收盤價沒存到，當天會被當成休市、扣款日順延。掃描 AD-028。
- **根因**: 沿用「endpoint 結束才由 `get_db()` commit」的既有寫法，新增第二段工作時沒有重新檢查失敗時的影響範圍。
- **修正**: 原本的工作做完先 `commit`，再跑定期定額。
- **rule**: NONE
- **後續**: 測試環境的資料庫連線不會真的 rollback，這條沒有自動化測試，靠讀程式確認。

## §6 — 恢復暫停時沒有檢查扣款帳戶

- **time**: 2026-12-14T16:40:00+08:00
- **commit**: `bc9ebfc`
- **files**: `backend/app/api/v1/dca_rules.py`、`backend/tests/api/test_dca_rules.py`
- **問題**: 刪帳戶時規則會被暫停，但恢復時不檢查帳戶還在不在，規則會變成「啟用中、帳戶已刪除」：永遠不產生，清單卻照樣顯示下一個扣款日。掃描 AD-029。
- **根因**: 規格只寫了「帳戶已刪除時不產生」，沒有寫恢復這條路徑；實作照固定收支的恢復邏輯搬過來，固定收支同樣沒有這個檢查。
- **修正**: 恢復時帳戶已刪除或不是新台幣帳戶回 422「扣款帳戶已刪除或不是新台幣帳戶，請先改選扣款帳戶」；同一次請求改選可用帳戶則可以恢復（進度依 §1 推到前一天）。新增測試 `test_s150_19_resume_is_rejected_when_account_was_deleted`。
- **rule**: NONE
- **後續**: 無。

## §7 — 定期定額清單的暫停、恢復、刪除失敗沒有任何回饋

- **time**: 2026-12-14T16:40:00+08:00
- **commit**: `bc9ebfc`
- **files**: `frontend/src/components/recurring/DcaRuleList.tsx`、`frontend/src/components/recurring/DcaRuleList.test.tsx`、`frontend/src/app/recurring/page.tsx`
- **問題**: 三個操作的錯誤都被空的 `catch` 吞掉，刪除失敗時確認對話框照樣關閉，成功時也沒有提示；用螢幕閱讀器操作時分不出成功或失敗。另外刪除中確認鈕沒有停用、三顆相鄰按鈕間距只有 4px、暫停的列整列降透明度讓文字對比不足、「新增定期定額」按鈕不在定期定額區塊內（依標題跳到該區塊時找不到）。
- **根因**: task-004 的驗收條目只列了「按鈕名稱帶代號」與「呼叫 API」，沒有列失敗路徑；實作時以「清單會保留原資料」當理由略過錯誤處理。
- **修正**: 成功與失敗都用既有的 `useToast`（提示區有 `aria-live`）；失敗時顯示後端的錯誤訊息，刪除失敗不關對話框；確認鈕加 `confirming`；按鈕間距改 `gap-2`；拿掉整列透明度（保留「已暫停」文字）；新增按鈕移到「定期定額」標題旁。補三個測試。
- **rule**: FE-029
- **後續**: 無。

## §8 — 沙箱產生的測試查不到資料、引用不存在的欄位

- **time**: 2026-12-14T14:30:00+08:00
- **commit**: `e395dd5` / `0c10bca`
- **files**: `backend/tests/services/test_dca_service.py`、`backend/tests/api/test_asset_trades.py`、`backend/tests/api/test_transactions.py`
- **問題**: 測試用 `db.get(Model, uuid)` 以業務 UUID 查主鍵（主鍵是內部流水號）而查不到資料；另有測試引用回應裡不存在的 `recurring_rule_uid` 欄位與未定義的變數。
- **根因**: 實作者在不能連資料庫、不能執行測試的環境撰寫，無法看到紅綠；任務說明也沒有寫明「主鍵與對外 UUID 是兩個欄位」這個專案慣例。
- **修正**: 改用 `select(...).where(Model.<名稱>_uid == ...)`；斷言改以 `is_estimated` 判斷。之後交辦的任務說明都加上這條注意事項。
- **rule**: NONE
- **後續**: 無。

## §9 — main 的相依套件稽核因 filelock 新漏洞失敗（既存自 v1.4.1）

- **time**: 2026-12-14T15:50:00+08:00
- **commit**: `356f58c`
- **files**: `backend/uv.lock`
- **問題**: 2026-12-13 起 CI 的 dependency-audit 因 filelock 4.2.4 的新 CVE 失敗，`publish-images` 被跳過，新版映像建不出來。
- **根因**: filelock 只經開發工具（pip-audit）引入、不進正式映像；漏洞公告在上次升版之後才發布。
- **修正**: filelock 升到 4.3.3；本機照 CI 的步驟跑 pip 與 npm 的稽核 gate 都通過。
- **rule**: NONE
- **後續**: 無。

## §10 — 定期定額清單的日期顯示自組字串、表單錯誤沒有移動焦點

- **time**: 2026-12-14T17:05:00+08:00
- **commit**: `91796ef`
- **files**: `frontend/src/components/recurring/DcaRuleList.tsx`、`frontend/src/components/recurring/DcaRuleFormDialog.tsx`、`frontend/e2e/dca-rules.spec.ts`
- **問題**: 「下一個扣款日」用元件內的 `displayDate` 把 `YYYY-MM-DD` 拆開重組，沒有經過 `utils/datetime.ts`；表單送出被擋下時只顯示錯誤，焦點留在送出鈕；標的與扣款日欄位沒有關閉自動填入與拼字檢查。來源：收尾時依介面準則的檢查。
- **根因**: 與 v1.4.0 §1 同類：純日期字串看起來不需要時區處理，就在元件內自組；task-004 的驗收沒有列「錯誤時焦點位置」。
- **修正**: 日期改用 `formatDate`（顯示 `2027/01/15`）；送出被擋時把焦點移到第一個有問題的欄位；欄位補 `name`、`autoComplete="off"`、`spellCheck={false}`。
- **rule**: FE-040
- **後續**: 無。

> 同類追蹤：見 v1.4.0/fixed.md §1

## §11 — 定期定額估算金額與實際扣款差距偏大

- **time**: 2026-12-23T17:30:00+08:00
- **commit**: 分支 `fix/dca-average-price` 併入 main 的合併 commit
- **files**: `backend/app/clients/stock_average_client.py`、`backend/app/services/dca_service.py`、`backend/app/utils/dca.py`、`backend/app/api/v1/internal.py`、`frontend/src/components/recurring/DcaRuleFormDialog.tsx`、`docs/Arch/adr/0010-dca-recurring-rules.md`
- **問題**: 自動產生的買入金額和券商交割金額有明顯差距。
- **根因**: 券商在盤中成交，收盤價不代表成交價；另外券商的價金是無條件捨去，程式用四捨五入。設計時沒有拿既有的交割資料回測估算公式。
- **修正**: 1. 改用當日成交均價，查不到才退回收盤價。2. 價金無條件捨去。3. 收盤後觸發時均價未公布就留到凌晨補記。
- **rule**: NONE
- **後續**: 上櫃標的沒有均價來源，仍用收盤價。
