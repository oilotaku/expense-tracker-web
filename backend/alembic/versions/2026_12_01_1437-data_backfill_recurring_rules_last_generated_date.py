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

# 上線當天起算、不回補歷史（propose-v1.2.0）：所有未刪除規則（含暫停中）的 last_generated_date 依舊
# 欄位 last_generated_year_month 回填（today = migration 執行當下的 API_TZ 日曆日）。留 NULL 的話服務層
# 會改看建立日 / 31 天下限，第一次排程就替既有規則補出一批交易。
#
# 1. 舊欄位＝今天的 YYYY-MM（本月已由舊程式產生過）→ today：舊程式是月粒度冪等，本月那期已付，
#    今天之前（含今天）不再產生。
# 2. 舊欄位 NULL（從未產生過）→ GREATEST(建立日, today - 1)：今天到期的那期留給新程式產生；
#    今天才建立的規則回填為建立日＝today，維持「建立當天不產生」（避免與建立當下手動記的那筆重複）。
# 3. 其他（本月尚未產生）→ today - 1：若在當天 01:00 排程前部署（或當天排程失敗），今天到期的那期
#    仍由新程式產生，不會永久漏掉；昨天以前的不回補。
#
# 可重跑（DB-051）的取捨：WHERE 只碰 NULL 列，已有值的規則不受影響；但重跑時「建立後從未產生過」
# 的規則（NULL）也會依上列規則重填，起算日可能因此推到重跑當天前後、略過其間的到期日。production 禁
# downgrade（DB-036），重跑只會發生在本機 / 測試庫的 round-trip，接受此取捨。
#
# 常數供 tests/services/test_recurring_service.py 匯入，對資料實際執行驗證。
BACKFILL_LAST_GENERATED_DATE_SQL = """
UPDATE recurring_rules
SET last_generated_date = CASE
    WHEN last_generated_year_month
        = to_char((now() AT TIME ZONE :api_tz)::date, 'YYYY-MM')
        THEN (now() AT TIME ZONE :api_tz)::date
    WHEN last_generated_year_month IS NULL
        THEN GREATEST(
            (created_at AT TIME ZONE :api_tz)::date,
            (now() AT TIME ZONE :api_tz)::date - 1
        )
    ELSE (now() AT TIME ZONE :api_tz)::date - 1
END
WHERE last_generated_date IS NULL AND is_deleted = false;
"""


def upgrade() -> None:
    op.execute(sa.text(BACKFILL_LAST_GENERATED_DATE_SQL).bindparams(api_tz=get_settings().API_TZ))


def downgrade() -> None:
    # 資料回填無法安全還原（分不出哪些值是回填、哪些是排程寫入的），downgrade 為 no-op；
    # 欄位本身不動（DB-033 / DB-036）。
    pass
