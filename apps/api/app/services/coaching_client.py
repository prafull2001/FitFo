"""Client-facing coaching data for the FitFo mobile app.

The mobile user is a FitFo *profile* (phone-OTP JWT). A coach links that profile
to a coaching_clients row from the dashboard; here we resolve the coaching data
for the authenticated profile and accept write-backs (workout complete / daily
check-in) that the coach dashboard already reads.
"""

from __future__ import annotations

from datetime import date
from typing import Any, Dict, List, Optional

from app.services.coaching_db import get_coaching_supabase
from app.services import coaching_programs

CLIENT_COLS = (
    "id, coach_id, name, preferred_name, email, status, tier, profile_id, "
    "created_at"
)


def get_client_by_profile(profile_id: str) -> Optional[Dict[str, Any]]:
    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .select(CLIENT_COLS)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _coach_public(coach_id: Optional[str]) -> Optional[Dict[str, Any]]:
    if not coach_id:
        return None
    res = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, name, handle, brand_name, photo_url, bio")
        .eq("id", coach_id)
        .limit(1)
        .execute()
    )
    rows = res.data or []
    return rows[0] if rows else None


def _active_program(client_id: str) -> Optional[Dict[str, Any]]:
    programs = coaching_programs.list_client_programs(client_id)
    return next((p for p in programs if p.get("status") == "active"), programs[0] if programs else None)


def _current_week(program: Optional[Dict[str, Any]]) -> Optional[int]:
    if not program:
        return None
    weeks = program.get("weeks") or []
    if not weeks:
        return None
    start = program.get("start_date")
    if start:
        try:
            elapsed = (date.today() - date.fromisoformat(str(start)[:10])).days
            return max(1, min(len(weeks), elapsed // 7 + 1))
        except Exception:
            return 1
    return 1


def get_me(profile_id: str, *, my_username: Optional[str] = None) -> Dict[str, Any]:
    client = get_client_by_profile(profile_id)
    if not client:
        return {"linked": False, "my_username": my_username}

    cid = client["id"]
    program = _active_program(cid)

    sessions = (
        get_coaching_supabase()
        .table("coaching_workout_sessions")
        .select("id, day, completed_at")
        .eq("client_id", cid)
        .order("completed_at", desc=True)
        .limit(30)
        .execute()
        .data
        or []
    )
    checkins = (
        get_coaching_supabase()
        .table("coaching_daily_checkins")
        .select("id, date, workout_completed, weight, mood, sleep_hours")
        .eq("client_id", cid)
        .order("date", desc=True)
        .limit(14)
        .execute()
        .data
        or []
    )

    return {
        "linked": True,
        "my_username": my_username,
        "coach": _coach_public(client.get("coach_id")),
        "client": {
            "id": client["id"],
            "name": client.get("name"),
            "preferred_name": client.get("preferred_name"),
            "status": client.get("status"),
            "tier": client.get("tier"),
        },
        "program": program,
        "current_week": _current_week(program),
        "recent_sessions": sessions,
        "recent_checkins": checkins,
    }


def complete_workout(
    profile_id: str,
    *,
    week: Optional[int],
    day: Optional[int],
    name: Optional[str],
) -> Dict[str, Any]:
    client = get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")
    payload: Dict[str, Any] = {
        "client_id": client["id"],
        "completed_at": "now()",
    }
    if day is not None:
        payload["day"] = day
    if name:
        payload["notes"] = name
    res = get_coaching_supabase().table("coaching_workout_sessions").insert(payload).execute()
    if not res.data:
        raise RuntimeError("Failed to record workout")
    return res.data[0]


def submit_checkin(profile_id: str, body: Dict[str, Any]) -> Dict[str, Any]:
    client = get_client_by_profile(profile_id)
    if not client:
        raise PermissionError("not_linked")
    the_date = body.get("date") or date.today().isoformat()
    payload: Dict[str, Any] = {"client_id": client["id"], "date": the_date}
    for key in ("workout_completed", "nutrition_on_plan", "weight", "mood", "sleep_hours", "notes"):
        if body.get(key) is not None:
            payload[key] = body[key]
    res = (
        get_coaching_supabase()
        .table("coaching_daily_checkins")
        .upsert(payload, on_conflict="client_id,date")
        .execute()
    )
    if not res.data:
        raise RuntimeError("Failed to save check-in")
    return res.data[0]


# ── Coach-side: link + search ───────────────────────────────────────────


def search_profiles(query: str, limit: int = 10) -> List[Dict[str, Any]]:
    """Typeahead over FitFo profiles by username or full name (coach linking)."""
    q = (query or "").strip()
    if len(q) < 2:
        return []
    safe = q.replace("%", " ").replace(",", " ")
    from app.services.supabase_db import get_supabase

    res = (
        get_supabase()
        .table("profiles")
        .select("id, username, full_name, avatar_url")
        .or_(f"username.ilike.%{safe}%,full_name.ilike.%{safe}%")
        .limit(limit)
        .execute()
    )
    return list(res.data or [])


def link_profile_to_client(
    client_id: str, *, username: Optional[str] = None, profile_id: Optional[str] = None
) -> Dict[str, Any]:
    """Set coaching_clients.profile_id from a FitFo @username or uuid."""
    resolved_id = (profile_id or "").strip() or None
    resolved_username: Optional[str] = None
    if not resolved_id and username:
        from app.services.supabase_db import get_profile_by_username

        prof = get_profile_by_username(username)
        if not prof:
            raise LookupError("profile_not_found")
        resolved_id = prof["id"]
        resolved_username = prof.get("username")
    if not resolved_id:
        raise ValueError("username_or_profile_id_required")

    res = (
        get_coaching_supabase()
        .table("coaching_clients")
        .update({"profile_id": resolved_id, "linked_at": "now()"})
        .eq("id", client_id)
        .execute()
    )
    if not res.data:
        raise LookupError("client_not_found")
    row = res.data[0]
    return {"id": row["id"], "profile_id": resolved_id, "linked_username": resolved_username}


def unlink_profile(client_id: str) -> None:
    get_coaching_supabase().table("coaching_clients").update(
        {"profile_id": None, "linked_at": None}
    ).eq("id", client_id).execute()
