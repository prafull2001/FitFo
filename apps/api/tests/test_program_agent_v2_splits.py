"""Program Agent V2 Step 4 — split skeleton registry tests."""

from __future__ import annotations

import json
import unittest

from pydantic import ValidationError

from app.services.program_agent_v2_roles import ARM_PRIORITY_ROLES, CORE_ROLES
from app.services.program_agent_v2_splits import (
    DEFAULT_SPLIT_BY_DAYS,
    RoleSlotSpec,
    default_split_id_for_days,
    get_split_skeleton,
    list_split_skeletons,
    resolve_split_id,
    validate_catalog_role_coverage,
    validate_split_skeleton_registry,
)
from app.services.program_agent_v2_taxonomy import PROGRAM_ROLE_IDS, ProgramRoleId, SplitId


class ProgramAgentV2SplitsTests(unittest.TestCase):
    def test_exactly_seven_split_skeletons(self):
        self.assertEqual(len(list_split_skeletons()), 7)
        self.assertEqual(len(SplitId), 7)

    def test_default_mapping_days_1_through_6(self):
        self.assertEqual(set(DEFAULT_SPLIT_BY_DAYS.keys()), {1, 2, 3, 4, 5, 6})

    def test_default_splits_match_days_per_week(self):
        for days, split_id in DEFAULT_SPLIT_BY_DAYS.items():
            skeleton = get_split_skeleton(split_id)
            self.assertEqual(skeleton.days_per_week, days)
            self.assertEqual(default_split_id_for_days(days), split_id)

    def test_workout_counts(self):
        expected = {
            SplitId.FULL_BODY_1: 1,
            SplitId.FULL_BODY_AB_2: 2,
            SplitId.UPPER_LOWER_FULL_3: 3,
            SplitId.UPPER_LOWER_4: 4,
            SplitId.PPL_UPPER_LOWER_5: 5,
            SplitId.PPL_6: 6,
            SplitId.ARNOLD_6: 6,
        }
        for split_id, count in expected.items():
            with self.subTest(split_id=split_id.value):
                self.assertEqual(len(get_split_skeleton(split_id).workouts), count)

    def test_workout_ids_unique_within_split(self):
        for skeleton in list_split_skeletons():
            ids = [w.workout_id for w in skeleton.workouts]
            self.assertEqual(len(ids), len(set(ids)), skeleton.split_id.value)

    def test_day_indexes_unique_contiguous_ordered(self):
        for skeleton in list_split_skeletons():
            days = [w.day_index for w in skeleton.workouts]
            self.assertEqual(days, list(range(1, skeleton.days_per_week + 1)))

    def test_slot_ids_and_orders(self):
        for skeleton in list_split_skeletons():
            for workout in skeleton.workouts:
                slot_ids = [s.slot_id for s in workout.slots]
                orders = [s.order for s in workout.slots]
                self.assertEqual(len(slot_ids), len(set(slot_ids)))
                self.assertEqual(orders, list(range(1, len(workout.slots) + 1)))

    def test_required_precede_optional_and_minutes(self):
        for skeleton in list_split_skeletons():
            for workout in skeleton.workouts:
                saw_optional = False
                prev = 0
                for slot in workout.slots:
                    if not slot.required:
                        saw_optional = True
                    else:
                        self.assertFalse(saw_optional)
                        self.assertEqual(slot.min_session_minutes, 15)
                    self.assertGreaterEqual(slot.min_session_minutes, prev)
                    prev = slot.min_session_minutes

    def test_default_role_in_allowed_and_exists(self):
        for skeleton in list_split_skeletons():
            for workout in skeleton.workouts:
                for slot in workout.slots:
                    self.assertIn(slot.default_role_id, slot.allowed_role_ids)
                    for role in slot.allowed_role_ids:
                        self.assertIn(role.value, PROGRAM_ROLE_IDS)

    def test_no_workout_over_seven_slots(self):
        for skeleton in list_split_skeletons():
            for workout in skeleton.workouts:
                self.assertLessEqual(len(workout.slots), 7)

    def test_serialized_skeleton_has_no_exercise_fields(self):
        for skeleton in list_split_skeletons():
            payload = skeleton.model_dump(mode="json")
            blob = json.dumps(payload)
            self.assertNotIn("exercise_id", blob)
            self.assertNotIn("exercise_name", blob)

            def walk(obj):
                if isinstance(obj, dict):
                    self.assertNotIn("exercise_id", obj)
                    self.assertNotIn("exercise_name", obj)
                    self.assertNotIn("exercise", obj)
                    for value in obj.values():
                        walk(value)
                elif isinstance(obj, list):
                    for item in obj:
                        walk(item)

            walk(payload)

    def test_canonical_lookup_and_alias_resolution(self):
        self.assertEqual(
            get_split_skeleton("ppl_upper_lower_5").split_id,
            SplitId.PPL_UPPER_LOWER_5,
        )
        self.assertEqual(resolve_split_id("ppl_ul"), SplitId.PPL_UPPER_LOWER_5)
        self.assertEqual(resolve_split_id("arnold"), SplitId.ARNOLD_6)
        self.assertEqual(resolve_split_id("ppl_6"), SplitId.PPL_6)

    def test_unknown_split_raises(self):
        with self.assertRaises(ValueError):
            get_split_skeleton("not_a_split")
        with self.assertRaises(ValueError):
            resolve_split_id("mystery_split")

    def test_returned_registries_immutable(self):
        skeletons = list_split_skeletons()
        with self.assertRaises(TypeError):
            skeletons[0] = skeletons[0]  # type: ignore[index]
        skeleton = get_split_skeleton(SplitId.FULL_BODY_1)
        with self.assertRaises(Exception):
            skeleton.description = "mutated"  # type: ignore[misc]
        with self.assertRaises(TypeError):
            DEFAULT_SPLIT_BY_DAYS[5] = SplitId.ARNOLD_6  # type: ignore[index]

    def test_split_registry_validation_clean(self):
        self.assertEqual(validate_split_skeleton_registry(), [])

    def test_catalog_cross_check_clean(self):
        issues = validate_catalog_role_coverage()
        self.assertEqual(issues, [], msg="\n".join(issues))

    def test_five_day_push_serializes(self):
        push = get_split_skeleton(SplitId.PPL_UPPER_LOWER_5).workouts[0]
        self.assertEqual(push.name, "Push")
        encoded = json.dumps(push.model_dump(mode="json"))
        self.assertIn("primary_horizontal_press", encoded)
        self.assertNotIn("exercise_id", encoded)

    def test_ppl_push_and_pull_composition(self):
        skeleton = get_split_skeleton(SplitId.PPL_6)
        workouts = {workout.workout_id: workout for workout in skeleton.workouts}

        self.assertEqual(
            [slot.default_role_id for slot in workouts["push_a"].slots],
            [
                ProgramRoleId.PRIMARY_HORIZONTAL_PRESS,
                ProgramRoleId.SECONDARY_VERTICAL_PRESS,
                ProgramRoleId.LATERAL_DELT_ISOLATION,
                ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                ProgramRoleId.CHEST_ISOLATION,
                # Sixth slot added so ppl_6 can reach its rear- and side-delt
                # weekly volume floors, which it could not before.
                ProgramRoleId.REAR_DELT_ISOLATION,
            ],
        )
        self.assertEqual(
            [slot.default_role_id for slot in workouts["push_b"].slots],
            [
                ProgramRoleId.PRIMARY_VERTICAL_PRESS,
                ProgramRoleId.SECONDARY_HORIZONTAL_PRESS,
                ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
                ProgramRoleId.CHEST_ISOLATION,
                ProgramRoleId.REAR_DELT_ISOLATION,
            ],
        )

        back_roles = {
            ProgramRoleId.PRIMARY_HORIZONTAL_PULL,
            ProgramRoleId.PRIMARY_VERTICAL_PULL,
            ProgramRoleId.SECONDARY_HORIZONTAL_PULL,
            ProgramRoleId.SECONDARY_VERTICAL_PULL,
            ProgramRoleId.LAT_ISOLATION,
            ProgramRoleId.TRAP_ISOLATION,
        }
        biceps_roles = {
            ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
            ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
        }
        for workout_id in ("pull_a", "pull_b"):
            roles = [slot.default_role_id for slot in workouts[workout_id].slots]
            self.assertEqual(sum(role in back_roles for role in roles), 3)
            self.assertEqual(sum(role in biceps_roles for role in roles), 2)

        five_day_pull = get_split_skeleton(SplitId.PPL_UPPER_LOWER_5).workouts[1]
        roles = [slot.default_role_id for slot in five_day_pull.slots]
        self.assertEqual(sum(role in back_roles for role in roles), 3)
        self.assertEqual(sum(role in biceps_roles for role in roles), 2)

    def test_split_serialization_is_deterministic(self):
        payloads = [
            json.dumps(
                [s.model_dump(mode="json") for s in list_split_skeletons()],
                sort_keys=True,
            )
            for _ in range(5)
        ]
        self.assertEqual(len(set(payloads)), 1)

    def test_optional_slot_default_is_first_in_allowed(self):
        for skeleton in list_split_skeletons():
            for workout in skeleton.workouts:
                for slot in workout.slots:
                    self.assertEqual(slot.allowed_role_ids[0], slot.default_role_id)

    def test_duplicate_allowed_roles_rejected(self):
        with self.assertRaises(ValidationError):
            RoleSlotSpec(
                slot_id="bad_slot",
                order=1,
                default_role_id=ProgramRoleId.CORE_FLEXION,
                allowed_role_ids=(
                    ProgramRoleId.CORE_FLEXION,
                    ProgramRoleId.CORE_ANTI_EXTENSION,
                    ProgramRoleId.CORE_FLEXION,
                ),
                required=False,
                min_session_minutes=60,
                purpose="Duplicate should fail.",
            )

    def test_priority_group_order_is_stable(self):
        self.assertEqual(
            ARM_PRIORITY_ROLES,
            (
                ProgramRoleId.BICEPS_SUPINATED_ISOLATION,
                ProgramRoleId.BICEPS_NEUTRAL_ISOLATION,
                ProgramRoleId.TRICEPS_PRESSDOWN_ISOLATION,
                ProgramRoleId.TRICEPS_OVERHEAD_ISOLATION,
            ),
        )
        self.assertEqual(
            CORE_ROLES,
            (
                ProgramRoleId.CORE_FLEXION,
                ProgramRoleId.CORE_ANTI_EXTENSION,
            ),
        )


if __name__ == "__main__":
    unittest.main()
