from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.exceptions import AppError, NotFoundError
from app.core.response import success
from app.models.user import User
from app.repositories.account_repository import AccountRepository
from app.repositories.recurring_rule_repository import RecurringRuleRepository
from app.schemas.account import (
    AccountCreateRequest,
    AccountListResponse,
    AccountReorderRequest,
    AccountResponse,
    AccountUpdateRequest,
)
from app.schemas.response import ApiResponse
from app.services.icon_service import ensure_icon_usable

router = APIRouter(prefix="/accounts")

DbSession = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]

_REORDER_MISMATCH_DETAIL = "帳戶清單已變更，請重新整理後再排序"


@router.post(
    "",
    response_model=ApiResponse[AccountResponse],
    status_code=201,
    summary="建立帳戶",
)
async def create_account(
    payload: AccountCreateRequest, db: DbSession, current_user: CurrentUser
) -> ApiResponse[AccountResponse]:
    await ensure_icon_usable(db, current_user.user_uid, payload.icon)
    account = await AccountRepository(db).create(
        user_uid=current_user.user_uid,
        name=payload.name,
        balance=payload.balance,
        created_by=current_user.user_uid,
        color=payload.color,
        icon=payload.icon,
        currency=payload.currency.value,
    )
    return success(data=AccountResponse.model_validate(account), response_code=201)


@router.get(
    "",
    response_model=ApiResponse[AccountListResponse],
    summary="帳戶清單",
)
async def list_accounts(
    db: DbSession, current_user: CurrentUser
) -> ApiResponse[AccountListResponse]:
    accounts = await AccountRepository(db).list_by_user_uid(current_user.user_uid)
    items = [AccountResponse.model_validate(a) for a in accounts]
    return success(data=AccountListResponse(items=items, total=len(items)))


@router.put(
    "/order",
    response_model=ApiResponse[AccountListResponse],
    summary="更新帳戶順序",
    description=(
        "送出自己所有未刪除帳戶的完整新順序（每個 account_uid 恰好一次），成功回傳新順序的帳戶清單"
        "（格式同 `GET /accounts`）。清單與目前帳戶不符（重複、缺漏、多出、已刪除或別人的帳戶，"
        "例如另一台裝置剛新增或刪除帳戶）回 422 且順序不變。→ ADR-0011"
    ),
    responses={422: {"description": "帳戶清單與目前帳戶不符"}},
)
async def reorder_accounts(
    payload: AccountReorderRequest, db: DbSession, current_user: CurrentUser
) -> ApiResponse[AccountListResponse]:
    repo = AccountRepository(db)
    if not await repo.reorder(current_user.user_uid, payload.account_uids):
        raise AppError(_REORDER_MISMATCH_DETAIL, response_code=422, status_code=422)
    accounts = await repo.list_by_user_uid(current_user.user_uid)
    items = [AccountResponse.model_validate(a) for a in accounts]
    return success(data=AccountListResponse(items=items, total=len(items)))


@router.get(
    "/{account_uid}",
    response_model=ApiResponse[AccountResponse],
    summary="單一帳戶",
)
async def get_account(
    account_uid: UUID, db: DbSession, current_user: CurrentUser
) -> ApiResponse[AccountResponse]:
    account = await AccountRepository(db).find_by_account_uid(account_uid, current_user.user_uid)
    if account is None:
        raise NotFoundError("帳戶不存在")
    return success(data=AccountResponse.model_validate(account))


@router.patch(
    "/{account_uid}",
    response_model=ApiResponse[AccountResponse],
    summary="更新帳戶",
)
async def update_account(
    account_uid: UUID,
    payload: AccountUpdateRequest,
    db: DbSession,
    current_user: CurrentUser,
) -> ApiResponse[AccountResponse]:
    repo = AccountRepository(db)
    account = await repo.find_by_account_uid(account_uid, current_user.user_uid)
    if account is None:
        raise NotFoundError("帳戶不存在")
    await ensure_icon_usable(db, current_user.user_uid, payload.icon)
    account = await repo.update_fields(
        account,
        name=payload.name,
        balance=payload.balance,
        color=payload.color,
        icon=payload.icon,
        updated_by=current_user.user_uid,
    )
    return success(data=AccountResponse.model_validate(account))


@router.delete(
    "/{account_uid}",
    response_model=ApiResponse[None],
    summary="刪除帳戶（軟刪）",
)
async def delete_account(
    account_uid: UUID, db: DbSession, current_user: CurrentUser
) -> ApiResponse[None]:
    deleted = await AccountRepository(db).soft_delete(account_uid, current_user.user_uid)
    if not deleted:
        raise NotFoundError("帳戶不存在")
    # 綁在此帳戶上的週期性規則改為暫停，避免之後的交易記進已刪除的帳戶
    await RecurringRuleRepository(db).pause_by_account_uid(account_uid, current_user.user_uid)
    return success(data=None)
