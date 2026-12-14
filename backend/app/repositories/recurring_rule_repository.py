from collections.abc import Sequence
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.account import Account
from app.models.recurring_rule import RecurringIntervalUnit, RecurringRule
from app.models.transaction import TransactionType
from app.utils.datetime import now_utc, to_api_tz
from app.utils.recurring_schedule import last_due_date_in_period


class RecurringRuleRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(
        self,
        *,
        user_uid: UUID,
        account_uid: UUID,
        category_uid: UUID,
        description: str,
        amount: Decimal,
        transaction_type: TransactionType,
        payment_method: str,
        interval_unit: RecurringIntervalUnit,
        interval_count: int,
        anchor_date: date,
        created_by: UUID,
        liability_uid: UUID | None = None,
    ) -> RecurringRule:
        rule = RecurringRule(
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=category_uid,
            description=description,
            amount=amount,
            transaction_type=transaction_type,
            payment_method=payment_method,
            interval_unit=interval_unit,
            interval_count=interval_count,
            anchor_date=anchor_date,
            created_by=created_by,
            updated_by=created_by,
            liability_uid=liability_uid,
        )
        self.db.add(rule)
        await self.db.flush()
        return rule

    async def create_dca(
        self,
        *,
        user_uid: UUID,
        account_uid: UUID,
        asset_name: str,
        amount: Decimal,
        days_of_month: list[int],
        fee: Decimal,
        anchor_date: date,
        created_by: UUID,
    ) -> RecurringRule:
        rule = RecurringRule(
            user_uid=user_uid,
            account_uid=account_uid,
            category_uid=None,
            description=f"定期定額 {asset_name}",
            amount=amount,
            transaction_type=TransactionType.TRADE,
            payment_method="",
            interval_unit=RecurringIntervalUnit.MONTH,
            interval_count=1,
            anchor_date=anchor_date,
            asset_name=asset_name,
            days_of_month=days_of_month,
            fee=fee,
            created_by=created_by,
            updated_by=created_by,
        )
        self.db.add(rule)
        await self.db.flush()
        return rule

    async def list_dca_by_user_uid(self, user_uid: UUID) -> Sequence[RecurringRule]:
        stmt = (
            select(RecurringRule)
            .where(
                RecurringRule.user_uid == user_uid,
                RecurringRule.is_deleted.is_(False),
                RecurringRule.transaction_type == TransactionType.TRADE,
            )
            .order_by(RecurringRule.created_at)
        )
        return (await self.db.execute(stmt)).scalars().all()

    async def find_dca_by_recurring_rule_uid(
        self, recurring_rule_uid: UUID, user_uid: UUID
    ) -> RecurringRule | None:
        stmt = select(RecurringRule).where(
            RecurringRule.recurring_rule_uid == recurring_rule_uid,
            RecurringRule.user_uid == user_uid,
            RecurringRule.is_deleted.is_(False),
            RecurringRule.transaction_type == TransactionType.TRADE,
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def update_dca_fields(
        self,
        rule: RecurringRule,
        *,
        account_uid: UUID | None,
        asset_name: str | None,
        amount: Decimal | None,
        days_of_month: list[int] | None,
        fee: Decimal | None,
        anchor_date: date | None,
        is_active: bool | None,
        updated_by: UUID,
        today: date | None = None,
    ) -> RecurringRule:
        current = today or to_api_tz(now_utc()).date()
        reschedules = (
            (account_uid is not None and account_uid != rule.account_uid)
            or (asset_name is not None and asset_name != rule.asset_name)
            or (days_of_month is not None and days_of_month != (rule.days_of_month or []))
        )
        if account_uid is not None:
            rule.account_uid = account_uid
        if asset_name is not None:
            rule.asset_name = asset_name
            rule.description = f"定期定額 {asset_name}"
        if amount is not None:
            rule.amount = amount
        if days_of_month is not None:
            rule.days_of_month = days_of_month
        if fee is not None:
            rule.fee = fee
        if anchor_date is not None:
            rule.anchor_date = anchor_date
        if is_active is not None:
            if is_active and not rule.is_active:
                _skip_paused_due_dates(rule, current)
            rule.is_active = is_active
        if reschedules:
            # 換扣款日／標的／帳戶只往後生效：進度推到昨天，新排程裡已經過去的扣款日不回頭補記
            _skip_paused_due_dates(rule, current)
        rule.updated_by = updated_by
        await self.db.flush()
        return rule

    async def list_by_user_uid(self, user_uid: UUID) -> Sequence[RecurringRule]:
        stmt = (
            select(RecurringRule)
            .where(
                RecurringRule.user_uid == user_uid,
                RecurringRule.is_deleted.is_(False),
                RecurringRule.transaction_type != TransactionType.TRADE,
            )
            .order_by(RecurringRule.created_at)
        )
        return (await self.db.execute(stmt)).scalars().all()

    async def find_by_recurring_rule_uid(
        self, recurring_rule_uid: UUID, user_uid: UUID
    ) -> RecurringRule | None:
        stmt = select(RecurringRule).where(
            RecurringRule.recurring_rule_uid == recurring_rule_uid,
            RecurringRule.user_uid == user_uid,
            RecurringRule.is_deleted.is_(False),
            RecurringRule.transaction_type != TransactionType.TRADE,
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def update_fields(
        self,
        rule: RecurringRule,
        *,
        account_uid: UUID | None,
        category_uid: UUID | None,
        description: str | None,
        amount: Decimal | None,
        transaction_type: TransactionType | None,
        payment_method: str | None,
        interval_unit: RecurringIntervalUnit | None,
        interval_count: int | None,
        anchor_date: date | None,
        updated_by: UUID,
        liability_uid: UUID | None = None,
        is_active: bool | None = None,
        today: date | None = None,
    ) -> RecurringRule:
        """`today` 供測試指定恢復當天（`API_TZ` 日曆日）；未指定時取現在時間轉 `API_TZ`。"""
        # 用值比較：編輯表單會把未改的欄位原值一起送回
        schedule_changed = (
            (anchor_date is not None and anchor_date != rule.anchor_date)
            or (interval_unit is not None and interval_unit != rule.interval_unit)
            or (interval_count is not None and interval_count != rule.interval_count)
        )
        if account_uid is not None:
            rule.account_uid = account_uid
        if category_uid is not None:
            rule.category_uid = category_uid
        if description is not None:
            rule.description = description
        if amount is not None:
            rule.amount = amount
        if transaction_type is not None:
            rule.transaction_type = transaction_type
        if payment_method is not None:
            rule.payment_method = payment_method
        if interval_unit is not None:
            rule.interval_unit = interval_unit
        if interval_count is not None:
            rule.interval_count = interval_count
        if anchor_date is not None:
            rule.anchor_date = anchor_date
        if liability_uid is not None:
            rule.liability_uid = liability_uid
        # 先於恢復暫停處理：同一期的判斷要用實際產生過的到期日，不是恢復時推進的「前一天」
        if schedule_changed:
            _skip_due_dates_in_paid_period(rule)
        if is_active is not None:
            if is_active and not rule.is_active:
                _skip_paused_due_dates(rule, today or to_api_tz(now_utc()).date())
            rule.is_active = is_active
        rule.updated_by = updated_by
        await self.db.flush()
        return rule

    async def soft_delete(self, rule: RecurringRule, deleted_by: UUID) -> None:
        rule.is_deleted = True
        rule.updated_by = deleted_by
        await self.db.flush()

    async def soft_delete_by_liability_uid(self, liability_uid: UUID, deleted_by: UUID) -> None:
        """負債刪除時連動軟刪其還款規則，避免規則失去對應負債後仍繼續嘗試產生交易。"""
        stmt = select(RecurringRule).where(
            RecurringRule.liability_uid == liability_uid, RecurringRule.is_deleted.is_(False)
        )
        rules = (await self.db.execute(stmt)).scalars().all()
        for rule in rules:
            rule.is_deleted = True
            rule.updated_by = deleted_by
        await self.db.flush()

    async def pause_by_account_uid(self, account_uid: UUID, user_uid: UUID) -> int:
        """帳戶刪除時連動暫停綁在該帳戶上的規則，回傳暫停筆數。

        刻意暫停而非軟刪：規則本身仍有意義，使用者改選帳戶後即可重新啟用。
        """
        stmt = select(RecurringRule).where(
            RecurringRule.account_uid == account_uid,
            RecurringRule.user_uid == user_uid,
            RecurringRule.is_deleted.is_(False),
            RecurringRule.is_active.is_(True),
        )
        rules = (await self.db.execute(stmt)).scalars().all()
        for rule in rules:
            rule.is_active = False
            rule.updated_by = user_uid
        await self.db.flush()
        return len(rules)

    async def list_pending_as_of(self, today: date) -> list[tuple[RecurringRule, str]]:
        """回傳今天以前還有到期日可能未產生、且未被使用者暫停的規則（含從未產生過）與其帳戶幣別；
        實際有哪些到期日（起算日、31 天補產生上限、月底夾日）交給呼叫端判斷。

        綁在已刪除帳戶上的規則一律排除，否則交易會記進使用者看不到的帳戶。
        """
        stmt = (
            select(RecurringRule, Account.currency)
            .join(Account, Account.account_uid == RecurringRule.account_uid)
            .where(
                Account.is_deleted.is_(False),
                RecurringRule.is_deleted.is_(False),
                RecurringRule.is_active.is_(True),
                RecurringRule.transaction_type != TransactionType.TRADE,
                or_(
                    RecurringRule.last_generated_date.is_(None),
                    RecurringRule.last_generated_date < today,
                ),
            )
        )
        return [(rule, currency) for rule, currency in (await self.db.execute(stmt)).all()]

    async def list_pending_dca(self) -> list[tuple[RecurringRule, str]]:
        """啟用中且帳戶未刪除的定期定額規則與帳戶幣別。"""
        stmt = (
            select(RecurringRule, Account.currency)
            .join(Account, Account.account_uid == RecurringRule.account_uid)
            .where(
                Account.is_deleted.is_(False),
                RecurringRule.is_deleted.is_(False),
                RecurringRule.is_active.is_(True),
                RecurringRule.transaction_type == TransactionType.TRADE,
            )
            .order_by(RecurringRule.created_at)
        )
        return [(rule, currency) for rule, currency in (await self.db.execute(stmt)).all()]

    async def find_dca_for_update(self, recurring_rule_uid: UUID) -> RecurringRule | None:
        stmt = (
            select(RecurringRule)
            .where(
                RecurringRule.recurring_rule_uid == recurring_rule_uid,
                RecurringRule.is_deleted.is_(False),
                RecurringRule.is_active.is_(True),
                RecurringRule.transaction_type == TransactionType.TRADE,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()


def _skip_due_dates_in_paid_period(rule: RecurringRule) -> None:
    """改了起算日 / 週期：新排程在 `last_generated_date` 所在同一期剩下的到期日視為本期已付，
    `last_generated_date` 推進到其中最後一個，否則同一期會再產生一筆（綁負債的規則會多扣一次）。
    只會往後推、不影響下一期；從未產生過（NULL）時不處理。
    """
    if rule.last_generated_date is None:
        return
    paid_through = last_due_date_in_period(rule, rule.last_generated_date)
    if paid_through is not None:
        rule.last_generated_date = paid_through


def _skip_paused_due_dates(rule: RecurringRule, resumed_on: date) -> None:
    """暫停再恢復：`last_generated_date` 推進到「恢復前一天」與原值取較晚者，暫停期間的到期日不補；
    恢復當天若是到期日仍會產生（原值已是當天則維持，不重複產生）。
    """
    day_before = resumed_on - timedelta(days=1)
    if rule.last_generated_date is None or rule.last_generated_date < day_before:
        rule.last_generated_date = day_before
