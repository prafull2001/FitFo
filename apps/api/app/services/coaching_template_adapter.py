"""Deterministic template adapter: maps a Jacob program Template + ClientTrainingProfile
to an AdaptedProgramDraft that Task 5 can turn into a scheduled program.

No FastAPI or DB dependency — import only app.data and app.services.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

from app.data import exercise_catalog as cat
from app.services import coaching_goal_anchors as ga
from app.services import coaching_goal_overlay as overlay
from app.services import coaching_goal_prescriptions as rx
from app.services import coaching_split_adapter as split
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile

WEEK_STATUS_GENERATED = "generated"
WEEK_STATUS_LOCKED = "locked"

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

# When a client has loaded equipment, upgrade bodyweight compounds to barbell/dumbbell work.
_BODYWEIGHT_TO_LOADED: dict[str, list[str]] = {
    "push_up": ["db_bench_press", "machine_chest_press", "bb_bench_press"],
    "pull_up": ["lat_pulldown", "seated_cable_row", "db_row"],
    "chin_up": ["lat_pulldown", "db_row"],
    "chest_dip": ["db_bench_press", "tricep_pushdown"],
    "tricep_dip": ["tricep_pushdown", "overhead_tricep_extension"],
    "back_extension": ["romanian_deadlift", "hip_thrust"],
    "nordic_curl": ["leg_curl", "romanian_deadlift"],
}


def _prefers_loaded_equipment(profile: ClientTrainingProfile) -> bool:
    toks = _equipment_tokens(profile)
    if "bodyweight_only" in toks and not (
        toks & {"barbell", "dumbbells", "dumbbell", "machines", "machine", "cables", "cable", "full_commercial_gym", "full_gym"}
    ):
        return False
    return bool(
        toks & {"barbell", "dumbbells", "dumbbell", "machines", "machine", "cables", "cable", "full_commercial_gym", "full_gym", "bench"}
    )


def _upgrade_bodyweight_exercise(
    chosen_id: Optional[str],
    chosen_name: str,
    substitution_group: str,
    profile: ClientTrainingProfile,
    summary: list[str],
) -> tuple[Optional[str], str]:
    if not chosen_id or not _prefers_loaded_equipment(profile):
        return chosen_id, chosen_name
    entry = cat.get_by_id(chosen_id)
    if entry is None or entry.movement != "compound":
        return chosen_id, chosen_name
    if not entry.equipment or not all(eq == "bodyweight" for eq in entry.equipment):
        return chosen_id, chosen_name
    sub = _first_resolvable(_BODYWEIGHT_TO_LOADED.get(chosen_id, []))
    if sub is None and substitution_group:
        sub = _generic_group_sub(substitution_group, frozenset({chosen_id}))
    if sub is not None and sub.id != chosen_id:
        summary.append(f"Upgraded '{chosen_name}' to loaded compound '{sub.name}'.")
        return sub.id, sub.name
    return chosen_id, chosen_name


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
        return "Deload", "2 sets, hold the same loads, stop 2-3 reps shy of failure."
    if week <= 2:
        return "Foundation", "Find working weights on compounds; add the smallest load jump when you hit the top reps."
    if length and week >= length - 1:
        return "Performance", "Push compound top sets — add load when prior weeks were pain-free."
    return "Build", "Increase load on compound lifts each week when you hit the top of the rep range."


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


def _goal_context(profile: ClientTrainingProfile, *, goal_detail: str = "") -> ga.GoalAnchorContext:
    anchors = ga.extract_goal_anchors(
        goal_detail=goal_detail or profile.pain_notes,
        primary_goal=profile.goal,
        current_lifts=profile.current_lifts,
    )
    return ga.GoalAnchorContext(
        anchors=anchors,
        pain_flags=profile.pain_flags,
        experience_level=profile.experience_level,
        injuries_text=profile.pain_notes,
    )


def _adapt_exercise(
    ex: lib.TemplateExercise,
    profile: ClientTrainingProfile,
    goal_ctx: ga.GoalAnchorContext,
    summary: list[str],
    warnings: list[str],
    prescription: Optional[rx.GoalPrescription] = None,
) -> dict:
    chosen_id = ex.exercise_id
    chosen_name = ex.exercise_name
    swapped = False
    equip_tokens = _equipment_tokens(profile)

    # 1) explicit avoids — only displace the specific exercise id(s) the client named
    for avoid in profile.exercises_to_avoid:
        avoided_ids = _AVOID_TO_IDS.get(avoid, frozenset())
        if chosen_id in avoided_ids:
            # Substitute within the exercise's substitution group, excluding both the
            # avoided id and the current id so we never self-substitute.
            exclude = avoided_ids | {chosen_id or ""}
            pattern = ga.pattern_for_substitution_group(ex.substitution_group)
            sub = ga.regression_entry_for_pattern(
                pattern,
                pain_flags=profile.pain_flags,
                experience_level=profile.experience_level,
                equipment_tokens=equip_tokens,
                pain_severity=profile.pain_severity,
            )
            if sub is None or sub.id in exclude:
                sub = _generic_group_sub(ex.substitution_group, exclude)
            if sub is not None and sub.id != chosen_id:
                summary.append(f"Substituted '{chosen_name}' for '{sub.name}' (you asked to avoid {avoid}).")
                chosen_id, chosen_name, swapped = sub.id, sub.name, True
            else:
                warnings.append(f"Could not find a suitable substitute for '{chosen_name}' (avoid {avoid}); left in place for coach review.")
            break

    # 2) pain / injury — regress within the goal pattern instead of eliminating it
    if not swapped:
        sub, reason = ga.choose_injury_aware_exercise(
            substitution_group=ex.substitution_group,
            current_id=chosen_id,
            current_name=chosen_name,
            pain_flags=goal_ctx.pain_flags,
            anchors=goal_ctx.anchors,
            experience_level=profile.experience_level,
            equipment_tokens=equip_tokens,
            pain_severity=profile.pain_severity,
        )
        if sub is not None and reason:
            summary.append(reason)
            chosen_id, chosen_name, swapped = sub.id, sub.name, True

    # 3) equipment availability — swap machine/cable-only exercises when equipment unavailable
    entry = _resolve(chosen_id, chosen_name)
    gym_only = (
        entry is not None and bool(entry.equipment)
        and all(eq in {"machine", "cable"} for eq in entry.equipment)
    )
    lacks_gym = not _has_machines(profile) and not _has_cables(profile)
    if gym_only and lacks_gym:
        sub = _first_resolvable(_NO_MACHINE_SUBS.get(chosen_id or "", []))
        if sub is not None:
            summary.append(f"Substituted '{chosen_name}' for '{sub.name}' (no machine/cable available).")
            chosen_id, chosen_name = sub.id, sub.name
            entry = sub
        else:
            warnings.append(f"'{chosen_name}' needs equipment you may not have; left in place for coach review.")

    chosen_id, chosen_name = _upgrade_bodyweight_exercise(
        chosen_id, chosen_name, ex.substitution_group, profile, summary
    )
    entry = _resolve(chosen_id, chosen_name)

    if entry is None:
        warnings.append(f"'{chosen_name}' did not resolve to a catalog exercise.")
        chosen_id = None

    # 4) goal prescription — reshape sets/reps/rest for the client's goal.
    role = rx.classify_slot(entry, ex.slot_index, ex.priority_slot)
    sets = ex.sets
    reps = ex.rep_range
    rest_sec = ex.rest_seconds_max
    if prescription is not None:
        slot = rx.slot_rx(prescription, role)
        if slot.reps:
            reps = slot.reps
        if slot.rest:
            rest_sec = slot.rest[1]
        if slot.sets_delta:
            sets = max(1, min(5, sets + slot.sets_delta))

    return {
        "name": chosen_name,
        "exercise_id": chosen_id,
        "sets": sets,
        "reps": reps,
        "rest_sec": rest_sec,
        "notes": ex.cue,
        "priority_slot": ex.priority_slot,
        "substitution_group": ex.substitution_group,
        "role": role,
        "cue": ex.cue,
    }


def _bias_weak_points(
    adapted: list[dict],
    weak_points: Sequence[str],
    *,
    add_volume: bool = True,
) -> list[dict]:
    """Move weak-point accessories up AND give them extra volume.

    Reordering alone is not how a coach brings up a lagging body part — the
    first two matching accessories in a day also get one extra set.
    """
    if not adapted:
        return adapted
    head, tail = adapted[:1], adapted[1:]  # keep main compound first
    wp = set(weak_points)
    prioritized = [e for e in tail if _matches_weak_point(e, wp)]
    rest = [e for e in tail if not _matches_weak_point(e, wp)]
    if add_volume:
        for e in prioritized[:2]:
            try:
                e["sets"] = min(4, int(e["sets"]) + 1)
                e["weak_point_focus"] = True
            except (TypeError, ValueError):
                continue
    return head + prioritized + rest


def _cap_isolation_slots(adapted: list[dict], cap: int, weak_points: Sequence[str]) -> list[dict]:
    """Trim isolation slots beyond ``cap`` per day, keeping weak-point work first."""
    wp = set(weak_points)
    isolation = [e for e in adapted if e.get("role") == rx.ROLE_ISOLATION]
    if len(isolation) <= cap:
        return adapted
    # Keep isolation that targets a declared weak point, then earliest slots.
    keep = sorted(
        isolation,
        key=lambda e: (not _matches_weak_point(e, wp), isolation.index(e)),
    )[:cap]
    keep_ids = {id(e) for e in keep}
    return [e for e in adapted if e.get("role") != rx.ROLE_ISOLATION or id(e) in keep_ids]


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
    from app.services import coaching_cardio_preference as cardio_pref

    rules = cardio_pref.apply_cardio_preference(dict(template.cardio_rules), profile)
    return rules


def _default_days(n: int) -> list[int]:
    return {1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5],
            5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 4, 5, 6]}.get(max(1, min(6, n)), [0, 2, 4])


def _recovery_markers(recovery: dict) -> int:
    """Count independent poor-recovery signals instead of an all-or-nothing flag."""
    return sum((
        str(recovery.get("sleep") or "") == "under_5",
        str(recovery.get("stress") or "") == "high",
        str(recovery.get("soreness") or "") == "soreness_affects_workouts",
    ))


def _poor_recovery(recovery: dict) -> bool:
    """Volume cut only when recovery is compromised on multiple fronts (or
    soreness already interferes with training). A single stressor gets a
    coaching note, not a permanently smaller program."""
    if str(recovery.get("soreness") or "") == "soreness_affects_workouts":
        return True
    return _recovery_markers(recovery) >= 2


def _placeholder_week(week: int, total_weeks: int) -> dict:
    return {
        "week": week,
        "label": f"Week {week} — unlocks after check-in",
        "status": WEEK_STATUS_LOCKED,
        "workouts": [],
    }


def _reps_for_week(
    base_reps: str,
    week: int,
    label: str,
    *,
    simplify: bool = False,
    progression_mode: str = "reps",
) -> str:
    """Vary rep prescription by week phase instead of copy-pasting."""
    if simplify or label == "Deload":
        if "-" in base_reps:
            lo, _, hi = base_reps.partition("-")
            try:
                return f"{max(1, int(lo))}-{max(int(lo), int(hi) - 2)}"
            except ValueError:
                return base_reps
        return base_reps
    if progression_mode == "load":
        # Strength-style blocks hold the rep range; the load moves instead.
        return base_reps
    if label == "Foundation" and week == 1:
        return base_reps
    if label == "Build" and "-" in base_reps:
        lo, _, hi = base_reps.partition("-")
        try:
            return f"{int(lo) + 1}-{int(hi) + 1}"
        except ValueError:
            return base_reps
    if label == "Performance":
        return base_reps.replace("-", "-")  # keep top-end target
    return base_reps


def _progression_hint_for_week(
    week: int,
    label: str,
    adjustment_notes: Sequence[str],
    prescription: Optional[rx.GoalPrescription] = None,
) -> str:
    if adjustment_notes:
        return adjustment_notes[0]
    if label == "Deload":
        return "Deload week: keep compound loads the same, cut one accessory set, and leave 3+ reps in reserve."
    if week == 1:
        return "Baseline week: log every compound set — we add load from here as weeks progress."
    if label == "Foundation":
        return "Week {0}: dial in form and find working weights; add 2.5–5 lb on upper / 5–10 lb on lower when you hit top reps.".format(week)
    if label == "Build":
        if prescription is not None and prescription.progression_rule:
            return prescription.progression_rule
        return "Progressive overload: add the smallest load jump on compound lifts when you hit the top reps with good form."
    if label == "Performance":
        return "Peak week: push compound top sets for rep PRs, then add load next cycle if everything felt clean."
    return ""


def generate_week_from_blueprint(
    *,
    week: int,
    template: lib.Template,
    profile: ClientTrainingProfile,
    blueprint_days: Sequence[Mapping[str, Any]],
    days_idx: Sequence[int],
    deload_week: Optional[int],
    goal_ctx: ga.GoalAnchorContext,
    drop_one_accessory: bool = False,
    simplify: bool = False,
    adjustment_notes: Optional[Sequence[str]] = None,
) -> tuple[dict, list[dict]]:
    """Build one program week + scheduled items from a fixed day blueprint."""
    label, intensity_note = _week_label_and_intensity(week, template.length_weeks, deload_week)
    if simplify:
        label = "Recovery"
        intensity_note = "Hold loads, reduce accessories, and prioritize sleep and form."

    prescription = rx.resolve_prescription(profile.goal, profile.secondary_goal)
    workouts: list[dict] = []
    scheduled: list[dict] = []
    notes = list(adjustment_notes or [])

    # Failure protocol carve-outs: deload/recovery weeks pull back to recover, and
    # clients who can't yet gauge failure train in reserve until they learn.
    knows_failure = profile.intensity_comfort != "does_not_know_failure"
    deload_phase = label in {"Deload", "Recovery"}

    for di, bp in enumerate(blueprint_days):
        weekday = days_idx[di % len(days_idx)]
        ex_rows = []
        for j, ex in enumerate(bp["exercises"]):
            prehab = bool(ex.get("prehab"))
            role = str(ex.get("role") or (rx.ROLE_MAIN if j == 0 else rx.ROLE_COMPOUND))
            group = str(ex.get("substitution_group") or "")
            if prehab:
                sets = ex["sets"]
                if label in {"Deload", "Recovery"}:
                    sets = max(2, sets - 1)
                elif drop_one_accessory and j > 0 and sets > 1 and not ex.get("weak_point_focus"):
                    sets = sets - 1
                reps = _reps_for_week(
                    str(ex["reps"]), week, label,
                    simplify=simplify,
                    progression_mode=prescription.progression_mode,
                )
            else:
                # Failure protocol: 2 sets, low reps, every set to failure.
                sets = rx.FAILURE_SETS
                reps = rx.failure_reps(role, group)
            to_failure = (not prehab) and knows_failure and (not deload_phase)
            if to_failure:
                effort = ""
            elif deload_phase and not prehab and knows_failure:
                effort = "Recovery week — hold the load and leave 2-3 reps in reserve on every set."
            else:
                effort = rx.effort_text(prescription, role, profile.intensity_comfort)
            # Anchor call-outs belong on the day's main lift only — a leg press
            # sharing the squat pattern is not "the anchor for your squat goal".
            is_anchor = role == rx.ROLE_MAIN and ga.is_anchor_pattern(
                ga.pattern_for_substitution_group(str(ex.get("substitution_group") or "")),
                goal_ctx.anchors,
            )
            note = ga.build_detailed_exercise_note(
                exercise_name=str(ex["name"]),
                substitution_group=str(ex.get("substitution_group") or ""),
                sets=sets,
                reps=reps,
                intensity_note=intensity_note if j == 0 else "",
                anchors=goal_ctx.anchors,
                pain_flags=goal_ctx.pain_flags,
                experience_level=profile.experience_level,
                injuries_text=goal_ctx.injuries_text,
                is_anchor_slot=is_anchor,
                progression_hint=_progression_hint_for_week(week, label, notes, prescription) if j == 0 else "",
                cue=str(ex.get("cue") or ex.get("notes") or ""),
                effort_text=effort,
                failure_protocol=to_failure,
                pain_severity=profile.pain_severity,
            )
            if ex.get("weak_point_focus"):
                note = f"{note} This is one of your priority areas — bring your best effort and progress it first."
            ex_rows.append({
                "name": ex["name"],
                "exercise_id": ex["exercise_id"],
                "sets": str(sets),
                "reps": reps,
                "rest_sec": ex["rest_sec"],
                "notes": note,
                "substitution_group": ex.get("substitution_group"),
                "role": role,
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
            "exercises": ex_rows,
            "note": " ".join(p for p in (intensity_note, prescription.day_note) if p),
        })

    week_doc = {
        "week": week,
        "label": f"Week {week} · {label}",
        "status": WEEK_STATUS_GENERATED,
        "workouts": workouts,
    }
    return week_doc, scheduled


def build_program_blueprint(
    template: lib.Template,
    client_profile: ClientTrainingProfile,
    *,
    goal_detail: str = "",
    program_days: Optional[Sequence[lib.TemplateDay]] = None,
) -> tuple[list[dict], ga.GoalAnchorContext, list[str], list[str]]:
    """Adapt template days once; reused for rolling week generation."""
    summary: list[str] = []
    warnings: list[str] = []
    goal_ctx = _goal_context(client_profile, goal_detail=goal_detail)
    prescription = rx.resolve_prescription(client_profile.goal, client_profile.secondary_goal)
    if prescription.adaptation_note:
        summary.append(prescription.adaptation_note)
    cap = 5 if client_profile.session_length == "under_45" else None
    tight_session = client_profile.session_length == "under_45"
    blueprint_days: list[dict] = []
    days_source = program_days if program_days is not None else template.days
    for day in days_source:
        adapted = [
            _adapt_exercise(ex, client_profile, goal_ctx, summary, warnings, prescription)
            for ex in day.exercises
        ]
        if prescription.isolation_slot_cap is not None:
            adapted = _cap_isolation_slots(
                adapted, prescription.isolation_slot_cap, client_profile.weak_points
            )
        if client_profile.weak_points:
            adapted = _bias_weak_points(
                adapted, client_profile.weak_points, add_volume=not tight_session
            )
        if cap is not None and len(adapted) > cap:
            adapted = adapted[:cap]
            summary.append(f"Capped {day.day_name} to {cap} exercises for your time budget.")
        muscles = sorted({m for ex in day.exercises for m in ex.muscle_groups})
        blueprint_days.append({"day_name": day.day_name, "muscles": muscles, "exercises": adapted})
    return blueprint_days, goal_ctx, summary, warnings


def adapt_template_to_client(
    template: lib.Template,
    client_profile: ClientTrainingProfile,
    recent_logs: Optional[Sequence[Mapping[str, Any]]] = None,
    checkins: Optional[Sequence[Mapping[str, Any]]] = None,
    *,
    rolling: bool = True,
    through_week: Optional[int] = None,
    goal_detail: str = "",
    simplify_next: bool = False,
    adjustment_notes: Optional[Sequence[str]] = None,
    match: Optional[Any] = None,
) -> AdaptedProgramDraft:
    summary: list[str] = []
    warnings: list[str] = []
    personalization: list[str] = []

    drop_one_accessory = _poor_recovery(client_profile.recovery)
    if drop_one_accessory:
        summary.append("Reduced accessory volume by one set due to limited recovery.")
    elif _recovery_markers(client_profile.recovery) == 1:
        summary.append(
            "One recovery stressor noted — volume kept as written, but weekly "
            "check-ins will pull it back if fatigue shows up."
        )

    goal_overlay = overlay.apply_goal_overlay(template, client_profile)
    prescription = goal_overlay.prescription
    personalization.extend(goal_overlay.overlay_notes)

    adapted_days, day_summary, day_warnings = split.adapt_days_to_client(template, client_profile)
    summary.extend(day_summary)
    warnings.extend(day_warnings)

    blueprint_days, goal_ctx, bp_summary, bp_warnings = build_program_blueprint(
        template, client_profile, goal_detail=goal_detail, program_days=adapted_days,
    )
    summary.extend(bp_summary)
    warnings.extend(bp_warnings)
    if bp_summary or bp_warnings:
        personalization.append("Personalized exercise selection for equipment, injuries, and avoid list.")

    sessions = len(adapted_days)
    days_idx = split.map_training_days(sessions, client_profile.available_days)
    if client_profile.available_days:
        summary.append("Mapped workouts to the client's available training days.")

    deload_week: Optional[int] = None
    if isinstance(template.deload_rules, dict):
        val = template.deload_rules.get("week")
        if isinstance(val, int):
            deload_week = val

    generate_through = through_week if through_week is not None else (1 if rolling else template.length_weeks)
    generate_through = max(1, min(template.length_weeks, generate_through))

    weeks: list[dict] = []
    scheduled: list[dict] = []
    for week in range(1, template.length_weeks + 1):
        if week <= generate_through:
            week_doc, week_sched = generate_week_from_blueprint(
                week=week,
                template=template,
                profile=client_profile,
                blueprint_days=blueprint_days,
                days_idx=days_idx,
                deload_week=deload_week,
                goal_ctx=goal_ctx,
                drop_one_accessory=drop_one_accessory,
                simplify=simplify_next and week == generate_through,
                adjustment_notes=adjustment_notes,
            )
            weeks.append(week_doc)
            scheduled.extend(week_sched)
        else:
            weeks.append(_placeholder_week(week, template.length_weeks))

    if client_profile.needs_human_review:
        warnings.append("Profile flagged for human review (pain + multiple restrictions + low intensity comfort).")

    match_reasons = list(getattr(match, "reasons", []) or [])
    program_metadata = overlay.build_program_metadata(
        template=template,
        profile=client_profile,
        overlay=goal_overlay,
        match_reasons=match_reasons,
        adaptation_summary=summary,
        personalization_summary=personalization,
        warnings=warnings,
        adapted_days=sessions,
    )

    equip_str = ", ".join(client_profile.equipment) if client_profile.equipment else None
    return AdaptedProgramDraft(
        name=template.name,
        description=template.program_summary,
        weeks=weeks,
        scheduled_workouts=scheduled,
        sessions_per_week=sessions,
        time_per_session=template.session_length_minutes,
        equipment=equip_str,
        metadata={
            "source": "jacob_template_first",
            "template_id": template.template_id,
            "template_name": template.name,
            "split_type": template.split_type,
            "progression_rules": template.progression_rules,
            "cardio_rules": goal_overlay.cardio_rules,
            "nutrition_pairing": goal_overlay.nutrition_pairing,
            "deload_rules": template.deload_rules,
            "coach_notes": list(template.coach_notes),
            "training_days": days_idx,
            "program_metadata": program_metadata,
            "generation": {
                "mode": "rolling" if rolling else "full",
                "planned_weeks": template.length_weeks,
                "generated_through": generate_through,
                "goal_anchors": [{"pattern": a.pattern, "label": a.label} for a in goal_ctx.anchors],
                "goal_prescription": {
                    "goal": prescription.goal,
                    "label": prescription.label,
                    "progression_mode": prescription.progression_mode,
                },
            },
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
