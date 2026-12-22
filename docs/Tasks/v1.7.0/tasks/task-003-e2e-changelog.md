---
id: task-003
title: 鍵盤輸入 e2e（route mock，不碰 DB）、CHANGELOG 與版號
status: in_progress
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

- [ ] 以本分支 build 起站（照 `docker/frontend/Dockerfile` 的 standalone 作法，build 帶 `NEXT_PUBLIC_API_URL=/api/v1`；next 容器與 Playwright 容器掛同一個臨時 docker 網路，不開宿主機 port），
  `mcr.microsoft.com/playwright:v1.62.1-noble` 內 `E2E_BASE_URL=http://<next 容器>:3999 npx playwright test e2e/keyboard-amount.spec.ts --reporter=list` 全綠，
  測試名稱含 S170-01、S170-02、S170-03、S170-04、S170-05、S170-06、S170-07、S170-09、S170-10、S170-11、S170-12、S170-13、S170-14；另以 `--browser=firefox`、`--browser=webkit` 各跑一次並記錄結果
- [ ] `grep -q '"version": "1.7.0"' frontend/package.json && grep -q '## \[v1.7.0\]' CHANGELOG.md`
- [ ] `FE`（同 task-001）`"npm ci && npm run lint && npm run typecheck && npm run test -- --run && npm run build"` 全綠；`git diff --exit-code` 無差異

## 必讀檔（Just-in-time）

- rules/10-frontend/00-overview.md
- rules/00-core/11-rule-evolution.md
- frontend/e2e/date-picker.spec.ts
- docs/Tasks/v1.4.0/tasks/task-003-e2e-changelog.md（§實作備註：standalone 起站與不開宿主機 port 的作法）
