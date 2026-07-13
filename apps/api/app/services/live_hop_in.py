"""Resolve a live athlete's workout so another user can hop in."""

from __future__ import annotations

import re
from typing import Any, Dict, Optional

from app.services import supabase_db
from app.services.member_workout_clone import _plan_from_completed


def _normalize_title(value: Any) -> str:
    text = str(value or "").strip().lower()
    text = re.sub(r"\s+", " ", text)
    return text


def _plan_from_saved(row: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    plan = row.get("workout_plan")
    if isinstance(plan, dict) and plan.get("blocks"):
        return plan
    return None


def resolve_live_hop_in(
    host_user_id: str,
    *,
    viewer_user_id: str,
) -> Dict[str, Any]:
    supa = supabase_db.get_supabase()
    presence_result = (
        supa.table("active_workout_sessions")
        .select("*")
        .eq("user_id", host_user_id)
        .limit(1)
        .execute()
    )
    presence_rows = presence_result.data or []
    presence = presence_rows[0] if presence_rows else None
    if not isinstance(presence, dict):
        return {
            "user_id": host_user_id,
            "workout_title": "",
            "can_hop_in": False,
            "is_friend": supabase_db.is_user_friend(viewer_user_id, host_user_id),
            "workout_plan": None,
            "saved_workout_id": None,
            "completed_workout_id": None,
            "host_group_id": None,
        }

    title = str(presence.get("title") or "Workout").strip()
    normalized = _normalize_title(title)
    is_friend = supabase_db.is_user_friend(viewer_user_id, host_user_id)

    saved_workout_id: Optional[str] = None
    completed_workout_id: Optional[str] = None
    workout_plan: Optional[Dict[str, Any]] = None

    for row in supabase_db.list_saved_workouts(host_user_id):
        if _normalize_title(row.get("title")) == normalized:
            plan = _plan_from_saved(row)
            if plan:
                saved_workout_id = str(row.get("id") or "")
                workout_plan = plan
                break

    if workout_plan is None:
        for row in supabase_db.list_completed_workouts(host_user_id, limit=25):
            if _normalize_title(row.get("title")) != normalized:
                continue
            plan = _plan_from_completed(row)
            if plan:
                completed_workout_id = str(row.get("id") or "")
                workout_plan = plan
                break

    host_group_id = supabase_db.fetch_active_workout_group_for_user(host_user_id)

    return {
        "user_id": host_user_id,
        "workout_title": title,
        "can_hop_in": workout_plan is not None,
        "is_friend": is_friend,
        "workout_plan": workout_plan,
        "saved_workout_id": saved_workout_id,
        "completed_workout_id": completed_workout_id,
        "host_group_id": host_group_id,
    }
