"""把「已用收入／支出記下的股票買賣」轉成 `trade`（一次性工具，propose-v1.3.0 / task-004）。

只補成交紀錄與損益：**帳戶餘額與持股都不動**（錢早已在當時的收支裡進出了）。不經
`AssetTradeService.buy/sell`（那會動帳戶與持股），直接改交易列並建成交紀錄。

執行方式（在 backend 目錄）::

    uv run python -m app.scripts.convert_legacy_trades <對照檔.json>            # dry-run，不寫入
    uv run python -m app.scripts.convert_legacy_trades <對照檔.json> --apply    # 寫入

對照檔（不進 repo）是 JSON 陣列，每筆一個物件::

    [
      {"transaction_uid": "<交易 uid>", "financial_asset_uid": "<持股 uid>",
       "side": "buy", "quantity": "100", "unit": "股"}
    ]

- `side`：`buy`（對應 expense 交易）或 `sell`（對應 income 交易）；`quantity` 為正數，用字串避免
  浮點誤差；`unit` 為該持股類型允許的輸入單位（台股 張／股…）。
- 檢查：交易、持股屬同一使用者；帳戶為 TWD；賣出數量不超過持股數量（持股即使已軟刪，仍用其本金與
  數量）。已是 `trade` 或已有成交紀錄的交易標「已轉換」並略過，所以可重複執行。
- 轉換：交易類型改 `trade`、分類改 NULL、描述改成與新買賣相同格式
  （買入／賣出 {名稱} {數量}{單位}）；
  成交日期 = 原交易時間的 API_TZ 日曆日；賣出成本依 `asset_quantity.sell_cost`，損益 = 金額 − 成本，
  `has_removed_holding` = 持股已軟刪且賣出數量等於持股數量。交易時間、持股、帳戶不動。
- 全部在同一個 DB transaction：任一筆不合規就整批不寫、結束碼 1；檔案或格式錯誤結束碼 2；
  成功 0。不加 `--apply` 時同樣算一遍並印出預計結果，但最後回滾。
"""

import argparse
import asyncio
import json
import sys
from collections.abc import Callable, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Literal, cast
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

import app.models  # noqa: F401  單獨執行時載入全部 model，外鍵指到的表（users 等）才解析得到
from app.core.db import AsyncSessionLocal
from app.models.account import Account
from app.models.asset_trade import AssetTrade, AssetTradeSide
from app.models.financial_asset import FinancialAsset
from app.models.transaction import Transaction, TransactionType
from app.repositories.asset_trade_repository import AssetTradeRepository
from app.schemas.financial_asset import AssetType, validate_unit_for_asset_type
from app.services.asset_quantity import sell_cost, to_base_quantity
from app.services.asset_trade_service import _format_quantity  # 描述格式與新買賣共用同一份
from app.utils.currency import SupportedCurrency
from app.utils.datetime import to_api_tz

ItemStatus = Literal["converted", "already_converted"]

_EXPECTED_TYPE = {
    AssetTradeSide.BUY: TransactionType.EXPENSE,
    AssetTradeSide.SELL: TransactionType.INCOME,
}


@dataclass(frozen=True)
class TradeMapping:
    transaction_uid: UUID
    financial_asset_uid: UUID
    side: AssetTradeSide
    quantity: Decimal
    unit: str


@dataclass(frozen=True)
class ItemResult:
    """`converted` 在 dry-run 表示「將轉換」；`realized_gain` 買入為 None。"""

    transaction_uid: UUID
    status: ItemStatus
    side: AssetTradeSide
    description: str
    amount: Decimal
    cost: Decimal | None
    realized_gain: Decimal | None


@dataclass(frozen=True)
class BalanceChange:
    account_uid: UUID
    before: Decimal
    after: Decimal


@dataclass(frozen=True)
class ConversionSummary:
    applied: bool
    items: list[ItemResult]
    balances: list[BalanceChange]


class ConversionError(Exception):
    """對照檔有不合規的項目；`errors` 為逐項說明，整批不寫入。"""

    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


def parse_mappings(raw: str) -> list[TradeMapping]:
    """解析對照檔內容；格式錯誤丟 ValueError。"""
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as e:
        raise ValueError(f"對照檔不是合法 JSON：{e}") from e
    if not isinstance(data, list) or not data:
        raise ValueError("對照檔必須是非空的 JSON 陣列")
    mappings: list[TradeMapping] = []
    for index, entry in enumerate(data, start=1):
        try:
            quantity = Decimal(str(entry["quantity"]))
            if not quantity.is_finite() or quantity <= 0:
                raise ValueError("quantity 必須為正數")
            unit = entry["unit"]
            if not isinstance(unit, str) or not unit:
                raise ValueError("unit 必須為非空字串")
            mappings.append(
                TradeMapping(
                    transaction_uid=UUID(entry["transaction_uid"]),
                    financial_asset_uid=UUID(entry["financial_asset_uid"]),
                    side=AssetTradeSide(entry["side"]),
                    quantity=quantity,
                    unit=unit,
                )
            )
        except (KeyError, TypeError, ValueError, InvalidOperation) as e:
            raise ValueError(f"第 {index} 筆格式錯誤：{e!r}") from e
    return mappings


@dataclass
class _Plan:
    mapping: TradeMapping
    transaction: Transaction
    asset: FinancialAsset
    description: str
    base_quantity: Decimal
    trade_date: date
    cost: Decimal | None
    has_removed_holding: bool


async def convert_legacy_trades(
    db: AsyncSession, mappings: Sequence[TradeMapping], *, apply: bool
) -> ConversionSummary:
    """檢查全部對照後轉換；任一筆不合規丟 `ConversionError`（未寫入任何資料）。

    `apply=False` 時照樣在 savepoint 內算完並回滾，回傳預計結果。呼叫端自行決定外層 transaction。
    """
    seen: set[UUID] = set()
    errors: list[str] = []
    entries: list[tuple[TradeMapping, Transaction, bool]] = []  # (對照, 交易, 已轉換)
    for mapping in mappings:
        if mapping.transaction_uid in seen:
            errors.append(f"交易 {mapping.transaction_uid} 在對照檔中重複")
            continue
        seen.add(mapping.transaction_uid)
        tx = await _find_transaction(db, mapping.transaction_uid)
        if tx is None:
            errors.append(f"交易 {mapping.transaction_uid} 不存在或已刪除")
            continue
        converted = tx.transaction_type is TransactionType.TRADE or (
            await _find_trade(db, tx.transaction_uid) is not None
        )
        entries.append((mapping, tx, converted))

    account_uids = list(dict.fromkeys(tx.account_uid for _, tx, _ in entries))
    before = {uid: await _balance(db, uid) for uid in account_uids}

    plans: dict[UUID, _Plan] = {}
    for mapping, tx, converted in entries:
        if converted:
            continue
        try:
            plans[tx.transaction_uid] = await _plan(db, mapping, tx)
        except ValueError as e:
            errors.append(f"交易 {mapping.transaction_uid}：{e}")
    if errors:
        raise ConversionError(errors)

    nested = await db.begin_nested()
    try:
        items: list[ItemResult] = []
        repo = AssetTradeRepository(db)
        for mapping, tx, converted in entries:
            if converted:
                items.append(await _existing_item(db, mapping, tx))
                continue
            plan = plans[tx.transaction_uid]
            gain = tx.amount - plan.cost if plan.cost is not None else None
            tx.transaction_type = TransactionType.TRADE
            tx.category_uid = None
            tx.description = plan.description
            tx.updated_by = tx.user_uid
            await db.flush()
            await repo.create(
                user_uid=tx.user_uid,
                financial_asset_uid=mapping.financial_asset_uid,
                account_uid=tx.account_uid,
                transaction_uid=tx.transaction_uid,
                side=mapping.side,
                trade_date=plan.trade_date,
                input_quantity=mapping.quantity,
                input_unit=mapping.unit,
                base_quantity=plan.base_quantity,
                amount=tx.amount,
                cost=plan.cost,
                realized_gain=gain,
                has_removed_holding=plan.has_removed_holding,
                created_by=tx.user_uid,
            )
            items.append(
                ItemResult(
                    transaction_uid=tx.transaction_uid,
                    status="converted",
                    side=mapping.side,
                    description=plan.description,
                    amount=tx.amount,
                    cost=plan.cost,
                    realized_gain=gain,
                )
            )
        balances = [
            BalanceChange(uid, before[uid], await _balance(db, uid)) for uid in account_uids
        ]
    except BaseException:
        await nested.rollback()
        raise
    if apply:
        await nested.commit()
    else:
        await nested.rollback()
    return ConversionSummary(applied=apply, items=items, balances=balances)


async def _find_transaction(db: AsyncSession, transaction_uid: UUID) -> Transaction | None:
    stmt = (
        select(Transaction)
        .where(Transaction.transaction_uid == transaction_uid, Transaction.is_deleted.is_(False))
        .with_for_update()
    )
    return (await db.execute(stmt)).scalar_one_or_none()


async def _find_trade(db: AsyncSession, transaction_uid: UUID) -> AssetTrade | None:
    stmt = select(AssetTrade).where(AssetTrade.transaction_uid == transaction_uid)
    return (await db.execute(stmt)).scalar_one_or_none()


async def _balance(db: AsyncSession, account_uid: UUID) -> Decimal:
    stmt = select(Account.balance).where(Account.account_uid == account_uid)
    return (await db.execute(stmt)).scalar_one()


async def _existing_item(db: AsyncSession, mapping: TradeMapping, tx: Transaction) -> ItemResult:
    trade = await _find_trade(db, tx.transaction_uid)
    return ItemResult(
        transaction_uid=tx.transaction_uid,
        status="already_converted",
        side=trade.side if trade is not None else mapping.side,
        description=tx.description,
        amount=tx.amount,
        cost=trade.cost if trade is not None else None,
        realized_gain=trade.realized_gain if trade is not None else None,
    )


async def _plan(db: AsyncSession, mapping: TradeMapping, tx: Transaction) -> _Plan:
    """檢查單筆並算出轉換內容；不合規丟 ValueError（訊息給人看）。"""
    stmt = (
        select(FinancialAsset)
        .where(FinancialAsset.financial_asset_uid == mapping.financial_asset_uid)
        .with_for_update()
    )
    asset = (await db.execute(stmt)).scalar_one_or_none()
    if asset is None:
        raise ValueError(f"持股 {mapping.financial_asset_uid} 不存在")
    if asset.user_uid != tx.user_uid:
        raise ValueError("交易與持股不屬於同一使用者")
    expected = _EXPECTED_TYPE[mapping.side]
    if tx.transaction_type is not expected:
        raise ValueError(
            f"{mapping.side.value} 必須對應 {expected.value} 交易，"
            f"實際為 {tx.transaction_type.value}"
        )
    account_stmt = select(Account.currency).where(Account.account_uid == tx.account_uid)
    if (await db.execute(account_stmt)).scalar_one() != SupportedCurrency.TWD.value:
        raise ValueError("帳戶不是新台幣帳戶")

    asset_type = cast(AssetType, asset.asset_type)
    validate_unit_for_asset_type(asset_type, mapping.unit)
    base_quantity = to_base_quantity(asset_type, mapping.quantity, mapping.unit)
    cost: Decimal | None = None
    removes_holding = False
    if mapping.side is AssetTradeSide.SELL:
        if base_quantity > asset.base_quantity:
            raise ValueError("賣出數量超過持股數量")
        cost = sell_cost(asset.principal_amount, base_quantity, asset.base_quantity)
        removes_holding = asset.is_deleted and base_quantity == asset.base_quantity
    verb = "買入" if mapping.side is AssetTradeSide.BUY else "賣出"
    return _Plan(
        mapping=mapping,
        transaction=tx,
        asset=asset,
        description=f"{verb} {asset.name} {_format_quantity(mapping.quantity)}{mapping.unit}",
        base_quantity=base_quantity,
        trade_date=to_api_tz(tx.transaction_date).date(),
        cost=cost,
        has_removed_holding=removes_holding,
    )


def _format_summary(summary: ConversionSummary) -> str:
    labels = {
        "converted": "已轉換" if summary.applied else "將轉換",
        "already_converted": "已轉換（略過）",
    }
    lines = ["模式：" + ("--apply 已寫入" if summary.applied else "dry-run（未寫入）")]
    for item in summary.items:
        gain = f"損益 {item.realized_gain:+,.2f}" if item.realized_gain is not None else "無損益"
        lines.append(
            f"[{labels[item.status]}] {item.transaction_uid} {item.description} "
            f"金額 {item.amount:,.2f} {gain}"
        )
    for change in summary.balances:
        lines.append(f"帳戶 {change.account_uid} 餘額 {change.before:,.2f} -> {change.after:,.2f}")
    return "\n".join(lines)


async def run(
    argv: Sequence[str],
    *,
    session_factory: Callable[[], AbstractAsyncContextManager[AsyncSession]] = AsyncSessionLocal,
) -> int:
    """CLI 本體：回傳結束碼（0 成功、1 對照檔有不合規項目、2 檔案或格式錯誤）。"""
    parser = argparse.ArgumentParser(
        prog="python -m app.scripts.convert_legacy_trades",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        description=__doc__,
    )
    parser.add_argument("mapping_file", type=Path, help="對照檔 JSON 路徑")
    parser.add_argument("--apply", action="store_true", help="真的寫入（預設 dry-run）")
    args = parser.parse_args(list(argv))

    try:
        mappings = parse_mappings(args.mapping_file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        print(f"錯誤：{e}", file=sys.stderr)
        return 2

    try:
        async with session_factory() as session:
            async with session.begin_nested() if session.in_transaction() else session.begin():
                summary = await convert_legacy_trades(session, mappings, apply=args.apply)
    except ConversionError as e:
        print("對照檔有不合規項目，整批未寫入：", file=sys.stderr)
        for error in e.errors:
            print(f"  - {error}", file=sys.stderr)
        return 1
    print(_format_summary(summary))
    return 0


def main() -> None:
    sys.exit(asyncio.run(run(sys.argv[1:])))


if __name__ == "__main__":
    main()
