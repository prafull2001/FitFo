import { normalizeExerciseForAnalytics } from "./strengthAnalytics";
import type { MuscleGroup, WorkoutExercise } from "../types";

export type CoarseMuscleGroup =
  | "chest"
  | "back"
  | "shoulders"
  | "arms"
  | "legs"
  | "core"
  | "cardio";

export interface CatalogExercise {
  id: string;
  name: string;
  coarseGroup: CoarseMuscleGroup;
  equipment: string[];
  movement: "compound" | "isolation";
  aliases?: string[];
  defaultSets?: number;
  defaultReps?: number;
  defaultRestSec?: number;
  defaultDurationSec?: number;
}

export interface SwapRecommendation {
  name: string;
  reason: string;
  score: number;
}

export interface SwapContext {
  workoutType?: string | null;
  muscleGroups?: MuscleGroup[] | null;
  equipment?: string[] | null;
  /** Other exercises already in the session — avoid duplicate suggestions. */
  excludeNames?: string[];
}

const STR_GROUP_TO_COARSE: Record<string, CoarseMuscleGroup> = {
  Chest: "chest",
  Back: "back",
  Shoulders: "shoulders",
  Arms: "arms",
  Legs: "legs",
  Core: "core",
  Other: "chest",
};

/** Mirrors the server exercise catalog — name/alias matching only on mobile. */
const CATALOG: CatalogExercise[] = [
  { id: "bb_bench_press", name: "Barbell Bench Press", coarseGroup: "chest", equipment: ["barbell", "bench"], movement: "compound", aliases: ["bench press", "flat bench press"] },
  { id: "db_bench_press", name: "Dumbbell Bench Press", coarseGroup: "chest", equipment: ["dumbbell", "bench"], movement: "compound", aliases: ["db bench press", "dumbbell press"] },
  { id: "incline_bb_press", name: "Incline Barbell Press", coarseGroup: "chest", equipment: ["barbell", "bench"], movement: "compound", aliases: ["incline bench press"] },
  { id: "incline_db_press", name: "Incline Dumbbell Press", coarseGroup: "chest", equipment: ["dumbbell", "bench"], movement: "compound", aliases: ["incline dumbbell press"] },
  { id: "db_fly", name: "Dumbbell Fly", coarseGroup: "chest", equipment: ["dumbbell", "bench"], movement: "isolation", aliases: ["dumbbell flye", "chest fly"] },
  { id: "cable_fly", name: "Cable Fly", coarseGroup: "chest", equipment: ["cable"], movement: "isolation", aliases: ["cable crossover", "cable chest fly"] },
  { id: "pec_deck", name: "Pec Deck", coarseGroup: "chest", equipment: ["machine"], movement: "isolation", aliases: ["machine fly", "chest fly machine"] },
  { id: "machine_chest_press", name: "Machine Chest Press", coarseGroup: "chest", equipment: ["machine"], movement: "compound", aliases: ["chest press machine"] },
  { id: "push_up", name: "Push-Up", coarseGroup: "chest", equipment: ["bodyweight"], movement: "compound", aliases: ["push up", "pushup"] },
  { id: "chest_dip", name: "Chest Dip", coarseGroup: "chest", equipment: ["dip station", "bodyweight"], movement: "compound", aliases: ["chest dips", "dips"] },

  { id: "deadlift", name: "Barbell Deadlift", coarseGroup: "back", equipment: ["barbell"], movement: "compound", aliases: ["deadlift", "conventional deadlift"] },
  { id: "romanian_deadlift", name: "Romanian Deadlift", coarseGroup: "back", equipment: ["barbell"], movement: "compound", aliases: ["rdl", "romanian deadlifts"] },
  { id: "bent_over_row", name: "Bent-Over Barbell Row", coarseGroup: "back", equipment: ["barbell"], movement: "compound", aliases: ["barbell row", "bent over row"] },
  { id: "db_row", name: "Dumbbell Row", coarseGroup: "back", equipment: ["dumbbell", "bench"], movement: "compound", aliases: ["single arm row", "one arm dumbbell row"] },
  { id: "seated_cable_row", name: "Seated Cable Row", coarseGroup: "back", equipment: ["cable", "machine"], movement: "compound", aliases: ["cable row", "seated row"] },
  { id: "lat_pulldown", name: "Lat Pulldown", coarseGroup: "back", equipment: ["cable", "machine"], movement: "compound", aliases: ["pulldown", "lat pull down"] },
  { id: "pull_up", name: "Pull-Up", coarseGroup: "back", equipment: ["pull-up bar", "bodyweight"], movement: "compound", aliases: ["pull up", "pullup"] },
  { id: "chin_up", name: "Chin-Up", coarseGroup: "back", equipment: ["pull-up bar", "bodyweight"], movement: "compound", aliases: ["chin up", "chinup"] },
  { id: "t_bar_row", name: "T-Bar Row", coarseGroup: "back", equipment: ["barbell", "machine"], movement: "compound", aliases: ["t bar row", "landmine row"] },
  { id: "face_pull", name: "Face Pull", coarseGroup: "back", equipment: ["cable"], movement: "isolation", aliases: ["face pulls"] },

  { id: "overhead_press", name: "Overhead Press", coarseGroup: "shoulders", equipment: ["barbell"], movement: "compound", aliases: ["ohp", "military press", "strict press"] },
  { id: "db_shoulder_press", name: "Dumbbell Shoulder Press", coarseGroup: "shoulders", equipment: ["dumbbell"], movement: "compound", aliases: ["dumbbell press", "seated dumbbell press"] },
  { id: "arnold_press", name: "Arnold Press", coarseGroup: "shoulders", equipment: ["dumbbell"], movement: "compound" },
  { id: "lateral_raise", name: "Lateral Raise", coarseGroup: "shoulders", equipment: ["dumbbell"], movement: "isolation", aliases: ["lateral raises", "side raise"] },
  { id: "front_raise", name: "Front Raise", coarseGroup: "shoulders", equipment: ["dumbbell"], movement: "isolation", aliases: ["front raises"] },
  { id: "rear_delt_fly", name: "Rear Delt Fly", coarseGroup: "shoulders", equipment: ["dumbbell"], movement: "isolation", aliases: ["reverse fly", "rear delt raise"] },
  { id: "cable_lateral_raise", name: "Cable Lateral Raise", coarseGroup: "shoulders", equipment: ["cable"], movement: "isolation", aliases: ["cable side raise"] },
  { id: "machine_shoulder_press", name: "Machine Shoulder Press", coarseGroup: "shoulders", equipment: ["machine"], movement: "compound", aliases: ["shoulder press machine"] },

  { id: "barbell_curl", name: "Barbell Curl", coarseGroup: "arms", equipment: ["barbell"], movement: "isolation", aliases: ["bicep curl", "biceps curl"] },
  { id: "db_curl", name: "Dumbbell Curl", coarseGroup: "arms", equipment: ["dumbbell"], movement: "isolation", aliases: ["dumbbell bicep curl"] },
  { id: "hammer_curl", name: "Hammer Curl", coarseGroup: "arms", equipment: ["dumbbell"], movement: "isolation", aliases: ["hammer curls"] },
  { id: "preacher_curl", name: "Preacher Curl", coarseGroup: "arms", equipment: ["barbell", "machine"], movement: "isolation" },
  { id: "cable_curl", name: "Cable Curl", coarseGroup: "arms", equipment: ["cable"], movement: "isolation", aliases: ["cable bicep curl"] },
  { id: "tricep_pushdown", name: "Tricep Pushdown", coarseGroup: "arms", equipment: ["cable"], movement: "isolation", aliases: ["triceps pushdown", "cable pushdown", "rope pushdown"] },
  { id: "overhead_tricep_extension", name: "Overhead Tricep Extension", coarseGroup: "arms", equipment: ["dumbbell", "cable"], movement: "isolation", aliases: ["overhead triceps extension", "tricep extension"] },
  { id: "skull_crusher", name: "Skull Crusher", coarseGroup: "arms", equipment: ["ez bar", "barbell"], movement: "isolation", aliases: ["skull crushers", "lying tricep extension"] },
  { id: "tricep_dip", name: "Tricep Dip", coarseGroup: "arms", equipment: ["dip station", "bodyweight"], movement: "compound", aliases: ["tricep dips", "bench dip"] },
  { id: "close_grip_bench", name: "Close-Grip Bench Press", coarseGroup: "arms", equipment: ["barbell", "bench"], movement: "compound", aliases: ["close grip bench press"] },

  { id: "back_squat", name: "Barbell Back Squat", coarseGroup: "legs", equipment: ["barbell"], movement: "compound", aliases: ["squat", "barbell squat", "back squat"] },
  { id: "front_squat", name: "Front Squat", coarseGroup: "legs", equipment: ["barbell"], movement: "compound", aliases: ["front squats"] },
  { id: "leg_press", name: "Leg Press", coarseGroup: "legs", equipment: ["machine"], movement: "compound", aliases: ["leg press machine"] },
  { id: "hack_squat", name: "Hack Squat", coarseGroup: "legs", equipment: ["machine"], movement: "compound", aliases: ["hack squats"] },
  { id: "goblet_squat", name: "Goblet Squat", coarseGroup: "legs", equipment: ["dumbbell", "kettlebell"], movement: "compound", aliases: ["goblet squats"] },
  { id: "bulgarian_split_squat", name: "Bulgarian Split Squat", coarseGroup: "legs", equipment: ["dumbbell", "bodyweight"], movement: "compound", aliases: ["split squat", "bulgarian split squats"] },
  { id: "walking_lunge", name: "Walking Lunge", coarseGroup: "legs", equipment: ["dumbbell", "bodyweight"], movement: "compound", aliases: ["lunge", "lunges"] },
  { id: "leg_extension", name: "Leg Extension", coarseGroup: "legs", equipment: ["machine"], movement: "isolation", aliases: ["leg extensions", "quad extension"] },
  { id: "leg_curl", name: "Leg Curl", coarseGroup: "legs", equipment: ["machine"], movement: "isolation", aliases: ["hamstring curl", "lying leg curl"] },
  { id: "hip_thrust", name: "Hip Thrust", coarseGroup: "legs", equipment: ["barbell", "bench"], movement: "compound", aliases: ["hip thrusts", "glute bridge"] },
  { id: "calf_raise", name: "Calf Raise", coarseGroup: "legs", equipment: ["machine", "bodyweight"], movement: "isolation", aliases: ["calf raises", "standing calf raise"] },

  { id: "plank", name: "Plank", coarseGroup: "core", equipment: ["bodyweight"], movement: "isolation", aliases: ["planks"] },
  { id: "hanging_leg_raise", name: "Hanging Leg Raise", coarseGroup: "core", equipment: ["pull-up bar", "bodyweight"], movement: "isolation", aliases: ["hanging leg raises", "leg raise"] },
  { id: "cable_crunch", name: "Cable Crunch", coarseGroup: "core", equipment: ["cable"], movement: "isolation", aliases: ["kneeling cable crunch"] },
  { id: "crunch", name: "Crunch", coarseGroup: "core", equipment: ["bodyweight"], movement: "isolation", aliases: ["crunches", "sit up"] },
  { id: "russian_twist", name: "Russian Twist", coarseGroup: "core", equipment: ["bodyweight", "dumbbell"], movement: "isolation", aliases: ["russian twists"] },

  { id: "treadmill_run", name: "Treadmill Run", coarseGroup: "cardio", equipment: ["machine"], movement: "compound", aliases: ["treadmill", "running", "jogging"] },
  { id: "stationary_bike", name: "Stationary Bike", coarseGroup: "cardio", equipment: ["machine"], movement: "compound", aliases: ["cycling", "bike", "spin bike"] },
  { id: "rowing_machine", name: "Rowing Machine", coarseGroup: "cardio", equipment: ["machine"], movement: "compound", aliases: ["rower", "rowing", "erg"] },
  { id: "elliptical", name: "Elliptical", coarseGroup: "cardio", equipment: ["machine"], movement: "compound", aliases: ["cross trainer"] },
  { id: "stair_climber", name: "Stair Climber", coarseGroup: "cardio", equipment: ["machine"], movement: "compound", aliases: ["stairmaster", "stairs"] },
  { id: "jump_rope", name: "Jump Rope", coarseGroup: "cardio", equipment: ["bodyweight"], movement: "compound", aliases: ["skipping", "rope"] },
  { id: "incline_walk", name: "Incline Treadmill Walk", coarseGroup: "cardio", equipment: ["machine"], movement: "compound", aliases: ["incline walk", "12 incline walk"] },
];

const CARDIO_KEYWORDS = [
  "cardio",
  "running",
  "treadmill",
  "bike",
  "cycling",
  "rowing",
  "rower",
  "elliptical",
  "stair",
  "skipping",
  "sprint",
  "jogging",
  "hiit",
  "interval",
  "conditioning",
];

const WORKOUT_TYPE_HINTS: Record<string, CoarseMuscleGroup[]> = {
  hypertrophy: ["chest", "back", "shoulders", "arms", "legs"],
  strength: ["chest", "back", "shoulders", "arms", "legs"],
  cardio: ["cardio"],
  hiit: ["cardio", "legs"],
  mixed: ["chest", "back", "shoulders", "arms", "legs", "core"],
  mobility: ["core"],
  flexibility: ["core"],
};

function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeEquipment(value: string): string {
  const norm = normalizeName(value);
  const aliases: Record<string, string> = {
    db: "dumbbell",
    dbs: "dumbbell",
    dumbbells: "dumbbell",
    bb: "barbell",
    barbells: "barbell",
    cables: "cable",
    machines: "machine",
    bands: "resistance band",
    band: "resistance band",
    "body weight": "bodyweight",
    none: "bodyweight",
  };
  return aliases[norm] ?? norm;
}

function isCardioExerciseName(name: string): boolean {
  const norm = normalizeName(name);
  return CARDIO_KEYWORDS.some((kw) => norm.includes(kw));
}

function buildLookupIndex(): Map<string, CatalogExercise> {
  const index = new Map<string, CatalogExercise>();
  for (const entry of CATALOG) {
    index.set(normalizeName(entry.name), entry);
    for (const alias of entry.aliases ?? []) {
      index.set(normalizeName(alias), entry);
    }
  }
  return index;
}

const LOOKUP = buildLookupIndex();

export function matchCatalogExercise(name: string): CatalogExercise | null {
  const norm = normalizeName(name);
  if (!norm) return null;

  const direct = LOOKUP.get(norm);
  if (direct) return direct;

  const analytics = normalizeExerciseForAnalytics(name);
  const canonicalNorm = normalizeName(analytics.canonicalName);
  const canonical = LOOKUP.get(canonicalNorm);
  if (canonical) return canonical;

  let best: { entry: CatalogExercise; score: number } | null = null;
  for (const entry of CATALOG) {
    const candidates = [entry.name, ...(entry.aliases ?? [])];
    for (const candidate of candidates) {
      const candidateNorm = normalizeName(candidate);
      if (!candidateNorm) continue;
      const overlap =
        candidateNorm.includes(norm) ||
        norm.includes(candidateNorm) ||
        tokenOverlap(norm, candidateNorm) >= 0.55;
      if (!overlap) continue;
      const score = tokenOverlap(norm, candidateNorm);
      if (!best || score > best.score) {
        best = { entry, score };
      }
    }
  }
  return best && best.score >= 0.45 ? best.entry : null;
}

function tokenOverlap(a: string, b: string): number {
  const aTokens = new Set(a.split(" ").filter(Boolean));
  const bTokens = new Set(b.split(" ").filter(Boolean));
  if (!aTokens.size || !bTokens.size) return 0;
  let shared = 0;
  for (const token of aTokens) {
    if (bTokens.has(token)) shared += 1;
  }
  return shared / Math.max(aTokens.size, bTokens.size);
}

function inferCoarseGroup(name: string, matched: CatalogExercise | null): CoarseMuscleGroup {
  if (matched) return matched.coarseGroup;
  if (isCardioExerciseName(name)) return "cardio";
  const analytics = normalizeExerciseForAnalytics(name);
  return STR_GROUP_TO_COARSE[analytics.primaryMuscleGroup] ?? "chest";
}

function equipmentOverlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const setB = new Set(b.map(normalizeEquipment));
  let shared = 0;
  for (const item of a) {
    if (setB.has(normalizeEquipment(item))) shared += 1;
  }
  return shared / Math.max(a.length, b.length);
}

function formatEquipmentLabel(equipment: string[]): string {
  if (!equipment.length) return "Any equipment";
  return equipment
    .slice(0, 2)
    .map((item) => item.replace(/\b\w/g, (c) => c.toUpperCase()))
    .join(" · ");
}

function buildReason(
  candidate: CatalogExercise,
  source: CatalogExercise | null,
  coarseGroup: CoarseMuscleGroup,
): string {
  const parts: string[] = [];
  if (source?.movement === candidate.movement) {
    parts.push(candidate.movement === "compound" ? "Compound swap" : "Isolation swap");
  } else {
    parts.push(
      candidate.movement === "compound" ? "Heavier compound option" : "Joint-friendly option",
    );
  }
  parts.push(formatEquipmentLabel(candidate.equipment));
  if (coarseGroup === "cardio") {
    return "Cardio alternative · " + parts.join(" · ");
  }
  const groupLabel = coarseGroup.charAt(0).toUpperCase() + coarseGroup.slice(1);
  return `${groupLabel} focus · ${parts.join(" · ")}`;
}

function isExcluded(name: string, excludeNames: string[] | undefined): boolean {
  const norm = normalizeName(name);
  return (excludeNames ?? []).some((item) => normalizeName(item) === norm);
}

export function getExerciseSwapRecommendations(
  exerciseName: string,
  context: SwapContext = {},
): SwapRecommendation[] {
  const matched = matchCatalogExercise(exerciseName);
  const coarseGroup = inferCoarseGroup(exerciseName, matched);
  const workoutType = (context.workoutType ?? "").toLowerCase();
  const planEquipment = (context.equipment ?? []).map(normalizeEquipment);
  const planGroups = (context.muscleGroups ?? []).map((g) => g.toLowerCase());
  const typeHints = WORKOUT_TYPE_HINTS[workoutType] ?? null;

  const candidates = CATALOG.filter((entry) => {
    if (normalizeName(entry.name) === normalizeName(exerciseName)) return false;
    if (isExcluded(entry.name, context.excludeNames)) return false;

    if (coarseGroup === "cardio") {
      return entry.coarseGroup === "cardio";
    }

    if (entry.coarseGroup !== coarseGroup) return false;

    if (planGroups.length > 0 && !planGroups.includes(entry.coarseGroup)) {
      return false;
    }

    if (typeHints && !typeHints.includes(entry.coarseGroup)) {
      return false;
    }

    return true;
  });

  const scored = candidates.map((candidate) => {
    let score = 0;
    if (matched) {
      if (candidate.movement === matched.movement) score += 3;
      score += equipmentOverlap(candidate.equipment, matched.equipment) * 2;
      if (candidate.id !== matched.id) score += 0.5;
    }
    if (planEquipment.length > 0) {
      score += equipmentOverlap(candidate.equipment, planEquipment) * 2.5;
    }
    if (workoutType === "strength" && candidate.movement === "compound") score += 1;
    if (workoutType === "hypertrophy" && candidate.movement === "isolation") score += 0.5;
    if (workoutType === "cardio" && candidate.coarseGroup === "cardio") score += 2;

    return {
      name: candidate.name,
      reason: buildReason(candidate, matched, coarseGroup),
      score,
    };
  });

  scored.sort((left, right) => right.score - left.score || left.name.localeCompare(right.name));

  const top = scored.slice(0, 6);

  if (top.length >= 3) {
    return top;
  }

  // Fallback: suggest same muscle group from analytics when catalog match was weak.
  if (!matched && coarseGroup !== "cardio") {
    const fallback = CATALOG.filter(
      (entry) =>
        entry.coarseGroup === coarseGroup &&
        !isExcluded(entry.name, context.excludeNames) &&
        normalizeName(entry.name) !== normalizeName(exerciseName),
    )
      .slice(0, 6 - top.length)
      .map((entry) => ({
        name: entry.name,
        reason: buildReason(entry, null, coarseGroup),
        score: 0,
      }));
    return [...top, ...fallback].slice(0, 6);
  }

  return top;
}

export function searchCatalogExercises(
  query: string,
  context: SwapContext = {},
): SwapRecommendation[] {
  const norm = normalizeName(query);
  if (!norm) return [];

  return CATALOG.filter((entry) => {
    if (isExcluded(entry.name, context.excludeNames)) return false;
    const haystack = normalizeName(
      [entry.name, ...(entry.aliases ?? [])].join(" "),
    );
    return haystack.includes(norm) || tokenOverlap(norm, haystack) >= 0.5;
  })
    .slice(0, 8)
    .map((entry) => ({
      name: entry.name,
      reason: `${entry.coarseGroup.charAt(0).toUpperCase()}${entry.coarseGroup.slice(1)} · ${formatEquipmentLabel(entry.equipment)}`,
      score: tokenOverlap(norm, normalizeName(entry.name)),
    }));
}

export type PickerMuscleFilter = CoarseMuscleGroup | "all";

export const PICKER_MUSCLE_FILTERS: readonly PickerMuscleFilter[] = [
  "all",
  "chest",
  "back",
  "shoulders",
  "arms",
  "legs",
  "core",
  "cardio",
] as const;

export const PICKER_MUSCLE_LABELS: Record<PickerMuscleFilter, string> = {
  all: "All",
  chest: "Chest",
  back: "Back",
  shoulders: "Shoulders",
  arms: "Arms",
  legs: "Legs",
  core: "Core",
  cardio: "Cardio",
};

export function getCatalogExerciseDefaults(entry: CatalogExercise): {
  sets: number;
  reps: number | null;
  durationSec: number | null;
  restSec: number;
} {
  if (entry.coarseGroup === "cardio") {
    return {
      sets: entry.defaultSets ?? 1,
      reps: null,
      durationSec: entry.defaultDurationSec ?? 1200,
      restSec: entry.defaultRestSec ?? 60,
    };
  }

  const compound = entry.movement === "compound";
  return {
    sets: entry.defaultSets ?? (compound ? 4 : 3),
    reps: entry.defaultReps ?? (compound ? 8 : 12),
    durationSec: null,
    restSec: entry.defaultRestSec ?? (compound ? 120 : 90),
  };
}

export function catalogExerciseToWorkoutExercise(
  entry: CatalogExercise,
  options?: {
    workingSets?: number;
    workingReps?: number;
  },
): WorkoutExercise {
  const defaults = getCatalogExerciseDefaults(entry);
  const sets = options?.workingSets ?? defaults.sets;

  return {
    name: entry.name,
    sets,
    reps: defaults.durationSec != null ? null : (options?.workingReps ?? defaults.reps),
    duration_sec: defaults.durationSec,
    rest_sec: defaults.restSec,
    notes: null,
  };
}

export function browseCatalogExercises(options: {
  muscleGroup?: PickerMuscleFilter;
  query?: string;
  excludeNames?: string[];
  limit?: number;
}): CatalogExercise[] {
  const limit = options.limit ?? 80;
  const norm = normalizeName(options.query ?? "");
  const muscleGroup = options.muscleGroup ?? "all";

  let results = CATALOG.filter(
    (entry) => !isExcluded(entry.name, options.excludeNames),
  );

  if (muscleGroup !== "all") {
    results = results.filter((entry) => entry.coarseGroup === muscleGroup);
  }

  if (norm) {
    results = results
      .map((entry) => {
        const haystack = normalizeName(
          [entry.name, ...(entry.aliases ?? [])].join(" "),
        );
        const score = Math.max(
          haystack.includes(norm) ? 1 : 0,
          tokenOverlap(norm, haystack),
        );
        return { entry, score };
      })
      .filter((item) => item.score >= 0.45)
      .sort(
        (left, right) =>
          right.score - left.score || left.entry.name.localeCompare(right.entry.name),
      )
      .map((item) => item.entry);
  } else {
    results = [...results].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }

  return results.slice(0, limit);
}
