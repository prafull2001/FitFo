"""Social challenge progress engine (participant-based).

Computes each participant's value toward a goal from already-logged workout data
(`completed_workouts` / `lift_set_logs`), resolves collaborative group totals and
competitive winners, and appends activity events. Invoked from the workout-
completion hook (fan-out per participant) and on challenge reads.

Metric semantics (creator-selectable):
- workout_count : completed workouts since the challenge started.
- exercise_pr   : best single logged weight on the target exercise (absolute).
- total_volume  : sum of weight x reps since start (optionally one exercise).
- total_reps    : sum of reps since start (optionally scoped) — bodyweight-safe,
                  the lifting analogue of a distance challenge.

Logic modes:
- competitive_race  : each participant races their own value to target_value;
                      first to hit it wins (highest at deadline otherwise).
- collaborative_coop: every participant's value stacks into group_progress; the
                      group wins together when the combined total hits target.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from app.services import supabase_db

_EPOCH_ISO = "1970-01-01T00:00:00+00:00"


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _to_float(value: Any) -> float:
    try:
        return float(value) if value is not None else 0.0
    except (TypeError, ValueError):
        return 0.0


def _since_iso(challenge: Dict[str, Any]) -> str:
    start = challenge.get("start_at")
    return str(start) if start else _EPOCH_ISO


def target_exercises(challenge: Dict[str, Any]) -> List[str]:
    """The exercise set a challenge is scoped to (empty = any/all).

    Prefers the new `target_exercises` list; falls back to the legacy single
    `target_exercise_name` column for rows created before migration 118.
    """
    raw = challenge.get("target_exercises")
    if isinstance(raw, list):
        names = [str(n).strip() for n in raw if str(n).strip()]
        if names:
            return names
    legacy = str(challenge.get("target_exercise_name") or "").strip()
    return [legacy] if legacy else []


def participant_value(challenge: Dict[str, Any], user_id: str) -> float:
    """Current progress value for one user under this challenge's metric."""
    metric = str(challenge.get("metric_type") or "")
    if metric == "workout_count":
        return float(
            supabase_db.count_completed_workouts_since(
                user_id, since_iso=_since_iso(challenge)
            )
        )
    if metric == "exercise_pr":
        # Best weight across the scoped set (empty = any lift).
        return _to_float(
            supabase_db.max_lift_weight_for_exercises(
                user_id, target_exercises(challenge)
            )
        )
    if metric == "total_volume":
        # Summed volume across the scoped set (empty = all lifts).
        return supabase_db.total_volume_since(
            user_id,
            since_iso=_since_iso(challenge),
            exercise_names=target_exercises(challenge) or None,
        )
    if metric == "total_reps":
        # Summed reps across the scoped set (empty = all lifts).
        return supabase_db.total_reps_since(
            user_id,
            since_iso=_since_iso(challenge),
            exercise_names=target_exercises(challenge) or None,
        )
    return 0.0


def baseline_value(challenge: Dict[str, Any], user_id: str) -> float:
    """Snapshot taken when a participant accepts, for 'started at X' display.

    For exercise_pr the running value is an absolute best that may predate the
    challenge, so the baseline is what they could already do at join time.
    """
    return participant_value(challenge, user_id)


def _parse_dt(raw: Any) -> Optional[datetime]:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def recompute_challenge(challenge: Dict[str, Any]) -> Dict[str, Any]:
    """Recompute every participant's value and resolve completion. Idempotent."""
    status = str(challenge.get("status") or "")
    if status not in {"pending", "active"}:
        return challenge

    challenge_id = str(challenge["id"])
    mode = str(challenge.get("logic_mode") or "competitive_race")
    target = challenge.get("target_value")
    target_f = _to_float(target) if target is not None else None
    now = _utc_now()

    participants = [
        p
        for p in supabase_db.list_challenge_participants(challenge_id)
        if str(p.get("invite_status")) == "accepted"
    ]

    group_total = 0.0
    resolved: List[Dict[str, Any]] = []
    for p in participants:
        value = participant_value(challenge, str(p["user_id"]))
        hit = target_f is not None and value >= target_f
        if _to_float(p.get("current_value")) != value or bool(p.get("hit_target")) != hit:
            supabase_db.update_challenge_participant(
                str(p["id"]), {"current_value": value, "hit_target": hit}
            )
        resolved.append({**p, "current_value": value, "hit_target": hit})
        group_total += value

    patch: Dict[str, Any] = {}
    events: List[tuple[Optional[str], str, Dict[str, Any]]] = []

    # Promote pending -> active once the window opens (or immediately if no start).
    if status == "pending":
        start_dt = _parse_dt(challenge.get("start_at"))
        if start_dt is None or now >= start_dt:
            patch["status"] = "active"
            status = "active"

    if mode == "collaborative_coop":
        if _to_float(challenge.get("group_progress")) != group_total:
            patch["group_progress"] = group_total
        if target_f is not None and group_total >= target_f and status != "completed":
            patch["status"] = "completed"
            patch["completed_at"] = now.isoformat()
            events.append((None, "completed", {"group_progress": group_total}))
    else:  # competitive_race
        winners = [p for p in resolved if p["hit_target"]]
        if target_f is not None and winners and status != "completed":
            winner = max(winners, key=lambda x: x["current_value"])
            patch["status"] = "completed"
            patch["winner_user_id"] = winner["user_id"]
            patch["completed_at"] = now.isoformat()
            events.append(
                (str(winner["user_id"]), "completed", {"reason": "target_hit"})
            )

    # Deadline expiry (only if not already resolved to completed above).
    if patch.get("status") != "completed":
        end_dt = _parse_dt(challenge.get("end_at"))
        if end_dt is not None and now >= end_dt and status == "active":
            patch["status"] = "completed"
            patch["completed_at"] = now.isoformat()
            if mode == "competitive_race" and resolved:
                top = max(resolved, key=lambda x: x["current_value"])
                patch["winner_user_id"] = top["user_id"]
            events.append((None, "completed", {"reason": "deadline"}))

    if patch:
        challenge = supabase_db.update_challenge(challenge_id, patch)
    for actor, event_type, payload in events:
        supabase_db.create_challenge_event(
            challenge_id,
            actor_user_id=actor,
            event_type=event_type,
            payload=payload,
        )
    return challenge


def recompute_user_challenges(user_id: str) -> None:
    """Fan-out entry point: refresh every live challenge this user is in.

    Called from the completed-workout hook so a logged set immediately moves the
    participant's number (and any collaborative group total they contribute to).
    """
    for challenge in supabase_db.list_challenges_for_user(user_id):
        if str(challenge.get("status")) in {"pending", "active"}:
            try:
                recompute_challenge(challenge)
            except Exception:
                # One bad challenge must not break the others (or the workout save).
                continue
