"""Health probe endpoints for HAProxy."""

from __future__ import annotations

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app


class HealthEndpointTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_liveness_returns_200(self) -> None:
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")

    @patch("app.routers.health._check_supabase", return_value=(True, "ok"))
    @patch("app.routers.health._check_redis", return_value=(True, "skipped"))
    def test_readiness_ok(self, _redis, _db) -> None:
        resp = self.client.get("/health/ready")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ready")

    @patch("app.routers.health._check_supabase", return_value=(False, "down"))
    @patch("app.routers.health._check_redis", return_value=(True, "ok"))
    def test_readiness_degraded(self, _redis, _db) -> None:
        resp = self.client.get("/health/ready")
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.json()["status"], "degraded")


if __name__ == "__main__":
    unittest.main()
