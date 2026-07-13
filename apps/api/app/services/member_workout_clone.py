"""Clone another member's saved or logged workout into the caller's library."""

from __future__ import annotations

from typing import Any, Dict, Optional

from app.services import freemium_limits, supabase_db


def _plan_from_completed(row: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    plan = row.get("workout_plan")
    if isinstance(plan, dict) and plan.get("blocks"):
        return plan
    exercises = row.get("exercises")
    if not isinstance(exercises, list) or not exercises:
        return None
    title = str(row.get("title") or "Workout")
    return {
        "title": title,
        "blocks": [
            {
                "name": "Main",
                "exercises": exercises,
            }
        ],
    }


def _exercise_count(plan: Optional[Dict[str, Any]]) -> int:
    if not isinstance(plan, dict):
        return 0
    blocks = plan.get("blocks")
    if not isinstance(blocks, list):
        return 0
    total = 0
    for block in blocks:
        if isinstance(block, dict) and isinstance(block.get("exercises"), list):
            total += len(block["exercises"])
    return total


def clone_saved_workout_for_user(
    *,
    owner_user_id: str,
    saved_workout_id: str,
    target_user_id: str,
    attribution: Optional[str] = None,
) -> Dict[str, Any]:
    source = supabase_db.get_member_saved_workout(owner_user_id, saved_workout_id)
    plan = source.get("workout_plan")
    if not isinstance(plan, dict) or not plan.get("blocks"):
        raise ValueError("This workout has no plan to copy.")

    freemium_limits.assert_can_save_new_workout(target_user_id, workout_id=None)

    exercise_count = _exercise_count(plan)
    title = str(source.get("title") or "Workout")
    if attribution:
        title = f"{title} · {attribution}"

    return supabase_db.create_or_update_saved_workout(
        target_user_id,
        workout_id=None,
        job_id=None,
        source_url=source.get("source_url"),
        thumbnail_url=source.get("thumbnail_url"),
        title=title[:200],
        description=source.get("description"),
        meta_left=f"{exercise_count} exercises" if exercise_count else source.get("meta_left"),
        meta_right=source.get("meta_right"),
        badge_label="Shared",
        workout_plan=plan,
    )


def clone_completed_workout_for_user(
    *,
    owner_user_id: str,
    completed_workout_id: str,
    target_user_id: str,
    attribution: Optional[str] = None,
) -> Dict[str, Any]:
    source = supabase_db.get_member_completed_workout(owner_user_id, completed_workout_id)
    plan = _plan_from_completed(source)
    if plan is None:
        raise ValueError("This logged workout has no exercises to copy.")

    freemium_limits.assert_can_save_new_workout(target_user_id, workout_id=None)

    exercise_count = _exercise_count(plan)
    title = str(source.get("title") or "Workout")
    if attribution:
        title = f"{title} · {attribution}"

    return supabase_db.create_or_update_saved_workout(
        target_user_id,
        workout_id=source.get("workout_id"),
        job_id=source.get("job_id"),
        source_url=source.get("source_url"),
        thumbnail_url=None,
        title=title[:200],
        description=source.get("description") or source.get("summary"),
        meta_left=f"{exercise_count} exercises" if exercise_count else None,
        meta_right="From log",
        badge_label="Shared",
        workout_plan=plan,
    )
