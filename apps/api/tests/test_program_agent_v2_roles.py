"""Program Agent V2 Step 4 — role definition registry tests."""

from __future__ import annotations

import json
import unittest

from app.services.program_agent_v2_roles import (
    ARM_PRIORITY_ROLES,
    BACK_PRIORITY_ROLES,
    CHEST_PRIORITY_ROLES,
    CORE_ROLES,
    FULL_BODY_OPTIONAL_ROLES,
    GLUTE_PRIORITY_ROLES,
    HAMSTRING_PRIORITY_ROLES,
    LOWER_COMPOUND_ROLES,
    QUAD_PRIORITY_ROLES,
    SHOULDER_PRIORITY_ROLES,
    UPPER_COMPOUND_ROLES,
    ProgramRoleDefinition,
    get_role_definition,
    list_role_definitions,
    validate_program_role_registry,
)
from app.services.program_agent_v2_taxonomy import (
    ACCESSORY_ROLES,
    MOVEMENT_FAMILIES,
    PAIN_TRIGGER_TAGS,
    PRIMARY_COMPOUND_ROLES,
    PROGRAM_ROLE_IDS,
    SECONDARY_COMPOUND_ROLES,
    SMALL_MUSCLE_ROLES,
    CatalogMovementType,
    JacobRepRange,
    ProgramRoleId,
    RoleCategory,
    role_rep_range,
)


class ProgramAgentV2RolesTests(unittest.TestCase):
    def test_exactly_31_program_role_ids(self):
        self.assertEqual(len(ProgramRoleId), 31)
        self.assertEqual(len(PROGRAM_ROLE_IDS), 31)

    def test_every_role_has_exactly_one_definition(self):
        defs = list_role_definitions()
        self.assertEqual(len(defs), 31)
        ids = [d.role_id.value for d in defs]
        self.assertEqual(len(ids), len(set(ids)))
        for role in ProgramRoleId:
            get_role_definition(role)

    def test_no_orphan_definitions(self):
        for definition in list_role_definitions():
            self.assertIn(definition.role_id.value, PROGRAM_ROLE_IDS)

    def test_role_ids_are_snake_case(self):
        for role in ProgramRoleId:
            self.assertRegex(role.value, r"^[a-z][a-z0-9_]*$")

    def test_primary_roles_use_3_6(self):
        for role in PRIMARY_COMPOUND_ROLES:
            self.assertEqual(role_rep_range(role), JacobRepRange.COMPOUND)
            self.assertEqual(get_role_definition(role).rep_range, JacobRepRange.COMPOUND)

    def test_secondary_roles_use_6_8(self):
        for role in SECONDARY_COMPOUND_ROLES:
            self.assertEqual(role_rep_range(role), JacobRepRange.ACCESSORY)
            self.assertEqual(
                get_role_definition(role).rep_range, JacobRepRange.ACCESSORY
            )

    def test_accessory_roles_use_6_8(self):
        for role in ACCESSORY_ROLES:
            self.assertEqual(role_rep_range(role), JacobRepRange.ACCESSORY)
            self.assertEqual(
                get_role_definition(role).rep_range, JacobRepRange.ACCESSORY
            )

    def test_small_muscle_roles_use_6_10(self):
        for role in SMALL_MUSCLE_ROLES:
            self.assertEqual(role_rep_range(role), JacobRepRange.SMALL_MUSCLE)
            self.assertEqual(
                get_role_definition(role).rep_range, JacobRepRange.SMALL_MUSCLE
            )

    def test_primary_secondary_expect_compound(self):
        for role in PRIMARY_COMPOUND_ROLES | SECONDARY_COMPOUND_ROLES:
            definition = get_role_definition(role)
            self.assertEqual(
                definition.catalog_movement_type, CatalogMovementType.COMPOUND
            )

    def test_accessory_small_muscle_expect_isolation(self):
        for role in ACCESSORY_ROLES | SMALL_MUSCLE_ROLES:
            definition = get_role_definition(role)
            self.assertEqual(
                definition.catalog_movement_type, CatalogMovementType.ISOLATION
            )

    def test_order_tiers_match_categories(self):
        for definition in list_role_definitions():
            if definition.category == RoleCategory.PRIMARY_COMPOUND:
                self.assertEqual(definition.order_tier, 1)
            elif definition.category == RoleCategory.SECONDARY_COMPOUND:
                self.assertEqual(definition.order_tier, 2)
            elif definition.category == RoleCategory.ACCESSORY:
                self.assertEqual(definition.order_tier, 3)
            else:
                self.assertEqual(definition.category, RoleCategory.SMALL_MUSCLE)
                self.assertEqual(definition.order_tier, 4)

    def test_pain_tags_are_canonical(self):
        for definition in list_role_definitions():
            for tag in definition.pain_trigger_tags:
                self.assertIn(tag.value, PAIN_TRIGGER_TAGS)

    def test_movement_families_are_canonical(self):
        for definition in list_role_definitions():
            self.assertIn(definition.movement_family.value, MOVEMENT_FAMILIES)
            self.assertNotIn(
                definition.movement_family.value,
                {"arms", "back", "legs", "miscellaneous", "weak_point"},
            )

    def test_role_groups_valid_unique(self):
        groups = {
            "UPPER_COMPOUND_ROLES": UPPER_COMPOUND_ROLES,
            "LOWER_COMPOUND_ROLES": LOWER_COMPOUND_ROLES,
            "CHEST_PRIORITY_ROLES": CHEST_PRIORITY_ROLES,
            "BACK_PRIORITY_ROLES": BACK_PRIORITY_ROLES,
            "SHOULDER_PRIORITY_ROLES": SHOULDER_PRIORITY_ROLES,
            "ARM_PRIORITY_ROLES": ARM_PRIORITY_ROLES,
            "QUAD_PRIORITY_ROLES": QUAD_PRIORITY_ROLES,
            "HAMSTRING_PRIORITY_ROLES": HAMSTRING_PRIORITY_ROLES,
            "GLUTE_PRIORITY_ROLES": GLUTE_PRIORITY_ROLES,
            "CORE_ROLES": CORE_ROLES,
            "FULL_BODY_OPTIONAL_ROLES": FULL_BODY_OPTIONAL_ROLES,
        }
        for name, group in groups.items():
            with self.subTest(group=name):
                self.assertIsInstance(group, tuple)
                values = [r.value for r in group]
                self.assertEqual(len(values), len(set(values)))
                for role in group:
                    self.assertIn(role.value, PROGRAM_ROLE_IDS)

    def test_isolation_roles_omit_compound_pain_triggers(self):
        from app.services.program_agent_v2_taxonomy import PainTriggerTag

        ham = get_role_definition(ProgramRoleId.HAMSTRING_ISOLATION)
        quad = get_role_definition(ProgramRoleId.QUAD_ISOLATION)
        glute = get_role_definition(ProgramRoleId.GLUTE_ISOLATION)
        self.assertNotIn(PainTriggerTag.HIP_HINGING, ham.pain_trigger_tags)
        self.assertNotIn(
            PainTriggerTag.SQUATTING_DEEP_KNEE_BEND, quad.pain_trigger_tags
        )
        self.assertNotIn(PainTriggerTag.HIP_HINGING, glute.pain_trigger_tags)
        self.assertEqual(ham.pain_trigger_tags, ())
        self.assertEqual(quad.pain_trigger_tags, ())
        self.assertEqual(glute.pain_trigger_tags, ())

    def test_lat_isolation_exists(self):
        self.assertEqual(
            ProgramRoleId.LAT_ISOLATION.value, "lat_isolation"
        )
        get_role_definition(ProgramRoleId.LAT_ISOLATION)

    def test_glute_isolation_exists(self):
        self.assertEqual(
            ProgramRoleId.GLUTE_ISOLATION.value, "glute_isolation"
        )
        get_role_definition(ProgramRoleId.GLUTE_ISOLATION)

    def test_registry_validation_clean(self):
        self.assertEqual(validate_program_role_registry(), [])

    def test_definitions_serialize_with_json_dumps(self):
        definition = get_role_definition(ProgramRoleId.PRIMARY_HORIZONTAL_PRESS)
        encoded = json.dumps(definition.model_dump(mode="json"))
        self.assertIn("primary_horizontal_press", encoded)
        self.assertIsInstance(encoded, str)

    def test_callers_cannot_mutate_global_registry(self):
        defs = list_role_definitions()
        with self.assertRaises(TypeError):
            defs[0] = defs[0]  # type: ignore[index]
        definition = get_role_definition(ProgramRoleId.PRIMARY_SQUAT)
        self.assertIsInstance(definition, ProgramRoleDefinition)
        with self.assertRaises(Exception):
            definition.label = "mutated"  # type: ignore[misc]

    def test_unknown_role_lookup_raises(self):
        with self.assertRaises(ValueError):
            get_role_definition("not_a_real_role")
        with self.assertRaises(ValueError):
            role_rep_range("invented_role")


if __name__ == "__main__":
    unittest.main()
