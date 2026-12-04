# Fixed v1.4.0

> 格式 → `HARNESS_HOME/rules/00-core/10-propose-tasks-fixed.md`（CORE-071～074）。來源：收尾時的唯讀審查與介面規範檢查（2026-12-04）。

## §1 — 月曆的月份標題與讀屏日期在 calendar.ts 自組字串

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/utils/calendar.ts`、`frontend/src/utils/datetime.ts`、`frontend/src/components/common/CalendarPanel.tsx`
- **問題**: `monthTitle`、`spokenDate` 用樣板字串拼出「2026 年 12 月」「2026 年 12 月 4 日 星期五」，顯示用日期文字沒有經過 `utils/datetime.ts` 的 Intl。
- **根因**: task-001 把「月曆日期運算」與「顯示文字」放在同一個新 util，寫的時候只對照了 FE-047（純函式），沒有對照 FE-040 對顯示格式的出口限制；純日期（沒有時刻）也讓人誤以為不屬於時區格式化的範圍。
- **修正**: 1. `utils/datetime.ts` 新增 `formatFullDate`、`formatYearMonth`（`Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei' })`，以台灣當天中午建 Date 避免跨日）。2. `calendar.ts` 移除兩個函式，只留運算。3. 單元測試與 e2e 的日期名稱改為 Intl 輸出（e2e 用容許空白的 regex，各瀏覽器 ICU 可能不同）。
- **rule**: FE-040
- **後續**: 無。

## §2 — 交易表單的預設日期沒有改用共用的 todayYmd

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/transactions/TransactionFormDialog.tsx`、`frontend/src/utils/calendar.ts`
- **問題**: `TransactionFormDialog` 內的 `todayDateInput()` 與新的 `utils/calendar.todayYmd()` 是同一段「台灣時間今天」邏輯，兩份並存。
- **根因**: task-002 的影響範圍只列了「日期欄換元件」，新共用函式出現後沒有回頭搜尋既有的同義實作。
- **修正**: 刪除 `todayDateInput`，表單預設日期與起算日預設值改用 `todayYmd()`，月曆的「今天」與表單預設日期同一個來源。
- **rule**: FE-044
- **後續**: 無。

## §3 — 月曆字級低於桌機下限

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/CalendarPanel.tsx`
- **問題**: 月曆只在電腦出現，但日格、月份標題用 `text-sm`、星期列用 `text-xs`。
- **根因**: 照常見月曆元件的密度設定字級，沒有對照 FE-059 的桌機下限（桌機表格／表單最低 `text-base`，正文禁 `text-xs`）。
- **修正**: 日格、月份標題、星期列、今天／昨天改 `text-base`，日格與換月按鈕放大為 40px。
- **rule**: FE-059
- **後續**: S140-13 走查時一併看月曆在對話框內是否擠。

## §4 — 點月曆內沒有按鈕的地方（Safari 點按鈕也是）月曆會被關掉

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/DateField.tsx`、`frontend/e2e/date-picker.spec.ts`
- **問題**: 月曆開著時點月份標題、星期列、日格之間的縫，月曆就消失；Safari 與 macOS Firefox 點按鈕不給焦點，推測連日格都點不到。
- **根因**: 焦點離開整組就關閉的判斷靠 `blur` 的 `relatedTarget`；在不可聚焦處按下滑鼠時，焦點會落到 Radix Dialog 內容（`tabindex=-1`），被當成「焦點移到外面」。單元測試只用 `fireEvent.click`，沒有真實的 mousedown 焦點移動，測不到。
- **修正**: 整組外層 `onMouseDown`：月曆開著且目標不是日期欄本身時 `preventDefault`，焦點不移動；日期欄例外，保留游標放進年／月／日的行為。e2e 新增「點月份標題、星期列後月曆仍在、再點日子選得到」，拿掉修正時 Chromium 與 WebKit 皆紅，放回後 Chromium／WebKit／Firefox 皆綠。
- **rule**: NONE
- **後續**: reflect 候選：會因焦點移動而開關的元件，要有真實瀏覽器（含 WebKit）的 e2e，不能只靠 jsdom。

## §5 — Home／End 沒有移動時留下的聚焦旗標之後會搶焦點

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/CalendarPanel.tsx`
- **問題**: 焦點在週日按 Home（或週六按 End）後回到日期欄打字，值一變，焦點被搶到日格。
- **根因**: 鍵盤移動一律先設「移動後聚焦」旗標再 `setState`；值相同時 React 不重繪、effect 不跑，旗標沒有被消耗。
- **修正**: 移動目標與目前相同時直接 return，不設旗標。新增單元測試「週日按 Home 後欄位值改變，焦點仍在外部欄位」。
- **rule**: NONE
- **後續**: 無。

## §6 — 年份 0001–0099 被 Date.UTC 當成 1900 年代

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/utils/calendar.ts`
- **問題**: 在年份格打字的途中（0002、0020）月曆會顯示 1902、1920 年的日子。
- **根因**: `Date.UTC(year, …)` 對 0–99 年有 1900 偏移的歷史行為，日期運算直接用它建 Date。
- **修正**: 改用 `setUTCFullYear` 設年份的 `utcDate()` 包一層，所有建 Date 的地方都走它。新增單元測試（0020、0002 跨年、0020 年 1 月的月曆起點）。
- **rule**: NONE
- **後續**: 無。

## §7 — 日期欄改用 Controller 後驗證失敗不再聚焦

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/DateField.tsx`、`frontend/src/components/transactions/TransactionFormDialog.tsx`
- **問題**: 清空日期按儲存，焦點不再跳到日期欄（手機也受影響）。
- **根因**: 原本 `register` 會把 ref 交給 react-hook-form；換成 `Controller` 時只接了 value／onChange／onBlur，`DateField` 也沒有收 ref 的介面。
- **修正**: `DateField` 新增 `ref` prop 指到內建日期欄，表單傳入 `field.ref`。新增元件測試與表單測試「清空日期按儲存：不送出、焦點在日期欄」。
- **rule**: NONE
- **後續**: 無。

## §8 — 月曆開著時被停用或切成觸控條件，恢復後會自己打開

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/DateField.tsx`
- **問題**: 開著月曆時欄位被停用（或視窗縮到觸控條件），之後恢復，月曆自己冒出來並搶焦點。
- **根因**: 是否顯示由 `openState` 與條件算出，條件不成立時只是不顯示，`openState` 沒有歸零。
- **修正**: render 期間偵測「openState 不是關閉但已不顯示」就歸零。新增元件測試「開著被停用、重新啟用不會自己打開」。
- **rule**: NONE
- **後續**: 無。

## §9 — 已選的日子剛好是今天時，今天的標示消失

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/CalendarPanel.tsx`
- **問題**: 新增交易預設就是今天，打開月曆時看不到「今天另外標示」，與 propose「目前欄位的日期標示為已選，今天另外標示」不符。
- **根因**: 今天的外框只寫在「未選取」的樣式組合，已選的實心底色蓋過了它。
- **修正**: 新增「已選且是今天」的樣式：實心底色外再加一圈外框。
- **rule**: NONE
- **後續**: S140-13 走查時確認七種主題色下外圈看得清楚。

## §10 — 起算日的月曆展開在看不到的地方

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/DateField.tsx`、`frontend/e2e/date-picker.spec.ts`
- **問題**: 起算日在表單最下方，月曆往下展開約 380px，用滑鼠點開時位置不動，月曆在可視範圍外或被底部固定的儲存列蓋住，看起來像沒反應。
- **根因**: 盲點 1 選擇「展開於版面中」避免浮層被裁切，但沒有處理展開後的捲動位置；表單底部有 sticky 儲存列。
- **修正**: 月曆打開後 `scrollIntoView({ block: 'nearest' })`，外層加 `scroll-mb-32` 避開儲存列。e2e 新增「勾固定收支、點起算日，月曆與『昨天』整個在可視範圍內」（拿掉修正時紅）。
- **rule**: NONE
- **後續**: 無。

## §11 — 讀屏聚焦日格時唸不到「已選」

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/CalendarPanel.tsx`
- **問題**: `aria-selected` 放在 gridcell，焦點在裡面的按鈕；NVDA、JAWS 一般只唸聚焦元素本身的名稱與狀態。
- **根因**: 依 ARIA grid 範例把選取狀態放在 gridcell，沒有考慮焦點實際落在內層按鈕。
- **修正**: 日格按鈕名稱帶上「，已選取」（今天仍帶「，今天」），gridcell 的 `aria-selected` 保留。
- **rule**: NONE
- **後續**: 讀屏實機唸法未驗證，可在 S140-13 走查時順便用 NVDA 聽一次。

## §12 — 同一個表單有兩顆同名的「選擇日期」按鈕

- **time**: 2026-12-04T16:07:11+08:00
- **commit**: `1ab181a`
- **files**: `frontend/src/components/common/DateField.tsx`
- **問題**: 勾了固定收支後，日期與起算日旁的按鈕都叫「選擇日期」，在讀屏的按鈕清單裡分不出來。
- **根因**: 按鈕名稱寫死，沒有帶入欄位標籤。
- **修正**: 按鈕名稱改為「選擇{欄位名稱}」（「選擇日期」「選擇起算日」）。新增元件測試。
- **rule**: NONE
- **後續**: 無。

## §13 — 時區名稱在 calendar.ts 另寫一份，datetime.ts 又寫死 +08:00

- **time**: 2026-12-04T16:20:47+08:00
- **commit**: `cafe561`
- **files**: `frontend/src/utils/datetime.ts`、`frontend/src/utils/calendar.ts`
- **問題**: `/harness-scan` 前端區指出時區有三份：`calendar.ts` 的 `APP_TIMEZONE`、`datetime.ts` 的 `TZ`、`fromPlainDate` 寫死的 `+08:00`；改時區要動多處。
- **根因**: `datetime.ts` 的時區常數原本不對外，新 util 需要時區時另寫一份，沒有把既有常數改成共用出口（同 §2 的「新增程式沒先找既有同義實作」）。
- **修正**: `datetime.ts` 改為 `export const APP_TIMEZONE`，檔內與 `calendar.ts` 一律引用它；純日期改以 UTC 中午建 Date（在 UTC−12～UTC+11 的顯示時區都是同一天），不再寫死 offset。既有測試全綠（vitest 519）。
- **rule**: FE-040
- **後續**: 專案仍沒有 FE-040 所說的 `constants/timezone.ts`，目前以 `utils/datetime.ts` 的 `APP_TIMEZONE` 為唯一來源；`PeriodSelector`、`TradeFormDialog`、`RealizedGainsSection` 仍各自寫 `'Asia/Taipei'`（舊程式，見 scan 報告）。

## §14 — 月曆每次重繪為 42 個日格各建一個 Intl.DateTimeFormat

- **time**: 2026-12-04T16:20:47+08:00
- **commit**: `cafe561`
- **files**: `frontend/src/utils/datetime.ts`
- **問題**: `/harness-scan` 前端區指出 `formatFullDate` 每次呼叫都 `new Intl.DateTimeFormat`；月曆每按一次方向鍵重繪 42 格，就建 42 個格式器（實際約毫秒級）。
- **根因**: 照既有 `formatDate` 等函式「呼叫時建格式器」的寫法新增，沒有考慮月曆是一次大量呼叫的情境；專案沒啟用 React Compiler。
- **修正**: 兩個月曆用格式器改為模組層常數，函式只呼叫 `.format`。
- **rule**: FE-006
- **後續**: 無。既有 `formatDate` 等函式在清單中逐列呼叫，同樣可改，未在本版處理。

## §15 — 部署後對正式站跑 e2e，WebKit 的 route mock 被 Service Worker 繞過，請求送到正式後端

- **time**: 2026-12-04T16:45:11+08:00
- **commit**: `d494917`
- **files**: `frontend/playwright.config.ts`
- **問題**: 部署 `sha-3e0ccdf` 後對正式站（`http://127.0.0.1:3000`）跑 `date-picker.spec.ts`：Chromium、Firefox 11/11，WebKit 3 案（S140-02／03／04）按儲存後對話框不關。正式後端 log 有 4 筆 `PATCH /api/v1/transactions/00000000-…` 與隨後的 GET，全部 401（e2e 不登入、uid 是假值，沒有寫入任何資料）。同一份程式對本機 build（`http://etw-v140-next:3999`）WebKit 11/11。
- **根因**: 網站有 Service Worker（`public/sw.js`，不經手 `/api/`）。`127.0.0.1` 屬安全來源，SW 會註冊並 `clients.claim()` 接管頁面；之後 WebKit 的請求改走 SW，Playwright 的 `page.route` 攔不到，直接送到真正的後端。本機測試用容器主機名稱不是安全來源，SW 不註冊，所以測不到。spec 檔頭「全程 route mock、可對正式站執行」的前提在 WebKit 不成立。
- **修正**: `playwright.config.ts` 的 `use` 加 `serviceWorkers: 'block'`（沒有 spec 在測 SW）。先以臨時設定驗證：擋掉 SW 後 WebKit 對正式站 11/11、後端 0 筆 401；正式改設定後，`date-picker`＋`transactions-load-more`＋`dashboard-chart-layout` 對正式站 Chromium／WebKit／Firefox 各 24/24，08:40 之後後端 401 為 0。
- **rule**: NONE
- **後續**: reflect 候選 8（e2e 守門）的佐證：「全程 route mock 的 spec 可對正式站當 smoke」須附帶「瀏覽器 context 擋掉 Service Worker」；下次 `/harness-reflect` 納入。真實 Safari 使用者不受影響（請求照常帶登入狀態到後端）。
