from __future__ import annotations

import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers.deps import require_profile_id
from tests.coaching_fakes import FakeSupabase

NOW = datetime(2026, 6, 24, 20, 0, tzinfo=timezone.utc)  # Wed; week of Mon 2026-06-22
WEEK_START = "2026-06-22"

_SUPA_TARGETS = [
    "app.services.coaching_entitlements.get_coaching_supabase",
    "app.services.coaching_checkins.get_coaching_supabase",
    "app.services.coaching_live.get_coaching_supabase",
    "app.services.coaching_client_chat.get_coaching_supabase",
    "app.services.coaching_hub.get_coaching_supabase",
    "app.services.coaching_2on1_launch.get_coaching_supabase",
    "app.services.coaching_client_testimonials.get_coaching_supabase",
]


def _db(**overrides):
    tables = {
        "coaching_entitlements": [
            {"id": "ent-1", "profile_id": "prof-1", "coach_id": "coach-1",
             "offer_id": "offer-1", "client_id": "client-1", "access_active": True},
            {"id": "ent-2", "profile_id": "prof-1", "coach_id": "coach-2",
             "offer_id": None, "client_id": "client-2", "access_active": True},
            {"id": "ent-x", "profile_id": "prof-1", "coach_id": "coach-3",
             "client_id": "client-3", "access_active": False},
        ],
        "coaching_coaches": [
            {"id": "coach-1", "name": "Rohan", "handle": "rohan", "photo_url": "u1"},
            {"id": "coach-2", "name": "Nuno", "handle": "nuno", "photo_url": "u2"},
        ],
        "coaching_offers": [{"id": "offer-1", "name": "Elite Coaching"}],
        "coaching_clients": [
            {"id": "client-1", "created_at": "2026-01-01T00:00:00Z"},
            {"id": "client-2", "created_at": "2026-01-01T00:00:00Z"},
        ],
        "coaching_checkins": [
            {"id": "ci-1", "client_id": "client-1", "coach_id": "coach-1",
             "profile_id": "prof-1", "week_start_date": WEEK_START,
             "submitted_at": "2026-06-23T10:00:00Z", "weight": 180},
        ],
        "coaching_live_sessions": [
            {"id": "s1", "coach_id": "coach-1", "status": "scheduled",
             "title": "Form Friday", "scheduled_start_at": "2026-06-24T19:00:00Z",
             "scheduled_end_at": "2026-06-24T21:00:00Z", "join_url": "https://zoom"},
            {"id": "s2", "coach_id": "coach-2", "status": "scheduled",
             "title": "Next week", "scheduled_start_at": "2026-06-30T19:00:00Z"},
        ],
        "coaching_chat_rooms": [
            {"id": "room-c1", "coach_id": "coach-1", "room_type": "community",
             "whop_channel_id": "chat_feed_c1"},
            {"id": "room-d1", "coach_id": "coach-1", "client_id": "client-1",
             "room_type": "private", "whop_channel_id": "chat_feed_d1"},
        ],
        "coaching_client_testimonials": [],
    }
    tables.update(overrides)
    return FakeSupabase(tables)


def _run(db, fn):
    patches = [patch(t, return_value=db) for t in _SUPA_TARGETS]
    for p in patches:
        p.start()
    try:
        return fn()
    finally:
        for p in patches:
            p.stop()


class HubServiceTests(unittest.TestCase):
    def test_hub_shape_two_entitlements(self):
        from app.services import coaching_hub as svc

        out = _run(_db(), lambda: svc.get_hub("prof-1", now=NOW))
        ents = out["activeEntitlements"]
        self.assertEqual(len(ents), 2)  # inactive one excluded

        c1 = next(e for e in ents if e["coach"]["id"] == "coach-1")
        self.assertEqual(c1["coach"]["name"], "Rohan")
        self.assertEqual(c1["coach"]["avatarUrl"], "u1")
        self.assertEqual(c1["offer"]["title"], "Elite Coaching")
        self.assertTrue(c1["checkIn"]["submittedThisWeek"])
        self.assertIsNotNone(c1["checkIn"]["lastSubmittedAt"])
        self.assertEqual(c1["live"]["status"], "live")
        self.assertEqual(c1["communityRoom"]["id"], "room-c1")
        self.assertEqual(c1["directRoom"]["id"], "room-d1")
        self.assertTrue(c1["subscription"]["isSubscription"])
        self.assertEqual(c1["subscription"]["interval"], "month")
        self.assertFalse(c1["subscription"]["canManageBilling"])

        c2 = next(e for e in ents if e["coach"]["id"] == "coach-2")
        self.assertIsNone(c2["offer"])
        self.assertFalse(c2["checkIn"]["submittedThisWeek"])
        self.assertEqual(c2["live"]["status"], "scheduled")
        self.assertEqual(c2["communityRoom"], {})
        self.assertEqual(c2["directRoom"], {})
        self.assertTrue(c2["subscription"]["isSubscription"])

    def test_hub_empty_when_no_access(self):
        from app.services import coaching_hub as svc

        db = _db(coaching_entitlements=[])
        out = _run(db, lambda: svc.get_hub("prof-1", now=NOW))
        self.assertEqual(out["activeEntitlements"], [])

    def test_hub_community_only_member_gets_synthetic_entitlement(self):
        from app.services import coaching_hub as svc

        db = _db(
            coaching_entitlements=[],
            coaching_community_members=[
                {
                    "community_id": "comm-1",
                    "profile_id": "prof-1",
                    "status": "active",
                }
            ],
            coaching_communities=[
                {"id": "comm-1", "name": "Jacob & Nuno", "coach_id": "coach-1"},
            ],
        )
        out = _run(db, lambda: svc.get_hub("prof-1", now=NOW))
        self.assertEqual(len(out["activeEntitlements"]), 1)
        ent = out["activeEntitlements"][0]
        self.assertEqual(ent["id"], "community:comm-1")
        self.assertEqual(ent["coach"]["id"], "coach-1")
        # Hub prefers the community label over the solo coach name.
        self.assertEqual(ent["coach"]["name"], "Jacob & Nuno")
        self.assertEqual(ent["communityRoom"]["id"], "room-c1")
        self.assertEqual(ent["directRoom"], {})
        self.assertFalse(ent["checkIn"]["submittedThisWeek"])

    def test_hub_2on1_lists_both_direct_coaches(self):
        from app.services import coaching_hub as svc

        db = _db(
            coaching_entitlements=[
                {
                    "id": "ent-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "offer_id": "offer-1",
                    "client_id": "client-1",
                    "access_active": True,
                }
            ],
            coaching_coaches=[
                {
                    "id": "coach-1",
                    "name": "Jacob",
                    "handle": "jacoboestreicher",
                    "photo_url": "u1",
                },
                {
                    "id": "coach-2",
                    "name": "Nuno",
                    "handle": "nunoliftz",
                    "photo_url": "u2",
                },
            ],
            coaching_clients=[
                {
                    "id": "client-1",
                    "profile_id": "prof-1",
                    "coach_id": "coach-1",
                    "created_at": "2026-01-01T00:00:00Z",
                },
                {
                    "id": "client-2",
                    "profile_id": "prof-1",
                    "coach_id": "coach-2",
                    "created_at": "2026-01-01T00:00:00Z",
                },
            ],
            coaching_chat_rooms=[
                {
                    "id": "room-d1",
                    "coach_id": "coach-1",
                    "client_id": "client-1",
                    "room_type": "private",
                    "whop_channel_id": "chat_feed_d1",
                },
                {
                    "id": "room-d2",
                    "coach_id": "coach-2",
                    "client_id": "client-2",
                    "room_type": "private",
                    "whop_channel_id": "chat_feed_d2",
                },
            ],
        )

        with patch(
            "app.services.coaching_hub._direct_partner_coach_ids",
            return_value=["coach-1", "coach-2"],
        ):
            out = _run(db, lambda: svc.get_hub("prof-1", now=NOW))

        ents = out["activeEntitlements"]
        self.assertEqual(len(ents), 1)
        direct_coaches = ents[0]["directCoaches"]
        self.assertEqual([c["id"] for c in direct_coaches], ["coach-1", "coach-2"])
        self.assertEqual(direct_coaches[0]["name"], "Jacob")
        self.assertEqual(direct_coaches[1]["name"], "Nuno")
        self.assertEqual(direct_coaches[0]["directRoom"]["id"], "room-d1")
        self.assertEqual(direct_coaches[1]["directRoom"]["id"], "room-d2")


class HubRouterTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        app.dependency_overrides[require_profile_id] = lambda: "prof-1"

    def tearDown(self):
        app.dependency_overrides.pop(require_profile_id, None)

    def test_hub_endpoint(self):
        with patch(
            "app.routers.coaching_client.coaching_hub.get_hub",
            return_value={"activeEntitlements": []},
        ):
            resp = self.client.get("/coaching/client/hub")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["activeEntitlements"], [])


if __name__ == "__main__":
    unittest.main()
