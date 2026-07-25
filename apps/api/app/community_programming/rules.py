from __future__ import annotations

import math
import re
from typing import Any, Mapping, Sequence

from .contracts import (
    CheckInDecision,
    CommunityIntakeInput,
    EquipmentLevel,
    Goal,
    InvalidTrainingDaysError,
    ProgressionAction,
    ProgressionResult,
    RecoveryRating,
    SplitCode,
    TemplateFamily,
    WEEKDAYS,
)


SPLIT_BY_DAYS = {
    2: SplitCode.FB_FB,
    3: SplitCode.UL_FB,
    4: SplitCode.ULUL,
    5: SplitCode.PPLUL,
    6: SplitCode.PPLPPL,
}
SPLIT_LABELS = {
    SplitCode.FB_FB: "Full Body / Full Body",
    SplitCode.UL_FB: "Upper / Lower / Full Body",
    SplitCode.ULUL: "Upper / Lower",
    SplitCode.PPLUL: "Push / Pull / Legs / Upper / Lower",
    SplitCode.PPLPPL: "Push / Pull / Legs",
}
EQUIPMENT_CAPABILITIES = {
    EquipmentLevel.FULL_GYM: {
        "barbell",
        "bench",
        "dumbbell",
        "machine",
        "cable",
        "bodyweight",
        "band",
        "pull_up_bar",
    },
    EquipmentLevel.DUMBBELLS_BENCH: {"dumbbell", "bench", "bodyweight"},
    EquipmentLevel.BODYWEIGHT_BANDS: {"bodyweight", "band"},
}


def resolve_split(training_days: int) -> SplitCode:
    try:
        return SPLIT_BY_DAYS[int(training_days)]
    except (KeyError, TypeError, ValueError) as exc:
        raise InvalidTrainingDaysError("training_days_must_be_between_2_and_6") from exc


def resolve_template_family(
    intake: CommunityIntakeInput | Mapping[str, Any],
) -> TemplateFamily:
    equipment = EquipmentLevel(
        intake.equipment_level
        if isinstance(intake, CommunityIntakeInput)
        else intake["equipment_level"]
    )
    if equipment is EquipmentLevel.BODYWEIGHT_BANDS:
        return TemplateFamily.BODYWEIGHT_BANDS
    if equipment is EquipmentLevel.DUMBBELLS_BENCH:
        return TemplateFamily.DUMBBELLS_BENCH

    experience = (
        intake.experience_level.value
        if isinstance(intake, CommunityIntakeInput)
        else str(intake["experience_level"])
    )
    goal = Goal(intake.goal if isinstance(intake, CommunityIntakeInput) else intake["goal"])
    if experience == "beginner" or goal is Goal.GENERAL_FITNESS:
        return TemplateFamily.BEGINNER_FULL_GYM
    return TemplateFamily.STANDARD_FULL_GYM


def resolve_template_id(intake: CommunityIntakeInput | Mapping[str, Any]) -> str:
    days = (
        intake.training_days_per_week
        if isinstance(intake, CommunityIntakeInput)
        else int(intake["training_days_per_week"])
    )
    split = resolve_split(days)
    family = resolve_template_family(intake)
    return f"community30_{split.value.lower()}_{family.value}"


def schedule_template_days(
    template_days: Sequence[Mapping[str, Any]],
    preferred_training_days: Sequence[str],
) -> list[dict[str, Any]]:
    normalized = [str(day).strip().lower() for day in preferred_training_days]
    if len(template_days) != len(normalized):
        raise InvalidTrainingDaysError(
            f"You selected a {len(template_days)}-day program. "
            f"Choose {len(template_days)} training days."
        )
    if len(set(normalized)) != len(normalized) or any(day not in WEEKDAYS for day in normalized):
        raise InvalidTrainingDaysError("invalid_training_day_selection")
    normalized.sort(key=WEEKDAYS.index)
    return [
        {**dict(template_day), "scheduled_weekday": normalized[index]}
        for index, template_day in enumerate(template_days)
    ]


def round_to_available_increment(value: float, increment: float = 5.0) -> float:
    if increment <= 0:
        return max(0.0, round(float(value), 2))
    units = math.floor(float(value) / increment + 0.5)
    return round(max(0.0, units * increment), 2)


def calculate_next_prescription(
    *,
    min_reps: int,
    max_reps: int,
    current_target_reps: int,
    current_weight: float,
    set_1_reps: int,
    set_2_reps: int,
    consecutive_full_misses: int,
    weight_increment: float,
    available_increment: float | None = None,
    progression_ids: Sequence[str] = (),
) -> ProgressionResult:
    if min_reps <= 0 or max_reps < min_reps:
        raise ValueError("invalid_rep_range")
    if current_target_reps < min_reps or current_target_reps > max_reps:
        raise ValueError("invalid_target_reps")

    both_at_top = set_1_reps >= max_reps and set_2_reps >= max_reps
    if both_at_top:
        if weight_increment <= 0 and progression_ids:
            return ProgressionResult(
                next_weight=current_weight,
                next_target_reps=min_reps,
                consecutive_full_misses=0,
                action=ProgressionAction.PROGRESS_VARIATION,
                explanation=(
                    "You reached the top of the rep range on both sets, "
                    "so your movement progressed."
                ),
                next_exercise_id=str(progression_ids[0]),
            )
        increment = available_increment or weight_increment
        next_weight = round_to_available_increment(
            current_weight + weight_increment, increment
        )
        return ProgressionResult(
            next_weight=next_weight,
            next_target_reps=min_reps,
            consecutive_full_misses=0,
            action=ProgressionAction.INCREASE_WEIGHT,
            explanation=(
                "You reached the top of the rep range on both sets, "
                "so your weight increased."
            ),
        )

    both_meet_target = (
        set_1_reps >= current_target_reps and set_2_reps >= current_target_reps
    )
    if both_meet_target and current_target_reps < max_reps:
        return ProgressionResult(
            next_weight=current_weight,
            next_target_reps=current_target_reps + 1,
            consecutive_full_misses=0,
            action=ProgressionAction.INCREASE_REPS,
            explanation="You completed both sets, so your rep target increased.",
        )

    both_below_minimum = set_1_reps < min_reps and set_2_reps < min_reps
    if both_below_minimum:
        misses = consecutive_full_misses + 1
        if misses >= 2:
            increment = available_increment or max(weight_increment, 1.0)
            return ProgressionResult(
                next_weight=round_to_available_increment(
                    current_weight * 0.925, increment
                ),
                next_target_reps=min_reps,
                consecutive_full_misses=0,
                action=ProgressionAction.REDUCE_WEIGHT,
                explanation=(
                    "You missed the minimum twice, so the weight was reduced "
                    "slightly to rebuild."
                ),
            )
        return ProgressionResult(
            next_weight=current_weight,
            next_target_reps=current_target_reps,
            consecutive_full_misses=misses,
            action=ProgressionAction.WARNING,
            explanation=(
                "Both sets missed the minimum. Try the same weight once more "
                "before reducing it."
            ),
        )

    if (
        set_1_reps >= min_reps
        and set_2_reps >= min_reps
        and (set_1_reps >= current_target_reps or set_2_reps >= current_target_reps)
    ):
        explanation = "You are close to the target. Keep the same weight and try again."
    elif set_1_reps < min_reps or set_2_reps < min_reps:
        explanation = "One set missed the minimum. Keep the weight the same and try again next session."
    else:
        explanation = "Stay at this weight and repeat the same rep target."
    return ProgressionResult(
        next_weight=current_weight,
        next_target_reps=current_target_reps,
        consecutive_full_misses=0,
        action=ProgressionAction.HOLD,
        explanation=explanation,
    )


def deload_prescription(
    *, normal_weight: float, min_reps: int, available_increment: float
) -> ProgressionResult:
    return ProgressionResult(
        next_weight=round_to_available_increment(normal_weight * 0.60, available_increment),
        next_target_reps=min_reps,
        consecutive_full_misses=0,
        action=ProgressionAction.DELOAD_HOLD,
        explanation="This is a lighter recovery week. Stop each set well before failure.",
    )


def evaluate_weekly_checkin(
    *,
    performance_trend: str,
    recovery_rating: str,
    previous_poor_recovery_streak: int,
    previous_declining_performance_streak: int,
) -> CheckInDecision:
    poor_streak = (
        previous_poor_recovery_streak + 1
        if recovery_rating == RecoveryRating.POOR.value
        else 0
    )
    decline_streak = (
        previous_declining_performance_streak + 1
        if performance_trend == "declining"
        else 0
    )
    if poor_streak >= 2:
        return CheckInDecision(
            action="schedule_deload",
            explanation="Recovery has been poor for two weeks, so next week will be lighter.",
            poor_recovery_streak=0,
            declining_performance_streak=decline_streak,
        )
    if performance_trend == "improving" and recovery_rating in {"good", "average"}:
        explanation = "You are progressing and recovering well. Your program will stay the same."
        action = "continue"
    elif performance_trend == "same":
        explanation = "Your performance is stable. Keep the program the same and continue building reps."
        action = "continue"
    elif performance_trend == "declining":
        explanation = "One difficult week is normal. Keep the program the same and monitor recovery."
        action = "monitor"
    else:
        explanation = "Keep the program the same and continue exercise-level progression."
        action = "continue"
    return CheckInDecision(
        action=action,
        explanation=explanation,
        poor_recovery_streak=poor_streak,
        declining_performance_streak=decline_streak,
    )


def equipment_allows(exercise: Mapping[str, Any], equipment_level: str) -> bool:
    capabilities = EQUIPMENT_CAPABILITIES[EquipmentLevel(equipment_level)]
    required = set(exercise.get("equipment_requirements") or [])
    return required.issubset(capabilities)


def choose_approved_substitution(
    *,
    exercise: Mapping[str, Any],
    pain_region: str,
    equipment_level: str,
    exercise_catalog: Mapping[str, Mapping[str, Any]],
) -> Mapping[str, Any] | None:
    for candidate_id in exercise.get("approved_substitution_ids") or []:
        candidate = exercise_catalog.get(str(candidate_id))
        if not candidate:
            continue
        if pain_region in set(candidate.get("contraindicated_pain_regions") or []):
            continue
        if not equipment_allows(candidate, equipment_level):
            continue
        source_pattern = str(exercise.get("movement_pattern") or "")
        candidate_pattern = str(candidate.get("movement_pattern") or "")
        source_group = str(exercise.get("movement_group") or "")
        candidate_group = str(candidate.get("movement_group") or "")
        if candidate_pattern != source_pattern and candidate_group != source_group:
            continue
        return candidate
    return None


def restriction_targets_exercise(
    exercise: Mapping[str, Any], restriction_notes: str | None
) -> bool:
    if not restriction_notes:
        return True
    notes = re.sub(r"[^a-z0-9 ]+", " ", restriction_notes.lower())
    display = re.sub(
        r"[^a-z0-9 ]+",
        " ",
        str(exercise.get("display_name") or "").lower(),
    ).strip()
    exercise_id = str(exercise.get("exercise_id") or "").replace("_", " ")
    if display and display in notes:
        return True
    if exercise_id and exercise_id in notes:
        return True

    equipment_words = {"barbell", "dumbbell", "machine", "cable", "band"}
    named_equipment = equipment_words.intersection(notes.split())
    if named_equipment and not named_equipment.intersection(display.split()):
        return False

    generic_movement_words = {
        "press",
        "row",
        "curl",
        "raise",
        "extension",
        "fly",
        "pull",
        "push",
    }
    meaningful = [
        token
        for token in display.split()
        if len(token) >= 4
        and token not in equipment_words
        and token not in generic_movement_words
    ]
    return any(token in notes for token in meaningful)
