"""定期定額規則管理 API 與估算買入設定（S150）。"""

from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.account import Account
from app.models.asset_trade import AssetTrade
from app.models.financial_asset import FinancialAsset
from app.models.recurring_rule import RecurringRule
from app.models.stock_close_price import StockClosePrice
from app.services.dca_service import DcaService

_PASSWORD = "correct horse battery"
_FIXED_NOW = datetime(2027, 1, 16, 4, 0, tzinfo=UTC)
_NO_SUCH_UID = "00000000-0000-4000-8000-000000000000"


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
    rule_uid = await _created_rule_uid(client, account_uid)
    rule = (
        await db.execute(
            select(RecurringRule).where(RecurringRule.recurring_rule_uid == UUID(rule_uid))
        )
    ).scalar_one()
    rule.days_of_month = [5, 15]
    rule.is_active = False
    # 模擬 1/10 恢復後的進度；測試中的 API 仍使用真實今天。
    rule.last_generated_date = date(2027, 1, 9)
    await db.flush()
    resumed = await client.patch(f"/api/v1/dca-rules/{rule_uid}", json={"is_active": True})
    assert resumed.status_code == 200
    await _add_close(db, "0056", 14, "36.00")
    await _add_close(db, "0056", 15, "36.40")

    generated = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 16))

    assert len(generated) == 1
    assert generated[0].trade_date == date(2027, 1, 15)


async def test_s150_20_budget_update_only_changes_future_estimate(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "dca-s150-20@example.com")
    account_uid = await _account(client)
    rule_uid = await _created_rule_uid(client, account_uid)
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
    assert future[0].input_quantity > first_quantity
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
    later = await DcaService(db).generate_due_buys(as_of=date(2027, 1, 16))

    assert deleted.status_code == 200
    assert later == []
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
