"""Program Agent V2 Step 1 — golden clients loader and Week-1 rule checker.

Scores a Week-1-shaped payload against hard rules. Soft ``coach_notes`` are
never scored. Does not touch live plan delivery.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Mapping, Optional, Sequence

from app.data import exercise_catalog as cat
from app.services import coaching_goal_prescriptions as rx

_GOLDEN_PATH = (
    Path(__file__).resolve().parents[2]
    / "data"
    / "program_agent_v2"
    / "golden_clients.json"
)

# Aliases → canonical FitFo split codes (workout_programming_spec.json).
_SPLIT_ALIASES: dict[str, frozenset[str]] = {
    "5_PPLUL": frozenset({"5_PPLUL", "ppl_ul", "ppl_upper_lower", "ppl"}),
    "4_ULUL": frozenset({"4_ULUL", "upper_lower", "ul"}),
    "3_ULFB": frozenset({"3_ULFB", "upper_lower_fb", "ul_fb"}),
    "2_FBFB": frozenset({"2_FBFB", "full_body", "fb"}),
    "6_PPLPPL": frozenset({"6_PPLPPL", "ppl_x2", "ppl"}),
    "6_PPLCBSL": frozenset({"6_PPLCBSL", "ppl"}),
    "6_CBSLCBSL": frozenset({"6_CBSLCBSL", "ppl"}),
    "5_CBSLUL": frozenset({"5_CBSLUL"}),
}

# Bodyweight IDs that are fine even in a full gym.
_FULL_GYM_OK_BODYWEIGHT = frozenset({
    "pull_up", "chin_up", "chest_dip", "tricep_dip",
    "plank", "hanging_leg_raise", "crunch", "russian_twist",
    "ab_wheel", "back_extension", "nordic_curl",
})

# Strange BW substitutes that should not appear when full_gym is available.
_FULL_GYM_STRANGE_BODYWEIGHT = frozenset({
    "push_up", "diamond_push_up", "knee_push_up", "close_grip_push_up",
})

_CORE_GROUPS = frozenset({"core", "abs"})

_WEAK_POINT_HINTS: dict[str, tuple[str, ...]] = {
    "shoulders": (
        "lateral", "side_raise", "rear_delt", "face_pull", "overhead_press",
        "shoulder_press", "delt", "arnold",
    ),
    "arms": (
        "curl", "tricep", "triceps", "extension", "pressdown", "pushdown",
        "skull", "hammer_curl", "preacher",
    ),
    "glutes": ("hip_thrust", "glute", "kickback", "abduction", "hip_extension"),
    "hamstrings": ("rdl", "romanian", "leg_curl", "hamstring", "nordic", "good_morning"),
    "hams": ("rdl", "romanian", "leg_curl", "hamstring", "nordic", "good_morning"),
}

_ROLE_HINT_ALIASES: dict[str, tuple[str, ...]] = {
    "primary_press": ("press", "bench", "chest_press"),
    "lateral_delt_isolation": ("lateral", "side_raise"),
    "triceps_isolation": ("tricep", "triceps", "pressdown", "pushdown", "extension", "skull"),
    "squat": ("squat", "leg_press", "hack"),
    "hinge": ("rdl", "deadlift", "hinge", "good_morning"),
    "hip_hinge": ("rdl", "deadlift", "hinge", "good_morning"),
    "press": ("press", "bench"),
    "knee_dominant": ("squat", "leg_press", "lunge", "split_squat", "hack", "leg_extension"),
    "knee_flexion": ("leg_curl", "nordic", "hamstring"),
    "glute": ("hip_thrust", "glute", "kickback"),
    "leg_press": ("leg_press",),
    "machine": ("machine", "leg_press", "hack", "pec_deck", "lat_pulldown", "cable"),
}


@dataclass(frozen=True)
class GoldenClient:
    id: str
    label: str
    context: dict[str, Any]
    expect: dict[str, Any]
    coach_notes: str = ""


@dataclass
class GoldenScore:
    client_id: str
    passed: bool
    failures: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


@lru_cache(maxsize=1)
def _raw_golden() -> dict[str, Any]:
    with _GOLDEN_PATH.open(encoding="utf-8") as fh:
        data = json.load(fh)
    if not isinstance(data, dict) or not isinstance(data.get("clients"), list):
        raise ValueError(f"Invalid golden clients file: {_GOLDEN_PATH}")
    return data


def load_golden_clients() -> list[GoldenClient]:
    """Load the fixed Step 1 golden set."""
    out: list[GoldenClient] = []
    for row in _raw_golden()["clients"]:
        if not isinstance(row, Mapping):
            continue
        cid = str(row.get("id") or "").strip()
        if not cid:
            continue
        out.append(
            GoldenClient(
                id=cid,
                label=str(row.get("label") or cid),
                context=dict(row.get("context") or {}),
                expect=dict(row.get("expect") or {}),
                coach_notes=str(row.get("coach_notes") or ""),
            )
        )
    return out


def get_golden_client(client_id: str) -> Optional[GoldenClient]:
    needle = (client_id or "").strip()
    for client in load_golden_clients():
        if client.id == needle:
            return client
    return None


def score_week(client: GoldenClient, week_payload: Mapping[str, Any]) -> GoldenScore:
    """Score a Week-1 payload against the client's hard rules."""
    failures: list[str] = []
    warnings: list[str] = []
    expect = client.expect
    workouts = _extract_workouts(week_payload)
    split = _extract_split(week_payload)
    exercises = _all_exercises(workouts)

    if "workout_count" in expect:
        want = int(expect["workout_count"])
        if len(workouts) != want:
            failures.append(f"workout_count: got {len(workouts)}, want {want}")

    if expect.get("split_family"):
        allowed = {_norm(x) for x in expect["split_family"]}
        expanded = set(allowed)
        for code, aliases in _SPLIT_ALIASES.items():
            if allowed & aliases or _norm(code) in allowed:
                expanded |= {_norm(a) for a in aliases}
                expanded.add(_norm(code))
        if not split:
            failures.append("split_family: missing split on payload")
        elif _norm(split) not in expanded:
            failures.append(f"split_family: got {split!r}, allowed {sorted(allowed)}")

    if "max_session_minutes" in expect:
        budget = int(expect["max_session_minutes"])
        for i, wo in enumerate(workouts):
            mins = _workout_minutes(wo)
            if mins is not None and mins > budget:
                failures.append(
                    f"max_session_minutes: workout[{i}] duration {mins} > {budget}"
                )

    if "max_exercises_per_workout" in expect:
        cap = int(expect["max_exercises_per_workout"])
        for i, wo in enumerate(workouts):
            n = len(_workout_exercises(wo))
            if n > cap:
                failures.append(
                    f"max_exercises_per_workout: workout[{i}] has {n} > {cap}"
                )

    if expect.get("house_failure_protocol"):
        failures.extend(_check_house_failure_protocol(exercises))

    if expect.get("forbid_bodyweight_when_full_gym"):
        equipment = {_norm(e) for e in (client.context.get("equipment") or [])}
        if "full_gym" in equipment:
            failures.extend(_check_strange_bodyweight(exercises))

    for eid in expect.get("forbid_exercise_ids") or []:
        needle = _norm(eid)
        for ex in exercises:
            if _exercise_id(ex) == needle:
                failures.append(f"forbid_exercise_ids: found {eid}")

    for substr in expect.get("forbid_exercise_name_substrings") or []:
        needle = _norm(substr)
        if not needle:
            continue
        for ex in exercises:
            if needle in _norm(_exercise_name(ex)):
                failures.append(
                    f"forbid_exercise_name_substrings: {substr!r} in {_exercise_name(ex)!r}"
                )

    if expect.get("require_exercise_order") == "compounds_before_isolation":
        failures.extend(_check_compound_before_isolation(workouts))

    for wp in expect.get("require_weak_point_emphasis") or []:
        if _count_weak_point_hits(exercises, str(wp)) < 1:
            failures.append(f"require_weak_point_emphasis: no direct work for {wp}")

    if "min_shoulder_direct_slots_per_week" in expect:
        n = _count_weak_point_hits(exercises, "shoulders")
        want = int(expect["min_shoulder_direct_slots_per_week"])
        if n < want:
            failures.append(f"min_shoulder_direct_slots_per_week: got {n}, want ≥ {want}")

    if "min_arm_direct_slots_per_week" in expect:
        n = _count_weak_point_hits(exercises, "arms")
        want = int(expect["min_arm_direct_slots_per_week"])
        if n < want:
            failures.append(f"min_arm_direct_slots_per_week: got {n}, want ≥ {want}")

    if "min_glute_ham_direct_slots_per_week" in expect:
        n = (
            _count_weak_point_hits(exercises, "glutes")
            + _count_weak_point_hits(exercises, "hamstrings")
        )
        want = int(expect["min_glute_ham_direct_slots_per_week"])
        if n < want:
            failures.append(
                f"min_glute_ham_direct_slots_per_week: got {n}, want ≥ {want}"
            )

    for hint in expect.get("require_role_coverage_hints") or []:
        if not _role_hint_present(exercises, str(hint)):
            # Soft until Step 4 roles exist — warn, don't fail, unless role field matches.
            warnings.append(f"require_role_coverage_hints: weak/missing {hint}")

    return GoldenScore(
        client_id=client.id,
        passed=not failures,
        failures=failures,
        warnings=warnings,
    )


# ── Payload helpers ───────────────────────────────────────────────────────────


def _extract_workouts(payload: Mapping[str, Any]) -> list[dict[str, Any]]:
    week = payload.get("week")
    if isinstance(week, Mapping) and isinstance(week.get("workouts"), list):
        return [w for w in week["workouts"] if isinstance(w, Mapping)]

    weeks = payload.get("weeks")
    if isinstance(weeks, list) and weeks:
        first = weeks[0]
        if isinstance(first, Mapping) and isinstance(first.get("workouts"), list):
            return [w for w in first["workouts"] if isinstance(w, Mapping)]

    if isinstance(payload.get("workouts"), list):
        return [w for w in payload["workouts"] if isinstance(w, Mapping)]
    return []


def _extract_split(payload: Mapping[str, Any]) -> str:
    for key in ("split", "split_code"):
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    meta = payload.get("metadata")
    if isinstance(meta, Mapping):
        for key in ("split", "split_code"):
            val = meta.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        gen = meta.get("generation")
        if isinstance(gen, Mapping):
            for key in ("split", "split_code"):
                val = gen.get(key)
                if isinstance(val, str) and val.strip():
                    return val.strip()
    week = payload.get("week")
    if isinstance(week, Mapping):
        for key in ("split", "split_code"):
            val = week.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
    return ""


def _workout_exercises(wo: Mapping[str, Any]) -> list[dict[str, Any]]:
    raw = wo.get("exercises") or []
    if not isinstance(raw, list):
        return []
    return [e for e in raw if isinstance(e, Mapping)]


def _all_exercises(workouts: Sequence[Mapping[str, Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for wo in workouts:
        out.extend(_workout_exercises(wo))
    return out


def _workout_minutes(wo: Mapping[str, Any]) -> Optional[int]:
    for key in ("duration", "duration_min", "session_minutes", "time_per_session"):
        val = wo.get(key)
        try:
            mins = int(val)
            if 1 <= mins <= 180:
                return mins
        except (TypeError, ValueError):
            continue
    return None


def _exercise_id(ex: Mapping[str, Any]) -> str:
    for key in ("exercise_id", "spec_exercise_id", "id", "catalog_id"):
        val = ex.get(key)
        if isinstance(val, str) and val.strip():
            return _norm(val)
    return ""


def _exercise_name(ex: Mapping[str, Any]) -> str:
    return str(ex.get("name") or ex.get("title") or "")


def _exercise_role(ex: Mapping[str, Any]) -> str:
    return _norm(ex.get("role") or ex.get("slot_role") or "")


def _norm(value: object) -> str:
    return str(value or "").strip().lower().replace("-", "_").replace(" ", "_")


# ── Rule implementations ─────────────────────────────────────────────────────


def _parse_sets(raw: object) -> Optional[int]:
    if raw is None:
        return None
    if isinstance(raw, int):
        return raw
    s = str(raw).strip()
    if s.isdigit():
        return int(s)
    m = re.match(r"^(\d+)", s)
    return int(m.group(1)) if m else None


def _parse_rep_hi(raw: object) -> Optional[int]:
    s = str(raw or "").strip().lower()
    if not s or s in {"amrap", "failure"}:
        return None
    if "-" in s:
        _, _, hi = s.partition("-")
        hi = hi.strip()
        return int(hi) if hi.isdigit() else None
    return int(s) if s.isdigit() else None


def _check_house_failure_protocol(exercises: Sequence[Mapping[str, Any]]) -> list[str]:
    failures: list[str] = []
    allowed_reps = {
        rx.FAILURE_COMPOUND_REPS,
        rx.FAILURE_ACCESSORY_REPS,
        rx.FAILURE_SMALL_ISOLATION_REPS,
        "3-5",
        "5-6",
        "3-6",
        "6-8",
        "6-10",
    }
    for ex in exercises:
        name = _exercise_name(ex) or _exercise_id(ex) or "?"
        sets = _parse_sets(ex.get("sets"))
        if sets is not None and sets != rx.FAILURE_SETS:
            failures.append(f"house_failure_protocol: {name} sets={sets}, want {rx.FAILURE_SETS}")
        reps = str(ex.get("reps") or "").strip()
        hi = _parse_rep_hi(reps)
        if hi is not None and hi > rx.FAILURE_MAX_REPS:
            failures.append(
                f"house_failure_protocol: {name} reps={reps} exceeds max {rx.FAILURE_MAX_REPS}"
            )
        if reps and reps not in allowed_reps and hi is not None and hi <= rx.FAILURE_MAX_REPS:
            # Accept alternate but capped bands without failing hard.
            pass
        elif reps and reps not in allowed_reps and hi is None:
            failures.append(f"house_failure_protocol: {name} unreadable reps={reps!r}")
    return failures


def _catalog_entry(ex: Mapping[str, Any]) -> Optional[cat.ExerciseEntry]:
    eid = _exercise_id(ex)
    if eid:
        entry = cat.get_by_id(eid)
        if entry is not None:
            return entry
    name = _exercise_name(ex)
    if not name:
        return None
    match = cat.match_exercise(name)
    return match.entry if match else None


def _is_bodyweight_only(entry: cat.ExerciseEntry) -> bool:
    eqs = {_norm(e) for e in entry.equipment}
    return bool(eqs) and eqs <= {"bodyweight"}


def _check_strange_bodyweight(exercises: Sequence[Mapping[str, Any]]) -> list[str]:
    failures: list[str] = []
    for ex in exercises:
        eid = _exercise_id(ex)
        name = _exercise_name(ex)
        if eid in _FULL_GYM_STRANGE_BODYWEIGHT or "push_up" in eid:
            if eid not in _FULL_GYM_OK_BODYWEIGHT:
                failures.append(
                    f"forbid_bodyweight_when_full_gym: strange BW {eid or name}"
                )
                continue
        entry = _catalog_entry(ex)
        if entry is None:
            continue
        if entry.id in _FULL_GYM_OK_BODYWEIGHT:
            continue
        if entry.coarse_group in _CORE_GROUPS:
            continue
        if _is_bodyweight_only(entry) and entry.movement == "isolation":
            failures.append(
                f"forbid_bodyweight_when_full_gym: bodyweight isolation {entry.id}"
            )
        if entry.id in _FULL_GYM_STRANGE_BODYWEIGHT:
            failures.append(
                f"forbid_bodyweight_when_full_gym: strange BW {entry.id}"
            )
    return failures


def _movement_kind(ex: Mapping[str, Any]) -> str:
    role = _exercise_role(ex)
    if "core" in role or "abs" in role:
        return "core"
    if role in {"main", "compound"} or "press" in role or "squat" in role or "hinge" in role:
        if "isolation" in role:
            return "isolation"
        return "compound"
    if "isolation" in role:
        return "isolation"
    entry = _catalog_entry(ex)
    if entry is not None:
        if entry.coarse_group in _CORE_GROUPS:
            return "core"
        return "compound" if entry.movement == "compound" else "isolation"
    # Name heuristics
    blob = f"{_exercise_id(ex)} {_exercise_name(ex)}"
    if any(k in _norm(blob) for k in ("plank", "crunch", "abs", "leg_raise")):
        return "core"
    if any(k in _norm(blob) for k in ("curl", "raise", "extension", "fly", "pressdown", "pushdown")):
        return "isolation"
    return "compound"


def _check_compound_before_isolation(workouts: Sequence[Mapping[str, Any]]) -> list[str]:
    failures: list[str] = []
    for i, wo in enumerate(workouts):
        seen_isolation = False
        for ex in _workout_exercises(wo):
            kind = _movement_kind(ex)
            if kind == "core":
                continue
            if kind == "isolation":
                seen_isolation = True
            elif kind == "compound" and seen_isolation:
                failures.append(
                    f"require_exercise_order: workout[{i}] compound after isolation "
                    f"({_exercise_name(ex) or _exercise_id(ex)})"
                )
                break
    return failures


def _text_blob(ex: Mapping[str, Any]) -> str:
    return _norm(
        f"{_exercise_id(ex)} {_exercise_name(ex)} {_exercise_role(ex)}"
    )


def _count_weak_point_hits(exercises: Sequence[Mapping[str, Any]], weak_point: str) -> int:
    hints = _WEAK_POINT_HINTS.get(_norm(weak_point), ())
    if not hints:
        hints = (_norm(weak_point),)
    count = 0
    for ex in exercises:
        blob = _text_blob(ex)
        if any(h in blob for h in hints):
            count += 1
    return count


def _role_hint_present(exercises: Sequence[Mapping[str, Any]], hint: str) -> bool:
    key = _norm(hint)
    needles = _ROLE_HINT_ALIASES.get(key, (key,))
    for ex in exercises:
        blob = _text_blob(ex)
        if any(n in blob for n in needles):
            return True
        if key and key == _exercise_role(ex):
            return True
    return False
