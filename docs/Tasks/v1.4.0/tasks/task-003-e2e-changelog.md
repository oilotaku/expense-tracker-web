---
id: task-003
title: 日期選擇框 e2e（route mock，不碰 DB）、CHANGELOG 與版號
status: done
parallel: false
depends_on: [task-002]
affected_files:
  - frontend/e2e/date-picker.spec.ts
  - CHANGELOG.md
  - frontend/package.json
  - frontend/package-lock.json
estimated_hours: 3
rules: [FE-012, CORE-078, CORE-079]
---
## 目標

- `e2e/date-picker.spec.ts`：沿用 `asset-trades.spec.ts` 的作法，所有 `/api/v1` 請求以 `page.route` 回假資料（不登入、不寫入資料，可對任何環境執行）。
  桌機（1280×800、無觸控）走：交易頁點一筆 12/04 的支出 → 點日期欄出現月曆 → 換月、點日子、儲存 → 攔到的 PATCH body 日期正確；轉帳同理；Alt+↓／方向鍵／Enter；Esc 只關月曆；點外面不改。
  手機（390×844、`hasTouch`、`isMobile`）：點日期欄不出現「選擇日期」按鈕與月曆。
- `CHANGELOG.md` 加 `[v1.4.0]`（使用者看得到的變化：電腦上日期欄點了就有月曆、今天／昨天、鍵盤與讀屏）；`frontend/package.json` 版號 1.4.0（`npm version 1.4.0 --no-git-tag-version`，lock 同步）。

## Acceptance

- [x] `docker run --rm -v "$PWD/frontend:/app" -v etw-v140-node-modules:/app/node_modules -w /app mcr.microsoft.com/playwright:v1.62.1-noble sh -c "npm ci && npm run build && (npx next start -p 3999 >/tmp/next.log 2>&1 &) && sleep 8 && E2E_BASE_URL=http://localhost:3999 npx playwright test e2e/date-picker.spec.ts"` 全綠，測試名稱含 S140-01、S140-02、S140-03、S140-04、S140-07、S140-08、S140-09、S140-12
- [x] `grep -q '"version": "1.4.0"' frontend/package.json && grep -q '## \[v1.4.0\]' CHANGELOG.md`
- [x] `FE`（同 task-001）`"npm ci && npm run lint && npm run typecheck && npm run test -- --run && npm run build"` 全綠；`git diff --exit-code` 無差異

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/00-core/11-rule-evolution.md
- frontend/e2e/asset-trades.spec.ts

## 實作備註

- `next.config` 是 `output: standalone`，`next start` 不能用；改照 `docker/frontend/Dockerfile` 以 `node server.js` 起站（standalone + static + public 複製到容器內暫存目錄，不寫回工作區）。
- build 必須帶 `NEXT_PUBLIC_API_URL=/api/v1`（同正式映像）：未設時前端退回跨來源 `http://localhost:8000/api/v1`，route mock 的回應沒有 CORS 標頭會被瀏覽器擋下而導向登入頁。
- 實際執行（不開宿主機 port）：`docker network create etw-v140-e2e`；next 容器與 Playwright 容器都掛在這個網路，`E2E_BASE_URL=http://etw-v140-next:3999`。跑完移除容器與網路。
- 紅燈：同一份 spec 對正式站（舊版，`--network host`、`E2E_BASE_URL=http://localhost:3000`；API 全由 route mock 回應，不碰正式資料庫）跑，桌機 7 個情境皆因找不到月曆失敗，S140-12 通過（舊版觸控本來就是內建選擇器）。
- 綠燈：Chromium 8/8；另以 `--browser=firefox` 跑 8/8（headless 不會畫出 Firefox 內建選擇器，S140-14 仍需手動）。
