"""定期定額估算買入（S150）。測試使用真實 PostgreSQL，收盤價直接寫入快照資料表。"""

import asyncio
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID, uuid4

from httpx import AsyncClient
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.db import AsyncSessionLocal
from app.models.account import Account
from app.models.asset_trade import AssetTrade
from app.models.budget import BudgetPeriodType
from app.models.category import Category
from app.models.financial_asset import FinancialAsset
from app.models.recurring_rule import RecurringIntervalUnit, RecurringRule
from app.models.stock_close_price import StockClosePrice
from app.models.transaction import Transaction, TransactionType
from app.models.user import User, UserCredential
from app.repositories.account_repository import AccountRepository
from app.repositories.budget_repository import BudgetRepository
from app.repositories.category_repository import CategoryRepository
from app.repositories.transaction_repository import TransactionRepository
from app.repositories.user_repository import UserRepository
from app.services.asset_trade_service import AssetTradeService
from app.services.dca_service import DcaService
from app.utils.datetime import API_TZ

AS_OF = date(2027, 1, 16)
NOW = datetime(2027, 1, 16, 4, 0, tzinfo=UTC)


_RULE_CREATED_AT = datetime(2026, 12, 20, 4, 0, tzinfo=UTC)


async def _user(db: AsyncSession) -> UUID:
    user = await UserRepository(db).create_user(f"dca-{uuid4().hex}@example.com", "dummy", NOW)
    return user.user_uid


async def _account(
    db: AsyncSession,
    user_uid: UUID,
    balance: str = "100000",
    name: str = "主帳戶",
) -> UUID:
    account = await AccountRepository(db).create(
        user_uid=user_uid,
        name=name,
        balance=Decimal(balance),
        created_by=user_uid,
    )
    return account.account_uid


async def _rule(
    db: AsyncSession,
    user_uid: UUID,
    account_uid: UUID,
    days: list[int],
    *,
    budget: str = "3000",
    anchor: date = date(2027, 1, 1),
    last: date | None = None,
    ticker: str = "0056",
) -> RecurringRule:
    rule = RecurringRule(
        user_uid=user_uid,
        account_uid=account_uid,
        category_uid=None,
        description=f"{ticker} 定期定額",
        amount=Decimal(budget),
        transaction_type=TransactionType.TRADE,
        payment_method="",
        interval_unit=RecurringIntervalUnit.MONTH,
        interval_count=1,
        anchor_date=anchor,
        asset_name=ticker,
        days_of_month=days,
        fee=Decimal("1"),
        last_generated_date=last,
        # 從未產生過的規則從「建立日隔天」起算；固定建立時間，測試才不會隨真實日期變動
        created_at=_RULE_CREATED_AT,
        created_by=user_uid,
        updated_by=user_uid,
    )
    db.add(rule)
    await db.flush()
    return rule


async def _close(db: AsyncSession, ticker: str, day: date, price: str) -> None:
    db.add(
        StockClosePrice(
            ticker=ticker,
            trade_date=day,
            close_price=Decimal(price),
            name=ticker,
            fetched_at=NOW,
        )
    )
    await db.flush()


def _service(db: AsyncSession) -> DcaService:
    return DcaService(db)


async def _active_trades(db: AsyncSession, user_uid: UUID) -> list[AssetTrade]:
    return list(
        (
            await db.scalars(
                select(AssetTrade).where(
                    AssetTrade.user_uid == user_uid, AssetTrade.is_deleted.is_(False)
                )
            )
        ).all()
    )


async def test_s150_05_due_on_trading_day_creates_estimated_buy(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    rule = await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 4), "36.00")
    await _close(db, "0056", date(2027, 1, 5), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 5))

    assert len(generated) == 1
    assert generated[0].trade_date == date(2027, 1, 5)
    assert generated[0].input_quantity == Decimal("79")
    assert generated[0].amount == Decimal("2876")
    assert generated[0].recurring_rule_uid == rule.recurring_rule_uid
    tx = await db.scalar(
        select(Transaction).where(Transaction.transaction_uid == generated[0].transaction_uid)
    )
    assert tx is not None and tx.description == "買入 0056 79股 定期定額（估算）"
    balance = await db.scalar(select(Account.balance).where(Account.account_uid == account_uid))
    assert balance == Decimal("97124.00")
    asset = await db.scalar(
        select(FinancialAsset).where(
            FinancialAsset.financial_asset_uid == generated[0].financial_asset_uid
        )
    )
    assert asset is not None
    assert asset.input_quantity == Decimal("79")
    assert asset.principal_amount == Decimal("2876")


async def test_s150_06_two_due_dates_rolling_to_same_close_create_two_buys(
    db: AsyncSession,
) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    # 1/9（六）、1/10（日）都順延到 1/11（一）：兩期各記一筆
    await _rule(db, user_uid, account_uid, [9, 10])
    await _close(db, "0056", date(2027, 1, 8), "36.00")
    await _close(db, "0056", date(2027, 1, 11), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 11))

    assert [trade.trade_date for trade in generated] == [date(2027, 1, 11), date(2027, 1, 11)]
    balance = await db.scalar(select(Account.balance).where(Account.account_uid == account_uid))
    assert balance == Decimal("100000") - 2 * Decimal("2876")


async def test_s150_06_weekend_due_date_rolls_to_next_close(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [9])
    await _close(db, "0056", date(2027, 1, 8), "36.00")
    await _close(db, "0056", date(2027, 1, 11), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 11))

    assert len(generated) == 1
    assert generated[0].trade_date == date(2027, 1, 11)
    assert generated[0].input_quantity == Decimal("79")


async def test_s150_07_waits_until_close_price_exists(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    rule = await _rule(db, user_uid, account_uid, [5])

    assert await _service(db).generate_due_buys(as_of=date(2027, 1, 5)) == []
    assert rule.last_generated_date is None
    await _close(db, "0056", date(2027, 1, 5), "36.40")
    assert len(await _service(db).generate_due_buys(as_of=date(2027, 1, 5))) == 1


async def test_s150_08_late_run_backfills_due_date_trade(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 5), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 6))

    assert [trade.trade_date for trade in generated] == [date(2027, 1, 5)]


async def test_s150_09_rerun_does_not_duplicate_buy(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 4), "36.00")
    await _close(db, "0056", date(2027, 1, 5), "36.40")
    service = _service(db)

    assert len(await service.generate_due_buys(as_of=date(2027, 1, 5))) == 1
    assert await service.generate_due_buys(as_of=date(2027, 1, 5)) == []
    assert len(await _active_trades(db, user_uid)) == 1


async def test_s150_10_concurrent_runs_create_one_buy() -> None:
    async with AsyncSessionLocal() as setup:
        user_uid = await _user(setup)
        account_uid = await _account(setup, user_uid)
        await _rule(setup, user_uid, account_uid, [5], ticker="9912")
        await _close(setup, "9912", date(2027, 1, 4), "36.00")
        await _close(setup, "9912", date(2027, 1, 5), "36.40")
        await setup.commit()

    async def _run() -> int:
        async with AsyncSessionLocal() as session:
            count = len(await _service(session).generate_due_buys(as_of=date(2027, 1, 5)))
            await session.commit()
            return count

    try:
        assert sorted(await asyncio.gather(_run(), _run())) == [0, 1]
        async with AsyncSessionLocal() as check:
            assert len(await _active_trades(check, user_uid)) == 1
    finally:
        async with AsyncSessionLocal() as cleanup:
            await cleanup.execute(delete(AssetTrade).where(AssetTrade.user_uid == user_uid))
            await cleanup.execute(delete(Transaction).where(Transaction.user_uid == user_uid))
            await cleanup.execute(delete(FinancialAsset).where(FinancialAsset.user_uid == user_uid))
            await cleanup.execute(delete(RecurringRule).where(RecurringRule.user_uid == user_uid))
            await cleanup.execute(delete(Category).where(Category.user_uid == user_uid))
            await cleanup.execute(delete(Account).where(Account.user_uid == user_uid))
            await cleanup.execute(delete(UserCredential).where(UserCredential.user_uid == user_uid))
            await cleanup.execute(delete(User).where(User.user_uid == user_uid))
            await cleanup.execute(
                delete(StockClosePrice).where(
                    StockClosePrice.ticker == "9912",
                    StockClosePrice.trade_date.in_([date(2027, 1, 4), date(2027, 1, 5)]),
                )
            )
            await cleanup.commit()


async def test_s150_11_backfills_multiple_due_dates_in_order(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5, 15])
    for day in (5, 15):
        await _close(db, "0056", date(2027, 1, day), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 16))

    assert [trade.trade_date for trade in generated] == [date(2027, 1, 5), date(2027, 1, 15)]


async def test_s150_12_new_ticker_uses_trade_date_close_as_reference(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 5), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 5))

    assert generated[0].input_quantity == Decimal("78")
    assert generated[0].amount == Decimal("2840")


async def test_s150_13_manual_buy_skips_due_date_and_advances(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    rule = await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 5), "36.40")
    await AssetTradeService(db, now=lambda: NOW).buy(
        user_uid=user_uid,
        account_uid=account_uid,
        asset_type="stock",
        name="0056",
        quantity=Decimal(1),
        unit="股",
        amount=Decimal(36),
        trade_date=date(2027, 1, 5),
    )

    assert await _service(db).generate_due_buys(as_of=date(2027, 1, 5)) == []
    assert rule.last_generated_date == date(2027, 1, 5)
    assert await _service(db).generate_due_buys(as_of=date(2027, 1, 6)) == []


async def test_s150_14_zero_share_budget_is_marked_handled(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    rule = await _rule(db, user_uid, account_uid, [5], budget="30")
    await _close(db, "0056", date(2027, 1, 4), "36.00")
    await _close(db, "0056", date(2027, 1, 5), "36.40")

    assert await _service(db).generate_due_buys(as_of=date(2027, 1, 5)) == []
    assert rule.last_generated_date == date(2027, 1, 5)
    assert await _service(db).generate_due_buys(as_of=date(2027, 1, 6)) == []


async def test_s150_15_later_holding_trade_skips_old_date_then_processes_next(
    db: AsyncSession,
) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5, 15])
    for day in (5, 7, 15):
        await _close(db, "0056", date(2027, 1, day), "36.40")
    await AssetTradeService(db, now=lambda: NOW).buy(
        user_uid=user_uid,
        account_uid=account_uid,
        asset_type="stock",
        name="0056",
        quantity=Decimal(1),
        unit="股",
        amount=Decimal(36),
        trade_date=date(2027, 1, 7),
    )

    generated = await _service(db).generate_due_buys(as_of=AS_OF)

    assert [trade.trade_date for trade in generated] == [date(2027, 1, 15)]


async def test_s150_16_deleted_account_rule_does_not_block_other_rules(db: AsyncSession) -> None:
    user_uid = await _user(db)
    removed_account_uid = await _account(db, user_uid)
    active_account_uid = await _account(db, user_uid, name="其他帳戶")
    await _rule(db, user_uid, removed_account_uid, [5])
    await _rule(db, user_uid, active_account_uid, [5], ticker="0050")
    removed = await db.scalar(select(Account).where(Account.account_uid == removed_account_uid))
    assert removed is not None
    removed.is_deleted = True
    await _close(db, "0050", date(2027, 1, 5), "100")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 5))

    assert len(generated) == 1
    assert generated[0].recurring_rule_uid is not None


async def test_s150_17_backfill_window_advances_old_due_dates(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    rule = await _rule(
        db,
        user_uid,
        account_uid,
        [5],
        anchor=date(2026, 11, 5),
        last=date(2026, 11, 4),
    )
    await _close(db, "0056", date(2027, 1, 5), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 15))

    assert [trade.trade_date for trade in generated] == [date(2027, 1, 5)]
    assert rule.last_generated_date == date(2027, 1, 5)


async def test_s150_18_insufficient_balance_still_records_buy(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid, "1000")
    await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 4), "36.00")
    await _close(db, "0056", date(2027, 1, 5), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 5))

    account = await db.scalar(select(Account).where(Account.account_uid == account_uid))
    assert len(generated) == 1
    assert account is not None and account.balance == Decimal("-1876.00")


async def test_s150_22_deleted_generated_buy_is_not_recreated(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 4), "36.00")
    await _close(db, "0056", date(2027, 1, 5), "36.40")
    service = _service(db)
    generated = await service.generate_due_buys(as_of=date(2027, 1, 5))
    await AssetTradeService(db, now=lambda: NOW).delete(
        user_uid=user_uid, asset_trade_uid=generated[0].asset_trade_uid
    )

    assert await service.generate_due_buys(as_of=date(2027, 1, 6)) == []
    assert await _active_trades(db, user_uid) == []


async def test_s150_23_trade_does_not_change_dashboard_income_or_expense(
    db: AsyncSession, client: AsyncClient
) -> None:
    email = f"dca-dashboard-{uuid4().hex}@example.com"
    password = "correct horse battery"
    register = await client.post(
        "/api/v1/auth/register", json={"email": email, "password": password}
    )
    assert register.status_code == 201
    login = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200
    user = await db.scalar(select(User).where(User.email == email))
    assert user is not None
    user_uid = user.user_uid
    account_uid = await _account(db, user_uid)
    category = await CategoryRepository(db).create(user_uid=user_uid, name="DCA 測試支出")
    await BudgetRepository(db).create(
        user_uid,
        category.category_uid,
        BudgetPeriodType.MONTHLY,
        Decimal("5000"),
    )
    await TransactionRepository(db).create(
        user_uid=user_uid,
        account_uid=account_uid,
        category_uid=category.category_uid,
        transaction_date=datetime(2027, 1, 2, 12, tzinfo=API_TZ),
        description="生活支出",
        amount=Decimal("3000"),
        transaction_type=TransactionType.EXPENSE,
        payment_method="現金",
        tag_names=[],
        created_by=user_uid,
    )
    await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 5), "36.40")
    params = {
        "period": "month",
        "date_from": "2027-01-01T00:00:00+08:00",
        "date_to": "2027-01-31T23:59:59+08:00",
    }
    before = await client.get("/api/v1/dashboard/summary", params=params)
    assert before.status_code == 200

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 5))

    assert len(generated) == 1
    assert generated[0].transaction_uid is not None
    after = await client.get("/api/v1/dashboard/summary", params=params)
    assert after.status_code == 200
    for field in ("income", "expense", "balance", "budget_remaining"):
        assert after.json()["data"][field] == before.json()["data"][field]


async def test_s150_25_sold_out_holding_can_be_recreated_by_dca_buy(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5])
    db.add(
        FinancialAsset(
            user_uid=user_uid,
            asset_type="stock",
            name="0056",
            input_quantity=Decimal(1),
            input_unit="股",
            base_quantity=Decimal(1),
            principal_amount=Decimal(1),
            is_deleted=True,
            created_by=user_uid,
            updated_by=user_uid,
        )
    )
    await db.flush()
    await _close(db, "0056", date(2027, 1, 5), "36.40")

    generated = await _service(db).generate_due_buys(as_of=date(2027, 1, 5))

    assert len(generated) == 1
    assert generated[0].input_quantity == Decimal("78")


class _FakeAverageSource:
    def __init__(self, averages: dict[date, Decimal]) -> None:
        self.averages = averages

    async def get_average(self, ticker: str, trade_date: date) -> Decimal | None:
        return self.averages.get(trade_date)


async def test_amount_uses_daily_average_price_when_available(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 4), "36.00")
    await _close(db, "0056", date(2027, 1, 5), "36.40")
    source = _FakeAverageSource({date(2027, 1, 5): Decimal("36.25")})

    generated = await DcaService(db, source).generate_due_buys(
        as_of=date(2027, 1, 5), wait_for_average=True
    )

    assert [(t.input_quantity, t.amount) for t in generated] == [(Decimal("79"), Decimal("2864"))]


async def test_waits_for_average_then_falls_back_to_close(db: AsyncSession) -> None:
    user_uid = await _user(db)
    account_uid = await _account(db, user_uid)
    rule = await _rule(db, user_uid, account_uid, [5])
    await _close(db, "0056", date(2027, 1, 4), "36.00")
    await _close(db, "0056", date(2027, 1, 5), "36.40")
    service = DcaService(db, _FakeAverageSource({}))

    # 收盤後觸發：均價還沒公布，這期留到凌晨，進度不動
    assert await service.generate_due_buys(as_of=date(2027, 1, 5), wait_for_average=True) == []
    assert rule.last_generated_date is None

    # 凌晨觸發：仍沒有均價就用收盤價，成交日仍是前一天
    generated = await service.generate_due_buys(as_of=date(2027, 1, 6))

    assert [(t.trade_date, t.amount) for t in generated] == [(date(2027, 1, 5), Decimal("2876"))]
    assert rule.last_generated_date == date(2027, 1, 5)
