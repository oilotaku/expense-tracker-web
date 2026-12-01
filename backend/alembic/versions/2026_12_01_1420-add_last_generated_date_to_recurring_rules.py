"""add_last_generated_date_to_recurring_rules

Revision ID: 7a61427f2397
Revises: b7d2f1e4c5a6
Create Date: 2026-12-01 14:20:00+08:00
"""

import sqlalchemy as sa
from alembic import op

revision = "7a61427f2397"
down_revision = "b7d2f1e4c5a6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 最近一次已產生的到期日（API_TZ 日曆日）；既有規則的回填在下一個 data_ revision（DB-048）
    op.add_column(
        "recurring_rules",
        sa.Column("last_generated_date", sa.Date(), nullable=True),
        if_not_exists=True,
    )


def downgrade() -> None:
    # 新欄位不 DROP（DB-033 / DB-036），舊欄位 last_generated_year_month 不動；upgrade() 以
    # if_not_exists 冪等，downgrade 為 no-op，round-trip（DB-050）靠 upgrade() 可重跑達成。
    pass
