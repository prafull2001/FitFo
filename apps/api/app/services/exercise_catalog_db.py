"""DB-backed exercise catalog service."""
from __future__ import annotations

import logging
import os
import time
from typing import Optional

from app.data.exercise_catalog import ExerciseEntry
from app.services.supabase_db import get_supabase

_log = logging.getLogger(__name__)

CACHE_TTL_SEC = 300

_cache: Optional[tuple[ExerciseEntry, ...]] = None
_cache_loaded_at: float = 0.0

_EXERCISE_COLS = (
    "id, name, coarse_group, primary_muscles, secondary_muscles, equipment, "
    "movement, default_sets, default_reps, default_rest_sec, default_duration_sec, "
    "unilateral, image_key, status, sort_order, updated_at, "
    "benefits, step_instructions, common_mistakes, about, "
    "poster_path, animation_path, media_provider, media_match_quality, "
    "media_canonical_name, catalog_source, catalog_visible"
)

_MEDIA_BASE = os.environ.get("EXERCISE_MEDIA_BASE_URL", "").rstrip("/")


def _attach_media_urls(row: dict) -> dict:
    """Mutate row in-place, adding poster_url / animation_url from stored paths."""
    if _MEDIA_BASE:
        if row.get("poster_path"):
            row["poster_url"] = f"{_MEDIA_BASE}/{row['poster_path']}"
        if row.get("animation_path"):
            row["animation_url"] = f"{_MEDIA_BASE}/{row['animation_path']}"
    return row


def _clear_cache() -> None:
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
    """Return approved, catalog-visible exercise rows."""
    supa = get_supabase()
    query = (
        supa.table("exercises")
        .select(_EXERCISE_COLS)
        .eq("status", status)
        .eq("catalog_visible", True)
    )
    if coarse_group:
        query = query.eq("coarse_group", coarse_group)
    if updated_since:
        query = query.gte("updated_at", updated_since)
    if equipment:
        query = query.contains("equipment", [equipment])
    result = query.execute()
    return [_attach_media_urls(r) for r in (result.data or [])]


def get_exercise(exercise_id: str) -> Optional[dict]:
    """Return a single exercise by id regardless of catalog_visible.

    catalog_visible is intentionally not filtered here so that legacy
    exercises referenced by lift logs remain resolvable by id.
    """
    supa = get_supabase()
    result = (
        supa.table("exercises")
        .select(_EXERCISE_COLS)
        .eq("id", exercise_id)
        .eq("status", "approved")
        .execute()
    )
    rows = result.data or []
    if not rows:
        return None
    return _attach_media_urls(rows[0])


def resolve_exercise_by_name(name: str) -> Optional[dict]:
    """Find an exercise by display name (case-insensitive) or alias.

    Does not filter by catalog_visible so legacy exercises are still
    resolvable when the workout log references them by name.
    """
    from app.data.exercise_catalog import normalize_name

    supa = get_supabase()

    # Try case-insensitive name match — prefer rows that have media.
    result = (
        supa.table("exercises")
        .select(_EXERCISE_COLS)
        .ilike("name", name)
        .eq("status", "approved")
        .execute()
    )
    rows = result.data or []
    if rows:
        with_media = [r for r in rows if r.get("poster_path")]
        return _attach_media_urls((with_media or rows)[0])

    # Try alias
    norm = normalize_name(name)
    alias_result = (
        supa.table("exercise_aliases")
        .select("exercise_id")
        .eq("alias_normalized", norm)
        .limit(1)
        .execute()
    )
    alias_rows = alias_result.data or []
    if not alias_rows:
        return None
    return get_exercise(alias_rows[0]["exercise_id"])


def _load_aliases(exercise_ids: list[str]) -> dict[str, list[str]]:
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
