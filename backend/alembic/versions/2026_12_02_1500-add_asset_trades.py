"""add_asset_trades

Revision ID: 4eaaa447dbbb
Revises: c440c5f7cd9c
Create Date: 2026-12-02 15:00:00+08:00
"""

import sqlalchemy as sa
from alembic import op

revision = "4eaaa447dbbb"
down_revision = "c440c5f7cd9c"
branch_labels = None
depends_on = None

# 交易類型新增 trade（資產買賣，propose-v1.3.0）。Postgres 沒有 ALTER CHECK，只能 DROP + ADD
# CONSTRAINT（沿用 2026_09_09_1900 轉帳 migration 寫法）；IF EXISTS 讓 round-trip 重跑冪等（DB-051）。
_DROP_TYPE_CHECK = "ALTER TABLE transactions DROP CONSTRAINT IF EXISTS ck_transactions_transaction_type;"
_ADD_TYPE_CHECK = """
ALTER TABLE transactions ADD CONSTRAINT ck_transactions_transaction_type
    CHECK (transaction_type IN ('income', 'expense', 'transfer', 'trade'));
"""
_DOWNGRADE_ADD_TYPE_CHECK = """
ALTER TABLE transactions ADD CONSTRAINT ck_transactions_transaction_type
    CHECK (transaction_type IN ('income', 'expense', 'transfer'));
"""

_DROP_SHAPE_CHECK = "ALTER TABLE transactions DROP CONSTRAINT IF EXISTS ck_transactions_transfer_shape;"
# 買賣列沒有分類、也不是轉帳：三個欄位皆為 NULL
_ADD_SHAPE_CHECK = """
ALTER TABLE transactions ADD CONSTRAINT ck_transactions_transfer_shape
    CHECK (
        (transaction_type IN ('income', 'expense') AND category_uid IS NOT NULL
                                         AND transfer_group_uid IS NULL AND transfer_direction IS NULL)
        OR
        (transaction_type = 'transfer' AND category_uid IS NULL
                                        AND transfer_group_uid IS NOT NULL AND transfer_direction IS NOT NULL)
        OR
        (transaction_type = 'trade' AND category_uid IS NULL
                                     AND transfer_group_uid IS NULL AND transfer_direction IS NULL)
    );
"""
_DOWNGRADE_ADD_SHAPE_CHECK = """
ALTER TABLE transactions ADD CONSTRAINT ck_transactions_transfer_shape
    CHECK (
        (transaction_type <> 'transfer' AND category_uid IS NOT NULL
                                         AND transfer_group_uid IS NULL AND transfer_direction IS NULL)
        OR
        (transaction_type = 'transfer' AND category_uid IS NULL
                                        AND transfer_group_uid IS NOT NULL AND transfer_direction IS NOT NULL)
    );
"""


def upgrade() -> None:
    op.execute(_DROP_SHAPE_CHECK)
    op.execute(_DROP_TYPE_CHECK)
    op.execute(_ADD_TYPE_CHECK)
    op.execute(_ADD_SHAPE_CHECK)

    op.create_table(
        "asset_trades",
        sa.Column("uid", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column(
            "asset_trade_uid",
            sa.Uuid(),
            nullable=False,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("user_uid", sa.Uuid(), nullable=False),
        sa.Column("financial_asset_uid", sa.Uuid(), nullable=False),
        sa.Column("account_uid", sa.Uuid(), nullable=False),
        sa.Column("transaction_uid", sa.Uuid(), nullable=False),
        sa.Column("side", sa.String(4), nullable=False),
        sa.Column("trade_date", sa.Date(), nullable=False),
        sa.Column("input_quantity", sa.Numeric(18, 4), nullable=False),
        sa.Column("input_unit", sa.String(10), nullable=False),
        sa.Column("base_quantity", sa.Numeric(18, 4), nullable=False),
        sa.Column("amount", sa.Numeric(18, 2), nullable=False),
        sa.Column("cost", sa.Numeric(18, 2), nullable=True),
        sa.Column("realized_gain", sa.Numeric(18, 2), nullable=True),
        sa.Column(
            "has_removed_holding", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("updated_by", sa.Uuid(), nullable=True),
        sa.PrimaryKeyConstraint("uid", name="pk_asset_trades"),
        sa.UniqueConstraint("asset_trade_uid", name="uq_asset_trades_asset_trade_uid"),
        sa.UniqueConstraint("transaction_uid", name="uq_asset_trades_transaction_uid"),
        sa.ForeignKeyConstraint(["user_uid"], ["users.user_uid"], name="fk_asset_trades_users"),
        sa.ForeignKeyConstraint(
            ["financial_asset_uid"],
            ["financial_assets.financial_asset_uid"],
            name="fk_asset_trades_financial_assets",
        ),
        sa.ForeignKeyConstraint(
            ["account_uid"], ["accounts.account_uid"], name="fk_asset_trades_accounts"
        ),
        sa.ForeignKeyConstraint(
            ["transaction_uid"],
            ["transactions.transaction_uid"],
            name="fk_asset_trades_transactions",
        ),
        sa.CheckConstraint("side IN ('buy', 'sell')", name="side"),
        sa.CheckConstraint("amount > 0", name="amount_positive"),
        sa.CheckConstraint("input_quantity > 0 AND base_quantity > 0", name="quantity_positive"),
        sa.CheckConstraint(
            "(side = 'buy' AND cost IS NULL AND realized_gain IS NULL "
            "AND has_removed_holding = false) OR "
            "(side = 'sell' AND (cost IS NULL) = (realized_gain IS NULL) "
            "AND (cost IS NULL OR cost >= 0))",
            name="side_shape",
        ),
        if_not_exists=True,
    )
    op.create_index(
        "idx_asset_trades_asset_trade_uid", "asset_trades", ["asset_trade_uid"], if_not_exists=True
    )
    op.create_index("idx_asset_trades_user_uid", "asset_trades", ["user_uid"], if_not_exists=True)
    op.create_index(
        "idx_asset_trades_financial_asset_uid",
        "asset_trades",
        ["financial_asset_uid"],
        if_not_exists=True,
    )
    op.create_index(
        "idx_asset_trades_account_uid", "asset_trades", ["account_uid"], if_not_exists=True
    )
    # 成交清單／已實現損益依使用者 + 成交日期篩選排序；partial 比照查詢永遠帶的 is_deleted = false
    op.create_index(
        "idx_asset_trades_user_uid_trade_date",
        "asset_trades",
        ["user_uid", sa.text("trade_date DESC")],
        postgresql_where=sa.text("is_deleted = false"),
        if_not_exists=True,
    )


def downgrade() -> None:
    # 還原交易類型與形狀約束：資料庫已有 trade 列時會因違反舊約束而失敗，屬預期——不悄悄刪資料
    # （同 2026_09_09_1900 轉帳 migration）。
    op.execute(_DROP_SHAPE_CHECK)
    op.execute(_DROP_TYPE_CHECK)
    op.execute(_DOWNGRADE_ADD_TYPE_CHECK)
    op.execute(_DOWNGRADE_ADD_SHAPE_CHECK)

    # asset_trades 表依 DB-033 / DB-036 不 DROP TABLE（留著，upgrade 以 if_not_exists 冪等）；
    # 索引可 drop（同 2026_11_10_1500 收盤價 migration 慣例）。
    op.drop_index(
        "idx_asset_trades_user_uid_trade_date", table_name="asset_trades", if_exists=True
    )
    op.drop_index("idx_asset_trades_account_uid", table_name="asset_trades", if_exists=True)
    op.drop_index(
        "idx_asset_trades_financial_asset_uid", table_name="asset_trades", if_exists=True
    )
    op.drop_index("idx_asset_trades_user_uid", table_name="asset_trades", if_exists=True)
    op.drop_index("idx_asset_trades_asset_trade_uid", table_name="asset_trades", if_exists=True)
