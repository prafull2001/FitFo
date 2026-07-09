import { kgToLbs, lbsToKg } from "./measurementUnits";
import type { ActiveExercisePreview, ActiveSetPreview } from "../types";

export type WeightUnit = "lb" | "kg";

export interface WarmUpFormulaStep {
  id: string;
  /** Percentage of target working weight, or 0 for empty bar only. */
  percent: number;
  reps: number;
  /** When true, uses bar weight instead of a percentage. */
  useBar?: boolean;
}

export const DEFAULT_WARMUP_FORMULA: readonly WarmUpFormulaStep[] = [
  { id: "wu-1", percent: 40, reps: 5 },
  { id: "wu-2", percent: 60, reps: 5 },
  { id: "wu-3", percent: 80, reps: 3 },
] as const;

export const BAR_WEIGHT_LB = 45;
export const BAR_WEIGHT_KG = 20;

export interface WarmUpSetResult {
  id: string;
  label: string;
  weight: number;
  reps: number;
  unit: WeightUnit;
  percent: number;
  weightText: string;
  repsText: string;
}

function isHeavyLowerBodyLift(exerciseName: string, weight: number, unit: WeightUnit): boolean {
  const lower = exerciseName.toLowerCase();
  const isLower =
    lower.includes("squat") ||
    lower.includes("deadlift") ||
    lower.includes("leg press") ||
    lower.includes("hip thrust") ||
    lower.includes("rdl");
  const weightLbs = unit === "kg" ? kgToLbs(weight) : weight;
  return isLower && weightLbs >= 225;
}

export function resolveWarmUpIncrement(input: {
  exerciseName: string;
  unit: WeightUnit;
  weight: number;
}): number {
  if (input.unit === "kg") {
    return isHeavyLowerBodyLift(input.exerciseName, input.weight, input.unit) ? 5 : 2.5;
  }
  return isHeavyLowerBodyLift(input.exerciseName, input.weight, input.unit) ? 10 : 5;
}

export function roundWarmUpWeight(value: number, increment: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.max(increment, Math.round(value / increment) * increment);
}

function formatWeight(value: number): string {
  const rounded = Number(value.toFixed(2));
  return Number.isInteger(rounded) ? String(rounded) : String(Number(rounded.toFixed(1)));
}

export function isWeightBasedExercise(exercise: ActiveExercisePreview): boolean {
  return !exercise.sets.some((set) => (set.targetDurationSec ?? 0) > 0);
}

export function isBarbellExercise(exerciseName: string): boolean {
  const lower = exerciseName.toLowerCase();
  if (
    lower.includes("dumbbell") ||
    lower.includes("cable") ||
    lower.includes("machine") ||
    lower.includes("kettlebell") ||
    lower.includes("bodyweight") ||
    lower.includes("push-up") ||
    lower.includes("pushup") ||
    lower.includes("pull-up") ||
    lower.includes("pullup")
  ) {
    return false;
  }
  return (
    lower.includes("barbell") ||
    lower.includes("(bb)") ||
    /\bbb\b/.test(lower) ||
    lower.includes("bench press") ||
    lower.includes("back squat") ||
    lower.includes("front squat") ||
    lower.includes("deadlift") ||
    lower.includes("overhead press") ||
    lower.includes("hip thrust")
  );
}

export function buildWarmUpSets(input: {
  targetWeight: number;
  unit: WeightUnit;
  exerciseName: string;
  formula?: readonly WarmUpFormulaStep[];
  includeBarSet?: boolean;
}): WarmUpSetResult[] {
  const formula = input.formula?.length ? input.formula : DEFAULT_WARMUP_FORMULA;
  const increment = resolveWarmUpIncrement({
    exerciseName: input.exerciseName,
    unit: input.unit,
    weight: input.targetWeight,
  });
  const barWeight = input.unit === "kg" ? BAR_WEIGHT_KG : BAR_WEIGHT_LB;
  const steps: WarmUpFormulaStep[] = [...formula];

  if (
    input.includeBarSet !== false &&
    isBarbellExercise(input.exerciseName) &&
    input.targetWeight > barWeight + increment &&
    !steps.some((step) => step.useBar)
  ) {
    steps.unshift({
      id: "wu-bar",
      percent: 0,
      reps: 10,
      useBar: true,
    });
  }

  return steps
    .map((step, index) => {
      const rawWeight = step.useBar
        ? barWeight
        : (input.targetWeight * step.percent) / 100;
      const weight = step.useBar
        ? barWeight
        : roundWarmUpWeight(rawWeight, increment);
      if (weight <= 0 || step.reps <= 0) {
        return null;
      }
      return {
        id: `warmup-${index}-${step.id}`,
        label: `Warm-up ${index + 1}`,
        weight,
        reps: step.reps,
        unit: input.unit,
        percent: step.useBar ? 0 : step.percent,
        weightText: formatWeight(weight),
        repsText: String(step.reps),
      };
    })
    .filter((row): row is WarmUpSetResult => row != null);
}

export function warmUpSetsToActiveSets(
  warmUpSets: readonly WarmUpSetResult[],
  exerciseId: string,
): ActiveSetPreview[] {
  return warmUpSets.map((set, index) => ({
    id: `s-${exerciseId}-warmup-${Date.now()}-${index}`,
    label: set.label,
    targetReps: set.reps,
    targetDurationSec: null,
    loggedWeight: set.weightText,
    loggedReps: set.repsText,
    rir: "",
    completed: false,
    isWarmup: true,
    weightUnit: set.unit,
  }));
}

export function insertWarmUpSetsIntoExercise(
  exercise: ActiveExercisePreview,
  warmUpSets: ActiveSetPreview[],
): ActiveExercisePreview {
  const workingSets = exercise.sets.filter((set) => !set.isWarmup);
  const merged = [...warmUpSets, ...workingSets].map((set, index) => ({
    ...set,
    label: set.isWarmup ? `Warm-up ${index + 1}` : `Set ${index + 1 - warmUpSets.length}`,
  }));
  return {
    ...exercise,
    sets: merged,
  };
}

export function parseTargetWeight(value: string): number | null {
  const parsed = Number.parseFloat(value.trim());
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function suggestTargetWeightFromExercise(
  exercise: ActiveExercisePreview,
  displayUnit: WeightUnit,
): number | null {
  for (const set of exercise.sets) {
    const parsed = parseTargetWeight(set.loggedWeight);
    if (parsed != null) {
      if (set.weightUnit && set.weightUnit !== displayUnit) {
        return displayUnit === "kg" ? lbsToKg(parsed) : kgToLbs(parsed);
      }
      return parsed;
    }
  }
  return null;
}
