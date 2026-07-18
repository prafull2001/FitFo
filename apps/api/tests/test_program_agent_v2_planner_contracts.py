"""Program Agent V2 Step 6 — planner decision contract tests."""

from __future__ import annotations

import json
import unittest

from pydantic import ValidationError

from app.services.program_agent_v2_planner_contracts import (
    InitialWeekPlanningBlocked,
    InitialWeekPlanningDecision,
    PlannerSlotAction,
    PlannerSlotDecision,
    PlannerWorkoutDecision,
    format_pydantic_validation_issues,
    initial_week_planning_decision_json_schema,
    parse_initial_week_planning_decision,
    parse_program_agent_v2_planning_output,
    program_agent_v2_planning_output_json_schema,
)
from app.services.program_agent_v2_taxonomy import ProgramRoleId, SplitId


def _slot(
    *,
    slot_id: str = "fb_primary_squat",
    action: str = "include",
    role: str | None = "primary_squat",
    exercise: str | None = "hack_squat",
    reason: str = "Strong candidate for the role.",
) -> dict:
    return {
        "slot_id": slot_id,
        "action": action,
        "selected_role_id": role,
        "selected_exercise_id": exercise,
        "selection_reason": reason,
    }


def _valid_planned() -> dict:
    return {
        "schema_version": "program_agent_v2_plan_decision_v1",
        "mode": "initial_week",
        "status": "planned",
        "split_id": "full_body_1",
        "program_name": "Week 1 Full Body",
        "planning_summary": "One full-body session with required compounds.",
        "workouts": [
            {
                "workout_id": "full_body",
                "day_index": 1,
                "preferred_weekday": "wed",
                "slots": [
                    _slot(),
                    _slot(
                        slot_id="fb_primary_horizontal_press",
                        role="primary_horizontal_press",
                        exercise="machine_chest_press",
                    ),
                    _slot(
                        slot_id="fb_primary_vertical_pull",
                        role="primary_vertical_pull",
                        exercise="neutral_grip_pulldown",
                    ),
                    _slot(
                        slot_id="fb_secondary_hinge",
                        role="secondary_hinge",
                        exercise="romanian_deadlift",
                    ),
                ],
            }
        ],
        "assumptions": ["Client can train Wednesday."],
        "warnings": [],
    }


class ProgramAgentV2PlannerContractsTests(unittest.TestCase):
    def test_valid_planned_output_parses(self):
        parsed = parse_program_agent_v2_planning_output(_valid_planned())
        self.assertIsInstance(parsed, InitialWeekPlanningDecision)
        self.assertEqual(parsed.status, "planned")
        self.assertEqual(parsed.split_id, SplitId.FULL_BODY_1)

    def test_valid_blocked_output_parses(self):
        parsed = parse_program_agent_v2_planning_output(
            {
                "schema_version": "program_agent_v2_plan_decision_v1",
                "mode": "initial_week",
                "status": "blocked",
                "block_reasons": ["missing: equipment"],
                "missing_fields": ["equipment"],
                "conflicts": [],
            }
        )
        self.assertIsInstance(parsed, InitialWeekPlanningBlocked)

    def test_extra_fields_rejected(self):
        payload = _valid_planned()
        payload["future_weeks"] = 3
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_planning_output(payload)

    def test_included_slot_requires_role(self):
        with self.assertRaises(ValidationError):
            PlannerSlotDecision(
                slot_id="fb_primary_squat",
                action=PlannerSlotAction.INCLUDE,
                selected_role_id=None,
                selected_exercise_id="hack_squat",
                selection_reason="missing role",
            )

    def test_included_slot_requires_exercise(self):
        with self.assertRaises(ValidationError):
            PlannerSlotDecision(
                slot_id="fb_primary_squat",
                action=PlannerSlotAction.INCLUDE,
                selected_role_id=ProgramRoleId.PRIMARY_SQUAT,
                selected_exercise_id=None,
                selection_reason="missing exercise",
            )

    def test_omitted_slot_forbids_role(self):
        with self.assertRaises(ValidationError):
            PlannerSlotDecision(
                slot_id="fb_optional_priority",
                action=PlannerSlotAction.OMIT,
                selected_role_id=ProgramRoleId.CHEST_ISOLATION,
                selected_exercise_id=None,
                selection_reason="omit",
            )

    def test_omitted_slot_forbids_exercise(self):
        with self.assertRaises(ValidationError):
            PlannerSlotDecision(
                slot_id="fb_optional_priority",
                action=PlannerSlotAction.OMIT,
                selected_role_id=None,
                selected_exercise_id="cable_fly",
                selection_reason="omit",
            )

    def test_duplicate_slot_ids_rejected(self):
        with self.assertRaises(ValidationError):
            PlannerWorkoutDecision(
                workout_id="full_body",
                day_index=1,
                preferred_weekday="wed",
                slots=(
                    PlannerSlotDecision(
                        slot_id="fb_primary_squat",
                        action=PlannerSlotAction.INCLUDE,
                        selected_role_id=ProgramRoleId.PRIMARY_SQUAT,
                        selected_exercise_id="hack_squat",
                        selection_reason="a",
                    ),
                    PlannerSlotDecision(
                        slot_id="fb_primary_squat",
                        action=PlannerSlotAction.INCLUDE,
                        selected_role_id=ProgramRoleId.PRIMARY_SQUAT,
                        selected_exercise_id="hack_squat",
                        selection_reason="b",
                    ),
                ),
            )

    def test_non_string_assumptions_rejected(self):
        payload = _valid_planned()
        payload["assumptions"] = [1, True]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_planning_output(payload)

    def test_non_string_warnings_rejected(self):
        payload = _valid_planned()
        payload["warnings"] = [{"x": 1}]
        with self.assertRaises(ValidationError):
            parse_program_agent_v2_planning_output(payload)

    def test_json_schema_serializes(self):
        schema = program_agent_v2_planning_output_json_schema()
        dumped = json.dumps(schema)
        self.assertIn("program_agent_v2_plan_decision_v1", dumped)

    def test_model_dump_serializes(self):
        parsed = parse_program_agent_v2_planning_output(_valid_planned())
        dumped = parsed.model_dump(mode="json")
        json.dumps(dumped)
        self.assertEqual(dumped["status"], "planned")

    def test_decision_only_schema_serializes(self):
        schema = initial_week_planning_decision_json_schema()
        dumped = json.dumps(schema)
        self.assertIn("planned", dumped)
        self.assertNotIn('"blocked"', dumped)

    def test_format_pydantic_validation_issues(self):
        with self.assertRaises(ValidationError) as ctx:
            parse_initial_week_planning_decision({"status": "planned"})
        issues = format_pydantic_validation_issues(ctx.exception)
        self.assertTrue(any(i.startswith("missing field:") for i in issues))

        payload = _valid_planned()
        payload["sets"] = 2
        with self.assertRaises(ValidationError) as ctx:
            parse_initial_week_planning_decision(payload)
        issues = format_pydantic_validation_issues(ctx.exception)
        self.assertIn("extra field: sets", issues)


if __name__ == "__main__":
    unittest.main()
