import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(
  ROOT,
  "apps/api/app/community_programming/data/templates.v1.json",
);

const CATEGORY_RANGE = {
  main_compound: [4, 6],
  secondary_movement: [5, 7],
  accessory: [6, 8],
};

const categoryFor = (category) => ({
  exercise_category: category,
  set_count: 2,
  minimum_reps: CATEGORY_RANGE[category][0],
  maximum_reps: CATEGORY_RANGE[category][1],
});

const e = (
  exercise_id,
  display_name,
  movement_group,
  movement_pattern,
  equipment_requirements,
  {
    contraindicated_pain_regions = [],
    approved_substitution_ids = [],
    starting_weight_rule = "user_selected_baseline",
    weight_increment = 5,
    progression_ids = [],
  } = {},
) => ({
  exercise_id,
  display_name,
  movement_group,
  movement_pattern,
  equipment_requirements,
  contraindicated_pain_regions,
  approved_substitution_ids,
  starting_weight_rule,
  weight_increment,
  progression_ids,
});

const PRESS_PAIN = ["shoulder", "elbow", "wrist"];
const PULL_PAIN = ["shoulder", "elbow", "wrist"];
const SQUAT_PAIN = ["lower_back", "hip", "knee", "ankle"];
const HINGE_PAIN = ["lower_back", "hip"];

const EXERCISES = Object.fromEntries(
  [
    e("bb_bench_press", "Barbell Bench Press", "chest", "horizontal_press", ["barbell", "bench"], {
      contraindicated_pain_regions: PRESS_PAIN,
      approved_substitution_ids: [
        "neutral_grip_dumbbell_press",
        "machine_chest_press",
        "dumbbell_bench_press",
        "push_up",
      ],
    }),
    e("machine_chest_press", "Machine Chest Press", "chest", "horizontal_press", ["machine"], {
      contraindicated_pain_regions: PRESS_PAIN,
      approved_substitution_ids: ["neutral_grip_dumbbell_press", "band_chest_press", "push_up"],
    }),
    e(
      "incline_machine_chest_press",
      "Incline Machine Chest Press",
      "chest",
      "horizontal_press",
      ["machine"],
      {
        contraindicated_pain_regions: PRESS_PAIN,
        approved_substitution_ids: ["neutral_grip_dumbbell_press", "incline_dumbbell_press", "push_up"],
      },
    ),
    e("dumbbell_bench_press", "Dumbbell Bench Press", "chest", "horizontal_press", ["dumbbell", "bench"], {
      contraindicated_pain_regions: PRESS_PAIN,
      approved_substitution_ids: ["neutral_grip_dumbbell_press", "push_up"],
    }),
    e(
      "incline_dumbbell_press",
      "Incline Dumbbell Press",
      "chest",
      "horizontal_press",
      ["dumbbell", "bench"],
      {
        contraindicated_pain_regions: PRESS_PAIN,
        approved_substitution_ids: ["neutral_grip_dumbbell_press", "push_up"],
      },
    ),
    e(
      "neutral_grip_dumbbell_press",
      "Neutral-Grip Dumbbell Press",
      "chest",
      "horizontal_press",
      ["dumbbell", "bench"],
      {
        contraindicated_pain_regions: ["elbow", "wrist"],
        approved_substitution_ids: ["push_up"],
      },
    ),
    e("dumbbell_fly", "Dumbbell Fly", "chest", "horizontal_press", ["dumbbell", "bench"], {
      contraindicated_pain_regions: PRESS_PAIN,
      approved_substitution_ids: ["neutral_grip_dumbbell_press", "push_up"],
    }),
    e("push_up", "Push-Up", "chest", "horizontal_press", ["bodyweight"], {
      contraindicated_pain_regions: ["shoulder", "wrist"],
      approved_substitution_ids: ["band_chest_press"],
      weight_increment: 0,
      progression_ids: ["band_resisted_push_up"],
    }),
    e(
      "band_resisted_push_up",
      "Band-Resisted Push-Up",
      "chest",
      "horizontal_press",
      ["bodyweight", "band"],
      {
        contraindicated_pain_regions: ["shoulder", "wrist"],
        approved_substitution_ids: ["band_chest_press"],
        weight_increment: 0,
      },
    ),
    e("band_chest_press", "Band Chest Press", "chest", "horizontal_press", ["band"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      weight_increment: 0,
    }),
    e("chest_supported_row", "Chest-Supported Row", "horizontal_pull", "horizontal_pull", ["dumbbell", "bench"], {
      contraindicated_pain_regions: PULL_PAIN,
      approved_substitution_ids: ["machine_row", "band_row"],
    }),
    e("machine_row", "Machine Row", "horizontal_pull", "horizontal_pull", ["machine"], {
      contraindicated_pain_regions: PULL_PAIN,
      approved_substitution_ids: ["chest_supported_row", "band_row"],
    }),
    e("seated_cable_row", "Seated Cable Row", "horizontal_pull", "horizontal_pull", ["cable"], {
      contraindicated_pain_regions: PULL_PAIN,
      approved_substitution_ids: ["machine_row", "chest_supported_row", "band_row"],
    }),
    e("band_row", "Band Row", "horizontal_pull", "horizontal_pull", ["band"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["inverted_row"],
      weight_increment: 0,
    }),
    e("inverted_row", "Inverted Row", "horizontal_pull", "horizontal_pull", ["bodyweight"], {
      contraindicated_pain_regions: PULL_PAIN,
      approved_substitution_ids: ["band_row"],
      weight_increment: 0,
    }),
    e("lat_pulldown", "Lat Pulldown", "vertical_pull", "vertical_pull", ["cable"], {
      contraindicated_pain_regions: PULL_PAIN,
      approved_substitution_ids: ["neutral_grip_lat_pulldown", "dumbbell_pullover", "band_pulldown"],
    }),
    e(
      "neutral_grip_lat_pulldown",
      "Neutral-Grip Lat Pulldown",
      "vertical_pull",
      "vertical_pull",
      ["cable"],
      {
        contraindicated_pain_regions: ["elbow", "wrist"],
        approved_substitution_ids: ["dumbbell_pullover", "band_pulldown"],
      },
    ),
    e("single_arm_lat_pulldown", "Single-Arm Lat Pulldown", "vertical_pull", "vertical_pull", ["cable"], {
      contraindicated_pain_regions: PULL_PAIN,
      approved_substitution_ids: ["neutral_grip_lat_pulldown", "dumbbell_pullover", "band_pulldown"],
    }),
    e("weighted_pull_up", "Weighted Pull-Up", "vertical_pull", "vertical_pull", ["bodyweight", "pull_up_bar"], {
      contraindicated_pain_regions: PULL_PAIN,
      approved_substitution_ids: ["neutral_grip_lat_pulldown", "lat_pulldown", "band_pulldown"],
    }),
    e("dumbbell_pullover", "Dumbbell Pullover", "vertical_pull", "vertical_pull", ["dumbbell", "bench"], {
      contraindicated_pain_regions: ["shoulder", "elbow"],
      approved_substitution_ids: ["band_pulldown"],
    }),
    e("band_pulldown", "Band Pulldown", "vertical_pull", "vertical_pull", ["band"], {
      contraindicated_pain_regions: ["shoulder", "elbow"],
      weight_increment: 0,
    }),
    e("hack_squat", "Hack Squat", "quads", "squat", ["machine"], {
      contraindicated_pain_regions: SQUAT_PAIN,
      approved_substitution_ids: ["leg_press", "supported_split_squat", "glute_bridge"],
      weight_increment: 10,
    }),
    e("leg_press", "Leg Press", "quads", "squat", ["machine"], {
      contraindicated_pain_regions: SQUAT_PAIN,
      approved_substitution_ids: ["supported_split_squat", "glute_bridge"],
      weight_increment: 10,
    }),
    e("goblet_squat", "Goblet Squat", "quads", "squat", ["dumbbell"], {
      contraindicated_pain_regions: SQUAT_PAIN,
      approved_substitution_ids: ["supported_split_squat", "glute_bridge"],
      weight_increment: 10,
    }),
    e("bulgarian_split_squat", "Bulgarian Split Squat", "quads", "squat", ["dumbbell", "bench"], {
      contraindicated_pain_regions: SQUAT_PAIN,
      approved_substitution_ids: ["supported_split_squat", "glute_bridge"],
      weight_increment: 10,
    }),
    e("supported_split_squat", "Supported Split Squat", "quads", "squat", ["bodyweight"], {
      contraindicated_pain_regions: ["hip", "knee", "ankle"],
      approved_substitution_ids: ["glute_bridge"],
      weight_increment: 0,
      progression_ids: ["band_resisted_split_squat"],
    }),
    e(
      "band_resisted_split_squat",
      "Band-Resisted Split Squat",
      "quads",
      "squat",
      ["bodyweight", "band"],
      {
        contraindicated_pain_regions: ["hip", "knee", "ankle"],
        approved_substitution_ids: ["glute_bridge"],
        weight_increment: 0,
      },
    ),
    e("romanian_deadlift", "Romanian Deadlift", "hamstrings", "hinge", ["barbell"], {
      contraindicated_pain_regions: HINGE_PAIN,
      approved_substitution_ids: ["dumbbell_romanian_deadlift", "band_romanian_deadlift", "glute_bridge"],
      weight_increment: 10,
    }),
    e(
      "dumbbell_romanian_deadlift",
      "Dumbbell Romanian Deadlift",
      "hamstrings",
      "hinge",
      ["dumbbell"],
      {
        contraindicated_pain_regions: HINGE_PAIN,
        approved_substitution_ids: ["band_romanian_deadlift", "glute_bridge"],
        weight_increment: 10,
      },
    ),
    e("band_romanian_deadlift", "Band Romanian Deadlift", "hamstrings", "hinge", ["band"], {
      contraindicated_pain_regions: HINGE_PAIN,
      approved_substitution_ids: ["glute_bridge"],
      weight_increment: 0,
    }),
    e("seated_leg_curl", "Seated Leg Curl", "hamstrings", "knee_flexion", ["machine"], {
      contraindicated_pain_regions: ["knee"],
      approved_substitution_ids: ["lying_leg_curl", "dumbbell_leg_curl", "sliding_leg_curl", "glute_bridge"],
    }),
    e("lying_leg_curl", "Lying Leg Curl", "hamstrings", "knee_flexion", ["machine"], {
      contraindicated_pain_regions: ["knee"],
      approved_substitution_ids: ["dumbbell_leg_curl", "sliding_leg_curl", "glute_bridge"],
    }),
    e("dumbbell_leg_curl", "Dumbbell Leg Curl", "hamstrings", "knee_flexion", ["dumbbell", "bench"], {
      contraindicated_pain_regions: ["knee"],
      approved_substitution_ids: ["sliding_leg_curl", "glute_bridge"],
    }),
    e("sliding_leg_curl", "Sliding Leg Curl", "hamstrings", "knee_flexion", ["bodyweight"], {
      contraindicated_pain_regions: ["knee"],
      approved_substitution_ids: ["glute_bridge"],
      weight_increment: 0,
    }),
    e("leg_extension", "Leg Extension", "quads", "knee_extension", ["machine"], {
      contraindicated_pain_regions: ["knee"],
      approved_substitution_ids: ["reverse_nordic", "supported_split_squat", "glute_bridge"],
    }),
    e("reverse_nordic", "Reverse Nordic", "quads", "knee_extension", ["bodyweight"], {
      contraindicated_pain_regions: ["knee"],
      approved_substitution_ids: ["glute_bridge"],
      weight_increment: 0,
    }),
    e("hip_thrust", "Hip Thrust", "glutes", "hip_extension", ["barbell", "bench"], {
      contraindicated_pain_regions: ["lower_back", "hip"],
      approved_substitution_ids: ["dumbbell_hip_thrust", "glute_bridge"],
      weight_increment: 10,
    }),
    e("dumbbell_hip_thrust", "Dumbbell Hip Thrust", "glutes", "hip_extension", ["dumbbell", "bench"], {
      contraindicated_pain_regions: ["lower_back", "hip"],
      approved_substitution_ids: ["glute_bridge"],
      weight_increment: 10,
    }),
    e("glute_bridge", "Glute Bridge", "glutes", "hip_extension", ["bodyweight"], {
      contraindicated_pain_regions: ["hip"],
      weight_increment: 0,
      progression_ids: ["band_glute_bridge"],
    }),
    e("band_glute_bridge", "Band Glute Bridge", "glutes", "hip_extension", ["bodyweight", "band"], {
      contraindicated_pain_regions: ["hip"],
      weight_increment: 0,
    }),
    e("machine_shoulder_press", "Machine Shoulder Press", "shoulders", "vertical_press", ["machine"], {
      contraindicated_pain_regions: PRESS_PAIN,
      approved_substitution_ids: ["seated_dumbbell_shoulder_press", "band_shoulder_press"],
    }),
    e(
      "seated_dumbbell_shoulder_press",
      "Seated Dumbbell Shoulder Press",
      "shoulders",
      "vertical_press",
      ["dumbbell", "bench"],
      {
        contraindicated_pain_regions: PRESS_PAIN,
        approved_substitution_ids: ["band_shoulder_press"],
      },
    ),
    e("band_shoulder_press", "Band Shoulder Press", "shoulders", "vertical_press", ["band"], {
      contraindicated_pain_regions: ["shoulder", "elbow"],
      weight_increment: 0,
    }),
    e("cable_lateral_raise", "Cable Lateral Raise", "shoulders", "shoulder_abduction", ["cable"], {
      contraindicated_pain_regions: ["shoulder"],
      approved_substitution_ids: ["dumbbell_lateral_raise", "band_lateral_raise"],
    }),
    e("dumbbell_lateral_raise", "Dumbbell Lateral Raise", "shoulders", "shoulder_abduction", ["dumbbell"], {
      contraindicated_pain_regions: ["shoulder"],
      approved_substitution_ids: ["band_lateral_raise"],
    }),
    e("band_lateral_raise", "Band Lateral Raise", "shoulders", "shoulder_abduction", ["band"], {
      contraindicated_pain_regions: ["shoulder"],
      weight_increment: 0,
    }),
    e("reverse_pec_deck", "Reverse Pec Deck", "shoulders", "horizontal_pull", ["machine"], {
      contraindicated_pain_regions: ["shoulder"],
      approved_substitution_ids: ["rear_delt_dumbbell_fly", "band_pull_apart"],
    }),
    e("rear_delt_dumbbell_fly", "Rear Delt Dumbbell Fly", "shoulders", "horizontal_pull", ["dumbbell", "bench"], {
      contraindicated_pain_regions: ["shoulder"],
      approved_substitution_ids: ["band_pull_apart"],
    }),
    e("band_pull_apart", "Band Pull-Apart", "shoulders", "horizontal_pull", ["band"], {
      contraindicated_pain_regions: ["shoulder"],
      weight_increment: 0,
    }),
    e("cable_curl", "Cable Curl", "biceps", "elbow_flexion", ["cable"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["dumbbell_curl", "band_curl"],
    }),
    e("dumbbell_curl", "Dumbbell Curl", "biceps", "elbow_flexion", ["dumbbell"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["band_curl"],
    }),
    e("hammer_curl", "Hammer Curl", "biceps", "elbow_flexion", ["dumbbell"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["band_curl"],
    }),
    e("incline_dumbbell_curl", "Incline Dumbbell Curl", "biceps", "elbow_flexion", ["dumbbell", "bench"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["band_curl"],
    }),
    e("preacher_curl", "Preacher Curl", "biceps", "elbow_flexion", ["machine"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["dumbbell_curl", "band_curl"],
    }),
    e("band_curl", "Band Curl", "biceps", "elbow_flexion", ["band"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      weight_increment: 0,
    }),
    e("cable_triceps_pressdown", "Cable Triceps Pressdown", "triceps", "elbow_extension", ["cable"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["dumbbell_skull_crusher", "band_pressdown"],
    }),
    e(
      "overhead_cable_triceps_extension",
      "Overhead Cable Triceps Extension",
      "triceps",
      "elbow_extension",
      ["cable"],
      {
        contraindicated_pain_regions: ["shoulder", "elbow", "wrist"],
        approved_substitution_ids: ["dumbbell_skull_crusher", "band_pressdown"],
      },
    ),
    e("dumbbell_skull_crusher", "Dumbbell Skull Crusher", "triceps", "elbow_extension", ["dumbbell", "bench"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      approved_substitution_ids: ["band_pressdown"],
    }),
    e(
      "dumbbell_overhead_triceps_extension",
      "Dumbbell Overhead Triceps Extension",
      "triceps",
      "elbow_extension",
      ["dumbbell"],
      {
        contraindicated_pain_regions: ["shoulder", "elbow", "wrist"],
        approved_substitution_ids: ["band_pressdown"],
      },
    ),
    e("band_pressdown", "Band Triceps Pressdown", "triceps", "elbow_extension", ["band"], {
      contraindicated_pain_regions: ["elbow", "wrist"],
      weight_increment: 0,
    }),
    e("standing_calf_raise", "Standing Calf Raise", "calves", "calf_raise", ["machine"], {
      contraindicated_pain_regions: ["ankle"],
      approved_substitution_ids: ["single_leg_dumbbell_calf_raise", "single_leg_calf_raise"],
    }),
    e("seated_calf_raise", "Seated Calf Raise", "calves", "calf_raise", ["machine"], {
      contraindicated_pain_regions: ["ankle"],
      approved_substitution_ids: ["single_leg_dumbbell_calf_raise", "single_leg_calf_raise"],
    }),
    e(
      "single_leg_dumbbell_calf_raise",
      "Single-Leg Dumbbell Calf Raise",
      "calves",
      "calf_raise",
      ["dumbbell"],
      {
        contraindicated_pain_regions: ["ankle"],
        approved_substitution_ids: ["single_leg_calf_raise"],
      },
    ),
    e("single_leg_calf_raise", "Single-Leg Calf Raise", "calves", "calf_raise", ["bodyweight"], {
      contraindicated_pain_regions: ["ankle"],
      weight_increment: 0,
    }),
    e("cable_crunch", "Cable Crunch", "core", "trunk_flexion", ["cable"], {
      contraindicated_pain_regions: ["lower_back"],
      approved_substitution_ids: ["weighted_crunch", "dead_bug"],
    }),
    e("weighted_crunch", "Weighted Crunch", "core", "trunk_flexion", ["dumbbell"], {
      contraindicated_pain_regions: ["lower_back"],
      approved_substitution_ids: ["dead_bug"],
    }),
    e("hanging_knee_raise", "Hanging Knee Raise", "core", "trunk_flexion", ["bodyweight", "pull_up_bar"], {
      contraindicated_pain_regions: ["shoulder", "lower_back", "hip"],
      approved_substitution_ids: ["dead_bug"],
      weight_increment: 0,
    }),
    e("dead_bug", "Dead Bug", "core", "trunk_stability", ["bodyweight"], {
      weight_increment: 0,
    }),
  ].map((exercise) => [exercise.exercise_id, exercise]),
);

const x = (exercise_id, category) => ({ exercise_id, ...categoryFor(category) });
const day = (day_name, session_type, exercises) => ({
  day_name,
  session_type,
  exercises,
});

const STANDARD = {
  FB_FB: [
    day("Full Body A", "full_body", [
      x("hack_squat", "main_compound"),
      x("incline_machine_chest_press", "secondary_movement"),
      x("chest_supported_row", "secondary_movement"),
      x("romanian_deadlift", "main_compound"),
      x("lat_pulldown", "secondary_movement"),
      x("cable_lateral_raise", "accessory"),
      x("cable_curl", "accessory"),
    ]),
    day("Full Body B", "full_body", [
      x("leg_press", "secondary_movement"),
      x("machine_chest_press", "main_compound"),
      x("seated_cable_row", "secondary_movement"),
      x("seated_leg_curl", "accessory"),
      x("machine_shoulder_press", "secondary_movement"),
      x("cable_triceps_pressdown", "accessory"),
      x("standing_calf_raise", "accessory"),
    ]),
  ],
  UL_FB: [
    day("Upper", "upper", [
      x("bb_bench_press", "main_compound"),
      x("chest_supported_row", "secondary_movement"),
      x("incline_machine_chest_press", "secondary_movement"),
      x("lat_pulldown", "secondary_movement"),
      x("cable_lateral_raise", "accessory"),
      x("cable_curl", "accessory"),
      x("cable_triceps_pressdown", "accessory"),
    ]),
    day("Lower", "lower", [
      x("hack_squat", "main_compound"),
      x("romanian_deadlift", "main_compound"),
      x("leg_press", "secondary_movement"),
      x("seated_leg_curl", "accessory"),
      x("standing_calf_raise", "accessory"),
      x("cable_crunch", "accessory"),
    ]),
    day("Full Body", "full_body", [
      x("incline_machine_chest_press", "secondary_movement"),
      x("lat_pulldown", "secondary_movement"),
      x("leg_press", "secondary_movement"),
      x("lying_leg_curl", "accessory"),
      x("machine_shoulder_press", "secondary_movement"),
      x("dumbbell_curl", "accessory"),
      x("cable_triceps_pressdown", "accessory"),
    ]),
  ],
  ULUL: [
    day("Upper A", "upper", [
      x("bb_bench_press", "main_compound"),
      x("chest_supported_row", "secondary_movement"),
      x("incline_machine_chest_press", "secondary_movement"),
      x("lat_pulldown", "secondary_movement"),
      x("cable_lateral_raise", "accessory"),
      x("cable_curl", "accessory"),
      x("cable_triceps_pressdown", "accessory"),
    ]),
    day("Lower A", "lower", [
      x("hack_squat", "main_compound"),
      x("romanian_deadlift", "main_compound"),
      x("leg_extension", "accessory"),
      x("seated_leg_curl", "accessory"),
      x("standing_calf_raise", "accessory"),
      x("cable_crunch", "accessory"),
    ]),
    day("Upper B", "upper", [
      x("machine_shoulder_press", "main_compound"),
      x("lat_pulldown", "secondary_movement"),
      x("dumbbell_bench_press", "secondary_movement"),
      x("seated_cable_row", "secondary_movement"),
      x("reverse_pec_deck", "accessory"),
      x("incline_dumbbell_curl", "accessory"),
      x("overhead_cable_triceps_extension", "accessory"),
    ]),
    day("Lower B", "lower", [
      x("leg_press", "secondary_movement"),
      x("hip_thrust", "secondary_movement"),
      x("bulgarian_split_squat", "secondary_movement"),
      x("lying_leg_curl", "accessory"),
      x("seated_calf_raise", "accessory"),
      x("hanging_knee_raise", "accessory"),
    ]),
  ],
  PPLUL: [
    day("Push", "push", [
      x("bb_bench_press", "main_compound"),
      x("incline_machine_chest_press", "secondary_movement"),
      x("machine_shoulder_press", "secondary_movement"),
      x("cable_lateral_raise", "accessory"),
      x("cable_triceps_pressdown", "accessory"),
      x("overhead_cable_triceps_extension", "accessory"),
    ]),
    day("Pull", "pull", [
      x("chest_supported_row", "main_compound"),
      x("lat_pulldown", "secondary_movement"),
      x("seated_cable_row", "secondary_movement"),
      x("reverse_pec_deck", "accessory"),
      x("cable_curl", "accessory"),
      x("hammer_curl", "accessory"),
    ]),
    day("Legs", "legs", [
      x("hack_squat", "main_compound"),
      x("romanian_deadlift", "main_compound"),
      x("leg_press", "secondary_movement"),
      x("seated_leg_curl", "accessory"),
      x("standing_calf_raise", "accessory"),
      x("cable_crunch", "accessory"),
    ]),
    day("Upper", "upper", [
      x("incline_machine_chest_press", "secondary_movement"),
      x("chest_supported_row", "secondary_movement"),
      x("lat_pulldown", "secondary_movement"),
      x("machine_shoulder_press", "secondary_movement"),
      x("cable_lateral_raise", "accessory"),
      x("dumbbell_curl", "accessory"),
      x("cable_triceps_pressdown", "accessory"),
    ]),
    day("Lower", "lower", [
      x("leg_press", "secondary_movement"),
      x("hip_thrust", "secondary_movement"),
      x("bulgarian_split_squat", "secondary_movement"),
      x("lying_leg_curl", "accessory"),
      x("seated_calf_raise", "accessory"),
      x("hanging_knee_raise", "accessory"),
    ]),
  ],
  PPLPPL: [
    day("Push A", "push", [
      x("bb_bench_press", "main_compound"),
      x("incline_machine_chest_press", "secondary_movement"),
      x("machine_shoulder_press", "secondary_movement"),
      x("cable_lateral_raise", "accessory"),
      x("cable_triceps_pressdown", "accessory"),
      x("overhead_cable_triceps_extension", "accessory"),
    ]),
    day("Pull A", "pull", [
      x("chest_supported_row", "main_compound"),
      x("lat_pulldown", "secondary_movement"),
      x("seated_cable_row", "secondary_movement"),
      x("reverse_pec_deck", "accessory"),
      x("cable_curl", "accessory"),
      x("hammer_curl", "accessory"),
    ]),
    day("Legs A", "legs", [
      x("hack_squat", "main_compound"),
      x("romanian_deadlift", "main_compound"),
      x("leg_extension", "accessory"),
      x("seated_leg_curl", "accessory"),
      x("standing_calf_raise", "accessory"),
      x("cable_crunch", "accessory"),
    ]),
    day("Push B", "push", [
      x("machine_shoulder_press", "main_compound"),
      x("dumbbell_bench_press", "secondary_movement"),
      x("dumbbell_fly", "accessory"),
      x("cable_lateral_raise", "accessory"),
      x("overhead_cable_triceps_extension", "accessory"),
      x("cable_triceps_pressdown", "accessory"),
    ]),
    day("Pull B", "pull", [
      x("weighted_pull_up", "main_compound"),
      x("machine_row", "secondary_movement"),
      x("single_arm_lat_pulldown", "secondary_movement"),
      x("reverse_pec_deck", "accessory"),
      x("incline_dumbbell_curl", "accessory"),
      x("preacher_curl", "accessory"),
    ]),
    day("Legs B", "legs", [
      x("leg_press", "secondary_movement"),
      x("hip_thrust", "secondary_movement"),
      x("bulgarian_split_squat", "secondary_movement"),
      x("lying_leg_curl", "accessory"),
      x("seated_calf_raise", "accessory"),
      x("hanging_knee_raise", "accessory"),
    ]),
  ],
};

const FAMILY_REPLACEMENTS = {
  beginner_full_gym: {
    bb_bench_press: "machine_chest_press",
    romanian_deadlift: "dumbbell_romanian_deadlift",
    weighted_pull_up: "lat_pulldown",
    bulgarian_split_squat: "supported_split_squat",
  },
  standard_full_gym: {},
  dumbbells_bench: {
    bb_bench_press: "dumbbell_bench_press",
    machine_chest_press: "dumbbell_bench_press",
    incline_machine_chest_press: "incline_dumbbell_press",
    seated_cable_row: "chest_supported_row",
    machine_row: "chest_supported_row",
    lat_pulldown: "dumbbell_pullover",
    single_arm_lat_pulldown: "dumbbell_pullover",
    weighted_pull_up: "dumbbell_pullover",
    hack_squat: "goblet_squat",
    leg_press: "bulgarian_split_squat",
    romanian_deadlift: "dumbbell_romanian_deadlift",
    leg_extension: "reverse_nordic",
    seated_leg_curl: "dumbbell_leg_curl",
    lying_leg_curl: "dumbbell_leg_curl",
    hip_thrust: "dumbbell_hip_thrust",
    machine_shoulder_press: "seated_dumbbell_shoulder_press",
    cable_lateral_raise: "dumbbell_lateral_raise",
    reverse_pec_deck: "rear_delt_dumbbell_fly",
    cable_curl: "dumbbell_curl",
    preacher_curl: "incline_dumbbell_curl",
    cable_triceps_pressdown: "dumbbell_skull_crusher",
    overhead_cable_triceps_extension: "dumbbell_overhead_triceps_extension",
    standing_calf_raise: "single_leg_dumbbell_calf_raise",
    seated_calf_raise: "single_leg_dumbbell_calf_raise",
    cable_crunch: "weighted_crunch",
    hanging_knee_raise: "weighted_crunch",
  },
  bodyweight_bands: {
    bb_bench_press: "push_up",
    machine_chest_press: "push_up",
    incline_machine_chest_press: "band_resisted_push_up",
    dumbbell_bench_press: "push_up",
    dumbbell_fly: "band_chest_press",
    chest_supported_row: "band_row",
    seated_cable_row: "band_row",
    machine_row: "band_row",
    lat_pulldown: "band_pulldown",
    single_arm_lat_pulldown: "band_pulldown",
    weighted_pull_up: "band_pulldown",
    hack_squat: "band_resisted_split_squat",
    leg_press: "band_resisted_split_squat",
    romanian_deadlift: "band_romanian_deadlift",
    leg_extension: "reverse_nordic",
    seated_leg_curl: "sliding_leg_curl",
    lying_leg_curl: "sliding_leg_curl",
    hip_thrust: "band_glute_bridge",
    bulgarian_split_squat: "band_resisted_split_squat",
    machine_shoulder_press: "band_shoulder_press",
    cable_lateral_raise: "band_lateral_raise",
    reverse_pec_deck: "band_pull_apart",
    cable_curl: "band_curl",
    dumbbell_curl: "band_curl",
    hammer_curl: "band_curl",
    incline_dumbbell_curl: "band_curl",
    preacher_curl: "band_curl",
    cable_triceps_pressdown: "band_pressdown",
    overhead_cable_triceps_extension: "band_pressdown",
    standing_calf_raise: "single_leg_calf_raise",
    seated_calf_raise: "single_leg_calf_raise",
    cable_crunch: "dead_bug",
    hanging_knee_raise: "dead_bug",
  },
};

const SPLIT_NAMES = {
  FB_FB: "Full Body / Full Body",
  UL_FB: "Upper / Lower / Full Body",
  ULUL: "Upper / Lower",
  PPLUL: "Push / Pull / Legs / Upper / Lower",
  PPLPPL: "Push / Pull / Legs",
};

const templates = [];
for (const [split_code, sourceDays] of Object.entries(STANDARD)) {
  for (const [template_family, replacements] of Object.entries(FAMILY_REPLACEMENTS)) {
    const days = sourceDays.map((sourceDay, dayIndex) => {
      let sourceExercises = sourceDay.exercises;
      if (template_family === "beginner_full_gym") {
        sourceExercises = sourceExercises.slice(0, 6);
      }
      const exercises = sourceExercises.map((assignment, exerciseIndex) => {
        const exercise_id = replacements[assignment.exercise_id] ?? assignment.exercise_id;
        const definition = EXERCISES[exercise_id];
        if (!definition) throw new Error(`Missing definition for ${exercise_id}`);
        return {
          ...definition,
          ...assignment,
          exercise_id,
          order_index: exerciseIndex,
        };
      });
      return {
        day_index: dayIndex,
        day_name: sourceDay.day_name,
        session_type: sourceDay.session_type,
        exercises,
      };
    });
    const template_id = `community30_${split_code.toLowerCase()}_${template_family}`;
    templates.push({
      id: template_id,
      template_code: template_id,
      split_code,
      template_family,
      name: `${Object.keys(STANDARD).indexOf(split_code) + 2}-Day ${SPLIT_NAMES[split_code]}`,
      description: "A deterministic Jacob and Nuno-style community program.",
      training_days_per_week: days.length,
      expected_session_minutes: "45–70",
      version: 1,
      is_active: true,
      created_at: "2026-07-25T00:00:00Z",
      updated_at: "2026-07-25T00:00:00Z",
      days,
    });
  }
}

const output = {
  schema_version: "community30_templates_v1",
  generated_at: "2026-07-25T00:00:00Z",
  exercise_catalog: EXERCISES,
  templates,
};

writeFileSync(OUTPUT, `${JSON.stringify(output, null, 2)}\n`);
console.log(`Wrote ${templates.length} templates to ${OUTPUT}`);
