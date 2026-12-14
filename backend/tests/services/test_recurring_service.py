"""RecurringService：`anchor_date` + `interval_unit` + `interval_count` 算出下一次執行日
（design-spec §12.3），含月底夾日、閏年夾日與冪等（同規則同月重複觸發不重複產生）。

不打 HTTP，直接用 `db` fixture（真實 PostgreSQL，測試結束 rollback）與各 repository 建立資料
（→ BE-080/081，見 `tests/conftest.py`）。
"""

import importlib.util
import logging
from calendar import isleap
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from pathlib import Path
from types import ModuleType
from uuid import UUID

import pytest
from sqlalchemy import bindparam, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models.recurring_rule import RecurringIntervalUnit, RecurringRule
from app.models.transaction import TransactionType
from app.repositories.account_repository import AccountRepository
from app.repositories.category_repository import CategoryRepository
from app.repositories.liability_repository import LiabilityRepository
from app.repositories.recurring_rule_repository import RecurringRuleRepository
from app.repositories.transaction_repository import TransactionRepository
from app.repositories.user_repository import UserRepository
from app.services.recurring_service import RecurringService, clamp_day_of_month, is_due
from app.utils.datetime import API_TZ, to_api_tz, to_utc


async def _make_user(db: AsyncSession, email: str) -> UUID:
    user = await UserRepository(db).create_user(email, "dummy_hash", date.today())  # type: ignore[arg-type]
    return user.user_uid


async def _make_account(db: AsyncSession, user_uid: UUID, currency: str | None = None) -> UUID:
    account = await AccountRepository(db).create(
        user_uid=user_uid,
        name="現金",
        balance=Decimal("0.00"),
        created_by=user_uid,
        currency=currency,
    )
    return account.account_uid


async def _make_category(db: AsyncSession, user_uid: UUID) -> UUID:
    # 名稱刻意避開系統預設種子清單（含「訂閱」，→ design-spec §8），避免與使用者建立時
    # 由 trg_users_seed_default_categories 自動種好的同名分類撞 unique constraint。
    category = await CategoryRepository(db).create(user_uid=user_uid, name="測試訂閱服務")
    return category.category_uid


async def _make_rule(
    db: AsyncSession,
    *,
    user_uid: UUID,
    account_uid: UUID,
    category_uid: UUID,
    anchor_date: date | None = None,
    day_of_month: int | None = None,
    interval_unit: RecurringIntervalUnit = RecurringIntervalUnit.MONTH,
    interval_count: int = 1,
    amount: Decimal = Decimal("100.00"),
    liability_uid: UUID | None = None,
    created_on: date | None = None,
    last_generated_date: date | None = None,
) -> UUID:
    """`day_of_month` 為既有測試的相容捷徑：換算成 2020-01-<day> 的 `anchor_date`（早於所有測試
    的 `as_of`），`month`/1 的到期判斷只看日部分，故不影響既有案例的既有行為。

    `created_on`：規則建立日（`API_TZ` 日曆日）。服務層在 `last_generated_date` 為 NULL 時，起算日
    是建立日的**隔天**（建立當天不產生）；測試的 `as_of` 是過去日期，不指定就會以 DB `now()`
    （真實今天）為建立日，什麼都不產生。要讓第一次執行當天就產生，`created_on` 須早於該日。
    `last_generated_date`：模擬已產生過到期日（或上線回填值）的規則。
    """
    resolved_anchor = anchor_date if anchor_date is not None else date(2020, 1, day_of_month or 1)
    rule = await RecurringRuleRepository(db).create(
        user_uid=user_uid,
        account_uid=account_uid,
        category_uid=category_uid,
        description="週期性支出",
        amount=amount,
        transaction_type=TransactionType.EXPENSE,
        payment_method="信用卡",
        interval_unit=interval_unit,
        interval_count=interval_count,
        anchor_date=resolved_anchor,
        created_by=user_uid,
        liability_uid=liability_uid,
    )
    if created_on is not None:
        rule.created_at = to_utc(datetime.combine(created_on, time(12), tzinfo=API_TZ))
    if last_generated_date is not None:
        rule.last_generated_date = last_generated_date
    await db.flush()
    return rule.recurring_rule_uid


async def _make_liability(db: AsyncSession, user_uid: UUID, amount: Decimal) -> UUID:
    liability = await LiabilityRepository(db).create(
        user_uid=user_uid, name="測試負債", amount=amount, interest_rate=None, created_by=user_uid
    )
    return liability.liability_uid


async def test_s150_24_dca_rule_is_excluded_from_recurring_transaction_generation(
    db: AsyncSession,
) -> None:
    user_uid = await _make_user(db, "s150-dca-service@example.com")
    account_uid = await _make_account(db, user_uid)
    rule = RecurringRule(
        user_uid=user_uid,
        account_uid=account_uid,
        category_uid=None,
        description="定期定額 0056",
        amount=Decimal("3000.00"),
        transaction_type=TransactionType.TRADE,
        payment_method="",
        interval_unit=RecurringIntervalUnit.MONTH,
        interval_count=1,
        anchor_date=date(2027, 1, 5),
        last_generated_date=date(2027, 1, 4),
        asset_name="0056",
        days_of_month=[5, 15, 25],
        fee=Decimal("1.00"),
        created_by=user_uid,
        updated_by=user_uid,
    )
    db.add(rule)
    await db.flush()

    generated = await RecurringService(db).generate_due_transactions(as_of=date(2027, 1, 5))

    assert generated == []
    assert rule.last_generated_date == date(2027, 1, 4)


class TestClampDayOfMonth:
    def test_day_within_month_is_unchanged(self) -> None:
        assert clamp_day_of_month(2026, 1, 15) == 15

    def test_day_31_in_30_day_month_clamps_to_30(self) -> None:
        assert clamp_day_of_month(2026, 4, 31) == 30

    def test_day_31_in_february_clamps_to_28_or_29_by_leap_year(self) -> None:
        # 2026 非閏年 → 28；2028 閏年 → 29（斷言依 calendar.isleap 動態算，不寫死年份判斷）
        for year in (2026, 2027, 2028, 2029, 2000, 2100):
            expected = 29 if isleap(year) else 28
            assert clamp_day_of_month(year, 2, 31) == expected


def _rule(
    *,
    anchor_date: date,
    interval_unit: RecurringIntervalUnit = RecurringIntervalUnit.MONTH,
    interval_count: int = 1,
) -> RecurringRule:
    return RecurringRule(
        anchor_date=anchor_date, interval_unit=interval_unit, interval_count=interval_count
    )


class TestIsDue:
    def test_week_unit_fires_every_n_weeks_on_same_weekday(self) -> None:
        rule = _rule(
            anchor_date=date(2026, 9, 1),  # 週二
            interval_unit=RecurringIntervalUnit.WEEK,
            interval_count=2,
        )
        assert is_due(rule, date(2026, 9, 1)) is True
        # 隔一週（interval_count=2 代表每 2 週）不到期
        assert is_due(rule, date(2026, 9, 8)) is False
        # 隔兩週到期
        assert is_due(rule, date(2026, 9, 15)) is True
        # 同週但非同一星期幾不到期
        assert is_due(rule, date(2026, 9, 16)) is False
        # 錨定日之前一律不到期
        assert is_due(rule, date(2026, 8, 25)) is False

    def test_month_unit_interval_count_greater_than_one(self) -> None:
        rule = _rule(anchor_date=date(2026, 1, 15), interval_count=3)
        assert is_due(rule, date(2026, 1, 15)) is True
        assert is_due(rule, date(2026, 2, 15)) is False
        assert is_due(rule, date(2026, 3, 15)) is False
        assert is_due(rule, date(2026, 4, 15)) is True

    def test_year_unit_fires_on_same_month_day_every_n_years(self) -> None:
        rule = _rule(
            anchor_date=date(2026, 3, 10),
            interval_unit=RecurringIntervalUnit.YEAR,
            interval_count=2,
        )
        assert is_due(rule, date(2026, 3, 10)) is True
        assert is_due(rule, date(2027, 3, 10)) is False
        assert is_due(rule, date(2028, 3, 10)) is True

    @pytest.mark.parametrize("year,expected_day", [(2026, 28), (2028, 29)])
    def test_year_unit_leap_day_anchor_clamps_to_feb_28_on_non_leap_year(
        self, year: int, expected_day: int
    ) -> None:
        # 錨定日 2024/2/29（閏年）；之後每年比對是否夾到 2/28（非閏年）或維持 2/29（閏年）
        rule = _rule(anchor_date=date(2024, 2, 29), interval_unit=RecurringIntervalUnit.YEAR)
        assert is_due(rule, date(year, 2, expected_day)) is True


class TestGenerateDueTransactions:
    async def test_generates_transaction_when_day_matches(self, db: AsyncSession) -> None:
        user_uid = await _make_user(db, "recurring-1@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=15,
            created_on=date(2026, 9, 14),
            amount=Decimal("299.00"),
        )

        service = RecurringService(db)
        generated = await service.generate_due_transactions(as_of=date(2026, 9, 15))

        assert len(generated) == 1
        assert generated[0].amount == Decimal("299.00")
        assert generated[0].transaction_type == TransactionType.EXPENSE
        assert generated[0].user_uid == user_uid

        transactions, total = await TransactionRepository(db).list_by_user_uid(user_uid)
        assert total == 1
        assert transactions[0].transaction_uid == generated[0].transaction_uid

    async def test_skips_when_day_not_due_yet(self, db: AsyncSession) -> None:
        user_uid = await _make_user(db, "recurring-2@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=20,
            created_on=date(2026, 9, 14),
        )

        service = RecurringService(db)
        generated = await service.generate_due_transactions(as_of=date(2026, 9, 15))

        assert generated == []
        _, total = await TransactionRepository(db).list_by_user_uid(user_uid)
        assert total == 0

    async def test_triggering_twice_in_same_month_is_idempotent(self, db: AsyncSession) -> None:
        user_uid = await _make_user(db, "recurring-3@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=10,
            created_on=date(2026, 9, 9),
        )

        service = RecurringService(db)
        first = await service.generate_due_transactions(as_of=date(2026, 9, 10))
        # 模擬服務啟動 / 每日排程重疊：同一天（同一年月）再觸發一次
        second = await service.generate_due_transactions(as_of=date(2026, 9, 10))
        # 同月晚幾天再檢查一次也不該重複產生
        third = await service.generate_due_transactions(as_of=date(2026, 9, 28))

        assert len(first) == 1
        assert second == []
        assert third == []
        _, total = await TransactionRepository(db).list_by_user_uid(user_uid)
        assert total == 1

    async def test_next_month_after_previous_generation_produces_new_transaction(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "recurring-4@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=5,
            created_on=date(2026, 9, 4),
        )

        service = RecurringService(db)
        await service.generate_due_transactions(as_of=date(2026, 9, 5))
        second_month = await service.generate_due_transactions(as_of=date(2026, 10, 5))

        assert len(second_month) == 1
        _, total = await TransactionRepository(db).list_by_user_uid(user_uid)
        assert total == 2

    @pytest.mark.parametrize("year,expected_day", [(2026, 28), (2028, 29)])
    async def test_day_31_rule_generates_on_last_day_of_february(
        self, db: AsyncSession, year: int, expected_day: int
    ) -> None:
        user_uid = await _make_user(db, f"recurring-feb-{year}@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=31,
            created_on=date(year, 2, expected_day - 2),
        )

        service = RecurringService(db)
        # 月底前一天（clamp 前）尚未到期
        not_due = await service.generate_due_transactions(as_of=date(year, 2, expected_day - 1))
        assert not_due == []

        generated = await service.generate_due_transactions(as_of=date(year, 2, expected_day))
        assert len(generated) == 1

        _, total = await TransactionRepository(db).list_by_user_uid(user_uid)
        assert total == 1

    async def test_interval_count_greater_than_one_skips_off_cycle_months(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "recurring-interval@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 15),
            created_on=date(2026, 2, 14),
            interval_unit=RecurringIntervalUnit.MONTH,
            interval_count=3,
        )

        service = RecurringService(db)
        off_cycle = await service.generate_due_transactions(as_of=date(2026, 2, 15))
        on_cycle = await service.generate_due_transactions(as_of=date(2026, 4, 15))

        assert off_cycle == []
        assert len(on_cycle) == 1


class TestGenerateDueTransactionsWithLiability:
    async def test_partial_repayment_decreases_liability_and_keeps_rule_active(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "recurring-liability-1@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        liability_uid = await _make_liability(db, user_uid, Decimal("1000.00"))
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=15,
            created_on=date(2026, 9, 14),
            amount=Decimal("300.00"),
            liability_uid=liability_uid,
        )

        service = RecurringService(db)
        generated = await service.generate_due_transactions(as_of=date(2026, 9, 15))

        assert len(generated) == 1
        assert generated[0].amount == Decimal("300.00")

        liability = await LiabilityRepository(db).find_by_liability_uid(liability_uid, user_uid)
        assert liability is not None
        assert liability.amount == Decimal("700.00")

        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        assert rule.is_deleted is False

    async def test_final_payment_pays_off_liability_and_deactivates_rule(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "recurring-liability-2@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        # 規則金額（500）大於負債剩餘（300）：模擬使用者中途手動額外還款過，最後一期應對齊剩餘餘額
        liability_uid = await _make_liability(db, user_uid, Decimal("300.00"))
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=15,
            created_on=date(2026, 9, 14),
            amount=Decimal("500.00"),
            liability_uid=liability_uid,
        )

        service = RecurringService(db)
        generated = await service.generate_due_transactions(as_of=date(2026, 9, 15))

        assert len(generated) == 1
        # 實際入帳金額對齊剩餘負債（300），不是規則設定的 500
        assert generated[0].amount == Decimal("300.00")

        # S-REPAY-04：還清後負債保留、金額 0（顯示「已還清」），不再軟刪
        liability = await LiabilityRepository(db).find_by_liability_uid(liability_uid, user_uid)
        assert liability is not None
        assert liability.amount == Decimal("0.00")

        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is None  # 已軟刪（避免還清後繼續嘗試產生）

    async def test_rule_on_paid_off_liability_generates_nothing_and_is_deactivated(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "recurring-liability-paidoff@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        liability_uid = await _make_liability(db, user_uid, Decimal("300.00"))
        liability = await LiabilityRepository(db).find_by_liability_uid(liability_uid, user_uid)
        assert liability is not None
        liability.amount = Decimal("0.00")
        await db.flush()
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=15,
            created_on=date(2026, 9, 14),
            amount=Decimal("500.00"),
            liability_uid=liability_uid,
        )

        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 9, 15))

        assert generated == []
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is None

    async def test_orphaned_rule_after_manual_liability_deletion_is_deactivated(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "recurring-liability-3@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        liability_uid = await _make_liability(db, user_uid, Decimal("1000.00"))
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=15,
            created_on=date(2026, 9, 14),
            amount=Decimal("300.00"),
            liability_uid=liability_uid,
        )
        # 繞過 API 層的連動軟刪，模擬規則在負債已消失後仍存在的邊界情況
        await LiabilityRepository(db).soft_delete(liability_uid, user_uid)

        service = RecurringService(db)
        await service.generate_due_transactions(as_of=date(2026, 9, 15))

        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is None  # 已軟刪，不會繼續每期嘗試產生

    async def test_liability_rule_on_foreign_currency_account_is_skipped_with_warning(
        self, db: AsyncSession, caplog: pytest.LogCaptureFixture
    ) -> None:
        user_uid = await _make_user(db, "recurring-liability-fx@example.com")
        account_uid = await _make_account(db, user_uid, currency="USD")
        category_uid = await _make_category(db, user_uid)
        liability_uid = await _make_liability(db, user_uid, Decimal("1000.00"))
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=15,
            created_on=date(2026, 9, 14),
            amount=Decimal("300.00"),
            liability_uid=liability_uid,
        )

        with caplog.at_level(logging.WARNING, logger="app.services.recurring_service"):
            generated = await RecurringService(db).generate_due_transactions(
                as_of=date(2026, 9, 15)
            )

        assert generated == []
        assert any(r.levelno == logging.WARNING for r in caplog.records)
        liability = await LiabilityRepository(db).find_by_liability_uid(liability_uid, user_uid)
        assert liability is not None
        assert liability.amount == Decimal("1000.00")
        account = await AccountRepository(db).find_by_account_uid(account_uid, user_uid)
        assert account is not None
        assert account.balance == Decimal("0.00")
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        assert rule.last_generated_year_month is None
        assert rule.last_generated_date is None


class TestGenerateDueTransactionsSkipsInactiveRules:
    async def test_paused_rule_is_skipped_even_when_due(self, db: AsyncSession) -> None:
        user_uid = await _make_user(db, "recurring-paused@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            day_of_month=15,
            created_on=date(2026, 9, 14),
        )
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        await RecurringRuleRepository(db).update_fields(
            rule,
            account_uid=None,
            category_uid=None,
            description=None,
            amount=None,
            transaction_type=None,
            payment_method=None,
            interval_unit=None,
            interval_count=None,
            anchor_date=None,
            updated_by=user_uid,
            is_active=False,
        )

        service = RecurringService(db)
        generated = await service.generate_due_transactions(as_of=date(2026, 9, 15))

        assert generated == []
        _, total = await TransactionRepository(db).list_by_user_uid(user_uid)
        assert total == 0


class TestDeletedAccount:
    async def test_skips_rule_bound_to_soft_deleted_account(self, db: AsyncSession) -> None:
        # 2026-10-01 實際事故：帳戶已刪除，規則仍把交易記進使用者看不到的帳戶
        user_uid = await _make_user(db, "recurring-deleted-acct@example.com")
        deleted_account = await _make_account(db, user_uid)
        live_account = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=deleted_account,
            category_uid=category_uid,
            day_of_month=1,
            created_on=date(2026, 9, 30),
        )
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=live_account,
            category_uid=category_uid,
            day_of_month=1,
            created_on=date(2026, 9, 30),
        )
        assert await AccountRepository(db).soft_delete(deleted_account, user_uid)

        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 10, 1))

        assert [t.account_uid for t in generated] == [live_account]


async def _transaction_dates(db: AsyncSession, user_uid: UUID) -> list[date]:
    """該使用者所有交易的日期（`API_TZ` 日曆日，由舊到新）。"""
    transactions, _ = await TransactionRepository(db).list_by_user_uid(user_uid, limit=100)
    return sorted(to_api_tz(t.transaction_date).date() for t in transactions)


async def _set_active(
    db: AsyncSession, rule_uid: UUID, user_uid: UUID, *, is_active: bool, today: date
) -> RecurringRule:
    repo = RecurringRuleRepository(db)
    rule = await repo.find_by_recurring_rule_uid(rule_uid, user_uid)
    assert rule is not None
    return await repo.update_fields(
        rule,
        account_uid=None,
        category_uid=None,
        description=None,
        amount=None,
        transaction_type=None,
        payment_method=None,
        interval_unit=None,
        interval_count=None,
        anchor_date=None,
        updated_by=user_uid,
        is_active=is_active,
        today=today,
    )


class TestDateBasedIdempotency:
    """v1.2.0：冪等改為「同一規則同一到期日」粒度，漏跑的到期日補產生（最多往回 31 天）。"""

    async def test_s120_01_weekly_rule_generates_on_second_due_date_in_same_month(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "s120-01@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 9, 7),  # 週一
            interval_unit=RecurringIntervalUnit.WEEK,
            created_on=date(2026, 9, 6),
        )

        service = RecurringService(db)
        first = await service.generate_due_transactions(as_of=date(2026, 9, 7))
        second = await service.generate_due_transactions(as_of=date(2026, 9, 14))

        assert len(first) == 1
        assert len(second) == 1
        assert to_api_tz(second[0].transaction_date).date() == date(2026, 9, 14)
        assert await _transaction_dates(db, user_uid) == [date(2026, 9, 7), date(2026, 9, 14)]

    async def test_s120_02_missed_due_date_is_backfilled_with_due_date_as_transaction_date(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "s120-02@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 5),
            created_on=date(2025, 12, 31),
            last_generated_date=date(2026, 8, 5),
        )

        # 9/5～9/7 排程都沒跑，9/8 才跑
        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 9, 8))

        assert len(generated) == 1
        assert to_api_tz(generated[0].transaction_date).date() == date(2026, 9, 5)
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        assert rule.last_generated_date == date(2026, 9, 5)
        assert rule.last_generated_year_month == "2026-09"

    async def test_s120_03_rerun_on_same_day_does_not_duplicate(self, db: AsyncSession) -> None:
        user_uid = await _make_user(db, "s120-03@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 9, 7),
            interval_unit=RecurringIntervalUnit.WEEK,
            created_on=date(2026, 9, 13),
        )

        service = RecurringService(db)
        first = await service.generate_due_transactions(as_of=date(2026, 9, 14))
        second = await service.generate_due_transactions(as_of=date(2026, 9, 14))

        assert len(first) == 1
        assert second == []
        assert await _transaction_dates(db, user_uid) == [date(2026, 9, 14)]
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        assert rule.last_generated_date == date(2026, 9, 14)

    async def test_s120_04_backfill_is_capped_at_31_days_and_older_due_dates_logged_once(
        self, db: AsyncSession, caplog: pytest.LogCaptureFixture
    ) -> None:
        user_uid = await _make_user(db, "s120-04@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 5),  # 每週一
            interval_unit=RecurringIntervalUnit.WEEK,
            created_on=date(2025, 12, 31),
            last_generated_date=date(2026, 8, 31),
        )

        # 排程 9/2 最後一次跑後停了 40 天；10/12 往回 31 天是 9/11，9/7 那期超出範圍
        with caplog.at_level(logging.WARNING, logger="app.services.recurring_service"):
            generated = await RecurringService(db).generate_due_transactions(
                as_of=date(2026, 10, 12)
            )

        assert len(generated) == 5
        assert await _transaction_dates(db, user_uid) == [
            date(2026, 9, 14),
            date(2026, 9, 21),
            date(2026, 9, 28),
            date(2026, 10, 5),
            date(2026, 10, 12),
        ]
        warnings = [
            r
            for r in caplog.records
            if r.levelno == logging.WARNING and str(rule_uid) in r.getMessage()
        ]
        assert len(warnings) == 1
        assert "2026-09-07" in warnings[0].getMessage()

    async def test_s120_04_skipped_due_dates_are_logged_once_across_runs(
        self, db: AsyncSession, caplog: pytest.LogCaptureFixture
    ) -> None:
        user_uid = await _make_user(db, "s120-04-once@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        # 每年 3/10；排程從 3/1 停到 5/1：3/10 超出 31 天範圍、範圍內沒有其他到期日可推進進度
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2025, 3, 10),
            interval_unit=RecurringIntervalUnit.YEAR,
            created_on=date(2025, 2, 28),
            last_generated_date=date(2025, 3, 10),
        )

        service = RecurringService(db)
        with caplog.at_level(logging.WARNING, logger="app.services.recurring_service"):
            first = await service.generate_due_transactions(as_of=date(2026, 5, 1))
            second = await service.generate_due_transactions(as_of=date(2026, 5, 2))

        assert first == []
        assert second == []
        warnings = [
            r
            for r in caplog.records
            if r.levelno == logging.WARNING and str(rule_uid) in r.getMessage()
        ]
        assert len(warnings) == 1

    async def test_s120_05_rule_backfilled_to_launch_day_generates_nothing_when_not_due(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "s120-05@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        # 上線前就存在的規則（每月 3 號）；migration 把 last_generated_date 回填為上線當天 9/15
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 6, 3),
            created_on=date(2026, 5, 31),
            last_generated_date=date(2026, 9, 15),
        )

        service = RecurringService(db)
        on_launch_day = await service.generate_due_transactions(as_of=date(2026, 9, 15))
        next_day = await service.generate_due_transactions(as_of=date(2026, 9, 16))
        next_due = await service.generate_due_transactions(as_of=date(2026, 10, 3))

        assert on_launch_day == []
        assert next_day == []
        assert len(next_due) == 1
        assert await _transaction_dates(db, user_uid) == [date(2026, 10, 3)]

    async def test_s120_06_liability_backfill_never_overpays_and_stops_after_payoff(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "s120-06@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        liability_uid = await _make_liability(db, user_uid, Decimal("500.00"))
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 9, 7),
            interval_unit=RecurringIntervalUnit.WEEK,
            amount=Decimal("300.00"),
            liability_uid=liability_uid,
            created_on=date(2026, 8, 31),
            last_generated_date=date(2026, 9, 7),
        )

        # 漏了 9/14、9/21 兩期；9/28 那期在還清之後，不應再產生
        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 9, 28))

        assert [t.amount for t in generated] == [Decimal("300.00"), Decimal("200.00")]
        assert [to_api_tz(t.transaction_date).date() for t in generated] == [
            date(2026, 9, 14),
            date(2026, 9, 21),
        ]
        liability = await LiabilityRepository(db).find_by_liability_uid(liability_uid, user_uid)
        assert liability is not None
        assert liability.amount == Decimal("0.00")
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is None  # 已軟刪


class TestDateBasedIdempotencyBoundaries:
    async def test_yearly_rule_generates_on_due_date(self, db: AsyncSession) -> None:
        user_uid = await _make_user(db, "s120-yearly@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2025, 3, 10),
            interval_unit=RecurringIntervalUnit.YEAR,
            created_on=date(2025, 2, 28),
            last_generated_date=date(2025, 3, 10),
        )

        service = RecurringService(db)
        not_due = await service.generate_due_transactions(as_of=date(2026, 3, 9))
        due = await service.generate_due_transactions(as_of=date(2026, 3, 10))
        rerun = await service.generate_due_transactions(as_of=date(2026, 3, 11))

        assert not_due == []
        assert len(due) == 1
        assert rerun == []
        assert await _transaction_dates(db, user_uid) == [date(2026, 3, 10)]
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        assert rule.last_generated_date == date(2026, 3, 10)

    async def test_new_rule_with_anchor_three_months_ago_does_not_backfill_before_creation(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "s120-new-rule@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        # 9/14 建立、今天 9/15、錨定日 6/20（每月 20 號）：8/20 雖在 31 天內，但早於建立日，不回補
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 6, 20),
            created_on=date(2026, 9, 14),
        )

        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 9, 15))

        assert generated == []
        rule = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        assert rule.last_generated_date is None

    async def test_s120_boundary_rule_created_on_due_date_does_not_backfill_creation_day(
        self, db: AsyncSession
    ) -> None:
        # 「記一筆＋固定收支」：當天手動記一筆，同時建立 anchor_date=今天的規則；隔天排程不得再補
        # 一筆「今天」的交易（會與手動記的那筆重複）
        user_uid = await _make_user(db, "s120-created-today@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 9, 15),
            created_on=date(2026, 9, 15),
        )

        service = RecurringService(db)
        next_morning = await service.generate_due_transactions(as_of=date(2026, 9, 16))
        next_due = await service.generate_due_transactions(as_of=date(2026, 10, 15))

        assert next_morning == []
        assert len(next_due) == 1
        assert to_api_tz(next_due[0].transaction_date).date() == date(2026, 10, 15)
        assert await _transaction_dates(db, user_uid) == [date(2026, 10, 15)]

    async def test_resume_after_10_day_pause_does_not_backfill_paused_due_dates(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "s120-resume@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 9, 7),  # 每週一
            interval_unit=RecurringIntervalUnit.WEEK,
            created_on=date(2026, 9, 6),
        )
        service = RecurringService(db)
        await service.generate_due_transactions(as_of=date(2026, 9, 7))

        # 9/8 暫停、9/18 恢復：暫停期間 9/14 那期不補
        await _set_active(db, rule_uid, user_uid, is_active=False, today=date(2026, 9, 8))
        resumed = await _set_active(db, rule_uid, user_uid, is_active=True, today=date(2026, 9, 18))
        assert resumed.last_generated_date == date(2026, 9, 17)

        on_resume_day = await service.generate_due_transactions(as_of=date(2026, 9, 18))
        next_due = await service.generate_due_transactions(as_of=date(2026, 9, 21))

        assert on_resume_day == []
        assert len(next_due) == 1
        assert await _transaction_dates(db, user_uid) == [date(2026, 9, 7), date(2026, 9, 21)]

    async def test_resume_keeps_last_generated_date_when_it_is_later_than_yesterday(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "s120-resume-same-day@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 9, 7),
            interval_unit=RecurringIntervalUnit.WEEK,
            created_on=date(2026, 9, 6),
            last_generated_date=date(2026, 9, 14),
        )

        # 當天已產生後暫停又恢復：不可把 last_generated_date 往回改成前一天（否則今天會重複產生）
        await _set_active(db, rule_uid, user_uid, is_active=False, today=date(2026, 9, 14))
        resumed = await _set_active(db, rule_uid, user_uid, is_active=True, today=date(2026, 9, 14))

        assert resumed.last_generated_date == date(2026, 9, 14)
        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 9, 14))
        assert generated == []


async def _update_schedule(
    db: AsyncSession,
    rule_uid: UUID,
    user_uid: UUID,
    *,
    anchor_date: date | None = None,
    interval_unit: RecurringIntervalUnit | None = None,
    interval_count: int | None = None,
) -> RecurringRule:
    """模擬編輯表單送出（PATCH 走的同一條 `update_fields`）。"""
    repo = RecurringRuleRepository(db)
    rule = await repo.find_by_recurring_rule_uid(rule_uid, user_uid)
    assert rule is not None
    return await repo.update_fields(
        rule,
        account_uid=None,
        category_uid=None,
        description=None,
        amount=None,
        transaction_type=None,
        payment_method=None,
        interval_unit=interval_unit,
        interval_count=interval_count,
        anchor_date=anchor_date,
        updated_by=user_uid,
    )


class TestScheduleChangeWithinPaidPeriod:
    """AD-013：同一期已產生後改起算日 / 週期，不得在同一期再產生（或補產生）一筆。"""

    async def _monthly_rule_paid_on_dec_5(self, db: AsyncSession, email: str) -> tuple[UUID, UUID]:
        user_uid = await _make_user(db, email)
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 5),
            created_on=date(2025, 12, 31),
            last_generated_date=date(2026, 12, 5),
        )
        return user_uid, rule_uid

    async def test_s120_ad013_monthly_moved_later_in_paid_month_does_not_generate_again(
        self, db: AsyncSession
    ) -> None:
        user_uid, rule_uid = await self._monthly_rule_paid_on_dec_5(db, "ad013-later@example.com")

        # 12/7 把每月 5 號改成每月 10 號
        await _update_schedule(db, rule_uid, user_uid, anchor_date=date(2026, 1, 10))

        service = RecurringService(db)
        same_month = await service.generate_due_transactions(as_of=date(2026, 12, 10))
        next_month = await service.generate_due_transactions(as_of=date(2027, 1, 10))

        assert same_month == []
        assert len(next_month) == 1
        assert await _transaction_dates(db, user_uid) == [date(2027, 1, 10)]

    async def test_s120_ad013_monthly_moved_earlier_generates_from_next_month(
        self, db: AsyncSession
    ) -> None:
        user_uid, rule_uid = await self._monthly_rule_paid_on_dec_5(db, "ad013-earlier@example.com")

        rule = await _update_schedule(db, rule_uid, user_uid, anchor_date=date(2026, 1, 3))
        assert rule.last_generated_date == date(2026, 12, 5)

        generated = await RecurringService(db).generate_due_transactions(as_of=date(2027, 1, 3))

        assert len(generated) == 1
        assert await _transaction_dates(db, user_uid) == [date(2027, 1, 3)]

    async def test_s120_ad013_monthly_moved_to_passed_day_is_not_backfilled(
        self, db: AsyncSession
    ) -> None:
        user_uid, rule_uid = await self._monthly_rule_paid_on_dec_5(db, "ad013-passed@example.com")

        # 12/7 改成每月 6 號：12/6 已過、落在補產生區間，但本月已付過
        await _update_schedule(db, rule_uid, user_uid, anchor_date=date(2026, 1, 6))

        service = RecurringService(db)
        next_run = await service.generate_due_transactions(as_of=date(2026, 12, 8))
        next_month = await service.generate_due_transactions(as_of=date(2027, 1, 6))

        assert next_run == []
        assert len(next_month) == 1
        assert await _transaction_dates(db, user_uid) == [date(2027, 1, 6)]

    async def test_s120_ad013_month_not_yet_paid_still_generates_after_change(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "ad013-unpaid@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 20),
            created_on=date(2025, 12, 31),
            last_generated_date=date(2026, 11, 20),
        )

        # 12/7 把每月 20 號改成 10 號：12 月還沒付，不能擋
        rule = await _update_schedule(db, rule_uid, user_uid, anchor_date=date(2026, 1, 10))
        assert rule.last_generated_date == date(2026, 11, 20)

        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 12, 10))

        assert len(generated) == 1
        assert await _transaction_dates(db, user_uid) == [date(2026, 12, 10)]

    async def test_s120_ad013_weekly_moved_later_in_paid_week_does_not_generate_again(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "ad013-weekly@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 11, 30),  # 每週一
            interval_unit=RecurringIntervalUnit.WEEK,
            created_on=date(2026, 11, 29),
            last_generated_date=date(2026, 12, 7),  # 本週一已產生
        )

        # 同週週二改成每週三
        await _update_schedule(db, rule_uid, user_uid, anchor_date=date(2026, 12, 9))

        service = RecurringService(db)
        this_wednesday = await service.generate_due_transactions(as_of=date(2026, 12, 9))
        next_wednesday = await service.generate_due_transactions(as_of=date(2026, 12, 16))

        assert this_wednesday == []
        assert len(next_wednesday) == 1
        assert await _transaction_dates(db, user_uid) == [date(2026, 12, 16)]

    async def test_s120_ad013_form_resubmitting_unchanged_values_keeps_last_generated_date(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "ad013-unchanged@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        # 12/4 恢復暫停：last_generated_date 被推到 12/3（不是到期日），12/5 這期還沒付
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 5),
            created_on=date(2025, 12, 31),
            last_generated_date=date(2026, 12, 3),
        )

        # 編輯表單把原值原封不動送回（有帶欄位、值沒變）
        rule = await _update_schedule(
            db,
            rule_uid,
            user_uid,
            anchor_date=date(2026, 1, 5),
            interval_unit=RecurringIntervalUnit.MONTH,
            interval_count=1,
        )
        assert rule.last_generated_date == date(2026, 12, 3)

        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 12, 5))
        assert len(generated) == 1

    async def test_s120_ad013_liability_rule_change_in_paid_month_does_not_repay_twice(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "ad013-liability@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        # 12/5 已扣過一期 300（剩 700）
        liability_uid = await _make_liability(db, user_uid, Decimal("700.00"))
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 5),
            amount=Decimal("300.00"),
            liability_uid=liability_uid,
            created_on=date(2025, 12, 31),
            last_generated_date=date(2026, 12, 5),
        )

        await _update_schedule(db, rule_uid, user_uid, anchor_date=date(2026, 1, 10))
        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 12, 10))

        assert generated == []
        liability = await LiabilityRepository(db).find_by_liability_uid(liability_uid, user_uid)
        assert liability is not None
        assert liability.amount == Decimal("700.00")

    async def test_s120_ad013_resume_and_change_in_same_update_still_generates_unpaid_month(
        self, db: AsyncSession
    ) -> None:
        user_uid = await _make_user(db, "ad013-resume@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)
        # 11/5 付過後暫停；12/7 同一次送出「恢復＋改成每月 10 號」：12 月沒付過，12/10 要產生
        rule_uid = await _make_rule(
            db,
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            anchor_date=date(2026, 1, 5),
            created_on=date(2025, 12, 31),
            last_generated_date=date(2026, 11, 5),
        )
        await _set_active(db, rule_uid, user_uid, is_active=False, today=date(2026, 11, 6))
        repo = RecurringRuleRepository(db)
        rule = await repo.find_by_recurring_rule_uid(rule_uid, user_uid)
        assert rule is not None
        await repo.update_fields(
            rule,
            account_uid=None,
            category_uid=None,
            description=None,
            amount=None,
            transaction_type=None,
            payment_method=None,
            interval_unit=None,
            interval_count=None,
            anchor_date=date(2026, 1, 10),
            updated_by=user_uid,
            is_active=True,
            today=date(2026, 12, 7),
        )
        assert rule.last_generated_date == date(2026, 12, 6)

        generated = await RecurringService(db).generate_due_transactions(as_of=date(2026, 12, 10))

        assert len(generated) == 1
        assert await _transaction_dates(db, user_uid) == [date(2026, 12, 10)]


_BACKFILL_MIGRATION = (
    Path(__file__).resolve().parents[2]
    / "alembic"
    / "versions"
    / "2026_12_01_1437-data_backfill_recurring_rules_last_generated_date.py"
)


def _load_backfill_migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("backfill_migration", _BACKFILL_MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class TestLaunchBackfillSql:
    """AD-012：上線回填對資料實際執行 migration 的 SQL（今天由 DB `now()` 依 API_TZ 決定）。"""

    async def test_s120_05_backfill_keeps_todays_due_date_generatable_before_scheduler_runs(
        self, db: AsyncSession
    ) -> None:
        api_tz = get_settings().API_TZ
        today: date = (
            await db.execute(text("SELECT (now() AT TIME ZONE :tz)::date").bindparams(tz=api_tz))
        ).scalar_one()
        this_month = f"{today.year:04d}-{today.month:02d}"

        user_uid = await _make_user(db, "s120-05-backfill@example.com")
        account_uid = await _make_account(db, user_uid)
        category_uid = await _make_category(db, user_uid)

        async def rule(
            *, year_month: str | None, created_on: date | None, deleted: bool = False
        ) -> RecurringRule:
            rule_uid = await _make_rule(
                db,
                user_uid=user_uid,
                account_uid=account_uid,
                category_uid=category_uid,
                anchor_date=date(2025, 1, 5),
                created_on=created_on,
            )
            found = await RecurringRuleRepository(db).find_by_recurring_rule_uid(rule_uid, user_uid)
            assert found is not None
            # 模擬上線前：只有舊欄位有值、新欄位 NULL
            found.last_generated_year_month = year_month
            found.last_generated_date = None
            found.is_deleted = deleted
            await db.flush()
            return found

        paid_this_month = await rule(year_month=this_month, created_on=date(2025, 1, 1))
        never_generated_old = await rule(year_month=None, created_on=date(2025, 1, 1))
        never_generated_today = await rule(year_month=None, created_on=None)
        unpaid_this_month = await rule(year_month="2020-01", created_on=date(2025, 1, 1))
        deleted = await rule(year_month="2020-01", created_on=date(2025, 1, 1), deleted=True)
        already_set = await rule(year_month=this_month, created_on=date(2025, 1, 1))
        already_set.last_generated_date = date(2025, 6, 1)
        await db.flush()

        migration = _load_backfill_migration()
        await db.execute(text(migration.BACKFILL_LAST_GENERATED_DATE_SQL).bindparams(api_tz=api_tz))

        rows = (
            await db.execute(
                text(
                    "SELECT recurring_rule_uid, last_generated_date FROM recurring_rules"
                    " WHERE recurring_rule_uid IN :uids"
                ).bindparams(bindparam("uids", expanding=True)),
                {
                    "uids": [
                        r.recurring_rule_uid
                        for r in (
                            paid_this_month,
                            never_generated_old,
                            never_generated_today,
                            unpaid_this_month,
                            deleted,
                            already_set,
                        )
                    ]
                },
            )
        ).all()
        backfilled = {uid: value for uid, value in rows}

        yesterday = today - timedelta(days=1)
        assert backfilled[paid_this_month.recurring_rule_uid] == today
        assert backfilled[never_generated_old.recurring_rule_uid] == yesterday
        assert backfilled[never_generated_today.recurring_rule_uid] == today
        assert backfilled[unpaid_this_month.recurring_rule_uid] == yesterday
        assert backfilled[deleted.recurring_rule_uid] is None
        assert backfilled[already_set.recurring_rule_uid] == date(2025, 6, 1)
