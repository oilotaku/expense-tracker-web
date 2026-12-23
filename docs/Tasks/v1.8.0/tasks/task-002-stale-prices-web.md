---
id: task-002
title: 網頁含舊價時自動重查與提示（總覽淨資產卡、資產頁）
status: pending
parallel: true
depends_on: []
affected_files:
  - frontend/src/lib/api/assetsApi.ts
  - frontend/src/hooks/useNetWorthAutoRefresh.ts
  - frontend/src/hooks/useNetWorthAutoRefresh.test.tsx
  - frontend/src/components/dashboard/NetWorthCard.tsx
  - frontend/src/components/dashboard/NetWorthCard.test.tsx
  - frontend/src/components/common/PriceFreshnessNote.tsx
  - frontend/src/app/dashboard/page.tsx
  - frontend/src/app/dashboard/page.test.tsx
  - frontend/src/app/assets/page.tsx
  - frontend/src/app/assets/page.test.tsx
estimated_hours: 5
rules: [rules/10-frontend/*.md, docs/Rules/01-money-format.md]
---
## 目標

總覽的淨資產卡與資產頁拿到「含舊價」的淨資產結果時先顯示，之後自動換成新價
（規格 `propose-v1.8.0.md`；實作邊界見 `tasks-v1.8.0.md § 盲點` 9）。後端由 task-001 並行實作，本 task 只依下列契約，不等後端。

- **API 契約**：`GET /api/v1/net-worth` 的 `data` 多 `prices_stale: boolean`、`prices_as_of: string | null`（ISO 8601 UTC）。
  `NetWorthResponse` 型別加這兩個欄位並標為可省略；沒帶時視為不含舊價。
- **自動重查**：`prices_stale` 為 true 時 2 秒後 `refetch`；結果仍是舊價就再等 2 秒，最多重查 3 次。
  拿到不含舊價的結果、或元件重新掛載時次數歸零。元件卸載時清掉計時器。查詢失敗（含 424）不觸發自動重查，沿用既有錯誤顯示。
- **提示**：等待重查期間在淨資產數字旁顯示「報價更新中」，以 `aria-live="polite"` 讓讀屏唸出；
  3 次後仍是舊價改顯示「報價時間：12/23 14:05」（`prices_as_of` 轉成使用者時區，用 `utils/datetime.ts` 既有函式，不在元件內自組日期字串）。
  不含舊價時兩者都不顯示。
- **不閃爍**：重查期間照常顯示上一次的數字，不出現載入中的骨架畫面（只在第一次載入用 `isLoading`）。
- **兩處共用**：總覽（`dashboard/page.tsx` → `NetWorthCard`）與資產頁（`assets/page.tsx`，提示放頁面標題區）用同一個 hook 與同一個提示元件。
- 不新增套件；樣式用既有 Tailwind token，深色模式可讀。

## 測試（先寫、先看它失敗；名稱含情境編號；用 vitest 假計時器，不真的等）

- S180-12：第一次結果 `prices_stale` true → 顯示「報價更新中」→ 前進 2 秒 → 查詢被再呼叫一次；回 `prices_stale` false 後數字換成新值、
  「報價更新中」消失，全程沒有出現骨架畫面
- S180-13：每次都回 `prices_stale` true → 前進 10 秒 → 總共只重查 3 次，之後顯示「報價時間：」加上 `prices_as_of` 的日期時間
- S180-14：資產頁拿到 `prices_stale` true → 前進 2 秒 → 重查；回新價後市值與漲跌幅徽章一起更新
- 邊界：`prices_stale` 欄位不存在 → 不重查、不顯示提示；卸載後計時器不再觸發；查詢回 424 → 不重查

## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style、Testing）
- `rules/00-core/00-overview.md`、`rules/00-core/03-timezone.md`
- `rules/10-frontend/*.md`、`docs/Rules/01-money-format.md`
- `docs/Tasks/v1.8.0/propose-v1.8.0.md`、`docs/Tasks/v1.8.0/tasks-v1.8.0.md § 盲點`

## Acceptance

在 worktree 的 `frontend/` 執行（`/tmp/etw-test/ft.sh <frontend 絕對路徑> "<指令>"`，共用 node_modules）：

1. `npm run lint && npm run typecheck` 全過
2. `npm run test -- --run src/hooks/useNetWorthAutoRefresh.test.tsx src/components/dashboard/NetWorthCard.test.tsx src/app/dashboard/page.test.tsx src/app/assets/page.test.tsx` 全過，測試名稱涵蓋 S180-12～14
3. `npm run test -- --run` 全過（機器負載高時 `TransactionList.test.tsx` 可能逾時，單獨重跑該檔確認）
4. `npm run build` 成功，且 `git status --porcelain` 沒有 build 產生的版控差異
