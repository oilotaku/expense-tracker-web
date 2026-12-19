---
id: task-002
title: 網頁帳戶頁排序模式（拖移＋上移／下移）
status: pending
parallel: true
depends_on: [task-001]
affected_files:
  - frontend/src/lib/api/accountsApi.ts
  - frontend/src/lib/api/accountsApi.test.ts
  - frontend/src/app/accounts/page.tsx
  - frontend/src/app/accounts/page.test.tsx
  - frontend/src/components/accounts/AccountReorderList.tsx
  - frontend/src/components/accounts/AccountReorderList.test.tsx
estimated_hours: 5
rules: [rules/10-frontend/02-api-and-state.md, rules/10-frontend/05-components.md, rules/10-frontend/06-rwd.md]
---
## 目標

帳戶頁（`/accounts`）加排序模式（規格 `propose-v1.6.0.md` In Scope「網頁拖移」；盲點 5）。

- `accountsApi.ts`：新增 mutation `reorderAccounts({ account_uids })` → `PUT /accounts/order`；成功後以回應更新 `getAccounts` 快取（或 invalidate 帳戶與淨資產相關 tag），讓首頁與各表單選單同步。
- 帳戶 `sort_order` 欄位加進型別（選填即可）；**前端任何帳戶清單不自行排序**，一律照 API 順序（S160-04）。
- 卡片區上方「調整順序」按鈕（帳戶少於 2 個時不顯示）。按下進入排序模式：
  - 新元件 `AccountReorderList`：單欄清單，每列顯示圖示、名稱、幣別、拖移把手，以 `motion` 的 `Reorder.Group`/`Reorder.Item` 拖移（不新增套件；觸控可拖）
  - 每列有「上移」「下移」按鈕（第一列無上移、最後一列無下移，或 disabled），`aria-label` 含帳戶名稱；
    移動後以 `aria-live="polite"` 宣告「<名稱>，第 N 個，共 M 個」
  - 「儲存」送出；送出中按鈕 disabled；成功離開排序模式並以新順序顯示卡片
  - 「取消」放棄變更、不送出、回到原順序
  - 失敗：回到原順序、離開或停在排序模式皆可，但要顯示錯誤（沿用頁面既有錯誤／toast 樣式）；422 文案用後端訊息
  - 排序模式中隱藏新增帳戶按鈕與卡片的編輯／刪除
- 觸控、hover 規則照 `ops`：hover 才出現的元素用 `can-hover:` 變體。

## 測試（先寫、先看它失敗；名稱含情境編號）

- `AccountReorderList.test.tsx`：S160-11（點「台新」上移 → 順序改變、live region 文字正確；首列上移不可用）、S160-10（以元件回呼模擬 Reorder 的 `onReorder` 新陣列，儲存回呼收到新 uid 順序）
- `page.test.tsx`：S160-10（儲存後送出 `PUT /accounts/order` 的 body 為新順序、畫面照新順序）、S160-12（取消不送出、順序還原）、S160-13（API 回 422 → 順序還原、顯示錯誤）、S160-04（API 回傳順序 = 畫面卡片順序，不被重排）
- `accountsApi.test.ts`：mutation 路徑、方法、body

## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style、Testing）
- `rules/10-frontend/*.md`
- `docs/Tasks/v1.6.0/propose-v1.6.0.md`、`docs/Tasks/v1.6.0/tasks-v1.6.0.md § 盲點`
- `docs/Arch/adr/0011-account-sort-order.md`（task-001 產出，API 契約）
- 既有 `frontend/src/app/accounts/page.tsx`、`frontend/src/components/accounts/AccountCard.tsx`

## Acceptance（frontend 容器）

- [ ] `npm run test -- --run src/components/accounts src/app/accounts src/lib/api/accountsApi.test.ts` 全綠，含 S160-04、S160-10～13 命名的測試
- [ ] `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠
- [ ] `git diff --exit-code && git status --porcelain` 在 build 後無額外差異（CORE-144）
- [ ] `grep -q '"motion"' frontend/package.json` 且 `git diff origin/main -- frontend/package.json` 無新增 dependencies
