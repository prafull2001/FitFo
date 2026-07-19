from __future__ import annotations

import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.coaching_auth import require_coach

# Mirrors coaching_plan_delivery.get_plan_review: the program id is nested
# under "program", never a top-level program_id key.
REVIEW = {
    "job_id": "job-1",
    "client_id": "client-1",
    "status": "pending_review",
    "program": {"id": "prog-1", "name": "Old", "description": "", "weeks": []},
}

V2_WEEKS = [{"week": 1, "workouts": [{"name": "Chest & Back A", "exercises": []}]}]


def _stub_result():
    return SimpleNamespace(
        program_view={"weeks": V2_WEEKS, "name": "V2 Program", "description": "v2"},
        lifecycle_program_id="lp-1",
        week_revision_id="wr-1",
        lock_version=1,
        requires_coach_review=True,
    )


class PlanReviewRegenerateIdempotencyTests(unittest.TestCase):
    """Regenerate is nondeterministic, so each attempt without a client-supplied
    Idempotency-Key must get a distinct key — a static fallback key permanently
    409s after the first success (fingerprint changes every generation)."""

    def setUp(self):
        app.dependency_overrides[require_coach] = lambda: {"id": "coach-1"}
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.pop(require_coach, None)

    def _regenerate_twice(self, headers=None):
        captured = []
        synced = []

        def fake_regenerate(command, **kwargs):
            captured.append(command.idempotency_key)
            return _stub_result()

        def fake_update_program(program_id, patch_dict):
            synced.append((program_id, patch_dict))
            return {"id": program_id, **patch_dict}

        with patch(
            "app.routers.coaching_coach.coaching_plan_delivery.get_plan_review",
            return_value=dict(REVIEW),
        ), patch(
            "app.services.program_agent_v2_settings.regenerate_v2_pipeline_enabled",
            return_value=True,
        ), patch(
            "app.services.program_agent_v2_regeneration.regenerate_client_program_v2",
            side_effect=fake_regenerate,
        ), patch(
            "app.services.program_agent_v2_regeneration.relationship_id_for_client",
            return_value="rel-1",
        ), patch(
            "app.routers.coaching_program_agent_v2.get_lifecycle_repository",
            return_value=object(),
        ), patch(
            "app.services.program_agent_v2_model_adapter.get_preview_model_client",
            return_value=object(),
        ), patch(
            "app.routers.coaching_coach.coaching_programs.update_program",
            side_effect=fake_update_program,
        ):
            for _ in range(2):
                resp = self.client.post(
                    "/coaching/me/plan-reviews/job-1/regenerate",
                    json={},
                    headers=headers or {},
                )
                self.assertEqual(resp.status_code, 200, resp.text)
        return captured, synced

    def test_each_headerless_regenerate_gets_a_distinct_key(self):
        (first, second), _ = self._regenerate_twice()
        self.assertNotEqual(first, second)

    def test_client_supplied_key_is_used_verbatim(self):
        (first, second), _ = self._regenerate_twice(headers={"Idempotency-Key": "retry-abc"})
        self.assertEqual(first, "retry-abc")
        self.assertEqual(second, "retry-abc")

    def test_v2_weeks_are_synced_onto_the_draft_program(self):
        _, synced = self._regenerate_twice()
        self.assertEqual(len(synced), 2)
        program_id, patch_dict = synced[0]
        self.assertEqual(program_id, "prog-1")
        self.assertEqual(patch_dict["weeks"], V2_WEEKS)
        self.assertEqual(patch_dict["name"], "V2 Program")


if __name__ == "__main__":
    unittest.main()
