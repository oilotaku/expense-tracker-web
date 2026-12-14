from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_db
from app.core.response import success
from app.models.asset_trade import AssetTrade, AssetTradeSide
from app.models.financial_asset import FinancialAsset
from app.models.user import User
from app.schemas.asset_trade import (
    AssetTradeBuyRequest,
    AssetTradeListResponse,
    AssetTradeResponse,
    AssetTradeResultResponse,
    AssetTradeSellRequest,
    RealizedMonthResponse,
    RealizedSummaryResponse,
)
from app.schemas.financial_asset import FinancialAssetResponse
from app.schemas.response import ApiResponse
from app.services.asset_trade_service import AssetTradeService, TradeResult

router = APIRouter(prefix="/asset-trades")

DbSession = Annotated[AsyncSession, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def get_asset_trade_service(db: DbSession) -> AssetTradeService:
    return AssetTradeService(db)


TradeService = Annotated[AssetTradeService, Depends(get_asset_trade_service)]

_TRADE_ERRORS: Final[dict[int | str, dict[str, object]]] = {
    401: {"description": "未登入"},
    404: {"description": "帳戶或持股不存在（含別人的、已移除的）"},
    422: {
        "description": (
            "外幣帳戶、數量或金額 ≤ 0、成交日期晚於今天、單位或名稱格式不符、賣出超過持有"
        )
    },
}


def _to_response(
    trade: AssetTrade, asset: FinancialAsset, *, deletable: bool
) -> AssetTradeResponse:
    return AssetTradeResponse(
        asset_trade_uid=trade.asset_trade_uid,
        financial_asset_uid=trade.financial_asset_uid,
        account_uid=trade.account_uid,
        asset_type=asset.asset_type,
        asset_name=asset.name,
        side=trade.side,
        trade_date=trade.trade_date,
        input_quantity=trade.input_quantity,
        input_unit=trade.input_unit,
        amount=trade.amount,
        cost=trade.cost,
        realized_gain=trade.realized_gain,
        has_removed_holding=trade.has_removed_holding,
        deletable=deletable,
        is_estimated=trade.recurring_rule_uid is not None,
    )


async def _to_result(service: AssetTradeService, result: TradeResult) -> AssetTradeResultResponse:
    trade, asset = result.trade, result.asset
    return AssetTradeResultResponse(
        trade=_to_response(trade, asset, deletable=await service.is_latest(trade)),
        asset=FinancialAssetResponse.model_validate(asset),
        removed=trade.has_removed_holding,
    )


@router.post(
    "/buy",
    response_model=ApiResponse[AssetTradeResultResponse],
    status_code=201,
    summary="買入資產（扣帳戶、加入或合併持股）",
    responses=_TRADE_ERRORS,
)
async def buy_asset(
    payload: AssetTradeBuyRequest, service: TradeService, current_user: CurrentUser
) -> ApiResponse[AssetTradeResultResponse]:
    result = await service.buy(
        user_uid=current_user.user_uid,
        account_uid=payload.account_uid,
        asset_type=payload.asset_type,
        name=payload.name,
        quantity=payload.input_quantity,
        unit=payload.input_unit,
        amount=payload.amount,
        trade_date=payload.trade_date or service.today(),
    )
    return success(data=await _to_result(service, result), response_code=201)


@router.post(
    "/sell",
    response_model=ApiResponse[AssetTradeResultResponse],
    status_code=201,
    summary="賣出持股（加帳戶、依平均成本算已實現損益）",
    responses=_TRADE_ERRORS,
)
async def sell_asset(
    payload: AssetTradeSellRequest, service: TradeService, current_user: CurrentUser
) -> ApiResponse[AssetTradeResultResponse]:
    result = await service.sell(
        user_uid=current_user.user_uid,
        account_uid=payload.account_uid,
        financial_asset_uid=payload.financial_asset_uid,
        quantity=payload.input_quantity,
        unit=payload.input_unit,
        amount=payload.amount,
        trade_date=payload.trade_date or service.today(),
    )
    return success(data=await _to_result(service, result), response_code=201)


@router.get(
    "",
    response_model=ApiResponse[AssetTradeListResponse],
    summary="成交紀錄清單（成交日期新到舊）",
    responses={401: {"description": "未登入"}, 422: {"description": "side 或 year 格式不符"}},
)
async def list_asset_trades(
    service: TradeService,
    current_user: CurrentUser,
    side: Annotated[AssetTradeSide | None, Query(description="買賣方向：buy／sell")] = None,
    year: Annotated[int | None, Query(ge=2000, le=2100, description="成交年度")] = None,
) -> ApiResponse[AssetTradeListResponse]:
    entries = await service.list_trades(user_uid=current_user.user_uid, side=side, year=year)
    items = [_to_response(e.trade, e.asset, deletable=e.deletable) for e in entries]
    return success(data=AssetTradeListResponse(items=items, total=len(items)))


@router.get(
    "/realized-summary",
    response_model=ApiResponse[RealizedSummaryResponse],
    summary="已實現損益合計（該年 12 個月與全年）",
    responses={401: {"description": "未登入"}, 422: {"description": "year 缺少或格式不符"}},
)
async def get_realized_summary(
    service: TradeService,
    current_user: CurrentUser,
    year: Annotated[int, Query(ge=2000, le=2100, description="年度")],
) -> ApiResponse[RealizedSummaryResponse]:
    summary = await service.realized_summary(user_uid=current_user.user_uid, year=year)
    return success(
        data=RealizedSummaryResponse(
            year=summary.year,
            total=summary.total,
            months=[RealizedMonthResponse(month=m, total=t) for m, t in summary.months],
        )
    )


@router.delete(
    "/{asset_trade_uid}",
    response_model=ApiResponse[None],
    summary="刪除成交紀錄（只能刪該持股最近一筆，帳戶與持股一併還原）",
    responses={
        401: {"description": "未登入"},
        404: {"description": "成交紀錄不存在（含別人的）"},
        409: {"description": "不是該持股最近一筆，或持股／帳戶狀態已變更無法還原"},
    },
)
async def delete_asset_trade(
    asset_trade_uid: UUID, service: TradeService, current_user: CurrentUser
) -> ApiResponse[None]:
    await service.delete(user_uid=current_user.user_uid, asset_trade_uid=asset_trade_uid)
    return success(data=None)
