"""Structured, versioned Jacob program template library.

The single source of truth for Jacob's training programs: split, weekly
structure, exercise order, sets, reps, progression, deload, and cardio
philosophy. The LLM never invents this structure — it is transcribed from
Jacob's program library PDF into the deterministic seed below.

Read-only and in-code on purpose (no DB migration in V1). Exercises are pinned
to ``app.data.exercise_catalog`` ids where a catalog entry exists; the few
Jacob movements with no catalog match keep ``exercise_id=None`` and surface as
warnings from :func:`validate_template_against_exercise_catalog`.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Mapping, Optional

from app.data import exercise_catalog as cat

JACOB_CREATOR_ID = "jacob"


@dataclass(frozen=True)
class TemplateExercise:
    slot_index: int
    exercise_name: str
    exercise_id: Optional[str]
    movement_pattern: str
    muscle_groups: tuple[str, ...]
    sets: int
    rep_range: str
    intensity_target: str
    rest_seconds_min: int
    rest_seconds_max: int
    cue: str
    substitution_group: str
    is_required: bool = True
    priority_slot: bool = False
    slot_id: str = ""
    priority: int = 0  # 1=main, 2=secondary, 3=accessory; 0=auto from slot_index


@dataclass(frozen=True)
class TemplateDay:
    day_index: int
    day_name: str
    focus: str
    warmup: str
    exercises: tuple[TemplateExercise, ...]


@dataclass(frozen=True)
class Template:
    template_id: str
    creator_id: str
    name: str
    goal_tags: tuple[str, ...]
    experience_levels: tuple[str, ...]
    days_per_week: int
    length_weeks: int
    session_length_minutes: int
    equipment_required: tuple[str, ...]
    equipment_fallbacks: tuple[str, ...]
    split_type: str
    target_client_description: str
    program_summary: str
    weekly_layout: tuple[str, ...]
    progression_rules: dict
    cardio_rules: dict
    nutrition_pairing: dict
    deload_rules: dict
    coach_notes: tuple[str, ...]
    days: tuple[TemplateDay, ...]
    source: str = "all_workout_programs_29_library"
    adaptable_days_min: int = 0
    adaptable_days_max: int = 0
    experience_min: str = ""
    experience_max: str = ""
    equipment_flexible: tuple[str, ...] = ()
    best_for: tuple[str, ...] = ()
    avoid_if: tuple[str, ...] = ()


# ── Shared rule blocks (Jacob's system) ───────────────────────────────────────
_DOUBLE_PROGRESSION = {
    "method": "double_progression",
    "sets_per_exercise": 2,
    "compound_rep_range": "3-6",
    "isolation_rep_range": "6-8 (6-10 on calves and lateral raises)",
    "rule": (
        "2 working sets per exercise, both taken to failure — that failure should "
        "land inside the target rep range (nothing over 10 reps). When both sets hit "
        "the top of the range with clean form, add the smallest load and reset to the "
        "bottom."
    ),
    "fixed_order": True,
    "log_every_set": True,
}
_CARDIO_DEFAULT = {
    "steps_per_day": 10000,
    "incline_walk": "30 min, 12.0-12.5 incline, 2.5-3.5 mph, zone 2, AFTER lifting only",
    "never_before_lifting": True,
}
_CARDIO_FAT_LOSS = {
    "steps_per_day": "10000-12000",
    "incline_walk": "30 min, 12.0-12.5 incline, 2.5-3.5 mph, zone 2, after every lift",
    "never_before_lifting": True,
}
_NUTRITION_BUILD = {"phase": "lean_surplus", "surplus_cal": "100-200", "protein_g_per_lb": "0.8-1.0", "fat_g_per_lb": "0.3-0.5"}
_NUTRITION_RECOMP = {"phase": "maintenance_to_small_deficit", "deficit_cal": "0-300", "protein_g_per_lb": "0.8-1.0", "fat_g_per_lb": "0.3-0.5"}
# Strength blocks use the same lean-surplus targets as a build; aliased (not a
# second literal) so the two cannot drift apart. Kept as a named constant so
# the powerbuilding call site still reads as intentional.
_NUTRITION_STRENGTH = _NUTRITION_BUILD


def _ex(
    slot, name, eid, pattern, muscles, sets, reps, intensity, rmin, rmax, cue, subgroup,
    required=True, priority=False, *, slot_id: str = "", priority_level: int = 0,
) -> TemplateExercise:
    pri = priority_level or (1 if (priority or slot == 0) else (3 if not required else 2))
    sid = slot_id or f"{subgroup}_{slot}"
    return TemplateExercise(
        slot, name, eid, pattern, tuple(muscles), sets, reps, intensity, rmin, rmax, cue, subgroup,
        required, priority, sid, pri,
    )


# ═══════════════════════════════════════════════════════════════════════════════
# 1. Foundation Hypertrophy — 3-day full body, beginners, 8 weeks
# ═══════════════════════════════════════════════════════════════════════════════
_FOUNDATION = Template(
    template_id="foundation_hypertrophy",
    creator_id=JACOB_CREATOR_ID,
    name="Foundation Hypertrophy",
    goal_tags=("build_muscle", "recomp", "restart"),
    experience_levels=("zero_to_three_months", "three_to_twelve_months", "returning_after_layoff"),
    days_per_week=3,
    length_weeks=8,
    session_length_minutes=60,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell", "bodyweight"),
    split_type="full_body",
    target_client_description="Beginners with 0-12 months of consistent lifting.",
    program_summary="Three full-body days, a handful of big movements taken close to failure, progressed weekly.",
    weekly_layout=("Day A: Full body (squat focus)", "Day B: Full body (hinge/press focus)", "Day C: Full body (upper focus)"),
    progression_rules=_DOUBLE_PROGRESSION,
    cardio_rules=_CARDIO_DEFAULT,
    nutrition_pairing=_NUTRITION_BUILD,
    deload_rules={"week": None, "note": "Short 8-week block; deload only if beaten up by week 6, else after week 8."},
    coach_notes=(
        "Intensity is the whole game; the last set to failure is what tells your body to grow.",
        "Recovery builds muscle. Sleep 8 hours. Soreness is not a scoreboard.",
        "Show up three times a week, every week.",
    ),
    days=(
        TemplateDay(0, "Full Body A (Squat Focus)", "squat", "5 min incline walk, 2-3 ramp-up sets on the squat.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 3, "5-9", "last set to failure", 180, 300, "Sit between the hips, drive the whole foot through the floor.", "squat"),
            _ex(1, "Flat Dumbbell Bench Press", "db_bench_press", "horizontal_push", ("chest",), 3, "5-9", "last set to failure", 180, 240, "Lower to mid-chest, press up and slightly together.", "horizontal_push"),
            _ex(2, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Straps on, drive elbows down to the upper chest.", "vertical_pull"),
            _ex(3, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 2, "8-12", "last set to failure", 60, 120, "Control the stretch, squeeze at the bottom.", "hamstring"),
            _ex(4, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 2, "10-12", "last set to failure", 60, 90, "Lead with the elbows, no momentum.", "lateral_raise"),
            _ex(5, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full lockout at the bottom.", "triceps"),
        )),
        TemplateDay(1, "Full Body B (Hinge & Press Focus)", "hinge", "5 min incline walk, 2-3 ramp-up sets on the RDL.", (
            _ex(0, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 300, "Straps on, push hips back, feel the hamstrings.", "hinge"),
            _ex(1, "Incline Dumbbell Press", "incline_db_press", "incline_push", ("chest",), 3, "5-9", "last set to failure", 180, 240, "Elbows tucked to bias the upper chest.", "incline_push"),
            _ex(2, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Straps on, pull to the lower ribs, squeeze the mid-back.", "horizontal_pull"),
            _ex(3, "Leg Press", "leg_press", "squat", ("legs",), 2, "8-12", "last set to failure", 120, 180, "Knees track over toes, deep but controlled.", "squat"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Control the stretch, squeeze the inner thigh closed.", "adductor"),
            _ex(5, "Dumbbell Biceps Curl", "db_curl", "elbow_flexion", ("arms",), 2, "8-12", "last set to failure", 60, 90, "No swinging, full stretch at the bottom.", "biceps"),
        )),
        TemplateDay(2, "Full Body C (Upper Focus)", "upper", "5 min incline walk, 2-3 ramp-up sets on the press.", (
            _ex(0, "Seated Dumbbell Shoulder Press", "db_shoulder_press", "vertical_push", ("shoulders",), 3, "5-9", "last set to failure", 180, 240, "Press straight up and down, full lockout.", "vertical_push"),
            _ex(1, "Hack Squat", "hack_squat", "squat", ("legs",), 3, "6-9", "last set 1 RIR", 180, 240, "Control the descent, drive through mid-foot.", "squat"),
            _ex(2, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Chest tall, pull to the belly, elbows tight.", "horizontal_pull"),
            _ex(3, "Pec Deck", "pec_deck", "fly", ("chest",), 2, "8-12", "last set to failure", 90, 90, "Squeeze the chest hard, control the open.", "fly"),
            _ex(4, "Face Pull", "face_pull", "rear_delt", ("shoulders", "back"), 2, "12-15", "last set to failure", 60, 90, "Pull to the forehead, externally rotate.", "rear_delt"),
            _ex(5, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full elbow lockout every rep.", "triceps"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 2. Upper / Lower Hypertrophy — 4-day, intermediate, 10 weeks, deload wk6
# ═══════════════════════════════════════════════════════════════════════════════
_UPPER_LOWER = Template(
    template_id="upper_lower_hypertrophy",
    creator_id=JACOB_CREATOR_ID,
    name="Upper / Lower Hypertrophy",
    goal_tags=("build_muscle", "recomp"),
    # Advanced lifters can also run a 4-day upper/lower; including them lets the
    # matcher route an advanced, low-consistency client here instead of to a
    # high-frequency split it would otherwise penalize.
    experience_levels=("one_to_three_years", "three_plus_years"),
    days_per_week=4,
    length_weeks=10,
    session_length_minutes=70,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell",),
    split_type="upper_lower",
    target_client_description="Intermediate lifters, 1-3 years, who own the basics and want targeted volume.",
    program_summary="Two upper and two lower days, each muscle trained twice, every working set to the edge.",
    weekly_layout=("Day 1: Upper A", "Day 2: Lower A", "Day 4: Upper B", "Day 5: Lower B"),
    progression_rules=_DOUBLE_PROGRESSION,
    cardio_rules=_CARDIO_DEFAULT,
    nutrition_pairing=_NUTRITION_BUILD,
    deload_rules={"week": 6, "note": "Deload week 6: 2 sets each, 2-3 reps shy of failure, hold the weights."},
    coach_notes=(
        "The last set of every exercise is to failure for a reason.",
        "Recovery builds the muscle, not the session.",
        "Keep the order fixed and log every set; progress is a line going up over 10 weeks.",
    ),
    days=(
        TemplateDay(0, "Upper A", "horizontal_push", "5 min incline walk, shoulder/elbow circles, ramp-up sets.", (
            _ex(0, "Barbell Bench Press", "bb_bench_press", "horizontal_push", ("chest",), 3, "5-9", "last set to failure", 180, 300, "Controlled descent to mid-chest, drive up fast.", "horizontal_push"),
            _ex(1, "Weighted Pull-Up", "pull_up", "vertical_pull", ("back",), 3, "6-9", "last set 1 RIR", 180, 240, "Straps on, full hang stretch, drive elbows to back pockets.", "vertical_pull"),
            _ex(2, "Seated Dumbbell Shoulder Press", "db_shoulder_press", "vertical_push", ("shoulders",), 3, "6-9", "last set to failure", 120, 180, "Straight up and down, no leaning back.", "vertical_push"),
            _ex(3, "Chest-Supported Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Straps on, pull to lower ribs, squeeze mid-back.", "horizontal_pull"),
            _ex(4, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 3, "10-12", "last set to failure", 60, 90, "Lead with the elbow, controlled lowering.", "lateral_raise"),
            _ex(5, "Incline Dumbbell Curl", "db_curl", "elbow_flexion", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full stretch at the bottom, no momentum.", "biceps"),
            _ex(6, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full elbow lockout at the bottom.", "triceps"),
        )),
        TemplateDay(1, "Lower A", "squat", "5 min incline walk, bodyweight squats, ramp-up sets.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 3, "5-9", "last set to failure", 180, 300, "Sit between the hips, drive the whole foot through the floor.", "squat"),
            _ex(1, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 240, "Hips back, soft knees, big hamstring stretch.", "hinge"),
            _ex(2, "Leg Press", "leg_press", "squat", ("legs",), 3, "8-12", "last set to failure", 120, 180, "Controlled depth, knees track over toes.", "squat"),
            _ex(3, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Control the stretch, squeeze at the bottom.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Full controlled stretch, squeeze closed.", "adductor"),
            _ex(5, "Standing Calf Raise", "calf_raise", "calf", ("legs",), 3, "8-12", "last set to failure", 60, 90, "Full stretch at the bottom, full squeeze at the top.", "calf"),
        )),
        TemplateDay(2, "Upper B", "incline_push", "5 min incline walk, shoulder/elbow circles, ramp-up sets.", (
            _ex(0, "Incline Barbell Press", "incline_bb_press", "incline_push", ("chest",), 3, "5-9", "last set to failure", 180, 300, "Elbows tucked to bias the upper chest, press up and in.", "incline_push"),
            _ex(1, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 180, 240, "Chest tall, pull to the belly, elbows tight.", "horizontal_pull"),
            _ex(2, "Machine Shoulder Press", "machine_shoulder_press", "vertical_push", ("shoulders",), 3, "6-9", "last set to failure", 120, 180, "Press straight overhead, full lockout.", "vertical_push"),
            _ex(3, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "8-12", "last set 1 RIR", 120, 180, "Drive elbows down, pull to the upper chest.", "vertical_pull"),
            _ex(4, "Pec Deck", "pec_deck", "fly", ("chest",), 3, "8-12", "last set to failure", 90, 90, "Squeeze the chest, control the open.", "fly"),
            _ex(5, "Face Pull", "face_pull", "rear_delt", ("shoulders", "back"), 2, "12-15", "last set to failure", 60, 90, "Pull to the forehead, rotate out.", "rear_delt"),
            _ex(6, "Overhead Cable Triceps Extension", "overhead_tricep_extension", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full stretch overhead, full elbow lockout.", "triceps"),
        )),
        TemplateDay(3, "Lower B", "hinge", "5 min incline walk, bodyweight squats, ramp-up sets.", (
            _ex(0, "Hack Squat", "hack_squat", "squat", ("legs",), 3, "6-9", "last set to failure", 180, 300, "Control the descent, drive through mid-foot, deep but controlled.", "squat"),
            _ex(1, "Stiff-Leg Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 240, "Long hamstring stretch, neutral spine, hinge from the hips.", "hinge"),
            _ex(2, "Bulgarian Split Squat", "bulgarian_split_squat", "lunge", ("legs",), 2, "8-12", "last set to failure", 120, 180, "Long step, controlled, drive through the front heel.", "lunge"),
            _ex(3, "Lying Leg Curl", "leg_curl", "knee_flexion", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Full control, squeeze the hamstring at the top.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Controlled stretch, squeeze closed.", "adductor"),
            _ex(5, "Seated Calf Raise", "calf_raise", "calf", ("legs",), 3, "10-12", "last set to failure", 60, 90, "Pause at the bottom stretch, full squeeze up top.", "calf"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 3. Push Pull Legs Hypertrophy — 6-day, int/advanced, 10 weeks, deload wk6
# ═══════════════════════════════════════════════════════════════════════════════
_PPL = Template(
    template_id="push_pull_legs_hypertrophy",
    creator_id=JACOB_CREATOR_ID,
    name="Push Pull Legs Hypertrophy",
    goal_tags=("build_muscle",),
    experience_levels=("one_to_three_years", "three_plus_years"),
    days_per_week=6,
    length_weeks=10,
    session_length_minutes=70,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell",),
    split_type="push_pull_legs",
    target_client_description="Intermediate-to-advanced lifters who train and recover from six days a week.",
    program_summary="Six focused sessions, every muscle twice a week, each session low-volume and high-intensity.",
    weekly_layout=("Day 1: Push A", "Day 2: Pull A", "Day 3: Legs A", "Day 4: Push B", "Day 5: Pull B", "Day 6: Legs B"),
    progression_rules=_DOUBLE_PROGRESSION,
    cardio_rules=_CARDIO_DEFAULT,
    nutrition_pairing=_NUTRITION_BUILD,
    deload_rules={"week": 6, "note": "Deload week 6: 2 sets per exercise, 2-3 reps short of failure, hold the weights."},
    coach_notes=(
        "Six days is a privilege, not a badge; the day a session stops being hard it is junk volume.",
        "Recovery has to match the workload. Eight hours of sleep is the floor.",
        "Stay locked in between sets. Tight rest, full focus.",
    ),
    days=(
        TemplateDay(0, "Push A", "horizontal_push", "5 min incline walk, shoulder/elbow circles, ramp-up sets.", (
            _ex(0, "Barbell Bench Press", "bb_bench_press", "horizontal_push", ("chest",), 3, "5-9", "last set to failure", 180, 300, "Control to mid-chest, drive up fast.", "horizontal_push"),
            _ex(1, "Seated Dumbbell Shoulder Press", "db_shoulder_press", "vertical_push", ("shoulders",), 3, "6-9", "last set to failure", 180, 240, "Straight up and down, full lockout overhead.", "vertical_push"),
            _ex(2, "Incline Dumbbell Press", "incline_db_press", "incline_push", ("chest",), 3, "6-9", "last set 1 RIR", 120, 180, "Elbows tucked for upper chest, press up and in.", "incline_push"),
            _ex(3, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 3, "10-12", "last set to failure", 60, 90, "Lead with the elbow, no momentum.", "lateral_raise"),
            _ex(4, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 3, "8-12", "last set to failure", 60, 90, "Full elbow lockout at the bottom.", "triceps"),
        )),
        TemplateDay(1, "Pull A", "vertical_pull", "5 min incline walk, band pull-aparts, ramp-up sets.", (
            _ex(0, "Weighted Pull-Up", "pull_up", "vertical_pull", ("back",), 3, "6-9", "last set to failure", 180, 240, "Straps on, full stretch at the top, drive elbows down and back.", "vertical_pull"),
            _ex(1, "Chest-Supported Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 180, 240, "Pull to the lower ribs, squeeze the mid-back.", "horizontal_pull"),
            _ex(2, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "8-12", "last set to failure", 120, 180, "Chest tall, elbows tight, pull to the belly.", "horizontal_pull"),
            _ex(3, "Face Pull", "face_pull", "rear_delt", ("shoulders", "back"), 3, "12-15", "last set to failure", 60, 90, "Pull to the forehead, rotate out.", "rear_delt"),
            _ex(4, "Incline Dumbbell Curl", "db_curl", "elbow_flexion", ("arms",), 3, "8-12", "last set to failure", 60, 90, "Full stretch at the bottom, no swing.", "biceps"),
        )),
        TemplateDay(2, "Legs A", "squat", "5 min incline walk, bodyweight squats, ramp-up sets.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 3, "5-9", "last set to failure", 180, 300, "Sit between the hips, controlled descent, drive the floor away.", "squat"),
            _ex(1, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 240, "Hips back, soft knees, big stretch.", "hinge"),
            _ex(2, "Leg Press", "leg_press", "squat", ("legs",), 3, "8-12", "last set to failure", 120, 180, "Controlled depth, knees over toes.", "squat"),
            _ex(3, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Control the stretch, squeeze at the bottom.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Full stretch, squeeze the inner thigh closed.", "adductor"),
            _ex(5, "Standing Calf Raise", "calf_raise", "calf", ("legs",), 3, "8-12", "last set to failure", 60, 90, "Full stretch, full squeeze, no bounce.", "calf"),
        )),
        TemplateDay(3, "Push B", "incline_push", "5 min incline walk, shoulder/elbow circles, ramp-up sets.", (
            _ex(0, "Incline Barbell Press", "incline_bb_press", "incline_push", ("chest",), 3, "5-9", "last set to failure", 180, 300, "Elbows tucked for upper chest, control down, drive up.", "incline_push"),
            _ex(1, "Machine Shoulder Press", "machine_shoulder_press", "vertical_push", ("shoulders",), 3, "6-9", "last set to failure", 180, 240, "Press straight overhead, full lockout.", "vertical_push"),
            _ex(2, "Pec Deck", "pec_deck", "fly", ("chest",), 3, "8-12", "last set to failure", 120, 180, "Squeeze the chest hard, control the open.", "fly"),
            _ex(3, "Cable Lateral Raise", "cable_lateral_raise", "lateral_raise", ("shoulders",), 3, "10-12", "last set to failure", 60, 90, "Constant tension, lead with the elbow.", "lateral_raise"),
            _ex(4, "Overhead Cable Triceps Extension", "overhead_tricep_extension", "elbow_extension", ("arms",), 3, "8-12", "last set to failure", 60, 90, "Full overhead stretch, full elbow lockout.", "triceps"),
        )),
        TemplateDay(4, "Pull B", "vertical_pull", "5 min incline walk, band pull-aparts, ramp-up sets.", (
            _ex(0, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "6-9", "last set to failure", 180, 240, "Full stretch up top, drive elbows to the floor.", "vertical_pull"),
            _ex(1, "T-Bar Row", "t_bar_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 180, 240, "Hinge over, pull to the belly, squeeze the mid-back.", "horizontal_pull"),
            _ex(2, "Single-Arm Dumbbell Row", "db_row", "horizontal_pull", ("back",), 3, "8-12", "last set to failure", 120, 120, "Full stretch, drive the elbow back, fix imbalances.", "horizontal_pull"),
            _ex(3, "Reverse Pec Deck", "rear_delt_fly", "rear_delt", ("shoulders",), 3, "12-15", "last set to failure", 60, 90, "Lead with the elbows, squeeze the rear delts.", "rear_delt"),
            _ex(4, "Cable Curl", "cable_curl", "elbow_flexion", ("arms",), 3, "8-12", "last set to failure", 60, 90, "Constant tension, control the lowering.", "biceps"),
        )),
        TemplateDay(5, "Legs B", "hinge", "5 min incline walk, bodyweight squats, ramp-up sets.", (
            _ex(0, "Hack Squat", "hack_squat", "squat", ("legs",), 3, "6-9", "last set to failure", 180, 300, "Control down, drive through mid-foot, deep but controlled.", "squat"),
            _ex(1, "Stiff-Leg Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 240, "Long hamstring stretch, neutral spine.", "hinge"),
            _ex(2, "Bulgarian Split Squat", "bulgarian_split_squat", "lunge", ("legs",), 2, "8-12", "last set to failure", 120, 180, "Controlled, drive through the front heel.", "lunge"),
            _ex(3, "Lying Leg Curl", "leg_curl", "knee_flexion", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Control the stretch, squeeze at the top.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Full stretch, squeeze closed.", "adductor"),
            _ex(5, "Seated Calf Raise", "calf_raise", "calf", ("legs",), 3, "10-12", "last set to failure", 60, 90, "Pause in the stretch, full squeeze up top.", "calf"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 4. Advanced Hypertrophy Specialization — 5-day, advanced, weak-point, 8 wks
# ═══════════════════════════════════════════════════════════════════════════════
_ADV_SPEC = Template(
    template_id="advanced_hypertrophy_specialization",
    creator_id=JACOB_CREATOR_ID,
    name="Advanced Hypertrophy Specialization",
    goal_tags=("weak_point", "build_muscle"),
    experience_levels=("three_plus_years",),
    days_per_week=5,
    length_weeks=8,
    session_length_minutes=70,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell",),
    split_type="upper_lower_specialization",
    target_client_description="Advanced lifters (3+ years) bringing up one lagging area while maintaining the rest.",
    program_summary="Priority muscle trained first and most often; everything else held at maintenance.",
    weekly_layout=("Day 1: Upper (priority first)", "Day 2: Lower", "Day 3: Priority accessory", "Day 5: Upper (variation)", "Day 6: Lower (variation)"),
    progression_rules={**_DOUBLE_PROGRESSION, "priority_note": "Push priority lifts for PRs; hold maintenance work."},
    cardio_rules=_CARDIO_DEFAULT,
    nutrition_pairing=_NUTRITION_BUILD,
    deload_rules={"week": 5, "note": "Deload week 5: 2 sets each, 2-3 reps short of failure, hold the weights."},
    coach_notes=(
        "Be honest about the priority. Train it first, every time, when you are fresh.",
        "Weekly PRs are unrealistic now; aim for the look, not the number.",
        "Recovery is the ceiling on how hard you can specialize.",
    ),
    days=(
        TemplateDay(0, "Upper (Priority First)", "priority", "5 min incline walk, shoulder/elbow circles, ramp-up sets.", (
            _ex(0, "Priority Slot — Weak-Point Lift", "lat_pulldown", "vertical_pull", ("back",), 3, "6-9", "last set to failure", 180, 240, "Your chosen weak-point movement, done first while fresh.", "vertical_pull", priority=True),
            _ex(1, "Barbell Bench Press", "bb_bench_press", "horizontal_push", ("chest",), 3, "5-9", "last set to failure (maintenance: hold)", 120, 240, "Control to mid-chest, drive up fast.", "horizontal_push"),
            _ex(2, "Chest-Supported Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Pull to the lower ribs, squeeze the mid-back.", "horizontal_pull"),
            _ex(3, "Seated Dumbbell Shoulder Press", "db_shoulder_press", "vertical_push", ("shoulders",), 3, "6-9", "last set to failure (maintenance)", 120, 180, "Press straight overhead, full lockout.", "vertical_push"),
            _ex(4, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 3, "10-12", "last set to failure", 60, 90, "Lead with the elbow, no swing.", "lateral_raise"),
            _ex(5, "Incline Dumbbell Curl", "db_curl", "elbow_flexion", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full stretch, no momentum.", "biceps"),
            _ex(6, "Overhead Cable Triceps Extension", "overhead_tricep_extension", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full overhead stretch, full elbow lockout.", "triceps"),
        )),
        TemplateDay(1, "Lower", "squat", "5 min incline walk, bodyweight squats, ramp-up sets.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 3, "5-9", "last set to failure", 180, 300, "Sit between the hips, control down, drive the floor away.", "squat"),
            _ex(1, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 240, "Hips back, soft knees, big stretch.", "hinge"),
            _ex(2, "Leg Press", "leg_press", "squat", ("legs",), 3, "8-12", "last set to failure", 120, 180, "Controlled depth, knees over toes.", "squat"),
            _ex(3, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Control the stretch, squeeze at the bottom.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Full stretch, squeeze closed.", "adductor"),
            _ex(5, "Standing Calf Raise", "calf_raise", "calf", ("legs",), 3, "8-12", "last set to failure", 60, 90, "Full stretch, full squeeze, no bounce.", "calf"),
        )),
        TemplateDay(2, "Priority Accessory Day", "priority", "5 min incline walk, relevant joint prep, ramp-up sets.", (
            _ex(0, "Priority Slot — Weak-Point Compound", "lat_pulldown", "vertical_pull", ("back",), 3, "6-9", "last set to failure", 180, 240, "Third weekly exposure of your priority muscle, first while fresh.", "vertical_pull", priority=True),
            _ex(1, "Priority Slot — Weak-Point Row/Press", "seated_cable_row", "horizontal_pull", ("back",), 3, "8-12", "last set to failure", 120, 180, "Second priority movement, full stretch and hard squeeze.", "horizontal_pull", priority=True),
            _ex(2, "Priority Slot — Weak-Point Detail", "db_row", "horizontal_pull", ("back",), 2, "8-12", "last set to failure", 120, 120, "Single-arm/detail work to even out the weaker side.", "horizontal_pull", priority=True),
            _ex(3, "Maintenance Accessory", "pec_deck", "fly", ("chest",), 2, "8-12", "1 RIR (hold your numbers)", 120, 120, "One chest or shoulder movement, do not push.", "fly", required=False),
            _ex(4, "Face Pull", "face_pull", "rear_delt", ("shoulders", "back"), 2, "12-15", "last set to failure", 60, 90, "Rear delts and traps, keep healthy all block.", "rear_delt"),
        )),
        TemplateDay(3, "Upper (Priority First, Variation)", "priority", "5 min incline walk, shoulder/elbow circles, ramp-up sets.", (
            _ex(0, "Priority Slot — Weak-Point Variation", "seated_cable_row", "horizontal_pull", ("back",), 3, "6-9", "last set to failure", 180, 240, "Varied priority movement from Day 1, done first.", "horizontal_pull", priority=True),
            _ex(1, "Incline Dumbbell Press", "incline_db_press", "incline_push", ("chest",), 3, "5-9", "last set to failure (maintenance: hold)", 120, 240, "Elbows tucked for upper chest, press up and in.", "incline_push"),
            _ex(2, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "6-9", "last set 1 RIR", 120, 180, "Full stretch, drive elbows down.", "vertical_pull"),
            _ex(3, "Pec Deck", "pec_deck", "fly", ("chest",), 3, "8-12", "last set to failure (maintenance)", 90, 90, "Squeeze the chest, control the open.", "fly"),
            _ex(4, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 3, "10-12", "last set to failure", 60, 90, "Lead with the elbow.", "lateral_raise"),
            _ex(5, "Cable Curl", "cable_curl", "elbow_flexion", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Constant tension, control the lowering.", "biceps"),
            _ex(6, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 60, 90, "Full elbow lockout.", "triceps"),
        )),
        TemplateDay(4, "Lower (Variation)", "hinge", "5 min incline walk, bodyweight squats, ramp-up sets.", (
            _ex(0, "Hack Squat", "hack_squat", "squat", ("legs",), 3, "6-9", "last set to failure", 180, 300, "Control down, drive through mid-foot.", "squat"),
            _ex(1, "Stiff-Leg Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set 1 RIR", 180, 240, "Long hamstring stretch, neutral spine.", "hinge"),
            _ex(2, "Bulgarian Split Squat", "bulgarian_split_squat", "lunge", ("legs",), 2, "8-12", "last set to failure", 120, 180, "Controlled, drive through the front heel.", "lunge"),
            _ex(3, "Lying Leg Curl", "leg_curl", "knee_flexion", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Control the stretch, squeeze at the top.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-12", "last set to failure", 60, 90, "Full stretch, squeeze closed.", "adductor"),
            _ex(5, "Seated Calf Raise", "calf_raise", "calf", ("legs",), 3, "10-12", "last set to failure", 60, 90, "Pause in the stretch, full squeeze up top.", "calf"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 5. Home Dumbbell Hypertrophy — 4-day upper/lower, dumbbells+bench, 8 weeks
# ═══════════════════════════════════════════════════════════════════════════════
_HOME_DB = Template(
    template_id="home_dumbbell_hypertrophy",
    creator_id=JACOB_CREATOR_ID,
    name="Home Dumbbell Hypertrophy",
    goal_tags=("build_muscle", "recomp", "home_training"),
    experience_levels=("three_to_twelve_months", "one_to_three_years"),
    days_per_week=4,
    length_weeks=8,
    session_length_minutes=60,
    equipment_required=("adjustable_dumbbell", "dumbbell", "bench"),
    equipment_fallbacks=("bands", "bodyweight"),
    split_type="upper_lower",
    target_client_description="Intermediate lifters at home with adjustable dumbbells and a bench.",
    program_summary="Two dumbbells and a bench, taken to failure, progressed by reps then load.",
    weekly_layout=("Mon: Upper A", "Tue: Lower A", "Thu: Upper B", "Fri: Lower B"),
    progression_rules=_DOUBLE_PROGRESSION,
    cardio_rules=_CARDIO_DEFAULT,
    nutrition_pairing=_NUTRITION_BUILD,
    deload_rules={"week": 7, "note": "Deload week 7 if beaten up: 1 working set each, 2-3 reps shy of failure."},
    coach_notes=(
        "Dumbbells being your only tool is focus, not a limitation.",
        "Soreness is not the goal; progression in your log is the only scoreboard.",
        "Stay in the session — no doomscrolling between sets.",
    ),
    days=(
        TemplateDay(0, "Upper A", "incline_push", "5 min arm circles, band pull-aparts, ramp-up sets.", (
            _ex(0, "Incline Dumbbell Press", "incline_db_press", "incline_push", ("chest",), 3, "5-9", "0-1 RIR", 180, 240, "Elbows tucked ~45 degrees to bias the upper chest.", "incline_push"),
            _ex(1, "Chest-Supported Dumbbell Row", "db_row", "horizontal_pull", ("back",), 3, "5-9", "0-1 RIR", 180, 180, "Straps on, drive the elbows back, squeeze the mid-back.", "horizontal_pull"),
            _ex(2, "Seated Dumbbell Shoulder Press", "db_shoulder_press", "vertical_push", ("shoulders",), 2, "5-9", "0-1 RIR", 180, 180, "Press straight up and down, full lockout.", "vertical_push"),
            _ex(3, "Flat Dumbbell Press", "db_bench_press", "horizontal_push", ("chest",), 2, "6-9", "0-1 RIR", 120, 180, "Bring the dumbbells together at the top.", "horizontal_push"),
            _ex(4, "Incline Dumbbell Curl", "db_curl", "elbow_flexion", ("arms",), 2, "8-12", "0 RIR", 90, 90, "Let the arms hang back for a deep stretch.", "biceps"),
            _ex(5, "Overhead Dumbbell Triceps Extension", "overhead_tricep_extension", "elbow_extension", ("arms",), 2, "8-12", "0 RIR", 90, 90, "Full elbow lockout at the top, deep stretch at the bottom.", "triceps"),
        )),
        TemplateDay(1, "Lower A", "hinge", "5 min bodyweight squats, leg swings, ramp-up sets.", (
            _ex(0, "Dumbbell Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "5-9", "0-1 RIR", 180, 240, "Hip hinge, soft knees, feel the hamstrings, straps on.", "hinge"),
            _ex(1, "Dumbbell Bulgarian Split Squat", "bulgarian_split_squat", "lunge", ("legs",), 3, "6-9", "0-1 RIR", 180, 180, "Rear foot on the bench, drive through the front heel.", "lunge"),
            _ex(2, "Dumbbell Heel-Elevated Squat", "goblet_squat", "squat", ("legs",), 2, "6-9", "0-1 RIR", 180, 180, "Heels elevated, sit down between the hips, full depth.", "squat"),
            _ex(3, "Bench Hip Thrust", "hip_thrust", "hinge", ("legs",), 2, "8-12", "0 RIR", 120, 120, "Shoulders on the bench, full hip lockout, squeeze the glutes.", "hinge"),
            _ex(4, "Standing Dumbbell Calf Raise", "calf_raise", "calf", ("legs",), 3, "10-15", "0 RIR", 90, 90, "Pause at the bottom stretch, full extension at the top.", "calf"),
            _ex(5, "Adductor Squeeze (side-lying or banded)", None, "adduction", ("legs",), 2, "12-15", "0 RIR", 60, 60, "Control the squeeze, hit the inner thigh directly.", "adductor"),
        )),
        TemplateDay(2, "Upper B", "horizontal_push", "5 min band pull-aparts, scap pushups, ramp-up sets.", (
            _ex(0, "Flat Dumbbell Press", "db_bench_press", "horizontal_push", ("chest",), 3, "5-9", "0-1 RIR", 180, 240, "Controlled 2-second lower, explode up.", "horizontal_push"),
            _ex(1, "One-Arm Dumbbell Row", "db_row", "horizontal_pull", ("back",), 3, "6-9", "0-1 RIR", 180, 180, "Straps on, pull to the hip, fix any side imbalance.", "horizontal_pull"),
            _ex(2, "Incline Dumbbell Press", "incline_db_press", "incline_push", ("chest",), 2, "6-9", "0-1 RIR", 180, 180, "Elbows tucked, upper-chest focus.", "incline_push"),
            _ex(3, "Seated Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 3, "10-15", "0 RIR", 90, 90, "Lead with the elbows, no swinging.", "lateral_raise"),
            _ex(4, "Band Face Pull (or bent-over reverse fly)", "rear_delt_fly", "rear_delt", ("shoulders",), 2, "12-15", "0 RIR", 60, 60, "Pull to the forehead, hit rear delts and traps.", "rear_delt"),
            _ex(5, "Hammer Curl", "hammer_curl", "elbow_flexion", ("arms",), 2, "8-12", "0 RIR", 90, 90, "Neutral grip, no momentum, full stretch.", "biceps"),
        )),
        TemplateDay(3, "Lower B", "hinge", "5 min bodyweight squats, glute bridges, ramp-up sets.", (
            _ex(0, "Dumbbell Stiff-Leg Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "5-9", "0-1 RIR", 180, 240, "Legs near straight, hinge from the hips, hamstrings lead.", "hinge"),
            _ex(1, "Dumbbell Reverse Lunge", "walking_lunge", "lunge", ("legs",), 3, "6-9", "0-1 RIR", 180, 180, "Step back, knee tracks the toe, drive through the front heel.", "lunge"),
            _ex(2, "Dumbbell Heel-Elevated Squat", "goblet_squat", "squat", ("legs",), 2, "6-9", "0-1 RIR", 180, 180, "Heels on a small wedge to bias the quads, full depth.", "squat"),
            _ex(3, "Bench Back Extension", "back_extension", "hinge", ("legs", "back"), 2, "10-15", "0 RIR", 90, 90, "Hinge off the bench edge, squeeze glutes and hamstrings.", "hinge"),
            _ex(4, "Seated Dumbbell Calf Raise", "calf_raise", "calf", ("legs",), 3, "10-15", "0 RIR", 90, 90, "Deep stretch, pause, full press.", "calf"),
            _ex(5, "Adductor Squeeze (side-lying or banded)", None, "adduction", ("legs",), 2, "12-15", "0 RIR", 60, 60, "Direct inner-thigh work, slow and controlled.", "adductor"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 6. Minimalist Hypertrophy — 3-day full body, <45 min, 8 weeks
# ═══════════════════════════════════════════════════════════════════════════════
_MINIMALIST = Template(
    template_id="minimalist_hypertrophy",
    creator_id=JACOB_CREATOR_ID,
    name="Minimalist Hypertrophy",
    goal_tags=("limited_time",),
    experience_levels=("three_to_twelve_months", "one_to_three_years"),
    days_per_week=3,
    length_weeks=8,
    session_length_minutes=40,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell",),
    split_type="full_body",
    target_client_description="Intermediate lifters with a full gym but almost no time.",
    program_summary="A handful of big compounds, 2 hard sets each to failure, antagonist supersets under 45 minutes.",
    weekly_layout=("Mon: Full Body A", "Wed: Full Body B", "Fri: Full Body C"),
    progression_rules={**_DOUBLE_PROGRESSION, "sets_note": "Only 2 working sets per exercise; every set to failure."},
    cardio_rules={"steps_per_day": 10000, "incline_walk": "optional on non-lifting days", "never_before_lifting": True},
    nutrition_pairing=_NUTRITION_BUILD,
    deload_rules={"week": 8, "note": "Already low volume; deload week 8 only if stalled — 1 set each, 2-3 reps shy."},
    coach_notes=(
        "Under 45 minutes is the rule, not the excuse. Superset and do not socialize.",
        "With only 2 sets per exercise, half-effort is wasted training. Every set to failure.",
        "Three honest 40-minute sessions a week beat a perfect plan you half-run.",
    ),
    days=(
        TemplateDay(0, "Full Body A", "squat", "5 min, 2 ramp-up sets on the squat, band pull-aparts.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 2, "5-9", "0-1 RIR", 180, 180, "Brace hard, sit between the hips, drive up fast.", "squat"),
            _ex(1, "Weighted Pull-Up", "pull_up", "vertical_pull", ("back",), 2, "5-9", "0-1 RIR", 60, 120, "Superset with the squat rest, pull elbows to the pockets.", "vertical_pull"),
            _ex(2, "Incline Barbell Press", "incline_bb_press", "incline_push", ("chest",), 2, "5-9", "0-1 RIR", 120, 180, "Elbows tucked, upper-chest bias.", "incline_push"),
            _ex(3, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 2, "6-9", "0-1 RIR", 60, 120, "Superset with the incline press, squeeze the mid-back.", "horizontal_pull"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-15", "0 RIR", 60, 60, "Direct inner-thigh work, control the close.", "adductor"),
        )),
        TemplateDay(1, "Full Body B", "hinge", "5 min, 2 ramp-up sets on the RDL.", (
            _ex(0, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 2, "5-9", "0-1 RIR", 180, 180, "Hip hinge, straps on, hamstrings and glutes lead.", "hinge"),
            _ex(1, "Seated Dumbbell Shoulder Press", "db_shoulder_press", "vertical_push", ("shoulders",), 2, "5-9", "0-1 RIR", 60, 120, "Superset with the RDL rest, press straight up and down.", "vertical_push"),
            _ex(2, "Hack Squat", "hack_squat", "squat", ("legs",), 2, "6-9", "0-1 RIR", 120, 180, "Full depth, controlled lower, drive through the whole foot.", "squat"),
            _ex(3, "Chest-Supported Row", "seated_cable_row", "horizontal_pull", ("back",), 2, "6-9", "0-1 RIR", 60, 120, "Superset with the hack squat, drive elbows back.", "horizontal_pull"),
            _ex(4, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 2, "8-12", "0 RIR", 60, 60, "Controlled, full squeeze, no bouncing.", "hamstring"),
        )),
        TemplateDay(2, "Full Body C", "horizontal_push", "5 min, 2 ramp-up sets on the bench.", (
            _ex(0, "Flat Barbell Bench Press", "bb_bench_press", "horizontal_push", ("chest",), 2, "5-9", "0-1 RIR", 180, 180, "2-second lower, touch the chest, explode up.", "horizontal_push"),
            _ex(1, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 2, "5-9", "0-1 RIR", 60, 120, "Superset with the bench rest, full stretch at the top.", "vertical_pull"),
            _ex(2, "Leg Press", "leg_press", "squat", ("legs",), 2, "6-9", "0-1 RIR", 120, 180, "Full range, knees track toes, no lockout slam.", "squat"),
            _ex(3, "Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 2, "10-15", "0 RIR", 60, 90, "Superset with the leg press, lead with the elbows.", "lateral_raise"),
            _ex(4, "Cable Curl", "cable_curl", "elbow_flexion", ("arms",), 2, "8-12", "0 RIR", 60, 60, "Superset with a triceps pushdown, control the lowering.", "biceps"),
            _ex(5, "Cable Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "0 RIR", 60, 60, "One pushdown to full lockout, done.", "triceps"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 7. Body Recomposition — 4-day upper/lower, 10 weeks, deload wk6, recomp diet
# ═══════════════════════════════════════════════════════════════════════════════
_RECOMP = Template(
    template_id="body_recomposition",
    creator_id=JACOB_CREATOR_ID,
    name="Body Recomposition",
    goal_tags=("recomp", "lose_fat_keep_muscle"),
    experience_levels=("three_to_twelve_months", "one_to_three_years", "three_plus_years"),
    days_per_week=4,
    length_weeks=10,
    session_length_minutes=70,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell",),
    split_type="upper_lower",
    target_client_description="Intermediate lifters who want to build muscle and strip fat at the same time.",
    program_summary="Full-intensity upper/lower at a small deficit; the scale crawls while composition changes.",
    weekly_layout=("Day 1: Upper A", "Day 2: Lower A", "Day 4: Upper B", "Day 5: Lower B"),
    progression_rules=_DOUBLE_PROGRESSION,
    cardio_rules=_CARDIO_FAT_LOSS,
    nutrition_pairing=_NUTRITION_RECOMP,
    deload_rules={"week": 6, "note": "Deload week 6: 1 set each, 3 reps shy of failure, eat at maintenance."},
    coach_notes=(
        "Be patient with the scale; a flat scale with climbing logbook numbers is a win.",
        "Intensity holds the muscle. Train like you are bulking, eat like you are leaning out.",
        "Protein and steps do the heavy lifting outside the weight room.",
    ),
    days=(
        TemplateDay(0, "Upper A (Horizontal-Press Led)", "horizontal_push", "5 min easy cardio, band pull-aparts, ramp-up sets.", (
            _ex(0, "Flat Barbell Bench Press", "bb_bench_press", "horizontal_push", ("chest",), 3, "5-8", "last set to failure", 180, 300, "Control to the chest, explode up, keep the bar path tight.", "horizontal_push"),
            _ex(1, "Chest-Supported Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "5-8", "last set to failure", 180, 180, "Pull the elbows back, squeeze the mid-back.", "horizontal_pull"),
            _ex(2, "Pec Deck", "pec_deck", "fly", ("chest",), 2, "10-12", "1 RIR", 90, 90, "Control the stretch, squeeze the chest.", "fly"),
            _ex(3, "Machine Shoulder Press", "machine_shoulder_press", "vertical_push", ("shoulders",), 2, "6-9", "1 RIR", 120, 180, "Press straight up and down to full lockout.", "vertical_push"),
            _ex(4, "Cable Lateral Raise", "cable_lateral_raise", "lateral_raise", ("shoulders",), 3, "10-15", "1 RIR", 60, 90, "Lead with the elbow, constant tension.", "lateral_raise"),
            _ex(5, "EZ-Bar Curl", "barbell_curl", "elbow_flexion", ("arms",), 2, "8-12", "1 RIR", 60, 90, "Control the eccentric, no body english.", "biceps"),
            _ex(6, "Rope Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "1 RIR", 60, 90, "Full elbow lockout, upper arm pinned.", "triceps"),
        )),
        TemplateDay(1, "Lower A (Squat Led)", "squat", "5 min easy bike, hip/ankle mobility, ramp-up sets.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 3, "5-8", "last set to failure", 180, 300, "Brace hard, controlled down to depth, drive up fast.", "squat"),
            _ex(1, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set to failure", 180, 180, "Hips back, deep hamstring stretch, flat back.", "hinge"),
            _ex(2, "Leg Press", "leg_press", "squat", ("legs",), 2, "8-12", "1 RIR", 180, 180, "Controlled descent, full but safe depth.", "squat"),
            _ex(3, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 2, "8-12", "1 RIR", 90, 90, "Squeeze the hamstring, control the return.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-15", "1 RIR", 90, 90, "Full stretch, smooth squeeze.", "adductor"),
            _ex(5, "Standing Calf Raise", "calf_raise", "calf", ("legs",), 3, "8-12", "1 RIR", 60, 90, "Full stretch at the bottom, pause and squeeze.", "calf"),
        )),
        TemplateDay(2, "Upper B (Vertical & Incline Led)", "vertical_pull", "5 min easy cardio, band pull-aparts, ramp-up sets.", (
            _ex(0, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "5-8", "last set to failure", 180, 300, "Full stretch at the top, drive the elbows down.", "vertical_pull"),
            _ex(1, "Incline Barbell Press", "incline_bb_press", "incline_push", ("chest",), 3, "5-8", "last set to failure", 180, 180, "Elbows tucked to bias the upper chest, explode up.", "incline_push"),
            _ex(2, "Seated Cable Row", "seated_cable_row", "horizontal_pull", ("back",), 2, "6-9", "1 RIR", 120, 180, "Pull to the lower ribs, big squeeze.", "horizontal_pull"),
            _ex(3, "Reverse Pec Deck", "rear_delt_fly", "rear_delt", ("shoulders",), 2, "12-15", "1 RIR", 60, 90, "Lead with the elbows, squeeze the rear delts.", "rear_delt"),
            _ex(4, "Cable Lateral Raise", "cable_lateral_raise", "lateral_raise", ("shoulders",), 3, "10-15", "1 RIR", 60, 90, "Constant tension, no swing.", "lateral_raise"),
            _ex(5, "Dumbbell Curl", "db_curl", "elbow_flexion", ("arms",), 2, "8-12", "1 RIR", 60, 90, "Control the eccentric, no swinging.", "biceps"),
            _ex(6, "Overhead Cable Triceps Extension", "overhead_tricep_extension", "elbow_extension", ("arms",), 2, "10-12", "1 RIR", 60, 90, "Long-head stretch overhead, full lockout.", "triceps"),
        )),
        TemplateDay(3, "Lower B (Hinge Led)", "hinge", "5 min easy bike, glute activation, ramp-up sets.", (
            _ex(0, "Hip Thrust", "hip_thrust", "hinge", ("legs",), 3, "6-9", "last set to failure", 180, 180, "Drive through the heels, squeeze the glutes, ribs down.", "hinge"),
            _ex(1, "Stiff-Leg Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "6-9", "last set to failure", 180, 180, "Minimal knee bend, deep hamstring stretch, flat back.", "hinge"),
            _ex(2, "Bulgarian Split Squat", "bulgarian_split_squat", "lunge", ("legs",), 2, "8-12", "1 RIR", 90, 90, "Front shin roughly vertical, drive through the front heel.", "lunge"),
            _ex(3, "Leg Extension", "leg_extension", "knee_extension", ("legs",), 2, "10-15", "1 RIR", 90, 90, "Pause at the top, control down.", "quad"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 2, "10-15", "1 RIR", 90, 90, "Full range, smooth squeeze.", "adductor"),
            _ex(5, "Seated Calf Raise", "calf_raise", "calf", ("legs",), 3, "10-15", "1 RIR", 60, 60, "Full stretch, pause at the top.", "calf"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 8. Powerbuilding — 5-day PPL+Upper/Lower, advanced, 10 weeks, deload wk10
# ═══════════════════════════════════════════════════════════════════════════════
_POWERBUILDING = Template(
    template_id="powerbuilding",
    creator_id=JACOB_CREATOR_ID,
    name="Powerbuilding",
    goal_tags=("strength_and_size", "get_stronger", "build_muscle"),
    experience_levels=("three_plus_years",),
    days_per_week=5,
    length_weeks=10,
    session_length_minutes=85,
    equipment_required=("barbell", "dumbbell", "machine", "cable"),
    equipment_fallbacks=("dumbbell",),
    split_type="push_pull_legs_upper_lower",
    target_client_description="Advanced lifters chasing strength and size who recover from five hard days.",
    program_summary="One heavy 4-6 rep main lift up front, then hypertrophy accessories in the 8-12 range.",
    weekly_layout=("Mon: Push (heavy bench)", "Tue: Pull (heavy deadlift)", "Wed: Legs (heavy squat)", "Fri: Upper (heavy press)", "Sat: Lower (back-off)"),
    progression_rules={
        "method": "double_progression_two_track",
        "main_lift_rep_range": "4-6",
        "accessory_rep_range": "8-12",
        "isolation_rep_range": "12-15",
        "rule": "Heavy main lift 4-6 (leave a rep); add load when all sets hit 6. Accessories 8-12 last set to failure.",
        "fixed_order": True,
        "log_every_set": True,
    },
    cardio_rules=_CARDIO_DEFAULT,
    nutrition_pairing=_NUTRITION_STRENGTH,
    deload_rules={"week": 10, "note": "Deload week 10: 2 sets each, 3-4 reps in reserve, no failure work."},
    coach_notes=(
        "Heavy first, always. The 4-6 work at the top of the session is where strength is made.",
        "You are advanced. Add a rep, not always a plate. Judge the block by week 9 vs week 1.",
        "Recovery is the whole game on five days. Eight hours of sleep, hit your protein.",
    ),
    days=(
        TemplateDay(0, "Push (Heavy Bench)", "horizontal_push", "5 min easy cardio, band pull-aparts, ramp to heavy bench.", (
            _ex(0, "Barbell Bench Press", "bb_bench_press", "horizontal_push", ("chest",), 3, "4-6", "1 RIR", 180, 300, "Touch the chest, drive back over the shoulders, full lockout.", "horizontal_push"),
            _ex(1, "Incline Dumbbell Press", "incline_db_press", "incline_push", ("chest",), 3, "8-12", "last set to failure", 120, 180, "Elbows tucked for upper chest, full stretch.", "incline_push"),
            _ex(2, "Pec Deck", "pec_deck", "fly", ("chest",), 3, "10-12", "last set to failure", 90, 90, "Bring the arms across, hard squeeze.", "fly"),
            _ex(3, "Standing Dumbbell Overhead Press", "db_shoulder_press", "vertical_push", ("shoulders",), 3, "8-12", "last set to failure", 120, 120, "Press straight up and down.", "vertical_push"),
            _ex(4, "Seated Dumbbell Lateral Raise", "lateral_raise", "lateral_raise", ("shoulders",), 3, "12-15", "last set to failure", 90, 90, "Lead with the elbows, slow on the way down.", "lateral_raise"),
            _ex(5, "Cable Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 3, "8-12", "last set to failure", 90, 90, "Full elbow lockout every rep.", "triceps"),
        )),
        TemplateDay(1, "Pull (Heavy Deadlift)", "hinge", "5 min easy cardio, light romanian pulls, ramp to heavy deadlift.", (
            _ex(0, "Conventional Deadlift", "deadlift", "hinge", ("back", "legs"), 3, "4-6", "1 RIR", 180, 300, "Straps on, push the floor away, lock out with the glutes.", "hinge"),
            _ex(1, "Weighted Pull-Up", "pull_up", "vertical_pull", ("back",), 3, "8-12", "last set to failure", 120, 180, "Straps on, drive elbows to hips, full stretch up top.", "vertical_pull"),
            _ex(2, "Chest-Supported Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "8-12", "last set to failure", 120, 120, "Squeeze the mid-back, no swing.", "horizontal_pull"),
            _ex(3, "Single-Arm Dumbbell Row", "db_row", "horizontal_pull", ("back",), 3, "8-12", "last set to failure", 90, 90, "Unilateral to fix imbalances, full stretch and squeeze.", "horizontal_pull"),
            _ex(4, "Reverse Pec Deck", "rear_delt_fly", "rear_delt", ("shoulders",), 3, "12-15", "last set to failure", 60, 60, "Rear delts, lead with the elbows.", "rear_delt"),
            _ex(5, "Incline Dumbbell Curl", "db_curl", "elbow_flexion", ("arms",), 3, "8-12", "last set to failure", 90, 90, "Full stretch at the bottom.", "biceps"),
        )),
        TemplateDay(2, "Legs (Heavy Squat)", "squat", "5 min easy cardio, bodyweight squats, ramp to heavy squat.", (
            _ex(0, "Barbell Back Squat", "back_squat", "squat", ("legs",), 3, "4-6", "1 RIR", 180, 300, "Brace, break at hips and knees together, hit depth.", "squat"),
            _ex(1, "Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "8-12", "last set to failure", 120, 180, "Hips back, feel the hamstring stretch.", "hinge"),
            _ex(2, "Leg Press", "leg_press", "squat", ("legs",), 3, "8-12", "last set to failure", 120, 120, "Full range, knees track over toes.", "squat"),
            _ex(3, "Seated Leg Curl", "leg_curl", "knee_flexion", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Full stretch up top, squeeze at the bottom.", "hamstring"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 3, "12-15", "last set to failure", 90, 90, "Control the stretch, do not slam the pads.", "adductor"),
            _ex(5, "Standing Calf Raise", "calf_raise", "calf", ("legs",), 4, "10-15", "last set to failure", 90, 90, "Pause and stretch at the bottom of every rep.", "calf"),
        )),
        TemplateDay(3, "Upper (Heavy Overhead Press)", "vertical_push", "5 min easy cardio, shoulder dislocates, ramp to heavy press.", (
            _ex(0, "Standing Barbell Overhead Press", "overhead_press", "vertical_push", ("shoulders",), 3, "4-6", "1 RIR", 180, 300, "Straight up and down, squeeze the glutes, no layback.", "vertical_push"),
            _ex(1, "Barbell Row", "bent_over_row", "horizontal_pull", ("back",), 3, "8-12", "last set to failure", 120, 180, "Straps on, pull to the lower ribs, flat back.", "horizontal_pull"),
            _ex(2, "Flat Dumbbell Press", "db_bench_press", "horizontal_push", ("chest",), 3, "8-12", "last set to failure", 120, 120, "Bring the arms across, full stretch.", "horizontal_push"),
            _ex(3, "Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "8-12", "last set to failure", 90, 90, "Drive elbows down, control the stretch.", "vertical_pull"),
            _ex(4, "Cable Lateral Raise", "cable_lateral_raise", "lateral_raise", ("shoulders",), 3, "12-15", "last set to failure", 60, 60, "Constant tension, lead with the elbow.", "lateral_raise"),
            _ex(5, "Cable Triceps Pushdown", "tricep_pushdown", "elbow_extension", ("arms",), 2, "8-12", "last set to failure", 90, 90, "Full elbow lockout.", "triceps"),
            _ex(6, "Cable Curl", "cable_curl", "elbow_flexion", ("arms",), 2, "10-12", "last set to failure", 60, 60, "Control the negative, full range.", "biceps"),
        )),
        TemplateDay(4, "Lower (Squat Back-Off)", "hinge", "5 min easy cardio, hip openers, ramp to front squat.", (
            _ex(0, "Front Squat", "front_squat", "squat", ("legs",), 3, "6-8", "1 RIR", 180, 180, "Upright torso, controlled descent, full depth.", "squat"),
            _ex(1, "Stiff-Leg Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "8-12", "last set to failure", 120, 180, "Long hamstring stretch, flat back.", "hinge"),
            _ex(2, "Bulgarian Split Squat", "bulgarian_split_squat", "lunge", ("legs",), 3, "8-12", "last set to failure", 90, 90, "Unilateral, drop straight down, stay tall.", "lunge"),
            _ex(3, "Back Extension", "back_extension", "hinge", ("legs", "back"), 3, "12-15", "last set to failure", 90, 90, "Squeeze the glutes hard at the top.", "hinge"),
            _ex(4, "Adductor Machine", "hip_adduction", "adduction", ("legs",), 3, "12-15", "last set to failure", 90, 90, "Full controlled stretch under load.", "adductor"),
            _ex(5, "Seated Calf Raise", "calf_raise", "calf", ("legs",), 4, "12-20", "last set to failure", 90, 90, "Full stretch, pause at the bottom.", "calf"),
        )),
    ),
)


# ═══════════════════════════════════════════════════════════════════════════════
# 9. Bodyweight Anywhere — 4-day upper/lower, bands+bodyweight, 6 weeks
# ═══════════════════════════════════════════════════════════════════════════════
_BODYWEIGHT = Template(
    template_id="bodyweight_anywhere",
    creator_id=JACOB_CREATOR_ID,
    name="Bodyweight Anywhere",
    goal_tags=("build_muscle", "home_training", "athletic_performance"),
    experience_levels=("zero_to_three_months", "three_to_twelve_months", "one_to_three_years", "three_plus_years"),
    days_per_week=4,
    length_weeks=6,
    session_length_minutes=45,
    equipment_required=("bands", "bodyweight"),
    equipment_fallbacks=("bodyweight",),
    split_type="bodyweight",
    target_client_description="Travelers, hotel/home trainers with bands and bodyweight only.",
    program_summary="Slow tempos, unilateral work, and harder leverages keep every set near failure with no gym.",
    weekly_layout=("Day 1: Upper", "Day 2: Lower", "Day 3: Upper", "Day 4: Lower"),
    progression_rules={
        "method": "bodyweight_progression",
        "rep_range": "8-15",
        "rule": "Add reps, then slow the eccentric, then move to the harder variation, then add band tension/load.",
        "fixed_order": True,
        "log_every_set": True,
    },
    cardio_rules={"steps_per_day": 10000, "incline_walk": "outdoor brisk/incline walk after lifting", "never_before_lifting": True},
    nutrition_pairing=_NUTRITION_RECOMP,
    deload_rules={"week": 6, "note": "Deload week 6: 1 easy set each, easier variation, 3-4 reps shy of failure."},
    coach_notes=(
        "Tempo is your loadable plate when you have no plates.",
        "Train closer to failure here than under a heavy bar; failure is where the muscle is.",
        "Discipline travels — four short sessions and your steps, anywhere on earth.",
    ),
    days=(
        TemplateDay(0, "Upper (Push & Pull)", "horizontal_push", "3-5 min arm circles, band pull-aparts, easy push-ups.", (
            _ex(0, "Push-Up", "push_up", "horizontal_push", ("chest",), 3, "8-15", "1 RIR", 90, 90, "Full range, body in a straight line; elevate feet to progress.", "horizontal_push"),
            _ex(1, "Band Row", "seated_cable_row", "horizontal_pull", ("back",), 3, "10-15", "1 RIR", 90, 90, "Anchor the band, pull elbows back, squeeze the back.", "horizontal_pull"),
            _ex(2, "Pike Push-Up", "push_up", "vertical_push", ("shoulders",), 3, "6-12", "1 RIR", 90, 90, "Hips high, press straight up and down; elevate feet to progress.", "vertical_push"),
            _ex(3, "Band Pull-Apart", "rear_delt_fly", "rear_delt", ("shoulders",), 2, "15-20", "1 RIR", 60, 60, "Arms straight, squeeze the shoulder blades together.", "rear_delt"),
            _ex(4, "Band Biceps Curl", "cable_curl", "elbow_flexion", ("arms",), 2, "10-15", "1 RIR", 60, 60, "Control the eccentric, no swinging.", "biceps"),
            _ex(5, "Bench Dip", "tricep_dip", "elbow_extension", ("arms",), 2, "10-15", "1 RIR", 60, 60, "Full elbow lockout; elevate feet to progress.", "triceps"),
        )),
        TemplateDay(1, "Lower (Squat & Hinge)", "lunge", "3-5 min leg swings, bodyweight squats, glute bridges.", (
            _ex(0, "Bulgarian Split Squat", "bulgarian_split_squat", "lunge", ("legs",), 3, "8-12", "1 RIR", 90, 90, "Rear foot on a chair, control the descent, drive through the front heel.", "lunge"),
            _ex(1, "Single-Leg Romanian Deadlift", "romanian_deadlift", "hinge", ("legs", "back"), 3, "8-12", "1 RIR", 90, 90, "Hips back, hamstring stretch, flat back, slow and controlled.", "hinge"),
            _ex(2, "Band Squat or Pistol Progression", "goblet_squat", "squat", ("legs",), 3, "10-15", "1 RIR", 90, 90, "Sit back and down, full depth, drive up fast.", "squat"),
            _ex(3, "Single-Leg Glute Bridge", "hip_thrust", "hinge", ("legs",), 3, "12-20", "1 RIR", 60, 90, "Squeeze the glutes hard at the top, pause one second.", "hinge"),
            _ex(4, "Single-Leg Calf Raise", "calf_raise", "calf", ("legs",), 2, "12-20", "1 RIR", 60, 60, "Full stretch at the bottom, full squeeze at the top.", "calf"),
            _ex(5, "Cossack Squat (adductors)", None, "adduction", ("legs",), 2, "8-12", "1 RIR", 60, 90, "Sit into one hip, feel the inner-thigh stretch.", "adductor"),
        )),
        TemplateDay(2, "Upper (Push & Pull, Exposure 2)", "incline_push", "3-5 min arm circles, band pull-aparts, easy push-ups.", (
            _ex(0, "Decline Push-Up (feet elevated)", "push_up", "incline_push", ("chest",), 3, "8-15", "1 RIR", 90, 90, "Full range, elbows ~45 degrees, straight line head to heels.", "incline_push"),
            _ex(1, "Band Lat Pulldown", "lat_pulldown", "vertical_pull", ("back",), 3, "10-15", "1 RIR", 90, 90, "Anchor overhead, pull elbows down and in, squeeze the lats.", "vertical_pull"),
            _ex(2, "Band Overhead Press", "machine_shoulder_press", "vertical_push", ("shoulders",), 3, "8-12", "1 RIR", 90, 90, "Stand on the band, press straight up to lockout.", "vertical_push"),
            _ex(3, "Band Face Pull", "face_pull", "rear_delt", ("shoulders",), 2, "15-20", "1 RIR", 60, 60, "Pull toward the forehead, elbows high.", "rear_delt"),
            _ex(4, "Band Hammer Curl", "hammer_curl", "elbow_flexion", ("arms",), 2, "10-15", "1 RIR", 60, 60, "Neutral grip, control down, no swinging.", "biceps"),
            _ex(5, "Diamond Push-Up", "push_up", "elbow_extension", ("arms",), 2, "8-15", "1 RIR", 60, 90, "Hands close under the chest, full elbow lockout.", "triceps"),
        )),
        TemplateDay(3, "Lower (Squat & Hinge, Exposure 2)", "lunge", "3-5 min leg swings, bodyweight squats, glute bridges.", (
            _ex(0, "Reverse Lunge", "walking_lunge", "lunge", ("legs",), 3, "10-15", "1 RIR", 90, 90, "Step back, controlled, drive through the front heel.", "lunge"),
            _ex(1, "Band Good Morning or Single-Leg RDL", "romanian_deadlift", "hinge", ("legs", "back"), 3, "10-15", "1 RIR", 90, 90, "Hips back, hamstring stretch, flat back.", "hinge"),
            _ex(2, "Wall Sit into Reps", "goblet_squat", "squat", ("legs",), 3, "8-12", "1 RIR", 90, 90, "Thighs parallel in the hold, then full-range reps.", "squat"),
            _ex(3, "Nordic Curl Progression", "nordic_curl", "knee_flexion", ("legs",), 2, "5-10", "1 RIR", 90, 90, "Lower as slowly as you can control, hands ready to catch.", "hamstring"),
            _ex(4, "Single-Leg Calf Raise", "calf_raise", "calf", ("legs",), 2, "12-20", "1 RIR", 60, 60, "Full stretch and squeeze.", "calf"),
            _ex(5, "Side-Lying Adduction or Cossack Squat", None, "adduction", ("legs",), 2, "12-20", "1 RIR", 60, 60, "Controlled, feel the inner thigh.", "adductor"),
        )),
    ),
)


_SEED_CORE: tuple[Template, ...] = (
    _FOUNDATION,
    _UPPER_LOWER,
    _PPL,
    _ADV_SPEC,
    _HOME_DB,
    _MINIMALIST,
    _RECOMP,
    _POWERBUILDING,
    _BODYWEIGHT,
)


def _build_seed() -> tuple[Template, ...]:
    from app.services.coaching_blueprint_expansion import build_expanded_library
    return build_expanded_library(_SEED_CORE)


_SEED: tuple[Template, ...] = _build_seed()


# ── Public API ────────────────────────────────────────────────────────────────
def seed_jacob_templates() -> tuple[Template, ...]:
    """Return the in-code Jacob template seed (pure, idempotent)."""
    return _SEED


def get_templates() -> tuple[Template, ...]:
    return _SEED


def get_template(template_id: str) -> Optional[Template]:
    for t in _SEED:
        if t.template_id == template_id:
            return t
    return None


def list_templates_for_creator(creator_id: str) -> tuple[Template, ...]:
    return tuple(t for t in _SEED if t.creator_id == creator_id)


def normalize_template(raw: Mapping[str, Any]) -> Template:
    """Build a Template from a plain dict, filling sensible defaults.

    Lets future templates (or admin-supplied JSON) be loaded without hand-
    writing dataclasses.
    """
    def _days(rows) -> tuple[TemplateDay, ...]:
        out: list[TemplateDay] = []
        for di, d in enumerate(rows or []):
            exs = tuple(
                _ex(
                    e.get("slot_index", i), e["exercise_name"], e.get("exercise_id"),
                    e.get("movement_pattern", ""), tuple(e.get("muscle_groups", ())),
                    int(e.get("sets", 3)), str(e.get("rep_range", "8-12")),
                    e.get("intensity_target", "last set to failure"),
                    int(e.get("rest_seconds_min", 60)), int(e.get("rest_seconds_max", 120)),
                    e.get("cue", ""), e.get("substitution_group", ""),
                    bool(e.get("is_required", True)), bool(e.get("priority_slot", False)),
                )
                for i, e in enumerate(d.get("exercises", []))
            )
            out.append(TemplateDay(int(d.get("day_index", di)), d.get("day_name", ""), d.get("focus", ""), d.get("warmup", ""), exs))
        return tuple(out)

    return Template(
        template_id=raw["template_id"],
        creator_id=raw.get("creator_id", JACOB_CREATOR_ID),
        name=raw.get("name", raw["template_id"]),
        goal_tags=tuple(raw.get("goal_tags", ())),
        experience_levels=tuple(raw.get("experience_levels", ())),
        days_per_week=int(raw.get("days_per_week", 3)),
        length_weeks=int(raw.get("length_weeks", 8)),
        session_length_minutes=int(raw.get("session_length_minutes", 60)),
        equipment_required=tuple(raw.get("equipment_required", ())),
        equipment_fallbacks=tuple(raw.get("equipment_fallbacks", ())),
        split_type=raw.get("split_type", "full_body"),
        target_client_description=raw.get("target_client_description", ""),
        program_summary=raw.get("program_summary", ""),
        weekly_layout=tuple(raw.get("weekly_layout", ())),
        progression_rules=dict(raw.get("progression_rules", {})),
        cardio_rules=dict(raw.get("cardio_rules", {})),
        nutrition_pairing=dict(raw.get("nutrition_pairing", {})),
        deload_rules=dict(raw.get("deload_rules", {})),
        coach_notes=tuple(raw.get("coach_notes", ())),
        days=_days(raw.get("days")),
        source=str(raw.get("source", "all_workout_programs_29_library")),
        adaptable_days_min=int(raw.get("adaptable_days_min") or raw.get("days_per_week", 3)),
        adaptable_days_max=int(raw.get("adaptable_days_max") or raw.get("days_per_week", 3)),
        experience_min=str(raw.get("experience_min", "")),
        experience_max=str(raw.get("experience_max", "")),
        equipment_flexible=tuple(raw.get("equipment_flexible", ())),
        best_for=tuple(raw.get("best_for", ())),
        avoid_if=tuple(raw.get("avoid_if", ())),
    )


def validate_template_against_exercise_catalog(template: Template) -> list[str]:
    """Resolve every template exercise against the catalog; return warnings.

    Resolution order: explicit ``exercise_id`` then fuzzy name match. Exercises
    with no catalog match (intentionally ``exercise_id=None``) surface here so
    the controller/coach can review them — they are never silently dropped.
    """
    warnings: list[str] = []
    for day in template.days:
        for ex in day.exercises:
            entry = None
            if ex.exercise_id:
                entry = cat.get_by_id(ex.exercise_id)
            if entry is None:
                match = cat.match_exercise(ex.exercise_name)
                entry = match.entry if match is not None else None
            if entry is None:
                warnings.append(
                    f"{template.template_id}/{day.day_name}: '{ex.exercise_name}' "
                    f"did not resolve to a catalog exercise"
                )
    return warnings
