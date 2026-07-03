#!/usr/bin/env python3
"""Send one Jacob & Nuno branded launch blast email (smoke test)."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

_API_ROOT = Path(__file__).resolve().parents[1]
if str(_API_ROOT) not in sys.path:
    sys.path.insert(0, str(_API_ROOT))

from app.services import coaching_emails, email_send  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Send one Jacob & Nuno launch blast test email."
    )
    parser.add_argument("--to", required=True, help="Recipient email address")
    parser.add_argument("--name", default="Arjun", help="First name for greeting")
    args = parser.parse_args()

    if not email_send.email_configured():
        print("RESEND_API_KEY is not configured. Set it in apps/api/.env", file=sys.stderr)
        return 1

    ok = coaching_emails.send_2on1_presale_launch_blast(
        buyer_email=args.to.strip(),
        body_text="",
        name=args.name,
    )
    if ok:
        print(f"Sent Jacob & Nuno launch email to {args.to}")
        return 0
    print(f"Failed to send to {args.to} — check API logs.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
