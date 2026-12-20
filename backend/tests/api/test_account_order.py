"""v1.6.0 帳戶自訂順序（propose-v1.6.0 S160-01～09、S160-19；→ ADR-0011）。

新使用者註冊時 DB trigger 會種入「現金」「銀行」兩個預設帳戶（→ test_accounts.py），
所以每個情境先把預設帳戶刪掉，再依序建立「中信、台新、日幣、SmartMoney 歷史」。
"""

from httpx import AsyncClient

_PASSWORD = "correct horse battery"
_NAMES = ["中信", "台新", "日幣", "SmartMoney 歷史"]


async def _login(client: AsyncClient, email: str) -> None:
    payload = {"email": email, "password": _PASSWORD}
    await client.post("/api/v1/auth/register", json=payload)
    res = await client.post("/api/v1/auth/login", json=payload)
    assert res.status_code == 200


async def _create(client: AsyncClient, name: str, currency: str = "TWD") -> str:
    res = await client.post(
        "/api/v1/accounts",
        json={
            "name": name,
            "balance": "100.00",
            "color": "#8B6ED6",
            "icon": "bank",
            "currency": currency,
        },
    )
    assert res.status_code == 201
    return str(res.json()["data"]["account_uid"])


async def _setup(client: AsyncClient, email: str) -> dict[str, str]:
    await _login(client, email)
    for item in (await client.get("/api/v1/accounts")).json()["data"]["items"]:
        assert (await client.delete(f"/api/v1/accounts/{item['account_uid']}")).status_code == 200
    currencies = {"日幣": "JPY"}
    return {name: await _create(client, name, currencies.get(name, "TWD")) for name in _NAMES}


async def _names(client: AsyncClient) -> list[str]:
    res = await client.get("/api/v1/accounts")
    assert res.status_code == 200
    return [item["name"] for item in res.json()["data"]["items"]]


async def _reorder(client: AsyncClient, uids: list[str]) -> int:
    res = await client.put("/api/v1/accounts/order", json={"account_uids": uids})
    return res.status_code


async def test_s160_01_default_order_is_creation_order(client: AsyncClient) -> None:
    await _setup(client, "s160-01@example.com")
    assert await _names(client) == _NAMES


async def test_s160_02_new_account_goes_last(client: AsyncClient) -> None:
    uids = await _setup(client, "s160-02@example.com")
    order = ["台新", "中信", "日幣", "SmartMoney 歷史"]
    assert await _reorder(client, [uids[n] for n in order]) == 200
    await _create(client, "現金")
    assert await _names(client) == [*order, "現金"]


async def test_s160_03_delete_keeps_relative_order(client: AsyncClient) -> None:
    uids = await _setup(client, "s160-03@example.com")
    order = ["台新", "日幣", "中信", "SmartMoney 歷史"]
    assert await _reorder(client, [uids[n] for n in order]) == 200
    assert (await client.delete(f"/api/v1/accounts/{uids['日幣']}")).status_code == 200
    assert await _names(client) == ["台新", "中信", "SmartMoney 歷史"]


async def test_s160_05_reorder_success_returns_new_order(client: AsyncClient) -> None:
    uids = await _setup(client, "s160-05@example.com")
    order = ["台新", "中信", "日幣", "SmartMoney 歷史"]
    res = await client.put(
        "/api/v1/accounts/order", json={"account_uids": [uids[n] for n in order]}
    )
    assert res.status_code == 200
    body = res.json()["data"]
    assert [item["name"] for item in body["items"]] == order
    assert body["total"] == 4
    assert await _names(client) == order


async def test_s160_06_mismatched_list_is_rejected(client: AsyncClient) -> None:
    uids = await _setup(client, "s160-06@example.com")
    all_uids = [uids[n] for n in _NAMES]
    deleted = await _create(client, "已刪除")
    assert (await client.delete(f"/api/v1/accounts/{deleted}")).status_code == 200

    assert await _reorder(client, all_uids[:3]) == 422  # 少一個
    assert await _reorder(client, [*all_uids, deleted]) == 422  # 多一個（自己已刪除的）
    assert await _reorder(client, [all_uids[0], *all_uids[:3]]) == 422  # 重複
    assert await _reorder(client, []) == 422
    assert await _names(client) == _NAMES


async def test_s160_07_stale_list_after_new_account_is_rejected(client: AsyncClient) -> None:
    uids = await _setup(client, "s160-07@example.com")
    stale = [uids[n] for n in ["台新", "中信", "日幣", "SmartMoney 歷史"]]
    await _create(client, "現金")
    res = await client.put("/api/v1/accounts/order", json={"account_uids": stale})
    assert res.status_code == 422
    assert res.json()["success"] is False
    assert await _names(client) == [*_NAMES, "現金"]


async def test_s160_08_other_users_account_is_rejected(client: AsyncClient) -> None:
    b_uids = await _setup(client, "s160-08-b@example.com")
    a_uids = await _setup(client, "s160-08-a@example.com")
    mixed = [a_uids[n] for n in _NAMES[:3]] + [b_uids["中信"]]
    assert await _reorder(client, mixed) == 422
    assert await _names(client) == _NAMES
    await _login(client, "s160-08-b@example.com")
    assert await _names(client) == _NAMES


async def test_s160_09_reorder_does_not_affect_other_user(client: AsyncClient) -> None:
    await _setup(client, "s160-09-b@example.com")
    a_uids = await _setup(client, "s160-09-a@example.com")
    order = ["SmartMoney 歷史", "日幣", "台新", "中信"]
    assert await _reorder(client, [a_uids[n] for n in order]) == 200
    assert await _names(client) == order
    await _login(client, "s160-09-b@example.com")
    assert await _names(client) == _NAMES


async def test_s160_19_list_fields_backward_compatible(client: AsyncClient) -> None:
    await _setup(client, "s160-19@example.com")
    item = (await client.get("/api/v1/accounts")).json()["data"]["items"][0]
    for key, kind in {
        "account_uid": str,
        "name": str,
        "balance": str,
        "currency": str,
        "color": str,
        "icon": str,
    }.items():
        assert isinstance(item[key], kind), key


async def test_reorder_without_jwt_returns_401(client: AsyncClient) -> None:
    res = await client.put("/api/v1/accounts/order", json={"account_uids": []})
    assert res.status_code == 401
