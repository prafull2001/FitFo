"""Program Agent V2 — deficit-filling skeleton augmentation tests."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

from app.services.program_agent_v2 import load_golden_clients
from app.services.program_agent_v2_candidates import build_split_candidate_bundle
from app.services.program_agent_v2_context import build_program_agent_v2_context
from app.services.program_agent_v2_skeleton_builder import (
    GROUP_FILLER_ROLES,
    augmented_skeleton_for_context,
    build_augmented_skeleton,
)
from app.services.program_agent_v2_splits import (
    MAX_SLOTS_PER_WORKOUT,
    SplitSkeleton,
    get_split_skeleton,
    list_split_skeletons,
)
from app.services.program_agent_v2_taxonomy import ProgramRoleId
from app.services.program_agent_v2_volume_ledger import (
    LEDGER_GROUPS_ORDERED,
    LedgerGroup,
    build_weekly_volume_targets,
    max_achievable_direct_sets,
    validate_skeleton_volume_feasibility,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_program_agent_v2_assembler import _snapshot  # noqa: E402


def _context(**kwargs):
    return build_program_agent_v2_context(_snapshot(**kwargs))


_EQUIPMENT_ALIASES = {"full_gym": "full_commercial_gym"}


def _golden_context(client):
    """Build a ProgramAgentV2Context from a Step 1 golden client."""
    raw = client.context
    snapshot = _snapshot(
        days=int(raw.get("days_per_week") or 3),
        training_days=[str(d)[:3].lower() for d in raw.get("available_days") or []],
        session_minutes=raw.get("session_minutes") or 60,
        extra={
            "weak_points": list(raw.get("weak_points") or []),
            "pain_flags": list(raw.get("injuries") or []),
        },
    )
    intake = snapshot["intake"]
    intake["primary_goal"] = raw.get("goal") or "build_muscle"
    intake["equipment"] = [
        _EQUIPMENT_ALIASES.get(str(e), str(e)) for e in raw.get("equipment") or []
    ] or ["full_commercial_gym"]
    intake["avoid_exercises"] = list(raw.get("avoid_exercises") or [])
    intake["preferred_exercises"] = list(raw.get("preferred_exercises") or [])
    return build_program_agent_v2_context(snapshot)


def _roles_in(split: SplitSkeleton) -> set[ProgramRoleId]:
    return {
        role
        for workout in split.workouts
        for slot in workout.slots
        for role in slot.allowed_role_ids
    }


class FillerRoleTableTests(unittest.TestCase):
    def test_every_ledger_group_has_filler_roles(self):
        self.assertEqual(set(GROUP_FILLER_ROLES), set(LEDGER_GROUPS_ORDERED))
        for group, roles in GROUP_FILLER_ROLES.items():
            self.assertTrue(roles, f"{group.value} has no filler roles")

    def test_dead_hip_roles_are_reachable_as_glute_fillers(self):
        glute_fillers = GROUP_FILLER_ROLES[LedgerGroup.GLUTES]
        self.assertIn(ProgramRoleId.HIP_ABDUCTION_ISOLATION, glute_fillers)
        self.assertIn(ProgramRoleId.HIP_ADDUCTION_ISOLATION, glute_fillers)

    def test_dead_hip_roles_are_reachable_from_some_static_skeleton(self):
        reachable: set[ProgramRoleId] = set()
        for split in list_split_skeletons():
            reachable |= _roles_in(split)
        self.assertIn(ProgramRoleId.HIP_ABDUCTION_ISOLATION, reachable)
        self.assertIn(ProgramRoleId.HIP_ADDUCTION_ISOLATION, reachable)


class AugmentationBehaviourTests(unittest.TestCase):
    def test_no_deficit_returns_base_unchanged(self):
        # full_body_1's floors are low enough that its seven default roles
        # already deliver them, so augmentation must be a strict no-op.
        context = _context(days=1)
        base = get_split_skeleton("full_body_1")
        split, reasons = augmented_skeleton_for_context(context, base)
        self.assertIs(split, base)
        self.assertEqual(reasons, ())

    def test_two_day_hamstring_weak_point_gets_hamstring_work(self):
        context = _context(days=2, extra={"weak_points": ["hamstrings"]})
        base = get_split_skeleton("full_body_ab_2")
        targets = build_weekly_volume_targets(context)
        split, reasons = build_augmented_skeleton(context, base, targets)

        hams = targets.target_for(LedgerGroup.HAMSTRINGS)
        self.assertTrue(hams.is_floor_enforced)
        self.assertGreaterEqual(
            max_achievable_direct_sets(split, LedgerGroup.HAMSTRINGS),
            hams.min_direct_sets,
        )
        # Either the backbone already reached it, or a hamstring slot was added.
        hamstring_capable = any(
            role
            in {
                ProgramRoleId.HAMSTRING_ISOLATION,
                ProgramRoleId.SECONDARY_HINGE,
                ProgramRoleId.PRIMARY_HINGE,
            }
            for role in _roles_in(split)
        )
        self.assertTrue(hamstring_capable)
        if split is not base:
            self.assertTrue(reasons)

    def test_six_day_ppl_reaches_rear_delt_and_core(self):
        split = get_split_skeleton("ppl_6")
        # Rear delts: floor is 4 direct sets at six days.
        self.assertGreaterEqual(
            max_achievable_direct_sets(split, LedgerGroup.REAR_DELTS), 4
        )
        core_slots = [
            slot
            for workout in split.workouts
            for slot in workout.slots
            if any(
                role
                in {ProgramRoleId.CORE_FLEXION, ProgramRoleId.CORE_ANTI_EXTENSION}
                for role in slot.allowed_role_ids
            )
        ]
        self.assertGreaterEqual(len(core_slots), 1)

    def test_pain_limited_required_slots_become_reviewable_optional_slots(self):
        context = _context(
            days=6,
            extra={
                "pain_flags": ["shoulder", "lower_back", "knee"],
                "pain_triggers": {
                    "shoulder": [
                        "curls_or_extensions",
                        "horizontal_pressing",
                    ],
                    "lower_back": [
                        "squatting_deep_knee_bend",
                        "hip_hinging",
                    ],
                    "knee": [
                        "lunging",
                        "squatting_deep_knee_bend",
                    ],
                },
                "avoid_exercises": ["barbell_squat"],
            },
        )
        split, reasons = augmented_skeleton_for_context(
            context,
            get_split_skeleton("ppl_6"),
        )

        pain_limited = [
            slot
            for workout in split.workouts
            for slot in workout.slots
            if slot.purpose.startswith("Pain-limited coach substitution required.")
        ]
        self.assertTrue(pain_limited)
        self.assertTrue(all(not slot.required for slot in pain_limited))
        self.assertTrue(
            any("push_a_primary_horizontal_press" in reason for reason in reasons)
        )
        # Region-scoped filtering keeps elbow-tagged arm work mandatory.
        pushdown = next(
            slot
            for workout in split.workouts
            for slot in workout.slots
            if slot.slot_id == "push_a_triceps_pressdown"
        )
        self.assertTrue(pushdown.required)

        bundle = build_split_candidate_bundle(context, split)
        self.assertEqual(bundle.status, "needs_review")
        self.assertEqual(bundle.blocked_reasons, ())

    def test_weak_point_actually_appends_a_filler_slot(self):
        """The augmentation path must really fire, not just no-op everywhere.

        Needs a long session: at 60 minutes the slot budget is 7 and both
        full-body workouts are already full, so there is nowhere to append.
        """
        context = _context(
            days=2, session_minutes=120, extra={"weak_points": ["rear_delts"]}
        )
        base = get_split_skeleton("full_body_ab_2")
        targets = build_weekly_volume_targets(context)
        split, reasons = build_augmented_skeleton(context, base, targets)

        base_slots = sum(len(w.slots) for w in base.workouts)
        new_slots = sum(len(w.slots) for w in split.workouts)
        self.assertGreater(new_slots, base_slots)
        self.assertTrue(
            any("rear_delt_isolation" in r for r in reasons), reasons
        )
        self.assertIn(ProgramRoleId.REAR_DELT_ISOLATION, _roles_in(split))
        self.assertGreaterEqual(
            max_achievable_direct_sets(split, LedgerGroup.REAR_DELTS),
            targets.target_for(LedgerGroup.REAR_DELTS).min_direct_sets,
        )

    def test_additions_spread_across_days_instead_of_stacking(self):
        context = _context(days=6, extra={"weak_points": ["shoulders", "arms"]})
        base = get_split_skeleton("ppl_6")
        targets = build_weekly_volume_targets(context)
        split, reasons = build_augmented_skeleton(context, base, targets)

        added_per_workout = [
            len(new.slots) - len(old.slots)
            for new, old in zip(split.workouts, base.workouts, strict=True)
        ]
        self.assertGreater(sum(added_per_workout), 0)
        # Host selection prefers the workout with the fewest slots, so no single
        # day absorbs every addition when more than one is made.
        if sum(added_per_workout) > 1:
            self.assertLess(max(added_per_workout), sum(added_per_workout))

    def test_augmentation_is_deterministic_over_many_runs(self):
        context = _context(
            days=2, extra={"weak_points": ["hamstrings", "rear_delts", "calves"]}
        )
        base = get_split_skeleton("full_body_ab_2")
        targets = build_weekly_volume_targets(context)
        first_split, first_reasons = build_augmented_skeleton(context, base, targets)
        first_dump = first_split.model_dump(mode="json")
        for _ in range(100):
            split, reasons = build_augmented_skeleton(context, base, targets)
            self.assertEqual(split.model_dump(mode="json"), first_dump)
            self.assertEqual(reasons, first_reasons)

    def test_appended_slots_are_optional_and_ordered(self):
        context = _context(
            days=2,
            extra={"weak_points": ["rear_delts", "traps", "calves", "hamstrings"]},
        )
        base = get_split_skeleton("full_body_ab_2")
        targets = build_weekly_volume_targets(context)
        split, _ = build_augmented_skeleton(context, base, targets)
        for workout, base_workout in zip(split.workouts, base.workouts, strict=True):
            self.assertLessEqual(len(workout.slots), MAX_SLOTS_PER_WORKOUT)
            for slot in workout.slots[len(base_workout.slots) :]:
                self.assertFalse(slot.required)
                self.assertIn("Volume floor", slot.purpose)

    def test_empty_catalog_returns_base_with_a_reason_and_no_exception(self):
        import app.services.program_agent_v2_skeleton_builder as builder

        context = _context(days=2, extra={"weak_points": ["rear_delts"]})
        base = get_split_skeleton("full_body_ab_2")
        targets = build_weekly_volume_targets(context)

        original = builder.list_v2_exercises_for_role
        builder.list_v2_exercises_for_role = lambda role: ()
        try:
            split, reasons = build_augmented_skeleton(context, base, targets)
        finally:
            builder.list_v2_exercises_for_role = original

        self.assertIs(split, base)
        self.assertTrue(reasons)
        self.assertTrue(any("no available filler role" in r for r in reasons))

    def test_raising_catalog_degrades_to_base_without_propagating(self):
        import app.services.program_agent_v2_skeleton_builder as builder

        context = _context(days=2, extra={"weak_points": ["rear_delts"]})
        base = get_split_skeleton("full_body_ab_2")
        targets = build_weekly_volume_targets(context)

        def _boom(role):
            raise RuntimeError("catalog exploded")

        original = builder.list_v2_exercises_for_role
        builder.list_v2_exercises_for_role = _boom
        try:
            split, reasons = build_augmented_skeleton(context, base, targets)
        finally:
            builder.list_v2_exercises_for_role = original

        self.assertIs(split, base)
        self.assertTrue(any("augmentation skipped" in r for r in reasons))


class AugmentationPropertyTests(unittest.TestCase):
    def test_never_produces_an_invalid_skeleton_for_any_golden_client(self):
        """All 7 splits x all 14 golden clients must revalidate cleanly."""
        splits = list(list_split_skeletons())
        clients = list(load_golden_clients())
        self.assertEqual(len(splits), 7)
        self.assertEqual(len(clients), 14)

        for client in clients:
            context = _golden_context(client)
            targets = build_weekly_volume_targets(context)
            for base in splits:
                with self.subTest(client=client.id, split=base.split_id.value):
                    split, _ = build_augmented_skeleton(context, base, targets)
                    # Round-tripping through the validators is the safety net.
                    SplitSkeleton.model_validate(split.model_dump())
                    self.assertEqual(split.split_id, base.split_id)
                    self.assertEqual(
                        len(split.workouts), len(base.workouts)
                    )
                    for workout, base_workout in zip(
                        split.workouts, base.workouts, strict=True
                    ):
                        self.assertLessEqual(
                            len(workout.slots), MAX_SLOTS_PER_WORKOUT
                        )
                        self.assertGreaterEqual(
                            len(workout.slots), len(base_workout.slots)
                        )

    def test_augmentation_closes_enforced_deficits_where_it_can(self):
        for client in load_golden_clients():
            context = _golden_context(client)
            targets = build_weekly_volume_targets(context)
            for base in list_split_skeletons():
                with self.subTest(client=client.id, split=base.split_id.value):
                    split, reasons = build_augmented_skeleton(
                        context, base, targets
                    )
                    remaining = [
                        group
                        for group in LEDGER_GROUPS_ORDERED
                        if targets.target_for(group).is_floor_enforced
                        and max_achievable_direct_sets(split, group)
                        < targets.target_for(group).min_direct_sets
                    ]
                    # Anything left unmet must be explained, never silent.
                    if remaining:
                        self.assertTrue(
                            reasons,
                            f"unmet {[g.value for g in remaining]} with no reason",
                        )


class StaticSkeletonFeasibilityTests(unittest.TestCase):
    def test_every_static_skeleton_meets_its_own_default_floors(self):
        for split in list_split_skeletons():
            with self.subTest(split=split.split_id.value):
                context = _context(days=split.days_per_week)
                targets = build_weekly_volume_targets(context)
                self.assertEqual(
                    validate_skeleton_volume_feasibility(split, targets), []
                )


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
