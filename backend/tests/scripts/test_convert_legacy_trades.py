"""convert_legacy_trades：舊股票收支轉成買賣（propose-v1.3.0 S130-24、S130-25）。

不打 HTTP，直接用 `db` fixture（真實 PostgreSQL，測試結束 rollback）建資料並呼叫核心函式
`convert_legacy_trades`；CLI 只另測結束碼（`run` 以測試 session 取代正式連線）。
"""

import json
import subprocess
import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.account import Account
from app.models.asset_trade import AssetTrade, AssetTradeSide
from app.models.financial_asset import FinancialAsset
from app.models.transaction import Transaction, TransactionType
from app.repositories.account_repository import AccountRepository
from app.repositories.category_repository import CategoryRepository
from app.repositories.financial_asset_repository import FinancialAssetRepository
from app.repositories.transaction_repository import TransactionRepository
from app.repositories.user_repository import UserRepository
from app.scripts.convert_legacy_trades import (
    ConversionError,
    TradeMapping,
    convert_legacy_trades,
    parse_mappings,
    run,
)

NOW = datetime(2026, 12, 2, 4, 0, tzinfo=UTC)


async def _user(db: AsyncSession) -> UUID:
    user = await UserRepository(db).create_user(f"legacy-{uuid4().hex}@example.com", "h", NOW)
    return user.user_uid


async def _account(
    db: AsyncSession, user_uid: UUID, balance: str = "100000", currency: str | None = None
) -> UUID:
    account = await AccountRepository(db).create(
        user_uid=user_uid,
        name="主帳戶",
        balance=Decimal(balance),
        created_by=user_uid,
        currency=currency,
    )
    return account.account_uid


async def _holding(
    db: AsyncSession,
    user_uid: UUID,
    name: str,
    qty: str,
    unit: str,
    base: str,
    principal: str,
    *,
    deleted: bool = True,
) -> UUID:
    repo = FinancialAssetRepository(db)
    asset = await repo.create(
        user_uid=user_uid,
        asset_type="stock",
        name=name,
        input_quantity=Decimal(qty),
        input_unit=unit,
        base_quantity=Decimal(base),
        principal_amount=Decimal(principal),
        created_by=user_uid,
    )
    if deleted:
        await repo.set_position(
            asset,
            input_quantity=Decimal(qty),
            input_unit=unit,
            base_quantity=Decimal(base),
            principal_amount=Decimal(principal),
            is_deleted=True,
            updated_by=user_uid,
        )
    return asset.financial_asset_uid


async def _legacy_tx(
    db: AsyncSession,
    user_uid: UUID,
    account_uid: UUID,
    kind: TransactionType,
    amount: str,
    when: datetime,
) -> UUID:
    category = await CategoryRepository(db).create(user_uid, f"投資-{uuid4().hex[:6]}")
    tx, _ = await TransactionRepository(db).create(
        user_uid=user_uid,
        account_uid=account_uid,
        category_uid=category.category_uid,
        transaction_date=when,
        description="股票",
        amount=Decimal(amount),
        transaction_type=kind,
        payment_method="",
        tag_names=[],
        created_by=user_uid,
    )
    return tx.transaction_uid


async def _balance(db: AsyncSession, account_uid: UUID) -> Decimal:
    stmt = select(Account.balance).where(Account.account_uid == account_uid)
    return (await db.execute(stmt)).scalar_one()


async def _income_total(db: AsyncSession, user_uid: UUID) -> Decimal:
    stmt = select(func.coalesce(func.sum(Transaction.amount), 0)).where(
        Transaction.user_uid == user_uid,
        Transaction.transaction_type == TransactionType.INCOME,
        Transaction.transaction_date >= datetime(2026, 11, 30, 16, 0, tzinfo=UTC),
    )
    return (await db.execute(stmt)).scalar_one()


async def _trade_count(db: AsyncSession, user_uid: UUID) -> int:
    stmt = select(func.count()).select_from(AssetTrade).where(AssetTrade.user_uid == user_uid)
    return (await db.execute(stmt)).scalar_one()


async def _tx(db: AsyncSession, tx_uid: UUID) -> Transaction:
    stmt = select(Transaction).where(Transaction.transaction_uid == tx_uid)
    return (await db.execute(stmt)).scalar_one()


async def _trade_of(db: AsyncSession, tx_uid: UUID) -> AssetTrade:
    stmt = select(AssetTrade).where(AssetTrade.transaction_uid == tx_uid)
    return (await db.execute(stmt)).scalar_one()


class _Scenario:
    def __init__(
        self,
        user: UUID,
        account: UUID,
        buy_tx: UUID,
        sell_a: UUID,
        sell_b: UUID,
        mappings: list[TradeMapping],
    ) -> None:
        self.user, self.account = user, account
        self.buy_tx, self.sell_a, self.sell_b = buy_tx, sell_a, sell_b
        self.mappings = mappings


async def _s130_24_data(db: AsyncSession) -> _Scenario:
    """9/9 中鋼支出 21,000；12/02 鴻海收入 30,000（本金 36,000）、中鋼收入 17,000；持股皆已軟刪。"""
    user = await _user(db)
    account = await _account(db, user)
    steel = await _holding(db, user, "2002", "2", "張", "2000", "21000")
    hon = await _holding(db, user, "2317", "1", "張", "1000", "36000")
    buy_tx = await _legacy_tx(
        db, user, account, TransactionType.EXPENSE, "21000", datetime(2026, 9, 9, 3, 0, tzinfo=UTC)
    )
    sell_a = await _legacy_tx(
        db, user, account, TransactionType.INCOME, "30000", datetime(2026, 12, 2, 3, 0, tzinfo=UTC)
    )
    sell_b = await _legacy_tx(
        db, user, account, TransactionType.INCOME, "17000", datetime(2026, 12, 2, 3, 5, tzinfo=UTC)
    )
    mappings = [
        TradeMapping(buy_tx, steel, AssetTradeSide.BUY, Decimal("2"), "張"),
        TradeMapping(sell_a, hon, AssetTradeSide.SELL, Decimal("1"), "張"),
        TradeMapping(sell_b, steel, AssetTradeSide.SELL, Decimal("2"), "張"),
    ]
    return _Scenario(user, account, buy_tx, sell_a, sell_b, mappings)


async def test_s130_24_apply_converts_three_transactions_without_touching_balance(
    db: AsyncSession,
) -> None:
    s = await _s130_24_data(db)
    balance_before = await _balance(db, s.account)
    income_before = await _income_total(db, s.user)
    assert income_before == Decimal("47000")

    summary = await convert_legacy_trades(db, s.mappings, apply=True)

    assert summary.applied is True
    assert [i.status for i in summary.items] == ["converted"] * 3
    assert [i.realized_gain for i in summary.items] == [None, Decimal("-6000"), Decimal("-4000")]
    assert await _balance(db, s.account) == balance_before
    assert [(b.before, b.after) for b in summary.balances] == [(balance_before, balance_before)]
    assert await _income_total(db, s.user) == Decimal("0")

    for tx_uid in (s.buy_tx, s.sell_a, s.sell_b):
        tx = await _tx(db, tx_uid)
        assert tx.transaction_type is TransactionType.TRADE
        assert tx.category_uid is None
    assert (await _tx(db, s.buy_tx)).description == "買入 2002 2張"
    assert (await _tx(db, s.sell_a)).description == "賣出 2317 1張"

    buy = await _trade_of(db, s.buy_tx)
    assert (buy.side, buy.amount, buy.base_quantity, buy.trade_date) == (
        AssetTradeSide.BUY,
        Decimal("21000"),
        Decimal("2000"),
        date(2026, 9, 9),
    )
    assert (buy.input_quantity, buy.input_unit) == (Decimal("2"), "張")
    assert (buy.cost, buy.realized_gain, buy.has_removed_holding) == (None, None, False)
    sell_a = await _trade_of(db, s.sell_a)
    assert (sell_a.cost, sell_a.realized_gain, sell_a.trade_date) == (
        Decimal("36000"),
        Decimal("-6000"),
        date(2026, 12, 2),
    )
    assert sell_a.has_removed_holding is True
    sell_b = await _trade_of(db, s.sell_b)
    assert (sell_b.cost, sell_b.realized_gain) == (Decimal("21000"), Decimal("-4000"))

    # 持股不動（仍是軟刪、本金與數量不變）
    holdings = (
        await db.execute(select(FinancialAsset).where(FinancialAsset.user_uid == s.user))
    ).scalars()
    for asset in holdings:
        assert asset.is_deleted is True
        assert asset.principal_amount in (Decimal("21000"), Decimal("36000"))


async def test_s130_25_rerun_marks_everything_already_converted(db: AsyncSession) -> None:
    s = await _s130_24_data(db)
    await convert_legacy_trades(db, s.mappings, apply=True)
    balance = await _balance(db, s.account)
    income = await _income_total(db, s.user)

    summary = await convert_legacy_trades(db, s.mappings, apply=True)

    assert [i.status for i in summary.items] == ["already_converted"] * 3
    assert await _trade_count(db, s.user) == 3
    assert await _balance(db, s.account) == balance
    assert await _income_total(db, s.user) == income


async def test_s130_25_transaction_with_existing_trade_record_is_skipped(
    db: AsyncSession,
) -> None:
    s = await _s130_24_data(db)
    await convert_legacy_trades(db, s.mappings[:1], apply=True)

    summary = await convert_legacy_trades(db, s.mappings, apply=True)

    assert [i.status for i in summary.items] == ["already_converted", "converted", "converted"]
    assert await _trade_count(db, s.user) == 3


async def test_dry_run_writes_nothing_but_reports_planned_results(db: AsyncSession) -> None:
    s = await _s130_24_data(db)

    summary = await convert_legacy_trades(db, s.mappings, apply=False)

    assert summary.applied is False
    assert [i.realized_gain for i in summary.items] == [None, Decimal("-6000"), Decimal("-4000")]
    assert await _trade_count(db, s.user) == 0
    assert (await _tx(db, s.buy_tx)).transaction_type is TransactionType.EXPENSE
    assert (await _tx(db, s.sell_a)).transaction_type is TransactionType.INCOME
    assert (await _tx(db, s.sell_a)).category_uid is not None
    assert await _income_total(db, s.user) == Decimal("47000")


async def test_type_mismatch_rejects_whole_batch_without_writing(db: AsyncSession) -> None:
    s = await _s130_24_data(db)
    # 賣出對應到支出（應為收入）
    bad = TradeMapping(
        s.buy_tx, s.mappings[1].financial_asset_uid, AssetTradeSide.SELL, Decimal("1"), "張"
    )
    mappings = [s.mappings[1], bad]

    with pytest.raises(ConversionError) as exc:
        await convert_legacy_trades(db, mappings, apply=True)

    assert any(str(s.buy_tx) in e for e in exc.value.errors)
    assert await _trade_count(db, s.user) == 0
    assert (await _tx(db, s.sell_a)).transaction_type is TransactionType.INCOME


async def test_cross_user_holding_and_foreign_currency_account_are_rejected(
    db: AsyncSession,
) -> None:
    s = await _s130_24_data(db)
    other = await _user(db)
    foreign_holding = await _holding(db, other, "2330", "1", "張", "1000", "1000")
    jpy_account = await _account(db, s.user, currency="JPY")
    jpy_tx = await _legacy_tx(
        db,
        s.user,
        jpy_account,
        TransactionType.INCOME,
        "100",
        datetime(2026, 12, 2, 3, 0, tzinfo=UTC),
    )
    own_holding = s.mappings[0].financial_asset_uid

    with pytest.raises(ConversionError) as exc:
        await convert_legacy_trades(
            db,
            [
                TradeMapping(s.sell_a, foreign_holding, AssetTradeSide.SELL, Decimal("1"), "張"),
                TradeMapping(jpy_tx, own_holding, AssetTradeSide.SELL, Decimal("1"), "張"),
            ],
            apply=True,
        )

    assert len(exc.value.errors) == 2
    assert await _trade_count(db, s.user) == 0


async def test_partial_sell_cost_uses_shared_sell_cost_rule(db: AsyncSession) -> None:
    user = await _user(db)
    account = await _account(db, user)
    asset = await _holding(db, user, "0050", "3", "股", "3", "1000", deleted=False)
    tx = await _legacy_tx(
        db, user, account, TransactionType.INCOME, "400", datetime(2026, 12, 2, 3, 0, tzinfo=UTC)
    )

    summary = await convert_legacy_trades(
        db, [TradeMapping(tx, asset, AssetTradeSide.SELL, Decimal("1"), "股")], apply=True
    )

    trade = await _trade_of(db, tx)
    assert (trade.cost, trade.realized_gain, trade.has_removed_holding) == (
        Decimal("333.33"),
        Decimal("66.67"),
        False,
    )
    assert summary.items[0].realized_gain == Decimal("66.67")


def test_parse_mappings_reads_json_and_rejects_bad_input() -> None:
    tx, asset = uuid4(), uuid4()
    raw = json.dumps(
        [
            {
                "transaction_uid": str(tx),
                "financial_asset_uid": str(asset),
                "side": "buy",
                "quantity": "100",
                "unit": "股",
            }
        ]
    )
    assert parse_mappings(raw) == [
        TradeMapping(tx, asset, AssetTradeSide.BUY, Decimal("100"), "股")
    ]
    for bad in ("not json", "{}", "[{}]", raw.replace("buy", "hold"), raw.replace('"100"', '"-1"')):
        with pytest.raises(ValueError):
            parse_mappings(bad)


def _factory(db: AsyncSession):  # type: ignore[no-untyped-def]
    @asynccontextmanager
    async def _session() -> AsyncIterator[AsyncSession]:
        yield db

    return _session


async def test_cli_exit_codes(db: AsyncSession, tmp_path: Path) -> None:
    s = await _s130_24_data(db)

    def write(name: str, mappings: list[TradeMapping]) -> str:
        path = tmp_path / name
        path.write_text(
            json.dumps(
                [
                    {
                        "transaction_uid": str(m.transaction_uid),
                        "financial_asset_uid": str(m.financial_asset_uid),
                        "side": m.side.value,
                        "quantity": str(m.quantity),
                        "unit": m.unit,
                    }
                    for m in mappings
                ]
            )
        )
        return str(path)

    good = write("good.json", s.mappings)
    bad = write(
        "bad.json",
        [
            TradeMapping(
                s.buy_tx, s.mappings[1].financial_asset_uid, AssetTradeSide.SELL, Decimal("1"), "張"
            )
        ],
    )

    assert await run([bad, "--apply"], session_factory=_factory(db)) == 1
    assert await run([str(tmp_path / "missing.json")], session_factory=_factory(db)) == 2
    assert await run([good], session_factory=_factory(db)) == 0
    assert await _trade_count(db, s.user) == 0
    assert await run([good, "--apply"], session_factory=_factory(db)) == 0
    assert await _trade_count(db, s.user) == 3


def test_cli_standalone_loads_every_table_referenced_by_foreign_keys() -> None:
    # `python -m app.scripts.convert_legacy_trades` 在全新直譯器執行，不會經過 app.main；
    # 外鍵指到的表（例如 users）沒載入時，寫入會丟 NoReferencedTableError
    # （fixed §14，正式庫副本演練時發現）
    code = (
        "import app.scripts.convert_legacy_trades\n"
        "from app.core.db import Base\n"
        "[fk.column for table in Base.metadata.tables.values() for fk in table.foreign_keys]\n"
        "Base.metadata.sorted_tables\n"
    )
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=Path(__file__).resolve().parents[2],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr[-1500:]
