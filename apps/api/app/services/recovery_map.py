from __future__ import annotations

import math
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any


RecoveryStage = str


@dataclass(frozen=True)
class RecoveryMapPromptContext:
    available: bool
    prompt_block: str
    generated_at: str
    considered_workouts: int
    meaningful_sets: int


@dataclass
class _Accumulator:
    raw_fatigue: float = 0.0
    last_hit_at: datetime | None = None
    high_sets: int = 0
    medium_sets: int = 0
    low_sets: int = 0


RECOVERY_MUSCLES: tuple[str, ...] = (
    "chest",
    "back",
    "shoulders",
    "biceps",
    "triceps",
    "forearms",
    "abs",
    "quads",
    "hamstrings",
    "glutes",
    "calves",
)

RECOVERY_MUSCLE_LABELS: Mapping[str, str] = {
    "chest": "Chest",
    "back": "Back",
    "shoulders": "Shoulders",
    "biceps": "Biceps",
    "triceps": "Triceps",
    "forearms": "Forearms",
    "abs": "Abs",
    "quads": "Quads",
    "hamstrings": "Hamstrings",
    "glutes": "Glutes",
    "calves": "Calves",
}

COARSE_TO_RECOVERY: Mapping[str, tuple[str, ...]] = {
    "chest": ("chest",),
    "back": ("back",),
    "shoulders": ("shoulders",),
    "arms": ("biceps", "triceps", "forearms"),
    "legs": ("quads", "hamstrings", "glutes", "calves"),
    "core": ("abs",),
    "abs": ("abs",),
}

EXERCISE_MUSCLE_MAPPINGS: tuple[tuple[Mapping[str, float], tuple[re.Pattern[str], ...]], ...] = (
    (
        {"chest": 1.0, "triceps": 0.5, "shoulders": 0.35},
        (re.compile(r"\bbench\s*press\b"), re.compile(r"\bchest\s*press\b")),
    ),
    (
        {"chest": 0.85, "shoulders": 0.55, "triceps": 0.45},
        (re.compile(r"\bincline\s*press\b"), re.compile(r"\bdecline\s*press\b")),
    ),
    (
        {"chest": 0.8, "triceps": 0.5, "shoulders": 0.35},
        (re.compile(r"\bpush[-\s]?up\b"), re.compile(r"\bpushup\b")),
    ),
    (
        {"chest": 1.0},
        (re.compile(r"\bpec\b"), re.compile(r"\bfly(?:e|es)?\b"), re.compile(r"\bchest\b")),
    ),
    (
        {"triceps": 1.0},
        (
            re.compile(r"\btricep(?:s)?\b"),
            re.compile(r"\bpush[-\s]?down\b"),
            re.compile(r"\bskull\s*crusher\b"),
            re.compile(r"\bkickback(?:s)?\b"),
        ),
    ),
    (
        {"shoulders": 1.0, "triceps": 0.55},
        (
            re.compile(r"\boverhead\s*press\b"),
            re.compile(r"\bshoulder\s*press\b"),
            re.compile(r"\bohp\b"),
            re.compile(r"\bmilitary\s*press\b"),
        ),
    ),
    (
        {"shoulders": 1.0},
        (
            re.compile(r"\blateral\s*raises?\b"),
            re.compile(r"\bfront\s*raises?\b"),
            re.compile(r"\bshoulder\b"),
            re.compile(r"\bdelt(?:oid)?\b"),
        ),
    ),
    (
        {"back": 1.0, "biceps": 0.45, "forearms": 0.25},
        (re.compile(r"\brow(?:s|ing)?\b"),),
    ),
    (
        {"back": 1.0, "biceps": 0.5, "forearms": 0.2},
        (
            re.compile(r"\bpull[-\s]?up\b"),
            re.compile(r"\bchin[-\s]?up\b"),
            re.compile(r"\blat\s*(?:pull[-\s]?down|pulldown)?\b"),
        ),
    ),
    (
        {"biceps": 1.0, "forearms": 0.25},
        (re.compile(r"\bcurl(?:s)?\b"), re.compile(r"\bbicep(?:s)?\b")),
    ),
    (
        {"forearms": 1.0, "back": 0.25},
        (re.compile(r"\bforearm\b"), re.compile(r"\bwrist\s*curl\b"), re.compile(r"\bfarmer"),),
    ),
    (
        {"quads": 0.9, "glutes": 0.55, "hamstrings": 0.35},
        (
            re.compile(r"\bsquat(?:s)?\b"),
            re.compile(r"\bleg\s*press\b"),
            re.compile(r"\blunge(?:s)?\b"),
            re.compile(r"\bsplit\s*squat\b"),
        ),
    ),
    (
        {"quads": 1.0},
        (re.compile(r"\bleg\s*extension\b"), re.compile(r"\bquad(?:s)?\b")),
    ),
    (
        {"hamstrings": 1.0},
        (
            re.compile(r"\bhamstring\b"),
            re.compile(r"\bleg\s*curl\b"),
            re.compile(r"\brdl\b"),
            re.compile(r"\bromanian\s*deadlift\b"),
        ),
    ),
    (
        {"glutes": 1.0, "hamstrings": 0.45},
        (
            re.compile(r"\bhip\s*thrust\b"),
            re.compile(r"\bglute\b"),
            re.compile(r"\bbridge(?:s)?\b"),
        ),
    ),
    (
        {"calves": 1.0},
        (re.compile(r"\bcalf\b"), re.compile(r"\bcalves\b")),
    ),
    (
        {"abs": 1.0},
        (
            re.compile(r"\bab(?:s)?\b"),
            re.compile(r"\bcrunch(?:es)?\b"),
            re.compile(r"\bplank(?:s)?\b"),
            re.compile(r"\boblique(?:s)?\b"),
        ),
    ),
    (
        {"back": 0.75, "glutes": 0.45, "hamstrings": 0.45, "forearms": 0.25},
        (re.compile(r"\bdeadlift(?:s)?\b"),),
    ),
)

HOUR_SECONDS = 60 * 60
FATIGUE_HALF_LIFE_HOURS = 24.0
RAW_FATIGUE_SCORE_SCALE = 900.0
DEFAULT_ESTIMATED_RIR = 2.5
TRAINABLE_FATIGUE_THRESHOLD = 25.0


def unavailable_context(reason: str = "Recovery Map data is unavailable.") -> RecoveryMapPromptContext:
    now = datetime.now(timezone.utc).isoformat()
    return RecoveryMapPromptContext(
        available=False,
        prompt_block=(
            "Recovery Map data unavailable for the authenticated user.\n"
            f"Reason: {reason}\n"
            "If asked a recovery/readiness question, say you do not have enough "
            "logged recovery data yet and suggest logging completed sets with "
            "weight, reps, RIR, and rest times."
        ),
        generated_at=now,
        considered_workouts=0,
        meaningful_sets=0,
    )


def build_prompt_context(
    completed_workouts: Iterable[Mapping[str, Any]],
    *,
    now: datetime | None = None,
    max_workouts: int = 60,
) -> RecoveryMapPromptContext:
    generated_at = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    rows = list(completed_workouts or [])[:max_workouts]
    accumulators = {muscle: _Accumulator() for muscle in RECOVERY_MUSCLES}
    meaningful_sets = 0

    for row in rows:
        completed_at = _parse_datetime(row.get("completed_at"))
        if completed_at is None or completed_at > generated_at:
            continue
        plan_weights = _coarse_muscle_weights(row.get("workout_plan"))
        for exercise in _iter_exercises(row.get("exercises")):
            weights = _infer_exercise_muscle_weights(_string_value(exercise.get("name")))
            if not weights:
                weights = plan_weights
            if not weights:
                continue
            exercise_sets = list(_iter_sets(exercise.get("sets")))
            average_rir = _average_entered_rir(exercise_sets)
            rest_seconds = _number_value(
                exercise.get("restSeconds")
                if exercise.get("restSeconds") is not None
                else exercise.get("rest_seconds")
                if exercise.get("rest_seconds") is not None
                else exercise.get("rest_sec")
            )
            if rest_seconds is None:
                rest_seconds = _number_value(row.get("average_rest_seconds"))
            for set_row in exercise_sets:
                if not _is_meaningful_set(set_row):
                    continue
                effective_rir, rir_entered = _effective_rir(set_row, average_rir)
                raw_fatigue = _compute_set_raw_fatigue(set_row, effective_rir, rest_seconds)
                if raw_fatigue <= 0:
                    continue
                meaningful_sets += 1
                decayed = raw_fatigue * _decay_factor((generated_at - completed_at).total_seconds())
                confidence = _set_confidence(set_row, rir_entered)
                for muscle, weight in weights.items():
                    if muscle not in accumulators or weight <= 0:
                        continue
                    acc = accumulators[muscle]
                    acc.raw_fatigue += decayed * weight
                    if acc.last_hit_at is None or completed_at > acc.last_hit_at:
                        acc.last_hit_at = completed_at
                    if confidence == "high":
                        acc.high_sets += 1
                    elif confidence == "medium":
                        acc.medium_sets += 1
                    elif confidence == "low":
                        acc.low_sets += 1

    if meaningful_sets == 0:
        return RecoveryMapPromptContext(
            available=False,
            prompt_block=(
                "Recovery Map data unavailable for the authenticated user.\n"
                f"Generated at: {generated_at.isoformat()}\n"
                f"Completed workouts checked: {len(rows)}\n"
                "Reason: no meaningful logged set data was found. Recovery "
                "questions should get a fallback that asks the user to log "
                "completed sets with weight, reps, RIR, and rest times."
            ),
            generated_at=generated_at.isoformat(),
            considered_workouts=len(rows),
            meaningful_sets=0,
        )

    states = [_state_from_accumulator(muscle, accumulators[muscle], generated_at) for muscle in RECOVERY_MUSCLES]
    states.sort(key=lambda item: (item["fatigue_score"], item["contributing_sets"]), reverse=True)
    counts: dict[str, int] = {"ready": 0, "trainable": 0, "recovering": 0, "highlyFatigued": 0}
    for state in states:
        counts[state["stage"]] = counts.get(state["stage"], 0) + 1

    lines = [
        "Recovery Map Context for authenticated user only.",
        f"Generated at: {generated_at.isoformat()}",
        f"Completed workouts checked: {len(rows)}",
        f"Meaningful logged sets used: {meaningful_sets}",
        (
            "Overall: "
            f"{counts['ready']} ready, {counts['trainable']} trainable, "
            f"{counts['recovering']} recovering, {counts['highlyFatigued']} highly fatigued."
        ),
        "Muscles, most fatigued first:",
    ]
    for state in states:
        lines.append(_format_state_line(state))

    ready_to_train = [
        state["label"]
        for state in states
        if state["percent"] >= 75
    ]
    limit_volume = [
        state["label"]
        for state in states
        if state["percent"] < 60
    ]
    if ready_to_train:
        lines.append(
            "Prioritize for new volume / hard sets: "
            + ", ".join(ready_to_train[:6])
            + ("." if len(ready_to_train) <= 6 else ", etc."),
        )
    if limit_volume:
        lines.append(
            "Reduce or avoid extra volume today: "
            + ", ".join(limit_volume[:6])
            + ("." if len(limit_volume) <= 6 else ", etc."),
        )

    return RecoveryMapPromptContext(
        available=True,
        prompt_block="\n".join(lines),
        generated_at=generated_at.isoformat(),
        considered_workouts=len(rows),
        meaningful_sets=meaningful_sets,
    )


def _iter_exercises(value: Any) -> Iterable[Mapping[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, Mapping)]


def _iter_sets(value: Any) -> Iterable[Mapping[str, Any]]:
    if not isinstance(value, list):
        return []
    return [item for item in value if isinstance(item, Mapping)]


def _string_value(value: Any) -> str:
    return value if isinstance(value, str) else ""


def _number_value(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(float(value)) else None
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            number = float(stripped)
        except ValueError:
            return None
        return number if math.isfinite(number) else None
    return None


def _parse_datetime(value: Any) -> datetime | None:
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
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _infer_exercise_muscle_weights(name: str) -> dict[str, float]:
    normalized = name.strip().lower()
    if not normalized:
        return {}
    weights: dict[str, float] = {}
    for mapping_weights, patterns in EXERCISE_MUSCLE_MAPPINGS:
        if any(pattern.search(normalized) for pattern in patterns):
            for muscle, weight in mapping_weights.items():
                weights[muscle] = max(weights.get(muscle, 0.0), float(weight))
    return weights


def _coarse_muscle_weights(workout_plan: Any) -> dict[str, float]:
    if not isinstance(workout_plan, Mapping):
        return {}
    raw_groups = workout_plan.get("muscle_groups")
    if not isinstance(raw_groups, list):
        return {}
    weights: dict[str, float] = {}
    for group in raw_groups:
        key = str(group).strip().lower()
        for muscle in COARSE_TO_RECOVERY.get(key, ()):
            weights[muscle] = max(weights.get(muscle, 0.0), 0.35)
    return weights


def _parse_rir(value: Any) -> float | None:
    number = _number_value(value)
    if number is None:
        return None
    return max(0.0, min(10.0, number))


def _average_entered_rir(sets: list[Mapping[str, Any]]) -> float | None:
    values = [_parse_rir(set_row.get("rir")) for set_row in sets]
    entered = [value for value in values if value is not None]
    if not entered:
        return None
    return sum(entered) / len(entered)


def _effective_rir(set_row: Mapping[str, Any], exercise_average_rir: float | None) -> tuple[float, bool]:
    entered = _parse_rir(set_row.get("rir"))
    if entered is not None:
        return entered, True
    if exercise_average_rir is not None:
        return exercise_average_rir, False
    return DEFAULT_ESTIMATED_RIR, False


def _logged_reps(set_row: Mapping[str, Any]) -> float | None:
    return _number_value(
        set_row.get("loggedReps")
        if set_row.get("loggedReps") is not None
        else set_row.get("logged_reps")
    )


def _logged_weight(set_row: Mapping[str, Any]) -> float | None:
    weight = _number_value(
        set_row.get("loggedWeight")
        if set_row.get("loggedWeight") is not None
        else set_row.get("logged_weight")
    )
    if weight is None:
        return None
    unit = _string_value(
        set_row.get("weightUnit")
        if set_row.get("weightUnit") is not None
        else set_row.get("weight_unit")
    ).lower()
    if unit == "kg":
        return weight * 2.20462
    return weight


def _target_reps(set_row: Mapping[str, Any]) -> float | None:
    return _number_value(
        set_row.get("targetReps")
        if set_row.get("targetReps") is not None
        else set_row.get("target_reps")
    )


def _is_completed(set_row: Mapping[str, Any]) -> bool:
    return bool(set_row.get("completed")) and not bool(set_row.get("skipped"))


def _is_meaningful_set(set_row: Mapping[str, Any]) -> bool:
    return _logged_reps(set_row) is not None or _logged_weight(set_row) is not None or _is_completed(set_row)


def _effective_reps(set_row: Mapping[str, Any]) -> float | None:
    logged = _logged_reps(set_row)
    if logged is not None:
        return logged
    if _is_completed(set_row):
        return _target_reps(set_row)
    return None


def _compute_set_volume(set_row: Mapping[str, Any]) -> float:
    reps = _effective_reps(set_row)
    weight = _logged_weight(set_row)
    if reps is not None and weight is not None:
        return weight * reps
    if reps is not None:
        return reps
    if weight is not None:
        return weight
    return 0.0


def _rir_modifier(rir: float) -> float:
    if rir >= 4:
        return 0.6
    if rir >= 3:
        return 0.8
    if rir >= 2:
        return 1.0
    if rir >= 1:
        return 1.25
    return 1.5


def _rest_modifier(rest_seconds: float | None) -> float:
    rest = rest_seconds if rest_seconds is not None else 90
    if rest > 180:
        return 1.0
    if rest >= 120:
        return 1.05
    if rest >= 60:
        return 1.1
    if rest >= 30:
        return 1.2
    return 1.3


def _compute_set_raw_fatigue(
    set_row: Mapping[str, Any],
    effective_rir: float,
    rest_seconds: float | None,
) -> float:
    volume = _compute_set_volume(set_row)
    if volume <= 0:
        return 0.0
    fatigue = volume * _rir_modifier(effective_rir) * _rest_modifier(rest_seconds)
    if effective_rir <= 3:
        fatigue += 10
    if effective_rir <= 0:
        fatigue += 15
    return fatigue


def _set_confidence(set_row: Mapping[str, Any], rir_entered: bool) -> str:
    has_weight = _logged_weight(set_row) is not None
    has_reps = _effective_reps(set_row) is not None
    if has_weight and has_reps and rir_entered:
        return "high"
    if has_weight and has_reps:
        return "medium"
    if has_weight or has_reps:
        return "low"
    return "unknown"


def _decay_factor(elapsed_seconds: float) -> float:
    hours = max(0.0, elapsed_seconds / HOUR_SECONDS)
    return math.pow(0.5, hours / FATIGUE_HALF_LIFE_HOURS)


def _raw_fatigue_to_score(raw_fatigue: float) -> float:
    if raw_fatigue <= 0:
        return 0.0
    return max(0.0, min(100.0, 100.0 * (1 - math.exp(-raw_fatigue / RAW_FATIGUE_SCORE_SCALE))))


def _classify_stage(fatigue_score: int) -> RecoveryStage:
    if fatigue_score >= 80:
        return "highlyFatigued"
    if fatigue_score >= 50:
        return "recovering"
    if fatigue_score >= 25:
        return "trainable"
    return "ready"


def _resolve_confidence(acc: _Accumulator) -> str:
    total = acc.high_sets + acc.medium_sets + acc.low_sets
    if total == 0:
        return "unknown"
    if acc.low_sets > 0:
        return "low"
    if acc.medium_sets > 0:
        return "medium"
    return "high"


def _ready_in_hours(raw_fatigue: float) -> float:
    threshold_raw = -RAW_FATIGUE_SCORE_SCALE * math.log(
        1 - (TRAINABLE_FATIGUE_THRESHOLD / 100.0),
    )
    if raw_fatigue <= threshold_raw:
        return 0.0
    return FATIGUE_HALF_LIFE_HOURS * math.log(raw_fatigue / threshold_raw, 2)


def _state_from_accumulator(
    muscle: str,
    acc: _Accumulator,
    generated_at: datetime,
) -> dict[str, Any]:
    fatigue_score = int(round(_raw_fatigue_to_score(acc.raw_fatigue)))
    percent = max(0, min(100, 100 - fatigue_score))
    last_hit_at = acc.last_hit_at
    hours_since_last_hit = (
        max(0.0, (generated_at - last_hit_at).total_seconds() / HOUR_SECONDS)
        if last_hit_at is not None
        else None
    )
    return {
        "muscle": muscle,
        "label": RECOVERY_MUSCLE_LABELS[muscle],
        "stage": _classify_stage(fatigue_score),
        "percent": percent,
        "fatigue_score": fatigue_score,
        "confidence": _resolve_confidence(acc),
        "contributing_sets": acc.high_sets + acc.medium_sets + acc.low_sets,
        "hours_since_last_hit": hours_since_last_hit,
        "last_hit_at": last_hit_at.isoformat() if last_hit_at else None,
        "ready_in_hours": _ready_in_hours(acc.raw_fatigue),
    }


def _format_hours(hours: float | None) -> str:
    if hours is None:
        return "no recent hit"
    if hours < 1:
        return f"{max(1, round(hours * 60))}m ago"
    if hours < 48:
        return f"{round(hours)}h ago"
    days = hours / 24
    return f"{days:.1f}d ago" if days < 10 else f"{round(days)}d ago"


def _format_ready_in(hours: float) -> str:
    if hours <= 0:
        return "now"
    if hours < 24:
        return f"in about {max(1, round(hours))}h"
    days = hours / 24
    return f"in about {days:.1f}d" if days < 10 else f"in about {round(days)}d"


def _format_state_line(state: Mapping[str, Any]) -> str:
    return (
        f"- {state['label']}: {state['stage']}, {state['percent']}% recovered, "
        f"fatigue {state['fatigue_score']}/100, confidence {state['confidence']}, "
        f"{state['contributing_sets']} contributing sets, last hit "
        f"{_format_hours(state['hours_since_last_hit'])}, next hard training "
        f"{_format_ready_in(float(state['ready_in_hours']))}."
    )


__all__ = [
    "RecoveryMapPromptContext",
    "build_prompt_context",
    "unavailable_context",
]
