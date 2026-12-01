---
id: task-003
title: 金額顯示統一 formatMoney 與專案規則 PROJ-001（前端）
status: in_progress
parallel: true
depends_on: []
affected_files:
  - frontend/src/utils/format.ts
  - frontend/src/utils/format.test.ts
  - frontend/src/components/TransactionList.tsx
  - frontend/src/components/TransactionList.test.tsx
  - frontend/src/components/accounts/AccountCard.tsx
  - frontend/src/components/dashboard/NetWorthCard.tsx
  - frontend/src/components/dashboard/StatTile.tsx
  - frontend/src/components/dashboard/CategoryBarChart.tsx
  - frontend/src/components/dashboard/CategoryPieChart.tsx
  - frontend/src/components/dashboard/TrendLineChart.tsx
  - frontend/src/components/transactions/TransactionFormDialog.tsx
  - frontend/src/app/dashboard/page.tsx
  - frontend/src/app/budgets/page.tsx
  - frontend/src/app/recurring/page.tsx
  - frontend/src/app/assets/page.tsx
  - docs/Rules/01-money-format.md
  - AGENTS.md
estimated_hours: 4
rules: [rules/10-frontend/05-components.md, rules/10-frontend/06-rwd.md, rules/10-frontend/00-overview.md, rules/30-database/05-precision.md]
---
## 目標

在 `frontend/src/utils/format.ts` 建立唯一的金額格式化入口 `formatMoney(value: string, currency: string, options?)`：千分位；新台幣（`TWD`）不顯示小數、四捨五入；其他幣別固定 2 位小數；無法解析時原樣輸出。既有 `formatAmount` 改為呼叫 `formatMoney`（或移除並把呼叫端改掉），不得留下兩套規則。把目前直接顯示後端字串的地方全部改用它，並加上 `tabular-nums`：交易清單桌機表格與手機卡、帳戶卡、淨資產卡的原幣餘額、預算頁、週期頁、資產頁（本金、還款規則、負債）、總覽最近交易。幣別前綴（`NT$` 等）與正負號沿用現有畫面寫法，不改版面結構。

新增專案規則 `docs/Rules/01-money-format.md`（格式照 `docs/Rules/_template.md`，`area: PROJ`，ID `PROJ-001`）：畫面上的金額一律經 `formatMoney`，**禁**直接輸出後端字串或各自 `toLocaleString`；並在 `AGENTS.md § Project Rules` 表加一列「顯示金額 → `docs/Rules/01-money-format.md`」。`frontend/src/app/admin/page.tsx` 顯示的不是金額，不在範圍。

## Acceptance

- [ ] `npm run test -- --run src/utils/format.test.ts` 全綠，測試名稱含情境編號：S120-11（`1234567` + `TWD` → 含 `1,234,567`）、S120-12（`31.70` + `USD` → `31.70`；`1234.50` + `TWD` → `1,235`）；另含負數、0、無法解析字串原樣輸出
- [ ] 元件測試：交易清單手機卡與帳戶卡各有一個斷言畫面出現千分位金額（S120-11）
- [ ] `npm run lint && npm run typecheck && npm run test -- --run && npm run build` 全綠；`git diff --exit-code` 在 build 後無差異
- [ ] `grep -rn "toLocaleString" frontend/src --include=*.tsx | grep -v admin/page.tsx` 無結果（金額只剩一個入口）
- [ ] `[ -f docs/Rules/01-money-format.md ] && grep -q "PROJ-001" docs/Rules/01-money-format.md && grep -q "01-money-format.md" AGENTS.md`

## 必讀檔（Just-in-time）

- rules/10-frontend/05-components.md
- rules/10-frontend/06-rwd.md
- rules/10-frontend/00-overview.md
- rules/30-database/05-precision.md
