"""每個標的最近一次成功查到的報價（→ ADR-0012）：不歸屬使用者，一個標的一列，不是歷史紀錄。

`price` 與 Redis 報價快取該 key 的值相同（美股、基金是已換算成 TWD 的單價；貴金屬是現貨價
USD/ozt；匯率是 `base:quote` 的匯率），讀出來不需要再換算。Redis 過期後，淨資產用這裡 7 天內
的價格先回應，再在背景查新價。
"""

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import CheckConstraint, DateTime, Index, Numeric, String, text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import BaseModel, public_uid


class PriceQuote(BaseModel):
    __tablename__ = "price_quotes"

    price_quote_uid: Mapped[UUID] = public_uid()
    # stock / us_stock / fund / metal / fx
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    # 股號、基金代號、XAU/XAG；匯率為 "USD:TWD"
    symbol: Mapped[str] = mapped_column(String(64), nullable=False)
    # 匯率與「外幣價 × 匯率」的乘積小數位多，比金額欄位（18, 4）寬
    price: Mapped[Decimal] = mapped_column(Numeric(38, 18), nullable=False)
    # 這個價格向外部來源查到的時間（UTC）
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    __table_args__ = (
        CheckConstraint("price > 0", name="price_positive"),
        CheckConstraint("kind IN ('stock', 'us_stock', 'fund', 'metal', 'fx')", name="kind_known"),
        Index(
            "uq_price_quotes_kind_symbol",
            "kind",
            "symbol",
            unique=True,
            postgresql_where=text("is_deleted = false"),
        ),
    )
