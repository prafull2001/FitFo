"""Tests for scheduled challenge starts (visible upcoming windows).

Covers the two halves of the feature:
- creating a friend/social challenge with a future start_at → pending status,
  honored start, validation of bad windows;
- official public challenges rotating onto the weekly wave calendar
  (next Monday 00:00 UTC) as `pending` instead of instantly restarting.
"""

from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import challenges as challenges_router
from app.routers.deps import require_profile_id
from app.services import public_challenges


NOW = datetime(2026, 7, 29, 15, 0, tzinfo=timezone.utc)  # a Wednesday


class NextWaveStartTests(unittest.TestCase):
    def test_midweek_rolls_to_next_monday(self) -> None:
        start = public_challenges.next_wave_start(NOW)
        self.assertEqual(start.weekday(), 0)
        self.assertEqual(start.isoformat(), "2026-08-03T00:00:00+00:00")

    def test_monday_uses_today(self) -> None:
        monday_noon = datetime(2026, 8, 3, 12, 0, tzinfo=timezone.utc)
        start = public_challenges.next_wave_start(monday_noon)
        self.assertEqual(start.isoformat(), "2026-08-03T00:00:00+00:00")


class RotateIfLapsedTests(unittest.TestCase):
    def _official(self, **overrides) -> dict:
        row = {
            "id": "ch-1",
            "is_official": True,
            "status": "completed",
            "start_at": "2026-06-01T00:00:00+00:00",
            "end_at": "2026-07-01T00:00:00+00:00",
        }
        row.update(overrides)
        return row

    @patch.object(public_challenges, "_reset_participant_baselines")
    @patch.object(public_challenges.supabase_db, "create_challenge_event")
    @patch.object(public_challenges.supabase_db, "update_challenge")
    @patch.object(public_challenges, "_now", return_value=NOW)
    def test_lapsed_official_rotates_to_pending_monday_wave(
        self, _now, update_challenge, _event, _reset
    ) -> None:
        update_challenge.side_effect = lambda cid, patch_dict: {
            **self._official(),
            **patch_dict,
        }

        rotated = public_challenges._rotate_if_lapsed(self._official())

        patch_dict = update_challenge.call_args.args[1]
        self.assertEqual(patch_dict["status"], "pending")
        self.assertEqual(patch_dict["start_at"], "2026-08-03T00:00:00+00:00")
        self.assertEqual(
            patch_dict["end_at"],
            (
                datetime(2026, 8, 3, tzinfo=timezone.utc)
                + timedelta(days=public_challenges._ROTATION_DAYS)
            ).isoformat(),
        )
        self.assertEqual(rotated["status"], "pending")

    @patch.object(public_challenges, "_reset_participant_baselines")
    @patch.object(public_challenges.supabase_db, "create_challenge_event")
    @patch.object(public_challenges.supabase_db, "update_challenge")
    @patch.object(
        public_challenges,
        "_now",
        return_value=datetime(2026, 8, 3, 12, 0, tzinfo=timezone.utc),
    )
    def test_rotation_on_a_monday_goes_straight_to_active(
        self, _now, update_challenge, _event, _reset
    ) -> None:
        update_challenge.side_effect = lambda cid, patch_dict: {
            **self._official(),
            **patch_dict,
        }

        public_challenges._rotate_if_lapsed(self._official())

        patch_dict = update_challenge.call_args.args[1]
        self.assertEqual(patch_dict["status"], "active")

    def test_member_created_challenges_never_rotate(self) -> None:
        row = self._official(is_official=False)
        self.assertIs(public_challenges._rotate_if_lapsed(row), row)

    def test_still_running_official_untouched(self) -> None:
        row = self._official(status="active")
        self.assertIs(public_challenges._rotate_if_lapsed(row), row)


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(challenges_router.router)
    app.dependency_overrides[require_profile_id] = lambda: "host-1"
    return TestClient(app)


class CreateScheduledChallengeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.created_payloads = []

        def _fake_create(payload):
            self.created_payloads.append(payload)
            return {**payload, "id": "ch-new"}

        self._patches = [
            patch.object(
                challenges_router.freemium_limits, "assert_can_create_challenge"
            ),
            patch.object(
                challenges_router.supabase_db, "create_challenge", side_effect=_fake_create
            ),
            patch.object(challenges_router.supabase_db, "add_challenge_participant"),
            patch.object(challenges_router.supabase_db, "create_challenge_event"),
            patch.object(
                challenges_router.challenge_engine, "baseline_value", return_value=0.0
            ),
            patch.object(
                challenges_router.challenge_engine,
                "recompute_challenge",
                side_effect=lambda ch: ch,
            ),
            patch.object(
                challenges_router.challenge_engine, "_utc_now", return_value=NOW
            ),
            patch.object(
                challenges_router,
                "_build_detail",
                side_effect=lambda cid, viewer_id: {
                    "id": cid,
                    "host_id": "host-1",
                    "title": "t",
                    "scope": "micro_friends",
                    "logic_mode": "competitive_race",
                    "metric_type": "workout_count",
                    "status": "pending",
                },
            ),
        ]
        for p in self._patches:
            p.start()

    def tearDown(self) -> None:
        for p in self._patches:
            p.stop()

    def _post(self, body: dict):
        payload = {
            "title": "Squat-tember",
            "metric_type": "workout_count",
            "target_value": 12,
            **body,
        }
        return _client().post("/challenges", json=payload)

    def test_future_start_creates_pending_challenge(self) -> None:
        start = (NOW + timedelta(days=5)).isoformat()
        res = self._post({"start_at": start})

        self.assertEqual(res.status_code, 201, res.text)
        payload = self.created_payloads[0]
        self.assertEqual(payload["status"], "pending")
        self.assertEqual(payload["start_at"], start)

    def test_missing_start_begins_now_and_active(self) -> None:
        res = self._post({})

        self.assertEqual(res.status_code, 201, res.text)
        payload = self.created_payloads[0]
        self.assertEqual(payload["status"], "active")
        self.assertEqual(payload["start_at"], NOW.isoformat())

    def test_past_start_begins_now(self) -> None:
        res = self._post({"start_at": (NOW - timedelta(days=2)).isoformat()})

        self.assertEqual(res.status_code, 201, res.text)
        self.assertEqual(self.created_payloads[0]["status"], "active")

    def test_start_too_far_out_is_rejected(self) -> None:
        start = (
            NOW
            + timedelta(days=challenges_router.MAX_SCHEDULED_START_DAYS_AHEAD + 5)
        ).isoformat()
        res = self._post({"start_at": start})

        self.assertEqual(res.status_code, 400)
        self.assertEqual(self.created_payloads, [])

    def test_end_before_scheduled_start_is_rejected(self) -> None:
        start = NOW + timedelta(days=5)
        res = self._post(
            {
                "start_at": start.isoformat(),
                "end_at": (start - timedelta(days=1)).isoformat(),
            }
        )

        self.assertEqual(res.status_code, 400)
        self.assertEqual(self.created_payloads, [])


if __name__ == "__main__":
    unittest.main()
