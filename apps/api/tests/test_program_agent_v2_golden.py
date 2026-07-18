"""Step 1 golden set: loader + hard-rule Week-1 scorer."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

from app.services.program_agent_v2 import load_golden_clients, score_week
from app.services.program_agent_v2.golden import get_golden_client
from app.services.program_agent_v2_assembler import assemble_initial_week_proposal
from app.services.program_agent_v2_assembly_contracts import AssembledInitialWeek
from app.services.program_agent_v2_contracts import (
    ProposedExerciseSlot,
    WeekOnePlanProposal,
)
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_planner_contracts import PlannerSlotAction
from app.services.program_agent_v2_quality import (
    map_golden_failure_to_quality_code,
    review_initial_week_quality,
)
from app.services.program_agent_v2_quality_contracts import (
    QualityFindingCode,
    QualityReviewStatus,
)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import (  # noqa: E402
    _assemble_from_stack,
    _decision_from_kind,
    _stack,
)
from test_program_agent_v2_quality import _clear_upstream, _codes  # noqa: E402


def _ex(
    exercise_id: str,
    name: str,
    *,
    role: str = "",
    sets: str = "2",
    reps: str = "6-8",
    rest_sec: int = 90,
) -> dict:
    return {
        "exercise_id": exercise_id,
        "name": name,
        "role": role,
        "sets": sets,
        "reps": reps,
        "rest_sec": rest_sec,
        "notes": "All 2 sets to failure — that failure should land inside the "
        f"{reps} rep range.",
    }


def _good_week_shoulders_arms() -> dict:
    """Minimal Week 1 that should pass the primary golden client."""
    return {
        "split": "5_PPLUL",
        "week": {
            "week": 1,
            "workouts": [
                {
                    "name": "Push",
                    "duration": 60,
                    "exercises": [
                        _ex("incline_db_press", "Incline Dumbbell Press", role="primary_press", reps="3-6"),
                        _ex("machine_chest_press", "Machine Chest Press", role="secondary_press", reps="3-6"),
                        _ex("cable_lateral_raise", "Cable Lateral Raise", role="lateral_delt_isolation", reps="6-10"),
                        _ex("overhead_cable_extension", "Overhead Cable Extension", role="lengthened_triceps_isolation", reps="6-8"),
                        _ex("cable_pressdown", "Cable Pressdown", role="shortened_triceps_isolation", reps="6-8"),
                    ],
                },
                {
                    "name": "Pull",
                    "duration": 55,
                    "exercises": [
                        _ex("pull_up", "Pull-Up", role="vertical_pull", reps="3-6"),
                        _ex("single_arm_db_row", "Single-Arm Dumbbell Row", role="horizontal_pull", reps="3-6"),
                        _ex("face_pull", "Face Pull", role="rear_delt", reps="6-10"),
                        _ex("db_curl", "Dumbbell Curl", role="biceps_isolation", reps="6-8"),
                        _ex("hammer_curl", "Hammer Curl", role="biceps_isolation", reps="6-8"),
                    ],
                },
                {
                    "name": "Legs",
                    "duration": 60,
                    "exercises": [
                        _ex("back_squat", "Back Squat", role="primary_squat", reps="3-6"),
                        _ex("romanian_deadlift", "Romanian Deadlift", role="hip_hinge", reps="3-6"),
                        _ex("leg_curl", "Leg Curl", role="knee_flexion", reps="6-8"),
                        _ex("calf_raise", "Calf Raise", role="calves", reps="6-10"),
                        _ex("plank", "Plank", role="core", reps="6-8"),
                    ],
                },
                {
                    "name": "Upper",
                    "duration": 60,
                    "exercises": [
                        _ex("db_bench_press", "Dumbbell Bench Press", role="primary_press", reps="3-6"),
                        _ex("lat_pulldown", "Lat Pulldown", role="vertical_pull", reps="3-6"),
                        _ex("single_arm_lateral_raise", "Single-Arm Lateral Raise", role="lateral_delt_isolation", reps="6-10"),
                        _ex("cable_pressdown", "Cable Pressdown", role="triceps_isolation", reps="6-8"),
                        _ex("db_curl", "Dumbbell Curl", role="biceps_isolation", reps="6-8"),
                    ],
                },
                {
                    "name": "Lower",
                    "duration": 55,
                    "exercises": [
                        _ex("leg_press", "Leg Press", role="knee_dominant", reps="3-6"),
                        _ex("romanian_deadlift", "Romanian Deadlift", role="hip_hinge", reps="3-6"),
                        _ex("hip_thrust", "Hip Thrust", role="glute", reps="6-8"),
                        _ex("leg_curl", "Leg Curl", role="knee_flexion", reps="6-8"),
                        _ex("calf_raise", "Calf Raise", role="calves", reps="6-10"),
                    ],
                },
            ],
        },
        "warnings": [],
        "requires_coach_review": False,
    }


class GoldenLoaderTests(unittest.TestCase):
    def test_loads_fourteen_unique_clients(self):
        clients = load_golden_clients()
        self.assertEqual(len(clients), 14)
        ids = [c.id for c in clients]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertIn("hypertrophy_5d_fullgym_shoulders_arms", ids)

    def test_primary_client_has_expected_context_and_rules(self):
        client = get_golden_client("hypertrophy_5d_fullgym_shoulders_arms")
        assert client is not None
        self.assertEqual(client.context["goal"], "build_muscle")
        self.assertEqual(client.context["days_per_week"], 5)
        self.assertEqual(client.context["session_minutes"], 60)
        self.assertEqual(client.context["weak_points"], ["shoulders", "arms"])
        self.assertTrue(client.expect["house_failure_protocol"])
        self.assertTrue(client.expect["forbid_bodyweight_when_full_gym"])
        self.assertTrue(client.coach_notes)

    def test_every_client_has_context_and_expect(self):
        for client in load_golden_clients():
            self.assertTrue(client.context.get("goal"), client.id)
            self.assertIn("days_per_week", client.context)
            self.assertIn("equipment", client.context)
            self.assertIn("workout_count", client.expect)
            self.assertIn("split_family", client.expect)


class GoldenScorerTests(unittest.TestCase):
    def test_good_week_passes_primary_client(self):
        client = get_golden_client("hypertrophy_5d_fullgym_shoulders_arms")
        assert client is not None
        score = score_week(client, _good_week_shoulders_arms())
        self.assertEqual(score.failures, [], msg=score.failures)
        self.assertTrue(score.passed)

    def test_wrong_workout_count_fails(self):
        client = get_golden_client("hypertrophy_5d_fullgym_shoulders_arms")
        assert client is not None
        payload = _good_week_shoulders_arms()
        payload["week"]["workouts"] = payload["week"]["workouts"][:3]
        score = score_week(client, payload)
        self.assertFalse(score.passed)
        self.assertTrue(any("workout_count" in f for f in score.failures))

    def test_push_up_in_full_gym_fails(self):
        client = get_golden_client("hypertrophy_5d_fullgym_shoulders_arms")
        assert client is not None
        payload = _good_week_shoulders_arms()
        payload["week"]["workouts"][0]["exercises"][-1] = _ex(
            "push_up", "Push-Up", role="triceps_isolation", reps="6-8"
        )
        score = score_week(client, payload)
        self.assertFalse(score.passed)
        self.assertTrue(any("forbid_bodyweight" in f for f in score.failures))

    def test_four_sets_fails_house_protocol(self):
        client = get_golden_client("hypertrophy_5d_fullgym_shoulders_arms")
        assert client is not None
        payload = _good_week_shoulders_arms()
        payload["week"]["workouts"][0]["exercises"][0]["sets"] = "4"
        score = score_week(client, payload)
        self.assertFalse(score.passed)
        self.assertTrue(any("house_failure_protocol" in f for f in score.failures))

    def test_compound_after_isolation_fails_order(self):
        client = get_golden_client("hypertrophy_5d_fullgym_shoulders_arms")
        assert client is not None
        payload = _good_week_shoulders_arms()
        # Swap: lateral raise before incline press.
        day = payload["week"]["workouts"][0]["exercises"]
        day[0], day[2] = day[2], day[0]
        score = score_week(client, payload)
        self.assertFalse(score.passed)
        self.assertTrue(any("require_exercise_order" in f for f in score.failures))

    def test_forbidden_squat_fails_knee_client(self):
        client = get_golden_client("fullgym_knee_pain_4d")
        assert client is not None
        payload = {
            "split": "4_ULUL",
            "week": {
                "week": 1,
                "workouts": [
                    {
                        "name": "Upper A",
                        "duration": 60,
                        "exercises": [
                            _ex("db_bench_press", "Dumbbell Bench Press", reps="3-6"),
                            _ex("single_arm_db_row", "Single-Arm Dumbbell Row", reps="3-6"),
                            _ex("cable_lateral_raise", "Cable Lateral Raise", reps="6-10"),
                        ],
                    },
                    {
                        "name": "Lower A",
                        "duration": 60,
                        "exercises": [
                            _ex("back_squat", "Back Squat", reps="3-6"),
                            _ex("romanian_deadlift", "Romanian Deadlift", reps="3-6"),
                            _ex("leg_curl", "Leg Curl", reps="6-8"),
                        ],
                    },
                    {
                        "name": "Upper B",
                        "duration": 55,
                        "exercises": [
                            _ex("machine_chest_press", "Machine Chest Press", reps="3-6"),
                            _ex("lat_pulldown", "Lat Pulldown", reps="3-6"),
                            _ex("db_curl", "Dumbbell Curl", reps="6-8"),
                        ],
                    },
                    {
                        "name": "Lower B",
                        "duration": 55,
                        "exercises": [
                            _ex("leg_press", "Leg Press", reps="3-6"),
                            _ex("romanian_deadlift", "Romanian Deadlift", reps="3-6"),
                            _ex("calf_raise", "Calf Raise", reps="6-10"),
                        ],
                    },
                ],
            },
        }
        score = score_week(client, payload)
        self.assertFalse(score.passed)
        self.assertTrue(
            any("forbid_exercise" in f for f in score.failures),
            msg=score.failures,
        )

    def test_step8_maps_hard_failures_to_quality_codes(self):
        mapping = {
            "workout_count: got 3, want 5": QualityFindingCode.SPLIT_STRUCTURE_MISMATCH,
            "equipment unavailable: cable": QualityFindingCode.EQUIPMENT_UNAVAILABLE,
            "forbid_exercise: back_squat": QualityFindingCode.EXPLICIT_AVOID_SELECTED,
            "house_failure_protocol: sets != 2": QualityFindingCode.PROTOCOL_SETS_MISMATCH,
            "reps above 10": QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH,
            "painful movement to failure": QualityFindingCode.PAIN_TRIGGER_CONFLICT,
            "requires_coach_review missing": QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING,
            "max_session_minutes exceeded": QualityFindingCode.TIME_INELIGIBLE_SLOT_SELECTED,
            "invalid exercise id": QualityFindingCode.NON_V2_EXERCISE,
        }
        for failure, code in mapping.items():
            self.assertEqual(
                map_golden_failure_to_quality_code(failure),
                code,
                msg=failure,
            )

    def test_accepts_spec_engine_weeks_shape(self):
        client = get_golden_client("hypertrophy_4d_fullgym_baseline")
        assert client is not None
        payload = {
            "metadata": {"split_code": "4_ULUL"},
            "weeks": [
                {
                    "week": 1,
                    "status": "generated",
                    "workouts": [
                        {
                            "name": "Upper A",
                            "duration": 60,
                            "exercises": [
                                _ex("incline_db_press", "Incline Dumbbell Press", reps="3-6"),
                                _ex("single_arm_db_row", "Single-Arm Dumbbell Row", reps="3-6"),
                                _ex("cable_lateral_raise", "Cable Lateral Raise", reps="6-10"),
                                _ex("db_curl", "Dumbbell Curl", reps="6-8"),
                            ],
                        },
                        {
                            "name": "Lower A",
                            "duration": 60,
                            "exercises": [
                                _ex("leg_press", "Leg Press", reps="3-6"),
                                _ex("romanian_deadlift", "Romanian Deadlift", reps="3-6"),
                                _ex("leg_curl", "Leg Curl", reps="6-8"),
                                _ex("calf_raise", "Calf Raise", reps="6-10"),
                            ],
                        },
                        {
                            "name": "Upper B",
                            "duration": 55,
                            "exercises": [
                                _ex("machine_chest_press", "Machine Chest Press", reps="3-6"),
                                _ex("lat_pulldown", "Lat Pulldown", reps="3-6"),
                                _ex("cable_pressdown", "Cable Pressdown", reps="6-8"),
                            ],
                        },
                        {
                            "name": "Lower B",
                            "duration": 55,
                            "exercises": [
                                _ex("hack_squat", "Hack Squat", reps="3-6"),
                                _ex("romanian_deadlift", "Romanian Deadlift", reps="3-6"),
                                _ex("plank", "Plank", role="core", reps="6-8"),
                            ],
                        },
                    ],
                }
            ],
        }
        score = score_week(client, payload)
        self.assertTrue(score.passed, msg=score.failures)


class GoldenHardFailureIntegrationTests(unittest.TestCase):
    """Real Step 8 integrations: inject each automatic hard failure → rejected."""

    def _review(self, *, context, stack, decision, assembled):
        return review_initial_week_quality(
            context=context,
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=assembled,
        )

    def _rebuild(self, assembled, *, week=None, proposal_updates=None, **kwargs):
        proposal = assembled.proposal
        updates = dict(proposal_updates or {})
        if week is not None:
            updates["week"] = week
        if updates:
            proposal = WeekOnePlanProposal.model_construct(
                schema_version=proposal.schema_version,
                mode=proposal.mode,
                status=updates.get("status", proposal.status),
                program_name=proposal.program_name,
                summary=proposal.summary,
                split=proposal.split,
                week=updates.get("week", proposal.week),
                assumptions=proposal.assumptions,
                warnings=proposal.warnings,
                requires_coach_review=updates.get(
                    "requires_coach_review", proposal.requires_coach_review
                ),
                review_reasons=updates.get("review_reasons", proposal.review_reasons),
            )
        return AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=proposal,
            provenance=assembled.provenance,
            upstream_requires_coach_review=kwargs.get(
                "upstream_requires", assembled.upstream_requires_coach_review
            ),
            upstream_review_reasons=kwargs.get(
                "upstream_reasons", assembled.upstream_review_reasons
            ),
            assembly_warnings=assembled.assembly_warnings,
        )

    def test_wrong_workout_count_split_structure_mismatch(self):
        stack = _stack(days=3, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        week = assembled.proposal.week.model_copy(
            update={"workouts": assembled.proposal.week.workouts[:1]}
        )
        reviewed = self._review(
            context=stack[0],
            stack=stack,
            decision=decision,
            assembled=self._rebuild(assembled, week=week),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.SPLIT_STRUCTURE_MISMATCH.value, _codes(reviewed)
        )

    def test_unavailable_equipment(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        context = stack[0].model_copy(
            update={"client": stack[0].client.model_copy(update={"equipment": []})}
        )
        reviewed = self._review(
            context=context,
            stack=stack,
            decision=decision,
            assembled=assembled,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(QualityFindingCode.EQUIPMENT_UNAVAILABLE.value, _codes(reviewed))

    def test_prohibited_exercise_explicit_avoid(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        prefs = stack[0].client.preferences.model_copy(
            update={"avoid_exercises": [first.selected_exercise_id]}
        )
        context = stack[0].model_copy(
            update={"client": stack[0].client.model_copy(update={"preferences": prefs})}
        )
        reviewed = self._review(
            context=context,
            stack=stack,
            decision=decision,
            assembled=_clear_upstream(_assemble_from_stack(stack, decision)),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.EXPLICIT_AVOID_SELECTED.value, _codes(reviewed)
        )

    def test_wrong_working_set_count(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        workout = assembled.proposal.week.workouts[0]
        first = workout.exercises[0]
        bad_ex = ProposedExerciseSlot.model_construct(
            slot_id=first.slot_id,
            order=first.order,
            role_id=first.role_id,
            exercise_id=first.exercise_id,
            sets=3,
            rep_range=first.rep_range,
            effort="failure",
            selection_reason=first.selection_reason,
        )
        week = assembled.proposal.week.model_copy(
            update={
                "workouts": (
                    workout.model_copy(
                        update={"exercises": (bad_ex, *workout.exercises[1:])}
                    ),
                )
            }
        )
        reviewed = self._review(
            context=stack[0],
            stack=stack,
            decision=decision,
            assembled=self._rebuild(assembled, week=week),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertTrue(
            QualityFindingCode.PROTOCOL_SETS_MISMATCH.value in _codes(reviewed)
            or QualityFindingCode.ASSEMBLED_CONTRACT_FAILURE.value in _codes(reviewed)
        )

    def test_rep_range_above_ten(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        workout = assembled.proposal.week.workouts[0]
        first = workout.exercises[0]

        class _IllegalRepRange:
            value = "12-15"

        bad_ex = ProposedExerciseSlot.model_construct(
            slot_id=first.slot_id,
            order=first.order,
            role_id=first.role_id,
            exercise_id=first.exercise_id,
            sets=2,
            rep_range=_IllegalRepRange(),  # type: ignore[arg-type]
            effort="failure",
            selection_reason=first.selection_reason,
        )
        week = assembled.proposal.week.model_copy(
            update={
                "workouts": (
                    workout.model_copy(
                        update={"exercises": (bad_ex, *workout.exercises[1:])}
                    ),
                )
            }
        )
        reviewed = self._review(
            context=stack[0],
            stack=stack,
            decision=decision,
            assembled=self._rebuild(assembled, week=week),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH.value, _codes(reviewed)
        )

    def test_pain_trigger_to_failure(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        ex = get_v2_exercise(first.selected_exercise_id)
        if not ex.pain_trigger_tags:
            self.skipTest("no pain tags on first exercise")
        trigger = next(iter(ex.pain_trigger_tags)).value
        limitations = stack[0].client.limitations.model_copy(
            update={"pain_flags": ["knee"], "pain_triggers": {"knee": [trigger]}}
        )
        context = stack[0].model_copy(
            update={
                "client": stack[0].client.model_copy(update={"limitations": limitations})
            }
        )
        assembled = assemble_initial_week_proposal(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
        )
        reviewed = self._review(
            context=context,
            stack=stack,
            decision=decision,
            assembled=assembled,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(QualityFindingCode.PAIN_TRIGGER_CONFLICT.value, _codes(reviewed))

    def test_required_coach_review_missing(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        limitations = stack[0].client.limitations.model_copy(
            update={"pain_flags": ["shoulder"], "pain_triggers": {}}
        )
        context = stack[0].model_copy(
            update={
                "client": stack[0].client.model_copy(update={"limitations": limitations})
            }
        )
        reviewed = self._review(
            context=context,
            stack=stack,
            decision=decision,
            assembled=_clear_upstream(_assemble_from_stack(stack, decision)),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING.value, _codes(reviewed)
        )

    def test_time_constraint_exceeded(self):
        stack = _stack(days=1, session_minutes=45)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        workout = assembled.proposal.week.workouts[0]
        week = assembled.proposal.week.model_copy(
            update={"workouts": (workout.model_copy(update={"estimated_minutes": 90}),)}
        )
        reviewed = self._review(
            context=stack[0],
            stack=stack,
            decision=decision,
            assembled=self._rebuild(assembled, week=week),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.TIME_INELIGIBLE_SLOT_SELECTED.value, _codes(reviewed)
        )

    def test_invalid_exercise_id(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        workout = assembled.proposal.week.workouts[0]
        first = workout.exercises[0]
        bad_ex = ProposedExerciseSlot.model_construct(
            slot_id=first.slot_id,
            order=first.order,
            role_id=first.role_id,
            exercise_id="not_a_real_exercise_xyz",
            sets=2,
            rep_range=first.rep_range,
            effort="failure",
            selection_reason=first.selection_reason,
        )
        week = assembled.proposal.week.model_copy(
            update={
                "workouts": (
                    workout.model_copy(
                        update={"exercises": (bad_ex, *workout.exercises[1:])}
                    ),
                )
            }
        )
        reviewed = self._review(
            context=stack[0],
            stack=stack,
            decision=decision,
            assembled=self._rebuild(assembled, week=week),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(QualityFindingCode.NON_V2_EXERCISE.value, _codes(reviewed))


if __name__ == "__main__":
    unittest.main()
