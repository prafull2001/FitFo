from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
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
        self.email_patch = patch.object(
            community_router,
            "send_community_change_request_email",
            return_value=None,
        )
        self.profile_patch = patch.object(
            community_router.supabase_db,
            "get_profile_by_id",
            return_value={
                "id": self.user_id,
                "full_name": "Community Member",
                "username": "member",
                "email": "member@example.com",
                "phone": "+15555550123",
            },
        )
        self.upload_patch = patch.object(
            community_router.supabase_db,
            "upload_community_change_request_photo_bytes",
            return_value="https://cdn.example.com/change-photo.jpg",
        )
        self.service_patch.start()
        self.capture_patch.start()
        self.email_patch.start()
        self.profile_patch.start()
        self.upload_mock = self.upload_patch.start()
        self.client = TestClient(app)

    def tearDown(self) -> None:
        self.capture_patch.stop()
        self.email_patch.stop()
        self.profile_patch.stop()
        self.upload_patch.stop()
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

    def test_missing_community_table_returns_actionable_migration_error(self) -> None:
        missing_table_error = RuntimeError(
            "{'code': 'PGRST205', 'message': "
            "\"Could not find the table 'public.community_programming_intakes' "
            "in the schema cache\"}"
        )

        with self.assertRaises(HTTPException) as raised:
            community_router._raise_domain_error(missing_table_error)

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn(
            "apps/api/sql/204_community_programming.sql",
            str(raised.exception.detail),
        )
        self.assertIn(
            "community_programming_intakes",
            str(raised.exception.detail),
        )

    def test_missing_change_request_table_points_to_205_migration(self) -> None:
        missing_table_error = RuntimeError(
            "{'code': 'PGRST205', 'message': "
            "\"Could not find the table "
            "'public.community_program_change_requests' "
            "in the schema cache\"}"
        )

        with self.assertRaises(HTTPException) as raised:
            community_router._raise_domain_error(missing_table_error)

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn(
            "apps/api/sql/205_community_program_change_requests.sql",
            str(raised.exception.detail),
        )

    def test_member_can_email_one_change_request_per_24_hours(self) -> None:
        self.client.post(
            "/community-programming/intake",
            json={
                "training_days_per_week": 3,
                "preferred_training_days": ["monday", "wednesday", "friday"],
                "goal": "build_muscle",
                "experience_level": "experienced",
                "equipment_level": "full_gym",
                "has_movement_restrictions": False,
                "pain_regions": [],
            },
        )
        self.client.post("/community-programming/assign")

        initial_status = self.client.get(
            "/community-programming/change-requests/status"
        )
        self.assertEqual(initial_status.status_code, 200)
        self.assertTrue(initial_status.json()["can_request"])

        submitted = self.client.post(
            "/community-programming/change-requests",
            data={
                "message": (
                    "Please replace bench press and add more upper-back work."
                )
            },
        )
        self.assertEqual(submitted.status_code, 201)
        self.assertTrue(submitted.json()["ok"])
        self.assertEqual(len(self.repository.change_requests), 1)
        self.assertEqual(
            self.repository.change_requests[0]["email_status"], "sent"
        )
        self.assertEqual(
            self.repository.change_requests[0]["program_snapshot"][
                "split_code"
            ],
            "UL_FB",
        )

        repeated = self.client.post(
            "/community-programming/change-requests",
            data={"message": "Please make one more program change today."},
        )
        self.assertEqual(repeated.status_code, 429)
        self.assertIn("every 24 hours", repeated.json()["detail"])

    def test_change_request_accepts_optional_photos(self) -> None:
        self.client.post(
            "/community-programming/intake",
            json={
                "training_days_per_week": 2,
                "preferred_training_days": ["tuesday", "saturday"],
                "goal": "general_fitness",
                "experience_level": "beginner",
                "equipment_level": "dumbbells_bench",
                "has_movement_restrictions": False,
                "pain_regions": [],
            },
        )
        self.client.post("/community-programming/assign")

        response = self.client.post(
            "/community-programming/change-requests",
            data={"message": "Please use the attached setup for reference."},
            files=[
                (
                    "photos",
                    (
                        "setup.jpg",
                        b"\xff\xd8\xff" + b"\x00" * 20,
                        "image/jpeg",
                    ),
                )
            ],
        )

        self.assertEqual(response.status_code, 201)
        self.upload_mock.assert_called_once()
        self.assertEqual(
            self.repository.change_requests[0]["photo_urls"],
            ["https://cdn.example.com/change-photo.jpg"],
        )


if __name__ == "__main__":
    unittest.main()
