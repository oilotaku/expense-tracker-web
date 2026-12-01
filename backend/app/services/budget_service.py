"""預算花費彙總 service：即時加總同分類、同期間（依 API_TZ 計算日曆邊界）的支出交易，依帳戶幣別
換算成 TWD（與 Dashboard 共用 `TwdConverter`）後與上限比較。"""

from decimal import Decimal

from app.models.budget import Budget
from app.repositories.budget_repository import BudgetRepository
from app.schemas.budget import BudgetSummaryResponse
from app.services.pricing_service import PricingService
from app.services.twd_converter import TwdConverter
from app.utils.datetime import period_bounds_utc

_CENTS = Decimal("0.01")


class BudgetService:
    def __init__(self, budget_repo: BudgetRepository, pricing_service: PricingService) -> None:
        self._budget_repo = budget_repo
        self._converter = TwdConverter(pricing_service)

    async def get_summary(self, budget: Budget) -> BudgetSummaryResponse:
        date_from, date_to = period_bounds_utc(budget.period_type.value)
        subtotals = await self._budget_repo.sum_expense_amount_by_currency(
            budget.user_uid, budget.category_uid, date_from, date_to
        )
        spent = Decimal("0")
        for currency, subtotal in subtotals:
            spent += await self._converter.to_twd(subtotal, currency)
        spent_amount = spent.quantize(_CENTS)
        return BudgetSummaryResponse(
            budget_uid=budget.budget_uid,
            category_uid=budget.category_uid,
            period_type=budget.period_type,
            limit_amount=budget.limit_amount,
            spent_amount=spent_amount,
            remaining_amount=budget.limit_amount - spent_amount,
            is_over_budget=spent_amount > budget.limit_amount,
        )
