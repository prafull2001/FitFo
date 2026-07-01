from __future__ import annotations

import unittest

from app.services.coaching_cohort import _dedupe_jacob_nuno_clients
from app.services.coaching_welcome import (
    _client_identity_key,
    _dedupe_pending_welcome_rows,
)


class WelcomeDedupeTests(unittest.TestCase):
    def test_identity_key_prefers_profile(self):
        row = {"id": "a", "profile_id": "prof-1", "email": "a@b.com"}
        self.assertEqual(_client_identity_key(row), "profile:prof-1")

    def test_identity_key_falls_back_to_email(self):
        row = {"id": "a", "email": "Rohan@Example.com"}
        self.assertEqual(_client_identity_key(row), "email:rohan@example.com")

    def test_identity_key_falls_back_to_name(self):
        row = {"id": "a", "name": "Rohan"}
        self.assertEqual(_client_identity_key(row), "name:rohan")

    def test_dedupe_pending_welcome_rows_one_per_person(self):
        rows = [
            {"id": "c1", "coach_id": "coach-j", "email": "rohan@x.com"},
            {"id": "c2", "coach_id": "coach-n", "email": "rohan@x.com"},
        ]
        out = _dedupe_pending_welcome_rows(rows, prefer_coach_id="coach-j")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["id"], "c1")

    def test_dedupe_pending_welcome_rows_collapses_by_name(self):
        rows = [
            {"id": "c1", "coach_id": "coach-j", "name": "Rohan"},
            {"id": "c2", "coach_id": "coach-n", "name": "Rohan"},
            {"id": "c3", "coach_id": "coach-j", "name": "Rohan"},
            {"id": "c4", "coach_id": "coach-n", "name": "Rohan"},
        ]
        out = _dedupe_pending_welcome_rows(rows, prefer_coach_id="coach-j")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["coach_id"], "coach-j")

    def test_dedupe_jacob_nuno_clients_merges_welcome_status(self):
        rows = [
            {
                "id": "c1",
                "coach_id": "coach-j",
                "email": "rohan@x.com",
                "coach_welcome_sent_at": None,
            },
            {
                "id": "c2",
                "coach_id": "coach-n",
                "email": "rohan@x.com",
                "coach_welcome_sent_at": "2026-01-01T00:00:00Z",
            },
        ]
        out = _dedupe_jacob_nuno_clients(rows, prefer_coach_id="coach-j")
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["coach_welcome_sent_at"], "2026-01-01T00:00:00Z")


if __name__ == "__main__":
    unittest.main()
