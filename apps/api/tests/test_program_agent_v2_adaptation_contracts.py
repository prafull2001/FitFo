"""Program Agent V2 Step 11 — adaptation contract tests."""

from __future__ import annotations

import json
import unittest

from pydantic import ValidationError

from app.services.program_agent_v2_adaptation_contracts import (
    AdaptationFinding,
    AdaptationFindingCode,
    AdaptationFindingSeverity,
    AdaptedExercisePrescription,
    AdaptedWeekTwo,
    ProgressionDirective,
    ProgressionPolicyResult,
    SlotAdaptationAction,
    WeeklyAdaptationBlocked,
    WeeklyAdaptationStatus,
    WeekTwoAdaptationDecision,
    WeekTwoSlotDecision,
    adapted_week_two_to_dict,
    parse_week_two_adaptation_decision,
    week_two_adaptation_decision_json_schema,
    weekly_adaptation_blocked_to_dict,
)
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId, role_rep_range


def _finding(**overrides) -> AdaptationFinding:
    base = dict(
        code=AdaptationFindingCode.REPLACEMENT_REQUESTED,
        severity=AdaptationFindingSeverity.REVIEW,
        message="client requested replacement",
        requires_coach_review=True,
        blocks_adaptation=False,
    )
    base.update(overrides)
    return AdaptationFinding(**base)


def _policy(**overrides) -> ProgressionPolicyResult:
    base = dict(
        recommended_directive=ProgressionDirective.KEEP_LOAD_BEAT_REPS,
        allowed_directives=(
            ProgressionDirective.KEEP_LOAD_BEAT_REPS,
            ProgressionDirective.REPEAT_SAME_LOAD,
        ),
        confidence="high",
        requires_coach_review=False,
    )
    base.update(overrides)
    return ProgressionPolicyResult(**base)


def _keep_slot(**overrides) -> dict:
    base = dict(
        slot_id="fb_primary_squat",
        action="keep",
        role_id="primary_squat",
        previous_exercise_id="pendulum_squat",
        selected_exercise_id="pendulum_squat",
        progression_directive="keep_load_beat_reps",
        adaptation_reason="Week 1 execution supports progression.",
    )
    base.update(overrides)
    return base


def _replace_slot(**overrides) -> dict:
    base = dict(
        slot_id="fb_primary_squat",
        action="replace",
        role_id="primary_squat",
        previous_exercise_id="pendulum_squat",
        selected_exercise_id="hack_squat",
        progression_directive="reestablish_baseline",
        adaptation_reason="Client requested a squat variation swap.",
    )
    base.update(overrides)
    return base


def _minimal_decision(**overrides) -> dict:
    fp = "a" * 64
    base = dict(
        source_program_fingerprint=fp,
        split_id="full_body_1",
        program_name="Week 2 Full Body",
        adaptation_summary="Adapt Week 1 with conservative progression.",
        workouts=[
            {
                "workout_id": "full_body",
                "day_index": 1,
                "preferred_weekday": "wed",
                "slots": [_keep_slot()],
            }
        ],
    )
    base.update(overrides)
    return base


class AdaptationContractTests(unittest.TestCase):
    def test_valid_keep_slot_parses(self):
        slot = WeekTwoSlotDecision.model_validate(_keep_slot())
        self.assertEqual(slot.action, SlotAdaptationAction.KEEP)
        self.assertEqual(slot.selected_exercise_id, slot.previous_exercise_id)

    def test_valid_replace_slot_parses(self):
        slot = WeekTwoSlotDecision.model_validate(_replace_slot())
        self.assertEqual(slot.action, SlotAdaptationAction.REPLACE)
        self.assertNotEqual(slot.selected_exercise_id, slot.previous_exercise_id)

    def test_keep_requires_matching_exercise_ids(self):
        with self.assertRaises(ValidationError):
            WeekTwoSlotDecision.model_validate(
                _keep_slot(selected_exercise_id="hack_squat")
            )

    def test_replace_requires_different_exercise(self):
        with self.assertRaises(ValidationError):
            WeekTwoSlotDecision.model_validate(
                _replace_slot(selected_exercise_id="pendulum_squat")
            )

    def test_replace_progression_directive_restricted(self):
        with self.assertRaises(ValidationError):
            WeekTwoSlotDecision.model_validate(
                _replace_slot(progression_directive="increase_load_smallest_increment")
            )

    def test_omit_optional_forbids_selected_exercise(self):
        with self.assertRaises(ValidationError):
            WeekTwoSlotDecision.model_validate(
                _keep_slot(
                    action="omit_optional",
                    selected_exercise_id="pendulum_squat",
                    progression_directive=None,
                )
            )

    def test_remain_omitted_forbids_previous_exercise(self):
        slot = WeekTwoSlotDecision.model_validate(
            {
                "slot_id": "fb_secondary_horizontal_pull",
                "action": "remain_omitted",
                "role_id": "secondary_horizontal_pull",
                "adaptation_reason": "Optional slot omitted in Week 1.",
            }
        )
        self.assertIsNone(slot.previous_exercise_id)
        self.assertIsNone(slot.selected_exercise_id)

    def test_week_numbers_must_be_one_and_two(self):
        with self.assertRaises(ValidationError):
            parse_week_two_adaptation_decision(
                _minimal_decision(source_week_number=2, target_week_number=2)
            )

    def test_fingerprint_format_rejected(self):
        with self.assertRaises(ValidationError):
            parse_week_two_adaptation_decision(
                _minimal_decision(source_program_fingerprint="NOT_A_FINGERPRINT")
            )

    def test_valid_fingerprint_parses(self):
        decision = parse_week_two_adaptation_decision(_minimal_decision())
        self.assertEqual(len(decision.source_program_fingerprint), 64)

    def test_blocker_severity_consistency(self):
        with self.assertRaises(ValidationError):
            _finding(
                severity=AdaptationFindingSeverity.BLOCKER,
                blocks_adaptation=False,
            )

    def test_review_severity_consistency(self):
        with self.assertRaises(ValidationError):
            _finding(
                severity=AdaptationFindingSeverity.REVIEW,
                blocks_adaptation=True,
            )

    def test_info_severity_consistency(self):
        with self.assertRaises(ValidationError):
            _finding(
                severity=AdaptationFindingSeverity.INFO,
                requires_coach_review=True,
            )

    def test_weekly_adaptation_blocked_parses(self):
        blocked = WeeklyAdaptationBlocked(
            block_reasons=("compiled weekly results are not ready for adaptation",),
        )
        self.assertEqual(blocked.status, "blocked")
        self.assertEqual(blocked.target_week_number, 2)
        payload = weekly_adaptation_blocked_to_dict(blocked)
        self.assertEqual(payload["mode"], "weekly_adaptation")

    def test_adapted_week_ready_status_consistency(self):
        role = ProgramRoleId.PRIMARY_SQUAT
        exercise = AdaptedExercisePrescription(
            slot_id="fb_primary_squat",
            order=1,
            role_id=role,
            exercise_id="pendulum_squat",
            exercise_name="Pendulum Squat",
            previous_exercise_id="pendulum_squat",
            action=SlotAdaptationAction.KEEP,
            rep_range=role_rep_range(role),
            progression_directive=ProgressionDirective.KEEP_LOAD_BEAT_REPS,
            adaptation_reason="Solid Week 1 execution.",
            candidate_rank=1,
            candidate_score=100,
            requires_coach_review=False,
        )
        self.assertEqual(exercise.sets, 2)
        self.assertEqual(exercise.effort, "failure")

    def test_adapted_week_needs_review_consistency(self):
        with self.assertRaises(ValidationError):
            AdaptedExercisePrescription(
                slot_id="fb_primary_squat",
                order=1,
                role_id=ProgramRoleId.PRIMARY_SQUAT,
                exercise_id="pendulum_squat",
                exercise_name="Pendulum Squat",
                previous_exercise_id="pendulum_squat",
                action=SlotAdaptationAction.KEEP,
                rep_range=role_rep_range(ProgramRoleId.PRIMARY_SQUAT),
                progression_directive=ProgressionDirective.KEEP_LOAD_BEAT_REPS,
                adaptation_reason="Needs review slot.",
                candidate_rank=1,
                candidate_score=100,
                requires_coach_review=True,
                review_reasons=(),
            )

    def test_adapted_exercise_sets_must_be_two(self):
        with self.assertRaises(ValidationError):
            AdaptedExercisePrescription(
                slot_id="fb_primary_squat",
                order=1,
                role_id=ProgramRoleId.PRIMARY_SQUAT,
                exercise_id="pendulum_squat",
                exercise_name="Pendulum Squat",
                previous_exercise_id="pendulum_squat",
                action=SlotAdaptationAction.KEEP,
                sets=3,  # type: ignore[arg-type]
                rep_range=role_rep_range(ProgramRoleId.PRIMARY_SQUAT),
                effort="failure",
                progression_directive=ProgressionDirective.KEEP_LOAD_BEAT_REPS,
                adaptation_reason="Invalid sets.",
                candidate_rank=1,
                candidate_score=100,
                requires_coach_review=False,
            )

    def test_adapted_exercise_effort_must_be_failure(self):
        with self.assertRaises(ValidationError):
            AdaptedExercisePrescription(
                slot_id="fb_primary_squat",
                order=1,
                role_id=ProgramRoleId.PRIMARY_SQUAT,
                exercise_id="pendulum_squat",
                exercise_name="Pendulum Squat",
                previous_exercise_id="pendulum_squat",
                action=SlotAdaptationAction.KEEP,
                rep_range=role_rep_range(ProgramRoleId.PRIMARY_SQUAT),
                effort="rpe8",  # type: ignore[arg-type]
                progression_directive=ProgressionDirective.KEEP_LOAD_BEAT_REPS,
                adaptation_reason="Invalid effort.",
                candidate_rank=1,
                candidate_score=100,
                requires_coach_review=False,
            )

    def test_decision_json_schema_is_mapping(self):
        schema = week_two_adaptation_decision_json_schema()
        self.assertIsInstance(schema, dict)
        self.assertIn("properties", schema)

    def test_adapted_week_two_json_round_trip(self):
        decision = parse_week_two_adaptation_decision(_minimal_decision())
        blocked = WeeklyAdaptationBlocked(block_reasons=("blocked",))
        decision_blob = json.dumps(decision.model_dump(mode="json"), sort_keys=True)
        blocked_blob = json.dumps(
            weekly_adaptation_blocked_to_dict(blocked), sort_keys=True
        )
        self.assertIn("adapted", decision_blob)
        self.assertIn("blocked", blocked_blob)
        reparsed = WeekTwoAdaptationDecision.model_validate(json.loads(decision_blob))
        self.assertEqual(reparsed.split_id, SplitId.FULL_BODY_1)

    def test_progression_policy_recommended_in_allowed(self):
        with self.assertRaises(ValidationError):
            _policy(
                recommended_directive=ProgressionDirective.INCREASE_LOAD_SMALLEST_INCREMENT,
                allowed_directives=(ProgressionDirective.REPEAT_SAME_LOAD,),
            )


if __name__ == "__main__":
    unittest.main()
