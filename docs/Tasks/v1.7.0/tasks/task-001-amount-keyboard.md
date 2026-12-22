---
id: task-001
title: 金額欄實體鍵盤與貼上：算式純函式、按鍵對應、提示與播報（前端共用元件）
status: done
parallel: false
depends_on: []
affected_files:
  - frontend/src/utils/amountExpression.ts
  - frontend/src/utils/amountExpression.test.ts
  - frontend/src/utils/implicitSubmit.ts
  - frontend/src/utils/implicitSubmit.test.ts
  - frontend/src/hooks/useBreakpoint.ts
  - frontend/src/hooks/useBreakpoint.test.ts
  - frontend/src/components/common/NumericKeypad.tsx
  - frontend/src/components/common/NumericKeypad.test.tsx
estimated_hours: 6
rules: [FE-044, FE-046, FE-047, FE-048, FE-051, FE-053, FE-058, FE-059, FE-065]
---
## 目標

讓 `<NumericKeypad mode="amount">` 在金額欄維持 `readOnly` + `inputMode="none"` 的前提下接受實體鍵盤與貼上（做法見 propose §做法）。
PIN 模式不動。

- `utils/amountExpression.ts`（純函式，→ FE-047）：
  - 把 `NumericKeypad.tsx` 內的算式計算搬過來（運算子常數、`hasOperator`、`currentNumber`、`evaluateAmountExpression`），
    `NumericKeypad.tsx` 繼續 re-export `evaluateAmountExpression`（既有 import 不必改）。
  - 編輯動作 `applyAmountAction(expr, action)`：`digit`／`decimal`／`operator`／`backspace`／`clear`／`equals`，
    規則與現行畫面數字鍵相同（一個數字一個小數點、空欄位直接按小數點補 `0.`、空欄位不能先打運算子、連按運算子以後者為準、
    `equals` 算不出正數時不變）。畫面數字鍵與實體鍵盤都改走這一個函式。
  - 按鍵對應 `keyToAmountAction(key)`：`0`–`9`、`.`、`+`、`-`→`−`、`*`／`x`／`X`→`×`、`/`→`÷`、`Backspace`、`Delete`→清空、`=`、`Enter`；其他回 `null`。
  - 貼上 `pasteIntoAmountExpression(expr, text)`：正規化（全形轉半形、去空白與千分位逗號、去開頭的 `NT$`／`$`／`TWD`、去結尾的「元」、
    去開頭的正負號、`*`／`x`→`×`、`/`→`÷`、`-`→`−`）；不是合法算式回 `null`；純數字四捨五入到兩位並去尾端 0；
    `expr` 結尾是運算子時接在後面，否則取代。
- `utils/implicitSubmit.ts`：`submitEnclosingForm(element)`——找最近的 `<form>` 與它的預設送出鈕，鈕存在且停用時不做事，否則 `form.requestSubmit(鈕)`；沒有表單不做事。
- `hooks/useBreakpoint.ts` 加 `useFinePointer()`：`(hover: hover) and (pointer: fine)`，沿用同檔 `useSyncExternalStore` 寫法，server snapshot 為 `false`。
- `<NumericKeypad mode="amount">`：
  - 外層容器 `onKeyDown`：`disabled`、按住 Ctrl／Meta／Alt、組字中 → 不處理；依 `keyToAmountAction` 套用並 `preventDefault`。
    `Enter`：焦點在按鈕上 → 不處理（交給瀏覽器按那顆鍵）；有算式且算得出結果 → 收斂成結果並 `preventDefault`；否則 `preventDefault` 後 `submitEnclosingForm`。
    `Escape` 不處理（對話框照舊關閉）。
  - 外層容器 `onPaste`：`pasteIntoAmountExpression`，有結果才更新。
  - 畫面數字鍵（數字、小數點、運算子、刪除、`=`）`tabIndex={-1}`；「完成」鍵不變。
  - `useFinePointer()` 為真時，金額欄下方 render 提示「可直接用鍵盤輸入，Enter 儲存」，金額欄 `aria-describedby` 指向它；為假時不 render、不帶 `aria-describedby`。
  - 視覺隱藏的 `aria-live="polite"` 播報區：鍵盤或貼上改動後內容是目前算式（清空時為「金額已清空」）；點畫面數字鍵不更新它。
  - 新增可選 prop `inputRef`（給 task-002 聚焦金額欄用）。
  - 檔案行數不得比改動前（496 行）多。

## Acceptance

以下指令皆在 repo 根目錄以容器執行（`FE` = `docker run --rm -v "$PWD/frontend:/app" -v etw-test-node-modules:/app/node_modules -w /app -e npm_config_cache=/tmp/npm-cache node:24.21.0-alpine sh -c`）：

- [x] `$FE "npm ci && npx vitest run src/utils/amountExpression.test.ts src/utils/implicitSubmit.test.ts src/hooks/useBreakpoint.test.ts src/components/common/NumericKeypad.test.tsx"` 全綠，測試名稱含情境編號：
  S170-01（焦點在金額欄打 1、2、0 → `onChange` 最後收到 `120`、欄位顯示 120）、S170-02（12.5 再打 `.` 不變；Backspace → `12.`）、
  S170-03（`120+35*2` → 欄位 `120+35×2`、預覽 `= 190`、`onChange` 收到 `190`）、S170-04（有算式時 Enter → 欄位 `190`、外層表單沒有收到 submit；無算式時 Enter → 表單收到一次 submit；送出鈕停用時不送）、
  S170-06（Delete → 清空；Esc 的 keydown 沒有被 `preventDefault`）、S170-07（貼上 `NT$1,234.50` → `1234.5`；貼上 `abc` → 不變；`120+` 時貼上 `35` → `120+35`）、
  S170-08（字母、中文不變；Ctrl+A／Ctrl+C 的 keydown 沒有被 `preventDefault`）、S170-09（鍵盤 12 → 點「數字 3」→ 鍵盤 4 → `1234`）、
  S170-14（非 fine pointer：沒有提示、金額欄沒有 `aria-describedby`、仍是 `readOnly` 且 `inputMode="none"`）、
  S170-15（fine pointer：金額欄 accessible name「金額」、description「可直接用鍵盤輸入，Enter 儲存」；鍵盤打 12 後播報區文字為 `12`；畫面數字鍵 `tabIndex` 為 -1）
- [x] 既有 `NumericKeypad.test.tsx` 的 PIN 與金額測試不改斷言、全綠
- [x] `$FE "npm ci && npm run lint && npm run typecheck"` 全綠
- [x] `[ $(wc -l < frontend/src/components/common/NumericKeypad.tsx) -le 496 ]`

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/10-frontend/05-components.md
- rules/10-frontend/06-rwd.md
- docs/Tasks/v1.7.0/propose-v1.7.0.md
- docs/Tasks/v1.1.0/design-spec.md §5

## 實作備註

- 紅燈：新測試 22 個失敗（`NumericKeypad` 鍵盤／貼上／提示／播報／Tab 停駐點、`useFinePointer`），`amountExpression.test.ts`、`implicitSubmit.test.ts` 因模組不存在無法載入；既有 37 個通過。
- 綠燈：四個測試檔 83 個全過；lint、typecheck 乾淨；`NumericKeypad.tsx` 496 行（改動前 496）。
- `inputRef` 不能寫成 `ref={props.inputRef}`：`react-hooks/refs` 會把整個 `props` 當成 ref，連 `props.mode` 都報錯；改在解構時取出（PIN 模式的 props 標 `inputRef?: never`）。
