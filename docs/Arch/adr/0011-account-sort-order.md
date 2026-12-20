# ADR-0011：帳戶自訂順序

- **狀態**：Accepted（v1.6.0 實作；決策來源 `docs/Tasks/v1.6.0/propose-v1.6.0.md` 與 task-001）
- **日期**：2026-12-19
- **決策者**：使用者確認 v1.6.0 範圍；本文件由 agent 代筆

## 背景（Context）

- 帳戶原本固定依建立時間排序，常用帳戶可能排在後面；使用者要在 iOS 與網頁拖移調整順序，且兩邊一致、套用到所有帳戶清單。
- 舊版 iOS 不會更新，`GET /api/v1/accounts` 既有欄位與格式不能改。
- 帳戶在註冊時由 DB trigger 種入預設帳戶（不經應用程式）。

## 決策（Decision）

- **存在 `accounts.sort_order`**（INTEGER NOT NULL，server_default 0）：小的在前；讀取一律 `ORDER BY sort_order, created_at, uid`。
  migration 以 `row_number() OVER (PARTITION BY user_uid ORDER BY created_at, uid) - 1` 回填，上線當下順序不變。
- **新帳戶排最後**：建立時取該使用者（含已刪除）帳戶的最大值 + 1。trigger 種入的預設帳戶走預設值 0，同值時依建立時間與 uid。
- **刪除不重排**：留下空號，其餘帳戶相對順序不變。
- **整批送出完整順序**：`PUT /api/v1/accounts/order`，body `{"account_uids": [...]}`，必須恰好是自己所有未刪除帳戶各一次；
  寫入值為清單位置（0 起算）。成功回傳與 `GET /accounts` 相同格式的新順序清單。
- **不符一律 422**：重複、缺漏、多出、已刪除、別人的或不存在的 uid 都回 422「帳戶清單已變更，請重新整理後再排序」，不寫入；
  不回 404，避免洩漏別人帳戶是否存在，也讓「另一台裝置剛新增／刪除帳戶」與其他不符情況用同一種處理（畫面重新載入再排）。
- **併發**：同一交易內先 `SELECT … FOR UPDATE` 鎖住自己的未刪除帳戶再比對與寫入；兩台裝置同時排序依鎖的先後，後送出者為準。
- **回應欄位**：`AccountResponse` 新增 `sort_order`；既有欄位不變，舊版用戶端忽略新欄位即可。
- **migration downgrade**：依 DB-033 / DB-036 不 DROP，改名為 `_deprecated_2026-12-19_sort_order`。

## 拒絕方案（Rejected Alternatives）

- **只送單一帳戶的新位置（from/to）**：兩台裝置先後操作時，位置是相對於各自看到的舊清單，容易錯位且難以偵測。
- **順序存在手機或瀏覽器本機**：iOS 與網頁會不一致，換裝置就消失，不符「兩邊共用」。
- **用浮點數或字串做插入排序鍵**：帳戶數量很少，整批重寫成本可忽略，不需要為了單筆移動最佳化。
