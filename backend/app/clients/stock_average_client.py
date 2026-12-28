"""證交所個股日成交 client：取某交易日的成交均價（成交金額 ÷ 成交股數）。

定期定額的成交價落在盤中，當日均價比收盤價接近（→ ADR-0010「估算公式」）。

- 端點一次回一個月，同一檔同一個月只抓一次；`date` 固定帶當月 1 日。
- 只涵蓋上市標的；上櫃、當天尚未公布、連線或格式異常一律回 None，由呼叫端決定退路，
  估價來源失敗不可擋住記帳。
"""

import json
import logging
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Final

import httpx

from app.clients.stock_price_client import _RateGate

logger = logging.getLogger(__name__)

_BASE_URL: Final[str] = "https://www.twse.com.tw"
_STOCK_DAY_PATH: Final[str] = "/exchangeReport/STOCK_DAY"
_MIN_INTERVAL_SECONDS: Final[float] = 2.0
_ROC_YEAR_OFFSET: Final[int] = 1911


class TwseDailyAverageClient:
    def __init__(self, http: httpx.AsyncClient | None = None) -> None:
        self._http = http or httpx.AsyncClient(
            base_url=_BASE_URL,
            timeout=httpx.Timeout(10.0, connect=5.0),
            headers={"User-Agent": "expense-tracker-web/1.0"},
        )
        self._gate = _RateGate(_MIN_INTERVAL_SECONDS)
        self._months: dict[tuple[str, date], dict[date, Decimal]] = {}

    async def aclose(self) -> None:
        await self._http.aclose()

    async def get_average(self, ticker: str, trade_date: date) -> Decimal | None:
        key = (ticker, trade_date.replace(day=1))
        if key not in self._months:
            self._months[key] = await self._fetch_month(*key)
        return self._months[key].get(trade_date)

    async def _fetch_month(self, ticker: str, month: date) -> dict[date, Decimal]:
        await self._gate.wait()
        try:
            resp = await self._http.get(
                _STOCK_DAY_PATH,
                params={"response": "json", "date": month.strftime("%Y%m%d"), "stockNo": ticker},
            )
            resp.raise_for_status()
            payload: object = json.loads(resp.text)
        except (httpx.HTTPError, json.JSONDecodeError) as e:
            logger.warning("twse_stock_day_failed ticker=%s error=%s", ticker, type(e).__name__)
            return {}
        rows = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(rows, list):
            return {}
        return dict(parsed for row in rows if (parsed := _parse_row(row)) is not None)


def _parse_row(row: object) -> tuple[date, Decimal] | None:
    """`["116/01/05", "成交股數", "成交金額", ...]`；數字帶千分位逗號，日期為民國年。"""
    try:
        if not isinstance(row, list):
            return None
        year, month, day = (int(part) for part in str(row[0]).split("/"))
        volume = Decimal(str(row[1]).replace(",", ""))
        value = Decimal(str(row[2]).replace(",", ""))
        if volume <= 0 or value <= 0:
            return None
        return date(year + _ROC_YEAR_OFFSET, month, day), value / volume
    except IndexError, ValueError, InvalidOperation:
        return None
