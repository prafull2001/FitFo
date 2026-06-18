"""DB-backed exercise catalog service.

Loads approved exercises + aliases from Supabase and converts them into
ExerciseEntry objects (same type as the hardcoded catalog), enabling the
exercise_catalog adapter to use either source transparently.

Uses a module-level TTL cache so the DB is queried at most once per
CACHE_TTL_SEC seconds inside a running process.
"""
from __future__ import annotations

import logging
import time
from typing import Optional

from app.data.exercise_catalog import ExerciseEntry
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

CACHE_TTL_SEC = 300  # 5 minutes

_cache: Optional[tuple[ExerciseEntry, ...]] = None
_cache_loaded_at: float = 0.0


def _clear_cache() -> None:
    """Reset the cache. Used in tests and for explicit reload."""
    global _cache, _cache_loaded_at
    _cache = None
    _cache_loaded_at = 0.0


def list_exercises(
    *,
    status: str = "approved",
    coarse_group: Optional[str] = None,
    equipment: Optional[str] = None,
    updated_since: Optional[str] = None,
) -> list[dict]:
    """Return raw exercise rows from the DB."""
    supa = get_supabase()
    query = (
        supa.table("exercises")
        .select(
            "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
            "movement, default_sets, default_reps, default_rest_sec, default_duration_sec, "
            "unilateral, image_key, status, sort_order, updated_at"
        )
        .eq("status", status)
    )
    if coarse_group:
        query = query.eq("coarse_group", coarse_group)
    if updated_since:
        query = query.gte("updated_at", updated_since)
    if equipment:
        query = query.contains("equipment", [equipment])
    result = query.execute()
    return result.data or []


def get_exercise(exercise_id: str) -> Optional[dict]:
    """Return a single exercise row by id, or None."""
    supa = get_supabase()
    result = (
        supa.table("exercises")
        .select(
            "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
            "movement, default_sets, default_reps, default_rest_sec, default_duration_sec, "
            "unilateral, image_key, status, sort_order, updated_at"
        )
        .eq("id", exercise_id)
        .eq("status", "approved")
        .execute()
    )
    rows = result.data or []
    return rows[0] if rows else None


def _load_aliases(exercise_ids: list[str]) -> dict[str, list[str]]:
    """Return {exercise_id: [alias, ...]} for the given ids."""
    if not exercise_ids:
        return {}
    supa = get_supabase()
    result = (
        supa.table("exercise_aliases")
        .select("exercise_id, alias")
        .in_("exercise_id", exercise_ids)
        .execute()
    )
    out: dict[str, list[str]] = {}
    for row in result.data or []:
        eid = row["exercise_id"]
        out.setdefault(eid, []).append(row["alias"])
    return out


def _row_to_entry(row: dict, aliases: list[str]) -> ExerciseEntry:
    return ExerciseEntry(
        id=row["id"],
        name=row["name"],
        coarse_group=row["coarse_group"],
        equipment=tuple(row.get("equipment") or []),
        aliases=tuple(aliases),
        movement=row.get("movement") or "isolation",
        default_sets=int(row.get("default_sets") or 3),
        default_reps=int(row.get("default_reps") or 10),
        default_rest_sec=int(row.get("default_rest_sec") or 90),
        unilateral=bool(row.get("unilateral")),
        primary_muscles=tuple(row.get("primary_muscles") or []),
        secondary_muscles=tuple(row.get("secondary_muscles") or []),
    )


def load_approved_catalog() -> tuple[ExerciseEntry, ...]:
    """Load all approved exercises from DB into ExerciseEntry objects.

    Result is cached for CACHE_TTL_SEC seconds. Thread-safety is not a
    concern for FastAPI (async, single worker) — the GIL protects the
    module-level assignment.
    """
    global _cache, _cache_loaded_at

    now = time.monotonic()
    if _cache is not None and (now - _cache_loaded_at) < CACHE_TTL_SEC:
        return _cache

    rows = list_exercises(status="approved")
    ids = [r["id"] for r in rows]
    alias_map = _load_aliases(ids)

    entries = tuple(
        _row_to_entry(row, alias_map.get(row["id"], []))
        for row in rows
    )
    _cache = entries
    _cache_loaded_at = now
    _log.info("exercise_catalog_db: loaded %d approved exercises from DB", len(entries))
    return entries
