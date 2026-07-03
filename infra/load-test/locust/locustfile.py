"""FitFo API load tests — startup, auth, and logged-in mobile traffic.

Environment:
  LOAD_TEST_TOKEN          Backend JWT for returning-user sessions (/auth/me, workouts)
  LOAD_TEST_REVIEWER_PHONE Must match API REVIEWER_PHONE for full OTP login/signup
  LOAD_TEST_REVIEWER_CODE  Must match API REVIEWER_OTP_CODE
  LOAD_TEST_ENABLE_SEND_OTP      1 to hit /auth/send-otp (Twilio — off by default on prod)
  LOAD_TEST_ENABLE_HEALTH_PROBES 1 to simulate LB/monitoring /health traffic (off by default)

Usage:
  cd infra/load-test
  python3 -m locust -f locust/locustfile.py -H https://api.fitfo.app
  ./scripts/run-5k-test.sh
"""

from __future__ import annotations

import os
import random

from locust import HttpUser, SequentialTaskSet, between, task


def _env_flag(name: str, default: str = "0") -> bool:
    return (os.environ.get(name) or default).strip().lower() in {"1", "true", "yes"}


def _valid_test_phone(seed: int) -> str:
    """US 555-01xx lines that pass libphonenumber validation."""
    area_codes = (202, 415, 512, 646, 305)
    area = area_codes[seed % len(area_codes)]
    line = 100 + (seed % 100)
    return f"+1{area}555{line:04d}"


def _startup_version_path() -> str:
    platform = random.choice(["ios", "android"])
    version = random.choice(["2.0.4", "2.0.5", "2.0.6"])
    return f"/app/version?app_version={version}&platform={platform}"


class StartupAndAuthFlow(SequentialTaskSet):
    """Cold start → account check → optional OTP (matches mobile login/signup entry)."""

    def on_start(self) -> None:
        runner = self.user.environment.runner
        user_index = getattr(runner, "user_count", 0) if runner else 0
        self.phone = _valid_test_phone(id(self) + user_index)
        self.reviewer_phone = (os.environ.get("LOAD_TEST_REVIEWER_PHONE") or "").strip()
        self.reviewer_code = (os.environ.get("LOAD_TEST_REVIEWER_CODE") or "").strip()
        self.enable_send_otp = _env_flag("LOAD_TEST_ENABLE_SEND_OTP", "0")

    @task
    def app_version_gate(self) -> None:
        with self.client.get(
            _startup_version_path(),
            name="/app/version [startup]",
            catch_response=True,
        ) as resp:
            if resp.status_code != 200:
                resp.failure(f"expected 200, got {resp.status_code}")

    @task
    def account_status(self) -> None:
        phone = self.reviewer_phone or self.phone
        with self.client.post(
            "/auth/account-status",
            json={"phone": phone},
            name="/auth/account-status",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            elif resp.status_code == 400:
                resp.failure("invalid phone")
            else:
                resp.failure(f"unexpected {resp.status_code}")

    @task
    def send_otp_login(self) -> None:
        if not self.enable_send_otp:
            return
        phone = self.reviewer_phone or self.phone
        with self.client.post(
            "/auth/send-otp",
            json={"phone": phone, "intent": "login"},
            name="/auth/send-otp [login]",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            elif resp.status_code == 400 and not self.reviewer_phone:
                # Expected for random phones with no account — mobile redirects to signup.
                resp.success()
            else:
                resp.failure(f"unexpected {resp.status_code}: {resp.text[:120]}")

    @task
    def verify_otp_login(self) -> None:
        if not self.enable_send_otp or not self.reviewer_phone or not self.reviewer_code:
            return
        with self.client.post(
            "/auth/verify-otp",
            json={
                "phone": self.reviewer_phone,
                "code": self.reviewer_code,
                "intent": "login",
            },
            name="/auth/verify-otp [login]",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            else:
                resp.failure(f"unexpected {resp.status_code}: {resp.text[:120]}")

    @task
    def send_otp_signup(self) -> None:
        if not self.enable_send_otp:
            return
        phone = self.phone if not self.reviewer_phone else self.reviewer_phone
        with self.client.post(
            "/auth/send-otp",
            json={
                "phone": phone,
                "intent": "signup",
                "full_name": "Load Test User",
            },
            name="/auth/send-otp [signup]",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                resp.success()
            elif resp.status_code == 400:
                # Account already exists for reviewer phone, etc.
                resp.success()
            else:
                resp.failure(f"unexpected {resp.status_code}: {resp.text[:120]}")

    @task
    def stop(self) -> None:
        self.interrupt()


class FitFoStartupAuthUser(HttpUser):
    """App open + login/signup API probes (unauthenticated)."""

    wait_time = between(1, 3)
    weight = 3
    tasks = [StartupAndAuthFlow]


class FitFoReturningUser(HttpUser):
    """Logged-in session: version gate + /auth/me + library reads."""

    wait_time = between(0.5, 2.0)
    weight = 2
    token: str | None = None

    def on_start(self) -> None:
        self.token = (os.environ.get("LOAD_TEST_TOKEN") or "").strip() or None
        # Version gate runs once per cold start — not on every authenticated read.
        self.client.get(_startup_version_path(), name="/app/version [startup]")

    @property
    def auth_headers(self) -> dict[str, str]:
        if not self.token:
            return {}
        return {"Authorization": f"Bearer {self.token}"}

    @task(15)
    def restore_session(self) -> None:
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

    @task(20)
    def saved_workouts(self) -> None:
        if not self.token:
            return
        self.client.get(
            "/saved-workouts",
            headers=self.auth_headers,
            name="/saved-workouts",
        )

    @task(15)
    def completed_workouts(self) -> None:
        if not self.token:
            return
        self.client.get(
            "/completed-workouts",
            headers=self.auth_headers,
            name="/completed-workouts",
        )

    @task(10)
    def scheduled_workouts(self) -> None:
        if not self.token:
            return
        self.client.get(
            "/scheduled-workouts",
            headers=self.auth_headers,
            name="/scheduled-workouts",
        )

    @task(5)
    def exercises_search(self) -> None:
        q = random.choice(["bench", "squat", "curl", "press", "row", "deadlift"])
        self.client.get(f"/exercises?q={q}", name="/exercises?q=...")


class FitFoHealthProbeUser(HttpUser):
    """Synthetic health checks (LB / monitoring). Disabled unless LOAD_TEST_ENABLE_HEALTH_PROBES=1."""

    wait_time = between(0.2, 1.0)
    weight = 1 if _env_flag("LOAD_TEST_ENABLE_HEALTH_PROBES") else 0

    @task(10)
    def health_liveness(self) -> None:
        with self.client.get("/health", name="/health", catch_response=True) as resp:
            if resp.status_code != 200:
                resp.failure(f"expected 200, got {resp.status_code}")

    @task(3)
    def health_readiness(self) -> None:
        with self.client.get("/health/ready", name="/health/ready", catch_response=True) as resp:
            if resp.status_code not in (200, 503):
                resp.failure(f"unexpected status {resp.status_code}")
