from collections.abc import Sequence
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import CursorResult, Select, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.financial_asset import FinancialAsset


def _locked(stmt: Select[tuple[FinancialAsset]]) -> Select[tuple[FinancialAsset]]:
    """`SELECT ... FOR UPDATE`：同一持股的買賣互斥。populate_existing 讓等到鎖之後讀到的是別的
    transaction 剛 commit 的新值，而不是 session identity map 裡的舊物件。"""
    return stmt.with_for_update().execution_options(populate_existing=True)


class FinancialAssetRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(
        self,
        user_uid: UUID,
        asset_type: str,
        name: str,
        input_quantity: Decimal,
        input_unit: str,
        base_quantity: Decimal,
        principal_amount: Decimal | None,
        created_by: UUID,
    ) -> FinancialAsset:
        asset = FinancialAsset(
            user_uid=user_uid,
            asset_type=asset_type,
            name=name,
            input_quantity=input_quantity,
            input_unit=input_unit,
            base_quantity=base_quantity,
            principal_amount=principal_amount,
            created_by=created_by,
            updated_by=created_by,
        )
        self.db.add(asset)
        await self.db.flush()
        return asset

    async def list_by_user_uid(self, user_uid: UUID) -> Sequence[FinancialAsset]:
        stmt = (
            select(FinancialAsset)
            .where(FinancialAsset.user_uid == user_uid, FinancialAsset.is_deleted.is_(False))
            .order_by(FinancialAsset.created_at)
        )
        return (await self.db.execute(stmt)).scalars().all()

    async def find_active_by_name(
        self, user_uid: UUID, asset_type: str, name: str, *, for_update: bool = False
    ) -> FinancialAsset | None:
        """同一使用者、同資產類型、同名稱(忽略前後空白與大小寫)的未刪除資產;新增時用來合併。

        既有資料可能已有多筆同名(合併上線前建立的),取最早建立的那筆。`for_update` 時鎖住該列
        (→ `_locked`)。
        """
        stmt = (
            select(FinancialAsset)
            .where(
                FinancialAsset.user_uid == user_uid,
                FinancialAsset.asset_type == asset_type,
                func.lower(func.trim(FinancialAsset.name)) == name.strip().lower(),
                FinancialAsset.is_deleted.is_(False),
            )
            .order_by(FinancialAsset.created_at)
            .limit(1)
        )
        if for_update:
            stmt = _locked(stmt)
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def find_by_financial_asset_uid(
        self, financial_asset_uid: UUID, user_uid: UUID, *, for_update: bool = False
    ) -> FinancialAsset | None:
        # 同時以 user_uid 收斂：非本人的資產視同不存在（回 404，不洩漏存在性）
        stmt = select(FinancialAsset).where(
            FinancialAsset.financial_asset_uid == financial_asset_uid,
            FinancialAsset.user_uid == user_uid,
            FinancialAsset.is_deleted.is_(False),
        )
        if for_update:
            stmt = _locked(stmt)
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def find_by_financial_asset_uid_including_deleted(
        self, financial_asset_uid: UUID, user_uid: UUID, *, for_update: bool = False
    ) -> FinancialAsset | None:
        """含已軟刪：刪除「把持股賣光」的那筆成交時要把持股恢復（→ AssetTradeService.delete）。"""
        stmt = select(FinancialAsset).where(
            FinancialAsset.financial_asset_uid == financial_asset_uid,
            FinancialAsset.user_uid == user_uid,
        )
        if for_update:
            stmt = _locked(stmt)
        return (await self.db.execute(stmt)).scalar_one_or_none()

    async def set_position(
        self,
        asset: FinancialAsset,
        *,
        input_quantity: Decimal,
        input_unit: str,
        base_quantity: Decimal,
        principal_amount: Decimal | None,
        is_deleted: bool,
        updated_by: UUID,
    ) -> FinancialAsset:
        """買賣與還原用：數量、本金（可為空）與是否移除一次寫回，不像 `update_fields` 略過 None。"""
        asset.input_quantity = input_quantity
        asset.input_unit = input_unit
        asset.base_quantity = base_quantity
        asset.principal_amount = principal_amount
        asset.is_deleted = is_deleted
        asset.updated_by = updated_by
        await self.db.flush()
        return asset

    async def update_fields(
        self,
        asset: FinancialAsset,
        *,
        name: str | None,
        input_quantity: Decimal | None,
        input_unit: str | None,
        base_quantity: Decimal | None,
        principal_amount: Decimal | None,
        updated_by: UUID,
    ) -> FinancialAsset:
        if name is not None:
            asset.name = name
        # input_quantity / input_unit / base_quantity 只要三者任一有變就會一起帶入（換算在
        # API 層先算好，→ financial_assets.py），此處只負責寫回。
        if input_quantity is not None:
            asset.input_quantity = input_quantity
        if input_unit is not None:
            asset.input_unit = input_unit
        if base_quantity is not None:
            asset.base_quantity = base_quantity
        if principal_amount is not None:
            asset.principal_amount = principal_amount
        asset.updated_by = updated_by
        await self.db.flush()
        return asset

    async def soft_delete(self, financial_asset_uid: UUID, user_uid: UUID) -> bool:
        result = await self.db.execute(
            update(FinancialAsset)
            .where(
                FinancialAsset.financial_asset_uid == financial_asset_uid,
                FinancialAsset.user_uid == user_uid,
                FinancialAsset.is_deleted.is_(False),
            )
            .values(is_deleted=True, updated_at=func.now(), updated_by=user_uid)
        )
        # CursorResult 帶 rowcount；execute() 對非 Select 的公開型別是 Result[Any]（SQLAlchemy
        # 自身 stub 如此），此處只收斂到有 rowcount 的子類，不影響其餘查詢的型別安全
        return cast(CursorResult[Any], result).rowcount > 0
