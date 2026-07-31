"""Cache-Control headers and in-process TTL for public read endpoints."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.http_cache import (
    CACHE_COMMUNITY_STATS,
    CACHE_COACHES,
    CACHE_CREATOR_WORKOUTS,
    CACHE_PUBLIC_LIVE,
    CACHE_VERSION,
    TtlCache,
)


class TtlCacheTests(unittest.TestCase):
    def test_get_or_load_reuses_value_within_ttl(self) -> None:
        cache: TtlCache[int] = TtlCache(60.0)
        calls = {"count": 0}

        def loader() -> int:
            calls["count"] += 1
            return 42

        self.assertEqual(cache.get_or_load(loader), 42)
        self.assertEqual(cache.get_or_load(loader), 42)
        self.assertEqual(calls["count"], 1)

    def test_clear_forces_reload(self) -> None:
        cache: TtlCache[int] = TtlCache(60.0)
        calls = {"count": 0}

        def loader() -> int:
            calls["count"] += 1
            return calls["count"]

        self.assertEqual(cache.get_or_load(loader), 1)
        cache.clear()
        self.assertEqual(cache.get_or_load(loader), 2)


class PublicCacheHeaderTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_app_version_sets_cache_control(self) -> None:
        resp = self.client.get("/app/version")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("cache-control"), CACHE_VERSION)

    @patch(
        "app.routers.app_config._load_top_streaks",
        return_value=[
            {
                "rank": 1,
                "user_id": "u1",
                "username": "jacob",
                "full_name": "Jacob Oestreicher",
                "avatar_url": "https://www.fitfo.app/assets/team/jacob1.jpeg",
                "current_streak_days": 50,
            }
        ],
    )
    @patch(
        "app.routers.app_config.supabase_db.fetch_total_user_count",
        return_value=15_432,
    )
    def test_app_community_stats_sets_cache_control(self, _count, _streaks) -> None:
        resp = self.client.get("/app/community-stats")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("cache-control"), CACHE_COMMUNITY_STATS)
        body = resp.json()
        self.assertEqual(body["total_users"], 15_432)
        self.assertEqual(body["top_streaks"][0]["current_streak_days"], 50)

    @patch(
        "app.routers.app_config.supabase_db.fetch_public_featured_users",
        return_value=[
            {
                "id": "u1",
                "username": "jacob",
                "full_name": "Jacob Oestreicher",
                "avatar_url": "https://www.fitfo.app/assets/team/jacob1.jpeg",
            }
        ],
    )
    def test_app_users_sets_cache_control(self, _users) -> None:
        from app.services.http_cache import CACHE_APP_USERS

        resp = self.client.get("/app/users?limit=6")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("cache-control"), CACHE_APP_USERS)
        body = resp.json()
        self.assertEqual(body["users"][0]["username"], "jacob")

    @patch(
        "app.services.coaching_public.list_public_coaches",
        return_value=[{"id": "c1", "handle": "coach"}],
    )
    def test_coaching_coaches_sets_cache_control(self, _coaches) -> None:
        resp = self.client.get("/coaching/coaches")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("cache-control"), CACHE_COACHES)
        self.assertEqual(resp.json()["coaches"][0]["handle"], "coach")

    @patch(
        "app.services.creator_library_db.list_approved_grouped_by_creator",
        return_value=[{"id": "cr1", "handle": "creator"}],
    )
    def test_creator_workouts_sets_cache_control(self, _creators) -> None:
        resp = self.client.get("/creator-workouts")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("cache-control"), CACHE_CREATOR_WORKOUTS)
        self.assertEqual(resp.json()["creators"][0]["handle"], "creator")

    @patch(
        "app.services.coaching_live.get_public_live_for_slug",
        return_value={"status": "none", "session": None, "coach_name": None},
    )
    def test_public_live_sets_cache_control(self, _live) -> None:
        resp = self.client.get("/coaching/public/live/jacob")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.headers.get("cache-control"), CACHE_PUBLIC_LIVE)


if __name__ == "__main__":
    unittest.main()
