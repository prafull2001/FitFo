from __future__ import annotations

import unittest
from datetime import datetime, timedelta, timezone

from tests.coaching_fakes import FakeSupabase

NOW = datetime(2026, 6, 24, 12, 0, tzinfo=timezone.utc)
START_RECENT = (NOW - timedelta(days=7)).isoformat()
START_OLD = (NOW - timedelta(days=20)).isoformat()


def _db(**overrides):
    tables = {
        "coaching_entitlements": [
            {
                "id": "ent-1",
                "profile_id": "prof-1",
                "coach_id": "coach-1",
                "client_id": "client-1",
                "access_active": True,
                "granted_at": START_RECENT,
            }
        ],
        "coaching_clients": [
            {"id": "client-1", "created_at": START_RECENT},
        ],
        "coaching_client_testimonials": [],
    }
    tables.update(overrides)
    return FakeSupabase(tables)


def _run(db, fn):
    from unittest.mock import patch

    targets = [
        "app.services.coaching_client_testimonials.get_coaching_supabase",
        "app.services.coaching_entitlements.get_coaching_supabase",
    ]
    patches = [patch(t, return_value=db) for t in targets]
    for p in patches:
        p.start()
    try:
        return fn()
    finally:
        for p in patches:
            p.stop()


class ClientTestimonialTests(unittest.TestCase):
    def test_hub_block_locked_before_two_weeks(self):
        from app.services import coaching_client_testimonials as svc

        ent = {
            "coach_id": "coach-1",
            "client_id": "client-1",
            "granted_at": START_RECENT,
        }
        out = _run(_db(), lambda: svc.hub_block(ent, now=NOW))
        self.assertTrue(out["locked"])
        self.assertFalse(out["canSubmit"])
        self.assertEqual(out["daysRemaining"], 7)

    def test_hub_block_unlocked_after_two_weeks(self):
        from app.services import coaching_client_testimonials as svc

        ent = {
            "coach_id": "coach-1",
            "client_id": "client-1",
            "granted_at": START_OLD,
        }
        out = _run(_db(), lambda: svc.hub_block(ent, now=NOW))
        self.assertFalse(out["locked"])
        self.assertTrue(out["canSubmit"])

    def test_submit_raises_when_locked(self):
        from app.services import coaching_client_testimonials as svc

        with self.assertRaises(svc.TestimonialLockedError):
            _run(
                _db(),
                lambda: svc.submit("prof-1", "coach-1", quote="Great coach!", now=NOW),
            )

    def test_submit_succeeds_after_two_weeks(self):
        from app.services import coaching_client_testimonials as svc

        db = _db(
            {
                "coaching_entitlements": [
                    {
                        "id": "ent-1",
                        "profile_id": "prof-1",
                        "coach_id": "coach-1",
                        "client_id": "client-1",
                        "access_active": True,
                        "granted_at": START_OLD,
                    }
                ],
            }
        )
        out = _run(
            db,
            lambda: svc.submit("prof-1", "coach-1", quote="Great coach!", now=NOW),
        )
        self.assertEqual(out["quote"], "Great coach!")
        self.assertEqual(len(db.tables["coaching_client_testimonials"]), 1)


if __name__ == "__main__":
    unittest.main()
