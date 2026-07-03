"""FitFo API load tests — run against HAProxy, not individual backends.

Scenarios mirror real mobile traffic patterns. Set LOAD_TEST_TOKEN to a valid
backend JWT to exercise authenticated endpoints.

Usage (local stack):
  cd infra/load-test
  docker compose --profile locust up -d
  open http://localhost:8089

Headless 14k-user burst:
  ./scripts/run-load-test.sh --users 14000 --spawn-rate 500 --duration 5m
"""

from __future__ import annotations

import os
import random

from locust import HttpUser, between, task


class FitFoMobileUser(HttpUser):
    """Simulates a logged-in mobile user hitting common read endpoints."""

    wait_time = between(0.5, 2.0)
    token: str | None = None

    def on_start(self) -> None:
        self.token = (os.environ.get("LOAD_TEST_TOKEN") or "").strip() or None

    @property
    def auth_headers(self) -> dict[str, str]:
        if not self.token:
            return {}
        return {"Authorization": f"Bearer {self.token}"}

    @task(10)
    def health_liveness(self) -> None:
        with self.client.get("/health", name="/health", catch_response=True) as resp:
            if resp.status_code != 200:
                resp.failure(f"expected 200, got {resp.status_code}")

    @task(5)
    def health_readiness(self) -> None:
        with self.client.get("/health/ready", name="/health/ready", catch_response=True) as resp:
            if resp.status_code not in (200, 503):
                resp.failure(f"unexpected status {resp.status_code}")

    @task(20)
    def app_version(self) -> None:
        self.client.get("/app/version", name="/app/version")

    @task(15)
    def auth_me(self) -> None:
        if not self.token:
            return
        with self.client.get(
            "/auth/me",
            headers=self.auth_headers,
            name="/auth/me",
            catch_response=True,
        ) as resp:
            if resp.status_code == 401:
                resp.failure("token expired or invalid")
            elif resp.status_code >= 500:
                resp.failure(f"server error {resp.status_code}")

    @task(25)
    def saved_workouts(self) -> None:
        if not self.token:
            return
        self.client.get(
            "/saved-workouts",
            headers=self.auth_headers,
            name="/saved-workouts",
        )

    @task(20)
    def completed_workouts(self) -> None:
        if not self.token:
            return
        self.client.get(
            "/completed-workouts",
            headers=self.auth_headers,
            name="/completed-workouts",
        )

    @task(15)
    def scheduled_workouts(self) -> None:
        if not self.token:
            return
        self.client.get(
            "/scheduled-workouts",
            headers=self.auth_headers,
            name="/scheduled-workouts",
        )

    @task(10)
    def exercises_search(self) -> None:
        queries = ["bench", "squat", "curl", "press", "row", "deadlift"]
        q = random.choice(queries)
        self.client.get(f"/exercises?q={q}", name="/exercises?q=...")


class FitFoAnonymousUser(HttpUser):
    """Unauthenticated traffic — version checks, health probes, public endpoints."""

    wait_time = between(0.1, 1.0)
    weight = 2

    @task(30)
    def health(self) -> None:
        self.client.get("/health", name="/health [anon]")

    @task(20)
    def app_version(self) -> None:
        self.client.get("/app/version", name="/app/version [anon]")

    @task(5)
    def account_status(self) -> None:
        # Lightweight POST — no OTP sent in load test (invalid phone format rejected fast)
        self.client.post(
            "/auth/account-status",
            json={"phone": "+1555000%04d" % random.randint(0, 9999)},
            name="/auth/account-status [anon]",
        )
