from calendar import monthrange
from datetime import date, timedelta
from decimal import ROUND_FLOOR, Decimal

DCA_PRICE_BUFFER = Decimal("1.05")


def dca_due_dates_between(days_of_month: list[int], start: date, end: date) -> list[date]:
    if start > end:
        return []
    days = set(days_of_month)
    total_days = (end - start).days
    return [
        current
        for offset in range(total_days + 1)
        if (current := start + timedelta(days=offset)).day in days
    ]


def next_dca_due_date(days_of_month: list[int], on_or_after: date) -> date:
    year = on_or_after.year
    month = on_or_after.month
    while True:
        last_day = monthrange(year, month)[1]
        for day in sorted(days_of_month):
            if day <= last_day:
                candidate = date(year, month, day)
                if candidate >= on_or_after:
                    return candidate
        if month == 12:
            year += 1
            month = 1
        else:
            month += 1


def estimate_shares(budget: Decimal, reference_close: Decimal) -> int:
    shares = budget / (reference_close * DCA_PRICE_BUFFER)
    return int(shares.to_integral_value(rounding=ROUND_FLOOR))


def estimate_amount(shares: int, price: Decimal, fee: Decimal) -> Decimal:
    # 券商交割憑單的價金是無條件捨去到元
    trade_value = (Decimal(shares) * price).quantize(Decimal("1"), rounding=ROUND_FLOOR)
    return trade_value + fee
