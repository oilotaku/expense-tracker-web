"""報價快取層：cache-aside（純加速型快取，→ CACHE-007）。

流程：查 Redis cache → miss 才呼叫外部 client → 寫回 cache（帶 TTL）→ 回傳；
Redis 不可用時 `app.core.cache` 已回 `None`，直接退化為每次都呼叫外部來源，
只記 `WARNING`，不向使用者回錯。外部 client 的錯誤（逾時 / 限流 / 格式異常）
一律原樣往外拋（`TwseMisError` / `MetalPriceError` / `ExchangeRateError` 家族，
→ BE-064），由呼叫端（task-016 淨資產彙總）決定如何呈現。

TTL 依 ADR 記載的自限速率設定：
- 台股（ADR-0001）：`STOCK_QUOTE_TTL_SECONDS`，配合 client 端 ~1 req/2s 限速。
- 美股（ADR-0003）：`US_STOCK_QUOTE_TTL_SECONDS`，沿用同一數值，配合 client 端 1 req/s 限速。
- 貴金屬現貨價（ADR-0002）：`METAL_PRICE_TTL_SECONDS` = 5 分鐘（每來源最多每 5 分鐘 1 次）。
- 匯率（ADR-0002）：`FX_RATE_TTL_SECONDS`，`open.er-api.com` 每日才更新一次；美股 USD→TWD
  換算複用同一支 `_get_usd_twd_rate()`，不另開匯率快取。
- 基金（ADR-0005）：`FUND_NAV_TTL_SECONDS` = 10 分鐘（淨值每日才更新一次）；非 TWD 級別用
  同一套匯率快取（`get_exchange_rate`）換算。

上一次成功查到的價格另外存在 `price_quotes`（→ ADR-0012）：每次成功向外部來源查到價格都
覆寫該標的那一列。`allow_stale_prices()` 範圍內（淨資產）Redis 過期時先讀它：在該類 TTL 內算
新鮮；7 天內回舊價並在背景查新價；沒有或超過 7 天才等外部來源。範圍外的呼叫端只寫不讀，
行為與以前相同。

回傳的單價已是 `financial_assets.base_quantity`（股數 / 錢數 / 單位數）可直接相乘的基本單位市價，
不需呼叫端再次換算（→ `app/utils/unit_conversion.py` 模組頂註解）。
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable, Iterator, Mapping, Sequence
from contextlib import AbstractAsyncContextManager, contextmanager
from contextvars import ContextVar
from datetime import datetime
from decimal import Decimal
from typing import Final

from pydantic import BaseModel, field_serializer
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.fund_nav_client import CnyesFundClient
from app.clients.metal_price_client import ExchangeRateClient, GoldApiClient, MetalSymbol
from app.clients.stock_price_client import TwseMisClient
from app.clients.us_stock_price_client import YahooFinanceClient
from app.core.cache import get_cached_bytes, set_cached_bytes
from app.repositories.price_quote_repository import PriceQuoteRepository
from app.utils.datetime import now_utc

logger = logging.getLogger(__name__)

_APP: Final[str] = "expense_tracker_web"
_VERSION: Final[str] = "v1"

# TTL 上限依 CACHE-013「純加速快取 60–600s」；股票/貴金屬皆屬此類。
STOCK_QUOTE_TTL_SECONDS: Final[int] = 90  # ADR-0001：~1 req/2s 自限 + 可接受數分鐘延遲
US_STOCK_QUOTE_TTL_SECONDS: Final[int] = 90  # ADR-0003：沿用同一數值
METAL_PRICE_TTL_SECONDS: Final[int] = 300  # ADR-0002：每來源最多每 5 分鐘 1 次
FUND_NAV_TTL_SECONDS: Final[int] = 600  # ADR-0005：淨值每日更新，10 分鐘足夠
FX_RATE_TTL_SECONDS: Final[int] = 43200  # ADR-0002：open.er-api.com 每日更新一次，取 12 小時

# 舊價最久可用多久（→ ADR-0012）：剛好 7 天整可用，超過才不可用
PRICE_STALE_MAX_AGE_SECONDS: Final[int] = 7 * 24 * 3600

# 換算常數（ADR-0002）
TROY_OUNCE_GRAMS: Final[Decimal] = Decimal("31.1034768")
GRAMS_PER_TAEL: Final[Decimal] = Decimal("37.5")  # 1 台兩 = 37.5 g
MACE_PER_TAEL: Final[Decimal] = Decimal(10)  # 1 錢 = 1/10 兩


# `price_quotes.kind`（與 Redis key 的類別段相同）
_KIND_STOCK: Final[str] = "stock"
_KIND_US_STOCK: Final[str] = "us_stock"
_KIND_FUND: Final[str] = "fund"
_KIND_METAL: Final[str] = "metal"
_KIND_FX: Final[str] = "fx"


def _stock_quote_key(ticker: str) -> str:
    return f"{_APP}:{_VERSION}:price:stock:{ticker}"


def _us_stock_quote_key(ticker: str) -> str:
    return f"{_APP}:{_VERSION}:price:us_stock:{ticker}"


def _fund_nav_key(fund_id: str) -> str:
    return f"{_APP}:{_VERSION}:price:fund:{fund_id}"


def _metal_price_key(symbol: MetalSymbol) -> str:
    return f"{_APP}:{_VERSION}:price:metal:{symbol}"


def _fx_rate_key(base: str, quote: str) -> str:
    return f"{_APP}:{_VERSION}:price:fx:{base}:{quote}"


class _CachedDecimal(BaseModel):
    """快取 value 一律 JSON（→ CACHE-015）；Decimal 明確序列化為字串以保留精度（→ DB-038）。"""

    value: Decimal

    @field_serializer("value", when_used="json")
    def _value_to_str(self, v: Decimal) -> str:
        return str(v)


async def _get_cached_decimal(redis: Redis | None, key: str) -> Decimal | None:
    raw = await get_cached_bytes(redis, key)
    if raw is None:
        return None
    return _CachedDecimal.model_validate_json(raw).value


async def _set_cached_decimal(redis: Redis | None, key: str, value: Decimal, ttl: int) -> None:
    await set_cached_bytes(redis, key, _CachedDecimal(value=value).model_dump_json().encode(), ttl)


QuoteSessionFactory = Callable[[], AbstractAsyncContextManager[AsyncSession]]


class StalePriceUsage:
    """`allow_stale_prices()` 範圍內用到了哪些舊價。"""

    def __init__(self) -> None:
        self._fetched_at: list[datetime] = []

    def record(self, fetched_at: datetime) -> None:
        self._fetched_at.append(fetched_at)

    @property
    def stale(self) -> bool:
        return bool(self._fetched_at)

    @property
    def as_of(self) -> datetime | None:
        """用到的舊價中最舊那一筆的查價時間；沒用到舊價為 None。"""
        return min(self._fetched_at, default=None)


_stale_usage: ContextVar[StalePriceUsage | None] = ContextVar("price_stale_usage", default=None)


@contextmanager
def allow_stale_prices() -> Iterator[StalePriceUsage]:
    """淨資產用的入口（→ ADR-0012）：範圍內呼叫 `PricingService` 的查價方法時，Redis 過期就用
    `price_quotes` 裡 7 天內的舊價立刻回傳並在背景查新價，用到的舊價記在回傳的物件上。

    範圍外的呼叫端（/dashboard、資產買賣等）行為不變：Redis 過期就等外部來源。
    """
    usage = StalePriceUsage()
    token = _stale_usage.set(usage)
    try:
        yield usage
    finally:
        _stale_usage.reset(token)


class PricingService:
    """股票 / 基金 / 貴金屬報價服務，皆為純加速型快取（→ CACHE-007）。"""

    def __init__(
        self,
        redis: Redis | None,
        stock_client: TwseMisClient | None = None,
        us_stock_client: YahooFinanceClient | None = None,
        gold_client: GoldApiClient | None = None,
        fx_client: ExchangeRateClient | None = None,
        fund_client: CnyesFundClient | None = None,
        quote_session_factory: QuoteSessionFactory | None = None,
        now: Callable[[], datetime] = now_utc,
    ) -> None:
        self._redis = redis
        # 沒給時不讀寫 `price_quotes`（只有 Redis 快取，等同 v1.8.0 以前的行為）；背景查價與
        # 寫入不能沿用請求的 session，所以拿的是「開新 session」的方法而不是 session 本身
        self._quote_session_factory = quote_session_factory
        self._now = now
        self._refresh_tasks: dict[tuple[str, str], asyncio.Task[None]] = {}
        self._stock_client = stock_client or TwseMisClient()
        self._us_stock_client = us_stock_client or YahooFinanceClient()
        self._gold_client = gold_client or GoldApiClient()
        self._fx_client = fx_client or ExchangeRateClient()
        self._fund_client = fund_client or CnyesFundClient()

    async def aclose(self) -> None:
        """取消並等待未完成的背景查價，再關閉底下所有外部 API client 的連線池；app lifespan
        關閉時呼叫（→ `app/main.py`）。"""
        tasks = set(self._refresh_tasks.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        for client in (
            self._stock_client,
            self._us_stock_client,
            self._gold_client,
            self._fx_client,
            self._fund_client,
        ):
            await client.aclose()

    async def wait_for_refreshes(self) -> None:
        """等目前所有背景查價跑完（成功或失敗都算）；給測試用，不靠 sleep。"""
        while self._refresh_tasks:
            await asyncio.gather(*set(self._refresh_tasks.values()), return_exceptions=True)

    async def get_stock_price(self, ticker: str) -> Decimal:
        """回傳台股每股市價（TWD）；命中快取 TTL 內不重打 TWSE MIS。"""

        async def _fetch() -> Decimal:
            return (await self._stock_client.get_quote(ticker)).price

        return await self._get_price(
            _KIND_STOCK, ticker, _stock_quote_key(ticker), STOCK_QUOTE_TTL_SECONDS, _fetch
        )

    async def get_stock_prices(self, tickers: Sequence[str]) -> dict[str, Decimal]:
        """批次版 `get_stock_price`：先逐檔查快取，只有快取未命中的股號才整批發一次
        `TwseMisClient.get_quotes()`（→ 該檔模組頂註解「批次查詢」段），取代逐檔序列呼叫
        `get_stock_price()`——持有多檔不同股票時，序列寫法會被 `TwseMisClient` 內部的自我
        限速鎖疊加拖慢（使用者回報淨資產卡片載入過久的根因），批次後不論股數多寡都只需要
        最多 2 次外部呼叫。全部命中快取時完全不打外部 API。

        `allow_stale_prices()` 範圍內，快取未命中而 `price_quotes` 有可用價格的股號不等外部
        來源；其中舊價過期的合併成一次背景批次查詢。
        """
        unique = list(dict.fromkeys(tickers))
        if not unique:
            return {}

        result: dict[str, Decimal] = {}
        misses: list[str] = []
        for ticker in unique:
            cached = await _get_cached_decimal(self._redis, _stock_quote_key(ticker))
            if cached is not None:
                result[ticker] = cached
            else:
                misses.append(ticker)

        usage = _stale_usage.get()
        if usage is not None and misses:
            saved = await self._load_quotes(_KIND_STOCK, misses)
            stale: list[str] = []
            for ticker, (price, fetched_at) in saved.items():
                age = self._age_seconds(fetched_at)
                if age > PRICE_STALE_MAX_AGE_SECONDS:
                    continue
                result[ticker] = price
                if age > STOCK_QUOTE_TTL_SECONDS:
                    usage.record(fetched_at)
                    stale.append(ticker)
            misses = [ticker for ticker in misses if ticker not in result]
            pending = [t for t in stale if (_KIND_STOCK, t) not in self._refresh_tasks]
            if pending:
                self._start_refresh(
                    [(_KIND_STOCK, ticker) for ticker in pending],
                    lambda: self._fetch_stock_prices(pending),
                )

        if misses:
            result.update(await self._fetch_stock_prices(misses))

        return result

    async def _fetch_stock_prices(self, tickers: Sequence[str]) -> dict[str, Decimal]:
        quotes = await self._stock_client.get_quotes(tickers)
        prices = {ticker: quotes[ticker].price for ticker in tickers}
        for ticker, price in prices.items():
            await _set_cached_decimal(
                self._redis, _stock_quote_key(ticker), price, STOCK_QUOTE_TTL_SECONDS
            )
        await self._save_quotes(_KIND_STOCK, prices)
        return prices

    async def get_us_stock_price(self, ticker: str) -> Decimal:
        """回傳美股每股市價（TWD，已用 USD/TWD 匯率換算，→ ADR-0003）；命中快取 TTL 內不重打
        Yahoo Finance。匯率沿用 `_get_usd_twd_rate()`，跟貴金屬換算共用同一份匯率快取。
        """

        async def _fetch() -> Decimal:
            price_usd = await self._us_stock_client.get_quote(ticker)
            return price_usd * await self._get_usd_twd_rate()

        return await self._get_price(
            _KIND_US_STOCK, ticker, _us_stock_quote_key(ticker), US_STOCK_QUOTE_TTL_SECONDS, _fetch
        )

    async def get_fund_price(self, fund_id: str) -> Decimal:
        """回傳基金每單位淨值（TWD，非 TWD 級別已用匯率換算，→ ADR-0005）；命中快取 TTL 內
        不重打鉅亨網。TWD 級別不查匯率。
        """

        async def _fetch() -> Decimal:
            quote = await self._fund_client.get_nav(fund_id)
            if quote.currency == "TWD":
                return quote.nav
            return quote.nav * await self.get_exchange_rate(quote.currency, "TWD")

        return await self._get_price(
            _KIND_FUND, fund_id, _fund_nav_key(fund_id), FUND_NAV_TTL_SECONDS, _fetch
        )

    async def get_metal_price_per_mace(self, symbol: MetalSymbol) -> Decimal:
        """回傳每錢市價（TWD），公式見 `docs/Arch/adr/0002-metal-price-source.md`。

        金屬現貨價與 USD/TWD 匯率各自獨立快取（TTL 不同），任一項命中快取即不重打對應來源。
        """
        price_usd_per_ozt = await self._get_metal_spot_price(symbol)
        usd_twd_rate = await self._get_usd_twd_rate()
        usd_per_gram = price_usd_per_ozt / TROY_OUNCE_GRAMS
        twd_per_gram = usd_per_gram * usd_twd_rate
        twd_per_tael = twd_per_gram * GRAMS_PER_TAEL
        return twd_per_tael / MACE_PER_TAEL

    async def _get_metal_spot_price(self, symbol: MetalSymbol) -> Decimal:
        return await self._get_price(
            _KIND_METAL,
            symbol,
            _metal_price_key(symbol),
            METAL_PRICE_TTL_SECONDS,
            lambda: self._gold_client.get_spot_price(symbol),
        )

    async def _get_usd_twd_rate(self) -> Decimal:
        return await self.get_exchange_rate("USD", "TWD")

    async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
        """回傳 `base` → `quote` 匯率，供帳戶幣別換算（淨資產/Dashboard/轉帳）重用同一套
        `ExchangeRateClient` + Redis 快取機制（原本只有 `_get_usd_twd_rate()` 這個 private
        寫死用法，這裡把它泛化成公開方法，`_get_usd_twd_rate()` 保留給既有美股/貴金屬呼叫端
        不用改）。`base == quote` 時直接回 1，不打外部 API、不佔快取。
        """
        if base == quote:
            return Decimal(1)
        return await self._get_price(
            _KIND_FX,
            f"{base}:{quote}",
            _fx_rate_key(base, quote),
            FX_RATE_TTL_SECONDS,
            lambda: self._fx_client.get_rate(base, quote),
        )

    # --- 共用流程：Redis →（允許舊價時）price_quotes → 外部來源（→ ADR-0012）---

    async def _get_price(
        self, kind: str, symbol: str, key: str, ttl: int, fetch: Callable[[], Awaitable[Decimal]]
    ) -> Decimal:
        cached = await _get_cached_decimal(self._redis, key)
        if cached is not None:
            return cached
        usage = _stale_usage.get()
        if usage is not None:
            saved = (await self._load_quotes(kind, [symbol])).get(symbol)
            if saved is not None:
                price, fetched_at = saved
                age = self._age_seconds(fetched_at)
                if age <= ttl:
                    return price
                if age <= PRICE_STALE_MAX_AGE_SECONDS:
                    usage.record(fetched_at)
                    if (kind, symbol) not in self._refresh_tasks:
                        self._start_refresh(
                            [(kind, symbol)],
                            lambda: self._fetch_and_save(kind, symbol, key, ttl, fetch),
                        )
                    return price
        return await self._fetch_and_save(kind, symbol, key, ttl, fetch)

    async def _fetch_and_save(
        self, kind: str, symbol: str, key: str, ttl: int, fetch: Callable[[], Awaitable[Decimal]]
    ) -> Decimal:
        # 向外部來源查價時，過程中要用的匯率一律取新鮮的：用舊匯率換算出來的價格不能存成新價
        token = _stale_usage.set(None)
        try:
            price = await fetch()
        finally:
            _stale_usage.reset(token)
        await _set_cached_decimal(self._redis, key, price, ttl)
        await self._save_quotes(kind, {symbol: price})
        return price

    def _age_seconds(self, fetched_at: datetime) -> float:
        return (self._now() - fetched_at).total_seconds()

    async def _load_quotes(
        self, kind: str, symbols: Sequence[str]
    ) -> dict[str, tuple[Decimal, datetime]]:
        """讀不到（沒接資料庫、查詢失敗）就當作沒有舊價，照舊等外部來源。"""
        if self._quote_session_factory is None:
            return {}
        try:
            async with self._quote_session_factory() as session:
                rows = await PriceQuoteRepository(session).find_by_symbols(kind, symbols)
                return {symbol: (row.price, row.fetched_at) for symbol, row in rows.items()}
        except Exception:
            logger.warning("price_quote_load_failed", exc_info=True, extra={"kind": kind})
            return {}

    async def _save_quotes(self, kind: str, prices: Mapping[str, Decimal]) -> None:
        """寫入失敗不可讓查價失敗：記 log 後照樣回傳價格。"""
        if self._quote_session_factory is None:
            return
        try:
            async with self._quote_session_factory() as session:
                await PriceQuoteRepository(session).upsert(kind, prices, self._now())
                await session.commit()
        except Exception:
            logger.warning("price_quote_save_failed", exc_info=True, extra={"kind": kind})

    def _start_refresh(
        self, keys: Sequence[tuple[str, str]], refresh: Callable[[], Awaitable[object]]
    ) -> None:
        """背景查價：同一標的同時只跑一個（single-flight，→ CACHE-020）。由本服務持有 task
        參考（避免被 GC），跑完自動移除；失敗只記 log，舊值照用，下一次請求再試。
        """

        async def _run() -> None:
            _stale_usage.set(None)  # task 複製了呼叫端的 context；背景查價一律向外部來源查
            try:
                await refresh()
            except Exception:
                logger.warning("price_refresh_failed", exc_info=True, extra={"quotes": list(keys)})

        task = asyncio.create_task(_run())
        for key in keys:
            self._refresh_tasks[key] = task

        def _forget(_: asyncio.Task[None]) -> None:
            for key in keys:
                if self._refresh_tasks.get(key) is task:
                    del self._refresh_tasks[key]

        task.add_done_callback(_forget)
