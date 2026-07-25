from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.community_programming.repository import (
    InMemoryCommunityProgrammingRepository,
)
from app.community_programming.service import CommunityProgrammingService
from app.routers import community_programming as community_router


class CommunityProgrammingRouteFlowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.user_id = "00000000-0000-0000-0000-000000000030"
        self.repository = InMemoryCommunityProgrammingRepository()
        self.service = CommunityProgrammingService(self.repository)
        app = FastAPI()
        app.include_router(community_router.router)
        app.dependency_overrides[
            community_router.require_community_profile
        ] = lambda: self.user_id
        self.service_patch = patch.object(
            community_router, "_service", return_value=self.service
        )
        self.capture_patch = patch.object(
            community_router.posthog_server, "capture", return_value=None
        )
        self.service_patch.start()
        self.capture_patch.start()
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self.capture_patch.stop()
        self.service_patch.stop()

    def test_intake_assignment_workout_and_progression_over_http(self) -> None:
        intake_response = self.client.post(
            "/community-programming/intake",
            json={
                "training_days_per_week": 2,
                "preferred_training_days": ["tuesday", "saturday"],
                "goal": "build_muscle",
                "experience_level": "beginner",
                "equipment_level": "full_gym",
                "has_movement_restrictions": False,
                "pain_regions": [],
            },
        )
        self.assertEqual(intake_response.status_code, 200)
        self.assertEqual(intake_response.json()["match"]["split_code"], "FB_FB")

        assign_response = self.client.post("/community-programming/assign")
        self.assertEqual(assign_response.status_code, 201)
        program = assign_response.json()["program"]
        self.assertEqual(program["source_type"], "community_30_template")
        self.assertEqual(len(program["days"]), 2)

        next_response = self.client.get("/community-programming/workouts/next")
        self.assertEqual(next_response.status_code, 200)
        next_workout = next_response.json()
        first_day = next_workout["workout"]
        exercise_logs = [
            {
                "exercise_assignment_id": exercise["id"],
                "completed_weight": 100,
                "set_1_reps": exercise["max_reps"],
                "set_2_reps": exercise["max_reps"],
                "pain_reported": False,
            }
            for exercise in first_day["exercises"]
            if not exercise["disabled"]
        ]

        completion_response = self.client.post(
            (
                "/community-programming/workouts/"
                f"{next_workout['workout_id']}/complete"
            ),
            json={
                "program_id": next_workout["program_id"],
                "day_index": first_day["day_index"],
                "exercises": exercise_logs,
            },
        )
        self.assertEqual(completion_response.status_code, 200)
        completion = completion_response.json()
        self.assertEqual(completion["program"]["completed_sessions"], 1)
        self.assertTrue(
            all(
                result["action"] == "increase_weight"
                for result in completion["progression_results"]
            )
        )
        self.assertEqual(
            completion["program"]["next_workout"]["day_name"],
            "Full Body B",
        )

        replay_response = self.client.post(
            (
                "/community-programming/workouts/"
                f"{next_workout['workout_id']}/complete"
            ),
            json={
                "program_id": next_workout["program_id"],
                "day_index": first_day["day_index"],
                "exercises": exercise_logs,
            },
        )
        self.assertEqual(replay_response.status_code, 400)
        self.assertEqual(
            replay_response.json()["detail"],
            "workout_not_next_in_sequence",
        )

        adjustments_response = self.client.get(
            "/community-programming/adjustments"
        )
        self.assertEqual(adjustments_response.status_code, 200)
        self.assertEqual(
            len(adjustments_response.json()["adjustments"]),
            len(exercise_logs),
        )


if __name__ == "__main__":
    unittest.main()
