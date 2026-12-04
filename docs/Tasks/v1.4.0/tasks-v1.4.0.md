# Tasks v1.4.0

> 狀態：已完成（task 3/3；審查與掃描修正見 `fixed.md` §1～§15；`/harness-scan`、`/harness-reflect` 已跑；2026-12-04 已部署 `sha-3e0ccdf`；手動走查 S140-13 通過、S140-14 不適用，見收口清單）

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
| S140-05 今天／昨天 | task-001 | 審查後補（起算日用「昨天」） | |
| S140-06 照樣能打字 | task-001 | | |
| S140-07 鍵盤選日期 | task-001 | task-003 | |
| S140-08 Esc 只關月曆 | task-001、task-002 | task-003 | |
| S140-09 點外面不改 | task-001 | task-003 | |
| S140-10 讀屏唸得出日期 | task-001 | | |
| S140-11 起算日也適用 | task-002 | 審查後補（月曆整個在可視範圍內） | |
| S140-12 手機維持原樣 | task-001 | task-003（手機 390）、審查後補（平板 1024 觸控） | |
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
- **審查後（同日）**：唯讀審查者回報 8 項確定問題、5 項推測問題，逐條處理見 `fixed.md` §1～§12。修完：vitest 61 檔 519 個全綠；e2e 增為 11 個（S140-04 補儲存並核對送出與清單、點月曆非按鈕處不關、起算日月曆在可視範圍內、平板 1024 觸控沒有網站月曆），Chromium／WebKit／Firefox 各 11/11；點月曆非按鈕處的修正先拿掉跑紅燈（Chromium、WebKit 都失敗在月曆已關），再放回轉綠。
- 審查意見未改、維持現狀：拖動對話框捲軸算「點外面」會關月曆（月曆已會自動捲進可視範圍，少有需要拖捲軸）；月份標題同時是播報區與表格名稱，換月時讀屏可能唸兩次；滑鼠點欄位打開時欄位本身沒有展開提示（按鈕有 `aria-expanded`）。Firefox 日期欄自帶的月曆按鈕 CSS 藏不掉，留給 S140-14 手動走查。
- **收口（同日）**：`/harness-scan focus=frontend` 報告 `docs/Tasks/scan-project/scan-261204162201.md`：🔴 0、本分支未留待修項；本分支引入的兩條 🔵（時區常數三份、月曆每格新建格式器）已修（`fixed.md` §13、§14，commit `cafe561`），既有問題首次報 4 條 🔵 建議另開 `chore/`。`/harness-reflect trigger=version-end` 報告 `docs/Tasks/reflect/reflect-report-261204161340.md`：17 個候選（延續 16、新增 1：可存取名稱與狀態），待使用者決議。重構後 vitest 519 綠、build 無版控差異、e2e Chromium／WebKit／Firefox 各 11/11。
- 備註：既有測試 S120-08（`TransactionList.test.tsx`）在機器負載高時整套執行曾超過 5 秒上限一次，單獨重跑 3 次與整套重跑皆通過，與本版改動無關

## 收口清單

- [x] S140-13 手動走查：深色模式與七種主題色（薰衣草紫、海洋藍、青碧、森林綠、琥珀橘、玫瑰紅、石墨灰）下打開月曆，文字、已選、今天都看得清楚——2026-12-04 使用者在正式站走查通過（「看得清楚」）
- [x] S140-14 手動走查：電腦 Firefox 點日期欄，只出現網站月曆；另看 Firefox 欄位右側是否還有內建月曆按鈕、點它會開哪一個——（不適用：使用者沒有 Firefox；Firefox e2e 對本機 build 與正式站皆 11/11。Firefox 日期欄自帶月曆按鈕是否顯示未實機確認）
- [ ] 有 Mac 的話：Safari 用滑鼠點日格、‹ ›、今天、昨天都能選（WebKit e2e 已過，實機再確認一次）
- [x] `/harness-scan` 無 🔴；版本結束跑 `/harness-reflect`（`scan-261204162201`、`reflect-report-261204161340`）
