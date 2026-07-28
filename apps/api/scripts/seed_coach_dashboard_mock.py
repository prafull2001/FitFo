"""Wipe + reseed a coach dashboard with rich mock clients.

Usage (from apps/api/):

    python -m scripts.seed_coach_dashboard_mock
    python -m scripts.seed_coach_dashboard_mock --email prafull@fitfo.app --clients 17
    python -m scripts.seed_coach_dashboard_mock --dry-run
    python -m scripts.seed_coach_dashboard_mock --skip-wipe

Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent.parent / ".env", override=True)

from app.services.coaching_dashboard_mock_seed import (
    DEFAULT_CLIENT_COUNT,
    DEFAULT_COACH_EMAIL,
    seed_mock_dashboard,
    summarize,
)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Seed a coach dashboard with mock clients / check-ins / DMs / programs"
    )
    parser.add_argument(
        "--email",
        default=DEFAULT_COACH_EMAIL,
        help=f"Coach login email (default: {DEFAULT_COACH_EMAIL})",
    )
    parser.add_argument(
        "--clients",
        type=int,
        default=DEFAULT_CLIENT_COUNT,
        help=f"Number of mock clients (default: {DEFAULT_CLIENT_COUNT})",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Print plan only; no writes",
    )
    parser.add_argument(
        "--skip-wipe",
        action="store_true",
        help="Do not delete prior mock seed data before creating",
    )
    args = parser.parse_args()

    if args.clients < 1 or args.clients > 100:
        print("--clients must be between 1 and 100", file=sys.stderr)
        return 1

    try:
        summary = seed_mock_dashboard(
            email=args.email.strip().lower(),
            client_count=args.clients,
            wipe=not args.skip_wipe,
            dry_run=args.dry_run,
        )
    except LookupError as exc:
        print(f"Failed: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001
        print(f"Failed: {exc}", file=sys.stderr)
        return 1

    print(summarize(summary))
    if args.dry_run:
        print("\nRe-run without --dry-run to write.")
    else:
        print(
            "\nLog into Coach Hub as the coach email to see roster, inbox, "
            "check-ins, and programs."
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
