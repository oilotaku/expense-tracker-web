# Tasks v1.2.0 — expense-tracker-web

> 狀態：已完成（9/9；2026-12-02 合併進 main。部署後的驗證與手測見「收口清單」）　盲點掃描：見 §盲點（無需使用者決議的缺口，皆採保守預設）

- **來源**：`propose-v1.2.0.md`（Approved，使用者 2026-12-01 確認；同日同意拆任務並開工）
- **更新**：2026-12-01
- **格式定義**：`HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`
- **預估**：9 個 task、30 人時當量。檔案上可並行的是 001 / 002 / 003 / 007；實際派工因主機資源有限同時最多 2 個，
  且後端測試共用一個測試庫，001 與 002 不同時跑。
- **跨 area 鏈**：002（後端 API）→ 004（前端串接）→ 006（e2e）。
- **情境對照**：S120-01~06 → 001；S120-07 → 004、006；S120-08 → 002、004、006；S120-09 → 002、004（e2e 未涵蓋）；
  S120-10 → 005、006；S120-11 → 003、006；S120-12 → 003；S120-13 → 008；S120-14/15 → 007。

## 任務清單

| # | 標題 | 狀態 | 並行 | 依賴 | 影響檔案 | worker |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | 週期規則依日期冪等並補產生（後端） | done | ✓ | — | `backend/app/models/recurring_rule.py`、`backend/alembic/versions/{rev}_add_last_generated_date_to_recurring_rules.py`、`backend/app/repositories/recurring_rule_repository.py`、`backend/app/services/recurring_service.py` … | worker-A（opus） |
| 002 | 交易清單帳戶與類型篩選（後端） | done | ✓ | — | `backend/app/schemas/transaction.py`、`backend/app/repositories/transaction_repository.py`、`backend/app/api/v1/transactions.py`、`backend/tests/api/test_transactions.py` | Codex（主代理驗收） |
| 003 | 金額顯示統一 formatMoney 與專案規則 PROJ-001（前端） | done | ✓ | — | `frontend/src/utils/format.ts`、`frontend/src/utils/format.test.ts`、`frontend/src/components/TransactionList.tsx`、`frontend/src/components/TransactionList.test.tsx` … | worker-B（sonnet） |
| 004 | 交易清單載入更多與後端篩選串接（前端） | done | — | 002、003 | `frontend/src/components/TransactionList.tsx`、`frontend/src/components/TransactionList.test.tsx`、`frontend/src/lib/api/transactionsApi.ts` | worker-F（sonnet） |
| 005 | 總覽最近交易的轉帳列分出轉入與轉出（前端） | done | — | 003 | `frontend/src/app/dashboard/page.tsx`、`frontend/src/app/dashboard/page.test.tsx` | worker-D（sonnet） |
| 006 | 交易清單載入更多與篩選、金額格式 e2e | done | — | 004、005 | `frontend/e2e/transactions-load-more.spec.ts` | worker-G（sonnet） |
| 007 | iOS 金額與離線邏輯抽成可測試的純邏輯並補測試 | done | ✓ | — | `ios/Package.swift`、`ios/.gitignore`、`ios/ExpenseTracker/Core/Logic/AmountParsing.swift`、`ios/ExpenseTracker/Core/Logic/RepaymentValidation.swift` … | worker-E（opus） |
| 008 | iOS 已還清負債可改名稱與利率、金額顯示不經浮點數 | done | — | 007 | `ios/ExpenseTracker/Core/Models.swift`、`ios/ExpenseTracker/Features/More/AssetsView.swift`、`ios/ExpenseTracker/Features/Budgets/BudgetsView.swift`、`ios/ExpenseTracker/Features/Dashboard/DashboardView.swift` … | worker-H（opus） |
| 009 | CHANGELOG 與版號對齊 | done | — | 001、002、003、004、005、006、007、008 | `CHANGELOG.md`、`frontend/package.json`、`frontend/package-lock.json`、`backend/pyproject.toml` … | 主代理 |

## 收口清單（task 已 done，下列手動驗收尚未完成，全部完成才算發版）

- [x] `/harness-scan` 指出的修正併入（scan-261201153126：AD-012、AD-013、AD-016、AD-017 → `fixed.md` §3~§6）
- [x] 推分支後 GitHub Actions（2026-12-02）：`ios-build.yml` 編譯 App 成功；`ci.yml` 的測試、掃描與 `ios-logic-test` 全綠，僅 `secret-scan` 失敗——手動觸發會掃完整歷史，命中 2026-09-10 舊提交裡的常數名稱（誤判，非本版引入；推送到 main 時只掃新提交）
- [x] 以正式庫備份的副本演練 migration 與第一次排程，確認產生 0 筆非預期交易（2026-12-01：17 條規則回填 8 條今天、9 條昨天；模擬 35 天每條各 1 筆、當天 0 筆、疑似重複 0 筆；S120-05）
- [x] 部署（2026-12-02 08:47，當天 01:00 排程已成功、部署前已備份）後對正式站執行 `frontend/e2e/transactions-load-more.spec.ts`：首次 6/8，S120-08 兩案是 spec 的選擇器寫錯（`fixed.md` §7），修正後 8/8 全綠（task-006）
- [ ] 部署後隔天 01:00 排程：檢查產生筆數，確認沒有 `recurring_due_dates_skipped_beyond_backfill_window` warning
- [ ] iOS 1.2.4 裝機手測：已還清負債金額欄不能編輯、改名稱儲存成功仍顯示已還清（task-008；S120-13）
- [ ] `/harness-reflect` 13 個候選由使用者決議（reflect-report-261201152142）

## 盲點

propose 沒寫明、拆解時採保守預設（不會多產生交易、不改既有行為）的邊界，全部寫進對應 task 的目標與 Acceptance：

- **新規則的起算日**（001）：`anchor_date` 設在過去的新規則，不回頭產生建立日之前的到期日（與現行行為相同）。
- **暫停再恢復**（001）：暫停期間的到期日不補；刪除帳戶造成的自動暫停同樣適用。
- **外幣帳戶上的負債規則**（001）：照 v1.1.0 fixed §37 跳過，且不前進 `last_generated_date`。
- **別人的 `account_uid`**（002）：回空清單，不回 404，避免洩漏帳戶是否存在。
- **iOS 測試怎麼跑**（007）：純邏輯抽成 SwiftPM 套件，在 Linux 容器就能跑紅綠；App 整體能否編譯仍要靠 GitHub Actions，
  推分支需使用者逐次同意。
- **新台幣小數**（003）：四捨五入到整數（S120-12 已確認）；外幣固定 2 位。
- **版號**（009）：網站與後端對齊 1.2.0；iOS App 版號獨立（本版 1.2.4 build 7）。正式發版的 tag 仍由使用者決定。
