"""Admin endpoint for the users dashboard.

Returns all profiles joined with RevenueCat subscription state, workout
counts, and onboarding info. Gated by ADMIN_USERS_ENABLED=1 env var.
"""

from __future__ import annotations

import os
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from app.services.supabase_db import get_supabase

router = APIRouter(prefix="/admin/users", tags=["admin-users"])


def _admin_enabled() -> None:
    if (os.environ.get("ADMIN_USERS_ENABLED") or "").strip() != "1":
        raise HTTPException(
            status_code=503,
            detail="Admin users is disabled. Set ADMIN_USERS_ENABLED=1.",
        )


@router.get("", dependencies=[Depends(_admin_enabled)])
def list_users(
    search: str = Query("", max_length=200),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    supa = get_supabase()

    profiles_q = (
        supa.table("profiles")
        .select(
            "id, full_name, username, instagram_handle, phone, email, "
            "apple_user_id, avatar_url, free_access_started_at, "
            "creator_pass_code, creator_pass_redeemed_at, created_at, updated_at"
        )
        .order("created_at", desc=True)
        .range(offset, offset + limit - 1)
    )

    needle = search.strip().lower()
    if needle:
        profiles_q = profiles_q.or_(
            f"full_name.ilike.%{needle}%,"
            f"username.ilike.%{needle}%,"
            f"phone.ilike.%{needle}%,"
            f"email.ilike.%{needle}%,"
            f"instagram_handle.ilike.%{needle}%"
        )

    profiles = profiles_q.execute().data or []
    if not profiles:
        return {"users": [], "total": 0}

    user_ids = [p["id"] for p in profiles]

    rc_rows = (
        supa.table("revenuecat_users")
        .select("*")
        .in_("supabase_user_id", user_ids)
        .execute()
        .data
        or []
    )
    rc_by_user = {r["supabase_user_id"]: r for r in rc_rows}

    sub_rows = (
        supa.table("subscription_state")
        .select("*")
        .in_("user_id", user_ids)
        .order("updated_at", desc=True)
        .execute()
        .data
        or []
    )
    sub_by_user: dict[str, Any] = {}
    for s in sub_rows:
        uid = s["user_id"]
        if uid not in sub_by_user:
            sub_by_user[uid] = s

    onboarding_rows = (
        supa.table("profile_onboarding")
        .select("*")
        .in_("user_id", user_ids)
        .execute()
        .data
        or []
    )
    onboarding_by_user = {o["user_id"]: o for o in onboarding_rows}

    try:
        workout_counts = (
            supa.rpc(
                "admin_workout_counts",
                {"user_ids": user_ids},
            )
            .execute()
            .data
            or []
        )
        count_by_user = {c["user_id"]: c["count"] for c in workout_counts}
    except Exception:
        count_by_user = {}

    total_q = supa.table("profiles").select("id", count="exact")
    if needle:
        total_q = total_q.or_(
            f"full_name.ilike.%{needle}%,"
            f"username.ilike.%{needle}%,"
            f"phone.ilike.%{needle}%,"
            f"email.ilike.%{needle}%,"
            f"instagram_handle.ilike.%{needle}%"
        )
    total_result = total_q.execute()
    total = total_result.count if total_result.count is not None else len(profiles)

    users = []
    for p in profiles:
        uid = p["id"]
        users.append({
            "profile": p,
            "revenuecat": rc_by_user.get(uid),
            "subscription": sub_by_user.get(uid),
            "onboarding": onboarding_by_user.get(uid),
            "workout_count": count_by_user.get(uid, 0),
        })

    return {"users": users, "total": total}


@router.get("/{user_id}", dependencies=[Depends(_admin_enabled)])
def get_user_detail(user_id: str) -> dict[str, Any]:
    supa = get_supabase()

    profile = (
        supa.table("profiles")
        .select("*")
        .eq("id", user_id)
        .limit(1)
        .execute()
        .data
    )
    if not profile:
        raise HTTPException(status_code=404, detail="User not found")

    rc = (
        supa.table("revenuecat_users")
        .select("*")
        .eq("supabase_user_id", user_id)
        .limit(1)
        .execute()
        .data
    )

    sub = (
        supa.table("subscription_state")
        .select("*")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .limit(1)
        .execute()
        .data
    )

    onboarding = (
        supa.table("profile_onboarding")
        .select("*")
        .eq("user_id", user_id)
        .limit(1)
        .execute()
        .data
    )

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
        .select("id, title, created_at")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(20)
        .execute()
        .data
        or []
    )

    return {
        "profile": profile[0],
        "revenuecat": rc[0] if rc else None,
        "subscription": sub[0] if sub else None,
        "onboarding": onboarding[0] if onboarding else None,
        "recent_workouts": workouts,
        "saved_routines": saved,
    }
