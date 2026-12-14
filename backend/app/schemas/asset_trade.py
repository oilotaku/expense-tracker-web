"""成交紀錄（買入／賣出）request / response schema。

金額與數量一律 Decimal，JSON 序列化為字串（DB-038）。
"""

from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import Field, field_serializer

from app.models.asset_trade import AssetTradeSide
from app.schemas.base import ApiInput, ApiSchema
from app.schemas.financial_asset import AssetType, FinancialAssetResponse


class AssetTradeBuyRequest(ApiInput):
    account_uid: UUID = Field(description="付款帳戶 uid（只能是新台幣帳戶）")
    asset_type: AssetType = Field(description="資產類型")
    name: str = Field(min_length=1, max_length=100, description="標的名稱／代號", examples=["2330"])
    input_quantity: Decimal = Field(
        gt=0, max_digits=18, decimal_places=4, description="買入數量（依輸入單位）"
    )
    input_unit: str = Field(min_length=1, max_length=10, description="數量單位", examples=["股"])
    amount: Decimal = Field(
        gt=0, max_digits=18, decimal_places=2, description="實付金額（含手續費）"
    )
    trade_date: date | None = Field(default=None, description="成交日期；省略為今天（API_TZ）")


class AssetTradeSellRequest(ApiInput):
    account_uid: UUID = Field(description="入帳帳戶 uid（只能是新台幣帳戶）")
    financial_asset_uid: UUID = Field(description="賣出的持股 uid")
    input_quantity: Decimal = Field(
        gt=0, max_digits=18, decimal_places=4, description="賣出數量（依輸入單位）"
    )
    input_unit: str = Field(min_length=1, max_length=10, description="數量單位", examples=["股"])
    amount: Decimal = Field(
        gt=0, max_digits=18, decimal_places=2, description="實收金額（已扣手續費與證交稅）"
    )
    trade_date: date | None = Field(default=None, description="成交日期；省略為今天（API_TZ）")


class AssetTradeResponse(ApiSchema):
    asset_trade_uid: UUID = Field(description="成交紀錄 uid")
    financial_asset_uid: UUID = Field(description="持股 uid")
    account_uid: UUID = Field(description="帳戶 uid")
    asset_type: AssetType = Field(description="持股資產類型")
    asset_name: str = Field(description="持股名稱")
    side: AssetTradeSide = Field(description="買賣方向：buy／sell")
    trade_date: date = Field(description="成交日期（API_TZ 日曆日）")
    input_quantity: Decimal = Field(description="成交數量（輸入單位）")
    input_unit: str = Field(description="數量單位")
    amount: Decimal = Field(description="實付（買）／實收（賣）金額")
    cost: Decimal | None = Field(description="賣出的成本（平均成本法）；買入或持股無本金時為 null")
    realized_gain: Decimal | None = Field(description="已實現損益；買入或持股無本金時為 null")
    has_removed_holding: bool = Field(description="這筆賣出是否把持股全部賣光（持股已移除）")
    deletable: bool = Field(description="是否為該持股最近一筆成交（可刪除）")
    is_estimated: bool = Field(description="是否為定期定額自動產生的估算買入")

    # 剛建立（尚未從 DB 重讀）的成交保留輸入時的位數，序列化時統一補到欄位精度，與清單一致
    @field_serializer("input_quantity", when_used="json")
    def _quantity_to_str(self, v: Decimal) -> str:
        return str(v.quantize(Decimal("0.0001")))

    @field_serializer("amount", when_used="json")
    def _amount_to_str(self, v: Decimal) -> str:
        return str(v.quantize(Decimal("0.01")))

    @field_serializer("cost", "realized_gain", when_used="json")
    def _optional_amount_to_str(self, v: Decimal | None) -> str | None:
        return None if v is None else str(v.quantize(Decimal("0.01")))


class AssetTradeResultResponse(ApiSchema):
    trade: AssetTradeResponse = Field(description="成交紀錄")
    asset: FinancialAssetResponse = Field(description="成交後的持股；賣光時為移除前的最後狀態")
    removed: bool = Field(description="持股是否已因全部賣出而移除")


class AssetTradeListResponse(ApiSchema):
    items: list[AssetTradeResponse]
    total: int


class RealizedMonthResponse(ApiSchema):
    month: int = Field(description="月份 1..12（依成交日期，API_TZ）")
    total: Decimal = Field(description="該月已實現損益合計")

    @field_serializer("total", when_used="json")
    def _total_to_str(self, v: Decimal) -> str:
        return str(v)


class RealizedSummaryResponse(ApiSchema):
    year: int = Field(description="年度")
    total: Decimal = Field(description="全年已實現損益合計")
    months: list[RealizedMonthResponse] = Field(description="1..12 月，沒有賣出的月份為 0")

    @field_serializer("total", when_used="json")
    def _total_to_str(self, v: Decimal) -> str:
        return str(v)
