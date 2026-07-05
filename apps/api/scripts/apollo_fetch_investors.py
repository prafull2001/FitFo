#!/usr/bin/env python3
"""Fetch VC contacts from Apollo.io and merge into vc_investor_list.json."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.services.apollo_investors import import_investors_from_apollo  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Import VC contacts from Apollo.io")
    parser.add_argument("--limit", type=int, default=100, help="Max contacts to enrich")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview matches without writing vc_investor_list.json",
    )
    args = parser.parse_args()
    result = import_investors_from_apollo(limit=args.limit, dry_run=args.dry_run)
    print(json.dumps(result.to_dict(), indent=2))


if __name__ == "__main__":
    main()
