#!/usr/bin/env python3
"""Quick smoke test after FDC import — run from apps/api on UAT or locally.

  cd /opt/FitFo/apps/api
  source .venv/bin/activate
  python scripts/smoke_test_fdc.py

Requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (and optionally SUPABASE_DB_URL).
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

from dotenv import load_dotenv

_BACKEND_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_BACKEND_ROOT))
load_dotenv(_BACKEND_ROOT / ".env", override=True)

from app.services import fdc_foods  # noqa: E402


QUERIES = [
    "greek yogurt",
    "chicken breast",
    "oatmeal",
    "banana",
    "eggs",
]


def _resolve_db_url() -> str | None:
    for key in ("SUPABASE_DB_URL", "DATABASE_URL"):
        value = (os.environ.get(key) or "").strip()
        if value:
            return value
    return None


def _print_db_counts() -> None:
    url = _resolve_db_url()
    if not url:
        print("DB counts: skipped (set SUPABASE_DB_URL or DATABASE_URL in .env)\n")
        return

    try:
        import psycopg
    except ImportError as exc:
        print(f"DB counts: skipped (psycopg missing: {exc})\n")
        return

    print("DB counts")
    with psycopg.connect(url, autocommit=True) as conn:
        with conn.cursor() as cur:
            for table in (
                "nutrition.foods",
                "nutrition.food_nutrients",
                "nutrition.food_portions",
            ):
                cur.execute(f"select count(*) from {table}")
                print(f"  {table}: {cur.fetchone()[0]:,}")

            cur.execute(
                "select count(*) from nutrition.foods where calories_per_100g is not null"
            )
            print(f"  foods with calories: {cur.fetchone()[0]:,}")

            cur.execute(
                """
                select fdc_id, left(description, 50), calories_per_100g
                from public.search_foods('greek yogurt', 5)
                """
            )
            rows = cur.fetchall()
            print(f"  search_foods('greek yogurt', 5): {len(rows)} row(s)")
            for fdc_id, description, kcal in rows:
                print(f"    • {fdc_id} · {description} · {kcal} kcal/100g")
    print()


def _print_food(item: dict) -> None:
    macros = (
        f"{item.get('kcal_per_serving')} kcal · "
        f"P {item.get('protein_g')}g · "
        f"C {item.get('carbs_g')}g · "
        f"F {item.get('fat_g')}g"
    )
    brand = item.get("brand")
    brand_suffix = f" ({brand})" if brand else ""
    print(f"    • {item.get('name')}{brand_suffix}")
    print(f"      id={item.get('id')} · {macros}")
    print(f"      serving: {item.get('serving_size_label')}")


def main() -> int:
    print("FDC smoke test\n")
    _print_db_counts()

    for query in QUERIES:
        results = fdc_foods.search_foods(query, limit=5)
        print(f"search: {query!r} → {len(results)} result(s)")
        if not results:
            print("  ⚠ no results (check RPC + macro denorm)")
            continue
        for item in results[:3]:
            _print_food(item)

        first_id = results[0].get("id")
        fdc_id = fdc_foods.parse_fdc_food_id(str(first_id))
        if fdc_id is not None:
            detail = fdc_foods.get_food_details(fdc_id)
            if detail:
                portions = detail.get("portions") or []
                nutrients = detail.get("nutrients") or []
                print(
                    f"  detail {first_id}: "
                    f"{len(portions)} portion(s), {len(nutrients)} nutrient row(s)"
                )
            else:
                print(f"  ⚠ get_food_details failed for {first_id}")
        print()

    print("Done. If searches return FDC items with macros, the API + mobile search should work.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
