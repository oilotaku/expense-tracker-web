# Tasks v1.8.0

> 狀態：進行中（已完成 0/4）　盲點掃描：見 §盲點

| # | 標題 | 狀態 | 並行 | 依賴 | 影響檔案 | worker |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | 上次成功報價存資料庫、淨資產先回舊值並背景查價、ADR-0012（後端） | pending | 與 002 並行 | — | `backend/app/models/price_quote.py`、`backend/app/services/pricing_service.py`、`backend/app/services/net_worth_service.py`、`backend/app/schemas/net_worth.py` … | — |
| 002 | 網頁含舊價時自動重查與提示（總覽淨資產卡、資產頁） | pending | 與 001 並行 | — | `frontend/src/hooks/useNetWorthAutoRefresh.ts`、`frontend/src/components/dashboard/NetWorthCard.tsx`、`frontend/src/app/assets/page.tsx` … | — |
| 004 | iOS 先顯示舊價、背景更新（手機直抓與伺服器兩種報價來源），版號 1.5.0 | pending | 與 001、002 並行 | — | `ios/ExpenseTracker/Core/Logic/QuoteFreshness.swift`、`ios/ExpenseTracker/Core/QuoteService.swift`、`ios/ExpenseTracker/Features/Dashboard/DashboardView.swift` … | — |
| 003 | e2e（route mock，不碰 DB）、CHANGELOG | pending | — | 001、002、004 | `frontend/e2e/net-worth-stale.spec.ts`、`CHANGELOG.md` | — |

- [ ] task-001
- [ ] task-002
- [ ] task-003
- [ ] task-004

## 盲點

propose 沒寫明、拆解時補上的實作邊界（不擴張範圍；與 propose 牴觸時以 propose 為準）：

1. **資料表存什麼**：新表 `price_quotes`，一個標的一列（`kind` + `symbol` 在未刪除列中唯一），欄位 `price`、`fetched_at`。
   存的值與 Redis 該 key 的值完全相同（美股、基金存的是已換算成 TWD 的單價；貴金屬存現貨價；匯率存 `base:quote` 的匯率），
   所以讀舊值時不需要再換算。`kind` ∈ `stock`／`us_stock`／`fund`／`metal`／`fx`。
2. **新鮮的判定**：Redis 命中，或資料庫那一列的 `fetched_at` 距今不超過該類報價既有的 TTL，都算新鮮（`prices_stale` 不因此變 true）。
   這樣沒有設定 Redis（CACHE-006/007 允許）時不會每次都被當成舊價、讓網頁一直重查。
3. **舊價上限**：`PRICE_STALE_MAX_AGE_SECONDS = 7 * 24 * 3600`，常數放模組頂；剛好 7 天整算可用，超過才不可用。
4. **只有淨資產走「先回舊值」**：`PricingService` 既有的 `get_*` 方法行為不變（`/dashboard/*`、資產買賣等呼叫端不受影響），
   另外提供淨資產用的入口，回傳價格與「是否為舊價、查價時間」。既有方法成功向外部查到價格時也要寫進 `price_quotes`，資料才會累積。
5. **背景工作**：`PricingService` 是整個 app 共用的一個實例（v1.6.0 fixed §1），背景 task 由它持有參考（避免被 GC）、
   以標的為單位 single-flight（CACHE-020）；`aclose()` 時取消並等待未完成的背景 task。背景查價與寫 `price_quotes`
   用自己開的 session（不可沿用請求的 session）。背景查價失敗只記 log，不向外拋。
6. **測試隔離**：測試的 `db` fixture 是「外層交易＋結束 rollback」（BE-081）。`price_quotes` 的讀寫若另開 session 會真的 commit 進測試庫，
   所以存取 `price_quotes` 的元件要能注入（測試時綁在 fixture 的 session 上），並提供「等背景工作跑完」的方法讓測試不靠 sleep。
7. **台股**：非盤中沿用收盤價快照（不算舊價）。盤中批次查價同樣適用先回舊值；沒有可用舊價而即時報價失敗時，既有的「退回最近收盤價快照」保留。
8. **`prices_as_of`**：這次用到的舊價中 `fetched_at` 最小者；沒用到舊價為 `null`。時間一律 UTC 儲存與輸出（`rules/00-core/03-timezone.md`）。
9. **網頁**：重查用 RTK Query 的 `refetch`，判斷載入中只看 `isLoading`（第一次）不看 `isFetching`，才不會跳回骨架畫面。
   重查次數在「拿到不含舊價的結果」或元件重新掛載時歸零。新欄位在型別上標為可省略（舊後端或 route mock 沒帶時視為不含舊價）。
   資產頁的提示放在頁面標題區，文字與總覽相同。
10. **版號**：開發版號 v1.8.0 只用在規格資料夾與分支名；`frontend/package.json`、`backend/pyproject.toml` 的版本與 CHANGELOG 的版本標題
    在發版時由使用者決定（v1.7.0 尚未併入 main）。本版 CHANGELOG 先寫在 `[Unreleased]`。
11. **資料遷移**：只新增一張空表，不回填；上線後第一次查價照舊要等外部來源，之後才有舊值可用。
12. **iOS（2026-12-23 變更紀錄追加）**：能不能先用舊價的判斷（新鮮／可先用／不可用，含 7 天邊界）抽成只依賴 Foundation 的純邏輯放
    `ios/ExpenseTracker/Core/Logic/`，才能在 Linux 容器跑 `swift test`；`QuoteService` 與 SwiftUI 畫面在這台機器無法編譯，
    靠推分支後的 `ios-build.yml` 驗證。iOS 的舊價存在既有的 `UserDefaults` 報價快取，不需要新的儲存。
    伺服器回應的新欄位在 iOS 的 `NetWorth` 型別標為可省略（舊後端沒帶時視為不含舊價）。
