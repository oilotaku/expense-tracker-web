# fixed — v1.6.0

## §1 — 用到匯率／報價的 API 每個請求固定多約 47ms（既存自 v1.0.0）

- **time**: 2026-12-23T23:10:00+08:00
- **commit**: `905dd30`
- **files**: `backend/app/api/deps.py`、`backend/app/main.py`、`backend/app/services/pricing_service.py`、`backend/tests/api/test_pricing_service_lifecycle.py`
- **問題**: 使用者要求「讓記帳的回應快一點」。在正式機後端容器內實測（熱狀態）：`/auth/me`、`/accounts`、`/categories` 約 14~22ms，`/dashboard/summary`、`/dashboard/trend`、`/dashboard/category-breakdown`、`/net-worth` 卻要 63~102ms；`DashboardService.get_summary` 本身只要 12ms（SQL 3 條共 3.5ms）。
- **根因**: `get_pricing_service` 這個 dependency 每個請求都 `PricingService(redis=redis)`，建構時建立 5 個 `httpx.AsyncClient`，每個都要載入一次 TLS 憑證庫（正式機實測單個 9~12ms、整個服務 47ms），而且是同步 CPU 工作，單一 uvicorn worker 下會卡住 event loop，總覽頁並行的幾支請求等於排隊各付一次。建立的 client 也從未關閉。本機開發機 CPU 快、測試又一律 override 這個 dependency，所以先前沒有暴露。另外各 client 的自我限速鎖原本是「每個請求一把」，跨請求其實沒有限到。
- **修正**: `PricingService` 改在 app lifespan 建一次、掛 `app.state.pricing_service`，關閉時 `aclose()` 所有 client；`get_pricing_service` 回傳這個共用實例（測試的 override 手法不變）。以測試庫對同一支基準（三支 dashboard API 各 15 次）量：單支中位數 58.5ms → 6.1ms。副作用：自我限速鎖變成真的跨請求共用，兩個請求同時都沒命中快取時，後到的會多等 1~2 秒（ADR-0001 原本就要的行為）。
- **rule**: NONE
- **後續**: reflect 候選：外部 API client 一律在 lifespan 建立，不在 request 內建（比照 CACHE-005 對 Redis 的規定）。`internal.py` 的收盤價排程仍自建 `TwseMisClient`（一天一次，未改）。

## §2 — 隔一段時間再開，第一批 API 慢 5~20 倍（既存自 v1.0.0）

- **time**: 2026-12-23T23:10:00+08:00
- **commit**: `905dd30`
- **files**: `backend/app/core/db.py`、`backend/tests/test_db_engine.py`
- **問題**: 正式機實測，閒置後第一輪各 API 76~428ms，緊接的第二輪 14~86ms；7 支並行第一次 411ms、之後 150ms。
- **根因**: `pool_recycle=300`：連線超過 5 分鐘就丟棄重建，正式機重建一條約 40ms（asyncpg 連線加 SCRAM 驗證）。個人記帳是隔數小時才開一次的用法，等於每次開啟、每條並行連線都要重建。harness 範例預設是 1800（DB-044 所在的 `06-connection.md`），專案建立時寫成 300。
- **修正**: `pool_recycle` 改 1800。DB 與後端在同一台機器的 compose 網路內，沒有會砍閒置連線的中間設備，`pool_pre_ping` 仍在，壞連線照樣會換。
- **rule**: DB-044
- **後續**: 閒置超過 30 分鐘後的第一批請求仍要重建連線；要再縮短得另做連線保溫或改用 SWR 快取淨資產報價，屬行為變更，待使用者決定。
