# Tasks v1.5.0

> 狀態：進行中（task 5/5；使用者 2026-12-14「ok 照這樣做」同意拆完即開工）

| # | 標題 | 狀態 | 並行 | 依賴 | 影響檔案 | worker |
| --- | --- | --- | --- | --- | --- | --- |
| 001 | 定期定額資料層：migration、估算純函式、既有清單排除、ADR-0010（後端） | done | — | — | `backend/alembic/versions/2026_12_14_1600-add_dca_to_recurring_rules.py`、`backend/app/models/recurring_rule.py`、`backend/app/utils/dca.py` … | Codex（主 session 驗收） |
| 002 | 定期定額產生服務、收盤價清單、兩個觸發點（後端） | done | — | 001 | `backend/app/services/dca_service.py`、`backend/app/services/asset_trade_service.py`、`backend/app/api/v1/internal.py` … | Codex（主 session 驗收） |
| 003 | 定期定額規則 API 與估算標示欄位（後端） | done | — | 002 | `backend/app/api/v1/dca_rules.py`、`backend/app/schemas/dca_rule.py`、`backend/app/schemas/asset_trade.py` … | Codex（主 session 驗收） |
| 004 | 固定收支頁的定期定額清單與表單、估算標示（前端） | done | — | 003 | `frontend/src/app/recurring/page.tsx`、`frontend/src/components/recurring/DcaRuleFormDialog.tsx`、`frontend/src/lib/api/dcaRulesApi.ts` … | Codex（主 session 驗收） |
| 005 | 定期定額 e2e（route mock，不碰 DB）、CHANGELOG 與版號 | done | — | 004 | `frontend/e2e/dca-rules.spec.ts`、`CHANGELOG.md`、`frontend/package.json`、`backend/pyproject.toml` … | 主 session |

- [x] task-001
- [x] task-002
- [x] task-003
- [x] task-004
- [x] task-005

五個 task 依序執行（001 → 005），不並行：後端三個 task 都會動 `recurring_rule_repository.py`，且前端依賴後端的欄位定案。

## 情境對照

| 情境 | 後端測試 | 前端單元／元件測試 | e2e | 手動 |
| --- | --- | --- | --- | --- |
| S150-01 建立成功 | task-003 | task-004 | task-005 | |
| S150-02 外幣帳戶擋下 | task-003 | task-004 | | |
| S150-03 扣款日不合法 | task-003 | task-004 | task-005 | |
| S150-04 不是台股代號 | task-003 | | | |
| S150-05 扣款日是交易日 | task-001（公式）、task-002 | | | |
| S150-06 假日順延 | task-002 | | | |
| S150-07 收盤價還沒到 | task-002 | | | |
| S150-08 漏記補上 | task-002 | | | |
| S150-09 重跑不重複 | task-002 | | | |
| S150-10 兩個觸發點同時跑 | task-002 | | | |
| S150-11 多期依序補 | task-002 | | | |
| S150-12 新標的沒有前一日收盤價 | task-001（公式）、task-002 | | | |
| S150-13 當天已有手動買入 | task-002 | | | |
| S150-14 預算買不到一股 | task-001（公式）、task-002 | | | |
| S150-15 已有更晚的成交 | task-002 | | | |
| S150-16 帳戶已刪除 | task-002 | | | |
| S150-17 超過 31 天不補 | task-002 | | | |
| S150-18 餘額不足照記 | task-002 | | | |
| S150-19 暫停期間不補 | task-003 | | | |
| S150-20 修改只影響之後 | task-003 | | | |
| S150-21 刪除規則 | task-003 | | | |
| S150-22 刪除自動產生的買入 | task-002 | | | |
| S150-23 不算進收支 | task-002 | task-004（固定收支頁合計不變） | | |
| S150-24 既有固定收支清單不變 | task-001 | | | |
| S150-25 賣光後仍抓收盤價 | task-002 | | | |
| S150-26 清單看得到標示 | task-003 | task-004 | task-005 | |
| S150-27 上線後第一個扣款日 | | | | 上線後走查 |

## 盲點

盲點掃描：propose 未明寫、拆解時採用的保守預設（不改 scope，只補實作邊界；記錄於 ADR-0010）：

1. **規則存在既有的 `recurring_rules`**（加三個可空欄位、放寬分類必填），不另開資料表；管理 API 走獨立路徑 `/api/v1/dca-rules`。
   既有 `/api/v1/recurring-rules` 的清單不回定期定額、單筆操作對定期定額回 404，舊用戶端碰不到也改不壞。
2. **自動產生的成交以 `asset_trades.recurring_rule_uid` 標記**；API 以 `is_estimated` 告訴畫面要顯示「定期定額（估算）」。「已有手動買入就不再記」只看沒有這個標記的買入。
3. **兩個扣款日順延到同一個交易日**（例：9、10 日都遇到週末）：兩期各產生一筆，與券商每個扣款日各扣一次一致。
4. **收盤後那次觸發只產生定期定額**，不提前產生一般固定收支（固定收支維持每天凌晨產生，時間不變）。
5. **估算係數 1.05 只定義在 `app/utils/dca.py`**，日後要調只改一處；這版不做成畫面可調的設定。
6. **標的與所有欄位都可修改**，一律只影響之後產生的買入；改扣款日不回頭補已經過去的日子（進度欄位不動）。
7. **`next_due_date` 是日曆上的下一個扣款日**，不預先做假日順延（順延要等當天有沒有收盤價才知道）。
8. **一條規則出錯不影響其他規則**：例外記 warning 後繼續下一條。
