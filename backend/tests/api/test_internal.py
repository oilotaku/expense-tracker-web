"""內部排程觸發 API（`POST /internal/recurring/run`）：獨立 secret 驗證，不走使用者 JWT。"""

from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.recurring_rule import RecurringIntervalUnit
from app.models.transaction import TransactionType
from app.repositories.account_repository import AccountRepository
from app.repositories.category_repository import CategoryRepository
from app.repositories.recurring_rule_repository import RecurringRuleRepository
from app.repositories.transaction_repository import TransactionRepository
from app.repositories.user_repository import UserRepository
from app.services import recurring_service
from app.utils.datetime import API_TZ, to_utc


async def test_run_recurring_without_secret_returns_401(client: AsyncClient) -> None:
    res = await client.post("/api/v1/internal/recurring/run")
    assert res.status_code == 401


async def test_run_recurring_with_wrong_secret_returns_401(client: AsyncClient) -> None:
    res = await client.post(
        "/api/v1/internal/recurring/run", headers={"X-Internal-Secret": "wrong-secret"}
    )
    assert res.status_code == 401


async def test_run_recurring_with_correct_secret_returns_200(client: AsyncClient) -> None:
    settings = get_settings()
    res = await client.post(
        "/api/v1/internal/recurring/run",
        headers={"X-Internal-Secret": settings.INTERNAL_TRIGGER_SECRET},
    )
    assert res.status_code == 200
    assert "generated" in res.json()["data"]


async def test_run_recurring_response_includes_dca_generated(client: AsyncClient) -> None:
    headers = {"X-Internal-Secret": get_settings().INTERNAL_TRIGGER_SECRET}
    res = await client.post("/api/v1/internal/recurring/run", headers=headers)

    assert res.status_code == 200
    assert "dca_generated" in res.json()["data"]


async def test_run_stock_close_without_secret_returns_401(client: AsyncClient) -> None:
    res = await client.post("/api/v1/internal/stock-close/run")
    assert res.status_code == 401


async def test_run_stock_close_returns_dca_count_without_running_fixed_recurring(
    client: AsyncClient, db: AsyncSession
) -> None:
    today = datetime.now(API_TZ).date()
    user = await UserRepository(db).create_user(
        "internal-stock-close@example.com", "dummy_hash", datetime.now(UTC)
    )
    account = await AccountRepository(db).create(
        user_uid=user.user_uid,
        name="現金",
        balance=Decimal(100),
        created_by=user.user_uid,
    )
    category = await CategoryRepository(db).create(user_uid=user.user_uid, name="日常")
    rule = await RecurringRuleRepository(db).create(
        user_uid=user.user_uid,
        account_uid=account.account_uid,
        category_uid=category.category_uid,
        description="固定支出",
        amount=Decimal(10),
        transaction_type=TransactionType.EXPENSE,
        payment_method="現金",
        interval_unit=RecurringIntervalUnit.MONTH,
        interval_count=1,
        anchor_date=today,
        created_by=user.user_uid,
    )
    rule.created_at = to_utc(datetime.combine(today - timedelta(days=1), time(12), tzinfo=API_TZ))
    await db.flush()
    headers = {"X-Internal-Secret": get_settings().INTERNAL_TRIGGER_SECRET}

    res = await client.post("/api/v1/internal/stock-close/run", headers=headers)

    assert res.status_code == 200
    assert res.json()["data"]["dca_generated"] == 0
    assert rule.last_generated_date is None
    assert await TransactionRepository(db).list_by_user_uid(user.user_uid) == ([], 0)


async def test_s120_01_s120_03_run_recurring_generates_each_weekly_due_date_once(
    client: AsyncClient, db: AsyncSession, monkeypatch: pytest.MonkeyPatch
) -> None:
    # 排程「現在」由測試控制（台北上午 10 點），不依賴真實時鐘（→ BE-088）
    clock = {"now": datetime(2026, 9, 7, 2, 0, tzinfo=UTC)}
    monkeypatch.setattr(recurring_service, "now_utc", lambda: clock["now"])

    user = await UserRepository(db).create_user("s120-api@example.com", "dummy_hash", clock["now"])
    account = await AccountRepository(db).create(
        user_uid=user.user_uid, name="現金", balance=Decimal("0.00"), created_by=user.user_uid
    )
    category = await CategoryRepository(db).create(user_uid=user.user_uid, name="測試訂閱服務")
    rule = await RecurringRuleRepository(db).create(
        user_uid=user.user_uid,
        account_uid=account.account_uid,
        category_uid=category.category_uid,
        description="每週訂閱",
        amount=Decimal("100.00"),
        transaction_type=TransactionType.EXPENSE,
        payment_method="信用卡",
        interval_unit=RecurringIntervalUnit.WEEK,
        interval_count=1,
        anchor_date=date(2026, 9, 7),  # 每週一
        created_by=user.user_uid,
    )
    rule.created_at = to_utc(datetime.combine(date(2026, 9, 1), time(12), tzinfo=API_TZ))
    await db.flush()

    headers = {"X-Internal-Secret": get_settings().INTERNAL_TRIGGER_SECRET}
    first = await client.post("/api/v1/internal/recurring/run", headers=headers)
    # S120-03：同一天再跑一次不重複
    rerun = await client.post("/api/v1/internal/recurring/run", headers=headers)
    # S120-01：同月第二個週一再產生一筆
    clock["now"] = datetime(2026, 9, 14, 2, 0, tzinfo=UTC)
    second_week = await client.post("/api/v1/internal/recurring/run", headers=headers)

    assert first.status_code == 200
    assert first.json()["data"]["generated"] >= 1
    assert rerun.status_code == 200
    assert rerun.json()["data"]["generated"] == 0
    assert second_week.status_code == 200
    assert second_week.json()["data"]["generated"] >= 1
    transactions, total = await TransactionRepository(db).list_by_user_uid(user.user_uid)
    assert total == 2
    assert sorted(t.transaction_date for t in transactions) == [
        to_utc(datetime.combine(date(2026, 9, 7), time.min, tzinfo=API_TZ)),
        to_utc(datetime.combine(date(2026, 9, 14), time.min, tzinfo=API_TZ)),
    ]
