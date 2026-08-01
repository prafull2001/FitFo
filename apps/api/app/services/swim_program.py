"""Swim program schema, type guards and the template-authored block builder.

Swim sessions live inside the existing ``weeks[].workouts[]`` array so week
lock/reveal, calendar scheduling and completion plumbing keep working unchanged.
A swim workout is marked with ``kind: "swim"``, carries its content under
``swim``, and keeps ``exercises`` as an ALWAYS-EMPTY list — every lift consumer
already treats a workout with no exercises as a rest day and skips it, so an
unguarded lift code path meeting a swim week does nothing instead of crashing.

    {
      "day": 1,
      "name": "Aerobic base + catch technique",
      "kind": "swim",
      "exercises": [],
      "swim": {
        "version": 1,
        "unit": "yd",
        "pool_length": 25,
        "environment": "pool",
        "total_distance": 2200,
        "estimated_minutes": 60,
        "target_rpe": 6,
        "blocks": [{"kind": "warmup", "label": "Warm-up",
                    "text": "400 easy free, breathe every 3",
                    "distance": 400, "rationale": "..."}],
        "rationale": "..."
      }
    }

See docs/swim-vertical.md. Lift programs never reach this module.
"""

from __future__ import annotations

from typing import Any, Dict, List, Mapping, Optional, Sequence

from app.services import swim_programming_rules as rules

SPORT_SWIM = "swim"
SPORT_LIFT = "lift"
WORKOUT_KIND_SWIM = "swim"
SWIM_SCHEMA_VERSION = 1

WEEK_STATUS_GENERATED = "generated"
WEEK_STATUS_LOCKED = "locked"

BLOCK_KINDS = (
    "warmup",
    "drill",
    "main",
    "pull",
    "kick",
    "swim",
    "cooldown",
    "strength",
    "test",
)

#: Programs reveal one week at a time; a block is four weeks long.
BLOCK_LENGTH_WEEKS = rules.BLOCK_LENGTH_WEEKS


def _session_environment(intake: Mapping[str, Any]) -> str:
    """Primary environment for a generated session. Both → pool."""
    raw = intake.get("environment")
    if isinstance(raw, (list, tuple)):
        values = [str(v).strip().lower() for v in raw if str(v or "").strip()]
        if values and all(v == "open_water" for v in values):
            return "open_water"
        return "pool"
    return "open_water" if str(raw or "").lower() == "open_water" else "pool"


# ── Type guards ───────────────────────────────────────────────────────────


def normalize_sport(value: Any) -> str:
    """Vertical for a coach/program row value. Anything unknown means lift."""
    return SPORT_SWIM if str(value or "").strip().lower() == SPORT_SWIM else SPORT_LIFT


def is_swim_program(program: Optional[Mapping[str, Any]]) -> bool:
    """True only for programs explicitly marked as swim.

    Missing/NULL ``sport`` is lift, so every pre-existing program keeps its
    current behaviour.
    """
    if not isinstance(program, Mapping):
        return False
    if normalize_sport(program.get("sport")) == SPORT_SWIM:
        return True
    meta = program.get("metadata")
    if isinstance(meta, Mapping):
        return normalize_sport(meta.get("sport")) == SPORT_SWIM
    return False


def is_swim_coach(coach: Optional[Mapping[str, Any]]) -> bool:
    return isinstance(coach, Mapping) and normalize_sport(coach.get("sport")) == SPORT_SWIM


def is_swim_workout(workout: Optional[Mapping[str, Any]]) -> bool:
    if not isinstance(workout, Mapping):
        return False
    if str(workout.get("kind") or "").strip().lower() == WORKOUT_KIND_SWIM:
        return True
    return isinstance(workout.get("swim"), Mapping)


def swim_payload(workout: Optional[Mapping[str, Any]]) -> Optional[Dict[str, Any]]:
    """The ``swim`` block of a workout, or None when it isn't a swim session."""
    if not is_swim_workout(workout):
        return None
    payload = workout.get("swim")  # type: ignore[union-attr]
    return dict(payload) if isinstance(payload, Mapping) else None


def swim_sessions_for_week(week: Optional[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    if not isinstance(week, Mapping):
        return []
    return [dict(w) for w in (week.get("workouts") or []) if is_swim_workout(w)]


# ── Normalisation / validation ────────────────────────────────────────────


def _clean_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def normalize_swim_block(block: Mapping[str, Any]) -> Dict[str, Any]:
    kind = str(block.get("kind") or "main").strip().lower()
    out: Dict[str, Any] = {
        "kind": kind if kind in BLOCK_KINDS else "main",
        "label": str(block.get("label") or "").strip() or "Set",
        "text": str(block.get("text") or "").strip(),
    }
    distance = _clean_int(block.get("distance"))
    if distance is not None and distance > 0:
        out["distance"] = distance
    rationale = str(block.get("rationale") or "").strip()
    if rationale:
        out["rationale"] = rationale
    return out


def normalize_swim_session(workout: Mapping[str, Any]) -> Dict[str, Any]:
    """Coerce a swim workout into the persisted shape, exercises[] included."""
    payload = workout.get("swim") if isinstance(workout.get("swim"), Mapping) else {}
    blocks = [
        normalize_swim_block(b)
        for b in (payload.get("blocks") or [])
        if isinstance(b, Mapping)
    ]
    blocks = [b for b in blocks if b["text"]]

    swim: Dict[str, Any] = {
        "version": _clean_int(payload.get("version"), SWIM_SCHEMA_VERSION),
        "unit": "m" if str(payload.get("unit") or "").lower() == "m" else "yd",
        "pool_length": _clean_int(payload.get("pool_length"), rules.DEFAULT_POOL_LENGTH),
        "environment": (
            "open_water"
            if str(payload.get("environment") or "").lower() == "open_water"
            else "pool"
        ),
        "blocks": blocks,
    }
    total = _clean_int(payload.get("total_distance"))
    swim["total_distance"] = total if total and total > 0 else sum(
        b.get("distance", 0) for b in blocks
    )
    minutes = _clean_int(payload.get("estimated_minutes"))
    if minutes and minutes > 0:
        swim["estimated_minutes"] = minutes
    target_rpe = payload.get("target_rpe")
    try:
        if target_rpe is not None:
            swim["target_rpe"] = max(1.0, min(10.0, float(target_rpe)))
    except (TypeError, ValueError):
        pass
    rationale = str(payload.get("rationale") or "").strip()
    if rationale:
        swim["rationale"] = rationale

    return {
        "day": _clean_int(workout.get("day"), 1),
        "name": str(workout.get("name") or "Swim session").strip(),
        "kind": WORKOUT_KIND_SWIM,
        # Always empty: lift parsers read this and correctly see "no exercises".
        "exercises": [],
        "swim": swim,
    }


class SwimWeekValidationError(ValueError):
    """Raised when a generated swim week can't be trusted to render."""


def validate_swim_week(week: Mapping[str, Any]) -> Dict[str, Any]:
    """Validate + normalise one swim week. Raises on structural problems.

    This is the gate a future swim LLM writes through: keep it, swap the
    builder, and the renderer/logger/reveal mechanics need no change.
    """
    if not isinstance(week, Mapping):
        raise SwimWeekValidationError("week must be a mapping")
    number = _clean_int(week.get("week"))
    if not number or number < 1:
        raise SwimWeekValidationError("week must carry a positive 'week' number")

    status = str(week.get("status") or WEEK_STATUS_GENERATED).strip().lower()
    if status not in (WEEK_STATUS_GENERATED, WEEK_STATUS_LOCKED):
        status = WEEK_STATUS_GENERATED

    raw_workouts = week.get("workouts") or []
    if not isinstance(raw_workouts, Sequence) or isinstance(raw_workouts, (str, bytes)):
        raise SwimWeekValidationError(f"week {number}: workouts must be a list")

    workouts: List[Dict[str, Any]] = []
    for raw in raw_workouts:
        if not isinstance(raw, Mapping):
            raise SwimWeekValidationError(f"week {number}: workout must be a mapping")
        if not is_swim_workout(raw):
            raise SwimWeekValidationError(
                f"week {number}: non-swim workout in a swim week"
            )
        session = normalize_swim_session(raw)
        if not session["swim"]["blocks"]:
            raise SwimWeekValidationError(
                f"week {number} day {session['day']}: session has no blocks"
            )
        workouts.append(session)

    if status == WEEK_STATUS_GENERATED and not workouts:
        raise SwimWeekValidationError(f"week {number}: generated week has no sessions")

    out: Dict[str, Any] = {
        "week": number,
        "status": status,
        "workouts": workouts,
    }
    label = str(week.get("label") or "").strip()
    if label:
        out["label"] = label
    theme = str(week.get("theme") or "").strip()
    if theme:
        out["theme"] = theme
    focus = str(week.get("focus") or "").strip()
    if focus:
        out["focus"] = focus
    return out


def validate_swim_weeks(weeks: Sequence[Mapping[str, Any]]) -> List[Dict[str, Any]]:
    return [validate_swim_week(w) for w in weeks]


# ── Plain-text rendering (shared with the client for copy/share) ──────────


def session_plain_text(workout: Mapping[str, Any]) -> str:
    """TrainingPeaks-style plain text for one swim session."""
    payload = swim_payload(workout)
    if not payload:
        return ""
    unit = payload.get("unit", "yd")
    lines: List[str] = []
    for block in payload.get("blocks") or []:
        label = block.get("label") or block.get("kind", "Set").title()
        lines.append(f"{label.upper()}")
        lines.append(f"  {block.get('text', '')}")
        if block.get("rationale"):
            lines.append(f"  — {block['rationale']}")
        lines.append("")
    total = payload.get("total_distance")
    if total:
        lines.append(f"TOTAL: {total} {unit}")
    return "\n".join(lines).strip()


# ── Template-authored block builder ───────────────────────────────────────


def _interval_text(distance: int, reps: int, focus: str, unit: str) -> str:
    per_rep = rules.round_distance(distance / max(1, reps))
    rest = {
        "threshold": ":20 rest",
        "speed": ":45 rest",
        "endurance": ":15 rest",
        "aerobic": ":20 rest",
        "technique_aerobic": ":20 rest",
        "recovery": ":30 rest",
    }.get(focus, ":20 rest")
    effort = {
        "threshold": "at CSS pace (comfortably hard, RPE 7)",
        "speed": "fast, RPE 8–9, full recovery between",
        "endurance": "steady aerobic, RPE 5–6",
        "aerobic": "steady aerobic, RPE 5",
        "technique_aerobic": "smooth with long strokes, RPE 5",
        "recovery": "easy, RPE 3–4",
    }.get(focus, "steady, RPE 5")
    return f"{reps} x {per_rep} {unit} {effort}, {rest}"


def _reps_for(focus: str, main_distance: int) -> int:
    target_rep = {
        "threshold": 100,
        "speed": 50,
        "endurance": 200,
        "aerobic": 150,
        "technique_aerobic": 100,
        "recovery": 100,
    }.get(focus, 100)
    return max(2, int(round(main_distance / target_rep)))


TARGET_RPE: Dict[str, float] = {
    "aerobic": 5,
    "technique_aerobic": 5,
    "threshold": 7,
    "endurance": 6,
    "speed": 8,
    "recovery": 3,
    "css_test": 8,
}


def _build_session(
    *,
    day: int,
    focus: str,
    total_distance: int,
    intake: Mapping[str, Any],
    drills: Sequence[tuple[str, str]],
    drill_offset: int,
) -> Dict[str, Any]:
    unit = rules.unit(intake)
    warmup = rules.warmup_distance(total_distance)
    main = rules.round_distance(total_distance * rules.MAIN_SET_SHARE.get(focus, 0.5))
    cooldown = rules.round_distance(min(300, max(100, total_distance * 0.1)))
    drill_distance = max(0, total_distance - warmup - main - cooldown)

    blocks: List[Dict[str, Any]] = [
        {
            "kind": "warmup",
            "label": "Warm-up",
            "text": f"{warmup} {unit} easy free, breathe every 3 by 50",
            "distance": warmup,
            "rationale": "Raises heart rate gradually and grooves bilateral breathing before any quality work.",
        }
    ]

    if drill_distance >= 100 and drills:
        name, rationale = drills[drill_offset % len(drills)]
        reps = max(2, drill_distance // 50)
        blocks.append(
            {
                "kind": "drill",
                "label": "Drill set",
                "text": f"{reps} x 50 {unit} — 25 {name} / 25 swim, :15 rest",
                "distance": rules.round_distance(reps * 50),
                "rationale": rationale,
            }
        )

    blocks.append(
        {
            "kind": "main",
            "label": "Main set",
            "text": _interval_text(main, _reps_for(focus, main), focus, unit),
            "distance": main,
            "rationale": {
                "threshold": "Threshold work at CSS pace is what actually moves your sustainable speed.",
                "speed": "Short, fast repeats with full rest build turnover without wrecking technique.",
                "endurance": "Longer steady repeats teach you to hold form when you get tired.",
                "aerobic": "Aerobic volume is the base everything else is built on.",
                "technique_aerobic": "Moderate pace keeps you thinking about the stroke instead of surviving it.",
                "recovery": "Easy swimming flushes the week's load and keeps stroke feel sharp.",
            }.get(focus, "Builds the quality this week is aimed at."),
        }
    )

    blocks.append(
        {
            "kind": "cooldown",
            "label": "Cool-down",
            "text": f"{cooldown} {unit} easy choice, focus on long relaxed strokes",
            "distance": cooldown,
            "rationale": "Brings heart rate down and ends the session on good technique rather than fatigue.",
        }
    )

    actual_total = sum(b.get("distance", 0) for b in blocks)
    return normalize_swim_session(
        {
            "day": day,
            "name": rules.SESSION_TITLES.get(focus, "Swim session"),
            "kind": WORKOUT_KIND_SWIM,
            "swim": {
                "version": SWIM_SCHEMA_VERSION,
                "unit": unit,
                "pool_length": rules.pool_length(intake),
                "environment": _session_environment(intake),
                "total_distance": actual_total,
                "estimated_minutes": rules.session_minutes(intake),
                "target_rpe": TARGET_RPE.get(focus, 5),
                "blocks": blocks,
                "rationale": f"{rules.SESSION_TITLES.get(focus, 'Swim session')} — the {focus.replace('_', ' ')} slot in this week's mix.",
            },
        }
    )


def _build_css_test_session(day: int, intake: Mapping[str, Any]) -> Dict[str, Any]:
    unit = rules.unit(intake)
    short, long = rules.css_test_distances(intake)
    warmup = rules.warmup_distance(rules.base_session_distance(intake))
    blocks = [
        {
            "kind": "warmup",
            "label": "Warm-up",
            "text": f"{warmup} {unit} easy free with 4 x 25 build to fast, :20 rest",
            "distance": warmup,
            "rationale": "A time trial needs a real warm-up or the first result is just a warm-up split.",
        },
        {
            "kind": "test",
            "label": f"{long} {unit} time trial",
            "text": f"{long} {unit} all-out, from a push. Record your time.",
            "distance": long,
            "rationale": "The longer trial anchors your aerobic pace.",
        },
        {
            "kind": "swim",
            "label": "Recovery",
            "text": f"200 {unit} very easy — take at least 5 minutes before the next trial.",
            "distance": 200,
            "rationale": "Partial recovery keeps the second trial honest without making it a second race.",
        },
        {
            "kind": "test",
            "label": f"{short} {unit} time trial",
            "text": f"{short} {unit} all-out, from a push. Record your time.",
            "distance": short,
            "rationale": "The shorter trial sets the top end. The gap between the two gives us your CSS pace.",
        },
        {
            "kind": "cooldown",
            "label": "Cool-down",
            "text": f"200 {unit} easy choice",
            "distance": 200,
            "rationale": "Clears the effort so tomorrow isn't compromised.",
        },
    ]
    return normalize_swim_session(
        {
            "day": day,
            "name": rules.SESSION_TITLES["css_test"],
            "kind": WORKOUT_KIND_SWIM,
            "swim": {
                "version": SWIM_SCHEMA_VERSION,
                "unit": unit,
                "pool_length": rules.pool_length(intake),
                "environment": _session_environment(intake),
                "total_distance": sum(b["distance"] for b in blocks),
                "estimated_minutes": rules.session_minutes(intake),
                "target_rpe": TARGET_RPE["css_test"],
                "blocks": blocks,
                "rationale": (
                    f"You didn't give us recent times, so week 1 establishes them. "
                    f"CSS = ({long} time − {short} time) ÷ {long - short} — every pace in this block comes off it."
                ),
            },
        }
    )


def _build_strength_session(day: int, intake: Mapping[str, Any]) -> Dict[str, Any]:
    return normalize_swim_session(
        {
            "day": day,
            "name": rules.SESSION_TITLES["strength"],
            "kind": WORKOUT_KIND_SWIM,
            "swim": {
                "version": SWIM_SCHEMA_VERSION,
                "unit": rules.unit(intake),
                "pool_length": rules.pool_length(intake),
                "environment": "pool",
                "total_distance": 0,
                "estimated_minutes": 30,
                "target_rpe": 6,
                "blocks": [
                    {
                        "kind": "strength",
                        "label": "Dryland",
                        "text": (
                            "3 rounds, :60 rest between rounds —\n"
                            "  10 band pull-aparts\n"
                            "  10 band lat pulldowns (straight arm)\n"
                            "  8 push-ups\n"
                            "  :30 plank\n"
                            "  10 glute bridges"
                        ),
                        "rationale": "Posterior shoulder and trunk work protects the shoulder under swim volume.",
                    }
                ],
                "rationale": "Your opted-in dryland session. Keep it away from your hardest swim day.",
            },
        }
    )


def build_swim_week(
    intake: Mapping[str, Any],
    *,
    week_number: int,
    week_in_block: int,
    revealed: bool = True,
) -> Dict[str, Any]:
    """Build one swim week. Locked weeks ship with no sessions.

    ``week_in_block`` (1–4) drives progression: weeks 1–3 build at 12 %, week 4
    deloads — or tapers when the client's race lands on/after ``week_number``.
    """
    focuses = rules.session_focuses(intake)
    base = rules.base_session_distance(intake)
    drills = rules.available_drills(intake)
    taper = rules.should_taper(intake, week_number)
    multiplier = rules.week_volume_multiplier(week_in_block, taper=taper)
    per_session = rules.round_distance(base * multiplier)

    if rules.is_deload_week(week_in_block):
        label = "Race week — taper" if taper else "Deload"
    else:
        label = f"Build {week_in_block}"

    if not revealed:
        # Nothing leaks before reveal — the week exists only as a locked shell.
        return validate_swim_week(
            {
                "week": week_number,
                "label": label,
                "status": WEEK_STATUS_LOCKED,
                "workouts": [],
            }
        )

    css_first = week_in_block == 1 and rules.needs_css_test(intake)
    workouts: List[Dict[str, Any]] = []
    day = 1
    for index, focus in enumerate(focuses):
        if index == 0 and css_first:
            workouts.append(_build_css_test_session(day, intake))
        else:
            workouts.append(
                _build_session(
                    day=day,
                    focus=focus,
                    total_distance=per_session,
                    intake=intake,
                    drills=drills,
                    drill_offset=week_number + index,
                )
            )
        day += 1
    if rules.wants_strength(intake):
        workouts.append(_build_strength_session(day, intake))

    return validate_swim_week(
        {
            "week": week_number,
            "label": label,
            "status": WEEK_STATUS_GENERATED,
            "workouts": workouts,
        }
    )


def week_in_block_for(week_number: int, *, block_start_week: int = 1) -> int:
    """1-based position of ``week_number`` inside its 4-week block."""
    offset = max(0, week_number - block_start_week)
    return (offset % BLOCK_LENGTH_WEEKS) + 1


def build_swim_block(
    intake: Mapping[str, Any],
    *,
    start_week: int = 1,
    reveal_first_week: bool = True,
) -> Dict[str, Any]:
    """Build a 4-week swim block from intake. Week 1 generated, 2–4 locked.

    Returns ``{"weeks": [...], "metadata": {...}}``. Swap this function for an
    LLM call that returns the same payload — :func:`validate_swim_week` stays
    the gate and nothing downstream changes.
    """
    weeks: List[Dict[str, Any]] = [
        build_swim_week(
            intake,
            week_number=start_week + offset,
            week_in_block=offset + 1,
            revealed=offset == 0 and reveal_first_week,
        )
        for offset in range(BLOCK_LENGTH_WEEKS)
    ]

    base = rules.base_session_distance(intake)
    css_first = rules.needs_css_test(intake)
    strength = rules.wants_strength(intake)

    metadata = {
        "sport": SPORT_SWIM,
        "source": "swim_template_v1",
        "swim_schema_version": SWIM_SCHEMA_VERSION,
        "generation": {
            "mode": "rolling",
            "planned_weeks": start_week + BLOCK_LENGTH_WEEKS - 1,
            "generated_through": start_week if reveal_first_week else start_week - 1,
            "block_start_week": start_week,
        },
        "swim": {
            "unit": rules.unit(intake),
            "pool_length": rules.pool_length(intake),
            "ability": rules.ability_level(intake),
            "sessions_per_week": rules.sessions_per_week(intake),
            "base_session_distance": base,
            "css_test_scheduled": css_first,
            "strength_opt_in": strength,
        },
    }
    return {"weeks": weeks, "metadata": metadata}
