"""`/api/v1/asset-trades`：買入、賣出、清單、已實現損益合計、刪除（propose-v1.3.0 S130 情境）。

「今天」由注入的 `AssetTradeService(now=...)` 固定為 2026-12-02（API_TZ），
不依賴真實時間（→ BE-088）。
"""

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime
from decimal import Decimal
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.asset_trades import get_asset_trade_service
from app.main import app
from app.models.recurring_rule import RecurringIntervalUnit, RecurringRule
from app.models.stock_close_price import StockClosePrice
from app.models.transaction import TransactionType
from app.repositories.financial_asset_repository import FinancialAssetRepository
from app.services.asset_trade_service import AssetTradeService
from app.services.dca_service import DcaService

_PASSWORD = "correct horse battery"
# API_TZ（Asia/Taipei）2026-12-02 12:00
_FIXED_NOW = datetime(2026, 12, 2, 4, 0, tzinfo=UTC)
_NO_SUCH_UID = "00000000-0000-4000-8000-000000000000"


@pytest.fixture(autouse=True)
async def _fixed_today(db: AsyncSession, client: AsyncClient) -> AsyncIterator[None]:
    app.dependency_overrides[get_asset_trade_service] = lambda: AssetTradeService(
        db, now=lambda: _FIXED_NOW
    )
    yield


async def _register_and_login(client: AsyncClient, email: str) -> None:
    payload = {"email": email, "password": _PASSWORD}
    await client.post("/api/v1/auth/register", json=payload)
    res = await client.post("/api/v1/auth/login", json=payload)
    assert res.status_code == 200


async def _make_account(
    client: AsyncClient, balance: str = "200000.00", currency: str = "TWD"
) -> str:
    res = await client.post(
        "/api/v1/accounts",
        json={
            "name": "主帳戶",
            "balance": balance,
            "currency": currency,
            "color": "#8B6ED6",
            "icon": "wallet",
        },
    )
    assert res.status_code == 201
    return str(res.json()["data"]["account_uid"])


async def _balance(client: AsyncClient, account_uid: str) -> str:
    res = await client.get(f"/api/v1/accounts/{account_uid}")
    assert res.status_code == 200
    return str(res.json()["data"]["balance"])


async def _make_holding(client: AsyncClient, name: str, quantity: str, principal: str) -> str:
    res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "stock",
            "name": name,
            "input_quantity": quantity,
            "input_unit": "股",
            "principal_amount": principal,
        },
    )
    assert res.status_code == 201
    return str(res.json()["data"]["financial_asset_uid"])


def _buy_body(account_uid: str, **overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "account_uid": account_uid,
        "asset_type": "stock",
        "name": "2330",
        "input_quantity": "100",
        "input_unit": "股",
        "amount": "102145.00",
        "trade_date": "2026-12-01",
    }
    body.update(overrides)
    return body


def _sell_body(account_uid: str, asset_uid: str, **overrides: object) -> dict[str, object]:
    body: dict[str, object] = {
        "account_uid": account_uid,
        "financial_asset_uid": asset_uid,
        "input_quantity": "100",
        "input_unit": "股",
        "amount": "17000.00",
        "trade_date": "2026-12-01",
    }
    body.update(overrides)
    return body


async def test_asset_trades_without_jwt_return_401(client: AsyncClient) -> None:
    assert (await client.post("/api/v1/asset-trades/buy", json={})).status_code == 401
    assert (await client.post("/api/v1/asset-trades/sell", json={})).status_code == 401
    assert (await client.get("/api/v1/asset-trades")).status_code == 401
    assert (await client.get("/api/v1/asset-trades/realized-summary?year=2026")).status_code == 401
    assert (await client.delete(f"/api/v1/asset-trades/{_NO_SUCH_UID}")).status_code == 401


async def test_buy_returns_201_and_merged_holding_is_listed(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-buy-1@example.com")
    account = await _make_account(client)
    await _make_holding(client, "2330", "10", "1000.00")

    res = await client.post("/api/v1/asset-trades/buy", json=_buy_body(account))

    assert res.status_code == 201
    body = res.json()
    assert body["success"] is True
    trade = body["data"]["trade"]
    assert trade["side"] == "buy"
    assert trade["asset_name"] == "2330"
    assert trade["asset_type"] == "stock"
    assert trade["input_quantity"] == "100.0000"
    assert trade["amount"] == "102145.00"
    assert trade["cost"] is None
    assert trade["realized_gain"] is None
    assert trade["trade_date"] == "2026-12-01"
    assert trade["deletable"] is True
    assert body["data"]["removed"] is False
    assert body["data"]["asset"]["input_quantity"] == "110.0000"
    assert body["data"]["asset"]["principal_amount"] == "103145.00"
    assert await _balance(client, account) == "97855.00"

    listed = await client.get("/api/v1/financial-assets")
    items = listed.json()["data"]["items"]
    assert len(items) == 1
    assert items[0]["financial_asset_uid"] == body["data"]["asset"]["financial_asset_uid"]
    assert items[0]["input_quantity"] == "110.0000"


async def test_s150_26_trade_list_marks_estimated_and_manual_buys(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "trade-s150-26@example.com")
    account_uid = await _make_account(client)
    manual = await client.post("/api/v1/asset-trades/buy", json=_buy_body(account_uid))
    assert manual.status_code == 201
    me = await client.get("/api/v1/auth/me")
    user_uid = UUID(me.json()["data"]["user_uid"])
    rule = RecurringRule(
        user_uid=user_uid,
        account_uid=UUID(account_uid),
        category_uid=None,
        description="定期定額 0056",
        amount=Decimal("3000.00"),
        transaction_type=TransactionType.TRADE,
        payment_method="",
        interval_unit=RecurringIntervalUnit.MONTH,
        interval_count=1,
        anchor_date=date(2027, 1, 1),
        asset_name="0056",
        days_of_month=[5],
        fee=Decimal("1.00"),
        created_at=datetime(2026, 12, 20, 4, 0, tzinfo=UTC),
        created_by=user_uid,
        updated_by=user_uid,
    )
    db.add(rule)
    db.add_all(
        [
            StockClosePrice(
                ticker="0056",
                trade_date=date(2027, 1, 4),
                close_price=Decimal("36.00"),
                name="0056",
                fetched_at=datetime(2027, 1, 16, 4, 0, tzinfo=UTC),
            ),
            StockClosePrice(
                ticker="0056",
                trade_date=date(2027, 1, 5),
                close_price=Decimal("36.40"),
                name="0056",
                fetched_at=datetime(2027, 1, 16, 4, 0, tzinfo=UTC),
            ),
        ]
    )
    await db.flush()
    await DcaService(db).generate_due_buys(as_of=date(2027, 1, 5))

    response = await client.get("/api/v1/asset-trades")

    assert response.status_code == 200
    items = response.json()["data"]["items"]
    estimated = next(item for item in items if item["is_estimated"] is True)
    manual_item = next(item for item in items if item["is_estimated"] is False)
    assert len(items) == 2
    assert estimated["is_estimated"] is True
    assert manual_item["is_estimated"] is False


async def test_buy_without_trade_date_defaults_to_today(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-buy-2@example.com")
    account = await _make_account(client)
    body = _buy_body(account)
    del body["trade_date"]

    res = await client.post("/api/v1/asset-trades/buy", json=body)

    assert res.status_code == 201
    assert res.json()["data"]["trade"]["trade_date"] == "2026-12-02"


async def test_s130_03_buy_with_foreign_currency_account_returns_422(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-s130-03@example.com")
    jpy = await _make_account(client, balance="500000.00", currency="JPY")

    res = await client.post("/api/v1/asset-trades/buy", json=_buy_body(jpy))

    assert res.status_code == 422
    assert res.json()["success"] is False
    assert await _balance(client, jpy) == "500000.00"
    assert (await client.get("/api/v1/financial-assets")).json()["data"]["total"] == 0


async def test_buy_validation_errors_return_422(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-buy-3@example.com")
    account = await _make_account(client)

    for overrides in (
        {"input_quantity": "0"},
        {"amount": "0"},
        {"amount": "-1"},
        {"trade_date": "2026-12-03"},
        {"input_unit": "兩"},
    ):
        res = await client.post("/api/v1/asset-trades/buy", json=_buy_body(account, **overrides))
        assert res.status_code == 422, overrides
    assert await _balance(client, account) == "200000.00"


async def test_buy_with_unknown_account_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-buy-4@example.com")

    res = await client.post("/api/v1/asset-trades/buy", json=_buy_body(_NO_SUCH_UID))

    assert res.status_code == 404


async def test_sell_partial_returns_201_with_cost_and_gain(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-sell-1@example.com")
    account = await _make_account(client, balance="0.00")
    asset = await _make_holding(client, "6533", "14", "36000.00")

    res = await client.post(
        "/api/v1/asset-trades/sell",
        json=_sell_body(account, asset, input_quantity="7", amount="15000.00"),
    )

    assert res.status_code == 201
    data = res.json()["data"]
    assert data["trade"]["side"] == "sell"
    assert data["trade"]["cost"] == "18000.00"
    assert data["trade"]["realized_gain"] == "-3000.00"
    assert data["removed"] is False
    assert data["asset"]["input_quantity"] == "7.0000"
    assert data["asset"]["principal_amount"] == "18000.00"
    assert await _balance(client, account) == "15000.00"


async def test_sell_all_marks_removed_and_hides_holding(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-sell-2@example.com")
    account = await _make_account(client, balance="0.00")
    asset = await _make_holding(client, "2002", "100", "21000.00")

    res = await client.post(
        "/api/v1/asset-trades/sell", json=_sell_body(account, asset, amount="17000.00")
    )

    assert res.status_code == 201
    data = res.json()["data"]
    assert data["removed"] is True
    assert data["trade"]["realized_gain"] == "-4000.00"
    assert (await client.get("/api/v1/financial-assets")).json()["data"]["total"] == 0


async def test_s130_07_sell_more_than_held_returns_422(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-s130-07@example.com")
    account = await _make_account(client, balance="0.00")
    asset = await _make_holding(client, "2002", "100", "21000.00")

    res = await client.post(
        "/api/v1/asset-trades/sell", json=_sell_body(account, asset, input_quantity="101")
    )

    assert res.status_code == 422
    assert await _balance(client, account) == "0.00"
    holdings = (await client.get("/api/v1/financial-assets")).json()["data"]["items"]
    assert holdings[0]["input_quantity"] == "100.0000"


async def test_sell_validation_errors_return_422(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-sell-3@example.com")
    account = await _make_account(client, balance="0.00")
    asset = await _make_holding(client, "2002", "100", "21000.00")

    for overrides in (
        {"input_quantity": "0"},
        {"amount": "0"},
        {"trade_date": "2026-12-03"},
    ):
        res = await client.post(
            "/api/v1/asset-trades/sell", json=_sell_body(account, asset, **overrides)
        )
        assert res.status_code == 422, overrides


async def test_sell_other_users_holding_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-owner@example.com")
    owner_asset = await _make_holding(client, "2002", "100", "21000.00")
    await _register_and_login(client, "trade-intruder@example.com")
    account = await _make_account(client, balance="0.00")

    res = await client.post("/api/v1/asset-trades/sell", json=_sell_body(account, owner_asset))

    assert res.status_code == 404
    assert await _balance(client, account) == "0.00"


async def test_sell_removed_holding_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-sell-4@example.com")
    account = await _make_account(client, balance="0.00")
    asset = await _make_holding(client, "2002", "100", "21000.00")
    first = await client.post("/api/v1/asset-trades/sell", json=_sell_body(account, asset))
    assert first.status_code == 201

    res = await client.post("/api/v1/asset-trades/sell", json=_sell_body(account, asset))

    assert res.status_code == 404


async def _make_three_sells(client: AsyncClient) -> str:
    """S130-13 資料：2026-11 賺 1,000；2026-12 賠 6,000 與 4,000。回傳帳戶 uid。"""
    account = await _make_account(client, balance="0.00")
    gain = await _make_holding(client, "1101", "100", "10000.00")
    loss_a = await _make_holding(client, "2330", "100", "30000.00")
    loss_b = await _make_holding(client, "2002", "100", "21000.00")
    for asset, amount, day in (
        (gain, "11000.00", "2026-11-15"),
        (loss_a, "24000.00", "2026-12-01"),
        (loss_b, "17000.00", "2026-12-02"),
    ):
        res = await client.post(
            "/api/v1/asset-trades/sell",
            json=_sell_body(account, asset, amount=amount, trade_date=day),
        )
        assert res.status_code == 201
    return account


async def test_s130_13_list_and_realized_summary(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-s130-13@example.com")
    await _make_three_sells(client)

    listed = await client.get("/api/v1/asset-trades?year=2026&side=sell")

    assert listed.status_code == 200
    data = listed.json()["data"]
    assert data["total"] == 3
    assert [i["trade_date"] for i in data["items"]] == ["2026-12-02", "2026-12-01", "2026-11-15"]
    assert [i["realized_gain"] for i in data["items"]] == ["-4000.00", "-6000.00", "1000.00"]
    assert [i["asset_name"] for i in data["items"]] == ["2002", "2330", "1101"]
    assert all(i["asset_type"] == "stock" and i["side"] == "sell" for i in data["items"])
    assert data["items"][0]["cost"] == "21000.00"
    assert data["items"][0]["amount"] == "17000.00"

    summary = await client.get("/api/v1/asset-trades/realized-summary?year=2026")

    assert summary.status_code == 200
    body = summary.json()["data"]
    assert body["year"] == 2026
    assert body["total"] == "-9000.00"
    assert [m["month"] for m in body["months"]] == list(range(1, 13))
    totals = {m["month"]: m["total"] for m in body["months"]}
    assert totals[11] == "1000.00"
    assert totals[12] == "-10000.00"
    assert all(totals[m] == "0.00" for m in range(1, 11))


async def test_s130_14_year_without_sells_returns_empty_list_and_zero_summary(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "trade-s130-14@example.com")
    await _make_three_sells(client)

    listed = await client.get("/api/v1/asset-trades?year=2025")
    summary = await client.get("/api/v1/asset-trades/realized-summary?year=2025")

    assert listed.status_code == 200
    assert listed.json()["data"] == {"items": [], "total": 0}
    body = summary.json()["data"]
    assert body["year"] == 2025
    assert body["total"] == "0.00"
    assert len(body["months"]) == 12
    assert all(m["total"] == "0.00" for m in body["months"])


async def test_list_filters_by_side_and_summary_requires_year(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-list-1@example.com")
    account = await _make_account(client)
    await client.post("/api/v1/asset-trades/buy", json=_buy_body(account))

    buys = await client.get("/api/v1/asset-trades?side=buy")
    sells = await client.get("/api/v1/asset-trades?side=sell")
    bad_side = await client.get("/api/v1/asset-trades?side=hold")
    no_year = await client.get("/api/v1/asset-trades/realized-summary")

    assert buys.json()["data"]["total"] == 1
    assert sells.json()["data"]["total"] == 0
    assert bad_side.status_code == 422
    assert no_year.status_code == 422


async def test_summary_skips_sells_without_known_gain(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "trade-summary-null@example.com")
    me = await client.get("/api/v1/auth/me")
    user_uid = UUID(me.json()["data"]["user_uid"])
    account = await _make_account(client, balance="0.00")
    # 沒有本金的持股：賣出的成本與損益為 NULL，不計入合計
    no_principal = await FinancialAssetRepository(db).create(
        user_uid=user_uid,
        asset_type="stock",
        name="0050",
        input_quantity=Decimal("100"),
        input_unit="股",
        base_quantity=Decimal("100"),
        principal_amount=None,
        created_by=user_uid,
    )
    known = await _make_holding(client, "2330", "100", "1000.00")
    unknown_sell = await client.post(
        "/api/v1/asset-trades/sell",
        json=_sell_body(account, str(no_principal.financial_asset_uid), amount="800.00"),
    )
    known_sell = await client.post(
        "/api/v1/asset-trades/sell", json=_sell_body(account, known, amount="1300.00")
    )
    assert unknown_sell.status_code == known_sell.status_code == 201
    assert unknown_sell.json()["data"]["trade"]["realized_gain"] is None

    summary = await client.get("/api/v1/asset-trades/realized-summary?year=2026")

    assert summary.json()["data"]["total"] == "300.00"


async def test_deletable_only_on_latest_trade_per_holding(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-deletable@example.com")
    account = await _make_account(client)
    asset = await _make_holding(client, "2330", "100", "10000.00")
    other = await _make_holding(client, "0050", "100", "5000.00")
    buy = await client.post(
        "/api/v1/asset-trades/buy",
        json=_buy_body(account, amount="1000.00", input_quantity="10", trade_date="2026-12-01"),
    )
    sell = await client.post(
        "/api/v1/asset-trades/sell",
        json=_sell_body(
            account, asset, input_quantity="5", amount="600.00", trade_date="2026-12-02"
        ),
    )
    other_sell = await client.post(
        "/api/v1/asset-trades/sell",
        json=_sell_body(
            account, other, input_quantity="5", amount="300.00", trade_date="2026-11-01"
        ),
    )
    assert buy.status_code == sell.status_code == other_sell.status_code == 201

    listed = await client.get("/api/v1/asset-trades")

    by_uid = {i["asset_trade_uid"]: i["deletable"] for i in listed.json()["data"]["items"]}
    assert by_uid[buy.json()["data"]["trade"]["asset_trade_uid"]] is False
    assert by_uid[sell.json()["data"]["trade"]["asset_trade_uid"]] is True
    # 不同持股各自有最近一筆
    assert by_uid[other_sell.json()["data"]["trade"]["asset_trade_uid"]] is True

    deleted = await client.delete(
        f"/api/v1/asset-trades/{sell.json()['data']['trade']['asset_trade_uid']}"
    )
    assert deleted.status_code == 200
    relisted = await client.get("/api/v1/asset-trades")
    by_uid = {i["asset_trade_uid"]: i["deletable"] for i in relisted.json()["data"]["items"]}
    assert by_uid[buy.json()["data"]["trade"]["asset_trade_uid"]] is True


async def test_s130_16_delete_buy_after_sell_returns_409(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-s130-16@example.com")
    account = await _make_account(client)
    asset = await _make_holding(client, "2330", "100", "10000.00")
    buy = await client.post(
        "/api/v1/asset-trades/buy",
        json=_buy_body(account, amount="1000.00", input_quantity="10", trade_date="2026-12-01"),
    )
    sell = await client.post(
        "/api/v1/asset-trades/sell",
        json=_sell_body(account, asset, input_quantity="5", amount="600.00"),
    )
    assert buy.status_code == sell.status_code == 201
    balance_before = await _balance(client, account)

    res = await client.delete(
        f"/api/v1/asset-trades/{buy.json()['data']['trade']['asset_trade_uid']}"
    )

    assert res.status_code == 409
    assert res.json()["success"] is False
    assert await _balance(client, account) == balance_before


async def test_delete_latest_restores_balance_and_returns_200(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-delete-1@example.com")
    account = await _make_account(client)
    buy = await client.post("/api/v1/asset-trades/buy", json=_buy_body(account))
    assert await _balance(client, account) == "97855.00"

    res = await client.delete(
        f"/api/v1/asset-trades/{buy.json()['data']['trade']['asset_trade_uid']}"
    )

    assert res.status_code == 200
    assert res.json()["success"] is True
    assert await _balance(client, account) == "200000.00"
    assert (await client.get("/api/v1/asset-trades")).json()["data"]["total"] == 0


async def test_delete_unknown_or_other_users_trade_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "trade-delete-owner@example.com")
    account = await _make_account(client)
    buy = await client.post("/api/v1/asset-trades/buy", json=_buy_body(account))
    trade_uid = buy.json()["data"]["trade"]["asset_trade_uid"]
    await _register_and_login(client, "trade-delete-intruder@example.com")

    assert (await client.delete(f"/api/v1/asset-trades/{trade_uid}")).status_code == 404
    assert (await client.delete(f"/api/v1/asset-trades/{_NO_SUCH_UID}")).status_code == 404
    assert (await client.get("/api/v1/asset-trades")).json()["data"]["total"] == 0
