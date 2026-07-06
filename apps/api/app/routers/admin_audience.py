"""Admin endpoint for the audience insights dashboard.

Aggregated view of who FitFo's users are and how they engage. Gated the same
way as /admin/users (ADMIN_USERS_ENABLED=1 + X-Admin-Token).
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from app.routers.admin_auth import require_admin_users_access
from app.services.admin_audience import get_audience_insights

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/audience", tags=["admin-audience"])


@router.get("", dependencies=[Depends(require_admin_users_access)])
def audience_insights(refresh: bool = Query(default=False)) -> dict[str, Any]:
    """Aggregated audience insights (cached ~5 minutes; refresh=1 bypasses)."""
    try:
        return get_audience_insights(force_refresh=refresh)
    except Exception as exc:
        logger.exception("admin audience aggregation failed: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Audience data source temporarily unavailable. Please retry.",
        ) from exc
