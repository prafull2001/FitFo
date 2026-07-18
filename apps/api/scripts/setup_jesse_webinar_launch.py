"""One-shot setup for Jesse's July 18, 2026 launch webinar.

Creates the WEBINAR20 discount link, enables automated follow-up DMs on today's
live session, and prints a status summary.

Usage (from ``apps/api/``):

    python -m scripts.setup_jesse_webinar_launch
    python -m scripts.setup_jesse_webinar_launch --dry-run
    python -m scripts.setup_jesse_webinar_launch --session-id <uuid>
    python -m scripts.setup_jesse_webinar_launch --trigger-now   # end-of-session DMs now

Requires ``apps/api/.env`` with Supabase + Stripe keys.
"""

from __future__ import annotations

import argparse
import sys
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

JESSE_COACH_ID = "3ef00ea6-a318-4c0c-a5a1-1cbc3e91dac0"
JESSE_HANDLE = "jesse"
DISCOUNT_CODE = "COACHING20"
DISCOUNT_PCT = 20
_ET = ZoneInfo("America/New_York")

ATTENDED_MESSAGE = (
    "Yo {name}, thank you for hopping on the live today. I want to make this "
    "shit as good as fucking possible so I'd love to hear any feedback and "
    "questions you have.\n\n"
    "If you're ready to join the community, here's 20% off your first month: "
    "https://fitfo.app/jesse?discount=COACHING20"
)

NO_SHOW_MESSAGE = (
    "Yo {name}, saw you signed up but couldn't make the call. You can still "
    "watch the replay in the live library — and here's 20% off if you want in: "
    "https://fitfo.app/jesse?discount=COACHING20"
)


def _today_et() -> date:
    return datetime.now(timezone.utc).astimezone(_ET).date()


def _lookup_coach() -> Dict[str, Any]:
    from app.services.coaching_db import get_coaching_supabase

    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select("id, handle, name, brand_name, active, presale_enabled, launch_at")
        .eq("id", JESSE_COACH_ID)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        rows = (
            get_coaching_supabase()
            .table("coaching_coaches")
            .select("id, handle, name, brand_name, active, presale_enabled, launch_at")
            .eq("handle", JESSE_HANDLE)
            .limit(1)
            .execute()
            .data
            or []
        )
    if not rows:
        raise RuntimeError("Jesse coach row not found")
    return rows[0]


def _find_session(coach_id: str, session_id: Optional[str]) -> Dict[str, Any]:
    from app.services.coaching_db import get_coaching_supabase

    supa = get_coaching_supabase()
    if session_id:
        rows = (
            supa.table("coaching_live_sessions")
            .select("id, coach_id, title, status, scheduled_start_at, started_at, ended_at, is_public")
            .eq("id", session_id)
            .limit(1)
            .execute()
            .data
            or []
        )
        if not rows:
            raise RuntimeError(f"session_not_found: {session_id}")
        if str(rows[0].get("coach_id")) != coach_id:
            raise RuntimeError("session_not_for_jesse")
        return rows[0]

    today = _today_et()
    rows: List[Dict[str, Any]] = (
        supa.table("coaching_live_sessions")
        .select("id, coach_id, title, status, scheduled_start_at, started_at, ended_at, is_public")
        .eq("coach_id", coach_id)
        .order("scheduled_start_at", desc=True)
        .limit(20)
        .execute()
        .data
        or []
    )
    if not rows:
        raise RuntimeError("no_sessions_for_jesse")

    def _session_day(row: Dict[str, Any]) -> Optional[date]:
        for key in ("started_at", "scheduled_start_at", "ended_at"):
            raw = row.get(key)
            if not raw:
                continue
            try:
                dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                return dt.astimezone(_ET).date()
            except ValueError:
                continue
        return None

    today_rows = [r for r in rows if _session_day(r) == today]
    pool = today_rows or rows

    for prefer in ("live", "scheduled", "ended"):
        for row in pool:
            if str(row.get("status") or "").lower() == prefer:
                return row
    return pool[0]


def _ensure_discount(coach: Dict[str, Any], *, dry_run: bool) -> Dict[str, Any]:
    from app.services import coaching_promo
    from app.services.coaching_db import get_coaching_supabase
    from app.services import stripe_billing

    coach_id = str(coach["id"])
    handle = str(coach.get("handle") or JESSE_HANDLE)
    existing = coaching_promo.list_discount_links(coach_id, handle=handle)
    for row in existing:
        if str(row.get("code") or "").upper() == DISCOUNT_CODE:
            print(f"  discount link already exists: {row.get('url')}")
            return row

    url = coaching_promo.discount_link_url(handle=handle, code=DISCOUNT_CODE)
    if dry_run:
        print(f"  [dry-run] would create discount link: {url}")
        return {"code": DISCOUNT_CODE, "url": url, "active": True}

    if stripe_billing.is_configured():
        created = coaching_promo.create_discount_link(
            coach_id,
            handle=handle,
            code=DISCOUNT_CODE,
            discount_pct=DISCOUNT_PCT,
            discount_duration_months=1,
            notes="Jesse launch webinar Jul 18 2026",
        )
        print(f"  created discount link (Stripe coupon): {created.get('url')}")
        return created

    # Local env often lacks COACHING_STRIPE_SECRET_KEY; prod API lazily creates the
    # Stripe coupon on first checkout when stripe_coupon_id is null.
    print("  Stripe not configured locally — inserting promo row in Supabase")
    inserted = (
        get_coaching_supabase()
        .table("coaching_promo_codes")
        .insert(
            {
                "coach_id": coach_id,
                "code": DISCOUNT_CODE,
                "kind": "discount",
                "discount_pct": DISCOUNT_PCT,
                "discount_duration_months": 1,
                "applies_to_tier": "any",
                "used_count": 0,
                "active": True,
                "notes": "Jesse launch webinar Jul 18 2026",
                "created_by": "coach",
            }
        )
        .execute()
        .data
        or []
    )
    row = inserted[0] if inserted else {}
    out = coaching_promo._row_public(row, handle=handle) if row else {"code": DISCOUNT_CODE, "url": url}
    print(f"  created discount link: {out.get('url')}")
    return out


def _primary_offer(coach_id: str) -> Optional[Dict[str, Any]]:
    from app.services import webinar_followup

    offers = webinar_followup.list_active_offers(coach_id)
    return offers[0] if offers else None


def _configure_followup(
    coach_id: str,
    session: Dict[str, Any],
    offer: Dict[str, Any],
    *,
    dry_run: bool,
) -> Dict[str, Any]:
    from app.services import webinar_followup

    session_id = str(session["id"])
    if dry_run:
        print(f"  [dry-run] would enable follow-up on session {session_id}")
        print(f"    offer: {offer.get('name')} ({offer.get('id')})")
        return {"live_session_id": session_id, "enabled": True}

    config = webinar_followup.upsert_config(
        coach_id,
        session_id,
        enabled=True,
        coaching_offer_id=str(offer["id"]),
        message_copy=ATTENDED_MESSAGE,
        no_show_message_copy=NO_SHOW_MESSAGE,
    )
    print(f"  follow-up enabled on session {session_id}")
    return config


def _print_summary(
    coach: Dict[str, Any],
    session: Dict[str, Any],
    offer: Dict[str, Any],
    discount: Dict[str, Any],
    config: Dict[str, Any],
) -> None:
    print("\n── Jesse webinar launch setup ────────────────────────────────")
    print(f"Coach:     {coach.get('brand_name') or coach.get('name')} (@{coach.get('handle')})")
    print(f"Session:   {session.get('title')} [{session.get('status')}]")
    print(f"Session ID:{session.get('id')}")
    print(f"Offer:     {offer.get('name')} (slug={offer.get('slug')})")
    print(f"Discount:  {discount.get('url') or discount.get('code')} ({DISCOUNT_PCT}% off, first month)")
    print(f"Follow-up: {'enabled' if config.get('enabled') else 'disabled'}")
    print("\nWhen Jesse ends the live:")
    print("  • Attendees with FitFo accounts get a DM in Coach Hub")
    print("  • Outreach tab tracks interested / clicked / converted")
    print("  • Message includes the WEBINAR20 link")
    print("\nDashboard: https://fitfo.app/coaching/dashboard → Outreach")
    print("──────────────────────────────────────────────────────────────\n")


def main() -> int:
    parser = argparse.ArgumentParser(description="Set up Jesse launch webinar")
    parser.add_argument("--dry-run", action="store_true", help="Print actions without writing")
    parser.add_argument("--session-id", default=None, help="Specific live session UUID")
    parser.add_argument(
        "--trigger-now",
        action="store_true",
        help="Run follow-up campaign immediately (as if session ended)",
    )
    args = parser.parse_args()

    print("Jesse webinar launch setup", flush=True)
    if args.dry_run:
        print("  mode: DRY RUN", flush=True)

    try:
        coach = _lookup_coach()
        coach_id = str(coach["id"])
        print(f"\nCoach OK: {coach.get('handle')} ({coach_id})")

        session = _find_session(coach_id, args.session_id)
        print(
            f"Session: {session.get('title')} — {session.get('status')} "
            f"(id={session.get('id')})"
        )

        offer = _primary_offer(coach_id)
        if not offer:
            raise RuntimeError("no_active_offer_for_jesse — create an offer in dashboard first")
        print(f"Offer: {offer.get('name')} ({offer.get('id')})")

        print("\n1. Discount link")
        discount = _ensure_discount(coach, dry_run=args.dry_run)

        print("\n2. Webinar follow-up config")
        config = _configure_followup(coach_id, session, offer, dry_run=args.dry_run)

        if args.trigger_now and not args.dry_run:
            from app.services import webinar_followup

            print("\n3. Triggering follow-up campaign now…")
            result = webinar_followup.process_session_completion(str(session["id"]))
            if result:
                print(
                    f"  campaign={result.get('campaign_id')} status={result.get('status')} "
                    f"sent={result.get('sent_count')} failed={result.get('failed_count')}"
                )
            else:
                print("  no campaign created (follow-up disabled or no eligible attendees)")

        _print_summary(coach, session, offer, discount, config)
        return 0
    except Exception as exc:  # noqa: BLE001
        print(f"\nFAILED: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
