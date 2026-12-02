# reflect-report-261201152142

- **trigger**: version-end（v1.2.0 收口；本專案第一次 reflect，做跨版本整體歸納）
- **時間**: 2026-12-01 15:21（Asia/Taipei）
- **素材**: `docs/Tasks/v1.0.0/fixed.md`（6 條）、`v1.1.0/fixed.md`（38 條，§20 缺號為保留）、`v1.2.0/fixed.md`（1 條），共 45 條 / 3 版本
- **歷史報告**: 無（`docs/Tasks/reflect/` 先前只有 `.gitkeep`），無已決議候選需排除
- **HARNESS_HOME**: `harness-engineering-services/`；升規判準 CORE-081~085
- **候選摘要**: 13 個（強化 6 / 新增 4 / 修正 3 / 棄用 0）；公版 9、專案規則 2、公版+專案 1、scaffold 1（見各候選「落點」）

---

## 1. 統計（第一層，機械）

### 1.1 `rule:` 欄次數（全 rule 列出）

一條目可列多個 ID（v1.1.0 §22、§31），故表內次數合計 20，對應 18 條「有規則」條目；另 27 條為 NONE（45 = 18 + 27）。

| rule ID | 次數 | 出現版本 | 條目 |
| --- | --- | --- | --- |
| BE-023 | 3 | v1.0.0、v1.1.0 | v1.0.0 §1、v1.0.0 §2、v1.1.0 §14 |
| FE-059 | 2 | v1.1.0 | v1.1.0 §22、§24 |
| FE-064 | 2 | v1.1.0 | v1.1.0 §22、§33 |
| FE-012 | 1 | v1.1.0 | v1.1.0 §1 |
| FE-058 | 1 | v1.1.0 | v1.1.0 §26 |
| FE-044 | 1 | v1.1.0 | v1.1.0 §29 |
| FE-066 | 1 | v1.1.0 | v1.1.0 §38 |
| BE-095 | 1 | v1.1.0 | v1.1.0 §11 |
| BE-053 | 1 | v1.1.0 | v1.1.0 §31 |
| DB-049 | 1 | v1.0.0 | v1.0.0 §3 |
| DB-039 | 1 | v1.1.0 | v1.1.0 §37 |
| DB-029 | 1 | v1.1.0 | v1.1.0 §31 |
| DB-012 | 1 | v1.1.0 | v1.1.0 §30（實為「依使用者要求的例外」，非違反） |
| CORE-071 | 1 | v1.1.0 | v1.1.0 §28 |
| CORE-065 | 1 | v1.2.0 | v1.2.0 §1 |
| CORE-059 | 1 | v1.1.0 | v1.1.0 §39 |
| NONE | 27 | 三版 | v1.0.0 §4、§5、§6；v1.1.0 §2~§10、§12、§13、§15~§19、§21、§23、§25、§27、§32、§34、§35、§36；（v1.2.0 無） |

覆核：`rule:` 欄 45 條 = 18（含規則）+ 27（NONE，含 4 條帶註解的 `NONE（…）`）。所有被引用的規則 ID 在 `harness-engineering-services/rules/` 皆存在，無懸空 ID。

### 1.2 同一 rule ≥ 3 次（自動「強化」候選）

只有 **BE-023（3 次）**，但逐條看根因後**不成立為「強化 BE-023」**（見 §3 規範自身問題）：v1.0.0 §1、§2 的根因是 task 拆解遺漏（BE-023 只是症狀），v1.1.0 §14 是誤標。其真正根因歸入候選 2、候選 1。

### 1.3 `rule: NONE` 的 27 條可歸類情形

| 類別 | 條數 | 條目 | 對應候選 |
| --- | --- | --- | --- |
| 拆解 / 規格缺口（需求或串接面沒被拆出來） | 9 | v1.1.0 §3、§4、§5、§6、§7、§9、§10、§15、§16 | 候選 1、3 |
| 測試 / 環境 / 資料污染 | 4 | v1.0.0 §4；v1.1.0 §2、§8、§13 | 候選 4、5、8 |
| RWD / 視覺 / 無障礙 | 7 | v1.1.0 §17、§18、§21、§23、§25、§27、§32 | 候選 9、10 |
| 使用者回報的功能缺漏 / 補登 | 4 | v1.1.0 §12、§19、§34、§35 | 候選 12、13 |
| 橫切屬性（幣別）漏盤點 | 1 | v1.1.0 §36 | 候選 1、11 |
| 實作細節 / 部署設定 | 2 | v1.0.0 §5（CheckConstraint 雙重前綴）、§6（`NEXT_PUBLIC_API_URL` 寫死） | 見 §4（單次，未成案）；v1.0.0 §6 其實已有 FE-032 / CICD-054 可對應，標 NONE 偏寬 |

NONE 佔 60%，其中多數（拆解、測試替身、RWD）是同類根因重複，不是真的「沒有規則可標」，是規則落點缺口。

---

## 2. 候選

> 「落點」：公版 = `harness-engineering-services/rules/*`（屬另一 repo，需走公版 PR）；專案 = `docs/Rules/*.md`（`PROJ-NNN`，目前只有 PROJ-001）。規則 ID 為建議，下一連號依 2026-12-01 現況：CORE-147、FE-067、BE-097、DB-062、CICD-088、PROJ-002。

## 候選 1 — 橫切屬性 / 欄位規則變更，須盤點所有入口

- **類型**：新增
- **落點**：公版（`rules/00-core/10-propose-tasks-fixed.md § 拆解`，建議 `CORE-147`，同步更新該檔 frontmatter `rules:`）
- **來源**：v1.1.0 §7、§10、§14、§36、§37；佐證類似根因 v1.1.0 §5（只核對 DB 層沒核對 API schema 層）、v1.0.0 §3（平行 migration 檔案不重疊卻在 alembic graph 衝突）
- **pattern**：同類根因 6 次：變更一個「橫向屬性」（必填欄位、驗證規則、幣別）時，只改觸發當下看到的那一處，沒有 grep 全 repo 的同語意入口。§7（新必填 `color/icon` → 4 個測試檔 helper 漏）、§10（同根因，e2e 層再發）、§14（同欄位同驗證，姊妹 schema 漏）、§36（預算摘要不分幣別，與總覽兩條加總路徑）、§37（外幣帳戶還負債，三個互抵入口漏）。fixed 自己已三度標註「同一類根因」（§10 指 §7、§14 指 §7/§10、§37 指 §36）。跨 v1.0.0（§3 邏輯層衝突）與 v1.1.0。
- **建議**：新增 `CORE-147`（併入 `10-propose-tasks-fixed.md`，不開新檔）：「task 若新增/收緊必填欄位、放寬/收緊欄位驗證、新增幣別/單位/時區這類橫切屬性、或新增會與其他 task 平行改同一 revision graph 的 migration，拆解時**必**在 task 內寫『全 repo 命中清單』：以 `grep` 列出同欄位名的所有 schema / repository / service / 測試 helper / e2e / 前端呼叫點，並逐一標示『本 task 改 / 另開 task / 不涉及』；Acceptance 必含全套件（`uv run pytest` 不帶路徑、`npm run e2e`）綠燈，不得只跑自己 `affected_files` 的測試。」另在 `21-checklists.md` 拆解檢查補一行。
- **影響**：不破壞 backward（只規範之後的 task）；既有 code 不需補（§7、§14、§36、§37 已修）。需補檔：`10-propose-tasks-fixed.md` 一條 + frontmatter、`21-checklists.md` 一列、`harness-reflect` 無須改。無法 lint，建議由 `/propose-to-tasks` skill 模板加「命中清單」欄做機械提醒。
- **driver**：owner

## 候選 2 — 拆 task 的 `affected_files` 必須實際開檔確認

- **類型**：強化
- **落點**：公版（`rules/00-core/10-propose-tasks-fixed.md`，強化 `CORE-065`；若要獨立成條則新增 `CORE-148`）
- **來源**：v1.2.0 §1；v1.0.0 §1、§2；v1.1.0 §14（姊妹 schema 沒掃到）
- **pattern**：4 次、跨 2 版本：拆 task 時 `affected_files` 靠推測填，導致 worker 依 CORE-140 停手或做出沒被 App 使用的成果。v1.2.0 §1 憑審查摘要的檔名填，實際邏輯在另三個檔（41 個測試測到 App 沒在用的程式）；v1.0.0 §1、§2 漏掉 `get_current_user`、`/auth/me`（BE-023 要求集中、下游必然依賴）；v1.1.0 §14 task-028 沒掃 `recurring_rule.py`。現行 CORE-065 只禁「寫 `*` 或整個資料夾」，沒有要求「檔案路徑是真的看過」。
- **建議**：`CORE-065` 增補：「`affected_files` 的每個路徑**必**是拆解者已實際開檔（或 `grep` 命中）確認的真實檔案與位置；非本技術棧（如 iOS）或無先例可對照的區域，**必**在 task 檔寫『已開檔確認：<檔 + 行/符號>』；跨 task 共用基礎設施（如認證依賴、共用 migration 合併點）若被 ≥2 個下游 task 隱含需要，**必**獨立成基礎 task 並讓下游 `depends_on`。」
- **影響**：不破壞 backward。既有 task 不回溯。需補：`propose-to-tasks` 輸出模板（task 檔 frontmatter 加 `verified_by` 欄，選填）。機械強制困難，可由 orchestrator 在 `tasks-v*.md` 產出後以 `ls` 驗檔案存在（至少抓路徑拼錯）。
- **driver**：owner

## 候選 3 — 後端新增能力/欄位，須有對應前端串接 task 與串接驗收

- **類型**：強化
- **落點**：公版（`rules/00-core/10-propose-tasks-fixed.md`，強化 `CORE-062` 的「後端 API → 前端串接 → e2e」三段）
- **來源**：v1.1.0 §9、§15、§16；佐證 v1.1.0 §3（`has_pin` 查詢面沒被規劃）、§4（logout 缺口）、§12；v1.0.0 §2（`/auth/me`）
- **pattern**：同類根因 5~6 次：「元件/endpoint/欄位本身存在、測試全綠，但沒有任何 task 要求『呼叫它』」。§9（`rememberAccount` 存在但從沒被呼叫，PIN 登入入口不可達）、§15（帳戶 `balance` schema 早就有，UI 沒入口）、§16（預算 PATCH/DELETE 後端齊全，前端沒串）；§3、§4 是反方向（前端要的查詢面後端沒給）。fixed 在 §16 已自述「第三次出現」並建議盤點。
- **建議**：`CORE-062` 增補：「新增或擴充 endpoint / 可選欄位 / hook 方法的 task，其 Acceptance **必**包含一條『被呼叫點』驗證（`grep` 出至少一處正式程式碼呼叫，或對應前端 task 的編號），否則該 endpoint 標記為 `internal-only` 並在 propose 的 Out of Scope 登記；每版收口前 orchestrator 對每個資源列『後端 CRUD × 前端入口』矩陣，缺口寫入 `tasks-v*.md`。」
- **影響**：不破壞 backward。既有缺口：本版已修（§15、§16、§12）；尚未盤點的其他資源（分類、標籤、負債、資產）建議本版收口時跑一次矩陣，結果不屬本候選。需補：`21-checklists.md` 收口檢查表一列。
- **driver**：owner

## 候選 4 — 測試替身與正式 `get_db` 生命週期分歧（BE-081 範例本身會製造假綠燈）

- **類型**：修正（附新增 `BE-097`）
- **落點**：公版（`rules/20-backend/07-testing.md`，修正 `BE-081`，新增 `BE-097`）
- **來源**：v1.1.0 §8（PIN 鎖定從未持久化，單元測試全綠）、§7（各測試檔各自維護的 helper 與 schema 漂移）
- **pattern**：`BE-081` 範例的 `client` fixture 以 `dependency_overrides[get_db] = lambda: db` 取代正式 `get_db`，而正式 `get_db` 的「成功 commit / 例外 rollback」不在測試路徑內，因此「先寫副作用再拋業務例外」的路徑（鎖定計數、審計記錄）在測試裡永遠看起來有效，卻在正式環境被 rollback 回捲（§8，安全承諾失效，被 e2e 意外抓到）。§7 是同一個「測試資料建立方式與正式契約脫節」的另一面。
- **建議**：(a) `BE-081` 註明限制：「此 fixture 不覆蓋 `get_db` 的 commit/rollback 語意」；(b) 新增 `BE-097`：「凡 service 會在拋出業務例外之前寫入副作用（失敗計數、鎖定、審計），**必**有至少一個**不覆寫 `get_db`** 的整合測試（連續兩個獨立 request 驗證狀態已持久化）；測試用的建立 helper **必**收斂在 `tests/factories.py`（或共用 fixture），不得各檔自寫。」
- **影響**：不破壞 backward。既有 code：`auth_service._verify_pin_or_raise` 已修（task-030），建議補一個合約測試；4 個測試檔 helper 已補欄位，可順手收斂成 `tests/factories.py`（專案 task，不屬規則）。需補：`07-testing.md` frontmatter `rules:` 加 `BE-097`。
- **driver**：owner

## 候選 5 — `BE-076` 的 pytest-asyncio 範例設定不足以消除跨 loop 連線池錯誤

- **類型**：修正
- **落點**：公版（`rules/20-backend/07-testing.md`，`BE-076`）
- **來源**：v1.0.0 §4（含 2026-09-17 追加）；佐證 v1.1.0 §7（修正後仍剩 6 個 errors，同一問題）、v1.1.0 §27（高負載偶發逾時屬另一問題，不計）
- **pattern**：單次根因但是「規則範例本身有缺陷」：BE-076 要求 `pyproject.toml` **必**設 `asyncio_default_fixture_loop_scope = "session"`，v1.0.0 §4 實測只設這一項造成嚴重回歸（76 passed → 48 failed），必須**同時**設 `asyncio_default_test_loop_scope = "session"` 才正確（2026-09-17 修正，222 passed）。照規則範例設定的專案會重蹈覆轍。屬 CORE-082「規則本身有誤」的修正類，不依 ≥3 次判準。
- **建議**：`BE-076` 範例 toml 補一行 `asyncio_default_test_loop_scope = "session"`，並註「兩者必須成對設定；只設 fixture 會讓 fixture 與測試跨 loop 互用」。
- **影響**：不破壞 backward。既有 code：本專案已設。需補：scaffold 的 `pyproject.toml` 模板同步（見候選 7 的同一 scaffold 檢查）。
- **driver**：owner

## 候選 6 — 前端測試假資料要由契約型別產生，HTTP 層走 msw

- **類型**：強化
- **落點**：公版（`rules/10-frontend/02-api-and-state.md`，強化 `FE-066`；與 `FE-012` 呼應）
- **來源**：v1.1.0 §38、§9、§1
- **pattern**：3 次：前端測試假資料自己帶欄位，沒被契約約束，與後端真實回應脫節。§38（`transfer_counterpart_account_uid` 後端沒回，前端假資料自己帶，兩邊測試都綠、畫面顯示「未知帳戶」）；§9（task-018/021 以塞 `localStorage` 繞過真實流程驗證 UI，漏掉串接）；§1（既有測試都 mock RTK hook 回傳值，繞過 FE-012 要求的 msw，所以也沒驗到後端形狀）。v1.2.0 已把「假資料由契約型別產生」列為待辦。
- **建議**：`FE-066` 增補：「測試中的後端回應假資料**必**以 `components['schemas']['<Name>']` 標註型別（含 msw handler 的回傳值與 fixture factory），**禁**以未型別化的物件字面值或 `as any` 構造；必填欄位缺漏須造成 `tsc --noEmit` 失敗。涉及『由後端衍生/計算而來的欄位』（如 `*_counterpart_*`、`has_*`）的畫面測試，**必**至少一支以 msw 回傳真實後端形狀（不含該欄位時畫面應優雅降級或明確報錯）。」
- **影響**：不破壞 backward；既有測試漸進補。需補：`tsconfig` 對測試檔的型別檢查範圍（若測試檔被排除在 `tsc` 外則無效）、可加 eslint 規則禁 `as any` 於 `*.test.ts(x)`（機械強制）。
- **driver**：owner

## 候選 7 — scaffold 與 `01-versions.md` 脫節：`msw` 登記進 `allowScripts` 卻沒進 `devDependencies`

- **類型**：修正
- **落點**：公版（scaffold 與 `rules/00-core/12-template-integrity.md`，建議新增 `CORE-147` 之後的下一連號，或併入 `CORE-144` 的「回歸」欄）
- **來源**：v1.1.0 §1（既存自 v1.0.0 scaffold）
- **pattern**：單次，但屬「規範與模板自相矛盾」（CORE-082 的修正類）：`FE-012` 要求 msw、`01-versions.md` 列 `msw 2.15.0`，scaffold 卻只把它寫進 `allowScripts` 註解、沒裝。整個 v1.0.0 沒被踩到，是因為所有測試都 mock hook（違反 FE-012 精神卻不報錯）。
- **建議**：`CORE-144` 增補回歸檢查：「scaffold 產物的 `package.json` **必**包含 `01-versions.md` 中所有 FE-0xx 規則要求的測試依賴（`vitest`、`@testing-library/react`、`msw`、`@playwright/test`）；`allowScripts` 清單中的每個套件**必**同時存在於 `dependencies` / `devDependencies`」。
- **影響**：不破壞 backward；本專案需另拆一個補 `msw` 的 task（v1.1.0 §1 已建議 task-013b，確認是否完成）。需補：`scaffold/` 模板、發布門檻檢查腳本。
- **driver**：owner

## 候選 8 — e2e 不得預設打正式站，且須清理自己建立的資料

- **類型**：新增
- **落點**：公版 + 專案
  - 公版：`rules/50-ci-cd/01-frontend-jobs.md § 2`，建議新增 `CICD-088`（併入 `CICD-015` 同段）
  - 專案規則候選（`PROJ-002`，`docs/Rules/02-e2e-safety.md`）：落實到本專案全部 spec
- **來源**：v1.1.0 §13、§30；佐證 §30 後續「其他 e2e spec 仍會對預設目標註冊帳號，未加同樣防護」
- **pattern**：同一根因**修過一次又再發**（§13 只清資料沒加防護 → §30 同樣情境再留 6 個帳號）：e2e 在共用 / 正式 DB 註冊帳號、建立資料，結束後不清除。§13 還因殘留資料讓一個單元測試「看似回歸」，花費排查成本。目前只有 `rwd-layout.spec.ts` 有 `E2E_ALLOW_SEED` 防護，其餘 spec 未處理。
- **建議**：
  - 公版 `CICD-088`：「e2e spec 預設目標**禁**為正式環境；會寫入資料（註冊帳號、建立交易等）的 spec **必**以 env 旗標（如 `E2E_ALLOW_SEED=1`）才執行，預設 `test.skip`；測試帳號用固定前綴（`e2e-<spec>-`），`afterAll` 清除或由 CI 的全新 compose stack 承擔。」
  - 專案 `PROJ-002`：「本專案 `frontend/e2e/*.spec.ts` 凡會呼叫 `/auth/register`、`POST` 類 API 的 spec，**必**套用 `E2E_ALLOW_SEED` 守門，並以 `e2e-` 前綴建帳；本機要跑 e2e 一律另起獨立測試 stack，**禁**對 `localhost:3000` 正式站執行。」
- **影響**：不破壞 backward；既有 spec（`recurring-interval.spec.ts` 等）需補守門（一個小 task，約 1 小時）。需補：`.github/workflows/e2e.yml`（已有 `E2E_ALLOW_SEED`）、`docs/Rules/` 新檔 + `AGENTS.md § Project Rules` 對照表一列。
- **driver**：owner

## 候選 9 — 手機 RWD 下限規則補洞：輸入框 16px、純文字連結 44px

- **類型**：強化
- **落點**：公版（`rules/10-frontend/06-rwd.md`，強化 `FE-059`、`FE-058`）
- **來源**：v1.1.0 §25、§26、§22、§24（FE-059 兩次、FE-058 一次，§25 為 FE-059 的缺口）
- **pattern**：FE-059 / FE-058 在 v1.1.0 共 4 條相關：§25（`select` / `input` 14px，iOS 聚焦自動放大；FE-059 沒有區分輸入框）、§26（純文字連結 / 按鈕只有 20px 高；task 驗收只檢 icon 按鈕）、§22（極端長金額在 14px 下限仍超出）、§24（`text-xs` 備註/幣別）。同規則 ≥3 次違反（FE-059 + 其缺口）符合「強化」。
- **建議**：`FE-059` 補一句：「`input` / `select` / `textarea` 在 mobile 一律 ≥ 16px（`text-base`），否則 iOS Safari 聚焦會自動放大」；`FE-058` 補一句：「44px 要求涵蓋**所有可點擊元素**，含純文字連結 / 文字按鈕（`inline-flex min-h-11 items-center`；桌機可用 `can-hover:min-h-0` 縮回）」。
- **影響**：不破壞 backward；既有 code 已在 v1.1.0 §25、§26 修正。可由 `/harness-scan` 新增偵測：`<input|select|textarea>` 在無 `md:` 前綴下字級 < `text-base`、`<Link|a|button>` 無 `min-h-11`。需補 `21-checklists.md` 的 RWD 檢查列。
- **driver**：owner

## 候選 10 — 版面修正須附多寬度 e2e；flex 主內容 `min-w-0`；nowrap 搭配容器內縮放

- **類型**：新增
- **落點**：公版（`rules/10-frontend/06-rwd.md`，建議新增 `FE-067`；與 `FE-064` 同檔）
- **來源**：v1.1.0 §17、§18、§21、§22、§23、§24、§33
- **pattern**：7 條同類根因（跨 9~11 月）：版面溢出 / 被裁 / 留白，且每次都是單元測試（jsdom 量不到版面）抓不到，由使用者截圖或稽核才發現。§17 加 `whitespace-nowrap` 後 §18、§22 才出現溢出（修一個引發下一個）；§21 `<main>` 缺 `min-w-0`、§23 文字欄缺 `min-w-0 flex-1`；§33 圓餅圖不隨容器切版（FE-064）。
- **建議**：新增 `FE-067`：「(1) flex 橫排的主內容區與卡片內文字欄**必**加 `min-w-0`，不換行的元素（`shrink-0` 按鈕）顯式標註；(2) 對可能超長的字串（金額、名稱）使用 `whitespace-nowrap` 時**必**同時提供縮放或截斷策略（`clamp()` / `truncate` / `line-clamp`），不得只禁換行；(3) 任何改變版面或字級的修正**必**附至少一支多寬度（320 / 390 / 768 / 1024 / 1280）Playwright e2e 斷言無水平捲動與不裁切，jsdom 單元測試不算驗收。」
- **影響**：不破壞 backward；既有 code 已有 `rwd-layout.spec.ts`（S-RWD-01~06）。需補：`06-rwd.md` frontmatter `rules:`、`21-checklists.md`；e2e 需與候選 8 的守門相容（用攔截 API 假資料，不寫 DB）。
- **driver**：owner

## 候選 11 — 同一業務指標單一計算來源（幣別換算 / 金額正負號）

- **類型**：新增
- **落點**：專案規則候選（`PROJ-003`，`docs/Rules/` 新增 `03-single-source-metrics.md`；與 `PROJ-001` 並列）
- **來源**：v1.1.0 §36、§37、§29；佐證 §38（讀寫路徑各自處理，衍生欄位預設 None）
- **pattern**：同類根因 3~4 次：同一指標有多條獨立計算路徑，換算 / 規則沒有單一來源，一條改了其他條沒跟。§36（預算摘要與總覽的換算各自實作，兩頁預算結餘不同）、§37（手動還款、定期還款規則、排程三處把外幣金額與新台幣負債互抵）、§29（金額正負號三處各自定義）、§38（`transfer_counterpart_account_uid` 只在寫入路徑填、讀取路徑沒有，`_to_response` 預設 `None` 使漏填不報錯）。屬本專案領域規則（外幣 / TWD），不適合升公版。
- **建議**：`PROJ-003`：「(1) 任何跨幣別的加總、比較、互抵**必**經 `backend/app/services/twd_converter.py` 的 `TwdConverter`，**禁**在 service / repository 內另寫換算；(2) 帳戶與負債金額互抵（還款、定期還款、排程產生）**必**先比對幣別，不同幣別回 422；(3) 回應 schema 中由『另一筆資料衍生』的欄位（`*_counterpart_*` 等），讀取路徑**必**與寫入路徑對稱實作，且測試 **必**驗證『讀取回應該欄位非 None』，不得以預設 `None` 掩蓋漏填。」
- **影響**：不破壞 backward。既有 code：`TwdConverter` 已抽出，建議補一次全 repo `grep` 找殘留的 `rate`/`424` 魔術數字與直接加總處（一個小審查 task）。需補：`docs/Rules/03-single-source-metrics.md`、`AGENTS.md § Project Rules` 對照列、`PROJ-001` 同檔連結。順帶：fixed §36 後續提到「總覽 `<= date_to`、預算摘要 `< date_to` 邊界不一致」仍未處理，建議另列 backlog，不在本規則。
- **driver**：owner

## 候選 12 — 收到新需求先比對當版 In Scope，追加功能須先改 propose

- **類型**：強化
- **落點**：公版（`rules/00-core/10-propose-tasks-fixed.md`，強化 `CORE-059`、`CORE-060`）
- **來源**：v1.1.0 §39；佐證 §19（使用者回報的圖示缺漏直接做）、§34、§35（使用者回報直接做，事後補登）
- **pattern**：4 次：使用者以對話逐次提需求，agent 當作小改直接做，沒有判斷「這已超出 In Scope」。§39 結果：`propose-v1.1.0.md` 一直是 Draft，Out of Scope 寫「原生 App」卻做了 iOS App、自訂圖示上傳等十多項，無版本資料夾，`tasks-v1.1.0.md` 頂部同時寫「待批准（0/26）」與「全部完成」。現行 `CORE-059` 只規範 orchestrator 拆 task 時拒絕，沒有涵蓋「對話中直接要求 agent 做事」這條入口。
- **建議**：`CORE-059` 增補：「agent 接到對話需求時，**必**先比對當版 `propose` 的 In Scope：(a) 屬 bug 修補且不改 API 契約 / schema → 依 `CORE-077` 當 patch，寫 `fixed.md`；(b) 新功能或改契約 → 停下，請 user 先更新 propose（或開下一版），不得直接實作；(c) 一次對話累積 ≥ 3 項 (b) 類需求 → 提示 user 開新版本。」另 `CORE-069`：版本收口時頂部狀態行與 task 狀態不一致視為收口失敗（由 `/harness-scan` 偵測 `tasks-v*.md` 頂部狀態矛盾）。
- **影響**：不破壞 backward；v1.1.0 已由使用者 2026-12-01 裁決追認，新範圍開 v1.2.0。需補：`/harness-scan` 偵測規則一列、`21-checklists.md`。
- **driver**：owner

## 候選 13 — 修正碰到規格描述的行為時同 commit 更新規格；修正即寫 fixed

- **類型**：強化
- **落點**：公版（`rules/00-core/10-propose-tasks-fixed.md`，強化 `CORE-071` / `CORE-072`）
- **來源**：v1.1.0 §28、§34、§35；佐證 §18（`text-4xl` 偏差未回寫，§28 才發現）、§22、§24（修正時同步 design-spec，做法正確）
- **pattern**：≥3 次、同類根因：改了行為，規格或紀錄沒同步。§28（§21~§27 改了版面，design-spec 仍寫舊值，兩個真相）、§34、§35（功能修正當時沒寫 fixed，事後補登）、§18（自己造成規格偏差未回寫）。fixed §28 後續已提出建議。
- **建議**：`CORE-071` 增補：「修正變更了 `design-spec` / `propose` / `docs/Arch` 有描述的行為時，**必**同 commit 更新該規格，並在 `fixed.md` 條目新增欄位 `- **spec**: 已同步 <檔§> / 不涉及`；功能或 bug 修補 commit 沒有對應 fixed 條目時，由 `guard-write` 或 pre-commit 提醒（commit 觸碰 `app/` / `frontend/src/` 且訊息含 fix/修正，卻無 `fixed.md` 變更）。」
- **影響**：不破壞 backward（只規範之後的 commit）。需補：`10-propose-tasks-fixed.md` 範本（欄位表）、`guard-write` hook 驗新欄位（選填起步，避免擋既有條目）、`21-checklists.md`。
- **driver**：owner

---

## 3. 規範自身問題

1. **`rule:` 欄誤標**：v1.1.0 §14 標 `BE-023`（`get_current_user` 集中在 `deps.py`），根因其實是 task 拆解漏掃姊妹 schema，應標 `CORE-065` 或候選 1 的新規則。v1.0.0 §1、§2 標 `BE-023` 屬症狀標記，真正違反的是 `CORE-063/065` 的拆解缺漏。→ 使 BE-023 看似達到「強化」門檻，實為統計假象。
2. **`BE-081` 範例會製造假綠燈**（候選 4）；**`BE-076` 範例設定不足**（候選 5）；**scaffold 與 `01-versions.md` 脫節**（候選 7）。三者都是「規範 / 模板自己的內容有缺陷」，屬 CORE-082 修正類。
3. **v1.1.0 §30 標 `DB-012`**：條目語意是「依使用者要求、有備份的實體刪除例外」，不是違反。建議在 `CORE-072` 範本註明「例外 / 授權操作」用 `NONE（例外：<規則 ID>）`，避免統計把授權例外算成違規。
4. **`CORE-073`（`§N` 全版本連號）與 v1.1.0 §20 刻意缺號**：§20 保留給未併入分支 `fix/react-doctor`，與連號規則衝突。建議 `CORE-073` 補「跨分支保留號」例外條款（宣告保留的號碼 + 對應分支）。
5. **`rule: NONE（…）` 帶註解寫法**（v1.0.0 §5、§6；v1.1.0 §27、§32）hook 可接受，但統計工具須自行去註解；建議範本固定為 `NONE` 單獨一行，說明另列 `後續`。
6. **v1.0.0 §6 標 NONE 偏寬**：`FE-032`、`CICD-054`（前端 API 位址兩個變數、env 登記於 compose）其實已涵蓋，應標該規則。
7. 無「`rule:` 指向不存在 ID」。

---

## 4. 已巡視但未成案（單次 / 不足 pattern，寧空勿湊）

- **DB engine `hide_parameters=True`**（v1.1.0 §31，`DB-029` / `BE-053`）：單次，但為具體安全規則缺口且可機械檢查（`engine.sync_engine.hide_parameters`）。不列正式候選（不滿足 ≥3 / 跨 2 版本）；成本極低，若 owner 想直接補一條 `BE-097` 旁的 DB 規則（`DB-062`）可自行提出。`BE-053` 要求的全域 log 遮罩 filter 仍未實作（scan 報告第 4 章），屬專案待辦，非 reflect 候選。
- **a11y（無障礙）規則缺口**（v1.1.0 §27、§32）：`rules/10-frontend/` 完全沒有 WCAG / ARIA 條文，兩條都標 NONE。僅 2 條、同版本；證據不足，列觀察。若 v1.2.0 之後再出現第三條（例如折線圖無名稱，§32 後續已知未處理），建議升為「新增 FE a11y 規則」。
- **CheckConstraint 命名雙重前綴**（v1.0.0 §5）：單次，建議的 CI 檢查（`pg_constraint LIKE 'ck_%_ck_%'`）可由專案自行加，不升規。
- **`docker compose exec` 看到舊 image 快照**（v1.0.0 §3 後續 a）：單次環境陷阱，建議寫進 `AGENTS.md`（不屬規則）。
- **worker 因 `affected_files` 外檔案停手（CORE-140）**：v1.1.0 §1、§3~§5、§8~§10 多次觸發，屬規則正常運作，成本是補丁 task 的延遲；根因在候選 1、2、3，不單獨列。
- **棄用候選**：無。專案僅 3 個月，無「≥ 6 個月無違反」的規則。
- **歷史報告**：無，沒有 ✅ / ❌ 決議需排除，亦無 🕐 需重評。

---

## 5. 已巡視判準

1. 同規則 ≥ 3 次違反：僅 BE-023（統計假象，見 §3.1）。
2. 同類根因跨 ≥ 2 版本且 `rule:` 無對應：成案候選 1、2、3、8、10、11、12、13（跨版本或同版本 ≥ 3 條，且 fixed 自己已標「同一類根因」）。
3. 規範矛盾 / 規範本身缺陷：候選 4、5、7；§3.3、§3.4。
4. 規則 ≥ 6 個月無違反且已被機械強制：無（專案 < 6 個月）。
5. 去噪：typo / 空白 / 個別失誤、已拆 task 且 worker 依規則停手者、單次環境陷阱，未列入候選。

---

## 6. 決議紀錄（待使用者填）

| 候選 | 決議（✅ 採納 / ❌ 拒絕 / 🕐 暫緩） | 備註（PR / 原因） |
| --- | --- | --- |
| 1 橫切屬性全入口盤點 | | |
| 2 `affected_files` 實際開檔 | | |
| 3 後端能力須有前端串接 | | |
| 4 測試替身與 `get_db` 分歧 | | |
| 5 `BE-076` loop scope 成對 | | |
| 6 前端假資料契約型別 | | |
| 7 scaffold msw 脫節 | | |
| 8 e2e 守門與清理（公版 + PROJ-002） | | |
| 9 FE-059 / FE-058 補洞 | | |
| 10 多寬度 e2e / `min-w-0`（FE-067） | | |
| 11 單一計算來源（PROJ-003） | | |
| 12 新需求比對 In Scope | | |
| 13 規格同步 + 補登提醒 | | |
