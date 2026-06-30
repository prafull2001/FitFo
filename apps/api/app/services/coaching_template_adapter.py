"""Deterministic template adapter: maps a Jacob program Template + ClientTrainingProfile
to an AdaptedProgramDraft that Task 5 can turn into a scheduled program.

No FastAPI or DB dependency — import only app.data and app.services.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

from app.data import exercise_catalog as cat
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile

# pain_flag -> substitution_group -> ordered candidate catalog ids (first resolvable wins)
SUBSTITUTIONS: dict[str, dict[str, list[str]]] = {
    "shoulder": {
        "vertical_push": ["machine_shoulder_press", "lateral_raise"],
        "horizontal_push": ["machine_chest_press", "db_bench_press"],
        "incline_push": ["machine_chest_press", "incline_db_press"],
        "triceps": ["tricep_pushdown"],
    },
    "lower_back": {
        "hinge": ["leg_curl", "back_extension", "hip_thrust"],
        "squat": ["leg_press", "hack_squat", "goblet_squat"],
        "horizontal_pull": ["seated_cable_row", "db_row"],
    },
    "knee": {
        "squat": ["leg_press", "goblet_squat"],
        "lunge": ["leg_press", "step_up"],
    },
    "hip": {
        "squat": ["leg_press", "hack_squat"],
        "lunge": ["leg_press", "step_up"],
    },
    "elbow": {
        "triceps": ["tricep_pushdown"],
        "biceps": ["cable_curl"],
    },
}

# Exercises a client explicitly avoids -> specific catalog exercise id(s) that should be displaced.
# Only exercises whose exercise_id is in this set will be substituted for a given avoid token.
_AVOID_TO_IDS: dict[str, frozenset[str]] = {
    "barbell_squat":               frozenset({"back_squat"}),
    "deadlift_rdl":                frozenset({"romanian_deadlift", "deadlift"}),
    "bench_press":                 frozenset({"bb_bench_press"}),
    "overhead_press":              frozenset({"overhead_press"}),
    "pullups":                     frozenset({"pull_up"}),
    "lunges_bulgarian_split_squats": frozenset({"bulgarian_split_squat", "walking_lunge"}),
    "leg_press":                   frozenset({"leg_press"}),
    "hack_squat":                  frozenset({"hack_squat"}),
    "dips":                        frozenset({"tricep_dip", "chest_dip"}),
}

# Equipment-class fallbacks when a machine/cable exercise can't run.
_NO_MACHINE_SUBS: dict[str, list[str]] = {
    "leg_press": ["goblet_squat", "bulgarian_split_squat"],
    "hack_squat": ["goblet_squat", "bulgarian_split_squat"],
    "hip_adduction": ["bulgarian_split_squat"],
    "hip_abduction": ["bulgarian_split_squat"],
    "pec_deck": ["db_fly", "push_up"],
    "leg_curl": ["nordic_curl", "romanian_deadlift"],
    "machine_chest_press": ["db_bench_press"],
    "machine_shoulder_press": ["db_shoulder_press"],
    "lat_pulldown": ["pull_up", "db_row"],
    "seated_cable_row": ["db_row"],
    "cable_lateral_raise": ["lateral_raise"],
    "tricep_pushdown": ["overhead_tricep_extension", "skull_crusher"],
    "face_pull": ["rear_delt_fly"],
    "cable_curl": ["db_curl", "barbell_curl"],
    "cable_fly": ["db_fly"],
}


@dataclass
class AdaptedProgramDraft:
    name: str
    description: str
    weeks: list[dict]
    scheduled_workouts: list[dict]
    sessions_per_week: int
    time_per_session: int
    equipment: Optional[str]
    metadata: dict
    warnings: list[str] = field(default_factory=list)
    adaptation_summary: list[str] = field(default_factory=list)


def _resolve(eid: Optional[str], name: str) -> Optional[cat.ExerciseEntry]:
    if eid:
        entry = cat.get_by_id(eid)
        if entry is not None:
            return entry
    match = cat.match_exercise(name)
    return match.entry if match is not None else None


def _equipment_tokens(profile: ClientTrainingProfile) -> set[str]:
    return {str(e).lower() for e in profile.equipment}


def _has_machines(profile: ClientTrainingProfile) -> bool:
    toks = _equipment_tokens(profile)
    return bool(toks & {"machine", "machines", "full_commercial_gym", "full_gym"})


def _has_cables(profile: ClientTrainingProfile) -> bool:
    toks = _equipment_tokens(profile)
    return bool(toks & {"cable", "cables", "full_commercial_gym", "full_gym"})


def _first_resolvable(ids: Sequence[str]) -> Optional[cat.ExerciseEntry]:
    for cid in ids:
        e = cat.get_by_id(cid)
        if e is not None:
            return e
    return None


def _week_label_and_intensity(week: int, length: int, deload_week: Optional[int]) -> tuple[str, str]:
    if deload_week and week == deload_week:
        return "Deload", "2 sets, stop 2-3 reps shy of failure, hold the weights."
    if week <= 2:
        return "Foundation", "Last set to 1 rep shy; dial in form and loads."
    if length and week >= length - 1:
        return "Performance", "Last set to true failure; push for rep PRs."
    return "Build", "Last set to failure; add reps each session."


def _generic_group_sub(group: str, exclude: frozenset[str] = frozenset()) -> Optional[cat.ExerciseEntry]:
    fallback: dict[str, list[str]] = {
        "squat": ["leg_press", "goblet_squat"],
        "hinge": ["romanian_deadlift", "back_extension"],
        "horizontal_push": ["db_bench_press", "push_up"],
        "vertical_push": ["db_shoulder_press", "machine_shoulder_press"],
        "vertical_pull": ["lat_pulldown", "pull_up", "db_row"],
        "lunge": ["bulgarian_split_squat", "step_up"],
        "triceps": ["tricep_pushdown", "overhead_tricep_extension"],
        "biceps": ["db_curl", "barbell_curl"],
    }
    candidates = [cid for cid in fallback.get(group, []) if cid not in exclude]
    return _first_resolvable(candidates)


def _adapt_exercise(ex: lib.TemplateExercise, profile: ClientTrainingProfile,
                    summary: list[str], warnings: list[str]) -> dict:
    chosen_id = ex.exercise_id
    chosen_name = ex.exercise_name
    swapped = False

    # 1) explicit avoids — only displace the specific exercise id(s) the client named
    for avoid in profile.exercises_to_avoid:
        avoided_ids = _AVOID_TO_IDS.get(avoid, frozenset())
        if chosen_id in avoided_ids:
            # Substitute within the exercise's substitution group, excluding both the
            # avoided id and the current id so we never self-substitute.
            exclude = avoided_ids | {chosen_id}
            sub = _generic_group_sub(ex.substitution_group, exclude)
            if sub is not None and sub.id != chosen_id:
                summary.append(f"Substituted '{chosen_name}' for '{sub.name}' (you asked to avoid {avoid}).")
                chosen_id, chosen_name, swapped = sub.id, sub.name, True
            else:
                warnings.append(f"Could not find a suitable substitute for '{chosen_name}' (avoid {avoid}); left in place for coach review.")
            break

    # 2) pain flags — swap if the exercise's substitution_group is flagged
    if not swapped:
        for flag in profile.pain_flags:
            group_map = SUBSTITUTIONS.get(flag, {})
            if ex.substitution_group in group_map:
                sub = _first_resolvable(group_map[ex.substitution_group])
                if sub is not None and sub.id != chosen_id:
                    summary.append(
                        f"Substituted '{chosen_name}' for '{sub.name}' to protect your {flag}."
                    )
                    chosen_id, chosen_name, swapped = sub.id, sub.name, True
                    break

    # 3) equipment availability — swap machine/cable-only exercises when equipment unavailable
    entry = _resolve(chosen_id, chosen_name)
    needs_machine = (
        entry is not None and bool(entry.equipment)
        and all(eq in {"machine"} for eq in entry.equipment)
    )
    needs_cable = (
        entry is not None and bool(entry.equipment)
        and all(eq in {"cable"} for eq in entry.equipment)
    )
    if (needs_machine and not _has_machines(profile)) or (needs_cable and not _has_cables(profile)):
        sub = _first_resolvable(_NO_MACHINE_SUBS.get(chosen_id or "", []))
        if sub is not None:
            summary.append(f"Substituted '{chosen_name}' for '{sub.name}' (no machine/cable available).")
            chosen_id, chosen_name = sub.id, sub.name
            entry = sub
        else:
            warnings.append(f"'{chosen_name}' needs equipment you may not have; left in place for coach review.")

    if entry is None:
        warnings.append(f"'{chosen_name}' did not resolve to a catalog exercise.")
        chosen_id = None

    return {
        "name": chosen_name,
        "exercise_id": chosen_id,
        "sets": ex.sets,
        "reps": ex.rep_range,
        "rest_sec": ex.rest_seconds_max,
        "notes": ex.cue,
        "priority_slot": ex.priority_slot,
        "substitution_group": ex.substitution_group,
    }


def _bias_weak_points(adapted: list[dict], weak_points: Sequence[str]) -> list[dict]:
    if not adapted:
        return adapted
    head, tail = adapted[:1], adapted[1:]  # keep main compound first
    wp = set(weak_points)
    prioritized = [e for e in tail if _matches_weak_point(e, wp)]
    rest = [e for e in tail if not _matches_weak_point(e, wp)]
    return head + prioritized + rest


def _matches_weak_point(ex: dict, wp: set[str]) -> bool:
    group = ex.get("substitution_group", "")
    mapping: dict[str, set[str]] = {
        "glutes": {"hinge", "squat"}, "back": {"vertical_pull", "horizontal_pull", "rear_delt"},
        "chest": {"horizontal_push", "incline_push", "fly"}, "arms": {"biceps", "triceps"},
        "shoulders": {"vertical_push", "lateral_raise", "rear_delt"},
        "hamstrings": {"hinge", "hamstring"}, "quads": {"squat"},
        "calves": {"calf"}, "core": {"core"},
    }
    return any(group in mapping.get(w, set()) for w in wp)


def _cardio_for(profile: ClientTrainingProfile, template: lib.Template) -> dict:
    rules = dict(template.cardio_rules)
    if profile.current_steps == "under_3k":
        rules["steps_per_day"] = "start 6000-8000, ramp up"
    if profile.cardio_preference == "no_cardio":
        rules["note"] = "Client declined cardio; still recommend daily steps."
    return rules


def _default_days(n: int) -> list[int]:
    return {1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5],
            5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 4, 5, 6]}.get(max(1, min(6, n)), [0, 2, 4])


def _poor_recovery(recovery: dict) -> bool:
    return (str(recovery.get("sleep") or "") == "under_5"
            or str(recovery.get("stress") or "") == "high"
            or str(recovery.get("soreness") or "") == "soreness_affects_workouts")


def adapt_template_to_client(
    template: lib.Template,
    client_profile: ClientTrainingProfile,
    recent_logs: Optional[Sequence[Mapping[str, Any]]] = None,
    checkins: Optional[Sequence[Mapping[str, Any]]] = None,
) -> AdaptedProgramDraft:
    summary: list[str] = []
    warnings: list[str] = []

    # Session-length cap: for under_45 cap accessories at 5 exercises per session.
    cap = 5 if client_profile.session_length == "under_45" else None
    drop_one_accessory = _poor_recovery(client_profile.recovery)
    if drop_one_accessory:
        summary.append("Reduced accessory volume by one set due to limited recovery.")

    # Build the adapted day blueprints once (weekly structure is fixed).
    blueprint_days: list[dict] = []
    for day in template.days:
        adapted = [
            _adapt_exercise(ex, client_profile, summary, warnings)
            for ex in day.exercises
        ]
        # Weak-point priority: move a matching accessory earlier (after main lift).
        if client_profile.weak_points:
            adapted = _bias_weak_points(adapted, client_profile.weak_points)
        if cap is not None and len(adapted) > cap:
            # keep required/compound first, drop lowest-priority accessories
            adapted = adapted[:cap]
            summary.append(f"Capped {day.day_name} to {cap} exercises for your time budget.")
        muscles = sorted({m for ex in day.exercises for m in ex.muscle_groups})
        blueprint_days.append({"day_name": day.day_name, "muscles": muscles, "exercises": adapted})

    days_idx = list(client_profile.available_days) or _default_days(template.days_per_week)
    deload_week: Optional[int] = None
    if isinstance(template.deload_rules, dict):
        val = template.deload_rules.get("week")
        if isinstance(val, int):
            deload_week = val

    weeks: list[dict] = []
    scheduled: list[dict] = []
    for week in range(1, template.length_weeks + 1):
        label, intensity_note = _week_label_and_intensity(week, template.length_weeks, deload_week)
        workouts: list[dict] = []
        for di, bp in enumerate(blueprint_days):
            weekday = days_idx[di % len(days_idx)]
            ex_rows = []
            for j, ex in enumerate(bp["exercises"]):
                sets = ex["sets"]
                if label == "Deload":
                    sets = max(2, sets - 1)
                elif drop_one_accessory and j > 0 and sets > 1:
                    sets = sets - 1
                ex_rows.append({
                    "name": ex["name"],
                    "exercise_id": ex["exercise_id"],
                    "sets": str(sets),
                    "reps": ex["reps"],
                    "rest_sec": ex["rest_sec"],
                    "notes": (intensity_note if j == 0 else ex["notes"]),
                })
            workouts.append({
                "day": di + 1,
                "name": bp["day_name"],
                "duration": template.session_length_minutes,
                "weekday": weekday,
                "exercises": ex_rows,
            })
            primary = ex_rows[0] if ex_rows else {"sets": "3", "reps": "8-12"}
            scheduled.append({
                "week": week,
                "day": di + 1,
                "weekday": weekday,
                "label": bp["day_name"],
                "muscles": bp["muscles"],
                "sets": int(str(primary["sets"]).split("-")[0] or "3"),
                "reps": primary["reps"],
                "duration": template.session_length_minutes,
                "exercises": ex_rows,   # structured dicts (Task 5 plan-builder handles these)
                "note": intensity_note,
            })
        weeks.append({"week": week, "label": f"Week {week} · {label}", "workouts": workouts})

    if client_profile.needs_human_review:
        warnings.append("Profile flagged for human review (pain + multiple restrictions + low intensity comfort).")

    equip_str = ", ".join(client_profile.equipment) if client_profile.equipment else None
    return AdaptedProgramDraft(
        name=template.name,
        description=template.program_summary,
        weeks=weeks,
        scheduled_workouts=scheduled,
        sessions_per_week=template.days_per_week,
        time_per_session=template.session_length_minutes,
        equipment=equip_str,
        metadata={
            "source": "jacob_template_first",
            "template_id": template.template_id,
            "template_name": template.name,
            "split_type": template.split_type,
            "progression_rules": template.progression_rules,
            "cardio_rules": _cardio_for(client_profile, template),
            "nutrition_pairing": template.nutrition_pairing,
            "deload_rules": template.deload_rules,
            "coach_notes": list(template.coach_notes),
            "training_days": days_idx,
        },
        warnings=warnings,
        adaptation_summary=summary,
    )


def to_program_payload(draft: AdaptedProgramDraft) -> dict:
    return {
        "name": draft.name,
        "description": draft.description,
        "weeks": draft.weeks,
        "scheduled_workouts": draft.scheduled_workouts,
        "sessions_per_week": draft.sessions_per_week,
        "time_per_session": draft.time_per_session,
        "equipment": draft.equipment,
        "metadata": draft.metadata,
    }
