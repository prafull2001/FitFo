"""Send the full 31-email drip to one address for internal approval.

Renders every day with the real production renderer and sends them one at a
time, so you can read the whole sequence in an inbox exactly as a lead would.
Nothing is written to coaching_lead_drip_state and no lead is enrolled: this is
a preview send, not a campaign.

    cd apps/api
    .venv/bin/python scripts/send_drip_approval_set.py --to vivaan@fitfo.app

Options:
    --coach HANDLE   render as a specific coach's storefront (default: the
                     platform Jacob & Nuno 2:1 funnel)
    --days 1,2,5     send only these days (default: all 31)
    --name Sam       the first name to personalise with
    --dry-run        render everything and print a summary, send nothing

Requires RESEND_API_KEY (and SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY when
--coach is used, to load that coach's row).
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parents[1] / ".env", override=False)

from app.services import coaching_drip_offers as offers  # noqa: E402
from app.services import email_send  # noqa: E402
from app.services.coaching_drip_emails import (  # noqa: E402
    DRIP_TOTAL_DAYS,
    build_drip_email,
    sample_context,
)

_JACOB_PHOTO = "https://www.fitfo.app/assets/team/jacob1.jpeg"


def _parse_days(raw: str | None) -> list[int]:
    if not raw:
        return list(range(1, DRIP_TOTAL_DAYS + 1))
    out: list[int] = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        day = int(part)
        if not 1 <= day <= DRIP_TOTAL_DAYS:
            raise SystemExit(f"day {day} is outside 1..{DRIP_TOTAL_DAYS}")
        out.append(day)
    return out


def _context_for(day: int, args):
    """Build the day's context. Uses the real coach row when --coach is given."""
    if args.coach:
        from app.services import coaching_lead_drip

        # preview_day does the full real lookup (coach row, offer, promo code)
        # without writing anything, so an approval send matches a live send.
        rendered = coaching_lead_drip.preview_day(
            day, coach_handle=args.coach, name=args.name
        )
        return None, rendered

    ctx = sample_context(
        day, is_jn_duo=True, coach_photo_url=_JACOB_PHOTO, first_name=args.name
    )
    ctx.offer = offers.drip_offer_for(day, is_jn_duo=True)
    ctx.promo_code = (
        offers.code_for(scope="jn2on1", tier=ctx.offer.code_suffix)
        if ctx.offer.code_suffix
        else None
    )
    ctx.cta_url = "https://www.fitfo.app/coaching/jacob-and-nuno" + (
        f"?discount={ctx.promo_code}" if ctx.promo_code else ""
    )
    return ctx, None


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--to", required=True, help="address to send the set to")
    ap.add_argument("--coach", default=None, help="coach handle, e.g. jesse")
    ap.add_argument("--days", default=None, help="comma-separated day numbers")
    ap.add_argument("--name", default="Sam", help="first name to personalise with")
    ap.add_argument("--delay", type=float, default=1.5, help="seconds between sends")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    days = _parse_days(args.days)

    # The JN funnel only advertises a discount once its checkout can redeem one.
    # For an approval send we want to SEE the offers, so turn the guard on for
    # this process only.
    offers.JN_OFFER_REDEEMABLE = True

    if not args.dry_run and not email_send.email_configured():
        print(
            "RESEND_API_KEY is not set.\n"
            "Add it to apps/api/.env (or export it) and run again, "
            "or pass --dry-run to render without sending.",
            file=sys.stderr,
        )
        return 2

    sent = 0
    failed = 0
    for day in days:
        ctx, prerendered = _context_for(day, args)
        if prerendered is not None:
            subject, html, text = (
                prerendered["subject"],
                prerendered["html"],
                prerendered.get("text") or "",
            )
        else:
            email = build_drip_email(ctx)
            subject, html, text = email.subject, email.html, email.text

        # Prefix so 31 messages in one inbox stay readable and sortable.
        tagged = f"[Day {day:02d}] {subject}"

        if args.dry_run:
            print(f"  day {day:2d}  {len(html):>6}b  {tagged}")
            sent += 1
            continue

        try:
            email_send.send_email(to=args.to, subject=tagged, html=html, text=text)
            print(f"  sent day {day:2d}  {tagged}")
            sent += 1
        except Exception as exc:  # keep going: one bad day shouldn't stop the set
            failed += 1
            print(f"  FAILED day {day:2d}: {exc}", file=sys.stderr)

        time.sleep(max(0.0, args.delay))

    label = "rendered" if args.dry_run else "sent"
    print(f"\n{label} {sent}/{len(days)} to {args.to}" + (f", {failed} failed" if failed else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
