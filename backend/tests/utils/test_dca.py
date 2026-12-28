from datetime import date
from decimal import Decimal

from app.utils.dca import (
    dca_due_dates_between,
    estimate_amount,
    estimate_shares,
    next_dca_due_date,
)


def test_s150_05_estimates_shares_and_amount() -> None:
    assert estimate_shares(Decimal("3000"), Decimal("36.00")) == 79
    assert estimate_amount(79, Decimal("36.40"), Decimal("1")) == Decimal("2876")


def test_s150_12_estimates_shares_and_amount_without_previous_close() -> None:
    assert estimate_shares(Decimal("3000"), Decimal("36.40")) == 78
    assert estimate_amount(78, Decimal("36.40"), Decimal("1")) == Decimal("2840")


def test_amount_truncates_trade_value_like_broker() -> None:
    # 10 × 36.48 = 364.8，價金捨去為 364，再加手續費 1
    assert estimate_amount(10, Decimal("36.48"), Decimal("1")) == Decimal("365")


def test_s150_14_budget_below_one_share_returns_zero() -> None:
    assert estimate_shares(Decimal("30"), Decimal("36.00")) == 0


def test_s150_05_due_dates_include_endpoints_and_sort() -> None:
    assert dca_due_dates_between([5, 15, 25], date(2027, 1, 1), date(2027, 2, 10)) == [
        date(2027, 1, 5),
        date(2027, 1, 15),
        date(2027, 1, 25),
        date(2027, 2, 5),
    ]
    assert dca_due_dates_between([5, 15, 25], date(2027, 2, 10), date(2027, 1, 1)) == []


def test_s150_05_next_due_date_returns_first_matching_calendar_day() -> None:
    assert next_dca_due_date([5, 15, 25], date(2027, 1, 16)) == date(2027, 1, 25)
