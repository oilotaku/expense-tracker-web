"""負債一次性手動還款：與 `RecurringService` 產生的定期還款交易語意一致（同一筆負債的還款，不論
是排程自動觸發還是使用者手動觸發，都要在 `transactions` 留下紀錄並扣減負債餘額），差別只在於由
使用者即時觸發、金額不受規則約束。

金額不得超過目前負債金額；等於時視為還清：負債保留、金額歸 0（前端顯示「已還清」），綁定的定期
還款規則一併軟刪。已還清（金額 0）的負債不可再還款。未指定分類時記到使用者的「其他」分類
（同一般交易選填分類的慣例）。交易建立與負債扣減包在同一個 DB transaction 邊界內（→ BE-038）。

負債沒有幣別欄位、一律以新台幣計：外幣帳戶還款會變成帳戶扣 N 外幣、負債扣 N 台幣，手動還款、
綁負債的定期還款規則建立 / 修改一律擋下（422），排程遇到既有的這類規則則跳過不產生。
"""

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError, NotFoundError
from app.models.liability import Liability
from app.models.transaction import Transaction, TransactionType
from app.repositories.account_repository import AccountRepository
from app.repositories.category_repository import CategoryRepository
from app.repositories.liability_repository import LiabilityRepository
from app.repositories.recurring_rule_repository import RecurringRuleRepository
from app.repositories.transaction_repository import TransactionRepository
from app.utils.currency import SupportedCurrency
from app.utils.datetime import now_utc

_NOT_FOUND_DETAIL = "負債不存在"
_AMOUNT_TOO_LARGE_DETAIL = "還款金額不能超過剩餘金額"
_PAID_OFF_DETAIL = "此負債已還清"
_CATEGORY_REQUIRED_DETAIL = "找不到「其他」分類，請選擇分類"
_FALLBACK_CATEGORY_NAME = "其他"
_FOREIGN_CURRENCY_ACCOUNT_DETAIL = "負債以新台幣計，請改用新台幣帳戶還款"


def is_repayable_account_currency(currency: str) -> bool:
    return currency == SupportedCurrency.TWD


async def ensure_repayment_account_is_twd(
    db: AsyncSession, account_uid: UUID, user_uid: UUID
) -> None:
    """帳戶擁有權由呼叫端檢查；這裡只擋外幣帳戶。"""
    account = await AccountRepository(db).find_by_account_uid(account_uid, user_uid)
    if account is not None and not is_repayable_account_currency(account.currency):
        raise AppError(_FOREIGN_CURRENCY_ACCOUNT_DETAIL, response_code=422, status_code=422)


async def resolve_repayment_category(
    db: AsyncSession, user_uid: UUID, category_uid: UUID | None
) -> UUID:
    """還款分類選填：未指定時回傳使用者的「其他」分類；「其他」已刪除時要求使用者自選。

    有指定時只回傳原值，擁有權由呼叫端（API 層 `_ensure_category_owned`）檢查。
    """
    if category_uid is not None:
        return category_uid
    fallback = await CategoryRepository(db).find_by_name(user_uid, _FALLBACK_CATEGORY_NAME)
    if fallback is None:
        raise AppError(_CATEGORY_REQUIRED_DETAIL, response_code=422, status_code=422)
    return fallback.category_uid


class LiabilityService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.liability_repo = LiabilityRepository(db)
        self.transaction_repo = TransactionRepository(db)
        self.recurring_repo = RecurringRuleRepository(db)

    async def record_manual_repayment(
        self,
        *,
        liability_uid: UUID,
        user_uid: UUID,
        amount: Decimal,
        account_uid: UUID,
        category_uid: UUID | None,
        payment_method: str,
    ) -> tuple[Liability, Transaction]:
        atomic = self.db.begin_nested() if self.db.in_transaction() else self.db.begin()
        async with atomic:
            liability = await self.liability_repo.get_for_update(liability_uid, user_uid)
            if liability is None:
                raise NotFoundError(_NOT_FOUND_DETAIL)
            await ensure_repayment_account_is_twd(self.db, account_uid, user_uid)
            if liability.amount <= 0:
                raise AppError(_PAID_OFF_DETAIL, response_code=422, status_code=422)
            if amount > liability.amount:
                raise AppError(_AMOUNT_TOO_LARGE_DETAIL, response_code=422, status_code=422)
            resolved_category_uid = await resolve_repayment_category(
                self.db, user_uid, category_uid
            )

            transaction, _tags = await self.transaction_repo.create(
                user_uid=user_uid,
                account_uid=account_uid,
                category_uid=resolved_category_uid,
                transaction_date=now_utc(),
                description=f"{liability.name} 還款",
                amount=amount,
                transaction_type=TransactionType.EXPENSE,
                payment_method=payment_method,
                tag_names=[],
                created_by=user_uid,
            )
            paid_off = await self.liability_repo.apply_repayment(liability, amount, user_uid)
            if paid_off:
                await self.recurring_repo.soft_delete_by_liability_uid(liability_uid, user_uid)
            await self.db.flush()
        return liability, transaction


__all__ = [
    "LiabilityService",
    "ensure_repayment_account_is_twd",
    "is_repayable_account_currency",
    "resolve_repayment_category",
]
