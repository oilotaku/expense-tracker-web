from collections.abc import Mapping, Sequence
from datetime import datetime
from decimal import Decimal

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.price_quote import PriceQuote


class PriceQuoteRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def find_by_symbols(self, kind: str, symbols: Sequence[str]) -> dict[str, PriceQuote]:
        if not symbols:
            return {}
        stmt = select(PriceQuote).where(
            PriceQuote.kind == kind,
            PriceQuote.symbol.in_(symbols),
            PriceQuote.is_deleted.is_(False),
        )
        return {row.symbol: row for row in (await self.db.scalars(stmt)).all()}

    async def upsert(self, kind: str, prices: Mapping[str, Decimal], fetched_at: datetime) -> None:
        """一個標的一列：已存在就覆寫價格與 `fetched_at`。"""
        if not prices:
            return
        stmt = insert(PriceQuote).values(
            [
                {"kind": kind, "symbol": symbol, "price": price, "fetched_at": fetched_at}
                for symbol, price in sorted(prices.items())
            ]
        )
        stmt = stmt.on_conflict_do_update(
            index_elements=["kind", "symbol"],
            index_where=text("is_deleted = false"),
            set_={
                "price": stmt.excluded.price,
                "fetched_at": stmt.excluded.fetched_at,
                "updated_at": func.now(),
            },
        )
        await self.db.execute(stmt)
