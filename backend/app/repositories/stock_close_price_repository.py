from collections.abc import Sequence
from datetime import date, datetime

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.clients.stock_price_client import StockQuote
from app.models.financial_asset import FinancialAsset
from app.models.recurring_rule import RecurringRule
from app.models.stock_close_price import StockClosePrice
from app.models.transaction import TransactionType


class StockClosePriceRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_held_tickers(self) -> list[str]:
        """持有中的台股與啟用中定期定額標的，去重排序。"""
        stmt = (
            select(FinancialAsset.name)
            .where(FinancialAsset.asset_type == "stock", FinancialAsset.is_deleted.is_(False))
            .union(
                select(RecurringRule.asset_name).where(
                    RecurringRule.transaction_type == TransactionType.TRADE,
                    RecurringRule.is_active.is_(True),
                    RecurringRule.is_deleted.is_(False),
                    RecurringRule.asset_name.is_not(None),
                )
            )
            .order_by("name")
        )
        return [ticker for ticker in (await self.db.scalars(stmt)).all() if ticker is not None]

    async def first_on_or_after(self, ticker: str, trade_date: date) -> StockClosePrice | None:
        stmt = (
            select(StockClosePrice)
            .where(
                StockClosePrice.ticker == ticker,
                StockClosePrice.trade_date >= trade_date,
                StockClosePrice.is_deleted.is_(False),
            )
            .order_by(StockClosePrice.trade_date)
            .limit(1)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def latest_before(self, ticker: str, trade_date: date) -> StockClosePrice | None:
        stmt = (
            select(StockClosePrice)
            .where(
                StockClosePrice.ticker == ticker,
                StockClosePrice.trade_date < trade_date,
                StockClosePrice.is_deleted.is_(False),
            )
            .order_by(StockClosePrice.trade_date.desc())
            .limit(1)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def upsert(self, quotes: Sequence[StockQuote], fetched_at: datetime) -> int:
        """同股號同交易日已存在就覆寫價格與 `fetched_at`；沒有 `trade_date` 的報價略過。"""
        rows = [
            {
                "ticker": q.ticker,
                "trade_date": q.trade_date,
                "close_price": q.price,
                "name": q.name,
                "fetched_at": fetched_at,
            }
            for q in quotes
            if q.trade_date is not None
        ]
        if not rows:
            return 0
        stmt = insert(StockClosePrice).values(rows)
        stmt = stmt.on_conflict_do_update(
            index_elements=["ticker", "trade_date"],
            index_where=text("is_deleted = false"),
            set_={
                "close_price": stmt.excluded.close_price,
                "name": stmt.excluded.name,
                "fetched_at": stmt.excluded.fetched_at,
                "updated_at": fetched_at,
            },
        )
        await self.db.execute(stmt)
        return len(rows)

    async def latest_by_tickers(self, tickers: Sequence[str]) -> dict[str, StockClosePrice]:
        """每檔股號最新交易日的一列（DISTINCT ON）。"""
        if not tickers:
            return {}
        stmt = (
            select(StockClosePrice)
            .where(StockClosePrice.ticker.in_(tickers), StockClosePrice.is_deleted.is_(False))
            .distinct(StockClosePrice.ticker)
            .order_by(StockClosePrice.ticker, StockClosePrice.trade_date.desc())
        )
        return {row.ticker: row for row in (await self.db.scalars(stmt)).all()}
