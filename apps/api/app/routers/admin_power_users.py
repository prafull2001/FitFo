"""Admin power-users list for user-interview outreach (FITFO-472).

Ranks app users by recent completed-workout activity so the founder can see
who the real power users are and reach out (email / Instagram DM) to book
user interviews. Read-only; contact happens in the founder's own inbox.
"""

from __future__ import annotations

import logging
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, Query

from app.routers.admin_auth import require_admin_users_access
from app.services.supabase_db import get_supabase, is_placeholder_profile_email

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/power-users", tags=["admin-power-users"])

_PAGE_SIZE = 1000
_WORKOUT_ROW_CAP = 500_000


def _parse_dt(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _page_all(build_query, *, cap: int) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    offset = 0
    while offset < cap:
        page = (
            build_query().range(offset, offset + _PAGE_SIZE - 1).execute().data or []
        )
        if not page:
            break
        rows.extend(page)
        if len(page) < _PAGE_SIZE:
            break
        offset += _PAGE_SIZE
    return rows


def _clean_instagram_handle(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    handle = value.strip().lower().lstrip("@")
    return handle or None


@router.get("")
def list_power_users(
    days: int = Query(default=30, ge=7, le=365),
    limit: int = Query(default=50, ge=1, le=200),
    min_recent_workouts: int = Query(default=3, ge=1, le=100),
    _: None = Depends(require_admin_users_access),
) -> dict[str, Any]:
    """Top users by workouts completed in the last `days` days, with contact
    info and activity stats for interview outreach."""
    supa = get_supabase()
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=days)

    workout_rows = _page_all(
        lambda: supa.table("completed_workouts")
        .select("user_id, completed_at, created_at")
        .order("created_at", desc=True),
        cap=_WORKOUT_ROW_CAP,
    )

    total_counts: Counter = Counter()
    recent_counts: Counter = Counter()
    active_days: dict[str, set[str]] = {}
    last_workout: dict[str, datetime] = {}
    first_workout: dict[str, datetime] = {}

    for row in workout_rows:
        uid = str(row.get("user_id") or "")
        if not uid:
            continue
        total_counts[uid] += 1
        moment = _parse_dt(row.get("completed_at")) or _parse_dt(row.get("created_at"))
        if moment is None:
            continue
        current_last = last_workout.get(uid)
        if current_last is None or moment > current_last:
            last_workout[uid] = moment
        current_first = first_workout.get(uid)
        if current_first is None or moment < current_first:
            first_workout[uid] = moment
        if moment >= cutoff:
            recent_counts[uid] += 1
            active_days.setdefault(uid, set()).add(moment.date().isoformat())

    ranked_ids = [
        uid
        for uid, count in sorted(
            recent_counts.items(),
            key=lambda kv: (-kv[1], -total_counts.get(kv[0], 0)),
        )
        if count >= min_recent_workouts
    ][:limit]

    profiles_by_id: dict[str, dict[str, Any]] = {}
    if ranked_ids:
        # PostgREST `in` filters cap out on URL length — chunk the id list.
        for start in range(0, len(ranked_ids), 100):
            chunk = ranked_ids[start : start + 100]
            page = (
                supa.table("profiles")
                .select(
                    "id, full_name, username, email, phone, instagram_handle, "
                    "avatar_url, created_at"
                )
                .in_("id", chunk)
                .execute()
                .data
                or []
            )
            for profile in page:
                profiles_by_id[str(profile.get("id") or "")] = profile

    users: list[dict[str, Any]] = []
    for uid in ranked_ids:
        profile = profiles_by_id.get(uid) or {}
        email = str(profile.get("email") or "").strip()
        if email and is_placeholder_profile_email(email):
            email = ""
        handle = _clean_instagram_handle(profile.get("instagram_handle"))
        last = last_workout.get(uid)
        first = first_workout.get(uid)
        users.append(
            {
                "user_id": uid,
                "full_name": profile.get("full_name"),
                "username": profile.get("username"),
                "email": email or None,
                "phone": profile.get("phone"),
                "instagram_handle": handle,
                "instagram_dm_url": f"https://ig.me/m/{handle}" if handle else None,
                "avatar_url": profile.get("avatar_url"),
                "signed_up_at": profile.get("created_at"),
                "recent_workouts": recent_counts.get(uid, 0),
                "total_workouts": total_counts.get(uid, 0),
                "active_days": len(active_days.get(uid) or ()),
                "last_workout_at": last.isoformat() if last else None,
                "first_workout_at": first.isoformat() if first else None,
            }
        )

    return {
        "generated_at": now.isoformat(),
        "window_days": days,
        "min_recent_workouts": min_recent_workouts,
        "total_matching": sum(
            1 for count in recent_counts.values() if count >= min_recent_workouts
        ),
        "users": users,
    }
