"""Streak freezes — earn-and-spend items that preserve a workout streak when
a day was missed (Duolingo's streak-freeze mechanic).

Consuming a freeze mirrors rest_day_streak.log_rest_day and
admin_user_streak.restore_streak: it inserts a synthetic completed_workouts
row anchored to LOCAL NOON on the missed day, tagged FREEZE_TAG. Streak
LENGTH is derived from completed_workouts rows by three independent, tag-
agnostic implementations (public.streak_leaderboard,
admin_user_streak.py::streak_stats, mobile stats.ts::getStreakDays) — none of
them filter by tag when building the day-islands, so inserting the row is
sufficient to keep the streak unbroken with no RPC changes required.

See sql/211_streak_freeze.sql for the ledger schema, and its header comment
for the streak_leaderboard / fitfo_score_weeks* totals-exclusion follow-up
that is deliberately NOT done as part of this feature (a consumed freeze will
inflate total_workouts / workout_days until that follow-up lands, the same
way rest_day briefly did before migration 181).
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any

# _resolve_zone / _completed_at_for_local_day / _local_day_from_completed_at
# are already hand-duplicated between rest_day_streak.py and
# admin_user_streak.py (see their module docstrings / the migration-181
# history). Import rest_day_streak's copies rather than writing a third set —
# they are module-private (single leading underscore) but small, stable, and
# exercised indirectly by test_rest_day_streak.py.
from app.services.rest_day_streak import (
    STREAK_FREEZE_TAG,
    _completed_at_for_local_day,
    _local_day_from_completed_at,
    _resolve_zone,
    is_real_workout_row,
)
from app.services.supabase_db import (
    create_completed_workout,
    fetch_streak_leaderboard,
    get_profile_timezone,
    get_supabase,
    list_completed_workouts,
)

# The tag string itself lives in rest_day_streak.py (as STREAK_FREEZE_TAG) to
# avoid a circular import: this module already imports timezone helpers from
# there, so rest_day_streak cannot import back from here.
FREEZE_TAG = STREAK_FREEZE_TAG
FREEZE_TITLE = "Streak freeze"
FREEZE_WORKOUT_TYPE = "streak_freeze"
MAX_BALANCE = 3  # cap so freezes stay scarce
EARN_EVERY_STREAK_DAYS = 7  # one earned per 7-day milestone

# How far back a missed local day can still be covered by a freeze.
_MAX_FREEZE_AGE_DAYS = 7

_TABLE = "profile_streak_freezes"
_VALID_EARN_REASONS = frozenset({"streak_milestone", "grant", "signup"})

# Keep a full WorkoutPlan shape — mobile title helpers assume `blocks` exists
# (same convention as REST_DAY_WORKOUT_PLAN / ADMIN_STREAK_WORKOUT_PLAN).
_FREEZE_WORKOUT_PLAN = {
    "title": FREEZE_TITLE,
    "workout_type": FREEZE_WORKOUT_TYPE,
    "muscle_groups": [],
    "equipment": [],
    "blocks": [],
    "notes": None,
}


class StreakFreezeError(Exception):
    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


def _is_unique_violation(exc: BaseException) -> bool:
    text = str(exc)
    return "23505" in text or "duplicate key" in text.lower()


def _local_today(tz) -> date:
    return datetime.now(timezone.utc).astimezone(tz).date()


def get_balance(profile_id: str) -> int:
    supa = get_supabase()
    result = (
        supa.table(_TABLE)
        .select("id", count="exact")
        .eq("profile_id", profile_id)
        .is_("consumed_at", "null")
        .execute()
    )
    count = getattr(result, "count", None)
    if count is not None:
        return int(count)
    return len(result.data or [])


def list_freezes(profile_id: str) -> list[dict[str, Any]]:
    supa = get_supabase()
    result = (
        supa.table(_TABLE)
        .select(
            "id, earned_at, earned_reason, consumed_at, consumed_for_local_date, created_at"
        )
        .eq("profile_id", profile_id)
        .order("earned_at", desc=True)
        .execute()
    )
    return result.data or []


def grant_freeze(profile_id: str, *, reason: str = "grant") -> dict[str, Any] | None:
    """Add one freeze to the ledger, unless the balance is already at MAX_BALANCE.

    Not strictly atomic with the balance read (two concurrent grants could in
    theory both pass the check), but freezes are a soft-scarce reward, not a
    security boundary, so a best-effort cap is the right tradeoff here.
    """
    clean_reason = reason if reason in _VALID_EARN_REASONS else "grant"
    if get_balance(profile_id) >= MAX_BALANCE:
        return None

    supa = get_supabase()
    result = (
        supa.table(_TABLE)
        .insert({"profile_id": profile_id, "earned_reason": clean_reason})
        .execute()
    )
    if not result.data:
        raise StreakFreezeError("grant_failed", "Could not grant a streak freeze.")
    return result.data[0]


def freezable_days(profile_id: str, *, now: datetime | None = None) -> list[date]:
    """Recent missed local days (last _MAX_FREEZE_AGE_DAYS, excluding today)
    that have no completed_workouts row at all — real workout, rest day, or
    an already-consumed freeze all count as "covered" and are excluded.
    """
    tz = _resolve_zone(get_profile_timezone(profile_id))
    moment = (now or datetime.now(timezone.utc)).astimezone(tz)
    today = moment.date()

    rows = list_completed_workouts(profile_id)
    covered_days: set[date] = set()
    for row in rows:
        local_day = _local_day_from_completed_at(row.get("completed_at"), tz)
        if local_day is not None:
            covered_days.add(local_day)

    eligible: list[date] = []
    for offset in range(1, _MAX_FREEZE_AGE_DAYS + 1):
        day = today - timedelta(days=offset)
        if day not in covered_days:
            eligible.append(day)
    return sorted(eligible)


def _rollback_ledger_row(supa, ledger_id: str) -> None:
    """Undo marking a ledger row consumed. Best-effort: if this itself fails
    we still re-raise the original error rather than masking it, but we do
    not want a rollback failure to swallow the real failure either.
    """
    try:
        supa.table(_TABLE).update(
            {"consumed_at": None, "consumed_for_local_date": None}
        ).eq("id", ledger_id).execute()
    except Exception:  # noqa: BLE001
        # Never let a rollback failure mask the original error; the caller
        # already knows something went wrong and will raise it.
        pass


def consume_freeze(profile_id: str, *, local_date: date | None = None) -> dict[str, Any]:
    """Spend the oldest unconsumed freeze on a missed past local day.

    Defaults to yesterday (in the profile's local timezone). Never silently
    burns a freeze: if the completed_workouts insert fails after the ledger
    row is marked consumed, the ledger row is rolled back before the error
    propagates.
    """
    tz = _resolve_zone(get_profile_timezone(profile_id))
    today = _local_today(tz)
    target_day = local_date if local_date is not None else today - timedelta(days=1)

    if target_day >= today:
        raise StreakFreezeError(
            "not_a_past_day",
            "A streak freeze can only cover a day that has already passed.",
        )
    if (today - target_day).days > _MAX_FREEZE_AGE_DAYS:
        raise StreakFreezeError(
            "too_old",
            f"A streak freeze can only reach back {_MAX_FREEZE_AGE_DAYS} days.",
        )

    rows = list_completed_workouts(profile_id)
    day_rows = [
        row
        for row in rows
        if _local_day_from_completed_at(row.get("completed_at"), tz) == target_day
    ]
    for row in day_rows:
        if is_real_workout_row(row):
            raise StreakFreezeError(
                "real_workout_exists",
                "A workout is already logged for that day.",
            )
    if day_rows:
        # Every row that day is non-real (rest day or an existing freeze) —
        # the day is already covered, no need to spend another freeze on it.
        raise StreakFreezeError(
            "already_covered",
            "That day is already covered by a rest day or a streak freeze.",
        )

    supa = get_supabase()
    ledger_page = (
        supa.table(_TABLE)
        .select("id, earned_at")
        .eq("profile_id", profile_id)
        .is_("consumed_at", "null")
        .order("earned_at", desc=False)
        .limit(1)
        .execute()
    )
    ledger_rows = ledger_page.data or []
    if not ledger_rows:
        raise StreakFreezeError("no_freezes", "No streak freezes available.")
    ledger_id = ledger_rows[0]["id"]

    consumed_at = datetime.now(timezone.utc).isoformat()
    try:
        updated = (
            supa.table(_TABLE)
            .update(
                {
                    "consumed_at": consumed_at,
                    "consumed_for_local_date": target_day.isoformat(),
                }
            )
            .eq("id", ledger_id)
            .is_("consumed_at", "null")
            .execute()
        )
    except Exception as exc:
        if _is_unique_violation(exc):
            # The partial unique index caught a race: another freeze already
            # covers this date.
            raise StreakFreezeError(
                "already_covered",
                "That day is already covered by a streak freeze.",
            ) from exc
        raise

    if not updated.data:
        # Someone else consumed this exact ledger row (or this date) between
        # our read and our write.
        raise StreakFreezeError(
            "already_covered",
            "That day is already covered by a streak freeze.",
        )

    completed_at = _completed_at_for_local_day(target_day, tz)
    try:
        return create_completed_workout(
            profile_id,
            title=FREEZE_TITLE,
            description="Streak freeze — missed day covered.",
            summary="Streak freeze",
            exercises=[],
            workout_plan=dict(_FREEZE_WORKOUT_PLAN),
            notes=FREEZE_TAG,
            tags=[FREEZE_TAG],
            started_at=completed_at,
            completed_at=completed_at,
        )
    except Exception as exc:
        # The freeze is only "spent" once the workout row exists. Roll the
        # ledger row back so a failed insert never silently burns a freeze.
        _rollback_ledger_row(supa, ledger_id)
        raise StreakFreezeError(
            "workout_insert_failed",
            f"Could not save the streak freeze workout: {exc}",
        ) from exc


def _current_streak_days(profile_id: str) -> int:
    """Same read community_wins uses: the caller's row from the streak RPC."""
    try:
        rows = fetch_streak_leaderboard(profile_id, limit=5)
    except Exception:  # noqa: BLE001
        return 0
    for row in rows or []:
        if str(row.get("user_id") or "") == str(profile_id):
            try:
                return max(0, int(row.get("current_streak_days") or 0))
            except (TypeError, ValueError):
                return 0
    return 0


def _milestone_already_earned_today(profile_id: str, tz) -> bool:
    """True when a streak_milestone freeze was already earned on the profile's
    current local day. A milestone only lasts one day (the streak count moves
    at most once per day), so a per-local-day dedupe is exactly one-per-
    milestone — it only guards the two-workouts-same-day case.
    """
    supa = get_supabase()
    result = (
        supa.table(_TABLE)
        .select("earned_at")
        .eq("profile_id", profile_id)
        .eq("earned_reason", "streak_milestone")
        .order("earned_at", desc=True)
        .limit(1)
        .execute()
    )
    rows = result.data or []
    if not rows:
        return False
    raw = rows[0].get("earned_at")
    try:
        earned = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except (TypeError, ValueError):
        return False
    return earned.astimezone(tz).date() == _local_today(tz)


def maybe_earn_freeze(profile_id: str) -> dict[str, Any] | None:
    """Earn-side hook, fired after every saved workout / rest day.

    Two ways to earn, both capped by MAX_BALANCE inside grant_freeze:
    - a one-time starter freeze the first time the ledger is touched, so
      forgiveness exists from day one rather than after the first 7-day run;
    - one freeze at every 7-day streak milestone (7, 14, 21, ...).

    Runs as a fire-and-forget background task: never raises.
    """
    try:
        streak = _current_streak_days(profile_id)
        if streak <= 0:
            return None

        # Starter grant: ledger rows persist after consumption, so an empty
        # ledger means this profile has never earned one before.
        supa = get_supabase()
        any_row = (
            supa.table(_TABLE)
            .select("id")
            .eq("profile_id", profile_id)
            .limit(1)
            .execute()
        )
        if not (any_row.data or []):
            return grant_freeze(profile_id, reason="signup")

        if streak < EARN_EVERY_STREAK_DAYS or streak % EARN_EVERY_STREAK_DAYS != 0:
            return None
        tz = _resolve_zone(get_profile_timezone(profile_id))
        if _milestone_already_earned_today(profile_id, tz):
            return None
        return grant_freeze(profile_id, reason="streak_milestone")
    except Exception:  # noqa: BLE001
        # Background-task context (see completed_workouts router): earning a
        # freeze must never break or delay the workout save path.
        return None
