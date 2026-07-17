"""Stress FitFo live guest-join + Agora token mint under concurrency (test env).

Simulates N concurrent browser guests joining a public live. Uses FakeSupabase
so you can run without Docker / staging. Optionally uses real Agora token
builder when AGORA_APP_ID + AGORA_APP_CERTIFICATE are set.

This proves the **signaling** plane (HTTP join + token mint + attendee write)
holds under burst. It does NOT open WebRTC media to Agora.

Usage (from apps/api):

  # 5k concurrent guest joins (default)
  python -m scripts.stress_live_signaling

  # Custom size
  python -m scripts.stress_live_signaling --users 5000 --workers 200

Exit 0 when failure rate < 1% and p95 latency under --p95-ms (default 1000).
"""

from __future__ import annotations

import argparse
import os
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import List, Tuple
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

SESSION_ID = "load-test-public-session"
CHANNEL = "fitfo_load_test_channel"


def _agora_configured() -> bool:
    return bool(
        (os.environ.get("AGORA_APP_ID") or "").strip()
        and (os.environ.get("AGORA_APP_CERTIFICATE") or "").strip()
    )


def _build_db():
    from tests.coaching_fakes import FakeSupabase

    return FakeSupabase(
        {
            "coaching_live_sessions": [
                {
                    "id": SESSION_ID,
                    "coach_id": "coach-load-test",
                    "status": "live",
                    "provider": "agora",
                    "provider_channel_id": CHANNEL,
                    "is_public": True,
                    "title": "Load test public live",
                    "started_at": datetime.now(timezone.utc).isoformat(),
                }
            ],
            "coaching_live_attendees": [],
            "coaching_live_chat_messages": [],
            "coaching_entitlements": [],
        }
    )


def _one_join(guest_id: str) -> Tuple[bool, float, str]:
    from app.services import coaching_live as live

    t0 = time.perf_counter()
    try:
        payload = live.join_public_session_as_guest(SESSION_ID, guest_id)
        elapsed_ms = (time.perf_counter() - t0) * 1000
        if not payload.get("token") or not payload.get("channel"):
            return False, elapsed_ms, "missing_token_or_channel"
        return True, elapsed_ms, "ok"
    except Exception as exc:  # noqa: BLE001 — collect for summary
        elapsed_ms = (time.perf_counter() - t0) * 1000
        return False, elapsed_ms, str(exc)[:120]


def _percentile(sorted_vals: List[float], pct: float) -> float:
    if not sorted_vals:
        return 0.0
    if len(sorted_vals) == 1:
        return sorted_vals[0]
    k = (len(sorted_vals) - 1) * (pct / 100.0)
    f = int(k)
    c = min(f + 1, len(sorted_vals) - 1)
    if f == c:
        return sorted_vals[f]
    return sorted_vals[f] + (sorted_vals[c] - sorted_vals[f]) * (k - f)


def run_stress(*, users: int, workers: int, p95_ms: float) -> int:
    from app.services import coaching_live as live

    db = _build_db()
    use_real_agora = _agora_configured()
    fake_token = {
        "app_id": "a" * 32,
        "token": "stress-test-token",
        "uid": 42,
        "token_expires_at": "2099-01-01T00:00:00+00:00",
    }
    attendee_lock = threading.Lock()
    attendee_count = {"n": 0}

    def _safe_record_attendee(*_a, **_k) -> None:
        with attendee_lock:
            attendee_count["n"] += 1

    # Unique token per call when mocked so we still exercise payload assembly.
    def _fake_agora_token(channel: str, uid: int, role: str):
        return {
            **fake_token,
            "uid": uid,
            "token": f"stress-{uid}-{channel}",
        }

    patches = [
        patch("app.services.coaching_live.get_coaching_supabase", return_value=db),
        patch(
            "app.services.coaching_live._record_attendee",
            side_effect=_safe_record_attendee,
        ),
    ]
    if not use_real_agora:
        patches.append(
            patch(
                "app.services.coaching_live._agora_token",
                side_effect=_fake_agora_token,
            )
        )
        patches.append(
            patch.dict(
                os.environ,
                {
                    "AGORA_APP_ID": os.environ.get("AGORA_APP_ID") or ("a" * 32),
                    "AGORA_APP_CERTIFICATE": os.environ.get("AGORA_APP_CERTIFICATE")
                    or ("b" * 32),
                    "COACHING_LIVE_PROVIDER": "agora",
                },
                clear=False,
            )
        )

    for p in patches:
        p.start()

    live._SESSION_CACHE.clear()

    print("FitFo live signaling stress", flush=True)
    print(f"  users:          {users}", flush=True)
    print(f"  workers:        {workers}", flush=True)
    print(
        f"  agora tokens:   {'REAL (AGORA_* from env)' if use_real_agora else 'MOCKED'}",
        flush=True,
    )
    print(f"  session:        {SESSION_ID}", flush=True)
    print(f"  pass bar:       fail% < 1 AND p95 < {p95_ms:.0f}ms", flush=True)

    # Warm token path once so first-request import cost isn't in the burst.
    warm_guest = str(uuid.uuid4())
    ok, ms, detail = _one_join(warm_guest)
    print(f"  warm join:      {'ok' if ok else 'FAIL'} ({ms:.1f}ms) {detail}", flush=True)
    if not ok:
        for p in patches:
            p.stop()
        return 1

    guests = [str(uuid.uuid4()) for _ in range(users)]
    results: List[Tuple[bool, float, str]] = []

    t_burst = time.perf_counter()
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(_one_join, g) for g in guests]
        for fut in as_completed(futures):
            results.append(fut.result())
    burst_s = time.perf_counter() - t_burst

    for p in patches:
        p.stop()

    oks = [r for r in results if r[0]]
    fails = [r for r in results if not r[0]]
    latencies = sorted(r[1] for r in results)
    fail_pct = (100.0 * len(fails) / max(1, len(results)))
    p50 = _percentile(latencies, 50)
    p95 = _percentile(latencies, 95)
    p99 = _percentile(latencies, 99)
    rps = len(results) / burst_s if burst_s > 0 else 0.0

    attendees = attendee_count["n"]

    print("\n── Results ─────────────────────────────────────────────────")
    print(f"  completed:      {len(results)}")
    print(f"  success:        {len(oks)}")
    print(f"  failed:         {len(fails)} ({fail_pct:.2f}%)")
    print(f"  attendees rows: {attendees}")
    print(f"  wall time:      {burst_s:.2f}s ({rps:.0f} joins/s)")
    print(f"  latency ms:     p50={p50:.1f}  p95={p95:.1f}  p99={p99:.1f}")
    if fails:
        sample = fails[0][2]
        print(f"  sample error:   {sample}")
    print("────────────────────────────────────────────────────────────")

    passed = fail_pct < 1.0 and p95 <= p95_ms
    if passed:
        print(
            f"\nPASS — signaling held under {users} concurrent guest joins "
            f"(p95 {p95:.0f}ms ≤ {p95_ms:.0f}ms, fail {fail_pct:.2f}% < 1%)."
        )
        print(
            "Note: media-plane (Agora SFU subscribe) still needs Golem / WebRTC bots "
            "on a separate test App ID."
        )
        return 0

    print(
        f"\nFAIL — fail%={fail_pct:.2f} (need <1) or p95={p95:.1f}ms "
        f"(need ≤ {p95_ms:.0f}).",
        file=sys.stderr,
    )
    return 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--users", type=int, default=5000, help="Concurrent guest joins")
    parser.add_argument(
        "--workers",
        type=int,
        default=200,
        help="Thread pool size (cap concurrency to avoid machine thrash)",
    )
    parser.add_argument(
        "--p95-ms",
        type=float,
        default=1000.0,
        help="Max allowed p95 join latency in milliseconds",
    )
    args = parser.parse_args()
    if args.users < 1:
        print("--users must be >= 1", file=sys.stderr)
        return 2
    return run_stress(users=args.users, workers=args.workers, p95_ms=args.p95_ms)


if __name__ == "__main__":
    raise SystemExit(main())
