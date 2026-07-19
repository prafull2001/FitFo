import { matchCatalogExercise } from "./exerciseSubstitutions";
import { kgToLbs, lbsToKg } from "./measurementUnits";
import type {
  ActiveExercisePreview,
  ActiveSetPreview,
  LiftLatestSetSnapshot,
} from "../types";

export type WeightUnit = "lb" | "kg";
export type SuggestedSetCategory =
  | "strength"
  | "compound"
  | "hypertrophy"
  | "isolation";

export interface SuggestedNextSet {
  weight: number | null;
  reps: number | null;
  unit: WeightUnit;
  source: "current_workout" | "history" | "planned";
  weightText: string | null;
  repsText: string | null;
  helperText: string | null;
}

export interface GetSuggestedNextSetInput {
  exerciseName: string;
  exerciseCategory?: SuggestedSetCategory | null;
  lastWeight?: number | null;
  lastReps?: number | null;
  unit: WeightUnit;
  equipmentType?: string | null;
  plannedWeight?: number | null;
  plannedReps?: number | null;
  source?: SuggestedNextSet["source"];
}

interface ResolveSuggestedNextSetInput {
  exercise: ActiveExercisePreview;
  setIndex: number;
  displayUnit: WeightUnit;
  workoutType?: string | null;
  historicalSet?: LiftLatestSetSnapshot | null;
}

const REP_RANGES: Record<SuggestedSetCategory, { min: number; max: number }> = {
  strength: { min: 4, max: 6 },
  compound: { min: 6, max: 8 },
  hypertrophy: { min: 8, max: 12 },
  isolation: { min: 10, max: 15 },
};

const LOWER_BODY_TERMS = [
  "squat",
  "deadlift",
  "leg press",
  "hack squat",
  "lunge",
  "hip thrust",
  "rdl",
  "romanian",
];

function finitePositive(value: unknown): number | null {
  const numeric =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function finiteNonNegativeInteger(value: unknown): number | null {
  const numeric =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(numeric) && numeric >= 0
    ? Math.max(0, Math.round(numeric))
    : null;
}

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isLowerBodyExercise(exerciseName: string): boolean {
  const catalogMatch = matchCatalogExercise(exerciseName);
  if (catalogMatch?.coarseGroup === "legs") {
    return true;
  }
  const normalized = normalizeText(exerciseName);
  return LOWER_BODY_TERMS.some((term) => normalized.includes(term));
}

function isHeavyLowerBodyLift(exerciseName: string, weight: number, unit: WeightUnit) {
  const weightLbs = unit === "kg" ? kgToLbs(weight) : weight;
  return isLowerBodyExercise(exerciseName) && weightLbs >= 225;
}

function resolveIncrement(input: {
  exerciseName: string;
  unit: WeightUnit;
  weight: number;
  equipmentType?: string | null;
}) {
  if (input.unit === "kg") {
    return isHeavyLowerBodyLift(input.exerciseName, input.weight, input.unit) ? 5 : 2.5;
  }

  return isHeavyLowerBodyLift(input.exerciseName, input.weight, input.unit) ? 10 : 5;
}

function roundToIncrement(value: number, increment: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.max(increment, Math.round(value / increment) * increment);
}

function nextLoadableWeight(value: number, increment: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return increment;
  }
  return Math.max(increment, Math.ceil((value + 0.0001) / increment) * increment);
}

function formatLoad(value: number | null): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  const rounded = Number(value.toFixed(2));
  return Number.isInteger(rounded)
    ? String(rounded)
    : String(Number(rounded.toFixed(1)));
}

function formatReps(value: number | null): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return null;
  }
  return String(Math.round(value));
}

function withDisplayText(
  suggestion: Omit<SuggestedNextSet, "weightText" | "repsText" | "helperText">,
): SuggestedNextSet {
  const weightText = formatLoad(suggestion.weight);
  const repsText = formatReps(suggestion.reps);
  const helperText =
    weightText && repsText
      ? `Suggested: ${weightText} ${suggestion.unit} × ${repsText}`
      : null;
  return {
    ...suggestion,
    weightText,
    repsText,
    helperText,
  };
}

export function inferSuggestedSetCategory(input: {
  exerciseName: string;
  workoutType?: string | null;
  targetReps?: number | null;
}): SuggestedSetCategory {
  const targetReps = finiteNonNegativeInteger(input.targetReps);
  if (targetReps != null && targetReps <= REP_RANGES.strength.max) {
    return "strength";
  }

  const catalogMatch = matchCatalogExercise(input.exerciseName);
  if (catalogMatch?.movement === "isolation") {
    return "isolation";
  }

  const workoutType = normalizeText(input.workoutType);
  if (workoutType.includes("strength")) {
    return "strength";
  }
  if (workoutType.includes("hypertrophy") || workoutType.includes("muscle")) {
    return "hypertrophy";
  }

  if (catalogMatch?.movement === "compound") {
    return "compound";
  }

  return "hypertrophy";
}

export function hasMeaningfulSuggestedNextSet(
  suggestion: SuggestedNextSet | null | undefined,
): boolean {
  if (!suggestion) return false;
  return finitePositive(suggestion.weight) != null;
}

/** Compact weight × reps line for rest overlay / previews. */
export function formatSuggestedNextSetPreview(
  suggestion: SuggestedNextSet | null | undefined,
): string | null {
  if (!hasMeaningfulSuggestedNextSet(suggestion) || !suggestion) {
    return null;
  }
  const { weightText, repsText, unit } = suggestion;
  if (weightText && repsText) {
    return `${weightText} ${unit} × ${repsText}`;
  }
  if (weightText) {
    return `${weightText} ${unit}`;
  }
  return suggestion.helperText;
}

export function getSuggestedNextSet({
  exerciseName,
  exerciseCategory,
  lastWeight,
  lastReps,
  unit,
  equipmentType,
  plannedWeight,
  plannedReps,
  source = "history",
}: GetSuggestedNextSetInput): SuggestedNextSet | null {
  const weight = finitePositive(lastWeight);
  const reps = finiteNonNegativeInteger(lastReps);

  if (weight != null && reps != null && reps > 0) {
    const currentIncrement = resolveIncrement({
      exerciseName,
      unit,
      weight,
      equipmentType,
    });
    const loadableWeight = roundToIncrement(weight, currentIncrement);

    if (reps <= 5) {
      const estimatedOneRepMax = (loadableWeight * 36) / (37 - reps);
      const nextReps = Math.max(1, reps - 1);
      const rawNextWeight = (estimatedOneRepMax * (37 - nextReps)) / 36;
      const increment = resolveIncrement({
        exerciseName,
        unit,
        weight: rawNextWeight,
        equipmentType,
      });
      return withDisplayText({
        weight: roundToIncrement(rawNextWeight, increment),
        reps: nextReps,
        unit,
        source,
      });
    }

    const category = exerciseCategory ?? inferSuggestedSetCategory({ exerciseName });
    const range = REP_RANGES[category];
    if (reps < range.min) {
      return withDisplayText({
        weight: loadableWeight,
        reps: range.min,
        unit,
        source,
      });
    }
    if (reps < range.max) {
      return withDisplayText({
        weight: loadableWeight,
        reps: reps + 1,
        unit,
        source,
      });
    }

    const increment = resolveIncrement({
      exerciseName,
      unit,
      weight,
      equipmentType,
    });
    return withDisplayText({
      weight: nextLoadableWeight(weight, increment),
      reps: range.min,
      unit,
      source,
    });
  }

  const fallbackWeight = finitePositive(plannedWeight);
  const fallbackReps = finiteNonNegativeInteger(plannedReps);
  if (fallbackWeight == null && fallbackReps == null) {
    return null;
  }
  const fallbackLoadableWeight =
    fallbackWeight != null
      ? roundToIncrement(
          fallbackWeight,
          resolveIncrement({
            exerciseName,
            unit,
            weight: fallbackWeight,
            equipmentType,
          }),
        )
      : null;
  return withDisplayText({
    weight: fallbackLoadableWeight,
    reps: fallbackReps,
    unit,
    source: "planned",
  });
}

function convertWeight(value: number, from: WeightUnit, to: WeightUnit): number {
  if (from === to) {
    return value;
  }
  return from === "kg" ? kgToLbs(value) : lbsToKg(value);
}

function findPreviousCompletedSet(
  exercise: ActiveExercisePreview,
  beforeSetIndex: number,
  displayUnit: WeightUnit,
): { weight: number; reps: number } | null {
  for (let idx = Math.min(beforeSetIndex - 1, exercise.sets.length - 1); idx >= 0; idx -= 1) {
    const set = exercise.sets[idx];
    if (!set || !set.completed || set.skipped) {
      continue;
    }
    const weight = finitePositive(set.loggedWeight);
    const reps = finiteNonNegativeInteger(set.loggedReps);
    if (weight == null || reps == null || reps <= 0) {
      continue;
    }
    return {
      weight: convertWeight(weight, set.weightUnit ?? "lb", displayUnit),
      reps,
    };
  }
  return null;
}

export function selectHistoricalSetSnapshot(
  snapshots: Iterable<LiftLatestSetSnapshot> | null | undefined,
  setPositionOneBased?: number,
): LiftLatestSetSnapshot | null {
  const rows = Array.from(snapshots ?? []).filter(
    (row) => finitePositive(row.weight_lbs) != null && finiteNonNegativeInteger(row.reps) != null,
  );
  if (rows.length === 0) {
    return null;
  }

  const sorted = rows.slice().sort((left, right) => {
    const rightTime = new Date(right.recorded_at).getTime();
    const leftTime = new Date(left.recorded_at).getTime();
    return rightTime - leftTime;
  });
  const newest = sorted[0] ?? null;
  if (!newest) return null;

  const newestTime = new Date(newest.recorded_at).getTime();
  const exactNewest = sorted.find(
    (row) =>
      row.set_position === setPositionOneBased &&
      new Date(row.recorded_at).getTime() === newestTime,
  );
  return exactNewest ?? newest;
}

export function resolveSuggestedNextSetForWorkoutSet({
  exercise,
  setIndex,
  displayUnit,
  workoutType,
  historicalSet,
}: ResolveSuggestedNextSetInput): SuggestedNextSet | null {
  const currentWorkoutSet = findPreviousCompletedSet(exercise, setIndex, displayUnit);
  const plannedReps = exercise.sets[setIndex]?.targetReps ?? null;
  const category = inferSuggestedSetCategory({
    exerciseName: exercise.name,
    workoutType,
    targetReps: plannedReps,
  });
  const catalogMatch = matchCatalogExercise(exercise.name);
  const equipmentType = catalogMatch?.equipment[0] ?? null;

  if (currentWorkoutSet) {
    return getSuggestedNextSet({
      exerciseName: exercise.name,
      exerciseCategory: category,
      equipmentType,
      lastWeight: currentWorkoutSet.weight,
      lastReps: currentWorkoutSet.reps,
      unit: displayUnit,
      plannedReps,
      source: "current_workout",
    });
  }

  const historicalWeightLbs = finitePositive(historicalSet?.weight_lbs);
  const historicalReps = finiteNonNegativeInteger(historicalSet?.reps);
  if (historicalWeightLbs != null && historicalReps != null && historicalReps > 0) {
    return getSuggestedNextSet({
      exerciseName: exercise.name,
      exerciseCategory: category,
      equipmentType,
      lastWeight: convertWeight(historicalWeightLbs, "lb", displayUnit),
      lastReps: historicalReps,
      unit: displayUnit,
      plannedReps,
      source: "history",
    });
  }

  return getSuggestedNextSet({
    exerciseName: exercise.name,
    exerciseCategory: category,
    equipmentType,
    unit: displayUnit,
    plannedReps,
    source: "planned",
  });
}
