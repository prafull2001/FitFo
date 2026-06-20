"""Idempotent MoveKit exercise import.

Uploads MP4 videos and WebP posters to Cloudflare R2, then upserts
206 exercise rows into Supabase with media paths, metadata, and
catalog visibility.

Usage (from apps/api/ with venv active):

    # Full import (media + metadata):
    python -m scripts.import_movekit \\
        --videos-dir ~/Downloads/workout_vids \\
        --posters-dir ~/Downloads/posters \\
        --metadata ~/Downloads/meta/metadata.json

    # Media only (no metadata file yet):
    python -m scripts.import_movekit \\
        --videos-dir ~/Downloads/workout_vids \\
        --posters-dir ~/Downloads/posters

    # Dry run (no writes):
    python -m scripts.import_movekit ... --dry-run

Requires env vars:
    SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
    R2_BUCKET, R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import boto3
from botocore.exceptions import ClientError

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.services.supabase_db import get_supabase

# ─── Constants ───────────────────────────────────────────────────────────────

R2_PREFIX = "movekit/v1"

EQUIPMENT_TOKENS = frozenset({
    "barbell", "dumbbell", "db", "bb", "cable", "machine",
    "band", "kettlebell", "bodyweight", "ez", "smith",
})

EQUIPMENT_MAP: dict[str, str] = {
    "Dumbbell": "dumbbell",
    "Bodyweight": "bodyweight",
    "Barbell": "barbell",
    "Cable Machine": "cable",
    "Kettlebell": "kettlebell",
    "Machine": "machine",
    "Band": "band",
}

MOVEMENT_MAP: dict[str, str] = {
    "Isolation": "isolation",
    "Pull": "compound",
    "Push": "compound",
    "Lunge": "compound",
    "Hinge": "compound",
    "Squat": "compound",
    "Rotation": "compound",
    "Hip Abduction": "compound",
    "Carry": "compound",
    "Core": "compound",
    "Mobility": "mobility",
    "Stretch": "mobility",
    "Plyometric": "cardio",
}

MUSCLE_TO_COARSE: dict[str, str] = {
    "Glutes": "legs",
    "Quadriceps": "legs",
    "Hamstrings": "legs",
    "Calves": "legs",
    "Core": "core",
    "Shoulders": "shoulders",
    "Chest": "chest",
    "Back": "back",
    "Trapezius": "back",
    "Biceps": "arms",
    "Triceps": "arms",
    "Forearms": "arms",
}

DEV_COPY_PHRASES = [
    "in your app",
    "for app",
    "for coaching",
    "content efficiency",
    "fitness app",
    "library cover",
    "thumbnail",
    "for app builders",
    "this clip",
]


# ─── Data types ──────────────────────────────────────────────────────────────

@dataclass
class MoveKitExercise:
    slug: str
    name: str
    primary_muscles: list[str]
    secondary_muscles: list[str]
    equipment: list[str]
    movement: str
    coarse_group: str
    duration_sec: Optional[int]
    benefits: list[str]
    step_instructions: list[dict]
    common_mistakes: list[str]
    about: str
    poster_file: str
    video_file: str


# ─── Pure helpers (unit-tested) ───────────────────────────────────────────────

def normalize_slug(text: str) -> str:
    """barbell-bench-press → barbell_bench_press"""
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


def strip_equipment(slug: str) -> str:
    """barbell_bench_press → bench_press"""
    parts = slug.split("_")
    stripped = "_".join(p for p in parts if p not in EQUIPMENT_TOKENS)
    return stripped or slug


def is_dev_copy(text: str) -> bool:
    lower = text.lower()
    return any(phrase in lower for phrase in DEV_COPY_PHRASES)


def filter_dev_copy(items: list[str]) -> list[str]:
    return [item for item in items if not is_dev_copy(item)]


def _trigram_similarity(a: str, b: str) -> float:
    def trigrams(s: str) -> set[str]:
        padded = f"  {s} "
        return {padded[i : i + 3] for i in range(len(padded) - 2)}

    ta, tb = trigrams(a), trigrams(b)
    if not ta or not tb:
        return 0.0
    return 2 * len(ta & tb) / (len(ta) + len(tb))


def classify_match(
    movekit_slug: str,
    existing_ids: set[str],
    alias_map: dict[str, str],
) -> tuple[Optional[str], str, Optional[str]]:
    """Return (exercise_id | None, match_quality, canonical_name | None).

    match_quality is one of: 'exact', 'equipment_variant', 'similar_movement', 'new'.
    """
    norm = normalize_slug(movekit_slug)

    # 1. Exact ID match
    if norm in existing_ids:
        return norm, "exact", None

    # 2. Alias match
    if norm in alias_map:
        return alias_map[norm], "exact", None

    # 3. Equipment variant: same base movement, different equipment
    base = strip_equipment(norm)
    for eid in existing_ids:
        if strip_equipment(eid) == base and base:
            return eid, "equipment_variant", None

    # 4. Trigram similarity
    best_score = 0.0
    best_id: Optional[str] = None
    for eid in existing_ids:
        score = _trigram_similarity(norm, eid)
        if score > best_score:
            best_score = score
            best_id = eid

    if best_score >= 0.6 and best_id:
        return best_id, "similar_movement", None

    return None, "new", None


def parse_metadata(path: Path) -> list[MoveKitExercise]:
    with open(path) as f:
        raw: list[dict] = json.load(f)

    exercises = []
    for item in raw:
        primary = item.get("primaryMuscles") or []
        coarse = MUSCLE_TO_COARSE.get(primary[0], "core") if primary else "core"

        movements = item.get("movementPattern") or []
        movement = MOVEMENT_MAP.get(movements[0], "compound") if movements else "compound"

        instructions = [
            {"step": i + 1, "text": step}
            for i, step in enumerate(item.get("instructions") or [])
        ]

        duration = item.get("durationSeconds")

        exercises.append(
            MoveKitExercise(
                slug=item["slug"],
                name=item["name"],
                primary_muscles=[m.lower() for m in primary],
                secondary_muscles=[m.lower() for m in (item.get("secondaryMuscles") or [])],
                equipment=[EQUIPMENT_MAP.get(e, e.lower()) for e in (item.get("equipment") or [])],
                movement=movement,
                coarse_group=coarse,
                duration_sec=round(duration) if duration else None,
                benefits=filter_dev_copy(item.get("benefits") or []),
                step_instructions=instructions,
                common_mistakes=filter_dev_copy(item.get("commonMistakes") or []),
                about=item.get("shortDescription") or "",
                poster_file=item.get("posterFile") or "",
                video_file=item.get("videoFile") or "",
            )
        )
    return exercises


# ─── R2 upload ────────────────────────────────────────────────────────────────

def _get_r2() -> object:
    return boto3.client(
        "s3",
        endpoint_url=os.environ["R2_ENDPOINT"],
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )


def _already_uploaded(r2, bucket: str, key: str) -> bool:
    try:
        r2.head_object(Bucket=bucket, Key=key)
        return True
    except ClientError as e:
        code = e.response["Error"]["Code"]
        if code in ("404", "NoSuchKey"):
            return False
        raise


def upload_file(r2, bucket: str, local_path: Path, r2_key: str) -> bool:
    """Upload local_path to R2 at r2_key. Returns True if uploaded, False if skipped."""
    if _already_uploaded(r2, bucket, r2_key):
        return False
    content_type = "video/mp4" if r2_key.endswith(".mp4") else "image/webp"
    r2.upload_file(
        str(local_path),
        bucket,
        r2_key,
        ExtraArgs={"ContentType": content_type},
    )
    return True


# ─── Row builder ──────────────────────────────────────────────────────────────

def build_exercise_row(
    ex: MoveKitExercise,
    exercise_id: str,
    match_quality: str,
    canonical_name: Optional[str],
    r2_video_key: str,
    r2_poster_key: str,
    is_new: bool,
) -> dict:
    stored_quality = match_quality if match_quality != "new" else "exact"
    row: dict = {
        "id": exercise_id,
        "poster_path": r2_poster_key,
        "animation_path": r2_video_key,
        "media_provider": "movekit",
        "media_match_quality": stored_quality,
        "media_canonical_name": canonical_name,
        "catalog_source": "movekit",
        "catalog_visible": True,
        "status": "approved",
        "benefits": ex.benefits,
        "step_instructions": ex.step_instructions,
        "common_mistakes": ex.common_mistakes,
        "about": ex.about or None,
    }

    if is_new:
        row.update({
            "name": ex.name,
            "coarse_group": ex.coarse_group,
            "primary_muscles": ex.primary_muscles,
            "secondary_muscles": ex.secondary_muscles,
            "equipment": ex.equipment,
            "movement": ex.movement,
            "default_sets": 3,
            "default_reps": 10,
            "default_rest_sec": 90,
            "default_duration_sec": ex.duration_sec,
            "unilateral": False,
            "sort_order": 0,
        })

    return row


# ─── Main ────────────────────────────────────────────────────────────────────

def run_import(args: argparse.Namespace) -> None:
    bucket = os.environ["R2_BUCKET"]
    supa = get_supabase()

    print("Loading existing exercises from DB...")
    existing_rows = (
        supa.table("exercises")
        .select("id, name, coarse_group, primary_muscles, secondary_muscles, equipment, movement, default_sets, default_reps, default_rest_sec, default_duration_sec, unilateral, image_key, sort_order")
        .execute()
        .data or []
    )
    existing_ids = {r["id"] for r in existing_rows}

    aliases_rows = (
        supa.table("exercise_aliases")
        .select("exercise_id, alias_normalized")
        .execute()
        .data
        or []
    )
    # Normalize alias keys to underscores so they match normalize_slug() output.
    alias_map = {r["alias_normalized"].replace(" ", "_"): r["exercise_id"] for r in aliases_rows}
    print(f"  {len(existing_ids)} existing exercises, {len(alias_map)} aliases loaded.")

    # Parse metadata or build stubs from filenames
    if args.metadata:
        print(f"Parsing metadata from {args.metadata}...")
        movekit_exercises = parse_metadata(Path(args.metadata).expanduser())
        print(f"  {len(movekit_exercises)} exercises parsed.")
    else:
        print("No --metadata provided. Building stubs from video filenames...")
        videos_dir = Path(args.videos_dir).expanduser()
        movekit_exercises = [
            MoveKitExercise(
                slug=mp4.stem,
                name=mp4.stem.replace("-", " ").title(),
                primary_muscles=[],
                secondary_muscles=[],
                equipment=[],
                movement="compound",
                coarse_group="core",
                duration_sec=None,
                benefits=[],
                step_instructions=[],
                common_mistakes=[],
                about="",
                poster_file=f"posters/{mp4.stem}.webp",
                video_file=f"{mp4.stem}.mp4",
            )
            for mp4 in sorted(Path(args.videos_dir).expanduser().glob("*.mp4"))
        ]

    r2 = None if args.dry_run else _get_r2()
    videos_dir = Path(args.videos_dir).expanduser()
    posters_dir = Path(args.posters_dir).expanduser()

    # Full existing row data so we can merge NOT-NULL columns into update rows.
    existing_data: dict[str, dict] = {r["id"]: r for r in existing_rows}

    stats = {"uploaded_videos": 0, "uploaded_posters": 0,
             "matched": 0, "enriched": 0, "inserted": 0}
    # Use dicts keyed by exercise_id so multiple MoveKit slugs that collide
    # on the same existing exercise don't produce duplicate ids in the batch.
    # Track best quality per exercise_id so exact alias matches aren't
    # overwritten by later equipment_variant matches (e.g. barbell-bench-press
    # should win over kettlebell-bench-press for bb_bench_press).
    QUALITY_RANK = {"exact": 2, "equipment_variant": 1, "similar_movement": 0}
    update_rows: dict[str, dict] = {}
    update_row_quality: dict[str, int] = {}
    insert_rows: dict[str, dict] = {}
    touched_ids: set[str] = set()

    for ex in movekit_exercises:
        video_path = videos_dir / f"{ex.slug}.mp4"
        poster_path = posters_dir / f"{ex.slug}.webp"
        r2_video_key = f"{R2_PREFIX}/videos/{ex.slug}.mp4"
        r2_poster_key = f"{R2_PREFIX}/posters/{ex.slug}.webp"

        if args.dry_run:
            print(f"  [DRY] {ex.slug}: would upload video + poster")
        else:
            if video_path.exists() and upload_file(r2, bucket, video_path, r2_video_key):
                stats["uploaded_videos"] += 1
            if poster_path.exists() and upload_file(r2, bucket, poster_path, r2_poster_key):
                stats["uploaded_posters"] += 1

        matched_id, match_quality, canonical_name = classify_match(
            ex.slug, existing_ids, alias_map
        )

        is_new = match_quality == "new"
        exercise_id = matched_id if matched_id else normalize_slug(ex.slug)

        if match_quality == "exact":
            stats["matched"] += 1
        elif match_quality in ("equipment_variant", "similar_movement"):
            stats["enriched"] += 1
            canonical_name = ex.name
        else:
            stats["inserted"] += 1

        touched_ids.add(exercise_id)
        row = build_exercise_row(
            ex, exercise_id, match_quality, canonical_name,
            r2_video_key, r2_poster_key, is_new,
        )

        if is_new:
            insert_rows[exercise_id] = row
        else:
            new_rank = QUALITY_RANK.get(match_quality, 0)
            if new_rank >= update_row_quality.get(exercise_id, -1):
                existing = existing_data.get(exercise_id, {})
                update_rows[exercise_id] = {**existing, **row}
                update_row_quality[exercise_id] = new_rank

    if args.dry_run:
        print(f"\n[DRY] Would update {len(update_rows)} matched rows, insert {len(insert_rows)} new rows.")
    else:
        if update_rows:
            supa.table("exercises").upsert(list(update_rows.values()), on_conflict="id").execute()
        if insert_rows:
            supa.table("exercises").upsert(list(insert_rows.values()), on_conflict="id").execute()
        print(f"Updated {len(update_rows)} matched, inserted {len(insert_rows)} new exercises.")

    legacy_count = len(existing_ids - touched_ids)
    print(f"\nSummary:")
    print(f"  Uploaded:  {stats['uploaded_videos']} videos, {stats['uploaded_posters']} posters")
    print(f"  Matched:   {stats['matched']} exercises updated (exact)")
    print(f"  Enriched:  {stats['enriched']} exercises updated (equipment_variant / similar_movement)")
    print(f"  Inserted:  {stats['inserted']} new exercises")
    print(f"  Legacy:    {legacy_count} exercises remain (catalog_visible = false)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Import MoveKit exercises into FitFo.")
    parser.add_argument("--videos-dir", required=True, help="Directory of .mp4 files")
    parser.add_argument("--posters-dir", required=True, help="Directory of .webp poster files")
    parser.add_argument("--metadata", default=None, help="Path to MoveKit metadata.json")
    parser.add_argument("--dry-run", action="store_true", help="Print actions without writing")
    run_import(parser.parse_args())


if __name__ == "__main__":
    main()
