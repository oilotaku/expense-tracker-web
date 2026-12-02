from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.asset_trade import AssetTrade, AssetTradeSide
from app.models.transaction import Transaction, TransactionType


class AssetTradeRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create_transaction(
        self,
        *,
        user_uid: UUID,
        account_uid: UUID,
        transaction_date: datetime,
        description: str,
        amount: Decimal,
        created_by: UUID,
    ) -> Transaction:
        """買賣在交易清單的那一列：類型 trade、金額正數、沒有分類與轉帳欄位、付款方式空字串。

        不走 `TransactionRepository.create`：那邊依收支類型決定餘額正負，買賣的方向在成交紀錄上，
        餘額由呼叫端（AssetTradeService）另外調整。
        """
        transaction = Transaction(
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=None,
            transaction_date=transaction_date,
            description=description,
            amount=amount,
            transaction_type=TransactionType.TRADE,
            payment_method="",
            created_by=created_by,
            updated_by=created_by,
        )
        self.db.add(transaction)
        await self.db.flush()
        return transaction

    async def create(
        self,
        *,
        user_uid: UUID,
        financial_asset_uid: UUID,
        account_uid: UUID,
        transaction_uid: UUID,
        side: AssetTradeSide,
        trade_date: date,
        input_quantity: Decimal,
        input_unit: str,
        base_quantity: Decimal,
        amount: Decimal,
        cost: Decimal | None,
        realized_gain: Decimal | None,
        has_removed_holding: bool,
        created_by: UUID,
    ) -> AssetTrade:
        trade = AssetTrade(
            user_uid=user_uid,
            financial_asset_uid=financial_asset_uid,
            account_uid=account_uid,
            transaction_uid=transaction_uid,
            side=side,
            trade_date=trade_date,
            input_quantity=input_quantity,
            input_unit=input_unit,
            base_quantity=base_quantity,
            amount=amount,
            cost=cost,
            realized_gain=realized_gain,
            has_removed_holding=has_removed_holding,
            created_by=created_by,
            updated_by=created_by,
        )
        self.db.add(trade)
        await self.db.flush()
        return trade

    async def find_by_asset_trade_uid(
        self, asset_trade_uid: UUID, user_uid: UUID
    ) -> AssetTrade | None:
        # 同時以 user_uid 收斂：非本人的成交視同不存在（回 404，不洩漏存在性）
        stmt = select(AssetTrade).where(
            AssetTrade.asset_trade_uid == asset_trade_uid,
            AssetTrade.user_uid == user_uid,
            AssetTrade.is_deleted.is_(False),
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def find_latest_by_financial_asset_uid(
        self, financial_asset_uid: UUID
    ) -> AssetTrade | None:
        """該持股最近一筆未刪除成交：成交日期新到舊，同日再依建立時間；同一個 DB transaction 內
        建立的列 created_at 相同（now() 是 transaction 開始時間），最後以自增 uid 穩定排序。"""
        stmt = (
            select(AssetTrade)
            .where(
                AssetTrade.financial_asset_uid == financial_asset_uid,
                AssetTrade.is_deleted.is_(False),
            )
            .order_by(
                AssetTrade.trade_date.desc(), AssetTrade.created_at.desc(), AssetTrade.uid.desc()
            )
            .limit(1)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def soft_delete(self, trade: AssetTrade, deleted_by: UUID) -> None:
        """成交紀錄與對應的 trade 交易一併軟刪；餘額、持股的還原由呼叫端負責。"""
        trade.is_deleted = True
        trade.updated_by = deleted_by
        await self.db.flush()
        await self.db.execute(
            update(Transaction)
            .where(
                Transaction.transaction_uid == trade.transaction_uid,
                Transaction.is_deleted.is_(False),
            )
            .values(is_deleted=True, updated_at=func.now(), updated_by=deleted_by)
        )
