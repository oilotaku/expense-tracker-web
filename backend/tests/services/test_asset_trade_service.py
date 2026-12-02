"""AssetTradeService：買入／賣出／刪除最近一筆成交（propose-v1.3.0 S130 情境）。

不打 HTTP，直接用 `db` fixture（真實 PostgreSQL，測試結束 rollback）與各 repository 建資料
（→ BE-080/081）。「今天」由注入的 `now` 固定為 2026-12-02（API_TZ），不依賴真實時間（→ BE-088）。

S130-20（併發）例外：兩條獨立連線要看得到同一筆持股，資料必須真的 commit，測試結束自行清除
（同 `tests/api/test_auth_pin.py::_cleanup_real_user` 的作法）。
"""

import asyncio
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import AsyncSessionLocal
from app.core.exceptions import AppError
from app.models.account import Account
from app.models.asset_trade import AssetTrade, AssetTradeSide
from app.models.category import Category
from app.models.financial_asset import FinancialAsset
from app.models.transaction import Transaction, TransactionType
from app.models.user import User, UserCredential
from app.repositories.account_repository import AccountRepository
from app.repositories.financial_asset_repository import FinancialAssetRepository
from app.repositories.user_repository import UserRepository
from app.services.asset_trade_service import AssetTradeService, TradeResult

# API_TZ（Asia/Taipei）2026-12-02 12:00
FIXED_NOW = datetime(2026, 12, 2, 4, 0, tzinfo=UTC)
TODAY = date(2026, 12, 2)


def _service(db: AsyncSession, now: datetime = FIXED_NOW) -> AssetTradeService:
    return AssetTradeService(db, now=lambda: now)


async def _make_user(db: AsyncSession) -> UUID:
    user = await UserRepository(db).create_user(
        f"trade-{uuid4().hex}@example.com", "dummy_hash", FIXED_NOW
    )
    return user.user_uid


async def _make_account(
    db: AsyncSession, user_uid: UUID, balance: str = "0", currency: str | None = None
) -> UUID:
    account = await AccountRepository(db).create(
        user_uid=user_uid,
        name="主帳戶",
        balance=Decimal(balance),
        created_by=user_uid,
        currency=currency,
    )
    return account.account_uid


async def _make_holding(
    db: AsyncSession,
    user_uid: UUID,
    name: str,
    quantity: str,
    unit: str,
    base: str,
    principal: str | None,
) -> UUID:
    asset = await FinancialAssetRepository(db).create(
        user_uid=user_uid,
        asset_type="stock",
        name=name,
        input_quantity=Decimal(quantity),
        input_unit=unit,
        base_quantity=Decimal(base),
        principal_amount=Decimal(principal) if principal is not None else None,
        created_by=user_uid,
    )
    return asset.financial_asset_uid


async def _balance(db: AsyncSession, account_uid: UUID) -> Decimal:
    stmt = select(Account.balance).where(Account.account_uid == account_uid)
    return (await db.execute(stmt)).scalar_one()


async def _holding(
    db: AsyncSession, asset_uid: UUID
) -> tuple[Decimal, Decimal, str, Decimal | None, bool]:
    """直接讀 DB 欄位：(base_quantity, input_quantity, input_unit, principal_amount, is_deleted)"""
    stmt = select(
        FinancialAsset.base_quantity,
        FinancialAsset.input_quantity,
        FinancialAsset.input_unit,
        FinancialAsset.principal_amount,
        FinancialAsset.is_deleted,
    ).where(FinancialAsset.financial_asset_uid == asset_uid)
    row = (await db.execute(stmt)).one()
    return row[0], row[1], row[2], row[3], row[4]


async def _active_holdings(db: AsyncSession, user_uid: UUID) -> list[FinancialAsset]:
    return list(await FinancialAssetRepository(db).list_by_user_uid(user_uid))


async def _trade_row(db: AsyncSession, trade_uid: UUID) -> tuple[bool, Decimal | None]:
    """(is_deleted, realized_gain)"""
    stmt = select(AssetTrade.is_deleted, AssetTrade.realized_gain).where(
        AssetTrade.asset_trade_uid == trade_uid
    )
    row = (await db.execute(stmt)).one()
    return row[0], row[1]


async def _transaction_deleted(db: AsyncSession, transaction_uid: UUID) -> bool:
    stmt = select(Transaction.is_deleted).where(Transaction.transaction_uid == transaction_uid)
    return (await db.execute(stmt)).scalar_one()


async def _sell(
    db: AsyncSession,
    user_uid: UUID,
    account_uid: UUID,
    asset_uid: UUID,
    quantity: str,
    unit: str,
    amount: str,
    *,
    now: datetime = FIXED_NOW,
    trade_date: date = TODAY,
) -> TradeResult:
    return await _service(db, now).sell(
        user_uid=user_uid,
        account_uid=account_uid,
        financial_asset_uid=asset_uid,
        quantity=Decimal(quantity),
        unit=unit,
        amount=Decimal(amount),
        trade_date=trade_date,
    )


async def _buy(
    db: AsyncSession,
    user_uid: UUID,
    account_uid: UUID,
    name: str,
    quantity: str,
    unit: str,
    amount: str,
    *,
    now: datetime = FIXED_NOW,
    trade_date: date = TODAY,
) -> TradeResult:
    return await _service(db, now).buy(
        user_uid=user_uid,
        account_uid=account_uid,
        asset_type="stock",
        name=name,
        quantity=Decimal(quantity),
        unit=unit,
        amount=Decimal(amount),
        trade_date=trade_date,
    )


# ---------------------------------------------------------------- 買入


async def test_s130_01_buy_new_holding_debits_account_and_creates_holding(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")

    result = await _buy(db, user_uid, account_uid, "2330", "100", "股", "102145")

    assert await _balance(db, account_uid) == Decimal("97855")
    holdings = [h for h in await _active_holdings(db, user_uid) if h.name == "2330"]
    assert len(holdings) == 1
    assert holdings[0].financial_asset_uid == result.asset.financial_asset_uid
    assert await _holding(db, result.asset.financial_asset_uid) == (
        Decimal("100"),
        Decimal("100"),
        "股",
        Decimal("102145"),
        False,
    )
    trade = result.trade
    assert trade.side is AssetTradeSide.BUY
    assert trade.amount == Decimal("102145")
    assert trade.base_quantity == Decimal("100")
    assert trade.cost is None
    assert trade.realized_gain is None
    assert trade.has_removed_holding is False
    assert trade.trade_date == TODAY

    tx = (
        await db.execute(
            select(Transaction).where(Transaction.transaction_uid == trade.transaction_uid)
        )
    ).scalar_one()
    assert tx.transaction_type is TransactionType.TRADE
    assert tx.amount == Decimal("102145")
    assert tx.category_uid is None
    assert tx.transfer_group_uid is None
    assert tx.transfer_direction is None
    assert tx.description == "買入 2330 100股"
    assert tx.payment_method == ""
    assert tx.account_uid == account_uid
    # 成交日期 00:00 API_TZ（+08:00）轉 UTC
    assert tx.transaction_date == datetime(2026, 12, 1, 16, 0, tzinfo=UTC)


async def test_s130_02_buy_existing_holding_merges_quantity_and_principal(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "10000")
    asset_uid = await _make_holding(db, user_uid, "0050", "495", "股", "495", "52381")

    result = await _buy(db, user_uid, account_uid, "0050", "5", "股", "1000")

    assert result.asset.financial_asset_uid == asset_uid
    assert len([h for h in await _active_holdings(db, user_uid) if h.name == "0050"]) == 1
    assert await _holding(db, asset_uid) == (
        Decimal("500"),
        Decimal("500"),
        "股",
        Decimal("53381"),
        False,
    )
    assert await _balance(db, account_uid) == Decimal("9000")


async def test_s130_03_buy_with_foreign_currency_account_is_rejected_without_changes(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "100000", currency="JPY")

    with pytest.raises(AppError) as exc:
        await _buy(db, user_uid, account_uid, "2330", "100", "股", "50000")

    assert exc.value.status_code == 422
    assert "新台幣" in exc.value.detail
    assert await _balance(db, account_uid) == Decimal("100000")
    assert [h for h in await _active_holdings(db, user_uid) if h.name == "2330"] == []


async def test_buy_trade_date_tomorrow_returns_422(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")

    with pytest.raises(AppError) as exc:
        await _buy(
            db, user_uid, account_uid, "2330", "1", "股", "1000", trade_date=date(2026, 12, 3)
        )

    assert exc.value.status_code == 422
    assert await _balance(db, account_uid) == Decimal("200000")


async def test_buy_trade_date_uses_api_tz_today_not_utc(db: AsyncSession) -> None:
    # UTC 2026-12-02 16:30 = API_TZ 2026-12-03 00:30：API_TZ 的今天已是 12-03
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")

    result = await _buy(
        db,
        user_uid,
        account_uid,
        "2330",
        "1",
        "股",
        "1000",
        now=datetime(2026, 12, 2, 16, 30, tzinfo=UTC),
        trade_date=date(2026, 12, 3),
    )

    assert result.trade.trade_date == date(2026, 12, 3)


@pytest.mark.parametrize(("quantity", "amount"), [("0", "1000"), ("1", "0"), ("-1", "1000")])
async def test_buy_non_positive_quantity_or_amount_returns_422(
    db: AsyncSession, quantity: str, amount: str
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")

    with pytest.raises(AppError) as exc:
        await _buy(db, user_uid, account_uid, "2330", quantity, "股", amount)

    assert exc.value.status_code == 422
    assert await _balance(db, account_uid) == Decimal("200000")


async def test_buy_with_other_users_account_returns_404(db: AsyncSession) -> None:
    owner_uid = await _make_user(db)
    other_uid = await _make_user(db)
    account_uid = await _make_account(db, owner_uid, "200000")

    with pytest.raises(AppError) as exc:
        await _buy(db, other_uid, account_uid, "2330", "1", "股", "1000")

    assert exc.value.status_code == 404
    assert await _balance(db, account_uid) == Decimal("200000")


# ---------------------------------------------------------------- 賣出


async def test_s130_04_partial_sell_uses_average_cost(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2317", "14", "股", "14", "36000")

    result = await _sell(db, user_uid, account_uid, asset_uid, "7", "股", "15000")

    assert result.trade.side is AssetTradeSide.SELL
    assert result.trade.cost == Decimal("18000")
    assert result.trade.realized_gain == Decimal("-3000")
    assert result.trade.has_removed_holding is False
    assert await _holding(db, asset_uid) == (
        Decimal("7"),
        Decimal("7"),
        "股",
        Decimal("18000"),
        False,
    )
    assert await _balance(db, account_uid) == Decimal("15000")
    tx = (
        await db.execute(
            select(Transaction).where(Transaction.transaction_uid == result.trade.transaction_uid)
        )
    ).scalar_one()
    assert tx.transaction_type is TransactionType.TRADE
    assert tx.amount == Decimal("15000")
    assert tx.description == "賣出 2317 7股"


async def test_s130_05_selling_everything_removes_holding(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2002", "100", "股", "100", "21000")

    result = await _sell(db, user_uid, account_uid, asset_uid, "100", "股", "17000")

    assert result.trade.cost == Decimal("21000")
    assert result.trade.realized_gain == Decimal("-4000")
    assert result.trade.has_removed_holding is True
    assert result.asset.is_deleted is True
    assert [h for h in await _active_holdings(db, user_uid) if h.name == "2002"] == []
    assert await _balance(db, account_uid) == Decimal("17000")


async def test_s130_06_three_partial_sells_costs_add_up_to_principal(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2330", "3", "股", "3", "1000")

    costs = []
    for _ in range(3):
        result = await _sell(db, user_uid, account_uid, asset_uid, "1", "股", "400")
        costs.append(result.trade.cost)

    assert costs == [Decimal("333.33"), Decimal("333.33"), Decimal("333.34")]
    assert sum(c for c in costs if c is not None) == Decimal("1000")
    assert (await _holding(db, asset_uid))[4] is True


async def test_s130_07_selling_more_than_held_is_rejected_without_changes(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "500")
    asset_uid = await _make_holding(db, user_uid, "2317", "7", "股", "7", "18000")

    with pytest.raises(AppError) as exc:
        await _sell(db, user_uid, account_uid, asset_uid, "8", "股", "20000")

    assert exc.value.status_code == 422
    assert await _holding(db, asset_uid) == (
        Decimal("7"),
        Decimal("7"),
        "股",
        Decimal("18000"),
        False,
    )
    assert await _balance(db, account_uid) == Decimal("500")


async def test_s130_08_sell_shares_from_lot_holding_converts_units(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2330", "2", "張", "2000", "200000")

    result = await _sell(db, user_uid, account_uid, asset_uid, "500", "股", "60000")

    assert result.trade.cost == Decimal("50000")
    assert result.trade.realized_gain == Decimal("10000")
    assert await _holding(db, asset_uid) == (
        Decimal("1500"),
        Decimal("1500"),
        "股",
        Decimal("150000"),
        False,
    )


async def test_sell_whole_lot_from_lot_holding_keeps_lot_unit(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2330", "2", "張", "2000", "200000")

    await _sell(db, user_uid, account_uid, asset_uid, "1", "張", "120000")

    assert await _holding(db, asset_uid) == (
        Decimal("1000"),
        Decimal("1"),
        "張",
        Decimal("100000"),
        False,
    )


async def test_sell_almost_everything_keeps_at_least_one_cent_of_principal(
    db: AsyncSession,
) -> None:
    # 剩餘本金 1.00 × 1 ÷ 1000 = 0.001 會四捨五入成 0，但持股本金必須 > 0
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2330", "1000", "股", "1000", "1.00")

    result = await _sell(db, user_uid, account_uid, asset_uid, "999", "股", "999")

    assert result.trade.cost == Decimal("0.99")
    assert await _holding(db, asset_uid) == (
        Decimal("1"),
        Decimal("1"),
        "股",
        Decimal("0.01"),
        False,
    )


async def test_sell_holding_without_principal_leaves_cost_and_gain_null(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2330", "10", "股", "10", None)

    result = await _sell(db, user_uid, account_uid, asset_uid, "4", "股", "4000")

    assert result.trade.cost is None
    assert result.trade.realized_gain is None
    assert await _holding(db, asset_uid) == (Decimal("6"), Decimal("6"), "股", None, False)
    assert await _balance(db, account_uid) == Decimal("4000")


async def test_sell_other_users_holding_returns_404(db: AsyncSession) -> None:
    owner_uid = await _make_user(db)
    other_uid = await _make_user(db)
    asset_uid = await _make_holding(db, owner_uid, "2330", "10", "股", "10", "10000")
    other_account_uid = await _make_account(db, other_uid)

    with pytest.raises(AppError) as exc:
        await _sell(db, other_uid, other_account_uid, asset_uid, "1", "股", "1000")

    assert exc.value.status_code == 404
    assert (await _holding(db, asset_uid))[0] == Decimal("10")


async def test_sell_removed_holding_returns_404(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2002", "100", "股", "100", "21000")
    await _sell(db, user_uid, account_uid, asset_uid, "100", "股", "17000")

    with pytest.raises(AppError) as exc:
        await _sell(db, user_uid, account_uid, asset_uid, "1", "股", "100")

    assert exc.value.status_code == 404


# ---------------------------------------------------------------- 刪除（更正）


async def test_s130_15_deleting_latest_sell_restores_everything(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2317", "14", "股", "14", "36000")
    sold = await _sell(db, user_uid, account_uid, asset_uid, "7", "股", "15000")

    await _service(db).delete(user_uid=user_uid, asset_trade_uid=sold.trade.asset_trade_uid)

    assert await _balance(db, account_uid) == Decimal("0")
    assert await _holding(db, asset_uid) == (
        Decimal("14"),
        Decimal("14"),
        "股",
        Decimal("36000"),
        False,
    )
    assert (await _trade_row(db, sold.trade.asset_trade_uid))[0] is True
    assert await _transaction_deleted(db, sold.trade.transaction_uid) is True


async def test_s130_16_deleting_buy_before_later_sell_returns_409(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")
    bought = await _buy(db, user_uid, account_uid, "2330", "100", "股", "102145")
    asset_uid = bought.asset.financial_asset_uid
    await _sell(db, user_uid, account_uid, asset_uid, "50", "股", "60000")

    with pytest.raises(AppError) as exc:
        await _service(db).delete(user_uid=user_uid, asset_trade_uid=bought.trade.asset_trade_uid)

    assert exc.value.status_code == 409
    assert "賣出" in exc.value.detail or "後面" in exc.value.detail
    assert (await _trade_row(db, bought.trade.asset_trade_uid))[0] is False
    assert await _balance(db, account_uid) == Decimal("157855")
    assert (await _holding(db, asset_uid))[0] == Decimal("50")


async def test_s130_17_deleting_full_sell_restores_removed_holding(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2002", "100", "股", "100", "21000")
    sold = await _sell(db, user_uid, account_uid, asset_uid, "100", "股", "17000")

    await _service(db).delete(user_uid=user_uid, asset_trade_uid=sold.trade.asset_trade_uid)

    assert await _holding(db, asset_uid) == (
        Decimal("100"),
        Decimal("100"),
        "股",
        Decimal("21000"),
        False,
    )
    assert [h.name for h in await _active_holdings(db, user_uid)].count("2002") == 1
    assert await _balance(db, account_uid) == Decimal("0")


async def test_deleting_buy_merged_into_existing_holding_restores_previous_amounts(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "10000")
    asset_uid = await _make_holding(db, user_uid, "0050", "495", "股", "495", "52381")
    bought = await _buy(db, user_uid, account_uid, "0050", "5", "股", "1000")

    await _service(db).delete(user_uid=user_uid, asset_trade_uid=bought.trade.asset_trade_uid)

    assert await _holding(db, asset_uid) == (
        Decimal("495"),
        Decimal("495"),
        "股",
        Decimal("52381"),
        False,
    )
    assert await _balance(db, account_uid) == Decimal("10000")


async def test_deleting_only_buy_of_new_holding_removes_holding(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")
    bought = await _buy(db, user_uid, account_uid, "2330", "100", "股", "102145")

    await _service(db).delete(user_uid=user_uid, asset_trade_uid=bought.trade.asset_trade_uid)

    assert (await _holding(db, bought.asset.financial_asset_uid))[4] is True
    assert await _balance(db, account_uid) == Decimal("200000")
    assert await _transaction_deleted(db, bought.trade.transaction_uid) is True


async def test_deleting_buy_after_holding_quantity_was_reduced_manually_returns_409(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")
    bought = await _buy(db, user_uid, account_uid, "2330", "100", "股", "102145")
    asset_uid = bought.asset.financial_asset_uid
    repo = FinancialAssetRepository(db)
    asset = await repo.find_by_financial_asset_uid(asset_uid, user_uid)
    assert asset is not None
    await repo.update_fields(
        asset,
        name=None,
        input_quantity=Decimal("50"),
        input_unit=None,
        base_quantity=Decimal("50"),
        principal_amount=None,
        updated_by=user_uid,
    )

    with pytest.raises(AppError) as exc:
        await _service(db).delete(user_uid=user_uid, asset_trade_uid=bought.trade.asset_trade_uid)

    assert exc.value.status_code == 409
    assert await _holding(db, asset_uid) == (
        Decimal("50"),
        Decimal("50"),
        "股",
        Decimal("102145"),
        False,
    )
    assert await _balance(db, account_uid) == Decimal("97855")
    assert (await _trade_row(db, bought.trade.asset_trade_uid))[0] is False
    assert await _transaction_deleted(db, bought.trade.transaction_uid) is False


async def test_deleting_trade_of_manually_deleted_holding_returns_409(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")
    bought = await _buy(db, user_uid, account_uid, "2330", "100", "股", "102145")
    await FinancialAssetRepository(db).soft_delete(bought.asset.financial_asset_uid, user_uid)

    with pytest.raises(AppError) as exc:
        await _service(db).delete(user_uid=user_uid, asset_trade_uid=bought.trade.asset_trade_uid)

    assert exc.value.status_code == 409
    assert await _balance(db, account_uid) == Decimal("97855")


async def test_deleting_trade_whose_account_was_deleted_returns_409(db: AsyncSession) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "200000")
    bought = await _buy(db, user_uid, account_uid, "2330", "100", "股", "102145")
    await AccountRepository(db).soft_delete(account_uid, user_uid)

    with pytest.raises(AppError) as exc:
        await _service(db).delete(user_uid=user_uid, asset_trade_uid=bought.trade.asset_trade_uid)

    assert exc.value.status_code == 409
    assert (await _holding(db, bought.asset.financial_asset_uid))[0] == Decimal("100")


async def test_deleting_other_users_trade_returns_404(db: AsyncSession) -> None:
    owner_uid = await _make_user(db)
    other_uid = await _make_user(db)
    account_uid = await _make_account(db, owner_uid, "200000")
    bought = await _buy(db, owner_uid, account_uid, "2330", "100", "股", "102145")

    with pytest.raises(AppError) as exc:
        await _service(db).delete(user_uid=other_uid, asset_trade_uid=bought.trade.asset_trade_uid)

    assert exc.value.status_code == 404
    assert (await _trade_row(db, bought.trade.asset_trade_uid))[0] is False


# ---------------------------------------------------------------- 成交日期順序（S130-26）


async def test_s130_26_trade_dated_before_latest_trade_is_rejected_same_day_allowed(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid)
    asset_uid = await _make_holding(db, user_uid, "2317", "14", "股", "14", "36000")
    await _sell(db, user_uid, account_uid, asset_uid, "7", "股", "15000", trade_date=TODAY)

    with pytest.raises(AppError) as exc:
        await _sell(
            db, user_uid, account_uid, asset_uid, "1", "股", "2000", trade_date=date(2026, 12, 1)
        )

    assert exc.value.status_code == 422
    assert "2026-12-02" in exc.value.detail
    assert await _balance(db, account_uid) == Decimal("15000")
    assert await _holding(db, asset_uid) == (
        Decimal("7"),
        Decimal("7"),
        "股",
        Decimal("18000"),
        False,
    )

    same_day = await _sell(
        db, user_uid, account_uid, asset_uid, "1", "股", "2000", trade_date=TODAY
    )

    assert same_day.trade.trade_date == TODAY
    assert (await _holding(db, asset_uid))[0] == Decimal("6")


async def test_buy_merging_into_holding_dated_before_latest_trade_returns_422(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "10000")
    bought = await _buy(db, user_uid, account_uid, "0050", "5", "股", "1000", trade_date=TODAY)

    with pytest.raises(AppError) as exc:
        await _buy(
            db, user_uid, account_uid, "0050", "5", "股", "1000", trade_date=date(2026, 12, 1)
        )

    assert exc.value.status_code == 422
    assert "2026-12-02" in exc.value.detail
    assert await _balance(db, account_uid) == Decimal("9000")
    assert (await _holding(db, bought.asset.financial_asset_uid))[0] == Decimal("5")


async def test_buy_new_holding_ignores_trades_of_previously_removed_holding(
    db: AsyncSession,
) -> None:
    # 舊持股 12/02 賣光移除；新買入建立新持股，不受舊持股的成交日期限制
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "50000")
    asset_uid = await _make_holding(db, user_uid, "2002", "100", "股", "100", "21000")
    await _sell(db, user_uid, account_uid, asset_uid, "100", "股", "17000", trade_date=TODAY)

    result = await _buy(
        db, user_uid, account_uid, "2002", "10", "股", "2000", trade_date=date(2026, 12, 1)
    )

    assert result.asset.financial_asset_uid != asset_uid
    assert result.trade.trade_date == date(2026, 12, 1)


async def test_delete_full_sell_rejected_when_same_symbol_bought_again(
    db: AsyncSession,
) -> None:
    # AD-023：賣光後又買了同代號（建立新持股），撤回那筆全部賣出若照常恢復舊持股，會出現兩筆同名持股
    user_uid = await _make_user(db)
    account_uid = await _make_account(db, user_uid, "50000")
    old_uid = await _make_holding(db, user_uid, "2330", "10", "股", "10", "10000")
    sold = await _sell(db, user_uid, account_uid, old_uid, "10", "股", "12000")
    rebought = await _buy(db, user_uid, account_uid, "2330", "3", "股", "3500")
    new_uid = rebought.asset.financial_asset_uid
    assert new_uid != old_uid

    with pytest.raises(AppError) as exc:
        await _service(db).delete(user_uid=user_uid, asset_trade_uid=sold.trade.asset_trade_uid)

    assert exc.value.status_code == 409
    assert "同代號" in exc.value.detail
    assert (await _holding(db, old_uid))[4] is True
    assert await _holding(db, new_uid) == (Decimal("3"), Decimal("3"), "股", Decimal("3500"), False)
    assert [h.name for h in await _active_holdings(db, user_uid)].count("2330") == 1
    assert await _balance(db, account_uid) == Decimal("58500")
    assert await _trade_row(db, sold.trade.asset_trade_uid) == (False, Decimal("2000"))


# ---------------------------------------------------------------- 併發（S130-20）


async def _cleanup_committed_user(user_uid: UUID) -> None:
    """S130-20 的資料真的 commit 了（不在 db fixture 的外層 transaction 內），測完要自己清除。
    建立使用者時 DB trigger 會種預設分類與帳戶，須先刪才能刪 users（FK）。"""
    async with AsyncSessionLocal() as session:
        await session.execute(delete(AssetTrade).where(AssetTrade.user_uid == user_uid))
        await session.execute(delete(Transaction).where(Transaction.user_uid == user_uid))
        await session.execute(delete(FinancialAsset).where(FinancialAsset.user_uid == user_uid))
        await session.execute(delete(Category).where(Category.user_uid == user_uid))
        await session.execute(delete(Account).where(Account.user_uid == user_uid))
        await session.execute(delete(UserCredential).where(UserCredential.user_uid == user_uid))
        await session.execute(delete(User).where(User.user_uid == user_uid))
        await session.commit()


async def test_s130_20_concurrent_sells_on_same_holding_are_serialized() -> None:
    async with AsyncSessionLocal() as setup:
        user_uid = await _make_user(setup)
        account_uid = await _make_account(setup, user_uid)
        asset_uid = await _make_holding(setup, user_uid, "2330", "10", "股", "10", "10000")
        await setup.commit()

    async def _sell_in_own_session() -> TradeResult | AppError:
        # 各自一條連線、一個 session，交易邊界比照 api/deps.py::get_db
        async with AsyncSessionLocal() as session:
            try:
                result = await _sell(session, user_uid, account_uid, asset_uid, "6", "股", "7000")
                await session.commit()
                return result
            except AppError as e:
                await session.rollback()
                return e

    try:
        results = await asyncio.gather(_sell_in_own_session(), _sell_in_own_session())

        errors = [r for r in results if isinstance(r, AppError)]
        assert len([r for r in results if isinstance(r, TradeResult)]) == 1
        assert len(errors) == 1
        assert errors[0].status_code == 422
        async with AsyncSessionLocal() as check:
            base, _, _, principal, is_deleted = await _holding(check, asset_uid)
            assert (base, principal, is_deleted) == (Decimal("4"), Decimal("4000"), False)
            assert await _balance(check, account_uid) == Decimal("7000")
            trade_count = (
                await check.execute(
                    select(func.count())
                    .select_from(AssetTrade)
                    .where(
                        AssetTrade.financial_asset_uid == asset_uid,
                        AssetTrade.is_deleted.is_(False),
                    )
                )
            ).scalar_one()
            assert trade_count == 1
    finally:
        await _cleanup_committed_user(user_uid)


async def test_concurrent_buys_of_new_symbol_create_single_holding() -> None:
    # 尚未持有的代號沒有持股列可鎖；兩筆同時買入仍只建一筆持股，第二筆合併進去（fixed §6）
    async with AsyncSessionLocal() as setup:
        user_uid = await _make_user(setup)
        account_uid = await _make_account(setup, user_uid, "100000")
        await setup.commit()

    async def _buy_in_own_session(quantity: str, amount: str) -> TradeResult:
        async with AsyncSessionLocal() as session:
            result = await _buy(session, user_uid, account_uid, "2330", quantity, "股", amount)
            await session.commit()
            return result

    try:
        await asyncio.gather(_buy_in_own_session("3", "3000"), _buy_in_own_session("4", "4100"))

        async with AsyncSessionLocal() as check:
            holdings = [h for h in await _active_holdings(check, user_uid) if h.name == "2330"]
            assert len(holdings) == 1
            assert await _holding(check, holdings[0].financial_asset_uid) == (
                Decimal("7"),
                Decimal("7"),
                "股",
                Decimal("7100"),
                False,
            )
            assert await _balance(check, account_uid) == Decimal("92900")
    finally:
        await _cleanup_committed_user(user_uid)


async def test_latest_trade_follows_apply_order_not_transaction_start_time() -> None:
    # AD-022：created_at 是 transaction 開始時間（now()），
    # 先開始、後 commit 的那筆 created_at 反而較早。同一持股的成交被持股鎖排成先後，
    # 「最近一筆」（唯一可刪的那筆）要依實際生效順序判斷。
    async with AsyncSessionLocal() as setup:
        user_uid = await _make_user(setup)
        account_uid = await _make_account(setup, user_uid)
        asset_uid = await _make_holding(setup, user_uid, "2330", "10", "股", "10", "10000")
        await setup.commit()

    try:
        async with AsyncSessionLocal() as early, AsyncSessionLocal() as late:
            # early 先開始 transaction，之後它寫入的 created_at 都是這個時間點
            await early.execute(select(func.now()))
            first = await _sell(late, user_uid, account_uid, asset_uid, "5", "股", "6000")
            await late.commit()
            second = await _sell(early, user_uid, account_uid, asset_uid, "5", "股", "4000")
            await early.commit()

        async with AsyncSessionLocal() as check:
            created = dict(
                (
                    await check.execute(
                        select(AssetTrade.asset_trade_uid, AssetTrade.created_at).where(
                            AssetTrade.financial_asset_uid == asset_uid
                        )
                    )
                ).all()
            )
            # 前提：後生效的那筆 created_at 比較早
            assert created[second.trade.asset_trade_uid] < created[first.trade.asset_trade_uid]

            service = _service(check)
            entries = await service.list_trades(user_uid=user_uid)
            assert [e.trade.asset_trade_uid for e in entries] == [
                second.trade.asset_trade_uid,
                first.trade.asset_trade_uid,
            ]
            assert [e.trade.asset_trade_uid for e in entries if e.deletable] == [
                second.trade.asset_trade_uid
            ]

            await service.delete(user_uid=user_uid, asset_trade_uid=second.trade.asset_trade_uid)
            await check.commit()
            # 撤回最後生效的全部賣出 → 回到第一筆賣出後：5 股、本金 5,000
            assert await _holding(check, asset_uid) == (
                Decimal("5"),
                Decimal("5"),
                "股",
                Decimal("5000"),
                False,
            )
            assert await _balance(check, account_uid) == Decimal("6000")
    finally:
        await _cleanup_committed_user(user_uid)
