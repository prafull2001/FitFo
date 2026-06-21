"""Idempotent seed: upserts the hardcoded exercise catalog into Supabase.

Usage (from apps/api/):
    python -m scripts.seed_exercise_catalog

Requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in environment (not
the anon key — writes bypass RLS so service role is required).
"""
# DEPRECATED: use scripts/seed_exercises.py instead.
# This script seeds from the hardcoded exercise_catalog.py catalog.
# scripts/seed_exercises.py seeds from data/exercises.seed.json (200 exercises).
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.data.exercise_catalog import _CATALOG, normalize_name
from app.services.supabase_db import get_supabase

_MUSCLE_SEED: dict[str, dict[str, list[str]]] = {
    "bb_bench_press":       {"primary": ["chest"], "secondary": ["triceps", "front delts"]},
    "db_bench_press":       {"primary": ["chest"], "secondary": ["triceps", "front delts"]},
    "incline_bb_press":     {"primary": ["upper chest"], "secondary": ["triceps", "front delts"]},
    "incline_db_press":     {"primary": ["upper chest"], "secondary": ["triceps", "front delts"]},
    "db_fly":               {"primary": ["chest"], "secondary": ["front delts"]},
    "cable_fly":            {"primary": ["chest"], "secondary": ["front delts"]},
    "pec_deck":             {"primary": ["chest"], "secondary": []},
    "machine_chest_press":  {"primary": ["chest"], "secondary": ["triceps"]},
    "push_up":              {"primary": ["chest"], "secondary": ["triceps", "front delts"]},
    "chest_dip":            {"primary": ["chest"], "secondary": ["triceps"]},
    "deadlift":             {"primary": ["hamstrings", "glutes"], "secondary": ["lower back", "traps", "forearms"]},
    "romanian_deadlift":    {"primary": ["hamstrings", "glutes"], "secondary": ["lower back"]},
    "bent_over_row":        {"primary": ["lats", "mid back"], "secondary": ["biceps", "rear delts"]},
    "db_row":               {"primary": ["lats", "mid back"], "secondary": ["biceps", "rear delts"]},
    "seated_cable_row":     {"primary": ["mid back", "lats"], "secondary": ["biceps"]},
    "lat_pulldown":         {"primary": ["lats"], "secondary": ["biceps", "rear delts"]},
    "pull_up":              {"primary": ["lats"], "secondary": ["biceps", "rear delts"]},
    "chin_up":              {"primary": ["lats", "biceps"], "secondary": ["rear delts"]},
    "t_bar_row":            {"primary": ["mid back", "lats"], "secondary": ["biceps"]},
    "face_pull":            {"primary": ["rear delts", "rotator cuff"], "secondary": ["mid traps"]},
    "back_extension":       {"primary": ["lower back", "glutes"], "secondary": ["hamstrings"]},
    "barbell_shrug":        {"primary": ["traps"], "secondary": ["forearms"]},
    "overhead_press":       {"primary": ["front delts", "lateral delts"], "secondary": ["triceps", "traps"]},
    "db_shoulder_press":    {"primary": ["front delts", "lateral delts"], "secondary": ["triceps"]},
    "arnold_press":         {"primary": ["front delts", "lateral delts"], "secondary": ["triceps"]},
    "lateral_raise":        {"primary": ["lateral delts"], "secondary": []},
    "front_raise":          {"primary": ["front delts"], "secondary": []},
    "rear_delt_fly":        {"primary": ["rear delts"], "secondary": ["mid traps"]},
    "cable_lateral_raise":  {"primary": ["lateral delts"], "secondary": []},
    "upright_row":          {"primary": ["lateral delts", "traps"], "secondary": ["biceps"]},
    "machine_shoulder_press": {"primary": ["front delts", "lateral delts"], "secondary": ["triceps"]},
    "barbell_curl":         {"primary": ["biceps"], "secondary": ["brachialis"]},
    "db_curl":              {"primary": ["biceps"], "secondary": ["brachialis"]},
    "hammer_curl":          {"primary": ["brachialis", "biceps"], "secondary": ["forearms"]},
    "preacher_curl":        {"primary": ["biceps"], "secondary": []},
    "concentration_curl":   {"primary": ["biceps"], "secondary": []},
    "cable_curl":           {"primary": ["biceps"], "secondary": []},
    "tricep_pushdown":      {"primary": ["triceps"], "secondary": []},
    "overhead_tricep_extension": {"primary": ["triceps"], "secondary": []},
    "skull_crusher":        {"primary": ["triceps"], "secondary": []},
    "tricep_dip":           {"primary": ["triceps"], "secondary": ["chest"]},
    "tricep_kickback":      {"primary": ["triceps"], "secondary": []},
    "close_grip_bench":     {"primary": ["triceps"], "secondary": ["chest", "front delts"]},
    "back_squat":           {"primary": ["quads", "glutes"], "secondary": ["hamstrings", "lower back"]},
    "front_squat":          {"primary": ["quads"], "secondary": ["glutes", "core"]},
    "leg_press":            {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
    "hack_squat":           {"primary": ["quads"], "secondary": ["glutes", "hamstrings"]},
    "goblet_squat":         {"primary": ["quads", "glutes"], "secondary": ["core"]},
    "bulgarian_split_squat": {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
    "walking_lunge":        {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
    "leg_extension":        {"primary": ["quads"], "secondary": []},
    "leg_curl":             {"primary": ["hamstrings"], "secondary": []},
    "nordic_curl":          {"primary": ["hamstrings"], "secondary": []},
    "hip_thrust":           {"primary": ["glutes"], "secondary": ["hamstrings"]},
    "calf_raise":           {"primary": ["calves"], "secondary": []},
    "hip_adduction":        {"primary": ["adductors"], "secondary": []},
    "hip_abduction":        {"primary": ["abductors"], "secondary": []},
    "step_up":              {"primary": ["quads", "glutes"], "secondary": ["hamstrings"]},
    "plank":                {"primary": ["core"], "secondary": ["shoulders", "glutes"]},
    "hanging_leg_raise":    {"primary": ["core", "hip flexors"], "secondary": []},
    "cable_crunch":         {"primary": ["core"], "secondary": []},
    "crunch":               {"primary": ["core"], "secondary": []},
    "russian_twist":        {"primary": ["core", "obliques"], "secondary": []},
    "ab_wheel":             {"primary": ["core"], "secondary": ["lats", "shoulders"]},
}


def seed() -> None:
    supa = get_supabase()

    exercise_rows = []
    alias_rows = []

    for entry in _CATALOG:
        muscles = _MUSCLE_SEED.get(entry.id, {"primary": [], "secondary": []})
        exercise_rows.append({
            "id": entry.id,
            "name": entry.name,
            "coarse_group": entry.coarse_group,
            "primary_muscles": muscles["primary"],
            "secondary_muscles": muscles["secondary"],
            "equipment": list(entry.equipment),
            "movement": entry.movement,
            "default_sets": entry.default_sets,
            "default_reps": entry.default_reps,
            "default_rest_sec": entry.default_rest_sec,
            "default_duration_sec": None,
            "unilateral": entry.unilateral,
            "status": "approved",
        })

        all_aliases = [entry.name] + list(entry.aliases)
        seen_normalized: set[str] = set()
        for alias_text in all_aliases:
            norm = normalize_name(alias_text)
            if not norm or norm in seen_normalized:
                continue
            seen_normalized.add(norm)
            alias_rows.append({
                "exercise_id": entry.id,
                "alias": alias_text,
                "alias_normalized": norm,
                "confidence_weight": 1.0,
            })

    supa.table("exercises").upsert(exercise_rows, on_conflict="id").execute()
    print(f"Upserted {len(exercise_rows)} exercises.")

    supa.table("exercise_aliases").upsert(
        alias_rows, on_conflict="exercise_id,alias_normalized"
    ).execute()
    print(f"Upserted {len(alias_rows)} aliases.")
    print("Seed complete.")


if __name__ == "__main__":
    seed()
