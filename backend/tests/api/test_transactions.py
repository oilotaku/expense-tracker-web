from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_pricing_service
from app.main import app
from app.models.recurring_rule import RecurringIntervalUnit, RecurringRule
from app.models.stock_close_price import StockClosePrice
from app.models.transaction import TransactionType
from app.services.asset_trade_service import AssetTradeService
from app.services.dca_service import DcaService

_PASSWORD = "correct horse battery"


class _FakePricingService:
    """固定回傳事先給定的匯率，驗證跨幣別轉帳換算金額用，不含任何 I/O（同
    test_net_worth.py / test_dashboard.py 既有的 get_pricing_service override 手法）。"""

    def __init__(self, exchange_rates: dict[tuple[str, str], Decimal] | None = None) -> None:
        self._exchange_rates = exchange_rates or {}

    async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
        if base == quote:
            return Decimal(1)
        return self._exchange_rates[(base, quote)]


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


async def _account_balance(client: AsyncClient, account_uid: str) -> str:
    res = await client.get(f"/api/v1/accounts/{account_uid}")
    balance: str = res.json()["data"]["balance"]
    return balance


async def _create_list_transaction(
    client: AsyncClient,
    *,
    account_uid: str,
    category_uid: str,
    transaction_date: str,
    transaction_type: str,
    description: str,
) -> None:
    res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": transaction_date,
            "description": description,
            "amount": "10.00",
            "transaction_type": transaction_type,
            "payment_method": "現金",
        },
    )
    assert res.status_code == 201


def _transaction_date(day_offset: int) -> str:
    transaction_date = datetime(2026, 1, 1) + timedelta(days=day_offset)
    return transaction_date.strftime("%Y-%m-%dT12:00:00+08:00")


async def _create_transfer(
    client: AsyncClient,
    *,
    from_account_uid: str,
    to_account_uid: str,
    amount: str = "100.00",
    description: str = "轉帳",
) -> dict[str, object]:
    res = await client.post(
        "/api/v1/transactions/transfer",
        json={
            "from_account_uid": from_account_uid,
            "to_account_uid": to_account_uid,
            "transaction_date": "2026-09-09T12:00:00+08:00",
            "description": description,
            "amount": amount,
            "payment_method": "銀行轉帳",
        },
    )
    assert res.status_code == 201
    data: dict[str, object] = res.json()["data"]
    return data


async def _get_summary(client: AsyncClient) -> dict[str, object]:
    res = await client.get(
        "/api/v1/dashboard/summary",
        params={
            "period": "month",
            "date_from": "2026-09-01T00:00:00+08:00",
            "date_to": "2026-09-30T23:59:59+08:00",
        },
    )
    assert res.status_code == 200
    data: dict[str, object] = res.json()["data"]
    return data


async def test_create_transaction_with_two_tags(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-user-1@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["餐飲"]

    res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": "2026-09-01T12:00:00+08:00",
            "description": "午餐",
            "amount": "150.00",
            "transaction_type": "expense",
            "payment_method": "現金",
            "tags": ["外食", "同事聚餐"],
        },
    )
    assert res.status_code == 201
    body = res.json()
    assert body["success"] is True
    data = body["data"]
    assert data["description"] == "午餐"
    assert data["amount"] == "150.00"
    assert isinstance(data["amount"], str)
    assert data["transaction_type"] == "expense"
    assert data["payment_method"] == "現金"
    assert {t["name"] for t in data["tags"]} == {"外食", "同事聚餐"}


async def test_create_transaction_with_blank_description_and_payment_method(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-user-blank@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["其他"]

    res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": "2026-09-01T12:00:00+08:00",
            "description": "",
            "amount": "100.00",
            "transaction_type": "expense",
            "payment_method": "",
        },
    )
    assert res.status_code == 201
    data = res.json()["data"]
    assert data["description"] == ""
    assert data["payment_method"] == ""


async def test_create_transaction_syncs_account_balance(client: AsyncClient) -> None:
    """帳戶餘額隨交易即時同步：收入加、支出減（帳戶原始餘額 1000.00）。"""
    await _register_and_login(client, "tx-balance-create@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)

    income_res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": categories["薪資"],
            "transaction_date": "2026-09-01T09:00:00+08:00",
            "description": "薪水",
            "amount": "5000.00",
            "transaction_type": "income",
            "payment_method": "轉帳",
        },
    )
    assert income_res.status_code == 201
    assert await _account_balance(client, account_uid) == "6000.00"

    expense_res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": categories["餐飲"],
            "transaction_date": "2026-09-01T12:00:00+08:00",
            "description": "午餐",
            "amount": "200.00",
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    assert expense_res.status_code == 201
    assert await _account_balance(client, account_uid) == "5800.00"


async def test_update_transaction_syncs_account_balance(client: AsyncClient) -> None:
    """改金額、收支類型互轉、換帳戶三種情境的餘額都要對齊。"""
    await _register_and_login(client, "tx-balance-update@example.com")
    account_uid = await _create_account(client)
    other_account_uid = await _create_account(client, "銀行帳戶")
    categories = await _list_category_uids(client)

    created = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": categories["其他"],
            "transaction_date": "2026-09-01T00:00:00+08:00",
            "description": "原始交易",
            "amount": "100.00",
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    transaction_uid = created.json()["data"]["transaction_uid"]
    assert await _account_balance(client, account_uid) == "900.00"

    amount_res = await client.patch(
        f"/api/v1/transactions/{transaction_uid}", json={"amount": "250.00"}
    )
    assert amount_res.status_code == 200
    assert await _account_balance(client, account_uid) == "750.00"

    type_res = await client.patch(
        f"/api/v1/transactions/{transaction_uid}", json={"transaction_type": "income"}
    )
    assert type_res.status_code == 200
    assert await _account_balance(client, account_uid) == "1250.00"

    move_res = await client.patch(
        f"/api/v1/transactions/{transaction_uid}", json={"account_uid": other_account_uid}
    )
    assert move_res.status_code == 200
    assert await _account_balance(client, account_uid) == "1000.00"
    assert await _account_balance(client, other_account_uid) == "1250.00"


async def test_delete_transaction_reverts_account_balance(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-balance-delete@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)

    created = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": categories["其他"],
            "transaction_date": "2026-09-01T00:00:00+08:00",
            "description": "待刪除",
            "amount": "300.00",
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    transaction_uid = created.json()["data"]["transaction_uid"]
    assert await _account_balance(client, account_uid) == "700.00"

    del_res = await client.delete(f"/api/v1/transactions/{transaction_uid}")
    assert del_res.status_code == 200
    assert await _account_balance(client, account_uid) == "1000.00"


async def test_list_transactions_without_cookie_returns_401(client: AsyncClient) -> None:
    res = await client.get("/api/v1/transactions")
    assert res.status_code == 401


async def test_list_transactions_filtered_by_category(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-user-2@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    food_uid = categories["餐飲"]
    transport_uid = categories["交通"]

    await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": food_uid,
            "transaction_date": "2026-09-01T12:00:00+08:00",
            "description": "早餐",
            "amount": "80.00",
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": transport_uid,
            "transaction_date": "2026-09-01T13:00:00+08:00",
            "description": "捷運",
            "amount": "30.00",
            "transaction_type": "expense",
            "payment_method": "電子票證",
        },
    )

    res = await client.get("/api/v1/transactions", params={"category_uid": food_uid})
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["total"] == 1
    assert body["items"][0]["description"] == "早餐"


async def test_list_transactions_filtered_by_date_range(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-user-3@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["其他"]

    await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": "2026-08-01T00:00:00+08:00",
            "description": "八月交易",
            "amount": "10.00",
            "transaction_type": "income",
            "payment_method": "轉帳",
        },
    )
    await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": "2026-09-01T00:00:00+08:00",
            "description": "九月交易",
            "amount": "20.00",
            "transaction_type": "income",
            "payment_method": "轉帳",
        },
    )

    res = await client.get(
        "/api/v1/transactions",
        params={"date_from": "2026-09-01T00:00:00+08:00", "date_to": "2026-09-30T23:59:59+08:00"},
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["total"] == 1
    assert body["items"][0]["description"] == "九月交易"


async def test_list_transactions_returns_correct_tags_per_item(client: AsyncClient) -> None:
    """task-033：清單端點改用批次查詢（`list_tags_by_transaction_uids`）撈標籤，
    這裡驗證批次映射不會把不同交易的標籤配錯（含一筆完全沒有標籤的交易）。"""
    await _register_and_login(client, "tx-user-tags-batch@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["其他"]

    async def _create(description: str, tags: list[str]) -> None:
        res = await client.post(
            "/api/v1/transactions",
            json={
                "account_uid": account_uid,
                "category_uid": category_uid,
                "transaction_date": "2026-09-01T00:00:00+08:00",
                "description": description,
                "amount": "10.00",
                "transaction_type": "income",
                "payment_method": "轉帳",
                "tags": tags,
            },
        )
        assert res.status_code == 201

    await _create("交易A", ["標籤A"])
    await _create("交易B", ["標籤B1", "標籤B2"])
    await _create("交易C", [])

    res = await client.get("/api/v1/transactions")
    assert res.status_code == 200
    items = res.json()["data"]["items"]
    tags_by_description = {item["description"]: {t["name"] for t in item["tags"]} for item in items}
    assert tags_by_description["交易A"] == {"標籤A"}
    assert tags_by_description["交易B"] == {"標籤B1", "標籤B2"}
    assert tags_by_description["交易C"] == set()


async def test_get_nonexistent_transaction_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-user-4@example.com")
    res = await client.get("/api/v1/transactions/00000000-0000-4000-8000-000000000000")
    assert res.status_code == 404


async def test_update_transaction_replaces_tags(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-user-5@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["其他"]

    created = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": "2026-09-01T00:00:00+08:00",
            "description": "原始描述",
            "amount": "50.00",
            "transaction_type": "expense",
            "payment_method": "現金",
            "tags": ["舊標籤"],
        },
    )
    transaction_uid = created.json()["data"]["transaction_uid"]

    res = await client.patch(
        f"/api/v1/transactions/{transaction_uid}",
        json={"description": "新描述", "tags": ["新標籤"]},
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["description"] == "新描述"
    assert [t["name"] for t in body["tags"]] == ["新標籤"]


async def test_delete_transaction_is_soft_delete(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-user-6@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["其他"]

    created = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": "2026-09-01T00:00:00+08:00",
            "description": "待刪除",
            "amount": "10.00",
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    transaction_uid = created.json()["data"]["transaction_uid"]

    del_res = await client.delete(f"/api/v1/transactions/{transaction_uid}")
    assert del_res.status_code == 200

    get_res = await client.get(f"/api/v1/transactions/{transaction_uid}")
    assert get_res.status_code == 404

    second_delete = await client.delete(f"/api/v1/transactions/{transaction_uid}")
    assert second_delete.status_code == 404


async def test_transactions_are_scoped_to_owner(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-owner-a@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    category_uid = categories["其他"]

    created = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "transaction_date": "2026-09-01T00:00:00+08:00",
            "description": "只屬於 A",
            "amount": "10.00",
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    transaction_uid = created.json()["data"]["transaction_uid"]

    await _register_and_login(client, "tx-owner-b@example.com")

    list_res = await client.get("/api/v1/transactions")
    assert list_res.json()["data"]["total"] == 0

    get_res = await client.get(f"/api/v1/transactions/{transaction_uid}")
    assert get_res.status_code == 404

    patch_res = await client.patch(
        f"/api/v1/transactions/{transaction_uid}", json={"description": "被 B 改"}
    )
    assert patch_res.status_code == 404

    delete_res = await client.delete(f"/api/v1/transactions/{transaction_uid}")
    assert delete_res.status_code == 404


# ---------------------------------------------------------------------------
# 轉帳（雙分錄）：多帳戶互轉不計入當月收支累積
# ---------------------------------------------------------------------------


async def test_create_transfer_moves_balance_without_affecting_income_expense(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-transfer-balance@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")
    categories = await _list_category_uids(client)

    # 先建一筆收入，確認 Dashboard 收支彙總「轉帳前」的基準值。
    await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": cash_uid,
            "category_uid": categories["其他"],
            "transaction_date": "2026-09-01T00:00:00+08:00",
            "description": "薪水",
            "amount": "10000.00",
            "transaction_type": "income",
            "payment_method": "銀行轉帳",
        },
    )
    summary_before = await _get_summary(client)

    await _create_transfer(
        client, from_account_uid=cash_uid, to_account_uid=bank_uid, amount="3000.00"
    )

    assert await _account_balance(client, cash_uid) == "8000.00"  # 1000 起始 + 10000 收入 - 3000
    assert await _account_balance(client, bank_uid) == "4000.00"  # 1000 起始 + 3000

    summary_after = await _get_summary(client)
    assert summary_after == summary_before  # 轉帳完全不影響收支彙總


async def test_create_transfer_same_account_returns_422(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-same-account@example.com")
    cash_uid = await _create_account(client, "現金")

    res = await client.post(
        "/api/v1/transactions/transfer",
        json={
            "from_account_uid": cash_uid,
            "to_account_uid": cash_uid,
            "transaction_date": "2026-09-09T12:00:00+08:00",
            "description": "自轉",
            "amount": "100.00",
            "payment_method": "銀行轉帳",
        },
    )
    assert res.status_code == 422


async def test_create_transfer_response_shape(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-shape@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")

    data = await _create_transfer(
        client, from_account_uid=cash_uid, to_account_uid=bank_uid, amount="500.00"
    )
    outbound = data["outbound"]
    inbound = data["inbound"]
    assert isinstance(outbound, dict) and isinstance(inbound, dict)

    assert outbound["transaction_type"] == "transfer"
    assert outbound["transfer_direction"] == "out"
    assert outbound["category_uid"] is None
    assert outbound["account_uid"] == cash_uid
    assert outbound["transfer_counterpart_account_uid"] == bank_uid
    assert outbound["transfer_group_uid"] == inbound["transfer_group_uid"]

    assert inbound["transaction_type"] == "transfer"
    assert inbound["transfer_direction"] == "in"
    assert inbound["category_uid"] is None
    assert inbound["account_uid"] == bank_uid
    assert inbound["transfer_counterpart_account_uid"] == cash_uid


async def test_old_update_endpoint_rejects_transfer_leg_with_409(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-old-patch@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")

    data = await _create_transfer(client, from_account_uid=cash_uid, to_account_uid=bank_uid)
    outbound_uid = data["outbound"]["transaction_uid"]  # type: ignore[index]

    res = await client.patch(f"/api/v1/transactions/{outbound_uid}", json={"description": "改一下"})
    assert res.status_code == 409


async def test_old_delete_endpoint_rejects_transfer_leg_with_409(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-old-delete@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")

    data = await _create_transfer(client, from_account_uid=cash_uid, to_account_uid=bank_uid)
    outbound_uid = data["outbound"]["transaction_uid"]  # type: ignore[index]

    res = await client.delete(f"/api/v1/transactions/{outbound_uid}")
    assert res.status_code == 409


async def test_update_transfer_amount_resyncs_both_balances(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-update-amount@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")

    data = await _create_transfer(
        client, from_account_uid=cash_uid, to_account_uid=bank_uid, amount="1000.00"
    )
    group_uid = data["outbound"]["transfer_group_uid"]  # type: ignore[index]

    res = await client.patch(
        f"/api/v1/transactions/transfer/{group_uid}", json={"amount": "4000.00"}
    )
    assert res.status_code == 200

    assert await _account_balance(client, cash_uid) == "-3000.00"  # 1000 起始 - 4000
    assert await _account_balance(client, bank_uid) == "5000.00"  # 1000 起始 + 4000


async def test_update_transfer_changing_account_resyncs_old_and_new_accounts(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-transfer-update-account@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")
    savings_uid = await _create_account(client, "儲蓄")

    data = await _create_transfer(
        client, from_account_uid=cash_uid, to_account_uid=bank_uid, amount="1000.00"
    )
    group_uid = data["outbound"]["transfer_group_uid"]  # type: ignore[index]

    # 轉入帳戶從銀行改成儲蓄：銀行退回 1000、儲蓄收到 1000，現金不受影響。
    res = await client.patch(
        f"/api/v1/transactions/transfer/{group_uid}", json={"to_account_uid": savings_uid}
    )
    assert res.status_code == 200

    assert await _account_balance(client, cash_uid) == "0.00"  # 1000 起始 - 1000，不受這次更新影響
    assert await _account_balance(client, bank_uid) == "1000.00"  # 1000 起始，退回轉入的 1000
    assert await _account_balance(client, savings_uid) == "2000.00"  # 1000 起始 + 1000


async def test_update_transfer_to_same_account_returns_409(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-update-same-account@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")

    data = await _create_transfer(client, from_account_uid=cash_uid, to_account_uid=bank_uid)
    group_uid = data["outbound"]["transfer_group_uid"]  # type: ignore[index]

    res = await client.patch(
        f"/api/v1/transactions/transfer/{group_uid}", json={"to_account_uid": cash_uid}
    )
    assert res.status_code == 409


async def test_delete_transfer_refunds_both_accounts(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-delete@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")

    data = await _create_transfer(
        client, from_account_uid=cash_uid, to_account_uid=bank_uid, amount="600.00"
    )
    group_uid = data["outbound"]["transfer_group_uid"]  # type: ignore[index]

    res = await client.delete(f"/api/v1/transactions/transfer/{group_uid}")
    assert res.status_code == 200

    assert await _account_balance(client, cash_uid) == "1000.00"
    assert await _account_balance(client, bank_uid) == "1000.00"

    second_delete = await client.delete(f"/api/v1/transactions/transfer/{group_uid}")
    assert second_delete.status_code == 404

    list_res = await client.get("/api/v1/transactions")
    assert list_res.json()["data"]["total"] == 0


async def test_list_transactions_includes_transfer_counterpart_account(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-transfer-list-counterpart@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")
    categories = await _list_category_uids(client)
    expense_res = await client.post(
        "/api/v1/transactions",
        json={
            "account_uid": cash_uid,
            "category_uid": categories["餐飲"],
            "transaction_date": "2026-09-09T13:00:00+08:00",
            "description": "午餐",
            "amount": "120.00",
            "transaction_type": "expense",
            "payment_method": "現金",
        },
    )
    assert expense_res.status_code == 201
    await _create_transfer(client, from_account_uid=cash_uid, to_account_uid=bank_uid)

    res = await client.get("/api/v1/transactions")
    assert res.status_code == 200
    items = res.json()["data"]["items"]
    counterpart_by_kind = {
        item["transfer_direction"] or item["transaction_type"]: item[
            "transfer_counterpart_account_uid"
        ]
        for item in items
    }
    assert counterpart_by_kind == {"out": bank_uid, "in": cash_uid, "expense": None}


async def test_get_transfer_leg_includes_counterpart_account(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-get-counterpart@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")
    data = await _create_transfer(client, from_account_uid=cash_uid, to_account_uid=bank_uid)
    outbound_uid = data["outbound"]["transaction_uid"]  # type: ignore[index]
    inbound_uid = data["inbound"]["transaction_uid"]  # type: ignore[index]

    outbound = (await client.get(f"/api/v1/transactions/{outbound_uid}")).json()["data"]
    inbound = (await client.get(f"/api/v1/transactions/{inbound_uid}")).json()["data"]

    assert outbound["transfer_counterpart_account_uid"] == bank_uid
    assert inbound["transfer_counterpart_account_uid"] == cash_uid


async def test_get_transfer_not_owned_returns_404(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-owner-a@example.com")
    cash_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")
    data = await _create_transfer(client, from_account_uid=cash_uid, to_account_uid=bank_uid)
    group_uid = data["outbound"]["transfer_group_uid"]  # type: ignore[index]

    await _register_and_login(client, "tx-transfer-owner-b@example.com")

    patch_res = await client.patch(
        f"/api/v1/transactions/transfer/{group_uid}", json={"description": "被 B 改"}
    )
    assert patch_res.status_code == 404

    delete_res = await client.delete(f"/api/v1/transactions/transfer/{group_uid}")
    assert delete_res.status_code == 404


# ---------------------------------------------------------------------------
# 轉帳跨幣別換算（外幣帳戶功能）
# ---------------------------------------------------------------------------


async def test_create_transfer_cross_currency_converts_to_amount(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-cross-currency@example.com")
    _override_pricing(
        lambda: _FakePricingService(exchange_rates={("TWD", "USD"): Decimal("0.0317")})
    )
    twd_uid = await _create_account(client, "現金")
    usd_uid = await _create_account(client, "美金帳戶", currency="USD")

    data = await _create_transfer(
        client, from_account_uid=twd_uid, to_account_uid=usd_uid, amount="1000.00"
    )
    outbound = data["outbound"]
    inbound = data["inbound"]
    assert isinstance(outbound, dict) and isinstance(inbound, dict)

    assert outbound["amount"] == "1000.00"  # 來源幣別金額原樣保留
    assert inbound["amount"] == "31.70"  # 1000 * 0.0317，四捨五入到分

    assert await _account_balance(client, twd_uid) == "0.00"  # 1000 起始 - 1000
    assert await _account_balance(client, usd_uid) == "1031.70"  # 1000 起始 + 31.70


async def test_create_transfer_same_currency_does_not_call_pricing_service(
    client: AsyncClient,
) -> None:
    """同幣別轉帳不應該打匯率服務——沒設定 override 時假物件缺任何匯率資料，一呼叫就會
    因 KeyError 500，用這個反向驗證「同幣別完全不經過匯率換算路徑」。"""
    await _register_and_login(client, "tx-transfer-same-currency-no-fx@example.com")
    _override_pricing(lambda: _FakePricingService())  # 空匯率表：真的被呼叫就會 KeyError
    twd_uid = await _create_account(client, "現金")
    bank_uid = await _create_account(client, "銀行")

    data = await _create_transfer(
        client, from_account_uid=twd_uid, to_account_uid=bank_uid, amount="500.00"
    )
    outbound = data["outbound"]
    inbound = data["inbound"]
    assert isinstance(outbound, dict) and isinstance(inbound, dict)
    assert outbound["amount"] == inbound["amount"] == "500.00"


async def test_update_transfer_cross_currency_recomputes_to_amount(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-transfer-cross-currency-update@example.com")
    _override_pricing(
        lambda: _FakePricingService(exchange_rates={("TWD", "USD"): Decimal("0.0317")})
    )
    twd_uid = await _create_account(client, "現金")
    usd_uid = await _create_account(client, "美金帳戶", currency="USD")

    data = await _create_transfer(
        client, from_account_uid=twd_uid, to_account_uid=usd_uid, amount="1000.00"
    )
    group_uid = data["outbound"]["transfer_group_uid"]  # type: ignore[index]

    res = await client.patch(
        f"/api/v1/transactions/transfer/{group_uid}", json={"amount": "2000.00"}
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["outbound"]["amount"] == "2000.00"
    assert body["inbound"]["amount"] == "63.40"  # 2000 * 0.0317

    assert await _account_balance(client, twd_uid) == "-1000.00"  # 1000 起始 - 2000
    assert await _account_balance(client, usd_uid) == "1063.40"  # 1000 起始 + 63.40


async def test_update_transfer_without_amount_or_account_change_does_not_recompute(
    client: AsyncClient,
) -> None:
    """只改備註、金額/帳戶都沒動，不該重新打匯率服務（→ update_transfer repository 註解：
    避免單純改備註卻因為即時匯率飄動讓轉入金額跟著變）。用會 KeyError 的空匯率表反向驗證。"""
    await _register_and_login(client, "tx-transfer-update-no-recompute@example.com")
    _override_pricing(
        lambda: _FakePricingService(exchange_rates={("TWD", "USD"): Decimal("0.0317")})
    )
    twd_uid = await _create_account(client, "現金")
    usd_uid = await _create_account(client, "美金帳戶", currency="USD")
    data = await _create_transfer(
        client, from_account_uid=twd_uid, to_account_uid=usd_uid, amount="1000.00"
    )
    group_uid = data["outbound"]["transfer_group_uid"]  # type: ignore[index]

    # 換成空匯率表：若這次更新誤觸換算路徑會直接 500（KeyError）
    _override_pricing(lambda: _FakePricingService())

    res = await client.patch(
        f"/api/v1/transactions/transfer/{group_uid}", json={"description": "改個備註"}
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["inbound"]["amount"] == "31.70"  # 維持原本換算結果，沒有重算
    assert body["outbound"]["description"] == "改個備註"


async def test_create_transfer_pricing_unavailable_returns_424(client: AsyncClient) -> None:
    class _TimeoutPricingService:
        async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
            from app.clients.metal_price_client import ExchangeRateTimeoutError

            raise ExchangeRateTimeoutError()

    await _register_and_login(client, "tx-transfer-pricing-timeout@example.com")
    _override_pricing(lambda: _TimeoutPricingService())
    twd_uid = await _create_account(client, "現金")
    usd_uid = await _create_account(client, "美金帳戶", currency="USD")

    res = await client.post(
        "/api/v1/transactions/transfer",
        json={
            "from_account_uid": twd_uid,
            "to_account_uid": usd_uid,
            "transaction_date": "2026-09-09T12:00:00+08:00",
            "description": "轉帳",
            "amount": "100.00",
            "payment_method": "銀行轉帳",
        },
    )
    assert res.status_code == 424


async def test_s120_08_list_filtered_by_account_uid_covers_all_pages(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-list-account-pages@example.com")
    account_a_uid = await _create_account(client, "帳戶 A")
    account_b_uid = await _create_account(client, "帳戶 B")
    category_uid = (await _list_category_uids(client))["其他"]

    for index in range(3):
        await _create_list_transaction(
            client,
            account_uid=account_b_uid,
            category_uid=category_uid,
            transaction_date=_transaction_date(index),
            transaction_type="expense",
            description=f"帳戶 B 支出 {index}",
        )
    for index in range(60):
        await _create_list_transaction(
            client,
            account_uid=account_a_uid,
            category_uid=category_uid,
            transaction_date=_transaction_date(index + 10),
            transaction_type="expense",
            description=f"帳戶 A 交易 {index}",
        )

    res = await client.get(
        "/api/v1/transactions", params={"account_uid": account_b_uid, "limit": 50}
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert len(data["items"]) == 3
    assert data["total"] == 3
    assert {item["account_uid"] for item in data["items"]} == {account_b_uid}


async def test_s120_09_list_filtered_by_transaction_type_covers_all_pages(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-list-type-pages@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)

    for index in range(4):
        await _create_list_transaction(
            client,
            account_uid=account_uid,
            category_uid=categories["薪資"],
            transaction_date=_transaction_date(index),
            transaction_type="income",
            description=f"收入 {index}",
        )
    for index in range(55):
        await _create_list_transaction(
            client,
            account_uid=account_uid,
            category_uid=categories["其他"],
            transaction_date=_transaction_date(index + 10),
            transaction_type="expense",
            description=f"支出 {index}",
        )

    res = await client.get(
        "/api/v1/transactions", params={"transaction_type": "income", "limit": 50}
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert len(data["items"]) == 4
    assert data["total"] == 4
    assert {item["transaction_type"] for item in data["items"]} == {"income"}


async def test_list_filtered_by_account_uid_and_transaction_type_together(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-list-account-type@example.com")
    account_a_uid = await _create_account(client, "帳戶 A")
    account_b_uid = await _create_account(client, "帳戶 B")
    categories = await _list_category_uids(client)

    await _create_list_transaction(
        client,
        account_uid=account_a_uid,
        category_uid=categories["薪資"],
        transaction_date=_transaction_date(0),
        transaction_type="income",
        description="符合條件",
    )
    await _create_list_transaction(
        client,
        account_uid=account_a_uid,
        category_uid=categories["其他"],
        transaction_date=_transaction_date(1),
        transaction_type="expense",
        description="類型不符",
    )
    await _create_list_transaction(
        client,
        account_uid=account_b_uid,
        category_uid=categories["薪資"],
        transaction_date=_transaction_date(2),
        transaction_type="income",
        description="帳戶不符",
    )

    res = await client.get(
        "/api/v1/transactions",
        params={"account_uid": account_a_uid, "transaction_type": "income"},
    )
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["total"] == 1
    assert len(data["items"]) == 1
    assert data["items"][0]["account_uid"] == account_a_uid
    assert data["items"][0]["transaction_type"] == "income"


async def test_list_filtered_by_other_users_account_uid_returns_empty(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-list-account-owner-a@example.com")
    account_uid = await _create_account(client)

    await _register_and_login(client, "tx-list-account-owner-b@example.com")
    own_account_uid = await _create_account(client)
    category_uids = await _list_category_uids(client)
    await _create_list_transaction(
        client,
        account_uid=own_account_uid,
        category_uid=next(iter(category_uids.values())),
        transaction_date=_transaction_date(0),
        transaction_type="expense",
        description="乙自己的交易",
    )
    res = await client.get("/api/v1/transactions", params={"account_uid": account_uid})

    assert res.status_code == 200
    assert res.json()["data"]["items"] == []
    assert res.json()["data"]["total"] == 0


async def test_list_filtered_by_account_uid_returns_only_that_side_of_transfer(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "tx-list-transfer-account-side@example.com")
    account_a_uid = await _create_account(client, "帳戶 A")
    account_b_uid = await _create_account(client, "帳戶 B")
    await _create_transfer(client, from_account_uid=account_a_uid, to_account_uid=account_b_uid)

    account_a_res = await client.get("/api/v1/transactions", params={"account_uid": account_a_uid})
    account_b_res = await client.get("/api/v1/transactions", params={"account_uid": account_b_uid})
    assert account_a_res.status_code == 200
    assert account_b_res.status_code == 200
    account_a_items = account_a_res.json()["data"]["items"]
    account_b_items = account_b_res.json()["data"]["items"]
    assert len(account_a_items) == 1
    assert len(account_b_items) == 1
    assert account_a_items[0]["account_uid"] == account_a_uid
    assert account_a_items[0]["transfer_direction"] == "out"
    assert account_b_items[0]["account_uid"] == account_b_uid
    assert account_b_items[0]["transfer_direction"] == "in"


async def _make_buy_and_sell(
    client: AsyncClient, db: AsyncSession, account_uid: str
) -> tuple[str, str]:
    """經 `AssetTradeService` 建一買一賣，回傳 (買入交易 uid, 賣出交易 uid)。"""
    me = await client.get("/api/v1/auth/me")
    user_uid = UUID(me.json()["data"]["user_uid"])
    service = AssetTradeService(db, now=lambda: datetime(2026, 2, 1, 4, 0, tzinfo=UTC))
    bought = await service.buy(
        user_uid=user_uid,
        account_uid=UUID(account_uid),
        asset_type="stock",
        name="2330",
        quantity=Decimal("10"),
        unit="股",
        amount=Decimal("10000.00"),
        trade_date=date(2026, 1, 12),
    )
    sold = await service.sell(
        user_uid=user_uid,
        account_uid=UUID(account_uid),
        financial_asset_uid=bought.asset.financial_asset_uid,
        quantity=Decimal("10"),
        unit="股",
        amount=Decimal("8000.00"),
        trade_date=date(2026, 1, 13),
    )
    return str(bought.trade.transaction_uid), str(sold.trade.transaction_uid)


async def test_s130_10_list_returns_trade_summary_and_filter_by_trade(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "tx-s130-10@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    await _create_list_transaction(
        client,
        account_uid=account_uid,
        category_uid=categories["餐飲"],
        transaction_date="2026-01-10T12:00:00+08:00",
        transaction_type="expense",
        description="午餐",
    )
    buy_tx, sell_tx = await _make_buy_and_sell(client, db, account_uid)

    all_res = await client.get("/api/v1/transactions")
    trade_res = await client.get("/api/v1/transactions", params={"transaction_type": "trade"})

    assert trade_res.status_code == 200
    data = trade_res.json()["data"]
    assert data["total"] == 2
    by_uid = {item["transaction_uid"]: item for item in data["items"]}
    assert set(by_uid) == {buy_tx, sell_tx}
    buy_item, sell_item = by_uid[buy_tx], by_uid[sell_tx]
    assert buy_item["transaction_type"] == "trade"
    assert buy_item["category_uid"] is None
    assert buy_item["trade"]["side"] == "buy"
    assert buy_item["trade"]["asset_name"] == "2330"
    assert buy_item["trade"]["asset_type"] == "stock"
    assert buy_item["trade"]["input_quantity"] == "10.0000"
    assert buy_item["trade"]["input_unit"] == "股"
    assert buy_item["trade"]["asset_trade_uid"]
    assert sell_item["trade"]["side"] == "sell"
    # 賣光的持股已軟刪，摘要仍帶得出名稱
    assert sell_item["trade"]["asset_name"] == "2330"
    non_trade = [i for i in all_res.json()["data"]["items"] if i["transaction_type"] != "trade"]
    assert len(non_trade) == 1
    assert non_trade[0]["trade"] is None

    detail = await client.get(f"/api/v1/transactions/{buy_tx}")
    assert detail.json()["data"]["trade"]["side"] == "buy"


async def test_s150_26_transaction_trade_summary_marks_estimated_buy(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "tx-s150-26@example.com")
    account_uid = await _create_account(client)
    me = await client.get("/api/v1/auth/me")
    user_uid = UUID(me.json()["data"]["user_uid"])
    await AssetTradeService(db).buy(
        user_uid=user_uid,
        account_uid=UUID(account_uid),
        asset_type="stock",
        name="0056",
        quantity=Decimal("10"),
        unit="股",
        amount=Decimal("360.00"),
        trade_date=date(2026, 12, 1),
    )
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
    for day, price in ((4, "36.00"), (5, "36.40")):
        db.add(
            StockClosePrice(
                ticker="0056",
                trade_date=date(2027, 1, day),
                close_price=Decimal(price),
                name="0056",
                fetched_at=datetime(2027, 1, 16, 4, 0, tzinfo=UTC),
            )
        )
    await db.flush()
    await DcaService(db).generate_due_buys(as_of=date(2027, 1, 5))

    response = await client.get("/api/v1/transactions", params={"transaction_type": "trade"})

    assert response.status_code == 200
    items = response.json()["data"]["items"]
    estimated = next(item for item in items if item["trade"]["is_estimated"] is True)
    manual = next(item for item in items if item["trade"]["is_estimated"] is False)
    assert estimated["description"].endswith("定期定額（估算）")
    assert manual["description"].startswith("買入 0056")
    assert not manual["description"].endswith("定期定額（估算）")

    detail = await client.get(f"/api/v1/transactions/{estimated['transaction_uid']}")
    assert detail.json()["data"]["trade"]["is_estimated"] is True


async def test_s130_11_patch_and_delete_trade_row_return_409_and_data_unchanged(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "tx-s130-11@example.com")
    account_uid = await _create_account(client)
    buy_tx, _ = await _make_buy_and_sell(client, db, account_uid)
    balance_before = await _account_balance(client, account_uid)

    patch_res = await client.patch(f"/api/v1/transactions/{buy_tx}", json={"description": "改名"})
    delete_res = await client.delete(f"/api/v1/transactions/{buy_tx}")

    assert patch_res.status_code == 409
    assert delete_res.status_code == 409
    assert "資產頁" in patch_res.json()["detail"]
    assert "資產頁" in delete_res.json()["detail"]
    after = await client.get(f"/api/v1/transactions/{buy_tx}")
    assert after.status_code == 200
    assert after.json()["data"]["description"] != "改名"
    assert await _account_balance(client, account_uid) == balance_before


async def test_s130_11_create_or_patch_to_trade_type_returns_422(client: AsyncClient) -> None:
    await _register_and_login(client, "tx-s130-11b@example.com")
    account_uid = await _create_account(client)
    categories = await _list_category_uids(client)
    body = {
        "account_uid": account_uid,
        "category_uid": categories["餐飲"],
        "transaction_date": "2026-01-10T12:00:00+08:00",
        "description": "午餐",
        "amount": "10.00",
        "transaction_type": "expense",
        "payment_method": "現金",
    }
    created = await client.post("/api/v1/transactions", json=body)
    assert created.status_code == 201

    create_trade = await client.post(
        "/api/v1/transactions", json={**body, "transaction_type": "trade"}
    )
    patch_trade = await client.patch(
        f"/api/v1/transactions/{created.json()['data']['transaction_uid']}",
        json={"transaction_type": "trade"},
    )

    assert create_trade.status_code == 422
    assert patch_trade.status_code == 422
