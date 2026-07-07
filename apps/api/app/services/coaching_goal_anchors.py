"""Goal-anchor programming philosophy for coaching plan generation.

Stated performance goals are anchors. Injury risk modifies *how* we expose a
movement (regression, tempo, ROM, volume) — it does not silently replace a
goal pattern with an unrelated machine substitute.

All logic is pattern-based (squat, hinge, horizontal_push, …) so it generalizes
beyond any single lift.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

from app.data import exercise_catalog as cat

# Catalog ids ordered from most specific/competitive → most regressed entry point.
REGRESSION_CHAINS: dict[str, tuple[str, ...]] = {
    "squat": (
        "back_squat",
        "front_squat",
        "hack_squat",
        "goblet_squat",
        "bulgarian_split_squat",
    ),
    "hinge": (
        "deadlift",
        "romanian_deadlift",
        "back_extension",
    ),
    "horizontal_push": (
        "bb_bench_press",
        "db_bench_press",
        "machine_chest_press",
        "push_up",
    ),
    "incline_push": (
        "incline_bb_press",
        "incline_db_press",
        "machine_chest_press",
        "push_up",
    ),
    "vertical_push": (
        "overhead_press",
        "db_shoulder_press",
        "machine_shoulder_press",
        "lateral_raise",
    ),
    "vertical_pull": (
        "pull_up",
        "lat_pulldown",
        "db_row",
    ),
    "horizontal_pull": (
        "bent_over_row",
        "seated_cable_row",
        "db_row",
    ),
    "lunge": (
        "bulgarian_split_squat",
        "goblet_squat",
    ),
    "triceps": ("tricep_pushdown", "overhead_tricep_extension", "skull_crusher"),
    "biceps": ("barbell_curl", "db_curl", "cable_curl"),
}

# Free-text goal phrases → movement pattern we must keep represented.
_GOAL_PATTERN_HINTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bsquat\b", re.I), "squat"),
    (re.compile(r"\bdead\s*lift\b|\brdl\b|\bdeadlift\b", re.I), "hinge"),
    (re.compile(r"\bbench\b", re.I), "horizontal_push"),
    (re.compile(r"\boverhead\s+press\b|\bohp\b|\bmilitary\s+press\b", re.I), "vertical_push"),
    (re.compile(r"\bpull[-\s]?up\b|\bchin[-\s]?up\b", re.I), "vertical_pull"),
    (re.compile(r"\brow\b", re.I), "horizontal_pull"),
    (re.compile(r"\b\d+\s*(?:lb|lbs|kg|pound)\b", re.I), "squat"),  # numeric PR goals often squat/bench
)

# Pain flags that affect which regressions are appropriate per pattern.
_PAIN_SENSITIVITY: dict[str, frozenset[str]] = {
    "lower_back": frozenset({"squat", "hinge", "horizontal_pull"}),
    "knee": frozenset({"squat", "lunge"}),
    "shoulder": frozenset({"vertical_push", "horizontal_push", "incline_push"}),
    "hip": frozenset({"squat", "lunge", "hinge"}),
    "elbow": frozenset({"triceps", "biceps", "horizontal_push"}),
    "wrist": frozenset({"horizontal_push", "vertical_push"}),
}

_EXPERIENCE_RIR: dict[str, str] = {
    "zero_to_three_months": "2–3 reps in reserve",
    "three_to_twelve_months": "1–2 reps in reserve",
    "one_to_three_years": "0–2 reps in reserve (RIR)",
    "three_plus_years": "0–1 reps in reserve (RPE 8–9)",
    "returning_after_layoff": "2–3 reps in reserve",
}


@dataclass
class GoalAnchor:
    pattern: str
    label: str
    target_exercise_id: Optional[str] = None
    source: str = "intake"


@dataclass
class GoalAnchorContext:
    anchors: tuple[GoalAnchor, ...] = ()
    pain_flags: tuple[str, ...] = ()
    experience_level: str = "three_to_twelve_months"
    injuries_text: str = ""


def _norm(text: object) -> str:
    return str(text or "").strip()


def _patterns_in_text(text: str) -> list[str]:
    found: list[str] = []
    for pattern, group in _GOAL_PATTERN_HINTS:
        if pattern.search(text):
            if group not in found:
                found.append(group)
    return found


def extract_goal_anchors(
    *,
    goal_statement: Optional[str] = None,
    goal_detail: Optional[str] = None,
    primary_goal: Optional[str] = None,
    current_lifts: Optional[Mapping[str, Any]] = None,
) -> tuple[GoalAnchor, ...]:
    """Derive movement-pattern anchors from intake text and logged lifts."""
    chunks = [
        _norm(goal_statement),
        _norm(goal_detail),
        _norm(primary_goal).replace("_", " "),
    ]
    if current_lifts:
        for name in current_lifts:
            chunks.append(_norm(name))
    blob = " ".join(c for c in chunks if c)
    patterns = _patterns_in_text(blob)
    anchors: list[GoalAnchor] = []
    for pattern in patterns:
        chain = REGRESSION_CHAINS.get(pattern, ())
        target_id = chain[0] if chain else None
        label = pattern.replace("_", " ")
        if pattern == "squat" and re.search(r"\bsquat\b", blob, re.I):
            label = "squat strength"
        anchors.append(GoalAnchor(pattern=pattern, label=label, target_exercise_id=target_id, source="intake"))
    return tuple(anchors)


def pattern_for_substitution_group(group: str) -> str:
    """Map template substitution groups to regression-chain keys."""
    return {
        "squat": "squat",
        "hinge": "hinge",
        "horizontal_push": "horizontal_push",
        "incline_push": "incline_push",
        "vertical_push": "vertical_push",
        "vertical_pull": "vertical_pull",
        "horizontal_pull": "horizontal_pull",
        "lunge": "lunge",
        "triceps": "triceps",
        "biceps": "biceps",
    }.get(group, group)


def is_anchor_pattern(pattern: str, anchors: Sequence[GoalAnchor]) -> bool:
    return any(a.pattern == pattern for a in anchors)


_SEVERITY_STEPS = {"mild": 0, "moderate": 1, "severe": 2}


def relevant_pain_flags(pattern: str, pain_flags: Sequence[str]) -> list[str]:
    """Only the pain flags whose sensitivity set actually covers this pattern."""
    return [f for f in pain_flags if pattern in _PAIN_SENSITIVITY.get(f, frozenset())]


def regression_steps_for_pattern(
    pattern: str,
    pain_flags: Sequence[str],
    pain_severity: Optional[Mapping[str, str]] = None,
) -> int:
    """How many chain steps to regress: driven by *relevant* flags and severity.

    An unrelated pain flag (e.g. wrist pain on a squat) must never deepen the
    regression. Mild issues keep the exercise and rely on load/ROM coaching
    notes; moderate steps down once; severe steps down twice.
    """
    relevant = relevant_pain_flags(pattern, pain_flags)
    if not relevant:
        return 0
    severity = pain_severity or {}
    steps = [
        _SEVERITY_STEPS.get(str(severity.get(f, "moderate")).lower(), 1)
        for f in relevant
    ]
    return min(2, max(steps))


def regression_entry_for_pattern(
    pattern: str,
    *,
    pain_flags: Sequence[str],
    experience_level: str,
    equipment_tokens: Optional[set[str]] = None,
    prefer_id: Optional[str] = None,
    pain_severity: Optional[Mapping[str, str]] = None,
) -> Optional[cat.ExerciseEntry]:
    """Pick an entry-point exercise that keeps the goal pattern alive."""
    chain = list(REGRESSION_CHAINS.get(pattern, ()))
    if not chain:
        return None

    start_idx = 0
    if prefer_id and prefer_id in chain:
        start_idx = chain.index(prefer_id)

    # Step down the chain only for pain that is relevant to this pattern.
    regress_steps = regression_steps_for_pattern(pattern, pain_flags, pain_severity)

    idx = min(len(chain) - 1, start_idx + regress_steps)
    if regress_steps and experience_level in {"zero_to_three_months", "returning_after_layoff"}:
        idx = min(len(chain) - 1, idx + 1)

    candidates = chain[idx:] + chain[:idx]
    for cid in candidates:
        entry = cat.get_by_id(cid)
        if entry is None:
            continue
        if equipment_tokens and entry.equipment:
            if not any(eq in equipment_tokens for eq in entry.equipment):
                continue
        return entry
    return cat.get_by_id(chain[-1])


def choose_injury_aware_exercise(
    *,
    substitution_group: str,
    current_id: Optional[str],
    current_name: str,
    pain_flags: Sequence[str],
    anchors: Sequence[GoalAnchor],
    experience_level: str,
    equipment_tokens: Optional[set[str]] = None,
    pain_severity: Optional[Mapping[str, str]] = None,
) -> tuple[Optional[cat.ExerciseEntry], Optional[str]]:
    """Return a regression toward the goal pattern, or None to keep the exercise."""
    pattern = pattern_for_substitution_group(substitution_group)
    relevant = relevant_pain_flags(pattern, pain_flags)
    if not relevant:
        return None, None
    # Mild-only issues keep the prescribed exercise; the coaching note carries
    # the load/ROM guidance instead of the program silently getting easier.
    if regression_steps_for_pattern(pattern, pain_flags, pain_severity) == 0:
        return None, None

    entry = regression_entry_for_pattern(
        pattern,
        pain_flags=pain_flags,
        experience_level=experience_level,
        equipment_tokens=equipment_tokens,
        prefer_id=current_id,
        pain_severity=pain_severity,
    )
    if entry and entry.id != current_id:
        if is_anchor_pattern(pattern, anchors):
            reason = (
                f"Regressed from '{current_name}' to '{entry.name}' to protect "
                f"{'/'.join(relevant)} while keeping "
                f"{pattern.replace('_', ' ')} training in the plan."
            )
        else:
            reason = (
                f"Swapped '{current_name}' → '{entry.name}' to work around "
                f"{'/'.join(relevant)} pain while staying in the {pattern.replace('_', ' ')} pattern."
            )
        return entry, reason
    return None, None


def _sentence(text: str) -> str:
    t = text.strip()
    if t and t[-1] not in ".!?":
        t += "."
    return t


def build_detailed_exercise_note(
    *,
    exercise_name: str,
    substitution_group: str,
    sets: int | str,
    reps: str,
    intensity_note: str = "",
    anchors: Sequence[GoalAnchor] = (),
    pain_flags: Sequence[str] = (),
    experience_level: str = "three_to_twelve_months",
    injuries_text: str = "",
    is_anchor_slot: bool = False,
    progression_hint: str = "",
    cue: str = "",
    effort_text: str = "",
    failure_protocol: bool = False,
    pain_severity: Optional[Mapping[str, str]] = None,
) -> str:
    """Compose a short, coach-voiced note: cue first, then effort, then only
    the context that actually applies (anchor status, pain guidance,
    progression). No boilerplate paragraphs."""
    pattern = pattern_for_substitution_group(substitution_group)
    # The anchor call-out is reserved for slots the caller marks as anchors
    # (the day's main lift); sharing a movement pattern is not enough.
    anchor_hit = is_anchor_slot

    parts: list[str] = []
    if cue:
        parts.append(_sentence(cue))

    if failure_protocol:
        parts.append(
            f"All {sets} sets to failure — that failure should land inside the {reps} rep range."
        )
    elif effort_text:
        parts.append(_sentence(effort_text))
    else:
        rir = _EXPERIENCE_RIR.get(experience_level, "1–2 reps in reserve")
        parts.append(f"{sets}×{reps}, {rir}.")

    if anchor_hit and pattern in REGRESSION_CHAINS:
        parts.append(
            f"This is the anchor for your {pattern.replace('_', ' ')} goal — "
            "it stays in the plan every week and gets progressed first."
        )

    relevant = relevant_pain_flags(pattern, pain_flags)
    if relevant:
        severity = pain_severity or {}
        worst = max(
            (_SEVERITY_STEPS.get(str(severity.get(f, "moderate")).lower(), 1) for f in relevant),
            default=1,
        )
        flags_txt = "/".join(f.replace("_", " ") for f in relevant)
        if worst == 0:
            parts.append(
                f"Your {flags_txt} shouldn't limit this — warm up well and back off only if anything feels sharp."
            )
        else:
            parts.append(
                f"If your {flags_txt} flares here, drop the load or shorten the range first — "
                "only skip it if pain is sharp."
            )

    if experience_level in {"zero_to_three_months", "returning_after_layoff"} and anchor_hit:
        parts.append("Own the technique before you chase load.")

    if progression_hint:
        parts.append(_sentence(progression_hint))
    elif intensity_note:
        parts.append(_sentence(intensity_note))

    return " ".join(p for p in parts if p)


def anchor_patterns_represented(
    exercises: Sequence[Mapping[str, Any]],
    anchors: Sequence[GoalAnchor],
) -> list[str]:
    """Return anchor patterns missing from a week's exercise list."""
    if not anchors:
        return []
    present_groups = {
        pattern_for_substitution_group(str(ex.get("substitution_group") or ""))
        for ex in exercises
        if ex.get("substitution_group")
    }
    present_ids = {str(ex.get("exercise_id") or "") for ex in exercises}
    missing: list[str] = []
    for anchor in anchors:
        chain = REGRESSION_CHAINS.get(anchor.pattern, ())
        if anchor.pattern in present_groups:
            continue
        if any(cid in present_ids for cid in chain):
            continue
        missing.append(anchor.pattern)
    return missing
