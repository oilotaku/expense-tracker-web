# Tasks v1.7.0

> 狀態：實作完成（task 3/3；修正見 `fixed.md`；2026-12-24 併入 main；`/harness-scan focus=frontend` 已跑；手動走查 S170-16、S170-17 與 `/harness-reflect` 未做）　盲點掃描：見 §盲點

| # | 標題 | 狀態 | 並行 | 依賴 | 影響檔案 | worker |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | 金額欄實體鍵盤與貼上：算式純函式、按鍵對應、提示與播報（前端共用元件） | done | — | — | `frontend/src/utils/amountExpression.ts`、`frontend/src/utils/implicitSubmit.ts`、`frontend/src/components/common/NumericKeypad.tsx`、`frontend/src/hooks/useBreakpoint.ts` … | claude（主 session） |
| 002 | 交易表單鍵盤流程：開啟焦點、連續記帳焦點、收支類型與分類方向鍵（前端） | done | — | 001 | `frontend/src/hooks/useRovingRadio.ts`、`frontend/src/components/common/Dialog.tsx`、`frontend/src/components/transactions/TransactionFormDialog.tsx` … | claude（主 session） |
| 003 | 鍵盤輸入 e2e（route mock，不碰 DB）、CHANGELOG 與版號 | done | — | 002 | `frontend/e2e/keyboard-amount.spec.ts`、`CHANGELOG.md`、`frontend/package.json`、`frontend/package-lock.json` | claude（主 session） |

- [x] task-001
- [x] task-002
- [x] task-003

三個 task 依序做：002 用到 001 的元件介面，003 對 002 完成後的 build 跑 e2e。

## 情境對照

| 情境 | 單元／元件測試 | e2e | 手動 |
| --- | --- | --- | --- |
| S170-01 開表單直接打字 | task-001（按鍵）、task-002（開啟焦點） | task-003 | |
| S170-02 小數與刪除 | task-001 | task-003 | |
| S170-03 算式 | task-001、task-002（送出 190） | task-003 | |
| S170-04 Enter 先算再存 | task-001、task-002 | task-003 | |
| S170-05 空白按 Enter | task-002 | task-003 | |
| S170-06 清空與關閉 | task-001（Delete、Esc 不攔） | task-003 | |
| S170-07 貼上 | task-001 | task-003 | |
| S170-08 不接受的字元與組合鍵 | task-001 | | |
| S170-09 與畫面數字鍵混用 | task-001 | task-003 | |
| S170-10 連續記帳 | task-002 | task-003 | |
| S170-11 分類用方向鍵 | task-002 | task-003 | |
| S170-12 收支類型用方向鍵 | task-002 | task-003 | |
| S170-13 編輯交易 | task-002 | task-003 | |
| S170-14 手機維持原樣 | task-001、task-002 | task-003 | |
| S170-15 讀屏 | task-001 | | |
| S170-16 輸入法 | | | 收口走查 |
| S170-17 NVDA | | | 收口走查 |

## 盲點

盲點掃描：propose 未明寫、拆解時採用的保守預設（不改 scope，只補實作邊界）：

1. **按住 Ctrl／Meta／Alt 或輸入法組字中的按鍵一律不處理**：組合鍵（全選、複製、Alt+↓…）交給瀏覽器。
2. **焦點在畫面數字鍵（按鈕）上按 Enter 或空白鍵＝按那顆鍵**（瀏覽器對按鈕的預設行為），不當成儲存；
   「Enter 先算再存」只在焦點位於金額欄時生效。數字、運算子、Backspace、Delete、`=` 則是焦點在金額欄或畫面數字鍵上都有效。
3. **Enter 觸發的儲存比照瀏覽器的預設送出規則**：找表單的預設送出鈕，該鈕停用中（儲存中）就不送；金額欄不在表單內時不做事。
4. **畫面數字鍵不佔 Tab 停駐點套用所有裝置**（不分電腦與觸控）：外接鍵盤的平板一樣能直接打字，不需要逐顆走過；
   有給「完成」鍵的用法（目前沒有頁面使用）該鍵仍可 Tab 到。PIN 模式的數字鍵不動。
5. **貼上的純數字超過兩位小數時四捨五入到兩位**（與算式結果同一套格式）；貼上的內容含運算子時保留算式原樣。
   去掉符號後不是合法算式（開頭是運算子、連續運算子、一個數字兩個小數點、沒有任何數字）→ 整段不貼。
   已知副作用：日期（`2026-12-24`）會被當成減法算式、多格內容（`120⏎35`）會接成 `12035`，貼上後要看一眼金額。
6. **讀屏播報只在鍵盤或貼上改動金額時更新**：點畫面數字鍵（手機的主要操作）不新增播報，維持現狀。
   播報的是輸入中的內容（例：`12.`、`120+35`），等同輸入框的值，比照 PROJ-001 的輸入框例外，不經 `formatMoney`。
7. **分類的「更多 N 個／收合」按鈕不在方向鍵循環內**；展開後新出現的分類自動納入循環。方向鍵 ←↑ 往前、→↓ 往後。
8. **編輯交易與觸控裝置的開啟焦點不動**：沿用對話框原本的預設（第一個可聚焦的控制項）。
9. **提示文字只在「有滑鼠或觸控板」時 render**（JS 判斷，同一個 hook 也用來決定開啟焦點）；因為是行為差異不是單純樣式，
   用 `hooks/useBreakpoint.ts` 新增的判斷（→ FE-065 唯一入口），不用 CSS 隱藏（隱藏的說明仍會被讀屏唸出）。
10. **既存超過 200 行的兩個元件不拆**（`NumericKeypad.tsx` 496 行、`TransactionFormDialog.tsx` 732 行，→ FE-051 既存）：
    金額計算搬到 `utils/amountExpression.ts`、方向鍵邏輯放 `hooks/useRovingRadio.ts`，兩個元件檔的行數不增加為目標；整檔拆分另開版本。
