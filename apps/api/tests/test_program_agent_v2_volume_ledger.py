"""Program Agent V2 — weekly volume ledger tests."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_quality_contracts import (
    QualityFindingCategory,
    QualityFindingCode,
    QualityFindingSeverity,
)
from app.services.program_agent_v2_quality_rules import collect_volume_ledger_findings
from app.services.program_agent_v2_splits import (
    get_split_skeleton,
    list_split_skeletons,
)
from app.services.program_agent_v2_volume_ledger import (
    BASE_VOLUME_TABLE,
    LEDGER_GROUPS_ORDERED,
    MUSCLE_TO_LEDGER_GROUP,
    GroupVolumeActual,
    LedgerGroup,
    VolumeTarget,
    WeeklyVolumeActual,
    WeeklyVolumeTargets,
    build_weekly_volume_targets,
    compute_volume_deficits,
    ledger_group_for_muscle,
    max_achievable_direct_sets,
    measure_weekly_volume,
    validate_skeleton_volume_feasibility,
)

# Reuse Step 7 assembly helpers (tests/ is not a package).
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import (  # noqa: E402
    _assemble_from_stack,
    _rank1_decision,
    _snapshot,
    _stack,
)

# Every static skeleton now reaches every non-zero volume target on its own.
# The augmentation pass in program_agent_v2_skeleton_builder is a safety net
# for client-specific floors (weak points), not a crutch for the backbone.
_INFEASIBLE_BEFORE_AUGMENTATION: frozenset[str] = frozenset()


def _default_targets(days: int) -> WeeklyVolumeTargets:
    """Base-table targets for a client with no weak points, pain, or beginner flag."""
    return WeeklyVolumeTargets(
        days_per_week=days,
        targets=tuple(
            VolumeTarget(
                group=row.group,
                min_direct_sets=row.min_sets_for_days(days),
                target_direct_sets=row.min_sets_for_days(days),
                is_floor_enforced=row.floor_enforced_for_days(days),
                reason=f"base: {days}d table",
            )
            for row in BASE_VOLUME_TABLE
        ),
    )


def _context(**kwargs):
    return build_program_agent_v2_context(_snapshot(**kwargs))


def _beginner_context(days: int = 4):
    snapshot = _snapshot(days=days)
    snapshot["intake"]["experience_level"] = "zero_to_three_months"
    return build_program_agent_v2_context(snapshot)


def _stub_week(rows: tuple[tuple[str, str, int], ...]):
    """Minimal duck-typed AssembledInitialWeek for measurement tests.

    ``ProposedExerciseSlot.sets`` is ``Literal[2]``, so a non-2 set count cannot
    be built through the real contract. Measurement only reads workout_id,
    exercise_id, and sets, so a stub is the only way to prove the ledger reads
    ``exercise.sets`` instead of assuming the current house protocol.
    """
    by_workout: dict[str, list[SimpleNamespace]] = {}
    for workout_id, exercise_id, sets in rows:
        by_workout.setdefault(workout_id, []).append(
            SimpleNamespace(exercise_id=exercise_id, sets=sets)
        )
    return SimpleNamespace(
        proposal=SimpleNamespace(
            week=SimpleNamespace(
                workouts=tuple(
                    SimpleNamespace(workout_id=wid, exercises=tuple(items))
                    for wid, items in by_workout.items()
                )
            )
        )
    )


class LedgerGroupingTests(unittest.TestCase):
    def test_twelve_groups(self):
        self.assertEqual(len(LEDGER_GROUPS_ORDERED), 12)
        self.assertEqual(len(set(LEDGER_GROUPS_ORDERED)), 12)

    def test_catalog_muscles_are_mapped_or_deliberately_unmapped(self):
        from app.services.program_agent_v2_exercise_catalog import list_v2_exercises

        primary: set[str] = set()
        for ex in list_v2_exercises():
            primary.update(ex.primary_muscles)
        unmapped = sorted(primary - set(MUSCLE_TO_LEDGER_GROUP))
        self.assertEqual(unmapped, ["abductors", "adductors", "front_delts"])

    def test_group_aliases(self):
        self.assertIs(ledger_group_for_muscle("lats"), LedgerGroup.BACK)
        self.assertIs(ledger_group_for_muscle("upper_back"), LedgerGroup.BACK)
        self.assertIs(ledger_group_for_muscle("brachialis"), LedgerGroup.BICEPS)
        self.assertIs(ledger_group_for_muscle("lateral_delts"), LedgerGroup.SIDE_DELTS)
        self.assertIs(ledger_group_for_muscle("abs"), LedgerGroup.CORE)
        self.assertIsNone(ledger_group_for_muscle("front_delts"))
        self.assertIsNone(ledger_group_for_muscle(None))


class WeeklyVolumeTargetTests(unittest.TestCase):
    def test_all_groups_for_every_day_count(self):
        for days in range(1, 7):
            targets = build_weekly_volume_targets(_context(days=days))
            self.assertEqual(targets.days_per_week, days)
            self.assertEqual(
                {t.group for t in targets.targets}, set(LEDGER_GROUPS_ORDERED)
            )
            self.assertEqual(len(targets.targets), 12)

    def test_base_table_values(self):
        targets = build_weekly_volume_targets(_context(days=4))
        self.assertEqual(targets.target_for(LedgerGroup.BACK).min_direct_sets, 8)
        self.assertEqual(targets.target_for(LedgerGroup.CHEST).min_direct_sets, 4)
        self.assertEqual(targets.target_for(LedgerGroup.HAMSTRINGS).min_direct_sets, 6)
        self.assertEqual(targets.target_for(LedgerGroup.QUADS).min_direct_sets, 6)

    def test_floors_never_exceed_what_a_skeleton_delivers(self):
        """The enforcement contract: a floor must always be reachable.

        Calibrated against measured pipeline output, so a program can only trip
        a floor by being genuinely under-dosed, never because the template it
        was built from cannot express the number.
        """
        for split in list_split_skeletons():
            targets = _default_targets(split.days_per_week)
            for target in targets.targets:
                if not target.is_floor_enforced:
                    continue
                with self.subTest(
                    split=split.split_id.value, group=target.group.value
                ):
                    self.assertLessEqual(
                        target.min_direct_sets,
                        max_achievable_direct_sets(split, target.group),
                    )

    def test_floors_are_non_decreasing_in_days(self):
        for group in LEDGER_GROUPS_ORDERED:
            floors = [
                build_weekly_volume_targets(
                    _context(days=d)
                ).target_for(group).min_direct_sets
                for d in range(1, 7)
            ]
            with self.subTest(group=group.value):
                self.assertEqual(sorted(floors), floors, floors)

    def test_floor_enforcement_by_day_count(self):
        two_day = build_weekly_volume_targets(_context(days=2))
        self.assertFalse(two_day.target_for(LedgerGroup.REAR_DELTS).is_floor_enforced)
        self.assertFalse(two_day.target_for(LedgerGroup.BICEPS).is_floor_enforced)
        self.assertTrue(two_day.target_for(LedgerGroup.CHEST).is_floor_enforced)

        four_day = build_weekly_volume_targets(_context(days=4))
        self.assertTrue(four_day.target_for(LedgerGroup.REAR_DELTS).is_floor_enforced)
        self.assertTrue(four_day.target_for(LedgerGroup.BICEPS).is_floor_enforced)
        self.assertFalse(four_day.target_for(LedgerGroup.GLUTES).is_floor_enforced)
        self.assertFalse(four_day.target_for(LedgerGroup.CORE).is_floor_enforced)

    def test_weak_point_raises_target_and_enforces(self):
        """The boost lands on the target, not the enforced floor.

        min_direct_sets is already calibrated to the most the skeletons can
        deliver, so raising it would reject a client purely for naming a weak
        point. The target is what augmentation chases when the session has
        room, which is where the boost actually buys extra work.
        """
        base = build_weekly_volume_targets(_context(days=4))
        boosted = build_weekly_volume_targets(
            _context(days=4, extra={"weak_points": ["hamstrings"]})
        )
        base_hams = base.target_for(LedgerGroup.HAMSTRINGS)
        boosted_hams = boosted.target_for(LedgerGroup.HAMSTRINGS)

        self.assertGreater(
            boosted_hams.target_direct_sets, base_hams.target_direct_sets
        )
        self.assertEqual(
            boosted_hams.min_direct_sets, base_hams.min_direct_sets
        )
        self.assertTrue(boosted_hams.is_floor_enforced)
        self.assertIn("weak_point: hamstrings", boosted_hams.reason)
        # Unrelated groups are untouched.
        self.assertEqual(
            boosted.target_for(LedgerGroup.CHEST).target_direct_sets,
            base.target_for(LedgerGroup.CHEST).target_direct_sets,
        )

    def test_weak_point_enforces_an_otherwise_unenforced_group(self):
        boosted = build_weekly_volume_targets(
            _context(days=4, extra={"weak_points": ["glutes"]})
        )
        glutes = boosted.target_for(LedgerGroup.GLUTES)
        base_glutes = build_weekly_volume_targets(
            _context(days=4)
        ).target_for(LedgerGroup.GLUTES)
        self.assertFalse(base_glutes.is_floor_enforced)
        self.assertTrue(glutes.is_floor_enforced)
        self.assertGreater(glutes.target_direct_sets, base_glutes.target_direct_sets)

    def test_weak_point_expands_through_priority_taxonomy(self):
        boosted = build_weekly_volume_targets(
            _context(days=5, extra={"weak_points": ["arms"]})
        )
        self.assertIn("weak_point: arms", boosted.target_for(LedgerGroup.BICEPS).reason)
        self.assertIn(
            "weak_point: arms", boosted.target_for(LedgerGroup.TRICEPS).reason
        )

    def test_beginner_like_client_gets_a_lighter_floor(self):
        normal = build_weekly_volume_targets(_context(days=4))
        beginner = build_weekly_volume_targets(_beginner_context(days=4))
        normal_back = normal.target_for(LedgerGroup.BACK).min_direct_sets
        beginner_back = beginner.target_for(LedgerGroup.BACK).min_direct_sets
        self.assertLess(beginner_back, normal_back)
        self.assertEqual(beginner_back % 2, 0)
        for target in beginner.targets:
            if target.is_floor_enforced and target.min_direct_sets:
                self.assertGreaterEqual(target.min_direct_sets, 2)

    def test_lower_back_pain_unenforces_hamstrings_and_glutes(self):
        painful = build_weekly_volume_targets(
            _context(days=4, extra={"pain_flags": ["lower_back"]})
        )
        self.assertFalse(painful.target_for(LedgerGroup.HAMSTRINGS).is_floor_enforced)
        self.assertFalse(painful.target_for(LedgerGroup.GLUTES).is_floor_enforced)
        self.assertIn("pain: lower_back", painful.target_for(LedgerGroup.HAMSTRINGS).reason)
        # Unrelated groups keep their floor.
        self.assertTrue(painful.target_for(LedgerGroup.CHEST).is_floor_enforced)

    def test_knee_and_shoulder_pain_unenforce_their_groups(self):
        knee = build_weekly_volume_targets(
            _context(days=4, extra={"pain_flags": ["knee"]})
        )
        self.assertFalse(knee.target_for(LedgerGroup.QUADS).is_floor_enforced)
        shoulder = build_weekly_volume_targets(
            _context(days=4, extra={"pain_flags": ["shoulder"]})
        )
        self.assertFalse(shoulder.target_for(LedgerGroup.CHEST).is_floor_enforced)
        self.assertFalse(shoulder.target_for(LedgerGroup.SIDE_DELTS).is_floor_enforced)

    def test_pain_beats_weak_point_for_enforcement(self):
        targets = build_weekly_volume_targets(
            _context(
                days=4,
                extra={"weak_points": ["hamstrings"], "pain_flags": ["lower_back"]},
            )
        )
        hams = targets.target_for(LedgerGroup.HAMSTRINGS)
        self.assertFalse(hams.is_floor_enforced)
        self.assertGreater(hams.min_direct_sets, 0)

    def test_targets_are_deterministic(self):
        context = _context(days=5, extra={"weak_points": ["hamstrings", "arms"]})
        first = build_weekly_volume_targets(context)
        for _ in range(20):
            self.assertEqual(build_weekly_volume_targets(context), first)


class MeasurementTests(unittest.TestCase):
    def test_reads_exercise_sets_not_a_hardcoded_two(self):
        # seated_leg_curl is a hamstring-primary isolation in the V2 catalog.
        three = measure_weekly_volume(
            _stub_week((("lower_a", "seated_leg_curl", 3),))
        )
        self.assertEqual(three.actual_for(LedgerGroup.HAMSTRINGS).direct_sets, 3)
        five = measure_weekly_volume(
            _stub_week((("lower_a", "seated_leg_curl", 5),))
        )
        self.assertEqual(five.actual_for(LedgerGroup.HAMSTRINGS).direct_sets, 5)

    def test_direct_and_indirect_are_separated(self):
        actual = measure_weekly_volume(
            _stub_week((("lower_a", "seated_leg_curl", 2),))
        )
        hams = actual.actual_for(LedgerGroup.HAMSTRINGS)
        self.assertEqual(hams.direct_sets, 2)
        self.assertEqual(hams.indirect_sets, 0)
        self.assertEqual(hams.exercise_ids, ("seated_leg_curl",))
        self.assertEqual(hams.workout_ids, ("lower_a",))

    def test_unknown_exercise_is_skipped(self):
        actual = measure_weekly_volume(
            _stub_week((("lower_a", "not_a_real_exercise", 2),))
        )
        self.assertTrue(all(g.direct_sets == 0 for g in actual.groups))

    def test_always_reports_all_twelve_groups(self):
        actual = measure_weekly_volume(_stub_week(()))
        self.assertEqual({g.group for g in actual.groups}, set(LEDGER_GROUPS_ORDERED))

    def test_measures_a_real_assembled_week(self):
        from app.services.program_agent_v2_planner_contracts import (
            parse_program_agent_v2_planning_output,
        )

        stack = _stack(days=4)
        planner_input = stack[5]
        decision = parse_program_agent_v2_planning_output(
            _rank1_decision(planner_input)
        )
        assembled = _assemble_from_stack(stack, decision)
        actual = measure_weekly_volume(assembled)
        self.assertEqual(len(actual.groups), 12)
        self.assertGreater(
            sum(g.direct_sets for g in actual.groups), 0
        )


class DeficitTests(unittest.TestCase):
    def _actual(self, **direct: int) -> WeeklyVolumeActual:
        return WeeklyVolumeActual(
            groups=tuple(
                GroupVolumeActual(
                    group=group,
                    direct_sets=direct.get(group.value, 0),
                    indirect_sets=0,
                )
                for group in LEDGER_GROUPS_ORDERED
            )
        )

    def test_enforced_only_skips_unenforced_groups(self):
        targets = _default_targets(4)
        actual = self._actual()
        enforced = compute_volume_deficits(targets, actual, enforced_only=True)
        every = compute_volume_deficits(targets, actual, enforced_only=False)
        self.assertLess(len(enforced), len(every))
        self.assertNotIn(
            LedgerGroup.GLUTES, {d.group for d in enforced}
        )
        self.assertIn(LedgerGroup.GLUTES, {d.group for d in every})

    def test_met_floor_yields_no_deficit(self):
        targets = _default_targets(4)
        actual = self._actual(
            **{
                group.value: targets.target_for(group).min_direct_sets
                for group in LEDGER_GROUPS_ORDERED
            }
        )
        self.assertEqual(compute_volume_deficits(targets, actual), ())

    def test_shortfall_arithmetic(self):
        targets = _default_targets(4)
        actual = self._actual(back=2)
        deficits = {d.group: d for d in compute_volume_deficits(targets, actual)}
        back = deficits[LedgerGroup.BACK]
        self.assertEqual(back.min_direct_sets, 8)
        self.assertEqual(back.actual_direct_sets, 2)
        self.assertEqual(back.shortfall_sets, 6)


class VolumeLedgerFindingTests(unittest.TestCase):
    def _empty_week_context_and_assembled(self):
        context = _context(days=4)
        return context, _stub_week(())

    def test_unenforced_findings_are_info(self):
        context, assembled = self._empty_week_context_and_assembled()
        findings = collect_volume_ledger_findings(
            context=context, assembled=assembled, enforced=False
        )
        self.assertTrue(findings)
        for item in findings:
            self.assertEqual(item.code, QualityFindingCode.WEEKLY_VOLUME_FLOOR_UNMET)
            self.assertEqual(item.severity, QualityFindingSeverity.INFO)
            self.assertEqual(item.category, QualityFindingCategory.MOVEMENT_BALANCE)
            self.assertFalse(item.requires_coach_review)
            self.assertFalse(item.auto_reject)

    def test_enforced_findings_are_hard_failures(self):
        context, assembled = self._empty_week_context_and_assembled()
        findings = collect_volume_ledger_findings(
            context=context, assembled=assembled, enforced=True
        )
        self.assertTrue(findings)
        for item in findings:
            self.assertEqual(item.severity, QualityFindingSeverity.HARD_FAILURE)
            self.assertTrue(item.requires_coach_review)
            self.assertTrue(item.auto_reject)

    def test_flag_does_not_change_which_groups_are_reported(self):
        context, assembled = self._empty_week_context_and_assembled()
        off = collect_volume_ledger_findings(
            context=context, assembled=assembled, enforced=False
        )
        on = collect_volume_ledger_findings(
            context=context, assembled=assembled, enforced=True
        )
        self.assertEqual([f.slot_id for f in off], [f.slot_id for f in on])

    def test_findings_survive_dedupe_with_distinct_identities(self):
        from app.services.program_agent_v2_quality_rules import dedupe_findings

        context, assembled = self._empty_week_context_and_assembled()
        findings = collect_volume_ledger_findings(
            context=context, assembled=assembled, enforced=False
        )
        self.assertEqual(len(dedupe_findings(findings)), len(findings))

    def test_evidence_shape(self):
        context, assembled = self._empty_week_context_and_assembled()
        findings = collect_volume_ledger_findings(
            context=context, assembled=assembled, enforced=False
        )
        first = findings[0]
        self.assertEqual(len(first.evidence), 4)
        self.assertTrue(first.evidence[0].startswith("group:"))
        self.assertTrue(first.evidence[1].startswith("actual:"))
        self.assertTrue(first.evidence[2].startswith("floor:"))
        self.assertTrue(first.evidence[3].startswith("shortfall:"))

    def test_satisfied_week_yields_no_findings(self):
        # A client whose floors are all zero cannot have a deficit.
        context = _context(days=1)
        targets = build_weekly_volume_targets(context)
        assembled = _stub_week(())
        deficits = compute_volume_deficits(
            targets, measure_weekly_volume(assembled), enforced_only=True
        )
        findings = collect_volume_ledger_findings(
            context=context, assembled=assembled, enforced=False
        )
        self.assertEqual(len(findings), len(deficits))


class SkeletonFeasibilityTests(unittest.TestCase):
    def test_max_achievable_is_an_upper_bound_multiple_of_slot_sets(self):
        split = get_split_skeleton("upper_lower_4")
        total = max_achievable_direct_sets(split, LedgerGroup.BACK)
        self.assertEqual(total % 2, 0)
        slots = sum(len(w.slots) for w in split.workouts)
        self.assertLessEqual(total, slots * 2)

    def test_unreachable_group_scores_zero(self):
        # ppl_6 has no core slot before W2 lands.
        split = get_split_skeleton("ppl_6")
        core_roles_present = any(
            role.value in {"core_flexion", "core_anti_extension"}
            for workout in split.workouts
            for slot in workout.slots
            for role in slot.allowed_role_ids
        )
        if core_roles_present:
            self.skipTest("ppl_6 now reaches core roles")
        self.assertEqual(max_achievable_direct_sets(split, LedgerGroup.CORE), 0)

    def test_sets_per_slot_is_configurable(self):
        split = get_split_skeleton("upper_lower_4")
        two = max_achievable_direct_sets(split, LedgerGroup.BACK, sets_per_slot=2)
        three = max_achievable_direct_sets(split, LedgerGroup.BACK, sets_per_slot=3)
        self.assertEqual(three * 2, two * 3)


def _feasibility_params():
    for split in sorted(list_split_skeletons(), key=lambda s: s.split_id.value):
        split_id = split.split_id.value
        marks = (
            (pytest.mark.xfail(strict=True),)
            if split_id in _INFEASIBLE_BEFORE_AUGMENTATION
            else ()
        )
        yield pytest.param(split_id, marks=marks, id=split_id)


@pytest.mark.parametrize("split_id", list(_feasibility_params()))
def test_every_skeleton_is_feasible_for_default_targets(split_id: str):
    split = get_split_skeleton(split_id)
    targets = _default_targets(split.days_per_week)
    issues = validate_skeleton_volume_feasibility(split, targets)
    assert issues == [], "\n".join(issues)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
