"""帳戶幣別換算成 TWD：Dashboard 彙總與預算摘要共用同一套換算與匯率失敗處理（424），
避免兩頁對同一預算算出不同的已花金額。"""

from decimal import Decimal

from app.core.exceptions import AppError
from app.services.pricing_service import PricingService


class PricingUnavailableError(AppError):
    """非 TWD 帳戶所需的匯率外部來源逾時 / 失敗（非本服務崩潰），
    同 `net_worth_service.NetWorthPricingUnavailableError` 的既有處理慣例（424，非 5xx）。"""

    def __init__(
        self, detail: str = "匯率服務暫時無法使用，收支金額可能不準確，請稍後再試"
    ) -> None:
        super().__init__(
            detail, response_code=424, status_code=424, error_code="DASHBOARD_PRICING_UNAVAILABLE"
        )


class TwdConverter:
    def __init__(self, pricing_service: PricingService) -> None:
        self._pricing_service = pricing_service

    async def to_twd(self, amount: Decimal, currency: str) -> Decimal:
        if currency == "TWD" or amount == 0:
            return amount
        try:
            rate = await self._pricing_service.get_exchange_rate(currency, "TWD")
        except AppError as e:
            raise PricingUnavailableError() from e
        return amount * rate
