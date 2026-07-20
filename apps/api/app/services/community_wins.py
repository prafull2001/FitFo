"""Auto-post Community → Wins celebrations when any user finishes a workout.

Runs server-side from ``create_completed_workout`` so Wins tracks every account
that saves history through the API — not only a current mobile build.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.services import community, supabase_db

_LOG = logging.getLogger(__name__)

STREAK_MILESTONES = frozenset({3, 5, 7, 10, 14, 21, 30, 50, 75, 100})
_MIN_VOLUME_FOR_WIN = 1000.0
_MIN_VOLUME_DELTA_PCT = 5

_DAY_PATTERNS: Tuple[Tuple[str, re.Pattern[str]], ...] = (
    ("pull", re.compile(r"\bpull\b", re.I)),
    ("push", re.compile(r"\bpush\b", re.I)),
    ("legs", re.compile(r"\blegs?\b", re.I)),
    ("upper", re.compile(r"\bupper\b", re.I)),
    ("lower", re.compile(r"\blower\b", re.I)),
    ("full body", re.compile(r"\bfull[-\s]?body\b", re.I)),
)


def _normalize_exercise_key(name: object) -> str:
    text = str(name or "").strip().lower()
    if not text:
        return ""
    return re.sub(r"\s+", " ", text)


def _parse_number(value: object) -> Optional[float]:
    if value is None or value is False:
        return None
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if value == value else None  # NaN guard
    text = str(value).strip().replace(",", "")
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _to_lbs(weight: float, unit: object) -> float:
    if str(unit or "lb").strip().lower() == "kg":
        return weight * 2.20462
    return weight


def _set_completed(set_row: Dict[str, Any]) -> bool:
    if set_row.get("skipped"):
        return False
    if set_row.get("completed") is False:
        return False
    return True


def workout_volume_lbs(exercises: Sequence[Any]) -> float:
    total = 0.0
    for exercise in exercises or []:
        if not isinstance(exercise, dict):
            continue
        for set_row in exercise.get("sets") or []:
            if not isinstance(set_row, dict) or not _set_completed(set_row):
                continue
            weight = _parse_number(set_row.get("loggedWeight"))
            reps = _parse_number(set_row.get("loggedReps"))
            if weight is None or reps is None or weight <= 0 or reps <= 0:
                continue
            total += _to_lbs(weight, set_row.get("weightUnit")) * reps
    return total


def workout_comparison_key(workout: Dict[str, Any]) -> Optional[str]:
    plan = workout.get("workout_plan") if isinstance(workout.get("workout_plan"), dict) else {}
    plan_type = str((plan or {}).get("workout_type") or "").strip().lower()
    if plan_type and plan_type not in {"custom", "general", "unknown"}:
        return f"type:{plan_type}"

    title = str(workout.get("title") or "").strip().lower()
    for label, pattern in _DAY_PATTERNS:
        if pattern.search(title):
            return f"day:{label}"

    workout_id = str(workout.get("workout_id") or "").strip()
    if workout_id:
        return f"workout:{workout_id}"
    job_id = str(workout.get("job_id") or "").strip()
    if job_id:
        return f"job:{job_id}"

    normalized = re.sub(r"\bweek\s+\d+\b", "", title, flags=re.I)
    normalized = re.sub(r"\s+", " ", normalized).strip()
    if len(normalized) >= 4:
        return f"title:{normalized}"
    return None


def prior_max_weight_by_exercise(
    prior_workouts: Sequence[Dict[str, Any]],
) -> Dict[str, float]:
    out: Dict[str, float] = {}
    for workout in prior_workouts:
        for exercise in workout.get("exercises") or []:
            if not isinstance(exercise, dict):
                continue
            key = _normalize_exercise_key(exercise.get("name"))
            if not key:
                continue
            for set_row in exercise.get("sets") or []:
                if not isinstance(set_row, dict) or not _set_completed(set_row):
                    continue
                weight = _parse_number(set_row.get("loggedWeight"))
                if weight is None or weight <= 0:
                    continue
                lbs = _to_lbs(weight, set_row.get("weightUnit"))
                out[key] = max(out.get(key, 0.0), lbs)
    return out


def detect_weight_prs(
    exercises: Sequence[Any],
    prior_max: Dict[str, float],
) -> List[Dict[str, Any]]:
    """Return best weight PR per exercise when beating a prior recorded max."""
    best: Dict[str, Dict[str, Any]] = {}
    for exercise in exercises or []:
        if not isinstance(exercise, dict):
            continue
        name = str(exercise.get("name") or "").strip()
        key = _normalize_exercise_key(name)
        if not key:
            continue
        prior = float(prior_max.get(key) or 0.0)
        if prior <= 0:
            # First-ever log for this lift isn't a Wins PR.
            continue
        for set_row in exercise.get("sets") or []:
            if not isinstance(set_row, dict) or not _set_completed(set_row):
                continue
            weight = _parse_number(set_row.get("loggedWeight"))
            reps = _parse_number(set_row.get("loggedReps"))
            if weight is None or weight <= 0:
                continue
            unit = str(set_row.get("weightUnit") or "lb").strip().lower()
            if unit not in {"lb", "kg"}:
                unit = "lb"
            lbs = _to_lbs(weight, unit)
            if lbs <= prior:
                continue
            rounded_reps = int(round(reps)) if reps is not None and reps > 0 else 0
            candidate = {
                "exercise_name": name,
                "display_weight": weight,
                "weight_unit": unit,
                "reps": max(0, rounded_reps),
                "weight_lbs": lbs,
                "prior_max_weight_lbs": prior,
            }
            existing = best.get(key)
            if not existing or lbs > float(existing["weight_lbs"]):
                best[key] = candidate
    return sorted(best.values(), key=lambda row: float(row["weight_lbs"]), reverse=True)


def detect_volume_win(
    workout: Dict[str, Any],
    prior_workouts: Sequence[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    key = workout_comparison_key(workout)
    if not key:
        return None
    volume = workout_volume_lbs(workout.get("exercises") or [])
    if volume < _MIN_VOLUME_FOR_WIN:
        return None
    wid = str(workout.get("id") or "")
    prior_best = 0.0
    for prior in prior_workouts:
        if wid and str(prior.get("id") or "") == wid:
            continue
        if workout_comparison_key(prior) != key:
            continue
        prior_best = max(prior_best, workout_volume_lbs(prior.get("exercises") or []))
    if prior_best <= 0 or volume <= prior_best:
        return None
    delta_pct = int(round(((volume - prior_best) / prior_best) * 100))
    if delta_pct < _MIN_VOLUME_DELTA_PCT:
        return None
    title = str(workout.get("title") or "this workout").strip() or "this workout"
    return {
        "volume": volume,
        "delta_pct": delta_pct,
        "body": (
            f"Volume PR on {title}: {int(round(volume)):,} lb moved — "
            f"{delta_pct}% above your previous best."
        ),
    }


def _format_pr_chip(pr: Dict[str, Any]) -> str:
    unit = pr.get("weight_unit") or "lb"
    weight = pr.get("display_weight") or 0
    if unit == "kg":
        weight_s = f"{round(float(weight) * 10) / 10}kg"
    else:
        weight_s = f"{int(round(float(weight)))} lb"
    reps = int(pr.get("reps") or 0)
    reps_s = f" x {reps}" if reps > 0 else ""
    return f"{pr['exercise_name']} {weight_s}{reps_s}".strip()


def _build_pr_body(prs: List[Dict[str, Any]]) -> str:
    if len(prs) == 1:
        pr = prs[0]
        unit = pr.get("weight_unit") or "lb"
        weight = pr.get("display_weight") or 0
        if unit == "kg":
            weight_s = f"{round(float(weight) * 10) / 10} kg"
        else:
            weight_s = f"{int(round(float(weight)))} lb"
        reps = int(pr.get("reps") or 0)
        reps_s = f" x {reps}" if reps > 0 else ""
        return f"New PR: {pr['exercise_name']} {weight_s}{reps_s}".strip()

    lines = [f"{len(prs)} new PRs 💪"]
    for pr in prs[:5]:
        unit = pr.get("weight_unit") or "lb"
        weight = pr.get("display_weight") or 0
        if unit == "kg":
            weight_s = f"{round(float(weight) * 10) / 10} kg"
        else:
            weight_s = f"{int(round(float(weight)))} lb"
        reps = int(pr.get("reps") or 0)
        reps_s = f" x {reps}" if reps > 0 else ""
        lines.append(f"• {pr['exercise_name']}: {weight_s}{reps_s}")
    return "\n".join(lines)


def _duration_min(workout: Dict[str, Any]) -> Optional[int]:
    started = workout.get("started_at")
    completed = workout.get("completed_at")
    if not started or not completed:
        return None
    try:
        start = datetime.fromisoformat(str(started).replace("Z", "+00:00"))
        end = datetime.fromisoformat(str(completed).replace("Z", "+00:00"))
        sec = (end - start).total_seconds()
        if sec <= 0:
            return None
        minutes = max(1, int(round(sec / 60)))
        # Guard abandoned sessions left open for days (e.g. 3369m on a feed card).
        if minutes > 300:
            return None
        return minutes
    except (TypeError, ValueError):
        return None


def _utc_date_key(workout: Dict[str, Any]) -> str:
    raw = workout.get("completed_at")
    if raw:
        try:
            dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
            return dt.astimezone(timezone.utc).date().isoformat()
        except (TypeError, ValueError):
            pass
    return datetime.now(timezone.utc).date().isoformat()


def _current_streak_days(profile_id: str) -> int:
    try:
        rows = supabase_db.fetch_streak_leaderboard(profile_id, limit=5)
    except Exception:
        return 0
    for row in rows or []:
        if str(row.get("user_id") or "") == str(profile_id):
            try:
                return max(0, int(row.get("current_streak_days") or 0))
            except (TypeError, ValueError):
                return 0
    return 0


def _best_improvement_pr(prs: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Pick the PR with the largest weight jump over prior max (not heaviest)."""
    best: Optional[Dict[str, Any]] = None
    best_delta = 0.0
    for pr in prs:
        prior = float(pr.get("prior_max_weight_lbs") or 0.0)
        lbs = float(pr.get("weight_lbs") or 0.0)
        if prior <= 0 or lbs <= prior:
            continue
        delta = lbs - prior
        if delta > best_delta:
            best_delta = delta
            best = pr
    return best


def _compact_number(value: float) -> float | int:
    if abs(value - round(value)) < 1e-6:
        return int(round(value))
    return round(value, 1)


def lifts_from_exercises(
    exercises: Sequence[Any], *, max_lifts: int = 16
) -> List[Dict[str, Any]]:
    """Compact per-lift set log for Wins cards (name + completed sets)."""
    lifts: List[Dict[str, Any]] = []
    for exercise in exercises or []:
        if not isinstance(exercise, dict):
            continue
        name = str(exercise.get("name") or "").strip()
        if not name:
            continue
        sets_out: List[Dict[str, Any]] = []
        for set_row in exercise.get("sets") or []:
            if not isinstance(set_row, dict) or not _set_completed(set_row):
                continue
            weight = _parse_number(set_row.get("loggedWeight"))
            reps = _parse_number(set_row.get("loggedReps"))
            unit = str(set_row.get("weightUnit") or "lb").strip().lower()
            if unit not in {"lb", "kg"}:
                unit = "lb"
            if weight is None and reps is None:
                continue
            entry: Dict[str, Any] = {}
            if weight is not None and weight > 0:
                entry["weight"] = _compact_number(weight)
                entry["unit"] = unit
            if reps is not None and reps > 0:
                entry["reps"] = int(round(reps))
            if entry:
                sets_out.append(entry)
        lifts.append({"name": name, "sets": sets_out})
        if len(lifts) >= max_lifts:
            break
    return lifts


def _workout_summary(
    workout: Dict[str, Any],
    *,
    streak_days: int,
    volume: float,
    pr_chip: Optional[str] = None,
    featured_pr: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    summary: Dict[str, Any] = {}
    title = str(workout.get("title") or "").strip()
    if title:
        summary["title"] = title
    duration = _duration_min(workout)
    if duration:
        summary["duration_min"] = duration
    if volume > 0:
        summary["volume"] = int(round(volume))
    if streak_days > 0:
        summary["streak"] = streak_days
    if pr_chip:
        summary["pr"] = pr_chip
    if featured_pr:
        prior = float(featured_pr.get("prior_max_weight_lbs") or 0.0)
        lbs = float(featured_pr.get("weight_lbs") or 0.0)
        delta = lbs - prior if prior > 0 else 0.0
        if delta > 0:
            summary["pr_delta_lbs"] = round(delta, 1)
            summary["pr_prior_lbs"] = round(prior, 1)
    workout_id = str(workout.get("id") or "").strip()
    if workout_id:
        summary["completed_workout_id"] = workout_id
    lifts = lifts_from_exercises(workout.get("exercises") or [])
    if lifts:
        summary["lifts"] = lifts
    # Ensure create_post allowlist sees a non-empty dict.
    if not summary:
        summary["title"] = "Workout"
    return summary


def maybe_post_community_wins(profile_id: str, completed_workout: Dict[str, Any]) -> None:
    """Best-effort: post PR / volume / streak Wins for a saved completed workout."""
    try:
        _post_community_wins(profile_id, completed_workout)
    except Exception as exc:  # noqa: BLE001 — never break workout save
        _LOG.info("community wins skipped profile=%s (%s)", profile_id, exc)


def _post_community_wins(profile_id: str, completed_workout: Dict[str, Any]) -> None:
    workout_id = str(completed_workout.get("id") or "").strip()
    if not workout_id:
        return

    try:
        history = supabase_db.list_completed_workouts(profile_id, limit=80)
    except Exception as exc:
        _LOG.info("community wins history load failed: %s", exc)
        history = [completed_workout]

    prior = [row for row in history if str(row.get("id") or "") != workout_id]
    exercises = completed_workout.get("exercises") or []
    prior_max = prior_max_weight_by_exercise(prior)
    weight_prs = detect_weight_prs(exercises, prior_max)
    volume_win = detect_volume_win(completed_workout, prior)
    streak_days = _current_streak_days(profile_id)
    streak_milestone = streak_days if streak_days in STREAK_MILESTONES else None
    volume = workout_volume_lbs(exercises)

    posted_workout_win = False
    if weight_prs or volume_win:
        featured_pr: Optional[Dict[str, Any]] = None
        if weight_prs:
            kind = "pr"
            body = _build_pr_body(weight_prs)
            featured_pr = _best_improvement_pr(weight_prs) or weight_prs[0]
            pr_chip = _format_pr_chip(featured_pr)
        else:
            kind = "win"
            body = str((volume_win or {}).get("body") or "").strip()
            pr_chip = None
        if body:
            community.create_post(
                profile_id,
                channel_key="wins",
                kind=kind,
                body=body,
                workout_summary=_workout_summary(
                    completed_workout,
                    streak_days=streak_days,
                    volume=volume,
                    pr_chip=pr_chip,
                    featured_pr=featured_pr,
                ),
                seed_key=f"auto_win:{profile_id}:{workout_id}",
            )
            posted_workout_win = True

    # One card per session: streak lives on the PR/volume post when both fire.
    if streak_milestone is not None and not posted_workout_win:
        if streak_milestone == 3:
            body = "3-day streak. Showing up is the hard part — keep stacking days."
        else:
            body = f"{streak_milestone}-day streak locked in. Consistency is the win."
        community.create_post(
            profile_id,
            channel_key="wins",
            kind="win",
            body=body,
            workout_summary=_workout_summary(
                completed_workout,
                streak_days=streak_milestone,
                volume=volume,
            ),
            seed_key=f"auto_win:{profile_id}:streak:{_utc_date_key(completed_workout)}:{streak_milestone}",
        )
