from collections.abc import Sequence
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.account import Account


class AccountRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(
        self,
        user_uid: UUID,
        name: str,
        balance: Decimal,
        created_by: UUID,
        color: str | None = None,
        icon: str | None = None,
        currency: str | None = None,
    ) -> Account:
        # color/icon/currency 為 None 時不寫入該欄位，交由 DB server_default 兜底（→ Account
        # model 註解）；一般建立流程經 AccountCreateRequest 一律帶入明確值。currency 建立後不可
        # 變更，update_fields 不接受這個欄位。
        account = Account(
            user_uid=user_uid,
            name=name,
            balance=balance,
            created_by=created_by,
            updated_by=created_by,
        )
        if color is not None:
            account.color = color
        if icon is not None:
            account.icon = icon
        if currency is not None:
            account.currency = currency
        # 新帳戶排最後（→ ADR-0011）：含已刪除帳戶的最大值 + 1，只要排在現有帳戶之後即可
        max_order = await self.db.scalar(
            select(func.max(Account.sort_order)).where(Account.user_uid == user_uid)
        )
        account.sort_order = 0 if max_order is None else max_order + 1
        self.db.add(account)
        await self.db.flush()
        return account

    async def list_by_user_uid(self, user_uid: UUID) -> Sequence[Account]:
        stmt = (
            select(Account)
            .where(Account.user_uid == user_uid, Account.is_deleted.is_(False))
            .order_by(Account.sort_order, Account.created_at, Account.uid)
        )
        return (await self.db.execute(stmt)).scalars().all()

    async def reorder(self, user_uid: UUID, account_uids: Sequence[UUID]) -> bool:
        """把使用者所有未刪除帳戶依 `account_uids` 的位置重排（→ ADR-0011）。

        先 `FOR UPDATE` 鎖住自己的帳戶列再比對：清單必須恰好是這些帳戶各一次，否則回 False、
        不寫入（含重複、缺漏、已刪除、別人的或不存在的 uid）。併發的兩次排序依鎖的先後執行。
        """
        stmt = (
            select(Account)
            .where(Account.user_uid == user_uid, Account.is_deleted.is_(False))
            .with_for_update()
        )
        accounts = {a.account_uid: a for a in (await self.db.execute(stmt)).scalars().all()}
        if len(account_uids) != len(accounts) or set(account_uids) != set(accounts):
            return False
        for index, account_uid in enumerate(account_uids):
            accounts[account_uid].sort_order = index
        await self.db.flush()
        return True

    async def find_by_account_uid(self, account_uid: UUID, user_uid: UUID) -> Account | None:
        # 同時以 user_uid 收斂：非本人的帳戶視同不存在（回 404，不洩漏存在性）
        stmt = select(Account).where(
            Account.account_uid == account_uid,
            Account.user_uid == user_uid,
            Account.is_deleted.is_(False),
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def update_fields(
        self,
        account: Account,
        *,
        name: str | None,
        balance: Decimal | None,
        color: str | None,
        icon: str | None,
        updated_by: UUID,
    ) -> Account:
        if name is not None:
            account.name = name
        if balance is not None:
            account.balance = balance
        if color is not None:
            account.color = color
        if icon is not None:
            account.icon = icon
        account.updated_by = updated_by
        await self.db.flush()
        return account

    async def adjust_balance(self, account_uid: UUID, delta: Decimal) -> None:
        """原子加減餘額（UPDATE ... SET balance = balance + :delta），寫法同
        `TransactionRepository._adjust_account_balance`：不 load-and-mutate，併發下不會互相覆蓋。"""
        if delta == 0:
            return
        await self.db.execute(
            update(Account)
            .where(Account.account_uid == account_uid)
            .values(balance=Account.balance + delta)
        )

    async def soft_delete(self, account_uid: UUID, user_uid: UUID) -> bool:
        result = await self.db.execute(
            update(Account)
            .where(
                Account.account_uid == account_uid,
                Account.user_uid == user_uid,
                Account.is_deleted.is_(False),
            )
            .values(is_deleted=True, updated_at=func.now(), updated_by=user_uid)
        )
        # CursorResult 帶 rowcount；execute() 對非 Select 的公開型別是 Result[Any]（SQLAlchemy
        # 自身 stub 如此），此處只收斂到有 rowcount 的子類，不影響其餘查詢的型別安全
        return cast(CursorResult[Any], result).rowcount > 0
