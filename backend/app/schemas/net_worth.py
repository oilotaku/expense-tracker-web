"""淨資產彙總 response schema：金額一律 Decimal，JSON 序列化為字串（DB-038）。"""

from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import Field, field_serializer

from app.schemas.base import ApiSchema
from app.schemas.financial_asset import AssetType


class NetWorthAssetItem(ApiSchema):
    """單筆金融資產的即時市值與漲跌幅：`gain_percent` 需要 `principal_amount`（本金）才能算，
    舊資產列若本金為 null 則回 None（前端不顯示漲跌幅，非 0%，區分「不適用」與「真的沒漲跌」）。
    """

    financial_asset_uid: UUID
    asset_type: AssetType
    name: str
    market_value: Decimal
    principal_amount: Decimal | None
    gain_percent: Decimal | None

    @field_serializer("market_value", when_used="json")
    def _market_value_to_str(self, v: Decimal) -> str:
        return str(v)

    @field_serializer("principal_amount", when_used="json")
    def _principal_amount_to_str(self, v: Decimal | None) -> str | None:
        return None if v is None else str(v)

    @field_serializer("gain_percent", when_used="json")
    def _gain_percent_to_str(self, v: Decimal | None) -> str | None:
        return None if v is None else str(v)


class NetWorthAccountItem(ApiSchema):
    """外幣帳戶換算成 TWD 後的金額（→ AGENTS.md 使用者回報「帳戶總覽外幣要額外顯示換算
    NT$」）：只有非 TWD 帳戶才會出現在 `NetWorthResponse.accounts`，TWD 帳戶本身就是 TWD
    金額，不需要換算、前端也不需要另外顯示，故不占用回應體積。
    """

    account_uid: UUID
    converted_balance: Decimal

    @field_serializer("converted_balance", when_used="json")
    def _converted_balance_to_str(self, v: Decimal) -> str:
        return str(v)


class NetWorthResponse(ApiSchema):
    total_assets: Decimal
    total_liabilities: Decimal
    net_worth: Decimal
    assets: list[NetWorthAssetItem]
    accounts: list[NetWorthAccountItem]
    prices_stale: bool = Field(
        ...,
        description="這次結果有沒有用到舊價（報價快取過期時先用 7 天內上一次成功查到的價格，"
        "同時在背景查新價；稍後再查一次即可拿到新價）",
        examples=[False],
    )
    prices_as_of: datetime | None = Field(
        ...,
        description="用到的舊價中最舊那一筆的查價時間；沒有用到舊價時為 null",
        examples=["2026-12-23T14:05:00+08:00"],
    )

    @field_serializer("total_assets", when_used="json")
    def _total_assets_to_str(self, v: Decimal) -> str:
        return str(v)

    @field_serializer("total_liabilities", when_used="json")
    def _total_liabilities_to_str(self, v: Decimal) -> str:
        return str(v)

    @field_serializer("net_worth", when_used="json")
    def _net_worth_to_str(self, v: Decimal) -> str:
        return str(v)
