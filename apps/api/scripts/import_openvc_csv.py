#!/usr/bin/env python3
"""Import an OpenVC CSV export into vc_investor_list.json via Apollo."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv

load_dotenv(ROOT / ".env")

from app.services.openvc_import import import_openvc_csv, parse_openvc_csv


def main() -> int:
    parser = argparse.ArgumentParser(description="Import OpenVC CSV into VC outreach leads.")
    parser.add_argument("csv_path", type=Path, help="Path to OpenVC CSV export")
    parser.add_argument("--limit", type=int, default=500, help="Max funds to scan")
    parser.add_argument("--dry-run", action="store_true", help="Preview without saving")
    args = parser.parse_args()

    csv_text = args.csv_path.read_text(encoding="utf-8")
    rows = parse_openvc_csv(csv_text)
    print(f"Parsed {len(rows)} OpenVC funds from {args.csv_path}")

    result = import_openvc_csv(
        csv_text,
        limit=args.limit,
        dry_run=args.dry_run,
    )
    print(result.to_dict())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
