"""Server-side notification open/tap tracking for funnel follow-ups."""

from __future__ import annotations

import logging
from datetime import datetime
from typing import List, Optional

from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)


def record_notification_open(
    *,
    user_id: str,
    kind: str,
    promo_code: Optional[str] = None,
    opened_at: Optional[datetime] = None,
) -> bool:
    """Record the first open for ``kind``. Returns True when a new row was inserted."""
    clean_user = str(user_id or "").strip()
    clean_kind = str(kind or "").strip()
    if not clean_user or not clean_kind:
        return False

    payload = {
        "user_id": clean_user,
        "kind": clean_kind,
        "promo_code": (promo_code or "").strip() or None,
    }
    if opened_at is not None:
        payload["opened_at"] = opened_at.isoformat()

    try:
        result = get_supabase().table("notification_open_events").insert(payload).execute()
    except Exception as exc:
        _LOG.info(
            "notification_open_events insert skipped user=%s kind=%s: %s",
            clean_user,
            clean_kind,
            exc,
        )
        return False
    return bool(result.data)


def list_user_ids_opened_between(
    *,
    kind: str,
    opened_after: datetime,
    opened_before: datetime,
    limit: int = 500,
) -> List[str]:
    """Return distinct user ids whose first open of ``kind`` falls in [after, before)."""
    clean_kind = str(kind or "").strip()
    if not clean_kind:
        return []

    limit = max(1, min(int(limit), 2000))
    try:
        rows = (
            get_supabase()
            .table("notification_open_events")
            .select("user_id")
            .eq("kind", clean_kind)
            .gte("opened_at", opened_after.isoformat())
            .lt("opened_at", opened_before.isoformat())
            .order("opened_at", desc=False)
            .limit(limit)
            .execute()
            .data
            or []
        )
    except Exception as exc:
        _LOG.warning(
            "notification_open_events query failed kind=%s: %s",
            clean_kind,
            exc,
        )
        return []

    seen: set[str] = set()
    out: List[str] = []
    for row in rows:
        uid = str(row.get("user_id") or "").strip()
        if not uid or uid in seen:
            continue
        seen.add(uid)
        out.append(uid)
    return out
