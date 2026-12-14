"""成交紀錄：資產買入／賣出各一列，對應一筆 `trade` 類型的交易（帳戶的錢進出）與一檔持股。

- 金額（`amount`）是實付（買入）或實收（賣出，已扣手續費與證交稅），一律正數。
- `cost`／`realized_gain` 只有賣出才有值：成本依平均成本法算（→ `app.services.asset_quantity`），
  已實現損益 = 金額 − 成本；持股沒有本金時兩者皆為 NULL。
- `has_removed_holding`：這筆賣出把持股全部賣光、持股因此被軟刪；刪除這筆成交時要把持股恢復。
- `trade_date` 是 API_TZ 的日曆日（成交日），不是時間點；對應交易的 `transaction_date` 為該日
  00:00 API_TZ 轉 UTC。
"""

from datetime import date
from decimal import Decimal
from enum import StrEnum
from uuid import UUID

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    Enum,
    ForeignKey,
    Index,
    Numeric,
    String,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import BaseModel, public_uid


class AssetTradeSide(StrEnum):
    BUY = "buy"
    SELL = "sell"


class AssetTrade(BaseModel):
    __tablename__ = "asset_trades"

    asset_trade_uid: Mapped[UUID] = public_uid()
    user_uid: Mapped[UUID] = mapped_column(ForeignKey("users.user_uid"), nullable=False, index=True)
    financial_asset_uid: Mapped[UUID] = mapped_column(
        ForeignKey("financial_assets.financial_asset_uid"), nullable=False, index=True
    )
    account_uid: Mapped[UUID] = mapped_column(
        ForeignKey("accounts.account_uid"), nullable=False, index=True
    )
    # 一筆成交恰對應一筆交易（唯一鍵本身即索引）
    transaction_uid: Mapped[UUID] = mapped_column(
        ForeignKey("transactions.transaction_uid"), nullable=False, unique=True
    )
    recurring_rule_uid: Mapped[UUID | None] = mapped_column(
        ForeignKey("recurring_rules.recurring_rule_uid"), nullable=True, index=True
    )
    side: Mapped[AssetTradeSide] = mapped_column(
        Enum(
            AssetTradeSide,
            name="asset_trade_side",
            native_enum=False,
            validate_strings=True,
            length=4,
            values_callable=lambda enum_cls: [member.value for member in enum_cls],
        ),
        nullable=False,
    )
    trade_date: Mapped[date] = mapped_column(Date, nullable=False)
    # 使用者輸入的數量與單位（張／股、兩／錢…），與換算後的基本單位數量
    input_quantity: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    input_unit: Mapped[str] = mapped_column(String(10), nullable=False)
    base_quantity: Mapped[Decimal] = mapped_column(Numeric(18, 4), nullable=False)
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 2), nullable=False)
    cost: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    realized_gain: Mapped[Decimal | None] = mapped_column(Numeric(18, 2), nullable=True)
    has_removed_holding: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )

    __table_args__ = (
        CheckConstraint("side IN ('buy', 'sell')", name="ck_asset_trades_side"),
        CheckConstraint("amount > 0", name="ck_asset_trades_amount_positive"),
        CheckConstraint(
            "input_quantity > 0 AND base_quantity > 0", name="ck_asset_trades_quantity_positive"
        ),
        # 買入沒有成本、損益，也不會移除持股；賣出的成本與損益同時有值或同時為 NULL
        CheckConstraint(
            "(side = 'buy' AND cost IS NULL AND realized_gain IS NULL "
            "AND has_removed_holding = false) OR "
            "(side = 'sell' AND (cost IS NULL) = (realized_gain IS NULL) "
            "AND (cost IS NULL OR cost >= 0))",
            name="ck_asset_trades_side_shape",
        ),
        # 成交清單／已實現損益依使用者 + 成交日期篩選排序（task-002）
        Index(
            "idx_asset_trades_user_uid_trade_date",
            "user_uid",
            text("trade_date DESC"),
            postgresql_where=text("is_deleted = false"),
        ),
    )
