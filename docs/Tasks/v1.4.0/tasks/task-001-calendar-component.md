---
id: task-001
title: 月曆共用元件：日期欄 + 月曆面板 + 日期運算 + 有滑鼠判斷（前端）
status: done
parallel: false
depends_on: []
affected_files:
  - frontend/src/utils/calendar.ts
  - frontend/src/utils/calendar.test.ts
  - frontend/src/components/common/CalendarPanel.tsx
  - frontend/src/components/common/CalendarPanel.test.tsx
  - frontend/src/components/common/DateField.tsx
  - frontend/src/components/common/DateField.test.tsx
  - frontend/src/hooks/useBreakpoint.ts
  - frontend/src/hooks/useBreakpoint.test.ts
estimated_hours: 6
rules: [FE-043, FE-046, FE-047, FE-048, FE-051, FE-052, FE-053, FE-065]
---
## 目標

做一個可重複使用的日期欄 `<DateField>`：底下仍是瀏覽器內建 `<input type="date">`（→ FE-043，值為 `YYYY-MM-DD`），
在「有滑鼠的電腦」上加網站自己的月曆面板；觸控裝置維持純內建日期欄。

- `utils/calendar.ts`（純函式，→ FE-047；一律以 `YYYY-MM-DD` 字串與 UTC 日期運算，不受執行環境時區影響）：
  解析／格式化 `YYYY-MM-DD`、加減天數、加減月份（含跨年）、某月 6×7 的日期格（週日開始，含前後月份的日子並標示是否本月）、
  讀屏用的完整日期文字（`2026 年 12 月 4 日 星期五`）、月份標題（`2026 年 12 月`）、`Asia/Taipei` 的今天。
- `hooks/useBreakpoint.ts` 加 `useCanHover()`：條件與 Tailwind `can-hover` 變體相同（`(min-width: 48rem) and (hover: hover)`），
  沿用同檔 `useSyncExternalStore` 寫法，server snapshot 為 `false`（→ FE-065 唯一入口）。
- `<CalendarPanel>`：props `value`（`YYYY-MM-DD` 或空字串）、`today`、`onSelect(ymd)`、`autoFocus`、`id`（開關與 Esc 由 `<DateField>` 處理，面板不帶 `onClose`）。
  - 標題列：`‹`（`aria-label="上個月"`）、月份標題（`aria-live="polite"`）、`›`（`aria-label="下個月"`）。
  - 日期格 `role="grid"`，每一天是按鈕，`aria-label` 為完整日期；已選加 `aria-pressed="true"` 或 `aria-selected`，今天在名稱後加「，今天」。
    只有一個日期格在 Tab 順序中（roving tabindex：已選日或今天），打開時焦點移到它。
  - 鍵盤：←→ 前後一天、↑↓ 前後一週、PageUp／PageDown 前後一個月、Home／End 該週週日／週六、Enter／空白鍵選定。跨月時顯示月份跟著換。
  - 底部「今天」「昨天」按鈕，按下即 `onSelect`。
  - 顏色只用既有語意 token（`bg-surface`、`text-text-primary`、`border-border`、`--color-primary-*`），深色與主題色自動跟著；條件樣式用 `cva`（→ FE-052）。
- `<DateField>`：props `label`、`value`、`onChange(ymd)`、`error?`、`id?`、`name?`、`required?`。
  - 非 `useCanHover()`：只 render 內建 `<input type="date">`（與現行外觀相同），不出現月曆與按鈕。
  - `useCanHover()`：
    - 內建日期欄隱藏瀏覽器的月曆小圖示（`::-webkit-calendar-picker-indicator`），右側放「選擇日期」按鈕（`aria-label="選擇日期"`、`aria-expanded`、`aria-controls`）。
    - 點日期欄或按鈕 → 打開月曆（點日期欄時攔下內建選擇器的預設行為，年／月／日仍可打字）；日期欄上 Alt+↓ 也打開並 `preventDefault`。
    - 月曆面板在欄位正下方展開於版面中（不用浮層；理由見 tasks-v1.4.0 §盲點 1）。
    - 選定日期 → `onChange`、關閉、焦點回日期欄。Esc → 關閉、焦點回日期欄、值不變；Esc 的 keydown 要 `stopPropagation`。
    - 點外面（pointerdown 在整組之外）或焦點移出整組 → 關閉、值不變。
    - 月曆開著時在日期欄打字，月曆跳到打的那一天所在月份並標示。
    - 開著時外層容器加 `data-dialog-esc-guard`（task-002 的 Dialog 以此判斷 Esc 只關月曆）。
- 單檔 > 200 行就拆（→ FE-051）。

## Acceptance

以下指令皆在 `frontend/` 以容器執行（`FE` = `docker run --rm -v "$PWD/frontend:/app" -v etw-v140-node-modules:/app/node_modules -w /app -e npm_config_cache=/tmp/npm-cache node:24.21.0-alpine sh -c`）：

- [x] `$FE "npm ci && npx vitest run src/utils/calendar.test.ts src/components/common/CalendarPanel.test.tsx src/components/common/DateField.test.tsx src/hooks/useBreakpoint.test.ts"` 全綠，測試名稱含情境編號：
  S140-01（有滑鼠時點日期欄 → 出現 2026 年 12 月、4 號已選）、S140-04（2027 年 1 月按「上個月」→ 2026 年 12 月，點 31 號 → `onChange('2026-12-31')`）、
  S140-05（今天 2026-12-04、值 2026-11-20，按「昨天」→ `onChange('2026-12-03')` 且關閉）、S140-06（開著時欄位改成 2026-10-05 → 標題 2026 年 10 月、5 號已選）、
  S140-07（Alt+↓ 打開、→ 兩下、Enter → 往後兩天、關閉、焦點回日期欄）、S140-08（Esc → 關閉、值不變、事件不往外傳）、S140-09（點外面 → 關閉、值不變）、
  S140-10（日期格名稱「2026 年 12 月 4 日 星期五」、今天名稱含「今天」、按鈕名稱「選擇日期」）、S140-12（無滑鼠時沒有「選擇日期」按鈕，點欄位不出現月曆）
- [x] `$FE "npm ci && npm run lint && npm run typecheck"` 全綠

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/10-frontend/04-datetime.md
- rules/10-frontend/05-components.md
- rules/10-frontend/06-rwd.md
- docs/Tasks/v1.4.0/propose-v1.4.0.md
