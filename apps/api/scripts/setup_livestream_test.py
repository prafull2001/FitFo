"""Set up / verify a local livestream test environment (Agora + coach hub).

Use a **separate Agora project** from production so test traffic never shares
prod App ID / certificate.

Usage (from ``apps/api/``):

    # Check Agora credentials + mint host/audience tokens
    python -m scripts.setup_livestream_test

    # Also mint / print Coach Hub claim code for a viewer account
    python -m scripts.setup_livestream_test --seed-claim

    # Start a public live room in DB (API joinable; host still joins from dashboard)
    python -m scripts.setup_livestream_test --start-public

    # Tear down any live sessions for the test coach
    python -m scripts.setup_livestream_test --end-live

Requires in ``apps/api/.env``:

    AGORA_APP_ID=...
    AGORA_APP_CERTIFICATE=...
    SUPABASE_URL=...
    SUPABASE_SERVICE_ROLE_KEY=...

Optional:

    COACHING_LIVE_TEST_COACH_HANDLE=arjunkulkarni
    COACHING_DEV_ACCESS_ENABLED=1
"""

from __future__ import annotations

import argparse
import os
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)


def _coach_handle(cli: str | None) -> str:
    return (
        (cli or "").strip().lower()
        or (os.environ.get("COACHING_LIVE_TEST_COACH_HANDLE") or "").strip().lower()
        or (os.environ.get("COACHING_DEV_CLAIM_COACH_HANDLE") or "").strip().lower()
        or "arjunkulkarni"
    )


def _check_agora() -> dict:
    from app.services import coaching_live as live

    provider = live._provider()
    live._assert_provider_ready(provider)

    channel = f"fitfo-live-test-{uuid.uuid4().hex[:10]}"
    host = live._agora_token(channel, uid=1001, role="host")
    audience = live._agora_token(channel, uid=2002, role="audience")

    app_id = (os.environ.get("AGORA_APP_ID") or "").strip()
    return {
        "provider": provider,
        "app_id": app_id,
        "app_id_preview": f"{app_id[:6]}…{app_id[-4:]}" if len(app_id) >= 12 else app_id,
        "channel": channel,
        "host_uid": host["uid"],
        "audience_uid": audience["uid"],
        "token_expires_at": host["token_expires_at"],
        "host_token_len": len(host["token"] or ""),
        "audience_token_len": len(audience["token"] or ""),
    }


def _lookup_coach(handle: str) -> dict:
    from app.services.coaching_db import get_coaching_supabase

    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, handle, name, brand_name, active")
        .eq("handle", handle)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise RuntimeError(
            f"coach_not_found: no coaching_coaches row for handle={handle!r}. "
            "Create the coach or pass --coach-handle."
        )
    return rows[0]


def _seed_claim(handle: str) -> dict:
    from app.services.coaching_dev_access import (
        ensure_dev_entitlement,
        format_dev_claim_code,
    )

    if os.getenv("COACHING_DEV_ACCESS_ENABLED", "").strip().lower() not in (
        "1",
        "true",
        "yes",
    ):
        print(
            "Note: set COACHING_DEV_ACCESS_ENABLED=1 in .env so the claim code "
            "works in the mobile app.",
            file=sys.stderr,
        )
    info = ensure_dev_entitlement(coach_handle=handle)
    return {
        "claim_code": format_dev_claim_code(info.get("claim_code_display") or info.get("claim_code")),
        "coach_name": info.get("coach_name"),
        "coach_handle": info.get("coach_handle"),
        "entitlement_id": info.get("entitlement_id"),
    }


def _start_public(coach_id: str, title: str) -> dict:
    from app.services import coaching_live as live

    session = live.start_live_session(coach_id, title=title, is_public=True)
    return {
        "session_id": session.get("id"),
        "title": session.get("title"),
        "status": session.get("status"),
        "is_public": session.get("is_public"),
        "channel": session.get("provider_channel_id"),
        "provider": session.get("provider"),
    }


def _end_live(coach_id: str) -> int:
    from app.services import coaching_live as live
    from app.services.coaching_db import get_coaching_supabase

    rows = (
        get_coaching_supabase()
        .table("coaching_live_sessions")
        .select("id, status")
        .eq("coach_id", coach_id)
        .in_("status", ["live", "scheduled"])
        .execute()
        .data
        or []
    )
    ended = 0
    for row in rows:
        try:
            live.end_live_session(coach_id, str(row["id"]))
            ended += 1
        except Exception as exc:  # noqa: BLE001 — best-effort cleanup
            print(f"  warn: could not end {row.get('id')}: {exc}", file=sys.stderr)
    return ended


def _print_smoke(handle: str, *, web_origin: str) -> None:
    print("\n── Manual smoke test ─────────────────────────────────────────")
    print("1. API: ensure AGORA_* are loaded (this script already minted tokens).")
    print(f"2. Web coach host: {web_origin}/coaching/dashboard → Calls → Go live")
    print("   (log in as the coach account for this handle)")
    print(f"3. Public watch (if public live): {web_origin}/live/{handle}")
    print("   or duo story pages: /live/jacob | /live/nuno | /live/jacob-and-nuno")
    print("4. Mobile audience: claim Coach Hub code → Coaching → Live")
    print("   (native/dev build required — Agora is null in Expo Go)")
    print("5. Chat: send a message as audience; mute from coach Calls panel")
    print("6. End live from coach UI (or re-run this script with --end-live)")
    print("──────────────────────────────────────────────────────────────\n")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Verify / seed a FitFo livestream test environment"
    )
    parser.add_argument(
        "--coach-handle",
        default=None,
        help="Coach storefront handle (default: COACHING_LIVE_TEST_COACH_HANDLE or arjunkulkarni)",
    )
    parser.add_argument(
        "--seed-claim",
        action="store_true",
        help="Mint/print Coach Hub claim code for a viewer entitlement",
    )
    parser.add_argument(
        "--start-public",
        action="store_true",
        help="Start a public live session row for the test coach",
    )
    parser.add_argument(
        "--title",
        default="Livestream test (dev)",
        help="Title used with --start-public",
    )
    parser.add_argument(
        "--end-live",
        action="store_true",
        help="End any live/scheduled sessions for the test coach",
    )
    parser.add_argument(
        "--web-origin",
        default=(os.environ.get("FITFO_WEB_ORIGIN") or "http://localhost:3000").rstrip("/"),
        help="Web origin for printed smoke URLs",
    )
    args = parser.parse_args()
    handle = _coach_handle(args.coach_handle)

    print("FitFo livestream test environment", flush=True)
    print(f"  coach handle: {handle}", flush=True)
    print(
        f"  provider:     {(os.environ.get('COACHING_LIVE_PROVIDER') or 'agora').strip()}",
        flush=True,
    )

    try:
        agora = _check_agora()
    except RuntimeError as exc:
        detail = str(exc)
        print(f"\nAgora check FAILED: {detail}", flush=True)
        if detail == "agora_not_configured":
            print(
                "\nAdd a SEPARATE Agora test project to apps/api/.env:\n"
                "  COACHING_LIVE_PROVIDER=agora\n"
                "  AGORA_APP_ID=...\n"
                "  AGORA_APP_CERTIFICATE=...\n"
                "\nSee docs/livestream-test-environment.md",
                flush=True,
            )
        elif detail == "agora_token_builder_missing":
            print(
                "\nInstall API deps: pip install agora-token-builder",
                flush=True,
            )
        return 1

    print("\nAgora OK")
    print(f"  app_id:           {agora['app_id_preview']}")
    print(f"  probe channel:    {agora['channel']}")
    print(f"  host uid:         {agora['host_uid']}")
    print(f"  audience uid:     {agora['audience_uid']}")
    print(f"  token expires:    {agora['token_expires_at']}")
    print(
        f"  tokens minted:    host={agora['host_token_len']} chars, "
        f"audience={agora['audience_token_len']} chars"
    )

    try:
        coach = _lookup_coach(handle)
    except RuntimeError as exc:
        print(f"\nCoach lookup FAILED: {exc}", file=sys.stderr)
        return 1

    print("\nCoach OK")
    print(f"  id:    {coach['id']}")
    print(f"  name:  {coach.get('brand_name') or coach.get('name')}")
    print(f"  active:{coach.get('active')}")

    if args.seed_claim:
        try:
            claim = _seed_claim(handle)
        except Exception as exc:  # noqa: BLE001
            print(f"\nClaim seed FAILED: {exc}", file=sys.stderr)
            return 1
        print("\nViewer claim code")
        print(f"  code:  {claim['claim_code']}")
        print(f"  coach: {claim['coach_name']} (@{claim['coach_handle']})")
        print("  Redeem in app: Community → Join a Coaching Community")

    if args.end_live:
        n = _end_live(str(coach["id"]))
        print(f"\nEnded {n} live/scheduled session(s).")

    if args.start_public:
        try:
            session = _start_public(str(coach["id"]), args.title)
        except Exception as exc:  # noqa: BLE001
            print(f"\nStart public live FAILED: {exc}", file=sys.stderr)
            return 1
        print("\nPublic live session started (DB)")
        print(f"  session_id: {session['session_id']}")
        print(f"  channel:    {session['channel']}")
        print(f"  status:     {session['status']}")
        print(f"  watch:      {args.web_origin}/live/{handle}")
        print(
            "  Note: video appears only after a coach publishes from the dashboard "
            "(or mobile CoachLiveBroadcast)."
        )

    _print_smoke(handle, web_origin=args.web_origin)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
