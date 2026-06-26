"""Create (or reset) the Coach Hub dev access code + optional demo fixtures.

Usage (from apps/api/):

    # Mint / reset the shared dev code (enter in app → Join Community):
    python -m scripts.seed_coach_hub_dev

    # Reset so another account can claim the same code:
    python -m scripts.seed_coach_hub_dev --reset

    # After you've claimed, seed program / check-in / live demo data:
    python -m scripts.seed_coach_hub_dev --seed-fixtures --profile-id <uuid>

Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

from app.services.coaching_client import attach_entitlement_to_profile
from app.services.coaching_dev_access import (
    configured_dev_coach_handle,
    ensure_dev_entitlement,
    format_dev_claim_code,
    seed_hub_fixtures,
)


def main() -> int:
    parser = argparse.ArgumentParser(description="Coach Hub dev access + fixtures")
    parser.add_argument(
        "--coach-handle",
        default=configured_dev_coach_handle(),
        help="Coach storefront handle (default: arjunkulkarni)",
    )
    parser.add_argument(
        "--reset",
        action="store_true",
        help="Clear profile/client link so the code can be claimed again",
    )
    parser.add_argument(
        "--seed-fixtures",
        action="store_true",
        help="Seed program, check-in, live session for a linked profile",
    )
    parser.add_argument(
        "--profile-id",
        help="FitFo profile UUID (required with --seed-fixtures or --link-profile)",
    )
    parser.add_argument(
        "--link-profile",
        action="store_true",
        help="Attach the dev entitlement to --profile-id (skips in-app claim)",
    )
    args = parser.parse_args()

    try:
        info = ensure_dev_entitlement(
            coach_handle=args.coach_handle,
            reset_claim=args.reset,
        )
    except Exception as exc:
        print(f"Failed to create dev entitlement: {exc}", file=sys.stderr)
        return 1

    code_display = info["claim_code_display"]
    print(f"\nCoach Hub dev access code: {code_display}")
    print(f"Coach: {info['coach_name']} (@{info['coach_handle']})")
    print("\nIn the FitFo app:")
    print("  Community tab → Join a Coaching Community → enter the code above")
    print("  (or Coaching → Have an access code?)\n")

    if args.link_profile:
        if not args.profile_id:
            print("--link-profile requires --profile-id", file=sys.stderr)
            return 1
        from app.services.coaching_db import get_coaching_supabase

        supa = get_coaching_supabase()
        ent = (
            supa.table("coaching_entitlements")
            .select("id, coach_id, offer_id, profile_id, client_id, access_active, email")
            .eq("id", info["entitlement_id"])
            .limit(1)
            .execute()
            .data
            or []
        )[0]
        attach_entitlement_to_profile(ent, args.profile_id.strip())
        print(f"Linked entitlement to profile {args.profile_id}")
        seed_hub_fixtures(args.profile_id.strip(), coach_id=info["coach_id"])
        print("Seeded Coach Hub demo fixtures.")
        return 0

    if args.seed_fixtures:
        if not args.profile_id:
            print("--seed-fixtures requires --profile-id", file=sys.stderr)
            return 1
        seed_hub_fixtures(args.profile_id.strip(), coach_id=info["coach_id"])
        print(f"Seeded Coach Hub demo fixtures for profile {args.profile_id}.")
        return 0

    if args.reset:
        print("Claim reset — any account can redeem this code again.")
    elif info.get("profile_id"):
        print(
            "Note: code is already claimed. Re-run with --reset to reuse, "
            "or --seed-fixtures --profile-id <uuid> to add demo data."
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
