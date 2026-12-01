"""週期規則的排程計算：純日期運算，無 I/O。

`RecurringService`（產生交易）與 `RecurringRuleRepository`（編輯規則時調整進度）共用；放在
utils 而非 service 模組，是因為 service 依賴 repository，repository 再 import service 會循環。

- `month` 單位：設定日（`anchor_date` 的日部分）超過當月天數時夾到當月最後一天（propose 決議，見
  task-007）。
- `year` 單位：`anchor_date` 為 2/29 時，目標年非閏年比照同一條夾日規則夾到 2/28。
"""

from calendar import isleap, monthrange
from datetime import date, timedelta

from app.models.recurring_rule import RecurringIntervalUnit, RecurringRule


def clamp_day_of_month(year: int, month: int, day_of_month: int) -> int:
    """設定日超過當月天數時夾到當月最後一天（propose 決議）；否則原樣回傳。"""
    last_day_of_month = monthrange(year, month)[1]
    return min(day_of_month, last_day_of_month)


def _months_between(earlier: date, later: date) -> int:
    return (later.year - earlier.year) * 12 + (later.month - earlier.month)


def is_due(rule: RecurringRule, target: date) -> bool:
    """`target` 是否為 `rule` 依 `anchor_date` + `interval_unit` + `interval_count` 算出的到期日。

    （設計見 design-spec §12.3；三種單位分別對應每週 / 每月 / 每年循環）
    """
    anchor = rule.anchor_date
    if target < anchor:
        return False

    if rule.interval_unit == RecurringIntervalUnit.WEEK:
        days_since = (target - anchor).days
        if days_since % 7 != 0:
            return False
        return (days_since // 7) % rule.interval_count == 0

    if rule.interval_unit == RecurringIntervalUnit.MONTH:
        months_since = _months_between(anchor, target)
        if months_since % rule.interval_count != 0:
            return False
        due_day = clamp_day_of_month(target.year, target.month, anchor.day)
        return target.day == due_day

    if rule.interval_unit == RecurringIntervalUnit.YEAR:
        years_since = target.year - anchor.year
        if years_since % rule.interval_count != 0:
            return False
        due_day = anchor.day
        # 2/29 錨定日遇目標年非閏年時，比照 month 單位的夾日規則夾到 2/28
        if anchor.month == 2 and anchor.day == 29 and not isleap(target.year):
            due_day = 28
        return target.month == anchor.month and target.day == due_day

    return False


def due_dates_between(rule: RecurringRule, start: date, end: date) -> list[date]:
    """`[start, end]`（含兩端）之間 `rule` 的所有到期日，由舊到新。"""
    days = (end - start).days + 1
    return [d for d in (start + timedelta(days=i) for i in range(days)) if is_due(rule, d)]


def period_end(interval_unit: RecurringIntervalUnit, day: date) -> date:
    """`day` 所在「同一期」的最後一天：週＝ISO 週（週一到週日）、月＝日曆月、年＝日曆年。"""
    if interval_unit == RecurringIntervalUnit.WEEK:
        return day + timedelta(days=6 - day.weekday())
    if interval_unit == RecurringIntervalUnit.MONTH:
        return day.replace(day=monthrange(day.year, day.month)[1])
    return day.replace(month=12, day=31)


def last_due_date_in_period(rule: RecurringRule, last_generated: date) -> date | None:
    """依 `rule` 目前的排程，回傳 `last_generated` 隔天到其所在「同一期」（以 `rule.interval_unit`
    認定，見 `period_end`）最後一天之間的**最後一個**到期日；沒有則 None。

    用途：同一期已產生後改了起算日 / 週期，新排程在本期剩下的到期日視為本期已付，不再產生。
    """
    end = period_end(rule.interval_unit, last_generated)
    remaining = due_dates_between(rule, last_generated + timedelta(days=1), end)
    return remaining[-1] if remaining else None
