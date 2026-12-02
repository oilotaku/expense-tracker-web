from collections.abc import Callable
from datetime import datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_pricing_service
from app.clients.metal_price_client import ExchangeRateTimeoutError
from app.main import app
from app.services.asset_trade_service import AssetTradeService

_PASSWORD = "correct horse battery"
_TAIPEI = ZoneInfo("Asia/Taipei")


class _FakePricingService:
    def __init__(self, exchange_rates: dict[tuple[str, str], Decimal]) -> None:
        self._exchange_rates = exchange_rates

    async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
        if base == quote:
            return Decimal(1)
        return self._exchange_rates[(base, quote)]


class _TimeoutPricingService:
    async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
        raise ExchangeRateTimeoutError()


def _override_pricing(factory: Callable[[], object]) -> None:
    app.dependency_overrides[get_pricing_service] = factory


async def _register_and_login(client: AsyncClient, email: str) -> None:
    payload = {"email": email, "password": _PASSWORD}
    await client.post("/api/v1/auth/register", json=payload)
    res = await client.post("/api/v1/auth/login", json=payload)
    assert res.status_code == 200


async def _create_account(
    client: AsyncClient, name: str = "現金", currency: str | None = None
) -> str:
    body: dict[str, str] = {
        "name": name,
        "balance": "1000.00",
        "color": "#8B6ED6",
        "icon": "wallet",
    }
    if currency is not None:
        body["currency"] = currency
    res = await client.post("/api/v1/accounts", json=body)
    account_uid: str = res.json()["data"]["account_uid"]
    return account_uid


async def _list_category_uids(client: AsyncClient) -> dict[str, str]:
    res = await client.get("/api/v1/categories")
    return {item["name"]: item["category_uid"] for item in res.json()["data"]["items"]}


async def _create_budget(
    client: AsyncClient, category_uid: str, period_type: str, limit_amount: str
) -> str:
    res = await client.post(
        "/api/v1/budgets",
        json={
            "category_uid": category_uid,
            "period_type": period_type,
            "limit_amount": limit_amount,
        },
    )
    assert res.status_code == 201
    budget_uid: str = res.json()["data"]["budget_uid"]
    return budget_uid


async def _create_expense(
    client: AsyncClient, account_uid: str, category_uid: str, when: datetime, amount: str
) -> None:
    res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": when.isoformat(),
            "description": "測試交易",
            "amount": amount,
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    assert res.status_code == 201


def _taipei_now() -> datetime:
    return datetime.now(_TAIPEI)


def _current_month_bounds_local(now: datetime) -> tuple[datetime, datetime]:
    start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    next_start = (start + timedelta(days=32)).replace(day=1)
    return start, next_start - timedelta(seconds=1)


def _previous_month_local(now: datetime) -> datetime:
    first_of_this_month = now.replace(day=1)
    last_month_end = first_of_this_month - timedelta(days=1)
    return last_month_end.replace(hour=12, minute=0, second=0, microsecond=0)


async def test_create_budget(client: AsyncClient) -> None:
    await _register_and_login(client, "budget-user-1@example.com")
    categories = await _list_category_uids(client)

    res = await client.post(
        "/api/v1/budgets",
        json={
            "category_uid": categories["餐飲"],
            "period_type": "monthly",
            "limit_amount": "5000.00",
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["success"] is True
    assert body["data"]["period_type"] == "monthly"
    assert body["data"]["limit_amount"] == "5000.00"


async def test_list_budgets_without_cookie_returns_401(client: AsyncClient) -> None:
    res = await client.get("/api/v1/budgets")
    assert res.status_code == 401


async def test_create_duplicate_budget_same_category_and_period_returns_409(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "budget-user-2@example.com")
    categories = await _list_category_uids(client)

    await _create_budget(client, categories["交通"], "daily", "200.00")

    second = await client.post(
        "/api/v1/budgets",
        json={"category_uid": categories["交通"], "period_type": "daily", "limit_amount": "300.00"},
    )
    assert second.status_code == 409


async def test_update_budget_limit(client: AsyncClient) -> None:
    await _register_and_login(client, "budget-user-3@example.com")
    categories = await _list_category_uids(client)

    budget_uid = await _create_budget(client, categories["娛樂"], "monthly", "1000.00")

    res = await client.patch(f"/api/v1/budgets/{budget_uid}", json={"limit_amount": "1500.00"})
    assert res.status_code == 200
    assert res.json()["data"]["limit_amount"] == "1500.00"


async def test_delete_budget_is_soft_delete(client: AsyncClient) -> None:
    await _register_and_login(client, "budget-user-4@example.com")
    categories = await _list_category_uids(client)

    budget_uid = await _create_budget(client, categories["購物"], "monthly", "1000.00")

    del_res = await client.delete(f"/api/v1/budgets/{budget_uid}")
    assert del_res.status_code == 200

    second_delete = await client.delete(f"/api/v1/budgets/{budget_uid}")
    assert second_delete.status_code == 404


async def test_budgets_are_scoped_to_owner(client: AsyncClient) -> None:
    await _register_and_login(client, "budget-owner-a@example.com")
    categories = await _list_category_uids(client)
    budget_uid = await _create_budget(client, categories["醫療"], "monthly", "1000.00")

    await _register_and_login(client, "budget-owner-b@example.com")

    update_res = await client.patch(f"/api/v1/budgets/{budget_uid}", json={"limit_amount": "1.00"})
    assert update_res.status_code == 404

    summary_res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert summary_res.status_code == 404


async def test_budget_summary_under_budget(client: AsyncClient) -> None:
    await _register_and_login(client, "budget-summary-1@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["餐飲"]

    budget_uid = await _create_budget(client, category_uid, "monthly", "1000.00")

    now = _taipei_now()
    await _create_expense(client, account_uid, category_uid, now, "300.00")
    # 上個月的支出不計入本月彙總
    await _create_expense(client, account_uid, category_uid, _previous_month_local(now), "9999.00")

    res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["limit_amount"] == "1000.00"
    assert body["spent_amount"] == "300.00"
    assert body["remaining_amount"] == "700.00"
    assert body["is_over_budget"] is False


async def test_budget_summary_over_budget_daily(client: AsyncClient) -> None:
    await _register_and_login(client, "budget-summary-2@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["交通"]

    budget_uid = await _create_budget(client, category_uid, "daily", "100.00")

    now = _taipei_now()
    await _create_expense(client, account_uid, category_uid, now, "150.00")
    # 昨天的支出不計入今天的彙總
    await _create_expense(client, account_uid, category_uid, now - timedelta(days=1), "9999.00")

    res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["limit_amount"] == "100.00"
    assert body["spent_amount"] == "150.00"
    assert body["remaining_amount"] == "-50.00"
    assert body["is_over_budget"] is True


async def test_budget_summary_excludes_income_and_other_category(client: AsyncClient) -> None:
    await _register_and_login(client, "budget-summary-3@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["居住"]
    other_category_uid = categories["其他"]

    budget_uid = await _create_budget(client, category_uid, "monthly", "500.00")

    now = _taipei_now()
    # 同分類的收入不算支出
    res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": now.isoformat(),
            "description": "退款",
            "amount": "9999.00",
            "transaction_type": "income",
            "payment_method": "現金",
        },
    )
    assert res.status_code == 201
    # 不同分類的支出不算進來
    await _create_expense(client, account_uid, other_category_uid, now, "9999.00")

    res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["spent_amount"] == "0.00"
    assert body["is_over_budget"] is False


async def test_budget_summary_converts_foreign_currency_spending_to_twd(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "budget-summary-fx-1@example.com")
    _override_pricing(lambda: _FakePricingService({("USD", "TWD"): Decimal("31.5")}))
    twd_account = await _create_account(client, "現金")
    usd_account = await _create_account(client, "美金帳戶", currency="USD")
    categories = await _list_category_uids(client)
    category_uid = categories["餐飲"]

    budget_uid = await _create_budget(client, category_uid, "monthly", "1000.00")

    now = _taipei_now()
    await _create_expense(client, twd_account, category_uid, now, "200.00")
    await _create_expense(client, usd_account, category_uid, now, "10.00")

    res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert res.status_code == 200
    body = res.json()["data"]
    # 200 TWD + 10 USD * 31.5 = 515.00
    assert body["spent_amount"] == "515.00"
    assert body["remaining_amount"] == "485.00"
    assert body["is_over_budget"] is False


async def test_budget_summary_spent_matches_dashboard_budget_remaining(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "budget-summary-fx-2@example.com")
    _override_pricing(lambda: _FakePricingService({("USD", "TWD"): Decimal("31.5")}))
    twd_account = await _create_account(client, "現金")
    usd_account = await _create_account(client, "美金帳戶", currency="USD")
    categories = await _list_category_uids(client)
    category_uid = categories["餐飲"]

    budget_uid = await _create_budget(client, category_uid, "monthly", "1000.00")

    now = _taipei_now()
    await _create_expense(client, twd_account, category_uid, now, "200.00")
    await _create_expense(client, usd_account, category_uid, now, "10.00")

    summary_res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert summary_res.status_code == 200
    summary = summary_res.json()["data"]

    month_start, month_end = _current_month_bounds_local(now)
    dashboard_res = await client.get(
        "/api/v1/dashboard/summary",
        params={
            "period": "month",
            "date_from": month_start.isoformat(),
            "date_to": month_end.isoformat(),
        },
    )
    assert dashboard_res.status_code == 200
    budget_remaining = Decimal(dashboard_res.json()["data"]["budget_remaining"])

    assert Decimal("1000.00") - budget_remaining == Decimal(summary["spent_amount"])
    assert summary["spent_amount"] == "515.00"


async def test_budget_summary_spent_equal_to_limit_is_not_over_budget(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "budget-summary-fx-3@example.com")
    _override_pricing(lambda: _FakePricingService({("USD", "TWD"): Decimal("31.5")}))
    usd_account = await _create_account(client, "美金帳戶", currency="USD")
    categories = await _list_category_uids(client)
    category_uid = categories["交通"]

    budget_uid = await _create_budget(client, category_uid, "monthly", "315.00")

    await _create_expense(client, usd_account, category_uid, _taipei_now(), "10.00")

    res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["spent_amount"] == "315.00"
    assert body["remaining_amount"] == "0.00"
    assert body["is_over_budget"] is False


async def test_budget_summary_exchange_rate_unavailable_returns_424(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "budget-summary-fx-4@example.com")
    _override_pricing(lambda: _TimeoutPricingService())
    usd_account = await _create_account(client, "美金帳戶", currency="USD")
    categories = await _list_category_uids(client)
    category_uid = categories["購物"]

    budget_uid = await _create_budget(client, category_uid, "monthly", "1000.00")
    await _create_expense(client, usd_account, category_uid, _taipei_now(), "10.00")

    res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert res.status_code == 424


async def test_s130_09_budget_spent_amount_unaffected_by_trades(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "budget-s130-09@example.com")
    account_uid = await _create_account(client)
    me = await client.get("/api/v1/auth/me")
    user_uid = UUID(me.json()["data"]["user_uid"])
    stock_res = await client.post(
        "/api/v1/categories", json={"name": "股票", "color": "#E8834B", "icon": "bell"}
    )
    stock_uid = stock_res.json()["data"]["category_uid"]
    budget_uid = await _create_budget(client, stock_uid, "monthly", "5000.00")
    now = _taipei_now()
    await _create_expense(client, account_uid, stock_uid, now, "300.00")

    service = AssetTradeService(db)
    bought = await service.buy(
        user_uid=user_uid,
        account_uid=UUID(account_uid),
        asset_type="stock",
        name="2330",
        quantity=Decimal("10"),
        unit="股",
        amount=Decimal("10000.00"),
        trade_date=now.date(),
    )
    await service.sell(
        user_uid=user_uid,
        account_uid=UUID(account_uid),
        financial_asset_uid=bought.asset.financial_asset_uid,
        quantity=Decimal("5"),
        unit="股",
        amount=Decimal("8000.00"),
        trade_date=now.date(),
    )

    res = await client.get(f"/api/v1/budgets/{budget_uid}/summary")
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["spent_amount"] == "300.00"
    assert body["remaining_amount"] == "4700.00"
