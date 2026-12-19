"""add_account_sort_order

v1.6.0 帳戶自訂順序（→ ADR-0011）：只加欄位，回填為各使用者目前看到的順序（依建立時間）。

Revision ID: a6c0de160001
Revises: f5c9a1500001
Create Date: 2026-12-19 12:00:00+08:00
"""

import sqlalchemy as sa
from alembic import op

revision = "a6c0de160001"
down_revision = "f5c9a1500001"
branch_labels = None
depends_on = None

_BACKFILL = """
UPDATE accounts AS a
SET sort_order = ranked.rn
FROM (
    SELECT uid, row_number() OVER (PARTITION BY user_uid ORDER BY created_at, uid) - 1 AS rn
    FROM accounts
) AS ranked
WHERE a.uid = ranked.uid;
"""


def upgrade() -> None:
    op.add_column(
        "accounts",
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
    )
    op.execute(_BACKFILL)


def downgrade() -> None:
    # 不 DROP（→ DB-033 / DB-036）：改名保留資料，round-trip 再 upgrade 時重新加欄位回填
    op.alter_column("accounts", "sort_order", new_column_name="_deprecated_2026-12-19_sort_order")
