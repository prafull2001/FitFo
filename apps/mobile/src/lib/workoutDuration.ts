import type { WorkoutPlan } from "../types";

/**
 * Tunables for the time model. A set costs its working time (reps × seconds/rep,
 * or an explicit hold duration) plus the rest taken afterwards; each exercise
 * also carries a fixed setup/transition cost.
 */
const SETUP_OVERHEAD_SEC = 45;
const SECONDS_PER_REP = 3.5;
const DEFAULT_SETS = 3;
const DEFAULT_REPS = 10;
const DEFAULT_REST_SEC = 75;

export interface ExerciseTiming {
  sets?: number | string | null;
  reps?: number | string | null;
  rest_sec?: number | string | null;
  duration_sec?: number | string | null;
}

/** Pull the first finite number out of a plan field (handles "2", "10-15", etc.). */
export function coercePlanNumber(
  value: unknown,
  fallback: number,
): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const match = value.trim().match(/-?\d+(?:\.\d+)?/);
    if (match) {
      const n = Number(match[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return fallback;
}

/** Set count for summing badges — missing/invalid → 0 (not a default of 3). */
export function coerceSetCount(value: unknown): number {
  if (value == null || value === "") return 0;
  const n = Math.round(coercePlanNumber(value, NaN));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Estimated wall-clock seconds for a single exercise, accounting for sets,
 * reps (or a timed hold), and the rest taken between/after sets.
 */
export function estimateExerciseSeconds(exercise: ExerciseTiming): number {
  const sets = Math.max(
    1,
    Math.round(coercePlanNumber(exercise.sets, DEFAULT_SETS)),
  );
  const restRaw = coercePlanNumber(exercise.rest_sec, DEFAULT_REST_SEC);
  const restSec = restRaw >= 0 ? restRaw : DEFAULT_REST_SEC;
  const holdRaw = coercePlanNumber(exercise.duration_sec, NaN);
  const workPerSet =
    Number.isFinite(holdRaw) && holdRaw > 0
      ? holdRaw
      : Math.max(1, Math.round(coercePlanNumber(exercise.reps, DEFAULT_REPS))) *
        SECONDS_PER_REP;
  return SETUP_OVERHEAD_SEC + sets * (workPerSet + restSec);
}

/** Convenience: per-exercise budget in whole minutes (min 1). */
export function estimateExerciseMinutes(exercise: ExerciseTiming): number {
  return Math.max(1, Math.round(estimateExerciseSeconds(exercise) / 60));
}

/** Total working sets across a plan (coerces string prescriptions). */
export function countWorkoutPlanSets(
  plan: WorkoutPlan | null | undefined,
): number {
  if (!plan?.blocks?.length) return 0;
  let total = 0;
  for (const block of plan.blocks) {
    for (const exercise of block.exercises || []) {
      total += coerceSetCount(exercise.sets);
    }
  }
  return total;
}

export function estimateWorkoutMinutes(
  plan: WorkoutPlan | null | undefined,
): number | null {
  if (!plan?.blocks?.length) {
    return null;
  }

  let totalSeconds = 0;
  let exerciseCount = 0;

  for (const block of plan.blocks) {
    for (const exercise of block.exercises || []) {
      exerciseCount += 1;
      totalSeconds += estimateExerciseSeconds(exercise);
    }
  }

  // Prefer a live estimate from sets / reps / rest so rolls and edits update
  // the displayed time. Fall back to a baked-in value only when the plan has
  // no exercise detail.
  if (exerciseCount > 0) {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
      if (
        plan.estimated_minutes != null &&
        Number.isFinite(plan.estimated_minutes) &&
        plan.estimated_minutes > 0
      ) {
        return Math.round(plan.estimated_minutes);
      }
      return null;
    }
    return Math.max(1, Math.round(totalSeconds / 60));
  }

  if (
    plan.estimated_minutes != null &&
    Number.isFinite(plan.estimated_minutes) &&
    plan.estimated_minutes > 0
  ) {
    return Math.round(plan.estimated_minutes);
  }

  return null;
}
