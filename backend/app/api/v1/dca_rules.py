"""定期定額規則 CRUD，所有規則依登入使用者隔離。"""

from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.exceptions import AppError, NotFoundError
from app.core.response import success
from app.models.account import Account
from app.models.recurring_rule import RecurringRule
from app.models.user import User
from app.repositories.account_repository import AccountRepository
from app.repositories.recurring_rule_repository import RecurringRuleRepository
from app.schemas.dca_rule import (
    DcaRuleCreateRequest,
    DcaRuleListResponse,
    DcaRuleResponse,
    DcaRuleUpdateRequest,
)
from app.schemas.financial_asset import validate_name_for_asset_type
from app.schemas.response import ApiResponse
from app.utils.currency import SupportedCurrency
from app.utils.datetime import now_utc, to_api_tz
from app.utils.dca import next_dca_due_date

router = APIRouter(prefix="/dca-rules")

DbSession = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def get_today() -> date:
    """API_TZ 的今天；獨立成 dependency，測試才能固定日期。"""
    return to_api_tz(now_utc()).date()


Today = Annotated[date, Depends(get_today)]

_NOT_FOUND_DETAIL = "定期定額規則不存在"
_ACCOUNT_UNUSABLE_DETAIL = "扣款帳戶已刪除或不是新台幣帳戶，請先改選扣款帳戶"
_ACCOUNT_NOT_FOUND_DETAIL = "帳戶不存在"
_TWD_REQUIRED_DETAIL = "定期定額只能使用新台幣帳戶"
_STOCK_NAME_DETAIL = "定期定額標的必須是台股代號"


async def _owned_twd_account(db: AsyncSession, account_uid: UUID, user_uid: UUID) -> Account:
    account = await AccountRepository(db).find_by_account_uid(account_uid, user_uid)
    if account is None:
        raise NotFoundError(_ACCOUNT_NOT_FOUND_DETAIL)
    if account.currency != SupportedCurrency.TWD:
        raise AppError(_TWD_REQUIRED_DETAIL, response_code=422, status_code=422)
    return account


def _validate_asset_name(asset_name: str) -> str:
    normalized = asset_name.strip()
    try:
        validate_name_for_asset_type("stock", normalized)
    except ValueError as error:
        raise AppError(_STOCK_NAME_DETAIL, response_code=422, status_code=422) from error
    return normalized


def _to_response(rule: RecurringRule, *, today: date) -> DcaRuleResponse:
    days = rule.days_of_month or []
    next_eligible_date = (
        rule.last_generated_date + timedelta(days=1)
        if rule.last_generated_date is not None
        else to_api_tz(rule.created_at).date() + timedelta(days=1)
    )
    eligible_from = max(today, rule.anchor_date, next_eligible_date)
    return DcaRuleResponse(
        recurring_rule_uid=rule.recurring_rule_uid,
        account_uid=rule.account_uid,
        asset_name=rule.asset_name or "",
        amount=rule.amount,
        fee=rule.fee if rule.fee is not None else Decimal("0"),
        days_of_month=days,
        anchor_date=rule.anchor_date,
        is_active=rule.is_active,
        last_generated_date=rule.last_generated_date,
        next_due_date=next_dca_due_date(days, eligible_from) if rule.is_active and days else None,
    )


@router.post(
    "",
    response_model=ApiResponse[DcaRuleResponse],
    status_code=201,
    summary="建立定期定額規則",
    description=("台股與新台幣帳戶限定；扣款日為每月 1～28 日，可設定多日。"),
    responses={
        401: {"description": "未登入"},
        404: {"description": "帳戶不存在"},
        422: {"description": "輸入不合法或帳戶非新台幣"},
    },
)
async def create_dca_rule(
    payload: DcaRuleCreateRequest, db: DbSession, current_user: CurrentUser, today: Today
) -> ApiResponse[DcaRuleResponse]:
    await _owned_twd_account(db, payload.account_uid, current_user.user_uid)
    asset_name = _validate_asset_name(payload.asset_name)
    rule = await RecurringRuleRepository(db).create_dca(
        user_uid=current_user.user_uid,
        account_uid=payload.account_uid,
        asset_name=asset_name,
        amount=payload.amount,
        days_of_month=payload.days_of_month,
        fee=payload.fee,
        anchor_date=payload.anchor_date,
        created_by=current_user.user_uid,
    )
    return success(data=_to_response(rule, today=today), response_code=201)


@router.get(
    "",
    response_model=ApiResponse[DcaRuleListResponse],
    summary="定期定額規則清單",
    description="回傳目前使用者所有未刪除規則，包含暫停中的規則。",
    responses={401: {"description": "未登入"}},
)
async def list_dca_rules(
    db: DbSession, current_user: CurrentUser, today: Today
) -> ApiResponse[DcaRuleListResponse]:
    rules = await RecurringRuleRepository(db).list_dca_by_user_uid(current_user.user_uid)
    items = [_to_response(rule, today=today) for rule in rules]
    return success(data=DcaRuleListResponse(items=items, total=len(items)))


@router.patch(
    "/{recurring_rule_uid}",
    response_model=ApiResponse[DcaRuleResponse],
    summary="更新、暫停或恢復定期定額規則",
    description="欄位修改只影響未來買入；恢復時跳過暫停期間的扣款日。",
    responses={
        401: {"description": "未登入"},
        404: {"description": "規則或帳戶不存在"},
        422: {"description": "輸入不合法或帳戶非新台幣"},
    },
)
async def update_dca_rule(
    recurring_rule_uid: UUID,
    payload: DcaRuleUpdateRequest,
    db: DbSession,
    current_user: CurrentUser,
    today: Today,
) -> ApiResponse[DcaRuleResponse]:
    repo = RecurringRuleRepository(db)
    rule = await repo.find_dca_by_recurring_rule_uid(recurring_rule_uid, current_user.user_uid)
    if rule is None:
        raise NotFoundError(_NOT_FOUND_DETAIL)
    if payload.account_uid is not None:
        await _owned_twd_account(db, payload.account_uid, current_user.user_uid)
    elif payload.is_active is True and not rule.is_active:
        # 刪帳戶時規則會被暫停；帳戶不能用就不讓恢復，否則會變成「啟用中但永遠不產生」
        account = await AccountRepository(db).find_by_account_uid(
            rule.account_uid, current_user.user_uid
        )
        if account is None or account.currency != SupportedCurrency.TWD:
            raise AppError(_ACCOUNT_UNUSABLE_DETAIL, response_code=422, status_code=422)
    asset_name = (
        _validate_asset_name(payload.asset_name) if payload.asset_name is not None else None
    )
    rule = await repo.update_dca_fields(
        rule,
        account_uid=payload.account_uid,
        asset_name=asset_name,
        amount=payload.amount,
        days_of_month=payload.days_of_month,
        fee=payload.fee,
        anchor_date=payload.anchor_date,
        is_active=payload.is_active,
        updated_by=current_user.user_uid,
        today=today,
    )
    return success(data=_to_response(rule, today=today))


@router.delete(
    "/{recurring_rule_uid}",
    response_model=ApiResponse[None],
    summary="刪除定期定額規則（軟刪）",
    description="軟刪規則，不影響已產生的買入、持股或帳戶餘額。",
    responses={401: {"description": "未登入"}, 404: {"description": "規則不存在"}},
)
async def delete_dca_rule(
    recurring_rule_uid: UUID, db: DbSession, current_user: CurrentUser
) -> ApiResponse[None]:
    repo = RecurringRuleRepository(db)
    rule = await repo.find_dca_by_recurring_rule_uid(recurring_rule_uid, current_user.user_uid)
    if rule is None:
        raise NotFoundError(_NOT_FOUND_DETAIL)
    await repo.soft_delete(rule, current_user.user_uid)
    return success(data=None)
