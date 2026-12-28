"""定期定額到期後依成交日均價（沒有時用收盤價）產生估算買入。"""

import logging
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Protocol
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.asset_trade import AssetTrade
from app.models.recurring_rule import RecurringRule
from app.repositories.account_repository import AccountRepository
from app.repositories.asset_trade_repository import AssetTradeRepository
from app.repositories.recurring_rule_repository import RecurringRuleRepository
from app.repositories.stock_close_price_repository import StockClosePriceRepository
from app.services.asset_trade_service import AssetTradeService
from app.services.recurring_service import BACKFILL_WINDOW_DAYS, _generation_start
from app.utils.currency import SupportedCurrency
from app.utils.datetime import API_TZ, now_utc, to_api_tz
from app.utils.dca import dca_due_dates_between, estimate_amount, estimate_shares

logger = logging.getLogger(__name__)
_ESTIMATED_SUFFIX = " 定期定額（估算）"


class AveragePriceSource(Protocol):
    async def get_average(self, ticker: str, trade_date: date) -> Decimal | None: ...


class DcaService:
    def __init__(self, db: AsyncSession, average_source: AveragePriceSource | None = None) -> None:
        self.db = db
        self.average_source = average_source
        self.rule_repo = RecurringRuleRepository(db)
        self.close_repo = StockClosePriceRepository(db)
        self.account_repo = AccountRepository(db)
        self.trade_repo = AssetTradeRepository(db)

    async def generate_due_buys(
        self, *, as_of: date | None = None, wait_for_average: bool = False
    ) -> list[AssetTrade]:
        """`wait_for_average`：當天的均價還沒公布時先不記，留給下一次觸發（收盤後用）。"""
        today = as_of or to_api_tz(now_utc()).date()
        window_start = today - timedelta(days=BACKFILL_WINDOW_DAYS)
        now = datetime.combine(today, datetime.min.time(), tzinfo=API_TZ)
        trade_service = AssetTradeService(self.db, now=lambda: now)
        candidates = await self.rule_repo.list_pending_dca()
        generated: list[AssetTrade] = []

        for candidate, _currency in candidates:
            try:
                start = _generation_start(candidate)
                if start < window_start:
                    old_end = window_start - timedelta(days=1)
                    skipped = dca_due_dates_between(candidate.days_of_month or [], start, old_end)
                    if skipped:
                        logger.warning(
                            "dca_due_dates_skipped_beyond_backfill_window "
                            "rule=%s count=%d first=%s last=%s",
                            candidate.recurring_rule_uid,
                            len(skipped),
                            skipped[0].isoformat(),
                            skipped[-1].isoformat(),
                        )
                    await self._advance_backfill_window(
                        candidate.recurring_rule_uid, window_start, old_end
                    )
                    start = window_start

                for due_date in dca_due_dates_between(candidate.days_of_month or [], start, today):
                    ticker = candidate.asset_name or ""
                    close = await self.close_repo.first_on_or_after(ticker, due_date)
                    if close is None:
                        # 沒有可用收盤價代表仍在等這期的交易日，後續期也不能越過它。
                        break
                    # 對外抓價在鎖規則之前做，不讓網路等待佔住資料列鎖
                    average = (
                        await self.average_source.get_average(ticker, close.trade_date)
                        if self.average_source is not None
                        else None
                    )
                    if average is None and wait_for_average and close.trade_date == today:
                        break
                    trade = await self._generate_for_due_date(
                        candidate.recurring_rule_uid,
                        due_date,
                        trade_service,
                        ticker=ticker,
                        average=average,
                    )
                    if trade is not None:
                        generated.append(trade)
            except Exception:
                logger.warning(
                    "dca_rule_generation_failed rule=%s",
                    candidate.recurring_rule_uid,
                    exc_info=True,
                )
        return generated

    async def _advance_backfill_window(
        self, recurring_rule_uid: UUID, window_start: date, old_end: date
    ) -> None:
        atomic = self.db.begin_nested() if self.db.in_transaction() else self.db.begin()
        async with atomic:
            rule = await self.rule_repo.find_dca_for_update(recurring_rule_uid)
            if rule is not None and _generation_start(rule) < window_start:
                rule.last_generated_date = old_end
                await self.db.flush()

    async def _generate_for_due_date(
        self,
        recurring_rule_uid: UUID,
        due_date: date,
        trade_service: AssetTradeService,
        *,
        ticker: str,
        average: Decimal | None,
    ) -> AssetTrade | None:
        atomic = self.db.begin_nested() if self.db.in_transaction() else self.db.begin()
        async with atomic:
            rule = await self.rule_repo.find_dca_for_update(recurring_rule_uid)
            if rule is None or _generation_start(rule) > due_date:
                return None
            if rule.last_generated_date is not None and rule.last_generated_date >= due_date:
                return None
            account = await self.account_repo.find_by_account_uid(rule.account_uid, rule.user_uid)
            if account is None:
                return None
            if account.currency != SupportedCurrency.TWD:
                self._skip(rule, due_date, "non_twd_account")
                return None

            days = rule.days_of_month
            budget = rule.amount
            fee = rule.fee
            if days is None or budget is None or fee is None:
                return None
            if rule.asset_name != ticker:
                # 抓價後規則被改成別檔標的：均價不適用，留給下一次觸發
                return None
            close = await self.close_repo.first_on_or_after(ticker, due_date)
            if close is None:
                return None
            previous = await self.close_repo.latest_before(ticker, close.trade_date)
            reference_price = previous.close_price if previous is not None else close.close_price
            shares = estimate_shares(budget, reference_price)
            if shares <= 0:
                self._skip(rule, due_date, "zero_shares")
                return None
            amount = estimate_amount(shares, average or close.close_price, fee)
            if await self.trade_repo.has_manual_buy_on_date(
                rule.user_uid, ticker, close.trade_date
            ):
                self._skip(rule, due_date, "manual_buy_exists")
                return None
            latest_trade_date = await self.trade_repo.latest_trade_date_for_ticker(
                rule.user_uid, ticker
            )
            if latest_trade_date is not None and latest_trade_date > close.trade_date:
                self._skip(rule, due_date, "later_trade_exists")
                return None

            result = await trade_service.buy(
                user_uid=rule.user_uid,
                account_uid=rule.account_uid,
                asset_type="stock",
                name=ticker,
                quantity=Decimal(shares),
                unit="股",
                amount=amount,
                trade_date=close.trade_date,
                recurring_rule_uid=rule.recurring_rule_uid,
                description_suffix=_ESTIMATED_SUFFIX,
            )
            rule.last_generated_date = due_date
            await self.db.flush()
            return result.trade

    @staticmethod
    def _skip(rule: RecurringRule, due_date: date, reason: str) -> None:
        logger.warning(
            "dca_due_date_skipped rule=%s due_date=%s reason=%s",
            rule.recurring_rule_uid,
            due_date.isoformat(),
            reason,
        )
        rule.last_generated_date = due_date
