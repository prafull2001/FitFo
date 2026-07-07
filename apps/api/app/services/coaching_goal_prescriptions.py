"""Goal-driven prescription layer for coaching program generation.

Templates decide the *structure* of a program (split, days, exercise slots).
This module decides how a real coach would *prescribe* those slots for the
client's stated goal: rep ranges, rest periods, set counts, effort targets,
and how the block progresses week to week.

A powerlifting-minded client gets heavy low-rep main lifts, long rests, and
load-based progression; a fat-loss client keeps heavy compounds but tightens
accessory density; an athlete trains with explosive intent. Without this
layer every goal collapsed into the same 5-9 / 8-12 hypertrophy scheme.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

from app.data import exercise_catalog as cat

# Slot roles the adapter classifies each template exercise into.
ROLE_MAIN = "main"          # first compound of the day / priority slot
ROLE_COMPOUND = "compound"  # remaining multi-joint work
ROLE_ISOLATION = "isolation"


# ── Failure protocol (global programming default) ─────────────────────────────
# Every working exercise runs 2 sets, and every set is taken to failure. Reps are
# kept low and capped so failure lands inside a hard, productive range:
#   • compounds (main + secondary multi-joint):        3-6 reps
#   • accessories / isolation:                         6-8 reps
#   • fast-recovering small muscles (calves, lateral   6-10 reps
#     raises and similar delt work):
# Nothing is ever prescribed above ``FAILURE_MAX_REPS`` reps.
FAILURE_SETS = 2
FAILURE_MAX_REPS = 10
FAILURE_COMPOUND_REPS = "3-6"
FAILURE_ACCESSORY_REPS = "6-8"
FAILURE_SMALL_ISOLATION_REPS = "6-10"

# Small muscles that recover fast enough to earn the wider (6-10) window.
FAILURE_SMALL_ISOLATION_GROUPS = frozenset({
    "lateral_raise", "cable_lateral_raise", "rear_delt", "calf", "calves",
})


def failure_reps(role: str, substitution_group: str = "") -> str:
    """Rep range for the failure protocol, by slot role / muscle group."""
    if role in (ROLE_MAIN, ROLE_COMPOUND):
        return FAILURE_COMPOUND_REPS
    if (substitution_group or "").strip().lower() in FAILURE_SMALL_ISOLATION_GROUPS:
        return FAILURE_SMALL_ISOLATION_REPS
    return FAILURE_ACCESSORY_REPS


def cap_reps(reps: str, max_reps: int = FAILURE_MAX_REPS) -> str:
    """Clamp a rep prescription so neither end exceeds ``max_reps``."""
    s = str(reps or "").strip()
    if not s:
        return FAILURE_ACCESSORY_REPS
    if "-" in s:
        lo, _, hi = s.partition("-")
        lo, hi = lo.strip(), hi.strip()
        if lo.isdigit() and hi.isdigit():
            hi_i = min(int(hi), max_reps)
            lo_i = min(int(lo), hi_i)
            return f"{lo_i}-{hi_i}"
        return s
    if s.isdigit():
        return str(min(int(s), max_reps))
    return s  # AMRAP / free text left untouched


def failure_note(sets: int | str, reps: str) -> str:
    """The standard coach note: both sets to failure, inside the rep range."""
    return (
        f"All {sets} sets to failure — that failure should land inside the "
        f"{reps} rep range."
    )


@dataclass(frozen=True)
class SlotRx:
    """Overrides for one slot role. ``None`` keeps the template's value."""
    reps: Optional[str] = None
    rest: Optional[tuple[int, int]] = None
    sets_delta: int = 0


@dataclass(frozen=True)
class GoalPrescription:
    goal: str
    label: str
    main: SlotRx
    compound: SlotRx
    isolation: SlotRx
    # Per-day cap on isolation slots (a strength block trims fluff); None = keep all.
    isolation_slot_cap: Optional[int]
    # "reps": double progression, Build weeks nudge the range up.
    # "load": ranges hold steady; progress by adding weight when the top is owned.
    progression_mode: str
    main_effort: str
    accessory_effort: str
    progression_rule: str
    day_note: str = ""
    adaptation_note: str = ""


_HYPERTROPHY = GoalPrescription(
    goal="build_muscle",
    label="Hypertrophy",
    main=SlotRx(),
    compound=SlotRx(),
    isolation=SlotRx(),
    isolation_slot_cap=None,
    progression_mode="reps",
    main_effort="Take the last set to failure; earlier sets stop about 1 rep shy.",
    accessory_effort="Last set to failure with clean form.",
    progression_rule=(
        "Double progression: add reps each session, and when every set hits the "
        "top of the range, add the smallest load and start back at the bottom."
    ),
)

_STRENGTH = GoalPrescription(
    goal="get_stronger",
    label="Strength",
    main=SlotRx(reps="3-5", rest=(240, 300), sets_delta=1),
    compound=SlotRx(reps="4-6", rest=(180, 240)),
    isolation=SlotRx(reps="8-10"),
    isolation_slot_cap=2,
    progression_mode="load",
    main_effort=(
        "Heavy but crisp — leave 1-2 clean reps in reserve and let bar speed be the judge."
    ),
    accessory_effort="Accessories support the big lifts: last set 1 rep in reserve.",
    progression_rule=(
        "When every working set hits the top of the range with solid speed, add the "
        "smallest jump next session. Never grind a heavy set to failure."
    ),
    day_note="Main lift first, always, while you are fresh.",
    adaptation_note=(
        "Strength focus: main lifts moved to heavy 3-5s with long rests, accessories "
        "trimmed so the big lifts get your best effort."
    ),
)

_POWERBUILDING = GoalPrescription(
    goal="strength_and_size",
    label="Powerbuilding",
    main=SlotRx(reps="4-6", rest=(210, 300)),
    compound=SlotRx(reps="6-8"),
    isolation=SlotRx(reps="10-15"),
    isolation_slot_cap=None,
    progression_mode="load",
    main_effort="One heavy movement up front — leave a rep in the tank on the top sets.",
    accessory_effort="After the heavy work, chase the pump: last set to failure.",
    progression_rule=(
        "Main lift: add load when all sets hit 6 crisp reps. Accessories run double "
        "progression in their range."
    ),
    adaptation_note=(
        "Strength + size focus: heavy 4-6 main lifts up front, hypertrophy accessories behind them."
    ),
)

_FAT_LOSS = GoalPrescription(
    goal="lose_fat_keep_muscle",
    label="Fat loss",
    main=SlotRx(),
    compound=SlotRx(),
    isolation=SlotRx(reps="10-15", rest=(45, 75)),
    isolation_slot_cap=None,
    progression_mode="reps",
    main_effort=(
        "Fight to keep every pound on the bar — heavy compounds are what hold muscle in a deficit."
    ),
    accessory_effort="Tight rests, last set to failure — the session should feel dense.",
    progression_rule=(
        "In a deficit, matching last week's log IS progress. Add reps or load only "
        "when everything feels strong."
    ),
    day_note="Keep rest short on accessories and keep moving between sets.",
    adaptation_note=(
        "Fat-loss focus: compounds stay heavy to protect muscle; accessory rests tightened for density."
    ),
)

_RECOMP = GoalPrescription(
    goal="recomp",
    label="Recomposition",
    main=SlotRx(),
    compound=SlotRx(),
    isolation=SlotRx(),
    isolation_slot_cap=None,
    progression_mode="reps",
    main_effort="Train like you are building: last set to failure, loads climbing.",
    accessory_effort="Last set to failure with clean form.",
    progression_rule=(
        "The scale may not move — the logbook must. Add reps, then load, week over week."
    ),
)

_ATHLETIC = GoalPrescription(
    goal="athletic_performance",
    label="Athletic performance",
    main=SlotRx(reps="3-6", rest=(180, 240)),
    compound=SlotRx(reps="5-8"),
    isolation=SlotRx(reps="8-12"),
    isolation_slot_cap=2,
    progression_mode="load",
    main_effort=(
        "Move the weight with intent — every concentric as fast as you can control."
    ),
    accessory_effort="Crisp, controlled reps; stop 1 rep shy of failure.",
    progression_rule=(
        "Add load only while bar speed stays fast. Power comes from moving weight "
        "quickly, not from grinding."
    ),
    day_note="Explosive intent on every compound; quality over grind.",
    adaptation_note=(
        "Athletic focus: compounds programmed lower-rep with explosive intent, isolation work trimmed."
    ),
)

_PRESCRIPTIONS: dict[str, GoalPrescription] = {
    "build_muscle": _HYPERTROPHY,
    "weak_point": _HYPERTROPHY,
    "home_training": _HYPERTROPHY,
    "limited_time": _HYPERTROPHY,
    "get_stronger": _STRENGTH,
    "strength_and_size": _POWERBUILDING,
    "lose_fat_keep_muscle": _FAT_LOSS,
    "recomp": _RECOMP,
    "athletic_performance": _ATHLETIC,
}

# Primary + secondary combinations that a coach would treat as one blended goal.
_BLENDS: dict[frozenset[str], str] = {
    frozenset({"build_muscle", "get_stronger"}): "strength_and_size",
    frozenset({"build_muscle", "lose_fat_keep_muscle"}): "recomp",
    frozenset({"get_stronger", "lose_fat_keep_muscle"}): "strength_and_size",
}


def resolve_prescription(goal: str, secondary_goal: str = "") -> GoalPrescription:
    if secondary_goal and secondary_goal != goal:
        blended = _BLENDS.get(frozenset({goal, secondary_goal}))
        if blended:
            return _PRESCRIPTIONS[blended]
    return _PRESCRIPTIONS.get(goal, _HYPERTROPHY)


def classify_slot(
    entry: Optional[cat.ExerciseEntry],
    slot_index: int,
    priority_slot: bool = False,
) -> str:
    """Role of a template slot: the day's first compound is the main lift."""
    is_compound = entry is not None and entry.movement == "compound"
    if is_compound and (slot_index == 0 or priority_slot):
        return ROLE_MAIN
    if is_compound:
        return ROLE_COMPOUND
    return ROLE_ISOLATION


def slot_rx(prescription: GoalPrescription, role: str) -> SlotRx:
    if role == ROLE_MAIN:
        return prescription.main
    if role == ROLE_COMPOUND:
        return prescription.compound
    return prescription.isolation


def effort_text(
    prescription: GoalPrescription,
    role: str,
    intensity_comfort: str,
) -> str:
    """Effort target adjusted for how well the client can gauge failure."""
    if intensity_comfort == "does_not_know_failure":
        return (
            "Stop every set with 2 honest reps left in the tank — we'll teach "
            "true failure as the block progresses."
        )
    if intensity_comfort == "can_push_with_guidance" and prescription.progression_mode == "reps":
        return "Push the last set to about 1 rep in reserve — hard, but never ugly."
    if role == ROLE_MAIN:
        return prescription.main_effort
    return prescription.accessory_effort
