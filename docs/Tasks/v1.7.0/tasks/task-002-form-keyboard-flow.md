---
id: task-002
title: 交易表單鍵盤流程：開啟焦點、連續記帳焦點、收支類型與分類方向鍵（前端）
status: done
parallel: false
depends_on: [task-001]
affected_files:
  - frontend/src/hooks/useRovingRadio.ts
  - frontend/src/hooks/useRovingRadio.test.tsx
  - frontend/src/components/common/Dialog.tsx
  - frontend/src/components/common/Dialog.test.tsx
  - frontend/src/components/transactions/TransactionFormDialog.tsx
  - frontend/src/components/transactions/TransactionFormDialog.test.tsx
  - frontend/src/components/transactions/TransactionTypeRadio.tsx
estimated_hours: 5
rules: [FE-044, FE-046, FE-048, FE-051, FE-053, FE-065]
---
## 目標

- `hooks/useRovingRadio.ts`：給「一組按鈕當單選」用的方向鍵與單一 Tab 停駐點。
  輸入 `values`（目前畫面上的選項值，依顯示順序）、`selected`（沒選為空字串）、`onSelect(value)`；回傳群組容器的 `onKeyDown` 與每個選項的屬性（`tabIndex`、識別用的 data 屬性）。
  - Tab 停駐點＝已選的選項；沒選（或已選的不在 `values` 內）時是第一個。
  - ←／↑ 前一個、→／↓ 後一個（到頭繞回），移動焦點並 `onSelect`；焦點不在選項上（例：群組內的其他按鈕）時不處理。
  - Enter：`preventDefault` 後 `submitEnclosingForm`（task-001 的 `utils/implicitSubmit.ts`）。空白鍵不處理（交給按鈕本身的 click）。
- `<Dialog>` 加可選 prop `initialFocusRef`：開啟時該 ref 有元素就聚焦它（攔下 Radix 預設的開啟聚焦）；沒給或 ref 為空時行為不變。
- `<TransactionFormDialog>`：
  - 新增模式且 `useFinePointer()` 為真：開啟時聚焦金額欄（`initialFocusRef` + `<NumericKeypad inputRef>`）；編輯模式或非 fine pointer 不帶 `initialFocusRef`。
  - 「儲存並再記一筆」成功且 `useFinePointer()` 為真：重設表單後聚焦金額欄。
  - 「收支類型」「分類」兩個 `radiogroup` 套 `useRovingRadio`；分類的點擊切換（再點一次取消）不變；「更多／收合」按鈕不套。
  - 檔案行數不得比改動前（732 行）多 15 行以上。

## 實作備註

- 套上方向鍵後 `TransactionFormDialog.tsx` 一度到 757 行，超過上限；把「收支類型」單選抽成 `components/transactions/TransactionTypeRadio.tsx`
  （外觀與點擊行為不變，內含 `useRovingRadio`），主檔降到 727 行。該檔為本 task 新增，已補進 `affected_files`；行為由 `TransactionFormDialog.test.tsx` 的 S170-12 與既有測試涵蓋。
- `useRovingRadio` 的選項識別用顯示順序的索引（`data-roving-index`），不把分類的 uid 寫進 DOM（→ FE-010）。
- 分類的方向鍵選取走 `setValue('categoryUid', …, { shouldDirty: true })`（hook 要在元件頂層呼叫，拿不到 `Controller` 的 `field`）；收支類型在抽出的元件內直接用 `field.onChange`。
- 紅燈：新測試 5 個失敗（開啟焦點、連續記帳焦點、分類與收支類型的 Tab 停駐點與方向鍵、Dialog `initialFocusRef`），`useRovingRadio.test.tsx` 因 hook 不存在無法載入；S170-03／04／05／13／14 的表單層測試在 task-001 完成後即為綠（行為由 task-001 的元件層紅綠涵蓋）。
- 綠燈：三個測試檔 49 個全過；整套 vitest 69 檔 636 個全過；lint、typecheck 乾淨。

## Acceptance

`FE` 同 task-001。

- [x] `$FE "npm ci && npx vitest run src/hooks/useRovingRadio.test.tsx src/components/common/Dialog.test.tsx src/components/transactions/TransactionFormDialog.test.tsx"` 全綠，測試名稱含情境編號：
  S170-01（fine pointer、新增模式：開啟後 `document.activeElement` 是金額欄；直接對它 keyDown 1、2、0 → 欄位 120）、
  S170-03／S170-04（鍵盤打 `120+35*2`、Enter → 欄位 190 且 `onSubmit` 未被呼叫；再 Enter → `onSubmit` 收到金額 `190`）、
  S170-05（金額空白按 Enter → 顯示「請輸入金額」、`onSubmit` 未被呼叫）、
  S170-10（按「儲存並再記一筆」→ 金額欄為空且是 `document.activeElement`）、
  S170-11（分類群組只有一個 `tabIndex=0`；在第一個分類按 → → 第二個分類 `aria-checked="true"` 且取得焦點；在分類上按 Enter → `onSubmit` 被呼叫）、
  S170-12（「支出」按 → → 「收入」`aria-checked="true"` 且取得焦點；「轉帳」按 → → 「支出」）、
  S170-13（編輯模式：金額欄值為原金額、開啟後 `document.activeElement` 不是金額欄；keyDown Backspace、5 → 505）、
  S170-14（非 fine pointer：開啟後 `document.activeElement` 不是金額欄；「儲存並再記一筆」後也不是）
- [x] 既有 `TransactionFormDialog.test.tsx`、`Dialog.test.tsx` 測試不改斷言、全綠
- [x] `$FE "npm ci && npm run lint && npm run typecheck"` 全綠
- [x] `[ $(wc -l < frontend/src/components/transactions/TransactionFormDialog.tsx) -le 747 ]`

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/10-frontend/05-components.md
- rules/10-frontend/06-rwd.md
- docs/Tasks/v1.7.0/propose-v1.7.0.md
