import { normalizeExerciseForAnalytics } from "./strengthAnalytics";
import { GENERATED_EXERCISE_CATALOG } from "./exerciseCatalog.generated";
import type { MuscleGroup, WorkoutExercise } from "../types";
import type { LocalCustomExerciseRecord } from "./localCustomExercises";

export type CoarseMuscleGroup =
  | "chest"
  | "back"
  | "shoulders"
  | "arms"
  | "legs"
  | "core"
  | "cardio";

export type PickerMuscleGroup =
  | "chest"
  | "back"
  | "triceps"
  | "biceps"
  | "shoulders"
  | "core"
  | "lower_back"
  | "quads"
  | "hamstrings"
  | "calves"
  | "glutes"
  | "adductors"
  | "abductors";

export interface CatalogExercise {
  id: string;
  name: string;
  pickerGroup: PickerMuscleGroup | "cardio";
  coarseGroup: CoarseMuscleGroup;
  equipment: string[];
  movement: "compound" | "isolation";
  movementPattern?: string | null;
  primaryMuscleGroup?: string | null;
  aliases?: string[];
  defaultSets?: number;
  defaultReps?: number;
  defaultRestSec?: number;
  defaultDurationSec?: number;
  isCustom?: boolean;
  /** ISO timestamp for device-local custom exercises (sorting only). */
  customCreatedAt?: string;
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
const CATALOG: CatalogExercise[] = GENERATED_EXERCISE_CATALOG.map((entry) => ({
  ...entry,
  equipment: [...entry.equipment],
  aliases: entry.aliases ? [...entry.aliases] : undefined,
}));

const CATALOG_BY_ID = new Map(CATALOG.map((entry) => [entry.id, entry]));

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

/** Read-only canonical catalog access for rule-based workout generation. */
export function getCatalogExercises(): readonly CatalogExercise[] {
  return CATALOG;
}

export function getCatalogExerciseById(id: string): CatalogExercise | null {
  return CATALOG_BY_ID.get(id.trim()) ?? null;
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

function entryFitsAvailableEquipment(
  entry: CatalogExercise,
  available: readonly string[],
): boolean {
  const availableSet = new Set(available.map(normalizeEquipment));
  const required = entry.equipment.map(normalizeEquipment);
  if (required.length === 0) {
    return true;
  }
  return required.every(
    (token) => token === "bodyweight" || availableSet.has(token),
  );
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

    if (planEquipment.length > 0 && !entryFitsAvailableEquipment(entry, planEquipment)) {
      return false;
    }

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
        normalizeName(entry.name) !== normalizeName(exerciseName) &&
        (planEquipment.length === 0 ||
          entryFitsAvailableEquipment(entry, planEquipment)),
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

  return CATALOG.map((entry) => {
    if (isExcluded(entry.name, context.excludeNames)) {
      return null;
    }
    const haystack = normalizeName(
      [entry.name, ...(entry.aliases ?? [])].join(" "),
    );
    const score = Math.max(
      haystack.includes(norm) ? 1 : 0,
      tokenOverlap(norm, haystack),
      // Prefer exact / prefix name hits over loose alias overlap.
      normalizeName(entry.name).startsWith(norm) ? 0.95 : 0,
    );
    if (score < 0.45) return null;
    return {
      name: entry.name,
      reason: `${entry.coarseGroup.charAt(0).toUpperCase()}${entry.coarseGroup.slice(1)} · ${formatEquipmentLabel(entry.equipment)}`,
      score,
    } satisfies SwapRecommendation;
  })
    .filter((item): item is SwapRecommendation => item != null)
    .sort(
      (left, right) =>
        right.score - left.score || left.name.localeCompare(right.name),
    )
    .slice(0, 12);
}

export type PickerMuscleFilter = PickerMuscleGroup | "all";

export const PICKER_MUSCLE_FILTERS: readonly PickerMuscleFilter[] = [
  "all",
  "chest",
  "back",
  "shoulders",
  "biceps",
  "triceps",
  "core",
  "lower_back",
  "quads",
  "hamstrings",
  "glutes",
  "adductors",
  "abductors",
  "calves",
] as const;

export const PICKER_MUSCLE_GROUPS: readonly PickerMuscleGroup[] =
  PICKER_MUSCLE_FILTERS.filter(
    (group): group is PickerMuscleGroup => group !== "all",
  );

export const PICKER_MUSCLE_LABELS: Record<PickerMuscleFilter | "cardio", string> = {
  all: "All",
  chest: "Chest",
  back: "Back",
  shoulders: "Shoulders",
  biceps: "Biceps",
  triceps: "Triceps",
  core: "Core",
  lower_back: "Lower Back",
  quads: "Quads",
  hamstrings: "Hamstrings",
  glutes: "Glutes",
  adductors: "Adductors",
  abductors: "Abductors",
  calves: "Calves",
  cardio: "Cardio",
};

const VALID_PICKER_GROUPS = new Set<PickerMuscleGroup>(
  PICKER_MUSCLE_FILTERS.filter(
    (group): group is PickerMuscleGroup => group !== "all",
  ),
);

export function coarseGroupForPicker(
  pickerGroup: PickerMuscleGroup | "cardio",
): CoarseMuscleGroup {
  if (pickerGroup === "biceps" || pickerGroup === "triceps") {
    return "arms";
  }
  if (pickerGroup === "lower_back") {
    return "back";
  }
  if (
    pickerGroup === "quads" ||
    pickerGroup === "hamstrings" ||
    pickerGroup === "calves" ||
    pickerGroup === "glutes" ||
    pickerGroup === "adductors" ||
    pickerGroup === "abductors"
  ) {
    return "legs";
  }
  if (pickerGroup === "cardio") {
    return "cardio";
  }
  return pickerGroup;
}

function compareCustomExerciseOrder(
  left: CatalogExercise,
  right: CatalogExercise,
): number {
  const leftTime = left.customCreatedAt ?? "";
  const rightTime = right.customCreatedAt ?? "";
  if (leftTime !== rightTime) {
    return leftTime.localeCompare(rightTime);
  }
  return left.name.localeCompare(right.name);
}

export function customExerciseToCatalogEntry(
  record: Pick<
    LocalCustomExerciseRecord,
    "id" | "name" | "muscle_group" | "created_at"
  >,
): CatalogExercise {
  const pickerGroup =
    record.muscle_group &&
    VALID_PICKER_GROUPS.has(record.muscle_group as PickerMuscleGroup)
      ? (record.muscle_group as PickerMuscleGroup)
      : "core";

  return {
    id: `custom:${record.id}`,
    name: record.name,
    pickerGroup,
    coarseGroup: coarseGroupForPicker(pickerGroup),
    equipment: [],
    movement: "isolation",
    movementPattern: null,
    primaryMuscleGroup: null,
    aliases: [],
    isCustom: true,
    customCreatedAt: record.created_at,
  };
}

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
    is_custom: entry.isCustom ? true : undefined,
    custom_muscle_group: entry.isCustom ? entry.pickerGroup : undefined,
  };
}

export function browseCatalogExercises(options: {
  muscleGroup?: PickerMuscleFilter;
  query?: string;
  excludeNames?: string[];
  limit?: number;
  customExercises?: Pick<
    LocalCustomExerciseRecord,
    "id" | "name" | "muscle_group" | "created_at"
  >[];
}): CatalogExercise[] {
  const limit = options.limit ?? CATALOG.length + (options.customExercises?.length ?? 0);
  const norm = normalizeName(options.query ?? "");
  const muscleGroup = options.muscleGroup ?? "all";
  const customEntries = (options.customExercises ?? []).map(customExerciseToCatalogEntry);

  let results = [...customEntries, ...CATALOG].filter(
    (entry) => !isExcluded(entry.name, options.excludeNames),
  );

  if (muscleGroup !== "all") {
    results = results.filter((entry) => entry.pickerGroup === muscleGroup);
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
      .sort((left, right) => {
        if (left.entry.isCustom !== right.entry.isCustom) {
          return left.entry.isCustom ? 1 : -1;
        }
        if (left.entry.isCustom && right.entry.isCustom) {
          const customOrder = compareCustomExerciseOrder(left.entry, right.entry);
          if (customOrder !== 0) {
            return customOrder;
          }
        }
        return (
          right.score - left.score ||
          left.entry.name.localeCompare(right.entry.name)
        );
      })
      .map((item) => item.entry);
  } else {
    results = [...results].sort((left, right) => {
      if (left.isCustom !== right.isCustom) {
        return left.isCustom ? 1 : -1;
      }
      if (left.isCustom && right.isCustom) {
        return compareCustomExerciseOrder(left, right);
      }
      return left.name.localeCompare(right.name);
    });
  }

  return results.slice(0, limit);
}
