from collections.abc import Sequence
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import extract, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.asset_trade import AssetTrade, AssetTradeSide
from app.models.financial_asset import FinancialAsset
from app.models.transaction import Transaction, TransactionType

# 「最近一筆」的唯一排序定義：成交日期新到舊，同日再依自增 uid（寫入順序）。不用 created_at：
# 它是 transaction 開始時間（now()），兩筆同時進來時先開始、後 commit 的那筆反而較早（AD-022）。
# 同一持股的成交都在持股鎖之後寫入，uid 順序即實際生效順序；成交日期又不得早於最近一筆
# （task-012），兩者一致。成交清單的排序、單一持股的最近一筆、清單 `deletable` 的判斷都用這一份，
# 規則調整只改這裡。
_LATEST_FIRST = (
    AssetTrade.trade_date.desc(),
    AssetTrade.uid.desc(),
)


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
        recurring_rule_uid: UUID | None = None,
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
            recurring_rule_uid=recurring_rule_uid,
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
        """該持股最近一筆未刪除成交（排序 → `_LATEST_FIRST`）。"""
        stmt = (
            select(AssetTrade)
            .where(
                AssetTrade.financial_asset_uid == financial_asset_uid,
                AssetTrade.is_deleted.is_(False),
            )
            .order_by(*_LATEST_FIRST)
            .limit(1)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def has_manual_buy_on_date(self, user_uid: UUID, ticker: str, trade_date: date) -> bool:
        stmt = (
            select(AssetTrade.asset_trade_uid)
            .join(
                FinancialAsset,
                FinancialAsset.financial_asset_uid == AssetTrade.financial_asset_uid,
            )
            .where(
                AssetTrade.user_uid == user_uid,
                AssetTrade.side == AssetTradeSide.BUY,
                AssetTrade.recurring_rule_uid.is_(None),
                AssetTrade.trade_date == trade_date,
                AssetTrade.is_deleted.is_(False),
                FinancialAsset.name == ticker,
                FinancialAsset.asset_type == "stock",
            )
            .limit(1)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none() is not None

    async def latest_trade_date_for_ticker(self, user_uid: UUID, ticker: str) -> date | None:
        stmt = (
            select(AssetTrade.trade_date)
            .join(
                FinancialAsset,
                FinancialAsset.financial_asset_uid == AssetTrade.financial_asset_uid,
            )
            .where(
                AssetTrade.user_uid == user_uid,
                AssetTrade.is_deleted.is_(False),
                FinancialAsset.name == ticker,
                FinancialAsset.asset_type == "stock",
            )
            .order_by(*_LATEST_FIRST)
            .limit(1)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def lock_symbol(self, user_uid: UUID, asset_type: str, name: str) -> None:
        """以（使用者、資產類型、正規化名稱）取交易層級 advisory lock，transaction 結束自動釋放。

        新代號還沒有持股列可 `FOR UPDATE`；買入先取這把鎖再查找／建立持股，兩筆同時買入同一個
        新代號時第二筆會等第一筆 commit，再合併進它建的持股（fixed §6）。名稱正規化與
        `FinancialAssetRepository.find_active_by_name` 的比對方式一致（去前後空白、轉小寫）。
        """
        key = f"asset_trade_symbol:{user_uid}:{asset_type}:{name.strip().lower()}"
        await self.db.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(key, 0))))

    async def find_latest_uids_by_financial_asset_uids(
        self, financial_asset_uids: Sequence[UUID]
    ) -> dict[UUID, UUID]:
        """一次查多檔持股各自最近一筆未刪除成交的 uid（持股 uid → 成交 uid），排序同上。"""
        if not financial_asset_uids:
            return {}
        stmt = (
            select(AssetTrade.financial_asset_uid, AssetTrade.asset_trade_uid)
            .where(
                AssetTrade.financial_asset_uid.in_(financial_asset_uids),
                AssetTrade.is_deleted.is_(False),
            )
            .distinct(AssetTrade.financial_asset_uid)
            .order_by(AssetTrade.financial_asset_uid, *_LATEST_FIRST)
        )
        return {asset_uid: trade_uid for asset_uid, trade_uid in (await self.db.execute(stmt))}

    async def list_by_user(
        self, user_uid: UUID, *, side: AssetTradeSide | None = None, year: int | None = None
    ) -> Sequence[tuple[AssetTrade, FinancialAsset]]:
        """成交清單（含已軟刪持股的名稱與類型），可依方向、成交年度篩選；排序 → `_LATEST_FIRST`。"""
        stmt = (
            select(AssetTrade, FinancialAsset)
            .join(
                FinancialAsset,
                FinancialAsset.financial_asset_uid == AssetTrade.financial_asset_uid,
            )
            .where(AssetTrade.user_uid == user_uid, AssetTrade.is_deleted.is_(False))
            .order_by(*_LATEST_FIRST)
        )
        if side is not None:
            stmt = stmt.where(AssetTrade.side == side)
        if year is not None:
            stmt = stmt.where(
                AssetTrade.trade_date >= date(year, 1, 1),
                AssetTrade.trade_date < date(year + 1, 1, 1),
            )
        return [(trade, asset) for trade, asset in (await self.db.execute(stmt)).all()]

    async def sum_realized_gain_by_month(self, user_uid: UUID, year: int) -> dict[int, Decimal]:
        """該年各月已實現損益加總（月份 → 合計）；只有有賣出的月份有值，損益 NULL 的賣出不計。

        `trade_date` 本身就是 API_TZ 的日曆日，直接取月份即可（→ AssetTrade 模型說明）。
        """
        month = extract("month", AssetTrade.trade_date)
        stmt = (
            select(month, func.sum(AssetTrade.realized_gain))
            .where(
                AssetTrade.user_uid == user_uid,
                AssetTrade.is_deleted.is_(False),
                AssetTrade.side == AssetTradeSide.SELL,
                AssetTrade.realized_gain.is_not(None),
                AssetTrade.trade_date >= date(year, 1, 1),
                AssetTrade.trade_date < date(year + 1, 1, 1),
            )
            .group_by(month)
        )
        return {int(m): total for m, total in (await self.db.execute(stmt)).all()}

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
