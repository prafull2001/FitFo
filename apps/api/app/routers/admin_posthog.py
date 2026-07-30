"""Admin-only PostHog button analytics."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from app.routers.admin_auth import require_admin_users_access
from app.services import posthog_admin

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/posthog", tags=["admin-posthog"])


@router.get("/button-taps", dependencies=[Depends(require_admin_users_access)])
def button_taps(
    days: int = Query(default=30, ge=1, le=90),
    limit: int = Query(default=100, ge=1, le=250),
) -> dict[str, Any]:
    try:
        return posthog_admin.get_button_tap_summary(days=days, limit=limit)
    except posthog_admin.PostHogAdminNotConfiguredError as exc:
        return {
            "configured": False,
            "days": days,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "truncated": False,
            "totals": {"taps": 0, "unique_users": 0, "buttons": 0},
            "rows": [],
            "missing_config": exc.missing,
        }
    except Exception as exc:
        logger.exception("PostHog button aggregation failed: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="PostHog data is temporarily unavailable. Please retry.",
        ) from exc


@router.get("/2on1-funnel", dependencies=[Depends(require_admin_users_access)])
def two_on_one_funnel(
    days: int = Query(default=30, ge=1, le=365),
    source: str = Query(default="jacob-and-nuno", max_length=64),
) -> dict[str, Any]:
    """Live conversion funnel for a landing source (JN or creator handle)."""
    try:
        summary = posthog_admin.get_2on1_funnel_summary(days=days, source=source)
    except posthog_admin.PostHogAdminNotConfiguredError as exc:
        summary = {
            "configured": False,
            "days": days,
            "source": source,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "steps": [],
            "totals": {"views": 0, "trials_started": 0, "view_to_trial_pct": 0.0},
            "missing_config": exc.missing,
        }
    except Exception as exc:
        logger.exception("PostHog 2on1 funnel failed: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="PostHog data is temporarily unavailable. Please retry.",
        ) from exc

    # Attach unpaid applicants (soft JN apply rows / creator waitlist without card).
    try:
        from app.services import coaching_public

        dropoffs = coaching_public.list_funnel_dropoffs(source=source, days=days)
        summary["dropoffs"] = dropoffs
    except Exception:
        logger.exception("Funnel dropoff list failed source=%s", source)
        summary["dropoffs"] = {
            "source": source,
            "days": days,
            "rows": [],
            "totals": {"dropped": 0},
            "by_stage": {},
        }
    return summary
