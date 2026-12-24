"""淨資產彙總 API：帳戶 + 股票 / 貴金屬金融資產 + 負債混合案例。

外部報價（`pricing_service`）以假物件取代（`app.dependency_overrides`），不打外部網路
（→ AGENTS.md § Testing）；`app/api/deps.py` 特意把 `PricingService` 的建構拆成獨立的
`get_pricing_service` dependency 正是為了讓這裡可以整段替換掉（原本定義在 `net_worth.py`，
帳戶幣別換算上線後 `dashboard.py` 也需要同一份匯率服務，搬到 `deps.py` 共用，
→ `test_dashboard.py` 用同一個 override 目標）。
"""

from collections.abc import Callable
from decimal import Decimal

import pytest
from httpx import AsyncClient

from app.api.deps import get_pricing_service
from app.clients.metal_price_client import MetalSymbol
from app.clients.stock_price_client import TwseMisTimeoutError
from app.main import app

_PASSWORD = "correct horse battery"


async def _register_and_login(client: AsyncClient, email: str) -> None:
    payload = {"email": email, "password": _PASSWORD}
    await client.post("/api/v1/auth/register", json=payload)
    res = await client.post("/api/v1/auth/login", json=payload)
    assert res.status_code == 200


class _FakePricingService:
    """固定回傳事先給定的台股 / 美股 / 基金 / 貴金屬單價 / 匯率，驗證彙總數字用，不含任何 I/O。"""

    def __init__(
        self,
        stock_prices: dict[str, Decimal] | None = None,
        us_stock_prices: dict[str, Decimal] | None = None,
        metal_prices: dict[MetalSymbol, Decimal] | None = None,
        exchange_rates: dict[tuple[str, str], Decimal] | None = None,
        fund_prices: dict[str, Decimal] | None = None,
    ) -> None:
        self._stock_prices = stock_prices or {}
        self._us_stock_prices = us_stock_prices or {}
        self._fund_prices = fund_prices or {}
        self._metal_prices = metal_prices or {}
        self._exchange_rates = exchange_rates or {}

    async def get_stock_price(self, ticker: str) -> Decimal:
        return self._stock_prices[ticker]

    async def get_stock_prices(self, tickers: list[str]) -> dict[str, Decimal]:
        return {ticker: self._stock_prices[ticker] for ticker in tickers}

    async def get_us_stock_price(self, ticker: str) -> Decimal:
        return self._us_stock_prices[ticker]

    async def get_fund_price(self, fund_id: str) -> Decimal:
        return self._fund_prices[fund_id]

    async def get_metal_price_per_mace(self, symbol: MetalSymbol) -> Decimal:
        return self._metal_prices[symbol]

    async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
        if base == quote:
            return Decimal(1)
        return self._exchange_rates[(base, quote)]


class _TimeoutPricingService:
    """模擬外部報價來源逾時：任何報價呼叫都拋出 client 層的逾時例外。"""

    async def get_stock_price(self, ticker: str) -> Decimal:
        raise TwseMisTimeoutError()

    async def get_stock_prices(self, tickers: list[str]) -> dict[str, Decimal]:
        raise TwseMisTimeoutError()

    async def get_us_stock_price(self, ticker: str) -> Decimal:
        raise TwseMisTimeoutError()

    async def get_fund_price(self, fund_id: str) -> Decimal:
        raise TwseMisTimeoutError()

    async def get_metal_price_per_mace(self, symbol: MetalSymbol) -> Decimal:
        raise TwseMisTimeoutError()

    async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
        raise TwseMisTimeoutError()


class _CountingBatchPricingService:
    """記錄 `get_stock_prices` 每次批次呼叫收到的股號清單，用來驗證
    `net_worth_service.compute()` 把持有的多檔不同股票合併成一次批次查詢，而非逐檔呼叫
    （→ net_worth_service.py 模組頂註解「效能」第二輪；使用者實測回報「持有多檔不同股票時
    淨資產卡片仍然很慢」後的修法——第一輪的平行化對「同一來源、不同標的」沒有幫助，因為
    `TwseMisClient` 內部的自我限速鎖是同一個 client 實例共用，只有真正合併成一次外部請求
    才能避開）。"""

    def __init__(self) -> None:
        self.stock_batch_calls: list[list[str]] = []

    async def get_stock_price(self, ticker: str) -> Decimal:
        raise AssertionError("預期走批次查詢 get_stock_prices，不應呼叫單檔 get_stock_price")

    async def get_stock_prices(self, tickers: list[str]) -> dict[str, Decimal]:
        self.stock_batch_calls.append(list(tickers))
        return {ticker: Decimal("600.00") for ticker in tickers}

    async def get_us_stock_price(self, ticker: str) -> Decimal:
        return Decimal("0")

    async def get_fund_price(self, fund_id: str) -> Decimal:
        return Decimal("0")

    async def get_metal_price_per_mace(self, symbol: MetalSymbol) -> Decimal:
        return Decimal("0")

    async def get_exchange_rate(self, base: str, quote: str) -> Decimal:
        return Decimal(1)


def _override_pricing(factory: Callable[[], object]) -> None:
    # get_pricing_service 回傳型別是 PricingService，但 FastAPI dependency override 只在意
    # 呼叫時期的實際物件是否具備相同介面（duck typing），故 lambda 回傳假物件即可
    app.dependency_overrides[get_pricing_service] = factory


async def test_get_net_worth_without_jwt_returns_401(client: AsyncClient) -> None:
    res = await client.get("/api/v1/net-worth")
    assert res.status_code == 401


async def test_net_worth_with_no_data_is_zero(client: AsyncClient) -> None:
    await _register_and_login(client, "networth-empty@example.com")
    _override_pricing(lambda: _FakePricingService())

    res = await client.get("/api/v1/net-worth")
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["total_assets"] == "0.00"
    # v1.8.0：沒有用到舊價時的預設值（→ ADR-0012）
    assert body["prices_stale"] is False
    assert body["prices_as_of"] is None
    assert body["total_liabilities"] == "0.00"
    assert body["net_worth"] == "0.00"
    assert body["accounts"] == []


async def test_net_worth_converts_foreign_currency_account_to_twd(client: AsyncClient) -> None:
    await _register_and_login(client, "networth-foreign-currency@example.com")
    _override_pricing(lambda: _FakePricingService(exchange_rates={("USD", "TWD"): Decimal("31.5")}))

    twd_res = await client.post(
        "/api/v1/accounts",
        json={"name": "現金", "balance": "1000.00", "color": "#8B6ED6", "icon": "wallet"},
    )
    assert twd_res.status_code == 201
    usd_res = await client.post(
        "/api/v1/accounts",
        json={
            "name": "美金帳戶",
            "balance": "100.00",
            "color": "#3E8FD0",
            "icon": "bank",
            "currency": "USD",
        },
    )
    assert usd_res.status_code == 201
    usd_account_uid = usd_res.json()["data"]["account_uid"]

    res = await client.get("/api/v1/net-worth")
    assert res.status_code == 200
    body = res.json()["data"]
    # 1000 TWD + 100 USD * 31.5 = 1000 + 3150 = 4150
    assert body["total_assets"] == "4150.00"
    assert body["net_worth"] == "4150.00"

    # 帳戶總覽額外顯示外幣帳戶換算 NT$（使用者回報需求）：只有非 TWD 帳戶出現在 accounts，
    # TWD 帳戶（現金）本身就是 TWD 金額，不需要換算，不會出現在這個清單裡
    assert len(body["accounts"]) == 1
    assert body["accounts"][0]["account_uid"] == usd_account_uid
    assert body["accounts"][0]["converted_balance"] == "3150.00"


async def test_net_worth_mixed_account_stock_metal_and_liability(client: AsyncClient) -> None:
    await _register_and_login(client, "networth-mixed@example.com")

    account_res = await client.post(
        "/api/v1/accounts",
        json={"name": "現金", "balance": "10000.00", "color": "#8B6ED6", "icon": "wallet"},
    )
    assert account_res.status_code == 201

    stock_res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "stock",
            "name": "2330",
            "input_quantity": "2",
            "input_unit": "張",
            "principal_amount": "60000.00",
        },
    )
    assert stock_res.status_code == 201
    assert Decimal(stock_res.json()["data"]["base_quantity"]) == Decimal("2000")  # 1 張=1000 股

    us_stock_res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "us_stock",
            "name": "AAPL",
            "input_quantity": "10",
            "input_unit": "股",
            "principal_amount": "40000.00",
        },
    )
    assert us_stock_res.status_code == 201
    # 美股沒有「張」概念，輸入量即基本單位量，不需換算（→ ADR-0003 / unit_conversion.py）
    assert Decimal(us_stock_res.json()["data"]["base_quantity"]) == Decimal("10")

    fund_res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "fund",
            "name": "B16,009",
            "input_quantity": "10",
            "input_unit": "單位",
            "principal_amount": "10000.00",
        },
    )
    assert fund_res.status_code == 201
    # 基金只有「單位」，輸入量即基本單位量（→ ADR-0005 / unit_conversion.py）
    assert Decimal(fund_res.json()["data"]["base_quantity"]) == Decimal("10")

    metal_res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "metal",
            "name": "黃金",
            "input_quantity": "5",
            "input_unit": "錢",
            "principal_amount": "30000.00",
        },
    )
    assert metal_res.status_code == 201
    assert Decimal(metal_res.json()["data"]["base_quantity"]) == Decimal("5")

    liability_res = await client.post(
        "/api/v1/liabilities", json={"name": "信貸", "amount": "500000.00"}
    )
    assert liability_res.status_code == 201

    _override_pricing(
        lambda: _FakePricingService(
            stock_prices={"2330": Decimal("600.00")},
            us_stock_prices={"AAPL": Decimal("5000.00")},  # 已含 USD→TWD 換算（→ ADR-0003）
            fund_prices={"B16,009": Decimal("1500.00")},  # 已含 EUR→TWD 換算（→ ADR-0005）
            metal_prices={"XAU": Decimal("8000.00")},
        )
    )

    res = await client.get("/api/v1/net-worth")
    assert res.status_code == 200
    body = res.json()["data"]

    # 總資產 = 10000.00（帳戶）+ 2000 股 * 600.00（台股市值 1,200,000.00）
    #        + 10 股 * 5000.00（美股市值 50,000.00）
    #        + 10 單位 * 1500.00（基金市值 15,000.00）
    #        + 5 錢 * 8000.00（黃金市值 40,000.00） = 1,315,000.00
    assert body["total_assets"] == "1315000.00"
    assert body["total_liabilities"] == "500000.00"
    assert body["net_worth"] == "815000.00"
    assert Decimal(body["total_assets"]) - Decimal(body["total_liabilities"]) == Decimal(
        body["net_worth"]
    )

    # 每筆資產的市值與對比本金的漲跌幅（→ NetWorthAssetItem）
    assets_by_name = {item["name"]: item for item in body["assets"]}
    stock_item = assets_by_name["2330"]
    assert stock_item["market_value"] == "1200000.00"
    assert stock_item["principal_amount"] == "60000.00"
    # (1200000 - 60000) / 60000 * 100 = 1900.00%
    assert stock_item["gain_percent"] == "1900.00"

    us_stock_item = assets_by_name["AAPL"]
    assert us_stock_item["market_value"] == "50000.00"
    assert us_stock_item["principal_amount"] == "40000.00"
    # (50000 - 40000) / 40000 * 100 = 25.00%
    assert us_stock_item["gain_percent"] == "25.00"

    fund_item = assets_by_name["B16,009"]
    assert fund_item["market_value"] == "15000.00"
    assert fund_item["principal_amount"] == "10000.00"
    # (15000 - 10000) / 10000 * 100 = 50.00%
    assert fund_item["gain_percent"] == "50.00"

    metal_item = assets_by_name["黃金"]
    assert metal_item["market_value"] == "40000.00"
    assert metal_item["principal_amount"] == "30000.00"
    # (40000 - 30000) / 30000 * 100 = 33.333...% → 33.33
    assert metal_item["gain_percent"] == "33.33"


async def test_net_worth_batches_all_stock_tickers_into_a_single_pricing_call(
    client: AsyncClient,
) -> None:
    """持有多檔不同股票（含同一股號分次持有）時，只需要一次 `get_stock_prices` 批次呼叫，
    不是逐檔呼叫（→ net_worth_service.py 模組頂註解「效能」第二輪）。這是使用者實測回報
    「持有多檔不同股票時淨資產卡片仍然很慢」的修法——第一輪把逐筆序列 `await` 改成
    `asyncio.gather` 平行發起（見同模組上一段記錄），對這個情境沒有實際幫助：
    `TwseMisClient` 內部的自我限速鎖是同一個 client 實例共用，不同股號的查詢即使平行發起
    仍會被同一個鎖排隊序列化，持有檔數越多疊加等待越久；真正的解法是把查詢方式本身改成
    批次（TWSE MIS 的 `ex_ch` 支援 `|` 分隔多檔一次查詢，→ ADR-0001 補充），不論持有幾檔
    都只需要固定次數的外部呼叫。
    """
    await _register_and_login(client, "networth-stock-batch@example.com")

    # "2330" 分兩次新增（例：分批買進）；新增時會合併成同一筆，批次查詢仍只帶一次
    for _ in range(2):
        res = await client.post(
            "/api/v1/financial-assets",
            json={
                "asset_type": "stock",
                "name": "2330",
                "input_quantity": "1",
                "input_unit": "張",
                "principal_amount": "60000.00",
            },
        )
        assert res.status_code == 201

    for ticker in ("2317", "2454"):
        res = await client.post(
            "/api/v1/financial-assets",
            json={
                "asset_type": "stock",
                "name": ticker,
                "input_quantity": "1",
                "input_unit": "張",
                "principal_amount": "60000.00",
            },
        )
        assert res.status_code == 201

    fake = _CountingBatchPricingService()
    _override_pricing(lambda: fake)

    res = await client.get("/api/v1/net-worth")

    assert res.status_code == 200
    assert len(fake.stock_batch_calls) == 1  # 只打一次批次查詢，不是逐檔呼叫
    # 3 個不同標的（2330 分兩筆持有 + 2317 + 2454），去重後批次查詢帶 3 檔而非 4 檔
    assert sorted(fake.stock_batch_calls[0]) == ["2317", "2330", "2454"]


@pytest.mark.parametrize(
    "case,bad_ticker", [("name", "聯發科"), ("en", "TSM"), ("short", "23"), ("long", "23300000")]
)
async def test_create_stock_asset_rejects_non_numeric_ticker(
    client: AsyncClient, case: str, bad_ticker: str
) -> None:
    """`name` 是報價查詢用的證券代號，收公司名稱／英文代號等非 4-6 位數字一律 422，
    避免建立後每次算淨資產都因查無報價而失敗（真實案例：使用者輸入「聯發科」而非「2454」）。
    """
    # email local-part 避免直接塞中文（EmailStr 可能不允許），改用 case 這個 ASCII 識別字。
    await _register_and_login(client, f"networth-bad-ticker-{case}@example.com")
    res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "stock",
            "name": bad_ticker,
            "input_quantity": "1",
            "input_unit": "股",
            "principal_amount": "1000.00",
        },
    )
    assert res.status_code == 422
    assert res.json()["success"] is False


@pytest.mark.parametrize(
    "case,bad_ticker",
    [("tw_style", "2330"), ("lowercase", "aapl"), ("too_long", "TOOLONG"), ("with_space", "AA PL")],
)
async def test_create_us_stock_asset_rejects_non_ticker_format(
    client: AsyncClient, case: str, bad_ticker: str
) -> None:
    """美股代號須為 1-5 位大寫英文字母（選配 `.字母` 後綴），拒絕台股代號格式、小寫、
    超長或含空白（→ validate_name_for_asset_type / ADR-0003）。
    """
    await _register_and_login(client, f"networth-bad-us-ticker-{case}@example.com")
    res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "us_stock",
            "name": bad_ticker,
            "input_quantity": "1",
            "input_unit": "股",
            "principal_amount": "1000.00",
        },
    )
    assert res.status_code == 422
    assert res.json()["success"] is False


async def test_create_us_stock_asset_rejects_lot_unit(client: AsyncClient) -> None:
    """美股沒有「張」的整手概念，只收「股」（→ 使用者確認，本次 session；ADR-0003）。"""
    await _register_and_login(client, "networth-us-stock-no-lot@example.com")
    res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "us_stock",
            "name": "AAPL",
            "input_quantity": "1",
            "input_unit": "張",
            "principal_amount": "1000.00",
        },
    )
    assert res.status_code == 422
    assert res.json()["success"] is False


async def test_create_fund_asset_rejects_non_unit_unit(client: AsyncClient) -> None:
    """基金只收「單位」（→ ADR-0005）。"""
    await _register_and_login(client, "networth-fund-no-share@example.com")
    res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "fund",
            "name": "A16003",
            "input_quantity": "1",
            "input_unit": "股",
            "principal_amount": "1000.00",
        },
    )
    assert res.status_code == 422
    assert res.json()["success"] is False


@pytest.mark.parametrize(
    "label,name",
    [("with_space", "A16 003"), ("chinese", "群益馬拉松"), ("empty_suffix", "B16,")],
)
async def test_create_fund_asset_rejects_bad_id(client: AsyncClient, label: str, name: str) -> None:
    """基金代號必須是鉅亨網 cnyesId 格式（→ ADR-0005）；名稱、空白、殘缺逗號尾碼都擋在 422。"""
    await _register_and_login(client, f"networth-fund-bad-id-{label}@example.com")
    res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "fund",
            "name": name,
            "input_quantity": "1",
            "input_unit": "單位",
            "principal_amount": "1000.00",
        },
    )
    assert res.status_code == 422
    assert res.json()["success"] is False


async def test_net_worth_unsupported_metal_name_returns_422(client: AsyncClient) -> None:
    await _register_and_login(client, "networth-unsupported-metal@example.com")
    create_res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": "metal",
            "name": "白金",
            "input_quantity": "1",
            "input_unit": "錢",
            "principal_amount": "1000.00",
        },
    )
    assert create_res.status_code == 201
    _override_pricing(lambda: _FakePricingService())

    res = await client.get("/api/v1/net-worth")
    assert res.status_code == 422
    assert res.json()["success"] is False


@pytest.mark.parametrize(
    "asset_type,name",
    [("stock", "2330"), ("us_stock", "AAPL"), ("fund", "B16,009"), ("metal", "黃金")],
)
async def test_net_worth_pricing_timeout_returns_clear_non_5xx_error(
    client: AsyncClient, asset_type: str, name: str
) -> None:
    """外部報價來源逾時時，整個彙總請求需回傳明確錯誤（非整個服務以未預期例外崩潰成通用 500）。"""
    await _register_and_login(client, f"networth-timeout-{asset_type}@example.com")
    unit = {"metal": "錢", "fund": "單位"}.get(asset_type, "股")
    create_res = await client.post(
        "/api/v1/financial-assets",
        json={
            "asset_type": asset_type,
            "name": name,
            "input_quantity": "1",
            "input_unit": unit,
            "principal_amount": "1000.00",
        },
    )
    assert create_res.status_code == 201

    _override_pricing(lambda: _TimeoutPricingService())

    res = await client.get("/api/v1/net-worth")
    body = res.json()

    assert res.status_code < 500  # 明確錯誤，非「伺服器發生錯誤」的通用 500 崩潰
    assert res.status_code == 424
    assert body["success"] is False
    assert body["detail"] == "報價服務暫時無法使用，請稍後再試"


async def test_net_worth_foreign_currency_pricing_timeout_returns_424(client: AsyncClient) -> None:
    await _register_and_login(client, "networth-currency-timeout@example.com")
    res = await client.post(
        "/api/v1/accounts",
        json={
            "name": "美金帳戶",
            "balance": "100.00",
            "color": "#8B6ED6",
            "icon": "wallet",
            "currency": "USD",
        },
    )
    assert res.status_code == 201

    _override_pricing(lambda: _TimeoutPricingService())

    res = await client.get("/api/v1/net-worth")
    body = res.json()
    assert res.status_code == 424
    assert body["success"] is False


async def test_s160_04_net_worth_accounts_follow_custom_order(client: AsyncClient) -> None:
    """v1.6.0：淨資產的帳戶清單（只列外幣帳戶）照使用者自訂順序（→ ADR-0011）。"""
    await _register_and_login(client, "s160-04-networth@example.com")
    _override_pricing(
        lambda: _FakePricingService(
            exchange_rates={("USD", "TWD"): Decimal("31.5"), ("JPY", "TWD"): Decimal("0.2")}
        )
    )
    uids: list[str] = []
    for name, currency in [("日幣", "JPY"), ("美金", "USD")]:
        res = await client.post(
            "/api/v1/accounts",
            json={
                "name": name,
                "balance": "100.00",
                "color": "#3E8FD0",
                "icon": "bank",
                "currency": currency,
            },
        )
        assert res.status_code == 201
        uids.append(res.json()["data"]["account_uid"])
    jpy, usd = uids
    defaults = [
        item["account_uid"]
        for item in (await client.get("/api/v1/accounts")).json()["data"]["items"]
        if item["account_uid"] not in uids
    ]
    res = await client.put("/api/v1/accounts/order", json={"account_uids": [usd, *defaults, jpy]})
    assert res.status_code == 200

    body = (await client.get("/api/v1/net-worth")).json()["data"]
    assert [item["account_uid"] for item in body["accounts"]] == [usd, jpy]
