"""FitFo Score — an all-time training score based on plan adherence.

The score answers "how consistently do you follow *your own* plan", not "how
many days in a row did you train", so a 3-day/week lifter who hits 3/3 earns
exactly as much as a 6-day/week lifter who hits 6/6.

Each Monday-to-Sunday week (in the user's timezone) can earn up to 100 points:

  Plan        up to 70  completed workout days / personal weekly target (capped)
  Consistency up to 20  5 pts per consecutive week hitting the target (caps at 4+)
  Effort      up to 10  8 pts for logging real numbers (weight/reps) on workout
                        days + 2 pts for any body measurement that week

The all-time score is the sum of every week since the user's first activity,
including the week in progress (as projected points so far). It only ever
grows within a week as workouts are logged — a missed week adds 0 and resets
the consistency run, but never subtracts. When a week closes, its projected
points become the locked week total, so the score does not jump at the
Monday boundary.

Weekly facts come from the `fitfo_score_weeks` SQL RPC (sql/115_fitfo_score.sql);
this module owns all scoring rules so they stay unit-testable.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

PLAN_MAX_POINTS = 70
CONSISTENCY_POINTS_PER_WEEK = 5
CONSISTENCY_MAX_WEEKS = 4  # bonus caps at 4 consecutive hit weeks (20 pts)
EFFORT_SETS_MAX_POINTS = 8
EFFORT_BODY_LOG_POINTS = 2
WEEK_MAX_POINTS = (
    PLAN_MAX_POINTS
    + CONSISTENCY_POINTS_PER_WEEK * CONSISTENCY_MAX_WEEKS
    + EFFORT_SETS_MAX_POINTS
    + EFFORT_BODY_LOG_POINTS
)

DEFAULT_TARGET_DAYS_PER_WEEK = 3
BREAKDOWN_WEEKS = 12


@dataclass(frozen=True)
class WeekFacts:
    """Raw aggregates for one Monday-start week (from the SQL RPC)."""

    week_start: date
    workout_days: int
    effort_days: int
    body_logs: int


def _round_half_up(value: float) -> int:
    return int(value + 0.5)


def clamp_target_days(raw: Any) -> int:
    try:
        value = int(raw)
    except (TypeError, ValueError):
        return DEFAULT_TARGET_DAYS_PER_WEEK
    return max(1, min(value, 7))


def week_start_for(day: date) -> date:
    """Monday of the ISO week containing ``day`` (matches date_trunc('week'))."""
    return day - timedelta(days=day.weekday())


def _score_one_week(
    facts: WeekFacts, target: int, consistency_run: int
) -> Dict[str, Any]:
    """Points for a single closed week given the run of hit weeks before it."""
    workout_days = max(0, facts.workout_days)
    plan_points = _round_half_up(
        PLAN_MAX_POINTS * min(1.0, workout_days / target)
    )
    hit = workout_days >= target
    run = consistency_run + 1 if hit else 0
    consistency_points = (
        CONSISTENCY_POINTS_PER_WEEK * min(run, CONSISTENCY_MAX_WEEKS) if hit else 0
    )

    effort_points = 0
    if workout_days > 0:
        effort_ratio = min(1.0, max(0, facts.effort_days) / workout_days)
        effort_points = _round_half_up(EFFORT_SETS_MAX_POINTS * effort_ratio)
    if facts.body_logs > 0:
        effort_points += EFFORT_BODY_LOG_POINTS

    return {
        "week_start": facts.week_start.isoformat(),
        "workout_days": workout_days,
        "target_days": target,
        "hit_target": hit,
        "plan_points": plan_points,
        "consistency_points": consistency_points,
        "effort_points": effort_points,
        "points": plan_points + consistency_points + effort_points,
        "consistency_run": run,
    }


def score_weeks(
    weeks: List[WeekFacts],
    *,
    target_days_per_week: int,
    today: date,
) -> Dict[str, Any]:
    """Pure scoring over weekly facts. ``today`` must be the user-local date."""
    target = clamp_target_days(target_days_per_week)
    current_week = week_start_for(today)
    by_week = {w.week_start: w for w in weeks}

    first_week: Optional[date] = min(by_week) if by_week else None

    total = 0
    weeks_scored = 0
    weeks_hit = 0
    best_week_points = 0
    run = 0
    breakdown: List[Dict[str, Any]] = []

    if first_week is not None and first_week < current_week:
        cursor = first_week
        while cursor < current_week:
            facts = by_week.get(cursor) or WeekFacts(cursor, 0, 0, 0)
            scored = _score_one_week(facts, target, run)
            run = scored["consistency_run"]
            total += scored["points"]
            weeks_scored += 1
            if scored["hit_target"]:
                weeks_hit += 1
            best_week_points = max(best_week_points, scored["points"])
            breakdown.append(scored)
            cursor += timedelta(days=7)

    current_facts = by_week.get(current_week) or WeekFacts(current_week, 0, 0, 0)
    current_scored = _score_one_week(current_facts, target, run)
    # Count in-progress week so finishing a workout updates score immediately.
    # Points only rise as workout_days grow; Monday rollover keeps the same total.
    if current_facts.workout_days > 0 or current_facts.body_logs > 0:
        total += current_scored["points"]
        weeks_scored += 1
        if current_scored["hit_target"]:
            weeks_hit += 1
        best_week_points = max(best_week_points, current_scored["points"])
        run = current_scored["consistency_run"]

    return {
        "score": total,
        "target_days_per_week": target,
        "weeks_scored": weeks_scored,
        "weeks_hit": weeks_hit,
        "best_week_points": best_week_points,
        "consistency_run_weeks": run,
        "week_max_points": WEEK_MAX_POINTS,
        "current_week": {
            "week_start": current_week.isoformat(),
            "workout_days": current_facts.workout_days,
            "effort_days": current_facts.effort_days,
            "body_logs": current_facts.body_logs,
            "target_days": target,
            "projected_points": current_scored["points"],
        },
        "recent_weeks": breakdown[-BREAKDOWN_WEEKS:],
    }


# ── Orchestration ─────────────────────────────────────────────────────────


def _parse_week_row(row: Dict[str, Any]) -> Optional[WeekFacts]:
    raw = str(row.get("week_start") or "").strip()
    if not raw:
        return None
    try:
        week_start = date.fromisoformat(raw[:10])
    except ValueError:
        return None
    return WeekFacts(
        week_start=week_start,
        workout_days=int(row.get("workout_days") or 0),
        effort_days=int(row.get("effort_days") or 0),
        body_logs=int(row.get("body_logs") or 0),
    )


def _user_local_today(user_id: str) -> date:
    from app.services import supabase_db

    tz_name = None
    try:
        tz_name = supabase_db.get_profile_timezone(user_id)
    except Exception:
        pass
    if tz_name:
        try:
            from zoneinfo import ZoneInfo

            return datetime.now(ZoneInfo(tz_name)).date()
        except Exception:
            pass
    return datetime.now(timezone.utc).date()


def compute_fitfo_score(user_id: str) -> Dict[str, Any]:
    """All-time FitFo Score for one user, computed from history on read."""
    from app.services import supabase_db

    target = DEFAULT_TARGET_DAYS_PER_WEEK
    try:
        onboarding = supabase_db.get_profile_onboarding(user_id)
    except Exception:
        onboarding = None
    if onboarding and onboarding.get("days_per_week") is not None:
        target = clamp_target_days(onboarding.get("days_per_week"))

    rows = supabase_db.fetch_fitfo_score_weeks(user_id)
    weeks = [facts for row in rows if (facts := _parse_week_row(row)) is not None]

    return score_weeks(
        weeks,
        target_days_per_week=target,
        today=_user_local_today(user_id),
    )


def compute_fitfo_scores_for_users(user_ids: List[str]) -> Dict[str, int]:
    """All-time FitFo Score for many users (leaderboard ranking).

    Rest days are honored via each user's ``days_per_week`` plan target — hitting
    your own weekly target earns full plan points whether that target is 3 or 6.
    """
    from app.services import supabase_db

    unique = list(dict.fromkeys(str(uid) for uid in user_ids if uid))
    if not unique:
        return {}

    targets = supabase_db.fetch_days_per_week_map(unique)
    today_by_user = supabase_db.fetch_local_today_map(unique)
    weeks_by_user = supabase_db.fetch_fitfo_score_weeks_for_users(unique)

    scores: Dict[str, int] = {}
    for uid in unique:
        week_rows = weeks_by_user.get(uid) or []
        weeks = [
            facts for row in week_rows if (facts := _parse_week_row(row)) is not None
        ]
        result = score_weeks(
            weeks,
            target_days_per_week=targets.get(uid, DEFAULT_TARGET_DAYS_PER_WEEK),
            today=today_by_user.get(uid) or datetime.now(timezone.utc).date(),
        )
        scores[uid] = int(result.get("score") or 0)
    return scores
