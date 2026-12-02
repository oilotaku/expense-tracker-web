"""持股數量與本金的換算、合併、拆分：純計算，無 I/O。

「新增持股」（`api/v1/financial_assets.py`）與買賣（`AssetTradeService`）共用同一套規則，
單位換算本身在 `app.utils.unit_conversion`。
"""

from decimal import ROUND_HALF_UP, Decimal

from app.models.financial_asset import FinancialAsset
from app.schemas.financial_asset import AssetType
from app.utils.unit_conversion import (
    FundUnit,
    MetalUnit,
    StockUnit,
    UsStockUnit,
    fund_to_units,
    metal_to_mace,
    stock_to_shares,
    us_stock_to_shares,
)

_CENT = Decimal("0.01")

BASE_UNIT: dict[str, str] = {
    "stock": StockUnit.SHARE.value,
    "us_stock": UsStockUnit.SHARE.value,
    "metal": MetalUnit.MACE.value,
    "fund": FundUnit.UNIT.value,
}


def to_base_quantity(asset_type: AssetType, quantity: Decimal, unit: str) -> Decimal:
    """依 asset_type 挑選對應的純換算函式（→ app.utils.unit_conversion）。"""
    if asset_type == "stock":
        return stock_to_shares(quantity, StockUnit(unit))
    if asset_type == "us_stock":
        return us_stock_to_shares(quantity, UsStockUnit(unit))
    if asset_type == "fund":
        return fund_to_units(quantity, FundUnit(unit))
    return metal_to_mace(quantity, MetalUnit(unit))


def merged_quantity(
    existing: FinancialAsset,
    asset_type: AssetType,
    input_quantity: Decimal,
    input_unit: str,
    base_quantity: Decimal,
) -> tuple[Decimal, str, Decimal]:
    """合併數量,回傳 (input_quantity, input_unit, base_quantity)。

    單位相同就直接相加輸入數量;單位不同(如 張 + 股)改以基本單位記錄。
    """
    total_base = existing.base_quantity + base_quantity
    if existing.input_unit == input_unit:
        return existing.input_quantity + input_quantity, input_unit, total_base
    return total_base, BASE_UNIT[asset_type], total_base


def merged_principal(existing: Decimal | None, added: Decimal | None) -> Decimal | None:
    """成本:兩邊都有就相加;只有一邊有就用那一邊;都沒有維持空值。"""
    if existing is None:
        return added
    if added is None:
        return existing
    return existing + added


def quantity_in_unit(
    asset_type: AssetType, unit: str, base_quantity: Decimal
) -> tuple[Decimal, str]:
    """把基本單位數量用 `unit` 表示,回傳 (input_quantity, input_unit)。

    不足 `unit` 整數倍時(例:原本以「張」記、賣掉 500 股後剩 1,500 股)改用基本單位表示。
    """
    per_unit = to_base_quantity(asset_type, Decimal(1), unit)
    if base_quantity % per_unit == 0:
        return base_quantity / per_unit, unit
    return base_quantity, BASE_UNIT[asset_type]


def sell_cost(
    principal: Decimal | None, sell_base_quantity: Decimal, held_base_quantity: Decimal
) -> Decimal | None:
    """平均成本法:賣出部分的成本 = 本金 × 賣出量 ÷ 持有量(皆為基本單位);本金為空時回 None。

    四捨五入(ROUND_HALF_UP)到分的是「剩餘本金」,成本 = 本金 − 剩餘本金:分次賣完時成本加總
    恰為原本金,且本金 1,000 的 3 股逐股賣出得 333.33／333.33／333.34(propose-v1.3.0
    S130-06;若直接對成本四捨五入,第二筆 666.67 ÷ 2 = 333.335 會進位成 333.34)。剩餘本金
    至少保留 0.01(持股本金必須 > 0)。全部賣出時成本 = 全部本金。
    """
    if principal is None:
        return None
    if sell_base_quantity >= held_base_quantity:
        return principal
    remaining_base_quantity = held_base_quantity - sell_base_quantity
    remaining = (principal * remaining_base_quantity / held_base_quantity).quantize(
        _CENT, rounding=ROUND_HALF_UP
    )
    return principal - max(remaining, _CENT)
