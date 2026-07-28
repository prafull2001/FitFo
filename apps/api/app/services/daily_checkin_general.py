"""Lightweight, self-tracked daily check-in for users without a coach.

Coaching members use ``coaching_daily_checkins`` (keyed by ``client_id``, mirrored
into coach-facing logs and enriched with rotating pulse questions). Everyone else
gets this profile-keyed store: weight, steps, sleep, hunger, soreness. One row per
(profile, date). The response shape mirrors ``coaching_client.get_today_checkin`` so
the mobile ``DailyCheckInScreen`` can consume either without branching.
"""

from __future__ import annotations

import logging
from datetime import date, datetime, timezone
from typing import Any, Dict, Optional

from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

_TABLE = "daily_checkins"

_SELECT = "id, date, weight, daily_steps, sleep_hours, hunger, soreness, submitted_at"

# Readiness scores (hunger/soreness) are 1-5 taps in the UI.
_INT_1_TO_5 = ("hunger", "soreness")


def _validate_body(body: Dict[str, Any]) -> Dict[str, Any]:
    """Coerce/validate the accepted fields; ignore coach-only fields silently."""
    payload: Dict[str, Any] = {}

    if body.get("weight") is not None:
        try:
            payload["weight"] = float(body["weight"])
        except (TypeError, ValueError) as exc:
            raise ValueError("invalid_weight") from exc

    if body.get("daily_steps") is not None:
        try:
            payload["daily_steps"] = max(0, int(body["daily_steps"]))
        except (TypeError, ValueError) as exc:
            raise ValueError("invalid_daily_steps") from exc

    if body.get("sleep_hours") is not None:
        try:
            payload["sleep_hours"] = float(body["sleep_hours"])
        except (TypeError, ValueError) as exc:
            raise ValueError("invalid_sleep_hours") from exc

    for key in _INT_1_TO_5:
        if body.get(key) is None:
            continue
        try:
            n = int(body[key])
        except (TypeError, ValueError) as exc:
            raise ValueError(f"invalid_{key}") from exc
        if n < 1 or n > 5:
            raise ValueError(f"invalid_{key}")
        payload[key] = n

    return payload


def submit(profile_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    """Upsert today's self-tracked daily check-in for ``profile_id``."""
    pid = str(profile_id or "").strip()
    if not pid:
        raise ValueError("profile_id_required")
    the_date = str(body.get("date") or "").strip() or date.today().isoformat()

    payload: Dict[str, Any] = {
        "profile_id": pid,
        "date": the_date,
        "submitted_at": datetime.now(timezone.utc).isoformat(),
        **_validate_body(body),
    }

    supa = get_supabase()
    res = (
        supa.table(_TABLE)
        .upsert(payload, on_conflict="profile_id,date")
        .execute()
    )
    saved = (res.data or [None])[0]
    if not saved:
        # Some PostgREST configs return no representation on upsert — re-read.
        saved = (
            supa.table(_TABLE)
            .select(_SELECT)
            .eq("profile_id", pid)
            .eq("date", the_date)
            .limit(1)
            .execute()
            .data
            or [None]
        )[0]
    if not saved:
        raise RuntimeError("Failed to save check-in")
    return saved


def get_today(
    profile_id: str, *, on_date: Optional[str] = None
) -> Dict[str, Any]:
    """Return today's self-tracked daily check-in in the coaching response shape.

    Non-coaching users get no coach pulse questions, so ``questions``/``answers``
    are always empty; the mobile screen renders the vitals log only.
    """
    pid = str(profile_id or "").strip()
    if not pid:
        raise ValueError("profile_id_required")
    the_date = (on_date or "").strip() or date.today().isoformat()

    supa = get_supabase()
    row = (
        supa.table(_TABLE)
        .select(_SELECT)
        .eq("profile_id", pid)
        .eq("date", the_date)
        .limit(1)
        .execute()
        .data
        or [None]
    )[0]

    return {
        "date": the_date,
        "questions": [],
        "sections": [],
        "answers": {},
        "checkin": row,
        "completed": bool(row),
    }
