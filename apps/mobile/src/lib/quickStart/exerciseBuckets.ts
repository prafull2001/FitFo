import {
  getCatalogExercises,
  type CatalogExercise,
} from "../exerciseSubstitutions";
import { exerciseFitsAvailableEquipment } from "../equipment";

export type ChestVariant = "flat" | "incline" | "decline" | "fly" | "pullover";
export type BicepFocus = "standard" | "preacher" | "long_head" | "hammer";
export type TricepFocus = "pushdown" | "overhead" | "compound";

const CHEST_VARIANTS: Partial<Record<string, ChestVariant>> = {
  bb_bench_press: "flat",
  dumbbell_bench_press: "flat",
  machine_chest_press: "flat",
  incline_machine_chest_press: "incline",
  cable_chest_press: "flat",
  push_up: "flat",
  weighted_push_up: "flat",
  chest_dip: "flat",
  smith_bench_press: "flat",
  landmine_press: "flat",
  incline_bb_press: "incline",
  incline_db_press: "incline",
  incline_db_fly: "incline",
  incline_cable_fly: "incline",
  decline_bb_press: "decline",
  decline_db_press: "decline",
  db_fly: "fly",
  cable_fly: "fly",
  low_cable_fly: "fly",
  pec_deck: "fly",
  dumbbell_pullover: "pullover",
};

const BICEP_FOCUSES: Partial<Record<string, BicepFocus>> = {
  barbell_curl: "standard",
  dumbbell_curl: "standard",
  cable_curl: "standard",
  ez_bar_curl: "standard",
  spider_curl: "standard",
  machine_bicep_curl: "standard",
  preacher_curl: "preacher",
  machine_preacher_curl: "preacher",
  concentration_curl: "preacher",
  incline_dumbbell_curl: "long_head",
  hammer_curl: "hammer",
  cable_hammer_curl: "hammer",
  pinwheel_curl: "hammer",
  zottman_curl: "hammer",
};

const TRICEP_FOCUSES: Partial<Record<string, TricepFocus>> = {
  tricep_pushdown: "pushdown",
  rope_pushdown: "pushdown",
  single_arm_tricep_pushdown: "pushdown",
  reverse_tricep_pushdown: "pushdown",
  cable_tricep_extension: "pushdown",
  overhead_tricep_extension: "overhead",
  single_arm_overhead_extension: "overhead",
  overhead_rope_extension: "overhead",
  skull_crusher: "overhead",
  tate_press: "overhead",
  jm_press: "compound",
  tricep_dip: "compound",
  bench_dip: "compound",
  close_grip_bench: "compound",
  diamond_push_up: "compound",
  dip_machine: "compound",
};

const ADVANCED_OR_MOBILITY_IDS = new Set([
  "power_clean",
  "squat_clean",
  "thruster",
  "dumbbell_thruster",
  "turkish_getup",
  "jump_squat",
  "med_ball_slam",
  "battle_ropes",
  "clean_and_press",
  "barbell_complex",
  // Gymnastics / skill moves — never roll into a general Quick Start session.
  "handstand_push_up",
  "pike_push_up",
]);

const CATALOG = getCatalogExercises().filter(
  (exercise) =>
    !ADVANCED_OR_MOBILITY_IDS.has(exercise.id) &&
    exercise.coarseGroup !== "cardio" &&
    exercise.id !== "upright_row" &&
    exercise.id !== "cable_upright_row",
);

function matches(
  predicate: (exercise: CatalogExercise) => boolean,
): CatalogExercise[] {
  return CATALOG.filter(predicate);
}

function hasPattern(exercise: CatalogExercise, pattern: string): boolean {
  return exercise.movementPattern === pattern;
}

export function chestVariant(exercise: CatalogExercise): ChestVariant | null {
  return CHEST_VARIANTS[exercise.id] ?? null;
}

export function bicepFocus(exercise: CatalogExercise): BicepFocus | null {
  return BICEP_FOCUSES[exercise.id] ?? null;
}

export function tricepFocus(exercise: CatalogExercise): TricepFocus | null {
  return TRICEP_FOCUSES[exercise.id] ?? null;
}

export const QUICK_START_BUCKETS = {
  chestPress: matches(
    (exercise) =>
      exercise.pickerGroup === "chest" &&
      (chestVariant(exercise) === "flat" ||
        chestVariant(exercise) === "incline" ||
        chestVariant(exercise) === "decline"),
  ),
  chestNonInclinePress: matches(
    (exercise) =>
      exercise.pickerGroup === "chest" &&
      (chestVariant(exercise) === "flat" || chestVariant(exercise) === "decline"),
  ),
  chestIncline: matches((exercise) => chestVariant(exercise) === "incline"),
  chestFly: matches((exercise) => chestVariant(exercise) === "fly"),
  chestFlyOrPullover: matches((exercise) => {
    const variant = chestVariant(exercise);
    return variant === "fly" || variant === "pullover";
  }),
  verticalBack: matches(
    (exercise) =>
      exercise.pickerGroup === "back" && hasPattern(exercise, "vertical_pull"),
  ),
  horizontalBack: matches(
    (exercise) =>
      exercise.pickerGroup === "back" && hasPattern(exercise, "horizontal_pull"),
  ),
  anyBack: matches(
    (exercise) =>
      exercise.pickerGroup === "back" &&
      (hasPattern(exercise, "vertical_pull") ||
        hasPattern(exercise, "horizontal_pull")),
  ),
  rearDelt: matches(
    (exercise) => hasPattern(exercise, "shoulder_horizontal_abduction"),
  ),
  shoulderPress: matches(
    (exercise) =>
      exercise.pickerGroup === "shoulders" && hasPattern(exercise, "vertical_push"),
  ),
  lateralRaise: matches((exercise) => hasPattern(exercise, "shoulder_abduction")),
  shoulderAccessory: matches(
    (exercise) =>
      hasPattern(exercise, "vertical_push") ||
      hasPattern(exercise, "shoulder_abduction") ||
      hasPattern(exercise, "shoulder_horizontal_abduction"),
  ),
  biceps: matches((exercise) => bicepFocus(exercise) != null),
  triceps: matches((exercise) => tricepFocus(exercise) != null),
  lowerPress: matches(
    (exercise) =>
      exercise.coarseGroup === "legs" &&
      exercise.movement === "compound" &&
      hasPattern(exercise, "squat"),
  ),
  quadAccessory: matches(
    (exercise) =>
      exercise.coarseGroup === "legs" &&
      (hasPattern(exercise, "knee_extension") || hasPattern(exercise, "lunge")),
  ),
  hamstring: matches(
    (exercise) =>
      exercise.coarseGroup === "legs" &&
      (hasPattern(exercise, "hinge") || hasPattern(exercise, "knee_flexion")),
  ),
  hipGlute: matches(
    (exercise) =>
      exercise.coarseGroup === "legs" &&
      (hasPattern(exercise, "hip_extension") ||
        hasPattern(exercise, "hip_abduction")),
  ),
  calves: matches((exercise) => hasPattern(exercise, "calf_raise")),
  coreFlexion: matches((exercise) => hasPattern(exercise, "core_flexion")),
  coreRotation: matches((exercise) => hasPattern(exercise, "core_rotation")),
  coreStability: matches((exercise) => hasPattern(exercise, "core_anti_extension")),
} as const;

const MACHINE_GYM_EQUIPMENT = ["machine", "cable"] as const;

function fitsMachineGym(exercise: CatalogExercise): boolean {
  return exerciseFitsAvailableEquipment(exercise.equipment, MACHINE_GYM_EQUIPMENT);
}

function filterMachineGym(pool: readonly CatalogExercise[]): CatalogExercise[] {
  return pool.filter(fitsMachineGym);
}

export const MACHINE_QUICK_START_BUCKETS = {
  chestPress: filterMachineGym(QUICK_START_BUCKETS.chestPress),
  chestNonInclinePress: filterMachineGym(QUICK_START_BUCKETS.chestNonInclinePress),
  chestIncline: filterMachineGym(QUICK_START_BUCKETS.chestIncline),
  chestFly: filterMachineGym(QUICK_START_BUCKETS.chestFly),
  anyBack: filterMachineGym(QUICK_START_BUCKETS.anyBack),
  shoulderPress: filterMachineGym(QUICK_START_BUCKETS.shoulderPress),
  triceps: filterMachineGym(QUICK_START_BUCKETS.triceps),
  lowerPress: filterMachineGym(QUICK_START_BUCKETS.lowerPress),
} as const;

export function isBucketExercise(
  bucket: keyof typeof QUICK_START_BUCKETS,
  exercise: CatalogExercise,
): boolean {
  return QUICK_START_BUCKETS[bucket].some((candidate) => candidate.id === exercise.id);
}

export function isMachineBucketExercise(
  bucket: keyof typeof MACHINE_QUICK_START_BUCKETS,
  exercise: CatalogExercise,
): boolean {
  return MACHINE_QUICK_START_BUCKETS[bucket].some(
    (candidate) => candidate.id === exercise.id,
  );
}
