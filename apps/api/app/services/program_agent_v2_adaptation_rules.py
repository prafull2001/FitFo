"""Program Agent V2 Step 11 — deterministic progression policy helpers.

Pure functions only. No model calls, database access, or program mutation.
"""

from __future__ import annotations

from app.services.program_agent_v2_adaptation_contracts import (
    AdaptationEvidenceConfidence,
    OptionalSlotPolicyResult,
    ProgressionDirective,
    ProgressionPolicyResult,
    SlotAdaptationAction,
)
from app.services.program_agent_v2_candidates import RankedExerciseCandidate
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_schedule import InitialWeekSchedule
from app.services.program_agent_v2_splits import RoleSlotSpec
from app.services.program_agent_v2_weekly_results_contracts import (
    CompiledExerciseResult,
    CompiledWeeklyResults,
    ExerciseExecutionStatus,
    ExercisePerformanceBand,
    ExecutionConfidence,
    FailureEffortConfirmation,
    LoadUnit,
    WeeklyRecoverySummary,
)

_INCREASE_DIRECTIVES: frozenset[ProgressionDirective] = frozenset(
    {
        ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
        ProgressionDirective.PROGRESS_BODYWEIGHT_RESISTANCE,
    }
)


def map_execution_confidence(
    conf: ExecutionConfidence,
) -> AdaptationEvidenceConfidence:
    """Map Step 10 execution confidence to adaptation evidence confidence."""
    return {
        ExecutionConfidence.HIGH: AdaptationEvidenceConfidence.HIGH,
        ExecutionConfidence.MEDIUM: AdaptationEvidenceConfidence.MEDIUM,
        ExecutionConfidence.LOW: AdaptationEvidenceConfidence.LOW,
        ExecutionConfidence.NONE: AdaptationEvidenceConfidence.NONE,
    }[conf]


def poor_recovery(recovery: WeeklyRecoverySummary) -> bool:
    """True when weekly check-in signals poor recovery readiness."""
    if recovery.recovery is not None and recovery.recovery <= 2:
        return True
    if recovery.sleep_quality is not None and recovery.sleep_quality <= 2:
        return True
    if recovery.motivation is not None and recovery.motivation <= 2:
        return True
    if recovery.overall_soreness is not None and recovery.overall_soreness >= 4:
        return True
    return False


def _exercise_tag_values(
    *,
    exercise_pain_regions: tuple[str, ...] = (),
    exercise_pain_triggers: tuple[str, ...] = (),
    prescribed_exercise_id: str | None = None,
) -> tuple[frozenset[str], frozenset[str]]:
    regions = {r.strip().lower().replace("-", "_") for r in exercise_pain_regions if r}
    triggers = {t.strip().lower().replace("-", "_") for t in exercise_pain_triggers if t}
    if prescribed_exercise_id:
        try:
            ex = get_v2_exercise(prescribed_exercise_id)
        except KeyError:
            pass
        else:
            regions.update(t.value for t in ex.pain_region_tags)
            triggers.update(t.value for t in ex.pain_trigger_tags)
    return frozenset(regions), frozenset(triggers)


def has_active_pain(
    compiled_exercise: CompiledExerciseResult,
    recovery: WeeklyRecoverySummary,
    *,
    exercise_pain_regions: tuple[str, ...] = (),
    exercise_pain_triggers: tuple[str, ...] = (),
) -> bool:
    """True when exercise-relevant pain blocks automatic progression."""
    if compiled_exercise.pain_reported:
        return True
    if compiled_exercise.pain_triggers:
        return True

    ex_regions, ex_triggers = _exercise_tag_values(
        exercise_pain_regions=exercise_pain_regions,
        exercise_pain_triggers=exercise_pain_triggers,
        prescribed_exercise_id=compiled_exercise.prescribed_exercise_id,
    )

    compiled_triggers = {
        t.strip().lower().replace("-", "_") for t in compiled_exercise.pain_triggers if t
    }
    if compiled_triggers & ex_triggers:
        return True

    recovery_triggers = {
        t.strip().lower().replace("-", "_") for t in recovery.pain_triggers if t
    }
    if recovery_triggers and ex_triggers and recovery_triggers & ex_triggers:
        return True

    recovery_regions = {
        r.strip().lower().replace("-", "_") for r in recovery.pain_regions if r
    }
    if recovery_regions and ex_regions and recovery_regions & ex_regions:
        return True

    return False


def derive_progression_policy(
    *,
    compiled_exercise: CompiledExerciseResult,
    recovery: WeeklyRecoverySummary,
    exercise_pain_regions: tuple[str, ...] = (),
    exercise_pain_triggers: tuple[str, ...] = (),
) -> ProgressionPolicyResult:
    """Derive allowed and recommended progression directives for one compiled slot."""
    block_increase = _blocks_load_increase(compiled_exercise)
    evidence_confidence = map_execution_confidence(compiled_exercise.confidence)

    if has_active_pain(
        compiled_exercise,
        recovery,
        exercise_pain_regions=exercise_pain_regions,
        exercise_pain_triggers=exercise_pain_triggers,
    ):
        allowed = (
            ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        )
        return _policy_result(
            recommended=ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
            allowed=allowed,
            confidence=evidence_confidence,
            requires_coach_review=True,
            reasons=("active pain requires coach review before progression",),
        )

    if _is_substituted(compiled_exercise):
        capped = _cap_confidence(evidence_confidence, AdaptationEvidenceConfidence.LOW)
        allowed = (
            ProgressionDirective.REESTABLISH_BASELINE,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        )
        return _policy_result(
            recommended=ProgressionDirective.REESTABLISH_BASELINE,
            allowed=allowed,
            confidence=capped,
            reasons=("substituted exercise requires baseline reestablishment",),
        )

    if poor_recovery(recovery):
        return _poor_recovery_policy(
            compiled_exercise=compiled_exercise,
            recovery=recovery,
            evidence_confidence=evidence_confidence,
            exercise_pain_regions=exercise_pain_regions,
            exercise_pain_triggers=exercise_pain_triggers,
        )

    if _is_high_confidence_bodyweight(compiled_exercise):
        recommended, allowed = _bodyweight_band_policy(compiled_exercise.performance_band)
        recommended, allowed = _resolve_progression_directives(
            recommended,
            allowed,
            block_increase=block_increase,
        )
        requires_review = recommended == ProgressionDirective.PROGRESS_BODYWEIGHT_RESISTANCE
        return _policy_result(
            recommended=recommended,
            allowed=allowed,
            confidence=evidence_confidence,
            requires_coach_review=requires_review,
            reasons=_band_reason(compiled_exercise.performance_band, bodyweight=True),
        )

    if _is_high_confidence_loaded(compiled_exercise):
        recommended, allowed = _loaded_band_policy(compiled_exercise.performance_band)
        recommended, allowed = _resolve_progression_directives(
            recommended,
            allowed,
            block_increase=block_increase,
        )
        return _policy_result(
            recommended=recommended,
            allowed=allowed,
            confidence=evidence_confidence,
            reasons=_band_reason(compiled_exercise.performance_band, bodyweight=False),
        )

    if compiled_exercise.confidence == ExecutionConfidence.MEDIUM:
        recommended, allowed = _resolve_progression_directives(
            ProgressionDirective.REPEAT_SAME_LOAD,
            (
                ProgressionDirective.REPEAT_SAME_LOAD,
                ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
            ),
            block_increase=block_increase,
        )
        return _policy_result(
            recommended=recommended,
            allowed=allowed,
            confidence=evidence_confidence,
            reasons=("medium execution confidence; hold load without automatic increase",),
        )

    if compiled_exercise.confidence == ExecutionConfidence.LOW:
        recommended, allowed = _resolve_progression_directives(
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
            (
                ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
                ProgressionDirective.REESTABLISH_BASELINE,
                ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
            ),
            block_increase=block_increase,
        )
        return _policy_result(
            recommended=recommended,
            allowed=allowed,
            confidence=evidence_confidence,
            requires_coach_review=True,
            reasons=("low execution confidence",),
        )

    recommended, allowed = _resolve_progression_directives(
        ProgressionDirective.REESTABLISH_BASELINE,
        (
            ProgressionDirective.REESTABLISH_BASELINE,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        ),
        block_increase=block_increase,
    )
    return _policy_result(
        recommended=recommended,
        allowed=allowed,
        confidence=evidence_confidence,
        reasons=("insufficient execution evidence",),
    )


def derive_optional_slot_policy(
    *,
    compiled_exercise: CompiledExerciseResult | None,
    weekly_results: CompiledWeeklyResults,
    recovery: WeeklyRecoverySummary | None = None,
    schedule: InitialWeekSchedule | None = None,
    slot_spec: RoleSlotSpec | None = None,
    replacement_candidates: tuple[RankedExerciseCandidate, ...] = (),
    replacement_requested: bool = False,
    session_minutes: int | None = None,
    estimated_minutes: int | None = None,
) -> OptionalSlotPolicyResult:
    """Determine whether omit_optional is allowed for an optional slot."""
    _ = schedule
    if slot_spec is not None and slot_spec.required:
        return OptionalSlotPolicyResult(
            omission_allowed=False,
            recommended_action=SlotAdaptationAction.KEEP,
            reasons=("required slots cannot be omitted",),
            requires_coach_review=False,
        )

    recovery = recovery if recovery is not None else weekly_results.recovery
    adherence = weekly_results.adherence
    reasons: list[str] = []

    if adherence.workout_completion_percent < 60:
        reasons.append("workout adherence below 60%")
    if adherence.exercise_completion_percent < 60:
        reasons.append("exercise adherence below 60%")
    if adherence.working_set_completion_percent < 60:
        reasons.append("working-set adherence below 60%")
    if recovery.recovery is not None and recovery.recovery <= 2:
        reasons.append("recovery score <= 2")
    if recovery.sleep_quality is not None and recovery.sleep_quality <= 2:
        reasons.append("sleep quality <= 2")
    if recovery.overall_soreness is not None and recovery.overall_soreness >= 4:
        reasons.append("overall soreness >= 4")
    if recovery.schedule_fit is not None and recovery.schedule_fit <= 2:
        reasons.append("schedule fit <= 2")
    if compiled_exercise is not None and compiled_exercise.pain_reported:
        reasons.append("optional exercise reported pain")
    if replacement_requested and not replacement_candidates:
        reasons.append("replacement requested with no safe candidates")
    if (
        session_minutes is not None
        and estimated_minutes is not None
        and estimated_minutes > session_minutes
    ):
        reasons.append("session duration exceeded available minutes")

    omission_allowed = bool(reasons)
    requires_review = omission_allowed
    recommended = (
        SlotAdaptationAction.OMIT_OPTIONAL
        if omission_allowed
        else SlotAdaptationAction.KEEP
    )
    return OptionalSlotPolicyResult(
        omission_allowed=omission_allowed,
        recommended_action=recommended,
        reasons=tuple(dict.fromkeys(reasons)),
        requires_coach_review=requires_review,
    )


def _policy_result(
    *,
    recommended: ProgressionDirective,
    allowed: tuple[ProgressionDirective, ...],
    confidence: AdaptationEvidenceConfidence,
    requires_coach_review: bool = False,
    reasons: tuple[str, ...] = (),
) -> ProgressionPolicyResult:
    if recommended not in allowed:
        raise ValueError("recommended_directive must be included in allowed_directives")
    return ProgressionPolicyResult(
        recommended_directive=recommended,
        allowed_directives=allowed,
        confidence=confidence,
        requires_coach_review=requires_coach_review,
        reasons=reasons,
    )


def _poor_recovery_policy(
    *,
    compiled_exercise: CompiledExerciseResult,
    recovery: WeeklyRecoverySummary,
    evidence_confidence: AdaptationEvidenceConfidence,
    exercise_pain_regions: tuple[str, ...] = (),
    exercise_pain_triggers: tuple[str, ...] = (),
) -> ProgressionPolicyResult:
    reliable = compiled_exercise.confidence in {
        ExecutionConfidence.HIGH,
        ExecutionConfidence.MEDIUM,
    }
    if reliable:
        recommended = ProgressionDirective.REPEAT_SAME_LOAD
        allowed = (
            ProgressionDirective.REPEAT_SAME_LOAD,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        )
        policy_reasons = ("poor recovery; repeat load when execution evidence is reliable",)
        requires_coach_review = False
    elif has_active_pain(
        compiled_exercise,
        recovery,
        exercise_pain_regions=exercise_pain_regions,
        exercise_pain_triggers=exercise_pain_triggers,
    ):
        recommended = ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION
        allowed = (
            ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        )
        policy_reasons = ("poor recovery with active pain requires coach review",)
        requires_coach_review = True
    else:
        recommended = ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE
        allowed = (
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
            ProgressionDirective.REESTABLISH_BASELINE,
        )
        policy_reasons = ("poor recovery with unreliable execution evidence",)
        requires_coach_review = False

    allowed = _forbid_increase_directives(allowed)
    return _policy_result(
        recommended=recommended,
        allowed=allowed,
        confidence=evidence_confidence,
        requires_coach_review=requires_coach_review,
        reasons=policy_reasons,
    )


def _loaded_band_policy(
    band: ExercisePerformanceBand,
) -> tuple[ProgressionDirective, tuple[ProgressionDirective, ...]]:
    if band == ExercisePerformanceBand.AT_UPPER_BOUND_ALL_SETS:
        return (
            ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
            (
                ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
                ProgressionDirective.REPEAT_SAME_LOAD,
            ),
        )
    if band == ExercisePerformanceBand.ABOVE_TARGET_ALL_SETS:
        return (
            ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
            (ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,),
        )
    if band == ExercisePerformanceBand.WITHIN_TARGET_ALL_SETS:
        return (
            ProgressionDirective.KEEP_LOAD_BEAT_REPS,
            (
                ProgressionDirective.KEEP_LOAD_BEAT_REPS,
                ProgressionDirective.REPEAT_SAME_LOAD,
            ),
        )
    if band == ExercisePerformanceBand.BELOW_TARGET_ANY_SET:
        return (
            ProgressionDirective.REDUCE_LOAD_SMALLEST_INCREMENT,
            (
                ProgressionDirective.REDUCE_LOAD_SMALLEST_INCREMENT,
                ProgressionDirective.REPEAT_SAME_LOAD,
            ),
        )
    if band == ExercisePerformanceBand.MIXED:
        return (
            ProgressionDirective.REPEAT_SAME_LOAD,
            (
                ProgressionDirective.REPEAT_SAME_LOAD,
                ProgressionDirective.REDUCE_LOAD_SMALLEST_INCREMENT,
            ),
        )
    return (
        ProgressionDirective.REPEAT_SAME_LOAD,
        (
            ProgressionDirective.REPEAT_SAME_LOAD,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        ),
    )


def _bodyweight_band_policy(
    band: ExercisePerformanceBand,
) -> tuple[ProgressionDirective, tuple[ProgressionDirective, ...]]:
    if band in {
        ExercisePerformanceBand.AT_UPPER_BOUND_ALL_SETS,
        ExercisePerformanceBand.ABOVE_TARGET_ALL_SETS,
    }:
        return (
            ProgressionDirective.PROGRESS_BODYWEIGHT_RESISTANCE,
            (
                ProgressionDirective.PROGRESS_BODYWEIGHT_RESISTANCE,
                ProgressionDirective.REPEAT_SAME_LOAD,
            ),
        )
    if band == ExercisePerformanceBand.WITHIN_TARGET_ALL_SETS:
        return (
            ProgressionDirective.KEEP_LOAD_BEAT_REPS,
            (
                ProgressionDirective.KEEP_LOAD_BEAT_REPS,
                ProgressionDirective.REPEAT_SAME_LOAD,
            ),
        )
    if band == ExercisePerformanceBand.BELOW_TARGET_ANY_SET:
        return (
            ProgressionDirective.REPEAT_SAME_LOAD,
            (ProgressionDirective.REPEAT_SAME_LOAD,),
        )
    return (
        ProgressionDirective.REPEAT_SAME_LOAD,
        (
            ProgressionDirective.REPEAT_SAME_LOAD,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        ),
    )


def _is_substituted(compiled_exercise: CompiledExerciseResult) -> bool:
    return (
        compiled_exercise.substituted
        or compiled_exercise.execution_status == ExerciseExecutionStatus.SUBSTITUTED
        or compiled_exercise.performance_band == ExercisePerformanceBand.SUBSTITUTED
    )


def _failure_confirmed_both(compiled_exercise: CompiledExerciseResult) -> bool:
    if compiled_exercise.completed_set_count != 2:
        return False
    return all(
        confirmation == FailureEffortConfirmation.CONFIRMED
        for confirmation in compiled_exercise.failure_confirmations
    )


def _matching_loaded_units(compiled_exercise: CompiledExerciseResult) -> bool:
    units = compiled_exercise.load_units_by_set
    if len(units) != compiled_exercise.completed_set_count:
        return False
    if not units or LoadUnit.UNKNOWN in units:
        return False
    if len(set(units)) != 1:
        return False
    return units[0] in {LoadUnit.LB, LoadUnit.KG}


def _is_bodyweight_units(compiled_exercise: CompiledExerciseResult) -> bool:
    units = compiled_exercise.load_units_by_set
    if len(units) != compiled_exercise.completed_set_count or not units:
        return False
    return all(
        unit in {LoadUnit.BODYWEIGHT, LoadUnit.ASSISTED_BODYWEIGHT} for unit in units
    )


def _is_high_confidence_loaded(compiled_exercise: CompiledExerciseResult) -> bool:
    return (
        compiled_exercise.confidence == ExecutionConfidence.HIGH
        and compiled_exercise.completed_set_count == 2
        and compiled_exercise.same_load_across_completed_sets is True
        and _matching_loaded_units(compiled_exercise)
        and _failure_confirmed_both(compiled_exercise)
        and not compiled_exercise.pain_reported
        and not compiled_exercise.pain_triggers
    )


def _is_high_confidence_bodyweight(compiled_exercise: CompiledExerciseResult) -> bool:
    return (
        compiled_exercise.confidence == ExecutionConfidence.HIGH
        and compiled_exercise.completed_set_count == 2
        and _is_bodyweight_units(compiled_exercise)
        and _failure_confirmed_both(compiled_exercise)
        and not compiled_exercise.pain_reported
        and not compiled_exercise.pain_triggers
    )


def _blocks_load_increase(compiled_exercise: CompiledExerciseResult) -> bool:
    units = compiled_exercise.load_units_by_set
    if LoadUnit.UNKNOWN in units:
        return True
    if len(set(units)) > 1:
        return True
    return any(
        confirmation == FailureEffortConfirmation.UNKNOWN
        for confirmation in compiled_exercise.failure_confirmations
    )


def _forbid_increase_directives(
    allowed: tuple[ProgressionDirective, ...],
) -> tuple[ProgressionDirective, ...]:
    return tuple(directive for directive in allowed if directive not in _INCREASE_DIRECTIVES)


def _conservative_hold_allowed() -> tuple[ProgressionDirective, ...]:
    return (
        ProgressionDirective.REPEAT_SAME_LOAD,
        ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
    )


def _resolve_progression_directives(
    recommended: ProgressionDirective,
    allowed: tuple[ProgressionDirective, ...],
    *,
    block_increase: bool,
) -> tuple[ProgressionDirective, tuple[ProgressionDirective, ...]]:
    if not block_increase:
        if recommended not in allowed:
            raise ValueError("recommended_directive must be included in allowed_directives")
        return recommended, allowed

    filtered = _forbid_increase_directives(allowed)
    if not filtered:
        filtered = _conservative_hold_allowed()
    if recommended in _INCREASE_DIRECTIVES:
        recommended = filtered[0]
    elif recommended not in filtered:
        recommended = filtered[0]
    return recommended, filtered


def _cap_confidence(
    confidence: AdaptationEvidenceConfidence,
    ceiling: AdaptationEvidenceConfidence,
) -> AdaptationEvidenceConfidence:
    order = (
        AdaptationEvidenceConfidence.NONE,
        AdaptationEvidenceConfidence.LOW,
        AdaptationEvidenceConfidence.MEDIUM,
        AdaptationEvidenceConfidence.HIGH,
    )
    if order.index(confidence) > order.index(ceiling):
        return ceiling
    return confidence


def _band_reason(
    band: ExercisePerformanceBand,
    *,
    bodyweight: bool,
) -> tuple[str, ...]:
    modality = "bodyweight" if bodyweight else "loaded"
    return (f"{modality} high-confidence performance band: {band.value}",)


__all__ = [
    "derive_optional_slot_policy",
    "derive_progression_policy",
    "has_active_pain",
    "map_execution_confidence",
    "poor_recovery",
]
