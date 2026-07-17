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
  sets?: number | null;
  reps?: number | null;
  rest_sec?: number | null;
  duration_sec?: number | null;
}

/**
 * Estimated wall-clock seconds for a single exercise, accounting for sets,
 * reps (or a timed hold), and the rest taken between/after sets.
 */
export function estimateExerciseSeconds(exercise: ExerciseTiming): number {
  const sets = Math.max(1, Math.round(exercise.sets ?? DEFAULT_SETS));
  const restSec =
    exercise.rest_sec != null && exercise.rest_sec >= 0
      ? exercise.rest_sec
      : DEFAULT_REST_SEC;
  const workPerSet =
    exercise.duration_sec != null && exercise.duration_sec > 0
      ? exercise.duration_sec
      : Math.max(1, Math.round(exercise.reps ?? DEFAULT_REPS)) * SECONDS_PER_REP;
  return SETUP_OVERHEAD_SEC + sets * (workPerSet + restSec);
}

/** Convenience: per-exercise budget in whole minutes (min 1). */
export function estimateExerciseMinutes(exercise: ExerciseTiming): number {
  return Math.max(1, Math.round(estimateExerciseSeconds(exercise) / 60));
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
