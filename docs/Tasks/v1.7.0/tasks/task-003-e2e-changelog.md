---
id: task-003
title: 鍵盤輸入 e2e（route mock，不碰 DB）、CHANGELOG 與版號
status: done
parallel: false
depends_on: [task-002]
affected_files:
  - frontend/e2e/keyboard-amount.spec.ts
  - CHANGELOG.md
  - frontend/package.json
  - frontend/package-lock.json
estimated_hours: 3
rules: [FE-012, CORE-078, CORE-079, CORE-080]
---
## 目標

- `e2e/keyboard-amount.spec.ts`：沿用 `date-picker.spec.ts` 的作法，所有 `/api/v1` 請求以 `page.route` 回假資料（不登入、不寫入資料，可對任何環境執行）。
  - 桌機（1280×800、無觸控）：交易頁開新增交易 → 不點任何地方直接打字（S170-01）→ 小數與 Backspace（S170-02）→ 算式、Enter 先算再存、攔到的 POST body 金額（S170-03、S170-04）
    → 空白 Enter 顯示錯誤且沒有 POST（S170-05）→ Delete 清空、Esc 關閉（S170-06）→ 貼上（S170-07）→ 與畫面數字鍵混用（S170-09）
    → 儲存並再記一筆後直接打字（S170-10）→ 從金額欄 Tab 一次到分類、方向鍵、空白鍵、再 Tab 一次離開分類選項（S170-11）→ 收支類型方向鍵（S170-12）→ 編輯交易（S170-13）。
  - 手機（390×844、`hasTouch`、`isMobile`）：開新增交易焦點不在金額欄、沒有提示、金額欄 `readonly` 且 `inputmode="none"`、畫面數字鍵可用（S170-14）。
- `CHANGELOG.md` 加 `[v1.7.0]`（使用者看得到的變化；→ CORE-080 不寫內部細節）；`frontend/package.json` 版號 1.7.0（`npm version 1.7.0 --no-git-tag-version`，lock 同步）。後端沒有變更，版號維持 1.6.0。

## Acceptance

- [x] 以本分支 build 起站（照 `docker/frontend/Dockerfile` 的 standalone 作法，build 帶 `NEXT_PUBLIC_API_URL=/api/v1`；next 容器與 Playwright 容器掛同一個臨時 docker 網路，不開宿主機 port），
  `mcr.microsoft.com/playwright:v1.62.1-noble` 內 `E2E_BASE_URL=http://<next 容器>:3999 npx playwright test e2e/keyboard-amount.spec.ts --reporter=list` 全綠，
  測試名稱含 S170-01、S170-02、S170-03、S170-04、S170-05、S170-06、S170-07、S170-09、S170-10、S170-11、S170-12、S170-13、S170-14；另以 `--browser=firefox`、`--browser=webkit` 各跑一次並記錄結果
- [x] `grep -q '"version": "1.7.0"' frontend/package.json && grep -q '## \[v1.7.0\]' CHANGELOG.md`
- [x] `FE`（同 task-001）`"npm ci && npm run lint && npm run typecheck && npm run test -- --run && npm run build"` 全綠；`git diff --exit-code` 無差異

## 實作備註

- 起站：`docker network create etw-v170-e2e`；`node:24-alpine` 容器 `etw-v170-next` 掛 `frontend/`（`.next` 用匿名 volume，不寫回工作區），
  build 帶 `NEXT_PUBLIC_API_URL=/api/v1`、`APP_ENV=development`，standalone＋static＋public 複製到容器內 `/tmp/site` 後 `PORT=3999 node server.js`。
  Playwright 容器掛同一網路（`frontend/` 唯讀掛入），`E2E_BASE_URL=http://etw-v170-next:3999`。跑完容器與網路都已移除，沒有開宿主機 port。
- 紅燈：同一份 spec 對現行正式站（v1.6.0，`--network host`、`E2E_BASE_URL=http://localhost:3000`；API 全由 route mock 回應，不登入、不寫入）以 Chromium 跑，
  桌機 13 個失敗；S170-14（手機，行為本來就不變）通過。S170-06 第一次在舊版也通過（沒先確認打得進 120，Delete 後本來就是空的），補上「先顯示 120」的斷言後在舊版失敗。
- 綠燈：Chromium 15/15；Firefox 15/15；WebKit 13 通過、2 略過（兩個 S170-07 貼上情境）。
  收尾審查後補一個「按住 Shift 打運算子」情境（見下），最終 Chromium 16/16、Firefox 16/16、WebKit 14 通過、2 略過。
- 收尾審查（`codex review --base main`，唯讀）：只有一項，指金額欄按住 Shift 的按鍵被忽略、打不出 `+` 與 `*`。核對後不成立
  （金額欄只擋 Ctrl／Meta／Alt 與組字；擋 Shift 的是 `useRovingRadio` 的方向鍵），但確實沒有測試涵蓋 Shift 打法：
  補元件測試（暫時改成擋 Shift 時該測試失敗，還原後通過）與 e2e（真的按 `Shift+Equal`、`Shift+Digit8`）。程式沒有改動，不寫 `fixed.md`。
- 介面規範檢查（Vercel Web Interface Guidelines，對 `NumericKeypad`、`TransactionTypeRadio`、`useRovingRadio`、`Dialog`）：無違規。
- WebKit 貼上限制：WebKit 不把貼上事件送到 `readOnly` 輸入框（最小頁面比對：一般輸入框貼得上，唯讀欄位 `beforepaste`／`paste` 都不觸發；Chromium、Firefox 會觸發）。
  記為已知限制（propose 變更紀錄、CHANGELOG 注意事項），spec 內兩個貼上情境以 `test.skip(browserName === 'webkit', …)` 略過。實機 Safari 未驗證。
- 剪貼簿：測試用頁面上暫放的輸入框＋真的 Ctrl+C 複製，不需要剪貼簿權限；要在對話框打開前複製（對話框開著時焦點出不去）。
- 全套驗證：lint、typecheck、build 綠。整套 vitest 第一次（接在 lint、typecheck 之後連跑，當時 load 約 4.4）有 70 個失敗，全在本版沒動到的資產頁元件測試，
  當次輸出沒有留存、原因未確認；同一份原始碼立即重跑 69 檔 639 個全過，之後再跑一次也全過（→ `ops` 記的高負載逾時）。`git diff --exit-code` 在提交後無差異。

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/00-core/11-rule-evolution.md
- frontend/e2e/date-picker.spec.ts
- docs/Tasks/v1.4.0/tasks/task-003-e2e-changelog.md（§實作備註：standalone 起站與不開宿主機 port 的作法）
