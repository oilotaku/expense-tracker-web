"""`GET /api/v1/net-worth` 先回舊值、背景更新（v1.8.0 S180-01～11，→ ADR-0012）。

用真的 `PricingService`（假外部 client、注入的 `now`、`price_quotes` 綁在 `db` fixture 的
session）取代 app 的共用實例；S180-10 的並行查詢在 `tests/services/test_pricing_service_stale.py`
（同一個測試 session 不能同時服務兩個請求）。
"""

import asyncio
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_pricing_service
from app.clients.fund_nav_client import FundNavTimeoutError
from app.clients.stock_price_client import StockQuote
from app.clients.us_stock_price_client import UsStockPriceTimeoutError
from app.core.cache import create_redis
from app.core.config import get_settings
from app.main import app
from app.models.financial_asset import FinancialAsset
from app.models.user import User
from app.repositories.stock_close_price_repository import StockClosePriceRepository
from app.services.net_worth_service import NetWorthService
from app.services.pricing_service import (
    PricingService,
    _set_cached_decimal,
    _us_stock_quote_key,
)
from app.services.stock_close_service import MARKET_TZ, StockCloseService
from tests.services.test_pricing_service_stale import (
    NOW,
    FakeFundClient,
    FakeFxClient,
    FakeGoldClient,
    FakeStockClient,
    FakeUsStockClient,
    load_quote,
    make_service,
    seed_quote,
)

_PASSWORD = "correct horse battery"
_PRICE_KEY_PATTERN = "expense_tracker_web:v1:price:*"
_USD_TWD = {("USD", "TWD"): Decimal("32")}


@pytest.fixture
async def redis_client() -> AsyncIterator[Redis]:
    settings = get_settings()
    base_url = settings.REDIS_URL or "redis://redis:6379/0"
    test_url = base_url.rsplit("/", 1)[0] + "/1"  # 測試用獨立 db index（→ CACHE-026）
    client = create_redis(test_url)
    try:
        yield client
    finally:
        async for key in client.scan_iter(match=_PRICE_KEY_PATTERN, count=500):
            await client.unlink(key)
        await client.aclose()


async def _login(client: AsyncClient, email: str) -> None:
    payload = {"email": email, "password": _PASSWORD}
    await client.post("/api/v1/auth/register", json=payload)
    res = await client.post("/api/v1/auth/login", json=payload)
    assert res.status_code == 200


async def _add_asset(client: AsyncClient, asset_type: str, name: str, unit: str) -> None:
    res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": asset_type,
            "name": name,
            "input_quantity": "10",
            "input_unit": unit,
            "principal_amount": "1000.00",
        },
    )
    assert res.status_code == 201


def _use(service: PricingService) -> None:
    app.dependency_overrides[get_pricing_service] = lambda: service


async def _get_net_worth(client: AsyncClient) -> dict[str, object]:
    res = await client.get("/api/v1/net-worth")
    assert res.status_code == 200
    data: dict[str, object] = res.json()["data"]
    return data


def _as_of(data: dict[str, object]) -> datetime:
    value = data["prices_as_of"]
    assert isinstance(value, str)
    return datetime.fromisoformat(value)


async def test_s180_01_fresh_cache_calls_no_source_and_is_not_stale(
    client: AsyncClient, db: AsyncSession, redis_client: Redis
) -> None:
    await _login(client, "s180-01@example.com")
    await _add_asset(client, "us_stock", "AAPL", "股")
    await _set_cached_decimal(redis_client, _us_stock_quote_key("AAPL"), Decimal("6000"), 90)
    us = FakeUsStockClient({"AAPL": Decimal("200")})
    service = make_service(db, redis=redis_client, us=us, fx=FakeFxClient(_USD_TWD))
    _use(service)

    data = await _get_net_worth(client)

    assert data["total_assets"] == "60000.00"
    assert data["prices_stale"] is False
    assert data["prices_as_of"] is None
    assert us.started == []


async def test_s180_02_stale_us_stock_price_is_returned_without_waiting(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _login(client, "s180-02@example.com")
    await _add_asset(client, "us_stock", "AAPL", "股")
    fetched_at = NOW - timedelta(days=3)
    await seed_quote(db, "us_stock", "AAPL", "6000", fetched_at)
    gate = asyncio.Event()
    us = FakeUsStockClient({"AAPL": Decimal("200")}, gate=gate)
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))
    _use(service)

    data = await _get_net_worth(client)

    # 回應已經產生，而外部來源這時還沒回應（假 client 停在 gate 上）
    assert us.finished == []
    assert data["total_assets"] == "60000.00"  # 10 股 × 3 天前的 6000
    assert data["prices_stale"] is True
    assert _as_of(data) == fetched_at
    gate.set()
    await service.wait_for_refreshes()


async def test_s180_03_after_background_refresh_the_new_price_is_used(
    client: AsyncClient, db: AsyncSession, redis_client: Redis
) -> None:
    await _login(client, "s180-03@example.com")
    await _add_asset(client, "us_stock", "AAPL", "股")
    await seed_quote(db, "us_stock", "AAPL", "6000", NOW - timedelta(days=3))
    gate = asyncio.Event()
    us = FakeUsStockClient({"AAPL": Decimal("200")}, gate=gate)
    service = make_service(db, redis=redis_client, us=us, fx=FakeFxClient(_USD_TWD))
    _use(service)
    assert (await _get_net_worth(client))["prices_stale"] is True

    gate.set()
    await service.wait_for_refreshes()
    data = await _get_net_worth(client)

    assert data["total_assets"] == "64000.00"  # 10 股 × 200 USD × 32
    assert data["prices_stale"] is False
    assert data["prices_as_of"] is None
    row = await load_quote(db, "us_stock", "AAPL")
    assert row is not None
    assert row.price == Decimal("6400")
    assert row.fetched_at == NOW
    cached = await redis_client.get(_us_stock_quote_key("AAPL"))
    assert cached is not None
    assert b"6400" in cached
    assert us.started == ["AAPL"]  # 第二次查詢命中 Redis，沒有再打外部來源


async def test_s180_04_fund_price_older_than_seven_days_waits_for_source(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _login(client, "s180-04@example.com")
    await _add_asset(client, "fund", "B16,009", "單位")
    await seed_quote(db, "fund", "B16,009", "12", NOW - timedelta(days=8))
    fund = FakeFundClient({"B16,009": Decimal("15")})
    _use(make_service(db, fund=fund))

    data = await _get_net_worth(client)

    assert data["total_assets"] == "150.00"
    assert data["prices_stale"] is False
    assert fund.calls == ["B16,009"]


async def test_s180_05_never_priced_us_stock_waits_and_saves_the_quote(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _login(client, "s180-05@example.com")
    await _add_asset(client, "us_stock", "NVDA", "股")
    us = FakeUsStockClient({"NVDA": Decimal("100")})
    _use(make_service(db, us=us, fx=FakeFxClient(_USD_TWD)))

    data = await _get_net_worth(client)

    assert data["total_assets"] == "32000.00"
    assert data["prices_stale"] is False
    assert us.finished == ["NVDA"]
    row = await load_quote(db, "us_stock", "NVDA")
    assert row is not None
    assert row.price == Decimal("3200")
    assert row.fetched_at == NOW


async def test_s180_06_source_down_with_stale_price_still_succeeds(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _login(client, "s180-06@example.com")
    await _add_asset(client, "us_stock", "AAPL", "股")
    fetched_at = NOW - timedelta(days=3)
    await seed_quote(db, "us_stock", "AAPL", "6000", fetched_at)
    us = FakeUsStockClient(error=UsStockPriceTimeoutError())
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))
    _use(service)

    first = await _get_net_worth(client)
    await service.wait_for_refreshes()  # 背景查價失敗只記 log
    second = await _get_net_worth(client)
    await service.wait_for_refreshes()

    for data in (first, second):
        assert data["total_assets"] == "60000.00"
        assert data["prices_stale"] is True
        assert _as_of(data) == fetched_at
    assert us.started == ["AAPL", "AAPL"]  # 下一次請求再試一次


async def test_s180_07_source_down_without_usable_stale_price_returns_424(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _login(client, "s180-07@example.com")
    await _add_asset(client, "fund", "B16,009", "單位")
    await seed_quote(db, "fund", "B16,009", "12", NOW - timedelta(days=8))
    _use(make_service(db, fund=FakeFundClient(error=FundNavTimeoutError())))

    res = await client.get("/api/v1/net-worth")

    assert res.status_code == 424
    assert res.json()["success"] is False


async def test_s180_08_prices_as_of_is_the_oldest_stale_quote(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _login(client, "s180-08@example.com")
    await _add_asset(client, "us_stock", "AAPL", "股")
    await _add_asset(client, "metal", "黃金", "錢")
    await seed_quote(db, "us_stock", "AAPL", "6000", NOW - timedelta(days=1))
    await seed_quote(db, "metal", "XAU", "3110.34768", NOW - timedelta(days=3))
    await seed_quote(db, "fx", "USD:TWD", "32", NOW - timedelta(hours=1))  # 12 小時內，新鮮
    gate = asyncio.Event()
    service = make_service(
        db,
        us=FakeUsStockClient({"AAPL": Decimal("200")}, gate=gate),
        gold=FakeGoldClient({"XAU": Decimal("3200")}),
        fx=FakeFxClient(_USD_TWD),
    )
    _use(service)

    data = await _get_net_worth(client)

    # 美股 10 × 6000 + 黃金 10 錢 × 12000
    assert data["total_assets"] == "180000.00"
    assert data["prices_stale"] is True
    assert _as_of(data) == NOW - timedelta(days=3)
    gate.set()
    await service.wait_for_refreshes()


async def test_s180_09_stale_exchange_rate_converts_foreign_account(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _login(client, "s180-09@example.com")
    res = await client.post(
        "/api/v1/accounts",
        json={
            "name": "美金帳戶",
            "balance": "100.00",
            "color": "#3E8FD0",
            "icon": "bank",
            "currency": "USD",
        },
    )
    assert res.status_code == 201
    fetched_at = NOW - timedelta(days=1)
    await seed_quote(db, "fx", "USD:TWD", "31.5", fetched_at)
    fx = FakeFxClient({("USD", "TWD"): Decimal("33")})
    service = make_service(db, fx=fx)
    _use(service)

    data = await _get_net_worth(client)
    await service.wait_for_refreshes()

    assert data["total_assets"] == "3150.00"  # 100 USD × 昨天的 31.5
    assert data["accounts"] == [
        {"account_uid": res.json()["data"]["account_uid"], "converted_balance": "3150.00"}
    ]
    assert data["prices_stale"] is True
    assert _as_of(data) == fetched_at


async def test_s180_11_off_hours_stock_uses_close_snapshot_and_is_not_stale(
    db: AsyncSession,
) -> None:
    # 2026-11-10（二）20:00 台北：非盤中；快照在當天 13:35 收盤之後抓的
    off_hours = datetime(2026, 11, 10, 20, 0, tzinfo=MARKET_TZ).astimezone(UTC)
    user = User(email="s180-11@example.com")
    db.add(user)
    await db.flush()
    db.add(
        FinancialAsset(
            user_uid=user.user_uid,
            asset_type="stock",
            name="2330",
            input_quantity=Decimal(10),
            input_unit="股",
            base_quantity=Decimal(10),
            principal_amount=None,
        )
    )
    await db.flush()
    await StockClosePriceRepository(db).upsert(
        [
            StockQuote(
                ticker="2330",
                market="tse",
                name="台積電",
                price=Decimal("600"),
                trade_date=date(2026, 11, 10),
            )
        ],
        off_hours - timedelta(hours=6),
    )
    # 就算有一筆很舊的即時報價紀錄，非盤中也不該拿來用
    await seed_quote(db, "stock", "2330", "500", off_hours - timedelta(days=2))
    stock = FakeStockClient({"2330": Decimal("999")})
    pricing = make_service(db, now=off_hours, stock=stock)
    close = StockCloseService(db, now=lambda: off_hours)

    result = await NetWorthService(db, pricing, close).compute(user.user_uid)
    await pricing.wait_for_refreshes()

    assert result.total_assets == Decimal("6000.00")
    assert result.prices_stale is False
    assert result.prices_as_of is None
    assert stock.batch_calls == []
