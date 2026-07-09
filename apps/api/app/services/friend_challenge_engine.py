"""Friend challenge progress tracking and winner resolution."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from app.services import supabase_db

_WEEK_CHALLENGE_DAYS = 7
_PR_CHALLENGE_DAYS = 30


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _week_window(now: datetime | None = None) -> Tuple[datetime, datetime]:
    moment = now or _utc_now()
    start = moment - timedelta(
        days=moment.weekday(),
        hours=moment.hour,
        minutes=moment.minute,
        seconds=moment.second,
        microseconds=moment.microsecond,
    )
    end = start + timedelta(days=_WEEK_CHALLENGE_DAYS)
    return start, end


def normalize_progress(raw: Any) -> Dict[str, Any]:
    if not isinstance(raw, dict):
        return {
            "workout_count": 0,
            "best_weight_lbs": None,
            "target_weight_lbs": None,
            "hit_target": False,
        }
    return {
        "workout_count": int(raw.get("workout_count") or 0),
        "best_weight_lbs": _to_float(raw.get("best_weight_lbs")),
        "target_weight_lbs": _to_float(raw.get("target_weight_lbs")),
        "hit_target": bool(raw.get("hit_target")),
    }


def _to_float(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _target_for_pr_challenge(row: Dict[str, Any], *, role: str) -> Optional[float]:
    baseline_key = (
        "challenger_baseline_weight_lbs"
        if role == "challenger"
        else "challenged_baseline_weight_lbs"
    )
    baseline = _to_float(row.get(baseline_key))
    percent = _to_float(row.get("target_percent_increase"))
    if baseline is None or percent is None:
        return _to_float(row.get("target_weight_lbs"))
    return round(baseline * (1 + percent / 100), 1)


def _target_for_weight_challenge(row: Dict[str, Any]) -> Optional[float]:
    return _to_float(row.get("target_weight_lbs"))


def _count_workouts_since(user_id: str, since_iso: str) -> int:
    return supabase_db.count_completed_workouts_since(user_id, since_iso=since_iso)


def _best_exercise_weight(user_id: str, exercise_name: str) -> Optional[float]:
    return supabase_db.max_lift_weight_for_exercise(user_id, exercise_name)


def refresh_challenge_row(row: Dict[str, Any]) -> Dict[str, Any]:
    """Recompute progress for one challenge and mark winner if applicable."""
    status = str(row.get("status") or "")
    if status not in {"pending", "active"}:
        return row

    now = _utc_now()
    challenge_type = str(row.get("challenge_type") or "")
    challenger_id = str(row.get("challenger_user_id") or "")
    challenged_id = str(row.get("challenged_user_id") or "")
    exercise_name = str(row.get("exercise_name") or "").strip()

    patch: Dict[str, Any] = {}
    challenger_progress = normalize_progress(row.get("challenger_progress"))
    challenged_progress = normalize_progress(row.get("challenged_progress"))

    if status == "active":
        if challenge_type == "workout_count_week":
            starts_at = row.get("starts_at")
            if starts_at:
                challenger_progress["workout_count"] = _count_workouts_since(
                    challenger_id,
                    since_iso=str(starts_at),
                )
                challenged_progress["workout_count"] = _count_workouts_since(
                    challenged_id,
                    since_iso=str(starts_at),
                )
            ends_at_raw = row.get("ends_at")
            if ends_at_raw:
                try:
                    ends_at = datetime.fromisoformat(
                        str(ends_at_raw).replace("Z", "+00:00")
                    )
                    if ends_at.tzinfo is None:
                        ends_at = ends_at.replace(tzinfo=timezone.utc)
                    if now >= ends_at:
                        winner_id = None
                        if (
                            challenger_progress["workout_count"]
                            > challenged_progress["workout_count"]
                        ):
                            winner_id = challenger_id
                        elif (
                            challenged_progress["workout_count"]
                            > challenger_progress["workout_count"]
                        ):
                            winner_id = challenged_id
                        patch.update(
                            {
                                "status": "completed",
                                "winner_user_id": winner_id,
                                "completed_at": now.isoformat(),
                                "challenger_progress": challenger_progress,
                                "challenged_progress": challenged_progress,
                            }
                        )
                        return supabase_db.update_friend_challenge(
                            str(row["id"]),
                            patch,
                        )
                except ValueError:
                    pass

        elif challenge_type in {"exercise_pr_percent", "exercise_weight"} and exercise_name:
            for user_id, role, progress in (
                (challenger_id, "challenger", challenger_progress),
                (challenged_id, "challenged", challenged_progress),
            ):
                best = _best_exercise_weight(user_id, exercise_name)
                progress["best_weight_lbs"] = best
                if challenge_type == "exercise_pr_percent":
                    target = _target_for_pr_challenge(row, role=role)
                else:
                    target = _target_for_weight_challenge(row)
                progress["target_weight_lbs"] = target
                if target is not None and best is not None and best >= target:
                    progress["hit_target"] = True
                    patch.update(
                        {
                            "status": "completed",
                            "winner_user_id": user_id,
                            "completed_at": now.isoformat(),
                            "challenger_progress": challenger_progress,
                            "challenged_progress": challenged_progress,
                        }
                    )
                    return supabase_db.update_friend_challenge(str(row["id"]), patch)

            ends_at_raw = row.get("ends_at")
            if ends_at_raw:
                try:
                    ends_at = datetime.fromisoformat(
                        str(ends_at_raw).replace("Z", "+00:00")
                    )
                    if ends_at.tzinfo is None:
                        ends_at = ends_at.replace(tzinfo=timezone.utc)
                    if now >= ends_at:
                        patch.update(
                            {
                                "status": "expired",
                                "completed_at": now.isoformat(),
                                "challenger_progress": challenger_progress,
                                "challenged_progress": challenged_progress,
                            }
                        )
                        return supabase_db.update_friend_challenge(
                            str(row["id"]),
                            patch,
                        )
                except ValueError:
                    pass

    if challenger_progress != normalize_progress(row.get("challenger_progress")) or (
        challenged_progress != normalize_progress(row.get("challenged_progress"))
    ):
        patch.update(
            {
                "challenger_progress": challenger_progress,
                "challenged_progress": challenged_progress,
            }
        )
        return supabase_db.update_friend_challenge(str(row["id"]), patch)

    return row


def refresh_user_challenges(user_id: str) -> None:
    rows = supabase_db.list_friend_challenges_for_user(user_id)
    for row in rows:
        if str(row.get("status")) in {"pending", "active"}:
            refresh_challenge_row(row)


def build_accept_patch(row: Dict[str, Any]) -> Dict[str, Any]:
    now = _utc_now()
    challenge_type = str(row.get("challenge_type") or "")

    if challenge_type == "workout_together":
        # A one-time nudge, not a tracked competition — accepting just
        # resolves it so it moves out of the recipient's incoming list.
        return {"status": "completed", "completed_at": now.isoformat()}

    patch: Dict[str, Any] = {
        "status": "active",
        "starts_at": now.isoformat(),
    }

    if challenge_type == "workout_count_week":
        start, end = _week_window(now)
        patch["starts_at"] = start.isoformat()
        patch["ends_at"] = end.isoformat()
    elif challenge_type in {"exercise_pr_percent", "exercise_weight"}:
        exercise_name = str(row.get("exercise_name") or "").strip()
        challenger_id = str(row.get("challenger_user_id") or "")
        challenged_id = str(row.get("challenged_user_id") or "")
        patch["ends_at"] = (now + timedelta(days=_PR_CHALLENGE_DAYS)).isoformat()
        if exercise_name:
            patch["challenger_baseline_weight_lbs"] = _best_exercise_weight(
                challenger_id,
                exercise_name,
            )
            patch["challenged_baseline_weight_lbs"] = _best_exercise_weight(
                challenged_id,
                exercise_name,
            )
            if challenge_type == "exercise_pr_percent":
                percent = _to_float(row.get("target_percent_increase")) or 0
                for role, user_id, baseline_key in (
                    ("challenger", challenger_id, "challenger_baseline_weight_lbs"),
                    ("challenged", challenged_id, "challenged_baseline_weight_lbs"),
                ):
                    baseline = patch.get(baseline_key)
                    if baseline is not None:
                        target = round(float(baseline) * (1 + percent / 100), 1)
                        progress_key = (
                            "challenger_progress"
                            if role == "challenger"
                            else "challenged_progress"
                        )
                        patch[progress_key] = {
                            "workout_count": 0,
                            "best_weight_lbs": baseline,
                            "target_weight_lbs": target,
                            "hit_target": False,
                        }
            else:
                target = _to_float(row.get("target_weight_lbs"))
                for progress_key, baseline_key in (
                    ("challenger_progress", "challenger_baseline_weight_lbs"),
                    ("challenged_progress", "challenged_baseline_weight_lbs"),
                ):
                    baseline = patch.get(baseline_key)
                    patch[progress_key] = {
                        "workout_count": 0,
                        "best_weight_lbs": baseline,
                        "target_weight_lbs": target,
                        "hit_target": False,
                    }

    return patch


def validate_create_payload(body: Dict[str, Any]) -> None:
    challenge_type = str(body.get("challenge_type") or "")
    if challenge_type in {"workout_count_week", "workout_together"}:
        return
    exercise_name = str(body.get("exercise_name") or "").strip()
    if not exercise_name:
        raise ValueError("Pick an exercise for this challenge.")
    if challenge_type == "exercise_pr_percent":
        if body.get("target_percent_increase") is None:
            raise ValueError("Set a PR percentage target (e.g. 25 for +25%).")
    if challenge_type == "exercise_weight":
        if body.get("target_weight_lbs") is None:
            raise ValueError("Set a target weight (e.g. 225).")
