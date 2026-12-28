"""內部排程觸發：production 由 host 端 cron / systemd timer 呼叫（不經 CI，→ CICD-086 排程慣例），
不是給前端呼叫的一般 API，因此不走 `get_current_user`（使用者 JWT），改用獨立 secret 驗證。
"""

import secrets
from typing import Annotated

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_db
from app.clients.stock_average_client import TwseDailyAverageClient
from app.clients.stock_price_client import TwseMisClient
from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.response import success
from app.models.asset_trade import AssetTrade
from app.schemas.response import ApiResponse
from app.services.dca_service import DcaService
from app.services.recurring_service import RecurringService
from app.services.stock_close_service import StockCloseService

router = APIRouter(prefix="/internal")

DbSession = Annotated[AsyncSession, Depends(get_db)]

_UNAUTHORIZED_DETAIL = "內部觸發密鑰無效"


def verify_internal_secret(x_internal_secret: Annotated[str | None, Header()] = None) -> None:
    settings = get_settings()
    if x_internal_secret is None or not secrets.compare_digest(
        x_internal_secret, settings.INTERNAL_TRIGGER_SECRET
    ):
        raise AppError(_UNAUTHORIZED_DETAIL, response_code=401, status_code=401)


async def _generate_dca(db: AsyncSession, *, wait_for_average: bool) -> list[AssetTrade]:
    average_client = TwseDailyAverageClient()
    try:
        return await DcaService(db, average_client).generate_due_buys(
            wait_for_average=wait_for_average
        )
    finally:
        await average_client.aclose()


@router.post(
    "/recurring/run",
    response_model=ApiResponse[dict[str, int]],
    summary="觸發到期的週期性交易產生（含負債定期還款）",
    dependencies=[Depends(verify_internal_secret)],
)
async def run_recurring(db: DbSession) -> ApiResponse[dict[str, int]]:
    generated = await RecurringService(db).generate_due_transactions()
    # 先把固定收支存下來：定期定額若出錯，不連累已經產生的固定收支；
    # 其餘由 get_db() 在回傳後 commit
    await db.commit()
    dca_generated = await _generate_dca(db, wait_for_average=False)
    return success(data={"generated": len(generated), "dca_generated": len(dca_generated)})


@router.post(
    "/stock-close/run",
    response_model=ApiResponse[dict[str, int]],
    summary="抓所有持有台股的收盤價存成快照（每個交易日收盤後觸發，→ ADR-0007）",
    dependencies=[Depends(verify_internal_secret)],
)
async def run_stock_close(db: DbSession) -> ApiResponse[dict[str, int]]:
    client = TwseMisClient()
    try:
        saved = await StockCloseService(db).snapshot(client)
    finally:
        await client.aclose()
    # 先把收盤價存下來：定期定額若出錯讓交易 rollback，當天會被誤判成休市
    await db.commit()
    # 當天均價還沒公布就先不記，由凌晨的 /recurring/run 補（成交日不變）
    dca_generated = await _generate_dca(db, wait_for_average=True)
    return success(data={"saved": saved, "dca_generated": len(dca_generated)})
