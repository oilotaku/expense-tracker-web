"""週期性交易產生：依 `RecurringRule.anchor_date` + `interval_unit` + `interval_count` 算出下一次
執行日，到期時產生一筆 `Transaction`（design-spec §12.3）。

- 到期日判斷（月底夾日、2/29 夾日、`interval_count`）在 `app.utils.recurring_schedule`；`month`
  單位的「設定日」由 `anchor_date` 的日部分提供，不再讀舊欄位 `day_of_month`。
- 冪等與補產生（v1.2.0）：`RecurringRule.last_generated_date` 記錄最近一次已產生的到期日。每次執行
  從「起算日」到今天逐日找出到期日，每個到期日產生一筆、交易日期用**到期日**，產生後把
  `last_generated_date` 推進到該到期日——同一規則同一到期日只會產生一筆，排程漏跑的日子下次補上。
  起算日取下列最晚者：`last_generated_date` 隔天（為 NULL 時改用規則建立日的**隔天**：不回頭產生
  建立前的日期，也不產生建立當天——「記一筆＋固定收支」會在建立規則的同時手動記一筆當天的交易，
  隔天排程若再補建立當天那期就會重複記帳）、`anchor_date`、今天往回 31 天；早於 31 天下限的
  到期日不產生，每條規則只記一筆 warning，並把 `last_generated_date` 推進到下限前一天（之後不再
  重複警告）。舊欄位 `last_generated_year_month` 照舊寫入但不再用來過濾。
- 編輯規則改了起算日 / 週期時，新排程在 `last_generated_date` 所在同一期剩下的到期日視為本期已付
  （由 `RecurringRuleRepository.update_fields` 推進進度，→ `last_due_date_in_period`），避免同一期
  產生兩筆。
- 「今天」「建立日」以 `Settings.API_TZ`（使用者日曆）認定，不是 UTC（→ CORE-041）；每個到期日的跨表
  寫入（transactions + recurring_rules + liabilities）包在同一個 transaction 邊界內（→ BE-038）。
- `liability_uid` 有值的規則（負債定期還款）：交易金額改為 `min(rule.amount, liability.amount)`，
  讀取負債時 `SELECT ... FOR UPDATE` 鎖列避免併發扣款算錯餘額；還清（金額等於負債剩餘金額）時
  負債保留、金額歸 0（顯示「已還清」），本規則軟刪，之後的到期日（含同一次補產生的）不再產生；
  負債已是 0 時不產生交易、直接軟刪規則。綁在外幣帳戶上的（API 已擋，只會是舊資料）跳過不產生、
  不推進 `last_generated_date`，今天到期時記 warning，負債一律以新台幣計。
"""

import logging
from datetime import date, datetime, time, timedelta

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.liability import Liability
from app.models.recurring_rule import RecurringRule
from app.models.transaction import Transaction
from app.repositories.liability_repository import LiabilityRepository
from app.repositories.recurring_rule_repository import RecurringRuleRepository
from app.repositories.transaction_repository import TransactionRepository
from app.services.liability_service import is_repayable_account_currency
from app.utils.datetime import API_TZ, now_utc, to_api_tz, to_utc
from app.utils.recurring_schedule import clamp_day_of_month, due_dates_between, is_due

logger = logging.getLogger(__name__)

# 一次最多往回補產生的天數（propose-v1.2.0）；更早的到期日只記 log、不產生
BACKFILL_WINDOW_DAYS = 31


class RecurringService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.repo = RecurringRuleRepository(db)
        self.transaction_repo = TransactionRepository(db)
        self.liability_repo = LiabilityRepository(db)

    async def generate_due_transactions(self, *, as_of: date | None = None) -> list[Transaction]:
        """對每條啟用中的規則，補產生起算日到今天之間每個尚未產生的到期日各一筆交易（冪等）。

        `as_of` 供測試指定「今天」；未指定時取 `now_utc()` 轉 `API_TZ` 的日曆日期。
        """
        today = as_of or to_api_tz(now_utc()).date()
        window_start = today - timedelta(days=BACKFILL_WINDOW_DAYS)
        candidates = await self.repo.list_pending_as_of(today)

        generated: list[Transaction] = []
        for rule, account_currency in candidates:
            if rule.liability_uid is not None and not is_repayable_account_currency(
                account_currency
            ):
                if is_due(rule, today):
                    logger.warning(
                        "recurring_liability_rule_skipped_foreign_currency_account"
                        " rule=%s currency=%s",
                        rule.recurring_rule_uid,
                        account_currency,
                    )
                continue

            start = _generation_start(rule)
            if start < window_start:
                _warn_skipped_due_dates(rule, start, window_start - timedelta(days=1))
                # 超出範圍的到期日視為已處理：推進進度，範圍內沒有到期日時（如年單位）才不會每天
                # 重複記同一筆 warning
                rule.last_generated_date = window_start - timedelta(days=1)
                await self.db.flush()
                start = window_start
            for due_date in due_dates_between(rule, start, today):
                transaction = await self._generate_for_rule(rule, due_date)
                if transaction is not None:
                    generated.append(transaction)
                if rule.is_deleted:
                    # 還清 / 負債已消失而停用：之後的到期日不再產生
                    break
        return generated

    async def _generate_for_rule(self, rule: RecurringRule, due_date: date) -> Transaction | None:
        # 交易日期＝規則到期日在 API_TZ 的當地午夜，轉存 UTC（內部層一律 UTC，→ CORE-043/044）
        if rule.category_uid is None:
            # 沒有分類的只有定期定額規則（由 DcaService 產生買入），查詢端已排除；這裡只是防禦
            return None
        transaction_date = to_utc(datetime.combine(due_date, time.min, tzinfo=API_TZ))

        atomic = self.db.begin_nested() if self.db.in_transaction() else self.db.begin()
        async with atomic:
            liability: Liability | None = None
            if rule.liability_uid is not None:
                liability = await self.liability_repo.get_for_update(rule.liability_uid)
                if liability is not None and liability.amount <= 0:
                    # 負債已還清：不產生 0 元交易，規則失去意義直接停用
                    rule.is_deleted = True
                    rule.updated_by = rule.user_uid
                    await self.db.flush()
                    return None

            amount = min(rule.amount, liability.amount) if liability is not None else rule.amount

            transaction, _tags = await self.transaction_repo.create(
                user_uid=rule.user_uid,
                account_uid=rule.account_uid,
                category_uid=rule.category_uid,
                transaction_date=transaction_date,
                description=rule.description,
                amount=amount,
                transaction_type=rule.transaction_type,
                payment_method=rule.payment_method,
                tag_names=[],
                created_by=rule.user_uid,
            )
            rule.last_generated_date = due_date
            rule.last_generated_year_month = _year_month(due_date)

            if liability is not None:
                paid_off = await self.liability_repo.apply_repayment(
                    liability, amount, rule.user_uid
                )
                if paid_off:
                    rule.is_deleted = True
                    rule.updated_by = rule.user_uid
            elif rule.liability_uid is not None:
                # 負債已被使用者手動刪除但規則還在：規則失去意義，停止之後再嘗試產生
                rule.is_deleted = True
                rule.updated_by = rule.user_uid

            await self.db.flush()
        return transaction


def _generation_start(rule: RecurringRule) -> date:
    """未套 31 天下限的起算日：`last_generated_date` 的隔天與 `anchor_date` 取較晚者。

    `last_generated_date` 為 NULL（從未產生過）時改用建立日（`API_TZ`）的隔天：建立當天不產生，
    避免與建立規則當下手動記的那筆（「記一筆＋固定收支」）重複。
    """
    if rule.last_generated_date is not None:
        last_handled = rule.last_generated_date
    else:
        last_handled = to_api_tz(rule.created_at).date()
    return max(last_handled + timedelta(days=1), rule.anchor_date)


def _warn_skipped_due_dates(rule: RecurringRule, start: date, end: date) -> None:
    skipped = due_dates_between(rule, start, end)
    if skipped:
        logger.warning(
            "recurring_due_dates_skipped_beyond_backfill_window rule=%s count=%d first=%s last=%s",
            rule.recurring_rule_uid,
            len(skipped),
            skipped[0].isoformat(),
            skipped[-1].isoformat(),
        )


def _year_month(d: date) -> str:
    return f"{d.year:04d}-{d.month:02d}"


__all__ = ["RecurringService", "clamp_day_of_month", "is_due"]
