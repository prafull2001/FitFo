"""FitFo livestream signaling load test — public guest join + Agora token mint.

This stresses FitFo's join/token/attendance path (the plane Locust can hit).
It does **not** open real WebRTC media sockets to Agora — use Agora Golem
for media-plane tests (see docs/livestream-test-environment.md).

Environment:
  LOAD_TEST_LIVE_SESSION_ID   Required — public live session UUID
  LOAD_TEST_LIVE_CHAT_POLL    1 to also poll public chat (needs JWT — off by default)
  LOAD_TEST_TOKEN             Optional JWT for authenticated public join/chat

Usage:
  # After starting a public live (setup_livestream_test --start-public):
  LOAD_TEST_LIVE_SESSION_ID=<uuid> \\
    ./scripts/run-5k-live-test.sh
"""

from __future__ import annotations

import os
import uuid

from locust import HttpUser, between, task


def _session_id() -> str:
    return (os.environ.get("LOAD_TEST_LIVE_SESSION_ID") or "").strip()


class LiveGuestJoinUser(HttpUser):
    """Simulate a browser guest opening /live/{handle} and saving a spot in the room.

    Flow per user:
      1. POST guest-join  → mint Agora audience token + record attendee
      2. (idle / re-join burst) occasional re-join (token refresh pattern)
      3. POST guest-leave on stop
    """

    wait_time = between(0.2, 1.0)
    weight = 10

    guest_id: str = ""
    joined: bool = False

    def on_start(self) -> None:
        self.guest_id = str(uuid.uuid4())
        self.joined = False
        if not _session_id():
            raise RuntimeError(
                "LOAD_TEST_LIVE_SESSION_ID is required. "
                "Run: python -m scripts.setup_livestream_test --start-public"
            )
        self._join()

    def on_stop(self) -> None:
        if self.joined:
            self._leave()

    def _join(self) -> None:
        sid = _session_id()
        with self.client.post(
            f"/coaching/public/live-sessions/{sid}/guest-join",
            json={"guest_id": self.guest_id},
            name="/coaching/public/live-sessions/[id]/guest-join",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                try:
                    body = resp.json()
                except Exception:
                    resp.failure("join 200 but invalid JSON")
                    return
                if not body.get("token") or not body.get("channel"):
                    resp.failure("join missing token/channel")
                    return
                self.joined = True
                resp.success()
            elif resp.status_code == 409:
                resp.failure("session_not_live")
            elif resp.status_code == 404:
                resp.failure("session_not_found")
            elif resp.status_code == 503:
                resp.failure(f"provider_unavailable: {resp.text[:160]}")
            else:
                resp.failure(f"unexpected {resp.status_code}: {resp.text[:160]}")

    def _leave(self) -> None:
        sid = _session_id()
        self.client.post(
            f"/coaching/public/live-sessions/{sid}/guest-leave",
            json={"guest_id": self.guest_id},
            name="/coaching/public/live-sessions/[id]/guest-leave",
        )
        self.joined = False

    @task(8)
    def heartbeat_rejoin(self) -> None:
        """Clients that refresh tokens / reconnect mid-stream."""
        self._join()

    @task(2)
    def list_public_lives(self) -> None:
        with self.client.get(
            "/coaching/client/public/live-sessions",
            name="/coaching/client/public/live-sessions",
            catch_response=True,
        ) as resp:
            # Unauthenticated list may 401 depending on router wiring; treat 200/401 as ok.
            if resp.status_code in (200, 401, 403):
                resp.success()
            else:
                resp.failure(f"unexpected {resp.status_code}")


class LiveAuthenticatedViewerUser(HttpUser):
    """Optional: paid/public join with a shared JWT (one token, many viewers).

    Enable by setting LOAD_TEST_TOKEN. Weight 0 when unset so guest-only runs
    stay clean.
    """

    wait_time = between(0.5, 2.0)
    weight = 2 if (os.environ.get("LOAD_TEST_TOKEN") or "").strip() else 0
    token: str = ""

    def on_start(self) -> None:
        self.token = (os.environ.get("LOAD_TEST_TOKEN") or "").strip()

    @property
    def auth_headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.token}"} if self.token else {}

    @task(5)
    def join_public_authed(self) -> None:
        if not self.token:
            return
        sid = _session_id()
        if not sid:
            return
        with self.client.post(
            f"/coaching/client/public/live-sessions/{sid}/join",
            headers=self.auth_headers,
            name="/coaching/client/public/live-sessions/[id]/join",
            catch_response=True,
        ) as resp:
            if resp.status_code == 200:
                body = resp.json()
                if body.get("token"):
                    resp.success()
                else:
                    resp.failure("missing token")
            elif resp.status_code in (403, 404, 409):
                resp.failure(f"{resp.status_code}: {resp.text[:120]}")
            else:
                resp.failure(f"unexpected {resp.status_code}")

    @task(3)
    def poll_chat(self) -> None:
        if not self.token:
            return
        sid = _session_id()
        if not sid:
            return
        self.client.get(
            f"/coaching/client/public/live-sessions/{sid}/chat",
            headers=self.auth_headers,
            name="/coaching/client/public/live-sessions/[id]/chat",
        )
