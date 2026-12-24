# Tasks v1.6.0

> 狀態：已完成（task 4/4；2026-12-20 已合併並部署；`/harness-scan`、`/harness-reflect` 未跑；iOS 實機走查 S160-14～18、S160-20 未做，見收口清單）

| # | 標題 | 狀態 | 並行 | 依賴 | 影響檔案 | worker |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | 帳戶排序欄位、migration、更新順序 API、ADR-0011（後端） | done | — | — | `backend/alembic/versions/2026_12_19_1200-add_account_sort_order.py`、`backend/app/models/account.py`、`backend/app/repositories/account_repository.py`、`backend/app/api/v1/accounts.py` … | 主 session |
| 002 | 網頁帳戶頁排序模式（拖移＋上移／下移） | done | 與 003 並行 | 001 | `frontend/src/lib/api/accountsApi.ts`、`frontend/src/app/accounts/page.tsx`、`frontend/src/components/accounts/AccountReorderList.tsx` … | 子代理（主 session 驗收） |
| 003 | iOS 帳戶管理排序模式 | done | 與 002 並行 | 001 | `ios/ExpenseTracker/Core/Logic/AccountReorder.swift`、`ios/ExpenseTracker/Features/More/MoreView.swift`、`ios/ExpenseTracker/Core/AppState.swift` … | 主 session |
| 004 | 帳戶排序 e2e（route mock，不碰 DB）、CHANGELOG 與版號 | done | — | 002、003 | `frontend/e2e/account-order.spec.ts`、`CHANGELOG.md`、`frontend/package.json`、`backend/pyproject.toml` | 主 session |

- [x] task-001
- [x] task-002
- [x] task-003
- [x] task-004

001 先做（API 契約定案）；002、003 檔案不重疊可並行；004 收尾。

## 盲點

盲點掃描：propose 未明寫、拆解時採用的保守預設（不改 scope，只補實作邊界；記錄於 ADR-0011）：

1. **順序存在 `accounts.sort_order`**（INTEGER NOT NULL，server_default 0）；migration 以 `row_number() over (partition by user_uid order by created_at) - 1` 回填未刪除與已刪除帳戶，上線當下順序不變。讀取一律 `order_by(sort_order, created_at)`。
2. **新帳戶 `sort_order` = 該使用者現有最大值 + 1**（含已刪除帳戶也無妨，只要排在最後）；同時建立兩個帳戶撞號時以 `created_at` 決定先後，不另加唯一鍵。
3. **更新 API**：`PUT /api/v1/accounts/order`，body `{"account_uids": [...]}`，必須恰好是自己所有未刪除帳戶各一次；否則一律 422（含別人的或不存在的 uid，不回 404，避免洩漏存在性，也與「組成不符」同一種處理）。成功回 200 與新順序的帳戶清單（同 `GET /accounts` 格式）。實作時先 `SELECT … FOR UPDATE` 鎖住自己的帳戶列再比對與寫入。
4. **刪除帳戶不重排號碼**：留下空號，相對順序不變。
5. **網頁排序模式內停用新增／編輯／刪除**，避免模式中帳戶組成改變。
6. **iOS 排序成功後**：以 API 回應直接更新 `state.accounts`，並讓 `GET /accounts` 的離線快取改存新順序（S160-18）。
7. **已知限制**：排序模式中另一台裝置改了帳戶名稱或顏色，送出成功後畫面以回應為準，不另提示。

## 情境對照

| 情境 | 後端測試 | 前端單元／元件測試 | e2e | iOS 邏輯測試 | 手動 |
| --- | --- | --- | --- | --- | --- |
| S160-01 既有順序不變 | task-001（migration 回填＋未排序時依建立時間） | | | | |
| S160-02 新帳戶排最後 | task-001 | | | | |
| S160-03 刪除不影響其他 | task-001 | | | | |
| S160-04 各處一致 | task-001（`/accounts`、`/net-worth`） | task-002（帳戶選單照 API 順序，不在前端重排） | | | |
| S160-05 排序成功 | task-001 | | | | |
| S160-06 帳戶數量對不上 | task-001 | | | | |
| S160-07 另一台裝置剛新增帳戶 | task-001 | | | | |
| S160-08 含別人的帳戶 | task-001 | | | | |
| S160-09 不影響別人 | task-001 | | | | |
| S160-10 拖移並儲存 | | task-002 | task-004 | | |
| S160-11 上移／下移按鈕 | | task-002 | task-004 | | |
| S160-12 取消 | | task-002 | task-004 | | |
| S160-13 儲存失敗 | | task-002 | task-004 | | |
| S160-14 iOS 拖移並完成 | | | | task-003（移動結果） | 手動 |
| S160-15 排序模式不能刪 | | | | task-003 | 手動 |
| S160-16 iOS 送出失敗 | | | | task-003 | 手動 |
| S160-17 離線不能排 | | | | task-003 | 手動 |
| S160-18 離線顯示新順序 | | | | task-003 | 手動 |
| S160-19 舊版 App 相容 | task-001（`GET /accounts` 既有欄位不變） | | | | |
| S160-20 實機走查 | | | | | 手動 |

## 收口清單

- [x] 上線前備份正式庫 `_db-backups/expense-tracker-web-db-1/manual/pre-v1.6.0-20261219.dump`，在臨時 postgres 容器還原副本演練 migration：30 個帳戶回填後順序雜湊與上線前相同、號碼不重複
- [x] 部署後在正式站對 `account-order.spec.ts` 跑 e2e（route mock；部署前已對本機 build 跑過 8/8）——2026-12-20 正式站 8/8
- [x] iOS 編譯（ios-build）——1.4.0 build 9
- [ ] 裝到 LiveContainer 後走 S160-14～18、S160-20（實機走查，尚未進行）
