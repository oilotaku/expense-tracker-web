"""報價服務的生命週期：整個 app 共用一個實例，不在每個請求重建。

`PricingService()` 建構時會建立 5 個 `httpx.AsyncClient`（各自載入一次 TLS 憑證庫），在正式機
實測約 47ms 且卡住 event loop；原本 `get_pricing_service` 每個請求都重建一次，Dashboard 三支
彙總 API 與淨資產因此各多 47ms，而且建立的 client 從未關閉（→ fixed.md）。
"""

import pytest
from httpx import AsyncClient
from starlette.requests import Request

from app.api.deps import get_pricing_service
from app.core.db import AsyncSessionLocal
from app.main import app
from app.services.pricing_service import PricingService


def _request() -> Request:
    return Request({"type": "http", "app": app, "headers": []})


async def test_pricing_service_is_shared_across_requests(client: AsyncClient) -> None:
    first = get_pricing_service(_request())
    second = get_pricing_service(_request())

    assert isinstance(first, PricingService)
    assert first is second
    assert first is app.state.pricing_service


async def test_shared_pricing_service_opens_its_own_sessions_for_price_quotes(
    client: AsyncClient,
) -> None:
    """背景查價與寫 `price_quotes` 不能沿用請求的 session（→ ADR-0012）。"""
    service: PricingService = app.state.pricing_service

    assert service._quote_session_factory is AsyncSessionLocal


class _RecordingClient:
    def __init__(self) -> None:
        self.closed = False

    async def aclose(self) -> None:
        self.closed = True


async def test_aclose_closes_every_client() -> None:
    clients = [_RecordingClient() for _ in range(5)]
    service = PricingService(
        redis=None,
        stock_client=clients[0],  # type: ignore[arg-type]
        us_stock_client=clients[1],  # type: ignore[arg-type]
        gold_client=clients[2],  # type: ignore[arg-type]
        fx_client=clients[3],  # type: ignore[arg-type]
        fund_client=clients[4],  # type: ignore[arg-type]
    )

    await service.aclose()

    assert all(c.closed for c in clients)


async def test_pricing_service_closed_on_shutdown(monkeypatch: pytest.MonkeyPatch) -> None:
    closed: list[PricingService] = []

    async def _record(self: PricingService) -> None:
        closed.append(self)

    monkeypatch.setattr(PricingService, "aclose", _record)

    async with app.router.lifespan_context(app):
        service = app.state.pricing_service
        assert closed == []

    assert closed == [service]
