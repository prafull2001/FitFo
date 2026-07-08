"""Audience insights for the admin dashboard.

Aggregates who FitFo's users are (onboarding demographics), how they behave
(signups, workouts, engagement tiers), and where they sit commercially
(subscription mix). Fetching pages through Supabase tables the same way the
admin users endpoint does; aggregation is pure so it can be unit-tested with
synthetic rows.
"""

from __future__ import annotations

import logging
import threading
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from app.services.supabase_db import get_supabase

logger = logging.getLogger(__name__)

# Histograms of "when do people train" are only meaningful in a wall-clock
# timezone. The user base skews US, so Eastern is the least-wrong single zone;
# the UI labels these charts "ET".
_INSIGHTS_TZ = ZoneInfo("America/New_York")

_PAGE_SIZE = 1000
_PROFILE_ROW_CAP = 100_000
_WORKOUT_ROW_CAP = 500_000

_TREND_WEEKS = 12

_CACHE_TTL_SECONDS = 300
_cache_lock = threading.Lock()
_cache: dict[str, Any] = {"at": 0.0, "payload": None}


# ── Fetching ─────────────────────────────────────────────────────────────


def _page_all(build_query, *, cap: int) -> list[dict[str, Any]]:
    """Page through a PostgREST query (hosted Supabase caps one response at
    ~1000 rows, so a single large range silently truncates)."""
    rows: list[dict[str, Any]] = []
    offset = 0
    while offset < cap:
        page = (
            build_query()
            .range(offset, offset + _PAGE_SIZE - 1)
            .execute()
            .data
            or []
        )
        if not page:
            break
        rows.extend(page)
        if len(page) < _PAGE_SIZE:
            break
        offset += _PAGE_SIZE
    return rows


def _safe_page_all(build_query, *, cap: int, label: str) -> list[dict[str, Any]]:
    try:
        return _page_all(build_query, cap=cap)
    except Exception as exc:
        logger.warning("admin audience %s fetch failed: %s", label, exc)
        return []


def fetch_audience_rows(supa: Any) -> dict[str, list[dict[str, Any]]]:
    """Pull the raw rows the aggregation needs. Profiles are required; every
    other table degrades to empty on failure so one broken join never blanks
    the whole tab."""
    profiles = _page_all(
        lambda: supa.table("profiles")
        .select(
            "id, created_at, creator_pass_redeemed_at, creator_pass_code, "
            "free_access_started_at, creator_code_trial_code, "
            "instagram_handle, referral_code"
        )
        .order("created_at", desc=True),
        cap=_PROFILE_ROW_CAP,
    )
    onboarding = _safe_page_all(
        lambda: supa.table("profile_onboarding").select("*").order("user_id"),
        cap=_PROFILE_ROW_CAP,
        label="profile_onboarding",
    )
    workouts = _safe_page_all(
        lambda: supa.table("completed_workouts")
        .select("user_id, completed_at, created_at")
        .order("created_at", desc=True),
        cap=_WORKOUT_ROW_CAP,
        label="completed_workouts",
    )
    revenuecat = _safe_page_all(
        lambda: supa.table("revenuecat_users")
        .select("supabase_user_id, subscription_status")
        .order("supabase_user_id"),
        cap=_PROFILE_ROW_CAP,
        label="revenuecat_users",
    )
    subscriptions = _safe_page_all(
        lambda: supa.table("subscription_state")
        .select("user_id, status, updated_at")
        .order("user_id"),
        cap=_PROFILE_ROW_CAP,
        label="subscription_state",
    )
    saved_workouts = _safe_page_all(
        lambda: supa.table("saved_workouts").select("user_id").order("user_id"),
        cap=_WORKOUT_ROW_CAP,
        label="saved_workouts",
    )
    referrals = _safe_page_all(
        lambda: supa.table("referrals")
        .select("code, referred_id")
        .order("created_at", desc=True),
        cap=_PROFILE_ROW_CAP,
        label="referrals",
    )
    return {
        "profiles": profiles,
        "onboarding": onboarding,
        "workouts": workouts,
        "revenuecat": revenuecat,
        "subscriptions": subscriptions,
        "saved_workouts": saved_workouts,
        "referrals": referrals,
    }


# ── Aggregation (pure) ───────────────────────────────────────────────────


def _parse_dt(value: Any) -> Optional[datetime]:
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _week_start(moment: datetime) -> str:
    """Monday (ET) of the week containing `moment`, as an ISO date."""
    local = moment.astimezone(_INSIGHTS_TZ)
    monday = local.date() - timedelta(days=local.weekday())
    return monday.isoformat()


def _trend_week_starts(now: datetime) -> list[str]:
    this_monday = now.astimezone(_INSIGHTS_TZ).date()
    this_monday -= timedelta(days=this_monday.weekday())
    return [
        (this_monday - timedelta(weeks=offset)).isoformat()
        for offset in range(_TREND_WEEKS - 1, -1, -1)
    ]


def _weekly_series(
    moments: list[datetime],
    now: datetime,
) -> list[dict[str, Any]]:
    counts = Counter(_week_start(moment) for moment in moments)
    return [
        {"week_start": week, "count": counts.get(week, 0)}
        for week in _trend_week_starts(now)
    ]


def _count_in_window(
    moments: list[datetime],
    *,
    start: datetime,
    end: datetime,
) -> int:
    return sum(1 for moment in moments if start <= moment < end)


_AGE_BRACKETS: list[tuple[str, int, int]] = [
    ("Under 18", 0, 17),
    ("18-24", 18, 24),
    ("25-34", 25, 34),
    ("35-44", 35, 44),
    ("45-54", 45, 54),
    ("55+", 55, 200),
]


def _age_bracket(age: Any) -> Optional[str]:
    if not isinstance(age, (int, float)) or age <= 0 or age > 120:
        return None
    for label, low, high in _AGE_BRACKETS:
        if low <= age <= high:
            return label
    return None


def _distribution(
    counter: Counter,
    *,
    order: Optional[list[str]] = None,
) -> list[dict[str, Any]]:
    """Counter → [{key, count}] sorted by count desc, or in a fixed order
    (fixed order keeps ordinal axes like age brackets stable)."""
    if order is not None:
        return [{"key": key, "count": counter.get(key, 0)} for key in order]
    return [
        {"key": key, "count": count}
        for key, count in sorted(counter.items(), key=lambda kv: (-kv[1], kv[0]))
    ]


def _resolve_subscription_status(
    profile: dict[str, Any],
    sub_status: Optional[str],
    rc_status: Optional[str],
) -> str:
    """Mirrors the admin users dashboard's resolution precedence."""
    if profile.get("creator_pass_redeemed_at"):
        return "creator_pass"
    if profile.get("free_access_started_at"):
        return "free_access"
    resolved = (sub_status or rc_status or "").strip().lower()
    return resolved or "none"


_ENGAGEMENT_TIERS: list[tuple[str, int, int]] = [
    ("power", 10, 10**9),      # 10+ workouts
    ("consistent", 4, 9),
    ("sampled", 1, 3),
    ("never_started", 0, 0),
]


def _engagement_tier(workout_count: int) -> str:
    for key, low, high in _ENGAGEMENT_TIERS:
        if low <= workout_count <= high:
            return key
    return "never_started"


_DOW_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

_FUNNEL_STEPS: list[tuple[str, str]] = [
    ("signed_up", "Signed up"),
    ("onboarded", "Onboarding complete"),
    ("plan_generated", "Plan generated"),
    ("trial_started", "Trial started"),
    ("first_workout_completed", "First workout completed"),
    ("second_workout_completed", "Second workout completed"),
    ("paid_conversion", "Paid conversion"),
]


def _funnel_step(
    *,
    step: str,
    label: str,
    count: int,
    start_count: int,
    previous_count: int,
) -> dict[str, Any]:
    return {
        "step": step,
        "label": label,
        "count": count,
        "rate_from_start": round((count / start_count) * 100, 1) if start_count else 0,
        "rate_from_previous": round((count / previous_count) * 100, 1)
        if previous_count
        else 0,
    }


def _acquisition_channel(
    profile: dict[str, Any],
    *,
    referred_user_ids: set[str],
) -> str:
    uid = str(profile.get("id") or "")
    if profile.get("creator_pass_redeemed_at") or profile.get("creator_pass_code"):
        return "creator_pass"
    if profile.get("creator_code_trial_code"):
        return "creator_code"
    if uid and uid in referred_user_ids:
        return "referral"
    return "organic"


def _acquisition_channel(
    profile: dict[str, Any],
    *,
    referred_user_ids: set[str],
) -> str:
    uid = str(profile.get("id") or "")
    if profile.get("creator_pass_redeemed_at") or profile.get("creator_pass_code"):
        return "creator_pass"
    if profile.get("creator_code_trial_code"):
        return "creator_code"
    if uid and uid in referred_user_ids:
        return "referral"
    return "organic"


def _pct(part: int, whole: int) -> float:
    return round((part / whole) * 100, 1) if whole else 0.0


def _median(values: list[float]) -> Optional[float]:
    if not values:
        return None
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return round(ordered[mid], 1)
    return round((ordered[mid - 1] + ordered[mid]) / 2, 1)


_TIME_TO_FIRST_ORDER = [
    ("within_24h", "Same day / <24h"),
    ("day_1_3", "1–3 days"),
    ("day_4_7", "4–7 days"),
    ("week_2", "8–14 days"),
    ("week_3_4", "15–30 days"),
    ("after_30d", "30+ days"),
    ("never", "Never activated"),
]


def _time_to_first_bucket(delta: timedelta) -> str:
    hours = delta.total_seconds() / 3600
    if hours <= 24:
        return "within_24h"
    days = delta.total_seconds() / 86400
    if days <= 3:
        return "day_1_3"
    if days <= 7:
        return "day_4_7"
    if days <= 14:
        return "week_2"
    if days <= 30:
        return "week_3_4"
    return "after_30d"


def _segment_activation_rows(
    segment_users: dict[str, set[str]],
    workouts_per_user: Counter,
    *,
    order: Optional[list[str]] = None,
) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    keys = order if order is not None else sorted(segment_users.keys())
    for key in keys:
        user_ids = segment_users.get(key) or set()
        users = len(user_ids)
        activated = sum(1 for uid in user_ids if workouts_per_user.get(uid, 0) >= 1)
        rows.append(
            {
                "key": key,
                "users": users,
                "activated": activated,
                "activation_rate": _pct(activated, users),
            }
        )
    rows.sort(key=lambda row: (-row["activation_rate"], -row["users"], row["key"]))
    return rows


def _top_onboarding_traits(
    user_ids: set[str],
    onboarding_by_user: dict[str, dict[str, Any]],
    *,
    field: str,
    multi: bool = False,
    limit: int = 5,
) -> list[dict[str, Any]]:
    counter: Counter = Counter()
    for uid in user_ids:
        row = onboarding_by_user.get(uid)
        if not row:
            continue
        if multi:
            values = row.get(field)
            if isinstance(values, str):
                values = [part.strip() for part in values.split(",") if part.strip()]
            if isinstance(values, list):
                for value in values:
                    if isinstance(value, str) and value.strip():
                        counter[value.strip()] += 1
            continue
        value = row.get(field)
        if isinstance(value, str) and value.strip():
            counter[value.strip()] += 1
        elif isinstance(value, (int, float)) and not multi:
            counter[str(int(value))] += 1
    return [{"key": key, "count": count} for key, count in counter.most_common(limit)]


def _build_activation_intel(
    *,
    profiles: list[dict[str, Any]],
    onboarding_rows: list[dict[str, Any]],
    workouts_per_user: Counter,
    workout_rows: list[dict[str, Any]],
    users_with_saved_plan: set[str],
    referred_user_ids: set[str],
    total_users: int,
    onboarded_users: int,
    activated_users: int,
    second_workout_users: int,
    plan_generated_users: int,
    funnel_counts: dict[str, int],
    now: datetime,
) -> dict[str, Any]:
    signup_at: dict[str, datetime] = {}
    for profile in profiles:
        uid = str(profile.get("id") or "")
        moment = _parse_dt(profile.get("created_at"))
        if uid and moment:
            signup_at[uid] = moment

    first_workout_at: dict[str, datetime] = {}
    for row in workout_rows:
        uid = str(row.get("user_id") or "")
        moment = _parse_dt(row.get("completed_at")) or _parse_dt(row.get("created_at"))
        if not uid or moment is None:
            continue
        current = first_workout_at.get(uid)
        if current is None or moment < current:
            first_workout_at[uid] = moment

    onboarding_by_user: dict[str, dict[str, Any]] = {
        str(row.get("user_id") or ""): row
        for row in onboarding_rows
        if row.get("user_id")
    }
    onboarded_ids = set(onboarding_by_user.keys())

    time_to_first_counter: Counter = Counter()
    hours_to_first: list[float] = []
    activated_within_24h = 0
    activated_within_7d = 0

    for uid, signed_up in signup_at.items():
        first = first_workout_at.get(uid)
        if first is None:
            time_to_first_counter["never"] += 1
            continue
        delta = first - signed_up
        if delta.total_seconds() < 0:
            delta = timedelta(0)
        bucket = _time_to_first_bucket(delta)
        time_to_first_counter[bucket] += 1
        hours_to_first.append(delta.total_seconds() / 3600)
        if delta <= timedelta(hours=24):
            activated_within_24h += 1
        if delta <= timedelta(days=7):
            activated_within_7d += 1

    onboarded_never_worked = sum(
        1
        for uid in onboarded_ids
        if workouts_per_user.get(uid, 0) == 0 and uid in signup_at
    )
    never_onboarded = max(total_users - onboarded_users, 0)

    leaks = [
        {
            "key": "signup_to_onboarding",
            "label": "Signup → onboarding",
            "entered": funnel_counts["signed_up"],
            "converted": funnel_counts["onboarded"],
            "lost": max(funnel_counts["signed_up"] - funnel_counts["onboarded"], 0),
            "conversion_rate": _pct(
                funnel_counts["onboarded"], funnel_counts["signed_up"]
            ),
        },
        {
            "key": "onboarding_to_plan",
            "label": "Onboarding → saved plan",
            "entered": funnel_counts["onboarded"],
            "converted": funnel_counts["plan_generated"],
            "lost": max(funnel_counts["onboarded"] - funnel_counts["plan_generated"], 0),
            "conversion_rate": _pct(
                funnel_counts["plan_generated"], funnel_counts["onboarded"]
            ),
        },
        {
            "key": "plan_to_first_workout",
            "label": "Saved plan → first workout",
            "entered": funnel_counts["plan_generated"],
            "converted": funnel_counts["first_workout_completed"],
            "lost": max(
                funnel_counts["plan_generated"] - funnel_counts["first_workout_completed"],
                0,
            ),
            "conversion_rate": _pct(
                funnel_counts["first_workout_completed"],
                funnel_counts["plan_generated"],
            ),
        },
        {
            "key": "first_to_second_workout",
            "label": "First workout → second workout",
            "entered": funnel_counts["first_workout_completed"],
            "converted": funnel_counts["second_workout_completed"],
            "lost": max(
                funnel_counts["first_workout_completed"]
                - funnel_counts["second_workout_completed"],
                0,
            ),
            "conversion_rate": _pct(
                funnel_counts["second_workout_completed"],
                funnel_counts["first_workout_completed"],
            ),
        },
    ]
    leaks.sort(key=lambda row: (-row["lost"], row["key"]))

    experience_users: dict[str, set[str]] = {}
    goal_users: dict[str, set[str]] = {}
    split_users: dict[str, set[str]] = {}
    planned_days_users: dict[str, set[str]] = {}
    for uid, row in onboarding_by_user.items():
        if uid not in signup_at:
            continue
        experience = row.get("experience_level")
        if isinstance(experience, str) and experience.strip():
            experience_users.setdefault(experience.strip(), set()).add(uid)
        goals = row.get("goals")
        if isinstance(goals, str):
            goals = [part.strip() for part in goals.split(",") if part.strip()]
        if isinstance(goals, list):
            for goal in goals:
                if isinstance(goal, str) and goal.strip():
                    goal_users.setdefault(goal.strip(), set()).add(uid)
        split = row.get("training_split")
        if isinstance(split, str) and split.strip():
            split_users.setdefault(split.strip(), set()).add(uid)
        days = row.get("days_per_week")
        if isinstance(days, (int, float)) and 1 <= days <= 7:
            planned_days_users.setdefault(str(int(days)), set()).add(uid)

    channel_users: dict[str, set[str]] = {}
    for profile in profiles:
        uid = str(profile.get("id") or "")
        if not uid:
            continue
        channel = _acquisition_channel(profile, referred_user_ids=referred_user_ids)
        channel_users.setdefault(channel, set()).add(uid)

    power_ids = {
        uid for uid, count in workouts_per_user.items() if count >= 10
    }
    never_ids = {
        str(profile.get("id") or "")
        for profile in profiles
        if workouts_per_user.get(str(profile.get("id") or ""), 0) == 0
    }
    power_workouts = sum(workouts_per_user.get(uid, 0) for uid in power_ids)
    total_workouts = sum(workouts_per_user.values())
    activated_counts = [
        float(workouts_per_user.get(uid, 0))
        for uid in signup_at
        if workouts_per_user.get(uid, 0) >= 1
    ]
    power_counts = [float(workouts_per_user[uid]) for uid in power_ids]

    cohort_weeks = _trend_week_starts(now)[-8:]
    cohort_activation: list[dict[str, Any]] = []
    for week_start in cohort_weeks:
        week_dt = datetime.fromisoformat(week_start).replace(tzinfo=_INSIGHTS_TZ)
        week_end = week_dt + timedelta(days=7)
        cohort_ids = [
            uid
            for uid, signed_up in signup_at.items()
            if week_dt <= signed_up.astimezone(_INSIGHTS_TZ) < week_end
        ]
        activated_fast = sum(
            1
            for uid in cohort_ids
            if (first := first_workout_at.get(uid)) is not None
            and first - signup_at[uid] <= timedelta(days=7)
        )
        cohort_activation.append(
            {
                "week_start": week_start,
                "signups": len(cohort_ids),
                "activated_within_7d": activated_fast,
                "activation_rate": _pct(activated_fast, len(cohort_ids)),
            }
        )

    return {
        "north_star": {
            "activation_rate": _pct(activated_users, total_users),
            "activated_users": activated_users,
            "total_users": total_users,
            "onboarding_rate": _pct(onboarded_users, total_users),
            "onboarded_users": onboarded_users,
            "onboarded_never_worked_out": onboarded_never_worked,
            "never_onboarded": never_onboarded,
            "median_hours_to_first_workout": _median(hours_to_first),
            "pct_first_workout_within_24h": _pct(activated_within_24h, total_users),
            "pct_first_workout_within_7d": _pct(activated_within_7d, total_users),
            "second_workout_rate": _pct(second_workout_users, activated_users),
        },
        "leaks": leaks,
        "time_to_first_workout": [
            {
                "key": key,
                "label": label,
                "count": time_to_first_counter.get(key, 0),
            }
            for key, label in _TIME_TO_FIRST_ORDER
        ],
        "activation_by_segment": {
            "experience": _segment_activation_rows(
                experience_users,
                workouts_per_user,
                order=["beginner", "intermediate", "advanced"],
            ),
            "goals": _segment_activation_rows(goal_users, workouts_per_user)[:8],
            "training_split": _segment_activation_rows(split_users, workouts_per_user)[:8],
            "planned_days": _segment_activation_rows(
                planned_days_users,
                workouts_per_user,
                order=[str(n) for n in range(1, 8)],
            ),
            "acquisition_channel": _segment_activation_rows(
                channel_users,
                workouts_per_user,
                order=["organic", "referral", "creator_code", "creator_pass"],
            ),
        },
        "power_users": {
            "count": len(power_ids),
            "share_of_users_pct": _pct(len(power_ids), total_users),
            "share_of_workouts_pct": _pct(power_workouts, total_workouts),
            "avg_workouts": round(sum(power_counts) / len(power_counts), 1)
            if power_counts
            else 0,
            "median_workouts": _median(power_counts) or 0,
            "top_goals": _top_onboarding_traits(
                power_ids, onboarding_by_user, field="goals", multi=True
            ),
            "top_splits": _top_onboarding_traits(
                power_ids, onboarding_by_user, field="training_split"
            ),
            "top_experience": _top_onboarding_traits(
                power_ids, onboarding_by_user, field="experience_level"
            ),
        },
        "never_started": {
            "count": len(never_ids),
            "onboarded_count": sum(1 for uid in never_ids if uid in onboarded_ids),
            "top_goals": _top_onboarding_traits(
                never_ids, onboarding_by_user, field="goals", multi=True
            ),
            "top_experience": _top_onboarding_traits(
                never_ids, onboarding_by_user, field="experience_level"
            ),
        },
        "cohort_activation": cohort_activation,
        "engagement_depth": {
            "avg_workouts_per_activated_user": round(
                sum(activated_counts) / len(activated_counts), 1
            )
            if activated_counts
            else 0,
            "median_workouts_per_activated_user": _median(activated_counts) or 0,
            "workouts_from_power_users": power_workouts,
            "workouts_from_others": max(total_workouts - power_workouts, 0),
        },
    }


def _insights_local_midnight_utc(moment: datetime) -> datetime:
    local = moment.astimezone(_INSIGHTS_TZ)
    midnight = local.replace(hour=0, minute=0, second=0, microsecond=0)
    return midnight.astimezone(timezone.utc)


def _activity_window_bounds(
    range_key: str,
    *,
    now: datetime,
) -> tuple[datetime, datetime, datetime, datetime]:
    """Return (start, end, prev_start, prev_end) in UTC for the selected range."""
    day = timedelta(days=1)
    if range_key == "today":
        start = _insights_local_midnight_utc(now)
        end = now
        prev_start = start - day
        prev_end = start
        return start, end, prev_start, prev_end
    if range_key == "d7":
        start = now - 7 * day
        end = now
        prev_start = now - 14 * day
        prev_end = now - 7 * day
        return start, end, prev_start, prev_end
    if range_key == "d30":
        start = now - 30 * day
        end = now
        prev_start = now - 60 * day
        prev_end = now - 30 * day
        return start, end, prev_start, prev_end
    # all time — compare last 30d vs prior 30d for deltas
    start = datetime.min.replace(tzinfo=timezone.utc)
    end = now
    prev_start = now - 60 * day
    prev_end = now - 30 * day
    return start, end, prev_start, prev_end


def _build_activity_snapshot(
    *,
    workout_rows: list[dict[str, Any]],
    signup_times: list[datetime],
    now: datetime,
    range_key: str,
) -> dict[str, Any]:
    start, end, prev_start, prev_end = _activity_window_bounds(range_key, now=now)
    day = timedelta(days=1)

    workouts = 0
    workouts_prev = 0
    active_users: set[str] = set()
    active_users_prev: set[str] = set()
    signups = 0
    signups_prev = 0
    by_hour: Counter = Counter()
    by_day: Counter = Counter()

    day_keys: list[str] = []
    if range_key == "today":
        day_keys = [_format_insights_date_key(now.astimezone(_INSIGHTS_TZ).date())]
    elif range_key in {"d7", "d30"}:
        span = 7 if range_key == "d7" else 30
        local_today = now.astimezone(_INSIGHTS_TZ).date()
        for offset in range(span - 1, -1, -1):
            day_date = local_today - timedelta(days=offset)
            day_keys.append(_format_insights_date_key(day_date))

    for row in workout_rows:
        uid = str(row.get("user_id") or "")
        moment = _parse_dt(row.get("completed_at")) or _parse_dt(row.get("created_at"))
        if moment is None:
            continue
        local = moment.astimezone(_INSIGHTS_TZ)
        if start <= moment < end:
            workouts += 1
            by_hour[local.hour] += 1
            by_day[_format_insights_date_key(local.date())] += 1
            if uid:
                active_users.add(uid)
        elif prev_start <= moment < prev_end:
            workouts_prev += 1
            if uid:
                active_users_prev.add(uid)

    for moment in signup_times:
        if start <= moment < end:
            signups += 1
        elif prev_start <= moment < prev_end:
            signups_prev += 1

    by_day_rows = [
        {
            "key": key,
            "label": _format_insights_day_label(key),
            "count": by_day.get(key, 0),
        }
        for key in day_keys
    ]

    return {
        "workouts": workouts,
        "workouts_prev_period": workouts_prev,
        "active_users": len(active_users),
        "active_users_prev_period": len(active_users_prev),
        "signups": signups,
        "signups_prev_period": signups_prev,
        "by_hour": [
            {"key": f"{hour:02d}", "count": by_hour.get(hour, 0)} for hour in range(24)
        ],
        "by_day": by_day_rows,
    }


def _format_insights_date_key(day: Any) -> str:
    if hasattr(day, "year"):
        return f"{day.year:04d}-{day.month:02d}-{day.day:02d}"
    return str(day)


def _format_insights_day_label(key: str) -> str:
    try:
        parsed = datetime.fromisoformat(f"{key}T12:00:00").replace(tzinfo=_INSIGHTS_TZ)
    except ValueError:
        return key
    return parsed.strftime("%b %d")


def _label_for_trait(
    dimension: str,
    key: str,
) -> str:
    labels = {
        "goal": {
            "build_muscle": "Build muscle",
            "lose_fat": "Lose fat",
            "get_stronger": "Get stronger",
            "improve_cardio": "Improve cardio",
            "stay_active": "Stay active",
            "athletic_performance": "Athletic performance",
        },
        "experience": {
            "beginner": "Beginner",
            "intermediate": "Intermediate",
            "advanced": "Advanced",
        },
        "training_split": {
            "ppl": "Push / Pull / Legs",
            "upper_lower": "Upper / Lower",
            "bro_split": "Bro split",
            "full_body": "Full body",
            "five_three_one": "5/3/1",
            "arnold_split": "Arnold split",
            "custom": "Custom",
        },
        "acquisition_channel": {
            "organic": "Organic",
            "referral": "Referral",
            "creator_code": "Creator code",
            "creator_pass": "Creator pass",
        },
    }
    if dimension == "planned_days":
        return f"{key} days / week"
    return labels.get(dimension, {}).get(key, key.replace("_", " ").title())


def _build_icp_profile(
    *,
    profiles: list[dict[str, Any]],
    onboarding_rows: list[dict[str, Any]],
    workouts_per_user: Counter,
    referred_user_ids: set[str],
    activation_intel: dict[str, Any],
    total_users: int,
    total_workouts: int,
) -> dict[str, Any]:
    onboarding_by_user: dict[str, dict[str, Any]] = {
        str(row.get("user_id") or ""): row
        for row in onboarding_rows
        if row.get("user_id")
    }
    power_ids = {
        uid for uid, count in workouts_per_user.items() if count >= 10
    }
    activated_ids = {
        uid for uid, count in workouts_per_user.items() if count >= 1
    }
    power_workouts = sum(workouts_per_user.get(uid, 0) for uid in power_ids)

    top_goal = _top_onboarding_traits(
        power_ids, onboarding_by_user, field="goals", multi=True, limit=1
    )
    top_exp = _top_onboarding_traits(
        power_ids, onboarding_by_user, field="experience_level", limit=1
    )
    top_split = _top_onboarding_traits(
        power_ids, onboarding_by_user, field="training_split", limit=1
    )
    top_days = _top_onboarding_traits(
        power_ids, onboarding_by_user, field="days_per_week", limit=1
    )

    channel_counter: Counter = Counter()
    for profile in profiles:
        uid = str(profile.get("id") or "")
        if uid in power_ids:
            channel_counter[
                _acquisition_channel(profile, referred_user_ids=referred_user_ids)
            ] += 1

    best_segments: list[dict[str, Any]] = []
    segment_sources = [
        ("goal", activation_intel.get("activation_by_segment", {}).get("goals") or []),
        (
            "experience",
            activation_intel.get("activation_by_segment", {}).get("experience") or [],
        ),
        (
            "acquisition_channel",
            activation_intel.get("activation_by_segment", {}).get("acquisition_channel")
            or [],
        ),
    ]
    for dimension, rows in segment_sources:
        for row in rows[:3]:
            if row.get("users", 0) < 50:
                continue
            best_segments.append(
                {
                    "dimension": dimension,
                    "key": row["key"],
                    "label": _label_for_trait(dimension, row["key"]),
                    "activation_rate": row["activation_rate"],
                    "users": row["users"],
                }
            )
    best_segments.sort(
        key=lambda row: (-row["activation_rate"], -row["users"], row["key"])
    )
    best_segments = best_segments[:5]

    goal_key = top_goal[0]["key"] if top_goal else None
    exp_key = top_exp[0]["key"] if top_exp else None
    split_key = top_split[0]["key"] if top_split else None
    days_key = top_days[0]["key"] if top_days else None

    headline_parts = [
        _label_for_trait("experience", exp_key) if exp_key else None,
        f"aiming to {_label_for_trait('goal', goal_key).lower()}" if goal_key else None,
        f"on {_label_for_trait('training_split', split_key)}" if split_key else None,
        f"{days_key} days/week" if days_key else None,
    ]
    headline = ", ".join(part for part in headline_parts if part) or "Power users (10+ workouts)"

    power_counts = [float(workouts_per_user[uid]) for uid in power_ids]
    optimize_for = [
        f"Activation north star is {_pct(len(activated_ids), total_users)}% — design onboarding for first workout, not signup volume.",
        f"Power users are {_pct(len(power_ids), total_users)}% of users but log {_pct(power_workouts, total_workouts)}% of workouts.",
    ]
    if best_segments:
        best = best_segments[0]
        optimize_for.append(
            f"Highest activation: {best['label']} at {best['activation_rate']}% ({best['users']} users)"
        )
    leaks = activation_intel.get("leaks") or []
    if leaks:
        optimize_for.append(
            f"Biggest leak: {leaks[0]['label']} — {leaks[0]['lost']} users lost."
        )

    return {
        "headline": headline,
        "sample_size": len(power_ids),
        "share_of_users_pct": _pct(len(power_ids), total_users),
        "share_of_workouts_pct": _pct(power_workouts, total_workouts),
        "avg_workouts": round(sum(power_counts) / len(power_counts), 1)
        if power_counts
        else 0,
        "top_goals": _top_onboarding_traits(
            power_ids, onboarding_by_user, field="goals", multi=True
        ),
        "top_experience": _top_onboarding_traits(
            power_ids, onboarding_by_user, field="experience_level"
        ),
        "top_splits": _top_onboarding_traits(
            power_ids, onboarding_by_user, field="training_split"
        ),
        "top_planned_days": _top_onboarding_traits(
            power_ids, onboarding_by_user, field="days_per_week"
        ),
        "top_channels": [
            {"key": key, "count": count}
            for key, count in channel_counter.most_common(5)
        ],
        "best_activation_segments": best_segments,
        "not_icp": activation_intel.get("never_started") or {},
        "optimize_for": optimize_for[:4],
    }


def build_audience_insights(
    rows: dict[str, list[dict[str, Any]]],
    *,
    now: Optional[datetime] = None,
) -> dict[str, Any]:
    now = now or datetime.now(timezone.utc)

    profiles = rows.get("profiles") or []
    onboarding_rows = rows.get("onboarding") or []
    workout_rows = rows.get("workouts") or []
    rc_rows = rows.get("revenuecat") or []
    sub_rows = rows.get("subscriptions") or []
    saved_workout_rows = rows.get("saved_workouts") or []
    referral_rows = rows.get("referrals") or []

    users_with_saved_plan: set[str] = {
        str(row.get("user_id") or "")
        for row in saved_workout_rows
        if row.get("user_id")
    }
    referred_user_ids: set[str] = {
        str(row.get("referred_id") or "")
        for row in referral_rows
        if row.get("referred_id")
    }
    referral_code_counter: Counter = Counter(
        str(row.get("code") or "").strip()
        for row in referral_rows
        if str(row.get("code") or "").strip()
    )
    creator_code_counter: Counter = Counter(
        str(profile.get("creator_code_trial_code") or "").strip()
        for profile in profiles
        if str(profile.get("creator_code_trial_code") or "").strip()
    )
    creator_pass_counter: Counter = Counter(
        str(profile.get("creator_pass_code") or "").strip()
        for profile in profiles
        if str(profile.get("creator_pass_code") or "").strip()
    )
    acquisition_channel_counter: Counter = Counter()

    # ── Signups ──────────────────────────────────────────────────────
    signup_times = [
        moment
        for profile in profiles
        if (moment := _parse_dt(profile.get("created_at"))) is not None
    ]
    day = timedelta(days=1)
    new_7d = _count_in_window(signup_times, start=now - 7 * day, end=now)
    new_prev_7d = _count_in_window(
        signup_times, start=now - 14 * day, end=now - 7 * day
    )
    new_30d = _count_in_window(signup_times, start=now - 30 * day, end=now)
    new_prev_30d = _count_in_window(
        signup_times, start=now - 60 * day, end=now - 30 * day
    )

    # ── Workouts ─────────────────────────────────────────────────────
    workout_times: list[datetime] = []
    workouts_per_user: Counter = Counter()
    active_7d_users: set[str] = set()
    active_30d_users: set[str] = set()
    prev_active_7d_users: set[str] = set()
    dow_counter: Counter = Counter()
    hour_counter: Counter = Counter()

    for row in workout_rows:
        uid = str(row.get("user_id") or "")
        moment = _parse_dt(row.get("completed_at")) or _parse_dt(
            row.get("created_at")
        )
        if uid:
            workouts_per_user[uid] += 1
        if moment is None:
            continue
        workout_times.append(moment)
        local = moment.astimezone(_INSIGHTS_TZ)
        dow_counter[_DOW_LABELS[local.weekday()]] += 1
        hour_counter[local.hour] += 1
        if uid:
            if now - 7 * day <= moment < now:
                active_7d_users.add(uid)
            if now - 30 * day <= moment < now:
                active_30d_users.add(uid)
            if now - 14 * day <= moment < now - 7 * day:
                prev_active_7d_users.add(uid)

    workouts_7d = _count_in_window(workout_times, start=now - 7 * day, end=now)
    workouts_prev_7d = _count_in_window(
        workout_times, start=now - 14 * day, end=now - 7 * day
    )

    # ── Engagement tiers ─────────────────────────────────────────────
    tier_counter: Counter = Counter()
    for profile in profiles:
        uid = str(profile.get("id") or "")
        tier_counter[_engagement_tier(workouts_per_user.get(uid, 0))] += 1
    activated_users = sum(
        count for tier, count in tier_counter.items() if tier != "never_started"
    )

    # ── Demographics (onboarding) ────────────────────────────────────
    profile_ids = {str(p.get("id") or "") for p in profiles}
    goals_counter: Counter = Counter()
    experience_counter: Counter = Counter()
    split_counter: Counter = Counter()
    days_counter: Counter = Counter()
    sex_counter: Counter = Counter()
    age_counter: Counter = Counter()
    onboarded_users = 0

    for row in onboarding_rows:
        uid = str(row.get("user_id") or "")
        if uid and profile_ids and uid not in profile_ids:
            continue
        onboarded_users += 1
        goals = row.get("goals")
        if isinstance(goals, str):
            goals = [part.strip() for part in goals.split(",") if part.strip()]
        if isinstance(goals, list):
            for goal in goals:
                if isinstance(goal, str) and goal.strip():
                    goals_counter[goal.strip()] += 1
        experience = row.get("experience_level")
        if isinstance(experience, str) and experience.strip():
            experience_counter[experience.strip()] += 1
        split = row.get("training_split")
        if isinstance(split, str) and split.strip():
            split_counter[split.strip()] += 1
        days = row.get("days_per_week")
        if isinstance(days, (int, float)) and 1 <= days <= 7:
            days_counter[str(int(days))] += 1
        sex = row.get("sex")
        if isinstance(sex, str) and sex.strip():
            sex_counter[sex.strip()] += 1
        bracket = _age_bracket(row.get("age"))
        if bracket is not None:
            age_counter[bracket] += 1

    # ── Subscription mix ─────────────────────────────────────────────
    rc_by_user = {
        str(row.get("supabase_user_id") or ""): row.get("subscription_status")
        for row in rc_rows
        if row.get("supabase_user_id")
    }
    sub_by_user: dict[str, tuple[datetime, Any]] = {}
    for row in sub_rows:
        uid = str(row.get("user_id") or "")
        if not uid:
            continue
        updated = _parse_dt(row.get("updated_at")) or datetime.min.replace(
            tzinfo=timezone.utc
        )
        current = sub_by_user.get(uid)
        if current is None or updated > current[0]:
            sub_by_user[uid] = (updated, row.get("status"))

    subscription_counter: Counter = Counter()
    for profile in profiles:
        uid = str(profile.get("id") or "")
        sub_entry = sub_by_user.get(uid)
        subscription_counter[
            _resolve_subscription_status(
                profile,
                sub_entry[1] if sub_entry else None,
                rc_by_user.get(uid),
            )
        ] += 1
    paying_users = subscription_counter.get("active", 0)
    trialing_users = subscription_counter.get("trialing", 0)

    second_workout_users = sum(
        1 for count in workouts_per_user.values() if count >= 2
    )
    plan_generated_users = sum(
        1
        for profile in profiles
        if str(profile.get("id") or "") in users_with_saved_plan
    )
    trial_started_users = sum(
        1
        for profile in profiles
        if (
            str(profile.get("id") or "")
            in {
                uid
                for uid, entry in sub_by_user.items()
                if str(entry[1] or "").strip().lower() == "trialing"
            }
            or profile.get("creator_code_trial_code")
            or profile.get("creator_pass_redeemed_at")
        )
    )

    for profile in profiles:
        acquisition_channel_counter[
            _acquisition_channel(profile, referred_user_ids=referred_user_ids)
        ] += 1

    total_users = len(profiles)
    funnel_counts = {
        "signed_up": total_users,
        "onboarded": onboarded_users,
        "plan_generated": plan_generated_users,
        "trial_started": trial_started_users,
        "first_workout_completed": activated_users,
        "second_workout_completed": second_workout_users,
        "paid_conversion": paying_users,
    }
    activation_funnel: list[dict[str, Any]] = []
    previous_count = total_users
    for step_key, step_label in _FUNNEL_STEPS:
        count = funnel_counts[step_key]
        activation_funnel.append(
            _funnel_step(
                step=step_key,
                label=step_label,
                count=count,
                start_count=total_users,
                previous_count=previous_count,
            )
        )
        previous_count = count

    attributed_users = total_users - acquisition_channel_counter.get("organic", 0)

    activation_intel = _build_activation_intel(
        profiles=profiles,
        onboarding_rows=onboarding_rows,
        workouts_per_user=workouts_per_user,
        workout_rows=workout_rows,
        users_with_saved_plan=users_with_saved_plan,
        referred_user_ids=referred_user_ids,
        total_users=total_users,
        onboarded_users=onboarded_users,
        activated_users=activated_users,
        second_workout_users=second_workout_users,
        plan_generated_users=plan_generated_users,
        funnel_counts=funnel_counts,
        now=now,
    )

    activity = {
        "today": _build_activity_snapshot(
            workout_rows=workout_rows,
            signup_times=signup_times,
            now=now,
            range_key="today",
        ),
        "d7": _build_activity_snapshot(
            workout_rows=workout_rows,
            signup_times=signup_times,
            now=now,
            range_key="d7",
        ),
        "d30": _build_activity_snapshot(
            workout_rows=workout_rows,
            signup_times=signup_times,
            now=now,
            range_key="d30",
        ),
        "all": _build_activity_snapshot(
            workout_rows=workout_rows,
            signup_times=signup_times,
            now=now,
            range_key="all",
        ),
    }

    icp = _build_icp_profile(
        profiles=profiles,
        onboarding_rows=onboarding_rows,
        workouts_per_user=workouts_per_user,
        referred_user_ids=referred_user_ids,
        activation_intel=activation_intel,
        total_users=total_users,
        total_workouts=len(workout_rows),
    )

    return {
        "available": True,
        "generated_at": now.isoformat(),
        "totals": {
            "total_users": total_users,
            "new_users_7d": new_7d,
            "new_users_prev_7d": new_prev_7d,
            "new_users_30d": new_30d,
            "new_users_prev_30d": new_prev_30d,
            "onboarded_users": onboarded_users,
            "activated_users": activated_users,
            "active_users_7d": len(active_7d_users),
            "active_users_prev_7d": len(prev_active_7d_users),
            "active_users_30d": len(active_30d_users),
            "paying_users": paying_users,
            "trialing_users": trialing_users,
            "total_workouts": len(workout_rows),
            "workouts_7d": workouts_7d,
            "workouts_prev_7d": workouts_prev_7d,
        },
        "signups_by_week": _weekly_series(signup_times, now),
        "workouts_by_week": _weekly_series(workout_times, now),
        "engagement_tiers": _distribution(
            tier_counter,
            order=[key for key, _low, _high in _ENGAGEMENT_TIERS],
        ),
        "subscription_mix": _distribution(subscription_counter),
        "goals": _distribution(goals_counter),
        "experience_levels": _distribution(
            experience_counter,
            order=["beginner", "intermediate", "advanced"],
        ),
        "training_splits": _distribution(split_counter),
        "days_per_week": _distribution(
            days_counter, order=[str(n) for n in range(1, 8)]
        ),
        "sex": _distribution(sex_counter),
        "age_brackets": _distribution(
            age_counter, order=[label for label, _lo, _hi in _AGE_BRACKETS]
        ),
        "workouts_by_day": _distribution(dow_counter, order=_DOW_LABELS),
        "workouts_by_hour": [
            {"key": f"{hour:02d}", "count": hour_counter.get(hour, 0)}
            for hour in range(24)
        ],
        "timezone_label": "ET",
        "activation_funnel": activation_funnel,
        "acquisition": {
            "attributed_users": attributed_users,
            "unattributed_users": acquisition_channel_counter.get("organic", 0),
            "channels": _distribution(acquisition_channel_counter),
            "referral_codes": _distribution(referral_code_counter)[:12],
            "creator_code_trials": _distribution(creator_code_counter)[:12],
            "creator_passes": _distribution(creator_pass_counter)[:12],
        },
        "activation_intel": activation_intel,
        "activity": activity,
        "icp": icp,
    }


# ── Entry point with cache ───────────────────────────────────────────────


def get_audience_insights(*, force_refresh: bool = False) -> dict[str, Any]:
    """Aggregate (or serve the ≤5-minute-old cached copy of) audience insights.

    The fetch walks several full tables, so the cache keeps tab switches and
    page reloads snappy without hammering Supabase.
    """
    with _cache_lock:
        cached = _cache["payload"]
        fresh = time.monotonic() - _cache["at"] < _CACHE_TTL_SECONDS
        if cached is not None and fresh and not force_refresh:
            return cached

    rows = fetch_audience_rows(get_supabase())
    payload = build_audience_insights(rows)

    with _cache_lock:
        _cache["payload"] = payload
        _cache["at"] = time.monotonic()
    return payload
