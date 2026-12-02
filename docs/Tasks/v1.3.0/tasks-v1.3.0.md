# Tasks v1.3.0

> 狀態：已完成（12/12；2026-12-02 合併進 main。部署後的驗證、手測與舊資料轉換見「收口清單」）　盲點掃描：見 §盲點（無需使用者決議的缺口，皆採保守預設）

| # | 標題 | 狀態 | 並行 | 依賴 | 影響檔案 | worker |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | 成交紀錄資料模型、migration 與買入／賣出／刪除規則（後端核心） | done | — | — | `backend/app/models/asset_trade.py`、`backend/app/models/transaction.py`、`backend/app/models/__init__.py`、`backend/alembic/versions/{rev}_add_asset_trades.py` … | worker-A（opus） |
| 002 | /asset-trades API：買入、賣出、清單、已實現損益合計、刪除（後端） | done | ✓ | 001 | `backend/app/api/v1/asset_trades.py`、`backend/app/api/v1/__init__.py`、`backend/app/schemas/asset_trade.py`、`backend/tests/api/test_asset_trades.py` … | worker-B（sonnet） |
| 003 | 統計排除買賣、交易 API 回傳買賣摘要並擋下對買賣列的修改（後端） | done | ✓ | 001 | `backend/app/services/dashboard_service.py`、`backend/app/repositories/transaction_repository.py`、`backend/app/schemas/transaction.py`、`backend/app/api/v1/transactions.py` … | worker-C（sonnet） |
| 004 | 舊股票收支轉成買賣的轉換工具（後端） | done | ✓ | 001 | `backend/app/scripts/__init__.py`、`backend/app/scripts/convert_legacy_trades.py`、`backend/tests/scripts/__init__.py`、`backend/tests/scripts/test_convert_legacy_trades.py` | worker-D（sonnet） |
| 005 | 資產頁買入與賣出表單（前端） | done | ✓ | 002 | `frontend/src/lib/api/assetTradesApi.ts`、`frontend/src/lib/api/assetTradesApi.test.ts`、`frontend/src/components/assets/TradeFormDialog.tsx`、`frontend/src/components/assets/TradeFormDialog.test.tsx` … | worker-E（sonnet） |
| 006 | 已實現損益區、成交紀錄刪除與刪除持股（前端） | done | — | 005 | `frontend/src/components/assets/RealizedGainsSection.tsx`、`frontend/src/components/assets/RealizedGainsSection.test.tsx`、`frontend/src/components/assets/TradeHistoryList.tsx`、`frontend/src/components/assets/TradeHistoryList.test.tsx` … | worker-F（sonnet） |
| 007 | 交易清單、總覽最近交易與篩選顯示買賣列（前端） | done | ✓ | 003 | `frontend/src/lib/api/transactionsApi.ts`、`frontend/src/components/TransactionList.tsx`、`frontend/src/components/TransactionList.test.tsx`、`frontend/src/app/transactions/page.tsx` … | worker-H（sonnet） |
| 008 | 買賣流程 e2e（route mock，不碰 DB） | done | — | 006、007 | `frontend/e2e/asset-trades.spec.ts` | worker-J（sonnet） |
| 009 | iOS 交易類型容錯解碼與交易清單顯示買賣列 | done | ✓ | 003 | `ios/ExpenseTracker/Core/Logic/TransactionKind.swift`、`ios/Tests/LogicTests/TransactionKindTests.swift`、`ios/ExpenseTracker/Core/Models.swift`、`ios/ExpenseTracker/Core/OfflineStore.swift` … | worker-G（opus） |
| 010 | iOS 資產頁買入、賣出、已實現損益與刪除最近一筆成交 | done | — | 002、009 | `ios/ExpenseTracker/Core/Logic/TradeInput.swift`、`ios/Tests/LogicTests/TradeInputTests.swift`、`ios/ExpenseTracker/Core/Models.swift`、`ios/ExpenseTracker/Features/More/AssetsView.swift` … | worker-I（opus） |
| 011 | ADR-0009、CHANGELOG 與版號 | done | — | 001、002、003、004、005、006、007、008、009、010、012 | `docs/Arch/adr/0009-asset-trades.md`、`CHANGELOG.md`、`frontend/package.json`、`frontend/package-lock.json` … | worker-K（sonnet） |
| 012 | 成交日期不得早於該持股最近一筆、新代號買入加鎖（後端）（propose 變更紀錄 2026-12-02） | done | — | 002 | `backend/app/services/asset_trade_service.py`、`backend/app/repositories/asset_trade_repository.py`、`backend/tests/services/test_asset_trade_service.py` | worker-A（opus） |

- [x] task-001
- [x] task-002
- [x] task-003
- [x] task-004
- [x] task-005
- [x] task-006
- [x] task-007
- [x] task-008
- [x] task-009
- [x] task-010
- [x] task-011
- [x] task-012

**執行順序**：001 → 002 → 012 → {003、004} → {005（等 002）、007（等 003）、009（等 003）並行} → 006（等 005）、010（等 002、009）→ 008（等 006、007）→ 011。預估合計 48 人力小時。

## 收口清單（task 全部 done 後，下列手動驗收完成才算發版）

- [x] `/harness-scan` 無 🔴，指出的修正併入並記 `fixed.md`（`scan-261202131946`：AD-021/022/023、R-FE-006 已修，fixed §9~§13；🔵 AD-024~026、PROJ-001 未修，留待後續版本）
- [x] 推分支後 GitHub Actions：`ci.yml` 全綠、`ios-build.yml` 編譯 App 成功（推送需使用者同意）（2026-12-02 `e4ca7cc`：ios-build run 46822256100 成功；ci run 46822252281 除 secret-scan 外全綠，secret-scan 唯一命中為 main 既有提交 `878b54d` 的 `config.py:24`（手動觸發才掃全歷史，同 v1.2.0 的誤判），本分支提交無命中）
- [x] 以正式庫備份的副本演練 migration（upgrade 成功、既有交易筆數與帳戶餘額不變）（2026-12-02 臨時容器還原當下匯出的副本：`c440c5f7cd9c → 4eaaa447dbbb` 成功，交易／帳戶／持股的筆數、合計與內容雜湊皆不變；downgrade 再 upgrade 成功；同副本演練舊資料轉換，發現並修正 fixed §14）
- [ ] **上線順序**（ADR-0009）：① 部署後端與網頁（部署前備份正式庫）→ ② 使用者裝好 iOS 1.3.0 → ③ 才開始記買賣（① 已完成：2026-12-02 14:44 部署 `sha-fc8398d`，部署前備份正式庫，migration 升到 `4eaaa447dbbb`，既有資料指紋不變；② 使用者選擇先自行手測 iOS 1.3.0 再更新家人手機；③ 使用者確認自己的帳號不在舊版 App 上使用，舊資料已先轉換，其他帳號仍待 iOS 更新後才記買賣）
- [x] 部署後對正式站執行 `frontend/e2e/asset-trades.spec.ts`（route mock，不寫入正式庫）（2026-12-02：首次 3/10，皆為 spec 的 `field()` 選擇器錯誤，修正後 10/10，fixed §15；回歸 `transactions-load-more` 8/8、`dashboard-chart-layout` 5/5）
- [ ] iOS 實機手測：S130-21、S130-23（task-010）
- [x] 舊資料轉換（S130-24）：iOS 新版裝好後，備份正式庫 → 使用者提供或確認對照檔（內容見維運紀錄，不入 repo）→ dry-run 給使用者看 → `--apply` → 確認帳戶餘額不變、已實現損益符合維運紀錄的預期值（2026-12-02 使用者確認 dry-run 後套用 4 筆，轉換前另備份正式庫；餘額、持股不變，結果與副本演練一致）
- [x] `/harness-reflect`（minor 版必跑）（`reflect-report-261202143149`：16 個候選，前份 13 個延續、本期新增 3 個）
- [ ] `/harness-reflect` 候選由使用者決議（reflect-report-261201152142 與 261202143149）

## 盲點

propose 沒寫明、拆解時採保守預設（不多動資料、不改既有行為）的邊界，全部寫進對應 task 的目標與 Acceptance：

- **成交日期不能晚於今天**（001）：避免誤填未來日期；今天以 API_TZ 計。
- **買賣列沒有分類**（001、003）：分類欄為 NULL，自然不進分類統計；描述固定「買入／賣出 名稱 數量單位」。
- **刪除的不可還原情況**（001）：持股被手動改過數量、還原後會變負 → 409；帳戶已刪除 → 409；持股是被手動刪除（不是賣光移除）→ 409。都不動任何資料。
- **持股沒有本金**（001、006）：正式庫目前 0 筆；賣出時成本與損益為空，損益區顯示「—」且不計入合計。
- **賣出後的單位**（001）：原本以「張」記、賣出後不足整張 → 改以「股」表示，數量不變。
- **買入時同名持股已被移除**（001）：開新持股，與現行「新增持股」規則相同。
- **損益月份**（002）：依成交日期在 API_TZ 的月份；年度選單 = 有賣出紀錄的年度 + 今年。
- **migration downgrade**（001）：已有 `trade` 列時 downgrade 會因約束失敗，屬預期，不刪資料；round-trip 測試在無 `trade` 列時執行。
- **舊版 iOS**：只有出現 `trade` 列後才會壞，migration 本身不建立 `trade` 列，所以部署後端不影響舊 App（見收口上線順序）。
- **轉換對照檔不進 repo**（004）：內含正式資料的 uid，收口時在本機產生、用完即刪。
- **規則檔位置**：`harness-engineering-services/` 已 gitignore，不在 worktree；worker 以主 checkout 的絕對路徑讀取規則。
