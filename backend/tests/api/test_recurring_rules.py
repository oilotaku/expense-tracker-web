"""週期性交易規則 API：`interval_unit` / `interval_count` / `anchor_date`（design-spec §12.3）。"""

from datetime import date
from decimal import Decimal
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.recurring_rule import RecurringIntervalUnit, RecurringRule
from app.models.transaction import TransactionType
from app.models.user import User

_PASSWORD = "correct horse battery"


async def _register_and_login(client: AsyncClient, email: str) -> None:
    payload = {"email": email, "password": _PASSWORD}
    await client.post("/api/v1/auth/register", json=payload)
    res = await client.post("/api/v1/auth/login", json=payload)
    assert res.status_code == 200


async def _make_account_and_category(client: AsyncClient) -> tuple[str, str]:
    account_res = await client.post(
        "/api/v1/accounts",
        json={"name": "現金", "balance": "0.00", "color": "#8B6ED6", "icon": "wallet"},
    )
    category_res = await client.post(
        "/api/v1/categories",
        json={"name": "訂閱服務", "color": "#E8834B", "icon": "bell"},
    )
    return account_res.json()["data"]["account_uid"], category_res.json()["data"]["category_uid"]


async def test_create_recurring_rule_with_default_interval_fields(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-1@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "Netflix",
            "amount": "390.00",
            "transaction_type": "expense",
            "payment_method": "信用卡",
            "anchor_date": "2026-09-15",
        },
    )
    assert res.status_code == 201
    body = res.json()["data"]
    # 未帶 interval_unit/interval_count 時預設 month/1（既有月規則行為，→ design-spec §12.3）
    assert body["interval_unit"] == "month"
    assert body["interval_count"] == 1
    assert body["anchor_date"] == "2026-09-15"


async def test_create_recurring_rule_with_explicit_week_interval(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-2@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "健身房",
            "amount": "500.00",
            "transaction_type": "expense",
            "payment_method": "現金",
            "interval_unit": "week",
            "interval_count": 2,
            "anchor_date": "2026-09-01",
        },
    )
    assert res.status_code == 201
    body = res.json()["data"]
    assert body["interval_unit"] == "week"
    assert body["interval_count"] == 2
    assert body["anchor_date"] == "2026-09-01"


async def test_create_recurring_rule_interval_count_over_99_returns_422(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-3@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "測試",
            "amount": "100.00",
            "transaction_type": "expense",
            "payment_method": "現金",
            "interval_count": 100,
            "anchor_date": "2026-09-01",
        },
    )
    assert res.status_code == 422


async def test_create_recurring_rule_interval_count_zero_returns_422(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-4@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "測試",
            "amount": "100.00",
            "transaction_type": "expense",
            "payment_method": "現金",
            "interval_count": 0,
            "anchor_date": "2026-09-01",
        },
    )
    assert res.status_code == 422


async def test_update_recurring_rule_interval_fields(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-5@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    created = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "訂閱",
            "amount": "199.00",
            "transaction_type": "expense",
            "payment_method": "信用卡",
            "anchor_date": "2026-01-10",
        },
    )
    recurring_rule_uid = created.json()["data"]["recurring_rule_uid"]

    res = await client.patch(
        f"/api/v1/recurring-rules/{recurring_rule_uid}",
        json={"interval_unit": "year", "interval_count": 2, "anchor_date": "2026-03-01"},
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["interval_unit"] == "year"
    assert body["interval_count"] == 2
    assert body["anchor_date"] == "2026-03-01"


async def test_create_recurring_rule_with_blank_description_and_payment_method(
    client: AsyncClient,
) -> None:
    """task-035：description/payment_method 比照 task-028 的一次性交易慣例，留白也能送出。"""
    await _register_and_login(client, "recur-blank@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "",
            "amount": "100.00",
            "transaction_type": "expense",
            "payment_method": "",
            "anchor_date": "2026-09-15",
        },
    )
    assert res.status_code == 201
    data = res.json()["data"]
    assert data["description"] == ""
    assert data["payment_method"] == ""


async def test_update_recurring_rule_can_clear_description_and_payment_method(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-blank-update@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    created = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "訂閱",
            "amount": "199.00",
            "transaction_type": "expense",
            "payment_method": "信用卡",
            "anchor_date": "2026-01-10",
        },
    )
    recurring_rule_uid = created.json()["data"]["recurring_rule_uid"]

    res = await client.patch(
        f"/api/v1/recurring-rules/{recurring_rule_uid}",
        json={"description": "", "payment_method": ""},
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["description"] == ""
    assert body["payment_method"] == ""


async def test_list_recurring_rules_reflects_interval_fields(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-6@example.com")
    account_uid, category_uid = await _make_account_and_category(client)
    await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "水電費",
            "amount": "1200.00",
            "transaction_type": "expense",
            "payment_method": "轉帳",
            "interval_unit": "month",
            "interval_count": 1,
            "anchor_date": str(date(2026, 5, 31)),
        },
    )

    res = await client.get("/api/v1/recurring-rules")
    assert res.status_code == 200
    items = res.json()["data"]["items"]
    assert len(items) == 1
    assert items[0]["interval_unit"] == "month"
    assert items[0]["interval_count"] == 1
    assert items[0]["anchor_date"] == "2026-05-31"


async def _make_liability(client: AsyncClient, amount: str = "1000.00") -> str:
    res = await client.post(
        "/api/v1/liabilities", json={"name": "測試負債", "amount": amount, "interest_rate": None}
    )
    return res.json()["data"]["liability_uid"]


async def test_create_recurring_rule_with_liability_uid(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-liability-1@example.com")
    account_uid, category_uid = await _make_account_and_category(client)
    liability_uid = await _make_liability(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "房貸還款",
            "amount": "10000.00",
            "transaction_type": "expense",
            "payment_method": "轉帳",
            "anchor_date": "2026-09-15",
            "liability_uid": liability_uid,
        },
    )
    assert res.status_code == 201
    assert res.json()["data"]["liability_uid"] == liability_uid


async def test_create_recurring_rule_with_liability_uid_requires_expense(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-liability-2@example.com")
    account_uid, category_uid = await _make_account_and_category(client)
    liability_uid = await _make_liability(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "錯誤示範",
            "amount": "100.00",
            "transaction_type": "income",
            "payment_method": "轉帳",
            "anchor_date": "2026-09-15",
            "liability_uid": liability_uid,
        },
    )
    assert res.status_code == 422


async def test_create_recurring_rule_with_others_liability_uid_returns_404(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-liability-owner@example.com")
    other_liability_uid = await _make_liability(client)

    await _register_and_login(client, "recur-liability-attacker@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "測試",
            "amount": "100.00",
            "transaction_type": "expense",
            "payment_method": "轉帳",
            "anchor_date": "2026-09-15",
            "liability_uid": other_liability_uid,
        },
    )
    assert res.status_code == 404


async def test_deleting_liability_soft_deletes_its_recurring_rule(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-liability-3@example.com")
    account_uid, category_uid = await _make_account_and_category(client)
    liability_uid = await _make_liability(client)

    created = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "房貸還款",
            "amount": "10000.00",
            "transaction_type": "expense",
            "payment_method": "轉帳",
            "anchor_date": "2026-09-15",
            "liability_uid": liability_uid,
        },
    )
    recurring_rule_uid = created.json()["data"]["recurring_rule_uid"]

    delete_res = await client.delete(f"/api/v1/liabilities/{liability_uid}")
    assert delete_res.status_code == 200

    get_res = await client.get(f"/api/v1/recurring-rules/{recurring_rule_uid}")
    assert get_res.status_code == 404


async def test_new_rule_defaults_to_active(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-active-1@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "訂閱",
            "amount": "199.00",
            "transaction_type": "expense",
            "payment_method": "信用卡",
            "anchor_date": "2026-09-01",
        },
    )
    assert res.json()["data"]["is_active"] is True


async def test_pause_and_resume_rule_via_patch(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-active-2@example.com")
    account_uid, category_uid = await _make_account_and_category(client)

    created = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "訂閱",
            "amount": "199.00",
            "transaction_type": "expense",
            "payment_method": "信用卡",
            "anchor_date": "2026-09-01",
        },
    )
    recurring_rule_uid = created.json()["data"]["recurring_rule_uid"]

    pause_res = await client.patch(
        f"/api/v1/recurring-rules/{recurring_rule_uid}", json={"is_active": False}
    )
    assert pause_res.status_code == 200
    assert pause_res.json()["data"]["is_active"] is False

    resume_res = await client.patch(
        f"/api/v1/recurring-rules/{recurring_rule_uid}", json={"is_active": True}
    )
    assert resume_res.status_code == 200
    assert resume_res.json()["data"]["is_active"] is True


async def test_deleting_account_pauses_its_recurring_rules(client: AsyncClient) -> None:
    await _register_and_login(client, "recur-del-acct@example.com")
    account_uid, category_uid = await _make_account_and_category(client)
    other_res = await client.post(
        "/api/v1/accounts",
        json={"name": "其他", "balance": "0.00", "color": "#8B6ED6", "icon": "wallet"},
    )
    other_account_uid = other_res.json()["data"]["account_uid"]

    rule_uids = {}
    for acct in (account_uid, other_account_uid):
        res = await client.post(
            "/api/v1/recurring-rules",
            json={
                "account_uid": acct,
                "category_uid": category_uid,
                "description": "月票",
                "amount": "1200.00",
                "transaction_type": "expense",
                "payment_method": "信用卡",
                "anchor_date": "2026-10-01",
            },
        )
        assert res.status_code == 201
        rule_uids[acct] = res.json()["data"]["recurring_rule_uid"]

    del_res = await client.delete(f"/api/v1/accounts/{account_uid}")
    assert del_res.status_code == 200

    list_res = await client.get("/api/v1/recurring-rules")
    items = {item["recurring_rule_uid"]: item for item in list_res.json()["data"]["items"]}
    # 規則保留但暫停，使用者改選帳戶後可重新啟用；其他帳戶的規則不受影響
    assert items[rule_uids[account_uid]]["is_active"] is False
    assert items[rule_uids[other_account_uid]]["is_active"] is True


async def test_create_liability_rule_without_category_and_payment_uses_other(
    client: AsyncClient,
) -> None:
    """S-REPAY-06：定期還款規則不選分類、不填支付方式 → 記到「其他」、支付方式留空。"""
    await _register_and_login(client, "recur-liability-nocat@example.com")
    account_uid, _category_uid = await _make_account_and_category(client)
    liability_uid = await _make_liability(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "description": "房貸 定期還款",
            "amount": "10000.00",
            "transaction_type": "expense",
            "anchor_date": "2026-12-15",
            "liability_uid": liability_uid,
        },
    )
    assert res.status_code == 201, res.text
    categories = (await client.get("/api/v1/categories")).json()["data"]["items"]
    other_uid = next(c["category_uid"] for c in categories if c["name"] == "其他")
    assert res.json()["data"]["category_uid"] == other_uid
    assert res.json()["data"]["payment_method"] == ""


async def test_create_non_liability_rule_without_category_returns_422(
    client: AsyncClient,
) -> None:
    """分類選填只放寬給負債定期還款；一般週期規則仍必填。"""
    await _register_and_login(client, "recur-nocat-plain@example.com")
    account_uid, _category_uid = await _make_account_and_category(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "description": "房租",
            "amount": "10000.00",
            "transaction_type": "expense",
            "payment_method": "轉帳",
            "anchor_date": "2026-12-15",
        },
    )
    assert res.status_code == 422


async def _make_usd_account(client: AsyncClient) -> str:
    res = await client.post(
        "/api/v1/accounts",
        json={
            "name": "美金帳戶",
            "balance": "0.00",
            "color": "#8B6ED6",
            "icon": "wallet",
            "currency": "USD",
        },
    )
    assert res.status_code == 201
    return str(res.json()["data"]["account_uid"])


async def test_create_liability_rule_with_foreign_currency_account_returns_422(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-liability-fx-1@example.com")
    usd_account_uid = await _make_usd_account(client)
    liability_uid = await _make_liability(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": usd_account_uid,
            "description": "美金還款",
            "amount": "100.00",
            "transaction_type": "expense",
            "anchor_date": "2026-09-15",
            "liability_uid": liability_uid,
        },
    )
    assert res.status_code == 422
    assert "新台幣" in res.json()["detail"]
    assert (await client.get("/api/v1/recurring-rules")).json()["data"]["items"] == []


async def test_update_liability_rule_to_foreign_currency_account_returns_422(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-liability-fx-2@example.com")
    twd_account_uid, category_uid = await _make_account_and_category(client)
    usd_account_uid = await _make_usd_account(client)
    liability_uid = await _make_liability(client)
    created = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": twd_account_uid,
            "category_uid": category_uid,
            "description": "還款",
            "amount": "100.00",
            "transaction_type": "expense",
            "anchor_date": "2026-09-15",
            "liability_uid": liability_uid,
        },
    )
    assert created.status_code == 201
    rule_uid = created.json()["data"]["recurring_rule_uid"]

    res = await client.patch(
        f"/api/v1/recurring-rules/{rule_uid}", json={"account_uid": usd_account_uid}
    )
    assert res.status_code == 422
    rule = (await client.get(f"/api/v1/recurring-rules/{rule_uid}")).json()["data"]
    assert rule["account_uid"] == twd_account_uid


async def test_legacy_liability_rule_on_foreign_currency_account_can_be_paused(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "recur-liability-fx-legacy@example.com")
    twd_account_uid, category_uid = await _make_account_and_category(client)
    usd_account_uid = await _make_usd_account(client)
    liability_uid = await _make_liability(client)
    created = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": twd_account_uid,
            "category_uid": category_uid,
            "description": "還款",
            "amount": "100.00",
            "transaction_type": "expense",
            "anchor_date": "2026-09-15",
            "liability_uid": liability_uid,
        },
    )
    rule_uid = created.json()["data"]["recurring_rule_uid"]
    # 模擬擋下外幣帳戶之前就已存在的錯配規則（API 現在建不出來）
    await db.execute(
        update(RecurringRule)
        .where(RecurringRule.recurring_rule_uid == UUID(rule_uid))
        .values(account_uid=UUID(usd_account_uid))
    )
    await db.flush()

    res = await client.patch(f"/api/v1/recurring-rules/{rule_uid}", json={"is_active": False})

    assert res.status_code == 200
    assert res.json()["data"]["is_active"] is False


async def test_legacy_fx_liability_rule_can_change_amount_with_same_account(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "recur-liability-fx-legacy-2@example.com")
    twd_account_uid, category_uid = await _make_account_and_category(client)
    usd_account_uid = await _make_usd_account(client)
    liability_uid = await _make_liability(client)
    created = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": twd_account_uid,
            "category_uid": category_uid,
            "description": "還款",
            "amount": "100.00",
            "transaction_type": "expense",
            "anchor_date": "2026-09-15",
            "liability_uid": liability_uid,
        },
    )
    rule_uid = created.json()["data"]["recurring_rule_uid"]
    await db.execute(
        update(RecurringRule)
        .where(RecurringRule.recurring_rule_uid == UUID(rule_uid))
        .values(account_uid=UUID(usd_account_uid))
    )
    await db.flush()

    # 編輯表單一律送出全部欄位：帳戶與負債帶的是原值，只有金額變了
    res = await client.patch(
        f"/api/v1/recurring-rules/{rule_uid}",
        json={"account_uid": usd_account_uid, "liability_uid": liability_uid, "amount": "50.00"},
    )

    assert res.status_code == 200
    assert res.json()["data"]["amount"] == "50.00"


async def test_create_non_liability_rule_with_foreign_currency_account_is_allowed(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-fx-no-liability@example.com")
    _twd_account_uid, category_uid = await _make_account_and_category(client)
    usd_account_uid = await _make_usd_account(client)

    res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": usd_account_uid,
            "category_uid": category_uid,
            "description": "美金訂閱",
            "amount": "10.00",
            "transaction_type": "expense",
            "anchor_date": "2026-09-15",
        },
    )
    assert res.status_code == 201


async def test_s130_12_create_recurring_rule_with_trade_type_returns_422(
    client: AsyncClient,
) -> None:
    await _register_and_login(client, "recur-s130-12@example.com")
    account_uid, category_uid = await _make_account_and_category(client)
    body = {
        "account_uid": account_uid,
        "category_uid": category_uid,
        "description": "不能週期買股",
        "amount": "390.00",
        "transaction_type": "trade",
        "payment_method": "信用卡",
        "anchor_date": "2026-09-15",
    }

    create_res = await client.post("/api/v1/recurring-rules", json=body)
    assert create_res.status_code == 422

    ok = await client.post("/api/v1/recurring-rules", json={**body, "transaction_type": "expense"})
    assert ok.status_code == 201
    rule_uid = ok.json()["data"]["recurring_rule_uid"]
    patch_res = await client.patch(
        f"/api/v1/recurring-rules/{rule_uid}", json={"transaction_type": "trade"}
    )
    assert patch_res.status_code == 422


async def test_s150_24_recurring_rule_list_excludes_dca_and_keeps_legacy_fields(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "recur-s150-24@example.com")
    account_uid, category_uid = await _make_account_and_category(client)
    user_uid = (
        await db.execute(select(User.user_uid).where(User.email == "recur-s150-24@example.com"))
    ).scalar_one()
    fixed_res = await client.post(
        "/api/v1/recurring-rules",
        json={
            "account_uid": account_uid,
            "category_uid": category_uid,
            "description": "測試支出",
            "amount": "300.00",
            "transaction_type": "expense",
            "payment_method": "現金",
            "anchor_date": "2027-01-05",
        },
    )
    assert fixed_res.status_code == 201
    dca_rule = RecurringRule(
        user_uid=user_uid,
        account_uid=UUID(account_uid),
        category_uid=None,
        description="定期定額 0056",
        amount=Decimal("3000.00"),
        transaction_type=TransactionType.TRADE,
        payment_method="",
        interval_unit=RecurringIntervalUnit.MONTH,
        interval_count=1,
        anchor_date=date(2027, 1, 5),
        asset_name="0056",
        days_of_month=[5, 15, 25],
        fee=Decimal("1.00"),
        created_by=user_uid,
        updated_by=user_uid,
    )
    db.add(dca_rule)
    await db.flush()

    response = await client.get("/api/v1/recurring-rules")

    assert response.status_code == 200
    items = response.json()["data"]["items"]
    assert len(items) == 1
    assert items[0] == fixed_res.json()["data"]
    assert set(items[0]) == {
        "recurring_rule_uid",
        "account_uid",
        "category_uid",
        "description",
        "amount",
        "transaction_type",
        "payment_method",
        "interval_unit",
        "interval_count",
        "anchor_date",
        "last_generated_year_month",
        "liability_uid",
        "is_active",
    }


async def test_s150_24_dca_rule_single_get_patch_and_delete_return_404_without_changes(
    client: AsyncClient, db: AsyncSession
) -> None:
    await _register_and_login(client, "recur-s150-single@example.com")
    account_uid, _category_uid = await _make_account_and_category(client)
    user_uid = (
        await db.execute(select(User.user_uid).where(User.email == "recur-s150-single@example.com"))
    ).scalar_one()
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
        anchor_date=date(2027, 1, 5),
        asset_name="0056",
        days_of_month=[5, 15, 25],
        fee=Decimal("1.00"),
        created_by=user_uid,
        updated_by=user_uid,
    )
    db.add(rule)
    await db.flush()

    get_res = await client.get(f"/api/v1/recurring-rules/{rule.recurring_rule_uid}")
    patch_res = await client.patch(
        f"/api/v1/recurring-rules/{rule.recurring_rule_uid}", json={"description": "修改"}
    )
    delete_res = await client.delete(f"/api/v1/recurring-rules/{rule.recurring_rule_uid}")

    assert get_res.status_code == 404
    assert patch_res.status_code == 404
    assert delete_res.status_code == 404
    await db.refresh(rule)
    assert rule.description == "定期定額 0056"
    assert rule.is_deleted is False
