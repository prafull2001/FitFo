"""Regression test for the intake-blocking nutrition targets bug.

`_nutrition_fallback` returns a 3-tuple ``(targets, markdown, document)``.
`_compute_targets` used to unpack it into two variables, raising
``ValueError: too many values to unpack (expected 2)``. That surfaced to
coaching clients as "Could not save intake: too many values to unpack
(expected 2)" because submit_intake reads plan delivery (which computes
nutrition targets) before returning.
"""

from __future__ import annotations

import unittest
from unittest import mock

from app.services import coaching_nutrition_service as cns
from app.services import coaching_plan_delivery as cpd


class ComputeTargetsUnpackTests(unittest.TestCase):
    def test_compute_targets_does_not_raise_on_three_tuple_fallback(self):
        client = {"id": "c1", "profile_id": "p1"}
        intake_row = {
            "id": "intake-1",
            "primary_goal": "build_muscle",
            "motivation": "Fill out my shirts",
            "experience_level": "advanced",
            "time_per_session": 60,
            "equipment": ["barbell"],
            "extra": {"goal_detail": "shirts", "training_days": ["Wed", "Thu"]},
        }
        snapshot = {
            "profile": {
                "name": "Test",
                "current_weight_lbs": 180,
                "height_inches": 70,
                "age": 30,
                "sex": "male",
            },
            "intake": {
                "primary_goal": "build_muscle",
                "training_days": ["Wed", "Thu"],
                "time_per_session": 60,
            },
            "activity": {},
            "lifts": [],
            "client_constraints": {},
        }

        with (
            mock.patch.object(cns, "_latest_intake_row", return_value=intake_row),
            mock.patch.object(cpd, "build_context_snapshot", return_value=snapshot),
            mock.patch.object(cns.fitfo_planner, "is_configured", return_value=False),
        ):
            targets = cns._compute_targets("c1", client)

        self.assertIsNotNone(targets)
        assert targets is not None
        self.assertEqual(targets["client_id"], "c1")
        self.assertIsInstance(targets["calories"], int)
        self.assertGreater(targets["calories"], 0)


if __name__ == "__main__":
    unittest.main()
