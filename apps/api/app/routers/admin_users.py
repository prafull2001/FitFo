"""Admin endpoint for the users dashboard.

Returns profiles joined with RevenueCat subscription state, workout/import
activity, onboarding info, and outreach links. Gated by ADMIN_USERS_ENABLED=1
and a server-to-server X-Admin-Token header.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timezone
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.routers.admin_auth import require_admin_users_access
from app.services.supabase_db import get_supabase

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/users", tags=["admin-users"])

PROFILE_SELECT = (
    "id, full_name, username, instagram_handle, phone, email, "
    "apple_user_id, avatar_url, free_access_started_at, "
    "creator_pass_code, creator_pass_redeemed_at, "
    "creator_code_trial_code, creator_code_trial_expires_at, "
    "created_at, updated_at"
)

SortField = Literal[
    "signed_up",
    "last_active",
    "workouts",
    "imports",
    "subscription",
    "instagram",
]
SortDirection = Literal["asc", "desc"]


def _clean_instagram_handle(value: Any) -> Optional[str]:
    if not isinstance(value, str):
        return None
    handle = value.strip().lower().lstrip("@")
    return handle or None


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


def _max_iso(*values: Any) -> Optional[str]:
    best: Optional[datetime] = None
    for value in values:
        parsed = _parse_dt(value)
        if parsed is not None and (best is None or parsed > best):
            best = parsed
    return best.isoformat() if best is not None else None


def _safe_rows(query: Any) -> list[dict[str, Any]]:
    try:
        return _execute_rows(query)
    except Exception:
        return []


def _execute_rows(query: Any, *, attempts: int = 3) -> list[dict[str, Any]]:
    last_exc: Optional[Exception] = None
    for attempt in range(attempts):
        try:
            return query.execute().data or []
        except Exception as exc:
            last_exc = exc
            if attempt < attempts - 1:
                time.sleep(0.15 * (attempt + 1))
    if last_exc is not None:
        raise last_exc
    return []


# Hosted Supabase caps a single PostgREST response at `db-max-rows` (1000 by
# default). A single `.range(0, 9999)` therefore silently truncates large
# tables, so we page through profiles in batches to fetch every row. The cap
# keeps the in-memory sort/filter bounded if the user base grows very large.
_PROFILE_PAGE_SIZE = 1000
_PROFILE_FETCH_CAP = 100_000


def _build_profiles_query(supa: Any, needle: str) -> Any:
    query = supa.table("profiles").select(PROFILE_SELECT)
    if needle:
        query = query.or_(
            f"full_name.ilike.%{needle}%,"
            f"username.ilike.%{needle}%,"
            f"phone.ilike.%{needle}%,"
            f"email.ilike.%{needle}%,"
            f"instagram_handle.ilike.%{needle}%"
        )
    # Deterministic order so pagination is stable and the newest accounts
    # (most likely to have Instagram handles) are never dropped by the cap.
    return query.order("created_at", desc=True)


def _fetch_all_profiles(supa: Any, needle: str) -> list[dict[str, Any]]:
    profiles: list[dict[str, Any]] = []
    offset = 0
    while offset < _PROFILE_FETCH_CAP:
        page = _execute_rows(
            _build_profiles_query(supa, needle).range(
                offset, offset + _PROFILE_PAGE_SIZE - 1
            )
        )
        if not page:
            break
        profiles.extend(page)
        if len(page) < _PROFILE_PAGE_SIZE:
            break
        offset += _PROFILE_PAGE_SIZE
    return profiles


# Sort fields that map directly to a `profiles` column. When the request only
# sorts/filters on these (no hydration-derived filters), we can paginate at the
# database level and hydrate just the current page instead of every user.
_PROFILE_SORT_COLUMNS: dict[str, str] = {
    "signed_up": "created_at",
    "instagram": "instagram_handle",
}


def _apply_profile_search(query: Any, needle: str) -> Any:
    if needle:
        query = query.or_(
            f"full_name.ilike.%{needle}%,"
            f"username.ilike.%{needle}%,"
            f"phone.ilike.%{needle}%,"
            f"email.ilike.%{needle}%,"
            f"instagram_handle.ilike.%{needle}%"
        )
    return query


def _apply_has_instagram(query: Any, has_instagram: Optional[bool]) -> Any:
    # Only the positive case is expressible cleanly alongside a search OR group;
    # the negative case falls back to the full in-memory path (see _can_paginate).
    if has_instagram is True:
        query = query.filter("instagram_handle", "not.is", "null").neq(
            "instagram_handle", ""
        )
    return query


def _can_paginate_in_db(
    *,
    sort: SortField,
    subscription_status: str,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool],
) -> bool:
    return (
        sort in _PROFILE_SORT_COLUMNS
        and not subscription_status.strip()
        and has_workouts is None
        and has_instagram is not False
    )


def _count_profiles(supa: Any, needle: str, has_instagram: Optional[bool]) -> int:
    query = supa.table("profiles").select("id", count="exact").limit(1)
    query = _apply_profile_search(query, needle)
    query = _apply_has_instagram(query, has_instagram)
    last_exc: Optional[Exception] = None
    for attempt in range(3):
        try:
            return int(query.execute().count or 0)
        except Exception as exc:  # noqa: BLE001 - retried/re-raised below
            last_exc = exc
            if attempt < 2:
                time.sleep(0.15 * (attempt + 1))
    if last_exc is not None:
        raise last_exc
    return 0


def _fetch_profile_page(
    supa: Any,
    *,
    needle: str,
    has_instagram: Optional[bool],
    sort_column: str,
    descending: bool,
    offset: int,
    limit: int,
) -> list[dict[str, Any]]:
    query = supa.table("profiles").select(PROFILE_SELECT)
    query = _apply_profile_search(query, needle)
    query = _apply_has_instagram(query, has_instagram)
    # Secondary `id` ordering keeps pagination stable when the sort column has
    # ties or NULLs (e.g. missing instagram_handle / created_at).
    query = query.order(sort_column, desc=descending).order("id", desc=True)
    return _execute_rows(query.range(offset, offset + limit - 1))


def _rows_by_user(
    supa: Any,
    table: str,
    select: str,
    user_ids: list[str],
    *,
    user_column: str = "user_id",
) -> list[dict[str, Any]]:
    if not user_ids:
        return []
    return _safe_rows(supa.table(table).select(select).in_(user_column, user_ids))


def _resolved_subscription_status(user: dict[str, Any]) -> str:
    profile = user.get("profile") or {}
    if profile.get("creator_pass_redeemed_at"):
        return "creator_pass"
    if profile.get("free_access_started_at"):
        return "free_access"
    subscription = user.get("subscription") or {}
    revenuecat = user.get("revenuecat") or {}
    return (
        subscription.get("status")
        or revenuecat.get("subscription_status")
        or "unknown"
    )


def _posthog_project_url() -> str:
    return (
        os.environ.get("POSTHOG_PROJECT_URL")
        or os.environ.get("NEXT_PUBLIC_POSTHOG_PROJECT_URL")
        or ""
    ).strip().rstrip("/")


def _outreach_for_profile(profile: dict[str, Any]) -> dict[str, Optional[str]]:
    user_id = str(profile.get("id") or "")
    handle = _clean_instagram_handle(profile.get("instagram_handle"))
    posthog_url = _posthog_project_url()
    return {
        "instagram_dm_url": f"https://ig.me/m/{handle}" if handle else None,
        "instagram_profile_url": (
            f"https://www.instagram.com/{handle}/" if handle else None
        ),
        "revenuecat_customer_url": (
            f"https://app.revenuecat.com/customers/{user_id}" if user_id else None
        ),
        "posthog_person_url": (
            f"{posthog_url}/person/{user_id}" if posthog_url and user_id else None
        ),
    }


def _activity_for_users(
    supa: Any,
    profiles: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    user_ids = [str(p["id"]) for p in profiles if p.get("id")]
    activity = {
        uid: {
            "workout_count": 0,
            "saved_count": 0,
            "import_count": 0,
            "last_workout_at": None,
            "last_import_at": None,
            "last_active_at": None,
        }
        for uid in user_ids
    }

    completed_rows = _rows_by_user(
        supa,
        "completed_workouts",
        "user_id, completed_at, created_at, updated_at",
        user_ids,
    )
    for row in completed_rows:
        uid = str(row.get("user_id") or "")
        if uid not in activity:
            continue
        activity[uid]["workout_count"] += 1
        activity[uid]["last_workout_at"] = _max_iso(
            activity[uid]["last_workout_at"],
            row.get("completed_at"),
            row.get("created_at"),
            row.get("updated_at"),
        )

    saved_rows = _rows_by_user(
        supa,
        "saved_workouts",
        "user_id, saved_at, created_at, updated_at",
        user_ids,
    )
    for row in saved_rows:
        uid = str(row.get("user_id") or "")
        if uid not in activity:
            continue
        activity[uid]["saved_count"] += 1
        activity[uid]["last_import_at"] = _max_iso(
            activity[uid]["last_import_at"],
            row.get("saved_at"),
            row.get("created_at"),
            row.get("updated_at"),
        )

    import_rows = _rows_by_user(
        supa,
        "ingestion_jobs",
        "user_id, created_at, updated_at",
        user_ids,
    )
    for row in import_rows:
        uid = str(row.get("user_id") or "")
        if uid not in activity:
            continue
        activity[uid]["import_count"] += 1
        activity[uid]["last_import_at"] = _max_iso(
            activity[uid]["last_import_at"],
            row.get("created_at"),
            row.get("updated_at"),
        )

    for profile in profiles:
        uid = str(profile.get("id") or "")
        if uid not in activity:
            continue
        activity[uid]["last_active_at"] = _max_iso(
            profile.get("updated_at"),
            activity[uid]["last_workout_at"],
            activity[uid]["last_import_at"],
        )

    return activity


def _hydrate_users(
    supa: Any,
    profiles: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    if not profiles:
        return []

    user_ids = [str(p["id"]) for p in profiles if p.get("id")]

    rc_rows = _rows_by_user(
        supa,
        "revenuecat_users",
        "*",
        user_ids,
        user_column="supabase_user_id",
    )
    rc_by_user = {str(r["supabase_user_id"]): r for r in rc_rows}

    sub_rows = _rows_by_user(supa, "subscription_state", "*", user_ids)
    sub_by_user: dict[str, Any] = {}
    for sub in sorted(
        sub_rows,
        key=lambda row: _parse_dt(row.get("updated_at"))
        or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    ):
        uid = str(sub.get("user_id") or "")
        if uid and uid not in sub_by_user:
            sub_by_user[uid] = sub

    onboarding_rows = _rows_by_user(supa, "profile_onboarding", "*", user_ids)
    onboarding_by_user = {str(o["user_id"]): o for o in onboarding_rows}

    activity_by_user = _activity_for_users(supa, profiles)

    users = []
    for profile in profiles:
        uid = str(profile["id"])
        activity = activity_by_user.get(uid) or {
            "workout_count": 0,
            "saved_count": 0,
            "import_count": 0,
            "last_workout_at": None,
            "last_import_at": None,
            "last_active_at": profile.get("updated_at"),
        }
        user = {
            "profile": profile,
            "revenuecat": rc_by_user.get(uid),
            "subscription": sub_by_user.get(uid),
            "onboarding": onboarding_by_user.get(uid),
            "activity": activity,
            "outreach": _outreach_for_profile(profile),
            # Backward compatibility for the existing table.
            "workout_count": activity["workout_count"],
        }
        users.append(user)

    return users


def _sort_value(user: dict[str, Any], sort: SortField) -> Any:
    profile = user["profile"]
    activity = user["activity"]
    if sort == "signed_up":
        return _parse_dt(profile.get("created_at")) or datetime.min.replace(
            tzinfo=timezone.utc
        )
    if sort == "last_active":
        return _parse_dt(activity.get("last_active_at")) or datetime.min.replace(
            tzinfo=timezone.utc
        )
    if sort == "workouts":
        return int(activity.get("workout_count") or 0)
    if sort == "imports":
        return int(activity.get("import_count") or 0)
    if sort == "subscription":
        return _resolved_subscription_status(user)
    if sort == "instagram":
        return _clean_instagram_handle(profile.get("instagram_handle")) or ""
    return ""


def _apply_filters(
    users: list[dict[str, Any]],
    *,
    subscription_status: str,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool],
) -> list[dict[str, Any]]:
    statuses = {
        part.strip().lower()
        for part in subscription_status.split(",")
        if part.strip()
    }

    filtered = users
    if statuses:
        filtered = [
            user
            for user in filtered
            if _resolved_subscription_status(user).lower() in statuses
        ]
    if has_instagram is not None:
        filtered = [
            user
            for user in filtered
            if bool(_clean_instagram_handle(user["profile"].get("instagram_handle")))
            is has_instagram
        ]
    if has_workouts is not None:
        filtered = [
            user
            for user in filtered
            if bool(user["activity"].get("workout_count")) is has_workouts
        ]
    return filtered


@router.get("", dependencies=[Depends(require_admin_users_access)])
def list_users(
    search: str = Query("", max_length=200),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    sort: SortField = Query("signed_up"),
    direction: SortDirection = Query("desc"),
    subscription_status: str = Query("", max_length=200),
    has_instagram: Optional[bool] = Query(default=None),
    has_workouts: Optional[bool] = Query(default=None),
) -> dict[str, Any]:
    supa = get_supabase()

    needle = search.strip().lower()

    # Fast path: when the request only sorts/filters on `profiles` columns we
    # page at the database level and hydrate just the rows we return. This keeps
    # the query load proportional to the page size instead of the entire user
    # base, which is what was tipping the dashboard into 503 timeouts.
    if _can_paginate_in_db(
        sort=sort,
        subscription_status=subscription_status,
        has_instagram=has_instagram,
        has_workouts=has_workouts,
    ):
        sort_column = _PROFILE_SORT_COLUMNS[sort]
        try:
            total = _count_profiles(supa, needle, has_instagram)
            page_profiles = _fetch_profile_page(
                supa,
                needle=needle,
                has_instagram=has_instagram,
                sort_column=sort_column,
                descending=direction == "desc",
                offset=offset,
                limit=limit,
            )
        except Exception as exc:
            logger.exception("admin users page fetch failed: %s", exc)
            raise HTTPException(
                status_code=503,
                detail="Admin users data source temporarily unavailable. Please retry.",
            ) from exc

        return {
            "users": _hydrate_users(supa, page_profiles),
            "total": total,
            "limit": limit,
            "offset": offset,
        }

    # Slow path: hydration-derived filters/sorts (subscription, workouts, etc.)
    # still need the full set in memory to filter and order correctly.
    try:
        profiles = _fetch_all_profiles(supa, needle)
    except Exception as exc:
        # Surface the real Supabase/PostgREST failure in the backend logs so we
        # can tell timeouts apart from auth/connection/schema errors. The client
        # still only sees the generic retry message.
        logger.exception("admin users profile fetch failed: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Admin users data source temporarily unavailable. Please retry.",
        ) from exc
    if not profiles:
        return {"users": [], "total": 0, "limit": limit, "offset": offset}

    users = _hydrate_users(supa, profiles)
    users = _apply_filters(
        users,
        subscription_status=subscription_status,
        has_instagram=has_instagram,
        has_workouts=has_workouts,
    )
    users.sort(
        key=lambda user: _sort_value(user, sort),
        reverse=direction == "desc",
    )

    total = len(users)
    page_users = users[offset : offset + limit]

    return {
        "users": page_users,
        "total": total,
        "limit": limit,
        "offset": offset,
    }


@router.get("/{user_id}", dependencies=[Depends(require_admin_users_access)])
def get_user_detail(user_id: str) -> dict[str, Any]:
    supa = get_supabase()

    profile = _execute_rows(
        supa.table("profiles")
        .select("*")
        .eq("id", user_id)
        .limit(1)
    )
    if not profile:
        raise HTTPException(status_code=404, detail="User not found")

    user = _hydrate_users(supa, [profile[0]])[0]

    workouts = (
        supa.table("completed_workouts")
        .select("id, title, completed_at, created_at")
        .eq("user_id", user_id)
        .order("completed_at", desc=True)
        .limit(20)
        .execute()
        .data
        or []
    )

    saved = (
        supa.table("saved_workouts")
        .select("id, title, created_at, saved_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(20)
        .execute()
        .data
        or []
    )

    imports = (
        supa.table("ingestion_jobs")
        .select("id, source_url, status, created_at, updated_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(20)
        .execute()
        .data
        or []
    )

    return {
        **user,
        "recent_workouts": workouts,
        "saved_routines": saved,
        "recent_imports": imports,
    }
