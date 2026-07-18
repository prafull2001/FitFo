"""During-live outreach for Jesse's launch webinar.

Runs a timer: waits until N minutes after the session went live, then sends
during-live DMs to everyone who has joined (FitFo accounts only). Keeps polling
for late joiners until the session ends or you Ctrl+C.

Usage (from ``apps/api/``):

    # Wait 5 min after go-live, then send + keep catching late joiners every 60s
    python -m scripts.run_jesse_live_outreach

    # Custom delay / session
    python -m scripts.run_jesse_live_outreach --delay-minutes 10 --session-id <uuid>

    # One-shot batch (no polling)
    python -m scripts.run_jesse_live_outreach --once

Requires ``apps/api/.env`` with Supabase credentials.
"""

from __future__ import annotations

import argparse
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

JESSE_SESSION = "7df08aec-82eb-48c0-8124-27f822b45be1"
DEFAULT_DELAY_MINUTES = 1
POLL_SECONDS = 60


def _session_status(session_id: str) -> Optional[Dict[str, Any]]:
    from app.services.coaching_db import get_coaching_supabase

    rows = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select("id, status, started_at, title")
        .eq("id", session_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _started_at(session: Dict[str, Any]) -> Optional[datetime]:
    raw = session.get("started_at")
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def _wait_until_batch_time(session_id: str, delay_minutes: int) -> None:
    while True:
        session = _session_status(session_id)
        if not session:
            raise RuntimeError(f"session_not_found: {session_id}")
        status = str(session.get("status") or "").lower()
        started = _started_at(session)
        if status == "live" and started:
            target = started.timestamp() + delay_minutes * 60
            now = datetime.now(timezone.utc).timestamp()
            if now >= target:
                print(f"Session live — batch window open ({delay_minutes} min elapsed)")
                return
            wait = min(30, target - now)
            print(
                f"Waiting for batch send… live since {started.isoformat()}, "
                f"{int(target - now)}s remaining",
                flush=True,
            )
            time.sleep(max(1, wait))
            continue
        if status in ("ended", "cancelled"):
            print(f"Session already {status} — sending batch now anyway")
            return
        print(f"Session status={status} — waiting for go-live…", flush=True)
        time.sleep(15)


def main() -> int:
    parser = argparse.ArgumentParser(description="Jesse during-live outreach timer")
    parser.add_argument("--session-id", default=JESSE_SESSION)
    parser.add_argument("--delay-minutes", type=int, default=DEFAULT_DELAY_MINUTES)
    parser.add_argument("--once", action="store_true", help="Single batch send, no polling")
    args = parser.parse_args()

    from app.services import coaching_live_outreach

    session_id = args.session_id.strip()
    delay_sec = max(0, args.delay_minutes * 60)

    print(f"Live outreach timer — session {session_id}", flush=True)
    print(f"  discount: {coaching_live_outreach.discount_code()}", flush=True)
    print(f"  batch after: {args.delay_minutes} min from go-live", flush=True)

    if not args.once:
        _wait_until_batch_time(session_id, args.delay_minutes)

    def run_batch() -> Dict[str, Any]:
        return coaching_live_outreach.send_batch_for_session(
            session_id,
            min_joined_seconds=delay_sec if delay_sec else 0,
        )

    result = run_batch()
    print(f"Batch: sent={result.get('sent')} skipped={result.get('skipped')}", flush=True)

    if args.once:
        return 0

    print(f"Polling every {POLL_SECONDS}s for late joiners (Ctrl+C to stop)…", flush=True)
    try:
        while True:
            session = _session_status(session_id)
            if session and str(session.get("status") or "").lower() == "ended":
                result = run_batch()
                print(f"Final pass: sent={result.get('sent')}", flush=True)
                break
            time.sleep(POLL_SECONDS)
            result = run_batch()
            if result.get("sent"):
                print(f"Late joiners: sent={result.get('sent')}", flush=True)
    except KeyboardInterrupt:
        print("\nStopped.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
