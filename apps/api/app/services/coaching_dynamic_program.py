"""Dynamic FitFo program builder.

Generates coaching programs directly from the client's context (days/week,
actual training days, goal, experience, equipment, session length, injuries,
limitations, avoid list, weak points, preferences) instead of matching a rigid
template. The 29-program library remains the *reference source* for split
patterns, movement balance, progression, cardio, nutrition pairing, deload
logic, and cue style — but no template is copied.

Core product rule:
    Split is determined by days/week.
    Goal determines the overlay.
    Injuries/restrictions determine substitutions and corrective work.
    Progression determines how the client improves week to week.

No FastAPI or DB dependency — imports only app.data and pure app.services
modules, exactly like the template adapter it supersedes. The output payload
shape (weeks JSONB, scheduled_workouts, metadata) is identical to the
template-first path so the pending-review queue, coach review/edit/approve,
rolling week unlock, and calendar materialization keep working unchanged.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Mapping, Optional, Sequence

from app.data import exercise_catalog as cat
from app.services import client_training_profile as ctp
from app.services import coaching_goal_anchors as ga
from app.services import coaching_goal_prescriptions as rx
# NOTE: coaching_split_adapter can only be imported after coaching_template_library
# has finished loading (pre-existing circular import between the library and the
# blueprint expansion), so it is imported lazily inside _split_adapter().

REFERENCE_LIBRARY = "all_workout_programs_29"
GENERATION_MODE = "dynamic_program_builder"
PLANNED_WEEKS = 8
DELOAD_WEEK = 6
DELOAD_STRATEGY = "week_6_or_fatigue_based"
PROGRESSION_MODEL = "double_progression"

WEEK_STATUS_GENERATED = "generated"
WEEK_STATUS_LOCKED = "locked"

# ── Split rules (Task 3) ──────────────────────────────────────────────────────

SPLIT_FULL_BODY = "full_body"
SPLIT_FULL_BODY_AB = "full_body_ab"
SPLIT_UL_FB = "upper_lower_full_body"
SPLIT_ULUL = "upper_lower_upper_lower"
SPLIT_PPLUL = "push_pull_legs_upper_lower"
SPLIT_PPL_X2 = "ppl_x2"
SPLIT_ARNOLD = "arnold"

_SPLIT_LABELS = {
    SPLIT_FULL_BODY: "Full Body",
    SPLIT_FULL_BODY_AB: "Full Body A/B",
    SPLIT_UL_FB: "Upper / Lower / Full Body",
    SPLIT_ULUL: "Upper / Lower / Upper / Lower",
    SPLIT_PPLUL: "Push / Pull / Legs / Upper / Lower",
    SPLIT_PPL_X2: "Push / Pull / Legs ×2",
    SPLIT_ARNOLD: "Arnold (Chest+Back / Shoulders+Arms / Legs ×2)",
}

_WHY_SPLIT = {
    SPLIT_FULL_BODY: "1 training day/week — a single full-body session covers every major movement pattern.",
    SPLIT_FULL_BODY_AB: "2 training days/week — alternating Full Body A/B hits every pattern twice with different movements.",
    SPLIT_UL_FB: "3 training days/week — Upper, Lower, and Full Body gives each muscle roughly two weekly exposures.",
    SPLIT_ULUL: "4 training days/week — Upper/Lower ×2 trains every muscle twice with focused sessions.",
    SPLIT_PPLUL: "5 training days/week — Push/Pull/Legs plus Upper and Lower gives two exposures with a heavy and a volume day.",
    SPLIT_PPL_X2: "6 training days/week — Push/Pull/Legs run twice with A/B movement variation.",
    SPLIT_ARNOLD: "6 training days/week with an aesthetic/bodybuilding focus — the Arnold split pairs chest+back and shoulders+arms for maximum upper-body volume.",
}

# Text/preference signals that route a 6-day client onto the Arnold split.
_AESTHETIC_TEXT_HINTS = (
    "aesthetic", "bodybuild", "physique", "arnold", "look better", "beach",
    "shredded upper", "chest and back", "chest-back",
)
_AESTHETIC_FOCUS_AREAS = frozenset({"arms", "shoulders", "chest"})

# ── Substitution groups (Task 12) ─────────────────────────────────────────────
# Ordered candidate catalog ids per slot key. First resolvable + allowed wins.
# Only ids that exist in app.data.exercise_catalog appear here.

SLOT_CANDIDATES: dict[str, tuple[str, ...]] = {
    "primary_squat": ("back_squat", "hack_squat", "leg_press", "front_squat", "goblet_squat", "bulgarian_split_squat"),
    "squat_variation_or_leg_press": ("hack_squat", "leg_press", "front_squat", "goblet_squat", "back_squat", "bulgarian_split_squat"),
    "lower_compound": ("leg_press", "hack_squat", "back_squat", "goblet_squat", "bulgarian_split_squat"),
    "hip_hinge": ("romanian_deadlift", "hip_thrust", "back_extension", "deadlift"),
    "hinge_or_glute_bridge": ("hip_thrust", "romanian_deadlift", "back_extension"),
    "hip_hinge_or_hamstring": ("romanian_deadlift", "leg_curl", "hip_thrust", "back_extension"),
    "hamstring_curl_or_hinge": ("leg_curl", "romanian_deadlift", "nordic_curl", "hip_thrust"),
    "glute_or_hamstring": ("hip_thrust", "leg_curl", "back_extension", "romanian_deadlift"),
    "horizontal_push": ("bb_bench_press", "db_bench_press", "machine_chest_press", "push_up"),
    "primary_horizontal_push": ("bb_bench_press", "db_bench_press", "machine_chest_press", "push_up"),
    "incline_push": ("incline_bb_press", "incline_db_press", "machine_chest_press", "push_up"),
    "incline_or_vertical_push": ("incline_db_press", "incline_bb_press", "db_shoulder_press", "machine_shoulder_press", "push_up"),
    "vertical_push": ("db_shoulder_press", "overhead_press", "machine_shoulder_press", "arnold_press", "push_up"),
    "shoulder_press": ("db_shoulder_press", "machine_shoulder_press", "overhead_press", "arnold_press", "push_up"),
    "secondary_press": ("incline_db_press", "db_shoulder_press", "machine_shoulder_press", "incline_bb_press", "push_up"),
    "secondary_chest": ("pec_deck", "cable_fly", "db_fly", "machine_chest_press", "push_up"),
    "upper_push": ("db_bench_press", "incline_db_press", "machine_chest_press", "bb_bench_press", "push_up"),
    "vertical_pull": ("lat_pulldown", "pull_up", "chin_up", "db_row"),
    "horizontal_pull": ("seated_cable_row", "db_row", "t_bar_row", "bent_over_row"),
    "vertical_or_horizontal_pull": ("lat_pulldown", "seated_cable_row", "pull_up", "db_row"),
    "upper_pull": ("seated_cable_row", "lat_pulldown", "db_row", "pull_up"),
    "secondary_pull": ("db_row", "seated_cable_row", "t_bar_row", "lat_pulldown"),
    "secondary_back": ("lat_pulldown", "seated_cable_row", "db_row", "face_pull"),
    "lateral_raise": ("lateral_raise", "cable_lateral_raise"),
    "rear_delt": ("face_pull", "rear_delt_fly"),
    "shoulders": ("lateral_raise", "db_shoulder_press", "cable_lateral_raise", "machine_shoulder_press"),
    "shoulders_or_arms": ("lateral_raise", "cable_lateral_raise", "db_shoulder_press", "db_curl", "tricep_pushdown"),
    "biceps": ("db_curl", "cable_curl", "barbell_curl", "hammer_curl", "preacher_curl"),
    "triceps": ("tricep_pushdown", "overhead_tricep_extension", "skull_crusher", "tricep_kickback"),
    "triceps_or_biceps": ("tricep_pushdown", "db_curl", "overhead_tricep_extension", "cable_curl"),
    "arms": ("db_curl", "tricep_pushdown", "hammer_curl", "overhead_tricep_extension", "cable_curl"),
    "arms_or_core": ("db_curl", "tricep_pushdown", "plank", "cable_curl", "hanging_leg_raise"),
    "hamstring": ("leg_curl", "nordic_curl", "romanian_deadlift"),
    "hamstring_curl": ("leg_curl", "nordic_curl"),
    "quad_accessory": ("leg_extension", "leg_press", "goblet_squat", "step_up"),
    "unilateral_lower": ("bulgarian_split_squat", "walking_lunge", "step_up"),
    "glute": ("hip_thrust", "hip_abduction", "back_extension"),
    "calves": ("calf_raise",),
    "adductors_or_calves": ("hip_adduction", "calf_raise"),
    "calves_or_adductors": ("calf_raise", "hip_adduction"),
    "calves_core_or_adductors": ("calf_raise", "plank", "hip_adduction"),
    "core": ("plank", "cable_crunch", "hanging_leg_raise", "ab_wheel", "crunch"),
    "core_or_carry": ("plank", "hanging_leg_raise", "cable_crunch", "russian_twist"),
}

# Canonical substitution group per catalog id (written onto exercise rows and
# used for weak-point matching, movement balance checks, and injury logic).
_ID_GROUP: dict[str, str] = {
    "back_squat": "squat", "front_squat": "squat", "hack_squat": "squat",
    "leg_press": "squat", "goblet_squat": "squat",
    "bulgarian_split_squat": "lunge", "walking_lunge": "lunge", "step_up": "lunge",
    "deadlift": "hinge", "romanian_deadlift": "hinge", "hip_thrust": "hinge",
    "back_extension": "hinge",
    "bb_bench_press": "horizontal_push", "db_bench_press": "horizontal_push",
    "machine_chest_press": "horizontal_push", "push_up": "horizontal_push",
    "incline_bb_press": "incline_push", "incline_db_press": "incline_push",
    "overhead_press": "vertical_push", "db_shoulder_press": "vertical_push",
    "machine_shoulder_press": "vertical_push", "arnold_press": "vertical_push",
    "lat_pulldown": "vertical_pull", "pull_up": "vertical_pull", "chin_up": "vertical_pull",
    "seated_cable_row": "horizontal_pull", "db_row": "horizontal_pull",
    "t_bar_row": "horizontal_pull", "bent_over_row": "horizontal_pull",
    "pec_deck": "fly", "cable_fly": "fly", "db_fly": "fly",
    "lateral_raise": "lateral_raise", "cable_lateral_raise": "lateral_raise",
    "upright_row": "lateral_raise",
    "face_pull": "rear_delt", "rear_delt_fly": "rear_delt",
    "db_curl": "biceps", "cable_curl": "biceps", "barbell_curl": "biceps",
    "hammer_curl": "biceps", "preacher_curl": "biceps", "concentration_curl": "biceps",
    "tricep_pushdown": "triceps", "overhead_tricep_extension": "triceps",
    "skull_crusher": "triceps", "tricep_kickback": "triceps", "tricep_dip": "triceps",
    "close_grip_bench": "triceps", "chest_dip": "horizontal_push",
    "leg_curl": "hamstring", "nordic_curl": "hamstring",
    "leg_extension": "quad",
    "calf_raise": "calf",
    "hip_adduction": "adductor", "hip_abduction": "glute",
    "plank": "core", "cable_crunch": "core", "hanging_leg_raise": "core",
    "crunch": "core", "russian_twist": "core", "ab_wheel": "core",
}

# Public substitution reference (Task 12) — canonical group -> catalog ids a
# coach or the repair loop can substitute within without changing the slot's
# purpose.
SUBSTITUTION_GROUPS: dict[str, tuple[str, ...]] = {
    "squat": ("back_squat", "hack_squat", "leg_press", "front_squat", "goblet_squat", "bulgarian_split_squat"),
    "hinge": ("romanian_deadlift", "deadlift", "hip_thrust", "back_extension", "leg_curl"),
    "horizontal_push": ("bb_bench_press", "db_bench_press", "machine_chest_press", "push_up"),
    "incline_push": ("incline_bb_press", "incline_db_press", "machine_chest_press", "push_up"),
    "vertical_push": ("db_shoulder_press", "machine_shoulder_press", "overhead_press", "arnold_press"),
    "vertical_pull": ("lat_pulldown", "pull_up", "chin_up", "db_row"),
    "horizontal_pull": ("seated_cable_row", "db_row", "t_bar_row", "bent_over_row"),
    "lunge": ("bulgarian_split_squat", "walking_lunge", "step_up"),
    "fly": ("pec_deck", "cable_fly", "db_fly"),
    "lateral_raise": ("lateral_raise", "cable_lateral_raise"),
    "rear_delt": ("face_pull", "rear_delt_fly"),
    "biceps": ("db_curl", "cable_curl", "barbell_curl", "hammer_curl", "preacher_curl"),
    "triceps": ("tricep_pushdown", "overhead_tricep_extension", "skull_crusher", "tricep_kickback"),
    "hamstring": ("leg_curl", "nordic_curl", "romanian_deadlift"),
    "quad": ("leg_extension", "leg_press", "goblet_squat"),
    "glute": ("hip_thrust", "hip_abduction", "back_extension"),
    "calf": ("calf_raise",),
    "adductor": ("hip_adduction",),
    "core": ("plank", "cable_crunch", "hanging_leg_raise", "ab_wheel", "crunch", "russian_twist"),
}

# ── Cue style (Task 11) ───────────────────────────────────────────────────────

GROUP_CUES: dict[str, str] = {
    "squat": "Brace hard, control the descent, drive through mid-foot.",
    "lunge": "Controlled step, knee tracks the toes, drive through the front heel.",
    "hinge": "Hips back, soft knees, feel the hamstrings, neutral spine.",
    "horizontal_push": "Control the lower, press hard, keep the shoulder blades set.",
    "incline_push": "Elbows tucked, control the lower, press up and slightly in.",
    "vertical_push": "Press straight up to lockout, ribs down, shoulders stable.",
    "vertical_pull": "Full stretch at the top, drive the elbows down, no swinging.",
    "horizontal_pull": "Pull the elbows back, squeeze the mid-back, no jerking.",
    "fly": "Control the stretch, squeeze the chest, smooth arc.",
    "lateral_raise": "Lead with the elbows, control the lower, no momentum.",
    "rear_delt": "Lead with the elbows, squeeze the rear delts, slow lowering.",
    "biceps": "Full stretch at the bottom, no swinging, control the negative.",
    "triceps": "Elbows pinned, full lockout, control the return.",
    "hamstring": "Control the stretch, squeeze hard at the contraction.",
    "quad": "Pause at the top, control the lowering.",
    "calf": "Full stretch at the bottom, pause, full squeeze at the top.",
    "adductor": "Control the stretch, squeeze closed smoothly.",
    "glute": "Full hip lockout, squeeze the glutes hard at the top.",
    "core": "Brace, keep a neutral spine, move slowly with control.",
}

_GROUP_MUSCLES: dict[str, tuple[str, ...]] = {
    "squat": ("legs",), "lunge": ("legs",), "hinge": ("legs", "back"),
    "horizontal_push": ("chest",), "incline_push": ("chest",),
    "vertical_push": ("shoulders",), "vertical_pull": ("back",),
    "horizontal_pull": ("back",), "fly": ("chest",),
    "lateral_raise": ("shoulders",), "rear_delt": ("shoulders",),
    "biceps": ("arms",), "triceps": ("arms",), "hamstring": ("legs",),
    "quad": ("legs",), "calf": ("legs",), "adductor": ("legs",),
    "glute": ("legs",), "core": (),
}

# ── Roles / rep-rest defaults (Task 8 baseline; goal rx overrides) ────────────

ROLE_MAIN = rx.ROLE_MAIN
ROLE_COMPOUND = rx.ROLE_COMPOUND
ROLE_ISOLATION = rx.ROLE_ISOLATION

_SMALL_ISOLATION_GROUPS = frozenset({
    "lateral_raise", "rear_delt", "calf", "adductor", "core", "glute", "quad",
})

# Failure protocol: 2 sets on everything, low reps, capped at 10 (see rx module).
_BASE_REPS = {
    ROLE_MAIN: rx.FAILURE_COMPOUND_REPS,
    ROLE_COMPOUND: rx.FAILURE_COMPOUND_REPS,
    ROLE_ISOLATION: rx.FAILURE_ACCESSORY_REPS,
}
_SMALL_ISOLATION_REPS = rx.FAILURE_SMALL_ISOLATION_REPS
_BASE_REST = {ROLE_MAIN: 180, ROLE_COMPOUND: 120, ROLE_ISOLATION: 75}
_SMALL_ISOLATION_REST = 60
_BASE_SETS = {
    ROLE_MAIN: rx.FAILURE_SETS,
    ROLE_COMPOUND: rx.FAILURE_SETS,
    ROLE_ISOLATION: rx.FAILURE_SETS,
}

# ── Avoid-exercise tokens (client intake) → catalog ids ──────────────────────

AVOID_TO_IDS: dict[str, frozenset[str]] = {
    "barbell_squat": frozenset({"back_squat"}),
    "deadlift_rdl": frozenset({"romanian_deadlift", "deadlift"}),
    "bench_press": frozenset({"bb_bench_press"}),
    "overhead_press": frozenset({"overhead_press"}),
    "pullups": frozenset({"pull_up", "chin_up"}),
    "lunges_bulgarian_split_squats": frozenset({"bulgarian_split_squat", "walking_lunge"}),
    "leg_press": frozenset({"leg_press"}),
    "hack_squat": frozenset({"hack_squat"}),
    "dips": frozenset({"tricep_dip", "chest_dip"}),
}

# ── Injury logic (Task 6) ─────────────────────────────────────────────────────
# Blocked catalog ids per pain flag. "moderate" blocks apply at moderate and
# severe; "severe" blocks only at severe. Mild pain never blocks — the exercise
# keeps a caution cue instead.

_INJURY_BLOCKS: dict[str, dict[str, frozenset[str]]] = {
    "knee": {
        "moderate": frozenset({"back_squat", "front_squat"}),
        "severe": frozenset({"walking_lunge", "bulgarian_split_squat"}),
    },
    "lower_back": {
        "moderate": frozenset({"deadlift", "romanian_deadlift", "bent_over_row", "back_squat"}),
        "severe": frozenset({"front_squat", "t_bar_row", "barbell_shrug", "ab_wheel"}),
    },
    "shoulder": {
        "moderate": frozenset({"overhead_press", "chest_dip", "tricep_dip", "bb_bench_press", "incline_bb_press", "upright_row"}),
        "severe": frozenset({"skull_crusher", "arnold_press"}),
    },
    "hip": {
        "moderate": frozenset({"back_squat", "front_squat"}),
        "severe": frozenset({"walking_lunge", "hip_adduction"}),
    },
    "wrist": {
        "moderate": frozenset({"barbell_curl", "skull_crusher", "close_grip_bench", "upright_row"}),
        "severe": frozenset({"bb_bench_press", "incline_bb_press", "overhead_press", "front_squat"}),
    },
    "elbow": {
        "moderate": frozenset({"skull_crusher", "close_grip_bench", "tricep_dip", "chest_dip", "preacher_curl"}),
        "severe": frozenset({"barbell_curl", "tricep_kickback"}),
    },
    "ankle": {"moderate": frozenset(), "severe": frozenset({"walking_lunge"})},
    "neck": {"moderate": frozenset(), "severe": frozenset({"barbell_shrug"})},
}

# Caution cues appended to exercises in patterns the pain flag touches.
_INJURY_PATTERN_CUES: dict[str, tuple[frozenset[str], str]] = {
    "knee": (frozenset({"squat", "lunge", "quad"}),
             "Knee note: controlled tempo, knees track the toes, stay in a pain-free range."),
    "lower_back": (frozenset({"hinge", "squat", "horizontal_pull"}),
                   "Back note: brace hard, keep a neutral spine, and cap the load before form breaks."),
    "shoulder": (frozenset({"horizontal_push", "incline_push", "vertical_push"}),
                 "Shoulder note: set the shoulder blades, keep the range pain-free, stop on any sharp pain."),
    "hip": (frozenset({"squat", "lunge", "hinge", "adductor"}),
            "Hip note: adjust stance and depth to stay pain-free — no forced range."),
    "wrist": (frozenset({"biceps", "triceps", "horizontal_push", "vertical_push"}),
              "Wrist note: prefer a neutral grip and use straps if it helps."),
    "elbow": (frozenset({"biceps", "triceps"}),
              "Elbow note: neutral grips and cables over straight bars; stop shy of pain."),
}

# Prehab/corrective slot appended to matching days (strengthening-style work,
# not medical rehab). (day_focus_match, slot_key, sets, reps, cue, summary)
_INJURY_PREHAB: dict[str, dict[str, Any]] = {
    "knee": {
        "day_focus": frozenset({"lower", "legs", "full_body"}),
        "slot_key": "knee_stability",
        "candidates": ("step_up", "leg_extension"),
        "sets": 2, "reps": "10-15",
        "cue": "Slow 3-second lowering, knee tracking straight over the toes — quad control work.",
        "summary": "Added knee-stability work (controlled step-ups / terminal knee-extension style) for the flagged knee.",
    },
    "lower_back": {
        "day_focus": frozenset({"lower", "legs", "full_body"}),
        "slot_key": "core_stability",
        "candidates": ("plank", "crunch"),
        "sets": 2, "reps": "30-45 sec",
        "cue": "Brace, ribs down, neutral spine — anti-extension core stability for the lower back.",
        "summary": "Added core-stability work (plank-style bracing) to support the lower back.",
    },
    "shoulder": {
        "day_focus": frozenset({"push", "upper", "full_body", "chest_back", "shoulders_arms"}),
        "slot_key": "scapular_health",
        "candidates": ("face_pull", "rear_delt_fly"),
        "sets": 2, "reps": "12-15",
        "cue": "Pull to the forehead, rotate out, control the return — rear delt and scapular control.",
        "summary": "Added rear-delt/scapular work (face pulls / reverse flys) to support the flagged shoulder.",
    },
    "hip": {
        "day_focus": frozenset({"lower", "legs", "full_body"}),
        "slot_key": "hip_support",
        "candidates": ("hip_thrust", "hip_abduction", "step_up"),
        "sets": 2, "reps": "10-15",
        "cue": "Pain-free range only, squeeze the glutes, no forced depth.",
        "summary": "Added glute/hip support work in a tolerated range for the flagged hip.",
    },
}

# ── Cardio guidance (Task 9) ──────────────────────────────────────────────────

CARDIO_BY_OVERLAY: dict[str, dict[str, Any]] = {
    "recomp": {
        "steps_per_day": "8000-10000",
        "sessions": "2-4 zone-2 sessions/week or 20-30 min incline walks after lifting",
        "rule": "Cardio comes after lifting and must not interfere with progressive lifting.",
    },
    "fat_loss": {
        "steps_per_day": "10000+",
        "sessions": "3-5 cardio sessions/week depending on recovery, mostly zone 2",
        "intervals": "Optional intervals only if advanced or athletic.",
        "rule": "Manage fatigue — steps and easy cardio do the work, lifting stays heavy.",
    },
    "muscle_gain": {
        "steps_per_day": "7000-10000",
        "sessions": "1-3 easy zone-2 sessions/week",
        "rule": "Cardio must not hurt progressive overload.",
    },
    "strength": {
        "steps_per_day": "6000-8000",
        "sessions": "Low-to-moderate easy cardio; keep conditioning away from heavy lower days.",
    },
    "powerbuilding": {
        "steps_per_day": "7000-9000",
        "sessions": "1-2 easy zone-2 sessions/week, never before heavy lifts.",
    },
    "athletic": {
        "steps_per_day": "8000+",
        "conditioning": "2-3x/week conditioning matched to the sport — intervals, tempo runs, sleds, carries where available.",
    },
    "aesthetic": {
        "steps_per_day": "8000-10000",
        "sessions": "2-3 easy zone-2 sessions/week or incline walks after lifting",
        "rule": "Cardio supports leanness without cutting into recovery.",
    },
}

# ── Nutrition pairing (Task 10) ───────────────────────────────────────────────

NUTRITION_BY_OVERLAY: dict[str, dict[str, Any]] = {
    "recomp": {
        "phase": "maintenance_to_small_deficit",
        "deficit_cal": "0-300",
        "protein_g_per_lb": "0.8-1.0",
        "carbs": "Center carbohydrates around training sessions.",
        "tracking": "Weekly weight trend plus photos/measurements — the scale may not move while composition changes.",
    },
    "fat_loss": {
        "phase": "deficit",
        "deficit_cal": "300-500",
        "protein_g_per_lb": "0.8-1.0",
        "steps": "Keep daily steps high; adjust calories based on the 2-week weight trend.",
    },
    "muscle_gain": {
        "phase": "small_surplus",
        "surplus_cal": "100-250",
        "protein_g_per_lb": "0.8-1.0",
        "carbs": "Carbohydrates support training; aim for slow, steady weight gain.",
    },
    "strength": {
        "phase": "maintenance_to_small_surplus",
        "surplus_cal": "0-200",
        "protein_g_per_lb": "0.8-1.0",
        "carbs": "Carbohydrates before and after training; protein consistent every day.",
    },
    "powerbuilding": {
        "phase": "maintenance_to_small_surplus",
        "surplus_cal": "0-200",
        "protein_g_per_lb": "0.8-1.0",
        "carbs": "Fuel the heavy work — carbs around sessions.",
    },
    "athletic": {
        "phase": "maintenance",
        "protein_g_per_lb": "0.8-1.0",
        "carbs": "Carbohydrates scaled to conditioning volume.",
    },
    "aesthetic": {
        "phase": "lean_surplus_or_recomp",
        "surplus_cal": "0-200",
        "protein_g_per_lb": "0.8-1.0",
    },
}
_NUTRITION_DISCLAIMER = "General fitness nutrition guidance, not medical advice."

# ── Goal → overlay mapping (Task 7) ───────────────────────────────────────────

_GOAL_TO_OVERLAY = {
    "recomp": "recomp",
    "lose_fat_keep_muscle": "fat_loss",
    "build_muscle": "muscle_gain",
    "get_stronger": "strength",
    "strength_and_size": "powerbuilding",
    "athletic_performance": "athletic",
    "weak_point": "muscle_gain",
    "limited_time": "muscle_gain",
    "home_training": "muscle_gain",
}

_OVERLAY_LABELS = {
    "recomp": "Recomposition",
    "fat_loss": "Fat loss",
    "muscle_gain": "Muscle gain",
    "strength": "Strength",
    "powerbuilding": "Powerbuilding",
    "athletic": "Athletic performance",
    "aesthetic": "Aesthetic / bodybuilding",
}

_OVERLAY_NOTES = {
    "recomp": "Recomp overlay: hard progressive lifting stays, moderate accessory volume, steps + zone-2 cardio, maintenance-to-slight-deficit nutrition.",
    "fat_loss": "Fat-loss overlay: strength work preserved, calorie deficit and steps emphasized, lifting volume kept manageable to control fatigue.",
    "muscle_gain": "Muscle-gain overlay: hypertrophy volume, small surplus, progressive overload first; cardio secondary but present.",
    "strength": "Strength overlay: lower reps and longer rest on main lifts, fewer accessories, main lifts always first.",
    "powerbuilding": "Powerbuilding overlay: strength-biased first lift, hypertrophy accessories after, fatigue managed.",
    "athletic": "Athletic overlay: explosive intent on compounds, unilateral work and core kept, conditioning matched to the goal.",
    "aesthetic": "Aesthetic overlay: extra upper-chest, delt, arm, and back-width volume with more isolation work.",
}

_OVERLAY_TO_RX_GOAL = {
    "recomp": "recomp",
    "fat_loss": "lose_fat_keep_muscle",
    "muscle_gain": "build_muscle",
    "strength": "get_stronger",
    "powerbuilding": "strength_and_size",
    "athletic": "athletic_performance",
    "aesthetic": "build_muscle",
}

# ── Data model ────────────────────────────────────────────────────────────────


@dataclass(frozen=True)
class Slot:
    slot_key: str                     # movement slot name from the split layout
    role: str = ROLE_COMPOUND         # main | compound | isolation
    optional: bool = False            # droppable for short sessions / beginners
    variant: int = 0                  # rotates candidate preference for A/B days


@dataclass
class DayPlan:
    name: str
    focus: str                        # push | pull | legs | upper | lower | full_body | chest_back | shoulders_arms
    slots: list[Slot]


@dataclass
class ProgramSpec:
    """The contract for the program, created before any exercise is selected."""
    goal: str
    goal_overlay: str
    days_per_week: int
    training_days: list[int]          # weekday indices (0=Mon)
    experience: str
    session_length_minutes: int
    selected_split: str
    equipment: list[str]
    avoid_exercises: list[str]
    injuries: dict
    weak_points: list[str]
    weekly_movement_targets: dict = field(default_factory=dict)
    progression_model: str = PROGRESSION_MODEL
    deload_strategy: str = DELOAD_STRATEGY
    constraints: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return {
            "goal": self.goal,
            "goal_overlay": self.goal_overlay,
            "days_per_week": self.days_per_week,
            "training_days": list(self.training_days),
            "experience": self.experience,
            "session_length_minutes": self.session_length_minutes,
            "selected_split": self.selected_split,
            "equipment": list(self.equipment),
            "avoid_exercises": list(self.avoid_exercises),
            "injuries": dict(self.injuries),
            "weak_points": list(self.weak_points),
            "weekly_movement_targets": dict(self.weekly_movement_targets),
            "progression_model": self.progression_model,
            "deload_strategy": self.deload_strategy,
            "constraints": list(self.constraints),
            "warnings": list(self.warnings),
        }


# ── Helpers ───────────────────────────────────────────────────────────────────

_SESSION_MINUTES = {
    "under_45": 40, "fortyfive_to_60": 50, "sixty_to_75": 65,
    "seventyfive_to_90": 80, "no_preference": 60,
}

_FULL_GYM_TOKENS = frozenset({
    "full_commercial_gym", "full_gym", "commercial_gym", "gym",
})

# Client equipment token -> catalog equipment tokens it makes available.
_EQUIPMENT_GRANTS: dict[str, tuple[str, ...]] = {
    "barbell": ("barbell", "bench", "ez bar"),
    "barbells": ("barbell", "bench", "ez bar"),
    "dumbbell": ("dumbbell", "bench"),
    "dumbbells": ("dumbbell", "bench"),
    "adjustable_dumbbell": ("dumbbell", "bench"),
    "adjustable_dumbbells": ("dumbbell", "bench"),
    "home_gym": ("dumbbell", "bench", "barbell"),
    "machine": ("machine",),
    "machines": ("machine",),
    "cable": ("cable",),
    "cables": ("cable",),
    "kettlebell": ("kettlebell",),
    "kettlebells": ("kettlebell",),
    "bench": ("bench",),
    "smith_machine": ("smith machine",),
    "ez_bar": ("ez bar",),
    "bands": ("resistance band",),
    "resistance_bands": ("resistance band",),
    "pull_up_bar": ("pull-up bar",),
    "pullup_bar": ("pull-up bar",),
    "dip_station": ("dip station",),
    "squat_rack": ("barbell", "bench"),
    "bodyweight": ("bodyweight",),
    "bodyweight_only": ("bodyweight",),
    "body_weight": ("bodyweight",),
}


def _norm(value: object) -> str:
    return str(value or "").strip().lower()


def session_minutes(profile: ctp.ClientTrainingProfile, snapshot: Optional[Mapping[str, Any]] = None) -> int:
    intake = (snapshot or {}).get("intake") if isinstance((snapshot or {}).get("intake"), dict) else {}
    raw = intake.get("time_per_session")
    try:
        minutes = int(raw)
        if 20 <= minutes <= 150:
            return minutes
    except (TypeError, ValueError):
        pass
    return _SESSION_MINUTES.get(profile.session_length, 60)


def available_equipment_tokens(equipment: Sequence[str]) -> Optional[set[str]]:
    """Catalog equipment tokens the client can use. None means everything."""
    tokens = {_norm(e).replace(" ", "_") for e in equipment if _norm(e)}
    if not tokens or tokens & _FULL_GYM_TOKENS:
        return None
    available: set[str] = {"bodyweight"}
    for tok in tokens:
        available.update(_EQUIPMENT_GRANTS.get(tok, ()))
    # A loaded home setup effectively covers the "any of barbell/dumbbell" cases.
    return available


def _entry_usable(entry: cat.ExerciseEntry, available: Optional[set[str]]) -> bool:
    if available is None or not entry.equipment:
        return True
    return any(eq in available for eq in entry.equipment)


def _avoided_ids(avoid_tokens: Sequence[str]) -> set[str]:
    """Resolve intake avoid tokens to concrete catalog ids."""
    blocked: set[str] = set()
    for token in avoid_tokens:
        t = _norm(token)
        if not t:
            continue
        blocked.update(AVOID_TO_IDS.get(t, ()))
        if cat.get_by_id(t) is not None:
            blocked.add(t)
        match = cat.match_exercise(t.replace("_", " "), threshold=0.75)
        if match is not None:
            blocked.add(match.entry.id)
    return blocked


def _severity_for(flag: str, pain_severity: Mapping[str, str]) -> str:
    sev = _norm(pain_severity.get(flag)) if pain_severity else ""
    return sev if sev in {"mild", "moderate", "severe"} else "moderate"


def injury_blocked_ids(pain_flags: Sequence[str], pain_severity: Mapping[str, str]) -> set[str]:
    blocked: set[str] = set()
    for flag in pain_flags:
        rules = _INJURY_BLOCKS.get(_norm(flag))
        if not rules:
            continue
        severity = _severity_for(_norm(flag), pain_severity)
        if severity == "mild":
            continue
        blocked.update(rules.get("moderate", frozenset()))
        if severity == "severe":
            blocked.update(rules.get("severe", frozenset()))
    return blocked


def _name_matches(entry: cat.ExerciseEntry, tokens: Sequence[str]) -> bool:
    norm_name = cat.normalize_name(entry.name)
    for token in tokens:
        t = cat.normalize_name(str(token).replace("_", " "))
        if not t:
            continue
        if t == entry.id or t in norm_name or norm_name in t:
            return True
    return False


# ── Task 2: program spec ──────────────────────────────────────────────────────


def _split_adapter():
    from app.services import coaching_template_library as _lib  # noqa: F401 - load order
    from app.services import coaching_split_adapter

    return coaching_split_adapter


def create_program_spec(client_context: ctp.ClientProgramContext) -> ProgramSpec:
    """Create the program contract before any exercise is selected."""
    profile = client_context.profile
    split_adapter = _split_adapter()
    target_days, day_notes = split_adapter.effective_target_days(profile)
    training_days = split_adapter.map_training_days(target_days, profile.available_days)

    overlay = _resolve_goal_overlay(client_context)
    spec = ProgramSpec(
        goal=profile.goal,
        goal_overlay=overlay,
        days_per_week=target_days,
        training_days=training_days,
        experience=profile.experience_level,
        session_length_minutes=session_minutes(profile, client_context.snapshot),
        selected_split="",
        equipment=[str(e) for e in profile.equipment],
        avoid_exercises=[str(a) for a in profile.exercises_to_avoid],
        injuries={
            "pain_flags": list(profile.pain_flags),
            "pain_severity": dict(profile.pain_severity),
            "pain_notes": profile.pain_notes,
        },
        weak_points=[str(w) for w in profile.weak_points],
        constraints=list(day_notes),
    )
    spec.selected_split = select_dynamic_split(spec, client_context)
    return spec


def _aesthetic_preference(client_context: ctp.ClientProgramContext) -> bool:
    """Aesthetic/bodybuilding/arms/shoulders/chest-back preference signals."""
    profile = client_context.profile
    text = " ".join((
        client_context.goal_detail, client_context.motivation,
        profile.custom_split_notes, str(profile.sport_context or ""),
    )).lower()
    if any(hint in text for hint in _AESTHETIC_TEXT_HINTS):
        return True
    focus = {_norm(w) for w in (*profile.weak_points, *client_context.body_focus_areas)}
    if focus & _AESTHETIC_FOCUS_AREAS:
        return True
    if {"chest", "back"} <= focus:
        return True
    if profile.keep_current_split and _norm(profile.current_split or "") in {"body_part", "bro_split", "arnold"}:
        return True
    return False


def _resolve_goal_overlay(client_context: ctp.ClientProgramContext) -> str:
    overlay = _GOAL_TO_OVERLAY.get(client_context.profile.goal, "muscle_gain")
    # An explicit aesthetic/bodybuilding preference upgrades hypertrophy-family
    # goals to the aesthetic overlay (it never overrides strength/fat-loss).
    if overlay in {"muscle_gain"} and _aesthetic_preference(client_context):
        return "aesthetic"
    return overlay


# ── Task 3: dynamic split selector ────────────────────────────────────────────


def select_dynamic_split(
    program_spec: ProgramSpec,
    client_context: Optional[ctp.ClientProgramContext] = None,
) -> str:
    """Split is determined by days/week; goal only decides the 6-day variant."""
    days = max(1, min(6, program_spec.days_per_week))
    if days == 1:
        return SPLIT_FULL_BODY
    if days == 2:
        return SPLIT_FULL_BODY_AB
    if days == 3:
        return SPLIT_UL_FB
    if days == 4:
        return SPLIT_ULUL
    if days == 5:
        return SPLIT_PPLUL
    # 6 days: Arnold for aesthetic/bodybuilding/arms/shoulders/chest-back
    # preference; PPL x2 for hypertrophy/recomp/strength-hypertrophy.
    if program_spec.goal_overlay == "aesthetic":
        return SPLIT_ARNOLD
    if client_context is not None and _aesthetic_preference(client_context):
        return SPLIT_ARNOLD
    return SPLIT_PPL_X2


# ── Task 4: workout slots per split ───────────────────────────────────────────


def _s(key: str, role: str = ROLE_COMPOUND, *, optional: bool = False, variant: int = 0) -> Slot:
    return Slot(slot_key=key, role=role, optional=optional, variant=variant)


def build_workout_slots(program_spec: ProgramSpec) -> list[DayPlan]:
    """Movement-slot day layouts for the selected split (no exercises yet)."""
    split = program_spec.selected_split

    if split == SPLIT_FULL_BODY:
        return [DayPlan("Full Body", "full_body", [
            _s("primary_squat", ROLE_MAIN),          # primary_squat_or_leg_press
            _s("horizontal_push"),
            _s("vertical_or_horizontal_pull"),
            _s("hip_hinge_or_hamstring"),
            _s("shoulders_or_arms", ROLE_ISOLATION),
            _s("core_or_carry", ROLE_ISOLATION, optional=True),
        ])]

    if split == SPLIT_FULL_BODY_AB:
        return [
            DayPlan("Full Body A", "full_body", [
                _s("primary_squat", ROLE_MAIN),
                _s("horizontal_push"),
                _s("vertical_pull"),
                _s("hamstring_curl_or_hinge", ROLE_ISOLATION),
                _s("lateral_raise", ROLE_ISOLATION),
                _s("arms_or_core", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Full Body B", "full_body", [
                _s("hip_hinge", ROLE_MAIN),
                _s("incline_or_vertical_push"),
                _s("horizontal_pull"),
                _s("unilateral_lower"),
                _s("rear_delt", ROLE_ISOLATION),
                _s("arms_or_core", ROLE_ISOLATION, optional=True, variant=1),
            ]),
        ]

    if split == SPLIT_UL_FB:
        return [
            DayPlan("Upper", "upper", [
                _s("horizontal_push", ROLE_MAIN),
                _s("vertical_pull"),
                _s("secondary_press"),
                _s("horizontal_pull"),
                _s("lateral_raise", ROLE_ISOLATION),
                _s("biceps", ROLE_ISOLATION, optional=True),
                _s("triceps", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Lower", "lower", [
                _s("primary_squat", ROLE_MAIN),
                _s("hip_hinge"),
                _s("unilateral_lower"),
                _s("hamstring_curl", ROLE_ISOLATION),
                _s("calves", ROLE_ISOLATION, optional=True),
                _s("core", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Full Body", "full_body", [
                _s("lower_compound", ROLE_MAIN),
                _s("upper_push"),
                _s("upper_pull"),
                _s("glute_or_hamstring", ROLE_ISOLATION),
                _s("shoulders", ROLE_ISOLATION),
                _s("arms_or_core", ROLE_ISOLATION, optional=True),
            ]),
        ]

    if split == SPLIT_ULUL:
        return [
            DayPlan("Upper A", "upper", [
                _s("primary_horizontal_push", ROLE_MAIN),
                _s("vertical_pull"),
                _s("secondary_press"),
                _s("horizontal_pull"),
                _s("lateral_raise", ROLE_ISOLATION),
                _s("triceps_or_biceps", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Lower A", "lower", [
                _s("primary_squat", ROLE_MAIN),
                _s("hip_hinge"),
                _s("quad_accessory", ROLE_ISOLATION),
                _s("hamstring_curl", ROLE_ISOLATION),
                _s("calves", ROLE_ISOLATION, optional=True),
                _s("core", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Upper B", "upper", [
                _s("incline_or_vertical_push", ROLE_MAIN),
                _s("horizontal_pull", variant=1),
                _s("secondary_chest", ROLE_ISOLATION),
                _s("vertical_pull", variant=1),
                _s("rear_delt", ROLE_ISOLATION),
                _s("arms", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Lower B", "lower", [
                _s("squat_variation_or_leg_press", ROLE_MAIN),
                _s("hinge_or_glute_bridge"),
                _s("unilateral_lower"),
                _s("hamstring", ROLE_ISOLATION, variant=1),
                _s("adductors_or_calves", ROLE_ISOLATION, optional=True),
                _s("core", ROLE_ISOLATION, optional=True, variant=1),
            ]),
        ]

    if split == SPLIT_PPLUL:
        return [
            DayPlan("Push", "push", [
                _s("primary_horizontal_push", ROLE_MAIN),
                _s("incline_push"),
                _s("vertical_push"),
                _s("lateral_raise", ROLE_ISOLATION),
                _s("triceps", ROLE_ISOLATION),
            ]),
            DayPlan("Pull", "pull", [
                _s("vertical_pull", ROLE_MAIN),
                _s("horizontal_pull"),
                _s("secondary_pull"),
                _s("rear_delt", ROLE_ISOLATION),
                _s("biceps", ROLE_ISOLATION),
            ]),
            DayPlan("Legs", "legs", [
                _s("primary_squat", ROLE_MAIN),
                _s("hip_hinge"),
                _s("unilateral_lower"),
                _s("hamstring_curl", ROLE_ISOLATION),
                _s("calves_or_adductors", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Upper", "upper", [
                _s("upper_push", ROLE_MAIN, variant=1),
                _s("upper_pull", variant=1),
                _s("secondary_chest", ROLE_ISOLATION),
                _s("secondary_back", variant=1),
                _s("shoulders", ROLE_ISOLATION, variant=1),
                _s("arms", ROLE_ISOLATION, optional=True),
            ]),
            DayPlan("Lower", "lower", [
                _s("squat_variation_or_leg_press", ROLE_MAIN),
                _s("hinge_or_glute_bridge"),
                _s("unilateral_lower", variant=1),
                _s("hamstring", ROLE_ISOLATION, variant=1),
                _s("calves_core_or_adductors", ROLE_ISOLATION, optional=True),
            ]),
        ]

    if split == SPLIT_ARNOLD:
        def chest_back(variant: int, suffix: str) -> DayPlan:
            return DayPlan(f"Chest + Back {suffix}", "chest_back", [
                _s("horizontal_push", ROLE_MAIN, variant=variant),
                _s("vertical_pull", variant=variant),
                _s("incline_push", variant=variant),
                _s("horizontal_pull", variant=variant),
                _s("secondary_chest", ROLE_ISOLATION, variant=variant),
                _s("rear_delt", ROLE_ISOLATION, optional=True, variant=variant),
            ])

        def shoulders_arms(variant: int, suffix: str) -> DayPlan:
            return DayPlan(f"Shoulders + Arms {suffix}", "shoulders_arms", [
                _s("shoulder_press", ROLE_MAIN, variant=variant),
                _s("lateral_raise", ROLE_ISOLATION, variant=variant),
                _s("rear_delt", ROLE_ISOLATION, variant=variant),
                _s("biceps", ROLE_ISOLATION, variant=variant),
                _s("triceps", ROLE_ISOLATION, variant=variant),
            ])

        def legs(variant: int, suffix: str) -> DayPlan:
            return DayPlan(f"Legs {suffix}", "legs", [
                _s("primary_squat" if variant == 0 else "squat_variation_or_leg_press", ROLE_MAIN),
                _s("hip_hinge" if variant == 0 else "hinge_or_glute_bridge"),
                _s("unilateral_lower", variant=variant),
                _s("hamstring_curl", ROLE_ISOLATION, variant=variant),
                _s("calves", ROLE_ISOLATION, optional=True),
            ])

        return [
            chest_back(0, "A"), shoulders_arms(0, "A"), legs(0, "A"),
            chest_back(1, "B"), shoulders_arms(1, "B"), legs(1, "B"),
        ]

    # SPLIT_PPL_X2 (default 6-day)
    def push(variant: int, suffix: str) -> DayPlan:
        return DayPlan(f"Push {suffix}", "push", [
            _s("horizontal_push" if variant == 0 else "incline_push", ROLE_MAIN),
            _s("incline_push" if variant == 0 else "horizontal_push", variant=variant),
            _s("vertical_push", variant=variant),
            _s("lateral_raise", ROLE_ISOLATION, variant=variant),
            _s("triceps", ROLE_ISOLATION, variant=variant),
        ])

    def pull(variant: int, suffix: str) -> DayPlan:
        return DayPlan(f"Pull {suffix}", "pull", [
            _s("vertical_pull" if variant == 0 else "horizontal_pull", ROLE_MAIN),
            _s("horizontal_pull" if variant == 0 else "vertical_pull", variant=variant),
            _s("secondary_pull", variant=variant),
            _s("rear_delt", ROLE_ISOLATION, variant=variant),
            _s("biceps", ROLE_ISOLATION, variant=variant),
        ])

    def legs_day(variant: int, suffix: str) -> DayPlan:
        return DayPlan(f"Legs {suffix}", "legs", [
            _s("primary_squat" if variant == 0 else "squat_variation_or_leg_press", ROLE_MAIN),
            _s("hip_hinge" if variant == 0 else "hinge_or_glute_bridge"),
            _s("unilateral_lower", variant=variant),
            _s("hamstring_curl", ROLE_ISOLATION, variant=variant),
            _s("calves_or_adductors", ROLE_ISOLATION, optional=True, variant=variant),
        ])

    return [
        push(0, "A"), pull(0, "A"), legs_day(0, "A"),
        push(1, "B"), pull(1, "B"), legs_day(1, "B"),
    ]


def _max_exercises_for(spec: ProgramSpec) -> int:
    minutes = spec.session_length_minutes
    if minutes < 45:
        cap = 5
    elif minutes < 60:
        cap = 6
    elif minutes <= 75:
        cap = 7
    else:
        cap = 8
    if spec.experience in {"zero_to_three_months", "returning_after_layoff"}:
        cap = min(cap, 6)
    return cap


def _trim_day_for_time(day: DayPlan, cap: int) -> tuple[DayPlan, list[str]]:
    notes: list[str] = []
    slots = list(day.slots)
    if len(slots) <= cap:
        return day, notes
    # Drop optional slots from the end first, then trailing isolation.
    for i in range(len(slots) - 1, -1, -1):
        if len(slots) <= cap:
            break
        if slots[i].optional:
            slots.pop(i)
    while len(slots) > cap:
        slots.pop()
    notes.append(f"Trimmed '{day.name}' to {len(slots)} movements for the session-length budget.")
    return DayPlan(day.name, day.focus, slots), notes


# ── Task 5: exercise selection from catalog ───────────────────────────────────

_NOVICE_DEPRIORITIZED = frozenset({"back_squat", "front_squat", "deadlift", "overhead_press"})

_UNSET: Any = object()


def select_exercise_for_slot(
    slot: Slot,
    client_context: ctp.ClientProgramContext,
    exercise_catalog: Optional[Sequence[cat.ExerciseEntry]] = None,
    *,
    used_ids: Optional[set[str]] = None,
    exclude_ids: Optional[set[str]] = None,
    avoided_ids: Optional[set[str]] = None,
    blocked_ids: Optional[set[str]] = None,
    available_tokens: Optional[set[str]] = _UNSET,
) -> Optional[cat.ExerciseEntry]:
    """Pick the best catalog exercise for a movement slot.

    Rules: match the slot's movement purpose, match available equipment,
    respect avoid_exercises and injury blocks, prefer liked exercises, skip
    disliked ones, and never duplicate an exercise already used that day.
    """
    profile = client_context.profile
    used = used_ids or set()
    excluded = exclude_ids or set()
    avoided = avoided_ids if avoided_ids is not None else _avoided_ids(profile.exercises_to_avoid)
    blocked = blocked_ids if blocked_ids is not None else injury_blocked_ids(
        profile.pain_flags, profile.pain_severity
    )
    if available_tokens is _UNSET:
        available_tokens = available_equipment_tokens(profile.equipment)

    candidates = list(SLOT_CANDIDATES.get(slot.slot_key, ()))
    if not candidates:
        return None
    # A/B variation: rotate the preference order so paired days differ.
    if slot.variant:
        shift = slot.variant % len(candidates)
        candidates = candidates[shift:] + candidates[:shift]
    # True novices: push the heaviest barbell entries to the back of the line.
    if profile.experience_level in {"zero_to_three_months", "returning_after_layoff"}:
        candidates.sort(key=lambda cid: cid in _NOVICE_DEPRIORITIZED)

    preferred = [t for t in client_context.preferred_exercises if str(t).strip()]
    disliked = [t for t in client_context.disliked_exercises if str(t).strip()]

    def _usable(cid: str, allow_disliked: bool) -> Optional[cat.ExerciseEntry]:
        if cid in used or cid in excluded or cid in avoided or cid in blocked:
            return None
        entry = None
        if exercise_catalog is not None:
            entry = next((e for e in exercise_catalog if e.id == cid), None)
        else:
            entry = cat.get_by_id(cid)
        if entry is None:
            return None
        if not _entry_usable(entry, available_tokens):
            return None
        if not allow_disliked and disliked and _name_matches(entry, disliked):
            return None
        return entry

    # 1) preferred exercise that fits this slot wins
    if preferred:
        for cid in candidates:
            entry = _usable(cid, allow_disliked=False)
            if entry is not None and _name_matches(entry, preferred):
                return entry
    # 2) first candidate passing every filter
    for cid in candidates:
        entry = _usable(cid, allow_disliked=False)
        if entry is not None:
            return entry
    # 3) allow disliked rather than leaving a hole (flagged for coach review upstream)
    for cid in candidates:
        entry = _usable(cid, allow_disliked=True)
        if entry is not None:
            return entry
    return None


def _reps_for(role: str, group: str, prescription: rx.GoalPrescription) -> str:
    # Failure protocol overrides goal-specific rep ranges: reps stay low and
    # capped so failure always lands inside a hard, productive window.
    return rx.failure_reps(role, group)


def _rest_for(role: str, group: str, prescription: rx.GoalPrescription) -> int:
    slot_rx = rx.slot_rx(prescription, role)
    if slot_rx.rest:
        return slot_rx.rest[1]
    if role == ROLE_ISOLATION and group in _SMALL_ISOLATION_GROUPS:
        return _SMALL_ISOLATION_REST
    return _BASE_REST[role]


def _sets_for(role: str, spec: ProgramSpec, prescription: rx.GoalPrescription) -> int:
    # Failure protocol: every exercise is 2 sets, regardless of goal or experience.
    return rx.FAILURE_SETS


# ── Blueprint build (slots -> concrete exercises) ─────────────────────────────


def _build_blueprint(
    spec: ProgramSpec,
    client_context: ctp.ClientProgramContext,
) -> tuple[list[dict], list[str], list[str], list[dict]]:
    """Fill every slot with a concrete exercise. Returns
    (blueprint_days, personalization, warnings, substitutions)."""
    profile = client_context.profile
    prescription = rx.resolve_prescription(
        _OVERLAY_TO_RX_GOAL.get(spec.goal_overlay, profile.goal), profile.secondary_goal
    )
    avoided = _avoided_ids(profile.exercises_to_avoid)
    blocked = injury_blocked_ids(profile.pain_flags, profile.pain_severity)
    available = available_equipment_tokens(profile.equipment)
    cap = _max_exercises_for(spec)

    personalization: list[str] = []
    warnings: list[str] = []
    substitutions: list[dict] = []

    days = build_workout_slots(spec)
    blueprint: list[dict] = []
    for day in days:
        day, trim_notes = _trim_day_for_time(day, cap)
        personalization.extend(trim_notes)
        used_ids: set[str] = set()
        used_names: set[str] = set()
        exercises: list[dict] = []
        for slot in day.slots:
            entry = select_exercise_for_slot(
                slot, client_context,
                used_ids=used_ids, avoided_ids=avoided, blocked_ids=blocked,
                available_tokens=available,
            )
            if entry is None:
                warnings.append(
                    f"No suitable exercise for slot '{slot.slot_key}' on {day.name} "
                    "(equipment/avoid/injury constraints) — slot skipped for coach review."
                )
                continue
            if cat.normalize_name(entry.name) in used_names:
                continue
            default = SLOT_CANDIDATES.get(slot.slot_key, ("",))[0]
            if default and entry.id != default:
                reason_bits = []
                if default in avoided:
                    reason_bits.append("client avoid list")
                if default in blocked:
                    reason_bits.append("injury/limitation")
                default_entry = cat.get_by_id(default)
                if default_entry is not None and not _entry_usable(default_entry, available):
                    reason_bits.append("equipment")
                if default in used_ids:
                    reason_bits.append("already used this day")
                if reason_bits:
                    default_name = default_entry.name if default_entry is not None else default
                    substitutions.append({
                        "slot": slot.slot_key, "day": day.name,
                        "replaced": default_name, "with": entry.name,
                        "reason": ", ".join(reason_bits),
                    })
            group = _ID_GROUP.get(entry.id, slot.slot_key)
            used_ids.add(entry.id)
            used_names.add(cat.normalize_name(entry.name))
            exercises.append({
                "name": entry.name,
                "exercise_id": entry.id,
                "slot_key": slot.slot_key,
                "substitution_group": group,
                "role": slot.role,
                "sets": _sets_for(slot.role, spec, prescription),
                "reps": _reps_for(slot.role, group, prescription),
                "rest_sec": _rest_for(slot.role, group, prescription),
                "cue": GROUP_CUES.get(group, ""),
                "muscles": list(_GROUP_MUSCLES.get(group, ())),
            })
        blueprint.append({"day_name": day.name, "focus": day.focus, "exercises": exercises})

    if avoided:
        personalization.append(
            "Excluded the exercises on your avoid list: "
            + ", ".join(sorted(profile.exercises_to_avoid)) + "."
        )
    if available is not None:
        personalization.append("Exercise selection limited to your available equipment.")
    if substitutions:
        personalization.append(
            f"Made {len(substitutions)} substitution(s) within the same movement pattern."
        )
    return blueprint, personalization, warnings, substitutions


# ── Task 6: injury and limitation logic ───────────────────────────────────────


def apply_injury_constraints(
    blueprint: list[dict],
    client_context: ctp.ClientProgramContext,
    spec: ProgramSpec,
) -> list[str]:
    """Add caution cues and prehab-style strengthening work for flagged areas.

    Exercise *blocking* already happened during selection; this pass works
    around limitations (cues) and adds supportive work when appropriate. It is
    not medical rehab. Returns the list of injury modifications applied.
    """
    profile = client_context.profile
    modifications: list[str] = []
    cap = _max_exercises_for(spec)
    avoided = _avoided_ids(profile.exercises_to_avoid)
    blocked = injury_blocked_ids(profile.pain_flags, profile.pain_severity)
    available = available_equipment_tokens(profile.equipment)

    for flag in profile.pain_flags:
        f = _norm(flag)
        pattern_cue = _INJURY_PATTERN_CUES.get(f)
        if pattern_cue:
            groups, cue = pattern_cue
            touched = False
            for day in blueprint:
                for ex in day["exercises"]:
                    if ex.get("substitution_group") in groups and cue not in ex.get("cue", ""):
                        ex["cue"] = f"{ex.get('cue', '')} {cue}".strip()
                        touched = True
            if touched:
                modifications.append(
                    f"Added {f.replace('_', ' ')} coaching cues to affected movement patterns."
                )

        prehab = _INJURY_PREHAB.get(f)
        if not prehab:
            continue
        added = False
        for day in blueprint:
            if added or day["focus"] not in prehab["day_focus"]:
                continue
            if len(day["exercises"]) >= cap + 1:
                continue
            existing = {ex["exercise_id"] for ex in day["exercises"]}
            for cid in prehab["candidates"]:
                if cid in existing or cid in avoided or cid in blocked:
                    continue
                entry = cat.get_by_id(cid)
                if entry is None or not _entry_usable(entry, available):
                    continue
                group = _ID_GROUP.get(cid, "core")
                day["exercises"].append({
                    "name": entry.name,
                    "exercise_id": entry.id,
                    "slot_key": prehab["slot_key"],
                    "substitution_group": group,
                    "role": ROLE_ISOLATION,
                    "sets": prehab["sets"],
                    "reps": prehab["reps"],
                    "rest_sec": 60,
                    "cue": prehab["cue"],
                    "muscles": list(_GROUP_MUSCLES.get(group, ())),
                    "prehab": True,
                })
                modifications.append(prehab["summary"])
                added = True
                break
    return modifications


# ── Task 7: goal overlays ─────────────────────────────────────────────────────


def apply_goal_overlay(
    blueprint: list[dict],
    program_spec: ProgramSpec,
    client_context: ctp.ClientProgramContext,
) -> dict:
    """Apply the goal overlay: cardio + nutrition pairing, structural biases,
    and overlay notes. The split itself is never changed here."""
    profile = client_context.profile
    overlay = program_spec.goal_overlay
    notes: list[str] = [_OVERLAY_NOTES.get(overlay, "")]

    cardio = dict(CARDIO_BY_OVERLAY.get(overlay, CARDIO_BY_OVERLAY["muscle_gain"]))
    nutrition = dict(NUTRITION_BY_OVERLAY.get(overlay, NUTRITION_BY_OVERLAY["muscle_gain"]))
    nutrition["note"] = _NUTRITION_DISCLAIMER

    from app.services import coaching_cardio_preference as cardio_pref

    cardio = cardio_pref.apply_cardio_preference(cardio, profile)
    if profile.nutrition_phase == "maintenance":
        nutrition["phase"] = "maintenance"
    elif profile.nutrition_phase in {"cut", "fat_loss_deficit"}:
        nutrition["phase"] = "deficit"

    # Weak-point / glute-lower bias: pull matching accessories forward and give
    # the first two an extra set (unless the session budget is tight).
    weak = {_norm(w) for w in (*profile.weak_points, *client_context.body_focus_areas)}
    tight = program_spec.session_length_minutes < 45
    if weak:
        biased = False
        for day in blueprint:
            head, tail = day["exercises"][:1], day["exercises"][1:]
            hits = [ex for ex in tail if _matches_weak_point(ex, weak)]
            rest = [ex for ex in tail if not _matches_weak_point(ex, weak)]
            if not hits:
                continue
            if not tight:
                for ex in hits[:2]:
                    ex["sets"] = min(4, int(ex["sets"]) + 1)
                    ex["weak_point_focus"] = True
            day["exercises"] = head + hits + rest
            biased = True
        if biased:
            notes.append(
                "Weak-point focus: accessories for "
                + ", ".join(sorted(weak))
                + " moved earlier" + ("" if tight else " with an extra set") + "."
            )
    if weak & {"glutes", "glute"}:
        notes.append("Glute/lower focus: hip thrust, hinge, and abduction work prioritized on lower days.")

    return {
        "overlay": overlay,
        "label": _OVERLAY_LABELS.get(overlay, overlay.title()),
        "cardio_rules": cardio,
        "nutrition_pairing": nutrition,
        "notes": [n for n in notes if n],
    }


def _matches_weak_point(ex: Mapping[str, Any], weak: set[str]) -> bool:
    group = str(ex.get("substitution_group") or "")
    mapping: dict[str, set[str]] = {
        "glutes": {"hinge", "glute", "lunge"}, "glute": {"hinge", "glute", "lunge"},
        "back": {"vertical_pull", "horizontal_pull", "rear_delt"},
        "chest": {"horizontal_push", "incline_push", "fly"},
        "arms": {"biceps", "triceps"},
        "shoulders": {"vertical_push", "lateral_raise", "rear_delt"},
        "hamstrings": {"hinge", "hamstring"}, "quads": {"squat", "quad"},
        "calves": {"calf"}, "core": {"core"}, "legs": {"squat", "hinge", "lunge", "hamstring", "quad"},
    }
    return any(group in mapping.get(w, set()) for w in weak)


# ── Task 8: progression / weekly phases ───────────────────────────────────────


@dataclass(frozen=True)
class WeekPhase:
    label: str
    effort: str
    set_delta: int = 0
    note: str = ""


def week_phase(week: int, *, beginner: bool = False, deload_week: int = DELOAD_WEEK) -> WeekPhase:
    if week == deload_week:
        return WeekPhase(
            "Deload",
            "Stop every set 2-3 reps shy of failure — recovery week, keep the movements crisp.",
            set_delta=-1,
            note="Deload: sets cut ~30-50%, loads held, everything 2-3 reps shy of failure.",
        )
    if week == 1:
        return WeekPhase(
            "Technique",
            "Leave 2 clean reps in reserve — this week is about owning the movements and finding working weights.",
            note="Technique week: log every set (weight, reps, RIR); loads build from here.",
        )
    if week <= 4:
        effort = (
            "Work at 1-2 reps in reserve; add reps first, add load when the top of the range is owned."
            if not beginner else
            "Keep 2 honest reps in reserve; add reps before load and keep form perfect."
        )
        return WeekPhase("Build", effort, note="Build weeks: double progression — reps first, then load.")
    if week > deload_week:
        return WeekPhase(
            "Rebuild",
            "Resume slightly below your pre-deload loads and build back up — 1-2 reps in reserve.",
            note="Post-deload: start a touch lighter and rebuild to new rep PRs.",
        )
    # weeks 5..deload-1 — hard push
    effort = (
        "Push hard — last set near failure where the movement allows it."
        if not beginner else
        "Push the last set to about 1 rep in reserve — hard, never ugly."
    )
    return WeekPhase("Push", effort, note="Push weeks: last sets near failure, log everything.")


# Per-role effort language so every row doesn't repeat the same sentence.
# Keyed by phase label; falls back to the phase's own effort text.
_ROLE_EFFORT: dict[str, dict[str, str]] = {
    "Technique": {
        ROLE_MAIN: "Leave 2 clean reps in reserve — find the working weight you'll build on.",
        ROLE_COMPOUND: "Stay 2 reps shy of failure and groove the pattern.",
        ROLE_ISOLATION: "Moderate effort, perfect reps — pick a weight that just reaches the top of the range.",
    },
    "Build": {
        ROLE_MAIN: "Work at 1-2 reps in reserve and chase the top of the rep range.",
        ROLE_COMPOUND: "1-2 reps in reserve — beat last week's reps before touching the load.",
        ROLE_ISOLATION: "Take each set within 1-2 reps of failure with strict form.",
    },
    "Push": {
        ROLE_MAIN: "Heavy but crisp — take the last set to 1 rep in reserve.",
        ROLE_COMPOUND: "Push the last set near failure with form intact.",
        ROLE_ISOLATION: "Last set to failure or just shy — no cheating reps.",
    },
    "Rebuild": {
        ROLE_MAIN: "Restart slightly below your pre-deload weight and build back to rep PRs.",
        ROLE_COMPOUND: "A touch lighter than pre-deload — 1-2 reps in reserve.",
        ROLE_ISOLATION: "Back to hard sets — 1-2 reps in reserve, full control.",
    },
    "Deload": {
        ROLE_MAIN: "Recovery week: hold the load, stop every set 2-3 reps shy of failure.",
        ROLE_COMPOUND: "Easy and crisp — 2-3 reps in reserve on every set.",
        ROLE_ISOLATION: "Half effort on purpose — smooth reps, 2-3 in reserve.",
    },
}

_BEGINNER_MAIN_EFFORT: dict[str, str] = {
    "Build": "Keep 2 honest reps in reserve; add reps before load and keep form perfect.",
    "Push": "Push the last set to about 1 rep in reserve — hard, never ugly.",
}


def _effort_for(role: str, phase: WeekPhase, *, beginner: bool) -> str:
    if beginner and role == ROLE_MAIN and phase.label in _BEGINNER_MAIN_EFFORT:
        return _BEGINNER_MAIN_EFFORT[phase.label]
    by_role = _ROLE_EFFORT.get(phase.label)
    if by_role:
        return by_role.get(role, phase.effort)
    return phase.effort


def _progression_tip(role: str, reps: str, phase: WeekPhase) -> str:
    """Concrete double-progression instruction tied to this exercise's rep range."""
    if phase.label == "Deload":
        return ""
    lo, sep, hi = str(reps).partition("-")
    if not sep or not lo.strip().isdigit() or not hi.strip().isdigit():
        return ""
    lo, hi = lo.strip(), hi.strip()
    if role == ROLE_MAIN:
        return f"Once every set hits {hi} with solid form, add weight and restart at {lo}."
    if role == ROLE_COMPOUND:
        return f"All sets at {hi} = time to add load and drop back to {lo}."
    return f"Build to {hi} clean reps, then go heavier and reset to {lo}."


def build_progression_rules(spec: ProgramSpec) -> dict:
    beginner = spec.experience in {"zero_to_three_months", "returning_after_layoff"}
    advanced = spec.experience == "three_plus_years"
    rules = {
        "method": PROGRESSION_MODEL,
        "sets_per_exercise": rx.FAILURE_SETS,
        "compound_rep_range": rx.FAILURE_COMPOUND_REPS,
        "isolation_rep_range": f"{rx.FAILURE_ACCESSORY_REPS} ({rx.FAILURE_SMALL_ISOLATION_REPS} on calves and lateral raises)",
        "rule": (
            f"2 working sets per exercise, both taken to failure — that failure should land "
            f"inside the target rep range (nothing over {rx.FAILURE_MAX_REPS} reps). When you "
            "hit the top of the range on both sets with clean form, add the smallest load and "
            "drop back to the bottom."
        ),
        "intensity_by_week": {
            "week_1": "technique week — reach failure inside the range with perfect form",
            "weeks_2_4": "every set to failure inside the rep range",
            "weeks_5_plus": "every set to failure inside the rep range, chase reps then load",
            f"week_{DELOAD_WEEK}": "deload — sets cut, stop short of failure to recover",
        },
        "log_every_set": True,
        "deload": {
            "week": DELOAD_WEEK,
            "strategy": DELOAD_STRATEGY,
            "note": "Reduce sets, keep the movement patterns, stop well short of failure. "
                    "After the deload, resume slightly lighter and rebuild.",
        },
    }
    if beginner:
        rules["experience_note"] = (
            "Beginner progression: fewer exercises, more technique focus, no failure work "
            "in the first weeks — add reps with perfect form before adding load."
        )
    elif advanced:
        rules["experience_note"] = (
            "Advanced: intensity techniques allowed sparingly on the final isolation set; "
            "no junk volume."
        )
    return rules


# ── Week generation ───────────────────────────────────────────────────────────


def _phase_reps(base_reps: str, phase: WeekPhase) -> str:
    if phase.label == "Deload" and "-" in base_reps:
        lo, _, hi = base_reps.partition("-")
        try:
            return f"{max(1, int(lo))}-{max(int(lo), int(hi) - 2)}"
        except ValueError:
            return base_reps
    return base_reps


def _generate_week(
    *,
    week: int,
    spec: ProgramSpec,
    blueprint: list[dict],
    client_context: ctp.ClientProgramContext,
    goal_ctx: ga.GoalAnchorContext,
    simplify: bool = False,
    adjustment_notes: Optional[Sequence[str]] = None,
) -> tuple[dict, list[dict]]:
    profile = client_context.profile
    beginner = spec.experience in {"zero_to_three_months", "returning_after_layoff"}
    phase = week_phase(week, beginner=beginner)
    if simplify:
        phase = WeekPhase(
            "Recovery",
            "Hold the loads, cut one accessory set, and prioritize sleep and form.",
            set_delta=-1,
            note="Recovery week requested from your check-in — volume pulled back.",
        )
    notes = list(adjustment_notes or [])
    workouts: list[dict] = []
    scheduled: list[dict] = []

    # Failure protocol carve-outs: deload/recovery weeks pull back to recover, and
    # clients who can't yet gauge failure train in reserve until they learn.
    knows_failure = getattr(profile, "intensity_comfort", "") != "does_not_know_failure"
    deload_phase = phase.label in {"Deload", "Recovery"}

    for di, day in enumerate(blueprint):
        weekday = spec.training_days[di % len(spec.training_days)] if spec.training_days else di
        ex_rows: list[dict] = []
        for j, ex in enumerate(day["exercises"]):
            prehab = bool(ex.get("prehab"))
            role = str(ex.get("role") or ROLE_COMPOUND)
            group = str(ex.get("substitution_group") or "")
            if prehab:
                # Prehab / activation work is not taken to failure.
                sets = int(ex["sets"])
                if phase.set_delta and sets > 1:
                    sets = max(1, sets + phase.set_delta)
                reps = _phase_reps(str(ex["reps"]), phase)
            else:
                # Failure protocol: 2 sets, low reps, every set to failure.
                sets = rx.FAILURE_SETS
                reps = rx.failure_reps(role, group)
            to_failure = (not prehab) and knows_failure and (not deload_phase)
            if prehab:
                effort = ""
            elif not knows_failure:
                effort = (
                    "Stop every set with about 2 clean reps left in the tank — "
                    "we'll build to true failure as you learn the lifts."
                )
            else:
                effort = _effort_for(role, phase, beginner=beginner)
            is_anchor = ex.get("role") == ROLE_MAIN and ga.is_anchor_pattern(
                ga.pattern_for_substitution_group(str(ex.get("substitution_group") or "")),
                goal_ctx.anchors,
            )
            # The week-phase banner goes on the day's first exercise only; every
            # other row gets effort + progression language specific to its role
            # and rep range so notes don't read as copy-paste.
            progression_hint = phase.note if j == 0 and phase.note else ""
            if j == 0 and notes:
                progression_hint = f"{notes[0]} {progression_hint}".strip()
            if not progression_hint and not ex.get("prehab"):
                progression_hint = _progression_tip(role, reps, phase)
            note = ga.build_detailed_exercise_note(
                exercise_name=str(ex["name"]),
                substitution_group=str(ex.get("substitution_group") or ""),
                sets=sets,
                reps=reps,
                intensity_note="",
                anchors=goal_ctx.anchors,
                pain_flags=goal_ctx.pain_flags,
                experience_level=profile.experience_level,
                injuries_text=goal_ctx.injuries_text,
                is_anchor_slot=is_anchor,
                progression_hint=progression_hint,
                cue=str(ex.get("cue") or ""),
                effort_text=effort,
                failure_protocol=to_failure,
                pain_severity=profile.pain_severity,
            )
            if ex.get("weak_point_focus"):
                note = f"{note} This is one of your priority areas — bring your best effort and progress it first."
            ex_rows.append({
                "name": ex["name"],
                "exercise_id": ex["exercise_id"],
                "sets": str(sets),
                "reps": reps,
                "rest_sec": ex["rest_sec"],
                "notes": note,
                "substitution_group": ex.get("substitution_group"),
                "role": ex.get("role"),
            })
        workouts.append({
            "day": di + 1,
            "name": day["day_name"],
            "duration": spec.session_length_minutes,
            "weekday": weekday,
            "exercises": ex_rows,
        })
        muscles = sorted({m for ex in day["exercises"] for m in ex.get("muscles", [])})
        primary = ex_rows[0] if ex_rows else {"sets": "3", "reps": "8-12"}
        scheduled.append({
            "week": week,
            "day": di + 1,
            "weekday": weekday,
            "label": day["day_name"],
            "muscles": muscles,
            "sets": int(str(primary["sets"]).split("-")[0] or "3"),
            "reps": primary["reps"],
            "duration": spec.session_length_minutes,
            "exercises": ex_rows,
            "note": phase.effort,
        })

    week_doc = {
        "week": week,
        "label": f"Week {week} · {phase.label}",
        "status": WEEK_STATUS_GENERATED,
        "workouts": workouts,
    }
    return week_doc, scheduled


def _placeholder_week(week: int) -> dict:
    return {
        "week": week,
        "label": f"Week {week} — unlocks after check-in",
        "status": WEEK_STATUS_LOCKED,
        "workouts": [],
    }


# ── Task 13: validation ───────────────────────────────────────────────────────


@dataclass
class ValidationResult:
    ok: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


_PUSH_GROUPS = frozenset({"horizontal_push", "incline_push", "vertical_push", "fly"})
_PULL_GROUPS = frozenset({"horizontal_pull", "vertical_pull", "rear_delt"})
_LOWER_GROUPS = frozenset({"squat", "hinge", "lunge", "hamstring", "quad", "glute"})


def validate_generated_program(
    program: Mapping[str, Any],
    client_context: ctp.ClientProgramContext,
    *,
    spec: Optional[ProgramSpec] = None,
) -> ValidationResult:
    """Hard checks before a program enters coach review."""
    profile = client_context.profile
    errors: list[str] = []
    warnings: list[str] = []
    weeks = [w for w in (program.get("weeks") or []) if isinstance(w, Mapping)]
    generated = [w for w in weeks if w.get("workouts")]
    if not generated:
        return ValidationResult(False, ["Program has no generated workouts."], [])
    week1 = generated[0]
    workouts = [w for w in (week1.get("workouts") or []) if isinstance(w, Mapping)]

    target_days = spec.days_per_week if spec else _split_adapter().effective_target_days(profile)[0]
    if len(workouts) != target_days:
        errors.append(
            f"Workout count ({len(workouts)}) does not match requested days/week ({target_days})."
        )

    if profile.available_days:
        allowed = set(profile.available_days)
        for wo in workouts:
            wd = wo.get("weekday")
            if wd is not None and len(allowed) >= len(workouts) and wd not in allowed:
                warnings.append(
                    f"'{wo.get('name')}' is scheduled on a weekday the client did not list."
                )

    avoided = _avoided_ids(profile.exercises_to_avoid)
    blocked = injury_blocked_ids(profile.pain_flags, profile.pain_severity)
    available = available_equipment_tokens(profile.equipment)

    for wo in workouts:
        seen: set[str] = set()
        for ex in wo.get("exercises") or []:
            if not isinstance(ex, Mapping):
                continue
            eid = str(ex.get("exercise_id") or "")
            name = cat.normalize_name(str(ex.get("name") or ""))
            if eid and eid in avoided:
                errors.append(f"Avoided exercise present: {ex.get('name')} on {wo.get('name')}.")
            if eid and eid in blocked:
                errors.append(
                    f"Injury-conflicting exercise present: {ex.get('name')} on {wo.get('name')}."
                )
            entry = cat.get_by_id(eid) if eid else None
            if entry is not None and not _entry_usable(entry, available):
                errors.append(
                    f"Exercise needs unavailable equipment: {ex.get('name')} on {wo.get('name')}."
                )
            key = name or eid
            if key:
                if key in seen:
                    errors.append(f"Duplicate exercise on same day: {ex.get('name')} on {wo.get('name')}.")
                seen.add(key)

    # Session length sanity: exercise count within budget.
    max_ex = (5 if (spec.session_length_minutes if spec else 60) < 45 else 8) + 1
    for wo in workouts:
        n = len(wo.get("exercises") or [])
        if n > max_ex:
            warnings.append(f"'{wo.get('name')}' has {n} exercises — may exceed the session budget.")
        if n < 3:
            warnings.append(f"'{wo.get('name')}' has only {n} exercises — check constraints.")

    # Movement pattern balance across the week.
    groups = {
        str(ex.get("substitution_group") or "")
        for wo in workouts for ex in (wo.get("exercises") or []) if isinstance(ex, Mapping)
    }
    if not (groups & _PUSH_GROUPS and groups & _PULL_GROUPS and groups & _LOWER_GROUPS):
        warnings.append("Movement pattern balance looks off — review push/pull/lower coverage.")

    meta = program.get("metadata") if isinstance(program.get("metadata"), dict) else {}
    if not meta.get("progression_rules"):
        errors.append("Missing progression rules.")
    if not meta.get("cardio_rules"):
        errors.append("Missing cardio guidance.")
    if not meta.get("nutrition_pairing"):
        errors.append("Missing nutrition pairing.")
    if not (meta.get("deload_rules") or {}).get("week"):
        warnings.append("No deload week set on program metadata.")
    pm = meta.get("program_metadata") if isinstance(meta.get("program_metadata"), dict) else {}
    if not pm.get("goal_overlay"):
        warnings.append("Goal overlay metadata missing.")

    return ValidationResult(ok=not errors, errors=errors, warnings=warnings)


def _repair_blueprint(
    blueprint: list[dict],
    client_context: ctp.ClientProgramContext,
    spec: ProgramSpec,
    warnings: list[str],
) -> None:
    """Repair pass: re-substitute any exercise that violates hard constraints.

    1. Try a substitution within the same slot (excluding the offender).
    2. Try any exercise from the same canonical substitution group.
    3. Drop the exercise and add a warning for coach review.
    """
    profile = client_context.profile
    avoided = _avoided_ids(profile.exercises_to_avoid)
    blocked = injury_blocked_ids(profile.pain_flags, profile.pain_severity)
    available = available_equipment_tokens(profile.equipment)

    for day in blueprint:
        used = {ex["exercise_id"] for ex in day["exercises"]}
        repaired: list[dict] = []
        seen_ids: set[str] = set()
        for ex in day["exercises"]:
            eid = ex["exercise_id"]
            entry = cat.get_by_id(eid)
            bad = (
                eid in avoided or eid in blocked or eid in seen_ids
                or entry is None or not _entry_usable(entry, available)
            )
            if not bad:
                seen_ids.add(eid)
                repaired.append(ex)
                continue
            slot = Slot(slot_key=str(ex.get("slot_key") or ""), role=str(ex.get("role") or ROLE_COMPOUND))
            sub = select_exercise_for_slot(
                slot, client_context,
                used_ids=used | seen_ids, exclude_ids={eid},
                avoided_ids=avoided, blocked_ids=blocked, available_tokens=available,
            )
            if sub is None:
                group = str(ex.get("substitution_group") or "")
                for cid in SUBSTITUTION_GROUPS.get(group, ()):
                    if cid in avoided or cid in blocked or cid in seen_ids or cid in used:
                        continue
                    candidate = cat.get_by_id(cid)
                    if candidate is not None and _entry_usable(candidate, available):
                        sub = candidate
                        break
            if sub is None:
                warnings.append(
                    f"Removed '{ex['name']}' from {day['day_name']} — no valid substitute "
                    "matched the constraints; flagged for coach review."
                )
                continue
            warnings.append(
                f"Substituted '{ex['name']}' with '{sub.name}' on {day['day_name']} during validation."
            )
            group = _ID_GROUP.get(sub.id, ex.get("substitution_group") or "")
            ex = {**ex, "name": sub.name, "exercise_id": sub.id, "substitution_group": group,
                  "cue": GROUP_CUES.get(group, ex.get("cue", ""))}
            seen_ids.add(sub.id)
            used.add(sub.id)
            repaired.append(ex)
        day["exercises"] = repaired


# ── Task 14: program metadata + top-level build ───────────────────────────────


def _cardio_summary(cardio: Mapping[str, Any]) -> str:
    bits = []
    if cardio.get("steps_per_day"):
        bits.append(f"{cardio['steps_per_day']} steps/day")
    for key in ("sessions", "conditioning", "intervals", "rule", "note"):
        if cardio.get(key):
            bits.append(str(cardio[key]))
    return "; ".join(bits[:3])


def _nutrition_summary(nutrition: Mapping[str, Any]) -> str:
    bits = []
    if nutrition.get("phase"):
        bits.append(str(nutrition["phase"]).replace("_", " "))
    if nutrition.get("protein_g_per_lb"):
        bits.append(f"protein {nutrition['protein_g_per_lb']} g/lb")
    for key in ("deficit_cal", "surplus_cal"):
        if nutrition.get(key):
            label = "deficit" if key == "deficit_cal" else "surplus"
            bits.append(f"{label} {nutrition[key]} kcal")
    for key in ("carbs", "steps", "tracking"):
        if nutrition.get(key):
            bits.append(str(nutrition[key]))
            break
    return "; ".join(bits)


def _weekly_movement_targets(blueprint: list[dict]) -> dict[str, int]:
    targets: dict[str, int] = {}
    for day in blueprint:
        for ex in day["exercises"]:
            group = str(ex.get("substitution_group") or "")
            if group:
                targets[group] = targets.get(group, 0) + 1
    return targets


def build_dynamic_program(
    snapshot: Mapping[str, Any],
    *,
    rolling: bool = True,
    through_week: Optional[int] = None,
    simplify_next: bool = False,
    adjustment_notes: Optional[Sequence[str]] = None,
) -> tuple[dict, dict]:
    """Build a full program payload from a client snapshot.

    Returns (program_payload, info). The payload shape matches the template-first
    path exactly, so coaching_plan_delivery / review / approve / rolling weeks
    keep working unchanged.
    """
    client_context = ctp.build_client_program_context(snapshot)
    profile = client_context.profile
    spec = create_program_spec(client_context)

    blueprint, personalization, warnings, substitutions = _build_blueprint(spec, client_context)
    injury_mods = apply_injury_constraints(blueprint, client_context, spec)
    overlay = apply_goal_overlay(blueprint, spec, client_context)
    personalization.extend(overlay["notes"])
    spec.weekly_movement_targets = _weekly_movement_targets(blueprint)

    goal_ctx = ga.GoalAnchorContext(
        anchors=ga.extract_goal_anchors(
            goal_detail=client_context.goal_detail,
            primary_goal=profile.goal,
            current_lifts=profile.current_lifts,
        ),
        pain_flags=profile.pain_flags,
        experience_level=profile.experience_level,
        injuries_text=profile.pain_notes,
    )

    progression_rules = build_progression_rules(spec)
    generate_through = through_week if through_week is not None else (1 if rolling else PLANNED_WEEKS)
    generate_through = max(1, min(PLANNED_WEEKS, generate_through))

    def _payload() -> dict:
        weeks: list[dict] = []
        scheduled: list[dict] = []
        for week in range(1, PLANNED_WEEKS + 1):
            if week <= generate_through:
                week_doc, week_sched = _generate_week(
                    week=week, spec=spec, blueprint=blueprint,
                    client_context=client_context, goal_ctx=goal_ctx,
                    simplify=simplify_next and week == generate_through,
                    adjustment_notes=adjustment_notes,
                )
                weeks.append(week_doc)
                scheduled.extend(week_sched)
            else:
                weeks.append(_placeholder_week(week))

        split_label = _SPLIT_LABELS.get(spec.selected_split, spec.selected_split)
        why_split = _WHY_SPLIT.get(spec.selected_split, "")
        program_metadata = {
            "generation_mode": GENERATION_MODE,
            "selected_split": spec.selected_split,
            "selected_split_label": split_label,
            "goal_overlay": spec.goal_overlay,
            "goal_overlay_label": overlay["label"],
            "why_this_split": why_split,
            "progression_model": spec.progression_model,
            "cardio_guidance_summary": _cardio_summary(overlay["cardio_rules"]),
            "nutrition_pairing_summary": _nutrition_summary(overlay["nutrition_pairing"]),
            "deload_strategy": spec.deload_strategy,
            "personalization_summary": list(dict.fromkeys(personalization)),
            "injury_modifications": list(dict.fromkeys(injury_mods)),
            "substitutions": substitutions,
            "validation_warnings": list(dict.fromkeys(warnings)),
            "reference_library": REFERENCE_LIBRARY,
            # Keys the existing review UI reads as generic fallbacks.
            "match_reason": why_split,
            # The dynamic builder does not produce a distinct "adaptations" list —
            # it only has personalization notes. Leave this empty so the review UI
            # doesn't render personalization twice (Adaptations == Personalization).
            "adaptation_summary": [],
            "warnings": list(dict.fromkeys(warnings)),
            "adapted_days": spec.days_per_week,
        }
        name = f"{overlay['label']} · {split_label}"
        return {
            "name": name,
            "description": (
                f"Built dynamically for this client: {spec.days_per_week} day(s)/week on a "
                f"{split_label} split with a {overlay['label'].lower()} overlay, "
                f"{spec.session_length_minutes}-minute sessions, and double progression."
            ),
            "weeks": weeks,
            "scheduled_workouts": scheduled,
            "sessions_per_week": spec.days_per_week,
            "time_per_session": spec.session_length_minutes,
            "equipment": ", ".join(profile.equipment) if profile.equipment else None,
            "metadata": {
                "source": GENERATION_MODE,
                "split_type": spec.selected_split,
                "progression_rules": progression_rules,
                "cardio_rules": overlay["cardio_rules"],
                "nutrition_pairing": overlay["nutrition_pairing"],
                "deload_rules": {"week": DELOAD_WEEK, "strategy": DELOAD_STRATEGY,
                                 "note": progression_rules["deload"]["note"]},
                "training_days": list(spec.training_days),
                "program_metadata": program_metadata,
                "generation": {
                    "mode": "rolling" if rolling else "full",
                    "planned_weeks": PLANNED_WEEKS,
                    "generated_through": generate_through,
                    "program_spec": spec.to_dict(),
                    "goal_anchors": [{"pattern": a.pattern, "label": a.label} for a in goal_ctx.anchors],
                    "goal_prescription": {
                        "goal": _OVERLAY_TO_RX_GOAL.get(spec.goal_overlay, profile.goal),
                        "label": overlay["label"],
                        "progression_mode": PROGRESSION_MODEL,
                    },
                },
            },
        }

    payload = _payload()
    result = validate_generated_program(payload, client_context, spec=spec)
    if not result.ok:
        # Repair (substitution → slot replacement → drop) and rebuild once.
        _repair_blueprint(blueprint, client_context, spec, warnings)
        payload = _payload()
        result = validate_generated_program(payload, client_context, spec=spec)
        if not result.ok:
            warnings.extend(result.errors)
            warnings.append("Validation issues remain — flagged for coach review before sending.")
            payload = _payload()
    all_warnings = list(dict.fromkeys([*warnings, *result.warnings]))
    payload["metadata"]["program_metadata"]["validation_warnings"] = all_warnings
    payload["metadata"]["program_metadata"]["warnings"] = all_warnings

    pm = payload["metadata"]["program_metadata"]
    info = {
        "generation_mode": GENERATION_MODE,
        "selected_split": spec.selected_split,
        "selected_split_label": pm["selected_split_label"],
        "goal_overlay": spec.goal_overlay,
        "match_reasons": [pm["why_this_split"]] if pm["why_this_split"] else [],
        "adaptation_summary": pm["personalization_summary"],
        "personalization_summary": pm["personalization_summary"],
        "program_metadata": pm,
        "warnings": all_warnings,
        "needs_human_review": profile.needs_human_review,
    }
    payload["metadata"]["match_info"] = info
    return payload, info
