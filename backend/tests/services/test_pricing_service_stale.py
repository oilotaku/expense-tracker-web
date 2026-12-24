"""PricingService「先回舊值、背景更新」（v1.8.0，→ ADR-0012）。

外部來源一律用假 client，不打網路；`price_quotes` 走真實測試資料庫，讀寫綁在 `db` fixture
的 session 上（外層交易結束 rollback，→ BE-081）；時間用注入的 `now`，不 sleep。
本檔的假 client 與 `quote_session_factory` 也給 `tests/api/test_net_worth_stale_prices.py` 用。
"""

import asyncio
from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.fund_nav_client import FundQuote
from app.clients.metal_price_client import MetalSymbol
from app.clients.stock_price_client import StockQuote
from app.clients.us_stock_price_client import UsStockPriceTimeoutError
from app.core.exceptions import AppError
from app.models.price_quote import PriceQuote
from app.repositories.price_quote_repository import PriceQuoteRepository
from app.services.pricing_service import (
    FX_RATE_TTL_SECONDS,
    PRICE_STALE_MAX_AGE_SECONDS,
    US_STOCK_QUOTE_TTL_SECONDS,
    PricingService,
    allow_stale_prices,
)

NOW = datetime(2026, 12, 23, 3, 0, tzinfo=UTC)

QuoteSessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


def quote_session_factory(db: AsyncSession) -> QuoteSessionFactory:
    """把 `price_quotes` 的讀寫綁在測試 session 上；同一個 session 不能並行使用，用鎖排隊。"""
    lock = asyncio.Lock()

    @asynccontextmanager
    async def _factory() -> AsyncIterator[AsyncSession]:
        async with lock:
            yield db

    return _factory


class FakeUsStockClient:
    """`gate` 有給時，查價會停在外部來源「尚未回應」的狀態，直到測試放行。"""

    def __init__(
        self,
        prices: dict[str, Decimal] | None = None,
        *,
        gate: asyncio.Event | None = None,
        error: AppError | None = None,
    ) -> None:
        self.prices = prices or {}
        self.gate = gate
        self.error = error
        self.started: list[str] = []
        self.finished: list[str] = []

    async def get_quote(self, ticker: str) -> Decimal:
        self.started.append(ticker)
        if self.gate is not None:
            await self.gate.wait()
        if self.error is not None:
            raise self.error
        self.finished.append(ticker)
        return self.prices[ticker]

    async def aclose(self) -> None:
        return None


class FakeFxClient:
    def __init__(
        self, rates: dict[tuple[str, str], Decimal] | None = None, *, error: AppError | None = None
    ) -> None:
        self.rates = rates or {}
        self.error = error
        self.calls: list[tuple[str, str]] = []

    async def get_rate(self, base: str, quote: str) -> Decimal:
        self.calls.append((base, quote))
        if self.error is not None:
            raise self.error
        return self.rates[(base, quote)]

    async def aclose(self) -> None:
        return None


class FakeFundClient:
    def __init__(
        self, navs: dict[str, Decimal] | None = None, *, error: AppError | None = None
    ) -> None:
        self.navs = navs or {}
        self.error = error
        self.calls: list[str] = []

    async def get_nav(self, fund_id: str) -> FundQuote:
        self.calls.append(fund_id)
        if self.error is not None:
            raise self.error
        return FundQuote(nav=self.navs[fund_id], currency="TWD")

    async def aclose(self) -> None:
        return None


class FakeGoldClient:
    def __init__(self, prices: dict[MetalSymbol, Decimal] | None = None) -> None:
        self.prices = prices or {}
        self.calls: list[MetalSymbol] = []

    async def get_spot_price(self, symbol: MetalSymbol) -> Decimal:
        self.calls.append(symbol)
        return self.prices[symbol]

    async def aclose(self) -> None:
        return None


class FakeStockClient:
    def __init__(self, prices: dict[str, Decimal] | None = None) -> None:
        self.prices = prices or {}
        self.batch_calls: list[list[str]] = []

    async def get_quote(self, ticker: str) -> StockQuote:
        return (await self.get_quotes([ticker]))[ticker]

    async def get_quotes(self, tickers: list[str]) -> dict[str, StockQuote]:
        self.batch_calls.append(list(tickers))
        return {
            t: StockQuote(ticker=t, market="tse", name=t, price=self.prices[t]) for t in tickers
        }

    async def aclose(self) -> None:
        return None


def make_service(
    db: AsyncSession | None,
    *,
    redis: Redis | None = None,
    now: datetime = NOW,
    stock: FakeStockClient | None = None,
    us: FakeUsStockClient | None = None,
    gold: FakeGoldClient | None = None,
    fx: FakeFxClient | None = None,
    fund: FakeFundClient | None = None,
    session_factory: QuoteSessionFactory | None = None,
) -> PricingService:
    if session_factory is None and db is not None:
        session_factory = quote_session_factory(db)
    return PricingService(
        redis=redis,
        stock_client=stock or FakeStockClient(),  # type: ignore[arg-type]
        us_stock_client=us or FakeUsStockClient(),  # type: ignore[arg-type]
        gold_client=gold or FakeGoldClient(),  # type: ignore[arg-type]
        fx_client=fx or FakeFxClient(),  # type: ignore[arg-type]
        fund_client=fund or FakeFundClient(),  # type: ignore[arg-type]
        quote_session_factory=session_factory,
        now=lambda: now,
    )


async def seed_quote(
    db: AsyncSession, kind: str, symbol: str, price: str, fetched_at: datetime
) -> None:
    await PriceQuoteRepository(db).upsert(kind, {symbol: Decimal(price)}, fetched_at)


async def load_quote(db: AsyncSession, kind: str, symbol: str) -> PriceQuote | None:
    return (await PriceQuoteRepository(db).find_by_symbols(kind, [symbol])).get(symbol)


_USD_TWD = {("USD", "TWD"): Decimal("32")}


async def test_s180_05_successful_fetch_is_saved_to_price_quotes(db: AsyncSession) -> None:
    service = make_service(
        db, us=FakeUsStockClient({"AAPL": Decimal("200")}), fx=FakeFxClient(_USD_TWD)
    )

    price = await service.get_us_stock_price("AAPL")

    assert price == Decimal("6400")
    us_row = await load_quote(db, "us_stock", "AAPL")
    assert us_row is not None
    assert us_row.price == Decimal("6400")  # 與 Redis 相同：已換算成 TWD 的單價
    assert us_row.fetched_at == NOW
    fx_row = await load_quote(db, "fx", "USD:TWD")
    assert fx_row is not None
    assert fx_row.price == Decimal("32")


async def test_batch_stock_fetch_saves_every_ticker(db: AsyncSession) -> None:
    stock = FakeStockClient({"2330": Decimal("600"), "2317": Decimal("150.5")})
    service = make_service(db, stock=stock)

    await service.get_stock_prices(["2330", "2317"])
    await service.get_stock_prices(["2330"])  # 重查同一檔：覆寫同一列，不新增

    for ticker, expected in (("2330", "600"), ("2317", "150.5")):
        row = await load_quote(db, "stock", ticker)
        assert row is not None
        assert row.price == Decimal(expected)


async def test_price_quote_write_failure_does_not_fail_the_lookup() -> None:
    @asynccontextmanager
    async def _broken() -> AsyncIterator[AsyncSession]:
        raise RuntimeError("database unavailable")
        yield  # pragma: no cover

    service = make_service(
        None,
        us=FakeUsStockClient({"AAPL": Decimal("200")}),
        fx=FakeFxClient(_USD_TWD),
        session_factory=_broken,
    )

    assert await service.get_us_stock_price("AAPL") == Decimal("6400")


async def test_existing_getters_do_not_return_stale_prices(db: AsyncSession) -> None:
    """沒有經過 `allow_stale_prices()` 的呼叫端（/dashboard 等）行為不變：照舊等外部來源。"""
    await seed_quote(db, "us_stock", "AAPL", "6000", NOW - timedelta(days=3))
    us = FakeUsStockClient({"AAPL": Decimal("200")})
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))

    assert await service.get_us_stock_price("AAPL") == Decimal("6400")
    assert us.finished == ["AAPL"]


async def test_database_quote_within_ttl_counts_as_fresh(db: AsyncSession) -> None:
    await seed_quote(
        db, "us_stock", "AAPL", "6000", NOW - timedelta(seconds=US_STOCK_QUOTE_TTL_SECONDS)
    )
    us = FakeUsStockClient({"AAPL": Decimal("200")})
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))

    with allow_stale_prices() as usage:
        price = await service.get_us_stock_price("AAPL")
    await service.wait_for_refreshes()

    assert price == Decimal("6000")
    assert usage.stale is False
    assert usage.as_of is None
    assert us.started == []


async def test_stale_quote_exactly_seven_days_old_is_used(db: AsyncSession) -> None:
    fetched_at = NOW - timedelta(seconds=PRICE_STALE_MAX_AGE_SECONDS)
    await seed_quote(db, "us_stock", "AAPL", "6000", fetched_at)
    gate = asyncio.Event()
    us = FakeUsStockClient({"AAPL": Decimal("200")}, gate=gate)
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))

    with allow_stale_prices() as usage:
        price = await service.get_us_stock_price("AAPL")

    assert price == Decimal("6000")
    assert usage.stale is True
    assert usage.as_of == fetched_at
    gate.set()
    await service.wait_for_refreshes()


async def test_stale_quote_one_second_past_seven_days_is_not_used(db: AsyncSession) -> None:
    await seed_quote(
        db,
        "us_stock",
        "AAPL",
        "6000",
        NOW - timedelta(seconds=PRICE_STALE_MAX_AGE_SECONDS + 1),
    )
    us = FakeUsStockClient({"AAPL": Decimal("200")})
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))

    with allow_stale_prices() as usage:
        price = await service.get_us_stock_price("AAPL")

    assert price == Decimal("6400")
    assert usage.stale is False
    assert us.finished == ["AAPL"]


async def test_s180_10_concurrent_lookups_share_one_background_refresh(db: AsyncSession) -> None:
    await seed_quote(db, "us_stock", "AAPL", "6000", NOW - timedelta(days=3))
    gate = asyncio.Event()
    us = FakeUsStockClient({"AAPL": Decimal("200")}, gate=gate)
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))

    async def _lookup() -> Decimal:
        with allow_stale_prices():
            return await service.get_us_stock_price("AAPL")

    prices = await asyncio.gather(_lookup(), _lookup())
    gate.set()
    await service.wait_for_refreshes()

    assert prices == [Decimal("6000"), Decimal("6000")]
    assert us.started == ["AAPL"]  # 外部來源只被查一次
    row = await load_quote(db, "us_stock", "AAPL")
    assert row is not None
    assert row.price == Decimal("6400")
    assert row.fetched_at == NOW


async def test_background_refresh_failure_keeps_the_stale_quote(
    db: AsyncSession, caplog: pytest.LogCaptureFixture
) -> None:
    fetched_at = NOW - timedelta(days=3)
    await seed_quote(db, "us_stock", "AAPL", "6000", fetched_at)
    service = make_service(db, us=FakeUsStockClient(error=UsStockPriceTimeoutError()))

    with allow_stale_prices() as usage:
        price = await service.get_us_stock_price("AAPL")
    await service.wait_for_refreshes()  # 背景失敗不向外拋

    assert price == Decimal("6000")
    assert usage.stale is True
    assert "price_refresh_failed" in caplog.text
    row = await load_quote(db, "us_stock", "AAPL")
    assert row is not None
    assert row.price == Decimal("6000")
    assert row.fetched_at == fetched_at


async def test_aclose_cancels_unfinished_background_refreshes(db: AsyncSession) -> None:
    await seed_quote(db, "us_stock", "AAPL", "6000", NOW - timedelta(days=3))
    us = FakeUsStockClient({"AAPL": Decimal("200")}, gate=asyncio.Event())  # 永不放行
    service = make_service(db, us=us, fx=FakeFxClient(_USD_TWD))
    before = asyncio.all_tasks()

    with allow_stale_prices():
        await service.get_us_stock_price("AAPL")
    await asyncio.sleep(0)  # 讓背景 task 開始跑到外部來源那一步
    started = asyncio.all_tasks() - before
    assert len(started) == 1

    await service.aclose()

    assert all(task.done() for task in started)
    assert us.started == ["AAPL"]
    assert us.finished == []


async def test_stale_stock_quotes_are_refreshed_in_one_background_batch(db: AsyncSession) -> None:
    """盤中台股（盲點 7）：舊價過期的多檔合併成一次背景批次查詢。"""
    fetched_at = NOW - timedelta(hours=1)
    await seed_quote(db, "stock", "2330", "600", fetched_at)
    await seed_quote(db, "stock", "2317", "150", fetched_at - timedelta(hours=1))
    stock = FakeStockClient({"2330": Decimal("610"), "2317": Decimal("155")})
    service = make_service(db, stock=stock)

    with allow_stale_prices() as usage:
        prices = await service.get_stock_prices(["2330", "2317"])

    assert prices == {"2330": Decimal("600"), "2317": Decimal("150")}
    assert usage.as_of == fetched_at - timedelta(hours=1)
    await service.wait_for_refreshes()
    assert stock.batch_calls == [["2330", "2317"]]
    row = await load_quote(db, "stock", "2330")
    assert row is not None
    assert row.price == Decimal("610")


async def test_metal_price_is_stale_when_spot_price_is_stale(db: AsyncSession) -> None:
    spot_at = NOW - timedelta(days=2)
    await seed_quote(db, "metal", "XAU", "3110.34768", spot_at)
    await seed_quote(db, "fx", "USD:TWD", "32", NOW - timedelta(seconds=FX_RATE_TTL_SECONDS))
    gold = FakeGoldClient({"XAU": Decimal("3200")})
    fx = FakeFxClient(_USD_TWD)
    service = make_service(db, gold=gold, fx=fx)

    with allow_stale_prices() as usage:
        price = await service.get_metal_price_per_mace("XAU")
    await service.wait_for_refreshes()

    # 3110.34768 USD/ozt ÷ 31.1034768 g × 32 × 37.5 g ÷ 10 = 12000 TWD/錢
    assert price == Decimal("12000")
    assert usage.as_of == spot_at
    assert fx.calls == []  # 匯率在 12 小時內，算新鮮
    assert gold.calls == ["XAU"]
