"""Canonical exercise seeder. Reads data/exercises.seed.json and upserts to Supabase.

Usage (from apps/api/ with venv active):
    python -m scripts.seed_exercises [--dry-run]

Requires env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.supabase_db import get_supabase

_REPO_ROOT = Path(__file__).resolve().parent.parent.parent.parent
_SEED_PATH = _REPO_ROOT / "data" / "exercises.seed.json"
_MEDIA_PREFIX = "movekit/v1"
_WORD_RE = re.compile(r"[a-z0-9]+")


def _normalize(value: str) -> str:
    return " ".join(_WORD_RE.findall(value.lower()))


def _video_key_to_paths(video_key: str) -> tuple[str, str]:
    return (
        f"{_MEDIA_PREFIX}/{video_key}/poster.webp",
        f"{_MEDIA_PREFIX}/{video_key}/animation.mp4",
    )


def seed(dry_run: bool = False) -> None:
    data = json.loads(_SEED_PATH.read_text())
    exercises = data["exercises"]

    exercise_rows = []
    alias_rows = []
    fallback_rows = []

    seed_ids = {e["id"] for e in exercises}

    if not dry_run:
        supa = get_supabase()
        # Fetch all existing ids so fallback references to imported MoveKit rows
        # can be added when present and skipped safely on a fresh database.
        existing = supa.table("exercises").select("id, poster_path").execute()
        existing_rows = existing.data or []
        existing_ids = {r["id"] for r in existing_rows}
        has_poster = {r["id"] for r in existing_rows if r["id"] in seed_ids and r.get("poster_path")}
        valid_fallback_ids = seed_ids | existing_ids
    else:
        supa = None
        has_poster = set()
        valid_fallback_ids = seed_ids

    for ex in exercises:
        eid = ex["id"]
        video_key = ex.get("video_key")
        poster_path = None
        animation_path = None
        if video_key and eid not in has_poster:
            poster_path, animation_path = _video_key_to_paths(video_key)

        row = {
            "id": eid,
            "name": ex["display_name"],
            "coarse_group": ex["category"],
            "movement": ex.get("movement", "isolation"),
            "movement_pattern": ex.get("movement_pattern"),
            "primary_muscle_group": ex.get("primary_muscle_group"),
            "equipment": ex.get("equipment", []),
            "primary_muscles": ex.get("primary_muscles", []),
            "secondary_muscles": ex.get("secondary_muscles", []),
            "status": "approved",
            "catalog_visible": ex.get("catalog_visible", True),
        }
        if video_key:
            row["image_key"] = video_key
        if poster_path:
            row["poster_path"] = poster_path
            row["animation_path"] = animation_path
        exercise_rows.append(row)

        # Aliases: display_name + explicit aliases
        seen_norms: set[str] = set()
        all_aliases = [ex["display_name"]] + list(ex.get("aliases", []))
        for alias_text in all_aliases:
            norm = _normalize(alias_text)
            if not norm or norm in seen_norms:
                continue
            seen_norms.add(norm)
            alias_rows.append({
                "exercise_id": eid,
                "alias": alias_text,
                "alias_normalized": norm,
                "confidence_weight": 1.0,
            })

        # Fallbacks
        priority = 0
        for fallback_id in ex.get("fallback_ids", []):
            if fallback_id not in valid_fallback_ids:
                print(f"Skipping fallback {eid} -> {fallback_id}: target exercise not found.")
                continue
            fallback_rows.append({
                "exercise_id": eid,
                "fallback_id": fallback_id,
                "priority": priority,
            })
            priority += 1

    print(f"Exercises: {len(exercise_rows)}, Aliases: {len(alias_rows)}, Fallbacks: {len(fallback_rows)}")
    if dry_run:
        print("Dry run — no writes.")
        return

    supa.table("exercises").upsert(exercise_rows, on_conflict="id").execute()
    print(f"Upserted {len(exercise_rows)} exercises.")

    supa.table("exercise_aliases").upsert(
        alias_rows, on_conflict="exercise_id,alias_normalized"
    ).execute()
    print(f"Upserted {len(alias_rows)} aliases.")

    # Fallbacks: upsert on (exercise_id, fallback_id); also update priority
    if fallback_rows:
        supa.table("exercise_fallbacks").upsert(
            fallback_rows, on_conflict="exercise_id,fallback_id"
        ).execute()
        print(f"Upserted {len(fallback_rows)} fallbacks.")

    print("Seed complete.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    seed(dry_run=args.dry_run)
