"""Program Agent V2 Step 10 — weekly results contract tests."""

from __future__ import annotations

import json
import unittest

from pydantic import ValidationError

from app.services.program_agent_v2_quality_contracts import QualityReviewStatus
from app.services.program_agent_v2_taxonomy import SplitId
from app.services.program_agent_v2_weekly_results_contracts import (
    CompiledWeeklyResults,
    CompletedWorkingSet,
    ExerciseExecutionRecord,
    ExerciseExecutionStatus,
    ExerciseFeedbackRecord,
    ExerciseSentiment,
    FailureEffortConfirmation,
    LoadUnit,
    RequestedExerciseAction,
    WeeklyAdherenceSummary,
    WeeklyClientCheckIn,
    WeeklyClientFeedbackSummary,
    WeeklyExecutionInput,
    WeeklyRecoverySummary,
    WeeklyResultsFinding,
    WeeklyResultsFindingCode,
    WeeklyResultsFindingSeverity,
    WeeklyResultsStatus,
    WorkoutExecutionRecord,
    WorkoutExecutionStatus,
)


def _set(**kwargs) -> CompletedWorkingSet:
    base = {
        "set_number": 1,
        "reps": 5,
        "load": 100.0,
        "load_unit": LoadUnit.LB,
        "completed": True,
        "failure_confirmation": FailureEffortConfirmation.CONFIRMED,
        "pain_reported": False,
    }
    base.update(kwargs)
    return CompletedWorkingSet.model_validate(base)


def _checkin(**kwargs) -> WeeklyClientCheckIn:
    base = {"submitted": True, "recovery": 4, "sleep_quality": 4, "motivation": 4}
    base.update(kwargs)
    return WeeklyClientCheckIn.model_validate(base)


class WeeklyResultsContractTests(unittest.TestCase):
    def test_valid_completed_set_parses(self):
        s = _set(set_number=2, reps=6)
        self.assertEqual(s.reps, 6)

    def test_bool_rejected_as_reps(self):
        with self.assertRaises(ValidationError):
            _set(reps=True)  # type: ignore[arg-type]

    def test_numeric_string_rejected_as_load(self):
        with self.assertRaises(ValidationError):
            _set(load="100")  # type: ignore[arg-type]

    def test_non_finite_load_rejected(self):
        with self.assertRaises(ValidationError):
            _set(load=float("nan"))

    def test_invalid_load_unit_rejected(self):
        with self.assertRaises(ValidationError):
            _set(load_unit="stones")  # type: ignore[arg-type]

    def test_completed_exercise_requires_performed(self):
        with self.assertRaises(ValidationError):
            ExerciseExecutionRecord.model_validate(
                {
                    "slot_id": "fb_primary_squat",
                    "prescribed_exercise_id": "pendulum_squat",
                    "performed_exercise_id": None,
                    "status": "completed",
                    "working_sets": [_set().model_dump(mode="json")],
                }
            )

    def test_skipped_exercise_forbids_sets(self):
        with self.assertRaises(ValidationError):
            ExerciseExecutionRecord.model_validate(
                {
                    "slot_id": "fb_primary_squat",
                    "prescribed_exercise_id": "pendulum_squat",
                    "status": "skipped",
                    "working_sets": [_set().model_dump(mode="json")],
                }
            )

    def test_substitution_requires_different_performed(self):
        with self.assertRaises(ValidationError):
            ExerciseExecutionRecord.model_validate(
                {
                    "slot_id": "fb_primary_squat",
                    "prescribed_exercise_id": "pendulum_squat",
                    "performed_exercise_id": "pendulum_squat",
                    "status": "substituted",
                    "substitution_reason": "knee",
                    "working_sets": [],
                }
            )

    def test_substitution_requires_reason(self):
        with self.assertRaises(ValidationError):
            ExerciseExecutionRecord.model_validate(
                {
                    "slot_id": "fb_primary_squat",
                    "prescribed_exercise_id": "pendulum_squat",
                    "performed_exercise_id": "hack_squat",
                    "status": "substituted",
                    "working_sets": [],
                }
            )

    def test_completed_workout_requires_exercises(self):
        with self.assertRaises(ValidationError):
            WorkoutExecutionRecord.model_validate(
                {"workout_id": "full_body", "status": "completed", "exercises": []}
            )

    def test_skipped_workout_forbids_exercises(self):
        with self.assertRaises(ValidationError):
            WorkoutExecutionRecord.model_validate(
                {
                    "workout_id": "full_body",
                    "status": "skipped",
                    "exercises": [
                        {
                            "slot_id": "fb_primary_squat",
                            "prescribed_exercise_id": "pendulum_squat",
                            "status": "skipped",
                        }
                    ],
                }
            )

    def test_duplicate_workout_ids_rejected(self):
        ex = {
            "slot_id": "fb_primary_squat",
            "prescribed_exercise_id": "pendulum_squat",
            "performed_exercise_id": "pendulum_squat",
            "status": "completed",
            "working_sets": [
                _set(set_number=1).model_dump(mode="json"),
                _set(set_number=2).model_dump(mode="json"),
            ],
        }
        with self.assertRaises(ValidationError):
            WeeklyExecutionInput.model_validate(
                {
                    "workouts": [
                        {"workout_id": "full_body", "status": "completed", "exercises": [ex]},
                        {"workout_id": "full_body", "status": "skipped", "exercises": []},
                    ],
                    "check_in": _checkin().model_dump(mode="json"),
                }
            )

    def test_replace_request_requires_reason(self):
        with self.assertRaises(ValidationError):
            ExerciseFeedbackRecord.model_validate(
                {
                    "exercise_id": "pendulum_squat",
                    "sentiment": "disliked",
                    "requested_action": "replace",
                }
            )

    def test_non_string_tuple_rejected(self):
        with self.assertRaises(ValidationError):
            WeeklyClientCheckIn.model_validate(
                {"submitted": True, "pain_regions": [1]}
            )

    def test_weekly_execution_week_number_rules(self):
        ok = WeeklyExecutionInput.model_validate(
            {
                "completed_week_number": 2,
                "workouts": [],
                "check_in": _checkin().model_dump(mode="json"),
            }
        )
        self.assertEqual(ok.completed_week_number, 2)
        with self.assertRaises(ValidationError):
            WeeklyExecutionInput.model_validate(
                {
                    "completed_week_number": 0,
                    "workouts": [],
                    "check_in": _checkin().model_dump(mode="json"),
                }
            )
        with self.assertRaises(ValidationError):
            WeeklyExecutionInput.model_validate(
                {
                    "completed_week_number": True,
                    "workouts": [],
                    "check_in": _checkin().model_dump(mode="json"),
                }
            )

    def test_extra_input_fields_rejected(self):
        with self.assertRaises(ValidationError):
            WeeklyExecutionInput.model_validate(
                {
                    "workouts": [],
                    "check_in": _checkin().model_dump(mode="json"),
                    "client_id": "x",
                }
            )

    def test_finding_severity_consistency(self):
        with self.assertRaises(ValidationError):
            WeeklyResultsFinding(
                code=WeeklyResultsFindingCode.PAIN_REPORTED,
                severity=WeeklyResultsFindingSeverity.BLOCKER,
                message="pain",
                requires_coach_review=False,
                blocks_adaptation=True,
            )

    def _adherence(self) -> WeeklyAdherenceSummary:
        return WeeklyAdherenceSummary(
            planned_workout_count=1,
            completed_workout_count=1,
            partial_workout_count=0,
            skipped_workout_count=0,
            missing_workout_count=0,
            workout_completion_percent=100,
            planned_exercise_count=1,
            completed_exercise_count=1,
            exercise_completion_percent=100,
            prescribed_working_set_count=2,
            completed_working_set_count=2,
            working_set_completion_percent=100,
        )

    def _recovery(self) -> WeeklyRecoverySummary:
        return WeeklyRecoverySummary(
            check_in_submitted=True,
            recovery=4,
            requires_coach_review=False,
        )

    def _feedback(self) -> WeeklyClientFeedbackSummary:
        return WeeklyClientFeedbackSummary(
            free_text_present=False,
            requires_coach_review=False,
        )

    def _base_compiled_kwargs(self) -> dict:
        return {
            "completed_week_number": 1,
            "source_review_status": QualityReviewStatus.PASS,
            "source_split_id": SplitId.FULL_BODY_1,
            "source_program_name": "Test",
            "source_program_fingerprint": "a" * 64,
            "adherence": self._adherence(),
            "recovery": self._recovery(),
            "client_feedback": self._feedback(),
        }

    def test_blocked_output_requires_blockers(self):
        with self.assertRaises(ValidationError):
            CompiledWeeklyResults(
                **self._base_compiled_kwargs(),
                status=WeeklyResultsStatus.BLOCKED,
                findings=(),
                blocker_count=0,
                review_finding_count=0,
                usable_completed_exercise_count=0,
                ready_for_adaptation=False,
                requires_coach_review=True,
                block_reasons=("x",),
            )

    def test_needs_review_requires_review_findings(self):
        with self.assertRaises(ValidationError):
            CompiledWeeklyResults(
                **self._base_compiled_kwargs(),
                status=WeeklyResultsStatus.NEEDS_REVIEW,
                findings=(),
                blocker_count=0,
                review_finding_count=0,
                usable_completed_exercise_count=1,
                ready_for_adaptation=True,
                requires_coach_review=True,
                review_reasons=("x",),
            )

    def test_ready_forbids_review_reasons(self):
        with self.assertRaises(ValidationError):
            CompiledWeeklyResults(
                **self._base_compiled_kwargs(),
                status=WeeklyResultsStatus.READY_FOR_ADAPTATION,
                findings=(),
                blocker_count=0,
                review_finding_count=0,
                usable_completed_exercise_count=1,
                ready_for_adaptation=True,
                requires_coach_review=False,
                review_reasons=("nope",),
            )

    def test_finding_counts_must_match(self):
        finding = WeeklyResultsFinding(
            code=WeeklyResultsFindingCode.PAIN_REPORTED,
            severity=WeeklyResultsFindingSeverity.REVIEW,
            message="pain",
            requires_coach_review=True,
            blocks_adaptation=False,
        )
        with self.assertRaises(ValidationError):
            CompiledWeeklyResults(
                **self._base_compiled_kwargs(),
                status=WeeklyResultsStatus.NEEDS_REVIEW,
                findings=(finding,),
                blocker_count=0,
                review_finding_count=0,
                usable_completed_exercise_count=1,
                ready_for_adaptation=True,
                requires_coach_review=True,
                review_reasons=("pain",),
            )

    def test_json_serialization(self):
        finding = WeeklyResultsFinding(
            code=WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL,
            severity=WeeklyResultsFindingSeverity.BLOCKER,
            message="none",
            requires_coach_review=True,
            blocks_adaptation=True,
        )
        compiled = CompiledWeeklyResults(
            **self._base_compiled_kwargs(),
            status=WeeklyResultsStatus.BLOCKED,
            findings=(finding,),
            blocker_count=1,
            review_finding_count=0,
            usable_completed_exercise_count=0,
            ready_for_adaptation=False,
            requires_coach_review=True,
            block_reasons=("none",),
        )
        json.dumps(compiled.model_dump(mode="json"))

    def test_fingerprint_must_be_64_hex(self):
        with self.assertRaises(ValidationError):
            CompiledWeeklyResults(
                **{**self._base_compiled_kwargs(), "source_program_fingerprint": "not-hex"},
                status=WeeklyResultsStatus.BLOCKED,
                findings=(
                    WeeklyResultsFinding(
                        code=WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL,
                        severity=WeeklyResultsFindingSeverity.BLOCKER,
                        message="none",
                        requires_coach_review=True,
                        blocks_adaptation=True,
                    ),
                ),
                blocker_count=1,
                review_finding_count=0,
                usable_completed_exercise_count=0,
                ready_for_adaptation=False,
                requires_coach_review=True,
                block_reasons=("none",),
            )

    def test_bool_rejected_as_blocker_count(self):
        with self.assertRaises(ValidationError):
            CompiledWeeklyResults(
                **self._base_compiled_kwargs(),
                status=WeeklyResultsStatus.BLOCKED,
                findings=(
                    WeeklyResultsFinding(
                        code=WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL,
                        severity=WeeklyResultsFindingSeverity.BLOCKER,
                        message="none",
                        requires_coach_review=True,
                        blocks_adaptation=True,
                    ),
                ),
                blocker_count=True,  # type: ignore[arg-type]
                review_finding_count=0,
                usable_completed_exercise_count=0,
                ready_for_adaptation=False,
                requires_coach_review=True,
                block_reasons=("none",),
            )

    def test_duplicate_exercise_slots_accepted_by_input_contract(self):
        sets = [_set().model_dump(mode="json"), _set(set_number=2).model_dump(mode="json")]
        ex = {
            "slot_id": "fb_primary_squat",
            "prescribed_exercise_id": "pendulum_squat",
            "performed_exercise_id": "pendulum_squat",
            "status": "completed",
            "working_sets": sets,
        }
        workout = WorkoutExecutionRecord.model_validate(
            {
                "workout_id": "w1",
                "status": "completed",
                "exercises": [ex, ex],
            }
        )
        self.assertEqual(len(workout.exercises), 2)
        self.assertEqual(workout.exercises[0].slot_id, workout.exercises[1].slot_id)

    def test_soreness_map_nested_immutability(self):
        checkin = _checkin(soreness_by_muscle={"quads": 2})
        self.assertEqual(checkin.soreness_by_muscle, (("quads", 2),))
        with self.assertRaises(TypeError):
            checkin.soreness_by_muscle[0] = ("quads", 5)  # type: ignore[index]
        dumped = checkin.model_dump(mode="json")["soreness_by_muscle"]
        self.assertEqual(dumped, {"quads": 2})
        dumped["quads"] = 9
        self.assertEqual(checkin.soreness_by_muscle, (("quads", 2),))


if __name__ == "__main__":
    unittest.main()
