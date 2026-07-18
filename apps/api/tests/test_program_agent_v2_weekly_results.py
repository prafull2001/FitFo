"""Program Agent V2 Step 10 — weekly results compiler tests."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any

from app.services.program_agent_v2_performance_rules import (
    classify_execution_confidence,
    classify_performance_band,
    credited_completed_sets,
    half_up_percent,
    same_load_across_completed_sets,
)
from app.services.program_agent_v2_quality_contracts import QualityReviewStatus
from app.services.program_agent_v2_weekly_results import (
    compile_weekly_results,
    fingerprint_reviewed_week,
    summarize_exercise_performance,
    validate_compiled_weekly_results,
)
from app.services.program_agent_v2_weekly_results_contracts import (
    ExecutionConfidence,
    ExerciseExecutionStatus,
    ExercisePerformanceBand,
    ExerciseSentiment,
    FailureEffortConfirmation,
    LoadUnit,
    RequestedExerciseAction,
    WeeklyClientCheckIn,
    WeeklyExecutionInput,
    WeeklyResultsFindingCode,
    WeeklyResultsStatus,
    WorkoutExecutionStatus,
    compiled_weekly_results_to_dict,
    weekly_execution_input_to_dict,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import (  # noqa: E402
    _decision_from_kind,
    _stack,
)
from test_program_agent_v2_quality import (  # noqa: E402
    _clear_upstream,
    _review_stack,
)

_CASES = (
    Path(__file__).resolve().parent
    / "fixtures"
    / "program_agent_v2_weekly_results_cases.json"
)

_SUPPORTED_EXPECT = frozenset(
    {
        "status",
        "has_code",
        "missing_code",
        "performance_band",
        "same_load",
        "workout_pct",
        "exercise_pct",
        "set_pct",
        "ready",
        "fingerprint_stable",
        "fingerprint_changes",
        "deterministic_repeat",
        "execution_unchanged",
        "no_recommendation",
        "free_text_present",
        "days",
        "inject",
        "check_in",
        "slot_index",
        "reps",
        "sets_count",
        "duration",
        "usable_min",
    }
)


def _assert_expect_keys(expect: dict[str, Any]) -> None:
    unknown = set(expect) - _SUPPORTED_EXPECT
    if unknown:
        raise AssertionError(f"unknown expectation keys: {sorted(unknown)}")


def _reviewed(*, days: int = 1, session_minutes: int = 75, clear: bool = True):
    stack = _stack(days=days, session_minutes=session_minutes)
    decision = _decision_from_kind(None, stack[-1])
    return _review_stack(stack, decision, clear_upstream=clear)


def _good_checkin(**kwargs) -> dict[str, Any]:
    base = {
        "submitted": True,
        "recovery": 4,
        "sleep_quality": 4,
        "motivation": 4,
        "overall_soreness": 2,
        "schedule_fit": 4,
        "exercise_feedback": [],
        "pain_regions": [],
        "pain_triggers": [],
        "soreness_by_muscle": {},
        "free_text": None,
    }
    base.update(kwargs)
    return base


def _default_sets(ex, *, reps=None, load=100.0, load_unit="lb", failure="confirmed"):
    lo, hi = (int(x) for x in ex.rep_range.value.split("-"))
    mid = (lo + hi) // 2
    r = mid if reps is None else reps
    return [
        {
            "set_number": 1,
            "reps": r if not isinstance(r, tuple) else r[0],
            "load": load if not isinstance(load, tuple) else load[0],
            "load_unit": load_unit if not isinstance(load_unit, tuple) else load_unit[0],
            "completed": True,
            "failure_confirmation": failure
            if not isinstance(failure, tuple)
            else failure[0],
            "pain_reported": False,
        },
        {
            "set_number": 2,
            "reps": r if not isinstance(r, tuple) else r[1],
            "load": load if not isinstance(load, tuple) else load[1],
            "load_unit": load_unit if not isinstance(load_unit, tuple) else load_unit[1],
            "completed": True,
            "failure_confirmation": failure
            if not isinstance(failure, tuple)
            else failure[1],
            "pain_reported": False,
        },
    ]


def _complete_execution_for(
    reviewed,
    *,
    check_in: dict | None = None,
    mutate_exercise=None,
    workout_overrides: dict | None = None,
    extra_workouts: list | None = None,
    omit_workout_ids: set | None = None,
) -> WeeklyExecutionInput:
    workouts = []
    for w in reviewed.assembled.proposal.week.workouts:
        if omit_workout_ids and w.workout_id in omit_workout_ids:
            continue
        exercises = []
        for ex in w.exercises:
            rec = {
                "slot_id": ex.slot_id,
                "prescribed_exercise_id": ex.exercise_id,
                "performed_exercise_id": ex.exercise_id,
                "status": "completed",
                "working_sets": _default_sets(ex),
                "pain_regions": [],
                "pain_triggers": [],
            }
            if mutate_exercise is not None:
                rec = mutate_exercise(rec, ex, w)
            exercises.append(rec)
        wrec = {
            "workout_id": w.workout_id,
            "status": "completed",
            "duration_minutes": w.estimated_minutes or 60,
            "exercises": exercises,
            "pain_regions": [],
            "pain_triggers": [],
        }
        if workout_overrides and w.workout_id in workout_overrides:
            wrec.update(workout_overrides[w.workout_id])
        workouts.append(wrec)
    if extra_workouts:
        workouts.extend(extra_workouts)
    return WeeklyExecutionInput.model_validate(
        {
            "workouts": workouts,
            "check_in": check_in if check_in is not None else _good_checkin(),
        }
    )


def _reject_reviewed(reviewed):
    qr = reviewed.quality_review.model_copy(
        update={
            "status": QualityReviewStatus.REJECTED,
            "hard_failure_count": max(1, reviewed.quality_review.hard_failure_count),
            "final_review_reasons": ("rejected",),
            "final_requires_coach_review": True,
        }
    )
    return reviewed.model_copy(
        update={
            "status": QualityReviewStatus.REJECTED,
            "quality_review": qr,
            "final_review_reasons": ("rejected",),
            "final_requires_coach_review": True,
        }
    )


def _build_case(reviewed, *, inject: str | None, check_in: dict):
    """Build (reviewed, execution) for a fixture inject key."""
    if inject == "empty":
        return reviewed, WeeklyExecutionInput(
            workouts=(),
            check_in=WeeklyClientCheckIn.model_validate(
                check_in if check_in else {"submitted": False}
            ),
        )
    if inject == "empty_actionable":
        eid = reviewed.assembled.proposal.week.workouts[0].exercises[0].exercise_id
        return reviewed, WeeklyExecutionInput.model_validate(
            {
                "workouts": [],
                "check_in": _good_checkin(
                    exercise_feedback=[
                        {
                            "exercise_id": eid,
                            "sentiment": "liked",
                            "requested_action": "keep",
                        }
                    ]
                ),
            }
        )
    if inject == "rejected_source":
        reviewed = _reject_reviewed(reviewed)
        return reviewed, _complete_execution_for(reviewed, check_in=check_in)
    if inject == "skip_first_workout":
        first_id = reviewed.assembled.proposal.week.workouts[0].workout_id
        return reviewed, _complete_execution_for(
            reviewed,
            check_in=check_in,
            workout_overrides={
                first_id: {
                    "status": "skipped",
                    "exercises": [],
                    "duration_minutes": None,
                }
            },
        )
    if inject == "partial_first_workout":
        w0 = reviewed.assembled.proposal.week.workouts[0]
        first_ex = w0.exercises[0]

        def mut(rec, ex, w):
            if w.workout_id != w0.workout_id:
                return rec
            if ex.slot_id != first_ex.slot_id:
                return {
                    **rec,
                    "status": "skipped",
                    "performed_exercise_id": None,
                    "working_sets": [],
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed,
            check_in=check_in,
            mutate_exercise=mut,
            workout_overrides={
                w0.workout_id: {"status": "partial", "duration_minutes": 40}
            },
        )
    if inject == "missing_workout":
        first_id = reviewed.assembled.proposal.week.workouts[0].workout_id
        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, omit_workout_ids={first_id}
        )
    if inject == "unknown_workout":
        return reviewed, _complete_execution_for(
            reviewed,
            check_in=check_in,
            extra_workouts=[
                {"workout_id": "unknown_day", "status": "skipped", "exercises": []}
            ],
        )
    if inject == "unknown_slot":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "slot_id": "unknown_slot_xyz"}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "prescribed_mismatch":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "prescribed_exercise_id": "hack_squat"}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "substitute_first":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "status": "substituted",
                    "performed_exercise_id": "hack_squat",
                    "substitution_reason": "preference",
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "substitute_no_reason":
        from app.services.program_agent_v2_weekly_results_contracts import (
            ExerciseExecutionRecord,
        )

        execution = _complete_execution_for(reviewed, check_in=check_in)
        w0 = execution.workouts[0]
        ex0 = w0.exercises[0]
        # Bypass contract requiring substitution_reason.
        bad_ex = ExerciseExecutionRecord.model_construct(
            slot_id=ex0.slot_id,
            prescribed_exercise_id=ex0.prescribed_exercise_id,
            performed_exercise_id="hack_squat",
            status=ExerciseExecutionStatus.SUBSTITUTED,
            working_sets=ex0.working_sets,
            substitution_reason=None,
            pain_regions=ex0.pain_regions,
            pain_triggers=ex0.pain_triggers,
            client_difficulty=ex0.client_difficulty,
            notes=ex0.notes,
        )
        bad_w = w0.model_copy(update={"exercises": (bad_ex,) + w0.exercises[1:]})
        bad = WeeklyExecutionInput.model_construct(
            schema_version="program_agent_v2_weekly_execution_v1",
            completed_week_number=1,
            workouts=(bad_w,) + execution.workouts[1:],
            check_in=execution.check_in,
            source="fitfo_weekly_execution",
        )
        return reviewed, bad
    if inject == "performed_non_v2":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "status": "substituted",
                    "performed_exercise_id": "legacy_mystery_lift",
                    "substitution_reason": "gym swap",
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "performed_role_mismatch":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "status": "substituted",
                    "performed_exercise_id": "bb_bench_press",
                    "substitution_reason": "wrong role swap",
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "above_range":

        def mut(rec, ex, w):
            if ex.order == 1:
                _, hi = (int(x) for x in ex.rep_range.value.split("-"))
                return {**rec, "working_sets": _default_sets(ex, reps=hi + 2)}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "upper_bound":

        def mut(rec, ex, w):
            if ex.order == 1:
                _, hi = (int(x) for x in ex.rep_range.value.split("-"))
                return {**rec, "working_sets": _default_sets(ex, reps=hi)}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "below_reps":

        def mut(rec, ex, w):
            if ex.order == 1:
                lo, _ = (int(x) for x in ex.rep_range.value.split("-"))
                return {
                    **rec,
                    "working_sets": _default_sets(ex, reps=(max(0, lo - 1), lo)),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "mixed_reps":

        def mut(rec, ex, w):
            if ex.order == 1:
                lo, hi = (int(x) for x in ex.rep_range.value.split("-"))
                return {
                    **rec,
                    "working_sets": _default_sets(ex, reps=(max(0, lo - 1), hi + 2)),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "one_set":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "status": "partial", "working_sets": rec["working_sets"][:1]}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "three_sets":

        def mut(rec, ex, w):
            if ex.order == 1:
                sets = list(rec["working_sets"])
                sets.append({**sets[1], "set_number": 3})
                return {**rec, "working_sets": sets}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "duplicate_set_numbers":

        def mut(rec, ex, w):
            if ex.order == 1:
                sets = list(rec["working_sets"])
                sets[1] = {**sets[1], "set_number": 1}
                return {**rec, "working_sets": sets}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "noncontiguous_sets":

        def mut(rec, ex, w):
            if ex.order == 1:
                sets = list(rec["working_sets"])
                sets[0] = {**sets[0], "set_number": 1}
                sets[1] = {**sets[1], "set_number": 3}
                return {**rec, "working_sets": sets}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "failure_unknown":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "working_sets": _default_sets(ex, failure="unknown")}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "failure_not_to_failure":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "working_sets": _default_sets(ex, failure="not_to_failure"),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "different_load":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "working_sets": _default_sets(ex, load=(100.0, 110.0))}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "mixed_load_units":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "working_sets": _default_sets(ex, load_unit=("lb", "kg")),
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "unknown_load_unit":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "working_sets": _default_sets(ex, load_unit="unknown")}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "pain_set":

        def mut(rec, ex, w):
            if ex.order == 1:
                sets = list(rec["working_sets"])
                sets[0] = {**sets[0], "pain_reported": True}
                return {**rec, "working_sets": sets}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "pain_region_workout":
        w0 = reviewed.assembled.proposal.week.workouts[0].workout_id
        return reviewed, _complete_execution_for(
            reviewed,
            check_in=check_in,
            workout_overrides={w0: {"pain_regions": ["knee"]}},
        )
    if inject == "duration_over":
        w0 = reviewed.assembled.proposal.week.workouts[0]
        return reviewed, _complete_execution_for(
            reviewed,
            check_in=check_in,
            workout_overrides={
                w0.workout_id: {
                    "duration_minutes": (w0.estimated_minutes or 60) + 20
                }
            },
        )
    if inject == "duration_missing":
        w0 = reviewed.assembled.proposal.week.workouts[0].workout_id
        return reviewed, _complete_execution_for(
            reviewed,
            check_in=check_in,
            workout_overrides={w0: {"duration_minutes": None}},
        )
    if inject == "duplicate_workout":
        execution = _complete_execution_for(reviewed, check_in=check_in)
        w = execution.workouts[0]
        bad = WeeklyExecutionInput.model_construct(
            schema_version="program_agent_v2_weekly_execution_v1",
            completed_week_number=1,
            workouts=(w, w),
            check_in=execution.check_in,
            source="fitfo_weekly_execution",
        )
        return reviewed, bad
    if inject == "duplicate_exercise":
        # Input contract now preserves duplicate slots for compiler detection.
        execution = _complete_execution_for(reviewed, check_in=check_in)
        w0 = execution.workouts[0]
        ex0 = w0.exercises[0]
        bad_w = w0.model_copy(update={"exercises": (ex0, ex0) + w0.exercises[1:]})
        bad = WeeklyExecutionInput.model_validate(
            {
                "workouts": [bad_w.model_dump(mode="json")]
                + [w.model_dump(mode="json") for w in execution.workouts[1:]],
                "check_in": weekly_execution_input_to_dict(execution)["check_in"],
            }
        )
        return reviewed, bad
    if inject == "incomplete_one_set":

        def mut(rec, ex, w):
            if ex.order == 1:
                sets = list(rec["working_sets"])
                sets[1] = {**sets[1], "completed": False}
                return {**rec, "status": "partial", "working_sets": sets}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "four_sets_first_zero_second":
        w0 = reviewed.assembled.proposal.week.workouts[0]
        first = w0.exercises[0]
        second = w0.exercises[1] if len(w0.exercises) > 1 else None

        def mut(rec, ex, w):
            if second is None:
                return rec
            if ex.slot_id == first.slot_id:
                sets = list(rec["working_sets"])
                sets.append({**sets[1], "set_number": 3})
                sets.append({**sets[1], "set_number": 4})
                return {**rec, "working_sets": sets}
            if ex.slot_id == second.slot_id:
                return {
                    **rec,
                    "status": "skipped",
                    "performed_exercise_id": None,
                    "working_sets": [],
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "skip_exercise":

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "status": "skipped",
                    "performed_exercise_id": None,
                    "working_sets": [],
                }
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "missing_load":

        def mut(rec, ex, w):
            if ex.order == 1:
                sets = list(rec["working_sets"])
                sets[0] = {**sets[0], "load": None}
                sets[1] = {**sets[1], "load": None}
                return {**rec, "working_sets": sets}
            return rec

        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, mutate_exercise=mut
        )
    if inject == "fingerprint_change_source":
        proposal = reviewed.assembled.proposal
        w0 = proposal.week.workouts[0]
        ex0 = w0.exercises[0]
        new_ex = ex0.model_copy(update={"exercise_id": "hack_squat"})
        new_w = w0.model_copy(update={"exercises": (new_ex,) + w0.exercises[1:]})
        new_week = proposal.week.model_copy(
            update={"workouts": (new_w,) + proposal.week.workouts[1:]}
        )
        new_proposal = proposal.model_copy(update={"week": new_week})
        new_assembled = reviewed.assembled.model_copy(update={"proposal": new_proposal})
        altered = reviewed.model_copy(update={"assembled": new_assembled})
        return altered, _complete_execution_for(altered, check_in=check_in)
    if inject == "skip_two_of_five":
        ids = [w.workout_id for w in reviewed.assembled.proposal.week.workouts]
        overrides = {
            wid: {"status": "skipped", "exercises": [], "duration_minutes": None}
            for wid in ids[-2:]
        }
        return reviewed, _complete_execution_for(
            reviewed, check_in=check_in, workout_overrides=overrides
        )
    if inject == "disliked_feedback":
        eid = reviewed.assembled.proposal.week.workouts[0].exercises[0].exercise_id
        ci = dict(check_in)
        ci["exercise_feedback"] = [
            {
                "exercise_id": eid,
                "sentiment": "disliked",
                "requested_action": "no_preference",
                "reason": "boring",
            }
        ]
        return reviewed, _complete_execution_for(reviewed, check_in=ci)
    if inject == "replace_feedback":
        eid = reviewed.assembled.proposal.week.workouts[0].exercises[0].exercise_id
        ci = dict(check_in)
        ci["exercise_feedback"] = [
            {
                "exercise_id": eid,
                "sentiment": "neutral",
                "requested_action": "replace",
                "reason": "prefer machines",
            }
        ]
        return reviewed, _complete_execution_for(reviewed, check_in=ci)
    if inject == "liked_keep_feedback":
        eid = reviewed.assembled.proposal.week.workouts[0].exercises[0].exercise_id
        ci = dict(check_in)
        ci["exercise_feedback"] = [
            {
                "exercise_id": eid,
                "sentiment": "liked",
                "requested_action": "keep",
            }
        ]
        return reviewed, _complete_execution_for(reviewed, check_in=ci)
    # default clean completion
    return reviewed, _complete_execution_for(reviewed, check_in=check_in)


class PerformanceRulesTests(unittest.TestCase):
    def test_half_up_rounding(self):
        self.assertEqual(half_up_percent(1, 2), 50)
        self.assertEqual(half_up_percent(1, 3), 33)
        self.assertEqual(half_up_percent(2, 3), 67)
        self.assertEqual(half_up_percent(3, 2), 100)

    def test_bands(self):
        from app.services.program_agent_v2_weekly_results_contracts import (
            CompletedWorkingSet,
        )

        def sets(r1, r2):
            return (
                CompletedWorkingSet(
                    set_number=1,
                    reps=r1,
                    load=100,
                    load_unit=LoadUnit.LB,
                    completed=True,
                    failure_confirmation=FailureEffortConfirmation.CONFIRMED,
                    pain_reported=False,
                ),
                CompletedWorkingSet(
                    set_number=2,
                    reps=r2,
                    load=100,
                    load_unit=LoadUnit.LB,
                    completed=True,
                    failure_confirmation=FailureEffortConfirmation.CONFIRMED,
                    pain_reported=False,
                ),
            )

        self.assertEqual(
            classify_performance_band(
                status=ExerciseExecutionStatus.COMPLETED,
                working_sets=sets(4, 5),
                prescribed_rep_min=3,
                prescribed_rep_max=6,
            ),
            ExercisePerformanceBand.WITHIN_TARGET_ALL_SETS,
        )
        self.assertEqual(
            classify_performance_band(
                status=ExerciseExecutionStatus.COMPLETED,
                working_sets=sets(6, 6),
                prescribed_rep_min=3,
                prescribed_rep_max=6,
            ),
            ExercisePerformanceBand.AT_UPPER_BOUND_ALL_SETS,
        )
        self.assertEqual(
            classify_performance_band(
                status=ExerciseExecutionStatus.COMPLETED,
                working_sets=sets(7, 8),
                prescribed_rep_min=3,
                prescribed_rep_max=6,
            ),
            ExercisePerformanceBand.ABOVE_TARGET_ALL_SETS,
        )
        self.assertEqual(
            classify_performance_band(
                status=ExerciseExecutionStatus.COMPLETED,
                working_sets=sets(2, 4),
                prescribed_rep_min=3,
                prescribed_rep_max=6,
            ),
            ExercisePerformanceBand.BELOW_TARGET_ANY_SET,
        )
        self.assertEqual(
            classify_performance_band(
                status=ExerciseExecutionStatus.COMPLETED,
                working_sets=sets(2, 8),
                prescribed_rep_min=3,
                prescribed_rep_max=6,
            ),
            ExercisePerformanceBand.MIXED,
        )


class WeeklyResultsCompilerTests(unittest.TestCase):
    def test_clean_week_ready(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertEqual(compiled.status, WeeklyResultsStatus.READY_FOR_ADAPTATION)
        self.assertTrue(compiled.ready_for_adaptation)
        self.assertEqual(compiled.review_finding_count, 0)
        self.assertFalse(
            any(
                k in json.dumps(compiled_weekly_results_to_dict(compiled))
                for k in (
                    "recommended_next_load",
                    "increase_load",
                    "select_replacement",
                )
            )
        )
        issues = validate_compiled_weekly_results(
            compiled, reviewed_week=reviewed, execution=execution
        )
        self.assertEqual(issues, [])

    def test_canonical_order(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        # Reverse execution exercise order — output must follow proposal.
        w0 = execution.workouts[0]
        reversed_ex = tuple(reversed(w0.exercises))
        execution = WeeklyExecutionInput(
            workouts=(w0.model_copy(update={"exercises": reversed_ex}),),
            check_in=execution.check_in,
        )
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        planned_ids = [
            e.slot_id for e in reviewed.assembled.proposal.week.workouts[0].exercises
        ]
        got_ids = [e.slot_id for e in compiled.workout_results[0].exercise_results]
        self.assertEqual(got_ids, planned_ids)

    def test_empty_execution_blocks(self):
        reviewed = _reviewed(days=1)
        execution = WeeklyExecutionInput(
            workouts=(),
            check_in=WeeklyClientCheckIn(submitted=False),
        )
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertEqual(compiled.status, WeeklyResultsStatus.BLOCKED)
        codes = {f.code for f in compiled.findings}
        self.assertIn(WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL, codes)

    def test_empty_with_actionable_checkin_needs_review(self):
        reviewed = _reviewed(days=1)
        first = reviewed.assembled.proposal.week.workouts[0].exercises[0].exercise_id
        execution = WeeklyExecutionInput.model_validate(
            {
                "workouts": [],
                "check_in": _good_checkin(
                    exercise_feedback=[
                        {
                            "exercise_id": first,
                            "sentiment": "liked",
                            "requested_action": "keep",
                        }
                    ]
                ),
            }
        )
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertEqual(compiled.status, WeeklyResultsStatus.NEEDS_REVIEW)
        self.assertTrue(compiled.ready_for_adaptation)

    def test_duplicate_workout_blocks(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        w = execution.workouts[0]
        # Contract rejects duplicates — bypass for compiler binding tests.
        bad = WeeklyExecutionInput.model_construct(
            schema_version="program_agent_v2_weekly_execution_v1",
            completed_week_number=1,
            workouts=(w, w),
            check_in=execution.check_in,
            source="fitfo_weekly_execution",
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=bad)
        self.assertEqual(compiled.status, WeeklyResultsStatus.BLOCKED)
        self.assertIn(
            WeeklyResultsFindingCode.DUPLICATE_WORKOUT_RESULT,
            {f.code for f in compiled.findings},
        )

    def test_unknown_workout_review(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(
            reviewed,
            extra_workouts=[
                {"workout_id": "totally_unknown", "status": "skipped", "exercises": []}
            ],
        )
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertIn(
            WeeklyResultsFindingCode.UNKNOWN_WORKOUT,
            {f.code for f in compiled.findings},
        )

    def test_substitution_review_not_block(self):
        reviewed = _reviewed(days=1)

        def mut(rec, ex, w):
            if ex.order == 1:
                return {
                    **rec,
                    "status": "substituted",
                    "performed_exercise_id": "hack_squat",
                    "substitution_reason": "knee discomfort",
                }
            return rec

        execution = _complete_execution_for(reviewed, mutate_exercise=mut)
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertEqual(compiled.status, WeeklyResultsStatus.NEEDS_REVIEW)
        self.assertTrue(compiled.ready_for_adaptation)
        bands = [
            e.performance_band
            for e in compiled.workout_results[0].exercise_results
        ]
        self.assertIn(ExercisePerformanceBand.SUBSTITUTED, bands)

    def test_below_range_band(self):
        reviewed = _reviewed(days=1)

        def mut(rec, ex, w):
            if ex.order == 1:
                lo, _ = (int(x) for x in ex.rep_range.value.split("-"))
                sets = rec["working_sets"]
                sets[0]["reps"] = max(0, lo - 1)
                sets[1]["reps"] = lo
                return {**rec, "working_sets": sets}
            return rec

        execution = _complete_execution_for(reviewed, mutate_exercise=mut)
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        first = compiled.workout_results[0].exercise_results[0]
        self.assertEqual(
            first.performance_band, ExercisePerformanceBand.BELOW_TARGET_ANY_SET
        )

    def test_pain_set_review(self):
        reviewed = _reviewed(days=1)

        def mut(rec, ex, w):
            if ex.order == 1:
                sets = rec["working_sets"]
                sets[0]["pain_reported"] = True
                return {**rec, "working_sets": sets}
            return rec

        execution = _complete_execution_for(reviewed, mutate_exercise=mut)
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertIn(
            WeeklyResultsFindingCode.PAIN_REPORTED,
            {f.code for f in compiled.findings},
        )

    def test_fingerprint_deterministic_and_sensitive(self):
        reviewed = _reviewed(days=1)
        a = fingerprint_reviewed_week(reviewed)
        b = fingerprint_reviewed_week(reviewed)
        self.assertEqual(a, b)
        # Change an exercise id on a copy of proposal via model_copy chain.
        proposal = reviewed.assembled.proposal
        w0 = proposal.week.workouts[0]
        ex0 = w0.exercises[0]
        new_ex = ex0.model_copy(update={"exercise_id": "hack_squat"})
        new_w = w0.model_copy(
            update={"exercises": (new_ex,) + w0.exercises[1:]}
        )
        new_week = proposal.week.model_copy(update={"workouts": (new_w,) + proposal.week.workouts[1:]})
        new_proposal = proposal.model_copy(update={"week": new_week})
        new_assembled = reviewed.assembled.model_copy(update={"proposal": new_proposal})
        altered = reviewed.model_copy(update={"assembled": new_assembled})
        self.assertNotEqual(a, fingerprint_reviewed_week(altered))

    def test_inputs_not_mutated(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        before_r = reviewed.model_dump(mode="json")
        before_e = weekly_execution_input_to_dict(execution)
        compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(reviewed.model_dump(mode="json"), before_r)
        self.assertEqual(weekly_execution_input_to_dict(execution), before_e)

    def test_rejected_source_blocks(self):
        reviewed = _reviewed(days=1)
        # Force rejected status via model_copy if possible.
        from app.services.program_agent_v2_quality_contracts import ProgramQualityReview

        qr = reviewed.quality_review.model_copy(
            update={
                "status": QualityReviewStatus.REJECTED,
                "hard_failure_count": 1,
                "final_requires_coach_review": True,
                "final_review_reasons": ("hard fail",),
            }
        )
        rejected = reviewed.model_copy(
            update={
                "status": QualityReviewStatus.REJECTED,
                "quality_review": qr,
                "final_requires_coach_review": True,
                "final_review_reasons": ("hard fail",),
            }
        )
        execution = _complete_execution_for(rejected)
        compiled = compile_weekly_results(
            reviewed_week=rejected, execution=execution
        )
        self.assertEqual(compiled.status, WeeklyResultsStatus.BLOCKED)
        self.assertIn(
            WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
            {f.code for f in compiled.findings},
        )

    def test_free_text_preserved_not_interpreted(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(
            reviewed,
            check_in=_good_checkin(
                free_text="I hate squats and my shoulder hurts badly"
            ),
        )
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertTrue(compiled.client_feedback.free_text_present)
        self.assertIn("hate squats", compiled.client_feedback.free_text or "")
        # Free text alone must not invent pain/preference findings beyond INFO.
        self.assertNotIn(
            WeeklyResultsFindingCode.EXERCISE_DISLIKED,
            {f.code for f in compiled.findings},
        )

    def test_adherence_60_boundary(self):
        # 1 of 2 workouts complete => 50% < 60; 3 of 5 = 60% should not trigger.
        self.assertEqual(half_up_percent(3 * 2, 5 * 2), 60)
        self.assertLess(half_up_percent(1 * 2, 2 * 2), 60)

    def test_partial_workout_half_credit(self):
        reviewed = _reviewed(days=2)
        _, execution = _build_case(
            reviewed, inject="partial_first_workout", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertEqual(compiled.adherence.partial_workout_count, 1)
        self.assertEqual(compiled.adherence.workout_completion_percent, 75)

    def test_confidence_bands(self):
        reviewed = _reviewed(days=1)
        clean = _complete_execution_for(reviewed)
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=clean)
        self.assertEqual(
            compiled.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.HIGH,
        )

        # MEDIUM: exactly one completed set, status remains completed (not partial).
        def one_completed(rec, ex, w):
            if ex.order == 1:
                return {**rec, "working_sets": rec["working_sets"][:1]}
            return rec

        one = _complete_execution_for(reviewed, mutate_exercise=one_completed)
        c1 = compile_weekly_results(reviewed_week=reviewed, execution=one)
        self.assertEqual(
            c1.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.MEDIUM,
        )
        _, sub = _build_case(
            reviewed, inject="substitute_first", check_in=_good_checkin()
        )
        c2 = compile_weekly_results(reviewed_week=reviewed, execution=sub)
        self.assertEqual(
            c2.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.LOW,
        )
        _, skipped = _build_case(
            reviewed, inject="skip_exercise", check_in=_good_checkin()
        )
        c3 = compile_weekly_results(reviewed_week=reviewed, execution=skipped)
        self.assertEqual(
            c3.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.NONE,
        )

    def test_summarize_exercise_performance(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        rows = summarize_exercise_performance(
            reviewed_week=reviewed, execution=execution
        )
        self.assertGreater(len(rows), 0)
        self.assertEqual(rows[0].prescribed_sets, 2)

    def test_low_adherence_alone_does_not_block(self):
        reviewed = _reviewed(days=2)
        _, execution = _build_case(
            reviewed, inject="skip_first_workout", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(
            reviewed_week=reviewed, execution=execution
        )
        self.assertEqual(compiled.status, WeeklyResultsStatus.NEEDS_REVIEW)
        self.assertTrue(compiled.ready_for_adaptation)

    def test_hashseed_determinism(self):
        code = r"""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path('apps/api/tests').resolve()))
from test_program_agent_v2_weekly_results import _reviewed, _complete_execution_for
from app.services.program_agent_v2_weekly_results import compile_weekly_results
from app.services.program_agent_v2_weekly_results_contracts import compiled_weekly_results_to_dict
reviewed = _reviewed(days=1)
execution = _complete_execution_for(reviewed)
compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
print(json.dumps(compiled_weekly_results_to_dict(compiled), sort_keys=True))
"""
        env_base = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1])}
        outs = []
        for seed in ("1", "7"):
            proc = subprocess.run(
                [sys.executable, "-c", code],
                check=True,
                capture_output=True,
                text=True,
                env={**env_base, "PYTHONHASHSEED": seed},
                cwd=str(Path(__file__).resolve().parents[2].parent),
            )
            outs.append(proc.stdout.strip())
        self.assertEqual(outs[0], outs[1])

    def test_no_forbidden_imports(self):
        root = Path(__file__).resolve().parents[1] / "app" / "services"
        files = [
            root / "program_agent_v2_weekly_results.py",
            root / "program_agent_v2_weekly_results_contracts.py",
            root / "program_agent_v2_performance_rules.py",
        ]
        needles = [
            "openai",
            "generate_structured",
            "model_client",
            "coaching_programs",
            "supabase",
            "APIRouter",
            "apply_async",
            "recommended_next_load",
            "select_replacement",
        ]
        for path in files:
            text = path.read_text(encoding="utf-8")
            for needle in needles:
                self.assertNotIn(needle, text, msg=f"{path.name}: {needle}")


class Step10CorrectnessPassTests(unittest.TestCase):
    def test_unknown_failure_low_confidence(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="failure_unknown", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(
            compiled.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.LOW,
        )

    def test_not_to_failure_low_confidence(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="failure_not_to_failure", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(
            compiled.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.LOW,
        )

    def test_mixed_units_low_confidence(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="mixed_load_units", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(
            compiled.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.LOW,
        )

    def test_unknown_units_low_confidence(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="unknown_load_unit", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(
            compiled.workout_results[0].exercise_results[0].confidence,
            ExecutionConfidence.LOW,
        )

    def test_three_sets_same_load_null(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="three_sets", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertIsNone(
            compiled.workout_results[0].exercise_results[0].same_load_across_completed_sets
        )
        from app.services.program_agent_v2_weekly_results_contracts import (
            CompletedWorkingSet,
        )

        sets = (
            CompletedWorkingSet(
                set_number=1,
                reps=5,
                load=100,
                load_unit=LoadUnit.LB,
                completed=True,
                failure_confirmation=FailureEffortConfirmation.CONFIRMED,
                pain_reported=False,
            ),
            CompletedWorkingSet(
                set_number=2,
                reps=5,
                load=100,
                load_unit=LoadUnit.LB,
                completed=True,
                failure_confirmation=FailureEffortConfirmation.CONFIRMED,
                pain_reported=False,
            ),
            CompletedWorkingSet(
                set_number=3,
                reps=5,
                load=100,
                load_unit=LoadUnit.LB,
                completed=True,
                failure_confirmation=FailureEffortConfirmation.CONFIRMED,
                pain_reported=False,
            ),
        )
        self.assertIsNone(same_load_across_completed_sets(sets))

    def test_extra_sets_cannot_compensate(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="four_sets_first_zero_second", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        planned = compiled.adherence.planned_exercise_count
        prescribed = planned * 2
        # First exercise credits at most 2; second skipped credits 0.
        credited = sum(
            credited_completed_sets(e.completed_set_count)
            for w in compiled.workout_results
            for e in w.exercise_results
        )
        self.assertEqual(compiled.adherence.completed_working_set_count, credited)
        self.assertLessEqual(credited, prescribed)
        self.assertLessEqual(compiled.adherence.working_set_completion_percent, 100)
        # Extra sets on first exercise must not fill the skipped second.
        first = compiled.workout_results[0].exercise_results[0]
        second = compiled.workout_results[0].exercise_results[1]
        self.assertGreaterEqual(first.completed_set_count, 3)
        self.assertEqual(second.completed_set_count, 0)
        self.assertEqual(
            compiled.adherence.completed_working_set_count,
            credited_completed_sets(first.completed_set_count)
            + sum(
                credited_completed_sets(e.completed_set_count)
                for e in compiled.workout_results[0].exercise_results[2:]
            ),
        )

    def test_incomplete_set_emitted(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="incomplete_one_set", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        finding = next(
            f
            for f in compiled.findings
            if f.code == WeeklyResultsFindingCode.INCOMPLETE_SET
        )
        self.assertIn("set:2:incomplete", finding.evidence)
        first = compiled.workout_results[0].exercise_results[0]
        self.assertEqual(first.completed_set_count, 1)
        self.assertEqual(len(first.reps_by_set), 1)

    def test_duplicate_exercise_via_model_validate_blocks(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(
            reviewed, inject="duplicate_exercise", check_in=_good_checkin()
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(compiled.status, WeeklyResultsStatus.BLOCKED)
        self.assertIn(
            WeeklyResultsFindingCode.DUPLICATE_EXERCISE_RESULT,
            {f.code for f in compiled.findings},
        )
        first = compiled.workout_results[0].exercise_results[0]
        self.assertEqual(first.confidence, ExecutionConfidence.NONE)

    def test_execution_week_mismatch_blocks(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        bad = WeeklyExecutionInput.model_construct(
            schema_version="program_agent_v2_weekly_execution_v1",
            completed_week_number=2,
            workouts=execution.workouts,
            check_in=execution.check_in,
            source="fitfo_weekly_execution",
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=bad)
        self.assertEqual(compiled.status, WeeklyResultsStatus.BLOCKED)
        self.assertIn(
            WeeklyResultsFindingCode.WEEK_NUMBER_MISMATCH,
            {f.code for f in compiled.findings},
        )
        self.assertEqual(compiled.completed_week_number, 2)

    def test_malformed_source_does_not_crash(self):
        reviewed = _reviewed(days=1)
        bad = reviewed.model_construct(
            schema_version=reviewed.schema_version,
            status=reviewed.status,
            assembled=None,
            quality_review=reviewed.quality_review,
            final_requires_coach_review=reviewed.final_requires_coach_review,
            final_review_reasons=reviewed.final_review_reasons,
        )
        execution = WeeklyExecutionInput(
            workouts=(),
            check_in=WeeklyClientCheckIn(submitted=False),
        )
        compiled = compile_weekly_results(reviewed_week=bad, execution=execution)
        self.assertEqual(compiled.status, WeeklyResultsStatus.BLOCKED)
        self.assertIn(
            WeeklyResultsFindingCode.REVIEWED_WEEK_NOT_EXECUTABLE,
            {f.code for f in compiled.findings},
        )
        self.assertIsNone(compiled.source_program_fingerprint)

    def test_exercise_level_pain_trigger(self):
        reviewed = _reviewed(days=1)

        def mut(rec, ex, w):
            if ex.order == 1:
                return {**rec, "pain_triggers": ["horizontal_pressing"]}
            return rec

        execution = _complete_execution_for(reviewed, mutate_exercise=mut)
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        finding = next(
            f
            for f in compiled.findings
            if f.code == WeeklyResultsFindingCode.PAIN_TRIGGER_REPORTED
            and f.slot_id is not None
        )
        self.assertTrue(any(e.startswith("trigger:") for e in finding.evidence))

    def test_workout_level_pain_trigger(self):
        reviewed = _reviewed(days=1)
        w0 = reviewed.assembled.proposal.week.workouts[0].workout_id
        execution = _complete_execution_for(
            reviewed,
            workout_overrides={w0: {"pain_triggers": ["horizontal_pressing"]}},
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        finding = next(
            f
            for f in compiled.findings
            if f.code == WeeklyResultsFindingCode.PAIN_TRIGGER_REPORTED
            and f.workout_id == w0
            and f.slot_id is None
        )
        self.assertTrue(any(e.startswith("trigger:") for e in finding.evidence))

    def test_set_level_pain_evidence(self):
        reviewed = _reviewed(days=1)
        _, execution = _build_case(reviewed, inject="pain_set", check_in=_good_checkin())
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        finding = next(
            f for f in compiled.findings if f.code == WeeklyResultsFindingCode.PAIN_REPORTED
        )
        self.assertIn("set:1:pain_reported", finding.evidence)

    def test_upstream_source_review_finding(self):
        reviewed = _reviewed(days=1)
        qr = reviewed.quality_review.model_copy(
            update={
                "status": QualityReviewStatus.NEEDS_REVIEW,
                "final_requires_coach_review": True,
                "final_review_reasons": ("soft preference", "time concern"),
            }
        )
        needs = reviewed.model_copy(
            update={
                "status": QualityReviewStatus.NEEDS_REVIEW,
                "quality_review": qr,
                "final_requires_coach_review": True,
                "final_review_reasons": ("soft preference", "time concern"),
            }
        )
        execution = _complete_execution_for(needs)
        compiled = compile_weekly_results(reviewed_week=needs, execution=execution)
        self.assertEqual(compiled.status, WeeklyResultsStatus.NEEDS_REVIEW)
        finding = next(
            f
            for f in compiled.findings
            if f.code == WeeklyResultsFindingCode.SOURCE_WEEK_REQUIRES_REVIEW
        )
        self.assertEqual(finding.severity.value, "review")
        self.assertIn("soft preference", finding.evidence)
        self.assertIn("time concern", finding.evidence)
        self.assertNotIn(
            WeeklyResultsFindingCode.AMBIGUOUS_EXECUTION_DATA,
            {f.code for f in compiled.findings},
        )

    def test_unknown_feedback_not_actionable(self):
        reviewed = _reviewed(days=1)
        execution = WeeklyExecutionInput.model_validate(
            {
                "workouts": [],
                "check_in": _good_checkin(
                    exercise_feedback=[
                        {
                            "exercise_id": "totally_unknown_lift",
                            "sentiment": "liked",
                            "requested_action": "keep",
                        }
                    ]
                ),
            }
        )
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(compiled.status, WeeklyResultsStatus.BLOCKED)
        codes = {f.code for f in compiled.findings}
        self.assertIn(WeeklyResultsFindingCode.FEEDBACK_EXERCISE_UNKNOWN, codes)
        self.assertIn(WeeklyResultsFindingCode.INSUFFICIENT_TRAINING_SIGNAL, codes)

    def test_validator_detects_tampering(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        compiled = compile_weekly_results(reviewed_week=reviewed, execution=execution)
        tampered = compiled.model_copy(
            update={
                "usable_completed_exercise_count": compiled.usable_completed_exercise_count
                + 3
            }
        )
        issues = validate_compiled_weekly_results(
            tampered, reviewed_week=reviewed, execution=execution
        )
        self.assertTrue(issues)

    def test_both_inputs_unchanged_after_compile(self):
        reviewed = _reviewed(days=1)
        execution = _complete_execution_for(reviewed)
        before_r = json.dumps(reviewed.model_dump(mode="json"), sort_keys=True)
        before_e = json.dumps(weekly_execution_input_to_dict(execution), sort_keys=True)
        compile_weekly_results(reviewed_week=reviewed, execution=execution)
        self.assertEqual(
            json.dumps(reviewed.model_dump(mode="json"), sort_keys=True), before_r
        )
        self.assertEqual(
            json.dumps(weekly_execution_input_to_dict(execution), sort_keys=True),
            before_e,
        )

    def test_direct_confidence_rules_reject_medium_for_unknown_effort(self):
        from app.services.program_agent_v2_weekly_results_contracts import (
            CompletedWorkingSet,
        )

        sets = (
            CompletedWorkingSet(
                set_number=1,
                reps=5,
                load=100,
                load_unit=LoadUnit.LB,
                completed=True,
                failure_confirmation=FailureEffortConfirmation.UNKNOWN,
                pain_reported=False,
            ),
            CompletedWorkingSet(
                set_number=2,
                reps=5,
                load=100,
                load_unit=LoadUnit.LB,
                completed=True,
                failure_confirmation=FailureEffortConfirmation.UNKNOWN,
                pain_reported=False,
            ),
        )
        conf = classify_execution_confidence(
            status=ExerciseExecutionStatus.COMPLETED,
            working_sets=sets,
            substituted=False,
            performed_known_v2=True,
            ambiguous=False,
        )
        self.assertEqual(conf, ExecutionConfidence.LOW)


class WeeklyResultsFixtureTests(unittest.TestCase):
    def test_unsupported_expectation_key_rejected(self):
        with self.assertRaises(AssertionError):
            _assert_expect_keys({"raises_unknown_key": True})

    def test_fixture_cases(self):
        cases = json.loads(_CASES.read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 54)
        for case in cases:
            with self.subTest(case_id=case["id"]):
                expect = case.get("expect") or {}
                _assert_expect_keys(expect)
                days = expect.get("days", case.get("days", 1))
                inject = expect.get("inject")
                baseline_reviewed = _reviewed(days=days, clear=True)
                check_in = expect.get("check_in")
                if check_in is None:
                    check_in = _good_checkin()
                reviewed, execution = _build_case(
                    baseline_reviewed, inject=inject, check_in=check_in
                )

                before = weekly_execution_input_to_dict(execution)
                before_reviewed = reviewed.model_dump(mode="json")
                compiled = compile_weekly_results(
                    reviewed_week=reviewed, execution=execution
                )
                if expect.get("execution_unchanged"):
                    self.assertEqual(weekly_execution_input_to_dict(execution), before)
                    self.assertEqual(reviewed.model_dump(mode="json"), before_reviewed)
                if expect.get("deterministic_repeat"):
                    again = compile_weekly_results(
                        reviewed_week=reviewed, execution=execution
                    )
                    self.assertEqual(
                        compiled_weekly_results_to_dict(compiled),
                        compiled_weekly_results_to_dict(again),
                    )
                if "status" in expect:
                    self.assertEqual(compiled.status.value, expect["status"])
                if expect.get("has_code"):
                    codes = {f.code.value for f in compiled.findings}
                    self.assertIn(expect["has_code"], codes)
                if expect.get("missing_code"):
                    codes = {f.code.value for f in compiled.findings}
                    self.assertNotIn(expect["missing_code"], codes)
                if expect.get("performance_band"):
                    band = (
                        compiled.workout_results[0]
                        .exercise_results[0]
                        .performance_band.value
                    )
                    self.assertEqual(band, expect["performance_band"])
                if "same_load" in expect:
                    self.assertEqual(
                        compiled.workout_results[0]
                        .exercise_results[0]
                        .same_load_across_completed_sets,
                        expect["same_load"],
                    )
                if "workout_pct" in expect:
                    self.assertEqual(
                        compiled.adherence.workout_completion_percent,
                        expect["workout_pct"],
                    )
                if "exercise_pct" in expect:
                    self.assertEqual(
                        compiled.adherence.exercise_completion_percent,
                        expect["exercise_pct"],
                    )
                if "set_pct" in expect:
                    self.assertEqual(
                        compiled.adherence.working_set_completion_percent,
                        expect["set_pct"],
                    )
                if "ready" in expect:
                    self.assertEqual(compiled.ready_for_adaptation, expect["ready"])
                if expect.get("no_recommendation"):
                    blob = json.dumps(compiled_weekly_results_to_dict(compiled))
                    self.assertNotIn("recommended_next_load", blob)
                    self.assertNotIn("select_replacement", blob)
                if expect.get("fingerprint_stable"):
                    self.assertEqual(
                        fingerprint_reviewed_week(reviewed),
                        compiled.source_program_fingerprint,
                    )
                if expect.get("fingerprint_changes"):
                    self.assertNotEqual(
                        fingerprint_reviewed_week(baseline_reviewed),
                        compiled.source_program_fingerprint,
                    )
                if expect.get("free_text_present"):
                    self.assertTrue(compiled.client_feedback.free_text_present)


if __name__ == "__main__":
    unittest.main()
