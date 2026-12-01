"""add_last_generated_date_to_recurring_rules

Revision ID: 7a61427f2397
Revises: b7d2f1e4c5a6
Create Date: 2026-12-01 14:20:00+08:00
"""

import sqlalchemy as sa
from alembic import op

from app.core.config import get_settings

revision = "7a61427f2397"
down_revision = "b7d2f1e4c5a6"
branch_labels = None
depends_on = None

# 上線當天起算、不回補歷史（propose-v1.2.0）：所有未刪除規則（含暫停中）回填為 migration 執行當天的
# API_TZ 日曆日。填 NULL 會讓服務層改看建立日 / 31 天下限，第一次排程就替既有規則補出一批交易。
_BACKFILL_LAST_GENERATED_DATE_SQL = """
UPDATE recurring_rules
SET last_generated_date = (now() AT TIME ZONE :api_tz)::date
WHERE last_generated_date IS NULL AND is_deleted = false;
"""


def upgrade() -> None:
    existing_columns = {
        column["name"] for column in sa.inspect(op.get_bind()).get_columns("recurring_rules")
    }
    op.add_column(
        "recurring_rules",
        sa.Column("last_generated_date", sa.Date(), nullable=True),
        if_not_exists=True,
    )
    # 只在本次真的新增欄位時回填：downgrade（no-op）後重跑 upgrade 不得把上線後新建、尚未產生過的
    # 規則（NULL）誤填成當天（DB-051 可重跑）。
    if "last_generated_date" not in existing_columns:
        op.execute(
            sa.text(_BACKFILL_LAST_GENERATED_DATE_SQL).bindparams(api_tz=get_settings().API_TZ)
        )


def downgrade() -> None:
    # 新欄位不 DROP（DB-033 / DB-036），舊欄位 last_generated_year_month 不動；upgrade() 以
    # if_not_exists + 「僅新增時回填」冪等，downgrade 為 no-op，round-trip（DB-050）靠 upgrade() 可重跑達成。
    pass
