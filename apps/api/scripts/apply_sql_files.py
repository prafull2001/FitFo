#!/usr/bin/env python3
"""Apply one or more SQL migration files to Supabase Postgres.

Requires SUPABASE_DB_URL in apps/api/.env, e.g.:
  postgresql://postgres.[project-ref]:[password]@aws-0-....pooler.supabase.com:6543/postgres
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from dotenv import load_dotenv

_BACKEND_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_BACKEND_ROOT / ".env", override=True)


def _resolve_db_url() -> str:
    import os

    for key in ("SUPABASE_DB_URL", "DATABASE_URL", "POSTGRES_URL"):
        value = (os.environ.get(key) or "").strip()
        if value:
            return value
    raise SystemExit(
        "Missing database URL. Set SUPABASE_DB_URL in apps/api/.env "
        "(Supabase → Project Settings → Database → Connection string)."
    )


def apply_files(paths: list[Path]) -> None:
    try:
        import psycopg
    except ImportError as exc:
        raise SystemExit(
            "psycopg is required. Run: pip install 'psycopg[binary]>=3.2.0'"
        ) from exc

    db_url = _resolve_db_url()
    for path in paths:
        sql = path.read_text(encoding="utf-8").strip()
        if not sql:
            continue
        print(f"Applying {path.name}…")
        with psycopg.connect(db_url, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
        print(f"  OK: {path.name}")

    print("Done.")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "files",
        nargs="*",
        type=Path,
        help="SQL files to apply (default: pending friend/calendar migrations)",
    )
    args = parser.parse_args(argv)

    default_files = [
        _BACKEND_ROOT / "sql" / "111_friend_requests.sql",
        _BACKEND_ROOT / "sql" / "112_live_leaderboard_visibility.sql",
        _BACKEND_ROOT / "sql" / "204_community_programming.sql",
        _BACKEND_ROOT / "sql" / "205_community_program_change_requests.sql",
    ]
    paths = args.files or default_files
    missing = [path for path in paths if not path.is_file()]
    if missing:
        for path in missing:
            print(f"File not found: {path}", file=sys.stderr)
        return 1

    apply_files(paths)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
