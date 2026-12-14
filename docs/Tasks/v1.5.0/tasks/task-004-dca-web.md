---
id: task-004
title: 固定收支頁的定期定額清單與表單、估算標示（前端）
status: pending
parallel: false
depends_on: [task-003]
affected_files:
  - frontend/src/lib/api/dcaRulesApi.ts
  - frontend/src/lib/api/dcaRulesApi.test.ts
  - frontend/src/utils/dcaDays.ts
  - frontend/src/utils/dcaDays.test.ts
  - frontend/src/components/recurring/DcaRuleFormDialog.tsx
  - frontend/src/components/recurring/DcaRuleFormDialog.test.tsx
  - frontend/src/components/recurring/DcaRuleList.tsx
  - frontend/src/components/recurring/DcaRuleList.test.tsx
  - frontend/src/app/recurring/page.tsx
  - frontend/src/app/recurring/page.test.tsx
  - frontend/src/lib/api/assetTradesApi.ts
  - frontend/src/lib/api/transactionsApi.ts
  - frontend/src/components/TransactionList.tsx
  - frontend/src/components/TransactionList.test.tsx
  - frontend/src/components/assets/TradeHistoryList.tsx
  - frontend/src/components/assets/TradeHistoryList.test.tsx
estimated_hours: 8
rules: [FE-047, FE-052, PROJ-001, CORE-144]
---
## 目標

在固定收支頁管理定期定額，並讓自動產生的買入看得出是估算值。

- **`dcaRulesApi.ts`**（RTK Query，寫法比照 `recurringApi.ts`）：列出、建立、修改（含暫停／恢復）、刪除 `/api/v1/dca-rules`；金額欄位照專案既有做法處理（→ PROJ-001）。
- **`utils/dcaDays.ts`**（純函式）：把「`5, 15, 25`」這種文字解析成遞增、不重複的整數清單；接受半形／全形逗號、頓號與空白；
  空白、非數字、不在 1～28、重複時回傳錯誤訊息（繁體中文，說明哪裡不對）；另提供把清單格式化成「5、15、25」的函式。
- **`DcaRuleList`**：固定收支頁多一個「定期定額」區塊（標題用與頁面其他區塊相同層級的 heading）。每條規則一列：
  「定期定額 0056｜每月 5、15、25 日｜每次 NT$3,000」與「下一個扣款日 2027/1/15」；暫停中的規則標示「已暫停」且不顯示下一個扣款日。
  每列有「暫停」或「恢復」、「編輯」、「刪除」按鈕，按鈕的可及名稱帶上代號（例：`aria-label="暫停定期定額 0056"`）；刪除前先確認。沒有規則時顯示「還沒有定期定額」。
- **`DcaRuleFormDialog`**（新增與編輯共用；元件、欄位、錯誤顯示沿用頁面現有的 Dialog 與表單元件）：
  欄位「標的（台股代號）」「扣款帳戶」（只列新台幣帳戶）「每次預算」「扣款日」「手續費」（預設 1）「起算日」（預設今天，用既有 `DateField`）。
  扣款日是文字欄位，說明文字「每月幾日扣款，用逗號分隔，例如 5, 15, 25（只能填 1 到 28）」；
  表單內固定顯示一段說明：「股數與金額是用收盤價估算的，和券商實際成交會差一點。」
  用 `dcaDays` 在送出前檢查，錯誤訊息以 `aria-describedby` 連到欄位；後端回的 422 訊息顯示在表單上。
- **頁面**：固定收支頁加「新增定期定額」按鈕開啟表單；既有固定收支清單、篩選、合計的行為與數字不變（定期定額不算進任何收入／支出合計）。
- **估算標示**：`assetTradesApi.ts`、`transactionsApi.ts` 的型別加 `is_estimated`（可缺，缺視為 false）；
  `TransactionList` 的買賣列與 `TradeHistoryList` 的成交列，在 `is_estimated` 為 true 時顯示文字標籤「定期定額（估算）」（純文字，不只靠顏色或圖示）。
- 樣式只用既有語意 token 與既有元件；條件樣式用 `cva`（→ FE-052）；不加新套件。

## 測試（先寫、先看它失敗；名稱含情境編號；vitest + msw）

- `dcaDays.test.ts`：S150-03——`5, 15, 25` → `[5, 15, 25]`；`25，5、15` → `[5, 15, 25]`；空字串、`0`、`29`、`5, 5`、`abc` 各回錯誤
- `DcaRuleFormDialog.test.tsx`：S150-01 填完送出會以正確內容呼叫建立 API；S150-03 扣款日填 `29` 不送出並顯示錯誤；S150-02 後端回 422 時訊息顯示在表單；帳戶選單不含外幣帳戶
- `DcaRuleList.test.tsx`、`page.test.tsx`：S150-01 清單顯示「定期定額 0056｜每月 5、15、25 日｜每次 NT$3,000」與下一個扣款日；暫停／恢復、刪除會呼叫對應 API；
  有定期定額規則時既有固定收支清單與合計不變
- `TransactionList.test.tsx`、`TradeHistoryList.test.tsx`：S150-26 `is_estimated` 為 true 的列顯示「定期定額（估算）」，false 或缺欄位的列不顯示

## 必讀檔（Just-in-time）

- `AGENTS.md`（Build / Test / Lint、Code Style）
- `rules/10-frontend/*.md`（→ FE-047 純函式、FE-052 cva）
- `docs/Rules/01-money-format.md`（→ PROJ-001）
- `docs/Tasks/v1.5.0/propose-v1.5.0.md`、`docs/Tasks/v1.5.0/tasks/task-003-dca-rules-api.md`（API 欄位）
- 現有寫法：`frontend/src/app/recurring/page.tsx`、`frontend/src/lib/api/recurringApi.ts`、`frontend/src/components/assets/TradeFormDialog.tsx`、`frontend/src/components/common/DateField.tsx`

## Acceptance（在 node 容器內，→ `AGENTS.md § Build / Test / Lint`）

- [ ] `npm run test -- --run src/utils/dcaDays.test.ts src/components/recurring src/app/recurring src/components/TransactionList.test.tsx src/components/assets/TradeHistoryList.test.tsx` 全綠
- [ ] `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠
- [ ] `git diff --exit-code -- frontend/package.json frontend/package-lock.json`（沒有新增套件）
