from app.core.db import engine


def test_engine_hides_sql_parameters_in_errors() -> None:
    # 非預期 DB 錯誤經 500 handler 的 logger.exception 印出時，
    # 不能帶出 SQL 參數（email、password_hash）→ fixed.md §31
    assert engine.sync_engine.hide_parameters is True


def test_engine_keeps_idle_connections_for_30_minutes() -> None:
    # 個人記帳是「隔很久才開一次」的用法：recycle 300 秒時幾乎每次開啟都要重建連線
    # （正式機實測每條約 40ms，總覽一次並行 7 支）→ 對齊 harness 預設 1800（DB-044 範例）
    assert engine.pool._recycle == 1800  # type: ignore[attr-defined]
