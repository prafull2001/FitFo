"""Shared workout sessions for Pro members."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, status

from app.services import freemium_limits, supabase_db

MAX_PARTICIPANTS = 20
MESSAGE_LIMIT = 50


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _profile_fields(user_id: str) -> Dict[str, Any]:
    profile = supabase_db.get_profile_by_id(user_id) or {}
    return {
        "username": profile.get("username"),
        "full_name": profile.get("full_name"),
        "avatar_url": profile.get("avatar_url"),
    }


def _serialize_participant(
    row: Dict[str, Any],
    *,
    host_user_id: str,
) -> Dict[str, Any]:
    user_id = str(row.get("user_id") or "")
    fields = _profile_fields(user_id)
    return {
        "user_id": user_id,
        **fields,
        "joined_at": row.get("joined_at"),
        "current_exercise_name": row.get("current_exercise_name"),
        "current_set_number": row.get("current_set_number"),
        "completed_set_count": int(row.get("completed_set_count") or 0),
        "total_set_count": int(row.get("total_set_count") or 0),
        "is_paused": bool(row.get("is_paused")),
        "last_seen_at": row.get("last_seen_at"),
        "is_host": user_id == host_user_id,
    }


def _serialize_message(row: Dict[str, Any]) -> Dict[str, Any]:
    user_id = str(row.get("user_id") or "")
    fields = _profile_fields(user_id)
    return {
        "id": str(row.get("id") or ""),
        "user_id": user_id,
        **fields,
        "body": str(row.get("body") or ""),
        "created_at": str(row.get("created_at") or ""),
    }


def _fetch_group_row(group_id: str) -> Dict[str, Any]:
    row = supabase_db.get_workout_group_session(group_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Workout group not found.")
    if str(row.get("status") or "") != "active":
        raise HTTPException(status_code=400, detail="This workout group has ended.")
    return row


def _assert_member(group_id: str, user_id: str) -> None:
    if not supabase_db.is_workout_group_participant(group_id, user_id):
        raise HTTPException(status_code=403, detail="Not in this workout group.")


def create_workout_group(
    host_user_id: str,
    *,
    title: str,
    workout_plan: Optional[Dict[str, Any]],
    saved_workout_id: Optional[str],
    friend_user_ids: List[str],
) -> Dict[str, Any]:
    freemium_limits.assert_workout_together_access(host_user_id)

    unique_friends: List[str] = []
    for friend_id in friend_user_ids:
        cleaned = friend_id.strip()
        if not cleaned or cleaned == host_user_id:
            continue
        if not supabase_db.is_user_friend(host_user_id, cleaned):
            continue
        if cleaned not in unique_friends:
            unique_friends.append(cleaned)

    capacity = 1 + len(unique_friends)
    if capacity > MAX_PARTICIPANTS:
        raise HTTPException(
            status_code=400,
            detail=f"Workout together supports up to {MAX_PARTICIPANTS} people.",
        )

    group = supabase_db.create_workout_group_session(
        host_user_id=host_user_id,
        title=title.strip(),
        workout_plan=workout_plan,
        saved_workout_id=saved_workout_id,
        max_participants=MAX_PARTICIPANTS,
    )
    group_id = str(group["id"])
    supabase_db.add_workout_group_participant(group_id, host_user_id)
    for friend_id in unique_friends:
        supabase_db.add_workout_group_participant(group_id, friend_id)

    return get_workout_group(group_id, viewer_user_id=host_user_id)


def join_workout_group(group_id: str, user_id: str) -> Dict[str, Any]:
    freemium_limits.assert_workout_together_access(user_id)
    group = _fetch_group_row(group_id)
    host_user_id = str(group.get("host_user_id") or "")
    if user_id != host_user_id and not supabase_db.is_user_friend(user_id, host_user_id):
        raise HTTPException(
            status_code=403,
            detail="Only friends of the host can join this workout.",
        )

    active_count = supabase_db.count_workout_group_participants(group_id)
    if active_count >= int(group.get("max_participants") or MAX_PARTICIPANTS):
        raise HTTPException(status_code=400, detail="This workout group is full.")

    supabase_db.add_workout_group_participant(group_id, user_id)
    return get_workout_group(group_id, viewer_user_id=user_id)


def leave_workout_group(group_id: str, user_id: str) -> None:
    _fetch_group_row(group_id)
    supabase_db.leave_workout_group_participant(group_id, user_id)


def get_workout_group(group_id: str, *, viewer_user_id: str) -> Dict[str, Any]:
    group = _fetch_group_row(group_id)
    _assert_member(group_id, viewer_user_id)

    participants = [
        _serialize_participant(row, host_user_id=str(group.get("host_user_id") or ""))
        for row in supabase_db.list_workout_group_participants(group_id)
    ]
    messages = [
        _serialize_message(row)
        for row in supabase_db.list_workout_group_messages(group_id, limit=MESSAGE_LIMIT)
    ]
    messages.reverse()

    return {
        "id": str(group.get("id") or ""),
        "host_user_id": str(group.get("host_user_id") or ""),
        "title": str(group.get("title") or ""),
        "status": str(group.get("status") or "active"),
        "max_participants": int(group.get("max_participants") or MAX_PARTICIPANTS),
        "created_at": group.get("created_at"),
        "workout_plan": group.get("workout_plan"),
        "saved_workout_id": group.get("saved_workout_id"),
        "participants": participants,
        "messages": messages,
    }


def get_active_workout_group(user_id: str) -> Optional[Dict[str, Any]]:
    group_id = supabase_db.fetch_active_workout_group_for_user(user_id)
    if not group_id:
        return None
    return get_workout_group(group_id, viewer_user_id=user_id)


def update_group_presence(
    group_id: str,
    user_id: str,
    *,
    current_exercise_name: Optional[str],
    current_set_number: Optional[int],
    completed_set_count: int,
    total_set_count: int,
    is_paused: bool,
) -> None:
    _fetch_group_row(group_id)
    _assert_member(group_id, user_id)
    supabase_db.update_workout_group_participant_presence(
        group_id,
        user_id,
        current_exercise_name=current_exercise_name,
        current_set_number=current_set_number,
        completed_set_count=completed_set_count,
        total_set_count=total_set_count,
        is_paused=is_paused,
    )


def post_group_message(group_id: str, user_id: str, *, body: str) -> Dict[str, Any]:
    freemium_limits.assert_workout_together_access(user_id)
    _fetch_group_row(group_id)
    _assert_member(group_id, user_id)
    row = supabase_db.create_workout_group_message(
        group_id,
        user_id,
        body=body.strip(),
    )
    return _serialize_message(row)


def end_workout_group(group_id: str, user_id: str) -> None:
    group = _fetch_group_row(group_id)
    if str(group.get("host_user_id") or "") != user_id:
        raise HTTPException(status_code=403, detail="Only the host can end the group.")
    supabase_db.end_workout_group_session(group_id)
