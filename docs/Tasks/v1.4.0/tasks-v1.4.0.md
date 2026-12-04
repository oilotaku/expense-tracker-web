# Tasks v1.4.0

> 狀態：進行中（task 已完成 3/3；待收口：手動走查 S140-13／14、`/harness-scan`、合併與部署）　盲點掃描：見 §盲點（無需使用者決議的缺口，皆採保守預設）

| # | 標題 | 狀態 | 並行 | 依賴 | 影響檔案 | worker |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | 月曆共用元件：日期欄 + 月曆面板 + 日期運算 + 有滑鼠判斷（前端） | done | — | — | `frontend/src/utils/calendar.ts`、`frontend/src/components/common/CalendarPanel.tsx`、`frontend/src/components/common/DateField.tsx`、`frontend/src/hooks/useBreakpoint.ts` … | claude（主 session） |
| 002 | 交易表單日期與起算日換用月曆、Dialog 的 Esc 讓給月曆（前端） | done | — | 001 | `frontend/src/components/transactions/TransactionFormDialog.tsx`、`frontend/src/components/transactions/RecurringFieldset.tsx`、`frontend/src/components/common/Dialog.tsx` … | claude（主 session） |
| 003 | 日期選擇框 e2e（route mock，不碰 DB）、CHANGELOG 與版號 | done | — | 002 | `frontend/e2e/date-picker.spec.ts`、`CHANGELOG.md`、`frontend/package.json`、`frontend/package-lock.json` | claude（主 session） |

- [x] task-001
- [x] task-002
- [x] task-003

## 情境對照

| 情境 | 單元／元件測試 | e2e | 手動 |
| --- | --- | --- | --- |
| S140-01 點欄位跳出月曆 | task-001 | task-003 | |
| S140-02 點日子改日期並儲存 | task-002 | task-003 | |
| S140-03 轉帳一起改 | task-002 | task-003 | |
| S140-04 換月份與跨年 | task-001 | task-003 | |
| S140-05 今天／昨天 | task-001 | | |
| S140-06 照樣能打字 | task-001 | | |
| S140-07 鍵盤選日期 | task-001 | task-003 | |
| S140-08 Esc 只關月曆 | task-001、task-002 | task-003 | |
| S140-09 點外面不改 | task-001 | task-003 | |
| S140-10 讀屏唸得出日期 | task-001 | | |
| S140-11 起算日也適用 | task-002 | | |
| S140-12 手機維持原樣 | task-001 | task-003 | |
| S140-13 深色與主題色 | | | 收口走查 |
| S140-14 Firefox | | | 收口走查 |

## 盲點

propose 未明寫、拆解時採用的保守預設（不改 scope，只補實作邊界）：

1. **月曆位置**：編輯表單的 Dialog 內容區會捲動（`overflow-y-auto`），浮動定位的面板會被裁切。月曆面板改在日期欄正下方**展開於版面中**（把下面的欄位往下推），不用浮層；滿足 propose「月曆要能完整顯示」。
2. **焦點離開就關閉**：焦點從日期欄與月曆整組移到其他欄位（Tab 出去、點其他欄位）時關閉月曆，日期不變（等同「點外面」）。
3. **Alt+↓ 不觸發瀏覽器內建選擇器**：日期欄的 Alt+↓ 由網站攔下（`preventDefault`），只開網站月曆。
4. **點欄位不觸發瀏覽器內建選擇器**：電腦上點日期欄時，攔下可能開內建選擇器的預設行為（Firefox 等），只開網站月曆；年／月／日打字照常。
5. **減少動態效果**：月曆沒有開關動畫，不受 `prefers-reduced-motion` 影響。
6. **最多顯示 6 週**：每個月固定 6 列，前後月份的日子顯示為淡色、可點（點了直接選那天）。

## 實際結果（2026-12-04）

- vitest：60 檔 513 個測試全綠（新增 `calendar`、`CalendarPanel`、`DateField`、`useCanHover`、Dialog Esc guard、交易表單與起算日 S140 測試）
- e2e `date-picker.spec.ts`：Chromium 8/8、Firefox 8/8（對本分支 build，route mock）
- lint、typecheck、build 全綠；build 後無版控差異
- 備註：既有測試 S120-08（`TransactionList.test.tsx`）在機器負載高時整套執行曾超過 5 秒上限一次，單獨重跑 3 次與整套重跑皆通過，與本版改動無關

## 收口清單

- [ ] S140-13 手動走查：深色模式與七種主題色（薰衣草紫、海洋藍、青碧、森林綠、琥珀橘、玫瑰紅、石墨灰）下打開月曆，文字、已選、今天都看得清楚
- [ ] S140-14 手動走查：電腦 Firefox 點日期欄，只出現網站月曆
- [ ] `/harness-scan` 無 🔴；版本結束跑 `/harness-reflect`
