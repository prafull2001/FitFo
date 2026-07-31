"""Admin endpoint for the users dashboard.

Returns profiles joined with RevenueCat subscription state, workout/import
activity, onboarding info, and outreach links. Gated by ADMIN_USERS_ENABLED=1
and a server-to-server X-Admin-Token header.
"""

from __future__ import annotations

import logging
import os
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Literal, Mapping, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.routers.admin_auth import require_admin_users_access
from app.services import admin_user_search
from app.services.cancellation_feedback import dedupe_cancellation_rows
from app.services.developer_application_compat import (
    is_missing_developer_application_column,
    join_legacy_metadata,
    split_legacy_metadata,
)
from app.services import developer_application_review, jwt_auth, revenuecat_api
from app.services import supabase_db, user_app_activity
from app.services.supabase_db import (
    create_signed_download_url_for_path,
    get_supabase,
    is_placeholder_profile_email,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/users", tags=["admin-users"])

PROFILE_SELECT = (
    "id, full_name, username, instagram_handle, phone, email, "
    "apple_user_id, google_user_id, avatar_url, referral_code, "
    "creator_pass_code, creator_pass_redeemed_at, "
    "creator_code_trial_code, creator_code_trial_expires_at, "
    "free_access_started_at, created_at, updated_at"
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
    except Exception as exc:
        logger.warning("admin users related-table query failed: %s", exc)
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
_RELATED_PAGE_SIZE = 1000
_RELATED_IN_CHUNK_SIZE = 200


def _build_profiles_query(supa: Any, needle: str) -> Any:
    query = supa.table("profiles").select(PROFILE_SELECT)
    if needle:
        query = query.or_(admin_user_search.build_profile_search_or_clause(needle))
    return query.order("created_at", desc=True)


def _fetch_search_profiles(supa: Any, needle: str) -> list[dict[str, Any]]:
    """Fetch every profile related to the query, ranked by relevance."""
    candidate_ids = admin_user_search.fetch_search_candidate_ids(
        supa,
        needle,
        execute_rows=_execute_rows,
    )
    if not candidate_ids:
        return []

    profiles = _fetch_profiles_by_ids(supa, list(candidate_ids))
    alias_map = admin_user_search.fetch_alias_map_for_profiles(
        supa,
        list(candidate_ids),
        execute_rows=_execute_rows,
    )
    return admin_user_search.sort_profiles_by_relevance(
        profiles,
        needle=needle,
        alias_map=alias_map,
    )


def _count_search_profiles(supa: Any, needle: str) -> int:
    return len(
        admin_user_search.fetch_search_candidate_ids(
            supa,
            needle,
            execute_rows=_execute_rows,
        )
    )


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
        query = query.or_(admin_user_search.build_profile_search_or_clause(needle))
    return query


def _apply_has_instagram(query: Any, has_instagram: Optional[bool]) -> Any:
    # Only the positive case is expressible cleanly alongside a search OR group;
    # the negative case falls back to the full in-memory path (see _can_paginate).
    if has_instagram is True:
        query = query.filter("instagram_handle", "not.is", "null").neq(
            "instagram_handle", ""
        )
    return query


_ACTIVITY_SORT_FIELDS = frozenset({"workouts", "imports", "last_active"})


def _profile_has_real_email(profile: Mapping[str, Any]) -> bool:
    email = str(profile.get("email") or "").strip().lower()
    return bool(email and "@" in email and not is_placeholder_profile_email(email))


def _profile_has_phone(profile: Mapping[str, Any]) -> bool:
    digits = re.sub(r"\D", "", str(profile.get("phone") or ""))
    return len(digits) >= 10


def _user_has_onboarding(user: Mapping[str, Any]) -> bool:
    onboarding = user.get("onboarding") or {}
    return bool(onboarding.get("completed_at"))


def _uses_post_hydration_filters(
    *,
    subscription_status: str,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool],
    has_imports: Optional[bool],
    has_email: Optional[bool],
    has_phone: Optional[bool],
    has_onboarding: Optional[bool],
) -> bool:
    return bool(
        has_instagram is False
        or (has_email is not None and not subscription_status.strip())
        or (has_phone is not None and not subscription_status.strip())
    )


def _all_profile_ids(supa: Any) -> set[str]:
    ids: set[str] = set()
    offset = 0
    while offset < _PROFILE_FETCH_CAP:
        rows = _execute_rows(
            supa.table("profiles")
            .select("id")
            .range(offset, offset + _PROFILE_PAGE_SIZE - 1)
        )
        if not rows:
            break
        for row in rows:
            uid = str(row.get("id") or "")
            if uid:
                ids.add(uid)
        if len(rows) < _PROFILE_PAGE_SIZE:
            break
        offset += _PROFILE_PAGE_SIZE
    return ids


def _distinct_user_ids_from_table(
    supa: Any,
    table: str,
    *,
    user_column: str = "user_id",
    select_columns: str = "user_id",
    row_matches: Optional[Any] = None,
) -> set[str]:
    ids: set[str] = set()
    offset = 0
    while offset < _PROFILE_FETCH_CAP:
        rows = _execute_rows(
            supa.table(table)
            .select(select_columns)
            .range(offset, offset + _RELATED_PAGE_SIZE - 1)
        )
        if not rows:
            break
        for row in rows:
            if row_matches is not None and not row_matches(row):
                continue
            uid = _row_user_id(row, user_column)
            if uid:
                ids.add(uid)
        if len(rows) < _RELATED_PAGE_SIZE:
            break
        offset += _RELATED_PAGE_SIZE
    return ids


def _onboarded_user_ids(supa: Any) -> set[str]:
    ids: set[str] = set()
    offset = 0
    while offset < _PROFILE_FETCH_CAP:
        rows = _execute_rows(
            supa.table("profile_onboarding")
            .select("user_id, completed_at")
            .range(offset, offset + _RELATED_PAGE_SIZE - 1)
        )
        if not rows:
            break
        for row in rows:
            if row.get("completed_at"):
                uid = _row_user_id(row, "user_id")
                if uid:
                    ids.add(uid)
        if len(rows) < _RELATED_PAGE_SIZE:
            break
        offset += _RELATED_PAGE_SIZE
    return ids


def _user_ids_for_activity_filters(
    supa: Any,
    *,
    has_workouts: Optional[bool],
    has_imports: Optional[bool],
    has_onboarding: Optional[bool],
) -> Optional[set[str]]:
    if has_workouts is None and has_imports is None and has_onboarding is None:
        return None

    candidate: Optional[set[str]] = None

    if has_workouts is not None:
        workout_ids = _distinct_user_ids_from_table(supa, "completed_workouts")
        workout_set = (
            workout_ids
            if has_workouts
            else _all_profile_ids(supa) - workout_ids
        )
        candidate = workout_set if candidate is None else candidate & workout_set

    if has_imports is not None:
        import_ids = _distinct_user_ids_from_table(
            supa,
            "saved_workouts",
            select_columns="user_id, job_id, source_url",
            row_matches=_is_imported_saved_workout,
        )
        import_set = (
            import_ids
            if has_imports
            else _all_profile_ids(supa) - import_ids
        )
        candidate = import_set if candidate is None else candidate & import_set

    if has_onboarding is not None:
        onboarded_ids = _onboarded_user_ids(supa)
        onboarding_set = (
            onboarded_ids
            if has_onboarding
            else _all_profile_ids(supa) - onboarded_ids
        )
        candidate = onboarding_set if candidate is None else candidate & onboarding_set

    return candidate or set()


def _resolve_candidate_user_ids(
    supa: Any,
    *,
    subscription_status: str,
    has_workouts: Optional[bool],
    has_imports: Optional[bool],
    has_onboarding: Optional[bool],
) -> Optional[set[str]]:
    candidate: Optional[set[str]] = None

    if subscription_status.strip():
        candidate = _user_ids_for_subscription_statuses(
            supa,
            _subscription_status_set(subscription_status),
        )

    activity_ids = _user_ids_for_activity_filters(
        supa,
        has_workouts=has_workouts,
        has_imports=has_imports,
        has_onboarding=has_onboarding,
    )
    if activity_ids is not None:
        candidate = activity_ids if candidate is None else candidate & activity_ids

    return candidate


def _subscription_status_set(subscription_status: str) -> set[str]:
    return {
        part.strip().lower()
        for part in subscription_status.split(",")
        if part.strip()
    }


def _user_ids_for_subscription_statuses(supa: Any, statuses: set[str]) -> set[str]:
    """Resolve user IDs matching any selected subscription bucket without full hydration."""
    matched: set[str] = set()

    if "creator_pass" in statuses:
        rows = _execute_rows(
            supa.table("profiles")
            .select("id")
            .not_.is_("creator_pass_redeemed_at", "null")
        )
        matched.update(str(row["id"]) for row in rows if row.get("id"))

    if "free_access" in statuses:
        rows = _execute_rows(
            supa.table("profiles")
            .select("id")
            .not_.is_("free_access_started_at", "null")
        )
        matched.update(str(row["id"]) for row in rows if row.get("id"))

    db_statuses = sorted(
        status
        for status in statuses
        if status not in {"creator_pass", "free_access", "unknown"}
    )
    if db_statuses:
        sub_rows = _execute_rows(
            supa.table("subscription_state")
            .select("user_id, status")
            .in_("status", db_statuses)
        )
        matched.update(str(row["user_id"]) for row in sub_rows if row.get("user_id"))

        rc_rows = _execute_rows(
            supa.table("revenuecat_users")
            .select("supabase_user_id, subscription_status")
            .in_("subscription_status", db_statuses)
        )
        matched.update(
            str(row["supabase_user_id"])
            for row in rc_rows
            if row.get("supabase_user_id")
        )

    if "unknown" in statuses:
        known: set[str] = set()
        known.update(
            str(row["id"])
            for row in _execute_rows(
                supa.table("profiles")
                .select("id")
                .not_.is_("creator_pass_redeemed_at", "null")
            )
            if row.get("id")
        )
        known.update(
            str(row["id"])
            for row in _execute_rows(
                supa.table("profiles")
                .select("id")
                .not_.is_("free_access_started_at", "null")
            )
            if row.get("id")
        )
        for table, id_col in (
            ("subscription_state", "user_id"),
            ("revenuecat_users", "supabase_user_id"),
        ):
            known.update(
                str(row[id_col])
                for row in _execute_rows(supa.table(table).select(id_col))
                if row.get(id_col)
            )
        all_rows = _execute_rows(supa.table("profiles").select("id"))
        matched.update(
            str(row["id"]) for row in all_rows if row.get("id") and str(row["id"]) not in known
        )

    return matched


def _profiles_for_user_ids(
    supa: Any,
    user_ids: set[str],
    *,
    needle: str,
    has_instagram: Optional[bool],
    has_email: Optional[bool],
    has_phone: Optional[bool],
) -> list[dict[str, Any]]:
    if not user_ids:
        return []

    profiles: list[dict[str, Any]] = []
    id_list = list(user_ids)
    for chunk_start in range(0, len(id_list), _RELATED_IN_CHUNK_SIZE):
        chunk = id_list[chunk_start : chunk_start + _RELATED_IN_CHUNK_SIZE]
        query = supa.table("profiles").select(PROFILE_SELECT).in_("id", chunk)
        query = _apply_profile_search(query, needle)
        query = _apply_has_instagram(query, has_instagram)
        profiles.extend(_execute_rows(query))

    if has_email is not None:
        profiles = [
            profile
            for profile in profiles
            if _profile_has_real_email(profile) is has_email
        ]
    if has_phone is not None:
        profiles = [
            profile
            for profile in profiles
            if _profile_has_phone(profile) is has_phone
        ]
    return profiles


def _can_candidate_prefilter(
    *,
    sort: SortField,
    subscription_status: str,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool],
    has_imports: Optional[bool],
    has_onboarding: Optional[bool],
) -> bool:
    if has_instagram is False:
        return False
    if subscription_status.strip():
        return True
    has_activity = (
        has_workouts is not None
        or has_imports is not None
        or has_onboarding is not None
    )
    return has_activity and sort not in _ACTIVITY_SORT_FIELDS


def _list_users_via_candidate_prefilter(
    supa: Any,
    *,
    needle: str,
    limit: int,
    offset: int,
    sort: SortField,
    direction: SortDirection,
    subscription_status: str,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool],
    has_imports: Optional[bool],
    has_email: Optional[bool],
    has_phone: Optional[bool],
    has_onboarding: Optional[bool],
) -> dict[str, Any]:
    candidate_ids = _resolve_candidate_user_ids(
        supa,
        subscription_status=subscription_status,
        has_workouts=has_workouts,
        has_imports=has_imports,
        has_onboarding=has_onboarding,
    )
    if candidate_ids is not None and not candidate_ids:
        return {"users": [], "total": 0, "limit": limit, "offset": offset}

    if needle:
        search_ids = set(
            admin_user_search.fetch_search_candidate_ids(
                supa,
                needle,
                execute_rows=_execute_rows,
            )
        )
        if candidate_ids is None:
            candidate_ids = search_ids
        else:
            candidate_ids &= search_ids
        if not candidate_ids:
            return {"users": [], "total": 0, "limit": limit, "offset": offset}
    elif candidate_ids is None:
        return {"users": [], "total": 0, "limit": limit, "offset": offset}

    profiles = _profiles_for_user_ids(
        supa,
        candidate_ids,
        needle="" if needle else needle,
        has_instagram=has_instagram,
        has_email=has_email,
        has_phone=has_phone,
    )

    if sort in _ACTIVITY_SORT_FIELDS:
        users = _hydrate_users(supa, profiles)
        users = _apply_filters(
            users,
            subscription_status="",
            has_instagram=has_instagram,
            has_workouts=has_workouts,
            has_imports=has_imports,
            has_email=has_email,
            has_phone=has_phone,
            has_onboarding=has_onboarding,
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

    if needle:
        alias_map = admin_user_search.fetch_alias_map_for_profiles(
            supa,
            [str(profile["id"]) for profile in profiles if profile.get("id")],
            execute_rows=_execute_rows,
        )
        profiles = admin_user_search.sort_profiles_by_relevance(
            profiles,
            needle=needle,
            alias_map=alias_map,
        )
    else:
        sort_column = _PROFILE_SORT_COLUMNS.get(sort, "created_at")
        profiles.sort(
            key=lambda profile: profile.get(sort_column) or "",
            reverse=direction == "desc",
        )

    total = len(profiles)
    page_profiles = profiles[offset : offset + limit]
    users = _hydrate_users(supa, page_profiles)
    users = _apply_filters(
        users,
        subscription_status=subscription_status,
        has_instagram=has_instagram,
        has_workouts=has_workouts,
        has_imports=has_imports,
        has_email=has_email,
        has_phone=has_phone,
        has_onboarding=has_onboarding,
    )
    return {
        "users": users,
        "total": total,
        "limit": limit,
        "offset": offset,
    }


def _can_paginate_in_db(
    *,
    sort: SortField,
    subscription_status: str,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool],
    has_imports: Optional[bool],
    has_email: Optional[bool],
    has_phone: Optional[bool],
    has_onboarding: Optional[bool],
) -> bool:
    return (
        sort in _PROFILE_SORT_COLUMNS
        and not subscription_status.strip()
        and not _uses_post_hydration_filters(
            subscription_status=subscription_status,
            has_instagram=has_instagram,
            has_workouts=has_workouts,
            has_imports=has_imports,
            has_email=has_email,
            has_phone=has_phone,
            has_onboarding=has_onboarding,
        )
    )


def _can_paginate_activity_in_db(
    *,
    sort: SortField,
    subscription_status: str,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool],
    has_imports: Optional[bool],
    has_email: Optional[bool],
    has_phone: Optional[bool],
    has_onboarding: Optional[bool],
) -> bool:
    if sort not in _ACTIVITY_SORT_FIELDS:
        return False
    if subscription_status.strip():
        return False
    if has_instagram is False:
        return False
    if has_email is not None or has_phone is not None:
        return False
    return True


def _fetch_profiles_by_ids(
    supa: Any,
    user_ids: list[str],
) -> list[dict[str, Any]]:
    if not user_ids:
        return []

    by_id: dict[str, dict[str, Any]] = {}
    for chunk_start in range(0, len(user_ids), _RELATED_IN_CHUNK_SIZE):
        chunk = user_ids[chunk_start : chunk_start + _RELATED_IN_CHUNK_SIZE]
        rows = _execute_rows(
            supa.table("profiles").select(PROFILE_SELECT).in_("id", chunk)
        )
        for row in rows:
            uid = str(row.get("id") or "")
            if uid:
                by_id[uid] = row

    return [by_id[uid] for uid in user_ids if uid in by_id]


def _fetch_activity_page_via_rpc(
    supa: Any,
    *,
    needle: str,
    sort: SortField,
    descending: bool,
    offset: int,
    limit: int,
    has_instagram: Optional[bool],
    has_workouts: Optional[bool] = None,
    has_imports: Optional[bool] = None,
    has_onboarding: Optional[bool] = None,
) -> Optional[tuple[list[str], int]]:
    rpc = getattr(supa, "rpc", None)
    if rpc is None:
        return None

    try:
        rows = _execute_rows(
            rpc(
                "admin_users_activity_page",
                {
                    "search_query": needle,
                    "sort_field": sort,
                    "sort_desc": descending,
                    "page_offset": offset,
                    "page_limit": limit,
                    "require_instagram": has_instagram,
                    "require_workouts": has_workouts,
                    "require_imports": has_imports,
                    "require_onboarding": has_onboarding,
                },
            )
        )
    except Exception as exc:
        logger.warning(
            "admin users activity RPC unavailable, falling back to full scan: %s",
            exc,
        )
        return None

    if not rows:
        return [], 0

    user_ids = [str(row["user_id"]) for row in rows if row.get("user_id")]
    total = int(rows[0].get("total_count") or 0)
    return user_ids, total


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
    raise_on_error: bool = False,
) -> list[dict[str, Any]]:
    if not user_ids:
        return []

    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    unique_user_ids = []
    for user_id in user_ids:
        if user_id not in seen:
            seen.add(user_id)
            unique_user_ids.append(user_id)

    for chunk_start in range(0, len(unique_user_ids), _RELATED_IN_CHUNK_SIZE):
        chunk = unique_user_ids[chunk_start : chunk_start + _RELATED_IN_CHUNK_SIZE]
        offset = 0
        while True:
            try:
                query = (
                    supa.table(table)
                    .select(select)
                    .in_(user_column, chunk)
                    .order(user_column)
                    .order("created_at")
                    .range(offset, offset + _RELATED_PAGE_SIZE - 1)
                )
                page = (
                    _execute_rows(query) if raise_on_error else _safe_rows(query)
                )
            except Exception:
                if raise_on_error:
                    raise
                logger.warning(
                    "admin users %s query failed for %s",
                    table,
                    user_column,
                    exc_info=True,
                )
                break
            if not page:
                break
            rows.extend(page)
            if len(page) < _RELATED_PAGE_SIZE:
                break
            offset += _RELATED_PAGE_SIZE
    return rows


def _row_user_id(row: dict[str, Any], *columns: str) -> str:
    for column in columns:
        value = row.get(column)
        if value:
            return str(value)
    return ""


def _is_imported_saved_workout(row: dict[str, Any]) -> bool:
    return bool(
        row.get("job_id")
        or (isinstance(row.get("source_url"), str) and row["source_url"].strip())
    )


def _revenuecat_rows_by_user(
    supa: Any,
    user_ids: list[str],
) -> dict[str, dict[str, Any]]:
    rows = _rows_by_user(
        supa,
        "revenuecat_users",
        "*",
        user_ids,
        user_column="supabase_user_id",
    )

    rc_by_user: dict[str, dict[str, Any]] = {}
    for row in rows:
        uid = _row_user_id(row, "supabase_user_id", "user_id")
        if uid:
            rc_by_user[uid] = row
    return rc_by_user


def _subscription_data_is_stale(user: dict[str, Any]) -> bool:
    subscription = user.get("subscription") or {}
    revenuecat = user.get("revenuecat") or {}
    sub_status = str(subscription.get("status") or "").strip().lower()
    rc_status = str(revenuecat.get("subscription_status") or "").strip().lower()

    if sub_status and sub_status not in ("unknown",):
        return False
    if rc_status and rc_status not in ("unknown",):
        if revenuecat.get("product_id") or revenuecat.get("expires_at"):
            return False
    return True


def _merge_subscription_snapshot(
    user: dict[str, Any],
    snapshot: dict[str, Any],
) -> dict[str, Any]:
    merged = dict(user)
    if _subscription_data_is_stale(user):
        if snapshot.get("subscription"):
            merged["subscription"] = snapshot["subscription"]
        if snapshot.get("revenuecat"):
            merged["revenuecat"] = snapshot["revenuecat"]
    return merged


def _enrich_subscription_from_revenuecat_api(
    user: dict[str, Any],
    user_id: str,
) -> dict[str, Any]:
    if not _subscription_data_is_stale(user):
        return user

    if not revenuecat_api.is_configured():
        enriched = dict(user)
        enriched["subscription_fetch_error"] = (
            "RevenueCat secret API key not configured on API server"
        )
        return enriched

    snapshot, error = revenuecat_api.fetch_admin_subscription_snapshot_result(
        user_id
    )
    if snapshot:
        return _merge_subscription_snapshot(user, snapshot)

    if error:
        enriched = dict(user)
        enriched["subscription_fetch_error"] = error
        return enriched
    return user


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

    def mark_active(uid: str, *values: Any) -> None:
        if uid not in activity:
            return
        activity[uid]["last_active_at"] = _max_iso(
            activity[uid]["last_active_at"],
            *values,
        )

    completed_rows = _rows_by_user(
        supa,
        "completed_workouts",
        "user_id, completed_at, created_at, updated_at",
        user_ids,
    )
    for row in completed_rows:
        uid = _row_user_id(row, "user_id")
        if uid not in activity:
            continue
        activity[uid]["workout_count"] += 1
        activity[uid]["last_workout_at"] = _max_iso(
            activity[uid]["last_workout_at"],
            row.get("completed_at"),
            row.get("created_at"),
            row.get("updated_at"),
        )
        mark_active(uid, activity[uid]["last_workout_at"])

    saved_rows = _rows_by_user(
        supa,
        "saved_workouts",
        "user_id, job_id, source_url, saved_at, created_at, updated_at",
        user_ids,
    )
    for row in saved_rows:
        uid = _row_user_id(row, "user_id")
        if uid not in activity:
            continue
        activity[uid]["saved_count"] += 1
        saved_at = _max_iso(
            row.get("saved_at"),
            row.get("created_at"),
            row.get("updated_at"),
        )
        mark_active(uid, saved_at)
        if not _is_imported_saved_workout(row):
            continue
        activity[uid]["import_count"] += 1
        activity[uid]["last_import_at"] = _max_iso(
            activity[uid]["last_import_at"],
            saved_at,
        )
        mark_active(uid, activity[uid]["last_import_at"])

    scheduled_rows = _rows_by_user(
        supa,
        "scheduled_workouts",
        "user_id, scheduled_for, created_at, updated_at",
        user_ids,
    )
    for row in scheduled_rows:
        uid = _row_user_id(row, "user_id")
        mark_active(
            uid,
            row.get("created_at"),
            row.get("updated_at"),
        )

    for profile in profiles:
        uid = str(profile.get("id") or "")
        if uid not in activity:
            continue
        activity[uid]["last_active_at"] = _max_iso(
            profile.get("created_at"),
            profile.get("updated_at"),
            activity[uid]["last_active_at"],
        )

    return activity


def _hydrate_users(
    supa: Any,
    profiles: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    if not profiles:
        return []

    user_ids = [str(p["id"]) for p in profiles if p.get("id")]

    rc_by_user = _revenuecat_rows_by_user(supa, user_ids)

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
    onboarding_by_user = {
        _row_user_id(row, "user_id"): row
        for row in onboarding_rows
        if _row_user_id(row, "user_id")
    }

    activity_by_user = _activity_for_users(supa, profiles)
    app_activity_by_user = user_app_activity.fetch_activity_by_user_ids(user_ids)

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
        app_row = app_activity_by_user.get(uid) or {}
        user = {
            "profile": profile,
            "revenuecat": rc_by_user.get(uid),
            "subscription": sub_by_user.get(uid),
            "onboarding": onboarding_by_user.get(uid),
            "activity": activity,
            "app_activity": {
                "app_version": app_row.get("app_version"),
                "platform": app_row.get("platform"),
                "last_seen_at": app_row.get("last_seen_at"),
            },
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
        last = _parse_dt(activity.get("last_active_at")) or datetime.min.replace(
            tzinfo=timezone.utc
        )
        return (
            int(activity.get("workout_count") or 0),
            int(activity.get("import_count") or 0),
            int(activity.get("saved_count") or 0),
            last,
        )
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
    has_imports: Optional[bool] = None,
    has_email: Optional[bool] = None,
    has_phone: Optional[bool] = None,
    has_onboarding: Optional[bool] = None,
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
    if has_imports is not None:
        filtered = [
            user
            for user in filtered
            if bool(user["activity"].get("import_count")) is has_imports
        ]
    if has_email is not None:
        filtered = [
            user
            for user in filtered
            if _profile_has_real_email(user["profile"]) is has_email
        ]
    if has_phone is not None:
        filtered = [
            user
            for user in filtered
            if _profile_has_phone(user["profile"]) is has_phone
        ]
    if has_onboarding is not None:
        filtered = [
            user
            for user in filtered
            if _user_has_onboarding(user) is has_onboarding
        ]
    return filtered


@router.get(
    "/app-version-adoption",
    dependencies=[Depends(require_admin_users_access)],
)
def app_version_adoption(
    days: int = Query(30, ge=1, le=365),
) -> dict[str, Any]:
    """Newest-version adoption among users seen in the last N days."""
    return user_app_activity.get_app_version_adoption(days=days)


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
    has_imports: Optional[bool] = Query(default=None),
    has_email: Optional[bool] = Query(default=None),
    has_phone: Optional[bool] = Query(default=None),
    has_onboarding: Optional[bool] = Query(default=None),
) -> dict[str, Any]:
    supa = get_supabase()

    needle = admin_user_search.normalize_admin_user_search(search)

    if _can_candidate_prefilter(
        sort=sort,
        subscription_status=subscription_status,
        has_instagram=has_instagram,
        has_workouts=has_workouts,
        has_imports=has_imports,
        has_onboarding=has_onboarding,
    ):
        try:
            return _list_users_via_candidate_prefilter(
                supa,
                needle=needle,
                limit=limit,
                offset=offset,
                sort=sort,
                direction=direction,
                subscription_status=subscription_status,
                has_instagram=has_instagram,
                has_workouts=has_workouts,
                has_imports=has_imports,
                has_email=has_email,
                has_phone=has_phone,
                has_onboarding=has_onboarding,
            )
        except Exception as exc:
            logger.exception("admin users candidate prefilter failed: %s", exc)
            raise HTTPException(
                status_code=503,
                detail="Admin users data source temporarily unavailable. Please retry.",
            ) from exc

    # Search uses the token-aware relevance path so multi-word queries
    # (e.g. "Nathan Encinias") work and results rank best-match first.
    if needle:
        profiles: list[dict[str, Any]] | None = None
        try:
            profiles = _fetch_search_profiles(supa, needle)
        except Exception as exc:
            logger.warning(
                "admin users relevance search failed, falling back to DB search: %s",
                exc,
            )

        if profiles is not None:
            if not profiles:
                return {"users": [], "total": 0, "limit": limit, "offset": offset}

            users = _hydrate_users(supa, profiles)
            users = _apply_filters(
                users,
                subscription_status=subscription_status,
                has_instagram=has_instagram,
                has_workouts=has_workouts,
                has_imports=has_imports,
                has_email=has_email,
                has_phone=has_phone,
                has_onboarding=has_onboarding,
            )
            total = len(users)
            page_users = users[offset : offset + limit]
            return {
                "users": page_users,
                "total": total,
                "limit": limit,
                "offset": offset,
            }

    # Fast path: when the request only sorts/filters on `profiles` columns we
    # page at the database level and hydrate just the rows we return. This keeps
    # the query load proportional to the page size instead of the entire user
    # base, which is what was tipping the dashboard into 503 timeouts.
    if _can_paginate_activity_in_db(
        sort=sort,
        subscription_status=subscription_status,
        has_instagram=has_instagram,
        has_workouts=has_workouts,
        has_imports=has_imports,
        has_email=has_email,
        has_phone=has_phone,
        has_onboarding=has_onboarding,
    ):
        rpc_page = _fetch_activity_page_via_rpc(
            supa,
            needle=needle,
            sort=sort,
            descending=direction == "desc",
            offset=offset,
            limit=limit,
            has_instagram=has_instagram,
            has_workouts=has_workouts,
            has_imports=has_imports,
            has_onboarding=has_onboarding,
        )
        if rpc_page is not None:
            user_ids, total = rpc_page
            page_profiles = _fetch_profiles_by_ids(supa, user_ids)
            return {
                "users": _hydrate_users(supa, page_profiles),
                "total": total,
                "limit": limit,
                "offset": offset,
            }

    if _can_paginate_in_db(
        sort=sort,
        subscription_status=subscription_status,
        has_instagram=has_instagram,
        has_workouts=has_workouts,
        has_imports=has_imports,
        has_email=has_email,
        has_phone=has_phone,
        has_onboarding=has_onboarding,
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
        has_imports=has_imports,
        has_email=has_email,
        has_phone=has_phone,
        has_onboarding=has_onboarding,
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


@router.get("/cancellations", dependencies=[Depends(require_admin_users_access)])
def list_cancellations(
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    product: str = Query(
        "coaching",
        pattern="^(all|coaching|pro)$",
        description="Default coaching so thin FitFo Pro cancels don't dominate.",
    ),
) -> dict[str, Any]:
    """Cancellation exit surveys, newest first, for the admin users dashboard.

    Defaults to ``product=coaching`` (comprehensive exit interview). Use
    ``product=pro`` for FitFo Pro App Store cancels, or ``all``.
    """
    supa = get_supabase()
    base = supa.table("cancellation_feedback").select(
        "id, name, phone, email, wants_cancellation, cancel_reason, "
        "answers, user_agent, created_at, product, source"
    )
    raw_rows = _safe_rows(base.order("created_at", desc=True).limit(1000))
    deduped = dedupe_cancellation_rows(raw_rows)
    if product != "all":
        filtered: list[dict[str, Any]] = []
        for row in deduped:
            row_product = (row.get("product") or "").strip().lower()
            row_source = (row.get("source") or "").strip().lower()
            is_pro = row_product == "pro" or "pro_cancel" in row_source
            is_coaching = (
                row_product == "coaching"
                or "coaching" in row_source
                or (
                    not is_pro
                    and isinstance(row.get("answers"), dict)
                    and (
                        row["answers"].get("survey_version") == 1
                        or "primary_reason_detail" in row["answers"]
                        or "intent" in row["answers"]
                    )
                )
            )
            if product == "pro" and is_pro:
                filtered.append(row)
            elif product == "coaching" and is_coaching and not is_pro:
                filtered.append(row)
        deduped = filtered
    total = len(deduped)
    rows = deduped[offset : offset + limit]
    return {
        "cancellations": rows,
        "total": total,
        "limit": limit,
        "offset": offset,
        "product": product,
    }


@router.get("/churn", dependencies=[Depends(require_admin_users_access)])
def list_churn(
    product: str = Query(
        "all",
        pattern="^(all|pro|coaching|feedback)$",
        description="all | pro | coaching | feedback",
    ),
    days: int = Query(90, ge=1, le=730),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    include_pending: bool = Query(True),
) -> dict[str, Any]:
    """Unified churn board: Pro (RevenueCat), coaching (Stripe), and cancel-form
    submissions — with lightweight history + reason tallies."""
    from app.services.admin_churn import list_churn_board

    return list_churn_board(
        product=product,
        days=days,
        limit=limit,
        offset=offset,
        include_pending=include_pending,
    )


_EXERCISE_SUGGESTION_SELECT = (
    "id, name, coarse_group, primary_muscles, secondary_muscles, muscle_groups, "
    "equipment, movement, unilateral, default_sets, default_reps, default_rest_sec, "
    "default_duration_sec, step_instructions, benefits, common_mistakes, about, "
    "movement_pattern, primary_muscle_group, media_url, submitter_email, "
    "status, created_at, completed_at"
)
_EXERCISE_SUGGESTION_SELECT_LEGACY = (
    "id, name, muscle_groups, equipment, movement, unilateral, "
    "default_sets, default_reps, default_rest_sec, step_instructions, "
    "benefits, common_mistakes, about, media_url, submitter_email, "
    "status, created_at"
)
_ADDED_SUGGESTIONS_KEEP = 20
_EXERCISE_ID_RE = re.compile(r"^[a-z0-9_]+$")


class ExerciseSuggestionActionRequest(BaseModel):
    suggestion_id: str = Field(..., min_length=1, max_length=80)


def _exercise_suggestion_table(supa: Any):
    return supa.table("exercise_suggestions")


def _fetch_exercise_suggestion_rows(
    supa: Any,
    *,
    select: str = _EXERCISE_SUGGESTION_SELECT,
    suggestion_id: Optional[str] = None,
    limit: Optional[int] = None,
) -> list[dict[str, Any]]:
    query = _exercise_suggestion_table(supa).select(select)
    if suggestion_id:
        query = query.eq("id", suggestion_id).limit(1)
    if limit is not None:
        query = query.limit(limit)
    try:
        return _execute_rows(query)
    except Exception as exc:
        if select == _EXERCISE_SUGGESTION_SELECT:
            logger.warning(
                "exercise suggestion select failed (retrying legacy columns): %s",
                exc,
            )
            return _fetch_exercise_suggestion_rows(
                supa,
                select=_EXERCISE_SUGGESTION_SELECT_LEGACY,
                suggestion_id=suggestion_id,
                limit=limit,
            )
        raise


def _mark_exercise_suggestion_added(
    supa: Any,
    *,
    suggestion_id: str,
    already_complete: bool,
) -> None:
    if already_complete:
        return
    completed_at = datetime.now(timezone.utc).isoformat()
    try:
        _exercise_suggestion_table(supa).update(
            {"status": "added", "completed_at": completed_at}
        ).eq("id", suggestion_id).execute()
    except Exception as exc:
        logger.warning(
            "exercise suggestion complete update with completed_at failed: %s",
            exc,
        )
        _exercise_suggestion_table(supa).update({"status": "added"}).eq(
            "id", suggestion_id
        ).execute()


def _complete_exercise_suggestion_by_id(suggestion_id: str) -> dict[str, Any]:
    """Mark a suggestion as added, notify the submitter, and prune old rows."""
    from app.services import exercise_suggestion_emails

    supa = get_supabase()
    rows = _fetch_exercise_suggestion_rows(supa, suggestion_id=suggestion_id)
    if not rows:
        raise HTTPException(status_code=404, detail="Suggestion not found")

    row = rows[0]
    already_complete = row.get("status") == "added"
    _mark_exercise_suggestion_added(
        supa,
        suggestion_id=suggestion_id,
        already_complete=already_complete,
    )

    email_sent = False
    submitter = (row.get("submitter_email") or "").strip()
    if submitter and not already_complete:
        email_sent = exercise_suggestion_emails.send_added_confirmation(
            to_email=submitter,
            exercise_name=(row.get("name") or "your exercise"),
        )

    pruned = _prune_old_added_exercise_suggestions(supa)

    updated_rows = _fetch_exercise_suggestion_rows(supa, suggestion_id=suggestion_id)
    return {
        "ok": True,
        "already_complete": already_complete,
        "email_sent": email_sent,
        "pruned": pruned,
        "suggestion": updated_rows[0] if updated_rows else row,
    }


def _autofill_exercise_suggestion_by_id(suggestion_id: str) -> dict[str, Any]:
    from app.services import exercise_suggestion_sql_ai

    supa = get_supabase()
    rows = _fetch_exercise_suggestion_rows(supa, suggestion_id=suggestion_id)
    if not rows:
        raise HTTPException(status_code=404, detail="Suggestion not found")
    return exercise_suggestion_sql_ai.autofill_sql_fields_sync(rows[0])


def _prune_old_added_exercise_suggestions(supa: Any) -> int:
    """Keep only the newest ``_ADDED_SUGGESTIONS_KEEP`` rows with status added."""
    rows = _safe_rows(
        supa.table("exercise_suggestions")
        .select("id, completed_at, created_at")
        .eq("status", "added")
        .order("completed_at", desc=True)
    )
    rows.sort(
        key=lambda row: row.get("completed_at") or row.get("created_at") or "",
        reverse=True,
    )
    stale_ids = [row["id"] for row in rows[_ADDED_SUGGESTIONS_KEEP:] if row.get("id")]
    if not stale_ids:
        return 0
    try:
        supa.table("exercise_suggestions").delete().in_("id", stale_ids).execute()
    except Exception as exc:
        logger.warning("prune added exercise suggestions failed: %s", exc)
        return 0
    return len(stale_ids)


@router.get(
    "/exercise-suggestions/exercise-id-available",
    dependencies=[Depends(require_admin_users_access)],
)
def exercise_suggestion_id_available(
    exercise_id: str = Query(..., min_length=1, max_length=120),
) -> dict[str, Any]:
    """Return whether an exercise id is free to use in the catalog."""
    clean = exercise_id.strip().lower()
    if not _EXERCISE_ID_RE.match(clean):
        return {
            "available": False,
            "exercise_id": clean,
            "reason": "invalid_format",
        }
    supa = get_supabase()
    rows = _safe_rows(
        supa.table("exercises").select("id").eq("id", clean).limit(1)
    )
    return {"available": len(rows) == 0, "exercise_id": clean}


@router.get(
    "/exercise-suggestions", dependencies=[Depends(require_admin_users_access)]
)
def list_exercise_suggestions(
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    queue: Literal["review", "added"] = Query("review"),
) -> dict[str, Any]:
    """Community exercise suggestions (from the public /exercise-suggestion
    form), newest first. ``queue=review`` excludes completed rows;
    ``queue=added`` returns the recently completed list (max 20)."""
    supa = get_supabase()
    if queue == "added":
        limit = min(limit, _ADDED_SUGGESTIONS_KEEP)
    base = supa.table("exercise_suggestions").select(_EXERCISE_SUGGESTION_SELECT)
    if queue == "added":
        base = base.eq("status", "added")
    else:
        base = base.neq("status", "added")
    rows = _safe_rows(
        base.order("created_at", desc=True).range(offset, offset + limit - 1)
    )
    if queue == "added":
        rows.sort(
            key=lambda row: row.get("completed_at") or row.get("created_at") or "",
            reverse=True,
        )
        rows = rows[:limit]
    return {"suggestions": rows, "total": len(rows), "limit": limit, "offset": offset}


@router.post(
    "/exercise-suggestions/complete",
    dependencies=[Depends(require_admin_users_access)],
)
def complete_exercise_suggestion(
    body: ExerciseSuggestionActionRequest,
) -> dict[str, Any]:
    """Mark a suggestion complete (flat route — avoids path-param proxy issues)."""
    return _complete_exercise_suggestion_by_id(body.suggestion_id.strip())


@router.post(
    "/exercise-suggestions/sql-autofill",
    dependencies=[Depends(require_admin_users_access)],
)
def autofill_exercise_suggestion_sql_body(
    body: ExerciseSuggestionActionRequest,
) -> dict[str, Any]:
    """AI autofill for catalog SQL fields (flat route)."""
    return _autofill_exercise_suggestion_by_id(body.suggestion_id.strip())


@router.post(
    "/exercise-suggestions/{suggestion_id}/complete",
    dependencies=[Depends(require_admin_users_access)],
)
def complete_exercise_suggestion_by_path(suggestion_id: str) -> dict[str, Any]:
    """Mark a suggestion complete (legacy path-param route)."""
    return _complete_exercise_suggestion_by_id(suggestion_id)


@router.post(
    "/exercise-suggestions/{suggestion_id}/sql-autofill",
    dependencies=[Depends(require_admin_users_access)],
)
def autofill_exercise_suggestion_sql_by_path(suggestion_id: str) -> dict[str, Any]:
    """AI autofill (legacy path-param route)."""
    return _autofill_exercise_suggestion_by_id(suggestion_id)


_MODERATOR_APPLICATION_SELECT = (
    "id, full_name, email, phone, city, country, timezone, fitfo_username, "
    "instagram, tiktok, linkedin, discord, portfolio_url, why_moderate, "
    "fitness_background, moderation_experience, communities_involved, "
    "hours_per_week, preferred_hours, reference_name, reference_contact, "
    "reference_relationship, scenario_spam, scenario_conflict, scenario_harassment, "
    "anything_else, read_community_rules, agree_guidelines, status, admin_notes, "
    "reviewed_at, reviewed_by, user_agent, created_at"
)
_MODERATOR_STATUSES = ("new", "reviewing", "approved", "rejected")


class ModeratorApplicationReviewRequest(BaseModel):
    status: Literal["new", "reviewing", "approved", "rejected"]
    admin_notes: Optional[str] = Field(None, max_length=4000)
    reviewed_by: Optional[str] = Field(None, max_length=200)


@router.get(
    "/moderator-applications",
    dependencies=[Depends(require_admin_users_access)],
)
def list_moderator_applications(
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    status: Optional[Literal["new", "reviewing", "approved", "rejected"]] = Query(
        None
    ),
) -> dict[str, Any]:
    """Community moderator applications from the public /community-moderator form."""
    supa = get_supabase()
    base = supa.table("community_moderator_applications").select(
        _MODERATOR_APPLICATION_SELECT
    )
    if status:
        base = base.eq("status", status)
    rows = _safe_rows(
        base.order("created_at", desc=True).range(offset, offset + limit - 1)
    )
    return {
        "applications": rows,
        "total": len(rows),
        "limit": limit,
        "offset": offset,
    }


@router.patch(
    "/moderator-applications/{application_id}",
    dependencies=[Depends(require_admin_users_access)],
)
def review_moderator_application(
    application_id: str,
    body: ModeratorApplicationReviewRequest,
) -> dict[str, Any]:
    """Update review status and admin notes for one moderator application."""
    if body.status not in _MODERATOR_STATUSES:
        raise HTTPException(status_code=422, detail="Invalid status")

    patch: dict[str, Any] = {
        "status": body.status,
        "admin_notes": (body.admin_notes or "").strip() or None,
        "reviewed_at": datetime.now(timezone.utc).isoformat(),
        "reviewed_by": (body.reviewed_by or "").strip() or None,
    }
    rows = _safe_rows(
        get_supabase()
        .table("community_moderator_applications")
        .update(patch)
        .eq("id", application_id.strip())
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found")
    return {"application": rows[0]}


_COACH_PARTNER_APPLICATION_LEGACY_SELECT = (
    "id, full_name, email, phone, instagram, tiktok, youtube, website_url, "
    "niche, community_size, current_monetization, why_fitfo, community_plan, "
    "anything_else, agree_terms, status, admin_notes, reviewed_at, reviewed_by, "
    "user_agent, created_at"
)
_COACH_PARTNER_APPLICATION_SELECT = (
    "id, full_name, email, phone, instagram, tiktok, youtube, website_url, "
    "niche, community_size, current_monetization, why_fitfo, community_plan, "
    "handle, other_handles, combined_following, interest_level, "
    "monthly_estimate, plans_offered, unique_value, source, "
    "anything_else, agree_terms, status, admin_notes, reviewed_at, reviewed_by, "
    "user_agent, created_at"
)
_COACH_PARTNER_STATUSES = ("new", "reviewing", "approved", "rejected")


class CoachPartnerApplicationReviewRequest(BaseModel):
    status: Literal["new", "reviewing", "approved", "rejected"]
    admin_notes: Optional[str] = Field(None, max_length=4000)
    reviewed_by: Optional[str] = Field(None, max_length=200)


@router.get(
    "/coach-partner-applications",
    dependencies=[Depends(require_admin_users_access)],
)
def list_coach_partner_applications(
    limit: int = Query(200, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    status: Optional[Literal["new", "reviewing", "approved", "rejected"]] = Query(
        None
    ),
) -> dict[str, Any]:
    """Coach/creator partner applications from both the legacy /coaching/apply
    form and the new /coaching/applications form."""
    supa = get_supabase()

    def build_query(columns: str) -> Any:
        # Query builders are single-use, so this must be rebuilt (not reused)
        # for the legacy-select fallback below.
        query = supa.table("coach_partner_applications").select(columns)
        if status:
            query = query.eq("status", status)
        return query.order("created_at", desc=True).range(
            offset, offset + limit - 1
        )

    try:
        rows = _execute_rows(build_query(_COACH_PARTNER_APPLICATION_SELECT))
    except Exception as exc:  # noqa: BLE001
        # The extended select references columns added by migration 224
        # (apps/api/sql/225_coach_application_questions.sql). Migrations here
        # are applied manually in Supabase and can lag behind the code — if
        # that migration hasn't run yet, `_safe_rows` would silently swallow
        # the error and show an empty queue. Surface it here instead and fall
        # back to the legacy column set so the admin queue keeps working.
        logger.warning(
            "coach partner applications: extended select failed, falling "
            "back to legacy select (has apps/api/sql/224_coach_application_"
            "questions.sql been applied?): %s",
            exc,
        )
        rows = _safe_rows(build_query(_COACH_PARTNER_APPLICATION_LEGACY_SELECT))

    return {
        "applications": rows,
        "total": len(rows),
        "limit": limit,
        "offset": offset,
    }


@router.patch(
    "/coach-partner-applications/{application_id}",
    dependencies=[Depends(require_admin_users_access)],
)
def review_coach_partner_application(
    application_id: str,
    body: CoachPartnerApplicationReviewRequest,
) -> dict[str, Any]:
    """Update review status and admin notes for one coach partner application."""
    if body.status not in _COACH_PARTNER_STATUSES:
        raise HTTPException(status_code=422, detail="Invalid status")

    patch: dict[str, Any] = {
        "status": body.status,
        "admin_notes": (body.admin_notes or "").strip() or None,
        "reviewed_at": datetime.now(timezone.utc).isoformat(),
        "reviewed_by": (body.reviewed_by or "").strip() or None,
    }
    rows = _safe_rows(
        get_supabase()
        .table("coach_partner_applications")
        .update(patch)
        .eq("id", application_id.strip())
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found")
    return {"application": rows[0]}


_DEVELOPER_APPLICATION_BUCKET = (
    os.environ.get("SUPABASE_DEVELOPER_APPLICATIONS_BUCKET")
    or "developer-applications"
).strip()
_DEVELOPER_APPLICATION_VIDEO_BUCKET = (
    os.environ.get("SUPABASE_DEVELOPER_APPLICATION_VIDEOS_BUCKET")
    or "developer-application-videos"
).strip()
_DEVELOPER_APPLICATION_SELECT = (
    "id, full_name, email, phone, age, school, github_url, portfolio_url, "
    "linkedin_url, instagram_url, video_url, video_path, video_filename, "
    "video_content_type, video_size_bytes, video_uploaded_at, resume_path, "
    "resume_filename, resume_content_type, agree_review, status, admin_notes, "
    "reviewed_at, reviewed_by, ai_score, "
    "ai_recommendation, ai_summary, ai_strengths, ai_concerns, ai_model, "
    "ai_reviewed_at, user_agent, created_at"
)
_DEVELOPER_APPLICATION_LEGACY_SELECT = (
    "id, full_name, email, age, school, github_url, portfolio_url, "
    "linkedin_url, instagram_url, video_url, resume_path, resume_filename, "
    "resume_content_type, agree_review, status, admin_notes, reviewed_at, "
    "reviewed_by, ai_score, ai_recommendation, ai_summary, ai_strengths, "
    "ai_concerns, ai_model, ai_reviewed_at, user_agent, created_at"
)
_DEVELOPER_APPLICATION_STATUSES = ("new", "reviewing", "interview", "rejected")


class DeveloperApplicationReviewRequest(BaseModel):
    status: Literal["new", "reviewing", "interview", "rejected"]
    admin_notes: Optional[str] = Field(None, max_length=4000)
    reviewed_by: Optional[str] = Field(None, max_length=200)


def _with_developer_resume_url(row: dict[str, Any]) -> dict[str, Any]:
    enriched = dict(row)
    legacy_metadata, visible_notes = split_legacy_metadata(
        enriched.get("admin_notes")
    )
    for key in (
        "phone",
        "video_path",
        "video_filename",
        "video_content_type",
        "video_size_bytes",
        "video_uploaded_at",
    ):
        if enriched.get(key) in (None, ""):
            enriched[key] = legacy_metadata.get(key)
    enriched["admin_notes"] = visible_notes
    path = str(enriched.get("resume_path") or "").strip()
    enriched["resume_url"] = (
        create_signed_download_url_for_path(
            bucket=_DEVELOPER_APPLICATION_BUCKET,
            path=path,
            expires_in_seconds=3600,
        )
        if path
        else None
    )
    video_path = str(enriched.get("video_path") or "").strip()
    # Sign whenever the object actually exists in storage rather than gating on
    # the `video_uploaded_at` flag. The client stamps that flag from a
    # post-upload callback that can fail (closed tab, flaky network) even after
    # the file finished uploading, which otherwise strands a watchable video as
    # "Upload pending" forever. Supabase only signs objects that exist, so a
    # returned URL is proof the upload landed; a genuinely incomplete upload
    # signs to None and correctly stays pending.
    enriched["video_file_url"] = (
        create_signed_download_url_for_path(
            bucket=_DEVELOPER_APPLICATION_VIDEO_BUCKET,
            path=video_path,
            expires_in_seconds=3600,
        )
        if video_path
        else None
    )
    if enriched["video_file_url"]:
        enriched["video_upload_status"] = "ready"
    elif str(enriched.get("video_url") or "").strip():
        enriched["video_upload_status"] = "link"
    elif video_path:
        created_at = _parse_dt(enriched.get("created_at"))
        still_recent = bool(
            created_at
            and datetime.now(timezone.utc) - created_at < timedelta(minutes=10)
        )
        enriched["video_upload_status"] = (
            "pending" if still_recent else "failed"
        )
    else:
        enriched["video_upload_status"] = "not_submitted"
    return enriched


def _dedupe_developer_applications(
    applications: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Collapse retries made with a second email but the same applicant phone."""
    deduped: list[dict[str, Any]] = []
    by_identity: dict[str, dict[str, Any]] = {}
    material_fields = (
        "video_url",
        "video_file_url",
        "video_filename",
        "video_size_bytes",
        "video_uploaded_at",
        "video_upload_status",
    )
    profile_fields = (
        "github_url",
        "portfolio_url",
        "linkedin_url",
        "instagram_url",
    )
    for application in applications:
        phone_digits = re.sub(r"\D", "", str(application.get("phone") or ""))
        if len(phone_digits) >= 7:
            identity = f"phone:{phone_digits}"
        else:
            identity = (
                f"name:{str(application.get('full_name') or '').strip().lower()}|"
                f"school:{str(application.get('school') or '').strip().lower()}"
            )
        existing = by_identity.get(identity)
        if existing is None:
            by_identity[identity] = application
            deduped.append(application)
            continue

        existing_has_video = bool(
            existing.get("video_file_url") or existing.get("video_url")
        )
        application_has_video = bool(
            application.get("video_file_url") or application.get("video_url")
        )
        if application_has_video and not existing_has_video:
            for field in material_fields:
                existing[field] = application.get(field)
        for field in profile_fields:
            if not existing.get(field) and application.get(field):
                existing[field] = application.get(field)
    return deduped


def _developer_application_update_rows(
    supa: Any,
    application_id: str,
    patch: dict[str, Any],
) -> list[dict[str, Any]]:
    """Update one applicant and return the full updated row.

    PostgREST already returns the updated representation for a PATCH
    (`Prefer: return=representation`), so we must not chain `.select(...)`: the
    postgrest filter builder returned by `.update().eq()` has no `select`
    method, and calling it raised on every save (surfacing as a 502). The
    representation includes every column regardless of table shape, so no
    legacy-select fallback is needed here.
    """
    return _execute_rows(
        supa.table("developer_applications").update(patch).eq("id", application_id),
        attempts=1,
    )


def _developer_application_by_id(
    supa: Any,
    application_id: str,
) -> list[dict[str, Any]]:
    try:
        return _execute_rows(
            supa.table("developer_applications")
            .select(_DEVELOPER_APPLICATION_SELECT)
            .eq("id", application_id)
            .limit(1),
            attempts=1,
        )
    except Exception as exc:
        if not is_missing_developer_application_column(exc):
            raise
        return _execute_rows(
            supa.table("developer_applications")
            .select(_DEVELOPER_APPLICATION_LEGACY_SELECT)
            .eq("id", application_id)
            .limit(1),
            attempts=1,
        )


@router.get(
    "/developer-applications",
    dependencies=[Depends(require_admin_users_access)],
)
def list_developer_applications(
    limit: int = Query(500, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    status: Optional[
        Literal["new", "reviewing", "interview", "rejected"]
    ] = Query(None),
) -> dict[str, Any]:
    """Developer applications with private, one-hour resume download links."""
    supa = get_supabase()

    def build_query(columns: str) -> Any:
        query = supa.table("developer_applications").select(columns)
        if status:
            query = query.eq("status", status)
        return query.order("created_at", desc=True).range(
            offset, offset + limit - 1
        )

    try:
        rows = _execute_rows(build_query(_DEVELOPER_APPLICATION_SELECT), attempts=1)
    except Exception as exc:
        if not is_missing_developer_application_column(exc):
            logger.exception("developer application list failed")
            raise HTTPException(
                status_code=502,
                detail="Could not load applications.",
            ) from exc
        rows = _execute_rows(
            build_query(_DEVELOPER_APPLICATION_LEGACY_SELECT), attempts=1
        )
    applications = _dedupe_developer_applications(
        [_with_developer_resume_url(row) for row in rows]
    )
    return {
        "applications": applications,
        "total": len(applications),
        "limit": limit,
        "offset": offset,
    }


@router.patch(
    "/developer-applications/{application_id}",
    dependencies=[Depends(require_admin_users_access)],
)
def review_developer_application(
    application_id: str,
    body: DeveloperApplicationReviewRequest,
) -> dict[str, Any]:
    """Save recruiting status and internal review notes for one applicant."""
    if body.status not in _DEVELOPER_APPLICATION_STATUSES:
        raise HTTPException(status_code=422, detail="Invalid status")

    supa = get_supabase()
    clean_id = application_id.strip()
    existing = _safe_rows(
        supa.table("developer_applications")
        .select("admin_notes")
        .eq("id", clean_id)
        .limit(1)
    )
    if not existing:
        raise HTTPException(status_code=404, detail="Application not found")
    legacy_metadata, _ = split_legacy_metadata(existing[0].get("admin_notes"))
    clean_notes = (body.admin_notes or "").strip() or None
    stored_notes = (
        join_legacy_metadata(legacy_metadata, clean_notes)
        if legacy_metadata
        else clean_notes
    )
    patch: dict[str, Any] = {
        "status": body.status,
        "admin_notes": stored_notes,
        "reviewed_at": datetime.now(timezone.utc).isoformat(),
        "reviewed_by": (body.reviewed_by or "").strip() or None,
    }
    try:
        rows = _developer_application_update_rows(supa, clean_id, patch)
    except Exception as exc:
        logger.exception("developer application review update failed")
        raise HTTPException(
            status_code=502,
            detail="Could not save the application review.",
        ) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found")
    return {"application": _with_developer_resume_url(rows[0])}


@router.post(
    "/developer-applications/{application_id}/ai-review",
    dependencies=[Depends(require_admin_users_access)],
)
async def ai_review_developer_application(
    application_id: str,
) -> dict[str, Any]:
    """Generate and persist an evidence-based reviewer aid for one applicant."""
    supa = get_supabase()
    clean_id = application_id.strip()
    try:
        rows = _developer_application_by_id(supa, clean_id)
    except Exception as exc:
        logger.exception("developer application read failed")
        raise HTTPException(
            status_code=502,
            detail="Could not load the application.",
        ) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Application not found")
    application = _with_developer_resume_url(rows[0])
    resume_path = str(application.get("resume_path") or "").strip()
    if not resume_path:
        raise HTTPException(status_code=422, detail="This application has no resume.")
    try:
        raw = supa.storage.from_(_DEVELOPER_APPLICATION_BUCKET).download(resume_path)
    except Exception as exc:
        logger.exception("developer resume download failed")
        raise HTTPException(status_code=502, detail="Could not load the resume.") from exc
    if isinstance(raw, memoryview):
        raw = raw.tobytes()
    if not isinstance(raw, (bytes, bytearray)) or not raw:
        raise HTTPException(status_code=502, detail="Could not load the resume.")

    try:
        review = await developer_application_review.review_application(
            application,
            resume_content=bytes(raw),
        )
    except Exception as exc:
        logger.exception("developer application AI review failed")
        detail = (
            "AI review is not configured. Set OPENAI_API_KEY on the API."
            if "OPENAI_API_KEY is not set" in str(exc)
            else "The AI review could not be generated. Try again."
        )
        raise HTTPException(
            status_code=503 if "not configured" in detail else 502,
            detail=detail,
        ) from exc

    review["ai_reviewed_at"] = datetime.now(timezone.utc).isoformat()
    try:
        updated = _developer_application_update_rows(supa, clean_id, review)
    except Exception as exc:
        logger.exception("developer application AI review save failed")
        raise HTTPException(
            status_code=502,
            detail="Could not save the AI review.",
        ) from exc
    if not updated:
        raise HTTPException(status_code=500, detail="Could not save the AI review.")
    return {"application": _with_developer_resume_url(updated[0])}


_TIME_TO_FIRST_LABELS = {
    "within_24h": "Same day / <24h",
    "day_1_3": "1–3 days",
    "day_4_7": "4–7 days",
    "week_2": "8–14 days",
    "week_3_4": "15–30 days",
    "after_30d": "30+ days",
    "never": "Never",
}


def _hours_between(start: Optional[datetime], end: Optional[datetime]) -> Optional[float]:
    if start is None or end is None:
        return None
    delta = end - start
    if delta.total_seconds() < 0:
        delta = timedelta(0)
    return round(delta.total_seconds() / 3600, 1)


def _days_between(start: Optional[datetime], end: Optional[datetime]) -> Optional[float]:
    hours = _hours_between(start, end)
    if hours is None:
        return None
    return round(hours / 24, 1)


def _time_to_first_bucket(delta: timedelta) -> str:
    hours = delta.total_seconds() / 3600
    if hours <= 24:
        return "within_24h"
    days = delta.total_seconds() / 86400
    if days <= 3:
        return "day_1_3"
    if days <= 7:
        return "day_4_7"
    if days <= 14:
        return "week_2"
    if days <= 30:
        return "week_3_4"
    return "after_30d"


def _workout_streak_days(workout_rows: list[dict[str, Any]]) -> dict[str, int]:
    dates: set[Any] = set()
    for row in workout_rows:
        moment = _parse_dt(row.get("completed_at")) or _parse_dt(row.get("created_at"))
        if moment is not None:
            dates.add(moment.date())

    if not dates:
        return {"current_days": 0, "longest_days": 0}

    sorted_dates = sorted(dates)
    longest = 1
    run = 1
    for index in range(1, len(sorted_dates)):
        if (sorted_dates[index] - sorted_dates[index - 1]).days == 1:
            run += 1
        else:
            longest = max(longest, run)
            run = 1
    longest = max(longest, run)

    today = datetime.now(timezone.utc).date()
    current = 0
    if sorted_dates[-1] >= today - timedelta(days=1):
        cursor = sorted_dates[-1]
        while cursor in dates:
            current += 1
            cursor = cursor - timedelta(days=1)

    return {"current_days": current, "longest_days": longest}


def _user_acquisition_channel(
    profile: dict[str, Any],
    *,
    was_referred: bool,
) -> str:
    if profile.get("creator_pass_redeemed_at") or profile.get("creator_pass_code"):
        return "creator_pass"
    if profile.get("creator_code_trial_code"):
        return "creator_code"
    if profile.get("free_access_started_at"):
        return "free_access"
    if was_referred:
        return "referral"
    if profile.get("referral_code"):
        return "has_referral_code"
    return "organic"


def _build_user_engagement_intel(
    supa: Any,
    user_id: str,
    user: dict[str, Any],
) -> dict[str, Any]:
    now = datetime.now(timezone.utc)
    profile = user.get("profile") or {}
    activity = user.get("activity") or {}
    onboarding = user.get("onboarding")
    sub_status = _resolved_subscription_status(user)

    signup_at = _parse_dt(profile.get("created_at"))
    onboarded_at = _parse_dt((onboarding or {}).get("completed_at"))
    last_active_at = _parse_dt(activity.get("last_active_at"))
    last_workout_at = _parse_dt(activity.get("last_workout_at"))

    all_workouts = _safe_rows(
        supa.table("completed_workouts")
        .select("id, title, completed_at, created_at")
        .eq("user_id", user_id)
        .order("completed_at", desc=False)
        .limit(500)
    )
    workout_count = len(all_workouts)
    first_workout_at: Optional[datetime] = None
    for row in all_workouts:
        moment = _parse_dt(row.get("completed_at")) or _parse_dt(row.get("created_at"))
        if moment is not None and (
            first_workout_at is None or moment < first_workout_at
        ):
            first_workout_at = moment

    push_tokens = _safe_rows(
        supa.table("user_push_tokens")
        .select("expo_push_token, created_at, updated_at")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .limit(10)
    )
    active_sessions = _safe_rows(
        supa.table("active_workout_sessions")
        .select(
            "title, started_at, last_seen_at, is_paused, "
            "exercise_count, completed_set_count, total_set_count"
        )
        .eq("user_id", user_id)
        .limit(1)
    )
    coach_rows = _safe_rows(
        supa.table("ai_coach_usage")
        .select("session_key, message_count, created_at, updated_at")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .limit(20)
    )
    scheduled_rows = _safe_rows(
        supa.table("scheduled_workouts")
        .select("id, scheduled_for, created_at")
        .eq("user_id", user_id)
        .order("scheduled_for", desc=True)
        .limit(20)
    )
    friend_rows = _safe_rows(
        supa.table("user_friends")
        .select("friend_user_id, created_at")
        .eq("user_id", user_id)
        .limit(100)
    )
    referred_by_rows = _safe_rows(
        supa.table("referrals")
        .select("id, referrer_id, created_at, reward_unlocked_at")
        .eq("referred_id", user_id)
        .limit(5)
    )
    referred_out_rows = _safe_rows(
        supa.table("referrals")
        .select("id, referred_id, created_at, reward_unlocked_at")
        .eq("referrer_id", user_id)
        .limit(20)
    )
    ingestion_jobs = _safe_rows(
        supa.table("ingestion_jobs")
        .select("id, status, source_url, error, created_at, updated_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(20)
    )
    saved_rows = _safe_rows(
        supa.table("saved_workouts")
        .select("id, job_id, source_url, saved_at, created_at")
        .eq("user_id", user_id)
        .order("saved_at", desc=True)
        .limit(100)
    )

    saved_count = len(saved_rows)
    import_count = sum(1 for row in saved_rows if _is_imported_saved_workout(row))
    saved_non_import = saved_count - import_count
    failed_imports = sum(1 for row in ingestion_jobs if row.get("status") == "failed")
    coach_messages = sum(int(row.get("message_count") or 0) for row in coach_rows)

    email = (profile.get("email") or "").strip().lower()
    phone = (profile.get("phone") or "").strip()
    cancellation_rows: list[dict[str, Any]] = []
    if email:
        cancellation_rows.extend(
            _safe_rows(
                supa.table("cancellation_feedback")
                .select(
                    "id, name, cancel_reason, wants_cancellation, created_at, answers"
                )
                .ilike("email", email)
                .order("created_at", desc=True)
                .limit(5)
            )
        )
    if phone:
        cancellation_rows.extend(
            _safe_rows(
                supa.table("cancellation_feedback")
                .select(
                    "id, name, cancel_reason, wants_cancellation, created_at, answers"
                )
                .eq("phone", phone)
                .order("created_at", desc=True)
                .limit(5)
            )
        )
    cancellation_feedback = dedupe_cancellation_rows(cancellation_rows)[:5]

    onboarded = onboarded_at is not None
    has_push = len(push_tokens) > 0
    active_session = active_sessions[0] if active_sessions else None
    has_abandoned_session = (
        active_session is not None
        and workout_count == 0
        and int(active_session.get("completed_set_count") or 0) > 0
    )
    used_coach = coach_messages > 0
    days_since_signup = _days_between(signup_at, now)
    days_since_active = _days_between(last_active_at, now)
    days_since_workout = _days_between(last_workout_at, now)
    days_idle = days_since_active

    if workout_count >= 10:
        verdict = "Power user"
        severity = "healthy"
        funnel_stage = "power_user"
    elif workout_count >= 2:
        if days_idle is not None and days_idle >= 14:
            verdict = "Activated but gone quiet"
            severity = "medium"
            funnel_stage = "dormant"
        else:
            verdict = "Activated — retention risk"
            severity = "low"
            funnel_stage = "activated"
    elif workout_count == 1:
        verdict = "One workout, never came back"
        severity = "high"
        funnel_stage = "one_workout"
    elif onboarded:
        if has_abandoned_session:
            verdict = "Started a workout, never finished one"
            severity = "high"
            funnel_stage = "started_not_finished"
        elif saved_non_import > 0 or import_count > 0:
            verdict = "Saved or imported workouts, never logged one"
            severity = "high"
            funnel_stage = "saved_plan_no_workout"
        elif scheduled_rows:
            verdict = "Scheduled workouts, never showed up"
            severity = "high"
            funnel_stage = "scheduled_no_workout"
        else:
            verdict = "Onboarded, never started a workout"
            severity = "high"
            funnel_stage = "onboarded_no_workout"
    elif signup_at is not None:
        verdict = "Signed up, never finished onboarding"
        severity = "high"
        funnel_stage = "signup_only"
    else:
        verdict = "Unknown drop-off"
        severity = "medium"
        funnel_stage = "unknown"

    if first_workout_at is None:
        time_to_first_bucket = "never"
    elif signup_at is not None:
        time_to_first_bucket = _time_to_first_bucket(first_workout_at - signup_at)
    else:
        time_to_first_bucket = "unknown"

    why_not_using: list[str] = []
    if workout_count == 0 and onboarded:
        why_not_using.append(
            "Finished onboarding but has zero completed workouts."
        )
    if not onboarded and signup_at is not None:
        why_not_using.append("Never completed onboarding.")
    if workout_count == 1 and days_since_workout is not None and days_since_workout >= 7:
        why_not_using.append(
            f"Only one workout, {int(days_since_workout)} days ago — classic one-and-done."
        )
    if workout_count >= 2 and days_idle is not None and days_idle >= 14:
        why_not_using.append(
            f"No app activity in {int(days_idle)} days despite {workout_count} workouts logged."
        )
    if import_count > 0 and workout_count == 0:
        why_not_using.append(
            f"Imported {import_count} workout(s) but never completed one in-app."
        )
    if saved_non_import > 0 and workout_count == 0:
        why_not_using.append(
            f"Saved {saved_non_import} routine(s) without ever logging a workout."
        )
    if failed_imports > 0:
        why_not_using.append(
            f"{failed_imports} import(s) failed — friction before first workout."
        )
    if scheduled_rows and workout_count == 0:
        why_not_using.append(
            f"Has {len(scheduled_rows)} scheduled workout(s) but zero completions."
        )
    if has_abandoned_session and active_session:
        sets = int(active_session.get("completed_set_count") or 0)
        total = int(active_session.get("total_set_count") or 0)
        why_not_using.append(
            f"Abandoned in-progress session ({sets}/{total} sets logged)."
        )
    if not has_push:
        why_not_using.append("No push token — can't nudge them back.")
    if not used_coach and onboarded:
        why_not_using.append("Never used AI coach.")
    if sub_status in {"unknown", "expired", "cancelled"} and not profile.get(
        "free_access_started_at"
    ):
        why_not_using.append(f"Subscription status is {sub_status}.")
    if not profile.get("instagram_handle") and not profile.get("email"):
        why_not_using.append(
            "No Instagram or email on file — hard to reach for outreach."
        )
    if cancellation_feedback:
        latest = cancellation_feedback[0]
        reason = latest.get("cancel_reason")
        if isinstance(reason, str) and reason.strip():
            why_not_using.append(f"Left cancellation feedback: {reason.strip()}.")
        else:
            why_not_using.append("Submitted cancellation / pricing feedback form.")
    if onboarded_at and signup_at:
        hours_to_onboard = _hours_between(signup_at, onboarded_at)
        if hours_to_onboard is not None and hours_to_onboard < 0.25:
            why_not_using.append(
                "Blazed through onboarding in under 15 minutes, then stopped."
            )
        elif hours_to_onboard is not None and hours_to_onboard >= 24:
            why_not_using.append(
                f"Took {round(hours_to_onboard / 24, 1)} days to finish onboarding."
            )
    if (
        onboarding
        and isinstance(onboarding.get("days_per_week"), (int, float))
        and int(onboarding["days_per_week"]) >= 5
        and workout_count == 0
    ):
        why_not_using.append(
            f"Committed to {int(onboarding['days_per_week'])} days/week in onboarding — never trained."
        )

    streak = _workout_streak_days(all_workouts)
    acquisition = _user_acquisition_channel(
        profile,
        was_referred=bool(referred_by_rows),
    )

    return {
        "verdict": verdict,
        "severity": severity,
        "funnel_stage": funnel_stage,
        "why_not_using": why_not_using,
        "timing": {
            "days_since_signup": days_since_signup,
            "days_since_last_active": days_since_active,
            "days_since_last_workout": days_since_workout,
            "days_idle": days_idle,
            "hours_signup_to_onboarding": _hours_between(signup_at, onboarded_at),
            "hours_onboarding_to_first_workout": _hours_between(
                onboarded_at, first_workout_at
            ),
            "hours_signup_to_first_workout": _hours_between(signup_at, first_workout_at),
            "time_to_first_workout_bucket": time_to_first_bucket,
            "time_to_first_workout_label": _TIME_TO_FIRST_LABELS.get(
                time_to_first_bucket, time_to_first_bucket
            ),
            "signup_at": signup_at.isoformat() if signup_at else None,
            "onboarded_at": onboarded_at.isoformat() if onboarded_at else None,
            "first_workout_at": (
                first_workout_at.isoformat() if first_workout_at else None
            ),
            "last_active_at": last_active_at.isoformat() if last_active_at else None,
        },
        "counts": {
            "workouts_completed": workout_count,
            "saved_routines": saved_count,
            "saved_non_import": saved_non_import,
            "imports": import_count,
            "failed_imports": failed_imports,
            "scheduled_workouts": len(scheduled_rows),
            "coach_messages": coach_messages,
            "coach_sessions": len(coach_rows),
            "push_tokens": len(push_tokens),
            "friends": len(friend_rows),
            "referrals_made": len(referred_out_rows),
            "ingestion_jobs": len(ingestion_jobs),
        },
        "signals": {
            "onboarding_completed": onboarded,
            "has_push_token": has_push,
            "has_active_session": active_session is not None,
            "has_abandoned_session": has_abandoned_session,
            "has_saved_but_never_worked_out": saved_count > 0 and workout_count == 0,
            "has_imported_but_never_worked_out": import_count > 0 and workout_count == 0,
            "has_scheduled_workout": len(scheduled_rows) > 0,
            "used_coach": used_coach,
            "subscription_status": sub_status,
            "was_referred": bool(referred_by_rows),
            "referred_others": len(referred_out_rows) > 0,
            "has_cancellation_feedback": bool(cancellation_feedback),
            "has_instagram": bool(profile.get("instagram_handle")),
            "has_email": bool(profile.get("email")),
            "timezone": profile.get("timezone"),
        },
        "streak": streak,
        "acquisition": {
            "channel": acquisition,
            "referral_code": profile.get("referral_code"),
            "referred_by_user_id": (
                referred_by_rows[0].get("referrer_id") if referred_by_rows else None
            ),
            "referrals_made": len(referred_out_rows),
        },
        "onboarding_commitment": {
            "goals": onboarding.get("goals") if onboarding else None,
            "days_per_week": onboarding.get("days_per_week") if onboarding else None,
            "experience_level": (
                onboarding.get("experience_level") if onboarding else None
            ),
            "training_split": onboarding.get("training_split") if onboarding else None,
            "available_equipment": (
                onboarding.get("available_equipment") if onboarding else None
            ),
        },
        "active_session": (
            {
                "title": active_session.get("title"),
                "started_at": active_session.get("started_at"),
                "last_seen_at": active_session.get("last_seen_at"),
                "is_paused": active_session.get("is_paused"),
                "completed_set_count": active_session.get("completed_set_count"),
                "total_set_count": active_session.get("total_set_count"),
            }
            if active_session
            else None
        ),
        "recent_ingestion_jobs": [
            {
                "id": row.get("id"),
                "status": row.get("status"),
                "source_url": row.get("source_url"),
                "error": row.get("error"),
                "created_at": row.get("created_at"),
            }
            for row in ingestion_jobs[:5]
        ],
        "cancellation_feedback": [
            {
                "id": row.get("id"),
                "cancel_reason": row.get("cancel_reason"),
                "wants_cancellation": row.get("wants_cancellation"),
                "created_at": row.get("created_at"),
            }
            for row in cancellation_feedback
        ],
        "upcoming_scheduled": [
            {
                "id": row.get("id"),
                "scheduled_for": row.get("scheduled_for"),
                "created_at": row.get("created_at"),
            }
            for row in scheduled_rows[:5]
        ],
    }


@router.get("/{user_id}/data-dump", dependencies=[Depends(require_admin_users_access)])
def get_user_data_dump(
    user_id: str,
    format: Optional[str] = Query(default=None, alias="format"),
) -> Any:
    from app.services.admin_user_data_dump import dump_to_csv, fetch_user_data_dump

    payload = fetch_user_data_dump(user_id)
    if payload.get("_error") == "user not found":
        raise HTTPException(status_code=404, detail="User not found")
    if payload.get("_error"):
        raise HTTPException(status_code=400, detail=str(payload["_error"]))

    if format == "csv":
        profile = ((payload.get("sections") or {}).get("profile") or {})
        username = str(profile.get("username") or "user").strip() or "user"
        csv_body = dump_to_csv(payload)
        filename = f"fitfo-user-{username}-{user_id[:8]}.csv"
        return Response(
            content=csv_body,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    return payload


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
    user = _enrich_subscription_from_revenuecat_api(user, user_id)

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

    saved_import_rows = (
        supa.table("saved_workouts")
        .select("id, title, job_id, source_url, saved_at, created_at, updated_at")
        .eq("user_id", user_id)
        .order("saved_at", desc=True)
        .limit(100)
        .execute()
        .data
        or []
    )
    imports = [
        {
            "id": row.get("id"),
            "title": row.get("title"),
            "job_id": row.get("job_id"),
            "source_url": row.get("source_url"),
            "status": "saved",
            "created_at": row.get("saved_at") or row.get("created_at"),
            "updated_at": row.get("updated_at"),
        }
        for row in saved_import_rows
        if _is_imported_saved_workout(row)
    ][:20]

    engagement_intel = _build_user_engagement_intel(supa, user_id, user)

    coaching_summary = None
    try:
        from app.services import admin_coaching_link_health

        coaching_summary = admin_coaching_link_health.coaching_status_for_profile(user_id)
    except Exception:
        coaching_summary = None

    raw_profile = dict(user.get("profile") or {})
    from app.services import profile_login_credentials
    from app.services import referrals as referral_service

    try:
        invite_code = referral_service.get_or_create_code({**raw_profile, "id": user_id})
        if invite_code:
            raw_profile["referral_code"] = invite_code
    except Exception:
        pass

    username_aliases = profile_login_credentials.list_username_aliases(user_id)
    login_credentials = profile_login_credentials.list_login_credentials(user_id)

    return {
        **user,
        "profile": _admin_profile_view(raw_profile),
        "auth": _admin_auth_summary(raw_profile),
        "username_aliases": username_aliases,
        "login_credentials": login_credentials,
        "credentials_limit": profile_login_credentials.MAX_LOGIN_CREDENTIALS_PER_PROFILE,
        "recent_workouts": workouts,
        "saved_routines": saved,
        "recent_imports": imports,
        "engagement_intel": engagement_intel,
        "coaching": coaching_summary,
    }


def _admin_profile_view(profile: dict[str, Any]) -> dict[str, Any]:
    """Strip secrets from a raw profiles row for admin display."""
    return {k: v for k, v in profile.items() if k != "password_hash"}


def _admin_auth_summary(profile: dict[str, Any]) -> dict[str, Any]:
    email = (profile.get("email") or "").strip()
    return {
        "has_password": bool(profile.get("password_hash")),
        "password_set_at": profile.get("password_set_at"),
        "password_reset_at": profile.get("password_reset_at"),
        "has_apple": bool(profile.get("apple_user_id")),
        "has_google": bool(profile.get("google_user_id")),
        "has_phone": bool(profile.get("phone")),
        "has_email": bool(email),
        "login_methods": _admin_login_methods(profile),
    }


def _admin_login_methods(profile: dict[str, Any]) -> list[str]:
    methods: list[str] = []
    if profile.get("phone"):
        methods.append("phone_otp")
    if profile.get("apple_user_id"):
        methods.append("apple")
    if profile.get("google_user_id"):
        methods.append("google")
    if profile.get("password_hash"):
        if profile.get("username"):
            methods.append("username_password")
        email = (profile.get("email") or "").strip()
        if email and "@" in email:
            methods.append("email_password")
    return methods


def _load_profile_row(user_id: str) -> dict[str, Any]:
    rows = _execute_rows(
        get_supabase().table("profiles").select("*").eq("id", user_id).limit(1)
    )
    if not rows:
        raise HTTPException(status_code=404, detail="User not found")
    return rows[0]


def _admin_recovery_response(profile: dict[str, Any]) -> dict[str, Any]:
    from app.services import profile_login_credentials

    profile_id = str(profile["id"])
    aliases = profile_login_credentials.list_username_aliases(profile_id)
    credentials = profile_login_credentials.list_login_credentials(profile_id)
    login_handles = []
    if profile.get("username"):
        login_handles.append(str(profile["username"]))
    login_handles.extend(
        str(a["alias"]) for a in aliases if a.get("alias") and not a.get("consumed")
    )
    return {
        "ok": True,
        "profile": _admin_profile_view(profile),
        "auth": _admin_auth_summary(profile),
        "username_aliases": aliases,
        "login_credentials": credentials,
        "credentials_limit": profile_login_credentials.MAX_LOGIN_CREDENTIALS_PER_PROFILE,
        "login_handles": login_handles,
        "login_hint": _admin_login_hint(profile, aliases),
    }


def _admin_login_hint(
    profile: dict[str, Any],
    aliases: list[dict[str, Any]],
) -> str:
    if not profile.get("password_hash"):
        return "Set a password first, then share a @username (or alias) + password."
    handles = []
    if profile.get("username"):
        handles.append(f"@{profile['username']}")
    for row in aliases:
        if row.get("alias") and not row.get("consumed"):
            handles.append(f"@{row['alias']}")
    handle_text = " or ".join(handles) if handles else "their @username"
    if profile.get("email") and "@" in str(profile.get("email")):
        return f"Log in with {handle_text} + password, or email + password."
    return f"Log in with {handle_text} + password."
