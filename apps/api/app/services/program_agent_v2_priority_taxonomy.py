"""Shared Program Agent V2 priority → muscle taxonomy (Steps 5 and 8).

Versioned, explicit, deterministic. No fuzzy/AI matching.
"""

from __future__ import annotations

from typing import Iterable

from app.services.program_agent_v2_exercise_catalog import normalize_name

PRIORITY_TAXONOMY_VERSION = "program_agent_v2_priority_taxonomy_v1"

# Canonical questionnaire / focus tokens → catalog primary muscle tokens.
PRIORITY_TO_MUSCLES: dict[str, frozenset[str]] = {
    "shoulders": frozenset({"front_delts", "lateral_delts", "rear_delts"}),
    "shoulder": frozenset({"front_delts", "lateral_delts", "rear_delts"}),
    "delts": frozenset({"front_delts", "lateral_delts", "rear_delts"}),
    "arms": frozenset({"biceps", "triceps"}),
    "arm": frozenset({"biceps", "triceps"}),
    "chest": frozenset({"chest"}),
    "back": frozenset({"lats", "upper_back"}),
    "lats": frozenset({"lats"}),
    "upper_back": frozenset({"upper_back"}),
    "glutes": frozenset({"glutes"}),
    "glute": frozenset({"glutes"}),
    "hamstrings": frozenset({"hamstrings"}),
    "hams": frozenset({"hamstrings"}),
    "quads": frozenset({"quads"}),
    "quad": frozenset({"quads"}),
    "calves": frozenset({"calves"}),
    "calf": frozenset({"calves"}),
    "biceps": frozenset({"biceps"}),
    "triceps": frozenset({"triceps"}),
    "front_delts": frozenset({"front_delts"}),
    "lateral_delts": frozenset({"lateral_delts"}),
    "rear_delts": frozenset({"rear_delts"}),
}


def normalize_priority_token(raw: object) -> str:
    if not isinstance(raw, str):
        return ""
    token = normalize_name(raw).replace(" ", "_").strip("_")
    return token


def expand_priority_to_muscles(priority: object) -> frozenset[str]:
    """Expand a client priority/focus token to catalog primary muscle tokens."""
    token = normalize_priority_token(priority)
    if not token:
        return frozenset()
    if token in PRIORITY_TO_MUSCLES:
        return PRIORITY_TO_MUSCLES[token]
    # Literal catalog muscle token fallback.
    return frozenset({token})


def client_priority_tokens(raw_priorities: Iterable[object]) -> tuple[str, ...]:
    """Sorted unique normalized priority tokens from weak points / focus areas."""
    out: list[str] = []
    seen: set[str] = set()
    for raw in raw_priorities:
        token = normalize_priority_token(raw)
        if not token or token in seen:
            continue
        seen.add(token)
        out.append(token)
    return tuple(sorted(out))


def priority_muscle_universe(raw_priorities: Iterable[object]) -> frozenset[str]:
    """All catalog muscles implied by the client's priority/focus tokens."""
    muscles: set[str] = set()
    for token in client_priority_tokens(raw_priorities):
        muscles.update(expand_priority_to_muscles(token))
    return frozenset(muscles)


def exercise_covers_priority(
    *,
    primary_muscles: Iterable[str],
    priority: object,
) -> bool:
    """True when any primary muscle overlaps the expanded priority set."""
    wanted = expand_priority_to_muscles(priority)
    if not wanted:
        return False
    have = {normalize_priority_token(m) for m in primary_muscles}
    return bool(have & set(wanted))


def primary_muscles_match_any_priority(
    *,
    primary_muscles: Iterable[str],
    raw_priorities: Iterable[object],
) -> bool:
    universe = priority_muscle_universe(raw_priorities)
    if not universe:
        return False
    have = {normalize_priority_token(m) for m in primary_muscles}
    return bool(have & set(universe))
