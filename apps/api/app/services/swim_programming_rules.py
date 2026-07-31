"""PRD programming rules for the swim vertical — pure, no I/O.

One source of truth for the rules the template builder uses today and a future
swim LLM will be graded against:

* 10–15 % weekly volume progression on build weeks; 3 build weeks on, 1 deload.
* Session mix is chosen by sessions/week.
* Warm-up is 200–500 in the session's unit, scaled to session length.
* Drills are gated by the equipment the client actually owns.
* A CSS (Critical Swim Speed) test lands in week 1 when the client has no
  recent 200/400 times — skipped entirely for true learn-to-swim clients.
* Race goals taper; non-race goals keep building.
* One optional strength session per week when the client opts in.

Nothing here touches the lift program engines.
"""

from __future__ import annotations

from typing import Any, Dict, List, Mapping, Optional, Sequence

# ── Volume ────────────────────────────────────────────────────────────────

#: Sustainable pace by ability, in distance-units per minute of session time.
#: Used to turn "45 minutes, 3x/week" into a defensible weekly volume.
WORK_RATE_PER_MIN: Dict[str, int] = {
    "learn_to_swim": 12,
    "beginner": 22,
    "intermediate": 32,
    "advanced": 40,
}

#: Build-week progression. The PRD calls for 10–15 %; we sit mid-range so a
#: rounded-to-25 distance never overshoots the ceiling.
BUILD_WEEK_PROGRESSION = 0.12
#: Deload weeks drop to this fraction of the preceding build week.
DELOAD_FRACTION = 0.65
#: 3 build weeks on, 1 deload — the 4th week of every block deloads.
BLOCK_LENGTH_WEEKS = 4
DELOAD_WEEK_IN_BLOCK = 4

#: Race weeks taper harder than a deload.
TAPER_FRACTION = 0.5

MIN_WARMUP = 200
MAX_WARMUP = 500

DEFAULT_UNIT = "yd"
DEFAULT_POOL_LENGTH = 25


def ability_level(intake: Mapping[str, Any]) -> str:
    """Normalised ability bucket. Unknown values fall back to beginner."""
    raw = str(intake.get("ability") or intake.get("level") or "").strip().lower()
    if raw in WORK_RATE_PER_MIN:
        return raw
    if raw in ("nonswimmer", "non_swimmer", "learn", "cannot_swim"):
        return "learn_to_swim"
    if raw in ("novice", "new"):
        return "beginner"
    if raw in ("experienced", "competitive", "masters"):
        return "advanced"
    return "beginner"


def is_learn_to_swim(intake: Mapping[str, Any]) -> bool:
    return ability_level(intake) == "learn_to_swim"


def sessions_per_week(intake: Mapping[str, Any]) -> int:
    try:
        n = int(intake.get("sessions_per_week") or 3)
    except (TypeError, ValueError):
        n = 3
    return max(1, min(6, n))


def session_minutes(intake: Mapping[str, Any]) -> int:
    try:
        n = int(intake.get("session_minutes") or 45)
    except (TypeError, ValueError):
        n = 45
    return max(20, min(120, n))


def unit(intake: Mapping[str, Any]) -> str:
    return "m" if str(intake.get("unit") or "").strip().lower() in ("m", "meters", "metric") else DEFAULT_UNIT


def pool_length(intake: Mapping[str, Any]) -> int:
    try:
        n = int(intake.get("pool_length") or DEFAULT_POOL_LENGTH)
    except (TypeError, ValueError):
        n = DEFAULT_POOL_LENGTH
    return n if n > 0 else DEFAULT_POOL_LENGTH


def round_distance(value: float) -> int:
    """Distances are prescribed in multiples of 25 so they fit real pools."""
    return max(25, int(round(value / 25.0)) * 25)


def base_session_distance(intake: Mapping[str, Any]) -> int:
    """Week-1 distance for a typical session, from ability × session length."""
    rate = WORK_RATE_PER_MIN[ability_level(intake)]
    # ~15 % of the clock goes to rest intervals and wall time.
    return round_distance(session_minutes(intake) * rate * 0.85)


def week_volume_multiplier(week_in_block: int, *, taper: bool = False) -> float:
    """Volume multiplier for a week, relative to the block's week 1.

    Weeks 1–3 build at :data:`BUILD_WEEK_PROGRESSION`; week 4 deloads (or tapers
    when a race closes the block).
    """
    if week_in_block >= DELOAD_WEEK_IN_BLOCK:
        peak = (1 + BUILD_WEEK_PROGRESSION) ** (DELOAD_WEEK_IN_BLOCK - 2)
        return peak * (TAPER_FRACTION if taper else DELOAD_FRACTION)
    return (1 + BUILD_WEEK_PROGRESSION) ** (week_in_block - 1)


def is_deload_week(week_in_block: int) -> bool:
    return week_in_block >= DELOAD_WEEK_IN_BLOCK


def warmup_distance(total_distance: int) -> int:
    """Warm-up is 200–500, roughly a fifth of the session."""
    return round_distance(min(MAX_WARMUP, max(MIN_WARMUP, total_distance * 0.2)))


# ── Session mix ───────────────────────────────────────────────────────────

#: Session focus rotation by sessions/week. Ordered hardest-first inside the
#: week so the client's freshest days carry the quality work.
SESSION_MIX: Dict[int, List[str]] = {
    1: ["aerobic"],
    2: ["technique_aerobic", "threshold"],
    3: ["technique_aerobic", "threshold", "endurance"],
    4: ["technique_aerobic", "threshold", "speed", "endurance"],
    5: ["technique_aerobic", "threshold", "speed", "endurance", "recovery"],
    6: ["technique_aerobic", "threshold", "speed", "endurance", "recovery", "aerobic"],
}

SESSION_TITLES: Dict[str, str] = {
    "aerobic": "Aerobic base",
    "technique_aerobic": "Technique + aerobic base",
    "threshold": "Threshold",
    "endurance": "Endurance",
    "speed": "Speed + turnover",
    "recovery": "Recovery + technique",
    "css_test": "CSS test",
    "strength": "Dryland strength",
}

#: Share of the session's total distance that the main set carries.
MAIN_SET_SHARE: Dict[str, float] = {
    "aerobic": 0.55,
    "technique_aerobic": 0.40,
    "threshold": 0.50,
    "endurance": 0.60,
    "speed": 0.40,
    "recovery": 0.40,
    "css_test": 0.45,
}


def session_focuses(intake: Mapping[str, Any]) -> List[str]:
    """Ordered session focuses for one week."""
    return list(SESSION_MIX[sessions_per_week(intake)])


# ── CSS test ──────────────────────────────────────────────────────────────


def has_recent_times(intake: Mapping[str, Any]) -> bool:
    """True when the client already gave us times we can pace from."""
    times = intake.get("times")
    if isinstance(times, Mapping):
        return any(str(v or "").strip() for v in times.values())
    for key in ("time_100", "time_200", "time_400", "css_pace"):
        if str(intake.get(key) or "").strip():
            return True
    return False


def needs_css_test(intake: Mapping[str, Any]) -> bool:
    """CSS test in week 1 when we have no times — never for learn-to-swim."""
    if is_learn_to_swim(intake):
        return False
    return not has_recent_times(intake)


def css_test_distances(intake: Mapping[str, Any]) -> tuple[int, int]:
    """(short, long) time-trial distances, scaled to ability and session length.

    Standard CSS is 200 + 400. Shorter sessions or weaker swimmers test 100 + 200
    so the trial still fits inside the session with a real warm-up.
    """
    if ability_level(intake) == "beginner" or session_minutes(intake) < 40:
        return (100, 200)
    return (200, 400)


# ── Equipment-gated drills ────────────────────────────────────────────────

#: drill name -> (equipment required, why it's prescribed)
DRILL_LIBRARY: Dict[str, tuple[Optional[str], str]] = {
    "Catch-up drill": (None, "Forces a full extension and a patient front quadrant."),
    "Single-arm free": (None, "Isolates the catch so one side can't hide behind the other."),
    "6-3-6": (None, "Builds a stable side-lying body position and rotation."),
    "Scull #1 (front)": (None, "Teaches feel for the water at the front of the stroke."),
    "Fingertip drag": (None, "Grooves a high elbow recovery without extra equipment."),
    "Kick on side": ("kickboard", "Separates kick mechanics from stroke timing."),
    "Vertical kick": (None, "Builds ankle flexibility and a compact, fast kick."),
    "Pull with buoy": ("pull_buoy", "Removes the legs so the pull carries the whole stroke."),
    "Paddle catch work": ("paddles", "Amplifies feedback on catch angle — small sets only."),
    "Fin speed kick": ("fins", "Lets the client feel a faster tempo than they can hold unaided."),
    "Snorkel balance": ("snorkel", "Removes breathing so body position is the only variable."),
}


def owned_equipment(intake: Mapping[str, Any]) -> List[str]:
    raw = intake.get("equipment")
    if isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, Sequence):
        return []
    return [str(item).strip().lower() for item in raw if str(item or "").strip()]


def available_drills(intake: Mapping[str, Any]) -> List[tuple[str, str]]:
    """(drill, rationale) pairs the client can actually do, equipment-gated."""
    owned = set(owned_equipment(intake))
    out: List[tuple[str, str]] = []
    for name, (requires, rationale) in DRILL_LIBRARY.items():
        if requires is None or requires in owned:
            out.append((name, rationale))
    return out


# ── Race / taper ──────────────────────────────────────────────────────────


def race_week(intake: Mapping[str, Any]) -> Optional[int]:
    """Program week the client's race falls in, when they gave us one."""
    raw = intake.get("race_week") or intake.get("weeks_to_race")
    try:
        week = int(raw)
    except (TypeError, ValueError):
        return None
    return week if week > 0 else None


def should_taper(intake: Mapping[str, Any], week_number: int) -> bool:
    target = race_week(intake)
    return target is not None and week_number >= target


def wants_strength(intake: Mapping[str, Any]) -> bool:
    """Opt-in single dryland session per week."""
    value = intake.get("strength_opt_in")
    if isinstance(value, bool):
        return value
    return str(value or "").strip().lower() in ("yes", "true", "1", "on")
