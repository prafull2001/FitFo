import type { WorkoutExercise } from "../types";

export const CUSTOM_EXERCISE_SUGGESTION_URL =
  "https://fitfo.app/exercise-suggestion";

export function createCustomWorkoutExercise(options: {
  name: string;
  workingSets?: number;
  workingReps?: number;
}): WorkoutExercise {
  return {
    name: options.name.trim(),
    sets: options.workingSets ?? 3,
    reps: options.workingReps ?? 10,
    duration_sec: null,
    rest_sec: 120,
    notes: null,
    is_custom: true,
  };
}

export function sessionUsedCustomExercises(
  exercises: Array<{ isCustom?: boolean }>,
): boolean {
  return exercises.some((exercise) => exercise.isCustom === true);
}
