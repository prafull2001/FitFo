"""Per-user habitual training hour, derived from completed_workouts.

The research behind the community-feed work is unambiguous that a re-engagement
push timed to when a member actually trains outperforms a fixed blanket window
(Duolingo's practice reminder being the canonical example). This module answers
one question: "around what local hour does this member usually start logging?"

The answer feeds push_send_window's personal streak-risk window. It is a modal
local hour over the member's recent REAL workouts (rest days and streak
freezes are synthetic rows anchored to local noon — including them would drag
everyone's habit toward 12:00), with a small recency weight so a schedule
change (new job, new gym) wins within a couple of weeks.
"""

from __future__ import annotations

import logging
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from app.services.push_send_window import normalize_timezone_name
from app.services.rest_day_streak import is_real_workout_row
from app.services.supabase_db import get_supabase

_LOG = logging.getLogger(__name__)

# Need a real sample before claiming to know someone's routine.
MIN_SAMPLES = 4
# How far back the habit is derived from.
LOOKBACK_DAYS = 60
_ROW_LIMIT = 80
# Sessions in the last two weeks count double — routines drift.
_RECENT_WEIGHT_DAYS = 14
_RECENT_WEIGHT = 2.0


def habitual_local_hour_from_rows(
    rows: list[dict[str, Any]],
    tz: ZoneInfo,
    *,
    now: Optional[datetime] = None,
) -> Optional[int]:
    """Modal local start hour over real workout rows, or None below MIN_SAMPLES."""
    moment = now or datetime.now(timezone.utc)
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    cutoff = moment - timedelta(days=LOOKBACK_DAYS)

    weights: dict[int, float] = defaultdict(float)
    samples = 0
    for row in rows:
        if not is_real_workout_row(row):
            continue
        raw = str(row.get("completed_at") or "").strip()
        if not raw:
            continue
        try:
            completed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            continue
        if completed.tzinfo is None:
            completed = completed.replace(tzinfo=timezone.utc)
        if completed < cutoff:
            continue
        samples += 1
        weight = (
            _RECENT_WEIGHT
            if completed >= moment - timedelta(days=_RECENT_WEIGHT_DAYS)
            else 1.0
        )
        weights[completed.astimezone(tz).hour] += weight

    if samples < MIN_SAMPLES:
        return None
    # Ties break toward the later hour — a late nudge beats a premature one.
    return max(weights.items(), key=lambda item: (item[1], item[0]))[0]


def fetch_habitual_local_hour(
    user_id: str,
    *,
    timezone_name: Optional[str] = None,
    now: Optional[datetime] = None,
) -> Optional[int]:
    """One bounded select + the pure computation above. None on any failure."""
    if not user_id:
        return None
    tz = normalize_timezone_name(timezone_name)
    try:
        result = (
            get_supabase()
            .table("completed_workouts")
            .select("completed_at, tags, workout_plan")
            .eq("user_id", user_id)
            .order("completed_at", desc=True)
            .limit(_ROW_LIMIT)
            .execute()
        )
    except Exception as exc:  # noqa: BLE001
        _LOG.info("habitual_training_time: fetch failed user=%s: %s", user_id, exc)
        return None
    return habitual_local_hour_from_rows(result.data or [], tz, now=now)
