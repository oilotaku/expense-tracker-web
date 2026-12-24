"""add_price_quotes

v1.8.0 淨資產先回舊值、背景更新（→ ADR-0012）：每個標的最近一次成功查到的報價，只新增一張空表，不回填。

Revision ID: b8a0de180001
Revises: a6c0de160001
Create Date: 2026-12-23 23:30:00+08:00
"""

import sqlalchemy as sa
from alembic import op

revision = "b8a0de180001"
down_revision = "a6c0de160001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 不歸屬使用者；未刪除列中 (kind, symbol) 唯一，一個標的一列。
    op.create_table(
        "price_quotes",
        sa.Column("uid", sa.BigInteger(), autoincrement=True, nullable=False),
        sa.Column(
            "price_quote_uid",
            sa.Uuid(),
            nullable=False,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("symbol", sa.String(64), nullable=False),
        sa.Column("price", sa.Numeric(38, 18), nullable=False),
        sa.Column("fetched_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("is_deleted", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column("updated_by", sa.Uuid(), nullable=True),
        sa.PrimaryKeyConstraint("uid", name="pk_price_quotes"),
        sa.UniqueConstraint("price_quote_uid", name="uq_price_quotes_price_quote_uid"),
        sa.CheckConstraint("price > 0", name="ck_price_quotes_price_positive"),
        sa.CheckConstraint(
            "kind IN ('stock', 'us_stock', 'fund', 'metal', 'fx')",
            name="ck_price_quotes_kind_known",
        ),
        if_not_exists=True,
    )
    op.create_index(
        "idx_price_quotes_price_quote_uid",
        "price_quotes",
        ["price_quote_uid"],
        if_not_exists=True,
    )
    op.create_index(
        "uq_price_quotes_kind_symbol",
        "price_quotes",
        ["kind", "symbol"],
        unique=True,
        postgresql_where=sa.text("is_deleted = false"),
        if_not_exists=True,
    )


def downgrade() -> None:
    # 依 DB-033 / DB-036 不刪資料表；只移除索引，資料表留著（同 add_stock_close_prices 的慣例）。
    # upgrade 用 if_not_exists，所以 downgrade 後再 upgrade 仍可通過（→ DB-050）。
    op.drop_index("uq_price_quotes_kind_symbol", table_name="price_quotes", if_exists=True)
    op.drop_index("idx_price_quotes_price_quote_uid", table_name="price_quotes", if_exists=True)
