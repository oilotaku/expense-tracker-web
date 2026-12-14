"""add_dca_to_recurring_rules

Revision ID: f5c9a1500001
Revises: 4eaaa447dbbb
Create Date: 2026-12-14 16:00:00+08:00
"""

import sqlalchemy as sa
from alembic import op

revision = "f5c9a1500001"
down_revision = "4eaaa447dbbb"
branch_labels = None
depends_on = None

_DROP_TYPE_CHECK = "ALTER TABLE recurring_rules DROP CONSTRAINT IF EXISTS ck_recurring_rules_transaction_type;"
_ADD_TYPE_CHECK = """
ALTER TABLE recurring_rules ADD CONSTRAINT ck_recurring_rules_transaction_type
    CHECK (transaction_type IN ('income', 'expense', 'trade'));
"""
_DOWNGRADE_ADD_TYPE_CHECK = """
ALTER TABLE recurring_rules ADD CONSTRAINT ck_recurring_rules_transaction_type
    CHECK (transaction_type IN ('income', 'expense'));
"""
_DROP_DCA_CHECK = "ALTER TABLE recurring_rules DROP CONSTRAINT IF EXISTS ck_recurring_rules_dca_shape;"
_ADD_DCA_CHECK = """
ALTER TABLE recurring_rules ADD CONSTRAINT ck_recurring_rules_dca_shape
    CHECK (
        (transaction_type = 'trade' AND asset_name IS NOT NULL
            AND days_of_month IS NOT NULL AND cardinality(days_of_month) BETWEEN 1 AND 28
            AND fee IS NOT NULL AND fee >= 0)
        OR
        (transaction_type <> 'trade' AND asset_name IS NULL
            AND days_of_month IS NULL AND fee IS NULL AND category_uid IS NOT NULL)
    );
"""


def upgrade() -> None:
    op.alter_column("recurring_rules", "category_uid", nullable=True)
    op.add_column(
        "recurring_rules",
        sa.Column("asset_name", sa.String(length=100), nullable=True),
        if_not_exists=True,
    )
    op.add_column(
        "recurring_rules",
        sa.Column("days_of_month", sa.ARRAY(sa.SmallInteger()), nullable=True),
        if_not_exists=True,
    )
    op.add_column(
        "recurring_rules",
        sa.Column("fee", sa.Numeric(18, 2), nullable=True),
        if_not_exists=True,
    )
    op.execute(_DROP_TYPE_CHECK)
    op.execute(_ADD_TYPE_CHECK)
    op.execute(_DROP_DCA_CHECK)
    op.execute(_ADD_DCA_CHECK)

    op.add_column(
        "asset_trades",
        sa.Column("recurring_rule_uid", sa.Uuid(), nullable=True),
        if_not_exists=True,
    )
    op.execute(
        """
        DO $$ BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM pg_constraint
                WHERE conname = 'fk_asset_trades_recurring_rules'
                  AND conrelid = 'asset_trades'::regclass
            ) THEN
                ALTER TABLE asset_trades
                    ADD CONSTRAINT fk_asset_trades_recurring_rules
                    FOREIGN KEY (recurring_rule_uid)
                    REFERENCES recurring_rules (recurring_rule_uid);
            END IF;
        END $$;
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_asset_trades_recurring_rule_uid "
        "ON asset_trades (recurring_rule_uid);"
    )


def downgrade() -> None:
    op.execute(_DROP_DCA_CHECK)
    op.execute(_DROP_TYPE_CHECK)
    op.execute(_DOWNGRADE_ADD_TYPE_CHECK)
    op.alter_column("recurring_rules", "category_uid", nullable=False)
    op.drop_index("idx_asset_trades_recurring_rule_uid", table_name="asset_trades", if_exists=True)
