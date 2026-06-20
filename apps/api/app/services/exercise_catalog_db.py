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
    "movement, movement_pattern, primary_muscle_group, "
    "default_sets, default_reps, default_rest_sec, default_duration_sec, "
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


def get_exercise_by_id(exercise_id: str) -> Optional[dict]:
    """Return a single approved exercise row by id. Canonical replacement for get_exercise()."""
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


def get_alias_map(exercise_ids: list[str]) -> dict[str, list[str]]:
    """Return exercise_id → [alias strings], with display_name as the first entry.

    Includes both explicit aliases from exercise_aliases and the display name
    from the exercises table so ExerciseResolver can match on either.
    """
    if not exercise_ids:
        return {}
    supa = get_supabase()
    ex_result = (
        supa.table("exercises")
        .select("id, name")
        .in_("id", exercise_ids)
        .execute()
    )
    out: dict[str, list[str]] = {
        r["id"]: [r["name"]] for r in (ex_result.data or [])
    }
    alias_result = (
        supa.table("exercise_aliases")
        .select("exercise_id, alias")
        .in_("exercise_id", exercise_ids)
        .execute()
    )
    for row in alias_result.data or []:
        out.setdefault(row["exercise_id"], []).append(row["alias"])
    return out


def get_fallbacks_for_exercise(exercise_id: str) -> list[str]:
    """Return ordered list of fallback exercise ids for video fallback chain."""
    supa = get_supabase()
    result = (
        supa.table("exercise_fallbacks")
        .select("fallback_id")
        .eq("exercise_id", exercise_id)
        .order("priority")
        .execute()
    )
    return [r["fallback_id"] for r in (result.data or [])]


def get_media_for_exercise(exercise_id: str) -> Optional[dict]:
    """Return media fields for an exercise. Returns image_key aliased as video_key."""
    supa = get_supabase()
    result = (
        supa.table("exercises")
        .select("id, image_key, poster_path, animation_path")
        .eq("id", exercise_id)
        .eq("status", "approved")
        .execute()
    )
    rows = result.data or []
    if not rows:
        return None
    row = rows[0]
    poster_url = f"{_MEDIA_BASE}/{row['poster_path']}" if _MEDIA_BASE and row.get("poster_path") else None
    animation_url = f"{_MEDIA_BASE}/{row['animation_path']}" if _MEDIA_BASE and row.get("animation_path") else None
    return {
        "exercise_id": exercise_id,
        "video_key": row.get("image_key"),
        "poster_path": row.get("poster_path"),
        "animation_path": row.get("animation_path"),
        "poster_url": poster_url,
        "animation_url": animation_url,
    }


def find_exercise_with_media_by_pattern_and_muscle(
    movement_pattern: str,
    primary_muscle_group: str,
    exclude_id: str,
    require_pattern_match: bool = True,
) -> Optional[dict]:
    """Find first approved exercise with media matching pattern and/or muscle group.

    Used by ExerciseResolver video fallback steps 3 and 4.
    require_pattern_match=True → step 3 (same pattern + muscle)
    require_pattern_match=False → step 4 (same muscle only)
    """
    supa = get_supabase()
    query = (
        supa.table("exercises")
        .select("id, image_key, poster_path, animation_path")
        .eq("status", "approved")
        .neq("id", exclude_id)
        .eq("primary_muscle_group", primary_muscle_group)
    )
    if require_pattern_match:
        query = query.eq("movement_pattern", movement_pattern)
    result = query.execute()
    for row in result.data or []:
        if row.get("animation_path") or row.get("poster_path"):
            poster_url = f"{_MEDIA_BASE}/{row['poster_path']}" if _MEDIA_BASE and row.get("poster_path") else None
            animation_url = f"{_MEDIA_BASE}/{row['animation_path']}" if _MEDIA_BASE and row.get("animation_path") else None
            return {
                "exercise_id": row["id"],
                "video_key": row.get("image_key"),
                "poster_path": row.get("poster_path"),
                "animation_path": row.get("animation_path"),
                "poster_url": poster_url,
                "animation_url": animation_url,
            }
    return None


def save_unmatched_query(
    query: str,
    query_normalized: str,
    confidence: float,
    suggested_exercise_id: Optional[str] = None,
    source: Optional[str] = None,
) -> None:
    """Upsert an unmatched query via DB function. Increments occurrence_count on conflict."""
    supa = get_supabase()
    supa.rpc("upsert_unmatched_query", {
        "p_query": query,
        "p_query_normalized": query_normalized,
        "p_confidence": confidence,
        "p_suggested_exercise_id": suggested_exercise_id,
        "p_source": source,
    }).execute()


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


def resolve_exercise_by_name(name: str) -> Optional[dict]:
    # DEPRECATED: use ExerciseResolver.resolve_exercise() instead.
    # Kept for backwards compatibility with existing call sites.
    import warnings
    warnings.warn(
        "resolve_exercise_by_name() is deprecated. Use ExerciseResolver.resolve_exercise().",
        DeprecationWarning,
        stacklevel=2,
    )
    from app.services.exercise_resolver import get_resolver
    resolved = get_resolver().resolve_exercise(name)
    if resolved is None:
        return None
    return get_exercise_by_id(resolved.exercise_id)
