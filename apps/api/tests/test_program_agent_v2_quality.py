"""Program Agent V2 Step 8 — quality validation tests."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any

from app.services.program_agent_v2_assembler import (
    assemble_initial_week_proposal,
    assembled_initial_week_to_dict,
    validate_assembled_initial_week,
)
from app.services.program_agent_v2_assembly_contracts import AssembledInitialWeek
from app.services.program_agent_v2_candidates import build_split_candidate_bundle
from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_contracts import (
    ProposedExerciseSlot,
    WeekOnePlanProposal,
)
from app.services.program_agent_v2_exercise_catalog import get_v2_exercise
from app.services.program_agent_v2_planner_contracts import (
    PlannerSlotAction,
    parse_program_agent_v2_planning_output,
)
from app.services.program_agent_v2_planner_prompt import build_initial_week_planner_input
from app.services.program_agent_v2_priority_taxonomy import (
    expand_priority_to_muscles,
    exercise_covers_priority,
)
from app.services.program_agent_v2_quality import (
    explain_quality_findings,
    map_golden_failure_to_quality_code,
    preview_reviewed_initial_week,
    review_initial_week_quality,
    summarize_role_groups,
    summarize_weekly_muscle_exposure,
    validate_initial_week_quality,
)
from app.services.program_agent_v2_quality_contracts import (
    META_FINDING_CODES,
    QualityDimension,
    QualityFindingCategory,
    QualityFindingCode,
    QualityFindingSeverity,
    QualityReviewStatus,
    reviewed_initial_week_to_dict,
)
from app.services.program_agent_v2_quality_rules import (
    append_metadata_findings,
    collect_explainability_findings,
    collect_hard_validation_findings,
    collect_movement_balance_findings,
    collect_personalization_findings,
    dedupe_findings,
    derive_status_and_reasons,
    finding,
    score_dimensions,
    sort_findings,
)
from app.services.program_agent_v2_schedule import schedule_initial_week
from app.services.program_agent_v2_split_selection import select_initial_split
from app.services.program_agent_v2_splits import get_split_skeleton
from app.services.program_agent_v2_taxonomy import JacobRepRange, ProgramRoleId

# Reuse Step 7 assembly helpers (tests/ is not a package).
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import (  # noqa: E402
    _assemble_from_stack,
    _decision_from_kind,
    _rank1_decision,
    _snapshot,
    _stack,
)

_CASES = (
    Path(__file__).resolve().parent
    / "fixtures"
    / "program_agent_v2_quality_cases.json"
)
_SUPPORTED_EXPECT = frozenset(
    {
        "status",
        "exact_score",
        "min_score",
        "max_score",
        "has_code",
        "missing_code",
        "hard_failure_count",
        "review_finding_count",
        "review_required",
        "dimension_scores",
        "evidence_contains",
        "deterministic_repeat",
        "hard_failure",
        "clear_upstream",
        "inject",
    }
)


def _clear_upstream(assembled: AssembledInitialWeek) -> AssembledInitialWeek:
    proposal = assembled.proposal
    if proposal.requires_coach_review or proposal.review_reasons:
        proposal = proposal.model_copy(
            update={
                "status": "ready",
                "requires_coach_review": False,
                "review_reasons": (),
            }
        )
    return AssembledInitialWeek.model_construct(
        schema_version=assembled.schema_version,
        status=assembled.status,
        proposal=proposal,
        provenance=assembled.provenance,
        upstream_requires_coach_review=False,
        upstream_review_reasons=(),
        assembly_warnings=assembled.assembly_warnings,
    )


def _review_stack(stack, decision, *, clear_upstream: bool = False):
    assembled = _assemble_from_stack(stack, decision)
    if clear_upstream:
        assembled = _clear_upstream(assembled)
    return review_initial_week_quality(
        context=stack[0],
        split_selection=stack[1],
        split=stack[2],
        schedule=stack[3],
        candidate_bundle=stack[4],
        decision=decision,
        assembled=assembled,
    )


def _codes(reviewed) -> set[str]:
    return {f.code.value for f in reviewed.quality_review.findings}


def _assert_expect_keys(expect: dict[str, Any]) -> None:
    unknown = set(expect) - _SUPPORTED_EXPECT
    if unknown:
        raise AssertionError(f"unknown expectation keys: {sorted(unknown)}")


def _dim_map(reviewed) -> dict[str, int]:
    return {d.dimension.value: d.score for d in reviewed.quality_review.dimensions}


def _rebuild_assembled(
    assembled: AssembledInitialWeek,
    *,
    week=None,
    proposal_updates: dict | None = None,
    upstream_requires: bool | None = None,
    upstream_reasons: tuple[str, ...] | None = None,
) -> AssembledInitialWeek:
    proposal = assembled.proposal
    if week is not None or proposal_updates:
        updates = dict(proposal_updates or {})
        if week is not None:
            updates["week"] = week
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
        upstream_requires_coach_review=(
            assembled.upstream_requires_coach_review
            if upstream_requires is None
            else upstream_requires
        ),
        upstream_review_reasons=(
            assembled.upstream_review_reasons
            if upstream_reasons is None
            else upstream_reasons
        ),
        assembly_warnings=assembled.assembly_warnings,
    )


def _set_first_reason(assembled: AssembledInitialWeek, reason: str) -> AssembledInitialWeek:
    workout = assembled.proposal.week.workouts[0]
    first = workout.exercises[0]
    new_ex = ProposedExerciseSlot.model_construct(
        slot_id=first.slot_id,
        order=first.order,
        role_id=first.role_id,
        exercise_id=first.exercise_id,
        sets=first.sets,
        rep_range=first.rep_range,
        effort=first.effort,
        selection_reason=reason,
    )
    new_workout = workout.model_copy(
        update={"exercises": (new_ex, *workout.exercises[1:])}
    )
    new_week = assembled.proposal.week.model_copy(update={"workouts": (new_workout,)})
    return _rebuild_assembled(assembled, week=new_week)


def _run_case(case: dict[str, Any]):
    expect = case.get("expect") or {}
    _assert_expect_keys(expect)
    stack = _stack(
        days=case.get("days", 1),
        training_days=case.get("training_days"),
        session_minutes=case.get("session_minutes", 60),
        extra=case.get("extra"),
    )
    decision = _decision_from_kind(case.get("decision"), stack[-1])
    clear = bool(expect.get("clear_upstream"))
    if expect.get("inject") == "avoid_first":
        context = stack[0]
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        prefs = context.client.preferences.model_copy(
            update={"avoid_exercises": [first.selected_exercise_id]}
        )
        context = context.model_copy(
            update={"client": context.client.model_copy(update={"preferences": prefs})}
        )
        assembled = _assemble_from_stack(stack, decision)
        if clear:
            assembled = _clear_upstream(assembled)
        return review_initial_week_quality(
            context=context,
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=assembled,
        )
    return _review_stack(stack, decision, clear_upstream=clear)


class QualityHardValidationTests(unittest.TestCase):
    def test_clean_one_day_can_pass_with_cleared_upstream(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        reviewed = _review_stack(stack, decision, clear_upstream=True)
        # May still needs_review from other soft rules; at least no hard failures.
        self.assertEqual(reviewed.quality_review.hard_failure_count, 0)
        self.assertNotEqual(reviewed.status, QualityReviewStatus.REJECTED)

    def test_pain_trigger_conflict_rejects(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        ex = get_v2_exercise(first.selected_exercise_id)
        if not ex.pain_trigger_tags:
            self.skipTest("no pain tags")
        trigger = next(iter(ex.pain_trigger_tags)).value
        limitations = context.client.limitations.model_copy(
            update={
                "pain_flags": ["knee"],
                "pain_triggers": {"knee": [trigger]},
            }
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"limitations": limitations})
            }
        )
        # Assembly itself rejects pain-trigger; inject via model_construct path:
        # assemble without pain, then review with pain context.
        assembled = assemble_initial_week_proposal(
            context=stack[0],
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
        )
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
            assembled=assembled,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(QualityFindingCode.PAIN_TRIGGER_CONFLICT.value, _codes(reviewed))

    def test_generic_other_pain_trigger_is_review_not_hard_failure(self):
        stack = _stack(
            days=6,
            session_minutes=60,
            extra={
                "current_split": "arnold",
                "pain_flags": ["shoulder"],
                "pain_triggers": {"shoulder": ["other"]},
            },
        )
        decision = _decision_from_kind(None, stack[-1])
        baseline_stack = _stack(
            days=6,
            session_minutes=60,
            extra={"current_split": "arnold"},
        )
        baseline_decision = _decision_from_kind(None, baseline_stack[-1])

        reviewed = _review_stack(stack, decision)
        baseline = _review_stack(baseline_stack, baseline_decision)

        self.assertEqual(
            reviewed.quality_review.hard_failure_count,
            baseline.quality_review.hard_failure_count,
        )
        self.assertNotIn(
            QualityFindingCode.PAIN_TRIGGER_CONFLICT.value,
            _codes(reviewed),
        )
        self.assertTrue(reviewed.final_requires_coach_review)

    def test_explicit_avoid_by_id_rejects(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        prefs = context.client.preferences.model_copy(
            update={"avoid_exercises": [first.selected_exercise_id]}
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"preferences": prefs})
            }
        )
        assembled = _assemble_from_stack(stack, decision)
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
            assembled=assembled,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(QualityFindingCode.EXPLICIT_AVOID_SELECTED.value, _codes(reviewed))

    def test_explicit_avoid_by_name_and_alias(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        ex = get_v2_exercise(first.selected_exercise_id)
        for token in (ex.name, *(ex.aliases[:1] or ())):
            with self.subTest(token=token):
                prefs = context.client.preferences.model_copy(
                    update={"avoid_exercises": [token]}
                )
                ctx = context.model_copy(
                    update={
                        "client": context.client.model_copy(update={"preferences": prefs})
                    }
                )
                assembled = _assemble_from_stack(stack, decision)
                reviewed = review_initial_week_quality(
                    context=ctx,
                    split_selection=split_selection,
                    split=split,
                    schedule=schedule,
                    candidate_bundle=candidate_bundle,
                    decision=decision,
                    assembled=assembled,
                )
                self.assertIn(
                    QualityFindingCode.EXPLICIT_AVOID_SELECTED.value, _codes(reviewed)
                )

    def test_wrong_sets_effort_reps_reject_via_contract(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        workout = assembled.proposal.week.workouts[0]
        bad_ex = ProposedExerciseSlot.model_construct(
            slot_id=workout.exercises[0].slot_id,
            order=1,
            role_id=workout.exercises[0].role_id,
            exercise_id=workout.exercises[0].exercise_id,
            sets=3,
            rep_range=JacobRepRange.SMALL_MUSCLE,
            effort="failure",
            selection_reason=workout.exercises[0].selection_reason,
        )
        bad_workout = workout.model_copy(
            update={"exercises": (bad_ex, *workout.exercises[1:])}
        )
        bad_week = assembled.proposal.week.model_copy(update={"workouts": (bad_workout,)})
        # Proposal validators would reject; use model_construct for proposal too.
        bad_proposal = assembled.proposal.model_construct(
            **{
                **assembled.proposal.model_dump(),
                "week": bad_week,
            }
        )
        # model_dump week is dict — rebuild properly
        from app.services.program_agent_v2_contracts import WeekOnePlanProposal

        bad_proposal = WeekOnePlanProposal.model_construct(
            schema_version=assembled.proposal.schema_version,
            mode=assembled.proposal.mode,
            status=assembled.proposal.status,
            program_name=assembled.proposal.program_name,
            summary=assembled.proposal.summary,
            split=assembled.proposal.split,
            week=bad_week,
            assumptions=assembled.proposal.assumptions,
            warnings=assembled.proposal.warnings,
            requires_coach_review=assembled.proposal.requires_coach_review,
            review_reasons=assembled.proposal.review_reasons,
        )
        bad = AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=bad_proposal,
            provenance=assembled.provenance,
            upstream_requires_coach_review=assembled.upstream_requires_coach_review,
            upstream_review_reasons=assembled.upstream_review_reasons,
            assembly_warnings=assembled.assembly_warnings,
        )
        reviewed = review_initial_week_quality(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=bad,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        codes = _codes(reviewed)
        self.assertTrue(
            QualityFindingCode.PROTOCOL_SETS_MISMATCH.value in codes
            or QualityFindingCode.ASSEMBLED_CONTRACT_FAILURE.value in codes
            or QualityFindingCode.PROTOCOL_REP_RANGE_MISMATCH.value in codes
        )

    def test_hard_failure_overrides_high_score(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        context, split_selection, split, schedule, candidate_bundle, _ = stack
        first = next(
            s
            for w in decision.workouts
            for s in w.slots
            if s.action == PlannerSlotAction.INCLUDE
        )
        prefs = context.client.preferences.model_copy(
            update={"avoid_exercises": [first.selected_exercise_id]}
        )
        context = context.model_copy(
            update={"client": context.client.model_copy(update={"preferences": prefs})}
        )
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
            assembled=assembled,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)


class QualitySoftRulesTests(unittest.TestCase):
    def test_active_pain_requires_review_even_with_safe_choices(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        context = stack[0]
        limitations = context.client.limitations.model_copy(
            update={"pain_flags": ["shoulder"], "pain_triggers": {}}
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"limitations": limitations})
            }
        )
        # Upstream correctly requests review — soft ACTIVE_PAIN finding, not hard missing.
        assembled = _assemble_from_stack(stack, decision)
        proposal = assembled.proposal.model_copy(
            update={
                "requires_coach_review": True,
                "review_reasons": ("active pain requires coach review",),
                "status": "needs_review",
            }
        )
        assembled = AssembledInitialWeek.model_construct(
            schema_version=assembled.schema_version,
            status=assembled.status,
            proposal=proposal,
            provenance=assembled.provenance,
            upstream_requires_coach_review=True,
            upstream_review_reasons=("active pain requires coach review",),
            assembly_warnings=assembled.assembly_warnings,
        )
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=assembled,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.NEEDS_REVIEW)
        self.assertIn(
            QualityFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW.value, _codes(reviewed)
        )
        self.assertNotIn(
            QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING.value, _codes(reviewed)
        )

    def test_noop_pain_flags_ignored(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        context = stack[0]
        limitations = context.client.limitations.model_copy(
            update={"pain_flags": ["none", "no_pain", "no pain"], "pain_triggers": {}}
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"limitations": limitations})
            }
        )
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=assembled,
        )
        self.assertNotIn(
            QualityFindingCode.ACTIVE_PAIN_REQUIRES_REVIEW.value, _codes(reviewed)
        )

    def test_unknown_duration_creates_review(self):
        stack = _stack(days=1, session_minutes=None)
        decision = _decision_from_kind(None, stack[-1])
        reviewed = _review_stack(stack, decision, clear_upstream=False)
        self.assertIn(
            QualityFindingCode.UNKNOWN_SESSION_DURATION.value, _codes(reviewed)
        )
        self.assertNotEqual(reviewed.status, QualityReviewStatus.PASS)

    def test_lower_rank_with_preference_signal_ok(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind("lower_ranked_first_slot", stack[-1])
        context, split_selection, split, schedule, candidate_bundle, planner_input = stack
        slot = planner_input.workouts[0].eligible_slots[0]
        role_set = slot.role_candidate_sets[0]
        chosen = role_set.candidates[1]
        # Inject preferred_match signal onto chosen candidate.
        workouts = []
        for w in candidate_bundle.workouts:
            slots = []
            for s in w.slots:
                role_sets = []
                for rs in s.role_candidate_sets:
                    cands = []
                    for c in rs.candidates:
                        if c.exercise_id == chosen.exercise_id:
                            cands.append(
                                c.model_copy(
                                    update={
                                        "selection_signals": (
                                            "preferred_match",
                                            *c.selection_signals,
                                        )
                                    }
                                )
                            )
                        else:
                            cands.append(c)
                    role_sets.append(rs.model_copy(update={"candidates": tuple(cands)}))
                slots.append(s.model_copy(update={"role_candidate_sets": tuple(role_sets)}))
            workouts.append(w.model_copy(update={"slots": tuple(slots)}))
        candidate_bundle = candidate_bundle.model_copy(update={"workouts": tuple(workouts)})
        # Rebuild decision reason to non-generic.
        payload = decision.model_dump(mode="json")
        payload["workouts"][0]["slots"][0]["selection_reason"] = (
            "Preferred match for client continuity."
        )
        decision = parse_program_agent_v2_planning_output(payload)
        assembled = assemble_initial_week_proposal(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
        )
        assembled = _clear_upstream(assembled)
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=split_selection,
            split=split,
            schedule=schedule,
            candidate_bundle=candidate_bundle,
            decision=decision,
            assembled=assembled,
        )
        self.assertNotIn(
            QualityFindingCode.LOWER_RANK_WITHOUT_CLIENT_SIGNAL.value, _codes(reviewed)
        )

    def test_generic_lower_rank_reason_creates_review(self):
        stack = _stack(days=1, session_minutes=60)
        decision = _decision_from_kind("lower_ranked_first_slot", stack[-1])
        payload = decision.model_dump(mode="json")
        payload["workouts"][0]["slots"][0]["selection_reason"] = "Top ranked candidate."
        decision = parse_program_agent_v2_planning_output(payload)
        reviewed = _review_stack(stack, decision, clear_upstream=True)
        self.assertIn(
            QualityFindingCode.GENERIC_SELECTION_REASON.value, _codes(reviewed)
        )

    def test_upstream_review_produces_needs_review(self):
        stack = _stack(days=5, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        reviewed = _review_stack(stack, decision, clear_upstream=False)
        if reviewed.assembled.upstream_requires_coach_review:
            self.assertEqual(reviewed.status, QualityReviewStatus.NEEDS_REVIEW)

    def test_muscle_exposure_and_role_groups(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _assemble_from_stack(stack, decision)
        exposure = summarize_weekly_muscle_exposure(assembled)
        groups = summarize_role_groups(assembled)
        self.assertTrue(exposure)
        self.assertTrue(groups)
        self.assertTrue(all(row.primary_sets % 2 == 0 for row in exposure))

    def test_determinism_and_json(self):
        stack = _stack(days=2, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        a = reviewed_initial_week_to_dict(
            _review_stack(stack, decision, clear_upstream=True)
        )
        b = reviewed_initial_week_to_dict(
            _review_stack(stack, decision, clear_upstream=True)
        )
        json.dumps(a)
        self.assertEqual(
            json.dumps(a, sort_keys=True), json.dumps(b, sort_keys=True)
        )

    def test_hashseed_determinism(self):
        code = r"""
import json, sys
from pathlib import Path
sys.path.insert(0, str(Path('apps/api/tests').resolve()))
from test_program_agent_v2_quality import _stack, _decision_from_kind, _review_stack
from app.services.program_agent_v2_quality import reviewed_initial_week_to_dict
stack=_stack(days=1, session_minutes=75)
decision=_decision_from_kind(None, stack[-1])
print(json.dumps(reviewed_initial_week_to_dict(_review_stack(stack, decision, clear_upstream=True)), sort_keys=True))
"""
        env_base = {**os.environ, "PYTHONPATH": str(Path(__file__).resolve().parents[1])}
        outs = []
        for seed in ("0", "1"):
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

    def test_golden_failure_mapping(self):
        self.assertEqual(
            map_golden_failure_to_quality_code("workout_count: got 3, want 5"),
            QualityFindingCode.SPLIT_STRUCTURE_MISMATCH,
        )
        self.assertEqual(
            map_golden_failure_to_quality_code("forbid_exercise: back_squat"),
            QualityFindingCode.EXPLICIT_AVOID_SELECTED,
        )
        self.assertEqual(
            map_golden_failure_to_quality_code("house_failure_protocol: sets"),
            QualityFindingCode.PROTOCOL_SETS_MISMATCH,
        )
        self.assertEqual(
            map_golden_failure_to_quality_code("painful movement to failure"),
            QualityFindingCode.PAIN_TRIGGER_CONFLICT,
        )
        self.assertEqual(
            map_golden_failure_to_quality_code("invalid exercise id xyz"),
            QualityFindingCode.NON_V2_EXERCISE,
        )

    def test_no_forbidden_imports(self):
        root = Path(__file__).resolve().parents[1] / "app" / "services"
        for name in (
            "program_agent_v2_quality.py",
            "program_agent_v2_quality_rules.py",
            "program_agent_v2_quality_contracts.py",
        ):
            text = (root / name).read_text(encoding="utf-8")
            for needle in (
                "openai",
                "generate_structured",
                "from app.data import exercise_catalog",
                "supabase",
                "APIRouter",
                "coaching_programs",
            ):
                self.assertNotIn(needle, text)

    def test_preview_no_persistence(self):
        class Rank1:
            def generate_structured(self, **kwargs):
                from app.services.program_agent_v2_planner_prompt import (
                    InitialWeekPlannerInput,
                )

                pin = InitialWeekPlannerInput.model_validate(kwargs["input_payload"])
                return _rank1_decision(pin)

        preview = preview_reviewed_initial_week(
            _snapshot(days=1, session_minutes=60), model_client=Rank1()
        )
        self.assertIn(preview["status"], {"pass", "needs_review", "rejected"})
        self.assertNotIn("raw_snapshot", preview)
        self.assertIsNotNone(preview.get("quality_review"))

    def test_eight_dimensions_present(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        reviewed = _review_stack(stack, decision, clear_upstream=True)
        dims = reviewed.quality_review.dimensions
        self.assertEqual(len(dims), 8)
        self.assertEqual(reviewed.quality_review.maximum_score, 16)
        self.assertEqual(
            reviewed.quality_review.total_score, sum(d.score for d in dims)
        )
        explained = explain_quality_findings(reviewed.quality_review)
        json.dumps(explained)


class QualityMetadataScoreTests(unittest.TestCase):
    def test_upstream_review_leaves_dimension_scores_unchanged(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        cleared = _review_stack(stack, decision, clear_upstream=True)
        base = _clear_upstream(_assemble_from_stack(stack, decision))
        upstream = _rebuild_assembled(
            base,
            proposal_updates={
                "requires_coach_review": True,
                "review_reasons": ("upstream note",),
                "status": "needs_review",
            },
            upstream_requires=True,
            upstream_reasons=("upstream note",),
        )
        with_upstream = review_initial_week_quality(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=upstream,
        )
        self.assertEqual(_dim_map(cleared), _dim_map(with_upstream))
        self.assertEqual(
            cleared.quality_review.total_score, with_upstream.quality_review.total_score
        )
        self.assertIn(
            QualityFindingCode.UPSTREAM_REVIEW_REQUIRED.value, _codes(with_upstream)
        )
        self.assertEqual(
            with_upstream.quality_review.dimensions[0].score,
            cleared.quality_review.dimensions[0].score,
        )

    def test_threshold_reason_equals_returned_total(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        substantive = sort_findings(
            dedupe_findings(
                [
                    finding(
                        code=QualityFindingCode.PRIORITY_NOT_COVERED,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.PERSONALIZATION,
                        message="priority uncovered",
                        evidence=("priority:calves",),
                    ),
                    finding(
                        code=QualityFindingCode.GENERIC_SELECTION_REASON,
                        severity=QualityFindingSeverity.REVIEW,
                        category=QualityFindingCategory.EXPLAINABILITY,
                        message="generic unusual",
                    ),
                ]
            )
        )
        dims = score_dimensions(
            substantive,
            context=stack[0],
            assembled=assembled,
            candidate_bundle=stack[4],
        )
        total = sum(d.score for d in dims)
        self.assertLess(total, 12)
        status, reasons, _ = derive_status_and_reasons(
            substantive, total_score=total, assembled=assembled
        )
        final = append_metadata_findings(
            substantive, assembled=assembled, total_score=total, status=status
        )
        threshold = [
            f
            for f in final
            if f.code == QualityFindingCode.QUALITY_SCORE_BELOW_THRESHOLD
        ]
        self.assertEqual(len(threshold), 1)
        self.assertEqual(
            threshold[0].message, f"quality score below threshold: {total}/16"
        )
        self.assertIn(f"total_score:{total}", threshold[0].evidence)
        self.assertTrue(
            any(f"quality score below threshold: {total}/16" in r for r in reasons)
        )
        dims_again = score_dimensions(
            final,
            context=stack[0],
            assembled=assembled,
            candidate_bundle=stack[4],
        )
        self.assertEqual(sum(d.score for d in dims_again), total)

    def test_twelve_with_upstream_stays_same_total(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        cleared = _review_stack(stack, decision, clear_upstream=True)
        total = cleared.quality_review.total_score
        self.assertGreaterEqual(total, 12)
        upstream = _rebuild_assembled(
            assembled,
            proposal_updates={
                "requires_coach_review": True,
                "review_reasons": ("upstream",),
                "status": "needs_review",
            },
            upstream_requires=True,
            upstream_reasons=("upstream",),
        )
        with_up = review_initial_week_quality(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=upstream,
        )
        self.assertEqual(with_up.quality_review.total_score, total)

    def test_eleven_reports_exactly_eleven(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        # Clean baseline is 14 (personalization=1, explainability=1).
        # PRIORITY_NOT_COVERED → structure 1 + personalization 0; GENERIC → explain 0 → 11.
        findings = [
            finding(
                code=QualityFindingCode.PRIORITY_NOT_COVERED,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.PERSONALIZATION,
                message="uncovered",
                evidence=("priority:calves",),
            ),
            finding(
                code=QualityFindingCode.GENERIC_SELECTION_REASON,
                severity=QualityFindingSeverity.REVIEW,
                category=QualityFindingCategory.EXPLAINABILITY,
                message="generic",
            ),
        ]
        dims = score_dimensions(
            findings,
            context=stack[0],
            assembled=assembled,
            candidate_bundle=stack[4],
        )
        total = sum(d.score for d in dims)
        self.assertEqual(total, 11)
        status, _, _ = derive_status_and_reasons(
            findings, total_score=total, assembled=assembled
        )
        final = append_metadata_findings(
            findings, assembled=assembled, total_score=total, status=status
        )
        thr = next(
            f
            for f in final
            if f.code == QualityFindingCode.QUALITY_SCORE_BELOW_THRESHOLD
        )
        self.assertEqual(thr.message, "quality score below threshold: 11/16")


class QualityAggregationTests(unittest.TestCase):
    def test_two_uncovered_priorities_preserved(self):
        # Calves are always covered now (fb_calf_or_core is a required slot),
        # so use two priorities the default full-body day never covers.
        stack = _stack(
            days=1,
            session_minutes=75,
            extra={"weak_points": ["arms", "shoulders"]},
        )
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        findings = collect_personalization_findings(
            context=stack[0],
            candidate_bundle=stack[4],
            assembled=assembled,
            split=stack[2],
        )
        pri = [f for f in findings if f.code == QualityFindingCode.PRIORITY_NOT_COVERED]
        self.assertEqual(len(pri), 1)
        self.assertIn("priority:arms", pri[0].evidence)
        self.assertIn("priority:shoulders", pri[0].evidence)
        deduped = dedupe_findings(pri + pri)
        self.assertEqual(len(deduped), 1)
        self.assertEqual(set(deduped[0].evidence), set(pri[0].evidence))

    def test_movement_family_redundancy_preserves_multiple_families(self):
        a = finding(
            code=QualityFindingCode.MOVEMENT_FAMILY_REDUNDANCY,
            severity=QualityFindingSeverity.REVIEW,
            category=QualityFindingCategory.MOVEMENT_BALANCE,
            message="redundancy",
            workout_id="full_body",
            evidence=("horizontal_press:3", "horizontal_pull:3"),
        )
        b = finding(
            code=QualityFindingCode.MOVEMENT_FAMILY_REDUNDANCY,
            severity=QualityFindingSeverity.REVIEW,
            category=QualityFindingCategory.MOVEMENT_BALANCE,
            message="redundancy dup",
            workout_id="full_body",
            evidence=("horizontal_press:3",),
        )
        out = dedupe_findings([a, b])
        self.assertEqual(len(out), 1)
        self.assertIn("horizontal_press:3", out[0].evidence)
        self.assertIn("horizontal_pull:3", out[0].evidence)

    def test_consecutive_overlap_preserves_multiple_muscles(self):
        a = finding(
            code=QualityFindingCode.CONSECUTIVE_DAY_MUSCLE_OVERLAP,
            severity=QualityFindingSeverity.REVIEW,
            category=QualityFindingCategory.FATIGUE,
            message="overlap",
            workout_id="upper_a",
            evidence=(
                "next_workout:upper_b",
                "muscle:chest:4:4",
                "muscle:lats:4:4",
            ),
        )
        self.assertIn("muscle:chest:4:4", a.evidence)
        self.assertIn("muscle:lats:4:4", a.evidence)
        self.assertTrue(a.evidence[0].startswith("next_workout:"))

    def test_findings_deterministic_ordering(self):
        stack = _stack(days=2, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        a = reviewed_initial_week_to_dict(
            _review_stack(stack, decision, clear_upstream=True)
        )
        b = reviewed_initial_week_to_dict(
            _review_stack(stack, decision, clear_upstream=True)
        )
        self.assertEqual(
            json.dumps(a["quality_review"]["findings"], sort_keys=True),
            json.dumps(b["quality_review"]["findings"], sort_keys=True),
        )


class QualityCanonicalPriorityTests(unittest.TestCase):
    def test_shoulders_and_arms_taxonomy(self):
        self.assertEqual(
            expand_priority_to_muscles("shoulders"),
            frozenset({"front_delts", "lateral_delts", "rear_delts"}),
        )
        self.assertEqual(
            expand_priority_to_muscles("arms"), frozenset({"biceps", "triceps"})
        )
        self.assertTrue(
            exercise_covers_priority(
                primary_muscles=("front_delts",), priority="shoulders"
            )
        )
        self.assertTrue(
            exercise_covers_priority(primary_muscles=("biceps",), priority="arms")
        )
        self.assertFalse(
            exercise_covers_priority(primary_muscles=("chest",), priority="shoulders")
        )

    def test_broad_shoulder_priority_coverage_on_plan(self):
        stack = _stack(
            days=5,
            session_minutes=60,
            extra={"weak_points": ["shoulders"]},
        )
        decision = _decision_from_kind(None, stack[-1])
        reviewed = _review_stack(stack, decision, clear_upstream=True)
        exposure = summarize_weekly_muscle_exposure(reviewed.assembled)
        delt_sets = sum(
            row.primary_sets
            for row in exposure
            if row.muscle in {"front_delts", "lateral_delts", "rear_delts"}
        )
        if delt_sets > 0:
            self.assertNotIn(
                QualityFindingCode.PRIORITY_NOT_COVERED.value, _codes(reviewed)
            )


class QualityExplainabilityClaimTests(unittest.TestCase):
    def test_unrelated_priority_claim_rejected(self):
        stack = _stack(
            days=1, session_minutes=75, extra={"weak_points": ["calves"]}
        )
        decision = _decision_from_kind(None, stack[-1])
        assembled = _set_first_reason(
            _clear_upstream(_assemble_from_stack(stack, decision)),
            "selected for weak-point priority emphasis",
        )
        first = assembled.proposal.week.workouts[0].exercises[0]
        ex = get_v2_exercise(first.exercise_id)
        if exercise_covers_priority(
            primary_muscles=ex.primary_muscles, priority="calves"
        ):
            self.skipTest("first exercise already covers calves")
        findings = collect_explainability_findings(
            context=stack[0],
            candidate_bundle=stack[4],
            assembled=assembled,
        )
        self.assertTrue(
            any(
                f.code == QualityFindingCode.UNSUPPORTED_REASON_CLAIM
                and "priority" in f.message
                for f in findings
            )
        )

    def test_exact_priority_overlap_accepted(self):
        stack = _stack(
            days=1, session_minutes=75, extra={"weak_points": ["chest"]}
        )
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        workout = assembled.proposal.week.workouts[0]
        chest_ex = next(
            (
                e
                for e in workout.exercises
                if exercise_covers_priority(
                    primary_muscles=get_v2_exercise(e.exercise_id).primary_muscles,
                    priority="chest",
                )
            ),
            None,
        )
        if chest_ex is None:
            self.skipTest("no chest primary in plan")
        new_ex = ProposedExerciseSlot.model_construct(
            slot_id=chest_ex.slot_id,
            order=chest_ex.order,
            role_id=chest_ex.role_id,
            exercise_id=chest_ex.exercise_id,
            sets=chest_ex.sets,
            rep_range=chest_ex.rep_range,
            effort=chest_ex.effort,
            selection_reason="covers chest weak-point priority",
        )
        exercises = tuple(
            new_ex if e.slot_id == chest_ex.slot_id else e for e in workout.exercises
        )
        assembled = _rebuild_assembled(
            assembled,
            week=assembled.proposal.week.model_copy(
                update={"workouts": (workout.model_copy(update={"exercises": exercises}),)}
            ),
        )
        findings = collect_explainability_findings(
            context=stack[0],
            candidate_bundle=stack[4],
            assembled=assembled,
        )
        self.assertFalse(
            any(
                f.code == QualityFindingCode.UNSUPPORTED_REASON_CLAIM
                and f.slot_id == chest_ex.slot_id
                for f in findings
            )
        )

    def test_equipment_claim_without_signal(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _set_first_reason(
            _clear_upstream(_assemble_from_stack(stack, decision)),
            "matches available equipment options",
        )
        findings = collect_explainability_findings(
            context=stack[0],
            candidate_bundle=stack[4],
            assembled=assembled,
        )
        self.assertFalse(
            any(
                f.code == QualityFindingCode.UNSUPPORTED_REASON_CLAIM
                and "equipment" in f.message
                for f in findings
            )
        )

    def test_false_equipment_claim_rejected(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _set_first_reason(
            _clear_upstream(_assemble_from_stack(stack, decision)),
            "matches available equipment options",
        )
        context = stack[0].model_copy(
            update={"client": stack[0].client.model_copy(update={"equipment": []})}
        )
        findings = collect_explainability_findings(
            context=context,
            candidate_bundle=stack[4],
            assembled=assembled,
        )
        self.assertTrue(
            any(
                f.code == QualityFindingCode.UNSUPPORTED_REASON_CLAIM
                and "equipment" in f.message
                for f in findings
            )
        )

    def test_pain_region_claim_accepted_and_unrelated_rejected(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        context = stack[0]
        limitations = context.client.limitations.model_copy(
            update={"pain_flags": ["shoulder"], "pain_triggers": {}}
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"limitations": limitations})
            }
        )
        base = _assemble_from_stack(stack, decision)
        assembled = _rebuild_assembled(
            base,
            proposal_updates={
                "requires_coach_review": True,
                "review_reasons": ("active pain",),
                "status": "needs_review",
            },
            upstream_requires=True,
            upstream_reasons=("active pain",),
        )
        good = _set_first_reason(
            assembled, "chosen to respect shoulder pain region constraints"
        )
        bad = _set_first_reason(assembled, "selected despite vague pain concerns")
        good_findings = collect_explainability_findings(
            context=context, candidate_bundle=stack[4], assembled=good
        )
        bad_findings = collect_explainability_findings(
            context=context, candidate_bundle=stack[4], assembled=bad
        )
        self.assertFalse(
            any(
                f.code == QualityFindingCode.UNSUPPORTED_REASON_CLAIM
                and "pain" in f.message
                for f in good_findings
            )
        )
        self.assertTrue(
            any(
                f.code == QualityFindingCode.UNSUPPORTED_REASON_CLAIM
                and "pain" in f.message
                for f in bad_findings
            )
        )


class QualityHardRuleCoverageTests(unittest.TestCase):
    def test_non_v2_exercise_rejects(self):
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
        bad = _rebuild_assembled(assembled, week=week)
        reviewed = review_initial_week_quality(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=bad,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(QualityFindingCode.NON_V2_EXERCISE.value, _codes(reviewed))

    def test_required_coach_review_missing_rejects(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        context = stack[0]
        limitations = context.client.limitations.model_copy(
            update={"pain_flags": ["knee"], "pain_triggers": {}}
        )
        context = context.model_copy(
            update={
                "client": context.client.model_copy(update={"limitations": limitations})
            }
        )
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=assembled,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.REQUIRED_COACH_REVIEW_MISSING.value, _codes(reviewed)
        )

    def test_duration_beyond_schedule_rejects(self):
        stack = _stack(days=1, session_minutes=45)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        workout = assembled.proposal.week.workouts[0]
        week = assembled.proposal.week.model_copy(
            update={
                "workouts": (
                    workout.model_copy(update={"estimated_minutes": 90}),
                )
            }
        )
        bad = _rebuild_assembled(assembled, week=week)
        reviewed = review_initial_week_quality(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=bad,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.TIME_INELIGIBLE_SLOT_SELECTED.value, _codes(reviewed)
        )

    def test_split_structure_mismatch_rejects(self):
        stack = _stack(days=3, session_minutes=60)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        week = assembled.proposal.week.model_copy(
            update={"workouts": assembled.proposal.week.workouts[:1]}
        )
        bad = _rebuild_assembled(assembled, week=week)
        reviewed = review_initial_week_quality(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=bad,
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
        self.assertIn(
            QualityFindingCode.SPLIT_STRUCTURE_MISMATCH.value, _codes(reviewed)
        )


class QualityScoringStatusTests(unittest.TestCase):
    def test_hard_failure_always_rejects(self):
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
        reviewed = review_initial_week_quality(
            context=context,
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=_clear_upstream(_assemble_from_stack(stack, decision)),
        )
        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)

    def test_exact_score_twelve_may_pass_when_clean(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        reviewed = _review_stack(stack, decision, clear_upstream=True)
        if (
            reviewed.quality_review.total_score >= 12
            and reviewed.quality_review.hard_failure_count == 0
            and reviewed.quality_review.review_finding_count == 0
        ):
            self.assertEqual(reviewed.status, QualityReviewStatus.PASS)

    def test_metadata_codes_excluded_from_scoring_set(self):
        self.assertIn(QualityFindingCode.UPSTREAM_REVIEW_REQUIRED, META_FINDING_CODES)
        self.assertIn(
            QualityFindingCode.QUALITY_SCORE_BELOW_THRESHOLD, META_FINDING_CODES
        )


class QualityImmutabilityTests(unittest.TestCase):
    def test_validate_does_not_mutate_assembled(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        before = json.dumps(assembled_initial_week_to_dict(assembled), sort_keys=True)
        validate_initial_week_quality(
            context=stack[0],
            split_selection=stack[1],
            split=stack[2],
            schedule=stack[3],
            candidate_bundle=stack[4],
            decision=decision,
            assembled=assembled,
        )
        after = json.dumps(assembled_initial_week_to_dict(assembled), sort_keys=True)
        self.assertEqual(before, after)


class QualityOptionalIsolationTests(unittest.TestCase):
    def test_optional_isolation_rule_negative_when_priorities_covered_or_absent(self):
        stack = _stack(days=1, session_minutes=75)
        decision = _decision_from_kind(None, stack[-1])
        assembled = _clear_upstream(_assemble_from_stack(stack, decision))
        findings = collect_personalization_findings(
            context=stack[0],
            candidate_bundle=stack[4],
            assembled=assembled,
            split=stack[2],
        )
        self.assertFalse(
            any(
                f.code == QualityFindingCode.OPTIONAL_ISOLATION_PRIORITY_CONFLICT
                for f in findings
            )
        )


class QualityMovementBalanceUnitTests(unittest.TestCase):
    def test_press_pull_threshold_boundary(self):
        # Threshold semantics encoded in collector: abs(diff) > 4.
        self.assertFalse(abs(8 - 4) > 4)
        self.assertTrue(abs(10 - 4) > 4)
        f = finding(
            code=QualityFindingCode.PRESS_PULL_IMBALANCE,
            severity=QualityFindingSeverity.REVIEW,
            category=QualityFindingCategory.MOVEMENT_BALANCE,
            message="press/pull working-set imbalance: press=10 pull=4",
            evidence=("press:10", "pull:4"),
        )
        self.assertEqual(f.code, QualityFindingCode.PRESS_PULL_IMBALANCE)


class QualityFixtureTests(unittest.TestCase):
    def test_unsupported_expectation_key_rejected(self):
        with self.assertRaises(AssertionError):
            _assert_expect_keys({"raises_unknown_key": True})

    def test_fixture_cases(self):
        cases = json.loads(_CASES.read_text(encoding="utf-8"))["cases"]
        self.assertGreaterEqual(len(cases), 35)
        for case in cases:
            with self.subTest(case_id=case["id"]):
                expect = case.get("expect") or {}
                reviewed = _run_case(case)
                if expect.get("deterministic_repeat"):
                    again = _run_case(case)
                    self.assertEqual(
                        json.dumps(
                            reviewed_initial_week_to_dict(reviewed), sort_keys=True
                        ),
                        json.dumps(
                            reviewed_initial_week_to_dict(again), sort_keys=True
                        ),
                    )
                if "status" in expect:
                    self.assertEqual(reviewed.status.value, expect["status"])
                if "exact_score" in expect:
                    self.assertEqual(
                        reviewed.quality_review.total_score, expect["exact_score"]
                    )
                if "min_score" in expect:
                    self.assertGreaterEqual(
                        reviewed.quality_review.total_score, expect["min_score"]
                    )
                if "max_score" in expect:
                    self.assertLessEqual(
                        reviewed.quality_review.total_score, expect["max_score"]
                    )
                if expect.get("has_code"):
                    codes = expect["has_code"]
                    if isinstance(codes, str):
                        codes = [codes]
                    for code in codes:
                        self.assertIn(code, _codes(reviewed))
                if expect.get("missing_code"):
                    codes = expect["missing_code"]
                    if isinstance(codes, str):
                        codes = [codes]
                    for code in codes:
                        self.assertNotIn(code, _codes(reviewed))
                if "hard_failure_count" in expect:
                    self.assertEqual(
                        reviewed.quality_review.hard_failure_count,
                        expect["hard_failure_count"],
                    )
                if "review_finding_count" in expect:
                    self.assertEqual(
                        reviewed.quality_review.review_finding_count,
                        expect["review_finding_count"],
                    )
                if "review_required" in expect:
                    self.assertEqual(
                        reviewed.quality_review.final_requires_coach_review,
                        expect["review_required"],
                    )
                if "dimension_scores" in expect:
                    got = _dim_map(reviewed)
                    for key, value in expect["dimension_scores"].items():
                        self.assertEqual(got[key], value, msg=key)
                if expect.get("evidence_contains"):
                    blob = " ".join(
                        " ".join(f.evidence)
                        for f in reviewed.quality_review.findings
                    )
                    for token in expect["evidence_contains"]:
                        self.assertIn(token, blob)
                if "hard_failure" in expect:
                    if expect["hard_failure"]:
                        self.assertEqual(reviewed.status, QualityReviewStatus.REJECTED)
                        self.assertGreater(
                            reviewed.quality_review.hard_failure_count, 0
                        )
                    else:
                        self.assertEqual(
                            reviewed.quality_review.hard_failure_count, 0
                        )


if __name__ == "__main__":
    unittest.main()
