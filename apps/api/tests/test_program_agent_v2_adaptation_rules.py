"""Program Agent V2 Step 11 — adaptation progression policy tests."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

from app.services.program_agent_v2_adaptation_contracts import (
    AdaptationEvidenceConfidence,
    ProgressionDirective,
)
from app.services.program_agent_v2_adaptation_contracts import SlotAdaptationAction
from app.services.program_agent_v2_adaptation_rules import (
    derive_optional_slot_policy,
    derive_progression_policy,
    has_active_pain,
    map_execution_confidence,
    poor_recovery,
)
from app.services.program_agent_v2_weekly_results import compile_weekly_results
from app.services.program_agent_v2_weekly_results_contracts import (
    ExecutionConfidence,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import _decision_from_kind, _stack  # noqa: E402
from test_program_agent_v2_quality import _review_stack  # noqa: E402
from test_program_agent_v2_weekly_results import (  # noqa: E402
    _build_case,
    _complete_execution_for,
    _default_sets,
    _good_checkin,
)


def _reviewed(*, days: int = 1):
    stack = _stack(days=days)
    reviewed = _review_stack(
        stack, _decision_from_kind(None, stack[-1]), clear_upstream=True
    )
    return reviewed.model_copy(
        update={
            "final_requires_coach_review": False,
            "final_review_reasons": (),
        }
    )


def _first_compiled(*, days: int = 1, inject: str | None = None, check_in=None):
    reviewed = _reviewed(days=days)
    ci = check_in if check_in is not None else _good_checkin()
    if inject in {
        "bodyweight_load",
        "bodyweight_upper",
        "mixed_units",
        "one_completed_set",
    }:
        reviewed, execution = _adaptation_inject(reviewed, inject=inject, check_in=ci)
    elif inject:
        reviewed, execution = _build_case(reviewed, inject=inject, check_in=ci)
    else:
        execution = _complete_execution_for(reviewed, check_in=ci)
    compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
    exercise = compiled.workout_results[0].exercise_results[0]
    return compiled, exercise


def _adaptation_inject(reviewed, *, inject: str, check_in: dict):
    if inject == "bodyweight_load":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "working_sets": _default_sets(ex, load=0, load_unit="bodyweight"),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    if inject == "bodyweight_upper":

        def mut(rec, ex, w):
            if ex.order == 1:
                _, hi = (int(x) for x in ex.rep_range.value.split("-"))
                return {
                    **rec,
                    "working_sets": _default_sets(
                        ex, reps=hi, load=0, load_unit="bodyweight"
                    ),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    if inject == "mixed_units":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "working_sets": _default_sets(
                        ex, load=(100, 50), load_unit=("lb", "kg")
                    ),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    if inject == "one_completed_set":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "working_sets": rec["working_sets"][:1]}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )

    raise AssertionError(f"unknown adaptation inject: {inject}")


def _policy(*, inject: str | None = None, check_in=None):
    compiled, exercise = _first_compiled(inject=inject, check_in=check_in)
    return derive_progression_policy(
        compiled_exercise=exercise,
        recovery=compiled.recovery,
    )


class AdaptationRulesTests(unittest.TestCase):
    def test_map_execution_confidence_high(self):
        self.assertEqual(
            map_execution_confidence(ExecutionConfidence.HIGH),
            AdaptationEvidenceConfidence.HIGH,
        )

    def test_map_execution_confidence_medium(self):
        self.assertEqual(
            map_execution_confidence(ExecutionConfidence.MEDIUM),
            AdaptationEvidenceConfidence.MEDIUM,
        )

    def test_map_execution_confidence_low(self):
        self.assertEqual(
            map_execution_confidence(ExecutionConfidence.LOW),
            AdaptationEvidenceConfidence.LOW,
        )

    def test_map_execution_confidence_none(self):
        self.assertEqual(
            map_execution_confidence(ExecutionConfidence.NONE),
            AdaptationEvidenceConfidence.NONE,
        )

    def test_upper_bound_loaded_increase(self):
        policy = _policy(inject="upper_bound")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
        )
        self.assertIn(
            ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
            policy.allowed_directives,
        )

    def test_above_target_loaded_increase_only(self):
        policy = _policy(inject="above_range")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
        )
        self.assertEqual(
            policy.allowed_directives,
            (ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,),
        )

    def test_within_target_keep_load_beat_reps(self):
        policy = _policy()
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.KEEP_LOAD_BEAT_REPS,
        )

    def test_below_target_reduce_load(self):
        policy = _policy(inject="below_reps")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.REDUCE_LOAD_SMALLEST_INCREMENT,
        )

    def test_mixed_band_repeat_or_reduce(self):
        policy = _policy(inject="mixed_reps")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.REPEAT_SAME_LOAD,
        )
        self.assertIn(
            ProgressionDirective.REDUCE_LOAD_SMALLEST_INCREMENT,
            policy.allowed_directives,
        )

    def test_medium_confidence_repeat_same_load(self):
        policy = _policy(inject="one_completed_set")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.REPEAT_SAME_LOAD,
        )
        self.assertEqual(policy.confidence, AdaptationEvidenceConfidence.MEDIUM)

    def test_low_confidence_no_progression(self):
        policy = _policy(inject="failure_unknown")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        )

    def test_none_confidence_reestablish_baseline(self):
        compiled, exercise = _first_compiled(inject="skip_exercise")
        policy = derive_progression_policy(
            compiled_exercise=exercise,
            recovery=compiled.recovery,
        )
        self.assertEqual(exercise.confidence, ExecutionConfidence.NONE)
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.REESTABLISH_BASELINE,
        )

    def test_active_pain_coach_review(self):
        policy = _policy(inject="pain_set")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
        )
        self.assertTrue(policy.requires_coach_review)

    def test_poor_recovery_repeat_when_reliable(self):
        compiled, _exercise = _first_compiled(check_in=_good_checkin(recovery=1))
        policy = derive_progression_policy(
            compiled_exercise=compiled.workout_results[0].exercise_results[0],
            recovery=compiled.recovery,
        )
        self.assertTrue(poor_recovery(compiled.recovery))
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.REPEAT_SAME_LOAD,
        )

    def test_poor_recovery_no_progression_when_unreliable(self):
        policy = _policy(inject="failure_unknown", check_in=_good_checkin(sleep_quality=1))
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.NO_PROGRESSION_DUE_TO_LOW_CONFIDENCE,
        )

    def test_substituted_reestablish_baseline(self):
        policy = _policy(inject="substitute_first")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.REESTABLISH_BASELINE,
        )

    def test_bodyweight_upper_progress_resistance(self):
        policy = _policy(inject="bodyweight_upper")
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.PROGRESS_BODYWEIGHT_RESISTANCE,
        )

    def test_mixed_units_blocks_increase(self):
        policy = _policy(inject="mixed_units")
        self.assertNotIn(
            ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
            policy.allowed_directives,
        )

    def test_unknown_effort_blocks_increase(self):
        policy = _policy(inject="failure_unknown")
        self.assertNotIn(
            ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
            policy.allowed_directives,
        )

    def test_recommended_in_allowed_directives(self):
        for inject in (
            None,
            "upper_bound",
            "below_reps",
            "mixed_reps",
            "substitute_first",
            "pain_set",
        ):
            with self.subTest(inject=inject):
                policy = _policy(inject=inject)
                self.assertIn(policy.recommended_directive, policy.allowed_directives)

    def test_unrelated_shoulder_pain_does_not_force_squat_coach_review(self):
        compiled, exercise = _first_compiled(
            check_in=_good_checkin(pain_regions=["shoulder"])
        )
        # pendulum_squat is knee/lower_back tagged, not shoulder
        self.assertFalse(
            has_active_pain(
                exercise,
                compiled.recovery,
                exercise_pain_regions=("knee", "lower_back"),
                exercise_pain_triggers=("squatting_deep_knee_bend",),
            )
        )
        policy = derive_progression_policy(
            compiled_exercise=exercise,
            recovery=compiled.recovery,
            exercise_pain_regions=("knee", "lower_back"),
            exercise_pain_triggers=("squatting_deep_knee_bend",),
        )
        self.assertNotEqual(
            policy.recommended_directive,
            ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
        )

    def test_related_knee_pain_forces_coach_review(self):
        compiled, exercise = _first_compiled(
            check_in=_good_checkin(pain_regions=["knee"])
        )
        self.assertTrue(
            has_active_pain(
                exercise,
                compiled.recovery,
                exercise_pain_regions=("knee", "lower_back"),
            )
        )
        policy = derive_progression_policy(
            compiled_exercise=exercise,
            recovery=compiled.recovery,
            exercise_pain_regions=("knee", "lower_back"),
        )
        self.assertEqual(
            policy.recommended_directive,
            ProgressionDirective.COACH_REVIEW_BEFORE_PROGRESSION,
        )

    def test_optional_omission_allowed_when_exercise_adherence_low(self):
        compiled, exercise = _first_compiled()
        low = compiled.adherence.model_copy(
            update={
                "exercise_completion_percent": 40,
                "working_set_completion_percent": 40,
                "workout_completion_percent": 100,
            }
        )
        weekly = compiled.model_copy(update={"adherence": low})
        policy = derive_optional_slot_policy(
            compiled_exercise=exercise,
            weekly_results=weekly,
            recovery=weekly.recovery,
            replacement_candidates=(),
            replacement_requested=False,
            session_minutes=75,
            estimated_minutes=60,
        )
        self.assertTrue(policy.omission_allowed)
        self.assertEqual(policy.recommended_action, SlotAdaptationAction.OMIT_OPTIONAL)
        self.assertTrue(
            any("exercise adherence" in reason for reason in policy.reasons)
        )

    def test_optional_omission_rejected_when_adherence_healthy(self):
        compiled, exercise = _first_compiled()
        policy = derive_optional_slot_policy(
            compiled_exercise=exercise,
            weekly_results=compiled,
            recovery=compiled.recovery,
            replacement_candidates=(),
            replacement_requested=False,
            session_minutes=75,
            estimated_minutes=60,
        )
        self.assertFalse(policy.omission_allowed)
        self.assertEqual(policy.recommended_action, SlotAdaptationAction.KEEP)


if __name__ == "__main__":
    unittest.main()
