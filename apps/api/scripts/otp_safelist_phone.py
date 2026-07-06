#!/usr/bin/env python3
"""
Add a phone number to Twilio Verify Safe List so OTP can be delivered even when
geo permissions or Fraud Guard would otherwise block it.

Usage (on the API host with .env loaded):
  cd apps/api
  ./venv/bin/python scripts/otp_safelist_phone.py +639171234567

Also enable the country in Twilio Console → Verify → Geo permissions (SMS →
Allow all traffic). Safe list is for one-off support tickets; enabling PH (or
any country) fixes signups for everyone there.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv

load_dotenv(ROOT / ".env", override=False)


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: otp_safelist_phone.py +E164_NUMBER", file=sys.stderr)
        return 1

    phone = sys.argv[1].strip()
    from app.services import twilio_verify

    try:
        result = twilio_verify.add_phone_to_verify_safe_list(phone)
    except ValueError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"ERROR: Twilio safelist failed: {exc}", file=sys.stderr)
        print(
            "If the number is already listed, retry send-otp. Otherwise enable the "
            "country in Verify → Geo permissions.",
            file=sys.stderr,
        )
        return 1

    print(f"OK: added {result['phone_number']} to Verify Safe List (sid={result.get('sid')})")
    print(
        "Next: Twilio Console → Verify → Settings → Geo permissions → "
        "enable SMS for their country (e.g. Philippines → Allow all traffic)."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
