"""Create (or refresh) a hidden FitFo test coach + mint client claim codes.

The coach is active (can log into Coach Hub) but ``listed_in_discover=false``
so they never appear in the mobile Discover shelf.

Usage (from apps/api/):

    # Create/update coach + print login (uses env defaults)
    python -m scripts.setup_test_coach

    # Mint 5 unclaimed codes you can text/email to testers
    python -m scripts.setup_test_coach --mint-codes 5

    # Reset password on an existing test coach
    python -m scripts.setup_test_coach --password 'YourNewPass123'

Env (optional overrides):

    COACHING_TEST_COACH_EMAIL=test-coach@fitfo.app
    COACHING_TEST_COACH_PASSWORD=...
    COACHING_TEST_COACH_HANDLE=fitfotest
    COACHING_TEST_COACH_NAME=FitFo Test
    FITFO_WEB_ORIGIN=http://localhost:3000

Requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY and migration 154.
"""

from __future__ import annotations

import argparse
import os
import secrets
import string
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

from app.services.admin_managed_codes import mint_coaching_claim_code
from app.services.coaching_auth import hash_password
from app.services.coaching_community import ensure_default_community
from app.services.coaching_db import get_coaching_supabase

DEFAULT_EMAIL = "test-coach@fitfo.app"
DEFAULT_HANDLE = "fitfotest"
DEFAULT_NAME = "FitFo Test"
DEFAULT_BRAND = "FitFo Test Lab"


def _env(name: str, default: str) -> str:
    return (os.environ.get(name) or default).strip()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _generate_password(length: int = 14) -> str:
    alphabet = string.ascii_letters + string.digits
    return "".join(secrets.choice(alphabet) for _ in range(length))


def _format_code(code: str) -> str:
    raw = (code or "").strip().upper().replace("-", "").replace(" ", "")
    if len(raw) == 8:
        return f"{raw[:4]}-{raw[4:]}"
    return raw


def _fetch_by_email(email: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select(
            "id, name, email, handle, brand_name, active, listed_in_discover, "
            "password_hash"
        )
        .eq("email", email)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def _fetch_by_handle(handle: str) -> Optional[Dict[str, Any]]:
    rows = (
        get_coaching_supabase()
        .table("coaching_coaches")
        .select(
            "id, name, email, handle, brand_name, active, listed_in_discover, "
            "password_hash"
        )
        .eq("handle", handle)
        .limit(1)
        .execute()
        .data
        or []
    )
    return rows[0] if rows else None


def ensure_test_coach(
    *,
    email: str,
    handle: str,
    name: str,
    brand_name: str,
    password: Optional[str],
    reset_password: bool,
) -> tuple[Dict[str, Any], Optional[str]]:
    """Upsert the test coach. Returns (coach_row, plaintext_password_if_set)."""
    supa = get_coaching_supabase()
    existing = _fetch_by_email(email) or _fetch_by_handle(handle)
    plaintext: Optional[str] = None

    if existing:
        patch: Dict[str, Any] = {
            "name": name,
            "email": email,
            "handle": handle,
            "brand_name": brand_name,
            "active": True,
            "listed_in_discover": False,
            "updated_at": _now_iso(),
        }
        if reset_password or password or not existing.get("password_hash"):
            plaintext = password or _generate_password()
            patch["password_hash"] = hash_password(plaintext)
            patch["password_set_at"] = _now_iso()
        updated = (
            supa.table("coaching_coaches")
            .update(patch)
            .eq("id", existing["id"])
            .execute()
            .data
            or []
        )
        row = updated[0] if updated else {**existing, **patch}
        return row, plaintext

    plaintext = password or _generate_password()
    payload = {
        "name": name,
        "email": email,
        "handle": handle,
        "brand_name": brand_name,
        "active": True,
        "listed_in_discover": False,
        "password_hash": hash_password(plaintext),
        "password_set_at": _now_iso(),
    }
    inserted = supa.table("coaching_coaches").insert(payload).execute().data or []
    if not inserted:
        raise RuntimeError("Could not create test coach.")
    return inserted[0], plaintext


def mint_codes(community_id: str, count: int) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for i in range(count):
        result = mint_coaching_claim_code(
            community_id=community_id,
            email=f"tester+{secrets.token_hex(3)}@fitfo.app",
            notes="setup_test_coach mint",
        )
        out.append(result)
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Hidden FitFo test coach + claim codes")
    parser.add_argument(
        "--email",
        default=_env("COACHING_TEST_COACH_EMAIL", DEFAULT_EMAIL),
    )
    parser.add_argument(
        "--handle",
        default=_env("COACHING_TEST_COACH_HANDLE", DEFAULT_HANDLE),
    )
    parser.add_argument(
        "--name",
        default=_env("COACHING_TEST_COACH_NAME", DEFAULT_NAME),
    )
    parser.add_argument(
        "--brand",
        default=_env("COACHING_TEST_COACH_BRAND", DEFAULT_BRAND),
    )
    parser.add_argument(
        "--password",
        default=_env("COACHING_TEST_COACH_PASSWORD", "") or None,
        help="Set/reset Coach Hub password (generated if omitted on create)",
    )
    parser.add_argument(
        "--reset-password",
        action="store_true",
        help="Always rotate password even if one already exists",
    )
    parser.add_argument(
        "--mint-codes",
        type=int,
        default=0,
        metavar="N",
        help="Mint N unclaimed client access codes",
    )
    args = parser.parse_args()

    email = args.email.strip().lower()
    handle = args.handle.strip().lower()
    if not email or not handle:
        print("email and handle are required", file=sys.stderr)
        return 1

    try:
        coach, plaintext = ensure_test_coach(
            email=email,
            handle=handle,
            name=args.name.strip(),
            brand_name=args.brand.strip(),
            password=args.password,
            reset_password=args.reset_password,
        )
    except Exception as exc:
        print(f"Failed to create/update test coach: {exc}", file=sys.stderr)
        print(
            "Hint: apply sql/154_coaching_coach_listed_in_discover.sql if column missing.",
            file=sys.stderr,
        )
        return 1

    community = ensure_default_community(
        str(coach["id"]),
        coach_name=coach.get("brand_name") or coach.get("name"),
        access_source="manual",
    )
    if not community:
        print("Coach created but default community failed.", file=sys.stderr)
        return 1

    web_origin = _env("FITFO_WEB_ORIGIN", "http://localhost:3000").rstrip("/")
    print("\n=== FitFo test coach (hidden from Discover) ===")
    print(f"Coach ID:     {coach['id']}")
    print(f"Name:         {coach.get('brand_name') or coach.get('name')}")
    print(f"Handle:       @{handle}  (storefront only — not in Discover)")
    print(f"Email:        {email}")
    if plaintext:
        print(f"Password:     {plaintext}")
    else:
        print("Password:     (unchanged — pass --password or --reset-password to rotate)")
    print(f"Community:    {community.get('name')} ({community['id']})")
    print(f"Coach login:  {web_origin}/coaching/dashboard")
    print("Discover:     listed_in_discover=false")

    if args.mint_codes > 0:
        try:
            codes = mint_codes(str(community["id"]), args.mint_codes)
        except Exception as exc:
            print(f"\nFailed to mint codes: {exc}", file=sys.stderr)
            return 1
        print(f"\n=== {len(codes)} claim codes (send to testers) ===")
        print("In the FitFo app: Community → Join a Coaching Community → enter code\n")
        for row in codes:
            display = _format_code(str(row.get("claim_code") or ""))
            print(f"  {display}")
        print()

    print("Mint more anytime:")
    print(f"  python -m scripts.setup_test_coach --mint-codes 5")
    print("Or from Coach Hub while logged in: Clients → Add client → Invite.")
    print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
