"""定期定額規則管理 API 與估算買入設定（S150）。"""

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.dca_rules import get_today
from app.main import app
from app.models.account import Account
from app.models.asset_trade import AssetTrade
from app.models.financial_asset import FinancialAsset
from app.models.recurring_rule import RecurringRule
from app.models.stock_close_price import StockClosePrice
from app.services.dca_service import DcaService

_PASSWORD = "correct horse battery"
_FIXED_NOW = datetime(2027, 1, 16, 4, 0, tzinfo=UTC)
_NO_SUCH_UID = "00000000-0000-4000-8000-000000000000"
_TODAY = date(2026, 12, 20)
_RULE_CREATED_AT = datetime(2026, 12, 20, 4, 0, tzinfo=UTC)


def _set_today(day: date) -> None:
    app.dependency_overrides[get_today] = lambda: day


@pytest.fixture(autouse=True)
def _fixed_today(client: AsyncClient) -> None:
    """API 的「今天」固定在 2026-12-20，測試不隨真實日期變動。

    override 由 client fixture 結束時清掉。
    """
    _set_today(_TODAY)


async def _backdate_rules(db: AsyncSession) -> None:
    """建立時間由資料庫填「現在」；從未產生過的規則從建立日隔天起算，所以固定成 2026-12-20。"""
    await db.execute(update(RecurringRule).values(created_at=_RULE_CREATED_AT))
    await db.flush()


async def _rule_row(db: AsyncSession, rule_uid: str) -> RecurringRule:
    rule = (
        await db.execute(
            select(RecurringRule)
            .where(RecurringRule.recurring_rule_uid == UUID(rule_uid))
            .execution_options(populate_existing=True)
        )
    ).scalar_one()
    return rule


async def _register_and_login(client: AsyncClient, email: str) -> None:
    payload = {"email": email, "password": _PASSWORD}
    await client.post("/api/v1/auth/register", json=payload)
    response = await client.post("/api/v1/auth/login", json=payload)
    assert response.status_code == 200


async def _account(client: AsyncClient, *, currency: str = "TWD") -> str:
    response = await client.post(
        "/api/v1/accounts",
        json={
            "name": "主帳戶",
            "balance": "100000.00",
            "currency": currency,
            "color": "#8B6ED6",
            "icon": "wallet",
        },
    )
    assert response.status_code == 201
    return str(response.json()["data"]["account_uid"])


def _rule_body(account_uid: str, **overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "account_uid": account_uid,
        "asset_name": "0056",
        "amount": "3000.00",
        "days_of_month": [25, 5, 15],
        "fee": "1.00",
        "anchor_date": "2027-01-01",
    }
    body.update(overrides)
    return body


async def _add_close(db: AsyncSession, ticker: str, day: int, price: str) -> None:
    db.add(
        StockClosePrice(
            ticker=ticker,
            trade_date=date(2027, 1, day),
            close_price=Decimal(price),
            name=ticker,
            fetched_at=_FIXED_NOW,
        )
    )
    await db.flush()


async def _created_rule_uid(client: AsyncClient, account_uid: str) -> str:
    response = await client.post("/api/v1/dca-rules", json=_rule_body(account_uid))
    assert response.status_code == 201
    return str(response.json()["data"]["recurring_rule_uid"])


async def test_s150_01_create_lists_sorted_days_and_next_due_date(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "dca-s150-01@example.com")
    account_uid = await _account(client)

    created = await client.post("/api/v1/dca-rules", json=_rule_body(account_uid))
    listed = await client.get("/api/v1/dca-rules")

    assert created.status_code == 201
    assert listed.status_code == 200
    rule = listed.json()["data"]["items"][0]
    assert rule["asset_name"] == "0056"
    assert rule["amount"] == "3000.00"
    assert rule["fee"] == "1.00"
    assert rule["days_of_month"] == [5, 15, 25]
    assert rule["anchor_date"] == "2027-01-01"
    assert rule["next_due_date"] == "2027-01-05"


async def test_s150_02_foreign_currency_account_is_rejected(client: AsyncClient) -> None:
    await _register_and_login(client, "dca-s150-02@example.com")
    account_uid = await _account(client, currency="JPY")

    response = await client.post("/api/v1/dca-rules", json=_rule_body(account_uid))

    assert response.status_code == 422
    assert "定期定額只能使用新台幣帳戶" in response.json()["detail"]
    assert (await client.get("/api/v1/dca-rules")).json()["data"]["total"] == 0


async def test_dca_rule_with_missing_account_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "dca-missing-account@example.com")

    response = await client.post("/api/v1/dca-rules", json=_rule_body(_NO_SUCH_UID))

    assert response.status_code == 404


async def test_s150_03_invalid_days_are_rejected(client: AsyncClient) -> None:
    await _register_and_login(client, "dca-s150-03@example.com")
    account_uid = await _account(client)

    for days in ([0], [29], [5, 5], []):
        response = await client.post(
            "/api/v1/dca-rules", json=_rule_body(account_uid, days_of_month=days)
        )
        assert response.status_code == 422, days
    assert (await client.get("/api/v1/dca-rules")).json()["data"]["total"] == 0


async def test_s150_04_non_taiwan_ticker_is_rejected(client: AsyncClient) -> None:
    await _register_and_login(client, "dca-s150-04@example.com")
    account_uid = await _account(client)

    response = await client.post(
        "/api/v1/dca-rules", json=_rule_body(account_uid, asset_name="AAPL")
    )

    assert response.status_code == 422
    assert (await client.get("/api/v1/dca-rules")).json()["data"]["total"] == 0


async def test_s150_19_resume_skips_paused_due_date_and_generates_next(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "dca-s150-19@example.com")
    account_uid = await _account(client)
    created = await client.post(
        "/api/v1/dca-rules", json=_rule_body(account_uid, days_of_month=[5, 15])
    )
    rule_uid = str(created.json()["data"]["recurring_rule_uid"])
    await _backdate_rules(db)
    paused = await client.patch(f"/api/v1/dca-rules/{rule_uid}", json={"is_active": False})
    assert paused.status_code == 200
    assert paused.json()["data"]["next_due_date"] is None
    # 暫停期間 1/5 那期有收盤價可用，但不產生
    await _add_close(db, "0056", 4, "36.00")
    await _add_close(db, "0056", 5, "36.40")
    assert await DcaService(db).generate_due_buys(as_of=date(2027, 1, 5)) == []

    _set_today(date(2027, 1, 10))
    resumed = await client.patch(f"/api/v1/dca-rules/{rule_uid}", json={"is_active": True})
    assert resumed.status_code == 200
    assert resumed.json()["data"]["next_due_date"] == "2027-01-15"
    assert (await _rule_row(db, rule_uid)).last_generated_date == date(2027, 1, 9)
    await _add_close(db, "0056", 14, "36.00")
    await _add_close(db, "0056", 15, "36.40")

    generated = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 16))

    assert len(generated) == 1
    assert generated[0].trade_date == date(2027, 1, 15)


async def test_s150_19_resume_is_rejected_when_account_was_deleted(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "dca-s150-19b@example.com")
    account_uid = await _account(client)
    rule_uid = await _created_rule_uid(client, account_uid)
    deleted = await client.delete(f"/api/v1/accounts/{account_uid}")
    assert deleted.status_code == 200
    # 刪帳戶時規則自動暫停
    assert (await _rule_row(db, rule_uid)).is_active is False

    resumed = await client.patch(f"/api/v1/dca-rules/{rule_uid}", json={"is_active": True})

    assert resumed.status_code == 422
    assert "扣款帳戶" in resumed.json()["detail"]
    assert (await _rule_row(db, rule_uid)).is_active is False

    # 改選一個可用的新台幣帳戶並恢復 → 可以；進度推到昨天，不回頭補
    new_account = await _account(client)
    ok = await client.patch(
        f"/api/v1/dca-rules/{rule_uid}", json={"account_uid": new_account, "is_active": True}
    )
    assert ok.status_code == 200
    row = await _rule_row(db, rule_uid)
    assert row.is_active is True
    assert row.last_generated_date == date(2026, 12, 19)


async def test_s150_20_changing_days_does_not_backfill_past_due_dates(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "dca-s150-20b@example.com")
    account_uid = await _account(client)
    created = await client.post(
        "/api/v1/dca-rules",
        json=_rule_body(account_uid, days_of_month=[25], anchor_date="2026-12-01"),
    )
    assert created.status_code == 201
    rule_uid = str(created.json()["data"]["recurring_rule_uid"])
    await _backdate_rules(db)
    rule = await _rule_row(db, rule_uid)
    rule.last_generated_date = date(2026, 12, 25)
    await db.flush()
    for day, price in ((4, "36.00"), (5, "36.40"), (19, "36.00"), (20, "36.40")):
        await _add_close(db, "0056", day, price)
    _set_today(date(2027, 1, 20))

    # 扣款日沒變（表單每次都會送出目前的扣款日）→ 進度不動
    same = await client.patch(
        f"/api/v1/dca-rules/{rule_uid}", json={"days_of_month": [25], "amount": "5000.00"}
    )
    assert same.status_code == 200
    assert (await _rule_row(db, rule_uid)).last_generated_date == date(2026, 12, 25)

    # 1/20 把扣款日改成 5、25：已經過去的 1/5 不補記
    changed = await client.patch(f"/api/v1/dca-rules/{rule_uid}", json={"days_of_month": [5, 25]})
    assert changed.status_code == 200
    assert changed.json()["data"]["next_due_date"] == "2027-01-25"
    assert (await _rule_row(db, rule_uid)).last_generated_date == date(2027, 1, 19)
    assert await DcaService(db).generate_due_buys(as_of=date(2027, 1, 20)) == []

    await _add_close(db, "0056", 22, "36.00")
    await _add_close(db, "0056", 25, "36.40")
    later = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 25))
    assert [trade.trade_date for trade in later] == [date(2027, 1, 25)]


async def test_s150_20_budget_update_only_changes_future_estimate(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "dca-s150-20@example.com")
    account_uid = await _account(client)
    rule_uid = await _created_rule_uid(client, account_uid)
    await _backdate_rules(db)
    await _add_close(db, "0056", 4, "36.00")
    await _add_close(db, "0056", 5, "36.40")
    await _add_close(db, "0056", 14, "36.00")
    await _add_close(db, "0056", 15, "36.40")
    first = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 5))
    assert len(first) == 1
    first_amount = first[0].amount
    first_quantity = first[0].input_quantity

    updated = await client.patch(f"/api/v1/dca-rules/{rule_uid}", json={"amount": "5000.00"})
    future = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 16))

    assert updated.status_code == 200
    assert updated.json()["data"]["amount"] == "5000.00"
    assert len(future) == 1
    assert future[0].trade_date == date(2027, 1, 15)
    # floor(5000 ÷ (36.00 × 1.05)) = 132 股；132 × 36.40 = 4,804.8 → 4,805 + 手續費 1
    assert first_quantity == Decimal("79.0000")
    assert future[0].input_quantity == Decimal("132.0000")
    assert future[0].amount == Decimal("4806.00")
    old_trade = (
        await db.execute(
            select(AssetTrade).where(AssetTrade.asset_trade_uid == first[0].asset_trade_uid)
        )
    ).scalar_one()
    assert old_trade.amount == first_amount


async def test_s150_21_delete_rule_preserves_existing_buy_and_stops_generation(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "dca-s150-21@example.com")
    account_uid = await _account(client)
    rule_uid = await _created_rule_uid(client, account_uid)
    await _backdate_rules(db)
    await _add_close(db, "0056", 4, "36.00")
    await _add_close(db, "0056", 5, "36.40")
    generated = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 5))
    trade = generated[0]
    asset = (
        await db.execute(
            select(FinancialAsset).where(
                FinancialAsset.financial_asset_uid == trade.financial_asset_uid
            )
        )
    ).scalar_one()
    balance_before = (
        await db.execute(select(Account.balance).where(Account.account_uid == UUID(account_uid)))
    ).scalar_one()

    deleted = await client.delete(f"/api/v1/dca-rules/{rule_uid}")
    # 刪除後 1/15 那期有收盤價可用，仍不產生
    await _add_close(db, "0056", 14, "36.00")
    await _add_close(db, "0056", 15, "36.40")
    later = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 16))

    assert deleted.status_code == 200
    assert later == []
    assert (await client.get("/api/v1/dca-rules")).json()["data"]["total"] == 0
    await db.refresh(asset)
    assert asset.input_quantity == Decimal("79.0000")
    assert (
        await db.execute(select(Account.balance).where(Account.account_uid == UUID(account_uid)))
    ).scalar_one() == balance_before
    assert (
        await db.execute(
            select(AssetTrade).where(AssetTrade.asset_trade_uid == trade.asset_trade_uid)
        )
    ).scalar_one().is_deleted is False


async def test_user_cannot_list_or_update_another_users_dca_rule(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "dca-s150-owner@example.com")
    owner_account = await _account(client)
    rule_uid = await _created_rule_uid(client, owner_account)
    await _register_and_login(client, "dca-s150-intruder@example.com")

    listed = await client.get("/api/v1/dca-rules")
    updated = await client.patch(f"/api/v1/dca-rules/{rule_uid}", json={"amount": "5000.00"})

    assert listed.status_code == 200
    assert listed.json()["data"]["total"] == 0
    assert updated.status_code == 404


async def test_patch_missing_rule_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "dca-s150-missing@example.com")

    response = await client.patch(f"/api/v1/dca-rules/{_NO_SUCH_UID}", json={"is_active": False})

    assert response.status_code == 404


async def test_patch_fixed_expense_rule_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "dca-s150-fixed@example.com")
    account_uid = await _account(client)
    category = await client.post(
        "/api/v1/categories", json={"name": "固定支出", "color": "#E8834B", "icon": "bell"}
    )
    fixed = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category.json()["data"]["category_uid"],
            "description": "支出",
            "amount": "100.00",
            "transaction_type": "expense",
            "payment_method": "現金",
            "anchor_date": "2027-01-01",
        },
    )

    response = await client.patch(
        f"/api/v1/dca-rules/{fixed.json()['data']['recurring_rule_uid']}",
        json={"is_active": False},
    )

    assert response.status_code == 404


async def test_create_rejects_invalid_budget_and_fee(client: AsyncClient) -> None:
    await _register_and_login(client, "dca-invalid-money@example.com")
    account_uid = await _account(client)

    for overrides in ({"amount": "0"}, {"amount": "-1"}, {"fee": "-0.01"}):
        response = await client.post("/api/v1/dca-rules", json=_rule_body(account_uid, **overrides))
        assert response.status_code == 422, overrides
