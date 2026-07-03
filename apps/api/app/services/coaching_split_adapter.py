"""Adapt a blueprint's weekly split to the client's requested training frequency.

Templates store their *native* day count; this module expands or merges days so
the output always matches ``client_context.days_per_week`` when the blueprint
supports it via ``adaptable_days_min/max``.
"""
from __future__ import annotations

from dataclasses import replace
from typing import Optional, Sequence

from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile

# Accessory / specialization day used when expanding a split by one day.
_ACCESSORY_DAY = lib.TemplateDay(
    0,
    "Weak Point & Accessories",
    "accessory",
    "5 min easy cardio, joint prep for your priority area.",
    (
        lib._ex(  # noqa: SLF001 — shared seed helper
            0, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",),
            3, "10-15", "last set to failure", 60, 90,
            "Lead with the elbow, controlled lowering.", "lateral_raise",
            slot_id="primary_lateral_raise", priority_level=2,
        ),
        lib._ex(
            1, "Face Pull", "face_pull", "rear_delt", ("shoulders", "back"),
            3, "12-15", "last set to failure", 60, 90,
            "Pull to the forehead, rotate out.", "rear_delt",
            slot_id="primary_rear_delt", priority_level=2,
        ),
        lib._ex(
            2, "Cable Curl", "cable_curl", "elbow_flexion", ("arms",),
            3, "8-12", "last set to failure", 60, 90,
            "Control the eccentric, full stretch.", "biceps",
            slot_id="primary_biceps", priority_level=3,
        ),
        lib._ex(
            3, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",),
            3, "8-12", "last set to failure", 60, 90,
            "Full elbow lockout.", "triceps",
            slot_id="primary_triceps", priority_level=3,
        ),
        lib._ex(
            4, "Seated Calf Raise", "calf_raise", "calf", ("legs",),
            3, "10-15", "last set to failure", 60, 90,
            "Full stretch and squeeze.", "calf",
            slot_id="primary_calves", priority_level=3, required=False,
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


def _add_specialization_day(
    days: list[lib.TemplateDay],
    profile: ClientTrainingProfile,
) -> lib.TemplateDay:
    wp = set(profile.weak_points)
    if wp & {"glutes", "hamstrings", "quads"}:
        day = _ACCESSORY_DAY
        name = "Lower Specialization"
        focus = "lower_specialization"
    elif wp & {"chest", "back", "shoulders", "arms"}:
        day = _ACCESSORY_DAY
        name = "Upper Specialization"
        focus = "upper_specialization"
    else:
        day = _CONDITIONING_DAY if profile.goal in {"athletic_performance", "lose_fat_keep_muscle"} else _ACCESSORY_DAY
        name = day.day_name
        focus = day.focus
    exercises = day.exercises
    if wp:
        exercises = tuple(
            replace(exercises[0], exercise_name=f"Priority — {wp.pop() if wp else 'focus'} work")
            if i == 0 else ex
            for i, ex in enumerate(exercises)
        )
    return replace(day, day_name=name, focus=focus, exercises=exercises)


def adapt_days_to_client(
    template: lib.Template,
    profile: ClientTrainingProfile,
) -> tuple[tuple[lib.TemplateDay, ...], list[str], list[str]]:
    """Return (adapted_days, summary_lines, warnings) for ``profile.days_per_week``."""
    target = profile.days_per_week
    native = template.days_per_week
    days = list(template.days)
    summary: list[str] = []
    warnings: list[str] = []

    if target == native:
        return tuple(days), summary, warnings

    lo, hi = effective_adaptable_range(template)
    if not (lo <= target <= hi):
        warnings.append(
            f"Client wants {target} days/week but blueprint '{template.name}' "
            f"native {native} (adaptable {lo}-{hi}); adapting to closest fit."
        )

    # Expand: add specialization / conditioning days
    while len(days) < target:
        extra = _add_specialization_day(days, profile)
        days.append(replace(extra, day_index=len(days)))
        summary.append(
            f"Adapted blueprint from {native} to {len(days)} days by adding "
            f"'{extra.day_name}'."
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
    """Map workouts onto the client's available weekdays with sensible spacing."""
    if available_days and len(available_days) >= days_count:
        return list(available_days[:days_count])
    if available_days:
        # Cycle through available days
        out: list[int] = []
        for i in range(days_count):
            out.append(available_days[i % len(available_days)])
        return out
    defaults = {1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 5],
                5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5]}
    return defaults.get(max(1, min(6, days_count)), [0, 2, 4])
