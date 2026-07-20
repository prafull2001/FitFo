#!/usr/bin/env python3
"""
Verify Telnyx Verify OTP env on the droplet without printing secrets.

Usage:
  cd /opt/FitFo/apps/api
  ./venv/bin/python check_telnyx_verify_env.py

Exit 0: OTP_PROVIDER=telnyx vars present and Telnyx accepts a probe verify
profile fetch (or credentials authenticate). Exit 1 on missing/misconfigured.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path


def main() -> int:
    env_path = Path(__file__).resolve().parent / ".env"
    if env_path.exists():
        from dotenv import load_dotenv

        load_dotenv(env_path, override=False)

    provider = (os.environ.get("OTP_PROVIDER") or "telnyx").strip().lower()
    key = (os.environ.get("TELNYX_API_KEY") or "").strip()
    profile = (os.environ.get("TELNYX_VERIFY_PROFILE_ID") or "").strip()

    print(f"Loaded .env from: {env_path} (exists={env_path.exists()})")
    print(f"OTP_PROVIDER: {provider or '(default telnyx)'}")
    print(
        "TELNYX_API_KEY: "
        f"len={len(key)} suffix={key[-4:] if len(key) >= 4 else '(short/empty)'}"
    )
    print(
        "TELNYX_VERIFY_PROFILE_ID: "
        f"len={len(profile)} "
        f"suffix={profile[-8:] if len(profile) >= 8 else profile!r}"
    )

    if provider == "twilio":
        print("OTP_PROVIDER=twilio — Telnyx Verify is not used. OK for rollback.")
        return 0

    missing = []
    if not key:
        missing.append("TELNYX_API_KEY")
    if not profile:
        missing.append("TELNYX_VERIFY_PROFILE_ID")
    if missing:
        print("ERROR: missing:", ", ".join(missing))
        print(
            "Add them to apps/api/.env on this host, then restart the API "
            "(e.g. systemctl restart fitfo-api)."
        )
        return 1

    try:
        import httpx
    except ImportError:
        print("ERROR: httpx not installed in this venv")
        return 1

    # Lightweight auth check — list verify profiles (does not send SMS).
    url = "https://api.telnyx.com/v2/verify_profiles"
    try:
        response = httpx.get(
            url,
            headers={"Authorization": f"Bearer {key}"},
            timeout=10.0,
        )
    except Exception as exc:  # noqa: BLE001
        print("ERROR: network call to Telnyx failed:", type(exc).__name__)
        return 1

    print(f"Telnyx GET /v2/verify_profiles → HTTP {response.status_code}")
    if response.status_code in (401, 403):
        print("ERROR: API key rejected by Telnyx. Rotate/regenerate TELNYX_API_KEY.")
        return 1
    if response.status_code >= 400:
        print("ERROR: unexpected Telnyx status (not printing body).")
        return 1

    # Confirm the configured profile id appears when listing is available.
    try:
        payload = response.json()
        rows = payload.get("data") if isinstance(payload, dict) else None
        if isinstance(rows, list):
            ids = {
                str(row.get("id") or "")
                for row in rows
                if isinstance(row, dict)
            }
            if ids and profile not in ids:
                print(
                    "WARN: TELNYX_VERIFY_PROFILE_ID not found in listed profiles. "
                    "Double-check the UUID in Mission Control → Verify."
                )
            elif profile in ids:
                print("OK: verify profile id found in Telnyx account.")
    except ValueError:
        pass

    print("OK: Telnyx API key accepted.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
