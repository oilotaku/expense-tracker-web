# Fixed v1.1.0

## §1 — `msw` 從未成為前端真實依賴，task-013 無法依 FE-012 寫 HTTP mock 測試（既存自 v1.0.0）

- **time**: 2026-09-04T22:04:37+08:00
- **commit**: pending
- **files**: `frontend/package.json`、`frontend/package-lock.json`
- **問題**: task-013（Dashboard 彙總 API 前端串接）要求 `dashboardApi.test.ts` 用 msw mock `GET /api/v1/dashboard/summary` 的成功/422/401 三種回應（`→ FE-012` 禁 mock `fetch` / RTK hook 本身）。實際檢查 `frontend/package.json` 的 `dependencies` / `devDependencies` 皆無 `msw`；`package-lock.json` 內唯一出現的 `msw` 是 `@vitest/mocker` 的 **optional peerDependency**（`peerDependenciesMeta.msw.optional: true`），`npm ci` 不會安裝。`node_modules/msw` 實際不存在。追溯 `git log --all -- frontend/package.json`：初始 scaffold（commit `57c8b1d`）就只在 `allowScripts` 註解列了 `"msw": true`（CORE-145 的 install-script 核可清單），從未把 `msw` 加進 `dependencies`/`devDependencies`；task-006（commit `902c67b`，「安裝 v1.1.0 前端新增依賴」）也只裝了 recharts/react-hook-form/zod/cva/radix-dialog/framer-motion，未補 `msw`。既有測試（`budgets/page.test.tsx`、`TransactionForm.test.tsx`、`AuthGuard.test.tsx` 等）皆繞過此洞，直接 mock RTK Query hook 的回傳值（檔內註解自陳「msw 尚未成為 devDependency」），因為那些測試測的是「頁面元件如何呈現 hook 的回傳值」，不需要真的發 HTTP request；但 task-013 要測的是 `dashboardApi.ts` **這個 RTK Query endpoint 本身**（`transformResponse` / query string 組裝 / 422 / 401 對應行為），沒有 msw 就無法在不違反 FE-012（禁 mock fetch）的前提下驗證。
- **根因**: scaffold 階段（`/harness-init` 產出的模板）把 `msw` 登記進了 `allowScripts` 核可清單（預期未來會用到），但初始化流程漏了把它實際加進 `package.json` 的 `devDependencies` 並跑鎖檔；`rules/00-core/01-versions.md` 已把 `msw 2.15.0` 列為版本唯一真相（供 FE-012 使用），但落地的 scaffold 產物與版本表脫節，且此落差直到 v1.0.0 全期都沒有被踩到——因為 v1.0.0 所有測試都選擇「mock hook」而非「mock HTTP」的路徑，從未真正需要 import `msw`。task-013 是本專案第一個明確要求 msw-based endpoint 測試的 task，才第一次暴露這個從 scaffold 就存在的落差。
- **修正**: 未修正（worker 判斷屬 CORE-140「發現需改動 affected_files 以外的檔才能過」→ 停手，不擅自把 `msw` 加進 `frontend/package.json`/`package-lock.json`，因為這兩個檔不在 task-013 的 `affected_files` 清單內，且多個並行 worker 共用同一份工作目錄、無 git worktree 隔離，貿然 `npm install` 改動鎖檔有撞到其他 worker 的風險）。建議：另拆一個獨立、優先序高於 task-013/019/020 的小 task（例如 task-013b「補齊前端 msw devDependency」），`affected_files` 明確列 `frontend/package.json`、`frontend/package-lock.json`，鎖版 `msw@2.15.0`（`→ rules/00-core/01-versions.md`）；完成後 task-013（本 task）、task-019（categoriesApi）、task-020（accountsApi）三個要求 `*Api.test.ts` 的 task 才能真正滿足 FE-012。
- **rule**: FE-012
- **後續**: task-013 本次標記 `blocked`（見 `docs/Tasks/v1.1.0/tasks/task-013-dashboard-api-integration.md` frontmatter）；`frontend/src/lib/api/dashboardApi.ts` 本體實作已完成並通過 `npm run typecheck` 全綠、`npx eslint src/lib/api/dashboardApi.ts --max-warnings=0` 全綠（隔離驗證，因全專案 `npm run lint` 另受 §2 環境污染影響），可供後續 worker 直接補測試檔沿用，不需重新實作。reflect 候選：`/harness-init` scaffold 模板應同步修正，把 `msw` 從 `allowScripts` 註解升級為真實 `devDependency`，避免同類落差在其他專案重演。

## §2 — 工作目錄殘留未追蹤的 `frontend/playwright-report/`，導致全專案 `npm run lint` 誤掃產出檔（既存，環境污染）

- **time**: 2026-09-04T22:04:37+08:00
- **commit**: pending
- **files**: `frontend/playwright-report/`（gitignored，非版控檔，本條僅記錄現象，不列入 task-013 `affected_files`）
- **問題**: 依 AGENTS.md Build/Test/Lint 執行 `docker run ... node:24-alpine sh -c "npm run lint"`（全專案指令）時，`eslint .` 對 `frontend/playwright-report/trace/assets/*.js`（Playwright trace viewer 產出的第三方 bundle）掃出大量 `@typescript-eslint/no-unused-expressions` warning，超過 `--max-warnings=0` 門檻導致 lint 指令整體失敗；此目錄已列在 `.gitignore:43`（`playwright-report/`），未被 git 追蹤，也不是本次 task-013 改動造成，應是先前某次本機 `npm run e2e` 執行後留下的產出物，未清除。
- **根因**: `frontend/eslint.config.mjs` 的 `globalIgnores` 只排除 `.next/**`、`out/**`、`coverage/**`、`next-env.d.ts`、`src/lib/api/schema.d.ts`，未包含 `playwright-report/**`；`.gitignore` 排除版控追蹤，但 `eslint .` 是對「磁碟上的檔案」掃描，不看 `.gitignore`，兩者規則集不同步，導致「不進版控」≠「不進 lint 掃描範圍」。
- **修正**: 未修正（`frontend/eslint.config.mjs` 不在 task-013 `affected_files` 內，且刪除該目錄需要遞迴刪除，屬本專案「毀滅性操作禁止」政策下應避免自行執行的操作；本 worker 改以 `npx eslint src/lib/api/dashboardApi.ts --max-warnings=0` 針對新增檔案單獨驗證，確認 `dashboardApi.ts` 本身無 lint 錯誤）。建議：`frontend/eslint.config.mjs` 的 `globalIgnores` 補上 `playwright-report/**`（與 `.gitignore` 對齊），並由人工或下一個有權限的 task 清除本機殘留的 `frontend/playwright-report/`。
- **rule**: NONE
- **後續**: 非 reflect 候選（單純 eslint config 遺漏 + 本機殘留檔案），建議併入下一個觸碰 `frontend/eslint.config.mjs` 的 task 一併修正。

## §3 — `GET /auth/me` 未回傳 `has_pin`，設定頁只能用本機近似值判斷 PIN 設定狀態（task-021 執行中發現）

- **time**: 2026-09-07T00:35:00+08:00
- **commit**: `76b0cfd`
- **files**: `frontend/src/app/settings/page.tsx`（既存自 v1.0.0/task-002：`user_credentials.pin_hash` 存在與否從未透過任何回應欄位暴露給前端）
- **問題**: 設定頁（task-021）要依「使用者是否已設定 PIN」顯示「設定 PIN」或「變更/停用 PIN」，但 `GET /auth/me`（沿用既有 `UserResponse` schema）沒有 `has_pin` 這類欄位可供前端直接判斷。
- **根因**: task-002 設計 PIN 後端 API 時，只規劃了設定/變更/停用/登入四個 mutation endpoint，沒有把「PIN 是否已設定」這個查詢需求納入 `UserResponse`，屬於 propose-to-tasks 拆解階段的規格缺口（`design-spec.md` §12.2 沒寫到這個查詢面）。
- **修正**: 未修正（`backend/app/schemas/auth.py` 的 `UserResponse` 不在 task-021 `affected_files` 內）。worker 改用前端本機依 `user_uid` 記住的近似值（`useDeviceAccounts` 記錄「這個帳號在這台裝置上設定過 PIN」），若近似值錯誤（例如換裝置、或在其他裝置停用過 PIN），使用者點「設定 PIN」時後端回 409（PIN 已設定）會被前端捕捉並自我修正成「變更 PIN」畫面，功能上不會卡死，只是首次判斷可能顯示錯的按鈕文字。
- **rule**: NONE
- **後續**: 建議下一版在 `UserResponse` 補 `has_pin: bool` 欄位（小改動，沿用既有 `pin_hash is not None` 邏輯），屬 reflect 候選（propose-to-tasks 拆解時遺漏查詢面需求）。

## §4 — 後端無 `POST /auth/logout`，登出僅能清前端快取、httpOnly cookie 靠自然過期（既存自 v1.0.0，task-021 執行中重新暴露）

- **time**: 2026-09-07T00:35:00+08:00
- **commit**: `76b0cfd`
- **files**: `frontend/src/app/settings/page.tsx`（既存自 v1.0.0：從未有登出 API，v1.0.0 沒有登出 UI 入口，這次設定頁新增登出功能才第一次暴露）
- **問題**: 設定頁新增「登出」功能，但後端沒有 `POST /auth/logout` 可以讓 httpOnly cookie 立即失效，前端只能清空 RTK Query 快取並導向 `/login`，cookie 本身要等 TTL 到期才會真的失效——若裝置遺失，「登出」按鈕無法立即撤銷該裝置的登入態。
- **根因**: v1.0.0 propose 範圍內從未規劃登出功能（沒有登出按鈕/頁面），所以後端從未實作對應 endpoint；v1.1.0 的設定頁新增登出入口時才第一次踩到這個既存缺口。
- **修正**: 未修正（`backend/app/api/v1/auth.py` 不在 task-021 `affected_files` 內）。
- **rule**: NONE
- **後續**: 建議下一版新增 `POST /auth/logout`（清除/使 httpOnly cookie 失效，比照業界慣例可用短期 token 黑名單或直接把 cookie 設為過期），屬 reflect 候選（既存自 v1.0.0 的功能缺口，這次才被使用者可見的 UI 暴露出來）。

## §5 — `TransactionCreateRequest`/`TransactionUpdateRequest` 的 `description`/`payment_method` 為 `min_length=1`，與 `→ A5`「留白送空字串」決議矛盾，實際送出會 422（task-016 執行中發現，阻斷性）

- **time**: 2026-09-09T06:50:00+08:00
- **commit**: pending（已拆 task-028 修正）
- **files**: `backend/app/schemas/transaction.py`（既存自 v1.0.0：`TransactionCreateRequest.description`/`payment_method` 第 37/40 行、`TransactionUpdateRequest` 同名欄位第 48/51 行皆為 `Field(min_length=1, ...)`）
- **問題**: 本版核心承諾之一是「新增收支只需收支類型/日期/金額三個必填，其餘（分類/明細/支付方式）留白即可送出」，`design-spec.md` §7.1 / `→ A5` 決議「留白送出空字串」（不做後端 NULL migration）。但實際核對後端 schema，`description`/`payment_method` 皆是 `min_length=1`，空字串會被 Pydantic 直接拒絕、回 422——A5 決議的方案實際上完全無法送出成功，任何使用者留白這兩個選填欄位時新增交易都會失敗。
- **根因**: `design-spec.md` 撰寫 §7.1/`→ A5` 時，只核對過這兩個欄位在資料庫層是 `NOT NULL`（因此避免了「改 nullable」的規格建議），但沒有往下核對 Pydantic schema 層的 `min_length` 驗證規則，導致「不需要後端 migration」的結論只對了一半——DB 層確實不用動，但 API 層的驗證規則本身就阻擋了設計要求的行為，這個落差直到前端表單真正組裝完成（task-016）才被發現。
- **修正**: 未修正（`backend/app/schemas/transaction.py` 不在 task-016 `affected_files` 內）。已拆 `docs/Tasks/v1.1.0/tasks/task-028-transaction-optional-fields-schema-fix.md`（CORE-068，優先序高，修正方向：拿掉兩個 schema 四處 `min_length=1`，允許空字串，不改型別、不做 nullable）。
- **rule**: NONE
- **後續**: task-028 修正後解除；reflect 候選（`design-spec.md` 撰寫規格時對「後端不需改動」的結論，應同時核對 DB constraint 與 API schema validation 兩層，不能只查一層）。

## §6 — Dashboard 圖表（分類佔比/收支趨勢）沒有對應彙總 API，吃 `GET /transactions?limit≤100`，期間交易超過 100 筆時圖表資料不完整（task-016 執行中發現，非阻斷）

- **time**: 2026-09-09T06:50:00+08:00
- **commit**: pending
- **files**: `frontend/src/app/dashboard/page.tsx`（新增行為；後端 `backend/app/api/v1/dashboard.py` 目前只有 task-001 的 `/summary` 彙總端點，未涵蓋分類/趨勢彙總）
- **問題**: task-001 新增的 `GET /dashboard/summary` 只回傳收入/支出/結餘/預算結餘四個彙總數字，沒有「各分類金額」或「逐日/逐月趨勢」的彙總資料可供 `<CategoryPieChart>`/`<CategoryBarChart>`/`<TrendLineChart>` 使用（task-012）。task-016 組裝 Dashboard 時只能改吃既有 `GET /transactions`（`TransactionListFilter.limit` 上限 100，`→ rules`），當使用者所選期間內交易筆數超過 100 筆時，圖表只會反映最新 100 筆，不是完整期間彙總，可能誤導使用者判斷分類佔比/趨勢。
- **根因**: `design-spec.md` §12.1 規劃 Dashboard 彙總 API 時，只針對「收入/支出/結餘/預算結餘」四個純數字彙總設計端點，沒有涵蓋圖表需要的「分類明細彙總」與「時間序列彙總」這兩種聚合形狀，屬 propose-to-tasks 拆解階段對圖表資料源的規格缺口。
- **修正**: 未修正（新增彙總 API 是新功能範圍，非本版 In Scope 內任何一個 task 的 `affected_files`，不擅自擴權）。目前用既有 `/transactions` 分頁 API 頂著，功能可用但資料在高交易量期間不精確，非阻斷本版驗收（多數個人記帳情境單一期間內不易超過 100 筆）。
- **rule**: NONE
- **後續**: 建議下一版新增 `GET /dashboard/category-breakdown` 與 `GET /dashboard/trend` 兩支彙總 API（或合併成一支回傳兩種聚合形狀），屬 reflect 候選；升版判準與 `fixed.md` 收斂方式 `→ rules/00-core/11-rule-evolution.md`。

## §7 — 全套件 `uv run pytest` 合併執行才暴露：4 個既有測試檔的帳戶/分類 helper 缺必填 `color`/`icon`（task-004/005 造成）+ 1 個測試分類名稱撞上新種子分類「訂閱」（協調者收尾階段發現並修正）

- **time**: 2026-09-09T07:10:00+08:00
- **commit**: pending
- **files**: `backend/tests/api/test_recurring_rules.py`、`backend/tests/api/test_budgets.py`、`backend/tests/api/test_dashboard.py`、`backend/tests/api/test_net_worth.py`（皆為各自獨立維護的 `_create_account`/`_make_account_and_category` helper，未跟著 task-005 補 `color`/`icon`）、`backend/tests/services/test_recurring_service.py`（`_make_category` 建立名為「訂閱」的測試分類，撞上 task-004 新增的系統預設種子）、`backend/app/schemas/dashboard.py`（task-001 遺留的 E501 註解，順手一併修正）
- **問題**: 每個 task 的 worker 都只驗證自己 `affected_files` 內的測試（例如 task-028 只跑 `test_transactions.py`），個別執行皆綠燈；但用 `AGENTS.md § Build/Test/Lint` 規定的完整指令 `uv run pytest`（不帶檔案路徑，全套件跑）驗收時，才發現 17 個測試失敗 + 部分測試因級聯錯誤跳號。逐一排查後鎖定兩個根因：(1) `AccountCreateRequest`/`CategoryCreateRequest` 自 task-005/004 起 `color`/`icon` 為必填（無 default），但上述 4 個測試檔的帳戶/分類建立 helper 是各自獨立維護（未走共用 fixture），寫在這些 task 的 `affected_files` 之外，沒人被授權去補，累積成大量 422；(2) `test_recurring_service.py` 的測試分類固定命名「訂閱」，與 task-004 新增的系統預設種子分類同名，兩者在使用者建立當下的同一交易/儲存格內衝突，觸發 `uq_categories_user_uid_name` unique constraint 例外並以未捕捉的 500 等級錯誤形式擴散。
- **根因**: 拆解階段（`/propose-to-tasks`）以「檔案衝突邊界」為拆分主軸，個別 task 的 Acceptance 也只要求「該 task 相關的測試檔全綠」，沒有一個 task 的 Acceptance 涵蓋「全套件 `pytest`（不限路徑）過」這個組合驗收條件；task-004/005 改動 schema 必填欄位這種**橫向影響全部既有測試檔**的變更，在拆解當下沒有被辨識為需要額外掃描/追加受影響檔案的「破壞性變更」。
- **修正**: 4 個測試檔的帳戶/分類建立呼叫皆補上 `color`/`icon`；`test_recurring_service.py` 測試分類改名「測試訂閱服務」並註解說明避開系統種子清單原因；`dashboard.py` 註解拆成兩行符合 100 字元行寬。修正後 `uv run pytest`（全套件）從 105 passed / 17 failed / 6 errors → **122 passed / 6 errors**（剩餘 6 個 errors 皆為既有 async 連線池跨 event loop 重用問題，逐一單獨執行皆通過，非本次改動造成，已於 `tasks-v1.1.0.md` 頂部環境備註記錄為已知問題，不在本次修正範圍）。
- **rule**: NONE
- **後續**: reflect 候選：`/propose-to-tasks` 對「修改既有必填 schema 欄位」這類橫向變更，拆解時應追加「掃描全 repo 呼叫該 API 的既有測試/程式碼」步驟，而不只看新 task 自己要新增的檔案；長期建議把帳戶/分類建立的測試 helper 收斂成 `tests/factories.py` 之類的共用 fixture，避免同一段建立邏輯在多個測試檔各自維護、各自漂移。

## §8 — PIN 連續失敗鎖定機制從未真正持久化，安全承諾完全失效（task-026 e2e 執行中發現，阻斷性，已拆 task-030）

- **time**: 2026-09-09T08:00:00+08:00
- **commit**: pending（已拆 task-030 修正）
- **files**: `backend/app/services/auth_service.py`（`_verify_pin_or_raise`）、`backend/app/api/deps.py`（`get_db` 的 commit/rollback 生命週期，問題根源但不應直接改）
- **問題**: 本版對外承諾「PIN 連續輸入錯誤 5 次會鎖定 15 分鐘」（`→ propose-v1.1.0.md` 對外承諾、`design-spec.md` §12.2）。task-026 寫 e2e 時用 curl 直打 backend + psql 查表驗證，發現連錯 5 次後第 6 次仍回 401（不是預期的 429），DB 內 `pin_failed_attempts` 恆為 0，鎖定機制完全不生效。
- **根因**: `_verify_pin_or_raise` 在 PIN 錯誤時呼叫 `record_pin_failure()`（只 `flush()`）後緊接著 `raise AppError(401)`；例外往上拋到 `app/api/deps.py::get_db` 的 `except Exception: await session.rollback(); raise`，把剛才的 flush 一併回捲，失敗計數從未真正寫進資料庫。`backend/tests/api/test_auth_pin.py`（task-002）之所以顯示綠燈，是因為 `tests/conftest.py` 的 `db`/`client` fixture 用外層 transaction + rollback 做測試隔離，沒有複製正式 `get_db` 的「成功 commit / 失敗 rollback」生命週期——test double 與正式路徑分歧，造成假綠燈，這是整個 v1.1.0 過程中第一次被 e2e（走真實 HTTP 全生命週期）而非單元測試（走 test fixture）抓到的分歧案例。
- **修正**: 未修正（`auth_service.py` 不在 task-026 `affected_files` 內）。已拆 `docs/Tasks/v1.1.0/tasks/task-030-pin-lockout-persistence-fix.md`（CORE-068，優先序最高——這是安全性承諾），修正方向：`_verify_pin_or_raise` 記錄失敗/歸零計數後，在 `raise AppError` 之前明確 `await self.db.commit()`，讓側效應先落地再拋業務錯誤；不改動 `get_db` 通用例外處理（那對其他一般未預期例外的保護是對的）。
- **rule**: NONE
- **後續**: task-030 修正後解除；reflect 候選（1）「先記錄側效應、再刻意拋業務錯誤」這個模式，在 API 層規範上應該有明確寫法指引，避免下次新功能重蹈覆轍；（2）test fixture（`conftest.py` 的 `db`/`client`）與正式 `get_db` 生命週期分歧，應該有至少一條「跨 request 持久化」的合約測試守住，不能只靠 e2e 意外抓到。

## §9 — 設定 PIN 成功後從未呼叫 `rememberAccount`，PIN 快速登入入口永遠不出現（task-026 e2e 執行中發現，功能阻斷，已拆 task-031）

- **time**: 2026-09-09T08:00:00+08:00
- **commit**: pending（已拆 task-031 修正）
- **files**: `frontend/src/app/settings/page.tsx`（task-021，只解構 `forgetAccount` 未解構/呼叫 `rememberAccount`）、`frontend/src/app/login/page.tsx`（task-018，讀 `accounts` 決定要不要顯示 PIN 入口，因此永遠是空清單）
- **問題**: `useDeviceAccounts.rememberAccount`（task-014 已完成）從未被任何正式程式碼呼叫，`localStorage`（`device-accounts`）永遠是空清單，導致 `/login` 的「改用 PIN 快速登入」/ `<AccountSwitcherList>` 入口永遠不出現——使用者實際上完全走不到 PIN 登入畫面，這個版本最核心的需求之一（客製化數字鍵盤 + PIN 快速登入）在真實使用情境下不可達。task-018/task-021 各自的單元測試都通過，因為各自都是用測試 fixture 直接塞資料到 `useDeviceAccounts` 底層 `localStorage` 繞過真實流程去驗證 UI 呈現，沒有測到「設定 PIN 成功→這個帳號真的被記住」這一步的串接。
- **根因**: task-021（設定頁）與 task-014（PIN 前端串接）是同一波次（Wave 2/Wave 3）由不同 worker 平行完成，`rememberAccount` 這個 hook 方法存在，但「呼叫它」這個串接動作沒有被任何一個 task 的目標/Acceptance 明確要求，屬於拆解階段對「元件存在」與「元件被正確串接」兩者的落差。
- **修正**: 未修正（`settings/page.tsx` 不在 task-026 `affected_files` 內）。已拆 `docs/Tasks/v1.1.0/tasks/task-031-remember-device-account-wiring.md`（CORE-068，優先序高），修正方向：`settings/page.tsx` 首次設定 PIN（`POST /auth/pin`）成功後呼叫 `rememberAccount({ user_uid: me.user_uid, email: me.email })`。
- **rule**: NONE
- **後續**: task-031 修正後解除；reflect 候選（元件/hook 拆解時，若該元件的價值完全依賴「被某處呼叫」，Acceptance 應該明確包含「串接點」的驗證，不能只驗元件自身行為）。

## §10 — 2 支 v1.0.0 e2e 因 v1.1.0 改動變紅：登入導向 `/dashboard`、帳戶新增必填 `color`/`icon`（task-026 e2e 執行中發現，已拆 task-032）

- **time**: 2026-09-09T08:00:00+08:00
- **commit**: pending（已拆 task-032 修正）
- **files**: `frontend/e2e/multi-user-isolation.spec.ts`、`frontend/e2e/net-worth.spec.ts`（皆為 v1.0.0 task-018 產出，既存自 v1.0.0）
- **問題**: task-026 執行既有 e2e 全套件時，發現這兩支 v1.0.0 既有 e2e 現在會失敗：(1) 兩者皆斷言登入後導向 `/transactions`，但 task-018（登入頁重做）已把導向目標改成 `/dashboard`（對齊 v1.1.0 IA）；(2) `multi-user-isolation.spec.ts` 的 `createAccountViaApi()` 呼叫 `POST /accounts` 未帶 `color`/`icon`，撞上與 `fixed.md` §7 同一個根因（task-005 新增必填欄位）。CI 的 e2e job 目前因此必紅，與 task-026 新寫的 5 支 spec 無關。
- **根因**: 這是（既存自 v1.0.0）測試對登入導向目標的斷言，在 v1.1.0 改變該行為時沒有被同步更新，屬於「跨版本既有測試與新版本行為變更」的常見落差類型，與 §7 同一類根因（新必填欄位未同步到所有既有呼叫點）的再次出現，但這次是在 e2e 層。
- **修正**: 未修正（這兩支 e2e 不在 task-026 `affected_files` 內）。已拆 `docs/Tasks/v1.1.0/tasks/task-032-stale-e2e-specs-fix.md`（CORE-068）。
- **rule**: NONE
- **後續**: task-032 修正後解除；與 §7 同一個 reflect 候選（新增必填欄位這類橫向變更，拆解時應該掃描全 repo 含 e2e 在內的所有呼叫點，不只後端單元測試）。

## §11 — `GET /transactions` 逐筆呼叫 repository 查標籤，100 筆分頁打出最多 101 次 DB 往返（既存自 v1.0.0，使用者請求的改善優化建議掃描發現，已拆 task-033）

- **time**: 2026-09-11T16:00:00+08:00
- **commit**: pending（task-033 修正）
- **files**: `backend/app/api/v1/transactions.py`（`list_transactions()` 第 159-162 行，既存自 v1.0.0 該端點首次實作時就是這個寫法）、`backend/app/repositories/transaction_repository.py`（新增批次方法）
- **問題**: `list_transactions()` 分頁查完交易後，用 list comprehension 對每一筆交易各自呼叫一次 `repo.list_tags_for_transaction_uid(t.transaction_uid)` 撈標籤；`TransactionListFilter.limit` 上限 100，代表這個端點最多會發 1（分頁查詢）+ 1（count）+ 100（逐筆標籤）= 102 次 DB round-trip，違反 `→ BE-095`「service 禁在迴圈內呼叫 repository」。
- **根因**: `Transaction`/`Tag` 是透過 `transaction_tags` 關聯表手寫查詢，從未用 SQLAlchemy `relationship()`建模（`create_transaction`/`get_transaction`/`update_transaction` 各自單筆場景下逐筆查詢沒有 N+1 問題，容易讓人忽略 list 端點分頁後同一段程式碼會被放大到最多 100 倍），task-001（v1.0.0）實作 `GET /transactions` 時直接沿用單筆場景的 `list_tags_for_transaction_uid` 呼叫方式，沒有意識到需要為列表場景另外設計批次查詢。
- **修正**: `TransactionRepository` 新增 `list_tags_by_transaction_uids(transaction_uids)`，用單次 `transaction_tags.c.transaction_uid.in_(...)` JOIN 查詢撈整頁的標籤，回傳 `dict[UUID, list[Tag]]`；`list_transactions()` 改呼叫一次批次方法，不在迴圈內呼叫 repository。單筆場景（`get_transaction`/`create_transaction`/`update_transaction`）維持原本的 `list_tags_for_transaction_uid`（原本就只查一次，不受影響）。新增 `test_list_transactions_returns_correct_tags_per_item` 驗證批次映射不會把不同交易的標籤配錯。
- **rule**: BE-095
- **後續**: 已解除。reflect 候選：手寫關聯表（未用 SQLAlchemy `relationship()`）的多對多查詢，在新增任何「列表」端點時應該預設檢查是否需要對應的批次查詢方法，避免沿用單筆場景的寫法直接放進迴圈。

## §12 — 補上 `POST /auth/logout`，解除 §4 記錄的既存缺口（使用者請求的改善優化建議掃描發現，已拆 task-034）

- **time**: 2026-09-11T16:00:00+08:00
- **commit**: pending（task-034 修正）
- **files**: `backend/app/api/v1/auth.py`、`backend/tests/api/test_auth.py`、`frontend/src/lib/api/authApi.ts`、`frontend/src/app/settings/page.tsx`、`frontend/src/app/settings/page.test.tsx`
- **問題**: 同 §4——`backend/app/api/v1/auth.py` 從未提供 `POST /auth/logout`，設定頁「登出」只能清前端 RTK Query 快取並導向 `/login`，httpOnly `access_token` cookie 本身要等 8 小時 TTL 自然過期，裝置遺失時無法立即撤銷該裝置的登入態。
- **根因**: 見 §4（v1.0.0 propose 範圍從未規劃登出功能，後端從未實作對應 endpoint；`app/core/cookies.py::clear_jwt_cookie()` 其實早就存在，但因為沒有任何路由呼叫它，一直是死代碼）。
- **修正**: `auth.py` 新增 `POST /auth/logout`，呼叫既有的 `clear_jwt_cookie()` 清 cookie；不要求登入態（未帶 cookie 呼叫也回 200，冪等）。前端 `authApi.ts` 新增 `useLogoutMutation`，`settings/page.tsx` 的 `handleLogout` 改為先呼叫該 mutation（失敗也不擋登出流程）再清快取、導回 `/login`，移除原本說明「後端缺口」的註解。新增後端測試 `test_logout_clears_cookie_and_revokes_session`（驗證登出後 `Set-Cookie: access_token=""; Max-Age=0` 且 `/auth/me` 變 401）與 `test_logout_without_cookie_still_succeeds`；前端 `settings/page.test.tsx` 新增登出成功／登出 API 失敗兩種情境的測試。
- **rule**: NONE
- **後續**: §4 已解除，不再是開放缺口。

## §13 — `test_triggering_twice_in_same_month_is_idempotent` 在乾淨 main 分支上穩定失敗，根因是 e2e 測試殘留資料污染共用 dev DB，非程式邏輯 bug（使用者請求的改善優化建議掃描過程中意外發現，已清除污染資料）

- **time**: 2026-09-11T16:00:00+08:00
- **commit**: `cb8fd8e`（DB 資料清除，非程式碼修正；此條目本身的文字修正隨後續 commit 一併記錄）
- **files**: `frontend/e2e/recurring-interval.spec.ts`（污染源：建立測試資料後從未清除）；`backend/app/repositories/recurring_rule_repository.py::list_pending_for_year_month()`（刻意不分使用者的全域查詢，設計正確，非本條目要修的對象）
- **問題**: 驗證 task-033/034 修正時，為了排除「全套件 pytest 既有 event-loop flake」（`tasks-v1.1.0.md` 環境備註）造成的假訊號，逐一排查全套件測試結果，發現 `test_triggering_twice_in_same_month_is_idempotent` 這個測試本身（非 flake）會穩定失敗：規則第三次觸發（`as_of=2026-09-28`）預期回傳空清單（月粒度冪等），實際卻多出 3 筆交易。在**完全乾淨的 main 分支**單獨執行同一測試也重現一樣的失敗，一度誤判為 `RecurringService`/`RecurringRuleRepository` 的邏輯回歸（見本條目先前版本）。
- **根因**: 實際排查後**並非程式邏輯 bug**。`list_pending_for_year_month()` 是刻意設計成不分使用者的全域查詢（系統排程語意：「掃描所有到期規則」），這個設計本身正確。真正原因是 dev 資料庫（測試與本機開發共用同一份，非獨立 test DB）裡累積了 3 個從未清除的 e2e 測試殘留帳號（`e2e-recurring-1788909949018-508369@example.com` 等 3 個，2026-09-08 由 `frontend/e2e/recurring-interval.spec.ts` 建立，各帶一條「每兩週訂閱」規則、`anchor_date=2026-01-05`、週期 2 週）。這 3 條規則的雙週循環數學上恰好落在 `2026-09-28`（266 天 = 38×7，週期數為偶數，符合到期條件），與測試自己建立的規則一起被 `list_pending_for_year_month()` 掃進候選清單，造成「多 3 筆」。`recurring-interval.spec.ts` 建立測試使用者/規則後從未在測試結束時清除，是這次污染的直接來源。
- **修正**: 直接在 dev DB 清除這 3 個殘留 e2e 帳號（`recurring_rules` 6 筆、`accounts` 3 筆、`categories` 27 筆、`user_credentials` 3 筆、`users` 3 筆，依 FK 順序刪除；已核對這 3 個帳號的 `transactions`/`budgets`/`liabilities`/`financial_assets`/`tags` 皆為 0 筆，且未動到使用者自己真實帳號（`8938059d-...`）的 6 條真實固定收支規則）。清除後重跑 `test_recurring_service.py`：原本失敗的測試轉綠（14 passed，僅剩已知的 event-loop flake 5 個 error，與此問題無關）。**未修改** `recurring-interval.spec.ts` 補加測試結束清理——使用者這次只要求清資料，補測試清理留待下一版視情況處理。
- **rule**: NONE
- **後續**: 這是本次未解決的殘留風險：`recurring-interval.spec.ts`（以及可能其他 e2e spec）仍然沒有測試結束清理，之後再次執行 e2e 又會留下新的殘留帳號，未來換個日期組合仍可能重新巧合命中並讓其他測試看起來「回歸」。reflect 候選：(1) e2e spec 應在 `afterEach`/`afterAll` 清除自己建立的資料，或至少歸戶到專屬前綴方便定期清除；(2) 更根本的作法是 e2e 改用獨立於一般開發/整合測試的資料庫，避免共用 dev DB 造成跨測試污染，這類「系統排程語意、不分使用者」的 repository 方法（`list_pending_for_year_month` 等）特別容易受害。

## §14 — `RecurringRuleCreateRequest`/`UpdateRequest` 的 `description`/`payment_method` 仍是 `min_length=1`，task-028 決議未同步到固定收支（既存自 v1.1.0 task-002，使用者請求發現，已拆 task-035）

- **time**: 2026-09-11T17:00:00+08:00
- **commit**: pending（task-035 修正）
- **files**: `backend/app/schemas/recurring_rule.py`（既存自 task-002：`RecurringRuleCreateRequest` 第 19/22 行、`RecurringRuleUpdateRequest` 第 36/39 行皆為 `Field(min_length=1, ...)`）、`backend/tests/api/test_recurring_rules.py`
- **問題**: 使用者反映「新增所有交易紀錄的明細不用必填」。一次性交易（`TransactionCreateRequest`/`TransactionUpdateRequest`）的 `description`/`payment_method` 已在 task-028（`fixed.md` §5）拿掉 `min_length=1`，但固定收支（`RecurringRuleCreateRequest`/`RecurringRuleUpdateRequest`）從未同步這個決議——兩者共用同一個 `frontend/src/components/transactions/TransactionFormDialog.tsx` 表單（`isRecurring` 切換），前端 zod schema 對兩個欄位皆無 `.min(1)`，一次性交易可以留白送出，但切到「固定收支」模式留白送出會被後端 422 拒絕，使用者體驗不一致。
- **根因**: task-028 拆解時 `affected_files` 只列了 `backend/app/schemas/transaction.py`，沒有掃到 `recurring_rule.py` 裡定義相同兩個欄位、相同 `min_length=1` 問題的姊妹 schema——task-002（固定收支後端）與 task-028（修正一次性交易的必填限制）是不同時間點的不同 task，task-028 解決當下没有回頭檢查「還有哪裡也定義了 description/payment_method 的必填規則」。
- **修正**: `recurring_rule.py` 的兩個 schema 皆拿掉 `min_length=1`（同 task-028，不改型別、不做 nullable，DB 欄位本來就是 `NOT NULL` 但接受空字串）。新增 `test_create_recurring_rule_with_blank_description_and_payment_method`、`test_update_recurring_rule_can_clear_description_and_payment_method` 驗證留白建立/更新皆成功。
- **rule**: BE-023
- **後續**: 已解除。reflect 候選：與 §7/§10 是同一類根因的第三次出現（欄位層級的規則變更，拆解/修正當下只看到當次觸發的那個 schema，沒有掃描 repo 內同語意的姊妹欄位）——建議之後任何「放寬/收緊某個欄位驗證規則」的 task，Acceptance 應該明確要求先 `grep` 同欄位名在其他 schema 檔的定義，列出全部命中處再決定是否一併處理。

## §15 — 帳戶餘額後端/型別層早已支援直接編輯，前端從未提供入口（既存自 v1.0.0/task-005，使用者請求發現，已拆 task-036）

- **time**: 2026-09-11T18:00:00+08:00
- **commit**: pending（task-036 修正）
- **files**: `frontend/src/components/accounts/AccountCard.tsx`、`frontend/src/app/accounts/page.tsx`（既存自 v1.0.0：`commitAccountUpdate` 從一開始就只接受 `{ name?, color?, icon? }` 三個欄位）
- **問題**: 帳戶建立後，餘額只能透過交易間接調整（收入/支出/轉帳自動同步），沒有任何地方能讓使用者直接手動修正餘額（例如對帳發現誤差、初始資料遷移需要修正）。但 `backend/app/schemas/account.py::AccountUpdateRequest.balance` 與 `frontend/src/lib/api/accountsApi.ts::AccountUpdateRequest.balance` 兩層都早已宣告這個欄位可選填傳入，`account_repository.py::update_fields` 也已正確處理（直接覆寫 `account.balance`，無其他 side effect）——換句話說，這個功能在資料層/型別層已經「存在」了一個版本，只是從未有 UI 呼叫過，是純粹的前端串接缺口。
- **根因**: `frontend/src/lib/api/accountsApi.ts` 第 63-64 行的既有註解「改名/改色/改圖示不需通過重建帳戶流程...四欄位皆各自 optional」明確提到四個欄位（含 balance），但當時（v1.0.0 task-005 前端串接階段）實際串接 `commitAccountUpdate` 時只挑了三個欄位（name/color/icon）寫進 UI，balance 的 UI 入口被遺漏，之後也沒有任何後續 task 回頭補上，形成「型別/schema 已就緒但功能沒有出口」的落差，直到使用者實際想對帳修正餘額時才發現。
- **修正**: `AccountCard.tsx` 新增「餘額」輸入框（比照既有「名稱」欄位 draft + blur/Enter 提交慣例；`type="number" step="0.01"`，允許負數，格式驗證 `BALANCE_PATTERN = /^-?\d+(\.\d*)?$/`——比 `TransactionFormDialog.tsx` 的 `AMOUNT_PATTERN` 少了 `>0` 限制，因為信用卡類帳戶餘額本來就可能是負數）；`app/accounts/page.tsx` 的 `commitAccountUpdate` patch 型別與 `<AccountCard>` 呼叫點加上 `balance`/`onBalanceChange`。不改動後端（schema/repository 本來就支援）。
- **rule**: NONE
- **後續**: 已解除。reflect 候選：「schema/型別層已宣告的欄位」與「UI 是否真的有入口串接」之間的落差，這是本版第二次出現類似模式（第一次是 §9 的 `rememberAccount` 從未被呼叫）——建議 task 拆解 Acceptance 針對「新增/擴充某個 mutation 的可選欄位」這類情境，明確要求列出「哪些 UI 元件需要對應串接」，而不是只驗證 schema/型別本身編譯過。

## §16 — 預算後端 PATCH/DELETE 早已完整實作並有測試，前端從未串接編輯/刪除入口（既存自 v1.0.0/task-023，使用者請求發現，已拆 task-039）

- **time**: 2026-09-12T09:00:00+08:00
- **commit**: pending（task-039 修正）
- **files**: `frontend/src/lib/api/budgetsApi.ts`（既存自 v1.0.0：只 export `useListBudgetsQuery`/`useCreateBudgetMutation`/`useGetBudgetSummaryQuery` 三個 hook）、`frontend/src/app/budgets/page.tsx`（`BudgetProgressCard` 只讀，無任何編輯/刪除 UI）
- **問題**: 使用者建立預算後找不到修改上限金額或刪除預算的入口。但 `backend/app/api/v1/budgets.py` 的 `PATCH /budgets/{uid}`（更新上限金額）與 `DELETE /budgets/{uid}`（軟刪）本來就存在，且 `backend/tests/api/test_budgets.py` 的 `test_update_budget_limit`／`test_delete_budget_is_soft_delete` 早就驗證通過——這是與 §15（帳戶餘額）完全同一類根因的第三次出現（第一次是 §9 `rememberAccount`）：後端/測試都齊全，純粹是前端從未呼叫。
- **根因**: v1.0.0 task-023（預算頁視覺重新套用）的 `affected_files` 只列 `app/budgets/page.tsx`／`page.test.tsx`，且該 task 依 design-spec §9.5 定調「只做視覺重新套用（沿用既有資料邏輯/API 呼叫）」，範圍內從未要求新增編輯/刪除功能；再往前追，更早期實作 `PATCH`/`DELETE` 端點的 task 本身只負責後端，沒有對應的前端串接 task 接手，兩邊各自「做完自己的部分」但沒有 task 真正把二者串起來。
- **修正**: `budgetsApi.ts` 新增 `useUpdateBudgetMutation`／`useDeleteBudgetMutation`；`BudgetProgressCard` 新增編輯（✎ 展開上限金額輸入框，draft + blur/Enter 提交，同 `AccountCard.tsx` 慣例）與刪除（✕ 走 `<ConfirmDialog>`，同 accounts/categories 頁慣例）。不改動後端。
- **rule**: NONE
- **後續**: 已解除。reflect 候選：與 §15 同一個候選的第三次驗證——建議盤點全站其他「有後端 CRUD 但前端只做部分」的資源（例如分類、標籤等），一次性掃過而非等使用者一個一個發現。

## §17 — Dashboard「結餘」等負值金額卡片，負號會被瀏覽器單獨斷成一行（使用者截圖回報，已拆 task-040）

- **time**: 2026-09-12T11:30:00+08:00
- **commit**: pending（task-040 修正）
- **files**: `frontend/src/components/dashboard/StatTile.tsx`、`frontend/src/app/dashboard/page.tsx`、`frontend/src/components/dashboard/NetWorthCard.tsx`
- **問題**: 使用者截圖回報 Dashboard「結餘」卡片（收入 0、支出 NT$48,213，結餘應為 `-NT$48,213`）畫面上「-」單獨顯示在一行、「NT$48,213」另起一行，視覺上像是排版壞掉。
- **根因**: `StatTile.tsx::formatAmount()` 組出的字串（例如 `-NT$48,213`）沒有加 `whitespace-nowrap`；瀏覽器預設的 Unicode 換行規則（UAX#14）把「連字號/負號後面接字母」視為合法斷行點（`-` 後面接 `N`），窄卡片 + hero 大字級（`結餘` 卡在 mobile 是 `text-3xl` 的 Hero 卡）最容易讓文字寬度超出容器而在這個點換行。同一種寫法（`sign + NT$ + 千分位數字`）也用在 `dashboard/page.tsx` 的交易清單金額（`transactionAmountClassName`）與 `NetWorthCard.tsx` 的 `NetWorthRow`（總資產/總負債/淨資產都可能是負值），三處都有同樣風險，一併檢查修正。
- **修正**: 三處的金額文字容器都加上 `whitespace-nowrap`：`StatTile.tsx` 的 `statValueClassName`、`dashboard/page.tsx` 的 `transactionAmountClassName`、`NetWorthCard.tsx` 的 `NetWorthRow` span。新增 `StatTile.test.tsx` 測試案例驗證負值 + hero 情境有 `whitespace-nowrap` class。
- **rule**: NONE
- **後續**: `whitespace-nowrap` 本身沒錯，但暴露了 §18 記錄的另一個既存版面問題（desktop 結餘卡字級跟欄寬不成比例），見 §18。reflect 候選：任何「符號 + 貨幣代碼/前綴 + 數字」組成的顯示字串（尤其負號後面接字母的情況，如 `-NT$`、`-USD` 等）都應該預設加 `whitespace-nowrap`，避免同一類 bug 在其他語系/貨幣前綴下再次出現；`formatAmount()` 若之後真的落地共用 `utils/format.ts`（→ FE-044 既有備註），建議連同呼叫端的容器樣式慣例一併整理成一份可重用的 `<AmountText>` 元件，而不是每個呼叫端各自記得加 class。

## §18 — desktop 結餘卡跟其他卡等寬卻用更大字級，長數字/負值加上 §17 的 whitespace-nowrap 後會超出卡片邊界（使用者截圖回報，已拆 task-040 追加修正）

- **time**: 2026-09-12T13:55:00+08:00
- **commit**: pending（task-040 追加修正）
- **files**: `frontend/src/components/dashboard/StatTile.tsx`（`statValueClassName` 的 `hero` variant）
- **問題**: §17 修正（加 `whitespace-nowrap`）上線後，使用者截圖回報「結餘」卡片文字（`-NT$48,213`）在 desktop 4 欄並排版面下超出卡片邊界（往右溢出、貼到「預算結餘」卡）。這是 §17 修正的直接副作用：原本 `whitespace-nowrap` 之前，放不下的文字會「醜但至少留在版面內」地被瀏覽器換行；禁止換行後，同一段放不下的文字改成「超出容器溢出去」，兩者都不對，但後者在等寬 4 欄版面下視覺更嚴重。
- **根因**: `StatTile.tsx` 的 `hero` variant 原本是 `true: 'text-3xl lg:text-4xl'`（`lg:` 起用比其他卡（`text-3xl`）更大一級的 `text-4xl`）。這個字級差異的設計前提是「結餘卡比其他卡寬」——mobile 版確實如此（`dashboard/page.tsx` 給結餘卡 `col-span-2` 雙倍寬），但 `lg:` 起（`lg:grid-cols-4`）結餘卡的 className 改回 `lg:col-span-1`，變成跟其他三張卡等寬，字級卻沒有跟著降回等寬卡片該用的 `text-3xl`，形成「同寬卻用更大字」的版面矛盾。金額位數少、且都是正值時字串短，恰好還塞得進去所以沒被發現；直到收支相減出現 6 位數負結餘（`-NT$48,213`，10 字元）才第一次真正超出。
- **修正**: `hero` variant 的 `lg:` 字級從 `text-4xl` 改回 `text-3xl`（跟其他三張卡的 `lg:text-3xl` 一致），只保留 mobile 的放大（`text-3xl` vs 其他卡的 `text-2xl`，此時仍有 `col-span-2` 雙倍寬撐得住）。更新 `StatTile.test.tsx` 既有的字級斷言（`lg:text-4xl` → `lg:text-3xl`）。
- **rule**: NONE
- **後續**: 已解除。reflect 候選：`hero`/`col-span` 這類「字級與版面寬度綁定假設」的 variant，應該在拆分行動端/桌機兩種寬度時同步檢查兩邊是否都成立，而不是預設兩個尺寸各自獨立設定；design-spec §2.5 若要保留 desktop `text-4xl` 的原始設計意圖，需要先確認 4 欄等寬版面能不能撐住最長可能字串（含負值/大數字），否則設計稿與可用寬度會持續衝突。

## §19 — 交易清單沒有顯示分類圖示（使用者回報）

- **time**: 2026-11-01T23:59:00+08:00
- **commit**: pending
- **files**: `frontend/src/components/TransactionList.tsx`、`frontend/src/components/common/EntityIcon.tsx`、`frontend/src/lib/api/transactionsApi.ts`
- **問題**: 網頁交易頁面的桌機表格與行動卡片只有分類文字，看不到分類圖示；iOS App 同一清單有圖示。
- **根因**: `TransactionList` 從未使用 `EntityIcon`，`CategoryOption` 型別也沒收後端已回傳的 `icon`/`color`，屬功能缺漏而非資料問題。
- **修正**: `CategoryOption` 補 `color`/`icon`；`EntityIcon` 新增 `sm`（32px）；表格分類欄與行動卡片左側顯示圖示，規則同 iOS：分類圖示、轉帳固定 `bank`、找不到分類退回 `other`（後兩者用 `--color-chart-other`）。自訂圖示沿用 `EntityIcon` 處理。
- **rule**: NONE
- **後續**: 已解除。

## §21 — 總覽在平板直向 / 橫向手機 / 平板橫向 / 桌機出現 230~531px 水平捲動（使用者請求「記帳網站 RWD」，Playwright 多寬度稽核發現）

（§20 已由未合併的 `fix/react-doctor` 分支使用，本條跳號避免合併撞號。§21~§26 同一次稽核發現，各一個根因。）

- **time**: 2026-11-18T11:30:00+08:00
- **commit**: `ecdd1dc`，併入 main `84bd8a9`
- **files**: `frontend/src/components/common/AppShell.tsx`、`frontend/e2e/rwd-layout.spec.ts`（新增）
- **問題**: 以大金額 / 長名稱 / 長備註資料在 320~1920 共 9 種寬度掃全部頁面：總覽在 768、844x390、1024、1280 分別多出 530、470、230、35px 左右的水平捲動，其他頁面正常。
- **根因**: task-009 建立的 `AppShell` 在 `md:` 起是 `flex` 橫排（Sidebar + `<main className="flex-1">`），`<main>` 沒有 `min-w-0`；flex 子項的最小寬度預設等於內容寬，recharts 量到的寬度與 `whitespace-nowrap` 的金額會把 `<main>` 撐超過剩餘空間。手機版不是 flex 橫排所以沒事，元件測試在 jsdom 量不到版面所以沒抓到。
- **修正**: `<main>` 加 `min-w-0`。新增 e2e `rwd-layout.spec.ts` S-RWD-01（6 種寬度 × 10 頁不得有水平捲動），改前對線上 3 紅、改後全綠。
- **rule**: NONE
- **後續**: 已解除。reflect 候選：版面類修正一律附多寬度 e2e，jsdom 單元測試不算驗收；`flex-1` 主內容區預設加 `min-w-0`。

## §22 — 收支卡八位數金額被裁（使用者請求「記帳網站 RWD」，同 §21 稽核）

- **time**: 2026-11-18T11:30:00+08:00
- **commit**: `ecdd1dc`（初修）、`ffd3d90`（審查後補強），併入 main `84bd8a9`
- **files**: `frontend/src/components/dashboard/StatTile.tsx`、`frontend/src/components/dashboard/StatTile.test.tsx`、`frontend/src/app/dashboard/page.tsx`、`frontend/src/app/dashboard/page.test.tsx`、`docs/Tasks/v1.1.0/design-spec.md`
- **問題**: 320 / 390 手機與 768 平板，收入 / 支出卡放 `NT$12,345,679` 這類八位數金額時被裁掉。
- **根因**: task-016 的 `StatTile` 字級固定 `text-2xl` / `text-3xl`，加上 §17 的 `whitespace-nowrap`；半寬卡片（320 寬時內容約 104px）放不下。§18 只處理了桌機 hero 卡，沒有把「字級要跟可用寬度一起檢查」推廣到手機半寬卡。
- **修正**: 1. 卡片設 `@container`，數值帶 `--chars`（字數），字級 `clamp(0.875rem, 100cqi/(字數×0.62), 原上限)`，下限 14px（FE-059），保留 nowrap；2. 窄於 360px 收支卡改單欄（`grid-cols-1 min-[360px]:grid-cols-2`，跨欄改 `min-[360px]:col-span-2`，單欄時不能有 `col-span-2` 否則長出隱含第二欄）；3. design-spec §2.5 字級表、§9.2 RWD 對應同步（→ §28）。`StatTile.test.tsx`、`dashboard/page.test.tsx` 的 class 斷言改成新寫法下的同一需求；e2e S-RWD-02（數字不裁切且字級 ≥14px）。
- **rule**: FE-059、FE-064
- **後續**: 已解除。十位數以上金額在窄卡片碰到 14px 下限仍會超出，屬極端值不處理。

## §23 — 平板橫向帳戶卡的編輯 / 刪除鈕被擠出卡片（同 §21 稽核）

- **time**: 2026-11-18T11:30:00+08:00
- **commit**: `ecdd1dc`，併入 main `84bd8a9`
- **files**: `frontend/src/components/accounts/AccountCard.tsx`
- **問題**: 1024 寬三欄時，長數字餘額（如 `1234567890.12`）把編輯 / 刪除鈕推出卡片右緣，整頁多出 2~15px 水平捲動。
- **根因**: task-020 的 `AccountCard` 文字欄沒有 `min-w-0 flex-1`、按鈕欄沒有 `shrink-0`；不含空白的長數字無法換行，只能把同列元素往外推。
- **修正**: 文字欄 `min-w-0 flex-1`、名稱 `break-words`、餘額 `break-all tabular-nums`、按鈕欄 `shrink-0`。e2e S-RWD-03（6 種寬度按鈕都在卡片內，且至少找到 6 顆）。
- **rule**: NONE
- **後續**: 已解除。

## §24 — 手機交易卡長備註撐高整張卡、金額與幣別被拆字（同 §21 稽核）

- **time**: 2026-11-18T11:30:00+08:00
- **commit**: `ecdd1dc`（初修）、`ffd3d90`（審查後補強），併入 main `84bd8a9`
- **files**: `frontend/src/components/TransactionList.tsx`（`TransactionCard`）、`docs/Tasks/v1.1.0/design-spec.md`
- **問題**: 長備註不截斷，一筆可拉到整個螢幕高；金額欄 `{amount} {currency}` 同一行，窄螢幕把「TWD」拆成「T / WD」，320 寬時「日期・分類」只剩約 76px 被截掉分類。
- **根因**: 交易清單重做（`6b145a9`）時行動卡文字欄沒限行數，金額與幣別放同一個可換行的 span，左右欄沒有寬度分配。
- **修正**: 第一行 `truncate`、備註 `line-clamp-2`、帳戶名另起一行 `truncate`（審查後補，避免被備註省略號吃掉）；金額數字 `whitespace-nowrap`（手機 `text-base`、`sm:text-lg`），幣別另起一行 `text-sm`（FE-059 禁必讀資訊用 `text-xs`）。design-spec §9.3 行動端卡片描述同步（→ §28）。e2e S-RWD-04（備註 ≤2 行、文字不壓到金額、≥375 寬第一行不截斷、帳戶名獨立可見）。
- **rule**: FE-059
- **後續**: 已解除。交易卡 / 帳戶卡金額仍是後端原字串（`50000.00`、無千分位），與總覽 `NT$50,000` 不一致，另議。

## §25 — 總覽期間選擇器手機字級 14px，iPhone 點下去會自動放大（同 §21 稽核）

- **time**: 2026-11-18T11:30:00+08:00
- **commit**: `ecdd1dc`，併入 main `84bd8a9`
- **files**: `frontend/src/components/dashboard/PeriodSelector.tsx`
- **問題**: 期間 `select` 與月份 `input` 在手機是 14px；iOS Safari 對小於 16px 的輸入框聚焦時會自動放大頁面。
- **根因**: task-016 的 `CONTROL_CLASS` 套用 FE-059「mobile 密集元素 `text-sm md:text-base`」，但該條沒有區分「輸入框」；其他頁表單用 `text-base` 所以只有這裡出事。
- **修正**: `CONTROL_CLASS` 一律 `text-base`。e2e S-RWD-05（手機寬度所有頁面的輸入框字級 ≥16px）。
- **rule**: NONE
- **後續**: 已解除。reflect 候選：FE-059 補一句「輸入框 / select / textarea 在 mobile 也必須 ≥16px（iOS 聚焦放大）」。

## §26 — 獨立的文字連結 / 按鈕只有 20px 高（同 §21 稽核）

- **time**: 2026-11-18T11:30:00+08:00
- **commit**: `ecdd1dc`，併入 main `84bd8a9`
- **files**: `frontend/src/components/dashboard/NetWorthCard.tsx`、`frontend/src/app/dashboard/page.tsx`、`frontend/src/app/assets/page.tsx`、`frontend/src/app/login/page.tsx`、`frontend/src/app/register/page.tsx`、`frontend/src/components/transactions/TransactionFormDialog.tsx`
- **問題**: 「查看全部」「查看全部 / 管理帳戶」「設定定期還款」「還沒有帳號？註冊」「已經有帳號？登入」「更多欄位」在手機與觸控平板只有 20px 高。
- **根因**: 這些是純文字連結 / 按鈕，只有字高、沒有撐高；FE-058 的 44px 規則在 task 驗收時只檢查了 icon 按鈕。
- **修正**: `inline-flex min-h-11 items-center`；桌機需要緊湊的兩處改用 `can-hover:min-h-0`（只有真的有滑鼠才縮，觸控平板維持 44px）。e2e S-RWD-06（320 / 390 / 768 高度 ≥44px，找不到目標即失敗）。
- **rule**: FE-058
- **後續**: 已解除。

## §27 — 行動交易卡：收支類型只靠顏色區分、卡片按鈕內又包刪除按鈕（§21~§26 獨立審查時發現，使用者要求一併修）

- **time**: 2026-11-18T12:20:00+08:00
- **commit**: `ffd3d90`，併入 main `84bd8a9`
- **files**: `frontend/src/components/TransactionList.tsx`（`TransactionCard`）、`frontend/src/components/TransactionList.test.tsx`、`docs/Tasks/v1.1.0/design-spec.md`
- **問題**: (1) 行動卡片金額只有顏色區分收入 / 支出 / 轉帳，沒有正負號或文字，讀屏與色覺障礙者分不出（WCAG 1.4.1）；(2) 整張卡片是 `role="button"`，裡面又包「刪除」按鈕；button 的子元素會被當成純內容，部分讀屏把「刪除」併進卡片名稱、無法單獨操作；刪除鈕名稱只有「刪除」，多筆時聽不出是哪一筆。
- **根因**: 交易清單重做（`6b145a9`）沿用 `CurvedCard interactive onClick` 把整張卡做成按鈕，再把刪除鈕放進去；design-spec §9.3 只寫「金額依收支類型上色」，桌機表格另有「收支類型」欄，所以行動卡缺文字類型一直沒被注意。
- **修正**: 卡片不再是 role=button，改成並列兩顆獨立按鈕：編輯按鈕包圖示與文字、用 `::after` 撐滿整張卡片（點卡片任何地方仍是編輯），名稱含 sr-only「收支類型 帶號金額 幣別」；畫面金額加正負號（收入 `+`、支出 `-`、轉帳不加，同 Dashboard 最近交易）並 `aria-hidden` 避免重讀；刪除鈕 `relative z-10` 疊在上層，名稱改「刪除 日期 明細」。單元測試 S-A11Y-01、S-A11Y-02 先紅後綠。正負號規則抽共用（→ §28 同批 chore）。
- **rule**: NONE（WCAG 1.4.1 / ARIA button 子元素為 presentational）
- **後續**: 已解除。iOS VoiceOver 實機未驗。另：全套 vitest 在 Pi 高負載（load ~10）時 `settings/page.test.tsx` PIN 兩案、`accounts/page.test.tsx` 新增帳戶偶發 5 秒逾時，main 上同樣會發生（連跑 3 次失敗 1 次），單獨跑皆過，非本次引入。

## §28 — §21~§27 修正改了版面與互動，design-spec 沒有同步（manager-project 思路審查發現）

- **time**: 2026-11-18T15:10:00+08:00
- **commit**: pending（分支 `chore/rwd-review-fixes`）
- **files**: `docs/Tasks/v1.1.0/design-spec.md`（§2.5、§9.2、§9.3）
- **問題**: 程式已改成金額字級自動縮放、窄於 360px 單欄、交易卡加正負號與兩顆按鈕，design-spec 仍寫 Hero `text-4xl`、「行動端垂直堆疊」、「金額依收支類型上色、明細/帳戶小字在下」，規格與程式兩個真相。§2.5 的 `text-4xl` 其實從 §18 起就已不符。
- **根因**: 修 bug 的路徑只要求寫 `fixed.md`，沒有「修正改到規格描述的行為時要同步 design-spec」這一步；§18 已發生過同類偏差而未回寫。
- **修正**: design-spec §2.5 字級表改成自動縮放規則並補輸入框 16px 一列；§9.2 RWD 對應補兩欄 / 單欄規則；§9.3 行動卡片改寫成現況並標「【預設，可改】」與來源日期。
- **rule**: CORE-071（既有規格實作偏差）
- **後續**: reflect 候選：fixed 條目新增必填欄「規格是否已同步：是 / 不涉及」，修正碰到 design-spec 有描述的行為時必須同 commit 更新。

## §29 — 金額正負號規則在三處各自定義（manager-project 思路審查發現）

- **time**: 2026-11-18T15:10:00+08:00
- **commit**: pending（分支 `chore/rwd-review-fixes`）
- **files**: `frontend/src/utils/format.ts`（新增）、`frontend/src/utils/format.test.ts`（新增）、`frontend/src/components/dashboard/StatTile.tsx`、`frontend/src/components/dashboard/StatTile.test.tsx`、`frontend/src/components/dashboard/NetWorthCard.tsx`、`frontend/src/app/dashboard/page.tsx`、`frontend/src/components/TransactionList.tsx`、`frontend/src/components/TransactionList.test.tsx`
- **問題**: `formatAmount` 放在 `StatTile.tsx` 被兩個外部檔引用；交易正負號在 `dashboard/page.tsx`（`signedTransactionAmount`）與 `TransactionList.tsx`（§27 新增的 `AMOUNT_SIGN`）各寫一份。
- **根因**: task-016 時 `utils/` 不在 affected_files 內，`formatAmount` 暫置 StatTile 並註明「落地後應整批搬過去」，之後一直沒搬；§27 新增正負號時沿用「就地寫」而非抽共用。
- **修正**: 新增 `utils/format.ts`（`formatAmount`、`transactionAmountSign`），三處改引用；`formatAmount` 的單元測試搬到 `utils/format.test.ts` 並補正負號三案；`TransactionList.test.tsx` 補「收入顯示 + 號、轉帳不加號、讀屏名稱帶類型」一案。畫面輸出不變。
- **rule**: FE-044
- **後續**: 已解除。

## §30 — RWD e2e 對正式站執行，正式 DB 留下 6 個測試帳號（manager-project 思路審查發現）

- **time**: 2026-11-18T15:20:00+08:00
- **commit**: pending（分支 `chore/rwd-review-fixes`）
- **files**: `frontend/e2e/rwd-layout.spec.ts`、`.github/workflows/e2e.yml`
- **問題**: `rwd-layout.spec.ts` 沒設 `E2E_BASE_URL` 時預設打 `localhost:3000`，在這台部署主機上就是正式站；§21~§27 驗證期間在正式 DB 建了 6 個 `e2e-rwd-*@example.com` 帳號與其壓力資料，沒有清理。
- **根因**: e2e 的預設目標沿用「本機 = 開發 stack」的假設，但這台主機的 3000 是正式服務；同類問題見本檔 §13（e2e 殘留污染共用 DB），當時只清資料、沒有在 spec 加防護。
- **修正**: 1. spec 開頭註明禁止對正式站執行，`test.skip` 除非設 `E2E_ALLOW_SEED=1`（無網路實測 23 個全部略過、不會註冊）；2. CI e2e workflow（全新 compose stack）設 `E2E_ALLOW_SEED: '1'`；3. 使用者同意後清除 6 個測試帳號：先備份 `_db-backups/expense-tracker-web-db-1/pre-e2e-rwd-cleanup-20261118.dump`，同一交易依外鍵順序實體刪除（交易 57、分類 35、標籤 60 等），真實帳號未動。
- **rule**: DB-012（實體刪除，依使用者要求，同 10-29 清測試帳號先例）
- **後續**: 其他 e2e spec 仍會對預設目標註冊帳號，未加同樣防護；本機要跑 e2e 應另起獨立測試 stack。

## §31 — DB engine 未隱藏 SQL 參數，非預期 DB 錯誤會把 email 印進 log（harness-scan `scan-261118152403` R-PII-001）

- **time**: 2026-11-18T15:45:00+08:00
- **commit**: pending（分支 `chore/rwd-review-fixes`）
- **files**: `backend/app/core/db.py`、`backend/tests/test_db_engine.py`（新增）
- **問題**: 登入查 email 時若 DB 斷線、逾時等非預期錯誤，`exceptions.py:57` 的 500 handler 以 `logger.exception` 記錄，SQLAlchemy 例外字串含 `[parameters: ('someone@x.com',)]`，可能連帶 `password_hash`。
- **根因**: `create_async_engine` 預設 `hide_parameters=False`；R-PII-001 只比對 log 呼叫裡的欄位名稱，抓不到經例外字串間接帶出的參數，前次掃描因此沒發現。
- **修正**: `create_async_engine(..., hide_parameters=True)`；新增 `tests/test_db_engine.py` 斷言 `engine.sync_engine.hide_parameters is True`（先紅後綠）。
- **rule**: DB-029、BE-053
- **後續**: BE-053 要求的全域 log 遮罩 filter（`app/core/logging.py`）仍未做，見 scan 報告第 4 章；reflect 候選：DB-029 或 BE-053 補「DB engine 必須 `hide_parameters=True`」。

## §32 — 支出分類圖例出現兩個「其他」，圓餅 / 長條圖對讀屏是沒有名稱的 application（使用者貼上總覽「支出分類」HTML 回報）

- **time**: 2026-11-18T16:00:00+08:00
- **commit**: pending（分支 `fix/pie-other-label`）
- **files**: `frontend/src/components/dashboard/CategoryPieChart.tsx`、`frontend/src/components/dashboard/CategoryBarChart.tsx`、`frontend/src/components/dashboard/CategoryPieChart.test.tsx`、`frontend/src/components/dashboard/ChartTypeSwitcher.test.tsx`、`docs/Tasks/v1.1.0/design-spec.md`
- **問題**: (1) 超過 8 類時圖例同時有使用者的「其他」分類（NT$4,500）與折疊桶「其他」（NT$250），分不出來；(2) svg 是 `role="application"`、`<title>`/`<desc>` 空白、可 Tab 進入，讀屏只聽到一個沒有名稱的應用程式；(3) 占比只畫在圖上，讀屏聽不到。
- **根因**: (1) 2026-11-01 折疊規則把桶名寫死成「其他」，沒對照 A17 系統預設分類也叫「其他」；(2) recharts 3 預設開啟 `accessibilityLayer`，圖表沒有提供名稱也沒有關掉；(3) 圖例設計時只當「對比度不足的 relief channel」（design-spec §2.3），沒有把它當讀屏的資料來源。
- **修正**: 1. 折疊桶改名「其餘 N 類」；2. 新增 `ChartFrame`（`aria-hidden`）包住圓餅 / 長條圖，並設 `accessibilityLayer={false}`；3. 圖例清單加 `aria-label="支出分類明細"`，每項加占比（<0.5% 顯示 `<1%`）；4. design-spec §2.3 同步。單元測試 S-CHART-01（桶名不重複）、S-CHART-02（圖例含占比與名稱）、S-CHART-03（圓餅 / 長條圖 aria-hidden、無 role=application）先紅後綠；`ChartTypeSwitcher.test.tsx` 斷言改成新桶名。
- **rule**: NONE（WCAG 1.1.1 / 4.1.2）
- **後續**: 折線圖（`TrendLineChart`）同樣是無名稱的 application，但圖例只有系列名、沒有數值，不能直接隱藏，需另做文字摘要（例：每期收入 / 支出表格），未處理。

## §33 — 總覽「支出分類」圓餅圖左右與下方留白過多（使用者回報「留空太多」）

- **time**: 2026-11-18T16:40:00+08:00
- **commit**: pending（分支 `fix/pie-whitespace`）
- **files**: `frontend/src/components/dashboard/CategoryPieChart.tsx`、`frontend/src/components/dashboard/ChartTypeSwitcher.tsx`、`frontend/e2e/dashboard-chart-layout.spec.ts`（新增）、`docs/Tasks/v1.1.0/design-spec.md`
- **問題**: 桌機 1280 寬時圖表區 595×240，圓餅外半徑只有 92px 置中，左右各空約 200px，圖例另起一段放下方；卡片又被同列「帳戶總覽」撐到 510px 高，底部空 74px。
- **根因**: 圓餅圖只有「圖在上、圖例在下」一種排法，沒有依可用寬度調整（task-016 依手機版設計後直接沿用到桌機，FE-064 卡片應依父容器寬度切版）；`ChartTypeSwitcher` 沒有吃滿卡片剩餘高度，grid 同列等高撐出的空間全部落在卡片底部。
- **修正**: 1. 圓餅圖外層 `@container`，`@md`（內寬 ≥ 448px）時改左右排：圓餅固定 256px 寬、圖例直式清單（`CategoryLegend layout="side"`，金額與占比靠右、最寬 320px、`@md:text-base`），兩者置中；2. 圓餅半徑放大（inner 58%、outer 90%）；3. `ChartTypeSwitcher` 外層與圖表容器 `flex-1`、圖表上下置中。長條圖不變。以攔截 API 的假資料截圖比對 390 / 768 / 1280 / 1920：1280 卡片底部空白 74px → 24px（= 內距），無水平溢出。新增 e2e S-CHART-04（桌機圖例在圓餅右側、底部只剩內距）、S-CHART-05（手機上下排），全程假資料、不寫 DB；改前對正式站 S-CHART-04 兩案紅、改後對預覽映像 3 案綠。
- **rule**: FE-064
- **後續**: 已解除。768 平板卡片內寬 432px 仍是上下排（未達 448px）。

## §34 — 負債還款不能還剛好，全額還清只能用刪除、刪除又不留交易（使用者回報；2026-12-01 補登）

- **time**: 2026-11-21T23:27:06+08:00
- **commit**: `9e1c83b`（併入 main `2c84040`）
- **files**: `backend/app/services/liability_service.py`、`backend/app/repositories/liability_repository.py`、`backend/app/schemas/liability.py`、`backend/app/api/v1/recurring_rules.py`、`frontend/src/app/assets/page.tsx`、`ios/ExpenseTracker/Features/More/AssetsView.swift`、`backend/tests/api/test_liabilities.py`
- **問題**: 還款金額必須嚴格小於剩餘金額，要還清只能刪除負債，但刪除不會留下還款交易，帳戶餘額也不會扣。
- **根因**: 還款功能設計時把「負債金額必須大於 0」（建立時的驗證）直接套用到還款後的狀態，沒有定義「還清」這個狀態該長什麼樣子。
- **修正**: 還款金額可等於剩餘金額；還清後負債保留、金額歸 0、顯示「已還清」、綁定的定期還款規則軟刪、再還款回 422；還款分類與支付方式改選填。情境 S-REPAY-01~07。
- **rule**: NONE
- **後續**: 修正當時沒有同步寫本條，2026-12-01 審查時補登（→ CORE-071）。已還清負債在 iOS 改不了名稱，見 `v1.2.0` propose。

## §35 — iOS 帳戶管理只能左滑刪除，使用者找不到刪除入口；首頁帳戶總覽超過 4 個看不到（使用者回報；2026-12-01 補登）

- **time**: 2026-11-11T10:42:09+08:00
- **commit**: `ebd78a4`（分支 `ios-accounts-expand`，已含在 `ios-liability-payoff`，尚未併 main）
- **files**: `ios/ExpenseTracker/Features/More/MoreView.swift`、`ios/ExpenseTracker/Features/Dashboard/DashboardView.swift`
- **問題**: 使用者找不到刪除帳戶的方法；首頁帳戶總覽只列前 4 個帳戶。
- **根因**: 刪除只做了左滑手勢這一個沒有任何視覺提示的入口；總覽列表寫死顯示數量，沒有展開方式。
- **修正**: 編輯畫面加「刪除帳戶」按鈕、長按選單與底部提示；總覽超過 4 個時顯示「顯示全部 N 個帳戶 / 收合」。
- **rule**: NONE
- **後續**: iOS 不在 harness 技術棧內，沒有對應規則；`MoreView` 內兩份重複的刪除邏輯待整理。

## §36 — 預算摘要不分幣別直接加總，外幣支出被當成新台幣，與總覽的預算結餘對不起來（既存自 v1.1.0）

- **time**: 2026-12-01T14:40:00+08:00
- **commit**: `2eee63f`
- **files**: `backend/app/services/twd_converter.py`（新增）、`backend/app/repositories/budget_repository.py`、`backend/app/services/budget_service.py`、`backend/app/api/v1/budgets.py`、`backend/app/services/dashboard_service.py`、`backend/tests/api/test_budgets.py`
- **問題**: 外幣帳戶的支出在預算頁以原幣數字計入已花金額（10 USD 算成 10 元），總覽的預算結餘卻是換算後的數字，同一個預算兩頁不同。
- **根因**: 外幣帳戶功能上線時，換算只寫在 `dashboard_service` 的私有方法裡；預算摘要走另一條獨立的加總路徑，當時沒有盤點到。同一個指標有兩條計算路徑，換算沒有單一來源。
- **修正**: 換算抽成共用的 `TwdConverter`；預算摘要先依帳戶幣別分組加總，再逐幣別換成新台幣後才與上限比較；匯率取不到時沿用總覽的 424。紅燈 4 failed（`'210.00' == '515.00'` 等）→ 綠燈 37 passed。
- **rule**: NONE
- **後續**: reflect 候選——新增幣別 / 單位這類橫切屬性時，必須盤點所有加總該欄位的查詢。另：總覽用 `transaction_date <= date_to`、預算摘要用 `< date_to`，邊界那一筆仍可能不一致，未處理。

## §37 — 外幣帳戶可以還負債，帳戶扣 N 外幣、負債扣 N 新台幣（既存自 v1.1.0）

- **time**: 2026-12-01T14:55:00+08:00
- **commit**: `6020d8e`、`a998977`
- **files**: `backend/app/services/liability_service.py`、`backend/app/api/v1/recurring_rules.py`、`backend/app/repositories/recurring_rule_repository.py`、`backend/app/services/recurring_service.py`、`backend/tests/api/test_liabilities.py`、`backend/tests/api/test_recurring_rules.py`、`backend/tests/services/test_recurring_service.py`
- **問題**: 負債沒有幣別欄、一律視為新台幣；從外幣帳戶手動還款或設定定期還款時，兩邊以同一個數字互抵，淨資產因此算錯。
- **根因**: 外幣帳戶上線時沒有盤點所有「帳戶金額直接抵另一個金額」的入口（手動還款、定期還款規則、排程產生），負債這一側沒有幣別可以比對。
- **修正**: 1. 手動還款、建立綁負債的規則，帳戶不是新台幣一律 422；2. 修改規則只在帳戶或負債的**值**與現值不同時檢查，既有的錯配規則仍可暫停、改金額或刪除（`a998977`；合併前掃描 `scan-261201140923` AD-010 指出表單一律會帶原帳戶，只看「有沒有帶欄位」仍會擋，已改為比對值）；3. 排程遇到既有錯配規則跳過不產生並記 warning。紅燈 4 failed（`200 == 422` 等）→ 綠燈 67 passed。
- **rule**: DB-039
- **後續**: 使用者決定先擋不加欄位；需要外幣負債時另開版本加幣別欄。與 §36 同類根因，同列 reflect 候選。

## §38 — 交易清單與單筆查詢沒有回傳轉帳的對方帳戶，畫面顯示「未知帳戶 → X」（既存自 v1.1.0）

- **time**: 2026-12-01T15:05:00+08:00
- **commit**: `0c729fc`
- **files**: `backend/app/repositories/transaction_repository.py`、`backend/app/api/v1/transactions.py`、`backend/tests/api/test_transactions.py`
- **問題**: 交易清單的轉帳列顯示「未知帳戶」，編輯轉帳時有一邊帳戶預填空白，iOS 清單顯示「?」。
- **根因**: `transfer_counterpart_account_uid` 只在建立 / 更新轉帳時填（當下兩列都在手上），讀取路徑沒有對應查詢，`_to_response` 的預設值是 None 所以漏掉不會報錯；後端測試只驗了建立時的回應，前端測試的假資料自己帶了這個欄位，兩邊都沒抓到（→ FE-066 契約漂移）。
- **修正**: 清單用本頁所有轉帳的 `transfer_group_uid` 一次批次查出對方列（不逐筆查，見 §11），單筆查詢共用同一個方法；一般收支列維持 null。紅燈 2 failed → 綠燈 30 passed。
- **rule**: FE-066
- **後續**: 前端假資料改由契約型別產生，列入 `v1.2.0`。

## §39 — `tasks-v1.1.0.md` 頂部同時寫「待批准（0/26）」與「全部完成」；原始範圍完成後的追加功能都沒有先改 propose

- **time**: 2026-12-01T15:20:00+08:00
- **commit**: pending
- **files**: `docs/Tasks/v1.1.0/tasks-v1.1.0.md`、`docs/Tasks/v1.1.0/propose-v1.1.0.md`
- **問題**: 進度檔第一行的狀態從拆解當天就沒更新過，與下方狀態行矛盾；`propose-v1.1.0.md` 一直是 Draft，Out of Scope 寫著「原生 App」「不寫任何程式碼」，之後卻做了 iOS App、自訂圖示上傳等十多項功能，沒有任何版本資料夾。
- **根因**: 使用者以對話逐次提需求，agent 每次都當成小改直接做，沒有判斷「這已經超出當版 In Scope」而停下來要求先改 propose；版本收口（狀態行、reflect）沒有任何機械檢查會提醒。
- **修正**: 使用者 2026-12-01 裁決 v1.1.0 視為已完成；狀態行對齊，`propose-v1.1.0.md` 加「變更紀錄」追認追加項目；新範圍改開 `v1.2.0`。
- **rule**: CORE-059
- **後續**: reflect 候選——收到新需求時先比對當版 In Scope，不在範圍內就開新版本或補變更紀錄。`docs/Tasks/reflect/` 至今是空的，v1.2.0 收口時跑 `/harness-reflect`。§20 保留給未併入的 `fix/react-doctor`。

