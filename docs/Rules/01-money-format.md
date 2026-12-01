---
area: PROJ
file: 01-money-format
title: 金額顯示格式
load_on: [money, amount, currency, format, 金額, 幣別]
rules: [PROJ-001]
---

# 金額顯示格式

- **PROJ-001** 畫面（含 `aria-label` / `sr-only` / toast）上顯示的金額一律經 `frontend/src/utils/format.ts` 的 `formatMoney(value, currency, options?)`（TWD 帶 `NT$` 前綴用 `formatAmount`，內部同樣呼叫 `formatMoney`）：千分位；`TWD` 不顯示小數（四捨五入），其他幣別固定 2 位小數；無法解析時原樣輸出。**禁**直接輸出後端金額字串、**禁**各自 `toLocaleString` / `Intl.NumberFormat` / `toFixed` 組金額；數字欄位加 `tabular-nums`。輸入框（`<input>` 的 value）與送往後端的請求值不在此限，維持後端原始字串（→ DB-038）。判準：`grep -rn "toLocaleString" frontend/src --include=*.tsx | grep -v admin/page.tsx` 無結果。
