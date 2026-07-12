#!/usr/bin/env python3
"""Import the USDA FoodData Central full CSV dump into Supabase Postgres.

Prerequisite: apply apps/api/sql/120_fooddata_central.sql first.

Usage:
  # from an already-unzipped dump directory
  python scripts/import_fdc_to_supabase.py --csv-dir ~/Downloads/FoodData_Central_csv_2025-04-24

  # or download + unzip automatically (~3 GB zip, ~10 GB unpacked)
  python scripts/import_fdc_to_supabase.py --download

  # smoke test: only reference tables + first 5k foods
  python scripts/import_fdc_to_supabase.py --csv-dir ... --limit 5000

  # low-disk hosts: smaller batches (default 100k fdc_id ranges)
  python scripts/import_fdc_to_supabase.py --download --batch-size 50000

  # resume after foods are already loaded (skips reference + foods):
  python scripts/import_fdc_to_supabase.py --csv-dir ... --skip-foods --keep-download

The full import stages each CSV into fdc_stage.* (all-text columns, straight
COPY of the file — fast, no per-row Python), then INSERT..SELECTs with casts
into the private nutrition.* tables and computes per-100g macro columns from
food_nutrient. Child tables (food_nutrient.csv) stream in chunks to avoid OOM.
Expect the complete run to take on the order of an hour and ~10 GB of database
disk. Re-running is safe: foods upsert on fdc_id and child tables are replaced
per food present in the dump.

Requires SUPABASE_DB_URL (or DATABASE_URL) in apps/api/.env — use the direct
(non-pooler, port 5432) connection string for COPY throughput if available.
"""

from __future__ import annotations

import argparse
import csv
import io
import sys
import time
import zipfile
from pathlib import Path

from dotenv import load_dotenv

_BACKEND_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_BACKEND_ROOT / ".env", override=True)

# USDA posts twice-yearly full dumps; override with --download-url for a
# newer release (https://fdc.nal.usda.gov/download-datasets.html).
DEFAULT_DOWNLOAD_URL = (
    "https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_csv_2025-04-24.zip"
)

# FDC data_type -> label used by public.search_foods ranking.
_DATA_TYPE_LABELS = {
    "foundation_food": "Foundation",
    "survey_fndds_food": "Survey (FNDDS)",
    "sr_legacy_food": "SR Legacy",
    "branded_food": "Branded",
}

# Nutrient ids (per 100 g) used to denormalize macros onto nutrition.foods.
# 1008 = Energy (kcal), 2047/2048 = Atwater energy variants used by
# Foundation foods that lack 1008.
_MACRO_SQL = {
    "calories_per_100g": "nutrient_id in (1008, 2047, 2048)",
    "protein_g_per_100g": "nutrient_id = 1003",
    "carbs_g_per_100g": "nutrient_id = 1005",
    "fat_g_per_100g": "nutrient_id = 1004",
    "fiber_g_per_100g": "nutrient_id = 1079",
    "sodium_mg_per_100g": "nutrient_id = 1093",
}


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


def _download_dump(url: str, dest_dir: Path) -> Path:
    """Download + unzip the FDC dump, returning the directory with the CSVs."""
    import httpx

    dest_dir.mkdir(parents=True, exist_ok=True)
    zip_path = dest_dir / url.rsplit("/", 1)[-1]
    if not zip_path.exists():
        print(f"Downloading {url} → {zip_path} …")
        with httpx.stream("GET", url, follow_redirects=True, timeout=None) as r:
            r.raise_for_status()
            total = int(r.headers.get("content-length") or 0)
            done = 0
            with zip_path.open("wb") as f:
                for chunk in r.iter_bytes(chunk_size=1 << 20):
                    f.write(chunk)
                    done += len(chunk)
                    if total:
                        print(f"\r  {done / 1e9:.2f} / {total / 1e9:.2f} GB", end="")
        print()
    print(f"Unzipping {zip_path.name} …")
    with zipfile.ZipFile(zip_path) as zf:
        zf.extractall(dest_dir)
    # Dumps unzip into a FoodData_Central_csv_* subdirectory (or flat).
    candidates = sorted(dest_dir.glob("FoodData_Central_csv*/food.csv"))
    if candidates:
        return candidates[-1].parent
    if (dest_dir / "food.csv").exists():
        return dest_dir
    raise SystemExit(f"food.csv not found under {dest_dir} after unzip")


def _cleanup_fdc_download(download_dir: Path) -> None:
    """Remove FDC zip + extracted CSVs (~13 GB) after a successful import."""
    import shutil

    if not download_dir.exists():
        return
    bytes_freed = 0
    for path in download_dir.rglob("*"):
        if path.is_file():
            try:
                bytes_freed += path.stat().st_size
            except OSError:
                pass
    shutil.rmtree(download_dir)
    print(f"Cleaned up {download_dir} (~{bytes_freed / 1e9:.2f} GB freed)")


def _csv_header(path: Path) -> list[str]:
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        return [c.strip().strip('"') for c in next(csv.reader(f))]


def _copy_csv_to_stage(conn, csv_path: Path, stage_table: str, *, limit: int | None) -> int:
    """COPY a raw CSV into fdc_stage.<stage_table> (all-text columns)."""
    header = _csv_header(csv_path)
    cols = ", ".join(f'"{c}" text' for c in header)
    col_list = ", ".join(f'"{c}"' for c in header)
    with conn.cursor() as cur:
        cur.execute(f"drop table if exists fdc_stage.{stage_table}")
        cur.execute(f"create unlogged table fdc_stage.{stage_table} ({cols})")
        copy_sql = (
            f"copy fdc_stage.{stage_table} ({col_list}) "
            "from stdin (format csv, header true)"
        )
        started = time.monotonic()
        with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
            with cur.copy(copy_sql) as copy:
                if limit is None:
                    while chunk := f.read(1 << 20):
                        copy.write(chunk)
                else:
                    reader = csv.reader(f)
                    buf = io.StringIO()
                    writer = csv.writer(buf)
                    writer.writerow(header)  # keep header for HEADER true
                    for i, row in enumerate(reader):
                        if i >= limit:
                            break
                        writer.writerow(row)
                    copy.write(buf.getvalue())
        cur.execute(f"select count(*) from fdc_stage.{stage_table}")
        count = cur.fetchone()[0]
    print(f"  staged {count:,} rows from {csv_path.name} in {time.monotonic() - started:.0f}s")
    return count


def _stage_cols(conn, stage_table: str) -> set[str]:
    with conn.cursor() as cur:
        cur.execute(
            "select column_name from information_schema.columns "
            "where table_schema = 'fdc_stage' and table_name = %s",
            (stage_table,),
        )
        return {r[0] for r in cur.fetchall()}


# The USDA dump has dirty columns (e.g. food.csv sometimes carries the
# branded category *text* in food_category_id), so every cast validates the
# value first and nulls out anything malformed instead of aborting the COPY.
_CAST_PATTERNS = {
    "::bigint": r"^[0-9]+$",
    "::integer": r"^-?[0-9]+$",
    "::numeric": r"^-?[0-9]+(\.[0-9]+)?([eE][+-]?[0-9]+)?$",
    "::date": r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$",
}


def _safe_cast(expr: str, cast: str) -> str:
    pattern = _CAST_PATTERNS.get(cast)
    if not pattern:
        return f"({expr}){cast}"
    return f"(case when {expr} ~ '{pattern}' then ({expr}){cast} end)"


def _col_or_null(available: set[str], name: str, cast: str = "") -> str:
    """Stage column reference with empty-string → null, or NULL if absent."""
    if name not in available:
        return "null"
    expr = f'nullif(trim("{name}"), \'\')'
    return _safe_cast(expr, cast) if cast else expr


def _import_reference_tables(conn, csv_dir: Path, limit: int | None) -> None:
    for csv_name, table, cols in (
        ("food_category.csv", "food_categories", ("id", "code", "description")),
        ("measure_unit.csv", "measure_units", ("id", "name")),
        ("nutrient.csv", "nutrients", ("id", "name", "unit_name", "nutrient_nbr", "rank")),
    ):
        path = csv_dir / csv_name
        if not path.exists():
            print(f"  ! {csv_name} missing, skipping")
            continue
        stage = table
        _copy_csv_to_stage(conn, path, stage, limit=None)
        available = _stage_cols(conn, stage)
        casts = {"id": "::bigint", "rank": "::numeric"}
        select_list = ", ".join(_col_or_null(available, c, casts.get(c, "")) for c in cols)
        with conn.cursor() as cur:
            cur.execute(f"truncate nutrition.{table}")
            cur.execute(
                f"insert into nutrition.{table} ({', '.join(cols)}) "
                f"select {select_list} from fdc_stage.{stage} "
                f'where nullif(trim("id"), \'\') is not null'
            )
            cur.execute(f"drop table fdc_stage.{stage}")
        print(f"  loaded nutrition.{table}")


_BATCH_FILTER_PLACEHOLDER = "__BATCH_FILTER__"


def _import_foods(
    conn,
    csv_dir: Path,
    limit: int | None,
    us_only: bool,
    *,
    batch_size: int = 100_000,
) -> None:
    _copy_csv_to_stage(conn, csv_dir / "food.csv", "food", limit=limit)
    branded_path = csv_dir / "branded_food.csv"
    has_branded = branded_path.exists()
    if has_branded:
        _copy_csv_to_stage(conn, branded_path, "branded_food", limit=limit)

    data_type_case = "case " + " ".join(
        f"when f.\"data_type\" = '{raw}' then '{label}'" for raw, label in _DATA_TYPE_LABELS.items()
    ) + " end"

    b = _stage_cols(conn, "branded_food") if has_branded else set()
    branded_join = 'left join fdc_stage.branded_food b on b."fdc_id" = f."fdc_id"' if has_branded else ""
    country_filter = ""
    if has_branded and us_only and "market_country" in b:
        country_filter = (
            " and (b.\"fdc_id\" is null or coalesce(nullif(trim(b.\"market_country\"), ''), 'United States') = 'United States')"
        )

    def bcol(name: str, cast: str = "") -> str:
        if not has_branded or name not in b:
            return "null"
        expr = f'nullif(trim(b."{name}"), \'\')'
        return _safe_cast(expr, cast) if cast else expr

    category_id_cast = _safe_cast('nullif(trim(f."food_category_id"), \'\')', "::bigint")
    publication_date_cast = _safe_cast('nullif(trim(f."publication_date"), \'\')', "::date")

    insert_sql = f"""
        insert into nutrition.foods (
            fdc_id, data_type, description, food_category_id, publication_date,
            brand_owner, brand_name, subbrand_name, gtin_upc, ingredients,
            serving_size, serving_size_unit, household_serving_fulltext,
            branded_food_category, market_country, is_current
        )
        select
            f."fdc_id"::bigint,
            {data_type_case},
            nullif(trim(f."description"), ''),
            {category_id_cast},
            {publication_date_cast},
            {bcol('brand_owner')},
            {bcol('brand_name')},
            {bcol('subbrand_name')},
            {bcol('gtin_upc')},
            {bcol('ingredients')},
            {bcol('serving_size', '::numeric')},
            {bcol('serving_size_unit')},
            {bcol('household_serving_fulltext')},
            {bcol('branded_food_category')},
            {bcol('market_country')},
            true
        from fdc_stage.food f
        {branded_join}
        where f."data_type" in ({', '.join(f"'{k}'" for k in _DATA_TYPE_LABELS)})
          and trim(f."fdc_id") ~ '^[0-9]+$'
          and nullif(trim(f."description"), '') is not null
          {_BATCH_FILTER_PLACEHOLDER}
          {country_filter}
        on conflict (fdc_id) do update set
            data_type = excluded.data_type,
            description = excluded.description,
            food_category_id = excluded.food_category_id,
            publication_date = excluded.publication_date,
            brand_owner = excluded.brand_owner,
            brand_name = excluded.brand_name,
            subbrand_name = excluded.subbrand_name,
            gtin_upc = excluded.gtin_upc,
            ingredients = excluded.ingredients,
            serving_size = excluded.serving_size,
            serving_size_unit = excluded.serving_size_unit,
            household_serving_fulltext = excluded.household_serving_fulltext,
            branded_food_category = excluded.branded_food_category,
            market_country = excluded.market_country,
            is_current = true
    """

    started = time.monotonic()
    total = 0
    with conn.cursor() as cur:
        # Speed up the branded join and shrink sort/hash spills on small disks.
        cur.execute("set work_mem = '256MB'")
        if has_branded:
            cur.execute(
                'create index if not exists idx_fdc_stage_branded_fdc '
                'on fdc_stage.branded_food ("fdc_id")'
            )
            cur.execute("analyze fdc_stage.branded_food")

        if limit is not None:
            cur.execute(insert_sql.replace(_BATCH_FILTER_PLACEHOLDER, ""))
            total = cur.rowcount
            print(f"  upserted {total:,} foods in {time.monotonic() - started:.0f}s")
        else:
            cur.execute(
                'select min(f."fdc_id"::bigint), max(f."fdc_id"::bigint) '
                'from fdc_stage.food f '
                "where trim(f.\"fdc_id\") ~ '^[0-9]+$'"
            )
            min_id, max_id = cur.fetchone()
            if min_id is None or max_id is None:
                print("  no valid foods in stage table")
            else:
                batch_start = int(min_id)
                max_id = int(max_id)
                batch_num = 0
                while batch_start <= max_id:
                    batch_end = batch_start + batch_size - 1
                    batch_num += 1
                    batch_filter = (
                        f' and f."fdc_id"::bigint between {batch_start} and {batch_end}'
                    )
                    cur.execute(insert_sql.replace(_BATCH_FILTER_PLACEHOLDER, batch_filter))
                    batch_count = cur.rowcount
                    total += batch_count
                    elapsed = time.monotonic() - started
                    print(
                        f"  batch {batch_num}: upserted {batch_count:,} foods "
                        f"(fdc_id {batch_start:,}–{batch_end:,}, total {total:,}, {elapsed:.0f}s)"
                    )
                    batch_start = batch_end + 1

        if has_branded:
            cur.execute("drop index if exists fdc_stage.idx_fdc_stage_branded_fdc")
        cur.execute("drop table if exists fdc_stage.food")
        cur.execute("drop table if exists fdc_stage.branded_food")
        print(f"  dropped fdc_stage food tables ({total:,} foods total)")


def _import_food_children(
    conn,
    csv_dir: Path,
    csv_name: str,
    table: str,
    cols: dict[str, str],
    *,
    batch_size: int = 100_000,
    chunk_rows: int = 75_000,
) -> None:
    """Load nutrition.<table> in CSV chunks (avoids OOM on food_nutrient.csv)."""
    path = csv_dir / csv_name
    if not path.exists():
        print(f"  ! {csv_name} missing, skipping")
        return

    header = _csv_header(path)
    available = set(header)
    select_list = ", ".join(f'{_col_or_null(available, c, cast)}' for c, cast in cols.items())
    insert_sql = (
        f"insert into nutrition.{table} ({', '.join(cols)}) "
        f"select {select_list} from fdc_stage.{table}_chunk s "
        f"where trim(s.\"fdc_id\") ~ '^[0-9]+$' "
        f'and exists (select 1 from nutrition.foods f where f.fdc_id = trim(s."fdc_id")::bigint)'
    )
    stage_cols = ", ".join(f'"{c}" text' for c in header)
    stage_col_list = ", ".join(f'"{c}"' for c in header)
    copy_sql = (
        f"copy fdc_stage.{table}_chunk ({stage_col_list}) "
        "from stdin (format csv, header true)"
    )

    started = time.monotonic()
    inserted = 0
    chunk_num = 0
    with conn.cursor() as cur:
        cur.execute("set work_mem = '256MB'")
        cur.execute(
            f"delete from nutrition.{table} t using nutrition.foods f "
            f"where t.fdc_id = f.fdc_id"
        )
        deleted = cur.rowcount
        print(f"  cleared {deleted:,} existing rows from nutrition.{table}")

    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        pending: list[dict[str, str]] = []

        def flush_chunk() -> int:
            nonlocal chunk_num, inserted
            if not pending:
                return 0
            chunk_num += 1
            payload = io.StringIO()
            writer = csv.DictWriter(payload, fieldnames=header, extrasaction="ignore")
            writer.writeheader()
            writer.writerows(pending)
            pending.clear()
            with conn.cursor() as cur:
                cur.execute(f"drop table if exists fdc_stage.{table}_chunk")
                cur.execute(
                    f"create unlogged table fdc_stage.{table}_chunk ({stage_cols})"
                )
                with cur.copy(copy_sql) as copy:
                    copy.write(payload.getvalue())
                cur.execute(insert_sql)
                batch_count = cur.rowcount
                cur.execute(f"drop table if exists fdc_stage.{table}_chunk")
            inserted += batch_count
            elapsed = time.monotonic() - started
            print(
                f"    chunk {chunk_num}: inserted {batch_count:,} rows "
                f"(total {inserted:,}, {elapsed:.0f}s)"
            )
            return batch_count

        for row in reader:
            pending.append(row)
            if len(pending) >= chunk_rows:
                flush_chunk()
        flush_chunk()

    print(
        f"  loaded {inserted:,} rows into nutrition.{table} "
        f"in {time.monotonic() - started:.0f}s"
    )


def _import_food_children_legacy(
    conn,
    csv_dir: Path,
    csv_name: str,
    table: str,
    cols: dict[str, str],
    *,
    batch_size: int = 100_000,
) -> None:
    """Legacy: stage the entire CSV then batch by fdc_id (high memory)."""
    path = csv_dir / csv_name
    if not path.exists():
        print(f"  ! {csv_name} missing, skipping")
        return
    stage = table
    _copy_csv_to_stage(conn, path, stage, limit=None)
    available = _stage_cols(conn, stage)
    select_list = ", ".join(f'{_col_or_null(available, c, cast)}' for c, cast in cols.items())
    insert_base = (
        f"insert into nutrition.{table} ({', '.join(cols)}) "
        f"select {select_list} from fdc_stage.{stage} s "
        f"where trim(s.\"fdc_id\") ~ '^[0-9]+$' "
        f'and exists (select 1 from nutrition.foods f where f.fdc_id = trim(s."fdc_id")::bigint)'
    )
    started = time.monotonic()
    inserted = 0
    with conn.cursor() as cur:
        cur.execute("set work_mem = '256MB'")
        # Only keep rows for foods we actually imported (skips sub-samples).
        cur.execute(
            f"delete from nutrition.{table} t using nutrition.foods f "
            f"where t.fdc_id = f.fdc_id"
        )
        if "fdc_id" in available:
            cur.execute(
                f'create index if not exists idx_fdc_stage_{stage}_fdc '
                f'on fdc_stage.{stage} ("fdc_id")'
            )
            cur.execute(f"analyze fdc_stage.{stage}")
            cur.execute(
                f'select min(s."fdc_id"::bigint), max(s."fdc_id"::bigint) '
                f'from fdc_stage.{stage} s '
                f"where trim(s.\"fdc_id\") ~ '^[0-9]+$'"
            )
            min_id, max_id = cur.fetchone()
            if min_id is not None and max_id is not None:
                batch_start = int(min_id)
                max_id = int(max_id)
                batch_num = 0
                while batch_start <= max_id:
                    batch_end = batch_start + batch_size - 1
                    batch_num += 1
                    cur.execute(
                        insert_base
                        + f' and s."fdc_id"::bigint between {batch_start} and {batch_end}'
                    )
                    batch_count = cur.rowcount
                    inserted += batch_count
                    print(
                        f"    batch {batch_num}: {batch_count:,} rows "
                        f"(fdc_id {batch_start:,}–{batch_end:,})"
                    )
                    batch_start = batch_end + 1
            cur.execute(f"drop index if exists fdc_stage.idx_fdc_stage_{stage}_fdc")
        else:
            cur.execute(insert_base)
            inserted = cur.rowcount
        cur.execute(f"drop table if exists fdc_stage.{stage}")
    print(f"  loaded {inserted:,} rows into nutrition.{table} in {time.monotonic() - started:.0f}s")


def _denormalize_macros(conn, *, batch_size: int = 100_000) -> None:
    print("Computing per-100g macros on nutrition.foods …")
    set_list = ", ".join(
        f"{col} = (select fn.amount from nutrition.food_nutrients fn "
        f"where fn.fdc_id = f.fdc_id and fn.{cond} and fn.amount is not null "
        f"order by fn.nutrient_id limit 1)"
        for col, cond in _MACRO_SQL.items()
    )
    started = time.monotonic()
    total = 0
    with conn.cursor() as cur:
        cur.execute("set work_mem = '256MB'")
        cur.execute("select min(fdc_id), max(fdc_id) from nutrition.foods")
        min_id, max_id = cur.fetchone()
        if min_id is None or max_id is None:
            print("  no foods to update")
            return
        batch_start = int(min_id)
        max_id = int(max_id)
        batch_num = 0
        while batch_start <= max_id:
            batch_end = batch_start + batch_size - 1
            batch_num += 1
            cur.execute(
                f"update nutrition.foods f set {set_list} "
                f"where f.fdc_id between {batch_start} and {batch_end}"
            )
            batch_count = cur.rowcount
            total += batch_count
            print(
                f"  batch {batch_num}: updated {batch_count:,} foods "
                f"(fdc_id {batch_start:,}–{batch_end:,})"
            )
            batch_start = batch_end + 1
    print(f"  updated {total:,} foods in {time.monotonic() - started:.0f}s")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv-dir", type=Path, help="Unzipped FoodData_Central_csv_* directory")
    parser.add_argument("--download", action="store_true", help="Download + unzip the dump first")
    parser.add_argument("--download-url", default=DEFAULT_DOWNLOAD_URL)
    parser.add_argument("--download-dir", type=Path, default=Path("/tmp/fdc"))
    parser.add_argument(
        "--keep-download",
        action="store_true",
        help="Keep zip + CSVs after import (default: delete when using --download)",
    )
    parser.add_argument("--limit", type=int, default=None, help="Only stage the first N rows of food/branded_food (smoke test)")
    parser.add_argument("--all-countries", action="store_true", help="Keep non-US branded foods (default: US only)")
    parser.add_argument(
        "--batch-size",
        type=int,
        default=100_000,
        help="Upsert this many foods per batch (lower on small disks, e.g. 25000)",
    )
    parser.add_argument("--skip-children", action="store_true", help="Skip food_nutrients/food_portions (foods + macros come from a prior full run)")
    parser.add_argument(
        "--skip-foods",
        action="store_true",
        help="Skip reference tables + foods (resume nutrients/portions/macros only)",
    )
    parser.add_argument(
        "--chunk-rows",
        type=int,
        default=75_000,
        help="CSV rows per chunk when importing food_nutrients/food_portions (lower on small RAM)",
    )
    args = parser.parse_args()

    if args.download:
        csv_dir = _download_dump(args.download_url, args.download_dir)
    elif args.csv_dir:
        csv_dir = args.csv_dir.expanduser()
    else:
        parser.error("pass --csv-dir or --download")
    if not (csv_dir / "food.csv").exists():
        raise SystemExit(f"food.csv not found in {csv_dir}")

    try:
        import psycopg
    except ImportError as exc:  # pragma: no cover
        raise SystemExit("psycopg is required: pip install 'psycopg[binary]>=3.2.0'") from exc

    with psycopg.connect(_resolve_db_url(), autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("set statement_timeout = 0")
        if not args.skip_foods:
            print("Importing reference tables …")
            _import_reference_tables(conn, csv_dir, args.limit)
            print("Importing foods …")
            _import_foods(
                conn, csv_dir, args.limit, us_only=not args.all_countries, batch_size=args.batch_size
            )
        else:
            with conn.cursor() as cur:
                cur.execute("select count(*) from nutrition.foods")
                food_count = cur.fetchone()[0]
            print(f"Skipping reference + foods ({food_count:,} foods already loaded)")
            if food_count == 0:
                raise SystemExit("nutrition.foods is empty — run without --skip-foods first")
        if not args.skip_children:
            print("Importing food_nutrients (largest file, be patient) …")
            _import_food_children(
                conn, csv_dir, "food_nutrient.csv", "food_nutrients",
                {
                    "id": "::bigint", "fdc_id": "::bigint", "nutrient_id": "::bigint",
                    "amount": "::numeric", "data_points": "::integer",
                    "derivation_id": "::bigint", "min": "::numeric", "max": "::numeric",
                    "median": "::numeric", "loq": "::numeric", "footnote": "",
                    "min_year_acquired": "::integer", "percent_daily_value": "::numeric",
                },
                batch_size=args.batch_size,
                chunk_rows=args.chunk_rows,
            )
            print("Importing food_portions …")
            _import_food_children(
                conn, csv_dir, "food_portion.csv", "food_portions",
                {
                    "id": "::bigint", "fdc_id": "::bigint", "seq_num": "::integer",
                    "amount": "::numeric", "measure_unit_id": "::bigint",
                    "portion_description": "", "modifier": "", "gram_weight": "::numeric",
                    "data_points": "::integer", "footnote": "", "min_year_acquired": "::integer",
                },
                batch_size=args.batch_size,
                chunk_rows=args.chunk_rows,
            )
            _denormalize_macros(conn, batch_size=args.batch_size)
        with conn.cursor() as cur:
            cur.execute("analyze nutrition.foods")
    if args.download and not args.keep_download and not args.skip_foods:
        _cleanup_fdc_download(args.download_dir.expanduser())
    print("Done. Try: select * from public.search_foods('greek yogurt', 5);")


if __name__ == "__main__":
    sys.exit(main())
