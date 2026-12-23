"""匯入 `app.models` 即載入全部 model，讓 metadata 完整（外鍵指到的表都已註冊）。

`app.main` 經由路由間接載入全部 model；不經過它的入口（alembic `env.py`、
`python -m app.scripts.*` 一次性工具）靠匯入本套件補齊，否則寫入時 SQLAlchemy 解析外鍵會丟
NoReferencedTableError（fixed §14）。新增 model 檔要加到下面。
"""

from app.models import (  # noqa: F401
    account,
    asset_trade,
    budget,
    category,
    financial_asset,
    liability,
    price_quote,
    recurring_rule,
    stock_close_price,
    tag,
    transaction,
    user,
    user_icon,
)
from app.models.base import BaseModel

__all__ = ["BaseModel"]
