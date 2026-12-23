# ADR-0012：淨資產報價先回舊值、背景更新

- **狀態**：Accepted（v1.8.0 實作；決策來源 `docs/Tasks/v1.8.0/propose-v1.8.0.md` 與 task-001）
- **日期**：2026-12-23
- **決策者**：使用者確認 v1.8.0 範圍（「先回舊值、背景更新」、舊值最久 7 天）；本文件由 agent 代筆

## 背景（Context）

- 報價快取只留 90 秒（台股、美股）到 10 分鐘（基金），隔一陣子再開總覽或資產頁幾乎每次都要現場向證交所、Yahoo、鉅亨網等來源查價；
  正式機實測 `GET /api/v1/net-worth` 冷查詢 1.0～2.4 秒，是總覽頁最慢的一塊。
- 快取規則 CACHE-013：純加速快取 TTL 60–600 秒，超過 1 小時的資料不能只放 Redis。
- `PricingService` 是整個 app 共用的一個實例（v1.6.0 fixed §1），後端是單一行程、單一使用者規模。

## 決策（Decision）

- **先回舊值、背景更新，只用在淨資產**：`NetWorthService` 在 `allow_stale_prices()` 範圍內查價。範圍內 Redis 過期時依序判斷：
  1. Redis 命中 → 新鮮。
  2. `price_quotes` 那一列的 `fetched_at` 距今不超過該類報價既有的 TTL → 新鮮（沒有設定 Redis 時不會每次都被當成舊價）。
  3. 距今不超過 7 天（`PRICE_STALE_MAX_AGE_SECONDS`，剛好 7 天整可用）→ 回舊價、記為舊價、啟動背景查價。
  4. 沒有紀錄或超過 7 天 → 照舊等外部來源；失敗照舊 424（台股另有退回最近收盤價快照，→ ADR-0007）。

  範圍外的呼叫端（`/dashboard/*`、資產買賣、預算）不讀 `price_quotes`，行為不變。
- **舊值存 PostgreSQL 的 `price_quotes`**：一個標的一列（未刪除列中 `kind` + `symbol` 唯一），欄位 `price`、`fetched_at`，不是歷史紀錄。
  `kind` ∈ `stock`／`us_stock`／`fund`／`metal`／`fx`；`price` 與 Redis 該 key 的值相同（美股、基金是已換算成 TWD 的單價，
  貴金屬是現貨價，匯率的 `symbol` 為 `USD:TWD` 這種格式），讀舊值時不需要再換算。只新增空表，不回填。
- **寫入**：每次成功向外部來源查到價格（既有 `get_*` 方法、批次台股、背景查價）都覆寫該標的那一列，`fetched_at` 為當下 UTC。
  寫入或讀取 `price_quotes` 失敗只記 log，不讓查價失敗。向外部來源查價途中需要的匯率一律取新鮮的，不拿舊匯率算出「新價」。
- **背景工作跑在同一個行程內**：`asyncio` task，由 `PricingService` 持有參考；以標的為單位 single-flight（CACHE-020 單行程作法），
  舊價過期的多檔台股合併成一次批次查詢。成功後寫回 Redis 與 `price_quotes`；失敗只記 log，舊值照用，下一次請求再試。
  `aclose()`（app 關閉時）取消並等待未完成的 task。
- **背景工作用自己的資料庫 session**：`PricingService` 拿的是「開新 session」的方法（正式環境為 `AsyncSessionLocal`），不沿用請求的 session；
  測試注入綁在測試交易上的 session，並用 `wait_for_refreshes()` 等背景工作結束，不靠 sleep。
- **回應欄位**：`NetWorthResponse` 新增 `prices_stale`（這次有沒有用到舊價）與 `prices_as_of`（用到的舊價中最舊那一筆的查價時間，
  沒用到為 `null`）；既有欄位不變，舊版用戶端忽略新欄位即可。
- **台股非盤中不變**：沿用收盤價快照（ADR-0007），不算舊價，也不讀 `price_quotes`。
- **migration downgrade**：依 DB-033 / DB-036 不刪資料表，只移除索引；`upgrade` 用 `if_not_exists`，round-trip 可通過。

## 拒絕方案（Rejected Alternatives）

- **定時預熱（排程定期查價）**：沒人用的時候也持續打外部來源，容易碰到來源限速，而且要多維護一個排程。
- **把 Redis TTL 拉長到 7 天**：違反 CACHE-013（超過 1 小時的資料不能只放 Redis），Redis 重啟或沒設定時舊值就沒了，也分不出新鮮與過期。
- **獨立的背景工作行程或佇列**：單一使用者規模不需要，多一個容器與部署步驟；行程內 task 加 single-flight 已足夠。
- **所有呼叫端都先回舊值**：`/dashboard/*` 用的匯率快取 12 小時，很少冷查詢；資產買賣要當下的價格，不適合用舊價。

## 後果（Consequences）

- 每個標的 7 天內成功查過價時，`/net-worth` 不等任何外部來源就回應；顯示的可能是最久 7 天前的價格，由網頁依 `prices_stale` 自動重查換成新價。
- 上線後第一次查價照舊要等外部來源（空表），之後才有舊值可用。
- 後端重啟時進行中的背景查價會被取消，不補跑；下一次請求再觸發。
- 之後若改成多個後端行程，single-flight 只在各自行程內有效（最壞情況是同一標的被各行程各查一次）。
