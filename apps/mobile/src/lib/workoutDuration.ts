import type { WorkoutPlan } from "../types";

/**
 * Per-exercise time budget from set count.
 * 2 sets → 8 min, 3 sets → 10 min, 4 sets → 12 min (4 + 2×sets).
 */
export function estimateExerciseMinutes(setCount: number): number {
  const sets = Math.max(1, Math.round(setCount));
  return 4 + 2 * sets;
}

export function estimateWorkoutMinutes(
  plan: WorkoutPlan | null | undefined,
): number | null {
  if (!plan?.blocks?.length) {
    return null;
  }

  let totalMinutes = 0;
  let exerciseCount = 0;

  for (const block of plan.blocks) {
    for (const exercise of block.exercises || []) {
      exerciseCount += 1;
      totalMinutes += estimateExerciseMinutes(exercise.sets ?? 1);
    }
  }

  if (exerciseCount === 0) {
    return null;
  }

  return Math.max(1, totalMinutes);
}
