"""Adapt a blueprint's weekly split to the client's requested training frequency.

Templates store their *native* day count; this module expands or merges days so
the output always matches the client's real training frequency.

Two rules keep the output coach-plausible:

1. The target day count is *reconciled*: a client who says "6 days/week" but
   only lists 5 available training days gets 5 workouts — never more workouts
   than days they can actually train.
2. Expansion never duplicates a day. At most one weak-point specialization day
   is added; any further expansion repeats the template's own cycle as second
   exposures (how a coach actually stretches a 3-day PPL to 5-6 days).
"""
from __future__ import annotations

from dataclasses import replace
from typing import Sequence

from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile

_LOWER_WEAK_POINTS = frozenset({"glutes", "hamstrings", "quads", "calves", "legs"})
_UPPER_WEAK_POINTS = frozenset({"chest", "back", "shoulders", "arms"})

_UPPER_SPEC_DAY = lib.TemplateDay(
    0,
    "Upper Specialization",
    "upper_specialization",
    "5 min easy cardio, shoulder/elbow prep for your priority area.",
    (
        lib._ex(  # noqa: SLF001 — shared seed helper
            0, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",),
            3, "8-12", "last set to failure", 120, 180,
            "Full stretch up top, drive the elbows down.", "vertical_pull",
            slot_id="primary_vertical_pull", priority_level=1,
        ),
        lib._ex(
            1, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",),
            3, "8-12", "last set to failure", 90, 120,
            "Pull to the lower ribs, squeeze the mid-back.", "horizontal_pull",
            slot_id="primary_horizontal_pull", priority_level=2,
        ),
        lib._ex(
            2, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",),
            3, "10-15", "last set to failure", 60, 90,
            "Lead with the elbow, controlled lowering.", "lateral_raise",
            slot_id="secondary_lateral_raise", priority_level=2,
        ),
        lib._ex(
            3, "Face Pull", "face_pull", "rear_delt", ("shoulders", "back"),
            3, "12-15", "last set to failure", 60, 90,
            "Pull to the forehead, rotate out.", "rear_delt",
            slot_id="secondary_rear_delt", priority_level=3,
        ),
        lib._ex(
            4, "Cable Curl", "cable_curl", "elbow_flexion", ("arms",),
            2, "8-12", "last set to failure", 60, 90,
            "Control the eccentric, full stretch.", "biceps",
            slot_id="accessory_biceps", priority_level=3, required=False,
        ),
        lib._ex(
            5, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",),
            2, "8-12", "last set to failure", 60, 90,
            "Full elbow lockout.", "triceps",
            slot_id="accessory_triceps", priority_level=3, required=False,
        ),
    ),
)

_LOWER_SPEC_DAY = lib.TemplateDay(
    0,
    "Lower Specialization",
    "lower_specialization",
    "5 min easy bike, hip/glute activation, ramp-up sets.",
    (
        lib._ex(
            0, "Hip Thrust", "hip_thrust", "hinge", ("legs",),
            3, "8-12", "last set to failure", 120, 180,
            "Full hip lockout, squeeze the glutes hard.", "hinge",
            slot_id="primary_hinge", priority_level=1,
        ),
        lib._ex(
            1, "Leg Press", "leg_press", "squat", ("legs",),
            3, "8-12", "last set to failure", 120, 180,
            "Controlled depth, knees track over toes.", "squat",
            slot_id="primary_squat", priority_level=2,
        ),
        lib._ex(
            2, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",),
            3, "8-12", "last set to failure", 90, 90,
            "Control the stretch, squeeze at the bottom.", "hamstring",
            slot_id="secondary_hamstring", priority_level=2,
        ),
        lib._ex(
            3, "Leg Extension", "leg_extension", "knee_extension", ("legs",),
            2, "10-15", "last set to failure", 60, 90,
            "Pause at the top, control down.", "quad",
            slot_id="secondary_quad", priority_level=3, required=False,
        ),
        lib._ex(
            4, "Standing Calf Raise", "calf_raise", "calf", ("legs",),
            3, "10-15", "last set to failure", 60, 90,
            "Full stretch and squeeze.", "calf",
            slot_id="accessory_calves", priority_level=3, required=False,
        ),
    ),
)

_CONDITIONING_DAY = lib.TemplateDay(
    0,
    "Conditioning & Core",
    "conditioning",
    "5 min easy walk, dynamic warm-up.",
    (
        lib._ex(
            0, "Walking Lunge", "walking_lunge", "lunge", ("legs",),
            3, "10-15", "1 RIR", 90, 120,
            "Controlled steps, drive through the front heel.", "lunge",
            slot_id="primary_lunge", priority_level=2,
        ),
        lib._ex(
            1, "Back Extension", "back_extension", "hinge", ("legs", "back"),
            3, "12-15", "1 RIR", 60, 90,
            "Squeeze glutes at the top.", "hinge",
            slot_id="secondary_hinge", priority_level=2, required=False,
        ),
        lib._ex(
            2, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",),
            2, "10-12", "1 RIR", 90, 120,
            "Light back work, full stretch.", "vertical_pull",
            slot_id="secondary_vertical_pull", priority_level=3, required=False,
        ),
    ),
)


def effective_adaptable_range(template: lib.Template) -> tuple[int, int]:
    """Return (min_days, max_days) this blueprint can safely adapt to."""
    lo = template.adaptable_days_min or template.days_per_week
    hi = template.adaptable_days_max or template.days_per_week
    return max(1, min(6, lo)), max(1, min(6, hi))


def effective_target_days(profile: ClientTrainingProfile) -> tuple[int, list[str]]:
    """Reconcile stated days/week with the days the client can actually train.

    The stated number and the listed training days can disagree (intake answers
    come from different questions). Never schedule more workouts than the client
    has available days — that would force two sessions onto one weekday.
    """
    stated = max(1, min(6, profile.days_per_week))
    available = len(profile.available_days)
    notes: list[str] = []
    if available and available < stated:
        notes.append(
            f"Client selected {stated} days/week but listed only {available} available "
            f"training days — scheduled {available} workouts to match their real schedule."
        )
        return available, notes
    return stated, notes


def _day_priority(day: lib.TemplateDay) -> int:
    """Lower = more important to keep when merging."""
    if day.focus in {"squat", "hinge", "horizontal_push", "vertical_pull", "priority"}:
        return 0
    if day.focus in {"upper", "lower", "incline_push", "lunge"}:
        return 1
    if day.focus in {"accessory", "conditioning"}:
        return 3
    return 2


def _reindex_days(days: Sequence[lib.TemplateDay]) -> tuple[lib.TemplateDay, ...]:
    return tuple(
        replace(d, day_index=i) for i, d in enumerate(days)
    )


def _merge_two_days(a: lib.TemplateDay, b: lib.TemplateDay, name: str) -> lib.TemplateDay:
    """Combine two days into one full-body-ish session, keeping main slots first."""
    seen_groups: set[str] = set()
    merged: list[lib.TemplateExercise] = []
    for ex in (*a.exercises, *b.exercises):
        key = ex.substitution_group or ex.movement_pattern
        if key in seen_groups and ex.priority >= 3:
            continue
        seen_groups.add(key)
        merged.append(ex)
    merged.sort(key=lambda e: (e.priority, e.slot_index))
    for i, ex in enumerate(merged):
        merged[i] = replace(ex, slot_index=i)
    return lib.TemplateDay(
        0, name, "full_body",
        f"{a.warmup} {b.warmup}".strip()[:200],
        tuple(merged[:7]),
    )


def _pick_day_to_drop(days: Sequence[lib.TemplateDay]) -> int:
    """Index of the lowest-priority day to remove."""
    return max(range(len(days)), key=lambda i: (_day_priority(days[i]), i))


def _specialization_day_for(profile: ClientTrainingProfile) -> lib.TemplateDay | None:
    """One weak-point/goal-driven extra day, or None when nothing calls for it."""
    wp = {w.lower() for w in profile.weak_points}
    if wp & _LOWER_WEAK_POINTS:
        return _LOWER_SPEC_DAY
    if wp & _UPPER_WEAK_POINTS:
        return _UPPER_SPEC_DAY
    if profile.goal in {"athletic_performance", "lose_fat_keep_muscle"}:
        return _CONDITIONING_DAY
    return None


def _build_expansion_days(
    template: lib.Template,
    profile: ClientTrainingProfile,
    count: int,
) -> list[lib.TemplateDay]:
    """Build ``count`` distinct extra days.

    At most ONE specialization day is added (there is no reason for a plan to
    contain two identical accessory days). Any remaining expansion repeats the
    template's own training days as second exposures — a 3-day PPL stretched to
    6 days becomes PPL x2, not PPL + three copies of an accessory day.
    """
    extras: list[lib.TemplateDay] = []
    spec = _specialization_day_for(profile)
    if spec is not None and count >= 1:
        extras.append(spec)

    i = 0
    while len(extras) < count:
        base = template.days[i % len(template.days)]
        exposure = 2 + i // len(template.days)
        extras.append(replace(base, day_name=f"{base.day_name} (Exposure {exposure})"))
        i += 1
    return extras


def adapt_days_to_client(
    template: lib.Template,
    profile: ClientTrainingProfile,
) -> tuple[tuple[lib.TemplateDay, ...], list[str], list[str]]:
    """Return (adapted_days, summary_lines, warnings) for the client's real frequency."""
    target, target_notes = effective_target_days(profile)
    native = template.days_per_week
    days = list(template.days)
    summary: list[str] = list(target_notes)
    warnings: list[str] = []

    if target == native:
        return tuple(days), summary, warnings

    lo, hi = effective_adaptable_range(template)
    if not (lo <= target <= hi):
        warnings.append(
            f"Client wants {target} days/week but blueprint '{template.name}' "
            f"native {native} (adaptable {lo}-{hi}); adapting to closest fit."
        )

    # Expand: at most one specialization day, then second exposures of the cycle.
    if len(days) < target:
        extras = _build_expansion_days(template, profile, target - len(days))
        for extra in extras:
            days.append(replace(extra, day_index=len(days)))
        added = ", ".join(f"'{e.day_name}'" for e in extras)
        summary.append(
            f"Adapted blueprint from {native} to {target} days by adding {added}."
        )

    # Contract: merge pairs when dropping 2+, else drop lowest-priority day
    while len(days) > target:
        if len(days) - target >= 2 and target >= 3:
            drop_idx = _pick_day_to_drop(days)
            merge_with = drop_idx - 1 if drop_idx > 0 else drop_idx + 1
            merged = _merge_two_days(
                days[merge_with], days[drop_idx],
                f"{days[merge_with].day_name} + {days[drop_idx].day_name}",
            )
            days = [d for i, d in enumerate(days) if i not in {merge_with, drop_idx}]
            days.insert(min(merge_with, len(days)), merged)
            summary.append(
                f"Merged two sessions into '{merged.day_name}' to fit {target} days/week."
            )
        else:
            drop_idx = _pick_day_to_drop(days)
            dropped = days.pop(drop_idx)
            summary.append(
                f"Adapted blueprint to {len(days)} days by removing "
                f"lowest-priority day '{dropped.day_name}'."
            )

    if len(days) != target:
        warnings.append(
            f"Could not exactly match {target} days/week — output has {len(days)} workouts."
        )
    elif target != native:
        summary.append(f"Mapped {len(days)} workouts to the client's {target}-day schedule.")

    return _reindex_days(days), summary, warnings


def map_training_days(
    days_count: int,
    available_days: Sequence[int],
) -> list[int]:
    """Map workouts onto the client's available weekdays.

    Never books two workouts onto the same weekday: if the client listed fewer
    days than workouts (should not happen after ``effective_target_days``), the
    remainder fills from default spacing on weekdays not already used.
    """
    defaults = {1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5],
                5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5]}
    if available_days and len(available_days) >= days_count:
        return list(available_days[:days_count])
    if available_days:
        out = list(dict.fromkeys(available_days))
        for d in defaults.get(6, []):
            if len(out) >= days_count:
                break
            if d not in out:
                out.append(d)
        return sorted(out[:days_count])
    return defaults.get(max(1, min(6, days_count)), [0, 2, 4])
