from __future__ import annotations

"""
Send the V2 launch win-back push to churned trial users who still have the app.

Usage:
    cd apps/api
    python -m app.scripts.send_v2_winback_push --dry-run
    python -m app.scripts.send_v2_winback_push --limit 100
    python -m app.scripts.send_v2_winback_push

Loads `apps/api/.env` automatically. Sends are idempotent — re-running skips
users who already received this campaign for their subscription row.
"""

import argparse
import json
import logging
import sys
from pathlib import Path

from dotenv import load_dotenv

_BACKEND_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(_BACKEND_ROOT / ".env", override=True)

from app.services.winback_campaign import (  # noqa: E402
    send_v2_launch_winback_notifications,
    winback_result_to_dict,
)


def _configure_logging() -> None:
    logging.basicConfig(
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        level=logging.INFO,
    )


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Send V2 launch win-back push to churned trial users.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Count eligible users and log who would receive a push without sending.",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=None,
        metavar="N",
        help="Cap how many eligible users to process (useful for staged rollout).",
    )
    args = parser.parse_args()
    _configure_logging()

    result = send_v2_launch_winback_notifications(
        dry_run=args.dry_run,
        limit=args.limit,
    )
    print(json.dumps(winback_result_to_dict(result), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
