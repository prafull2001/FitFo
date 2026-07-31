"""Tests for the admin data-board cache (services/board_cache) and its
wiring through the board router."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import admin_board
from app.routers.admin_auth import require_admin_users_access
from app.services import board_cache


class BoardCacheTests(unittest.TestCase):
    def setUp(self) -> None:
        board_cache.clear()
        self.calls = 0

    def _compute(self):
        self.calls += 1
        return {"available": True, "value": self.calls}

    def test_fresh_hit_serves_cache_without_recompute(self) -> None:
        first = board_cache.render_cached("k", self._compute)
        second = board_cache.render_cached("k", self._compute)

        self.assertEqual(self.calls, 1)
        self.assertEqual(first["value"], 1)
        self.assertEqual(second["value"], 1)
        self.assertFalse(second["cache_stale"])
        self.assertIn("cache_age_seconds", second)

    def test_refresh_bypasses_cache(self) -> None:
        board_cache.render_cached("k", self._compute)
        refreshed = board_cache.render_cached("k", self._compute, refresh=True)

        self.assertEqual(self.calls, 2)
        self.assertEqual(refreshed["value"], 2)
        self.assertNotIn("cache_stale", refreshed)

    def test_stale_entry_served_immediately_with_background_refresh(self) -> None:
        board_cache.render_cached("k", self._compute)
        # Age the entry past FRESH but inside SERVE_STALE.
        with board_cache._lock:
            at, payload = board_cache._cache["k"]
            board_cache._cache["k"] = (at - board_cache.FRESH_SECONDS - 5, payload)

        refreshed_async = []
        with patch.object(
            board_cache,
            "_refresh_async",
            side_effect=lambda key, compute: refreshed_async.append(key),
        ):
            served = board_cache.render_cached("k", self._compute)

        # Served the stale copy instantly and queued a refresh; no inline compute.
        self.assertEqual(self.calls, 1)
        self.assertTrue(served["cache_stale"])
        self.assertEqual(refreshed_async, ["k"])

    def test_too_old_entries_recompute_inline(self) -> None:
        board_cache.render_cached("k", self._compute)
        with board_cache._lock:
            at, payload = board_cache._cache["k"]
            board_cache._cache["k"] = (
                at - board_cache.SERVE_STALE_SECONDS - 5,
                payload,
            )

        served = board_cache.render_cached("k", self._compute)

        self.assertEqual(self.calls, 2)
        self.assertEqual(served["value"], 2)

    def test_unavailable_payloads_are_never_cached(self) -> None:
        calls = {"n": 0}

        def compute():
            calls["n"] += 1
            return {"available": False, "unavailable_reason": "migration missing"}

        board_cache.render_cached("k", compute)
        board_cache.render_cached("k", compute)

        # Both requests recomputed — a missing migration must retry, not stick.
        self.assertEqual(calls["n"], 2)

    def test_warm_key_skips_fresh_and_recomputes_stale(self) -> None:
        self.assertTrue(board_cache.warm_key("k", self._compute))
        self.assertFalse(board_cache.warm_key("k", self._compute))

        with board_cache._lock:
            at, payload = board_cache._cache["k"]
            board_cache._cache["k"] = (at - board_cache.FRESH_SECONDS - 5, payload)
        self.assertTrue(board_cache.warm_key("k", self._compute))
        self.assertEqual(self.calls, 2)


class BoardRouterCacheTests(unittest.TestCase):
    def setUp(self) -> None:
        board_cache.clear()
        self.app = FastAPI()
        self.app.include_router(admin_board.router)
        self.app.dependency_overrides[require_admin_users_access] = lambda: None
        self.client = TestClient(self.app)

    def tearDown(self) -> None:
        board_cache.clear()

    def test_second_request_is_a_cache_hit(self) -> None:
        calls = {"n": 0}

        def fake_render(slug, days):
            calls["n"] += 1
            return {"available": True, "section": slug, "days": days, "n": calls["n"]}

        with patch.object(admin_board, "_render", side_effect=fake_render):
            first = self.client.get("/admin/board/executive?days=30").json()
            second = self.client.get("/admin/board/executive?days=30").json()

        self.assertEqual(calls["n"], 1)
        self.assertEqual(first["n"], 1)
        self.assertEqual(second["n"], 1)
        self.assertFalse(second["cache_stale"])

    def test_windows_are_cached_separately(self) -> None:
        calls = {"n": 0}

        def fake_render(slug, days):
            calls["n"] += 1
            return {"available": True, "n": calls["n"]}

        with patch.object(admin_board, "_render", side_effect=fake_render):
            self.client.get("/admin/board/executive?days=30")
            self.client.get("/admin/board/executive?days=9999")

        self.assertEqual(calls["n"], 2)

    def test_refresh_param_forces_recompute(self) -> None:
        calls = {"n": 0}

        def fake_render(slug, days):
            calls["n"] += 1
            return {"available": True, "n": calls["n"]}

        with patch.object(admin_board, "_render", side_effect=fake_render):
            self.client.get("/admin/board/executive?days=30")
            forced = self.client.get(
                "/admin/board/executive?days=30&refresh=true"
            ).json()

        self.assertEqual(calls["n"], 2)
        self.assertEqual(forced["n"], 2)

    def test_warm_board_cache_skips_heavy_sections_and_all_time(self) -> None:
        seen = []

        def fake_render(slug, days):
            seen.append((slug, days))
            return {"available": True}

        with patch.object(admin_board, "_render", side_effect=fake_render):
            ran = admin_board.warm_board_cache()
            # A second sweep right away finds everything fresh.
            ran_again = admin_board.warm_board_cache()

        warm_slugs = [
            s for s in admin_board._SECTIONS if s not in admin_board._WARM_SKIP_SECTIONS
        ]
        expected = len(warm_slugs) * len(admin_board._WARM_WINDOWS)
        self.assertEqual(ran, expected)
        self.assertEqual(len(seen), expected)
        self.assertEqual(ran_again, 0)
        self.assertTrue(all(days == 30 for _, days in seen))
        self.assertTrue(
            all(slug not in admin_board._WARM_SKIP_SECTIONS for slug, _ in seen)
        )

    def test_timeout_failures_are_negative_cached(self) -> None:
        calls = {"n": 0}

        def compute():
            calls["n"] += 1
            return {
                "available": False,
                "unavailable_reason": "board_retention_metrics Postgres timeout: 57014",
            }

        first = board_cache.render_cached("timeout-k", compute)
        second = board_cache.render_cached("timeout-k", compute)

        self.assertEqual(calls["n"], 1)
        self.assertTrue(first.get("cache_negative"))
        self.assertEqual(second["unavailable_reason"], first["unavailable_reason"])

    def test_coach_drilldown_is_cached_per_coach(self) -> None:
        calls = {"n": 0}

        def fake_drill(coach_id, days):
            calls["n"] += 1
            return {"available": True, "coach_id": coach_id, "n": calls["n"]}

        with patch.object(
            admin_board, "_render_coach_drilldown", side_effect=fake_drill
        ):
            self.client.get("/admin/board/coaching/coach/c1?days=30")
            self.client.get("/admin/board/coaching/coach/c1?days=30")
            self.client.get("/admin/board/coaching/coach/c2?days=30")

        self.assertEqual(calls["n"], 2)


if __name__ == "__main__":
    unittest.main()
