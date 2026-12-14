"""定期定額規則 API schema；金額使用 Decimal 並序列化為字串（DB-038）。"""

from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import Field, field_serializer, field_validator

from app.schemas.base import ApiInput, ApiSchema
from app.utils.datetime import now_utc, to_api_tz


def _today_in_api_tz() -> date:
    return to_api_tz(now_utc()).date()


def _validate_days(days: list[int]) -> list[int]:
    if not days or len(days) > 28:
        raise ValueError("扣款日必須包含 1～28 個日期")
    if any(day < 1 or day > 28 for day in days):
        raise ValueError("扣款日必須介於 1～28")
    if len(set(days)) != len(days):
        raise ValueError("扣款日不可重複")
    return sorted(days)


class DcaRuleCreateRequest(ApiInput):
    account_uid: UUID = Field(description="扣款的新台幣帳戶")
    asset_name: str = Field(min_length=1, max_length=100, description="台股代號，例如 0056")
    amount: Decimal = Field(gt=0, max_digits=18, decimal_places=2, description="每次預算")
    days_of_month: list[int] = Field(description="每月扣款日，1～28 且不可重複")
    fee: Decimal = Field(default=Decimal("1"), ge=0, max_digits=18, decimal_places=2)
    anchor_date: date = Field(default_factory=_today_in_api_tz, description="起算日（API_TZ）")

    @field_validator("days_of_month")
    @classmethod
    def _sort_days(cls, days: list[int]) -> list[int]:
        return _validate_days(days)


class DcaRuleUpdateRequest(ApiInput):
    account_uid: UUID | None = Field(default=None, description="扣款的新台幣帳戶")
    asset_name: str | None = Field(default=None, min_length=1, max_length=100)
    amount: Decimal | None = Field(default=None, gt=0, max_digits=18, decimal_places=2)
    days_of_month: list[int] | None = None
    fee: Decimal | None = Field(default=None, ge=0, max_digits=18, decimal_places=2)
    anchor_date: date | None = None
    is_active: bool | None = Field(default=None, description="暫停（false）／恢復（true）")

    @field_validator("days_of_month")
    @classmethod
    def _sort_days(cls, days: list[int] | None) -> list[int] | None:
        return None if days is None else _validate_days(days)


class DcaRuleResponse(ApiSchema):
    recurring_rule_uid: UUID
    account_uid: UUID
    asset_name: str
    amount: Decimal
    fee: Decimal
    days_of_month: list[int]
    anchor_date: date
    is_active: bool
    last_generated_date: date | None
    next_due_date: date | None

    @field_serializer("amount", "fee", when_used="json")
    def _money_to_str(self, value: Decimal) -> str:
        return str(value.quantize(Decimal("0.01")))


class DcaRuleListResponse(ApiSchema):
    items: list[DcaRuleResponse]
    total: int
