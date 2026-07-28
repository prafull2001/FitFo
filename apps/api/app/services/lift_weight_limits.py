"""Per-exercise logged-weight caps based on all-time world records (+2%)."""

from __future__ import annotations

import re
from typing import Any, Mapping, Optional

LIFT_WORLD_RECORD_BUFFER = 1.02
KG_TO_LB = 2.2046226218

_WORLD_RECORD_RULES: tuple[tuple[tuple[str, ...], float], ...] = (
    (("front", "squat"), 525.0),
    (("hack", "squat"), 490.0),
    (("goblet", "squat"), 200.0),
    (("squat",), 595.0),
    (("split", "squat"), 180.0),
    (("bulgarian",), 160.0),
    (("incline", "bench"), 330.0),
    (("bench",), 355.0),
    (("sumo", "deadlift"), 501.0),
    (("romanian",), 460.0),
    (("rdl",), 460.0),
    (("deadlift",), 501.0),
    (("overhead", "press"), 212.5),
    (("military", "press"), 212.5),
    (("ohp",), 212.5),
    (("push press",), 228.0),
    (("log press",), 228.0),
    (("leg press",), 1140.0),
    (("hip thrust",), 365.0),
    (("glute bridge",), 365.0),
    (("curl",), 225.0),
    (("bicep",), 225.0),
    (("tricep",), 200.0),
    (("skull crusher",), 200.0),
    (("pushdown",), 200.0),
    (("lateral raise",), 100.0),
    (("front raise",), 100.0),
    # Calf before chin/raise rules. Do not match the "chin" substring inside "machine".
    (("calf",), 500.0),
    (("pull-up",), 104.0),
    (("pullup",), 104.0),
    (("chin-up",), 104.0),
    (("chinup",), 104.0),
    (("chin up",), 104.0),
    (("chin",), 104.0),  # word-boundary match via _matches_rule
    (("dip",), 120.0),
    (("row",), 250.0),
    (("pendlay",), 250.0),
    (("pulldown",), 200.0),
    (("pull down",), 200.0),
    (("leg extension",), 300.0),
    (("leg curl",), 300.0),
    (("shrug",), 400.0),
    (("lunge",), 200.0),
)

_DEFAULT_WORLD_RECORD_KG = {
    "barbell": 501.0,
    "dumbbell": 165.0,
    "kettlebell": 48.0,
    "machine": 1140.0,
    "cable": 200.0,
    "smith": 595.0,
    "bodyweight": 120.0,
    "isolation": 225.0,
    "unknown": 501.0,
}

_SQUAT_EXCLUDES = ("split", "bulgarian", "jump", "sissy", "goblet")


def normalize_exercise_key(name: str) -> str:
    return re.sub(r"\s+", " ", (name or "").strip().lower())


def _matches_rule(key: str, terms: tuple[str, ...]) -> bool:
    if terms == ("squat",):
        if not key.endswith("squat") and " squat" not in key and key != "squat":
            if "squat" not in key:
                return False
        return not any(ex in key for ex in _SQUAT_EXCLUDES)
    # Word-boundary "chin" so "machine" never matches the old chin-up rule.
    if terms == ("chin",):
        return bool(re.search(r"(^|[^a-z])chin([^a-z]|$)", key))
    return all(term in key for term in terms)


def _equipment_kind(key: str) -> str:
    if "dumbbell" in key or re.search(r"\bdb\b", key):
        return "dumbbell"
    if "kettlebell" in key or re.search(r"\bkb\b", key):
        return "kettlebell"
    if "cable" in key:
        return "cable"
    if "smith" in key:
        return "smith"
    if "machine" in key:
        return "machine"
    if any(token in key for token in ("barbell", "squat", "bench", "deadlift", "press")):
        return "barbell"
    if any(token in key for token in ("pull-up", "pullup", "chin", "dip", "push-up", "pushup")):
        return "bodyweight"
    if any(token in key for token in ("curl", "raise", "extension", "fly", "kickback")):
        return "isolation"
    return "unknown"


def get_world_record_weight_lbs(exercise_name: str) -> float:
    key = normalize_exercise_key(exercise_name)
    if not key:
        return _DEFAULT_WORLD_RECORD_KG["unknown"] * KG_TO_LB

    for terms, kg in _WORLD_RECORD_RULES:
        if _matches_rule(key, terms):
            return kg * KG_TO_LB

    return _DEFAULT_WORLD_RECORD_KG[_equipment_kind(key)] * KG_TO_LB


def get_max_allowed_lift_weight_lbs(exercise_name: str) -> float:
    return round(get_world_record_weight_lbs(exercise_name) * LIFT_WORLD_RECORD_BUFFER, 2)


def parse_lift_weight_to_lbs(
    raw: Any,
    *,
    unit: str = "lb",
) -> Optional[float]:
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        parsed = float(raw)
    else:
        text = str(raw).strip().replace(",", ".")
        if not text:
            return None
        try:
            parsed = float(text)
        except ValueError:
            return None
    if parsed <= 0:
        return None
    normalized_unit = str(unit or "lb").strip().lower()
    if normalized_unit == "kg":
        return round(parsed * KG_TO_LB, 2)
    return round(parsed, 2)


def validate_lift_weight_lbs(exercise_name: str, weight_lbs: float) -> None:
    max_lbs = get_max_allowed_lift_weight_lbs(exercise_name)
    if weight_lbs <= max_lbs:
        return
    label = (exercise_name or "this lift").strip() or "this lift"
    raise ValueError(
        f"Weight looks too high for {label}. "
        f"Max is {max_lbs:.1f} lb (world record + 2%)."
    )


def validate_completed_workout_exercises(exercises: list[Mapping[str, Any]]) -> None:
    for exercise in exercises:
        name = str(exercise.get("name") or "").strip()
        sets = exercise.get("sets")
        if not isinstance(sets, list):
            continue
        for set_row in sets:
            if not isinstance(set_row, Mapping):
                continue
            if not set_row.get("completed"):
                continue
            if set_row.get("targetDurationSec") is not None:
                continue
            raw_weight = set_row.get("loggedWeight")
            if raw_weight in (None, ""):
                continue
            unit = str(set_row.get("weightUnit") or set_row.get("weight_unit") or "lb")
            weight_lbs = parse_lift_weight_to_lbs(raw_weight, unit=unit)
            if weight_lbs is None:
                continue
            validate_lift_weight_lbs(name, weight_lbs)
