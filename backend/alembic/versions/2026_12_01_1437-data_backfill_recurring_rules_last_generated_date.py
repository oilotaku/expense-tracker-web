"""data_backfill_recurring_rules_last_generated_date

Revision ID: c440c5f7cd9c
Revises: 7a61427f2397
Create Date: 2026-12-01 14:37:00+08:00
"""

import sqlalchemy as sa
from alembic import op

from app.core.config import get_settings

revision = "c440c5f7cd9c"
down_revision = "7a61427f2397"
branch_labels = None
depends_on = None

# 上線當天起算、不回補歷史（propose-v1.2.0）：所有未刪除規則（含暫停中）的 last_generated_date
# 回填為 migration 執行當天的 API_TZ 日曆日。留 NULL 的話服務層會改看建立日 / 31 天下限，
# 第一次排程就替既有規則補出一批交易。
#
# 可重跑（DB-051）的取捨：WHERE 只碰 NULL 列，已有值的規則不受影響；但重跑時「建立後從未產生過」
# 的規則（NULL）也會被填成重跑當天，起算日因此推到重跑隔天、略過其間的到期日。production 禁
# downgrade（DB-036），重跑只會發生在本機 / 測試庫的 round-trip，接受此取捨。
_BACKFILL_LAST_GENERATED_DATE_SQL = """
UPDATE recurring_rules
SET last_generated_date = (now() AT TIME ZONE :api_tz)::date
WHERE last_generated_date IS NULL AND is_deleted = false;
"""


def upgrade() -> None:
    op.execute(sa.text(_BACKFILL_LAST_GENERATED_DATE_SQL).bindparams(api_tz=get_settings().API_TZ))


def downgrade() -> None:
    # 資料回填無法安全還原（分不出哪些值是回填、哪些是排程寫入的），downgrade 為 no-op；
    # 欄位本身不動（DB-033 / DB-036）。
    pass
