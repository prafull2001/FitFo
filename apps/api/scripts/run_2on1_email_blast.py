#!/usr/bin/env python3
"""Email 2:1 presale leads with the Jacob & Nuno launch template."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

_API_ROOT = Path(__file__).resolve().parents[1]
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from app.services import email_send  # noqa: E402
from app.services.coaching_2on1_blast import (  # noqa: E402
    count_email_candidates,
    run_email_blast,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Blast Jacob & Nuno launch email to presale leads.")
    parser.add_argument(
        "--source",
        default="jacob-and-nuno",
        help="Offer source filter (default: jacob-and-nuno)",
    )
    parser.add_argument(
        "--all",
        action="store_true",
        help="Include leads already emailed (default: unsent only)",
    )
    parser.add_argument(
        "--include-card",
        action="store_true",
        help="Include leads who already put a card down (default: no card only)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        help="Optional cap for staged sends",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Count audience only; do not send",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Skip confirmation prompt",
    )
    args = parser.parse_args()

    if not email_send.email_configured():
        print("RESEND_API_KEY is not configured.", file=sys.stderr)
        return 1

    only_pending = not args.all
    only_no_card = not args.include_card
    source = (args.source or "").strip() or None
    count = count_email_candidates(
        only_pending=only_pending,
        only_no_card=only_no_card,
        limit=args.limit,
        source=source,
    )

    card_scope = "no card down" if only_no_card else "any card status"
    sent_scope = "unsent" if only_pending else "all"
    print(f"Audience: {count} ({sent_scope}, {card_scope}, source={source or 'all'})")

    if count == 0:
        print("Nothing to send.")
        return 0

    if args.dry_run:
        print("Dry run — no emails sent.")
        return 0

    if not args.yes:
        answer = input(f"Send launch email to {count} people? [y/N] ").strip().lower()
        if answer not in {"y", "yes"}:
            print("Cancelled.")
            return 0

    sent, failed = run_email_blast(
        only_pending=only_pending,
        only_no_card=only_no_card,
        limit=args.limit,
        source=source,
    )
    print(f"Done: sent={sent} failed={failed}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
