"""證交所個股日成交（`STOCK_DAY`）client：成交均價＝成交金額 ÷ 成交股數。"""

from collections.abc import Callable
from datetime import date
from decimal import Decimal

import httpx
import pytest

from app.clients.stock_average_client import TwseDailyAverageClient

_PAYLOAD = {
    "stat": "OK",
    "fields": ["日期", "成交股數", "成交金額", "開盤價"],
    "data": [
        ["116/01/04", "1,000", "36,000", "36.00"],
        ["116/01/05", "2,000", "72,500", "36.10"],
        ["116/01/06", "0", "0", "--"],
    ],
}


def _client(handler: Callable[[httpx.Request], httpx.Response]) -> TwseDailyAverageClient:
    return TwseDailyAverageClient(
        httpx.AsyncClient(
            base_url="https://www.twse.com.tw", transport=httpx.MockTransport(handler)
        )
    )


async def test_average_is_value_divided_by_volume_and_month_is_fetched_once() -> None:
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200, json=_PAYLOAD)

    client = _client(handler)

    assert await client.get_average("0056", date(2027, 1, 5)) == Decimal("36.25")
    assert await client.get_average("0056", date(2027, 1, 4)) == Decimal("36")
    assert len(requests) == 1
    assert requests[0].url.params["stockNo"] == "0056"
    assert requests[0].url.params["date"] == "20270101"


async def test_average_is_none_when_day_unpublished_or_without_volume() -> None:
    client = _client(lambda _: httpx.Response(200, json=_PAYLOAD))

    assert await client.get_average("0056", date(2027, 1, 7)) is None
    assert await client.get_average("0056", date(2027, 1, 6)) is None


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(500),
        httpx.Response(200, text="<html>維護中</html>"),
        httpx.Response(200, json={"stat": "很抱歉，沒有符合條件的資料!"}),
        httpx.Response(200, json=[]),
        httpx.Response(200, json={"fields": ["日期"], "data": [["116/01/05"]]}),
    ],
)
async def test_average_is_none_when_source_fails(response: httpx.Response) -> None:
    client = _client(lambda _: response)

    assert await client.get_average("3529", date(2027, 1, 5)) is None


async def test_average_is_none_on_timeout() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timeout", request=request)

    assert await _client(handler).get_average("0056", date(2027, 1, 5)) is None
