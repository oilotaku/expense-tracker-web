"""資產買入／賣出／刪除最近一筆成交（propose-v1.3.0）。

- 買賣以 `trade` 類型交易記在交易清單（金額正數，不算收支），另寫一筆成交紀錄（`asset_trades`），
  帳戶餘額原子加減；每個操作的跨表寫入（持股、交易、帳戶、成交紀錄）在同一個 DB transaction
  （→ BE-038；呼叫端已在 transaction 內時用 savepoint）。
- 同一持股的買賣與刪除先 `SELECT ... FOR UPDATE` 鎖住持股列再計算，併發結果等同依序執行；買入在
  查找／建立持股前另取（使用者、類型、名稱）的 advisory lock，尚未持有的新代號也不會建出兩筆。
- 成交須照日期順序記：合併進既有持股的買入與賣出，成交日期不得早於該持股最近一筆成交（同日可）。
- 成本用平均成本法（→ `asset_quantity.sell_cost`），賣光時持股軟刪並在成交紀錄標記
  `has_removed_holding`，刪除那筆賣出時把持股恢復。
- 只能刪該持股最近一筆成交（成交日期、建立時間排序），還原必須能完整回到成交前的數字，
  做不到（持股被手動改小或手動刪除、帳戶已刪除）就 409、不動任何資料。
- 「今天」以 API_TZ 認定（→ CORE-041），`now` 可注入供測試固定時間（→ BE-088）。
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time
from decimal import Decimal
from typing import cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession, AsyncSessionTransaction

from app.core.exceptions import AppError, ConflictError, NotFoundError
from app.models.asset_trade import AssetTrade, AssetTradeSide
from app.models.financial_asset import FinancialAsset
from app.repositories.account_repository import AccountRepository
from app.repositories.asset_trade_repository import AssetTradeRepository
from app.repositories.financial_asset_repository import FinancialAssetRepository
from app.schemas.financial_asset import (
    AssetType,
    validate_name_for_asset_type,
    validate_unit_for_asset_type,
)
from app.services.asset_quantity import (
    merged_principal,
    merged_quantity,
    quantity_in_unit,
    sell_cost,
    to_base_quantity,
)
from app.utils.currency import SupportedCurrency
from app.utils.datetime import API_TZ, now_utc, to_api_tz, to_utc

_ACCOUNT_NOT_FOUND = "帳戶不存在"
_ASSET_NOT_FOUND = "持股不存在"
_TRADE_NOT_FOUND = "成交紀錄不存在"


@dataclass(frozen=True)
class TradeResult:
    """`asset` 為成交後的持股；賣光時 `asset.is_deleted` 為 True（`trade.has_removed_holding`）。"""

    trade: AssetTrade
    asset: FinancialAsset


@dataclass(frozen=True)
class TradeListEntry:
    """成交清單一列：成交、其持股（含已軟刪）、是否為該持股最近一筆（可刪）。"""

    trade: AssetTrade
    asset: FinancialAsset
    deletable: bool


@dataclass(frozen=True)
class RealizedSummary:
    """`months` 固定 12 筆（1..12），沒有賣出的月份為 0。"""

    year: int
    total: Decimal
    months: list[tuple[int, Decimal]]


def _unprocessable(detail: str) -> AppError:
    return AppError(detail, response_code=422, status_code=422)


def _format_quantity(quantity: Decimal) -> str:
    """交易描述用：去掉多餘的小數零（100.0000 → 100、0.5000 → 0.5），不出現科學記號。"""
    return f"{quantity.normalize():f}"


class AssetTradeService:
    def __init__(self, db: AsyncSession, *, now: Callable[[], datetime] = now_utc) -> None:
        self.db = db
        self._now = now
        self.account_repo = AccountRepository(db)
        self.asset_repo = FinancialAssetRepository(db)
        self.trade_repo = AssetTradeRepository(db)

    def today(self) -> date:
        """API_TZ 的今天（成交日期預設值）。"""
        return to_api_tz(self._now()).date()

    async def list_trades(
        self, *, user_uid: UUID, side: AssetTradeSide | None = None, year: int | None = None
    ) -> Sequence[TradeListEntry]:
        rows = await self.trade_repo.list_by_user(user_uid, side=side, year=year)
        latest = await self.trade_repo.find_latest_uids_by_financial_asset_uids(
            list({trade.financial_asset_uid for trade, _ in rows})
        )
        return [
            TradeListEntry(
                trade=trade,
                asset=asset,
                deletable=latest.get(trade.financial_asset_uid) == trade.asset_trade_uid,
            )
            for trade, asset in rows
        ]

    async def is_latest(self, trade: AssetTrade) -> bool:
        """這筆是否為該持股最近一筆成交（可刪）；與清單 `deletable` 同一份排序定義。"""
        latest = await self.trade_repo.find_latest_by_financial_asset_uid(trade.financial_asset_uid)
        return latest is not None and latest.asset_trade_uid == trade.asset_trade_uid

    async def realized_summary(self, *, user_uid: UUID, year: int) -> RealizedSummary:
        by_month = await self.trade_repo.sum_realized_gain_by_month(user_uid, year)
        months = [(m, by_month.get(m, Decimal("0.00"))) for m in range(1, 13)]
        return RealizedSummary(
            year=year, total=sum((t for _, t in months), Decimal("0.00")), months=months
        )

    async def buy(
        self,
        *,
        user_uid: UUID,
        account_uid: UUID,
        asset_type: AssetType,
        name: str,
        quantity: Decimal,
        unit: str,
        amount: Decimal,
        trade_date: date,
        recurring_rule_uid: UUID | None = None,
        description_suffix: str = "",
    ) -> TradeResult:
        name = name.strip()
        self._validate_trade(quantity, amount, trade_date)
        try:
            validate_name_for_asset_type(asset_type, name)
        except ValueError as e:
            raise _unprocessable(str(e)) from e
        base_quantity = _to_base_quantity(asset_type, quantity, unit)

        async with self._atomic():
            await self._require_twd_account(account_uid, user_uid)
            await self.trade_repo.lock_symbol(user_uid, asset_type, name)
            asset = await self.asset_repo.find_active_by_name(
                user_uid, asset_type, name, for_update=True
            )
            if asset is None:
                asset = await self.asset_repo.create(
                    user_uid=user_uid,
                    asset_type=asset_type,
                    name=name,
                    input_quantity=quantity,
                    input_unit=unit,
                    base_quantity=base_quantity,
                    principal_amount=amount,
                    created_by=user_uid,
                )
            else:
                await self._require_not_before_latest(asset, trade_date)
                merged_input, merged_unit, merged_base = merged_quantity(
                    asset, asset_type, quantity, unit, base_quantity
                )
                await self.asset_repo.set_position(
                    asset,
                    input_quantity=merged_input,
                    input_unit=merged_unit,
                    base_quantity=merged_base,
                    principal_amount=merged_principal(asset.principal_amount, amount),
                    is_deleted=False,
                    updated_by=user_uid,
                )

            trade = await self._record(
                user_uid=user_uid,
                account_uid=account_uid,
                asset=asset,
                side=AssetTradeSide.BUY,
                trade_date=trade_date,
                quantity=quantity,
                unit=unit,
                base_quantity=base_quantity,
                amount=amount,
                cost=None,
                has_removed_holding=False,
                recurring_rule_uid=recurring_rule_uid,
                description_suffix=description_suffix,
            )
            await self.account_repo.adjust_balance(account_uid, -amount)
        return TradeResult(trade=trade, asset=asset)

    async def sell(
        self,
        *,
        user_uid: UUID,
        account_uid: UUID,
        financial_asset_uid: UUID,
        quantity: Decimal,
        unit: str,
        amount: Decimal,
        trade_date: date,
    ) -> TradeResult:
        self._validate_trade(quantity, amount, trade_date)

        async with self._atomic():
            await self._require_twd_account(account_uid, user_uid)
            asset = await self.asset_repo.find_by_financial_asset_uid(
                financial_asset_uid, user_uid, for_update=True
            )
            if asset is None:
                raise NotFoundError(_ASSET_NOT_FOUND)
            await self._require_not_before_latest(asset, trade_date)
            asset_type = cast(AssetType, asset.asset_type)
            sell_base = _to_base_quantity(asset_type, quantity, unit)
            held_base = asset.base_quantity
            if sell_base > held_base:
                raise _unprocessable("賣出數量超過持有數量")

            cost = sell_cost(asset.principal_amount, sell_base, held_base)
            removes_holding = sell_base == held_base
            if removes_holding:
                # 持股的數量、本金保留賣出前的值，刪除這筆賣出時直接恢復
                await self.asset_repo.set_position(
                    asset,
                    input_quantity=asset.input_quantity,
                    input_unit=asset.input_unit,
                    base_quantity=held_base,
                    principal_amount=asset.principal_amount,
                    is_deleted=True,
                    updated_by=user_uid,
                )
            else:
                remaining_base = held_base - sell_base
                remaining_input, remaining_unit = quantity_in_unit(
                    asset_type, asset.input_unit, remaining_base
                )
                remaining_principal = (
                    asset.principal_amount - cost
                    if asset.principal_amount is not None and cost is not None
                    else asset.principal_amount
                )
                await self.asset_repo.set_position(
                    asset,
                    input_quantity=remaining_input,
                    input_unit=remaining_unit,
                    base_quantity=remaining_base,
                    principal_amount=remaining_principal,
                    is_deleted=False,
                    updated_by=user_uid,
                )

            trade = await self._record(
                user_uid=user_uid,
                account_uid=account_uid,
                asset=asset,
                side=AssetTradeSide.SELL,
                trade_date=trade_date,
                quantity=quantity,
                unit=unit,
                base_quantity=sell_base,
                amount=amount,
                cost=cost,
                has_removed_holding=removes_holding,
            )
            await self.account_repo.adjust_balance(account_uid, amount)
        return TradeResult(trade=trade, asset=asset)

    async def delete(self, *, user_uid: UUID, asset_trade_uid: UUID) -> None:
        async with self._atomic():
            trade = await self.trade_repo.find_by_asset_trade_uid(asset_trade_uid, user_uid)
            if trade is None:
                raise NotFoundError(_TRADE_NOT_FOUND)
            current = await self.asset_repo.find_by_financial_asset_uid_including_deleted(
                trade.financial_asset_uid, user_uid
            )
            if current is None:
                raise NotFoundError(_TRADE_NOT_FOUND)
            # 鎖的順序同買入：代號鎖 → 持股 → 帳戶。撤回全部賣出會恢復持股，要和同代號的新買入
            # 互斥，「是否已有同代號持股」的判斷才可靠（AD-023）
            await self.trade_repo.lock_symbol(user_uid, current.asset_type, current.name)
            # 先鎖持股再判斷「最近一筆」：同一持股的買賣／刪除都排在這把鎖後面
            asset = await self.asset_repo.find_by_financial_asset_uid_including_deleted(
                trade.financial_asset_uid, user_uid, for_update=True
            )
            if asset is None:
                raise NotFoundError(_TRADE_NOT_FOUND)
            latest = await self.trade_repo.find_latest_by_financial_asset_uid(
                trade.financial_asset_uid
            )
            if latest is None or latest.asset_trade_uid != trade.asset_trade_uid:
                raise ConflictError("只能刪除這檔持股最近一筆買賣，請先刪除後面的買賣")
            if await self.account_repo.find_by_account_uid(trade.account_uid, user_uid) is None:
                raise ConflictError("這筆買賣的帳戶已刪除，無法還原")

            await self._revert_position(asset, trade, user_uid)
            delta = trade.amount if trade.side is AssetTradeSide.BUY else -trade.amount
            await self.account_repo.adjust_balance(trade.account_uid, delta)
            await self.trade_repo.soft_delete(trade, user_uid)

    async def _revert_position(
        self, asset: FinancialAsset, trade: AssetTrade, user_uid: UUID
    ) -> None:
        asset_type = cast(AssetType, asset.asset_type)

        if trade.has_removed_holding:
            if not asset.is_deleted:
                raise ConflictError("持股狀態已變更，無法還原這筆賣出")
            # 賣光後又買了同代號會建立新持股；再恢復舊持股就有兩筆同名持股（AD-023）
            if await self.asset_repo.find_active_by_name(user_uid, asset.asset_type, asset.name):
                raise ConflictError("已有同代號的持股，請先刪除之後的買入再刪這筆賣出")
            restored_input, restored_unit = quantity_in_unit(
                asset_type, asset.input_unit, trade.base_quantity
            )
            await self.asset_repo.set_position(
                asset,
                input_quantity=restored_input,
                input_unit=restored_unit,
                base_quantity=trade.base_quantity,
                principal_amount=trade.cost,
                is_deleted=False,
                updated_by=user_uid,
            )
            return

        if asset.is_deleted:
            raise ConflictError("持股已刪除，無法還原這筆買賣")

        if trade.side is AssetTradeSide.SELL:
            new_base = asset.base_quantity + trade.base_quantity
            new_principal = merged_principal(asset.principal_amount, trade.cost)
        else:
            new_base = asset.base_quantity - trade.base_quantity
            new_principal = (
                asset.principal_amount - trade.amount
                if asset.principal_amount is not None
                else None
            )
            if new_base < 0 or (new_base > 0 and new_principal is not None and new_principal < 0):
                raise ConflictError("持股數量或本金已手動修改，無法還原這筆買入")
            if new_base == 0:
                await self.asset_repo.set_position(
                    asset,
                    input_quantity=asset.input_quantity,
                    input_unit=asset.input_unit,
                    base_quantity=asset.base_quantity,
                    principal_amount=asset.principal_amount,
                    is_deleted=True,
                    updated_by=user_uid,
                )
                return
            if new_principal == 0:
                # 買入前持股沒有本金（買入後本金只算這次實付），還原回空值
                new_principal = None

        new_input, new_unit = quantity_in_unit(asset_type, asset.input_unit, new_base)
        await self.asset_repo.set_position(
            asset,
            input_quantity=new_input,
            input_unit=new_unit,
            base_quantity=new_base,
            principal_amount=new_principal,
            is_deleted=False,
            updated_by=user_uid,
        )

    async def _record(
        self,
        *,
        user_uid: UUID,
        account_uid: UUID,
        asset: FinancialAsset,
        side: AssetTradeSide,
        trade_date: date,
        quantity: Decimal,
        unit: str,
        base_quantity: Decimal,
        amount: Decimal,
        cost: Decimal | None,
        has_removed_holding: bool,
        recurring_rule_uid: UUID | None = None,
        description_suffix: str = "",
    ) -> AssetTrade:
        verb = "買入" if side is AssetTradeSide.BUY else "賣出"
        transaction = await self.trade_repo.create_transaction(
            user_uid=user_uid,
            account_uid=account_uid,
            # 成交日期在 API_TZ 的當地午夜，轉存 UTC（同週期交易的到期日寫法，→ CORE-043/044）
            transaction_date=to_utc(datetime.combine(trade_date, time.min, tzinfo=API_TZ)),
            description=(
                f"{verb} {asset.name} {_format_quantity(quantity)}{unit}{description_suffix}"
            ),
            amount=amount,
            created_by=user_uid,
        )
        return await self.trade_repo.create(
            user_uid=user_uid,
            financial_asset_uid=asset.financial_asset_uid,
            account_uid=account_uid,
            transaction_uid=transaction.transaction_uid,
            side=side,
            trade_date=trade_date,
            input_quantity=quantity,
            input_unit=unit,
            base_quantity=base_quantity,
            amount=amount,
            cost=cost,
            realized_gain=amount - cost if cost is not None else None,
            has_removed_holding=has_removed_holding,
            created_by=user_uid,
            recurring_rule_uid=recurring_rule_uid,
        )

    def _atomic(self) -> AsyncSessionTransaction:
        return self.db.begin_nested() if self.db.in_transaction() else self.db.begin()

    def _validate_trade(self, quantity: Decimal, amount: Decimal, trade_date: date) -> None:
        if quantity <= 0:
            raise _unprocessable("數量必須大於 0")
        if amount <= 0:
            raise _unprocessable("金額必須大於 0")
        if trade_date > to_api_tz(self._now()).date():
            raise _unprocessable("成交日期不能晚於今天")

    async def _require_not_before_latest(self, asset: FinancialAsset, trade_date: date) -> None:
        """成交須照日期順序記（同日可）：「只能刪最近一筆」與平均成本都假設記錄順序 = 時間順序，
        補記較早的成交會讓兩筆都刪不掉、成本也會用到之後才買入的本金（fixed §5）。"""
        latest = await self.trade_repo.find_latest_by_financial_asset_uid(asset.financial_asset_uid)
        if latest is not None and trade_date < latest.trade_date:
            raise _unprocessable(
                f"這檔最近一筆成交是 {latest.trade_date.isoformat()}，請先刪除較新的成交再依序補記"
            )

    async def _require_twd_account(self, account_uid: UUID, user_uid: UUID) -> None:
        account = await self.account_repo.find_by_account_uid(account_uid, user_uid)
        if account is None:
            raise NotFoundError(_ACCOUNT_NOT_FOUND)
        if account.currency != SupportedCurrency.TWD:
            raise _unprocessable("買賣只能使用新台幣帳戶")


def _to_base_quantity(asset_type: AssetType, quantity: Decimal, unit: str) -> Decimal:
    try:
        validate_unit_for_asset_type(asset_type, unit)
        return to_base_quantity(asset_type, quantity, unit)
    except ValueError as e:
        raise _unprocessable(str(e)) from e
