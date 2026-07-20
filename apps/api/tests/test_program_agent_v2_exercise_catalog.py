"""Program Agent V2 Step 3.5B — curated hypertrophy exercise catalog."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from pydantic import ValidationError

from app.data import exercise_catalog as legacy_catalog
from app.services import program_agent_v2_exercise_catalog as v2cat
from app.services import program_agent_v2_taxonomy as tax
from app.services.program_agent_v2_exercise_catalog import ExerciseDefinition
from app.services.program_agent_v2_taxonomy import (
    JacobRepRange,
    role_rep_range,
)

_ROOT = Path(__file__).resolve().parents[1]
_JSON = _ROOT / "app" / "data" / "program_agent_v2_exercises.json"
_AUDIT = (
    Path(__file__).resolve().parent
    / "fixtures"
    / "program_agent_v2_legacy_exercise_audit.json"
)
_LEGACY_FILE = _ROOT / "app" / "data" / "exercise_catalog.py"
_GENERATOR = _ROOT / "scripts" / "_gen_v2_exercise_catalog.py"


def _base_exercise(**overrides) -> dict:
    row = {
        "id": "test_cable_fly",
        "name": "Test Cable Fly",
        "aliases": [],
        "primary_muscles": ["chest"],
        "secondary_muscles": [],
        "movement_family": "chest_fly",
        "compatible_roles": ["chest_isolation"],
        "equipment_options": [["cable"]],
        "movement_type": "isolation",
        "unilateral": False,
        "stability": "high",
        "loadability": "medium",
        "progression_quality": "medium",
        "fatigue_cost": "low",
        "setup_cost": "low",
        "skill_requirement": "low",
        "lengthened_bias": "high",
        "pain_region_tags": ["shoulder"],
        "pain_trigger_tags": ["horizontal_pressing"],
        "quality_tier": "secondary",
        "notes": "",
    }
    row.update(overrides)
    return row


class ProgramAgentV2ExerciseCatalogTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        v2cat.reload_v2_exercise_catalog()

    def test_json_loads_and_metadata_matches(self):
        raw = json.loads(_JSON.read_text(encoding="utf-8"))
        self.assertEqual(raw["exercise_count"], len(raw["exercises"]))
        self.assertEqual(raw["exercise_count"], len(v2cat.list_v2_exercises()))
        self.assertEqual(v2cat.validate_v2_exercise_catalog(), [])

    def test_pain_region_tags_are_canonical(self):
        for ex in v2cat.list_v2_exercises():
            for tag in ex.pain_region_tags:
                self.assertIn(tag.value, tax.PAIN_REGION_TAGS)

    def test_pain_trigger_tags_are_canonical(self):
        for ex in v2cat.list_v2_exercises():
            for tag in ex.pain_trigger_tags:
                self.assertIn(tag.value, tax.PAIN_TRIGGER_TAGS)

    def test_unknown_pain_tags_rejected(self):
        with self.assertRaises(ValidationError):
            ExerciseDefinition.model_validate(
                _base_exercise(pain_region_tags=["deltoid"])
            )
        with self.assertRaises(ValidationError):
            ExerciseDefinition.model_validate(
                _base_exercise(pain_trigger_tags=["benching"])
            )

    def test_horizontal_press_carries_horizontal_pressing(self):
        for ex in v2cat.list_v2_exercises_for_role("primary_horizontal_press"):
            self.assertIn(
                tax.PainTriggerTag.HORIZONTAL_PRESSING, ex.pain_trigger_tags, ex.id
            )

    def test_vertical_press_carries_overhead_pressing(self):
        for ex in v2cat.list_v2_exercises_for_role("primary_vertical_press"):
            self.assertIn(
                tax.PainTriggerTag.OVERHEAD_PRESSING, ex.pain_trigger_tags, ex.id
            )

    def test_pull_roles_carry_pulling(self):
        for role in (
            "primary_horizontal_pull",
            "primary_vertical_pull",
            "secondary_horizontal_pull",
            "secondary_vertical_pull",
        ):
            for ex in v2cat.list_v2_exercises_for_role(role):
                self.assertIn(tax.PainTriggerTag.PULLING, ex.pain_trigger_tags, ex.id)

    def test_squat_roles_carry_squatting_trigger(self):
        for role in ("primary_squat", "secondary_squat", "quad_isolation"):
            for ex in v2cat.list_v2_exercises_for_role(role):
                self.assertIn(
                    tax.PainTriggerTag.SQUATTING_DEEP_KNEE_BEND,
                    ex.pain_trigger_tags,
                    ex.id,
                )

    def test_hinge_roles_carry_hip_hinging(self):
        for role in ("primary_hinge", "secondary_hinge"):
            for ex in v2cat.list_v2_exercises_for_role(role):
                self.assertIn(
                    tax.PainTriggerTag.HIP_HINGING, ex.pain_trigger_tags, ex.id
                )

    def test_curl_extension_roles_carry_curls_or_extensions(self):
        for role in (
            "biceps_supinated_isolation",
            "biceps_neutral_isolation",
            "triceps_pressdown_isolation",
            "triceps_overhead_isolation",
        ):
            for ex in v2cat.list_v2_exercises_for_role(role):
                self.assertIn(
                    tax.PainTriggerTag.CURLS_OR_EXTENSIONS,
                    ex.pain_trigger_tags,
                    ex.id,
                )

    def test_rep_range_comes_from_role(self):
        self.assertEqual(
            role_rep_range("primary_horizontal_press"), JacobRepRange.COMPOUND
        )
        self.assertEqual(
            role_rep_range("secondary_horizontal_press"), JacobRepRange.ACCESSORY
        )
        self.assertEqual(
            role_rep_range("lateral_delt_isolation"), JacobRepRange.SMALL_MUSCLE
        )
        # Exercise objects must not expose a stored default_rep_range.
        sample = v2cat.get_v2_exercise("bb_bench_press")
        self.assertFalse(hasattr(sample, "default_rep_range"))

    def test_dual_role_exercise_rep_ranges_by_role(self):
        ex = v2cat.get_v2_exercise("smith_bench_press")
        roles = {r.value for r in ex.compatible_roles}
        self.assertIn("primary_horizontal_press", roles)
        self.assertIn("secondary_horizontal_press", roles)
        self.assertEqual(
            role_rep_range("primary_horizontal_press"), JacobRepRange.COMPOUND
        )
        self.assertEqual(
            role_rep_range("secondary_horizontal_press"), JacobRepRange.ACCESSORY
        )

    def test_compound_roles_reject_isolation_exercises(self):
        with self.assertRaises(ValidationError):
            ExerciseDefinition.model_validate(
                _base_exercise(
                    id="bad_compound_role",
                    name="Bad Compound Role Fly",
                    compatible_roles=["primary_horizontal_press"],
                    movement_family="chest_fly",
                    movement_type="isolation",
                )
            )

    def test_isolation_roles_reject_compound_exercises(self):
        with self.assertRaises(ValidationError):
            ExerciseDefinition.model_validate(
                _base_exercise(
                    id="bad_iso_role",
                    name="Bad Isolation Bench",
                    compatible_roles=["chest_isolation"],
                    movement_family="horizontal_press",
                    movement_type="compound",
                    equipment_options=[["barbell", "bench"]],
                )
            )

    def test_pullovers_use_lat_isolation(self):
        for eid in ("machine_pullover", "cable_pullover"):
            ex = v2cat.get_v2_exercise(eid)
            self.assertEqual([r.value for r in ex.compatible_roles], ["lat_isolation"])
            self.assertEqual(ex.movement_type, tax.MovementType.ISOLATION)

    def test_cable_kickback_uses_glute_isolation(self):
        ex = v2cat.get_v2_exercise("cable_kickback")
        self.assertEqual([r.value for r in ex.compatible_roles], ["glute_isolation"])

    def test_jm_press_not_triceps_isolation(self):
        ex = v2cat.get_v2_exercise("jm_press")
        roles = {r.value for r in ex.compatible_roles}
        self.assertEqual(roles, {"secondary_horizontal_press"})
        self.assertNotIn("triceps_pressdown_isolation", roles)
        self.assertNotIn("triceps_overhead_isolation", roles)

    def test_equipment_alternatives_use_or_semantics(self):
        cable_only = v2cat.list_v2_exercises_for_equipment(["cable"])
        machine_only = v2cat.list_v2_exercises_for_equipment(["machine"])
        pulldown = v2cat.get_v2_exercise("neutral_grip_pulldown")
        self.assertIn(pulldown, cable_only)
        self.assertIn(pulldown, machine_only)
        # Missing both cable and machine → not available.
        bodyweight_only = {
            e.id for e in v2cat.list_v2_exercises_for_equipment(["bodyweight"])
        }
        self.assertNotIn("neutral_grip_pulldown", bodyweight_only)

    def test_barbell_plus_bench_uses_and_semantics(self):
        bench = v2cat.get_v2_exercise("bb_bench_press")
        opts = [tuple(t.value for t in opt) for opt in bench.equipment_options]
        self.assertEqual(opts, [("barbell", "bench")])
        with_both = {e.id for e in v2cat.list_v2_exercises_for_equipment(["barbell", "bench"])}
        # Intake "barbell" expands like V1 and also unlocks a bench.
        with_bar_intake = {e.id for e in v2cat.list_v2_exercises_for_equipment(["barbell"])}
        self.assertIn("bb_bench_press", with_both)
        self.assertIn("bb_bench_press", with_bar_intake)
        # Raw option matching still requires every token in an option.
        from app.services.program_agent_v2_taxonomy import EquipmentToken

        bar_only = frozenset({EquipmentToken.BARBELL.value})
        both = frozenset(
            {EquipmentToken.BARBELL.value, EquipmentToken.BENCH.value}
        )
        self.assertFalse(
            any(set(t.value for t in opt).issubset(bar_only) for opt in bench.equipment_options)
        )
        self.assertTrue(
            any(set(t.value for t in opt).issubset(both) for opt in bench.equipment_options)
        )

    def test_timed_holds_absent(self):
        ids = {ex.id for ex in v2cat.list_v2_exercises()}
        for banned in v2cat.BANNED_TIMED_HOLD_IDS:
            self.assertNotIn(banned, ids)
        for ex in v2cat.list_v2_exercises():
            self.assertNotIn("plank", v2cat.normalize_name(ex.name))
            self.assertNotIn("pallof", v2cat.normalize_name(ex.name))
            self.assertNotIn("dead bug", v2cat.normalize_name(ex.name))

    def test_no_handstand_push_up(self):
        for ex in v2cat.list_v2_exercises():
            self.assertNotIn("handstand", v2cat.normalize_name(ex.name))

    def test_key_exercises_exist(self):
        for eid in (
            "single_arm_overhead_cable_extension",
            "single_arm_cable_pushdown",
            "bayesian_cable_curl",
            "chest_supported_machine_row",
            "machine_lateral_raise",
            "hack_squat",
            "pendulum_squat",
            "single_leg_leg_extension",
            "machine_glute_kickback",
        ):
            self.assertEqual(v2cat.get_v2_exercise(eid).id, eid)

    def test_shared_taxonomy_used(self):
        self.assertIs(v2cat.JacobRepRange, tax.JacobRepRange)
        self.assertIs(v2cat.role_rep_range, tax.role_rep_range)
        # Contracts import the same enum class.
        from app.services.program_agent_v2_contracts import JacobRepRange as ContractRange

        self.assertIs(ContractRange, tax.JacobRepRange)

    def test_registry_immutable(self):
        before = v2cat.list_v2_exercises()
        first = before[0].id
        mutable = list(before)
        mutable.clear()
        after = v2cat.list_v2_exercises()
        self.assertEqual(after[0].id, first)
        with self.assertRaises(Exception):
            after[0].id = "x"  # type: ignore[misc]

    def test_unknown_id_raises(self):
        with self.assertRaises(KeyError):
            v2cat.get_v2_exercise("not_real")

    def test_role_coverage_requirements(self):
        for role, (min_total, min_non_niche) in tax.ROLE_COVERAGE_REQUIREMENTS.items():
            cands = v2cat.list_v2_exercises_for_role(role)
            non_niche = [
                c for c in cands if c.quality_tier != v2cat.QualityTier.NICHE
            ]
            self.assertGreaterEqual(len(cands), min_total, role)
            self.assertGreaterEqual(len(non_niche), min_non_niche, role)

    def test_legacy_catalog_unchanged(self):
        text = _LEGACY_FILE.read_text(encoding="utf-8")
        self.assertIn('ExerciseEntry("bb_bench_press"', text)
        self.assertIn('ExerciseEntry("push_up"', text)
        legacy = legacy_catalog.get_catalog()
        self.assertEqual(len(legacy), 72)
        self.assertIsNotNone(legacy_catalog.get_by_id("push_up"))

    def test_audit_covers_every_legacy_entry_exactly_once(self):
        audit = json.loads(_AUDIT.read_text(encoding="utf-8"))
        legacy_ids = [e.id for e in legacy_catalog.get_catalog()]
        audit_ids = [row["legacy_id"] for row in audit["entries"]]
        self.assertEqual(sorted(audit_ids), sorted(legacy_ids))
        self.assertEqual(len(set(audit_ids)), 72)

    def test_generator_script_deleted(self):
        self.assertFalse(
            _GENERATOR.exists(),
            "temporary generator must not remain after Step 3.5B cleanup",
        )

    def test_close_grip_smith_not_triceps_isolation(self):
        ex = v2cat.get_v2_exercise("close_grip_smith_press")
        self.assertEqual(
            {r.value for r in ex.compatible_roles}, {"secondary_horizontal_press"}
        )


if __name__ == "__main__":
    unittest.main()
