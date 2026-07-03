"""Goal overlay: tune cardio, nutrition, and prescription on an adapted split.

The split comes from template matching + day adaptation; the goal overlay
changes emphasis without forcing a different blueprint.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping, Optional

from app.services import coaching_goal_prescriptions as rx
from app.services import coaching_template_library as lib
from app.services.client_training_profile import ClientTrainingProfile

SOURCE = "all_workout_programs_29_library"


@dataclass(frozen=True)
class GoalOverlayResult:
    goal: str
    label: str
    cardio_rules: dict
    nutrition_pairing: dict
    prescription: rx.GoalPrescription
    overlay_notes: tuple[str, ...]


_GLUTE_LOWER = {
    "phase": "maintenance_to_small_surplus",
    "surplus_cal": "0-150",
    "protein_g_per_lb": "0.8-1.0",
    "note": "Prioritize glute/lower frequency; slight surplus if leaning out.",
}

_CARDIO_ATHLETIC = {
    "steps_per_day": 8000,
    "conditioning": "2x/week: sprints, med-ball, or sport-specific work after lifting",
    "never_before_lifting": True,
}

_CARDIO_GLUTE = {
    "steps_per_day": 8000,
    "incline_walk": "20-30 min zone 2 on lower days only",
    "never_before_lifting": True,
}


def apply_goal_overlay(
    template: lib.Template,
    profile: ClientTrainingProfile,
) -> GoalOverlayResult:
    """Return program-level cardio/nutrition/prescription for the client's goal."""
    prescription = rx.resolve_prescription(profile.goal, profile.secondary_goal)
    goal = prescription.goal
    notes: list[str] = []

    cardio = dict(template.cardio_rules)
    nutrition = dict(template.nutrition_pairing)

    if goal == "recomp":
        cardio.setdefault("steps_per_day", "10000")
        cardio.setdefault(
            "incline_walk",
            "30 min, 12.0-12.5 incline, 2.5-3.5 mph, zone 2, AFTER lifting only",
        )
        nutrition.setdefault("phase", "maintenance_to_small_deficit")
        notes.append("Recomp overlay: progressive lifting preserved; steps + zone-2 cardio added.")

    elif goal == "lose_fat_keep_muscle":
        cardio["steps_per_day"] = cardio.get("steps_per_day") or "10000-12000"
        cardio.setdefault(
            "incline_walk",
            "30 min zone 2 incline walk after lifting sessions",
        )
        nutrition.setdefault("phase", "deficit")
        nutrition.setdefault("deficit_cal", "300-500")
        notes.append("Fat-loss overlay: strength work preserved; cardio/steps and deficit guidance emphasized.")

    elif goal == "build_muscle":
        nutrition.setdefault("phase", "lean_surplus")
        nutrition.setdefault("surplus_cal", "100-200")
        notes.append("Muscle-gain overlay: small surplus and progression emphasis.")

    elif goal == "get_stronger":
        cardio["note"] = "Keep cardio minimal — steps only unless client requests more."
        nutrition.setdefault("phase", "lean_surplus")
        notes.append("Strength overlay: lower reps, longer rest, fewer accessories.")

    elif goal == "strength_and_size":
        notes.append("Powerbuilding overlay: heavy main lifts + hypertrophy accessories.")

    elif goal == "athletic_performance":
        cardio.update(_CARDIO_ATHLETIC)
        notes.append("Athletic overlay: power/conditioning emphasis; bodybuilding fluff trimmed.")

    # Lower/glute focus from weak points or secondary goal
    wp = set(profile.weak_points)
    if wp & {"glutes"} or profile.secondary_goal == "weak_point" and wp & {"glutes", "hamstrings"}:
        cardio.update(_CARDIO_GLUTE)
        nutrition.update(_GLUTE_LOWER)
        notes.append("Glute/lower focus: hip hinge and glute slots prioritized.")

    if profile.cardio_preference == "no_cardio":
        cardio["note"] = "Client declined structured cardio; daily steps still recommended."
    if profile.nutrition_phase == "maintenance":
        nutrition["phase"] = "maintenance"
    elif profile.nutrition_phase == "cut":
        nutrition["phase"] = "deficit"

    if prescription.adaptation_note and prescription.adaptation_note not in notes:
        notes.append(prescription.adaptation_note)

    return GoalOverlayResult(
        goal=goal,
        label=prescription.label,
        cardio_rules=cardio,
        nutrition_pairing=nutrition,
        prescription=prescription,
        overlay_notes=tuple(notes),
    )


def build_program_metadata(
    *,
    template: lib.Template,
    profile: ClientTrainingProfile,
    overlay: GoalOverlayResult,
    match_reasons: list[str],
    adaptation_summary: list[str],
    personalization_summary: list[str],
    warnings: list[str],
    adapted_days: int,
) -> dict[str, Any]:
    """Structured metadata stored on generated programs for coach review."""
    lo, hi = _adaptable_range(template)
    return {
        "template_source": SOURCE,
        "base_template_id": template.template_id,
        "base_template_name": template.name,
        "selected_split": template.split_type,
        "native_template_days": template.days_per_week,
        "adapted_days": adapted_days,
        "goal_overlay": overlay.goal,
        "goal_overlay_label": overlay.label,
        "match_reason": (
            match_reasons[0] if match_reasons
            else "Selected for structural fit with your schedule and equipment."
        ),
        "adaptation_summary": list(adaptation_summary),
        "personalization_summary": list(personalization_summary),
        "warnings": list(warnings),
        "adaptable_days_range": {"min": lo, "max": hi},
    }


def _adaptable_range(template: lib.Template) -> tuple[int, int]:
    from app.services import coaching_split_adapter as split
    return split.effective_adaptable_range(template)
